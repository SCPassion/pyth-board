"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, WalletCards } from "lucide-react";
import { PortfolioSummary } from "@/components/portfolio-summary";
import { MetricCards } from "@/components/metric-cards";
import { PageMasthead } from "@/components/page-masthead";
import { SectionRule } from "@/components/section-rule";
import { JsonLd } from "@/components/json-ld";
import { useWalletInfosStore } from "@/store/store";
import { usePythPrice } from "@/hooks/use-pyth-price";
import { usePythPriceHistory } from "@/hooks/use-pyth-price-history";
import { getGovernancePortfolioTotal } from "@/lib/wallet-storage";
import { getPriceChange } from "@/lib/pyth-price-history";
import { buildPageJsonLd } from "@/lib/seo";
import { DashboardProtocolCharts } from "@/components/dashboard-protocol-charts";

function AddWalletPrompt() {
  return (
    <div className="flex flex-col gap-5 rounded-[28px] border border-[rgba(232,236,244,0.12)] bg-[linear-gradient(135deg,rgba(230,184,92,0.13)_0%,#151921_48%,rgba(79,209,197,0.13)_100%)] p-6 shadow-[0_24px_60px_rgba(4,6,10,0.4)] sm:flex-row sm:items-center sm:justify-between sm:p-7">
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#1B202A] ring-1 ring-[#E6B85C]/25">
          <WalletCards className="h-5 w-5 text-[#E6B85C]" aria-hidden />
        </div>
        <div className="min-w-0 space-y-1">
          <p className="font-display text-xl text-[#F3F1EC] sm:text-2xl">
            Track your governance stake
          </p>
          <p className="max-w-xl text-sm leading-relaxed text-[#A6ADBC]">
            Add a Solana wallet to see its active, warming-up and unstaking
            PYTH, and what it&apos;s worth at the current price. Wallets are
            saved only in this browser.
          </p>
        </div>
      </div>
      <Link
        href="/wallets"
        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-[#E6B85C] px-5 py-3 text-sm font-semibold text-[#0B0D11] shadow-[0_1px_0_rgba(255,255,255,0.22)_inset] transition-colors hover:bg-[#F5D58E] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4FD1C5]"
      >
        Add a wallet <ArrowUpRight className="h-4 w-4" aria-hidden />
      </Link>
    </div>
  );
}

export default function Dashboard() {
  const { wallets } = useWalletInfosStore();
  const livePythPrice = usePythPrice();
  const { history: priceHistory, isRateLimited } = usePythPriceHistory();
  // CoinGecko's live quote is often rate-limited in the browser; fall back to
  // the latest hourly point from the server-fetched 24h history.
  const pythPrice = livePythPrice ?? priceHistory.at(-1)?.price ?? null;

  const totalStaked = getGovernancePortfolioTotal(wallets);
  const priceChange = getPriceChange(priceHistory, livePythPrice);

  const connectedWallets = wallets.length;
  const hasWallets = connectedWallets > 0;

  const protocolOverview = <DashboardProtocolCharts />;

  return (
    <div className="w-full min-w-0 space-y-16 sm:space-y-20">
      <JsonLd data={buildPageJsonLd("/")} />
      <PageMasthead
        eyebrow={
          hasWallets
            ? "Sightline · Portfolio Overview"
            : "Sightline · Independent Pyth Analytics"
        }
        title={
          hasWallets ? (
            <>
              Your PYTH governance stake, <em>in one place.</em>
            </>
          ) : (
            <>
              Pyth Network, <em>at a glance.</em>
            </>
          )
        }
        description={
          hasWallets
            ? "Sightline tracks your PYTH governance balances across wallets — active stake, warmup, unstaking, and current market value — alongside live Pyth Network telemetry."
            : "Sightline is an independent analytics terminal for Pyth Network — tracking price feed growth, on-chain PYTH buybacks, protocol revenue, Solana DEX activity, Pyth Entropy randomness, and your governance stake."
        }
        right={
          <Link
            href="/about"
            title="Independent community dashboard — view disclosures"
            className="inline-flex items-center gap-2 rounded-full border border-[rgba(232,236,244,0.12)] bg-[#151921] px-3.5 py-1.5 text-xs text-[#F3F1EC] transition-colors hover:border-[#E6B85C]/45 hover:bg-[#1B202A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]"
          >
            <Image
              src="/pyth.svg"
              width={16}
              height={16}
              alt=""
              className="h-4 w-4 shrink-0"
            />
            <span>Pyth Network</span>
            <span aria-hidden className="text-[#6E7687]">
              ·
            </span>
            <span className="font-data text-[10px] uppercase tracking-[0.14em] text-[#E6B85C]">
              Unofficial
            </span>
          </Link>
        }
      />

      {hasWallets ? (
        <section className="space-y-7">
          <SectionRule
            index="01"
            title="Portfolio Summary"
            description={`${connectedWallets} tracked wallet${connectedWallets === 1 ? "" : "s"} · ${totalStaked === null ? "Balances unavailable" : `${totalStaked.toLocaleString("en-US", { maximumFractionDigits: 0 })} PYTH in governance`}`}
          />
          <PortfolioSummary
            connectedWallets={connectedWallets}
            totalStaked={totalStaked}
            pythPrice={pythPrice}
            pythPrice24hAgo={priceChange?.startPrice ?? null}
          />
        </section>
      ) : (
        <section className="space-y-7">
          <SectionRule
            index="01"
            title="Protocol Overview"
            description="Price feeds, on-chain buybacks, reported revenue, Solana DEX trading activity, and Pyth Entropy, at a glance."
          />
          {protocolOverview}
        </section>
      )}

      <section className="space-y-7">
        <SectionRule
          index="02"
          title="Market Metrics"
          description={
            hasWallets
              ? "Live PYTH price and wallet spread."
              : "Live PYTH price and its last 24 hours."
          }
        />
        <MetricCards
          pythPrice={pythPrice}
          totalStaked={totalStaked}
          priceHistory={priceHistory}
          isRateLimited={isRateLimited}
          priceChange={priceChange}
        />
      </section>

      {hasWallets ? (
        <section className="space-y-7">
          <SectionRule
            index="03"
            title="Protocol Overview"
            description="Price feeds, on-chain buybacks, reported revenue, Solana DEX trading activity, and Pyth Entropy, at a glance."
          />
          {protocolOverview}
        </section>
      ) : (
        <section className="space-y-7">
          <SectionRule
            index="03"
            title="Your Portfolio"
            description="No wallets tracked yet."
          />
          <AddWalletPrompt />
        </section>
      )}
    </div>
  );
}
