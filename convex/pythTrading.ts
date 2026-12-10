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
const TRIGGER_SYNC_COOLDOWN_MS = 15_000;
const MAX_BREAKDOWN_TRADES = 2_000;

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

function hourStart(timestampMs: number): number {
  return Math.floor(timestampMs / HOUR_MS) * HOUR_MS;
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

export const upsertPools = internalMutation({
  args: {
    pools: v.array(poolInputValidator),
    discoveredAt: v.number(),
  },
  returns: v.object({ activeCount: v.number() }),
  handler: async (ctx, args) => {
    const incomingAddresses = new Set(args.pools.map((p) => p.poolAddress));
    const existingPools = await ctx.db.query("pythDexPools").take(100);

    for (const existing of existingPools) {
      if (!incomingAddresses.has(existing.poolAddress) && existing.active) {
        await ctx.db.patch(existing._id, { active: false });
      }
    }

    for (const pool of args.pools) {
      const existing = existingPools.find((p) => p.poolAddress === pool.poolAddress);
      if (existing) {
        await ctx.db.patch(existing._id, {
          dex: pool.dex,
          poolType: pool.poolType,
          quoteMint: pool.quoteMint,
          quoteSymbol: pool.quoteSymbol,
          pythVaults: pool.pythVaults,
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
      trackedPoolCount: args.pools.length,
    });

    return { activeCount: args.pools.length };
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
    const existing: string[] = [];
    for (const signature of args.signatures.slice(0, 200)) {
      const match = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_signature", (q) => q.eq("signature", signature))
        .first();
      if (match) existing.push(signature);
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
      }),
    ),
    syncedAt: v.number(),
    status: v.union(v.literal("ok"), v.literal("error")),
    error: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.object({ insertedCount: v.number() }),
  handler: async (ctx, args) => {
    let insertedCount = 0;
    const bucketDeltas = new Map<number, BucketTotals>();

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

    for (const cursor of args.poolCursors) {
      const pool = await ctx.db
        .query("pythDexPools")
        .withIndex("by_poolAddress", (q) => q.eq("poolAddress", cursor.poolAddress))
        .unique();
      if (pool) {
        await ctx.db.patch(pool._id, {
          ...(cursor.lastSignature ? { lastSignature: cursor.lastSignature } : {}),
          lastSyncedAt: args.syncedAt,
        });
      }
    }

    const activePools = await ctx.db
      .query("pythDexPools")
      .withIndex("by_active", (q) => q.eq("active", true))
      .take(50);

    const state = await getOrInitSyncState(ctx);
    await ctx.db.patch(state._id, {
      lastSyncAt: args.syncedAt,
      lastSyncStatus: args.status,
      lastSyncError: args.error ?? null,
      trackedPoolCount: activePools.length,
      totalTradesStored: state.totalTradesStored + insertedCount,
    });

    return { insertedCount };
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
        .take(2_000);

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
      .take(9_000);

    for (const bucket of buckets) {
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
  }),
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.to) || args.to <= 0) {
      throw new Error("Invalid window end");
    }
    const from = resolveFrom(args.window, args.to);
    const trades = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime", (q) =>
        q.gte("blockTime", from).lte("blockTime", args.to),
      )
      .order("desc")
      .take(MAX_BREAKDOWN_TRADES);

    const byTrader = new Map<
      string,
      { buyPyth: number; sellPyth: number; usdVolume: number; tradeCount: number }
    >();
    const byVenue = new Map<
      string,
      { tradeCount: number; pythVolume: number; usdVolume: number }
    >();
    const byRouter = new Map<
      string,
      { tradeCount: number; pythVolume: number; usdVolume: number }
    >();

    for (const trade of trades) {
      const usd = trade.usdValue ?? 0;
      const isDirectional = trade.kind === "BUY" || trade.kind === "SELL";

      if (isDirectional) {
        const traderStat = byTrader.get(trade.trader) ?? {
          buyPyth: 0,
          sellPyth: 0,
          usdVolume: 0,
          tradeCount: 0,
        };
        if (trade.kind === "BUY") traderStat.buyPyth += trade.pythAmount;
        else traderStat.sellPyth += trade.pythAmount;
        traderStat.usdVolume += usd;
        traderStat.tradeCount += 1;
        byTrader.set(trade.trader, traderStat);
      }

      if (isDirectional || args.includeNonDirectional) {
        const venueStat = byVenue.get(trade.dex) ?? {
          tradeCount: 0,
          pythVolume: 0,
          usdVolume: 0,
        };
        venueStat.tradeCount += 1;
        venueStat.pythVolume += trade.pythAmount;
        venueStat.usdVolume += usd;
        byVenue.set(trade.dex, venueStat);

        const routerStat = byRouter.get(trade.router) ?? {
          tradeCount: 0,
          pythVolume: 0,
          usdVolume: 0,
        };
        routerStat.tradeCount += 1;
        routerStat.pythVolume += trade.pythAmount;
        routerStat.usdVolume += usd;
        byRouter.set(trade.router, routerStat);
      }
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
      truncated: trades.length === MAX_BREAKDOWN_TRADES,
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
    if (trader) {
      baseQuery = ctx.db
        .query("pythDexTrades")
        .withIndex("by_trader_and_blockTime", (q) =>
          q.eq("trader", trader).gte("blockTime", from).lte("blockTime", to),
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

    const filtered = baseQuery.filter((q) => {
      const conditions = [];
      if (trader && args.kind) {
        conditions.push(q.eq(q.field("kind"), args.kind));
      }
      if (dex) {
        conditions.push(q.eq(q.field("dex"), dex));
      }
      if (conditions.length === 0) return true;
      if (conditions.length === 1) return conditions[0];
      return q.and(conditions[0], conditions[1]);
    });

    const result = await filtered.order("desc").paginate(opts);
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
    const state = await ctx.db
      .query("pythDexSyncState")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();

    const now = Date.now();
    if (state?.lastSyncAt && now - state.lastSyncAt < TRIGGER_SYNC_COOLDOWN_MS) {
      return { scheduled: false };
    }

    await ctx.scheduler.runAfter(0, internal.pythTradingSync.syncTrades, {});
    return { scheduled: true };
  },
});
