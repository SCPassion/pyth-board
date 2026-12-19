"use client";

import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { CircleDot, ListOrdered } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { HOLDER_ENTITY_BY_OWNER, holderView } from "@/lib/growth/holderEntities";
import { holderBarBalances, holderBarWidths } from "@/lib/growth/holderBars";
import type { HolderPeriod } from "@/lib/growth/holderRankings";
import { changedHolders, orderHolderMovers, type HolderOrder } from "@/lib/growth/holderMovers";
import { AddressRankSearch } from "@/components/address-rank-search";
import { PythHolderBubbles } from "@/components/pyth-holder-bubbles";
import { GrowthSegmentedControl, growthFilterClassName, growthSelectClassName } from "@/components/growth-controls";

const integer = new Intl.NumberFormat("en-US");
const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
function tokens(value: string, signed = false) {
  const raw = BigInt(value), absolute = raw < 0n ? -raw : raw;
  const fraction = (absolute % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return (raw < 0n ? "−" : signed && raw > 0n ? "+" : "") + integer.format(absolute / 1_000_000n) + (fraction ? `.${fraction}` : "");
}

export function PythHolderLeaderboard() {
  const snapshot = useQuery(api.pythHolderRankings.latest, {});
  const [excludePooled, setExcludePooled] = useState(false);
  const [limit, setLimit] = useState(100);
  const [days, setDays] = useState<HolderPeriod>(7);
  const [display, setDisplay] = useState<"bubbles" | "list">("bubbles");
  const [order, setOrder] = useState<HolderOrder>("balance");
  const [selectedOwner, setSelectedOwner] = useState<string | null>(null);
  const period = snapshot?.periods.find(period => period.days === days);
  const ready = period?.status === "ready";
  const view = useMemo(() => holderView(snapshot?.entries ?? [], excludePooled), [snapshot?.entries, excludePooled]);
  const changed = useMemo(() => changedHolders(view, days, ready), [view, days, ready]);
  const ranked = useMemo(() => orderHolderMovers(changed, days, order, ready), [changed, days, order, ready]);
  const rows = useMemo(() => ranked.slice(0, limit), [ranked, limit]);
  const orderLabel = order === "balance" ? "balance" : order === "increase" ? "largest increases" : "largest reductions";
  const largest = view.reduce((maximum, row) => {
    const delta = period?.status === "ready" ? row.changes.find(change => change.days === days)?.amountDelta : null;
    const { current, previous } = holderBarBalances(row.amount, delta);
    return current > maximum ? (current > previous ? current : previous) : previous > maximum ? previous : maximum;
  }, 0n);
  const compact = limit > 10;
  return <section aria-labelledby="holder-ranking-title">
    <div className="min-w-0 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921] p-5 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-6">
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h3 id="holder-ranking-title" className="text-base font-medium text-[#F3F1EC]">Top PYTH holders</h3>
      {snapshot && <p className="font-data text-xs text-[#6E7687]" title={new Date(snapshot.collectedAt).toUTCString()}>Updated {new Date(snapshot.collectedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC</p>}
    </div>
    <div className="mt-5 flex flex-wrap items-center gap-3">
      <p className="text-xs font-medium text-[#A6ADBC]">View</p>
      <GrowthSegmentedControl label="Holder display" value={display} onChange={setDisplay} size="md" options={[
        {value:"bubbles",label:"Bubble map",icon:CircleDot},
        {value:"list",label:"Ranked list",icon:ListOrdered},
      ]} />
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(232,236,244,0.08)] pb-3">
      <label className={growthFilterClassName(excludePooled)}>
        <input type="checkbox" checked={excludePooled} onChange={event => setExcludePooled(event.target.checked)} className="h-4 w-4 accent-[#E6B85C] focus-visible:outline-[#E6B85C]" />
        Exclude pooled custody
      </label>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2 text-[#A6ADBC]">Rank by
          <select value={order} onChange={event => setOrder(event.target.value as HolderOrder)} className={growthSelectClassName}>
            <option value="balance">PYTH balance</option><option value="increase">Largest increases</option><option value="reduction">Largest reductions</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-[#A6ADBC]">Show
          <select value={limit} onChange={event => setLimit(Number(event.target.value))} className={growthSelectClassName}>
            {[10, 50, 100].map(count => <option key={count} value={count}>Top {count}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[#A6ADBC]">Compare
          <select value={days} onChange={event => setDays(Number(event.target.value) as HolderPeriod)} className={growthSelectClassName}>
            <option value={1}>24 hours</option><option value={7}>7 days</option><option value={30}>30 days</option>
          </select>
        </label>
      </div>
    </div>
    {display === "list" && <AddressRankSearch onLookup={address => {
      if (!snapshot) return { message: "Awaiting the first holder ranking snapshot.", tone: "info" };
      const position = ranked.findIndex(entry => entry.owner === address);
      const row = ranked[position];
      if (row && position < limit) return {
        message: `Rank #${position + 1} by ${orderLabel} in the selected Top ${limit} · Holder rank #${row.viewRank} · ${tokens(row.amount)} PYTH native balance.`, tone: "found",
      };
      if (row) return { message: `Rank #${position + 1} by ${orderLabel}, outside the selected Top ${limit}. Choose a larger Top list to see it.`, tone: "info" };
      if (excludePooled && snapshot.entries.some(entry => entry.owner === address)) return {
        message: "This address is in the tracked top 100 but hidden by Exclude pooled custody. Turn off that filter to see its rank.", tone: "info",
      };
      if (view.some(entry => entry.owner === address)) return {
        message: !ready ? "Changes are unavailable for this comparison period. Choose another interval." : changed.some(entry => entry.owner === address)
          ? "This owner changed in the other direction. Select PYTH balance to see increases and reductions together."
          : "This tracked owner has no recorded nonzero change in this interval, or its previous balance is unknown. Choose another interval.", tone: "info",
      };
      return { message: `Not in the selected Top ${limit}. This snapshot tracks only the top 100 native holders; the address may still hold PYTH outside that ranking.`, tone: "info" };
    }} />}
    {snapshot ? <>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-xs text-[#A6ADBC]">Showing {rows.length} of {ranked.length} {order === "balance" ? "owners with changes" : order === "increase" ? "owners with increases" : "owners with reductions"} · {snapshot.entries.length} tracked{excludePooled ? " · pooled custody excluded" : ""}</p>
        {display === "list" && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#A6ADBC]" aria-label="Balance bar legend">
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-5 rounded-sm bg-[#6E7687]" />Retained</span>
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-5 rounded-sm bg-[#4FD1C5]" />Added</span>
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-5 rounded-sm border border-dashed border-[#FB7185] bg-[#FB7185]/12" />Removed</span>
        </div>}
      </div>
      {excludePooled && <p className="mt-2 text-sm leading-relaxed text-[#6E7687]">Filtered within the tracked top 100; lower-ranked owners are not fetched.</p>}
      {Date.now() - snapshot.collectedAt > 36 * 60 * 60 * 1000 && <p role="status" className="mt-3 text-sm text-[#E6B85C]">Collection is overdue. Showing the last successful snapshot.</p>}
      <p role="status" className="mt-2 text-xs leading-relaxed text-[#A6ADBC]">
        {period?.status === "collecting" ? `Collecting history · ${days === 1 ? "24-hour" : `${days}-day`} changes aren’t available yet.` : period?.status === "missing" ? `Snapshot unavailable for ${period.date}. Changes cannot be calculated.` : `Compared with ${period?.collectedAt ? new Date(period.collectedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) : period?.date} UTC`}
      </p>
      {order !== "balance" && <p className="mt-2 text-xs leading-relaxed text-[#6E7687]">Ranked by net PYTH {order === "increase" ? "added" : "removed"}, among the latest top 100. Only owners recorded on both dates qualify; unchanged balances and unknown previous balances are excluded. Owners outside the latest top 100 are not shown.</p>}
      {rows.length === 0 && <p role="status" className="mt-5 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#101318] p-5 text-sm text-[#A6ADBC]">{!ready ? "This ranking will appear when both daily snapshots are available. Choose another comparison interval." : `No recorded ${order === "balance" ? "nonzero changes" : order === "increase" ? "increases" : "reductions"} among these owners for the selected period.`}</p>}
      {display === "bubbles" && rows.length > 0 && <PythHolderBubbles entries={rows} days={days} ready={period?.status === "ready"} selectedOwner={selectedOwner} onSelectOwner={setSelectedOwner} />}
      {display === "list" && <ol aria-label={`${rows.length} PYTH holders ranked by ${orderLabel} in the ${excludePooled ? "custody-filtered" : "all holders"} view`} className={compact ? "mt-2 divide-y divide-[rgba(232,236,244,0.06)]" : "mt-5 space-y-5"}>
        {rows.map((row, index) => {
          const entity = HOLDER_ENTITY_BY_OWNER.get(row.owner);
          const change = row.changes.find(change => change.days === days);
          const delta = change?.amountDelta;
          const rankDelta = excludePooled ? change?.filteredRankDelta : change?.rankDelta;
          const newEntry = period?.status === "ready" && delta == null;
          const color = delta == null || BigInt(delta) === 0n ? "text-[#A6ADBC]" : BigInt(delta) > 0n ? "text-[#4FD1C5]" : "text-[#FB7185]";
          const segments = holderBarWidths(row.amount, period?.status === "ready" ? delta : null, largest);
          return <li key={row.owner} className={`grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 ${compact ? "py-3" : ""}`}>
            <div className="font-data pt-0.5 text-xs tabular-nums text-[#6E7687]">
              <span>{order === "balance" ? row.viewRank : index + 1}</span>
              {order === "balance" && rankDelta != null && rankDelta !== 0 && <span className={`mt-1 block text-[10px] ${rankDelta > 0 ? "text-[#4FD1C5]" : "text-[#FB7185]"}`} title={`Rank ${rankDelta > 0 ? "improved" : "fell"} by ${Math.abs(rankDelta)}`}>{rankDelta > 0 ? "↑" : "↓"}{Math.abs(rankDelta)}</span>}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <a href={`https://solscan.io/account/${row.owner}`} target="_blank" rel="noopener noreferrer" title={row.owner} aria-label={`View owner ${row.owner} on Solscan`} className="font-data rounded text-sm font-medium text-[#8CE6DD] hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-[#E6B85C]">{row.owner.slice(0, 5)}…{row.owner.slice(-5)}</a>
                    {newEntry && <span className="rounded-full border border-[#E6B85C]/30 bg-[#E6B85C]/12 px-2 py-0.5 text-[10px] text-[#F5D58E]" title={`Not in top 100 on ${period.date}`}>New to top 100</span>}
                    {order !== "balance" && <span className="text-[10px] text-[#6E7687]">Holder #{row.viewRank}</span>}
                  </div>
                  {entity && <a href={entity.source} target="_blank" rel="noopener noreferrer" title={`Solscan attribution · ${entity.category}`} className="mt-1 block w-fit rounded text-[11px] text-[#F5D58E] hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-[#E6B85C]">{entity.label}</a>}
                </div>
                <div className="font-data ml-auto text-right tabular-nums">
                  <p className="text-sm text-[#F3F1EC]" title={`${tokens(row.amount)} PYTH`}><span aria-label={tokens(row.amount)}>{compactNumber.format(Number(row.amount) / 1_000_000)}</span> <span className="text-[10px] text-[#6E7687]">PYTH</span></p>
                  <p className={`mt-1 text-xs ${color}`} aria-label={`${days === 1 ? "24-hour" : `${days}-day`} balance change`}>
                    {delta != null ? <>{tokens(delta, true)} <span className="text-[10px]">PYTH</span><span className="ml-2 text-[11px]">({change?.percentageDelta && !change.percentageDelta.startsWith("-") && change.percentageDelta !== "0.00" ? "+" : ""}{change?.percentageDelta}%)</span></> : <span title={newEntry ? `Not in top 100 on ${period.date}; previous balance unknown` : period?.status === "collecting" ? "Collecting history" : "Snapshot unavailable"}>—</span>}
                  </p>
                </div>
              </div>
              <div aria-hidden="true" className={`mt-2 flex overflow-hidden rounded-full bg-[#232936] ${compact ? "h-1.5" : "h-2.5"}`}>
                <div className={`h-full shrink-0 bg-gradient-to-r from-[#6E7687]/75 to-[#94A3B8] ${segments.added > 0 || segments.removed > 0 ? "rounded-l-full" : "rounded-full"}`} style={{ width: `${segments.retained}%` }} />
                {segments.added > 0 && <div className="h-full shrink-0 rounded-r-full bg-[#4FD1C5]" style={{ width: `${segments.added}%` }} />}
                {segments.removed > 0 && <div className="h-full shrink-0 rounded-r-full border border-dashed border-[#FB7185] bg-[#FB7185]/12" style={{ width: `${segments.removed}%` }} />}
              </div>
            </div>
          </li>;
        })}
      </ol>}
      <details className="mt-6 border-t border-[rgba(232,236,244,0.08)] text-sm leading-relaxed text-[#A6ADBC]">
        <summary className="cursor-pointer py-4 font-medium text-[#F3F1EC] focus-visible:outline-[#E6B85C]">About this data</summary>
        <div className="grid gap-5 pb-2 sm:grid-cols-2">
          <div className="space-y-3">
            <p>Native PYTH balances are grouped by token account owner. We record the top 100 daily at 03:00 UTC and retain 35 days of snapshots. Tracking began {snapshot.firstDate}.</p>
            <p>Balance changes compare the same address across daily snapshots, rather than exact rolling intervals. “New to top 100” means absent from the earlier list; its previous balance is unknown. Ranks use the selected view.</p>
            <p>Both views show only owners with a known, nonzero net change over the selected interval, before applying the display limit. A tiny PYTH change can round to 0.00% and still qualifies. Unchanged owners and unknown previous balances are excluded.</p>
            <p>Select a bubble to see that wallet’s daily PYTH holdings over the comparison period. History ends at the last successful collection, including when collection is overdue. Missing collections and dates when the owner was outside the recorded top 100 remain gaps, rather than zero balances.</p>
            <p>Largest increases and reductions rank absolute net PYTH changes, not percentage changes, within the latest top 100. Only owners present on both comparison dates qualify. A wallet that falls out of the latest top 100 is not shown. Transfers and staking activity can change balances without a buy or sale.</p>
            <p>All bars use the largest current or previous balance in this view as their scale. Slate shows retained PYTH, teal shows added PYTH, and dashed rose shows removed PYTH. Without history, slate shows the current balance.</p>
          </div>
          <div className="space-y-3">
            <p>Labels are Solscan public attributions checked on 27 September 2026, not proof of beneficial ownership. An unidentified owner may still belong to an entity.</p>
            <p>The custody filter hides labeled exchange, broker, custodian and staking custody wallets, which can pool tokens for many people. Jump Crypto and Wintermute remain visible as trading firms.</p>
            <p>Filtering applies within the recorded top 100 and does not fetch replacement owners. Changing custody classifications starts a fresh comparison baseline.</p>
          </div>
        </div>
      </details>
    </> : <p role="status" className="mt-5 text-sm text-[#A6ADBC]">{snapshot === undefined ? "Loading holders…" : "Awaiting the first top-100 collection."}</p>}
    </div>
  </section>;
}
