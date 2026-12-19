"use client";

import { useEffect, useState } from "react";
import { getRealtimePrices, type PriceData } from "@/action/priceActions";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import Image from "next/image";

export function PriceTicker() {
  const [prices, setPrices] = useState<{
    sol: PriceData;
    pyth: PriceData;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchPrices = async () => {
    try {
      setLoading(true);
      const data = await getRealtimePrices();
      setPrices(data);
    } catch (error) {
      console.error("Error fetching prices:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPrices();
    // Refresh prices every 30 seconds
    const interval = setInterval(fetchPrices, 30000);
    return () => clearInterval(interval);
  }, []);

  if (loading && !prices) {
    return (
      <div className="flex items-center gap-2 sm:gap-3">
        <div className="h-8 w-28 animate-pulse rounded-xl bg-[rgba(232,236,244,0.06)]" />
        <div className="h-8 w-28 animate-pulse rounded-xl bg-[rgba(232,236,244,0.06)]" />
      </div>
    );
  }

  if (!prices) return null;

  const formatPrice = (price: number) => {
    if (price === 0) return "N/A";
    if (price < 0.01) return price.toFixed(4);
    if (price < 1) return price.toFixed(3);
    return price.toFixed(2);
  };

  const formatChange = (change: number) => {
    const sign = change >= 0 ? "+" : "";
    return `${sign}${change.toFixed(2)}%`;
  };

  const PriceItem = ({ data, icon }: { data: PriceData; icon: string }) => {
    const isPositive = data.change24h > 0;
    const isNegative = data.change24h < 0;
    const changeColor = isPositive
      ? "text-[#4FD1C5]"
      : isNegative
      ? "text-[#FB7185]"
      : "text-[#A6ADBC]";

    return (
      <div className="flex items-center gap-2 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#151921] px-3 py-1.5 transition-colors hover:border-[rgba(232,236,244,0.16)]">
        <div className="flex h-5 w-5 flex-shrink-0 items-center justify-center">
          <Image
            src={icon}
            alt={data.symbol}
            width={20}
            height={20}
            className="h-5 w-5 rounded-full"
          />
        </div>
        <div className="font-data flex items-center gap-2 tabular-nums">
          <span className="text-xs font-medium text-[#A6ADBC]">
            ${data.symbol}
          </span>
          <span className="text-sm font-semibold text-[#F3F1EC]">
            ${formatPrice(data.price)}
          </span>
          <div className={`flex items-center gap-1 ${changeColor}`}>
            {isPositive && <TrendingUp className="h-3 w-3" />}
            {isNegative && <TrendingDown className="h-3 w-3" />}
            {!isPositive && !isNegative && <Minus className="h-3 w-3" />}
            <span className="text-xs font-medium">
              {formatChange(data.change24h)}
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <PriceItem data={prices.sol} icon="/sol.webp" />
      <PriceItem data={prices.pyth} icon="/pyth.svg" />
    </div>
  );
}

