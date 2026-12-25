"use client";

import { Component, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { anyApi, type FunctionReference } from "convex/server";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtSharePct } from "./entropy-charts";
import {
  fmtCompact,
  fmtInt,
  fmtPct,
  fmtUsd,
  fmtUtcDateTime,
  type EntropySummaryResponse,
  type EntropyWindow,
} from "./types";

const entropyOverviewApi = {
  getSummary: anyApi.pythEntropy.getSummary as FunctionReference<
    "query",
    "public",
    { window: EntropyWindow },
    EntropySummaryResponse | null
  >,
};

const BRASS = "#E6B85C";
const TEAL = "#4FD1C5";
const ROSE = "#FB7185";
const SLATE = "#94A3B8";
const MUTED_BAR = "#6E7687";

const OVERVIEW_SHARE_PALETTE = [
  "#E6B85C",
  "#4FD1C5",
  "#60A5FA",
  "#A78BFA",
  "#6E7687",
];

function useRetained<T>(value: T | undefined, live: boolean): T | undefined {
  const [kept, setKept] = useState<T | undefined>(value);
  if (value !== undefined && value !== kept) setKept(value);
  return live ? value : (value ?? kept);
}

function formatUtcHour(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface OverviewPoint {
  time: number;
  requests: number;
  fulfilled: number;
  callbackFailed: number;
  unfulfilled: number;
  pending: number;
  cumRequests: number;
  totalFeesUsd: number;
}

function buildOverviewPoints(
  series: EntropySummaryResponse["series"],
): OverviewPoint[] {
  let cumRequests = 0;
  return series.map((bucket) => {
    const pending = Math.max(
      0,
      bucket.requests -
        bucket.fulfilled -
        bucket.callbackFailed -
        bucket.unfulfilled,
    );
    cumRequests += bucket.requests;
    return {
      time: bucket.timestamp,
      requests: bucket.requests,
      fulfilled: bucket.fulfilled,
      callbackFailed: bucket.callbackFailed,
      unfulfilled: bucket.unfulfilled,
      pending,
      cumRequests,
      totalFeesUsd: bucket.totalFeesUsd,
    };
  });
}

interface OverviewTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: OverviewPoint }>;
  showCumulative: boolean;
}

function EntropyOverviewTooltip({
  active,
  payload,
  showCumulative,
}: OverviewTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="min-w-[200px] rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A]/95 px-3.5 py-2.5 font-data text-xs shadow-xl backdrop-blur">
      <p className="mb-2 border-b border-[rgba(232,236,244,0.08)] pb-1.5 text-[11px] text-[#A6ADBC]">
        {fmtUtcDateTime(point.time)} UTC
      </p>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[#A6ADBC]">Total requests</span>
          <span className="tabular-nums font-medium text-[#F3F1EC]">
            {fmtInt(point.requests)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-[#8CE6DD]">
            <span className="h-2 w-2 rounded-full bg-[#4FD1C5]" aria-hidden />
            Fulfilled
          </span>
          <span className="tabular-nums text-[#F3F1EC]">
            {fmtInt(point.fulfilled)}
          </span>
        </div>
        {point.callbackFailed > 0 ? (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[#FDA4AF]">
              <span className="h-2 w-2 rounded-full bg-[#FB7185]" aria-hidden />
              Callback failed
            </span>
            <span className="tabular-nums text-[#F3F1EC]">
              {fmtInt(point.callbackFailed)}
            </span>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-4 border-t border-[rgba(232,236,244,0.08)] pt-1.5">
          <span className="text-[#A6ADBC]">Fees</span>
          <span className="tabular-nums text-[#F3F1EC]">
            {fmtUsd(point.totalFeesUsd)}
          </span>
        </div>
        {showCumulative ? (
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-[#F5D58E]">
              <span className="h-0.5 w-2.5 rounded-full bg-[#E6B85C]" aria-hidden />
              Cumulative
            </span>
            <span className="tabular-nums font-medium text-[#E6B85C]">
              {fmtInt(point.cumRequests)}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface ShareSegment {
  key: string;
  label: string;
  value: number;
  share: number;
  color: string;
}

function buildChainShare(summary: EntropySummaryResponse): {
  modeLabel: string;
  segments: ShareSegment[];
} | null {
  const use24h = summary.totals.requests > 0;
  const ranked = summary.chains
    .map((c) => ({
      key: String(c.chainId),
      label: c.name,
      value: use24h ? c.requests : c.onChainSequenceNumber,
    }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value);

  const total = ranked.reduce((sum, entry) => sum + entry.value, 0);
  if (total <= 0) return null;

  const top = ranked.slice(0, 4);
  const otherValue = ranked
    .slice(4)
    .reduce((sum, entry) => sum + entry.value, 0);

  const segments: ShareSegment[] = top.map((entry, idx) => ({
    key: entry.key,
    label: entry.label,
    value: entry.value,
    share: entry.value / total,
    color: OVERVIEW_SHARE_PALETTE[idx % 4],
  }));

  if (otherValue > 0) {
    segments.push({
      key: "other",
      label: "Other",
      value: otherValue,
      share: otherValue / total,
      color: OVERVIEW_SHARE_PALETTE[4],
    });
  }

  return {
    modeLabel: use24h ? "24h chain share" : "Tracked chains · All-time share",
    segments,
  };
}

class EntropyOverviewErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <section className="flex min-w-0 flex-col gap-3">
          <div>
            <p className="font-data text-[11px] uppercase tracking-[0.25em] text-[#E6B85C]/85">
              EVM Randomness · 24H
            </p>
            <div className="mt-1 flex items-center gap-2.5">
              <h3 className="font-display text-xl text-[#F3F1EC] sm:text-2xl">
                Pyth Entropy
              </h3>
              <span className="font-data inline-flex items-center rounded-md border border-[#E6B85C]/40 bg-[#E6B85C]/14 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.16em] text-[#F5D58E]">
                Beta
              </span>
            </div>
          </div>
          <p className="text-sm text-[#A6ADBC]">
            Pyth Entropy summary is temporarily unavailable.
          </p>
        </section>
      );
    }
    return this.props.children;
  }
}

function EntropyDashboardOverviewInner() {
  const titleId = useId();
  const [isTabVisible, setIsTabVisible] = useState(true);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibilityChange = () => {
      setIsTabVisible(document.visibilityState !== "hidden");
    };
    handleVisibilityChange();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const liveSummary = useQuery(
    entropyOverviewApi.getSummary,
    isTabVisible ? { window: "24h" } : "skip",
  );
  const summary = useRetained(liveSummary, isTabVisible);

  const points = useMemo(
    () => (summary ? buildOverviewPoints(summary.series) : []),
    [summary],
  );
  const showCumulative = points.length >= 2;
  const hasChartData = points.some((p) => p.requests > 0);
  const chainShare = useMemo(
    () => (summary ? buildChainShare(summary) : null),
    [summary],
  );

  const callbackRate = summary?.totals.callbackSuccessRate ?? null;
  const allTime =
    summary?.totals.allTimeOnChainRequestsAllChains ??
    summary?.totals.allTimeOnChainRequests ??
    null;
  const trackedCount = summary
    ? summary.chains.filter((c) => c.onChainSequenceNumber > 0).length ||
      summary.totals.activeChains
    : 0;
  const unwithdrawnDaoUsd = summary?.totals.totalAccruedPythFeesUsd ?? null;

  return (
    <section
      className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.15fr)] lg:items-center lg:gap-8"
      aria-labelledby={titleId}
    >
      {/* Left column: header, 24h KPIs, share bar, lifetime context */}
      <div className="flex min-w-0 flex-col gap-4">
        <div>
          <p className="font-data text-[11px] uppercase tracking-[0.25em] text-[#E6B85C]/85">
            EVM Randomness · 24H
          </p>
          <div className="mt-1 flex items-center gap-2.5">
            <h3
              id={titleId}
              className="font-display text-xl text-[#F3F1EC] sm:text-2xl"
            >
              Pyth Entropy
            </h3>
            <span className="font-data inline-flex items-center rounded-md border border-[#E6B85C]/40 bg-[#E6B85C]/14 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.16em] text-[#F5D58E]">
              Beta
            </span>
          </div>
        </div>

        <div className="border-t border-[rgba(232,236,244,0.08)] pt-4">
          <p className="text-xs text-[#A6ADBC]">Tracked requests (24h)</p>
          <div className="mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
            <p className="font-data text-3xl font-medium tabular-nums text-[#F3F1EC]">
              {summary ? fmtInt(summary.totals.requests) : "—"}
            </p>
            {summary ? (
              <div className="pb-0.5 text-right text-[11px] leading-relaxed">
                <p
                  className={`font-data tabular-nums ${
                    callbackRate === null
                      ? "text-[#A6ADBC]"
                      : callbackRate < 0.95
                        ? "text-[#FB7185]"
                        : "text-[#4FD1C5]"
                  }`}
                >
                  {callbackRate !== null
                    ? `${fmtPct(callbackRate)} callback success`
                    : "Live-forward index"}
                </p>
                <p className="font-data tabular-nums text-[#A6ADBC]">
                  {fmtUsd(summary.totals.totalFeesUsd)} fees ·{" "}
                  {fmtUsd(summary.totals.daoRevenueUsd)} DAO
                </p>
              </div>
            ) : null}
          </div>
        </div>

        {chainShare ? (
          <div className="space-y-1.5">
            <p className="font-data text-[10px] uppercase tracking-[0.16em] text-[#8891A3]">
              {chainShare.modeLabel}
            </p>
            <div
              className="flex h-2 w-full overflow-hidden rounded-full bg-[#232936]"
              role="img"
              aria-label={`${chainShare.modeLabel}: ${chainShare.segments.map((s) => `${s.label} ${fmtSharePct(s.share)}`).join(", ")}`}
            >
              {chainShare.segments.map((seg) => (
                <div
                  key={seg.key}
                  style={{
                    width: `${Math.max(1.5, seg.share * 100)}%`,
                    backgroundColor: seg.color,
                  }}
                  className="h-full opacity-90"
                  title={`${seg.label}: ${fmtInt(seg.value)} (${fmtSharePct(seg.share)})`}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-data text-[10px] tabular-nums text-[#A6ADBC]">
              {chainShare.segments.map((seg) => (
                <span key={seg.key} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden
                  />
                  <span>{seg.label}</span>
                  <span className="text-[#F3F1EC]">{fmtSharePct(seg.share)}</span>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {summary && allTime !== null ? (
          <p className="font-data text-[11px] tabular-nums text-[#8891A3]">
            All-time ({fmtInt(trackedCount)} tracked{" "}
            {trackedCount === 1 ? "chain" : "chains"}): {fmtInt(allTime)}
            {unwithdrawnDaoUsd !== null
              ? ` · Unwithdrawn DAO: ${fmtUsd(unwithdrawnDaoUsd)}`
              : ""}
          </p>
        ) : null}
      </div>

      {/* Right column: compact 24h hourly chart */}
      <div className="min-w-0">
        {hasChartData ? (
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#A6ADBC]">
            <span>Hourly requests · UTC</span>
            <div className="flex items-center gap-2.5">
              <span className="flex items-center gap-1 text-[#8CE6DD]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#4FD1C5]" aria-hidden />
                Fulfilled
              </span>
              <span className="flex items-center gap-1 text-[#FDA4AF]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#FB7185]" aria-hidden />
                Failed
              </span>
              {showCumulative ? (
                <span className="flex items-center gap-1 text-[#E6B85C]">
                  <span
                    className="inline-block h-[2px] w-2.5 rounded-full bg-[#E6B85C]"
                    aria-hidden
                  />
                  Cumulative
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="h-[180px] min-h-[180px] w-full shrink-0">
          {summary === undefined ? (
            <div
              className="flex h-full items-center justify-center rounded-xl bg-[#101318] text-sm text-[#A6ADBC]"
              role="status"
            >
              Loading Pyth Entropy…
            </div>
          ) : !summary || !hasChartData ? (
            <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-[rgba(232,236,244,0.1)] bg-[#101318]/60 px-4 text-center text-sm leading-relaxed text-[#A6ADBC]">
              No indexed Entropy requests in the last 24 hours.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart
                data={points}
                margin={{ top: 8, right: 6, left: 0, bottom: 2 }}
              >
                <CartesianGrid
                  vertical={false}
                  stroke="rgba(232,236,244,0.08)"
                />
                <XAxis
                  dataKey="time"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={36}
                  tick={{ fill: "#A6ADBC", fontSize: 11 }}
                  tickFormatter={formatUtcHour}
                />
                <YAxis
                  yAxisId="requests"
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                  tick={{ fill: "#A6ADBC", fontSize: 11 }}
                  tickFormatter={(v) => fmtCompact(Number(v))}
                />
                {showCumulative ? (
                  <YAxis
                    yAxisId="cum"
                    orientation="right"
                    allowDecimals={false}
                    hide
                  />
                ) : null}
                <Tooltip
                  cursor={{ fill: "rgba(232,236,244,0.04)" }}
                  content={
                    <EntropyOverviewTooltip showCumulative={showCumulative} />
                  }
                />
                <Bar
                  yAxisId="requests"
                  dataKey="fulfilled"
                  stackId="req"
                  fill={TEAL}
                  fillOpacity={0.85}
                  maxBarSize={24}
                  isAnimationActive={false}
                />
                <Bar
                  yAxisId="requests"
                  dataKey="callbackFailed"
                  stackId="req"
                  fill={ROSE}
                  fillOpacity={0.9}
                  maxBarSize={24}
                  isAnimationActive={false}
                />
                <Bar
                  yAxisId="requests"
                  dataKey="unfulfilled"
                  stackId="req"
                  fill={SLATE}
                  fillOpacity={0.8}
                  maxBarSize={24}
                  isAnimationActive={false}
                />
                <Bar
                  yAxisId="requests"
                  dataKey="pending"
                  stackId="req"
                  fill={MUTED_BAR}
                  fillOpacity={0.8}
                  maxBarSize={24}
                  isAnimationActive={false}
                />
                {showCumulative ? (
                  <Line
                    yAxisId="cum"
                    type="monotone"
                    dataKey="cumRequests"
                    stroke={BRASS}
                    strokeWidth={2}
                    dot={false}
                    activeDot={{
                      r: 3.5,
                      fill: BRASS,
                      stroke: "#151921",
                      strokeWidth: 2,
                    }}
                    isAnimationActive={false}
                  />
                ) : null}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </section>
  );
}

/** Compact 24h Pyth Entropy overview for the main dashboard. */
export function EntropyDashboardOverview() {
  return (
    <EntropyOverviewErrorBoundary>
      <EntropyDashboardOverviewInner />
    </EntropyOverviewErrorBoundary>
  );
}
