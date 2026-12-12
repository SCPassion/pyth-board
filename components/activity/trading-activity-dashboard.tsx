"use client";

import { useEffect, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpDown,
  ArrowUpRight,
  ExternalLink,
  RefreshCw,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SectionRule } from "@/components/section-rule";
import { rawToDecimal, type TradeWindow } from "@/lib/trading/constants";
import type { TradeKind } from "@/lib/trading/types";
import { TradingMethodology } from "./trading-methodology";

const WINDOWS: Array<{ id: TradeWindow; label: string }> = [
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "all", label: "All" },
];

const STALE_SYNC_MS = 75 * 60_000;
const TRADER_DEBOUNCE_MS = 300;

const numFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const smallNumFmt = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 6,
  maximumSignificantDigits: 3,
});
const subCentUsdFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 6,
});
const compactFmt = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});
const priceFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 6,
});

function formatTokenAmount(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs < 0.000001) return "<0.000001";
  if (abs < 0.01) return smallNumFmt.format(value);
  return numFmt.format(value);
}

function formatUsdAmount(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "$0";
  if (abs < 0.0001) return "<$0.0001";
  if (abs < 0.01) return `$${subCentUsdFmt.format(value)}`;
  return `$${numFmt.format(value)}`;
}

function snapWindowEnd(nowMs: number, win: TradeWindow): number {
  const stepMs = win === "1h" ? 60_000 : 5 * 60_000;
  return Math.ceil(nowMs / stepMs) * stepMs;
}

function shortAddr(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 5)}…${addr.slice(-4)}`;
}

function formatUtcTime(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatUtcDay(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
  });
}

function kindBadgeClass(kind: TradeKind): string {
  switch (kind) {
    case "BUY":
      return "border-cyan-300/35 bg-cyan-300/15 text-cyan-200";
    case "SELL":
      return "border-rose-300/35 bg-rose-300/15 text-rose-200";
    case "ARB":
      return "border-amber-300/35 bg-amber-300/15 text-amber-200";
    case "INTERMEDIATE":
      return "border-violet-300/35 bg-violet-300/15 text-violet-200";
  }
}

interface TradeRow {
  _id: string;
  signature: string;
  slot: number;
  blockTime: number;
  kind: TradeKind;
  pythAmountRaw: string;
  pythAmount: number;
  counterMint: string;
  counterSymbol: string;
  counterAmountRaw: string;
  counterAmount: number;
  counterDecimals: number;
  usdValue: number | null;
  priceUsd: number | null;
  trader: string;
  feePayer: string;
  dex: string;
  router: string;
  poolAddress: string;
}

const panelClass =
  "rounded-2xl border border-white/10 bg-white/[0.025] p-5 sm:p-6";

export function TradingActivityDashboard() {
  const [window, setWindow] = useState<TradeWindow>("24h");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [includeNonDirectional, setIncludeNonDirectional] = useState(false);
  const [kindFilter, setKindFilter] = useState<TradeKind | "">("");
  const [dexFilter, setDexFilter] = useState("");
  const [traderInput, setTraderInput] = useState("");
  const [debouncedTrader, setDebouncedTrader] = useState("");
  const [traderTab, setTraderTab] = useState<"buyers" | "sellers">("buyers");
  const [selectedTrade, setSelectedTrade] = useState<TradeRow | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [isTriggering, setIsTriggering] = useState(false);
  const [isTabVisible, setIsTabVisible] = useState(true);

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
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(interval);
  }, [isTabVisible]);

  useEffect(() => {
    const trimmed = traderInput.trim();
    if (trimmed === "") {
      setDebouncedTrader("");
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedTrader(trimmed);
    }, TRADER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [traderInput]);

  const to = snapWindowEnd(nowMs, window);

  const statusData = useQuery(
    api.pythTrading.status,
    isTabVisible ? {} : "skip",
  );
  const overview = useQuery(
    api.pythTrading.overview,
    isTabVisible ? { window, to } : "skip",
  );
  const breakdown = useQuery(
    api.pythTrading.breakdown,
    isTabVisible
      ? {
          window,
          to,
          includeNonDirectional,
        }
      : "skip",
  );
  const triggerSync = useMutation(api.pythTrading.triggerSync);

  const trimmedTrader = traderInput.trim();
  const {
    results: tradeRows,
    status: paginationStatus,
    loadMore,
  } = usePaginatedQuery(
    api.pythTrading.recentTrades,
    isTabVisible
      ? {
          ...(kindFilter ? { kind: kindFilter } : {}),
          ...(dexFilter ? { dex: dexFilter } : {}),
          ...(debouncedTrader ? { trader: debouncedTrader } : {}),
        }
      : "skip",
    { initialNumItems: 20 },
  );

  const handleManualSync = async () => {
    setIsTriggering(true);
    setSyncMessage(null);
    try {
      const res = await triggerSync({});
      setNowMs(Date.now());
      setSyncMessage(
        res.scheduled
          ? "Sync scheduled — live updates arrive in a few seconds."
          : "Synced within the last 60 seconds.",
      );
    } catch {
      setSyncMessage("Could not schedule sync right now.");
    } finally {
      setIsTriggering(false);
    }
  };

  const summary = overview?.summary;
  const directionalUsd = (summary?.buyUsd ?? 0) + (summary?.sellUsd ?? 0);
  const nonDirectionalUsd = (summary?.arbUsd ?? 0) + (summary?.intermediateUsd ?? 0);
  const displayedUsd = includeNonDirectional
    ? directionalUsd + nonDirectionalUsd
    : directionalUsd;
  const directionalCount = (summary?.buyCount ?? 0) + (summary?.sellCount ?? 0);
  const nonDirectionalCount =
    (summary?.arbCount ?? 0) + (summary?.intermediateCount ?? 0);

  const chartData = (overview?.series ?? []).map((point) => ({
    time: point.time,
    buy: point.buyPyth,
    sell: -point.sellPyth,
    nonDirectional: includeNonDirectional
      ? point.arbPyth + point.intermediatePyth
      : 0,
  }));

  const availableDexOptions = Array.from(
    new Set([
      ...(breakdown?.venues.map((v) => v.name) ?? []),
      ...(statusData?.pools.map((p) =>
        [p.dex, p.poolType].filter(Boolean).join(" "),
      ) ?? []),
    ]),
  ).sort();

  const metrics = [
    {
      label: "PYTH Bought",
      value: summary ? `${compactFmt.format(summary.buyPyth)}` : "—",
      sub: summary ? `${numFmt.format(summary.buyCount)} buys` : "Loading…",
      icon: ArrowDownLeft,
      color: "text-cyan-200",
    },
    {
      label: "PYTH Sold",
      value: summary ? `${compactFmt.format(summary.sellPyth)}` : "—",
      sub: summary ? `${numFmt.format(summary.sellCount)} sells` : "Loading…",
      icon: ArrowUpRight,
      color: "text-rose-300",
    },
    {
      label: "Net PYTH Flow",
      value: summary
        ? `${summary.netPyth > 0 ? "+" : ""}${compactFmt.format(summary.netPyth)}`
        : "—",
      sub: summary ? "Buys minus sells" : "Loading…",
      icon: ArrowUpDown,
      color:
        !summary || summary.netPyth === 0
          ? "text-white"
          : summary.netPyth > 0
            ? "text-cyan-200"
            : "text-rose-300",
    },
    {
      label: includeNonDirectional ? "Total USD Volume" : "Directional USD Volume",
      value: summary ? `$${compactFmt.format(displayedUsd)}` : "—",
      sub: summary
        ? `${numFmt.format(
            includeNonDirectional
              ? directionalCount + nonDirectionalCount
              : directionalCount,
          )} trades${
            !includeNonDirectional && nonDirectionalCount > 0
              ? ` · ${nonDirectionalCount} arb/hop hidden`
              : ""
          }`
        : "Loading…",
      icon: Activity,
      color: "text-violet-200",
    },
  ];

  const syncState = statusData?.state;
  const latestActivityAt =
    syncState &&
    (syncState.lastSyncAt !== null || syncState.lastWebhookReceivedAt !== null)
      ? Math.max(syncState.lastSyncAt ?? 0, syncState.lastWebhookReceivedAt ?? 0)
      : null;
  const syncAgeMs =
    latestActivityAt !== null ? Math.max(0, nowMs - latestActivityAt) : null;
  const syncStale = syncAgeMs !== null && syncAgeMs > STALE_SYNC_MS;
  const syncHealthy = syncState?.lastSyncStatus === "ok" && !syncStale;

  return (
    <div className="space-y-8">
      {/* Controls & Status Bar */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div
            className="flex flex-wrap gap-1 rounded-xl border border-white/15 bg-white/[0.025] p-1"
            role="group"
            aria-label="Time window"
          >
            {WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWindow(w.id)}
                aria-pressed={window === w.id}
                className={`rounded-lg px-3 py-1.5 font-data text-xs font-medium transition-colors ${
                  window === w.id
                    ? "bg-white/15 text-white"
                    : "text-white/65 hover:bg-white/5 hover:text-white"
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              className="flex gap-1 rounded-xl border border-white/15 bg-white/[0.025] p-1"
              role="group"
              aria-label="Trade classification scope"
            >
              <button
                type="button"
                onClick={() => setIncludeNonDirectional(false)}
                aria-pressed={!includeNonDirectional}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  !includeNonDirectional
                    ? "bg-cyan-300/20 text-cyan-100"
                    : "text-white/65 hover:bg-white/5"
                }`}
              >
                Directional only
              </button>
              <button
                type="button"
                onClick={() => setIncludeNonDirectional(true)}
                aria-pressed={includeNonDirectional}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  includeNonDirectional
                    ? "bg-violet-300/20 text-violet-100"
                    : "text-white/65 hover:bg-white/5"
                }`}
              >
                Include Arb &amp; Routed
              </button>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleManualSync}
              disabled={isTriggering}
              className="border-white/15 bg-white/[0.03] text-xs text-white hover:bg-white/10"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isTriggering ? "animate-spin" : ""}`}
              />
              Sync now
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-l-2 border-cyan-300/50 bg-white/[0.025] px-4 py-3 text-xs text-white/70">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="flex items-center gap-2 font-medium text-white">
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${
                  syncState === undefined
                    ? "bg-white/40"
                    : syncHealthy
                      ? "bg-cyan-300"
                      : "bg-amber-300"
                }`}
              />
              {syncState === undefined
                ? "Connecting to Convex…"
                : syncHealthy
                  ? "Helius live webhook + 60m/120m reconciliation active"
                  : syncState.lastSyncStatus === "error"
                    ? `Sync warning: ${syncState.lastSyncError ?? "retrying"}`
                    : syncStale && syncAgeMs !== null
                      ? `Sync stale (${Math.floor(syncAgeMs / 60_000)}m since last update)`
                      : "Awaiting first sync"}
            </span>
            <span className="font-data text-white/60">
              {syncState?.trackedPoolCount ?? 0} pools tracked
            </span>
            <span className="font-data text-white/60">
              {numFmt.format(syncState?.totalTradesStored ?? 0)} trades indexed
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-data text-[11px] text-white/55">
            {syncMessage && <span className="text-cyan-200">{syncMessage}</span>}
            {syncState?.lastWebhookReceivedAt && (
              <span>
                Last trade {formatUtcTime(syncState.lastWebhookReceivedAt)} UTC
              </span>
            )}
            {syncState?.lastSyncAt &&
              syncState.lastSyncAt !== syncState.lastWebhookReceivedAt && (
                <span>
                  Last reconcile {formatUtcTime(syncState.lastSyncAt)} UTC
                </span>
              )}
          </div>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="rounded-2xl border border-white/10 bg-white/[0.035] px-4 py-5 sm:px-5"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-white/60">
              <span>{m.label}</span>
              <m.icon className={`h-4 w-4 ${m.color}`} />
            </div>
            <p
              className={`mt-3 font-data text-2xl font-medium tracking-tight tabular-nums sm:text-3xl ${m.color}`}
            >
              {m.value}
            </p>
            <p className="mt-1.5 font-data text-[11px] text-white/50">{m.sub}</p>
          </div>
        ))}
      </div>

      {/* Flow Chart */}
      <section className="space-y-4">
        <SectionRule
          index="01"
          title="Buy and sell flow"
          description="Executed $PYTH volume across tracked Solana DEX pools. Buys plot above zero, sells plot below, and arb/routed volume renders as a separate bar."
        />
        <div className={panelClass}>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <p className="font-data text-xs text-white/55">
              Interval:{" "}
              {overview?.granularity === "5m"
                ? "5-minute"
                : overview?.granularity === "1d"
                  ? "Daily"
                  : "Hourly"}{" "}
              · UTC ·{" "}
              {window === "1h" || window === "6h" || window === "24h"
                ? "15m summary cache"
                : "Hourly summary cache"}
              {overview?.truncated ? " · bounded to latest 2,000 trades" : ""}
            </p>
            <div className="flex flex-wrap gap-4 text-xs text-white/75">
              <span className="flex items-center gap-1.5 text-cyan-200">
                <span className="h-2 w-2 rounded-full bg-cyan-300" />
                Buys
              </span>
              <span className="flex items-center gap-1.5 text-rose-300">
                <span className="h-2 w-2 rounded-full bg-rose-300" />
                Sells
              </span>
              {includeNonDirectional && (
                <span className="flex items-center gap-1.5 text-violet-200">
                  <span className="h-2 w-2 rounded-full bg-violet-300" />
                  Arb / Routed
                </span>
              )}
            </div>
          </div>

          {chartData.length > 0 ? (
            <div className="h-64 w-full sm:h-72">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={chartData} stackOffset="sign">
                  <CartesianGrid
                    vertical={false}
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <ReferenceLine y={0} stroke="rgba(255,255,255,0.4)" />
                  <XAxis
                    dataKey="time"
                    tickFormatter={
                      overview?.granularity === "1d"
                        ? formatUtcDay
                        : formatUtcTime
                    }
                    minTickGap={45}
                    tick={{ fill: "#b8b4c6", fontSize: 11 }}
                  />
                  <YAxis
                    tickFormatter={(v) => compactFmt.format(Number(v))}
                    tick={{ fill: "#b8b4c6", fontSize: 11 }}
                  />
                  <Tooltip
                    labelFormatter={(v) =>
                      `${
                        overview?.granularity === "1d"
                          ? formatUtcDay(Number(v))
                          : formatUtcTime(Number(v))
                      } UTC`
                    }
                    formatter={(value, name) => [
                      `${numFmt.format(Math.abs(Number(value)))} PYTH`,
                      name,
                    ]}
                    contentStyle={{
                      background: "#241b35",
                      border: "1px solid rgba(255,255,255,0.2)",
                      borderRadius: 12,
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    name="Bought PYTH"
                    dataKey="buy"
                    stackId="directional"
                    fill="#67e8f9"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Bar
                    name="Sold PYTH"
                    dataKey="sell"
                    stackId="directional"
                    fill="#fda4af"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                  {includeNonDirectional && (
                    <Bar
                      name="Arb & Routed PYTH"
                      dataKey="nonDirectional"
                      fill="#c4b5fd"
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex min-h-48 items-center justify-center text-sm text-white/55">
              {overview === undefined
                ? "Loading flow chart…"
                : "No indexed trades in this window yet."}
            </div>
          )}
        </div>
      </section>

      {/* Trader Rankings & Pool / Venue Breakdown */}
      <section className="space-y-4">
        <SectionRule
          index="02"
          title="Participants & liquidity venues"
          description="Top net directional traders and active Solana pools discovered for $PYTH."
        />
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Top Net Buyers / Sellers */}
          <div className={panelClass}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-medium text-white">
                  Top net traders
                </h3>
                <p className="mt-0.5 text-xs text-white/50">
                  Directional buys &amp; sells
                  {breakdown && !breakdown.tradersExact && breakdown.truncated
                    ? " · bounded to latest 2,000 trades"
                    : breakdown?.tradersExact
                      ? window === "1h"
                        ? " · exact"
                        : " · exact daily rollup"
                      : ""}
                </p>
              </div>
              <div className="flex gap-1 rounded-lg border border-white/15 p-0.5">
                {(["buyers", "sellers"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setTraderTab(tab)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                      traderTab === tab
                        ? "bg-white/15 text-white"
                        : "text-white/60 hover:text-white"
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {breakdown === undefined ? (
              <p className="py-10 text-center text-sm text-white/55">
                Loading rankings…
              </p>
            ) : (traderTab === "buyers" ? breakdown.buyers : breakdown.sellers)
                .length === 0 ? (
              <p className="py-10 text-center text-sm text-white/55">
                No directional {traderTab} in this period yet.
              </p>
            ) : (
              <div className="divide-y divide-white/10">
                {(traderTab === "buyers"
                  ? breakdown.buyers
                  : breakdown.sellers
                ).map((row, idx) => (
                  <div
                    key={row.trader}
                    className="flex items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-data text-white/45">
                          {idx + 1}.
                        </span>
                        <a
                          href={`https://solscan.io/account/${row.trader}`}
                          target="_blank"
                          rel="noreferrer"
                          className="font-data text-cyan-200 hover:underline"
                        >
                          {shortAddr(row.trader)}
                        </a>
                        <button
                          type="button"
                          onClick={() => setTraderInput(row.trader)}
                          className="rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-white/65 hover:border-cyan-300/40 hover:text-white"
                        >
                          Filter
                        </button>
                      </div>
                      <p className="mt-1 font-data text-[11px] text-white/50">
                        Bought {compactFmt.format(row.buyPyth)} · Sold{" "}
                        {compactFmt.format(row.sellPyth)} · {row.tradeCount}{" "}
                        trades
                      </p>
                    </div>
                    <div className="text-right font-data">
                      <p
                        className={`font-medium tabular-nums ${
                          row.netPyth >= 0 ? "text-cyan-200" : "text-rose-300"
                        }`}
                      >
                        {row.netPyth >= 0 ? "+" : ""}
                        {compactFmt.format(row.netPyth)} PYTH
                      </p>
                      <p className="text-[11px] text-white/50">
                        ${compactFmt.format(row.usdVolume)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Venues & Tracked Pools */}
          <div className={panelClass}>
            <h3 className="text-sm font-medium text-white">
              Observed venues &amp; routers
            </h3>
            <p className="mt-0.5 text-xs text-white/50">
              Volume split in selected window
              {breakdown && !breakdown.venuesExact && breakdown.truncated
                ? " · bounded to latest 2,000 trades"
                : ""}
            </p>

            {breakdown === undefined ? (
              <p className="py-10 text-center text-sm text-white/55">
                Loading venue breakdown…
              </p>
            ) : breakdown.venues.length === 0 ? (
              <p className="py-10 text-center text-sm text-white/55">
                No venue activity recorded in this window yet.
              </p>
            ) : (
              <div className="mt-4 space-y-5">
                <div className="divide-y divide-white/10">
                  {breakdown.venues.slice(0, 6).map((venue) => (
                    <div
                      key={venue.name}
                      className="flex items-center justify-between gap-3 py-2.5 text-xs"
                    >
                      <div>
                        <span className="font-medium text-white">
                          {venue.name}
                        </span>
                        <span className="ml-2 font-data text-white/50">
                          {venue.tradeCount} trades
                        </span>
                      </div>
                      <div className="text-right font-data">
                        <span className="text-white">
                          {compactFmt.format(venue.pythVolume)} PYTH
                        </span>
                        <span className="ml-2 text-white/50">
                          ${compactFmt.format(venue.usdVolume)}
                        </span>
                      </div>
                    </div>
                  ))}
                  {breakdown.venues.length > 6 && (
                    <p className="pt-2 font-data text-[11px] text-white/45">
                      Showing top 6 of {breakdown.venues.length} observed venues
                    </p>
                  )}
                </div>

                {breakdown.routers.length > 0 && (
                  <div className="border-t border-white/10 pt-4">
                    <p className="mb-2 font-data text-[10px] uppercase tracking-[0.2em] text-white/45">
                      Routers / Execution paths
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {breakdown.routers.map((r) => (
                        <span
                          key={r.name}
                          className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 font-data text-[11px] text-white/80"
                        >
                          {r.name} · {r.tradeCount} ({compactFmt.format(r.pythVolume)} PYTH)
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Discovered Pool Inventory */}
        {statusData && statusData.pools.length > 0 && (
          <details className="rounded-2xl border border-white/10 bg-white/[0.02]">
            <summary className="cursor-pointer px-5 py-4 text-xs font-medium text-white/80 sm:px-6">
              Tracked Solana $PYTH pools ({statusData.pools.length} active)
              <span className="ml-2 text-white/50">
                Click to inspect pool addresses &amp; PYTH vaults
              </span>
            </summary>
            <div className="overflow-x-auto border-t border-white/10 px-5 py-4 sm:px-6">
              <table className="w-full whitespace-nowrap text-left font-data text-xs">
                <thead className="border-b border-white/10 text-white/50">
                  <tr>
                    <th className="py-2 pr-4 font-normal">DEX / Type</th>
                    <th className="py-2 pr-4 font-normal">Pair</th>
                    <th className="py-2 pr-4 font-normal">Pool Address</th>
                    <th className="py-2 pr-4 font-normal">TVL</th>
                    <th className="py-2 pr-4 font-normal">24h Vol</th>
                    <th className="py-2 pr-4 font-normal">Vaults</th>
                    <th className="py-2 font-normal">Last Synced</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {statusData.pools.map((pool) => (
                    <tr key={pool.poolAddress}>
                      <td className="py-2.5 pr-4 text-white">
                        {[pool.dex, pool.poolType].filter(Boolean).join(" ")}
                      </td>
                      <td className="py-2.5 pr-4 text-white/75">
                        PYTH/{pool.quoteSymbol}
                      </td>
                      <td className="py-2.5 pr-4">
                        <a
                          href={`https://solscan.io/account/${pool.poolAddress}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-cyan-200 hover:underline"
                        >
                          {shortAddr(pool.poolAddress)}
                        </a>
                      </td>
                      <td className="py-2.5 pr-4 text-white/75">
                        ${compactFmt.format(pool.liquidityUsd)}
                      </td>
                      <td className="py-2.5 pr-4 text-white/75">
                        ${compactFmt.format(pool.volume24hUsd)}
                      </td>
                      <td className="py-2.5 pr-4 text-white/55">
                        {pool.pythVaults.length > 0
                          ? `${pool.pythVaults.length} ${
                              pool.pythVaults.length === 1 ? "vault" : "vaults"
                            }`
                          : "Shared PDA"}
                      </td>
                      <td className="py-2.5 text-white/55">
                        {pool.lastSyncedAt
                          ? `${formatUtcTime(pool.lastSyncedAt)} UTC`
                          : "Pending"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </section>

      {/* Live Trade Tape */}
      <section className="space-y-4">
        <SectionRule
          index="03"
          title="Live trade tape"
          description="Real-time (~1–2s via Helius Raw Webhook) 7-day rolling feed of individual verified swaps, arbitrage cycles, and intermediate routed hops (independent of the time window above)."
        />
        <div className={panelClass}>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(["", "BUY", "SELL", "ARB", "INTERMEDIATE"] as const).map(
                (kind) => (
                  <button
                    key={kind || "all"}
                    type="button"
                    onClick={() => setKindFilter(kind)}
                    className={`rounded-lg border px-2.5 py-1.5 font-data text-xs transition-colors ${
                      kindFilter === kind
                        ? "border-cyan-300/45 bg-cyan-300/15 text-white"
                        : "border-white/10 bg-white/[0.02] text-white/65 hover:text-white"
                    }`}
                  >
                    {kind === "" ? "All types" : kind}
                  </button>
                ),
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by DEX"
                value={dexFilter}
                onChange={(e) => setDexFilter(e.target.value)}
                className="h-9 rounded-lg border border-white/15 bg-[#241b35] px-3 text-xs text-white"
              >
                <option value="">All venues</option>
                {availableDexOptions.map((dexName) => (
                  <option key={dexName} value={dexName}>
                    {dexName}
                  </option>
                ))}
              </select>

              <Input
                value={traderInput}
                onChange={(e) => setTraderInput(e.target.value)}
                placeholder="Filter wallet address…"
                aria-label="Filter by wallet address"
                className="h-9 w-52 border-white/15 bg-[#241b35] font-data text-xs text-white placeholder:text-white/40"
              />
              {trimmedTrader && (
                <button
                  type="button"
                  onClick={() => setTraderInput("")}
                  className="text-xs text-cyan-200 underline underline-offset-4"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {tradeRows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-left text-xs">
                <thead className="border-b border-white/15 text-white/55">
                  <tr>
                    <th className="px-3 py-3 font-normal">Time · UTC</th>
                    <th className="px-3 py-3 font-normal">Type</th>
                    <th className="px-3 py-3 font-normal">PYTH</th>
                    <th className="px-3 py-3 font-normal">Counter Asset</th>
                    <th className="px-3 py-3 font-normal">Price</th>
                    <th className="px-3 py-3 font-normal">USD</th>
                    <th className="px-3 py-3 font-normal">Venue &amp; Router</th>
                    <th className="px-3 py-3 font-normal">Trader</th>
                    <th className="px-3 py-3 font-normal">Tx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {tradeRows.map((trade) => (
                    <tr
                      key={trade._id}
                      className="transition-colors hover:bg-white/[0.02]"
                    >
                      <td className="px-3 py-3.5 font-data text-white/65">
                        {formatUtcTime(trade.blockTime)}
                      </td>
                      <td className="px-3 py-3.5">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 font-data text-[10px] font-medium ${kindBadgeClass(
                            trade.kind,
                          )}`}
                        >
                          {trade.kind}
                        </span>
                      </td>
                      <td className="px-3 py-3.5 font-data tabular-nums text-white">
                        {formatTokenAmount(trade.pythAmount)}
                      </td>
                      <td className="px-3 py-3.5 font-data tabular-nums text-white/80">
                        {trade.counterAmount > 0
                          ? `${formatTokenAmount(trade.counterAmount)} ${trade.counterSymbol}`
                          : trade.counterSymbol}
                      </td>
                      <td className="px-3 py-3.5 font-data tabular-nums text-white/65">
                        {trade.priceUsd !== null
                          ? `$${priceFmt.format(trade.priceUsd)}`
                          : "—"}
                      </td>
                      <td className="px-3 py-3.5 font-data tabular-nums text-white">
                        {trade.usdValue !== null
                          ? formatUsdAmount(trade.usdValue)
                          : "—"}
                      </td>
                      <td className="px-3 py-3.5 text-white/80">
                        <span>{trade.dex}</span>
                        <span className="ml-1.5 text-white/45">
                          · {trade.router}
                        </span>
                      </td>
                      <td className="px-3 py-3.5 font-data">
                        <a
                          href={`https://solscan.io/account/${trade.trader}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-cyan-200 hover:underline"
                        >
                          {shortAddr(trade.trader)}
                        </a>
                      </td>
                      <td className="px-3 py-3.5 font-data">
                        <div className="flex items-center gap-3">
                          <a
                            href={`https://solscan.io/tx/${trade.signature}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-white/65 hover:text-cyan-200"
                            title="View on Solscan"
                          >
                            {trade.signature.slice(0, 6)}…
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <button
                            type="button"
                            onClick={() => setSelectedTrade(trade)}
                            className="text-cyan-200 underline underline-offset-4"
                          >
                            Inspect
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex min-h-40 items-center justify-center text-sm text-white/55">
              {paginationStatus === "LoadingFirstPage"
                ? "Loading trades…"
                : "No matching trades found."}
            </div>
          )}

          {paginationStatus === "CanLoadMore" && (
            <div className="mt-5 flex justify-center">
              <Button
                variant="outline"
                onClick={() => loadMore(20)}
                className="border-white/15 bg-white/[0.03] text-xs text-white hover:bg-white/10"
              >
                Load more trades
              </Button>
            </div>
          )}
          {paginationStatus === "LoadingMore" && (
            <p className="mt-4 text-center text-xs text-white/55">
              Loading more trades…
            </p>
          )}
        </div>
      </section>

      <TradingMethodology />

      <Dialog
        open={Boolean(selectedTrade)}
        onOpenChange={(open) => {
          if (!open) setSelectedTrade(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto border-white/20 bg-[#241b35] text-white sm:max-w-xl">
          <DialogTitle className="font-display text-xl italic">
            Trade execution details
          </DialogTitle>
          <DialogDescription className="text-white/60">
            Balance-delta classification &amp; on-chain provenance.
          </DialogDescription>
          {selectedTrade && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <div>
                  <span
                    className={`inline-block rounded-md border px-2 py-0.5 font-data text-[10px] font-medium ${kindBadgeClass(
                      selectedTrade.kind,
                    )}`}
                  >
                    {selectedTrade.kind}
                  </span>
                  <p className="mt-2 font-data text-base text-white">
                    {formatTokenAmount(
                      rawToDecimal(selectedTrade.pythAmountRaw, 6),
                    )}{" "}
                    PYTH
                    {selectedTrade.counterAmount > 0 && (
                      <span className="text-white/60">
                        {" "}
                        ↔{" "}
                        {formatTokenAmount(
                          rawToDecimal(
                            selectedTrade.counterAmountRaw,
                            selectedTrade.counterDecimals,
                          ),
                        )}{" "}
                        {selectedTrade.counterSymbol}
                      </span>
                    )}
                  </p>
                </div>
                <div className="text-right font-data">
                  <p className="text-sm text-white">
                    {selectedTrade.usdValue !== null
                      ? formatUsdAmount(selectedTrade.usdValue)
                      : "—"}
                  </p>
                  <p className="text-white/55">
                    {selectedTrade.priceUsd !== null
                      ? `$${priceFmt.format(selectedTrade.priceUsd)} / PYTH`
                      : "Spot price unavailable"}
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-1 gap-2.5 font-data sm:grid-cols-2">
                <div>
                  <dt className="text-white/45">Timestamp (UTC)</dt>
                  <dd className="mt-0.5 text-white">
                    {formatUtcTime(selectedTrade.blockTime)}
                  </dd>
                </div>
                <div>
                  <dt className="text-white/45">Slot</dt>
                  <dd className="mt-0.5 text-white">
                    {numFmt.format(selectedTrade.slot)}
                  </dd>
                </div>
                <div>
                  <dt className="text-white/45">DEX / Venue</dt>
                  <dd className="mt-0.5 text-white">{selectedTrade.dex}</dd>
                </div>
                <div>
                  <dt className="text-white/45">Router / Execution</dt>
                  <dd className="mt-0.5 text-white">{selectedTrade.router}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-white/45">Trader Wallet</dt>
                  <dd className="mt-0.5 break-all">
                    <a
                      href={`https://solscan.io/account/${selectedTrade.trader}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-cyan-200 hover:underline"
                    >
                      {selectedTrade.trader}
                    </a>
                  </dd>
                </div>
                {selectedTrade.feePayer !== selectedTrade.trader && (
                  <div className="sm:col-span-2">
                    <dt className="text-white/45">Fee Payer / Relayer</dt>
                    <dd className="mt-0.5 break-all text-white/80">
                      {selectedTrade.feePayer}
                    </dd>
                  </div>
                )}
                <div className="sm:col-span-2">
                  <dt className="text-white/45">Primary Pool</dt>
                  <dd className="mt-0.5 break-all">
                    <a
                      href={`https://solscan.io/account/${selectedTrade.poolAddress}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-cyan-200 hover:underline"
                    >
                      {selectedTrade.poolAddress}
                    </a>
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-white/45">Signature</dt>
                  <dd className="mt-0.5 break-all">
                    <a
                      href={`https://solscan.io/tx/${selectedTrade.signature}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-cyan-200 hover:underline"
                    >
                      {selectedTrade.signature}
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
