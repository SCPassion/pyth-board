import { describe, expect, it } from "vitest";
import { classifyPythTransaction } from "@/lib/trading/classifier";
import { PYTH_MINT, USDC_MINT, WSOL_MINT } from "@/lib/trading/constants";
import {
  MAX_WEBHOOK_TRANSACTIONS,
  extractWebhookTransactions,
  normalizeRawTransaction,
} from "@/lib/trading/raw-normalizer";

const ORCA_PROGRAM = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const JUPITER_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const ORCA_POOL = "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM";
const ORCA_PYTH_VAULT = "9xE5nckYaxJ2Bq8gt7xcGRKcUMvHWpxUEAWh8ZU3bppQ";

function makeRawWebhookTx(overrides: Record<string, unknown> = {}) {
  const user = "5HmfQs7eve8GSECKH7s6KS4PyLWDQZRp1hbnnvP9w822";
  return {
    slot: 479_808_615,
    blockTime: 1_796_907_647,
    version: 0,
    transaction: {
      signatures: ["5LAjKZM31111111111111111111111111111111111111111111111111111"],
      message: {
        header: {
          numRequiredSignatures: 1,
          numReadonlySignedAccounts: 0,
          numReadonlyUnsignedAccounts: 1,
        },
        // Indices 0..3 static; indices 4..5 come from meta.loadedAddresses!
        accountKeys: [user, "userPythAta", "userUsdcAta", JUPITER_PROGRAM],
        instructions: [
          { programIdIndex: 3, accounts: [0, 1, 2], data: "abc" },
        ],
      },
    },
    meta: {
      err: null,
      fee: 5_000,
      preBalances: [2_000_000_000, 2_039_280, 2_039_280, 1, 2_039_280, 2_039_280, 1],
      postBalances: [1_999_995_000, 2_039_280, 2_039_280, 1, 2_039_280, 2_039_280, 1],
      loadedAddresses: {
        // Index 4: ORCA_PYTH_VAULT, Index 5: orcaUsdcVault
        writable: [ORCA_PYTH_VAULT, "orcaUsdcVault"],
        // Index 6: ORCA_PROGRAM
        readonly: [ORCA_PROGRAM],
      },
      preTokenBalances: [
        {
          accountIndex: 1,
          mint: PYTH_MINT,
          owner: user,
          uiTokenAmount: { amount: "0", decimals: 6, uiAmount: 0 },
        },
        {
          accountIndex: 2,
          mint: USDC_MINT,
          owner: user,
          uiTokenAmount: { amount: "100000000", decimals: 6, uiAmount: 100 },
        },
        {
          accountIndex: 4,
          mint: PYTH_MINT,
          owner: ORCA_POOL,
          uiTokenAmount: { amount: "50000000000", decimals: 6, uiAmount: 50_000 },
        },
        {
          accountIndex: 5,
          mint: USDC_MINT,
          owner: ORCA_POOL,
          uiTokenAmount: { amount: "50000000000", decimals: 6, uiAmount: 50_000 },
        },
      ],
      postTokenBalances: [
        {
          accountIndex: 1,
          mint: PYTH_MINT,
          owner: user,
          uiTokenAmount: { amount: "2000000000", decimals: 6, uiAmount: 2_000 },
        },
        {
          accountIndex: 2,
          mint: USDC_MINT,
          owner: user,
          uiTokenAmount: { amount: "18000000", decimals: 6, uiAmount: 18 },
        },
        {
          accountIndex: 4,
          mint: PYTH_MINT,
          owner: ORCA_POOL,
          uiTokenAmount: { amount: "48000000000", decimals: 6, uiAmount: 48_000 },
        },
        {
          accountIndex: 5,
          mint: USDC_MINT,
          owner: ORCA_POOL,
          uiTokenAmount: { amount: "50082000000", decimals: 6, uiAmount: 50_082 },
        },
      ],
      innerInstructions: [
        {
          index: 0,
          instructions: [
            { programIdIndex: 6, accounts: [1, 4], data: "def" },
          ],
        },
      ],
    },
    ...overrides,
  };
}

describe("normalizeRawTransaction", () => {
  it("flattens loadedAddresses, resolves outer/inner programIdIndex, and classifies cleanly", () => {
    const raw = makeRawWebhookTx();
    const normalized = normalizeRawTransaction(raw);

    expect(normalized).not.toBeNull();
    expect(normalized!.transaction.message.accountKeys).toEqual([
      { pubkey: "5HmfQs7eve8GSECKH7s6KS4PyLWDQZRp1hbnnvP9w822", signer: true },
      { pubkey: "userPythAta", signer: false },
      { pubkey: "userUsdcAta", signer: false },
      { pubkey: JUPITER_PROGRAM, signer: false },
      { pubkey: ORCA_PYTH_VAULT, signer: false },
      { pubkey: "orcaUsdcVault", signer: false },
      { pubkey: ORCA_PROGRAM, signer: false },
    ]);
    expect(normalized!.transaction.message.instructions).toEqual([
      { programId: JUPITER_PROGRAM },
    ]);
    expect(normalized!.meta!.innerInstructions).toEqual([
      { index: 0, instructions: [{ programId: ORCA_PROGRAM }] },
    ]);

    const trade = classifyPythTransaction(normalized!, {
      knownPoolAddresses: new Set([ORCA_POOL]),
      knownPoolVaults: new Set([ORCA_PYTH_VAULT]),
      fallbackPoolAddress: ORCA_POOL,
      poolDexByAddress: new Map([[ORCA_POOL, "Orca Whirlpool"]]),
      prices: { pythPrice: 0.041, solPrice: 60 },
    });

    expect(trade).toMatchObject({
      kind: "BUY",
      pythAmount: 2_000,
      counterMint: USDC_MINT,
      counterAmount: 82,
      usdValue: 82,
      dex: "Orca Whirlpool",
      router: "Jupiter",
      poolAddress: ORCA_POOL,
    });
  });

  it("passes through already-jsonParsed transactions without duplicating loadedAddresses", () => {
    const user = "UserParsed111111111111111111111111111111111";
    const jsonParsed = {
      slot: 400_000_000,
      blockTime: 1_790_000_000,
      transaction: {
        signatures: ["ParsedSig1111111111111111111111111111111111"],
        message: {
          accountKeys: [
            { pubkey: user, signer: true, writable: true },
            { pubkey: ORCA_PYTH_VAULT, signer: false, source: "lookupTable" },
            { pubkey: ORCA_PROGRAM, signer: false, source: "lookupTable" },
          ],
          instructions: [{ programId: ORCA_PROGRAM }],
        },
      },
      meta: {
        err: null,
        fee: 5_000,
        loadedAddresses: {
          writable: [ORCA_PYTH_VAULT],
          readonly: [ORCA_PROGRAM],
        },
        preTokenBalances: [],
        postTokenBalances: [],
        innerInstructions: [{ index: 0, instructions: [{ programId: WSOL_MINT }] }],
      },
    };

    const normalized = normalizeRawTransaction(jsonParsed);
    expect(normalized).not.toBeNull();
    expect(normalized!.transaction.message.accountKeys).toHaveLength(3);
    expect(normalized!.transaction.message.instructions).toEqual([{ programId: ORCA_PROGRAM }]);
    expect(normalized!.meta!.innerInstructions).toEqual([
      { index: 0, instructions: [{ programId: WSOL_MINT }] },
    ]);
  });

  it("returns null for failed or malformed transactions", () => {
    expect(normalizeRawTransaction(null)).toBeNull();
    expect(normalizeRawTransaction("invalid")).toBeNull();
    expect(normalizeRawTransaction([])).toBeNull();

    const failed = makeRawWebhookTx();
    failed.meta.err = { InstructionError: [0, { Custom: 6001 }] } as unknown as null;
    expect(normalizeRawTransaction(failed)).toBeNull();

    const missingMeta = makeRawWebhookTx({ meta: null });
    expect(normalizeRawTransaction(missingMeta)).toBeNull();

    const emptySigs = makeRawWebhookTx();
    emptySigs.transaction.signatures = [];
    expect(normalizeRawTransaction(emptySigs)).toBeNull();

    const emptyKeys = makeRawWebhookTx();
    emptyKeys.transaction.message.accountKeys = [];
    expect(normalizeRawTransaction(emptyKeys)).toBeNull();
  });
});

describe("extractWebhookTransactions", () => {
  it("normalizes arrays, accepts single objects, skips failed/malformed items, and caps at 200", () => {
    const valid = makeRawWebhookTx();
    const failed = makeRawWebhookTx();
    failed.meta.err = "Failed" as unknown as null;

    // Single object
    expect(extractWebhookTransactions(valid)).toHaveLength(1);
    expect(extractWebhookTransactions(failed)).toHaveLength(0);
    expect(extractWebhookTransactions(null)).toEqual([]);

    // Mixed array
    const mixed = extractWebhookTransactions([failed, null, { bad: true }, valid]);
    expect(mixed).toHaveLength(1);
    expect(mixed[0].transaction.signatures[0]).toBe(valid.transaction.signatures[0]);

    // Caps at MAX_WEBHOOK_TRANSACTIONS (200)
    const largeBatch = Array.from({ length: 240 }, (_, i) => {
      const tx = makeRawWebhookTx();
      tx.transaction.signatures = [`Sig${i}`];
      return tx;
    });
    const capped = extractWebhookTransactions(largeBatch);
    expect(capped).toHaveLength(MAX_WEBHOOK_TRANSACTIONS);
    expect(capped[0].transaction.signatures[0]).toBe("Sig0");
    expect(capped[199].transaction.signatures[0]).toBe("Sig199");
  });
});
