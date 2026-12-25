import { JsonLd } from "@/components/json-ld";
import { PageMasthead } from "@/components/page-masthead";
import { Badge } from "@/components/ui/badge";
import { buildPageJsonLd, createPageMetadata } from "@/lib/seo";
import {
  AlertTriangle,
  ExternalLink,
  HeartHandshake,
  Scale,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";

export const metadata = createPageMetadata("/terms");

const LAST_UPDATED = "December 25, 2026";

const DATA_PROVIDERS = [
  {
    name: "CoinGecko",
    href: "https://www.coingecko.com/",
    role: "Spot PYTH price reference via keyless public API",
  },
  {
    name: "GeckoTerminal",
    href: "https://www.geckoterminal.com/",
    role: "Solana $PYTH liquidity pool discovery and 24h market metadata",
  },
  {
    name: "DexScreener",
    href: "https://dexscreener.com/",
    role: "Cross-source Solana $PYTH pool discovery and liquidity metrics",
  },
  {
    name: "DeFiLlama",
    href: "https://defillama.com/",
    role: "Current, 24h historical, and chart price feeds for SOL, PYTH, and EVM native tokens",
  },
  {
    name: "Helius",
    href: "https://www.helius.dev/",
    role: "Solana RPC endpoints and raw transaction webhook delivery",
  },
  {
    name: "Jupiter",
    href: "https://jup.ag/",
    role: "Recurring (DCA) and trigger order readouts for treasury tracking",
  },
  {
    name: "dRPC",
    href: "https://drpc.org/",
    role: "EVM JSON-RPC endpoints for indexing Pyth Entropy contract events",
  },
  {
    name: "Pyth Entropy",
    href: "https://entropy-explorer.pyth.network/",
    role: "On-chain randomness events and Entropy Explorer links across EVM mainnets",
  },
  {
    name: "Pyth Network",
    href: "https://pyth.network/",
    role: "Hermes price feeds, Pyth Lazer symbol listings, and Governance Forum",
  },
] as const;

const SECTIONS = [
  {
    id: "unofficial",
    eyebrow: "01 · Project Status",
    title: "Independent & unofficial dashboard.",
    icon: ShieldCheck,
    body: [
      "Sightline (sightline.scptech.xyz, formerly pyth.scptech.xyz) is an independent, community-built analytics dashboard operated by SCPTech. By accessing or using this website, you agree to these Terms of Use.",
      "Sightline is not developed, operated, sponsored, endorsed, reviewed, or verified by the Pyth Data Association, Douro Labs, the Pythian Council, or any Pyth Network data publisher. All product names, token tickers, logos, and trademarks belong to their respective owners and are used solely for identification.",
    ],
  },
  {
    id: "not-financial-advice",
    eyebrow: "02 · Informational Only",
    title: "Not financial, legal, or tax advice.",
    icon: AlertTriangle,
    body: [
      "Everything presented on Sightline — including staking balances, DAO treasury figures, buyback metrics, protocol revenue summaries, holder leaderboards, wallet labels, DEX trade classifications, and Pyth Entropy usage, callback reliability, and fee estimates — is provided strictly for informational and research purposes.",
      "Nothing on Sightline constitutes financial, investment, trading, legal, or tax advice, nor a recommendation or solicitation to buy, sell, stake, or hold PYTH or any other digital asset. Wallet attribution labels reflect public explorer annotations (such as Solscan) and do not establish beneficial ownership or control.",
    ],
  },
  {
    id: "data-accuracy",
    eyebrow: "03 · On-Chain & Market Volatility",
    title: "No warranty on accuracy, completeness, or availability.",
    icon: Scale,
    body: [
      "Cryptocurrency markets and on-chain activity are volatile and rapidly changing. Data displayed on Sightline may be delayed, incomplete, rate-limited, stale, inaccurately classified, or temporarily unavailable due to upstream API outages, RPC congestion, webhook latency, chain reorganizations, or parsing errors.",
      "The service is provided “as is” and “as available,” without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose, accuracy, reliability, or uninterrupted availability. Always verify critical figures directly against on-chain explorers and official project communications before taking action.",
    ],
  },
  {
    id: "liability",
    eyebrow: "04 · Risk & Liability",
    title: "Limitation of liability.",
    icon: Scale,
    body: [
      "To the fullest extent permitted by applicable law, SCPTech and its contributors shall not be liable for any direct, indirect, incidental, consequential, special, or exemplary damages — including loss of funds, trading losses, lost profits, or data loss — arising from your use of, reliance on, or inability to access Sightline or any third-party link or data source referenced here.",
      "Sightline is a read-only analytics site. It never connects to wallet extensions, requests transaction signatures, or takes custody of digital assets. Never enter seed phrases or private keys on any site claiming to be Sightline.",
    ],
  },
  {
    id: "tips",
    eyebrow: "05 · Community Support",
    title: "Voluntary tips are non-refundable donations.",
    icon: HeartHandshake,
    body: [
      "Any contribution sent to the optional Solana support address listed on the About page is strictly voluntary and non-refundable. Tips help offset infrastructure and API costs and do not constitute payment for a commercial service, create any fiduciary or contractual duty, unlock special access or support guarantees, or confer any equity, token, or governance right.",
      "Only send supported assets on the Solana mainnet if you choose to tip. Sightline cannot recover funds sent to an incorrect network or address.",
    ],
  },
] as const;

export default function TermsPage() {
  return (
    <div className="w-full min-w-0 space-y-10 sm:space-y-14">
      <JsonLd data={buildPageJsonLd("/terms")} />
      <PageMasthead
        eyebrow="Legal · Terms"
        title="Terms of Use."
        description="Rules, disclaimers, and data limits governing use of Sightline (sightline.scptech.xyz, formerly pyth.scptech.xyz), an independent Pyth Network community dashboard by SCPTech."
        right={
          <Badge
            variant="outline"
            className="font-data w-fit rounded-xl border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-3 py-1 text-xs text-[#F3F1EC]"
          >
            Updated {LAST_UPDATED}
          </Badge>
        }
      />

      <section className="grid gap-5">
        {SECTIONS.map((section, idx) => {
          const Icon = section.icon;
          const iconTone =
            idx % 2 === 0
              ? "bg-[#4FD1C5]/10 text-[#8CE6DD] ring-[#4FD1C5]/20"
              : "bg-[#E6B85C]/10 text-[#E6B85C] ring-[#E6B85C]/20";

          return (
            <article
              key={section.id}
              id={section.id}
              className="scroll-mt-8 relative overflow-hidden rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8"
            >
              {idx === 0 && (
                <div
                  aria-hidden
                  className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-[#4FD1C5]/65 via-[#E6B85C]/40 to-transparent"
                />
              )}
              <div className="flex flex-col gap-4 sm:flex-row sm:gap-5">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-1 ${iconTone}`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-3">
                  <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#A6ADBC]">
                    {section.eyebrow}
                  </p>
                  <h2 className="font-display text-2xl italic leading-tight text-[#F3F1EC]">
                    {section.title}
                  </h2>
                  <div className="space-y-3 text-sm leading-7 text-[#A6ADBC] sm:text-base">
                    {section.body.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <section
        id="data-sources"
        className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8"
      >
        <div className="space-y-2">
          <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#4FD1C5]/80">
            06 · Third-Party Data Sources
          </p>
          <h2 className="font-display text-2xl italic text-[#F3F1EC]">
            External APIs &amp; upstream services.
          </h2>
          <p className="max-w-3xl text-sm leading-7 text-[#A6ADBC]">
            Sightline aggregates public market, governance, and on-chain data
            from the providers below. Each upstream service operates under its
            own terms of service and availability limits. External links open
            third-party websites not controlled by SCPTech.
          </p>
        </div>

        <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {DATA_PROVIDERS.map((provider) => (
            <li key={provider.name}>
              <a
                href={provider.href}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex h-full flex-col justify-between gap-2 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A]/60 p-4 transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#1B202A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#F3F1EC]">
                    {provider.name}
                  </span>
                  <ExternalLink
                    className="h-3.5 w-3.5 text-[#A6ADBC] transition-colors group-hover:text-[#4FD1C5]"
                    aria-hidden="true"
                  />
                </div>
                <p className="text-xs leading-5 text-[#A6ADBC]">
                  {provider.role}
                </p>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#E6B85C]/80">
              07 · Changes &amp; Related Notices
            </p>
            <p className="max-w-2xl text-sm leading-7 text-[#A6ADBC]">
              These Terms may be updated as Sightline evolves. Continued use of
              the site after updates are published constitutes acceptance of the
              revised Terms.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              href="/privacy"
              className="inline-flex h-10 items-center justify-center rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
            >
              Privacy Policy
            </Link>
            <Link
              href="/licenses"
              className="inline-flex h-10 items-center justify-center rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
            >
              Third-Party Licenses
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
