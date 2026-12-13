import type { ReactNode } from "react";
import { History, X } from "lucide-react";

const countFmt = new Intl.NumberFormat("en-US");

/**
 * Toggles a trader address filter: selecting an already-active trader clears
 * the filter, while selecting a new trader activates it (whitespace-trimmed).
 */
export function toggleTraderSelection(
  currentTrader: string,
  targetTrader: string,
): string {
  const current = currentTrader.trim();
  const target = targetTrader.trim();
  if (!target) return "";
  return current === target ? "" : target;
}

export interface TraderFilterToggleButtonProps {
  trader: string;
  isActive: boolean;
  onToggle: (trader: string) => void;
}

/**
 * Compact per-row filter toggle icon (Birdeye-style) next to a trader address.
 * Stops click propagation so row-level inspection dialogs are not triggered.
 */
export function TraderFilterToggleButton({
  trader,
  isActive,
  onToggle,
}: TraderFilterToggleButtonProps) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(trader);
      }}
      aria-pressed={isActive}
      aria-label={
        isActive
          ? `Clear trader filter for ${trader}`
          : `Filter transactions by ${trader}`
      }
      title={
        isActive
          ? `Clear trader filter (${trader})`
          : `View all transactions for ${trader}`
      }
      className={`inline-flex h-5 w-5 items-center justify-center rounded border transition-colors ${
        isActive
          ? "border-cyan-300/45 bg-cyan-300/15 text-cyan-200 hover:bg-cyan-300/25"
          : "border-transparent text-white/45 hover:border-white/15 hover:bg-white/[0.06] hover:text-cyan-200"
      }`}
    >
      {isActive ? (
        <X className="h-3 w-3" aria-hidden />
      ) : (
        <History className="h-3 w-3" aria-hidden />
      )}
    </button>
  );
}

export interface TraderFilterBannerProps {
  trader: string;
  displayAddress: string;
  badge?: ReactNode;
  loadedCount: number;
  isLoadingFirstPage: boolean;
  hasMore: boolean;
  hasOtherFilters: boolean;
  onClearTrader: () => void;
  onClearOtherFilters: () => void;
  onViewAllTransactions: () => void;
}

/**
 * Active trader filter bar rendered above the trade tape (Birdeye-style),
 * showing the active wallet chip, loaded count, and one-click reset actions.
 */
export function TraderFilterBanner({
  trader,
  displayAddress,
  badge,
  loadedCount,
  isLoadingFirstPage,
  hasMore,
  hasOtherFilters,
  onClearTrader,
  onClearOtherFilters,
  onViewAllTransactions,
}: TraderFilterBannerProps) {
  const countLabel = isLoadingFirstPage
    ? "Loading trader transactions…"
    : `Showing ${countFmt.format(loadedCount)}${hasMore ? "+" : ""} ${
        loadedCount === 1 && !hasMore ? "transaction" : "transactions"
      }`;

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-cyan-300/25 bg-cyan-300/[0.06] px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#241b35] px-2.5 py-1 font-data text-xs text-white">
          <span className="text-white/55">Trader:</span>
          <span title={trader} className="text-cyan-200">
            {displayAddress}
          </span>
          {badge}
          <button
            type="button"
            onClick={onClearTrader}
            aria-label="Clear trader filter"
            title="Clear trader filter"
            className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X className="h-3 w-3" aria-hidden />
          </button>
        </span>

        <span className="font-data text-[11px] text-white/60">
          {countLabel}
        </span>

        {hasOtherFilters && (
          <button
            type="button"
            onClick={onClearOtherFilters}
            className="font-data text-[11px] text-cyan-200 underline underline-offset-4 hover:text-cyan-100"
          >
            Show all for this trader
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onViewAllTransactions}
        className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 font-data text-[11px] font-medium text-white/85 transition-colors hover:border-cyan-300/40 hover:bg-white/10 hover:text-white"
      >
        View all transactions
      </button>
    </div>
  );
}
