export interface TradingOverviewBucket {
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

export interface TradingOverviewInput {
  summary: TradingOverviewBucket & { netPyth: number };
  series: Array<{ time: number } & TradingOverviewBucket>;
  granularity: "5m" | "1h" | "1d";
}

export interface CompactFlowPoint {
  time: number;
  buy: number;
  sell: number;
  periodNet: number;
  cumulativeNet: number;
}

export interface SymmetricAxisScale {
  domain: [number, number];
  ticks: number[];
}

export interface ActivityOverviewModel {
  directionalUsd: number;
  directionalCount: number;
  nonDirectionalCount: number;
  buyPyth: number;
  sellPyth: number;
  netPyth: number;
  netUsd: number;
  hasDirectionalFlow: boolean;
  buyPressurePct: number;
  sellPressurePct: number;
  series: CompactFlowPoint[];
  flowAxis: SymmetricAxisScale;
  cumAxis: SymmetricAxisScale;
}

const FIVE_MIN_MS = 5 * 60_000;

const compactFmt = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

const usdFixedFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const subCentUsdFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 6,
});

const numFmt = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
});

const smallNumFmt = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 6,
  maximumSignificantDigits: 3,
});

/** Snaps a timestamp up to the next 5-minute boundary for stable 24h queries. */
export function snapActivityWindowEnd(nowMs: number): number {
  return Math.ceil(nowMs / FIVE_MIN_MS) * FIVE_MIN_MS;
}

/** Computes a symmetric `[-bound, bound]` axis scale so zero baselines align. */
export function computeSymmetricAxis(
  maxAbs: number,
  headroom: number,
): SymmetricAxisScale {
  if (!Number.isFinite(maxAbs) || maxAbs <= 0) {
    return { domain: [-1, 1], ticks: [-1, -0.5, 0, 0.5, 1] };
  }
  const rawBound = maxAbs * headroom;
  const exp = Math.floor(Math.log10(rawBound));
  const magnitude = 10 ** exp;
  const normalized = rawBound / magnitude;
  let niceNormalized: number;
  if (normalized <= 1) niceNormalized = 1;
  else if (normalized <= 1.2) niceNormalized = 1.2;
  else if (normalized <= 1.5) niceNormalized = 1.5;
  else if (normalized <= 2) niceNormalized = 2;
  else if (normalized <= 2.5) niceNormalized = 2.5;
  else if (normalized <= 3) niceNormalized = 3;
  else if (normalized <= 4) niceNormalized = 4;
  else if (normalized <= 5) niceNormalized = 5;
  else if (normalized <= 6) niceNormalized = 6;
  else if (normalized <= 8) niceNormalized = 8;
  else niceNormalized = 10;

  const bound = Number((niceNormalized * magnitude).toPrecision(12));
  const half = Number((bound / 2).toPrecision(12));
  return {
    domain: [-bound, bound],
    ticks: [-bound, -half, 0, half, bound],
  };
}

/** Builds compact KPI totals, buy/sell pressure percentages, and chart series. */
export function buildActivityOverviewModel(
  overview: TradingOverviewInput,
): ActivityOverviewModel {
  const { summary, series: rawSeries } = overview;
  const directionalUsd = summary.buyUsd + summary.sellUsd;
  const directionalCount = summary.buyCount + summary.sellCount;
  const nonDirectionalCount = summary.arbCount + summary.intermediateCount;
  const netPyth = summary.netPyth;
  const netUsd = summary.buyUsd - summary.sellUsd;

  const totalDirectionalPyth = summary.buyPyth + summary.sellPyth;
  const hasDirectionalFlow = totalDirectionalPyth > 0;
  const buyPressurePct = hasDirectionalFlow
    ? (summary.buyPyth / totalDirectionalPyth) * 100
    : 0;
  const sellPressurePct = hasDirectionalFlow ? 100 - buyPressurePct : 0;

  let runningNet = 0;
  const series: CompactFlowPoint[] = rawSeries.map((point) => {
    const periodNet = point.buyPyth - point.sellPyth;
    runningNet += periodNet;
    return {
      time: point.time,
      buy: point.buyPyth,
      sell: -point.sellPyth,
      periodNet,
      cumulativeNet: runningNet,
    };
  });

  const flowMax = series.reduce(
    (acc, point) => Math.max(acc, point.buy, Math.abs(point.sell)),
    0,
  );
  const cumMax = series.reduce(
    (acc, point) => Math.max(acc, Math.abs(point.cumulativeNet)),
    0,
  );

  return {
    directionalUsd,
    directionalCount,
    nonDirectionalCount,
    buyPyth: summary.buyPyth,
    sellPyth: summary.sellPyth,
    netPyth,
    netUsd,
    hasDirectionalFlow,
    buyPressurePct,
    sellPressurePct,
    series,
    flowAxis: computeSymmetricAxis(flowMax, 1.12),
    cumAxis: computeSymmetricAxis(cumMax, 1.15),
  };
}

export function formatCompactUsd(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "$0";
  if (abs < 0.0001) return "<$0.0001";
  if (abs < 0.01) return `$${subCentUsdFmt.format(abs)}`;
  if (abs < 1_000) return `$${usdFixedFmt.format(abs)}`;
  return `$${compactFmt.format(abs)}`;
}

export function formatSignedCompactUsd(value: number): string {
  if (value === 0) return "$0";
  const sign = value > 0 ? "+" : "-";
  return `${sign}${formatCompactUsd(Math.abs(value))}`;
}

export function formatCompactPyth(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs < 0.000001) return "<0.000001";
  if (abs < 0.01) return smallNumFmt.format(abs);
  if (abs < 1_000) return numFmt.format(abs);
  return compactFmt.format(abs);
}

export function formatSignedCompactPyth(value: number): string {
  if (value === 0) return "0";
  const sign = value > 0 ? "+" : "-";
  return `${sign}${formatCompactPyth(Math.abs(value))}`;
}

export function formatAxisPyth(value: number): string {
  if (value === 0) return "0";
  const sign = value < 0 ? "-" : "";
  return `${sign}${compactFmt.format(Math.abs(value))}`;
}
