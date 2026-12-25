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
  buildPageJsonLd,
  buildWebsiteJsonLd,
  createPageMetadata,
  OG_SLUGS,
  pathToOgSlug,
  SEO_PAGES,
  serializeJsonLd,
  SITE_ALTERNATE_NAMES,
  SITE_NAME,
  SITE_URL,
  type SeoPath,
} from "@/lib/seo";
import nextConfig from "@/next.config";
import { SUPPORT_SOLANA_ADDRESS, SUPPORT_SOLSCAN_URL } from "@/lib/support";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import Dashboard from "@/app/page";
import AboutPage from "@/app/about/page";
import TermsPage from "@/app/terms/page";
import PrivacyPage from "@/app/privacy/page";
import LicensesPage from "@/app/licenses/page";
import EntropyPage from "@/app/entropy/page";
import { RevenueDashboard, type PythProReport } from "@/components/revenue-dashboard";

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
  it("uses Sightline canonical domain, brand identity, and alternate names", () => {
    expect(SITE_URL).toBe("https://sightline.scptech.xyz");
    expect(SITE_NAME).toBe("Sightline");
    expect(SITE_ALTERNATE_NAMES).toEqual([
      "Sightline by SCPTech",
      "Pyth Board",
      "pyth.scptech.xyz",
      "sightline.scptech.xyz",
    ]);
  });

  it("keeps titles <= 65 chars, descriptions 50-165 chars, and configures canonical, OG, Twitter, and googleBot", () => {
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
      expect(meta.twitter).toEqual(
        expect.objectContaining({
          card: "summary_large_image",
          site: "@scp_web3",
          creator: "@scp_web3",
        })
      );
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

  it("redirects legacy pyth.scptech.xyz traffic permanently to sightline.scptech.xyz", async () => {
    expect(typeof nextConfig.redirects).toBe("function");
    const redirects = await nextConfig.redirects!();
    expect(redirects).toContainEqual({
      source: "/:path*",
      has: [{ type: "host", value: "pyth.scptech.xyz" }],
      destination: "https://sightline.scptech.xyz/:path*",
      permanent: true,
    });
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
    expect(Object.keys(SEO_PAGES)).toContain("/entropy");
    expect(OG_SLUGS).toContain("entropy");
    expect(entries.map((entry) => entry.url)).toContain(
      `${SITE_URL}/entropy`
    );
    expect(Object.keys(SEO_PAGES)).not.toContain("/pythenians");
    expect(OG_SLUGS).not.toContain("pythenians");
    expect(entries.map((entry) => entry.url)).not.toContain(
      `${SITE_URL}/pythenians`
    );
    expect(Object.keys(SEO_PAGES)).not.toContain("/news");
    expect(OG_SLUGS).not.toContain("news");
    expect(entries.map((entry) => entry.url)).not.toContain(
      `${SITE_URL}/news`
    );
    for (const entry of entries) {
      expect(entry.changeFrequency).toBeDefined();
      expect(entry.priority).toBeDefined();
    }
    expect(convexFetchQuery).not.toHaveBeenCalled();
  });
});

describe("JSON-LD structured data", () => {
  it("builds valid WebSite/Organization and WebPage/BreadcrumbList graphs and escapes <", () => {
    const website = buildWebsiteJsonLd();
    expect(website["@context"]).toBe("https://schema.org");
    expect(Array.isArray(website["@graph"])).toBe(true);
    expect((website["@graph"] as Array<{ "@type": string }>).map((n) => n["@type"])).toEqual([
      "WebSite",
      "Organization",
    ]);
    const organization = (
      website["@graph"] as Array<{ "@type": string; logo?: string; name?: string }>
    ).find((n) => n["@type"] === "Organization");
    expect(organization?.name).toBe("Sightline");
    expect(organization?.logo).toBe(`${SITE_URL}/sightline-512.png`);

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

    const entropyPage = buildPageJsonLd("/entropy");
    const entropyGraph = entropyPage["@graph"] as Array<Record<string, unknown>>;
    expect(entropyGraph.map((n) => n["@type"])).toEqual([
      "WebPage",
      "Dataset",
      "BreadcrumbList",
    ]);
    const entropyWebPage = entropyGraph.find((n) => n["@type"] === "WebPage");
    expect(entropyWebPage?.mainEntity).toEqual({
      "@id": `${SITE_URL}/entropy#dataset`,
    });
    const entropyDataset = entropyGraph.find((n) => n["@type"] === "Dataset");
    expect(entropyDataset).toEqual(
      expect.objectContaining({
        "@id": `${SITE_URL}/entropy#dataset`,
        isAccessibleForFree: true,
        license: `${SITE_URL}/licenses`,
        creator: { "@id": `${SITE_URL}/#organization` },
      })
    );
    expect(Array.isArray(entropyDataset?.variableMeasured)).toBe(true);
    expect((entropyDataset?.variableMeasured as string[]).length).toBeGreaterThanOrEqual(5);
    const entropyBreadcrumbs = entropyGraph.find((n) => n["@type"] === "BreadcrumbList");
    expect(entropyBreadcrumbs?.itemListElement).toHaveLength(2);

    const serialized = serializeJsonLd({
      text: "Summary <script>alert(1)</script>",
    });
    expect(serialized).not.toContain("</script>");
    expect(serialized).toContain("\\u003c");
  });
});

describe("SSR crawlable HTML rendering", () => {
  it("renders h1 and internal links on / without waiting for useEffect", () => {
    const html = renderToStaticMarkup(createElement(Dashboard));
    expect(html).toContain("<h1");
    expect(html).toContain("Sightline");
    expect(html).toContain("Pyth Network");
    expect(html).toContain('href="/about"');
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

  it("renders h1, JSON-LD, and required disclosures on /terms, /privacy, and /licenses during SSR", () => {
    const termsHtml = renderToStaticMarkup(createElement(TermsPage));
    expect(termsHtml).toContain("<h1");
    expect(termsHtml).toContain("Terms of Use.");
    expect(termsHtml).toContain("CoinGecko");
    expect(termsHtml).toContain("GeckoTerminal");
    expect(termsHtml).toContain("DexScreener");
    expect(termsHtml).toContain("DeFiLlama");
    expect(termsHtml).toContain("Helius");
    expect(termsHtml).toContain("Jupiter");
    expect(termsHtml).toContain("dRPC");
    expect(termsHtml).toContain("Pyth Entropy");
    expect(termsHtml).toContain("Pyth Network");
    expect(termsHtml).toContain('type="application/ld+json"');

    const privacyHtml = renderToStaticMarkup(createElement(PrivacyPage));
    expect(privacyHtml).toContain("<h1");
    expect(privacyHtml).toContain("Privacy Policy.");
    expect(privacyHtml).toContain("localStorage");
    expect(privacyHtml).toContain("Convex");
    expect(privacyHtml).toContain("Vercel Web Analytics");
    expect(privacyHtml).toContain('type="application/ld+json"');

    const licensesHtml = renderToStaticMarkup(createElement(LicensesPage));
    expect(licensesHtml).toContain("<h1");
    expect(licensesHtml).toContain("Third-Party Licenses");
    expect(licensesHtml).toContain("Archivo");
    expect(licensesHtml).toContain("Fraunces");
    expect(licensesHtml).toContain("IBM Plex Mono");
    expect(licensesHtml).toContain("Plex");
    expect(licensesHtml).toContain("caniuse-lite");
    expect(licensesHtml).toContain("CC-BY-4.0");
    expect(licensesHtml).toContain("dRPC");
    expect(licensesHtml).toContain("Pyth Entropy");
    expect(licensesHtml).toContain('type="application/ld+json"');
  });

  it("renders crawlable h1, Dataset JSON-LD, active chain names, methodology, and internal links on /entropy during SSR", () => {
    const entropyHtml = renderToStaticMarkup(createElement(EntropyPage));
    expect(entropyHtml).toContain("<h1");
    expect(entropyHtml).toContain("Pyth Entropy");
    expect(entropyHtml).toContain("How these metrics are counted");
    expect(entropyHtml).toContain("Active EVM mainnets tracked:");
    expect(entropyHtml).toContain("ApeChain");
    expect(entropyHtml).toContain("Base");
    expect(entropyHtml).toContain("Monad");
    expect(entropyHtml).toContain("HyperEVM");
    expect(entropyHtml).toContain('href="/revenue"');
    expect(entropyHtml).toContain('href="/reserve"');
    expect(entropyHtml).toContain('type="application/ld+json"');
    expect(entropyHtml).toContain('"@type":"Dataset"');
  });
});
