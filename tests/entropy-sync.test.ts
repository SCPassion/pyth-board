/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import {
  DAY_MS,
  HOUR_MS,
  makeEntropyDedupKey,
  parseProvidersJson,
  weiStringToNative,
} from "../convex/pythEntropy";
import {
  EVM_CHAINS_URL,
  REGISTRY_URL,
  parseEvmChainsLookup,
  resolveRegistryChanges,
} from "../convex/pythEntropyPrune";
import {
  MAX_MUTATION_BATCH,
  absorbNegativeReconcileDelta,
  chunkSyncBatch,
  computeQuietDaoReconcileDeltaWei,
  dedupeEntropyRequestedEvents,
  dedupeEntropyRevealedEvents,
  parseWeiMap,
  planCaughtUpEthCalls,
  planSyncMutationChunks,
  reconcileRequestBatchByProvider,
  resolveEventTimestamps,
  scaleRequestBatchProviderFees,
  serializeWeiMap,
  shouldCheckSequenceGap,
  sumProviderSequenceNumbers,
} from "../convex/pythEntropySync";
import {
  DEFAULT_ENTROPY_CHAINS,
  DEFAULT_ENTROPY_PROVIDER,
  ENTROPY_TOPICS,
  decodeEntropyLog,
  encodeGetAccruedPythFeesCall,
  encodeGetProviderInfoV2Call,
  encodeGetPythFeeCall,
  fetchLogsAdaptive,
  type EntropyRequestedEvent,
  type EntropyRevealedEvent,
} from "../lib/entropy";

const modules = import.meta.glob("../convex/**/*.ts");

const BASE_NOW = Date.UTC(2026, 11, 21, 12, 0, 0); // 2026-12-21T12:00:00Z
const BASE_CHAIN_ID = 8453; // Base
const APE_CHAIN_ID = 33139; // ApeChain
const CONSUMER_A = "0x1111111111111111111111111111111111111111";
const CONSUMER_B = "0x2222222222222222222222222222222222222222";
const PROVIDER_LOWER = DEFAULT_ENTROPY_PROVIDER.toLowerCase();

function makeRequest(opts: {
  chainId?: number;
  seq: string;
  provider?: string;
  consumer?: string;
  protocolVersion?: string;
  requestTime?: number;
  requestBlock?: number;
  feeNative?: number;
  feeUsd?: number;
  daoFeeNative?: number;
  daoFeeUsd?: number;
  providerFeeUsd?: number;
  gasLimit?: number | null;
  reveal?: {
    revealTime?: number;
    revealBlock?: number;
    latencySeconds?: number;
    callbackFailed?: boolean;
    callbackGasUsed?: number | null;
  };
}) {
  const chainId = opts.chainId ?? BASE_CHAIN_ID;
  const provider = (opts.provider ?? PROVIDER_LOWER).toLowerCase();
  const requestTime = opts.requestTime ?? BASE_NOW - 5 * 60_000;
  const requestBlock = opts.requestBlock ?? 1000;
  return {
    dedupKey: makeEntropyDedupKey(chainId, provider, opts.seq),
    provider,
    consumer: (opts.consumer ?? CONSUMER_A).toLowerCase(),
    sequenceNumber: opts.seq,
    protocolVersion: opts.protocolVersion ?? "v2",
    requestTxHash: `0xreq${opts.seq.padStart(61, "0")}`,
    requestBlock,
    requestTime,
    gasLimit: opts.gasLimit !== undefined ? opts.gasLimit : 100_000,
    feeNative: opts.feeNative ?? 0.0001,
    feeUsd: opts.feeUsd ?? 0.35,
    daoFeeNative: opts.daoFeeNative ?? 0.00001,
    daoFeeUsd: opts.daoFeeUsd ?? 0.035,
    providerFeeUsd: opts.providerFeeUsd ?? 0.315,
    ...(opts.reveal
      ? {
          reveal: {
            revealTxHash: `0xrev${opts.seq.padStart(61, "0")}`,
            revealBlock: opts.reveal.revealBlock ?? requestBlock + 1,
            revealTime: opts.reveal.revealTime ?? requestTime + 2_000,
            latencySeconds: opts.reveal.latencySeconds ?? 2,
            callbackFailed: opts.reveal.callbackFailed ?? false,
            callbackGasUsed:
              opts.reveal.callbackGasUsed !== undefined
                ? opts.reveal.callbackGasUsed
                : 42_000,
          },
        }
      : {}),
  };
}

describe("pythEntropy backend", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("seeds all 10 default chains idempotently with Abstract excluded", async () => {
    const t = convexTest(schema, modules);

    const first = await t.mutation(
      internal.pythEntropyAdmin.seedDefaultChains,
      { now: BASE_NOW },
    );
    expect(first.total).toBe(10);
    expect(first.inserted).toBe(10);
    expect(first.updated).toBe(0);

    // Set cursor on Base and verify second seed preserves it.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      cursor: {
        lastSyncedBlock: 99_999,
        lastSyncedBlockHash: "0xabc",
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
        trackedSince: BASE_NOW,
      },
      onChainState: {
        onChainSequenceNumber: 1234,
      },
      requests: [],
      orphanReveals: [],
    });

    const second = await t.mutation(
      internal.pythEntropyAdmin.seedDefaultChains,
      { now: BASE_NOW + 1000 },
    );
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(10);

    const status = await t.query(api.pythEntropy.getChainsStatus, {});
    expect(status.chains).toHaveLength(10);

    const base = status.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    expect(base.lastSyncedBlock).toBe(99_999);
    expect(base.onChainSequenceNumber).toBe(1234);
    expect(base.active).toBe(true);
    expect(base.status).toBe("active");

    expect(status.chains.find((c) => c.chainId === 2741)).toBeUndefined();
  });

  it("supports upsertChain (no backfill start), setChainActive, and removeChain (soft & purge)", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Add a hypothetical future chain.
    const added = await t.mutation(internal.pythEntropyAdmin.upsertChain, {
      chainId: 999999,
      slug: "future-l2",
      name: "Future L2",
      nativeSymbol: "ETH",
      hermesPriceId: DEFAULT_ENTROPY_CHAINS[0].hermesPriceId,
      llamaCoinId: "coingecko:ethereum",
      tier: 2,
      contractAddresses: ["0x9999999999999999999999999999999999999999"],
      drpcSlug: "future-l2",
      publicRpcUrls: ["https://rpc.future.example"],
      explorerBaseUrl: "https://scan.future.example",
      entropyExplorerChainName: "future-l2",
    });
    expect(added.created).toBe(true);

    let chainDoc = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: 999999,
    });
    expect(chainDoc?.lastSyncedBlock).toBeUndefined();
    expect(chainDoc?.active).toBe(true);
    expect(chainDoc?.tier).toBe(2);

    // Pause / resume immediately.
    const paused = await t.mutation(internal.pythEntropyAdmin.setChainActive, {
      chainId: 999999,
      active: false,
    });
    expect(paused.active).toBe(false);
    expect(paused.status).toBe("paused");

    const resumed = await t.mutation(internal.pythEntropyAdmin.setChainActive, {
      chainId: 999999,
      active: true,
    });
    expect(resumed.active).toBe(true);
    expect(resumed.status).toBe("active");

    // Ingest a fulfilled + pending request on Future L2.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: 999999,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 60 * 60_000,
      requests: [
        makeRequest({
          chainId: 999999,
          seq: "1",
          reveal: { latencySeconds: 1.5 },
        }),
        makeRequest({ chainId: 999999, seq: "2" }),
      ],
      orphanReveals: [],
    });

    // Remove with purgeData: true.
    const removed = await t.mutation(internal.pythEntropyAdmin.removeChain, {
      chainId: 999999,
      purgeData: true,
    });
    expect(removed.removed).toBe(true);
    expect(removed.purgedRecent).toBe(2);
    expect(removed.purgedPending).toBe(1);
    expect(removed.purgedConsumerAllTime).toBe(1);
    expect(removed.purgedConsumerDaily).toBe(1);

    chainDoc = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: 999999,
    });
    expect(chainDoc).toBeNull();

    // Soft remove leaves data intact.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: APE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      requests: [makeRequest({ chainId: APE_CHAIN_ID, seq: "10" })],
      orphanReveals: [],
    });
    const softRemoved = await t.mutation(
      internal.pythEntropyAdmin.removeChain,
      { chainId: APE_CHAIN_ID, purgeData: false },
    );
    expect(softRemoved.removed).toBe(true);
    expect(softRemoved.purgedPending).toBe(0);
    expect(softRemoved.purgedRecent).toBe(0);

    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  });

  it("enforces idempotency, dynamic byVersion accumulation, and cross-tick pending transitions", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const v1Req = makeRequest({
      seq: "1",
      protocolVersion: "v1",
      reveal: { latencySeconds: 4 },
    });
    const v2Pending = makeRequest({
      seq: "2",
      protocolVersion: "v2",
      consumer: CONSUMER_B,
      requestTime: BASE_NOW - 12 * 60_000, // >10m SLA -> unfulfilled
    });
    const v3Pending = makeRequest({
      seq: "3",
      protocolVersion: "v3",
      requestTime: BASE_NOW - 2 * 60_000, // <10m SLA -> pending
    });

    const res1 = await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      requests: [v1Req, v2Pending, v3Pending],
      orphanReveals: [],
    });
    expect(res1.newRequests).toBe(3);

    // Replay exact same batch -> zero double counting!
    const replay = await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW + 1000,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      requests: [v1Req, v2Pending, v3Pending],
      orphanReveals: [],
    });
    expect(replay.newRequests).toBe(0);
    expect(replay.skippedDuplicates).toBe(3);

    // Cross-tick reveals: seq 2 -> fulfilled, seq 3 -> callback_failed.
    const res2 = await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW + 60_000,
      nextSyncAt: BASE_NOW + 31 * 60_000,
      requests: [],
      orphanReveals: [
        {
          dedupKey: v2Pending.dedupKey,
          provider: PROVIDER_LOWER,
          consumer: CONSUMER_B.toLowerCase(),
          sequenceNumber: "2",
          protocolVersion: "v2",
          revealTxHash: "0xrev2",
          revealBlock: 1050,
          revealTime: v2Pending.requestTime + 15 * 60_000,
          callbackFailed: false,
          callbackGasUsed: 50_000,
        },
        {
          dedupKey: v3Pending.dedupKey,
          provider: PROVIDER_LOWER,
          consumer: CONSUMER_A.toLowerCase(),
          sequenceNumber: "3",
          protocolVersion: "v3",
          revealTxHash: "0xrev3",
          revealBlock: 1051,
          revealTime: v3Pending.requestTime + 30_000,
          callbackFailed: true,
          callbackGasUsed: 99_000,
        },
      ],
    });
    expect(res2.resolvedPending).toBe(2);
    expect(res2.tapeUpdated).toBe(2);

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW + 60_000,
      refreshConsumers: true,
    });

    const summary24h = await t.query(api.pythEntropy.getSummary, {
      window: "24h",
    });
    expect(summary24h).not.toBeNull();
    expect(summary24h!.totals.requests).toBe(3);
    expect(summary24h!.totals.fulfilled).toBe(2);
    expect(summary24h!.totals.callbackFailed).toBe(1);
    expect(summary24h!.totals.unfulfilled).toBe(0);
    expect(summary24h!.totals.pending).toBe(0);
    expect(summary24h!.totals.byVersion).toEqual({ v1: 1, v2: 1, v3: 1 });
    expect(summary24h!.totals.fulfillmentRate).toBe(1);
    expect(summary24h!.totals.callbackSuccessRate).toBeCloseTo(2 / 3);
    expect(summary24h!.topConsumers[0].consumer).toBe(CONSUMER_A.toLowerCase());
    expect(summary24h!.topConsumers[0].requests).toBe(2);
    expect(summary24h!.topConsumers[0].callbackFailed).toBe(1);

    const recentFailed = await t.query(api.pythEntropy.getRecentRequests, {
      chainId: BASE_CHAIN_ID,
      status: "callback_failed",
    });
    expect(recentFailed).toHaveLength(1);
    expect(recentFailed[0].sequenceNumber).toBe("3");
    expect(recentFailed[0].protocolVersion).toBe("v3");
    expect(recentFailed[0].entropyExplorerUrl).toContain(
      "entropy-explorer.pyth.network",
    );

    // Check "all" window pulls from monthly rollups.
    const summaryAll = await t.query(api.pythEntropy.getSummary, {
      window: "all",
    });
    expect(summaryAll?.totals.requests).toBe(3);
    expect(summaryAll?.totals.byVersion).toEqual({ v1: 1, v2: 1, v3: 1 });
  });

  it("caps fulfilled requests at 25/tick in lean mode while keeping 100% of failed/pending/full mode", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const leanRequests = [
      ...Array.from({ length: 40 }, (_, i) =>
        makeRequest({
          seq: String(i + 1),
          requestTime: BASE_NOW - (60 - i) * 1000,
          reveal: { callbackFailed: false },
        }),
      ),
      makeRequest({
        seq: "101",
        requestTime: BASE_NOW - 100_000,
        reveal: { callbackFailed: true },
      }),
      makeRequest({
        seq: "102",
        requestTime: BASE_NOW - 10_000,
      }),
    ];

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      tapeMode: "lean",
      requests: leanRequests,
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
    });
    const summary = await t.query(api.pythEntropy.getSummary, {
      window: "24h",
    });
    // Rollups count ALL 42 requests!
    expect(summary!.totals.requests).toBe(42);
    expect(summary!.totals.fulfilled).toBe(40);
    expect(summary!.totals.callbackFailed).toBe(1);
    expect(summary!.totals.pending).toBe(1);

    // Tape holds latest 25 fulfilled + 1 failed + 1 pending = 27.
    const tapeAll = await t.query(api.pythEntropy.getRecentRequests, {
      chainId: BASE_CHAIN_ID,
      limit: 100,
    });
    expect(tapeAll).toHaveLength(27);
    const tapeFulfilled = tapeAll.filter((r) => r.status === "fulfilled");
    expect(tapeFulfilled).toHaveLength(25);
    // Latest seq 40 kept, oldest seq 1 dropped.
    expect(tapeFulfilled.some((r) => r.sequenceNumber === "40")).toBe(true);
    expect(tapeFulfilled.some((r) => r.sequenceNumber === "1")).toBe(false);
    expect(tapeAll.some((r) => r.sequenceNumber === "101")).toBe(true);
    expect(tapeAll.some((r) => r.sequenceNumber === "102")).toBe(true);

    // Full mode keeps all 40 fulfilled on ApeChain.
    const fullRequests = Array.from({ length: 32 }, (_, i) =>
      makeRequest({
        chainId: APE_CHAIN_ID,
        seq: String(i + 1),
        reveal: { callbackFailed: false },
      }),
    );
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: APE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      tapeMode: "full",
      requests: fullRequests,
      orphanReveals: [],
    });
    const apeTape = await t.query(api.pythEntropy.getRecentRequests, {
      chainId: APE_CHAIN_ID,
      limit: 100,
    });
    expect(apeTape).toHaveLength(32);
  });

  it("preserves DAO revenue across governance withdrawals and tracks upgrade + sequence gap flags", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      onChainState: {
        onChainSequenceNumber: 500,
        lastAccruedPythFeesWei: "0", // Simulated governance withdrawal drained accrued balance to 0!
        upgradeDetectedAt: BASE_NOW,
        latestImplementation: "0xdeadbeef00000000000000000000000000000001",
        sequenceGapDetected: true,
      },
      requests: [
        makeRequest({
          seq: "1",
          daoFeeNative: 0.001,
          daoFeeUsd: 3.5,
          providerFeeUsd: 1.5,
          feeUsd: 5.0,
          reveal: { callbackFailed: false },
        }),
      ],
      orphanReveals: [],
      rollupAdjustments: [
        {
          bucketTime: BASE_NOW - 5 * 60_000,
          totalFeesUsdDelta: 0.25,
          providerFeesUsdDelta: 0.25,
        },
      ],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
    });
    const summary = await t.query(api.pythEntropy.getSummary, {
      window: "24h",
    });
    // DAO revenue is preserved (never clamped to 0 by withdrawal!).
    expect(summary!.totals.daoRevenueUsd).toBeCloseTo(3.5);
    expect(summary!.totals.providerFeesUsd).toBeCloseTo(1.75);
    expect(summary!.totals.totalFeesUsd).toBeCloseTo(5.25);

    const base = summary!.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    expect(base.upgradeDetectedAt).toBe(BASE_NOW);
    expect(base.latestImplementation).toBe(
      "0xdeadbeef00000000000000000000000000000001",
    );
    expect(base.sequenceGapDetected).toBe(true);
  });

  it("prunes expired rollups, consumer daily buckets, recent tape, and stale pending rows", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const old36d = BASE_NOW - 36 * DAY_MS;
    const keep34d = BASE_NOW - 34 * DAY_MS;
    const old4d = BASE_NOW - 4 * DAY_MS;
    const keep2d = BASE_NOW - 2 * DAY_MS;
    const old73h = BASE_NOW - 73 * HOUR_MS;
    const keep71h = BASE_NOW - 71 * HOUR_MS;

    await t.run(async (ctx) => {
      await ctx.db.insert("pythEntropyHourlyRollups", {
        bucketStart: old36d,
        byChainJson: "{}",
      });
      await ctx.db.insert("pythEntropyHourlyRollups", {
        bucketStart: keep34d,
        byChainJson: "{}",
      });
      await ctx.db.insert("pythEntropyConsumerDailyBuckets", {
        dayStart: old36d,
        chainId: BASE_CHAIN_ID,
        consumer: CONSUMER_A,
        requestCount: 1,
        fulfilledCount: 1,
        callbackFailedCount: 0,
        feesUsd: 1,
        lastSeenAt: old36d,
      });
      await ctx.db.insert("pythEntropyConsumerDailyBuckets", {
        dayStart: keep34d,
        chainId: BASE_CHAIN_ID,
        consumer: CONSUMER_A,
        requestCount: 1,
        fulfilledCount: 1,
        callbackFailedCount: 0,
        feesUsd: 1,
        lastSeenAt: keep34d,
      });
      await ctx.db.insert("pythEntropyRecentRequests", {
        dedupKey: "old",
        chainId: BASE_CHAIN_ID,
        provider: PROVIDER_LOWER,
        consumer: CONSUMER_A,
        sequenceNumber: "1",
        protocolVersion: "v2",
        status: "fulfilled",
        requestTxHash: "0x1",
        requestBlock: 1,
        requestTime: old4d,
        revealTxHash: "0x2",
        revealBlock: 2,
        revealTime: old4d + 1000,
        latencySeconds: 1,
        gasLimit: 100_000,
        callbackGasUsed: 50_000,
        feeUsd: 0.1,
      });
      await ctx.db.insert("pythEntropyRecentRequests", {
        dedupKey: "keep",
        chainId: BASE_CHAIN_ID,
        provider: PROVIDER_LOWER,
        consumer: CONSUMER_A,
        sequenceNumber: "2",
        protocolVersion: "v2",
        status: "fulfilled",
        requestTxHash: "0x3",
        requestBlock: 3,
        requestTime: keep2d,
        revealTxHash: "0x4",
        revealBlock: 4,
        revealTime: keep2d + 1000,
        latencySeconds: 1,
        gasLimit: 100_000,
        callbackGasUsed: 50_000,
        feeUsd: 0.1,
      });
      await ctx.db.insert("pythEntropyPendingRequests", {
        dedupKey: "stale",
        chainId: BASE_CHAIN_ID,
        provider: PROVIDER_LOWER,
        consumer: CONSUMER_A,
        sequenceNumber: "3",
        protocolVersion: "v2",
        requestTxHash: "0x5",
        requestBlock: 5,
        requestTime: old73h,
        gasLimit: 100_000,
        feeUsd: 0.1,
      });
      await ctx.db.insert("pythEntropyPendingRequests", {
        dedupKey: "active",
        chainId: BASE_CHAIN_ID,
        provider: PROVIDER_LOWER,
        consumer: CONSUMER_A,
        sequenceNumber: "4",
        protocolVersion: "v2",
        requestTxHash: "0x6",
        requestBlock: 6,
        requestTime: keep71h,
        gasLimit: 100_000,
        feeUsd: 0.1,
      });
    });

    const skipped = await t.mutation(internal.pythEntropyPrune.pruneEntropyData, {
      now: BASE_NOW,
    });
    expect(skipped).toEqual({
      deletedHourly: 0,
      deletedConsumerDaily: 0,
      deletedRecent: 0,
      deletedPending: 0,
      rescheduled: false,
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const registrySkipped = await t.action(
        internal.pythEntropyPrune.checkEntropyChainRegistry,
        {},
      );
      expect(registrySkipped).toEqual({
        status: 0,
        insertedDiscovered: 0,
        markedDeprecated: 0,
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }

    const pruned = await t.mutation(internal.pythEntropyPrune.pruneEntropyData, {
      now: BASE_NOW,
      force: true,
    });
    expect(pruned.deletedHourly).toBe(1);
    expect(pruned.deletedConsumerDaily).toBe(1);
    expect(pruned.deletedRecent).toBe(1);
    expect(pruned.deletedPending).toBe(1);
    expect(pruned.rescheduled).toBe(false);

    const remaining = await t.run(async (ctx) => ({
      hourly: await ctx.db.query("pythEntropyHourlyRollups").collect(),
      consumerDaily: await ctx.db
        .query("pythEntropyConsumerDailyBuckets")
        .collect(),
      recent: await ctx.db.query("pythEntropyRecentRequests").collect(),
      pending: await ctx.db.query("pythEntropyPendingRequests").collect(),
    }));
    expect(remaining.hourly).toHaveLength(1);
    expect(remaining.consumerDaily).toHaveLength(1);
    expect(remaining.recent).toHaveLength(1);
    expect(remaining.recent[0].dedupKey).toBe("keep");
    expect(remaining.pending).toHaveLength(1);
    expect(remaining.pending[0].dedupKey).toBe("active");
  });

  it("handles upstream registry auto-discovery without deleting existing chain data", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const applied = await t.mutation(
      internal.pythEntropyPrune.applyRegistryCheckResult,
      {
        checkedAt: BASE_NOW,
        etag: '"etag-123"',
        notModified: false,
        discovered: [
          {
            chainId: 7777777,
            slug: "zora",
            name: "Zora",
            address: "0x7777777777777777777777777777777777777777",
          },
        ],
        deprecatedChainIds: [BASE_CHAIN_ID],
      },
    );
    expect(applied.insertedDiscovered).toBe(1);
    expect(applied.markedDeprecated).toBe(1);

    const status = await t.query(api.pythEntropy.getChainsStatus, {});
    expect(status.lastRegistryCheckAt).toBe(BASE_NOW);
    const zora = status.chains.find((c) => c.chainId === 7777777)!;
    expect(zora.status).toBe("discovered");
    expect(zora.active).toBe(false);
    const base = status.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    expect(base.status).toBe("deprecated_upstream");
    expect(base.deprecated).toBe(true);
  });

  it("parses both live array and object-map upstream registry shapes cleanly", () => {
    expect(REGISTRY_URL).toBe(
      "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/contracts/EvmEntropyContracts.json",
    );

    const known = DEFAULT_ENTROPY_CHAINS.map((c) => ({
      chainId: c.chainId,
      slug: c.slug,
      entropyExplorerChainName: c.entropyExplorerChainName,
    }));

    // Real upstream shape: array of { address, chain, type, deprecated? } with no chainId.
    const fromLiveArray = resolveRegistryChanges(
      [
        {
          address: "0x549Ebba8036Ab746611B4fFA1423eb0A4Df61440",
          chain: "arbitrum_sepolia",
          type: "EvmEntropyContract",
        },
        {
          address: "0x5a4a369F4db5df2054994AF031b7b23949b98c0e",
          chain: "abstract",
          deprecated: true,
          type: "EvmEntropyContract",
        },
        {
          address: "0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320",
          chain: "fantom_sonic_mainnet",
          deprecated: true,
          type: "EvmEntropyContract",
        },
        {
          address: "0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320",
          chain: "apechain_mainnet",
          deprecated: true,
          type: "EvmEntropyContract",
        },
        {
          address: "0xD458261E832415CFd3BAE5E416FdF3230ce6F134",
          chain: "kraken_ink_mainnet",
          deprecated: true,
          type: "EvmEntropyContract",
        },
        {
          chainId: 7777777,
          chain: "zora",
          address: "0x7777777777777777777777777777777777777777",
        },
      ],
      known,
    );
    expect(fromLiveArray.deprecatedChainIds.sort((a, b) => a - b)).toEqual([
      146, 33139, 57073,
    ]);
    expect(fromLiveArray.discovered).toEqual([
      {
        chainId: 7777777,
        slug: "zora",
        name: "Zora",
        address: "0x7777777777777777777777777777777777777777",
      },
    ]);

    // Object-map shape keyed by chainId and by slug.
    const fromMap = resolveRegistryChanges(
      {
        "999111": {
          chain: "future_l2",
          address: "0x9999999999999999999999999999999999999999",
        },
        base: {
          address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
          deprecated: true,
        },
      },
      known,
    );
    expect(fromMap.discovered).toEqual([
      {
        chainId: 999111,
        slug: "future_l2",
        name: "Future L2",
        address: "0x9999999999999999999999999999999999999999",
      },
    ]);
    expect(fromMap.deprecatedChainIds).toEqual([BASE_CHAIN_ID]);
  });

  it("skips sequence gap canary when recovering from a >100-block deep catch-up", () => {
    expect(
      shouldCheckSequenceGap({
        isCaughtUp: true,
        prevPendingReconcileWei: 0n,
        continuationDepth: 0,
      }),
    ).toBe(true);
    expect(
      shouldCheckSequenceGap({
        isCaughtUp: false,
        prevPendingReconcileWei: 0n,
        continuationDepth: 0,
      }),
    ).toBe(false);
    expect(
      shouldCheckSequenceGap({
        isCaughtUp: true,
        prevPendingReconcileWei: 1_000n,
        continuationDepth: 0,
      }),
    ).toBe(false);
    expect(
      shouldCheckSequenceGap({
        isCaughtUp: true,
        prevPendingReconcileWei: 0n,
        continuationDepth: 1,
      }),
    ).toBe(false);
  });

  it("auto-discovers brand-new mainnet chains via EvmChains.json and skips testnets", () => {
    expect(EVM_CHAINS_URL).toBe(
      "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/chains/EvmChains.json",
    );

    const rawEvmChains = [
      {
        id: "robinhood",
        mainnet: true,
        networkId: 4663,
        rpcUrl: "https://rpc.robinhoodchain.example",
        type: "EvmChain",
      },
      {
        id: "some_testnet",
        mainnet: false,
        networkId: 99999,
        rpcUrl: "https://rpc.testnet.example",
        type: "EvmChain",
      },
    ];
    const lookup = parseEvmChainsLookup(rawEvmChains);
    expect(lookup.get("robinhood")?.chainId).toBe(4663);

    const known = DEFAULT_ENTROPY_CHAINS.map((c) => ({
      chainId: c.chainId,
      slug: c.slug,
      entropyExplorerChainName: c.entropyExplorerChainName,
    }));

    const changes = resolveRegistryChanges(
      [
        {
          address: "0x1234567890123456789012345678901234567890",
          chain: "robinhood",
          type: "EvmEntropyContract",
        },
        {
          address: "0x2234567890123456789012345678901234567890",
          chain: "some_testnet",
          type: "EvmEntropyContract",
        },
      ],
      known,
      rawEvmChains,
    );

    expect(changes.discovered).toEqual([
      {
        chainId: 4663,
        slug: "robinhood",
        name: "Robinhood",
        address: "0x1234567890123456789012345678901234567890",
        rpcUrl: "https://rpc.robinhoodchain.example",
      },
    ]);
  });

  it("resolves event timestamps synchronously using blockTimestampSec or interpolation", () => {
    const map = resolveEventTimestamps(
      [
        { blockNumber: 100, blockTimestampSec: 1_700_000_055 },
        { blockNumber: 150 }, // halfway between 100 (1000s) and 200 (2000s) -> 1500s
      ],
      100,
      1_000,
      200,
      2_000,
    );
    expect(map.get(100)).toBe(1_700_000_055_000);
    expect(map.get(150)).toBe(1_500_000);
  });

  it("skips redundant caught-up eth_calls on quiet ticks and refreshes on events or TTL", () => {
    const quiet = planCaughtUpEthCalls({
      hasRequests: false,
      hasWithdrawals: false,
      hasPythFeeSet: false,
      hasProviderFeeConfig: false,
      hasLastPythFee: true,
      hasLastAccruedPyth: true,
      hasProviderFeeConfigCache: true,
      lastFeeConfigSyncAt: BASE_NOW - 60_000,
      lastProviderCheckAt: BASE_NOW - 60_000,
      now: BASE_NOW,
    });
    expect(quiet).toEqual({
      readPythFee: false,
      readAccruedPyth: false,
      readProviderInfo: false,
      readFeeV2: false,
    });

    const activeWithFeeEvent = planCaughtUpEthCalls({
      hasRequests: true,
      hasWithdrawals: false,
      hasPythFeeSet: true,
      hasProviderFeeConfig: false,
      hasLastPythFee: true,
      hasLastAccruedPyth: true,
      hasProviderFeeConfigCache: true,
      lastFeeConfigSyncAt: BASE_NOW - 60_000,
      lastProviderCheckAt: BASE_NOW - 60_000,
      now: BASE_NOW,
    });
    expect(activeWithFeeEvent).toEqual({
      readPythFee: true,
      readAccruedPyth: true,
      readProviderInfo: true,
      readFeeV2: false,
    });

    const staleFeeConfig = planCaughtUpEthCalls({
      hasRequests: false,
      hasWithdrawals: false,
      hasPythFeeSet: false,
      hasProviderFeeConfig: false,
      hasLastPythFee: true,
      hasLastAccruedPyth: true,
      hasProviderFeeConfigCache: true,
      lastFeeConfigSyncAt: BASE_NOW - 25 * HOUR_MS,
      lastProviderCheckAt: BASE_NOW - 7 * HOUR_MS,
      now: BASE_NOW,
    });
    expect(staleFeeConfig).toEqual({
      readPythFee: true,
      readAccruedPyth: false,
      readProviderInfo: true,
      readFeeV2: true,
    });
  });

  it("tracks callback gas efficiency, exact all-time consumer count, syncMeta, and daily all-window fallback", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const req1 = makeRequest({
      chainId: BASE_CHAIN_ID,
      seq: "10",
      consumer: CONSUMER_A,
      requestTime: BASE_NOW - 2 * DAY_MS,
      gasLimit: 500_000,
      reveal: { callbackGasUsed: 200_000 },
    });
    const req2 = makeRequest({
      chainId: BASE_CHAIN_ID,
      seq: "11",
      consumer: CONSUMER_B,
      requestTime: BASE_NOW - DAY_MS,
      gasLimit: 500_000,
      reveal: { callbackGasUsed: 300_000 },
    });

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      tapeMode: "lean",
      requests: [req1, req2],
      orphanReveals: [],
    });

    // Re-ingest same consumers -> totalConsumersAllTime must remain 2.
    const req3 = makeRequest({
      chainId: BASE_CHAIN_ID,
      seq: "12",
      consumer: CONSUMER_A,
      requestTime: BASE_NOW - HOUR_MS,
      gasLimit: 500_000,
      reveal: { callbackGasUsed: 250_000 },
    });
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      tapeMode: "lean",
      requests: [req3],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h", "7d", "30d", "all"],
      refreshConsumers: true,
    });

    const allSummary = await t.query(api.pythEntropy.getSummary, {
      window: "all",
    });
    expect(allSummary).not.toBeNull();
    expect(allSummary!.totals.uniqueConsumers).toBe(2);
    expect(allSummary!.totals.uniqueConsumersCapped).toBe(false);
    expect(allSummary!.totals.avgCallbackGasUsed).toBeCloseTo(250_000, 0);
    expect(allSummary!.totals.avgCallbackGasEfficiency).toBeCloseTo(0.5, 4);
    expect(allSummary!.syncMeta?.syncEnabled).toBe(false);
    // Fresh deployment (< 3 monthly docs) falls back to daily rollups -> 3 day buckets.
    expect(allSummary!.series.length).toBe(3);

    const weekSummary = await t.query(api.pythEntropy.getSummary, {
      window: "7d",
    });
    expect(weekSummary).not.toBeNull();
    expect(weekSummary!.totals.requests).toBe(3);
    expect(weekSummary!.totals.uniqueConsumersCapped).toBe(false);
    // 7d now reads daily rollups instead of 168 hourly docs.
    expect(weekSummary!.series.length).toBe(3);
  });

  it("tracks callbackGasUsed on mixed V1-request/V2-reveal calls and reconciles provider fees with zero dust", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const batch = [
      makeRequest({
        chainId: BASE_CHAIN_ID,
        seq: "100",
        consumer: CONSUMER_A,
        requestTime: BASE_NOW - 60_000,
        gasLimit: null,
        daoFeeNative: 0.00001,
        daoFeeUsd: 0.0147,
        providerFeeUsd: 0.0074,
        feeNative: 0.000015,
        feeUsd: 0.0221,
        reveal: { callbackGasUsed: 53_899 },
      }),
    ];

    // Exact on-chain provider fee delta is 0 -> scales request & consumer fees cleanly to daoFeeUsd.
    scaleRequestBatchProviderFees(batch, 0n, 18, 1_470);
    expect(batch[0].providerFeeUsd).toBe(0);
    expect(batch[0].feeUsd).toBeCloseTo(0.0147, 8);
    expect(batch[0].feeNative).toBeCloseTo(0.00001, 10);

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      tapeMode: "lean",
      onChainState: { lastRpcSource: "drpc" },
      requests: batch,
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
      refreshConsumers: true,
    });

    const summary = await t.query(api.pythEntropy.getSummary, { window: "24h" });
    expect(summary!.totals.avgCallbackGasUsed).toBe(53_899);
    expect(summary!.totals.avgCallbackGasEfficiency).toBeNull();
    expect(summary!.totals.providerFeesUsd).toBe(0);
    expect(summary!.topConsumers[0].feesUsd).toBeCloseTo(0.0147, 8);

    const status = await t.query(api.pythEntropy.getChainsStatus, {});
    const base = status.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    expect(base.lastRpcSource).toBe("drpc");
  });

  it("sweeps SLA pending requests oldest-first so >10m rows are not starved beyond MAX_PENDING_SCAN", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    await t.run(async (ctx) => {
      // 3 old pending rows (>10m SLA) that would be missed under desc order + take(500).
      for (let i = 0; i < 3; i++) {
        await ctx.db.insert("pythEntropyPendingRequests", {
          dedupKey: `old-${i}`,
          chainId: BASE_CHAIN_ID,
          provider: PROVIDER_LOWER,
          consumer: CONSUMER_A,
          sequenceNumber: String(i + 1),
          protocolVersion: "v2",
          requestTxHash: `0xold${i}`,
          requestBlock: 100 + i,
          requestTime: BASE_NOW - 20 * 60_000 + i * 1000,
          gasLimit: 100_000,
          feeUsd: 0.1,
          markedUnfulfilled: false,
        });
      }
      // 505 newer pending rows (<10m SLA).
      for (let i = 0; i < 505; i++) {
        await ctx.db.insert("pythEntropyPendingRequests", {
          dedupKey: `fresh-${i}`,
          chainId: BASE_CHAIN_ID,
          provider: PROVIDER_LOWER,
          consumer: CONSUMER_A,
          sequenceNumber: String(1000 + i),
          protocolVersion: "v2",
          requestTxHash: `0xfresh${i}`,
          requestBlock: 1000 + i,
          requestTime: BASE_NOW - 60_000 + i,
          gasLimit: 100_000,
          feeUsd: 0.1,
          markedUnfulfilled: false,
        });
      }
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
    });

    const oldFlags = await t.run(async (ctx) => {
      const results = [];
      for (let i = 0; i < 3; i++) {
        const doc = await ctx.db
          .query("pythEntropyPendingRequests")
          .withIndex("by_dedupKey", (q) => q.eq("dedupKey", `old-${i}`))
          .unique();
        results.push(Boolean(doc?.markedUnfulfilled));
      }
      return results;
    });
    expect(oldFlags).toEqual([true, true, true]);
  });

  it("tightens top-consumer windows and deduplicates uniqueConsumers across chains", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // CONSUMER_A active on both Base and ApeChain today (same day).
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          chainId: BASE_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_A,
          requestTime: BASE_NOW - HOUR_MS,
          reveal: { callbackFailed: false },
        }),
        // 2 days ago: excluded from 24h window (daysBack=1), included in 7d (daysBack=6).
        makeRequest({
          chainId: BASE_CHAIN_ID,
          seq: "2",
          consumer: CONSUMER_B,
          requestTime: BASE_NOW - 2 * DAY_MS,
          reveal: { callbackFailed: false },
        }),
      ],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: APE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          chainId: APE_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_A,
          requestTime: BASE_NOW - HOUR_MS,
          reveal: { callbackFailed: false },
        }),
      ],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h", "7d"],
      refreshConsumers: true,
    });

    const summary24h = await t.query(api.pythEntropy.getSummary, {
      window: "24h",
    });
    expect(summary24h!.topConsumers).toHaveLength(2);
    expect(summary24h!.totals.uniqueConsumers).toBe(1);
    expect(summary24h!.totals.uniqueConsumersCapped).toBe(false);

    const summary7d = await t.query(api.pythEntropy.getSummary, {
      window: "7d",
    });
    expect(summary7d!.totals.uniqueConsumers).toBe(2);
  });

  it("reconciles multi-provider fees independently, sums provider sequences, and tracks DAO FeeWithdrawn deltas", () => {
    const provA = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const provB = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const provNew = "0xcccccccccccccccccccccccccccccccccccccccc";

    const batch = [
      makeRequest({
        seq: "1",
        provider: provA,
        daoFeeNative: 0.0001,
        daoFeeUsd: 0.2,
        providerFeeUsd: 0.1,
        feeNative: 0.00015,
        feeUsd: 0.3,
      }),
      makeRequest({
        seq: "2",
        provider: provB,
        daoFeeNative: 0.0001,
        daoFeeUsd: 0.2,
        providerFeeUsd: 0.5,
        feeNative: 0.00035,
        feeUsd: 0.7,
      }),
      makeRequest({
        seq: "3",
        provider: provNew,
        daoFeeNative: 0.0001,
        daoFeeUsd: 0.2,
        providerFeeUsd: 0.9,
        feeNative: 0.00055,
        feeUsd: 1.1,
      }),
    ];

    const reconciled = new Map<string, bigint>([
      [provA, 1_000_000_000_000_000n], // 0.001 ETH * $2000 = $2.00
      [provB, 2_000_000_000_000_000n], // 0.002 ETH * $2000 = $4.00
    ]);
    reconcileRequestBatchByProvider(batch, reconciled, 18, 2_000);

    expect(batch[0].providerFeeUsd).toBeCloseTo(2.0, 8);
    expect(batch[0].feeUsd).toBeCloseTo(2.2, 8);
    expect(batch[1].providerFeeUsd).toBeCloseTo(4.0, 8);
    expect(batch[1].feeUsd).toBeCloseTo(4.2, 8);
    // Un-reconciled provider without prevState stays untouched.
    expect(batch[2].providerFeeUsd).toBeCloseTo(0.9, 8);
    expect(batch[2].feeUsd).toBeCloseTo(1.1, 8);

    // Multi-provider sequence sum.
    expect(
      sumProviderSequenceNumbers({
        [provA]: { lastAccruedFeesWei: "0", lastSequenceNumber: "1200" },
        [provB]: { lastAccruedFeesWei: "0", lastSequenceNumber: "345" },
      }),
    ).toBe(1545);
    expect(
      sumProviderSequenceNumbers({
        [provA]: { lastAccruedFeesWei: "0", lastSequenceNumber: "0" },
      }),
    ).toBeNull();

    // DAO FeeWithdrawn reconciliation on quiet caught-up tick.
    expect(
      computeQuietDaoReconcileDeltaWei({
        prevAccruedPythWei: "1000",
        currAccruedPythWei: "300",
        daoWithdrawalsWei: 900n, // earned = 300 - 1000 + 900 = 200
        prevPendingReconcileWei: 0n,
        requestBatchLength: 0,
      }),
    ).toBe(200n);
    expect(
      computeQuietDaoReconcileDeltaWei({
        prevAccruedPythWei: "1000",
        currAccruedPythWei: "1500",
        daoWithdrawalsWei: 0n,
        prevPendingReconcileWei: 0n,
        requestBatchLength: 1, // not quiet
      }),
    ).toBe(0n);
    expect(
      computeQuietDaoReconcileDeltaWei({
        prevAccruedPythWei: undefined,
        currAccruedPythWei: "1500",
        daoWithdrawalsWei: 0n,
        prevPendingReconcileWei: 0n,
        requestBatchLength: 0,
      }),
    ).toBe(0n);
  });

  it("discovers new contract addresses on known chains and deactivates deprecated chains", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const baseBefore = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    const existingAddr = baseBefore!.contractAddresses[0];
    const newAddr = "0x3333333333333333333333333333333333333333";

    const changes = resolveRegistryChanges(
      [
        {
          chain: "base",
          address: existingAddr.toLowerCase(), // already tracked (different case)
          type: "EvmEntropyContract",
        },
        {
          chain: "base",
          address: newAddr,
          type: "EvmEntropyContract",
        },
        {
          chain: "base",
          address: newAddr.toLowerCase(), // duplicate in payload
          type: "EvmEntropyContract",
        },
        {
          chain: "apechain_mainnet",
          address: "0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320",
          deprecated: true,
          type: "EvmEntropyContract",
        },
      ],
      [
        {
          chainId: BASE_CHAIN_ID,
          slug: "base",
          entropyExplorerChainName: "base",
          contractAddresses: [existingAddr],
        },
        {
          chainId: APE_CHAIN_ID,
          slug: "apechain",
          entropyExplorerChainName: "apechain",
          contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
        },
      ],
    );
    expect(changes.newContractAddresses).toEqual([
      { chainId: BASE_CHAIN_ID, address: newAddr },
    ]);
    expect(changes.deprecatedChainIds).toEqual([APE_CHAIN_ID]);

    const applied = await t.mutation(
      internal.pythEntropyPrune.applyRegistryCheckResult,
      {
        checkedAt: BASE_NOW,
        discovered: [],
        deprecatedChainIds: changes.deprecatedChainIds,
        newContractAddresses: changes.newContractAddresses,
      },
    );
    expect(applied).toEqual({ insertedDiscovered: 0, markedDeprecated: 1 });

    const baseAfter = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    expect(baseAfter!.contractAddresses).toEqual([existingAddr, newAddr]);

    const apeAfter = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: APE_CHAIN_ID,
    });
    expect(apeAfter!.deprecated).toBe(true);
    expect(apeAfter!.active).toBe(false);
    expect(apeAfter!.status).toBe("deprecated_upstream");
  });

  it("supports consumer filter in getRecentRequests with expanded scan cap", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    await t.run(async (ctx) => {
      // Old request by CONSUMER_B, buried beneath 20 newer CONSUMER_A requests.
      await ctx.db.insert("pythEntropyRecentRequests", {
        dedupKey: "target-b",
        chainId: BASE_CHAIN_ID,
        provider: PROVIDER_LOWER,
        consumer: CONSUMER_B,
        sequenceNumber: "1",
        protocolVersion: "v2",
        status: "fulfilled",
        requestTxHash: "0xtargetb",
        requestBlock: 1,
        requestTime: BASE_NOW - 100_000,
        revealTxHash: "0xrevb",
        revealBlock: 2,
        revealTime: BASE_NOW - 98_000,
        latencySeconds: 2,
        gasLimit: 100_000,
        callbackGasUsed: 40_000,
        feeUsd: 0.2,
      });
      for (let i = 0; i < 20; i++) {
        await ctx.db.insert("pythEntropyRecentRequests", {
          dedupKey: `noise-${i}`,
          chainId: BASE_CHAIN_ID,
          provider: PROVIDER_LOWER,
          consumer: CONSUMER_A,
          sequenceNumber: String(100 + i),
          protocolVersion: "v2",
          status: "fulfilled",
          requestTxHash: `0xnoise${i}`,
          requestBlock: 100 + i,
          requestTime: BASE_NOW - 50_000 + i * 1000,
          revealTxHash: `0xrevnoise${i}`,
          revealBlock: 101 + i,
          revealTime: BASE_NOW - 49_000 + i * 1000,
          latencySeconds: 1,
          gasLimit: 100_000,
          callbackGasUsed: 40_000,
          feeUsd: 0.2,
        });
      }
    });

    const filtered = await t.query(api.pythEntropy.getRecentRequests, {
      consumer: CONSUMER_B.toUpperCase(),
      limit: 5,
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].dedupKey).toBe("target-b");
  });

  it("enriches summary with weiStringToNative fees, accrued totals, settledFulfillmentRate, all-chain seq, and daoContext", async () => {
    expect(weiStringToNative(undefined, 18)).toBeNull();
    expect(weiStringToNative("", 18)).toBeNull();
    expect(weiStringToNative("not-a-bigint", 18)).toBeNull();
    expect(weiStringToNative("0", 18)).toBe(0);
    expect(weiStringToNative("250000000000000000", 18)).toBeCloseTo(0.25, 10);
    expect(weiStringToNative("1500000", 6)).toBeCloseTo(1.5, 10);

    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const provB = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    await t.run(async (ctx) => {
      const syncState = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = JSON.stringify({
        ETH: { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
      });
      if (syncState) {
        await ctx.db.patch(syncState._id, { nativePricesUsdJson: prices });
      } else {
        await ctx.db.insert("pythEntropySyncState", {
          key: "main",
          nativePricesUsdJson: prices,
        });
      }

      const base = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(base!._id, {
        onChainSequenceNumber: 1000,
        lastPythFeeWei: "100000000000000", // 0.0001 ETH = $0.20
        lastAccruedPythFeesWei: "500000000000000000", // 0.5 ETH = $1000
        lastRpcSource: "drpc",
        providersJson: JSON.stringify({
          [PROVIDER_LOWER]: {
            lastAccruedFeesWei: "250000000000000000", // 0.25 ETH = $500
            lastSequenceNumber: "700",
            feeConfigWei: "150000000000000", // 0.00015 ETH = $0.30
          },
          [provB]: {
            lastAccruedFeesWei: "750000000000000000", // 0.75 ETH = $1500
            lastSequenceNumber: "300",
          },
        }),
      });

      // Deprecated chain (Optimism 10) with historical sequence number.
      const opChain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", 10))
        .unique();
      await ctx.db.patch(opChain!._id, {
        active: false,
        deprecated: true,
        status: "deprecated_upstream",
        onChainSequenceNumber: 250,
      });

      // Populate daoContext tables (pythProReports + pythBuybackSnapshots fallback).
      await ctx.db.insert("pythProReports", {
        topicId: 42,
        title: "Report November 2026",
        slug: "report-nov-2026",
        url: "https://forum.pyth.network/t/report-nov-2026/42",
        authorUsername: "dao",
        createdAtMs: BASE_NOW - DAY_MS,
        lastPostedAtMs: BASE_NOW - DAY_MS,
        highestPostNumber: 1,
        reportPeriodLabel: "Nov 2026",
        monthlyRevenueRows: [],
        cumulativeRevenueRows: [],
        legacySummaryRows: [],
        monthlyDaoShareUsd: 125_000,
        rawCooked: "",
        syncedAtMs: BASE_NOW,
      });
      await ctx.db.insert("pythBuybackSnapshots", {
        timestampMs: BASE_NOW - 60_000,
        minuteBucketMs: BASE_NOW - 60_000,
        totalUsdcSpent: 1000,
        totalPythBought: 5000,
        avgBuyPriceUsd: 0.2,
      });
    });

    // 1 fulfilled, 1 unfulfilled (>10m SLA), 1 in-flight pending (<10m SLA).
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          seq: "1",
          requestTime: BASE_NOW - 60_000,
          reveal: { callbackFailed: false },
        }),
        makeRequest({
          seq: "2",
          requestTime: BASE_NOW - 20 * 60_000,
        }),
        makeRequest({
          seq: "3",
          requestTime: BASE_NOW - 2 * 60_000,
        }),
      ],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
    });

    const summary = await t.query(api.pythEntropy.getSummary, {
      window: "24h",
    });
    expect(summary!.totals.allTimeOnChainRequests).toBe(1000);
    expect(summary!.totals.allTimeOnChainRequestsAllChains).toBe(1250);
    expect(summary!.totals.totalAccruedPythFeesUsd).toBeCloseTo(1000, 6);
    expect(summary!.totals.totalAccruedProviderFeesUsd).toBeCloseTo(2000, 6);
    // inFlightPending = 2 - 1 = 1; settledDenom = max(1, 3 - 1) = 2; settledFulfillmentRate = 1/2 = 0.5
    expect(summary!.totals.settledFulfillmentRate).toBeCloseTo(0.5, 6);
    expect(summary!.daoContext).toEqual({
      latestReportPeriodLabel: "Nov 2026",
      latestReportMonthlyDaoUsd: 125_000,
      latestReportUrl: "https://forum.pyth.network/t/report-nov-2026/42",
      pythPriceUsd: 0.2,
    });

    const base = summary!.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    expect(base.lastRpcSource).toBe("drpc");
    expect(base.revealDelayBlocks).toBeGreaterThanOrEqual(0);
    expect(base.currentPythFeeNative).toBeCloseTo(0.0001, 10);
    expect(base.currentPythFeeUsd).toBeCloseTo(0.2, 6);
    expect(base.currentProviderFeeNative).toBeCloseTo(0.00015, 10);
    expect(base.currentProviderFeeUsd).toBeCloseTo(0.3, 6);
    expect(base.currentTotalFeeNative).toBeCloseTo(0.00025, 10);
    expect(base.currentTotalFeeUsd).toBeCloseTo(0.5, 6);
    expect(base.accruedPythFeesNative).toBeCloseTo(0.5, 10);
    expect(base.accruedPythFeesUsd).toBeCloseTo(1000, 6);
    expect(base.accruedProviderFeesNative).toBeCloseTo(1.0, 10);
    expect(base.accruedProviderFeesUsd).toBeCloseTo(2000, 6);

    const ape = summary!.chains.find((c) => c.chainId === APE_CHAIN_ID)!;
    expect(ape.accruedProviderFeesNative).toBeNull();
    expect(ape.accruedProviderFeesUsd).toBeNull();
    expect(ape.currentTotalFeeUsd).toBeNull();
  });

  it("deduplicates dual V1+V2 Requested and Revealed logs preferring V2 and preserves un-halved provider fees", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const v1Req: EntropyRequestedEvent = {
      kind: "requested",
      eventName: "RequestedWithCallback",
      protocolVersion: "v1",
      contractAddress: DEFAULT_ENTROPY_CHAINS[0].contractAddresses[0],
      blockNumber: 64573858,
      transactionHash: "0xreqtx1",
      logIndex: 1,
      removed: false,
      topic0: "0xa4c85ab6",
      provider: DEFAULT_ENTROPY_PROVIDER,
      caller: CONSUMER_A,
      sequenceNumber: "101339",
      userContribution: "0x" + "1".repeat(64),
      gasLimit: null,
      useBlockhash: false,
      isRequestWithCallback: true,
      extraArgs: null,
    };
    const v2Req: EntropyRequestedEvent = {
      ...v1Req,
      eventName: "Requested",
      protocolVersion: "v2",
      logIndex: 2,
      topic0: "0x209bbfee",
      provider: PROVIDER_LOWER,
      gasLimit: 500_000,
    };
    const v1Rev: EntropyRevealedEvent = {
      kind: "revealed",
      eventName: "RevealedWithCallback",
      protocolVersion: "v1",
      contractAddress: DEFAULT_ENTROPY_CHAINS[0].contractAddresses[0],
      blockNumber: 64573860,
      transactionHash: "0xrevtx1",
      logIndex: 3,
      removed: false,
      topic0: "0x40be225f",
      provider: DEFAULT_ENTROPY_PROVIDER,
      caller: CONSUMER_A,
      sequenceNumber: "101339",
      randomNumber: "0x" + "2".repeat(64),
      userContribution: "0x" + "1".repeat(64),
      providerContribution: "0x" + "3".repeat(64),
      callbackFailed: false,
      callbackReturnValue: null,
      callbackGasUsed: null,
      extraArgs: null,
    };
    const v2Rev: EntropyRevealedEvent = {
      ...v1Rev,
      eventName: "Revealed",
      protocolVersion: "v2",
      logIndex: 4,
      topic0: "0x2231996c",
      provider: PROVIDER_LOWER,
      callbackGasUsed: 75_266,
    };

    // V1 before V2 -> single V2 request & reveal with gasLimit + callbackGasUsed.
    const dedupedReqs = dedupeEntropyRequestedEvents(BASE_CHAIN_ID, [
      v1Req,
      v2Req,
    ]);
    const dedupedRevs = dedupeEntropyRevealedEvents(BASE_CHAIN_ID, [
      v1Rev,
      v2Rev,
    ]);
    expect(dedupedReqs).toHaveLength(1);
    expect(dedupedReqs[0].protocolVersion).toBe("v2");
    expect(dedupedReqs[0].gasLimit).toBe(500_000);
    expect(dedupedRevs).toHaveLength(1);
    expect(dedupedRevs[0].protocolVersion).toBe("v2");
    expect(dedupedRevs[0].callbackGasUsed).toBe(75_266);

    // Future V3 beats V2; same-version tie-breaks prefer non-null gas, callbackFailed, higher logIndex.
    const v3Req: EntropyRequestedEvent = {
      ...v2Req,
      protocolVersion: "v3",
      gasLimit: null,
      logIndex: 0,
    };
    expect(
      dedupeEntropyRequestedEvents(BASE_CHAIN_ID, [v2Req, v3Req])[0]
        .protocolVersion,
    ).toBe("v3");
    expect(
      dedupeEntropyRequestedEvents(BASE_CHAIN_ID, [
        { ...v1Req, gasLimit: 120_000, logIndex: 1 },
        { ...v1Req, gasLimit: null, logIndex: 9 },
      ])[0].gasLimit,
    ).toBe(120_000);
    expect(
      dedupeEntropyRequestedEvents(BASE_CHAIN_ID, [
        { ...v2Req, logIndex: 1 },
        { ...v2Req, logIndex: 5 },
      ])[0].logIndex,
    ).toBe(5);
    expect(
      dedupeEntropyRevealedEvents(BASE_CHAIN_ID, [
        { ...v1Rev, callbackFailed: true, logIndex: 1 },
        { ...v1Rev, callbackFailed: false, logIndex: 9 },
      ])[0].callbackFailed,
    ).toBe(true);
    expect(
      dedupeEntropyRevealedEvents(BASE_CHAIN_ID, [
        { ...v1Rev, callbackGasUsed: 42_000, callbackFailed: false, logIndex: 1 },
        { ...v1Rev, callbackGasUsed: null, callbackFailed: true, logIndex: 9 },
      ])[0].callbackGasUsed,
    ).toBe(42_000);

    // Build single deduped batch and verify decodedCountByProvider === 1 & un-halved provider fee.
    const decodedCountByProvider = new Map<string, number>();
    const revealsByKey = new Map(
      dedupedRevs.map((r) => [
        makeEntropyDedupKey(BASE_CHAIN_ID, r.provider, r.sequenceNumber),
        r,
      ]),
    );
    const requestBatch = dedupedReqs.map((req) => {
      const provKey = req.provider.toLowerCase();
      decodedCountByProvider.set(
        provKey,
        (decodedCountByProvider.get(provKey) ?? 0) + 1,
      );
      const rev = revealsByKey.get(
        makeEntropyDedupKey(BASE_CHAIN_ID, provKey, req.sequenceNumber),
      )!;
      return makeRequest({
        chainId: BASE_CHAIN_ID,
        seq: req.sequenceNumber,
        provider: provKey,
        consumer: req.caller,
        protocolVersion: req.protocolVersion,
        gasLimit: req.gasLimit,
        daoFeeNative: 0.00001,
        daoFeeUsd: 0.02,
        providerFeeUsd: 0.015,
        feeNative: 0.0000175,
        feeUsd: 0.035,
        reveal: { callbackGasUsed: rev.callbackGasUsed, callbackFailed: rev.callbackFailed },
      });
    });

    expect(decodedCountByProvider.get(PROVIDER_LOWER)).toBe(1);
    const exactProviderWei = 10_000_000_000_000n; // 0.00001 ETH * $2000 = $0.02 exact
    reconcileRequestBatchByProvider(
      requestBatch,
      new Map([[PROVIDER_LOWER, exactProviderWei]]),
      18,
      2_000,
    );
    expect(requestBatch[0].providerFeeUsd).toBeCloseTo(0.02, 10);
    expect(requestBatch[0].feeUsd).toBeCloseTo(0.04, 10);

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: requestBatch,
      orphanReveals: [],
    });
    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
    });

    const summary = await t.query(api.pythEntropy.getSummary, { window: "24h" });
    expect(summary!.totals.requests).toBe(1);
    expect(summary!.totals.byVersion).toEqual({ v2: 1 });
    expect(summary!.totals.providerFeesUsd).toBeCloseTo(0.02, 10);
    expect(summary!.totals.avgCallbackGasUsed).toBeCloseTo(75_266, 4);
    expect(summary!.totals.avgCallbackGasEfficiency).toBeCloseTo(
      75_266 / 500_000,
      8,
    );

    const recent = await t.query(api.pythEntropy.getRecentRequests, {
      chainId: BASE_CHAIN_ID,
    });
    expect(recent).toHaveLength(1);
    expect(recent[0].protocolVersion).toBe("v2");
    expect(recent[0].gasLimit).toBe(500_000);
    expect(recent[0].callbackGasUsed).toBe(75_266);
  });

  it("prefers V2 over V1 when logs arrive in reversed order and merges reveals in applyChainSyncBatch", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const v2Req: EntropyRequestedEvent = {
      kind: "requested",
      eventName: "Requested",
      protocolVersion: "v2",
      contractAddress: DEFAULT_ENTROPY_CHAINS[0].contractAddresses[0],
      blockNumber: 64573858,
      transactionHash: "0xreqtx2",
      logIndex: 1,
      removed: false,
      topic0: "0x209bbfee",
      provider: PROVIDER_LOWER,
      caller: CONSUMER_A,
      sequenceNumber: "101340",
      userContribution: "0x" + "1".repeat(64),
      gasLimit: 500_000,
      useBlockhash: null,
      isRequestWithCallback: true,
      extraArgs: null,
    };
    const v1Req: EntropyRequestedEvent = {
      ...v2Req,
      eventName: "RequestedWithCallback",
      protocolVersion: "v1",
      logIndex: 2,
      topic0: "0xa4c85ab6",
      gasLimit: null,
    };
    const v2Rev: EntropyRevealedEvent = {
      kind: "revealed",
      eventName: "Revealed",
      protocolVersion: "v2",
      contractAddress: DEFAULT_ENTROPY_CHAINS[0].contractAddresses[0],
      blockNumber: 64573860,
      transactionHash: "0xrevtx2",
      logIndex: 1,
      removed: false,
      topic0: "0x2231996c",
      provider: PROVIDER_LOWER,
      caller: CONSUMER_A,
      sequenceNumber: "101340",
      randomNumber: "0x" + "2".repeat(64),
      userContribution: "0x" + "1".repeat(64),
      providerContribution: "0x" + "3".repeat(64),
      callbackFailed: false,
      callbackReturnValue: null,
      callbackGasUsed: 75_266,
      extraArgs: null,
    };
    const v1Rev: EntropyRevealedEvent = {
      ...v2Rev,
      eventName: "RevealedWithCallback",
      protocolVersion: "v1",
      logIndex: 2,
      topic0: "0x40be225f",
      callbackGasUsed: null,
    };

    const dedupedReqs = dedupeEntropyRequestedEvents(BASE_CHAIN_ID, [
      v2Req,
      v1Req,
    ]);
    const dedupedRevs = dedupeEntropyRevealedEvents(BASE_CHAIN_ID, [
      v2Rev,
      v1Rev,
    ]);
    expect(dedupedReqs[0].protocolVersion).toBe("v2");
    expect(dedupedReqs[0].gasLimit).toBe(500_000);
    expect(dedupedRevs[0].protocolVersion).toBe("v2");
    expect(dedupedRevs[0].callbackGasUsed).toBe(75_266);

    // applyChainSyncBatch also handles direct V2+V1 duplicate inputs and merges reveals.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          seq: "101340",
          protocolVersion: "v2",
          gasLimit: 500_000,
          reveal: { callbackGasUsed: 75_266 },
        }),
        makeRequest({
          seq: "101340",
          protocolVersion: "v1",
          gasLimit: null,
          reveal: { callbackGasUsed: null },
        }),
        // Split case: V1 arrives first with reveal, V2 arrives second without reveal.
        makeRequest({
          seq: "101341",
          protocolVersion: "v1",
          gasLimit: null,
          reveal: { callbackGasUsed: null, latencySeconds: 3 },
        }),
        makeRequest({
          seq: "101341",
          protocolVersion: "v2",
          gasLimit: 400_000,
        }),
      ],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
    });
    const summary = await t.query(api.pythEntropy.getSummary, { window: "24h" });
    expect(summary!.totals.requests).toBe(2);
    expect(summary!.totals.fulfilled).toBe(2);
    expect(summary!.totals.byVersion).toEqual({ v2: 2 });
    expect(summary!.totals.avgCallbackGasUsed).toBe(75_266);
    expect(summary!.totals.avgCallbackGasEfficiency).toBeCloseTo(
      75_266 / 500_000,
      8,
    );

    const recent = await t.query(api.pythEntropy.getRecentRequests, {
      chainId: BASE_CHAIN_ID,
    });
    const r40 = recent.find((r) => r.sequenceNumber === "101340")!;
    const r41 = recent.find((r) => r.sequenceNumber === "101341")!;
    expect(r40.protocolVersion).toBe("v2");
    expect(r40.gasLimit).toBe(500_000);
    expect(r40.callbackGasUsed).toBe(75_266);
    expect(r41.protocolVersion).toBe("v2");
    expect(r41.gasLimit).toBe(400_000);
    expect(r41.callbackGasUsed).toBeNull();
    expect(r41.status).toBe("fulfilled");
    expect(r41.latencySeconds).toBe(3);
  });

  it("never clamps totalFeesUsd below daoRevenueUsd + providerFeesUsd on negative provider-fee rollupAdjustments", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const bucketTime = BASE_NOW - 5 * 60_000;
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          seq: "1",
          requestTime: bucketTime,
          daoFeeNative: 0.00061,
          daoFeeUsd: 0.9337026,
          providerFeeUsd: 0.4,
          feeNative: 0.000871,
          feeUsd: 1.3337026,
          reveal: { callbackFailed: false },
        }),
      ],
      orphanReveals: [],
      rollupAdjustments: [
        {
          bucketTime,
          totalFeesNativeDelta: -0.002,
          totalFeesUsdDelta: -3.0,
          providerFeesUsdDelta: -3.0,
        },
      ],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
    });

    const summary = await t.query(api.pythEntropy.getSummary, { window: "24h" });
    expect(summary!.totals.daoRevenueUsd).toBeCloseTo(0.9337026, 7);
    expect(summary!.totals.providerFeesUsd).toBe(0);
    expect(summary!.totals.totalFeesUsd).toBeCloseTo(0.9337026, 7);
    const base = summary!.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    expect(base.daoRevenueNative).toBeCloseTo(0.00061, 10);
    expect(base.totalFeesNative).toBeCloseTo(0.00061, 10);

    // Partial negative provider adjustment keeps totalFeesUsd === daoRevenueUsd + providerFeesUsd.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: APE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          chainId: APE_CHAIN_ID,
          seq: "1",
          requestTime: bucketTime,
          daoFeeNative: 0.1,
          daoFeeUsd: 0.5,
          providerFeeUsd: 0.4,
          feeNative: 0.18,
          feeUsd: 0.9,
          reveal: { callbackFailed: false },
        }),
      ],
      orphanReveals: [],
      rollupAdjustments: [
        {
          bucketTime,
          totalFeesNativeDelta: -0.03,
          totalFeesUsdDelta: -0.15,
          providerFeesUsdDelta: -0.15,
        },
      ],
    });
    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h"],
    });
    const afterPartial = await t.query(api.pythEntropy.getSummary, {
      window: "24h",
    });
    const ape = afterPartial!.chains.find((c) => c.chainId === APE_CHAIN_ID)!;
    expect(ape.daoRevenueUsd).toBeCloseTo(0.5, 7);
    expect(ape.providerFeesUsd).toBeCloseTo(0.25, 7);
    expect(ape.totalFeesUsd).toBeCloseTo(0.75, 7);
    expect(ape.totalFeesNative).toBeCloseTo(0.15, 7);
  });

  it("rejects stale cursors and expectedPrevBlock races in applyChainSyncBatch, and supports allowReorgReset clearing lastAccruedPythFeesWei", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Anchor Base at block 1000 with DAO accrual baseline.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      cursor: {
        lastSyncedBlock: 1000,
        lastSyncedBlockHash: "0x1000",
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
      },
      onChainState: {
        lastAccruedPythFeesWei: "123456",
      },
      requests: [],
      orphanReveals: [],
    });

    // Non-monotonic cursor (<= 1000) aborts idempotently without ingesting.
    const rewindRes = await t.mutation(
      internal.pythEntropy.applyChainSyncBatch,
      {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW + 1000,
        nextSyncAt: BASE_NOW + HOUR_MS,
        expectedPrevBlock: 1000,
        cursor: {
          lastSyncedBlock: 999,
          lastSyncedBlockHash: "0x999",
          lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
        },
        requests: [makeRequest({ seq: "1" })],
        orphanReveals: [],
      },
    );
    expect(rewindRes).toEqual({
      newRequests: 0,
      resolvedPending: 0,
      skippedDuplicates: 1,
      tapeInserted: 0,
      tapeUpdated: 0,
    });

    // Equal cursor (== 1000) also aborts.
    const equalRes = await t.mutation(
      internal.pythEntropy.applyChainSyncBatch,
      {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW + 1000,
        nextSyncAt: BASE_NOW + HOUR_MS,
        cursor: {
          lastSyncedBlock: 1000,
          lastSyncedBlockHash: "0x1000",
          lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
        },
        requests: [makeRequest({ seq: "2" })],
        orphanReveals: [],
      },
    );
    expect(equalRes.newRequests).toBe(0);
    expect(equalRes.skippedDuplicates).toBe(1);

    // Mismatched expectedPrevBlock on final chunk aborts.
    const raceFinalRes = await t.mutation(
      internal.pythEntropy.applyChainSyncBatch,
      {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW + 1000,
        nextSyncAt: BASE_NOW + HOUR_MS,
        expectedPrevBlock: 900,
        cursor: {
          lastSyncedBlock: 1100,
          lastSyncedBlockHash: "0x1100",
          lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
        },
        requests: [makeRequest({ seq: "3" })],
        orphanReveals: [],
      },
    );
    expect(raceFinalRes.newRequests).toBe(0);
    expect(raceFinalRes.skippedDuplicates).toBe(1);

    // Mismatched expectedPrevBlock on intermediate (no-cursor) chunk aborts.
    const raceMidRes = await t.mutation(
      internal.pythEntropy.applyChainSyncBatch,
      {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW + 1000,
        nextSyncAt: BASE_NOW + HOUR_MS,
        expectedPrevBlock: 900,
        requests: [makeRequest({ seq: "4" })],
        orphanReveals: [],
      },
    );
    expect(raceMidRes.newRequests).toBe(0);
    expect(raceMidRes.skippedDuplicates).toBe(1);

    // Reorg reset with allowReorgReset: true clears lastAccruedPythFeesWei.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW + 2000,
      nextSyncAt: BASE_NOW + HOUR_MS,
      allowReorgReset: true,
      cursor: {
        lastSyncedBlock: 995,
        lastSyncedBlockHash: "0xreorg",
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
      },
      onChainState: {
        lastAccruedPythFeesWei: null,
        providersJson: "{}",
        pendingReconcileFeeWei: "0",
      },
      requests: [],
      orphanReveals: [],
    });
    const afterReorg = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    expect(afterReorg!.lastSyncedBlock).toBe(995);
    expect(afterReorg!.lastAccruedPythFeesWei).toBeUndefined();
  });

  it("ignores stale releaseSyncLock calls and only commits updates for the active runId", async () => {
    const t = convexTest(schema, modules);

    const acquired = await t.mutation(internal.pythEntropy.acquireSyncLock, {
      runId: "run-active",
      now: BASE_NOW,
      ttlMs: 480_000,
    });
    expect(acquired.acquired).toBe(true);

    // Stale release must NOT clear lock or overwrite state fields.
    await t.mutation(internal.pythEntropy.releaseSyncLock, {
      runId: "run-stale",
      lastGlobalSyncAt: BASE_NOW - 10_000,
      nativePricesUsdJson: JSON.stringify({ ETH: { usd: 1, source: "old", updatedAt: 0 } }),
      lastError: "stale error",
    });

    const ctxAfterStale = await t.query(internal.pythEntropy.getSyncContext, {});
    expect(ctxAfterStale.syncState!.syncRunId).toBe("run-active");
    expect(ctxAfterStale.syncState!.syncLockUntil).toBe(BASE_NOW + 480_000);
    expect(ctxAfterStale.syncState!.lastGlobalSyncAt).toBeUndefined();
    expect(ctxAfterStale.syncState!.nativePricesUsdJson).toBeUndefined();
    expect(ctxAfterStale.syncState!.lastError).toBeUndefined();

    // Matching runId releases lock and commits updates.
    const freshPrices = JSON.stringify({
      ETH: { usd: 2500, source: "hermes", updatedAt: BASE_NOW },
    });
    await t.mutation(internal.pythEntropy.releaseSyncLock, {
      runId: "run-active",
      lastGlobalSyncAt: BASE_NOW,
      nativePricesUsdJson: freshPrices,
      lastError: null,
    });
    const ctxAfterRelease = await t.query(internal.pythEntropy.getSyncContext, {});
    expect(ctxAfterRelease.syncState!.syncRunId).toBeUndefined();
    expect(ctxAfterRelease.syncState!.syncLockUntil).toBeUndefined();
    expect(ctxAfterRelease.syncState!.lastGlobalSyncAt).toBe(BASE_NOW);
    expect(ctxAfterRelease.syncState!.nativePricesUsdJson).toBe(freshPrices);
  });

  it("returns null for malformed short-topic logs and throws on non-array eth_getLogs results", async () => {
    const baseRaw = {
      address: DEFAULT_ENTROPY_CHAINS[0].contractAddresses[0],
      data: "0x" + "0".repeat(512),
      blockNumber: "0x100",
      transactionHash: "0x" + "a".repeat(64),
      logIndex: "0x0",
    };
    expect(
      decodeEntropyLog({ ...baseRaw, topics: [ENTROPY_TOPICS.V2_REQUESTED, "0x" + "0".repeat(64)] }),
    ).toBeNull();
    expect(
      decodeEntropyLog({ ...baseRaw, topics: [ENTROPY_TOPICS.V2_WITHDRAWAL] }),
    ).toBeNull();
    expect(
      decodeEntropyLog({ ...baseRaw, topics: [ENTROPY_TOPICS.ERC1967_UPGRADED] }),
    ).toBeNull();
    expect(
      decodeEntropyLog({ ...baseRaw, topics: [ENTROPY_TOPICS.V1_CALLBACK_FAILED, "0x"] }),
    ).toBeNull();

    const nonArrayFetcher: typeof fetch = async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    await expect(
      fetchLogsAdaptive({
        address: [DEFAULT_ENTROPY_CHAINS[0].contractAddresses[0]],
        fromBlock: 100,
        toBlock: 200,
        endpoints: ["https://rpc.example"],
        fetcher: nonArrayFetcher,
        rpcOptions: { maxRetries: 0 },
      }),
    ).rejects.toThrow(/non-array/i);
  });

  it("preserves auto-discovered V3 proxy addresses across seedDefaultChains", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });
    const extraProxy = "0x3333333333333333333333333333333333333333";
    const defaultAddrLower =
      DEFAULT_ENTROPY_CHAINS.find((c) => c.chainId === BASE_CHAIN_ID)!
        .contractAddresses[0].toLowerCase();

    await t.run(async (ctx) => {
      const base = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(base!._id, {
        contractAddresses: [defaultAddrLower, extraProxy],
      });
    });

    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW + 1000,
    });
    const baseAfter = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    // Default address is not duplicated case-insensitively, and extra V3 proxy is preserved.
    expect(baseAfter!.contractAddresses).toHaveLength(2);
    expect(
      baseAfter!.contractAddresses.map((a) => a.toLowerCase()),
    ).toContain(extraProxy);
  });

  it("scopes 24h settledFulfillmentRate away from 48h pending rows and exposes per-chain uniqueConsumers & settledFulfillmentRate", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Base within 24h: 1 fulfilled (CONSUMER_A), 1 unfulfilled (>10m SLA, CONSUMER_B).
    // Base 48h ago: 1 stale pending row (must NOT inflate 24h inFlightPending!).
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          chainId: BASE_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_A,
          requestTime: BASE_NOW - 30 * 60_000,
          reveal: { callbackFailed: false },
        }),
        makeRequest({
          chainId: BASE_CHAIN_ID,
          seq: "2",
          consumer: CONSUMER_B,
          requestTime: BASE_NOW - 20 * 60_000,
        }),
        makeRequest({
          chainId: BASE_CHAIN_ID,
          seq: "3",
          consumer: CONSUMER_A,
          requestTime: BASE_NOW - 48 * HOUR_MS,
        }),
      ],
      orphanReveals: [],
    });

    // ApeChain within 24h: 1 fulfilled (CONSUMER_A).
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: APE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        makeRequest({
          chainId: APE_CHAIN_ID,
          seq: "10",
          consumer: CONSUMER_A,
          requestTime: BASE_NOW - 10 * 60_000,
          reveal: { callbackFailed: false },
        }),
      ],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h", "7d", "all"],
      refreshConsumers: true,
    });

    const s24 = await t.query(api.pythEntropy.getSummary, { window: "24h" });
    const base24 = s24!.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    const ape24 = s24!.chains.find((c) => c.chainId === APE_CHAIN_ID)!;
    // 24h Base has 1 fulfilled + 1 unfulfilled (48h row ignored): 1/2 = 0.5.
    expect(base24.settledFulfillmentRate).toBeCloseTo(0.5, 6);
    expect(base24.uniqueConsumers).toBe(2);
    expect(ape24.settledFulfillmentRate).toBeCloseTo(1.0, 6);
    expect(ape24.uniqueConsumers).toBe(1);
    // Global 24h: 2 fulfilled + 1 unfulfilled (48h row ignored): 2/3.
    expect(s24!.totals.settledFulfillmentRate).toBeCloseTo(2 / 3, 6);
    // Cross-chain deduped uniqueConsumers = 2 (A + B).
    expect(s24!.totals.uniqueConsumers).toBe(2);

    const sAll = await t.query(api.pythEntropy.getSummary, { window: "all" });
    expect(sAll!.chains.find((c) => c.chainId === BASE_CHAIN_ID)!.uniqueConsumers).toBe(2);
    expect(sAll!.chains.find((c) => c.chainId === APE_CHAIN_ID)!.uniqueConsumers).toBe(1);
  });

  it("chunks large batches, emits adjustments for unmatched providers, and absorbs negative reconcile deltas onto requestBatch", () => {
    const reqs = Array.from({ length: 450 }, (_, i) => i);
    const orphans = Array.from({ length: 60 }, (_, i) => i);
    const chunks = chunkSyncBatch(reqs, orphans, 200);
    expect(chunks.map((c) => [c.requests.length, c.orphanReveals.length])).toEqual([
      [200, 0],
      [200, 0],
      [50, 60],
    ]);
    expect(chunkSyncBatch([], [], 200)).toEqual([{ requests: [], orphanReveals: [] }]);

    // Unmatched reconciled provider with deltaWei > 0n emits a rollupAdjustment.
    const provA = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const provB = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const batch = [
      makeRequest({
        seq: "1",
        provider: provA,
        daoFeeNative: 0.0001,
        daoFeeUsd: 0.2,
        providerFeeUsd: 0.5,
        feeNative: 0.00035,
        feeUsd: 0.7,
      }),
    ];
    const adjustments = reconcileRequestBatchByProvider(
      batch,
      new Map([
        [provA, 250_000_000_000_000n], // 0.00025 ETH = $0.50
        [provB, 100_000_000_000_000n], // 0.0001 ETH = $0.20 (0 requests in batch)
      ]),
      18,
      2_000,
      BASE_NOW,
    );
    expect(adjustments).toHaveLength(1);
    expect(adjustments[0].providerFeesUsdDelta).toBeCloseTo(0.2, 8);
    expect(adjustments[0].bucketTime).toBe(BASE_NOW);

    // Negative reconcile delta absorbed onto requestBatch first before spilling remainder.
    const estWei = 250_000_000_000_000n; // 0.00025 ETH = $0.50
    const leftoverPartial = absorbNegativeReconcileDelta(
      batch,
      -100_000_000_000_000n,
      estWei,
      18,
      2_000,
    );
    expect(leftoverPartial).toBe(0n);
    expect(batch[0].providerFeeUsd).toBeCloseTo(0.3, 8);
    expect(batch[0].feeUsd).toBeCloseTo(0.5, 8);

    const leftoverOverflow = absorbNegativeReconcileDelta(
      batch,
      -200_000_000_000_000n,
      150_000_000_000_000n,
      18,
      2_000,
    );
    expect(leftoverOverflow).toBe(-50_000_000_000_000n);
    expect(batch[0].providerFeeUsd).toBe(0);
    expect(batch[0].feeUsd).toBeCloseTo(0.2, 8);
  });

  it("plans block-boundary chunks with MAX_MUTATION_BATCH=150, orphan-first ordering, and enforces maxFulfilledTape", async () => {
    expect(MAX_MUTATION_BATCH).toBe(150);

    // Out-of-order requests across blocks 100 (100), 101 (100), 102 (50) + 120 orphans.
    const reqs = [
      ...Array.from({ length: 50 }, (_, i) =>
        makeRequest({
          seq: String(200 + i),
          requestBlock: 102,
          requestTime: BASE_NOW - 10_000 + i,
          reveal: { callbackFailed: false },
        }),
      ),
      ...Array.from({ length: 100 }, (_, i) =>
        makeRequest({
          seq: String(100 + i),
          requestBlock: 101,
          requestTime: BASE_NOW - 20_000 + i,
          reveal: { callbackFailed: false },
        }),
      ),
      ...Array.from({ length: 100 }, (_, i) =>
        makeRequest({
          seq: String(i),
          requestBlock: 100,
          requestTime: BASE_NOW - 30_000 + i,
          reveal: { callbackFailed: false },
        }),
      ),
    ];
    const orphans = Array.from({ length: 120 }, (_, i) => ({
      dedupKey: `orphan:${i}`,
    }));

    const planned = planSyncMutationChunks(reqs, orphans);
    // Blocks 101 (100) + 102 (50) pack together into one 150-request final chunk -> 0 room for orphans -> orphan-only chunk emitted FIRST.
    expect(planned).toHaveLength(3);
    expect(planned[0].isFinal).toBe(false);
    expect(planned[0].requests).toHaveLength(0);
    expect(planned[0].orphanReveals).toHaveLength(120);
    expect(planned[0].chunkMaxBlock).toBeUndefined();

    expect(planned[1].isFinal).toBe(false);
    expect(planned[1].requests).toHaveLength(100);
    expect(planned[1].chunkMaxBlock).toBe(100);
    expect(planned[1].chunkMaxBlockTs).toBe(Math.floor((BASE_NOW - 30_000 + 99) / 1000));

    expect(planned[2].isFinal).toBe(true);
    expect(planned[2].requests).toHaveLength(150);
    expect(planned[2].orphanReveals).toHaveLength(0);

    // When blocks cannot pack together (block 100=100, block 101=100, block 102=60), we get 4 chunks with remaining orphans in the final chunk.
    const reqs4 = [
      ...reqs,
      ...Array.from({ length: 10 }, (_, i) =>
        makeRequest({
          seq: String(300 + i),
          requestBlock: 102,
          requestTime: BASE_NOW - 9_000 + i,
          reveal: { callbackFailed: false },
        }),
      ),
    ];
    const planned4 = planSyncMutationChunks(reqs4, orphans);
    expect(planned4).toHaveLength(4);
    expect(planned4[0].isFinal).toBe(false);
    expect(planned4[0].requests).toHaveLength(0);
    expect(planned4[0].orphanReveals).toHaveLength(120);
    expect(planned4[1].chunkMaxBlock).toBe(100);
    expect(planned4[2].chunkMaxBlock).toBe(101);
    expect(planned4[3].isFinal).toBe(true);
    expect(planned4[3].requests).toHaveLength(60);
    expect(planned4[3].orphanReveals).toHaveLength(0);

    // A single block exceeding MAX_MUTATION_BATCH stays in one chunk (never split).
    const hugeBlock = Array.from({ length: 180 }, (_, i) =>
      makeRequest({ seq: String(i), requestBlock: 500, requestTime: BASE_NOW }),
    );
    const hugePlanned = planSyncMutationChunks(hugeBlock, [{ dedupKey: "o1" }]);
    expect(hugePlanned).toHaveLength(2);
    expect(hugePlanned[0]).toMatchObject({
      requests: [],
      orphanReveals: [{ dedupKey: "o1" }],
      isFinal: false,
    });
    expect(hugePlanned[1].isFinal).toBe(true);
    expect(hugePlanned[1].requests).toHaveLength(180);

    // Verify applyChainSyncBatch with maxFulfilledTape: 0 writes 0 fulfilled tape rows
    // while keeping callback_failed/pending and advancing block-boundary cursor with empty hash.
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      cursor: {
        lastSyncedBlock: 99,
        lastSyncedBlockHash: "0xprevhash",
        lastSyncedBlockTimestamp: Math.floor((BASE_NOW - 60_000) / 1000),
      },
      requests: [],
      orphanReveals: [],
    });

    const chunk1Res = await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      tapeMode: "lean",
      maxFulfilledTape: 0,
      expectedPrevBlock: 99,
      cursor: {
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "",
        lastSyncedBlockTimestamp: Math.floor((BASE_NOW - 30_000) / 1000),
      },
      requests: [
        ...reqs.filter((r) => r.requestBlock === 100),
        makeRequest({
          seq: "999",
          requestBlock: 100,
          requestTime: BASE_NOW - 29_000,
          reveal: { callbackFailed: true },
        }),
      ],
      orphanReveals: [],
    });
    expect(chunk1Res.newRequests).toBe(101);
    expect(chunk1Res.tapeInserted).toBe(1); // Only callback_failed written!

    // Final chunk advances from runningExpectedPrevBlock=100 to 102 with per-tick cap 25.
    const chunk2Res = await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      tapeMode: "lean",
      maxFulfilledTape: 25,
      expectedPrevBlock: 100,
      cursor: {
        lastSyncedBlock: 102,
        lastSyncedBlockHash: "0xendhash",
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
      },
      requests: reqs.filter((r) => r.requestBlock === 102),
      orphanReveals: [],
    });
    expect(chunk2Res.newRequests).toBe(50);
    expect(chunk2Res.tapeInserted).toBe(25);

    const recent = await t.query(api.pythEntropy.getRecentRequests, {
      chainId: BASE_CHAIN_ID,
      limit: 100,
    });
    expect(recent.filter((r) => r.status === "fulfilled")).toHaveLength(25);
    expect(recent.filter((r) => r.status === "callback_failed")).toHaveLength(1);
  });

  it("guards syncSingleChain with acquireSyncLock/releaseSyncLock and skips reorg check on empty hash", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Hold lock from another runId.
    const lock = await t.mutation(internal.pythEntropy.acquireSyncLock, {
      runId: "other-run",
      now: BASE_NOW,
      ttlMs: 480_000,
    });
    expect(lock.acquired).toBe(true);

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const busyRes = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(busyRes).toEqual({
        ok: false,
        newRequests: 0,
        error: "Entropy sync lock busy",
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      // Lock is still held by other-run.
      const ctxStillLocked = await t.query(internal.pythEntropy.getSyncContext, {});
      expect(ctxStillLocked.syncState!.syncRunId).toBe("other-run");

      // Release other-run, put Base at block 100 with empty hash (intermediate chunk state).
      await t.mutation(internal.pythEntropy.releaseSyncLock, { runId: "other-run" });
      await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW,
        nextSyncAt: BASE_NOW + HOUR_MS,
        cursor: {
          lastSyncedBlock: 100,
          lastSyncedBlockHash: "",
          lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
        },
        requests: [],
        orphanReveals: [],
      });
      // Seed fresh native prices so syncSingleChain skips external price fetch.
      await t.run(async (ctx) => {
        const state = await ctx.db
          .query("pythEntropySyncState")
          .withIndex("by_key", (q) => q.eq("key", "main"))
          .unique();
        const prices = Object.fromEntries(
          ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
            s,
            { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
          ]),
        );
        await ctx.db.patch(state!._id, {
          nativePricesUsdJson: JSON.stringify(prices),
        });
      });

      let reorgHeaderFetched = false;
      fetchSpy.mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params: unknown[];
        };
        if (body.method === "eth_blockNumber") {
          // Base finalityLagBlocks = 50 -> 0xa0 (160) gives safeHead = 110 > 100.
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xa0" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (body.method === "eth_getBlockByNumber") {
          if (body.params[0] === "0x64") {
            reorgHeaderFetched = true;
          }
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                number: body.params[0],
                hash: "0x" + "c".repeat(64),
                parentHash: "0x" + "b".repeat(64),
                timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getLogs") {
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" + "0".repeat(64) }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const okRes = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(okRes.ok).toBe(true);
      expect(reorgHeaderFetched).toBe(false);

      const baseAfter = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(baseAfter!.lastSyncedBlock).toBe(110);

      // Lock MUST be released after syncSingleChain finishes.
      const ctxAfter = await t.query(internal.pythEntropy.getSyncContext, {});
      expect(ctxAfter.syncState!.syncRunId).toBeUndefined();
      expect(ctxAfter.syncState!.syncLockUntil).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("accumulates pendingReconcileFeeWei and preserves provider baselines when getProviderInfoV2 fails or falls back to latest", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.replace(/^0x/i, "").toLowerCase().padStart(64, "0");
    const wordBytes32 = (b: string): string =>
      b.replace(/^0x/i, "").toLowerCase().padEnd(64, "0");
    const encodeDynamicBytes = (hexNo0x: string): string => {
      const byteLen = hexNo0x.length / 2;
      const paddedLen = Math.ceil(byteLen / 32) * 32;
      return wordUint(byteLen) + hexNo0x.padEnd(paddedLen * 2, "0");
    };
    const encodeProviderInfoV2 = (args: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = encodeDynamicBytes("");
      const uri = encodeDynamicBytes("");
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + meta.length / 2;
      const structBody =
        wordUint(args.feeInWei) +
        wordUint(args.accruedFeesInWei) +
        wordBytes32("0x" + "1".repeat(64)) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(args.sequenceNumber) +
        wordBytes32("0x" + "2".repeat(64)) +
        wordUint(args.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(args.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const provA = PROVIDER_LOWER;
    const provFeeWei = 100_000_000_000_000n; // 0.0001 ETH
    const pythFeeWei = 10_000_000_000_000n; // 0.00001 ETH
    const requestLogData =
      "0x" +
      wordBytes32("0x" + "1".repeat(64)) +
      wordUint(200_000) +
      wordUint(96) +
      encodeDynamicBytes("");

    const makeReqLog = (seq: bigint, block: number) => ({
      address: DEFAULT_ENTROPY_CHAINS.find((c) => c.chainId === BASE_CHAIN_ID)!
        .contractAddresses[0],
      topics: [
        ENTROPY_TOPICS.V2_REQUESTED,
        "0x" + wordAddr(provA),
        "0x" + wordAddr(CONSUMER_A),
        "0x" + wordUint(seq),
      ],
      data: requestLogData,
      blockNumber: "0x" + block.toString(16),
      blockHash: "0x" + "d".repeat(64),
      transactionHash: "0x" + seq.toString(16).padStart(64, "0"),
      logIndex: "0x0",
      removed: false,
    });

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
    });

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      cursor: {
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000),
      },
      onChainState: {
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "100000000000000",
        providersJson: JSON.stringify({
          [provA]: {
            lastAccruedFeesWei: "1000000000000000",
            lastSequenceNumber: "10",
            feeConfigWei: provFeeWei.toString(),
          },
        }),
        pendingReconcileFeeWei: "0",
        sequenceGapDetected: false,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW,
      },
      requests: [],
      orphanReveals: [],
    });

    const getProviderInfoSel = "0x2f9b787b";
    let mode: "fail" | "fallback_latest" = "fail";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params: unknown[];
      };
      if (body.method === "eth_blockNumber") {
        // Base finalityLagBlocks = 50 -> tick 1 safeHead = 110, tick 2 safeHead = 115.
        const latestHex = mode === "fail" ? "0xa0" : "0xa5";
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: latestHex }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (body.method === "eth_getBlockByNumber") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              number: body.params[0],
              hash: "0x" + "a".repeat(64),
              parentHash: "0x" + "9".repeat(64),
              timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_getLogs") {
        const blockNum = mode === "fail" ? 105 : 112;
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: [makeReqLog(mode === "fail" ? 11n : 12n, blockNum)],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_call") {
        const call = body.params[0] as { data: string };
        const tag = body.params[1] as string;
        if (call.data.startsWith(getProviderInfoSel)) {
          if (mode === "fail") {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                error: { code: -32000, message: "execution reverted" },
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (tag !== "latest") {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                error: { code: -32602, message: "Archive requests require a personal token" },
              }),
              { status: 403, headers: { "Content-Type": "application/json" } },
            );
          }
          // Return inflated sequenceNumber (99) and accruedFees from "latest"
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: encodeProviderInfoV2({
                feeInWei: provFeeWei,
                accruedFeesInWei: 9_999_000_000_000_000n,
                sequenceNumber: 99n,
                defaultGasLimit: 200_000,
              }),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        // getAccruedPythFees
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" + wordUint(100_000_000_000_000n) }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected RPC method: ${body.method}`);
    });

    try {
      // Tick 1: getProviderInfoV2 fails completely -> baseline stays stale & pendingReconcileFeeWei accumulates!
      const res1 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(res1.ok).toBe(true);
      expect(res1.newRequests).toBe(1);
      const afterFail = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(afterFail!.pendingReconcileFeeWei).toBe(provFeeWei.toString());
      expect(JSON.parse(afterFail!.providersJson)[provA]).toMatchObject({
        lastAccruedFeesWei: "1000000000000000",
        lastSequenceNumber: "10",
      });
      expect(afterFail!.sequenceGapDetected).toBe(false);

      // Tick 2: getProviderInfoV2 falls back to "latest" -> must NOT advance baseline or trigger sequenceGapDetected!
      mode = "fallback_latest";
      const res2 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(res2.ok).toBe(true);
      expect(res2.newRequests).toBe(1);
      const afterFallback = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(afterFallback!.pendingReconcileFeeWei).toBe((provFeeWei * 2n).toString());
      expect(JSON.parse(afterFallback!.providersJson)[provA]).toMatchObject({
        lastAccruedFeesWei: "1000000000000000",
        lastSequenceNumber: "10",
      });
      expect(afterFallback!.sequenceGapDetected).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("computes inFlightPending from !markedUnfulfilled pending rows even after >72h pruning and saturation", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const fourDaysAgo = BASE_NOW - 4 * DAY_MS;
    const recentTime = BASE_NOW - 2 * 60_000;

    // 7d has: 10 fulfilled, 2 unfulfilled (4d ago -> will be pruned from pending table), 3 fresh in-flight.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [
        ...Array.from({ length: 10 }, (_, i) =>
          makeRequest({
            seq: String(i + 1),
            requestTime: BASE_NOW - 2 * DAY_MS,
            reveal: { callbackFailed: false },
          }),
        ),
        makeRequest({ seq: "11", requestTime: fourDaysAgo }),
        makeRequest({ seq: "12", requestTime: fourDaysAgo }),
        makeRequest({ seq: "13", requestTime: recentTime }),
        makeRequest({ seq: "14", requestTime: recentTime }),
        makeRequest({ seq: "15", requestTime: recentTime }),
      ],
      orphanReveals: [],
    });

    // Prune >72h pending rows (removes seq 11 and 12 while rollup unfulfilled stays 2).
    await t.mutation(internal.pythEntropyPrune.pruneEntropyData, {
      now: BASE_NOW,
      force: true,
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["7d"],
      refreshConsumers: true,
    });

    const s7 = await t.query(api.pythEntropy.getSummary, { window: "7d" });
    // requests=15, inFlightPending=3, settledDenom=12, resolved=10 -> 10/12 (NOT 10/14!).
    expect(s7!.totals.unfulfilled).toBe(2);
    expect(s7!.totals.settledFulfillmentRate).toBeCloseTo(10 / 12, 6);
    const base7 = s7!.chains.find((c) => c.chainId === BASE_CHAIN_ID)!;
    expect(base7.settledFulfillmentRate).toBeCloseTo(10 / 12, 6);

    // Saturation check: >500 old markedUnfulfilled rows must not starve fresh in-flight rows.
    await t.run(async (ctx) => {
      for (let i = 0; i < 505; i++) {
        await ctx.db.insert("pythEntropyPendingRequests", {
          dedupKey: `sat:${i}`,
          chainId: BASE_CHAIN_ID,
          provider: PROVIDER_LOWER,
          consumer: CONSUMER_A,
          sequenceNumber: String(10_000 + i),
          protocolVersion: "v2",
          requestTxHash: `0xsat${i}`,
          requestBlock: 100 + i,
          requestTime: BASE_NOW - 48 * HOUR_MS + i,
          gasLimit: 100_000,
          feeUsd: 0.1,
          markedUnfulfilled: true,
        });
      }
    });
    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["7d"],
    });
    const s7Sat = await t.query(api.pythEntropy.getSummary, { window: "7d" });
    expect(s7Sat!.totals.settledFulfillmentRate).toBeCloseTo(10 / 12, 6);
  });

  it("deduplicates CREATE2 addresses on 'all' window uniqueConsumers, reports uniqueConsumersCapped at 2000, and reads >1500 rows for 30d", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Same CREATE2 address on Base and ApeChain -> all-time uniqueConsumers = 1 (not 2!).
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [makeRequest({ chainId: BASE_CHAIN_ID, seq: "1", consumer: CONSUMER_A })],
      orphanReveals: [],
    });
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: APE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      requests: [makeRequest({ chainId: APE_CHAIN_ID, seq: "1", consumer: CONSUMER_A })],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["all"],
      refreshConsumers: true,
    });
    const sAll = await t.query(api.pythEntropy.getSummary, { window: "all" });
    expect(sAll!.totals.uniqueConsumers).toBe(1);
    expect(sAll!.totals.uniqueConsumersCapped).toBe(false);
    expect(sAll!.chains.find((c) => c.chainId === BASE_CHAIN_ID)!.uniqueConsumers).toBe(1);
    expect(sAll!.chains.find((c) => c.chainId === APE_CHAIN_ID)!.uniqueConsumers).toBe(1);

    // 2000 rows in pythEntropyConsumerAllTime -> uniqueConsumersCapped: true.
    await t.run(async (ctx) => {
      for (let i = 0; i < 1999; i++) {
        await ctx.db.insert("pythEntropyConsumerAllTime", {
          chainId: BASE_CHAIN_ID,
          consumer: `0x${(i + 100).toString(16).padStart(40, "0")}`,
          requestCount: 1,
          fulfilledCount: 1,
          callbackFailedCount: 0,
          feesUsd: 0.1,
          lastSeenAt: BASE_NOW,
        });
      }
      // 1800 rows in pythEntropyConsumerDailyBuckets within 30d -> should NOT cap at old 1500 limit.
      for (let i = 0; i < 1800; i++) {
        await ctx.db.insert("pythEntropyConsumerDailyBuckets", {
          dayStart: BASE_NOW - ((i % 20) + 1) * DAY_MS,
          chainId: BASE_CHAIN_ID,
          consumer: `0x${(i + 5000).toString(16).padStart(40, "0")}`,
          requestCount: 1,
          fulfilledCount: 1,
          callbackFailedCount: 0,
          feesUsd: 0.1,
          lastSeenAt: BASE_NOW - ((i % 20) + 1) * DAY_MS,
        });
      }
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["30d", "all"],
      refreshConsumers: true,
    });
    const sAllCapped = await t.query(api.pythEntropy.getSummary, { window: "all" });
    expect(sAllCapped!.totals.uniqueConsumersCapped).toBe(true);
    expect(sAllCapped!.totals.uniqueConsumers).toBe(2000);

    const s30 = await t.query(api.pythEntropy.getSummary, { window: "30d" });
    expect(s30!.totals.uniqueConsumersCapped).toBe(false);
    expect(s30!.totals.uniqueConsumers).toBe(1801); // 1800 inserted + CONSUMER_A
  });

  it("redacts secrets in recordChainSyncError and releaseSyncLock", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    await t.mutation(internal.pythEntropy.recordChainSyncError, {
      chainId: BASE_CHAIN_ID,
      error:
        "HTTP 403 at https://lb.drpc.org/ogrpc?network=base&dkey=liveKey12345 Bearer jwt.token.val",
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
    });
    const chain = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    expect(chain!.lastError).not.toContain("liveKey12345");
    expect(chain!.lastError).not.toContain("jwt.token.val");
    expect(chain!.lastError).toContain("dkey=[REDACTED]");
    expect(chain!.lastError).toContain("Bearer [REDACTED]");

    await t.mutation(internal.pythEntropy.acquireSyncLock, {
      runId: "redact-run",
      now: BASE_NOW,
      ttlMs: 60_000,
    });
    await t.mutation(internal.pythEntropy.releaseSyncLock, {
      runId: "redact-run",
      lastError: "dkey=truncSecret777 ?api_key=abc999",
    });
    const syncCtx = await t.query(internal.pythEntropy.getSyncContext, {});
    expect(syncCtx.syncState!.lastError).not.toContain("truncSecret777");
    expect(syncCtx.syncState!.lastError).not.toContain("abc999");
    expect(syncCtx.syncState!.lastError).toContain("dkey=[REDACTED]");
    expect(syncCtx.syncState!.lastError).toContain("api_key=[REDACTED]");
  });

  it("returns null for totalAccrued*FeesUsd when all chains are null and updates lastConsumerRefreshAt on 24h consumer refreshes only", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["24h", "7d", "30d", "all"],
      refreshConsumers: true,
    });
    const summary = await t.query(api.pythEntropy.getSummary, { window: "24h" });
    expect(summary!.totals.totalAccruedPythFeesUsd).toBeNull();
    expect(summary!.totals.totalAccruedProviderFeesUsd).toBeNull();

    const stateAfterFull = await t.query(internal.pythEntropy.getSyncContext, {});
    expect(stateAfterFull.syncState!.lastConsumerRefreshAt).toBe(BASE_NOW);

    // Partial ["24h", "7d"] continuation rebuild with refreshConsumers: false preserves lastConsumerRefreshAt.
    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW + 60_000,
      windows: ["24h", "7d"],
      refreshConsumers: false,
    });
    const stateAfterSkipped = await t.query(
      internal.pythEntropy.getSyncContext,
      {},
    );
    expect(stateAfterSkipped.syncState!.lastConsumerRefreshAt).toBe(BASE_NOW);

    // Scheduled 2h ["24h"] consumer refresh DOES bump lastConsumerRefreshAt (avoids re-scanning every 30m between 2h–23h).
    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW + 120_000,
      windows: ["24h"],
      refreshConsumers: true,
    });
    const stateAfterShortRefresh = await t.query(
      internal.pythEntropy.getSyncContext,
      {},
    );
    expect(stateAfterShortRefresh.syncState!.lastConsumerRefreshAt).toBe(
      BASE_NOW + 120_000,
    );

    // Long ["30d", "all"] rebuild with refreshConsumers: false refreshes 30d/all consumers without bumping lastConsumerRefreshAt.
    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW + 180_000,
      windows: ["30d", "all"],
      refreshConsumers: false,
    });
    const stateAfterLongNoFlag = await t.query(
      internal.pythEntropy.getSyncContext,
      {},
    );
    expect(stateAfterLongNoFlag.syncState!.lastConsumerRefreshAt).toBe(
      BASE_NOW + 120_000,
    );
  });

  it("bypasses stale-zero 7d consumer cache when requests > 0 and avoids bumping last7dCacheRefreshAt on non-empty continuation rebuilds", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // Initial anchor rebuild creates a 7d cache with requests: 0 and uniqueConsumers: 0.
    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW,
      windows: ["7d"],
      refreshConsumers: true,
    });
    const initial7d = await t.query(api.pythEntropy.getSummary, {
      window: "7d",
    });
    expect(initial7d!.totals.requests).toBe(0);
    expect(initial7d!.totals.uniqueConsumers).toBe(0);
    expect(initial7d!.topConsumers).toEqual([]);

    const initialState = await t.query(internal.pythEntropy.getSyncContext, {});
    expect(initialState.syncState!.last7dCacheRefreshAt).toBe(BASE_NOW);

    // Ingest requests, then run continuation-style rebuild with refreshConsumers: false.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW + 60_000,
      nextSyncAt: BASE_NOW + 31 * 60_000,
      requests: [
        makeRequest({
          seq: "1",
          consumer: CONSUMER_A,
          requestTime: BASE_NOW - 5 * 60_000,
          reveal: { latencySeconds: 2 },
        }),
        makeRequest({
          seq: "2",
          consumer: CONSUMER_B,
          requestTime: BASE_NOW - 4 * 60_000,
          reveal: { latencySeconds: 3 },
        }),
      ],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW + 60_000,
      windows: ["7d"],
      refreshConsumers: false,
    });
    const afterStaleBypass = await t.query(api.pythEntropy.getSummary, {
      window: "7d",
    });
    expect(afterStaleBypass!.totals.requests).toBe(2);
    expect(afterStaleBypass!.totals.uniqueConsumers).toBe(2);
    expect(afterStaleBypass!.topConsumers).toHaveLength(2);

    const stateAfterBypass = await t.query(
      internal.pythEntropy.getSyncContext,
      {},
    );
    const timerAfterBypass = stateAfterBypass.syncState!.last7dCacheRefreshAt;
    expect(timerAfterBypass).toBe(BASE_NOW + 60_000);

    // Subsequent refreshConsumers: false rebuild against non-empty cache must NOT bump last7dCacheRefreshAt.
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW + 120_000,
      nextSyncAt: BASE_NOW + 32 * 60_000,
      requests: [
        makeRequest({
          seq: "3",
          consumer: CONSUMER_A,
          requestTime: BASE_NOW - 2 * 60_000,
          reveal: { latencySeconds: 2 },
        }),
      ],
      orphanReveals: [],
    });

    await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
      now: BASE_NOW + 120_000,
      windows: ["7d"],
      refreshConsumers: false,
    });
    const afterNonEmptySkip = await t.query(api.pythEntropy.getSummary, {
      window: "7d",
    });
    expect(afterNonEmptySkip!.totals.requests).toBe(3);
    expect(afterNonEmptySkip!.totals.uniqueConsumers).toBe(2);

    const stateAfterSkip = await t.query(
      internal.pythEntropy.getSyncContext,
      {},
    );
    expect(stateAfterSkip.syncState!.last7dCacheRefreshAt).toBe(
      timerAfterBypass,
    );
  });

  it("handles parseWeiMap/serializeWeiMap round-trip and partialChunkRecovery in shouldCheckSequenceGap", () => {
    const map = new Map<string, bigint>([
      ["0xAbCd", 12345678901234567890n],
      ["0x0000", 0n],
    ]);
    const serialized = serializeWeiMap(map);
    const parsed = parseWeiMap(serialized);
    expect(parsed.get("0xabcd")).toBe(12345678901234567890n);
    expect(parsed.has("0x0000")).toBe(false);
    expect(parseWeiMap("not-json").size).toBe(0);

    expect(
      shouldCheckSequenceGap({
        isCaughtUp: true,
        prevPendingReconcileWei: 0n,
        continuationDepth: 0,
        partialChunkRecovery: true,
      }),
    ).toBe(false);
  });

  it("recovers cleanly from partial chunk 0 commit + chunk 1 failure without double-counting or false sequence gaps", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const provA = PROVIDER_LOWER;
    const provFeeWei = 100_000_000_000_000n; // 0.0001 ETH
    const pythFeeWei = 10_000_000_000_000n; // 0.00001 ETH
    const wdWei = 50_000_000_000_000n;
    const newImpl = "0x9999999999999999999999999999999999999999";

    const baseChain = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    const primaryContract = baseChain!.contractAddresses[0].toLowerCase();

    const makeV2ReqLog = (seq: bigint, block: number) => ({
      address: primaryContract,
      topics: [
        ENTROPY_TOPICS.V2_REQUESTED,
        "0x" + wordAddr(provA),
        "0x" + wordAddr(CONSUMER_A),
        "0x" + wordUint(seq),
      ],
      data: "0x" + wordUint(1) + wordUint(100_000) + wordUint(96) + wordUint(0),
      blockNumber: "0x" + block.toString(16),
      transactionHash: "0x" + seq.toString(16).padStart(64, "0"),
      logIndex: "0x" + (seq % 100n).toString(16),
    });
    const makeWdLog = (block: number, amountWei: bigint) => ({
      address: primaryContract,
      topics: [
        ENTROPY_TOPICS.V2_WITHDRAWAL,
        "0x" + wordAddr(provA),
        "0x" + wordAddr(CONSUMER_B),
      ],
      data: "0x" + wordUint(amountWei) + wordUint(64) + wordUint(0),
      blockNumber: "0x" + block.toString(16),
      transactionHash: "0x" + "d".repeat(64),
      logIndex: "0xff",
    });
    const makeUpgradeLog = (block: number, impl: string) => ({
      address: primaryContract,
      topics: [ENTROPY_TOPICS.ERC1967_UPGRADED, "0x" + wordAddr(impl)],
      data: "0x",
      blockNumber: "0x" + block.toString(16),
      transactionHash: "0x" + "e".repeat(64),
      logIndex: "0xfe",
    });

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "50000000000000",
        onChainSequenceNumber: 0,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW,
        providersJson: JSON.stringify({
          [provA]: {
            lastAccruedFeesWei: "1000000000000000",
            lastSequenceNumber: "0",
            feeConfigWei: provFeeWei.toString(),
          },
        }),
      });
    });

    // Simulate tick 1 where chunk 0 (120 reqs in block 101 + withdrawal + upgrade) committed
    // and chunk 1 (80 reqs in block 102) failed -> next tick starts at block 102!
    const chunk0Logs = [
      ...Array.from({ length: 120 }, (_, i) => makeV2ReqLog(BigInt(i + 1), 101)),
      makeWdLog(101, wdWei),
      makeUpgradeLog(101, newImpl),
    ];
    const chunk1Logs = Array.from({ length: 80 }, (_, i) =>
      makeV2ReqLog(BigInt(i + 121), 102),
    );
    expect(chunk0Logs.length).toBeGreaterThan(0);

    // Pre-commit chunk 0 directly with intermediateOnChainState semantics:
    const chunk0Batch = Array.from({ length: 120 }, (_, i) =>
      makeRequest({
        seq: String(i + 1),
        requestBlock: 101,
        requestTime: BASE_NOW - 30_000,
        feeNative: 0.00011,
        feeUsd: 0.22,
        daoFeeNative: 0.00001,
        daoFeeUsd: 0.02,
        providerFeeUsd: 0.2,
      }),
    );
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + HOUR_MS,
      expectedPrevBlock: 100,
      maxFulfilledTape: 0,
      cursor: {
        lastSyncedBlock: 101,
        lastSyncedBlockHash: "",
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 30,
      },
      onChainState: {
        pendingReconcileFeeWei: (provFeeWei * 120n).toString(),
        pendingReconcileProviderWithdrawalsJson: JSON.stringify({
          [provA]: wdWei.toString(),
        }),
        pendingReconcileDaoWithdrawalsWei: "0",
        lastAccruedPythFeesWei: null,
        partialChunkRecovery: true,
        upgradeDetectedAt: BASE_NOW,
        latestImplementation: newImpl,
      },
      requests: chunk0Batch,
      orphanReveals: [],
    });

    const midChain = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    expect(midChain!.partialChunkRecovery).toBe(true);
    expect(midChain!.lastAccruedPythFeesWei).toBeUndefined();
    expect(midChain!.latestImplementation).toBe(newImpl);

    const getProvSel = encodeGetProviderInfoV2Call(provA).slice(0, 10);
    const getAccruedSel = encodeGetAccruedPythFeesCall().slice(0, 10);
    const getPythFeeSel = encodeGetPythFeeCall().slice(0, 10);
    const totalAccruedAfter200 =
      1_000_000_000_000_000n + provFeeWei * 200n - wdWei;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params: unknown[];
      };
      if (body.method === "eth_blockNumber") {
        // safeHead = 105 (Base finalityLagBlocks = 50 -> 155 = 0x9b)
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x9b" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (body.method === "eth_getBlockByNumber") {
        const tag = String(body.params[0]);
        const isAnchor = tag === "0x64";
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              number: tag,
              hash: "0x" + (isAnchor ? "a" : "b").repeat(64),
              parentHash: "0x" + "a".repeat(64),
              timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_getLogs") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: chunk1Logs }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_call") {
        const call = body.params[0] as { data: string };
        if (call.data.startsWith(getProvSel)) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: encodeProviderInfoV2({
                feeInWei: provFeeWei,
                accruedFeesInWei: totalAccruedAfter200,
                sequenceNumber: 200n,
                defaultGasLimit: 100_000,
              }),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.data.startsWith(getAccruedSel)) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x" + wordUint(50_000_000_000_000n + pythFeeWei * 200n),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.data.startsWith(getPythFeeSel)) {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" + wordUint(pythFeeWei) }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
      }
      throw new Error(`Unexpected RPC call: ${body.method}`);
    });

    try {
      const res = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(res.ok).toBe(true);
      expect(res.newRequests).toBe(80);

      const afterChain = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(afterChain!.partialChunkRecovery).toBe(false);
      expect(afterChain!.pendingReconcileFeeWei).toBe("0");
      expect(afterChain!.pendingReconcileProviderWithdrawalsJson).toBe("{}");
      expect(afterChain!.pendingReconcileDaoWithdrawalsWei).toBe("0");
      expect(afterChain!.sequenceGapDetected).toBe(false);
      expect(afterChain!.latestImplementation).toBe(newImpl);
      expect(afterChain!.lastAccruedPythFeesWei).toBe(
        (50_000_000_000_000n + pythFeeWei * 200n).toString(),
      );

      // Total provider fees = 200 * $0.20 = $40, DAO = 200 * $0.02 = $4 (zero double-count!).
      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h"],
      });
      const summary = await t.query(api.pythEntropy.getSummary, { window: "24h" });
      expect(summary!.totals.requests).toBe(200);
      expect(summary!.totals.providerFeesUsd).toBeCloseTo(40, 4);
      expect(summary!.totals.daoRevenueUsd).toBeCloseTo(4, 4);
      expect(summary!.totals.totalFeesUsd).toBeCloseTo(44, 4);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("persists provider and DAO withdrawals across failed readProviderInfo and clears stale lastAccruedPythFeesWei", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const provA = PROVIDER_LOWER;
    const provFeeWei = 100_000_000_000_000n;
    const pythFeeWei = 10_000_000_000_000n;
    const provWdWei = 500_000_000_000_000n;
    const daoWdWei = 20_000_000_000_000n;

    const baseChain = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    const primaryContract = baseChain!.contractAddresses[0].toLowerCase();

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "100000000000000",
        onChainSequenceNumber: 0,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW,
        providersJson: JSON.stringify({
          [provA]: {
            lastAccruedFeesWei: "1000000000000000",
            lastSequenceNumber: "0",
            feeConfigWei: provFeeWei.toString(),
          },
        }),
      });
    });

    const getProvSel = encodeGetProviderInfoV2Call(provA).slice(0, 10);
    const getAccruedSel = encodeGetAccruedPythFeesCall().slice(0, 10);
    const getPythFeeSel = encodeGetPythFeeCall().slice(0, 10);
    let tick = 1;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params: unknown[];
      };
      if (body.method === "eth_blockNumber") {
        const head = tick === 1 ? 155 : 160;
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" + head.toString(16) }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_getBlockByNumber") {
        const tag = String(body.params[0]);
        const hashChar =
          tag === "0x64" ? "a" : tag === "0x69" ? "b" : tick === 1 ? "b" : "c";
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              number: tag,
              hash: "0x" + hashChar.repeat(64),
              parentHash: "0x" + "a".repeat(64),
              timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_getLogs") {
        if (tick === 1) {
          // 1 request + 1 provider withdrawal + 1 DAO withdrawal
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: [
                {
                  address: primaryContract,
                  topics: [
                    ENTROPY_TOPICS.V2_REQUESTED,
                    "0x" + wordAddr(provA),
                    "0x" + wordAddr(CONSUMER_A),
                    "0x" + wordUint(1),
                  ],
                  data: "0x" + wordUint(1) + wordUint(100_000) + wordUint(96) + wordUint(0),
                  blockNumber: "0x66",
                  transactionHash: "0x" + "1".repeat(64),
                  logIndex: "0x0",
                },
                {
                  address: primaryContract,
                  topics: [
                    ENTROPY_TOPICS.V2_WITHDRAWAL,
                    "0x" + wordAddr(provA),
                    "0x" + wordAddr(CONSUMER_B),
                  ],
                  data: "0x" + wordUint(provWdWei) + wordUint(64) + wordUint(0),
                  blockNumber: "0x67",
                  transactionHash: "0x" + "2".repeat(64),
                  logIndex: "0x1",
                },
                {
                  address: primaryContract,
                  topics: [ENTROPY_TOPICS.FEE_WITHDRAWN],
                  data: "0x" + wordAddr(CONSUMER_B) + wordUint(daoWdWei),
                  blockNumber: "0x68",
                  transactionHash: "0x" + "3".repeat(64),
                  logIndex: "0x2",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        // Tick 2: quiet tick with only a DAO withdrawal
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: [
              {
                address: primaryContract,
                topics: [ENTROPY_TOPICS.FEE_WITHDRAWN],
                data: "0x" + wordAddr(CONSUMER_B) + wordUint(1n),
                blockNumber: "0x6b",
                transactionHash: "0x" + "4".repeat(64),
                logIndex: "0x0",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_call") {
        const call = body.params[0] as { data: string };
        if (tick === 1) {
          // Both getProviderInfoV2 and getAccruedPythFees fail on tick 1.
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              error: { code: -32000, message: "execution reverted" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.data.startsWith(getProvSel)) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: encodeProviderInfoV2({
                feeInWei: provFeeWei,
                accruedFeesInWei:
                  1_000_000_000_000_000n + provFeeWei - provWdWei,
                sequenceNumber: 1n,
                defaultGasLimit: 100_000,
              }),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.data.startsWith(getAccruedSel)) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result:
                "0x" + wordUint(100_000_000_000_000n + pythFeeWei - daoWdWei),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.data.startsWith(getPythFeeSel)) {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x" + wordUint(pythFeeWei),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected eth_call selector: ${call.data.slice(0, 10)}`);
      }
      throw new Error(`Unexpected RPC method: ${body.method}`);
    });

    try {
      // Tick 1: provider withdrawal persisted, stale lastAccruedPythFeesWei cleared!
      const r1 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r1.ok).toBe(true);
      const c1 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(c1!.pendingReconcileFeeWei).toBe(provFeeWei.toString());
      expect(JSON.parse(c1!.pendingReconcileProviderWithdrawalsJson!)).toEqual({
        [provA]: provWdWei.toString(),
      });
      expect(c1!.lastAccruedPythFeesWei).toBeUndefined();
      expect(c1!.pendingReconcileDaoWithdrawalsWei).toBe("0");

      // Tick 2: clean read reconciles withdrawal with ZERO understated/negative provider adjustment
      // and ZERO phantom quiet DAO double-count!
      tick = 2;
      const r2 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r2.ok).toBe(true);
      const c2 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(c2!.pendingReconcileFeeWei).toBe("0");
      expect(c2!.pendingReconcileProviderWithdrawalsJson).toBe("{}");
      expect(c2!.pendingReconcileDaoWithdrawalsWei).toBe("0");
      expect(c2!.lastAccruedPythFeesWei).toBe(
        (100_000_000_000_000n + pythFeeWei - daoWdWei).toString(),
      );

      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h"],
      });
      const summary = await t.query(api.pythEntropy.getSummary, { window: "24h" });
      expect(summary!.totals.providerFeesUsd).toBeCloseTo(0.2, 6);
      expect(summary!.totals.daoRevenueUsd).toBeCloseTo(0.02, 6);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("excludes secondary V3 proxy requests from primaryContract accrued-fee scaling", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const provA = PROVIDER_LOWER;
    const secondaryContract = "0x3333333333333333333333333333333333333333";
    const provFeeWei = 100_000_000_000_000n; // 0.0001 ETH ($0.20 at $2000)
    const pythFeeWei = 10_000_000_000_000n; // 0.00001 ETH ($0.02 at $2000)

    const baseChain = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    const primaryContract = baseChain!.contractAddresses[0].toLowerCase();

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        contractAddresses: [primaryContract, secondaryContract],
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "0",
        onChainSequenceNumber: 0,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW,
        providersJson: JSON.stringify({
          [provA]: {
            lastAccruedFeesWei: "0",
            lastSequenceNumber: "0",
            feeConfigWei: provFeeWei.toString(),
          },
        }),
      });
    });

    const getProvSel = encodeGetProviderInfoV2Call(provA).slice(0, 10);
    const getAccruedSel = encodeGetAccruedPythFeesCall().slice(0, 10);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params: unknown[];
      };
      if (body.method === "eth_blockNumber") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x9b" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (body.method === "eth_getBlockByNumber") {
        const tag = String(body.params[0]);
        const isAnchor = tag === "0x64";
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              number: tag,
              hash: "0x" + (isAnchor ? "a" : "b").repeat(64),
              parentHash: "0x" + "a".repeat(64),
              timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_getLogs") {
        // 1 request on primaryContract (seq 1) + 1 request on secondaryContract (seq 99)
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: [
              {
                address: primaryContract,
                topics: [
                  ENTROPY_TOPICS.V2_REQUESTED,
                  "0x" + wordAddr(provA),
                  "0x" + wordAddr(CONSUMER_A),
                  "0x" + wordUint(1),
                ],
                data: "0x" + wordUint(1) + wordUint(100_000) + wordUint(96) + wordUint(0),
                blockNumber: "0x66",
                transactionHash: "0x" + "1".repeat(64),
                logIndex: "0x0",
              },
              {
                address: secondaryContract,
                topics: [
                  ENTROPY_TOPICS.V2_REQUESTED,
                  "0x" + wordAddr(provA),
                  "0x" + wordAddr(CONSUMER_B),
                  "0x" + wordUint(99),
                ],
                data: "0x" + wordUint(1) + wordUint(100_000) + wordUint(96) + wordUint(0),
                blockNumber: "0x66",
                transactionHash: "0x" + "2".repeat(64),
                logIndex: "0x1",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_call") {
        const call = body.params[0] as { data: string };
        if (call.data.startsWith(getProvSel)) {
          // Primary contract accrued 2x provider fee for its 1 request (e.g. gas-scaled).
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: encodeProviderInfoV2({
                feeInWei: provFeeWei,
                accruedFeesInWei: provFeeWei * 2n,
                sequenceNumber: 1n,
                defaultGasLimit: 100_000,
              }),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (call.data.startsWith(getAccruedSel)) {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" + wordUint(pythFeeWei) }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
      }
      throw new Error(`Unexpected RPC method: ${body.method}`);
    });

    try {
      const res = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(res.ok).toBe(true);
      expect(res.newRequests).toBe(2);

      // Primary seq 1 reconciled to $0.40 provider + $0.02 DAO = $0.42
      // Secondary seq 99 kept at estimated $0.20 provider + $0.02 DAO = $0.22
      const recent = await t.query(api.pythEntropy.getRecentRequests, {
        chainId: BASE_CHAIN_ID,
        limit: 10,
      });
      const rPrimary = recent.find((r) => r.sequenceNumber === "1")!;
      const rSecondary = recent.find((r) => r.sequenceNumber === "99")!;
      expect(rPrimary.feeUsd).toBeCloseTo(0.42, 6);
      expect(rSecondary.feeUsd).toBeCloseTo(0.22, 6);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("defers continuation scheduling in syncEntropyChains until after lock release and reschedules busy syncSingleChain", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    // 1. Busy syncSingleChain reschedules itself with retryAttempt + 1 (does not drop).
    await t.mutation(internal.pythEntropy.acquireSyncLock, {
      runId: "holder",
      now: BASE_NOW,
      ttlMs: 480_000,
    });
    vi.useFakeTimers();
    try {
      const busy = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        continuationDepth: 1,
        force: true,
        retryAttempt: 0,
      });
      expect(busy).toEqual({
        ok: false,
        newRequests: 0,
        error: "Entropy sync lock busy",
      });
      const scheduled = await t.run(async (ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      expect(scheduled.length).toBeGreaterThanOrEqual(1);
    } finally {
      vi.useRealTimers();
    }
    await t.mutation(internal.pythEntropy.releaseSyncLock, { runId: "holder" });

    // 2. syncEntropyChains with 1 catching-up chain (reachedTarget=false) releases lock before scheduling continuation.
    const baseChain = await t.query(internal.pythEntropy.getChainByChainId, {
      chainId: BASE_CHAIN_ID,
    });
    await t.run(async (ctx) => {
      const chains = await ctx.db.query("pythEntropyChains").collect();
      for (const c of chains) {
        await ctx.db.patch(c._id, {
          active: c.chainId === BASE_CHAIN_ID,
          lastSyncedBlock: 100,
          lastSyncedBlockHash: "0x" + "a".repeat(64),
          lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
          maxChunksPerTick: 1,
          defaultChunkSize: 10,
          minChunkSize: 10,
        });
      }
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
    });
    expect(baseChain).toBeTruthy();

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes("hermes") || urlStr.includes("llama")) {
        return new Response(
          JSON.stringify({
            coins: {
              "coingecko:ethereum": { price: 2100, timestamp: Math.floor(BASE_NOW / 1000) },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const body = JSON.parse(String(init?.body)) as {
        method: string;
        params: unknown[];
      };
      if (body.method === "eth_blockNumber") {
        // safeHead = 1000 >> 100 so maxChunksPerTick=1 leaves reachedTarget=false
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x400" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (body.method === "eth_getBlockByNumber") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              number: body.params[0],
              hash: "0x" + "a".repeat(64),
              parentHash: "0x" + "9".repeat(64),
              timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (body.method === "eth_getLogs") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${urlStr} ${body.method}`);
    });

    vi.useFakeTimers();
    try {
      const res = await t.action(internal.pythEntropySync.syncEntropyChains, {
        force: true,
      });
      expect(res.chainsPolled).toBe(1);
      expect(res.chainsSucceeded).toBe(1);
      const afterCtx = await t.query(internal.pythEntropy.getSyncContext, {});
      expect(afterCtx.syncState!.syncRunId).toBeUndefined();
      const scheds = await t.run(async (ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      expect(scheds.some((s) => s.name.includes("syncSingleChain"))).toBe(true);
    } finally {
      vi.useRealTimers();
      fetchSpy.mockRestore();
    }
  });

  it("forces readProviderInfo on quiet partialChunkRecovery ticks and only clears after clean reconcile", async () => {
    // Unit check for planCaughtUpEthCalls({ needsReconcile: true })
    const recoveryPlan = planCaughtUpEthCalls({
      hasRequests: false,
      hasWithdrawals: false,
      hasPythFeeSet: false,
      hasProviderFeeConfig: false,
      hasLastPythFee: true,
      hasLastAccruedPyth: true,
      hasProviderFeeConfigCache: true,
      needsReconcile: true,
      lastFeeConfigSyncAt: BASE_NOW - 60_000,
      lastProviderCheckAt: BASE_NOW - 60_000,
      now: BASE_NOW,
    });
    expect(recoveryPlan.readProviderInfo).toBe(true);

    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const provA = PROVIDER_LOWER;
    const provFeeWei = 100_000_000_000_000n;
    const pythFeeWei = 10_000_000_000_000n;

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "100000000000000",
        onChainSequenceNumber: 10,
        pendingReconcileFeeWei: "0",
        partialChunkRecovery: true,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW, // fresh! would skip readProviderInfo without fix
        providersJson: JSON.stringify({
          [provA]: {
            lastAccruedFeesWei: "500000000000000",
            lastSequenceNumber: "10",
            feeConfigWei: provFeeWei.toString(),
          },
        }),
      });
    });

    const getProvSel = encodeGetProviderInfoV2Call(provA).slice(0, 10);
    let tick = 1;
    let providerCalls = 0;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params: unknown[];
        };
        if (body.method === "eth_blockNumber") {
          const head = tick === 1 ? 155 : 160;
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x" + head.toString(16),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getBlockByNumber") {
          const tag = String(body.params[0]);
          const hashChar =
            tag === "0x64" ? "a" : tag === "0x69" ? "b" : tick === 1 ? "b" : "c";
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                number: tag,
                hash: "0x" + hashChar.repeat(64),
                parentHash: "0x" + "a".repeat(64),
                timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getLogs") {
          // Completely quiet ticks (0 logs).
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_call") {
          const call = body.params[0] as { data: string };
          if (call.data.startsWith(getProvSel)) {
            providerCalls += 1;
            if (tick === 1) {
              return new Response(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  error: { code: -32000, message: "execution reverted" },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              );
            }
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: encodeProviderInfoV2({
                  feeInWei: provFeeWei,
                  accruedFeesInWei: 600_000_000_000_000n,
                  sequenceNumber: 12n,
                  defaultGasLimit: 100_000,
                }),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
        }
        throw new Error(`Unexpected RPC call: ${body.method}`);
      });

    try {
      // Tick 1: quiet recovery tick forces readProviderInfo, which fails -> partialChunkRecovery stays true.
      const r1 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r1.ok).toBe(true);
      expect(providerCalls).toBeGreaterThan(0);
      const c1 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(c1!.partialChunkRecovery).toBe(true);
      expect(JSON.parse(c1!.providersJson)[provA].lastSequenceNumber).toBe("10");

      // Tick 2: quiet recovery tick forces readProviderInfo again, succeeds -> reconciles & clears flag.
      tick = 2;
      const callsBeforeTick2 = providerCalls;
      const r2 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r2.ok).toBe(true);
      expect(providerCalls).toBeGreaterThan(callsBeforeTick2);
      const c2 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(c2!.partialChunkRecovery).toBe(false);
      expect(JSON.parse(c2!.providersJson)[provA].lastSequenceNumber).toBe("12");
      expect(JSON.parse(c2!.providersJson)[provA].lastAccruedFeesWei).toBe(
        "600000000000000",
      );
      expect(c2!.sequenceGapDetected).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("isolates V3 multi-proxy dedupKeys and prevents cross-proxy dedup or reveal pairing", async () => {
    const primaryContract = "0x6e7d74fa7d5c90fef9f0512987605a6d546181bb";
    const secondaryContract = "0x3333333333333333333333333333333333333333";

    // makeEntropyDedupKey preserves legacy key for primary, scopes secondary.
    expect(
      makeEntropyDedupKey(
        BASE_CHAIN_ID,
        PROVIDER_LOWER,
        "42",
        primaryContract.toUpperCase(),
        primaryContract,
      ),
    ).toBe(`${BASE_CHAIN_ID}:${PROVIDER_LOWER}:42`);
    expect(
      makeEntropyDedupKey(
        BASE_CHAIN_ID,
        PROVIDER_LOWER,
        "42",
        secondaryContract.toUpperCase(),
        primaryContract,
      ),
    ).toBe(`${BASE_CHAIN_ID}:${secondaryContract}:${PROVIDER_LOWER}:42`);

    const primaryReq: EntropyRequestedEvent = {
      kind: "requested",
      eventName: "Requested",
      protocolVersion: "v2",
      contractAddress: primaryContract,
      blockNumber: 102,
      transactionHash: "0x" + "1".repeat(64),
      logIndex: 0,
      removed: false,
      topic0: ENTROPY_TOPICS.V2_REQUESTED,
      provider: PROVIDER_LOWER,
      caller: CONSUMER_A,
      sequenceNumber: "42",
      userContribution: "0x" + "0".repeat(64),
      gasLimit: 100_000,
      useBlockhash: false,
      isRequestWithCallback: true,
      extraArgs: null,
    };
    const secondaryReq: EntropyRequestedEvent = {
      ...primaryReq,
      protocolVersion: "v3", // higher rank would have dropped primaryReq before fix!
      contractAddress: secondaryContract,
      transactionHash: "0x" + "2".repeat(64),
      logIndex: 9,
      caller: CONSUMER_B,
    };
    expect(
      dedupeEntropyRequestedEvents(
        BASE_CHAIN_ID,
        [primaryReq, secondaryReq],
        primaryContract,
      ),
    ).toHaveLength(2);

    const primaryRev: EntropyRevealedEvent = {
      kind: "revealed",
      eventName: "Revealed",
      protocolVersion: "v2",
      contractAddress: primaryContract,
      blockNumber: 103,
      transactionHash: "0x" + "3".repeat(64),
      logIndex: 0,
      removed: false,
      topic0: ENTROPY_TOPICS.V2_REVEALED,
      provider: PROVIDER_LOWER,
      caller: CONSUMER_A,
      sequenceNumber: "42",
      randomNumber: "0x" + "1".repeat(64),
      userContribution: "0x" + "0".repeat(64),
      providerContribution: "0x" + "2".repeat(64),
      callbackFailed: true,
      callbackReturnValue: null,
      callbackGasUsed: 55_000,
      extraArgs: null,
    };
    const secondaryRev: EntropyRevealedEvent = {
      ...primaryRev,
      protocolVersion: "v3",
      contractAddress: secondaryContract,
      transactionHash: "0x" + "4".repeat(64),
      logIndex: 5,
      caller: CONSUMER_B,
      callbackFailed: false,
      callbackGasUsed: 88_000,
    };
    expect(
      dedupeEntropyRevealedEvents(
        BASE_CHAIN_ID,
        [primaryRev, secondaryRev],
        primaryContract,
      ),
    ).toHaveLength(2);

    // End-to-end syncOneChain: both proxies emit (provA, seq=1); only primary has a reveal.
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });
    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };
    const provA = PROVIDER_LOWER;
    const provFeeWei = 100_000_000_000_000n;
    const pythFeeWei = 10_000_000_000_000n;

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        contractAddresses: [primaryContract, secondaryContract],
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "0",
        onChainSequenceNumber: 0,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW,
        providersJson: JSON.stringify({
          [provA]: {
            lastAccruedFeesWei: "0",
            lastSequenceNumber: "0",
            feeConfigWei: provFeeWei.toString(),
          },
        }),
      });
    });

    const getProvSel = encodeGetProviderInfoV2Call(provA).slice(0, 10);
    const getAccruedSel = encodeGetAccruedPythFeesCall().slice(0, 10);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params: unknown[];
        };
        if (body.method === "eth_blockNumber") {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x9b" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getBlockByNumber") {
          const tag = String(body.params[0]);
          const isAnchor = tag === "0x64";
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                number: tag,
                hash: "0x" + (isAnchor ? "a" : "b").repeat(64),
                parentHash: "0x" + "a".repeat(64),
                timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getLogs") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: [
                {
                  address: primaryContract,
                  topics: [
                    ENTROPY_TOPICS.V2_REQUESTED,
                    "0x" + wordAddr(provA),
                    "0x" + wordAddr(CONSUMER_A),
                    "0x" + wordUint(1),
                  ],
                  data:
                    "0x" +
                    wordUint(1) +
                    wordUint(100_000) +
                    wordUint(96) +
                    wordUint(0),
                  blockNumber: "0x66",
                  transactionHash: "0x" + "1".repeat(64),
                  logIndex: "0x0",
                },
                {
                  address: secondaryContract,
                  topics: [
                    ENTROPY_TOPICS.V2_REQUESTED,
                    "0x" + wordAddr(provA),
                    "0x" + wordAddr(CONSUMER_B),
                    "0x" + wordUint(1),
                  ],
                  data:
                    "0x" +
                    wordUint(1) +
                    wordUint(100_000) +
                    wordUint(96) +
                    wordUint(0),
                  blockNumber: "0x66",
                  transactionHash: "0x" + "2".repeat(64),
                  logIndex: "0x1",
                },
                {
                  // Reveal ONLY on secondaryContract for seq=1 -> must NOT pair with primary!
                  address: secondaryContract,
                  topics: [
                    ENTROPY_TOPICS.V2_REVEALED,
                    "0x" + wordAddr(provA),
                    "0x" + wordAddr(CONSUMER_B),
                    "0x" + wordUint(1),
                  ],
                  data:
                    "0x" +
                    wordUint(9) +
                    wordUint(1) +
                    wordUint(2) +
                    wordUint(0) +
                    wordUint(224) +
                    wordUint(77_777) +
                    wordUint(256) +
                    wordUint(0) +
                    wordUint(0),
                  blockNumber: "0x66",
                  transactionHash: "0x" + "3".repeat(64),
                  logIndex: "0x2",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_call") {
          const call = body.params[0] as { data: string };
          if (call.data.startsWith(getProvSel)) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: encodeProviderInfoV2({
                  feeInWei: provFeeWei,
                  accruedFeesInWei: provFeeWei,
                  sequenceNumber: 1n,
                  defaultGasLimit: 100_000,
                }),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (call.data.startsWith(getAccruedSel)) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: "0x" + wordUint(pythFeeWei),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
        }
        throw new Error(`Unexpected RPC call: ${body.method}`);
      });

    try {
      const res = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(res.ok).toBe(true);
      expect(res.newRequests).toBe(2);

      const recent = await t.query(api.pythEntropy.getRecentRequests, {
        chainId: BASE_CHAIN_ID,
        limit: 10,
      });
      expect(recent).toHaveLength(2);
      const rPrimary = recent.find(
        (r) => r.dedupKey === `${BASE_CHAIN_ID}:${provA}:1`,
      )!;
      const rSecondary = recent.find(
        (r) =>
          r.dedupKey === `${BASE_CHAIN_ID}:${secondaryContract}:${provA}:1`,
      )!;
      expect(rPrimary).toBeTruthy();
      expect(rSecondary).toBeTruthy();
      expect(rPrimary.status).toBe("pending");
      expect(rPrimary.revealTxHash).toBeNull();
      expect(rSecondary.status).toBe("fulfilled");
      expect(rSecondary.revealTxHash).toBe("0x" + "3".repeat(64));
      expect(rSecondary.callbackGasUsed).toBe(77_777);

      const afterChain = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(afterChain!.sequenceGapDetected).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("redacts secrets in applyChainSyncBatch onChainState.lastError", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });
    const prevKey = process.env.DRPC_API_KEY;
    process.env.DRPC_API_KEY = "raw+secret/key=9876";
    try {
      await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW,
        nextSyncAt: BASE_NOW + HOUR_MS,
        onChainState: {
          lastError: `RPC failed https://lb.drpc.org/ogrpc?dkey=leak123&x=1 encoded=${encodeURIComponent("raw+secret/key=9876")} ${"z".repeat(600)}`,
        },
        requests: [],
        orphanReveals: [],
      });
      const chain = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(chain!.lastError).toBeDefined();
      expect(chain!.lastError).not.toContain("leak123");
      expect(chain!.lastError).not.toContain("raw+secret");
      expect(chain!.lastError).not.toContain(
        encodeURIComponent("raw+secret/key=9876"),
      );
      expect(chain!.lastError!.length).toBeLessThanOrEqual(500);
    } finally {
      if (prevKey === undefined) delete process.env.DRPC_API_KEY;
      else process.env.DRPC_API_KEY = prevKey;
    }
  });

  it("isolates unanchored provider baselines after reorg and during catch-up reconciliation", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const provA = PROVIDER_LOWER;
    const provB = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const primaryContract = "0x6e7d74fa7d5c90fef9f0512987605a6d546181bb";
    const provAFeeWei = 100_000_000_000_000n; // 0.0001 ETH ($0.20 at $2000)
    const provBFeeWei = 500_000_000_000_000n; // 0.0005 ETH ($1.00 at $2000)
    const pythFeeWei = 10_000_000_000_000n;

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        contractAddresses: [primaryContract],
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "0",
        onChainSequenceNumber: 0,
        pendingReconcileFeeWei: "0",
        partialChunkRecovery: false,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW,
        // Post-reorg empty baseline.
        providersJson: "{}",
      });
    });

    const getProvASel = encodeGetProviderInfoV2Call(provA).slice(2).toLowerCase();
    const getProvBSel = encodeGetProviderInfoV2Call(provB).slice(2).toLowerCase();
    const getAccruedSel = encodeGetAccruedPythFeesCall().slice(0, 10);
    const getPythFeeSel = encodeGetPythFeeCall().slice(0, 10);

    let phase:
      | "reorg-anchor"
      | "quiet-after-anchor"
      | "catchup-with-provB"
      | "failed-read-with-provB" = "reorg-anchor";
    let provAInfoCalls = 0;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params: unknown[];
        };
        if (body.method === "eth_blockNumber") {
          const head =
            phase === "reorg-anchor"
              ? 155
              : phase === "quiet-after-anchor"
                ? 156
                : phase === "catchup-with-provB"
                  ? 157
                  : 158;
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x" + head.toString(16),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getBlockByNumber") {
          const tag = String(body.params[0]);
          const hashChar =
            tag === "0x64"
              ? "a"
              : tag === "0x69"
                ? "b"
                : tag === "0x6a"
                  ? "c"
                  : tag === "0x6b"
                    ? "d"
                    : "e";
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                number: tag,
                hash: "0x" + hashChar.repeat(64),
                parentHash: "0x" + "a".repeat(64),
                timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getLogs") {
          if (phase === "reorg-anchor") {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: [
                  {
                    address: primaryContract,
                    topics: [
                      ENTROPY_TOPICS.V2_REQUESTED,
                      "0x" + wordAddr(provA),
                      "0x" + wordAddr(CONSUMER_A),
                      "0x" + wordUint(1),
                    ],
                    data:
                      "0x" +
                      wordUint(1) +
                      wordUint(100_000) +
                      wordUint(96) +
                      wordUint(0),
                    blockNumber: "0x66",
                    transactionHash: "0x" + "1".repeat(64),
                    logIndex: "0x0",
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (phase === "quiet-after-anchor") {
            return new Response(
              JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          // catchup-with-provB / failed-read-with-provB: 1 req for provA + 1 req for unanchored provB
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: [
                {
                  address: primaryContract,
                  topics: [
                    ENTROPY_TOPICS.V2_REQUESTED,
                    "0x" + wordAddr(provA),
                    "0x" + wordAddr(CONSUMER_A),
                    "0x" + wordUint(phase === "catchup-with-provB" ? 11 : 12),
                  ],
                  data:
                    "0x" +
                    wordUint(1) +
                    wordUint(100_000) +
                    wordUint(96) +
                    wordUint(0),
                  blockNumber: phase === "catchup-with-provB" ? "0x6b" : "0x6c",
                  transactionHash:
                    "0x" +
                    (phase === "catchup-with-provB" ? "2" : "4").repeat(64),
                  logIndex: "0x0",
                },
                {
                  address: primaryContract,
                  topics: [
                    ENTROPY_TOPICS.V2_REQUESTED,
                    "0x" + wordAddr(provB),
                    "0x" + wordAddr(CONSUMER_B),
                    "0x" + wordUint(phase === "catchup-with-provB" ? 1 : 2),
                  ],
                  data:
                    "0x" +
                    wordUint(1) +
                    wordUint(100_000) +
                    wordUint(96) +
                    wordUint(0),
                  blockNumber: phase === "catchup-with-provB" ? "0x6b" : "0x6c",
                  transactionHash:
                    "0x" +
                    (phase === "catchup-with-provB" ? "3" : "5").repeat(64),
                  logIndex: "0x1",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_call") {
          const call = body.params[0] as { data: string };
          const dataLower = call.data.toLowerCase();
          if (dataLower.slice(2) === getProvASel) {
            provAInfoCalls += 1;
            if (phase === "failed-read-with-provB") {
              return new Response(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  error: { code: -32000, message: "execution reverted" },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              );
            }
            if (phase === "reorg-anchor" || phase === "quiet-after-anchor") {
              return new Response(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  result: encodeProviderInfoV2({
                    feeInWei: provAFeeWei,
                    accruedFeesInWei: provAFeeWei,
                    sequenceNumber: 1n,
                    defaultGasLimit: 100_000,
                  }),
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              );
            }
            // catchup-with-provB: prevAccrued=5*provAFeeWei, prevPending=1*provAFeeWei,
            // current req=1*provAFeeWei -> accrued=7*provAFeeWei (exact delta = 2*provAFeeWei, 0 adjustment)
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: encodeProviderInfoV2({
                  feeInWei: provAFeeWei,
                  accruedFeesInWei: 7n * provAFeeWei,
                  sequenceNumber: 11n,
                  defaultGasLimit: 100_000,
                }),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (dataLower.slice(2) === getProvBSel) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: encodeProviderInfoV2({
                  feeInWei: provBFeeWei,
                  accruedFeesInWei: provBFeeWei,
                  sequenceNumber: 1n,
                  defaultGasLimit: 100_000,
                }),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (call.data.startsWith(getAccruedSel)) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: "0x" + wordUint(pythFeeWei),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (call.data.startsWith(getPythFeeSel)) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: "0x" + wordUint(pythFeeWei),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          // getFeeV2 calls
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result:
                "0x" +
                wordUint(
                  (dataLower.includes(provB.slice(2))
                    ? provBFeeWei
                    : provAFeeWei) + pythFeeWei,
                ),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected RPC call: ${body.method}`);
      });

    try {
      // Scenario A: post-reorg empty providersJson anchors provA with pendingReconcileFeeWei === "0".
      const r1 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r1.ok).toBe(true);
      const c1 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(c1!.pendingReconcileFeeWei).toBe("0");
      expect(c1!.partialChunkRecovery).toBe(false);
      expect(JSON.parse(c1!.providersJson)[provA]).toEqual({
        lastAccruedFeesWei: provAFeeWei.toString(),
        lastSequenceNumber: "1",
        feeConfigWei: provAFeeWei.toString(),
      });

      // Quiet follow-up tick with forced provider check emits zero negative delta.
      await t.run(async (ctx) => {
        const chain = await ctx.db
          .query("pythEntropyChains")
          .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
          .unique();
        await ctx.db.patch(chain!._id, { lastProviderCheckAt: 0 });
      });
      phase = "quiet-after-anchor";
      const callsBeforeQuiet = provAInfoCalls;
      const r2 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r2.ok).toBe(true);
      expect(provAInfoCalls).toBeGreaterThan(callsBeforeQuiet);
      const c2 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(c2!.pendingReconcileFeeWei).toBe("0");
      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h"],
      });
      const quietSummary = await t.query(api.pythEntropy.getSummary, {
        window: "24h",
      });
      // provA's initial anchored fee was already in lastAccruedFeesWei -> no phantom negative delta.
      expect(quietSummary!.totals.providerFeesUsd).toBe(0);

      // Scenario B: unanchored provB alongside anchored provA during catch-up (prevPendingReconcileWei > 0n).
      await t.run(async (ctx) => {
        const chain = await ctx.db
          .query("pythEntropyChains")
          .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
          .unique();
        await ctx.db.patch(chain!._id, {
          lastSyncedBlock: 106,
          lastSyncedBlockHash: "0x" + "c".repeat(64),
          pendingReconcileFeeWei: provAFeeWei.toString(),
          partialChunkRecovery: true,
          providersJson: JSON.stringify({
            [provA]: {
              lastAccruedFeesWei: (5n * provAFeeWei).toString(),
              lastSequenceNumber: "10",
              feeConfigWei: provAFeeWei.toString(),
            },
          }),
        });
      });
      phase = "catchup-with-provB";
      const r3 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r3.ok).toBe(true);
      const c3 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(c3!.pendingReconcileFeeWei).toBe("0");
      expect(c3!.partialChunkRecovery).toBe(false);
      const providers3 = JSON.parse(c3!.providersJson);
      expect(providers3[provA].lastAccruedFeesWei).toBe(
        (7n * provAFeeWei).toString(),
      );
      expect(providers3[provB].lastAccruedFeesWei).toBe(provBFeeWei.toString());
      expect(providers3[provB].lastSequenceNumber).toBe("1");
      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h"],
      });
      const catchupSummary = await t.query(api.pythEntropy.getSummary, {
        window: "24h",
      });
      // provA's request fee ($0.20) is intact (zero phantom negative adjustment from provB).
      expect(catchupSummary!.totals.providerFeesUsd).toBeCloseTo(0.2, 6);

      // Scenario C: failed tick reading provA deletes newly anchored provB so no partial baseline leaks.
      await t.run(async (ctx) => {
        const chain = await ctx.db
          .query("pythEntropyChains")
          .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
          .unique();
        await ctx.db.patch(chain!._id, {
          providersJson: JSON.stringify({
            [provA]: {
              lastAccruedFeesWei: (7n * provAFeeWei).toString(),
              lastSequenceNumber: "11",
              feeConfigWei: provAFeeWei.toString(),
            },
          }),
          pendingReconcileFeeWei: "0",
        });
      });
      phase = "failed-read-with-provB";
      const r4 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r4.ok).toBe(true);
      const c4 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(JSON.parse(c4!.providersJson)[provB]).toBeUndefined();
      expect(c4!.pendingReconcileFeeWei).toBe(provAFeeWei.toString());
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("emits all orphanReveals in leading orphan-only chunks when reqChunks.length > 1", () => {
    const multiBlockReqs = [
      ...Array.from({ length: 150 }, (_, i) =>
        makeRequest({
          seq: String(i + 1),
          requestBlock: 101,
          requestTime: BASE_NOW - 20_000 + i,
        }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        makeRequest({
          seq: String(151 + i),
          requestBlock: 102,
          requestTime: BASE_NOW - 10_000 + i,
        }),
      ),
    ];
    const orphan = { dedupKey: "orphan:101" };

    const multiPlanned = planSyncMutationChunks(multiBlockReqs, [orphan]);
    expect(multiPlanned).toHaveLength(3);
    expect(multiPlanned[0]).toMatchObject({
      requests: [],
      orphanReveals: [orphan],
      isFinal: false,
    });
    expect(multiPlanned[0].chunkMaxBlock).toBeUndefined();
    expect(multiPlanned[1].isFinal).toBe(false);
    expect(multiPlanned[1].requests).toHaveLength(150);
    expect(multiPlanned[1].orphanReveals).toEqual([]);
    expect(multiPlanned[1].chunkMaxBlock).toBe(101);
    expect(multiPlanned[2].isFinal).toBe(true);
    expect(multiPlanned[2].requests).toHaveLength(10);
    expect(multiPlanned[2].orphanReveals).toEqual([]);

    // Single chunk (<=150 requests) still packs the orphan reveal into the final chunk.
    const singleChunkReqs = Array.from({ length: 10 }, (_, i) =>
      makeRequest({
        seq: String(i + 1),
        requestBlock: 101,
        requestTime: BASE_NOW - 10_000 + i,
      }),
    );
    const singlePlanned = planSyncMutationChunks(singleChunkReqs, [orphan]);
    expect(singlePlanned).toHaveLength(1);
    expect(singlePlanned[0].isFinal).toBe(true);
    expect(singlePlanned[0].requests).toHaveLength(10);
    expect(singlePlanned[0].orphanReveals).toEqual([orphan]);
  });

  it("trims whitespace around DRPC_API_KEY in redactRpcSecrets", async () => {
    const { redactRpcSecrets } = await import("../lib/entropy/rpc");
    const prevKey = process.env.DRPC_API_KEY;
    process.env.DRPC_API_KEY = "  spaced-secret-key-123  ";
    try {
      expect(redactRpcSecrets("oops spaced-secret-key-123 leaked")).toBe(
        "oops [REDACTED] leaked",
      );
    } finally {
      if (prevKey === undefined) delete process.env.DRPC_API_KEY;
      else process.env.DRPC_API_KEY = prevKey;
    }
  });

  it("clears pending provider withdrawals for newly anchored providers on initial/post-reorg anchor", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const primaryContract = "0x6e7d74fa7d5c90fef9f0512987605a6d546181bb";
    const provA = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const provAFeeWei = 100_000_000_000_000n;
    const pythFeeWei = 10_000_000_000_000n;
    const withdrawnWei = 1_000_000_000_000_000_000n; // 1 ETH already withdrawn before anchor
    const postWithdrawAccrued = 250_000_000_000_000n;

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        contractAddresses: [primaryContract],
        defaultProvider: provA,
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: "0",
        onChainSequenceNumber: 0,
        pendingReconcileFeeWei: "0",
        pendingReconcileProviderWithdrawalsJson: JSON.stringify({
          [provA]: withdrawnWei.toString(),
        }),
        partialChunkRecovery: false,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW - 10 * HOUR_MS,
        providersJson: "{}",
      });
    });

    const getProvASel = encodeGetProviderInfoV2Call(provA).slice(2).toLowerCase();
    const getAccruedSel = encodeGetAccruedPythFeesCall().slice(0, 10);
    const getPythFeeSel = encodeGetPythFeeCall().slice(0, 10);
    let head = 155;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params: unknown[];
        };
        if (body.method === "eth_blockNumber") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x" + head.toString(16),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getBlockByNumber") {
          const tag = String(body.params[0]);
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                number: tag,
                hash: "0x" + (tag === "0x64" ? "a" : tag === "0x69" ? "b" : "c").repeat(64),
                parentHash: "0x" + "a".repeat(64),
                timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getLogs") {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_call") {
          const call = body.params[0] as { data: string };
          const dataLower = call.data.toLowerCase();
          if (dataLower.slice(2) === getProvASel) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: encodeProviderInfoV2({
                  feeInWei: provAFeeWei,
                  accruedFeesInWei: postWithdrawAccrued,
                  sequenceNumber: 10n,
                  defaultGasLimit: 100_000,
                }),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (call.data.startsWith(getAccruedSel)) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: "0x" + wordUint(0),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (call.data.startsWith(getPythFeeSel)) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: "0x" + wordUint(pythFeeWei),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x" + wordUint(provAFeeWei + pythFeeWei),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected RPC method: ${body.method}`);
      });

    try {
      // Tick 1: anchors provA at postWithdrawAccrued and clears provA's pending withdrawal.
      const r1 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r1.ok).toBe(true);
      const c1 = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(JSON.parse(c1!.providersJson)[provA].lastAccruedFeesWei).toBe(
        postWithdrawAccrued.toString(),
      );
      expect(JSON.parse(c1!.pendingReconcileProviderWithdrawalsJson ?? "{}")).toEqual({});

      // Tick 2: quiet caught-up tick with unchanged accruedFeesInWei emits $0 phantom provider fees.
      head = 156;
      await t.run(async (ctx) => {
        const chain = await ctx.db
          .query("pythEntropyChains")
          .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
          .unique();
        await ctx.db.patch(chain!._id, {
          lastProviderCheckAt: BASE_NOW - 10 * HOUR_MS,
        });
      });
      const r2 = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(r2.ok).toBe(true);
      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h"],
      });
      const summary = await t.query(api.pythEntropy.getSummary, {
        window: "24h",
      });
      expect(summary!.totals.providerFeesUsd).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("forces readProviderInfo and readAccruedPyth on quiet ticks with pending withdrawals and handles malformed 0x uint128 responses", async () => {
    const quietPlan = planCaughtUpEthCalls({
      hasRequests: false,
      hasWithdrawals: false,
      hasPythFeeSet: false,
      hasProviderFeeConfig: false,
      hasLastPythFee: true,
      hasLastAccruedPyth: true,
      hasProviderFeeConfigCache: true,
      needsReconcile: true,
      needsDaoReconcile: true,
      lastFeeConfigSyncAt: BASE_NOW,
      lastProviderCheckAt: BASE_NOW,
      now: BASE_NOW,
    });
    expect(quietPlan.readProviderInfo).toBe(true);
    expect(quietPlan.readAccruedPyth).toBe(true);

    // parseProvidersJson normalizes mixed-case keys to lowercase.
    expect(
      Object.keys(
        parseProvidersJson(
          JSON.stringify({
            "0xAbCdEf": {
              lastAccruedFeesWei: "1",
              lastSequenceNumber: "2",
            },
          }),
        ),
      ),
    ).toEqual(["0xabcdef"]);

    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const wordUint = (v: bigint | number): string =>
      BigInt(v).toString(16).padStart(64, "0");
    const wordAddr = (addr: string): string =>
      addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const encodeProviderInfoV2 = (opts: {
      feeInWei: bigint;
      accruedFeesInWei: bigint;
      sequenceNumber: bigint;
      defaultGasLimit: number;
    }): string => {
      const meta = wordUint(0);
      const uri = wordUint(0);
      const metaOffset = 13 * 32;
      const uriOffset = metaOffset + 32;
      const structBody =
        wordUint(opts.feeInWei) +
        wordUint(opts.accruedFeesInWei) +
        wordUint(1) +
        wordUint(1) +
        wordUint(metaOffset) +
        wordUint(uriOffset) +
        wordUint(10_000) +
        wordUint(opts.sequenceNumber) +
        wordUint(2) +
        wordUint(opts.sequenceNumber) +
        wordAddr(CONSUMER_A) +
        wordUint(1024) +
        wordUint(opts.defaultGasLimit) +
        meta +
        uri;
      return "0x" + wordUint(32) + structBody;
    };

    const primaryContract = "0x6e7d74fa7d5c90fef9f0512987605a6d546181bb";
    const provA = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const provFeeWei = 100_000_000_000_000n;
    const pythFeeWei = 10_000_000_000_000n;
    const daoWdWei = 500_000_000_000_000n;
    const provWdWei = 400_000_000_000_000n;

    await t.run(async (ctx) => {
      const state = await ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique();
      const prices = Object.fromEntries(
        ["ETH", "APE", "BERA", "HYPE", "MON", "S"].map((s) => [
          s,
          { usd: 2000, source: "hermes", updatedAt: BASE_NOW },
        ]),
      );
      await ctx.db.patch(state!._id, {
        nativePricesUsdJson: JSON.stringify(prices),
      });
      const chain = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
        .unique();
      await ctx.db.patch(chain!._id, {
        contractAddresses: [primaryContract],
        defaultProvider: provA,
        lastSyncedBlock: 100,
        lastSyncedBlockHash: "0x" + "a".repeat(64),
        lastSyncedBlockTimestamp: Math.floor(BASE_NOW / 1000) - 60,
        trackedSince: BASE_NOW - HOUR_MS,
        lastPythFeeWei: pythFeeWei.toString(),
        lastAccruedPythFeesWei: daoWdWei.toString(),
        onChainSequenceNumber: 5,
        pendingReconcileFeeWei: "0",
        pendingReconcileDaoWithdrawalsWei: daoWdWei.toString(),
        pendingReconcileProviderWithdrawalsJson: JSON.stringify({
          [provA]: provWdWei.toString(),
        }),
        partialChunkRecovery: false,
        lastFeeConfigSyncAt: BASE_NOW,
        lastProviderCheckAt: BASE_NOW, // fresh!
        providersJson: JSON.stringify({
          [provA]: {
            lastAccruedFeesWei: provWdWei.toString(),
            lastSequenceNumber: "5",
            feeConfigWei: provFeeWei.toString(),
          },
        }),
      });
    });

    const getProvASel = encodeGetProviderInfoV2Call(provA).slice(2).toLowerCase();
    const getAccruedSel = encodeGetAccruedPythFeesCall().slice(0, 10);
    const getPythFeeSel = encodeGetPythFeeCall().slice(0, 10);
    let returnMalformedAccrued = false;
    let head = 155;
    let accruedCalls = 0;
    let providerCalls = 0;

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          method: string;
          params: unknown[];
        };
        if (body.method === "eth_blockNumber") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: "0x" + head.toString(16),
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getBlockByNumber") {
          const tag = String(body.params[0]);
          const hashChar = tag === "0x64" ? "a" : tag === "0x69" ? "b" : "c";
          const parentChar = tag === "0x6a" ? "b" : "a";
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                number: tag,
                hash: "0x" + hashChar.repeat(64),
                parentHash: "0x" + parentChar.repeat(64),
                timestamp: "0x" + Math.floor(BASE_NOW / 1000).toString(16),
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_getLogs") {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (body.method === "eth_call") {
          const call = body.params[0] as { data: string };
          const dataLower = call.data.toLowerCase();
          if (dataLower.slice(2) === getProvASel) {
            providerCalls += 1;
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: encodeProviderInfoV2({
                  feeInWei: provFeeWei,
                  accruedFeesInWei: 0n,
                  sequenceNumber: 5n,
                  defaultGasLimit: 100_000,
                }),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (call.data.startsWith(getAccruedSel)) {
            accruedCalls += 1;
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: returnMalformedAccrued ? "0x" : "0x" + wordUint(0),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (call.data.startsWith(getPythFeeSel)) {
            return new Response(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: "0x" + wordUint(pythFeeWei),
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
        }
        throw new Error(`Unexpected RPC method: ${body.method}`);
      });

    try {
      // First verify malformed "0x" accrued response doesn't abort the tick and retains pending DAO withdrawal.
      returnMalformedAccrued = true;
      const rBad = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(rBad.ok).toBe(true);
      expect(accruedCalls).toBe(1);
      expect(providerCalls).toBe(1);
      const cBad = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(cBad!.pendingReconcileDaoWithdrawalsWei).toBe(daoWdWei.toString());
      expect(JSON.parse(cBad!.pendingReconcileProviderWithdrawalsJson ?? "{}")).toEqual({});

      // Clean quiet tick forces getAccruedPythFees again, updates baseline to 0, and clears pending DAO withdrawal.
      returnMalformedAccrued = false;
      head = 156;
      const rClean = await t.action(internal.pythEntropySync.syncSingleChain, {
        chainId: BASE_CHAIN_ID,
        force: true,
      });
      expect(rClean.ok).toBe(true);
      expect(accruedCalls).toBe(2);
      const cClean = await t.query(internal.pythEntropy.getChainByChainId, {
        chainId: BASE_CHAIN_ID,
      });
      expect(cClean!.lastAccruedPythFeesWei).toBe("0");
      expect(cClean!.pendingReconcileDaoWithdrawalsWei).toBe("0");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
