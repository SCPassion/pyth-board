export function TradingMethodology() {
  return (
    <details
      id="activity-methodology"
      className="group overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025]"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-5 focus-visible:outline-2 focus-visible:outline-cyan-300 sm:px-6">
        <span>
          <span className="font-data text-[10px] uppercase tracking-[0.22em] text-cyan-300/75">
            Methodology
          </span>
          <span className="mt-1 block font-display text-xl italic text-white sm:text-2xl">
            How $PYTH Solana trades are tracked
          </span>
        </span>
        <span
          aria-hidden
          className="text-xl text-white/45 transition-transform group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="space-y-5 border-t border-white/10 px-5 py-5 text-sm leading-relaxed text-white/70 sm:px-6 sm:py-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-2">
            <h3 className="font-medium text-cyan-200">
              1. Automatic pool-vault discovery
            </h3>
            <p>
              Every 6 hours, the backend discovers the top active Solana $PYTH
              liquidity pools (Orca Whirlpool, Raydium CLMM/CPMM/AMM, Meteora
              DLMM/DYN, and more) and resolves each pool&apos;s on-chain PYTH
              vault accounts via Helius RPC. Watching pools directly captures
              swaps regardless of whether they used Jupiter, Titan, OKX, DFlow,
              or a direct DEX call.
            </p>
          </section>
          <section className="space-y-2">
            <h3 className="font-medium text-violet-200">
              2. Finalized cursor polling, locking &amp; balance-delta classification
            </h3>
            <p>
              Every 3 minutes for the top 3 Tier-1 pools (and every 15 minutes
              for Tier-2 pools), Convex acquires an atomic in-flight sync lock
              and polls Helius RPC (`getSignaturesForAddress` + batched
              `getTransaction`) at finalized commitment from each pool&apos;s
              last processed signature, deduplicating multi-pool transactions in
              a single pass and advancing cursors monotonically only after every
              queued transaction parses cleanly. Each transaction is classified
              from actual SPL token and native SOL balance deltas rather than
              fragile instruction-specific decoders.
            </p>
          </section>
        </div>
        <div className="grid gap-4 border-t border-white/10 pt-4 text-xs leading-relaxed text-white/60 md:grid-cols-2">
          <p>
            <strong className="text-white/85">Directional vs. Arb/Routed:</strong>{" "}
            `BUY` and `SELL` require a non-pool wallet to exchange PYTH against an
            opposing asset, including Jupiter DCA, Recurring, Limit, and Trigger
            fills attributed to the user wallet rather than the keeper or order
            PDA. Same-direction LP deposits/withdrawals and plain wallet
            transfers are ignored. Atomic arbitrage (`ARB`) and multi-hop
            intermediate routing through PYTH (`INTERMEDIATE`) are tagged
            separately so directional buy/sell totals stay clean.
          </p>
          <p>
            <strong className="text-white/85">
              USD Valuation, Rollups &amp; Retention:
            </strong>{" "}
            Trades against USDC, USDT, PYUSD, or USDG are valued directly from
            the stablecoin leg; SOL pairs use live SOL spot pricing; other SPL
            pairs fall back to live PYTH spot pricing at ingestion time, with a
            cached last-known-good spot price fallback if live feeds are briefly
            unavailable. Hourly volume, venue, and router rollups plus daily
            trader rollups are kept indefinitely so multi-day and all-time
            breakdowns stay exact, while individual raw trade rows are retained
            for 14 days via a daily pruning job. History begins when tracking
            started without backfilling older weeks.
          </p>
        </div>
      </div>
    </details>
  );
}
