import { JsonLd } from "@/components/json-ld";
import { EntropyDashboard } from "@/components/entropy/entropy-dashboard";
import { DEFAULT_ENTROPY_CHAINS } from "@/lib/entropy/chains";
import { buildPageJsonLd } from "@/lib/seo";

const DEFAULT_ACTIVE_CHAIN_NAMES = DEFAULT_ENTROPY_CHAINS.map((c) => c.name);

export default function EntropyPage() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl space-y-8 overflow-x-clip">
      <JsonLd data={buildPageJsonLd("/entropy")} />
      <EntropyDashboard defaultChainNames={DEFAULT_ACTIVE_CHAIN_NAMES} />
    </div>
  );
}
