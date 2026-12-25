import { JsonLd } from "@/components/json-ld";
import { EntropyDashboard } from "@/components/entropy/entropy-dashboard";
import { buildPageJsonLd } from "@/lib/seo";

export default function EntropyPage() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-7xl space-y-8 overflow-x-clip">
      <JsonLd data={buildPageJsonLd("/entropy")} />
      <EntropyDashboard />
    </div>
  );
}
