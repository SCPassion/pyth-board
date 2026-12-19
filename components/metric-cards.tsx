"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { PriceChange, PythPriceHistoryPoint } from "@/lib/pyth-price-history";
import { formatUsdPriceTick } from "@/lib/price-format";
import { useWalletInfosStore } from "@/store/store";
import { TrendingDown, TrendingUp, PieChart as PieChartIcon } from "lucide-react";
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";

type MetricCardsProps = {
  pythPrice: number | null;
  totalStaked: number | null;
  priceHistory: PythPriceHistoryPoint[];
  isRateLimited: boolean;
  priceChange: PriceChange | null;
};

export function MetricCards({
  pythPrice,
  totalStaked,
  priceHistory,
  isRateLimited,
  priceChange,
}: MetricCardsProps) {
  const isPriceUp = (priceChange?.changePct ?? 0) >= 0;
  const PriceTrendIcon = isPriceUp ? TrendingUp : TrendingDown;
  const wallets = useWalletInfosStore((state) => state.wallets);
  // With no wallets the dashboard shows an add-wallet prompt instead, so the
  // empty distribution card would only repeat it.
  const hasWallets = wallets.length > 0;

  const walletData = wallets.map((wallet) => ({
    name: wallet.name,
    value: wallet.stakingInfo?.kind === "governance" ? wallet.stakingInfo.totalStakedPyth : 0,
    percentage:
      totalStaked !== null && totalStaked > 0
        ? (((wallet.stakingInfo?.totalStakedPyth as number) / totalStaked) * 100)
            .toFixed(1)
        : "0.0",
  }));

  const WALLET_DONUT_PALETTE = [
    "#E6B85C",
    "#4FD1C5",
    "#F3F1EC",
    "#94A3B8",
    "#F5D58E",
    "#8CE6DD",
    "#FB7185",
    "#6E7687",
  ];

  const walletColors = walletData.map(
    (_, index) => WALLET_DONUT_PALETTE[index % WALLET_DONUT_PALETTE.length]
  );

  const dayLow =
    priceHistory.length > 0
      ? Math.min(...priceHistory.map((point) => point.price))
      : null;
  const dayHigh =
    priceHistory.length > 0
      ? Math.max(...priceHistory.map((point) => point.price))
      : null;
  const yAxisPadding =
    dayLow !== null && dayHigh !== null
      ? Math.max((dayHigh - dayLow) * 0.18, 0.0005)
      : 0.001;
  const yAxisMin = dayLow !== null ? Math.max(dayLow - yAxisPadding, 0) : 0;
  const yAxisMax = dayHigh !== null ? dayHigh + yAxisPadding : "auto";

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className={`group rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-colors hover:border-[rgba(232,236,244,0.16)] sm:col-span-2 ${hasWallets ? "" : "lg:col-span-3"}`}>
          <CardContent className="space-y-5 p-6 sm:p-7">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#1B202A] ring-1 ring-[#4FD1C5]/25">
                  <TrendingUp className="h-4 w-4 text-[#4FD1C5]" />
                </div>
                <p className="font-data text-xs font-semibold uppercase tracking-[0.22em] text-[#A6ADBC]">
                  Pyth Price
                </p>
              </div>
              <Badge
                variant="outline"
                className="inline-flex items-center gap-1.5 rounded-xl border-[#4FD1C5]/25 bg-[#1B202A] px-3 py-1 font-data text-[11px] uppercase tracking-[0.14em] text-[#8CE6DD]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#4FD1C5]" aria-hidden />
                Live
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="font-data text-3xl font-medium tabular-nums text-[#F3F1EC] sm:text-4xl">
                ${pythPrice ? pythPrice.toFixed(4) : "..."} USD
              </p>
              {priceChange ? (
                <span
                  className={`font-data inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs tabular-nums ring-1 ${
                    isPriceUp
                      ? "bg-[#4FD1C5]/12 text-[#8CE6DD] ring-[#4FD1C5]/25"
                      : "bg-[#FB7185]/12 text-[#FDA4AF] ring-[#FB7185]/25"
                  }`}
                  title={`From $${priceChange.startPrice.toFixed(4)} 24 hours ago`}
                >
                  <PriceTrendIcon className="h-3.5 w-3.5" aria-hidden />
                  {isPriceUp ? "+" : ""}
                  {priceChange.changePct.toFixed(2)}%
                  <span className="text-[#6E7687]">24h</span>
                </span>
              ) : null}
            </div>

            <div className="space-y-4">
              <div className="h-40 rounded-[24px] bg-[#0D1014]/70 px-3 py-4 ring-1 ring-[rgba(232,236,244,0.08)] sm:h-44">
                {priceHistory.length > 1 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={priceHistory}
                      margin={{ top: 4, right: 6, left: 6, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient
                          id="pyth-price-gradient"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="5%"
                            stopColor="#4FD1C5"
                            stopOpacity={0.32}
                          />
                          <stop
                            offset="95%"
                            stopColor="#4FD1C5"
                            stopOpacity={0.02}
                          />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        vertical={false}
                        stroke="rgba(232,236,244,0.08)"
                      />
                      <XAxis dataKey="label" hide axisLine={false} tickLine={false} />
                      <YAxis
                        domain={[yAxisMin, yAxisMax]}
                        axisLine={false}
                        tickLine={false}
                        width={60}
                        tick={{ fill: "#94A3B8", fontSize: 10 }}
                        tickFormatter={(value: number) =>
                          formatUsdPriceTick(value)
                        }
                      />
                      <Tooltip
                        cursor={{ stroke: "rgba(232,236,244,0.16)", strokeDasharray: "3 3" }}
                        labelFormatter={(value, payload) =>
                          payload?.[0]?.payload?.tooltipLabel || value
                        }
                        formatter={(value: number) => [
                          `$${value.toFixed(4)}`,
                          "PYTH",
                        ]}
                        contentStyle={{
                          border: "1px solid rgba(232,236,244,0.14)",
                          borderRadius: "0.75rem",
                          backgroundColor: "#1B202A",
                          color: "#F3F1EC",
                          boxShadow: "0 16px 40px rgba(4,6,10,0.45)",
                        }}
                        itemStyle={{ color: "#8CE6DD" }}
                        labelStyle={{ color: "#A6ADBC" }}
                      />
                      <Area
                        type="monotone"
                        dataKey="price"
                        stroke="#4FD1C5"
                        strokeWidth={2}
                        fill="url(#pyth-price-gradient)"
                        fillOpacity={1}
                        dot={false}
                        activeDot={{
                          r: 4,
                          fill: "#4FD1C5",
                          stroke: "#151921",
                          strokeWidth: 2,
                        }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-[rgba(232,236,244,0.12)] bg-[#101318]/60 px-4 text-center text-xs text-[#A6ADBC]">
                    {isRateLimited
                      ? "Price data is being rate-limited right now. Please refresh again later."
                      : "Loading 24h price curve..."}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] text-[#6E7687]">
                <span>Past 24 hours</span>
                <span className="font-data tabular-nums text-[#A6ADBC]">
                  Low {dayLow !== null ? `$${dayLow.toFixed(4)}` : "..."} / High{" "}
                  {dayHigh !== null ? `$${dayHigh.toFixed(4)}` : "..."}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {hasWallets ? (
        <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-colors hover:border-[rgba(232,236,244,0.16)]">
          <CardContent className="space-y-4 p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#1B202A] ring-1 ring-[#E6B85C]/25">
                  <PieChartIcon className="h-4 w-4 text-[#E6B85C]" />
                </div>
                <p className="font-data text-xs font-semibold uppercase tracking-[0.18em] text-[#A6ADBC]">
                  Wallet Distribution
                </p>
              </div>
              <Badge
                variant="outline"
                className="rounded-xl border-[rgba(232,236,244,0.10)] bg-[#1B202A] px-3 py-1 font-data text-[11px] tabular-nums text-[#A6ADBC]"
              >
                {wallets.length} Total
              </Badge>
            </div>

            <p className="font-data text-3xl font-medium tabular-nums text-[#F3F1EC]">
              {wallets.length === 0 ? "No wallets tracked" : `${wallets.length} Wallet${wallets.length === 1 ? "" : "s"}`}
            </p>

            <div className="flex h-28 items-center justify-center rounded-[22px] bg-[#0D1014]/70 ring-1 ring-[rgba(232,236,244,0.08)] sm:h-32">
              {wallets.length > 0 && totalStaked !== null && totalStaked > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip
                      formatter={(value: number, name: string) => [
                        `${value.toLocaleString("en-US", { maximumFractionDigits: 0 })} PYTH`,
                        name,
                      ]}
                      contentStyle={{
                        border: "1px solid rgba(232,236,244,0.14)",
                        borderRadius: "0.75rem",
                        backgroundColor: "#1B202A",
                        color: "#F3F1EC",
                        fontSize: "12px",
                      }}
                      itemStyle={{ color: "#F3F1EC" }}
                    />
                    <Pie
                      data={walletData}
                      cx="50%"
                      cy="50%"
                      innerRadius={22}
                      outerRadius={42}
                      paddingAngle={2}
                      stroke="none"
                      dataKey="value"
                    >
                      {walletData.map((_, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={walletColors[index % walletColors.length]}
                        />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <p className="px-4 text-center text-sm text-[#A6ADBC]">
                  {wallets.length === 0 ? "Add a wallet to see your governance stake distribution." : totalStaked === null ? "Governance balances are unavailable. Refresh your wallets to see the distribution." : "No PYTH allocated to governance staking."}
                </p>
              )}
            </div>

            {wallets.length > 0 && totalStaked !== null && totalStaked > 0 ? (
              <div className="flex flex-wrap justify-center gap-x-2 gap-y-1.5 sm:gap-x-2.5">
                {walletData.map((wallet, index) => (
                  <div
                    key={wallet.name}
                    className="flex items-center gap-1.5 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] px-2.5 py-1 text-xs text-[#A6ADBC]"
                  >
                    <div
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          walletColors[index % walletColors.length],
                      }}
                    />
                    <span className="max-w-[8rem] truncate text-[#A6ADBC]">
                      {wallet.name}
                    </span>
                    <span className="font-data font-medium tabular-nums text-[#F3F1EC]">
                      {wallet.percentage}%
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>
        ) : null}
    </div>
  );
}
