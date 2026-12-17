"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpDown,
  ArrowUpRight,
  ExternalLink,
  History,
  RefreshCw,
  X,
} from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SectionRule } from "@/components/section-rule";
import {
  MaybeTokenIcon,
  TokenIcon,
  TokenUnitLabel,
} from "@/components/token-icon";
import { resolveTradeCounterSymbol } from "@/lib/trading/token-display";
import {
  HOUR_MS,
  rawToDecimal,
  type TradeWindow,
} from "@/lib/trading/constants";
import {
  getKnownWallet,
  type KnownWalletCategory,
} from "@/lib/trading/known-wallets";
import type { TradeKind } from "@/lib/trading/types";
import {
  createInitialLiveStreamState,
  diffTradeRows,
  injectSimulatedTrades,
  pruneFlashingUntil,
  WHALE_THRESHOLD_USD,
  type LiveArrivalEvent,
  type LiveStreamState,
  type LiveTradeRow,
} from "@/lib/trading/live-stream";
import {
  createSimulatedBatch,
  createSimulatedSwap,
  type SimPreset,
} from "@/lib/trading/burst-simulator";
import { LiveRoutingConduit } from "./live-routing-conduit";
import {
  TraderFilterBanner,
  TraderFilterToggleButton,
  toggleTraderSelection,
} from "./trader-filter-controls";
import { TradingMethodology } from "./trading-methodology";

const WINDOWS: Array<{
  id: TradeWindow;
  label: string;
  minElapsedMs: number | null;
}> = [
  { id: "1h", label: "1h", minElapsedMs: null },
  { id: "2h", label: "2h", minElapsedMs: 2 * HOUR_MS },
  { id: "6h", label: "6h", minElapsedMs: 6 * HOUR_MS },
  { id: "12h", label: "12h", minElapsedMs: 12 * HOUR_MS },
  { id: "24h", label: "24h", minElapsedMs: 24 * HOUR_MS },
  { id: "7d", label: "7d", minElapsedMs: 7 * 24 * HOUR_MS },
  { id: "30d", label: "30d", minElapsedMs: 30 * 24 * HOUR_MS },
  { id: "all", label: "All", minElapsedMs: null },
];

const MIN_USD_OPTIONS: Array<{ label: string; value: number | undefined }> = [
  { label: "All", value: undefined },
  { label: "$100+", value: 100 },
  { label: "$1K+", value: 1_000 },
  { label: "$10K+", value: 10_000 },
];

const STALE_SYNC_MS = 75 * 60_000;
const TRADER_DEBOUNCE_MS = 300;
const MAX_SIM_TRADES = 30;

type ChartUnit = "pyth" | "usd";

const numFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const usdFixedFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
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
  if (abs < 0.01) return `$${subCentUsdFmt.format(abs)}`;
  return `$${usdFixedFmt.format(abs)}`;
}

function formatSmartUsd(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "$0";
  if (abs < 0.0001) return "<$0.0001";
  if (abs < 0.01) return `$${subCentUsdFmt.format(abs)}`;
  if (abs < 1_000) return `$${usdFixedFmt.format(abs)}`;
  return `$${compactFmt.format(abs)}`;
}

function formatSignedSmartUsd(value: number): string {
  if (value === 0) return "$0";
  const sign = value > 0 ? "+" : "-";
  return `${sign}${formatSmartUsd(Math.abs(value))}`;
}

function formatChartAxisValue(value: number, unit: ChartUnit): string {
  if (value === 0) return unit === "usd" ? "$0" : "0";
  const sign = value < 0 ? "-" : "";
  const formatted = compactFmt.format(Math.abs(value));
  return unit === "usd" ? `${sign}$${formatted}` : `${sign}${formatted}`;
}

function formatChartTooltipValue(
  value: number,
  unit: ChartUnit,
  signed = false,
): string {
  const sign = signed ? (value > 0 ? "+" : value < 0 ? "-" : "") : "";
  const abs = Math.abs(value);
  if (unit === "usd") {
    if (abs === 0) return "$0";
    if (abs < 0.0001) return `${sign}<$0.0001`;
    if (abs < 0.01) return `${sign}$${subCentUsdFmt.format(abs)}`;
    return `${sign}$${usdFixedFmt.format(abs)}`;
  }
  return `${sign}${formatTokenAmount(abs)} PYTH`;
}

function computeSymmetricAxis(
  maxAbs: number,
  headroom: number,
): { domain: [number, number]; ticks: number[] } {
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

function snapWindowEnd(nowMs: number, win: TradeWindow): number {
  const stepMs = win === "1h" || win === "2h" ? 60_000 : 5 * 60_000;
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

function formatUtcDateWithYear(ms: number): string {
  return new Date(ms).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatUtcFull(ms: number): string {
  return new Date(ms).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatRelativeTime(ms: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return formatUtcTime(ms);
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

function knownWalletBadgeClass(category: KnownWalletCategory): string {
  switch (category) {
    case "pyth":
      return "border-violet-300/45 bg-violet-400/20 text-violet-100";
    case "market-maker":
      return "border-amber-300/35 bg-amber-300/12 text-amber-200";
    case "exchange":
    case "custodian":
      return "border-white/20 bg-white/[0.08] text-white/80";
  }
}

function KnownWalletBadge({ address }: { address: string }) {
  const tag = getKnownWallet(address);
  if (!tag) return null;
  return (
    <span
      title={tag.description}
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-data text-[10px] font-medium leading-none ${knownWalletBadgeClass(
        tag.category,
      )}`}
    >
      {tag.label}
    </span>
  );
}

interface FlowChartPoint {
  time: number;
  buy: number;
  sell: number;
  nonDirectional: number;
  periodNet: number;
  cumulativeNet: number;
}

interface FlowTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: FlowChartPoint }>;
  label?: number | string;
  unit: ChartUnit;
  granularity: "5m" | "1h" | "1d";
  includeNonDirectional: boolean;
}

function FlowChartTooltip({
  active,
  payload,
  label,
  unit,
  granularity,
  includeNonDirectional,
}: FlowTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const ts = typeof label === "number" ? label : point.time;
  const formattedTime =
    granularity === "1d" ? formatUtcDay(ts) : formatUtcTime(ts);

  return (
    <div className="min-w-[200px] rounded-xl border border-white/20 bg-[#241b35]/95 px-3.5 py-2.5 font-data text-xs shadow-xl backdrop-blur">
      <p className="mb-2 border-b border-white/10 pb-1.5 text-[11px] text-white/70">
        {formattedTime} UTC
      </p>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-cyan-200">
            <span className="h-2 w-2 rounded-full bg-cyan-300" />
            Buy
          </span>
          <span className="tabular-nums text-white">
            {formatChartTooltipValue(point.buy, unit)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-rose-300">
            <span className="h-2 w-2 rounded-full bg-rose-300" />
            Sell
          </span>
          <span className="tabular-nums text-white">
            {formatChartTooltipValue(Math.abs(point.sell), unit)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-1.5">
          <span className="text-white/70">Period Net</span>
          <span
            className={`tabular-nums font-medium ${
              point.periodNet >= 0 ? "text-cyan-200" : "text-rose-300"
            }`}
          >
            {formatChartTooltipValue(point.periodNet, unit, true)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-violet-100">
            <span className="h-0.5 w-2.5 rounded-full bg-[#e9d5ff]" />
            Cumulative Net
          </span>
          <span className="tabular-nums font-medium text-[#e9d5ff]">
            {formatChartTooltipValue(point.cumulativeNet, unit, true)}
          </span>
        </div>
        {includeNonDirectional && point.nonDirectional > 0 && (
          <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-1.5">
            <span className="flex items-center gap-1.5 text-violet-200">
              <span className="h-2 w-2 rounded-full bg-violet-300" />
              Arb / Routed
            </span>
            <span className="tabular-nums text-white/85">
              {formatChartTooltipValue(point.nonDirectional, unit)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function formatTraderUsdSub(row: {
  buyPyth: number;
  sellPyth: number;
  netPyth: number;
  usdVolume: number;
}): { text: string; title: string } {
  const totalPyth = row.buyPyth + row.sellPyth;
  if (row.sellPyth === 0) {
    return {
      text: `+${formatSmartUsd(row.usdVolume)} net`,
      title: `Net USD inflow (${formatUsdAmount(row.usdVolume)})`,
    };
  }
  if (row.buyPyth === 0) {
    return {
      text: `-${formatSmartUsd(row.usdVolume)} net`,
      title: `Net USD outflow (${formatUsdAmount(row.usdVolume)})`,
    };
  }
  if (totalPyth > 0) {
    const estNetUsd = (row.netPyth / totalPyth) * row.usdVolume;
    return {
      text: `~${formatSignedSmartUsd(estNetUsd)} net · ${formatSmartUsd(row.usdVolume)} vol`,
      title: `Estimated net USD from avg execution price; total USD volume ${formatUsdAmount(row.usdVolume)}`,
    };
  }
  return {
    text: `${formatSmartUsd(row.usdVolume)} vol`,
    title: `Total USD volume ${formatUsdAmount(row.usdVolume)}`,
  };
}

type TradeRow = LiveTradeRow;

const panelClass =
  "rounded-2xl border border-white/10 bg-white/[0.025] p-5 sm:p-6";

const SIM_INTERVAL_MS: Record<SimPreset, number> = {
  quiet: 4_500,
  burst: 2_600,
  whale: 3_800,
};

function computeDividerNudgePct(usdValue: number | null): number {
  const raw = 1.5 + Math.log10(Math.max(10, usdValue ?? 100)) * 1.15;
  return Math.min(7.5, Math.max(1.8, raw));
}

function matchesTapeFilters(
  trade: TradeRow,
  filters: {
    kindFilter: TradeKind | "";
    dexFilter: string;
    debouncedTrader: string;
    minUsdFilter: number | undefined;
  },
): boolean {
  if (filters.kindFilter && trade.kind !== filters.kindFilter) return false;
  if (filters.dexFilter && trade.dex !== filters.dexFilter) return false;
  if (filters.debouncedTrader && trade.trader !== filters.debouncedTrader) {
    return false;
  }
  if (
    filters.minUsdFilter !== undefined &&
    (trade.usdValue === null || trade.usdValue < filters.minUsdFilter)
  ) {
    return false;
  }
  return true;
}

export function TradingActivityDashboard() {
  const [selectedWindow, setSelectedWindow] = useState<TradeWindow>("all");
  const [hasUserSelectedWindow, setHasUserSelectedWindow] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [includeNonDirectional, setIncludeNonDirectional] = useState(false);
  const [chartUnit, setChartUnit] = useState<ChartUnit>("pyth");
  const [kindFilter, setKindFilter] = useState<TradeKind | "">("");
  const [minUsdFilter, setMinUsdFilter] = useState<number | undefined>(
    undefined,
  );
  const [dexFilter, setDexFilter] = useState("");
  const [traderInput, setTraderInput] = useState("");
  const [debouncedTrader, setDebouncedTrader] = useState("");
  const [traderTab, setTraderTab] = useState<"buyers" | "sellers">("buyers");
  const [selectedTrade, setSelectedTrade] = useState<TradeRow | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [isTriggering, setIsTriggering] = useState(false);
  const [isTabVisible, setIsTabVisible] = useState(true);
  const [showSimControls, setShowSimControls] = useState(
    () => process.env.NODE_ENV !== "production",
  );
  const [simMode, setSimMode] = useState<SimPreset | null>(null);
  const [simTrades, setSimTrades] = useState<TradeRow[]>([]);
  const [latestEvents, setLatestEvents] = useState<LiveArrivalEvent[]>([]);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [dividerNudgePct, setDividerNudgePct] = useState(0);
  const [dividerFlare, setDividerFlare] = useState<"BUY" | "SELL" | null>(null);
  const [impactChip, setImpactChip] = useState<{
    side: "BUY" | "SELL";
    usdValue: number | null;
    pythAmount: number;
    key: number;
  } | null>(null);
  const [pressureOrbs, setPressureOrbs] = useState<
    Array<{ id: number; side: "BUY" | "SELL"; targetPct: number }>
  >([]);
  const [dotPulseKey, setDotPulseKey] = useState(0);
  const tradeTapeSectionRef = useRef<HTMLElement | null>(null);
  const traderInputRef = useRef<HTMLInputElement | null>(null);
  const simSeqRef = useRef(1);
  const orbSeqRef = useRef(1);
  const impactEpochRef = useRef(0);
  const prefersReducedMotionRef = useRef(false);
  const visualBuyPctRef = useRef(50);
  const hasDirectionalFlowRef = useRef(false);
  const pressureTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(
    new Set(),
  );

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
    }, 15_000);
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

  const statusData = useQuery(
    api.pythTrading.status,
    isTabVisible ? {} : "skip",
  );

  const syncState = statusData?.state;
  const trackingSince = syncState?.trackingSince ?? null;
  const elapsedMs =
    trackingSince !== null ? Math.max(0, nowMs - trackingSince) : null;

  const visibleWindows = WINDOWS.filter(
    (w) =>
      w.minElapsedMs === null ||
      (elapsedMs !== null && elapsedMs >= w.minElapsedMs),
  );

  const preferredWindow: TradeWindow =
    !hasUserSelectedWindow && elapsedMs !== null
      ? elapsedMs >= 24 * HOUR_MS
        ? "24h"
        : "all"
      : selectedWindow;

  const activeWindow: TradeWindow = visibleWindows.some(
    (w) => w.id === preferredWindow,
  )
    ? preferredWindow
    : "all";

  const to = snapWindowEnd(nowMs, activeWindow);

  const dashboardSummary = useQuery(
    api.pythTrading.dashboardSummary,
    isTabVisible
      ? {
          window: activeWindow,
          to,
          includeNonDirectional,
        }
      : "skip",
  );
  const overview = dashboardSummary?.overview;
  const breakdown = dashboardSummary?.breakdown;
  const triggerSync = useMutation(api.pythTrading.triggerSync);

  const trimmedTrader = traderInput.trim();
  const activeTrader = debouncedTrader;
  const hasSecondaryTapeFilters = Boolean(
    kindFilter || dexFilter || minUsdFilter !== undefined,
  );

  const applyTraderFilter = (
    trader: string,
    options?: { scrollToTape?: boolean },
  ) => {
    const normalized = trader.trim();
    setTraderInput(normalized);
    setDebouncedTrader(normalized);
    if (options?.scrollToTape) {
      tradeTapeSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }
  };

  const clearTraderFilter = () => {
    setTraderInput("");
    setDebouncedTrader("");
  };

  const clearSecondaryTapeFilters = () => {
    setKindFilter("");
    setDexFilter("");
    setMinUsdFilter(undefined);
  };

  const handleViewAllTransactions = () => {
    clearTraderFilter();
    clearSecondaryTapeFilters();
  };

  const handleToggleTraderFilter = (
    trader: string,
    options?: { scrollToTape?: boolean },
  ) => {
    const next = toggleTraderSelection(activeTrader, trader);
    if (next) {
      applyTraderFilter(next, options);
    } else {
      clearTraderFilter();
    }
  };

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
          ...(minUsdFilter !== undefined ? { minUsd: minUsdFilter } : {}),
        }
      : "skip",
    { initialNumItems: 20 },
  );

  const filterKey = JSON.stringify([
    kindFilter,
    dexFilter,
    debouncedTrader,
    minUsdFilter ?? null,
  ]);
  const [liveStream, setLiveStream] = useState<LiveStreamState>(() =>
    createInitialLiveStreamState(filterKey),
  );
  const liveStreamRef = useRef<LiveStreamState>(liveStream);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const hasSimParam =
      new URLSearchParams(window.location.search).get("sim") === "1";
    if (process.env.NODE_ENV !== "production" || hasSimParam) {
      setShowSimControls(true);
    }
  }, []);

  const clearPressureAnimations = () => {
    for (const timer of pressureTimersRef.current) {
      clearTimeout(timer);
    }
    pressureTimersRef.current.clear();
    setPressureOrbs([]);
    setDividerNudgePct(0);
    setDividerFlare(null);
  };

  const schedulePressureTimer = useCallback((fn: () => void, delayMs: number) => {
    const timer = setTimeout(() => {
      pressureTimersRef.current.delete(timer);
      fn();
    }, delayMs);
    pressureTimersRef.current.add(timer);
    return timer;
  }, []);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      prefersReducedMotionRef.current = mq.matches;
      setPrefersReducedMotion(mq.matches);
      if (mq.matches) {
        clearPressureAnimations();
      }
    };
    update();
    mq.addEventListener("change", update);
    return () => {
      mq.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    if (!isTabVisible) {
      clearPressureAnimations();
    }
  }, [isTabVisible]);

  useEffect(() => {
    const timers = pressureTimersRef.current;
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const emitArrivalFeedback = useCallback(
    (newEvents: LiveArrivalEvent[]) => {
      if (newEvents.length === 0) return;
      setLatestEvents(newEvents);
      setDotPulseKey((k) => k + 1);

      const directionalEvents = newEvents.filter(
        (e) => e.trade.kind === "BUY" || e.trade.kind === "SELL",
      );
      if (directionalEvents.length === 0) return;

      for (const ev of directionalEvents) {
        const side = ev.trade.kind as "BUY" | "SELL";
        schedulePressureTimer(() => {
          const eventSeq = orbSeqRef.current++;
          if (prefersReducedMotionRef.current) {
            const myEpoch = ++impactEpochRef.current;
            setImpactChip({
              side,
              usdValue: ev.trade.usdValue,
              pythAmount: ev.trade.pythAmount,
              key: eventSeq,
            });
            schedulePressureTimer(() => {
              if (impactEpochRef.current === myEpoch) {
                setImpactChip(null);
              }
            }, 1_800);
            return;
          }

          if (!hasDirectionalFlowRef.current) return;

          const targetPct = visualBuyPctRef.current;
          setPressureOrbs((prev) => [
            ...prev.slice(-5),
            { id: eventSeq, side, targetPct },
          ]);
          schedulePressureTimer(() => {
            setPressureOrbs((prev) =>
              prev.filter((item) => item.id !== eventSeq),
            );
          }, 560);

          schedulePressureTimer(() => {
            const myEpoch = ++impactEpochRef.current;
            const nudge = computeDividerNudgePct(ev.trade.usdValue);
            setDividerNudgePct(side === "BUY" ? nudge : -nudge);
            setDividerFlare(side);
            setImpactChip({
              side,
              usdValue: ev.trade.usdValue,
              pythAmount: ev.trade.pythAmount,
              key: eventSeq,
            });

            schedulePressureTimer(() => {
              if (impactEpochRef.current === myEpoch) {
                setDividerNudgePct(0);
                setDividerFlare(null);
              }
            }, 420);

            schedulePressureTimer(() => {
              if (impactEpochRef.current === myEpoch) {
                setImpactChip(null);
              }
            }, 1_800);
          }, 290);
        }, ev.staggerDelayMs);
      }
    },
    [schedulePressureTimer],
  );

  useEffect(() => {
    const { state: nextState, newEvents } = diffTradeRows(
      liveStreamRef.current,
      tradeRows as LiveTradeRow[],
      {
        filterKey,
        isTabVisible,
        nowMs: Date.now(),
      },
    );
    liveStreamRef.current = nextState;
    setLiveStream(nextState);
    emitArrivalFeedback(newEvents);
  }, [tradeRows, filterKey, isTabVisible, emitArrivalFeedback]);

  const hasFlashingRows = Object.keys(liveStream.flashingUntil).length > 0;
  useEffect(() => {
    if (!hasFlashingRows) return;
    const timer = setInterval(() => {
      const pruned = pruneFlashingUntil(
        liveStreamRef.current.flashingUntil,
        Date.now(),
      );
      if (
        Object.keys(pruned).length !==
        Object.keys(liveStreamRef.current.flashingUntil).length
      ) {
        const next = { ...liveStreamRef.current, flashingUntil: pruned };
        liveStreamRef.current = next;
        setLiveStream(next);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [hasFlashingRows]);

  const triggerSimulatedBatch = (preset: SimPreset) => {
    const now = Date.now();
    const baseSlot =
      liveStreamRef.current.latestSlot ?? tradeRows[0]?.slot ?? 312_000_000;
    const basePriceUsd =
      syncState?.latestPriceUsd ??
      tradeRows.find((t) => t.priceUsd !== null)?.priceUsd ??
      undefined;
    const batch = createSimulatedBatch(preset, {
      seqStart: simSeqRef.current,
      nowMs: now,
      baseSlot,
      basePriceUsd,
    });
    simSeqRef.current += batch.length;
    setSimTrades((prev) => [...batch, ...prev].slice(0, MAX_SIM_TRADES));
    const { state: nextState, newEvents } = injectSimulatedTrades(
      liveStreamRef.current,
      batch,
      now,
    );
    liveStreamRef.current = nextState;
    setLiveStream(nextState);
    emitArrivalFeedback(newEvents);
  };

  useEffect(() => {
    if (!simMode || !isTabVisible) return;
    const timer = setInterval(() => {
      triggerSimulatedBatch(simMode);
    }, SIM_INTERVAL_MS[simMode]);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simMode, isTabVisible]);

  const handleInjectSingleSwap = (side: "BUY" | "SELL") => {
    const now = Date.now();
    const baseSlot =
      liveStreamRef.current.latestSlot ?? tradeRows[0]?.slot ?? 312_000_000;
    const basePriceUsd =
      syncState?.latestPriceUsd ??
      tradeRows.find((t) => t.priceUsd !== null)?.priceUsd ??
      undefined;
    const swap = createSimulatedSwap(side, {
      seq: simSeqRef.current,
      nowMs: now,
      baseSlot,
      basePriceUsd,
    });
    simSeqRef.current += 1;
    setSimTrades((prev) => [swap, ...prev].slice(0, MAX_SIM_TRADES));
    const { state: nextState, newEvents } = injectSimulatedTrades(
      liveStreamRef.current,
      [swap],
      now,
    );
    liveStreamRef.current = nextState;
    setLiveStream(nextState);
    emitArrivalFeedback(newEvents);
  };

  const handleToggleAutoSim = (preset: "burst" | "whale") => {
    if (simMode === preset) {
      setSimMode(null);
      return;
    }
    setSimMode(preset);
    triggerSimulatedBatch(preset);
  };

  const handleStopSim = () => {
    setSimMode(null);
    setSimTrades([]);
    setLatestEvents([]);
    setImpactChip(null);
    clearPressureAnimations();
    const { state: resetState } = diffTradeRows(
      createInitialLiveStreamState(filterKey),
      tradeRows as LiveTradeRow[],
      {
        filterKey,
        isTabVisible,
        nowMs: Date.now(),
      },
    );
    liveStreamRef.current = resetState;
    setLiveStream(resetState);
  };

  const handleSelectConduitDex = (dexName: string) => {
    setDexFilter((prev) => (prev === dexName ? "" : dexName));
    tradeTapeSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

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
  const nonDirectionalUsd =
    (summary?.arbUsd ?? 0) + (summary?.intermediateUsd ?? 0);
  const displayedUsd = includeNonDirectional
    ? directionalUsd + nonDirectionalUsd
    : directionalUsd;
  const directionalCount = (summary?.buyCount ?? 0) + (summary?.sellCount ?? 0);
  const nonDirectionalCount =
    (summary?.arbCount ?? 0) + (summary?.intermediateCount ?? 0);
  const displayedCount = includeNonDirectional
    ? directionalCount + nonDirectionalCount
    : directionalCount;
  const netUsd = summary ? summary.buyUsd - summary.sellUsd : 0;

  const totalDirectionalPyth =
    (summary?.buyPyth ?? 0) + (summary?.sellPyth ?? 0);
  const hasDirectionalFlow = Boolean(summary && totalDirectionalPyth > 0);
  const buyPressurePct = hasDirectionalFlow
    ? (summary!.buyPyth / totalDirectionalPyth) * 100
    : 0;
  const sellPressurePct = hasDirectionalFlow ? 100 - buyPressurePct : 0;
  const visualBuyPct = hasDirectionalFlow
    ? Math.min(96, Math.max(4, buyPressurePct + dividerNudgePct))
    : 0;
  const visualSellPct = hasDirectionalFlow ? 100 - visualBuyPct : 0;
  visualBuyPctRef.current = visualBuyPct;
  hasDirectionalFlowRef.current = hasDirectionalFlow;

  const chartData: FlowChartPoint[] = (() => {
    let runningNet = 0;
    return (overview?.series ?? []).map((point) => {
      const buyVal = chartUnit === "usd" ? point.buyUsd : point.buyPyth;
      const sellVal = chartUnit === "usd" ? point.sellUsd : point.sellPyth;
      const nonDirVal = includeNonDirectional
        ? chartUnit === "usd"
          ? point.arbUsd + point.intermediateUsd
          : point.arbPyth + point.intermediatePyth
        : 0;
      const periodNet = buyVal - sellVal;
      runningNet += periodNet;
      return {
        time: point.time,
        buy: buyVal,
        sell: -sellVal,
        nonDirectional: nonDirVal,
        periodNet,
        cumulativeNet: runningNet,
      };
    });
  })();

  const flowMax = chartData.reduce(
    (acc, d) => Math.max(acc, d.buy, Math.abs(d.sell), d.nonDirectional),
    0,
  );
  const flowAxis = computeSymmetricAxis(flowMax, 1.12);
  const cumMax = chartData.reduce(
    (acc, d) => Math.max(acc, Math.abs(d.cumulativeNet)),
    0,
  );
  const cumAxis = computeSymmetricAxis(cumMax, 1.15);

  const availableDexOptions = Array.from(
    new Set([
      ...(dexFilter ? [dexFilter] : []),
      ...(breakdown?.venues.map((v) => v.name) ?? []),
      ...(statusData?.pools.map((p) =>
        [p.dex, p.poolType].filter(Boolean).join(" "),
      ) ?? []),
    ]),
  ).sort();

  const metrics: Array<{
    label: string;
    value: string;
    sub: string;
    icon: typeof Activity;
    color: string;
    tokenSymbol?: "PYTH";
  }> = [
    {
      label: "PYTH Bought",
      value: summary ? `${compactFmt.format(summary.buyPyth)}` : "—",
      sub: summary
        ? `${formatSmartUsd(summary.buyUsd)} · ${numFmt.format(summary.buyCount)} ${summary.buyCount === 1 ? "buy" : "buys"}`
        : "Loading…",
      icon: ArrowDownLeft,
      color: "text-cyan-200",
      tokenSymbol: "PYTH",
    },
    {
      label: "PYTH Sold",
      value: summary ? `${compactFmt.format(summary.sellPyth)}` : "—",
      sub: summary
        ? `${formatSmartUsd(summary.sellUsd)} · ${numFmt.format(summary.sellCount)} ${summary.sellCount === 1 ? "sell" : "sells"}`
        : "Loading…",
      icon: ArrowUpRight,
      color: "text-rose-300",
      tokenSymbol: "PYTH",
    },
    {
      label: "Net PYTH Flow",
      value: summary
        ? `${summary.netPyth > 0 ? "+" : ""}${compactFmt.format(summary.netPyth)}`
        : "—",
      sub: summary ? `${formatSignedSmartUsd(netUsd)} net` : "Loading…",
      icon: ArrowUpDown,
      color:
        !summary || summary.netPyth === 0
          ? "text-white"
          : summary.netPyth > 0
            ? "text-cyan-200"
            : "text-rose-300",
      tokenSymbol: "PYTH",
    },
    {
      label: includeNonDirectional
        ? "Total USD Volume"
        : "Directional USD Volume",
      value: summary ? formatSmartUsd(displayedUsd) : "—",
      sub: summary
        ? `${numFmt.format(displayedCount)} ${displayedCount === 1 ? "trade" : "trades"}${
            !includeNonDirectional && nonDirectionalCount > 0
              ? ` · ${numFmt.format(nonDirectionalCount)} arb/hop hidden`
              : ""
          }`
        : "Loading…",
      icon: Activity,
      color: "text-violet-200",
    },
  ];

  const filteredSimTrades =
    simTrades.length > 0
      ? simTrades.filter((trade) =>
          matchesTapeFilters(trade, {
            kindFilter,
            dexFilter,
            debouncedTrader,
            minUsdFilter,
          }),
        )
      : [];
  const displayedTradeRows: TradeRow[] =
    filteredSimTrades.length > 0
      ? [...filteredSimTrades, ...(tradeRows as TradeRow[])]
      : (tradeRows as TradeRow[]);

  const isTapeUnfiltered =
    !kindFilter &&
    !dexFilter &&
    !debouncedTrader &&
    minUsdFilter === undefined;
  const latestTapeTrade = isTapeUnfiltered ? tradeRows[0] : undefined;
  const latestTapePricedTrade = isTapeUnfiltered
    ? tradeRows.find((t) => t.priceUsd !== null)
    : undefined;
  const latestPriceUsd =
    latestTapePricedTrade &&
    latestTapePricedTrade.priceUsd !== null &&
    latestTapePricedTrade.blockTime >= (syncState?.lastTradeAt ?? 0)
      ? latestTapePricedTrade.priceUsd
      : (syncState?.latestPriceUsd ?? latestTapePricedTrade?.priceUsd ?? null);
  const displaySlot = liveStream.latestSlot ?? latestTapeTrade?.slot ?? null;
  const displayIngestLagMs = liveStream.latestIngestLagMs;
  const lastNotableFlow = liveStream.lastNotableFlow;
  const lastTradeCandidates = [
    syncState?.lastTradeAt ?? null,
    syncState?.lastWebhookReceivedAt ?? null,
    latestTapeTrade?.blockTime ?? null,
  ].filter((v): v is number => v !== null);
  const lastTradeAt =
    lastTradeCandidates.length > 0 ? Math.max(...lastTradeCandidates) : null;

  const latestActivityAt =
    syncState &&
    (syncState.lastSyncAt !== null || syncState.lastWebhookReceivedAt !== null)
      ? Math.max(syncState.lastSyncAt ?? 0, syncState.lastWebhookReceivedAt ?? 0)
      : null;
  const syncAgeMs =
    latestActivityAt !== null ? Math.max(0, nowMs - latestActivityAt) : null;
  const syncStale = syncAgeMs !== null && syncAgeMs > STALE_SYNC_MS;
  const syncHealthy = syncState?.lastSyncStatus === "ok" && !syncStale;

  const isPartialWindow =
    activeWindow === "1h" && elapsedMs !== null && elapsedMs < HOUR_MS;

  const statusTooltip =
    syncState === undefined
      ? "Connecting to live Solana trade stream"
      : syncHealthy
        ? `Helius live webhook + 60m/120m reconciliation active · ${numFmt.format(syncState.totalTradesStored)} trades indexed`
        : syncState.lastSyncStatus === "error"
          ? `Sync warning: ${syncState.lastSyncError ?? "retrying"}`
          : syncStale && syncAgeMs !== null
            ? `Stream paused or stale (${Math.floor(syncAgeMs / 60_000)}m since last update) · ${numFmt.format(syncState.totalTradesStored)} trades indexed`
            : "Awaiting first sync";

  return (
    <div className="space-y-8">
      {/* Live Market Pulse Strip & Controls */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs text-white/75 sm:px-5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span
              title={statusTooltip}
              className="inline-flex items-center gap-2 font-medium"
            >
              <span className="relative flex h-2 w-2" aria-hidden>
                {dotPulseKey > 0 && (
                  <span
                    key={dotPulseKey}
                    className="pyth-dot-hit absolute inline-flex h-full w-full rounded-full bg-cyan-300/70"
                  />
                )}
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full ${
                    syncState === undefined
                      ? "bg-white/40"
                      : syncHealthy
                        ? "bg-cyan-300"
                        : "bg-amber-300"
                  }`}
                />
              </span>
              <span
                className={
                  syncState === undefined
                    ? "text-white/65"
                    : syncHealthy
                      ? "text-cyan-200"
                      : "text-amber-200"
                }
              >
                {syncState === undefined
                  ? "Connecting…"
                  : syncHealthy
                    ? "Live"
                    : syncState.lastSyncStatus === "error"
                      ? "Degraded"
                      : "Paused"}
              </span>
            </span>

            {(simMode !== null || simTrades.length > 0) && (
              <span className="rounded-md border border-amber-300/40 bg-amber-300/15 px-1.5 py-0.5 font-data text-[10px] font-medium uppercase tracking-wider text-amber-200">
                SIM
              </span>
            )}

            {latestPriceUsd !== null && (
              <>
                <span aria-hidden className="hidden text-white/25 sm:inline">
                  ·
                </span>
                <span
                  className="inline-flex items-center gap-1.5 font-data text-white/60"
                  title="Most recent observed Solana DEX swap execution price"
                >
                  <TokenIcon symbol="PYTH" size={14} />
                  <span>
                    PYTH DEX{" "}
                    <span className="font-medium tabular-nums text-white">
                      ${priceFmt.format(latestPriceUsd)}
                    </span>
                  </span>
                </span>
              </>
            )}

            {displaySlot !== null && (
              <>
                <span aria-hidden className="hidden text-white/25 sm:inline">
                  ·
                </span>
                <span
                  className="font-data tabular-nums text-white/60"
                  title="Most recent finalized Solana slot observed"
                >
                  Slot{" "}
                  <span className="text-white/90">
                    #{numFmt.format(displaySlot)}
                  </span>
                </span>
              </>
            )}

            {displayIngestLagMs !== null && (
              <span
                className="rounded-md border border-cyan-300/25 bg-cyan-300/10 px-1.5 py-0.5 font-data text-[10px] tabular-nums text-cyan-200"
                title="Solana block finalization to screen delivery latency (server-measured UTC)"
              >
                ~{(displayIngestLagMs / 1000).toFixed(1)}s from chain
              </span>
            )}

            {trackingSince !== null && (
              <>
                <span aria-hidden className="hidden text-white/25 sm:inline">
                  ·
                </span>
                <span
                  className="font-data text-white/60"
                  title={`Earliest indexed activity: ${formatUtcFull(trackingSince)} UTC`}
                >
                  Tracking since{" "}
                  <span className="text-white/90">
                    {formatUtcDateWithYear(trackingSince)}
                  </span>
                </span>
              </>
            )}

            <span aria-hidden className="hidden text-white/25 sm:inline">
              ·
            </span>
            <span
              className="font-data text-white/60"
              title={`${numFmt.format(syncState?.totalTradesStored ?? 0)} total trades indexed across active Solana pools`}
            >
              {syncState?.trackedPoolCount ?? 0} pools
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 font-data text-[11px] text-white/55">
            {showSimControls && (
              <div
                className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-white/15 bg-[#1a1328]/80 px-1.5 py-0.5 font-data text-[10px]"
                role="group"
                aria-label="Top strip live simulator"
              >
                <span className="px-1 text-white/50">Dev Test:</span>
                <button
                  type="button"
                  onClick={() => handleInjectSingleSwap("BUY")}
                  className="rounded px-1.5 py-0.5 text-cyan-200 transition-colors hover:bg-cyan-300/15"
                >
                  +Buy
                </button>
                <button
                  type="button"
                  onClick={() => handleInjectSingleSwap("SELL")}
                  className="rounded px-1.5 py-0.5 text-rose-200 transition-colors hover:bg-rose-300/15"
                >
                  +Sell
                </button>
                {(
                  [
                    { id: "burst", label: "Burst" },
                    { id: "whale", label: "Whale" },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleToggleAutoSim(preset.id)}
                    aria-pressed={simMode === preset.id}
                    className={`rounded px-1.5 py-0.5 transition-colors ${
                      simMode === preset.id
                        ? "bg-amber-300/25 text-amber-100"
                        : "text-white/65 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                {(simMode !== null || simTrades.length > 0) && (
                  <button
                    type="button"
                    onClick={handleStopSim}
                    className="rounded px-1.5 py-0.5 text-rose-200 transition-colors hover:bg-rose-300/20"
                  >
                    Stop
                  </button>
                )}
              </div>
            )}
            {lastNotableFlow && (
              <button
                type="button"
                onClick={() =>
                  applyTraderFilter(lastNotableFlow.trader, {
                    scrollToTape: true,
                  })
                }
                title={`Filter tape for ${lastNotableFlow.knownWalletLabel ?? shortAddr(lastNotableFlow.trader)}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-300/10 px-2 py-0.5 text-[10px] text-amber-100 transition-colors hover:bg-amber-300/20"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full bg-amber-300"
                  aria-hidden
                />
                <span>
                  {lastNotableFlow.knownWalletLabel ?? "Whale"} ·{" "}
                  {lastNotableFlow.kind}{" "}
                  {lastNotableFlow.usdValue !== null
                    ? formatSmartUsd(lastNotableFlow.usdValue)
                    : `${compactFmt.format(lastNotableFlow.pythAmount)} PYTH`}
                </span>
              </button>
            )}
            {syncMessage && <span className="text-cyan-200">{syncMessage}</span>}
            {lastTradeAt !== null && (
              <span title={`${formatUtcFull(lastTradeAt)} UTC`}>
                Last trade{" "}
                <span className="text-white/85">
                  {formatRelativeTime(lastTradeAt, nowMs)}
                </span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className="flex flex-wrap gap-1 rounded-xl border border-white/15 bg-white/[0.025] p-1"
              role="group"
              aria-label="Time window"
            >
              {visibleWindows.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => {
                    setHasUserSelectedWindow(true);
                    setSelectedWindow(w.id);
                  }}
                  aria-pressed={activeWindow === w.id}
                  className={`rounded-lg px-3 py-1.5 font-data text-xs font-medium transition-colors ${
                    activeWindow === w.id
                      ? "bg-white/15 text-white"
                      : "text-white/65 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>

            {isPartialWindow && trackingSince !== null && (
              <span
                title={`The ${activeWindow} window starts before tracking began on ${formatUtcDateWithYear(trackingSince)} UTC. Totals reflect indexed data since that date.`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-1.5 font-data text-[11px] text-amber-200"
              >
                <span
                  aria-hidden
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300"
                />
                Partial window · tracking since{" "}
                {formatUtcDateWithYear(trackingSince)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex gap-1 rounded-xl border border-white/15 bg-white/[0.025] p-1"
              role="group"
              aria-label="Trade classification scope"
            >
              <button
                type="button"
                onClick={() => setIncludeNonDirectional(false)}
                aria-pressed={!includeNonDirectional}
                title="Excludes MEV arbitrage & multi-hop routing to isolate real buyer/seller demand"
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  !includeNonDirectional
                    ? "bg-cyan-300/20 text-cyan-100"
                    : "text-white/65 hover:bg-white/5 hover:text-white"
                }`}
              >
                Directional only
              </button>
              <button
                type="button"
                onClick={() => setIncludeNonDirectional(true)}
                aria-pressed={includeNonDirectional}
                title="Includes atomic MEV arbitrage and multi-hop routed volume alongside directional buys and sells"
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  includeNonDirectional
                    ? "bg-violet-300/20 text-violet-100"
                    : "text-white/65 hover:bg-white/5 hover:text-white"
                }`}
              >
                Include Arb &amp; Routed
              </button>
            </div>

            <Button
              variant="outline"
              size="icon"
              onClick={handleManualSync}
              disabled={isTriggering}
              aria-label="Refresh activity"
              title="Force sync check"
              className="h-9 w-9 rounded-xl border-white/15 bg-white/[0.03] text-white/70 hover:bg-white/10 hover:text-white"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isTriggering ? "animate-spin" : ""}`}
              />
            </Button>
          </div>
        </div>
      </div>

      {/* KPI Grid & Buy vs Sell Pressure Bar */}
      <div className="space-y-3">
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
                className={`mt-3 flex items-center gap-2 font-data text-2xl font-medium tracking-tight tabular-nums sm:text-3xl ${m.color}`}
              >
                {m.tokenSymbol && <TokenIcon symbol={m.tokenSymbol} size={20} />}
                <span>{m.value}</span>
              </p>
              <p className="mt-1.5 font-data text-[11px] tabular-nums text-white/55">
                {m.sub}
              </p>
            </div>
          ))}
        </div>

        {/* Buy vs Sell Pressure Split Bar */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.025] px-4 py-3.5 sm:px-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-data text-xs">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-cyan-300" aria-hidden />
              <span className="font-medium tabular-nums text-cyan-200">
                {hasDirectionalFlow
                  ? `${buyPressurePct.toFixed(1)}% Buy`
                  : "0% Buy"}
              </span>
              {summary && (
                <span className="text-[11px] text-white/50">
                  {numFmt.format(summary.buyCount)}{" "}
                  {summary.buyCount === 1 ? "buy" : "buys"}
                </span>
              )}
            </div>

            <div
              className={
                liveStream.sessionCount > 0 || impactChip
                  ? "order-3 flex w-full flex-wrap items-center justify-center gap-2 sm:order-none sm:w-auto"
                  : "hidden items-center gap-2 sm:inline-flex"
              }
            >
              <span className="hidden text-[10px] uppercase tracking-[0.2em] text-white/45 sm:inline">
                Buy vs Sell Pressure
              </span>
              {liveStream.sessionCount > 0 && (
                <span
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] tabular-nums ${
                    liveStream.sessionDeltaPyth >= 0
                      ? "border-cyan-300/30 bg-cyan-300/10 text-cyan-200"
                      : "border-rose-300/30 bg-rose-300/10 text-rose-200"
                  }`}
                >
                  Session:{" "}
                  {liveStream.sessionDeltaPyth >= 0 ? "+" : "-"}
                  {compactFmt.format(Math.abs(liveStream.sessionDeltaPyth))} PYTH
                </span>
              )}
              {impactChip && (
                <span
                  key={impactChip.key}
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                    impactChip.side === "BUY"
                      ? "border-cyan-300/45 bg-cyan-300/15 text-cyan-100"
                      : "border-rose-300/45 bg-rose-300/15 text-rose-100"
                  }`}
                >
                  {impactChip.side === "BUY"
                    ? `Buy ${impactChip.usdValue !== null ? formatSmartUsd(impactChip.usdValue) : `${compactFmt.format(impactChip.pythAmount)} PYTH`} →`
                    : `← Sell ${impactChip.usdValue !== null ? formatSmartUsd(impactChip.usdValue) : `${compactFmt.format(impactChip.pythAmount)} PYTH`}`}
                </span>
              )}
            </div>

            <div className="ml-auto flex items-center gap-2 sm:ml-0">
              {summary && (
                <span className="text-[11px] text-white/50">
                  {numFmt.format(summary.sellCount)}{" "}
                  {summary.sellCount === 1 ? "sell" : "sells"}
                </span>
              )}
              <span className="font-medium tabular-nums text-rose-300">
                {hasDirectionalFlow
                  ? `${sellPressurePct.toFixed(1)}% Sell`
                  : "0% Sell"}
              </span>
              <span className="h-2 w-2 rounded-full bg-rose-300" aria-hidden />
            </div>
          </div>

          <div
            className="relative flex h-3 w-full items-center"
            role="img"
            aria-label={
              hasDirectionalFlow
                ? `Buy pressure ${buyPressurePct.toFixed(1)} percent versus sell pressure ${sellPressurePct.toFixed(1)} percent`
                : "No directional buy or sell flow in selected window"
            }
          >
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/10">
              {hasDirectionalFlow && (
                <>
                  <div
                    className="absolute inset-y-0 left-0 w-full origin-left transition-transform duration-500 ease-out"
                    style={{
                      transform: `scaleX(${visualBuyPct / 100})`,
                      background: "linear-gradient(90deg, #22d3ee, #67e8f9)",
                    }}
                  />
                  <div
                    className="absolute inset-y-0 right-0 w-full origin-right transition-transform duration-500 ease-out"
                    style={{
                      transform: `scaleX(${visualSellPct / 100})`,
                      background: "linear-gradient(90deg, #fda4af, #fb7185)",
                    }}
                  />
                </>
              )}
            </div>

            {hasDirectionalFlow && buyPressurePct > 0 && sellPressurePct > 0 && (
              <div
                aria-hidden
                className={`pointer-events-none absolute top-1/2 z-10 h-4 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-[left,background-color,box-shadow,transform] duration-500 ease-out ${
                  dividerFlare === "BUY"
                    ? "scale-y-125 bg-cyan-100 shadow-[0_0_16px_4px_rgba(103,232,249,0.95)]"
                    : dividerFlare === "SELL"
                      ? "scale-y-125 bg-rose-100 shadow-[0_0_16px_4px_rgba(253,164,175,0.95)]"
                      : "bg-white/90 shadow-[0_0_8px_rgba(255,255,255,0.5)]"
                }`}
                style={{ left: `${visualBuyPct}%` }}
              />
            )}

            {hasDirectionalFlow &&
              !prefersReducedMotion &&
              pressureOrbs.map((orb) => (
                <div
                  key={orb.id}
                  aria-hidden
                  onAnimationEnd={() =>
                    setPressureOrbs((prev) =>
                      prev.filter((item) => item.id !== orb.id),
                    )
                  }
                  style={
                    {
                      "--shot-target": `${orb.targetPct}%`,
                    } as CSSProperties
                  }
                  className={`pointer-events-none absolute top-1/2 z-20 ${
                    orb.side === "BUY" ? "pyth-orb-buy" : "pyth-orb-sell"
                  }`}
                >
                  <span
                    className={`absolute top-1/2 h-[3px] w-14 -translate-y-1/2 rounded-full ${
                      orb.side === "BUY"
                        ? "right-1/2 bg-gradient-to-r from-transparent via-cyan-300/80 to-white"
                        : "left-1/2 bg-gradient-to-l from-transparent via-rose-300/80 to-white"
                    }`}
                  />
                  <span
                    className={`relative block h-3 w-3 rounded-full ${
                      orb.side === "BUY"
                        ? "bg-cyan-100 shadow-[0_0_14px_4px_rgba(103,232,249,0.95)]"
                        : "bg-rose-100 shadow-[0_0_14px_4px_rgba(253,164,175,0.95)]"
                    }`}
                  />
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Flow Chart */}
      <section className="space-y-4">
        <SectionRule
          index="01"
          title="Buy and sell flow"
          description="Executed $PYTH volume across tracked Solana DEX pools. Buys plot above zero, sells plot below, and the cumulative net line tracks running net flow across the window."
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
              · UTC · Live · Real-time overlay
              {isPartialWindow && trackingSince !== null
                ? ` · partial since ${formatUtcDateWithYear(trackingSince)}`
                : ""}
              {overview?.truncated ? " · bounded to latest 2,000 trades" : ""}
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <div className="flex flex-wrap items-center gap-4 text-xs text-white/75">
                <span className="flex items-center gap-1.5 text-cyan-200">
                  <span className="h-2 w-2 rounded-full bg-cyan-300" />
                  Buys
                </span>
                <span className="flex items-center gap-1.5 text-rose-300">
                  <span className="h-2 w-2 rounded-full bg-rose-300" />
                  Sells
                </span>
                <span className="flex items-center gap-1.5 text-[#e9d5ff]">
                  <span
                    className="inline-block h-[2px] w-3.5 rounded-full"
                    style={{ backgroundColor: "#e9d5ff" }}
                    aria-hidden
                  />
                  Cumulative Net
                </span>
                {includeNonDirectional && (
                  <span className="flex items-center gap-1.5 text-violet-200">
                    <span className="h-2 w-2 rounded-full bg-violet-300" />
                    Arb / Routed
                  </span>
                )}
              </div>

              <div
                className="flex gap-0.5 rounded-lg border border-white/15 bg-white/[0.025] p-0.5"
                role="group"
                aria-label="Flow chart unit"
              >
                {(
                  [
                    { id: "pyth", label: "PYTH" },
                    { id: "usd", label: "USD" },
                  ] as const
                ).map((unitOption) => (
                  <button
                    key={unitOption.id}
                    type="button"
                    onClick={() => setChartUnit(unitOption.id)}
                    aria-pressed={chartUnit === unitOption.id}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-data text-[11px] font-medium transition-colors ${
                      chartUnit === unitOption.id
                        ? "bg-white/15 text-white"
                        : "text-white/60 hover:text-white"
                    }`}
                  >
                    {unitOption.id === "pyth" && (
                      <TokenIcon symbol="PYTH" size={13} />
                    )}
                    <span>{unitOption.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {chartData.length > 0 && chartUnit === "pyth" && (
            <TokenUnitLabel symbol="PYTH" />
          )}

          {chartData.length > 0 ? (
            <div className="h-64 w-full sm:h-72">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <ComposedChart
                  data={chartData}
                  stackOffset="sign"
                  margin={{ top: 6, right: 6, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    vertical={false}
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <ReferenceLine
                    yAxisId="flow"
                    y={0}
                    stroke="rgba(255,255,255,0.38)"
                  />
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
                    yAxisId="flow"
                    domain={flowAxis.domain}
                    ticks={flowAxis.ticks}
                    tickFormatter={(v) =>
                      formatChartAxisValue(Number(v), chartUnit)
                    }
                    tick={{ fill: "#b8b4c6", fontSize: 11 }}
                    width={58}
                  />
                  <YAxis
                    yAxisId="cumulative"
                    orientation="right"
                    domain={cumAxis.domain}
                    ticks={cumAxis.ticks}
                    tickFormatter={(v) =>
                      formatChartAxisValue(Number(v), chartUnit)
                    }
                    tick={{ fill: "#d8c7f7", fontSize: 11 }}
                    width={58}
                  />
                  <Tooltip
                    content={
                      <FlowChartTooltip
                        unit={chartUnit}
                        granularity={overview?.granularity ?? "1h"}
                        includeNonDirectional={includeNonDirectional}
                      />
                    }
                  />
                  <Bar
                    yAxisId="flow"
                    name={chartUnit === "usd" ? "Bought USD" : "Bought PYTH"}
                    dataKey="buy"
                    stackId="directional"
                    fill="#67e8f9"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Bar
                    yAxisId="flow"
                    name={chartUnit === "usd" ? "Sold USD" : "Sold PYTH"}
                    dataKey="sell"
                    stackId="directional"
                    fill="#fda4af"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                  {includeNonDirectional && (
                    <Bar
                      yAxisId="flow"
                      name={
                        chartUnit === "usd"
                          ? "Arb & Routed USD"
                          : "Arb & Routed PYTH"
                      }
                      dataKey="nonDirectional"
                      fill="#c4b5fd"
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                    />
                  )}
                  <Line
                    yAxisId="cumulative"
                    type="monotone"
                    dataKey="cumulativeNet"
                    name="Cumulative Net"
                    stroke="#e9d5ff"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{
                      r: 4,
                      fill: "#e9d5ff",
                      stroke: "#241b35",
                      strokeWidth: 2,
                    }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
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
          description="Live Solana liquidity routing, top net directional traders, and active pools discovered for $PYTH."
        />
        <LiveRoutingConduit
          trades={displayedTradeRows}
          venues={breakdown?.venues ?? []}
          routers={breakdown?.routers ?? []}
          latestPriceUsd={latestPriceUsd}
          recentArrivals={liveStream.recentArrivals}
          latestEvents={latestEvents}
          sessionDeltaPyth={liveStream.sessionDeltaPyth}
          sessionCount={liveStream.sessionCount}
          lastNotableFlow={lastNotableFlow}
          activeDexFilter={dexFilter}
          onSelectDex={handleSelectConduitDex}
          isTabVisible={isTabVisible}
          simMode={simMode}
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
                      ? activeWindow === "1h" || activeWindow === "2h"
                        ? " · exact · live"
                        : " · exact rollup + live overlay"
                      : " · live overlay"}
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
                ).map((row, idx) => {
                  const usdSub = formatTraderUsdSub(row);
                  return (
                    <div
                      key={row.trader}
                      className="flex items-center justify-between gap-3 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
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
                          <KnownWalletBadge address={row.trader} />
                          <button
                            type="button"
                            onClick={() =>
                              handleToggleTraderFilter(row.trader, {
                                scrollToTape: true,
                              })
                            }
                            aria-pressed={activeTrader === row.trader}
                            title={
                              activeTrader === row.trader
                                ? `Clear trader filter (${row.trader})`
                                : `View all transactions for ${row.trader}`
                            }
                            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                              activeTrader === row.trader
                                ? "border-cyan-300/45 bg-cyan-300/15 text-cyan-200"
                                : "border-white/15 text-white/65 hover:border-cyan-300/40 hover:text-white"
                            }`}
                          >
                            {activeTrader === row.trader ? (
                              <>
                                <X className="h-2.5 w-2.5" aria-hidden />
                                Filtered
                              </>
                            ) : (
                              <>
                                <History className="h-2.5 w-2.5" aria-hidden />
                                Filter
                              </>
                            )}
                          </button>
                        </div>
                        <p className="mt-1 font-data text-[11px] text-white/50">
                          Bought {compactFmt.format(row.buyPyth)} · Sold{" "}
                          {compactFmt.format(row.sellPyth)} ·{" "}
                          {numFmt.format(row.tradeCount)}{" "}
                          {row.tradeCount === 1 ? "trade" : "trades"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right font-data">
                        <p
                          className={`font-medium tabular-nums ${
                            row.netPyth >= 0 ? "text-cyan-200" : "text-rose-300"
                          }`}
                        >
                          {row.netPyth >= 0 ? "+" : ""}
                          {compactFmt.format(row.netPyth)} PYTH
                        </p>
                        <p
                          className="text-[11px] tabular-nums text-white/55"
                          title={usdSub.title}
                        >
                          {usdSub.text}
                        </p>
                      </div>
                    </div>
                  );
                })}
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
                : " · live overlay"}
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
                          {numFmt.format(venue.tradeCount)}{" "}
                          {venue.tradeCount === 1 ? "trade" : "trades"}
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
                          {r.name} · {r.tradeCount} (
                          {compactFmt.format(r.pythVolume)} PYTH)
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
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center -space-x-1">
                            <TokenIcon symbol="PYTH" size={14} />
                            <MaybeTokenIcon
                              symbol={pool.quoteSymbol}
                              size={14}
                              fallback
                              className="ring-1 ring-[#241b35]"
                            />
                          </span>
                          <span>PYTH/{pool.quoteSymbol}</span>
                        </span>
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
      <section ref={tradeTapeSectionRef} className="scroll-mt-24 space-y-4">
        <SectionRule
          index="03"
          title="Live trade tape"
          description="Real-time 7-day rolling feed of verified Solana swaps, arbitrage cycles, and intermediate routed hops (independent of the time window above)."
        />
        <div className={panelClass}>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by trade type">
                {(["", "BUY", "SELL", "ARB", "INTERMEDIATE"] as const).map(
                  (kind) => (
                    <button
                      key={kind || "all"}
                      type="button"
                      onClick={() => setKindFilter(kind)}
                      aria-pressed={kindFilter === kind}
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

              <div
                className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.02] p-0.5"
                role="group"
                aria-label="Minimum trade size"
              >
                <span className="px-2 font-data text-[10px] uppercase tracking-[0.14em] text-white/45">
                  Size
                </span>
                {MIN_USD_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setMinUsdFilter(opt.value)}
                    aria-pressed={minUsdFilter === opt.value}
                    className={`rounded-md px-2 py-1 font-data text-xs transition-colors ${
                      minUsdFilter === opt.value
                        ? opt.value && opt.value >= WHALE_THRESHOLD_USD
                          ? "bg-amber-300/20 text-amber-100"
                          : "bg-white/15 text-white"
                        : "text-white/60 hover:text-white"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by DEX"
                value={dexFilter}
                onChange={(e) => setDexFilter(e.target.value)}
                className="h-9 rounded-lg border border-white/15 bg-[#241b35] px-3 py-0 text-xs leading-none text-white"
              >
                <option value="">All venues</option>
                {availableDexOptions.map((dexName) => (
                  <option key={dexName} value={dexName}>
                    {dexName}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Input
                  ref={traderInputRef}
                  value={traderInput}
                  onChange={(e) => setTraderInput(e.target.value)}
                  placeholder="Filter wallet address…"
                  aria-label="Filter by wallet address"
                  className="h-9 w-52 border-white/15 bg-[#241b35] pr-8 font-data text-xs text-white placeholder:text-white/40"
                />
                {trimmedTrader && (
                  <button
                    type="button"
                    onClick={clearTraderFilter}
                    aria-label="Clear wallet filter"
                    title="Clear wallet filter"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                )}
              </div>
            </div>
          </div>

          {activeTrader && (
            <TraderFilterBanner
              trader={activeTrader}
              displayAddress={shortAddr(activeTrader)}
              badge={<KnownWalletBadge address={activeTrader} />}
              loadedCount={displayedTradeRows.length}
              isLoadingFirstPage={paginationStatus === "LoadingFirstPage"}
              hasMore={
                paginationStatus === "CanLoadMore" ||
                paginationStatus === "LoadingMore"
              }
              hasOtherFilters={hasSecondaryTapeFilters}
              onClearTrader={clearTraderFilter}
              onClearOtherFilters={clearSecondaryTapeFilters}
              onViewAllTransactions={handleViewAllTransactions}
            />
          )}

          {displayedTradeRows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-left text-xs">
                <thead className="border-b border-white/15 text-white/55">
                  <tr>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      Time
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      Type
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      <span className="inline-flex items-center gap-1.5">
                        <TokenIcon symbol="PYTH" size={13} />
                        <span>PYTH</span>
                      </span>
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      Counter Asset
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      Price
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      USD
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      Venue &amp; Router
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      <div className="inline-flex items-center gap-1.5">
                        <span>Trader</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (activeTrader) {
                              clearTraderFilter();
                            } else {
                              traderInputRef.current?.focus();
                            }
                          }}
                          aria-label={
                            activeTrader
                              ? "Clear trader filter"
                              : "Focus wallet address filter"
                          }
                          title={
                            activeTrader
                              ? "Clear trader filter (view all)"
                              : "Filter by wallet address"
                          }
                          className={`inline-flex h-5 w-5 items-center justify-center rounded transition-colors ${
                            activeTrader
                              ? "bg-cyan-300/15 text-cyan-200 hover:bg-cyan-300/25"
                              : "text-white/45 hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          {activeTrader ? (
                            <X className="h-3 w-3" aria-hidden />
                          ) : (
                            <History className="h-3 w-3" aria-hidden />
                          )}
                        </button>
                      </div>
                    </th>
                    <th className="px-2 py-3 font-normal first:pl-3 last:pr-3">
                      Tx
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {displayedTradeRows.map((trade) => {
                    const isWhale =
                      trade.usdValue !== null &&
                      trade.usdValue >= WHALE_THRESHOLD_USD;
                    const knownTag = getKnownWallet(trade.trader);
                    const isFlashing = Boolean(
                      liveStream.flashingUntil[trade._id],
                    );
                    const isRouted =
                      trade.kind === "ARB" || trade.kind === "INTERMEDIATE";
                    const flashClass = isFlashing
                      ? isRouted
                        ? "shadow-[inset_2px_0_0_rgba(196,181,253,0.45)]"
                        : isWhale || knownTag
                          ? "pyth-row-flash-whale"
                          : trade.kind === "BUY"
                            ? "pyth-row-flash-buy"
                            : "pyth-row-flash-sell"
                      : "";
                    const baseRowClass = isWhale
                      ? "cursor-pointer bg-amber-300/[0.045] transition-colors hover:bg-amber-300/[0.08]"
                      : "cursor-pointer transition-colors hover:bg-white/[0.02]";
                    const displayCounterSymbol = resolveTradeCounterSymbol(
                      trade.counterMint,
                      trade.counterSymbol,
                    );
                    return (
                      <tr
                        key={trade._id}
                        onClick={() => setSelectedTrade(trade)}
                        className={`${baseRowClass} ${flashClass}`.trim()}
                      >
                        <td
                          className={`px-2 py-3.5 font-data tabular-nums text-white/65 first:pl-3 last:pr-3 ${
                            isWhale ? "border-l-2 border-l-amber-300/75" : ""
                          }`}
                          title={`${formatUtcFull(trade.blockTime)} UTC`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <span>{formatRelativeTime(trade.blockTime, nowMs)}</span>
                            {trade.isSimulated && (
                              <span className="rounded border border-amber-300/35 bg-amber-300/12 px-1 py-0.5 text-[9px] font-medium uppercase tracking-wider text-amber-200">
                                SIM
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-2 py-3.5 first:pl-3 last:pr-3">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 font-data text-[10px] font-medium ${kindBadgeClass(
                              trade.kind,
                            )}`}
                          >
                            {trade.kind}
                          </span>
                        </td>
                        <td className="px-2 py-3.5 font-data tabular-nums text-white first:pl-3 last:pr-3">
                          <span className="inline-flex items-center gap-1.5">
                            <TokenIcon symbol="PYTH" size={14} />
                            <span>{formatTokenAmount(trade.pythAmount)}</span>
                          </span>
                        </td>
                        <td className="px-2 py-3.5 font-data tabular-nums text-white/80 first:pl-3 last:pr-3">
                          <span className="inline-flex items-center gap-1.5">
                            <MaybeTokenIcon
                              symbol={displayCounterSymbol}
                              size={14}
                              fallback
                            />
                            <span>
                              {trade.counterAmount > 0
                                ? `${formatTokenAmount(trade.counterAmount)} ${displayCounterSymbol}`
                                : displayCounterSymbol}
                            </span>
                          </span>
                        </td>
                        <td className="px-2 py-3.5 font-data tabular-nums text-white/65 first:pl-3 last:pr-3">
                          {trade.priceUsd !== null
                            ? `$${priceFmt.format(trade.priceUsd)}`
                            : "—"}
                        </td>
                        <td className="px-2 py-3.5 font-data tabular-nums first:pl-3 last:pr-3">
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className={
                                isWhale
                                  ? "font-medium text-amber-100"
                                  : "text-white"
                              }
                            >
                              {trade.usdValue !== null
                                ? formatUsdAmount(trade.usdValue)
                                : "—"}
                            </span>
                            {isWhale && (
                              <span
                                title="Large trade ($1,000+ USD)"
                                className="rounded border border-amber-300/40 bg-amber-300/15 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-amber-200"
                              >
                                Whale
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-3.5 text-white/80 first:pl-3 last:pr-3">
                          <span>{trade.dex}</span>
                          <span className="ml-1.5 text-white/45">
                            · {trade.router}
                          </span>
                        </td>
                        <td className="px-2 py-3.5 font-data first:pl-3 last:pr-3">
                          <div className="inline-flex items-center gap-1.5">
                            <a
                              href={`https://solscan.io/account/${trade.trader}`}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-cyan-200 hover:underline"
                            >
                              {shortAddr(trade.trader)}
                            </a>
                            <KnownWalletBadge address={trade.trader} />
                            <TraderFilterToggleButton
                              trader={trade.trader}
                              isActive={activeTrader === trade.trader}
                              onToggle={(addr) =>
                                handleToggleTraderFilter(addr)
                              }
                            />
                          </div>
                        </td>
                        <td className="px-2 py-3.5 font-data first:pl-3 last:pr-3">
                          <div className="flex items-center gap-2">
                            <a
                              href={`https://solscan.io/tx/${trade.signature}`}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-white/65 hover:text-cyan-200"
                              title="View on Solscan"
                            >
                              {trade.signature.slice(0, 6)}…
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedTrade(trade);
                              }}
                              className="text-cyan-200 underline underline-offset-4"
                            >
                              Inspect
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : paginationStatus === "LoadingFirstPage" ||
            paginationStatus === "LoadingMore" ? (
            <div className="flex min-h-40 items-center justify-center text-sm text-white/55">
              {paginationStatus === "LoadingMore"
                ? "Searching older trades…"
                : "Loading trades…"}
            </div>
          ) : paginationStatus === "CanLoadMore" ? (
            <div className="flex min-h-40 flex-col items-center justify-center gap-3 py-6 text-center text-sm text-white/55">
              <p>
                {activeTrader
                  ? hasSecondaryTapeFilters
                    ? `No matching transactions for ${shortAddr(activeTrader)} in the latest scanned window.`
                    : `No transactions for ${shortAddr(activeTrader)} in the latest scanned window.`
                  : "No matching trades in the latest scanned window."}
              </p>
              {(activeTrader || hasSecondaryTapeFilters) && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {activeTrader && hasSecondaryTapeFilters && (
                    <button
                      type="button"
                      onClick={clearSecondaryTapeFilters}
                      className="rounded-lg border border-cyan-300/35 bg-cyan-300/10 px-3 py-1.5 font-data text-xs text-cyan-200 transition-colors hover:bg-cyan-300/20"
                    >
                      Show all for this trader
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleViewAllTransactions}
                    className="rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 font-data text-xs text-white/85 transition-colors hover:border-cyan-300/40 hover:bg-white/10 hover:text-white"
                  >
                    View all transactions
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex min-h-40 flex-col items-center justify-center gap-3 py-6 text-center text-sm text-white/55">
              <p>
                {activeTrader
                  ? hasSecondaryTapeFilters
                    ? `No transactions found for ${shortAddr(activeTrader)} matching the active type, size, or venue filters.`
                    : `No indexed transactions found for ${shortAddr(activeTrader)} in the 7-day rolling tape.`
                  : "No matching trades found."}
              </p>
              {(activeTrader || hasSecondaryTapeFilters) && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {activeTrader && hasSecondaryTapeFilters && (
                    <button
                      type="button"
                      onClick={clearSecondaryTapeFilters}
                      className="rounded-lg border border-cyan-300/35 bg-cyan-300/10 px-3 py-1.5 font-data text-xs text-cyan-200 transition-colors hover:bg-cyan-300/20"
                    >
                      Show all for this trader
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleViewAllTransactions}
                    className="rounded-lg border border-white/15 bg-white/[0.04] px-3 py-1.5 font-data text-xs text-white/85 transition-colors hover:border-cyan-300/40 hover:bg-white/10 hover:text-white"
                  >
                    View all transactions
                  </button>
                </div>
              )}
            </div>
          )}

          {paginationStatus === "CanLoadMore" && (
            <div className="mt-5 flex justify-center">
              <Button
                variant="outline"
                onClick={() => loadMore(20)}
                className="border-white/15 bg-white/[0.03] text-xs text-white hover:bg-white/10"
              >
                {displayedTradeRows.length === 0
                  ? "Search older trades"
                  : "Load more trades"}
              </Button>
            </div>
          )}
          {displayedTradeRows.length > 0 && paginationStatus === "LoadingMore" && (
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-block rounded-md border px-2 py-0.5 font-data text-[10px] font-medium ${kindBadgeClass(
                        selectedTrade.kind,
                      )}`}
                    >
                      {selectedTrade.kind}
                    </span>
                    {selectedTrade.usdValue !== null &&
                      selectedTrade.usdValue >= WHALE_THRESHOLD_USD && (
                        <span className="inline-block rounded-md border border-amber-300/40 bg-amber-300/15 px-2 py-0.5 font-data text-[10px] font-medium uppercase tracking-wider text-amber-200">
                          Whale
                        </span>
                      )}
                  </div>
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 font-data text-base text-white">
                    <TokenIcon symbol="PYTH" size={16} />
                    <span>
                      {formatTokenAmount(
                        rawToDecimal(selectedTrade.pythAmountRaw, 6),
                      )}{" "}
                      PYTH
                    </span>
                    {selectedTrade.counterAmount > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-white/60">
                        <span>↔</span>
                        <MaybeTokenIcon
                          symbol={resolveTradeCounterSymbol(
                            selectedTrade.counterMint,
                            selectedTrade.counterSymbol,
                          )}
                          size={16}
                          fallback
                        />
                        <span>
                          {formatTokenAmount(
                            rawToDecimal(
                              selectedTrade.counterAmountRaw,
                              selectedTrade.counterDecimals,
                            ),
                          )}{" "}
                          {resolveTradeCounterSymbol(
                            selectedTrade.counterMint,
                            selectedTrade.counterSymbol,
                          )}
                        </span>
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
                    {formatUtcFull(selectedTrade.blockTime)} UTC{" "}
                    <span className="text-white/50">
                      ({formatRelativeTime(selectedTrade.blockTime, nowMs)})
                    </span>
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
                  <dd className="mt-0.5 flex flex-wrap items-center gap-2 break-all">
                    <a
                      href={`https://solscan.io/account/${selectedTrade.trader}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-cyan-200 hover:underline"
                    >
                      {selectedTrade.trader}
                    </a>
                    <KnownWalletBadge address={selectedTrade.trader} />
                    <button
                      type="button"
                      onClick={() => {
                        if (activeTrader === selectedTrade.trader) {
                          clearTraderFilter();
                        } else {
                          applyTraderFilter(selectedTrade.trader, {
                            scrollToTape: true,
                          });
                        }
                        setSelectedTrade(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-cyan-300/35 bg-cyan-300/10 px-2 py-0.5 text-[11px] font-medium text-cyan-200 transition-colors hover:bg-cyan-300/20"
                    >
                      {activeTrader === selectedTrade.trader ? (
                        <>
                          <X className="h-3 w-3" aria-hidden />
                          View all transactions
                        </>
                      ) : (
                        <>
                          <History className="h-3 w-3" aria-hidden />
                          View trader&apos;s trades
                        </>
                      )}
                    </button>
                  </dd>
                </div>
                {selectedTrade.feePayer !== selectedTrade.trader && (
                  <div className="sm:col-span-2">
                    <dt className="text-white/45">Fee Payer / Relayer</dt>
                    <dd className="mt-0.5 flex flex-wrap items-center gap-2 break-all text-white/80">
                      <span>{selectedTrade.feePayer}</span>
                      <KnownWalletBadge address={selectedTrade.feePayer} />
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
