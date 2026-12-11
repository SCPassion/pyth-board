import type {
  ParsedInstructionLike,
  ParsedSolanaTx,
  TokenBalanceEntry,
} from "./types";

export const MAX_WEBHOOK_TRANSACTIONS = 200;
const MAX_WEBHOOK_SCAN_ITEMS = 2_000;

interface RawAccountKeyObject {
  pubkey?: unknown;
  signer?: unknown;
}

interface RawInstructionLike {
  programId?: unknown;
  programIdIndex?: unknown;
}

interface RawInnerInstructionGroup {
  index?: unknown;
  instructions?: unknown;
}

interface RawLoadedAddresses {
  writable?: unknown;
  readonly?: unknown;
}

interface RawTokenBalanceLike {
  accountIndex?: unknown;
  mint?: unknown;
  owner?: unknown;
  uiTokenAmount?: {
    amount?: unknown;
    decimals?: unknown;
    uiAmount?: unknown;
  } | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.length > 0) {
      out.push(item);
    }
  }
  return out;
}

function resolveInstruction(
  rawIx: unknown,
  accountKeys: Array<{ pubkey: string; signer: boolean }>,
): ParsedInstructionLike | null {
  if (!isRecord(rawIx)) return null;
  const ix = rawIx as RawInstructionLike;
  if (typeof ix.programId === "string" && ix.programId.length > 0) {
    return { programId: ix.programId };
  }
  if (
    typeof ix.programIdIndex === "number" &&
    Number.isInteger(ix.programIdIndex) &&
    ix.programIdIndex >= 0 &&
    ix.programIdIndex < accountKeys.length
  ) {
    return { programId: accountKeys[ix.programIdIndex].pubkey };
  }
  return null;
}

function normalizeTokenBalances(raw: unknown): TokenBalanceEntry[] | null {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return null;
  const out: TokenBalanceEntry[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const tb = entry as RawTokenBalanceLike;
    if (
      typeof tb.accountIndex !== "number" ||
      !Number.isInteger(tb.accountIndex) ||
      tb.accountIndex < 0
    ) {
      continue;
    }
    if (typeof tb.mint !== "string" || tb.mint.length === 0) continue;
    if (!tb.uiTokenAmount || typeof tb.uiTokenAmount !== "object") continue;
    if (typeof tb.uiTokenAmount.amount !== "string") continue;
    const decimals =
      typeof tb.uiTokenAmount.decimals === "number" &&
      Number.isFinite(tb.uiTokenAmount.decimals)
        ? tb.uiTokenAmount.decimals
        : 0;
    const uiAmount =
      typeof tb.uiTokenAmount.uiAmount === "number" &&
      Number.isFinite(tb.uiTokenAmount.uiAmount)
        ? tb.uiTokenAmount.uiAmount
        : tb.uiTokenAmount.uiAmount === null
          ? null
          : undefined;
    out.push({
      accountIndex: tb.accountIndex,
      mint: tb.mint,
      ...(typeof tb.owner === "string" && tb.owner.length > 0
        ? { owner: tb.owner }
        : {}),
      uiTokenAmount: {
        amount: tb.uiTokenAmount.amount,
        decimals,
        ...(uiAmount !== undefined ? { uiAmount } : {}),
      },
    });
  }
  return out;
}

function normalizeNumberArray(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: number[] = [];
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isFinite(item)) return undefined;
    out.push(item);
  }
  return out;
}

/**
 * Normalizes a Helius Raw Webhook Solana `json`-encoded transaction (or an
 * already-`jsonParsed` Solana RPC transaction) into `ParsedSolanaTx`.
 *
 * - Rejects failed (`meta.err !== null`) or malformed transactions with `null`.
 * - Appends `meta.loadedAddresses.writable` + `meta.loadedAddresses.readonly`
 *   to `accountKeys` (without duplicating if already flattened by `jsonParsed`).
 * - Resolves `programIdIndex` -> `programId` on outer and inner instructions.
 */
export function normalizeRawTransaction(raw: unknown): ParsedSolanaTx | null {
  if (!isRecord(raw)) return null;

  const meta = raw.meta;
  if (!isRecord(meta) || meta.err !== null) return null;

  const slot = raw.slot;
  if (typeof slot !== "number" || !Number.isFinite(slot) || slot < 0) return null;

  const rawBlockTime = raw.blockTime;
  let blockTime: number | null;
  if (rawBlockTime === null || rawBlockTime === undefined) {
    blockTime = null;
  } else if (typeof rawBlockTime === "number" && Number.isFinite(rawBlockTime)) {
    blockTime = rawBlockTime;
  } else {
    return null;
  }

  const transaction = raw.transaction;
  if (!isRecord(transaction)) return null;

  const signatures = extractStringArray(transaction.signatures);
  if (signatures.length === 0) return null;

  const message = transaction.message;
  if (!isRecord(message) || !Array.isArray(message.accountKeys) || message.accountKeys.length === 0) {
    return null;
  }

  const header = isRecord(message.header) ? message.header : null;
  const numRequiredSignatures =
    header &&
    typeof header.numRequiredSignatures === "number" &&
    Number.isInteger(header.numRequiredSignatures) &&
    header.numRequiredSignatures >= 1
      ? header.numRequiredSignatures
      : 1;

  const accountKeys: Array<{ pubkey: string; signer: boolean }> = [];
  for (let i = 0; i < message.accountKeys.length; i++) {
    const entry = message.accountKeys[i];
    if (typeof entry === "string" && entry.length > 0) {
      accountKeys.push({ pubkey: entry, signer: i < numRequiredSignatures });
    } else if (isRecord(entry)) {
      const keyObj = entry as RawAccountKeyObject;
      if (typeof keyObj.pubkey !== "string" || keyObj.pubkey.length === 0) {
        return null;
      }
      accountKeys.push({
        pubkey: keyObj.pubkey,
        signer:
          typeof keyObj.signer === "boolean"
            ? keyObj.signer
            : i < numRequiredSignatures,
      });
    } else {
      return null;
    }
  }

  // Append ALT loadedAddresses (writable then readonly) unless already flattened into accountKeys.
  if (isRecord(meta.loadedAddresses)) {
    const loaded = meta.loadedAddresses as RawLoadedAddresses;
    const loadedAll = [
      ...extractStringArray(loaded.writable),
      ...extractStringArray(loaded.readonly),
    ];
    if (loadedAll.length > 0) {
      const alreadyAppended =
        accountKeys.length >= loadedAll.length &&
        loadedAll.every(
          (addr, idx) =>
            accountKeys[accountKeys.length - loadedAll.length + idx].pubkey === addr,
        );
      if (!alreadyAppended) {
        for (const pubkey of loadedAll) {
          accountKeys.push({ pubkey, signer: false });
        }
      }
    }
  }

  const rawOuterInstructions = Array.isArray(message.instructions)
    ? message.instructions
    : [];
  const instructions: ParsedInstructionLike[] = [];
  for (const rawIx of rawOuterInstructions) {
    const resolved = resolveInstruction(rawIx, accountKeys);
    if (resolved) instructions.push(resolved);
  }

  let innerInstructions: Array<{
    index: number;
    instructions: ParsedInstructionLike[];
  }> | null = null;
  if (Array.isArray(meta.innerInstructions)) {
    innerInstructions = [];
    for (const rawGroup of meta.innerInstructions) {
      if (!isRecord(rawGroup)) continue;
      const group = rawGroup as RawInnerInstructionGroup;
      const index =
        typeof group.index === "number" && Number.isInteger(group.index) && group.index >= 0
          ? group.index
          : 0;
      const resolvedInner: ParsedInstructionLike[] = [];
      if (Array.isArray(group.instructions)) {
        for (const rawIx of group.instructions) {
          const resolved = resolveInstruction(rawIx, accountKeys);
          if (resolved) resolvedInner.push(resolved);
        }
      }
      innerInstructions.push({ index, instructions: resolvedInner });
    }
  }

  const fee =
    typeof meta.fee === "number" && Number.isFinite(meta.fee) ? meta.fee : undefined;
  const preBalances = normalizeNumberArray(meta.preBalances);
  const postBalances = normalizeNumberArray(meta.postBalances);
  const preTokenBalances = normalizeTokenBalances(meta.preTokenBalances);
  const postTokenBalances = normalizeTokenBalances(meta.postTokenBalances);

  return {
    slot,
    blockTime,
    transaction: {
      signatures,
      message: {
        accountKeys,
        instructions,
      },
    },
    meta: {
      err: null,
      ...(fee !== undefined ? { fee } : {}),
      ...(preBalances !== undefined ? { preBalances } : {}),
      ...(postBalances !== undefined ? { postBalances } : {}),
      preTokenBalances,
      postTokenBalances,
      innerInstructions,
    },
  };
}

/**
 * Extracts and normalizes succeeded Solana transactions from a Helius Raw
 * Webhook JSON payload (array or single transaction object), safely capped
 * at 200 normalized transactions.
 */
export function extractWebhookTransactions(payload: unknown): ParsedSolanaTx[] {
  if (payload === null || payload === undefined) return [];
  const items = Array.isArray(payload) ? payload : [payload];
  const results: ParsedSolanaTx[] = [];
  const scanLimit = Math.min(items.length, MAX_WEBHOOK_SCAN_ITEMS);

  for (let i = 0; i < scanLimit && results.length < MAX_WEBHOOK_TRANSACTIONS; i++) {
    const normalized = normalizeRawTransaction(items[i]);
    if (normalized) {
      results.push(normalized);
    }
  }

  return results;
}
