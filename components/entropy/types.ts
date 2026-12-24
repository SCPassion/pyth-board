/**
 * Client-side contract for the Pyth Entropy Convex queries
 * (`api.pythEntropy.getSummary`, `getRecentRequests`, `getChainsStatus`).
 * Shapes mirror the shared Wave 2 query contract exactly, plus a few small
 * pure formatting helpers shared by the dashboard, charts, and tables.
 */

export type EntropyWindow = "24h" | "7d" | "30d" | "all";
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
export type EntropyTapeStatusFilter = "all" | EntropyRequestStatus;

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

export interface EntropySummaryResponse {
  window: EntropyWindow;
  computedAt: number;
  trackedSince: number | null;
  tapeMode: "lean" | "full";
  syncMeta?: {
    syncEnabled: boolean;
    lastGlobalSyncAt: number | null;
    lastRegistryCheckAt: number | null;
    nativePricesUsd: Record<
      string,
      { usd: number; source: string; updatedAt: number }
    >;
  };
  totals: EntropyChainMetrics & {
    pending: number;
    fulfillmentRate: number | null;
    settledFulfillmentRate?: number | null;
    callbackSuccessRate: number | null;
    activeChains: number;
    uniqueConsumers: number;
    uniqueConsumersCapped?: boolean;
    allTimeOnChainRequests: number;
    allTimeOnChainRequestsAllChains?: number;
    totalAccruedPythFeesUsd?: number | null;
    totalAccruedProviderFeesUsd?: number | null;
  };
  daoContext?: {
    latestReportPeriodLabel: string | null;
    latestReportMonthlyDaoUsd: number | null;
    latestReportUrl: string | null;
    pythPriceUsd: number | null;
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
      uniqueConsumers?: number;
      settledFulfillmentRate?: number | null;
      totalFeesNative: number;
      daoRevenueNative: number;
      onChainSequenceNumber: number;
      revealDelayBlocks?: number;
      lastRpcSource?: "drpc" | "public" | null;
      currentPythFeeNative?: number | null;
      currentPythFeeUsd?: number | null;
      currentProviderFeeNative?: number | null;
      currentProviderFeeUsd?: number | null;
      currentTotalFeeNative?: number | null;
      currentTotalFeeUsd?: number | null;
      accruedPythFeesNative?: number | null;
      accruedPythFeesUsd?: number | null;
      accruedProviderFeesNative?: number | null;
      accruedProviderFeesUsd?: number | null;
      trackedSince: number | null;
      lastSyncedAt: number | null;
      lastSyncedBlock: number | null;
      lastError: string | null;
      upgradeDetectedAt: number | null;
      latestImplementation: string | null;
      sequenceGapDetected: boolean;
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
  tapeMode: "lean" | "full";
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
    lastRpcSource?: "drpc" | "public" | null;
    trackedSince: number | null;
    lastError: string | null;
    upgradeDetectedAt: number | null;
    latestImplementation: string | null;
    sequenceGapDetected: boolean;
    explorerBaseUrl: string;
    entropyExplorerChainName: string;
  }>;
}

export type EntropyConsumer = EntropySummaryResponse["topConsumers"][number];
export type EntropySummaryChain = EntropySummaryResponse["chains"][number];

/** Unified per-chain row: live registry status merged with window metrics. */
export interface EntropyChainRow {
  chainId: number;
  slug: string;
  name: string;
  nativeSymbol: string;
  status: EntropyChainStatusKind;
  active: boolean;
  deprecated: boolean;
  uniqueConsumers?: number;
  settledFulfillmentRate?: number | null;
  onChainSequenceNumber: number;
  revealDelayBlocks?: number;
  lastRpcSource?: "drpc" | "public" | null;
  totalFeesNative?: number;
  daoRevenueNative?: number;
  currentPythFeeNative?: number | null;
  currentPythFeeUsd?: number | null;
  currentProviderFeeNative?: number | null;
  currentProviderFeeUsd?: number | null;
  currentTotalFeeNative?: number | null;
  currentTotalFeeUsd?: number | null;
  accruedPythFeesNative?: number | null;
  accruedPythFeesUsd?: number | null;
  accruedProviderFeesNative?: number | null;
  accruedProviderFeesUsd?: number | null;
  trackedSince: number | null;
  lastSyncedAt: number | null;
  lastError: string | null;
  upgradeDetectedAt: number | null;
  sequenceGapDetected: boolean;
  explorerBaseUrl: string;
  entropyExplorerChainName: string;
  metrics: EntropyChainMetrics & { pending: number };
}

export const EMPTY_METRICS: EntropyChainMetrics & { pending: number } = {
  requests: 0,
  fulfilled: 0,
  callbackFailed: 0,
  unfulfilled: 0,
  pending: 0,
  totalFeesUsd: 0,
  daoRevenueUsd: 0,
  providerFeesUsd: 0,
  avgLatencySeconds: null,
  avgCallbackGasUsed: null,
  avgCallbackGasEfficiency: null,
  byVersion: {},
};

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const compactFmt = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});
const usdFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const subCentUsdFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
});

export function fmtInt(value: number): string {
  return intFmt.format(Math.round(value));
}

export function fmtCompact(value: number): string {
  return Math.abs(value) < 10_000 ? fmtInt(value) : compactFmt.format(value);
}

const nativeLargeFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
});

export function fmtNative(
  value: number | null | undefined,
  symbol: string,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  if (value === 0) return `0 ${symbol}`;
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs < 1e-6) return `${sign}<0.000001 ${symbol}`;
  if (abs < 0.001) {
    const trimmed = abs.toFixed(6).replace(/\.?0+$/, "");
    return `${sign}${trimmed} ${symbol}`;
  }
  if (abs < 1) return `${sign}${abs.toFixed(4)} ${symbol}`;
  return `${sign}${nativeLargeFmt.format(abs)} ${symbol}`;
}

export function fmtUsd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs === 0) return "$0.00";
  if (abs < 0.0001) return `${sign}<$0.0001`;
  if (abs < 0.01) return `${sign}$${subCentUsdFmt.format(abs)}`;
  if (abs < 100_000) return `${sign}$${usdFmt.format(abs)}`;
  return `${sign}$${compactFmt.format(abs)}`;
}

export function fmtUsdAxis(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "$0";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs < 0.0001) return `${sign}<$0.0001`;
  if (abs < 0.01) return `${sign}$${subCentUsdFmt.format(abs)}`;
  return `${sign}$${compactFmt.format(abs)}`;
}

export function fmtPct(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  if (ratio >= 0.99995 && ratio <= 1.00005) return "100%";
  return `${(ratio * 100).toFixed(1)}%`;
}

export function fmtLatency(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const clamped = Math.max(0, seconds);
  if (clamped < 59.95) return `${clamped.toFixed(1)}s`;
  if (clamped < 3597) return `${(clamped / 60).toFixed(1)}m`;
  return `${(clamped / 3600).toFixed(1)}h`;
}

export function fmtRelative(ms: number | null, nowMs: number): string {
  if (ms === null || !Number.isFinite(ms) || !Number.isFinite(nowMs)) return "never";
  const sec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 48) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function fmtUtcDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function fmtUtcDay(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
  });
}

export function fmtUtcDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function shortHex(value: string, head = 6, tail = 4): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

function trimBase(base: string): string {
  return base.replace(/\/+$/, "");
}

export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export function explorerTxUrl(base: string, hash: string): string {
  return `${trimBase(base)}/tx/${hash}`;
}

export function explorerAddressUrl(base: string, address: string): string {
  return `${trimBase(base)}/address/${address}`;
}

/** Normalises a protocol-version key ("1", "v2", "V3") to a number. */
export function parseVersion(key: string): number | null {
  const parsed = Number.parseInt(key.replace(/[^0-9]/g, ""), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function versionBreakdown(byVersion: Record<string, number>): {
  v1: number;
  v2: number;
  v3plus: number;
} {
  const out = { v1: 0, v2: 0, v3plus: 0 };
  for (const [key, count] of Object.entries(byVersion)) {
    const version = parseVersion(key);
    if (version === null) continue;
    if (version <= 1) out.v1 += count;
    else if (version === 2) out.v2 += count;
    else out.v3plus += count;
  }
  return out;
}

/**
 * Settled-request rates derived client-side (used when a chain filter is
 * active, where the server only provides unfiltered totals).
 *  - fulfillmentRate: revealed requests / tracked requests (matches backend)
 *  - callbackSuccessRate: callbacks that succeeded / revealed requests
 */
export function computeRates(m: {
  requests: number;
  fulfilled: number;
  callbackFailed: number;
}): { fulfillmentRate: number | null; callbackSuccessRate: number | null } {
  const revealed = m.fulfilled + m.callbackFailed;
  return {
    fulfillmentRate: m.requests > 0 ? revealed / m.requests : null,
    callbackSuccessRate: revealed > 0 ? m.fulfilled / revealed : null,
  };
}
