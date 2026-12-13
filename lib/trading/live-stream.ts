import { getKnownWallet } from "./known-wallets";
import type { TradeKind } from "./types";

export const MAX_BATCH_EMIT = 12;
export const MAX_RECENT_ARRIVALS = 24;
export const MAX_FLASHING_IDS = 10;
export const MAX_INGEST_LAG_MS = 15_000;
export const WHALE_THRESHOLD_USD = 1_000;

const DEFAULT_FLASH_TTL_MS = 1_200;
const MAX_STAGGER_MS = 3_200;
const STAGGER_STEP_MS = 320;
const MAX_SEEN_IDS = 200;

export interface LiveTradeRow {
  _id: string;
  signature: string;
  slot: number;
  blockTime: number;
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
  _creationTime?: number;
  isSimulated?: boolean;
}

export interface LiveArrivalEvent {
  id: string;
  trade: LiveTradeRow;
  arrivedAt: number;
  ingestLagMs: number | null;
  isWhale: boolean;
  knownWalletLabel: string | null;
  isSimulated: boolean;
  staggerDelayMs: number;
}

export interface NotableFlowSummary {
  id: string;
  kind: TradeKind;
  usdValue: number | null;
  pythAmount: number;
  trader: string;
  knownWalletLabel: string | null;
  dex: string;
  router: string;
  arrivedAt: number;
  isSimulated: boolean;
}

export interface LiveStreamState {
  filterKey: string;
  initialized: boolean;
  wasHidden: boolean;
  highWaterBlockTime: number;
  seenIds: string[];
  recentArrivals: LiveArrivalEvent[];
  sessionDeltaPyth: number;
  sessionCount: number;
  latestSlot: number | null;
  latestIngestLagMs: number | null;
  lastNotableFlow: NotableFlowSummary | null;
  flashingUntil: Record<string, number>;
}

export interface DiffTradeRowsOptions {
  filterKey: string;
  isTabVisible: boolean;
  nowMs: number;
  flashTtlMs?: number;
}

export function createInitialLiveStreamState(filterKey = ""): LiveStreamState {
  return {
    filterKey,
    initialized: false,
    wasHidden: false,
    highWaterBlockTime: 0,
    seenIds: [],
    recentArrivals: [],
    sessionDeltaPyth: 0,
    sessionCount: 0,
    latestSlot: null,
    latestIngestLagMs: null,
    lastNotableFlow: null,
    flashingUntil: {},
  };
}

/**
 * Computes server-side ingest lag (`_creationTime - blockTime`) when both
 * timestamps are server-UTC and within `MAX_INGEST_LAG_MS`, avoiding client clock skew.
 */
export function computeIngestLagMs(
  trade: Pick<LiveTradeRow, "blockTime" | "_creationTime">,
): number | null {
  if (
    trade._creationTime === undefined ||
    !Number.isFinite(trade._creationTime) ||
    !Number.isFinite(trade.blockTime)
  ) {
    return null;
  }
  const lagMs = Math.max(0, trade._creationTime - trade.blockTime);
  return lagMs <= MAX_INGEST_LAG_MS ? lagMs : null;
}

export function pruneFlashingUntil(
  flashingUntil: Record<string, number>,
  nowMs: number,
): Record<string, number> {
  const entries = Object.entries(flashingUntil);
  if (entries.length === 0) return flashingUntil;

  const next: Record<string, number> = {};
  let changed = false;
  for (const [id, until] of entries) {
    if (until > nowMs) {
      next[id] = until;
    } else {
      changed = true;
    }
  }
  return changed ? next : flashingUntil;
}

function mergeSeenIds(rows: LiveTradeRow[], prevSeenIds: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];

  for (const row of rows) {
    if (!seen.has(row._id)) {
      seen.add(row._id);
      merged.push(row._id);
      if (merged.length >= MAX_SEEN_IDS) return merged;
    }
  }
  for (const id of prevSeenIds) {
    if (!seen.has(id)) {
      seen.add(id);
      merged.push(id);
      if (merged.length >= MAX_SEEN_IDS) return merged;
    }
  }
  return merged;
}

function maxBlockTime(rows: LiveTradeRow[], floor = 0): number {
  let max = floor;
  for (const row of rows) {
    if (row.blockTime > max) max = row.blockTime;
  }
  return max;
}

function buildArrivalEvents(
  trades: LiveTradeRow[],
  nowMs: number,
  forceSimulated = false,
): LiveArrivalEvent[] {
  const capped = trades.slice(0, MAX_BATCH_EMIT);
  return capped.map((trade, idx) => {
    const isWhale =
      trade.usdValue !== null && trade.usdValue >= WHALE_THRESHOLD_USD;
    const knownWalletLabel = getKnownWallet(trade.trader)?.label ?? null;
    const staggerDelayMs =
      capped.length <= 1
        ? 0
        : Math.min(MAX_STAGGER_MS, idx * STAGGER_STEP_MS);

    return {
      id: trade._id,
      trade,
      arrivedAt: nowMs,
      ingestLagMs: computeIngestLagMs(trade),
      isWhale,
      knownWalletLabel,
      isSimulated: forceSimulated || Boolean(trade.isSimulated),
      staggerDelayMs,
    };
  });
}

function applyEventsToState(
  base: LiveStreamState,
  newEvents: LiveArrivalEvent[],
  nowMs: number,
  flashTtlMs: number,
): LiveStreamState {
  const activeFlashing = pruneFlashingUntil(base.flashingUntil, nowMs);
  if (newEvents.length === 0) {
    return activeFlashing === base.flashingUntil
      ? base
      : { ...base, flashingUntil: activeFlashing };
  }

  let deltaPyth = base.sessionDeltaPyth;
  let latestSlot = base.latestSlot;
  let latestIngestLagMs = base.latestIngestLagMs;
  let lastNotableFlow = base.lastNotableFlow;

  for (const ev of newEvents) {
    if (ev.trade.kind === "BUY") {
      deltaPyth += ev.trade.pythAmount;
    } else if (ev.trade.kind === "SELL") {
      deltaPyth -= ev.trade.pythAmount;
    }
    if (latestSlot === null || ev.trade.slot > latestSlot) {
      latestSlot = ev.trade.slot;
    }
  }

  for (const ev of newEvents) {
    if (ev.ingestLagMs !== null) {
      latestIngestLagMs = ev.ingestLagMs;
      break;
    }
  }

  for (const ev of newEvents) {
    if (ev.isWhale || ev.knownWalletLabel !== null) {
      lastNotableFlow = {
        id: ev.id,
        kind: ev.trade.kind,
        usdValue: ev.trade.usdValue,
        pythAmount: ev.trade.pythAmount,
        trader: ev.trade.trader,
        knownWalletLabel: ev.knownWalletLabel,
        dex: ev.trade.dex,
        router: ev.trade.router,
        arrivedAt: ev.arrivedAt,
        isSimulated: ev.isSimulated,
      };
      break;
    }
  }

  const nextFlashing: Record<string, number> = {};
  const expiry = nowMs + flashTtlMs;
  for (const ev of newEvents) {
    if (Object.keys(nextFlashing).length >= MAX_FLASHING_IDS) break;
    nextFlashing[ev.id] = expiry;
  }
  for (const [id, until] of Object.entries(activeFlashing)) {
    if (Object.keys(nextFlashing).length >= MAX_FLASHING_IDS) break;
    if (!(id in nextFlashing)) {
      nextFlashing[id] = until;
    }
  }

  return {
    ...base,
    recentArrivals: [...newEvents, ...base.recentArrivals].slice(
      0,
      MAX_RECENT_ARRIVALS,
    ),
    sessionDeltaPyth: deltaPyth,
    sessionCount: base.sessionCount + newEvents.length,
    latestSlot,
    latestIngestLagMs,
    lastNotableFlow,
    flashingUntil: nextFlashing,
  };
}

/**
 * Derives live trade arrival events client-side by diffing incoming `recentTrades`
 * rows while preventing false arrival storms on initial hydration, filter changes,
 * `loadMore` tail pagination, and `isTabVisible` query teardown/resume.
 */
export function diffTradeRows(
  prev: LiveStreamState,
  rows: LiveTradeRow[],
  opts: DiffTradeRowsOptions,
): { state: LiveStreamState; newEvents: LiveArrivalEvent[] } {
  const flashTtlMs = opts.flashTtlMs ?? DEFAULT_FLASH_TTL_MS;
  const prunedFlashing = pruneFlashingUntil(prev.flashingUntil, opts.nowMs);

  let working: LiveStreamState =
    prunedFlashing === prev.flashingUntil
      ? prev
      : { ...prev, flashingUntil: prunedFlashing };

  if (opts.filterKey !== working.filterKey) {
    working = {
      ...working,
      filterKey: opts.filterKey,
      initialized: false,
      highWaterBlockTime: 0,
      seenIds: [],
    };
  }

  if (!opts.isTabVisible) {
    if (working.wasHidden) {
      return { state: working, newEvents: [] };
    }
    return {
      state: { ...working, wasHidden: true },
      newEvents: [],
    };
  }

  // Wait for first non-empty hydrated snapshot when initializing, resetting
  // filters, or resuming from a hidden tab where queries were skipped.
  if (rows.length === 0) {
    return { state: working, newEvents: [] };
  }

  if (!working.initialized || working.wasHidden) {
    const head = rows[0];
    const headLag = computeIngestLagMs(head);
    return {
      state: {
        ...working,
        initialized: true,
        wasHidden: false,
        highWaterBlockTime: maxBlockTime(rows, working.highWaterBlockTime),
        seenIds: mergeSeenIds(rows, working.seenIds),
        latestSlot:
          working.latestSlot === null
            ? head.slot
            : Math.max(working.latestSlot, head.slot),
        latestIngestLagMs: headLag ?? working.latestIngestLagMs,
      },
      newEvents: [],
    };
  }

  const seenSet = new Set(working.seenIds);
  const firstSeenIndex = rows.findIndex((row) => seenSet.has(row._id));
  const headSlice =
    firstSeenIndex === -1 ? rows : rows.slice(0, firstSeenIndex);

  const arrivedTrades = headSlice.filter(
    (row) => !seenSet.has(row._id) && row.blockTime >= working.highWaterBlockTime,
  );

  const nextHighWater = maxBlockTime(rows, working.highWaterBlockTime);
  const nextSeenIds = mergeSeenIds(rows, working.seenIds);

  if (arrivedTrades.length === 0) {
    if (
      nextHighWater === working.highWaterBlockTime &&
      nextSeenIds.length === working.seenIds.length &&
      nextSeenIds[0] === working.seenIds[0]
    ) {
      return { state: working, newEvents: [] };
    }
    return {
      state: {
        ...working,
        highWaterBlockTime: nextHighWater,
        seenIds: nextSeenIds,
      },
      newEvents: [],
    };
  }

  const newEvents = buildArrivalEvents(arrivedTrades, opts.nowMs);
  const nextState = applyEventsToState(
    {
      ...working,
      highWaterBlockTime: nextHighWater,
      seenIds: nextSeenIds,
    },
    newEvents,
    opts.nowMs,
    flashTtlMs,
  );

  return { state: nextState, newEvents };
}

/**
 * Feeds simulated trades through the same event, stagger, session-delta,
 * notable-flow, and flashing pipeline without mutating real `seenIds` or
 * `highWaterBlockTime`.
 */
export function injectSimulatedTrades(
  prev: LiveStreamState,
  trades: LiveTradeRow[],
  nowMs: number,
  flashTtlMs = DEFAULT_FLASH_TTL_MS,
): { state: LiveStreamState; newEvents: LiveArrivalEvent[] } {
  if (trades.length === 0) {
    const prunedFlashing = pruneFlashingUntil(prev.flashingUntil, nowMs);
    return {
      state:
        prunedFlashing === prev.flashingUntil
          ? prev
          : { ...prev, flashingUntil: prunedFlashing },
      newEvents: [],
    };
  }

  const newEvents = buildArrivalEvents(trades, nowMs, true);
  const nextState = applyEventsToState(prev, newEvents, nowMs, flashTtlMs);
  return { state: nextState, newEvents };
}
