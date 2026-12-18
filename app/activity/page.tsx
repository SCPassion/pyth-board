import { Badge } from "@/components/ui/badge";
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
        title={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-2">
            <span>PYTH trading activity</span>
            <Badge
              variant="outline"
              title="Live Solana DEX trading activity tracking is currently in beta — pool discovery, classification, and metrics continue to be refined."
              className="font-data not-italic rounded-lg border-cyan-300/35 bg-cyan-300/12 px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-[0.16em] text-cyan-200 align-middle"
            >
              Beta
            </Badge>
          </span>
        }
        description="Live $PYTH swap volume, net directional flow, top wallets, and venue breakdowns across active Solana liquidity pools."
        compact
        right={
          <span className="font-data text-[11px] uppercase tracking-[0.18em] text-white/55">
            Solana DEX · Real-time
          </span>
        }
      />
      <TradingActivityDashboard />
    </div>
  );
}
