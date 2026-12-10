import {
  DEX_PROGRAMS,
  KNOWN_TOKENS,
  PYTH_DECIMALS,
  PYTH_MINT,
  ROUTER_PROGRAMS,
  SHARED_POOL_AUTHORITIES,
  SOL_DECIMALS,
  STABLECOIN_MINTS,
  WSOL_MINT,
  formatTokenSymbol,
  rawToDecimal,
} from "./constants";
import type {
  ClassifiedTrade,
  ParsedSolanaTx,
  PriceSnapshot,
  TradeKind,
} from "./types";

const MIN_PYTH_RAW = 10_000n; // 0.01 PYTH
const NATIVE_SOL_DUST_LAMPORTS = 5_000_000n; // 0.005 SOL

export interface ClassificationContext {
  knownPoolAddresses: Set<string>;
  knownPoolVaults: Set<string>;
  fallbackPoolAddress: string;
  poolDexByAddress?: Map<string, string>;
  accountOwnerPrograms?: Map<string, string>;
  prices: PriceSnapshot;
}

function getAccountKeys(tx: ParsedSolanaTx): string[] {
  return (tx.transaction?.message?.accountKeys ?? []).map((entry) =>
    typeof entry === "string" ? entry : entry.pubkey,
  );
}

function identifyVenueAndRouter(
  tx: ParsedSolanaTx,
  context: ClassificationContext,
): { dex: string; router: string; hasKnownDexProgram: boolean } {
  const outerProgramIds = (tx.transaction?.message?.instructions ?? []).map(
    (ix) => ix.programId,
  );
  const innerProgramIds = (tx.meta?.innerInstructions ?? []).flatMap((group) =>
    (group.instructions ?? []).map((ix) => ix.programId),
  );
  const allProgramIds = [...outerProgramIds, ...innerProgramIds];

  let router: string | undefined;
  for (const programId of outerProgramIds) {
    if (ROUTER_PROGRAMS[programId]) {
      router = ROUTER_PROGRAMS[programId];
      break;
    }
  }
  if (!router) {
    for (const programId of innerProgramIds) {
      if (ROUTER_PROGRAMS[programId]) {
        router = ROUTER_PROGRAMS[programId];
        break;
      }
    }
  }

  const matchedDexes = [
    ...new Set(
      allProgramIds
        .map((id) => DEX_PROGRAMS[id])
        .filter((name): name is string => Boolean(name)),
    ),
  ];

  const fallbackDex = context.poolDexByAddress?.get(context.fallbackPoolAddress);
  let dex: string;
  if (matchedDexes.length === 1) {
    dex = matchedDexes[0];
  } else if (matchedDexes.length > 1) {
    dex = fallbackDex ?? "Multi-DEX";
  } else {
    dex = fallbackDex ?? "Solana DEX";
  }

  if (!router) {
    const hasDirectOuterDex = outerProgramIds.some((id) => Boolean(DEX_PROGRAMS[id]));
    router = hasDirectOuterDex ? "Direct" : "Bot / Custom";
  }

  return { dex, router, hasKnownDexProgram: matchedDexes.length > 0 };
}

function computeOwnerDeltas(
  tx: ParsedSolanaTx,
  accountKeys: string[],
): {
  ownerSplDeltas: Map<string, Map<string, bigint>>;
  ownerAccounts: Map<string, Set<string>>;
  mintDecimals: Map<string, number>;
  nativeSolDeltas: Map<string, bigint>;
} {
  const ownerSplDeltas = new Map<string, Map<string, bigint>>();
  const ownerAccounts = new Map<string, Set<string>>();
  const mintDecimals = new Map<string, number>([
    [PYTH_MINT, PYTH_DECIMALS],
    [WSOL_MINT, SOL_DECIMALS],
  ]);

  const preEntries = new Map<
    string,
    { accountIndex: number; owner: string; mint: string; amount: bigint; decimals: number }
  >();
  const tokenAccountIndices = new Set<number>();

  for (const entry of tx.meta?.preTokenBalances ?? []) {
    const account = accountKeys[entry.accountIndex];
    if (!account) continue;
    const owner = entry.owner ?? account;
    const decimals = entry.uiTokenAmount?.decimals ?? KNOWN_TOKENS[entry.mint]?.decimals ?? 0;
    mintDecimals.set(entry.mint, decimals);
    tokenAccountIndices.add(entry.accountIndex);
    if (!ownerAccounts.has(owner)) ownerAccounts.set(owner, new Set());
    ownerAccounts.get(owner)!.add(account);
    preEntries.set(`${entry.accountIndex}:${entry.mint}`, {
      accountIndex: entry.accountIndex,
      owner,
      mint: entry.mint,
      amount: BigInt(entry.uiTokenAmount?.amount ?? "0"),
      decimals,
    });
  }

  const seen = new Set<string>();
  const postAccountIndices = new Set<number>();
  const createdNonWsolTokenAccounts: number[] = [];

  for (const entry of tx.meta?.postTokenBalances ?? []) {
    const account = accountKeys[entry.accountIndex];
    if (!account) continue;
    const owner = entry.owner ?? account;
    const decimals = entry.uiTokenAmount?.decimals ?? KNOWN_TOKENS[entry.mint]?.decimals ?? 0;
    mintDecimals.set(entry.mint, decimals);
    tokenAccountIndices.add(entry.accountIndex);
    postAccountIndices.add(entry.accountIndex);
    if (!ownerAccounts.has(owner)) ownerAccounts.set(owner, new Set());
    ownerAccounts.get(owner)!.add(account);

    const key = `${entry.accountIndex}:${entry.mint}`;
    seen.add(key);
    const prev = preEntries.get(key);
    if (!prev && entry.mint !== WSOL_MINT) {
      createdNonWsolTokenAccounts.push(entry.accountIndex);
    }

    const delta = BigInt(entry.uiTokenAmount?.amount ?? "0") - (prev?.amount ?? 0n);
    if (delta !== 0n) {
      if (!ownerSplDeltas.has(owner)) ownerSplDeltas.set(owner, new Map());
      const byMint = ownerSplDeltas.get(owner)!;
      byMint.set(entry.mint, (byMint.get(entry.mint) ?? 0n) + delta);
    }
  }

  const closedNonWsolTokenAccounts: number[] = [];
  for (const [key, prev] of preEntries.entries()) {
    if (!seen.has(key)) {
      if (!postAccountIndices.has(prev.accountIndex) && prev.mint !== WSOL_MINT) {
        closedNonWsolTokenAccounts.push(prev.accountIndex);
      }
      if (prev.amount !== 0n) {
        if (!ownerSplDeltas.has(prev.owner)) ownerSplDeltas.set(prev.owner, new Map());
        const byMint = ownerSplDeltas.get(prev.owner)!;
        byMint.set(prev.mint, (byMint.get(prev.mint) ?? 0n) - prev.amount);
      }
    }
  }

  const nativeSolDeltas = new Map<string, bigint>();
  const preBalances = tx.meta?.preBalances ?? [];
  const postBalances = tx.meta?.postBalances ?? [];
  const fee = BigInt(tx.meta?.fee ?? 0);

  for (let idx = 0; idx < accountKeys.length; idx++) {
    if (tokenAccountIndices.has(idx)) continue;
    if (preBalances[idx] === undefined || postBalances[idx] === undefined) continue;
    let delta = BigInt(postBalances[idx]) - BigInt(preBalances[idx]);
    if (idx === 0) {
      delta += fee;
      // Offset rent locked in newly created non-WSOL token accounts paid by feePayer.
      for (const acctIdx of createdNonWsolTokenAccounts) {
        if (preBalances[acctIdx] !== undefined && postBalances[acctIdx] !== undefined) {
          delta += BigInt(postBalances[acctIdx]) - BigInt(preBalances[acctIdx]);
        }
      }
      for (const acctIdx of closedNonWsolTokenAccounts) {
        if (preBalances[acctIdx] !== undefined && postBalances[acctIdx] !== undefined) {
          delta += BigInt(postBalances[acctIdx]) - BigInt(preBalances[acctIdx]);
        }
      }
    }
    if (delta !== 0n) {
      nativeSolDeltas.set(accountKeys[idx], (nativeSolDeltas.get(accountKeys[idx]) ?? 0n) + delta);
    }
  }

  return { ownerSplDeltas, ownerAccounts, mintDecimals, nativeSolDeltas };
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function pickBestCounterAsset(
  deltas: Map<string, bigint>,
  nativeSolDelta: bigint,
  direction: "negative" | "positive",
  mintDecimals: Map<string, number>,
): { mint: string; amountRaw: bigint; decimals: number } | null {
  const candidates: Array<{ mint: string; amountRaw: bigint; decimals: number; priority: number }> = [];

  for (const [mint, delta] of deltas.entries()) {
    if (mint === PYTH_MINT) continue;
    if (direction === "negative" && delta >= 0n) continue;
    if (direction === "positive" && delta <= 0n) continue;

    const amountRaw = absBigInt(delta);
    const decimals = mintDecimals.get(mint) ?? KNOWN_TOKENS[mint]?.decimals ?? 6;
    const priority = STABLECOIN_MINTS.has(mint)
      ? 3
      : mint === WSOL_MINT
        ? 2
        : KNOWN_TOKENS[mint]
          ? 1
          : 0;
    candidates.push({ mint, amountRaw, decimals, priority });
  }

  const wsolDelta = deltas.get(WSOL_MINT) ?? 0n;
  const hasSplCandidate = candidates.length > 0;
  const nativeMatchesDirection =
    (direction === "negative" && nativeSolDelta < 0n) ||
    (direction === "positive" && nativeSolDelta > 0n);

  if (nativeMatchesDirection) {
    const absNative = absBigInt(nativeSolDelta);
    if (absNative > NATIVE_SOL_DUST_LAMPORTS) {
      if (wsolDelta !== 0n) {
        // Combine meaningful native SOL wrap/unwrap remainder with WSOL if moving same direction.
        const existing = candidates.find((c) => c.mint === WSOL_MINT);
        if (existing) {
          existing.amountRaw += absNative;
        }
      } else if (!hasSplCandidate) {
        candidates.push({
          mint: WSOL_MINT,
          amountRaw: absNative,
          decimals: SOL_DECIMALS,
          priority: 2,
        });
      }
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const aNorm = rawToDecimal(a.amountRaw, a.decimals);
    const bNorm = rawToDecimal(b.amountRaw, b.decimals);
    return bNorm - aNorm;
  });

  const best = candidates[0];
  if (best.mint === WSOL_MINT && best.amountRaw === 0n) return null;
  return { mint: best.mint, amountRaw: best.amountRaw, decimals: best.decimals };
}

function computeValuation(
  pythAmount: number,
  counterMint: string,
  counterAmount: number,
  prices: PriceSnapshot,
): { usdValue: number | null; priceUsd: number | null } {
  if (STABLECOIN_MINTS.has(counterMint)) {
    const usdValue = counterAmount;
    const priceUsd = pythAmount > 0 ? usdValue / pythAmount : null;
    return { usdValue, priceUsd };
  }
  if (counterMint === WSOL_MINT && prices.solPrice > 0) {
    const usdValue = counterAmount * prices.solPrice;
    const priceUsd = pythAmount > 0 ? usdValue / pythAmount : null;
    return { usdValue, priceUsd };
  }
  if (prices.pythPrice > 0) {
    return { usdValue: pythAmount * prices.pythPrice, priceUsd: prices.pythPrice };
  }
  return { usdValue: null, priceUsd: null };
}

export function classifyPythTransaction(
  tx: ParsedSolanaTx,
  context: ClassificationContext,
): ClassifiedTrade | null {
  if (!tx?.meta || tx.meta.err !== null || !tx.blockTime) return null;
  const signature = tx.transaction?.signatures?.[0];
  if (!signature) return null;

  const accountKeys = getAccountKeys(tx);
  const feePayer = accountKeys[0];
  if (!feePayer) return null;

  const { ownerSplDeltas, ownerAccounts, mintDecimals, nativeSolDeltas } =
    computeOwnerDeltas(tx, accountKeys);

  const isPoolOwner = (owner: string): boolean => {
    if (context.knownPoolAddresses.has(owner)) return true;
    if (SHARED_POOL_AUTHORITIES.has(owner)) return true;
    const ownerProgram = context.accountOwnerPrograms?.get(owner);
    if (ownerProgram && DEX_PROGRAMS[ownerProgram]) return true;
    const accounts = ownerAccounts.get(owner);
    if (accounts) {
      for (const acct of accounts) {
        if (context.knownPoolVaults.has(acct)) return true;
      }
    }
    return false;
  };

  let poolPythIn = 0n;
  let poolPythOut = 0n;
  let primaryPoolAddress = context.fallbackPoolAddress;
  let maxPoolPythAbs = 0n;
  const poolOwners: string[] = [];
  const nonPoolPythTraders: Array<{ owner: string; pythDelta: bigint }> = [];

  for (const [owner, byMint] of ownerSplDeltas.entries()) {
    const pythDelta = byMint.get(PYTH_MINT) ?? 0n;
    if (isPoolOwner(owner)) {
      poolOwners.push(owner);
      if (pythDelta > 0n) poolPythIn += pythDelta;
      if (pythDelta < 0n) poolPythOut += -pythDelta;
      if (context.knownPoolAddresses.has(owner) && absBigInt(pythDelta) > maxPoolPythAbs) {
        maxPoolPythAbs = absBigInt(pythDelta);
        primaryPoolAddress = owner;
      }
    } else if (absBigInt(pythDelta) >= MIN_PYTH_RAW) {
      nonPoolPythTraders.push({ owner, pythDelta });
    }
  }

  const { dex, router, hasKnownDexProgram } = identifyVenueAndRouter(tx, {
    ...context,
    fallbackPoolAddress: primaryPoolAddress,
  });

  // Require at least one tracked pool/vault OR a recognized DEX program so
  // plain wallet-to-wallet transfers are never misclassified as trades.
  if (poolOwners.length === 0 && !hasKnownDexProgram) return null;

  const blockTimeMs = tx.blockTime * 1000;

  // Case 1: Directional BUY or SELL by a non-pool owner.
  if (nonPoolPythTraders.length > 0) {
    nonPoolPythTraders.sort((a, b) =>
      absBigInt(b.pythDelta) > absBigInt(a.pythDelta)
        ? 1
        : absBigInt(b.pythDelta) < absBigInt(a.pythDelta)
          ? -1
          : 0,
    );
    const primary = nonPoolPythTraders[0];
    const kind: TradeKind = primary.pythDelta > 0n ? "BUY" : "SELL";
    const opposingDirection = kind === "BUY" ? "negative" : "positive";

    const traderSpl = ownerSplDeltas.get(primary.owner) ?? new Map<string, bigint>();
    const traderNativeSol = nativeSolDeltas.get(primary.owner) ?? 0n;

    let counter = pickBestCounterAsset(
      traderSpl,
      traderNativeSol,
      opposingDirection,
      mintDecimals,
    );

    // Handle order vaults / PDAs (e.g., Jupiter DCA / Limit) where the PYTH delta
    // settles on the user's wallet or order PDA while the counter-asset settled on feePayer.
    if (!counter && primary.owner !== feePayer) {
      const feePayerSpl = ownerSplDeltas.get(feePayer) ?? new Map<string, bigint>();
      const feePayerNativeSol = nativeSolDeltas.get(feePayer) ?? 0n;
      counter = pickBestCounterAsset(
        feePayerSpl,
        feePayerNativeSol,
        opposingDirection,
        mintDecimals,
      );
    }

    // Reject pure token transfers or LP add/remove where no opposing asset moved.
    if (!counter) return null;

    const pythAmountRaw = absBigInt(primary.pythDelta);
    const pythAmount = rawToDecimal(pythAmountRaw, PYTH_DECIMALS);
    const counterAmount = rawToDecimal(counter.amountRaw, counter.decimals);
    const { usdValue, priceUsd } = computeValuation(
      pythAmount,
      counter.mint,
      counterAmount,
      context.prices,
    );

    return {
      signature,
      slot: tx.slot,
      blockTime: blockTimeMs,
      kind,
      pythAmountRaw: pythAmountRaw.toString(),
      pythAmount,
      counterMint: counter.mint,
      counterSymbol: formatTokenSymbol(counter.mint),
      counterAmountRaw: counter.amountRaw.toString(),
      counterAmount,
      counterDecimals: counter.decimals,
      usdValue,
      priceUsd,
      trader: primary.owner,
      feePayer,
      dex,
      router,
      poolAddress: primaryPoolAddress,
    };
  }

  // Case 2: Non-directional PYTH pool flow (ARB or INTERMEDIATE route hop).
  const cycledRaw = poolPythIn < poolPythOut ? poolPythIn : poolPythOut;
  if (cycledRaw < MIN_PYTH_RAW) return null;

  // Check if a non-pool owner exchanged two distinct non-PYTH assets -> INTERMEDIATE hop.
  let intermediateTrader: string | null = null;
  let intermediateCounter: { mint: string; amountRaw: bigint; decimals: number } | null = null;

  for (const [owner, byMint] of ownerSplDeltas.entries()) {
    if (isPoolOwner(owner)) continue;
    const neg = pickBestCounterAsset(
      byMint,
      nativeSolDeltas.get(owner) ?? 0n,
      "negative",
      mintDecimals,
    );
    const pos = pickBestCounterAsset(
      byMint,
      nativeSolDeltas.get(owner) ?? 0n,
      "positive",
      mintDecimals,
    );
    if (neg && pos && neg.mint !== pos.mint) {
      intermediateTrader = owner;
      intermediateCounter = STABLECOIN_MINTS.has(pos.mint) || pos.mint === WSOL_MINT ? pos : neg;
      break;
    }
  }

  const pythAmount = rawToDecimal(cycledRaw, PYTH_DECIMALS);

  if (intermediateTrader && intermediateCounter) {
    const counterAmount = rawToDecimal(
      intermediateCounter.amountRaw,
      intermediateCounter.decimals,
    );
    const { usdValue, priceUsd } = computeValuation(
      pythAmount,
      intermediateCounter.mint,
      counterAmount,
      context.prices,
    );
    return {
      signature,
      slot: tx.slot,
      blockTime: blockTimeMs,
      kind: "INTERMEDIATE",
      pythAmountRaw: cycledRaw.toString(),
      pythAmount,
      counterMint: intermediateCounter.mint,
      counterSymbol: formatTokenSymbol(intermediateCounter.mint),
      counterAmountRaw: intermediateCounter.amountRaw.toString(),
      counterAmount,
      counterDecimals: intermediateCounter.decimals,
      usdValue,
      priceUsd,
      trader: intermediateTrader,
      feePayer,
      dex,
      router,
      poolAddress: primaryPoolAddress,
    };
  }

  // Otherwise classify as atomic ARB across PYTH pools.
  let poolCounter: { mint: string; amountRaw: bigint; decimals: number } | null = null;
  for (const poolOwner of poolOwners) {
    const byMint = ownerSplDeltas.get(poolOwner);
    if (!byMint) continue;
    for (const [mint, delta] of byMint.entries()) {
      if (mint === PYTH_MINT || delta === 0n) continue;
      const decimals = mintDecimals.get(mint) ?? KNOWN_TOKENS[mint]?.decimals ?? 6;
      const absDelta = absBigInt(delta);
      if (
        !poolCounter ||
        (STABLECOIN_MINTS.has(mint) && !STABLECOIN_MINTS.has(poolCounter.mint)) ||
        absDelta > poolCounter.amountRaw
      ) {
        poolCounter = { mint, amountRaw: absDelta, decimals };
      }
    }
  }

  const counterMint = poolCounter?.mint ?? WSOL_MINT;
  const counterDecimals = poolCounter?.decimals ?? SOL_DECIMALS;
  const counterAmountRaw = poolCounter?.amountRaw ?? 0n;
  const counterAmount = rawToDecimal(counterAmountRaw, counterDecimals);
  const { usdValue, priceUsd } = computeValuation(
    pythAmount,
    counterMint,
    counterAmount,
    context.prices,
  );

  return {
    signature,
    slot: tx.slot,
    blockTime: blockTimeMs,
    kind: "ARB",
    pythAmountRaw: cycledRaw.toString(),
    pythAmount,
    counterMint,
    counterSymbol: formatTokenSymbol(counterMint),
    counterAmountRaw: counterAmountRaw.toString(),
    counterAmount,
    counterDecimals,
    usdValue,
    priceUsd,
    trader: feePayer,
    feePayer,
    dex,
    router,
    poolAddress: primaryPoolAddress,
  };
}
