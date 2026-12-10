import { KNOWN_TOKENS, PYTH_MINT } from "./constants";
import type { DiscoveredPool } from "./types";

const DEXSCREENER_PAIRS_URL = `https://api.dexscreener.com/token-pairs/v1/solana/${PYTH_MINT}`;
const MAX_TRACKED_POOLS = 15;
const MIN_LIQUIDITY_USD = 500;
const MIN_VOLUME_24H_USD = 50;

interface DexScreenerPair {
  chainId?: string;
  dexId?: string;
  labels?: string[];
  pairAddress?: string;
  baseToken?: { address?: string; symbol?: string };
  quoteToken?: { address?: string; symbol?: string };
  liquidity?: { usd?: number };
  volume?: { h24?: number };
}

const DEX_DISPLAY_NAMES: Record<string, string> = {
  orca: "Orca",
  raydium: "Raydium",
  meteora: "Meteora",
  phoenix: "Phoenix",
  pumpswap: "PumpSwap",
  lifinity: "Lifinity",
};

function normalizeDexAndType(dexId?: string, labels?: string[]): { dex: string; poolType: string } {
  const key = (dexId ?? "").toLowerCase();
  const dex = DEX_DISPLAY_NAMES[key] ?? (dexId ? dexId[0].toUpperCase() + dexId.slice(1) : "Solana DEX");
  const rawLabel = labels?.[0];
  if (!rawLabel) {
    return { dex, poolType: key === "raydium" ? "AMM" : "Pool" };
  }
  if (rawLabel.toLowerCase() === "wp") {
    return { dex, poolType: "Whirlpool" };
  }
  return { dex, poolType: rawLabel };
}

function normalizeSymbol(address: string, rawSymbol?: string): string {
  const known = KNOWN_TOKENS[address];
  if (known) return known.symbol;
  if (rawSymbol && rawSymbol.trim().length > 0) return rawSymbol.trim();
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function parseDexScreenerPythPools(payload: unknown): Omit<DiscoveredPool, "pythVaults">[] {
  if (!Array.isArray(payload)) {
    throw new Error("Unexpected DexScreener pairs payload");
  }

  const byAddress = new Map<string, Omit<DiscoveredPool, "pythVaults"> & { score: number }>();

  for (const item of payload as DexScreenerPair[]) {
    if (!item || typeof item !== "object") continue;
    if (item.chainId && item.chainId !== "solana") continue;
    if (typeof item.pairAddress !== "string" || !item.pairAddress) continue;

    const baseAddr = item.baseToken?.address;
    const quoteAddr = item.quoteToken?.address;
    if (baseAddr !== PYTH_MINT && quoteAddr !== PYTH_MINT) continue;

    const counterToken = baseAddr === PYTH_MINT ? item.quoteToken : item.baseToken;
    const quoteMint = counterToken?.address;
    if (!quoteMint || quoteMint === PYTH_MINT) continue;

    const liquidityUsd = Number(item.liquidity?.usd ?? 0);
    const volume24hUsd = Number(item.volume?.h24 ?? 0);
    if (!Number.isFinite(liquidityUsd) || !Number.isFinite(volume24hUsd)) continue;
    if (liquidityUsd < MIN_LIQUIDITY_USD && volume24hUsd < MIN_VOLUME_24H_USD) continue;

    const { dex, poolType } = normalizeDexAndType(item.dexId, item.labels);
    const score = volume24hUsd * 10 + liquidityUsd;
    const existing = byAddress.get(item.pairAddress);
    if (!existing || score > existing.score) {
      byAddress.set(item.pairAddress, {
        poolAddress: item.pairAddress,
        dex,
        poolType,
        quoteMint,
        quoteSymbol: normalizeSymbol(quoteMint, counterToken?.symbol),
        liquidityUsd,
        volume24hUsd,
        score,
      });
    }
  }

  return [...byAddress.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_TRACKED_POOLS)
    .map(({ score: _score, ...pool }) => pool);
}

export async function fetchDexScreenerPythPools(
  fetcher: typeof fetch = fetch,
): Promise<Omit<DiscoveredPool, "pythVaults">[]> {
  const response = await fetcher(DEXSCREENER_PAIRS_URL, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`DexScreener HTTP ${response.status}`);
  }
  const json = await response.json();
  return parseDexScreenerPythPools(json);
}

export async function resolvePoolPythVaults(
  rpcEndpoint: string,
  poolAddress: string,
  fetcher: typeof fetch = fetch,
): Promise<string[]> {
  try {
    const response = await fetcher(rpcEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTokenAccountsByOwner",
        params: [poolAddress, { mint: PYTH_MINT }, { encoding: "jsonParsed" }],
      }),
    });
    if (!response.ok) return [];
    const body = (await response.json()) as {
      result?: { value?: Array<{ pubkey?: string }> };
    };
    const vaults = body?.result?.value
      ?.map((entry) => entry.pubkey)
      .filter((pubkey): pubkey is string => typeof pubkey === "string" && pubkey.length > 0);
    return vaults ? [...new Set(vaults)] : [];
  } catch {
    return [];
  }
}
