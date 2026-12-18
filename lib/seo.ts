import type { Metadata } from "next";
import type { NewsDigest } from "@/lib/news/types";

export const SITE_URL = "https://pyth.scptech.xyz";
export const SITE_NAME = "Pyth Board";
export const SITE_ALTERNATE_NAMES = ["Pyth Dashboard", "pyth.scptech.xyz"] as const;
export const SOCIAL_LINKS = [
  "https://github.com/SCPassion/pyth-board",
  "https://x.com/scp_web3",
  "https://www.scptech.xyz/",
] as const;

export const SEO_PAGES = {
  "/": {
    title: "Pyth Board — PYTH Staking & Network Dashboard",
    description:
      "Independent Pyth Network dashboard for PYTH governance staking, DAO reserves, buybacks, protocol revenue, holder growth, and weekly news.",
    index: true,
    breadcrumbLabel: "Home",
    changeFrequency: "daily" as const,
    priority: 1.0,
    keywords: [
      "Pyth Board",
      "Pyth Network",
      "PYTH staking",
      "PYTH governance",
      "Pyth dashboard",
      "PYTH DAO reserve",
    ],
  },
  "/wallets": {
    title: "PYTH Governance Staking Wallet Tracker | Pyth Board",
    description:
      "Track PYTH governance stake across Solana wallets, including active balances, warmup, and unstaking. No wallet connection or signing required.",
    index: true,
    breadcrumbLabel: "Wallets",
    changeFrequency: "monthly" as const,
    priority: 0.8,
    keywords: [
      "PYTH wallet tracker",
      "PYTH governance stake",
      "Solana PYTH staking",
      "PYTH warmup unstaking",
    ],
  },
  "/pythenians": {
    title: "Pythenians NFT Roles & Partners | Pyth Board",
    description:
      "Explore the Pythenians NFT role and partner directory in Pyth Board, an independent Pyth Network community dashboard.",
    index: true,
    breadcrumbLabel: "Pythenians",
    changeFrequency: "monthly" as const,
    priority: 0.8,
    keywords: [
      "Pythenians NFT",
      "Pyth Network partners",
      "Pythenians Discord roles",
      "Pyth community NFT",
    ],
  },
  "/reserve": {
    title: "Pyth Strategic Reserve & PYTH Buybacks | Pyth Board",
    description:
      "Explore Pyth DAO treasury and Pythian Council balances, tracked asset valuations, PYTH buybacks, and reserve history with links to public sources.",
    index: true,
    breadcrumbLabel: "DAO Reserve",
    changeFrequency: "daily" as const,
    priority: 0.9,
    keywords: [
      "Pyth Strategic Reserve",
      "PYTH buybacks",
      "Pyth DAO treasury",
      "Pythian Council Ops",
      "OP-PIP-136",
    ],
  },
  "/revenue": {
    title: "Pyth Network Revenue & DAO Distributions | Pyth Board",
    description:
      "Explore reported Pyth protocol revenue, DAO distributions, and product breakdowns from Douro Labs reports published on the Pyth forum.",
    index: true,
    breadcrumbLabel: "Protocol Revenue",
    changeFrequency: "weekly" as const,
    priority: 0.9,
    keywords: [
      "Pyth Network revenue",
      "Pyth Pro revenue",
      "Pyth DAO distributions",
      "Douro Labs reports",
      "CO-PIP-104",
    ],
  },
  "/growth": {
    title: "PYTH Holders, Stakers & Network Growth | Pyth Board",
    description:
      "Track Pyth price-feed coverage, native PYTH holder counts, governance stakers, top wallet rankings, and unstaking through daily snapshots.",
    index: true,
    breadcrumbLabel: "Network Growth",
    changeFrequency: "daily" as const,
    priority: 0.9,
    keywords: [
      "PYTH holders",
      "PYTH governance stakers",
      "Pyth price feeds",
      "PYTH top wallets",
      "Pyth network growth",
    ],
  },
  "/news": {
    title: "Pyth Network News & Weekly Digest | Pyth Board",
    description:
      "Read weekly Pyth Network community digests and browse the archive of updates drawn from the Pyth forum.",
    index: true,
    breadcrumbLabel: "News",
    changeFrequency: "weekly" as const,
    priority: 0.8,
    keywords: [
      "Pyth Network news",
      "Pyth weekly digest",
      "Pyth forum proposals",
      "Pyth governance updates",
    ],
  },
  "/about": {
    title: "About Pyth Board — Independent Community Dashboard",
    description:
      "Learn about Pyth Board, an independent, unofficial Pyth Network dashboard, its public data sources, project disclosures, and data limitations.",
    index: true,
    breadcrumbLabel: "About",
    changeFrequency: "monthly" as const,
    priority: 0.5,
    keywords: [
      "About Pyth Board",
      "Pyth Network community dashboard",
      "SCPTech",
    ],
  },
  "/activity": {
    title: "PYTH Solana DEX Trading Activity & Volume | Pyth Board",
    description:
      "Live Solana DEX trading activity for $PYTH across Orca, Raydium, and Meteora pools, with buy/sell flows, top traders, and venue breakdowns.",
    index: true,
    breadcrumbLabel: "Trading Activity",
    changeFrequency: "daily" as const,
    priority: 0.9,
    keywords: [
      "PYTH trading activity",
      "PYTH Solana DEX volume",
      "PYTH Orca Raydium Meteora",
      "PYTH buy sell flow",
    ],
  },
} as const;

export type SeoPath = keyof typeof SEO_PAGES;

/** URL slug for a page's social preview image (`/og/<slug>`). */
export function pathToOgSlug(path: SeoPath): string {
  return path === "/" ? "home" : path.slice(1);
}

export function ogSlugToPath(slug: string): SeoPath | undefined {
  const path = slug === "home" ? "/" : `/${slug}`;
  return path in SEO_PAGES ? (path as SeoPath) : undefined;
}

export const OG_SLUGS = (Object.keys(SEO_PAGES) as SeoPath[]).map(
  pathToOgSlug
);

function buildRobots(indexable: boolean): NonNullable<Metadata["robots"]> {
  const isIndexable = process.env.VERCEL_ENV !== "preview" && indexable;
  return {
    index: isIndexable,
    follow: true,
    googleBot: {
      index: isIndexable,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  };
}

function truncateAtWord(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  const slice = normalized.slice(0, maxLength - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const base = lastSpace > Math.floor(maxLength * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${base.trimEnd()}…`;
}

function formatDigestTitle(title: string, weekKey: string): string {
  const suffix = ` (${weekKey}) | ${SITE_NAME}`;
  const full = `${title.trim()}${suffix}`;
  if (full.length <= 65) return full;
  const maxHeadlineLen = Math.max(20, 65 - suffix.length);
  return `${truncateAtWord(title, maxHeadlineLen)}${suffix}`;
}

export function createPageMetadata(
  path: SeoPath,
  options: { index?: boolean } = {}
): Metadata {
  const page = SEO_PAGES[path];
  const url = new URL(path, SITE_URL).href;
  const image = {
    url: `${SITE_URL}/og/${pathToOgSlug(path)}`,
    width: 1200,
    height: 630,
    alt: page.title,
    type: "image/png",
  };

  return {
    title: page.title,
    description: page.description,
    keywords: [...page.keywords],
    creator: "SCPTech",
    publisher: SITE_NAME,
    alternates: { canonical: url },
    robots: buildRobots(options.index ?? page.index),
    openGraph: {
      type: "website",
      locale: "en_US",
      siteName: SITE_NAME,
      title: page.title,
      description: page.description,
      url,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title: page.title,
      description: page.description,
      images: [image],
    },
  };
}

export type NewsDigestSeoInput = Pick<
  NewsDigest,
  "weekKey" | "title" | "summary" | "generatedAtMs"
>;

export function createNewsDigestMetadata(
  digest: NewsDigestSeoInput,
  options: { index?: boolean } = {}
): Metadata {
  const url = new URL(`/news/${digest.weekKey}`, SITE_URL).href;
  const title = formatDigestTitle(digest.title, digest.weekKey);
  const description = truncateAtWord(digest.summary, 155) || SEO_PAGES["/news"].description;
  const publishedTime = new Date(digest.generatedAtMs).toISOString();
  const image = {
    url: `${SITE_URL}/og/news`,
    width: 1200,
    height: 630,
    alt: digest.title,
    type: "image/png",
  };

  return {
    title,
    description,
    keywords: [...SEO_PAGES["/news"].keywords, digest.weekKey],
    creator: "SCPTech",
    publisher: SITE_NAME,
    alternates: { canonical: url },
    robots: buildRobots(options.index ?? true),
    openGraph: {
      type: "article",
      locale: "en_US",
      publishedTime,
      siteName: SITE_NAME,
      title,
      description,
      url,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function buildWebsiteJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: SITE_NAME,
        alternateName: [...SITE_ALTERNATE_NAMES],
        url: SITE_URL,
        description: SEO_PAGES["/"].description,
        inLanguage: "en-US",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        logo: `${SITE_URL}/pyth-512.png`,
        sameAs: [...SOCIAL_LINKS],
      },
    ],
  };
}

export function buildBreadcrumbJsonLd(
  items: Array<{ name: string; path: string }>
): Record<string, unknown> {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      item: new URL(entry.path, SITE_URL).href,
    })),
  };
}

export function buildPageJsonLd(path: SeoPath): Record<string, unknown> {
  const page = SEO_PAGES[path];
  const url = new URL(path, SITE_URL).href;
  const breadcrumbItems =
    path === "/"
      ? [{ name: SEO_PAGES["/"].breadcrumbLabel, path: "/" }]
      : [
          { name: SEO_PAGES["/"].breadcrumbLabel, path: "/" },
          { name: page.breadcrumbLabel, path },
        ];

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        url,
        name: page.title,
        description: page.description,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        inLanguage: "en-US",
      },
      buildBreadcrumbJsonLd(breadcrumbItems),
    ],
  };
}

export function buildNewsArticleJsonLd(
  digest: NewsDigestSeoInput
): Record<string, unknown> {
  const path = `/news/${digest.weekKey}`;
  const url = new URL(path, SITE_URL).href;
  const published = new Date(digest.generatedAtMs).toISOString();
  const description = truncateAtWord(digest.summary, 155) || SEO_PAGES["/news"].description;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "NewsArticle",
        "@id": `${url}#article`,
        headline: digest.title,
        description,
        datePublished: published,
        dateModified: published,
        mainEntityOfPage: url,
        image: `${SITE_URL}/og/news`,
        inLanguage: "en-US",
        author: {
          "@type": "Organization",
          name: SITE_NAME,
          url: SITE_URL,
        },
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      buildBreadcrumbJsonLd([
        { name: SEO_PAGES["/"].breadcrumbLabel, path: "/" },
        { name: SEO_PAGES["/news"].breadcrumbLabel, path: "/news" },
        { name: `Week ${digest.weekKey}`, path },
      ]),
    ],
  };
}
