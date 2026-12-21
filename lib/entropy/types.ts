export type EntropyChainTier = 1 | 2 | 3;

export interface EntropyChainConfig {
  chainId: number;
  slug: string;
  name: string;
  tier: EntropyChainTier;
  /** Array to support multi-proxy V3 upgrades without schema changes. */
  contractAddresses: string[];
  defaultProvider: string;
  finalityLagBlocks: number;
  defaultChunkSize: number;
  minChunkSize: number;
  maxChunksPerTick: number;
  drpcSlug: string;
  publicRpcUrls: string[];
  explorerBaseUrl: string;
  nativeSymbol: string;
  nativeDecimals: number;
  hermesPriceId: string;
  llamaCoinId: string;
  revealDelayBlocks: number;
  entropyExplorerChainName: string;
  /** True if marked deprecated in Pyth's official EvmEntropyContracts.json. */
  deprecated?: boolean;
}

export interface EntropyRawLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string | number;
  blockHash?: string;
  blockTimestamp?: string | number;
  transactionHash: string;
  transactionIndex?: string | number;
  logIndex: string | number;
  removed?: boolean;
}

export interface EntropyLogBase {
  protocolVersion: "v1" | "v2" | "governance" | "proxy" | string;
  contractAddress: string;
  blockNumber: number;
  blockHash?: string;
  blockTimestampSec?: number;
  transactionHash: string;
  logIndex: number;
  removed: boolean;
  topic0: string;
}

export interface EntropyRequestedEvent extends EntropyLogBase {
  kind: "requested";
  eventName: "Requested" | "RequestedWithCallback";
  provider: string;
  caller: string;
  sequenceNumber: string; // uint64 decimal string
  userContribution: string; // bytes32 hex
  gasLimit: number | null;
  useBlockhash: boolean | null;
  isRequestWithCallback: boolean;
  extraArgs: string | null;
}

export interface EntropyRevealedEvent extends EntropyLogBase {
  kind: "revealed";
  eventName: "Revealed" | "RevealedWithCallback" | "CallbackFailed";
  provider: string;
  caller: string;
  sequenceNumber: string; // uint64 decimal string
  randomNumber: string; // bytes32 hex
  userContribution: string; // bytes32 hex
  providerContribution: string; // bytes32 hex
  callbackFailed: boolean;
  callbackReturnValue: string | null;
  callbackGasUsed: number | null;
  extraArgs: string | null;
}

export interface EntropyWithdrawalEvent extends EntropyLogBase {
  kind: "withdrawal";
  eventName: "Withdrawal" | "FeeWithdrawn";
  withdrawalType: "provider" | "pyth";
  provider: string | null;
  recipient: string;
  amountWei: string; // decimal string
  extraArgs: string | null;
}

export interface EntropyPythFeeSetEvent extends EntropyLogBase {
  kind: "pyth_fee_set";
  eventName: "PythFeeSet";
  oldPythFeeWei: string; // decimal string
  newPythFeeWei: string; // decimal string
}

export interface EntropyProviderFeeConfigEvent extends EntropyLogBase {
  kind: "provider_fee_config";
  eventName: "ProviderFeeUpdated" | "ProviderDefaultGasLimitUpdated";
  provider: string;
  oldValue: string; // decimal string
  newValue: string; // decimal string
  extraArgs: string | null;
}

export interface EntropyUpgradedEvent extends EntropyLogBase {
  kind: "upgraded";
  eventName: "Upgraded" | "ContractUpgraded";
  oldImplementation: string | null;
  newImplementation: string;
}

export type EntropyLogEvent =
  | EntropyRequestedEvent
  | EntropyRevealedEvent
  | EntropyWithdrawalEvent
  | EntropyPythFeeSetEvent
  | EntropyProviderFeeConfigEvent
  | EntropyUpgradedEvent;

export interface EntropyEventCountsByVersion {
  byVersion: Record<string, number>;
}

export interface EntropyProviderInfo {
  feeInWei: string;
  accruedFeesInWei: string;
  originalCommitment: string;
  originalCommitmentSequenceNumber: string;
  commitmentMetadata: string;
  uri: string;
  endSequenceNumber: string;
  sequenceNumber: string;
  currentCommitment: string;
  currentCommitmentSequenceNumber: string;
  feeManager: string;
  maxNumHashes: number;
  defaultGasLimit: number;
}

export interface EntropyBlockHeader {
  number: number;
  hash: string;
  parentHash: string;
  timestamp: number;
}

export interface EntropyFetchLogsResult {
  logs: EntropyRawLog[];
  lastScannedBlock: number;
  reachedTarget: boolean;
  rpcUsed: string;
  chunksUsed: number;
}

export type EntropyPriceSource = "hermes" | "defillama" | "cached";

export interface EntropyPriceEntry {
  usd: number;
  source: EntropyPriceSource;
  updatedAt: number;
}

export type EntropyPriceMap = Record<string, EntropyPriceEntry>;

export interface EntropyPriceFetchResult {
  prices: EntropyPriceMap;
  errors: string[];
}
