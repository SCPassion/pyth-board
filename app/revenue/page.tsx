import { api } from "@/convex/_generated/api";
import { JsonLd } from "@/components/json-ld";
import {
  RevenueDashboard,
  type PythProReport,
} from "@/components/revenue-dashboard";
import { safeFetchConvexQuery } from "@/lib/convex-server";
import { buildPageJsonLd } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default async function RevenuePage() {
  const result = await safeFetchConvexQuery(api.pythPro.listReports, {
    limit: 24,
  });

  return (
    <>
      <JsonLd data={buildPageJsonLd("/revenue")} />
      <RevenueDashboard
        initialReports={
          result.ok ? (result.data as unknown as PythProReport[]) : undefined
        }
      />
    </>
  );
}
