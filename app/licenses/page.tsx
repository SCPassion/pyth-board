import { JsonLd } from "@/components/json-ld";
import { PageMasthead } from "@/components/page-masthead";
import { Badge } from "@/components/ui/badge";
import { buildPageJsonLd, createPageMetadata } from "@/lib/seo";
import {
  Database,
  ExternalLink,
  FileText,
  Scale,
  Server,
  Shield,
  Type,
} from "lucide-react";
import Link from "next/link";

export const metadata = createPageMetadata("/licenses");

const FONTS = [
  {
    name: "Archivo",
    version: "v25 (variable Latin woff2)",
    copyright:
      "Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo)",
    license: "SIL Open Font License 1.1",
    reserved: "None declared",
    repoUrl: "https://github.com/Omnibus-Type/Archivo",
    noticeFile: "app/fonts/ARCHIVO-OFL.txt",
  },
  {
    name: "Fraunces",
    version: "Variable Latin woff2 (normal & italic)",
    copyright:
      "Copyright 2018 The Fraunces Project Authors (https://github.com/undercasetype/Fraunces)",
    license: "SIL Open Font License 1.1",
    reserved: "None declared",
    repoUrl: "https://github.com/undercasetype/Fraunces",
    noticeFile: "app/fonts/FRAUNCES-OFL.txt",
  },
  {
    name: "IBM Plex Mono",
    version: "v23 (static Latin woff2: 400, 500, 600)",
    copyright: "Copyright © 2017 IBM Corp.",
    license: "SIL Open Font License 1.1",
    reserved: '"Plex"',
    repoUrl: "https://github.com/IBM/plex",
    noticeFile: "app/fonts/IBM-PLEX-MONO-OFL.txt",
  },
] as const;

const NOTABLE_PACKAGES = [
  {
    name: "caniuse-lite",
    license: "CC-BY-4.0",
    scope: "Build / Server (transitive via Next.js)",
    notes:
      "Browser compatibility dataset by Fyrd (Alexis Deveria) / Can I Use. Credit provided pursuant to Creative Commons Attribution 4.0 International.",
    url: "https://github.com/browserslist/caniuse-lite",
  },
  {
    name: "@pythnetwork/staking-sdk",
    license: "Apache-2.0",
    scope: "Server-only",
    notes:
      "Copyright 2025 Pyth Data Association. License field omitted in package metadata; verified Apache-2.0 from bundled LICENSE file.",
    url: "https://github.com/pyth-network/pyth-crosschain",
  },
  {
    name: "text-encoding-utf-8",
    license: "Unlicense",
    scope: "Server-only (transitive via borsh)",
    notes:
      "Public domain dedication verified from bundled LICENSE.md file.",
    url: "https://www.npmjs.com/package/text-encoding-utf-8",
  },
  {
    name: "@coral-xyz/anchor",
    license: "MIT OR Apache-2.0",
    scope: "Server-only (transitive)",
    notes: "Dual-licensed permissive Solana framework dependency.",
    url: "https://github.com/coral-xyz/anchor",
  },
  {
    name: "pako",
    license: "MIT AND Zlib",
    scope: "Transitive dependency",
    notes: "Compression library redistributed under MIT and Zlib terms.",
    url: "https://github.com/nodeca/pako",
  },
  {
    name: "victory-vendor",
    license: "MIT AND ISC",
    scope: "Client / Charting (transitive via recharts)",
    notes: "Vendored d3 helpers used by Recharts.",
    url: "https://github.com/FormidableLabs/victory-vendor",
  },
  {
    name: "eyes",
    license: "MIT",
    scope: "Transitive dependency",
    notes: "Permissive MIT license.",
    url: "https://www.npmjs.com/package/eyes",
  },
  {
    name: "@vercel/analytics (2.0.1)",
    license: "MIT",
    scope: "Client / Telemetry",
    notes:
      "Cookieless web analytics SDK by Vercel (Copyright (c) 2026 Vercel, Inc.). Verified MIT license from installed package metadata and LICENSE file.",
    url: "https://github.com/vercel/analytics",
  },
] as const;

const SERVER_ONLY_LGPL = [
  {
    name: "rpc-websockets (7.11.0 & nested 9.3.2)",
    license: "LGPL-3.0-only",
    copyright: "Copyright (c) Elpheria j.d.o.o.",
    notes:
      "Direct and transitive (@solana/web3.js) WebSocket RPC dependency executed server-side only (Next.js Server Actions / Convex). Not bundled into client browser JavaScript.",
    url: "https://github.com/elpheria/rpc-websockets",
  },
  {
    name: "sharp (0.34.4) & @img/sharp-libvips-* (1.2.3)",
    license: "Apache-2.0 / LGPL-3.0-or-later",
    copyright: "Lovell Fuller & libvips contributors",
    notes:
      "Transitive optional Next.js server-side image optimization binaries. Not bundled into client browser JavaScript.",
    url: "https://github.com/lovell/sharp",
  },
] as const;

const DATA_ATTRIBUTIONS = [
  {
    name: "GeckoTerminal",
    credit: "Powered by GeckoTerminal",
    href: "https://www.geckoterminal.com/",
    purpose: "Solana $PYTH pool discovery and 24h liquidity/volume metrics.",
  },
  {
    name: "CoinGecko",
    credit: "Spot price via CoinGecko",
    href: "https://www.coingecko.com/",
    purpose: "Browser spot PYTH/USD quote via keyless public API.",
  },
  {
    name: "DexScreener",
    credit: "DexScreener",
    href: "https://dexscreener.com/",
    purpose: "Cross-source Solana $PYTH liquidity pool discovery.",
  },
  {
    name: "DeFiLlama",
    credit: "DeFiLlama",
    href: "https://defillama.com/",
    purpose: "Current, 24h historical, and chart pricing for SOL, PYTH, and EVM native tokens.",
  },
  {
    name: "Helius",
    credit: "Helius",
    href: "https://www.helius.dev/",
    purpose: "Solana RPC infrastructure and raw transaction webhooks.",
  },
  {
    name: "Solscan",
    credit: "Solscan",
    href: "https://solscan.io/",
    purpose:
      "Explorer links and public wallet labels (do not establish beneficial ownership).",
  },
  {
    name: "Jupiter",
    credit: "Jupiter",
    href: "https://jup.ag/",
    purpose: "Recurring (DCA) and trigger order readouts.",
  },
  {
    name: "dRPC",
    credit: "dRPC",
    href: "https://drpc.org/",
    purpose: "EVM JSON-RPC infrastructure for Pyth Entropy event indexing.",
  },
  {
    name: "Pyth Entropy",
    credit: "Pyth Entropy",
    href: "https://entropy-explorer.pyth.network/",
    purpose: "On-chain randomness contract events and Entropy Explorer links.",
  },
  {
    name: "Pyth Network",
    credit: "Pyth Network",
    href: "https://pyth.network/",
    purpose: "Hermes price feeds, Pyth Lazer symbol listings, and forum data.",
  },
] as const;

export default function LicensesPage() {
  return (
    <div className="w-full min-w-0 space-y-10 sm:space-y-14">
      <JsonLd data={buildPageJsonLd("/licenses")} />
      <PageMasthead
        eyebrow="Legal · Attributions"
        title="Third-Party Licenses & Notices."
        description="Open-source software notices, SIL Open Font License 1.1 typography credits, CC-BY-4.0 attribution, data-provider credits, and trademark disclaimers for Sightline."
        right={
          <Badge
            variant="outline"
            className="font-data w-fit rounded-xl border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-3 py-1 text-xs text-[#F3F1EC]"
          >
            Matches THIRD_PARTY_NOTICES.md
          </Badge>
        }
      />

      <section
        id="fonts"
        className="relative overflow-hidden rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.36)] sm:p-8"
      >
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-[#4FD1C5]/65 via-[#E6B85C]/40 to-transparent"
        />
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#4FD1C5]/10 text-[#8CE6DD] ring-1 ring-[#4FD1C5]/20">
            <Type className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#4FD1C5]/80">
              Self-Hosted Typography · SIL OFL 1.1
            </p>
            <h2 className="font-display text-2xl italic text-[#F3F1EC]">
              Webfont notices.
            </h2>
          </div>
        </div>
        <p className="mt-4 max-w-3xl text-sm leading-7 text-[#A6ADBC]">
          Sightline self-hosts three open-source typefaces licensed under the{" "}
          <a
            href="https://openfontlicense.org"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#8CE6DD] underline underline-offset-4 hover:text-[#F3F1EC]"
          >
            SIL Open Font License, Version 1.1
          </a>
          . Full license texts are distributed alongside the font binaries in
          the repository (<span className="font-data text-[#F3F1EC]">app/fonts/*-OFL.txt</span>).
        </p>

        <div className="mt-6 grid gap-4 lg:grid-cols-3">
          {FONTS.map((font) => (
            <article
              key={font.name}
              className="flex flex-col justify-between gap-4 rounded-[22px] border border-[rgba(232,236,244,0.08)] bg-[#1B202A]/60 p-5"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-xl text-[#F3F1EC]">
                    {font.name}
                  </h3>
                  <Badge
                    variant="outline"
                    className="font-data rounded-lg border-[rgba(232,236,244,0.16)] bg-[#151921] text-[10px] text-[#A6ADBC]"
                  >
                    OFL-1.1
                  </Badge>
                </div>
                <p className="font-data text-xs text-[#A6ADBC]">{font.version}</p>
                <p className="text-xs leading-5 text-[#A6ADBC]">
                  {font.copyright}
                </p>
                <p className="text-xs leading-5 text-[#E6B85C]">
                  Reserved Font Name: {font.reserved}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-[rgba(232,236,244,0.08)] pt-3 text-xs">
                <span className="font-data text-[#A6ADBC]">{font.noticeFile}</span>
                <a
                  href={font.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#8CE6DD] hover:text-[#F3F1EC]"
                >
                  Source
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section
        id="packages"
        className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E6B85C]/10 text-[#E6B85C] ring-1 ring-[#E6B85C]/20">
            <Scale className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#E6B85C]/80">
              Software Dependencies
            </p>
            <h2 className="font-display text-2xl italic text-[#F3F1EC]">
              Attribution &amp; notable package notices.
            </h2>
          </div>
        </div>
        <p className="mt-4 max-w-3xl text-sm leading-7 text-[#A6ADBC]">
          Most production dependencies are licensed under permissive terms (MIT,
          Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, or 0BSD). Below are
          packages requiring explicit attribution, carrying dual/compound
          licenses, or missing license metadata in npm lockfiles.
        </p>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {NOTABLE_PACKAGES.map((pkg) => (
            <article
              key={pkg.name}
              className="rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A]/55 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <a
                  href={pkg.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-data inline-flex items-center gap-1.5 text-sm font-medium text-[#F3F1EC] hover:text-[#8CE6DD]"
                >
                  {pkg.name}
                  <ExternalLink className="h-3 w-3 text-[#A6ADBC]" aria-hidden="true" />
                </a>
                <Badge
                  variant="outline"
                  className="font-data rounded-lg border-[rgba(232,236,244,0.16)] bg-[#151921] text-[10px] text-[#8CE6DD]"
                >
                  {pkg.license}
                </Badge>
              </div>
              <p className="font-data mt-1 text-[11px] text-[#A6ADBC]">
                {pkg.scope}
              </p>
              <p className="mt-2 text-xs leading-5 text-[#A6ADBC]">{pkg.notes}</p>
            </article>
          ))}
        </div>
      </section>

      <section
        id="server-only-lgpl"
        className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1B202A] text-[#4FD1C5] ring-1 ring-[#4FD1C5]/20">
            <Server className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#4FD1C5]/80">
              Weak Copyleft · Server-Only
            </p>
            <h2 className="font-display text-2xl italic text-[#F3F1EC]">
              LGPL runtime libraries (not client-bundled).
            </h2>
          </div>
        </div>
        <p className="mt-4 max-w-3xl text-sm leading-7 text-[#A6ADBC]">
          The following LGPL-licensed libraries are unmodified server-side
          dependencies invoked in Node.js or Convex runtime environments and are
          not distributed inside Sightline’s browser JavaScript bundles.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {SERVER_ONLY_LGPL.map((pkg) => (
            <article
              key={pkg.name}
              className="rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A]/55 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <a
                  href={pkg.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-data inline-flex items-center gap-1.5 text-sm font-medium text-[#F3F1EC] hover:text-[#8CE6DD]"
                >
                  {pkg.name}
                  <ExternalLink className="h-3 w-3 text-[#A6ADBC]" aria-hidden="true" />
                </a>
                <Badge
                  variant="outline"
                  className="font-data rounded-lg border-[rgba(232,236,244,0.16)] bg-[#151921] text-[10px] text-[#E6B85C]"
                >
                  {pkg.license}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-[#A6ADBC]">{pkg.copyright}</p>
              <p className="mt-2 text-xs leading-5 text-[#A6ADBC]">{pkg.notes}</p>
            </article>
          ))}
        </div>
      </section>

      <section
        id="data-providers"
        className="rounded-[28px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#1B202A] text-[#E6B85C] ring-1 ring-[#E6B85C]/20">
            <Database className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#E6B85C]/80">
              Data Sources
            </p>
            <h2 className="font-display text-2xl italic text-[#F3F1EC]">
              Upstream API &amp; explorer attributions.
            </h2>
          </div>
        </div>

        <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DATA_ATTRIBUTIONS.map((item) => (
            <li key={item.name}>
              <a
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex h-full flex-col justify-between gap-2 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A]/55 p-4 transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#1B202A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[#F3F1EC]">
                    {item.credit}
                  </span>
                  <ExternalLink
                    className="h-3.5 w-3.5 shrink-0 text-[#A6ADBC] transition-colors group-hover:text-[#4FD1C5]"
                    aria-hidden="true"
                  />
                </div>
                <p className="text-xs leading-5 text-[#A6ADBC]">
                  {item.purpose}
                </p>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section
        id="trademarks"
        className="rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-6 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-8"
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex gap-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1B202A] text-[#4FD1C5] ring-1 ring-[#4FD1C5]/20">
              <Shield className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="max-w-3xl space-y-2">
              <p className="font-data text-[11px] uppercase tracking-[0.26em] text-[#A6ADBC]">
                Trademarks &amp; Assets
              </p>
              <h2 className="font-display text-2xl italic text-[#F3F1EC]">
                Third-party marks &amp; token logos.
              </h2>
              <p className="text-sm leading-7 text-[#A6ADBC]">
                PYTH is a trademark of the Pyth Data Association. All other
                token names, ticker symbols, logos, DEX/protocol names, and
                aggregator or network marks displayed on Sightline — including
                SOL, USDC, USDT, WBTC, WETH, JUP, RAY, ORCA, BONK, WIF, HNT,
                JitoSOL, mSOL, bSOL, cbBTC, PYUSD, USDS, USDG, USD1, C98, PUMP,
                ETH, APE, HYPE, MON, BERA, S, Orca, Raydium, Meteora, Jupiter,
                and referenced EVM network/explorer names — are trademarks or
                registered trademarks of their respective owners and are used
                solely for identification. No endorsement or affiliation is
                implied.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2.5">
            <Link
              href="/terms"
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
            >
              <FileText className="h-4 w-4 text-[#A6ADBC]" aria-hidden="true" />
              Terms
            </Link>
            <Link
              href="/privacy"
              className="inline-flex h-10 items-center justify-center rounded-xl border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-4 text-sm font-medium text-[#F3F1EC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
            >
              Privacy
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
