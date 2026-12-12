import {
  DEX_PROGRAMS,
  KNOWN_TOKENS,
  METEORA_DYNAMIC_VAULT_PROGRAM,
  PYTH_DECIMALS,
  PYTH_MINT,
  rawToDecimal,
} from "./constants";
import { postRpcJson } from "./rpc";
import type { DiscoveredPool } from "./types";

const DEXSCREENER_PAIRS_URL = `https://api.dexscreener.com/token-pairs/v1/solana/${PYTH_MINT}`;
const GECKOTERMINAL_POOLS_BASE_URL = `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${PYTH_MINT}/pools`;

export const MAX_TRACKED_POOLS = 30;
const MIN_VOLUME_24H_USD = 50;
const MIN_LIQUIDITY_ENTER_USD = 2_000;
const MIN_TXNS_24H_ENTER = 5;
const RPC_MULTI_ACCOUNT_CHUNK = 100;

interface DexScreenerPair {
  chainId?: string;
  dexId?: string;
  labels?: string[];
  pairAddress?: string;
  baseToken?: { address?: string; symbol?: string };
  quoteToken?: { address?: string; symbol?: string };
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
}

interface GeckoTerminalPoolItem {
  id?: string;
  type?: string;
  attributes?: {
    name?: string;
    address?: string;
    reserve_in_usd?: string | number | null;
    volume_usd?: { h24?: string | number | null } | null;
    transactions?: {
      h24?: { buys?: number | string | null; sells?: number | string | null } | null;
    } | null;
  };
  relationships?: {
    base_token?: { data?: { id?: string } | null };
    quote_token?: { data?: { id?: string } | null };
    dex?: { data?: { id?: string } | null };
  };
}

interface GeckoTerminalIncludedItem {
  id?: string;
  type?: string;
  attributes?: {
    address?: string;
    symbol?: string;
  };
}

interface GeckoTerminalPayload {
  data?: unknown;
  included?: unknown;
}

const DEX_DISPLAY_NAMES: Record<string, string> = {
  orca: "Orca",
  raydium: "Raydium",
  meteora: "Meteora",
  phoenix: "Phoenix",
  pumpswap: "PumpSwap",
  lifinity: "Lifinity",
  saros: "Saros",
  stabble: "Stabble",
  manifest: "Manifest",
  openbook: "OpenBook",
  solfi: "SolFi",
  zerofi: "ZeroFi",
  humidifi: "HumidiFi",
  goonfi: "GoonFi",
  tessera: "Tessera",
  obric: "Obric",
  bisonfi: "BisonFi",
  pancakeswap: "PancakeSwap",
  byreal: "Byreal",
  scorch: "Scorch",
};

const SINGLE_LABEL_DEXES = new Set<string>([
  "phoenix",
  "pumpswap",
  "lifinity",
  "stabble",
  "manifest",
  "zerofi",
  "humidifi",
  "goonfi",
  "tessera",
  "obric",
  "bisonfi",
  "scorch",
]);

function normalizeDexAndType(
  dexId?: string,
  labels?: string[],
): { dex: string; poolType: string } {
  const key = (dexId ?? "").toLowerCase().trim();
  const rawLabel = labels?.[0]?.trim();
  const labelKey = (rawLabel ?? "").toLowerCase();

  // Handle hyphenated GeckoTerminal DEX slugs cleanly.
  if (key === "orca" || key === "orca-whirlpool" || key === "orca_whirlpool") {
    if (!labelKey || labelKey === "wp" || labelKey === "whirlpool") {
      return { dex: "Orca", poolType: "Whirlpool" };
    }
    return { dex: "Orca", poolType: rawLabel! };
  }

  if (key === "raydium-clmm" || key === "raydium_clmm") {
    return { dex: "Raydium", poolType: "CLMM" };
  }
  if (key === "raydium-cp" || key === "raydium-cpmm" || key === "raydium_cpmm") {
    return { dex: "Raydium", poolType: "CPMM" };
  }
  if (key === "raydium-launchlab" || key === "raydium_launchlab") {
    return { dex: "Raydium", poolType: "LaunchLab" };
  }
  if (key === "raydium" || key === "raydium-amm") {
    if (!labelKey || labelKey === "amm" || labelKey === "v4") {
      return { dex: "Raydium", poolType: "AMM" };
    }
    if (labelKey === "clmm") return { dex: "Raydium", poolType: "CLMM" };
    if (labelKey === "cpmm") return { dex: "Raydium", poolType: "CPMM" };
    if (labelKey === "launchlab") return { dex: "Raydium", poolType: "LaunchLab" };
    return { dex: "Raydium", poolType: rawLabel! };
  }

  if (key === "meteora-dlmm" || key === "meteora_dlmm") {
    return { dex: "Meteora", poolType: "DLMM" };
  }
  if (
    key === "meteora-damm-v2" ||
    key === "meteora-damm2" ||
    key === "meteora-dyn2" ||
    key === "meteora_damm_v2"
  ) {
    return { dex: "Meteora", poolType: "DAMM v2" };
  }
  if (key === "meteora-dyn" || key === "meteora-damm" || key === "meteora-pools") {
    return { dex: "Meteora", poolType: "Pools" };
  }
  if (key === "meteora") {
    if (!labelKey || labelKey === "dyn" || labelKey === "pools") {
      return { dex: "Meteora", poolType: "Pools" };
    }
    if (labelKey === "dyn2" || labelKey === "damm v2" || labelKey === "damm2") {
      return { dex: "Meteora", poolType: "DAMM v2" };
    }
    if (labelKey === "dlmm") return { dex: "Meteora", poolType: "DLMM" };
    return { dex: "Meteora", poolType: rawLabel! };
  }

  if (key === "saros-dlmm") {
    return { dex: "Saros", poolType: "DLMM" };
  }
  if (key === "saros") {
    if (labelKey === "dlmm") return { dex: "Saros", poolType: "DLMM" };
    if (!labelKey || labelKey === "pool") return { dex: "Saros", poolType: "" };
    return { dex: "Saros", poolType: rawLabel! };
  }

  if (key === "solfi-v2") {
    return { dex: "SolFi", poolType: "v2" };
  }
  if (key === "solfi") {
    if (labelKey === "v2") return { dex: "SolFi", poolType: "v2" };
    if (!labelKey || labelKey === "pool") return { dex: "SolFi", poolType: "" };
    return { dex: "SolFi", poolType: rawLabel! };
  }

  if (key === "openbook" || key === "openbookv2" || key === "openbook-v2") {
    return { dex: "OpenBook", poolType: "v2" };
  }

  if (key.startsWith("pancakeswap")) {
    return { dex: "PancakeSwap", poolType: rawLabel || "CLMM" };
  }

  if (key.startsWith("byreal")) {
    return { dex: "Byreal", poolType: rawLabel || "CLMM" };
  }

  if (key === "lifinity-v2") {
    return { dex: "Lifinity", poolType: "" };
  }

  const dex =
    DEX_DISPLAY_NAMES[key] ??
    (dexId ? dexId[0].toUpperCase() + dexId.slice(1) : "Solana DEX");

  if (SINGLE_LABEL_DEXES.has(key)) {
    if (!labelKey || labelKey === "pool") return { dex, poolType: "" };
    return { dex, poolType: rawLabel! };
  }

  if (!rawLabel) {
    return { dex, poolType: "Pool" };
  }
  if (labelKey === "wp") {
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

function stripSolanaPrefix(id?: string | null): string {
  if (typeof id !== "string") return "";
  return id.startsWith("solana_") ? id.slice("solana_".length) : id;
}

function extractCounterSymbolFromPairName(
  pairName: string | undefined,
  pythIsBase: boolean,
): string | undefined {
  if (!pairName || !pairName.includes("/")) return undefined;
  const parts = pairName.split("/").map((part) => part.trim());
  if (parts.length < 2) return undefined;
  const candidate = pythIsBase ? parts[1] : parts[0];
  // Strip trailing fee tier annotations like "SOL 0.05%" or "USDC 0.3%".
  const cleaned = candidate.replace(/\s+\d+(?:\.\d+)?%.*$/, "").trim();
  if (!cleaned || cleaned.toUpperCase() === "PYTH") return undefined;
  return cleaned;
}

function computePoolScore(pool: { volume24hUsd: number; liquidityUsd: number }): number {
  return pool.volume24hUsd * 100 + pool.liquidityUsd;
}

function passesPoolEnterFilter(pool: {
  volume24hUsd: number;
  liquidityUsd: number;
  txns24h?: number;
}): boolean {
  if (pool.volume24hUsd >= MIN_VOLUME_24H_USD) return true;
  if (pool.liquidityUsd >= MIN_LIQUIDITY_ENTER_USD) {
    // Graceful fallback when a source or fixture omits txns24h.
    return pool.txns24h === undefined || pool.txns24h >= MIN_TXNS_24H_ENTER;
  }
  return false;
}

type PoolCandidate = Omit<DiscoveredPool, "pythVaults">;

function isGenericPoolType(poolType: string): boolean {
  return (
    poolType === "" ||
    poolType === "Pool" ||
    poolType === "Pools" ||
    poolType === "AMM"
  );
}

function mergePoolCandidates(candidates: PoolCandidate[]): PoolCandidate[] {
  const byAddress = new Map<string, PoolCandidate>();

  for (const candidate of candidates) {
    const existing = byAddress.get(candidate.poolAddress);
    if (!existing) {
      byAddress.set(candidate.poolAddress, { ...candidate });
      continue;
    }

    const volume24hUsd = Math.max(existing.volume24hUsd, candidate.volume24hUsd);
    const liquidityUsd = Math.max(existing.liquidityUsd, candidate.liquidityUsd);
    const txns24h =
      existing.txns24h !== undefined && candidate.txns24h !== undefined
        ? Math.max(existing.txns24h, candidate.txns24h)
        : existing.txns24h ?? candidate.txns24h;

    const preferCandidateMeta =
      (candidate.dex !== "Solana DEX" &&
        isGenericPoolType(existing.poolType) &&
        !isGenericPoolType(candidate.poolType)) ||
      (existing.dex === "Solana DEX" && candidate.dex !== "Solana DEX");

    const dex = preferCandidateMeta ? candidate.dex : existing.dex;
    const poolType = preferCandidateMeta ? candidate.poolType : existing.poolType;

    const existingTruncated = existing.quoteSymbol.includes("…");
    const candidateTruncated = candidate.quoteSymbol.includes("…");
    const quoteSymbol =
      existingTruncated && !candidateTruncated ? candidate.quoteSymbol : existing.quoteSymbol;

    byAddress.set(candidate.poolAddress, {
      poolAddress: existing.poolAddress,
      dex,
      poolType,
      quoteMint: existing.quoteMint,
      quoteSymbol,
      liquidityUsd,
      volume24hUsd,
      ...(txns24h !== undefined ? { txns24h } : {}),
    });
  }

  return [...byAddress.values()]
    .filter(passesPoolEnterFilter)
    .sort((a, b) => computePoolScore(b) - computePoolScore(a))
    .slice(0, MAX_TRACKED_POOLS);
}

function parseDexScreenerCandidates(payload: unknown): PoolCandidate[] {
  if (!Array.isArray(payload)) {
    throw new Error("Unexpected DexScreener pairs payload");
  }

  const out: PoolCandidate[] = [];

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

    let txns24h: number | undefined;
    if (item.txns?.h24 && (item.txns.h24.buys !== undefined || item.txns.h24.sells !== undefined)) {
      const buys = Number(item.txns.h24.buys ?? 0);
      const sells = Number(item.txns.h24.sells ?? 0);
      if (Number.isFinite(buys) && Number.isFinite(sells)) {
        txns24h = buys + sells;
      }
    }

    const { dex, poolType } = normalizeDexAndType(item.dexId, item.labels);
    out.push({
      poolAddress: item.pairAddress,
      dex,
      poolType,
      quoteMint,
      quoteSymbol: normalizeSymbol(quoteMint, counterToken?.symbol),
      liquidityUsd,
      volume24hUsd,
      ...(txns24h !== undefined ? { txns24h } : {}),
    });
  }

  return out;
}

function parseGeckoTerminalCandidates(payload: unknown): PoolCandidate[] {
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as GeckoTerminalPayload).data)
  ) {
    throw new Error("Unexpected GeckoTerminal pools payload");
  }

  const typed = payload as GeckoTerminalPayload;
  const tokenSymbolByMint = new Map<string, string>();
  if (Array.isArray(typed.included)) {
    for (const item of typed.included as GeckoTerminalIncludedItem[]) {
      if (!item || typeof item !== "object" || item.type !== "token") continue;
      const addr = item.attributes?.address || stripSolanaPrefix(item.id);
      const sym = item.attributes?.symbol?.trim();
      if (addr && sym) {
        tokenSymbolByMint.set(addr, sym);
      }
    }
  }

  const out: PoolCandidate[] = [];
  for (const item of typed.data as GeckoTerminalPoolItem[]) {
    if (!item || typeof item !== "object") continue;
    const poolAddress = item.attributes?.address?.trim() || stripSolanaPrefix(item.id);
    if (!poolAddress) continue;

    const baseAddr = stripSolanaPrefix(item.relationships?.base_token?.data?.id);
    const quoteAddr = stripSolanaPrefix(item.relationships?.quote_token?.data?.id);
    if (baseAddr !== PYTH_MINT && quoteAddr !== PYTH_MINT) continue;

    const pythIsBase = baseAddr === PYTH_MINT;
    const quoteMint = pythIsBase ? quoteAddr : baseAddr;
    if (!quoteMint || quoteMint === PYTH_MINT) continue;

    const liquidityUsd = Number(item.attributes?.reserve_in_usd ?? 0);
    const volume24hUsd = Number(item.attributes?.volume_usd?.h24 ?? 0);
    if (!Number.isFinite(liquidityUsd) || !Number.isFinite(volume24hUsd)) continue;

    let txns24h: number | undefined;
    const h24 = item.attributes?.transactions?.h24;
    if (h24 && (h24.buys !== undefined || h24.sells !== undefined)) {
      const buys = Number(h24.buys ?? 0);
      const sells = Number(h24.sells ?? 0);
      if (Number.isFinite(buys) && Number.isFinite(sells)) {
        txns24h = buys + sells;
      }
    }

    const dexSlug = item.relationships?.dex?.data?.id ?? undefined;
    const { dex, poolType } = normalizeDexAndType(dexSlug);
    const rawSymbol =
      tokenSymbolByMint.get(quoteMint) ??
      extractCounterSymbolFromPairName(item.attributes?.name, pythIsBase);

    out.push({
      poolAddress,
      dex,
      poolType,
      quoteMint,
      quoteSymbol: normalizeSymbol(quoteMint, rawSymbol),
      liquidityUsd,
      volume24hUsd,
      ...(txns24h !== undefined ? { txns24h } : {}),
    });
  }

  return out;
}

export function parseDexScreenerPythPools(payload: unknown): Omit<DiscoveredPool, "pythVaults">[] {
  return mergePoolCandidates(parseDexScreenerCandidates(payload));
}

export function parseGeckoTerminalPythPools(payload: unknown): Omit<DiscoveredPool, "pythVaults">[] {
  return mergePoolCandidates(parseGeckoTerminalCandidates(payload));
}

async function fetchDexScreenerRaw(fetcher: typeof fetch): Promise<PoolCandidate[]> {
  const response = await fetcher(DEXSCREENER_PAIRS_URL, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`DexScreener HTTP ${response.status}`);
  }
  const json = await response.json();
  return parseDexScreenerCandidates(json);
}

async function fetchGeckoTerminalPageRaw(
  page: number,
  fetcher: typeof fetch,
): Promise<PoolCandidate[]> {
  const response = await fetcher(`${GECKOTERMINAL_POOLS_BASE_URL}?page=${page}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`GeckoTerminal page ${page} HTTP ${response.status}`);
  }
  const json = await response.json();
  return parseGeckoTerminalCandidates(json);
}

export async function fetchDexScreenerPythPools(
  fetcher: typeof fetch = fetch,
): Promise<Omit<DiscoveredPool, "pythVaults">[]> {
  const raw = await fetchDexScreenerRaw(fetcher);
  return mergePoolCandidates(raw);
}

/**
 * Fetches PYTH Solana pools from GeckoTerminal (pages 1 & 2) and DexScreener,
 * unions & deduplicates by `poolAddress` taking max volume/liquidity/txns24h,
 * applies the enter filter, sorts by volume-weighted score, and caps to top 30.
 * Tolerates failure of one source as long as the other succeeds.
 */
export async function fetchMultiSourcePythPools(
  fetcher: typeof fetch = fetch,
): Promise<Omit<DiscoveredPool, "pythVaults">[]> {
  const [gtPage1Res, gtPage2Res, dsRes] = await Promise.allSettled([
    fetchGeckoTerminalPageRaw(1, fetcher),
    fetchGeckoTerminalPageRaw(2, fetcher),
    fetchDexScreenerRaw(fetcher),
  ]);

  const candidates: PoolCandidate[] = [];
  let gtSucceeded = false;
  let dsSucceeded = false;
  const errors: string[] = [];

  if (gtPage1Res.status === "fulfilled") {
    gtSucceeded = true;
    candidates.push(...gtPage1Res.value);
  } else {
    errors.push(`GeckoTerminal p1: ${String(gtPage1Res.reason)}`);
  }

  if (gtPage2Res.status === "fulfilled") {
    gtSucceeded = true;
    candidates.push(...gtPage2Res.value);
  } else {
    errors.push(`GeckoTerminal p2: ${String(gtPage2Res.reason)}`);
  }

  if (dsRes.status === "fulfilled") {
    dsSucceeded = true;
    candidates.push(...dsRes.value);
  } else {
    errors.push(`DexScreener: ${String(dsRes.reason)}`);
  }

  if (!gtSucceeded && !dsSucceeded) {
    throw new Error(`All pool discovery sources failed (${errors.join("; ")})`);
  }

  return mergePoolCandidates(candidates);
}

// --- Pure-JS Base64 & Base58 (zero Node Buffer / external deps for Convex V8) ---

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros++;
  }
  const digits: number[] = [0];
  for (let i = leadingZeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let result = "1".repeat(leadingZeros);
  if (leadingZeros < bytes.length) {
    for (let i = digits.length - 1; i >= 0; i--) {
      result += BASE58_ALPHABET[digits[i]];
    }
  }
  return result;
}

function decodeBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function readPubkeyAt(data: Uint8Array, offset: number): string | null {
  if (offset < 0 || offset + 32 > data.length) return null;
  return encodeBase58(data.subarray(offset, offset + 32));
}

// --- Verified 7-DEX + Meteora Dynamic Vault fixed byte layouts (#38) ---

interface PoolVaultLayout {
  minSize: number;
  mintA: number;
  mintB: number;
  vaultA: number;
  vaultB: number;
  isDynamicVault?: boolean;
}

/**
 * Authoritative on-chain DEX / poolType labels keyed by pool account owner
 * program ID. Kept aligned with `DEX_PROGRAMS` so `[dex, poolType].join(" ")`
 * matches classifier venue labels.
 */
export const ON_CHAIN_DEX_POOL_LABELS: Record<
  string,
  { dex: string; poolType: string }
> = {
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: { dex: "Orca", poolType: "Whirlpool" },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { dex: "Raydium", poolType: "CLMM" },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { dex: "Raydium", poolType: "CPMM" },
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": { dex: "Raydium", poolType: "AMM" },
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: { dex: "Raydium", poolType: "LaunchLab" },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { dex: "Meteora", poolType: "DLMM" },
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: { dex: "Meteora", poolType: "Pools" },
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: { dex: "Meteora", poolType: "DAMM v2" },
};

/**
 * Resolves the authoritative `{ dex, poolType }` label from an on-chain pool
 * account's owner program ID. Returns `null` when the program is unrecognized
 * so callers preserve discovery metadata.
 */
export function resolveDexAndPoolTypeFromOwnerProgram(
  ownerProgram: string | undefined,
): { dex: string; poolType: string } | null {
  if (!ownerProgram) return null;
  const direct = ON_CHAIN_DEX_POOL_LABELS[ownerProgram];
  if (direct) return direct;
  const programLabel = DEX_PROGRAMS[ownerProgram];
  if (!programLabel) return null;
  const spaceIdx = programLabel.indexOf(" ");
  if (spaceIdx === -1) {
    return { dex: programLabel, poolType: "" };
  }
  return {
    dex: programLabel.slice(0, spaceIdx),
    poolType: programLabel.slice(spaceIdx + 1),
  };
}

const POOL_VAULT_LAYOUTS: Record<string, PoolVaultLayout> = {
  // Orca Whirlpool (653B)
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: {
    minSize: 653,
    mintA: 101,
    mintB: 181,
    vaultA: 133,
    vaultB: 213,
  },
  // Raydium CLMM (1544B) — excludes PYTH reward vault
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: {
    minSize: 1544,
    mintA: 73,
    mintB: 105,
    vaultA: 137,
    vaultB: 169,
  },
  // Raydium CPMM (637B)
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: {
    minSize: 637,
    mintA: 168,
    mintB: 200,
    vaultA: 72,
    vaultB: 104,
  },
  // Raydium AMM V4 (752B)
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": {
    minSize: 752,
    mintA: 400,
    mintB: 432,
    vaultA: 336,
    vaultB: 368,
  },
  // Meteora DLMM (904B)
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: {
    minSize: 904,
    mintA: 88,
    mintB: 120,
    vaultA: 152,
    vaultB: 184,
  },
  // Meteora DYN / Pools (944B) -> points to Dynamic Vault PDA (aVault/bVault)
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: {
    minSize: 944,
    mintA: 40,
    mintB: 72,
    vaultA: 104,
    vaultB: 136,
    isDynamicVault: true,
  },
  // Meteora DAMM v2 (1112B)
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: {
    minSize: 1112,
    mintA: 168,
    mintB: 200,
    vaultA: 232,
    vaultB: 264,
  },
};

const METEORA_DYN_VAULT_PDA_MIN_SIZE = 1232;
const METEORA_DYN_VAULT_TOKEN_VAULT_OFFSET = 19;
const METEORA_DYN_VAULT_MINT_OFFSET = 83;

/**
 * Decodes the PYTH SPL vault address (or Meteora Dynamic Vault PDA) from raw
 * pool account bytes across all 7 verified Solana DEX pool layouts (and
 * Meteora Dynamic Vault PDAs). Pure JS — runs natively in Convex V8.
 */
export function decodePoolPythVaultFromAccountData(
  ownerProgram: string,
  dataBytes: Uint8Array,
): { vaultAddress?: string; dynamicVaultPda?: string } | null {
  if (ownerProgram === METEORA_DYNAMIC_VAULT_PROGRAM) {
    if (dataBytes.length < METEORA_DYN_VAULT_PDA_MIN_SIZE) return null;
    const mint = readPubkeyAt(dataBytes, METEORA_DYN_VAULT_MINT_OFFSET);
    if (mint !== PYTH_MINT) return null;
    const tokenVault = readPubkeyAt(dataBytes, METEORA_DYN_VAULT_TOKEN_VAULT_OFFSET);
    return tokenVault ? { vaultAddress: tokenVault } : null;
  }

  const layout = POOL_VAULT_LAYOUTS[ownerProgram];
  if (!layout || dataBytes.length < layout.minSize) return null;

  const mintA = readPubkeyAt(dataBytes, layout.mintA);
  const mintB = readPubkeyAt(dataBytes, layout.mintB);

  let targetOffset: number | null = null;
  if (mintA === PYTH_MINT) {
    targetOffset = layout.vaultA;
  } else if (mintB === PYTH_MINT) {
    targetOffset = layout.vaultB;
  } else {
    return null;
  }

  const targetPubkey = readPubkeyAt(dataBytes, targetOffset);
  if (!targetPubkey) return null;

  return layout.isDynamicVault
    ? { dynamicVaultPda: targetPubkey }
    : { vaultAddress: targetPubkey };
}

export async function resolvePoolPythVaults(
  rpcEndpoint: string,
  poolAddress: string,
  fetcher: typeof fetch = fetch,
  options?: { baseDelayMs?: number },
): Promise<string[]> {
  try {
    const body = (await postRpcJson(
      rpcEndpoint,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "getTokenAccountsByOwner",
        params: [poolAddress, { mint: PYTH_MINT }, { encoding: "jsonParsed" }],
      },
      fetcher,
      15_000,
      options?.baseDelayMs !== undefined ? { baseDelayMs: options.baseDelayMs } : undefined,
    )) as {
      result?: { value?: Array<{ pubkey?: string }> };
      error?: { code?: number; message?: string };
    };
    if (body?.error) return [];
    const vaults = body?.result?.value
      ?.map((entry) => entry.pubkey)
      .filter((pubkey): pubkey is string => typeof pubkey === "string" && pubkey.length > 0);
    return vaults ? [...new Set(vaults)] : [];
  } catch {
    return [];
  }
}

interface RawBase64AccountValue {
  owner?: string;
  data?: [string, string] | string;
}

interface RawParsedVaultAccountValue {
  data?: {
    parsed?: {
      info?: {
        mint?: string;
        tokenAmount?: {
          amount?: string;
          decimals?: number;
          uiAmount?: number | null;
          uiAmountString?: string;
        };
      };
    };
  };
}

function extractBase64Data(value: RawBase64AccountValue | null | undefined): string | null {
  if (!value?.data) return null;
  if (Array.isArray(value.data)) {
    return typeof value.data[0] === "string" ? value.data[0] : null;
  }
  return typeof value.data === "string" ? value.data : null;
}

async function fetchMultipleAccountsChunked<T>(
  endpoint: string,
  addresses: string[],
  encoding: "base64" | "jsonParsed",
  fetcher: typeof fetch,
  options?: { baseDelayMs?: number },
): Promise<Map<string, T | null>> {
  const results = new Map<string, T | null>();
  for (let offset = 0; offset < addresses.length; offset += RPC_MULTI_ACCOUNT_CHUNK) {
    const chunk = addresses.slice(offset, offset + RPC_MULTI_ACCOUNT_CHUNK);
    const envelope = (await postRpcJson(
      endpoint,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "getMultipleAccounts",
        params: [chunk, { encoding }],
      },
      fetcher,
      20_000,
      options?.baseDelayMs !== undefined ? { baseDelayMs: options.baseDelayMs } : undefined,
    )) as {
      result?: { value?: Array<T | null> };
      error?: { code?: number; message?: string };
    };
    if (envelope?.error || !Array.isArray(envelope?.result?.value)) {
      throw new Error(
        `getMultipleAccounts(${encoding}) failed: ${envelope?.error?.message ?? "unexpected payload"}`,
      );
    }
    const values = envelope.result.value;
    for (let i = 0; i < chunk.length; i++) {
      results.set(chunk[i], values[i] ?? null);
    }
  }
  return results;
}

function extractParsedVaultBalance(value: RawParsedVaultAccountValue | null | undefined): {
  valid: boolean;
  balance: number | null;
} {
  const info = value?.data?.parsed?.info;
  if (!info || info.mint !== PYTH_MINT) {
    return { valid: false, balance: null };
  }
  const tokenAmount = info.tokenAmount;
  if (!tokenAmount) return { valid: true, balance: null };
  if (typeof tokenAmount.uiAmount === "number" && Number.isFinite(tokenAmount.uiAmount)) {
    return { valid: true, balance: tokenAmount.uiAmount };
  }
  if (typeof tokenAmount.uiAmountString === "string") {
    const parsed = Number(tokenAmount.uiAmountString);
    if (Number.isFinite(parsed)) {
      return { valid: true, balance: parsed };
    }
  }
  if (typeof tokenAmount.amount === "string" && /^\d+$/.test(tokenAmount.amount)) {
    const decimals =
      typeof tokenAmount.decimals === "number" && Number.isFinite(tokenAmount.decimals)
        ? tokenAmount.decimals
        : PYTH_DECIMALS;
    return { valid: true, balance: rawToDecimal(tokenAmount.amount, decimals) };
  }
  return { valid: true, balance: null };
}

export interface ResolvedPoolVaults {
  vaults: string[];
  balance: number | null;
  dex?: string;
  poolType?: string;
}

/**
 * Resolves PYTH SPL vaults, live vault balances, and authoritative on-chain
 * `{ dex, poolType }` labels (derived from each pool account's on-chain
 * `owner` program) for up to 100 pools in 2–3 batched `getMultipleAccounts`
 * calls:
 * 1. `getMultipleAccounts(pools, base64)` -> authoritative owner program label
 *    + fixed-offset decode across 7 DEXes (also normalizes `dex`/`poolType` on
 *    passed-in pool objects when present)
 * 2. Optional `getMultipleAccounts(dynVaultPdas, base64)` for Meteora DYN pools
 * 3. `resolvePoolPythVaults` fallback for any pool on an unknown DEX program
 * 4. `getMultipleAccounts(vaults, jsonParsed)` to confirm `mint === PYTH_MINT`
 *    and extract live PYTH balance.
 */
export async function resolvePoolsPythVaultsBatch(
  endpoint: string,
  pools: Array<{ poolAddress: string; dex?: string; poolType?: string }>,
  fetcher: typeof fetch = fetch,
  options?: { baseDelayMs?: number },
): Promise<Map<string, ResolvedPoolVaults>> {
  const uniquePools = [
    ...new Set(
      pools
        .map((p) => p?.poolAddress?.trim())
        .filter((addr): addr is string => typeof addr === "string" && addr.length > 0),
    ),
  ];

  const output = new Map<string, ResolvedPoolVaults>();
  for (const poolAddress of uniquePools) {
    output.set(poolAddress, { vaults: [], balance: null });
  }
  if (uniquePools.length === 0) return output;

  const ownerLabelByPool = new Map<string, { dex: string; poolType: string }>();
  const candidateVaultsByPool = new Map<string, string[]>();
  const dynVaultPdaByPool = new Map<string, string>();
  const fallbackPools: string[] = [];

  // Step 1: Fetch pool state accounts (base64), derive authoritative DEX/type
  // from on-chain account owner, and decode known 7-DEX vault layouts.
  try {
    const poolAccounts = await fetchMultipleAccountsChunked<RawBase64AccountValue>(
      endpoint,
      uniquePools,
      "base64",
      fetcher,
      options,
    );

    for (const poolAddress of uniquePools) {
      const account = poolAccounts.get(poolAddress);
      const ownerLabel = resolveDexAndPoolTypeFromOwnerProgram(account?.owner);
      if (ownerLabel) {
        ownerLabelByPool.set(poolAddress, ownerLabel);
        output.set(poolAddress, {
          vaults: [],
          balance: null,
          dex: ownerLabel.dex,
          poolType: ownerLabel.poolType,
        });
      }

      const b64 = extractBase64Data(account);
      if (account?.owner && b64) {
        let decoded: { vaultAddress?: string; dynamicVaultPda?: string } | null = null;
        try {
          decoded = decodePoolPythVaultFromAccountData(account.owner, decodeBase64(b64));
        } catch {
          decoded = null;
        }
        if (decoded?.vaultAddress) {
          candidateVaultsByPool.set(poolAddress, [decoded.vaultAddress]);
          continue;
        }
        if (decoded?.dynamicVaultPda) {
          dynVaultPdaByPool.set(poolAddress, decoded.dynamicVaultPda);
          continue;
        }
      }
      fallbackPools.push(poolAddress);
    }

    // Apply authoritative on-chain DEX/poolType to passed-in pool objects so
    // discovery callers automatically persist corrected labels.
    for (const pool of pools) {
      const addr = pool?.poolAddress?.trim();
      if (!addr) continue;
      const ownerLabel = ownerLabelByPool.get(addr);
      if (!ownerLabel) continue;
      if (typeof pool.dex === "string") {
        pool.dex = ownerLabel.dex;
      }
      if (typeof pool.poolType === "string") {
        pool.poolType = ownerLabel.poolType;
      }
    }
  } catch {
    return output;
  }

  // Step 2: Resolve Meteora Dynamic Vault PDAs -> underlying PYTH SPL token vault.
  if (dynVaultPdaByPool.size > 0) {
    const uniqueDynPdas = [...new Set(dynVaultPdaByPool.values())];
    const resolvedByPda = new Map<string, string>();
    try {
      const pdaAccounts = await fetchMultipleAccountsChunked<RawBase64AccountValue>(
        endpoint,
        uniqueDynPdas,
        "base64",
        fetcher,
        options,
      );
      for (const pda of uniqueDynPdas) {
        const account = pdaAccounts.get(pda);
        const b64 = extractBase64Data(account);
        if (!b64) continue;
        try {
          const decoded = decodePoolPythVaultFromAccountData(
            account?.owner || METEORA_DYNAMIC_VAULT_PROGRAM,
            decodeBase64(b64),
          );
          if (decoded?.vaultAddress) {
            resolvedByPda.set(pda, decoded.vaultAddress);
          }
        } catch {
          // Malformed base64 falls through to fallback below.
        }
      }
    } catch {
      // Fall through: unresolved Meteora DYN pools will try fallback.
    }

    for (const [poolAddress, pda] of dynVaultPdaByPool.entries()) {
      const vault = resolvedByPda.get(pda);
      if (vault) {
        candidateVaultsByPool.set(poolAddress, [vault]);
      } else {
        fallbackPools.push(poolAddress);
      }
    }
  }

  // Step 3: Fallback for pools whose DEX program is unknown/unrecognized.
  for (const poolAddress of fallbackPools) {
    const vaults = await resolvePoolPythVaults(endpoint, poolAddress, fetcher, options);
    if (vaults.length > 0) {
      candidateVaultsByPool.set(poolAddress, vaults);
    }
  }

  // Step 4: Verify all candidate vaults in 1 batched jsonParsed getMultipleAccounts call.
  const allCandidateVaults = [
    ...new Set([...candidateVaultsByPool.values()].flat()),
  ];
  if (allCandidateVaults.length === 0) return output;

  try {
    const vaultAccounts = await fetchMultipleAccountsChunked<RawParsedVaultAccountValue>(
      endpoint,
      allCandidateVaults,
      "jsonParsed",
      fetcher,
      options,
    );

    const verifiedVaultInfo = new Map<string, { valid: boolean; balance: number | null }>();
    for (const vaultAddr of allCandidateVaults) {
      verifiedVaultInfo.set(
        vaultAddr,
        extractParsedVaultBalance(vaultAccounts.get(vaultAddr)),
      );
    }

    for (const [poolAddress, candidates] of candidateVaultsByPool.entries()) {
      const verifiedVaults: string[] = [];
      let totalBalance = 0;
      let hasBalance = false;

      for (const vaultAddr of candidates) {
        const info = verifiedVaultInfo.get(vaultAddr);
        if (!info?.valid) continue;
        verifiedVaults.push(vaultAddr);
        if (info.balance !== null) {
          totalBalance += info.balance;
          hasBalance = true;
        }
      }

      const ownerLabel = ownerLabelByPool.get(poolAddress);
      output.set(poolAddress, {
        vaults: [...new Set(verifiedVaults)],
        balance: verifiedVaults.length > 0 && hasBalance ? totalBalance : null,
        ...(ownerLabel ? { dex: ownerLabel.dex, poolType: ownerLabel.poolType } : {}),
      });
    }
  } catch {
    return output;
  }

  return output;
}
