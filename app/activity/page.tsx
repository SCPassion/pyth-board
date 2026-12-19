import { JsonLd } from "@/components/json-ld";
import { PageMasthead } from "@/components/page-masthead";
import { TradingActivityDashboard } from "@/components/activity/trading-activity-dashboard";
import { buildPageJsonLd } from "@/lib/seo";

export default function ActivityPage() {
  return (
    <div className="mx-auto w-full max-w-7xl space-y-8">
      <JsonLd data={buildPageJsonLd("/activity")} />
      <PageMasthead
        eyebrow="Solana / On-chain Flow"
        title="PYTH trading activity"
        description="Live $PYTH swap volume, net directional flow, top wallets, and venue breakdowns across active Solana liquidity pools."
        compact
        right={
          <span className="font-data text-[11px] uppercase tracking-[0.18em] text-[#A6ADBC]">
            Solana DEX · Real-time
          </span>
        }
      />
      <TradingActivityDashboard />
    </div>
  );
}
