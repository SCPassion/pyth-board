import { describe, expect, it } from "vitest";
import {
  computeIngestLagMs,
  createInitialLiveStreamState,
  diffTradeRows,
  injectSimulatedTrades,
  MAX_BATCH_EMIT,
  MAX_FLASHING_IDS,
  MAX_INGEST_LAG_MS,
  MAX_RECENT_ARRIVALS,
  pruneFlashingUntil,
  type LiveTradeRow,
} from "../../lib/trading/live-stream";
import { createSimulatedBatch } from "../../lib/trading/burst-simulator";
import { KNOWN_WALLETS } from "../../lib/trading/known-wallets";

function makeTrade(overrides: Partial<LiveTradeRow> = {}): LiveTradeRow {
  const id = overrides._id ?? "trade-1";
  return {
    _id: id,
    signature: `sig-${id}`,
    slot: 320_000_000,
    blockTime: 1_750_100_000_000,
    _creationTime: 1_750_100_001_200,
    kind: "BUY",
    pythAmountRaw: "100000000",
    pythAmount: 100,
    counterMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    counterSymbol: "USDC",
    counterAmountRaw: "14000000",
    counterAmount: 14,
    counterDecimals: 6,
    usdValue: 14,
    priceUsd: 0.14,
    trader: "TraderWallet11111111111111111111111111111111",
    feePayer: "TraderWallet11111111111111111111111111111111",
    dex: "Orca Whirlpool",
    router: "Jupiter",
    poolAddress: "Pool1111111111111111111111111111111111111111",
    ...overrides,
  };
}

describe("computeIngestLagMs", () => {
  it("returns null when _creationTime is absent or exceeds MAX_INGEST_LAG_MS, and clamps negative skew", () => {
    expect(
      computeIngestLagMs({ blockTime: 1_000_000, _creationTime: undefined }),
    ).toBeNull();
    expect(
      computeIngestLagMs({ blockTime: 1_000_500, _creationTime: 1_000_000 }),
    ).toBe(0);
    expect(
      computeIngestLagMs({ blockTime: 1_000_000, _creationTime: 1_001_450 }),
    ).toBe(1_450);
    expect(
      computeIngestLagMs({
        blockTime: 1_000_000,
        _creationTime: 1_000_000 + MAX_INGEST_LAG_MS + 1,
      }),
    ).toBeNull();
  });
});

describe("diffTradeRows", () => {
  it("silently seeds on first non-empty rows and ignores initial loading empty frames", () => {
    const t0 = 1_750_100_010_000;
    const init = createInitialLiveStreamState("all");

    const emptyStep = diffTradeRows(init, [], {
      filterKey: "all",
      isTabVisible: true,
      nowMs: t0,
    });
    expect(emptyStep.state.initialized).toBe(false);
    expect(emptyStep.newEvents).toHaveLength(0);

    const initialRows = [
      makeTrade({ _id: "t-2", slot: 320_000_002, blockTime: 1_750_100_002_000, _creationTime: 1_750_100_003_300 }),
      makeTrade({ _id: "t-1", slot: 320_000_001, blockTime: 1_750_100_001_000, _creationTime: 1_750_100_002_100 }),
    ];

    const seeded = diffTradeRows(emptyStep.state, initialRows, {
      filterKey: "all",
      isTabVisible: true,
      nowMs: t0 + 100,
    });
    expect(seeded.state.initialized).toBe(true);
    expect(seeded.newEvents).toHaveLength(0);
    expect(seeded.state.sessionCount).toBe(0);
    expect(seeded.state.latestSlot).toBe(320_000_002);
    expect(seeded.state.latestIngestLagMs).toBe(1_300);
    expect(Object.keys(seeded.state.flashingUntil)).toHaveLength(0);
  });

  it("emits live arrivals for head rows including same-second ties, updates session delta and notable flow, and ignores tail pagination", () => {
    const baseTime = 1_750_100_002_000;
    const knownEntry = Array.from(KNOWN_WALLETS.entries())[0];
    const [knownAddr, knownTag] = knownEntry;

    const initialRows = [
      makeTrade({ _id: "t-2", slot: 320_000_002, blockTime: baseTime }),
      makeTrade({ _id: "t-1", slot: 320_000_001, blockTime: baseTime - 5_000 }),
    ];
    let state = diffTradeRows(createInitialLiveStreamState("all"), initialRows, {
      filterKey: "all",
      isTabVisible: true,
      nowMs: baseTime + 1_500,
    }).state;

    // Tail pagination (`loadMore`) appends older rows -> zero live events
    const paginatedRows = [
      ...initialRows,
      makeTrade({ _id: "t-0", slot: 319_999_999, blockTime: baseTime - 20_000 }),
    ];
    const afterLoadMore = diffTradeRows(state, paginatedRows, {
      filterKey: "all",
      isTabVisible: true,
      nowMs: baseTime + 2_000,
    });
    expect(afterLoadMore.newEvents).toHaveLength(0);
    state = afterLoadMore.state;

    // Live arrivals: same-second BUY (t-3) + SELL (t-4) + ARB (t-5)
    const liveRows = [
      makeTrade({
        _id: "t-5",
        slot: 320_000_004,
        blockTime: baseTime + 2_000,
        _creationTime: baseTime + 3_100,
        kind: "ARB",
        pythAmount: 500,
        usdValue: 70,
      }),
      makeTrade({
        _id: "t-4",
        slot: 320_000_003,
        blockTime: baseTime + 1_000,
        _creationTime: baseTime + 2_400,
        kind: "SELL",
        pythAmount: 250,
        usdValue: 35,
      }),
      makeTrade({
        _id: "t-3",
        slot: 320_000_002,
        blockTime: baseTime, // same second as t-2
        _creationTime: baseTime + 1_200,
        kind: "BUY",
        pythAmount: 10_000,
        usdValue: 1_400,
        trader: knownAddr,
      }),
      ...paginatedRows,
    ];

    const step = diffTradeRows(state, liveRows, {
      filterKey: "all",
      isTabVisible: true,
      nowMs: baseTime + 3_500,
      flashTtlMs: 1_200,
    });

    expect(step.newEvents.map((e) => e.id)).toEqual(["t-5", "t-4", "t-3"]);
    expect(step.newEvents[2].isWhale).toBe(true);
    expect(step.newEvents[2].knownWalletLabel).toBe(knownTag.label);
    expect(step.state.sessionCount).toBe(3);
    // +10,000 BUY - 250 SELL + 0 ARB = 9,750
    expect(step.state.sessionDeltaPyth).toBe(9_750);
    expect(step.state.latestSlot).toBe(320_000_004);
    expect(step.state.latestIngestLagMs).toBe(1_100);
    expect(step.state.lastNotableFlow?.id).toBe("t-3");
    expect(step.state.lastNotableFlow?.knownWalletLabel).toBe(knownTag.label);
    expect(Object.keys(step.state.flashingUntil)).toEqual(["t-5", "t-4", "t-3"]);
  });

  it("prevents storms on filterKey changes and isTabVisible pause/resume teardown", () => {
    const baseTime = 1_750_100_000_000;
    const rowsA = [
      makeTrade({ _id: "a-2", blockTime: baseTime }),
      makeTrade({ _id: "a-1", blockTime: baseTime - 1_000 }),
    ];

    let state = diffTradeRows(createInitialLiveStreamState("all"), rowsA, {
      filterKey: "all",
      isTabVisible: true,
      nowMs: baseTime + 1_000,
    }).state;

    // Filter change -> silent re-seed
    const rowsFiltered = [
      makeTrade({ _id: "f-2", blockTime: baseTime + 5_000, dex: "Phoenix" }),
      makeTrade({ _id: "f-1", blockTime: baseTime - 2_000, dex: "Phoenix" }),
    ];
    const filterStep = diffTradeRows(state, rowsFiltered, {
      filterKey: "dex=Phoenix",
      isTabVisible: true,
      nowMs: baseTime + 6_000,
    });
    expect(filterStep.newEvents).toHaveLength(0);
    expect(filterStep.state.filterKey).toBe("dex=Phoenix");
    state = filterStep.state;

    // Tab goes hidden -> Convex "skip" clears rows to []
    const hiddenStep = diffTradeRows(state, [], {
      filterKey: "dex=Phoenix",
      isTabVisible: false,
      nowMs: baseTime + 10_000,
    });
    expect(hiddenStep.state.wasHidden).toBe(true);
    expect(hiddenStep.newEvents).toHaveLength(0);

    // Tab becomes visible again: first frame is LoadingFirstPage []
    const resumeEmpty = diffTradeRows(hiddenStep.state, [], {
      filterKey: "dex=Phoenix",
      isTabVisible: true,
      nowMs: baseTime + 30_000,
    });
    expect(resumeEmpty.state.wasHidden).toBe(true);
    expect(resumeEmpty.newEvents).toHaveLength(0);

    // Next frame delivers 3 new trades accumulated while hidden -> silently re-seeds
    const resumedRows = [
      makeTrade({ _id: "f-5", blockTime: baseTime + 29_000, dex: "Phoenix" }),
      makeTrade({ _id: "f-4", blockTime: baseTime + 25_000, dex: "Phoenix" }),
      ...rowsFiltered,
    ];
    const resumeHydrated = diffTradeRows(resumeEmpty.state, resumedRows, {
      filterKey: "dex=Phoenix",
      isTabVisible: true,
      nowMs: baseTime + 30_500,
    });
    expect(resumeHydrated.state.wasHidden).toBe(false);
    expect(resumeHydrated.newEvents).toHaveLength(0);
  });

  it("coalesces bursts to MAX_BATCH_EMIT, staggers 0..3200ms, and caps flashingUntil & recentArrivals", () => {
    const baseTime = 1_750_100_000_000;
    const seed = [makeTrade({ _id: "seed-1", blockTime: baseTime })];
    const state = diffTradeRows(createInitialLiveStreamState("all"), seed, {
      filterKey: "all",
      isTabVisible: true,
      nowMs: baseTime + 1_000,
    }).state;

    const makeBurst = (prefix: string, count: number, startTime: number) =>
      Array.from({ length: count }, (_, idx) =>
        makeTrade({
          _id: `${prefix}-${idx}`,
          slot: 320_000_100 + count - idx,
          blockTime: startTime + (count - idx) * 100,
          _creationTime: startTime + (count - idx) * 100 + 1_000,
        }),
      );

    const burst1 = makeBurst("b1", 18, baseTime + 1_000);
    const step1 = diffTradeRows(state, [...burst1, ...seed], {
      filterKey: "all",
      isTabVisible: true,
      nowMs: baseTime + 5_000,
    });

    expect(step1.newEvents).toHaveLength(MAX_BATCH_EMIT);
    expect(Object.keys(step1.state.flashingUntil).length).toBeLessThanOrEqual(
      MAX_FLASHING_IDS,
    );
    expect(step1.newEvents[0].staggerDelayMs).toBe(0);
    expect(step1.newEvents[1].staggerDelayMs).toBe(320);
    expect(step1.newEvents[2].staggerDelayMs).toBe(640);
    for (const ev of step1.newEvents) {
      expect(ev.staggerDelayMs).toBeGreaterThanOrEqual(0);
      expect(ev.staggerDelayMs).toBeLessThanOrEqual(3_200);
    }

    // Second burst ensures recentArrivals caps at MAX_RECENT_ARRIVALS (24)
    const burst2 = makeBurst("b2", 16, baseTime + 10_000);
    const step2 = diffTradeRows(step1.state, [...burst2, ...burst1, ...seed], {
      filterKey: "all",
      isTabVisible: true,
      nowMs: baseTime + 12_000,
    });
    expect(step2.state.recentArrivals).toHaveLength(MAX_RECENT_ARRIVALS);
  });
});

describe("pruneFlashingUntil", () => {
  it("prunes expired IDs and preserves reference when nothing expired", () => {
    const active = { a: 2_000, b: 3_000 };
    expect(pruneFlashingUntil(active, 1_500)).toBe(active);
    expect(pruneFlashingUntil(active, 2_000)).toEqual({ b: 3_000 });
    expect(pruneFlashingUntil(active, 3_500)).toEqual({});
  });
});

describe("burst simulator + injectSimulatedTrades", () => {
  it("generates realistic simulated presets and injects them without corrupting real watermarks", () => {
    const nowMs = 1_750_200_000_000;
    const quietA = createSimulatedBatch("quiet", { seqStart: 1, nowMs });
    const quietB = createSimulatedBatch("quiet", { seqStart: 2, nowMs });
    expect(quietA).toHaveLength(1);
    expect(quietA[0]._id).toBe("sim-1");
    expect(quietA[0].isSimulated).toBe(true);
    expect(quietA[0]._creationTime).toBe(nowMs);
    expect(nowMs - quietA[0].blockTime).toBeGreaterThanOrEqual(800);
    expect(nowMs - quietA[0].blockTime).toBeLessThanOrEqual(1_900);
    expect(new Set([quietA[0].kind, quietB[0].kind])).toEqual(
      new Set(["BUY", "SELL"]),
    );

    const burst = createSimulatedBatch("burst", { seqStart: 10, nowMs });
    expect(burst.length).toBeGreaterThanOrEqual(3);
    expect(burst.length).toBeLessThanOrEqual(4);
    expect(burst.every((t) => t.isSimulated && t._id.startsWith("sim-"))).toBe(
      true,
    );
    expect(new Set(burst.map((t) => t.dex)).size).toBe(burst.length);
    expect(burst.some((t) => t.kind === "BUY")).toBe(true);
    expect(burst.some((t) => t.kind === "SELL")).toBe(true);

    const whale = createSimulatedBatch("whale", { seqStart: 2, nowMs });
    expect(whale.some((t) => (t.usdValue ?? 0) >= 1_000)).toBe(true);
    expect(whale.some((t) => KNOWN_WALLETS.has(t.trader))).toBe(true);

    // Seed real state first
    const realSeed = [
      makeTrade({ _id: "real-1", blockTime: nowMs - 10_000, slot: 319_000_000 }),
    ];
    const seeded = diffTradeRows(createInitialLiveStreamState("all"), realSeed, {
      filterKey: "all",
      isTabVisible: true,
      nowMs,
    }).state;

    const injected = injectSimulatedTrades(seeded, whale, nowMs);
    expect(injected.newEvents.length).toBe(whale.length);
    expect(injected.newEvents.every((e) => e.isSimulated)).toBe(true);
    expect(injected.state.seenIds).toEqual(["real-1"]);
    expect(injected.state.highWaterBlockTime).toBe(nowMs - 10_000);
    expect(injected.state.lastNotableFlow?.isSimulated).toBe(true);
    expect(Object.keys(injected.state.flashingUntil).length).toBe(whale.length);
  });
});
