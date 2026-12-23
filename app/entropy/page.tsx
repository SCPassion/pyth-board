import { JsonLd } from "@/components/json-ld";
import { PageMasthead } from "@/components/page-masthead";
import { EntropyDashboard } from "@/components/entropy/entropy-dashboard";
import { buildPageJsonLd } from "@/lib/seo";

export default function EntropyPage() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl space-y-8 overflow-x-clip">
      <JsonLd data={buildPageJsonLd("/entropy")} />
      <PageMasthead
        eyebrow="EVM / On-chain Randomness"
        title="Pyth Entropy"
        description="Live request volume, fulfillment and callback reliability, fees, Pyth DAO revenue, and top consumer dApps across Pyth Entropy EVM deployments."
        compact
        right={
          <span className="font-data text-[11px] uppercase tracking-[0.18em] text-[#A6ADBC]">
            EVM mainnets · Live-forward index
          </span>
        }
      />
      <EntropyDashboard />
    </div>
  );
}
