"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Sparkles, X } from "lucide-react";
import { MaybeTokenIcon, TokenIcon } from "@/components/token-icon";
import { getKnownWallet } from "@/lib/trading/known-wallets";
import { resolveTradeCounterSymbol } from "@/lib/trading/token-display";
import {
  WHALE_THRESHOLD_USD,
  type LiveArrivalEvent,
  type LiveTradeRow,
  type NotableFlowSummary,
} from "@/lib/trading/live-stream";
import type { SimPreset } from "@/lib/trading/burst-simulator";

export interface LiveRoutingConduitProps {
  trades: LiveTradeRow[];
  venues: Array<{
    name: string;
    pythVolume: number;
    usdVolume: number;
    tradeCount: number;
  }>;
  routers: Array<{
    name: string;
    pythVolume: number;
    usdVolume: number;
    tradeCount: number;
  }>;
  latestPriceUsd: number | null;
  recentArrivals: LiveArrivalEvent[];
  latestEvents: LiveArrivalEvent[];
  sessionDeltaPyth: number;
  sessionCount: number;
  lastNotableFlow: NotableFlowSummary | null;
  activeDexFilter: string;
  onSelectDex: (dexName: string) => void;
  isTabVisible: boolean;
  showSimControls?: boolean;
  hasSimulatedTrades?: boolean;
  simMode: SimPreset | null;
  onTriggerSim?: (preset: SimPreset) => void;
  onStopSim?: () => void;
}

interface ConduitNode {
  id: string;
  label: string;
  pythVolume: number;
  usdVolume: number;
  tradeCount: number;
  isOther?: boolean;
  isPlaceholder?: boolean;
}

interface ConduitEdge {
  id: string;
  fromKey: string;
  toKey: string;
  weight: number;
  isHighlighted: boolean;
  isDimmed: boolean;
}

interface NodeAnchor {
  x: number;
  y: number;
  leftX: number;
  rightX: number;
}

interface SvgTrack {
  id: string;
  d: string;
  strokeWidth: number;
  opacity: number;
  highlighted: boolean;
}

interface Point2D {
  x: number;
  y: number;
}

interface CubicSegment {
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
}

interface ActiveParticle {
  segments: CubicSegment[];
  cumFractions: number[];
  progress: number;
  speed: number;
  delayMs: number;
  radius: number;
  color: string;
  haloColor: string;
  trailLength: number;
  trail: Point2D[];
  isArb: boolean;
}

type HighlightSelection =
  | { column: "counter"; label: string }
  | { column: "router"; label: string }
  | null;

type PulseTone = "teal" | "rose" | "brass" | "slate";

interface LitPulseState {
  nodes: Record<string, { tone: PulseTone; until: number }>;
  edges: Record<string, { tone: PulseTone; until: number }>;
}

const MAX_COUNTER_NODES = 4;
const MAX_ROUTER_NODES = 4;
const MAX_DEX_NODES = 5;
const MAX_PIP_SLOTS = 24;
const MAX_SEEN_EVENT_IDS = 240;
const ROUTE_PULSE_TTL_MS = 1_150;

const compactFmt = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 2,
});

const countFmt = new Intl.NumberFormat("en-US");

const priceFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 4,
  maximumFractionDigits: 6,
});

function formatSignedCompactPyth(value: number): string {
  if (value === 0) return "0 PYTH";
  const sign = value > 0 ? "+" : "-";
  return `${sign}${compactFmt.format(Math.abs(value))} PYTH`;
}

function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value < 1_000) return `$${Math.round(value)}`;
  return `$${compactFmt.format(value)}`;
}

function toneStrokeHex(tone: PulseTone): string {
  switch (tone) {
    case "teal":
      return "#4FD1C5";
    case "rose":
      return "#FB7185";
    case "brass":
      return "#E6B85C";
    case "slate":
      return "#94A3B8";
  }
}

function toneNodeRingClass(tone: PulseTone): string {
  switch (tone) {
    case "teal":
      return "border-[#4FD1C5]/80 bg-[#4FD1C5]/12 text-[#F3F1EC] shadow-[0_0_16px_rgba(79,209,197,0.28)]";
    case "rose":
      return "border-[#FB7185]/80 bg-[#FB7185]/12 text-[#F3F1EC] shadow-[0_0_16px_rgba(251,113,133,0.28)]";
    case "brass":
      return "border-[#E6B85C]/85 bg-[#E6B85C]/14 text-[#F5D58E] shadow-[0_0_18px_rgba(230,184,92,0.32)]";
    case "slate":
      return "border-[#94A3B8]/75 bg-[#94A3B8]/14 text-[#F3F1EC] shadow-[0_0_16px_rgba(148,163,184,0.24)]";
  }
}

function makeHorizontalBezier(
  from: NodeAnchor,
  to: NodeAnchor,
  reverse = false,
): CubicSegment {
  const startX = reverse ? from.leftX : from.rightX;
  const endX = reverse ? to.rightX : to.leftX;
  const dx = Math.abs(endX - startX);
  const cpOffset = Math.max(24, dx * 0.45);
  const dir = endX >= startX ? 1 : -1;
  return {
    p0: { x: startX, y: from.y },
    p1: { x: startX + dir * cpOffset, y: from.y },
    p2: { x: endX - dir * cpOffset, y: to.y },
    p3: { x: endX, y: to.y },
  };
}

function makeBridgeSegment(anchor: NodeAnchor, reverse = false): CubicSegment {
  const startX = reverse ? anchor.rightX : anchor.leftX;
  const endX = reverse ? anchor.leftX : anchor.rightX;
  const third = (endX - startX) / 3;
  return {
    p0: { x: startX, y: anchor.y },
    p1: { x: startX + third, y: anchor.y },
    p2: { x: startX + third * 2, y: anchor.y },
    p3: { x: endX, y: anchor.y },
  };
}

function makeArbLoopSegments(
  routerAnchor: NodeAnchor,
  dexAnchor: NodeAnchor,
): CubicSegment[] {
  const startX = routerAnchor.rightX;
  const endX = dexAnchor.leftX;
  const midX = (startX + endX) / 2;
  const arch = 28;
  return [
    {
      p0: { x: startX, y: routerAnchor.y },
      p1: { x: midX, y: routerAnchor.y - arch },
      p2: { x: midX, y: dexAnchor.y - arch },
      p3: { x: endX, y: dexAnchor.y },
    },
    {
      p0: { x: endX, y: dexAnchor.y },
      p1: { x: midX, y: dexAnchor.y + arch },
      p2: { x: midX, y: routerAnchor.y + arch },
      p3: { x: startX, y: routerAnchor.y },
    },
  ];
}

function evalCubicBezier(seg: CubicSegment, t: number): Point2D {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x:
      uuu * seg.p0.x +
      3 * uu * t * seg.p1.x +
      3 * u * tt * seg.p2.x +
      ttt * seg.p3.x,
    y:
      uuu * seg.p0.y +
      3 * uu * t * seg.p1.y +
      3 * u * tt * seg.p2.y +
      ttt * seg.p3.y,
  };
}

function computeSegmentCumFractions(segments: CubicSegment[]): number[] {
  if (segments.length === 0) return [];
  const lengths = segments.map((seg) => {
    let prev = seg.p0;
    let total = 0;
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const pt = evalCubicBezier(seg, i / steps);
      total += Math.hypot(pt.x - prev.x, pt.y - prev.y);
      prev = pt;
    }
    return Math.max(1, total);
  });
  const totalLen = lengths.reduce((acc, l) => acc + l, 0);
  let running = 0;
  return lengths.map((l) => {
    running += l;
    return running / totalLen;
  });
}

function evalArcLengthPath(
  segments: CubicSegment[],
  cumFractions: number[],
  t: number,
): Point2D {
  if (segments.length === 0) return { x: 0, y: 0 };
  const clamped = Math.max(0, Math.min(1, t));
  let prevFrac = 0;
  for (let i = 0; i < segments.length; i++) {
    const endFrac = cumFractions[i] ?? 1;
    if (clamped <= endFrac || i === segments.length - 1) {
      const span = Math.max(0.0001, endFrac - prevFrac);
      const localT = Math.max(0, Math.min(1, (clamped - prevFrac) / span));
      return evalCubicBezier(segments[i]!, localT);
    }
    prevFrac = endFrac;
  }
  return evalCubicBezier(segments[segments.length - 1]!, 1);
}

function buildTopNodes(
  items: Array<{
    name: string;
    pythVolume: number;
    usdVolume: number;
    tradeCount: number;
  }>,
  limit: number,
  includeOther: boolean,
  placeholders: string[],
): { nodes: ConduitNode[]; overflowLabels: Set<string> } {
  const sorted = [...items]
    .filter((item) => item.name.trim().length > 0)
    .sort((a, b) => b.pythVolume - a.pythVolume || b.tradeCount - a.tradeCount);

  if (sorted.length === 0) {
    return {
      nodes: placeholders.map((label) => ({
        id: label,
        label,
        pythVolume: 0,
        usdVolume: 0,
        tradeCount: 0,
        isPlaceholder: true,
      })),
      overflowLabels: new Set(),
    };
  }

  if (!includeOther || sorted.length <= limit) {
    return {
      nodes: sorted.slice(0, limit).map((item) => ({
        id: item.name,
        label: item.name,
        pythVolume: item.pythVolume,
        usdVolume: item.usdVolume,
        tradeCount: item.tradeCount,
      })),
      overflowLabels: new Set(),
    };
  }

  const head = sorted.slice(0, limit - 1);
  const tail = sorted.slice(limit - 1);
  const overflowLabels = new Set(tail.map((item) => item.name));
  const otherNode: ConduitNode = {
    id: "Other",
    label: "Other",
    pythVolume: tail.reduce((acc, item) => acc + item.pythVolume, 0),
    usdVolume: tail.reduce((acc, item) => acc + item.usdVolume, 0),
    tradeCount: tail.reduce((acc, item) => acc + item.tradeCount, 0),
    isOther: true,
  };

  return {
    nodes: [
      ...head.map((item) => ({
        id: item.name,
        label: item.name,
        pythVolume: item.pythVolume,
        usdVolume: item.usdVolume,
        tradeCount: item.tradeCount,
      })),
      otherNode,
    ],
    overflowLabels,
  };
}

function resolveParticleAppearance(event: LiveArrivalEvent): {
  color: string;
  haloColor: string;
  tone: PulseTone;
  radius: number;
  speed: number;
  trailLength: number;
  isArb: boolean;
} {
  const usd = Math.max(10, event.trade.usdValue ?? 100);
  const baseRadius = Math.max(
    3.5,
    Math.min(7.5, 2.5 + Math.log10(usd) * 1.25),
  );
  const isArb =
    event.trade.kind === "ARB" || event.trade.kind === "INTERMEDIATE";

  if (event.knownWalletLabel && event.isWhale) {
    return {
      color: "#E6B85C",
      haloColor: "rgba(230, 184, 92, 0.5)",
      tone: "brass",
      radius: Math.max(5.5, baseRadius + 1),
      speed: 0.45,
      trailLength: 24,
      isArb,
    };
  }

  if (event.isWhale) {
    return {
      color: "#E6B85C",
      haloColor: "rgba(230, 184, 92, 0.42)",
      tone: "brass",
      radius: Math.max(5, baseRadius + 0.7),
      speed: 0.47,
      trailLength: 22,
      isArb,
    };
  }

  if (event.knownWalletLabel) {
    return {
      color: "#F5D58E",
      haloColor: "rgba(245, 213, 142, 0.4)",
      tone: "brass",
      radius: Math.max(4.6, baseRadius + 0.5),
      speed: 0.49,
      trailLength: 20,
      isArb,
    };
  }

  if (event.trade.kind === "BUY") {
    return {
      color: "#4FD1C5",
      haloColor: "rgba(79, 209, 197, 0.38)",
      tone: "teal",
      radius: baseRadius,
      speed: 0.53,
      trailLength: 18,
      isArb: false,
    };
  }

  if (event.trade.kind === "SELL") {
    return {
      color: "#FB7185",
      haloColor: "rgba(251, 113, 133, 0.38)",
      tone: "rose",
      radius: baseRadius,
      speed: 0.53,
      trailLength: 18,
      isArb: false,
    };
  }

  return {
    color: "#94A3B8",
    haloColor: "rgba(148, 163, 184, 0.3)",
    tone: "slate",
    radius: Math.min(4.2, baseRadius),
    speed: 0.56,
    trailLength: 14,
    isArb: true,
  };
}

function pruneLitPulseState(
  prev: LitPulseState,
  now: number,
): LitPulseState {
  const nextNodes: LitPulseState["nodes"] = {};
  const nextEdges: LitPulseState["edges"] = {};
  let changed = false;

  for (const [k, v] of Object.entries(prev.nodes)) {
    if (v.until > now) nextNodes[k] = v;
    else changed = true;
  }
  for (const [k, v] of Object.entries(prev.edges)) {
    if (v.until > now) nextEdges[k] = v;
    else changed = true;
  }

  if (!changed) return prev;
  return { nodes: nextNodes, edges: nextEdges };
}

export function LiveRoutingConduit({
  trades,
  venues,
  routers,
  latestPriceUsd,
  recentArrivals,
  latestEvents,
  sessionDeltaPyth,
  sessionCount,
  lastNotableFlow,
  activeDexFilter,
  onSelectDex,
  isTabVisible,
  hasSimulatedTrades = false,
  simMode,
}: LiveRoutingConduitProps) {
  const [highlight, setHighlight] = useState<HighlightSelection>(null);
  const [svgTracks, setSvgTracks] = useState<SvgTrack[]>([]);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [litPulse, setLitPulse] = useState<LitPulseState>({
    nodes: {},
    edges: {},
  });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const nodeRefs = useRef<Map<string, HTMLElement>>(new Map());
  const coordsRef = useRef<Map<string, NodeAnchor>>(new Map());
  const canvasSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 0,
    height: 0,
    dpr: 1,
  });
  const particlesRef = useRef<ActiveParticle[]>([]);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const seenEventOrderRef = useRef<string[]>([]);
  const pulseTimeoutsRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const setNodeRef = useCallback((key: string) => {
    return (el: HTMLElement | null) => {
      if (el) {
        nodeRefs.current.set(key, el);
      } else {
        nodeRefs.current.delete(key);
      }
    };
  }, []);

  // Aggregate Counter Assets, Routers, and DEX Venues from live trades + breakdown.
  const conduitModel = useMemo(() => {
    const counterMap = new Map<
      string,
      { name: string; pythVolume: number; usdVolume: number; tradeCount: number }
    >();
    const tradeRouterMap = new Map<
      string,
      { name: string; pythVolume: number; usdVolume: number; tradeCount: number }
    >();
    const tradeVenueMap = new Map<
      string,
      { name: string; pythVolume: number; usdVolume: number; tradeCount: number }
    >();

    for (const trade of trades) {
      const sym = resolveTradeCounterSymbol(
        trade.counterMint,
        trade.counterSymbol,
      );
      const prevC = counterMap.get(sym) ?? {
        name: sym,
        pythVolume: 0,
        usdVolume: 0,
        tradeCount: 0,
      };
      prevC.pythVolume += trade.pythAmount;
      prevC.usdVolume += trade.usdValue ?? 0;
      prevC.tradeCount += 1;
      counterMap.set(sym, prevC);

      const rName = trade.router || "Direct";
      const prevR = tradeRouterMap.get(rName) ?? {
        name: rName,
        pythVolume: 0,
        usdVolume: 0,
        tradeCount: 0,
      };
      prevR.pythVolume += trade.pythAmount;
      prevR.usdVolume += trade.usdValue ?? 0;
      prevR.tradeCount += 1;
      tradeRouterMap.set(rName, prevR);

      const vName = trade.dex || "Unknown DEX";
      const prevV = tradeVenueMap.get(vName) ?? {
        name: vName,
        pythVolume: 0,
        usdVolume: 0,
        tradeCount: 0,
      };
      prevV.pythVolume += trade.pythAmount;
      prevV.usdVolume += trade.usdValue ?? 0;
      prevV.tradeCount += 1;
      tradeVenueMap.set(vName, prevV);
    }

    const routerItems =
      routers.length > 0 ? routers : Array.from(tradeRouterMap.values());
    const venueItems =
      venues.length > 0 ? venues : Array.from(tradeVenueMap.values());

    const counterBuild = buildTopNodes(
      Array.from(counterMap.values()),
      MAX_COUNTER_NODES,
      true,
      ["USDC", "SOL", "USDT"],
    );
    const routerBuild = buildTopNodes(
      routerItems,
      MAX_ROUTER_NODES,
      true,
      ["Jupiter", "Direct"],
    );
    const dexBuild = buildTopNodes(venueItems, MAX_DEX_NODES, false, [
      "Orca Whirlpool",
      "Meteora DLMM",
      "Raydium CLMM",
    ]);

    const counterIdSet = new Set(counterBuild.nodes.map((n) => n.id));
    const routerIdSet = new Set(routerBuild.nodes.map((n) => n.id));
    const dexIdSet = new Set(dexBuild.nodes.map((n) => n.id));

    const resolveCounterId = (symbol: string): string => {
      if (counterIdSet.has(symbol)) return symbol;
      if (counterIdSet.has("Other")) return "Other";
      return counterBuild.nodes[0]?.id ?? "USDC";
    };

    const resolveRouterId = (router: string): string => {
      if (routerIdSet.has(router)) return router;
      if (routerIdSet.has("Other")) return "Other";
      return routerBuild.nodes[0]?.id ?? "Direct";
    };

    const resolveDexId = (dex: string): string => {
      if (dexIdSet.has(dex)) return dex;
      return dexBuild.nodes[dexBuild.nodes.length - 1]?.id ?? dex;
    };

    const crWeights = new Map<string, number>();
    const rdWeights = new Map<string, number>();
    const dpWeights = new Map<string, number>();

    for (const trade of trades) {
      const cId = resolveCounterId(
        resolveTradeCounterSymbol(trade.counterMint, trade.counterSymbol),
      );
      const rId = resolveRouterId(trade.router || "Direct");
      const dId = resolveDexId(trade.dex || "Unknown DEX");
      const w = Math.max(1, trade.pythAmount);

      const crKey = `${cId}::${rId}`;
      crWeights.set(crKey, (crWeights.get(crKey) ?? 0) + w);

      const rdKey = `${rId}::${dId}`;
      rdWeights.set(rdKey, (rdWeights.get(rdKey) ?? 0) + w);

      const dpKey = `${dId}::PYTH`;
      dpWeights.set(dpKey, (dpWeights.get(dpKey) ?? 0) + w);
    }

    // Seed ambient baseline tracks when breakdown exists but trades is empty or sparse.
    if (trades.length === 0) {
      for (const cNode of counterBuild.nodes) {
        for (const rNode of routerBuild.nodes) {
          crWeights.set(`${cNode.id}::${rNode.id}`, 1);
        }
      }
      for (const rNode of routerBuild.nodes) {
        for (const dNode of dexBuild.nodes) {
          rdWeights.set(
            `${rNode.id}::${dNode.id}`,
            Math.max(1, dNode.pythVolume),
          );
        }
      }
    }
    for (const dNode of dexBuild.nodes) {
      const dpKey = `${dNode.id}::PYTH`;
      if (!dpWeights.has(dpKey)) {
        dpWeights.set(dpKey, Math.max(1, dNode.pythVolume));
      }
    }

    const maxEdgeWeight = Math.max(
      1,
      ...crWeights.values(),
      ...rdWeights.values(),
      ...dpWeights.values(),
    );

    const activeDexNode =
      activeDexFilter && dexIdSet.has(activeDexFilter) ? activeDexFilter : "";

    const edges: ConduitEdge[] = [];

    const checkHighlight = (cId: string, rId: string, dId: string) => {
      const hasAnyFilter = Boolean(activeDexNode || highlight);
      if (!hasAnyFilter) return { highlighted: false, dimmed: false };

      let match = true;
      if (activeDexNode && dId !== activeDexNode) match = false;
      if (highlight?.column === "counter" && cId !== highlight.label)
        match = false;
      if (highlight?.column === "router" && rId !== highlight.label)
        match = false;

      return { highlighted: match, dimmed: !match };
    };

    for (const [key, rawWeight] of crWeights.entries()) {
      const [cId, rId] = key.split("::");
      if (!cId || !rId) continue;
      let match = true;
      let hasFilter = false;
      if (highlight?.column === "counter") {
        hasFilter = true;
        if (cId !== highlight.label) match = false;
      }
      if (highlight?.column === "router") {
        hasFilter = true;
        if (rId !== highlight.label) match = false;
      }
      if (activeDexNode) {
        hasFilter = true;
        const connectedViaDex = rdWeights.has(`${rId}::${activeDexNode}`);
        if (!connectedViaDex) match = false;
      }
      edges.push({
        id: `cr:${key}`,
        fromKey: `counter:${cId}`,
        toKey: `router:${rId}`,
        weight: rawWeight / maxEdgeWeight,
        isHighlighted: hasFilter && match,
        isDimmed: hasFilter && !match,
      });
    }

    for (const [key, rawWeight] of rdWeights.entries()) {
      const [rId, dId] = key.split("::");
      if (!rId || !dId) continue;
      const { highlighted, dimmed } = checkHighlight("", rId, dId);
      let finalHighlighted = highlighted;
      let finalDimmed = dimmed;
      if (highlight?.column === "counter") {
        const connectedCounter = crWeights.has(`${highlight.label}::${rId}`);
        finalHighlighted =
          connectedCounter && (!activeDexNode || dId === activeDexNode);
        finalDimmed = !finalHighlighted;
      }
      edges.push({
        id: `rd:${key}`,
        fromKey: `router:${rId}`,
        toKey: `dex:${dId}`,
        weight: rawWeight / maxEdgeWeight,
        isHighlighted: finalHighlighted,
        isDimmed: finalDimmed,
      });
    }

    for (const [key, rawWeight] of dpWeights.entries()) {
      const [dId] = key.split("::");
      if (!dId) continue;
      const { highlighted, dimmed } = checkHighlight("", "", dId);
      let finalHighlighted = highlighted;
      let finalDimmed = dimmed;
      if (highlight?.column === "router") {
        const connectedRouter = rdWeights.has(`${highlight.label}::${dId}`);
        finalHighlighted =
          connectedRouter && (!activeDexNode || dId === activeDexNode);
        finalDimmed = !finalHighlighted;
      } else if (highlight?.column === "counter") {
        const anyRouterConnected = routerBuild.nodes.some(
          (rn) =>
            crWeights.has(`${highlight.label}::${rn.id}`) &&
            rdWeights.has(`${rn.id}::${dId}`),
        );
        finalHighlighted =
          anyRouterConnected && (!activeDexNode || dId === activeDexNode);
        finalDimmed = !finalHighlighted;
      }
      edges.push({
        id: `dp:${key}`,
        fromKey: `dex:${dId}`,
        toKey: "core:PYTH",
        weight: rawWeight / maxEdgeWeight,
        isHighlighted: finalHighlighted,
        isDimmed: finalDimmed,
      });
    }

    const totalCounterPyth = counterBuild.nodes.reduce(
      (acc, n) => acc + n.pythVolume,
      0,
    );
    const totalRouterPyth = routerBuild.nodes.reduce(
      (acc, n) => acc + n.pythVolume,
      0,
    );

    return {
      counters: counterBuild.nodes,
      routers: routerBuild.nodes,
      dexes: dexBuild.nodes,
      edges,
      resolveCounterId,
      resolveRouterId,
      resolveDexId,
      totalCounterPyth,
      totalRouterPyth,
    };
  }, [trades, routers, venues, activeDexFilter, highlight]);

  // Listen to prefers-reduced-motion.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setPrefersReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Measure DOM node anchors + compute static SVG tracks ONLY on resize / node layout change.
  const recomputeGeometry = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasSizeRef.current = {
      width: stageRect.width,
      height: stageRect.height,
      dpr,
    };

    const canvas = canvasRef.current;
    if (canvas) {
      const targetW = Math.round(stageRect.width * dpr);
      const targetH = Math.round(stageRect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }

    const nextCoords = new Map<string, NodeAnchor>();
    for (const [key, el] of nodeRefs.current.entries()) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      nextCoords.set(key, {
        x: rect.left - stageRect.left + rect.width / 2,
        y: rect.top - stageRect.top + rect.height / 2,
        leftX: rect.left - stageRect.left,
        rightX: rect.right - stageRect.left,
      });
    }
    coordsRef.current = nextCoords;

    const tracks: SvgTrack[] = [];
    for (const edge of conduitModel.edges) {
      const from = nextCoords.get(edge.fromKey);
      const to = nextCoords.get(edge.toKey);
      if (!from || !to) continue;
      const seg = makeHorizontalBezier(from, to);
      const d = `M ${seg.p0.x.toFixed(1)} ${seg.p0.y.toFixed(1)} C ${seg.p1.x.toFixed(1)} ${seg.p1.y.toFixed(1)}, ${seg.p2.x.toFixed(1)} ${seg.p2.y.toFixed(1)}, ${seg.p3.x.toFixed(1)} ${seg.p3.y.toFixed(1)}`;
      tracks.push({
        id: edge.id,
        d,
        strokeWidth: 1.3 + edge.weight * 2.6,
        opacity: edge.isHighlighted
          ? 0.65
          : edge.isDimmed
            ? 0.06
            : 0.16 + edge.weight * 0.2,
        highlighted: edge.isHighlighted,
      });
    }
    setSvgTracks(tracks);
  }, [conduitModel.edges]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const rafMeasure = requestAnimationFrame(() => {
      recomputeGeometry();
    });

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", recomputeGeometry);
      return () => {
        cancelAnimationFrame(rafMeasure);
        window.removeEventListener("resize", recomputeGeometry);
      };
    }

    const observer = new ResizeObserver(() => {
      recomputeGeometry();
    });
    observer.observe(stage);

    return () => {
      cancelAnimationFrame(rafMeasure);
      observer.disconnect();
    };
  }, [recomputeGeometry]);

  const motionEnabledRef = useRef(isTabVisible && !prefersReducedMotion);

  const clearPulseTimeouts = useCallback(() => {
    for (const tid of pulseTimeoutsRef.current) {
      clearTimeout(tid);
    }
    pulseTimeoutsRef.current = [];
  }, []);

  const stopRaf = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  const startRaf = useCallback(() => {
    if (rafIdRef.current !== null || !motionEnabledRef.current) return;
    lastFrameTimeRef.current = performance.now();

    const tick = (now: number) => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      const { width, height, dpr } = canvasSizeRef.current;

      if (!canvas || !ctx || width <= 0 || height <= 0) {
        rafIdRef.current = null;
        return;
      }

      const dtMs =
        lastFrameTimeRef.current > 0
          ? Math.min(50, now - lastFrameTimeRef.current)
          : 16;
      lastFrameTimeRef.current = now;
      const dtSec = dtMs / 1000;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const remaining: ActiveParticle[] = [];

      for (const p of particlesRef.current) {
        if (p.delayMs > 0) {
          p.delayMs -= dtMs;
          remaining.push(p);
          continue;
        }

        p.progress += dtSec * p.speed;
        if (p.progress >= 1) {
          continue;
        }

        const pos = evalArcLengthPath(p.segments, p.cumFractions, p.progress);
        p.trail.push(pos);
        if (p.trail.length > p.trailLength) {
          p.trail.shift();
        }

        // Draw tapering ribbon trail.
        if (p.trail.length > 1) {
          for (let i = 1; i < p.trail.length; i++) {
            const a = p.trail[i - 1]!;
            const b = p.trail[i]!;
            const ratio = i / p.trail.length;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = p.color;
            ctx.globalAlpha = ratio * (p.isArb ? 0.55 : 0.78);
            ctx.lineWidth = Math.max(1.2, p.radius * ratio * 1.25);
            ctx.lineCap = "round";
            ctx.stroke();
          }
        }

        // Draw outer glow halo + colored comet head + crisp bright core.
        ctx.globalAlpha = p.isArb ? 0.75 : 0.95;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, p.radius * 2.4, 0, Math.PI * 2);
        ctx.fillStyle = p.haloColor;
        ctx.fill();

        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(pos.x, pos.y, Math.max(1.5, p.radius * 0.45), 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();

        remaining.push(p);
      }

      ctx.restore();
      particlesRef.current = remaining;

      if (remaining.length > 0 && motionEnabledRef.current) {
        rafIdRef.current = requestAnimationFrame(tick);
      } else {
        rafIdRef.current = null;
        lastFrameTimeRef.current = 0;
        if (remaining.length === 0) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
      }
    };

    rafIdRef.current = requestAnimationFrame(tick);
  }, []);

  // Clear / pause rAF & route pulses immediately if tab hides or reduced-motion turns on.
  useEffect(() => {
    const enabled = isTabVisible && !prefersReducedMotion;
    motionEnabledRef.current = enabled;
    if (!enabled) {
      particlesRef.current = [];
      clearPulseTimeouts();
      stopRaf();
    }
  }, [isTabVisible, prefersReducedMotion, clearPulseTimeouts, stopRaf]);

  // Shared 250ms cleanup sweep active ONLY while lit route pulses exist.
  const hasLitPulses =
    Object.keys(litPulse.nodes).length > 0 ||
    Object.keys(litPulse.edges).length > 0;

  useEffect(() => {
    if (!hasLitPulses) return;
    const interval = setInterval(() => {
      const now = Date.now();
      setLitPulse((prev) => pruneLitPulseState(prev, now));
    }, 250);
    return () => clearInterval(interval);
  }, [hasLitPulses]);

  // Spawn continuous particles + schedule active route illumination for unseen events.
  useEffect(() => {
    if (latestEvents.length === 0) return;

    const unseen: LiveArrivalEvent[] = [];
    for (const ev of latestEvents) {
      if (seenEventIdsRef.current.has(ev.id)) continue;
      seenEventIdsRef.current.add(ev.id);
      seenEventOrderRef.current.push(ev.id);
      if (seenEventOrderRef.current.length > MAX_SEEN_EVENT_IDS) {
        const oldest = seenEventOrderRef.current.shift();
        if (oldest) seenEventIdsRef.current.delete(oldest);
      }
      unseen.push(ev);
    }

    if (unseen.length === 0 || !isTabVisible || prefersReducedMotion) {
      return;
    }

    const coords = coordsRef.current;
    const coreAnchor = coords.get("core:PYTH");

    const applyPulseForEvent = (
      cId: string,
      rId: string,
      dId: string,
      tone: PulseTone,
      isArb: boolean,
    ) => {
      const until = Date.now() + ROUTE_PULSE_TTL_MS;
      setLitPulse((prev) => {
        const nextNodes = {
          ...prev.nodes,
          [`router:${rId}`]: { tone, until },
          [`dex:${dId}`]: { tone, until },
        };
        const nextEdges = {
          ...prev.edges,
          [`rd:${rId}::${dId}`]: { tone, until },
        };
        if (!isArb) {
          nextNodes[`counter:${cId}`] = { tone, until };
          nextNodes["core:PYTH"] = { tone, until };
          nextEdges[`cr:${cId}::${rId}`] = { tone, until };
          nextEdges[`dp:${dId}::PYTH`] = { tone, until };
        }
        return { nodes: nextNodes, edges: nextEdges };
      });
    };

    let spawnedAny = false;
    for (const ev of unseen) {
      const cId = conduitModel.resolveCounterId(
        resolveTradeCounterSymbol(
          ev.trade.counterMint,
          ev.trade.counterSymbol,
        ),
      );
      const rId = conduitModel.resolveRouterId(ev.trade.router || "Direct");
      const dId = conduitModel.resolveDexId(ev.trade.dex || "Unknown DEX");
      const appearance = resolveParticleAppearance(ev);

      if (ev.staggerDelayMs <= 40) {
        applyPulseForEvent(cId, rId, dId, appearance.tone, appearance.isArb);
      } else {
        const tid = setTimeout(() => {
          if (!motionEnabledRef.current) return;
          applyPulseForEvent(
            cId,
            rId,
            dId,
            appearance.tone,
            appearance.isArb,
          );
        }, ev.staggerDelayMs);
        pulseTimeoutsRef.current.push(tid);
      }

      if (!coreAnchor) continue;
      const cAnchor = coords.get(`counter:${cId}`);
      const rAnchor = coords.get(`router:${rId}`);
      const dAnchor = coords.get(`dex:${dId}`);
      if (!cAnchor || !rAnchor || !dAnchor) continue;

      let segments: CubicSegment[];
      if (ev.trade.kind === "ARB" || ev.trade.kind === "INTERMEDIATE") {
        segments = makeArbLoopSegments(rAnchor, dAnchor);
      } else if (ev.trade.kind === "SELL") {
        segments = [
          makeHorizontalBezier(coreAnchor, dAnchor, true),
          makeBridgeSegment(dAnchor, true),
          makeHorizontalBezier(dAnchor, rAnchor, true),
          makeBridgeSegment(rAnchor, true),
          makeHorizontalBezier(rAnchor, cAnchor, true),
        ];
      } else {
        segments = [
          makeHorizontalBezier(cAnchor, rAnchor, false),
          makeBridgeSegment(rAnchor, false),
          makeHorizontalBezier(rAnchor, dAnchor, false),
          makeBridgeSegment(dAnchor, false),
          makeHorizontalBezier(dAnchor, coreAnchor, false),
        ];
      }

      particlesRef.current.push({
        segments,
        cumFractions: computeSegmentCumFractions(segments),
        progress: 0,
        speed: appearance.speed,
        delayMs: ev.staggerDelayMs,
        radius: appearance.radius,
        color: appearance.color,
        haloColor: appearance.haloColor,
        trailLength: appearance.trailLength,
        trail: [],
        isArb: appearance.isArb,
      });
      spawnedAny = true;
    }

    if (spawnedAny) {
      startRaf();
    }
  }, [
    latestEvents,
    isTabVisible,
    prefersReducedMotion,
    conduitModel,
    startRaf,
  ]);

  useEffect(() => {
    return () => {
      clearPulseTimeouts();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, [clearPulseTimeouts]);

  const handleToggleHighlight = (
    column: "counter" | "router",
    label: string,
  ) => {
    setHighlight((prev) =>
      prev && prev.column === column && prev.label === label
        ? null
        : { column, label },
    );
  };

  // Order recent arrivals oldest -> newest left-to-right across 24 discrete pip slots.
  const pipItems = useMemo(
    () => recentArrivals.slice(0, MAX_PIP_SLOTS).reverse(),
    [recentArrivals],
  );

  // Build plain-English 1-line Route Callout from latest arrival (or latest loaded trade).
  const routeCallout = useMemo(() => {
    const liveEvent = recentArrivals[0] ?? latestEvents[0] ?? null;
    const trade = liveEvent?.trade ?? trades[0] ?? null;
    if (!trade) return null;

    const isLive = Boolean(liveEvent);
    const knownLabel =
      liveEvent?.knownWalletLabel ??
      getKnownWallet(trade.trader)?.label ??
      null;
    const isWhale =
      liveEvent?.isWhale ??
      (trade.usdValue !== null && trade.usdValue >= WHALE_THRESHOLD_USD);

    const amountLabel =
      trade.usdValue !== null
        ? formatCompactUsd(trade.usdValue)
        : `${compactFmt.format(trade.pythAmount)} PYTH`;
    const counter = resolveTradeCounterSymbol(
      trade.counterMint,
      trade.counterSymbol,
    );
    const router = trade.router || "Direct";
    const dex = trade.dex || "Unknown DEX";

    let routeText: string;
    if (trade.kind === "BUY") {
      routeText = `${counter} → ${router} → ${dex} → $PYTH`;
    } else if (trade.kind === "SELL") {
      routeText = `$PYTH → ${dex} → ${router} → ${counter}`;
    } else {
      routeText = `${router} ↔ ${dex}`;
    }

    return {
      isLive,
      kind: trade.kind,
      amountLabel,
      routeText,
      isWhale,
      knownLabel,
      isSimulated: Boolean(trade.isSimulated),
    };
  }, [recentArrivals, latestEvents, trades]);

  const activeCorePulse = !prefersReducedMotion
    ? litPulse.nodes["core:PYTH"]
    : undefined;

  const coreAccentClass = activeCorePulse
    ? toneNodeRingClass(activeCorePulse.tone)
    : sessionDeltaPyth > 0
      ? "border-[#4FD1C5]/45 shadow-[0_0_28px_rgba(79,209,197,0.16)]"
      : sessionDeltaPyth < 0
        ? "border-[#FB7185]/45 shadow-[0_0_28px_rgba(251,113,133,0.16)]"
        : "border-[#E6B85C]/35 shadow-[0_0_24px_rgba(230,184,92,0.12)]";

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921] p-4 shadow-[0_20px_50px_rgba(4,6,10,0.3)] sm:p-5"
      data-testid="live-routing-conduit"
    >
      {/* Subtle ambient background accent */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#4FD1C5]/[0.06] blur-3xl"
      />

      {/* Conduit Header */}
      <div className="relative z-10 mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-sm font-medium text-[#F3F1EC]">
            Live $PYTH Swap Routes
          </h3>
          <span className="hidden font-data text-[11px] text-[#6E7687] md:inline">
            Token → Router → Pool → $PYTH
          </span>
          {(simMode !== null || hasSimulatedTrades) && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#E6B85C]/45 bg-[#E6B85C]/15 px-2 py-0.5 font-data text-[10px] font-medium uppercase tracking-wider text-[#F5D58E]">
              SIM
            </span>
          )}
          {activeDexFilter && (
            <button
              type="button"
              onClick={() => onSelectDex(activeDexFilter)}
              className="inline-flex items-center gap-1 rounded-md border border-[#4FD1C5]/40 bg-[#4FD1C5]/14 px-2 py-0.5 font-data text-[10px] text-[#8CE6DD] hover:bg-[#4FD1C5]/24"
              title={`Clear DEX filter (${activeDexFilter})`}
            >
              DEX: {activeDexFilter}
              <X className="h-2.5 w-2.5" aria-hidden />
            </button>
          )}
          {highlight && (
            <button
              type="button"
              onClick={() => setHighlight(null)}
              className="inline-flex items-center gap-1 rounded-md border border-[#4FD1C5]/35 bg-[#4FD1C5]/12 px-2 py-0.5 font-data text-[10px] text-[#8CE6DD] hover:bg-[#4FD1C5]/22"
              title="Clear local lane highlight"
            >
              Lane: {highlight.label}
              <X className="h-2.5 w-2.5" aria-hidden />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Legend */}
          <div className="hidden items-center gap-3 font-data text-[10px] text-[#A6ADBC] lg:flex">
            <span className="inline-flex items-center gap-1 text-[#8CE6DD]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#4FD1C5]" />
              Buy →
            </span>
            <span className="inline-flex items-center gap-1 text-[#FDA4AF]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#FB7185]" />
              ← Sell
            </span>
            <span className="inline-flex items-center gap-1 text-[#94A3B8]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#94A3B8]" />
              Arb
            </span>
            <span className="inline-flex items-center gap-1 text-[#F5D58E]">
              <span className="h-1.5 w-1.5 rotate-45 bg-[#E6B85C]" />
              Whale
            </span>
          </div>
        </div>
      </div>

      {/* Live 1-Line Plain-English Route Callout */}
      {routeCallout && (
        <div
          className="relative z-10 mb-3.5 flex flex-wrap items-center gap-2 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#101318] px-3 py-1.5 font-data text-xs"
          data-testid="conduit-route-callout"
        >
          <span
            className={`inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.16em] ${
              routeCallout.isLive ? "text-[#4FD1C5]" : "text-[#6E7687]"
            }`}
          >
            <span
              aria-hidden
              className={`h-1.5 w-1.5 rounded-full ${
                routeCallout.isLive ? "bg-[#4FD1C5]" : "bg-[#6E7687]"
              }`}
            />
            {routeCallout.isLive ? "Live Route" : "Latest Route"}
          </span>
          <span
            className={`font-medium ${
              routeCallout.kind === "BUY"
                ? "text-[#8CE6DD]"
                : routeCallout.kind === "SELL"
                  ? "text-[#FDA4AF]"
                  : "text-[#94A3B8]"
            }`}
          >
            {routeCallout.kind} {routeCallout.amountLabel} ·{" "}
            {routeCallout.routeText}
          </span>
          {(routeCallout.knownLabel || routeCallout.isWhale) && (
            <span className="inline-flex items-center gap-1 rounded border border-[#E6B85C]/40 bg-[#E6B85C]/14 px-1.5 py-0.5 text-[10px] text-[#F5D58E]">
              <Sparkles className="h-2.5 w-2.5 text-[#E6B85C]" aria-hidden />
              {routeCallout.knownLabel ?? "Whale"}
            </span>
          )}
          {routeCallout.isSimulated && (
            <span className="rounded border border-[#E6B85C]/35 bg-[#E6B85C]/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-[#F5D58E]">
              SIM
            </span>
          )}
        </div>
      )}

      {/* Desktop 4-Column Conduit Stage (md+): Compact fixed-width node columns with wide open flow lanes */}
      <div
        ref={stageRef}
        className="relative hidden min-h-[224px] md:flex md:items-center md:justify-between"
      >
        {/* Static Flow-Weighted Bezier SVG Layer */}
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        >
          {svgTracks.map((track) => {
            const activePulse = !prefersReducedMotion
              ? litPulse.edges[track.id]
              : undefined;
            const strokeColor = activePulse
              ? toneStrokeHex(activePulse.tone)
              : track.highlighted
                ? "#4FD1C5"
                : "#94A3B8";
            const strokeOpacity = activePulse ? 0.88 : track.opacity;
            const strokeWidth = activePulse
              ? track.strokeWidth + 1.4
              : track.strokeWidth;
            return (
              <path
                key={track.id}
                d={track.d}
                fill="none"
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                strokeOpacity={strokeOpacity}
                strokeLinecap="round"
                className="transition-opacity duration-300"
              />
            );
          })}
        </svg>

        {/* Col 1: Tokens */}
        <div className="relative z-10 w-[108px] shrink-0 space-y-1.5 lg:w-[122px]">
          <p className="mb-1 font-data text-[10px] uppercase tracking-[0.16em] text-[#6E7687]">
            Token
          </p>
          {conduitModel.counters.map((node) => {
            const isActive =
              highlight?.column === "counter" && highlight.label === node.id;
            const pulse = !prefersReducedMotion
              ? litPulse.nodes[`counter:${node.id}`]
              : undefined;
            const sharePct =
              conduitModel.totalCounterPyth > 0
                ? Math.round(
                    (node.pythVolume / conduitModel.totalCounterPyth) * 100,
                  )
                : 0;
            return (
              <button
                key={node.id}
                ref={setNodeRef(`counter:${node.id}`)}
                type="button"
                onClick={() => handleToggleHighlight("counter", node.id)}
                aria-pressed={isActive}
                title={
                  node.isPlaceholder
                    ? `${node.label} counter asset`
                    : `${node.label} · ${compactFmt.format(node.pythVolume)} PYTH (${sharePct}% of recent tape) — click to highlight routes`
                }
                className={`flex w-full items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-left font-data text-xs transition-all duration-300 ${
                  isActive
                    ? "border-[#4FD1C5]/65 bg-[#4FD1C5]/16 text-[#F3F1EC]"
                    : pulse
                      ? toneNodeRingClass(pulse.tone)
                      : "border-[rgba(232,236,244,0.12)] bg-[#1B202A]/90 text-[#F3F1EC] backdrop-blur-[2px] hover:border-[rgba(232,236,244,0.28)]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <MaybeTokenIcon
                    symbol={node.label}
                    size={14}
                    fallback={!node.isOther}
                  />
                  <span className="truncate font-medium">{node.label}</span>
                </span>
                <span className="shrink-0 text-[10px] tabular-nums text-[#6E7687]">
                  {node.pythVolume > 0 ? `${sharePct}%` : "—"}
                </span>
              </button>
            );
          })}
        </div>

        {/* Col 2: Routers */}
        <div className="relative z-10 w-[118px] shrink-0 space-y-1.5 lg:w-[136px]">
          <p className="mb-1 font-data text-[10px] uppercase tracking-[0.16em] text-[#6E7687]">
            Router
          </p>
          {conduitModel.routers.map((node) => {
            const isActive =
              highlight?.column === "router" && highlight.label === node.id;
            const pulse = !prefersReducedMotion
              ? litPulse.nodes[`router:${node.id}`]
              : undefined;
            const sharePct =
              conduitModel.totalRouterPyth > 0
                ? Math.round(
                    (node.pythVolume / conduitModel.totalRouterPyth) * 100,
                  )
                : 0;
            return (
              <button
                key={node.id}
                ref={setNodeRef(`router:${node.id}`)}
                type="button"
                onClick={() => handleToggleHighlight("router", node.id)}
                aria-pressed={isActive}
                title={
                  node.isPlaceholder
                    ? `${node.label} router`
                    : `${node.label} · ${compactFmt.format(node.pythVolume)} PYTH (${countFmt.format(node.tradeCount)} trades) — click to highlight routes`
                }
                className={`flex w-full items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-left font-data text-xs transition-all duration-300 ${
                  isActive
                    ? "border-[#4FD1C5]/65 bg-[#4FD1C5]/16 text-[#F3F1EC]"
                    : pulse
                      ? toneNodeRingClass(pulse.tone)
                      : "border-[rgba(232,236,244,0.12)] bg-[#1B202A]/90 text-[#F3F1EC] backdrop-blur-[2px] hover:border-[rgba(232,236,244,0.28)]"
                }`}
              >
                <span className="truncate font-medium">{node.label}</span>
                <span className="shrink-0 text-[10px] tabular-nums text-[#6E7687]">
                  {node.pythVolume > 0 ? `${sharePct}%` : "—"}
                </span>
              </button>
            );
          })}
        </div>

        {/* Col 3: Pools (Clickable server-backed dexFilter) */}
        <div className="relative z-10 w-[140px] shrink-0 space-y-1.5 lg:w-[164px]">
          <p className="mb-1 font-data text-[10px] uppercase tracking-[0.16em] text-[#6E7687]">
            Pool{" "}
            <span className="normal-case tracking-normal text-[#6E7687]/80">
              (filters tape)
            </span>
          </p>
          {conduitModel.dexes.map((node) => {
            const isDexActive = activeDexFilter === node.id;
            const pulse = !prefersReducedMotion
              ? litPulse.nodes[`dex:${node.id}`]
              : undefined;
            return (
              <button
                key={node.id}
                ref={setNodeRef(`dex:${node.id}`)}
                type="button"
                onClick={() => onSelectDex(node.id)}
                aria-pressed={isDexActive}
                title={
                  isDexActive
                    ? `Clear DEX filter (${node.label})`
                    : `Filter live tape by ${node.label} (${compactFmt.format(node.pythVolume)} PYTH)`
                }
                className={`flex w-full items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-left font-data text-xs transition-all duration-300 ${
                  isDexActive
                    ? "border-[#4FD1C5]/65 bg-[#4FD1C5]/18 text-[#8CE6DD] shadow-[0_0_16px_rgba(79,209,197,0.18)]"
                    : pulse
                      ? toneNodeRingClass(pulse.tone)
                      : "border-[rgba(232,236,244,0.12)] bg-[#1B202A]/90 text-[#F3F1EC] backdrop-blur-[2px] hover:border-[#4FD1C5]/45"
                }`}
              >
                <span className="truncate font-medium">{node.label}</span>
                <span className="shrink-0 text-[10px] tabular-nums text-[#A6ADBC]">
                  {node.pythVolume > 0
                    ? `${compactFmt.format(node.pythVolume)}`
                    : "—"}
                </span>
              </button>
            );
          })}
        </div>

        {/* Col 4: $PYTH Core */}
        <div className="relative z-10 flex w-[132px] shrink-0 flex-col items-center justify-center gap-2 lg:w-[152px]">
          <div
            ref={setNodeRef("core:PYTH")}
            className={`relative flex w-full flex-col items-center justify-center rounded-2xl border bg-[#1B202A]/95 px-3 py-4 text-center backdrop-blur-[2px] transition-all duration-300 ${coreAccentClass}`}
          >
            <span className="font-data text-[10px] uppercase tracking-[0.2em] text-[#A6ADBC]">
              Solana Token
            </span>
            <span className="mt-1 inline-flex items-center gap-2 font-display text-2xl italic text-[#F3F1EC]">
              <TokenIcon symbol="PYTH" size={22} />
              <span>$PYTH</span>
            </span>
            <span className="mt-1 font-data text-xs font-medium tabular-nums text-[#4FD1C5]">
              {latestPriceUsd !== null ? `$${priceFmt.format(latestPriceUsd)}` : "—"}
            </span>
            {sessionCount > 0 && (
              <span
                className={`mt-1.5 font-data text-[10px] tabular-nums ${
                  sessionDeltaPyth >= 0 ? "text-[#8CE6DD]" : "text-[#FDA4AF]"
                }`}
              >
                {formatSignedCompactPyth(sessionDeltaPyth)}
              </span>
            )}
          </div>

          {lastNotableFlow && (
            <div
              className="flex max-w-full items-center gap-1 rounded-lg border border-[#E6B85C]/40 bg-[#E6B85C]/12 px-2 py-1 font-data text-[10px] text-[#F5D58E]"
              title={`Last notable flow on ${lastNotableFlow.dex} via ${lastNotableFlow.router}`}
            >
              <Sparkles className="h-3 w-3 shrink-0 text-[#E6B85C]" aria-hidden />
              <span className="truncate">
                {lastNotableFlow.knownWalletLabel ?? "Whale"} ·{" "}
                {lastNotableFlow.kind}{" "}
                {lastNotableFlow.usdValue !== null
                  ? formatCompactUsd(lastNotableFlow.usdValue)
                  : `${compactFmt.format(lastNotableFlow.pythAmount)} PYTH`}
              </span>
              {lastNotableFlow.isSimulated && (
                <span className="shrink-0 rounded border border-[#E6B85C]/45 bg-[#E6B85C]/15 px-1 py-0.5 text-[9px] font-medium uppercase tracking-wider text-[#F5D58E]">
                  SIM
                </span>
              )}
            </div>
          )}
        </div>

        {/* On-Demand DPR-Capped Particle Canvas (z-20 pointer-events-none for unbroken continuous comet paths) */}
        <canvas
          ref={canvasRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
        />
      </div>

      {/* Mobile Compact Fallback (<768px) */}
      <div className="relative z-10 space-y-3 md:hidden">
        <div className="flex items-center justify-between rounded-xl border border-[rgba(232,236,244,0.12)] bg-[#1B202A] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5">
            <TokenIcon symbol="PYTH" size={18} />
            <div>
              <span className="font-data text-[10px] uppercase tracking-[0.18em] text-[#6E7687]">
                $PYTH Spot
              </span>
              <p className="font-data text-sm font-medium tabular-nums text-[#4FD1C5]">
                {latestPriceUsd !== null ? `$${priceFmt.format(latestPriceUsd)}` : "—"}
              </p>
            </div>
          </div>
          {lastNotableFlow && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#E6B85C]/35 bg-[#E6B85C]/12 px-2 py-1 font-data text-[10px] text-[#F5D58E]">
              <Sparkles className="h-2.5 w-2.5 text-[#E6B85C]" aria-hidden />
              <span>
                {lastNotableFlow.knownWalletLabel ?? "Whale"}{" "}
                {formatCompactUsd(lastNotableFlow.usdValue)}
              </span>
              {lastNotableFlow.isSimulated && (
                <span className="shrink-0 rounded border border-[#E6B85C]/45 bg-[#E6B85C]/15 px-1 py-0.5 text-[9px] font-medium uppercase tracking-wider text-[#F5D58E]">
                  SIM
                </span>
              )}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1.5">
            <p className="font-data text-[10px] uppercase tracking-[0.16em] text-[#6E7687]">
              Pools
            </p>
            {conduitModel.dexes.slice(0, 4).map((node) => {
              const isDexActive = activeDexFilter === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => onSelectDex(node.id)}
                  aria-pressed={isDexActive}
                  className={`flex w-full items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 font-data text-[11px] ${
                    isDexActive
                      ? "border-[#4FD1C5]/60 bg-[#4FD1C5]/16 text-[#8CE6DD]"
                      : "border-[rgba(232,236,244,0.12)] bg-[#1B202A] text-[#F3F1EC]"
                  }`}
                >
                  <span className="truncate">{node.label}</span>
                  <span className="shrink-0 text-[10px] tabular-nums text-[#A6ADBC]">
                    {node.pythVolume > 0
                      ? compactFmt.format(node.pythVolume)
                      : "—"}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <p className="font-data text-[10px] uppercase tracking-[0.16em] text-[#6E7687]">
              Routers
            </p>
            {conduitModel.routers.slice(0, 4).map((node) => (
              <div
                key={node.id}
                className="flex items-center justify-between gap-1.5 rounded-lg border border-[rgba(232,236,244,0.08)] bg-[#101318] px-2 py-1.5 font-data text-[11px] text-[#A6ADBC]"
              >
                <span className="truncate">{node.label}</span>
                <span className="shrink-0 text-[10px] tabular-nums text-[#6E7687]">
                  {node.pythVolume > 0
                    ? compactFmt.format(node.pythVolume)
                    : "—"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Event-Driven Footer: Discrete Last-24 Recent Swaps Pip Strip + Session Summary */}
      <div className="relative z-10 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[rgba(232,236,244,0.08)] pt-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-data text-[10px] uppercase tracking-[0.16em] text-[#6E7687]">
            Recent live swaps
          </span>
          {pipItems.length > 0 ? (
            <div
              className="flex h-6 items-center gap-1"
              role="img"
              aria-label={`Last ${pipItems.length} live swap arrivals`}
            >
              {pipItems.map((ev) => {
                const isBuy = ev.trade.kind === "BUY";
                const isSell = ev.trade.kind === "SELL";
                const usd = Math.max(10, ev.trade.usdValue ?? 50);
                const heightPx = Math.max(
                  6,
                  Math.min(18, Math.round(4 + Math.log10(usd) * 3)),
                );
                const title = `${ev.trade.kind} · ${compactFmt.format(ev.trade.pythAmount)} PYTH (${formatCompactUsd(ev.trade.usdValue)}) on ${ev.trade.dex} via ${ev.trade.router}`;

                if (ev.isWhale) {
                  return (
                    <span
                      key={ev.id}
                      title={title}
                      className="inline-flex h-5 w-2.5 items-center justify-center"
                    >
                      <span
                        className={`h-2 w-2 rotate-45 rounded-[1px] ${
                          isBuy
                            ? "bg-[#E6B85C] ring-1 ring-[#4FD1C5]/70"
                            : isSell
                              ? "bg-[#E6B85C] ring-1 ring-[#FB7185]/70"
                              : "bg-[#E6B85C]"
                        }`}
                      />
                    </span>
                  );
                }

                if (isBuy) {
                  return (
                    <span
                      key={ev.id}
                      title={title}
                      className="inline-flex h-5 w-1.5 items-end"
                    >
                      <span
                        className="w-full rounded-t-sm bg-[#4FD1C5]/85"
                        style={{ height: `${heightPx}px` }}
                      />
                    </span>
                  );
                }

                if (isSell) {
                  return (
                    <span
                      key={ev.id}
                      title={title}
                      className="inline-flex h-5 w-1.5 items-start"
                    >
                      <span
                        className="w-full rounded-b-sm bg-[#FB7185]/85"
                        style={{ height: `${heightPx}px` }}
                      />
                    </span>
                  );
                }

                return (
                  <span
                    key={ev.id}
                    title={title}
                    className="inline-flex h-5 w-1.5 items-center justify-center"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#94A3B8]/70" />
                  </span>
                );
              })}
            </div>
          ) : (
            <span className="font-data text-[11px] text-[#6E7687]">
              Awaiting live swaps…
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 font-data text-[11px] text-[#A6ADBC]">
          <span>
            Session:{" "}
            <span className="tabular-nums text-[#F3F1EC]">
              {countFmt.format(sessionCount)} live
            </span>
          </span>
          {sessionCount > 0 && (
            <span
              className={`tabular-nums font-medium ${
                sessionDeltaPyth > 0
                  ? "text-[#4FD1C5]"
                  : sessionDeltaPyth < 0
                    ? "text-[#FB7185]"
                    : "text-[#A6ADBC]"
              }`}
            >
              {formatSignedCompactPyth(sessionDeltaPyth)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
