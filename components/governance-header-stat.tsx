"use client";

import { useGovernanceTotalStaked } from "@/hooks/use-governance-total-staked";
import { Users } from "lucide-react";

const formatTotal = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

export function GovernanceHeaderStat() {
  const { total, isLoading, retry } = useGovernanceTotalStaked();
  const title = total === null
    ? "Total PYTH staked in governance across the network"
    : `${total.toLocaleString("en-US", { maximumFractionDigits: 6 })} PYTH staked in governance across the network`;

  return (
    <div
      className="flex items-center gap-2.5 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#151921] px-3 py-2 text-xs"
      title={title}
    >
      <Users className="h-3.5 w-3.5 shrink-0 text-[#4FD1C5]" aria-hidden="true" />
      <span className="text-[#A6ADBC]">Governance staked</span>
      <span className="font-data whitespace-nowrap text-[#F3F1EC] tabular-nums" role="status" aria-live="polite" aria-busy={isLoading}>
        {isLoading ? "Loading…" : total === null ? "Unavailable" : `${formatTotal.format(total)} PYTH`}
      </span>
      {!isLoading && total === null ? (
        <button
          type="button"
          onClick={retry}
          className="rounded text-[#4FD1C5] underline underline-offset-4 hover:text-[#8CE6DD] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4FD1C5]"
          aria-label="Retry governance total"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}
