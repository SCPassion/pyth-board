import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";

const useQueryMock = vi.hoisted(() => vi.fn());

vi.mock("convex/react", () => ({
  useQuery: useQueryMock,
}));

vi.mock("@/components/price-feeds-panel", () => ({
  PriceFeedsPanel: () => <div data-testid="price-feeds-panel" />,
}));

vi.mock("@/components/reserve-pyth-bought-chart", () => ({
  ReservePythBoughtChart: () => <div data-testid="reserve-buybacks-chart" />,
}));

vi.mock("@/components/revenue-trend-chart", () => ({
  RevenueTrendChart: () => <div data-testid="revenue-trend-chart" />,
}));

vi.mock("@/components/activity/trading-activity-overview", () => ({
  TradingActivityOverview: () => <div data-testid="trading-activity-overview" />,
}));

import { EntropyDashboardOverview } from "../components/entropy/entropy-dashboard-overview";
import { DashboardProtocolCharts } from "../components/dashboard-protocol-charts";
import type { EntropySummaryResponse } from "../components/entropy/types";

function makeSummary(
  overrides: Partial<EntropySummaryResponse> = {},
): EntropySummaryResponse {
  const baseMetrics = {
    requests: 0,
    fulfilled: 0,
    callbackFailed: 0,
    unfulfilled: 0,
    totalFeesUsd: 0,
    daoRevenueUsd: 0,
    providerFeesUsd: 0,
    avgLatencySeconds: null,
    byVersion: {},
  };

  return {
    window: "24h",
    computedAt: 1_798_200_000_000,
    trackedSince: 1_798_162_318_757,
    tapeMode: "lean",
    totals: {
      ...baseMetrics,
      requests: 1200,
      fulfilled: 1190,
      callbackFailed: 10,
      totalFeesUsd: 24.5,
      daoRevenueUsd: 16.4,
      providerFeesUsd: 8.1,
      avgLatencySeconds: 2.1,
      pending: 0,
      fulfillmentRate: 1,
      callbackSuccessRate: 1190 / 1200,
      activeChains: 10,
      uniqueConsumers: 18,
      allTimeOnChainRequests: 4_100_691,
      allTimeOnChainRequestsAllChains: 4_100_691,
      totalAccruedPythFeesUsd: 2_006.12,
      totalAccruedProviderFeesUsd: 16_226.9,
      byVersion: { v2: 1200 },
    },
    series: [
      {
        timestamp: 1_798_192_800_000,
        ...baseMetrics,
        requests: 500,
        fulfilled: 495,
        callbackFailed: 5,
        totalFeesUsd: 10.2,
        daoRevenueUsd: 6.8,
        providerFeesUsd: 3.4,
        byVersion: { v2: 500 },
        byChain: {},
      },
      {
        timestamp: 1_798_196_400_000,
        ...baseMetrics,
        requests: 700,
        fulfilled: 695,
        callbackFailed: 5,
        totalFeesUsd: 14.3,
        daoRevenueUsd: 9.6,
        providerFeesUsd: 4.7,
        byVersion: { v2: 700 },
        byChain: {},
      },
    ],
    chains: [
      {
        ...baseMetrics,
        chainId: 33139,
        slug: "apechain",
        name: "ApeChain",
        nativeSymbol: "APE",
        tier: 1,
        active: true,
        status: "active",
        deprecated: false,
        pending: 0,
        totalFeesNative: 0,
        daoRevenueNative: 0,
        requests: 800,
        onChainSequenceNumber: 2_318_241,
        trackedSince: 1_798_162_318_757,
        lastSyncedAt: 1_798_199_000_000,
        lastSyncedBlock: 58_400_000,
        lastError: null,
        upgradeDetectedAt: null,
        latestImplementation: null,
        sequenceGapDetected: false,
        explorerBaseUrl: "https://apescan.io",
        entropyExplorerChainName: "apechain",
      },
      {
        ...baseMetrics,
        chainId: 8453,
        slug: "base",
        name: "Base",
        nativeSymbol: "ETH",
        tier: 1,
        active: true,
        status: "active",
        deprecated: false,
        pending: 0,
        totalFeesNative: 0,
        daoRevenueNative: 0,
        requests: 400,
        onChainSequenceNumber: 617_881,
        trackedSince: 1_798_162_318_757,
        lastSyncedAt: 1_798_199_000_000,
        lastSyncedBlock: 74_860_000,
        lastError: null,
        upgradeDetectedAt: null,
        latestImplementation: null,
        sequenceGapDetected: false,
        explorerBaseUrl: "https://basescan.org",
        entropyExplorerChainName: "base",
      },
    ],
    topConsumers: [],
    ...overrides,
  };
}

describe("EntropyDashboardOverview & DashboardProtocolCharts", () => {
  beforeEach(() => {
    useQueryMock.mockReset();
  });

  it("renders a loading placeholder while summary is undefined", () => {
    useQueryMock.mockReturnValue(undefined);

    const html = renderToStaticMarkup(<EntropyDashboardOverview />);

    expect(html).toContain("Pyth Entropy");
    expect(html).toContain("Beta");
    expect(html).toContain("Loading Pyth Entropy…");
  });

  it("renders populated 24h KPIs, chain share, lifetime context, and chart legend", () => {
    useQueryMock.mockReturnValue(makeSummary());

    const html = renderToStaticMarkup(<EntropyDashboardOverview />);

    expect(html).toContain("Tracked requests (24h)");
    expect(html).toContain("1,200");
    expect(html).toContain("99.2% callback success");
    expect(html).toContain("$24.50 fees · $16.40 DAO");
    expect(html).toContain("24h chain share");
    expect(html).toContain("ApeChain");
    expect(html).toContain("Base");
    expect(html).toContain("All-time (2 tracked chains): 4,100,691");
    expect(html).toContain("Unwithdrawn DAO: $2,006.12");
    expect(html).toContain("Hourly requests · UTC");
    expect(html).toContain("Cumulative");
  });

  it("falls back to All-time chain share when 24h has no requests", () => {
    const idleSummary = makeSummary();
    idleSummary.totals.requests = 0;
    idleSummary.totals.fulfilled = 0;
    idleSummary.totals.callbackFailed = 0;
    idleSummary.totals.totalFeesUsd = 0;
    idleSummary.totals.daoRevenueUsd = 0;
    idleSummary.totals.callbackSuccessRate = null;
    idleSummary.series = [];
    idleSummary.chains = idleSummary.chains.map((c) => ({ ...c, requests: 0 }));

    useQueryMock.mockReturnValue(idleSummary);

    const html = renderToStaticMarkup(<EntropyDashboardOverview />);

    expect(html).toContain("No indexed Entropy requests in the last 24 hours.");
    expect(html).toContain("Tracked chains · All-time share");
    expect(html).toContain("4,100,691");
    expect(html).toContain("Live-forward index");
  });

  it("includes the full-width Pyth Entropy card in DashboardProtocolCharts linking to /entropy", () => {
    useQueryMock.mockImplementation((fn: unknown) => {
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      if (name === "pythEntropy:getSummary") {
        return makeSummary();
      }
      if (name === "pythPro:listReports") {
        return [];
      }
      return undefined;
    });

    const html = renderToStaticMarkup(<DashboardProtocolCharts />);

    expect(html).toContain("lg:col-span-2");
    expect(html).toContain('aria-label="Pyth Entropy"');
    expect(html).toContain('href="/entropy"');
    expect(html).toContain("Explore Pyth Entropy");
  });
});
