import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  fetchMultiSourcePythPools,
  resolvePoolsPythVaultsBatch,
} from "../lib/trading/pools";
import {
  computeWebhookAddressesHash,
  syncHeliusWebhook,
} from "../lib/trading/helius-webhook";
import {
  fetchAccountOwnerPrograms,
  fetchParsedTransactionsBatch,
  fetchSignaturesForPool,
  resolveHeliusRpcEndpoint,
} from "../lib/trading/rpc";
import { SHARED_POOL_AUTHORITIES } from "../lib/trading/constants";
import { classifyPythTransaction } from "../lib/trading/classifier";
import { getCurrentMarketPrices } from "../lib/market-prices";
import type {
  ClassifiedTrade,
  DiscoveredPool,
  ParsedSolanaTx,
} from "../lib/trading/types";

const MAX_SIGNATURES_PER_SYNC = 100;
const PER_POOL_SIGNATURE_BUDGET = 60;
const TIER1_POOL_COUNT = 3;
// Reconciliation safety net: Tier 1 (top 3) runs every 60m cron tick; Tier 2
// (#4-#30) runs every 120m (118m threshold avoids jitter skipping a 60m tick).
const TIER2_POLL_INTERVAL_MS = 118 * 60_000;
const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const KNOWN_OWNER_LOOKUP_CHUNK_SIZE = 100;
const SIGNATURE_DEDUPE_CHUNK_SIZE = 500;
const INITIAL_POOL_SIGNATURE_LIMIT = 1;
const INCREMENTAL_POOL_SIGNATURE_LIMIT = 100;
const INCREMENTAL_MAX_PAGES = 3;
const TRADE_WRITE_CHUNK_SIZE = 50;
const SYNC_LOCK_TTL_MS = 90_000;

function isTradingSyncDisabled(force?: boolean): boolean {
  return process.env.PYTH_TRADING_SYNC_ENABLED === "false" && !force;
}

interface PendingPoolCursor {
  poolAddress: string;
  previousSignature?: string;
  previousSlot?: number;
  targetLastSignature?: string;
  requiredChronological: string[];
  isCapJump: boolean;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runPoolDiscovery(
  ctx: ActionCtx,
  force = false,
): Promise<DiscoveredPool[]> {
  const endpoint = resolveHeliusRpcEndpoint();
  const basePools = await fetchMultiSourcePythPools();
  const resolvedVaults = await resolvePoolsPythVaultsBatch(endpoint, basePools);

  const discovered: Array<
    DiscoveredPool & { txns24h?: number; pythVaultBalance?: number }
  > = basePools.map((pool) => {
    const resolved = resolvedVaults.get(pool.poolAddress);
    const txns24h = (pool as { txns24h?: number }).txns24h;
    return {
      ...pool,
      pythVaults: resolved?.vaults ?? [],
      ...(typeof txns24h === "number" && Number.isFinite(txns24h)
        ? { txns24h }
        : {}),
      ...(resolved &&
      resolved.balance !== null &&
      Number.isFinite(resolved.balance)
        ? { pythVaultBalance: resolved.balance }
        : {}),
    };
  });

  await ctx.runMutation(internal.pythTrading.upsertPools, {
    pools: discovered,
    discoveredAt: Date.now(),
  });

  // Auto-sync Helius Raw Webhook addresses (diff-only: 0 credits if unchanged).
  const webhookId = process.env.HELIUS_WEBHOOK_ID?.trim();
  const apiKey = process.env.HELIUS_API_KEY?.trim();
  const siteUrl = (
    process.env.CONVEX_SITE_URL || process.env.NEXT_PUBLIC_CONVEX_SITE_URL
  )?.trim();

  if (webhookId && apiKey && siteUrl) {
    const webhookCtx = await ctx.runQuery(
      internal.pythTrading.getWebhookContext,
      {},
    );
    const targetAddresses = Array.from(
      new Set(
        webhookCtx.pools.flatMap((p) =>
          p.pythVaults.length > 0 ? p.pythVaults : [p.poolAddress],
        ),
      ),
    ).sort();

    if (targetAddresses.length > 0) {
      const nextHash = computeWebhookAddressesHash(targetAddresses);
      if (force || nextHash !== webhookCtx.webhookAddressesHash) {
        const webhookUrl = `${siteUrl.replace(/\/+$/, "")}/helius/pyth-trades`;
        const authHeader = (
          process.env.HELIUS_WEBHOOK_SECRET || apiKey
        )?.trim();
        try {
          await syncHeliusWebhook({
            apiKey,
            webhookId,
            webhookUrl,
            authHeader,
            accountAddresses: targetAddresses,
          });
          await ctx.runMutation(internal.pythTrading.recordWebhookSync, {
            webhookAddressesHash: nextHash,
            syncedAt: Date.now(),
          });
        } catch (error) {
          console.error(
            "Failed to sync Helius webhook addresses:",
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    }
  }

  return discovered;
}

async function runTradeSync(
  ctx: ActionCtx,
  providedRunId?: string,
  force = false,
): Promise<{
  poolsPolled: number;
  checkedSignatures: number;
  newTrades: number;
}> {
  const runId =
    providedRunId ??
    `sync-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const lock = await ctx.runMutation(internal.pythTrading.acquireSyncLock, {
    runId,
    now: Date.now(),
    ttlMs: SYNC_LOCK_TTL_MS,
  });

  if (!lock.acquired) {
    return { poolsPolled: 0, checkedSignatures: 0, newTrades: 0 };
  }

  let lockReleased = false;
  try {
    const endpoint = resolveHeliusRpcEndpoint();
    let pools = await ctx.runQuery(internal.pythTrading.listActivePools, {});

    if (pools.length === 0) {
      await runPoolDiscovery(ctx, force);
      pools = await ctx.runQuery(internal.pythTrading.listActivePools, {});
    }

    if (pools.length === 0) {
      await ctx.runMutation(internal.pythTrading.recordSyncBatch, {
        trades: [],
        poolCursors: [],
        syncedAt: Date.now(),
        status: "ok",
        error: null,
        runId,
        releaseLock: true,
      });
      lockReleased = true;
      return { poolsPolled: 0, checkedSignatures: 0, newTrades: 0 };
    }

    // Build classification lookup maps from ALL active pools (including Tier-2
    // pools skipped on this tick) so multi-pool routes stay accurately classified.
    const knownPoolAddresses = new Set(pools.map((p) => p.poolAddress));
    const knownPoolVaults = new Set(pools.flatMap((p) => p.pythVaults));
    const poolDexByAddress = new Map(
      pools.map((p) => [
        p.poolAddress,
        [p.dex, p.poolType].filter(Boolean).join(" "),
      ]),
    );

    // Assign reconciliation tiers by 24h volume descending:
    // - Tier 1 (top 3 pools): reconciled every 60-minute tick (or forced)
    // - Tier 2 (pools #4-#30): reconciled every 120 minutes (or never synced / forced)
    // Sort due pools least-recently-synced first to prevent starvation.
    const poolsByVolume = [...pools].sort(
      (a, b) => b.volume24hUsd - a.volume24hUsd,
    );
    const pollNow = Date.now();
    const duePools = poolsByVolume
      .filter((pool, idx) => {
        if (force || idx < TIER1_POOL_COUNT) return true;
        return (
          !pool.lastSyncedAt ||
          pollNow - pool.lastSyncedAt >= TIER2_POLL_INTERVAL_MS
        );
      })
      .sort(
        (a, b) =>
          (a.lastSyncedAt ?? 0) - (b.lastSyncedAt ?? 0) ||
          b.volume24hUsd - a.volume24hUsd,
      );

    let fetchedPrices = { pythPrice: 0, solPrice: 0 };
    try {
      fetchedPrices = await getCurrentMarketPrices();
    } catch (error) {
      console.warn(
        "Failed to fetch live market prices; falling back to cached prices:",
        error instanceof Error ? error.message : String(error),
      );
    }

    const prices = {
      pythPrice:
        fetchedPrices.pythPrice > 0
          ? fetchedPrices.pythPrice
          : lock.lastGoodPrices.pythPrice,
      solPrice:
        fetchedPrices.solPrice > 0
          ? fetchedPrices.solPrice
          : lock.lastGoodPrices.solPrice,
    };
    const freshPythPrice =
      fetchedPrices.pythPrice > 0 ? fetchedPrices.pythPrice : undefined;
    const freshSolPrice =
      fetchedPrices.solPrice > 0 ? fetchedPrices.solPrice : undefined;

    // Step 1: Poll signatures on each due pool's PYTH vault address (falling back
    // to poolAddress if no vault is resolved), deduplicating shared vaults.
    const polledResults: Array<{
      pool: (typeof duePools)[number];
      newestSignature: string | null;
      signatures: string[];
      reachedCap: boolean;
      isInitialAnchor: boolean;
    }> = [];
    const poolErrors: unknown[] = [];
    const memoizedVaultPolls = new Map<
      string,
      { newestSignature: string | null; signatures: string[]; reachedCap: boolean }
    >();

    for (let i = 0; i < duePools.length; i++) {
      const pool = duePools[i];
      const isInitialAnchor = !pool.lastSignature;
      const watchAddress = pool.pythVaults[0] ?? pool.poolAddress;
      const pollKey = `${watchAddress}\0${pool.lastSignature ?? ""}`;

      const cachedPoll = memoizedVaultPolls.get(pollKey);
      if (cachedPoll) {
        polledResults.push({
          pool,
          newestSignature: cachedPoll.newestSignature,
          signatures: cachedPoll.signatures,
          reachedCap: cachedPoll.reachedCap,
          isInitialAnchor,
        });
        continue;
      }

      if (memoizedVaultPolls.size > 0) await pause(150);

      try {
        const sigResult = await fetchSignaturesForPool(
          endpoint,
          watchAddress,
          pool.lastSignature
            ? {
                until: pool.lastSignature,
                limit: INCREMENTAL_POOL_SIGNATURE_LIMIT,
                maxPages: INCREMENTAL_MAX_PAGES,
              }
            : {
                limit: INITIAL_POOL_SIGNATURE_LIMIT,
                maxPages: 1,
              },
        );
        memoizedVaultPolls.set(pollKey, sigResult);
        polledResults.push({
          pool,
          newestSignature: sigResult.newestSignature,
          signatures: sigResult.signatures,
          reachedCap: sigResult.reachedCap,
          isInitialAnchor,
        });
      } catch (error) {
        poolErrors.push(error);
        console.warn("Skipping flaky pool during signature poll:", {
          poolAddress: pool.poolAddress,
          watchAddress,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const polledCount = polledResults.length;
    if (polledCount === 0 && poolErrors.length > 0) {
      throw poolErrors[0];
    }

    // Step 2: Deduplicate all returned signatures in 1 query call (skipping all
    // swaps already ingested by Helius Raw Webhooks and initial cursor anchors).
    const allUniqueSignatures = Array.from(
      new Set(
        polledResults.flatMap((r) => (r.isInitialAnchor ? [] : r.signatures)),
      ),
    );
    const existingSet = new Set<string>();
    for (
      let offset = 0;
      offset < allUniqueSignatures.length;
      offset += SIGNATURE_DEDUPE_CHUNK_SIZE
    ) {
      const alreadyStored = await ctx.runQuery(
        internal.pythTrading.filterExistingSignatures,
        {
          signatures: allUniqueSignatures.slice(
            offset,
            offset + SIGNATURE_DEDUPE_CHUNK_SIZE,
          ),
        },
      );
      for (const sig of alreadyStored) existingSet.add(sig);
    }

    // Step 3: Allocate per-pool budgets ONLY for signatures missing from DB.
    const candidatePoolBySig = new Map<string, string>();
    const pendingPoolCursors: PendingPoolCursor[] = [];

    for (const {
      pool,
      newestSignature,
      signatures,
      reachedCap,
      isInitialAnchor,
    } of polledResults) {
      if (!newestSignature) {
        pendingPoolCursors.push({
          poolAddress: pool.poolAddress,
          previousSignature: pool.lastSignature,
          previousSlot: pool.lastSlot,
          targetLastSignature: pool.lastSignature,
          requiredChronological: [],
          isCapJump: false,
        });
        continue;
      }

      if (isInitialAnchor) {
        // First-time pool sync: anchor the cursor at the single newest signature
        // without calling getTransaction or backfilling pre-launch history.
        pendingPoolCursors.push({
          poolAddress: pool.poolAddress,
          previousSignature: pool.lastSignature,
          previousSlot: pool.lastSlot,
          targetLastSignature: newestSignature,
          requiredChronological: [],
          isCapJump: false,
        });
        continue;
      }

      const alreadyQueued = signatures.filter((sig) =>
        candidatePoolBySig.has(sig),
      );
      const unseen = signatures.filter(
        (sig) => !candidatePoolBySig.has(sig) && !existingSet.has(sig),
      );

      if (unseen.length === 0) {
        pendingPoolCursors.push({
          poolAddress: pool.poolAddress,
          previousSignature: pool.lastSignature,
          previousSlot: pool.lastSlot,
          targetLastSignature: newestSignature,
          requiredChronological: [...alreadyQueued].reverse(),
          isCapJump: false,
        });
        continue;
      }

      const poolBudget = Math.min(
        PER_POOL_SIGNATURE_BUDGET,
        MAX_SIGNATURES_PER_SYNC - candidatePoolBySig.size,
      );
      if (poolBudget <= 0) {
        continue;
      }

      if (unseen.length <= poolBudget) {
        for (const sig of unseen) {
          candidatePoolBySig.set(sig, pool.poolAddress);
        }
        const poolQueuedSet = new Set([...alreadyQueued, ...unseen]);
        pendingPoolCursors.push({
          poolAddress: pool.poolAddress,
          previousSignature: pool.lastSignature,
          previousSlot: pool.lastSlot,
          targetLastSignature: newestSignature,
          requiredChronological: signatures
            .filter((sig) => poolQueuedSet.has(sig))
            .reverse(),
          isCapJump: false,
        });
      } else if (!reachedCap) {
        const chronological = [...unseen].reverse();
        const slice = chronological.slice(0, poolBudget);
        for (const sig of slice) {
          candidatePoolBySig.set(sig, pool.poolAddress);
        }
        const targetSig = slice[slice.length - 1];
        const targetIdx = signatures.indexOf(targetSig);
        const requiredChronological =
          targetIdx >= 0
            ? signatures
                .slice(targetIdx)
                .filter((sig) => candidatePoolBySig.has(sig))
                .reverse()
            : slice;
        pendingPoolCursors.push({
          poolAddress: pool.poolAddress,
          previousSignature: pool.lastSignature,
          previousSlot: pool.lastSlot,
          targetLastSignature: targetSig,
          requiredChronological,
          isCapJump: false,
        });
      } else {
        console.warn(
          `Pool signature backlog exceeded ${INCREMENTAL_MAX_PAGES * INCREMENTAL_POOL_SIGNATURE_LIMIT}-sig cap; jumping cursor to head`,
          {
            poolAddress: pool.poolAddress,
            unseenCount: unseen.length,
            enqueuedCount: poolBudget,
          },
        );
        const slice = unseen.slice(0, poolBudget);
        for (const sig of slice) {
          candidatePoolBySig.set(sig, pool.poolAddress);
        }
        pendingPoolCursors.push({
          poolAddress: pool.poolAddress,
          previousSignature: pool.lastSignature,
          previousSlot: pool.lastSlot,
          targetLastSignature: newestSignature,
          requiredChronological: [...slice].reverse(),
          isCapJump: true,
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

    // Point-lookup ONLY candidate owners present in recovered transactions, then
    // resolve any remaining unknown owners via Helius RPC (0 reads on 0-missed-sig ticks).
    const candidateOwnerSet = new Set<string>();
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
          candidateOwnerSet.add(owner);
        }
      }
    }

    const candidateOwners = [...candidateOwnerSet];
    const knownOwnersMap = new Map<string, string>();
    for (
      let offset = 0;
      offset < candidateOwners.length;
      offset += KNOWN_OWNER_LOOKUP_CHUNK_SIZE
    ) {
      const dbHits = await ctx.runQuery(
        internal.pythTrading.lookupKnownOwners,
        {
          addresses: candidateOwners.slice(
            offset,
            offset + KNOWN_OWNER_LOOKUP_CHUNK_SIZE,
          ),
        },
      );
      for (const item of dbHits) {
        knownOwnersMap.set(item.address, item.ownerProgram);
      }
    }

    const unknownOwners = candidateOwners.filter(
      (owner) => !knownOwnersMap.has(owner),
    );

    const newOwners: Array<{ address: string; ownerProgram: string }> = [];
    if (unknownOwners.length > 0) {
      const fetchedOwners = await fetchAccountOwnerPrograms(
        endpoint,
        unknownOwners,
      );
      for (const [address, ownerProgram] of fetchedOwners.entries()) {
        knownOwnersMap.set(address, ownerProgram);
        if (ownerProgram !== SYSTEM_PROGRAM_ID) {
          newOwners.push({ address, ownerProgram });
        }
      }
    }

    const completedPoolCursors: Array<{
      poolAddress: string;
      lastSignature?: string;
      lastSlot?: number;
    }> = [];

    for (const pending of pendingPoolCursors) {
      const firstMissingIdx = pending.requiredChronological.findIndex(
        (sig) => !parsedTxs.has(sig),
      );

      if (firstMissingIdx === -1) {
        let lastSlot: number | undefined;
        if (
          pending.targetLastSignature &&
          parsedTxs.has(pending.targetLastSignature)
        ) {
          lastSlot = parsedTxs.get(pending.targetLastSignature)!.slot;
        } else {
          for (const sig of pending.requiredChronological) {
            const tx = parsedTxs.get(sig);
            if (tx && (lastSlot === undefined || tx.slot > lastSlot)) {
              lastSlot = tx.slot;
            }
          }
        }
        completedPoolCursors.push({
          poolAddress: pending.poolAddress,
          lastSignature: pending.targetLastSignature,
          lastSlot,
        });
      } else if (!pending.isCapJump && firstMissingIdx > 0) {
        const safeSig = pending.requiredChronological[firstMissingIdx - 1];
        const safeTx = parsedTxs.get(safeSig);
        console.warn("Holding pool cursor before unparsed signature:", {
          poolAddress: pending.poolAddress,
          missingSignature: pending.requiredChronological[firstMissingIdx],
          safeSignature: safeSig,
        });
        completedPoolCursors.push({
          poolAddress: pending.poolAddress,
          lastSignature: safeSig,
          lastSlot: safeTx?.slot,
        });
      } else {
        console.warn("Skipping pool cursor advance due to unparsed signature:", {
          poolAddress: pending.poolAddress,
          missingSignature: pending.requiredChronological[firstMissingIdx],
        });
        completedPoolCursors.push({
          poolAddress: pending.poolAddress,
          lastSignature: pending.previousSignature,
          lastSlot: pending.previousSlot,
        });
      }
    }

    const classified: ClassifiedTrade[] = [];
    const nonSwapSignatures: string[] = [];
    for (const signature of toFetch) {
      const tx = parsedTxs.get(signature);
      if (!tx) continue;
      const fallbackPoolAddress = candidatePoolBySig.get(signature)!;
      const trade = classifyPythTransaction(tx, {
        knownPoolAddresses,
        knownPoolVaults,
        fallbackPoolAddress,
        poolDexByAddress,
        accountOwnerPrograms: knownOwnersMap,
        prices,
      });
      if (trade) {
        classified.push(trade);
      } else {
        nonSwapSignatures.push(signature);
      }
    }

    let insertedTotal = 0;
    const syncedAt = Date.now();

    // Write recovered trades, newly resolved owners, & non-swap signatures via
    // insertWebhookTrades so runIncrementalRollups remains the single rollup
    // writer (zero double-counting).
    if (classified.length > 0) {
      for (
        let offset = 0;
        offset < classified.length;
        offset += TRADE_WRITE_CHUNK_SIZE
      ) {
        const chunk = classified.slice(offset, offset + TRADE_WRITE_CHUNK_SIZE);
        const res = await ctx.runMutation(
          internal.pythTrading.insertWebhookTrades,
          {
            trades: chunk,
            newOwners: offset === 0 ? newOwners : [],
            ...(offset === 0 && nonSwapSignatures.length > 0
              ? { nonSwapSignatures }
              : {}),
            source: "reconcile",
            receivedAt: syncedAt,
          },
        );
        insertedTotal += res.insertedCount;
      }
    } else if (newOwners.length > 0 || nonSwapSignatures.length > 0) {
      await ctx.runMutation(internal.pythTrading.insertWebhookTrades, {
        trades: [],
        newOwners,
        ...(nonSwapSignatures.length > 0 ? { nonSwapSignatures } : {}),
        source: "reconcile",
        receivedAt: syncedAt,
      });
    }

    // Update pool cursors, cached prices, sync status, and release the lock.
    await ctx.runMutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: completedPoolCursors,
      syncedAt,
      status: "ok",
      error: null,
      runId,
      releaseLock: true,
      lastGoodPythPrice: freshPythPrice,
      lastGoodSolPrice: freshSolPrice,
    });
    lockReleased = true;

    if (insertedTotal > 0) {
      await ctx.runMutation(internal.pythTrading.runIncrementalRollups, {
        ...(force ? { force: true } : {}),
      });
    }

    return {
      poolsPolled: polledCount,
      checkedSignatures: toFetch.length,
      newTrades: insertedTotal,
    };
  } finally {
    if (!lockReleased) {
      await ctx
        .runMutation(internal.pythTrading.releaseSyncLock, { runId })
        .catch(() => {});
    }
  }
}

export const discoverPools = internalAction({
  args: { force: v.optional(v.boolean()) },
  returns: v.object({ discoveredCount: v.number() }),
  handler: async (ctx, args) => {
    if (isTradingSyncDisabled(args.force)) {
      return { discoveredCount: 0 };
    }
    const pools = await runPoolDiscovery(ctx, Boolean(args.force));
    return { discoveredCount: pools.length };
  },
});

export const syncTrades = internalAction({
  args: {
    runId: v.optional(v.string()),
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    poolsPolled: v.number(),
    checkedSignatures: v.number(),
    newTrades: v.number(),
  }),
  handler: async (ctx, args) => {
    if (isTradingSyncDisabled(args.force)) {
      return { poolsPolled: 0, checkedSignatures: 0, newTrades: 0 };
    }
    try {
      return await runTradeSync(ctx, args.runId, Boolean(args.force));
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown sync error";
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
    const pools = await runPoolDiscovery(ctx, true);
    const syncResult = await runTradeSync(ctx, undefined, true);
    await ctx.runMutation(internal.pythTrading.runIncrementalRollups, {
      force: true,
    });
    return {
      poolsDiscovered: pools.length,
      checkedSignatures: syncResult.checkedSignatures,
      newTrades: syncResult.newTrades,
    };
  },
});
