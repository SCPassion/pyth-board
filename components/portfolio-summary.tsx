"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Wallet } from "lucide-react";
import Link from "next/link";

interface PortfolioSummaryProps {
  connectedWallets: number;
  totalStaked: number | null;
  pythPrice: number | null;
  /** PYTH price 24 hours ago, for the stake value's 24h change. */
  pythPrice24hAgo?: number | null;
}

export function PortfolioSummary({
  connectedWallets,
  totalStaked,
  pythPrice,
  pythPrice24hAgo = null,
}: PortfolioSummaryProps) {
  const amountInUSD = pythPrice !== null && totalStaked !== null ? totalStaked * pythPrice : null;
  const exposureValueLabel = connectedWallets === 0 ? "$0"
    : amountInUSD === null ? "Unavailable" : `$${amountInUSD.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  const valueChangeUsd =
    amountInUSD !== null && totalStaked !== null && totalStaked > 0 && pythPrice24hAgo !== null
      ? amountInUSD - totalStaked * pythPrice24hAgo
      : null;

  return (
    <Card className="group relative overflow-hidden rounded-[28px] border-[rgba(232,236,244,0.12)] bg-[linear-gradient(135deg,rgba(230,184,92,0.16)_0%,#151921_44%,rgba(79,209,197,0.14)_100%)] py-0 shadow-[0_28px_72px_rgba(4,6,10,0.48)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,rgba(230,184,92,0.75)_0%,rgba(79,209,197,0.65)_55%,transparent_100%)]"
      />
      <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-[#4FD1C5]/12 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-12 left-10 h-36 w-36 rounded-full bg-[#E6B85C]/12 blur-3xl" />
      <CardContent className="relative p-7 sm:p-9">
        <div className="grid gap-8 lg:grid-cols-[1.5fr_1fr]">
          <div className="space-y-6">
            <div className="space-y-4">
              <p className="font-data text-[11px] font-semibold uppercase tracking-[0.24em] text-[#E6B85C]">
                Total Governance Stake
              </p>
              <p className="font-data text-[clamp(1.375rem,4vw,3rem)] font-medium leading-none tracking-tight tabular-nums text-[#F3F1EC]">
                {totalStaked === null ? "Unavailable" : totalStaked.toLocaleString("en-US", { maximumFractionDigits: 2 })}
              </p>
              <p className="text-lg font-semibold text-[#A6ADBC] sm:text-xl">
                PYTH
              </p>
              <p className="max-w-[34ch] text-sm leading-7 text-[#A6ADBC]">
                Your governance stake across tracked wallets, including active,
                warming up, and unstaking positions.
              </p>
            </div>
            <Link
              href="/wallets"
              className="inline-flex rounded-2xl bg-[#E6B85C] px-5 py-3 text-sm font-semibold text-[#0B0D11] shadow-[0_1px_0_rgba(255,255,255,0.22)_inset] transition-colors hover:bg-[#F5D58E] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4FD1C5]"
            >
              {connectedWallets} Wallet{connectedWallets === 1 ? "" : "s"} tracked
            </Link>
          </div>

          <div className="flex flex-col justify-center">
            <div className="rounded-3xl bg-[#0D1014]/75 p-5 ring-1 ring-[rgba(232,236,244,0.10)] backdrop-blur-sm">
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#1B202A] ring-1 ring-[#4FD1C5]/25">
                <Wallet className="h-5 w-5 text-[#4FD1C5]" />
              </div>
              <p className="font-data text-xs uppercase tracking-[0.2em] text-[#A6ADBC]">
                Governance Stake Value
              </p>
              <p className="font-data mt-3 text-2xl font-medium tabular-nums text-[#F3F1EC]">
                {exposureValueLabel}
              </p>
              {valueChangeUsd !== null ? (
                <p
                  className={`font-data mt-2 text-sm tabular-nums ${valueChangeUsd >= 0 ? "text-[#8CE6DD]" : "text-[#FDA4AF]"}`}
                  title="Change in stake value from the PYTH price move over 24 hours"
                >
                  {valueChangeUsd >= 0 ? "+" : "−"}$
                  {Math.abs(valueChangeUsd).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                  <span className="ml-1.5 text-[#6E7687]">24h</span>
                </p>
              ) : null}
              <p className="mt-3 text-xs leading-relaxed text-[#6E7687]">
                Live value based on the current PYTH price
              </p>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
