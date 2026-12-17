import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";
import {
  TraderFilterBanner,
  TraderFilterToggleButton,
  toggleTraderSelection,
} from "../../components/activity/trader-filter-controls";
import { TradingActivityDashboard } from "../../components/activity/trading-activity-dashboard";
import {
  MaybeTokenIcon,
  resolveTokenSymbol,
} from "../../components/token-icon";
import { resolveTradeCounterSymbol } from "../../lib/trading/token-display";

const useQueryMock = vi.hoisted(() => vi.fn());
const usePaginatedQueryMock = vi.hoisted(() => vi.fn());
const useMutationMock = vi.hoisted(() => vi.fn());

vi.mock("convex/react", () => ({
  useQuery: useQueryMock,
  usePaginatedQuery: usePaginatedQueryMock,
  useMutation: useMutationMock,
}));

const walletA = "5yF2w9W1v2h7g4m3k8p9q1r2s3t4u5v6w7x8y9z1A2B3";
const walletB = "9xK1m2n3p4q5r6s7t8u9v1w2x3y4z5A6B7C8D9E1F2G3";

describe("toggleTraderSelection", () => {
  it("selects a trader, toggles off when clicking the same trader, switches traders, and trims whitespace", () => {
    expect(toggleTraderSelection("", `  ${walletA}  `)).toBe(walletA);
    expect(toggleTraderSelection(walletA, walletA)).toBe("");
    expect(toggleTraderSelection(` ${walletA}`, `${walletA} `)).toBe("");
    expect(toggleTraderSelection(walletA, `  ${walletB} `)).toBe(walletB);
    expect(toggleTraderSelection(walletA, "   ")).toBe("");
  });
});

describe("TraderFilterToggleButton", () => {
  it("renders inactive and active states with appropriate accessibility attributes", () => {
    const inactiveHtml = renderToStaticMarkup(
      <TraderFilterToggleButton
        trader={walletA}
        isActive={false}
        onToggle={() => {}}
      />,
    );
    expect(inactiveHtml).toContain('aria-pressed="false"');
    expect(inactiveHtml).toContain(
      `aria-label="Filter transactions by ${walletA}"`,
    );
    expect(inactiveHtml).toContain(
      `title="View all transactions for ${walletA}"`,
    );
    expect(inactiveHtml).toContain("lucide-history");

    const activeHtml = renderToStaticMarkup(
      <TraderFilterToggleButton
        trader={walletA}
        isActive
        onToggle={() => {}}
      />,
    );
    expect(activeHtml).toContain('aria-pressed="true"');
    expect(activeHtml).toContain(
      `aria-label="Clear trader filter for ${walletA}"`,
    );
    expect(activeHtml).toContain(`title="Clear trader filter (${walletA})"`);
    expect(activeHtml).toContain("lucide-x");
  });
});

describe("TraderFilterBanner", () => {
  it("renders active trader chip, count with/without '+', and conditional secondary reset button", () => {
    const htmlWithMore = renderToStaticMarkup(
      <TraderFilterBanner
        trader={walletA}
        displayAddress="5yF2w…A2B3"
        loadedCount={20}
        isLoadingFirstPage={false}
        hasMore
        hasOtherFilters={false}
        onClearTrader={() => {}}
        onClearOtherFilters={() => {}}
        onViewAllTransactions={() => {}}
      />,
    );
    expect(htmlWithMore).toContain("Trader:");
    expect(htmlWithMore).toContain("5yF2w…A2B3");
    expect(htmlWithMore).toContain(`title="${walletA}"`);
    expect(htmlWithMore).toContain('aria-label="Clear trader filter"');
    expect(htmlWithMore).toContain("Showing 20+ transactions");
    expect(htmlWithMore).toContain("View all transactions");
    expect(htmlWithMore).not.toContain("Show all for this trader");

    const htmlSingleWithOtherFilters = renderToStaticMarkup(
      <TraderFilterBanner
        trader={walletA}
        displayAddress="5yF2w…A2B3"
        loadedCount={1}
        isLoadingFirstPage={false}
        hasMore={false}
        hasOtherFilters
        onClearTrader={() => {}}
        onClearOtherFilters={() => {}}
        onViewAllTransactions={() => {}}
      />,
    );
    expect(htmlSingleWithOtherFilters).toContain("Showing 1 transaction");
    expect(htmlSingleWithOtherFilters).toContain("Show all for this trader");

    const htmlLoading = renderToStaticMarkup(
      <TraderFilterBanner
        trader={walletA}
        displayAddress="5yF2w…A2B3"
        loadedCount={0}
        isLoadingFirstPage
        hasMore={false}
        hasOtherFilters={false}
        onClearTrader={() => {}}
        onClearOtherFilters={() => {}}
        onViewAllTransactions={() => {}}
      />,
    );
    expect(htmlLoading).toContain("Loading trader transactions…");
  });
});

describe("TradingActivityDashboard trader filter integration", () => {
  beforeEach(() => {
    useQueryMock.mockReset();
    usePaginatedQueryMock.mockReset();
    useMutationMock.mockReset();
    useMutationMock.mockReturnValue(vi.fn());

    useQueryMock.mockImplementation((fn: unknown) => {
      const name = getFunctionName(fn as Parameters<typeof getFunctionName>[0]);
      if (name === "pythTrading:status") {
        return {
          state: {
            trackedPoolCount: 2,
            totalTradesStored: 12,
            trackingSince: 1_750_000_000_000,
            lastSyncAt: 1_750_100_000_000,
            lastSyncStatus: "ok",
            lastSyncError: null,
            lastWebhookReceivedAt: 1_750_100_000_000,
            latestPriceUsd: 0.12,
            lastTradeAt: 1_750_100_000_000,
          },
          pools: [],
        };
      }
      if (name === "pythTrading:dashboardSummary") {
        return {
          overview: {
            granularity: "1h",
            truncated: false,
            series: [],
            summary: {
              buyPyth: 100,
              sellPyth: 50,
              netPyth: 50,
              buyUsd: 12,
              sellUsd: 6,
              arbPyth: 0,
              arbUsd: 0,
              intermediatePyth: 0,
              intermediateUsd: 0,
              buyCount: 1,
              sellCount: 1,
              arbCount: 0,
              intermediateCount: 0,
            },
          },
          breakdown: {
            tradersExact: true,
            venuesExact: true,
            truncated: false,
            buyers: [
              {
                trader: walletA,
                buyPyth: 100,
                sellPyth: 0,
                netPyth: 100,
                usdVolume: 12,
                tradeCount: 1,
              },
            ],
            sellers: [],
            venues: [],
            routers: [],
          },
        };
      }
      return undefined;
    });

    usePaginatedQueryMock.mockReturnValue({
      results: [
        {
          _id: "trade-1",
          signature: "Sig1234567890",
          slot: 123456,
          blockTime: 1_750_100_000_000,
          kind: "BUY",
          pythAmountRaw: "100000000",
          pythAmount: 100,
          counterMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          counterSymbol: "USDC",
          counterAmountRaw: "12000000",
          counterAmount: 12,
          counterDecimals: 6,
          usdValue: 12,
          priceUsd: 0.12,
          trader: walletA,
          feePayer: walletA,
          dex: "Orca Whirlpool",
          router: "Direct",
          poolAddress: "Pool1234567890",
        },
      ],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
  });

  it("renders per-row trader filter buttons and Trader column filter action in the Live Trade Tape", () => {
    const html = renderToStaticMarkup(<TradingActivityDashboard />);

    expect(html).toContain(`aria-label="Filter transactions by ${walletA}"`);
    expect(html).toContain('aria-label="Focus wallet address filter"');
    expect(html).toContain(`title="View all transactions for ${walletA}"`);
    expect(html).toContain("5yF2w…A2B3");
  });

  it("renders monotonic Slot ticker, single top-strip Dev Test controls, GPU scaleX tug-of-war Pressure Bar, and Section 02 LiveRoutingConduit", () => {
    const html = renderToStaticMarkup(<TradingActivityDashboard />);

    expect(html).toContain("Slot");
    expect(html).toContain("#123,456");
    expect(html).toContain('aria-label="Top strip live simulator"');
    expect(html).toContain("Dev Test:");
    expect(html).toContain("+Buy");
    expect(html).toContain("+Sell");
    expect(html).not.toContain(">Stop</button>");
    expect(html).toContain("66.7% Buy");
    expect(html).toContain("33.3% Sell");
    expect(html).toContain("w-[3px]");
    expect(html).toContain("scaleX(");
    expect(html).toContain("Orca Whirlpool");
    expect(html).toContain("USDC");
    expect(html).toContain("PYTH");
    expect(html).toContain('alt="PYTH"');
    expect(html).toContain('alt="USDC"');
  });

  it("renders honest empty-window pagination UX when maximumRowsRead returns 0 matches with CanLoadMore, LoadingMore, and Exhausted", () => {
    usePaginatedQueryMock.mockReturnValue({
      results: [],
      status: "CanLoadMore",
      loadMore: vi.fn(),
    });
    const canLoadMoreHtml = renderToStaticMarkup(<TradingActivityDashboard />);
    expect(canLoadMoreHtml).toContain(
      "No matching trades in the latest scanned window.",
    );
    expect(canLoadMoreHtml).toContain("Search older trades");
    expect(canLoadMoreHtml).not.toContain("No matching trades found.");
    expect(canLoadMoreHtml).not.toContain("Load more trades");

    usePaginatedQueryMock.mockReturnValue({
      results: [],
      status: "LoadingMore",
      loadMore: vi.fn(),
    });
    const loadingMoreHtml = renderToStaticMarkup(<TradingActivityDashboard />);
    expect(loadingMoreHtml).toContain("Searching older trades…");
    expect(loadingMoreHtml).not.toContain("No matching trades found.");
    expect(loadingMoreHtml).not.toContain("Loading more trades…");

    usePaginatedQueryMock.mockReturnValue({
      results: [],
      status: "Exhausted",
      loadMore: vi.fn(),
    });
    const exhaustedHtml = renderToStaticMarkup(<TradingActivityDashboard />);
    expect(exhaustedHtml).toContain("No matching trades found.");
    expect(exhaustedHtml).not.toContain("Search older trades");
  });
});

describe("resolveTradeCounterSymbol", () => {
  it("resolves known and extra mints over legacy truncated symbols and preserves unknown tickers", () => {
    expect(
      resolveTradeCounterSymbol(
        "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
        "pump…9Dfn",
      ),
    ).toBe("PUMP");
    expect(
      resolveTradeCounterSymbol(
        "C98A4nkJXhpVZNAZdHUA95RpTF3T4whtQubL3YobiUX9",
        "C98A…iUX9",
      ),
    ).toBe("C98");
    expect(
      resolveTradeCounterSymbol(
        "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
        "JUP",
      ),
    ).toBe("JUP");
    expect(resolveTradeCounterSymbol("UnknownMint1111111", "MYTKN")).toBe(
      "MYTKN",
    );
    expect(resolveTradeCounterSymbol(null, null)).toBe("SOL");
  });
});

describe("resolveTokenSymbol & MaybeTokenIcon", () => {
  it("resolves supported symbols including WSOL and new starter tokens, and returns null for unknown tokens", () => {
    expect(resolveTokenSymbol("PYTH")).toBe("PYTH");
    expect(resolveTokenSymbol(" usdc ")).toBe("USDC");
    expect(resolveTokenSymbol("USDT")).toBe("USDT");
    expect(resolveTokenSymbol("SOL")).toBe("SOL");
    expect(resolveTokenSymbol("WSOL")).toBe("SOL");
    expect(resolveTokenSymbol("PUMP")).toBe("PUMP");
    expect(resolveTokenSymbol("C98")).toBe("C98");
    expect(resolveTokenSymbol("JUP")).toBe("JUP");
    expect(resolveTokenSymbol("BONK")).toBe("BONK");
    expect(resolveTokenSymbol("MYTKN")).toBeNull();
  });

  it("renders an image for supported tokens and optional monogram fallback for unsupported tokens", () => {
    expect(renderToStaticMarkup(<MaybeTokenIcon symbol="WSOL" />)).toContain(
      'alt="SOL"',
    );
    expect(renderToStaticMarkup(<MaybeTokenIcon symbol="PUMP" />)).toContain(
      'alt="PUMP"',
    );
    expect(renderToStaticMarkup(<MaybeTokenIcon symbol="MYTKN" />)).toBe("");
    const fallbackHtml = renderToStaticMarkup(
      <MaybeTokenIcon symbol="MYTKN" fallback />,
    );
    expect(fallbackHtml).toContain("MY");
    expect(fallbackHtml).toContain('title="MYTKN"');
    expect(
      renderToStaticMarkup(<MaybeTokenIcon symbol="Other" fallback />),
    ).toBe("");
  });
});
