#!/usr/bin/env node
/**
 * Reusable live benchmark & parity probe for Pyth Entropy mainnets.
 * Zero external npm dependencies; never reads .env.local or prints secrets.
 *
 * Usage:
 *   node scripts/benchmark-entropy.mjs
 *   npm run benchmark:entropy
 */

const DEFAULT_PROVIDER = "0x52DeaA1c84233F7bb8C8A45baeDE41091c616506";
const REGISTRY_URL =
  "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/contracts/EvmEntropyContracts.json";
const EVM_CHAINS_URL =
  "https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/chains/EvmChains.json";
const DEFILLAMA_CURRENT_URL = "https://coins.llama.fi/prices/current";

// Mirrors DEFAULT_ENTROPY_CHAINS in lib/entropy/chains.ts
const CHAINS = [
  {
    chainId: 33139,
    slug: "apechain",
    name: "ApeChain",
    tier: 1,
    contract: "0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320",
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://apechain.calderachain.xyz/http",
      "https://rpc.apechain.com/http",
    ],
    nativeSymbol: "APE",
    llamaCoinId: "coingecko:apecoin",
    explorerName: "apechain",
  },
  {
    chainId: 143,
    slug: "monad",
    name: "Monad",
    tier: 1,
    contract: "0xD458261E832415CFd3BAE5E416FdF3230ce6F134",
    finalityLagBlocks: 10,
    defaultChunkSize: 1000,
    probeLogSpan: 100,
    publicRpcUrls: [
      "https://rpc.monad.xyz",
      "https://rpc-mainnet.monadinfra.com",
    ],
    nativeSymbol: "MON",
    llamaCoinId: "coingecko:monad",
    explorerName: "monad",
  },
  {
    chainId: 999,
    slug: "hyperevm",
    name: "HyperEVM",
    tier: 1,
    contract: "0xfA25E653b44586dBbe27eE9d252192F0e4956683",
    finalityLagBlocks: 5,
    defaultChunkSize: 1000,
    publicRpcUrls: [
      "https://rpc.hyperliquid.xyz/evm",
      "https://hyperliquid.drpc.org",
    ],
    nativeSymbol: "HYPE",
    llamaCoinId: "coingecko:hyperliquid",
    explorerName: "hyperevm",
  },
  {
    chainId: 8453,
    slug: "base",
    name: "Base",
    tier: 1,
    contract: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://base-rpc.publicnode.com",
      "https://mainnet.base.org",
    ],
    nativeSymbol: "ETH",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "base",
  },
  {
    chainId: 42161,
    slug: "arbitrum",
    name: "Arbitrum One",
    tier: 2,
    contract: "0x7698E925FfC29655576D0b361D75Af579e20AdAc",
    finalityLagBlocks: 40,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://arb1.arbitrum.io/rpc",
      "https://arbitrum-one-rpc.publicnode.com",
    ],
    nativeSymbol: "ETH",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "arbitrum-one",
  },
  {
    chainId: 146,
    slug: "sonic",
    name: "Sonic",
    tier: 2,
    contract: "0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320",
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://sonic-rpc.publicnode.com",
      "https://rpc.soniclabs.com",
    ],
    nativeSymbol: "S",
    llamaCoinId: "coingecko:sonic-3",
    explorerName: "sonic-mainnet",
  },
  {
    chainId: 2741,
    slug: "abstract",
    name: "Abstract",
    tier: 2,
    contract: "0x5a4a369F4db5df2054994AF031b7b23949b98c0e",
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: ["https://api.mainnet.abs.xyz"],
    nativeSymbol: "ETH",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "abstract",
    deprecated: true,
  },
  {
    chainId: 80094,
    slug: "berachain",
    name: "Berachain",
    tier: 2,
    contract: "0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320",
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://berachain-rpc.publicnode.com",
      "https://rpc.berachain.com",
    ],
    nativeSymbol: "BERA",
    llamaCoinId: "coingecko:berachain-bera",
    explorerName: "berachain",
  },
  {
    chainId: 1868,
    slug: "soneium",
    name: "Soneium",
    tier: 2,
    contract: "0x0708325268dF9F66270F1401206434524814508b",
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: ["https://rpc.soneium.org", "https://soneium.drpc.org"],
    nativeSymbol: "ETH",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "soneium",
  },
  {
    chainId: 42793,
    slug: "etherlink",
    name: "Etherlink",
    tier: 3,
    contract: "0x23f0e8FAeE7bbb405E7A7C3d60138FCfd43d7509",
    finalityLagBlocks: 10,
    defaultChunkSize: 500,
    publicRpcUrls: ["https://node.mainnet.etherlink.com"],
    nativeSymbol: "XTZ",
    llamaCoinId: "coingecko:tezos",
    explorerName: "etherlink-mainnet",
  },
  {
    chainId: 8217,
    slug: "kaia",
    name: "Kaia",
    tier: 3,
    contract: "0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320",
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    publicRpcUrls: ["https://public-en.node.kaia.io"],
    nativeSymbol: "KAIA",
    llamaCoinId: "coingecko:kaia",
    explorerName: "kaia-mainnet",
  },
  {
    chainId: 10,
    slug: "optimism",
    name: "Optimism",
    tier: 3,
    contract: "0xdF21D137Aadc95588205586636710ca2890538d5",
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://mainnet.optimism.io",
      "https://optimism-public.nodies.app",
    ],
    nativeSymbol: "ETH",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "op-mainnet",
  },
  {
    chainId: 57073,
    slug: "ink",
    name: "Ink",
    tier: 3,
    contract: "0xD458261E832415CFd3BAE5E416FdF3230ce6F134",
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    publicRpcUrls: [
      "https://rpc-gel.inkonchain.com",
      "https://rpc-qnd.inkonchain.com",
    ],
    nativeSymbol: "ETH",
    llamaCoinId: "coingecko:ethereum",
    explorerName: "kraken-ink",
  },
];

// Precomputed function selectors (matches ENTROPY_FUNCTION_SELECTORS in lib/entropy/abi.ts)
const SELECTORS = {
  getAccruedPythFees: "0xc970835c",
  getPythFee: "0x7e0020af",
  getProviderInfoV2: "0x2f9b787b",
  getFeeV2ProviderGasLimit: "0x7ab2ac36",
};

const TIMEOUT_MS = 12_000;

function strip0x(hex) {
  return hex.startsWith("0x") ? hex.slice(2) : hex;
}

function encodeAddressWord(addr) {
  return strip0x(addr).toLowerCase().padStart(64, "0");
}

function encodeUintWord(n) {
  return BigInt(n).toString(16).padStart(64, "0");
}

function readUint(dataHex, wordIndex) {
  const start = wordIndex * 64;
  const slice = dataHex.slice(start, start + 64);
  if (slice.length < 64) return 0n;
  return BigInt("0x" + slice);
}

function toBlockHex(n) {
  return "0x" + Math.max(0, Math.floor(n)).toString(16);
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
    throw new Error(`HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC ${json.error.code}: ${json.error.message}`);
  }
  return { result: json.result, latencyMs };
}

function decodeProviderInfoV2(hex) {
  const data = strip0x(hex);
  const structByteOffset = Number(readUint(data, 0));
  const body = data.slice(structByteOffset * 2);
  return {
    feeInWei: readUint(body, 0),
    accruedFeesInWei: readUint(body, 1),
    sequenceNumber: readUint(body, 7),
    defaultGasLimit: Number(readUint(body, 12)),
  };
}

function canonicalizeSlug(raw) {
  const cleaned = raw.toLowerCase().replace(/[-_]/g, "").replace(/mainnet$/, "");
  return cleaned === "fantomsonic" ? "sonic" : cleaned;
}

const TESTNET_RE =
  /testnet|sepolia|goerli|amoy|fuji|devnet|holesky|mumbai|alfajores|bartio|bepolia|chiado/i;

async function probeChain(chain) {
  const out = {
    name: chain.deprecated ? `${chain.name}*` : chain.name,
    chainId: chain.chainId,
    tier: chain.tier,
    bestRpc: "—",
    latencyMs: "—",
    latestBlock: "—",
    seq: "—",
    feeInvariant: "—",
    blockTs: "—",
    error: "",
  };

  let endpoint = null;
  let latestBlock = null;
  for (const url of chain.publicRpcUrls) {
    try {
      const res = await rpcPost(url, "eth_blockNumber", []);
      latestBlock = parseInt(res.result, 16);
      endpoint = url;
      out.bestRpc = new URL(url).host;
      out.latencyMs = `${res.latencyMs}ms`;
      out.latestBlock = latestBlock.toLocaleString("en-US");
      break;
    } catch (err) {
      out.error = `${new URL(url).host}: ${err.message}`;
    }
  }

  if (!endpoint || latestBlock === null) {
    return out;
  }
  out.error = "";

  const safeHead = Math.max(0, latestBlock - chain.finalityLagBlocks);
  const tag = toBlockHex(safeHead);

  try {
    const [infoRes, pythFeeRes, accruedRes] = await Promise.all([
      rpcPost(endpoint, "eth_call", [
        {
          to: chain.contract,
          data: SELECTORS.getProviderInfoV2 + encodeAddressWord(DEFAULT_PROVIDER),
        },
        tag,
      ]),
      rpcPost(endpoint, "eth_call", [
        { to: chain.contract, data: SELECTORS.getPythFee },
        tag,
      ]),
      rpcPost(endpoint, "eth_call", [
        { to: chain.contract, data: SELECTORS.getAccruedPythFees },
        tag,
      ]),
    ]);

    const info = decodeProviderInfoV2(infoRes.result);
    const pythFeeWei = readUint(strip0x(pythFeeRes.result), 0);
    // accruedRes decoded to verify codec health
    readUint(strip0x(accruedRes.result), 0);

    const feeV2Res = await rpcPost(endpoint, "eth_call", [
      {
        to: chain.contract,
        data:
          SELECTORS.getFeeV2ProviderGasLimit +
          encodeAddressWord(DEFAULT_PROVIDER) +
          encodeUintWord(info.defaultGasLimit || 100_000),
      },
      tag,
    ]);
    const feeV2Wei = readUint(strip0x(feeV2Res.result), 0);

    out.seq = Number(info.sequenceNumber).toLocaleString("en-US");
    out.feeInvariant =
      pythFeeWei + info.feeInWei === feeV2Wei
        ? "OK"
        : `DIFF(${(feeV2Wei - pythFeeWei - info.feeInWei).toString()})`;
  } catch (err) {
    out.feeInvariant = "ERR";
    out.error = err.message;
  }

  const span = chain.probeLogSpan ?? Math.min(500, chain.defaultChunkSize);
  const fromBlock = Math.max(0, safeHead - span + 1);
  const logEndpoints = [
    endpoint,
    ...chain.publicRpcUrls.filter((u) => u !== endpoint),
  ];
  let lastLogErr = null;
  for (const logUrl of logEndpoints) {
    try {
      const logsRes = await rpcPost(logUrl, "eth_getLogs", [
        {
          address: chain.contract,
          fromBlock: toBlockHex(fromBlock),
          toBlock: tag,
        },
      ]);
      const logs = Array.isArray(logsRes.result) ? logsRes.result : [];
      if (logs.length === 0) {
        out.blockTs = `0 logs (${span}b)`;
      } else {
        const withTs = logs.filter((l) => Boolean(l.blockTimestamp)).length;
        out.blockTs = `${withTs}/${logs.length} (${span}b)`;
      }
      lastLogErr = null;
      break;
    } catch (err) {
      lastLogErr = err;
    }
  }
  if (lastLogErr) {
    out.blockTs = `ERR: ${lastLogErr.message.slice(0, 32)}`;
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
      price: Number.isFinite(price) && price > 0 ? `$${price.toFixed(price < 1 ? 5 : 2)}` : "MISSING",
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

  const evmLookup = new Map();
  for (const c of Array.isArray(evmChains) ? evmChains : []) {
    if (!c?.id) continue;
    const id = Number(c.networkId ?? c.chainId);
    if (!Number.isInteger(id) || id <= 0) continue;
    const entry = { chainId: id, mainnet: c.mainnet };
    evmLookup.set(c.id.toLowerCase(), entry);
    evmLookup.set(canonicalizeSlug(c.id), entry);
  }

  const knownBySlug = new Map();
  const knownIds = new Set(CHAINS.map((c) => c.chainId));
  for (const c of CHAINS) {
    knownBySlug.set(canonicalizeSlug(c.slug), c.chainId);
    knownBySlug.set(canonicalizeSlug(c.explorerName), c.chainId);
  }

  const discovered = [];
  const deprecatedSet = new Set();
  const activeSet = new Set();

  for (const entry of Array.isArray(contracts) ? contracts : []) {
    const rawChain = String(entry.chain ?? "").toLowerCase();
    if (rawChain && TESTNET_RE.test(rawChain)) continue;
    const canonical = canonicalizeSlug(rawChain);
    const meta = evmLookup.get(rawChain) ?? evmLookup.get(canonical);
    if (meta?.mainnet === false) continue;

    const cid = Number(entry.chainId ?? entry.chain_id ?? meta?.chainId);
    const knownId = knownIds.has(cid) ? cid : knownBySlug.get(canonical);

    if (entry.deprecated === true) {
      if (knownId !== undefined) deprecatedSet.add(knownId);
      continue;
    }
    if (knownId !== undefined) {
      activeSet.add(knownId);
    } else if (Number.isInteger(cid) && cid > 0) {
      discovered.push(`${rawChain} (${cid})`);
    }
  }

  const deprecatedOnly = [...deprecatedSet].filter((id) => !activeSet.has(id));
  return {
    totalEntries: Array.isArray(contracts) ? contracts.length : 0,
    discovered: [...new Set(discovered)],
    deprecatedIds: deprecatedOnly,
  };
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
    "| Chain | ID | Tier | Best Public RPC | Latency | `latestBlock` | Live `seq` | `pyth+prov==feeV2` | `log.blockTimestamp` |",
  );
  console.log("|---|---:|---:|---|---:|---:|---:|---|---|");
  for (const r of chainResults) {
    console.log(
      `| ${r.name} | ${r.chainId} | ${r.tier} | \`${r.bestRpc}\` | ${r.latencyMs} | ${r.latestBlock} | ${r.seq} | ${r.feeInvariant} | ${r.blockTs} |`,
    );
  }
  const errors = chainResults.filter((r) => r.error);
  if (errors.length > 0) {
    console.log("\nNotes:");
    for (const e of errors) {
      console.log(`- ${e.name}: ${e.error}`);
    }
  }

  console.log("\n## 2. DeFiLlama Native Token Prices\n");
  try {
    const prices = await probePrices();
    console.log("| Token | DeFiLlama ID | Spot Price (USD) |");
    console.log("|---|---|---:|");
    for (const p of prices) {
      console.log(`| ${p.symbol} | \`${p.llamaCoinId}\` | ${p.price} |`);
    }
  } catch (err) {
    console.log(`Price probe failed: ${err.message}`);
  }

  console.log("\n## 3. Upstream Registry Parity\n");
  try {
    const parity = await probeRegistryParity();
    console.log(`- Upstream entries: ${parity.totalEntries}`);
    console.log(
      `- Discovered non-deprecated mainnets missing locally: ${parity.discovered.length > 0 ? parity.discovered.join(", ") : "none"}`,
    );
    console.log(
      `- Deprecated known chainIds (no active replacement): ${parity.deprecatedIds.length > 0 ? parity.deprecatedIds.join(", ") : "none"}`,
    );
  } catch (err) {
    console.log(`Registry parity probe failed: ${err.message}`);
  }
}

main().catch((err) => {
  console.error("Benchmark fatal error:", err);
  process.exitCode = 1;
});
