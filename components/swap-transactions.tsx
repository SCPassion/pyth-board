"use client";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ExternalLink, ArrowRight, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import type { SwapTransaction } from "@/types/pythTypes";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SwapTransactionsProps {
  transactions: SwapTransaction[];
  page: number;
  pageSize: number;
  hasMore: boolean;
  isLoading: boolean;
  throttleRemainingMs: number;
  error: string | null;
  onPageChange: (page: number) => void;
}

export function SwapTransactions({
  transactions,
  page,
  pageSize,
  hasMore,
  isLoading,
  throttleRemainingMs,
  error,
  onPageChange,
}: SwapTransactionsProps) {
  const formatTokenAmount = (amount: number) => {
    if (amount === 0) return "0.00";
    if (amount < 0.01) return "< 0.01";
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  };

  const formatAddress = (address: string) => {
    return `${address.slice(0, 8)}...${address.slice(-8)}`;
  };

  const formatBlock = (block: number) => {
    return new Intl.NumberFormat("en-US").format(block);
  };

  const formatDate = (date: string) => {
    return date && date.trim().length > 0 ? date : "—";
  };

  const getTokenIcon = (symbol: string): string => {
    const iconMap: Record<string, string> = {
      SOL: "/sol.webp",
      PYTH: "/pyth.svg",
      USDC: "/usdc.webp",
      USDT: "/usdt.svg",
    };
    return iconMap[symbol] || "";
  };

  const rangeStart = (page - 1) * pageSize + 1;
  const rangeEnd = rangeStart + transactions.length - 1;
  const rangeLabel =
    transactions.length > 0 ? `${rangeStart}-${rangeEnd}` : `${rangeStart}-${rangeStart + pageSize - 1}`;

  const maxVisiblePages = 5;
  let startPage = Math.max(1, page - Math.floor(maxVisiblePages / 2));
  let endPage = startPage + maxVisiblePages - 1;
  if (page <= 3) {
    startPage = 1;
    endPage = maxVisiblePages;
  }
  if (page > 3) {
    startPage = page - 2;
    endPage = page + 2;
  }
  if (startPage < 1) startPage = 1;
  if (endPage < startPage) endPage = startPage;
  if (!hasMore && endPage > page) {
    endPage = page;
  }

  const pageNumbers = [];
  for (let p = startPage; p <= endPage; p += 1) {
    pageNumbers.push(p);
  }

  const throttleSeconds = Math.ceil(throttleRemainingMs / 1000);
  const throttleActive = throttleRemainingMs > 0;

  const hasTransactions = transactions.length > 0;

  return (
      <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-colors duration-200">
      <CardHeader className="px-7 pt-7 pb-3 sm:px-8">
        <p className="font-data text-[#A6ADBC] text-xs tabular-nums">
          Showing swaps {rangeLabel} to PYTH by Pythian Council Ops Multisig
        </p>
      </CardHeader>
          <CardContent className="px-7 pb-7 sm:px-8 sm:pb-8">
            {error ? (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#FB7185]/25 bg-[#FB7185]/10 px-3 py-2 text-sm text-[#FDA4AF]">
                <ExternalLink className="w-4 h-4 shrink-0" />
                {error}
              </div>
            ) : null}
            {isLoading && !hasTransactions ? (
              <div className="flex items-center justify-center py-10">
                <div className="flex items-center gap-2 text-[#A6ADBC] text-sm">
                  <Loader2 className="h-4 w-4 animate-spin text-[#4FD1C5]" />
                  Loading swaps...
                </div>
              </div>
            ) : null}
            {!isLoading && !hasTransactions ? (
              <div className="text-center py-8 sm:py-12 px-4">
                <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#1B202A] ring-1 ring-[rgba(232,236,244,0.10)] sm:h-24 sm:w-24">
                  <ExternalLink className="h-8 w-8 text-[#A6ADBC] sm:h-12 sm:w-12" />
                </div>
                <h3 className="font-display text-lg sm:text-xl font-semibold text-[#F3F1EC] mb-2">
                  No Swap Transactions Found
                </h3>
                <p className="max-w-md mx-auto text-sm text-[#A6ADBC] sm:text-base">
                  No recent swap operations have been detected for the Pyth Council Ops wallet.
                </p>
              </div>
            ) : null}
            {hasTransactions ? (
              <>
                {/* Table Header - Desktop Only */}
                <div className="mb-3 hidden items-center justify-evenly gap-4 border-b border-[rgba(232,236,244,0.08)] px-3 pb-3 md:flex">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <div className="w-6 h-6 flex-shrink-0"></div>
                    <div className="min-w-0">
                      <p className="font-data text-[11px] uppercase tracking-[0.16em] text-[#6E7687] font-medium">Input Token</p>
                    </div>
                  </div>
                  <div className="flex-shrink-0 w-4"></div>
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <div className="w-6 h-6 flex-shrink-0"></div>
                    <div className="min-w-0">
                      <p className="font-data text-[11px] uppercase tracking-[0.16em] text-[#6E7687] font-medium">Output (PYTH)</p>
                    </div>
                  </div>
                  <div className="flex-1 text-center min-w-0">
                    <p className="font-data text-[11px] uppercase tracking-[0.16em] text-[#6E7687] font-medium">Signature</p>
                  </div>
                  <div className="flex-1 text-center min-w-0">
                    <p className="font-data text-[11px] uppercase tracking-[0.16em] text-[#6E7687] font-medium">Date/Time</p>
                  </div>
                  <div className="flex-1 text-center">
                    <p className="font-data text-[11px] uppercase tracking-[0.16em] text-[#6E7687] font-medium">Block</p>
                  </div>
                  <div className="flex-shrink-0 w-4"></div>
                </div>
                <div className="space-y-2">
                  {transactions.map((tx) => (
                    <a
                      key={tx.signature}
                      href={tx.explorerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] p-3 transition-colors duration-150 hover:border-[#E6B85C]/35 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]"
                    >
                      {/* Mobile Layout */}
                      <div className="space-y-3 md:hidden">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <div className="w-6 h-6 flex items-center justify-center flex-shrink-0">
                      {getTokenIcon(tx.inputToken) ? (
                        <Image
                          src={getTokenIcon(tx.inputToken)}
                          alt={tx.inputToken}
                          width={24}
                          height={24}
                          className="w-6 h-6"
                        />
                      ) : (
                        <div className="w-6 h-6 bg-[#232936] ring-1 ring-[#E6B85C]/25 rounded-full flex items-center justify-center">
                          <span className="text-[#E6B85C] text-[10px] font-bold">
                            {tx.inputToken.slice(0, 2).toUpperCase()}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-data text-[#F3F1EC] font-semibold tabular-nums text-sm">
                        {formatTokenAmount(tx.inputAmount)}
                      </p>
                      <p className="truncate text-xs text-[#A6ADBC]">{tx.inputToken}</p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#4FD1C5] flex-shrink-0" />
                  <div className="flex items-center gap-2 flex-1 min-w-0 justify-end">
                    <div className="w-6 h-6 flex items-center justify-center flex-shrink-0">
                      <Image
                        src="/pyth.svg"
                        alt="PYTH"
                        width={24}
                        height={24}
                        className="w-6 h-6"
                      />
                    </div>
                    <div>
                      <p className="font-data text-[#F3F1EC] font-semibold tabular-nums text-sm">
                        {formatTokenAmount(tx.outputAmount)}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="border-t border-[rgba(232,236,244,0.08)] pt-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="col-span-2 min-w-0">
                      <p className="mb-1 text-xs text-[#6E7687]">Signature</p>
                      <p className="truncate font-data text-xs text-[#A6ADBC]">
                        {formatAddress(tx.signature)}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="mb-1 text-xs text-[#6E7687]">Date/Time</p>
                      <p className="font-data text-[#F3F1EC] text-xs font-medium tabular-nums truncate">
                        {formatDate(tx.date)}
                      </p>
                    </div>
                    <div className="min-w-0 flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <p className="mb-1 text-xs text-[#6E7687]">Block</p>
                        <p className="font-data text-[#F3F1EC] text-sm font-semibold tabular-nums truncate">
                          {formatBlock(tx.block)}
                        </p>
                      </div>
                      <ExternalLink className="w-4 h-4 text-[#6E7687] flex-shrink-0 transition-colors group-hover:text-[#E6B85C]" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Desktop Layout */}
              <div className="hidden md:flex items-center justify-evenly gap-4">
                {/* Input Token */}
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <div className="w-6 h-6 flex items-center justify-center flex-shrink-0">
                    {getTokenIcon(tx.inputToken) ? (
                      <Image
                        src={getTokenIcon(tx.inputToken)}
                        alt={tx.inputToken}
                        width={24}
                        height={24}
                        className="w-6 h-6"
                      />
                    ) : (
                      <div className="w-6 h-6 bg-[#232936] ring-1 ring-[#E6B85C]/25 rounded-full flex items-center justify-center">
                        <span className="text-[#E6B85C] text-[10px] font-bold">
                          {tx.inputToken.slice(0, 2).toUpperCase()}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="font-data text-[#F3F1EC] font-semibold tabular-nums text-sm">
                      {formatTokenAmount(tx.inputAmount)}
                    </p>
                      <p className="truncate text-xs text-[#A6ADBC]">{tx.inputToken}</p>
                  </div>
                </div>

                {/* Arrow */}
                <ArrowRight className="w-4 h-4 text-[#4FD1C5] flex-shrink-0" />

                {/* Output Token (PYTH) */}
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <div className="w-6 h-6 flex items-center justify-center flex-shrink-0">
                    <Image
                      src="/pyth.svg"
                      alt="PYTH"
                      width={24}
                      height={24}
                      className="w-6 h-6"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="font-data text-[#F3F1EC] font-semibold tabular-nums text-sm">
                      {formatTokenAmount(tx.outputAmount)}
                    </p>
                  </div>
                </div>

                {/* Signature */}
                <div className="flex-1 text-center min-w-0">
                  <p className="truncate font-data text-xs text-[#A6ADBC]">{formatAddress(tx.signature)}</p>
                </div>

                {/* Date/Time */}
                <div className="flex-1 text-center min-w-0">
                  <p className="font-data truncate text-xs tabular-nums text-[#A6ADBC]">
                    {formatDate(tx.date)}
                  </p>
                </div>

                {/* Block */}
                <div className="flex-1 text-center">
                  <p className="font-data text-[#F3F1EC] text-sm font-semibold tabular-nums">{formatBlock(tx.block)}</p>
                </div>

                {/* External Link */}
                <div className="flex-shrink-0">
                  <ExternalLink className="w-4 h-4 text-[#6E7687] transition-colors group-hover:text-[#E6B85C]" />
                </div>
                </div>
            </a>
          ))}
        </div>
      </>
        ) : null}
        <div className="mt-5 flex items-center justify-between gap-3 border-t border-[rgba(232,236,244,0.08)] pt-4">
          <div className="font-data text-xs tabular-nums text-[#6E7687]">{pageSize} per page</div>
          <div className="flex items-center gap-1.5">
            {throttleActive ? (
              <div className="font-data text-xs tabular-nums text-[#E6B85C] mr-1.5">
                You can click in {throttleSeconds}s
              </div>
            ) : null}
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-xl text-[#A6ADBC] hover:bg-[#232936] hover:text-[#F3F1EC] transition-colors hover:cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#6E7687]"
              onClick={() => onPageChange(1)}
              disabled={page === 1 || isLoading || throttleActive}
            >
              <span className="text-xs font-semibold">«</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-xl text-[#A6ADBC] hover:bg-[#232936] hover:text-[#F3F1EC] transition-colors hover:cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#6E7687]"
              onClick={() => onPageChange(Math.max(1, page - 1))}
              disabled={page === 1 || isLoading || throttleActive}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            {pageNumbers.map((p) => (
              <Button
                key={p}
                variant="ghost"
                size="icon"
                className={cn(
                  "font-data h-8 w-8 rounded-xl text-xs tabular-nums disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#6E7687]",
                  p === page
                    ? "bg-[#E6B85C] font-semibold text-[#0B0D11] hover:bg-[#F5D58E] hover:text-[#0B0D11]"
                    : "text-[#A6ADBC] hover:bg-[#232936] hover:text-[#F3F1EC] hover:cursor-pointer"
                )}
                onClick={() => onPageChange(p)}
                disabled={isLoading || throttleActive}
              >
                {p}
              </Button>
            ))}
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-xl text-[#A6ADBC] hover:bg-[#232936] hover:text-[#F3F1EC] transition-colors hover:cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#6E7687]"
              onClick={() => onPageChange(page + 1)}
              disabled={!hasMore || isLoading || throttleActive}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
