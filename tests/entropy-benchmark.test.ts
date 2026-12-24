/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { DAY_MS, HOUR_MS, makeEntropyDedupKey } from "../convex/pythEntropy";
import {
  EVM_CHAINS_URL as PRUNE_EVM_CHAINS_URL,
  IGNORED_UPSTREAM_CHAIN_IDS as PRUNE_IGNORED_UPSTREAM_CHAIN_IDS,
  REGISTRY_URL as PRUNE_REGISTRY_URL,
  TESTNET_PATTERN,
  canonicalizeChainSlug,
  resolveRegistryChanges,
} from "../convex/pythEntropyPrune";
import {
  buildPriceFeedsFromChains,
  computeProviderEarnedDeltaWei,
  dedupeEntropyRequestedEvents,
  dedupeEntropyRevealedEvents,
  extractProviderFeeWei,
} from "../convex/pythEntropySync";
import {
  DEFAULT_ENTROPY_CHAINS,
  DEFAULT_ENTROPY_PROVIDER,
  ENTROPY_EVENT_DECODERS,
  ENTROPY_FUNCTION_SELECTORS,
  ENTROPY_TOPICS,
  decodeEntropyLog,
  eventTopic0,
  type EntropyRawLog,
  type EntropyRequestedEvent,
  type EntropyRevealedEvent,
} from "../lib/entropy";
import { versionBreakdown } from "../components/entropy/types";
import {
  CHAINS as BENCH_CHAINS,
  DEFAULT_PROVIDER as BENCH_DEFAULT_PROVIDER,
  EVENT_TOPICS as BENCH_EVENT_TOPICS,
  EVM_CHAINS_URL as BENCH_EVM_CHAINS_URL,
  IGNORED_UPSTREAM_CHAIN_IDS as BENCH_IGNORED_UPSTREAM_CHAIN_IDS,
  REGISTRY_URL as BENCH_REGISTRY_URL,
  SELECTORS as BENCH_SELECTORS,
  TESTNET_RE as BENCH_TESTNET_RE,
  analyzeEntropyLogs,
  canonicalizeSlug as benchCanonicalizeSlug,
  computeRegistryParity,
  decodeProviderInfoV2,
  decodeUint128,
  evaluateBenchmarkExitCode,
  isLogRangeLimitError,
  readUint,
  redactErrorText,
} from "../scripts/benchmark-entropy.mjs";

const modules = import.meta.glob("../convex/**/*.ts");

const BASE_NOW = Date.UTC(2026, 11, 21, 14, 0, 0);
const BASE_CHAIN_ID = 8453;
const APE_CHAIN_ID = 33139;
const AVAX_CHAIN_ID = 43114;
const PROVIDER_LOWER = DEFAULT_ENTROPY_PROVIDER.toLowerCase();
const CONSUMER_1 = "0x1111111111111111111111111111111111111111";
const CONSUMER_2 = "0x2222222222222222222222222222222222222222";
const CONVEX_MAX_DOC_BYTES = 1_048_576;

function wordUint(n: bigint | number): string {
  return BigInt(n).toString(16).padStart(64, "0");
}

function wordAddr(addr: string): string {
  return addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function encodeProviderInfoV2Payload(opts: {
  feeInWei: bigint;
  accruedFeesInWei: bigint;
  sequenceNumber: bigint;
  defaultGasLimit: number;
}): string {
  const words = new Array<string>(13).fill(wordUint(0));
  words[0] = wordUint(opts.feeInWei);
  words[1] = wordUint(opts.accruedFeesInWei);
  words[4] = wordUint(13 * 32); // commitmentMetadata offset
  words[5] = wordUint(14 * 32); // uri offset
  words[7] = wordUint(opts.sequenceNumber);
  words[10] = wordAddr(DEFAULT_ENTROPY_PROVIDER);
  words[12] = wordUint(opts.defaultGasLimit);
  // Head offset word (0x20) + 13 struct words + 2 empty dynamic length words
  return "0x" + wordUint(32) + words.join("") + wordUint(0) + wordUint(0);
}

function encodeV1RequestTupleWords(provider: string, seq: bigint): string {
  return [
    wordAddr(provider),
    wordUint(seq),
    wordUint(100), // numHashes
    "0".repeat(64), // commitment
    wordUint(12345), // blockNumber
    wordAddr(CONSUMER_1), // requester
    wordUint(0), // useBlockhash
    wordUint(1), // isRequestWithCallback
  ].join("");
}

function assertFeeInvariant(
  m: { totalFeesUsd: number; daoRevenueUsd: number; providerFeesUsd: number },
  label: string,
) {
  expect(
    Math.abs(m.totalFeesUsd - (m.daoRevenueUsd + m.providerFeesUsd)),
    label,
  ).toBeLessThan(1e-9);
}

function assertSummaryFeeInvariants(
  summary: {
    totals: { totalFeesUsd: number; daoRevenueUsd: number; providerFeesUsd: number };
    chains: Array<{
      chainId: number;
      totalFeesUsd: number;
      daoRevenueUsd: number;
      providerFeesUsd: number;
    }>;
    series: Array<{
      timestamp: number;
      totalFeesUsd: number;
      daoRevenueUsd: number;
      providerFeesUsd: number;
    }>;
  },
  win: string,
) {
  assertFeeInvariant(summary.totals, `${win}:totals`);
  for (const chain of summary.chains) {
    assertFeeInvariant(chain, `${win}:chain:${chain.chainId}`);
  }
  for (const bucket of summary.series) {
    assertFeeInvariant(bucket, `${win}:series:${bucket.timestamp}`);
  }
}

function makeBatchRequest(opts: {
  chainId: number;
  seq: string;
  consumer?: string;
  protocolVersion?: string;
  requestTime?: number;
  requestBlock?: number;
  callbackFailed?: boolean;
  callbackGasUsed?: number;
  revealed?: boolean;
  contractAddress?: string;
  primaryContractAddress?: string;
}) {
  const requestTime = opts.requestTime ?? BASE_NOW - 60_000;
  const requestBlock = opts.requestBlock ?? 1000;
  const revealed = opts.revealed ?? true;
  return {
    dedupKey: makeEntropyDedupKey(
      opts.chainId,
      PROVIDER_LOWER,
      opts.seq,
      opts.contractAddress,
      opts.primaryContractAddress,
    ),
    provider: PROVIDER_LOWER,
    consumer: (opts.consumer ?? CONSUMER_1).toLowerCase(),
    sequenceNumber: opts.seq,
    protocolVersion: opts.protocolVersion ?? "v2",
    requestTxHash: `0xreq${opts.chainId}${opts.seq.padStart(56, "0")}`,
    requestBlock,
    requestTime,
    gasLimit: 250_000,
    feeNative: 0.0001,
    feeUsd: 0.25,
    daoFeeNative: 0.00002,
    daoFeeUsd: 0.05,
    providerFeeUsd: 0.2,
    ...(revealed
      ? {
          reveal: {
            revealTxHash: `0xrev${opts.chainId}${opts.seq.padStart(56, "0")}`,
            revealBlock: requestBlock + 2,
            revealTime: requestTime + 2_000,
            latencySeconds: 2,
            callbackFailed: opts.callbackFailed ?? false,
            callbackGasUsed: opts.callbackGasUsed ?? 80_000,
          },
        }
      : {}),
  };
}

describe("benchmark script parity with TypeScript sources", () => {
  it("matches DEFAULT_ENTROPY_CHAINS across every field", () => {
    expect(BENCH_CHAINS).toHaveLength(DEFAULT_ENTROPY_CHAINS.length);
    for (let i = 0; i < DEFAULT_ENTROPY_CHAINS.length; i++) {
      const src = DEFAULT_ENTROPY_CHAINS[i];
      const b = BENCH_CHAINS[i];
      expect(b.chainId).toBe(src.chainId);
      expect(b.slug).toBe(src.slug);
      expect(b.name).toBe(src.name);
      expect(b.tier).toBe(src.tier);
      expect(b.contractAddresses).toEqual(src.contractAddresses);
      expect(b.finalityLagBlocks).toBe(src.finalityLagBlocks);
      expect(b.defaultChunkSize).toBe(src.defaultChunkSize);
      expect(b.publicRpcUrls).toEqual(src.publicRpcUrls);
      expect(b.nativeSymbol).toBe(src.nativeSymbol);
      expect(b.hermesPriceId).toBe(src.hermesPriceId);
      expect(b.llamaCoinId).toBe(src.llamaCoinId);
      expect(b.explorerName).toBe(src.entropyExplorerChainName);
      expect("deprecated" in b && Boolean(b.deprecated)).toBe(
        Boolean(src.deprecated),
      );
    }
  });

  it("matches DEFAULT_PROVIDER, SELECTORS, EVENT_TOPICS, URLs, TESTNET_RE, IGNORED_UPSTREAM_CHAIN_IDS, and canonicalizeSlug", () => {
    expect(BENCH_DEFAULT_PROVIDER).toBe(DEFAULT_ENTROPY_PROVIDER);
    expect(BENCH_REGISTRY_URL).toBe(PRUNE_REGISTRY_URL);
    expect(BENCH_EVM_CHAINS_URL).toBe(PRUNE_EVM_CHAINS_URL);

    for (const [key, value] of Object.entries(BENCH_SELECTORS)) {
      expect(value).toBe(
        ENTROPY_FUNCTION_SELECTORS[
          key as keyof typeof ENTROPY_FUNCTION_SELECTORS
        ],
      );
    }

    expect(BENCH_EVENT_TOPICS).toEqual({
      V1_REQUESTED: ENTROPY_TOPICS.V1_REQUESTED,
      V1_REQUESTED_WITH_CALLBACK: ENTROPY_TOPICS.V1_REQUESTED_WITH_CALLBACK,
      V2_REQUESTED: ENTROPY_TOPICS.V2_REQUESTED,
      V1_REVEALED: ENTROPY_TOPICS.V1_REVEALED,
      V1_REVEALED_WITH_CALLBACK: ENTROPY_TOPICS.V1_REVEALED_WITH_CALLBACK,
      V2_REVEALED: ENTROPY_TOPICS.V2_REVEALED,
    });

    expect(BENCH_TESTNET_RE.source).toBe(TESTNET_PATTERN.source);
    expect(BENCH_TESTNET_RE.flags).toBe(TESTNET_PATTERN.flags);

    expect([...BENCH_IGNORED_UPSTREAM_CHAIN_IDS].sort((a, b) => a - b)).toEqual(
      [...PRUNE_IGNORED_UPSTREAM_CHAIN_IDS].sort((a, b) => a - b),
    );

    const slugSamples = [
      "fantomsonic",
      "Fantom-Sonic-Mainnet",
      "sonic-mainnet",
      "arbitrum-one",
      "op_mainnet",
      "base",
      "kraken-ink",
    ];
    for (const sample of slugSamples) {
      expect(benchCanonicalizeSlug(sample)).toBe(canonicalizeChainSlug(sample));
    }
    expect(benchCanonicalizeSlug("fantomsonic")).toBe("sonic");
  });
});

describe("benchmark script helper unit tests", () => {
  it("readUint, decodeUint128, and decodeProviderInfoV2 reject empty, truncated, non-hex, and invalid-offset inputs", () => {
    expect(() => readUint("", 0)).toThrow();
    expect(() => readUint("abcd", 0)).toThrow();
    expect(() => readUint("0x" + "0".repeat(64), 0)).toThrow();
    expect(() => readUint("z".repeat(64), 0)).toThrow();
    expect(() => readUint("0".repeat(64), -1)).toThrow();
    expect(() => readUint("0".repeat(64), 1)).toThrow();
    expect(readUint(wordUint(42n), 0)).toBe(42n);

    expect(() => decodeUint128("0x")).toThrow();
    expect(() => decodeUint128("0x" + "0".repeat(62))).toThrow();
    expect(() => decodeUint128("0x" + "g".repeat(64))).toThrow();
    expect(() => decodeUint128(wordUint(5n))).toThrow();
    expect(decodeUint128("0x" + wordUint(150_000_000_000_000_000n))).toBe(
      150_000_000_000_000_000n,
    );

    expect(() => decodeProviderInfoV2("0x")).toThrow();
    expect(() => decodeProviderInfoV2("0x" + "0".repeat(64))).toThrow(); // offset 0 invalid
    expect(() => decodeProviderInfoV2("0x" + wordUint(9999))).toThrow(); // offset OOB
    expect(() => decodeProviderInfoV2("0x" + wordUint(32) + wordUint(1))).toThrow(); // truncated struct
    expect(() =>
      decodeProviderInfoV2("0x" + wordUint(32) + "0".repeat(12 * 64)),
    ).toThrow(); // missing word 12

    const valid = encodeProviderInfoV2Payload({
      feeInWei: 73_211_589_000_000_000n,
      accruedFeesInWei: 999n,
      sequenceNumber: 123456n,
      defaultGasLimit: 500_000,
    });
    expect(decodeProviderInfoV2(valid)).toEqual({
      feeInWei: 73_211_589_000_000_000n,
      accruedFeesInWei: 999n,
      sequenceNumber: 123456n,
      defaultGasLimit: 500_000,
    });
  });

  it("analyzeEntropyLogs throws on non-array, rejects blockTimestamp 0x0, and deduplicates dual V1+V2 logs matching source decoders", () => {
    expect(() => analyzeEntropyLogs(null)).toThrow();
    expect(() => analyzeEntropyLogs({})).toThrow();
    expect(() => analyzeEntropyLogs("bad")).toThrow();

    const baseContract = "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb";
    const secondaryContract = "0x3333333333333333333333333333333333333333";

    const v1ReqLog: EntropyRawLog = {
      address: baseContract,
      topics: [ENTROPY_TOPICS.V1_REQUESTED],
      data: "0x" + encodeV1RequestTupleWords(DEFAULT_ENTROPY_PROVIDER, 42n),
      blockNumber: "0x100",
      blockTimestamp: "0x0", // MUST NOT count as valid timestamp
      transactionHash: "0x" + "1".repeat(64),
      logIndex: "0x0",
    };
    const v2ReqLog: EntropyRawLog = {
      address: baseContract,
      topics: [
        ENTROPY_TOPICS.V2_REQUESTED,
        "0x" + wordAddr(DEFAULT_ENTROPY_PROVIDER),
        "0x" + wordAddr(CONSUMER_1),
        "0x" + wordUint(42n),
      ],
      data: "0x" + "0".repeat(64) + wordUint(250_000) + wordUint(96) + wordUint(0),
      blockNumber: "0x100",
      blockTimestamp: "0x67654321",
      transactionHash: "0x" + "1".repeat(64),
      logIndex: "0x1",
    };
    const v1RevLog: EntropyRawLog = {
      address: baseContract,
      topics: [ENTROPY_TOPICS.V1_REVEALED_WITH_CALLBACK],
      data:
        "0x" +
        encodeV1RequestTupleWords(DEFAULT_ENTROPY_PROVIDER, 42n) +
        "a".repeat(64) +
        "b".repeat(64) +
        "c".repeat(64),
      blockNumber: "0x102",
      blockTimestamp: "0x67654323",
      transactionHash: "0x" + "2".repeat(64),
      logIndex: "0x0",
    };
    const v2RevLog: EntropyRawLog = {
      address: baseContract,
      topics: [
        ENTROPY_TOPICS.V2_REVEALED,
        "0x" + wordAddr(DEFAULT_ENTROPY_PROVIDER),
        "0x" + wordAddr(CONSUMER_1),
        "0x" + wordUint(42n),
      ],
      data:
        "0x" +
        "c".repeat(64) +
        "a".repeat(64) +
        "b".repeat(64) +
        wordUint(0) +
        wordUint(224) +
        wordUint(90_000) +
        wordUint(256) +
        wordUint(0) +
        wordUint(0),
      blockNumber: "0x102",
      blockTimestamp: "0x67654323",
      transactionHash: "0x" + "2".repeat(64),
      logIndex: "0x1",
    };
    // Same sequenceNumber on a secondary V3 proxy MUST remain distinct
    const proxyV2ReqLog: EntropyRawLog = {
      ...v2ReqLog,
      address: secondaryContract,
      transactionHash: "0x" + "3".repeat(64),
    };
    const nonEntropyLog: EntropyRawLog = {
      address: baseContract,
      topics: ["0x" + "f".repeat(64)],
      data: "0x",
      blockNumber: "0x102",
      blockTimestamp: "0x67654323",
      transactionHash: "0x" + "4".repeat(64),
      logIndex: "0x2",
    };

    const allLogs = [
      v1ReqLog,
      v2ReqLog,
      v1RevLog,
      v2RevLog,
      proxyV2ReqLog,
      nonEntropyLog,
    ];
    const stats = analyzeEntropyLogs(allLogs);

    // Cross-check against source decodeEntropyLog + dedupeEntropyRequestedEvents / dedupeEntropyRevealedEvents
    const decoded = allLogs
      .map((l) => decodeEntropyLog(l))
      .filter((e): e is NonNullable<typeof e> => e !== null);
    const reqs = decoded.filter(
      (e): e is EntropyRequestedEvent => e.kind === "requested",
    );
    const revs = decoded.filter(
      (e): e is EntropyRevealedEvent => e.kind === "revealed",
    );
    const dedupReqs = dedupeEntropyRequestedEvents(
      BASE_CHAIN_ID,
      reqs,
      baseContract,
    );
    const dedupRevs = dedupeEntropyRevealedEvents(
      BASE_CHAIN_ID,
      revs,
      baseContract,
    );

    expect(stats.totalLogs).toBe(6);
    expect(stats.entropyLogs).toBe(5);
    expect(stats.rawRequests).toBe(reqs.length);
    expect(stats.rawReveals).toBe(revs.length);
    expect(stats.uniqueRequests).toBe(dedupReqs.length);
    expect(stats.uniqueReveals).toBe(dedupRevs.length);
    expect(stats.validTimestamps).toBe(4); // v1ReqLog has 0x0 timestamp
    expect(stats.decodeErrors).toBe(0);
  });

  it("computeRegistryParity ignores 42793/8217, supports object-map payloads, and detects deprecated-only chains", () => {
    const contractsMap = {
      etherlink: {
        chain: "etherlink",
        address: "0x1000000000000000000000000000000000000001",
      },
      kaia: {
        chain: "kaia",
        address: "0x1000000000000000000000000000000000000002",
      },
      baseOld: {
        chain: "base",
        address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
        deprecated: true,
      },
      baseNew: {
        chain: "base",
        address: "0x3333333333333333333333333333333333333333",
        deprecated: false,
      },
      abstractOld: {
        chain: "abstract",
        address: "0x5a4a369F4db5df2054994AF031b7b23949b98c0e",
        deprecated: true,
      },
      abstractActive: {
        chain: "abstract",
        address: "0x5a4a369F4db5df2054994AF031b7b23949b98c0e",
        deprecated: false,
      },
      optimismOld: {
        chain: "optimism",
        address: "0xdF21D137Aadc95588205586636710ca2890538d5",
        deprecated: true,
      },
      b3: {
        chain: "b3",
        address: "0x2000000000000000000000000000000000000003",
      },
      testnetEntry: {
        chain: "base_sepolia",
        address: "0x3000000000000000000000000000000000000004",
      },
    };
    const evmChainsMap = {
      etherlink: { networkId: 42793, mainnet: true },
      kaia: { networkId: 8217, mainnet: true },
      base: { networkId: 8453, mainnet: true },
      abstract: { networkId: 2741, mainnet: true },
      optimism: { networkId: 10, mainnet: true },
      b3: { networkId: 8333, mainnet: true },
      base_sepolia: { networkId: 84532, mainnet: false },
    };

    const parity = computeRegistryParity(contractsMap, evmChainsMap, BENCH_CHAINS);
    expect(parity.totalEntries).toBe(9);
    expect(parity.discovered).toEqual(["b3 (8333)"]);
    expect(parity.deprecatedIds).toEqual([10]);
  });

  it("redactErrorText strips API keys, tokens, secrets, and Bearer headers", () => {
    const raw =
      "fetch failed https://lb.drpc.org/ogrpc?network=base&dkey=supersecret123&api_key=abc&apikey=def&token=ghi&secret=jkl Bearer eyJhbGciOiJIUzI1NiJ9.foo";
    const redacted = redactErrorText(raw);
    expect(redacted).not.toContain("supersecret123");
    expect(redacted).not.toContain("=abc");
    expect(redacted).not.toContain("=def");
    expect(redacted).not.toContain("=ghi");
    expect(redacted).not.toContain("=jkl");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9.foo");
    expect(redacted).toContain("[REDACTED]");
  });

  it("evaluateBenchmarkExitCode enforces non-zero exits on active failures only", () => {
    const okActive = {
      name: "Base",
      chainId: 8453,
      deprecated: false,
      bestRpc: "base-rpc.publicnode.com",
      feeInvariant: "OK",
      logError: "",
      error: "",
    };
    const failingDeprecated = {
      name: "Abstract*",
      chainId: 2741,
      deprecated: true,
      bestRpc: "—",
      feeInvariant: "ERR",
      logError: "HTTP 503",
      error: "timeout",
    };

    // Passing active chains + broken deprecated chain + newly discovered upstream chains => exit 0
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [okActive, failingDeprecated],
        prices: [{ symbol: "ETH", llamaCoinId: "coingecko:ethereum", price: "$3000.00" }],
        parity: { totalEntries: 10, discovered: ["b3 (8333)", "sanko (1996)"], deprecatedIds: [2741] },
      }).exitCode,
    ).toBe(0);

    // Active RPC unreachable => exit 1
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [{ ...okActive, bestRpc: "—" }],
      }).exitCode,
    ).toBe(1);

    // Active feeInvariant mismatch => exit 1
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [{ ...okActive, feeInvariant: "DIFF(1)" }],
      }).exitCode,
    ).toBe(1);

    // Active logError => exit 1
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [{ ...okActive, logError: "range exceeded" }],
      }).exitCode,
    ).toBe(1);

    // Missing price => exit 1
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [okActive],
        prices: [{ symbol: "MON", llamaCoinId: "coingecko:monad", price: "MISSING" }],
      }).exitCode,
    ).toBe(1);

    // Price error => exit 1
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [okActive],
        priceError: "DeFiLlama HTTP 500",
      }).exitCode,
    ).toBe(1);

    // Registry parity outage => exit 1
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [okActive],
        parityError: "Registry HTTP 503",
      }).exitCode,
    ).toBe(1);

    // Log decodeErrors on active chain => exit 1
    expect(
      evaluateBenchmarkExitCode({
        chainResults: [{ ...okActive, decodeErrors: 2 }],
      }).exitCode,
    ).toBe(1);

    // Malformed V2 topic & truncated 128-510 char V1 data increment decodeErrors without polluting validTimestamps
    const badStats = analyzeEntropyLogs([
      {
        address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
        topics: [BENCH_EVENT_TOPICS.V2_REQUESTED], // missing indexed topics
        data: "0x",
        blockTimestamp: "0x67000000",
      },
      {
        address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
        topics: [BENCH_EVENT_TOPICS.V1_REQUESTED],
        data: "0x" + "0".repeat(256), // 128..510 hex chars => truncated V1 tuple
        blockTimestamp: "0x67000001",
      },
    ]);
    expect(badStats.entropyLogs).toBe(2);
    expect(badStats.decodeErrors).toBe(2);
    expect(badStats.validTimestamps).toBe(0);
    expect(badStats.uniqueRequests).toBe(0);

    // isLogRangeLimitError matches HTTP 413 and HTTP 400 -32602 range errors, rejects 429 / rate limits
    const err413 = Object.assign(new Error("HTTP 413"), { status: 413 });
    const err400Range = Object.assign(
      new Error("HTTP 400 RPC -32602: Block range too large"),
      { status: 400, code: -32602 },
    );
    const err429 = Object.assign(
      new Error("HTTP 429 RPC -32005: Rate limit exceeded"),
      { status: 429, code: -32005 },
    );
    const errCuLimit = Object.assign(
      new Error("RPC -32005: Compute units limit exceeded"),
      { code: -32005 },
    );
    expect(isLogRangeLimitError(err413)).toBe(true);
    expect(isLogRangeLimitError(err400Range)).toBe(true);
    expect(isLogRangeLimitError(err429)).toBe(false);
    expect(isLogRangeLimitError(errCuLimit)).toBe(false);
  });
});

describe("entropy fee, withdrawal, and price feed helpers", () => {
  it("extracts pure provider fee from total getFeeV2 without double-counting pythFeeWei", () => {
    const pythFee = 150_000_000_000_000_000n;
    const providerFee = 73_211_589_000_000_000n;
    const totalFeeV2 = pythFee + providerFee;
    expect(extractProviderFeeWei(totalFeeV2, pythFee, "0")).toBe(
      providerFee.toString(),
    );

    expect(extractProviderFeeWei(10n, 50n, "12345")).toBe("12345");
  });

  it("computes exact provider earned delta when mid-tick withdrawal lowers currAccrued below prevAccrued", () => {
    expect(computeProviderEarnedDeltaWei(100n, 30n, 80n)).toBe(10n);
    expect(computeProviderEarnedDeltaWei(100n, 125n, 0n)).toBe(25n);
    expect(computeProviderEarnedDeltaWei(100n, 0n, 100n)).toBe(0n);
    expect(computeProviderEarnedDeltaWei(100n, 50n, 10n)).toBe(0n);
  });

  it("builds unique price feeds dynamically from active chain docs (AVAX/POL) with exact 6-symbol fallback", () => {
    const feeds = buildPriceFeedsFromChains([
      {
        nativeSymbol: "AVAX",
        hermesPriceId:
          "0x93da3352f9f1d105fdfe4971cfa80e9dd777bfc5d0f683ebb6e1294b92137bb7",
        llamaCoinId: "coingecko:avalanche-2",
        active: true,
      },
      {
        nativeSymbol: "POL",
        hermesPriceId:
          "0xffd11c5a1cfd42f80afb2df4d9f264c15f956d68153335374ec10722edd70472",
        llamaCoinId: "coingecko:polygon-ecosystem-token",
        active: true,
      },
      {
        nativeSymbol: "avax",
        hermesPriceId: "0xduplicate",
        llamaCoinId: "coingecko:duplicate",
        active: true,
      },
      {
        nativeSymbol: "DEAD",
        hermesPriceId: "0xdead",
        llamaCoinId: "coingecko:dead",
        active: false,
      },
      {
        nativeSymbol: "NEW",
        hermesPriceId: "",
        llamaCoinId: "coingecko:new",
        active: true,
      },
    ]);

    expect(feeds.map((f) => f.nativeSymbol)).toEqual(["AVAX", "POL"]);

    const fallback = buildPriceFeedsFromChains([]);
    expect(fallback.map((f) => f.nativeSymbol)).toEqual([
      "APE",
      "MON",
      "HYPE",
      "ETH",
      "S",
      "BERA",
    ]);
  });

  it("does not mark a chain deprecated during V2 -> V3 migration when an active entry exists", () => {
    const known = DEFAULT_ENTROPY_CHAINS.map((c) => ({
      chainId: c.chainId,
      slug: c.slug,
      entropyExplorerChainName: c.entropyExplorerChainName,
    }));

    const res = resolveRegistryChanges(
      [
        {
          chain: "base",
          address: "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb",
          deprecated: true,
        },
        {
          chain: "base",
          address: "0x3333333333333333333333333333333333333333",
          deprecated: false,
        },
        {
          chain: "optimism",
          address: "0xdF21D137Aadc95588205586636710ca2890538d5",
          deprecated: true,
        },
      ],
      known,
    );

    expect(res.deprecatedChainIds).toEqual([10]);
    expect(res.deprecatedChainIds).not.toContain(BASE_CHAIN_ID);
  });
});

describe("entropy extensibility & benchmark drills", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BASE_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("V3 upgrade end-to-end drill: isolates identical sequenceNumber across V2 contractAddresses[0] and V3 contractAddresses[1]", async () => {
    const v3ReqTopic = eventTopic0("EntropyV3Requested(address,address,uint64)");
    const v3RevTopic = eventTopic0("EntropyV3Revealed(address,address,uint64,bool)");
    const v2Proxy = "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb";
    const v3Proxy = "0x3333333333333333333333333333333333333333";

    ENTROPY_EVENT_DECODERS.set(v3ReqTopic, (log) => ({
      protocolVersion: "v3",
      contractAddress: log.address.toLowerCase(),
      blockNumber: Number(log.blockNumber),
      transactionHash: log.transactionHash.toLowerCase(),
      logIndex: Number(log.logIndex),
      removed: false,
      topic0: v3ReqTopic,
      kind: "requested",
      eventName: "RequestedWithCallback",
      provider: PROVIDER_LOWER,
      caller: CONSUMER_1,
      sequenceNumber: "777",
      userContribution: "0x" + "0".repeat(64),
      gasLimit: 300_000,
      useBlockhash: false,
      isRequestWithCallback: true,
      extraArgs: null,
    }));
    ENTROPY_EVENT_DECODERS.set(v3RevTopic, (log) => ({
      protocolVersion: "v3",
      contractAddress: log.address.toLowerCase(),
      blockNumber: Number(log.blockNumber),
      transactionHash: log.transactionHash.toLowerCase(),
      logIndex: Number(log.logIndex),
      removed: false,
      topic0: v3RevTopic,
      kind: "revealed",
      eventName: "RevealedWithCallback",
      provider: PROVIDER_LOWER,
      caller: CONSUMER_1,
      sequenceNumber: "777",
      randomNumber: "0x" + "a".repeat(64),
      userContribution: "0x" + "0".repeat(64),
      providerContribution: "0x" + "b".repeat(64),
      callbackFailed: false,
      callbackReturnValue: null,
      callbackGasUsed: 90_000,
      extraArgs: null,
    }));

    try {
      const rawReq: EntropyRawLog = {
        address: v3Proxy,
        topics: [v3ReqTopic],
        data: "0x",
        blockNumber: 5000,
        transactionHash: "0x" + "1".repeat(64),
        logIndex: 0,
      };
      const rawRev: EntropyRawLog = {
        address: v3Proxy,
        topics: [v3RevTopic],
        data: "0x",
        blockNumber: 5002,
        transactionHash: "0x" + "2".repeat(64),
        logIndex: 1,
      };

      const decodedReq = decodeEntropyLog(rawReq);
      const decodedRev = decodeEntropyLog(rawRev);
      expect(decodedReq?.kind).toBe("requested");
      expect(decodedRev?.kind).toBe("revealed");
      if (decodedReq?.kind !== "requested" || decodedRev?.kind !== "revealed") {
        throw new Error("Expected V3 requested & revealed events");
      }

      const t = convexTest(schema, modules);
      await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
        now: BASE_NOW,
      });

      // Configure Base with both legacy V2 proxy and new V3 proxy
      await t.run(async (ctx) => {
        const base = await ctx.db
          .query("pythEntropyChains")
          .withIndex("by_chainId", (q) => q.eq("chainId", BASE_CHAIN_ID))
          .unique();
        if (base) {
          await ctx.db.patch(base._id, {
            contractAddresses: [v2Proxy, v3Proxy],
          });
        }
      });

      await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
        chainId: BASE_CHAIN_ID,
        syncedAt: BASE_NOW,
        nextSyncAt: BASE_NOW + 30 * 60_000,
        requests: [
          makeBatchRequest({
            chainId: BASE_CHAIN_ID,
            seq: "777",
            protocolVersion: "v2",
            contractAddress: v2Proxy,
            primaryContractAddress: v2Proxy,
            requestTime: BASE_NOW - 20_000,
          }),
          {
            dedupKey: makeEntropyDedupKey(
              BASE_CHAIN_ID,
              decodedReq.provider,
              decodedReq.sequenceNumber,
              decodedReq.contractAddress,
              v2Proxy,
            ),
            provider: decodedReq.provider,
            consumer: decodedReq.caller,
            sequenceNumber: decodedReq.sequenceNumber,
            protocolVersion: decodedReq.protocolVersion,
            requestTxHash: decodedReq.transactionHash,
            requestBlock: decodedReq.blockNumber,
            requestTime: BASE_NOW - 10_000,
            gasLimit: decodedReq.gasLimit,
            feeNative: 0.0001,
            feeUsd: 0.3,
            daoFeeNative: 0.00002,
            daoFeeUsd: 0.06,
            providerFeeUsd: 0.24,
            reveal: {
              revealTxHash: decodedRev.transactionHash,
              revealBlock: decodedRev.blockNumber,
              revealTime: BASE_NOW - 8_000,
              latencySeconds: 2,
              callbackFailed: decodedRev.callbackFailed,
              callbackGasUsed: decodedRev.callbackGasUsed,
            },
          },
        ],
        orphanReveals: [],
      });

      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h", "all"],
        refreshConsumers: true,
      });

      for (const win of ["24h", "all"] as const) {
        const summary = await t.query(api.pythEntropy.getSummary, {
          window: win,
        });
        expect(summary).not.toBeNull();
        expect(summary!.totals.requests).toBe(2);
        expect(summary!.totals.byVersion.v2).toBe(1);
        expect(summary!.totals.byVersion.v3).toBe(1);
        expect(versionBreakdown(summary!.totals.byVersion).v3plus).toBe(1);
        assertSummaryFeeInvariants(summary!, win);
      }
    } finally {
      ENTROPY_EVENT_DECODERS.delete(v3ReqTopic);
      ENTROPY_EVENT_DECODERS.delete(v3RevTopic);
    }
  });

  it("dynamic chain lifecycle drill: add AVAX multi-address chain, ingest, pause, purge, decrement consumers, strip rollups, rebuild all 4 windows", async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
      now: BASE_NOW,
    });

    const avaxV2 = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const avaxV3 = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const upserted = await t.mutation(internal.pythEntropyAdmin.upsertChain, {
      chainId: AVAX_CHAIN_ID,
      slug: "avalanche",
      name: "Avalanche",
      nativeSymbol: "AVAX",
      hermesPriceId:
        "0x93da3352f9f1d105fdfe4971cfa80e9dd777bfc5d0f683ebb6e1294b92137bb7",
      llamaCoinId: "coingecko:avalanche-2",
      tier: 2,
      contractAddresses: [avaxV2, avaxV3],
      drpcSlug: "avalanche",
      publicRpcUrls: ["https://api.avax.network/ext/bc/C/rpc"],
      explorerBaseUrl: "https://snowtrace.io",
      entropyExplorerChainName: "avalanche",
    });
    expect(upserted.created).toBe(true);

    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: BASE_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 30 * 60_000,
      requests: [
        makeBatchRequest({
          chainId: BASE_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_1,
        }),
      ],
      orphanReveals: [],
    });
    await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
      chainId: AVAX_CHAIN_ID,
      syncedAt: BASE_NOW,
      nextSyncAt: BASE_NOW + 60 * 60_000,
      requests: [
        makeBatchRequest({
          chainId: AVAX_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_1,
          contractAddress: avaxV2,
          primaryContractAddress: avaxV2,
        }),
        makeBatchRequest({
          chainId: AVAX_CHAIN_ID,
          seq: "1",
          consumer: CONSUMER_2,
          protocolVersion: "v3",
          contractAddress: avaxV3,
          primaryContractAddress: avaxV2,
        }),
      ],
      orphanReveals: [],
    });

    const beforeSyncState = await t.run(async (ctx) =>
      ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
    );
    expect(beforeSyncState?.totalConsumersAllTime).toBe(3);

    const activeBeforePause = await t.run(async (ctx) =>
      (await ctx.db.query("pythEntropyChains").collect()).filter((c) => c.active)
        .length,
    );

    const paused = await t.mutation(internal.pythEntropyAdmin.setChainActive, {
      chainId: AVAX_CHAIN_ID,
      active: false,
    });
    expect(paused.status).toBe("paused");
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());

    const afterPause = await t.query(api.pythEntropy.getSummary, {
      window: "all",
    });
    expect(afterPause!.totals.activeChains).toBe(activeBeforePause - 1);
    const avaxSummary = afterPause?.chains.find((c) => c.chainId === AVAX_CHAIN_ID);
    expect(avaxSummary?.status).toBe("paused");
    expect(avaxSummary?.requests).toBe(2);
    assertSummaryFeeInvariants(afterPause!, "pause:all");

    const removed = await t.mutation(internal.pythEntropyAdmin.removeChain, {
      chainId: AVAX_CHAIN_ID,
      purgeData: true,
    });
    expect(removed.removed).toBe(true);
    expect(removed.purgedConsumerAllTime).toBe(2);
    expect(removed.strippedRollups).toBe(3);
    expect(removed.rescheduled).toBe(false);

    await t.finishAllScheduledFunctions(() => vi.runAllTimers());

    const afterSyncState = await t.run(async (ctx) =>
      ctx.db
        .query("pythEntropySyncState")
        .withIndex("by_key", (q) => q.eq("key", "main"))
        .unique(),
    );
    expect(afterSyncState?.totalConsumersAllTime).toBe(1);

    for (const win of ["24h", "7d", "30d", "all"] as const) {
      const s = await t.query(api.pythEntropy.getSummary, { window: win });
      expect(s).not.toBeNull();
      expect(s!.totals.requests).toBe(1);
      expect(s!.chains.some((c) => c.chainId === AVAX_CHAIN_ID)).toBe(false);
      assertSummaryFeeInvariants(s!, `removed:${win}`);
    }

    const rollupKeys = await t.run(async (ctx) => {
      const h = await ctx.db.query("pythEntropyHourlyRollups").collect();
      const d = await ctx.db.query("pythEntropyDailyRollups").collect();
      const m = await ctx.db.query("pythEntropyMonthlyRollups").collect();
      return [...h, ...d, ...m].map(
        (r) => JSON.parse(r.byChainJson) as Record<string, unknown>,
      );
    });
    for (const obj of rollupKeys) {
      expect(String(AVAX_CHAIN_ID) in obj).toBe(false);
      expect(String(BASE_CHAIN_ID) in obj).toBe(true);
    }
  });

  it("10-active-chain multi-bucket storage, payload & CallbackFailed benchmark (lean + full tape modes)", async () => {
    const activeChains = DEFAULT_ENTROPY_CHAINS.filter((c) => !c.deprecated);
    expect(activeChains).toHaveLength(10);

    // Build timestamps spanning 24 hourly, 31 daily (includes 8 daily for 7d), and 4 monthly buckets
    const hourlyTimes = Array.from(
      { length: 24 },
      (_, h) => BASE_NOW - h * HOUR_MS - 1_000,
    );
    const olderDailyTimes = Array.from(
      { length: 30 },
      (_, i) => BASE_NOW - (i + 1) * DAY_MS - 1_000,
    );
    const olderMonthlyTimes = [
      Date.UTC(2026, 8, 15, 12, 0, 0), // Sep 2026
      Date.UTC(2026, 9, 15, 12, 0, 0), // Oct 2026
      Date.UTC(2026, 10, 15, 12, 0, 0), // Nov 2026
    ];

    const seedAndMeasure = async (tapeMode: "lean" | "full") => {
      const t = convexTest(schema, modules);
      await t.mutation(internal.pythEntropyAdmin.seedDefaultChains, {
        now: BASE_NOW,
      });

      const encoder = new TextEncoder();

      // Seed all 10 active chains with 24 hourly + 30 older daily + 3 older monthly
      // requests (57/chain = 570 total), plus 2 callbackFailed requests on Base and ApeChain
      // in a single batch tick so we verify lean (25 fulfilled cap + 100% callback_failed) vs full.
      let totalConsumers = 0;
      for (let cIdx = 0; cIdx < activeChains.length; cIdx++) {
        const chain = activeChains[cIdx];
        const reqs = [];
        let seqCounter = 1;

        for (let h = 0; h < hourlyTimes.length; h++) {
          // 6 distinct consumers per chain => 60 unique consumers across all 10 chains in last 24h
          const consumerIndex = cIdx * 6 + (h % 6) + 1;
          totalConsumers = Math.max(totalConsumers, consumerIndex);
          reqs.push(
            makeBatchRequest({
              chainId: chain.chainId,
              seq: String(seqCounter++),
              consumer: `0x${consumerIndex.toString(16).padStart(40, "0")}`,
              requestTime: hourlyTimes[h],
              callbackFailed: false,
            }),
          );
        }

        // Extra 2 fulfilled + 2 callbackFailed in the latest hour on Base & ApeChain
        // (28 total in 24h tick => >25 fulfilled cap for lean mode)
        if (chain.chainId === BASE_CHAIN_ID || chain.chainId === APE_CHAIN_ID) {
          for (let extra = 0; extra < 2; extra++) {
            reqs.push(
              makeBatchRequest({
                chainId: chain.chainId,
                seq: String(seqCounter++),
                consumer: `0x${(cIdx * 6 + extra + 1).toString(16).padStart(40, "0")}`,
                requestTime: BASE_NOW - 500 - extra * 10,
                callbackFailed: false,
              }),
            );
          }
          for (let fail = 0; fail < 2; fail++) {
            reqs.push(
              makeBatchRequest({
                chainId: chain.chainId,
                seq: String(seqCounter++),
                consumer: `0x${(cIdx * 6 + fail + 1).toString(16).padStart(40, "0")}`,
                requestTime: BASE_NOW - 200 - fail * 10,
                callbackFailed: true,
                callbackGasUsed: 120_000,
              }),
            );
          }
        }

        for (const ts of olderDailyTimes) {
          reqs.push(
            makeBatchRequest({
              chainId: chain.chainId,
              seq: String(seqCounter++),
              consumer: `0x${(cIdx * 6 + 1).toString(16).padStart(40, "0")}`,
              requestTime: ts,
            }),
          );
        }

        for (const ts of olderMonthlyTimes) {
          reqs.push(
            makeBatchRequest({
              chainId: chain.chainId,
              seq: String(seqCounter++),
              consumer: `0x${(cIdx * 6 + 1).toString(16).padStart(40, "0")}`,
              requestTime: ts,
            }),
          );
        }

        await t.mutation(internal.pythEntropy.applyChainSyncBatch, {
          chainId: chain.chainId,
          syncedAt: BASE_NOW,
          nextSyncAt: BASE_NOW + 30 * 60_000,
          tapeMode,
          requests: reqs,
          orphanReveals: [],
        });
      }

      // Verify exact callback_failed retention and lean vs full fulfilled count on Base:
      const baseRecentRows = await t.run(async (ctx) =>
        ctx.db
          .query("pythEntropyRecentRequests")
          .withIndex("by_chainId_and_requestTime", (q) =>
            q.eq("chainId", BASE_CHAIN_ID),
          )
          .collect(),
      );
      const baseFailed = baseRecentRows.filter((r) => r.status === "callback_failed");
      const baseFulfilled = baseRecentRows.filter((r) => r.status === "fulfilled");
      expect(baseFailed).toHaveLength(2);
      expect(baseFailed.every((r) => r.callbackGasUsed === 120_000)).toBe(true);
      if (tapeMode === "lean") {
        expect(baseFulfilled).toHaveLength(25);
      } else {
        expect(baseFulfilled.length).toBeGreaterThan(25);
      }

      await t.mutation(internal.pythEntropy.rebuildSummaryCache, {
        now: BASE_NOW,
        windows: ["24h", "7d", "30d", "all"],
        refreshConsumers: true,
      });

      const [cacheDocs, recentPage, chainsStatus, monthlyCount] =
        await Promise.all([
          t.run(async (ctx) => ctx.db.query("pythEntropySummaryCache").collect()),
          t.query(api.pythEntropy.getRecentRequests, { limit: 50 }),
          t.query(api.pythEntropy.getChainsStatus, {}),
          t.run(async (ctx) =>
            (await ctx.db.query("pythEntropyMonthlyRollups").collect()).length,
          ),
        ]);

      expect(monthlyCount).toBe(4);
      expect(cacheDocs).toHaveLength(4);
      expect(recentPage).toHaveLength(50);

      for (const doc of cacheDocs) {
        const bytes = encoder.encode(doc.payloadJson).byteLength;
        expect(bytes, `${tapeMode}:cache:${doc.key}`).toBeLessThan(
          CONVEX_MAX_DOC_BYTES,
        );
        // Honest multi-chain budgets (10 active chains, 50 top consumers, multi-bucket series)
        expect(bytes, `${tapeMode}:cache:${doc.key}:budget`).toBeLessThan(262_144);
      }

      expect(
        encoder.encode(JSON.stringify(recentPage)).byteLength,
      ).toBeLessThan(131_072);
      expect(
        encoder.encode(JSON.stringify(chainsStatus)).byteLength,
      ).toBeLessThan(65_536);

      for (const win of ["24h", "7d", "30d", "all"] as const) {
        const summary = await t.query(api.pythEntropy.getSummary, { window: win });
        expect(summary).not.toBeNull();
        expect(summary!.topConsumers).toHaveLength(50);
        expect(summary!.totals.uniqueConsumers).toBe(totalConsumers);
        expect(summary!.totals.callbackFailed).toBe(4);
        assertSummaryFeeInvariants(summary!, `${tapeMode}:${win}`);

        const baseRow = summary!.chains.find((c) => c.chainId === BASE_CHAIN_ID);
        expect(baseRow?.callbackFailed).toBe(2);
      }

      // Check bucket coverage on each window
      const s24h = await t.query(api.pythEntropy.getSummary, { window: "24h" });
      const s7d = await t.query(api.pythEntropy.getSummary, { window: "7d" });
      const s30d = await t.query(api.pythEntropy.getSummary, { window: "30d" });
      const sAll = await t.query(api.pythEntropy.getSummary, { window: "all" });
      expect(s24h!.series.length).toBe(24);
      expect(s7d!.series.length).toBe(8);
      expect(s30d!.series.length).toBe(31);
      expect(sAll!.series.length).toBe(4);
    };

    await seedAndMeasure("lean");
    await seedAndMeasure("full");
  });
});
