import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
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
const MAX_SHORT_FLOW_BUCKETS = 100;
const MAX_SHORT_NAMED_BUCKETS = 1_000;
const MAX_SHORT_TRADER_BUCKETS = 2_500;
const MAX_LONG_FLOW_BUCKETS = 2_500;
const MAX_LONG_NAMED_BUCKETS = 3_000;
const MAX_LONG_TRADER_BUCKETS = 3_000;
const MAX_FILTER_SIGNATURES = 500;
const FILTER_SIGNATURES_CHUNK_SIZE = 100;
const DEFAULT_TRADE_RETENTION_DAYS = 3;
const WHALE_TRADE_RETENTION_DAYS = 7;
const KNOWN_OWNER_RETENTION_DAYS = 14;
const DEFAULT_PRUNE_BATCH_SIZE = 500;
const LEGACY_EOA_PRUNE_BATCH_SIZE = 200;
const KNOWN_OWNER_PRUNE_BATCH_SIZE = 200;
const NON_SWAP_SIG_RETENTION_MS = 48 * HOUR_MS;
const NON_SWAP_SIG_PRUNE_BATCH_SIZE = 500;
const MAX_NON_SWAP_SIGNATURES_PER_CALL = 200;
const HYSTERESIS_EXIT_CYCLES = 4;
const ROLLUP_BATCH_SIZE = 500;
const MAX_CANDIDATE_OWNER_LOOKUPS = 100;
const WHALE_TABLE_MIN_USD = 100;
const MAX_FILTERED_ROWS_READ = 600;
const DEFAULT_WHALE_BACKFILL_BATCH_SIZE = 500;
const MAX_WHALE_BACKFILL_BATCH_SIZE = 1_000;
const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const SHORT_CACHE_FRESH_MS = 40 * 60_000;
const SHORT_CACHE_REFRESH_MS = 30 * 60_000;
// Jitter tolerance so 30m cron scheduling jitter never skips a short (30m) or long (120m) refresh tick.
const SHORT_CACHE_JITTER_MS = 2 * 60_000;
const LONG_CACHE_REFRESH_MS = 120 * 60_000;
const LONG_CACHE_JITTER_MS = 3 * 60_000;
const LONG_CACHE_FRESH_MS = 135 * 60_000;
const MAX_LIVE_DELTA_TRADES = 500;
const DEFAULT_RESET_BATCH_SIZE = 400;
const MAX_RESET_BATCH_SIZE = 500;

const SHORT_WINDOWS = ["1h", "6h", "12h", "24h"] as const;
const LONG_WINDOWS = ["7d", "30d", "all"] as const;
type CachedTradeWindow =
  | (typeof SHORT_WINDOWS)[number]
  | (typeof LONG_WINDOWS)[number];

function isRawTradeWindow(window: TradeWindow): window is "1h" | "2h" {
  return window === "1h" || window === "2h";
}

function isLongWindow(window: TradeWindow): boolean {
  return window === "7d" || window === "30d" || window === "all";
}

function summaryCacheFreshMs(window: TradeWindow): number {
  return isLongWindow(window) ? LONG_CACHE_FRESH_MS : SHORT_CACHE_FRESH_MS;
}

const windowValidator = v.union(
  v.literal("1h"),
  v.literal("2h"),
  v.literal("6h"),
  v.literal("12h"),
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

interface WebhookPoolConfig {
  poolAddress: string;
  dex: string;
  poolType: string;
  pythVaults: string[];
}

function serializeWebhookPools(pools: WebhookPoolConfig[]): string {
  return JSON.stringify(
    pools.map((p) => ({
      a: p.poolAddress,
      d: p.dex,
      t: p.poolType,
      v: p.pythVaults,
    })),
  );
}

function parseWebhookPools(
  raw: string | undefined,
): WebhookPoolConfig[] | null {
  if (raw === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const pools: WebhookPoolConfig[] = [];
    for (const item of parsed) {
      if (
        !item ||
        typeof item !== "object" ||
        typeof (item as { a?: unknown }).a !== "string" ||
        typeof (item as { d?: unknown }).d !== "string" ||
        typeof (item as { t?: unknown }).t !== "string" ||
        !Array.isArray((item as { v?: unknown }).v) ||
        !(item as { v: unknown[] }).v.every(
          (vault) => typeof vault === "string",
        )
      ) {
        return null;
      }
      const compact = item as { a: string; d: string; t: string; v: string[] };
      pools.push({
        poolAddress: compact.a,
        dex: compact.d,
        poolType: compact.t,
        pythVaults: compact.v,
      });
    }
    return pools;
  } catch {
    return null;
  }
}

function isWhaleTableTrade(trade: Pick<ClassifiedTrade, "usdValue">): boolean {
  return (
    trade.usdValue !== null &&
    Number.isFinite(trade.usdValue) &&
    trade.usdValue >= WHALE_TABLE_MIN_USD
  );
}

async function insertWhaleTradeIfEligible(
  ctx: MutationCtx,
  trade: ClassifiedTrade,
): Promise<boolean> {
  if (!isWhaleTableTrade(trade)) return false;
  const duplicate = await ctx.db
    .query("pythWhaleTrades")
    .withIndex("by_signature", (q) => q.eq("signature", trade.signature))
    .first();
  if (duplicate) return false;
  await ctx.db.insert("pythWhaleTrades", trade);
  return true;
}

async function lookupKnownOwnersByAddresses(
  ctx: QueryCtx,
  addresses: string[],
): Promise<Array<{ address: string; ownerProgram: string }>> {
  const uniqueAddresses: string[] = [];
  const seen = new Set<string>();
  for (const addr of addresses) {
    if (!addr || seen.has(addr)) continue;
    seen.add(addr);
    uniqueAddresses.push(addr);
    if (uniqueAddresses.length >= MAX_CANDIDATE_OWNER_LOOKUPS) break;
  }
  if (uniqueAddresses.length === 0) return [];
  const docs = await Promise.all(
    uniqueAddresses.map((address) =>
      ctx.db
        .query("pythKnownOwners")
        .withIndex("by_address", (q) => q.eq("address", address))
        .unique(),
    ),
  );
  const results: Array<{ address: string; ownerProgram: string }> = [];
  for (const doc of docs) {
    if (doc) {
      results.push({
        address: doc.address,
        ownerProgram: doc.ownerProgram,
      });
    }
  }
  return results;
}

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

const overviewResultValidator = v.object({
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
});

const breakdownResultValidator = v.object({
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
});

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

function summarizeTradeMetadata(
  trades: Array<Pick<ClassifiedTrade, "blockTime" | "priceUsd">>,
): {
  minBlockTime: number | undefined;
  maxBlockTime: number | undefined;
  latestPriceUsd: number | undefined;
  latestPriceBlockTime: number;
} {
  let minBlockTime: number | undefined;
  let maxBlockTime: number | undefined;
  let latestPriceUsd: number | undefined;
  let latestPriceBlockTime = -1;

  for (const trade of trades) {
    if (minBlockTime === undefined || trade.blockTime < minBlockTime) {
      minBlockTime = trade.blockTime;
    }
    if (maxBlockTime === undefined || trade.blockTime > maxBlockTime) {
      maxBlockTime = trade.blockTime;
    }
    if (
      trade.priceUsd !== null &&
      Number.isFinite(trade.priceUsd) &&
      trade.priceUsd > 0 &&
      trade.blockTime >= latestPriceBlockTime
    ) {
      latestPriceBlockTime = trade.blockTime;
      latestPriceUsd = trade.priceUsd;
    }
  }

  return {
    minBlockTime,
    maxBlockTime,
    latestPriceUsd,
    latestPriceBlockTime,
  };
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

interface LiveDeltaTradeDoc extends TradeSliceDoc {
  _creationTime: number;
}

function buildOverviewFromBuckets(
  window: Exclude<TradeWindow, "1h" | "2h">,
  from: number,
  to: number,
  buckets: FlowBucketDoc[],
  bucketsHitCap: boolean,
): OverviewResult {
  const summary = emptyBucketTotals();
  const seriesMap = new Map<number, BucketTotals>();
  let granularity: "1h" | "1d";
  if (window === "30d") {
    granularity = "1d";
  } else if (window === "all") {
    let earliestBucketStart = Infinity;
    for (const bucket of buckets) {
      if (bucket.bucketStart < earliestBucketStart) {
        earliestBucketStart = bucket.bucketStart;
      }
    }
    const spanMs =
      buckets.length > 0 && Number.isFinite(earliestBucketStart)
        ? Math.max(0, to - earliestBucketStart)
        : 0;
    granularity = spanMs >= 7 * DAY_MS ? "1d" : "1h";
  } else {
    granularity = "1h";
  }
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
    truncated: bucketsHitCap,
  };
}

function buildOverview5m(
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

  if (isRawTradeWindow(window)) {
    const trades = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime", (q) =>
        q.gte("blockTime", from).lte("blockTime", to),
      )
      .order("desc")
      .take(MAX_OVERVIEW_TRADES);
    return buildOverview5m(from, to, trades);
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

  return buildOverviewFromBuckets(
    window,
    from,
    to,
    buckets,
    buckets.length === MAX_OVERVIEW_BUCKETS,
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
  scannedTrades: TradeSliceDoc[] | null;
}): { breakdown: BreakdownResult; needsTradeScan: boolean } {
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
  let venueCapped = false;
  let routerCapped = false;
  let traderCapped = false;
  let truncated = false;
  let venuesExact = false;
  let tradersExact = false;

  if (!isRawTradeWindow(window)) {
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

    venueCapped = !venueBucketsComplete && venueBuckets.length > 0;
    routerCapped = !routerBucketsComplete && routerBuckets.length > 0;
    traderCapped = !traderBucketsComplete && traderBuckets.length > 0;

    const venueRollupExact =
      dayFlowComplete &&
      venueBuckets.length > 0 &&
      venueBucketsComplete &&
      expectedWindowTotalTrades > 0 &&
      venueRollupTotalTrades === expectedWindowTotalTrades;
    const routerRollupExact =
      dayFlowComplete &&
      routerBuckets.length > 0 &&
      routerBucketsComplete &&
      expectedWindowTotalTrades > 0 &&
      routerRollupTotalTrades === expectedWindowTotalTrades;
    const traderRollupExact =
      dayFlowComplete &&
      traderBucketsComplete &&
      ((expectedDayDirectionalTrades > 0 &&
        traderBuckets.length > 0 &&
        traderRollupDirectionalTrades === expectedDayDirectionalTrades) ||
        (expectedDayDirectionalTrades === 0 &&
          expectedDayNonDirectionalTrades > 0 &&
          traderBuckets.length === 0));

    useVenueRollup = venueRollupExact || venueCapped;
    useRouterRollup = routerRollupExact || routerCapped;
    useTraderRollup = traderRollupExact || traderCapped;

    if (useVenueRollup) {
      for (const bucket of venueBuckets) {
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
      tradersExact = traderRollupExact;
    }

    if (venueRollupExact && routerRollupExact) {
      venuesExact = true;
    }

    if (venueCapped || routerCapped || traderCapped) {
      truncated = true;
    }
  }

  const needsTradeScan =
    isRawTradeWindow(window) ||
    !useVenueRollup ||
    !useRouterRollup ||
    !useTraderRollup;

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
      tradersExact = isRawTradeWindow(window)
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
      venuesExact =
        !venueCapped &&
        !routerCapped &&
        scannedTrades.length < MAX_BREAKDOWN_TRADES;
    }
    truncated = truncated || scannedTrades.length === MAX_BREAKDOWN_TRADES;
  }

  return {
    breakdown: finalizeBreakdownMaps(
      byTrader,
      byVenue,
      byRouter,
      truncated,
      venuesExact,
      tradersExact,
    ),
    needsTradeScan,
  };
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

  const flowLimit = isLongWindow(window)
    ? MAX_LONG_FLOW_BUCKETS
    : MAX_SHORT_FLOW_BUCKETS;
  const namedLimit = isLongWindow(window)
    ? MAX_LONG_NAMED_BUCKETS
    : MAX_SHORT_NAMED_BUCKETS;
  const traderLimit = isLongWindow(window)
    ? MAX_LONG_TRADER_BUCKETS
    : MAX_SHORT_TRADER_BUCKETS;

  if (!isRawTradeWindow(window)) {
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
          .take(flowLimit),
        ctx.db
          .query("pythDexVenueBuckets")
          .withIndex("by_bucketStart", (q) =>
            q.gte("bucketStart", startBucket).lte("bucketStart", endBucket),
          )
          .order("desc")
          .take(namedLimit),
        ctx.db
          .query("pythDexRouterBuckets")
          .withIndex("by_bucketStart", (q) =>
            q.gte("bucketStart", startBucket).lte("bucketStart", endBucket),
          )
          .order("desc")
          .take(namedLimit),
        ctx.db
          .query("pythDexTraderBuckets")
          .withIndex("by_dayStart", (q) =>
            q.gte("dayStart", startDay).lte("dayStart", endDay),
          )
          .order("desc")
          .take(traderLimit),
      ]);
  }

  // First check whether rollups alone suffice so we avoid scanning raw trades unless needed.
  const preCheck = computeBreakdownFromLoadedData({
    window,
    from,
    to,
    includeNonDirectional,
    dayFlowBuckets,
    dayFlowComplete: dayFlowBuckets.length < flowLimit,
    venueBuckets,
    venueBucketsComplete: venueBuckets.length < namedLimit,
    routerBuckets,
    routerBucketsComplete: routerBuckets.length < namedLimit,
    traderBuckets,
    traderBucketsComplete: traderBuckets.length < traderLimit,
    scannedTrades: null,
  });

  if (!preCheck.needsTradeScan) {
    return preCheck.breakdown;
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
    dayFlowComplete: dayFlowBuckets.length < flowLimit,
    venueBuckets,
    venueBucketsComplete: venueBuckets.length < namedLimit,
    routerBuckets,
    routerBucketsComplete: routerBuckets.length < namedLimit,
    traderBuckets,
    traderBucketsComplete: traderBuckets.length < traderLimit,
    scannedTrades,
  }).breakdown;
}

async function loadLiveDeltaTrades(
  ctx: QueryCtx,
  params: {
    watermarkCreationTime: number;
    cachedFrom: number;
    queryTo: number;
  },
): Promise<LiveDeltaTradeDoc[]> {
  if (params.queryTo < params.cachedFrom) {
    return [];
  }

  const candidates = await ctx.db
    .query("pythDexTrades")
    .withIndex("by_creation_time", (q) =>
      q.gt("_creationTime", params.watermarkCreationTime),
    )
    .order("desc")
    .take(MAX_LIVE_DELTA_TRADES);

  return candidates.filter(
    (trade) =>
      trade.blockTime >= params.cachedFrom &&
      trade.blockTime <= params.queryTo,
  );
}

function overlayDeltaTradesOnOverview(
  cached: OverviewResult,
  deltaTrades: LiveDeltaTradeDoc[],
): OverviewResult {
  if (deltaTrades.length === 0) {
    return cached;
  }

  const stepMs =
    cached.granularity === "5m"
      ? FIVE_MIN_MS
      : cached.granularity === "1d"
        ? DAY_MS
        : HOUR_MS;

  const summary: BucketTotals = {
    buyPyth: cached.summary.buyPyth,
    sellPyth: cached.summary.sellPyth,
    arbPyth: cached.summary.arbPyth,
    intermediatePyth: cached.summary.intermediatePyth,
    buyUsd: cached.summary.buyUsd,
    sellUsd: cached.summary.sellUsd,
    arbUsd: cached.summary.arbUsd,
    intermediateUsd: cached.summary.intermediateUsd,
    buyCount: cached.summary.buyCount,
    sellCount: cached.summary.sellCount,
    arbCount: cached.summary.arbCount,
    intermediateCount: cached.summary.intermediateCount,
  };

  const seriesMap = new Map<number, BucketTotals>();
  for (const point of cached.series) {
    seriesMap.set(point.time, {
      buyPyth: point.buyPyth,
      sellPyth: point.sellPyth,
      arbPyth: point.arbPyth,
      intermediatePyth: point.intermediatePyth,
      buyUsd: point.buyUsd,
      sellUsd: point.sellUsd,
      arbUsd: point.arbUsd,
      intermediateUsd: point.intermediateUsd,
      buyCount: point.buyCount,
      sellCount: point.sellCount,
      arbCount: point.arbCount,
      intermediateCount: point.intermediateCount,
    });
  }

  let maxDeltaBlockTime = cached.to;
  for (const trade of deltaTrades) {
    addTradeToBucket(summary, trade);
    const slot = Math.floor(trade.blockTime / stepMs) * stepMs;
    const point = seriesMap.get(slot) ?? emptyBucketTotals();
    addTradeToBucket(point, trade);
    seriesMap.set(slot, point);
    if (trade.blockTime > maxDeltaBlockTime) {
      maxDeltaBlockTime = trade.blockTime;
    }
  }

  return {
    ...cached,
    summary: {
      ...summary,
      netPyth: summary.buyPyth - summary.sellPyth,
    },
    series: [...seriesMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([time, point]) => ({ time, ...point })),
    to: maxDeltaBlockTime,
  };
}

function overlayDeltaTradesOnBreakdown(
  cached: BreakdownResult,
  deltaTrades: LiveDeltaTradeDoc[],
  includeNonDirectional: boolean,
): BreakdownResult {
  if (deltaTrades.length === 0) {
    return cached;
  }

  const byTrader = new Map<
    string,
    { buyPyth: number; sellPyth: number; usdVolume: number; tradeCount: number }
  >();
  for (const row of cached.buyers) {
    byTrader.set(row.trader, {
      buyPyth: row.buyPyth,
      sellPyth: row.sellPyth,
      usdVolume: row.usdVolume,
      tradeCount: row.tradeCount,
    });
  }
  for (const row of cached.sellers) {
    byTrader.set(row.trader, {
      buyPyth: row.buyPyth,
      sellPyth: row.sellPyth,
      usdVolume: row.usdVolume,
      tradeCount: row.tradeCount,
    });
  }

  const byVenue = new Map<
    string,
    { tradeCount: number; pythVolume: number; usdVolume: number }
  >();
  for (const row of cached.venues) {
    byVenue.set(row.name, {
      tradeCount: row.tradeCount,
      pythVolume: row.pythVolume,
      usdVolume: row.usdVolume,
    });
  }

  const byRouter = new Map<
    string,
    { tradeCount: number; pythVolume: number; usdVolume: number }
  >();
  for (const row of cached.routers) {
    byRouter.set(row.name, {
      tradeCount: row.tradeCount,
      pythVolume: row.pythVolume,
      usdVolume: row.usdVolume,
    });
  }

  for (const trade of deltaTrades) {
    const usd = trade.usdValue ?? 0;
    const isDirectional = trade.kind === "BUY" || trade.kind === "SELL";

    if (isDirectional) {
      const stat = byTrader.get(trade.trader) ?? {
        buyPyth: 0,
        sellPyth: 0,
        usdVolume: 0,
        tradeCount: 0,
      };
      if (trade.kind === "BUY") stat.buyPyth += trade.pythAmount;
      else stat.sellPyth += trade.pythAmount;
      stat.usdVolume += usd;
      stat.tradeCount += 1;
      byTrader.set(trade.trader, stat);
    }

    if (isDirectional || includeNonDirectional) {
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

  return finalizeBreakdownMaps(
    byTrader,
    byVenue,
    byRouter,
    cached.truncated,
    cached.venuesExact,
    cached.tradersExact,
  );
}

async function refreshSummaryCaches(
  ctx: MutationCtx,
  now: number,
  options: {
    refreshShort: boolean;
    refreshLong: boolean;
    summaryCacheIds: Record<string, Id<"pythDexSummaryCache">>;
    watermarkCreationTime: number;
    watermarkBlockTime: number;
  },
): Promise<{
  summaryCacheIds: Record<string, Id<"pythDexSummaryCache">>;
  cacheIdsChanged: boolean;
}> {
  const { refreshShort, refreshLong, watermarkCreationTime, watermarkBlockTime } =
    options;
  const nextCacheIds: Record<string, Id<"pythDexSummaryCache">> = {
    ...options.summaryCacheIds,
  };
  let cacheIdsChanged = false;
  const windowsToRefresh: CachedTradeWindow[] = [
    ...(refreshShort ? SHORT_WINDOWS : []),
    ...(refreshLong ? LONG_WINDOWS : []),
  ];
  if (windowsToRefresh.length === 0) {
    return { summaryCacheIds: nextCacheIds, cacheIdsChanged: false };
  }

  const endBucket = hourStart(now);
  const endDay = dayStart(now);

  let loadedFlowBuckets: FlowBucketDoc[];
  let loadedVenueBuckets: NamedBucketDoc[];
  let loadedRouterBuckets: NamedBucketDoc[];
  let loadedTraderBuckets: TraderBucketDoc[];
  let flowCompleteAll: boolean;
  let venueCompleteAll: boolean;
  let routerCompleteAll: boolean;
  let traderCompleteAll: boolean;

  if (!refreshLong) {
    // Short-window-only refresh: read ONLY indexed recent buckets (24h/48h) so
    // the 30m rollup cron never scans full historical rollup tables.
    const from24h = resolveFrom("24h", now);
    const shortBucketStart = hourStart(from24h);
    const shortDayStart = dayStart(from24h);

    [
      loadedFlowBuckets,
      loadedVenueBuckets,
      loadedRouterBuckets,
      loadedTraderBuckets,
    ] = await Promise.all([
      ctx.db
        .query("pythDexBuckets")
        .withIndex("by_bucketStart", (q) =>
          q.gte("bucketStart", shortDayStart).lte("bucketStart", endBucket),
        )
        .order("desc")
        .take(MAX_SHORT_FLOW_BUCKETS),
      ctx.db
        .query("pythDexVenueBuckets")
        .withIndex("by_bucketStart", (q) =>
          q.gte("bucketStart", shortBucketStart).lte("bucketStart", endBucket),
        )
        .order("desc")
        .take(MAX_SHORT_NAMED_BUCKETS),
      ctx.db
        .query("pythDexRouterBuckets")
        .withIndex("by_bucketStart", (q) =>
          q.gte("bucketStart", shortBucketStart).lte("bucketStart", endBucket),
        )
        .order("desc")
        .take(MAX_SHORT_NAMED_BUCKETS),
      ctx.db
        .query("pythDexTraderBuckets")
        .withIndex("by_dayStart", (q) =>
          q.gte("dayStart", shortDayStart).lte("dayStart", endDay),
        )
        .order("desc")
        .take(MAX_SHORT_TRADER_BUCKETS),
    ]);

    flowCompleteAll = loadedFlowBuckets.length < MAX_SHORT_FLOW_BUCKETS;
    venueCompleteAll = loadedVenueBuckets.length < MAX_SHORT_NAMED_BUCKETS;
    routerCompleteAll = loadedRouterBuckets.length < MAX_SHORT_NAMED_BUCKETS;
    traderCompleteAll = loadedTraderBuckets.length < MAX_SHORT_TRADER_BUCKETS;
  } else {
    // Long-window refresh (2-hour / forced): read indexed 30d buckets first, then
    // bound older-than-30d reads for "all" within remaining per-table budgets so
    // a single mutation stays well below Convex's 16,384-doc transaction limit.
    const from30d = resolveFrom("30d", now);
    const startBucket30d = hourStart(from30d);
    const startDay30d = dayStart(from30d);

    const [flow30d, venue30d, router30d, trader30d] = await Promise.all([
      ctx.db
        .query("pythDexBuckets")
        .withIndex("by_bucketStart", (q) =>
          q.gte("bucketStart", startDay30d).lte("bucketStart", endBucket),
        )
        .order("desc")
        .take(MAX_LONG_FLOW_BUCKETS),
      ctx.db
        .query("pythDexVenueBuckets")
        .withIndex("by_bucketStart", (q) =>
          q.gte("bucketStart", startBucket30d).lte("bucketStart", endBucket),
        )
        .order("desc")
        .take(MAX_LONG_NAMED_BUCKETS),
      ctx.db
        .query("pythDexRouterBuckets")
        .withIndex("by_bucketStart", (q) =>
          q.gte("bucketStart", startBucket30d).lte("bucketStart", endBucket),
        )
        .order("desc")
        .take(MAX_LONG_NAMED_BUCKETS),
      ctx.db
        .query("pythDexTraderBuckets")
        .withIndex("by_dayStart", (q) =>
          q.gte("dayStart", startDay30d).lte("dayStart", endDay),
        )
        .order("desc")
        .take(MAX_LONG_TRADER_BUCKETS),
    ]);

    const remFlow = MAX_LONG_FLOW_BUCKETS - flow30d.length;
    const remVenue = MAX_LONG_NAMED_BUCKETS - venue30d.length;
    const remRouter = MAX_LONG_NAMED_BUCKETS - router30d.length;
    const remTrader = MAX_LONG_TRADER_BUCKETS - trader30d.length;

    const [flowOlder, venueOlder, routerOlder, traderOlder] = await Promise.all(
      [
        remFlow > 0
          ? ctx.db
              .query("pythDexBuckets")
              .withIndex("by_bucketStart", (q) =>
                q.lt("bucketStart", startDay30d),
              )
              .order("desc")
              .take(remFlow)
          : Promise.resolve([]),
        remVenue > 0
          ? ctx.db
              .query("pythDexVenueBuckets")
              .withIndex("by_bucketStart", (q) =>
                q.lt("bucketStart", startBucket30d),
              )
              .order("desc")
              .take(remVenue)
          : Promise.resolve([]),
        remRouter > 0
          ? ctx.db
              .query("pythDexRouterBuckets")
              .withIndex("by_bucketStart", (q) =>
                q.lt("bucketStart", startBucket30d),
              )
              .order("desc")
              .take(remRouter)
          : Promise.resolve([]),
        remTrader > 0
          ? ctx.db
              .query("pythDexTraderBuckets")
              .withIndex("by_dayStart", (q) => q.lt("dayStart", startDay30d))
              .order("desc")
              .take(remTrader)
          : Promise.resolve([]),
      ],
    );

    loadedFlowBuckets = [...flow30d, ...flowOlder];
    loadedVenueBuckets = [...venue30d, ...venueOlder];
    loadedRouterBuckets = [...router30d, ...routerOlder];
    loadedTraderBuckets = [...trader30d, ...traderOlder];

    flowCompleteAll = loadedFlowBuckets.length < MAX_LONG_FLOW_BUCKETS;
    venueCompleteAll = loadedVenueBuckets.length < MAX_LONG_NAMED_BUCKETS;
    routerCompleteAll = loadedRouterBuckets.length < MAX_LONG_NAMED_BUCKETS;
    traderCompleteAll = loadedTraderBuckets.length < MAX_LONG_TRADER_BUCKETS;
  }

  // Read raw trades ONLY for the 1h (5m-granularity) window; 6h, 12h, and 24h are
  // computed purely from indexed hourly/daily rollup buckets without raw edge scans.
  let trades1h: LiveDeltaTradeDoc[] = [];
  if (refreshShort) {
    const from1h = resolveFrom("1h", now);
    const rawTrades1h = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime", (q) =>
        q.gte("blockTime", from1h).lte("blockTime", now),
      )
      .order("desc")
      .take(MAX_OVERVIEW_TRADES);
    trades1h = rawTrades1h.filter(
      (t) => t._creationTime <= watermarkCreationTime,
    );
  }

  // Lazy shared fallback trade scan (at most 1 read of MAX_BREAKDOWN_TRADES across
  // all windows in this refresh) if any window has incomplete rollups.
  let sharedFallbackTrades: LiveDeltaTradeDoc[] | null = null;
  const fallbackFloor = refreshLong ? 0 : resolveFrom("24h", now);
  const getFallbackTradesForWindow = async (
    fromMs: number,
  ): Promise<TradeSliceDoc[]> => {
    if (sharedFallbackTrades === null) {
      const rawFallback = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime", (q) =>
          q.gte("blockTime", fallbackFloor).lte("blockTime", now),
        )
        .order("desc")
        .take(MAX_BREAKDOWN_TRADES);
      sharedFallbackTrades = rawFallback.filter(
        (t) => t._creationTime <= watermarkCreationTime,
      );
    }
    if (fromMs <= fallbackFloor) return sharedFallbackTrades;
    return sharedFallbackTrades.filter((t) => t.blockTime >= fromMs);
  };

  for (const win of windowsToRefresh) {
    const from = resolveFrom(win, now);
    let overviewResult: OverviewResult;
    let breakdownDirResult: BreakdownResult;
    let breakdownAllResult: BreakdownResult;

    if (win === "1h") {
      overviewResult = buildOverview5m(from, now, trades1h);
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
        scannedTrades: trades1h,
      }).breakdown;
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
        scannedTrades: trades1h,
      }).breakdown;
    } else {
      const startBucket = win === "all" ? 0 : hourStart(from);
      const startDay = win === "all" ? 0 : dayStart(from);
      const endDayExclusive = endDay + DAY_MS;

      const winBuckets = loadedFlowBuckets.filter(
        (b) => b.bucketStart >= startBucket && b.bucketStart <= endBucket,
      );
      const dayFlowBuckets = loadedFlowBuckets.filter(
        (b) => b.bucketStart >= startDay && b.bucketStart < endDayExclusive,
      );
      const venueBuckets = loadedVenueBuckets.filter(
        (b) => b.bucketStart >= startBucket && b.bucketStart <= endBucket,
      );
      const routerBuckets = loadedRouterBuckets.filter(
        (b) => b.bucketStart >= startBucket && b.bucketStart <= endBucket,
      );
      const traderBuckets = loadedTraderBuckets.filter(
        (b) => b.dayStart >= startDay && b.dayStart <= endDay,
      );

      const oldestFlow =
        loadedFlowBuckets.length > 0
          ? loadedFlowBuckets[loadedFlowBuckets.length - 1].bucketStart
          : 0;
      const bucketsHitCap =
        !flowCompleteAll && (win === "all" || oldestFlow > startBucket);
      const dayFlowComplete =
        flowCompleteAll || (win !== "all" && oldestFlow <= startDay);

      const oldestVenue =
        loadedVenueBuckets.length > 0
          ? loadedVenueBuckets[loadedVenueBuckets.length - 1].bucketStart
          : 0;
      const venueBucketsComplete =
        venueCompleteAll || (win !== "all" && oldestVenue < startBucket);

      const oldestRouter =
        loadedRouterBuckets.length > 0
          ? loadedRouterBuckets[loadedRouterBuckets.length - 1].bucketStart
          : 0;
      const routerBucketsComplete =
        routerCompleteAll || (win !== "all" && oldestRouter < startBucket);

      const oldestTrader =
        loadedTraderBuckets.length > 0
          ? loadedTraderBuckets[loadedTraderBuckets.length - 1].dayStart
          : 0;
      const traderBucketsComplete =
        traderCompleteAll || (win !== "all" && oldestTrader < startDay);

      overviewResult = buildOverviewFromBuckets(
        win,
        from,
        now,
        winBuckets,
        bucketsHitCap,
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
        scannedTrades: null,
      });

      let scannedTrades: TradeSliceDoc[] | null = null;
      if (preDir.needsTradeScan) {
        scannedTrades = await getFallbackTradesForWindow(from);
      }

      breakdownDirResult =
        scannedTrades === null
          ? preDir.breakdown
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
              scannedTrades,
            }).breakdown;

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
        scannedTrades,
      }).breakdown;
    }

    const payload = {
      key: win,
      computedAt: now,
      watermarkCreationTime,
      watermarkBlockTime,
      overviewJson: JSON.stringify(overviewResult),
      breakdownDirectionalJson: JSON.stringify(breakdownDirResult),
      breakdownAllJson: JSON.stringify(breakdownAllResult),
    };

    // Patch directly by cached document ID (0 KB read bandwidth on warm refreshes);
    // fall back to by_key lookup only if ID is missing or deleted out-of-band.
    const knownId = nextCacheIds[win];
    let patched = false;
    if (knownId) {
      try {
        await ctx.db.patch(knownId, payload);
        patched = true;
      } catch {
        // Cached doc was deleted out-of-band; fall through to by_key self-heal.
      }
    }
    if (!patched) {
      const existing = await ctx.db
        .query("pythDexSummaryCache")
        .withIndex("by_key", (q) => q.eq("key", win))
        .unique();
      if (existing) {
        await ctx.db.patch(existing._id, payload);
        nextCacheIds[win] = existing._id;
      } else {
        const insertedId = await ctx.db.insert("pythDexSummaryCache", payload);
        nextCacheIds[win] = insertedId;
      }
      cacheIdsChanged = true;
    }
  }

  return { summaryCacheIds: nextCacheIds, cacheIdsChanged };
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

export const lookupKnownOwners = internalQuery({
  args: {
    addresses: v.array(v.string()),
  },
  returns: v.array(knownOwnerInputValidator),
  handler: async (ctx, args) => {
    return await lookupKnownOwnersByAddresses(ctx, args.addresses);
  },
});

export const getWebhookContext = internalQuery({
  args: {
    candidateOwners: v.optional(v.array(v.string())),
  },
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
  handler: async (ctx, args) => {
    const state = await ctx.db
      .query("pythDexSyncState")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();

    let pools = parseWebhookPools(state?.webhookConfigJson);
    if (pools === null) {
      const activePoolDocs = await ctx.db
        .query("pythDexPools")
        .withIndex("by_active", (q) => q.eq("active", true))
        .take(50);
      pools = activePoolDocs.map((p) => ({
        poolAddress: p.poolAddress,
        dex: p.dex,
        poolType: p.poolType,
        pythVaults: p.pythVaults,
      }));
    }

    const poolAddressSet = new Set(pools.map((p) => p.poolAddress));
    const filteredCandidates =
      args.candidateOwners && args.candidateOwners.length > 0
        ? args.candidateOwners.filter(
            (addr) => addr && !poolAddressSet.has(addr),
          )
        : [];
    const knownOwners =
      filteredCandidates.length > 0
        ? await lookupKnownOwnersByAddresses(ctx, filteredCandidates)
        : [];

    return {
      pools,
      knownOwners,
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
    nonSwapSignatures: v.optional(v.array(v.string())),
    source: v.optional(v.union(v.literal("webhook"), v.literal("reconcile"))),
    receivedAt: v.optional(v.number()),
  },
  returns: v.object({ insertedCount: v.number() }),
  handler: async (ctx, args) => {
    let insertedCount = 0;
    const tradeSignatures = new Set<string>();

    for (const trade of args.trades) {
      tradeSignatures.add(trade.signature);
      const duplicate = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_signature", (q) => q.eq("signature", trade.signature))
        .first();
      if (duplicate) continue;

      await ctx.db.insert("pythDexTrades", trade);
      await insertWhaleTradeIfEligible(ctx, trade);
      insertedCount += 1;
    }

    if (args.newOwners && args.newOwners.length > 0) {
      const updatedAt = args.receivedAt ?? Date.now();
      const seenAddresses = new Set<string>();
      for (const owner of args.newOwners) {
        if (!owner.address || !owner.ownerProgram) continue;
        // Only persist program-owned accounts (PDAs/pools); System-Program EOAs
        // stay cached in isolate memory so pythKnownOwners stays tiny (<50 rows).
        if (owner.ownerProgram === SYSTEM_PROGRAM_ID) continue;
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

    if (args.nonSwapSignatures && args.nonSwapSignatures.length > 0) {
      const seenAt = args.receivedAt ?? Date.now();
      const uniqueNonSwaps: string[] = [];
      const seenInBatch = new Set<string>();
      for (const sig of args.nonSwapSignatures) {
        if (!sig || tradeSignatures.has(sig) || seenInBatch.has(sig)) continue;
        seenInBatch.add(sig);
        uniqueNonSwaps.push(sig);
        if (uniqueNonSwaps.length >= MAX_NON_SWAP_SIGNATURES_PER_CALL) break;
      }

      for (const signature of uniqueNonSwaps) {
        const existing = await ctx.db
          .query("pythSeenNonSwapSigs")
          .withIndex("by_signature", (q) => q.eq("signature", signature))
          .first();
        if (existing) continue;
        await ctx.db.insert("pythSeenNonSwapSigs", {
          signature,
          seenAt,
        });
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

    let existingEarliestBucketStart: number | undefined;
    let existingBucketsChecked = false;
    if (state.trackingSince === undefined) {
      const earliestBucket = await ctx.db
        .query("pythDexBuckets")
        .withIndex("by_bucketStart")
        .order("asc")
        .first();
      existingBucketsChecked = true;
      if (earliestBucket) {
        existingEarliestBucketStart = earliestBucket.bucketStart;
      }
    }

    let watermark = state.lastRolledUpCreationTime;
    let watermarkInitialized = false;
    if (watermark === undefined) {
      const hasExistingBuckets = existingBucketsChecked
        ? existingEarliestBucketStart !== undefined
        : (await ctx.db.query("pythDexBuckets").first()) !== null;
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

    const tradeMeta = summarizeTradeMetadata(trades);
    const hasMore = trades.length === ROLLUP_BATCH_SIZE;
    const statePatch: {
      lastRolledUpCreationTime?: number;
      totalTradesStored?: number;
      lastWebhookReceivedAt?: number;
      webhookTradeCount?: number;
      lastSyncAt?: number;
      lastSyncStatus?: "ok" | "error";
      lastSyncError?: string | null;
      trackingSince?: number;
      latestPriceUsd?: number;
      lastTradeAt?: number;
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

    let nextTrackingSince = state.trackingSince;
    if (nextTrackingSince === undefined) {
      if (existingEarliestBucketStart !== undefined) {
        nextTrackingSince = existingEarliestBucketStart;
      } else if (tradeMeta.minBlockTime !== undefined) {
        nextTrackingSince = tradeMeta.minBlockTime;
      } else {
        const earliestTrade = await ctx.db
          .query("pythDexTrades")
          .withIndex("by_blockTime")
          .order("asc")
          .first();
        if (earliestTrade) {
          nextTrackingSince = earliestTrade.blockTime;
        }
      }
    }
    if (tradeMeta.minBlockTime !== undefined) {
      nextTrackingSince =
        nextTrackingSince !== undefined
          ? Math.min(nextTrackingSince, tradeMeta.minBlockTime)
          : tradeMeta.minBlockTime;
    }
    if (
      nextTrackingSince !== undefined &&
      nextTrackingSince !== state.trackingSince
    ) {
      statePatch.trackingSince = nextTrackingSince;
    }

    let nextLastTradeAt = state.lastTradeAt;
    let nextLatestPriceUsd = state.latestPriceUsd;
    if (
      tradeMeta.maxBlockTime !== undefined &&
      (nextLastTradeAt === undefined ||
        tradeMeta.maxBlockTime > nextLastTradeAt)
    ) {
      nextLastTradeAt = tradeMeta.maxBlockTime;
    }
    if (
      tradeMeta.latestPriceUsd !== undefined &&
      (nextLatestPriceUsd === undefined ||
        tradeMeta.latestPriceBlockTime >= (state.lastTradeAt ?? 0))
    ) {
      nextLatestPriceUsd = tradeMeta.latestPriceUsd;
    }

    const needsLatestBackfill =
      nextLastTradeAt === undefined ||
      nextLatestPriceUsd === undefined ||
      (state.lastTradeAt === undefined &&
        existingEarliestBucketStart !== undefined);
    if (needsLatestBackfill) {
      const latestTrade = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime")
        .order("desc")
        .first();
      if (latestTrade) {
        if (
          nextLastTradeAt === undefined ||
          latestTrade.blockTime > nextLastTradeAt
        ) {
          nextLastTradeAt = latestTrade.blockTime;
        }
        if (
          latestTrade.priceUsd !== null &&
          Number.isFinite(latestTrade.priceUsd) &&
          latestTrade.priceUsd > 0
        ) {
          if (
            nextLatestPriceUsd === undefined ||
            latestTrade.blockTime > tradeMeta.latestPriceBlockTime
          ) {
            nextLatestPriceUsd = latestTrade.priceUsd;
          }
        } else if (
          nextLatestPriceUsd === undefined &&
          state.lastGoodPythPrice !== undefined &&
          Number.isFinite(state.lastGoodPythPrice) &&
          state.lastGoodPythPrice > 0
        ) {
          nextLatestPriceUsd = state.lastGoodPythPrice;
        }
      }
    }

    if (
      nextLastTradeAt !== undefined &&
      nextLastTradeAt !== state.lastTradeAt
    ) {
      statePatch.lastTradeAt = nextLastTradeAt;
    }
    if (
      nextLatestPriceUsd !== undefined &&
      nextLatestPriceUsd !== state.latestPriceUsd
    ) {
      statePatch.latestPriceUsd = nextLatestPriceUsd;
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

    const lastShortRefreshAt = state.lastShortCacheRefreshAt;
    const lastLongRefreshAt = state.lastLongCacheRefreshAt;

    const shortCacheDue =
      lastShortRefreshAt === undefined ||
      now - lastShortRefreshAt >= SHORT_CACHE_REFRESH_MS - SHORT_CACHE_JITTER_MS;
    const longCacheDue =
      lastLongRefreshAt === undefined ||
      now - lastLongRefreshAt >= LONG_CACHE_REFRESH_MS - LONG_CACHE_JITTER_MS;

    const shouldRefreshShort = hasMore
      ? lastShortRefreshAt === undefined
      : Boolean(args.force) || shortCacheDue;
    const shouldRefreshLong = hasMore
      ? lastLongRefreshAt === undefined
      : Boolean(args.force) || longCacheDue;

    const refreshedCache = shouldRefreshShort || shouldRefreshLong;
    if (refreshedCache) {
      const { summaryCacheIds, cacheIdsChanged } = await refreshSummaryCaches(
        ctx,
        now,
        {
          refreshShort: shouldRefreshShort,
          refreshLong: shouldRefreshLong,
          summaryCacheIds: state.summaryCacheIds ?? {},
          watermarkCreationTime: newWatermark,
          watermarkBlockTime: nextLastTradeAt ?? now,
        },
      );

      const refreshPatch: {
        lastShortCacheRefreshAt?: number;
        lastLongCacheRefreshAt?: number;
        summaryCacheIds?: Record<string, Id<"pythDexSummaryCache">>;
      } = {};
      if (shouldRefreshShort) {
        refreshPatch.lastShortCacheRefreshAt = now;
      }
      if (shouldRefreshLong) {
        refreshPatch.lastLongCacheRefreshAt = now;
      }
      if (cacheIdsChanged) {
        refreshPatch.summaryCacheIds = summaryCacheIds;
      }
      await ctx.db.patch(state._id, refreshPatch);
    }

    return {
      processedCount: trades.length,
      hasMore,
      refreshedCache,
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
      webhookConfigJson: serializeWebhookPools(updatedActivePools),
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
      const tradeMatches = await Promise.all(
        chunk.map((signature) =>
          ctx.db
            .query("pythDexTrades")
            .withIndex("by_signature", (q) => q.eq("signature", signature))
            .first(),
        ),
      );
      const matched = new Array<boolean>(chunk.length).fill(false);
      const missingIndices: number[] = [];
      for (let i = 0; i < chunk.length; i++) {
        if (tradeMatches[i]) {
          matched[i] = true;
        } else {
          missingIndices.push(i);
        }
      }
      if (missingIndices.length > 0) {
        const nonSwapMatches = await Promise.all(
          missingIndices.map((idx) =>
            ctx.db
              .query("pythSeenNonSwapSigs")
              .withIndex("by_signature", (q) => q.eq("signature", chunk[idx]))
              .first(),
          ),
        );
        for (let j = 0; j < missingIndices.length; j++) {
          if (nonSwapMatches[j]) {
            matched[missingIndices[j]] = true;
          }
        }
      }
      for (let i = 0; i < chunk.length; i++) {
        if (matched[i]) existing.push(chunk[i]);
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
    const insertedTrades: Array<
      Pick<ClassifiedTrade, "blockTime" | "priceUsd">
    > = [];

    // Insert any trades passed directly (runIncrementalRollups is the single
    // rollup writer so rollups are never double-counted).
    for (const trade of args.trades) {
      const duplicate = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_signature", (q) => q.eq("signature", trade.signature))
        .first();
      if (duplicate) continue;

      await ctx.db.insert("pythDexTrades", trade);
      await insertWhaleTradeIfEligible(ctx, trade);
      insertedTrades.push(trade);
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
    const tradeMeta = summarizeTradeMetadata(insertedTrades);
    const nextTrackingSince =
      tradeMeta.minBlockTime !== undefined
        ? state.trackingSince !== undefined
          ? Math.min(state.trackingSince, tradeMeta.minBlockTime)
          : tradeMeta.minBlockTime
        : undefined;
    const nextLastTradeAt =
      tradeMeta.maxBlockTime !== undefined &&
      (state.lastTradeAt === undefined ||
        tradeMeta.maxBlockTime > state.lastTradeAt)
        ? tradeMeta.maxBlockTime
        : undefined;
    const nextLatestPriceUsd =
      tradeMeta.latestPriceUsd !== undefined &&
      (state.latestPriceUsd === undefined ||
        tradeMeta.latestPriceBlockTime >= (state.lastTradeAt ?? 0))
        ? tradeMeta.latestPriceUsd
        : undefined;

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
      ...(nextTrackingSince !== undefined &&
      nextTrackingSince !== state.trackingSince
        ? { trackingSince: nextTrackingSince }
        : {}),
      ...(nextLastTradeAt !== undefined ? { lastTradeAt: nextLastTradeAt } : {}),
      ...(nextLatestPriceUsd !== undefined
        ? { latestPriceUsd: nextLatestPriceUsd }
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
    whaleRetentionDays: v.optional(v.number()),
    knownOwnerRetentionDays: v.optional(v.number()),
    batchSize: v.optional(v.number()),
    now: v.optional(v.number()),
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    deletedCount: v.number(),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (process.env.PYTH_TRADING_SYNC_ENABLED === "false" && !args.force) {
      return { deletedCount: 0, hasMore: false };
    }

    const retentionDays = Math.max(
      1,
      args.retentionDays ?? DEFAULT_TRADE_RETENTION_DAYS,
    );
    const whaleRetentionDays = Math.max(
      1,
      args.whaleRetentionDays ?? WHALE_TRADE_RETENTION_DAYS,
    );
    const knownOwnerRetentionDays = Math.max(
      1,
      args.knownOwnerRetentionDays ?? KNOWN_OWNER_RETENTION_DAYS,
    );
    const batchSize = Math.min(
      1_000,
      Math.max(1, Math.floor(args.batchSize ?? DEFAULT_PRUNE_BATCH_SIZE)),
    );
    const now = args.now ?? Date.now();
    const cutoff = now - retentionDays * DAY_MS;
    const whaleCutoff = now - whaleRetentionDays * DAY_MS;
    const knownOwnerCutoff = now - knownOwnerRetentionDays * DAY_MS;

    const [rows, whaleRows] = await Promise.all([
      ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime", (q) => q.lt("blockTime", cutoff))
        .take(batchSize),
      ctx.db
        .query("pythWhaleTrades")
        .withIndex("by_blockTime", (q) => q.lt("blockTime", whaleCutoff))
        .take(batchSize),
    ]);

    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    for (const whaleRow of whaleRows) {
      await ctx.db.delete(whaleRow._id);
    }

    // Bounded cleanup of legacy System-Program EOA rows from pythKnownOwners.
    const legacyEoas = await ctx.db
      .query("pythKnownOwners")
      .withIndex("by_ownerProgram", (q) =>
        q.eq("ownerProgram", SYSTEM_PROGRAM_ID),
      )
      .take(LEGACY_EOA_PRUNE_BATCH_SIZE);

    for (const legacy of legacyEoas) {
      await ctx.db.delete(legacy._id);
    }

    // Bounded TTL cleanup of inactive pythKnownOwners rows (runs sequentially
    // after legacy EOA cleanup so expired EOAs are never double-deleted).
    const remainingOwnerBudget =
      legacyEoas.length === LEGACY_EOA_PRUNE_BATCH_SIZE
        ? 0
        : Math.min(KNOWN_OWNER_PRUNE_BATCH_SIZE, batchSize);
    const expiredKnownOwners =
      remainingOwnerBudget > 0
        ? await ctx.db
            .query("pythKnownOwners")
            .withIndex("by_updatedAt", (q) =>
              q.lt("updatedAt", knownOwnerCutoff),
            )
            .take(remainingOwnerBudget)
        : [];

    for (const staleOwner of expiredKnownOwners) {
      await ctx.db.delete(staleOwner._id);
    }

    // Bounded cleanup of seen non-swap signatures older than 48 hours.
    const nonSwapBatchSize = Math.min(NON_SWAP_SIG_PRUNE_BATCH_SIZE, batchSize);
    const nonSwapCutoff = now - NON_SWAP_SIG_RETENTION_MS;
    const expiredNonSwaps = await ctx.db
      .query("pythSeenNonSwapSigs")
      .withIndex("by_seenAt", (q) => q.lt("seenAt", nonSwapCutoff))
      .take(nonSwapBatchSize);

    for (const sigRow of expiredNonSwaps) {
      await ctx.db.delete(sigRow._id);
    }

    const hasMore =
      rows.length === batchSize ||
      whaleRows.length === batchSize ||
      legacyEoas.length === LEGACY_EOA_PRUNE_BATCH_SIZE ||
      (remainingOwnerBudget > 0 &&
        expiredKnownOwners.length === remainingOwnerBudget) ||
      expiredNonSwaps.length === nonSwapBatchSize;
    if (hasMore) {
      await ctx.scheduler.runAfter(0, internal.pythTrading.pruneOldTrades, {
        retentionDays,
        whaleRetentionDays,
        knownOwnerRetentionDays,
        batchSize,
        now,
        ...(args.force ? { force: true } : {}),
      });
    }

    return { deletedCount: rows.length, hasMore };
  },
});

export const backfillWhaleTrades = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    scannedCount: v.number(),
    insertedCount: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.min(
      MAX_WHALE_BACKFILL_BATCH_SIZE,
      Math.max(
        1,
        Math.floor(args.batchSize ?? DEFAULT_WHALE_BACKFILL_BATCH_SIZE),
      ),
    );
    const result = await ctx.db
      .query("pythDexTrades")
      .withIndex("by_blockTime")
      .order("desc")
      .paginate({
        numItems,
        cursor: args.cursor ?? null,
      });

    let insertedCount = 0;
    for (const row of result.page) {
      const {
        _id: _omitId,
        _creationTime: _omitCreationTime,
        ...trade
      } = row;
      void _omitId;
      void _omitCreationTime;
      const inserted = await insertWhaleTradeIfEligible(ctx, trade);
      if (inserted) insertedCount += 1;
    }

    return {
      scannedCount: result.page.length,
      insertedCount,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

export const resetBeforeTimestamp = internalMutation({
  args: {
    cutoffMs: v.number(),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    done: v.boolean(),
    deletedTrades: v.number(),
    deletedWhaleTrades: v.number(),
    deletedBuckets: v.number(),
    deletedVenueBuckets: v.number(),
    deletedRouterBuckets: v.number(),
    deletedTraderBuckets: v.number(),
    deletedSummaryCaches: v.number(),
  }),
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.cutoffMs) || args.cutoffMs < 0) {
      throw new Error("Invalid cutoffMs");
    }
    const batchSize = Math.min(
      MAX_RESET_BATCH_SIZE,
      Math.max(1, Math.floor(args.batchSize ?? DEFAULT_RESET_BATCH_SIZE)),
    );

    const [
      preCutoffTrades,
      preCutoffWhaleTrades,
      buckets,
      venueBuckets,
      routerBuckets,
      traderBuckets,
      summaryCaches,
    ] = await Promise.all([
      ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime", (q) => q.lt("blockTime", args.cutoffMs))
        .take(batchSize),
      ctx.db
        .query("pythWhaleTrades")
        .withIndex("by_blockTime", (q) => q.lt("blockTime", args.cutoffMs))
        .take(batchSize),
      ctx.db.query("pythDexBuckets").take(batchSize),
      ctx.db.query("pythDexVenueBuckets").take(batchSize),
      ctx.db.query("pythDexRouterBuckets").take(batchSize),
      ctx.db.query("pythDexTraderBuckets").take(batchSize),
      ctx.db.query("pythDexSummaryCache").take(batchSize),
    ]);

    for (const doc of preCutoffTrades) await ctx.db.delete(doc._id);
    for (const doc of preCutoffWhaleTrades) await ctx.db.delete(doc._id);
    for (const doc of buckets) await ctx.db.delete(doc._id);
    for (const doc of venueBuckets) await ctx.db.delete(doc._id);
    for (const doc of routerBuckets) await ctx.db.delete(doc._id);
    for (const doc of traderBuckets) await ctx.db.delete(doc._id);
    for (const doc of summaryCaches) await ctx.db.delete(doc._id);

    const hasMore =
      preCutoffTrades.length === batchSize ||
      preCutoffWhaleTrades.length === batchSize ||
      buckets.length === batchSize ||
      venueBuckets.length === batchSize ||
      routerBuckets.length === batchSize ||
      traderBuckets.length === batchSize ||
      summaryCaches.length === batchSize;
    const done = !hasMore;

    if (done) {
      const state = await ctx.db
        .query("pythDexSyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      if (state) {
        await ctx.db.patch(state._id, {
          lastRolledUpCreationTime: undefined,
          trackingSince: undefined,
          lastShortCacheRefreshAt: undefined,
          lastLongCacheRefreshAt: undefined,
          summaryCacheIds: undefined,
          totalTradesStored: 0,
          webhookTradeCount: 0,
          lastTradeAt: undefined,
          latestPriceUsd: undefined,
        });
      }
    }

    return {
      done,
      deletedTrades: preCutoffTrades.length,
      deletedWhaleTrades: preCutoffWhaleTrades.length,
      deletedBuckets: buckets.length,
      deletedVenueBuckets: venueBuckets.length,
      deletedRouterBuckets: routerBuckets.length,
      deletedTraderBuckets: traderBuckets.length,
      deletedSummaryCaches: summaryCaches.length,
    };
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
      trackingSince: v.union(v.number(), v.null()),
      latestPriceUsd: v.union(v.number(), v.null()),
      lastTradeAt: v.union(v.number(), v.null()),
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
    const [state, pools] = await Promise.all([
      ctx.db
        .query("pythDexSyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
      ctx.db
        .query("pythDexPools")
        .withIndex("by_active", (q) => q.eq("active", true))
        .take(50),
    ]);

    pools.sort((a, b) => b.volume24hUsd - a.volume24hUsd);

    let trackingSince: number | null = state?.trackingSince ?? null;
    if (state?.trackingSince === undefined) {
      const earliestBucket = await ctx.db
        .query("pythDexBuckets")
        .withIndex("by_bucketStart")
        .order("asc")
        .first();
      if (earliestBucket) {
        trackingSince = earliestBucket.bucketStart;
      } else {
        const earliestTrade = await ctx.db
          .query("pythDexTrades")
          .withIndex("by_blockTime")
          .order("asc")
          .first();
        trackingSince = earliestTrade?.blockTime ?? null;
      }
    }

    let lastTradeAt: number | null = state?.lastTradeAt ?? null;
    let latestPriceUsd: number | null = state?.latestPriceUsd ?? null;
    if (
      state?.lastTradeAt === undefined ||
      state?.latestPriceUsd === undefined
    ) {
      const latestTrade = await ctx.db
        .query("pythDexTrades")
        .withIndex("by_blockTime")
        .order("desc")
        .first();
      if (state?.lastTradeAt === undefined) {
        lastTradeAt = latestTrade?.blockTime ?? null;
      }
      if (state?.latestPriceUsd === undefined) {
        const tradePrice =
          latestTrade?.priceUsd !== null &&
          latestTrade?.priceUsd !== undefined &&
          Number.isFinite(latestTrade.priceUsd) &&
          latestTrade.priceUsd > 0
            ? latestTrade.priceUsd
            : null;
        const fallbackGoodPrice =
          state?.lastGoodPythPrice !== undefined &&
          Number.isFinite(state.lastGoodPythPrice) &&
          state.lastGoodPythPrice > 0
            ? state.lastGoodPythPrice
            : null;
        latestPriceUsd = tradePrice ?? fallbackGoodPrice;
      }
    }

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
        trackingSince,
        latestPriceUsd,
        lastTradeAt,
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
  returns: overviewResultValidator,
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.to) || args.to <= 0) {
      throw new Error("Invalid window end");
    }

    if (args.window !== "2h") {
      const cached = await ctx.db
        .query("pythDexSummaryCache")
        .withIndex("by_key", (q) => q.eq("key", args.window))
        .unique();
      if (
        cached &&
        Math.abs(args.to - cached.computedAt) <= summaryCacheFreshMs(args.window)
      ) {
        let parsed: OverviewResult | null = null;
        try {
          parsed = JSON.parse(cached.overviewJson) as OverviewResult;
        } catch {
          // Fall back to live computation if cached JSON is malformed.
        }
        if (parsed) {
          if (cached.watermarkCreationTime !== undefined) {
            const deltaTrades = await loadLiveDeltaTrades(ctx, {
              watermarkCreationTime: cached.watermarkCreationTime,
              cachedFrom: parsed.from,
              queryTo: args.to,
            });
            return overlayDeltaTradesOnOverview(parsed, deltaTrades);
          }
          return parsed;
        }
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
  returns: breakdownResultValidator,
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.to) || args.to <= 0) {
      throw new Error("Invalid window end");
    }

    if (args.window !== "2h") {
      const cached = await ctx.db
        .query("pythDexSummaryCache")
        .withIndex("by_key", (q) => q.eq("key", args.window))
        .unique();
      if (
        cached &&
        Math.abs(args.to - cached.computedAt) <= summaryCacheFreshMs(args.window)
      ) {
        let parsed: BreakdownResult | null = null;
        try {
          parsed = JSON.parse(
            args.includeNonDirectional
              ? cached.breakdownAllJson
              : cached.breakdownDirectionalJson,
          ) as BreakdownResult;
        } catch {
          // Fall back to live computation if cached JSON is malformed.
        }
        if (parsed) {
          if (cached.watermarkCreationTime !== undefined) {
            const cachedFrom = resolveFrom(args.window, cached.computedAt);
            const deltaTrades = await loadLiveDeltaTrades(ctx, {
              watermarkCreationTime: cached.watermarkCreationTime,
              cachedFrom,
              queryTo: args.to,
            });
            return overlayDeltaTradesOnBreakdown(
              parsed,
              deltaTrades,
              args.includeNonDirectional,
            );
          }
          return parsed;
        }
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

export const dashboardSummary = query({
  args: {
    window: windowValidator,
    to: v.number(),
    includeNonDirectional: v.boolean(),
  },
  returns: v.object({
    overview: overviewResultValidator,
    breakdown: breakdownResultValidator,
  }),
  handler: async (ctx, args) => {
    if (!Number.isFinite(args.to) || args.to <= 0) {
      throw new Error("Invalid window end");
    }

    if (args.window !== "2h") {
      const cached = await ctx.db
        .query("pythDexSummaryCache")
        .withIndex("by_key", (q) => q.eq("key", args.window))
        .unique();
      if (
        cached &&
        Math.abs(args.to - cached.computedAt) <= summaryCacheFreshMs(args.window)
      ) {
        let parsedOverview: OverviewResult | null = null;
        let parsedBreakdown: BreakdownResult | null = null;
        try {
          parsedOverview = JSON.parse(cached.overviewJson) as OverviewResult;
          parsedBreakdown = JSON.parse(
            args.includeNonDirectional
              ? cached.breakdownAllJson
              : cached.breakdownDirectionalJson,
          ) as BreakdownResult;
        } catch {
          // Fall back to live computation if cached JSON is malformed.
        }
        if (parsedOverview && parsedBreakdown) {
          if (cached.watermarkCreationTime !== undefined) {
            const deltaTrades = await loadLiveDeltaTrades(ctx, {
              watermarkCreationTime: cached.watermarkCreationTime,
              cachedFrom: parsedOverview.from,
              queryTo: args.to,
            });
            return {
              overview: overlayDeltaTradesOnOverview(
                parsedOverview,
                deltaTrades,
              ),
              breakdown: overlayDeltaTradesOnBreakdown(
                parsedBreakdown,
                deltaTrades,
                args.includeNonDirectional,
              ),
            };
          }
          return {
            overview: parsedOverview,
            breakdown: parsedBreakdown,
          };
        }
      }
    }

    const [overviewResult, breakdownResult] = await Promise.all([
      computeOverview(ctx, args.window, args.to),
      computeBreakdown(ctx, args.window, args.to, args.includeNonDirectional),
    ]);
    return {
      overview: overviewResult,
      breakdown: breakdownResult,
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
    minUsd: v.optional(v.number()),
  },
  returns: v.object({
    page: v.array(
      v.object({
        _id: v.union(v.id("pythDexTrades"), v.id("pythWhaleTrades")),
        _creationTime: v.number(),
        ...tradeInputValidator.fields,
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const numItems = Math.min(50, Math.max(1, args.paginationOpts.numItems));
    const from = args.from ?? 0;
    const to = args.to ?? Number.MAX_SAFE_INTEGER;
    const trader = args.trader?.trim();
    const dex = args.dex?.trim();
    const minUsd =
      args.minUsd !== undefined &&
      Number.isFinite(args.minUsd) &&
      args.minUsd > 0
        ? args.minUsd
        : undefined;

    const useWhaleTable =
      minUsd !== undefined && minUsd >= WHALE_TABLE_MIN_USD;
    const tableName = useWhaleTable ? "pythWhaleTrades" : "pythDexTrades";

    // Uses only the 3 lean indexes: by_trader_and_blockTime or by_blockTime,
    // routing >= $100 whale filters to pythWhaleTrades and bounding post-filtered scans.
    const baseQuery = trader
      ? ctx.db
          .query(tableName)
          .withIndex("by_trader_and_blockTime", (q) =>
            q.eq("trader", trader).gte("blockTime", from).lte("blockTime", to),
          )
      : ctx.db
          .query(tableName)
          .withIndex("by_blockTime", (q) =>
            q.gte("blockTime", from).lte("blockTime", to),
          );

    const needsKindFilter = Boolean(args.kind);
    const needsDexFilter = Boolean(dex);
    const needsMinUsdFilter =
      minUsd !== undefined &&
      !(useWhaleTable && minUsd === WHALE_TABLE_MIN_USD);
    const needsPostFilter =
      needsKindFilter || needsDexFilter || needsMinUsdFilter;

    const opts = needsPostFilter
      ? {
          ...args.paginationOpts,
          numItems,
          maximumRowsRead: Math.min(
            args.paginationOpts.maximumRowsRead ?? MAX_FILTERED_ROWS_READ,
            MAX_FILTERED_ROWS_READ,
          ),
        }
      : { ...args.paginationOpts, numItems };

    const finalQuery = needsPostFilter
      ? baseQuery.filter((q) => {
          const predicates = [];
          if (needsKindFilter) {
            predicates.push(q.eq(q.field("kind"), args.kind!));
          }
          if (needsDexFilter) {
            predicates.push(q.eq(q.field("dex"), dex!));
          }
          if (needsMinUsdFilter) {
            predicates.push(
              q.neq(q.field("usdValue"), null),
              q.gte(q.field("usdValue"), minUsd),
            );
          }
          return predicates.length === 1
            ? predicates[0]
            : q.and(...predicates);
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
