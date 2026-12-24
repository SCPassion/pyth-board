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
        title={
          <span className="inline-flex flex-wrap items-center gap-3">
            <span>Pyth Entropy</span>
            <span className="font-data not-italic inline-flex items-center rounded-md border border-[#E6B85C]/40 bg-[#E6B85C]/14 px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.16em] text-[#F5D58E]">
              Beta
            </span>
          </span>
        }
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
