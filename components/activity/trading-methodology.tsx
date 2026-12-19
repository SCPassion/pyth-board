const inlineCodeClass =
  "rounded border border-[rgba(232,236,244,0.12)] bg-[#232936] px-1.5 py-0.5 font-data text-[11px] text-[#F3F1EC]";

const extLinkClass =
  "text-[#8CE6DD] underline decoration-[#4FD1C5]/40 underline-offset-2 transition-colors hover:text-[#4FD1C5]";

const kindCodeClass = {
  BUY: "rounded border border-[#4FD1C5]/35 bg-[#4FD1C5]/14 px-1.5 py-0.5 font-data text-[10px] font-medium text-[#8CE6DD]",
  SELL: "rounded border border-[#FB7185]/35 bg-[#FB7185]/14 px-1.5 py-0.5 font-data text-[10px] font-medium text-[#FDA4AF]",
  ARB: "rounded border border-[#94A3B8]/35 bg-[#94A3B8]/14 px-1.5 py-0.5 font-data text-[10px] font-medium text-[#F3F1EC]",
  INTERMEDIATE:
    "rounded border border-[#94A3B8]/35 bg-[#94A3B8]/14 px-1.5 py-0.5 font-data text-[10px] font-medium text-[#A6ADBC]",
} as const;

export function TradingMethodology() {
  return (
    <details
      id="activity-methodology"
      className="group overflow-hidden rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921]"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-5 transition-colors hover:bg-[#1B202A]/60 focus-visible:outline-2 focus-visible:outline-[#4FD1C5] sm:px-6">
        <span>
          <span className="font-data text-[10px] uppercase tracking-[0.22em] text-[#4FD1C5]/80">
            Methodology
          </span>
          <span className="mt-1 block font-display text-xl italic text-[#F3F1EC] sm:text-2xl">
            How $PYTH Solana trades are tracked
          </span>
        </span>
        <span
          aria-hidden
          className="text-xl text-[#6E7687] transition-transform group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="space-y-5 border-t border-[rgba(232,236,244,0.08)] px-5 py-5 text-sm leading-relaxed text-[#A6ADBC] sm:px-6 sm:py-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-2">
            <h3 className="font-medium text-[#4FD1C5]">
              1. Multi-source pool &amp; PYTH vault discovery
            </h3>
            <p>
              Every 6 hours, the backend discovers up to 30 top active Solana
              $PYTH liquidity pools across{" "}
              <a
                href="https://www.geckoterminal.com/"
                target="_blank"
                rel="noopener noreferrer"
                className={extLinkClass}
              >
                GeckoTerminal
              </a>{" "}
              and{" "}
              <a
                href="https://dexscreener.com/"
                target="_blank"
                rel="noopener noreferrer"
                className={extLinkClass}
              >
                DexScreener
              </a>{" "}
              (covering Orca Whirlpool, Raydium CLMM/CPMM/AMM, Meteora
              DLMM/Pools/DAMM v2, and emerging venues), resolves each
              pool&apos;s on-chain PYTH vault token accounts in a batched RPC
              call, and applies 4-cycle (24h) hysteresis (or immediate exit on
              verified zero-PYTH vaults) to prevent pool flapping. Whenever
              active vaults change, the{" "}
              <a
                href="https://www.helius.dev/"
                target="_blank"
                rel="noopener noreferrer"
                className={extLinkClass}
              >
                Helius
              </a>{" "}
              Raw Webhook watch list is auto-synced via diff-only update.
            </p>
          </section>
          <section className="space-y-2">
            <h3 className="font-medium text-[#E6B85C]">
              2. Finalized Helius RPC &amp; Raw Webhook push + 60m/120m
              reconciliation
            </h3>
            <p>
              Finalized Solana transactions touching any tracked PYTH vault are
              pushed by{" "}
              <a
                href="https://www.helius.dev/"
                target="_blank"
                rel="noopener noreferrer"
                className={extLinkClass}
              >
                Helius
              </a>{" "}
              Raw Webhooks (and verified against finalized Helius RPC state) to
              Convex in real time (~1–2 seconds), updating the live trade tape,
              KPIs, flow chart, and participant breakdowns simultaneously. Each
              event is normalized in-memory (flattening lookup-table addresses
              and instruction program IDs) and classified from actual SPL token
              and native SOL balance deltas without extra{" "}
              <code className={inlineCodeClass}>getTransaction</code> RPC calls.
              As a completeness safety net, Convex reconciles Tier-1 pools (top
              3) every 60 minutes (hourly) and Tier-2 pools (#4–#30) every 120
              minutes (2-hour cadence), fetching only signatures missed by
              webhook delivery.
            </p>
          </section>
        </div>
        <div className="grid gap-4 border-t border-[rgba(232,236,244,0.08)] pt-4 text-xs leading-relaxed text-[#6E7687] md:grid-cols-2">
          <p>
            <strong className="text-[#F3F1EC]">Directional vs. Arb/Routed:</strong>{" "}
            <code className={kindCodeClass.BUY}>BUY</code> and{" "}
            <code className={kindCodeClass.SELL}>SELL</code> require a non-pool
            wallet to exchange PYTH against an opposing asset, including Jupiter
            DCA, Recurring, Limit, and Trigger fills attributed to the user
            wallet rather than the keeper or order PDA. Same-direction LP
            deposits/withdrawals and plain wallet transfers are ignored. Atomic
            arbitrage (<code className={kindCodeClass.ARB}>ARB</code>) and
            multi-hop intermediate routing through PYTH (
            <code className={kindCodeClass.INTERMEDIATE}>INTERMEDIATE</code>)
            are tagged separately so directional buy/sell totals stay clean.
          </p>
          <p>
            <strong className="text-[#F3F1EC]">
              USD Valuation, Live Overlay &amp; Tiered Retention:
            </strong>{" "}
            Trades against USDC, USDT, PYUSD, USDG, USDS, or USD1 are valued
            directly from the stablecoin leg; SOL pairs use live SOL spot
            pricing and other SPL pairs fall back to live PYTH spot pricing
            from{" "}
            <a
              href="https://defillama.com/"
              target="_blank"
              rel="noopener noreferrer"
              className={extLinkClass}
            >
              DeFiLlama
            </a>{" "}
            (<code className={inlineCodeClass}>coins.llama.fi</code>) at
            ingestion time, with a cached last-known-good spot price fallback if
            live feeds are briefly unavailable. A 30-minute incremental rollup job
            folds indexed trades into hourly volume/venue/router buckets and
            daily trader buckets, refreshing short-window (1h/6h/12h/24h)
            summary caches every 30 minutes and long-window (7d/30d/all) summary
            caches every 2 hours (with 2h computed on demand), alongside the
            60m/120m reconciliation safety net. A unified dashboard summary query
            overlays newly arrived trades since the latest rollup creation-time
            watermark in real time (~1–2s) with zero double-counting, while a
            dedicated <code className={inlineCodeClass}>$100+</code> whale trade
            index powers instant large-trade filtering. Rollups are retained
            indefinitely while individual raw trade rows are kept for 3 days and
            $100+ whale trade rows are kept for 7 days via a daily pruning job.
            Wallet labels are Solscan public attributions and do not establish
            beneficial ownership.
          </p>
        </div>
      </div>
    </details>
  );
}
