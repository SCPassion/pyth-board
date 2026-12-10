import { PageMasthead } from "@/components/page-masthead";
import { TradingActivityDashboard } from "@/components/activity/trading-activity-dashboard";

export default function ActivityPage() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-8">
      <PageMasthead
        eyebrow="Solana / On-chain Flow"
        title="PYTH trading activity"
        description="Live $PYTH swap volume, net directional flow, top wallets, and venue breakdowns across active Solana liquidity pools."
        compact
        right={<span className="text-xs text-white/70">Finalized · Helius RPC</span>}
      />
      <TradingActivityDashboard />
    </div>
  );
}
