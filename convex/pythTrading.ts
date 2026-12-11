import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { tradeKindValidator } from "./schema";
import {
  HOUR_MS,
  TRADE_WINDOWS,
  type TradeWindow,
} from "../lib/trading/constants";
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
const DEFAULT_TRADE_RETENTION_DAYS = 7;
const DEFAULT_PRUNE_BATCH_SIZE = 500;
const HYSTERESIS_EXIT_CYCLES = 4;
const ROLLUP_BATCH_SIZE = 500;
const MAX_KNOWN_OWNERS = 2_000;
const SUMMARY_CACHE_FRESH_MS = 10 * 60_000;
const SUMMARY_CACHE_REFRESH_MS = 2 * 60_000;

const ALL_WINDOWS: readonly TradeWindow[] = [
  "1h",
  "6h",
  "24h",
  "7d",
  "30d",
  "all",
];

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
  txns24h: v.optional(v.number()),
  pythVaultBalance: v.optional(v.number()),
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

const knownOwnerInputValidator = v.object({
  address: v.string(),
  ownerProgram: v.string(),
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

interface OverviewResult {
  summary: BucketTotals & { netPyth: number };
  series: Array<{ time: number } & BucketTotals>;
  from: number;
  to: number;
  granularity: "5m" | "1h" | "1d";
  truncated: boolean;
}

interface BreakdownResult {
  buyers: Array<{
    trader: string;
    buyPyth: number;
    sellPyth: number;
    netPyth: number;
    usdVolume: number;
    tradeCount: number;
  }>;
  sellers: Array<{
    trader: string;
    buyPyth: number;
    sellPyth: number;
    netPyth: number;
    usdVolume: number;
    tradeCount: number;
  }>;
  venues: Array<{
    name: string;
    tradeCount: number;
    pythVolume: number;
    usdVolume: number;
  }>;
  routers: Array<{
    name: string;
    tradeCount: number;
    pythVolume: number;
    usdVolume: number;
  }>;
  truncated: boolean;
  venuesExact: boolean;
  tradersExact: boolean;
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

function addTradeToBucket(
  target: BucketTotals,
  trade: Pick<ClassifiedTrade, "kind" | "pythAmount" | "usdValue">,
): void {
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
      target.intermediatePyth = Math.max(
        0,
        target.intermediatePyth - trade.pythAmount,
      );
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
  deltas: Map<
    string,
    { bucketStart: number; name: string; totals: NamedBucketTotals }
  >,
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
        nonDirectionalPyth:
          existing.nonDirectionalPyth + totals.nonDirectionalPyth,
        nonDirectionalUsd: existing.nonDirectionalUsd + totals.nonDirectionalUsd,
        nonDirectionalCount:
          existing.nonDirectionalCount + totals.nonDirectionalCount,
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

async function foldTradesIntoRollups(
  ctx: MutationCtx,
  trades: Array<
    Pick<
      ClassifiedTrade,
      "blockTime" | "kind" | "pythAmount" | "usdValue" | "dex" | "router" | "trader"
    >
  >,
): Promise<void> {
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

  for (const trade of trades) {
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
}

function hourStart(timestampMs: number): number {
  return Math.floor(timestampMs / HOUR_MS) * HOUR_MS;
}

function dayStart(timestampMs: number): number {
  return Math.floor(timestampMs / DAY_MS) * DAY_MS;
}

function resolveFrom(window: TradeWindow, to: number): number {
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

type ReadableCtx = QueryCtx | MutationCtx;

interface FlowBucketDoc extends BucketTotals {
  bucketStart: number;
}

interface NamedBucketDoc extends NamedBucketTotals {
  bucketStart: number;
  name: string;
}

interface TraderBucketDoc {
  dayStart: number;
  trader: string;
  buyPyth: number;
  sellPyth: number;
  usdVolume: number;
  tradeCount: number;
}

interface TradeSliceDoc {
  blockTime: number;
  kind: ClassifiedTrade["kind"];
  pythAmount: number;
  usdValue: number | null;
  trader: string;
  dex: string;
  router: string;
}

function buildOverviewFromBuckets(
  window: Exclude<TradeWindow, "1h">,
  from: number,
  to: number,
  buckets: FlowBucketDoc[],
  bucketsHitCap: boolean,
  edgeTrades: TradeSliceDoc[],
  edgeTruncated: boolean,
): OverviewResult {
  const summary = emptyBucketTotals();
  const seriesMap = new Map<number, BucketTotals>();
  const granularity =
    window === "30d" || window === "all" ? ("1d" as const) : ("1h" as const);
  const stepMs = granularity === "1d" ? DAY_MS : HOUR_MS;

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

  return {
    summary: {
      ...summary,
      netPyth: summary.buyPyth - summary.sellPyth,
    },
    series: [...seriesMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([time, point]) => ({ time, ...point })),
    from,
    to,
    granularity,
    truncated: bucketsHitCap || edgeTruncated,
  };
}

function buildOverview1h(
  from: number,
  to: number,
  trades: TradeSliceDoc[],
): OverviewResult {
  const summary = emptyBucketTotals();
  const seriesMap = new Map<number, BucketTotals>();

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
    to,
    granularity: "5m" as const,
    truncated: trades.length === MAX_OVERVIEW_TRADES,
  };
}

async function computeOverview(
  ctx: ReadableCtx,
  window: TradeWindow,
  to: number,
): Promise<OverviewResult> {
  const from = resolveFrom(window, to);

  if (window === "1h") {
    const trades = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime", (q) =>
        q.gte("blockTime", from).lte("blockTime", to),
      )
      .order("desc")
      .take(MAX_OVERVIEW_TRADES);
    return buildOverview1h(from, to, trades);
  }

  const startBucket = window === "all" ? 0 : hourStart(from);
  const endBucket = hourStart(to);

  const buckets = await ctx.db
    .query("pythDexBuckets")
    .withIndex("by_bucketStart", (q) =>
      q.gte("bucketStart", startBucket).lte("bucketStart", endBucket),
    )
    .order("desc")
    .take(MAX_OVERVIEW_BUCKETS);

  const loadedBucketStarts = new Set(buckets.map((b) => b.bucketStart));
  const edgeTrades: TradeSliceDoc[] = [];
  let edgeTruncated = false;

  if (window === "6h" || window === "24h") {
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
    if (to + 1 < endBucketExclusive && loadedBucketStarts.has(endBucket)) {
      const postWindowTrades = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime", (q) =>
          q.gt("blockTime", to).lt("blockTime", endBucketExclusive),
        )
        .take(MAX_OVERVIEW_TRADES);
      if (postWindowTrades.length === MAX_OVERVIEW_TRADES) {
        edgeTruncated = true;
      }
      edgeTrades.push(...postWindowTrades);
    }
  }

  return buildOverviewFromBuckets(
    window,
    from,
    to,
    buckets,
    buckets.length === MAX_OVERVIEW_BUCKETS,
    edgeTrades,
    edgeTruncated,
  );
}

function finalizeBreakdownMaps(
  byTrader: Map<
    string,
    { buyPyth: number; sellPyth: number; usdVolume: number; tradeCount: number }
  >,
  byVenue: Map<
    string,
    { tradeCount: number; pythVolume: number; usdVolume: number }
  >,
  byRouter: Map<
    string,
    { tradeCount: number; pythVolume: number; usdVolume: number }
  >,
  truncated: boolean,
  venuesExact: boolean,
  tradersExact: boolean,
): BreakdownResult {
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
}

function computeBreakdownFromLoadedData(params: {
  window: TradeWindow;
  from: number;
  to: number;
  includeNonDirectional: boolean;
  dayFlowBuckets: FlowBucketDoc[];
  dayFlowComplete: boolean;
  venueBuckets: NamedBucketDoc[];
  venueBucketsComplete: boolean;
  routerBuckets: NamedBucketDoc[];
  routerBucketsComplete: boolean;
  traderBuckets: TraderBucketDoc[];
  traderBucketsComplete: boolean;
  edgeTrades: TradeSliceDoc[];
  scannedTrades: TradeSliceDoc[] | null;
}): BreakdownResult {
  const {
    window,
    from,
    to,
    includeNonDirectional,
    dayFlowBuckets,
    dayFlowComplete,
    venueBuckets,
    venueBucketsComplete,
    routerBuckets,
    routerBucketsComplete,
    traderBuckets,
    traderBucketsComplete,
    edgeTrades,
    scannedTrades,
  } = params;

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

  if (window !== "1h") {
    const startBucket = window === "all" ? 0 : hourStart(from);
    const endBucket = hourStart(to);

    let expectedWindowTotalTrades = 0;
    let expectedDayDirectionalTrades = 0;
    let expectedDayNonDirectionalTrades = 0;
    for (const bucket of dayFlowBuckets) {
      const dir = bucket.buyCount + bucket.sellCount;
      const nonDir = bucket.arbCount + bucket.intermediateCount;
      expectedDayDirectionalTrades += dir;
      expectedDayNonDirectionalTrades += nonDir;
      if (bucket.bucketStart >= startBucket && bucket.bucketStart <= endBucket) {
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

    useVenueRollup =
      dayFlowComplete &&
      venueBuckets.length > 0 &&
      venueBucketsComplete &&
      expectedWindowTotalTrades > 0 &&
      venueRollupTotalTrades === expectedWindowTotalTrades;
    useRouterRollup =
      dayFlowComplete &&
      routerBuckets.length > 0 &&
      routerBucketsComplete &&
      expectedWindowTotalTrades > 0 &&
      routerRollupTotalTrades === expectedWindowTotalTrades;
    useTraderRollup =
      dayFlowComplete &&
      traderBucketsComplete &&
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
          (includeNonDirectional ? bucket.nonDirectionalCount : 0);
        if (count <= 0) continue;
        const pythVolume =
          bucket.directionalPyth +
          (includeNonDirectional ? bucket.nonDirectionalPyth : 0);
        const usdVolume =
          bucket.directionalUsd +
          (includeNonDirectional ? bucket.nonDirectionalUsd : 0);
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
          (includeNonDirectional ? bucket.nonDirectionalCount : 0);
        if (count <= 0) continue;
        const pythVolume =
          bucket.directionalPyth +
          (includeNonDirectional ? bucket.nonDirectionalPyth : 0);
        const usdVolume =
          bucket.directionalUsd +
          (includeNonDirectional ? bucket.nonDirectionalUsd : 0);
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
      (window === "6h" || window === "24h") &&
      (useVenueRollup || useRouterRollup)
    ) {
      for (const trade of edgeTrades) {
        const isDirectional = trade.kind === "BUY" || trade.kind === "SELL";
        if (!isDirectional && !includeNonDirectional) continue;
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
    window === "1h" || !useVenueRollup || !useRouterRollup || !useTraderRollup;

  if (needsTradeScan && scannedTrades !== null) {
    const scannedTrader = new Map<
      string,
      { buyPyth: number; sellPyth: number; usdVolume: number; tradeCount: number }
    >();
    const scannedVenue = new Map<
      string,
      { tradeCount: number; pythVolume: number; usdVolume: number }
    >();
    const scannedRouter = new Map<
      string,
      { tradeCount: number; pythVolume: number; usdVolume: number }
    >();

    for (const trade of scannedTrades) {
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

      if (isDirectional || includeNonDirectional) {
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
        window === "1h"
          ? scannedTrades.length < MAX_BREAKDOWN_TRADES
          : scannedTrades.length === 0;
    }
    if (!useVenueRollup) {
      byVenue = scannedVenue;
    }
    if (!useRouterRollup) {
      byRouter = scannedRouter;
    }
    if (!useVenueRollup || !useRouterRollup) {
      venuesExact = scannedTrades.length < MAX_BREAKDOWN_TRADES;
    }
    truncated = scannedTrades.length === MAX_BREAKDOWN_TRADES;
  }

  return finalizeBreakdownMaps(
    byTrader,
    byVenue,
    byRouter,
    truncated,
    venuesExact,
    tradersExact,
  );
}

async function computeBreakdown(
  ctx: ReadableCtx,
  window: TradeWindow,
  to: number,
  includeNonDirectional: boolean,
): Promise<BreakdownResult> {
  const from = resolveFrom(window, to);

  let dayFlowBuckets: FlowBucketDoc[] = [];
  let venueBuckets: NamedBucketDoc[] = [];
  let routerBuckets: NamedBucketDoc[] = [];
  let traderBuckets: TraderBucketDoc[] = [];
  const edgeTrades: TradeSliceDoc[] = [];

  if (window !== "1h") {
    const startBucket = window === "all" ? 0 : hourStart(from);
    const endBucket = hourStart(to);
    const startDay = window === "all" ? 0 : dayStart(from);
    const endDay = dayStart(to);
    const endDayExclusive = endDay + DAY_MS;

    [dayFlowBuckets, venueBuckets, routerBuckets, traderBuckets] =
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

    const venueHours = new Set(venueBuckets.map((b) => b.bucketStart));
    const routerHours = new Set(routerBuckets.map((b) => b.bucketStart));

    if (window === "6h" || window === "24h") {
      if (
        from > startBucket &&
        (venueHours.has(startBucket) || routerHours.has(startBucket))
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
        to + 1 < endBucketExclusive &&
        (venueHours.has(endBucket) || routerHours.has(endBucket))
      ) {
        const postTrades = await ctx.db
          .query("pythDexTrades")
          .withIndex("by_blockTime", (q) =>
            q.gt("blockTime", to).lt("blockTime", endBucketExclusive),
          )
          .take(MAX_OVERVIEW_TRADES);
        edgeTrades.push(...postTrades);
      }
    }
  }

  // First check whether rollups alone suffice so we avoid scanning raw trades unless needed.
  const preCheck = computeBreakdownFromLoadedData({
    window,
    from,
    to,
    includeNonDirectional,
    dayFlowBuckets,
    dayFlowComplete: dayFlowBuckets.length < MAX_OVERVIEW_BUCKETS,
    venueBuckets,
    venueBucketsComplete: venueBuckets.length < MAX_OVERVIEW_BUCKETS,
    routerBuckets,
    routerBucketsComplete: routerBuckets.length < MAX_OVERVIEW_BUCKETS,
    traderBuckets,
    traderBucketsComplete: traderBuckets.length < MAX_OVERVIEW_BUCKETS,
    edgeTrades,
    scannedTrades: null,
  });

  if (window !== "1h" && preCheck.venuesExact && preCheck.tradersExact) {
    return preCheck;
  }

  const scannedTrades = await ctx.db
    .query("pythDexTrades")
    .withIndex("by_blockTime", (q) =>
      q.gte("blockTime", from).lte("blockTime", to),
    )
    .order("desc")
    .take(MAX_BREAKDOWN_TRADES);

  return computeBreakdownFromLoadedData({
    window,
    from,
    to,
    includeNonDirectional,
    dayFlowBuckets,
    dayFlowComplete: dayFlowBuckets.length < MAX_OVERVIEW_BUCKETS,
    venueBuckets,
    venueBucketsComplete: venueBuckets.length < MAX_OVERVIEW_BUCKETS,
    routerBuckets,
    routerBucketsComplete: routerBuckets.length < MAX_OVERVIEW_BUCKETS,
    traderBuckets,
    traderBucketsComplete: traderBuckets.length < MAX_OVERVIEW_BUCKETS,
    edgeTrades,
    scannedTrades,
  });
}

async function refreshAllSummaryCaches(
  ctx: MutationCtx,
  now: number,
): Promise<void> {
  // Single-pass reads across all rollup tables shared by all 6 window snapshots.
  const [allFlowBuckets, allVenueBuckets, allRouterBuckets, allTraderBuckets] =
    await Promise.all([
      ctx.db
        .query("pythDexBuckets")
        .withIndex("by_bucketStart")
        .order("desc")
        .take(MAX_OVERVIEW_BUCKETS),
      ctx.db
        .query("pythDexVenueBuckets")
        .withIndex("by_bucketStart")
        .order("desc")
        .take(MAX_OVERVIEW_BUCKETS),
      ctx.db
        .query("pythDexRouterBuckets")
        .withIndex("by_bucketStart")
        .order("desc")
        .take(MAX_OVERVIEW_BUCKETS),
      ctx.db
        .query("pythDexTraderBuckets")
        .withIndex("by_dayStart")
        .order("desc")
        .take(MAX_OVERVIEW_BUCKETS),
    ]);

  const flowCompleteAll = allFlowBuckets.length < MAX_OVERVIEW_BUCKETS;
  const venueCompleteAll = allVenueBuckets.length < MAX_OVERVIEW_BUCKETS;
  const routerCompleteAll = allRouterBuckets.length < MAX_OVERVIEW_BUCKETS;
  const traderCompleteAll = allTraderBuckets.length < MAX_OVERVIEW_BUCKETS;
  const flowBucketStarts = new Set(allFlowBuckets.map((b) => b.bucketStart));

  const from1h = resolveFrom("1h", now);
  const trades1h = await ctx.db
    .query("pythDexTrades")
    .withIndex("by_blockTime", (q) =>
      q.gte("blockTime", from1h).lte("blockTime", now),
    )
    .order("desc")
    .take(MAX_OVERVIEW_TRADES);

  // Pre-fetch edge trades for 6h and 24h partial boundary hours.
  const endBucket = hourStart(now);
  const endBucketExclusive = endBucket + HOUR_MS;
  let postEdgeTrades: TradeSliceDoc[] = [];
  let postEdgeTruncated = false;
  if (now + 1 < endBucketExclusive && flowBucketStarts.has(endBucket)) {
    postEdgeTrades = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime", (q) =>
        q.gt("blockTime", now).lt("blockTime", endBucketExclusive),
      )
      .take(MAX_OVERVIEW_TRADES);
    postEdgeTruncated = postEdgeTrades.length === MAX_OVERVIEW_TRADES;
  }

  async function fetchPreEdge(fromMs: number): Promise<{
    trades: TradeSliceDoc[];
    truncated: boolean;
  }> {
    const startBucket = hourStart(fromMs);
    if (fromMs <= startBucket || !flowBucketStarts.has(startBucket)) {
      return { trades: [], truncated: false };
    }
    const rows = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime", (q) =>
        q.gte("blockTime", startBucket).lt("blockTime", fromMs),
      )
      .take(MAX_OVERVIEW_TRADES);
    return { trades: rows, truncated: rows.length === MAX_OVERVIEW_TRADES };
  }

  const [preEdge6h, preEdge24h] = await Promise.all([
    fetchPreEdge(resolveFrom("6h", now)),
    fetchPreEdge(resolveFrom("24h", now)),
  ]);

  const existingCaches = await ctx.db
    .query("pythDexSummaryCache")
    .take(ALL_WINDOWS.length + 10);
  const cacheByKey = new Map(existingCaches.map((doc) => [doc.key, doc]));

  for (const win of ALL_WINDOWS) {
    const from = resolveFrom(win, now);
    let overviewResult: OverviewResult;
    let breakdownDirResult: BreakdownResult;
    let breakdownAllResult: BreakdownResult;

    if (win === "1h") {
      overviewResult = buildOverview1h(from, now, trades1h);
      breakdownDirResult = computeBreakdownFromLoadedData({
        window: "1h",
        from,
        to: now,
        includeNonDirectional: false,
        dayFlowBuckets: [],
        dayFlowComplete: true,
        venueBuckets: [],
        venueBucketsComplete: true,
        routerBuckets: [],
        routerBucketsComplete: true,
        traderBuckets: [],
        traderBucketsComplete: true,
        edgeTrades: [],
        scannedTrades: trades1h,
      });
      breakdownAllResult = computeBreakdownFromLoadedData({
        window: "1h",
        from,
        to: now,
        includeNonDirectional: true,
        dayFlowBuckets: [],
        dayFlowComplete: true,
        venueBuckets: [],
        venueBucketsComplete: true,
        routerBuckets: [],
        routerBucketsComplete: true,
        traderBuckets: [],
        traderBucketsComplete: true,
        edgeTrades: [],
        scannedTrades: trades1h,
      });
    } else {
      const startBucket = win === "all" ? 0 : hourStart(from);
      const startDay = win === "all" ? 0 : dayStart(from);
      const endDay = dayStart(now);
      const endDayExclusive = endDay + DAY_MS;

      const winBuckets = allFlowBuckets.filter(
        (b) => b.bucketStart >= startBucket && b.bucketStart <= endBucket,
      );
      const dayFlowBuckets = allFlowBuckets.filter(
        (b) => b.bucketStart >= startDay && b.bucketStart < endDayExclusive,
      );
      const venueBuckets = allVenueBuckets.filter(
        (b) => b.bucketStart >= startBucket && b.bucketStart <= endBucket,
      );
      const routerBuckets = allRouterBuckets.filter(
        (b) => b.bucketStart >= startBucket && b.bucketStart <= endBucket,
      );
      const traderBuckets = allTraderBuckets.filter(
        (b) => b.dayStart >= startDay && b.dayStart <= endDay,
      );

      const preEdge =
        win === "6h"
          ? preEdge6h
          : win === "24h"
            ? preEdge24h
            : { trades: [], truncated: false };
      const edgeTrades =
        win === "6h" || win === "24h"
          ? [...preEdge.trades, ...postEdgeTrades]
          : [];
      const edgeTruncated =
        win === "6h" || win === "24h"
          ? preEdge.truncated || postEdgeTruncated
          : false;

      const oldestFlow =
        allFlowBuckets.length > 0
          ? allFlowBuckets[allFlowBuckets.length - 1].bucketStart
          : 0;
      const bucketsHitCap =
        !flowCompleteAll && (win === "all" || oldestFlow > startBucket);
      const dayFlowComplete =
        flowCompleteAll || (win !== "all" && oldestFlow <= startDay);

      const oldestVenue =
        allVenueBuckets.length > 0
          ? allVenueBuckets[allVenueBuckets.length - 1].bucketStart
          : 0;
      const venueBucketsComplete =
        venueCompleteAll || (win !== "all" && oldestVenue <= startBucket);

      const oldestRouter =
        allRouterBuckets.length > 0
          ? allRouterBuckets[allRouterBuckets.length - 1].bucketStart
          : 0;
      const routerBucketsComplete =
        routerCompleteAll || (win !== "all" && oldestRouter <= startBucket);

      const oldestTrader =
        allTraderBuckets.length > 0
          ? allTraderBuckets[allTraderBuckets.length - 1].dayStart
          : 0;
      const traderBucketsComplete =
        traderCompleteAll || (win !== "all" && oldestTrader <= startDay);

      overviewResult = buildOverviewFromBuckets(
        win,
        from,
        now,
        winBuckets,
        bucketsHitCap,
        edgeTrades,
        edgeTruncated,
      );

      const preDir = computeBreakdownFromLoadedData({
        window: win,
        from,
        to: now,
        includeNonDirectional: false,
        dayFlowBuckets,
        dayFlowComplete,
        venueBuckets,
        venueBucketsComplete,
        routerBuckets,
        routerBucketsComplete,
        traderBuckets,
        traderBucketsComplete,
        edgeTrades,
        scannedTrades: null,
      });

      let scannedTrades: TradeSliceDoc[] | null = null;
      if (!preDir.venuesExact || !preDir.tradersExact) {
        scannedTrades = await ctx.db
          .query("pythDexTrades")
          .withIndex("by_blockTime", (q) =>
            q.gte("blockTime", from).lte("blockTime", now),
          )
          .order("desc")
          .take(MAX_BREAKDOWN_TRADES);
      }

      breakdownDirResult =
        scannedTrades === null
          ? preDir
          : computeBreakdownFromLoadedData({
              window: win,
              from,
              to: now,
              includeNonDirectional: false,
              dayFlowBuckets,
              dayFlowComplete,
              venueBuckets,
              venueBucketsComplete,
              routerBuckets,
              routerBucketsComplete,
              traderBuckets,
              traderBucketsComplete,
              edgeTrades,
              scannedTrades,
            });

      breakdownAllResult = computeBreakdownFromLoadedData({
        window: win,
        from,
        to: now,
        includeNonDirectional: true,
        dayFlowBuckets,
        dayFlowComplete,
        venueBuckets,
        venueBucketsComplete,
        routerBuckets,
        routerBucketsComplete,
        traderBuckets,
        traderBucketsComplete,
        edgeTrades,
        scannedTrades,
      });
    }

    const payload = {
      key: win,
      computedAt: now,
      overviewJson: JSON.stringify(overviewResult),
      breakdownDirectionalJson: JSON.stringify(breakdownDirResult),
      breakdownAllJson: JSON.stringify(breakdownAllResult),
    };

    const existing = cacheByKey.get(win);
    if (existing) {
      await ctx.db.patch(existing._id, payload);
    } else {
      await ctx.db.insert("pythDexSummaryCache", payload);
    }
  }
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

export const getWebhookContext = internalQuery({
  args: {},
  returns: v.object({
    pools: v.array(
      v.object({
        poolAddress: v.string(),
        dex: v.string(),
        poolType: v.string(),
        pythVaults: v.array(v.string()),
      }),
    ),
    knownOwners: v.array(knownOwnerInputValidator),
    lastGoodPrices: v.object({
      pythPrice: v.number(),
      solPrice: v.number(),
    }),
    webhookAddressesHash: v.union(v.string(), v.null()),
  }),
  handler: async (ctx) => {
    const [pools, knownOwners, state] = await Promise.all([
      ctx.db
        .query("pythDexPools")
        .withIndex("by_active", (q) => q.eq("active", true))
        .take(50),
      ctx.db.query("pythKnownOwners").take(MAX_KNOWN_OWNERS),
      ctx.db
        .query("pythDexSyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
    ]);

    return {
      pools: pools.map((p) => ({
        poolAddress: p.poolAddress,
        dex: p.dex,
        poolType: p.poolType,
        pythVaults: p.pythVaults,
      })),
      knownOwners: knownOwners.map((o) => ({
        address: o.address,
        ownerProgram: o.ownerProgram,
      })),
      lastGoodPrices: {
        pythPrice: state?.lastGoodPythPrice ?? 0,
        solPrice: state?.lastGoodSolPrice ?? 0,
      },
      webhookAddressesHash: state?.webhookAddressesHash ?? null,
    };
  },
});

export const insertWebhookTrades = internalMutation({
  args: {
    trades: v.array(tradeInputValidator),
    newOwners: v.optional(v.array(knownOwnerInputValidator)),
    source: v.optional(v.union(v.literal("webhook"), v.literal("reconcile"))),
    receivedAt: v.optional(v.number()),
  },
  returns: v.object({ insertedCount: v.number() }),
  handler: async (ctx, args) => {
    let insertedCount = 0;

    for (const trade of args.trades) {
      const duplicate = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_signature", (q) => q.eq("signature", trade.signature))
        .first();
      if (duplicate) continue;

      await ctx.db.insert("pythDexTrades", trade);
      insertedCount += 1;
    }

    if (args.newOwners && args.newOwners.length > 0) {
      const updatedAt = args.receivedAt ?? Date.now();
      const seenAddresses = new Set<string>();
      for (const owner of args.newOwners) {
        if (!owner.address || !owner.ownerProgram) continue;
        if (seenAddresses.has(owner.address)) continue;
        seenAddresses.add(owner.address);

        const existing = await ctx.db
          .query("pythKnownOwners")
          .withIndex("by_address", (q) => q.eq("address", owner.address))
          .unique();
        if (existing) {
          if (existing.ownerProgram !== owner.ownerProgram) {
            await ctx.db.patch(existing._id, {
              ownerProgram: owner.ownerProgram,
              updatedAt,
            });
          }
        } else {
          await ctx.db.insert("pythKnownOwners", {
            address: owner.address,
            ownerProgram: owner.ownerProgram,
            updatedAt,
          });
        }
      }
    }

    return { insertedCount };
  },
});

export const recordWebhookSync = internalMutation({
  args: {
    webhookAddressesHash: v.string(),
    syncedAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const state = await getOrInitSyncState(ctx);
    await ctx.db.patch(state._id, {
      webhookAddressesHash: args.webhookAddressesHash,
      webhookLastSyncedAt: args.syncedAt,
    });
    return null;
  },
});

export const runIncrementalRollups = internalMutation({
  args: {
    now: v.optional(v.number()),
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    processedCount: v.number(),
    hasMore: v.boolean(),
    refreshedCache: v.boolean(),
    watermark: v.number(),
  }),
  handler: async (ctx, args) => {
    if (process.env.PYTH_TRADING_SYNC_ENABLED === "false" && !args.force) {
      return {
        processedCount: 0,
        hasMore: false,
        refreshedCache: false,
        watermark: 0,
      };
    }

    const now = args.now ?? Date.now();
    const state = await getOrInitSyncState(ctx);

    let watermark = state.lastRolledUpCreationTime;
    let watermarkInitialized = false;
    if (watermark === undefined) {
      const hasExistingBuckets =
        (await ctx.db.query("pythDexBuckets").first()) !== null;
      if (hasExistingBuckets) {
        // Migration guard: existing dev cloud already rolled up historical
        // trades synchronously up through state.lastSyncAt, so anchor the
        // watermark at the last pre-migration trade without skipping any
        // post-deploy webhook trades that arrived before the first 2m tick.
        if (state.lastSyncAt !== undefined) {
          const preMigrationLatest = await ctx.db
            .query("pythDexTrades")
            .withIndex("by_creation_time", (q) =>
              q.lte("_creationTime", state.lastSyncAt! + 10_000),
            )
            .order("desc")
            .first();
          watermark = preMigrationLatest?._creationTime ?? state.lastSyncAt;
        } else {
          const latestTrade = await ctx.db
            .query("pythDexTrades")
            .order("desc")
            .first();
          watermark = latestTrade?._creationTime ?? 0;
        }
      } else {
        watermark = 0;
      }
      watermarkInitialized = true;
    }

    const trades = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", watermark!))
      .order("asc")
      .take(ROLLUP_BATCH_SIZE);

    let newWatermark = watermark;
    if (trades.length > 0) {
      await foldTradesIntoRollups(ctx, trades);
      newWatermark = trades[trades.length - 1]._creationTime;
    }

    const hasMore = trades.length === ROLLUP_BATCH_SIZE;
    const statePatch: {
      lastRolledUpCreationTime?: number;
      totalTradesStored?: number;
      lastWebhookReceivedAt?: number;
      webhookTradeCount?: number;
      lastSyncAt?: number;
      lastSyncStatus?: "ok" | "error";
      lastSyncError?: string | null;
    } = {};

    if (watermarkInitialized || trades.length > 0) {
      statePatch.lastRolledUpCreationTime = newWatermark;
    }
    if (trades.length > 0) {
      const receivedTs = args.now ?? Math.floor(newWatermark);
      statePatch.totalTradesStored = state.totalTradesStored + trades.length;
      statePatch.lastWebhookReceivedAt = Math.max(
        state.lastWebhookReceivedAt ?? 0,
        receivedTs,
      );
      statePatch.webhookTradeCount =
        (state.webhookTradeCount ?? 0) + trades.length;
      statePatch.lastSyncAt = Math.max(state.lastSyncAt ?? 0, receivedTs);
      if (!state.lastSyncStatus) {
        statePatch.lastSyncStatus = "ok";
        statePatch.lastSyncError = null;
      }
    }

    if (Object.keys(statePatch).length > 0) {
      await ctx.db.patch(state._id, statePatch);
    }

    if (hasMore) {
      await ctx.scheduler.runAfter(
        0,
        internal.pythTrading.runIncrementalRollups,
        {
          ...(args.now !== undefined ? { now } : {}),
          ...(args.force ? { force: true } : {}),
        },
      );
    }

    let shouldRefreshCache = trades.length > 0 && !hasMore;
    if (!shouldRefreshCache) {
      const existingCaches = await ctx.db
        .query("pythDexSummaryCache")
        .take(ALL_WINDOWS.length + 1);
      if (existingCaches.length < ALL_WINDOWS.length) {
        shouldRefreshCache = true;
      } else if (!hasMore) {
        const oldestComputedAt = existingCaches.reduce(
          (min, doc) => Math.min(min, doc.computedAt),
          Infinity,
        );
        if (now - oldestComputedAt >= SUMMARY_CACHE_REFRESH_MS) {
          shouldRefreshCache = true;
        }
      }
    }

    if (shouldRefreshCache) {
      await refreshAllSummaryCaches(ctx, now);
    }

    return {
      processedCount: trades.length,
      hasMore,
      refreshedCache: shouldRefreshCache,
      watermark: newWatermark,
    };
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

    // 4-cycle (24h) hysteresis for missing pools; immediate exit on verified 0-balance vault.
    for (const existing of activePools) {
      if (!incomingAddresses.has(existing.poolAddress)) {
        const nextStreak = (existing.lowActivityStreak ?? 0) + 1;
        const shouldDeactivate =
          nextStreak >= HYSTERESIS_EXIT_CYCLES ||
          existing.pythVaultBalance === 0;
        await ctx.db.patch(existing._id, {
          lowActivityStreak: nextStreak,
          active: !shouldDeactivate,
        });
      }
    }

    for (const pool of dedupedPools) {
      const isZeroVault = pool.pythVaultBalance === 0;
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
          ...(pool.txns24h !== undefined ? { txns24h: pool.txns24h } : {}),
          ...(pool.pythVaultBalance !== undefined
            ? { pythVaultBalance: pool.pythVaultBalance }
            : {}),
          lowActivityStreak: isZeroVault ? HYSTERESIS_EXIT_CYCLES : 0,
          active: !isZeroVault,
          discoveredAt: args.discoveredAt,
        });
      } else if (!isZeroVault) {
        await ctx.db.insert("pythDexPools", {
          ...pool,
          lowActivityStreak: 0,
          active: true,
          discoveredAt: args.discoveredAt,
        });
      }
    }

    const updatedActivePools = await ctx.db
      .query("pythDexPools")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();

    const state = await getOrInitSyncState(ctx);
    await ctx.db.patch(state._id, {
      lastPoolDiscoveryAt: args.discoveredAt,
      trackedPoolCount: updatedActivePools.length,
    });

    return { activeCount: updatedActivePools.length };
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
      lowActivityStreak: v.optional(v.number()),
      txns24h: v.optional(v.number()),
      pythVaultBalance: v.optional(v.number()),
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

    // Insert any trades passed directly (runIncrementalRollups is the single
    // rollup writer so rollups are never double-counted).
    for (const trade of args.trades) {
      const duplicate = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_signature", (q) => q.eq("signature", trade.signature))
        .first();
      if (duplicate) continue;

      await ctx.db.insert("pythDexTrades", trade);
      insertedCount += 1;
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
      lastWebhookReceivedAt: v.union(v.number(), v.null()),
      webhookLastSyncedAt: v.union(v.number(), v.null()),
      webhookTradeCount: v.number(),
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
        lastWebhookReceivedAt: state?.lastWebhookReceivedAt ?? null,
        webhookLastSyncedAt: state?.webhookLastSyncedAt ?? null,
        webhookTradeCount: state?.webhookTradeCount ?? 0,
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

    const cached = await ctx.db
      .query("pythDexSummaryCache")
      .withIndex("by_key", (q) => q.eq("key", args.window))
      .unique();
    if (
      cached &&
      Math.abs(args.to - cached.computedAt) <= SUMMARY_CACHE_FRESH_MS
    ) {
      try {
        return JSON.parse(cached.overviewJson) as OverviewResult;
      } catch {
        // Fall back to live computation if cached JSON is malformed.
      }
    }

    return await computeOverview(ctx, args.window, args.to);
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

    const cached = await ctx.db
      .query("pythDexSummaryCache")
      .withIndex("by_key", (q) => q.eq("key", args.window))
      .unique();
    if (
      cached &&
      Math.abs(args.to - cached.computedAt) <= SUMMARY_CACHE_FRESH_MS
    ) {
      try {
        return JSON.parse(
          args.includeNonDirectional
            ? cached.breakdownAllJson
            : cached.breakdownDirectionalJson,
        ) as BreakdownResult;
      } catch {
        // Fall back to live computation if cached JSON is malformed.
      }
    }

    return await computeBreakdown(
      ctx,
      args.window,
      args.to,
      args.includeNonDirectional,
    );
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

    // Uses only the 3 lean indexes: by_trader_and_blockTime or by_blockTime,
    // applying .filter() for optional kind and dex over the 7-day raw window.
    const baseQuery = trader
      ? ctx.db
          .query("pythDexTrades")
          .withIndex("by_trader_and_blockTime", (q) =>
            q.eq("trader", trader).gte("blockTime", from).lte("blockTime", to),
          )
      : ctx.db
          .query("pythDexTrades")
          .withIndex("by_blockTime", (q) =>
            q.gte("blockTime", from).lte("blockTime", to),
          );

    const needsKindFilter = Boolean(args.kind);
    const needsDexFilter = Boolean(dex);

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
