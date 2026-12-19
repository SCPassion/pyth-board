"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TOKEN_SYMBOLS } from "@/data/pythReserveAddresses";
import type { JupiterDcaOrder, ReserveAccountInfo } from "@/types/pythTypes";
import {
  Wallet,
  ExternalLink,
  Repeat,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import Image from "next/image";

export type JupiterDcaBlock = {
  usingDca: boolean;
  orders: JupiterDcaOrder[];
};

interface ReserveAccountCardProps {
  accountInfo: ReserveAccountInfo;
  /** When set, shows Jupiter DCA (owned by this account) inside the card */
  jupiterDca?: JupiterDcaBlock | null;
  dcaLoading?: boolean;
}

export function ReserveAccountCard({
  accountInfo,
  jupiterDca,
  dcaLoading = false,
}: ReserveAccountCardProps) {
  const formatAddress = (address: string) => {
    return `${address.slice(0, 8)}...${address.slice(-8)}`;
  };

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  };

  const formatTokenAmount = (amount: number) => {
    if (amount === 0) return "0.00";
    if (amount < 0.01) return "< 0.01";

    // Format all amounts to 2 decimal places
    return new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  };

  const solanaExplorerUrl = `https://solscan.io/account/${accountInfo.address}`;

  // Get icon path for token symbol
  const getTokenIcon = (symbol: string): string => {
    const iconMap: Record<string, string> = {
      SOL: "/sol.webp",
      PYTH: "/pyth.svg",
      USDC: "/usdc.webp",
      USDT: "/usdt.svg",
    };
    return iconMap[symbol] || "";
  };

  const getDcaOrderSymbol = (order: JupiterDcaOrder) =>
    TOKEN_SYMBOLS[order.inputMint] || `${order.inputMint.slice(0, 4)}...`;

  const getDcaOrderRemaining = (order: JupiterDcaOrder) =>
    Math.max(0, order.inDeposited - order.inUsed - order.inWithdrawn);

  const getDcaOrderUsdValue = (order: JupiterDcaOrder, solPrice: number) => {
    const symbol = getDcaOrderSymbol(order);
    const remaining = getDcaOrderRemaining(order);

    if (symbol === "SOL") return remaining * solPrice;
    if (symbol === "USDC" || symbol === "USDT") return remaining;
    return 0;
  };

  const getDcaOrderHref = (order: JupiterDcaOrder) =>
    `https://solscan.io/account/${order.orderKey}`;

  return (
    <Card className="group rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-colors duration-200 hover:border-[rgba(232,236,244,0.16)]">
      <CardHeader className="px-7 pt-7 pb-3 sm:px-8">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-[#1B202A] ring-1 ring-[#E6B85C]/25 sm:h-12 sm:w-12">
              <Wallet className="h-5 w-5 text-[#E6B85C] sm:h-6 sm:w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <CardTitle className="font-display text-[#F3F1EC] text-lg sm:text-xl truncate">
                {accountInfo.name}
              </CardTitle>
              <p className="mt-1 truncate font-data text-xs text-[#A6ADBC] sm:text-sm">
                {formatAddress(accountInfo.address)}
              </p>
            </div>
          </div>
          <a
            href={solanaExplorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-shrink-0 rounded-sm text-[#6E7687] transition-colors hover:text-[#E6B85C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 px-7 pb-7 sm:px-8 sm:pb-8">
        {/* Total USD Value */}
        {/* Wallet tokens + SOL; add Jupiter DCA vault balances when present (vaults are separate, no double count) */}
        {(() => {
          const solPrice = accountInfo.solPrice || 150;
          const solValue = accountInfo.solBalance * solPrice;
          const tokenTotal = accountInfo.tokenBalances.reduce(
            (sum, token) => sum + (token.usdValue || 0),
            0,
          );
          // DCA vault balances are held in Jupiter vaults, not in this wallet's token accounts.
          const dcaVaultUsd =
            jupiterDca && jupiterDca.usingDca
              ? jupiterDca.orders.reduce(
                  (sum, order) => sum + getDcaOrderUsdValue(order, solPrice),
                  0
                )
              : 0;
          const calculatedTotal = solValue + tokenTotal + dcaVaultUsd;

          return (
            <div className="rounded-2xl bg-[#1B202A] p-4 sm:p-6 ring-1 ring-[rgba(232,236,244,0.08)]">
              <p className="mb-1 text-xs text-[#A6ADBC] sm:text-sm">
                Total Value
              </p>
              <p className="font-data text-2xl sm:text-3xl font-medium tabular-nums text-[#F3F1EC] break-words">
                {formatCurrency(calculatedTotal)}
              </p>
              {dcaVaultUsd > 0 && (
                <p className="mt-1 text-xs text-[#6E7687]">includes DCA vault</p>
              )}
            </div>
          );
        })()}

        {/* SOL Balance */}
        {accountInfo.solBalance > 0 && (
          <div>
            <p className="mb-3 text-xs font-medium text-[#A6ADBC] sm:text-sm">
              Solana Balance
            </p>
            <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#1B202A] p-3 sm:p-4 ring-1 ring-[rgba(232,236,244,0.08)]">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="w-6 h-6 flex items-center justify-center flex-shrink-0">
                  <Image
                    src="/sol.webp"
                    alt="SOL"
                    width={24}
                    height={24}
                    className="w-6 h-6"
                  />
                </div>
                <span className="text-xs text-[#F3F1EC] sm:text-sm">SOL</span>
              </div>
              <div className="text-right flex-shrink-0">
                <p className="font-data text-[#F3F1EC] font-semibold tabular-nums text-sm sm:text-base">
                  {formatTokenAmount(accountInfo.solBalance)}
                </p>
                <p className="font-data text-xs tabular-nums text-[#A6ADBC]">
                  {formatCurrency(
                    accountInfo.solBalance * (accountInfo.solPrice || 150),
                  )}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Token Balances */}
        {accountInfo.tokenBalances.length > 0 && (
          <div>
            <div className="mb-3">
              <p className="text-xs font-medium text-[#A6ADBC] sm:text-sm">
                Token Holdings
              </p>
              <p className="mt-1 text-xs text-[#6E7687]">
                SOL balance is required for token operations on Solana
              </p>
            </div>
            <div className="flex flex-row flex-wrap gap-3">
              {accountInfo.tokenBalances.map((token, index) => (
                <div
                  key={`${token.mint}-${index}`}
                  className="flex min-w-[140px] flex-1 items-center gap-2 rounded-2xl bg-[#1B202A] px-3 py-2 ring-1 ring-[rgba(232,236,244,0.08)] transition-colors hover:bg-[#232936] sm:min-w-0"
                >
                  <div className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                    {getTokenIcon(token.symbol) ? (
                      <Image
                        src={getTokenIcon(token.symbol)}
                        alt={token.symbol}
                        width={20}
                        height={20}
                        className="w-5 h-5"
                      />
                    ) : (
                      <div className="w-5 h-5 bg-[#232936] ring-1 ring-[#E6B85C]/25 rounded-full flex items-center justify-center">
                        <span className="text-[10px] font-bold text-[#E6B85C]">
                          {token.symbol.slice(0, 2).toUpperCase()}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[#A6ADBC]">
                      {token.symbol}
                    </p>
                    <p className="font-data text-[#F3F1EC] font-semibold tabular-nums text-sm">
                      {formatTokenAmount(token.amount)}
                    </p>
                    {token.usdValue !== undefined && token.usdValue > 0 && (
                      <p className="font-data text-xs tabular-nums text-[#6E7687]">
                        {formatCurrency(token.usdValue)}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Jupiter DCA (when this account owns it) */}
        {jupiterDca !== undefined && (
          <div>
            <p className="mb-2 text-xs font-medium text-[#A6ADBC] sm:text-sm">
              Jupiter DCA
            </p>
            {dcaLoading ? (
              <div className="flex items-center gap-3 rounded-2xl bg-[#1B202A] p-3 sm:p-4 ring-1 ring-[rgba(232,236,244,0.08)]">
                <div className="w-9 h-9 bg-[#232936] rounded-lg animate-pulse flex-shrink-0" />
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="h-3 bg-[#232936] rounded animate-pulse w-28" />
                  <div className="h-4 bg-[#232936] rounded animate-pulse w-20" />
                </div>
              </div>
            ) : (
              <div className="rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] p-3 sm:p-4">
                <div className="flex items-center gap-2">
                  <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl ${jupiterDca?.usingDca ? "bg-[#4FD1C5]/15 ring-1 ring-[#4FD1C5]/25" : "bg-[#232936] ring-1 ring-[rgba(232,236,244,0.08)]"}`}>
                    <Repeat className={`h-4 w-4 ${jupiterDca?.usingDca ? "text-[#4FD1C5]" : "text-[#6E7687]"}`} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {jupiterDca?.usingDca ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-[#4FD1C5] flex-shrink-0" />
                          <span className="text-[#F3F1EC] font-medium text-sm">
                            Active DCA vaults
                          </span>
                        </>
                      ) : (
                        <>
                          <XCircle className="h-4 w-4 text-[#6E7687] flex-shrink-0" />
                          <span className="text-[#F3F1EC] font-medium text-sm">
                            No ongoing DCA
                          </span>
                        </>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-[#6E7687]">
                      {jupiterDca?.usingDca
                        ? "Each vault links to its Jupiter order account"
                        : "No active DCA orders into PYTH"}
                    </p>
                  </div>
                </div>
                {jupiterDca?.usingDca && (
                  <div className="mt-3 grid gap-2">
                    {jupiterDca.orders.map((order) => {
                      const symbol = getDcaOrderSymbol(order);
                      const remaining = getDcaOrderRemaining(order);
                      const usdValue = getDcaOrderUsdValue(
                        order,
                        accountInfo.solPrice || 150
                      );
                      return (
                        <a
                          key={order.orderKey}
                          href={getDcaOrderHref(order)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-3 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#151921] px-3 py-2 transition-colors hover:border-[#4FD1C5]/35 hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {getTokenIcon(symbol) ? (
                              <Image
                                src={getTokenIcon(symbol)}
                                alt={symbol}
                                width={20}
                                height={20}
                                className="w-5 h-5"
                              />
                            ) : (
                              <div className="flex h-5 w-5 items-center justify-center rounded-full bg-[#232936] ring-1 ring-[#E6B85C]/25 text-[9px] font-bold text-[#E6B85C]">
                                {symbol.slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-[#F3F1EC]">
                                {symbol} → PYTH
                              </p>
                              <p className="font-data truncate text-[10px] text-[#6E7687]">
                                {order.orderKey.slice(0, 8)}...
                                {order.orderKey.slice(-6)}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-shrink-0 items-center gap-2 text-right">
                            <div>
                              <p className="font-data text-[#F3F1EC] font-semibold text-sm tabular-nums">
                                {symbol === "USDC" || symbol === "USDT"
                                  ? formatCurrency(remaining)
                                  : formatTokenAmount(remaining)}{" "}
                                {symbol}
                              </p>
                              {usdValue > 0 && symbol !== "USDC" && symbol !== "USDT" ? (
                                <p className="font-data text-xs tabular-nums text-[#A6ADBC]">
                                  {formatCurrency(usdValue)}
                                </p>
                              ) : null}
                            </div>
                            <ExternalLink className="h-3.5 w-3.5 flex-shrink-0 text-[#6E7687]" />
                          </div>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {accountInfo.tokenBalances.length === 0 &&
          accountInfo.solBalance === 0 &&
          jupiterDca === undefined && (
            <div className="text-center py-4">
              <p className="text-sm text-[#6E7687]">No holdings found</p>
            </div>
          )}
      </CardContent>
    </Card>
  );
}
