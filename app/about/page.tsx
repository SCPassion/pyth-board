import { PageMasthead } from "@/components/page-masthead";
import { SupportCardContent } from "@/components/support-card-content";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, ExternalLink, Info, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { JsonLd } from "@/components/json-ld";
import { buildPageJsonLd, createPageMetadata } from "@/lib/seo";

export const metadata = createPageMetadata("/about");

const disclosures = [
  {
    icon: Info,
    label: "Project status",
    text: "Sightline is an independent dashboard built and maintained by SCPTech for the Pyth community. It is a personal, unofficial project.",
  },
  {
    icon: ShieldCheck,
    label: "No affiliation",
    text: "It is not affiliated with, sponsored by, or endorsed by the Pyth Data Association, Douro Labs, the Pythian Council, or any institution that publishes data to the Pyth Network. None of those parties develops, operates, reviews, or verifies this site, and none of them is responsible for its content, availability, or accuracy.",
  },
  {
    icon: AlertTriangle,
    label: "Data limits",
    text: "Figures shown here are derived from public on-chain data and third-party price sources, and may be incomplete, delayed, or wrong. Nothing on this site is financial advice. Always verify against official sources before acting on anything you see here.",
  },
];

const dataSources = [
  { name: "CoinGecko", href: "https://www.coingecko.com/", role: "Spot market pricing" },
  { name: "GeckoTerminal", href: "https://www.geckoterminal.com/", role: "Solana DEX pool discovery" },
  { name: "DexScreener", href: "https://dexscreener.com/", role: "DEX pool metadata & fallback" },
  { name: "DeFiLlama", href: "https://defillama.com/", role: "Token prices & historical series" },
  { name: "Helius", href: "https://www.helius.dev/", role: "Solana RPC & transaction webhooks" },
  { name: "Jupiter", href: "https://jup.ag/", role: "Reserve DCA & swap routing data" },
  { name: "Solscan", href: "https://solscan.io/", role: "Explorer links & public labels" },
  { name: "Pyth Entropy", href: "https://entropy-explorer.pyth.network/", role: "EVM randomness contracts & explorer" },
  { name: "dRPC", href: "https://drpc.org/", role: "EVM RPC indexing for Pyth Entropy" },
] as const;

const legalLinks = [
  { label: "Terms of Use", href: "/terms" },
  { label: "Privacy Policy", href: "/privacy" },
  { label: "Third-Party Licenses", href: "/licenses" },
] as const;

export default function AboutPage() {
  return (
    <div className="w-full min-w-0 space-y-10 sm:space-y-14">
      <JsonLd data={buildPageJsonLd("/about")} />
      <PageMasthead
        eyebrow="About This Project"
        title="Independent community dashboard."
        description="Sightline (sightline.scptech.xyz, formerly pyth.scptech.xyz) summarizes public Pyth Network data for community research and visibility. This page clarifies the project's unofficial status and the limits of the information shown here."
        right={
          <Badge
            variant="outline"
            className="font-data w-fit rounded-xl border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-3 py-1 text-xs text-[#F3F1EC]"
          >
            Unofficial · By SCPTech
          </Badge>
        }
      />

      <section className="grid gap-5 lg:grid-cols-[0.92fr_1.08fr]">
        <div className="relative overflow-hidden rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.36)] sm:p-8">
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-[#4FD1C5]/65 via-[#E6B85C]/40 to-transparent"
          />
          <div className="space-y-5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#4FD1C5]/10 text-[#8CE6DD] ring-1 ring-[#4FD1C5]/20">
              <Info className="h-6 w-6" />
            </div>
            <div className="space-y-3">
              <p className="font-data text-[11px] uppercase tracking-[0.28em] text-[#4FD1C5]/80">
                Public Notice
              </p>
              <h2 className="font-display text-2xl italic leading-tight text-[#F3F1EC] sm:text-3xl">
                About Sightline.
              </h2>
              <p className="text-sm leading-7 text-[#A6ADBC] sm:text-base">
                Sightline is an independent dashboard built and maintained by
                SCPTech for the Pyth community. It is a personal, unofficial
                project.
              </p>
            </div>
          </div>
        </div>

        <div className="grid gap-5">
          {disclosures.slice(1).map((item, idx) => {
            const Icon = item.icon;
            const iconTone =
              idx === 0
                ? "bg-[#1B202A] text-[#4FD1C5] ring-[#4FD1C5]/20"
                : "bg-[#1B202A] text-[#E6B85C] ring-[#E6B85C]/20";

            return (
              <article
                key={item.label}
                className="rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] transition-colors hover:border-[rgba(232,236,244,0.16)]"
              >
                <div className="flex gap-4">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ring-1 ${iconTone}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <h3 className="font-display text-xl text-[#F3F1EC]">
                      {item.label}
                    </h3>
                    <p className="text-sm leading-7 text-[#A6ADBC]">
                      {item.text}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-3xl space-y-3">
            <p className="font-data text-[11px] uppercase tracking-[0.28em] text-[#E6B85C]/80">
              Verification
            </p>
            <h2 className="font-display text-2xl italic text-[#F3F1EC]">
              Use official sources before taking action.
            </h2>
            <p className="text-sm leading-7 text-[#A6ADBC] sm:text-base">
              This dashboard can be useful for community monitoring, but it is
              not a source of financial advice or official confirmation.
            </p>
          </div>
          <Link
            href="https://pyth.network/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
          >
            Official Pyth Site
            <ExternalLink className="h-4 w-4 text-[#A6ADBC]" />
          </Link>
        </div>
      </section>

      <section className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8">
        <div className="space-y-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-3xl space-y-2">
              <p className="font-data text-[11px] uppercase tracking-[0.28em] text-[#4FD1C5]/80">
                Data Sources &amp; Legal
              </p>
              <h2 className="font-display text-2xl italic text-[#F3F1EC]">
                External providers and site policies.
              </h2>
              <p className="text-sm leading-7 text-[#A6ADBC]">
                Sightline aggregates public market and Solana and EVM on-chain data from
                third-party providers. All names and logos remain the property
                of their respective owners.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {legalLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="inline-flex h-9 items-center justify-center rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-3 text-xs font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {dataSources.map((source) => (
              <a
                key={source.name}
                href={source.href}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex flex-col justify-between gap-2 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] p-4 transition-colors hover:border-[#4FD1C5]/35 hover:bg-[#202633]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[#F3F1EC]">
                    {source.name}
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#A6ADBC] transition-colors group-hover:text-[#4FD1C5]" />
                </div>
                <span className="text-xs leading-5 text-[#A6ADBC]">
                  {source.role}
                </span>
              </a>
            ))}
          </div>
        </div>
      </section>

      <section
        id="support"
        className="scroll-mt-8 relative overflow-hidden rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.36)] sm:p-8"
      >
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-[#E6B85C]/65 via-[#4FD1C5]/40 to-transparent"
        />
        <SupportCardContent variant="page" />
      </section>
    </div>
  );
}
