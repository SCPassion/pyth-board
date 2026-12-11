import {
  DEX_PROGRAMS,
  JITO_TIP_ACCOUNTS,
  KNOWN_TOKENS,
  NON_TRADER_OWNER_PROGRAMS,
  ORDER_ROUTER_PROGRAMS,
  POOL_OWNER_PROGRAMS,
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
const NATIVE_SOL_DUST_LAMPORTS = 100_000n; // 0.0001 SOL (after fee, ATA rent & Jito tips)
const MIN_PRICE_SANITY_RATIO = 0.5;
const MAX_PRICE_SANITY_RATIO = 2.0;
const MIN_INTERMEDIATE_PRICE_SANITY_RATIO = 0.85;
const MAX_INTERMEDIATE_PRICE_SANITY_RATIO = 1.15;

export interface ClassificationContext {
  knownPoolAddresses: Set<string>;
  knownPoolVaults: Set<string>;
  fallbackPoolAddress: string;
  poolDexByAddress?: Map<string, string>;
  accountOwnerPrograms?: Map<string, string>;
  prices: PriceSnapshot;
}

interface TokenAccountDelta {
  account: string;
  owner: string;
  mint: string;
  delta: bigint;
  decimals: number;
}

interface CounterAsset {
  mint: string;
  amountRaw: bigint;
  decimals: number;
}

function getAccountKeys(tx: ParsedSolanaTx): string[] {
  return (tx.transaction?.message?.accountKeys ?? []).map((entry) =>
    typeof entry === "string" ? entry : entry.pubkey,
  );
}

function getSigners(tx: ParsedSolanaTx): Set<string> {
  const signers = new Set<string>();
  const keys = tx.transaction?.message?.accountKeys ?? [];
  for (let i = 0; i < keys.length; i++) {
    const entry = keys[i];
    if (typeof entry === "string") {
      if (i === 0) signers.add(entry);
    } else if (entry.signer || i === 0) {
      signers.add(entry.pubkey);
    }
  }
  return signers;
}

function identifyVenueAndRouter(
  tx: ParsedSolanaTx,
  context: ClassificationContext,
): {
  dex: string;
  router: string;
  hasKnownDexProgram: boolean;
  hasOrderRouterProgram: boolean;
} {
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

  const hasOrderRouterProgram = allProgramIds.some((id) =>
    Boolean(ORDER_ROUTER_PROGRAMS[id]),
  );

  const matchedDexes = [
    ...new Set(
      allProgramIds
        .map((id) => DEX_PROGRAMS[id])
        .filter((name): name is string => Boolean(name)),
    ),
  ];

  const fallbackDex =
    context.poolDexByAddress?.get(context.fallbackPoolAddress)?.trim() || undefined;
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

  return {
    dex,
    router,
    hasKnownDexProgram: matchedDexes.length > 0,
    hasOrderRouterProgram,
  };
}

function computeOwnerDeltas(
  tx: ParsedSolanaTx,
  accountKeys: string[],
): {
  ownerSplDeltas: Map<string, Map<string, bigint>>;
  accountDeltas: TokenAccountDelta[];
  ownerAccounts: Map<string, Set<string>>;
  mintDecimals: Map<string, number>;
  nativeSolDeltas: Map<string, bigint>;
} {
  const ownerSplDeltas = new Map<string, Map<string, bigint>>();
  const accountDeltas: TokenAccountDelta[] = [];
  const ownerAccounts = new Map<string, Set<string>>();
  const mintDecimals = new Map<string, number>([
    [PYTH_MINT, PYTH_DECIMALS],
    [WSOL_MINT, SOL_DECIMALS],
  ]);

  const preEntries = new Map<
    string,
    {
      accountIndex: number;
      account: string;
      owner: string;
      mint: string;
      amount: bigint;
      decimals: number;
    }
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
      account,
      owner,
      mint: entry.mint,
      amount: BigInt(entry.uiTokenAmount?.amount ?? "0"),
      decimals,
    });
  }

  const seen = new Set<string>();
  const postAccountIndices = new Set<number>();
  const createdNonWsolTokenAccounts: number[] = [];
  const createdWsolTokenAccounts: Array<{ accountIndex: number; postAmount: bigint }> = [];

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
    const postAmount = BigInt(entry.uiTokenAmount?.amount ?? "0");
    if (!prev) {
      if (entry.mint === WSOL_MINT) {
        createdWsolTokenAccounts.push({ accountIndex: entry.accountIndex, postAmount });
      } else {
        createdNonWsolTokenAccounts.push(entry.accountIndex);
      }
    }

    const delta = postAmount - (prev?.amount ?? 0n);
    if (delta !== 0n) {
      accountDeltas.push({
        account,
        owner,
        mint: entry.mint,
        delta,
        decimals,
      });
      if (!ownerSplDeltas.has(owner)) ownerSplDeltas.set(owner, new Map());
      const byMint = ownerSplDeltas.get(owner)!;
      byMint.set(entry.mint, (byMint.get(entry.mint) ?? 0n) + delta);
    }
  }

  const closedNonWsolTokenAccounts: number[] = [];
  const closedWsolTokenAccounts: Array<{ accountIndex: number; preAmount: bigint }> = [];
  for (const [key, prev] of preEntries.entries()) {
    if (!seen.has(key)) {
      if (!postAccountIndices.has(prev.accountIndex)) {
        if (prev.mint === WSOL_MINT) {
          closedWsolTokenAccounts.push({
            accountIndex: prev.accountIndex,
            preAmount: prev.amount,
          });
        } else {
          closedNonWsolTokenAccounts.push(prev.accountIndex);
        }
      }
      if (prev.amount !== 0n) {
        accountDeltas.push({
          account: prev.account,
          owner: prev.owner,
          mint: prev.mint,
          delta: -prev.amount,
          decimals: prev.decimals,
        });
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

  let totalJitoTipsPaid = 0n;
  for (let idx = 0; idx < accountKeys.length; idx++) {
    if (tokenAccountIndices.has(idx)) continue;
    if (!JITO_TIP_ACCOUNTS.has(accountKeys[idx])) continue;
    if (preBalances[idx] === undefined || postBalances[idx] === undefined) continue;
    const tipDelta = BigInt(postBalances[idx]) - BigInt(preBalances[idx]);
    if (tipDelta > 0n) totalJitoTipsPaid += tipDelta;
  }

  for (let idx = 0; idx < accountKeys.length; idx++) {
    if (tokenAccountIndices.has(idx)) continue;
    if (JITO_TIP_ACCOUNTS.has(accountKeys[idx])) continue;
    if (preBalances[idx] === undefined || postBalances[idx] === undefined) continue;
    let delta = BigInt(postBalances[idx]) - BigInt(preBalances[idx]);
    if (idx === 0) {
      delta += fee;
      // Offset rent locked/unlocked in newly created or closed non-WSOL token accounts.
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
      // Offset pure rent component of newly created or closed WSOL token accounts
      // (total lamports minus the WSOL token balance itself).
      for (const { accountIndex, postAmount } of createdWsolTokenAccounts) {
        if (preBalances[accountIndex] !== undefined && postBalances[accountIndex] !== undefined) {
          const wsolRent =
            BigInt(postBalances[accountIndex]) - BigInt(preBalances[accountIndex]) - postAmount;
          if (wsolRent > 0n) delta += wsolRent;
        }
      }
      for (const { accountIndex, preAmount } of closedWsolTokenAccounts) {
        if (preBalances[accountIndex] !== undefined && postBalances[accountIndex] !== undefined) {
          const wsolRent =
            BigInt(preBalances[accountIndex]) - BigInt(postBalances[accountIndex]) - preAmount;
          if (wsolRent > 0n) delta -= wsolRent;
        }
      }
      // Offset Jito MEV tips paid by feePayer so tips are never mistaken for swap legs.
      if (totalJitoTipsPaid > 0n && delta !== 0n) {
        delta += totalJitoTipsPaid;
      }
    }
    if (delta !== 0n) {
      nativeSolDeltas.set(accountKeys[idx], (nativeSolDeltas.get(accountKeys[idx]) ?? 0n) + delta);
    }
  }

  return { ownerSplDeltas, accountDeltas, ownerAccounts, mintDecimals, nativeSolDeltas };
}

function absBigInt(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function estimateTokenUsd(
  mint: string,
  amountRaw: bigint,
  decimals: number,
  prices: PriceSnapshot,
): number | null {
  const amount = rawToDecimal(amountRaw, decimals);
  if (STABLECOIN_MINTS.has(mint)) return amount;
  if (mint === WSOL_MINT && prices.solPrice > 0) return amount * prices.solPrice;
  if (mint === PYTH_MINT && prices.pythPrice > 0) return amount * prices.pythPrice;
  return null;
}

function pickBestCounterAsset(
  deltas: Map<string, bigint>,
  nativeSolDelta: bigint,
  direction: "negative" | "positive",
  mintDecimals: Map<string, number>,
  prices: PriceSnapshot,
  expectedUsd = 0,
): CounterAsset | null {
  interface Candidate {
    mint: string;
    amountRaw: bigint;
    decimals: number;
    priority: number;
    estUsd: number | null;
    tier: number;
  }

  const minMeaningfulUsd = expectedUsd > 0 ? expectedUsd * 0.25 : 0.05;
  const toTier = (estUsd: number | null): number => {
    if (estUsd === null) return 1;
    return estUsd >= minMeaningfulUsd ? 2 : 0;
  };

  const candidates: Candidate[] = [];

  for (const [mint, delta] of deltas.entries()) {
    if (mint === PYTH_MINT || mint === WSOL_MINT) continue;
    if (direction === "negative" && delta >= 0n) continue;
    if (direction === "positive" && delta <= 0n) continue;

    const amountRaw = absBigInt(delta);
    const decimals = mintDecimals.get(mint) ?? KNOWN_TOKENS[mint]?.decimals ?? 6;
    const priority = STABLECOIN_MINTS.has(mint) ? 3 : KNOWN_TOKENS[mint] ? 1 : 0;
    const estUsd = estimateTokenUsd(mint, amountRaw, decimals, prices);
    candidates.push({
      mint,
      amountRaw,
      decimals,
      priority,
      estUsd,
      tier: toTier(estUsd),
    });
  }

  // Combine WSOL SPL delta and native SOL delta regardless of sign so persistent
  // WSOL wrap/unwrap flows with opposite signs net accurately to the true SOL leg.
  const wsolDelta = deltas.get(WSOL_MINT) ?? 0n;
  const netSolDelta = wsolDelta + nativeSolDelta;
  const solMatchesDirection =
    (direction === "negative" && netSolDelta < 0n) ||
    (direction === "positive" && netSolDelta > 0n);

  if (solMatchesDirection) {
    const absNetSol = absBigInt(netSolDelta);
    if (nativeSolDelta === 0n || absNetSol > NATIVE_SOL_DUST_LAMPORTS) {
      const estUsd = estimateTokenUsd(WSOL_MINT, absNetSol, SOL_DECIMALS, prices);
      candidates.push({
        mint: WSOL_MINT,
        amountRaw: absNetSol,
        decimals: SOL_DECIMALS,
        priority: 2,
        estUsd,
        tier: toTier(estUsd),
      });
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (a.estUsd !== null && b.estUsd !== null) {
      const maxUsd = Math.max(a.estUsd, b.estUsd);
      if (Math.abs(b.estUsd - a.estUsd) > maxUsd * 0.01) {
        return b.estUsd - a.estUsd;
      }
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.estUsd - a.estUsd;
    }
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
  minSanityRatio = MIN_PRICE_SANITY_RATIO,
  maxSanityRatio = MAX_PRICE_SANITY_RATIO,
): { usdValue: number | null; priceUsd: number | null } {
  const spotFallback = (): { usdValue: number | null; priceUsd: number | null } => {
    if (prices.pythPrice > 0) {
      return { usdValue: pythAmount * prices.pythPrice, priceUsd: prices.pythPrice };
    }
    return { usdValue: null, priceUsd: null };
  };

  if (counterAmount <= 0 || pythAmount <= 0) {
    return spotFallback();
  }

  let usdValue: number | null = null;
  if (STABLECOIN_MINTS.has(counterMint)) {
    usdValue = counterAmount;
  } else if (counterMint === WSOL_MINT && prices.solPrice > 0) {
    usdValue = counterAmount * prices.solPrice;
  }

  if (usdValue !== null) {
    const impliedPrice = usdValue / pythAmount;
    if (prices.pythPrice > 0) {
      const minAllowed = prices.pythPrice * minSanityRatio;
      const maxAllowed = prices.pythPrice * maxSanityRatio;
      if (impliedPrice < minAllowed || impliedPrice > maxAllowed) {
        return spotFallback();
      }
    }
    return { usdValue, priceUsd: impliedPrice };
  }

  return spotFallback();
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
  const signers = getSigners(tx);

  const { ownerSplDeltas, accountDeltas, ownerAccounts, mintDecimals, nativeSolDeltas } =
    computeOwnerDeltas(tx, accountKeys);

  const isPoolOwner = (owner: string): boolean => {
    if (context.knownPoolAddresses.has(owner)) return true;
    if (SHARED_POOL_AUTHORITIES.has(owner)) return true;
    const ownerProgram = context.accountOwnerPrograms?.get(owner);
    if (
      ownerProgram &&
      (POOL_OWNER_PROGRAMS[ownerProgram] || NON_TRADER_OWNER_PROGRAMS.has(ownerProgram))
    ) {
      return true;
    }
    const accounts = ownerAccounts.get(owner);
    if (accounts) {
      for (const acct of accounts) {
        if (context.knownPoolVaults.has(acct)) return true;
      }
    }
    return false;
  };

  const isOrderPda = (owner: string): boolean => {
    const ownerProgram = context.accountOwnerPrograms?.get(owner);
    return Boolean(ownerProgram && ORDER_ROUTER_PROGRAMS[ownerProgram]);
  };

  let poolPythIn = 0n;
  let poolPythOut = 0n;
  let primaryPoolAddress = context.fallbackPoolAddress;
  let maxPoolPythAbs = 0n;
  const poolOwnersSet = new Set<string>();
  const pythMovingPoolOwners = new Set<string>();

  // Track pool PYTH inflows/outflows per token account (not netted across shared
  // pool authority PDAs) so same-DEX multi-pool ARBs do not cancel out to 0n.
  for (const entry of accountDeltas) {
    if (isPoolOwner(entry.owner) || context.knownPoolVaults.has(entry.account)) {
      poolOwnersSet.add(entry.owner);
      if (entry.mint === PYTH_MINT) {
        pythMovingPoolOwners.add(entry.owner);
        if (entry.delta > 0n) poolPythIn += entry.delta;
        if (entry.delta < 0n) poolPythOut += -entry.delta;
        if (
          context.knownPoolAddresses.has(entry.owner) &&
          absBigInt(entry.delta) > maxPoolPythAbs
        ) {
          maxPoolPythAbs = absBigInt(entry.delta);
          primaryPoolAddress = entry.owner;
        }
      }
    }
  }

  const nonPoolPythTraders: Array<{ owner: string; pythDelta: bigint }> = [];
  for (const [owner, byMint] of ownerSplDeltas.entries()) {
    if (isPoolOwner(owner)) {
      poolOwnersSet.add(owner);
      continue;
    }
    const pythDelta = byMint.get(PYTH_MINT) ?? 0n;
    if (absBigInt(pythDelta) >= MIN_PYTH_RAW) {
      nonPoolPythTraders.push({ owner, pythDelta });
    }
  }

  const { dex, router, hasKnownDexProgram, hasOrderRouterProgram } =
    identifyVenueAndRouter(tx, {
      ...context,
      fallbackPoolAddress: primaryPoolAddress,
    });

  // Require at least one tracked pool/vault OR a recognized DEX program so
  // plain wallet-to-wallet transfers are never misclassified as trades.
  if (poolOwnersSet.size === 0 && !hasKnownDexProgram) return null;

  const blockTimeMs = tx.blockTime * 1000;
  const cycledRaw = poolPythIn < poolPythOut ? poolPythIn : poolPythOut;

  // Case 1: Directional BUY or SELL by a non-pool owner.
  if (nonPoolPythTraders.length > 0) {
    nonPoolPythTraders.sort((a, b) => {
      const absA = absBigInt(a.pythDelta);
      const absB = absBigInt(b.pythDelta);
      if (absB > absA) return 1;
      if (absB < absA) return -1;
      const aIsFeePayer = a.owner === feePayer ? 1 : 0;
      const bIsFeePayer = b.owner === feePayer ? 1 : 0;
      if (bIsFeePayer !== aIsFeePayer) return bIsFeePayer - aIsFeePayer;
      const aIsSigner = signers.has(a.owner) ? 1 : 0;
      const bIsSigner = signers.has(b.owner) ? 1 : 0;
      return bIsSigner - aIsSigner;
    });

    const primary = nonPoolPythTraders[0];
    const pythAmountRaw = absBigInt(primary.pythDelta);
    const hasCycledPoolFlow = cycledRaw >= MIN_PYTH_RAW;
    const isResidualArbProfit = hasCycledPoolFlow && pythAmountRaw * 20n < cycledRaw;

    if (!isResidualArbProfit) {
      const kind: TradeKind = primary.pythDelta > 0n ? "BUY" : "SELL";
      const opposingDirection = kind === "BUY" ? "negative" : "positive";

      const pythAmount = rawToDecimal(pythAmountRaw, PYTH_DECIMALS);
      const expectedPythUsd =
        context.prices.pythPrice > 0 ? pythAmount * context.prices.pythPrice : 0;

      let trader = primary.owner;
      const traderSpl = ownerSplDeltas.get(primary.owner) ?? new Map<string, bigint>();
      const traderNativeSol = nativeSolDeltas.get(primary.owner) ?? 0n;

      let counter = pickBestCounterAsset(
        traderSpl,
        traderNativeSol,
        opposingDirection,
        mintDecimals,
        context.prices,
        expectedPythUsd,
      );

      if (!counter && hasOrderRouterProgram) {
        // Jupiter DCA / Recurring / Limit / Trigger fills: feePayer is typically the
        // Keeper, the input asset leaves the Order PDA, and output settles on the user wallet.
        const candidateOwners = new Set<string>([
          ...ownerSplDeltas.keys(),
          ...nativeSolDeltas.keys(),
        ]);
        const pairedMatches: Array<{
          owner: string;
          counter: CounterAsset;
          rolePriority: number;
          estUsd: number | null;
        }> = [];

        for (const otherOwner of candidateOwners) {
          if (
            otherOwner === primary.owner ||
            isPoolOwner(otherOwner) ||
            JITO_TIP_ACCOUNTS.has(otherOwner)
          ) {
            continue;
          }
          const otherCounter = pickBestCounterAsset(
            ownerSplDeltas.get(otherOwner) ?? new Map<string, bigint>(),
            nativeSolDeltas.get(otherOwner) ?? 0n,
            opposingDirection,
            mintDecimals,
            context.prices,
            expectedPythUsd,
          );
          if (!otherCounter) continue;

          const otherIsOrderPda = isOrderPda(otherOwner);
          const rolePriority =
            kind === "BUY"
              ? otherIsOrderPda
                ? 3
                : otherOwner !== feePayer
                  ? 2
                  : 1
              : !otherIsOrderPda && otherOwner !== feePayer
                ? 3
                : !otherIsOrderPda
                  ? 2
                  : 1;

          pairedMatches.push({
            owner: otherOwner,
            counter: otherCounter,
            rolePriority,
            estUsd: estimateTokenUsd(
              otherCounter.mint,
              otherCounter.amountRaw,
              otherCounter.decimals,
              context.prices,
            ),
          });
        }

        if (pairedMatches.length > 0) {
          pairedMatches.sort((a, b) => {
            if (b.rolePriority !== a.rolePriority) return b.rolePriority - a.rolePriority;
            if (a.estUsd !== null && b.estUsd !== null) return b.estUsd - a.estUsd;
            if (a.estUsd !== null) return -1;
            if (b.estUsd !== null) return 1;
            return (
              rawToDecimal(b.counter.amountRaw, b.counter.decimals) -
              rawToDecimal(a.counter.amountRaw, a.counter.decimals)
            );
          });
          const bestMatch = pairedMatches[0];
          counter = bestMatch.counter;
          if (
            isOrderPda(primary.owner) ||
            (kind === "SELL" && !isOrderPda(bestMatch.owner) && bestMatch.owner !== feePayer)
          ) {
            trader = bestMatch.owner;
          }
        }
      } else if (!counter && primary.owner !== feePayer) {
        // Fallback for non-order-router relayers/PDAs where the counter-asset settled on feePayer.
        const feePayerSpl = ownerSplDeltas.get(feePayer) ?? new Map<string, bigint>();
        const feePayerNativeSol = nativeSolDeltas.get(feePayer) ?? 0n;
        counter = pickBestCounterAsset(
          feePayerSpl,
          feePayerNativeSol,
          opposingDirection,
          mintDecimals,
          context.prices,
          expectedPythUsd,
        );
      }

      if (counter) {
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
          trader,
          feePayer,
          dex,
          router,
          poolAddress: primaryPoolAddress,
        };
      }

      // Reject pure token transfers or LP add/remove when no cycled pool flow exists;
      // otherwise fall through to Case 2 (ARB / INTERMEDIATE).
      if (!hasCycledPoolFlow) return null;
    }
  }

  // Case 2: Non-directional PYTH pool flow (ARB or INTERMEDIATE route hop).
  if (cycledRaw < MIN_PYTH_RAW) return null;

  const pythAmount = rawToDecimal(cycledRaw, PYTH_DECIMALS);
  const expectedPythUsd =
    context.prices.pythPrice > 0 ? pythAmount * context.prices.pythPrice : 0;

  // Check if a non-pool owner exchanged two meaningful non-PYTH assets -> INTERMEDIATE hop.
  // Reject arb-bot profit + small tip patterns where either priced leg is tiny relative
  // to the PYTH leg or the two priced legs diverge sharply in USD value.
  let intermediateTrader: string | null = null;
  let intermediateCounter: CounterAsset | null = null;

  for (const [owner, byMint] of ownerSplDeltas.entries()) {
    if (isPoolOwner(owner) || JITO_TIP_ACCOUNTS.has(owner)) continue;
    const ownerNativeSol = nativeSolDeltas.get(owner) ?? 0n;
    const neg = pickBestCounterAsset(
      byMint,
      ownerNativeSol,
      "negative",
      mintDecimals,
      context.prices,
      expectedPythUsd,
    );
    const pos = pickBestCounterAsset(
      byMint,
      ownerNativeSol,
      "positive",
      mintDecimals,
      context.prices,
      expectedPythUsd,
    );
    if (!neg || !pos || neg.mint === pos.mint) continue;

    const negUsd = estimateTokenUsd(neg.mint, neg.amountRaw, neg.decimals, context.prices);
    const posUsd = estimateTokenUsd(pos.mint, pos.amountRaw, pos.decimals, context.prices);

    if (expectedPythUsd > 0) {
      if (negUsd !== null && negUsd < expectedPythUsd * MIN_PRICE_SANITY_RATIO) continue;
      if (posUsd !== null && posUsd < expectedPythUsd * MIN_PRICE_SANITY_RATIO) continue;
    }

    if (negUsd !== null && posUsd !== null) {
      if (negUsd <= 0 || posUsd <= 0) continue;
      const ratio = posUsd / negUsd;
      if (ratio < MIN_PRICE_SANITY_RATIO || ratio > MAX_PRICE_SANITY_RATIO) continue;
    }

    intermediateTrader = owner;
    if (posUsd !== null && negUsd !== null && expectedPythUsd > 0) {
      const posDiff = Math.abs(posUsd - expectedPythUsd);
      const negDiff = Math.abs(negUsd - expectedPythUsd);
      intermediateCounter = posDiff <= negDiff ? pos : neg;
    } else if (posUsd !== null) {
      intermediateCounter = pos;
    } else if (negUsd !== null) {
      intermediateCounter = neg;
    } else {
      intermediateCounter = STABLECOIN_MINTS.has(pos.mint) || pos.mint === WSOL_MINT ? pos : neg;
    }
    break;
  }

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
      MIN_INTERMEDIATE_PRICE_SANITY_RATIO,
      MAX_INTERMEDIATE_PRICE_SANITY_RATIO,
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
  // Inspect ONLY pools that actually moved PYTH, aggregating per-token-account
  // inflows and outflows separately so shared-authority pools don't cancel out.
  const pythPoolMintIn = new Map<string, { amountRaw: bigint; decimals: number }>();
  const pythPoolMintOut = new Map<string, { amountRaw: bigint; decimals: number }>();

  for (const entry of accountDeltas) {
    if (entry.mint === PYTH_MINT || entry.delta === 0n) continue;
    if (!pythMovingPoolOwners.has(entry.owner)) continue;
    const bucket = entry.delta > 0n ? pythPoolMintIn : pythPoolMintOut;
    const prev = bucket.get(entry.mint);
    bucket.set(entry.mint, {
      amountRaw: (prev?.amountRaw ?? 0n) + absBigInt(entry.delta),
      decimals: entry.decimals,
    });
  }

  const allCounterMints = new Set<string>([
    ...pythPoolMintIn.keys(),
    ...pythPoolMintOut.keys(),
  ]);

  interface PoolCounterCandidate extends CounterAsset {
    estUsd: number | null;
    inSanityBand: boolean;
    priority: number;
  }

  const poolCounterCandidates: PoolCounterCandidate[] = [];
  for (const mint of allCounterMints) {
    const inEntry = pythPoolMintIn.get(mint);
    const outEntry = pythPoolMintOut.get(mint);
    const inAmt = inEntry?.amountRaw ?? 0n;
    const outAmt = outEntry?.amountRaw ?? 0n;
    const amountRaw = inAmt >= outAmt ? inAmt : outAmt;
    if (amountRaw === 0n) continue;

    const decimals =
      inEntry?.decimals ??
      outEntry?.decimals ??
      mintDecimals.get(mint) ??
      KNOWN_TOKENS[mint]?.decimals ??
      6;
    const estUsd = estimateTokenUsd(mint, amountRaw, decimals, context.prices);
    const inSanityBand =
      estUsd !== null &&
      expectedPythUsd > 0 &&
      estUsd >= expectedPythUsd * MIN_PRICE_SANITY_RATIO &&
      estUsd <= expectedPythUsd * MAX_PRICE_SANITY_RATIO;
    const priority = STABLECOIN_MINTS.has(mint)
      ? 3
      : mint === WSOL_MINT
        ? 2
        : KNOWN_TOKENS[mint]
          ? 1
          : 0;
    poolCounterCandidates.push({
      mint,
      amountRaw,
      decimals,
      estUsd,
      inSanityBand,
      priority,
    });
  }

  poolCounterCandidates.sort((a, b) => {
    if (a.inSanityBand !== b.inSanityBand) return a.inSanityBand ? -1 : 1;
    if (a.inSanityBand && b.inSanityBand) {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return Math.abs(a.estUsd! - expectedPythUsd) - Math.abs(b.estUsd! - expectedPythUsd);
    }
    const aHasUsd = a.estUsd !== null;
    const bHasUsd = b.estUsd !== null;
    if (aHasUsd !== bHasUsd) return aHasUsd ? -1 : 1;
    if (aHasUsd && bHasUsd) {
      if (expectedPythUsd > 0) {
        return Math.abs(a.estUsd! - expectedPythUsd) - Math.abs(b.estUsd! - expectedPythUsd);
      }
      return b.estUsd! - a.estUsd!;
    }
    if (b.priority !== a.priority) return b.priority - a.priority;
    return rawToDecimal(b.amountRaw, b.decimals) - rawToDecimal(a.amountRaw, a.decimals);
  });

  const poolCounter = poolCounterCandidates[0] ?? null;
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
