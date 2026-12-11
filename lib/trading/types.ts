import type { TradeWindow } from "./constants";

export type TradeKind = "BUY" | "SELL" | "ARB" | "INTERMEDIATE";

export interface DiscoveredPool {
  poolAddress: string;
  dex: string;
  poolType: string;
  quoteMint: string;
  quoteSymbol: string;
  pythVaults: string[];
  liquidityUsd: number;
  volume24hUsd: number;
  txns24h?: number;
}

export interface TokenBalanceEntry {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: {
    amount: string;
    decimals: number;
    uiAmount?: number | null;
  };
}

export interface ParsedInstructionLike {
  programId: string;
}

export interface ParsedSolanaTx {
  slot: number;
  blockTime: number | null;
  transaction: {
    signatures: string[];
    message: {
      accountKeys: Array<string | { pubkey: string; signer?: boolean }>;
      instructions: ParsedInstructionLike[];
    };
  };
  meta: {
    err: unknown;
    fee?: number;
    preBalances?: number[];
    postBalances?: number[];
    preTokenBalances?: TokenBalanceEntry[] | null;
    postTokenBalances?: TokenBalanceEntry[] | null;
    innerInstructions?: Array<{
      index: number;
      instructions: ParsedInstructionLike[];
    }> | null;
  } | null;
}

export interface PriceSnapshot {
  pythPrice: number;
  solPrice: number;
}

export interface ClassifiedTrade {
  signature: string;
  slot: number;
  blockTime: number; // ms
  kind: TradeKind;
  pythAmountRaw: string;
  pythAmount: number;
  counterMint: string;
  counterSymbol: string;
  counterAmountRaw: string;
  counterAmount: number;
  counterDecimals: number;
  usdValue: number | null;
  priceUsd: number | null;
  trader: string;
  feePayer: string;
  dex: string;
  router: string;
  poolAddress: string;
}

export type TimeWindow = TradeWindow;
