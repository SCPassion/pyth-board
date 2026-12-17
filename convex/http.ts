import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { extractWebhookTransactions } from "../lib/trading/raw-normalizer";
import { classifyPythTransaction } from "../lib/trading/classifier";
import {
  fetchAccountOwnerPrograms,
  resolveHeliusRpcEndpoint,
} from "../lib/trading/rpc";
import { SHARED_POOL_AUTHORITIES } from "../lib/trading/constants";
import { getCurrentMarketPrices } from "../lib/market-prices";
import type {
  ClassifiedTrade,
  ParsedSolanaTx,
  PriceSnapshot,
} from "../lib/trading/types";

const MAX_WEBHOOK_BODY_BYTES = 4 * 1024 * 1024; // 4 MiB
const CONTEXT_CACHE_TTL_MS = 30 * 60_000;
const PRICE_FETCH_TIMEOUT_MS = 400;
const OWNER_FETCH_TIMEOUT_MS = 450;
const SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
const MAX_IN_MEMORY_KNOWN_OWNERS = 5_000;
const MAX_OWNER_LOOKUPS_PER_REQUEST = 100;

interface WebhookContextCache {
  fetchedAt: number;
  knownPoolAddresses: Set<string>;
  knownPoolVaults: Set<string>;
  poolDexByAddress: Map<string, string>;
  poolByVault: Map<string, string>;
  firstPoolAddress: string;
  knownOwners: Map<string, string>;
  prices: PriceSnapshot;
}

let cachedContext: WebhookContextCache | null = null;

function timingSafeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function isAuthorized(authHeader: string | null, expectedSecret: string | undefined): boolean {
  const expected = expectedSecret?.trim();
  const provided = authHeader?.trim();
  if (!expected || !provided) return false;
  if (timingSafeEqual(provided, expected)) return true;
  if (!expected.startsWith("Bearer ") && provided.startsWith("Bearer ")) {
    return timingSafeEqual(provided.slice(7).trim(), expected);
  }
  return false;
}

async function fetchPricesFast(fallback: PriceSnapshot): Promise<PriceSnapshot> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const live = await Promise.race<PriceSnapshot | null>([
      getCurrentMarketPrices().catch(() => null),
      new Promise<null>((resolve) => {
        timeoutId = setTimeout(() => resolve(null), PRICE_FETCH_TIMEOUT_MS);
      }),
    ]);
    if (live && (live.pythPrice > 0 || live.solPrice > 0)) {
      return {
        pythPrice: live.pythPrice > 0 ? live.pythPrice : fallback.pythPrice,
        solPrice: live.solPrice > 0 ? live.solPrice : fallback.solPrice,
      };
    }
  } catch {
    // Fall back to cached prices.
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
  return fallback;
}

/**
 * Single-attempt fast fetcher for webhook unknown-owner lookups.
 * Returns HTTP 408 on abort/timeout so `postRpcJson` exits immediately without
 * retry backoff loops or dangling timers inside Helius's 1s webhook SLA.
 */
const fastOwnerFetcher: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, {
      ...init,
      signal: AbortSignal.timeout(OWNER_FETCH_TIMEOUT_MS),
    });
  } catch {
    return new Response("Timeout", { status: 408 });
  }
};

function resolveFallbackPoolAddress(
  tx: ParsedSolanaTx,
  context: WebhookContextCache,
): string {
  const keys = tx.transaction?.message?.accountKeys ?? [];
  for (const key of keys) {
    const pubkey = typeof key === "string" ? key : key?.pubkey;
    if (!pubkey) continue;
    const fromVault = context.poolByVault.get(pubkey);
    if (fromVault) return fromVault;
    if (context.knownPoolAddresses.has(pubkey)) return pubkey;
  }
  return context.firstPoolAddress;
}

function collectCandidateOwners(
  txs: ParsedSolanaTx[],
  excludeSet?: { has(value: string): boolean },
): string[] {
  const candidates = new Set<string>();
  for (const tx of txs) {
    const firstKey = tx.transaction?.message?.accountKeys?.[0];
    const feePayer = typeof firstKey === "string" ? firstKey : firstKey?.pubkey;
    const entries = [
      ...(tx.meta?.preTokenBalances ?? []),
      ...(tx.meta?.postTokenBalances ?? []),
    ];
    for (const entry of entries) {
      const owner = entry.owner;
      if (
        owner &&
        owner !== feePayer &&
        !SHARED_POOL_AUTHORITIES.has(owner) &&
        (!excludeSet || !excludeSet.has(owner))
      ) {
        candidates.add(owner);
      }
    }
  }
  return [...candidates];
}

function collectUnknownOwners(
  txs: ParsedSolanaTx[],
  context: WebhookContextCache,
): string[] {
  return collectCandidateOwners(txs, context.knownOwners).filter(
    (owner) => !context.knownPoolAddresses.has(owner),
  );
}

const http = httpRouter();

http.route({
  path: "/helius/pyth-trades",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const expectedSecret =
      process.env.HELIUS_WEBHOOK_SECRET || process.env.HELIUS_API_KEY;
    if (!isAuthorized(request.headers.get("authorization"), expectedSecret)) {
      return new Response("Unauthorized", { status: 401 });
    }

    // Return 200 while paused so Helius Free never auto-disables the webhook.
    if (process.env.PYTH_TRADING_SYNC_ENABLED === "false") {
      return new Response("Paused", { status: 200 });
    }

    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_WEBHOOK_BODY_BYTES) {
        return new Response("Payload Too Large", { status: 413 });
      }
    }

    const rawText = await request.text();
    if (new TextEncoder().encode(rawText).byteLength > MAX_WEBHOOK_BODY_BYTES) {
      return new Response("Payload Too Large", { status: 413 });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    const txs = extractWebhookTransactions(parsed);
    if (txs.length === 0) {
      return new Response("OK", { status: 200 });
    }

    const now = Date.now();
    let checkedDbThisRequest = false;
    if (!cachedContext || now - cachedContext.fetchedAt >= CONTEXT_CACHE_TTL_MS) {
      const prevPrices: PriceSnapshot = cachedContext?.prices ?? {
        pythPrice: 0,
        solPrice: 0,
      };
      const candidateOwners = collectCandidateOwners(
        txs,
        cachedContext?.knownOwners,
      ).slice(0, MAX_OWNER_LOOKUPS_PER_REQUEST);
      const [dbContext, livePrices] = await Promise.all([
        ctx.runQuery(internal.pythTrading.getWebhookContext, {
          candidateOwners,
        }),
        fetchPricesFast(prevPrices),
      ]);
      checkedDbThisRequest = true;

      const knownPoolAddresses = new Set<string>();
      const knownPoolVaults = new Set<string>();
      const poolDexByAddress = new Map<string, string>();
      const poolByVault = new Map<string, string>();

      for (const pool of dbContext.pools) {
        knownPoolAddresses.add(pool.poolAddress);
        poolDexByAddress.set(
          pool.poolAddress,
          [pool.dex, pool.poolType].filter(Boolean).join(" "),
        );
        for (const vault of pool.pythVaults) {
          knownPoolVaults.add(vault);
          if (!poolByVault.has(vault)) {
            poolByVault.set(vault, pool.poolAddress);
          }
        }
      }

      const knownOwners = new Map<string, string>();
      // Retain prior in-memory known owners across 30m refreshes: copy non-System-Program
      // PDAs first (so EOAs never evict PDAs), then EOAs up to MAX_IN_MEMORY_KNOWN_OWNERS.
      if (cachedContext) {
        for (const [address, ownerProgram] of cachedContext.knownOwners.entries()) {
          if (ownerProgram !== SYSTEM_PROGRAM_ID) {
            knownOwners.set(address, ownerProgram);
          }
        }
        for (const [address, ownerProgram] of cachedContext.knownOwners.entries()) {
          if (ownerProgram === SYSTEM_PROGRAM_ID) {
            if (knownOwners.size >= MAX_IN_MEMORY_KNOWN_OWNERS) break;
            knownOwners.set(address, ownerProgram);
          }
        }
      }
      for (const item of dbContext.knownOwners) {
        knownOwners.set(item.address, item.ownerProgram);
      }

      const prices: PriceSnapshot = {
        pythPrice:
          livePrices.pythPrice > 0
            ? livePrices.pythPrice
            : dbContext.lastGoodPrices.pythPrice,
        solPrice:
          livePrices.solPrice > 0
            ? livePrices.solPrice
            : dbContext.lastGoodPrices.solPrice,
      };

      cachedContext = {
        fetchedAt: now,
        knownPoolAddresses,
        knownPoolVaults,
        poolDexByAddress,
        poolByVault,
        firstPoolAddress: dbContext.pools[0]?.poolAddress ?? "",
        knownOwners,
        prices,
      };
    }

    const context = cachedContext;
    const newOwners: Array<{ address: string; ownerProgram: string }> = [];
    const unknownOwners = collectUnknownOwners(txs, context);

    if (unknownOwners.length > 0 && !checkedDbThisRequest) {
      const dbHits = await ctx.runQuery(
        internal.pythTrading.lookupKnownOwners,
        {
          addresses: unknownOwners.slice(0, MAX_OWNER_LOOKUPS_PER_REQUEST),
        },
      );
      for (const item of dbHits) {
        context.knownOwners.set(item.address, item.ownerProgram);
      }
    }

    const stillUnknown = unknownOwners.filter(
      (addr) => !context.knownOwners.has(addr),
    );

    if (stillUnknown.length > 0) {
      try {
        const endpoint = resolveHeliusRpcEndpoint();
        const resolved = await fetchAccountOwnerPrograms(
          endpoint,
          stillUnknown.slice(0, MAX_OWNER_LOOKUPS_PER_REQUEST),
          fastOwnerFetcher,
          { baseDelayMs: 50 },
        );
        for (const [address, ownerProgram] of resolved.entries()) {
          if (
            ownerProgram !== SYSTEM_PROGRAM_ID ||
            context.knownOwners.size < MAX_IN_MEMORY_KNOWN_OWNERS
          ) {
            context.knownOwners.set(address, ownerProgram);
          }
          // Only persist non-System-Program accounts (PDAs / program-owned) in
          // pythKnownOwners DB table; EOAs stay in isolate memory only.
          if (ownerProgram !== SYSTEM_PROGRAM_ID) {
            newOwners.push({ address, ownerProgram });
          }
        }
      } catch {
        // Stay well within Helius's 1s SLA; reconciliation safety net catches edge cases.
      }
    }

    const trades: ClassifiedTrade[] = [];
    const tradeSignatures = new Set<string>();
    const nonSwapCandidates: string[] = [];
    for (const tx of txs) {
      const fallbackPoolAddress = resolveFallbackPoolAddress(tx, context);
      const trade = classifyPythTransaction(tx, {
        knownPoolAddresses: context.knownPoolAddresses,
        knownPoolVaults: context.knownPoolVaults,
        fallbackPoolAddress,
        poolDexByAddress: context.poolDexByAddress,
        accountOwnerPrograms: context.knownOwners,
        prices: context.prices,
      });
      if (trade) {
        trades.push(trade);
        tradeSignatures.add(trade.signature);
      } else {
        const sig = tx.transaction.signatures[0];
        if (sig) {
          nonSwapCandidates.push(sig);
        }
      }
    }

    const nonSwapSignatures = Array.from(
      new Set(nonSwapCandidates.filter((sig) => !tradeSignatures.has(sig))),
    );

    if (
      trades.length === 0 &&
      newOwners.length === 0 &&
      nonSwapSignatures.length === 0
    ) {
      return new Response("OK", { status: 200 });
    }

    await ctx.runMutation(internal.pythTrading.insertWebhookTrades, {
      trades,
      newOwners,
      ...(nonSwapSignatures.length > 0 ? { nonSwapSignatures } : {}),
      source: "webhook",
      receivedAt: Date.now(),
    });

    return new Response("OK", { status: 200 });
  }),
});

export default http;
