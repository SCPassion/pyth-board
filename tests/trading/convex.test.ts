/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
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
});
