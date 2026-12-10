import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  fetchDexScreenerPythPools,
  resolvePoolPythVaults,
} from "../lib/trading/pools";
import {
  fetchAccountOwnerPrograms,
  fetchParsedTransactionsBatch,
  fetchSignaturesForPool,
  resolveHeliusRpcEndpoint,
} from "../lib/trading/rpc";
import { SHARED_POOL_AUTHORITIES } from "../lib/trading/constants";
import { classifyPythTransaction } from "../lib/trading/classifier";
import { getCurrentMarketPrices } from "../lib/market-prices";
import type { ClassifiedTrade, DiscoveredPool, ParsedSolanaTx } from "../lib/trading/types";

const MAX_SIGNATURES_PER_SYNC = 80;
const PER_POOL_SIGNATURE_BUDGET = 40;
const INITIAL_POOL_SIGNATURE_LIMIT = 15;
const INCREMENTAL_POOL_SIGNATURE_LIMIT = 100;
const TRADE_WRITE_CHUNK_SIZE = 50;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runPoolDiscovery(ctx: ActionCtx): Promise<DiscoveredPool[]> {
  const endpoint = resolveHeliusRpcEndpoint();
  const basePools = await fetchDexScreenerPythPools();
  const discovered: DiscoveredPool[] = [];

  for (let i = 0; i < basePools.length; i++) {
    if (i > 0) await pause(150);
    const pool = basePools[i];
    const pythVaults = await resolvePoolPythVaults(endpoint, pool.poolAddress);
    discovered.push({ ...pool, pythVaults });
  }

  await ctx.runMutation(internal.pythTrading.upsertPools, {
    pools: discovered,
    discoveredAt: Date.now(),
  });

  return discovered;
}

async function runTradeSync(ctx: ActionCtx): Promise<{
  poolsPolled: number;
  checkedSignatures: number;
  newTrades: number;
}> {
  const endpoint = resolveHeliusRpcEndpoint();
  let pools = await ctx.runQuery(internal.pythTrading.listActivePools, {});

  if (pools.length === 0) {
    await runPoolDiscovery(ctx);
    pools = await ctx.runQuery(internal.pythTrading.listActivePools, {});
  }

  if (pools.length === 0) {
    await ctx.runMutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [],
      syncedAt: Date.now(),
      status: "ok",
      error: null,
    });
    return { poolsPolled: 0, checkedSignatures: 0, newTrades: 0 };
  }

  // Poll least-recently-synced pools first (tie-broken by 24h volume) so busy
  // pools can never starve quieter pools.
  pools.sort(
    (a, b) =>
      (a.lastSyncedAt ?? 0) - (b.lastSyncedAt ?? 0) ||
      b.volume24hUsd - a.volume24hUsd,
  );

  const prices = await getCurrentMarketPrices();
  const knownPoolAddresses = new Set(pools.map((p) => p.poolAddress));
  const knownPoolVaults = new Set(pools.flatMap((p) => p.pythVaults));
  const poolDexByAddress = new Map(
    pools.map((p) => [p.poolAddress, `${p.dex} ${p.poolType}`]),
  );

  // Gather unseen signatures per pool up to PER_POOL_SIGNATURE_BUDGET and
  // MAX_SIGNATURES_PER_SYNC, advancing cursors monotonically without livelock.
  const candidatePoolBySig = new Map<string, string>();
  const completedPoolCursors: Array<{ poolAddress: string; lastSignature?: string }> = [];

  for (let i = 0; i < pools.length; i++) {
    const pool = pools[i];
    if (candidatePoolBySig.size >= MAX_SIGNATURES_PER_SYNC) break;
    if (i > 0) await pause(150);

    const { newestSignature, signatures, reachedCap } = await fetchSignaturesForPool(
      endpoint,
      pool.poolAddress,
      pool.lastSignature
        ? {
            until: pool.lastSignature,
            limit: INCREMENTAL_POOL_SIGNATURE_LIMIT,
            maxPages: 2,
          }
        : {
            limit: INITIAL_POOL_SIGNATURE_LIMIT,
            maxPages: 1,
          },
    );

    if (!newestSignature) {
      completedPoolCursors.push({
        poolAddress: pool.poolAddress,
        lastSignature: pool.lastSignature,
      });
      continue;
    }

    const notQueued = signatures.filter((sig) => !candidatePoolBySig.has(sig));
    const existingSet = new Set<string>();
    for (let offset = 0; offset < notQueued.length; offset += 200) {
      const alreadyStored = await ctx.runQuery(
        internal.pythTrading.filterExistingSignatures,
        { signatures: notQueued.slice(offset, offset + 200) },
      );
      for (const sig of alreadyStored) existingSet.add(sig);
    }
    const unseen = notQueued.filter((sig) => !existingSet.has(sig));

    const poolBudget = Math.min(
      PER_POOL_SIGNATURE_BUDGET,
      MAX_SIGNATURES_PER_SYNC - candidatePoolBySig.size,
    );

    if (unseen.length === 0) {
      completedPoolCursors.push({
        poolAddress: pool.poolAddress,
        lastSignature: newestSignature,
      });
      continue;
    }

    if (unseen.length <= poolBudget) {
      for (const sig of unseen) {
        candidatePoolBySig.set(sig, pool.poolAddress);
      }
      completedPoolCursors.push({
        poolAddress: pool.poolAddress,
        lastSignature: newestSignature,
      });
    } else if (!reachedCap) {
      const chronological = [...unseen].reverse();
      const slice = chronological.slice(0, poolBudget);
      for (const sig of slice) {
        candidatePoolBySig.set(sig, pool.poolAddress);
      }
      completedPoolCursors.push({
        poolAddress: pool.poolAddress,
        lastSignature: slice[slice.length - 1],
      });
    } else {
      console.warn("Pool signature backlog exceeded 200-sig cap; jumping cursor to head", {
        poolAddress: pool.poolAddress,
        unseenCount: unseen.length,
        enqueuedCount: poolBudget,
      });
      for (const sig of unseen.slice(0, poolBudget)) {
        candidatePoolBySig.set(sig, pool.poolAddress);
      }
      completedPoolCursors.push({
        poolAddress: pool.poolAddress,
        lastSignature: newestSignature,
      });
    }
  }

  const toFetch = [...candidatePoolBySig.keys()];
  const parsedTxs = toFetch.length
    ? await fetchParsedTransactionsBatch(endpoint, toFetch, {
        batchSize: 5,
        pauseMs: 800,
      })
    : new Map<string, ParsedSolanaTx>();

  // Resolve on-chain owner programs for unknown token-balance owners so untracked
  // DEX pools in multi-pool arb / multi-hop routes are never mistaken for traders.
  const unknownOwners = new Set<string>();
  for (const tx of parsedTxs.values()) {
    const firstKey = tx.transaction?.message?.accountKeys?.[0];
    const feePayer = typeof firstKey === "string" ? firstKey : firstKey?.pubkey;
    const entries = [
      ...(tx.meta?.preTokenBalances ?? []),
      ...(tx.meta?.postTokenBalances ?? []),
    ];
    for (const entry of entries) {
      const owner = entry.owner;
      if (
        owner &&
        owner !== feePayer &&
        !knownPoolAddresses.has(owner) &&
        !SHARED_POOL_AUTHORITIES.has(owner)
      ) {
        unknownOwners.add(owner);
      }
    }
  }
  const accountOwnerPrograms =
    unknownOwners.size > 0
      ? await fetchAccountOwnerPrograms(endpoint, [...unknownOwners])
      : new Map<string, string>();

  const classified: ClassifiedTrade[] = [];
  for (const signature of toFetch) {
    const tx = parsedTxs.get(signature);
    if (!tx) continue;
    const fallbackPoolAddress = candidatePoolBySig.get(signature)!;
    const trade = classifyPythTransaction(tx, {
      knownPoolAddresses,
      knownPoolVaults,
      fallbackPoolAddress,
      poolDexByAddress,
      accountOwnerPrograms,
      prices,
    });
    if (trade) classified.push(trade);
  }

  let insertedTotal = 0;
  const syncedAt = Date.now();

  if (classified.length === 0) {
    const res = await ctx.runMutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: completedPoolCursors,
      syncedAt,
      status: "ok",
      error: null,
    });
    insertedTotal += res.insertedCount;
  } else {
    for (let offset = 0; offset < classified.length; offset += TRADE_WRITE_CHUNK_SIZE) {
      const chunk = classified.slice(offset, offset + TRADE_WRITE_CHUNK_SIZE);
      const isLastChunk = offset + TRADE_WRITE_CHUNK_SIZE >= classified.length;
      const res = await ctx.runMutation(internal.pythTrading.recordSyncBatch, {
        trades: chunk,
        poolCursors: isLastChunk ? completedPoolCursors : [],
        syncedAt,
        status: "ok",
        error: null,
      });
      insertedTotal += res.insertedCount;
    }
  }

  return {
    poolsPolled: pools.length,
    checkedSignatures: toFetch.length,
    newTrades: insertedTotal,
  };
}

export const discoverPools = internalAction({
  args: {},
  returns: v.object({ discoveredCount: v.number() }),
  handler: async (ctx) => {
    const pools = await runPoolDiscovery(ctx);
    return { discoveredCount: pools.length };
  },
});

export const syncTrades = internalAction({
  args: {},
  returns: v.object({
    poolsPolled: v.number(),
    checkedSignatures: v.number(),
    newTrades: v.number(),
  }),
  handler: async (ctx) => {
    try {
      return await runTradeSync(ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown sync error";
      console.error("PYTH trading sync failed:", message);
      await ctx.runMutation(internal.pythTrading.recordSyncBatch, {
        trades: [],
        poolCursors: [],
        syncedAt: Date.now(),
        status: "error",
        error: message.slice(0, 500),
      });
      return { poolsPolled: 0, checkedSignatures: 0, newTrades: 0 };
    }
  },
});

export const bootstrap = internalAction({
  args: {},
  returns: v.object({
    poolsDiscovered: v.number(),
    checkedSignatures: v.number(),
    newTrades: v.number(),
  }),
  handler: async (ctx) => {
    const pools = await runPoolDiscovery(ctx);
    const syncResult = await runTradeSync(ctx);
    return {
      poolsDiscovered: pools.length,
      checkedSignatures: syncResult.checkedSignatures,
      newTrades: syncResult.newTrades,
    };
  },
});
