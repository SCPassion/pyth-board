import { describe, expect, it } from "vitest";
import {
  DEFAULT_ENTROPY_CHAINS,
  DEFAULT_ENTROPY_PROVIDER,
  ENTROPY_TOPICS,
  buildDrpcUrl,
  decodeAddressResult,
  decodeEntropyLog,
  decodeProviderInfoV2Result,
  decodeUint128Result,
  encodeGetAccruedPythFeesCall,
  encodeGetDefaultProviderCall,
  encodeGetFeeV2Call,
  encodeGetFeeV2WithProviderCall,
  encodeGetProviderInfoV2Call,
  encodeGetPythFeeCall,
  eventTopic0,
  functionSelector,
  getEntropyExplorerUrl,
  getEntropyTopic0List,
  getUniqueEntropyPriceFeeds,
  isValidChecksumAddress,
  keccak256,
  toChecksumAddress,
} from "@/lib/entropy";
import type { EntropyRawLog } from "@/lib/entropy";

const wordUint = (v: bigint | number): string =>
  BigInt(v).toString(16).padStart(64, "0");
const wordAddr = (addr: string): string =>
  addr.replace(/^0x/i, "").toLowerCase().padStart(64, "0");
const wordBool = (v: boolean): string => wordUint(v ? 1 : 0);
const wordBytes32 = (b: string): string =>
  b.replace(/^0x/i, "").toLowerCase().padEnd(64, "0");

function encodeDynamicBytes(hexNo0x: string): string {
  const byteLen = hexNo0x.length / 2;
  const paddedLen = Math.ceil(byteLen / 32) * 32;
  return wordUint(byteLen) + hexNo0x.padEnd(paddedLen * 2, "0");
}

function encodeStaticV1RequestTuple(args: {
  provider: string;
  sequenceNumber: bigint;
  numHashes: number;
  commitment: string;
  blockNumber: bigint;
  requester: string;
  useBlockhash: boolean;
  isRequestWithCallback: boolean;
}): string {
  return (
    wordAddr(args.provider) +
    wordUint(args.sequenceNumber) +
    wordUint(args.numHashes) +
    wordBytes32(args.commitment) +
    wordUint(args.blockNumber) +
    wordAddr(args.requester) +
    wordBool(args.useBlockhash) +
    wordBool(args.isRequestWithCallback)
  );
}

const PROVIDER = "0x52DeaA1c84233F7bb8C8A45baeDE41091c616506";
const CALLER = "0x1111111111111111111111111111111111111111";
const RECIPIENT = "0x2222222222222222222222222222222222222222";
const CONTRACT = "0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb";
const TX_HASH =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const USER_RAND =
  "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
const PROV_RAND =
  "0xfedcba0987654321fedcba0987654321fedcba0987654321fedcba0987654321";
const FINAL_RAND =
  "0x9999999999999999999999999999999999999999999999999999999999999999";

function makeLog(topics: string[], data: string): EntropyRawLog {
  return {
    address: CONTRACT.toLowerCase(),
    topics,
    data: data.startsWith("0x") ? data : "0x" + data,
    blockNumber: "0x100",
    blockHash:
      "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    transactionHash: TX_HASH,
    logIndex: "0x2",
    removed: false,
  };
}

describe("keccak256 and address helpers", () => {
  it("matches known Ethereum keccak256 test vectors", () => {
    expect(keccak256("")).toBe(
      "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
    );
    expect(keccak256("abc")).toBe(
      "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
    );
    expect(eventTopic0("Transfer(address,address,uint256)")).toBe(
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
    );
    expect(eventTopic0("Upgraded(address)")).toBe(
      "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b",
    );
    expect(functionSelector("transfer(address,uint256)")).toBe("0xa9059cbb");
  });

  it("handles multi-block input (>136 bytes) accurately", () => {
    // 200 bytes of 'a' — spans 2 Keccak-256 rate blocks (cross-checked vs @noble/hashes)
    const longInput = "a".repeat(200);
    expect(keccak256(longInput)).toBe(
      "0x96ea54061def936c4be90b518992fdc6f12f535068a256229aca54267b4d084d",
    );
  });

  it("matches @noble/hashes topic0 and selector vectors for Entropy V2", () => {
    expect(ENTROPY_TOPICS.V2_REQUESTED).toBe(
      "0x209bbfee3369097c31c36ce42994bdcac394866c881f603fb6296f240d6c37db",
    );
    expect(ENTROPY_TOPICS.V2_REVEALED).toBe(
      "0x2231996cc9de260d163cd345089fea7819252b40215c738556aa144a0a11ed47",
    );
    expect(ENTROPY_TOPICS.V2_WITHDRAWAL).toBe(
      "0x1df589989558acb66e48be55ae76b555f1075333b1ced9e827a685ae2821967f",
    );
    expect(encodeGetProviderInfoV2Call(PROVIDER).slice(0, 10)).toBe("0x2f9b787b");
    expect(encodeGetAccruedPythFeesCall()).toBe("0xc970835c");
    expect(encodeGetFeeV2Call()).toBe("0x8204b67a");
    expect(encodeGetFeeV2Call(100_000).slice(0, 10)).toBe("0xca1642e1");
  });

  it("verifies EIP-55 checksums", () => {
    expect(toChecksumAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed")).toBe(
      "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    );
    expect(isValidChecksumAddress(DEFAULT_ENTROPY_PROVIDER)).toBe(true);
  });
});

describe("DEFAULT_ENTROPY_CHAINS registry", () => {
  it("contains all 10 default mainnets with valid checksummed 42-char addresses", () => {
    expect(DEFAULT_ENTROPY_CHAINS).toHaveLength(10);
    const ids = new Set<number>();
    const slugs = new Set<string>();

    for (const chain of DEFAULT_ENTROPY_CHAINS) {
      expect(ids.has(chain.chainId)).toBe(false);
      expect(slugs.has(chain.slug)).toBe(false);
      ids.add(chain.chainId);
      slugs.add(chain.slug);

      expect(chain.contractAddresses.length).toBeGreaterThanOrEqual(1);
      for (const addr of chain.contractAddresses) {
        expect(addr).toMatch(/^0x[0-9a-fA-F]{40}$/);
        expect(isValidChecksumAddress(addr)).toBe(true);
      }
      expect(isValidChecksumAddress(chain.defaultProvider)).toBe(true);
      expect(chain.hermesPriceId).toMatch(/^0x[0-9a-f]{64}$/);
      expect(chain.llamaCoinId).toMatch(/^coingecko:/);
      expect(chain.publicRpcUrls.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("has 6 unique native gas token price feeds for the default mainnets", () => {
    const feeds = getUniqueEntropyPriceFeeds();
    expect(feeds).toHaveLength(6);
    const symbols = feeds.map((f) => f.nativeSymbol).sort();
    expect(symbols).toEqual([
      "APE",
      "BERA",
      "ETH",
      "HYPE",
      "MON",
      "S",
    ]);
  });

  it("sets HyperEVM minChunkSize=50, maxChunksPerTick=40, Monad/Arbitrum maxChunksPerTick=30, Ink tier=1, and Base post-Denim 200ms settings", () => {
    const hyper = DEFAULT_ENTROPY_CHAINS.find((c) => c.slug === "hyperevm");
    const monad = DEFAULT_ENTROPY_CHAINS.find((c) => c.slug === "monad");
    const arbitrum = DEFAULT_ENTROPY_CHAINS.find((c) => c.slug === "arbitrum");
    const ink = DEFAULT_ENTROPY_CHAINS.find((c) => c.slug === "ink");
    const base = DEFAULT_ENTROPY_CHAINS.find((c) => c.slug === "base");
    expect(hyper?.defaultChunkSize).toBe(1000);
    expect(hyper?.minChunkSize).toBe(50);
    expect(hyper?.maxChunksPerTick).toBe(40);
    expect(monad?.defaultChunkSize).toBe(1000);
    expect(monad?.minChunkSize).toBe(100);
    expect(monad?.maxChunksPerTick).toBe(30);
    expect(arbitrum?.maxChunksPerTick).toBe(30);
    expect(ink?.tier).toBe(1);
    expect(base?.finalityLagBlocks).toBe(50);
    expect(base?.defaultChunkSize).toBe(2000);
    expect(base?.minChunkSize).toBe(100);
    expect(base?.maxChunksPerTick).toBe(30);
  });

  it("builds dRPC and Entropy Explorer URLs cleanly", () => {
    expect(buildDrpcUrl("monad-mainnet", "secret")).toBe(
      "https://lb.drpc.org/ogrpc?network=monad-mainnet&dkey=secret",
    );
    expect(getEntropyExplorerUrl("base", "0xabc")).toBe(
      "https://entropy-explorer.pyth.network/?chain=base&search=0xabc",
    );
  });
});

describe("decodeEntropyLog", () => {
  it("exposes all registered topic0 hashes for single-pass eth_getLogs", () => {
    const topics = getEntropyTopic0List();
    expect(topics.length).toBeGreaterThanOrEqual(15);
    expect(topics).toContain(ENTROPY_TOPICS.V2_REQUESTED);
    expect(topics).toContain(ENTROPY_TOPICS.V2_REVEALED);
    expect(topics).toContain(ENTROPY_TOPICS.V1_REQUESTED);
    expect(topics).toContain(ENTROPY_TOPICS.V1_WITHDRAWAL);
    expect(topics).toContain(ENTROPY_TOPICS.PYTH_FEE_SET);
    expect(topics).toContain(ENTROPY_TOPICS.ERC1967_UPGRADED);
  });

  it("decodes V2 Requested", () => {
    const extraBytes = encodeDynamicBytes("deadbeef");
    const data =
      wordBytes32(USER_RAND) +
      wordUint(500_000) +
      wordUint(96) + // offset to extraArgs
      extraBytes;
    const log = makeLog(
      [
        ENTROPY_TOPICS.V2_REQUESTED,
        "0x" + wordAddr(PROVIDER),
        "0x" + wordAddr(CALLER),
        "0x" + wordUint(42),
      ],
      data,
    );
    const decoded = decodeEntropyLog(log);
    expect(decoded).toMatchObject({
      kind: "requested",
      eventName: "Requested",
      protocolVersion: "v2",
      provider: PROVIDER,
      caller: CALLER,
      sequenceNumber: "42",
      userContribution: USER_RAND,
      gasLimit: 500_000,
      isRequestWithCallback: true,
      extraArgs: "0xdeadbeef",
      blockNumber: 256,
      logIndex: 2,
    });
  });

  it("decodes V2 Revealed with callbackFailed=true and return value", () => {
    const retValHex = "08c379a0";
    const extraHex = "";
    const retEncoded = encodeDynamicBytes(retValHex);
    const extraEncoded = encodeDynamicBytes(extraHex);
    const retOffset = 7 * 32; // 224
    const extraOffset = retOffset + retEncoded.length / 2;
    const data =
      wordBytes32(FINAL_RAND) +
      wordBytes32(USER_RAND) +
      wordBytes32(PROV_RAND) +
      wordBool(true) +
      wordUint(retOffset) +
      wordUint(123_456) +
      wordUint(extraOffset) +
      retEncoded +
      extraEncoded;

    const log = makeLog(
      [
        ENTROPY_TOPICS.V2_REVEALED,
        "0x" + wordAddr(PROVIDER),
        "0x" + wordAddr(CALLER),
        "0x" + wordUint(99),
      ],
      data,
    );
    const decoded = decodeEntropyLog(log);
    expect(decoded).toMatchObject({
      kind: "revealed",
      eventName: "Revealed",
      protocolVersion: "v2",
      provider: PROVIDER,
      caller: CALLER,
      sequenceNumber: "99",
      randomNumber: FINAL_RAND,
      userContribution: USER_RAND,
      providerContribution: PROV_RAND,
      callbackFailed: true,
      callbackReturnValue: "0x" + retValHex,
      callbackGasUsed: 123_456,
      extraArgs: "0x",
    });
  });

  it("decodes V2 Withdrawal", () => {
    const data = wordUint(1_000_000_000_000_000n) + wordUint(64) + encodeDynamicBytes("");
    const log = makeLog(
      [
        ENTROPY_TOPICS.V2_WITHDRAWAL,
        "0x" + wordAddr(PROVIDER),
        "0x" + wordAddr(RECIPIENT),
      ],
      data,
    );
    const decoded = decodeEntropyLog(log);
    expect(decoded).toMatchObject({
      kind: "withdrawal",
      eventName: "Withdrawal",
      protocolVersion: "v2",
      withdrawalType: "provider",
      provider: PROVIDER,
      recipient: RECIPIENT,
      amountWei: "1000000000000000",
      extraArgs: "0x",
    });
  });

  it("decodes V1 Requested and RequestedWithCallback", () => {
    const tuple = encodeStaticV1RequestTuple({
      provider: PROVIDER,
      sequenceNumber: 7n,
      numHashes: 3,
      commitment: USER_RAND,
      blockNumber: 12345n,
      requester: CALLER,
      useBlockhash: true,
      isRequestWithCallback: false,
    });
    const reqLog = makeLog([ENTROPY_TOPICS.V1_REQUESTED], tuple);
    expect(decodeEntropyLog(reqLog)).toMatchObject({
      kind: "requested",
      eventName: "Requested",
      protocolVersion: "v1",
      provider: PROVIDER,
      caller: CALLER,
      sequenceNumber: "7",
      useBlockhash: true,
      isRequestWithCallback: false,
    });

    const cbLog = makeLog(
      [
        ENTROPY_TOPICS.V1_REQUESTED_WITH_CALLBACK,
        "0x" + wordAddr(PROVIDER),
        "0x" + wordAddr(CALLER),
        "0x" + wordUint(8),
      ],
      wordBytes32(USER_RAND) + tuple,
    );
    expect(decodeEntropyLog(cbLog)).toMatchObject({
      kind: "requested",
      eventName: "RequestedWithCallback",
      protocolVersion: "v1",
      provider: PROVIDER,
      caller: CALLER,
      sequenceNumber: "8",
      isRequestWithCallback: true,
    });
  });

  it("decodes V1 Revealed, RevealedWithCallback, CallbackFailed, and non-indexed Withdrawal", () => {
    const tuple = encodeStaticV1RequestTuple({
      provider: PROVIDER,
      sequenceNumber: 11n,
      numHashes: 1,
      commitment: USER_RAND,
      blockNumber: 555n,
      requester: CALLER,
      useBlockhash: false,
      isRequestWithCallback: true,
    });
    const revLog = makeLog(
      [ENTROPY_TOPICS.V1_REVEALED],
      tuple +
        wordBytes32(USER_RAND) +
        wordBytes32(PROV_RAND) +
        wordBytes32("0x" + "1".repeat(64)) +
        wordBytes32(FINAL_RAND),
    );
    expect(decodeEntropyLog(revLog)).toMatchObject({
      kind: "revealed",
      eventName: "Revealed",
      protocolVersion: "v1",
      sequenceNumber: "11",
      randomNumber: FINAL_RAND,
      callbackFailed: false,
    });

    const revCbLog = makeLog(
      [ENTROPY_TOPICS.V1_REVEALED_WITH_CALLBACK],
      tuple +
        wordBytes32(USER_RAND) +
        wordBytes32(PROV_RAND) +
        wordBytes32(FINAL_RAND),
    );
    expect(decodeEntropyLog(revCbLog)).toMatchObject({
      kind: "revealed",
      eventName: "RevealedWithCallback",
      protocolVersion: "v1",
      sequenceNumber: "11",
      randomNumber: FINAL_RAND,
    });

    const cbFailLog = makeLog(
      [
        ENTROPY_TOPICS.V1_CALLBACK_FAILED,
        "0x" + wordAddr(PROVIDER),
        "0x" + wordAddr(CALLER),
        "0x" + wordUint(12),
      ],
      wordBytes32(USER_RAND) +
        wordBytes32(PROV_RAND) +
        wordBytes32(FINAL_RAND) +
        wordUint(128) +
        encodeDynamicBytes("beef"),
    );
    expect(decodeEntropyLog(cbFailLog)).toMatchObject({
      kind: "revealed",
      eventName: "CallbackFailed",
      protocolVersion: "v1",
      sequenceNumber: "12",
      callbackFailed: true,
      callbackReturnValue: "0xbeef",
    });

    const wLog = makeLog(
      [ENTROPY_TOPICS.V1_WITHDRAWAL],
      wordAddr(PROVIDER) + wordAddr(RECIPIENT) + wordUint(500n),
    );
    expect(decodeEntropyLog(wLog)).toMatchObject({
      kind: "withdrawal",
      eventName: "Withdrawal",
      protocolVersion: "v1",
      withdrawalType: "provider",
      provider: PROVIDER,
      recipient: RECIPIENT,
      amountWei: "500",
    });
  });

  it("decodes PythFeeSet, FeeWithdrawn, ERC-1967 Upgraded, and ContractUpgraded", () => {
    const feeLog = makeLog(
      [ENTROPY_TOPICS.PYTH_FEE_SET],
      wordUint(1n) + wordUint(1_000_000n),
    );
    expect(decodeEntropyLog(feeLog)).toMatchObject({
      kind: "pyth_fee_set",
      eventName: "PythFeeSet",
      oldPythFeeWei: "1",
      newPythFeeWei: "1000000",
    });

    const feeWithdrawnLog = makeLog(
      [ENTROPY_TOPICS.FEE_WITHDRAWN],
      wordAddr(RECIPIENT) + wordUint(999_999n),
    );
    expect(decodeEntropyLog(feeWithdrawnLog)).toMatchObject({
      kind: "withdrawal",
      eventName: "FeeWithdrawn",
      withdrawalType: "pyth",
      provider: null,
      recipient: RECIPIENT,
      amountWei: "999999",
    });

    const upgradedLog = makeLog(
      [ENTROPY_TOPICS.ERC1967_UPGRADED, "0x" + wordAddr(RECIPIENT)],
      "",
    );
    expect(decodeEntropyLog(upgradedLog)).toMatchObject({
      kind: "upgraded",
      eventName: "Upgraded",
      protocolVersion: "proxy",
      oldImplementation: null,
      newImplementation: RECIPIENT,
    });

    const cUpgradedLog = makeLog(
      [ENTROPY_TOPICS.CONTRACT_UPGRADED],
      wordAddr(CALLER) + wordAddr(RECIPIENT),
    );
    expect(decodeEntropyLog(cUpgradedLog)).toMatchObject({
      kind: "upgraded",
      eventName: "ContractUpgraded",
      oldImplementation: CALLER,
      newImplementation: RECIPIENT,
    });
  });

  it("returns null for unknown topic0", () => {
    expect(
      decodeEntropyLog(makeLog(["0x" + "0".repeat(64)], "")),
    ).toBeNull();
  });

  it("returns null safely for malformed non-hex or short topics and corrupt log fields", () => {
    const validData = "0x" + "0".repeat(512);
    expect(
      decodeEntropyLog(
        makeLog([ENTROPY_TOPICS.V2_REQUESTED, "0x1234", "0x5678", "0x9"], validData),
      ),
    ).toBeNull();
    expect(
      decodeEntropyLog(
        makeLog([ENTROPY_TOPICS.V2_REQUESTED, "0xzz", "0x" + "0".repeat(64), "0xzz"], validData),
      ),
    ).toBeNull();
    expect(
      decodeEntropyLog(
        makeLog([ENTROPY_TOPICS.V2_REQUESTED, "0x" + wordAddr(PROVIDER), "0x" + wordAddr(CALLER), "0x1"], "0x12"),
      ),
    ).toBeNull();
    expect(
      decodeEntropyLog({
        ...makeLog([ENTROPY_TOPICS.V1_REQUESTED], validData),
        address: "not-an-address",
      }),
    ).toBeNull();
  });
});

describe("eth_call encoders and decoders", () => {
  it("encodes all IEntropyV2/IEntropy selectors accurately", () => {
    expect(encodeGetAccruedPythFeesCall()).toBe(
      functionSelector("getAccruedPythFees()"),
    );
    expect(encodeGetPythFeeCall()).toBe(functionSelector("getPythFee()"));
    expect(encodeGetDefaultProviderCall()).toBe(
      functionSelector("getDefaultProvider()"),
    );
    expect(encodeGetFeeV2Call()).toBe(functionSelector("getFeeV2()"));
    expect(encodeGetFeeV2Call(500_000)).toBe(
      functionSelector("getFeeV2(uint32)") + wordUint(500_000),
    );
    expect(encodeGetFeeV2WithProviderCall(PROVIDER, 250_000)).toBe(
      functionSelector("getFeeV2(address,uint32)") +
        wordAddr(PROVIDER) +
        wordUint(250_000),
    );
    expect(encodeGetProviderInfoV2Call(PROVIDER)).toBe(
      functionSelector("getProviderInfoV2(address)") + wordAddr(PROVIDER),
    );
  });

  it("decodes uint128, address, and dynamic ProviderInfoV2 struct", () => {
    expect(decodeUint128Result("0x" + wordUint(123456789012345678n))).toBe(
      "123456789012345678",
    );
    expect(decodeAddressResult("0x" + wordAddr(PROVIDER))).toBe(PROVIDER);

    const metaHex = "cafebabe";
    const uriHex = Buffer.from("https://fortuna.dourolabs.app").toString("hex");
    const metaEncoded = encodeDynamicBytes(metaHex);
    const uriEncoded = encodeDynamicBytes(uriHex);
    const metaOffset = 13 * 32;
    const uriOffset = metaOffset + metaEncoded.length / 2;

    const structBody =
      wordUint(100_000n) + // 0: feeInWei
      wordUint(999_999n) + // 1: accruedFeesInWei
      wordBytes32(USER_RAND) + // 2: originalCommitment
      wordUint(1n) + // 3: originalCommitmentSequenceNumber
      wordUint(metaOffset) + // 4: commitmentMetadata offset
      wordUint(uriOffset) + // 5: uri offset
      wordUint(10_000n) + // 6: endSequenceNumber
      wordUint(500n) + // 7: sequenceNumber
      wordBytes32(PROV_RAND) + // 8: currentCommitment
      wordUint(499n) + // 9: currentCommitmentSequenceNumber
      wordAddr(RECIPIENT) + // 10: feeManager
      wordUint(1024) + // 11: maxNumHashes
      wordUint(500_000) + // 12: defaultGasLimit
      metaEncoded +
      uriEncoded;

    const encoded = "0x" + wordUint(32) + structBody;
    const decoded = decodeProviderInfoV2Result(encoded);
    expect(decoded).toEqual({
      feeInWei: "100000",
      accruedFeesInWei: "999999",
      originalCommitment: USER_RAND,
      originalCommitmentSequenceNumber: "1",
      commitmentMetadata: "0x" + metaHex,
      uri: "0x" + uriHex,
      endSequenceNumber: "10000",
      sequenceNumber: "500",
      currentCommitment: PROV_RAND,
      currentCommitmentSequenceNumber: "499",
      feeManager: RECIPIENT,
      maxNumHashes: 1024,
      defaultGasLimit: 500_000,
    });
  });

  it("parses optional hex blockTimestamp into blockTimestampSec on decoded logs", () => {
    const data =
      wordBytes32(USER_RAND) +
      wordUint(500_000) +
      wordUint(96) +
      encodeDynamicBytes("");
    const decoded = decodeEntropyLog({
      address: DEFAULT_ENTROPY_CHAINS[0].contractAddresses[0],
      topics: [
        ENTROPY_TOPICS.V2_REQUESTED,
        wordAddr(PROVIDER),
        wordAddr(CALLER),
        "0x" + wordUint(7n),
      ],
      data: "0x" + data,
      blockNumber: "0x64",
      blockTimestamp: "0x" + (1_766_000_000).toString(16),
      transactionHash: "0x" + "aa".repeat(32),
      logIndex: "0x1",
    });
    expect(decoded).not.toBeNull();
    expect(decoded!.blockTimestampSec).toBe(1_766_000_000);
  });
});
