import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  LiveRoutingConduit,
  type LiveRoutingConduitProps,
} from "../../components/activity/live-routing-conduit";
import type {
  LiveArrivalEvent,
  LiveTradeRow,
} from "../../lib/trading/live-stream";

const SYMBOL_MINTS: Record<string, string> = {
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  SOL: "So11111111111111111111111111111111111111112",
  USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  JitoSOL: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
  JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
};

function makeTrade(overrides: Partial<LiveTradeRow> = {}): LiveTradeRow {
  const symbol = overrides.counterSymbol ?? "USDC";
  const inferredMint =
    overrides.counterMint ??
    SYMBOL_MINTS[symbol] ??
    `mint-${symbol}`;
  return {
    _id: "trade-1",
    signature: "sig1111111111111111111111111111111111111111",
    slot: 312_000_001,
    blockTime: 1_750_100_000_000,
    kind: "BUY",
    pythAmountRaw: "1000000000",
    pythAmount: 1_000,
    counterMint: inferredMint,
    counterSymbol: symbol,
    counterAmountRaw: "120000000",
    counterAmount: 120,
    counterDecimals: 6,
    usdValue: 120,
    priceUsd: 0.12,
    trader: "5yF2w9W1v2h7g4m3k8p9q1r2s3t4u5v6w7x8y9z1A2B3",
    feePayer: "5yF2w9W1v2h7g4m3k8p9q1r2s3t4u5v6w7x8y9z1A2B3",
    dex: "Orca Whirlpool",
    router: "Jupiter",
    poolAddress: "pool111111111111111111111111111111111111111",
    _creationTime: 1_750_100_001_200,
    ...overrides,
  };
}

function makeEvent(
  overrides: Partial<LiveArrivalEvent> = {},
  tradeOverrides: Partial<LiveTradeRow> = {},
): LiveArrivalEvent {
  const trade = makeTrade(tradeOverrides);
  return {
    id: trade._id,
    trade,
    arrivedAt: 1_750_100_001_500,
    ingestLagMs: 1_200,
    isWhale: (trade.usdValue ?? 0) >= 1_000,
    knownWalletLabel: null,
    isSimulated: Boolean(trade.isSimulated),
    staggerDelayMs: 0,
    ...overrides,
  };
}

function baseProps(
  overrides: Partial<LiveRoutingConduitProps> = {},
): LiveRoutingConduitProps {
  return {
    trades: [
      makeTrade({
        _id: "t1",
        counterSymbol: "USDC",
        router: "Jupiter",
        dex: "Orca Whirlpool",
        pythAmount: 2_500,
      }),
      makeTrade({
        _id: "t2",
        kind: "SELL",
        counterSymbol: "SOL",
        router: "OKX DEX",
        dex: "Meteora DLMM",
        pythAmount: 1_500,
      }),
    ],
    venues: [
      {
        name: "Orca Whirlpool",
        pythVolume: 25_000,
        usdVolume: 3_000,
        tradeCount: 12,
      },
      {
        name: "Meteora DLMM",
        pythVolume: 15_000,
        usdVolume: 1_800,
        tradeCount: 8,
      },
    ],
    routers: [
      {
        name: "Jupiter",
        pythVolume: 30_000,
        usdVolume: 3_600,
        tradeCount: 15,
      },
      {
        name: "OKX DEX",
        pythVolume: 10_000,
        usdVolume: 1_200,
        tradeCount: 5,
      },
    ],
    latestPriceUsd: 0.1234,
    recentArrivals: [],
    latestEvents: [],
    sessionDeltaPyth: 0,
    sessionCount: 0,
    lastNotableFlow: null,
    activeDexFilter: "",
    onSelectDex: () => {},
    isTabVisible: true,
    showSimControls: false,
    simMode: null,
    onTriggerSim: () => {},
    onStopSim: () => {},
    ...overrides,
  };
}

describe("LiveRoutingConduit", () => {
  it("renders 4-column routing stages, active DEX filter state, and empty arrival prompt", () => {
    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({ activeDexFilter: "Orca Whirlpool" })}
      />,
    );

    expect(html).toContain("Live $PYTH Swap Routes");
    expect(html).toContain("Token → Router → Pool → $PYTH");
    expect(html).toContain("Token");
    expect(html).toContain("Router");
    expect(html).toContain("Pool");
    expect(html).toContain("(filters tape)");
    expect(html).toContain("Recent live swaps");
    expect(html).toContain("md:justify-between");
    expect(html).toContain("z-20");
    expect(html).toContain("$PYTH");
    expect(html).toContain("$0.1234");
    expect(html).toContain("USDC");
    expect(html).toContain("SOL");
    expect(html).toContain('alt="USDC"');
    expect(html).toContain('alt="SOL"');
    expect(html).toContain('alt="PYTH"');
    expect(html).toContain("Jupiter");
    expect(html).toContain("OKX DEX");
    expect(html).toContain("Orca Whirlpool");
    expect(html).toContain("Meteora DLMM");
    expect(html).toContain("DEX: Orca Whirlpool");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Awaiting live swaps…");
    expect(html).not.toContain("Live burst simulator");
  });

  it("buckets overflow counter assets and routers into an Other node", () => {
    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          trades: [
            makeTrade({ _id: "c1", counterSymbol: "USDC", pythAmount: 5_000 }),
            makeTrade({ _id: "c2", counterSymbol: "SOL", pythAmount: 4_000 }),
            makeTrade({ _id: "c3", counterSymbol: "USDT", pythAmount: 3_000 }),
            makeTrade({
              _id: "c4",
              counterSymbol: "JitoSOL",
              pythAmount: 2_000,
            }),
            makeTrade({ _id: "c5", counterSymbol: "JUP", pythAmount: 1_000 }),
          ],
          routers: [
            { name: "Jupiter", pythVolume: 5_000, usdVolume: 600, tradeCount: 5 },
            { name: "Titan", pythVolume: 4_000, usdVolume: 480, tradeCount: 4 },
            { name: "OKX DEX", pythVolume: 3_000, usdVolume: 360, tradeCount: 3 },
            { name: "DFlow", pythVolume: 2_000, usdVolume: 240, tradeCount: 2 },
            { name: "Direct", pythVolume: 1_000, usdVolume: 120, tradeCount: 1 },
          ],
        })}
      />,
    );

    expect(html).toContain("Other");
    expect(html).not.toContain('alt="Other"');
    expect(html).not.toContain('alt="JUP"');
    expect(html).toContain("USDC");
    expect(html).toContain("Jupiter");
  });

  it("renders discrete arrival pips, session delta, and last notable flow chip", () => {
    const arrivals: LiveArrivalEvent[] = [
      makeEvent(
        { id: "ev-buy", isWhale: false },
        { _id: "ev-buy", kind: "BUY", usdValue: 250, pythAmount: 2_000 },
      ),
      makeEvent(
        { id: "ev-sell", isWhale: false },
        { _id: "ev-sell", kind: "SELL", usdValue: 180, pythAmount: 1_500 },
      ),
      makeEvent(
        {
          id: "ev-whale",
          isWhale: true,
          knownWalletLabel: "Pythian Council Ops",
        },
        { _id: "ev-whale", kind: "BUY", usdValue: 14_200, pythAmount: 118_000 },
      ),
      makeEvent(
        { id: "ev-arb", isWhale: false },
        { _id: "ev-arb", kind: "ARB", usdValue: 90, pythAmount: 750 },
      ),
    ];

    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          recentArrivals: arrivals,
          sessionCount: 4,
          sessionDeltaPyth: 118_500,
          lastNotableFlow: {
            id: "ev-whale",
            kind: "BUY",
            usdValue: 14_200,
            pythAmount: 118_000,
            trader: "5yF2w9W1v2h7g4m3k8p9q1r2s3t4u5v6w7x8y9z1A2B3",
            knownWalletLabel: "Pythian Council Ops",
            dex: "Orca Whirlpool",
            router: "Jupiter",
            arrivedAt: 1_750_100_001_500,
            isSimulated: false,
          },
        })}
      />,
    );

    expect(html).toContain('aria-label="Last 4 live swap arrivals"');
    expect(html).toContain("bg-[#4FD1C5]/85");
    expect(html).toContain("bg-[#FB7185]/85");
    expect(html).toContain("bg-[#E6B85C]");
    expect(html).toContain("bg-[#94A3B8]/70");
    expect(html).toContain("4 live");
    expect(html).toContain("+118.5K PYTH");
    expect(html).toContain("Pythian Council Ops");
    expect(html).toContain("$14.2K");
  });

  it("renders only the SIM indicator pill (no duplicate simulator button bar) when simMode is active", () => {
    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          showSimControls: true,
          simMode: "burst",
        })}
      />,
    );

    expect(html).not.toContain("Live burst simulator");
    expect(html).not.toContain(">Quiet</button>");
    expect(html).not.toContain(">Burst</button>");
    expect(html).not.toContain(">Whale</button>");
    expect(html).not.toContain(">Stop</button>");
    expect(html).toContain("SIM");
  });

  it("renders header and notable-flow SIM badges for single injected simulated swaps (simMode === null)", () => {
    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          simMode: null,
          hasSimulatedTrades: true,
          lastNotableFlow: {
            id: "sim-99",
            kind: "BUY",
            usdValue: 5_000,
            pythAmount: 40_000,
            trader: "44P5Ct5JkPz76Rs2K6juC65zXMpFRDrHatxcASJ4Dyra",
            knownWalletLabel: "Wintermute",
            dex: "Orca Whirlpool",
            router: "Jupiter",
            arrivedAt: 1_750_100_001_500,
            isSimulated: true,
          },
        })}
      />,
    );

    const simMatches = html.match(/>SIM</g) ?? [];
    // Header SIM pill + desktop notable-flow SIM pill + mobile notable-flow SIM pill
    expect(simMatches.length).toBeGreaterThanOrEqual(3);
  });

  it("does not render SIM badge on non-simulated notable flow when simMode is null", () => {
    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          simMode: null,
          hasSimulatedTrades: false,
          lastNotableFlow: {
            id: "real-1",
            kind: "BUY",
            usdValue: 5_000,
            pythAmount: 40_000,
            trader: "5yF2w9W1v2h7g4m3k8p9q1r2s3t4u5v6w7x8y9z1A2B3",
            knownWalletLabel: null,
            dex: "Orca Whirlpool",
            router: "Jupiter",
            arrivedAt: 1_750_100_001_500,
            isSimulated: false,
          },
        })}
      />,
    );

    expect(html).not.toContain(">SIM<");
  });

  it("renders graceful placeholder nodes when trades and venues are empty", () => {
    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          trades: [],
          venues: [],
          routers: [],
          latestPriceUsd: null,
        })}
      />,
    );

    expect(html).toContain("Live $PYTH Swap Routes");
    expect(html).toContain("Orca Whirlpool");
    expect(html).toContain("Jupiter");
    expect(html).toContain("USDC");
  });

  it("renders plain-English 1-line route callouts for BUY, SELL, and ARB swaps", () => {
    const buyHtml = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          recentArrivals: [
            makeEvent(
              { id: "callout-buy", isWhale: false },
              {
                _id: "callout-buy",
                kind: "BUY",
                usdValue: 420,
                counterSymbol: "USDC",
                router: "Jupiter",
                dex: "Orca Whirlpool",
              },
            ),
          ],
        })}
      />,
    );
    expect(buyHtml).toContain("conduit-route-callout");
    expect(buyHtml).toContain("BUY $420 · USDC → Jupiter → Orca Whirlpool → $PYTH");

    const sellHtml = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          recentArrivals: [
            makeEvent(
              { id: "callout-sell", isWhale: true },
              {
                _id: "callout-sell",
                kind: "SELL",
                usdValue: 1_800,
                counterSymbol: "SOL",
                router: "Direct",
                dex: "Raydium CLMM",
              },
            ),
          ],
        })}
      />,
    );
    expect(sellHtml).toContain("SELL $1.8K · $PYTH → Raydium CLMM → Direct → SOL");

    const arbHtml = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          recentArrivals: [
            makeEvent(
              { id: "callout-arb", isWhale: false },
              {
                _id: "callout-arb",
                kind: "ARB",
                usdValue: 310,
                router: "Jupiter",
                dex: "Meteora DLMM",
              },
            ),
          ],
        })}
      />,
    );
    expect(arbHtml).toContain("ARB $310 · Jupiter ↔ Meteora DLMM");
  });

  it("resolves legacy truncated mint symbols like pump…9Dfn to PUMP with its icon", () => {
    const html = renderToStaticMarkup(
      <LiveRoutingConduit
        {...baseProps({
          trades: [
            makeTrade({
              _id: "pump-1",
              counterMint: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
              counterSymbol: "pump…9Dfn",
              pythAmount: 4_000,
            }),
          ],
        })}
      />,
    );

    expect(html).toContain("PUMP");
    expect(html).toContain('alt="PUMP"');
    expect(html).not.toContain("pump…9Dfn");
  });
});
