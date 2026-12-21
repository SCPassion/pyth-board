import type { EntropyChainConfig } from "./types";

export const DEFAULT_ENTROPY_PROVIDER =
  "0x52DeaA1c84233F7bb8C8A45baeDE41091c616506";

export const ENTROPY_EXPLORER_BASE_URL = "https://entropy-explorer.pyth.network";

export const DEFAULT_MAX_CHUNKS_PER_TICK = 15;
export const HYPEREVM_FALLBACK_MAX_CHUNKS_PER_TICK = 40;

/**
 * Verified from official Pyth Network sources:
 * - https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/contract_manager/src/store/contracts/EvmEntropyContracts.json
 * - https://raw.githubusercontent.com/pyth-network/pyth-crosschain/main/apps/entropy-explorer/src/entropy-deployments.tsx
 * - https://hermes.pyth.network/v2/price_feeds?asset_type=crypto
 * - https://coins.llama.fi/prices/current/...
 */
export const DEFAULT_ENTROPY_CHAINS: EntropyChainConfig[] = [
  // Tier 1 (30m cadence)
  {
    chainId: 33139,
    slug: "apechain",
    name: "ApeChain",
    tier: 1,
    contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "apechain",
    publicRpcUrls: [
      "https://apechain.calderachain.xyz/http",
      "https://rpc.apechain.com/http",
    ],
    explorerBaseUrl: "https://apescan.io",
    nativeSymbol: "APE",
    nativeDecimals: 18,
    hermesPriceId:
      "0x15add95022ae13563a11992e727c91bdb6b55bc183d9d747436c80a483d8c864",
    llamaCoinId: "coingecko:apecoin",
    revealDelayBlocks: 0,
    entropyExplorerChainName: "apechain",
  },
  {
    chainId: 143,
    slug: "monad",
    name: "Monad",
    tier: 1,
    contractAddresses: ["0xD458261E832415CFd3BAE5E416FdF3230ce6F134"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 10,
    // Note: Monad public RPCs cap eth_getLogs at 100 blocks; dRPC key handles full 1,000-block chunks.
    defaultChunkSize: 1000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "monad-mainnet",
    publicRpcUrls: [
      "https://rpc.monad.xyz",
      "https://rpc-mainnet.monadinfra.com",
    ],
    explorerBaseUrl: "https://monadvision.com",
    nativeSymbol: "MON",
    nativeDecimals: 18,
    hermesPriceId:
      "0x31491744e2dbf6df7fcf4ac0820d18a609b49076d45066d3568424e62f686cd1",
    llamaCoinId: "coingecko:monad",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "monad",
  },
  {
    chainId: 999,
    slug: "hyperevm",
    name: "HyperEVM",
    tier: 1,
    contractAddresses: ["0xfA25E653b44586dBbe27eE9d252192F0e4956683"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 5,
    defaultChunkSize: 1000,
    minChunkSize: 50,
    maxChunksPerTick: HYPEREVM_FALLBACK_MAX_CHUNKS_PER_TICK,
    drpcSlug: "hyperliquid",
    publicRpcUrls: [
      "https://rpc.hyperliquid.xyz/evm",
      "https://hyperliquid.drpc.org",
    ],
    explorerBaseUrl: "https://hyperliquid.cloud.blockscout.com",
    nativeSymbol: "HYPE",
    nativeDecimals: 18,
    hermesPriceId:
      "0x4279e31cc369bbcc2faf022b382b080e32a8e689ff20fbc530d2a603eb6cd98b",
    llamaCoinId: "coingecko:hyperliquid",
    revealDelayBlocks: 0,
    entropyExplorerChainName: "hyperevm",
  },
  {
    chainId: 8453,
    slug: "base",
    name: "Base",
    tier: 1,
    contractAddresses: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "base",
    publicRpcUrls: [
      "https://base-rpc.publicnode.com",
      "https://mainnet.base.org",
    ],
    explorerBaseUrl: "https://basescan.org",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "base",
  },

  // Tier 2 (60m cadence)
  {
    chainId: 42161,
    slug: "arbitrum",
    name: "Arbitrum One",
    tier: 2,
    contractAddresses: ["0x7698E925FfC29655576D0b361D75Af579e20AdAc"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 40,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "arbitrum",
    publicRpcUrls: [
      "https://arbitrum-one-rpc.publicnode.com",
      "https://arb1.arbitrum.io/rpc",
    ],
    explorerBaseUrl: "https://arbiscan.io",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    revealDelayBlocks: 6,
    entropyExplorerChainName: "arbitrum-one",
  },
  {
    chainId: 146,
    slug: "sonic",
    name: "Sonic",
    tier: 2,
    contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "sonic",
    publicRpcUrls: [
      "https://sonic-rpc.publicnode.com",
      "https://rpc.soniclabs.com",
    ],
    explorerBaseUrl: "https://sonicscan.org",
    nativeSymbol: "S",
    nativeDecimals: 18,
    hermesPriceId:
      "0xf490b178d0c85683b7a0f2388b40af2e6f7c90cbe0f96b31f315f08d0e5a2d6d",
    llamaCoinId: "coingecko:sonic-3",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "sonic-mainnet",
  },
  {
    chainId: 2741,
    slug: "abstract",
    name: "Abstract",
    tier: 2,
    contractAddresses: ["0x5a4a369F4db5df2054994AF031b7b23949b98c0e"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "abstract",
    publicRpcUrls: ["https://api.mainnet.abs.xyz"],
    explorerBaseUrl: "https://abscan.org",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    revealDelayBlocks: 0,
    entropyExplorerChainName: "abstract",
    deprecated: true,
  },
  {
    chainId: 80094,
    slug: "berachain",
    name: "Berachain",
    tier: 2,
    contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "berachain",
    publicRpcUrls: [
      "https://berachain-rpc.publicnode.com",
      "https://rpc.berachain.com",
    ],
    explorerBaseUrl: "https://berascan.com",
    nativeSymbol: "BERA",
    nativeDecimals: 18,
    hermesPriceId:
      "0x962088abcfdbdb6e30db2e340c8cf887d9efb311b1f2f17b155a63dbb6d40265",
    llamaCoinId: "coingecko:berachain-bera",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "berachain",
  },
  {
    chainId: 1868,
    slug: "soneium",
    name: "Soneium",
    tier: 2,
    contractAddresses: ["0x0708325268dF9F66270F1401206434524814508b"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "soneium",
    publicRpcUrls: [
      "https://rpc.soneium.org",
      "https://soneium.drpc.org",
    ],
    explorerBaseUrl: "https://soneium.blockscout.com",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "soneium",
  },

  // Tier 3 (120m cadence)
  {
    chainId: 42793,
    slug: "etherlink",
    name: "Etherlink",
    tier: 3,
    contractAddresses: ["0x23f0e8FAeE7bbb405E7A7C3d60138FCfd43d7509"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 10,
    defaultChunkSize: 500,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "etherlink",
    publicRpcUrls: ["https://node.mainnet.etherlink.com"],
    explorerBaseUrl: "https://explorer.etherlink.com",
    nativeSymbol: "XTZ",
    nativeDecimals: 18,
    hermesPriceId:
      "0x0affd4b8ad136a21d79bc82450a325ee12ff55a235abc242666e423b8bcffd03",
    llamaCoinId: "coingecko:tezos",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "etherlink-mainnet",
  },
  {
    chainId: 8217,
    slug: "kaia",
    name: "Kaia",
    tier: 3,
    contractAddresses: ["0x36825bf3Fbdf5a29E2d5148bfe7Dcf7B5639e320"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 10,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "klaytn",
    publicRpcUrls: ["https://public-en.node.kaia.io"],
    explorerBaseUrl: "https://kaiascan.io",
    nativeSymbol: "KAIA",
    nativeDecimals: 18,
    hermesPriceId:
      "0x452d40e01473f95aa9930911b4392197b3551b37ac92a049e87487b654b4ebbe",
    llamaCoinId: "coingecko:kaia",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "kaia-mainnet",
  },
  {
    chainId: 10,
    slug: "optimism",
    name: "Optimism",
    tier: 3,
    contractAddresses: ["0xdF21D137Aadc95588205586636710ca2890538d5"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "optimism",
    publicRpcUrls: [
      "https://mainnet.optimism.io",
      "https://optimism-public.nodies.app",
    ],
    explorerBaseUrl: "https://optimistic.etherscan.io",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    revealDelayBlocks: 2,
    entropyExplorerChainName: "op-mainnet",
  },
  {
    chainId: 57073,
    slug: "ink",
    name: "Ink",
    tier: 3,
    contractAddresses: ["0xD458261E832415CFd3BAE5E416FdF3230ce6F134"],
    defaultProvider: DEFAULT_ENTROPY_PROVIDER,
    finalityLagBlocks: 20,
    defaultChunkSize: 2000,
    minChunkSize: 100,
    maxChunksPerTick: DEFAULT_MAX_CHUNKS_PER_TICK,
    drpcSlug: "ink",
    publicRpcUrls: [
      "https://rpc-gel.inkonchain.com",
      "https://rpc-qnd.inkonchain.com",
    ],
    explorerBaseUrl: "https://explorer.inkonchain.com",
    nativeSymbol: "ETH",
    nativeDecimals: 18,
    hermesPriceId:
      "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    llamaCoinId: "coingecko:ethereum",
    revealDelayBlocks: 1,
    entropyExplorerChainName: "kraken-ink",
  },
];

export function buildDrpcUrl(drpcSlug: string, apiKey: string): string {
  return `https://lb.drpc.org/ogrpc?network=${encodeURIComponent(drpcSlug)}&dkey=${encodeURIComponent(apiKey)}`;
}

export function buildChainRpcEndpoints(
  chain: Pick<EntropyChainConfig, "drpcSlug" | "publicRpcUrls">,
  drpcApiKey?: string,
): string[] {
  const key = drpcApiKey?.trim();
  const primary = key ? [buildDrpcUrl(chain.drpcSlug, key)] : [];
  return [...primary, ...chain.publicRpcUrls];
}

export function getEntropyExplorerUrl(
  entropyExplorerChainName: string,
  search?: string,
): string {
  const params = new URLSearchParams({ chain: entropyExplorerChainName });
  if (search && search.trim().length > 0) {
    params.set("search", search.trim());
  }
  return `${ENTROPY_EXPLORER_BASE_URL}/?${params.toString()}`;
}

export const ENTROPY_EXPLORER_URL = getEntropyExplorerUrl;

export function getEntropyChainById(
  chainId: number,
): EntropyChainConfig | undefined {
  return DEFAULT_ENTROPY_CHAINS.find((c) => c.chainId === chainId);
}

export function getEntropyChainBySlug(
  slug: string,
): EntropyChainConfig | undefined {
  return DEFAULT_ENTROPY_CHAINS.find((c) => c.slug === slug);
}

export function getUniqueEntropyPriceFeeds(): Array<{
  nativeSymbol: string;
  hermesPriceId: string;
  llamaCoinId: string;
}> {
  const seen = new Set<string>();
  const feeds: Array<{
    nativeSymbol: string;
    hermesPriceId: string;
    llamaCoinId: string;
  }> = [];
  for (const chain of DEFAULT_ENTROPY_CHAINS) {
    if (seen.has(chain.nativeSymbol)) continue;
    seen.add(chain.nativeSymbol);
    feeds.push({
      nativeSymbol: chain.nativeSymbol,
      hermesPriceId: chain.hermesPriceId,
      llamaCoinId: chain.llamaCoinId,
    });
  }
  return feeds;
}
