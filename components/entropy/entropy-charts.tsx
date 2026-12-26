"use client";

import { useEffect, useMemo, useState } from "react";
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
import { ChartLegend } from "@/components/chart-legend";
import { getChainColor } from "@/components/entropy/chain-badge";
import { GrowthSegmentedControl } from "@/components/growth-controls";
import {
  EMPTY_METRICS,
  fmtCompact,
  fmtInt,
  fmtLatency,
  fmtPct,
  fmtUsd,
  fmtUsdAxis,
  fmtUtcDateTime,
  fmtUtcDay,
  versionBreakdown,
  type EntropyChainRow,
  type EntropySummaryResponse,
  type EntropyWindow,
} from "./types";

type ChartMetric = "requests" | "fees" | "latency";

const METRIC_OPTIONS = [
  { value: "requests", label: "Requests" },
  { value: "fees", label: "Fees & DAO" },
  { value: "latency", label: "Avg Latency" },
] as const;

const BRASS = "#E6B85C";
const TEAL = "#4FD1C5";
const ROSE = "#FB7185";
const SLATE = "#94A3B8";
const MUTED = "#6E7687";

interface ChartPoint {
  time: number;
  requests: number;
  fulfilled: number;
  callbackFailed: number;
  unfulfilled: number;
  pending: number;
  cumRequests: number;
  providerFees: number;
  daoRevenue: number;
  totalFees: number;
  cumFees: number;
  latency: number | null;
  gasEfficiency: number | null;
}

function buildPoints(
  series: EntropySummaryResponse["series"],
  chainId: number | null,
): ChartPoint[] {
  let cumRequests = 0;
  let cumFees = 0;
  return series.map((bucket) => {
    const m =
      chainId === null
        ? bucket
        : (bucket.byChain[String(chainId)] ?? EMPTY_METRICS);
    const pending = Math.max(
      0,
      m.requests - m.fulfilled - m.callbackFailed - m.unfulfilled,
    );
    cumRequests += m.requests;
    cumFees += m.totalFeesUsd;
    return {
      time: bucket.timestamp,
      requests: m.requests,
      fulfilled: m.fulfilled,
      callbackFailed: m.callbackFailed,
      unfulfilled: m.unfulfilled,
      pending,
      cumRequests,
      providerFees: m.providerFeesUsd,
      daoRevenue: m.daoRevenueUsd,
      totalFees: m.totalFeesUsd,
      cumFees,
      latency: m.avgLatencySeconds,
      gasEfficiency: m.avgCallbackGasEfficiency ?? null,
    };
  });
}

function isDailyBuckets(points: ChartPoint[], window?: EntropyWindow): boolean {
  if (points.length === 1) {
    if (window === "24h") return false;
    const d = new Date(points[0].time);
    const isUtcMidnight =
      d.getUTCHours() === 0 &&
      d.getUTCMinutes() === 0 &&
      d.getUTCSeconds() === 0;
    return window === "7d" || window === "30d" || window === "all" || isUtcMidnight;
  }
  if (points.length < 2) return false;
  let minGap = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    minGap = Math.min(minGap, points[i].time - points[i - 1].time);
  }
  return minGap >= 20 * 3_600_000;
}

interface TooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartPoint }>;
  metric: ChartMetric;
  daily: boolean;
}

function TooltipRow({
  color,
  label,
  value,
  top = false,
}: {
  color: string;
  label: string;
  value: string;
  top?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 ${top ? "border-t border-[rgba(232,236,244,0.08)] pt-1.5" : ""}`}
    >
      <span className="flex items-center gap-1.5 text-[#A6ADBC]">
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: color }}
        />
        {label}
      </span>
      <span className="tabular-nums text-[#F3F1EC]">{value}</span>
    </div>
  );
}

function EntropyChartTooltip({ active, payload, metric, daily }: TooltipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="font-data min-w-[210px] rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A]/95 px-3.5 py-2.5 text-xs shadow-xl backdrop-blur">
      <p className="mb-2 border-b border-[rgba(232,236,244,0.08)] pb-1.5 text-[11px] text-[#A6ADBC]">
        {daily ? fmtUtcDay(point.time) : fmtUtcDateTime(point.time)} UTC
      </p>
      <div className="space-y-1.5">
        {metric === "requests" ? (
          <>
            <TooltipRow color={TEAL} label="Fulfilled" value={fmtInt(point.fulfilled)} />
            <TooltipRow color={ROSE} label="Callback failed" value={fmtInt(point.callbackFailed)} />
            <TooltipRow color={SLATE} label="Unfulfilled" value={fmtInt(point.unfulfilled)} />
            <TooltipRow color={MUTED} label="Pending" value={fmtInt(point.pending)} />
            <TooltipRow top color="#F3F1EC" label="Total requests" value={fmtInt(point.requests)} />
            <TooltipRow color={BRASS} label="Cumulative tracked" value={fmtInt(point.cumRequests)} />
          </>
        ) : null}
        {metric === "fees" ? (
          <>
            <TooltipRow color={TEAL} label="Provider fees" value={fmtUsd(point.providerFees)} />
            <TooltipRow color={BRASS} label="Pyth DAO revenue" value={fmtUsd(point.daoRevenue)} />
            <TooltipRow top color="#F3F1EC" label="Total fees" value={fmtUsd(point.totalFees)} />
            <TooltipRow color={BRASS} label="Cumulative fees" value={fmtUsd(point.cumFees)} />
          </>
        ) : null}
        {metric === "latency" ? (
          <>
            <TooltipRow color={BRASS} label="Avg reveal latency" value={fmtLatency(point.latency)} />
            {point.gasEfficiency !== null ? (
              <TooltipRow color="#94A3B8" label="Gas limit used" value={fmtPct(point.gasEfficiency)} />
            ) : null}
            <TooltipRow color={TEAL} label="Requests" value={fmtInt(point.requests)} />
          </>
        ) : null}
      </div>
    </div>
  );
}

function legendFor(metric: ChartMetric, showCumulative: boolean) {
  const items =
    metric === "requests"
      ? [
          { key: "fulfilled", label: "Fulfilled", color: TEAL },
          { key: "callbackFailed", label: "Callback failed", color: ROSE },
          { key: "unfulfilled", label: "Unfulfilled", color: SLATE },
          { key: "pending", label: "Pending", color: MUTED },
          ...(showCumulative
            ? [{ key: "cum", label: "Cumulative tracked", color: BRASS, note: "line" }]
            : []),
        ]
      : metric === "fees"
        ? [
            { key: "provider", label: "Provider fees", color: TEAL },
            { key: "dao", label: "Pyth DAO revenue", color: BRASS },
            ...(showCumulative
              ? [{ key: "cum", label: "Cumulative fees", color: "#F3F1EC", note: "line" }]
              : []),
          ]
        : [
            { key: "requests", label: "Requests", color: TEAL },
            { key: "latency", label: "Avg latency", color: BRASS, note: "line" },
          ];
  return items.map((item) => ({ ...item, active: true }));
}

const OTHER_SLICE_COLOR = "#6E7687";

export function fmtSharePct(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return "0%";
  if (share < 0.0005) return "<0.1%";
  return fmtPct(share);
}

/**
 * Interactive all-time on-chain scale strip using `onChainSequenceNumber`
 * across all chains (> 0), sorted desc, top 6 + "Other". Clicking any segment
 * or legend chip filters the dashboard to that chain.
 */
export function LifetimeChainScaleStrip({
  rows,
  selectedChainId,
  onSelectChain,
}: {
  rows: EntropyChainRow[];
  selectedChainId: number | null;
  onSelectChain: (chainId: number | null) => void;
}) {
  const activeRows = rows
    .filter((r) => r.onChainSequenceNumber > 0)
    .sort((a, b) => b.onChainSequenceNumber - a.onChainSequenceNumber);
  const totalOnChain = activeRows.reduce(
    (sum, r) => sum + r.onChainSequenceNumber,
    0,
  );

  if (totalOnChain <= 0) return null;

  const top = activeRows.slice(0, 6);
  const otherRows = activeRows.slice(6);
  const otherTotal = otherRows.reduce(
    (sum, r) => sum + r.onChainSequenceNumber,
    0,
  );

  return (
    <div className="min-w-0 max-w-full space-y-2.5 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921] px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-data uppercase tracking-[0.16em] text-[#8891A3]">
            Tracked chains · All-time share
          </span>
          <span className="font-data rounded-md border border-[rgba(232,236,244,0.12)] bg-[#1B202A] px-1.5 py-0.5 text-[10px] uppercase tracking-[0.12em] text-[#A6ADBC]">
            Lifetime · fixed
          </span>
          <span className="font-data tabular-nums text-[#F3F1EC]">
            {fmtInt(totalOnChain)} across {fmtInt(activeRows.length)} tracked{" "}
            {activeRows.length === 1 ? "chain" : "chains"}
          </span>
        </div>
        {selectedChainId !== null ? (
          <button
            type="button"
            onClick={() => onSelectChain(null)}
            className="font-data text-[#F5D58E] transition-colors hover:text-[#FFE099]"
          >
            Show all
          </button>
        ) : null}
      </div>

      <div className="flex h-3 w-full min-w-0 overflow-hidden rounded-full bg-[#1B202A]">
        {top.map((r) => {
          const share = r.onChainSequenceNumber / totalOnChain;
          const isDimmed =
            selectedChainId !== null && selectedChainId !== r.chainId;
          return (
            <button
              key={r.chainId}
              type="button"
              aria-pressed={selectedChainId === r.chainId}
              onClick={() =>
                onSelectChain(selectedChainId === r.chainId ? null : r.chainId)
              }
              title={`${r.name}${r.deprecated ? " (historical)" : ""}: ${fmtInt(r.onChainSequenceNumber)} requests (${fmtSharePct(share)}) — click to filter`}
              aria-label={`Filter to ${r.name} (${fmtSharePct(share)} of all-time on-chain requests)`}
              style={{
                width: `${Math.max(1.2, share * 100)}%`,
                backgroundColor: getChainColor(r.chainId, r.name),
                opacity: isDimmed ? 0.25 : 0.92,
              }}
              className="h-full transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#F3F1EC]"
            />
          );
        })}
        {otherTotal > 0 ? (
          <div
            title={`Other (${otherRows.length} chains): ${fmtInt(otherTotal)} requests (${fmtSharePct(otherTotal / totalOnChain)})`}
            style={{
              width: `${Math.max(1.2, (otherTotal / totalOnChain) * 100)}%`,
              backgroundColor: OTHER_SLICE_COLOR,
            }}
            className="h-full opacity-75"
          />
        ) : null}
      </div>

      <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] text-[#A6ADBC]">
        {top.map((r) => {
          const share = r.onChainSequenceNumber / totalOnChain;
          const active = selectedChainId === r.chainId;
          return (
            <button
              key={r.chainId}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectChain(active ? null : r.chainId)}
              title={`${fmtInt(r.onChainSequenceNumber)} on-chain requests${r.deprecated ? " (deprecated upstream)" : ""}`}
              className={`font-data inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 tabular-nums transition-colors hover:text-[#F3F1EC] ${active ? "bg-[#E6B85C]/12 text-[#F5D58E]" : ""}`}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: getChainColor(r.chainId, r.name) }}
              />
              <span>{r.name}</span>
              <span className={active ? "text-[#F5D58E]" : "text-[#F3F1EC]"}>
                {fmtSharePct(share)}
              </span>
            </button>
          );
        })}
        {otherTotal > 0 ? (
          <span
            className="font-data inline-flex items-center gap-1.5 px-1.5 py-1 tabular-nums text-[#8891A3]"
            title={otherRows
              .map((r) => `${r.name}: ${fmtInt(r.onChainSequenceNumber)}`)
              .join(" · ")}
          >
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: OTHER_SLICE_COLOR }}
            />
            Other {fmtSharePct(otherTotal / totalOnChain)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Interactive Chain Share bar + Protocol Version migration strip.
 * Lets users spot chain concentration and V1->V2->V3 adoption at a glance,
 * and click any chain segment to filter the entire dashboard.
 */
export function ChainShareAndVersionStrip({
  rows,
  byVersion,
  selectedChainId,
  onSelectChain,
}: {
  rows: EntropyChainRow[];
  byVersion: Record<string, number>;
  selectedChainId: number | null;
  onSelectChain: (chainId: number | null) => void;
}) {
  const activeRows = rows
    .filter((r) => r.metrics.requests > 0)
    .sort((a, b) => b.metrics.requests - a.metrics.requests);
  const totalReq = activeRows.reduce((s, r) => s + r.metrics.requests, 0);
  const v = versionBreakdown(byVersion);
  const vTotal = v.v1 + v.v2 + v.v3plus;

  if (totalReq === 0 && vTotal === 0) return null;

  const top = activeRows.slice(0, 5);
  const otherReqs = activeRows
    .slice(5)
    .reduce((s, r) => s + r.metrics.requests, 0);

  return (
    <div className="grid gap-4 border-b border-[rgba(232,236,244,0.08)] pb-4 lg:grid-cols-[1.6fr_1fr]">
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-data uppercase tracking-[0.16em] text-[#8891A3]">
            Chain share
          </span>
          {selectedChainId !== null ? (
            <button
              type="button"
              onClick={() => onSelectChain(null)}
              className="font-data text-[#F5D58E] transition-colors hover:text-[#FFE099]"
            >
              Show all
            </button>
          ) : null}
        </div>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#1B202A]">
          {top.map((r) => {
            const share = totalReq > 0 ? r.metrics.requests / totalReq : 0;
            const isDimmed =
              selectedChainId !== null && selectedChainId !== r.chainId;
            return (
              <button
                key={r.chainId}
                type="button"
                aria-pressed={selectedChainId === r.chainId}
                onClick={() =>
                  onSelectChain(selectedChainId === r.chainId ? null : r.chainId)
                }
                title={`${r.name}: ${fmtInt(r.metrics.requests)} reqs (${fmtPct(share)}) — click to filter`}
                aria-label={`Filter to ${r.name} (${fmtPct(share)})`}
                style={{
                  width: `${Math.max(1.5, share * 100)}%`,
                  backgroundColor: getChainColor(r.chainId, r.name),
                  opacity: isDimmed ? 0.25 : 0.9,
                }}
                className="h-full transition-opacity hover:opacity-100"
              />
            );
          })}
          {otherReqs > 0 ? (
            <div
              title={`Other chains: ${fmtInt(otherReqs)} reqs (${fmtPct(otherReqs / totalReq)})`}
              style={{
                width: `${Math.max(1.5, (otherReqs / totalReq) * 100)}%`,
                backgroundColor: OTHER_SLICE_COLOR,
              }}
              className="h-full opacity-75"
            />
          ) : null}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#A6ADBC]">
          {top.map((r) => {
            const share = totalReq > 0 ? r.metrics.requests / totalReq : 0;
            const active = selectedChainId === r.chainId;
            return (
              <button
                key={r.chainId}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectChain(active ? null : r.chainId)}
                className={`font-data inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 tabular-nums transition-colors hover:text-[#F3F1EC] ${active ? "text-[#F5D58E]" : ""}`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: getChainColor(r.chainId, r.name),
                  }}
                />
                {r.name} {fmtPct(share)}
              </button>
            );
          })}
          {otherReqs > 0 ? (
            <span className="font-data inline-flex items-center gap-1.5 px-1.5 py-1 tabular-nums text-[#8891A3]">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: OTHER_SLICE_COLOR }}
              />
              Other {fmtPct(otherReqs / totalReq)}
            </span>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <span className="font-data block text-[11px] uppercase tracking-[0.16em] text-[#8891A3]">
          Protocol version mix
        </span>
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#1B202A]">
          {v.v1 > 0 && vTotal > 0 ? (
            <div
              title={`V1: ${fmtInt(v.v1)} (${fmtPct(v.v1 / vTotal)})`}
              style={{ width: `${(v.v1 / vTotal) * 100}%` }}
              className="h-full bg-[#94A3B8]/80"
            />
          ) : null}
          {v.v2 > 0 && vTotal > 0 ? (
            <div
              title={`V2: ${fmtInt(v.v2)} (${fmtPct(v.v2 / vTotal)})`}
              style={{ width: `${(v.v2 / vTotal) * 100}%` }}
              className="h-full bg-[#4FD1C5]/90"
            />
          ) : null}
          {v.v3plus > 0 && vTotal > 0 ? (
            <div
              title={`V3+: ${fmtInt(v.v3plus)} (${fmtPct(v.v3plus / vTotal)})`}
              style={{ width: `${(v.v3plus / vTotal) * 100}%` }}
              className="h-full bg-[#E6B85C]/95"
            />
          ) : null}
        </div>
        <div className="font-data flex flex-wrap gap-x-3 gap-y-1 text-[11px] tabular-nums text-[#A6ADBC]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#94A3B8]" />
            V1 {vTotal > 0 ? fmtPct(v.v1 / vTotal) : "0%"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#4FD1C5]" />
            V2 {vTotal > 0 ? fmtPct(v.v2 / vTotal) : "0%"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#E6B85C]" />
            V3+ {vTotal > 0 ? fmtPct(v.v3plus / vTotal) : "0%"}
          </span>
        </div>
      </div>
    </div>
  );
}

export function EntropyTimeSeriesChart({
  series,
  chainId,
  window,
}: {
  series: EntropySummaryResponse["series"];
  chainId: number | null;
  window?: EntropyWindow;
}) {
  const [metric, setMetric] = useState<ChartMetric>("requests");
  const [isCompactViewport, setIsCompactViewport] = useState(false);

  useEffect(() => {
    const mql = globalThis.matchMedia("(max-width: 639px)");
    const update = () => setIsCompactViewport(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);

  const points = useMemo(() => buildPoints(series, chainId), [series, chainId]);
  const daily = useMemo(() => isDailyBuckets(points, window), [points, window]);
  const hasData = points.some(
    (p) => p.requests > 0 || p.totalFees > 0 || p.latency !== null,
  );
  const showCumulative = points.length > 1;
  const showRightAxis = metric === "latency" || showCumulative;

  const leftAxisColor = metric === "latency" ? BRASS : "#A6ADBC";
  const rightAxisColor =
    metric === "requests" ? BRASS : metric === "fees" ? "#F3F1EC" : TEAL;
  const leftAxisLabel =
    metric === "fees"
      ? "Fees / bucket (USD)"
      : metric === "latency"
        ? "Avg latency"
        : "Requests / bucket";
  const rightAxisLabel =
    metric === "fees"
      ? "Cumulative fees"
      : metric === "latency"
        ? "Requests"
        : "Cumulative tracked";
  const tickFormatter = (value: number) =>
    daily ? fmtUtcDay(value) : fmtUtcDateTime(value);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GrowthSegmentedControl
          label="Chart metric"
          value={metric}
          options={METRIC_OPTIONS}
          onChange={setMetric}
        />
        <ChartLegend items={legendFor(metric, showCumulative)} />
      </div>

      {!hasData ? (
        <div className="grid h-[300px] place-items-center rounded-xl border border-dashed border-[rgba(232,236,244,0.12)] bg-[#101318]/60 px-6 text-center">
          <div className="space-y-1">
            <p className="font-display text-lg text-[#F3F1EC]">
              No tracked activity in this window yet
            </p>
            <p className="max-w-md text-sm text-[#A6ADBC]">
              Entropy indexing is live-forward only. Buckets appear here as soon
              as requests are observed
              {chainId !== null ? " on the selected chain" : ""}.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="font-data flex items-center justify-between px-1 text-[10px] uppercase tracking-[0.14em] text-[#8891A3]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: leftAxisColor }}
              />
              {leftAxisLabel}
            </span>
            {showRightAxis ? (
              <span className="hidden items-center gap-1.5 sm:inline-flex">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: rightAxisColor }}
                />
                {rightAxisLabel}
              </span>
            ) : null}
          </div>
          <div className="h-[300px] w-full min-w-0 sm:h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={points}
                margin={{ top: 8, right: 8, bottom: 4, left: 0 }}
              >
                <CartesianGrid
                  stroke="rgba(232,236,244,0.06)"
                  vertical={false}
                />
                <XAxis
                  dataKey="time"
                  tick={{ fill: "#A6ADBC", fontSize: 11 }}
                  tickFormatter={tickFormatter}
                  tickLine={false}
                  axisLine={{ stroke: "rgba(232,236,244,0.12)" }}
                  minTickGap={28}
                />
                <YAxis
                  yAxisId="left"
                  domain={[0, "auto"]}
                  tick={{ fill: leftAxisColor, fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={isCompactViewport ? 40 : 52}
                  allowDecimals={metric !== "requests"}
                  tickFormatter={(v: number) =>
                    metric === "fees"
                      ? fmtUsdAxis(v)
                      : metric === "latency"
                        ? fmtLatency(v)
                        : fmtCompact(v)
                  }
                />
                {showRightAxis ? (
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={[0, "auto"]}
                    hide={isCompactViewport}
                    tick={{ fill: rightAxisColor, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={isCompactViewport ? 0 : 52}
                    allowDecimals={metric === "fees"}
                    tickFormatter={(v: number) =>
                      metric === "fees" ? fmtUsdAxis(v) : fmtCompact(v)
                    }
                  />
                ) : null}
                <Tooltip
                  cursor={{ fill: "rgba(232,236,244,0.04)" }}
                  content={<EntropyChartTooltip metric={metric} daily={daily} />}
                />
                {metric === "requests" && (
                  <Bar yAxisId="left" dataKey="fulfilled" stackId="req" fill={TEAL} fillOpacity={0.85} maxBarSize={48} barSize={points.length <= 3 ? 44 : undefined} isAnimationActive={false} />
                )}
                {metric === "requests" && (
                  <Bar yAxisId="left" dataKey="callbackFailed" stackId="req" fill={ROSE} fillOpacity={0.9} maxBarSize={48} barSize={points.length <= 3 ? 44 : undefined} isAnimationActive={false} />
                )}
                {metric === "requests" && (
                  <Bar yAxisId="left" dataKey="unfulfilled" stackId="req" fill={SLATE} fillOpacity={0.8} maxBarSize={48} barSize={points.length <= 3 ? 44 : undefined} isAnimationActive={false} />
                )}
                {metric === "requests" && (
                  <Bar yAxisId="left" dataKey="pending" stackId="req" fill={MUTED} fillOpacity={0.8} maxBarSize={48} barSize={points.length <= 3 ? 44 : undefined} isAnimationActive={false} />
                )}
                {metric === "requests" && showCumulative && (
                  <Line yAxisId="right" type="monotone" dataKey="cumRequests" stroke={BRASS} strokeWidth={2} dot={points.length <= 2 ? { r: 4, fill: BRASS, strokeWidth: 0 } : false} isAnimationActive={false} />
                )}
                {metric === "fees" && (
                  <Bar yAxisId="left" dataKey="providerFees" stackId="fees" fill={TEAL} fillOpacity={0.85} maxBarSize={48} barSize={points.length <= 3 ? 44 : undefined} isAnimationActive={false} />
                )}
                {metric === "fees" && (
                  <Bar yAxisId="left" dataKey="daoRevenue" stackId="fees" fill={BRASS} fillOpacity={0.9} maxBarSize={48} barSize={points.length <= 3 ? 44 : undefined} isAnimationActive={false} />
                )}
                {metric === "fees" && showCumulative && (
                  <Line yAxisId="right" type="monotone" dataKey="cumFees" stroke="#F3F1EC" strokeWidth={1.75} strokeDasharray="4 3" dot={points.length <= 2 ? { r: 4, fill: "#F3F1EC", strokeWidth: 0 } : false} isAnimationActive={false} />
                )}
                {metric === "latency" && (
                  <Bar yAxisId="right" dataKey="requests" fill={TEAL} fillOpacity={0.3} maxBarSize={48} barSize={points.length <= 3 ? 44 : undefined} isAnimationActive={false} />
                )}
                {metric === "latency" && (
                  <Line yAxisId="left" type="monotone" dataKey="latency" stroke={BRASS} strokeWidth={2} dot={{ r: points.length <= 2 ? 4 : 2.5, fill: BRASS, strokeWidth: 0 }} connectNulls isAnimationActive={false} />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
