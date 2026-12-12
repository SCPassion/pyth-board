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
  usdValue?: number | null;
  priceUsd?: number | null;
  trader?: string;
  dex?: string;
  router?: string;
  poolAddress?: string;
}) => {
  const pythAmount = overrides.pythAmount ?? 100;
  const usdValue =
    overrides.usdValue !== undefined ? overrides.usdValue : 10;
  const priceUsd =
    overrides.priceUsd !== undefined
      ? overrides.priceUsd
      : usdValue !== null && pythAmount > 0
        ? usdValue / pythAmount
        : 0.1;
  return {
    signature: overrides.signature,
    slot: overrides.slot ?? 100,
    blockTime: overrides.blockTime,
    kind: overrides.kind ?? ("BUY" as const),
    pythAmountRaw: String(Math.round(pythAmount * 1_000_000)),
    pythAmount,
    counterMint: USDC_MINT,
    counterSymbol: "USDC",
    counterAmountRaw: String(Math.round((usdValue ?? 0) * 1_000_000)),
    counterAmount: usdValue ?? 0,
    counterDecimals: 6,
    usdValue,
    priceUsd,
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

    // Confirm all 7 cached windows (excluding on-demand 2h) are cached in pythDexSummaryCache
    const cacheDocs = await t.run(async (ctx) =>
      ctx.db.query("pythDexSummaryCache").collect(),
    );
    expect(cacheDocs.map((d) => d.key).sort()).toEqual([
      "12h",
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

    // Fresh request (within 20m short cache TTL) -> served directly from cache!
    const fresh19mTo = now + 19 * 60_000;
    const cachedAt19m = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: fresh19mTo,
    });
    expect(cachedAt19m.summary.buyPyth).toBe(750);

    const fresh20mTo = now + 20 * 60_000;
    const cachedAt20m = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: fresh20mTo,
      includeNonDirectional: false,
    });
    expect(cachedAt20m.buyers.map((b) => b.trader)).toEqual(["CachedBuyer"]);

    // Stale request (>20m from computedAt) -> bypasses cache and falls back cleanly to live tables (now empty)
    const staleOverview = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: now + 21 * 60_000,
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

  it("queries recentTrades with 3 lean indexes and serves exact hourly-bucket venue/router rollups for 6h", async () => {
    const t = convexTest(schema, modules);
    const hour0 = Math.floor(1_750_000_000_000 / HOUR_MS) * HOUR_MS;
    const hourPrev = hour0 - HOUR_MS;
    const hour1 = hour0 + HOUR_MS;
    const hour6 = hour0 + 6 * HOUR_MS;

    const trades = [
      // Inside prior hourly bucket (hour0 - 1h): excluded from 6h hourly-bucket window
      {
        signature: "SigPriorHourExcluded",
        slot: 99,
        blockTime: hourPrev + 45 * 60_000,
        kind: "BUY" as const,
        pythAmountRaw: "777000000",
        pythAmount: 777,
        counterMint: USDC_MINT,
        counterSymbol: "USDC",
        counterAmountRaw: "77700000",
        counterAmount: 77.7,
        counterDecimals: 6,
        usdValue: 77.7,
        priceUsd: 0.1,
        trader: "WalletPriorHour",
        feePayer: "WalletPriorHour",
        dex: "Phoenix",
        router: "Direct",
        poolAddress: "PoolP",
      },
      // Inside starting hourly bucket hour0 (included via hourly bucket boundaries without raw edge scans)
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
      // Inside 6h window [hour0, hour6]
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

    // overview("6h") uses hourly bucket boundaries [hour0..hour6]: excludes SigPriorHourExcluded, includes hour0..hour6
    const overview6h = await t.query(api.pythTrading.overview, {
      window: "6h",
      to,
    });
    expect(overview6h.truncated).toBe(false);
    expect(overview6h.summary).toMatchObject({
      buyPyth: 1_399,
      sellPyth: 150,
      netPyth: 1_249,
      arbPyth: 300,
      buyCount: 2,
      sellCount: 1,
      arbCount: 1,
    });

    // breakdown("6h") directional-only uses hourly venue/router rollups (excludes prior hour + ARB)
    const dirBreakdown = await t.query(api.pythTrading.breakdown, {
      window: "6h",
      to,
      includeNonDirectional: false,
    });
    expect(dirBreakdown.venuesExact).toBe(true);
    expect(dirBreakdown.venues).toEqual([
      {
        name: "Meteora DLMM",
        tradeCount: 1,
        pythVolume: 999,
        usdVolume: 99.9,
      },
      {
        name: "Orca Whirlpool",
        tradeCount: 2,
        pythVolume: 550,
        usdVolume: 55,
      },
    ]);
    expect(dirBreakdown.routers).toEqual([
      { name: "Direct", tradeCount: 1, pythVolume: 999, usdVolume: 99.9 },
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
        name: "Meteora DLMM",
        tradeCount: 1,
        pythVolume: 999,
        usdVolume: 99.9,
      },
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

    // Verify 1h overview still uses raw 1h trades (truncated: false)
    const overview1h = await t.query(api.pythTrading.overview, {
      window: "1h",
      to,
    });
    expect(overview1h.truncated).toBe(false);
    expect(overview1h.summary.arbPyth).toBe(300);
    expect(overview1h.summary.buyPyth).toBe(0);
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

  it("gates short-window (1h/6h/12h/24h) caches to 15m (14m jitter tolerance) and long-window (7d/30d/all) caches to 60m with patch-by-ID summaryCacheIds", async () => {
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

    // 1. Initial rollup: lastShortCacheRefreshAt & lastLongCacheRefreshAt undefined -> builds ALL 7 cached windows & caches summaryCacheIds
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
          docIds: Object.fromEntries(docs.map((d) => [d.key, d._id])),
          docCount: docs.length,
          lastShortCacheRefreshAt: state?.lastShortCacheRefreshAt,
          lastLongCacheRefreshAt: state?.lastLongCacheRefreshAt,
          summaryCacheIds: state?.summaryCacheIds,
        };
      });

    const snap0 = await getCacheTimes();
    expect(snap0.lastShortCacheRefreshAt).toBe(t0);
    expect(snap0.lastLongCacheRefreshAt).toBe(t0);
    expect(snap0.docCount).toBe(7);
    expect(snap0.summaryCacheIds).toEqual(snap0.docIds);
    expect(snap0.times).toEqual({
      "1h": t0,
      "6h": t0,
      "12h": t0,
      "24h": t0,
      "7d": t0,
      "30d": t0,
      all: t0,
    });

    // 2. +2m with 0 new trades -> short (<14m) & long (<58m) both gated -> complete no-op skip!
    const t2m = t0 + 2 * 60_000;
    const rNoop = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: t2m,
    });
    expect(rNoop.processedCount).toBe(0);
    expect(rNoop.refreshedCache).toBe(false);
    expect((await getCacheTimes()).times).toEqual(snap0.times);

    // 3. +13m with 1 new trade -> folds into incremental buckets (watermark advances!),
    //    but skips summary cache rebuild because <14m since lastShortCacheRefreshAt!
    const t13m = t0 + 13 * 60_000;
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "SigRecent2",
          slot: 21,
          blockTime: t13m - 30_000,
          kind: "BUY",
          pythAmount: 300,
          usdValue: 30,
          trader: "RecentBuyer",
        }),
      ],
      source: "webhook",
      receivedAt: t13m,
    });
    const rShortTrade = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t13m },
    );
    expect(rShortTrade.processedCount).toBe(1);
    expect(rShortTrade.refreshedCache).toBe(false);

    const snap13m = await getCacheTimes();
    expect(snap13m.lastShortCacheRefreshAt).toBe(t0);
    expect(snap13m.lastLongCacheRefreshAt).toBe(t0);
    expect(snap13m.times).toEqual(snap0.times);

    // Verify incremental rollup bucket already includes the new trade (200 + 300 = 500)
    const currentHourStart = Math.floor(t0 / HOUR_MS) * HOUR_MS;
    const bucketAt13m = await t.run(async (ctx) =>
      ctx.db
        .query("pythDexBuckets")
        .withIndex("by_bucketStart", (q) => q.eq("bucketStart", currentHourStart))
        .unique(),
    );
    expect(bucketAt13m?.buyPyth).toBe(500);
    expect(bucketAt13m?.buyCount).toBe(2);

    // Cached 24h stays at computedAt=t0, while live delta overlay immediately surfaces SigRecent2 (200 + 300 = 500)!
    const ov24hBeforeGate = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: t13m,
    });
    expect(ov24hBeforeGate.summary.buyPyth).toBe(500);

    // 4. +14m30s from t0 (15m cron with 30s early jitter) -> short gate opens -> patches ONLY short docs in-place by ID!
    const t14m30s = t0 + 14 * 60_000 + 30_000;
    const rShortDue = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t14m30s },
    );
    expect(rShortDue.processedCount).toBe(0);
    expect(rShortDue.refreshedCache).toBe(true);
    const snap14m30s = await getCacheTimes();
    expect(snap14m30s.lastShortCacheRefreshAt).toBe(t14m30s);
    expect(snap14m30s.lastLongCacheRefreshAt).toBe(t0);
    // Warm patch-by-ID preserves the exact same 7 document IDs without re-creating rows
    expect(snap14m30s.docCount).toBe(7);
    expect(snap14m30s.docIds).toEqual(snap0.docIds);
    expect(snap14m30s.summaryCacheIds).toEqual(snap0.docIds);
    expect(snap14m30s.times).toEqual({
      "1h": t14m30s,
      "6h": t14m30s,
      "12h": t14m30s,
      "24h": t14m30s,
      "7d": t0,
      "30d": t0,
      all: t0,
    });

    // Short 24h cache now reflects both recent trades (200 + 300 = 500) with ZERO double-counting
    const ov24hAfterGate = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: t14m30s + 4 * 60_000,
    });
    expect(ov24hAfterGate.summary.buyPyth).toBe(500);

    // Long "all" cache stays at computedAt=t0 (within 70m long TTL), while live delta overlay immediately adds SigRecent2 -> 1500!
    const ovAllCached = await t.query(api.pythTrading.overview, {
      window: "all",
      to: t0 + 30 * 60_000,
    });
    expect(ovAllCached.summary.buyPyth).toBe(1_500);

    // 5. +59m from t0 (within 2m hourly jitter tolerance) -> refreshes both short & long in-place by ID!
    const t59m = t0 + 59 * 60_000;
    const rHourly = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t59m },
    );
    expect(rHourly.processedCount).toBe(0);
    expect(rHourly.refreshedCache).toBe(true);
    const snap59m = await getCacheTimes();
    expect(snap59m.lastShortCacheRefreshAt).toBe(t59m);
    expect(snap59m.lastLongCacheRefreshAt).toBe(t59m);
    expect(snap59m.docIds).toEqual(snap0.docIds);
    expect(snap59m.times).toEqual({
      "1h": t59m,
      "6h": t59m,
      "12h": t59m,
      "24h": t59m,
      "7d": t59m,
      "30d": t59m,
      all: t59m,
    });

    // Long "all" cache now reflects both 40d-old trade (1000) + recent trades (200 + 300) = 1500 (zero double-counting!)
    const ovAllUpdated = await t.query(api.pythTrading.overview, {
      window: "all",
      to: t59m,
    });
    expect(ovAllUpdated.summary.buyPyth).toBe(1_500);

    // 6. Out-of-band deletion of 1 cached doc self-heals on next refresh & updates summaryCacheIds["24h"]
    const deleted24hId = snap59m.docIds["24h"];
    await t.run(async (ctx) => {
      await ctx.db.delete(deleted24hId);
    });

    const t60m = t59m + 60_000;
    const rForced = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: t60m, force: true },
    );
    expect(rForced.processedCount).toBe(0);
    expect(rForced.refreshedCache).toBe(true);
    const snap60m = await getCacheTimes();
    expect(snap60m.lastShortCacheRefreshAt).toBe(t60m);
    expect(snap60m.lastLongCacheRefreshAt).toBe(t60m);
    expect(snap60m.docCount).toBe(7);
    expect(snap60m.summaryCacheIds?.["24h"]).not.toBe(deleted24hId);
    expect(snap60m.summaryCacheIds).toEqual(snap60m.docIds);
    expect(snap60m.times).toEqual({
      "1h": t60m,
      "6h": t60m,
      "12h": t60m,
      "24h": t60m,
      "7d": t60m,
      "30d": t60m,
      all: t60m,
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

  it("computes 6h and 24h summary caches purely from hourly/daily buckets without scanning raw boundary trades", async () => {
    const t = convexTest(schema, modules);
    // Align inside a single UTC day (18:35 UTC -> 6h starts at 12:35, 24h starts prev day 18:35)
    const DAY_MS = 24 * HOUR_MS;
    const dayStart = Math.floor(1_772_000_000_000 / DAY_MS) * DAY_MS;
    const now = dayStart + 18 * HOUR_MS + 35 * 60_000;

    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        // Outside 24h window (26h ago)
        makeBaseTrade({
          signature: "SigBucket26h",
          slot: 1,
          blockTime: now - 26 * HOUR_MS,
          kind: "BUY",
          pythAmount: 1_000,
          usdValue: 100,
          trader: "TraderOld26h",
          dex: "Phoenix",
          router: "Direct",
        }),
        // Inside 24h window, outside 6h window (20h ago)
        makeBaseTrade({
          signature: "SigBucket20h",
          slot: 2,
          blockTime: now - 20 * HOUR_MS,
          kind: "SELL",
          pythAmount: 300,
          usdValue: 30,
          trader: "Trader20h",
          dex: "Raydium CLMM",
          router: "Titan",
        }),
        // Inside 6h & 24h window, inside starting hour boundary (6h20m ago -> same hourStart as now - 6h)
        makeBaseTrade({
          signature: "SigBucket6hBoundary",
          slot: 3,
          blockTime: dayStart + 12 * HOUR_MS + 5 * 60_000,
          kind: "BUY",
          pythAmount: 400,
          usdValue: 40,
          trader: "Trader6h",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
        // Inside 1h, 6h, 24h window (20m ago)
        makeBaseTrade({
          signature: "SigBucket20m",
          slot: 4,
          blockTime: now - 20 * 60_000,
          kind: "BUY",
          pythAmount: 250,
          usdValue: 25,
          trader: "Trader1h",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
      ],
      source: "webhook",
      receivedAt: now,
    });

    // Fold all trades into hourly & daily rollup buckets
    await t.mutation(internal.pythTrading.runIncrementalRollups, { now });

    // Wipe ALL raw pythDexTrades and existing summary caches, then force a rebuild.
    // 6h & 24h MUST rebuild identically purely from hourly/daily rollup buckets!
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("pythDexTrades").collect()) {
        await ctx.db.delete(row._id);
      }
      for (const row of await ctx.db.query("pythDexSummaryCache").collect()) {
        await ctx.db.delete(row._id);
      }
    });

    const rebuildNow = now + 60_000;
    const rebuilt = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: rebuildNow,
      force: true,
    });
    expect(rebuilt.refreshedCache).toBe(true);

    // 1h uses raw trades1h -> empty after raw trade wipe
    const ov1h = await t.query(api.pythTrading.overview, {
      window: "1h",
      to: rebuildNow,
    });
    expect(ov1h.summary.buyPyth).toBe(0);

    // 6h computed purely from hourly buckets [12:00..18:00] = 400 + 250 = 650 PYTH
    const ov6h = await t.query(api.pythTrading.overview, {
      window: "6h",
      to: rebuildNow,
    });
    expect(ov6h.truncated).toBe(false);
    expect(ov6h.summary).toMatchObject({
      buyPyth: 650,
      sellPyth: 0,
      netPyth: 650,
      buyCount: 2,
      sellCount: 0,
    });

    const bd6h = await t.query(api.pythTrading.breakdown, {
      window: "6h",
      to: rebuildNow,
      includeNonDirectional: false,
    });
    expect(bd6h.venuesExact).toBe(true);
    expect(bd6h.tradersExact).toBe(true);
    expect(bd6h.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 2, pythVolume: 650, usdVolume: 65 },
    ]);

    // 24h computed purely from hourly buckets = 650 buy + 300 sell
    const ov24h = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: rebuildNow,
    });
    expect(ov24h.truncated).toBe(false);
    expect(ov24h.summary).toMatchObject({
      buyPyth: 650,
      sellPyth: 300,
      netPyth: 350,
      buyCount: 2,
      sellCount: 1,
    });

    const bd24h = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: rebuildNow,
      includeNonDirectional: false,
    });
    expect(bd24h.venuesExact).toBe(true);
    expect(bd24h.tradersExact).toBe(true);
    expect(bd24h.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 2, pythVolume: 650, usdVolume: 65 },
      { name: "Raydium CLMM", tradeCount: 1, pythVolume: 300, usdVolume: 30 },
    ]);

    // Live uncached fallback (past 20m TTL) matches cached bucket-only results identically
    const fallback6h = await t.query(api.pythTrading.overview, {
      window: "6h",
      to: rebuildNow + 21 * 60_000,
    });
    expect(fallback6h.summary).toEqual(ov6h.summary);
  });

  it("records pythSeenNonSwapSigs from webhook & insertWebhookTrades, skips them in filterExistingSignatures, and prunes >48h in bounded 500-row batches", async () => {
    const t = convexTest(schema, modules);
    const now = 1_775_000_000_000;

    // 1. insertWebhookTrades deduplicates nonSwapSignatures, ignores trade sigs, and caps per call at 200
    const tradeSig = "SwapSigPrimary1";
    const bulkNonSwaps = [
      tradeSig,
      "NonSwapDedupA",
      "NonSwapDedupA",
      "",
      ...Array.from({ length: 210 }, (_, i) => `NonSwapCapped_${i}`),
    ];
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: tradeSig,
          blockTime: now - 10_000,
        }),
      ],
      nonSwapSignatures: bulkNonSwaps,
      source: "webhook",
      receivedAt: now,
    });

    const seenRowsAfterBulk = await t.run(async (ctx) =>
      ctx.db.query("pythSeenNonSwapSigs").collect(),
    );
    expect(seenRowsAfterBulk).toHaveLength(200);
    expect(seenRowsAfterBulk.some((r) => r.signature === tradeSig)).toBe(false);
    expect(seenRowsAfterBulk.some((r) => r.signature === "NonSwapDedupA")).toBe(
      true,
    );

    // Re-inserting an existing non-swap sig is a no-op (no duplicate row)
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [],
      nonSwapSignatures: ["NonSwapDedupA"],
      source: "webhook",
      receivedAt: now + 1_000,
    });
    const seenRowsAfterDup = await t.run(async (ctx) =>
      ctx.db.query("pythSeenNonSwapSigs").collect(),
    );
    expect(seenRowsAfterDup).toHaveLength(200);

    // 2. filterExistingSignatures checks BOTH pythDexTrades AND pythSeenNonSwapSigs in input order
    const filtered = await t.query(internal.pythTrading.filterExistingSignatures, {
      signatures: [
        "BrandNewUnseenSig",
        "NonSwapDedupA",
        tradeSig,
        "NonSwapCapped_0",
        "AnotherUnseenSig",
      ],
    });
    expect(filtered).toEqual(["NonSwapDedupA", tradeSig, "NonSwapCapped_0"]);

    // 3. POST /helius/pyth-trades records succeeded non-swap tx signatures even when trades=0 & newOwners=0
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
      process.env.HELIUS_WEBHOOK_SECRET = "nonswap-webhook-secret";
      process.env.PYTH_TRADING_SYNC_ENABLED = "true";

      const nonSwapWebhookPayload = [
        {
          slot: 12_345,
          blockTime: Math.floor(now / 1_000),
          transaction: {
            signatures: ["WebhookMevNonSwapSig1"],
            message: {
              header: { numRequiredSignatures: 1 },
              accountKeys: ["MevSearcherFeePayer", "SomeProgram"],
              instructions: [{ programIdIndex: 1 }],
            },
          },
          meta: {
            err: null,
            fee: 5_000,
            preTokenBalances: [],
            postTokenBalances: [],
            innerInstructions: [],
          },
        },
      ];

      const webhookRes = await t.fetch("/helius/pyth-trades", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "nonswap-webhook-secret",
        },
        body: JSON.stringify(nonSwapWebhookPayload),
      });
      expect(webhookRes.status).toBe(200);

      const postWebhookFilter = await t.query(
        internal.pythTrading.filterExistingSignatures,
        { signatures: ["WebhookMevNonSwapSig1", "UnknownSig"] },
      );
      expect(postWebhookFilter).toEqual(["WebhookMevNonSwapSig1"]);
    } finally {
      fetchSpy.mockRestore();
      if (prevSecret === undefined) delete process.env.HELIUS_WEBHOOK_SECRET;
      else process.env.HELIUS_WEBHOOK_SECRET = prevSecret;
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
    }

    // 4. pruneOldTrades prunes pythSeenNonSwapSigs older than 48h in bounded 500-row batches
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("pythSeenNonSwapSigs").collect()) {
        await ctx.db.delete(row._id);
      }
      const expiredSeenAt = now - 49 * HOUR_MS;
      for (let i = 0; i < 505; i++) {
        await ctx.db.insert("pythSeenNonSwapSigs", {
          signature: `ExpiredNonSwap_${i}`,
          seenAt: expiredSeenAt - i,
        });
      }
      await ctx.db.insert("pythSeenNonSwapSigs", {
        signature: "FreshNonSwap_47h",
        seenAt: now - 47 * HOUR_MS,
      });
      await ctx.db.insert("pythSeenNonSwapSigs", {
        signature: "FreshNonSwap_1h",
        seenAt: now - HOUR_MS,
      });
    });

    vi.useFakeTimers();
    try {
      const pass1 = await t.mutation(internal.pythTrading.pruneOldTrades, {
        now,
      });
      expect(pass1).toEqual({ deletedCount: 0, hasMore: true });
      vi.clearAllTimers();

      const midCount = await t.run(async (ctx) =>
        (await ctx.db.query("pythSeenNonSwapSigs").collect()).length,
      );
      // 505 expired - 500 deleted + 2 fresh = 7 remaining
      expect(midCount).toBe(7);

      const pass2 = await t.mutation(internal.pythTrading.pruneOldTrades, {
        now,
      });
      expect(pass2).toEqual({ deletedCount: 0, hasMore: false });
      vi.clearAllTimers();

      const remainingSigs = await t.run(async (ctx) =>
        (await ctx.db.query("pythSeenNonSwapSigs").collect())
          .map((r) => r.signature)
          .sort(),
      );
      expect(remainingSigs).toEqual(["FreshNonSwap_1h", "FreshNonSwap_47h"]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("skips webhook-seen non-swaps during syncTrades reconciliation and persists newly fetched non-swaps to pythSeenNonSwapSigs", async () => {
    const t = convexTest(schema, modules);
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;
    const prevHeliusKey = process.env.HELIUS_API_KEY;
    const now = 1_776_000_000_000;

    // Seed active pool (already anchored at an initial cursor) and 1 webhook-seen non-swap signature
    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: now - 60_000,
      pools: [
        {
          poolAddress: "PoolReconcileNonSwap",
          dex: "Orca",
          poolType: "Whirlpool",
          quoteMint: USDC_MINT,
          quoteSymbol: "USDC",
          pythVaults: ["VaultReconcilePyth"],
          liquidityUsd: 100_000,
          volume24hUsd: 250_000,
        },
      ],
    });
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [
        {
          poolAddress: "PoolReconcileNonSwap",
          lastSignature: "InitialAnchoredSig",
          lastSlot: 9_990,
        },
      ],
      syncedAt: now - 45_000,
      status: "ok",
      error: null,
    });
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [],
      nonSwapSignatures: ["WebhookAlreadySeenNonSwap"],
      source: "webhook",
      receivedAt: now - 30_000,
    });

    const fetchedGetTransactionSigs: string[] = [];
    let rpcCycle = 0;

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

        // Batch getTransaction calls arrive as JSON-RPC array
        if (Array.isArray(body)) {
          const results = body.map((req: { id: number; method: string; params?: unknown[] }) => {
            if (req.method === "getTransaction") {
              const sig = String(req.params?.[0] ?? "");
              fetchedGetTransactionSigs.push(sig);
              return {
                jsonrpc: "2.0",
                id: req.id,
                result: {
                  slot: 9_999,
                  blockTime: Math.floor(now / 1_000),
                  transaction: {
                    signatures: [sig],
                    message: {
                      accountKeys: [{ pubkey: "MevFeePayer", signer: true }],
                      instructions: [],
                    },
                  },
                  meta: {
                    err: null,
                    fee: 5_000,
                    preTokenBalances: [],
                    postTokenBalances: [],
                    innerInstructions: [],
                  },
                },
              };
            }
            return { jsonrpc: "2.0", id: req.id, result: null };
          });
          return new Response(JSON.stringify(results), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (body?.method === "getSignaturesForAddress") {
          rpcCycle += 1;
          const sigEntries =
            rpcCycle === 1
              ? [
                  { signature: "ReconcileDiscoveredNonSwap", err: null, slot: 9_999 },
                  { signature: "WebhookAlreadySeenNonSwap", err: null, slot: 9_998 },
                ]
              : [
                  { signature: "ReconcileDiscoveredNonSwap", err: null, slot: 9_999 },
                ];
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id ?? 1,
              result: sigEntries,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

    try {
      process.env.PYTH_TRADING_SYNC_ENABLED = "true";
      process.env.HELIUS_API_KEY = "dummy-helius-key";

      // Cycle 1: skips WebhookAlreadySeenNonSwap, fetches ONLY ReconcileDiscoveredNonSwap,
      // classifies it to null, and persists it into pythSeenNonSwapSigs.
      const res1 = await t.action(internal.pythTradingSync.syncTrades, {
        force: true,
      });
      expect(res1).toEqual({
        poolsPolled: 1,
        checkedSignatures: 1,
        newTrades: 0,
      });
      expect(fetchedGetTransactionSigs).toEqual(["ReconcileDiscoveredNonSwap"]);

      const storedNonSwaps = await t.run(async (ctx) =>
        (await ctx.db.query("pythSeenNonSwapSigs").collect())
          .map((r) => r.signature)
          .sort(),
      );
      expect(storedNonSwaps).toEqual([
        "ReconcileDiscoveredNonSwap",
        "WebhookAlreadySeenNonSwap",
      ]);

      // Cycle 2: even if ReconcileDiscoveredNonSwap appears again, filterExistingSignatures
      // skips it so ZERO getTransaction RPC calls are made!
      const res2 = await t.action(internal.pythTradingSync.syncTrades, {
        force: true,
      });
      expect(res2).toEqual({
        poolsPolled: 1,
        checkedSignatures: 0,
        newTrades: 0,
      });
      expect(fetchedGetTransactionSigs).toEqual(["ReconcileDiscoveredNonSwap"]);
    } finally {
      fetchSpy.mockRestore();
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
      if (prevHeliusKey === undefined) delete process.env.HELIUS_API_KEY;
      else process.env.HELIUS_API_KEY = prevHeliusKey;
    }
  });

  it("caches trackingSince, latestPriceUsd, and lastTradeAt on pythDexSyncState with 1-doc fallbacks on status when unset", async () => {
    const t = convexTest(schema, modules);
    const hour = Math.floor(1_780_000_000_000 / HOUR_MS) * HOUR_MS;

    // 1. Empty DB returns null for all 3 fields
    const emptyStatus = await t.query(api.pythTrading.status, {});
    expect(emptyStatus.state.trackingSince).toBeNull();
    expect(emptyStatus.state.latestPriceUsd).toBeNull();
    expect(emptyStatus.state.lastTradeAt).toBeNull();

    // 2. After insertWebhookTrades (before rollup), status falls back cleanly to 1-doc indexed reads
    const tEarly = hour + 10_000;
    const tMid = hour + 20_000;
    const tLate = hour + 30_000;
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "MetaMid",
          blockTime: tMid,
          pythAmount: 100,
          usdValue: 4.2,
          priceUsd: 0.042,
        }),
        makeBaseTrade({
          signature: "MetaEarly",
          blockTime: tEarly,
          pythAmount: 100,
          usdValue: 4.0,
          priceUsd: 0.04,
        }),
        makeBaseTrade({
          signature: "MetaLatePriced",
          blockTime: tLate,
          pythAmount: 100,
          usdValue: 4.5,
          priceUsd: 0.045,
        }),
      ],
      source: "webhook",
      receivedAt: tLate + 1_000,
    });

    const preRollupStatus = await t.query(api.pythTrading.status, {});
    expect(preRollupStatus.state.trackingSince).toBe(tEarly);
    expect(preRollupStatus.state.lastTradeAt).toBe(tLate);
    expect(preRollupStatus.state.latestPriceUsd).toBe(0.045);

    // 3. runIncrementalRollups caches all 3 fields onto pythDexSyncState
    await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: tLate + 5_000,
    });

    const stateDoc1 = await t.run(async (ctx) =>
      ctx.db
        .query("pythDexSyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
    );
    expect(stateDoc1?.trackingSince).toBe(tEarly);
    expect(stateDoc1?.lastTradeAt).toBe(tLate);
    expect(stateDoc1?.latestPriceUsd).toBe(0.045);

    // 4. Out-of-order older backfill lowers trackingSince without regressing lastTradeAt/latestPriceUsd,
    //    and newer null-priced trade advances lastTradeAt without clearing latestPriceUsd
    const tOlderBackfill = hour - 30 * 60_000;
    const tNewerNullPrice = tLate + 60_000;
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "MetaOlderBackfill",
          blockTime: tOlderBackfill,
          pythAmount: 100,
          usdValue: 3.8,
          priceUsd: 0.038,
        }),
        makeBaseTrade({
          signature: "MetaNewerNullPrice",
          blockTime: tNewerNullPrice,
          pythAmount: 100,
          usdValue: null,
          priceUsd: null,
        }),
      ],
      source: "reconcile",
      receivedAt: tNewerNullPrice + 1_000,
    });

    await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: tNewerNullPrice + 5_000,
    });

    const statusAfterUpdate = await t.query(api.pythTrading.status, {});
    expect(statusAfterUpdate.state.trackingSince).toBe(tOlderBackfill);
    expect(statusAfterUpdate.state.lastTradeAt).toBe(tNewerNullPrice);
    expect(statusAfterUpdate.state.latestPriceUsd).toBe(0.045);

    // 5. recordSyncBatch updates cached metadata when newer priced trades are inserted directly
    const tDirectNewer = tNewerNullPrice + 30_000;
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [
        makeBaseTrade({
          signature: "MetaDirectSync",
          blockTime: tDirectNewer,
          pythAmount: 100,
          usdValue: 5.1,
          priceUsd: 0.051,
        }),
      ],
      poolCursors: [],
      syncedAt: tDirectNewer + 1_000,
      status: "ok",
      error: null,
    });

    // Wipe raw trades and buckets to prove status reads purely from cached pythDexSyncState (0 fallback reads)
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("pythDexTrades").collect()) {
        await ctx.db.delete(row._id);
      }
      for (const row of await ctx.db.query("pythDexBuckets").collect()) {
        await ctx.db.delete(row._id);
      }
    });

    const cachedOnlyStatus = await t.query(api.pythTrading.status, {});
    expect(cachedOnlyStatus.state.trackingSince).toBe(tOlderBackfill);
    expect(cachedOnlyStatus.state.lastTradeAt).toBe(tDirectNewer);
    expect(cachedOnlyStatus.state.latestPriceUsd).toBe(0.051);
  });

  it("backfills trackingSince, lastTradeAt, and latestPriceUsd on existing DBs before and during runIncrementalRollups", async () => {
    const t = convexTest(schema, modules);
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;
    const hour = Math.floor(1_781_000_000_000 / HOUR_MS) * HOUR_MS;
    const historicalBucketStart = hour - 48 * HOUR_MS;
    const latestTradeTime = hour + 12_000;

    try {
      // Simulate existing paused dev DB: historical bucket (older than retained raw trades),
      // recent raw trade, and syncState WITHOUT trackingSince/lastTradeAt/latestPriceUsd.
      await t.run(async (ctx) => {
        await ctx.db.insert("pythDexBuckets", {
          bucketStart: historicalBucketStart,
          buyPyth: 500,
          sellPyth: 0,
          arbPyth: 0,
          intermediatePyth: 0,
          buyUsd: 20,
          sellUsd: 0,
          arbUsd: 0,
          intermediateUsd: 0,
          buyCount: 1,
          sellCount: 0,
          arbCount: 0,
          intermediateCount: 0,
        });
        await ctx.db.insert(
          "pythDexTrades",
          makeBaseTrade({
            signature: "PausedDevLatest",
            blockTime: latestTradeTime,
            pythAmount: 1_000,
            usdValue: 48,
            priceUsd: 0.048,
          }),
        );
        await ctx.db.insert("pythDexSyncState", {
          key: "main",
          trackedPoolCount: 10,
          totalTradesStored: 100,
          lastSyncAt: latestTradeTime,
        });
      });

      process.env.PYTH_TRADING_SYNC_ENABLED = "false";

      // While paused, status falls back cleanly to 1-doc indexed reads (earliest bucket + latest trade)
      const pausedStatus = await t.query(api.pythTrading.status, {});
      expect(pausedStatus.state.trackingSince).toBe(historicalBucketStart);
      expect(pausedStatus.state.lastTradeAt).toBe(latestTradeTime);
      expect(pausedStatus.state.latestPriceUsd).toBe(0.048);

      // Forced rollup backfills all 3 fields onto pythDexSyncState once
      await t.mutation(internal.pythTrading.runIncrementalRollups, {
        now: latestTradeTime + 5_000,
        force: true,
      });

      const backfilledState = await t.run(async (ctx) =>
        ctx.db
          .query("pythDexSyncState")
          .withIndex("by_key", (q) => q.eq("key", "main"))
          .unique(),
      );
      expect(backfilledState?.trackingSince).toBe(historicalBucketStart);
      expect(backfilledState?.lastTradeAt).toBe(latestTradeTime);
      expect(backfilledState?.latestPriceUsd).toBe(0.048);
    } finally {
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
    }
  });

  it("filters recentTrades by minUsd (excluding null and below-threshold rows) and combines cleanly with kind, dex, and trader", async () => {
    const t = convexTest(schema, modules);
    const base = 1_782_000_000_000;

    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "TradeNullUsd",
          blockTime: base + 1_000,
          kind: "BUY",
          usdValue: null,
          priceUsd: null,
          trader: "WhaleWallet",
          dex: "Orca Whirlpool",
        }),
        makeBaseTrade({
          signature: "TradeSmall50",
          blockTime: base + 2_000,
          kind: "BUY",
          usdValue: 50,
          trader: "WhaleWallet",
          dex: "Orca Whirlpool",
        }),
        makeBaseTrade({
          signature: "TradeExact100",
          blockTime: base + 3_000,
          kind: "BUY",
          usdValue: 100,
          trader: "WhaleWallet",
          dex: "Orca Whirlpool",
        }),
        makeBaseTrade({
          signature: "TradeMid999",
          blockTime: base + 4_000,
          kind: "SELL",
          usdValue: 999.99,
          trader: "RetailWallet",
          dex: "Raydium CLMM",
        }),
        makeBaseTrade({
          signature: "TradeWhale1000",
          blockTime: base + 5_000,
          kind: "BUY",
          usdValue: 1_000,
          trader: "WhaleWallet",
          dex: "Orca Whirlpool",
        }),
        makeBaseTrade({
          signature: "TradeMega15000",
          blockTime: base + 6_000,
          kind: "SELL",
          usdValue: 15_000,
          trader: "WhaleWallet",
          dex: "Raydium CLMM",
        }),
      ],
      source: "webhook",
      receivedAt: base + 10_000,
    });

    // Unfiltered & minUsd: 0 return all 6 trades (including null usdValue)
    const allTrades = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(allTrades.page).toHaveLength(6);

    const zeroMin = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 20, cursor: null },
      minUsd: 0,
    });
    expect(zeroMin.page).toHaveLength(6);

    // minUsd: 100 excludes null & 50, includes exact 100 + higher
    const min100 = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 20, cursor: null },
      minUsd: 100,
    });
    expect(min100.page.map((r) => r.signature)).toEqual([
      "TradeMega15000",
      "TradeWhale1000",
      "TradeMid999",
      "TradeExact100",
    ]);

    // minUsd: 1000 excludes 999.99, includes exact 1000 + 15000
    const min1000 = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 20, cursor: null },
      minUsd: 1_000,
    });
    expect(min1000.page.map((r) => r.signature)).toEqual([
      "TradeMega15000",
      "TradeWhale1000",
    ]);

    // Combines cleanly with kind + dex + trader
    const whaleOrcaBuys = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 20, cursor: null },
      trader: "WhaleWallet",
      dex: "Orca Whirlpool",
      kind: "BUY",
      minUsd: 100,
    });
    expect(whaleOrcaBuys.page.map((r) => r.signature)).toEqual([
      "TradeWhale1000",
      "TradeExact100",
    ]);

    // Combines cleanly with trader + kind + minUsd: 10000
    const megaSells = await t.query(api.pythTrading.recentTrades, {
      paginationOpts: { numItems: 20, cursor: null },
      trader: "WhaleWallet",
      kind: "SELL",
      minUsd: 10_000,
    });
    expect(megaSells.page.map((r) => r.signature)).toEqual(["TradeMega15000"]);
    expect(megaSells.isDone).toBe(true);
    expect(typeof megaSells.continueCursor).toBe("string");
  });

  it("anchors first-sync pools (lastSignature unset) with limit: 1 and zero getTransaction calls before reconciling incrementally", async () => {
    const t = convexTest(schema, modules);
    const prevToggle = process.env.PYTH_TRADING_SYNC_ENABLED;
    const prevHeliusKey = process.env.HELIUS_API_KEY;
    const now = 1_785_000_000_000;

    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: now - 60_000,
      pools: [
        {
          poolAddress: "PoolQuietLaunch",
          dex: "Orca",
          poolType: "Whirlpool",
          quoteMint: USDC_MINT,
          quoteSymbol: "USDC",
          pythVaults: ["VaultQuietLaunchPyth"],
          liquidityUsd: 80_000,
          volume24hUsd: 120_000,
        },
      ],
    });

    const sigRequests: Array<{ limit?: number; until?: string }> = [];
    const getTxCalls: string[] = [];
    let sigCallCount = 0;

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

        if (Array.isArray(body)) {
          const results = body.map(
            (req: { id: number; method: string; params?: unknown[] }) => {
              if (req.method === "getTransaction") {
                const sig = String(req.params?.[0] ?? "");
                getTxCalls.push(sig);
                return {
                  jsonrpc: "2.0",
                  id: req.id,
                  result: {
                    slot: 12_001,
                    blockTime: Math.floor(now / 1_000),
                    transaction: {
                      signatures: [sig],
                      message: {
                        accountKeys: [{ pubkey: "QuietFeePayer", signer: true }],
                        instructions: [],
                      },
                    },
                    meta: {
                      err: null,
                      fee: 5_000,
                      preTokenBalances: [],
                      postTokenBalances: [],
                      innerInstructions: [],
                    },
                  },
                };
              }
              return { jsonrpc: "2.0", id: req.id, result: null };
            },
          );
          return new Response(JSON.stringify(results), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (body?.method === "getSignaturesForAddress") {
          sigCallCount += 1;
          const opts = (body.params?.[1] ?? {}) as {
            limit?: number;
            until?: string;
          };
          sigRequests.push({ limit: opts.limit, until: opts.until });

          const result =
            sigCallCount === 1
              ? [
                  {
                    signature: "AnchorHeadSig_PreLaunch",
                    slot: 12_000,
                    blockTime: Math.floor((now - 12 * HOUR_MS) / 1_000),
                    err: null,
                  },
                ]
              : [
                  {
                    signature: "PostLaunchNewSig1",
                    slot: 12_001,
                    blockTime: Math.floor(now / 1_000),
                    err: null,
                  },
                ];

          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });

    try {
      process.env.PYTH_TRADING_SYNC_ENABLED = "true";
      process.env.HELIUS_API_KEY = "dummy-helius-key";

      // 1. First sync on unsynced pool: fetches limit=1, makes ZERO getTransaction calls, ingests 0 trades, anchors lastSignature
      const firstSync = await t.action(internal.pythTradingSync.syncTrades, {
        force: true,
      });
      expect(firstSync).toEqual({
        poolsPolled: 1,
        checkedSignatures: 0,
        newTrades: 0,
      });
      expect(sigRequests[0]).toEqual({ limit: 1, until: undefined });
      expect(getTxCalls).toEqual([]);

      const poolsAfterAnchor = await t.query(
        internal.pythTrading.listActivePools,
        {},
      );
      expect(poolsAfterAnchor[0].lastSignature).toBe("AnchorHeadSig_PreLaunch");
      const tradesAfterAnchor = await t.run(async (ctx) =>
        ctx.db.query("pythDexTrades").collect(),
      );
      expect(tradesAfterAnchor).toHaveLength(0);

      // 2. Subsequent sync uses until=AnchorHeadSig_PreLaunch and incrementally fetches PostLaunchNewSig1
      const secondSync = await t.action(internal.pythTradingSync.syncTrades, {
        force: true,
      });
      expect(secondSync).toEqual({
        poolsPolled: 1,
        checkedSignatures: 1,
        newTrades: 0,
      });
      expect(sigRequests[1]).toEqual({
        limit: 100,
        until: "AnchorHeadSig_PreLaunch",
      });
      expect(getTxCalls).toEqual(["PostLaunchNewSig1"]);

      const poolsAfterSecond = await t.query(
        internal.pythTrading.listActivePools,
        {},
      );
      expect(poolsAfterSecond[0].lastSignature).toBe("PostLaunchNewSig1");
      expect(poolsAfterSecond[0].lastSlot).toBe(12_001);
    } finally {
      fetchSpy.mockRestore();
      if (prevToggle === undefined) delete process.env.PYTH_TRADING_SYNC_ENABLED;
      else process.env.PYTH_TRADING_SYNC_ENABLED = prevToggle;
      if (prevHeliusKey === undefined) delete process.env.HELIUS_API_KEY;
      else process.env.HELIUS_API_KEY = prevHeliusKey;
    }
  });

  it("resets pre-cutoff trades, rollups, and summary caches in bounded batches via resetBeforeTimestamp and rebuilds clean trackingSince", async () => {
    const t = convexTest(schema, modules);
    const cutoffMs = Math.floor(1_790_000_000_000 / HOUR_MS) * HOUR_MS;

    // Seed pool + lastGoodPrices so we verify they are preserved across reset
    await t.mutation(internal.pythTrading.upsertPools, {
      discoveredAt: cutoffMs - 5 * HOUR_MS,
      pools: [
        {
          poolAddress: "PoolKeepCursor",
          dex: "Orca",
          poolType: "Whirlpool",
          quoteMint: USDC_MINT,
          quoteSymbol: "USDC",
          pythVaults: ["VaultKeepCursor"],
          liquidityUsd: 100_000,
          volume24hUsd: 200_000,
        },
      ],
    });
    await t.mutation(internal.pythTrading.recordSyncBatch, {
      trades: [],
      poolCursors: [
        {
          poolAddress: "PoolKeepCursor",
          lastSignature: "PreservedCursorSig",
          lastSlot: 55_000,
        },
      ],
      syncedAt: cutoffMs - HOUR_MS,
      status: "ok",
      error: null,
      lastGoodPythPrice: 0.095,
      lastGoodSolPrice: 148.5,
    });

    // Seed 3 pre-cutoff historical trades + 2 post-cutoff launch trades
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "PreCutoff1",
          blockTime: cutoffMs - 4 * HOUR_MS,
          kind: "BUY",
          pythAmount: 1_000,
          usdValue: 100,
          priceUsd: 0.1,
          trader: "PreTrader1",
        }),
        makeBaseTrade({
          signature: "PreCutoff2",
          blockTime: cutoffMs - 2 * HOUR_MS,
          kind: "SELL",
          pythAmount: 500,
          usdValue: 50,
          priceUsd: 0.1,
          trader: "PreTrader2",
        }),
        makeBaseTrade({
          signature: "PreCutoff3",
          blockTime: cutoffMs - 1_000,
          kind: "BUY",
          pythAmount: 250,
          usdValue: 25,
          priceUsd: 0.1,
          trader: "PreTrader3",
        }),
        makeBaseTrade({
          signature: "PostLaunch1",
          blockTime: cutoffMs + 30_000,
          kind: "BUY",
          pythAmount: 400,
          usdValue: 44,
          priceUsd: 0.11,
          trader: "LaunchBuyer",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
        makeBaseTrade({
          signature: "PostLaunch2",
          blockTime: cutoffMs + 90_000,
          kind: "SELL",
          pythAmount: 150,
          usdValue: 18,
          priceUsd: 0.12,
          trader: "LaunchSeller",
          dex: "Raydium CLMM",
          router: "Direct",
        }),
      ],
      source: "webhook",
      receivedAt: cutoffMs + 100_000,
    });

    await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: cutoffMs + 120_000,
    });

    const statusBefore = await t.query(api.pythTrading.status, {});
    expect(statusBefore.state.trackingSince).toBe(cutoffMs - 4 * HOUR_MS);
    expect(statusBefore.state.totalTradesStored).toBe(5);

    // Run resetBeforeTimestamp with small batchSize=2 to exercise multi-pass pagination
    let passes = 0;
    let done = false;
    while (!done) {
      passes += 1;
      const res = await t.mutation(internal.pythTrading.resetBeforeTimestamp, {
        cutoffMs,
        batchSize: 2,
      });
      done = res.done;
      if (passes > 20) throw new Error("resetBeforeTimestamp did not converge");
    }
    expect(passes).toBeGreaterThan(1);

    // Verify pre-cutoff trades and all rollup/cache tables are wiped, while post-cutoff trades & pool cursors survive
    const afterReset = await t.run(async (ctx) => ({
      tradeSigs: (await ctx.db.query("pythDexTrades").collect())
        .map((r) => r.signature)
        .sort(),
      buckets: await ctx.db.query("pythDexBuckets").collect(),
      venues: await ctx.db.query("pythDexVenueBuckets").collect(),
      routers: await ctx.db.query("pythDexRouterBuckets").collect(),
      traders: await ctx.db.query("pythDexTraderBuckets").collect(),
      caches: await ctx.db.query("pythDexSummaryCache").collect(),
      state: await ctx.db
        .query("pythDexSyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
      pool: await ctx.db
        .query("pythDexPools")
        .withIndex("by_poolAddress", (q) =>
          q.eq("poolAddress", "PoolKeepCursor"),
        )
        .unique(),
    }));
    expect(afterReset.tradeSigs).toEqual(["PostLaunch1", "PostLaunch2"]);
    expect(afterReset.buckets).toHaveLength(0);
    expect(afterReset.venues).toHaveLength(0);
    expect(afterReset.routers).toHaveLength(0);
    expect(afterReset.traders).toHaveLength(0);
    expect(afterReset.caches).toHaveLength(0);
    expect(afterReset.state?.lastRolledUpCreationTime).toBeUndefined();
    expect(afterReset.state?.trackingSince).toBeUndefined();
    expect(afterReset.state?.lastShortCacheRefreshAt).toBeUndefined();
    expect(afterReset.state?.lastLongCacheRefreshAt).toBeUndefined();
    expect(afterReset.state?.summaryCacheIds).toBeUndefined();
    expect(afterReset.state?.totalTradesStored).toBe(0);
    expect(afterReset.state?.lastTradeAt).toBeUndefined();
    expect(afterReset.state?.latestPriceUsd).toBeUndefined();
    expect(afterReset.state?.lastGoodPythPrice).toBe(0.095);
    expect(afterReset.pool?.lastSignature).toBe("PreservedCursorSig");

    // Forced rollup cleanly rebuilds strictly from >= cutoffMs trades
    const rebuildNow = cutoffMs + 180_000;
    const rebuilt = await t.mutation(
      internal.pythTrading.runIncrementalRollups,
      { now: rebuildNow, force: true },
    );
    expect(rebuilt.processedCount).toBe(2);
    expect(rebuilt.refreshedCache).toBe(true);

    const statusAfter = await t.query(api.pythTrading.status, {});
    expect(statusAfter.state.trackingSince).toBe(cutoffMs + 30_000);
    expect(statusAfter.state.totalTradesStored).toBe(2);
    expect(statusAfter.state.lastTradeAt).toBe(cutoffMs + 90_000);
    expect(statusAfter.state.latestPriceUsd).toBe(0.12);

    const ovAll = await t.query(api.pythTrading.overview, {
      window: "all",
      to: rebuildNow,
    });
    expect(ovAll.granularity).toBe("1h");
    expect(ovAll.summary).toMatchObject({
      buyPyth: 400,
      sellPyth: 150,
      netPyth: 250,
      buyUsd: 44,
      sellUsd: 18,
      buyCount: 1,
      sellCount: 1,
    });
  });

  it("overlays live post-watermark trades onto cached overview and breakdown with zero double-counting before and after next rollup", async () => {
    const t = convexTest(schema, modules);
    const hour0 = Math.floor(1_792_000_000_000 / HOUR_MS) * HOUR_MS;
    const tRollup = hour0 + 55 * 60_000;

    // 1. Initial baseline trades + rollup to populate summary caches with watermarkCreationTime
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "BaseBuy1",
          blockTime: hour0 + 10 * 60_000,
          kind: "BUY",
          pythAmount: 500,
          usdValue: 50,
          trader: "ExistingBuyer",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
        makeBaseTrade({
          signature: "BaseSell1",
          blockTime: hour0 + 20 * 60_000,
          kind: "SELL",
          pythAmount: 200,
          usdValue: 20,
          trader: "ExistingSeller",
          dex: "Raydium CLMM",
          router: "Direct",
        }),
      ],
      source: "webhook",
      receivedAt: tRollup,
    });

    const r1 = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: tRollup,
    });
    expect(r1.processedCount).toBe(2);
    expect(r1.refreshedCache).toBe(true);

    const cacheBefore = await t.run(async (ctx) =>
      ctx.db
        .query("pythDexSummaryCache")
        .withIndex("by_key", (q) => q.eq("key", "24h"))
        .unique(),
    );
    expect(cacheBefore?.watermarkCreationTime).toBe(r1.watermark);
    expect(cacheBefore?.watermarkBlockTime).toBe(hour0 + 20 * 60_000);

    // 2. Insert 3 brand-new live trades AFTER rollup (without running another rollup!):
    //    - ExistingBuyer buys +300 more in hour0 (same bucket, existing trader)
    //    - NewWhaleSeller sells 900 in hour0 + 1h (brand new hourly bucket, new top seller, new venue/router)
    //    - LiveArbBot executes 250 ARB in hour0 + 1h (non-directional)
    const hour1 = hour0 + HOUR_MS;
    const tLive1 = hour0 + 58 * 60_000;
    const tLive2 = hour1 + 2 * 60_000;
    const tLive3 = hour1 + 3 * 60_000;
    const tQuery = hour1 + 5 * 60_000; // within 20m short cache TTL (10m after tRollup)

    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "LiveBuyExisting",
          blockTime: tLive1,
          kind: "BUY",
          pythAmount: 300,
          usdValue: 30,
          trader: "ExistingBuyer",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
        makeBaseTrade({
          signature: "LiveSellNewBucket",
          blockTime: tLive2,
          kind: "SELL",
          pythAmount: 900,
          usdValue: 90,
          trader: "NewWhaleSeller",
          dex: "Meteora DLMM",
          router: "Titan",
        }),
        makeBaseTrade({
          signature: "LiveArbNewBucket",
          blockTime: tLive3,
          kind: "ARB",
          pythAmount: 250,
          usdValue: 25,
          trader: "LiveArbBot",
          dex: "Phoenix",
          router: "Bot / Custom",
        }),
      ],
      source: "webhook",
      receivedAt: tLive3 + 1_000,
    });

    // 3. Query overview & breakdown BEFORE next rollup -> all 3 live trades appear immediately!
    const liveOv24h = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: tQuery,
    });
    expect(liveOv24h.summary).toMatchObject({
      buyPyth: 800,
      sellPyth: 1_100,
      netPyth: -300,
      arbPyth: 250,
      buyUsd: 80,
      sellUsd: 110,
      arbUsd: 25,
      buyCount: 2,
      sellCount: 2,
      arbCount: 1,
    });
    expect(liveOv24h.to).toBe(tLive3);
    expect(liveOv24h.series.map((p) => p.time)).toEqual([hour0, hour1]);
    expect(liveOv24h.series[0]).toMatchObject({
      time: hour0,
      buyPyth: 800,
      sellPyth: 200,
      buyCount: 2,
      sellCount: 1,
    });
    expect(liveOv24h.series[1]).toMatchObject({
      time: hour1,
      buyPyth: 0,
      sellPyth: 900,
      arbPyth: 250,
      sellCount: 1,
      arbCount: 1,
    });

    const liveBdDir = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: tQuery,
      includeNonDirectional: false,
    });
    expect(liveBdDir.buyers).toEqual([
      {
        trader: "ExistingBuyer",
        buyPyth: 800,
        sellPyth: 0,
        netPyth: 800,
        usdVolume: 80,
        tradeCount: 2,
      },
    ]);
    expect(liveBdDir.sellers.map((s) => [s.trader, s.netPyth])).toEqual([
      ["NewWhaleSeller", -900],
      ["ExistingSeller", -200],
    ]);
    expect(liveBdDir.venues).toEqual([
      { name: "Meteora DLMM", tradeCount: 1, pythVolume: 900, usdVolume: 90 },
      { name: "Orca Whirlpool", tradeCount: 2, pythVolume: 800, usdVolume: 80 },
      { name: "Raydium CLMM", tradeCount: 1, pythVolume: 200, usdVolume: 20 },
    ]);
    expect(liveBdDir.routers).toEqual([
      { name: "Titan", tradeCount: 1, pythVolume: 900, usdVolume: 90 },
      { name: "Jupiter", tradeCount: 2, pythVolume: 800, usdVolume: 80 },
      { name: "Direct", tradeCount: 1, pythVolume: 200, usdVolume: 20 },
    ]);

    const liveBdAll = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: tQuery,
      includeNonDirectional: true,
    });
    expect(liveBdAll.venues).toEqual([
      { name: "Meteora DLMM", tradeCount: 1, pythVolume: 900, usdVolume: 90 },
      { name: "Orca Whirlpool", tradeCount: 2, pythVolume: 800, usdVolume: 80 },
      { name: "Phoenix", tradeCount: 1, pythVolume: 250, usdVolume: 25 },
      { name: "Raydium CLMM", tradeCount: 1, pythVolume: 200, usdVolume: 20 },
    ]);

    // 4. Now run the next forced rollup (folds the 3 trades into buckets & refreshes cache watermark)
    //    -> querying again MUST return IDENTICAL totals (ZERO double-counting!)
    const r2 = await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: tQuery,
      force: true,
    });
    expect(r2.processedCount).toBe(3);
    expect(r2.refreshedCache).toBe(true);

    const postRollupOv24h = await t.query(api.pythTrading.overview, {
      window: "24h",
      to: tQuery + 60_000,
    });
    expect(postRollupOv24h.summary).toEqual(liveOv24h.summary);
    expect(postRollupOv24h.series).toEqual(liveOv24h.series);

    const postRollupBdDir = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: tQuery + 60_000,
      includeNonDirectional: false,
    });
    expect(postRollupBdDir.buyers).toEqual(liveBdDir.buyers);
    expect(postRollupBdDir.sellers).toEqual(liveBdDir.sellers);
    expect(postRollupBdDir.venues).toEqual(liveBdDir.venues);
    expect(postRollupBdDir.routers).toEqual(liveBdDir.routers);

    const postRollupBdAll = await t.query(api.pythTrading.breakdown, {
      window: "24h",
      to: tQuery + 60_000,
      includeNonDirectional: true,
    });
    expect(postRollupBdAll.venues).toEqual(liveBdAll.venues);
  });

  it("supports 2h on-demand (5m) and 12h cached (1h) windows plus adaptive granularity on all (<7d => 1h, >=7d => 1d)", async () => {
    const t = convexTest(schema, modules);
    const DAY_MS = 24 * HOUR_MS;
    const now = Math.floor(1_795_000_000_000 / HOUR_MS) * HOUR_MS + 30 * 60_000;

    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        // 15h ago: inside 24h & all, outside 12h & 2h
        makeBaseTrade({
          signature: "WinTrade15h",
          blockTime: now - 15 * HOUR_MS,
          kind: "BUY",
          pythAmount: 1_000,
          usdValue: 100,
          trader: "Trader15h",
          dex: "Phoenix",
          router: "Direct",
        }),
        // 8h ago: inside 12h, 24h, all; outside 6h & 2h
        makeBaseTrade({
          signature: "WinTrade8h",
          blockTime: now - 8 * HOUR_MS,
          kind: "SELL",
          pythAmount: 400,
          usdValue: 40,
          trader: "Trader8h",
          dex: "Raydium CLMM",
          router: "Titan",
        }),
        // 90m ago: inside 2h, 6h, 12h, 24h, all; outside 1h
        makeBaseTrade({
          signature: "WinTrade90m",
          blockTime: now - 90 * 60_000,
          kind: "BUY",
          pythAmount: 250,
          usdValue: 25,
          trader: "Trader90m",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
        // 20m ago: inside all windows including 1h & 2h
        makeBaseTrade({
          signature: "WinTrade20m",
          blockTime: now - 20 * 60_000,
          kind: "BUY",
          pythAmount: 150,
          usdValue: 15,
          trader: "Trader20m",
          dex: "Orca Whirlpool",
          router: "Jupiter",
        }),
      ],
      source: "webhook",
      receivedAt: now,
    });

    await t.mutation(internal.pythTrading.runIncrementalRollups, { now });

    // Confirm 12h IS cached while 2h is NOT cached in pythDexSummaryCache
    const cacheKeys = await t.run(async (ctx) =>
      (await ctx.db.query("pythDexSummaryCache").collect())
        .map((d) => d.key)
        .sort(),
    );
    expect(cacheKeys).toContain("12h");
    expect(cacheKeys).not.toContain("2h");

    // 2h window: computed on-demand with 5m granularity, includes 90m + 20m trades (250 + 150 = 400)
    const ov2h = await t.query(api.pythTrading.overview, {
      window: "2h",
      to: now,
    });
    expect(ov2h.granularity).toBe("5m");
    expect(ov2h.summary).toMatchObject({
      buyPyth: 400,
      sellPyth: 0,
      netPyth: 400,
      buyCount: 2,
    });

    const bd2h = await t.query(api.pythTrading.breakdown, {
      window: "2h",
      to: now,
      includeNonDirectional: false,
    });
    expect(bd2h.buyers.map((b) => b.trader).sort()).toEqual([
      "Trader20m",
      "Trader90m",
    ]);
    expect(bd2h.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 2, pythVolume: 400, usdVolume: 40 },
    ]);

    // 12h window: cached with 1h granularity, includes 8h + 90m + 20m trades (excludes 15h)
    const ov12h = await t.query(api.pythTrading.overview, {
      window: "12h",
      to: now,
    });
    expect(ov12h.granularity).toBe("1h");
    expect(ov12h.summary).toMatchObject({
      buyPyth: 400,
      sellPyth: 400,
      netPyth: 0,
      buyCount: 2,
      sellCount: 1,
    });

    const bd12h = await t.query(api.pythTrading.breakdown, {
      window: "12h",
      to: now,
      includeNonDirectional: false,
    });
    expect(bd12h.venues).toEqual([
      { name: "Orca Whirlpool", tradeCount: 2, pythVolume: 400, usdVolume: 40 },
      { name: "Raydium CLMM", tradeCount: 1, pythVolume: 400, usdVolume: 40 },
    ]);

    // "all" window when actual span is 15h (< 7d) -> uses crisp "1h" granularity!
    const ovAllShortSpan = await t.query(api.pythTrading.overview, {
      window: "all",
      to: now,
    });
    expect(ovAllShortSpan.granularity).toBe("1h");
    expect(ovAllShortSpan.summary.buyPyth).toBe(1_400);
    expect(ovAllShortSpan.summary.sellPyth).toBe(400);

    // Add a trade 10 days ago (>= 7d span) and rebuild -> "all" switches to "1d" granularity!
    await t.mutation(internal.pythTrading.insertWebhookTrades, {
      trades: [
        makeBaseTrade({
          signature: "WinTrade10d",
          blockTime: now - 10 * DAY_MS,
          kind: "BUY",
          pythAmount: 5_000,
          usdValue: 500,
          trader: "Trader10d",
        }),
      ],
      source: "reconcile",
      receivedAt: now + 10_000,
    });
    await t.mutation(internal.pythTrading.runIncrementalRollups, {
      now: now + 20_000,
      force: true,
    });

    const ovAllLongSpan = await t.query(api.pythTrading.overview, {
      window: "all",
      to: now + 20_000,
    });
    expect(ovAllLongSpan.granularity).toBe("1d");
    expect(ovAllLongSpan.summary.buyPyth).toBe(6_400);
  });
});
