#!/usr/bin/env node
/**
 * Reusable live benchmark & parity probe for Pyth Entropy mainnets.
 * Zero external npm dependencies; never reads .env.local or prints secrets.
 *
 * Usage:
 *   node scripts/benchmark-entropy.mjs
 *   npm run benchmark:entropy
 */

import path from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_PROVIDER = "0x52DeaA1c84233F7bb8C8A45baeDE41091c616506";
export const REGISTRY_URL =
  "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/contracts/EvmEntropyContracts.json";
export const EVM_CHAINS_URL =
  "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/chains/EvmChains.json";
export const DEFILLAMA_CURRENT_URL = "https://coins.llama.fi/prices/current";

// Intentionally excluded from default tracking / auto-discovery (matches convex/pythEntropyPrune.ts)
export const IGNORED_UPSTREAM_CHAIN_IDS = new Set([42793, 8217]);

// Mirrors DEFAULT_ENTROPY_CHAINS in lib/entropy/chains.ts
export const CHAINS = [
  {
    chainId: 33139,
    slug: "apechain",
    name: "ApeChain",
    tier: 1,
    contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://apechain.calderachain.xyz/http",
      "https://rpc.apechain.com/http",
    ],
    nativeSymbol: "APE",
    hermesPriceId:
      "0x15add95022ae13563a11992e727c91bdb6b55bc183d9d747436c80a483d8c864",
    llamaCoinId: "coingecko:apecoin",
    explorerName: "apechain",
  },
  {
    chainId: 143,
    slug: "monad",
    name: "Monad",
    tier: 1,
    contractAddresses: ["0xD458261E832415CFd3BAE5E416FdF3230ce6F134"],
    finalityLagBlocks: 10,
    defaultChunkSize: 1000,
    probeLogSpan: 100,
    publicRpcUrls: [
      "https://rpc.monad.xyz",
      "https://rpc-mainnet.monadinfra.com",
    ],
    nativeSymbol: "MON",
    hermesPriceId:
      "0x31491744e2dbf6df7fcf4ac0820d18a609b49076d45066d3568424e62f686cd1",
    llamaCoinId: "coingecko:monad",
    explorerName: "monad",
  },
  {
    chainId: 999,
    slug: "hyperevm",
    name: "HyperEVM",
    tier: 1,
    contractAddresses: ["0xfA25E653b44586dBbe27eE9d252192F0e4956683"],
    finalityLagBlocks: 5,
    defaultChunkSize: 1000,
    publicRpcUrls: [
      "https://rpc.hyperliquid.xyz/evm",
      "https://hyperliquid.drpc.org",
    ],
    nativeSymbol: "HYPE",
    hermesPriceId:
      "0x4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b",
    llamaCoinId: "coingecko:hyperliquid",
    explorerName: "hyperevm",
  },
  {
    chainId: 8453,
    slug: "base",
    name: "Base",
    tier: 1,
    contractAddresses: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://base-rpc.publicnode.com",
      "https://mainnet.base.org",
    ],
    nativeSymbol: "ETH",
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "base",
  },
  {
    chainId: 42161,
    slug: "arbitrum",
    name: "Arbitrum One",
    tier: 2,
    contractAddresses: ["0x7698E925FfC29655576D0b361D75Af579e20AdAc"],
    finalityLagBlocks: 40,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://arb1.arbitrum.io/rpc",
      "https://arbitrum-one-rpc.publicnode.com",
    ],
    nativeSymbol: "ETH",
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "arbitrum-one",
  },
  {
    chainId: 146,
    slug: "sonic",
    name: "Sonic",
    tier: 2,
    contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://sonic-rpc.publicnode.com",
      "https://rpc.soniclabs.com",
    ],
    nativeSymbol: "S",
    hermesPriceId:
      "0xf490b178d0c85683b7a0f2388b40af2e6f7c90cbe0f96b31f315f08d0e5a2d6d",
    llamaCoinId: "coingecko:sonic-3",
    explorerName: "sonic-mainnet",
  },
  {
    chainId: 2741,
    slug: "abstract",
    name: "Abstract",
    tier: 2,
    contractAddresses: ["0x5a4a369F4db5df2054994AF031b7b23949b98c0e"],
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: ["https://api.mainnet.abs.xyz"],
    nativeSymbol: "ETH",
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "abstract",
    deprecated: true,
  },
  {
    chainId: 80094,
    slug: "berachain",
    name: "Berachain",
    tier: 2,
    contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://berachain-rpc.publicnode.com",
      "https://rpc.berachain.com",
    ],
    nativeSymbol: "BERA",
    hermesPriceId:
      "0x962088abcfdbdb6e30db2e340c8cf887d9efb311b1f2f17b155a63dbb6d40265",
    llamaCoinId: "coingecko:berachain-bera",
    explorerName: "berachain",
  },
  {
    chainId: 1868,
    slug: "soneium",
    name: "Soneium",
    tier: 2,
    contractAddresses: ["0x0708325268dF9F66270F1401206434524814508b"],
    finalityLagBlocks: 20,
    defaultChunkSize: 1000,
    publicRpcUrls: ["https://rpc.soneium.org", "https://soneium.drpc.org"],
    nativeSymbol: "ETH",
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "soneium",
  },
  {
    chainId: 10,
    slug: "optimism",
    name: "Optimism",
    tier: 3,
    contractAddresses: ["0xdF21D137Aadc95588205586636710ca2890538d5"],
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://mainnet.optimism.io",
      "https://optimism-public.nodies.app",
    ],
    nativeSymbol: "ETH",
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "op-mainnet",
  },
  {
    chainId: 57073,
    slug: "ink",
    name: "Ink",
    tier: 3,
    contractAddresses: ["0xD458261E832415CFd3BAE5E416FdF3230ce6F134"],
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://rpc-qnd.inkonchain.com",
      "https://rpc-gel.inkonchain.com",
    ],
    nativeSymbol: "ETH",
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "kraken-ink",
  },
];

// Precomputed function selectors (matches ENTROPY_FUNCTION_SELECTORS in lib/entropy/abi.ts)
export const SELECTORS = {
  getAccruedPythFees: "0xc970835c",
  getPythFee: "0x7e0020af",
  getProviderInfoV2: "0x2f9b787b",
  getFeeV2ProviderGasLimit: "0x7ab2ac36",
};

// Precomputed event topic0 hashes (matches ENTROPY_TOPICS in lib/entropy/abi.ts)
export const EVENT_TOPICS = {
  V1_REQUESTED:
    "0x20e2c2fc72b2cb9fbae9d7d8fd4bdf5bdcc4579043e1e9854e2baf045b6a31d3",
  V1_REQUESTED_WITH_CALLBACK:
    "0xa4c85ab66677ced5caabbbba151714887944b9e0fee05f320e42a1b13a01fbc6",
  V2_REQUESTED:
    "0x209bbfee3369097c31c36ce42994bdcac394866c881f603fb6296f240d6c37db",
  V1_REVEALED:
    "0x39c729f66b0c8aa543d92bc83fb7e0914c9701326b96365b593f28ba706976e4",
  V1_REVEALED_WITH_CALLBACK:
    "0x40be225f151772416d8785647e5641a0b53507623d0ee3fb88802b7d6bdbf728",
  V2_REVEALED:
    "0x2231996cc9de260d163cd345089fea7819252b40215c738556aa144a0a11ed47",
};

export const TESTNET_RE =
  /testnet|sepolia|goerli|amoy|fuji|devnet|holesky|mumbai|alfajores|bartio|bepolia|chiado/i;

const REQUEST_TOPIC_SET = new Set([
  EVENT_TOPICS.V1_REQUESTED,
  EVENT_TOPICS.V1_REQUESTED_WITH_CALLBACK,
  EVENT_TOPICS.V2_REQUESTED,
]);
const REVEAL_TOPIC_SET = new Set([
  EVENT_TOPICS.V1_REVEALED,
  EVENT_TOPICS.V1_REVEALED_WITH_CALLBACK,
  EVENT_TOPICS.V2_REVEALED,
]);

const RATE_LIMIT_MESSAGE_RE =
  /rate.?limit|compute units|too many requests|quota|throttl/i;

const LOG_RANGE_LIMIT_RE =
  /block range|range is too large|too many results|more than \d+ blocks|ranges? over \d+ blocks|not supported on free plan|exceed maximum block|exceeds max|maximum allowed is \d+|query returned more than|max.*range|upgrade your subscription|payload too large|invalid params|response size|block\s*window/i;

export function isLogRangeLimitError(err) {
  const status = err && typeof err === "object" ? err.status : undefined;
  if (status === 429) return false;
  if (status === 413) return true;
  const message = err instanceof Error ? err.message : String(err ?? "");
  if (RATE_LIMIT_MESSAGE_RE.test(message)) return false;
  return LOG_RANGE_LIMIT_RE.test(message);
}

const TIMEOUT_MS = 12_000;
const MIN_LOG_PROBE_SPAN = 50;

function strip0x(hex) {
  return hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
}

export function redactErrorText(msg) {
  return String(msg ?? "")
    .replace(
      /([?&](?:dkey|api[_-]?key|apikey|key|token|secret)=)[^&\s"'<>]+/gi,
      "$1[REDACTED]",
    )
    .replace(/(\b(?:dkey|api[_-]?key|apikey|token|secret)=)[^&\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]");
}

function encodeAddressWord(addr) {
  return strip0x(addr).toLowerCase().padStart(64, "0");
}

function encodeUintWord(n) {
  return BigInt(n).toString(16).padStart(64, "0");
}

export function readUint(dataHex, wordIndex) {
  if (typeof dataHex !== "string") {
    throw new Error(`Invalid ABI data: expected string, got ${typeof dataHex}`);
  }
  if (!Number.isInteger(wordIndex) || wordIndex < 0) {
    throw new Error(`Invalid ABI wordIndex: ${wordIndex}`);
  }
  if (!/^[0-9a-fA-F]*$/.test(dataHex)) {
    throw new Error("Invalid ABI hex data: non-hex characters");
  }
  const start = wordIndex * 64;
  const end = start + 64;
  if (dataHex.length < end) {
    throw new Error(
      `ABI decode out of bounds: word ${wordIndex} (need ${end} hex chars, have ${dataHex.length})`,
    );
  }
  return BigInt("0x" + dataHex.slice(start, end));
}

export function decodeUint128(hex) {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]{64,}$/.test(hex)) {
    throw new Error(`Invalid uint128 ABI response: ${String(hex).slice(0, 32)}`);
  }
  return readUint(strip0x(hex), 0);
}

export function decodeProviderInfoV2(hex) {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]{64,}$/.test(hex)) {
    throw new Error(
      `Invalid getProviderInfoV2 ABI response: ${String(hex).slice(0, 32)}`,
    );
  }
  const data = strip0x(hex);
  const structByteOffsetBi = readUint(data, 0);
  const maxByteOffset = BigInt(Math.floor(data.length / 2));
  if (
    structByteOffsetBi < 32n ||
    structByteOffsetBi >= maxByteOffset ||
    !Number.isSafeInteger(Number(structByteOffsetBi))
  ) {
    throw new Error(
      `Invalid getProviderInfoV2 struct offset: ${structByteOffsetBi.toString()}`,
    );
  }
  const body = data.slice(Number(structByteOffsetBi) * 2);
  // Validate all fixed struct words 0..12 are present and valid hex.
  const words = [];
  for (let i = 0; i <= 12; i++) {
    words.push(readUint(body, i));
  }
  return {
    feeInWei: words[0],
    accruedFeesInWei: words[1],
    sequenceNumber: words[7],
    defaultGasLimit: Number(words[12]),
  };
}

function toBlockHex(n) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`Invalid block number: ${n}`);
  }
  return "0x" + n.toString(16);
}

function parseBlockNumberHex(raw) {
  if (typeof raw !== "string" || !/^0x[0-9a-fA-F]+$/.test(raw)) {
    throw new Error(`Invalid eth_blockNumber response: ${String(raw)}`);
  }
  const n = Number.parseInt(raw, 16);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`Unsafe eth_blockNumber value: ${raw}`);
  }
  return n;
}

function readAddressFromTopicOrWord(hex) {
  if (typeof hex !== "string") {
    throw new Error("Missing address hex");
  }
  const clean = strip0x(hex).toLowerCase();
  if (!/^[0-9a-f]{40,64}$/.test(clean)) {
    throw new Error(`Invalid address hex: ${hex}`);
  }
  return "0x" + clean.slice(-40);
}

function isValidPositiveBlockTimestamp(value) {
  return (
    typeof value === "string" &&
    /^0x[0-9a-fA-F]+$/.test(value) &&
    BigInt(value) > 0n
  );
}

export function analyzeEntropyLogs(logs) {
  if (!Array.isArray(logs)) {
    throw new Error(`Invalid eth_getLogs result: expected array, got ${typeof logs}`);
  }

  let entropyLogs = 0;
  let rawRequests = 0;
  let rawReveals = 0;
  let validTimestamps = 0;
  let decodeErrors = 0;
  const reqKeys = new Set();
  const revKeys = new Set();

  for (const log of logs) {
    const topic0 =
      typeof log?.topics?.[0] === "string" ? log.topics[0].toLowerCase() : "";
    const isReq = REQUEST_TOPIC_SET.has(topic0);
    const isRev = REVEAL_TOPIC_SET.has(topic0);
    if (!isReq && !isRev) continue;

    entropyLogs += 1;

    try {
      const contractAddress =
        typeof log.address === "string" ? log.address.toLowerCase() : "";
      if (!/^0x[0-9a-f]{40}$/.test(contractAddress)) {
        throw new Error(`Invalid log address: ${String(log.address)}`);
      }

      let provider;
      let sequenceNumber;

      if (
        topic0 === EVENT_TOPICS.V2_REQUESTED ||
        topic0 === EVENT_TOPICS.V2_REVEALED ||
        topic0 === EVENT_TOPICS.V1_REQUESTED_WITH_CALLBACK
      ) {
        if (!Array.isArray(log.topics) || log.topics.length < 4) {
          throw new Error("Insufficient indexed topics");
        }
        provider = readAddressFromTopicOrWord(log.topics[1]);
        const seqTopic = log.topics[3];
        if (typeof seqTopic !== "string" || !/^0x[0-9a-fA-F]+$/.test(seqTopic)) {
          throw new Error("Invalid sequenceNumber topic");
        }
        sequenceNumber = BigInt(seqTopic).toString();
      } else {
        // V1_REQUESTED, V1_REVEALED, V1_REVEALED_WITH_CALLBACK start with 8-word V1 request tuple in data (512 hex chars).
        if (typeof log.data !== "string" || !/^0x[0-9a-fA-F]*$/.test(log.data)) {
          throw new Error("Invalid log data");
        }
        const data = strip0x(log.data);
        if (data.length < 512) {
          throw new Error("Truncated V1 tuple data");
        }
        provider = readAddressFromTopicOrWord(data.slice(0, 64));
        sequenceNumber = readUint(data, 1).toString();
      }

      if (isValidPositiveBlockTimestamp(log.blockTimestamp)) {
        validTimestamps += 1;
      }

      const key = `${contractAddress}:${provider}:${sequenceNumber}`;
      if (isReq) {
        rawRequests += 1;
        reqKeys.add(key);
      } else {
        rawReveals += 1;
        revKeys.add(key);
      }
    } catch {
      decodeErrors += 1;
    }
  }

  return {
    totalLogs: logs.length,
    entropyLogs,
    rawRequests,
    rawReveals,
    uniqueRequests: reqKeys.size,
    uniqueReveals: revKeys.size,
    validTimestamps,
    decodeErrors,
  };
}

export function canonicalizeSlug(raw) {
  const cleaned = String(raw)
    .toLowerCase()
    .replace(/[-_]/g, "")
    .replace(/mainnet$/, "");
  return cleaned === "fantomsonic" ? "sonic" : cleaned;
}

export function normalizeRegistryEntries(raw) {
  if (Array.isArray(raw)) {
    return raw.filter(
      (item) => typeof item === "object" && item !== null && !Array.isArray(item),
    );
  }
  if (typeof raw === "object" && raw !== null) {
    const out = [];
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        continue;
      }
      const numericKey = Number(key);
      out.push({
        ...value,
        ...(value.chainId === undefined &&
        value.chain_id === undefined &&
        Number.isInteger(numericKey) &&
        numericKey > 0
          ? { chainId: numericKey }
          : {}),
        ...(value.chain === undefined && !Number.isFinite(numericKey)
          ? { chain: key }
          : {}),
      });
    }
    return out;
  }
  return [];
}

function buildEvmChainsLookup(raw) {
  const evmLookup = new Map();
  const entries = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "object" && item !== null && !Array.isArray(item)) {
        entries.push(item);
      }
    }
  } else if (typeof raw === "object" && raw !== null) {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        continue;
      }
      entries.push({ ...value, id: value.id ?? key });
    }
  }

  for (const c of entries) {
    if (!c?.id) continue;
    const id = Number(c.networkId ?? c.chainId);
    if (!Number.isInteger(id) || id <= 0) continue;
    const entry = { chainId: id, mainnet: c.mainnet };
    const lower = String(c.id).toLowerCase();
    evmLookup.set(lower, entry);
    evmLookup.set(canonicalizeSlug(lower), entry);
  }
  return evmLookup;
}

export function computeRegistryParity(contractsRaw, evmChainsRaw, chains = CHAINS) {
  const entries = normalizeRegistryEntries(contractsRaw);
  const evmLookup = buildEvmChainsLookup(evmChainsRaw);

  const knownBySlug = new Map();
  const knownIds = new Set(chains.map((c) => c.chainId));
  for (const c of chains) {
    knownBySlug.set(canonicalizeSlug(c.slug), c.chainId);
    const explorerName = c.explorerName ?? c.entropyExplorerChainName;
    if (explorerName) {
      knownBySlug.set(canonicalizeSlug(explorerName), c.chainId);
    }
  }

  const discovered = [];
  const discoveredIds = new Set();
  const deprecatedSet = new Set();
  const activeSet = new Set();

  for (const entry of entries) {
    const rawChain = entry.chain ? String(entry.chain).toLowerCase() : "";
    if (rawChain && TESTNET_RE.test(rawChain)) continue;
    const canonical = rawChain ? canonicalizeSlug(rawChain) : "";
    const meta = rawChain
      ? (evmLookup.get(rawChain) ?? evmLookup.get(canonical))
      : undefined;
    if (meta?.mainnet === false) continue;

    const cid = Number(entry.chainId ?? entry.chain_id ?? meta?.chainId);
    const hasChainId = Number.isInteger(cid) && cid > 0;
    const knownId =
      hasChainId && knownIds.has(cid)
        ? cid
        : canonical
          ? knownBySlug.get(canonical)
          : undefined;

    if (entry.deprecated === true) {
      if (knownId !== undefined) deprecatedSet.add(knownId);
      continue;
    }
    if (knownId !== undefined) {
      activeSet.add(knownId);
      continue;
    }
    if (
      hasChainId &&
      !IGNORED_UPSTREAM_CHAIN_IDS.has(cid) &&
      !discoveredIds.has(cid) &&
      typeof entry.address === "string"
    ) {
      discoveredIds.add(cid);
      discovered.push(`${rawChain || `chain-${cid}`} (${cid})`);
    }
  }

  const deprecatedOnly = [...deprecatedSet].filter((id) => !activeSet.has(id));
  return {
    totalEntries: entries.length,
    discovered,
    deprecatedIds: deprecatedOnly,
  };
}

/**
 * @param {object} [input]
 * @param {Array<{name: string, chainId?: number, deprecated?: boolean, bestRpc: string, feeInvariant: string, decodeErrors?: number, logError?: string, error?: string}>} [input.chainResults]
 * @param {Array<{symbol: string, llamaCoinId: string, price: string}>} [input.prices]
 * @param {string} [input.priceError]
 * @param {{totalEntries?: number, discovered?: string[], deprecatedIds?: number[]} | null} [input.parity]
 * @param {string} [input.parityError]
 */
export function evaluateBenchmarkExitCode({
  chainResults = [],
  prices = [],
  priceError = "",
  parity = null,
  parityError = "",
} = {}) {
  const failures = [];

  for (const r of chainResults) {
    const isDeprecated = r.deprecated === true;
    if (isDeprecated) continue;

    if (r.bestRpc === "—") {
      failures.push(`${r.name}: no reachable RPC`);
    }
    if (r.feeInvariant !== "OK") {
      failures.push(`${r.name}: feeInvariant=${r.feeInvariant}`);
    }
    if (r.decodeErrors > 0) {
      failures.push(`${r.name}: decodeErrors=${r.decodeErrors}`);
    }
    if (r.logError) {
      failures.push(`${r.name}: logError=${redactErrorText(r.logError)}`);
    }
    if (r.error) {
      failures.push(`${r.name}: error=${redactErrorText(r.error)}`);
    }
  }

  if (priceError) {
    failures.push(`Prices: ${redactErrorText(priceError)}`);
  } else if (Array.isArray(prices)) {
    for (const p of prices) {
      if (p?.price === "MISSING") {
        failures.push(`Price MISSING: ${p.symbol} (${p.llamaCoinId})`);
      }
    }
  }

  if (parityError) {
    failures.push(`Registry parity: ${redactErrorText(parityError)}`);
  }

  // Informational newly-discovered upstream chains (parity?.discovered) do not fail exit code.
  void parity;

  return {
    exitCode: failures.length > 0 ? 1 : 0,
    failures,
  };
}

async function rpcPost(endpoint, method, params) {
  const start = performance.now();
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const latencyMs = Math.round(performance.now() - start);
  if (!res.ok) {
    let detail = "";
    let rpcCode;
    try {
      const raw = (await res.text()).trim();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && parsed.error && typeof parsed.error === "object") {
            rpcCode = parsed.error.code;
            detail = `RPC ${rpcCode}: ${parsed.error.message}`;
          }
        } catch {
          // Fall through to plain-text snippet
        }
        if (!detail) {
          const collapsed = raw.replace(/\s+/g, " ");
          detail = collapsed.length > 200 ? `${collapsed.slice(0, 200)}...` : collapsed;
        }
      }
    } catch {
      // ignore body read errors
    }
    const err = new Error(
      redactErrorText(detail ? `HTTP ${res.status} ${detail}` : `HTTP ${res.status}`),
    );
    err.status = res.status;
    if (rpcCode !== undefined) err.code = rpcCode;
    throw err;
  }
  const json = await res.json();
  if (json.error) {
    const err = new Error(
      redactErrorText(`RPC ${json.error.code}: ${json.error.message}`),
    );
    err.code = json.error.code;
    throw err;
  }
  return { result: json.result, latencyMs };
}

async function callContractChecks(endpoint, contractAddress, tag) {
  const [infoRes, pythFeeRes, accruedRes] = await Promise.all([
    rpcPost(endpoint, "eth_call", [
      {
        to: contractAddress,
        data: SELECTORS.getProviderInfoV2 + encodeAddressWord(DEFAULT_PROVIDER),
      },
      tag,
    ]),
    rpcPost(endpoint, "eth_call", [
      { to: contractAddress, data: SELECTORS.getPythFee },
      tag,
    ]),
    rpcPost(endpoint, "eth_call", [
      { to: contractAddress, data: SELECTORS.getAccruedPythFees },
      tag,
    ]),
  ]);

  const info = decodeProviderInfoV2(infoRes.result);
  const pythFeeWei = decodeUint128(pythFeeRes.result);
  // Decode accrued Pyth fees to verify codec health
  decodeUint128(accruedRes.result);

  const feeV2Res = await rpcPost(endpoint, "eth_call", [
    {
      to: contractAddress,
      data:
        SELECTORS.getFeeV2ProviderGasLimit +
        encodeAddressWord(DEFAULT_PROVIDER) +
        encodeUintWord(info.defaultGasLimit || 100_000),
    },
    tag,
  ]);
  const feeV2Wei = decodeUint128(feeV2Res.result);

  return { info, pythFeeWei, feeV2Wei };
}

async function probeChain(chain) {
  const out = {
    name: chain.deprecated ? `${chain.name}*` : chain.name,
    chainId: chain.chainId,
    tier: chain.tier,
    deprecated: Boolean(chain.deprecated),
    bestRpc: "—",
    latencyMs: "—",
    logsLatencyMs: "—",
    latestBlock: "—",
    seq: "—",
    feeInvariant: "—",
    blockTs: "—",
    decodeErrors: 0,
    note: "",
    logError: "",
    error: "",
  };

  let endpoint = null;
  let latestBlock = null;
  for (const url of chain.publicRpcUrls) {
    try {
      const res = await rpcPost(url, "eth_blockNumber", []);
      latestBlock = parseBlockNumberHex(res.result);
      endpoint = url;
      out.bestRpc = new URL(url).host;
      out.latencyMs = `${res.latencyMs}ms`;
      out.latestBlock = latestBlock.toLocaleString("en-US");
      break;
    } catch (err) {
      out.error = redactErrorText(`${new URL(url).host}: ${err.message}`);
    }
  }

  if (!endpoint || latestBlock === null) {
    return out;
  }
  out.error = "";

  const safeHead = Math.max(0, latestBlock - chain.finalityLagBlocks);
  const tag = toBlockHex(safeHead);
  const primaryContract = chain.contractAddresses[0];
  const orderedEndpoints = [
    endpoint,
    ...chain.publicRpcUrls.filter((u) => u !== endpoint),
  ];

  // eth_call checks with endpoint failover and "latest" fallback for non-archive nodes
  let callSucceeded = false;
  let lastCallErr = null;
  for (const callUrl of orderedEndpoints) {
    for (const blockTag of [tag, "latest"]) {
      try {
        const { info, pythFeeWei, feeV2Wei } = await callContractChecks(
          callUrl,
          primaryContract,
          blockTag,
        );
        out.seq = Number(info.sequenceNumber).toLocaleString("en-US");
        out.feeInvariant =
          pythFeeWei + info.feeInWei === feeV2Wei
            ? "OK"
            : `DIFF(${(feeV2Wei - pythFeeWei - info.feeInWei).toString()})`;
        if (blockTag === "latest") {
          out.note = `${new URL(callUrl).host}: eth_call used "latest" fallback`;
        } else if (callUrl !== endpoint) {
          out.note = `eth_call failed over to ${new URL(callUrl).host}`;
        }
        callSucceeded = true;
        break;
      } catch (err) {
        lastCallErr = err;
      }
    }
    if (callSucceeded) break;
  }
  if (!callSucceeded && lastCallErr) {
    out.feeInvariant = "ERR";
    out.error = redactErrorText(lastCallErr.message);
  }

  // eth_getLogs probe filtered by Entropy event topic0s with adaptive halving
  const initialSpan = chain.probeLogSpan ?? chain.defaultChunkSize;
  const addressFilter =
    chain.contractAddresses.length === 1
      ? chain.contractAddresses[0]
      : chain.contractAddresses;
  const topicFilter = [Object.values(EVENT_TOPICS)];

  let lastLogErr = null;
  let logsSucceeded = false;
  for (const logUrl of orderedEndpoints) {
    let span = initialSpan;
    while (span >= MIN_LOG_PROBE_SPAN) {
      const fromBlock = Math.max(0, safeHead - span + 1);
      try {
        const logsRes = await rpcPost(logUrl, "eth_getLogs", [
          {
            address: addressFilter,
            topics: topicFilter,
            fromBlock: toBlockHex(fromBlock),
            toBlock: tag,
          },
        ]);
        const stats = analyzeEntropyLogs(logsRes.result);
        out.logsLatencyMs = `${logsRes.latencyMs}ms`;
        out.decodeErrors = stats.decodeErrors;
        if (stats.entropyLogs === 0) {
          out.blockTs = `0 logs (${span}b, ${logsRes.latencyMs}ms)`;
        } else {
          const reqLabel =
            stats.rawRequests !== stats.uniqueRequests
              ? `${stats.uniqueRequests}/${stats.rawRequests}`
              : `${stats.uniqueRequests}`;
          const revLabel =
            stats.rawReveals !== stats.uniqueReveals
              ? `${stats.uniqueReveals}/${stats.rawReveals}`
              : `${stats.uniqueReveals}`;
          const errSuffix =
            stats.decodeErrors > 0 ? ` decodeErr:${stats.decodeErrors}` : "";
          out.blockTs = `req:${reqLabel} rev:${revLabel} ts:${stats.validTimestamps}/${stats.entropyLogs}${errSuffix} (${span}b, ${logsRes.latencyMs}ms)`;
        }
        if (stats.decodeErrors > 0) {
          out.logError = `${stats.decodeErrors} Entropy log decode error(s)`;
        }
        lastLogErr = null;
        logsSucceeded = true;
        break;
      } catch (err) {
        lastLogErr = err;
        if (isLogRangeLimitError(err) && span > MIN_LOG_PROBE_SPAN) {
          span = Math.max(MIN_LOG_PROBE_SPAN, Math.floor(span / 2));
          continue;
        }
        break;
      }
    }
    if (logsSucceeded) break;
  }
  if (!logsSucceeded && lastLogErr) {
    out.logError = redactErrorText(lastLogErr.message);
    out.blockTs = `ERR: ${out.logError}`;
  }

  return out;
}

async function probePrices() {
  const unique = [];
  const seen = new Set();
  for (const c of CHAINS) {
    if (seen.has(c.nativeSymbol)) continue;
    seen.add(c.nativeSymbol);
    unique.push({ symbol: c.nativeSymbol, llamaCoinId: c.llamaCoinId });
  }
  const ids = unique.map((u) => u.llamaCoinId).join(",");
  const res = await fetch(`${DEFILLAMA_CURRENT_URL}/${ids}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`DeFiLlama HTTP ${res.status}`);
  }
  const data = await res.json();
  const coins = data.coins ?? {};
  return unique.map((u) => {
    const price = Number(coins[u.llamaCoinId]?.price);
    return {
      symbol: u.symbol,
      llamaCoinId: u.llamaCoinId,
      price:
        Number.isFinite(price) && price > 0
          ? `$${price.toFixed(price < 1 ? 5 : 2)}`
          : "MISSING",
    };
  });
}

async function probeRegistryParity() {
  const [contractsRes, chainsRes] = await Promise.all([
    fetch(REGISTRY_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) }),
    fetch(EVM_CHAINS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) }),
  ]);
  if (!contractsRes.ok) {
    throw new Error(`Registry HTTP ${contractsRes.status}`);
  }
  const contracts = await contractsRes.json();
  const evmChains = chainsRes.ok ? await chainsRes.json() : [];
  return computeRegistryParity(contracts, evmChains, CHAINS);
}

async function main() {
  console.log(`# Pyth Entropy Live Benchmark (${new Date().toISOString()})\n`);

  const chainResults = [];
  const concurrency = 4;
  for (let i = 0; i < CHAINS.length; i += concurrency) {
    const batch = CHAINS.slice(i, i + concurrency);
    chainResults.push(...(await Promise.all(batch.map(probeChain))));
  }

  console.log("## 1. Mainnet RPC & Contract Codec Probe\n");
  console.log(
    "| Chain | ID | Tier | Best Public RPC | Latency | `latestBlock` | Live `seq` | `pyth+prov==feeV2` | Entropy Logs (`req/rev/ts`) |",
  );
  console.log("|---|---:|---:|---|---:|---:|---:|---|---|");
  for (const r of chainResults) {
    console.log(
      `| ${r.name} | ${r.chainId} | ${r.tier} | \`${r.bestRpc}\` | ${r.latencyMs} | ${r.latestBlock} | ${r.seq} | ${r.feeInvariant} | ${r.blockTs} |`,
    );
  }
  const notes = chainResults.filter((r) => r.error || r.logError || r.note);
  if (notes.length > 0) {
    console.log("\nNotes:");
    for (const n of notes) {
      if (n.error) console.log(`- ${n.name}: ${redactErrorText(n.error)}`);
      if (n.logError) console.log(`- ${n.name}: ${redactErrorText(n.logError)}`);
      if (n.note) console.log(`- ${n.name}: ${redactErrorText(n.note)}`);
    }
  }

  console.log("\n## 2. DeFiLlama Native Token Prices\n");
  let prices = [];
  let priceError = "";
  try {
    prices = await probePrices();
    console.log("| Token | DeFiLlama ID | Spot Price (USD) |");
    console.log("|---|---|---:|");
    for (const p of prices) {
      console.log(`| ${p.symbol} | \`${p.llamaCoinId}\` | ${p.price} |`);
    }
  } catch (err) {
    priceError = redactErrorText(err.message);
    console.log(`Price probe failed: ${priceError}`);
  }

  console.log("\n## 3. Upstream Registry Parity\n");
  let parity = null;
  let parityError = "";
  try {
    parity = await probeRegistryParity();
    console.log(`- Upstream entries: ${parity.totalEntries}`);
    console.log(
      `- Discovered non-deprecated mainnets missing locally: ${parity.discovered.length > 0 ? parity.discovered.join(", ") : "none"}`,
    );
    console.log(
      `- Deprecated known chainIds (no active replacement): ${parity.deprecatedIds.length > 0 ? parity.deprecatedIds.join(", ") : "none"}`,
    );
  } catch (err) {
    parityError = redactErrorText(err.message);
    console.log(`Registry parity probe failed: ${parityError}`);
  }

  const verdict = evaluateBenchmarkExitCode({
    chainResults,
    prices,
    priceError,
    parity,
    parityError,
  });
  if (verdict.failures.length > 0) {
    console.log("\n## Failures\n");
    for (const f of verdict.failures) {
      console.log(`- ${f}`);
    }
  }
  process.exitCode = verdict.exitCode;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  main().catch((err) => {
    console.error("Benchmark fatal error:", redactErrorText(err?.message ?? err));
    process.exitCode = 1;
  });
}
