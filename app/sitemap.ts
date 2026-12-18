import type { MetadataRoute } from "next";
import { api } from "@/convex/_generated/api";
import { safeFetchConvexQuery } from "@/lib/convex-server";
import { SEO_PAGES, SITE_URL } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const staticEntries: MetadataRoute.Sitemap = Object.entries(SEO_PAGES)
    .filter(([, page]) => page.index)
    .map(([path, page]) => ({
      url: new URL(path, SITE_URL).href,
      lastModified: now,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    }));

  const digestResult = await safeFetchConvexQuery(api.news.listDigests, {
    limit: 24,
  });

  if (!digestResult.ok) {
    return staticEntries;
  }

  const newsEntries: MetadataRoute.Sitemap = digestResult.data
    .filter((digest) => digest.status === "completed")
    .map((digest) => ({
      url: new URL(`/news/${digest.weekKey}`, SITE_URL).href,
      lastModified: new Date(digest.generatedAtMs),
      changeFrequency: "monthly" as const,
      priority: 0.7,
    }));

  return [...staticEntries, ...newsEntries];
}
