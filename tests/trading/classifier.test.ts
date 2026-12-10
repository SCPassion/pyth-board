import { describe, expect, it } from "vitest";
import { classifyPythTransaction } from "@/lib/trading/classifier";
import {
  DEX_PROGRAMS,
  JITO_TIP_ACCOUNTS,
  JUP_MINT,
  METEORA_DYNAMIC_VAULT_PROGRAM,
  POOL_OWNER_PROGRAMS,
  PYTH_MINT,
  SHARED_POOL_AUTHORITIES,
  USD1_MINT,
  USDC_MINT,
  USDS_MINT,
  WSOL_MINT,
} from "@/lib/trading/constants";
import type { ParsedSolanaTx, TokenBalanceEntry } from "@/lib/trading/types";

const ORCA_POOL = "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM";
const ORCA_PYTH_VAULT = "9xE5nckYaxJ2Bq8gt7xcGRKcUMvHWpxUEAWh8ZU3bppQ";
const RAYDIUM_CLMM_POOL = "9n3dSLrERZQp95dHXywft7xV8D8xnGFLaUHtEhQVaXaC";
const RAYDIUM_PYTH_VAULT = "CKzYCVH5opbXrC9Zt2g4o8Pee1oaKGPbEDozhWdJqRdg";

const ORCA_PROGRAM = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const RAYDIUM_CLMM_PROGRAM = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
const JUPITER_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

const DEFAULT_CONTEXT = {
  knownPoolAddresses: new Set([ORCA_POOL, RAYDIUM_CLMM_POOL]),
  knownPoolVaults: new Set([ORCA_PYTH_VAULT, RAYDIUM_PYTH_VAULT]),
  fallbackPoolAddress: ORCA_POOL,
  poolDexByAddress: new Map([
    [ORCA_POOL, "Orca Whirlpool"],
    [RAYDIUM_CLMM_POOL, "Raydium CLMM"],
  ]),
  prices: { pythPrice: 0.12, solPrice: 180 },
};

function tb(
  accountIndex: number,
  owner: string,
  mint: string,
  amount: string,
  decimals: number,
): TokenBalanceEntry {
  return {
    accountIndex,
    owner,
    mint,
    uiTokenAmount: { amount, decimals },
  };
}

function makeTx(overrides: Partial<ParsedSolanaTx> & {
  accountKeys: string[];
  outerPrograms: string[];
  innerPrograms?: string[];
  preBalances?: number[];
  postBalances?: number[];
  preTokenBalances?: TokenBalanceEntry[];
  postTokenBalances?: TokenBalanceEntry[];
  fee?: number;
  err?: unknown;
  signature?: string;
}): ParsedSolanaTx {
  const fee = overrides.fee ?? 5_000;
  const defaultPreBalances = overrides.accountKeys.map(() => 1_000_000_000);
  const defaultPostBalances = overrides.accountKeys.map((_, idx) =>
    idx === 0 ? 1_000_000_000 - fee : 1_000_000_000,
  );
  return {
    slot: overrides.slot ?? 350_000_000,
    blockTime: overrides.blockTime === undefined ? 1_750_000_000 : overrides.blockTime,
    transaction: {
      signatures: [overrides.signature ?? "5ihT7HS7vPcv1111111111111111111111111111111111111111111111111111"],
      message: {
        accountKeys: overrides.accountKeys.map((pubkey, i) => ({
          pubkey,
          signer: i === 0,
        })),
        instructions: overrides.outerPrograms.map((programId) => ({ programId })),
      },
    },
    meta: {
      err: overrides.err ?? null,
      fee,
      preBalances: overrides.preBalances ?? defaultPreBalances,
      postBalances: overrides.postBalances ?? defaultPostBalances,
      preTokenBalances: overrides.preTokenBalances ?? [],
      postTokenBalances: overrides.postTokenBalances ?? [],
      innerInstructions: overrides.innerPrograms
        ? [{ index: 0, instructions: overrides.innerPrograms.map((programId) => ({ programId })) }]
        : [],
    },
  };
}

describe("classifyPythTransaction", () => {
  it("classifies a direct Orca Whirlpool SELL", () => {
    const user = "5HmfQs7eve8GSECKH7s6KS4PyLWDQZRp1hbnnvP9w822";
    const tx = makeTx({
      accountKeys: [user, "userPythAta", ORCA_PYTH_VAULT, "userWsolAta", "orcaWsolVault"],
      outerPrograms: [SYSTEM_PROGRAM, ORCA_PROGRAM],
      fee: 10_000,
      preTokenBalances: [
        tb(1, user, PYTH_MINT, "1000000000", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(3, user, WSOL_MINT, "0", 9),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, user, PYTH_MINT, "376900000", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "50623100000", 6),
        tb(3, user, WSOL_MINT, "420037131", 9),
        tb(4, ORCA_POOL, WSOL_MINT, "9579962869", 9),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).not.toBeNull();
    expect(result).toMatchObject({
      kind: "SELL",
      pythAmountRaw: "623100000",
      pythAmount: 623.1,
      counterMint: WSOL_MINT,
      counterSymbol: "SOL",
      counterAmountRaw: "420037131",
      trader: user,
      feePayer: user,
      dex: "Orca Whirlpool",
      router: "Direct",
      poolAddress: ORCA_POOL,
    });
    expect(result!.usdValue).toBeCloseTo(0.420037131 * 180, 6);
  });

  it("classifies a relayer/bot-signed SELL where trader != feePayer", () => {
    const relayer = "HYe4vSaE111111111111111111111111111111111111";
    const botVault = "CsVdJ8WH8Q9eHSTRpwtwN3TYApm24QnLKYUMNxJ3DaED";
    const tx = makeTx({
      accountKeys: [relayer, "botPythAta", ORCA_PYTH_VAULT, "botWsolAta", "orcaWsolVault"],
      outerPrograms: ["BoobsBSMpFRBA91sNwKLYShRRQPH5GjoCH4NhLUt4yRo"],
      innerPrograms: [ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, botVault, PYTH_MINT, "2000000000", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(3, botVault, WSOL_MINT, "0", 9),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, botVault, PYTH_MINT, "1386829551", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "50613170449", 6),
        tb(3, botVault, WSOL_MINT, "413270657", 9),
        tb(4, ORCA_POOL, WSOL_MINT, "9586729343", 9),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "SELL",
      trader: botVault,
      feePayer: relayer,
      pythAmountRaw: "613170449",
      counterMint: WSOL_MINT,
      counterAmountRaw: "413270657",
      dex: "Orca Whirlpool",
      router: "Bot / Custom",
    });
  });

  it("classifies a native SOL BUY (WSOL created & closed) and ignores ATA rent", () => {
    const buyer = "Buyer11111111111111111111111111111111111111";
    const ataRent = 2_039_280;
    const solSpentLamports = 500_000_000;
    const fee = 5_000;
    const tx = makeTx({
      accountKeys: [buyer, "newBuyerPythAta", ORCA_PYTH_VAULT, "orcaWsolVault"],
      outerPrograms: [JUPITER_PROGRAM],
      innerPrograms: [ORCA_PROGRAM],
      fee,
      preBalances: [5_000_000_000, 0, 2_039_280, 10_000_000_000],
      postBalances: [
        5_000_000_000 - solSpentLamports - ataRent - fee,
        ataRent,
        2_039_280,
        10_000_000_000,
      ],
      preTokenBalances: [
        tb(2, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(3, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, buyer, PYTH_MINT, "750000000", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "49250000000", 6),
        tb(3, ORCA_POOL, WSOL_MINT, "10500000000", 9),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "BUY",
      pythAmountRaw: "750000000",
      pythAmount: 750,
      counterMint: WSOL_MINT,
      counterSymbol: "SOL",
      counterAmountRaw: String(solSpentLamports),
      trader: buyer,
      dex: "Orca Whirlpool",
      router: "Jupiter",
    });
    expect(result!.usdValue).toBeCloseTo(0.5 * 180, 6);
  });

  it("classifies a multi-hop Jupiter BUY (USDC -> SOL -> PYTH) with new PYTH ATA rent ignored", () => {
    const buyer = "BuyerUsdc1111111111111111111111111111111111";
    const ataRent = 2_039_280;
    const fee = 10_000;
    const tx = makeTx({
      accountKeys: [buyer, "buyerUsdcAta", "newBuyerPythAta", ORCA_PYTH_VAULT, "otherPool"],
      outerPrograms: [JUPITER_PROGRAM],
      innerPrograms: [RAYDIUM_CLMM_PROGRAM, ORCA_PROGRAM],
      fee,
      preBalances: [2_000_000_000, 2_039_280, 0, 2_039_280, 2_039_280],
      postBalances: [2_000_000_000 - ataRent - fee, 2_039_280, ataRent, 2_039_280, 2_039_280],
      preTokenBalances: [
        tb(1, buyer, USDC_MINT, "250000000", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "90000000000", 6),
      ],
      postTokenBalances: [
        tb(1, buyer, USDC_MINT, "150000000", 6),
        tb(2, buyer, PYTH_MINT, "800000000", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "89200000000", 6),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "BUY",
      pythAmountRaw: "800000000",
      counterMint: USDC_MINT,
      counterSymbol: "USDC",
      counterAmountRaw: "100000000",
      usdValue: 100,
      router: "Jupiter",
      dex: "Orca Whirlpool",
    });
    expect(result!.priceUsd).toBeCloseTo(100 / 800, 6);
  });

  it("classifies atomic arbitrage across two known PYTH pools as ARB", () => {
    const arbBot = "ArbBot1111111111111111111111111111111111111";
    const tx = makeTx({
      accountKeys: [
        arbBot,
        "botWsolAta",
        ORCA_PYTH_VAULT,
        "orcaWsolVault",
        RAYDIUM_PYTH_VAULT,
        "rayWsolVault",
      ],
      outerPrograms: [ORCA_PROGRAM, RAYDIUM_CLMM_PROGRAM],
      preTokenBalances: [
        tb(1, arbBot, WSOL_MINT, "5000000000", 9),
        tb(2, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(3, ORCA_POOL, WSOL_MINT, "10000000000", 9),
        tb(4, RAYDIUM_CLMM_POOL, PYTH_MINT, "50000000000", 6),
        tb(5, RAYDIUM_CLMM_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, arbBot, WSOL_MINT, "5025000000", 9),
        tb(2, ORCA_POOL, PYTH_MINT, "49000000000", 6),
        tb(3, ORCA_POOL, WSOL_MINT, "10650000000", 9),
        tb(4, RAYDIUM_CLMM_POOL, PYTH_MINT, "51000000000", 6),
        tb(5, RAYDIUM_CLMM_POOL, WSOL_MINT, "9325000000", 9),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "ARB",
      pythAmountRaw: "1000000000",
      pythAmount: 1000,
      trader: arbBot,
      feePayer: arbBot,
    });
  });

  it("classifies a routed intermediate hop through PYTH (SOL -> PYTH -> JUP) as INTERMEDIATE", () => {
    const user = "RouterUser111111111111111111111111111111111";
    const tx = makeTx({
      accountKeys: [
        user,
        "userWsol",
        "userJup",
        ORCA_PYTH_VAULT,
        "orcaWsolVault",
        RAYDIUM_PYTH_VAULT,
        "rayJupVault",
      ],
      outerPrograms: [JUPITER_PROGRAM],
      innerPrograms: [ORCA_PROGRAM, RAYDIUM_CLMM_PROGRAM],
      preTokenBalances: [
        tb(1, user, WSOL_MINT, "2000000000", 9),
        tb(2, user, JUP_MINT, "0", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
        tb(5, RAYDIUM_CLMM_POOL, PYTH_MINT, "50000000000", 6),
        tb(6, RAYDIUM_CLMM_POOL, JUP_MINT, "50000000000", 6),
      ],
      postTokenBalances: [
        tb(1, user, WSOL_MINT, "1000000000", 9),
        tb(2, user, JUP_MINT, "300000000", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "48500000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "11000000000", 9),
        tb(5, RAYDIUM_CLMM_POOL, PYTH_MINT, "51500000000", 6),
        tb(6, RAYDIUM_CLMM_POOL, JUP_MINT, "49700000000", 6),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "INTERMEDIATE",
      pythAmountRaw: "1500000000",
      pythAmount: 1500,
      trader: user,
      router: "Jupiter",
    });
  });

  it("ignores LP add and LP remove transactions (same-direction PYTH and quote)", () => {
    const lp = "LpProvider111111111111111111111111111111111";
    const lpAdd = makeTx({
      accountKeys: [lp, "lpPyth", "lpWsol", ORCA_PYTH_VAULT, "orcaWsol"],
      outerPrograms: [ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, lp, PYTH_MINT, "1000000000", 6),
        tb(2, lp, WSOL_MINT, "2000000000", 9),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, lp, PYTH_MINT, "500000000", 6),
        tb(2, lp, WSOL_MINT, "1500000000", 9),
        tb(3, ORCA_POOL, PYTH_MINT, "50500000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10500000000", 9),
      ],
    });
    expect(classifyPythTransaction(lpAdd, DEFAULT_CONTEXT)).toBeNull();

    const lpRemove = makeTx({
      accountKeys: [lp, "lpPyth", "lpWsol", ORCA_PYTH_VAULT, "orcaWsol"],
      outerPrograms: [ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, lp, PYTH_MINT, "500000000", 6),
        tb(2, lp, WSOL_MINT, "1500000000", 9),
        tb(3, ORCA_POOL, PYTH_MINT, "50500000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10500000000", 9),
      ],
      postTokenBalances: [
        tb(1, lp, PYTH_MINT, "1000000000", 6),
        tb(2, lp, WSOL_MINT, "2000000000", 9),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
    });
    expect(classifyPythTransaction(lpRemove, DEFAULT_CONTEXT)).toBeNull();
  });

  it("ignores plain wallet-to-wallet PYTH transfers, failed txs, and dust", () => {
    const alice = "Alice11111111111111111111111111111111111111";
    const bob = "Bob1111111111111111111111111111111111111111";
    const transfer = makeTx({
      accountKeys: [alice, "alicePyth", "bobPyth"],
      outerPrograms: ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"],
      preTokenBalances: [
        tb(1, alice, PYTH_MINT, "1000000000", 6),
        tb(2, bob, PYTH_MINT, "0", 6),
      ],
      postTokenBalances: [
        tb(1, alice, PYTH_MINT, "500000000", 6),
        tb(2, bob, PYTH_MINT, "500000000", 6),
      ],
    });
    expect(classifyPythTransaction(transfer, DEFAULT_CONTEXT)).toBeNull();

    const failed = makeTx({
      accountKeys: [alice, "aPyth", ORCA_PYTH_VAULT, "aWsol", "oWsol"],
      outerPrograms: [ORCA_PROGRAM],
      err: { InstructionError: [0, "Custom"] },
      preTokenBalances: [tb(1, alice, PYTH_MINT, "1000000000", 6)],
      postTokenBalances: [tb(1, alice, PYTH_MINT, "0", 6)],
    });
    expect(classifyPythTransaction(failed, DEFAULT_CONTEXT)).toBeNull();

    const dust = makeTx({
      accountKeys: [alice, "aPyth", ORCA_PYTH_VAULT, "aWsol", "oWsol"],
      outerPrograms: [ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, alice, PYTH_MINT, "10000", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(3, alice, WSOL_MINT, "0", 9),
      ],
      postTokenBalances: [
        tb(1, alice, PYTH_MINT, "5000", 6), // 0.005 PYTH < 0.01 threshold
        tb(2, ORCA_POOL, PYTH_MINT, "50000005000", 6),
        tb(3, alice, WSOL_MINT, "1000", 9),
      ],
    });
    expect(classifyPythTransaction(dust, DEFAULT_CONTEXT)).toBeNull();
  });

  it("falls back to spot PYTH price when counter asset is non-stablecoin SPL token", () => {
    const trader = "JupTrader1111111111111111111111111111111111";
    const tx = makeTx({
      accountKeys: [trader, "tPyth", "tJup", RAYDIUM_PYTH_VAULT, "rJup"],
      outerPrograms: [RAYDIUM_CLMM_PROGRAM],
      preTokenBalances: [
        tb(1, trader, PYTH_MINT, "0", 6),
        tb(2, trader, JUP_MINT, "50000000", 6),
        tb(3, RAYDIUM_CLMM_POOL, PYTH_MINT, "10000000000", 6),
        tb(4, RAYDIUM_CLMM_POOL, JUP_MINT, "10000000000", 6),
      ],
      postTokenBalances: [
        tb(1, trader, PYTH_MINT, "500000000", 6), // +500 PYTH
        tb(2, trader, JUP_MINT, "0", 6),
        tb(3, RAYDIUM_CLMM_POOL, PYTH_MINT, "9500000000", 6),
        tb(4, RAYDIUM_CLMM_POOL, JUP_MINT, "10050000000", 6),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "BUY",
      pythAmount: 500,
      counterMint: JUP_MINT,
      counterSymbol: "JUP",
      usdValue: 500 * 0.12,
      priceUsd: 0.12,
    });
  });

  it("classifies 3-hop arb through an untracked Orca PYTH/RENDER pool as ARB when accountOwnerPrograms identifies it", () => {
    const arbBot = "6nRjkx3h1Tw1vxn93eTtgf9pL8P17Mu2sEiynNVHTC8n";
    const untrackedRayRenderSol = "82RPEfyp6Xa7bBwUDC4HEQsDDt5777m6uPGLExiQxHyX";
    const untrackedOrcaPythRender = "8YFtxacTrJvMazL6sNLcz5AS2GSQT9mbRcybMoDhUKnH";
    const RENDER_MINT = "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof";
    const tx = makeTx({
      accountKeys: [
        arbBot,
        "raySol",
        "rayRender",
        "orcaRender",
        "orcaPyth",
        ORCA_PYTH_VAULT,
        "orcaWsol",
      ],
      outerPrograms: ["WwtnrYhYZKeCx9mtL6i4ggh2DhE7iCWgP5ZeCBuqfFp"],
      innerPrograms: [RAYDIUM_CLMM_PROGRAM, ORCA_PROGRAM],
      preBalances: [1_000_000_000, 1, 1, 1, 1, 1, 1],
      postBalances: [1_000_000_000 - 5_000 + 11_677, 1, 1, 1, 1, 1, 1],
      preTokenBalances: [
        tb(1, untrackedRayRenderSol, WSOL_MINT, "1000000000", 9),
        tb(2, untrackedRayRenderSol, RENDER_MINT, "500000000", 8),
        tb(3, untrackedOrcaPythRender, RENDER_MINT, "500000000", 8),
        tb(4, untrackedOrcaPythRender, PYTH_MINT, "1000000000", 6),
        tb(5, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(6, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, untrackedRayRenderSol, WSOL_MINT, "1016888480", 9),
        tb(2, untrackedRayRenderSol, RENDER_MINT, "403999129", 8),
        tb(3, untrackedOrcaPythRender, RENDER_MINT, "596000871", 8),
        tb(4, untrackedOrcaPythRender, PYTH_MINT, "975047361", 6),
        tb(5, ORCA_POOL, PYTH_MINT, "50024952639", 6),
        tb(6, ORCA_POOL, WSOL_MINT, "9983099843", 9),
      ],
    });

    const result = classifyPythTransaction(tx, {
      ...DEFAULT_CONTEXT,
      accountOwnerPrograms: new Map([
        [untrackedRayRenderSol, RAYDIUM_CLMM_PROGRAM],
        [untrackedOrcaPythRender, ORCA_PROGRAM],
      ]),
    });

    expect(result).toMatchObject({
      kind: "ARB",
      pythAmountRaw: "24952639",
      pythAmount: 24.952639,
      trader: arbBot,
    });
  });

  it("classifies 5-pool split arbitrage with an untracked Meteora DLMM pool as ARB", () => {
    const arbBot = "MoSteYX9cA88KzDukgxVTcbXcP18bMh6JzVsx3qXr6m";
    const untrackedMeteora = "Ezooj1bt3KJodMfnwDBodFfPsx7dnyhXnLtKEFDh5BWV";
    const rayAmmAuth = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
    const METEORA_DLMM_PROGRAM = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
    const tx = makeTx({
      accountKeys: [
        arbBot,
        "metPyth",
        "metWsol",
        "rayPyth",
        "rayWsol",
        ORCA_PYTH_VAULT,
        "orcaWsol",
      ],
      outerPrograms: ["LVDVYRcogqF4Ti2n5kPr852cDMgrPwGg6gShxypp34K"],
      innerPrograms: [METEORA_DLMM_PROGRAM, ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, untrackedMeteora, PYTH_MINT, "500000000", 6),
        tb(2, untrackedMeteora, WSOL_MINT, "100000000", 9),
        tb(3, rayAmmAuth, PYTH_MINT, "500000000", 6),
        tb(4, rayAmmAuth, WSOL_MINT, "100000000", 9),
        tb(5, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(6, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, untrackedMeteora, PYTH_MINT, "498741007", 6), // -1.258993
        tb(2, untrackedMeteora, WSOL_MINT, "100849513", 9),
        tb(3, rayAmmAuth, PYTH_MINT, "474408286", 6), // -25.591714
        tb(4, rayAmmAuth, WSOL_MINT, "117335848", 9),
        tb(5, ORCA_POOL, PYTH_MINT, "50026850707", 6), // +26.850707
        tb(6, ORCA_POOL, WSOL_MINT, "9981814639", 9),
      ],
    });

    const result = classifyPythTransaction(tx, {
      ...DEFAULT_CONTEXT,
      accountOwnerPrograms: new Map([
        [untrackedMeteora, METEORA_DLMM_PROGRAM],
      ]),
    });

    expect(result).toMatchObject({
      kind: "ARB",
      pythAmountRaw: "26850707",
      pythAmount: 26.850707,
      trader: arbBot,
    });
  });

  it("treats Meteora Dynamic Vault PDA (8ibuD...) as a pool via POOL_OWNER_PROGRAMS instead of a directional trader", () => {
    expect(POOL_OWNER_PROGRAMS[METEORA_DYNAMIC_VAULT_PROGRAM]).toBe("Meteora Pools");
    expect(SHARED_POOL_AUTHORITIES.has(METEORA_DYNAMIC_VAULT_PROGRAM)).toBe(false);
    expect(DEX_PROGRAMS[METEORA_DYNAMIC_VAULT_PROGRAM]).toBeUndefined();

    const arbBot = "ArbBotMeteora111111111111111111111111111111";
    const meteoraPythVaultPda = "8ibuDTaKWRopXKSgkAWZ1qdcdDkz5rtAdoK8t7Qgq97D";
    const meteoraWsolVaultPda = "FERjPVNEa7Udq8CEv68h6tPL46Tq7ieE49HrMNph2L2f";
    const METEORA_POOLS_PROGRAM = "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB";

    const tx = makeTx({
      accountKeys: [
        arbBot,
        "botWsol",
        "metPythTokenAcct",
        "metWsolTokenAcct",
        ORCA_PYTH_VAULT,
        "orcaWsolVault",
      ],
      outerPrograms: ["CustomArb1111111111111111111111111111111111"],
      innerPrograms: [METEORA_POOLS_PROGRAM, ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, arbBot, WSOL_MINT, "100000000", 9),
        tb(2, meteoraPythVaultPda, PYTH_MINT, "1000000000", 6),
        tb(3, meteoraWsolVaultPda, WSOL_MINT, "1000000000", 9),
        tb(4, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(5, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, arbBot, WSOL_MINT, "100008100", 9), // +0.0000081 SOL profit
        tb(2, meteoraPythVaultPda, PYTH_MINT, "970050000", 6), // -29.95 PYTH
        tb(3, meteoraWsolVaultPda, WSOL_MINT, "1019960000", 9),
        tb(4, ORCA_POOL, PYTH_MINT, "50029950000", 6), // +29.95 PYTH
        tb(5, ORCA_POOL, WSOL_MINT, "9980031900", 9), // -0.0199681 SOL
      ],
    });

    const result = classifyPythTransaction(tx, {
      ...DEFAULT_CONTEXT,
      accountOwnerPrograms: new Map([
        [meteoraPythVaultPda, METEORA_DYNAMIC_VAULT_PROGRAM],
        [meteoraWsolVaultPda, METEORA_DYNAMIC_VAULT_PROGRAM],
      ]),
    });

    expect(result).toMatchObject({
      kind: "ARB",
      pythAmountRaw: "29950000",
      pythAmount: 29.95,
      trader: arbBot,
      counterMint: WSOL_MINT,
    });
    expect(result!.priceUsd).toBeCloseTo(0.12, 2);
  });

  it("classifies a Jupiter DCA BUY (KDFgurLC... shape) attributing trader to user wallet", () => {
    const keeper = "JD25qVGBVNxWgUqQej8789111111111111111111111";
    const userWallet = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
    const dcaOrderPda = "DcaOrderPda11111111111111111111111111111111";
    const JUPITER_DCA_PROGRAM = "DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M";

    const tx = makeTx({
      accountKeys: [
        keeper,
        "orderUsdcAta",
        "userPythAta",
        RAYDIUM_PYTH_VAULT,
        "rayUsdcVault",
      ],
      outerPrograms: [JUPITER_DCA_PROGRAM],
      innerPrograms: [JUPITER_PROGRAM, RAYDIUM_CLMM_PROGRAM],
      preTokenBalances: [
        tb(1, dcaOrderPda, USDC_MINT, "1000000000", 6),
        tb(2, userWallet, PYTH_MINT, "0", 6),
        tb(3, RAYDIUM_CLMM_POOL, PYTH_MINT, "100000000000", 6),
        tb(4, RAYDIUM_CLMM_POOL, USDC_MINT, "50000000000", 6),
      ],
      postTokenBalances: [
        tb(1, dcaOrderPda, USDC_MINT, "265000000", 6), // -735 USDC
        tb(2, userWallet, PYTH_MINT, "17251730000", 6), // +17,251.73 PYTH
        tb(3, RAYDIUM_CLMM_POOL, PYTH_MINT, "82748270000", 6),
        tb(4, RAYDIUM_CLMM_POOL, USDC_MINT, "50735000000", 6),
      ],
    });

    const result = classifyPythTransaction(tx, {
      ...DEFAULT_CONTEXT,
      prices: { pythPrice: 0.0426, solPrice: 180 },
      accountOwnerPrograms: new Map([[dcaOrderPda, JUPITER_DCA_PROGRAM]]),
    });

    expect(result).toMatchObject({
      kind: "BUY",
      pythAmountRaw: "17251730000",
      pythAmount: 17251.73,
      counterMint: USDC_MINT,
      counterSymbol: "USDC",
      counterAmount: 735,
      usdValue: 735,
      trader: userWallet,
      feePayer: keeper,
      router: "Jupiter DCA",
      dex: "Raydium CLMM",
    });
    expect(result!.priceUsd).toBeCloseTo(735 / 17251.73, 5);
  });

  it("classifies a Jupiter Limit SELL attributing trader to user wallet instead of Order PDA or fee collector", () => {
    const keeper = "Keeper1111111111111111111111111111111111111";
    const userWallet = "LimitUser1111111111111111111111111111111111";
    const feeCollector = "FeeAcct111111111111111111111111111111111111";
    const limitOrderPda = "LimitPda11111111111111111111111111111111111";
    const JUPITER_LIMIT_PROGRAM = "j1o2qRpjcyUwEvwtcfhEQefh773ZgjxcVRry7LDqg5X";

    const tx = makeTx({
      accountKeys: [
        keeper,
        "orderPythAta",
        "userUsdcAta",
        "feeUsdcAta",
        ORCA_PYTH_VAULT,
        "orcaUsdcVault",
      ],
      outerPrograms: [JUPITER_LIMIT_PROGRAM],
      innerPrograms: [JUPITER_PROGRAM, ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, limitOrderPda, PYTH_MINT, "1000000000", 6),
        tb(2, userWallet, USDC_MINT, "0", 6),
        tb(3, feeCollector, USDC_MINT, "0", 6),
        tb(4, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(5, ORCA_POOL, USDC_MINT, "50000000000", 6),
      ],
      postTokenBalances: [
        tb(1, limitOrderPda, PYTH_MINT, "0", 6), // -1000 PYTH
        tb(2, userWallet, USDC_MINT, "119880000", 6), // +119.88 USDC
        tb(3, feeCollector, USDC_MINT, "120000", 6), // +0.12 USDC fee
        tb(4, ORCA_POOL, PYTH_MINT, "51000000000", 6),
        tb(5, ORCA_POOL, USDC_MINT, "49880000000", 6),
      ],
    });

    const result = classifyPythTransaction(tx, {
      ...DEFAULT_CONTEXT,
      accountOwnerPrograms: new Map([[limitOrderPda, JUPITER_LIMIT_PROGRAM]]),
    });

    expect(result).toMatchObject({
      kind: "SELL",
      pythAmount: 1000,
      counterMint: USDC_MINT,
      counterAmount: 119.88,
      trader: userWallet,
      feePayer: keeper,
      router: "Jupiter Limit",
    });
  });

  it("classifies a Jupiter DCA SELL settling in native SOL to the user wallet", () => {
    const keeper = "KeeperSol1111111111111111111111111111111111";
    const userWallet = "DcaSolSeller1111111111111111111111111111111";
    const dcaOrderPda = "DcaSolPda1111111111111111111111111111111111";
    const JUPITER_RECURRING = "REC1vuSoxTEasnVLP9BudSpgWvMTHuZj2caEaGS5nVX";
    const fee = 5_000;

    const tx = makeTx({
      accountKeys: [keeper, userWallet, "orderPythAta", ORCA_PYTH_VAULT, "orcaWsolVault"],
      outerPrograms: [JUPITER_RECURRING],
      innerPrograms: [JUPITER_PROGRAM, ORCA_PROGRAM],
      fee,
      preBalances: [1_000_000_000, 500_000_000, 2_039_280, 2_039_280, 10_000_000_000],
      postBalances: [1_000_000_000 - fee, 500_000_000 + 666_666_667, 2_039_280, 2_039_280, 9_333_333_333],
      preTokenBalances: [
        tb(2, dcaOrderPda, PYTH_MINT, "1000000000", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(2, dcaOrderPda, PYTH_MINT, "0", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "51000000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "9333333333", 9),
      ],
    });

    const result = classifyPythTransaction(tx, {
      ...DEFAULT_CONTEXT,
      accountOwnerPrograms: new Map([[dcaOrderPda, JUPITER_RECURRING]]),
    });

    expect(result).toMatchObject({
      kind: "SELL",
      pythAmount: 1000,
      counterMint: WSOL_MINT,
      counterAmountRaw: "666666667",
      trader: userWallet,
      feePayer: keeper,
      router: "Jupiter DCA",
    });
  });

  it("handles opposite-sign WSOL wrap on BUY and WSOL unwrap/close on SELL", () => {
    const buyer = "WrapBuyer1111111111111111111111111111111111";
    const fee = 5_000;
    // Buyer wraps 1.0 SOL native into persistent WSOL ATA, swaps 0.6 SOL for 900 PYTH,
    // leaving +0.4 WSOL in ATA (nativeSolDelta = -1.0 SOL, wsolDelta = +0.4 WSOL => net -0.6 SOL).
    const wrapBuyTx = makeTx({
      accountKeys: [buyer, "buyerPythAta", "buyerWsolAta", ORCA_PYTH_VAULT, "orcaWsolVault"],
      outerPrograms: [JUPITER_PROGRAM],
      innerPrograms: [ORCA_PROGRAM],
      fee,
      preBalances: [5_000_000_000, 2_039_280, 2_039_280, 2_039_280, 10_000_000_000],
      postBalances: [
        5_000_000_000 - 1_000_000_000 - fee,
        2_039_280,
        2_039_280 + 400_000_000,
        2_039_280,
        10_600_000_000,
      ],
      preTokenBalances: [
        tb(1, buyer, PYTH_MINT, "0", 6),
        tb(2, buyer, WSOL_MINT, "0", 9),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, buyer, PYTH_MINT, "900000000", 6), // +900 PYTH ($108)
        tb(2, buyer, WSOL_MINT, "400000000", 9), // +0.4 WSOL remaining
        tb(3, ORCA_POOL, PYTH_MINT, "49100000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10600000000", 9),
      ],
    });

    const buyRes = classifyPythTransaction(wrapBuyTx, DEFAULT_CONTEXT);
    expect(buyRes).toMatchObject({
      kind: "BUY",
      pythAmount: 900,
      counterMint: WSOL_MINT,
      counterAmountRaw: "600000000",
      trader: buyer,
    });
    expect(buyRes!.usdValue).toBeCloseTo(0.6 * 180, 6);

    // Seller had 0.2 WSOL in ATA, sells 750 PYTH for 0.5 WSOL, then closes ATA receiving
    // +0.7 SOL + 2,039,280 rent in native SOL (wsolDelta = -0.2, nativeSolDelta = +0.7 => net +0.5 SOL).
    const seller = "UnwrapSeller1111111111111111111111111111111";
    const ataRent = 2_039_280;
    const unwrapSellTx = makeTx({
      accountKeys: [seller, "sellerPythAta", "sellerWsolAta", ORCA_PYTH_VAULT, "orcaWsolVault"],
      outerPrograms: [ORCA_PROGRAM],
      fee,
      preBalances: [1_000_000_000, 2_039_280, ataRent + 200_000_000, 2_039_280, 10_000_000_000],
      postBalances: [
        1_000_000_000 + 700_000_000 + ataRent - fee,
        2_039_280,
        0,
        2_039_280,
        9_500_000_000,
      ],
      preTokenBalances: [
        tb(1, seller, PYTH_MINT, "750000000", 6),
        tb(2, seller, WSOL_MINT, "200000000", 9),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, seller, PYTH_MINT, "0", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "50750000000", 6),
        tb(4, ORCA_POOL, WSOL_MINT, "9500000000", 9),
      ],
    });

    const sellRes = classifyPythTransaction(unwrapSellTx, DEFAULT_CONTEXT);
    expect(sellRes).toMatchObject({
      kind: "SELL",
      pythAmount: 750,
      counterMint: WSOL_MINT,
      counterAmountRaw: "500000000",
      trader: seller,
    });
    expect(sellRes!.usdValue).toBeCloseTo(0.5 * 180, 6);
  });

  it("classifies <0.005 SOL native swap and excludes Jito tip from counter amount", () => {
    const buyer = "SmallSolBuyer111111111111111111111111111111";
    const jitoTipAcct = [...JITO_TIP_ACCOUNTS][0];
    const solSpent = 2_000_000; // 0.002 SOL (< old 0.005 SOL dust threshold)
    const jitoTip = 1_000_000; // 0.001 SOL Jito tip
    const fee = 5_000;

    const tx = makeTx({
      accountKeys: [buyer, "buyerPythAta", ORCA_PYTH_VAULT, "orcaWsolVault", jitoTipAcct],
      outerPrograms: [JUPITER_PROGRAM],
      innerPrograms: [ORCA_PROGRAM],
      fee,
      preBalances: [1_000_000_000, 2_039_280, 2_039_280, 10_000_000_000, 50_000_000],
      postBalances: [
        1_000_000_000 - solSpent - jitoTip - fee,
        2_039_280,
        2_039_280,
        10_002_000_000,
        50_000_000 + jitoTip,
      ],
      preTokenBalances: [
        tb(1, buyer, PYTH_MINT, "0", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(3, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, buyer, PYTH_MINT, "3000000", 6), // +3 PYTH (~$0.36 = 0.002 SOL)
        tb(2, ORCA_POOL, PYTH_MINT, "49997000000", 6),
        tb(3, ORCA_POOL, WSOL_MINT, "10002000000", 9),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "BUY",
      pythAmount: 3,
      counterMint: WSOL_MINT,
      counterAmountRaw: String(solSpent),
      trader: buyer,
    });
    expect(result!.usdValue).toBeCloseTo(0.002 * 180, 6);
  });

  it("tracks shared-authority 2-pool ARB per token account without netting to 0", () => {
    const arbBot = "SharedAuthArb111111111111111111111111111111";
    const rayCpmmAuth = "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL";
    const RAYDIUM_CPMM_PROGRAM = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";

    const tx = makeTx({
      accountKeys: [
        arbBot,
        "botWsol",
        "cpmmPoolAPyth",
        "cpmmPoolAWsol",
        "cpmmPoolBPyth",
        "cpmmPoolBWsol",
      ],
      outerPrograms: ["BotProg111111111111111111111111111111111111"],
      innerPrograms: [RAYDIUM_CPMM_PROGRAM],
      preTokenBalances: [
        tb(1, arbBot, WSOL_MINT, "2000000000", 9),
        tb(2, rayCpmmAuth, PYTH_MINT, "10000000000", 6),
        tb(3, rayCpmmAuth, WSOL_MINT, "5000000000", 9),
        tb(4, rayCpmmAuth, PYTH_MINT, "10000000000", 6),
        tb(5, rayCpmmAuth, WSOL_MINT, "5000000000", 9),
      ],
      postTokenBalances: [
        tb(1, arbBot, WSOL_MINT, "2010000000", 9), // +0.01 SOL profit
        tb(2, rayCpmmAuth, PYTH_MINT, "9000000000", 6), // -1000 PYTH
        tb(3, rayCpmmAuth, WSOL_MINT, "5670000000", 9), // +0.67 SOL
        tb(4, rayCpmmAuth, PYTH_MINT, "11000000000", 6), // +1000 PYTH
        tb(5, rayCpmmAuth, WSOL_MINT, "4340000000", 9), // -0.66 SOL
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "ARB",
      pythAmountRaw: "1000000000",
      pythAmount: 1000,
      counterMint: WSOL_MINT,
      counterAmountRaw: "670000000",
      trader: arbBot,
      dex: "Raydium CPMM",
    });
    expect(result!.usdValue).toBeCloseTo(0.67 * 180, 6);
  });

  it("ranks counter-assets by estimated USD value so 10 SOL beats $0.01 USDC dust", () => {
    const buyer = "WhaleBuyer111111111111111111111111111111111";
    const tx = makeTx({
      accountKeys: [buyer, "bPyth", "bWsol", "bUsdc", ORCA_PYTH_VAULT, "oWsol"],
      outerPrograms: [JUPITER_PROGRAM],
      innerPrograms: [ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, buyer, PYTH_MINT, "0", 6),
        tb(2, buyer, WSOL_MINT, "20000000000", 9),
        tb(3, buyer, USDC_MINT, "1000000", 6),
        tb(4, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(5, ORCA_POOL, WSOL_MINT, "10000000000", 9),
      ],
      postTokenBalances: [
        tb(1, buyer, PYTH_MINT, "15000000000", 6), // +15,000 PYTH ($1,800)
        tb(2, buyer, WSOL_MINT, "10000000000", 9), // -10 SOL ($1,800)
        tb(3, buyer, USDC_MINT, "990000", 6), // -$0.01 USDC dust
        tb(4, ORCA_POOL, PYTH_MINT, "35000000000", 6),
        tb(5, ORCA_POOL, WSOL_MINT, "20000000000", 9),
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "BUY",
      counterMint: WSOL_MINT,
      counterSymbol: "SOL",
      counterAmount: 10,
      usdValue: 1800,
    });
  });

  it("classifies arb-bot tiny USDC profit + Jito tip as ARB (not INTERMEDIATE) and ignores unrelated non-PYTH pools", () => {
    const arbBot = "TinyProfitBot111111111111111111111111111111";
    const jitoTipAcct = [...JITO_TIP_ACCOUNTS][1];
    const unrelatedPool = "UnrelatedHoneyPool1111111111111111111111111";
    const HONEY_MINT = "4vMsoUT2BWatFweudnQM1xedRLfJgJ7hswhcpz4xgBTy";
    const jitoTip = 6_000_000; // 0.006 SOL
    const fee = 5_000;

    const tx = makeTx({
      accountKeys: [
        arbBot,
        "botUsdc",
        ORCA_PYTH_VAULT,
        "orcaWsol",
        RAYDIUM_PYTH_VAULT,
        "rayWsol",
        "unrelatedHoney",
        "unrelatedUsdc",
        jitoTipAcct,
      ],
      outerPrograms: ["ArbCustom1111111111111111111111111111111111"],
      innerPrograms: [ORCA_PROGRAM, RAYDIUM_CLMM_PROGRAM],
      fee,
      preBalances: [1_000_000_000, 1, 1, 1, 1, 1, 1, 1, 10_000_000],
      postBalances: [1_000_000_000 - jitoTip - fee, 1, 1, 1, 1, 1, 1, 1, 10_000_000 + jitoTip],
      preTokenBalances: [
        tb(1, arbBot, USDC_MINT, "1000000", 6),
        tb(2, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(3, ORCA_POOL, WSOL_MINT, "10000000000", 9),
        tb(4, RAYDIUM_CLMM_POOL, PYTH_MINT, "50000000000", 6),
        tb(5, RAYDIUM_CLMM_POOL, WSOL_MINT, "10000000000", 9),
        tb(6, unrelatedPool, HONEY_MINT, "500000000", 9),
        tb(7, unrelatedPool, USDC_MINT, "500000000", 6),
      ],
      postTokenBalances: [
        tb(1, arbBot, USDC_MINT, "1000006", 6), // +$0.000006 USDC profit
        tb(2, ORCA_POOL, PYTH_MINT, "49967730000", 6), // -32.27 PYTH
        tb(3, ORCA_POOL, WSOL_MINT, "10021513000", 9), // +0.021513 SOL ($3.87)
        tb(4, RAYDIUM_CLMM_POOL, PYTH_MINT, "50032270000", 6), // +32.27 PYTH
        tb(5, RAYDIUM_CLMM_POOL, WSOL_MINT, "9978487000", 9), // -0.021513 SOL
        tb(6, unrelatedPool, HONEY_MINT, "501000000", 9),
        tb(7, unrelatedPool, USDC_MINT, "499956000", 6), // -$0.044 USDC on unrelated pool
      ],
    });

    const result = classifyPythTransaction(tx, {
      ...DEFAULT_CONTEXT,
      accountOwnerPrograms: new Map([[unrelatedPool, ORCA_PROGRAM]]),
    });

    expect(result).toMatchObject({
      kind: "ARB",
      pythAmount: 32.27,
      counterMint: WSOL_MINT,
      trader: arbBot,
    });
    expect(result!.priceUsd).toBeCloseTo(0.12, 2);
  });

  it("compares ARB poolCounter by normalized USD (never raw BigInt across decimals)", () => {
    const arbBot = "DecimalArb111111111111111111111111111111111";
    const tx = makeTx({
      accountKeys: [
        arbBot,
        ORCA_PYTH_VAULT,
        "orcaWsol",
        RAYDIUM_PYTH_VAULT,
        "rayUsdc",
      ],
      outerPrograms: [ORCA_PROGRAM, RAYDIUM_CLMM_PROGRAM],
      preTokenBalances: [
        tb(1, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(2, ORCA_POOL, WSOL_MINT, "10000000000", 9),
        tb(3, RAYDIUM_CLMM_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, RAYDIUM_CLMM_POOL, USDC_MINT, "50000000000", 6),
      ],
      postTokenBalances: [
        tb(1, ORCA_POOL, PYTH_MINT, "49167000000", 6), // -833 PYTH (~$100)
        tb(2, ORCA_POOL, WSOL_MINT, "10200000000", 9), // +0.2 SOL = 200_000_000 raw ($36)
        tb(3, RAYDIUM_CLMM_POOL, PYTH_MINT, "50833000000", 6), // +833 PYTH
        tb(4, RAYDIUM_CLMM_POOL, USDC_MINT, "49900000000", 6), // -100 USDC = 100_000_000 raw ($100)
      ],
    });

    const result = classifyPythTransaction(tx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "ARB",
      pythAmount: 833,
      counterMint: USDC_MINT,
      counterAmount: 100,
      usdValue: 100,
    });
  });

  it("guards split-route INTERMEDIATE slivers and zero-counter ARBs against outlier prices", () => {
    const user = "SplitRouteUser11111111111111111111111111111";
    // User swaps 0.0121 SOL ($2.178) -> JUP, with a tiny 0.043 PYTH sliver routed through PYTH pools.
    const splitTx = makeTx({
      accountKeys: [user, "userWsol", "userJup", ORCA_PYTH_VAULT, RAYDIUM_PYTH_VAULT],
      outerPrograms: [JUPITER_PROGRAM],
      innerPrograms: [ORCA_PROGRAM, RAYDIUM_CLMM_PROGRAM],
      preTokenBalances: [
        tb(1, user, WSOL_MINT, "100000000", 9),
        tb(2, user, JUP_MINT, "0", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, RAYDIUM_CLMM_POOL, PYTH_MINT, "50000000000", 6),
      ],
      postTokenBalances: [
        tb(1, user, WSOL_MINT, "87900000", 9), // -0.0121 SOL
        tb(2, user, JUP_MINT, "3000000", 6), // +3 JUP
        tb(3, ORCA_POOL, PYTH_MINT, "49999957000", 6), // -0.043 PYTH
        tb(4, RAYDIUM_CLMM_POOL, PYTH_MINT, "50000043000", 6), // +0.043 PYTH
      ],
    });

    const splitRes = classifyPythTransaction(splitTx, {
      ...DEFAULT_CONTEXT,
      prices: { pythPrice: 0.042, solPrice: 180 },
    });
    expect(splitRes).toMatchObject({
      kind: "INTERMEDIATE",
      pythAmount: 0.043,
      trader: user,
      priceUsd: 0.042,
    });
    expect(splitRes!.usdValue).toBeCloseTo(0.043 * 0.042, 6);

    // Zero counterAmount ARB falls back to spot pythPrice instead of $0
    const zeroCounterArb = makeTx({
      accountKeys: ["ArbZero111111111111111111111111111111111111", ORCA_PYTH_VAULT, RAYDIUM_PYTH_VAULT],
      outerPrograms: [ORCA_PROGRAM, RAYDIUM_CLMM_PROGRAM],
      preTokenBalances: [
        tb(1, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(2, RAYDIUM_CLMM_POOL, PYTH_MINT, "50000000000", 6),
      ],
      postTokenBalances: [
        tb(1, ORCA_POOL, PYTH_MINT, "49900000000", 6),
        tb(2, RAYDIUM_CLMM_POOL, PYTH_MINT, "50100000000", 6),
      ],
    });
    const zeroRes = classifyPythTransaction(zeroCounterArb, DEFAULT_CONTEXT);
    expect(zeroRes).toMatchObject({
      kind: "ARB",
      pythAmount: 100,
      usdValue: 12,
      priceUsd: 0.12,
    });
  });

  it("prefers feePayer/signers over non-signers on nonPoolPythTraders ties and recognizes expanded DEX/RFQ/stablecoins", () => {
    const signerUser = "SignerUser111111111111111111111111111111111";
    const unknownPda = "UnlistedPoolPda1111111111111111111111111111";
    const JUPITER_RFQ = "61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH";
    const ZEROFI_PROGRAM = "ZERor4xhbUycZ6gb9ntrhqscUcZmAbQDjEAtCf4hbZY";

    // Tie-break test: unknownPda appears first with -500 PYTH, signerUser has +500 PYTH
    const tieTx = makeTx({
      accountKeys: [signerUser, "pdaPyth", "pdaUsds", "userPyth", "userUsds"],
      outerPrograms: [JUPITER_RFQ],
      innerPrograms: [ZEROFI_PROGRAM],
      preTokenBalances: [
        tb(1, unknownPda, PYTH_MINT, "1000000000", 6),
        tb(2, unknownPda, USDS_MINT, "0", 6),
        tb(3, signerUser, PYTH_MINT, "0", 6),
        tb(4, signerUser, USDS_MINT, "100000000", 6),
      ],
      postTokenBalances: [
        tb(1, unknownPda, PYTH_MINT, "500000000", 6), // -500 PYTH
        tb(2, unknownPda, USDS_MINT, "60000000", 6), // +60 USDS
        tb(3, signerUser, PYTH_MINT, "500000000", 6), // +500 PYTH
        tb(4, signerUser, USDS_MINT, "40000000", 6), // -60 USDS
      ],
    });

    const result = classifyPythTransaction(tieTx, DEFAULT_CONTEXT);
    expect(result).toMatchObject({
      kind: "BUY",
      trader: signerUser,
      pythAmount: 500,
      counterMint: USDS_MINT,
      counterSymbol: "USDS",
      counterAmount: 60,
      usdValue: 60,
      priceUsd: 0.12,
      dex: "ZeroFi",
      router: "Jupiter RFQ",
    });

    // USD1 recognized as stablecoin too
    const usd1Tx = makeTx({
      accountKeys: [signerUser, "userPyth", "userUsd1", ORCA_PYTH_VAULT, "orcaUsd1"],
      outerPrograms: [ORCA_PROGRAM],
      preTokenBalances: [
        tb(1, signerUser, PYTH_MINT, "500000000", 6),
        tb(2, signerUser, USD1_MINT, "0", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "50000000000", 6),
        tb(4, ORCA_POOL, USD1_MINT, "50000000000", 6),
      ],
      postTokenBalances: [
        tb(1, signerUser, PYTH_MINT, "0", 6),
        tb(2, signerUser, USD1_MINT, "60000000", 6),
        tb(3, ORCA_POOL, PYTH_MINT, "50500000000", 6),
        tb(4, ORCA_POOL, USD1_MINT, "49940000000", 6),
      ],
    });
    const usd1Res = classifyPythTransaction(usd1Tx, DEFAULT_CONTEXT);
    expect(usd1Res).toMatchObject({
      kind: "SELL",
      counterMint: USD1_MINT,
      counterSymbol: "USD1",
      usdValue: 60,
    });
  });
});
