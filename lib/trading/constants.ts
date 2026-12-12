export const PYTH_MINT = "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3";
export const PYTH_DECIMALS = 6;

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const SOL_DECIMALS = 9;

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
export const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
export const BSOL_MINT = "bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1";
export const MSOL_MINT = "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So";
export const JITOSOL_MINT = "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn";
export const PYUSD_MINT = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";
export const USDG_MINT = "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH";
export const USDS_MINT = "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA";
export const USD1_MINT = "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB";
export const HNT_MINT = "hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux";

export const KNOWN_TOKENS: Record<string, { symbol: string; decimals: number }> = {
  [PYTH_MINT]: { symbol: "PYTH", decimals: PYTH_DECIMALS },
  [WSOL_MINT]: { symbol: "SOL", decimals: SOL_DECIMALS },
  [USDC_MINT]: { symbol: "USDC", decimals: 6 },
  [USDT_MINT]: { symbol: "USDT", decimals: 6 },
  [JUP_MINT]: { symbol: "JUP", decimals: 6 },
  [BSOL_MINT]: { symbol: "bSOL", decimals: 9 },
  [MSOL_MINT]: { symbol: "mSOL", decimals: 9 },
  [JITOSOL_MINT]: { symbol: "JitoSOL", decimals: 9 },
  [PYUSD_MINT]: { symbol: "PYUSD", decimals: 6 },
  [USDG_MINT]: { symbol: "USDG", decimals: 6 },
  [USDS_MINT]: { symbol: "USDS", decimals: 6 },
  [USD1_MINT]: { symbol: "USD1", decimals: 6 },
  [HNT_MINT]: { symbol: "HNT", decimals: 8 },
};

export const STABLECOIN_MINTS = new Set<string>([
  USDC_MINT,
  USDT_MINT,
  PYUSD_MINT,
  USDG_MINT,
  USDS_MINT,
  USD1_MINT,
]);

export const METEORA_DYNAMIC_VAULT_PROGRAM =
  "24Uqj9JCLxUeoC3hGfh5W3s9FM9uCHDS2SG3LYwBpyTi";

export const DEX_PROGRAMS: Record<string, string> = {
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: "Orca Whirlpool",
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: "Raydium CLMM",
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: "Raydium CPMM",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": "Raydium AMM",
  LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: "Raydium LaunchLab",
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: "Meteora DLMM",
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: "Meteora Pools",
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: "Meteora DAMM v2",
  PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY: "Phoenix",
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: "PumpSwap",
  "2wT8Yq49kHgDzXuPxZSaeLaH1qbmGXtEyPy64bL7aD3c": "Lifinity",
  TessVdML9pBGgG9yGks7o4HewRaXVAMuoVj4x83GLQH: "Tessera",
  SoLFiHG9TfgtdUXUjWAxi3LtvYuFyDLVhBWxdMZxyCe: "SolFi",
  SV2EYYJyRz2YhfXwXnhNAevDEui5Q6yrfyo13WtupPF: "SolFi v2",
  obriQD1zbpyLz95G5n7nJe6a4DPjpFwa5XYPoNm113y: "Obric",
  ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY: "ZeroFi",
  "9H6tua7jkLhdm3w8BvgpTn5LZNU7g4ZynDmCiNN3q6Rp": "HumidiFi",
  AubCGUt9FfbuzrpFWcFgS4U6FTYRAfuzxrdtttN5TGP: "HumidiFi",
  goonERTdGsjnkZqWuVjs73BZ3Pb9qoCUdBUL17BnS5j: "GoonFi",
  goonuddtQRrWqqn5nFyczVKaie28f3kDkHWkHtURSLE: "GoonFi",
  MNFSTqtC93rEfYHB6hF82sKdZpUDFWkViLByLd1k1Ms: "Manifest",
  opnb2LAfJYbRMAHHvqjCwQxanZn7ReEHp1k81EohpZb: "OpenBook v2",
  swapNyd8XiQwJ6ianp9snpu4brUqFxadzvHebnAXjJZ: "Stabble",
  swapFpHZwjELNnjvThjajtiVmkz3yPQEHjLtka2fwHW: "Stabble",
  SSwapUtytfBdBn1b9NUGG6foMVPtcWgpRU32HToDUZr: "Saros",
  "1qbkdrr3z4ryLA7pZykqxvxWPoeifcVKo6ZG9CfkvVE": "Saros DLMM",
  BiSoNHVpsVZW2F7rx2eQ59yQwKxzU5NvBcmKshCSUypi: "BisonFi",
  HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq: "PancakeSwap CLMM",
  REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2: "Byreal CLMM",
  SCoRcH8c2dpjvcJD6FiPbCSQyQgu3PcUAWj2Xxx3mqn: "Scorch",
};

/**
 * On-chain owner programs whose owned accounts represent DEX pools or vaults
 * (never directional end-user traders). Includes all DEX_PROGRAMS plus vault
 * infrastructure programs like Meteora Dynamic Vaults.
 */
export const POOL_OWNER_PROGRAMS: Record<string, string> = {
  ...DEX_PROGRAMS,
  [METEORA_DYNAMIC_VAULT_PROGRAM]: "Meteora Pools",
};

/**
 * On-chain owner programs whose owned accounts are SPL Token infrastructure
 * (e.g. LP mint / protocol-fee vault authorities like Meteora Pools 7sfZ29...)
 * rather than directional end-user wallets (EOAs are always System Program-owned).
 */
export const NON_TRADER_OWNER_PROGRAMS = new Set<string>([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);

export const ORDER_ROUTER_PROGRAMS: Record<string, string> = {
  DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M: "Jupiter DCA",
  REC1vuSoxTEasnVLP9BudSpgWvMTHuZj2caEaGS5nVX: "Jupiter DCA",
  j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X: "Jupiter Limit",
  jupoNjAxXgZ4rjzxzPMP4oxduvQsQtZzyknqvzYNrNu: "Jupiter Limit",
};

export const ROUTER_PROGRAMS: Record<string, string> = {
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: "Jupiter",
  ...ORDER_ROUTER_PROGRAMS,
  "61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH": "Jupiter RFQ",
  T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT: "Titan",
  "6m2CDdhRgxpH4WjvdzxAYbGxwdGUz5MziiL5jek2kBma": "OKX DEX",
  proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u: "OKX DEX",
  DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH: "DFlow",
  routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS: "Raydium Router",
};

export const SHARED_POOL_AUTHORITIES = new Set<string>([
  "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", // Raydium AMM V4
  "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL", // Raydium CPMM
  "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC", // Meteora DAMM v2
]);

export const JITO_TIP_ACCOUNTS = new Set<string>([
  "96gYZGLnJYVFmbjzopPSU6QiEV5fGqZNyN9nmNhvrZU5",
  "HFqU5x63VTqvQss8hp11i4wVV8bD44PvwucfZ2bU7gRe",
  "Cw8CFyM9FkoMi7K7Crf6HNQqf4uEMzpKw6QNghXLvLkY",
  "ADaUMid9yfUytqMBgopwjb2DTLSokTSzL1zt6iGPaS49",
  "DfXygSm4jCyNCybVYYK6DwvWqjKee8pbDmJGcLWNDXjh",
  "ADuUkR4vqLUMWXxW9gh6D6L8pMSawimctcNZ5pGwDcEt",
  "DttWaMuVvTiduZRnguLF7jNxTgiMBZ1hyAumKUiL2KRL",
  "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT",
]);

export const HOUR_MS = 3_600_000;

export const TRADE_WINDOWS = {
  "1h": HOUR_MS,
  "2h": 2 * HOUR_MS,
  "6h": 6 * HOUR_MS,
  "12h": 12 * HOUR_MS,
  "24h": 24 * HOUR_MS,
  "7d": 7 * 24 * HOUR_MS,
  "30d": 30 * 24 * HOUR_MS,
  all: null,
} as const;

export type TradeWindow = keyof typeof TRADE_WINDOWS;

export function formatTokenSymbol(mint: string): string {
  const known = KNOWN_TOKENS[mint];
  if (known) return known.symbol;
  if (mint.length <= 10) return mint;
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

export function rawToDecimal(raw: string | bigint, decimals: number): number {
  const value = typeof raw === "bigint" ? raw : BigInt(raw);
  if (decimals <= 0) return Number(value);
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const frac = value % scale;
  return Number(whole) + Number(frac) / Number(scale);
}
