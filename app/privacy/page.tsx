import { JsonLd } from "@/components/json-ld";
import { PageMasthead } from "@/components/page-masthead";
import { Badge } from "@/components/ui/badge";
import { buildPageJsonLd, createPageMetadata } from "@/lib/seo";
import {
  Database,
  ExternalLink,
  HardDrive,
  LineChart,
  Lock,
  Server,
} from "lucide-react";
import Link from "next/link";

export const metadata = createPageMetadata("/privacy");

const LAST_UPDATED = "December 25, 2026";

const PRIVACY_SECTIONS = [
  {
    id: "overview",
    eyebrow: "01 · Summary",
    title: "Minimal data collection, zero accounts.",
    icon: Lock,
    body: [
      "Sightline (sightline.scptech.xyz, formerly pyth.scptech.xyz) does not offer user accounts, logins, forms, or wallet connections. You are never asked for your name, email address, password, seed phrase, or transaction signature.",
      "This policy explains what limited browser, telemetry, and infrastructure data may be processed when you visit Sightline or follow outbound links.",
    ],
  },
  {
    id: "local-storage",
    eyebrow: "02 · Browser Storage",
    title: "LocalStorage saves your read-only watchlist.",
    icon: HardDrive,
    body: [
      "On the Wallets page, Sightline stores any public Solana addresses you choose to track locally inside your browser’s localStorage under the key \"wallets\". This list remains on your device unless you clear site data or remove entries in the UI.",
      "Because tracked addresses are queried to fetch on-chain staking positions, any public address you add is transmitted to Sightline’s server actions and upstream Solana RPC providers during lookups. Sightline never stores private keys or signing capabilities.",
    ],
  },
  {
    id: "convex",
    eyebrow: "03 · Backend & Snapshots",
    title: "Convex stores public protocol snapshots.",
    icon: Database,
    body: [
      "Sightline uses Convex as its backend database and scheduled job runner to cache public Pyth Network data — including DAO reserve snapshots, revenue summaries, price-feed counts, holder rankings, discovered liquidity pools, classified public Solana DEX trades, and indexed public Pyth Entropy EVM request summaries and rollups.",
      "These records reflect public blockchain state and public forum posts rather than personal visitor profiles. When your browser subscribes to live updates, standard network metadata (such as your IP address and WebSocket connection headers) is processed by Convex infrastructure to deliver responses.",
    ],
  },
  {
    id: "analytics",
    eyebrow: "04 · Telemetry",
    title: "Cookieless, aggregate Vercel Analytics.",
    icon: LineChart,
    body: [
      "Sightline uses Vercel Web Analytics to understand aggregate traffic patterns (such as page views, referrers, browser families, and approximate country-level distribution). Vercel Web Analytics operates without advertising cookies or cross-site behavioral tracking.",
      "No personal profiles are sold, rented, or shared with ad networks.",
    ],
  },
  {
    id: "logs",
    eyebrow: "05 · Infrastructure Logs",
    title: "Standard server & RPC request logs.",
    icon: Server,
    body: [
      "When you load pages or trigger live queries, hosting and RPC providers — including Vercel, Convex, Helius, and public Solana RPC nodes — may temporarily log standard HTTP metadata such as IP address, user agent, request path, and timestamp for security, rate-limiting, and reliability. Server-side Convex indexing jobs also query dRPC and public EVM RPC endpoints for public contract events without forwarding visitor browser metadata.",
      "In addition, the home dashboard performs a direct browser request to CoinGecko’s public price endpoint for spot PYTH pricing, meaning CoinGecko receives your browser’s standard HTTP request metadata (including IP address) under CoinGecko’s own privacy policy.",
    ],
  },
] as const;

const EXTERNAL_POLICIES = [
  { name: "CoinGecko", href: "https://www.coingecko.com/en/privacy" },
  { name: "GeckoTerminal", href: "https://www.geckoterminal.com/" },
  { name: "DexScreener", href: "https://dexscreener.com/" },
  { name: "DeFiLlama", href: "https://defillama.com/" },
  { name: "Helius", href: "https://www.helius.dev/" },
  { name: "Solscan", href: "https://solscan.io/" },
  { name: "dRPC", href: "https://drpc.org/" },
  { name: "Pyth Entropy Explorer", href: "https://entropy-explorer.pyth.network/" },
  { name: "Convex", href: "https://www.convex.dev/privacy" },
  { name: "Vercel", href: "https://vercel.com/legal/privacy-policy" },
] as const;

export default function PrivacyPage() {
  return (
    <div className="w-full min-w-0 space-y-10 sm:space-y-14">
      <JsonLd data={buildPageJsonLd("/privacy")} />
      <PageMasthead
        eyebrow="Legal · Privacy"
        title="Privacy Policy."
        description="How Sightline (sightline.scptech.xyz, formerly pyth.scptech.xyz) handles browser localStorage, Convex snapshots, cookieless analytics, server logs, and external links."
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
        {PRIVACY_SECTIONS.map((section, idx) => {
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
        id="external-links"
        className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8"
      >
        <div className="space-y-2">
          <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#4FD1C5]/80">
            06 · External Links &amp; Third Parties
          </p>
          <h2 className="font-display text-2xl italic text-[#F3F1EC]">
            Third-party services operate independently.
          </h2>
          <p className="max-w-3xl text-sm leading-7 text-[#A6ADBC]">
            Clicking outbound links (such as Solscan, CoinGecko, GeckoTerminal,
            DexScreener, DeFiLlama, Jupiter, Pyth Entropy Explorer, EVM block
            explorers, or the Pyth Governance Forum) takes you to external
            websites governed by their own privacy policies and terms.
          </p>
        </div>

        <ul className="mt-5 flex flex-wrap gap-2.5">
          {EXTERNAL_POLICIES.map((service) => (
            <li key={service.name}>
              <a
                href={service.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[rgba(232,236,244,0.12)] bg-[#1B202A]/70 px-3.5 py-2 text-xs font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:text-[#8CE6DD] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
              >
                {service.name}
                <ExternalLink
                  className="h-3 w-3 text-[#A6ADBC]"
                  aria-hidden="true"
                />
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#E6B85C]/80">
              07 · Managing Your Data
            </p>
            <p className="max-w-2xl text-sm leading-7 text-[#A6ADBC]">
              To clear locally stored wallet addresses, remove them on the
              Wallets page or clear site storage in your browser settings. You
              can also review related legal notices below.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              href="/terms"
              className="inline-flex h-10 items-center justify-center rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
            >
              Terms of Use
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
