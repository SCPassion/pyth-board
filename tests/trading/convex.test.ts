/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import {
  HOUR_MS,
  PYTH_MINT,
  USDC_MINT,
  WSOL_MINT,
} from "../../lib/trading/constants";

const modules = import.meta.glob("../../convex/**/*.ts");

const makeBaseTrade = (overrides: {
  signature: string;
  slot?: number;
  blockTime: number;
  kind?: "BUY" | "SELL" | "ARB" | "INTERMEDIATE";
  pythAmount?: number;
  usdValue?: number;
  trader?: string;
  dex?: string;
  router?: string;
  poolAddress?: string;
}) => {
  const pythAmount = overrides.pythAmount ?? 100;
  const usdValue = overrides.usdValue ?? 10;
  return {
    signature: overrides.signature,
    slot: overrides.slot ?? 100,
    blockTime: overrides.blockTime,
    kind: overrides.kind ?? ("BUY" as const),
    pythAmountRaw: String(Math.round(pythAmount * 1_000_000)),
    pythAmount,
    counterMint: USDC_MINT,
    counterSymbol: "USDC",
    counterAmountRaw: String(Math.round(usdValue * 1_000_000)),
    counterAmount: usdValue,
    counterDecimals: 6,
    usdValue,
    priceUsd: pythAmount > 0 ? usdValue / pythAmount : 0.1,
    trader: overrides.trader ?? "WalletA",
    feePayer: overrides.trader ?? "WalletA",
    dex: overrides.dex ?? "Orca Whirlpool",
    router: overrides.router ?? "Jupiter",
    poolAddress: overrides.poolAddress ?? "PoolOrca",
  };
};

describe("pythTrading Convex backend", () => {
  it("applies 4-cycle (24h) hysteresis and immediate 0-balance exit in upsertPools while preserving cursors", async () => {
    const t = convexTest(schema, modules);

    const poolA = {
      poolAddress: "PoolA",
      dex: "Orca",
      poolType: "Whirlpool",
      quoteMint: WSOL_MINT,
      quoteSymbol: "SOL",
      pythVaults: ["VaultA"],
      liquidityUsd: 50_000,
      volume24hUsd: 100_000,
      txns24h: 120,
      pythVaultBalance: 250_000,
    };
    const poolB = {
      poolAddress: "PoolB",
      dex: "Raydium",
      poolType: "CLMM",
      quoteMint: USDC_MINT,
      quoteSymbol: "USDC",
      pythVaults: ["VaultB"],
      liquidityUsd: 10_000,
      volume24hUsd: 20_000,
      txns24h: 40,
      pythVaultBalance: 80_000,
    };
    const poolC = {
      poolAddress: "PoolC",
      dex: "Meteora",
      poolType: "DLMM",
      quoteMint: USDC_MINT,
      quoteSymbol: "USDC",
      pythVaults: ["VaultC"],
      liquidityUsd: 5_000,
      volume24hUsd: 5_000,
      pythVaultBalance: 10_000,
    };

    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 1_000,
      pools: [poolA, poolB, poolC],
    });

    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [{ poolAddress: "PoolA", lastSignature: "SigA_123" }],
      syncedAt: 2_000,
      status: "ok",
      error: null,
    });

    // Cycle 1 missing PoolB & PoolC -> both remain active with lowActivityStreak = 1
    const c1 = await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 3_000,
      pools: [{ ...poolA, liquidityUsd: 60_000, volume24hUsd: 120_000 }],
    });
    expect(c1.activeCount).toBe(3);

    // Cycle 2: PoolC reappears (resets streak to 0); PoolB missing -> streak = 2
    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 4_000,
      pools: [poolA, poolC],
    });
    const afterC2 = await t.query(internal.pythTrading.listActivePools, {});
    expect(afterC2.find((p) => p.poolAddress === "PoolB")?.lowActivityStreak).toBe(2);
    expect(afterC2.find((p) => p.poolAddress === "PoolC")?.lowActivityStreak).toBe(0);

    // Cycle 3: PoolB missing (streak = 3, still active); PoolC reports verified 0 PYTH vault balance -> immediate exit!
    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 5_000,
      pools: [poolA, { ...poolC, pythVaultBalance: 0 }],
    });
    const afterC3 = await t.query(internal.pythTrading.listActivePools, {});
    expect(afterC3.map((p) => p.poolAddress).sort()).toEqual(["PoolA", "PoolB"]);
    expect(afterC3.find((p) => p.poolAddress === "PoolB")?.lowActivityStreak).toBe(3);

    // Cycle 4: PoolB missing for 4th consecutive cycle -> deactivated!
    const c4 = await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: 6_000,
      pools: [{ ...poolA, liquidityUsd: 70_000 }],
    });
    expect(c4.activeCount).toBe(1);

    const active = await t.query(internal.pythTrading.listActivePools, {});
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      poolAddress: "PoolA",
      lastSignature: "SigA_123",
      lastSyncedAt: 2_000,
      liquidityUsd: 70_000,
      lowActivityStreak: 0,
    });
  });

  it("deduplicates insertWebhookTrades, persists pythKnownOwners, and rolls up via runIncrementalRollups without double-counting", async () => {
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

    const firstWrite = await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [buyTrade, sellTrade, arbTrade],
      newOwners: [
        { address: "OwnerPDA1", ownerProgram: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc" },
        { address: "OwnerPDA1", ownerProgram: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc" },
      ],
      source: "webhook",
      receivedAt: hour + 40_000,
    });
    expect(firstWrite.insertedCount).toBe(3);

    // insertWebhookTrades must NOT touch pythDexBuckets or pythDexSyncState directly
    const preRollupState = await t.run(async (ctx) => ({
      buckets: await ctx.db.query("pythDexBuckets").collect(),
      syncState: await ctx.db.query("pythDexSyncState").collect(),
      knownOwners: await ctx.db.query("pythKnownOwners").collect(),
    }));
    expect(preRollupState.buckets).toHaveLength(0);
    expect(preRollupState.syncState).toHaveLength(0);
    expect(preRollupState.knownOwners).toHaveLength(1);

    // Re-submitting duplicate signature is ignored; updating known owner program works
    const secondWrite = await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [buyTrade],
      newOwners: [
        { address: "OwnerPDA1", ownerProgram: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK" },
        { address: "OwnerPDA2", ownerProgram: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo" },
      ],
      source: "webhook",
      receivedAt: hour + 50_000,
    });
    expect(secondWrite.insertedCount).toBe(0);

    const webhookCtx = await t.query(internal.pythTrading.getWebhookContext, {});
    expect(webhookCtx.knownOwners).toEqual(
      expect.arrayContaining([
        { address: "OwnerPDA1", ownerProgram: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK" },
        { address: "OwnerPDA2", ownerProgram: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo" },
      ]),
    );

    // Run incremental rollups (fresh prod: watermark starts at 0)
    const rollup1 = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: hour + 60_000,
    });
    expect(rollup1.processedCount).toBe(3);
    expect(rollup1.hasMore).toBe(false);
    expect(rollup1.refreshedCache).toBe(true);

    // Re-running rollups with no new trades must be a no-op (zero double-counting)
    const rollup2 = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: hour + 70_000,
    });
    expect(rollup2.processedCount).toBe(0);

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
    expect(statusRes.state.webhookTradeCount).toBe(3);
    expect(statusRes.state.lastWebhookReceivedAt).toBe(hour + 60_000);
  });

  it("guards existing dev deployment in runIncrementalRollups so already-bucketed trades are never double-counted", async () => {
    const t = convexTest(schema, modules);
    const hour = Math.floor(1_750_000_000_000 / HOUR_MS) * HOUR_MS;

    // Simulate existing dev cloud: historical trades already rolled up in pythDexBuckets,
    // totalTradesStored = 2, and lastRolledUpCreationTime === undefined.
    await t.run(async (ctx) => {
      await ctx.db.insert(
        "pythDexTrades",
        makeBaseTrade({
          signature: "HistSig1",
          blockTime: hour + 1_000,
          pythAmount: 400,
          usdValue: 40,
        }),
      );
      await ctx.db.insert(
        "pythDexTrades",
        makeBaseTrade({
          signature: "HistSig2",
          blockTime: hour + 2_000,
          pythAmount: 600,
          usdValue: 60,
        }),
      );
      await ctx.db.insert("pythDexBuckets", {
        bucketStart: hour,
        buyPyth: 1_000,
        sellPyth: 0,
        arbPyth: 0,
        intermediatePyth: 0,
        buyUsd: 100,
        sellUsd: 0,
        arbUsd: 0,
        intermediateUsd: 0,
        buyCount: 2,
        sellCount: 0,
        arbCount: 0,
        intermediateCount: 0,
      });
      await ctx.db.insert("pythDexSyncState", {
        key: "main",
        trackedPoolCount: 15,
        totalTradesStored: 2,
      });
    });

    // First runIncrementalRollups must initialize watermark to latest existing trade and process 0 historical rows!
    const firstRun = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: hour + 10_000,
    });
    expect(firstRun.processedCount).toBe(0);
    expect(firstRun.watermark).toBeGreaterThan(0);

    const bucketAfterGuard = await t.run(async (ctx) =>
      ctx.db.query("pythDexBuckets").collect(),
    );
    expect(bucketAfterGuard).toHaveLength(1);
    expect(bucketAfterGuard[0].buyPyth).toBe(1_000);
    expect(bucketAfterGuard[0].buyCount).toBe(2);

    // Now ingest 1 NEW post-migration webhook trade -> only this 1 trade is folded in!
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "NewPostMigrationSig",
          blockTime: hour + 15_000,
          pythAmount: 250,
          usdValue: 25,
        }),
      ],
      source: "webhook",
      receivedAt: hour + 16_000,
    });

    const secondRun = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: hour + 20_000,
    });
    expect(secondRun.processedCount).toBe(1);

    const bucketAfterNew = await t.run(async (ctx) =>
      ctx.db.query("pythDexBuckets").collect(),
    );
    expect(bucketAfterNew[0].buyPyth).toBe(1_250);
    expect(bucketAfterNew[0].buyCount).toBe(3);

    const statusRes = await t.query(api.pythTrading.status, {});
    expect(statusRes.state.totalTradesStored).toBe(3);
  });

  it("handles post-deploy webhook trades arriving before the first rollup without double-counting historical dev trades, and respects PYTH_TRADING_SYNC_ENABLED=false", async () => {
    const t = convexTest(schema, modules);
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;
    const hour = Math.floor(1_750_000_000_000 / HOUR_MS) * HOUR_MS;

    vi.useFakeTimers();
    try {
      // Historical dev trades written at T0 = hour + 5s with lastSyncAt = T0
      const t0 = hour + 5_000;
      vi.setSystemTime(t0);
      await t.run(async (ctx) => {
        await ctx.db.insert(
          "pythDexTrades",
          makeBaseTrade({
            signature: "PreDeploySig1",
            blockTime: hour + 1_000,
            pythAmount: 300,
            usdValue: 30,
          }),
        );
        await ctx.db.insert(
          "pythDexTrades",
          makeBaseTrade({
            signature: "PreDeploySig2",
            blockTime: hour + 2_000,
            pythAmount: 700,
            usdValue: 70,
          }),
        );
        await ctx.db.insert("pythDexBuckets", {
          bucketStart: hour,
          buyPyth: 1_000,
          sellPyth: 0,
          arbPyth: 0,
          intermediatePyth: 0,
          buyUsd: 100,
          sellUsd: 0,
          arbUsd: 0,
          intermediateUsd: 0,
          buyCount: 2,
          sellCount: 0,
          arbCount: 0,
          intermediateCount: 0,
        });
        await ctx.db.insert("pythDexSyncState", {
          key: "main",
          lastSyncAt: t0,
          trackedPoolCount: 15,
          totalTradesStored: 2,
        });
      });

      // Advance clock 60s later: a post-deploy webhook trade arrives BEFORE the first 2m rollup tick!
      const t1 = t0 + 60_000;
      vi.setSystemTime(t1);
      await t.mutation(internal.pythTrading.insertWebhookTrades, {
        trades: [
          makeBaseTrade({
            signature: "PostDeployBeforeFirstRollup",
            blockTime: hour + 60_000,
            pythAmount: 150,
            usdValue: 15,
          }),
        ],
        source: "webhook",
        receivedAt: t1,
      });

      // While PYTH_TRADING_SYNC_ENABLED === "false", non-forced rollup is a zero-work no-op
      process.env.PYTH_TRADING_SYNC_ENABLED = "false";
      const pausedRun = await t.mutation(internal.pythTrading.runIncrementalRollups, {
        now: t1 + 5_000,
      });
      expect(pausedRun).toEqual({
        processedCount: 0,
        hasMore: false,
        refreshedCache: false,
        watermark: 0,
      });
      const cachesWhilePaused = await t.run(async (ctx) =>
        ctx.db.query("pythDexSummaryCache").collect(),
      );
      expect(cachesWhilePaused).toHaveLength(0);

      // Force override (or re-enabling) anchors watermark at PreDeploySig2 (<= lastSyncAt + 10s),
      // skips both historical trades (no double-count), and rolls up ONLY PostDeployBeforeFirstRollup!
      const forcedRun = await t.mutation(internal.pythTrading.runIncrementalRollups, {
        now: t1 + 10_000,
        force: true,
      });
      expect(forcedRun.processedCount).toBe(1);
      expect(forcedRun.refreshedCache).toBe(true);

      const buckets = await t.run(async (ctx) =>
        ctx.db.query("pythDexBuckets").collect(),
      );
      expect(buckets).toHaveLength(1);
      expect(buckets[0].buyPyth).toBe(1_150);
      expect(buckets[0].buyCount).toBe(3);

      const statusRes = await t.query(api.pythTrading.status, {});
      expect(statusRes.state.totalTradesStored).toBe(3);
    } finally {
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("serves overview and breakdown from 1-doc pythDexSummaryCache when fresh and falls back when stale", async () => {
    const t = convexTest(schema, modules);
    const now = Math.floor(1_755_000_000_000 / HOUR_MS) * HOUR_MS + 30 * 60_000;

    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "CacheBuy1",
          blockTime: now - 10 * 60_000,
          kind: "BUY",
          pythAmount: 750,
          usdValue: 75,
          trader: "CachedBuyer",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
        makeBaseTrade({
          signature: "CacheArb1",
          blockTime: now - 5 * 60_000,
          kind: "ARB",
          pythAmount: 300,
          usdValue: 30,
          trader: "CachedArbBot",
          dex: "Raydium CLMM",
          router: "Bot / Custom",
        }),
      ],
      source: "webhook",
      receivedAt: now,
    });

    await t.mutation(internal.pythTrading.runIncrementalRollups, { now });

    // Confirm all 6 windows are cached in pythDexSummaryCache
    const cacheDocs = await t.run(async (ctx) =>
      ctx.db.query("pythDexSummaryCache").collect(),
    );
    expect(cacheDocs.map((d) => d.key).sort()).toEqual([
      "1h",
      "24h",
      "30d",
      "6h",
      "7d",
      "all",
    ]);

    // Wipe raw trades & rollup tables to prove overview & breakdown hit ONLY the 1-doc summary cache
    await t.run(async (ctx) => {
      for (const table of [
        "pythDexTrades",
        "pythDexBuckets",
        "pythDexVenueBuckets",
        "pythDexRouterBuckets",
        "pythDexTraderBuckets",
      ] as const) {
        const docs = await ctx.db.query(table).collect();
        for (const doc of docs) await ctx.db.delete(doc._id);
      }
    });

    // Fresh request (within 10m of computedAt) -> served directly from cache!
    const freshTo = now + 3 * 60_000;
    const cachedOverview = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: freshTo,
    });
    expect(cachedOverview.summary).toMatchObject({
      buyPyth: 750,
      arbPyth: 300,
      netPyth: 750,
      buyCount: 1,
      arbCount: 1,
    });

    const cachedDirBreakdown = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: freshTo,
      includeNonDirectional: false,
    });
    expect(cachedDirBreakdown.buyers.map((b) => b.trader)).toEqual(["CachedBuyer"]);
    expect(cachedDirBreakdown.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 1, pythVolume: 750, usdVolume: 75 },
    ]);

    const cachedAllBreakdown = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: freshTo,
      includeNonDirectional: true,
    });
    expect(cachedAllBreakdown.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 1, pythVolume: 750, usdVolume: 75 },
      { name: "Raydium CLMM", tradeCount: 1, pythVolume: 300, usdVolume: 30 },
    ]);

    // Stale request (>10m from computedAt) -> bypasses cache and falls back cleanly to live tables (now empty)
    const staleOverview = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: now + 15 * 60_000,
    });
    expect(staleOverview.summary.buyPyth).toBe(0);
    expect(staleOverview.summary.buyCount).toBe(0);
  });

  it("enforces atomic sync locks, caches lastGoodPrices, records webhook sync hash, and guards triggerSync concurrency", async () => {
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

    // Persist webhook sync hash and verify getWebhookContext + status return it
    await t.mutation(internal.pythTrading.recordWebhookSync, {
      webhookAddressesHash: "sha256-test-hash",
      syncedAt: now - 10_000,
    });
    const webhookCtx = await t.query(internal.pythTrading.getWebhookContext, {});
    expect(webhookCtx.webhookAddressesHash).toBe("sha256-test-hash");
    expect(webhookCtx.lastGoodPrices).toEqual({ pythPrice: 0.0425, solPrice: 145.5 });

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

  it("queries recentTrades with 3 lean indexes and serves exact venue/router rollups with edge alignment", async () => {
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

    const to = hour6 + 30 * 60_000;
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades,
      source: "webhook",
      receivedAt: to,
    });
    await t.mutation(internal.pythTrading.runIncrementalRollups, { now: to });

    // recentTrades filtered by dex (uses by_blockTime + filter)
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

    // Seed pre-deploy trade + pythDexBuckets row with NO venue/router rollup rows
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

    // Initialize migration guard watermark before ingesting post-deploy trade
    await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: legacyHour + 20_000,
    });

    // Ingest a post-deploy trade and roll it up (populates venue/router buckets for postDeployHour)
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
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
      source: "webhook",
      receivedAt: postDeployHour + 20_000,
    });
    await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: postDeployHour + 60_000,
    });

    // 24h spans both legacyHour and postDeployHour -> falls back to scanned trades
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

    // 6h spans only postDeployHour -> uses exact rollups seamlessly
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

    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "SigTrader1",
          slot: 10,
          blockTime: day0 + 2 * HOUR_MS,
          kind: "BUY",
          pythAmount: 1_000,
          usdValue: 100,
          trader: "WhaleBuyer",
        }),
        makeBaseTrade({
          signature: "SigTrader2",
          slot: 11,
          blockTime: day0 + 3 * HOUR_MS,
          kind: "SELL",
          pythAmount: 250,
          usdValue: 25,
          trader: "WhaleBuyer",
        }),
        makeBaseTrade({
          signature: "SigTrader3",
          slot: 12,
          blockTime: day1 + HOUR_MS,
          kind: "BUY",
          pythAmount: 500,
          usdValue: 50,
          trader: "WhaleBuyer",
        }),
        makeBaseTrade({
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
        makeBaseTrade({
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
      source: "webhook",
      receivedAt: day1 + 3 * HOUR_MS,
    });
    await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: day1 + 3 * HOUR_MS,
    });

    const traderBucketRows = await t.run(async (ctx) =>
      ctx.db.query("pythDexTraderBuckets").collect(),
    );
    expect(traderBucketRows).toHaveLength(3);

    // Delete raw trades AND summary cache to test live rollup path directly
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("pythDexTrades").collect()) {
        await ctx.db.delete(row._id);
      }
      for (const row of await ctx.db.query("pythDexSummaryCache").collect()) {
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

    // Inject a legacy trade + flow bucket without trader rollup -> mixed fallback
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

  it("prunes only raw trades older than 7 days by default while preserving all rollup buckets and reporting hasMore", async () => {
    const t = convexTest(schema, modules);
    const DAY_MS = 24 * HOUR_MS;
    const now = Math.floor(1_760_000_000_000 / DAY_MS) * DAY_MS + 6 * HOUR_MS;

    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({ signature: "SigOld1", blockTime: now - 12 * DAY_MS, trader: "OldTrader1" }),
        makeBaseTrade({ signature: "SigOld2", blockTime: now - 9 * DAY_MS, trader: "OldTrader2" }),
        makeBaseTrade({ signature: "SigOld3", blockTime: now - 8 * DAY_MS, trader: "OldTrader3" }),
        makeBaseTrade({ signature: "SigRecent1", blockTime: now - 6 * DAY_MS, trader: "RecentTrader1" }),
        makeBaseTrade({ signature: "SigRecent2", blockTime: now - 1 * HOUR_MS, trader: "RecentTrader2" }),
      ],
      source: "webhook",
      receivedAt: now,
    });
    await t.mutation(internal.pythTrading.runIncrementalRollups, { now });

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
      // Default retention is 7 days: 3 rows (12d, 9d, 8d) should be pruned; 6d & 1h kept!
      const firstPass = await t.mutation(internal.pythTrading.pruneOldTrades, {
        batchSize: 2,
        now,
      });
      expect(firstPass).toEqual({ deletedCount: 2, hasMore: true });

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

      await t.mutation(internal.pythTrading.recordSyncBatch, {
        trades: [],
        poolCursors: [],
        syncedAt: baseNow - 30_000,
        status: "ok",
        error: null,
      });
      const blockedAt30s = await t.mutation(api.pythTrading.triggerSync, {});
      expect(blockedAt30s).toEqual({ scheduled: false });

      vi.setSystemTime(baseNow + 25_000);
      const blockedAt55s = await t.mutation(api.pythTrading.triggerSync, {});
      expect(blockedAt55s).toEqual({ scheduled: false });

      vi.setSystemTime(baseNow + 65_000);
      process.env.PYTH_TRADING_SYNC_ENABLED = "false";
      const blockedByEnv = await t.mutation(api.pythTrading.triggerSync, {});
      expect(blockedByEnv).toEqual({ scheduled: false });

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
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: storedSigs.map((signature, idx) =>
        makeBaseTrade({
          signature,
          slot: 1_000 + idx,
          blockTime: now + idx * 1_000,
          trader: "BatchTrader",
        }),
      ),
      source: "webhook",
      receivedAt: now + 10_000,
    });

    const querySigs = Array.from({ length: 350 }, (_, i) => `SigBatch_${i}`);
    const existing = await t.query(
      internal.pythTrading.filterExistingSignatures,
      { signatures: querySigs },
    );
    expect(existing).toEqual(storedSigs);
  });

  it("handles POST /helius/pyth-trades auth, pause, empty fast-path, and raw ALT swap ingestion", async () => {
    const t = convexTest(schema, modules);
    const prevSecret = process.env.HELIUS_WEBHOOK_SECRET;
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          coins: {
            "coingecko:solana": { price: 150 },
            "coingecko:pyth-network": { price: 0.1 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    try {
      process.env.HELIUS_WEBHOOK_SECRET = "super-secret-token";
      process.env.PYTH_TRADING_SYNC_ENABLED = "true";

      // Seed active pool so webhook context resolves pool & vault
      await t.mutation(internal.pythTrading.upsertPools, {
        discoveredAt: 1_000,
        pools: [
          {
            poolAddress: "PoolOrcaWebhook",
            dex: "Orca",
            poolType: "Whirlpool",
            quoteMint: USDC_MINT,
            quoteSymbol: "USDC",
            pythVaults: ["VaultOrcaPyth"],
            liquidityUsd: 100_000,
            volume24hUsd: 250_000,
          },
        ],
      });

      // 1. Unauthorized -> 401
      const unauthRes = await t.fetch("/helius/pyth-trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "wrong-secret",
        },
        body: "[]",
      });
      expect(unauthRes.status).toBe(401);

      // 2. Paused -> 200 "Paused" (prevents Helius Free auto-disable)
      process.env.PYTH_TRADING_SYNC_ENABLED = "false";
      const pausedRes = await t.fetch("/helius/pyth-trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "super-secret-token",
        },
        body: "[]",
      });
      expect(pausedRes.status).toBe(200);
      expect(await pausedRes.text()).toBe("Paused");
      process.env.PYTH_TRADING_SYNC_ENABLED = "true";

      // 3. Failed tx / empty payload -> 200 OK with 0 DB writes
      const failedRes = await t.fetch("/helius/pyth-trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "super-secret-token",
        },
        body: JSON.stringify([
          {
            slot: 500,
            blockTime: 1_750_000_010,
            transaction: {
              signatures: ["FailedRawSig"],
              message: { accountKeys: ["FeePayer1"], instructions: [] },
            },
            meta: { err: { InstructionError: [0, "Custom"] } },
          },
        ]),
      });
      expect(failedRes.status).toBe(200);

      // 4. Valid Helius Raw Webhook swap with loadedAddresses + programIdIndex
      const blockTimeSec = 1_750_000_020;
      const rawSwapPayload = [
        {
          slot: 501,
          blockTime: blockTimeSec,
          transaction: {
            signatures: ["WebhookRawBuySig1"],
            message: {
              header: { numRequiredSignatures: 1 },
              accountKeys: [
                "TraderWebhook1",
                "TraderPythAta",
                "TraderUsdcAta",
                "VaultOrcaPyth",
                "VaultOrcaUsdc",
                "PoolOrcaWebhook",
              ],
              instructions: [{ programIdIndex: 6 }],
            },
          },
          meta: {
            err: null,
            fee: 5000,
            loadedAddresses: {
              writable: [],
              readonly: [
                "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
                "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
              ],
            },
            innerInstructions: [
              {
                index: 0,
                instructions: [{ programIdIndex: 7 }],
              },
            ],
            preTokenBalances: [
              {
                accountIndex: 1,
                mint: PYTH_MINT,
                owner: "TraderWebhook1",
                uiTokenAmount: { amount: "0", decimals: 6 },
              },
              {
                accountIndex: 2,
                mint: USDC_MINT,
                owner: "TraderWebhook1",
                uiTokenAmount: { amount: "50000000", decimals: 6 },
              },
              {
                accountIndex: 3,
                mint: PYTH_MINT,
                owner: "PoolOrcaWebhook",
                uiTokenAmount: { amount: "1000000000", decimals: 6 },
              },
              {
                accountIndex: 4,
                mint: USDC_MINT,
                owner: "PoolOrcaWebhook",
                uiTokenAmount: { amount: "100000000", decimals: 6 },
              },
            ],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: PYTH_MINT,
                owner: "TraderWebhook1",
                uiTokenAmount: { amount: "500000000", decimals: 6 },
              },
              {
                accountIndex: 2,
                mint: USDC_MINT,
                owner: "TraderWebhook1",
                uiTokenAmount: { amount: "0", decimals: 6 },
              },
              {
                accountIndex: 3,
                mint: PYTH_MINT,
                owner: "PoolOrcaWebhook",
                uiTokenAmount: { amount: "500000000", decimals: 6 },
              },
              {
                accountIndex: 4,
                mint: USDC_MINT,
                owner: "PoolOrcaWebhook",
                uiTokenAmount: { amount: "150000000", decimals: 6 },
              },
            ],
          },
        },
      ];

      const swapRes = await t.fetch("/helius/pyth-trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "super-secret-token",
        },
        body: JSON.stringify(rawSwapPayload),
      });
      expect(swapRes.status).toBe(200);

      // Verify trade was stored without modifying rollups yet
      const recent = await t.query(api.pythTrading.recentTrades, {
        paginationOpts: { numItems: 10, cursor: null },
      });
      expect(recent.page).toHaveLength(1);
      expect(recent.page[0]).toMatchObject({
        signature: "WebhookRawBuySig1",
        kind: "BUY",
        pythAmount: 500,
        usdValue: 50,
        trader: "TraderWebhook1",
        dex: "Orca Whirlpool",
        router: "Jupiter",
        poolAddress: "PoolOrcaWebhook",
      });

      // Run 2m rollup -> trade appears in cached overview
      const rollupNow = blockTimeSec * 1_000 + 30_000;
      const rollupRes = await t.mutation(internal.pythTrading.runIncrementalRollups, {
        now: rollupNow,
      });
      expect(rollupRes.processedCount).toBe(1);

      const ov = await t.query(api.pythTrading.overview, {
        window: "24h",
        to: rollupNow,
      });
      expect(ov.summary).toMatchObject({
        buyPyth: 500,
        buyUsd: 50,
        buyCount: 1,
      });
    } finally {
      fetchSpy.mockRestore();
      if (prevSecret === undefined) delete process.env.HELIUS_WEBHOOK_SECRET;
      else process.env.HELIUS_WEBHOOK_SECRET = prevSecret;
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
    }
  });

  it("decouples short-window (1h/6h/24h) and hourly long-window (7d/30d/all) cache refreshes with no-op skip and force override", async () => {
    const t = convexTest(schema, modules);
    const DAY_MS = 24 * HOUR_MS;
    const t0 = Math.floor(1_770_000_000_000 / HOUR_MS) * HOUR_MS + 20 * 60_000;

    // Seed an older >30d trade + recent trade to verify indexed short vs long windows
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "SigOld40d",
          slot: 10,
          blockTime: t0 - 40 * DAY_MS,
          kind: "BUY",
          pythAmount: 1_000,
          usdValue: 100,
          trader: "AncientBuyer",
        }),
        makeBaseTrade({
          signature: "SigRecent1",
          slot: 20,
          blockTime: t0 - 5 * 60_000,
          kind: "BUY",
          pythAmount: 200,
          usdValue: 20,
          trader: "RecentBuyer",
        }),
      ],
      source: "webhook",
      receivedAt: t0,
    });

    // 1. Initial rollup: lastLongCacheRefreshAt missing -> builds ALL 6 windows
    const r0 = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: t0,
    });
    expect(r0.processedCount).toBe(2);
    expect(r0.refreshedCache).toBe(true);

    const getCacheTimes = async () =>
      t.run(async (ctx) => {
        const docs = await ctx.db.query("pythDexSummaryCache").collect();
        const state = await ctx.db
          .query("pythDexSyncState")
          .withIndex("by_key", (q) => q.eq("key", "main"))
          .unique();
        return {
          times: Object.fromEntries(docs.map((d) => [d.key, d.computedAt])),
          lastLongCacheRefreshAt: state?.lastLongCacheRefreshAt,
        };
      });

    const snap0 = await getCacheTimes();
    expect(snap0.lastLongCacheRefreshAt).toBe(t0);
    expect(snap0.times).toEqual({
      "1h": t0,
      "6h": t0,
      "24h": t0,
      "7d": t0,
      "30d": t0,
      all: t0,
    });

    // 2. +2m with 0 new trades -> short (<10m) & long (<60m) both fresh -> complete no-op skip!
    const t2m = t0 + 2 * 60_000;
    const rNoop = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: t2m,
    });
    expect(rNoop.processedCount).toBe(0);
    expect(rNoop.refreshedCache).toBe(false);
    expect((await getCacheTimes()).times).toEqual(snap0.times);

    // 3. +4m with 1 new trade -> refreshes ONLY short windows (1h/6h/24h); long windows stay at t0!
    const t4m = t0 + 4 * 60_000;
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "SigRecent2",
          slot: 21,
          blockTime: t4m - 30_000,
          kind: "BUY",
          pythAmount: 300,
          usdValue: 30,
          trader: "RecentBuyer",
        }),
      ],
      source: "webhook",
      receivedAt: t4m,
    });
    const rShortTrade = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t4m },
    );
    expect(rShortTrade.processedCount).toBe(1);
    expect(rShortTrade.refreshedCache).toBe(true);

    const snap4m = await getCacheTimes();
    expect(snap4m.lastLongCacheRefreshAt).toBe(t0);
    expect(snap4m.times).toEqual({
      "1h": t4m,
      "6h": t4m,
      "24h": t4m,
      "7d": t0,
      "30d": t0,
      all: t0,
    });

    // Short 24h cache reflects the new trade (200 + 300 = 500) without >30d ancient trade
    const ov24h = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: t4m,
    });
    expect(ov24h.summary.buyPyth).toBe(500);

    // Long "all" cache stays served cleanly from 1-doc cache at +30m (within 70m long TTL)
    const ovAllCached = await t.query(api.pythTrading.overview, {
      window: "all",
      to: t0 + 30 * 60_000,
    });
    expect(ovAllCached.summary.buyPyth).toBe(1_200);

    // 4. +14m (10m after t4m) with 0 new trades -> short caches stale (>=10m), refreshes ONLY short!
    const t14m = t4m + 10 * 60_000;
    const rShortStale = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t14m },
    );
    expect(rShortStale.processedCount).toBe(0);
    expect(rShortStale.refreshedCache).toBe(true);
    const snap14m = await getCacheTimes();
    expect(snap14m.lastLongCacheRefreshAt).toBe(t0);
    expect(snap14m.times).toEqual({
      "1h": t14m,
      "6h": t14m,
      "24h": t14m,
      "7d": t0,
      "30d": t0,
      all: t0,
    });

    // 5. +60m from t0 with 0 new trades -> long caches stale (>=60m) -> refreshes long & updates lastLongCacheRefreshAt!
    const t60m = t0 + 60 * 60_000;
    const rHourly = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t60m },
    );
    expect(rHourly.processedCount).toBe(0);
    expect(rHourly.refreshedCache).toBe(true);
    const snap60m = await getCacheTimes();
    expect(snap60m.lastLongCacheRefreshAt).toBe(t60m);
    expect(snap60m.times).toEqual({
      "1h": t60m,
      "6h": t60m,
      "24h": t60m,
      "7d": t60m,
      "30d": t60m,
      all: t60m,
    });

    // Long "all" cache now reflects both 40d-old trade (1000) + recent trades (200 + 300) = 1500
    const ovAllUpdated = await t.query(api.pythTrading.overview, {
      window: "all",
      to: t60m,
    });
    expect(ovAllUpdated.summary.buyPyth).toBe(1_500);

    // 6. +61m with force: true and 0 new trades -> bypasses both short & long TTL gates!
    const t61m = t60m + 60_000;
    const rForced = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t61m, force: true },
    );
    expect(rForced.processedCount).toBe(0);
    expect(rForced.refreshedCache).toBe(true);
    const snap61m = await getCacheTimes();
    expect(snap61m.lastLongCacheRefreshAt).toBe(t61m);
    expect(snap61m.times).toEqual({
      "1h": t61m,
      "6h": t61m,
      "24h": t61m,
      "7d": t61m,
      "30d": t61m,
      all: t61m,
    });
  });

  it("never persists System-Program EOAs in pythKnownOwners, keeps them in webhook memory, and prunes legacy EOAs in bounded batches", async () => {
    const SYSTEM_PROGRAM = "11111111111111111111111111111111";
    const ORCA_PROGRAM = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
    const t = convexTest(schema, modules);

    // 1. insertWebhookTrades skips System-Program EOAs and persists only program PDAs
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [],
      newOwners: [
        { address: "DirectEoaWallet1", ownerProgram: SYSTEM_PROGRAM },
        { address: "DirectPdaVault1", ownerProgram: ORCA_PROGRAM },
      ],
      source: "webhook",
      receivedAt: 1_770_000_000_000,
    });

    const ownersAfterInsert = await t.run(async (ctx) =>
      ctx.db.query("pythKnownOwners").collect(),
    );
    expect(
      ownersAfterInsert.map((o) => ({
        address: o.address,
        ownerProgram: o.ownerProgram,
      })),
    ).toEqual([{ address: "DirectPdaVault1", ownerProgram: ORCA_PROGRAM }]);

    // 2. pruneOldTrades cleans up legacy System-Program EOAs in bounded 200-row batches while preserving PDAs
    await t.run(async (ctx) => {
      for (let i = 0; i < 205; i++) {
        await ctx.db.insert("pythKnownOwners", {
          address: `LegacyEoa_${i}`,
          ownerProgram: SYSTEM_PROGRAM,
          updatedAt: 1_760_000_000_000,
        });
      }
    });

    vi.useFakeTimers();
    try {
      const pruneNow = 1_770_000_000_000;
      const pass1 = await t.mutation(internal.pythTrading.pruneOldTrades, {
        now: pruneNow,
      });
      expect(pass1).toEqual({ deletedCount: 0, hasMore: true });
      vi.clearAllTimers();

      const midOwners = await t.run(async (ctx) =>
        ctx.db.query("pythKnownOwners").collect(),
      );
      // 205 legacy EOAs - 200 deleted + 1 PDA = 6 remaining
      expect(midOwners).toHaveLength(6);

      const pass2 = await t.mutation(internal.pythTrading.pruneOldTrades, {
        now: pruneNow,
      });
      expect(pass2).toEqual({ deletedCount: 0, hasMore: false });
      vi.clearAllTimers();

      const finalOwners = await t.run(async (ctx) =>
        ctx.db.query("pythKnownOwners").collect(),
      );
      expect(
        finalOwners.map((o) => ({
          address: o.address,
          ownerProgram: o.ownerProgram,
        })),
      ).toEqual([{ address: "DirectPdaVault1", ownerProgram: ORCA_PROGRAM }]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }

    // 3. POST /helius/pyth-trades caches System-Program EOAs in memory (no repeat RPC) without writing them to DB
    const prevSecret = process.env.HELIUS_WEBHOOK_SECRET;
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;
    const prevHeliusKey = process.env.HELIUS_API_KEY;
    let getMultipleAccountsCalls = 0;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("coins.llama.fi") || url.includes("coingecko")) {
          return new Response(
            JSON.stringify({
              coins: {
                "coingecko:solana": { price: 150 },
                "coingecko:pyth-network": { price: 0.1 },
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (body?.method === "getMultipleAccounts") {
          getMultipleAccountsCalls += 1;
          const addrs: string[] = body.params?.[0] ?? [];
          const value = addrs.map((addr) => {
            if (addr === "WebhookEoaTrader99") {
              return { owner: SYSTEM_PROGRAM, data: ["", "base64"] };
            }
            if (addr === "WebhookBotPda99") {
              return { owner: ORCA_PROGRAM, data: ["", "base64"] };
            }
            return null;
          });
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result: { value } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      });

    vi.useFakeTimers();
    try {
      // Advance fake clock well past 30m CONTEXT_CACHE_TTL_MS so http.ts reloads fresh context for this test
      vi.setSystemTime(Date.now() + 45 * 60_000);
      process.env.HELIUS_WEBHOOK_SECRET = "eoa-test-secret";
      process.env.HELIUS_API_KEY = "dummy-helius-key";
      process.env.PYTH_TRADING_SYNC_ENABLED = "true";

      await t.mutation(internal.pythTrading.upsertPools, {
        discoveredAt: 1_000,
        pools: [
          {
            poolAddress: "PoolOrcaEoaTest",
            dex: "Orca",
            poolType: "Whirlpool",
            quoteMint: USDC_MINT,
            quoteSymbol: "USDC",
            pythVaults: ["VaultOrcaEoaPyth"],
            liquidityUsd: 100_000,
            volume24hUsd: 250_000,
          },
        ],
      });

      const makeSponsoredSwap = (sig: string) => [
        {
          slot: 900,
          blockTime: 1_770_000_020,
          transaction: {
            signatures: [sig],
            message: {
              header: { numRequiredSignatures: 1 },
              accountKeys: [
                "KeeperFeePayer99",
                "TraderPythAta99",
                "TraderUsdcAta99",
                "VaultOrcaEoaPyth",
                "VaultOrcaEoaUsdc",
                "PoolOrcaEoaTest",
                "WebhookBotPda99",
              ],
              instructions: [{ programIdIndex: 7 }],
            },
          },
          meta: {
            err: null,
            fee: 5000,
            loadedAddresses: {
              writable: [],
              readonly: [
                "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
                ORCA_PROGRAM,
              ],
            },
            innerInstructions: [
              { index: 0, instructions: [{ programIdIndex: 8 }] },
            ],
            preTokenBalances: [
              {
                accountIndex: 1,
                mint: PYTH_MINT,
                owner: "WebhookEoaTrader99",
                uiTokenAmount: { amount: "0", decimals: 6 },
              },
              {
                accountIndex: 2,
                mint: USDC_MINT,
                owner: "WebhookEoaTrader99",
                uiTokenAmount: { amount: "10000000", decimals: 6 },
              },
              {
                accountIndex: 3,
                mint: PYTH_MINT,
                owner: "WebhookBotPda99",
                uiTokenAmount: { amount: "500000000", decimals: 6 },
              },
              {
                accountIndex: 4,
                mint: USDC_MINT,
                owner: "WebhookBotPda99",
                uiTokenAmount: { amount: "50000000", decimals: 6 },
              },
            ],
            postTokenBalances: [
              {
                accountIndex: 1,
                mint: PYTH_MINT,
                owner: "WebhookEoaTrader99",
                uiTokenAmount: { amount: "100000000", decimals: 6 },
              },
              {
                accountIndex: 2,
                mint: USDC_MINT,
                owner: "WebhookEoaTrader99",
                uiTokenAmount: { amount: "0", decimals: 6 },
              },
              {
                accountIndex: 3,
                mint: PYTH_MINT,
                owner: "WebhookBotPda99",
                uiTokenAmount: { amount: "400000000", decimals: 6 },
              },
              {
                accountIndex: 4,
                mint: USDC_MINT,
                owner: "WebhookBotPda99",
                uiTokenAmount: { amount: "60000000", decimals: 6 },
              },
            ],
          },
        },
      ];

      // First webhook resolves both WebhookEoaTrader99 (System Program) and WebhookBotPda99 (Orca PDA)
      const res1 = await t.fetch("/helius/pyth-trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "eoa-test-secret",
        },
        body: JSON.stringify(makeSponsoredSwap("WebhookEoaSig1")),
      });
      expect(res1.status).toBe(200);
      expect(getMultipleAccountsCalls).toBe(1);

      // DB contains ONLY the PDA (WebhookBotPda99 + DirectPdaVault1), NEVER WebhookEoaTrader99
      const dbOwners = await t.run(async (ctx) =>
        ctx.db.query("pythKnownOwners").collect(),
      );
      expect(dbOwners.map((o) => o.address).sort()).toEqual([
        "DirectPdaVault1",
        "WebhookBotPda99",
      ]);

      // Second webhook with same EOA hits in-memory cache -> ZERO additional RPC calls!
      const res2 = await t.fetch("/helius/pyth-trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "eoa-test-secret",
        },
        body: JSON.stringify(makeSponsoredSwap("WebhookEoaSig2")),
      });
      expect(res2.status).toBe(200);
      expect(getMultipleAccountsCalls).toBe(1);
    } finally {
      fetchSpy.mockRestore();
      if (prevSecret === undefined) delete process.env.HELIUS_WEBHOOK_SECRET;
      else process.env.HELIUS_WEBHOOK_SECRET = prevSecret;
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
      if (prevHeliusKey === undefined) delete process.env.HELIUS_API_KEY;
      else process.env.HELIUS_API_KEY = prevHeliusKey;
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("preserves PYTH_TRADING_SYNC_ENABLED=false pause guards across discoverPools and syncTrades actions", async () => {
    const t = convexTest(schema, modules);
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    try {
      process.env.PYTH_TRADING_SYNC_ENABLED = "false";

      const discovered = await t.action(
        internal.pythTradingSync.discoverPools,
        {},
      );
      expect(discovered).toEqual({ discoveredCount: 0 });

      const synced = await t.action(internal.pythTradingSync.syncTrades, {});
      expect(synced).toEqual({
        poolsPolled: 0,
        checkedSignatures: 0,
        newTrades: 0,
      });

      // Zero outbound HTTP/RPC calls while paused
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
    }
  });
});
