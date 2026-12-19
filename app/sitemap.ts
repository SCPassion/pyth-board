import type { MetadataRoute } from "next";
import { SEO_PAGES, SITE_URL } from "@/lib/seo";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  return Object.entries(SEO_PAGES)
    .filter(([, page]) => page.index)
    .map(([path, page]) => ({
      url: new URL(path, SITE_URL).href,
      lastModified: now,
      changeFrequency: page.changeFrequency,
      priority: page.priority,
    }));
}
