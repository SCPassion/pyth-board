import type { Metadata } from "next";

export const SITE_URL = "https://sightline.scptech.xyz";
export const SITE_NAME = "Sightline";
export const SITE_ALTERNATE_NAMES = [
  "Sightline by SCPTech",
  "Pyth Board",
  "pyth.scptech.xyz",
  "sightline.scptech.xyz",
] as const;
export const SOCIAL_LINKS = [
  "https://github.com/SCPassion/pyth-board",
  "https://x.com/scp_web3",
  "https://www.scptech.xyz/",
] as const;

export const SEO_PAGES = {
  "/": {
    title: "PYTH Staking & Network Dashboard | Sightline by SCPTech",
    description:
      "Independent Pyth Network dashboard for PYTH staking, DAO reserves, buybacks, protocol revenue, holder growth, Solana DEX flow, and Pyth Entropy.",
    index: true,
    breadcrumbLabel: "Home",
    changeFrequency: "daily" as const,
    priority: 1.0,
    keywords: [
      "Sightline",
      "Sightline by SCPTech",
      "Pyth Network",
      "PYTH staking",
      "PYTH governance",
      "PYTH dashboard",
      "PYTH DAO reserve",
    ],
  },
  "/wallets": {
    title: "PYTH Governance Staking Wallet Tracker | Sightline",
    description:
      "Track PYTH governance stake across Solana wallets on Sightline, including active balances, warmup, and unstaking. No wallet connection or signing required.",
    index: true,
    breadcrumbLabel: "Wallets",
    changeFrequency: "monthly" as const,
    priority: 0.8,
    keywords: [
      "Sightline",
      "PYTH wallet tracker",
      "PYTH governance stake",
      "Solana PYTH staking",
      "PYTH warmup unstaking",
    ],
  },
  "/reserve": {
    title: "Pyth Strategic Reserve & PYTH Buybacks | Sightline",
    description:
      "Explore Pyth DAO treasury and Pythian Council balances, tracked asset valuations, PYTH buybacks, and reserve history on Sightline with public source links.",
    index: true,
    breadcrumbLabel: "DAO Reserve",
    changeFrequency: "daily" as const,
    priority: 0.9,
    keywords: [
      "Sightline",
      "Pyth Strategic Reserve",
      "PYTH buybacks",
      "Pyth DAO treasury",
      "Pythian Council Ops",
      "OP-PIP-136",
    ],
  },
  "/revenue": {
    title: "Pyth Network Revenue & DAO Distributions | Sightline",
    description:
      "Explore reported Pyth protocol revenue, DAO distributions, and product breakdowns from Douro Labs forum reports tracked on Sightline.",
    index: true,
    breadcrumbLabel: "Protocol Revenue",
    changeFrequency: "weekly" as const,
    priority: 0.9,
    keywords: [
      "Sightline",
      "Pyth Network revenue",
      "Pyth Pro revenue",
      "Pyth DAO distributions",
      "Douro Labs reports",
      "CO-PIP-104",
    ],
  },
  "/growth": {
    title: "PYTH Holders, Stakers & Network Growth | Sightline",
    description:
      "Track Pyth price-feed coverage, native PYTH holder counts, governance stakers, top wallet rankings, and unstaking through daily Sightline snapshots.",
    index: true,
    breadcrumbLabel: "Network Growth",
    changeFrequency: "daily" as const,
    priority: 0.9,
    keywords: [
      "Sightline",
      "PYTH holders",
      "PYTH governance stakers",
      "Pyth price feeds",
      "PYTH top wallets",
      "Pyth network growth",
    ],
  },
  "/about": {
    title: "About Sightline — Independent Pyth Network Dashboard",
    description:
      "Learn about Sightline by SCPTech (formerly Pyth Board), an independent Pyth Network dashboard, its public data sources, disclosures, and voluntary support.",
    index: true,
    breadcrumbLabel: "About",
    changeFrequency: "monthly" as const,
    priority: 0.5,
    keywords: [
      "About Sightline",
      "Sightline by SCPTech",
      "Pyth Network community dashboard",
      "SCPTech",
    ],
  },
  "/activity": {
    title: "PYTH Solana DEX Trading Activity & Volume | Sightline",
    description:
      "Live Solana DEX trading activity for $PYTH across Orca, Raydium, and Meteora pools on Sightline, with buy/sell flows, top traders, and venue breakdowns.",
    index: true,
    breadcrumbLabel: "Trading Activity",
    changeFrequency: "daily" as const,
    priority: 0.9,
    keywords: [
      "Sightline",
      "PYTH trading activity",
      "PYTH Solana DEX volume",
      "PYTH Orca Raydium Meteora",
      "PYTH buy sell flow",
    ],
  },
  "/entropy": {
    title: "Pyth Entropy On-Chain Randomness & Usage | Sightline",
    description:
      "Track Pyth Entropy randomness across 10 EVM mainnets: requests, callback reliability, gas efficiency, DAO vs. provider fees, and top dApps on Sightline.",
    index: true,
    breadcrumbLabel: "Entropy",
    changeFrequency: "daily" as const,
    priority: 0.9,
    keywords: [
      "Sightline",
      "Pyth Entropy",
      "on-chain randomness",
      "Pyth Entropy dashboard",
      "Pyth Entropy analytics",
      "Entropy EVM chains",
      "verifiable randomness",
      "Pyth Entropy fees",
      "Pyth Entropy V2",
      "Pyth DAO revenue",
      "callback gas efficiency",
    ],
  },
  "/terms": {
    title: "Terms of Use | Sightline by SCPTech",
    description:
      "Terms of Use for Sightline, an independent Pyth Network dashboard by SCPTech covering data limits, disclaimers, third-party APIs, and voluntary tips.",
    index: true,
    breadcrumbLabel: "Terms of Use",
    changeFrequency: "monthly" as const,
    priority: 0.3,
    keywords: [
      "Sightline Terms of Use",
      "Sightline disclaimers",
      "SCPTech legal terms",
      "Pyth community dashboard terms",
    ],
  },
  "/privacy": {
    title: "Privacy Policy | Sightline by SCPTech",
    description:
      "Privacy Policy for Sightline explaining browser localStorage, Convex snapshots, cookieless Vercel Analytics, server logs, and third-party external links.",
    index: true,
    breadcrumbLabel: "Privacy Policy",
    changeFrequency: "monthly" as const,
    priority: 0.3,
    keywords: [
      "Sightline Privacy Policy",
      "Sightline localStorage",
      "Vercel Analytics privacy",
      "SCPTech privacy",
    ],
  },
  "/licenses": {
    title: "Third-Party Licenses & Notices | Sightline",
    description:
      "Open-source licenses, SIL OFL 1.1 font notices, CC-BY-4.0 attributions, data-provider credits, and trademark disclaimers for Sightline by SCPTech.",
    index: true,
    breadcrumbLabel: "Third-Party Licenses",
    changeFrequency: "monthly" as const,
    priority: 0.3,
    keywords: [
      "Sightline licenses",
      "third-party notices",
      "SIL OFL 1.1 fonts",
      "open-source attributions",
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
      site: "@scp_web3",
      creator: "@scp_web3",
      title: page.title,
      description: page.description,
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
        logo: `${SITE_URL}/sightline-512.png`,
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

  const isEntropy = path === "/entropy";
  const graph: Array<Record<string, unknown>> = [
    {
      "@type": "WebPage",
      "@id": `${url}#webpage`,
      url,
      name: page.title,
      description: page.description,
      isPartOf: { "@id": `${SITE_URL}/#website` },
      inLanguage: "en-US",
      ...(isEntropy ? { mainEntity: { "@id": `${url}#dataset` } } : {}),
    },
    ...(isEntropy
      ? [
          {
            "@type": "Dataset",
            "@id": `${url}#dataset`,
            name: "Pyth Entropy Multi-Chain Usage & Fee Metrics",
            description: page.description,
            url,
            inLanguage: "en-US",
            isAccessibleForFree: true,
            license: `${SITE_URL}/licenses`,
            creator: { "@id": `${SITE_URL}/#organization` },
            keywords: [...page.keywords],
            variableMeasured: [
              "On-chain randomness requests",
              "Settled fulfillment rate",
              "Callback success rate",
              "Reveal latency",
              "Callback gas efficiency",
              "Pyth DAO and provider fees",
              "Active consumer dApps",
            ],
          },
        ]
      : []),
    buildBreadcrumbJsonLd(breadcrumbItems),
  ];

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
}
