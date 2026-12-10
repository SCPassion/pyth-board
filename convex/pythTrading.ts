import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { tradeKindValidator } from "./schema";
import { HOUR_MS, TRADE_WINDOWS } from "../lib/trading/constants";
import type { ClassifiedTrade } from "../lib/trading/types";

const DAY_MS = 24 * HOUR_MS;
const FIVE_MIN_MS = 5 * 60_000;
const TRIGGER_SYNC_COOLDOWN_MS = 60_000;
const TRIGGER_SYNC_PRELOCK_MS = 30_000;
const MAX_BREAKDOWN_TRADES = 2_000;
const MAX_OVERVIEW_TRADES = 2_000;
const MAX_OVERVIEW_BUCKETS = 9_000;
const MAX_FILTER_SIGNATURES = 500;
const FILTER_SIGNATURES_CHUNK_SIZE = 100;
const DEFAULT_TRADE_RETENTION_DAYS = 14;
const DEFAULT_PRUNE_BATCH_SIZE = 500;

const windowValidator = v.union(
  v.literal("1h"),
  v.literal("6h"),
  v.literal("24h"),
  v.literal("7d"),
  v.literal("30d"),
  v.literal("all"),
);

const poolInputValidator = v.object({
  poolAddress: v.string(),
  dex: v.string(),
  poolType: v.string(),
  quoteMint: v.string(),
  quoteSymbol: v.string(),
  pythVaults: v.array(v.string()),
  liquidityUsd: v.number(),
  volume24hUsd: v.number(),
});

const tradeInputValidator = v.object({
  signature: v.string(),
  slot: v.number(),
  blockTime: v.number(),
  kind: tradeKindValidator,
  pythAmountRaw: v.string(),
  pythAmount: v.number(),
  counterMint: v.string(),
  counterSymbol: v.string(),
  counterAmountRaw: v.string(),
  counterAmount: v.number(),
  counterDecimals: v.number(),
  usdValue: v.union(v.number(), v.null()),
  priceUsd: v.union(v.number(), v.null()),
  trader: v.string(),
  feePayer: v.string(),
  dex: v.string(),
  router: v.string(),
  poolAddress: v.string(),
});

const bucketTotalsValidator = {
  buyPyth: v.number(),
  sellPyth: v.number(),
  arbPyth: v.number(),
  intermediatePyth: v.number(),
  buyUsd: v.number(),
  sellUsd: v.number(),
  arbUsd: v.number(),
  intermediateUsd: v.number(),
  buyCount: v.number(),
  sellCount: v.number(),
  arbCount: v.number(),
  intermediateCount: v.number(),
};

interface BucketTotals {
  buyPyth: number;
  sellPyth: number;
  arbPyth: number;
  intermediatePyth: number;
  buyUsd: number;
  sellUsd: number;
  arbUsd: number;
  intermediateUsd: number;
  buyCount: number;
  sellCount: number;
  arbCount: number;
  intermediateCount: number;
}

function emptyBucketTotals(): BucketTotals {
  return {
    buyPyth: 0,
    sellPyth: 0,
    arbPyth: 0,
    intermediatePyth: 0,
    buyUsd: 0,
    sellUsd: 0,
    arbUsd: 0,
    intermediateUsd: 0,
    buyCount: 0,
    sellCount: 0,
    arbCount: 0,
    intermediateCount: 0,
  };
}

function addTradeToBucket(target: BucketTotals, trade: Pick<ClassifiedTrade, "kind" | "pythAmount" | "usdValue">): void {
  const usd = trade.usdValue ?? 0;
  switch (trade.kind) {
    case "BUY":
      target.buyPyth += trade.pythAmount;
      target.buyUsd += usd;
      target.buyCount += 1;
      break;
    case "SELL":
      target.sellPyth += trade.pythAmount;
      target.sellUsd += usd;
      target.sellCount += 1;
      break;
    case "ARB":
      target.arbPyth += trade.pythAmount;
      target.arbUsd += usd;
      target.arbCount += 1;
      break;
    case "INTERMEDIATE":
      target.intermediatePyth += trade.pythAmount;
      target.intermediateUsd += usd;
      target.intermediateCount += 1;
      break;
  }
}

function mergeBucketTotals(target: BucketTotals, source: BucketTotals): void {
  target.buyPyth += source.buyPyth;
  target.sellPyth += source.sellPyth;
  target.arbPyth += source.arbPyth;
  target.intermediatePyth += source.intermediatePyth;
  target.buyUsd += source.buyUsd;
  target.sellUsd += source.sellUsd;
  target.arbUsd += source.arbUsd;
  target.intermediateUsd += source.intermediateUsd;
  target.buyCount += source.buyCount;
  target.sellCount += source.sellCount;
  target.arbCount += source.arbCount;
  target.intermediateCount += source.intermediateCount;
}

function subtractTradeFromBucket(
  target: BucketTotals,
  trade: Pick<ClassifiedTrade, "kind" | "pythAmount" | "usdValue">,
): void {
  const usd = trade.usdValue ?? 0;
  switch (trade.kind) {
    case "BUY":
      target.buyPyth = Math.max(0, target.buyPyth - trade.pythAmount);
      target.buyUsd = Math.max(0, target.buyUsd - usd);
      target.buyCount = Math.max(0, target.buyCount - 1);
      break;
    case "SELL":
      target.sellPyth = Math.max(0, target.sellPyth - trade.pythAmount);
      target.sellUsd = Math.max(0, target.sellUsd - usd);
      target.sellCount = Math.max(0, target.sellCount - 1);
      break;
    case "ARB":
      target.arbPyth = Math.max(0, target.arbPyth - trade.pythAmount);
      target.arbUsd = Math.max(0, target.arbUsd - usd);
      target.arbCount = Math.max(0, target.arbCount - 1);
      break;
    case "INTERMEDIATE":
      target.intermediatePyth = Math.max(0, target.intermediatePyth - trade.pythAmount);
      target.intermediateUsd = Math.max(0, target.intermediateUsd - usd);
      target.intermediateCount = Math.max(0, target.intermediateCount - 1);
      break;
  }
}

function isBucketEmpty(bucket: BucketTotals): boolean {
  return (
    bucket.buyCount === 0 &&
    bucket.sellCount === 0 &&
    bucket.arbCount === 0 &&
    bucket.intermediateCount === 0
  );
}

interface NamedBucketTotals {
  directionalPyth: number;
  directionalUsd: number;
  directionalCount: number;
  nonDirectionalPyth: number;
  nonDirectionalUsd: number;
  nonDirectionalCount: number;
}

function emptyNamedBucketTotals(): NamedBucketTotals {
  return {
    directionalPyth: 0,
    directionalUsd: 0,
    directionalCount: 0,
    nonDirectionalPyth: 0,
    nonDirectionalUsd: 0,
    nonDirectionalCount: 0,
  };
}

function addTradeToNamedBucket(
  target: NamedBucketTotals,
  trade: Pick<ClassifiedTrade, "kind" | "pythAmount" | "usdValue">,
): void {
  const usd = trade.usdValue ?? 0;
  if (trade.kind === "BUY" || trade.kind === "SELL") {
    target.directionalPyth += trade.pythAmount;
    target.directionalUsd += usd;
    target.directionalCount += 1;
  } else {
    target.nonDirectionalPyth += trade.pythAmount;
    target.nonDirectionalUsd += usd;
    target.nonDirectionalCount += 1;
  }
}

async function upsertNamedBuckets(
  ctx: MutationCtx,
  table: "pythDexVenueBuckets" | "pythDexRouterBuckets",
  deltas: Map<string, { bucketStart: number; name: string; totals: NamedBucketTotals }>,
): Promise<void> {
  for (const { bucketStart, name, totals } of deltas.values()) {
    const existing = await ctx.db
      .query(table)
      .withIndex("by_bucketStart_and_name", (q) =>
        q.eq("bucketStart", bucketStart).eq("name", name),
      )
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        directionalPyth: existing.directionalPyth + totals.directionalPyth,
        directionalUsd: existing.directionalUsd + totals.directionalUsd,
        directionalCount: existing.directionalCount + totals.directionalCount,
        nonDirectionalPyth: existing.nonDirectionalPyth + totals.nonDirectionalPyth,
        nonDirectionalUsd: existing.nonDirectionalUsd + totals.nonDirectionalUsd,
        nonDirectionalCount: existing.nonDirectionalCount + totals.nonDirectionalCount,
      });
    } else {
      await ctx.db.insert(table, {
        bucketStart,
        name,
        ...totals,
      });
    }
  }
}

function hourStart(timestampMs: number): number {
  return Math.floor(timestampMs / HOUR_MS) * HOUR_MS;
}

function dayStart(timestampMs: number): number {
  return Math.floor(timestampMs / DAY_MS) * DAY_MS;
}

function resolveFrom(window: keyof typeof TRADE_WINDOWS, to: number): number {
  const duration = TRADE_WINDOWS[window];
  if (duration === null) return 0;
  return Math.max(0, to - duration);
}

async function getOrInitSyncState(ctx: MutationCtx) {
  const existing = await ctx.db
    .query("pythDexSyncState")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .unique();
  if (existing) return existing;
  const id = await ctx.db.insert("pythDexSyncState", {
    key: "main",
    trackedPoolCount: 0,
    totalTradesStored: 0,
  });
  return (await ctx.db.get(id))!;
}

export const acquireSyncLock = internalMutation({
  args: {
    runId: v.string(),
    now: v.number(),
    ttlMs: v.number(),
  },
  returns: v.object({
    acquired: v.boolean(),
    lastGoodPrices: v.object({
      pythPrice: v.number(),
      solPrice: v.number(),
    }),
  }),
  handler: async (ctx, args) => {
    const state = await getOrInitSyncState(ctx);
    const lastGoodPrices = {
      pythPrice: state.lastGoodPythPrice ?? 0,
      solPrice: state.lastGoodSolPrice ?? 0,
    };

    if (
      state.syncLockUntil &&
      state.syncLockUntil > args.now &&
      state.syncRunId !== args.runId
    ) {
      return { acquired: false, lastGoodPrices };
    }

    await ctx.db.patch(state._id, {
      syncLockUntil: args.now + Math.max(1_000, args.ttlMs),
      syncRunId: args.runId,
    });
    return { acquired: true, lastGoodPrices };
  },
});

export const releaseSyncLock = internalMutation({
  args: { runId: v.string() },
  returns: v.object({ released: v.boolean() }),
  handler: async (ctx, args) => {
    const state = await ctx.db
      .query("pythDexSyncState")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    if (!state || state.syncRunId !== args.runId) {
      return { released: false };
    }
    await ctx.db.patch(state._id, {
      syncLockUntil: 0,
      syncRunId: undefined,
    });
    return { released: true };
  },
});

export const upsertPools = internalMutation({
  args: {
    pools: v.array(poolInputValidator),
    discoveredAt: v.number(),
  },
  returns: v.object({ activeCount: v.number() }),
  handler: async (ctx, args) => {
    if (args.pools.length === 0) {
      return { activeCount: 0 };
    }

    const dedupedPools: typeof args.pools = [];
    const incomingAddresses = new Set<string>();
    for (const pool of args.pools) {
      if (incomingAddresses.has(pool.poolAddress)) continue;
      incomingAddresses.add(pool.poolAddress);
      dedupedPools.push(pool);
    }

    const activePools = await ctx.db
      .query("pythDexPools")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();

    for (const existing of activePools) {
      if (!incomingAddresses.has(existing.poolAddress)) {
        await ctx.db.patch(existing._id, { active: false });
      }
    }

    for (const pool of dedupedPools) {
      const existing = await ctx.db
        .query("pythDexPools")
        .withIndex("by_poolAddress", (q) => q.eq("poolAddress", pool.poolAddress))
        .unique();
      if (existing) {
        const pythVaults =
          pool.pythVaults.length > 0 ? pool.pythVaults : existing.pythVaults;
        await ctx.db.patch(existing._id, {
          dex: pool.dex,
          poolType: pool.poolType,
          quoteMint: pool.quoteMint,
          quoteSymbol: pool.quoteSymbol,
          pythVaults,
          liquidityUsd: pool.liquidityUsd,
          volume24hUsd: pool.volume24hUsd,
          active: true,
          discoveredAt: args.discoveredAt,
        });
      } else {
        await ctx.db.insert("pythDexPools", {
          ...pool,
          active: true,
          discoveredAt: args.discoveredAt,
        });
      }
    }

    const state = await getOrInitSyncState(ctx);
    await ctx.db.patch(state._id, {
      lastPoolDiscoveryAt: args.discoveredAt,
      trackedPoolCount: dedupedPools.length,
    });

    return { activeCount: dedupedPools.length };
  },
});

export const listActivePools = internalQuery({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("pythDexPools"),
      _creationTime: v.number(),
      poolAddress: v.string(),
      dex: v.string(),
      poolType: v.string(),
      quoteMint: v.string(),
      quoteSymbol: v.string(),
      pythVaults: v.array(v.string()),
      liquidityUsd: v.number(),
      volume24hUsd: v.number(),
      active: v.boolean(),
      lastSignature: v.optional(v.string()),
      lastSlot: v.optional(v.number()),
      lastSyncedAt: v.optional(v.number()),
      discoveredAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    return await ctx.db
      .query("pythDexPools")
      .withIndex("by_active", (q) => q.eq("active", true))
      .take(50);
  },
});

export const filterExistingSignatures = internalQuery({
  args: { signatures: v.array(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const slice = args.signatures.slice(0, MAX_FILTER_SIGNATURES);
    const existing: string[] = [];
    for (
      let offset = 0;
      offset < slice.length;
      offset += FILTER_SIGNATURES_CHUNK_SIZE
    ) {
      const chunk = slice.slice(offset, offset + FILTER_SIGNATURES_CHUNK_SIZE);
      const matches = await Promise.all(
        chunk.map((signature) =>
          ctx.db
            .query("pythDexTrades")
            .withIndex("by_signature", (q) => q.eq("signature", signature))
            .first(),
        ),
      );
      for (let i = 0; i < chunk.length; i++) {
        if (matches[i]) existing.push(chunk[i]);
      }
    }
    return existing;
  },
});

export const recordSyncBatch = internalMutation({
  args: {
    trades: v.array(tradeInputValidator),
    poolCursors: v.array(
      v.object({
        poolAddress: v.string(),
        lastSignature: v.optional(v.string()),
        lastSlot: v.optional(v.number()),
      }),
    ),
    syncedAt: v.number(),
    status: v.union(v.literal("ok"), v.literal("error")),
    error: v.optional(v.union(v.string(), v.null())),
    runId: v.optional(v.string()),
    releaseLock: v.optional(v.boolean()),
    lastGoodPythPrice: v.optional(v.number()),
    lastGoodSolPrice: v.optional(v.number()),
  },
  returns: v.object({ insertedCount: v.number() }),
  handler: async (ctx, args) => {
    let insertedCount = 0;
    const bucketDeltas = new Map<number, BucketTotals>();
    const venueDeltas = new Map<
      string,
      { bucketStart: number; name: string; totals: NamedBucketTotals }
    >();
    const routerDeltas = new Map<
      string,
      { bucketStart: number; name: string; totals: NamedBucketTotals }
    >();
    const traderDeltas = new Map<
      string,
      {
        dayStart: number;
        trader: string;
        buyPyth: number;
        sellPyth: number;
        usdVolume: number;
        tradeCount: number;
      }
    >();

    for (const trade of args.trades) {
      const duplicate = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_signature", (q) => q.eq("signature", trade.signature))
        .first();
      if (duplicate) continue;

      await ctx.db.insert("pythDexTrades", trade);
      insertedCount += 1;

      const bucketKey = hourStart(trade.blockTime);
      const bucket = bucketDeltas.get(bucketKey) ?? emptyBucketTotals();
      addTradeToBucket(bucket, trade);
      bucketDeltas.set(bucketKey, bucket);

      const venueKey = `${bucketKey}\0${trade.dex}`;
      const venueEntry = venueDeltas.get(venueKey) ?? {
        bucketStart: bucketKey,
        name: trade.dex,
        totals: emptyNamedBucketTotals(),
      };
      addTradeToNamedBucket(venueEntry.totals, trade);
      venueDeltas.set(venueKey, venueEntry);

      const routerKey = `${bucketKey}\0${trade.router}`;
      const routerEntry = routerDeltas.get(routerKey) ?? {
        bucketStart: bucketKey,
        name: trade.router,
        totals: emptyNamedBucketTotals(),
      };
      addTradeToNamedBucket(routerEntry.totals, trade);
      routerDeltas.set(routerKey, routerEntry);

      if (trade.kind === "BUY" || trade.kind === "SELL") {
        const traderDayStart = dayStart(trade.blockTime);
        const traderKey = `${traderDayStart}\0${trade.trader}`;
        const traderEntry = traderDeltas.get(traderKey) ?? {
          dayStart: traderDayStart,
          trader: trade.trader,
          buyPyth: 0,
          sellPyth: 0,
          usdVolume: 0,
          tradeCount: 0,
        };
        if (trade.kind === "BUY") traderEntry.buyPyth += trade.pythAmount;
        else traderEntry.sellPyth += trade.pythAmount;
        traderEntry.usdVolume += trade.usdValue ?? 0;
        traderEntry.tradeCount += 1;
        traderDeltas.set(traderKey, traderEntry);
      }
    }

    for (const [bucketStart, delta] of bucketDeltas.entries()) {
      const existing = await ctx.db
        .query("pythDexBuckets")
        .withIndex("by_bucketStart", (q) => q.eq("bucketStart", bucketStart))
        .unique();
      if (existing) {
        const merged: BucketTotals = {
          buyPyth: existing.buyPyth,
          sellPyth: existing.sellPyth,
          arbPyth: existing.arbPyth,
          intermediatePyth: existing.intermediatePyth,
          buyUsd: existing.buyUsd,
          sellUsd: existing.sellUsd,
          arbUsd: existing.arbUsd,
          intermediateUsd: existing.intermediateUsd,
          buyCount: existing.buyCount,
          sellCount: existing.sellCount,
          arbCount: existing.arbCount,
          intermediateCount: existing.intermediateCount,
        };
        mergeBucketTotals(merged, delta);
        await ctx.db.patch(existing._id, merged);
      } else {
        await ctx.db.insert("pythDexBuckets", {
          bucketStart,
          ...delta,
        });
      }
    }

    await upsertNamedBuckets(ctx, "pythDexVenueBuckets", venueDeltas);
    await upsertNamedBuckets(ctx, "pythDexRouterBuckets", routerDeltas);

    for (const {
      dayStart: dStart,
      trader,
      buyPyth,
      sellPyth,
      usdVolume,
      tradeCount,
    } of traderDeltas.values()) {
      const existing = await ctx.db
        .query("pythDexTraderBuckets")
        .withIndex("by_dayStart_and_trader", (q) =>
          q.eq("dayStart", dStart).eq("trader", trader),
        )
        .unique();
      if (existing) {
        await ctx.db.patch(existing._id, {
          buyPyth: existing.buyPyth + buyPyth,
          sellPyth: existing.sellPyth + sellPyth,
          usdVolume: existing.usdVolume + usdVolume,
          tradeCount: existing.tradeCount + tradeCount,
        });
      } else {
        await ctx.db.insert("pythDexTraderBuckets", {
          dayStart: dStart,
          trader,
          buyPyth,
          sellPyth,
          usdVolume,
          tradeCount,
        });
      }
    }

    for (const cursor of args.poolCursors) {
      const pool = await ctx.db
        .query("pythDexPools")
        .withIndex("by_poolAddress", (q) => q.eq("poolAddress", cursor.poolAddress))
        .unique();
      if (pool) {
        const incomingSlot = cursor.lastSlot;
        const existingSlot = pool.lastSlot;
        const slotRegressed =
          incomingSlot !== undefined &&
          existingSlot !== undefined &&
          incomingSlot < existingSlot;

        const patch: {
          lastSignature?: string;
          lastSlot?: number;
          lastSyncedAt: number;
        } = {
          lastSyncedAt: args.syncedAt,
        };
        if (!slotRegressed) {
          if (cursor.lastSignature) {
            patch.lastSignature = cursor.lastSignature;
          }
          if (incomingSlot !== undefined) {
            patch.lastSlot = incomingSlot;
          }
        }
        await ctx.db.patch(pool._id, patch);
      }
    }

    const activePools = await ctx.db
      .query("pythDexPools")
      .withIndex("by_active", (q) => q.eq("active", true))
      .take(50);

    const state = await getOrInitSyncState(ctx);
    const shouldReleaseLock = Boolean(
      args.releaseLock && args.runId && state.syncRunId === args.runId,
    );
    await ctx.db.patch(state._id, {
      lastSyncAt: args.syncedAt,
      lastSyncStatus: args.status,
      lastSyncError: args.error ?? null,
      trackedPoolCount: activePools.length,
      totalTradesStored: state.totalTradesStored + insertedCount,
      ...(args.lastGoodPythPrice && args.lastGoodPythPrice > 0
        ? { lastGoodPythPrice: args.lastGoodPythPrice }
        : {}),
      ...(args.lastGoodSolPrice && args.lastGoodSolPrice > 0
        ? { lastGoodSolPrice: args.lastGoodSolPrice }
        : {}),
      ...(shouldReleaseLock
        ? { syncLockUntil: 0, syncRunId: undefined }
        : {}),
    });

    return { insertedCount };
  },
});

export const pruneOldTrades = internalMutation({
  args: {
    retentionDays: v.optional(v.number()),
    batchSize: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.object({
    deletedCount: v.number(),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const retentionDays = Math.max(
      1,
      args.retentionDays ?? DEFAULT_TRADE_RETENTION_DAYS,
    );
    const batchSize = Math.min(
      1_000,
      Math.max(1, Math.floor(args.batchSize ?? DEFAULT_PRUNE_BATCH_SIZE)),
    );
    const now = args.now ?? Date.now();
    const cutoff = now - retentionDays * DAY_MS;

    const rows = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime", (q) => q.lt("blockTime", cutoff))
      .take(batchSize);

    for (const row of rows) {
      await ctx.db.delete(row._id);
    }

    const hasMore = rows.length === batchSize;
    if (hasMore) {
      await ctx.scheduler.runAfter(0, internal.pythTrading.pruneOldTrades, {
        retentionDays,
        batchSize,
        now,
      });
    }

    return { deletedCount: rows.length, hasMore };
  },
});

export const status = query({
  args: {},
  returns: v.object({
    state: v.object({
      lastPoolDiscoveryAt: v.union(v.number(), v.null()),
      lastSyncAt: v.union(v.number(), v.null()),
      lastSyncStatus: v.union(v.literal("ok"), v.literal("error"), v.null()),
      lastSyncError: v.union(v.string(), v.null()),
      trackedPoolCount: v.number(),
      totalTradesStored: v.number(),
    }),
    pools: v.array(
      v.object({
        poolAddress: v.string(),
        dex: v.string(),
        poolType: v.string(),
        quoteMint: v.string(),
        quoteSymbol: v.string(),
        pythVaults: v.array(v.string()),
        liquidityUsd: v.number(),
        volume24hUsd: v.number(),
        lastSignature: v.union(v.string(), v.null()),
        lastSyncedAt: v.union(v.number(), v.null()),
      }),
    ),
  }),
  handler: async (ctx) => {
    const state = await ctx.db
      .query("pythDexSyncState")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    const pools = await ctx.db
      .query("pythDexPools")
      .withIndex("by_active", (q) => q.eq("active", true))
      .take(50);

    pools.sort((a, b) => b.volume24hUsd - a.volume24hUsd);

    return {
      state: {
        lastPoolDiscoveryAt: state?.lastPoolDiscoveryAt ?? null,
        lastSyncAt: state?.lastSyncAt ?? null,
        lastSyncStatus: state?.lastSyncStatus ?? null,
        lastSyncError: state?.lastSyncError ?? null,
        trackedPoolCount: state?.trackedPoolCount ?? pools.length,
        totalTradesStored: state?.totalTradesStored ?? 0,
      },
      pools: pools.map((p) => ({
        poolAddress: p.poolAddress,
        dex: p.dex,
        poolType: p.poolType,
        quoteMint: p.quoteMint,
        quoteSymbol: p.quoteSymbol,
        pythVaults: p.pythVaults,
        liquidityUsd: p.liquidityUsd,
        volume24hUsd: p.volume24hUsd,
        lastSignature: p.lastSignature ?? null,
        lastSyncedAt: p.lastSyncedAt ?? null,
      })),
    };
  },
});

export const overview = query({
  args: { window: windowValidator, to: v.number() },
  returns: v.object({
    summary: v.object({
      ...bucketTotalsValidator,
      netPyth: v.number(),
    }),
    series: v.array(
      v.object({
        time: v.number(),
        ...bucketTotalsValidator,
      }),
    ),
    from: v.number(),
    to: v.number(),
    granularity: v.union(v.literal("5m"), v.literal("1h"), v.literal("1d")),
    truncated: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.to) || args.to <= 0) {
      throw new Error("Invalid window end");
    }

    const from = resolveFrom(args.window, args.to);
    const summary = emptyBucketTotals();
    const seriesMap = new Map<number, BucketTotals>();

    if (args.window === "1h") {
      const trades = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime", (q) =>
          q.gte("blockTime", from).lte("blockTime", args.to),
        )
        .order("desc")
        .take(MAX_OVERVIEW_TRADES);

      for (const trade of trades) {
        addTradeToBucket(summary, trade);
        const slot = Math.floor(trade.blockTime / FIVE_MIN_MS) * FIVE_MIN_MS;
        const point = seriesMap.get(slot) ?? emptyBucketTotals();
        addTradeToBucket(point, trade);
        seriesMap.set(slot, point);
      }

      return {
        summary: {
          ...summary,
          netPyth: summary.buyPyth - summary.sellPyth,
        },
        series: [...seriesMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([time, point]) => ({ time, ...point })),
        from,
        to: args.to,
        granularity: "5m" as const,
        truncated: trades.length === MAX_OVERVIEW_TRADES,
      };
    }

    const startBucket = args.window === "all" ? 0 : hourStart(from);
    const endBucket = hourStart(args.to);
    const granularity =
      args.window === "30d" || args.window === "all" ? ("1d" as const) : ("1h" as const);
    const stepMs = granularity === "1d" ? DAY_MS : HOUR_MS;

    const buckets = await ctx.db
      .query("pythDexBuckets")
      .withIndex("by_bucketStart", (q) =>
        q.gte("bucketStart", startBucket).lte("bucketStart", endBucket),
      )
      .order("desc")
      .take(MAX_OVERVIEW_BUCKETS);

    const loadedBucketStarts = new Set<number>();
    for (const bucket of buckets) {
      loadedBucketStarts.add(bucket.bucketStart);
      const totals: BucketTotals = {
        buyPyth: bucket.buyPyth,
        sellPyth: bucket.sellPyth,
        arbPyth: bucket.arbPyth,
        intermediatePyth: bucket.intermediatePyth,
        buyUsd: bucket.buyUsd,
        sellUsd: bucket.sellUsd,
        arbUsd: bucket.arbUsd,
        intermediateUsd: bucket.intermediateUsd,
        buyCount: bucket.buyCount,
        sellCount: bucket.sellCount,
        arbCount: bucket.arbCount,
        intermediateCount: bucket.intermediateCount,
      };
      mergeBucketTotals(summary, totals);
      const slot = Math.floor(bucket.bucketStart / stepMs) * stepMs;
      const point = seriesMap.get(slot) ?? emptyBucketTotals();
      mergeBucketTotals(point, totals);
      seriesMap.set(slot, point);
    }

    let edgeTruncated = false;
    if (args.window === "6h" || args.window === "24h") {
      // Subtract partial-hour edge trades outside [from, args.to] so 6h/24h
      // align cleanly with exact timestamps instead of overcounting by up to +59m.
      const edgeTrades = [];
      if (from > startBucket && loadedBucketStarts.has(startBucket)) {
        const preWindowTrades = await ctx.db
          .query("pythDexTrades")
          .withIndex("by_blockTime", (q) =>
            q.gte("blockTime", startBucket).lt("blockTime", from),
          )
          .take(MAX_OVERVIEW_TRADES);
        if (preWindowTrades.length === MAX_OVERVIEW_TRADES) {
          edgeTruncated = true;
        }
        edgeTrades.push(...preWindowTrades);
      }

      const endBucketExclusive = endBucket + HOUR_MS;
      if (args.to + 1 < endBucketExclusive && loadedBucketStarts.has(endBucket)) {
        const postWindowTrades = await ctx.db
          .query("pythDexTrades")
          .withIndex("by_blockTime", (q) =>
            q.gt("blockTime", args.to).lt("blockTime", endBucketExclusive),
          )
          .take(MAX_OVERVIEW_TRADES);
        if (postWindowTrades.length === MAX_OVERVIEW_TRADES) {
          edgeTruncated = true;
        }
        edgeTrades.push(...postWindowTrades);
      }

      for (const trade of edgeTrades) {
        subtractTradeFromBucket(summary, trade);
        const slot = Math.floor(hourStart(trade.blockTime) / stepMs) * stepMs;
        const point = seriesMap.get(slot);
        if (point) {
          subtractTradeFromBucket(point, trade);
          if (isBucketEmpty(point)) {
            seriesMap.delete(slot);
          }
        }
      }
    }

    return {
      summary: {
        ...summary,
        netPyth: summary.buyPyth - summary.sellPyth,
      },
      series: [...seriesMap.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([time, point]) => ({ time, ...point })),
      from,
      to: args.to,
      granularity,
      truncated: buckets.length === MAX_OVERVIEW_BUCKETS || edgeTruncated,
    };
  },
});

export const breakdown = query({
  args: {
    window: windowValidator,
    to: v.number(),
    includeNonDirectional: v.boolean(),
  },
  returns: v.object({
    buyers: v.array(
      v.object({
        trader: v.string(),
        buyPyth: v.number(),
        sellPyth: v.number(),
        netPyth: v.number(),
        usdVolume: v.number(),
        tradeCount: v.number(),
      }),
    ),
    sellers: v.array(
      v.object({
        trader: v.string(),
        buyPyth: v.number(),
        sellPyth: v.number(),
        netPyth: v.number(),
        usdVolume: v.number(),
        tradeCount: v.number(),
      }),
    ),
    venues: v.array(
      v.object({
        name: v.string(),
        tradeCount: v.number(),
        pythVolume: v.number(),
        usdVolume: v.number(),
      }),
    ),
    routers: v.array(
      v.object({
        name: v.string(),
        tradeCount: v.number(),
        pythVolume: v.number(),
        usdVolume: v.number(),
      }),
    ),
    truncated: v.boolean(),
    venuesExact: v.boolean(),
    tradersExact: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.to) || args.to <= 0) {
      throw new Error("Invalid window end");
    }
    const from = resolveFrom(args.window, args.to);

    let byTrader = new Map<
      string,
      { buyPyth: number; sellPyth: number; usdVolume: number; tradeCount: number }
    >();
    let byVenue = new Map<
      string,
      { tradeCount: number; pythVolume: number; usdVolume: number }
    >();
    let byRouter = new Map<
      string,
      { tradeCount: number; pythVolume: number; usdVolume: number }
    >();

    let useVenueRollup = false;
    let useRouterRollup = false;
    let useTraderRollup = false;
    let truncated = false;
    let venuesExact = false;
    let tradersExact = false;

    if (args.window !== "1h") {
      const startBucket = args.window === "all" ? 0 : hourStart(from);
      const endBucket = hourStart(args.to);
      const startDay = args.window === "all" ? 0 : dayStart(from);
      const endDay = dayStart(args.to);
      const endDayExclusive = endDay + DAY_MS;

      const [dayFlowBuckets, venueBuckets, routerBuckets, traderBuckets] =
        await Promise.all([
          ctx.db
            .query("pythDexBuckets")
            .withIndex("by_bucketStart", (q) =>
              q.gte("bucketStart", startDay).lt("bucketStart", endDayExclusive),
            )
            .order("desc")
            .take(MAX_OVERVIEW_BUCKETS),
          ctx.db
            .query("pythDexVenueBuckets")
            .withIndex("by_bucketStart", (q) =>
              q.gte("bucketStart", startBucket).lte("bucketStart", endBucket),
            )
            .order("desc")
            .take(MAX_OVERVIEW_BUCKETS),
          ctx.db
            .query("pythDexRouterBuckets")
            .withIndex("by_bucketStart", (q) =>
              q.gte("bucketStart", startBucket).lte("bucketStart", endBucket),
            )
            .order("desc")
            .take(MAX_OVERVIEW_BUCKETS),
          ctx.db
            .query("pythDexTraderBuckets")
            .withIndex("by_dayStart", (q) =>
              q.gte("dayStart", startDay).lte("dayStart", endDay),
            )
            .order("desc")
            .take(MAX_OVERVIEW_BUCKETS),
        ]);

      let expectedWindowTotalTrades = 0;
      let expectedDayDirectionalTrades = 0;
      let expectedDayNonDirectionalTrades = 0;
      for (const bucket of dayFlowBuckets) {
        const dir = bucket.buyCount + bucket.sellCount;
        const nonDir = bucket.arbCount + bucket.intermediateCount;
        expectedDayDirectionalTrades += dir;
        expectedDayNonDirectionalTrades += nonDir;
        if (
          bucket.bucketStart >= startBucket &&
          bucket.bucketStart <= endBucket
        ) {
          expectedWindowTotalTrades += dir + nonDir;
        }
      }

      let venueRollupTotalTrades = 0;
      for (const bucket of venueBuckets) {
        venueRollupTotalTrades +=
          bucket.directionalCount + bucket.nonDirectionalCount;
      }

      let routerRollupTotalTrades = 0;
      for (const bucket of routerBuckets) {
        routerRollupTotalTrades +=
          bucket.directionalCount + bucket.nonDirectionalCount;
      }

      let traderRollupDirectionalTrades = 0;
      for (const bucket of traderBuckets) {
        traderRollupDirectionalTrades += bucket.tradeCount;
      }

      const flowComplete = dayFlowBuckets.length < MAX_OVERVIEW_BUCKETS;
      useVenueRollup =
        flowComplete &&
        venueBuckets.length > 0 &&
        venueBuckets.length < MAX_OVERVIEW_BUCKETS &&
        expectedWindowTotalTrades > 0 &&
        venueRollupTotalTrades === expectedWindowTotalTrades;
      useRouterRollup =
        flowComplete &&
        routerBuckets.length > 0 &&
        routerBuckets.length < MAX_OVERVIEW_BUCKETS &&
        expectedWindowTotalTrades > 0 &&
        routerRollupTotalTrades === expectedWindowTotalTrades;
      useTraderRollup =
        flowComplete &&
        traderBuckets.length < MAX_OVERVIEW_BUCKETS &&
        ((expectedDayDirectionalTrades > 0 &&
          traderBuckets.length > 0 &&
          traderRollupDirectionalTrades === expectedDayDirectionalTrades) ||
          (expectedDayDirectionalTrades === 0 &&
            expectedDayNonDirectionalTrades > 0 &&
            traderBuckets.length === 0));

      const venueBucketHours = new Set<number>();
      const routerBucketHours = new Set<number>();

      if (useVenueRollup) {
        for (const bucket of venueBuckets) {
          venueBucketHours.add(bucket.bucketStart);
          const count =
            bucket.directionalCount +
            (args.includeNonDirectional ? bucket.nonDirectionalCount : 0);
          if (count <= 0) continue;
          const pythVolume =
            bucket.directionalPyth +
            (args.includeNonDirectional ? bucket.nonDirectionalPyth : 0);
          const usdVolume =
            bucket.directionalUsd +
            (args.includeNonDirectional ? bucket.nonDirectionalUsd : 0);
          const stat = byVenue.get(bucket.name) ?? {
            tradeCount: 0,
            pythVolume: 0,
            usdVolume: 0,
          };
          stat.tradeCount += count;
          stat.pythVolume += pythVolume;
          stat.usdVolume += usdVolume;
          byVenue.set(bucket.name, stat);
        }
      }

      if (useRouterRollup) {
        for (const bucket of routerBuckets) {
          routerBucketHours.add(bucket.bucketStart);
          const count =
            bucket.directionalCount +
            (args.includeNonDirectional ? bucket.nonDirectionalCount : 0);
          if (count <= 0) continue;
          const pythVolume =
            bucket.directionalPyth +
            (args.includeNonDirectional ? bucket.nonDirectionalPyth : 0);
          const usdVolume =
            bucket.directionalUsd +
            (args.includeNonDirectional ? bucket.nonDirectionalUsd : 0);
          const stat = byRouter.get(bucket.name) ?? {
            tradeCount: 0,
            pythVolume: 0,
            usdVolume: 0,
          };
          stat.tradeCount += count;
          stat.pythVolume += pythVolume;
          stat.usdVolume += usdVolume;
          byRouter.set(bucket.name, stat);
        }
      }

      if (useTraderRollup) {
        for (const bucket of traderBuckets) {
          const stat = byTrader.get(bucket.trader) ?? {
            buyPyth: 0,
            sellPyth: 0,
            usdVolume: 0,
            tradeCount: 0,
          };
          stat.buyPyth += bucket.buyPyth;
          stat.sellPyth += bucket.sellPyth;
          stat.usdVolume += bucket.usdVolume;
          stat.tradeCount += bucket.tradeCount;
          byTrader.set(bucket.trader, stat);
        }
        tradersExact = true;
      }

      if (
        (args.window === "6h" || args.window === "24h") &&
        (useVenueRollup || useRouterRollup)
      ) {
        const edgeTrades = [];
        if (
          from > startBucket &&
          (venueBucketHours.has(startBucket) ||
            routerBucketHours.has(startBucket))
        ) {
          const preTrades = await ctx.db
            .query("pythDexTrades")
            .withIndex("by_blockTime", (q) =>
              q.gte("blockTime", startBucket).lt("blockTime", from),
            )
            .take(MAX_OVERVIEW_TRADES);
          edgeTrades.push(...preTrades);
        }
        const endBucketExclusive = endBucket + HOUR_MS;
        if (
          args.to + 1 < endBucketExclusive &&
          (venueBucketHours.has(endBucket) || routerBucketHours.has(endBucket))
        ) {
          const postTrades = await ctx.db
            .query("pythDexTrades")
            .withIndex("by_blockTime", (q) =>
              q.gt("blockTime", args.to).lt("blockTime", endBucketExclusive),
            )
            .take(MAX_OVERVIEW_TRADES);
          edgeTrades.push(...postTrades);
        }

        for (const trade of edgeTrades) {
          const isDirectional = trade.kind === "BUY" || trade.kind === "SELL";
          if (!isDirectional && !args.includeNonDirectional) continue;
          const usd = trade.usdValue ?? 0;
          const bStart = hourStart(trade.blockTime);

          if (useVenueRollup && venueBucketHours.has(bStart)) {
            const stat = byVenue.get(trade.dex);
            if (stat) {
              stat.tradeCount = Math.max(0, stat.tradeCount - 1);
              stat.pythVolume = Math.max(0, stat.pythVolume - trade.pythAmount);
              stat.usdVolume = Math.max(0, stat.usdVolume - usd);
              if (stat.tradeCount === 0) byVenue.delete(trade.dex);
            }
          }
          if (useRouterRollup && routerBucketHours.has(bStart)) {
            const stat = byRouter.get(trade.router);
            if (stat) {
              stat.tradeCount = Math.max(0, stat.tradeCount - 1);
              stat.pythVolume = Math.max(0, stat.pythVolume - trade.pythAmount);
              stat.usdVolume = Math.max(0, stat.usdVolume - usd);
              if (stat.tradeCount === 0) byRouter.delete(trade.router);
            }
          }
        }
      }

      if (useVenueRollup && useRouterRollup) {
        venuesExact = true;
      }
    }

    const needsTradeScan =
      args.window === "1h" ||
      !useVenueRollup ||
      !useRouterRollup ||
      !useTraderRollup;

    if (needsTradeScan) {
      const trades = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime", (q) =>
          q.gte("blockTime", from).lte("blockTime", args.to),
        )
        .order("desc")
        .take(MAX_BREAKDOWN_TRADES);

      const scannedTrader = new Map<
        string,
        {
          buyPyth: number;
          sellPyth: number;
          usdVolume: number;
          tradeCount: number;
        }
      >();
      const scannedVenue = new Map<
        string,
        { tradeCount: number; pythVolume: number; usdVolume: number }
      >();
      const scannedRouter = new Map<
        string,
        { tradeCount: number; pythVolume: number; usdVolume: number }
      >();

      for (const trade of trades) {
        const usd = trade.usdValue ?? 0;
        const isDirectional = trade.kind === "BUY" || trade.kind === "SELL";

        if (isDirectional && !useTraderRollup) {
          const traderStat = scannedTrader.get(trade.trader) ?? {
            buyPyth: 0,
            sellPyth: 0,
            usdVolume: 0,
            tradeCount: 0,
          };
          if (trade.kind === "BUY") traderStat.buyPyth += trade.pythAmount;
          else traderStat.sellPyth += trade.pythAmount;
          traderStat.usdVolume += usd;
          traderStat.tradeCount += 1;
          scannedTrader.set(trade.trader, traderStat);
        }

        if (isDirectional || args.includeNonDirectional) {
          if (!useVenueRollup) {
            const venueStat = scannedVenue.get(trade.dex) ?? {
              tradeCount: 0,
              pythVolume: 0,
              usdVolume: 0,
            };
            venueStat.tradeCount += 1;
            venueStat.pythVolume += trade.pythAmount;
            venueStat.usdVolume += usd;
            scannedVenue.set(trade.dex, venueStat);
          }

          if (!useRouterRollup) {
            const routerStat = scannedRouter.get(trade.router) ?? {
              tradeCount: 0,
              pythVolume: 0,
              usdVolume: 0,
            };
            routerStat.tradeCount += 1;
            routerStat.pythVolume += trade.pythAmount;
            routerStat.usdVolume += usd;
            scannedRouter.set(trade.router, routerStat);
          }
        }
      }

      if (!useTraderRollup) {
        byTrader = scannedTrader;
        tradersExact =
          args.window === "1h"
            ? trades.length < MAX_BREAKDOWN_TRADES
            : trades.length === 0;
      }
      if (!useVenueRollup) {
        byVenue = scannedVenue;
      }
      if (!useRouterRollup) {
        byRouter = scannedRouter;
      }
      if (!useVenueRollup || !useRouterRollup) {
        venuesExact = trades.length < MAX_BREAKDOWN_TRADES;
      }
      truncated = trades.length === MAX_BREAKDOWN_TRADES;
    }

    const traderRows = [...byTrader.entries()].map(([trader, stat]) => ({
      trader,
      ...stat,
      netPyth: stat.buyPyth - stat.sellPyth,
    }));

    const buyers = traderRows
      .filter((row) => row.netPyth > 0)
      .sort((a, b) => b.netPyth - a.netPyth || a.trader.localeCompare(b.trader))
      .slice(0, 10);

    const sellers = traderRows
      .filter((row) => row.netPyth < 0)
      .sort((a, b) => a.netPyth - b.netPyth || a.trader.localeCompare(b.trader))
      .slice(0, 10);

    const venues = [...byVenue.entries()]
      .map(([name, stat]) => ({ name, ...stat }))
      .sort((a, b) => b.pythVolume - a.pythVolume || a.name.localeCompare(b.name));

    const routers = [...byRouter.entries()]
      .map(([name, stat]) => ({ name, ...stat }))
      .sort((a, b) => b.pythVolume - a.pythVolume || a.name.localeCompare(b.name));

    return {
      buyers,
      sellers,
      venues,
      routers,
      truncated,
      venuesExact,
      tradersExact,
    };
  },
});

export const recentTrades = query({
  args: {
    paginationOpts: paginationOptsValidator,
    kind: v.optional(tradeKindValidator),
    dex: v.optional(v.string()),
    trader: v.optional(v.string()),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
  },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.id("pythDexTrades"),
        _creationTime: v.number(),
        ...tradeInputValidator.fields,
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.min(50, Math.max(1, args.paginationOpts.numItems));
    const opts = { ...args.paginationOpts, numItems };
    const from = args.from ?? 0;
    const to = args.to ?? Number.MAX_SAFE_INTEGER;
    const trader = args.trader?.trim();
    const dex = args.dex?.trim();

    let baseQuery;
    let usedDexIndex = false;
    if (trader) {
      baseQuery = ctx.db
        .query("pythDexTrades")
        .withIndex("by_trader_and_blockTime", (q) =>
          q.eq("trader", trader).gte("blockTime", from).lte("blockTime", to),
        );
    } else if (dex) {
      usedDexIndex = true;
      baseQuery = ctx.db
        .query("pythDexTrades")
        .withIndex("by_dex_and_blockTime", (q) =>
          q.eq("dex", dex).gte("blockTime", from).lte("blockTime", to),
        );
    } else if (args.kind) {
      baseQuery = ctx.db
        .query("pythDexTrades")
        .withIndex("by_kind_and_blockTime", (q) =>
          q.eq("kind", args.kind!).gte("blockTime", from).lte("blockTime", to),
        );
    } else {
      baseQuery = ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime", (q) =>
          q.gte("blockTime", from).lte("blockTime", to),
        );
    }

    const needsKindFilter = Boolean((trader || usedDexIndex) && args.kind);
    const needsDexFilter = Boolean(!usedDexIndex && dex);

    const finalQuery =
      needsKindFilter || needsDexFilter
        ? baseQuery.filter((q) => {
            if (needsKindFilter && needsDexFilter) {
              return q.and(
                q.eq(q.field("kind"), args.kind!),
                q.eq(q.field("dex"), dex!),
              );
            }
            if (needsKindFilter) {
              return q.eq(q.field("kind"), args.kind!);
            }
            return q.eq(q.field("dex"), dex!);
          })
        : baseQuery;

    const result = await finalQuery.order("desc").paginate(opts);
    return {
      page: result.page,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

export const triggerSync = mutation({
  args: {},
  returns: v.object({ scheduled: v.boolean() }),
  handler: async (ctx) => {
    if (process.env.PYTH_TRADING_SYNC_ENABLED === "false") {
      return { scheduled: false };
    }

    const state = await getOrInitSyncState(ctx);
    const now = Date.now();

    if (state.syncLockUntil && state.syncLockUntil > now) {
      return { scheduled: false };
    }
    if (state.lastSyncAt && now - state.lastSyncAt < TRIGGER_SYNC_COOLDOWN_MS) {
      return { scheduled: false };
    }

    const runId = `manual-${now}-${Math.random().toString(36).slice(2, 10)}`;
    await ctx.db.patch(state._id, {
      syncLockUntil: now + TRIGGER_SYNC_PRELOCK_MS,
      syncRunId: runId,
    });

    await ctx.scheduler.runAfter(0, internal.pythTradingSync.syncTrades, {
      runId,
    });
    return { scheduled: true };
  },
});
