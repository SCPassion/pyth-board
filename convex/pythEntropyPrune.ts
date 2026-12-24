import { v } from "convex/values";
import { internalAction, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { DEFAULT_ENTROPY_PROVIDER } from "../lib/entropy";
import {
  DAY_MS,
  HOUR_MS,
  getOrInitEntropySyncState,
  isEntropySyncEnabledEnv,
} from "./pythEntropy";

const PRUNE_BATCH_SIZE = 200;
const HOURLY_RETENTION_MS = 35 * DAY_MS;
const CONSUMER_DAILY_RETENTION_MS = 35 * DAY_MS;
const RECENT_REQUEST_RETENTION_MS = 3 * DAY_MS;
const PENDING_REQUEST_RETENTION_MS = 72 * HOUR_MS;

export const REGISTRY_URL =
  "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/contracts/EvmEntropyContracts.json";

export const EVM_CHAINS_URL =
  "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/chains/EvmChains.json";

export const pruneEntropyData = internalMutation({
  args: {
    now: v.optional(v.number()),
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    deletedHourly: v.number(),
    deletedConsumerDaily: v.number(),
    deletedRecent: v.number(),
    deletedPending: v.number(),
    rescheduled: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (!args.force && !isEntropySyncEnabledEnv()) {
      return {
        deletedHourly: 0,
        deletedConsumerDaily: 0,
        deletedRecent: 0,
        deletedPending: 0,
        rescheduled: false,
      };
    }
    const now = args.now ?? Date.now();
    const hourlyCutoff = now - HOURLY_RETENTION_MS;
    const consumerDailyCutoff = now - CONSUMER_DAILY_RETENTION_MS;
    const recentCutoff = now - RECENT_REQUEST_RETENTION_MS;
    const pendingCutoff = now - PENDING_REQUEST_RETENTION_MS;

    const [hourlyRows, consumerDailyRows, recentRows, pendingRows] =
      await Promise.all([
        ctx.db
          .query("pythEntropyHourlyRollups")
          .withIndex("by_bucketStart", (q) => q.lt("bucketStart", hourlyCutoff))
          .take(PRUNE_BATCH_SIZE),
        ctx.db
          .query("pythEntropyConsumerDailyBuckets")
          .withIndex("by_dayStart", (q) => q.lt("dayStart", consumerDailyCutoff))
          .take(PRUNE_BATCH_SIZE),
        ctx.db
          .query("pythEntropyRecentRequests")
          .withIndex("by_requestTime", (q) => q.lt("requestTime", recentCutoff))
          .take(PRUNE_BATCH_SIZE),
        ctx.db
          .query("pythEntropyPendingRequests")
          .withIndex("by_requestTime", (q) =>
            q.lt("requestTime", pendingCutoff),
          )
          .take(PRUNE_BATCH_SIZE),
      ]);

    await Promise.all([
      ...hourlyRows.map((r) => ctx.db.delete(r._id)),
      ...consumerDailyRows.map((r) => ctx.db.delete(r._id)),
      ...recentRows.map((r) => ctx.db.delete(r._id)),
      ...pendingRows.map((r) => ctx.db.delete(r._id)),
    ]);

    const rescheduled =
      hourlyRows.length >= PRUNE_BATCH_SIZE ||
      consumerDailyRows.length >= PRUNE_BATCH_SIZE ||
      recentRows.length >= PRUNE_BATCH_SIZE ||
      pendingRows.length >= PRUNE_BATCH_SIZE;

    if (rescheduled) {
      await ctx.scheduler.runAfter(
        1000,
        internal.pythEntropyPrune.pruneEntropyData,
        { now, ...(args.force ? { force: true } : {}) },
      );
    }

    return {
      deletedHourly: hourlyRows.length,
      deletedConsumerDaily: consumerDailyRows.length,
      deletedRecent: recentRows.length,
      deletedPending: pendingRows.length,
      rescheduled,
    };
  },
});

export const TESTNET_PATTERN =
  /testnet|sepolia|goerli|amoy|fuji|devnet|holesky|mumbai|alfajores|bartio|bepolia|chiado/i;

interface UpstreamContractEntry {
  chainId?: number;
  chain_id?: number;
  chain?: string;
  address?: string;
  deprecated?: boolean;
}

interface KnownChainRef {
  chainId: number;
  slug: string;
  entropyExplorerChainName?: string;
  contractAddresses?: string[];
}

const SLUG_ALIASES: Record<string, string> = {
  fantomsonic: "sonic",
};

// Intentionally excluded from default tracking / auto-discovery (still addable via upsertChain).
export const IGNORED_UPSTREAM_CHAIN_IDS = new Set([42793, 8217, 2741]);

export function canonicalizeChainSlug(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[-_]/g, "").replace(/mainnet$/, "");
  return SLUG_ALIASES[cleaned] ?? cleaned;
}

/**
 * Normalizes upstream EvmEntropyContracts.json payloads.
 * Upstream live shape is an array of `{ address, chain, type, deprecated? }`;
 * object-map shapes (`{ [chainOrId]: entry }`) are also supported.
 */
export function parseEntropyRegistryEntries(
  raw: unknown,
): UpstreamContractEntry[] {
  if (Array.isArray(raw)) {
    return raw.filter(
      (item): item is UpstreamContractEntry =>
        typeof item === "object" && item !== null && !Array.isArray(item),
    );
  }
  if (typeof raw === "object" && raw !== null) {
    const out: UpstreamContractEntry[] = [];
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        continue;
      }
      const entry = value as UpstreamContractEntry;
      const numericKey = Number(key);
      out.push({
        ...entry,
        ...(entry.chainId === undefined &&
        entry.chain_id === undefined &&
        Number.isInteger(numericKey) &&
        numericKey > 0
          ? { chainId: numericKey }
          : {}),
        ...(entry.chain === undefined && !Number.isFinite(numericKey)
          ? { chain: key }
          : {}),
      });
    }
    return out;
  }
  return [];
}

export interface EvmChainLookupEntry {
  chainId: number;
  rpcUrl?: string;
  mainnet?: boolean;
}

interface RawEvmChainEntry {
  id?: string;
  chainId?: number;
  networkId?: number;
  rpcUrl?: string;
  mainnet?: boolean;
}

/**
 * Parses Pyth's EvmChains.json (`{ id, networkId, rpcUrl?, mainnet? }`) into a
 * lookup map keyed by both exact lowercase id and canonicalized slug.
 */
export function parseEvmChainsLookup(
  raw: unknown,
): Map<string, EvmChainLookupEntry> {
  const lookup = new Map<string, EvmChainLookupEntry>();
  const entries: RawEvmChainEntry[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "object" && item !== null && !Array.isArray(item)) {
        entries.push(item as RawEvmChainEntry);
      }
    }
  } else if (typeof raw === "object" && raw !== null) {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        continue;
      }
      const entry = value as RawEvmChainEntry;
      entries.push({ ...entry, id: entry.id ?? key });
    }
  }

  for (const entry of entries) {
    if (!entry.id) continue;
    const rawId = Number(entry.networkId ?? entry.chainId);
    if (!Number.isInteger(rawId) || rawId <= 0) continue;
    const record: EvmChainLookupEntry = {
      chainId: rawId,
      ...(typeof entry.rpcUrl === "string" && entry.rpcUrl.startsWith("http")
        ? { rpcUrl: entry.rpcUrl }
        : {}),
      ...(typeof entry.mainnet === "boolean"
        ? { mainnet: entry.mainnet }
        : {}),
    };
    const lower = entry.id.toLowerCase();
    lookup.set(lower, record);
    lookup.set(canonicalizeChainSlug(lower), record);
  }
  return lookup;
}

export function resolveRegistryChanges(
  raw: unknown,
  knownChains: KnownChainRef[],
  evmChainsRaw?: unknown,
): {
  discovered: Array<{
    chainId: number;
    slug: string;
    name: string;
    address: string;
    rpcUrl?: string;
  }>;
  deprecatedChainIds: number[];
  newContractAddresses: Array<{ chainId: number; address: string }>;
} {
  const entries = parseEntropyRegistryEntries(raw);
  const evmChainsLookup =
    evmChainsRaw !== undefined ? parseEvmChainsLookup(evmChainsRaw) : null;
  const knownChainIds = new Set(knownChains.map((c) => c.chainId));
  const chainIdByCanonicalSlug = new Map<string, number>();
  const knownAddressesByChainId = new Map<number, Set<string>>();
  for (const chain of knownChains) {
    chainIdByCanonicalSlug.set(canonicalizeChainSlug(chain.slug), chain.chainId);
    if (chain.entropyExplorerChainName) {
      chainIdByCanonicalSlug.set(
        canonicalizeChainSlug(chain.entropyExplorerChainName),
        chain.chainId,
      );
    }
    if (chain.contractAddresses !== undefined) {
      knownAddressesByChainId.set(
        chain.chainId,
        new Set(chain.contractAddresses.map((a) => a.toLowerCase())),
      );
    }
  }

  const discovered: Array<{
    chainId: number;
    slug: string;
    name: string;
    address: string;
    rpcUrl?: string;
  }> = [];
  const deprecatedSet = new Set<number>();
  const activeKnownChainIds = new Set<number>();
  const newContractAddresses: Array<{ chainId: number; address: string }> = [];

  for (const entry of entries) {
    const rawChain = entry.chain ? String(entry.chain).toLowerCase() : "";
    if (rawChain && TESTNET_PATTERN.test(rawChain)) continue;

    const canonical = rawChain ? canonicalizeChainSlug(rawChain) : "";
    const evmMeta =
      evmChainsLookup && rawChain
        ? (evmChainsLookup.get(rawChain) ?? evmChainsLookup.get(canonical))
        : undefined;
    if (evmMeta?.mainnet === false) continue;

    const rawChainId = Number(
      entry.chainId ?? entry.chain_id ?? evmMeta?.chainId,
    );
    const hasChainId = Number.isInteger(rawChainId) && rawChainId > 0;
    const matchedKnownChainId =
      hasChainId && knownChainIds.has(rawChainId)
        ? rawChainId
        : canonical
          ? chainIdByCanonicalSlug.get(canonical)
          : undefined;

    if (entry.deprecated === true) {
      if (matchedKnownChainId !== undefined) {
        deprecatedSet.add(matchedKnownChainId);
      }
      continue;
    }

    if (matchedKnownChainId !== undefined) {
      activeKnownChainIds.add(matchedKnownChainId);
      if (typeof entry.address === "string" && entry.address.trim() !== "") {
        const knownAddrs = knownAddressesByChainId.get(matchedKnownChainId);
        const normalizedAddr = entry.address.toLowerCase();
        if (knownAddrs && !knownAddrs.has(normalizedAddr)) {
          knownAddrs.add(normalizedAddr);
          newContractAddresses.push({
            chainId: matchedKnownChainId,
            address: entry.address,
          });
        }
      }
    }

    if (
      hasChainId &&
      !knownChainIds.has(rawChainId) &&
      !IGNORED_UPSTREAM_CHAIN_IDS.has(rawChainId) &&
      typeof entry.address === "string"
    ) {
      const slug = rawChain || `chain-${rawChainId}`;
      discovered.push({
        chainId: rawChainId,
        slug,
        name: slug
          .split(/[-_]/)
          .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ""))
          .join(" "),
        address: entry.address,
        ...(evmMeta?.rpcUrl ? { rpcUrl: evmMeta.rpcUrl } : {}),
      });
      knownChainIds.add(rawChainId);
    }
  }

  return {
    discovered,
    // Do not mark a chain deprecated if another non-deprecated entry exists (e.g. V2 -> V3 migration).
    deprecatedChainIds: [...deprecatedSet].filter(
      (id) => !activeKnownChainIds.has(id),
    ),
    newContractAddresses,
  };
}

export const applyRegistryCheckResult = internalMutation({
  args: {
    checkedAt: v.number(),
    etag: v.optional(v.string()),
    notModified: v.optional(v.boolean()),
    discovered: v.array(
      v.object({
        chainId: v.number(),
        slug: v.string(),
        name: v.string(),
        address: v.string(),
        rpcUrl: v.optional(v.string()),
      }),
    ),
    deprecatedChainIds: v.array(v.number()),
    newContractAddresses: v.optional(
      v.array(
        v.object({
          chainId: v.number(),
          address: v.string(),
        }),
      ),
    ),
  },
  returns: v.object({
    insertedDiscovered: v.number(),
    markedDeprecated: v.number(),
  }),
  handler: async (ctx, args) => {
    const syncState = await getOrInitEntropySyncState(ctx);
    await ctx.db.patch(syncState._id, {
      lastRegistryCheckAt: args.checkedAt,
      ...(args.etag ? { registryEtag: args.etag } : {}),
    });

    if (args.notModified) {
      return { insertedDiscovered: 0, markedDeprecated: 0 };
    }

    let insertedDiscovered = 0;
    for (const item of args.discovered) {
      const existing = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", item.chainId))
        .unique();
      if (existing) continue;
      await ctx.db.insert("pythEntropyChains", {
        chainId: item.chainId,
        slug: item.slug,
        name: item.name,
        nativeSymbol: "ETH",
        nativeDecimals: 18,
        hermesPriceId: "",
        llamaCoinId: "",
        tier: 3,
        active: false,
        status: "discovered",
        deprecated: false,
        contractAddresses: [item.address],
        defaultProvider: DEFAULT_ENTROPY_PROVIDER,
        drpcSlug: item.slug,
        publicRpcUrls: item.rpcUrl ? [item.rpcUrl] : [],
        explorerBaseUrl: "",
        entropyExplorerChainName: item.slug,
        finalityLagBlocks: 20,
        defaultChunkSize: 2000,
        minChunkSize: 100,
        maxChunksPerTick: 15,
        revealDelayBlocks: 1,
        providersJson: "{}",
        onChainSequenceNumber: 0,
      });
      insertedDiscovered += 1;
    }

    if (args.newContractAddresses && args.newContractAddresses.length > 0) {
      const additionsByChain = new Map<number, string[]>();
      for (const item of args.newContractAddresses) {
        const list = additionsByChain.get(item.chainId) ?? [];
        list.push(item.address);
        additionsByChain.set(item.chainId, list);
      }
      for (const [chainId, addresses] of additionsByChain.entries()) {
        const existing = await ctx.db
          .query("pythEntropyChains")
          .withIndex("by_chainId", (q) => q.eq("chainId", chainId))
          .unique();
        if (!existing) continue;
        const seen = new Set(
          existing.contractAddresses.map((a) => a.toLowerCase()),
        );
        const nextAddresses = [...existing.contractAddresses];
        let changed = false;
        for (const addr of addresses) {
          const lower = addr.toLowerCase();
          if (!seen.has(lower)) {
            seen.add(lower);
            nextAddresses.push(addr);
            changed = true;
          }
        }
        if (changed) {
          await ctx.db.patch(existing._id, {
            contractAddresses: nextAddresses,
          });
        }
      }
    }

    let markedDeprecated = 0;
    for (const chainId of args.deprecatedChainIds) {
      const existing = await ctx.db
        .query("pythEntropyChains")
        .withIndex("by_chainId", (q) => q.eq("chainId", chainId))
        .unique();
      if (!existing) continue;
      if (
        !existing.deprecated ||
        existing.active ||
        existing.status !== "deprecated_upstream"
      ) {
        await ctx.db.patch(existing._id, {
          deprecated: true,
          active: false,
          status: "deprecated_upstream",
        });
        markedDeprecated += 1;
      }
    }

    return { insertedDiscovered, markedDeprecated };
  },
});

export const checkEntropyChainRegistry = internalAction({
  args: {
    force: v.optional(v.boolean()),
  },
  returns: v.object({
    status: v.number(),
    insertedDiscovered: v.number(),
    markedDeprecated: v.number(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{
    status: number;
    insertedDiscovered: number;
    markedDeprecated: number;
  }> => {
    if (!args.force && !isEntropySyncEnabledEnv()) {
      return { status: 0, insertedDiscovered: 0, markedDeprecated: 0 };
    }
    const now = Date.now();
    const syncCtx: {
      syncState: { registryEtag?: string } | null;
      chains: KnownChainRef[];
    } = await ctx.runQuery(internal.pythEntropy.getSyncContext, {});
    const cachedEtag = syncCtx.syncState?.registryEtag;

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (cachedEtag) {
      headers["If-None-Match"] = cachedEtag;
    }

    const res = await fetch(REGISTRY_URL, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(15_000),
    });

    if (res.status === 304) {
      await ctx.runMutation(internal.pythEntropyPrune.applyRegistryCheckResult, {
        checkedAt: now,
        etag: cachedEtag,
        notModified: true,
        discovered: [],
        deprecatedChainIds: [],
      });
      return { status: 304, insertedDiscovered: 0, markedDeprecated: 0 };
    }

    if (!res.ok) {
      throw new Error(`Entropy registry check failed: HTTP ${res.status}`);
    }

    const etag = res.headers.get("etag") ?? undefined;
    const raw = (await res.json()) as unknown;

    // Only fetch EvmChains.json when the contracts registry changed (HTTP 200).
    let evmChainsRaw: unknown = undefined;
    try {
      const chainsRes = await fetch(EVM_CHAINS_URL, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (chainsRes.ok) {
        evmChainsRaw = (await chainsRes.json()) as unknown;
      }
    } catch {
      // Non-fatal: deprecation checks still succeed via slug matching.
    }

    const { discovered, deprecatedChainIds, newContractAddresses } =
      resolveRegistryChanges(raw, syncCtx.chains, evmChainsRaw);

    const applied: { insertedDiscovered: number; markedDeprecated: number } =
      await ctx.runMutation(internal.pythEntropyPrune.applyRegistryCheckResult, {
        checkedAt: now,
        etag,
        notModified: false,
        discovered,
        deprecatedChainIds,
        newContractAddresses,
      });

    return {
      status: res.status,
      insertedDiscovered: applied.insertedDiscovered,
      markedDeprecated: applied.markedDeprecated,
    };
  },
});
