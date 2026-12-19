import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";

const useQueryMock = vi.hoisted(() => vi.fn());
const usePaginatedQueryMock = vi.hoisted(() => vi.fn());

vi.mock("convex/react", () => ({
  useQuery: useQueryMock,
  usePaginatedQuery: usePaginatedQueryMock,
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

import {
  buildActivityOverviewModel,
  computeSymmetricAxis,
  snapActivityWindowEnd,
  type TradingOverviewBucket,
  type TradingOverviewInput,
} from "../../lib/trading/overview-summary";
import { TradingActivityOverview } from "../../components/activity/trading-activity-overview";
import { DashboardProtocolCharts } from "../../components/dashboard-protocol-charts";

function makeBucket(
  overrides: Partial<TradingOverviewBucket> = {},
): TradingOverviewBucket {
  return {
    buyPyth: 0,
    sellPyth: 0,
    arbPyth: 0,
    intermediatePyth: 0,
    buyUsd: 0,
    sellUsd: 0,
    arbUsd: 0,
    intermediateUsd: 0,
    buyCount: 0,
    sellCount: 0,
    arbCount: 0,
    intermediateCount: 0,
    ...overrides,
  };
}

function makeOverview(
  overrides: Partial<TradingOverviewInput> = {},
): TradingOverviewInput {
  return {
    granularity: "1h",
    summary: {
      ...makeBucket({
        buyPyth: 75_000,
        sellPyth: 25_000,
        arbPyth: 10_000,
        intermediatePyth: 5_000,
        buyUsd: 9_000,
        sellUsd: 3_000,
        arbUsd: 1_200,
        intermediateUsd: 600,
        buyCount: 30,
        sellCount: 12,
        arbCount: 4,
        intermediateCount: 2,
      }),
      netPyth: 50_000,
    },
    series: [
      {
        time: 1_750_096_400_000,
        ...makeBucket({
          buyPyth: 30_000,
          sellPyth: 10_000,
          buyUsd: 3_600,
          sellUsd: 1_200,
          buyCount: 10,
          sellCount: 4,
        }),
      },
      {
        time: 1_750_100_000_000,
        ...makeBucket({
          buyPyth: 45_000,
          sellPyth: 15_000,
          buyUsd: 5_400,
          sellUsd: 1_800,
          buyCount: 20,
          sellCount: 8,
        }),
      },
    ],
    ...overrides,
  };
}

describe("snapActivityWindowEnd", () => {
  it("snaps timestamps up to 5-minute boundaries and leaves exact multiples unchanged", () => {
    const exact = 1_750_100_100_000; // divisible by 300_000
    expect(exact % 300_000).toBe(0);
    expect(snapActivityWindowEnd(exact)).toBe(exact);
    expect(snapActivityWindowEnd(exact + 1)).toBe(exact + 300_000);
    expect(snapActivityWindowEnd(exact + 299_999)).toBe(exact + 300_000);
  });
});

describe("computeSymmetricAxis & buildActivityOverviewModel", () => {
  it("computes directional totals, pressure split, cumulative net, and symmetric bounds", () => {
    const model = buildActivityOverviewModel(makeOverview());

    expect(model.directionalUsd).toBe(12_000);
    expect(model.directionalCount).toBe(42);
    expect(model.nonDirectionalCount).toBe(6);
    expect(model.netPyth).toBe(50_000);
    expect(model.netUsd).toBe(6_000);
    expect(model.hasDirectionalFlow).toBe(true);
    expect(model.buyPressurePct).toBeCloseTo(75);
    expect(model.sellPressurePct).toBeCloseTo(25);

    expect(model.series).toEqual([
      {
        time: 1_750_096_400_000,
        buy: 30_000,
        sell: -10_000,
        periodNet: 20_000,
        cumulativeNet: 20_000,
      },
      {
        time: 1_750_100_000_000,
        buy: 45_000,
        sell: -15_000,
        periodNet: 30_000,
        cumulativeNet: 50_000,
      },
    ]);

    expect(model.flowAxis.domain[0]).toBe(-model.flowAxis.domain[1]);
    expect(model.flowAxis.domain[1]).toBeGreaterThanOrEqual(45_000 * 1.12);
    expect(model.flowAxis.ticks[2]).toBe(0);

    expect(model.cumAxis.domain[0]).toBe(-model.cumAxis.domain[1]);
    expect(model.cumAxis.domain[1]).toBeGreaterThanOrEqual(50_000 * 1.15);
    expect(model.cumAxis.ticks[2]).toBe(0);
  });

  it("handles zero/empty trade windows gracefully with fallback symmetric axes", () => {
    const emptyModel = buildActivityOverviewModel({
      granularity: "1h",
      summary: { ...makeBucket(), netPyth: 0 },
      series: [],
    });

    expect(emptyModel.directionalUsd).toBe(0);
    expect(emptyModel.directionalCount).toBe(0);
    expect(emptyModel.hasDirectionalFlow).toBe(false);
    expect(emptyModel.buyPressurePct).toBe(0);
    expect(emptyModel.sellPressurePct).toBe(0);
    expect(emptyModel.series).toEqual([]);
    expect(emptyModel.flowAxis).toEqual({
      domain: [-1, 1],
      ticks: [-1, -0.5, 0, 0.5, 1],
    });
    expect(emptyModel.cumAxis).toEqual({
      domain: [-1, 1],
      ticks: [-1, -0.5, 0, 0.5, 1],
    });
    expect(computeSymmetricAxis(Number.NaN, 1.12)).toEqual({
      domain: [-1, 1],
      ticks: [-1, -0.5, 0, 0.5, 1],
    });
  });
});

describe("TradingActivityOverview & DashboardProtocolCharts", () => {
  beforeEach(() => {
    useQueryMock.mockReset();
    usePaginatedQueryMock.mockReset();
  });

  it("renders loading state when overview query is undefined", () => {
    useQueryMock.mockReturnValue(undefined);

    const html = renderToStaticMarkup(<TradingActivityOverview />);

    expect(html).toContain("Trading activity");
    expect(html).not.toContain("Beta");
    expect(html).toContain("Loading trading activity…");
    expect(html).toContain("—");
  });

  it("renders empty state when no swaps occurred in the last 24 hours", () => {
    useQueryMock.mockReturnValue({
      granularity: "1h",
      truncated: false,
      summary: { ...makeBucket(), netPyth: 0 },
      series: [],
    });

    const html = renderToStaticMarkup(<TradingActivityOverview />);

    expect(html).toContain("No indexed DEX swaps in the last 24 hours.");
    expect(html).toContain("0% Buy");
    expect(html).toContain("0% Sell");
    expect(html).toContain("$0");
    expect(html).toContain("0 swaps");
  });

  it("renders populated 24h KPIs, pressure bar, chart caption, and queries pythTrading:overview", () => {
    useQueryMock.mockReturnValue({
      ...makeOverview(),
      truncated: false,
    });

    const html = renderToStaticMarkup(<TradingActivityOverview />);

    expect(useQueryMock).toHaveBeenCalledTimes(1);
    const [fnRef, args] = useQueryMock.mock.calls[0];
    expect(getFunctionName(fnRef)).toBe("pythTrading:overview");
    expect(args).toMatchObject({ window: "24h" });
    expect(typeof args.to).toBe("number");
    expect(args.to % 300_000).toBe(0);

    expect(html).toContain("Trading activity");
    expect(html).not.toContain("Beta");
    expect(html).toContain("$12K");
    expect(html).toContain("+50K PYTH net");
    expect(html).toContain("42 swaps");
    expect(html).toContain("75.0% Buy · 75K");
    expect(html).toContain("25K · 25.0% Sell");
    expect(html).toContain("Hourly PYTH flow · UTC");
  });

  it("includes the Trading activity card in DashboardProtocolCharts linking to /activity", () => {
    useQueryMock.mockImplementation((fn: unknown) => {
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      if (name === "pythTrading:overview") {
        return {
          ...makeOverview(),
          truncated: false,
        };
      }
      if (name === "pythPro:listReports") {
        return [];
      }
      return undefined;
    });

    const html = renderToStaticMarkup(<DashboardProtocolCharts />);

    expect(html).toContain("lg:grid-cols-2");
    expect(html).toContain('aria-label="Trading activity"');
    expect(html).toContain('href="/activity"');
    expect(html).toContain("Explore trading activity");
  });
});
