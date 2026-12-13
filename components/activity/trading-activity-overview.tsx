"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "@/convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import {
  buildActivityOverviewModel,
  formatAxisPyth,
  formatCompactPyth,
  formatCompactUsd,
  formatSignedCompactPyth,
  formatSignedCompactUsd,
  snapActivityWindowEnd,
  type CompactFlowPoint,
} from "@/lib/trading/overview-summary";

const numFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const tokenFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const smallTokenFmt = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 6,
  maximumSignificantDigits: 3,
});

function formatTooltipPyth(value: number, signed = false): string {
  const sign = signed ? (value > 0 ? "+" : value < 0 ? "-" : "") : "";
  const abs = Math.abs(value);
  if (abs === 0) return "0 PYTH";
  if (abs < 0.000001) return `${sign}<0.000001 PYTH`;
  if (abs < 0.01) return `${sign}${smallTokenFmt.format(abs)} PYTH`;
  return `${sign}${tokenFmt.format(abs)} PYTH`;
}

function formatUtcHour(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatUtcDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface CompactFlowTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: CompactFlowPoint }>;
  label?: number | string;
}

function CompactFlowTooltip({ active, payload, label }: CompactFlowTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const ts = typeof label === "number" ? label : point.time;

  return (
    <div className="min-w-[200px] rounded-xl border border-white/20 bg-[#241b35]/95 px-3.5 py-2.5 font-data text-xs shadow-xl backdrop-blur">
      <p className="mb-2 border-b border-white/10 pb-1.5 text-[11px] text-white/70">
        {formatUtcDateTime(ts)} UTC
      </p>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-cyan-200">
            <span className="h-2 w-2 rounded-full bg-cyan-300" />
            Buy
          </span>
          <span className="tabular-nums text-white">
            {formatTooltipPyth(point.buy)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-rose-300">
            <span className="h-2 w-2 rounded-full bg-rose-300" />
            Sell
          </span>
          <span className="tabular-nums text-white">
            {formatTooltipPyth(Math.abs(point.sell))}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-1.5">
          <span className="text-white/70">Period Net</span>
          <span
            className={`tabular-nums font-medium ${
              point.periodNet >= 0 ? "text-cyan-200" : "text-rose-300"
            }`}
          >
            {formatTooltipPyth(point.periodNet, true)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-violet-100">
            <span className="h-0.5 w-2.5 rounded-full bg-[#e9d5ff]" />
            Cumulative Net
          </span>
          <span className="tabular-nums font-medium text-[#e9d5ff]">
            {formatTooltipPyth(point.cumulativeNet, true)}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Compact 24h Solana DEX trading activity overview for the main dashboard. */
export function TradingActivityOverview() {
  const titleId = useId();
  const [isTabVisible, setIsTabVisible] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibilityChange = () => {
      const visible = document.visibilityState !== "hidden";
      setIsTabVisible(visible);
      if (visible) {
        setNowMs(Date.now());
      }
    };
    handleVisibilityChange();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!isTabVisible) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, [isTabVisible]);

  const to = snapActivityWindowEnd(nowMs);
  const overview = useQuery(
    api.pythTrading.overview,
    isTabVisible ? { window: "24h", to } : "skip",
  );

  const model = useMemo(
    () => (overview ? buildActivityOverviewModel(overview) : null),
    [overview],
  );

  const swapSummaryTitle = model
    ? `${formatSignedCompactUsd(model.netUsd)} estimated net USD${
        model.nonDirectionalCount > 0
          ? ` · ${numFmt.format(model.nonDirectionalCount)} arb/routed excluded`
          : ""
      }`
    : undefined;

  return (
    <section
      className="flex min-w-0 flex-col gap-5"
      aria-labelledby={titleId}
    >
      <div>
        <p className="font-data text-[11px] uppercase tracking-[0.25em] text-cyan-300/60">
          Solana DEX · 24H
        </p>
        <div className="mt-1 flex items-center gap-2.5">
          <h3
            id={titleId}
            className="font-display text-xl text-white sm:text-2xl"
          >
            Trading activity
          </h3>
          <Badge
            variant="outline"
            className="font-data rounded-md border-cyan-300/35 bg-cyan-300/12 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-cyan-200"
          >
            Beta
          </Badge>
        </div>
      </div>

      <div className="min-h-[108px] border-t border-white/8 pt-4">
        <p className="text-xs text-[#a8a1bf]">Directional USD volume</p>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
          <p className="font-data text-3xl font-medium tabular-nums text-white">
            {model ? formatCompactUsd(model.directionalUsd) : "—"}
          </p>
          {model && (
            <div
              className="pb-0.5 text-right text-[10px] leading-relaxed"
              title={swapSummaryTitle}
            >
              <p
                className={`font-data tabular-nums ${
                  model.netPyth > 0
                    ? "text-cyan-200"
                    : model.netPyth < 0
                      ? "text-rose-300"
                      : "text-[#a8a1bf]"
                }`}
              >
                {formatSignedCompactPyth(model.netPyth)} PYTH net
              </p>
              <p className="text-[#a8a1bf]">
                {numFmt.format(model.directionalCount)}{" "}
                {model.directionalCount === 1 ? "swap" : "swaps"}
              </p>
            </div>
          )}
        </div>

        <div className="mt-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2 font-data text-[10px] tabular-nums">
            <span className="flex items-center gap-1.5 text-cyan-200">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" aria-hidden />
              <span>
                {model?.hasDirectionalFlow
                  ? `${model.buyPressurePct.toFixed(1)}% Buy · ${formatCompactPyth(model.buyPyth)}`
                  : "0% Buy"}
              </span>
            </span>
            <span className="flex items-center gap-1.5 text-rose-300">
              <span>
                {model?.hasDirectionalFlow
                  ? `${formatCompactPyth(model.sellPyth)} · ${model.sellPressurePct.toFixed(1)}% Sell`
                  : "0% Sell"}
              </span>
              <span className="h-1.5 w-1.5 rounded-full bg-rose-300" aria-hidden />
            </span>
          </div>

          <div
            className="relative flex h-3 w-full items-center"
            role="img"
            aria-label={
              model?.hasDirectionalFlow
                ? `24-hour buy pressure ${model.buyPressurePct.toFixed(1)} percent versus sell pressure ${model.sellPressurePct.toFixed(1)} percent`
                : "No directional buy or sell flow in the last 24 hours"
            }
          >
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/10">
              {model?.hasDirectionalFlow && (
                <>
                  <div
                    className="absolute inset-y-0 left-0 w-full origin-left"
                    style={{
                      transform: `scaleX(${model.buyPressurePct / 100})`,
                      background: "linear-gradient(90deg, #22d3ee, #67e8f9)",
                    }}
                  />
                  <div
                    className="absolute inset-y-0 right-0 w-full origin-right"
                    style={{
                      transform: `scaleX(${model.sellPressurePct / 100})`,
                      background: "linear-gradient(90deg, #fda4af, #fb7185)",
                    }}
                  />
                </>
              )}
            </div>
            {model?.hasDirectionalFlow &&
              model.buyPressurePct > 0 &&
              model.sellPressurePct > 0 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 z-10 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/90"
                  style={{ left: `${model.buyPressurePct}%` }}
                />
              )}
          </div>
        </div>
      </div>

      <div>
        {model && model.series.length > 0 && (
          <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[#a8a1bf]">
            <span>Hourly PYTH flow · UTC</span>
            <div className="flex items-center gap-2.5">
              <span className="flex items-center gap-1 text-cyan-200">
                <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" aria-hidden />
                Buys
              </span>
              <span className="flex items-center gap-1 text-rose-300">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-300" aria-hidden />
                Sells
              </span>
              <span className="flex items-center gap-1 text-[#e9d5ff]">
                <span
                  className="inline-block h-[2px] w-2.5 rounded-full bg-[#e9d5ff]"
                  aria-hidden
                />
                Net
              </span>
            </div>
          </div>
        )}

        <div className="h-[180px] min-h-[180px] w-full shrink-0">
          {overview === undefined ? (
            <div
              className="flex h-full items-center justify-center rounded-xl bg-white/[0.02] text-sm text-white/70"
              role="status"
            >
              Loading trading activity…
            </div>
          ) : !model || model.series.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center text-sm leading-relaxed text-white/70">
              No indexed DEX swaps in the last 24 hours.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart
                data={model.series}
                stackOffset="sign"
                margin={{ top: 8, right: 6, left: 0, bottom: 2 }}
              >
                <CartesianGrid
                  vertical={false}
                  stroke="rgba(255,255,255,0.08)"
                />
                <ReferenceLine
                  yAxisId="flow"
                  y={0}
                  stroke="rgba(255,255,255,0.32)"
                />
                <XAxis
                  dataKey="time"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={36}
                  tick={{ fill: "#8f88a9", fontSize: 11 }}
                  tickFormatter={formatUtcHour}
                />
                <YAxis
                  yAxisId="flow"
                  domain={model.flowAxis.domain}
                  ticks={model.flowAxis.ticks}
                  tickLine={false}
                  axisLine={false}
                  width={52}
                  tick={{ fill: "#8f88a9", fontSize: 11 }}
                  tickFormatter={(v) => formatAxisPyth(Number(v))}
                />
                <YAxis
                  yAxisId="cumulative"
                  orientation="right"
                  domain={model.cumAxis.domain}
                  ticks={model.cumAxis.ticks}
                  hide
                />
                <Tooltip content={<CompactFlowTooltip />} />
                <Bar
                  yAxisId="flow"
                  dataKey="buy"
                  stackId="directional"
                  fill="#67e8f9"
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
                <Bar
                  yAxisId="flow"
                  dataKey="sell"
                  stackId="directional"
                  fill="#fda4af"
                  radius={[2, 2, 0, 0]}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="cumulative"
                  type="monotone"
                  dataKey="cumulativeNet"
                  stroke="#e9d5ff"
                  strokeWidth={2}
                  dot={false}
                  activeDot={{
                    r: 3.5,
                    fill: "#e9d5ff",
                    stroke: "#241b35",
                    strokeWidth: 2,
                  }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </section>
  );
}
