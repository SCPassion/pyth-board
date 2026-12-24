import type {
  EntropyLogEvent,
  EntropyProviderInfo,
  EntropyRawLog,
} from "./types";

// ---------------------------------------------------------------------------
// Pure-TS Keccak-256 (Ethereum / pre-FIPS-202, pad byte 0x01)
// Uses ES2020 BigInt so it is 100% V8/Convex safe with zero Node-only deps.
// ---------------------------------------------------------------------------

const MASK_64 = (1n << 64n) - 1n;

const KECCAK_ROUNDS = 24;
const KECCAK_RATE_BYTES = 136; // 1088 bits for Keccak-256

const KECCAK_RC: bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const KECCAK_ROTC: number[] = [
  1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14,
  27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];

const KECCAK_PILN: number[] = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
  15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

function rotl64(x: bigint, n: number): bigint {
  return ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK_64;
}

function keccakF1600(state: bigint[]): void {
  const bc = new Array<bigint>(5);
  for (let round = 0; round < KECCAK_ROUNDS; round++) {
    // Theta
    for (let i = 0; i < 5; i++) {
      bc[i] =
        state[i] ^
        state[i + 5] ^
        state[i + 10] ^
        state[i + 15] ^
        state[i + 20];
    }
    for (let i = 0; i < 5; i++) {
      const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) {
        state[j + i] ^= t;
      }
    }

    // Rho and Pi
    let t = state[1];
    for (let i = 0; i < 24; i++) {
      const j = KECCAK_PILN[i];
      bc[0] = state[j];
      state[j] = rotl64(t, KECCAK_ROTC[i]);
      t = bc[0];
    }

    // Chi
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = state[j + i];
      for (let i = 0; i < 5; i++) {
        state[j + i] ^= (~bc[(i + 1) % 5] & MASK_64) & bc[(i + 2) % 5];
      }
    }

    // Iota
    state[0] ^= KECCAK_RC[round];
  }
}

export function keccak256Bytes(input: Uint8Array): Uint8Array {
  const state = new Array<bigint>(25).fill(0n);
  const blockCount = Math.floor(input.length / KECCAK_RATE_BYTES);

  for (let b = 0; b < blockCount; b++) {
    const offset = b * KECCAK_RATE_BYTES;
    for (let i = 0; i < KECCAK_RATE_BYTES / 8; i++) {
      let lane = 0n;
      for (let j = 0; j < 8; j++) {
        lane |= BigInt(input[offset + i * 8 + j]) << BigInt(8 * j);
      }
      state[i] ^= lane;
    }
    keccakF1600(state);
  }

  const remaining = input.length - blockCount * KECCAK_RATE_BYTES;
  const tail = new Uint8Array(KECCAK_RATE_BYTES);
  if (remaining > 0) {
    tail.set(input.subarray(blockCount * KECCAK_RATE_BYTES));
  }
  tail[remaining] = 0x01; // Ethereum Keccak-256 domain separator (NOT SHA-3 0x06)
  tail[KECCAK_RATE_BYTES - 1] |= 0x80;

  for (let i = 0; i < KECCAK_RATE_BYTES / 8; i++) {
    let lane = 0n;
    for (let j = 0; j < 8; j++) {
      lane |= BigInt(tail[i * 8 + j]) << BigInt(8 * j);
    }
    state[i] ^= lane;
  }
  keccakF1600(state);

  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    const lane = state[i];
    for (let j = 0; j < 8; j++) {
      out[i * 8 + j] = Number((lane >> BigInt(8 * j)) & 0xffn);
    }
  }
  return out;
}

const utf8Encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "0x";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function keccak256(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? utf8Encoder.encode(input) : input;
  return bytesToHex(keccak256Bytes(bytes));
}

export function eventTopic0(signature: string): string {
  return keccak256(signature).toLowerCase();
}

export function functionSelector(signature: string): string {
  return keccak256(signature).slice(0, 10).toLowerCase();
}

export function toChecksumAddress(address: string): string {
  const clean = strip0x(address).toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new Error(`Invalid EVM address: ${address}`);
  }
  const hash = strip0x(keccak256(clean));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    const nibble = parseInt(hash[i], 16);
    out += nibble >= 8 ? clean[i].toUpperCase() : clean[i];
  }
  return out;
}

export function isValidChecksumAddress(address: string): boolean {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return false;
  return toChecksumAddress(address) === address;
}

// ---------------------------------------------------------------------------
// ABI hex decoding helpers
// ---------------------------------------------------------------------------

export function strip0x(hex: string): string {
  return hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
}

function readWordHex(dataNo0x: string, wordIndex: number): string {
  const start = wordIndex * 64;
  const end = start + 64;
  if (end > dataNo0x.length) {
    throw new Error(
      `ABI decode out of bounds: word ${wordIndex} (need ${end} hex chars, have ${dataNo0x.length})`,
    );
  }
  return dataNo0x.slice(start, end);
}

function readUint(dataNo0x: string, wordIndex: number): bigint {
  return BigInt("0x" + readWordHex(dataNo0x, wordIndex));
}

function readAddressFromWord(wordHex: string): string {
  if (wordHex.length < 40) {
    throw new Error(`Invalid ABI address word: ${wordHex}`);
  }
  return toChecksumAddress("0x" + wordHex.slice(-40));
}

function readAddress(dataNo0x: string, wordIndex: number): string {
  return readAddressFromWord(readWordHex(dataNo0x, wordIndex));
}

function readBytes32(dataNo0x: string, wordIndex: number): string {
  return "0x" + readWordHex(dataNo0x, wordIndex).toLowerCase();
}

function readBool(dataNo0x: string, wordIndex: number): boolean {
  return readUint(dataNo0x, wordIndex) !== 0n;
}

/**
 * Reads a dynamic `bytes` value whose offset word is at `offsetWordIndex`
 * relative to `baseByteOffset` (0 for top-level ABI tuples, struct offset for
 * nested dynamic structs).
 */
function readDynamicBytes(
  dataNo0x: string,
  offsetWordIndex: number,
  baseByteOffset = 0,
): string {
  const relByteOffset = Number(readUint(dataNo0x, offsetWordIndex));
  const lengthByteOffset = baseByteOffset + relByteOffset;
  const lengthHexOffset = lengthByteOffset * 2;
  if (lengthHexOffset + 64 > dataNo0x.length) {
    throw new Error(
      `ABI dynamic bytes length out of bounds at byte offset ${lengthByteOffset}`,
    );
  }
  const byteLen = Number(
    BigInt("0x" + dataNo0x.slice(lengthHexOffset, lengthHexOffset + 64)),
  );
  const contentStart = lengthHexOffset + 64;
  const contentEnd = contentStart + byteLen * 2;
  if (contentEnd > dataNo0x.length) {
    throw new Error(
      `ABI dynamic bytes payload out of bounds (need ${contentEnd} hex chars, have ${dataNo0x.length})`,
    );
  }
  return "0x" + dataNo0x.slice(contentStart, contentEnd).toLowerCase();
}

function parseHexOrNumber(value: string | number): number {
  if (typeof value === "number") return value;
  const n = value.startsWith("0x") || value.startsWith("0X")
    ? parseInt(value, 16)
    : Number(value);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid numeric log field: ${value}`);
  }
  return n;
}

function encodeAddressWord(address: string): string {
  const clean = strip0x(address).toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(clean)) {
    throw new Error(`Invalid EVM address: ${address}`);
  }
  return clean.padStart(64, "0");
}

function encodeUintWord(value: bigint | number): string {
  const bi = typeof value === "bigint" ? value : BigInt(value);
  if (bi < 0n) {
    throw new Error(`Expected unsigned integer, got ${value}`);
  }
  return bi.toString(16).padStart(64, "0");
}

// ---------------------------------------------------------------------------
// Verified Solidity event signatures & topic0 hashes
// Sources: EntropyEvents.sol, EntropyEventsV2.sol, EntropyGovernance.sol,
//          EntropyUpgradable.sol, ERC-1967
// ---------------------------------------------------------------------------

const V1_REQUEST_TUPLE =
  "(address,uint64,uint32,bytes32,uint64,address,bool,bool)";

export const ENTROPY_EVENT_SIGNATURES = {
  // V2 (EntropyEventsV2.sol)
  V2_REQUESTED: "Requested(address,address,uint64,bytes32,uint32,bytes)",
  V2_REVEALED:
    "Revealed(address,address,uint64,bytes32,bytes32,bytes32,bool,bytes,uint32,bytes)",
  V2_WITHDRAWAL: "Withdrawal(address,address,uint128,bytes)",
  V2_PROVIDER_FEE_UPDATED: "ProviderFeeUpdated(address,uint128,uint128,bytes)",
  V2_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED:
    "ProviderDefaultGasLimitUpdated(address,uint32,uint32,bytes)",

  // V1 (EntropyEvents.sol)
  V1_REQUESTED: `Requested(${V1_REQUEST_TUPLE})`,
  V1_REQUESTED_WITH_CALLBACK: `RequestedWithCallback(address,address,uint64,bytes32,${V1_REQUEST_TUPLE})`,
  V1_REVEALED: `Revealed(${V1_REQUEST_TUPLE},bytes32,bytes32,bytes32,bytes32)`,
  V1_REVEALED_WITH_CALLBACK: `RevealedWithCallback(${V1_REQUEST_TUPLE},bytes32,bytes32,bytes32)`,
  V1_CALLBACK_FAILED:
    "CallbackFailed(address,address,uint64,bytes32,bytes32,bytes32,bytes)",
  V1_WITHDRAWAL: "Withdrawal(address,address,uint128)",
  V1_PROVIDER_FEE_UPDATED: "ProviderFeeUpdated(address,uint128,uint128)",
  V1_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED:
    "ProviderDefaultGasLimitUpdated(address,uint32,uint32)",

  // Governance (EntropyGovernance.sol)
  PYTH_FEE_SET: "PythFeeSet(uint256,uint256)",
  FEE_WITHDRAWN: "FeeWithdrawn(address,uint256)",

  // Proxy upgrades (ERC-1967 + EntropyUpgradable.sol)
  ERC1967_UPGRADED: "Upgraded(address)",
  CONTRACT_UPGRADED: "ContractUpgraded(address,address)",
} as const;

export const ENTROPY_TOPICS = {
  V2_REQUESTED: eventTopic0(ENTROPY_EVENT_SIGNATURES.V2_REQUESTED),
  V2_REVEALED: eventTopic0(ENTROPY_EVENT_SIGNATURES.V2_REVEALED),
  V2_WITHDRAWAL: eventTopic0(ENTROPY_EVENT_SIGNATURES.V2_WITHDRAWAL),
  V2_PROVIDER_FEE_UPDATED: eventTopic0(
    ENTROPY_EVENT_SIGNATURES.V2_PROVIDER_FEE_UPDATED,
  ),
  V2_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED: eventTopic0(
    ENTROPY_EVENT_SIGNATURES.V2_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED,
  ),
  V1_REQUESTED: eventTopic0(ENTROPY_EVENT_SIGNATURES.V1_REQUESTED),
  V1_REQUESTED_WITH_CALLBACK: eventTopic0(
    ENTROPY_EVENT_SIGNATURES.V1_REQUESTED_WITH_CALLBACK,
  ),
  V1_REVEALED: eventTopic0(ENTROPY_EVENT_SIGNATURES.V1_REVEALED),
  V1_REVEALED_WITH_CALLBACK: eventTopic0(
    ENTROPY_EVENT_SIGNATURES.V1_REVEALED_WITH_CALLBACK,
  ),
  V1_CALLBACK_FAILED: eventTopic0(ENTROPY_EVENT_SIGNATURES.V1_CALLBACK_FAILED),
  V1_WITHDRAWAL: eventTopic0(ENTROPY_EVENT_SIGNATURES.V1_WITHDRAWAL),
  V1_PROVIDER_FEE_UPDATED: eventTopic0(
    ENTROPY_EVENT_SIGNATURES.V1_PROVIDER_FEE_UPDATED,
  ),
  V1_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED: eventTopic0(
    ENTROPY_EVENT_SIGNATURES.V1_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED,
  ),
  PYTH_FEE_SET: eventTopic0(ENTROPY_EVENT_SIGNATURES.PYTH_FEE_SET),
  FEE_WITHDRAWN: eventTopic0(ENTROPY_EVENT_SIGNATURES.FEE_WITHDRAWN),
  ERC1967_UPGRADED: eventTopic0(ENTROPY_EVENT_SIGNATURES.ERC1967_UPGRADED),
  CONTRACT_UPGRADED: eventTopic0(ENTROPY_EVENT_SIGNATURES.CONTRACT_UPGRADED),
} as const;

export type EntropyEventDecoder = (log: EntropyRawLog) => EntropyLogEvent;

function baseFromLog(
  log: EntropyRawLog,
  protocolVersion: EntropyLogEvent["protocolVersion"],
  topic0: string,
) {
  let blockTimestampSec: number | undefined;
  if (log.blockTimestamp !== undefined && log.blockTimestamp !== null) {
    const parsedTs = parseHexOrNumber(log.blockTimestamp);
    if (Number.isFinite(parsedTs) && parsedTs > 0) {
      blockTimestampSec = parsedTs;
    }
  }
  return {
    protocolVersion,
    contractAddress: toChecksumAddress(log.address),
    blockNumber: parseHexOrNumber(log.blockNumber),
    ...(log.blockHash ? { blockHash: log.blockHash.toLowerCase() } : {}),
    ...(blockTimestampSec !== undefined ? { blockTimestampSec } : {}),
    transactionHash: log.transactionHash.toLowerCase(),
    logIndex: parseHexOrNumber(log.logIndex),
    removed: Boolean(log.removed),
    topic0,
  };
}

function decodeV1RequestTuple(dataNo0x: string, startWord: number) {
  return {
    provider: readAddress(dataNo0x, startWord),
    sequenceNumber: readUint(dataNo0x, startWord + 1).toString(),
    numHashes: Number(readUint(dataNo0x, startWord + 2)),
    commitment: readBytes32(dataNo0x, startWord + 3),
    blockNumber: readUint(dataNo0x, startWord + 4).toString(),
    requester: readAddress(dataNo0x, startWord + 5),
    useBlockhash: readBool(dataNo0x, startWord + 6),
    isRequestWithCallback: readBool(dataNo0x, startWord + 7),
  };
}

/**
 * V3-ready event decoder registry keyed by lowercase topic0 hash.
 * Adding a new V3 event only requires registering a decoder entry here.
 */
export const ENTROPY_EVENT_DECODERS = new Map<string, EntropyEventDecoder>([
  // --- V2 ---
  [
    ENTROPY_TOPICS.V2_REQUESTED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "v2", ENTROPY_TOPICS.V2_REQUESTED),
        kind: "requested",
        eventName: "Requested",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        caller: readAddressFromWord(strip0x(log.topics[2])),
        sequenceNumber: BigInt(log.topics[3]).toString(),
        userContribution: readBytes32(data, 0),
        gasLimit: Number(readUint(data, 1)),
        useBlockhash: null,
        isRequestWithCallback: true,
        extraArgs: readDynamicBytes(data, 2),
      };
    },
  ],
  [
    ENTROPY_TOPICS.V2_REVEALED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "v2", ENTROPY_TOPICS.V2_REVEALED),
        kind: "revealed",
        eventName: "Revealed",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        caller: readAddressFromWord(strip0x(log.topics[2])),
        sequenceNumber: BigInt(log.topics[3]).toString(),
        randomNumber: readBytes32(data, 0),
        userContribution: readBytes32(data, 1),
        providerContribution: readBytes32(data, 2),
        callbackFailed: readBool(data, 3),
        callbackReturnValue: readDynamicBytes(data, 4),
        callbackGasUsed: Number(readUint(data, 5)),
        extraArgs: readDynamicBytes(data, 6),
      };
    },
  ],
  [
    ENTROPY_TOPICS.V2_WITHDRAWAL,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "v2", ENTROPY_TOPICS.V2_WITHDRAWAL),
        kind: "withdrawal",
        eventName: "Withdrawal",
        withdrawalType: "provider",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        recipient: readAddressFromWord(strip0x(log.topics[2])),
        amountWei: readUint(data, 0).toString(),
        extraArgs: readDynamicBytes(data, 1),
      };
    },
  ],
  [
    ENTROPY_TOPICS.V2_PROVIDER_FEE_UPDATED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "v2", ENTROPY_TOPICS.V2_PROVIDER_FEE_UPDATED),
        kind: "provider_fee_config",
        eventName: "ProviderFeeUpdated",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        oldValue: readUint(data, 0).toString(),
        newValue: readUint(data, 1).toString(),
        extraArgs: readDynamicBytes(data, 2),
      };
    },
  ],
  [
    ENTROPY_TOPICS.V2_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(
          log,
          "v2",
          ENTROPY_TOPICS.V2_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED,
        ),
        kind: "provider_fee_config",
        eventName: "ProviderDefaultGasLimitUpdated",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        oldValue: readUint(data, 0).toString(),
        newValue: readUint(data, 1).toString(),
        extraArgs: readDynamicBytes(data, 2),
      };
    },
  ],

  // --- V1 (EntropyEvents.sol) ---
  [
    ENTROPY_TOPICS.V1_REQUESTED,
    (log) => {
      const data = strip0x(log.data);
      const req = decodeV1RequestTuple(data, 0);
      return {
        ...baseFromLog(log, "v1", ENTROPY_TOPICS.V1_REQUESTED),
        kind: "requested",
        eventName: "Requested",
        provider: req.provider,
        caller: req.requester,
        sequenceNumber: req.sequenceNumber,
        userContribution: req.commitment,
        gasLimit: null,
        useBlockhash: req.useBlockhash,
        isRequestWithCallback: req.isRequestWithCallback,
        extraArgs: null,
      };
    },
  ],
  [
    ENTROPY_TOPICS.V1_REQUESTED_WITH_CALLBACK,
    (log) => {
      const data = strip0x(log.data);
      const userRandomNumber = readBytes32(data, 0);
      const req = decodeV1RequestTuple(data, 1);
      return {
        ...baseFromLog(log, "v1", ENTROPY_TOPICS.V1_REQUESTED_WITH_CALLBACK),
        kind: "requested",
        eventName: "RequestedWithCallback",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        caller: readAddressFromWord(strip0x(log.topics[2])),
        sequenceNumber: BigInt(log.topics[3]).toString(),
        userContribution: userRandomNumber,
        gasLimit: null,
        useBlockhash: req.useBlockhash,
        isRequestWithCallback: true,
        extraArgs: null,
      };
    },
  ],
  [
    ENTROPY_TOPICS.V1_REVEALED,
    (log) => {
      const data = strip0x(log.data);
      const req = decodeV1RequestTuple(data, 0);
      return {
        ...baseFromLog(log, "v1", ENTROPY_TOPICS.V1_REVEALED),
        kind: "revealed",
        eventName: "Revealed",
        provider: req.provider,
        caller: req.requester,
        sequenceNumber: req.sequenceNumber,
        userContribution: readBytes32(data, 8),
        providerContribution: readBytes32(data, 9),
        randomNumber: readBytes32(data, 11),
        callbackFailed: false,
        callbackReturnValue: null,
        callbackGasUsed: null,
        extraArgs: null,
      };
    },
  ],
  [
    ENTROPY_TOPICS.V1_REVEALED_WITH_CALLBACK,
    (log) => {
      const data = strip0x(log.data);
      const req = decodeV1RequestTuple(data, 0);
      return {
        ...baseFromLog(log, "v1", ENTROPY_TOPICS.V1_REVEALED_WITH_CALLBACK),
        kind: "revealed",
        eventName: "RevealedWithCallback",
        provider: req.provider,
        caller: req.requester,
        sequenceNumber: req.sequenceNumber,
        userContribution: readBytes32(data, 8),
        providerContribution: readBytes32(data, 9),
        randomNumber: readBytes32(data, 10),
        callbackFailed: false,
        callbackReturnValue: null,
        callbackGasUsed: null,
        extraArgs: null,
      };
    },
  ],
  [
    ENTROPY_TOPICS.V1_CALLBACK_FAILED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "v1", ENTROPY_TOPICS.V1_CALLBACK_FAILED),
        kind: "revealed",
        eventName: "CallbackFailed",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        caller: readAddressFromWord(strip0x(log.topics[2])),
        sequenceNumber: BigInt(log.topics[3]).toString(),
        userContribution: readBytes32(data, 0),
        providerContribution: readBytes32(data, 1),
        randomNumber: readBytes32(data, 2),
        callbackFailed: true,
        callbackReturnValue: readDynamicBytes(data, 3),
        callbackGasUsed: null,
        extraArgs: null,
      };
    },
  ],
  [
    ENTROPY_TOPICS.V1_WITHDRAWAL,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "v1", ENTROPY_TOPICS.V1_WITHDRAWAL),
        kind: "withdrawal",
        eventName: "Withdrawal",
        withdrawalType: "provider",
        provider: readAddress(data, 0),
        recipient: readAddress(data, 1),
        amountWei: readUint(data, 2).toString(),
        extraArgs: null,
      };
    },
  ],
  [
    ENTROPY_TOPICS.V1_PROVIDER_FEE_UPDATED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "v1", ENTROPY_TOPICS.V1_PROVIDER_FEE_UPDATED),
        kind: "provider_fee_config",
        eventName: "ProviderFeeUpdated",
        provider: readAddress(data, 0),
        oldValue: readUint(data, 1).toString(),
        newValue: readUint(data, 2).toString(),
        extraArgs: null,
      };
    },
  ],
  [
    ENTROPY_TOPICS.V1_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(
          log,
          "v1",
          ENTROPY_TOPICS.V1_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED,
        ),
        kind: "provider_fee_config",
        eventName: "ProviderDefaultGasLimitUpdated",
        provider: readAddressFromWord(strip0x(log.topics[1])),
        oldValue: readUint(data, 0).toString(),
        newValue: readUint(data, 1).toString(),
        extraArgs: null,
      };
    },
  ],

  // --- Governance (EntropyGovernance.sol) ---
  [
    ENTROPY_TOPICS.PYTH_FEE_SET,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "governance", ENTROPY_TOPICS.PYTH_FEE_SET),
        kind: "pyth_fee_set",
        eventName: "PythFeeSet",
        oldPythFeeWei: readUint(data, 0).toString(),
        newPythFeeWei: readUint(data, 1).toString(),
      };
    },
  ],
  [
    ENTROPY_TOPICS.FEE_WITHDRAWN,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "governance", ENTROPY_TOPICS.FEE_WITHDRAWN),
        kind: "withdrawal",
        eventName: "FeeWithdrawn",
        withdrawalType: "pyth",
        provider: null,
        recipient: readAddress(data, 0),
        amountWei: readUint(data, 1).toString(),
        extraArgs: null,
      };
    },
  ],

  // --- Proxy Upgrades ---
  [
    ENTROPY_TOPICS.ERC1967_UPGRADED,
    (log) => ({
      ...baseFromLog(log, "proxy", ENTROPY_TOPICS.ERC1967_UPGRADED),
      kind: "upgraded",
      eventName: "Upgraded",
      oldImplementation: null,
      newImplementation: readAddressFromWord(strip0x(log.topics[1])),
    }),
  ],
  [
    ENTROPY_TOPICS.CONTRACT_UPGRADED,
    (log) => {
      const data = strip0x(log.data);
      return {
        ...baseFromLog(log, "proxy", ENTROPY_TOPICS.CONTRACT_UPGRADED),
        kind: "upgraded",
        eventName: "ContractUpgraded",
        oldImplementation: readAddress(data, 0),
        newImplementation: readAddress(data, 1),
      };
    },
  ],
]);

export function getEntropyTopic0List(): string[] {
  return [...ENTROPY_EVENT_DECODERS.keys()];
}

const ENTROPY_EVENT_MIN_TOPICS = new Map<string, number>([
  [ENTROPY_TOPICS.V2_REQUESTED, 4],
  [ENTROPY_TOPICS.V2_REVEALED, 4],
  [ENTROPY_TOPICS.V2_WITHDRAWAL, 3],
  [ENTROPY_TOPICS.V2_PROVIDER_FEE_UPDATED, 2],
  [ENTROPY_TOPICS.V2_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED, 2],
  [ENTROPY_TOPICS.V1_REQUESTED_WITH_CALLBACK, 4],
  [ENTROPY_TOPICS.V1_CALLBACK_FAILED, 4],
  [ENTROPY_TOPICS.V1_PROVIDER_DEFAULT_GAS_LIMIT_UPDATED, 2],
  [ENTROPY_TOPICS.ERC1967_UPGRADED, 2],
]);

export function decodeEntropyLog(log: EntropyRawLog): EntropyLogEvent | null {
  try {
    const topic0 = log.topics?.[0]?.toLowerCase();
    if (!topic0) return null;
    const decoder = ENTROPY_EVENT_DECODERS.get(topic0);
    if (!decoder) return null;
    const minTopics = ENTROPY_EVENT_MIN_TOPICS.get(topic0) ?? 1;
    if (!Array.isArray(log.topics) || log.topics.length < minTopics) {
      return null;
    }
    for (let i = 1; i < minTopics; i++) {
      const topic = log.topics[i];
      if (typeof topic !== "string" || strip0x(topic).length === 0) {
        return null;
      }
    }
    return decoder(log);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// eth_call Encoders / Decoders (IEntropyV2.sol, IEntropy.sol, EntropyStructsV2.sol)
// ---------------------------------------------------------------------------

export const ENTROPY_FUNCTION_SELECTORS = {
  getAccruedPythFees: functionSelector("getAccruedPythFees()"),
  getPythFee: functionSelector("getPythFee()"),
  getDefaultProvider: functionSelector("getDefaultProvider()"),
  getProviderInfoV2: functionSelector("getProviderInfoV2(address)"),
  getFeeV2Default: functionSelector("getFeeV2()"),
  getFeeV2GasLimit: functionSelector("getFeeV2(uint32)"),
  getFeeV2ProviderGasLimit: functionSelector("getFeeV2(address,uint32)"),
} as const;

export function encodeGetAccruedPythFeesCall(): string {
  return ENTROPY_FUNCTION_SELECTORS.getAccruedPythFees;
}

export function encodeGetPythFeeCall(): string {
  return ENTROPY_FUNCTION_SELECTORS.getPythFee;
}

export function encodeGetDefaultProviderCall(): string {
  return ENTROPY_FUNCTION_SELECTORS.getDefaultProvider;
}

export function encodeGetFeeV2Call(gasLimit?: number): string {
  if (gasLimit === undefined) {
    return ENTROPY_FUNCTION_SELECTORS.getFeeV2Default;
  }
  return (
    ENTROPY_FUNCTION_SELECTORS.getFeeV2GasLimit + encodeUintWord(gasLimit)
  );
}

export function encodeGetFeeV2WithProviderCall(
  provider: string,
  gasLimit: number,
): string {
  return (
    ENTROPY_FUNCTION_SELECTORS.getFeeV2ProviderGasLimit +
    encodeAddressWord(provider) +
    encodeUintWord(gasLimit)
  );
}

export function encodeGetProviderInfoV2Call(provider: string): string {
  return (
    ENTROPY_FUNCTION_SELECTORS.getProviderInfoV2 + encodeAddressWord(provider)
  );
}

export function decodeUint128Result(hex: string): string {
  const data = strip0x(hex);
  return readUint(data, 0).toString();
}

export function decodeAddressResult(hex: string): string {
  const data = strip0x(hex);
  return readAddress(data, 0);
}

export function decodeProviderInfoV2Result(hex: string): EntropyProviderInfo {
  const data = strip0x(hex);
  // Dynamic struct return value begins with an offset word pointing to struct start.
  const structByteOffset = Number(readUint(data, 0));
  const structBody = data.slice(structByteOffset * 2);

  return {
    feeInWei: readUint(structBody, 0).toString(),
    accruedFeesInWei: readUint(structBody, 1).toString(),
    originalCommitment: readBytes32(structBody, 2),
    originalCommitmentSequenceNumber: readUint(structBody, 3).toString(),
    commitmentMetadata: readDynamicBytes(structBody, 4, 0),
    uri: readDynamicBytes(structBody, 5, 0),
    endSequenceNumber: readUint(structBody, 6).toString(),
    sequenceNumber: readUint(structBody, 7).toString(),
    currentCommitment: readBytes32(structBody, 8),
    currentCommitmentSequenceNumber: readUint(structBody, 9).toString(),
    feeManager: readAddress(structBody, 10),
    maxNumHashes: Number(readUint(structBody, 11)),
    defaultGasLimit: Number(readUint(structBody, 12)),
  };
}
