import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { convexFetchQuery, convexReactUseQuery } = vi.hoisted(() => ({
  convexFetchQuery: vi.fn(),
  convexReactUseQuery: vi.fn(),
}));

vi.mock("convex/nextjs", () => ({
  fetchQuery: convexFetchQuery,
}));

vi.mock("convex/react", () => ({
  useQuery: convexReactUseQuery,
}));

vi.mock("@/store/store", () => ({
  useWalletInfosStore: () => ({ wallets: [] }),
}));

vi.mock("@/hooks/use-pyth-price", () => ({
  usePythPrice: () => 0.25,
}));

vi.mock("@/hooks/use-pyth-price-history", () => ({
  usePythPriceHistory: () => ({ history: [], isRateLimited: false }),
}));

vi.mock("@/components/portfolio-summary", () => ({
  PortfolioSummary: () => null,
}));

vi.mock("@/components/metric-cards", () => ({
  MetricCards: () => null,
}));

vi.mock("@/components/dashboard-protocol-charts", () => ({
  DashboardProtocolCharts: () =>
    createElement("a", { href: "/reserve" }, "Explore the reserve"),
}));

import {
  buildNewsArticleJsonLd,
  buildPageJsonLd,
  buildWebsiteJsonLd,
  createNewsDigestMetadata,
  createPageMetadata,
  OG_SLUGS,
  pathToOgSlug,
  SEO_PAGES,
  serializeJsonLd,
  SITE_URL,
  type SeoPath,
} from "@/lib/seo";
import { SUPPORT_SOLANA_ADDRESS, SUPPORT_SOLSCAN_URL } from "@/lib/support";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import Dashboard from "@/app/page";
import AboutPage from "@/app/about/page";
import { RevenueDashboard, type PythProReport } from "@/components/revenue-dashboard";
import { NewsDashboard } from "@/components/news/news-dashboard";
import type { NewsDigest } from "@/lib/news/types";

const originalVercelEnv = process.env.VERCEL_ENV;
const originalConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;

beforeEach(() => {
  convexFetchQuery.mockReset();
  convexReactUseQuery.mockReset();
  convexReactUseQuery.mockReturnValue(undefined);
  delete process.env.VERCEL_ENV;
  delete process.env.NEXT_PUBLIC_CONVEX_URL;
});

afterEach(() => {
  if (originalVercelEnv === undefined) {
    delete process.env.VERCEL_ENV;
  } else {
    process.env.VERCEL_ENV = originalVercelEnv;
  }

  if (originalConvexUrl === undefined) {
    delete process.env.NEXT_PUBLIC_CONVEX_URL;
  } else {
    process.env.NEXT_PUBLIC_CONVEX_URL = originalConvexUrl;
  }
});

describe("SEO metadata configuration", () => {
  it("keeps titles <= 65 chars, descriptions 50-165 chars, and configures canonical, OG, and googleBot", () => {
    for (const [path, page] of Object.entries(SEO_PAGES) as Array<
      [SeoPath, (typeof SEO_PAGES)[SeoPath]]
    >) {
      expect(page.title.length, `${path} title length`).toBeLessThanOrEqual(65);
      expect(page.description.length, `${path} description min`).toBeGreaterThanOrEqual(50);
      expect(page.description.length, `${path} description max`).toBeLessThanOrEqual(165);

      const meta = createPageMetadata(path);
      const expectedUrl = new URL(path, SITE_URL).href;
      const expectedOgImage = `${SITE_URL}/og/${pathToOgSlug(path)}`;

      expect(meta.alternates?.canonical).toBe(expectedUrl);
      expect(meta.openGraph?.url).toBe(expectedUrl);
      expect(meta.openGraph?.images).toEqual([
        expect.objectContaining({ url: expectedOgImage, width: 1200, height: 630 }),
      ]);
      expect(meta.robots).toEqual({
        index: true,
        follow: true,
        googleBot: {
          index: true,
          follow: true,
          "max-video-preview": -1,
          "max-image-preview": "large",
          "max-snippet": -1,
        },
      });
    }
  });

  it("sets noindex and disallows crawling in Vercel preview environments", () => {
    process.env.VERCEL_ENV = "preview";

    const meta = createPageMetadata("/");
    expect(meta.robots).toEqual(
      expect.objectContaining({
        index: false,
        follow: true,
        googleBot: expect.objectContaining({ index: false, follow: true }),
      })
    );

    expect(robots()).toEqual({
      rules: { userAgent: "*", disallow: "/" },
    });
  });

  it("builds article metadata for weekly news digests", () => {
    const meta = createNewsDigestMetadata({
      weekKey: "2026-12-14",
      title: "Weekly Pyth Digest — Governance & Price Feeds",
      summary:
        "Pyth governance discussed OP-PIP-136 strategic reserve updates and expanded cross-chain price feed coverage across Solana and EVM networks.",
      generatedAtMs: Date.UTC(2026, 11, 14, 12, 0, 0),
    });

    expect(meta.alternates?.canonical).toBe(`${SITE_URL}/news/2026-12-14`);
    expect(String(meta.title).length).toBeLessThanOrEqual(65);
    expect(meta.openGraph).toEqual(
      expect.objectContaining({
        type: "article",
        url: `${SITE_URL}/news/2026-12-14`,
      })
    );
  });
});

describe("robots.txt and sitemap.xml", () => {
  it("allows crawling, disallows /api/, and declares sitemap & host in production", () => {
    expect(robots()).toEqual({
      rules: {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/"],
      },
      sitemap: `${SITE_URL}/sitemap.xml`,
      host: SITE_URL,
    });
  });

  it("falls back cleanly to static SEO_PAGES when NEXT_PUBLIC_CONVEX_URL is unset", async () => {
    const entries = await sitemap();
    const expectedUrls = Object.entries(SEO_PAGES)
      .filter(([, page]) => page.index)
      .map(([path]) => new URL(path, SITE_URL).href);

    expect(entries.map((entry) => entry.url)).toEqual(expectedUrls);
    expect(Object.keys(SEO_PAGES)).not.toContain("/pythenians");
    expect(OG_SLUGS).not.toContain("pythenians");
    expect(entries.map((entry) => entry.url)).not.toContain(
      `${SITE_URL}/pythenians`
    );
    for (const entry of entries) {
      expect(entry.changeFrequency).toBeDefined();
      expect(entry.priority).toBeDefined();
    }
    expect(convexFetchQuery).not.toHaveBeenCalled();
  });

  it("appends completed /news/[weekKey] entries when Convex returns digests", async () => {
    process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.convex.cloud";
    convexFetchQuery.mockResolvedValue([
      {
        weekKey: "2026-12-14",
        status: "completed",
        generatedAtMs: Date.UTC(2026, 11, 14, 12, 0, 0),
      },
      {
        weekKey: "2026-12-07",
        status: "failed",
        generatedAtMs: Date.UTC(2026, 11, 7, 12, 0, 0),
      },
    ]);

    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain(`${SITE_URL}/news/2026-12-14`);
    expect(urls).not.toContain(`${SITE_URL}/news/2026-12-07`);
  });
});

describe("JSON-LD structured data", () => {
  it("builds valid WebSite/Organization, WebPage/BreadcrumbList, and NewsArticle graphs and escapes <", () => {
    const website = buildWebsiteJsonLd();
    expect(website["@context"]).toBe("https://schema.org");
    expect(Array.isArray(website["@graph"])).toBe(true);
    expect((website["@graph"] as Array<{ "@type": string }>).map((n) => n["@type"])).toEqual([
      "WebSite",
      "Organization",
    ]);

    const homePage = buildPageJsonLd("/");
    const homeBreadcrumbs = (
      homePage["@graph"] as Array<{ "@type": string; itemListElement?: unknown[] }>
    ).find((n) => n["@type"] === "BreadcrumbList");
    expect(homeBreadcrumbs?.itemListElement).toHaveLength(1);

    const reservePage = buildPageJsonLd("/reserve");
    const reserveBreadcrumbs = (
      reservePage["@graph"] as Array<{ "@type": string; itemListElement?: unknown[] }>
    ).find((n) => n["@type"] === "BreadcrumbList");
    expect(reserveBreadcrumbs?.itemListElement).toHaveLength(2);

    const article = buildNewsArticleJsonLd({
      weekKey: "2026-12-14",
      title: "Weekly Pyth Digest",
      summary: "Summary <script>alert(1)</script>",
      generatedAtMs: Date.UTC(2026, 11, 14, 12, 0, 0),
    });
    expect(
      (article["@graph"] as Array<{ "@type": string }>).map((n) => n["@type"])
    ).toEqual(["NewsArticle", "BreadcrumbList"]);

    const serialized = serializeJsonLd(article);
    expect(serialized).not.toContain("</script>");
    expect(serialized).toContain("\\u003c");
  });
});

describe("SSR crawlable HTML rendering", () => {
  it("renders h1 and internal links on / without waiting for useEffect", () => {
    const html = renderToStaticMarkup(createElement(Dashboard));
    expect(html).toContain("<h1");
    expect(html).toContain("Pyth Network");
    expect(html).toContain('href="/wallets"');
    expect(html).toContain('href="/reserve"');
  });

  it("renders h1, #support section, Solana tip address, and JSON-LD on /about during SSR", () => {
    const html = renderToStaticMarkup(createElement(AboutPage));
    expect(html).toContain("<h1");
    expect(html).toContain('id="support"');
    expect(html).toContain(SUPPORT_SOLANA_ADDRESS);
    expect(html).toContain(SUPPORT_SOLSCAN_URL);
    expect(html).toContain("Solana network only");
    expect(html).toContain('type="application/ld+json"');
  });

  it("renders RevenueDashboard h1 during loading and full data when initialReports are passed", () => {
    const loadingHtml = renderToStaticMarkup(createElement(RevenueDashboard));
    expect(loadingHtml).toContain("<h1");
    expect(loadingHtml).toContain("Revenue Streams");
    expect(loadingHtml).toContain("About Revenue Reports");

    const sampleReport: PythProReport = {
      _id: "rep_1",
      _creationTime: 1_700_000_000_000,
      syncedAtMs: 1_700_000_000_000,
      topicId: 101,
      title: "Pyth Pro: Nov 2026 Revenue Report",
      slug: "pyth-pro-nov-2026",
      url: "https://forum.pyth.network/t/pyth-pro-nov-2026/101",
      authorUsername: "douro",
      createdAtMs: Date.UTC(2026, 10, 5),
      lastPostedAtMs: Date.UTC(2026, 10, 5),
      highestPostNumber: 1,
      reportPeriodLabel: "Nov 2026",
      distribution: {
        tokenSymbol: "USDC",
        usdValue: 120000,
      },
      monthlyRevenueRows: [
        {
          product: "Pyth Pro",
          grossRevenueUsd: 200000,
          daoShareUsd: 120000,
          douroLabsUsd: 80000,
          isTotal: false,
        },
      ],
      cumulativeRevenueRows: [],
      legacySummaryRows: [],
      monthlyGrossRevenueUsd: 200000,
      monthlyDaoShareUsd: 120000,
      monthlyDouroLabsUsd: 80000,
    };

    const hydratedHtml = renderToStaticMarkup(
      createElement(RevenueDashboard, { initialReports: [sampleReport] })
    );
    expect(hydratedHtml).toContain("Pyth Pro: Nov 2026 Revenue Report");
    expect(hydratedHtml).toContain("Revenue Breakdown");
  });

  it("renders NewsDashboard h1 during loading and renders crawlable archive links when initial digests are passed", () => {
    const loadingHtml = renderToStaticMarkup(createElement(NewsDashboard));
    expect(loadingHtml).toContain("<h1");
    expect(loadingHtml).toContain("Weekly Pyth Digest");

    const digest: NewsDigest = {
      weekKey: "2026-12-14",
      rangeStartMs: Date.UTC(2026, 11, 7),
      rangeEndMs: Date.UTC(2026, 11, 14),
      status: "completed",
      title: "Weekly Pyth Digest — Governance Update",
      summary: "Governance forum discussed reserve execution and price feed expansion.",
      sections: [
        {
          title: "Proposals",
          summary: "Reserve updates reviewed by council.",
          sources: [{ label: "Forum thread", url: "https://forum.pyth.network/t/example/1" }],
        },
      ],
      sourceCounts: { forumPosts: 12, forumTopics: 3 },
      model: "gpt-4.1-mini",
      promptVersion: "v1",
      generatedAtMs: Date.UTC(2026, 11, 14, 12, 0, 0),
    };

    const hydratedHtml = renderToStaticMarkup(
      createElement(NewsDashboard, {
        initialLatestDigest: digest,
        initialArchiveDigests: [digest],
      })
    );
    expect(hydratedHtml).toContain("Weekly Pyth Digest — Governance Update");
    expect(hydratedHtml).toContain('href="/news/2026-12-14"');
    expect(hydratedHtml).toContain("UTC");
  });
});
