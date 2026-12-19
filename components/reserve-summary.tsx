"use client";

import { Card, CardContent } from "@/components/ui/card";
import type { PythReserveSummary } from "@/types/pythTypes";
import { TrendingUp } from "lucide-react";
import Image from "next/image";

interface ReserveSummaryProps {
  reserveSummary: PythReserveSummary;
  /** USD value in Jupiter DCA vaults (Council Ops) — included in Total Reserve Value */
  dcaVaultUsd?: number;
}

export const PYTH_TOTAL_SUPPLY = 10_000_000_000;

export function formatPythSupplyShare(totalPythHeld: number) {
  return `${((totalPythHeld / PYTH_TOTAL_SUPPLY) * 100).toFixed(3)}%`;
}

export function ReserveSummary({
  reserveSummary,
  dcaVaultUsd = 0,
}: ReserveSummaryProps) {
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  };

  const formatTokenAmount = (amount: number) => {
    if (amount === 0) return "0";
    if (amount < 0.01) return "< 0.01";
    if (amount >= 1_000_000) {
      return `${(amount / 1_000_000).toFixed(2)}M`;
    }
    if (amount >= 1_000) {
      return `${(amount / 1_000).toFixed(2)}K`;
    }
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-5">
      <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-colors hover:border-[rgba(232,236,244,0.16)]">
        <CardContent className="p-4 sm:p-6">
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#1B202A] ring-1 ring-[#E6B85C]/25 sm:h-12 sm:w-12">
              <TrendingUp className="h-5 w-5 text-[#E6B85C] sm:h-6 sm:w-6" />
            </div>
            <div>
              <p className="text-xs text-[#A6ADBC] sm:text-sm">
                Total Reserve Value
              </p>
              <p
                className={`font-data text-2xl font-medium tracking-tight tabular-nums text-[#F3F1EC] sm:text-3xl`}
              >
                {formatCurrency(
                  reserveSummary.totalReserveValue + dcaVaultUsd
                )}
              </p>
              {dcaVaultUsd > 0 && (
                <p className="mt-1 text-xs text-[#6E7687]">
                  includes DCA vault
                </p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-colors hover:border-[rgba(232,236,244,0.16)]">
        <CardContent className="p-4 sm:p-6">
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#1B202A] ring-1 ring-[rgba(232,236,244,0.10)] sm:h-12 sm:w-12">
              <Image
                src="/pyth.svg"
                alt="PYTH"
                width={32}
                height={32}
                className="w-6 h-6 sm:w-8 sm:h-8"
              />
            </div>
            <div>
              <p className="text-xs text-[#A6ADBC] sm:text-sm">
                Total PYTH Held
              </p>
              <p
                className={`font-data text-2xl font-medium tracking-tight tabular-nums text-[#F3F1EC] sm:text-3xl`}
              >
                {formatTokenAmount(reserveSummary.totalPythHeld)} PYTH
              </p>
              <p className="mt-1 text-xs text-[#6E7687]">
                <span className="font-data text-sm font-semibold tabular-nums text-[#4FD1C5]">
                  {formatPythSupplyShare(reserveSummary.totalPythHeld)}
                </span>{" "}
                of 10B supply
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
