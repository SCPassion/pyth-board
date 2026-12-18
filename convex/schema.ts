import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { holderBalance, holderComparison, holderLeaderboardEntry } from "./holderRankingModel";

export const tradeKindValidator = v.union(
  v.literal("BUY"),
  v.literal("SELL"),
  v.literal("ARB"),
  v.literal("INTERMEDIATE"),
);

export const tradeFields = {
  signature: v.string(),
  slot: v.number(),
  blockTime: v.number(),
  kind: tradeKindValidator,
  pythAmountRaw: v.string(),
  pythAmount: v.number(),
  counterMint: v.string(),
  counterSymbol: v.string(),
  counterAmountRaw: v.string(),
  counterAmount: v.number(),
  counterDecimals: v.number(),
  usdValue: v.union(v.number(), v.null()),
  priceUsd: v.union(v.number(), v.null()),
  trader: v.string(),
  feePayer: v.string(),
  dex: v.string(),
  router: v.string(),
  poolAddress: v.string(),
};

export default defineSchema({
  pythDexPools: defineTable({
    poolAddress: v.string(),
    dex: v.string(),
    poolType: v.string(),
    quoteMint: v.string(),
    quoteSymbol: v.string(),
    pythVaults: v.array(v.string()),
    liquidityUsd: v.number(),
    volume24hUsd: v.number(),
    active: v.boolean(),
    lastSignature: v.optional(v.string()),
    lastSlot: v.optional(v.number()),
    lastSyncedAt: v.optional(v.number()),
    discoveredAt: v.number(),
    lowActivityStreak: v.optional(v.number()),
    txns24h: v.optional(v.number()),
    pythVaultBalance: v.optional(v.number()),
  })
    .index("by_poolAddress", ["poolAddress"])
    .index("by_active", ["active"]),

  pythDexTrades: defineTable(tradeFields)
    .index("by_signature", ["signature"])
    .index("by_blockTime", ["blockTime"])
    .index("by_trader_and_blockTime", ["trader", "blockTime"]),

  pythWhaleTrades: defineTable(tradeFields)
    .index("by_signature", ["signature"])
    .index("by_blockTime", ["blockTime"])
    .index("by_trader_and_blockTime", ["trader", "blockTime"]),

  pythKnownOwners: defineTable({
    address: v.string(),
    ownerProgram: v.string(),
    updatedAt: v.number(),
  })
    .index("by_address", ["address"])
    .index("by_ownerProgram", ["ownerProgram"])
    .index("by_updatedAt", ["updatedAt"]),

  pythSeenNonSwapSigs: defineTable({
    signature: v.string(),
    seenAt: v.number(),
  })
    .index("by_signature", ["signature"])
    .index("by_seenAt", ["seenAt"]),

  pythDexSummaryCache: defineTable({
    key: v.string(),
    computedAt: v.number(),
    watermarkCreationTime: v.optional(v.number()),
    watermarkBlockTime: v.optional(v.number()),
    overviewJson: v.string(),
    breakdownDirectionalJson: v.string(),
    breakdownAllJson: v.string(),
  }).index("by_key", ["key"]),

  pythDexBuckets: defineTable({
    bucketStart: v.number(),
    buyPyth: v.number(),
    sellPyth: v.number(),
    arbPyth: v.number(),
    intermediatePyth: v.number(),
    buyUsd: v.number(),
    sellUsd: v.number(),
    arbUsd: v.number(),
    intermediateUsd: v.number(),
    buyCount: v.number(),
    sellCount: v.number(),
    arbCount: v.number(),
    intermediateCount: v.number(),
  }).index("by_bucketStart", ["bucketStart"]),

  pythDexVenueBuckets: defineTable({
    bucketStart: v.number(),
    name: v.string(),
    directionalPyth: v.number(),
    directionalUsd: v.number(),
    directionalCount: v.number(),
    nonDirectionalPyth: v.number(),
    nonDirectionalUsd: v.number(),
    nonDirectionalCount: v.number(),
  })
    .index("by_bucketStart", ["bucketStart"])
    .index("by_bucketStart_and_name", ["bucketStart", "name"]),

  pythDexRouterBuckets: defineTable({
    bucketStart: v.number(),
    name: v.string(),
    directionalPyth: v.number(),
    directionalUsd: v.number(),
    directionalCount: v.number(),
    nonDirectionalPyth: v.number(),
    nonDirectionalUsd: v.number(),
    nonDirectionalCount: v.number(),
  })
    .index("by_bucketStart", ["bucketStart"])
    .index("by_bucketStart_and_name", ["bucketStart", "name"]),

  pythDexTraderBuckets: defineTable({
    dayStart: v.number(),
    trader: v.string(),
    buyPyth: v.number(),
    sellPyth: v.number(),
    usdVolume: v.number(),
    tradeCount: v.number(),
  })
    .index("by_dayStart", ["dayStart"])
    .index("by_dayStart_and_trader", ["dayStart", "trader"]),

  pythDexSyncState: defineTable({
    key: v.literal("main"),
    lastPoolDiscoveryAt: v.optional(v.number()),
    lastSyncAt: v.optional(v.number()),
    lastSyncStatus: v.optional(v.union(v.literal("ok"), v.literal("error"))),
    lastSyncError: v.optional(v.union(v.string(), v.null())),
    trackedPoolCount: v.number(),
    totalTradesStored: v.number(),
    syncLockUntil: v.optional(v.number()),
    syncRunId: v.optional(v.string()),
    lastGoodPythPrice: v.optional(v.number()),
    lastGoodSolPrice: v.optional(v.number()),
    lastRolledUpCreationTime: v.optional(v.number()),
    webhookAddressesHash: v.optional(v.string()),
    webhookLastSyncedAt: v.optional(v.number()),
    webhookConfigJson: v.optional(v.string()),
    lastWebhookReceivedAt: v.optional(v.number()),
    webhookTradeCount: v.optional(v.number()),
    lastShortCacheRefreshAt: v.optional(v.number()),
    lastLongCacheRefreshAt: v.optional(v.number()),
    summaryCacheIds: v.optional(
      v.record(v.string(), v.id("pythDexSummaryCache")),
    ),
    trackingSince: v.optional(v.number()),
    latestPriceUsd: v.optional(v.number()),
    lastTradeAt: v.optional(v.number()),
  }).index("by_key", ["key"]),

  pythPriceFeedSnapshots: defineTable({
    date: v.string(), stable: v.number(), comingSoon: v.number(), inactive: v.number(), collectedAt: v.number(),
  }).index("by_date", ["date"]),
  pythHolderRankingSnapshots: defineTable({
    exclusionKey: v.optional(v.string()),
    date: v.string(), collectedAt: v.number(), entries: v.array(holderBalance),
  }).index("by_date", ["date"]),
  pythHolderLeaderboard: defineTable({
    exclusionKey: v.optional(v.string()),
    key: v.literal("latest"), date: v.string(), collectedAt: v.number(), firstDate: v.string(),
    periods: v.array(holderComparison), entries: v.array(holderLeaderboardEntry),
  }).index("by_key", ["key"]),
  pythGovernanceLeaderboard: defineTable({
    key: v.literal("latest"), collectedAt: v.number(), epoch: v.string(),
    topStakers: v.array(v.object({ owner: v.string(), amount: v.string() })),
    topUnstaking: v.array(v.object({ owner: v.string(), amount: v.string(),
      cooldowns: v.optional(v.array(v.object({ amount: v.string(), startAt: v.number(), endAt: v.number() }))),
    })),
    cooldownSchedule: v.optional(v.array(v.object({ endAt: v.number(), amount: v.string(), owners: v.number() }))),
  }).index("by_key", ["key"]),
  pythGovernanceStakerSnapshots: defineTable({
    date: v.string(), stakers: v.number(), collectedAt: v.number(), epoch: v.string(),
    totalStakeAccounts: v.number(), eligibleStakeAccounts: v.number(),
  }).index("by_date", ["date"]),
  pythHolderSnapshots: defineTable({
    date: v.string(), holders: v.number(), collectedAt: v.number(),
    totalTokenAccounts: v.number(), positiveTokenAccounts: v.number(),
  }).index("by_date", ["date"]),
  pythHoldingSnapshots: defineTable({
    timestampMs: v.number(),
    minuteBucketMs: v.number(),
    totalPythHeld: v.number(),
  })
    .index("by_minuteBucketMs", ["minuteBucketMs"])
    .index("by_timestampMs", ["timestampMs"]),
  pythBuybackSnapshots: defineTable({
    timestampMs: v.number(),
    minuteBucketMs: v.number(),
    totalUsdcSpent: v.number(),
    totalPythBought: v.number(),
    avgBuyPriceUsd: v.number(),
  })
    .index("by_minuteBucketMs", ["minuteBucketMs"])
    .index("by_timestampMs", ["timestampMs"]),
  pythBuybackState: defineTable({
    key: v.string(),
    latestProcessedSignature: v.optional(v.string()),
    totalUsdcSpent: v.number(),
    totalPythBought: v.number(),
    totalUsdcSpentDirect: v.optional(v.number()),
    totalPythBoughtDirect: v.optional(v.number()),
    totalUsdcSpentDca: v.optional(v.number()),
    totalPythBoughtDca: v.optional(v.number()),
    totalUsdcSpentLimitOrders: v.optional(v.number()),
    totalPythBoughtLimitOrders: v.optional(v.number()),
  }).index("by_key", ["key"]),
  newsSourceItems: defineTable({
    source: v.string(),
    category: v.string(),
    topicId: v.number(),
    postId: v.number(),
    topicTitle: v.string(),
    topicSlug: v.string(),
    url: v.string(),
    authorUsername: v.string(),
    authorName: v.optional(v.string()),
    createdAtMs: v.number(),
    weekKey: v.string(),
    isTopicOp: v.boolean(),
    isNewTopicThisWeek: v.boolean(),
    contentText: v.string(),
    rawJson: v.string(),
    signalScore: v.number(),
  })
    .index("by_weekKey", ["weekKey"])
    .index("by_topicId", ["topicId"])
    .index("by_source_and_weekKey", ["source", "weekKey"]),
  newsDigests: defineTable({
    weekKey: v.string(),
    rangeStartMs: v.number(),
    rangeEndMs: v.number(),
    status: v.string(),
    title: v.string(),
    summary: v.string(),
    sections: v.array(
      v.object({
        title: v.string(),
        summary: v.optional(v.string()),
        bullets: v.optional(v.array(v.string())),
        sources: v.optional(
          v.array(
            v.object({
              label: v.string(),
              url: v.string(),
            })
          )
        ),
      })
    ),
    sourceCounts: v.object({
      forumPosts: v.number(),
      forumTopics: v.number(),
    }),
    model: v.string(),
    promptVersion: v.string(),
    generatedAtMs: v.number(),
    errorMessage: v.optional(v.string()),
  })
    .index("by_weekKey", ["weekKey"])
    .index("by_generatedAtMs", ["generatedAtMs"]),
  pythProReports: defineTable({
    topicId: v.number(),
    title: v.string(),
    slug: v.string(),
    url: v.string(),
    authorUsername: v.string(),
    createdAtMs: v.number(),
    lastPostedAtMs: v.number(),
    highestPostNumber: v.number(),
    reportPeriodLabel: v.optional(v.string()),
    distribution: v.optional(
      v.object({
        tokenAmount: v.optional(v.number()),
        usdValue: v.optional(v.number()),
        tokenSymbol: v.union(v.literal("PYTH"), v.literal("USDC")),
        twapUsd: v.optional(v.number()),
        pythPerUsd: v.optional(v.number()),
      })
    ),
    monthlyRevenueRows: v.array(
      v.object({
        product: v.string(),
        splitLabel: v.optional(v.string()),
        grossRevenueUsd: v.optional(v.number()),
        daoShareUsd: v.optional(v.number()),
        daoSharePyth: v.optional(v.number()),
        douroLabsUsd: v.optional(v.number()),
        isTotal: v.boolean(),
      })
    ),
    cumulativeRevenueRows: v.array(
      v.object({
        product: v.string(),
        splitLabel: v.optional(v.string()),
        grossRevenueUsd: v.optional(v.number()),
        daoShareUsd: v.optional(v.number()),
        daoSharePyth: v.optional(v.number()),
        douroLabsUsd: v.optional(v.number()),
        isTotal: v.boolean(),
      })
    ),
    legacySummaryRows: v.array(
      v.object({
        label: v.string(),
        usdValue: v.number(),
      })
    ),
    monthlyGrossRevenueUsd: v.optional(v.number()),
    monthlyDaoShareUsd: v.optional(v.number()),
    monthlyDouroLabsUsd: v.optional(v.number()),
    cumulativeGrossRevenueUsd: v.optional(v.number()),
    cumulativeDaoShareUsd: v.optional(v.number()),
    cumulativeDouroLabsUsd: v.optional(v.number()),
    rawCooked: v.string(),
    syncedAtMs: v.number(),
  })
    .index("by_topicId", ["topicId"])
    .index("by_createdAtMs", ["createdAtMs"])
    .index("by_lastPostedAtMs", ["lastPostedAtMs"]),
});
