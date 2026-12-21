import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  DEFAULT_ENTROPY_CHAINS,
  DEFAULT_ENTROPY_PROVIDER,
  DEFAULT_MAX_CHUNKS_PER_TICK,
} from "../lib/entropy";
import {
  entropyChainStatusValidator,
  entropyTierValidator,
  getOrInitEntropySyncState,
  type EntropyChainStatusKind,
} from "./pythEntropy";

const PURGE_BATCH_SIZE = 200;

export const seedDefaultChains = internalMutation({
  args: {
    now: v.optional(v.number()),
  },
  returns: v.object({
    inserted: v.number(),
    updated: v.number(),
    total: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    let inserted = 0;
    let updated = 0;

    for (const chain of DEFAULT_ENTROPY_CHAINS) {
      const existing = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", chain.chainId))
        .unique();

      if (existing) {
        await ctx.db.patch(existing._id, {
          slug: chain.slug,
          name: chain.name,
          nativeSymbol: chain.nativeSymbol,
          nativeDecimals: chain.nativeDecimals,
          hermesPriceId: chain.hermesPriceId,
          llamaCoinId: chain.llamaCoinId,
          tier: chain.tier,
          deprecated: Boolean(chain.deprecated),
          contractAddresses: chain.contractAddresses,
          defaultProvider: chain.defaultProvider,
          drpcSlug: chain.drpcSlug,
          publicRpcUrls: chain.publicRpcUrls,
          explorerBaseUrl: chain.explorerBaseUrl,
          entropyExplorerChainName: chain.entropyExplorerChainName,
          finalityLagBlocks: chain.finalityLagBlocks,
          defaultChunkSize: chain.defaultChunkSize,
          minChunkSize: chain.minChunkSize,
          maxChunksPerTick: chain.maxChunksPerTick,
          revealDelayBlocks: chain.revealDelayBlocks,
        });
        updated += 1;
      } else {
        const deprecated = Boolean(chain.deprecated);
        const active = !deprecated;
        await ctx.db.insert("pythEntropyChains", {
          chainId: chain.chainId,
          slug: chain.slug,
          name: chain.name,
          nativeSymbol: chain.nativeSymbol,
          nativeDecimals: chain.nativeDecimals,
          hermesPriceId: chain.hermesPriceId,
          llamaCoinId: chain.llamaCoinId,
          tier: chain.tier,
          active,
          status: deprecated ? "deprecated_upstream" : "active",
          deprecated,
          contractAddresses: chain.contractAddresses,
          defaultProvider: chain.defaultProvider,
          drpcSlug: chain.drpcSlug,
          publicRpcUrls: chain.publicRpcUrls,
          explorerBaseUrl: chain.explorerBaseUrl,
          entropyExplorerChainName: chain.entropyExplorerChainName,
          finalityLagBlocks: chain.finalityLagBlocks,
          defaultChunkSize: chain.defaultChunkSize,
          minChunkSize: chain.minChunkSize,
          maxChunksPerTick: chain.maxChunksPerTick,
          revealDelayBlocks: chain.revealDelayBlocks,
          providersJson: "{}",
          onChainSequenceNumber: 0,
          nextSyncAt: active ? now : undefined,
        });
        inserted += 1;
      }
    }

    await getOrInitEntropySyncState(ctx);
    return {
      inserted,
      updated,
      total: DEFAULT_ENTROPY_CHAINS.length,
    };
  },
});

export const upsertChain = internalMutation({
  args: {
    chainId: v.number(),
    slug: v.string(),
    name: v.string(),
    nativeSymbol: v.string(),
    nativeDecimals: v.optional(v.number()),
    hermesPriceId: v.string(),
    llamaCoinId: v.string(),
    tier: v.optional(entropyTierValidator),
    active: v.optional(v.boolean()),
    status: v.optional(entropyChainStatusValidator),
    deprecated: v.optional(v.boolean()),
    contractAddresses: v.array(v.string()),
    defaultProvider: v.optional(v.string()),
    drpcSlug: v.string(),
    publicRpcUrls: v.array(v.string()),
    explorerBaseUrl: v.string(),
    entropyExplorerChainName: v.string(),
    finalityLagBlocks: v.optional(v.number()),
    defaultChunkSize: v.optional(v.number()),
    minChunkSize: v.optional(v.number()),
    maxChunksPerTick: v.optional(v.number()),
    revealDelayBlocks: v.optional(v.number()),
  },
  returns: v.object({
    created: v.boolean(),
    chainId: v.number(),
  }),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("pythEntropyChains")
      .withIndex("by_chainId", (q) => q.eq("chainId", args.chainId))
      .unique();

    if (existing) {
      const nextActive = args.active ?? existing.active;
      const nextDeprecated = args.deprecated ?? existing.deprecated;
      const nextStatus =
        args.status ??
        (nextActive
          ? nextDeprecated
            ? "deprecated_upstream"
            : "active"
          : existing.status === "discovered"
            ? "discovered"
            : "paused");

      await ctx.db.patch(existing._id, {
        slug: args.slug,
        name: args.name,
        nativeSymbol: args.nativeSymbol,
        nativeDecimals: args.nativeDecimals ?? existing.nativeDecimals,
        hermesPriceId: args.hermesPriceId,
        llamaCoinId: args.llamaCoinId,
        tier: args.tier ?? existing.tier,
        active: nextActive,
        status: nextStatus,
        deprecated: nextDeprecated,
        contractAddresses: args.contractAddresses,
        defaultProvider: args.defaultProvider ?? existing.defaultProvider,
        drpcSlug: args.drpcSlug,
        publicRpcUrls: args.publicRpcUrls,
        explorerBaseUrl: args.explorerBaseUrl,
        entropyExplorerChainName: args.entropyExplorerChainName,
        finalityLagBlocks: args.finalityLagBlocks ?? existing.finalityLagBlocks,
        defaultChunkSize: args.defaultChunkSize ?? existing.defaultChunkSize,
        minChunkSize: args.minChunkSize ?? existing.minChunkSize,
        maxChunksPerTick: args.maxChunksPerTick ?? existing.maxChunksPerTick,
        revealDelayBlocks: args.revealDelayBlocks ?? existing.revealDelayBlocks,
        ...(nextActive && !existing.active ? { nextSyncAt: Date.now() } : {}),
      });
      return { created: false, chainId: args.chainId };
    }

    const deprecated = Boolean(args.deprecated);
    const active = args.active ?? !deprecated;
    const status =
      args.status ??
      (active
        ? deprecated
          ? "deprecated_upstream"
          : "active"
        : deprecated
          ? "deprecated_upstream"
          : "paused");

    // New chains start with lastSyncedBlock: undefined so the first sync anchors at safeHead (no backfill).
    await ctx.db.insert("pythEntropyChains", {
      chainId: args.chainId,
      slug: args.slug,
      name: args.name,
      nativeSymbol: args.nativeSymbol,
      nativeDecimals: args.nativeDecimals ?? 18,
      hermesPriceId: args.hermesPriceId,
      llamaCoinId: args.llamaCoinId,
      tier: args.tier ?? 3,
      active,
      status,
      deprecated,
      contractAddresses: args.contractAddresses,
      defaultProvider: args.defaultProvider ?? DEFAULT_ENTROPY_PROVIDER,
      drpcSlug: args.drpcSlug,
      publicRpcUrls: args.publicRpcUrls,
      explorerBaseUrl: args.explorerBaseUrl,
      entropyExplorerChainName: args.entropyExplorerChainName,
      finalityLagBlocks: args.finalityLagBlocks ?? 15,
      defaultChunkSize: args.defaultChunkSize ?? 2000,
      minChunkSize: args.minChunkSize ?? 100,
      maxChunksPerTick: args.maxChunksPerTick ?? DEFAULT_MAX_CHUNKS_PER_TICK,
      revealDelayBlocks: args.revealDelayBlocks ?? 1,
      providersJson: "{}",
      onChainSequenceNumber: 0,
      nextSyncAt: active ? Date.now() : undefined,
    });
    return { created: true, chainId: args.chainId };
  },
});

export const setChainActive = internalMutation({
  args: {
    chainId: v.number(),
    active: v.boolean(),
  },
  returns: v.object({
    found: v.boolean(),
    chainId: v.number(),
    active: v.boolean(),
    status: v.optional(entropyChainStatusValidator),
  }),
  handler: async (ctx, args) => {
    const chain = await ctx.db
      .query("pythEntropyChains")
      .withIndex("by_chainId", (q) => q.eq("chainId", args.chainId))
      .unique();
    if (!chain) {
      return { found: false, chainId: args.chainId, active: args.active };
    }
    const status: EntropyChainStatusKind = args.active
      ? chain.deprecated
        ? "deprecated_upstream"
        : "active"
      : chain.deprecated
        ? "deprecated_upstream"
        : "paused";
    await ctx.db.patch(chain._id, {
      active: args.active,
      status,
      ...(args.active ? { nextSyncAt: Date.now(), lastError: undefined } : {}),
    });
    await ctx.scheduler.runAfter(0, internal.pythEntropy.rebuildSummaryCache, {
      windows: ["24h", "7d", "30d", "all"],
      refreshConsumers: false,
    });
    return {
      found: true,
      chainId: args.chainId,
      active: args.active,
      status,
    };
  },
});

async function stripChainFromRollupByChainJson(
  rawJson: string,
  chainKey: string,
): Promise<string | null> {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !(chainKey in parsed)
    ) {
      return null;
    }
    delete parsed[chainKey];
    return JSON.stringify(parsed);
  } catch {
    return null;
  }
}

export const removeChain = internalMutation({
  args: {
    chainId: v.number(),
    purgeData: v.optional(v.boolean()),
    pendingAfter: v.optional(v.number()),
    dailyConsumerAfter: v.optional(v.number()),
    hourlyAfter: v.optional(v.number()),
    dailyAfter: v.optional(v.number()),
    monthlyAfter: v.optional(v.number()),
  },
  returns: v.object({
    removed: v.boolean(),
    purgedPending: v.number(),
    purgedRecent: v.number(),
    purgedConsumerAllTime: v.number(),
    purgedConsumerDaily: v.number(),
    strippedRollups: v.number(),
    rescheduled: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const chain = await ctx.db
      .query("pythEntropyChains")
      .withIndex("by_chainId", (q) => q.eq("chainId", args.chainId))
      .unique();

    let purgedPending = 0;
    let purgedRecent = 0;
    let purgedConsumerAllTime = 0;
    let purgedConsumerDaily = 0;
    let strippedRollups = 0;
    let rescheduled = false;

    const nextArgs: {
      chainId: number;
      purgeData: boolean;
      pendingAfter?: number;
      dailyConsumerAfter?: number;
      hourlyAfter?: number;
      dailyAfter?: number;
      monthlyAfter?: number;
    } = {
      chainId: args.chainId,
      purgeData: true,
    };

    if (chain) {
      await ctx.db.delete(chain._id);
    }

    if (args.purgeData) {
      const chainKey = String(args.chainId);

      // Purge recent requests for this chain via by_chainId_and_requestTime.
      const recentRows = await ctx.db
        .query("pythEntropyRecentRequests")
        .withIndex("by_chainId_and_requestTime", (q) =>
          q.eq("chainId", args.chainId),
        )
        .take(PURGE_BATCH_SIZE);
      for (const row of recentRows) {
        await ctx.db.delete(row._id);
        purgedRecent += 1;
      }
      if (recentRows.length >= PURGE_BATCH_SIZE) {
        rescheduled = true;
      }

      // Purge pending requests for this chain (bounded scan with cursor).
      const pendingRows = await ctx.db
        .query("pythEntropyPendingRequests")
        .withIndex("by_requestTime", (q) =>
          args.pendingAfter !== undefined
            ? q.gt("requestTime", args.pendingAfter)
            : q,
        )
        .take(PURGE_BATCH_SIZE * 2);
      for (const row of pendingRows) {
        if (row.chainId === args.chainId) {
          await ctx.db.delete(row._id);
          purgedPending += 1;
        }
      }
      if (pendingRows.length >= PURGE_BATCH_SIZE * 2) {
        rescheduled = true;
        nextArgs.pendingAfter =
          pendingRows[pendingRows.length - 1].requestTime;
      }

      // Purge consumer all-time rows for this chain via by_chainId_and_requestCount.
      const allTimeRows = await ctx.db
        .query("pythEntropyConsumerAllTime")
        .withIndex("by_chainId_and_requestCount", (q) =>
          q.eq("chainId", args.chainId),
        )
        .take(PURGE_BATCH_SIZE);
      for (const row of allTimeRows) {
        await ctx.db.delete(row._id);
        purgedConsumerAllTime += 1;
      }
      if (purgedConsumerAllTime > 0) {
        const syncState = await getOrInitEntropySyncState(ctx);
        await ctx.db.patch(syncState._id, {
          totalConsumersAllTime: Math.max(
            0,
            (syncState.totalConsumersAllTime ?? 0) - purgedConsumerAllTime,
          ),
        });
      }
      if (allTimeRows.length >= PURGE_BATCH_SIZE) {
        rescheduled = true;
      }

      // Purge consumer daily rows for this chain (bounded scan with cursor).
      const dailyConsumerRows = await ctx.db
        .query("pythEntropyConsumerDailyBuckets")
        .withIndex("by_dayStart", (q) =>
          args.dailyConsumerAfter !== undefined
            ? q.gt("dayStart", args.dailyConsumerAfter)
            : q,
        )
        .take(PURGE_BATCH_SIZE * 2);
      for (const row of dailyConsumerRows) {
        if (row.chainId === args.chainId) {
          await ctx.db.delete(row._id);
          purgedConsumerDaily += 1;
        }
      }
      if (dailyConsumerRows.length >= PURGE_BATCH_SIZE * 2) {
        rescheduled = true;
        nextArgs.dailyConsumerAfter =
          dailyConsumerRows[dailyConsumerRows.length - 1].dayStart;
      }

      // Strip chainId from hourly, daily, and monthly rollup docs in bounded batches.
      const hourlyRows = await ctx.db
        .query("pythEntropyHourlyRollups")
        .withIndex("by_bucketStart", (q) =>
          args.hourlyAfter !== undefined
            ? q.gt("bucketStart", args.hourlyAfter)
            : q,
        )
        .take(PURGE_BATCH_SIZE);
      for (const row of hourlyRows) {
        const updated = await stripChainFromRollupByChainJson(
          row.byChainJson,
          chainKey,
        );
        if (updated !== null) {
          await ctx.db.patch(row._id, { byChainJson: updated });
          strippedRollups += 1;
        }
      }
      if (hourlyRows.length >= PURGE_BATCH_SIZE) {
        rescheduled = true;
        nextArgs.hourlyAfter = hourlyRows[hourlyRows.length - 1].bucketStart;
      }

      const dailyRollupRows = await ctx.db
        .query("pythEntropyDailyRollups")
        .withIndex("by_dayStart", (q) =>
          args.dailyAfter !== undefined ? q.gt("dayStart", args.dailyAfter) : q,
        )
        .take(PURGE_BATCH_SIZE);
      for (const row of dailyRollupRows) {
        const updated = await stripChainFromRollupByChainJson(
          row.byChainJson,
          chainKey,
        );
        if (updated !== null) {
          await ctx.db.patch(row._id, { byChainJson: updated });
          strippedRollups += 1;
        }
      }
      if (dailyRollupRows.length >= PURGE_BATCH_SIZE) {
        rescheduled = true;
        nextArgs.dailyAfter =
          dailyRollupRows[dailyRollupRows.length - 1].dayStart;
      }

      const monthlyRollupRows = await ctx.db
        .query("pythEntropyMonthlyRollups")
        .withIndex("by_monthStart", (q) =>
          args.monthlyAfter !== undefined
            ? q.gt("monthStart", args.monthlyAfter)
            : q,
        )
        .take(PURGE_BATCH_SIZE);
      for (const row of monthlyRollupRows) {
        const updated = await stripChainFromRollupByChainJson(
          row.byChainJson,
          chainKey,
        );
        if (updated !== null) {
          await ctx.db.patch(row._id, { byChainJson: updated });
          strippedRollups += 1;
        }
      }
      if (monthlyRollupRows.length >= PURGE_BATCH_SIZE) {
        rescheduled = true;
        nextArgs.monthlyAfter =
          monthlyRollupRows[monthlyRollupRows.length - 1].monthStart;
      }
    }

    if (rescheduled) {
      await ctx.scheduler.runAfter(
        0,
        internal.pythEntropyAdmin.removeChain,
        nextArgs,
      );
    } else {
      await ctx.scheduler.runAfter(
        0,
        internal.pythEntropy.rebuildSummaryCache,
        {
          windows: ["24h", "7d", "30d", "all"],
          refreshConsumers: true,
        },
      );
    }

    return {
      removed: Boolean(chain),
      purgedPending,
      purgedRecent,
      purgedConsumerAllTime,
      purgedConsumerDaily,
      strippedRollups,
      rescheduled,
    };
  },
});

export const markSummaryDirty = internalMutation({
  args: {
    windows: v.optional(
      v.array(
        v.union(
          v.literal("24h"),
          v.literal("7d"),
          v.literal("30d"),
          v.literal("all"),
        ),
      ),
    ),
    refreshConsumers: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await ctx.scheduler.runAfter(0, internal.pythEntropy.rebuildSummaryCache, {
      windows: args.windows ?? ["24h"],
      refreshConsumers: args.refreshConsumers ?? true,
    });
  },
});
