/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { makeEntropyDedupKey } from "../convex/pythEntropy";
import { resolveRegistryChanges } from "../convex/pythEntropyPrune";
import {
  buildPriceFeedsFromChains,
  computeProviderEarnedDeltaWei,
  extractProviderFeeWei,
} from "../convex/pythEntropySync";
import {
  DEFAULT_ENTROPY_CHAINS,
  DEFAULT_ENTROPY_PROVIDER,
  ENTROPY_EVENT_DECODERS,
  decodeEntropyLog,
  eventTopic0,
  type EntropyRawLog,
} from "../lib/entropy";
import { versionBreakdown } from "../components/entropy/types";

const modules = import.meta.glob("../convex/**/*.ts");

const BASE_NOW = Date.UTC(2026, 11, 21, 14, 0, 0);
const BASE_CHAIN_ID = 8453;
const APE_CHAIN_ID = 33139;
const AVAX_CHAIN_ID = 43114;
const PROVIDER_LOWER = DEFAULT_ENTROPY_PROVIDER.toLowerCase();
const CONSUMER_1 = "0x1111111111111111111111111111111111111111";
const CONSUMER_2 = "0x2222222222222222222222222222222222222222";

function makeBatchRequest(opts: {
  chainId: number;
  seq: string;
  consumer?: string;
  protocolVersion?: string;
  requestTime?: number;
  requestBlock?: number;
  callbackFailed?: boolean;
  revealed?: boolean;
}) {
  const requestTime = opts.requestTime ?? BASE_NOW - 60_000;
  const requestBlock = opts.requestBlock ?? 1000;
  const revealed = opts.revealed ?? true;
  return {
    dedupKey: makeEntropyDedupKey(opts.chainId, PROVIDER_LOWER, opts.seq),
    provider: PROVIDER_LOWER,
    consumer: (opts.consumer ?? CONSUMER_1).toLowerCase(),
    sequenceNumber: opts.seq,
    protocolVersion: opts.protocolVersion ?? "v2",
    requestTxHash: `0xreq${opts.chainId}${opts.seq.padStart(56, "0")}`,
    requestBlock,
    requestTime,
    gasLimit: 250_000,
    feeNative: 0.0001,
    feeUsd: 0.25,
    daoFeeNative: 0.00002,
    daoFeeUsd: 0.05,
    providerFeeUsd: 0.2,
    ...(revealed
      ? {
          reveal: {
            revealTxHash: `0xrev${opts.chainId}${opts.seq.padStart(56, "0")}`,
            revealBlock: requestBlock + 2,
            revealTime: requestTime + 2_000,
            latencySeconds: 2,
            callbackFailed: opts.callbackFailed ?? false,
            callbackGasUsed: 80_000,
          },
        }
      : {}),
  };
}

describe("entropy fee, withdrawal, and price feed helpers", () => {
  it("extracts pure provider fee from total getFeeV2 without double-counting pythFeeWei", () => {
    // ApeChain live sample from benchmark: pyth=1.5e17, provider=7.3211589e16, total=2.23211589e17
    const pythFee = 150_000_000_000_000_000n;
    const providerFee = 73_211_589_000_000_000n;
    const totalFeeV2 = pythFee + providerFee;
    expect(extractProviderFeeWei(totalFeeV2, pythFee, "0")).toBe(
      providerFee.toString(),
    );

    // Fallback when total < pythFee (defensive against mismatched snapshots).
    expect(extractProviderFeeWei(10n, 50n, "12345")).toBe("12345");
  });

  it("computes exact provider earned delta when mid-tick withdrawal lowers currAccrued below prevAccrued", () => {
    // prev=100, earned=10, withdrawn=80 => curr=30 (true delta MUST be 10, not 80!)
    expect(computeProviderEarnedDeltaWei(100n, 30n, 80n)).toBe(10n);
    // Normal accrual without withdrawal: prev=100, curr=125, withdrawn=0 => 25
    expect(computeProviderEarnedDeltaWei(100n, 125n, 0n)).toBe(25n);
    // Withdrawal exactly equals accrued balance: prev=100, curr=0, withdrawn=100 => 0
    expect(computeProviderEarnedDeltaWei(100n, 0n, 100n)).toBe(0n);
    // Clamps negative anomalies at 0n
    expect(computeProviderEarnedDeltaWei(100n, 50n, 10n)).toBe(0n);
  });

  it("builds unique price feeds dynamically from active chain docs (AVAX/POL) with fallback", () => {
    const feeds = buildPriceFeedsFromChains([
      {
        nativeSymbol: "AVAX",
        hermesPriceId: "0x93da3352f9f1d105fdfe4971cfa80e9dd777bfc5d0f683ebb6e1294b92137bb7",
        llamaCoinId: "coingecko:avalanche-2",
        active: true,
      },
      {
        nativeSymbol: "POL",
        hermesPriceId: "0xffd11c5a1cfd42f80afb2df4d9f264c15f956d68153335374ec10722edd70472",
        llamaCoinId: "coingecko:polygon-ecosystem-token",
        active: true,
      },
      {
        // Duplicate symbol should be skipped
        nativeSymbol: "avax",
        hermesPriceId: "0xduplicate",
        llamaCoinId: "coingecko:duplicate",
        active: true,
      },
      {
        // Inactive chain should be excluded
        nativeSymbol: "DEAD",
        hermesPriceId: "0xdead",
        llamaCoinId: "coingecko:dead",
        active: false,
      },
      {
        // Empty feed IDs should be excluded
        nativeSymbol: "NEW",
        hermesPriceId: "",
        llamaCoinId: "coingecko:new",
        active: true,
      },
    ]);

    expect(feeds.map((f) => f.nativeSymbol)).toEqual(["AVAX", "POL"]);

    // Falls back to static default feeds only when no active chain has complete feeds.
    const fallback = buildPriceFeedsFromChains([]);
    expect(fallback.length).toBeGreaterThanOrEqual(6);
  });

  it("does not mark a chain deprecated during V2 -> V3 migration when an active entry exists", () => {
    const known = DEFAULT_ENTROPY_CHAINS.map((c) => ({
      chainId: c.chainId,
      slug: c.slug,
      entropyExplorerChainName: c.entropyExplorerChainName,
    }));

    const res = resolveRegistryChanges(
      [
        // Legacy V2 contract marked deprecated
        {
          chain: "base",
          address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
          deprecated: true,
        },
        // New active V3 contract for the same chain
        {
          chain: "base",
          address: "0x3333333333333333333333333333333333333333",
          deprecated: false,
        },
        // Abstract has ONLY deprecated entries -> still deprecated
        {
          chain: "abstract",
          address: "0x5a4a369F4db5df2054994AF031b7b23949b98c0e",
          deprecated: true,
        },
      ],
      known,
    );

    expect(res.deprecatedChainIds).toEqual([2741]);
    expect(res.deprecatedChainIds).not.toContain(BASE_CHAIN_ID);
  });
});

describe("entropy extensibility & benchmark drills", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("V3 upgrade end-to-end drill: dynamically registered V3 decoder flows into byVersion.v3 and v3plus", async () => {
    const v3ReqTopic = eventTopic0("EntropyV3Requested(address,address,uint64)");
    const v3RevTopic = eventTopic0("EntropyV3Revealed(address,address,uint64,bool)");

    ENTROPY_EVENT_DECODERS.set(v3ReqTopic, (log) => ({
      protocolVersion: "v3",
      contractAddress: log.address.toLowerCase(),
      blockNumber: Number(log.blockNumber),
      transactionHash: log.transactionHash.toLowerCase(),
      logIndex: Number(log.logIndex),
      removed: false,
      topic0: v3ReqTopic,
      kind: "requested",
      eventName: "RequestedWithCallback",
      provider: PROVIDER_LOWER,
      caller: CONSUMER_1,
      sequenceNumber: "777",
      userContribution: "0x" + "0".repeat(64),
      gasLimit: 300_000,
      useBlockhash: false,
      isRequestWithCallback: true,
      extraArgs: null,
    }));
    ENTROPY_EVENT_DECODERS.set(v3RevTopic, (log) => ({
      protocolVersion: "v3",
      contractAddress: log.address.toLowerCase(),
      blockNumber: Number(log.blockNumber),
      transactionHash: log.transactionHash.toLowerCase(),
      logIndex: Number(log.logIndex),
      removed: false,
      topic0: v3RevTopic,
      kind: "revealed",
      eventName: "RevealedWithCallback",
      provider: PROVIDER_LOWER,
      caller: CONSUMER_1,
      sequenceNumber: "777",
      randomNumber: "0x" + "a".repeat(64),
      userContribution: "0x" + "0".repeat(64),
      providerContribution: "0x" + "b".repeat(64),
      callbackFailed: false,
      callbackReturnValue: null,
      callbackGasUsed: 90_000,
      extraArgs: null,
    }));

    try {
      const rawReq: EntropyRawLog = {
        address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
        topics: [v3ReqTopic],
        data: "0x",
        blockNumber: 5000,
        transactionHash: "0x" + "1".repeat(64),
        logIndex: 0,
      };
      const rawRev: EntropyRawLog = {
        address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
        topics: [v3RevTopic],
        data: "0x",
        blockNumber: 5002,
        transactionHash: "0x" + "2".repeat(64),
        logIndex: 1,
      };

      const decodedReq = decodeEntropyLog(rawReq);
      const decodedRev = decodeEntropyLog(rawRev);
      expect(decodedReq?.kind).toBe("requested");
      expect(decodedRev?.kind).toBe("revealed");
      if (decodedReq?.kind !== "requested" || decodedRev?.kind !== "revealed") {
        throw new Error("Expected V3 requested & revealed events");
      }

      const t = convexTest(schema, modules);
      await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
        now: BASE_NOW,
      });

      await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW,
        nextSyncAt: BASE_NOW + 30 * 60_000,
        requests: [
          {
            dedupKey: makeEntropyDedupKey(
              BASE_CHAIN_ID,
              decodedReq.provider,
              decodedReq.sequenceNumber,
            ),
            provider: decodedReq.provider,
            consumer: decodedReq.caller,
            sequenceNumber: decodedReq.sequenceNumber,
            protocolVersion: decodedReq.protocolVersion,
            requestTxHash: decodedReq.transactionHash,
            requestBlock: decodedReq.blockNumber,
            requestTime: BASE_NOW - 10_000,
            gasLimit: decodedReq.gasLimit,
            feeNative: 0.0001,
            feeUsd: 0.3,
            daoFeeNative: 0.00002,
            daoFeeUsd: 0.06,
            providerFeeUsd: 0.24,
            reveal: {
              revealTxHash: decodedRev.transactionHash,
              revealBlock: decodedRev.blockNumber,
              revealTime: BASE_NOW - 8_000,
              latencySeconds: 2,
              callbackFailed: decodedRev.callbackFailed,
              callbackGasUsed: decodedRev.callbackGasUsed,
            },
          },
        ],
        orphanReveals: [],
      });

      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h", "all"],
        refreshConsumers: true,
      });

      const summary = await t.query(api.pythEntropy.getSummary, {
        window: "24h",
      });
      expect(summary?.totals.byVersion.v3).toBe(1);
      expect(versionBreakdown(summary!.totals.byVersion).v3plus).toBe(1);
    } finally {
      ENTROPY_EVENT_DECODERS.delete(v3ReqTopic);
      ENTROPY_EVENT_DECODERS.delete(v3RevTopic);
    }
  });

  it("dynamic chain lifecycle drill: add AVAX multi-address chain, ingest, pause, purge, decrement consumers, strip rollups, rebuild all 4 windows", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Add AVAX with 2 contract addresses (v1/v2 + v3 proxy)
    const upserted = await t.mutation(internal.pythEntropyAdmin.upsertChain, {
      chainId: AVAX_CHAIN_ID,
      slug: "avalanche",
      name: "Avalanche",
      nativeSymbol: "AVAX",
      hermesPriceId:
        "0x93da3352f9f1d105fdfe4971cfa80e9dd777bfc5d0f683ebb6e1294b92137bb7",
      llamaCoinId: "coingecko:avalanche-2",
      tier: 2,
      contractAddresses: [
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      ],
      drpcSlug: "avalanche",
      publicRpcUrls: ["https://api.avax.network/ext/bc/C/rpc"],
      explorerBaseUrl: "https://snowtrace.io",
      entropyExplorerChainName: "avalanche",
    });
    expect(upserted.created).toBe(true);

    // Seed Base + AVAX requests (2 consumers on AVAX, 1 on Base => totalConsumersAllTime === 3)
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      requests: [
        makeBatchRequest({
          chainId: BASE_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_1,
        }),
      ],
      orphanReveals: [],
    });
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: AVAX_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 60 * 60_000,
      requests: [
        makeBatchRequest({
          chainId: AVAX_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_1,
        }),
        makeBatchRequest({
          chainId: AVAX_CHAIN_ID,
          seq: "2",
          consumer: CONSUMER_2,
        }),
      ],
      orphanReveals: [],
    });

    const beforeSyncState = await t.run(async (ctx) =>
      ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
    );
    expect(beforeSyncState?.totalConsumersAllTime).toBe(3);

    // Pause AVAX -> rebuilds all 4 cache windows
    const paused = await t.mutation(internal.pythEntropyAdmin.setChainActive, {
      chainId: AVAX_CHAIN_ID,
      active: false,
    });
    expect(paused.status).toBe("paused");
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());

    const afterPause = await t.query(api.pythEntropy.getSummary, {
      window: "all",
    });
    const avaxSummary = afterPause?.chains.find((c) => c.chainId === AVAX_CHAIN_ID);
    expect(avaxSummary?.status).toBe("paused");
    expect(avaxSummary?.requests).toBe(2);

    // Remove AVAX with purgeData: true
    const removed = await t.mutation(internal.pythEntropyAdmin.removeChain, {
      chainId: AVAX_CHAIN_ID,
      purgeData: true,
    });
    expect(removed.removed).toBe(true);
    expect(removed.purgedConsumerAllTime).toBe(2);
    expect(removed.strippedRollups).toBe(3); // hourly + daily + monthly
    expect(removed.rescheduled).toBe(false);

    await t.finishAllScheduledFunctions(() => vi.runAllTimers());

    const afterSyncState = await t.run(async (ctx) =>
      ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
    );
    expect(afterSyncState?.totalConsumersAllTime).toBe(1);

    // Confirm all 4 summary cache windows exclude AVAX and retain Base's 1 request
    for (const win of ["24h", "7d", "30d", "all"] as const) {
      const s = await t.query(api.pythEntropy.getSummary, { window: win });
      expect(s).not.toBeNull();
      expect(s!.totals.requests).toBe(1);
      expect(s!.chains.some((c) => c.chainId === AVAX_CHAIN_ID)).toBe(false);
    }

    // Confirm AVAX key was stripped from all rollup tables
    const rollupKeys = await t.run(async (ctx) => {
      const h = await ctx.db.query("pythEntropyHourlyRollups").collect();
      const d = await ctx.db.query("pythEntropyDailyRollups").collect();
      const m = await ctx.db.query("pythEntropyMonthlyRollups").collect();
      return [...h, ...d, ...m].map((r) => JSON.parse(r.byChainJson) as Record<string, unknown>);
    });
    for (const obj of rollupKeys) {
      expect(String(AVAX_CHAIN_ID) in obj).toBe(false);
      expect(String(BASE_CHAIN_ID) in obj).toBe(true);
    }
  });

  it("Convex storage & payload size benchmark: 100 multi-chain requests in Lean Mode stay well under 64 KB", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Ingest 60 requests on Base + 40 requests on ApeChain = 100 total (Lean Mode)
    const baseReqs = Array.from({ length: 60 }, (_, i) =>
      makeBatchRequest({
        chainId: BASE_CHAIN_ID,
        seq: String(i + 1),
        consumer: `0x${(i + 1).toString(16).padStart(40, "0")}`,
        requestTime: BASE_NOW - (60 - i) * 1_000,
      }),
    );
    const apeReqs = Array.from({ length: 40 }, (_, i) =>
      makeBatchRequest({
        chainId: APE_CHAIN_ID,
        seq: String(i + 1),
        consumer: `0x${(i + 100).toString(16).padStart(40, "0")}`,
        requestTime: BASE_NOW - (40 - i) * 1_000,
      }),
    );

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      tapeMode: "lean",
      requests: baseReqs,
      orphanReveals: [],
    });
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: APE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      tapeMode: "lean",
      requests: apeReqs,
      orphanReveals: [],
    });

    // Lean Mode caps fulfilled tape rows at 25 per chain per tick (50 total)
    const recentRows = await t.run(async (ctx) =>
      ctx.db.query("pythEntropyRecentRequests").collect(),
    );
    expect(recentRows).toHaveLength(50);

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h", "7d", "30d", "all"],
      refreshConsumers: true,
    });

    const cacheDocs = await t.run(async (ctx) =>
      ctx.db.query("pythEntropySummaryCache").collect(),
    );
    expect(cacheDocs).toHaveLength(4);
    for (const doc of cacheDocs) {
      const byteSize = new TextEncoder().encode(doc.payloadJson).byteLength;
      expect(byteSize).toBeLessThan(100_000);
      if (doc.key === "24h" || doc.key === "7d") {
        expect(byteSize).toBeLessThan(65_536);
      }
    }

    const summary = await t.query(api.pythEntropy.getSummary, {
      window: "24h",
    });
    expect(summary?.totals.requests).toBe(100);
    expect(summary?.totals.fulfilled).toBe(100);
  });
});
