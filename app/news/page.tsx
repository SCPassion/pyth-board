import { api } from "@/convex/_generated/api";
import { JsonLd } from "@/components/json-ld";
import { NewsDashboard } from "@/components/news/news-dashboard";
import { safeFetchConvexQuery } from "@/lib/convex-server";
import type { NewsDigest } from "@/lib/news/types";
import { buildPageJsonLd } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default async function NewsPage() {
  const [latestResult, archiveResult] = await Promise.all([
    safeFetchConvexQuery(api.news.getLatestDigest, {}),
    safeFetchConvexQuery(api.news.listDigests, { limit: 24 }),
  ]);

  return (
    <>
      <JsonLd data={buildPageJsonLd("/news")} />
      <NewsDashboard
        initialLatestDigest={
          latestResult.ok
            ? (latestResult.data as unknown as NewsDigest | null)
            : undefined
        }
        initialArchiveDigests={
          archiveResult.ok
            ? (archiveResult.data as unknown as NewsDigest[])
            : undefined
        }
      />
    </>
  );
}
