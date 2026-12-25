import { v } from "convex/values";
import { internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  buildChainRpcEndpoints,
  decodeEntropyLog,
  decodeProviderInfoV2Result,
  decodeUint128Result,
  encodeGetAccruedPythFeesCall,
  encodeGetFeeV2WithProviderCall,
  encodeGetProviderInfoV2Call,
  encodeGetPythFeeCall,
  ethCall,
  fetchEntropyPrices,
  fetchLogsAdaptive,
  getBlockHeader,
  getEntropyTopic0List,
  getLatestBlockNumber,
  getUniqueEntropyPriceFeeds,
  redactRpcSecrets,
  type EntropyPriceMap,
  type EntropyProviderInfo,
  type EntropyPythFeeSetEvent,
  type EntropyRequestedEvent,
  type EntropyRevealedEvent,
  type EntropyUpgradedEvent,
  type EntropyWithdrawalEvent,
  type PriceFeedSpec,
} from "../lib/entropy";
import {
  LEAN_FULFILLED_CAP_PER_TICK,
  entropyProtocolVersionRank,
  getEntropyTapeMode,
  isEntropySyncEnabledEnv,
  makeEntropyDedupKey,
  parseNativePricesJson,
  parseProvidersJson,
  type EntropyProviderState,
  type EntropyWindow,
} from "./pythEntropy";

const SYNC_LOCK_TTL_MS = 480_000;
export const MAX_MUTATION_BATCH = 150;
const CHAIN_CONCURRENCY = 3;
const MAX_CONTINUATION_DEPTH = 3;
const ARCHIVE_FREE_LAG_THRESHOLD = 100;
const FEE_CONFIG_REFRESH_MS = 24 * 60 * 60_000;
const IDLE_PROVIDER_CHECK_MS = 6 * 60 * 60_000;
const PRICE_CACHE_FRESH_MS = 25 * 60_000;
const CONSUMER_REFRESH_INTERVAL_MS = 115 * 60_000;
const SEVEN_DAY_REFRESH_INTERVAL_MS = 355 * 60_000;
const LONG_REFRESH_INTERVAL_MS = 23 * 60 * 60_000;

export function planCaughtUpEthCalls(params: {
  hasRequests: boolean;
  hasWithdrawals: boolean;
  hasPythFeeSet: boolean;
  hasProviderFeeConfig: boolean;
  hasLastPythFee: boolean;
  hasLastAccruedPyth: boolean;
  hasProviderFeeConfigCache: boolean;
  needsReconcile?: boolean;
  needsDaoReconcile?: boolean;
  lastFeeConfigSyncAt?: number;
  lastProviderCheckAt?: number;
  now: number;
}): {
  readPythFee: boolean;
  readAccruedPyth: boolean;
  readProviderInfo: boolean;
  readFeeV2: boolean;
} {
  const feeConfigStale =
    params.lastFeeConfigSyncAt === undefined ||
    params.now - params.lastFeeConfigSyncAt >= FEE_CONFIG_REFRESH_MS;
  const providerCheckStale =
    params.lastProviderCheckAt === undefined ||
    params.now - params.lastProviderCheckAt >= IDLE_PROVIDER_CHECK_MS;

  return {
    readPythFee: !params.hasLastPythFee || params.hasPythFeeSet || feeConfigStale,
    readAccruedPyth:
      params.hasRequests ||
      params.hasWithdrawals ||
      Boolean(params.needsDaoReconcile) ||
      !params.hasLastAccruedPyth,
    readProviderInfo:
      params.hasRequests ||
      params.hasWithdrawals ||
      Boolean(params.needsReconcile) ||
      providerCheckStale,
    readFeeV2:
      params.hasProviderFeeConfig ||
      !params.hasProviderFeeConfigCache ||
      feeConfigStale,
  };
}

function tryDecodeUint128Result(hex: string | null): string | null {
  if (!hex || hex === "0x") return null;
  try {
    return decodeUint128Result(hex);
  } catch {
    return null;
  }
}

export function isEntropySyncEnabled(force?: boolean): boolean {
  return isEntropySyncEnabledEnv() || Boolean(force);
}

/**
 * Only evaluate the sequence-number gap canary on contiguous non-catch-up ticks.
 * After a >100-block deep catch-up tick (which skips readProviderInfo and either
 * accumulates pendingReconcileFeeWei or schedules a continuation), `prevSeq` is
 * older than the current tick's decoded window and would trigger false positives.
 */
export function shouldCheckSequenceGap(params: {
  isCaughtUp: boolean;
  prevPendingReconcileWei: bigint;
  continuationDepth: number;
  partialChunkRecovery?: boolean;
}): boolean {
  return (
    params.isCaughtUp &&
    params.prevPendingReconcileWei === 0n &&
    params.continuationDepth === 0 &&
    !params.partialChunkRecovery
  );
}

function tierIntervalMs(tier: 1 | 2 | 3): number {
  if (tier === 1) return 28 * 60_000;
  if (tier === 2) return 58 * 60_000;
  return 117 * 60_000;
}

function weiToNative(wei: bigint, decimals = 18): number {
  if (wei === 0n) return 0;
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const fracStr = frac.toString().padStart(decimals, "0").slice(0, 12);
  const num = Number(`${whole.toString()}.${fracStr}`);
  return negative ? -num : num;
}

function safeBigInt(raw: string | undefined): bigint {
  if (!raw) return 0n;
  try {
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

export function parseWeiMap(json: string | undefined): Map<string, bigint> {
  const map = new Map<string, bigint>();
  if (!json) return map;
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return map;
    }
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>,
    )) {
      if (typeof value === "string") {
        const bi = safeBigInt(value);
        if (bi > 0n) map.set(key.toLowerCase(), bi);
      }
    }
  } catch {
    return map;
  }
  return map;
}

export function serializeWeiMap(map: Map<string, bigint>): string {
  const obj: Record<string, string> = {};
  for (const [key, value] of map.entries()) {
    if (value > 0n) obj[key.toLowerCase()] = value.toString();
  }
  return JSON.stringify(obj);
}

function distributeWeiShares(
  requestBatch: Array<{ dedupKey?: string }>,
  targetWei: bigint,
  committedProviderFeeWei: Map<string, bigint>,
): void {
  if (requestBatch.length === 0) return;
  const clampedTarget = targetWei > 0n ? targetWei : 0n;
  if (clampedTarget === 0n) {
    for (const req of requestBatch) {
      if (req.dedupKey) committedProviderFeeWei.set(req.dedupKey, 0n);
    }
    return;
  }
  const weights = requestBatch.map((req) =>
    req.dedupKey ? (committedProviderFeeWei.get(req.dedupKey) ?? 0n) : 0n,
  );
  const totalWeight = weights.reduce((sum, w) => sum + w, 0n);
  let remaining = clampedTarget;
  for (let i = 0; i < requestBatch.length; i++) {
    const req = requestBatch[i];
    let shareWei: bigint;
    if (i === requestBatch.length - 1) {
      shareWei = remaining;
    } else if (totalWeight > 0n) {
      shareWei = (clampedTarget * weights[i]) / totalWeight;
    } else {
      shareWei = clampedTarget / BigInt(requestBatch.length);
    }
    remaining -= shareWei;
    if (req.dedupKey) committedProviderFeeWei.set(req.dedupKey, shareWei);
  }
}

/**
 * Deduplicates dual-emitted Entropy Requested logs (e.g. V1 RequestedWithCallback
 * + V2 Requested in the same tx) by (chainId, provider, sequenceNumber).
 * Prefers higher protocolVersion rank (V3 > V2 > V1), then non-null gasLimit,
 * then higher logIndex.
 */
export function dedupeEntropyRequestedEvents(
  chainId: number,
  events: EntropyRequestedEvent[],
  primaryContractAddress?: string,
): EntropyRequestedEvent[] {
  const byKey = new Map<string, EntropyRequestedEvent>();
  for (const ev of events) {
    const key = makeEntropyDedupKey(
      chainId,
      ev.provider,
      ev.sequenceNumber,
      ev.contractAddress,
      primaryContractAddress,
    );
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, ev);
      continue;
    }
    const evRank = entropyProtocolVersionRank(ev.protocolVersion);
    const prevRank = entropyProtocolVersionRank(prev.protocolVersion);
    if (evRank !== prevRank) {
      if (evRank > prevRank) byKey.set(key, ev);
      continue;
    }
    const evHasGas = ev.gasLimit !== null;
    const prevHasGas = prev.gasLimit !== null;
    if (evHasGas !== prevHasGas) {
      if (evHasGas) byKey.set(key, ev);
      continue;
    }
    if (ev.logIndex > prev.logIndex) {
      byKey.set(key, ev);
    }
  }
  return [...byKey.values()];
}

/**
 * Deduplicates dual-emitted Entropy Revealed logs (e.g. V1 RevealedWithCallback
 * + V2 Revealed in the same tx) by (chainId, provider, sequenceNumber).
 * Prefers higher protocolVersion rank (V3 > V2 > V1), then non-null
 * callbackGasUsed, then callbackFailed === true, then higher logIndex.
 */
export function dedupeEntropyRevealedEvents(
  chainId: number,
  events: EntropyRevealedEvent[],
  primaryContractAddress?: string,
): EntropyRevealedEvent[] {
  const byKey = new Map<string, EntropyRevealedEvent>();
  for (const ev of events) {
    const key = makeEntropyDedupKey(
      chainId,
      ev.provider,
      ev.sequenceNumber,
      ev.contractAddress,
      primaryContractAddress,
    );
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, ev);
      continue;
    }
    const evRank = entropyProtocolVersionRank(ev.protocolVersion);
    const prevRank = entropyProtocolVersionRank(prev.protocolVersion);
    if (evRank !== prevRank) {
      if (evRank > prevRank) byKey.set(key, ev);
      continue;
    }
    const evHasGas = ev.callbackGasUsed !== null;
    const prevHasGas = prev.callbackGasUsed !== null;
    if (evHasGas !== prevHasGas) {
      if (evHasGas) byKey.set(key, ev);
      continue;
    }
    if (ev.callbackFailed !== prev.callbackFailed) {
      if (ev.callbackFailed) byKey.set(key, ev);
      continue;
    }
    if (ev.logIndex > prev.logIndex) {
      byKey.set(key, ev);
    }
  }
  return [...byKey.values()];
}

/**
 * `getFeeV2(provider, gasLimit)` returns total fee (`pythFeeWei + providerFeeWei`).
 * Strip `pythFeeWei` before storing `feeConfigWei` so DAO fee is never double-counted.
 */
/**
 * Classifies the RPC endpoint actually used for a chain sync tick.
 */
function classifyRpcSource(endpoint: string): "drpc" | "public" {
  return endpoint.includes("lb.drpc.org") ? "drpc" : "public";
}

/**
 * Scales per-request provider fees in place so request tape and consumer totals
 * match the exact on-chain accrued provider fee delta (zero dust, zero drift).
 */
export function scaleRequestBatchProviderFees(
  requestBatch: Array<{
    dedupKey?: string;
    feeNative: number;
    feeUsd: number;
    daoFeeNative: number;
    daoFeeUsd: number;
    providerFeeUsd: number;
  }>,
  exactTotalProviderDeltaWei: bigint,
  nativeDecimals: number,
  nativeUsd: number,
  committedProviderFeeWei?: Map<string, bigint>,
): void {
  if (requestBatch.length === 0) return;
  if (committedProviderFeeWei) {
    distributeWeiShares(
      requestBatch,
      exactTotalProviderDeltaWei,
      committedProviderFeeWei,
    );
  }
  const exactProviderNative =
    exactTotalProviderDeltaWei > 0n
      ? weiToNative(exactTotalProviderDeltaWei, nativeDecimals)
      : 0;
  const exactProviderUsd = exactProviderNative * nativeUsd;
  const totalEstProviderUsd = requestBatch.reduce(
    (sum, r) => sum + r.providerFeeUsd,
    0,
  );

  for (const req of requestBatch) {
    const share =
      totalEstProviderUsd > 0
        ? req.providerFeeUsd / totalEstProviderUsd
        : 1 / requestBatch.length;
    const reqProviderNative =
      exactProviderNative === 0 ? 0 : exactProviderNative * share;
    const reqProviderUsd =
      exactProviderUsd === 0 ? 0 : exactProviderUsd * share;
    req.providerFeeUsd = reqProviderUsd;
    req.feeNative = req.daoFeeNative + reqProviderNative;
    req.feeUsd = req.daoFeeUsd + reqProviderUsd;
  }
}

export function extractProviderFeeWei(
  totalFeeV2Wei: bigint,
  pythFeeWei: bigint,
  fallbackFeeInWei: string,
): string {
  return (
    totalFeeV2Wei >= pythFeeWei
      ? totalFeeV2Wei - pythFeeWei
      : safeBigInt(fallbackFeeInWei)
  ).toString();
}

/**
 * True provider fee earned between two snapshots when withdrawals can happen mid-tick:
 * `earned = currAccrued - prevAccrued + withdrawn`, clamped at `>= 0n`.
 */
export function computeProviderEarnedDeltaWei(
  prevAccruedWei: bigint,
  currAccruedWei: bigint,
  withdrawnWei: bigint,
): bigint {
  const raw = currAccruedWei - prevAccruedWei + withdrawnWei;
  return raw > 0n ? raw : 0n;
}

export interface RollupAdjustmentInput {
  bucketTime: number;
  totalFeesNativeDelta?: number;
  totalFeesUsdDelta?: number;
  daoRevenueNativeDelta?: number;
  daoRevenueUsdDelta?: number;
  providerFeesUsdDelta?: number;
}

export interface PlannedSyncChunk<TReq, TOrphan> {
  requests: TReq[];
  orphanReveals: TOrphan[];
  chunkMaxBlock?: number;
  chunkMaxBlockTs?: number;
  isFinal: boolean;
}

/**
 * Sorts requests ascending by `requestBlock` and splits them strictly at block
 * boundaries so all requests in a block stay in the same chunk (if one block
 * exceeds `maxBatchSize`, that entire block stays in one chunk). Any leading
 * `orphanReveals` beyond what fits in the final chunk are emitted first in
 * orphan-only chunks without advancing the block cursor.
 */
export function planSyncMutationChunks<
  TReq extends { requestBlock: number; requestTime: number },
  TOrphan,
>(
  requests: TReq[],
  orphanReveals: TOrphan[],
  maxBatchSize = MAX_MUTATION_BATCH,
): Array<PlannedSyncChunk<TReq, TOrphan>> {
  const sortedRequests = [...requests].sort(
    (a, b) => a.requestBlock - b.requestBlock || a.requestTime - b.requestTime,
  );

  // Group requests by block so a single block is never split across chunks.
  const blockGroups: Array<{ block: number; maxTimeMs: number; items: TReq[] }> =
    [];
  for (const req of sortedRequests) {
    const lastGroup = blockGroups[blockGroups.length - 1];
    if (lastGroup && lastGroup.block === req.requestBlock) {
      lastGroup.items.push(req);
      if (req.requestTime > lastGroup.maxTimeMs) {
        lastGroup.maxTimeMs = req.requestTime;
      }
    } else {
      blockGroups.push({
        block: req.requestBlock,
        maxTimeMs: req.requestTime,
        items: [req],
      });
    }
  }

  // Pack contiguous block groups into chunks up to maxBatchSize.
  const reqChunks: Array<{
    items: TReq[];
    maxBlock?: number;
    maxTimeMs?: number;
  }> = [];
  for (const group of blockGroups) {
    const lastChunk = reqChunks[reqChunks.length - 1];
    if (
      lastChunk &&
      lastChunk.items.length > 0 &&
      lastChunk.items.length + group.items.length <= maxBatchSize
    ) {
      lastChunk.items.push(...group.items);
      lastChunk.maxBlock = group.block;
      lastChunk.maxTimeMs = Math.max(
        lastChunk.maxTimeMs ?? group.maxTimeMs,
        group.maxTimeMs,
      );
    } else {
      reqChunks.push({
        items: [...group.items],
        maxBlock: group.block,
        maxTimeMs: group.maxTimeMs,
      });
    }
  }
  if (reqChunks.length === 0) {
    reqChunks.push({ items: [] });
  }

  const finalReqChunk = reqChunks[reqChunks.length - 1];
  const roomInFinal =
    reqChunks.length === 1
      ? Math.max(0, maxBatchSize - finalReqChunk.items.length)
      : 0;
  const chunks: Array<PlannedSyncChunk<TReq, TOrphan>> = [];

  // Emit leading orphan-only chunks first (no cursor advancement).
  let orphanIdx = 0;
  while (orphanReveals.length - orphanIdx > roomInFinal) {
    const slice = orphanReveals.slice(orphanIdx, orphanIdx + maxBatchSize);
    orphanIdx += slice.length;
    chunks.push({
      requests: [],
      orphanReveals: slice,
      isFinal: false,
    });
  }
  const finalOrphans = orphanReveals.slice(orphanIdx);

  // Emit intermediate request chunks (block-boundary cursors, maxFulfilledTape: 0).
  for (let i = 0; i < reqChunks.length - 1; i++) {
    const rc = reqChunks[i];
    chunks.push({
      requests: rc.items,
      orphanReveals: [],
      chunkMaxBlock: rc.maxBlock,
      chunkMaxBlockTs:
        rc.maxTimeMs !== undefined ? Math.floor(rc.maxTimeMs / 1000) : undefined,
      isFinal: false,
    });
  }

  chunks.push({
    requests: finalReqChunk.items,
    orphanReveals: finalOrphans,
    isFinal: true,
  });
  return chunks;
}

/**
 * Splits request and orphan reveal arrays into slices of at most `maxBatchSize`
 * total rows so each `applyChainSyncBatch` mutation stays well below Convex's
 * 1,000-query / 4,096-write transaction caps.
 */
export function chunkSyncBatch<TReq, TOrphan>(
  requests: TReq[],
  orphanReveals: TOrphan[],
  maxBatchSize = MAX_MUTATION_BATCH,
): Array<{ requests: TReq[]; orphanReveals: TOrphan[] }> {
  const chunks: Array<{ requests: TReq[]; orphanReveals: TOrphan[] }> = [];
  let reqIdx = 0;
  let orphanIdx = 0;
  while (reqIdx < requests.length || orphanIdx < orphanReveals.length) {
    const reqSlice = requests.slice(reqIdx, reqIdx + maxBatchSize);
    reqIdx += reqSlice.length;
    const remaining = maxBatchSize - reqSlice.length;
    const orphanSlice =
      remaining > 0
        ? orphanReveals.slice(orphanIdx, orphanIdx + remaining)
        : [];
    orphanIdx += orphanSlice.length;
    chunks.push({ requests: reqSlice, orphanReveals: orphanSlice });
  }
  if (chunks.length === 0) {
    chunks.push({ requests: [], orphanReveals: [] });
  }
  return chunks;
}

/**
 * Absorbs a negative catch-up provider-fee correction onto `requestBatch` first
 * (down to 0) before spilling any remaining negative delta into `rollupAdjustments`.
 */
export function absorbNegativeReconcileDelta(
  requestBatch: Array<{
    dedupKey?: string;
    feeNative: number;
    feeUsd: number;
    daoFeeNative: number;
    daoFeeUsd: number;
    providerFeeUsd: number;
  }>,
  reconcileDeltaWei: bigint,
  windowEstimatedProviderFeeWei: bigint,
  nativeDecimals: number,
  nativeUsd: number,
  committedProviderFeeWei?: Map<string, bigint>,
): bigint {
  if (reconcileDeltaWei >= 0n || requestBatch.length === 0) {
    return reconcileDeltaWei;
  }
  const absDeltaWei = -reconcileDeltaWei;
  const absorbableWei =
    windowEstimatedProviderFeeWei > 0n ? windowEstimatedProviderFeeWei : 0n;
  const absorbWei =
    absDeltaWei <= absorbableWei ? absDeltaWei : absorbableWei;
  if (absorbWei <= 0n) return reconcileDeltaWei;
  scaleRequestBatchProviderFees(
    requestBatch,
    absorbableWei - absorbWei,
    nativeDecimals,
    nativeUsd,
    committedProviderFeeWei,
  );
  return reconcileDeltaWei + absorbWei;
}

/**
 * Reconciles provider fees per provider so multi-provider ticks never bleed
 * one provider's accrued delta into another provider's requests.
 * If a reconciled provider has `deltaWei > 0n` and 0 requests in `requestBatch`,
 * emits a `rollupAdjustments` entry so the delta is never silently dropped.
 */
export function reconcileRequestBatchByProvider(
  requestBatch: Array<{
    dedupKey?: string;
    provider: string;
    feeNative: number;
    feeUsd: number;
    daoFeeNative: number;
    daoFeeUsd: number;
    providerFeeUsd: number;
  }>,
  reconciledDeltaByProvider: Map<string, bigint>,
  nativeDecimals: number,
  nativeUsd: number,
  bucketTime?: number,
  committedProviderFeeWei?: Map<string, bigint>,
): RollupAdjustmentInput[] {
  const adjustments: RollupAdjustmentInput[] = [];
  for (const [provKey, deltaWei] of reconciledDeltaByProvider.entries()) {
    const provRequests = requestBatch.filter((r) => r.provider === provKey);
    if (provRequests.length === 0) {
      if (deltaWei > 0n && bucketTime !== undefined) {
        const deltaNative = weiToNative(deltaWei, nativeDecimals);
        const deltaUsd = deltaNative * nativeUsd;
        adjustments.push({
          bucketTime,
          totalFeesNativeDelta: deltaNative,
          totalFeesUsdDelta: deltaUsd,
          providerFeesUsdDelta: deltaUsd,
        });
      }
      continue;
    }
    scaleRequestBatchProviderFees(
      provRequests,
      deltaWei,
      nativeDecimals,
      nativeUsd,
      committedProviderFeeWei,
    );
  }
  return adjustments;
}

/**
 * Sums `lastSequenceNumber` across all tracked providers; returns `null` when
 * the combined sequence is 0 so callers preserve the previous baseline.
 */
export function sumProviderSequenceNumbers(
  providers: Record<string, EntropyProviderState>,
): number | null {
  let summedSeq = 0n;
  for (const p of Object.values(providers)) {
    summedSeq += safeBigInt(p.lastSequenceNumber || "0");
  }
  return summedSeq > 0n ? Number(summedSeq) : null;
}

/**
 * Computes exact DAO fee delta to emit on quiet caught-up ticks when on-chain
 * `accruedPythFees` moved (including across `FeeWithdrawn` events).
 */
export function computeQuietDaoReconcileDeltaWei(params: {
  prevAccruedPythWei: string | undefined;
  currAccruedPythWei: string | undefined;
  daoWithdrawalsWei: bigint;
  prevPendingReconcileWei: bigint;
  requestBatchLength: number;
}): bigint {
  if (!params.prevAccruedPythWei || !params.currAccruedPythWei) return 0n;
  const exactDaoDeltaWei = computeProviderEarnedDeltaWei(
    safeBigInt(params.prevAccruedPythWei),
    safeBigInt(params.currAccruedPythWei),
    params.daoWithdrawalsWei,
  );
  if (
    params.prevPendingReconcileWei === 0n &&
    params.requestBatchLength === 0 &&
    exactDaoDeltaWei > 0n
  ) {
    return exactDaoDeltaWei;
  }
  return 0n;
}

/**
 * Collects unique non-empty price feed specs from active Convex `pythEntropyChains`
 * docs so dynamically added chains with new native tokens (e.g. AVAX/POL) price live.
 * Falls back to `getUniqueEntropyPriceFeeds()` only when no active chain has feeds.
 */
export function buildPriceFeedsFromChains(
  chains: Array<{
    nativeSymbol: string;
    hermesPriceId: string;
    llamaCoinId: string;
    active?: boolean;
  }>,
): PriceFeedSpec[] {
  const seen = new Set<string>();
  const feeds: PriceFeedSpec[] = [];
  for (const chain of chains) {
    if (chain.active === false) continue;
    const nativeSymbol = chain.nativeSymbol.trim();
    const hermesPriceId = chain.hermesPriceId.trim();
    const llamaCoinId = chain.llamaCoinId.trim();
    if (!nativeSymbol || !hermesPriceId || !llamaCoinId) continue;
    const dedupKey = nativeSymbol.toUpperCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    feeds.push({ nativeSymbol, hermesPriceId, llamaCoinId });
  }
  return feeds.length > 0 ? feeds : getUniqueEntropyPriceFeeds();
}

async function ethCallWithLatestFallback(
  endpoints: string[],
  to: string,
  data: string,
  blockTag: number | "latest",
  onLatestFallback?: () => void,
): Promise<string> {
  if (blockTag === "latest") {
    return await ethCall(endpoints, to, data, "latest");
  }
  try {
    return await ethCall(endpoints, to, data, blockTag);
  } catch {
    onLatestFallback?.();
    return await ethCall(endpoints, to, data, "latest");
  }
}

async function readProviderInfo(
  endpoints: string[],
  contractAddress: string,
  provider: string,
  blockTag: number | "latest",
  onLatestFallback?: () => void,
): Promise<{
  info: EntropyProviderInfo | null;
  usedLatestFallback: boolean;
}> {
  let usedLatestFallback = false;
  try {
    const raw = await ethCallWithLatestFallback(
      endpoints,
      contractAddress,
      encodeGetProviderInfoV2Call(provider),
      blockTag,
      () => {
        usedLatestFallback = true;
        onLatestFallback?.();
      },
    );
    return { info: decodeProviderInfoV2Result(raw), usedLatestFallback };
  } catch {
    return { info: null, usedLatestFallback };
  }
}

async function readFeeV2(
  endpoints: string[],
  contractAddress: string,
  provider: string,
  gasLimit: number,
  blockTag: number | "latest",
): Promise<bigint | null> {
  try {
    const raw = await ethCallWithLatestFallback(
      endpoints,
      contractAddress,
      encodeGetFeeV2WithProviderCall(provider, gasLimit),
      blockTag,
    );
    return BigInt(decodeUint128Result(raw));
  } catch {
    return null;
  }
}

export function resolveEventTimestamps(
  events: Array<{ blockNumber: number; blockTimestampSec?: number }>,
  fallbackStartBlock: number,
  fallbackStartSec: number,
  fallbackEndBlock: number,
  fallbackEndSec: number,
): Map<number, number> {
  const result = new Map<number, number>();
  if (events.length === 0) return result;

  const blockSpan = Math.max(1, fallbackEndBlock - fallbackStartBlock);
  const timeSpan = Math.max(0, fallbackEndSec - fallbackStartSec);

  for (const ev of events) {
    if (result.has(ev.blockNumber)) continue;
    if (
      ev.blockTimestampSec !== undefined &&
      Number.isFinite(ev.blockTimestampSec) &&
      ev.blockTimestampSec > 0
    ) {
      result.set(ev.blockNumber, ev.blockTimestampSec * 1000);
      continue;
    }
    const ratio = Math.min(
      1,
      Math.max(0, (ev.blockNumber - fallbackStartBlock) / blockSpan),
    );
    result.set(
      ev.blockNumber,
      Math.round((fallbackStartSec + ratio * timeSpan) * 1000),
    );
  }
  return result;
}

interface SyncChainDoc {
  chainId: number;
  slug: string;
  name: string;
  nativeSymbol: string;
  nativeDecimals: number;
  hermesPriceId: string;
  llamaCoinId: string;
  tier: 1 | 2 | 3;
  active: boolean;
  status: "active" | "paused" | "discovered" | "deprecated_upstream" | "error";
  deprecated: boolean;
  contractAddresses: string[];
  defaultProvider: string;
  drpcSlug: string;
  publicRpcUrls: string[];
  finalityLagBlocks: number;
  defaultChunkSize: number;
  minChunkSize: number;
  maxChunksPerTick: number;
  providersJson: string;
  lastPythFeeWei?: string;
  lastAccruedPythFeesWei?: string;
  lastSyncedBlock?: number;
  lastSyncedBlockHash?: string;
  lastSyncedBlockTimestamp?: number;
  trackedSince?: number;
  lastSyncedAt?: number;
  nextSyncAt?: number;
  onChainSequenceNumber: number;
  sequenceGapDetected?: boolean;
  pendingReconcileFeeWei?: string;
  pendingReconcileProviderWithdrawalsJson?: string;
  pendingReconcileDaoWithdrawalsWei?: string;
  partialChunkRecovery?: boolean;
  lastFeeConfigSyncAt?: number;
  lastProviderCheckAt?: number;
}

function activePythFeeAt(
  sortedChanges: EntropyPythFeeSetEvent[],
  fallbackWei: bigint,
  blockNumber: number,
  logIndex: number,
): bigint {
  let active = fallbackWei;
  if (sortedChanges.length > 0) {
    const first = sortedChanges[0];
    if (
      blockNumber < first.blockNumber ||
      (blockNumber === first.blockNumber && logIndex < first.logIndex)
    ) {
      return safeBigInt(first.oldPythFeeWei);
    }
    for (const ev of sortedChanges) {
      if (
        ev.blockNumber < blockNumber ||
        (ev.blockNumber === blockNumber && ev.logIndex <= logIndex)
      ) {
        active = safeBigInt(ev.newPythFeeWei);
      } else {
        break;
      }
    }
  }
  return active;
}

export interface SyncOneChainResult {
  ok: boolean;
  newRequests: number;
  stateChanged: boolean;
  rpcSource?: "drpc" | "public";
  error?: string;
  needsContinuation?: {
    chainId: number;
    continuationDepth: number;
    force?: boolean;
  };
}

async function syncOneChain(
  ctx: ActionCtx,
  chain: SyncChainDoc,
  prices: EntropyPriceMap,
  now: number,
  continuationDepth: number,
  force?: boolean,
  deferContinuationSchedule?: boolean,
): Promise<SyncOneChainResult> {
  const drpcApiKey = process.env.DRPC_API_KEY;
  const endpoints = buildChainRpcEndpoints(chain, drpcApiKey);
  const primaryContract = chain.contractAddresses[0];
  if (!primaryContract || endpoints.length === 0) {
    return {
      ok: false,
      newRequests: 0,
      stateChanged: false,
      error: "No contract or RPC endpoints",
    };
  }
  const primaryContractLower = primaryContract.toLowerCase();

  const nextSyncAt = now + tierIntervalMs(chain.tier);
  const nativeUsd = prices[chain.nativeSymbol]?.usd ?? 0;

  try {
    const latestBlock = await getLatestBlockNumber(endpoints);
    const safeHead = Math.max(0, latestBlock - chain.finalityLagBlocks);

    // First tick: anchor at safeHead and snapshot live on-chain baseline (0 backfill).
    if (chain.lastSyncedBlock === undefined) {
      const header = await getBlockHeader(endpoints, safeHead);
      if (!header) {
        throw new Error(`Could not fetch safeHead header ${safeHead}`);
      }
      let accruedUsedLatestFallback = false;
      const [accruedRaw, pythFeeRaw, providerInfoRes] = await Promise.all([
        ethCallWithLatestFallback(
          endpoints,
          primaryContract,
          encodeGetAccruedPythFeesCall(),
          safeHead,
          () => {
            accruedUsedLatestFallback = true;
          },
        ).catch(() => null),
        ethCallWithLatestFallback(
          endpoints,
          primaryContract,
          encodeGetPythFeeCall(),
          safeHead,
        ).catch(() => null),
        readProviderInfo(
          endpoints,
          primaryContract,
          chain.defaultProvider,
          safeHead,
        ),
      ]);
      const providerInfo = providerInfoRes.usedLatestFallback
        ? null
        : providerInfoRes.info;
      const feeConfig = providerInfo
        ? await readFeeV2(
            endpoints,
            primaryContract,
            chain.defaultProvider,
            providerInfo.defaultGasLimit || 100_000,
            safeHead,
          )
        : null;

      const providers = parseProvidersJson(chain.providersJson);
      const defaultProvKey = chain.defaultProvider.toLowerCase();
      const baselinePythFeeWei = tryDecodeUint128Result(pythFeeRaw) ?? undefined;
      const baselineAccruedPythFeeWei =
        accruedRaw && !accruedUsedLatestFallback
          ? (tryDecodeUint128Result(accruedRaw) ?? undefined)
          : undefined;
      if (providerInfo) {
        providers[defaultProvKey] = {
          lastAccruedFeesWei: providerInfo.accruedFeesInWei,
          lastSequenceNumber: providerInfo.sequenceNumber,
          feeConfigWei:
            feeConfig !== null
              ? extractProviderFeeWei(
                  feeConfig,
                  safeBigInt(baselinePythFeeWei ?? chain.lastPythFeeWei),
                  providerInfo.feeInWei,
                )
              : providerInfo.feeInWei,
        };
      }

      await ctx.runMutation(internal.pythEntropy.applyChainSyncBatch, {
        chainId: chain.chainId,
        syncedAt: now,
        nextSyncAt,
        tapeMode: getEntropyTapeMode(),
        cursor: {
          lastSyncedBlock: header.number,
          lastSyncedBlockHash: header.hash,
          lastSyncedBlockTimestamp: header.timestamp,
          trackedSince: now,
        },
        onChainState: {
          onChainSequenceNumber: providerInfo
            ? Number(providerInfo.sequenceNumber)
            : chain.onChainSequenceNumber,
          lastPythFeeWei: baselinePythFeeWei,
          lastAccruedPythFeesWei: baselineAccruedPythFeeWei,
          providersJson: JSON.stringify(providers),
          pendingReconcileFeeWei: "0",
          pendingReconcileProviderWithdrawalsJson: "{}",
          pendingReconcileDaoWithdrawalsWei: "0",
          partialChunkRecovery: false,
          lastFeeConfigSyncAt: now,
          lastProviderCheckAt: now,
          lastError: null,
          status: chain.deprecated ? "deprecated_upstream" : "active",
        },
        requests: [],
        orphanReveals: [],
      });
      return { ok: true, newRequests: 0, stateChanged: true };
    }

    if (safeHead <= chain.lastSyncedBlock) {
      await ctx.runMutation(internal.pythEntropy.applyChainSyncBatch, {
        chainId: chain.chainId,
        syncedAt: now,
        nextSyncAt,
        tapeMode: getEntropyTapeMode(),
        requests: [],
        orphanReveals: [],
      });
      return { ok: true, newRequests: 0, stateChanged: false };
    }

    // Reorg continuity check on lastSyncedBlock hash.
    if (chain.lastSyncedBlockHash) {
      const prevHeader = await getBlockHeader(endpoints, chain.lastSyncedBlock);
      if (
        prevHeader &&
        prevHeader.hash.toLowerCase() !==
          chain.lastSyncedBlockHash.toLowerCase()
      ) {
        const reorgHeader = await getBlockHeader(endpoints, safeHead);
        if (reorgHeader) {
          await ctx.runMutation(internal.pythEntropy.applyChainSyncBatch, {
            chainId: chain.chainId,
            syncedAt: now,
            nextSyncAt,
            tapeMode: getEntropyTapeMode(),
            allowReorgReset: true,
            cursor: {
              lastSyncedBlock: reorgHeader.number,
              lastSyncedBlockHash: reorgHeader.hash,
              lastSyncedBlockTimestamp: reorgHeader.timestamp,
            },
            onChainState: {
              pendingReconcileFeeWei: "0",
              pendingReconcileProviderWithdrawalsJson: "{}",
              pendingReconcileDaoWithdrawalsWei: "0",
              partialChunkRecovery: false,
              // Clear provider baselines and DAO accrual so the next caught-up tick re-anchors cleanly without false sequence gaps or phantom revenue.
              providersJson: "{}",
              lastAccruedPythFeesWei: null,
              sequenceGapDetected: false,
              lastError: `Reorg detected at block ${chain.lastSyncedBlock}; re-anchored to ${reorgHeader.number}`,
              status: "error",
            },
            requests: [],
            orphanReveals: [],
          });
          return {
            ok: false,
            newRequests: 0,
            stateChanged: true,
            error: `Reorg detected at block ${chain.lastSyncedBlock}`,
          };
        }
      }
    }

    // Adaptive log scan across all tracked contract addresses (V3 multi-proxy ready).
    const fromBlock = chain.lastSyncedBlock + 1;
    const scanResult = await fetchLogsAdaptive({
      address: chain.contractAddresses,
      fromBlock,
      toBlock: safeHead,
      topics: [getEntropyTopic0List()],
      endpoints,
      defaultChunkSize: chain.defaultChunkSize,
      minChunkSize: chain.minChunkSize,
      maxChunksPerTick: chain.maxChunksPerTick,
    });

    const endHeader = await getBlockHeader(
      endpoints,
      scanResult.lastScannedBlock,
    );
    const endBlockHash = endHeader?.hash ?? chain.lastSyncedBlockHash ?? "";
    const endBlockTimestamp =
      endHeader?.timestamp ??
      chain.lastSyncedBlockTimestamp ??
      Math.floor(now / 1000);

    const requestedEvents: EntropyRequestedEvent[] = [];
    const revealedEvents: EntropyRevealedEvent[] = [];
    const withdrawalEvents: EntropyWithdrawalEvent[] = [];
    const pythFeeSetEvents: EntropyPythFeeSetEvent[] = [];
    const upgradedEvents: EntropyUpgradedEvent[] = [];
    const timestampedEvents: Array<{
      blockNumber: number;
      blockTimestampSec?: number;
    }> = [];
    let hasProviderFeeConfigEvents = false;

    for (const rawLog of scanResult.logs) {
      if (rawLog.removed) continue;
      const decodedRaw = decodeEntropyLog(rawLog);
      if (!decodedRaw) continue;
      const contractAddress = rawLog.address.toLowerCase();
      timestampedEvents.push({
        blockNumber: decodedRaw.blockNumber,
        blockTimestampSec: decodedRaw.blockTimestampSec,
      });
      switch (decodedRaw.kind) {
        case "requested":
          requestedEvents.push({ ...decodedRaw, contractAddress });
          break;
        case "revealed":
          revealedEvents.push({ ...decodedRaw, contractAddress });
          break;
        case "withdrawal":
          withdrawalEvents.push({ ...decodedRaw, contractAddress });
          break;
        case "pyth_fee_set":
          pythFeeSetEvents.push({ ...decodedRaw, contractAddress });
          break;
        case "provider_fee_config":
          if (contractAddress === primaryContractLower) {
            hasProviderFeeConfigEvents = true;
          }
          break;
        case "upgraded":
          upgradedEvents.push({ ...decodedRaw, contractAddress });
          break;
        default:
          break;
      }
    }

    pythFeeSetEvents.sort(
      (a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex,
    );
    upgradedEvents.sort(
      (a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex,
    );

    const primaryWithdrawalEvents = withdrawalEvents.filter(
      (wd) => wd.contractAddress === primaryContractLower,
    );
    const primaryPythFeeSetEvents = pythFeeSetEvents.filter(
      (ev) => ev.contractAddress === primaryContractLower,
    );
    const pythFeeSetByContract = new Map<string, EntropyPythFeeSetEvent[]>();
    for (const ev of pythFeeSetEvents) {
      const list = pythFeeSetByContract.get(ev.contractAddress);
      if (list) list.push(ev);
      else pythFeeSetByContract.set(ev.contractAddress, [ev]);
    }

    const timestampsByBlock = resolveEventTimestamps(
      timestampedEvents,
      chain.lastSyncedBlock,
      chain.lastSyncedBlockTimestamp ?? endBlockTimestamp,
      scanResult.lastScannedBlock,
      endBlockTimestamp,
    );

    const dedupedRequestedEvents = dedupeEntropyRequestedEvents(
      chain.chainId,
      requestedEvents,
      primaryContractLower,
    );
    const dedupedRevealedEvents = dedupeEntropyRevealedEvents(
      chain.chainId,
      revealedEvents,
      primaryContractLower,
    );

    const prevPendingProviderWithdrawals = parseWeiMap(
      chain.pendingReconcileProviderWithdrawalsJson,
    );
    const prevPendingDaoWithdrawalsWei = safeBigInt(
      chain.pendingReconcileDaoWithdrawalsWei,
    );
    const prevPartialChunkRecovery = Boolean(chain.partialChunkRecovery);

    const providers = parseProvidersJson(chain.providersJson);
    const anchoredProviderKeys = new Set(
      Object.keys(providers).map((k) => k.toLowerCase()),
    );
    const defaultProvKey = chain.defaultProvider.toLowerCase();
    const seenProviders = new Set<string>([
      defaultProvKey,
      ...Object.keys(providers).map((k) => k.toLowerCase()),
      ...prevPendingProviderWithdrawals.keys(),
    ]);
    for (const req of dedupedRequestedEvents) {
      if (req.contractAddress === primaryContractLower) {
        seenProviders.add(req.provider.toLowerCase());
      }
    }
    for (const rev of dedupedRevealedEvents) {
      if (rev.contractAddress === primaryContractLower) {
        seenProviders.add(rev.provider.toLowerCase());
      }
    }

    const fallbackPythFeeWei = safeBigInt(chain.lastPythFeeWei);

    // Join Requested <-> Revealed in memory by (chainId, [secondaryContract], provider, sequenceNumber).
    const revealsByKey = new Map<string, EntropyRevealedEvent>();
    for (const rev of dedupedRevealedEvents) {
      const dk = makeEntropyDedupKey(
        chain.chainId,
        rev.provider,
        rev.sequenceNumber,
        rev.contractAddress,
        primaryContractLower,
      );
      revealsByKey.set(dk, rev);
    }

    const matchedRevealKeys = new Set<string>();
    let anchoredWindowEstimatedProviderFeeWei = 0n;
    const decodedCountByProvider = new Map<string, number>();
    const committedProviderFeeWei = new Map<string, bigint>();
    const primaryRequestBatch: Array<{
      dedupKey: string;
      provider: string;
      feeNative: number;
      feeUsd: number;
      daoFeeNative: number;
      daoFeeUsd: number;
      providerFeeUsd: number;
    }> = [];
    const anchoredPrimaryRequestBatch: typeof primaryRequestBatch = [];

    const requestBatch = dedupedRequestedEvents.map((req) => {
      const provKey = req.provider.toLowerCase();
      const dk = makeEntropyDedupKey(
        chain.chainId,
        provKey,
        req.sequenceNumber,
        req.contractAddress,
        primaryContractLower,
      );
      const isPrimary = req.contractAddress === primaryContractLower;
      if (isPrimary) {
        decodedCountByProvider.set(
          provKey,
          (decodedCountByProvider.get(provKey) ?? 0) + 1,
        );
      }

      const reqTime =
        timestampsByBlock.get(req.blockNumber) ?? endBlockTimestamp * 1000;
      const daoFeeWei = activePythFeeAt(
        pythFeeSetByContract.get(req.contractAddress) ?? [],
        fallbackPythFeeWei,
        req.blockNumber,
        req.logIndex,
      );
      const cachedProviderFeeWei = safeBigInt(providers[provKey]?.feeConfigWei);
      if (isPrimary && anchoredProviderKeys.has(provKey)) {
        anchoredWindowEstimatedProviderFeeWei += cachedProviderFeeWei;
        committedProviderFeeWei.set(dk, cachedProviderFeeWei);
      }

      const totalFeeWei = daoFeeWei + cachedProviderFeeWei;
      const daoFeeNative = weiToNative(daoFeeWei, chain.nativeDecimals);
      const providerFeeNative = weiToNative(
        cachedProviderFeeWei,
        chain.nativeDecimals,
      );
      const feeNative = weiToNative(totalFeeWei, chain.nativeDecimals);

      const reveal = revealsByKey.get(dk);
      if (reveal) matchedRevealKeys.add(dk);
      const revTime = reveal
        ? (timestampsByBlock.get(reveal.blockNumber) ?? endBlockTimestamp * 1000)
        : undefined;

      const mapped = {
        dedupKey: dk,
        provider: provKey,
        consumer: req.caller.toLowerCase(),
        sequenceNumber: req.sequenceNumber,
        protocolVersion: req.protocolVersion,
        requestTxHash: req.transactionHash.toLowerCase(),
        requestBlock: req.blockNumber,
        requestTime: reqTime,
        gasLimit: req.gasLimit,
        feeNative,
        feeUsd: feeNative * nativeUsd,
        daoFeeNative,
        daoFeeUsd: daoFeeNative * nativeUsd,
        providerFeeUsd: providerFeeNative * nativeUsd,
        ...(reveal && revTime !== undefined
          ? {
              reveal: {
                revealTxHash: reveal.transactionHash.toLowerCase(),
                revealBlock: reveal.blockNumber,
                revealTime: revTime,
                latencySeconds: Math.max(0, (revTime - reqTime) / 1000),
                callbackFailed: reveal.callbackFailed,
                callbackGasUsed: reveal.callbackGasUsed,
              },
            }
          : {}),
      };
      if (isPrimary) {
        primaryRequestBatch.push(mapped);
        if (anchoredProviderKeys.has(provKey)) {
          anchoredPrimaryRequestBatch.push(mapped);
        }
      }
      return mapped;
    });
    const primaryRequestCount = primaryRequestBatch.length;

    const orphanReveals = dedupedRevealedEvents
      .filter((rev) => {
        const dk = makeEntropyDedupKey(
          chain.chainId,
          rev.provider,
          rev.sequenceNumber,
          rev.contractAddress,
          primaryContractLower,
        );
        return !matchedRevealKeys.has(dk);
      })
      .map((rev) => {
        const dk = makeEntropyDedupKey(
          chain.chainId,
          rev.provider,
          rev.sequenceNumber,
          rev.contractAddress,
          primaryContractLower,
        );
        return {
          dedupKey: dk,
          provider: rev.provider.toLowerCase(),
          consumer: rev.caller.toLowerCase(),
          sequenceNumber: rev.sequenceNumber,
          protocolVersion: rev.protocolVersion,
          revealTxHash: rev.transactionHash.toLowerCase(),
          revealBlock: rev.blockNumber,
          revealTime:
            timestampsByBlock.get(rev.blockNumber) ?? endBlockTimestamp * 1000,
          callbackFailed: rev.callbackFailed,
          callbackGasUsed: rev.callbackGasUsed,
        };
      });

    // Archive-Free Catch-Up Rule:
    // Only call block-pinned eth_call when within 100 blocks of safeHead.
    const isCaughtUp =
      safeHead - scanResult.lastScannedBlock <= ARCHIVE_FREE_LAG_THRESHOLD;

    const tickProviderWithdrawals = new Map<string, bigint>();
    let tickDaoWithdrawalsWei = 0n;
    for (const wd of primaryWithdrawalEvents) {
      if (wd.withdrawalType === "provider" && wd.provider) {
        const pk = wd.provider.toLowerCase();
        tickProviderWithdrawals.set(
          pk,
          (tickProviderWithdrawals.get(pk) ?? 0n) + safeBigInt(wd.amountWei),
        );
      } else if (wd.withdrawalType === "pyth") {
        tickDaoWithdrawalsWei += safeBigInt(wd.amountWei);
      }
    }

    const effectiveProviderWithdrawals = new Map<string, bigint>(
      prevPendingProviderWithdrawals,
    );
    for (const [pk, amt] of tickProviderWithdrawals.entries()) {
      effectiveProviderWithdrawals.set(
        pk,
        (effectiveProviderWithdrawals.get(pk) ?? 0n) + amt,
      );
    }
    const effectiveDaoWithdrawalsWei =
      prevPendingDaoWithdrawalsWei + tickDaoWithdrawalsWei;

    let nextPendingProviderWithdrawals = effectiveProviderWithdrawals;
    let nextPendingDaoWithdrawalsWei = effectiveDaoWithdrawalsWei;

    const prevPendingReconcileWei = safeBigInt(chain.pendingReconcileFeeWei);
    let nextPendingReconcileWei = prevPendingReconcileWei;
    let nextOnChainSeq = chain.onChainSequenceNumber;
    let nextLastPythFeeWei =
      primaryPythFeeSetEvents.length > 0
        ? primaryPythFeeSetEvents[primaryPythFeeSetEvents.length - 1]
            .newPythFeeWei
        : chain.lastPythFeeWei;
    let nextLastAccruedPythFeesWei: string | null | undefined =
      chain.lastAccruedPythFeesWei;
    let accruedReadClean = false;
    let sequenceGapDetected = Boolean(chain.sequenceGapDetected);
    const rollupAdjustments: Array<{
      bucketTime: number;
      totalFeesNativeDelta?: number;
      totalFeesUsdDelta?: number;
      daoRevenueNativeDelta?: number;
      daoRevenueUsdDelta?: number;
      providerFeesUsdDelta?: number;
    }> = [];

    let nextFeeConfigSyncAt = chain.lastFeeConfigSyncAt;
    let nextProviderCheckAt = chain.lastProviderCheckAt;
    let providerReconciledCleanly = false;

    if (isCaughtUp) {
      const hasAnyFeeCache = [...seenProviders].every((pk) =>
        Boolean(providers[pk]?.feeConfigWei),
      );
      const callPlan = planCaughtUpEthCalls({
        hasRequests: primaryRequestCount > 0,
        hasWithdrawals: primaryWithdrawalEvents.length > 0,
        hasPythFeeSet: primaryPythFeeSetEvents.length > 0,
        hasProviderFeeConfig: hasProviderFeeConfigEvents,
        hasLastPythFee: Boolean(chain.lastPythFeeWei),
        hasLastAccruedPyth: Boolean(chain.lastAccruedPythFeesWei),
        hasProviderFeeConfigCache: hasAnyFeeCache,
        needsReconcile:
          prevPendingReconcileWei > 0n ||
          prevPartialChunkRecovery ||
          prevPendingProviderWithdrawals.size > 0,
        needsDaoReconcile: prevPendingDaoWithdrawalsWei > 0n,
        lastFeeConfigSyncAt: chain.lastFeeConfigSyncAt,
        lastProviderCheckAt: chain.lastProviderCheckAt,
        now,
      });

      let accruedUsedLatestFallback = false;
      const [accruedRaw, pythFeeRaw] = await Promise.all([
        callPlan.readAccruedPyth
          ? ethCallWithLatestFallback(
              endpoints,
              primaryContract,
              encodeGetAccruedPythFeesCall(),
              scanResult.lastScannedBlock,
              () => {
                accruedUsedLatestFallback = true;
              },
            ).catch(() => null)
          : Promise.resolve(null),
        callPlan.readPythFee
          ? ethCallWithLatestFallback(
              endpoints,
              primaryContract,
              encodeGetPythFeeCall(),
              scanResult.lastScannedBlock,
            ).catch(() => null)
          : Promise.resolve(null),
      ]);
      const decodedAccrued =
        accruedRaw && !accruedUsedLatestFallback
          ? tryDecodeUint128Result(accruedRaw)
          : null;
      if (decodedAccrued !== null) {
        accruedReadClean = true;
        nextLastAccruedPythFeesWei = decodedAccrued;
        nextPendingDaoWithdrawalsWei = 0n;
        const quietDaoDeltaWei = prevPartialChunkRecovery
          ? 0n
          : computeQuietDaoReconcileDeltaWei({
              prevAccruedPythWei: chain.lastAccruedPythFeesWei,
              currAccruedPythWei: nextLastAccruedPythFeesWei,
              daoWithdrawalsWei: effectiveDaoWithdrawalsWei,
              prevPendingReconcileWei,
              requestBatchLength: primaryRequestCount,
            });
        if (quietDaoDeltaWei > 0n) {
          const daoDeltaNative = weiToNative(
            quietDaoDeltaWei,
            chain.nativeDecimals,
          );
          const daoDeltaUsd = daoDeltaNative * nativeUsd;
          rollupAdjustments.push({
            bucketTime: endBlockTimestamp * 1000,
            totalFeesNativeDelta: daoDeltaNative,
            totalFeesUsdDelta: daoDeltaUsd,
            daoRevenueNativeDelta: daoDeltaNative,
            daoRevenueUsdDelta: daoDeltaUsd,
          });
        }
      }
      const decodedPythFee = tryDecodeUint128Result(pythFeeRaw);
      if (decodedPythFee !== null) {
        nextLastPythFeeWei = decodedPythFee;
        nextFeeConfigSyncAt = now;
      }

      let exactTotalProviderDeltaWei = 0n;
      const reconciledDeltaByProvider = new Map<string, bigint>();
      const prevProviderBaselines = new Map<
        string,
        { lastAccruedFeesWei: string; lastSequenceNumber: string }
      >();
      const newlyAnchoredProviders = new Set<string>();
      let anyProviderReconciled = false;
      let allProvidersReadClean = true;
      let anyProviderUsedLatestFallback = false;
      let tickSawSequenceGap = false;
      let tickCheckedCleanGap = false;

      if (callPlan.readProviderInfo || callPlan.readFeeV2) {
        for (const provKey of seenProviders) {
          const prevState: EntropyProviderState | undefined = providers[provKey];
          const shouldCallProviderInfo =
            callPlan.readProviderInfo || !prevState;
          const providerReadRes = shouldCallProviderInfo
            ? await readProviderInfo(
                endpoints,
                primaryContract,
                provKey,
                scanResult.lastScannedBlock,
              )
            : { info: null, usedLatestFallback: false };
          const info = providerReadRes.info;
          const providerUsedLatestFallback = providerReadRes.usedLatestFallback;
          if (providerUsedLatestFallback) {
            anyProviderUsedLatestFallback = true;
          }
          if (shouldCallProviderInfo && (!info || providerUsedLatestFallback)) {
            allProvidersReadClean = false;
          }

          if (info && !providerUsedLatestFallback) {
            nextProviderCheckAt = now;
          }

          const shouldCallFeeV2 =
            callPlan.readFeeV2 || !prevState?.feeConfigWei;
          const feeConfig = shouldCallFeeV2
            ? await readFeeV2(
                endpoints,
                primaryContract,
                provKey,
                info?.defaultGasLimit || 100_000,
                scanResult.lastScannedBlock,
              )
            : null;
          if (feeConfig !== null) {
            nextFeeConfigSyncAt = now;
          }

          if (!info || providerUsedLatestFallback) {
            // Do not advance lastAccruedFeesWei/lastSequenceNumber or trigger sequenceGapDetected.
            if (feeConfig !== null && prevState) {
              providers[provKey] = {
                ...prevState,
                feeConfigWei: extractProviderFeeWei(
                  feeConfig,
                  safeBigInt(nextLastPythFeeWei),
                  prevState.feeConfigWei ?? "0",
                ),
              };
            }
            continue;
          }

          if (prevState) {
            prevProviderBaselines.set(provKey, {
              lastAccruedFeesWei: prevState.lastAccruedFeesWei,
              lastSequenceNumber: prevState.lastSequenceNumber,
            });
            const prevAccrued = safeBigInt(prevState.lastAccruedFeesWei);
            const currAccrued = safeBigInt(info.accruedFeesInWei);
            const withdrawn = effectiveProviderWithdrawals.get(provKey) ?? 0n;
            const provDeltaWei = computeProviderEarnedDeltaWei(
              prevAccrued,
              currAccrued,
              withdrawn,
            );
            exactTotalProviderDeltaWei += provDeltaWei;
            reconciledDeltaByProvider.set(provKey, provDeltaWei);
            anyProviderReconciled = true;

            // Sequence-Number Gap Canary (skip when recovering from deep catch-up, partial chunk, or "latest" fallback)
            if (
              shouldCheckSequenceGap({
                isCaughtUp,
                prevPendingReconcileWei,
                continuationDepth,
                partialChunkRecovery: prevPartialChunkRecovery,
              })
            ) {
              const prevSeq = safeBigInt(prevState.lastSequenceNumber);
              const currSeq = safeBigInt(info.sequenceNumber);
              const decodedCount = BigInt(
                decodedCountByProvider.get(provKey) ?? 0,
              );
              if (currSeq > prevSeq && currSeq - prevSeq > decodedCount) {
                tickSawSequenceGap = true;
              } else if (
                currSeq >= prevSeq &&
                currSeq - prevSeq <= decodedCount
              ) {
                tickCheckedCleanGap = true;
              }
            }
          } else {
            newlyAnchoredProviders.add(provKey);
          }

          providers[provKey] = {
            lastAccruedFeesWei: info.accruedFeesInWei,
            lastSequenceNumber: info.sequenceNumber,
            feeConfigWei:
              feeConfig !== null
                ? extractProviderFeeWei(
                    feeConfig,
                    safeBigInt(nextLastPythFeeWei),
                    info.feeInWei,
                  )
                : (prevState?.feeConfigWei ?? info.feeInWei),
          };
        }

        if (
          allProvidersReadClean &&
          !anyProviderUsedLatestFallback &&
          shouldCheckSequenceGap({
            isCaughtUp,
            prevPendingReconcileWei,
            continuationDepth,
            partialChunkRecovery: prevPartialChunkRecovery,
          })
        ) {
          if (tickSawSequenceGap) {
            sequenceGapDetected = true;
          } else if (tickCheckedCleanGap) {
            sequenceGapDetected = false;
          }
        }
      }

      if (allProvidersReadClean && anyProviderReconciled) {
        nextPendingProviderWithdrawals = new Map();
      } else if (allProvidersReadClean && newlyAnchoredProviders.size > 0) {
        nextPendingProviderWithdrawals = new Map(effectiveProviderWithdrawals);
        for (const pk of newlyAnchoredProviders) {
          nextPendingProviderWithdrawals.delete(pk);
        }
      }

      if (
        !allProvidersReadClean ||
        (primaryRequestCount > 0 && !anyProviderReconciled)
      ) {
        // Skip accrued-fee reconciliation for this tick; roll back any partial
        // accrued/sequence baselines so the next clean tick computes exact deltas.
        if (!allProvidersReadClean) {
          for (const [pk, baseline] of prevProviderBaselines.entries()) {
            if (providers[pk]) {
              providers[pk] = {
                ...providers[pk],
                lastAccruedFeesWei: baseline.lastAccruedFeesWei,
                lastSequenceNumber: baseline.lastSequenceNumber,
              };
            }
          }
          for (const pk of newlyAnchoredProviders) {
            delete providers[pk];
          }
        }
        nextPendingReconcileWei =
          prevPendingReconcileWei + anchoredWindowEstimatedProviderFeeWei;
      } else if (anyProviderReconciled) {
        if (
          prevPendingReconcileWei === 0n &&
          !prevPartialChunkRecovery &&
          primaryRequestCount > 0
        ) {
          // Exact single-tick per-provider reconciliation directly onto primary requests & consumers.
          const unmatchedAdjustments = reconcileRequestBatchByProvider(
            primaryRequestBatch,
            reconciledDeltaByProvider,
            chain.nativeDecimals,
            nativeUsd,
            endBlockTimestamp * 1000,
            committedProviderFeeWei,
          );
          rollupAdjustments.push(...unmatchedAdjustments);
          nextPendingReconcileWei = 0n;
        } else {
          const rawReconcileDeltaWei =
            exactTotalProviderDeltaWei -
            prevPendingReconcileWei -
            anchoredWindowEstimatedProviderFeeWei;
          const reconcileDeltaWei = absorbNegativeReconcileDelta(
            anchoredPrimaryRequestBatch,
            rawReconcileDeltaWei,
            anchoredWindowEstimatedProviderFeeWei,
            chain.nativeDecimals,
            nativeUsd,
            committedProviderFeeWei,
          );
          if (reconcileDeltaWei !== 0n) {
            const deltaNative = weiToNative(
              reconcileDeltaWei,
              chain.nativeDecimals,
            );
            const deltaUsd = deltaNative * nativeUsd;
            rollupAdjustments.push({
              bucketTime: endBlockTimestamp * 1000,
              totalFeesNativeDelta: deltaNative,
              totalFeesUsdDelta: deltaUsd,
              providerFeesUsdDelta: deltaUsd,
            });
          }
          nextPendingReconcileWei = 0n;
        }
      }

      providerReconciledCleanly =
        callPlan.readProviderInfo &&
        allProvidersReadClean &&
        (anyProviderReconciled ||
          newlyAnchoredProviders.size > 0 ||
          primaryRequestCount === 0);

      const summedSeq = sumProviderSequenceNumbers(providers);
      if (summedSeq !== null) {
        nextOnChainSeq = summedSeq;
      }
    } else {
      // Deep catch-up (>100 blocks behind safeHead): accumulate estimated provider fees.
      nextPendingReconcileWei =
        prevPendingReconcileWei + anchoredWindowEstimatedProviderFeeWei;
    }

    // If primary requests commit DAO fees without a clean getAccruedPythFees reading,
    // clear lastAccruedPythFeesWei so the next clean read re-anchors with zero phantom delta.
    if (primaryRequestCount > 0 && (!isCaughtUp || !accruedReadClean)) {
      nextLastAccruedPythFeesWei = null;
      nextPendingDaoWithdrawalsWei = 0n;
    }

    const latestUpgrade =
      upgradedEvents.length > 0
        ? upgradedEvents[upgradedEvents.length - 1]
        : undefined;

    const finalOnChainState = {
      onChainSequenceNumber: nextOnChainSeq,
      lastPythFeeWei: nextLastPythFeeWei,
      lastAccruedPythFeesWei: nextLastAccruedPythFeesWei ?? null,
      providersJson: JSON.stringify(providers),
      pendingReconcileFeeWei: nextPendingReconcileWei.toString(),
      pendingReconcileProviderWithdrawalsJson: serializeWeiMap(
        nextPendingProviderWithdrawals,
      ),
      pendingReconcileDaoWithdrawalsWei:
        nextPendingDaoWithdrawalsWei.toString(),
      partialChunkRecovery: providerReconciledCleanly
        ? false
        : prevPartialChunkRecovery,
      sequenceGapDetected,
      ...(nextFeeConfigSyncAt !== undefined
        ? { lastFeeConfigSyncAt: nextFeeConfigSyncAt }
        : {}),
      ...(nextProviderCheckAt !== undefined
        ? { lastProviderCheckAt: nextProviderCheckAt }
        : {}),
      lastRpcSource: classifyRpcSource(scanResult.rpcUsed),
      ...(latestUpgrade
        ? {
            upgradeDetectedAt: now,
            latestImplementation: latestUpgrade.newImplementation,
          }
        : {}),
      lastError: null,
      status: (chain.deprecated ? "deprecated_upstream" : "active") as
        | "deprecated_upstream"
        | "active",
    };

    const chunks = planSyncMutationChunks(requestBatch, orphanReveals);
    let totalNewRequests = 0;
    let totalResolvedPending = 0;
    let runningExpectedPrevBlock = chain.lastSyncedBlock;
    let runningPendingReconcileWei = prevPendingReconcileWei;
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const hasIntermediateCursor =
        !chunk.isFinal && chunk.chunkMaxBlock !== undefined;
      let intermediateOnChainState:
        | {
            pendingReconcileFeeWei: string;
            pendingReconcileProviderWithdrawalsJson: string;
            pendingReconcileDaoWithdrawalsWei: string;
            lastAccruedPythFeesWei: null;
            partialChunkRecovery: boolean;
            lastPythFeeWei?: string;
            upgradeDetectedAt?: number;
            latestImplementation?: string;
          }
        | undefined;
      if (hasIntermediateCursor) {
        const chunkMaxBlock = chunk.chunkMaxBlock!;
        for (const req of chunk.requests) {
          const wei = committedProviderFeeWei.get(req.dedupKey);
          if (wei !== undefined) {
            runningPendingReconcileWei += wei;
          }
        }
        const chunkProviderWithdrawals = new Map<string, bigint>(
          prevPendingProviderWithdrawals,
        );
        for (const wd of primaryWithdrawalEvents) {
          if (
            wd.withdrawalType === "provider" &&
            wd.provider &&
            wd.blockNumber <= chunkMaxBlock
          ) {
            const pk = wd.provider.toLowerCase();
            chunkProviderWithdrawals.set(
              pk,
              (chunkProviderWithdrawals.get(pk) ?? 0n) +
                safeBigInt(wd.amountWei),
            );
          }
        }
        let chunkLastPythFeeWei: string | undefined;
        for (const ev of primaryPythFeeSetEvents) {
          if (ev.blockNumber <= chunkMaxBlock) {
            chunkLastPythFeeWei = ev.newPythFeeWei;
          } else {
            break;
          }
        }
        let chunkLatestUpgrade: EntropyUpgradedEvent | undefined;
        for (const ev of upgradedEvents) {
          if (ev.blockNumber <= chunkMaxBlock) {
            chunkLatestUpgrade = ev;
          } else {
            break;
          }
        }
        intermediateOnChainState = {
          pendingReconcileFeeWei: runningPendingReconcileWei.toString(),
          pendingReconcileProviderWithdrawalsJson: serializeWeiMap(
            chunkProviderWithdrawals,
          ),
          pendingReconcileDaoWithdrawalsWei: "0",
          lastAccruedPythFeesWei: null,
          partialChunkRecovery: true,
          ...(chunkLastPythFeeWei !== undefined
            ? { lastPythFeeWei: chunkLastPythFeeWei }
            : {}),
          ...(chunkLatestUpgrade
            ? {
                upgradeDetectedAt: now,
                latestImplementation: chunkLatestUpgrade.newImplementation,
              }
            : {}),
        };
      }
      const chunkRes = await ctx.runMutation(
        internal.pythEntropy.applyChainSyncBatch,
        {
          chainId: chain.chainId,
          syncedAt: now,
          nextSyncAt,
          tapeMode: getEntropyTapeMode(),
          expectedPrevBlock: runningExpectedPrevBlock,
          maxFulfilledTape: chunk.isFinal ? LEAN_FULFILLED_CAP_PER_TICK : 0,
          ...(chunk.isFinal
            ? {
                cursor: {
                  lastSyncedBlock: scanResult.lastScannedBlock,
                  lastSyncedBlockHash: endBlockHash,
                  lastSyncedBlockTimestamp: endBlockTimestamp,
                },
                onChainState: finalOnChainState,
                rollupAdjustments:
                  rollupAdjustments.length > 0 ? rollupAdjustments : undefined,
              }
            : hasIntermediateCursor
              ? {
                  cursor: {
                    lastSyncedBlock: chunk.chunkMaxBlock!,
                    lastSyncedBlockHash: "",
                    lastSyncedBlockTimestamp:
                      chunk.chunkMaxBlockTs ?? endBlockTimestamp,
                  },
                  onChainState: intermediateOnChainState,
                }
              : {}),
          requests: chunk.requests,
          orphanReveals: chunk.orphanReveals,
        },
      );
      if (hasIntermediateCursor) {
        runningExpectedPrevBlock = chunk.chunkMaxBlock!;
      }
      totalNewRequests += chunkRes.newRequests;
      totalResolvedPending += chunkRes.resolvedPending;
    }

    let needsContinuation: SyncOneChainResult["needsContinuation"];
    if (!scanResult.reachedTarget && continuationDepth < MAX_CONTINUATION_DEPTH) {
      const contArgs = {
        chainId: chain.chainId,
        continuationDepth: continuationDepth + 1,
        ...(force !== undefined ? { force } : {}),
      };
      if (deferContinuationSchedule) {
        needsContinuation = contArgs;
      } else {
        await ctx.scheduler.runAfter(
          2000,
          internal.pythEntropySync.syncSingleChain,
          contArgs,
        );
      }
    } else if (scanResult.reachedTarget && continuationDepth > 0) {
      await ctx.runMutation(internal.pythEntropy.rebuildSummaryCache, {
        now,
        windows: ["24h", "7d"],
        refreshConsumers: false,
      });
    }

    const stateChanged =
      totalNewRequests > 0 ||
      totalResolvedPending > 0 ||
      rollupAdjustments.length > 0 ||
      Boolean(latestUpgrade) ||
      sequenceGapDetected !== Boolean(chain.sequenceGapDetected) ||
      nextOnChainSeq !== chain.onChainSequenceNumber;

    return {
      ok: true,
      newRequests: totalNewRequests,
      stateChanged,
      rpcSource: classifyRpcSource(scanResult.rpcUsed),
      ...(needsContinuation ? { needsContinuation } : {}),
    };
  } catch (err) {
    const message = redactRpcSecrets(
      err instanceof Error ? err.message : String(err),
    );
    await ctx.runMutation(internal.pythEntropy.recordChainSyncError, {
      chainId: chain.chainId,
      error: message,
      syncedAt: now,
      nextSyncAt,
    });
    return { ok: false, newRequests: 0, stateChanged: true, error: message };
  }
}

export const syncSingleChain = internalAction({
  args: {
    chainId: v.number(),
    continuationDepth: v.optional(v.number()),
    force: v.optional(v.boolean()),
    retryAttempt: v.optional(v.number()),
  },
  returns: v.object({
    ok: v.boolean(),
    newRequests: v.number(),
    error: v.optional(v.string()),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: boolean; newRequests: number; error?: string }> => {
    if (!isEntropySyncEnabled(args.force)) {
      return { ok: false, newRequests: 0, error: "Entropy sync disabled" };
    }
    const now = Date.now();
    const runId = `entropy-chain-${args.chainId}-${now}-${Math.random().toString(36).slice(2, 10)}`;
    const lock: {
      acquired: boolean;
      nativePricesUsdJson?: string;
    } = await ctx.runMutation(internal.pythEntropy.acquireSyncLock, {
      runId,
      now,
      ttlMs: SYNC_LOCK_TTL_MS,
    });
    if (!lock.acquired) {
      const retryAttempt = args.retryAttempt ?? 0;
      if (retryAttempt < 3) {
        await ctx.scheduler.runAfter(
          5000 * (retryAttempt + 1),
          internal.pythEntropySync.syncSingleChain,
          {
            chainId: args.chainId,
            continuationDepth: args.continuationDepth,
            ...(args.force !== undefined ? { force: args.force } : {}),
            retryAttempt: retryAttempt + 1,
          },
        );
      }
      return { ok: false, newRequests: 0, error: "Entropy sync lock busy" };
    }

    let refreshedPricesJson: string | undefined;
    let pendingContinuation: SyncOneChainResult["needsContinuation"];
    let result: { ok: boolean; newRequests: number; error?: string } = {
      ok: false,
      newRequests: 0,
      error: "Unexpected sync failure",
    };
    try {
      const chain: SyncChainDoc | null = await ctx.runQuery(
        internal.pythEntropy.getChainByChainId,
        { chainId: args.chainId },
      );
      if (!chain || !chain.active) {
        result = { ok: false, newRequests: 0, error: "Chain missing or paused" };
      } else {
        const syncCtx: {
          syncState: { nativePricesUsdJson?: string } | null;
          chains: SyncChainDoc[];
        } = await ctx.runQuery(internal.pythEntropy.getSyncContext, {});
        const cached = parseNativePricesJson(
          lock.nativePricesUsdJson ?? syncCtx.syncState?.nativePricesUsdJson,
        ) as EntropyPriceMap;
        const activeSymbols = syncCtx.chains
          .filter((c) => c.active)
          .map((c) => c.nativeSymbol.trim())
          .filter(Boolean);
        const cachedValues = Object.values(cached);
        const cacheIsFresh =
          cachedValues.length > 0 &&
          cachedValues.every((p) => now - p.updatedAt < PRICE_CACHE_FRESH_MS) &&
          activeSymbols.every((sym) => sym in cached);
        const prices = cacheIsFresh
          ? cached
          : (
              await fetchEntropyPrices({
                feeds: buildPriceFeedsFromChains(syncCtx.chains),
                cachedPrices: cached,
                now,
              })
            ).prices;
        if (!cacheIsFresh && Object.keys(prices).length > 0) {
          refreshedPricesJson = JSON.stringify(prices);
        }
        const oneRes = await syncOneChain(
          ctx,
          chain,
          prices,
          now,
          args.continuationDepth ?? 0,
          args.force,
          true,
        );
        pendingContinuation = oneRes.needsContinuation;
        result = {
          ok: oneRes.ok,
          newRequests: oneRes.newRequests,
          ...(oneRes.error !== undefined ? { error: oneRes.error } : {}),
        };
      }
    } finally {
      await ctx
        .runMutation(internal.pythEntropy.releaseSyncLock, {
          runId,
          ...(refreshedPricesJson !== undefined
            ? { nativePricesUsdJson: refreshedPricesJson }
            : {}),
        })
        .catch(() => {});
    }

    if (pendingContinuation) {
      await ctx.scheduler.runAfter(
        2000,
        internal.pythEntropySync.syncSingleChain,
        {
          ...pendingContinuation,
          retryAttempt: 0,
        },
      );
    }

    return result;
  },
});

export const syncEntropyChains = internalAction({
  args: {
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    chainsPolled: v.number(),
    chainsSucceeded: v.number(),
    newRequests: v.number(),
    drpcChains: v.number(),
    publicFallbackChains: v.number(),
    skipped: v.boolean(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{
    chainsPolled: number;
    chainsSucceeded: number;
    newRequests: number;
    drpcChains: number;
    publicFallbackChains: number;
    skipped: boolean;
  }> => {
    if (!isEntropySyncEnabled(args.force)) {
      return {
        chainsPolled: 0,
        chainsSucceeded: 0,
        newRequests: 0,
        drpcChains: 0,
        publicFallbackChains: 0,
        skipped: true,
      };
    }

    const now = Date.now();
    const runId = `entropy-${now}-${Math.random().toString(36).slice(2, 10)}`;
    const lock: {
      acquired: boolean;
      nativePricesUsdJson?: string;
      lastShortCacheRefreshAt?: number;
      lastConsumerRefreshAt?: number;
      last7dCacheRefreshAt?: number;
      lastLongCacheRefreshAt?: number;
    } = await ctx.runMutation(internal.pythEntropy.acquireSyncLock, {
      runId,
      now,
      ttlMs: SYNC_LOCK_TTL_MS,
    });
    if (!lock.acquired) {
      return {
        chainsPolled: 0,
        chainsSucceeded: 0,
        newRequests: 0,
        drpcChains: 0,
        publicFallbackChains: 0,
        skipped: true,
      };
    }

    let lockReleased = false;
    try {
      const syncCtx: {
        syncState: { nativePricesUsdJson?: string } | null;
        chains: SyncChainDoc[];
      } = await ctx.runQuery(internal.pythEntropy.getSyncContext, {});
      const cachedPrices = parseNativePricesJson(
        lock.nativePricesUsdJson ?? syncCtx.syncState?.nativePricesUsdJson,
      ) as EntropyPriceMap;

      const priceRes = await fetchEntropyPrices({
        feeds: buildPriceFeedsFromChains(syncCtx.chains),
        cachedPrices,
        now,
      });
      const prices = priceRes.prices;
      const pricesJson =
        Object.keys(prices).length > 0 ? JSON.stringify(prices) : undefined;

      const dueChains = syncCtx.chains
        .filter((c) => {
          if (!c.active) return false;
          if (args.force) return true;
          return c.nextSyncAt === undefined || c.nextSyncAt <= now;
        })
        .sort((a, b) => (a.lastSyncedAt ?? 0) - (b.lastSyncedAt ?? 0));

      let chainsSucceeded = 0;
      let newRequests = 0;
      let drpcChains = 0;
      let publicFallbackChains = 0;
      let anyStateChanged = false;

      const pendingContinuations: Array<
        NonNullable<SyncOneChainResult["needsContinuation"]>
      > = [];

      for (let i = 0; i < dueChains.length; i += CHAIN_CONCURRENCY) {
        const batch = dueChains.slice(i, i + CHAIN_CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map((chain) =>
            syncOneChain(
              ctx,
              chain as SyncChainDoc,
              prices,
              now,
              0,
              args.force,
              true,
            ),
          ),
        );
        for (const r of results) {
          if (r.status === "fulfilled") {
            if (r.value.stateChanged) anyStateChanged = true;
            if (r.value.needsContinuation) {
              pendingContinuations.push(r.value.needsContinuation);
            }
            if (r.value.ok) {
              chainsSucceeded += 1;
              newRequests += r.value.newRequests;
              if (r.value.rpcSource === "drpc") drpcChains += 1;
              else if (r.value.rpcSource === "public") publicFallbackChains += 1;
            }
          }
        }
      }

      // Skip unnecessary 24h summary cache rebuilds on completely quiet ticks.
      const windowsToRebuild: EntropyWindow[] = [];
      if (
        anyStateChanged ||
        !lock.lastShortCacheRefreshAt ||
        args.force
      ) {
        windowsToRebuild.push("24h");
      }
      if (
        !lock.last7dCacheRefreshAt ||
        now - lock.last7dCacheRefreshAt >= SEVEN_DAY_REFRESH_INTERVAL_MS ||
        args.force
      ) {
        windowsToRebuild.push("7d");
      }
      if (
        !lock.lastLongCacheRefreshAt ||
        now - lock.lastLongCacheRefreshAt >= LONG_REFRESH_INTERVAL_MS ||
        args.force
      ) {
        windowsToRebuild.push("30d", "all");
      }

      if (windowsToRebuild.length > 0) {
        const refreshConsumers =
          !lock.lastConsumerRefreshAt ||
          now - lock.lastConsumerRefreshAt >= CONSUMER_REFRESH_INTERVAL_MS ||
          windowsToRebuild.includes("7d") ||
          windowsToRebuild.includes("30d") ||
          Boolean(args.force);

        await ctx.runMutation(internal.pythEntropy.rebuildSummaryCache, {
          now,
          windows: windowsToRebuild,
          refreshConsumers,
        });
      }

      await ctx.runMutation(internal.pythEntropy.releaseSyncLock, {
        runId,
        lastGlobalSyncAt: now,
        nativePricesUsdJson: pricesJson,
        lastError:
          priceRes.errors.length > 0
            ? redactRpcSecrets(priceRes.errors.join("; "))
            : null,
      });
      lockReleased = true;

      for (let idx = 0; idx < pendingContinuations.length; idx++) {
        await ctx.scheduler.runAfter(
          2000 + idx * 5000,
          internal.pythEntropySync.syncSingleChain,
          {
            ...pendingContinuations[idx],
            retryAttempt: 0,
          },
        );
      }

      return {
        chainsPolled: dueChains.length,
        chainsSucceeded,
        newRequests,
        drpcChains,
        publicFallbackChains,
        skipped: false,
      };
    } catch (err) {
      const message = redactRpcSecrets(
        err instanceof Error ? err.message : String(err),
      );
      await ctx.runMutation(internal.pythEntropy.releaseSyncLock, {
        runId,
        lastError: message.slice(0, 500),
      });
      lockReleased = true;
      return {
        chainsPolled: 0,
        chainsSucceeded: 0,
        newRequests: 0,
        drpcChains: 0,
        publicFallbackChains: 0,
        skipped: false,
      };
    } finally {
      if (!lockReleased) {
        await ctx
          .runMutation(internal.pythEntropy.releaseSyncLock, { runId })
          .catch(() => {});
      }
    }
  },
});
