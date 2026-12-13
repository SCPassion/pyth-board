import { USDC_MINT, USDT_MINT, WSOL_MINT } from "./constants";
import { KNOWN_WALLETS } from "./known-wallets";
import type { LiveTradeRow } from "./live-stream";
import type { TradeKind } from "./types";

export type SimPreset = "quiet" | "burst" | "whale";

export interface CreateSimulatedBatchOptions {
  seqStart: number;
  nowMs: number;
  baseSlot?: number;
  basePriceUsd?: number;
}

export interface CreateSimulatedSwapOptions {
  seq: number;
  nowMs: number;
  baseSlot?: number;
  basePriceUsd?: number;
}

const SIM_VENUES = [
  "Orca Whirlpool",
  "Meteora DLMM",
  "Raydium CLMM",
  "Phoenix",
] as const;

const SIM_ROUTERS = ["Jupiter", "Direct", "OKX DEX", "Titan"] as const;

const SIM_COUNTERS = [
  { symbol: "USDC", mint: USDC_MINT, decimals: 6, usdPerUnit: 1 },
  { symbol: "SOL", mint: WSOL_MINT, decimals: 9, usdPerUnit: 180 },
  { symbol: "USDT", mint: USDT_MINT, decimals: 6, usdPerUnit: 1 },
] as const;

const SIM_POOLS: Record<(typeof SIM_VENUES)[number], string> = {
  "Orca Whirlpool": "5vH1n2pQ3rT4uV5wX6yZ7aB8cD9eF1gH2iJ3kL4mN5oP",
  "Meteora DLMM": "7mK8nL9pQ1rS2tU3vW4xY5zA6bC7dE8fG9hJ1kL2mN3pQ",
  "Raydium CLMM": "3pQ4rS5tU6vW7xY8zA9bC1dE2fG3hJ4kL5mN6oP7qR8sT",
  Phoenix: "9xT1uV2wX3yZ4aB5cD6eF7gH8iJ9kL1mN2oP3qR4sT5uV",
};

const SIM_WALLETS = [
  "6xQ9mKpR2wL4vN8sT3bY7cF1hJ5dG9zA4eW2uV8nM3kP1",
  "4nD7sVbW1qX8yZ2aC5eR9tY3uI6oP4mN7kL1jH8gF5dS2",
  "8wP3zXcV5bN7mK9jL2hG4fD6sA1qW3eR5tY7uI9oP2aS4",
  "2vB6nM8kL4jH9gF1dS3aQ5wE7rT9yU2iO4pL6kJ8hG1fD",
] as const;

const KNOWN_WALLET_ADDRESSES = Array.from(KNOWN_WALLETS.keys());

function pseudoRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function toRawAmount(amount: number, decimals: number): string {
  return String(Math.max(1, Math.round(amount * 10 ** decimals)));
}

function makeSimulatedSignature(seq: number): string {
  const suffix = seq.toString(36).padStart(6, "0");
  return `simSig${suffix}PythBoardSolanaDexLiveStreamVerify000000000000000000000`;
}

function buildSimulatedTrade(params: {
  seq: number;
  nowMs: number;
  slot: number;
  basePriceUsd: number;
  kind: TradeKind;
  usdTarget: number;
  useKnownWallet: boolean;
  dexOverride?: (typeof SIM_VENUES)[number];
  routerOverride?: (typeof SIM_ROUTERS)[number];
  counterOverride?: (typeof SIM_COUNTERS)[number];
}): LiveTradeRow {
  const {
    seq,
    nowMs,
    slot,
    basePriceUsd,
    kind,
    usdTarget,
    useKnownWallet,
    dexOverride,
    routerOverride,
    counterOverride,
  } = params;
  const r1 = pseudoRand(seq);
  const r2 = pseudoRand(seq + 17);
  const r3 = pseudoRand(seq + 53);

  const dex =
    dexOverride ??
    SIM_VENUES[Math.floor(r1 * SIM_VENUES.length) % SIM_VENUES.length];
  const router =
    routerOverride ??
    (dex === "Phoenix" && r2 < 0.5
      ? "Direct"
      : SIM_ROUTERS[Math.floor(r2 * SIM_ROUTERS.length) % SIM_ROUTERS.length]);
  const counter =
    counterOverride ??
    SIM_COUNTERS[Math.floor(r3 * SIM_COUNTERS.length) % SIM_COUNTERS.length];

  const priceJitter = 1 + (pseudoRand(seq + 91) - 0.5) * 0.008;
  const priceUsd = Number((basePriceUsd * priceJitter).toFixed(6));
  const usdValue = Number(usdTarget.toFixed(2));
  const pythAmount = Number((usdValue / priceUsd).toFixed(4));
  const counterAmount = Number((usdValue / counter.usdPerUnit).toFixed(6));

  const trader =
    useKnownWallet && KNOWN_WALLET_ADDRESSES.length > 0
      ? KNOWN_WALLET_ADDRESSES[seq % KNOWN_WALLET_ADDRESSES.length]
      : SIM_WALLETS[seq % SIM_WALLETS.length];

  const lagMs = 800 + Math.floor(pseudoRand(seq + 131) * 1_101); // 800..1900ms

  return {
    _id: `sim-${seq}`,
    signature: makeSimulatedSignature(seq),
    slot,
    blockTime: nowMs - lagMs,
    _creationTime: nowMs,
    kind,
    pythAmountRaw: toRawAmount(pythAmount, 6),
    pythAmount,
    counterMint: counter.mint,
    counterSymbol: counter.symbol,
    counterAmountRaw: toRawAmount(counterAmount, counter.decimals),
    counterAmount,
    counterDecimals: counter.decimals,
    usdValue,
    priceUsd,
    trader,
    feePayer: trader,
    dex,
    router,
    poolAddress: SIM_POOLS[dex],
    isSimulated: true,
  };
}

export function createSimulatedSwap(
  side: "BUY" | "SELL",
  opts: CreateSimulatedSwapOptions,
): LiveTradeRow {
  const baseSlot = opts.baseSlot ?? 320_000_000;
  const basePriceUsd =
    opts.basePriceUsd && opts.basePriceUsd > 0 ? opts.basePriceUsd : 0.14;
  const usdTarget = 240 + pseudoRand(opts.seq + 7) * 640;

  return buildSimulatedTrade({
    seq: opts.seq,
    nowMs: opts.nowMs,
    slot: baseSlot + 1,
    basePriceUsd,
    kind: side,
    usdTarget,
    useKnownWallet: false,
    dexOverride: SIM_VENUES[opts.seq % SIM_VENUES.length],
    routerOverride: SIM_ROUTERS[opts.seq % SIM_ROUTERS.length],
    counterOverride: SIM_COUNTERS[opts.seq % SIM_COUNTERS.length],
  });
}

export function createSimulatedBatch(
  preset: SimPreset,
  opts: CreateSimulatedBatchOptions,
): LiveTradeRow[] {
  const baseSlot = opts.baseSlot ?? 320_000_000;
  const basePriceUsd =
    opts.basePriceUsd && opts.basePriceUsd > 0 ? opts.basePriceUsd : 0.14;

  if (preset === "quiet") {
    const seq = opts.seqStart;
    const quietVenues = [
      "Orca Whirlpool",
      "Raydium CLMM",
      "Meteora DLMM",
    ] as const;
    const quietRouters = ["Jupiter", "Direct", "OKX DEX"] as const;
    const kind: TradeKind = seq % 2 === 0 ? "BUY" : "SELL";
    const usdTarget = 65 + pseudoRand(seq + 9) * 380;
    return [
      buildSimulatedTrade({
        seq,
        nowMs: opts.nowMs,
        slot: baseSlot + 1,
        basePriceUsd,
        kind,
        usdTarget,
        useKnownWallet: false,
        dexOverride: quietVenues[seq % quietVenues.length],
        routerOverride: quietRouters[Math.floor(seq / 2) % quietRouters.length],
      }),
    ];
  }

  if (preset === "whale") {
    const count = 3;
    const rows: LiveTradeRow[] = [];
    for (let i = 0; i < count; i++) {
      const seq = opts.seqStart + i;
      const isPrimaryWhale = i === 0;
      const kind: TradeKind = isPrimaryWhale
        ? pseudoRand(seq + 3) >= 0.4
          ? "BUY"
          : "SELL"
        : i === 1
          ? "ARB"
          : "BUY";
      const usdTarget = isPrimaryWhale
        ? 2_200 + pseudoRand(seq + 11) * 14_000
        : 180 + pseudoRand(seq + 19) * 600;
      rows.push(
        buildSimulatedTrade({
          seq,
          nowMs: opts.nowMs,
          slot: baseSlot + (count - i),
          basePriceUsd,
          kind,
          usdTarget,
          useKnownWallet: isPrimaryWhale && seq % 2 === 0,
        }),
      );
    }
    return rows;
  }

  // "burst": 4 distinct non-overlapping swaps (balanced BUY/SELL + occasional Whale/ARB)
  const burstKinds: TradeKind[] =
    opts.seqStart % 2 === 0
      ? ["BUY", "SELL", "BUY", "ARB"]
      : ["SELL", "BUY", "ARB", "SELL"];
  const rows: LiveTradeRow[] = [];
  for (let i = 0; i < burstKinds.length; i++) {
    const seq = opts.seqStart + i;
    const isWhaleSlot = i === 2 && opts.seqStart % 2 === 0;
    const kind = burstKinds[i];
    const usdTarget = isWhaleSlot
      ? 1_450 + pseudoRand(seq + 23) * 2_400
      : 110 + pseudoRand(seq + 29) * 620;

    rows.push(
      buildSimulatedTrade({
        seq,
        nowMs: opts.nowMs,
        slot: baseSlot + (burstKinds.length - i),
        basePriceUsd,
        kind,
        usdTarget,
        useKnownWallet: isWhaleSlot && seq % 3 === 0,
        dexOverride: SIM_VENUES[(opts.seqStart + i) % SIM_VENUES.length],
        routerOverride: SIM_ROUTERS[(opts.seqStart + i) % SIM_ROUTERS.length],
        counterOverride: SIM_COUNTERS[(opts.seqStart + i) % SIM_COUNTERS.length],
      }),
    );
  }
  return rows;
}
