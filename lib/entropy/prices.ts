import { getUniqueEntropyPriceFeeds } from "./chains";
import type { EntropyPriceFetchResult, EntropyPriceMap } from "./types";

const HERMES_LATEST_URL = "https://hermes.pyth.network/v2/updates/price/latest";
const DEFILLAMA_CURRENT_URL = "https://coins.llama.fi/prices/current";

export interface PriceFeedSpec {
  nativeSymbol: string;
  hermesPriceId: string;
  llamaCoinId: string;
}

export interface FetchEntropyPricesOptions {
  feeds?: PriceFeedSpec[];
  cachedPrices?: EntropyPriceMap;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  now?: number;
  hermesApiKey?: string;
  preferHermes?: boolean;
}

interface HermesLatestResponse {
  parsed?: Array<{
    id?: string;
    price?: {
      price?: string | number;
      expo?: number;
      publish_time?: number;
    };
  }>;
}

interface DefiLlamaResponse {
  coins?: Record<string, { price?: number; timestamp?: number }>;
}

function normalizeId(id: string): string {
  return id.replace(/^0x/i, "").toLowerCase();
}

export function buildHermesLatestUrl(hermesPriceIds: string[]): string {
  const params = new URLSearchParams();
  for (const id of hermesPriceIds) {
    params.append("ids[]", normalizeId(id));
  }
  return `${HERMES_LATEST_URL}?${params.toString()}`;
}

export function buildDefiLlamaPriceUrl(llamaCoinIds: string[]): string {
  return `${DEFILLAMA_CURRENT_URL}/${llamaCoinIds.join(",")}`;
}

/**
 * Computes USD price using Hermes' dynamic exponent (`price * 10 ** expo`).
 * Never hardcodes 1e-8.
 */
export function parseHermesPrice(
  priceRaw: string | number,
  expo: number,
): number | null {
  const priceNum = Number(priceRaw);
  if (!Number.isFinite(priceNum) || !Number.isFinite(expo)) return null;
  const usd = priceNum * 10 ** expo;
  if (!Number.isFinite(usd) || usd <= 0) return null;
  return usd;
}

/**
 * Fetches USD spot prices for all unique Entropy native gas tokens:
 * 1. Batched DeFiLlama request (primary; free, no API key required)
 * 2. Batched Pyth Hermes v2 fallback (`price * 10 ** expo`) when DeFiLlama misses
 *    a token or `preferHermes` is enabled (supports optional Bearer `hermesApiKey`)
 * 3. Optional cached price fallback if both upstream sources fail
 */
export async function fetchEntropyPrices(
  options: FetchEntropyPricesOptions = {},
): Promise<EntropyPriceFetchResult> {
  const feeds = options.feeds ?? getUniqueEntropyPriceFeeds();
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const now = options.now ?? Date.now();
  const hermesApiKey =
    options.hermesApiKey ??
    (typeof process !== "undefined" ? process.env?.PYTH_HERMES_API_KEY : undefined);
  const preferHermes = Boolean(options.preferHermes);
  const prices: EntropyPriceMap = {};
  const errors: string[] = [];

  if (feeds.length === 0) {
    return { prices, errors };
  }

  async function fetchFromHermes(targetFeeds: PriceFeedSpec[]): Promise<void> {
    if (targetFeeds.length === 0) return;
    const idToSymbols = new Map<string, string[]>();
    for (const feed of targetFeeds) {
      if (!feed.hermesPriceId) continue;
      const key = normalizeId(feed.hermesPriceId);
      const list = idToSymbols.get(key) ?? [];
      list.push(feed.nativeSymbol);
      idToSymbols.set(key, list);
    }
    if (idToSymbols.size === 0) return;

    const headers: Record<string, string> = { Accept: "application/json" };
    if (hermesApiKey && hermesApiKey.trim().length > 0) {
      headers.Authorization = `Bearer ${hermesApiKey.trim()}`;
    }

    try {
      const res = await fetcher(
        buildHermesLatestUrl([...idToSymbols.keys()]),
        {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (!res.ok) {
        throw new Error(`Hermes HTTP ${res.status}`);
      }
      const data = (await res.json()) as HermesLatestResponse;
      for (const item of data.parsed ?? []) {
        if (!item?.id || !item.price) continue;
        const key = normalizeId(item.id);
        const symbols = idToSymbols.get(key);
        if (
          !symbols ||
          item.price.price === undefined ||
          item.price.expo === undefined
        ) {
          continue;
        }
        const usd = parseHermesPrice(item.price.price, item.price.expo);
        if (usd === null) continue;
        const updatedAt =
          typeof item.price.publish_time === "number"
            ? item.price.publish_time * 1_000
            : now;
        for (const sym of symbols) {
          prices[sym] = { usd, source: "hermes", updatedAt };
        }
      }
    } catch (err) {
      errors.push(
        `Hermes fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async function fetchFromDefiLlama(
    targetFeeds: PriceFeedSpec[],
  ): Promise<void> {
    if (targetFeeds.length === 0) return;
    const llamaIds = [
      ...new Set(targetFeeds.map((f) => f.llamaCoinId).filter(Boolean)),
    ];
    if (llamaIds.length === 0) return;

    try {
      const res = await fetcher(buildDefiLlamaPriceUrl(llamaIds), {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`DeFiLlama HTTP ${res.status}`);
      }
      const data = (await res.json()) as DefiLlamaResponse;
      const coins = data.coins ?? {};
      for (const feed of targetFeeds) {
        const entry = coins[feed.llamaCoinId];
        const usd = Number(entry?.price);
        if (Number.isFinite(usd) && usd > 0) {
          prices[feed.nativeSymbol] = {
            usd,
            source: "defillama",
            updatedAt:
              typeof entry?.timestamp === "number"
                ? entry.timestamp * 1_000
                : now,
          };
        }
      }
    } catch (err) {
      errors.push(
        `DeFiLlama fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (preferHermes) {
    await fetchFromHermes(feeds);
    const missing = feeds.filter((f) => !(f.nativeSymbol in prices));
    await fetchFromDefiLlama(missing);
  } else {
    // Primary: DeFiLlama (free, no 401 on public Hermes v2)
    await fetchFromDefiLlama(feeds);
    const missing = feeds.filter((f) => !(f.nativeSymbol in prices));
    if (missing.length > 0) {
      await fetchFromHermes(missing);
    }
  }

  // Final fallback: cached prices for anything still missing
  if (options.cachedPrices) {
    for (const feed of feeds) {
      if (feed.nativeSymbol in prices) continue;
      const cached = options.cachedPrices[feed.nativeSymbol];
      if (cached && Number.isFinite(cached.usd) && cached.usd > 0) {
        prices[feed.nativeSymbol] = {
          usd: cached.usd,
          source: "cached",
          updatedAt: cached.updatedAt,
        };
      }
    }
  }

  return { prices, errors };
}
