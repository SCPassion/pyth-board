import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getEntropyExplorerUrl, redactRpcSecrets } from "../lib/entropy";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const SLA_UNFULFILLED_MS = 10 * 60_000;
export const LEAN_FULFILLED_CAP_PER_TICK = 25;
export const MAX_RECENT_REQUESTS_LIMIT = 100;
export const DEFAULT_RECENT_REQUESTS_LIMIT = 50;
export const MAX_TOP_CONSUMERS = 50;
export const MAX_PENDING_SCAN = 500;
export const MAX_CHAINS_SCAN = 100;

export const ENTROPY_WINDOWS = ["24h", "7d", "30d", "all"] as const;
export type EntropyWindow = (typeof ENTROPY_WINDOWS)[number];

export type EntropyChainStatusKind =
  | "active"
  | "paused"
  | "discovered"
  | "deprecated_upstream"
  | "error";

export type EntropyRequestStatus =
  | "fulfilled"
  | "callback_failed"
  | "pending"
  | "unfulfilled";

export type EntropyTapeMode = "lean" | "full";

export interface EntropyChainMetrics {
  requests: number;
  fulfilled: number;
  callbackFailed: number;
  unfulfilled: number;
  totalFeesUsd: number;
  daoRevenueUsd: number;
  providerFeesUsd: number;
  avgLatencySeconds: number | null;
  avgCallbackGasUsed?: number | null;
  avgCallbackGasEfficiency?: number | null;
  byVersion: Record<string, number>;
}

export interface EntropyRollupBucket {
  requests: number;
  fulfilled: number;
  callbackFailed: number;
  unfulfilled: number;
  totalFeesNative: number;
  totalFeesUsd: number;
  daoRevenueNative: number;
  daoRevenueUsd: number;
  providerFeesUsd: number;
  latencySum: number;
  latencyCount: number;
  callbackGasUsedSum?: number;
  callbackGasEffUsedSum?: number;
  callbackGasLimitSum?: number;
  callbackGasCount?: number;
  byVersion: Record<string, number>;
}

export interface EntropyProviderState {
  lastAccruedFeesWei: string;
  lastSequenceNumber: string;
  feeConfigWei?: string;
}

export interface EntropySummaryResponse {
  window: EntropyWindow;
  computedAt: number;
  trackedSince: number | null;
  tapeMode: EntropyTapeMode;
  totals: EntropyChainMetrics & {
    pending: number;
    fulfillmentRate: number | null;
    callbackSuccessRate: number | null;
    activeChains: number;
    uniqueConsumers: number;
    uniqueConsumersCapped?: boolean;
    allTimeOnChainRequests: number;
    allTimeOnChainRequestsAllChains: number;
    totalAccruedPythFeesUsd: number | null;
    totalAccruedProviderFeesUsd: number | null;
    settledFulfillmentRate: number | null;
  };
  daoContext?: {
    latestReportPeriodLabel: string | null;
    latestReportMonthlyDaoUsd: number | null;
    latestReportUrl: string | null;
    pythPriceUsd: number | null;
  };
  syncMeta?: {
    syncEnabled: boolean;
    lastGlobalSyncAt: number | null;
    lastRegistryCheckAt: number | null;
    nativePricesUsd: Record<
      string,
      { usd: number; source: string; updatedAt: number }
    >;
  };
  series: Array<{
    timestamp: number;
    requests: number;
    fulfilled: number;
    callbackFailed: number;
    unfulfilled: number;
    totalFeesUsd: number;
    daoRevenueUsd: number;
    providerFeesUsd: number;
    avgLatencySeconds: number | null;
    avgCallbackGasUsed?: number | null;
    avgCallbackGasEfficiency?: number | null;
    byVersion: Record<string, number>;
    byChain: Record<string, EntropyChainMetrics>;
  }>;
  chains: Array<
    EntropyChainMetrics & {
      chainId: number;
      slug: string;
      name: string;
      nativeSymbol: string;
      tier: 1 | 2 | 3;
      active: boolean;
      status: EntropyChainStatusKind;
      deprecated: boolean;
      pending: number;
      uniqueConsumers: number;
      settledFulfillmentRate: number | null;
      totalFeesNative: number;
      daoRevenueNative: number;
      onChainSequenceNumber: number;
      trackedSince: number | null;
      lastSyncedAt: number | null;
      lastSyncedBlock: number | null;
      lastError: string | null;
      upgradeDetectedAt: number | null;
      latestImplementation: string | null;
      sequenceGapDetected: boolean;
      revealDelayBlocks: number;
      lastRpcSource: "drpc" | "public" | null;
      currentPythFeeNative: number | null;
      currentPythFeeUsd: number | null;
      currentProviderFeeNative: number | null;
      currentProviderFeeUsd: number | null;
      currentTotalFeeNative: number | null;
      currentTotalFeeUsd: number | null;
      accruedPythFeesNative: number | null;
      accruedPythFeesUsd: number | null;
      accruedProviderFeesNative: number | null;
      accruedProviderFeesUsd: number | null;
      explorerBaseUrl: string;
      entropyExplorerChainName: string;
    }
  >;
  topConsumers: Array<{
    chainId: number;
    chainName: string;
    nativeSymbol: string;
    consumer: string;
    requests: number;
    fulfilled: number;
    callbackFailed: number;
    feesUsd: number;
    lastSeenAt: number;
    explorerBaseUrl: string;
  }>;
}

export interface EntropyRecentRequestItem {
  dedupKey: string;
  chainId: number;
  chainName: string;
  nativeSymbol: string;
  provider: string;
  consumer: string;
  sequenceNumber: string;
  protocolVersion: string;
  status: EntropyRequestStatus;
  requestTxHash: string;
  requestBlock: number;
  requestTime: number;
  revealTxHash: string | null;
  revealBlock: number | null;
  revealTime: number | null;
  latencySeconds: number | null;
  gasLimit: number | null;
  callbackGasUsed: number | null;
  feeUsd: number | null;
  explorerBaseUrl: string;
  entropyExplorerUrl: string;
}

export interface EntropyChainsStatusResponse {
  syncEnabled: boolean;
  tapeMode: EntropyTapeMode;
  lastGlobalSyncAt: number | null;
  lastRegistryCheckAt: number | null;
  nativePricesUsd: Record<
    string,
    { usd: number; source: string; updatedAt: number }
  >;
  chains: Array<{
    chainId: number;
    slug: string;
    name: string;
    nativeSymbol: string;
    tier: 1 | 2 | 3;
    active: boolean;
    status: EntropyChainStatusKind;
    deprecated: boolean;
    contractAddresses: string[];
    drpcSlug: string;
    lastSyncedAt: number | null;
    lastSyncedBlock: number | null;
    onChainSequenceNumber: number;
    trackedSince: number | null;
    lastError: string | null;
    upgradeDetectedAt: number | null;
    latestImplementation: string | null;
    sequenceGapDetected: boolean;
    lastRpcSource?: "drpc" | "public" | null;
    explorerBaseUrl: string;
    entropyExplorerChainName: string;
  }>;
}

export const entropyWindowValidator = v.union(
  v.literal("24h"),
  v.literal("7d"),
  v.literal("30d"),
  v.literal("all"),
);

export const entropyChainStatusValidator = v.union(
  v.literal("active"),
  v.literal("paused"),
  v.literal("discovered"),
  v.literal("deprecated_upstream"),
  v.literal("error"),
);

export const entropyRequestStatusValidator = v.union(
  v.literal("fulfilled"),
  v.literal("callback_failed"),
  v.literal("pending"),
  v.literal("unfulfilled"),
);

export const entropyTierValidator = v.union(
  v.literal(1),
  v.literal(2),
  v.literal(3),
);

export function getEntropyTapeMode(): EntropyTapeMode {
  return process.env.PYTH_ENTROPY_TAPE_MODE === "full" ? "full" : "lean";
}

export function isEntropySyncEnabledEnv(): boolean {
  return process.env.PYTH_ENTROPY_SYNC_ENABLED === "true";
}

export function weiStringToNative(
  raw: string | undefined,
  decimals: number,
): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let wei: bigint;
  try {
    wei = BigInt(trimmed);
  } catch {
    return null;
  }
  if (wei === 0n) return 0;
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const safeDecimals = Math.max(0, Math.floor(decimals));
  const base = 10n ** BigInt(safeDecimals);
  const whole = abs / base;
  const frac = abs % base;
  const num =
    safeDecimals === 0
      ? Number(whole.toString())
      : Number(
          `${whole.toString()}.${frac.toString().padStart(safeDecimals, "0").slice(0, 12)}`,
        );
  if (!Number.isFinite(num)) return null;
  return negative ? -num : num;
}

export function makeEntropyDedupKey(
  chainId: number,
  provider: string,
  sequenceNumber: string,
  contractAddress?: string,
  primaryContractAddress?: string,
): string {
  const normContract = contractAddress?.toLowerCase();
  const normPrimary = primaryContractAddress?.toLowerCase();
  if (normContract && (!normPrimary || normContract !== normPrimary)) {
    return `${chainId}:${normContract}:${provider.toLowerCase()}:${sequenceNumber}`;
  }
  return `${chainId}:${provider.toLowerCase()}:${sequenceNumber}`;
}

export function entropyProtocolVersionRank(version: string): number {
  const parsed = parseInt(version.replace(/[^0-9]/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function hourStart(timestampMs: number): number {
  return Math.floor(timestampMs / HOUR_MS) * HOUR_MS;
}

export function dayStart(timestampMs: number): number {
  return Math.floor(timestampMs / DAY_MS) * DAY_MS;
}

export function monthStart(timestampMs: number): number {
  const d = new Date(timestampMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

export function emptyRollupBucket(): EntropyRollupBucket {
  return {
    requests: 0,
    fulfilled: 0,
    callbackFailed: 0,
    unfulfilled: 0,
    totalFeesNative: 0,
    totalFeesUsd: 0,
    daoRevenueNative: 0,
    daoRevenueUsd: 0,
    providerFeesUsd: 0,
    latencySum: 0,
    latencyCount: 0,
    callbackGasUsedSum: 0,
    callbackGasEffUsedSum: 0,
    callbackGasLimitSum: 0,
    callbackGasCount: 0,
    byVersion: {},
  };
}

export function parseByChainJson(
  raw: string | undefined,
): Record<string, EntropyRollupBucket> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, EntropyRollupBucket> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== "object") continue;
      const b = val as Partial<EntropyRollupBucket>;
      out[key] = {
        requests: Number(b.requests ?? 0),
        fulfilled: Number(b.fulfilled ?? 0),
        callbackFailed: Number(b.callbackFailed ?? 0),
        unfulfilled: Number(b.unfulfilled ?? 0),
        totalFeesNative: Number(b.totalFeesNative ?? 0),
        totalFeesUsd: Number(b.totalFeesUsd ?? 0),
        daoRevenueNative: Number(b.daoRevenueNative ?? 0),
        daoRevenueUsd: Number(b.daoRevenueUsd ?? 0),
        providerFeesUsd: Number(b.providerFeesUsd ?? 0),
        latencySum: Number(b.latencySum ?? 0),
        latencyCount: Number(b.latencyCount ?? 0),
        callbackGasUsedSum: Number(b.callbackGasUsedSum ?? 0),
        callbackGasEffUsedSum: Number(b.callbackGasEffUsedSum ?? 0),
        callbackGasLimitSum: Number(b.callbackGasLimitSum ?? 0),
        callbackGasCount: Number(b.callbackGasCount ?? 0),
        byVersion:
          b.byVersion && typeof b.byVersion === "object"
            ? { ...b.byVersion }
            : {},
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function parseProvidersJson(
  raw: string | undefined,
): Record<string, EntropyProviderState> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const normalized: Record<string, EntropyProviderState> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, EntropyProviderState>)) {
      normalized[k.toLowerCase()] = v;
    }
    return normalized;
  } catch {
    return {};
  }
}

export function parseSummaryCacheIdsJson(
  raw: string | undefined,
): Partial<Record<EntropyWindow, Id<"pythEntropySummaryCache">>> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Partial<
      Record<EntropyWindow, Id<"pythEntropySummaryCache">>
    >;
  } catch {
    return {};
  }
}

export function parseNativePricesJson(
  raw: string | undefined,
): Record<string, { usd: number; source: string; updatedAt: number }> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<
      string,
      { usd: number; source: string; updatedAt: number }
    >;
  } catch {
    return {};
  }
}

function cleanZero(n: number): number {
  return Math.abs(n) < 1e-12 ? 0 : n;
}

function mergeRollupBucket(
  target: EntropyRollupBucket,
  delta: Partial<EntropyRollupBucket>,
): void {
  target.requests = Math.max(0, target.requests + (delta.requests ?? 0));
  target.fulfilled = Math.max(0, target.fulfilled + (delta.fulfilled ?? 0));
  target.callbackFailed = Math.max(
    0,
    target.callbackFailed + (delta.callbackFailed ?? 0),
  );
  target.unfulfilled = Math.max(
    0,
    target.unfulfilled + (delta.unfulfilled ?? 0),
  );
  // Never clamp DAO revenue to 0 on withdrawal events; only zero floating-point dust.
  target.daoRevenueNative = cleanZero(
    target.daoRevenueNative + (delta.daoRevenueNative ?? 0),
  );
  target.daoRevenueUsd = cleanZero(
    target.daoRevenueUsd + (delta.daoRevenueUsd ?? 0),
  );
  target.providerFeesUsd = cleanZero(
    Math.max(0, target.providerFeesUsd + (delta.providerFeesUsd ?? 0)),
  );
  target.totalFeesNative = cleanZero(
    Math.max(
      Math.max(0, target.daoRevenueNative),
      target.totalFeesNative + (delta.totalFeesNative ?? 0),
    ),
  );
  target.totalFeesUsd = cleanZero(
    Math.max(0, target.daoRevenueUsd) + target.providerFeesUsd,
  );
  target.latencySum = Math.max(0, target.latencySum + (delta.latencySum ?? 0));
  target.latencyCount = Math.max(
    0,
    target.latencyCount + (delta.latencyCount ?? 0),
  );
  target.callbackGasUsedSum = Math.max(
    0,
    (target.callbackGasUsedSum ?? 0) + (delta.callbackGasUsedSum ?? 0),
  );
  target.callbackGasEffUsedSum = Math.max(
    0,
    (target.callbackGasEffUsedSum ?? 0) + (delta.callbackGasEffUsedSum ?? 0),
  );
  target.callbackGasLimitSum = Math.max(
    0,
    (target.callbackGasLimitSum ?? 0) + (delta.callbackGasLimitSum ?? 0),
  );
  target.callbackGasCount = Math.max(
    0,
    (target.callbackGasCount ?? 0) + (delta.callbackGasCount ?? 0),
  );
  if (delta.byVersion) {
    for (const [ver, count] of Object.entries(delta.byVersion)) {
      target.byVersion[ver] = (target.byVersion[ver] ?? 0) + count;
    }
  }
}

function bucketToMetrics(bucket: EntropyRollupBucket): EntropyChainMetrics {
  const gasUsedSum = bucket.callbackGasUsedSum ?? 0;
  const gasEffUsedSum = bucket.callbackGasEffUsedSum ?? 0;
  const gasLimitSum = bucket.callbackGasLimitSum ?? 0;
  const gasCount = bucket.callbackGasCount ?? 0;
  const effNumerator =
    gasEffUsedSum > 0 ? gasEffUsedSum : gasLimitSum > 0 ? gasUsedSum : 0;
  return {
    requests: bucket.requests,
    fulfilled: bucket.fulfilled,
    callbackFailed: bucket.callbackFailed,
    unfulfilled: bucket.unfulfilled,
    totalFeesUsd: cleanZero(bucket.totalFeesUsd),
    daoRevenueUsd: cleanZero(bucket.daoRevenueUsd),
    providerFeesUsd: cleanZero(bucket.providerFeesUsd),
    avgLatencySeconds:
      bucket.latencyCount > 0 ? bucket.latencySum / bucket.latencyCount : null,
    avgCallbackGasUsed: gasCount > 0 ? gasUsedSum / gasCount : null,
    avgCallbackGasEfficiency:
      gasLimitSum > 0 ? Math.min(1, Math.max(0, effNumerator / gasLimitSum)) : null,
    byVersion: { ...bucket.byVersion },
  };
}

export async function getOrInitEntropySyncState(ctx: MutationCtx) {
  const existing = await ctx.db
    .query("pythEntropySyncState")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .unique();
  if (existing) return existing;
  const id = await ctx.db.insert("pythEntropySyncState", { key: "main" });
  return (await ctx.db.get(id))!;
}

interface ConsumerDelta {
  chainId: number;
  consumer: string;
  dayStart: number;
  requestCount: number;
  fulfilledCount: number;
  callbackFailedCount: number;
  feesUsd: number;
  lastSeenAt: number;
}

function accumulateRawDelta(
  target: EntropyRollupBucket,
  delta: Partial<EntropyRollupBucket>,
): void {
  target.requests += delta.requests ?? 0;
  target.fulfilled += delta.fulfilled ?? 0;
  target.callbackFailed += delta.callbackFailed ?? 0;
  target.unfulfilled += delta.unfulfilled ?? 0;
  target.totalFeesNative += delta.totalFeesNative ?? 0;
  target.totalFeesUsd += delta.totalFeesUsd ?? 0;
  target.daoRevenueNative += delta.daoRevenueNative ?? 0;
  target.daoRevenueUsd += delta.daoRevenueUsd ?? 0;
  target.providerFeesUsd += delta.providerFeesUsd ?? 0;
  target.latencySum += delta.latencySum ?? 0;
  target.latencyCount += delta.latencyCount ?? 0;
  target.callbackGasUsedSum =
    (target.callbackGasUsedSum ?? 0) + (delta.callbackGasUsedSum ?? 0);
  target.callbackGasEffUsedSum =
    (target.callbackGasEffUsedSum ?? 0) + (delta.callbackGasEffUsedSum ?? 0);
  target.callbackGasLimitSum =
    (target.callbackGasLimitSum ?? 0) + (delta.callbackGasLimitSum ?? 0);
  target.callbackGasCount =
    (target.callbackGasCount ?? 0) + (delta.callbackGasCount ?? 0);
  if (delta.byVersion) {
    for (const [ver, count] of Object.entries(delta.byVersion)) {
      target.byVersion[ver] = (target.byVersion[ver] ?? 0) + count;
    }
  }
}

function addRollupDelta(
  map: Map<number, Record<string, EntropyRollupBucket>>,
  bucketKey: number,
  chainKey: string,
  delta: Partial<EntropyRollupBucket>,
): void {
  let byChain = map.get(bucketKey);
  if (!byChain) {
    byChain = {};
    map.set(bucketKey, byChain);
  }
  const bucket = byChain[chainKey] ?? emptyRollupBucket();
  accumulateRawDelta(bucket, delta);
  byChain[chainKey] = bucket;
}

async function applyHourlyRollupDeltas(
  ctx: MutationCtx,
  deltas: Map<number, Record<string, EntropyRollupBucket>>,
): Promise<void> {
  for (const [bucketStart, byChainDelta] of deltas.entries()) {
    const existing = await ctx.db
      .query("pythEntropyHourlyRollups")
      .withIndex("by_bucketStart", (q) => q.eq("bucketStart", bucketStart))
      .unique();
    const merged = parseByChainJson(existing?.byChainJson);
    for (const [chainKey, delta] of Object.entries(byChainDelta)) {
      const target = merged[chainKey] ?? emptyRollupBucket();
      mergeRollupBucket(target, delta);
      merged[chainKey] = target;
    }
    const serialized = JSON.stringify(merged);
    if (existing) {
      await ctx.db.patch(existing._id, { byChainJson: serialized });
    } else {
      await ctx.db.insert("pythEntropyHourlyRollups", {
        bucketStart,
        byChainJson: serialized,
      });
    }
  }
}

async function applyDailyRollupDeltas(
  ctx: MutationCtx,
  deltas: Map<number, Record<string, EntropyRollupBucket>>,
): Promise<void> {
  for (const [dStart, byChainDelta] of deltas.entries()) {
    const existing = await ctx.db
      .query("pythEntropyDailyRollups")
      .withIndex("by_dayStart", (q) => q.eq("dayStart", dStart))
      .unique();
    const merged = parseByChainJson(existing?.byChainJson);
    for (const [chainKey, delta] of Object.entries(byChainDelta)) {
      const target = merged[chainKey] ?? emptyRollupBucket();
      mergeRollupBucket(target, delta);
      merged[chainKey] = target;
    }
    const serialized = JSON.stringify(merged);
    if (existing) {
      await ctx.db.patch(existing._id, { byChainJson: serialized });
    } else {
      await ctx.db.insert("pythEntropyDailyRollups", {
        dayStart: dStart,
        byChainJson: serialized,
      });
    }
  }
}

async function applyMonthlyRollupDeltas(
  ctx: MutationCtx,
  deltas: Map<number, Record<string, EntropyRollupBucket>>,
): Promise<void> {
  for (const [mStart, byChainDelta] of deltas.entries()) {
    const existing = await ctx.db
      .query("pythEntropyMonthlyRollups")
      .withIndex("by_monthStart", (q) => q.eq("monthStart", mStart))
      .unique();
    const merged = parseByChainJson(existing?.byChainJson);
    for (const [chainKey, delta] of Object.entries(byChainDelta)) {
      const target = merged[chainKey] ?? emptyRollupBucket();
      mergeRollupBucket(target, delta);
      merged[chainKey] = target;
    }
    const serialized = JSON.stringify(merged);
    if (existing) {
      await ctx.db.patch(existing._id, { byChainJson: serialized });
    } else {
      await ctx.db.insert("pythEntropyMonthlyRollups", {
        monthStart: mStart,
        byChainJson: serialized,
      });
    }
  }
}

async function applyConsumerDeltas(
  ctx: MutationCtx,
  dailyDeltas: Map<string, ConsumerDelta>,
): Promise<number> {
  const allTimeDeltas = new Map<string, ConsumerDelta>();
  let newAllTimeConsumers = 0;
  for (const d of dailyDeltas.values()) {
    const existingDaily = await ctx.db
      .query("pythEntropyConsumerDailyBuckets")
      .withIndex("by_chainId_and_consumer_and_dayStart", (q) =>
        q
          .eq("chainId", d.chainId)
          .eq("consumer", d.consumer)
          .eq("dayStart", d.dayStart),
      )
      .unique();
    if (existingDaily) {
      await ctx.db.patch(existingDaily._id, {
        requestCount: Math.max(0, existingDaily.requestCount + d.requestCount),
        fulfilledCount: Math.max(
          0,
          existingDaily.fulfilledCount + d.fulfilledCount,
        ),
        callbackFailedCount: Math.max(
          0,
          existingDaily.callbackFailedCount + d.callbackFailedCount,
        ),
        feesUsd: Math.max(0, existingDaily.feesUsd + d.feesUsd),
        lastSeenAt: Math.max(existingDaily.lastSeenAt, d.lastSeenAt),
      });
    } else if (
      d.requestCount > 0 ||
      d.fulfilledCount > 0 ||
      d.callbackFailedCount > 0
    ) {
      await ctx.db.insert("pythEntropyConsumerDailyBuckets", {
        dayStart: d.dayStart,
        chainId: d.chainId,
        consumer: d.consumer,
        requestCount: Math.max(0, d.requestCount),
        fulfilledCount: Math.max(0, d.fulfilledCount),
        callbackFailedCount: Math.max(0, d.callbackFailedCount),
        feesUsd: Math.max(0, d.feesUsd),
        lastSeenAt: d.lastSeenAt,
      });
    }

    const allKey = `${d.chainId}:${d.consumer}`;
    const agg = allTimeDeltas.get(allKey) ?? {
      chainId: d.chainId,
      consumer: d.consumer,
      dayStart: 0,
      requestCount: 0,
      fulfilledCount: 0,
      callbackFailedCount: 0,
      feesUsd: 0,
      lastSeenAt: d.lastSeenAt,
    };
    agg.requestCount += d.requestCount;
    agg.fulfilledCount += d.fulfilledCount;
    agg.callbackFailedCount += d.callbackFailedCount;
    agg.feesUsd += d.feesUsd;
    agg.lastSeenAt = Math.max(agg.lastSeenAt, d.lastSeenAt);
    allTimeDeltas.set(allKey, agg);
  }

  for (const d of allTimeDeltas.values()) {
    const existingAll = await ctx.db
      .query("pythEntropyConsumerAllTime")
      .withIndex("by_chainId_and_consumer", (q) =>
        q.eq("chainId", d.chainId).eq("consumer", d.consumer),
      )
      .unique();
    if (existingAll) {
      await ctx.db.patch(existingAll._id, {
        requestCount: Math.max(0, existingAll.requestCount + d.requestCount),
        fulfilledCount: Math.max(
          0,
          existingAll.fulfilledCount + d.fulfilledCount,
        ),
        callbackFailedCount: Math.max(
          0,
          existingAll.callbackFailedCount + d.callbackFailedCount,
        ),
        feesUsd: Math.max(0, existingAll.feesUsd + d.feesUsd),
        lastSeenAt: Math.max(existingAll.lastSeenAt, d.lastSeenAt),
      });
    } else if (
      d.requestCount > 0 ||
      d.fulfilledCount > 0 ||
      d.callbackFailedCount > 0
    ) {
      await ctx.db.insert("pythEntropyConsumerAllTime", {
        chainId: d.chainId,
        consumer: d.consumer,
        requestCount: Math.max(0, d.requestCount),
        fulfilledCount: Math.max(0, d.fulfilledCount),
        callbackFailedCount: Math.max(0, d.callbackFailedCount),
        feesUsd: Math.max(0, d.feesUsd),
        lastSeenAt: d.lastSeenAt,
      });
      newAllTimeConsumers += 1;
    }
  }
  return newAllTimeConsumers;
}

function addConsumerDelta(
  map: Map<string, ConsumerDelta>,
  chainId: number,
  consumer: string,
  timestampMs: number,
  delta: {
    requestCount?: number;
    fulfilledCount?: number;
    callbackFailedCount?: number;
    feesUsd?: number;
    lastSeenAt?: number;
  },
): void {
  const normalized = consumer.toLowerCase();
  const dStart = dayStart(timestampMs);
  const key = `${chainId}:${normalized}:${dStart}`;
  const entry = map.get(key) ?? {
    chainId,
    consumer: normalized,
    dayStart: dStart,
    requestCount: 0,
    fulfilledCount: 0,
    callbackFailedCount: 0,
    feesUsd: 0,
    lastSeenAt: timestampMs,
  };
  entry.requestCount += delta.requestCount ?? 0;
  entry.fulfilledCount += delta.fulfilledCount ?? 0;
  entry.callbackFailedCount += delta.callbackFailedCount ?? 0;
  entry.feesUsd += delta.feesUsd ?? 0;
  entry.lastSeenAt = Math.max(entry.lastSeenAt, delta.lastSeenAt ?? timestampMs);
  map.set(key, entry);
}

// ---------------------------------------------------------------------------
// Public Queries (matching Wave 2 Shared Contract #18 identically)
// ---------------------------------------------------------------------------

export const getSummary = query({
  args: { window: entropyWindowValidator },
  handler: async (ctx, args): Promise<EntropySummaryResponse | null> => {
    const doc = await ctx.db
      .query("pythEntropySummaryCache")
      .withIndex("by_key", (q) => q.eq("key", args.window))
      .unique();
    if (!doc) return null;
    try {
      return JSON.parse(doc.payloadJson) as EntropySummaryResponse;
    } catch {
      return null;
    }
  },
});

export const getRecentRequests = query({
  args: {
    chainId: v.optional(v.number()),
    status: v.optional(
      v.union(
        v.literal("all"),
        v.literal("fulfilled"),
        v.literal("callback_failed"),
        v.literal("pending"),
        v.literal("unfulfilled"),
      ),
    ),
    consumer: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<EntropyRecentRequestItem[]> => {
    const limit = Math.min(
      MAX_RECENT_REQUESTS_LIMIT,
      Math.max(1, Math.floor(args.limit ?? DEFAULT_RECENT_REQUESTS_LIMIT)),
    );
    const statusFilter = args.status ?? "all";
    const chainIdFilter = args.chainId;
    const consumerFilter = args.consumer?.trim().toLowerCase() || undefined;

    let rows;
    if (chainIdFilter !== undefined) {
      const scanCap = consumerFilter
        ? Math.min(400, limit * 8)
        : statusFilter !== "all"
          ? Math.min(300, limit * 4)
          : limit;
      const fetched = await ctx.db
        .query("pythEntropyRecentRequests")
        .withIndex("by_chainId_and_requestTime", (q) =>
          q.eq("chainId", chainIdFilter),
        )
        .order("desc")
        .take(scanCap);
      rows = fetched
        .filter((r) => {
          if (statusFilter !== "all" && r.status !== statusFilter) return false;
          if (consumerFilter && r.consumer.toLowerCase() !== consumerFilter) {
            return false;
          }
          return true;
        })
        .slice(0, limit);
    } else if (statusFilter !== "all") {
      const scanCap = consumerFilter ? Math.min(400, limit * 8) : limit;
      const fetched = await ctx.db
        .query("pythEntropyRecentRequests")
        .withIndex("by_status_and_requestTime", (q) =>
          q.eq("status", statusFilter),
        )
        .order("desc")
        .take(scanCap);
      rows = consumerFilter
        ? fetched
            .filter((r) => r.consumer.toLowerCase() === consumerFilter)
            .slice(0, limit)
        : fetched;
    } else {
      const scanCap = consumerFilter ? Math.min(400, limit * 8) : limit;
      const fetched = await ctx.db
        .query("pythEntropyRecentRequests")
        .withIndex("by_requestTime")
        .order("desc")
        .take(scanCap);
      rows = consumerFilter
        ? fetched
            .filter((r) => r.consumer.toLowerCase() === consumerFilter)
            .slice(0, limit)
        : fetched;
    }

    const chains = await ctx.db
      .query("pythEntropyChains")
      .take(MAX_CHAINS_SCAN);
    const chainById = new Map(chains.map((c) => [c.chainId, c]));

    return rows.map((row) => {
      const chain = chainById.get(row.chainId);
      const chainName = chain?.name ?? `Chain ${row.chainId}`;
      const nativeSymbol = chain?.nativeSymbol ?? "NATIVE";
      const explorerBaseUrl = chain?.explorerBaseUrl ?? "";
      const entropyExplorerChainName =
        chain?.entropyExplorerChainName ?? String(row.chainId);
      return {
        dedupKey: row.dedupKey,
        chainId: row.chainId,
        chainName,
        nativeSymbol,
        provider: row.provider,
        consumer: row.consumer,
        sequenceNumber: row.sequenceNumber,
        protocolVersion: row.protocolVersion,
        status: row.status,
        requestTxHash: row.requestTxHash,
        requestBlock: row.requestBlock,
        requestTime: row.requestTime,
        revealTxHash: row.revealTxHash,
        revealBlock: row.revealBlock,
        revealTime: row.revealTime,
        latencySeconds: row.latencySeconds,
        gasLimit: row.gasLimit,
        callbackGasUsed: row.callbackGasUsed,
        feeUsd: row.feeUsd,
        explorerBaseUrl,
        entropyExplorerUrl: getEntropyExplorerUrl(
          entropyExplorerChainName,
          row.requestTxHash,
        ),
      };
    });
  },
});

export const getChainsStatus = query({
  args: {},
  handler: async (ctx): Promise<EntropyChainsStatusResponse> => {
    const [syncState, chains] = await Promise.all([
      ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
      ctx.db.query("pythEntropyChains").take(MAX_CHAINS_SCAN),
    ]);

    chains.sort(
      (a, b) => a.tier - b.tier || a.name.localeCompare(b.name),
    );

    return {
      syncEnabled: isEntropySyncEnabledEnv(),
      tapeMode: getEntropyTapeMode(),
      lastGlobalSyncAt: syncState?.lastGlobalSyncAt ?? null,
      lastRegistryCheckAt: syncState?.lastRegistryCheckAt ?? null,
      nativePricesUsd: parseNativePricesJson(syncState?.nativePricesUsdJson),
      chains: chains.map((c) => ({
        chainId: c.chainId,
        slug: c.slug,
        name: c.name,
        nativeSymbol: c.nativeSymbol,
        tier: c.tier,
        active: c.active,
        status: c.status,
        deprecated: c.deprecated,
        contractAddresses: c.contractAddresses,
        drpcSlug: c.drpcSlug,
        lastSyncedAt: c.lastSyncedAt ?? null,
        lastSyncedBlock: c.lastSyncedBlock ?? null,
        onChainSequenceNumber: c.onChainSequenceNumber,
        trackedSince: c.trackedSince ?? null,
        lastError: c.lastError ?? null,
        upgradeDetectedAt: c.upgradeDetectedAt ?? null,
        latestImplementation: c.latestImplementation ?? null,
        sequenceGapDetected: Boolean(c.sequenceGapDetected),
        lastRpcSource: c.lastRpcSource ?? null,
        explorerBaseUrl: c.explorerBaseUrl,
        entropyExplorerChainName: c.entropyExplorerChainName,
      })),
    };
  },
});

// ---------------------------------------------------------------------------
// Internal Sync Support Queries & Lease Lock Mutations
// ---------------------------------------------------------------------------

export const getSyncContext = internalQuery({
  args: {},
  handler: async (ctx) => {
    const [syncState, chains] = await Promise.all([
      ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
      ctx.db.query("pythEntropyChains").take(MAX_CHAINS_SCAN),
    ]);
    return {
      syncState,
      chains,
    };
  },
});

export const getChainByChainId = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("pythEntropyChains")
      .withIndex("by_chainId", (q) => q.eq("chainId", args.chainId))
      .unique();
  },
});

export const acquireSyncLock = internalMutation({
  args: {
    runId: v.string(),
    now: v.number(),
    ttlMs: v.number(),
  },
  returns: v.object({
    acquired: v.boolean(),
    nativePricesUsdJson: v.optional(v.string()),
    lastShortCacheRefreshAt: v.optional(v.number()),
    lastConsumerRefreshAt: v.optional(v.number()),
    last7dCacheRefreshAt: v.optional(v.number()),
    lastLongCacheRefreshAt: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    const state = await getOrInitEntropySyncState(ctx);
    if (
      state.syncLockUntil &&
      state.syncLockUntil > args.now &&
      state.syncRunId !== args.runId
    ) {
      return { acquired: false };
    }
    await ctx.db.patch(state._id, {
      syncLockUntil: args.now + args.ttlMs,
      syncRunId: args.runId,
    });
    return {
      acquired: true,
      nativePricesUsdJson: state.nativePricesUsdJson,
      lastShortCacheRefreshAt: state.lastShortCacheRefreshAt,
      lastConsumerRefreshAt: state.lastConsumerRefreshAt,
      last7dCacheRefreshAt: state.last7dCacheRefreshAt,
      lastLongCacheRefreshAt: state.lastLongCacheRefreshAt,
    };
  },
});

export const releaseSyncLock = internalMutation({
  args: {
    runId: v.string(),
    lastGlobalSyncAt: v.optional(v.number()),
    nativePricesUsdJson: v.optional(v.string()),
    lastError: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const state = await getOrInitEntropySyncState(ctx);
    if (state.syncRunId !== args.runId) {
      return;
    }
    const patch: Record<string, unknown> = {
      syncLockUntil: undefined,
      syncRunId: undefined,
    };
    if (args.lastGlobalSyncAt !== undefined) {
      patch.lastGlobalSyncAt = args.lastGlobalSyncAt;
    }
    if (args.nativePricesUsdJson !== undefined) {
      patch.nativePricesUsdJson = args.nativePricesUsdJson;
    }
    if (args.lastError !== undefined) {
      patch.lastError =
        args.lastError === null
          ? undefined
          : redactRpcSecrets(args.lastError).slice(0, 500);
    }
    await ctx.db.patch(state._id, patch);
  },
});

export const recordChainSyncError = internalMutation({
  args: {
    chainId: v.number(),
    error: v.string(),
    syncedAt: v.number(),
    nextSyncAt: v.number(),
  },
  handler: async (ctx, args) => {
    const chain = await ctx.db
      .query("pythEntropyChains")
      .withIndex("by_chainId", (q) => q.eq("chainId", args.chainId))
      .unique();
    if (!chain) return;
    await ctx.db.patch(chain._id, {
      status: "error",
      lastError: redactRpcSecrets(args.error).slice(0, 500),
      lastSyncedAt: args.syncedAt,
      nextSyncAt: args.nextSyncAt,
    });
  },
});

// ---------------------------------------------------------------------------
// Batched Idempotent Ingest Mutation (single DB transaction per chain tick)
// ---------------------------------------------------------------------------

const revealInputValidator = v.object({
  revealTxHash: v.string(),
  revealBlock: v.number(),
  revealTime: v.number(),
  latencySeconds: v.number(),
  callbackFailed: v.boolean(),
  callbackGasUsed: v.union(v.number(), v.null()),
});

const requestInputValidator = v.object({
  dedupKey: v.string(),
  provider: v.string(),
  consumer: v.string(),
  sequenceNumber: v.string(),
  protocolVersion: v.string(),
  requestTxHash: v.string(),
  requestBlock: v.number(),
  requestTime: v.number(),
  gasLimit: v.union(v.number(), v.null()),
  feeNative: v.number(),
  feeUsd: v.number(),
  daoFeeNative: v.number(),
  daoFeeUsd: v.number(),
  providerFeeUsd: v.number(),
  reveal: v.optional(revealInputValidator),
});

const orphanRevealInputValidator = v.object({
  dedupKey: v.string(),
  provider: v.string(),
  consumer: v.string(),
  sequenceNumber: v.string(),
  protocolVersion: v.string(),
  revealTxHash: v.string(),
  revealBlock: v.number(),
  revealTime: v.number(),
  callbackFailed: v.boolean(),
  callbackGasUsed: v.union(v.number(), v.null()),
});

const rollupAdjustmentValidator = v.object({
  bucketTime: v.number(),
  totalFeesNativeDelta: v.optional(v.number()),
  totalFeesUsdDelta: v.optional(v.number()),
  daoRevenueNativeDelta: v.optional(v.number()),
  daoRevenueUsdDelta: v.optional(v.number()),
  providerFeesUsdDelta: v.optional(v.number()),
});

export const applyChainSyncBatch = internalMutation({
  args: {
    chainId: v.number(),
    syncedAt: v.number(),
    nextSyncAt: v.number(),
    tapeMode: v.optional(v.union(v.literal("lean"), v.literal("full"))),
    maxFulfilledTape: v.optional(v.number()),
    slaUnfulfilledMs: v.optional(v.number()),
    expectedPrevBlock: v.optional(v.number()),
    allowReorgReset: v.optional(v.boolean()),
    cursor: v.optional(
      v.object({
        lastSyncedBlock: v.number(),
        lastSyncedBlockHash: v.string(),
        lastSyncedBlockTimestamp: v.number(),
        trackedSince: v.optional(v.number()),
      }),
    ),
    onChainState: v.optional(
      v.object({
        onChainSequenceNumber: v.optional(v.number()),
        lastPythFeeWei: v.optional(v.string()),
        lastAccruedPythFeesWei: v.optional(v.union(v.string(), v.null())),
        providersJson: v.optional(v.string()),
        pendingReconcileFeeWei: v.optional(v.string()),
        pendingReconcileProviderWithdrawalsJson: v.optional(v.string()),
        pendingReconcileDaoWithdrawalsWei: v.optional(v.string()),
        partialChunkRecovery: v.optional(v.boolean()),
        sequenceGapDetected: v.optional(v.boolean()),
        upgradeDetectedAt: v.optional(v.number()),
        latestImplementation: v.optional(v.string()),
        lastFeeConfigSyncAt: v.optional(v.number()),
        lastProviderCheckAt: v.optional(v.number()),
        lastRpcSource: v.optional(v.union(v.literal("drpc"), v.literal("public"))),
        lastError: v.optional(v.union(v.string(), v.null())),
        status: v.optional(entropyChainStatusValidator),
      }),
    ),
    requests: v.array(requestInputValidator),
    orphanReveals: v.array(orphanRevealInputValidator),
    rollupAdjustments: v.optional(v.array(rollupAdjustmentValidator)),
  },
  returns: v.object({
    newRequests: v.number(),
    resolvedPending: v.number(),
    skippedDuplicates: v.number(),
    tapeInserted: v.number(),
    tapeUpdated: v.number(),
  }),
  handler: async (ctx, args) => {
    const chain = await ctx.db
      .query("pythEntropyChains")
      .withIndex("by_chainId", (q) => q.eq("chainId", args.chainId))
      .unique();
    if (!chain) {
      throw new Error(`Entropy chain ${args.chainId} not found`);
    }

    if (args.cursor && !args.allowReorgReset) {
      if (
        chain.lastSyncedBlock !== undefined &&
        (args.cursor.lastSyncedBlock <= chain.lastSyncedBlock ||
          (args.expectedPrevBlock !== undefined &&
            chain.lastSyncedBlock !== args.expectedPrevBlock))
      ) {
        return {
          newRequests: 0,
          resolvedPending: 0,
          skippedDuplicates: args.requests.length,
          tapeInserted: 0,
          tapeUpdated: 0,
        };
      }
    } else if (
      !args.cursor &&
      !args.allowReorgReset &&
      args.expectedPrevBlock !== undefined &&
      chain.lastSyncedBlock !== args.expectedPrevBlock
    ) {
      return {
        newRequests: 0,
        resolvedPending: 0,
        skippedDuplicates: args.requests.length,
        tapeInserted: 0,
        tapeUpdated: 0,
      };
    }

    const tapeMode: EntropyTapeMode = args.tapeMode ?? getEntropyTapeMode();
    const fulfilledTapeCap =
      args.maxFulfilledTape !== undefined
        ? Math.max(0, Math.floor(args.maxFulfilledTape))
        : LEAN_FULFILLED_CAP_PER_TICK;
    const slaMs = args.slaUnfulfilledMs ?? SLA_UNFULFILLED_MS;
    const chainKey = String(args.chainId);

    // Deduplicate requests inside the same batch, preferring higher protocol version
    // rank (then non-null gasLimit) and merging reveals (preferring non-null callbackGasUsed).
    const dedupedRequestsMap = new Map<string, (typeof args.requests)[number]>();
    for (const req of args.requests) {
      const prev = dedupedRequestsMap.get(req.dedupKey);
      if (!prev) {
        dedupedRequestsMap.set(req.dedupKey, req);
        continue;
      }
      const reqRank = entropyProtocolVersionRank(req.protocolVersion);
      const prevRank = entropyProtocolVersionRank(prev.protocolVersion);
      const reqWins =
        reqRank !== prevRank
          ? reqRank > prevRank
          : req.gasLimit !== null && prev.gasLimit === null;
      const winner = reqWins ? req : prev;
      const loser = reqWins ? prev : req;
      let mergedReveal = winner.reveal;
      if (!mergedReveal) {
        mergedReveal = loser.reveal;
      } else if (loser.reveal) {
        const winnerHasGas = mergedReveal.callbackGasUsed !== null;
        const loserHasGas = loser.reveal.callbackGasUsed !== null;
        if (!winnerHasGas && loserHasGas) {
          mergedReveal = loser.reveal;
        } else if (
          winnerHasGas === loserHasGas &&
          !mergedReveal.callbackFailed &&
          loser.reveal.callbackFailed
        ) {
          mergedReveal = loser.reveal;
        }
      }
      dedupedRequestsMap.set(req.dedupKey, {
        ...winner,
        ...(mergedReveal ? { reveal: mergedReveal } : {}),
      });
    }
    const uniqueRequests = [...dedupedRequestsMap.values()];

    // Pre-select latest fulfilled requests for Lean Mode tape retention.
    const keepFulfilledKeys = new Set<string>();
    if (tapeMode === "lean" && fulfilledTapeCap > 0) {
      const fulfilledCandidates = uniqueRequests
        .filter((r) => r.reveal && !r.reveal.callbackFailed)
        .sort((a, b) => b.requestTime - a.requestTime || b.requestBlock - a.requestBlock);
      for (const candidate of fulfilledCandidates.slice(0, fulfilledTapeCap)) {
        keepFulfilledKeys.add(candidate.dedupKey);
      }
    }

    const hourlyDeltas = new Map<number, Record<string, EntropyRollupBucket>>();
    const dailyDeltas = new Map<number, Record<string, EntropyRollupBucket>>();
    const monthlyDeltas = new Map<number, Record<string, EntropyRollupBucket>>();
    const consumerDeltas = new Map<string, ConsumerDelta>();

    const recordRollup = (
      timestampMs: number,
      delta: Partial<EntropyRollupBucket>,
    ) => {
      addRollupDelta(hourlyDeltas, hourStart(timestampMs), chainKey, delta);
      addRollupDelta(dailyDeltas, dayStart(timestampMs), chainKey, delta);
      addRollupDelta(monthlyDeltas, monthStart(timestampMs), chainKey, delta);
    };

    let newRequests = 0;
    let resolvedPending = 0;
    let skippedDuplicates = 0;
    let tapeInserted = 0;
    let tapeUpdated = 0;
    let fulfilledTapeWritten = 0;

    for (const req of uniqueRequests) {
      const [existingRecent, existingPending] = await Promise.all([
        ctx.db
          .query("pythEntropyRecentRequests")
          .withIndex("by_dedupKey", (q) => q.eq("dedupKey", req.dedupKey))
          .unique(),
        ctx.db
          .query("pythEntropyPendingRequests")
          .withIndex("by_dedupKey", (q) => q.eq("dedupKey", req.dedupKey))
          .unique(),
      ]);

      // Already finalized -> idempotent skip.
      if (
        existingRecent &&
        (existingRecent.status === "fulfilled" ||
          existingRecent.status === "callback_failed")
      ) {
        skippedDuplicates += 1;
        continue;
      }

      // Already pending from an earlier tick.
      if (existingPending) {
        if (!req.reveal) {
          skippedDuplicates += 1;
          continue;
        }
        const newStatus: EntropyRequestStatus = req.reveal.callbackFailed
          ? "callback_failed"
          : "fulfilled";
        await ctx.db.delete(existingPending._id);
        resolvedPending += 1;

        const hasGasUsed =
          req.reveal.callbackGasUsed !== null &&
          req.reveal.callbackGasUsed > 0;
        const hasGasPair =
          hasGasUsed &&
          existingPending.gasLimit !== null &&
          existingPending.gasLimit > 0;
        recordRollup(existingPending.requestTime, {
          fulfilled: newStatus === "fulfilled" ? 1 : 0,
          callbackFailed: newStatus === "callback_failed" ? 1 : 0,
          unfulfilled: existingPending.markedUnfulfilled ? -1 : 0,
          latencySum: Math.max(0, req.reveal.latencySeconds),
          latencyCount: 1,
          ...(hasGasUsed
            ? {
                callbackGasUsedSum: req.reveal.callbackGasUsed!,
                callbackGasCount: 1,
              }
            : {}),
          ...(hasGasPair
            ? {
                callbackGasEffUsedSum: req.reveal.callbackGasUsed!,
                callbackGasLimitSum: existingPending.gasLimit!,
              }
            : {}),
        });

        addConsumerDelta(
          consumerDeltas,
          args.chainId,
          existingPending.consumer,
          existingPending.requestTime,
          {
            fulfilledCount: newStatus === "fulfilled" ? 1 : 0,
            callbackFailedCount: newStatus === "callback_failed" ? 1 : 0,
            lastSeenAt: req.reveal.revealTime,
          },
        );

        if (existingRecent) {
          await ctx.db.patch(existingRecent._id, {
            status: newStatus,
            revealTxHash: req.reveal.revealTxHash,
            revealBlock: req.reveal.revealBlock,
            revealTime: req.reveal.revealTime,
            latencySeconds: Math.max(0, req.reveal.latencySeconds),
            callbackGasUsed: req.reveal.callbackGasUsed,
          });
          tapeUpdated += 1;
        } else if (
          newStatus === "callback_failed" ||
          tapeMode === "full" ||
          (keepFulfilledKeys.has(req.dedupKey) &&
            fulfilledTapeWritten < fulfilledTapeCap)
        ) {
          await ctx.db.insert("pythEntropyRecentRequests", {
            dedupKey: req.dedupKey,
            chainId: args.chainId,
            provider: req.provider.toLowerCase(),
            consumer: req.consumer.toLowerCase(),
            sequenceNumber: req.sequenceNumber,
            protocolVersion: req.protocolVersion,
            status: newStatus,
            requestTxHash: existingPending.requestTxHash,
            requestBlock: existingPending.requestBlock,
            requestTime: existingPending.requestTime,
            revealTxHash: req.reveal.revealTxHash,
            revealBlock: req.reveal.revealBlock,
            revealTime: req.reveal.revealTime,
            latencySeconds: Math.max(0, req.reveal.latencySeconds),
            gasLimit: existingPending.gasLimit,
            callbackGasUsed: req.reveal.callbackGasUsed,
            feeUsd: existingPending.feeUsd,
          });
          tapeInserted += 1;
          if (newStatus === "fulfilled") fulfilledTapeWritten += 1;
        }
        continue;
      }

      // Brand-new request.
      newRequests += 1;
      const isRevealed = Boolean(req.reveal);
      const isCallbackFailed = Boolean(req.reveal?.callbackFailed);
      const isOverSla = !isRevealed && args.syncedAt - req.requestTime >= slaMs;
      const status: EntropyRequestStatus = isRevealed
        ? isCallbackFailed
          ? "callback_failed"
          : "fulfilled"
        : isOverSla
          ? "unfulfilled"
          : "pending";

      const hasGasUsed =
        req.reveal !== undefined &&
        req.reveal.callbackGasUsed !== null &&
        req.reveal.callbackGasUsed > 0;
      const hasGasPair =
        hasGasUsed && req.gasLimit !== null && req.gasLimit > 0;
      recordRollup(req.requestTime, {
        requests: 1,
        fulfilled: status === "fulfilled" ? 1 : 0,
        callbackFailed: status === "callback_failed" ? 1 : 0,
        unfulfilled: status === "unfulfilled" ? 1 : 0,
        totalFeesNative: req.feeNative,
        totalFeesUsd: req.feeUsd,
        daoRevenueNative: req.daoFeeNative,
        daoRevenueUsd: req.daoFeeUsd,
        providerFeesUsd: req.providerFeeUsd,
        latencySum: req.reveal ? Math.max(0, req.reveal.latencySeconds) : 0,
        latencyCount: req.reveal ? 1 : 0,
        ...(hasGasUsed
          ? {
              callbackGasUsedSum: req.reveal!.callbackGasUsed!,
              callbackGasCount: 1,
            }
          : {}),
        ...(hasGasPair
          ? {
              callbackGasEffUsedSum: req.reveal!.callbackGasUsed!,
              callbackGasLimitSum: req.gasLimit!,
            }
          : {}),
        byVersion: { [req.protocolVersion]: 1 },
      });

      addConsumerDelta(
        consumerDeltas,
        args.chainId,
        req.consumer,
        req.requestTime,
        {
          requestCount: 1,
          fulfilledCount: status === "fulfilled" ? 1 : 0,
          callbackFailedCount: status === "callback_failed" ? 1 : 0,
          feesUsd: req.feeUsd,
          lastSeenAt: req.reveal?.revealTime ?? req.requestTime,
        },
      );

      if (!isRevealed) {
        await ctx.db.insert("pythEntropyPendingRequests", {
          dedupKey: req.dedupKey,
          chainId: args.chainId,
          provider: req.provider.toLowerCase(),
          consumer: req.consumer.toLowerCase(),
          sequenceNumber: req.sequenceNumber,
          protocolVersion: req.protocolVersion,
          requestTxHash: req.requestTxHash,
          requestBlock: req.requestBlock,
          requestTime: req.requestTime,
          gasLimit: req.gasLimit,
          feeUsd: req.feeUsd,
          feeNative: req.feeNative,
          markedUnfulfilled: isOverSla,
        });
      }

      const shouldWriteTape =
        status !== "fulfilled" ||
        tapeMode === "full" ||
        (keepFulfilledKeys.has(req.dedupKey) &&
          fulfilledTapeWritten < fulfilledTapeCap);

      if (shouldWriteTape) {
        if (existingRecent) {
          await ctx.db.patch(existingRecent._id, {
            status,
            revealTxHash: req.reveal?.revealTxHash ?? null,
            revealBlock: req.reveal?.revealBlock ?? null,
            revealTime: req.reveal?.revealTime ?? null,
            latencySeconds: req.reveal
              ? Math.max(0, req.reveal.latencySeconds)
              : null,
            callbackGasUsed: req.reveal?.callbackGasUsed ?? null,
          });
          tapeUpdated += 1;
        } else {
          await ctx.db.insert("pythEntropyRecentRequests", {
            dedupKey: req.dedupKey,
            chainId: args.chainId,
            provider: req.provider.toLowerCase(),
            consumer: req.consumer.toLowerCase(),
            sequenceNumber: req.sequenceNumber,
            protocolVersion: req.protocolVersion,
            status,
            requestTxHash: req.requestTxHash,
            requestBlock: req.requestBlock,
            requestTime: req.requestTime,
            revealTxHash: req.reveal?.revealTxHash ?? null,
            revealBlock: req.reveal?.revealBlock ?? null,
            revealTime: req.reveal?.revealTime ?? null,
            latencySeconds: req.reveal
              ? Math.max(0, req.reveal.latencySeconds)
              : null,
            gasLimit: req.gasLimit,
            callbackGasUsed: req.reveal?.callbackGasUsed ?? null,
            feeUsd: req.feeUsd,
          });
          tapeInserted += 1;
          if (status === "fulfilled") fulfilledTapeWritten += 1;
        }
      }
    }

    // Cross-tick reveals matching previously stored pending requests.
    const seenOrphanKeys = new Set<string>();
    for (const orphan of args.orphanReveals) {
      if (seenOrphanKeys.has(orphan.dedupKey)) continue;
      seenOrphanKeys.add(orphan.dedupKey);
      if (dedupedRequestsMap.has(orphan.dedupKey)) continue;

      const [existingPending, existingRecent] = await Promise.all([
        ctx.db
          .query("pythEntropyPendingRequests")
          .withIndex("by_dedupKey", (q) => q.eq("dedupKey", orphan.dedupKey))
          .unique(),
        ctx.db
          .query("pythEntropyRecentRequests")
          .withIndex("by_dedupKey", (q) => q.eq("dedupKey", orphan.dedupKey))
          .unique(),
      ]);

      if (!existingPending) {
        if (
          existingRecent &&
          (existingRecent.status === "fulfilled" ||
            existingRecent.status === "callback_failed")
        ) {
          skippedDuplicates += 1;
        }
        continue;
      }

      const newStatus: EntropyRequestStatus = orphan.callbackFailed
        ? "callback_failed"
        : "fulfilled";
      const latencySeconds = Math.max(
        0,
        (orphan.revealTime - existingPending.requestTime) / 1000,
      );

      await ctx.db.delete(existingPending._id);
      resolvedPending += 1;

      const hasGasUsed =
        orphan.callbackGasUsed !== null && orphan.callbackGasUsed > 0;
      const hasGasPair =
        hasGasUsed &&
        existingPending.gasLimit !== null &&
        existingPending.gasLimit > 0;
      recordRollup(existingPending.requestTime, {
        fulfilled: newStatus === "fulfilled" ? 1 : 0,
        callbackFailed: newStatus === "callback_failed" ? 1 : 0,
        unfulfilled: existingPending.markedUnfulfilled ? -1 : 0,
        latencySum: latencySeconds,
        latencyCount: 1,
        ...(hasGasUsed
          ? {
              callbackGasUsedSum: orphan.callbackGasUsed!,
              callbackGasCount: 1,
            }
          : {}),
        ...(hasGasPair
          ? {
              callbackGasEffUsedSum: orphan.callbackGasUsed!,
              callbackGasLimitSum: existingPending.gasLimit!,
            }
          : {}),
      });

      addConsumerDelta(
        consumerDeltas,
        args.chainId,
        existingPending.consumer,
        existingPending.requestTime,
        {
          fulfilledCount: newStatus === "fulfilled" ? 1 : 0,
          callbackFailedCount: newStatus === "callback_failed" ? 1 : 0,
          lastSeenAt: orphan.revealTime,
        },
      );

      if (existingRecent) {
        await ctx.db.patch(existingRecent._id, {
          status: newStatus,
          revealTxHash: orphan.revealTxHash,
          revealBlock: orphan.revealBlock,
          revealTime: orphan.revealTime,
          latencySeconds,
          callbackGasUsed: orphan.callbackGasUsed,
        });
        tapeUpdated += 1;
      } else if (
        newStatus === "callback_failed" ||
        tapeMode === "full" ||
        fulfilledTapeWritten < fulfilledTapeCap
      ) {
        await ctx.db.insert("pythEntropyRecentRequests", {
          dedupKey: orphan.dedupKey,
          chainId: args.chainId,
          provider: existingPending.provider,
          consumer: existingPending.consumer,
          sequenceNumber: existingPending.sequenceNumber,
          protocolVersion: existingPending.protocolVersion,
          status: newStatus,
          requestTxHash: existingPending.requestTxHash,
          requestBlock: existingPending.requestBlock,
          requestTime: existingPending.requestTime,
          revealTxHash: orphan.revealTxHash,
          revealBlock: orphan.revealBlock,
          revealTime: orphan.revealTime,
          latencySeconds,
          gasLimit: existingPending.gasLimit,
          callbackGasUsed: orphan.callbackGasUsed,
          feeUsd: existingPending.feeUsd,
        });
        tapeInserted += 1;
        if (newStatus === "fulfilled") fulfilledTapeWritten += 1;
      }
    }

    // Apply fee reconciliation / adjustment deltas (never clamping DAO revenue to 0 on withdrawals).
    for (const adj of args.rollupAdjustments ?? []) {
      recordRollup(adj.bucketTime, {
        totalFeesNative: adj.totalFeesNativeDelta ?? 0,
        totalFeesUsd: adj.totalFeesUsdDelta ?? 0,
        daoRevenueNative: adj.daoRevenueNativeDelta ?? 0,
        daoRevenueUsd: adj.daoRevenueUsdDelta ?? 0,
        providerFeesUsd: adj.providerFeesUsdDelta ?? 0,
      });
    }

    const [, , , newAllTimeConsumers] = await Promise.all([
      applyHourlyRollupDeltas(ctx, hourlyDeltas),
      applyDailyRollupDeltas(ctx, dailyDeltas),
      applyMonthlyRollupDeltas(ctx, monthlyDeltas),
      applyConsumerDeltas(ctx, consumerDeltas),
    ]);

    if (newAllTimeConsumers > 0) {
      const syncState = await getOrInitEntropySyncState(ctx);
      await ctx.db.patch(syncState._id, {
        totalConsumersAllTime:
          (syncState.totalConsumersAllTime ?? 0) + newAllTimeConsumers,
      });
    }

    const chainPatch: Record<string, unknown> = {
      lastSyncedAt: args.syncedAt,
      nextSyncAt: args.nextSyncAt,
    };
    if (args.cursor) {
      chainPatch.lastSyncedBlock = args.cursor.lastSyncedBlock;
      chainPatch.lastSyncedBlockHash = args.cursor.lastSyncedBlockHash;
      chainPatch.lastSyncedBlockTimestamp = args.cursor.lastSyncedBlockTimestamp;
      if (args.cursor.trackedSince !== undefined) {
        chainPatch.trackedSince = args.cursor.trackedSince;
      } else if (chain.trackedSince === undefined) {
        chainPatch.trackedSince = args.syncedAt;
      }
    }
    if (args.onChainState) {
      if (args.onChainState.onChainSequenceNumber !== undefined) {
        chainPatch.onChainSequenceNumber =
          args.onChainState.onChainSequenceNumber;
      }
      if (args.onChainState.lastPythFeeWei !== undefined) {
        chainPatch.lastPythFeeWei = args.onChainState.lastPythFeeWei;
      }
      if (args.onChainState.lastAccruedPythFeesWei !== undefined) {
        chainPatch.lastAccruedPythFeesWei =
          args.onChainState.lastAccruedPythFeesWei === null
            ? undefined
            : args.onChainState.lastAccruedPythFeesWei;
      }
      if (args.onChainState.providersJson !== undefined) {
        chainPatch.providersJson = args.onChainState.providersJson;
      }
      if (args.onChainState.pendingReconcileFeeWei !== undefined) {
        chainPatch.pendingReconcileFeeWei =
          args.onChainState.pendingReconcileFeeWei;
      }
      if (
        args.onChainState.pendingReconcileProviderWithdrawalsJson !== undefined
      ) {
        chainPatch.pendingReconcileProviderWithdrawalsJson =
          args.onChainState.pendingReconcileProviderWithdrawalsJson;
      }
      if (args.onChainState.pendingReconcileDaoWithdrawalsWei !== undefined) {
        chainPatch.pendingReconcileDaoWithdrawalsWei =
          args.onChainState.pendingReconcileDaoWithdrawalsWei;
      }
      if (args.onChainState.partialChunkRecovery !== undefined) {
        chainPatch.partialChunkRecovery =
          args.onChainState.partialChunkRecovery;
      }
      if (args.onChainState.sequenceGapDetected !== undefined) {
        chainPatch.sequenceGapDetected = args.onChainState.sequenceGapDetected;
      }
      if (args.onChainState.upgradeDetectedAt !== undefined) {
        chainPatch.upgradeDetectedAt = args.onChainState.upgradeDetectedAt;
      }
      if (args.onChainState.latestImplementation !== undefined) {
        chainPatch.latestImplementation =
          args.onChainState.latestImplementation;
      }
      if (args.onChainState.lastFeeConfigSyncAt !== undefined) {
        chainPatch.lastFeeConfigSyncAt = args.onChainState.lastFeeConfigSyncAt;
      }
      if (args.onChainState.lastProviderCheckAt !== undefined) {
        chainPatch.lastProviderCheckAt = args.onChainState.lastProviderCheckAt;
      }
      if (args.onChainState.lastRpcSource !== undefined) {
        chainPatch.lastRpcSource = args.onChainState.lastRpcSource;
      }
      if (args.onChainState.lastError !== undefined) {
        chainPatch.lastError =
          args.onChainState.lastError === null
            ? undefined
            : redactRpcSecrets(args.onChainState.lastError).slice(0, 500);
      }
      if (args.onChainState.status !== undefined) {
        chainPatch.status = args.onChainState.status;
      } else if (chain.active && chain.status === "error") {
        chainPatch.status = chain.deprecated ? "deprecated_upstream" : "active";
      }
    } else if (chain.active && chain.status === "error") {
      chainPatch.status = chain.deprecated ? "deprecated_upstream" : "active";
      chainPatch.lastError = undefined;
    }

    await ctx.db.patch(chain._id, chainPatch);

    return {
      newRequests,
      resolvedPending,
      skippedDuplicates,
      tapeInserted,
      tapeUpdated,
    };
  },
});

// ---------------------------------------------------------------------------
// Summary Cache Builder (patches by cached IDs for 0 KB re-reads)
// ---------------------------------------------------------------------------

export const rebuildSummaryCache = internalMutation({
  args: {
    now: v.optional(v.number()),
    windows: v.optional(v.array(entropyWindowValidator)),
    refreshConsumers: v.optional(v.boolean()),
  },
  returns: v.object({
    rebuilt: v.array(entropyWindowValidator),
    computedAt: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const syncState = await getOrInitEntropySyncState(ctx);
    const cacheIds = parseSummaryCacheIdsJson(syncState.summaryCacheIdsJson);
    const requestedWindows: EntropyWindow[] =
      args.windows && args.windows.length > 0
        ? args.windows
        : [...ENTROPY_WINDOWS];
    const tapeMode = getEntropyTapeMode();

    const chains = await ctx.db
      .query("pythEntropyChains")
      .take(MAX_CHAINS_SCAN);
    chains.sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
    const chainById = new Map(chains.map((c) => [c.chainId, c]));

    // Sweep bounded pending requests oldest-first to count pending per chain and flag >10m SLA unfulfilled.
    // When saturated, also include the newest 200 pending rows so fresh in-flight rows are not starved.
    const oldestPendingRows = await ctx.db
      .query("pythEntropyPendingRequests")
      .withIndex("by_requestTime")
      .order("asc")
      .take(MAX_PENDING_SCAN);
    let pendingRows = oldestPendingRows;
    if (oldestPendingRows.length >= MAX_PENDING_SCAN) {
      const newestPendingRows = await ctx.db
        .query("pythEntropyPendingRequests")
        .withIndex("by_requestTime")
        .order("desc")
        .take(200);
      const seenPendingIds = new Set(oldestPendingRows.map((r) => String(r._id)));
      pendingRows = [...oldestPendingRows];
      for (const row of newestPendingRows) {
        const idStr = String(row._id);
        if (!seenPendingIds.has(idStr)) {
          seenPendingIds.add(idStr);
          pendingRows.push(row);
        }
      }
    }
    const pendingByChain = new Map<string, number>();
    const markedUnfulfilledIds = new Set<string>();
    const slaHourlyDeltas = new Map<number, Record<string, EntropyRollupBucket>>();
    const slaDailyDeltas = new Map<number, Record<string, EntropyRollupBucket>>();
    const slaMonthlyDeltas = new Map<number, Record<string, EntropyRollupBucket>>();

    for (const row of pendingRows) {
      const ck = String(row.chainId);
      pendingByChain.set(ck, (pendingByChain.get(ck) ?? 0) + 1);
      if (row.markedUnfulfilled) {
        markedUnfulfilledIds.add(String(row._id));
      } else if (now - row.requestTime >= SLA_UNFULFILLED_MS) {
        markedUnfulfilledIds.add(String(row._id));
        await ctx.db.patch(row._id, { markedUnfulfilled: true });
        addRollupDelta(slaHourlyDeltas, hourStart(row.requestTime), ck, {
          unfulfilled: 1,
        });
        addRollupDelta(slaDailyDeltas, dayStart(row.requestTime), ck, {
          unfulfilled: 1,
        });
        addRollupDelta(slaMonthlyDeltas, monthStart(row.requestTime), ck, {
          unfulfilled: 1,
        });
        const recent = await ctx.db
          .query("pythEntropyRecentRequests")
          .withIndex("by_dedupKey", (q) => q.eq("dedupKey", row.dedupKey))
          .unique();
        if (recent && recent.status === "pending") {
          await ctx.db.patch(recent._id, { status: "unfulfilled" });
        }
      }
    }

    if (slaHourlyDeltas.size > 0) {
      await Promise.all([
        applyHourlyRollupDeltas(ctx, slaHourlyDeltas),
        applyDailyRollupDeltas(ctx, slaDailyDeltas),
        applyMonthlyRollupDeltas(ctx, slaMonthlyDeltas),
      ]);
    }

    let trackedSince: number | null = null;
    let activeChains = 0;
    let allTimeOnChainRequests = 0;
    let allTimeOnChainRequestsAllChains = 0;
    for (const c of chains) {
      allTimeOnChainRequestsAllChains += c.onChainSequenceNumber;
      if (c.active) {
        activeChains += 1;
        allTimeOnChainRequests += c.onChainSequenceNumber;
      }
      if (
        c.trackedSince !== undefined &&
        (trackedSince === null || c.trackedSince < trackedSince)
      ) {
        trackedSince = c.trackedSince;
      }
    }

    const nativePricesUsd = parseNativePricesJson(syncState.nativePricesUsdJson);
    let daoContext: EntropySummaryResponse["daoContext"];
    try {
      const [latestReport, dexState] = await Promise.all([
        ctx.db
          .query("pythProReports")
          .withIndex("by_createdAtMs")
          .order("desc")
          .first(),
        ctx.db
          .query("pythDexSyncState")
          .withIndex("by_key", (q) => q.eq("key", "main"))
          .first(),
      ]);
      let pythPriceUsd: number | null = null;
      const dexPrice = dexState?.latestPriceUsd ?? dexState?.lastGoodPythPrice;
      if (
        typeof dexPrice === "number" &&
        Number.isFinite(dexPrice) &&
        dexPrice > 0
      ) {
        pythPriceUsd = dexPrice;
      } else {
        const latestBuyback = await ctx.db
          .query("pythBuybackSnapshots")
          .withIndex("by_timestampMs")
          .order("desc")
          .first();
        const buybackPrice = latestBuyback?.avgBuyPriceUsd;
        if (
          typeof buybackPrice === "number" &&
          Number.isFinite(buybackPrice) &&
          buybackPrice > 0
        ) {
          pythPriceUsd = buybackPrice;
        }
      }
      daoContext = {
        latestReportPeriodLabel: latestReport?.reportPeriodLabel ?? null,
        latestReportMonthlyDaoUsd: latestReport?.monthlyDaoShareUsd ?? null,
        latestReportUrl: latestReport?.url ?? null,
        pythPriceUsd,
      };
    } catch {
      daoContext = undefined;
    }

    const shouldRefreshConsumers = args.refreshConsumers !== false;
    let refreshed7dConsumers = false;

    const loadTopConsumersForWindow = async (
      window: EntropyWindow,
      windowRequests: number,
    ): Promise<{
      topConsumers: EntropySummaryResponse["topConsumers"];
      uniqueConsumers: number;
      uniqueConsumersByChain: Map<string, number>;
      uniqueConsumersCapped: boolean;
      refreshedConsumers: boolean;
    }> => {
      const refreshThisWindow =
        shouldRefreshConsumers || window === "30d" || window === "all";
      if (!refreshThisWindow) {
        const existingId = cacheIds[window];
        const existingDoc = existingId
          ? await ctx.db.get(existingId)
          : await ctx.db
              .query("pythEntropySummaryCache")
              .withIndex("by_key", (q) => q.eq("key", window))
              .unique();
        if (existingDoc) {
          try {
            const parsed = JSON.parse(
              existingDoc.payloadJson,
            ) as EntropySummaryResponse;
            const cachedUniqueConsumers = parsed.totals?.uniqueConsumers ?? 0;
            if (cachedUniqueConsumers > 0 || windowRequests <= 0) {
              const cachedByChain = new Map<string, number>();
              for (const ch of parsed.chains ?? []) {
                if (typeof ch.uniqueConsumers === "number") {
                  cachedByChain.set(String(ch.chainId), ch.uniqueConsumers);
                }
              }
              return {
                topConsumers: parsed.topConsumers ?? [],
                uniqueConsumers: cachedUniqueConsumers,
                uniqueConsumersByChain: cachedByChain,
                uniqueConsumersCapped: Boolean(
                  parsed.totals?.uniqueConsumersCapped,
                ),
                refreshedConsumers: false,
              };
            }
            // Fall through when cache recorded 0 unique consumers despite windowRequests > 0.
          } catch {
            // fall through to rebuild
          }
        }
      }

      if (window === "all") {
        const allTimeRows = await ctx.db
          .query("pythEntropyConsumerAllTime")
          .withIndex("by_requestCount")
          .order("desc")
          .take(2000);
        const capped = allTimeRows.length >= 2000;
        const uniqueAddresses = new Set<string>();
        const uniqueSetsByChain = new Map<string, Set<string>>();
        for (const d of allTimeRows) {
          const normalized = d.consumer.toLowerCase();
          uniqueAddresses.add(normalized);
          const ck = String(d.chainId);
          let set = uniqueSetsByChain.get(ck);
          if (!set) {
            set = new Set();
            uniqueSetsByChain.set(ck, set);
          }
          set.add(normalized);
        }
        const uniqueConsumersByChain = new Map<string, number>();
        for (const [ck, set] of uniqueSetsByChain.entries()) {
          uniqueConsumersByChain.set(ck, set.size);
        }
        const topDocs = allTimeRows.slice(0, MAX_TOP_CONSUMERS);
        return {
          uniqueConsumers: uniqueAddresses.size,
          uniqueConsumersByChain,
          uniqueConsumersCapped: capped,
          refreshedConsumers: true,
          topConsumers: topDocs.map((d) => {
            const chain = chainById.get(d.chainId);
            return {
              chainId: d.chainId,
              chainName: chain?.name ?? `Chain ${d.chainId}`,
              nativeSymbol: chain?.nativeSymbol ?? "NATIVE",
              consumer: d.consumer,
              requests: d.requestCount,
              fulfilled: d.fulfilledCount,
              callbackFailed: d.callbackFailedCount,
              feesUsd: d.feesUsd,
              lastSeenAt: d.lastSeenAt,
              explorerBaseUrl: chain?.explorerBaseUrl ?? "",
            };
          }),
        };
      }

      const daysBack = window === "24h" ? 1 : window === "7d" ? 7 : 30;
      const takeLimit = window === "30d" ? 2500 : 1500;
      const startDay = dayStart(now - daysBack * DAY_MS);
      const rows = await ctx.db
        .query("pythEntropyConsumerDailyBuckets")
        .withIndex("by_dayStart", (q) => q.gte("dayStart", startDay))
        .order("desc")
        .take(takeLimit);
      const filteredRows =
        window === "24h"
          ? rows.filter((r) => r.lastSeenAt >= now - 24 * HOUR_MS)
          : rows;

      const aggMap = new Map<
        string,
        {
          chainId: number;
          consumer: string;
          requests: number;
          fulfilled: number;
          callbackFailed: number;
          feesUsd: number;
          lastSeenAt: number;
        }
      >();
      for (const r of filteredRows) {
        const key = `${r.chainId}:${r.consumer}`;
        const prev = aggMap.get(key) ?? {
          chainId: r.chainId,
          consumer: r.consumer,
          requests: 0,
          fulfilled: 0,
          callbackFailed: 0,
          feesUsd: 0,
          lastSeenAt: r.lastSeenAt,
        };
        prev.requests += r.requestCount;
        prev.fulfilled += r.fulfilledCount;
        prev.callbackFailed += r.callbackFailedCount;
        prev.feesUsd += r.feesUsd;
        prev.lastSeenAt = Math.max(prev.lastSeenAt, r.lastSeenAt);
        aggMap.set(key, prev);
      }

      const uniqueConsumersByChain = new Map<string, number>();
      for (const entry of aggMap.values()) {
        const ck = String(entry.chainId);
        uniqueConsumersByChain.set(
          ck,
          (uniqueConsumersByChain.get(ck) ?? 0) + 1,
        );
      }

      const sorted = [...aggMap.values()]
        .sort((a, b) => b.requests - a.requests || b.feesUsd - a.feesUsd)
        .slice(0, MAX_TOP_CONSUMERS);

      return {
        uniqueConsumers: new Set([...aggMap.values()].map((v) => v.consumer))
          .size,
        uniqueConsumersByChain,
        uniqueConsumersCapped: rows.length >= takeLimit,
        refreshedConsumers: true,
        topConsumers: sorted.map((d) => {
          const chain = chainById.get(d.chainId);
          return {
            chainId: d.chainId,
            chainName: chain?.name ?? `Chain ${d.chainId}`,
            nativeSymbol: chain?.nativeSymbol ?? "NATIVE",
            consumer: d.consumer,
            requests: d.requests,
            fulfilled: d.fulfilled,
            callbackFailed: d.callbackFailed,
            feesUsd: d.feesUsd,
            lastSeenAt: d.lastSeenAt,
            explorerBaseUrl: chain?.explorerBaseUrl ?? "",
          };
        }),
      };
    };

    const nextCacheIds: Partial<
      Record<EntropyWindow, Id<"pythEntropySummaryCache">>
    > = { ...cacheIds };
    let cacheIdsChanged = false;

    for (const window of requestedWindows) {
      let rawBuckets: Array<{
        timestamp: number;
        byChain: Record<string, EntropyRollupBucket>;
      }> = [];

      if (window === "24h") {
        const start = hourStart(now - 24 * HOUR_MS);
        const docs = await ctx.db
          .query("pythEntropyHourlyRollups")
          .withIndex("by_bucketStart", (q) => q.gte("bucketStart", start))
          .order("asc")
          .take(48);
        rawBuckets = docs.map((d) => ({
          timestamp: d.bucketStart,
          byChain: parseByChainJson(d.byChainJson),
        }));
      } else if (window === "7d") {
        // Read compact daily rollups (7-8 docs vs 168 hourly docs -> 21x fewer DB reads).
        const start = dayStart(now - 7 * DAY_MS);
        const docs = await ctx.db
          .query("pythEntropyDailyRollups")
          .withIndex("by_dayStart", (q) => q.gte("dayStart", start))
          .order("asc")
          .take(16);
        rawBuckets = docs.map((d) => ({
          timestamp: d.dayStart,
          byChain: parseByChainJson(d.byChainJson),
        }));
      } else if (window === "30d") {
        const start = dayStart(now - 30 * DAY_MS);
        const docs = await ctx.db
          .query("pythEntropyDailyRollups")
          .withIndex("by_dayStart", (q) => q.gte("dayStart", start))
          .order("asc")
          .take(64);
        rawBuckets = docs.map((d) => ({
          timestamp: d.dayStart,
          byChain: parseByChainJson(d.byChainJson),
        }));
      } else {
        // O(1) across years via monthly rollups; fall back to daily on fresh deployments (<3 months).
        const monthlyDocs = await ctx.db
          .query("pythEntropyMonthlyRollups")
          .withIndex("by_monthStart")
          .order("asc")
          .take(120);
        if (monthlyDocs.length < 3) {
          const dailyDocs = await ctx.db
            .query("pythEntropyDailyRollups")
            .withIndex("by_dayStart")
            .order("desc")
            .take(90);
          dailyDocs.reverse();
          rawBuckets = dailyDocs.map((d) => ({
            timestamp: d.dayStart,
            byChain: parseByChainJson(d.byChainJson),
          }));
        } else {
          rawBuckets = monthlyDocs.map((d) => ({
            timestamp: d.monthStart,
            byChain: parseByChainJson(d.byChainJson),
          }));
        }
      }

      const totalsBucket = emptyRollupBucket();
      const chainTotalsMap = new Map<string, EntropyRollupBucket>();
      const series: EntropySummaryResponse["series"] = [];

      for (const item of rawBuckets) {
        const pointBucket = emptyRollupBucket();
        const byChainMetrics: Record<string, EntropyChainMetrics> = {};
        for (const [ck, cBucket] of Object.entries(item.byChain)) {
          mergeRollupBucket(pointBucket, cBucket);
          mergeRollupBucket(totalsBucket, cBucket);
          const agg = chainTotalsMap.get(ck) ?? emptyRollupBucket();
          mergeRollupBucket(agg, cBucket);
          chainTotalsMap.set(ck, agg);
          byChainMetrics[ck] = bucketToMetrics(cBucket);
        }
        const pointMetrics = bucketToMetrics(pointBucket);
        series.push({
          timestamp: item.timestamp,
          requests: pointMetrics.requests,
          fulfilled: pointMetrics.fulfilled,
          callbackFailed: pointMetrics.callbackFailed,
          unfulfilled: pointMetrics.unfulfilled,
          totalFeesUsd: pointMetrics.totalFeesUsd,
          daoRevenueUsd: pointMetrics.daoRevenueUsd,
          providerFeesUsd: pointMetrics.providerFeesUsd,
          avgLatencySeconds: pointMetrics.avgLatencySeconds,
          avgCallbackGasUsed: pointMetrics.avgCallbackGasUsed,
          avgCallbackGasEfficiency: pointMetrics.avgCallbackGasEfficiency,
          byVersion: pointMetrics.byVersion,
          byChain: byChainMetrics,
        });
      }

      const windowStart =
        window === "24h"
          ? hourStart(now - 24 * HOUR_MS)
          : window === "7d"
            ? dayStart(now - 7 * DAY_MS)
            : window === "30d"
              ? dayStart(now - 30 * DAY_MS)
              : null;
      const windowInFlightByChain = new Map<string, number>();
      let windowInFlightTotal = 0;
      for (const row of pendingRows) {
        if (windowStart === null || row.requestTime >= windowStart) {
          if (!markedUnfulfilledIds.has(String(row._id))) {
            const ck = String(row.chainId);
            windowInFlightByChain.set(ck, (windowInFlightByChain.get(ck) ?? 0) + 1);
            windowInFlightTotal += 1;
          }
        }
      }

      const pendingTotal = [...pendingByChain.values()].reduce(
        (sum, n) => sum + n,
        0,
      );
      const totalMetrics = bucketToMetrics(totalsBucket);
      const resolvedCount =
        totalMetrics.fulfilled + totalMetrics.callbackFailed;
      const inFlightPending = windowInFlightTotal;
      const settledDenom = Math.max(
        resolvedCount,
        totalMetrics.requests - inFlightPending,
      );
      const settledFulfillmentRate =
        settledDenom > 0 ? resolvedCount / settledDenom : null;
      const {
        topConsumers,
        uniqueConsumers,
        uniqueConsumersByChain,
        uniqueConsumersCapped,
        refreshedConsumers,
      } = await loadTopConsumersForWindow(window, totalMetrics.requests);
      if (window === "7d" && refreshedConsumers) {
        refreshed7dConsumers = true;
      }

      const chainSummaries: EntropySummaryResponse["chains"] = chains.map(
        (c) => {
          const ck = String(c.chainId);
          const agg = chainTotalsMap.get(ck) ?? emptyRollupBucket();
          const metrics = bucketToMetrics(agg);
          const providers = parseProvidersJson(c.providersJson);
          const nativePriceRaw = nativePricesUsd[c.nativeSymbol]?.usd;
          const nativePriceUsd =
            typeof nativePriceRaw === "number" &&
            Number.isFinite(nativePriceRaw) &&
            nativePriceRaw > 0
              ? nativePriceRaw
              : null;

          const currentPythFeeNative = weiStringToNative(
            c.lastPythFeeWei,
            c.nativeDecimals,
          );
          const currentPythFeeUsd =
            currentPythFeeNative !== null && nativePriceUsd !== null
              ? currentPythFeeNative * nativePriceUsd
              : null;

          const defaultProvFeeWei =
            providers[c.defaultProvider.toLowerCase()]?.feeConfigWei;
          const currentProviderFeeNative = weiStringToNative(
            defaultProvFeeWei,
            c.nativeDecimals,
          );
          const currentProviderFeeUsd =
            currentProviderFeeNative !== null && nativePriceUsd !== null
              ? currentProviderFeeNative * nativePriceUsd
              : null;

          const currentTotalFeeNative =
            currentPythFeeNative !== null || currentProviderFeeNative !== null
              ? (currentPythFeeNative ?? 0) + (currentProviderFeeNative ?? 0)
              : null;
          const currentTotalFeeUsd =
            currentTotalFeeNative !== null && nativePriceUsd !== null
              ? currentTotalFeeNative * nativePriceUsd
              : null;

          const accruedPythFeesNative = weiStringToNative(
            c.lastAccruedPythFeesWei,
            c.nativeDecimals,
          );
          const accruedPythFeesUsd =
            accruedPythFeesNative !== null && nativePriceUsd !== null
              ? accruedPythFeesNative * nativePriceUsd
              : null;

          const providerValues = Object.values(providers);
          let accruedProviderFeesWei = 0n;
          let hasAnyProviderAccrued = false;
          for (const p of providerValues) {
            if (
              p?.lastAccruedFeesWei !== undefined &&
              p.lastAccruedFeesWei.trim() !== ""
            ) {
              try {
                accruedProviderFeesWei += BigInt(p.lastAccruedFeesWei.trim());
                hasAnyProviderAccrued = true;
              } catch {
                // ignore malformed provider accrued fee string
              }
            }
          }
          const accruedProviderFeesNative =
            providerValues.length > 0 && hasAnyProviderAccrued
              ? weiStringToNative(
                  accruedProviderFeesWei.toString(),
                  c.nativeDecimals,
                )
              : null;
          const accruedProviderFeesUsd =
            accruedProviderFeesNative !== null && nativePriceUsd !== null
              ? accruedProviderFeesNative * nativePriceUsd
              : null;

          const chainInFlight = windowInFlightByChain.get(ck) ?? 0;
          const chainResolved = metrics.fulfilled + metrics.callbackFailed;
          const chainSettledDenom = Math.max(
            chainResolved,
            metrics.requests - chainInFlight,
          );
          const chainSettledFulfillmentRate =
            chainSettledDenom > 0 ? chainResolved / chainSettledDenom : null;

          return {
            ...metrics,
            chainId: c.chainId,
            slug: c.slug,
            name: c.name,
            nativeSymbol: c.nativeSymbol,
            tier: c.tier,
            active: c.active,
            status: c.status,
            deprecated: c.deprecated,
            pending: pendingByChain.get(ck) ?? 0,
            uniqueConsumers: uniqueConsumersByChain.get(ck) ?? 0,
            settledFulfillmentRate: chainSettledFulfillmentRate,
            totalFeesNative: agg.totalFeesNative,
            daoRevenueNative: agg.daoRevenueNative,
            onChainSequenceNumber: c.onChainSequenceNumber,
            trackedSince: c.trackedSince ?? null,
            lastSyncedAt: c.lastSyncedAt ?? null,
            lastSyncedBlock: c.lastSyncedBlock ?? null,
            lastError: c.lastError ?? null,
            upgradeDetectedAt: c.upgradeDetectedAt ?? null,
            latestImplementation: c.latestImplementation ?? null,
            sequenceGapDetected: Boolean(c.sequenceGapDetected),
            revealDelayBlocks: c.revealDelayBlocks,
            lastRpcSource: c.lastRpcSource ?? null,
            currentPythFeeNative,
            currentPythFeeUsd,
            currentProviderFeeNative,
            currentProviderFeeUsd,
            currentTotalFeeNative,
            currentTotalFeeUsd,
            accruedPythFeesNative,
            accruedPythFeesUsd,
            accruedProviderFeesNative,
            accruedProviderFeesUsd,
            explorerBaseUrl: c.explorerBaseUrl,
            entropyExplorerChainName: c.entropyExplorerChainName,
          };
        },
      );

      let totalAccruedPythFeesUsdSum = 0;
      let hasAnyAccruedPythUsd = false;
      let totalAccruedProviderFeesUsdSum = 0;
      let hasAnyAccruedProviderUsd = false;
      for (const ch of chainSummaries) {
        if (ch.accruedPythFeesUsd !== null) {
          totalAccruedPythFeesUsdSum += ch.accruedPythFeesUsd;
          hasAnyAccruedPythUsd = true;
        }
        if (ch.accruedProviderFeesUsd !== null) {
          totalAccruedProviderFeesUsdSum += ch.accruedProviderFeesUsd;
          hasAnyAccruedProviderUsd = true;
        }
      }
      const totalAccruedPythFeesUsd = hasAnyAccruedPythUsd
        ? totalAccruedPythFeesUsdSum
        : null;
      const totalAccruedProviderFeesUsd = hasAnyAccruedProviderUsd
        ? totalAccruedProviderFeesUsdSum
        : null;

      const payload: EntropySummaryResponse = {
        window,
        computedAt: now,
        trackedSince,
        tapeMode,
        syncMeta: {
          syncEnabled: isEntropySyncEnabledEnv(),
          lastGlobalSyncAt: syncState.lastGlobalSyncAt ?? null,
          lastRegistryCheckAt: syncState.lastRegistryCheckAt ?? null,
          nativePricesUsd,
        },
        ...(daoContext ? { daoContext } : {}),
        totals: {
          ...totalMetrics,
          pending: pendingTotal,
          fulfillmentRate:
            totalMetrics.requests > 0
              ? resolvedCount / totalMetrics.requests
              : null,
          callbackSuccessRate:
            resolvedCount > 0 ? totalMetrics.fulfilled / resolvedCount : null,
          activeChains,
          uniqueConsumers,
          uniqueConsumersCapped,
          allTimeOnChainRequests,
          allTimeOnChainRequestsAllChains,
          totalAccruedPythFeesUsd,
          totalAccruedProviderFeesUsd,
          settledFulfillmentRate,
        },
        series,
        chains: chainSummaries,
        topConsumers,
      };

      const payloadJson = JSON.stringify(payload);
      const cachedId = nextCacheIds[window];
      if (cachedId) {
        try {
          // Zero-read direct patch by cached ID.
          await ctx.db.patch(cachedId, {
            computedAt: now,
            payloadJson,
          });
          continue;
        } catch {
          // Cached doc deleted or stale; fall back to indexed lookup below.
        }
      }

      const existingByKey = await ctx.db
        .query("pythEntropySummaryCache")
        .withIndex("by_key", (q) => q.eq("key", window))
        .unique();
      if (existingByKey) {
        await ctx.db.patch(existingByKey._id, {
          computedAt: now,
          payloadJson,
        });
        nextCacheIds[window] = existingByKey._id;
        cacheIdsChanged = true;
      } else {
        const id = await ctx.db.insert("pythEntropySummaryCache", {
          key: window,
          computedAt: now,
          payloadJson,
        });
        nextCacheIds[window] = id;
        cacheIdsChanged = true;
      }
    }

    const statePatch: Record<string, unknown> = {};
    if (cacheIdsChanged) {
      statePatch.summaryCacheIdsJson = JSON.stringify(nextCacheIds);
    }
    if (requestedWindows.includes("24h")) {
      statePatch.lastShortCacheRefreshAt = now;
    }
    const coversLongWindows =
      !args.windows ||
      args.windows.length === 0 ||
      (requestedWindows.includes("30d") && requestedWindows.includes("all"));
    if (
      shouldRefreshConsumers &&
      (requestedWindows.includes("24h") || coversLongWindows)
    ) {
      statePatch.lastConsumerRefreshAt = now;
    }
    if (
      requestedWindows.includes("7d") &&
      (shouldRefreshConsumers || refreshed7dConsumers)
    ) {
      statePatch.last7dCacheRefreshAt = now;
    }
    if (requestedWindows.includes("30d") || requestedWindows.includes("all")) {
      statePatch.lastLongCacheRefreshAt = now;
    }
    if (Object.keys(statePatch).length > 0) {
      await ctx.db.patch(syncState._id, statePatch);
    }

    return {
      rebuilt: requestedWindows,
      computedAt: now,
    };
  },
});
