/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import { HOUR_MS, PYTH_MINT, USDC_MINT, WSOL_MINT } from "../../lib/trading/constants";

const modules = import.meta.glob("../../convex/**/*.ts");

describe("pythTrading Convex backend", () => {
  it("preserves cursors when refreshing pools and deactivates dropped pools", async () => {
    const t = convexTest(schema, modules);

    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 1_000,
      pools: [
        {
          poolAddress: "PoolA",
          dex: "Orca",
          poolType: "Whirlpool",
          quoteMint: WSOL_MINT,
          quoteSymbol: "SOL",
          pythVaults: ["VaultA"],
          liquidityUsd: 50_000,
          volume24hUsd: 100_000,
        },
        {
          poolAddress: "PoolB",
          dex: "Raydium",
          poolType: "CLMM",
          quoteMint: USDC_MINT,
          quoteSymbol: "USDC",
          pythVaults: ["VaultB"],
          liquidityUsd: 10_000,
          volume24hUsd: 20_000,
        },
      ],
    });

    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [{ poolAddress: "PoolA", lastSignature: "SigA_123" }],
      syncedAt: 2_000,
      status: "ok",
      error: null,
    });

    // Re-discover with PoolA updated and PoolB removed
    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 3_000,
      pools: [
        {
          poolAddress: "PoolA",
          dex: "Orca",
          poolType: "Whirlpool",
          quoteMint: WSOL_MINT,
          quoteSymbol: "SOL",
          pythVaults: ["VaultA"],
          liquidityUsd: 60_000,
          volume24hUsd: 120_000,
        },
      ],
    });

    const active = await t.query(internal.pythTrading.listActivePools, {});
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      poolAddress: "PoolA",
      lastSignature: "SigA_123",
      lastSyncedAt: 2_000,
      liquidityUsd: 60_000,
    });
  });

  it("deduplicates trades by signature and aggregates buckets without double-counting", async () => {
    const t = convexTest(schema, modules);
    const baseTime = 1_750_000_000_000;
    const hour = Math.floor(baseTime / HOUR_MS) * HOUR_MS;

    const buyTrade = {
      signature: "SigBuy1",
      slot: 100,
      blockTime: hour + 10_000,
      kind: "BUY" as const,
      pythAmountRaw: "500000000",
      pythAmount: 500,
      counterMint: USDC_MINT,
      counterSymbol: "USDC",
      counterAmountRaw: "60000000",
      counterAmount: 60,
      counterDecimals: 6,
      usdValue: 60,
      priceUsd: 0.12,
      trader: "WalletA",
      feePayer: "WalletA",
      dex: "Orca Whirlpool",
      router: "Jupiter",
      poolAddress: "PoolA",
    };

    const sellTrade = {
      signature: "SigSell1",
      slot: 101,
      blockTime: hour + 20_000,
      kind: "SELL" as const,
      pythAmountRaw: "200000000",
      pythAmount: 200,
      counterMint: WSOL_MINT,
      counterSymbol: "SOL",
      counterAmountRaw: "133333333",
      counterAmount: 0.133333333,
      counterDecimals: 9,
      usdValue: 24,
      priceUsd: 0.12,
      trader: "WalletB",
      feePayer: "WalletB",
      dex: "Raydium CLMM",
      router: "Direct",
      poolAddress: "PoolB",
    };

    const arbTrade = {
      signature: "SigArb1",
      slot: 102,
      blockTime: hour + 30_000,
      kind: "ARB" as const,
      pythAmountRaw: "100000000",
      pythAmount: 100,
      counterMint: PYTH_MINT,
      counterSymbol: "PYTH",
      counterAmountRaw: "0",
      counterAmount: 0,
      counterDecimals: 6,
      usdValue: 12,
      priceUsd: 0.12,
      trader: "ArbBot",
      feePayer: "ArbBot",
      dex: "Multi-DEX",
      router: "Bot / Custom",
      poolAddress: "PoolA",
    };

    const firstWrite = await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [buyTrade, sellTrade, arbTrade],
      poolCursors: [],
      syncedAt: hour + 40_000,
      status: "ok",
      error: null,
    });
    expect(firstWrite.insertedCount).toBe(3);

    // Re-submitting duplicate signature must be ignored
    const secondWrite = await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [buyTrade],
      poolCursors: [],
      syncedAt: hour + 50_000,
      status: "ok",
      error: null,
    });
    expect(secondWrite.insertedCount).toBe(0);

    const existing = await t.query(internal.pythTrading.filterExistingSignatures, {
      signatures: ["SigBuy1", "SigNonExistent"],
    });
    expect(existing).toEqual(["SigBuy1"]);

    const overview = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: hour + 60_000,
    });
    expect(overview.summary).toMatchObject({
      buyPyth: 500,
      sellPyth: 200,
      netPyth: 300,
      buyUsd: 60,
      sellUsd: 24,
      arbPyth: 100,
      buyCount: 1,
      sellCount: 1,
      arbCount: 1,
    });

    const directionalBreakdown = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: hour + 60_000,
      includeNonDirectional: false,
    });
    expect(directionalBreakdown.buyers.map((b) => b.trader)).toEqual(["WalletA"]);
    expect(directionalBreakdown.sellers.map((s) => s.trader)).toEqual(["WalletB"]);
    expect(directionalBreakdown.venues).toHaveLength(2);

    const filteredByKind = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 10, cursor: null },
      kind: "SELL",
    });
    expect(filteredByKind.page.map((p) => p.signature)).toEqual(["SigSell1"]);

    const filteredByTrader = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 10, cursor: null },
      trader: "WalletA",
    });
    expect(filteredByTrader.page.map((p) => p.signature)).toEqual(["SigBuy1"]);

    const statusRes = await t.query(api.pythTrading.status, {});
    expect(statusRes.state.totalTradesStored).toBe(3);
  });

  it("enforces atomic sync locks, caches lastGoodPrices, and guards triggerSync concurrency", async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();

    const firstLock = await t.mutation(internal.pythTrading.acquireSyncLock, {
      runId: "run-1",
      now,
      ttlMs: 90_000,
    });
    expect(firstLock).toEqual({
      acquired: true,
      lastGoodPrices: { pythPrice: 0, solPrice: 0 },
    });

    // Competing run cannot acquire while lease is active
    const blockedLock = await t.mutation(internal.pythTrading.acquireSyncLock, {
      runId: "run-2",
      now: now + 5_000,
      ttlMs: 90_000,
    });
    expect(blockedLock.acquired).toBe(false);

    // Same runId can extend its own lease
    const extendedLock = await t.mutation(internal.pythTrading.acquireSyncLock, {
      runId: "run-1",
      now: now + 5_000,
      ttlMs: 90_000,
    });
    expect(extendedLock.acquired).toBe(true);

    // Public triggerSync is blocked while a sync lock is held
    const blockedTrigger = await t.mutation(api.pythTrading.triggerSync, {});
    expect(blockedTrigger).toEqual({ scheduled: false });

    // Releasing with wrong runId is a no-op
    const wrongRelease = await t.mutation(internal.pythTrading.releaseSyncLock, {
      runId: "run-other",
    });
    expect(wrongRelease).toEqual({ released: false });

    // Completing batch releases lock and persists lastGoodPrices
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [],
      syncedAt: now - 70_000,
      status: "ok",
      error: null,
      runId: "run-1",
      releaseLock: true,
      lastGoodPythPrice: 0.0425,
      lastGoodSolPrice: 145.5,
    });

    // Next lock succeeds and receives cached spot prices
    const nextLock = await t.mutation(internal.pythTrading.acquireSyncLock, {
      runId: "run-2",
      now: now + 10_000,
      ttlMs: 90_000,
    });
    expect(nextLock).toEqual({
      acquired: true,
      lastGoodPrices: { pythPrice: 0.0425, solPrice: 145.5 },
    });

    // Expired lease can be taken over by a new run
    const expiredTakeover = await t.mutation(internal.pythTrading.acquireSyncLock, {
      runId: "run-3",
      now: now + 200_000,
      ttlMs: 90_000,
    });
    expect(expiredTakeover.acquired).toBe(true);

    // Release and verify triggerSync schedules once, then blocks immediate duplicate
    const released = await t.mutation(internal.pythTrading.releaseSyncLock, {
      runId: "run-3",
    });
    expect(released).toEqual({ released: true });

    vi.useFakeTimers();
    try {
      const firstTrigger = await t.mutation(api.pythTrading.triggerSync, {});
      expect(firstTrigger).toEqual({ scheduled: true });

      const secondTrigger = await t.mutation(api.pythTrading.triggerSync, {});
      expect(secondTrigger).toEqual({ scheduled: false });
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("guards upsertPools against empty payloads, preserves non-empty pythVaults, and prevents slot regression", async () => {
    const t = convexTest(schema, modules);

    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 1_000,
      pools: [
        {
          poolAddress: "PoolVaulted",
          dex: "Orca",
          poolType: "Whirlpool",
          quoteMint: WSOL_MINT,
          quoteSymbol: "SOL",
          pythVaults: ["Vault1", "Vault2"],
          liquidityUsd: 80_000,
          volume24hUsd: 200_000,
        },
      ],
    });

    // Empty discovery payload must NOT deactivate active pools
    const emptyRes = await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 2_000,
      pools: [],
    });
    expect(emptyRes).toEqual({ activeCount: 0 });
    const stillActive = await t.query(internal.pythTrading.listActivePools, {});
    expect(stillActive).toHaveLength(1);
    expect(stillActive[0].poolAddress).toBe("PoolVaulted");

    // Failed vault resolution (empty pythVaults) must preserve previously resolved vaults
    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 3_000,
      pools: [
        {
          poolAddress: "PoolVaulted",
          dex: "Orca",
          poolType: "Whirlpool",
          quoteMint: WSOL_MINT,
          quoteSymbol: "SOL",
          pythVaults: [],
          liquidityUsd: 90_000,
          volume24hUsd: 210_000,
        },
      ],
    });
    const preserved = await t.query(internal.pythTrading.listActivePools, {});
    expect(preserved[0].pythVaults).toEqual(["Vault1", "Vault2"]);
    expect(preserved[0].liquidityUsd).toBe(90_000);

    // Advance cursor to slot 500, then attempt regression to slot 400
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [
        { poolAddress: "PoolVaulted", lastSignature: "SigSlot500", lastSlot: 500 },
      ],
      syncedAt: 4_000,
      status: "ok",
      error: null,
    });
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [
        { poolAddress: "PoolVaulted", lastSignature: "SigSlot400", lastSlot: 400 },
      ],
      syncedAt: 5_000,
      status: "ok",
      error: null,
    });

    const afterRegressionAttempt = await t.query(
      internal.pythTrading.listActivePools,
      {},
    );
    expect(afterRegressionAttempt[0].lastSignature).toBe("SigSlot500");
    expect(afterRegressionAttempt[0].lastSlot).toBe(500);
    expect(afterRegressionAttempt[0].lastSyncedAt).toBe(5_000);
  });

  it("queries recentTrades via by_dex_and_blockTime and serves exact venue/router rollups with edge alignment", async () => {
    const t = convexTest(schema, modules);
    const hour0 = Math.floor(1_750_000_000_000 / HOUR_MS) * HOUR_MS;
    const hour1 = hour0 + HOUR_MS;
    const hour6 = hour0 + 6 * HOUR_MS;

    const trades = [
      // Inside hour0, BEFORE the 6h window start (hour0 + 30m)
      {
        signature: "SigEdgeBefore",
        slot: 100,
        blockTime: hour0 + 10 * 60_000,
        kind: "BUY" as const,
        pythAmountRaw: "999000000",
        pythAmount: 999,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "99900000",
        counterAmount: 99.9,
        counterDecimals: 6,
        usdValue: 99.9,
        priceUsd: 0.1,
        trader: "WalletEdge",
        feePayer: "WalletEdge",
        dex: "Meteora DLMM",
        router: "Direct",
        poolAddress: "PoolM",
      },
      // Inside 6h window [hour0 + 30m, hour6 + 30m]
      {
        signature: "SigOrcaBuy",
        slot: 200,
        blockTime: hour1 + 15 * 60_000,
        kind: "BUY" as const,
        pythAmountRaw: "400000000",
        pythAmount: 400,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "40000000",
        counterAmount: 40,
        counterDecimals: 6,
        usdValue: 40,
        priceUsd: 0.1,
        trader: "Wallet1",
        feePayer: "Wallet1",
        dex: "Orca Whirlpool",
        router: "Jupiter",
        poolAddress: "PoolOrca",
      },
      {
        signature: "SigOrcaSell",
        slot: 201,
        blockTime: hour1 + 20 * 60_000,
        kind: "SELL" as const,
        pythAmountRaw: "150000000",
        pythAmount: 150,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "15000000",
        counterAmount: 15,
        counterDecimals: 6,
        usdValue: 15,
        priceUsd: 0.1,
        trader: "Wallet2",
        feePayer: "Wallet2",
        dex: "Orca Whirlpool",
        router: "Titan",
        poolAddress: "PoolOrca",
      },
      {
        signature: "SigRayArb",
        slot: 202,
        blockTime: hour6 + 10 * 60_000,
        kind: "ARB" as const,
        pythAmountRaw: "300000000",
        pythAmount: 300,
        counterMint: PYTH_MINT,
        counterSymbol: "PYTH",
        counterAmountRaw: "0",
        counterAmount: 0,
        counterDecimals: 6,
        usdValue: 30,
        priceUsd: 0.1,
        trader: "ArbBot1",
        feePayer: "ArbBot1",
        dex: "Raydium CLMM",
        router: "Bot / Custom",
        poolAddress: "PoolRay",
      },
    ];

    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades,
      poolCursors: [],
      syncedAt: hour6 + 30 * 60_000,
      status: "ok",
      error: null,
    });

    // recentTrades filtered by dex (uses by_dex_and_blockTime)
    const orcaOnly = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 10, cursor: null },
      dex: "Orca Whirlpool",
    });
    expect(orcaOnly.page.map((p) => p.signature)).toEqual([
      "SigOrcaSell",
      "SigOrcaBuy",
    ]);

    // recentTrades filtered by dex + kind
    const orcaSells = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 10, cursor: null },
      dex: "Orca Whirlpool",
      kind: "SELL",
    });
    expect(orcaSells.page.map((p) => p.signature)).toEqual(["SigOrcaSell"]);

    // overview("6h") ending at hour6 + 30m must exclude SigEdgeBefore (at hour0 + 10m)
    const to = hour6 + 30 * 60_000;
    const overview6h = await t.query(api.pythTrading.overview, {
      window: "6h",
      to,
    });
    expect(overview6h.truncated).toBe(false);
    expect(overview6h.summary).toMatchObject({
      buyPyth: 400,
      sellPyth: 150,
      netPyth: 250,
      arbPyth: 300,
      buyCount: 1,
      sellCount: 1,
      arbCount: 1,
    });

    // breakdown("6h") directional-only uses venue/router rollups and excludes edge trade + ARB
    const dirBreakdown = await t.query(api.pythTrading.breakdown, {
      window: "6h",
      to,
      includeNonDirectional: false,
    });
    expect(dirBreakdown.venuesExact).toBe(true);
    expect(dirBreakdown.venues).toEqual([
      {
        name: "Orca Whirlpool",
        tradeCount: 2,
        pythVolume: 550,
        usdVolume: 55,
      },
    ]);
    expect(dirBreakdown.routers).toEqual([
      { name: "Jupiter", tradeCount: 1, pythVolume: 400, usdVolume: 40 },
      { name: "Titan", tradeCount: 1, pythVolume: 150, usdVolume: 15 },
    ]);

    // breakdown("6h") including non-directional adds Raydium CLMM & Bot / Custom
    const allBreakdown = await t.query(api.pythTrading.breakdown, {
      window: "6h",
      to,
      includeNonDirectional: true,
    });
    expect(allBreakdown.venuesExact).toBe(true);
    expect(allBreakdown.venues).toEqual([
      {
        name: "Orca Whirlpool",
        tradeCount: 2,
        pythVolume: 550,
        usdVolume: 55,
      },
      {
        name: "Raydium CLMM",
        tradeCount: 1,
        pythVolume: 300,
        usdVolume: 30,
      },
    ]);

    // Verify 1h overview returns truncated: false
    const overview1h = await t.query(api.pythTrading.overview, {
      window: "1h",
      to,
    });
    expect(overview1h.truncated).toBe(false);
    expect(overview1h.summary.arbPyth).toBe(300);
  });

  it("falls back to trade scan in breakdown when historical venue/router rollup buckets are absent", async () => {
    const t = convexTest(schema, modules);
    const hour = Math.floor(1_750_000_000_000 / HOUR_MS) * HOUR_MS;

    // Seed a legacy trade directly without populating pythDexVenueBuckets / pythDexRouterBuckets
    await t.run(async (ctx) => {
      await ctx.db.insert("pythDexTrades", {
        signature: "SigLegacy1",
        slot: 50,
        blockTime: hour + 5_000,
        kind: "BUY",
        pythAmountRaw: "250000000",
        pythAmount: 250,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "25000000",
        counterAmount: 25,
        counterDecimals: 6,
        usdValue: 25,
        priceUsd: 0.1,
        trader: "LegacyWallet",
        feePayer: "LegacyWallet",
        dex: "Phoenix",
        router: "Jupiter",
        poolAddress: "PoolLegacy",
      });
    });

    const res = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: hour + 60_000,
      includeNonDirectional: false,
    });
    expect(res.venues).toEqual([
      { name: "Phoenix", tradeCount: 1, pythVolume: 250, usdVolume: 25 },
    ]);
    expect(res.routers).toEqual([
      { name: "Jupiter", tradeCount: 1, pythVolume: 250, usdVolume: 25 },
    ]);
  });

  it("falls back to trade scan on mixed pre-deploy + post-deploy windows until rollups match pythDexBuckets", async () => {
    const t = convexTest(schema, modules);
    const legacyHour = Math.floor(1_750_000_000_000 / HOUR_MS) * HOUR_MS;
    const postDeployHour = legacyHour + 7 * HOUR_MS;

    // Seed a pre-deploy trade + pythDexBuckets row with NO venue/router rollup rows
    await t.run(async (ctx) => {
      await ctx.db.insert("pythDexTrades", {
        signature: "SigMixedLegacy",
        slot: 100,
        blockTime: legacyHour + 10_000,
        kind: "BUY",
        pythAmountRaw: "500000000",
        pythAmount: 500,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "50000000",
        counterAmount: 50,
        counterDecimals: 6,
        usdValue: 50,
        priceUsd: 0.1,
        trader: "LegacyTrader",
        feePayer: "LegacyTrader",
        dex: "Phoenix",
        router: "Direct",
        poolAddress: "PoolPhoenix",
      });
      await ctx.db.insert("pythDexBuckets", {
        bucketStart: legacyHour,
        buyPyth: 500,
        sellPyth: 0,
        arbPyth: 0,
        intermediatePyth: 0,
        buyUsd: 50,
        sellUsd: 0,
        arbUsd: 0,
        intermediateUsd: 0,
        buyCount: 1,
        sellCount: 0,
        arbCount: 0,
        intermediateCount: 0,
      });
    });

    // Ingest a post-deploy trade via recordSyncBatch (populates venue/router buckets)
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [
        {
          signature: "SigMixedPostDeploy",
          slot: 200,
          blockTime: postDeployHour + 10_000,
          kind: "SELL",
          pythAmountRaw: "200000000",
          pythAmount: 200,
          counterMint: USDC_MINT,
          counterSymbol: "USDC",
          counterAmountRaw: "20000000",
          counterAmount: 20,
          counterDecimals: 6,
          usdValue: 20,
          priceUsd: 0.1,
          trader: "PostDeployTrader",
          feePayer: "PostDeployTrader",
          dex: "Orca Whirlpool",
          router: "Jupiter",
          poolAddress: "PoolOrca",
        },
      ],
      poolCursors: [],
      syncedAt: postDeployHour + 20_000,
      status: "ok",
      error: null,
    });

    // 24h spans both legacyHour and postDeployHour -> rollup count (1) < flow bucket count (2),
    // so breakdown must fall back to scanned trades and preserve BOTH venues & routers.
    const mixed24h = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: postDeployHour + 60_000,
      includeNonDirectional: false,
    });
    expect(mixed24h.venues).toEqual([
      { name: "Phoenix", tradeCount: 1, pythVolume: 500, usdVolume: 50 },
      { name: "Orca Whirlpool", tradeCount: 1, pythVolume: 200, usdVolume: 20 },
    ]);
    expect(mixed24h.routers).toEqual([
      { name: "Direct", tradeCount: 1, pythVolume: 500, usdVolume: 50 },
      { name: "Jupiter", tradeCount: 1, pythVolume: 200, usdVolume: 20 },
    ]);

    // 6h spans only postDeployHour -> rollup count (1) === flow bucket count (1),
    // so breakdown uses exact rollups seamlessly.
    const postOnly6h = await t.query(api.pythTrading.breakdown, {
      window: "6h",
      to: postDeployHour + 60_000,
      includeNonDirectional: false,
    });
    expect(postOnly6h.venuesExact).toBe(true);
    expect(postOnly6h.tradersExact).toBe(false);
    expect(postOnly6h.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 1, pythVolume: 200, usdVolume: 20 },
    ]);
    expect(postOnly6h.routers).toEqual([
      { name: "Jupiter", tradeCount: 1, pythVolume: 200, usdVolume: 20 },
    ]);
  });

  it("aggregates pythDexTraderBuckets and serves exact trader rollups without scanning raw trades", async () => {
    const t = convexTest(schema, modules);
    const DAY_MS = 24 * HOUR_MS;
    const day0 = Math.floor(1_750_000_000_000 / DAY_MS) * DAY_MS;
    const day1 = day0 + DAY_MS;

    const makeTrade = (overrides: {
      signature: string;
      slot: number;
      blockTime: number;
      kind: "BUY" | "SELL" | "ARB" | "INTERMEDIATE";
      pythAmount: number;
      usdValue: number;
      trader: string;
      dex?: string;
      router?: string;
    }) => ({
      signature: overrides.signature,
      slot: overrides.slot,
      blockTime: overrides.blockTime,
      kind: overrides.kind,
      pythAmountRaw: String(overrides.pythAmount * 1_000_000),
      pythAmount: overrides.pythAmount,
      counterMint: USDC_MINT,
      counterSymbol: "USDC",
      counterAmountRaw: String(overrides.usdValue * 1_000_000),
      counterAmount: overrides.usdValue,
      counterDecimals: 6,
      usdValue: overrides.usdValue,
      priceUsd: 0.1,
      trader: overrides.trader,
      feePayer: overrides.trader,
      dex: overrides.dex ?? "Orca Whirlpool",
      router: overrides.router ?? "Jupiter",
      poolAddress: "PoolOrca",
    });

    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [
        makeTrade({
          signature: "SigTrader1",
          slot: 10,
          blockTime: day0 + 2 * HOUR_MS,
          kind: "BUY",
          pythAmount: 1_000,
          usdValue: 100,
          trader: "WhaleBuyer",
        }),
        makeTrade({
          signature: "SigTrader2",
          slot: 11,
          blockTime: day0 + 3 * HOUR_MS,
          kind: "SELL",
          pythAmount: 250,
          usdValue: 25,
          trader: "WhaleBuyer",
        }),
        makeTrade({
          signature: "SigTrader3",
          slot: 12,
          blockTime: day1 + HOUR_MS,
          kind: "BUY",
          pythAmount: 500,
          usdValue: 50,
          trader: "WhaleBuyer",
        }),
        makeTrade({
          signature: "SigTrader4",
          slot: 13,
          blockTime: day1 + 2 * HOUR_MS,
          kind: "SELL",
          pythAmount: 800,
          usdValue: 80,
          trader: "WhaleSeller",
          dex: "Raydium CLMM",
          router: "Direct",
        }),
        makeTrade({
          signature: "SigTraderArb",
          slot: 14,
          blockTime: day1 + 2 * HOUR_MS + 1000,
          kind: "ARB",
          pythAmount: 9_999,
          usdValue: 999,
          trader: "ArbOnlyBot",
          dex: "Multi-DEX",
          router: "Bot / Custom",
        }),
      ],
      poolCursors: [],
      syncedAt: day1 + 3 * HOUR_MS,
      status: "ok",
      error: null,
    });

    // Verify daily trader rollup rows were populated (ARB excluded)
    const traderBucketRows = await t.run(async (ctx) =>
      ctx.db.query("pythDexTraderBuckets").collect(),
    );
    expect(traderBucketRows).toHaveLength(3);

    // Delete all raw pythDexTrades rows to prove breakdown("30d") & breakdown("all")
    // serve buyers, sellers, venues & routers purely from rollups without scanning raw trades.
    await t.run(async (ctx) => {
      const raw = await ctx.db.query("pythDexTrades").collect();
      for (const row of raw) {
        await ctx.db.delete(row._id);
      }
    });

    const exact30d = await t.query(api.pythTrading.breakdown, {
      window: "30d",
      to: day1 + 4 * HOUR_MS,
      includeNonDirectional: false,
    });
    expect(exact30d.truncated).toBe(false);
    expect(exact30d.venuesExact).toBe(true);
    expect(exact30d.tradersExact).toBe(true);
    expect(exact30d.buyers).toEqual([
      {
        trader: "WhaleBuyer",
        buyPyth: 1_500,
        sellPyth: 250,
        netPyth: 1_250,
        usdVolume: 175,
        tradeCount: 3,
      },
    ]);
    expect(exact30d.sellers).toEqual([
      {
        trader: "WhaleSeller",
        buyPyth: 0,
        sellPyth: 800,
        netPyth: -800,
        usdVolume: 80,
        tradeCount: 1,
      },
    ]);
    expect(exact30d.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 3, pythVolume: 1_750, usdVolume: 175 },
      { name: "Raydium CLMM", tradeCount: 1, pythVolume: 800, usdVolume: 80 },
    ]);

    // Now inject a legacy trade + flow bucket without trader rollup -> mixed fallback
    await t.run(async (ctx) => {
      await ctx.db.insert("pythDexTrades", {
        signature: "SigLegacyNoTraderBucket",
        slot: 1,
        blockTime: day0 + 5 * HOUR_MS,
        kind: "BUY",
        pythAmountRaw: "300000000",
        pythAmount: 300,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "30000000",
        counterAmount: 30,
        counterDecimals: 6,
        usdValue: 30,
        priceUsd: 0.1,
        trader: "LegacyNoBucketWallet",
        feePayer: "LegacyNoBucketWallet",
        dex: "Phoenix",
        router: "Direct",
        poolAddress: "PoolPhoenix",
      });
      await ctx.db.insert("pythDexBuckets", {
        bucketStart: day0 + 5 * HOUR_MS,
        buyPyth: 300,
        sellPyth: 0,
        arbPyth: 0,
        intermediatePyth: 0,
        buyUsd: 30,
        sellUsd: 0,
        arbUsd: 0,
        intermediateUsd: 0,
        buyCount: 1,
        sellCount: 0,
        arbCount: 0,
        intermediateCount: 0,
      });
    });

    const mixedFallback = await t.query(api.pythTrading.breakdown, {
      window: "30d",
      to: day1 + 4 * HOUR_MS,
      includeNonDirectional: false,
    });
    expect(mixedFallback.tradersExact).toBe(false);
    expect(mixedFallback.buyers.map((b) => b.trader)).toEqual([
      "LegacyNoBucketWallet",
    ]);
  });

  it("prunes only raw trades older than 14 days while preserving all rollup buckets and reporting hasMore", async () => {
    const t = convexTest(schema, modules);
    const DAY_MS = 24 * HOUR_MS;
    const now = Math.floor(1_760_000_000_000 / DAY_MS) * DAY_MS + 6 * HOUR_MS;

    const makeTrade = (signature: string, blockTime: number, trader: string) => ({
      signature,
      slot: 100,
      blockTime,
      kind: "BUY" as const,
      pythAmountRaw: "100000000",
      pythAmount: 100,
      counterMint: USDC_MINT,
      counterSymbol: "USDC",
      counterAmountRaw: "10000000",
      counterAmount: 10,
      counterDecimals: 6,
      usdValue: 10,
      priceUsd: 0.1,
      trader,
      feePayer: trader,
      dex: "Orca Whirlpool",
      router: "Jupiter",
      poolAddress: "PoolOrca",
    });

    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [
        makeTrade("SigOld1", now - 20 * DAY_MS, "OldTrader1"),
        makeTrade("SigOld2", now - 16 * DAY_MS, "OldTrader2"),
        makeTrade("SigOld3", now - 15 * DAY_MS, "OldTrader3"),
        makeTrade("SigRecent1", now - 5 * DAY_MS, "RecentTrader1"),
        makeTrade("SigRecent2", now - 1 * HOUR_MS, "RecentTrader2"),
      ],
      poolCursors: [],
      syncedAt: now,
      status: "ok",
      error: null,
    });

    const countsBefore = await t.run(async (ctx) => ({
      trades: (await ctx.db.query("pythDexTrades").collect()).length,
      buckets: (await ctx.db.query("pythDexBuckets").collect()).length,
      venues: (await ctx.db.query("pythDexVenueBuckets").collect()).length,
      routers: (await ctx.db.query("pythDexRouterBuckets").collect()).length,
      traders: (await ctx.db.query("pythDexTraderBuckets").collect()).length,
    }));
    expect(countsBefore.trades).toBe(5);
    expect(countsBefore.buckets).toBeGreaterThan(0);
    expect(countsBefore.venues).toBeGreaterThan(0);
    expect(countsBefore.routers).toBeGreaterThan(0);
    expect(countsBefore.traders).toBeGreaterThan(0);

    vi.useFakeTimers();
    try {
      // Batch size 2 should delete 2 of the 3 old rows and report hasMore: true
      const firstPass = await t.mutation(internal.pythTrading.pruneOldTrades, {
        batchSize: 2,
        now,
      });
      expect(firstPass).toEqual({ deletedCount: 2, hasMore: true });

      // Clear the auto-scheduled continuation so we can invoke the second pass explicitly
      vi.clearAllTimers();

      const secondPass = await t.mutation(internal.pythTrading.pruneOldTrades, {
        batchSize: 2,
        now,
      });
      expect(secondPass).toEqual({ deletedCount: 1, hasMore: false });
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }

    const after = await t.run(async (ctx) => ({
      trades: (await ctx.db.query("pythDexTrades").collect()).map(
        (r) => r.signature,
      ),
      buckets: (await ctx.db.query("pythDexBuckets").collect()).length,
      venues: (await ctx.db.query("pythDexVenueBuckets").collect()).length,
      routers: (await ctx.db.query("pythDexRouterBuckets").collect()).length,
      traders: (await ctx.db.query("pythDexTraderBuckets").collect()).length,
    }));
    expect(after.trades.sort()).toEqual(["SigRecent1", "SigRecent2"]);
    expect(after.buckets).toBe(countsBefore.buckets);
    expect(after.venues).toBe(countsBefore.venues);
    expect(after.routers).toBe(countsBefore.routers);
    expect(after.traders).toBe(countsBefore.traders);

    // 30d breakdown still reflects all 5 trades from preserved rollups
    const res30d = await t.query(api.pythTrading.breakdown, {
      window: "30d",
      to: now,
      includeNonDirectional: false,
    });
    expect(res30d.tradersExact).toBe(true);
    expect(res30d.venuesExact).toBe(true);
    expect(res30d.buyers).toHaveLength(5);
  });

  it("enforces 60s cooldown on triggerSync and respects PYTH_TRADING_SYNC_ENABLED=false", async () => {
    const t = convexTest(schema, modules);
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;

    vi.useFakeTimers();
    try {
      const baseNow = 1_760_000_000_000;
      vi.setSystemTime(baseNow);

      // Synced 30s ago -> blocked by 60s cooldown
      await t.mutation(internal.pythTrading.recordSyncBatch, {
        trades: [],
        poolCursors: [],
        syncedAt: baseNow - 30_000,
        status: "ok",
        error: null,
      });
      const blockedAt30s = await t.mutation(api.pythTrading.triggerSync, {});
      expect(blockedAt30s).toEqual({ scheduled: false });

      // Advance 25s (55s since last sync) -> still blocked
      vi.setSystemTime(baseNow + 25_000);
      const blockedAt55s = await t.mutation(api.pythTrading.triggerSync, {});
      expect(blockedAt55s).toEqual({ scheduled: false });

      // Disabled via env var -> blocked even after cooldown expires
      vi.setSystemTime(baseNow + 65_000);
      process.env.PYTH_TRADING_SYNC_ENABLED = "false";
      const blockedByEnv = await t.mutation(api.pythTrading.triggerSync, {});
      expect(blockedByEnv).toEqual({ scheduled: false });

      // Re-enabled -> schedules cleanly after 60s cooldown
      process.env.PYTH_TRADING_SYNC_ENABLED = "true";
      const allowedAfter60s = await t.mutation(api.pythTrading.triggerSync, {});
      expect(allowedAfter60s).toEqual({ scheduled: true });
    } finally {
      if (prevToggle === undefined) {
        delete process.env.PYTH_TRADING_SYNC_ENABLED;
      } else {
        process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
      }
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("handles >200 signatures in a single filterExistingSignatures call", async () => {
    const t = convexTest(schema, modules);
    const now = 1_760_000_000_000;

    const storedSigs = ["SigBatch_0", "SigBatch_150", "SigBatch_250", "SigBatch_349"];
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: storedSigs.map((signature, idx) => ({
        signature,
        slot: 1_000 + idx,
        blockTime: now + idx * 1_000,
        kind: "BUY" as const,
        pythAmountRaw: "100000000",
        pythAmount: 100,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "10000000",
        counterAmount: 10,
        counterDecimals: 6,
        usdValue: 10,
        priceUsd: 0.1,
        trader: "BatchTrader",
        feePayer: "BatchTrader",
        dex: "Orca Whirlpool",
        router: "Jupiter",
        poolAddress: "PoolOrca",
      })),
      poolCursors: [],
      syncedAt: now + 10_000,
      status: "ok",
      error: null,
    });

    const querySigs = Array.from({ length: 350 }, (_, i) => `SigBatch_${i}`);
    const existing = await t.query(
      internal.pythTrading.filterExistingSignatures,
      { signatures: querySigs },
    );
    expect(existing).toEqual(storedSigs);
  });
});
