"use client";

import Link from "next/link";
import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { anyApi, type FunctionReference } from "convex/server";
import { AlertTriangle, ArrowUpRight, Clock, Gauge, Sparkles, Sprout, X } from "lucide-react";
import { ChainBadge } from "@/components/entropy/chain-badge";
import {
  GrowthSegmentedControl,
  growthActionClassName,
  growthSelectClassName,
} from "@/components/growth-controls";
import { SectionRule } from "@/components/section-rule";
import {
  ChainShareAndVersionStrip,
  EntropyTimeSeriesChart,
} from "./entropy-charts";
import {
  ChainBreakdownTable,
  LiveRequestTape,
  Pill,
  TopConsumersTable,
  VersionChips,
  panelClass,
} from "./entropy-tables";
import {
  EMPTY_METRICS,
  computeRates,
  fmtInt,
  fmtLatency,
  fmtPct,
  fmtRelative,
  fmtUsd,
  fmtUtcDate,
  fmtUtcDateTime,
  versionBreakdown,
  type EntropyChainMetrics,
  type EntropyChainRow,
  type EntropyChainsStatusResponse,
  type EntropyRecentRequestItem,
  type EntropySummaryResponse,
  type EntropyTapeStatusFilter,
  type EntropyWindow,
} from "./types";

// ---------------------------------------------------------------------------
// Strictly typed Convex function references (work with or without generated
// `api.pythEntropy` bindings being present).
// ---------------------------------------------------------------------------

type RecentRequestsArgs = {
  chainId?: number;
  status?: EntropyTapeStatusFilter;
  limit?: number;
};

const entropyApi = {
  getSummary: anyApi.pythEntropy.getSummary as FunctionReference<
    "query",
    "public",
    { window: EntropyWindow },
    EntropySummaryResponse | null
  >,
  getRecentRequests: anyApi.pythEntropy.getRecentRequests as FunctionReference<
    "query",
    "public",
    RecentRequestsArgs,
    EntropyRecentRequestItem[]
  >,
  getChainsStatus: anyApi.pythEntropy.getChainsStatus as FunctionReference<
    "query",
    "public",
    Record<string, never>,
    EntropyChainsStatusResponse
  >,
};

const WINDOW_OPTIONS = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
  { value: "all", label: "All" },
] as const;

const TAPE_LIMIT = 50;
const FRESH_SYNC_MS = 30 * 60_000;
const STALE_SYNC_MS = 3 * 60 * 60_000;

/** Keeps the last resolved value while the tab is hidden (queries are skipped). */
function useRetained<T>(value: T | undefined, live: boolean): T | undefined {
  const [kept, setKept] = useState<T | undefined>(value);
  if (value !== undefined && value !== kept) setKept(value);
  return live ? value : (value ?? kept);
}

function buildChainRows(
  summary: EntropySummaryResponse | null | undefined,
  status: EntropyChainsStatusResponse | undefined,
): EntropyChainRow[] {
  const rows = new Map<number, EntropyChainRow>();
  for (const c of summary?.chains ?? []) {
    rows.set(c.chainId, { ...c, metrics: c });
  }
  for (const c of status?.chains ?? []) {
    const existing = rows.get(c.chainId);
    rows.set(c.chainId, { ...c, metrics: existing?.metrics ?? EMPTY_METRICS });
  }
  return [...rows.values()];
}

// ---------------------------------------------------------------------------
// Small presentational pieces
// ---------------------------------------------------------------------------

function KpiCard({
  label,
  value,
  sub,
  tone = "brass",
  title,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "brass" | "teal" | "rose";
  title?: string;
}) {
  const bar =
    tone === "teal" ? "bg-[#4FD1C5]" : tone === "rose" ? "bg-[#FB7185]" : "bg-[#E6B85C]";
  return (
    <div
      title={title}
      className={`${panelClass} relative min-w-0 overflow-hidden px-4 py-4`}
    >
      <span aria-hidden className={`absolute inset-x-0 top-0 h-0.5 opacity-70 ${bar}`} />
      <p className="font-data text-[10px] uppercase tracking-[0.18em] text-[#6E7687]">{label}</p>
      <p className="font-display mt-2 truncate text-2xl tabular-nums text-[#F3F1EC] sm:text-[1.65rem]">
        {value}
      </p>
      {sub ? <div className="mt-1.5 text-xs leading-relaxed text-[#A6ADBC]">{sub}</div> : null}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading Entropy data">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={`${panelClass} h-[108px] animate-pulse`} />
        ))}
      </div>
      <div className={`${panelClass} h-[380px] animate-pulse`} />
    </div>
  );
}

function InitializingCard({
  variant,
  rows,
  unreachable,
}: {
  variant: "initializing" | "paused" | "no-chains";
  rows: EntropyChainRow[];
  unreachable?: boolean;
}) {
  const title = unreachable
    ? "Entropy data service is not reachable yet"
    : variant === "paused"
      ? "Entropy sync is switched off"
      : variant === "no-chains"
        ? "No Entropy chains are tracked yet"
        : "Entropy index is initializing";
  const body = unreachable
    ? "The Convex backend has not exposed the Entropy queries yet. Deploy the latest Convex functions and reload."
    : variant === "paused"
      ? "Showing the last indexed data. No new requests are being ingested until the sync is re-enabled."
      : "The first sync tick has not produced a summary yet. Charts, fees, and consumers fill in live as soon as requests are indexed — history is not backfilled.";
  const active = rows.filter((r) => r.active);

  return (
    <section
      aria-live="polite"
      className={`${panelClass} space-y-4 border-[#E6B85C]/25 p-5 sm:p-6`}
      style={{ backgroundImage: "var(--page-hero-bg)" }}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#E6B85C]/35 bg-[#E6B85C]/12 text-[#E6B85C]">
          <Sprout className="h-4.5 w-4.5" aria-hidden />
        </span>
        <div className="min-w-0 space-y-1">
          <h2 className="font-display text-xl text-[#F3F1EC]">{title}</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-[#A6ADBC]">{body}</p>
        </div>
      </div>

      {rows.length > 0 ? (
        <div className="space-y-2">
          <p className="font-data text-[10px] uppercase tracking-[0.18em] text-[#6E7687]">
            {active.length} active · {rows.length} configured chains · live on-chain request counter
          </p>
          <ul className="flex flex-wrap gap-2">
            {rows.map((row) => (
              <li
                key={row.chainId}
                className="inline-flex max-w-full items-center gap-2 rounded-full border border-[rgba(232,236,244,0.1)] bg-[#101318]/70 py-1 pl-1 pr-3"
              >
                <ChainBadge
                  chainId={row.chainId}
                  name={row.name}
                  nativeSymbol={row.nativeSymbol}
                  compact
                  className="border-none bg-transparent py-0 pl-0.5 pr-0"
                />
                <span className="font-data shrink-0 whitespace-nowrap text-[11px] tabular-nums text-[#F3F1EC]">
                  {fmtInt(row.onChainSequenceNumber)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="font-data rounded-lg border border-[rgba(232,236,244,0.08)] bg-[#101318]/70 px-3 py-2 text-[11px] leading-relaxed text-[#A6ADBC]">
        Setup: run <code className="text-[#F5D58E]">pythEntropyAdmin:seedDefaultChains</code> once to register the
        supported mainnets, then set <code className="text-[#F5D58E]">PYTH_ENTROPY_SYNC_ENABLED=true</code> in the
        Convex environment.
      </p>
    </section>
  );
}

class EntropyErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return <InitializingCard variant="initializing" rows={[]} unreachable />;
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

function EntropyDashboardInner() {
  const [windowSel, setWindowSel] = useState<EntropyWindow>("7d");
  const [chainId, setChainId] = useState<number | null>(null);
  const [tapeFilter, setTapeFilter] = useState<EntropyTapeStatusFilter>("all");
  const [isTabVisible, setIsTabVisible] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const handleVisibilityChange = () => {
      const visible = document.visibilityState !== "hidden";
      setIsTabVisible(visible);
      if (visible) setNowMs(Date.now());
    };
    handleVisibilityChange();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  useEffect(() => {
    if (!isTabVisible) return;
    const interval = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, [isTabVisible]);

  const liveSummary = useQuery(
    entropyApi.getSummary,
    isTabVisible ? { window: windowSel } : "skip",
  );
  // Single-subscription optimization: only subscribe to getChainsStatus while
  // summary cache is absent; once populated, sync metadata rides on summary.syncMeta.
  const summary = useRetained(liveSummary, isTabVisible);
  const needsChainsStatus = isTabVisible && summary === null;
  const liveStatus = useQuery(
    entropyApi.getChainsStatus,
    needsChainsStatus ? {} : "skip",
  );
  const chainsStatus = useRetained(liveStatus, needsChainsStatus);

  const rows = useMemo(() => buildChainRows(summary, chainsStatus), [summary, chainsStatus]);
  const activeChainId =
    chainId !== null && rows.some((r) => r.chainId === chainId) ? chainId : null;
  const selectedRow = rows.find((r) => r.chainId === activeChainId) ?? null;

  const liveTape = useQuery(
    entropyApi.getRecentRequests,
    isTabVisible && summary
      ? {
          ...(activeChainId !== null ? { chainId: activeChainId } : {}),
          status: tapeFilter,
          limit: TAPE_LIMIT,
        }
      : "skip",
  );
  const tape = useRetained(liveTape, isTabVisible);

  const tapeMode = chainsStatus?.tapeMode ?? summary?.tapeMode ?? "lean";
  const syncEnabled: boolean | null =
    summary?.syncMeta?.syncEnabled ?? chainsStatus?.syncEnabled ?? null;

  const { consumers, filteredConsumerCount } = useMemo(() => {
    const all = summary?.topConsumers ?? [];
    const filtered = activeChainId === null ? all : all.filter((c) => c.chainId === activeChainId);
    return {
      consumers: [...filtered].sort((a, b) => b.requests - a.requests).slice(0, 15),
      filteredConsumerCount: filtered.length,
    };
  }, [summary, activeChainId]);

  if (summary === undefined) {
    return <DashboardSkeleton />;
  }

  const initVariant: "initializing" | "paused" | "no-chains" | null =
    summary === null
      ? "initializing"
      : rows.length === 0
        ? "no-chains"
        : syncEnabled === false
          ? "paused"
          : null;

  if (summary === null) {
    return (
      <div className="space-y-8">
        <InitializingCard variant={rows.length === 0 ? "no-chains" : "initializing"} rows={rows} />
        <Methodology
          nativePricesUsd={chainsStatus?.nativePricesUsd}
          rows={rows}
          nowMs={nowMs}
        />
      </div>
    );
  }

  // ----- Derived view model ------------------------------------------------
  const view: EntropyChainMetrics & { pending: number } = selectedRow
    ? selectedRow.metrics
    : summary.totals;
  const rates = selectedRow
    ? computeRates(view)
    : {
        fulfillmentRate: summary.totals.fulfillmentRate,
        callbackSuccessRate: summary.totals.callbackSuccessRate,
      };
  const allTime = selectedRow
    ? selectedRow.onChainSequenceNumber
    : summary.totals.allTimeOnChainRequests;
  const daoShare = view.totalFeesUsd > 0 ? view.daoRevenueUsd / view.totalFeesUsd : null;
  const alertRows = rows.filter(
    (r) =>
      r.upgradeDetectedAt !== null ||
      r.sequenceGapDetected ||
      r.status === "discovered" ||
      r.status === "deprecated_upstream",
  );
  const lastSyncAt =
    summary.syncMeta?.lastGlobalSyncAt ??
    chainsStatus?.lastGlobalSyncAt ??
    rows.reduce<number | null>(
      (max, r) => (r.lastSyncedAt !== null && (max === null || r.lastSyncedAt > max) ? r.lastSyncedAt : max),
      null,
    ) ??
    summary.computedAt;
  const syncAge = nowMs - lastSyncAt;
  const syncTone = syncAge < FRESH_SYNC_MS ? "teal" : syncAge < STALE_SYNC_MS ? "brass" : "rose";
  const trackedSince = selectedRow
    ? (selectedRow.trackedSince ?? summary.trackedSince)
    : summary.trackedSince;
  const sortedByName = [...rows].sort((a, b) => a.name.localeCompare(b.name));
  const nativePricesUsd =
    summary.syncMeta?.nativePricesUsd ?? chainsStatus?.nativePricesUsd;

  // Derived Sightline intelligence metrics (differentiating from DefiLlama/Dune)
  const windowDays = (() => {
    if (windowSel === "24h") return 1;
    if (windowSel === "7d") return 7;
    if (windowSel === "30d") return 30;
    if (trackedSince !== null) {
      return Math.max(1, (nowMs - trackedSince) / 86_400_000);
    }
    return Math.max(1, summary.series.length);
  })();
  const daoAnnualizedUsd =
    view.daoRevenueUsd > 0 ? (view.daoRevenueUsd / windowDays) * 365 : 0;
  const feePer1kReqs =
    view.requests > 0 ? (view.totalFeesUsd / view.requests) * 1000 : null;
  const leaderRow =
    rows.length > 0
      ? [...rows].sort((a, b) => b.metrics.requests - a.metrics.requests)[0]
      : null;
  const leaderShare =
    leaderRow && summary.totals.requests > 0
      ? leaderRow.metrics.requests / summary.totals.requests
      : null;
  const consumersLabel = selectedRow
    ? fmtInt(filteredConsumerCount)
    : `${fmtInt(summary.totals.uniqueConsumers)}${summary.totals.uniqueConsumersCapped ? "+" : ""}`;
  const vMix = (() => {
    const { v1, v2, v3plus } = versionBreakdown(view.byVersion);
    const total = v1 + v2 + v3plus;
    return {
      v1,
      v2,
      v3: v3plus,
      total,
      v2PlusShare: total > 0 ? (v2 + v3plus) / total : null,
    };
  })();

  return (
    <div className="min-w-0 max-w-full space-y-8 overflow-x-clip">
      {/* Controls bar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <GrowthSegmentedControl
          label="Time window"
          value={windowSel}
          options={WINDOW_OPTIONS}
          onChange={setWindowSel}
        />
        <label className="flex items-center gap-2 text-xs text-[#A6ADBC]">
          <span className="font-data text-[10px] uppercase tracking-[0.16em] text-[#6E7687]">Chain</span>
          <select
            aria-label="Filter by chain"
            value={activeChainId === null ? "" : String(activeChainId)}
            onChange={(e) => setChainId(e.target.value === "" ? null : Number(e.target.value))}
            className={`${growthSelectClassName} max-w-[11rem] sm:max-w-none`}
          >
            <option value="">All Chains</option>
            {sortedByName.map((r) => (
              <option key={r.chainId} value={r.chainId}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        {selectedRow ? (
          <button type="button" onClick={() => setChainId(null)} className={growthActionClassName}>
            <X className="h-3.5 w-3.5" aria-hidden /> Clear filter
          </button>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {trackedSince !== null ? (
            <Pill tone="slate" title="Indexing is live-forward only; earlier requests are not backfilled">
              <Clock className="h-2.5 w-2.5" aria-hidden /> Tracked since {fmtUtcDate(trackedSince)}
            </Pill>
          ) : null}
          <Pill tone={syncTone} title={`Last sync ${fmtUtcDateTime(lastSyncAt)} UTC`}>
            Synced {fmtRelative(lastSyncAt, nowMs)}
          </Pill>
          {alertRows.length > 0 ? (
            <a
              href="#entropy-methodology"
              title={alertRows
                .map((r) => `${r.name}: ${r.upgradeDetectedAt !== null ? "upgrade detected" : r.sequenceGapDetected ? "sequence gap" : r.status}`)
                .join(" · ")}
              className="no-underline"
            >
              <Pill tone="brass">
                <AlertTriangle className="h-2.5 w-2.5" aria-hidden /> {alertRows.length} chain notice
                {alertRows.length === 1 ? "" : "s"}
              </Pill>
            </a>
          ) : null}
        </div>
      </div>

      {initVariant ? <InitializingCard variant={initVariant} rows={rows} /> : null}

      {/* Sightline Entropy Brief — executive synthesis beyond raw Dune/DefiLlama charts */}
      {view.requests > 0 ? (
        <section
          aria-label="Entropy intelligence brief"
          className="rounded-2xl border border-[#E6B85C]/20 bg-gradient-to-r from-[#151921] via-[#171C26] to-[#151921] px-4 py-3.5 sm:px-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 text-xs leading-relaxed text-[#A6ADBC]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="font-data inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-[#F5D58E]">
                <Sparkles className="h-3.5 w-3.5 text-[#E6B85C]" aria-hidden />
                Entropy Brief
              </span>
              {!selectedRow && leaderRow && leaderShare !== null ? (
                <span>
                  <strong className="font-medium text-[#F3F1EC]">{leaderRow.name}</strong> drives{" "}
                  <span className="font-data tabular-nums text-[#8CE6DD]">{fmtPct(leaderShare)}</span> of{" "}
                  {windowSel} requests
                </span>
              ) : selectedRow ? (
                <span>
                  Filtering <strong className="font-medium text-[#F3F1EC]">{selectedRow.name}</strong>
                </span>
              ) : null}
              <span aria-hidden className="hidden text-[#6E7687] sm:inline">·</span>
              <span>
                <span className="font-data tabular-nums text-[#8CE6DD]">
                  {fmtPct(rates.callbackSuccessRate)}
                </span>{" "}
                callback ok
                {view.avgCallbackGasEfficiency !== null &&
                view.avgCallbackGasEfficiency !== undefined ? (
                  <>
                    {" "}·{" "}
                    <span className="font-data tabular-nums text-[#F3F1EC]">
                      {fmtPct(view.avgCallbackGasEfficiency)}
                    </span>{" "}
                    gas used
                  </>
                ) : view.avgCallbackGasUsed !== null &&
                  view.avgCallbackGasUsed !== undefined ? (
                  <>
                    {" "}·{" "}
                    <span className="font-data tabular-nums text-[#F3F1EC]">
                      {fmtInt(view.avgCallbackGasUsed)}
                    </span>{" "}
                    avg gas
                  </>
                ) : null}
              </span>
              <span aria-hidden className="hidden text-[#6E7687] sm:inline">·</span>
              <span>
                <span className="font-data tabular-nums text-[#F5D58E]">
                  {fmtUsd(daoAnnualizedUsd)}/yr
                </span>{" "}
                DAO run-rate
                {feePer1kReqs !== null ? (
                  <>
                    {" "}·{" "}
                    <span className="font-data tabular-nums text-[#F3F1EC]">
                      {fmtUsd(feePer1kReqs)}
                    </span>
                    /1k reqs
                  </>
                ) : null}
              </span>
              {vMix.v2PlusShare !== null ? (
                <>
                  <span aria-hidden className="hidden text-[#6E7687] md:inline">·</span>
                  <span className="font-data tabular-nums">
                    V2+ <span className="text-[#8CE6DD]">{fmtPct(vMix.v2PlusShare)}</span>
                  </span>
                </>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-3 text-[11px]">
              <Link
                href="/revenue"
                className="inline-flex items-center gap-0.5 text-[#F5D58E] transition-colors hover:text-[#FFE099]"
              >
                Protocol Revenue <ArrowUpRight className="h-3 w-3" aria-hidden />
              </Link>
              <Link
                href="/reserve"
                className="inline-flex items-center gap-0.5 text-[#8CE6DD] transition-colors hover:text-[#4FD1C5]"
              >
                DAO Reserve <ArrowUpRight className="h-3 w-3" aria-hidden />
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      {/* KPI strip */}
      <section className="space-y-4" aria-label="Key metrics">
        <SectionRule
          index="01"
          title={selectedRow ? `${selectedRow.name} overview` : "Network overview"}
          description="Tracked figures cover the selected window from first indexed request; the on-chain counter is the provider's live cumulative sequence number."
        />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
          <KpiCard
            label="All-time on-chain"
            tone="brass"
            value={fmtInt(allTime)}
            sub="Live provider sequence number"
            title="Cumulative requests on-chain, including those before tracking began"
          />
          <KpiCard
            label="Tracked requests"
            tone="teal"
            value={fmtInt(view.requests)}
            sub={<VersionChips byVersion={view.byVersion} />}
          />
          <KpiCard
            label="Fulfillment rate"
            tone={rates.fulfillmentRate !== null && rates.fulfillmentRate < 0.95 ? "rose" : "teal"}
            value={fmtPct(rates.fulfillmentRate)}
            sub={
              <>
                Callback ok {fmtPct(rates.callbackSuccessRate)} ·{" "}
                <span className={view.callbackFailed > 0 ? "text-[#FDA4AF]" : ""}>
                  {fmtInt(view.callbackFailed)} failed
                </span>{" "}
                · {fmtInt(view.unfulfilled)} unfulfilled
              </>
            }
          />
          <KpiCard
            label="Total fees paid"
            tone="brass"
            value={fmtUsd(view.totalFeesUsd)}
            sub={`Provider ${fmtUsd(view.providerFeesUsd)}${feePer1kReqs !== null ? ` · ${fmtUsd(feePer1kReqs)}/1k` : ""}`}
          />
          <KpiCard
            label="Pyth DAO revenue"
            tone="brass"
            value={fmtUsd(view.daoRevenueUsd)}
            sub={
              daoShare !== null
                ? `${fmtPct(daoShare)} take-rate · ${fmtUsd(daoAnnualizedUsd)}/yr`
                : "Protocol share of fees"
            }
          />
          <KpiCard
            label={selectedRow ? "Unique dApps · gas" : "Chains · unique dApps"}
            tone="teal"
            value={
              selectedRow
                ? consumersLabel
                : `${fmtInt(summary.totals.activeChains)} · ${consumersLabel}`
            }
            sub={
              <>
                <span className="inline-flex items-center gap-1">
                  Avg reveal {fmtLatency(view.avgLatencySeconds)}
                  {view.avgCallbackGasEfficiency !== null &&
                  view.avgCallbackGasEfficiency !== undefined ? (
                    <>
                      {" "}· <Gauge className="inline h-3 w-3 text-[#4FD1C5]" aria-hidden />{" "}
                      {fmtPct(view.avgCallbackGasEfficiency)} gas
                    </>
                  ) : view.avgCallbackGasUsed !== null &&
                    view.avgCallbackGasUsed !== undefined ? (
                    <>
                      {" "}· <Gauge className="inline h-3 w-3 text-[#4FD1C5]" aria-hidden />{" "}
                      {fmtInt(view.avgCallbackGasUsed)} gas
                    </>
                  ) : null}
                </span>
              </>
            }
          />
        </div>
      </section>

      {/* Time series */}
      <section className="space-y-4" aria-label="Activity over time">
        <SectionRule
          index="02"
          title="Activity over time"
          description="Requests, fees, and reveal latency per time bucket (UTC)."
        />
        <div className={`${panelClass} space-y-5 p-4 sm:p-6`}>
          <ChainShareAndVersionStrip
            rows={rows}
            byVersion={view.byVersion}
            selectedChainId={activeChainId}
            onSelectChain={setChainId}
          />
          <EntropyTimeSeriesChart series={summary.series} chainId={activeChainId} />
        </div>
      </section>

      {/* Per-chain breakdown */}
      <section className="space-y-4" aria-label="Per-chain breakdown">
        <SectionRule
          index="03"
          title="Chain breakdown"
          description="Select a row to filter the whole dashboard to that chain; select it again to clear."
        />
        <ChainBreakdownTable
          rows={rows}
          selectedChainId={activeChainId}
          onSelect={setChainId}
          nowMs={nowMs}
        />
      </section>

      {/* Top consumers */}
      <section className="space-y-4" aria-label="Top consumer dApps">
        <SectionRule
          index="04"
          title="Top consumer dApps"
          description={
            activeChainId !== null && filteredConsumerCount > consumers.length
              ? `Top ${consumers.length} of ${fmtInt(filteredConsumerCount)} dApps shown for the selected chain.`
              : "Top dApps shown — contracts requesting the most randomness in the selected window."
          }
        />
        <TopConsumersTable consumers={consumers} nowMs={nowMs} />
      </section>

      {/* Live request tape */}
      <section className="space-y-4" aria-label="Live request tape">
        <SectionRule
          index="05"
          title="Live request tape"
          description="Most recent indexed requests, newest first. Updates live."
        />
        <LiveRequestTape
          items={tape}
          loading={isTabVisible}
          filter={tapeFilter}
          onFilterChange={setTapeFilter}
          lean={tapeMode === "lean"}
          nowMs={nowMs}
        />
      </section>

      <Methodology nativePricesUsd={nativePricesUsd} rows={rows} nowMs={nowMs} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Methodology & chain status drawer
// ---------------------------------------------------------------------------

function Methodology({
  nativePricesUsd,
  rows,
  nowMs,
}: {
  nativePricesUsd:
    | Record<string, { usd: number; source: string; updatedAt: number }>
    | undefined;
  rows: EntropyChainRow[];
  nowMs: number;
}) {
  const notices = rows.filter(
    (r) =>
      r.upgradeDetectedAt !== null ||
      r.sequenceGapDetected ||
      r.status === "discovered" ||
      r.status === "deprecated_upstream" ||
      r.lastError !== null,
  );
  const prices = Object.entries(nativePricesUsd ?? {});

  return (
    <details
      id="entropy-methodology"
      className="group rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921]"
    >
      <summary className="cursor-pointer rounded-2xl px-5 py-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:bg-[#1B202A]/60 focus-visible:outline-2 focus-visible:outline-[#E6B85C] sm:px-6">
        How these metrics are counted
        <span className="ml-3 hidden text-xs font-normal text-[#6E7687] sm:inline">
          Methodology, retention &amp; chain status
          {notices.length > 0 ? ` · ${notices.length} notice${notices.length === 1 ? "" : "s"}` : ""}
        </span>
      </summary>
      <div className="space-y-5 border-t border-[rgba(232,236,244,0.08)] px-5 py-5 text-sm leading-relaxed text-[#A6ADBC] sm:px-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-2" aria-labelledby="entropy-indexing">
            <h3 id="entropy-indexing" className="font-medium text-[#4FD1C5]">Indexing &amp; protocol versions</h3>
            <p>
              Every Pyth Entropy request and reveal event is indexed from each chain&apos;s Entropy contract. The
              decoder is V1, V2, and V3-ready: requests are tagged with their protocol version, and unknown future
              versions are grouped under V3+ instead of being dropped.
            </p>
            <p>
              There is no historical backfill. The <strong className="font-medium text-[#F3F1EC]">All-time on-chain</strong>{" "}
              figure is the provider&apos;s live cumulative sequence number, so it includes requests from before
              tracking began, while tracked charts and tables only cover requests observed since each chain&apos;s
              &ldquo;tracked since&rdquo; date.
            </p>
          </section>
          <section className="space-y-2" aria-labelledby="entropy-fees">
            <h3 id="entropy-fees" className="font-medium text-[#E6B85C]">Fees &amp; Pyth DAO revenue</h3>
            <p>
              Fees are derived with zero tracing rather than outer transaction{" "}
              <code className="font-data text-[#F3F1EC]">msg.value</code>: the protocol (Pyth DAO) fee comes from{" "}
              <code className="font-data text-[#F3F1EC]">getPythFee</code> (adjusted for{" "}
              <code className="font-data text-[#F3F1EC]">PythFeeSet</code> events), while provider fees use{" "}
              <code className="font-data text-[#F3F1EC]">getFeeV2</code> estimates reconciled against{" "}
              <code className="font-data text-[#F3F1EC]">getProviderInfoV2</code> accrued-fee deltas and provider{" "}
              <code className="font-data text-[#F3F1EC]">Withdrawal</code> events. Native amounts are converted to USD
              at the price recorded during the sync tick.
            </p>
            <p>
              <strong className="font-medium text-[#F3F1EC]">Fulfillment rate</strong> is revealed requests over
              all tracked requests (pending ones count until revealed); <strong className="font-medium text-[#F3F1EC]">callback ok</strong> is
              successful callbacks over revealed requests. Failed callbacks still reveal the random number — the
              consumer contract reverted. Fee totals can be cross-verified independently against{" "}
              <a
                href="https://defillama.com/protocol/fees/pyth-entropy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#8CE6DD] underline decoration-[#4FD1C5]/40 underline-offset-2 hover:text-[#4FD1C5]"
              >
                DefiLlama Pyth Entropy Fees
              </a>
              ; Sightline focuses on operational reliability, callback gas efficiency, dApp health, and live protocol
              version migration.
            </p>
          </section>
          <section className="space-y-2" aria-labelledby="entropy-retention">
            <h3 id="entropy-retention" className="font-medium text-[#4FD1C5]">Lean-mode retention</h3>
            <p>
              To keep storage small, the live tape stores 100% of failed and pending requests plus only the latest
              25 fulfilled requests per chain per sync tick. Aggregate counts, fees, and consumers are computed from
              every indexed request before trimming.
            </p>
          </section>
          <section className="space-y-2" aria-labelledby="entropy-prices">
            <h3 id="entropy-prices" className="font-medium text-[#E6B85C]">Native token prices</h3>
            {prices.length === 0 ? (
              <p>Native USD prices appear here after the first successful price refresh.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {prices.map(([symbol, p]) => (
                  <li
                    key={symbol}
                    className="font-data flex items-center gap-2 rounded-lg border border-[rgba(232,236,244,0.1)] bg-[#101318]/70 px-2.5 py-1.5 text-[11px]"
                    title={`Updated ${fmtRelative(p.updatedAt, nowMs)}`}
                  >
                    <span className="text-[#F3F1EC]">{symbol}</span>
                    <span className="tabular-nums text-[#F5D58E]">{fmtUsd(p.usd)}</span>
                    <Pill tone="slate">{p.source}</Pill>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section className="space-y-2 border-t border-[rgba(232,236,244,0.08)] pt-4" aria-labelledby="entropy-notices">
          <h3 id="entropy-notices" className="font-medium text-[#F3F1EC]">Chain status notices</h3>
          {notices.length === 0 ? (
            <p>All configured chains are in sync — no upstream discoveries, upgrades, or sequence gaps detected.</p>
          ) : (
            <ul className="space-y-1.5">
              {notices.map((r) => (
                <li key={r.chainId} className="flex flex-wrap items-center gap-2">
                  <ChainBadge chainId={r.chainId} name={r.name} nativeSymbol={r.nativeSymbol} compact />
                  {r.status === "discovered" ? (
                    <span>Discovered in the upstream Pyth registry but not yet tracked.</span>
                  ) : null}
                  {r.status === "deprecated_upstream" ? (
                    <span>Marked deprecated upstream; kept for history only.</span>
                  ) : null}
                  {r.upgradeDetectedAt !== null ? (
                    <span>Contract upgrade detected {fmtUtcDateTime(r.upgradeDetectedAt)} UTC — decoder compatibility should be reviewed.</span>
                  ) : null}
                  {r.sequenceGapDetected ? (
                    <span>Sequence gap: indexed requests do not line up with the on-chain counter.</span>
                  ) : null}
                  {r.lastError ? <span className="text-[#FDA4AF]">Last sync error: {r.lastError}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </details>
  );
}

export function EntropyDashboard() {
  return (
    <EntropyErrorBoundary>
      <EntropyDashboardInner />
    </EntropyErrorBoundary>
  );
}
