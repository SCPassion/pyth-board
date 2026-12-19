"use client";

import { useEffect, useMemo, useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { IsolatedSnapshotDot } from "@/components/isolated-snapshot-dot";
import { isolatedSnapshotTimes } from "@/lib/growth/chartHistory";
import { GrowthSegmentedControl } from "@/components/growth-controls";

const DAY = 86_400_000;
const number = new Intl.NumberFormat("en-US");
export function GovernanceStakersPanel() {
  const [period, setPeriod] = useState<"30D" | "90D" | "ALL">("30D");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()),60_000); return () => clearInterval(timer); },[]);
  const since = period === "ALL" ? "0000-01-01" : new Date(now - (period === "30D" ? 29 : 89) * DAY).toISOString().slice(0,10);
  const latest = useQuery(api.pythGovernanceStakers.latest, {});
  const { results, status, loadMore } = usePaginatedQuery(api.pythGovernanceStakers.history, {since}, {initialNumItems:366});
  useEffect(() => { if (status === "CanLoadMore") loadMore(366); },[status,loadMore]);
  const ready = status === "Exhausted";
  const first = results[0];
  const last = results.at(-1);
  const isolatedTimes = useMemo(() => isolatedSnapshotTimes(results), [results]);
  const change = ready && results.length >= 2 && last && first ? last.stakers-first.stakers : null;
  // Only real observations: the line runs straight across missed days.
  const chart = results.map(row => ({time:Date.parse(`${row.date}T00:00:00Z`),stakers:row.stakers}));
  const stale = latest && now-latest.collectedAt > 36*60*60*1000;
  return <section className="min-w-0 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921] p-5 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-6" aria-labelledby="governance-staker-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="governance-staker-title" className="text-sm font-medium text-[#E6B85C]">Governance Stakers</h3>
          <p className="mt-1 text-xs text-[#6E7687]">Voting-eligible owners · Daily at 15:00 UTC</p>
          <p className="mt-3 text-4xl font-medium tracking-tight tabular-nums text-[#F3F1EC] sm:text-5xl">{latest ? number.format(latest.stakers) : "—"}</p>
          <p className="mt-2 text-xs text-[#A6ADBC]">{latest === undefined ? "Loading collection status…" : latest ? `Last collected ${new Date(latest.collectedAt).toLocaleString("en-GB",{timeZone:"UTC"})} UTC` : "Awaiting the first daily collection"}</p>
          {stale && <p role="status" className="mt-2 text-sm text-[#E6B85C]">Collection is overdue. Showing the last successful snapshot.</p>}
        </div>
        <GrowthSegmentedControl label="Governance staker history period" value={period} onChange={setPeriod} options={(["30D","90D","ALL"] as const).map(value=>({value,label:value}))} />
      </div>
      <p className="mt-4 text-xs leading-relaxed text-[#A6ADBC]">{change !== null && first ? <><span className={change>=0 ? "tabular-nums text-[#E6B85C]" : "tabular-nums text-[#FB7185]"}>{change>0?"+":""}{number.format(change)} stakers ({change>0?"+":""}{(100*change/first.stakers).toFixed(2)}%)</span> · across available {period === "ALL" ? "history" : period+" history"}</> : ready ? "Period change will appear after two daily collections." : "Loading history…"}</p>
      {ready && chart.length === 0 ? <div className="mt-4 flex h-60 items-center justify-center text-center text-sm text-[#6E7687]">{latest ? "No snapshots in this period." : "Your history starts with the first successful collection. No earlier data is backfilled."}</div> :
        <ChartContainer config={{stakers:{label:"Governance Stakers",color:"#E6B85C"}}} className="mt-4 h-60 w-full aspect-auto">
          <LineChart accessibilityLayer data={chart} margin={{left:0,right:8,top:12,bottom:8}}>
            <CartesianGrid vertical={false} stroke="rgba(232,236,244,0.08)" />
            <XAxis tick={{fill:"#A6ADBC",fontSize:11,style:{fill:"#A6ADBC"}}} dataKey="time" type="number" domain={["dataMin","dataMax"]} scale="time" tickFormatter={t=>new Date(t).toLocaleDateString("en-GB",{timeZone:"UTC",day:"numeric",month:"short"})} tickLine={false} axisLine={false} minTickGap={35} />
            <YAxis tick={{fill:"#A6ADBC",fontSize:11,style:{fill:"#A6ADBC"}}} domain={["auto","auto"]} allowDecimals={false} tickFormatter={n=>number.format(n)} tickLine={false} axisLine={false} width={66} />
            <ChartTooltip content={({active,payload,label})=>active && payload?.[0]?.value != null ? <div className="rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] p-3 text-sm text-[#F3F1EC] shadow-xl"><p className="text-xs text-[#A6ADBC]">{new Date(Number(label)).toLocaleDateString("en-GB",{timeZone:"UTC",year:"numeric",month:"short",day:"numeric"})} UTC</p><p className="font-data mt-1 tabular-nums text-[#E6B85C]">{number.format(Number(payload[0].value))} stakers</p></div> : null} />
            <Line type="linear" dataKey="stakers" stroke="#E6B85C" strokeWidth={2.2} dot={isolatedTimes.size ? <IsolatedSnapshotDot times={isolatedTimes} /> : false} activeDot={{r:5,fill:"#E6B85C",stroke:"#151921",strokeWidth:2}} isAnimationActive={false} />
          </LineChart>
        </ChartContainer>}
    </section>;
}
