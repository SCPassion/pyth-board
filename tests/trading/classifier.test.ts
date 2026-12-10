import { describe, expect, it } from "vitest";
import { classifyPythTransaction } from "@/lib/trading/classifier";
import {
  JUP_MINT,
  PYTH_MINT,
  USDC_MINT,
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
});
