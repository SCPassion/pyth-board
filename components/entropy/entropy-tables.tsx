"use client";

import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { AlertTriangle, ExternalLink, Info, Search, X } from "lucide-react";
import { ChainBadge } from "@/components/entropy/chain-badge";
import { CopyHashButton } from "@/components/entropy/copy-hash-button";
import { GrowthSegmentedControl } from "@/components/growth-controls";
import {
  lookupConsumerEntity,
  type EntropyConsumerCategory,
} from "@/lib/entropy/consumerEntities";
import { cn } from "@/lib/utils";
import { fmtSharePct } from "./entropy-charts";
import {
  computeRates,
  explorerAddressUrl,
  explorerTxUrl,
  fmtInt,
  fmtLatency,
  fmtNative,
  fmtPct,
  fmtRelative,
  fmtUsd,
  fmtUtcDateTime,
  parseVersion,
  safeHttpUrl,
  shortHex,
  versionBreakdown,
  type EntropyChainRow,
  type EntropyChainStatusKind,
  type EntropyConsumer,
  type EntropyRecentRequestItem,
  type EntropyRequestStatus,
  type EntropyTapeStatusFilter,
  type EntropyWindow,
} from "./types";

export const panelClass =
  "rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921] shadow-[0_20px_50px_rgba(4,6,10,0.3)]";

const thClass =
  "font-data whitespace-nowrap px-2.5 py-2.5 text-left text-[10px] font-medium uppercase tracking-[0.16em] text-[#8891A3]";
const tdClass = "px-2.5 py-3 align-middle";
const stickyThClass =
  "sticky left-0 z-20 bg-[#181D26] shadow-[inset_-1px_0_0_rgba(232,236,244,0.1)]";
const stickyTdClass =
  "sticky left-0 z-10 bg-[#151921] group-hover:bg-[#191E27] shadow-[inset_-1px_0_0_rgba(232,236,244,0.08)]";
const stickyTdSelectedClass =
  "sticky left-0 z-10 bg-[#22201C] group-hover:bg-[#27241E] shadow-[inset_2px_0_0_#E6B85C,inset_-1px_0_0_rgba(232,236,244,0.1)]";
const externalLinkClass =
  "inline-flex shrink-0 items-center gap-1 rounded text-[#8CE6DD] underline decoration-[#4FD1C5]/35 underline-offset-2 transition-colors hover:text-[#4FD1C5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]";

function pillClass(tone: "teal" | "brass" | "rose" | "slate"): string {
  const tones = {
    teal: "border-[#4FD1C5]/35 bg-[#4FD1C5]/14 text-[#8CE6DD]",
    brass: "border-[#E6B85C]/40 bg-[#E6B85C]/14 text-[#F5D58E]",
    rose: "border-[#FB7185]/35 bg-[#FB7185]/14 text-[#FDA4AF]",
    slate: "border-[#94A3B8]/30 bg-[#94A3B8]/10 text-[#A6ADBC]",
  } as const;
  return `font-data inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none ${tones[tone]}`;
}

export function Pill({
  tone,
  children,
  title,
}: {
  tone: "teal" | "brass" | "rose" | "slate";
  children: ReactNode;
  title?: string;
}) {
  return (
    <span title={title} className={pillClass(tone)}>
      {children}
    </span>
  );
}

const CHAIN_STATUS: Record<
  EntropyChainStatusKind,
  { label: string; tone: "teal" | "brass" | "rose" | "slate" }
> = {
  active: { label: "Active", tone: "teal" },
  paused: { label: "Paused", tone: "slate" },
  discovered: { label: "Discovered", tone: "slate" },
  deprecated_upstream: { label: "Deprecated", tone: "slate" },
  error: { label: "Error", tone: "rose" },
};

export function ChainStatusPill({ status }: { status: EntropyChainStatusKind }) {
  const { label, tone } = CHAIN_STATUS[status];
  return <Pill tone={tone}>{label}</Pill>;
}

const REQUEST_STATUS: Record<
  EntropyRequestStatus,
  { label: string; tone: "teal" | "brass" | "rose" | "slate" }
> = {
  fulfilled: { label: "Fulfilled", tone: "teal" },
  callback_failed: { label: "Callback failed", tone: "rose" },
  pending: { label: "Pending", tone: "brass" },
  unfulfilled: { label: "Unfulfilled", tone: "slate" },
};

const CONSUMER_CATEGORY_TONE: Record<
  EntropyConsumerCategory,
  "teal" | "brass" | "rose" | "slate"
> = {
  gaming: "teal",
  defi: "brass",
  prediction: "teal",
  "nft / loot": "slate",
  protocol: "brass",
};

function VersionChips({ byVersion }: { byVersion: Record<string, number> }) {
  const v = versionBreakdown(byVersion);
  return (
    <span className="font-data inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] tabular-nums text-[#A6ADBC]">
      <span className="whitespace-nowrap" title="Entropy V1 requests">V1 {fmtInt(v.v1)}</span>
      <span aria-hidden className="text-[#8891A3]">/</span>
      <span className="whitespace-nowrap" title="Entropy V2 requests">V2 {fmtInt(v.v2)}</span>
      <span aria-hidden className="text-[#8891A3]">/</span>
      <span className="whitespace-nowrap" title="Entropy V3 and later requests">V3+ {fmtInt(v.v3plus)}</span>
    </span>
  );
}

export { VersionChips };

function TableShell({
  children,
  minWidth,
}: {
  children: ReactNode;
  minWidth: string;
}) {
  return (
    <div className={cn(panelClass, "w-full min-w-0 max-w-full overflow-hidden")}>
      <div className="relative w-full min-w-0 max-w-full overflow-x-auto">
        <table className={cn("w-full border-collapse text-sm", minWidth)}>
          {children}
        </table>
      </div>
    </div>
  );
}

function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-10 text-center text-sm text-[#A6ADBC]">
        {children}
      </td>
    </tr>
  );
}

function hasFeeOrAccrued(row: EntropyChainRow): boolean {
  return (
    row.currentTotalFeeUsd != null ||
    row.currentTotalFeeNative != null ||
    row.currentPythFeeNative != null ||
    row.currentProviderFeeNative != null ||
    row.accruedPythFeesUsd != null ||
    row.accruedPythFeesNative != null ||
    row.accruedProviderFeesUsd != null ||
    row.accruedProviderFeesNative != null
  );
}

// ---------------------------------------------------------------------------
// Live chain pricing & unwithdrawn DAO fees
// ---------------------------------------------------------------------------

export function LiveChainPricingTable({
  rows,
  selectedChainId,
  onSelect,
}: {
  rows: EntropyChainRow[];
  selectedChainId: number | null;
  onSelect: (chainId: number | null) => void;
}) {
  const visible = useMemo(
    () =>
      rows
        .filter((r) => r.active || hasFeeOrAccrued(r))
        .sort((a, b) => {
          const aFee =
            a.currentTotalFeeUsd !== null &&
            a.currentTotalFeeUsd !== undefined &&
            Number.isFinite(a.currentTotalFeeUsd) &&
            a.currentTotalFeeUsd > 0
              ? a.currentTotalFeeUsd
              : null;
          const bFee =
            b.currentTotalFeeUsd !== null &&
            b.currentTotalFeeUsd !== undefined &&
            Number.isFinite(b.currentTotalFeeUsd) &&
            b.currentTotalFeeUsd > 0
              ? b.currentTotalFeeUsd
              : null;
          if (aFee !== null && bFee !== null) return aFee - bFee;
          if (aFee !== null) return -1;
          if (bFee !== null) return 1;
          return b.onChainSequenceNumber - a.onChainSequenceNumber;
        }),
    [rows],
  );

  const cheapestActiveChainId = useMemo(() => {
    let bestId: number | null = null;
    let bestFee = Infinity;
    for (const r of visible) {
      if (!r.active) continue;
      const fee = r.currentTotalFeeUsd;
      if (fee === null || fee === undefined || !Number.isFinite(fee) || fee <= 0) continue;
      if (fee < bestFee) {
        bestFee = fee;
        bestId = r.chainId;
      }
    }
    return bestId;
  }, [visible]);

  const toggle = (chainId: number) =>
    onSelect(selectedChainId === chainId ? null : chainId);
  const onKey = (event: KeyboardEvent<HTMLTableRowElement>, chainId: number) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle(chainId);
    }
  };

  return (
    <TableShell minWidth="min-w-[680px]">
      <thead className="border-b border-[rgba(232,236,244,0.08)] bg-[#1B202A]/50">
        <tr>
          <th className={cn(thClass, stickyThClass)}>Chain</th>
          <th className={cn(thClass, "text-right")} title="Current total request fee (Pyth DAO + provider)">Cost / req</th>
          <th className={cn(thClass, "text-right")} title="Current on-chain Pyth DAO fee per request">Pyth DAO fee</th>
          <th className={cn(thClass, "text-right")} title="Current default provider fee per request">Provider fee</th>
          <th className={cn(thClass, "text-right")} title="Block confirmation delay before reveal">Reveal delay</th>
          <th className={cn(thClass, "text-right")} title="Accrued Pyth DAO fees sitting on-chain, not yet withdrawn">Unwithdrawn DAO</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[rgba(232,236,244,0.06)]">
        {visible.length === 0 ? (
          <EmptyRow colSpan={6}>
            Live pricing populates once on-chain fee quotes are synced.
          </EmptyRow>
        ) : (
          visible.map((row) => {
            const selected = row.chainId === selectedChainId;
            const isCheapest = row.chainId === cheapestActiveChainId;
            return (
              <tr
                key={row.chainId}
                tabIndex={0}
                data-selected={selected || undefined}
                aria-label={`Filter dashboard to ${row.name}`}
                onClick={() => toggle(row.chainId)}
                onKeyDown={(e) => onKey(e, row.chainId)}
                className={cn(
                  "group cursor-pointer transition-colors hover:bg-[#191E27] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E6B85C]",
                  selected && "bg-[#22201C] hover:bg-[#27241E] shadow-[inset_2px_0_0_#E6B85C]",
                )}
              >
                <td className={cn(tdClass, selected ? stickyTdSelectedClass : stickyTdClass)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <ChainBadge
                      chainId={row.chainId}
                      name={row.name}
                      nativeSymbol={row.nativeSymbol}
                      compact
                      variant="plain"
                    />
                    {isCheapest ? <Pill tone="teal">Lowest fee</Pill> : null}
                  </div>
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                  <div>
                    {row.currentTotalFeeUsd != null
                      ? fmtUsd(row.currentTotalFeeUsd)
                      : "—"}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#8891A3]">
                    {fmtNative(row.currentTotalFeeNative, row.nativeSymbol)}
                  </div>
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F5D58E]")}>
                  <div>
                    {row.currentPythFeeUsd != null
                      ? fmtUsd(row.currentPythFeeUsd)
                      : "—"}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#8891A3]">
                    {fmtNative(row.currentPythFeeNative, row.nativeSymbol)}
                  </div>
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#A6ADBC]")}>
                  <div>
                    {row.currentProviderFeeUsd != null
                      ? fmtUsd(row.currentProviderFeeUsd)
                      : "—"}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#8891A3]">
                    {fmtNative(row.currentProviderFeeNative, row.nativeSymbol)}
                  </div>
                </td>
                <td className={cn(tdClass, "font-data whitespace-nowrap text-right text-xs tabular-nums text-[#A6ADBC]")}>
                  {row.revealDelayBlocks != null
                    ? `${fmtInt(row.revealDelayBlocks)} blk`
                    : "—"}
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                  <div className={row.accruedPythFeesUsd ? "text-[#F5D58E]" : "text-[#A6ADBC]"}>
                    {row.accruedPythFeesUsd != null
                      ? fmtUsd(row.accruedPythFeesUsd)
                      : "—"}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#8891A3]">
                    {fmtNative(row.accruedPythFeesNative, row.nativeSymbol)}
                  </div>
                </td>
              </tr>
            );
          })
        )}
      </tbody>
    </TableShell>
  );
}

// ---------------------------------------------------------------------------
// Per-chain breakdown
// ---------------------------------------------------------------------------

export function ChainBreakdownTable({
  rows,
  selectedChainId,
  onSelect,
  nowMs,
  windowLabel,
}: {
  rows: EntropyChainRow[];
  selectedChainId: number | null;
  onSelect: (chainId: number | null) => void;
  nowMs: number;
  windowLabel?: EntropyWindow;
}) {
  const totalRequests = rows.reduce((sum, r) => sum + r.metrics.requests, 0);
  const sorted = [...rows].sort(
    (a, b) =>
      b.metrics.requests - a.metrics.requests ||
      b.onChainSequenceNumber - a.onChainSequenceNumber,
  );

  const toggle = (chainId: number) =>
    onSelect(selectedChainId === chainId ? null : chainId);
  const onKey = (event: KeyboardEvent<HTMLTableRowElement>, chainId: number) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle(chainId);
    }
  };
  return (
    <TableShell minWidth="min-w-[860px]">
      <thead className="border-b border-[rgba(232,236,244,0.08)] bg-[#1B202A]/50">
        <tr>
          <th rowSpan={2} className={cn(thClass, stickyThClass, "align-bottom")}>
            Chain
          </th>
          <th
            colSpan={2}
            className="font-data border-b border-[#4FD1C5]/25 px-2.5 py-1.5 text-left text-[9.5px] font-medium uppercase tracking-[0.16em] text-[#8CE6DD]"
          >
            Live / Lifetime
          </th>
          <th
            colSpan={6}
            className="font-data border-b border-[#E6B85C]/30 border-l-2 border-l-[rgba(232,236,244,0.16)] px-2.5 py-1.5 text-left text-[9.5px] font-medium uppercase tracking-[0.16em] text-[#F5D58E]"
          >
            {windowLabel ? `Window: ${windowLabel}` : "Selected window"}
          </th>
          <th
            colSpan={2}
            className="font-data border-b border-[rgba(232,236,244,0.08)] border-l border-l-[rgba(232,236,244,0.1)] px-2.5 py-1.5 text-left text-[9.5px] font-medium uppercase tracking-[0.16em] text-[#8891A3]"
          >
            Sync
          </th>
        </tr>
        <tr>
          <th className={thClass}>Status</th>
          <th className={cn(thClass, "text-right")} title="Live cumulative on-chain provider sequence number">
            All-time
          </th>
          <th className={cn(thClass, "border-l-2 border-[rgba(232,236,244,0.16)] text-right")}>
            Tracked
          </th>
          <th className={thClass}>Share</th>
          <th className={thClass}>V1 / V2 / V3+</th>
          <th className={cn(thClass, "text-right")} title="Successful callbacks over revealed requests">
            Callback success
          </th>
          <th className={cn(thClass, "text-right")} title="Total fees paid / Pyth DAO revenue">
            Fees / DAO
          </th>
          <th className={cn(thClass, "text-right")}>Latency</th>
          <th className={cn(thClass, "border-l border-[rgba(232,236,244,0.1)]")}>Synced</th>
          <th className={cn(thClass, "relative")}>
            <span className="sr-only">Explorer</span>
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[rgba(232,236,244,0.06)]">
        {sorted.length === 0 ? (
          <EmptyRow colSpan={11}>No chains configured yet.</EmptyRow>
        ) : (
          sorted.map((row) => {
            const selected = row.chainId === selectedChainId;
            const m = row.metrics;
            const share = totalRequests > 0 ? m.requests / totalRequests : 0;
            const callbackOk = computeRates(m).callbackSuccessRate;
            const feeNativeTooltip = [
              `Total: ${fmtNative(row.totalFeesNative, row.nativeSymbol)}`,
              row.daoRevenueNative != null
                ? `DAO: ${fmtNative(row.daoRevenueNative, row.nativeSymbol)}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ");
            const syncedTitle = [
              row.lastError ?? null,
              row.lastRpcSource
                ? `RPC: ${row.lastRpcSource === "drpc" ? "dRPC" : "public fallback"}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ");
            const explorerHref = safeHttpUrl(row.explorerBaseUrl);
            return (
              <tr
                key={row.chainId}
                tabIndex={0}
                data-selected={selected || undefined}
                aria-label={`Filter dashboard to ${row.name}`}
                onClick={() => toggle(row.chainId)}
                onKeyDown={(e) => onKey(e, row.chainId)}
                className={cn(
                  "group cursor-pointer transition-colors hover:bg-[#191E27] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E6B85C]",
                  selected && "bg-[#22201C] hover:bg-[#27241E] shadow-[inset_2px_0_0_#E6B85C]",
                )}
              >
                <td className={cn(tdClass, selected ? stickyTdSelectedClass : stickyTdClass)}>
                  <ChainBadge chainId={row.chainId} name={row.name} nativeSymbol={row.nativeSymbol} compact variant="plain" />
                </td>
                <td className={tdClass}>
                  <div className="flex flex-wrap items-center gap-1">
                    <ChainStatusPill status={row.status} />
                    {row.upgradeDetectedAt !== null ? (
                      <Pill tone="brass" title={`Proxy implementation change detected ${fmtUtcDateTime(row.upgradeDetectedAt)} UTC`}>
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden /> Upgrade
                      </Pill>
                    ) : null}
                    {row.sequenceGapDetected ? (
                      <Pill tone="rose" title="Indexed sequence numbers do not match the on-chain counter — a gap was detected">
                        <AlertTriangle className="h-2.5 w-2.5" aria-hidden /> Gap
                      </Pill>
                    ) : null}
                  </div>
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                  {fmtInt(row.onChainSequenceNumber)}
                </td>
                <td className={cn(tdClass, "border-l-2 border-[rgba(232,236,244,0.16)] font-data text-right tabular-nums text-[#F3F1EC]")}>
                  {fmtInt(m.requests)}
                </td>
                <td className={tdClass}>
                  <div className="flex items-center gap-1.5" title={`${fmtSharePct(share)} of tracked requests`}>
                    <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#232936]">
                      <div className="h-full rounded-full bg-[#E6B85C]" style={{ width: `${Math.max(share > 0 ? 3 : 0, share * 100)}%` }} />
                    </div>
                    <span className="font-data w-10 text-[11px] tabular-nums text-[#A6ADBC]">{fmtSharePct(share)}</span>
                  </div>
                </td>
                <td className={tdClass}>
                  <VersionChips byVersion={m.byVersion} />
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums")}>
                  <span className={callbackOk !== null && callbackOk < 0.95 ? "text-[#FDA4AF]" : "text-[#8CE6DD]"}>
                    {fmtPct(callbackOk)}
                  </span>
                </td>
                <td
                  title={row.totalFeesNative != null ? feeNativeTooltip : undefined}
                  className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}
                >
                  <div>
                    {fmtUsd(m.totalFeesUsd)}
                    <span className="text-[#8891A3]"> / </span>
                    <span className="text-[#F5D58E]">{fmtUsd(m.daoRevenueUsd)}</span>
                  </div>
                  {m.requests > 0 ? (
                    <div className="mt-0.5 text-[10px] text-[#8891A3]">
                      {fmtUsd((m.totalFeesUsd / m.requests) * 1000)}/1k
                      {m.totalFeesUsd > 0 ? ` · DAO ${fmtPct(m.daoRevenueUsd / m.totalFeesUsd)}` : ""}
                    </div>
                  ) : null}
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#A6ADBC]")}>
                  <div>{fmtLatency(m.avgLatencySeconds)}</div>
                  {m.avgCallbackGasEfficiency !== null &&
                  m.avgCallbackGasEfficiency !== undefined ? (
                    <div className="mt-0.5 text-[10px] text-[#8891A3]">
                      {fmtPct(m.avgCallbackGasEfficiency)} gas
                    </div>
                  ) : null}
                </td>
                <td
                  className={cn(tdClass, "border-l border-[rgba(232,236,244,0.1)] font-data whitespace-nowrap text-[11px] text-[#A6ADBC]")}
                  title={syncedTitle || undefined}
                >
                  {row.lastError ? <span className="text-[#FDA4AF]">error · </span> : null}
                  {fmtRelative(row.lastSyncedAt, nowMs)}
                </td>
                <td className={tdClass}>
                  {explorerHref ? (
                    <a
                      href={explorerHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`${row.name} block explorer`}
                      className={externalLinkClass}
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  ) : (
                    <span className="text-[#8891A3]" aria-label="No explorer configured">—</span>
                  )}
                </td>
              </tr>
            );
          })
        )}
      </tbody>
    </TableShell>
  );
}

// ---------------------------------------------------------------------------
// Top consumer dApps
// ---------------------------------------------------------------------------

const DEFAULT_CONSUMERS_SHOWN = 15;

export function TopConsumersTable({
  consumers,
  nowMs,
  selectedConsumer = null,
  onSelectConsumer,
  totalWindowRequests,
  emptyMessage = "No consumer activity tracked for this selection yet.",
}: {
  consumers: EntropyConsumer[];
  nowMs: number;
  selectedConsumer?: { address: string; chainId: number } | null;
  onSelectConsumer?: (consumer: { address: string; chainId: number } | null) => void;
  totalWindowRequests?: number;
  emptyMessage?: string;
}) {
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const rankedConsumers = useMemo(
    () =>
      [...consumers]
        .sort((a, b) => b.requests - a.requests)
        .map((consumer, idx) => ({ consumer, rank: idx + 1 })),
    [consumers],
  );

  const concentration = useMemo(() => {
    if (
      rankedConsumers.length === 0 ||
      totalWindowRequests === undefined ||
      totalWindowRequests <= 0
    ) {
      return null;
    }
    const sumTop = (n: number) =>
      rankedConsumers
        .slice(0, n)
        .reduce((sum, item) => sum + item.consumer.requests, 0);
    return {
      top1: Math.min(1, sumTop(1) / totalWindowRequests),
      top3:
        rankedConsumers.length >= 3
          ? Math.min(1, sumTop(3) / totalWindowRequests)
          : null,
      top5:
        rankedConsumers.length >= 5
          ? Math.min(1, sumTop(5) / totalWindowRequests)
          : null,
    };
  }, [rankedConsumers, totalWindowRequests]);

  const showSearch = rankedConsumers.length > 10 || search.length > 0;
  const query = search.trim().toLowerCase();
  const filteredConsumers = useMemo(() => {
    if (!query) return rankedConsumers;
    return rankedConsumers.filter(({ consumer: c }) => {
      const entity = lookupConsumerEntity(c.chainId, c.consumer);
      return (
        c.consumer.toLowerCase().includes(query) ||
        c.chainName.toLowerCase().includes(query) ||
        (entity?.label.toLowerCase().includes(query) ?? false) ||
        (entity?.category.toLowerCase().includes(query) ?? false)
      );
    });
  }, [rankedConsumers, query]);

  const displayedConsumers =
    showAll || query.length > 0
      ? filteredConsumers
      : filteredConsumers.slice(0, DEFAULT_CONSUMERS_SHOWN);
  const canToggleAll =
    query.length === 0 && filteredConsumers.length > DEFAULT_CONSUMERS_SHOWN;

  const selectedLower = selectedConsumer?.address.toLowerCase() ?? null;
  const selectedChain = selectedConsumer?.chainId ?? null;

  const handleInspectTxs = (c: EntropyConsumer) => {
    if (!onSelectConsumer) return;
    const isSame =
      selectedChain === c.chainId &&
      selectedLower === c.consumer.toLowerCase();
    if (isSame) {
      onSelectConsumer(null);
      return;
    }
    onSelectConsumer({ address: c.consumer, chainId: c.chainId });
    const el = document.getElementById("entropy-live-tape");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="min-w-0 max-w-full space-y-3">
      {concentration || showSearch ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {concentration ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#151921] px-3.5 py-2 text-[11px] text-[#A6ADBC]">
              <span className="font-data uppercase tracking-[0.16em] text-[#8891A3]">
                Concentration
              </span>
              <span className="font-data tabular-nums">
                Top 1 <span className="text-[#F5D58E]">{fmtPct(concentration.top1)}</span>
              </span>
              {concentration.top3 !== null ? (
                <span className="font-data tabular-nums">
                  Top 3 <span className="text-[#F3F1EC]">{fmtPct(concentration.top3)}</span>
                </span>
              ) : null}
              {concentration.top5 !== null ? (
                <span className="font-data tabular-nums">
                  Top 5 <span className="text-[#8CE6DD]">{fmtPct(concentration.top5)}</span>
                </span>
              ) : null}
            </div>
          ) : (
            <span />
          )}

          {showSearch ? (
            <label className="relative flex w-full max-w-[260px] items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#8891A3]"
                aria-hidden
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter address, dApp, chain…"
                aria-label="Filter consumer dApps"
                className="font-data h-8 w-full rounded-lg border border-[rgba(232,236,244,0.12)] bg-[#151921] pl-8 pr-7 text-xs text-[#F3F1EC] placeholder:text-[#8891A3] focus:border-[#E6B85C]/50 focus:outline-none [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear consumer search"
                  className="absolute right-2 text-[#8891A3] transition-colors hover:text-[#F3F1EC]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              ) : null}
            </label>
          ) : null}
        </div>
      ) : null}

      <TableShell minWidth="min-w-[800px]">
        <thead className="border-b border-[rgba(232,236,244,0.08)] bg-[#1B202A]/50">
          <tr>
            <th className={thClass}>#</th>
            <th className={thClass}>Chain</th>
            <th className={thClass}>Consumer contract</th>
            <th className={cn(thClass, "text-right")}>Requests</th>
            <th className={cn(thClass, "text-right")}>Health</th>
            <th className={cn(thClass, "text-right")}>Callback failed</th>
            <th className={cn(thClass, "text-right")}>Fees / avg req</th>
            <th className={thClass}>Last seen</th>
            {onSelectConsumer ? (
              <th className={cn(thClass, "text-right")}>Tape</th>
            ) : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-[rgba(232,236,244,0.06)]">
          {displayedConsumers.length === 0 ? (
            <EmptyRow colSpan={onSelectConsumer ? 9 : 8}>
              {rankedConsumers.length === 0
                ? emptyMessage
                : query
                  ? "No consumers match your search filter."
                  : emptyMessage}
            </EmptyRow>
          ) : (
            displayedConsumers.map(({ consumer: c, rank }) => {
              const revealed = c.fulfilled + c.callbackFailed;
              const okRate = revealed > 0 ? c.fulfilled / revealed : null;
              const tone: "teal" | "brass" | "rose" | "slate" =
                okRate === null
                  ? "slate"
                  : okRate >= 0.99
                    ? "teal"
                    : okRate >= 0.95
                      ? "brass"
                      : "rose";
              const avgFee = c.requests > 0 ? c.feesUsd / c.requests : null;
              const entity = lookupConsumerEntity(c.chainId, c.consumer);
              const entitySourceHref = entity ? safeHttpUrl(entity.source) : null;
              const consumerExplorerHref = safeHttpUrl(
                c.explorerBaseUrl
                  ? explorerAddressUrl(c.explorerBaseUrl, c.consumer)
                  : null,
              );
              const isSelected =
                selectedChain === c.chainId &&
                selectedLower === c.consumer.toLowerCase();
              return (
                <tr
                  key={`${c.chainId}:${c.consumer}`}
                  data-selected={isSelected || undefined}
                  className={cn(
                    "transition-colors hover:bg-[#1B202A]/50",
                    isSelected && "bg-[#E6B85C]/8 shadow-[inset_2px_0_0_#E6B85C]",
                  )}
                >
                  <td className={cn(tdClass, "font-data text-[11px] tabular-nums text-[#8891A3]")}>
                    {rank}
                  </td>
                  <td className={tdClass}>
                    <ChainBadge chainId={c.chainId} name={c.chainName} nativeSymbol={c.nativeSymbol} compact variant="plain" />
                  </td>
                  <td className={tdClass}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {entity ? (
                        <>
                          {entitySourceHref ? (
                            <a
                              href={entitySourceHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs font-medium text-[#F3F1EC] underline decoration-[rgba(232,236,244,0.25)] underline-offset-2 transition-colors hover:text-[#F5D58E]"
                              title={`Verified source: ${entitySourceHref}`}
                            >
                              {entity.label}
                            </a>
                          ) : (
                            <span className="text-xs font-medium text-[#F3F1EC]">
                              {entity.label}
                            </span>
                          )}
                          <Pill tone={CONSUMER_CATEGORY_TONE[entity.category]}>
                            {entity.category}
                          </Pill>
                        </>
                      ) : null}
                      <span className="font-data text-xs text-[#F3F1EC]" title={c.consumer}>
                        {shortHex(c.consumer)}
                      </span>
                      <CopyHashButton value={c.consumer} toastMessage="Consumer address copied" />
                      {consumerExplorerHref ? (
                        <a
                          href={consumerExplorerHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="View consumer on block explorer"
                          className={externalLinkClass}
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                        </a>
                      ) : null}
                    </div>
                  </td>
                  <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                    {fmtInt(c.requests)}
                  </td>
                  <td className={cn(tdClass, "text-right")}>
                    <Pill tone={tone} title={`${fmtInt(c.fulfilled)} succeeded / ${fmtInt(revealed)} revealed`}>
                      {okRate !== null ? fmtPct(okRate) : "—"}
                    </Pill>
                  </td>
                  <td
                    className={cn(
                      tdClass,
                      "font-data text-right tabular-nums",
                      c.callbackFailed > 0 ? "text-[#FDA4AF]" : "text-[#8891A3]",
                    )}
                  >
                    {fmtInt(c.callbackFailed)}
                  </td>
                  <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                    <div>{fmtUsd(c.feesUsd)}</div>
                    {avgFee !== null ? (
                      <div className="mt-0.5 text-[10px] text-[#8891A3]">{fmtUsd(avgFee)}/req</div>
                    ) : null}
                  </td>
                  <td
                    className={cn(tdClass, "font-data whitespace-nowrap text-[11px] text-[#A6ADBC]")}
                    title={`${fmtUtcDateTime(c.lastSeenAt)} UTC`}
                  >
                    {fmtRelative(c.lastSeenAt, nowMs)}
                  </td>
                  {onSelectConsumer ? (
                    <td className={cn(tdClass, "text-right")}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleInspectTxs(c)}
                        title={
                          isSelected
                            ? "Clear consumer filter from live request tape"
                            : "Filter live request tape to this consumer"
                        }
                        className={cn(
                          "font-data inline-flex items-center rounded-md border px-2 py-1 text-[10px] font-medium transition-colors",
                          isSelected
                            ? "border-[#E6B85C]/50 bg-[#E6B85C]/15 text-[#F5D58E]"
                            : "border-[rgba(232,236,244,0.12)] bg-[#1B202A] text-[#A6ADBC] hover:border-[#4FD1C5]/40 hover:text-[#8CE6DD]",
                        )}
                      >
                        {isSelected ? "Active" : "Txs"}
                      </button>
                    </td>
                  ) : null}
                </tr>
              );
            })
          )}
        </tbody>
      </TableShell>

      {canToggleAll ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="font-data inline-flex items-center gap-1.5 rounded-lg border border-[rgba(232,236,244,0.12)] bg-[#151921] px-3.5 py-1.5 text-xs text-[#A6ADBC] transition-colors hover:border-[#E6B85C]/40 hover:text-[#F5D58E]"
          >
            {showAll
              ? `Show top ${DEFAULT_CONSUMERS_SHOWN}`
              : `Show all ${filteredConsumers.length} dApps`}
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live request tape
// ---------------------------------------------------------------------------

const TAPE_FILTERS = [
  { value: "all", label: "All" },
  { value: "callback_failed", label: "Callback Failed" },
  { value: "pending", label: "Pending" },
  { value: "unfulfilled", label: "Unfulfilled" },
] as const;

const DEFAULT_TAPE_SHOWN = 12;

export function LiveRequestTape({
  items,
  loading,
  filter,
  onFilterChange,
  lean,
  nowMs,
  selectedChainName = null,
  onClearChain,
  selectedConsumer = null,
  selectedConsumerChainName = null,
  onClearConsumer,
}: {
  items: EntropyRecentRequestItem[] | undefined;
  loading: boolean;
  filter: EntropyTapeStatusFilter;
  onFilterChange: (value: EntropyTapeStatusFilter) => void;
  lean: boolean;
  nowMs: number;
  selectedChainName?: string | null;
  onClearChain?: () => void;
  selectedConsumer?: { address: string; chainId: number } | null;
  selectedConsumerChainName?: string | null;
  onClearConsumer?: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const visibleItems =
    items && items.length > DEFAULT_TAPE_SHOWN && !showAll
      ? items.slice(0, DEFAULT_TAPE_SHOWN)
      : items;
  const canToggleAll = items !== undefined && items.length > DEFAULT_TAPE_SHOWN;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <GrowthSegmentedControl<EntropyTapeStatusFilter>
            label="Request status filter"
            value={filter}
            options={TAPE_FILTERS}
            onChange={onFilterChange}
          />
          {selectedChainName ? (
            onClearChain ? (
              <button
                type="button"
                onClick={onClearChain}
                title={`Filtering live tape to ${selectedChainName} — click to clear`}
                className="font-data inline-flex items-center gap-1.5 rounded-full border border-[#E6B85C]/40 bg-[#E6B85C]/12 px-2.5 py-1 text-[11px] text-[#F5D58E] transition-colors hover:bg-[#E6B85C]/20"
              >
                Chain: {selectedChainName}
                <X className="h-3 w-3" aria-hidden />
              </button>
            ) : (
              <span
                title={`Filtering live tape to ${selectedChainName}`}
                className="font-data inline-flex items-center gap-1.5 rounded-full border border-[#E6B85C]/40 bg-[#E6B85C]/12 px-2.5 py-1 text-[11px] text-[#F5D58E]"
              >
                Chain: {selectedChainName}
              </span>
            )
          ) : null}
          {selectedConsumer ? (
            onClearConsumer ? (
              <button
                type="button"
                onClick={onClearConsumer}
                title={`Filtering live tape to ${selectedConsumerChainName ? `${selectedConsumerChainName} · ` : ""}${selectedConsumer.address} — click to clear`}
                className="font-data inline-flex items-center gap-1.5 rounded-full border border-[#E6B85C]/40 bg-[#E6B85C]/12 px-2.5 py-1 text-[11px] text-[#F5D58E] transition-colors hover:bg-[#E6B85C]/20"
              >
                Consumer: {selectedConsumerChainName ? `${selectedConsumerChainName} · ` : ""}
                {shortHex(selectedConsumer.address)}
                <X className="h-3 w-3" aria-hidden />
              </button>
            ) : (
              <span
                title={`Filtering live tape to ${selectedConsumerChainName ? `${selectedConsumerChainName} · ` : ""}${selectedConsumer.address}`}
                className="font-data inline-flex items-center gap-1.5 rounded-full border border-[#E6B85C]/40 bg-[#E6B85C]/12 px-2.5 py-1 text-[11px] text-[#F5D58E]"
              >
                Consumer: {selectedConsumerChainName ? `${selectedConsumerChainName} · ` : ""}
                {shortHex(selectedConsumer.address)}
              </span>
            )
          ) : null}
        </div>
        {lean ? (
          <span
            title="Lean mode keeps storage small: 100% of failed and pending requests are stored, but only the latest 25 fulfilled requests per chain per sync tick. Aggregate charts and tables count 100% of indexed requests."
            className="font-data inline-flex max-w-full items-center gap-1.5 rounded-full border border-[rgba(232,236,244,0.12)] bg-[#1B202A] px-2.5 py-1 text-[11px] leading-snug text-[#A6ADBC]"
          >
            <Info className="h-3 w-3 shrink-0 text-[#E6B85C]" aria-hidden />
            All failures &amp; pending + latest 25 fulfilled / tick
          </span>
        ) : null}
      </div>

      <TableShell minWidth="min-w-[860px]">
        <thead className="border-b border-[rgba(232,236,244,0.08)] bg-[#1B202A]/50">
          <tr>
            <th className={cn(thClass, stickyThClass)}>Chain</th>
            <th className={thClass}>Time</th>
            <th className={thClass}>Status</th>
            <th className={thClass}>Ver</th>
            <th className={thClass}>Sequence</th>
            <th className={thClass}>Consumer</th>
            <th className={cn(thClass, "text-right")}>Latency / gas</th>
            <th className={cn(thClass, "text-right")}>Fee</th>
            <th className={thClass}>Links</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[rgba(232,236,244,0.06)]">
          {items === undefined && loading ? (
            Array.from({ length: 5 }, (_, i) => (
              <tr key={i}>
                <td colSpan={9} className="px-3 py-3">
                  <div className="h-5 animate-pulse rounded bg-[#1B202A]" />
                </td>
              </tr>
            ))
          ) : !visibleItems || visibleItems.length === 0 ? (
            <EmptyRow colSpan={9}>
              No requests match this filter yet. New requests appear here live as each sync tick lands.
            </EmptyRow>
          ) : (
            visibleItems.map((req) => {
              const status = REQUEST_STATUS[req.status];
              const version = parseVersion(req.protocolVersion);
              const hasGasLimit =
                req.callbackGasUsed !== null &&
                req.gasLimit !== null &&
                req.gasLimit > 0;
              const gasRatio = hasGasLimit
                ? req.callbackGasUsed! / req.gasLimit!
                : null;
              const gasBarPct =
                gasRatio !== null ? Math.min(100, Math.max(2, gasRatio * 100)) : 0;
              const isOog = gasRatio !== null && gasRatio >= 0.95;
              const gasBarColor = isOog
                ? "bg-[#FB7185]"
                : gasRatio !== null && gasRatio >= 0.8
                  ? "bg-[#E6B85C]"
                  : "bg-[#4FD1C5]";
              const txHref = safeHttpUrl(
                req.explorerBaseUrl
                  ? explorerTxUrl(req.explorerBaseUrl, req.requestTxHash)
                  : null,
              );
              const entropyHref = safeHttpUrl(req.entropyExplorerUrl);

              return (
                <tr key={req.dedupKey} className="group transition-colors hover:bg-[#191E27]">
                  <td className={cn(tdClass, stickyTdClass)}>
                    <ChainBadge chainId={req.chainId} name={req.chainName} nativeSymbol={req.nativeSymbol} compact variant="plain" />
                  </td>
                  <td className={cn(tdClass, "font-data whitespace-nowrap text-[11px] text-[#A6ADBC]")} title={`${fmtUtcDateTime(req.requestTime)} UTC`}>
                    {fmtRelative(req.requestTime, nowMs)}
                  </td>
                  <td className={tdClass}><Pill tone={status.tone}>{status.label}</Pill></td>
                  <td className={tdClass}>
                    <Pill tone="slate">{version !== null ? `v${version}` : req.protocolVersion}</Pill>
                  </td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-1.5">
                      <span className="font-data text-xs tabular-nums text-[#F3F1EC]">#{req.sequenceNumber}</span>
                      <CopyHashButton value={req.sequenceNumber} toastMessage="Sequence number copied" />
                    </div>
                  </td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-1.5">
                      <span className="font-data text-xs text-[#F3F1EC]" title={req.consumer}>{shortHex(req.consumer)}</span>
                      <CopyHashButton value={req.consumer} toastMessage="Consumer address copied" />
                    </div>
                  </td>
                  <td className={cn(tdClass, "font-data whitespace-nowrap text-right text-xs tabular-nums text-[#A6ADBC]")}>
                    {hasGasLimit && gasRatio !== null ? (
                      <div className="flex flex-col items-end gap-1">
                        <div className="inline-flex items-center gap-1.5">
                          <span>
                            {fmtLatency(req.latencySeconds)}
                            <span className="text-[#8891A3]"> · </span>
                            {fmtInt(req.callbackGasUsed!)} / {fmtInt(req.gasLimit!)} ({Math.round(gasRatio * 100)}%)
                          </span>
                          {isOog ? (
                            <Pill
                              tone="rose"
                              title="Callback consumed ≥95% of its gas limit (likely out-of-gas risk)"
                            >
                              OOG
                            </Pill>
                          ) : null}
                        </div>
                        <div className="h-1 w-24 overflow-hidden rounded-full bg-[#232936]">
                          <div
                            className={cn("h-full rounded-full", gasBarColor)}
                            style={{ width: `${gasBarPct}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        {fmtLatency(req.latencySeconds)}
                        <span className="text-[#8891A3]"> · </span>
                        {req.callbackGasUsed !== null ? `${fmtInt(req.callbackGasUsed)} gas` : "—"}
                      </>
                    )}
                  </td>
                  <td className={cn(tdClass, "font-data text-right text-xs tabular-nums text-[#F3F1EC]")}>
                    {req.feeUsd !== null ? fmtUsd(req.feeUsd) : "—"}
                  </td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-2 whitespace-nowrap text-xs">
                      {txHref ? (
                        <a
                          href={txHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={externalLinkClass}
                          title="Request transaction on the chain explorer"
                        >
                          Tx <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      ) : (
                        <span className="text-[#8891A3]">—</span>
                      )}
                      {entropyHref ? (
                        <a
                          href={entropyHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={externalLinkClass}
                          title="Open in the Pyth Entropy Explorer"
                        >
                          Entropy <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </TableShell>

      {canToggleAll || (items && items.length >= 50) ? (
        <div className="flex flex-col items-center gap-1.5">
          {canToggleAll ? (
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              className="font-data inline-flex items-center gap-1.5 rounded-lg border border-[rgba(232,236,244,0.12)] bg-[#151921] px-3.5 py-1.5 text-xs text-[#A6ADBC] transition-colors hover:border-[#E6B85C]/40 hover:text-[#F5D58E]"
            >
              {showAll
                ? `Show latest ${DEFAULT_TAPE_SHOWN}`
                : `Show all ${items.length} requests`}
            </button>
          ) : null}
          {items && visibleItems && items.length >= 50 ? (
            <p className="font-data text-[11px] text-[#8891A3]">
              Showing {visibleItems.length} of {items.length} recent requests (latest 50 cap)
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
