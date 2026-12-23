"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { AlertTriangle, ExternalLink, Info } from "lucide-react";
import { ChainBadge } from "@/components/entropy/chain-badge";
import { CopyHashButton } from "@/components/entropy/copy-hash-button";
import { GrowthSegmentedControl } from "@/components/growth-controls";
import { cn } from "@/lib/utils";
import {
  computeRates,
  explorerAddressUrl,
  explorerTxUrl,
  fmtInt,
  fmtLatency,
  fmtPct,
  fmtRelative,
  fmtUsd,
  fmtUtcDateTime,
  parseVersion,
  shortHex,
  versionBreakdown,
  type EntropyChainRow,
  type EntropyChainStatusKind,
  type EntropyConsumer,
  type EntropyRecentRequestItem,
  type EntropyRequestStatus,
  type EntropyTapeStatusFilter,
} from "./types";

export const panelClass =
  "rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921] shadow-[0_20px_50px_rgba(4,6,10,0.3)]";

const thClass =
  "font-data whitespace-nowrap px-2.5 py-2.5 text-left text-[10px] font-medium uppercase tracking-[0.16em] text-[#6E7687]";
const tdClass = "px-2.5 py-3 align-middle";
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
  discovered: { label: "Discovered", tone: "brass" },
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

function VersionChips({ byVersion }: { byVersion: Record<string, number> }) {
  const v = versionBreakdown(byVersion);
  return (
    <span className="font-data inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] tabular-nums text-[#A6ADBC]">
      <span title="Entropy V1 requests">V1 {fmtInt(v.v1)}</span>
      <span aria-hidden className="text-[#6E7687]">/</span>
      <span title="Entropy V2 requests">V2 {fmtInt(v.v2)}</span>
      <span aria-hidden className="text-[#6E7687]">/</span>
      <span title="Entropy V3 and later requests">V3+ {fmtInt(v.v3plus)}</span>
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

// ---------------------------------------------------------------------------
// Per-chain breakdown
// ---------------------------------------------------------------------------

export function ChainBreakdownTable({
  rows,
  selectedChainId,
  onSelect,
  nowMs,
}: {
  rows: EntropyChainRow[];
  selectedChainId: number | null;
  onSelect: (chainId: number | null) => void;
  nowMs: number;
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
          <th className={thClass}>Chain</th>
          <th className={thClass}>Status</th>
          <th className={cn(thClass, "text-right")}>Tracked</th>
          <th className={thClass}>Share</th>
          <th className={cn(thClass, "text-right")} title="Live cumulative on-chain provider sequence number">All-time</th>
          <th className={thClass}>V1 / V2 / V3+</th>
          <th className={cn(thClass, "text-right")} title="Successful callbacks over revealed requests">CB ok</th>
          <th className={cn(thClass, "text-right")} title="Total fees paid / Pyth DAO revenue">Fees / DAO</th>
          <th className={cn(thClass, "text-right")}>Latency</th>
          <th className={thClass}>Synced</th>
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
            return (
              <tr
                key={row.chainId}
                tabIndex={0}
                aria-selected={selected}
                aria-label={`Filter dashboard to ${row.name}`}
                onClick={() => toggle(row.chainId)}
                onKeyDown={(e) => onKey(e, row.chainId)}
                className={cn(
                  "cursor-pointer transition-colors hover:bg-[#1B202A]/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#E6B85C]",
                  selected && "bg-[#E6B85C]/8 shadow-[inset_2px_0_0_#E6B85C]",
                )}
              >
                <td className={tdClass}>
                  <ChainBadge chainId={row.chainId} name={row.name} nativeSymbol={row.nativeSymbol} compact />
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
                  {fmtInt(m.requests)}
                </td>
                <td className={tdClass}>
                  <div className="flex items-center gap-1.5" title={`${(share * 100).toFixed(1)}% of tracked requests`}>
                    <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#232936]">
                      <div className="h-full rounded-full bg-[#E6B85C]" style={{ width: `${Math.max(share > 0 ? 3 : 0, share * 100)}%` }} />
                    </div>
                    <span className="font-data w-8 text-[11px] tabular-nums text-[#A6ADBC]">{(share * 100).toFixed(0)}%</span>
                  </div>
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                  {fmtInt(row.onChainSequenceNumber)}
                </td>
                <td className={tdClass}>
                  <VersionChips byVersion={m.byVersion} />
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums")}>
                  <span className={callbackOk !== null && callbackOk < 0.95 ? "text-[#FDA4AF]" : "text-[#8CE6DD]"}>
                    {fmtPct(callbackOk)}
                  </span>
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                  <div>
                    {fmtUsd(m.totalFeesUsd)}
                    <span className="text-[#6E7687]"> / </span>
                    <span className="text-[#F5D58E]">{fmtUsd(m.daoRevenueUsd)}</span>
                  </div>
                  {m.requests > 0 ? (
                    <div className="mt-0.5 text-[10px] text-[#6E7687]">
                      {fmtUsd((m.totalFeesUsd / m.requests) * 1000)}/1k
                      {m.totalFeesUsd > 0 ? ` · DAO ${fmtPct(m.daoRevenueUsd / m.totalFeesUsd)}` : ""}
                    </div>
                  ) : null}
                </td>
                <td className={cn(tdClass, "font-data text-right tabular-nums text-[#A6ADBC]")}>
                  <div>{fmtLatency(m.avgLatencySeconds)}</div>
                  {m.avgCallbackGasEfficiency !== null &&
                  m.avgCallbackGasEfficiency !== undefined ? (
                    <div className="mt-0.5 text-[10px] text-[#6E7687]">
                      {fmtPct(m.avgCallbackGasEfficiency)} gas
                    </div>
                  ) : null}
                </td>
                <td className={cn(tdClass, "font-data whitespace-nowrap text-[11px] text-[#A6ADBC]")} title={row.lastError ?? undefined}>
                  {row.lastError ? <span className="text-[#FDA4AF]">error · </span> : null}
                  {fmtRelative(row.lastSyncedAt, nowMs)}
                </td>
                <td className={tdClass}>
                  {row.explorerBaseUrl ? (
                    <a
                      href={row.explorerBaseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`${row.name} block explorer`}
                      className={externalLinkClass}
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    </a>
                  ) : (
                    <span className="text-[#6E7687]" aria-label="No explorer configured">—</span>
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

export function TopConsumersTable({
  consumers,
  nowMs,
}: {
  consumers: EntropyConsumer[];
  nowMs: number;
}) {
  return (
    <TableShell minWidth="min-w-[760px]">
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
        </tr>
      </thead>
      <tbody className="divide-y divide-[rgba(232,236,244,0.06)]">
        {consumers.length === 0 ? (
          <EmptyRow colSpan={8}>No consumer activity tracked for this selection yet.</EmptyRow>
        ) : (
          consumers.map((c, index) => {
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
            return (
            <tr key={`${c.chainId}:${c.consumer}`} className="transition-colors hover:bg-[#1B202A]/50">
              <td className={cn(tdClass, "font-data text-[11px] tabular-nums text-[#6E7687]")}>{index + 1}</td>
              <td className={tdClass}>
                <ChainBadge chainId={c.chainId} name={c.chainName} nativeSymbol={c.nativeSymbol} compact />
              </td>
              <td className={tdClass}>
                <div className="flex items-center gap-1.5">
                  <span className="font-data text-xs text-[#F3F1EC]" title={c.consumer}>{shortHex(c.consumer)}</span>
                  <CopyHashButton value={c.consumer} toastMessage="Consumer address copied" />
                  <a
                    href={explorerAddressUrl(c.explorerBaseUrl, c.consumer)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="View consumer on block explorer"
                    className={externalLinkClass}
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                </div>
              </td>
              <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>{fmtInt(c.requests)}</td>
              <td className={cn(tdClass, "text-right")}>
                <Pill tone={tone} title={`${fmtInt(c.fulfilled)} succeeded / ${fmtInt(revealed)} revealed`}>
                  {okRate !== null ? fmtPct(okRate) : "—"}
                </Pill>
              </td>
              <td className={cn(tdClass, "font-data text-right tabular-nums", c.callbackFailed > 0 ? "text-[#FDA4AF]" : "text-[#6E7687]")}>
                {fmtInt(c.callbackFailed)}
              </td>
              <td className={cn(tdClass, "font-data text-right tabular-nums text-[#F3F1EC]")}>
                <div>{fmtUsd(c.feesUsd)}</div>
                {avgFee !== null ? (
                  <div className="mt-0.5 text-[10px] text-[#6E7687]">{fmtUsd(avgFee)}/req</div>
                ) : null}
              </td>
              <td className={cn(tdClass, "font-data whitespace-nowrap text-[11px] text-[#A6ADBC]")} title={`${fmtUtcDateTime(c.lastSeenAt)} UTC`}>
                {fmtRelative(c.lastSeenAt, nowMs)}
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
// Live request tape
// ---------------------------------------------------------------------------

const TAPE_FILTERS = [
  { value: "all", label: "All" },
  { value: "callback_failed", label: "Callback Failed" },
  { value: "pending", label: "Pending" },
  { value: "unfulfilled", label: "Unfulfilled" },
] as const;

export function LiveRequestTape({
  items,
  loading,
  filter,
  onFilterChange,
  lean,
  nowMs,
}: {
  items: EntropyRecentRequestItem[] | undefined;
  loading: boolean;
  filter: EntropyTapeStatusFilter;
  onFilterChange: (value: EntropyTapeStatusFilter) => void;
  lean: boolean;
  nowMs: number;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GrowthSegmentedControl<EntropyTapeStatusFilter>
          label="Request status filter"
          value={filter}
          options={TAPE_FILTERS}
          onChange={onFilterChange}
        />
        {lean ? (
          <span
            title="Lean mode keeps storage small: 100% of failed and pending requests are stored, but only the latest 25 fulfilled requests per chain per sync tick."
            className="font-data inline-flex items-center gap-1.5 rounded-full border border-[rgba(232,236,244,0.12)] bg-[#1B202A] px-2.5 py-1 text-[11px] text-[#A6ADBC]"
          >
            <Info className="h-3 w-3 text-[#E6B85C]" aria-hidden />
            Lean mode · 100% failed &amp; pending + latest 25 fulfilled / chain / tick
          </span>
        ) : null}
      </div>

      <TableShell minWidth="min-w-[860px]">
        <thead className="border-b border-[rgba(232,236,244,0.08)] bg-[#1B202A]/50">
          <tr>
            <th className={thClass}>Time</th>
            <th className={thClass}>Chain</th>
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
          ) : !items || items.length === 0 ? (
            <EmptyRow colSpan={9}>
              No requests match this filter yet. New requests appear here live as each sync tick lands.
            </EmptyRow>
          ) : (
            items.map((req) => {
              const status = REQUEST_STATUS[req.status];
              const version = parseVersion(req.protocolVersion);
              return (
                <tr key={req.dedupKey} className="transition-colors hover:bg-[#1B202A]/50">
                  <td className={cn(tdClass, "font-data whitespace-nowrap text-[11px] text-[#A6ADBC]")} title={`${fmtUtcDateTime(req.requestTime)} UTC`}>
                    {fmtRelative(req.requestTime, nowMs)}
                  </td>
                  <td className={tdClass}>
                    <ChainBadge chainId={req.chainId} name={req.chainName} nativeSymbol={req.nativeSymbol} compact />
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
                    {fmtLatency(req.latencySeconds)}
                    <span className="text-[#6E7687]"> · </span>
                    {req.callbackGasUsed !== null ? `${fmtInt(req.callbackGasUsed)} gas` : "—"}
                  </td>
                  <td className={cn(tdClass, "font-data text-right text-xs tabular-nums text-[#F3F1EC]")}>
                    {req.feeUsd !== null ? fmtUsd(req.feeUsd) : "—"}
                  </td>
                  <td className={tdClass}>
                    <div className="flex items-center gap-2 whitespace-nowrap text-xs">
                      <a
                        href={explorerTxUrl(req.explorerBaseUrl, req.requestTxHash)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={externalLinkClass}
                        title="Request transaction on the chain explorer"
                      >
                        Tx <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                      <a
                        href={req.entropyExplorerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={externalLinkClass}
                        title="Open in the Pyth Entropy Explorer"
                      >
                        Entropy <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </TableShell>
    </div>
  );
}
