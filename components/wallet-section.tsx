"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import type { WalletInfo } from "@/types/pythTypes";
import { useWalletInfosStore } from "@/store/store";
import { useAppLoading } from "@/components/app-loading-context";
import { refreshGovernanceStakingInfo } from "@/action/pythActions";
import { useState } from "react";
import toast from "react-hot-toast";

function formatPyth(amount: number) {
  return amount.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function WalletSection({ wallet }: { wallet: WalletInfo }) {
  const { removeWallet, setWallets } = useWalletInfosStore();
  const { isRefreshingWallets } = useAppLoading();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const info = wallet.stakingInfo?.kind === "governance" ? wallet.stakingInfo : null;
  const isLoading = isRefreshing || (isRefreshingWallets && info === null);
  const unavailableLabel = isLoading ? "Loading…" : "Unavailable";

  function saveWallets() {
    try { localStorage.setItem("wallets", JSON.stringify(useWalletInfosStore.getState().wallets)); }
    catch { /* Browser storage may be disabled. */ }
  }

  async function refresh() {
    setIsRefreshing(true);
    try {
      const result = await refreshGovernanceStakingInfo(wallet.address);
      setWallets(useWalletInfosStore.getState().wallets.map(row => row.id === wallet.id
        ? { ...row, stakingAddress: result.stakingAddress, stakingInfo: result.info } : row));
      saveWallets();
    } catch {
      toast.error("Unable to refresh governance balances. Please try again later.");
    } finally { setIsRefreshing(false); }
  }

  const metrics = [
    {
      label: "Active",
      amount: info?.activePyth,
      description: "PYTH currently staked for governance.",
      accent: "#4FD1C5",
      labelClass: "text-[#8CE6DD]",
      borderClass: "border-[#4FD1C5]/20",
    },
    {
      label: "Warming up",
      amount: info?.warmingUpPyth,
      description: "Pending activation at the next staking epoch.",
      accent: "#E6B85C",
      labelClass: "text-[#F5D58E]",
      borderClass: "border-[#E6B85C]/20",
    },
    {
      label: "Unstaking",
      amount: info?.unstakingPyth,
      description: "Scheduled to unstake or in cooldown.",
      accent: "#FB7185",
      labelClass: "text-[#FDA4AF]",
      borderClass: "border-[#FB7185]/20",
    },
  ];

  return (
    <Card className="rounded-[28px] border-[rgba(232,236,244,0.08)] bg-[#151921] py-0 shadow-[0_20px_55px_rgba(4,6,10,0.34)] transition-colors hover:border-[rgba(232,236,244,0.16)]">
      <CardContent className="space-y-7 p-6 sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="font-display text-2xl text-[#F3F1EC]">{wallet.name}</h3>
              <span className="font-data rounded-full border border-[#4FD1C5]/25 bg-[#4FD1C5]/10 px-2.5 py-1 text-[11px] uppercase tracking-[0.18em] text-[#8CE6DD]">Governance</span>
            </div>
            <p className="font-data break-all text-xs text-[#A6ADBC] sm:text-sm">Solana: {wallet.address}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={isRefreshing || isRefreshingWallets} onClick={refresh}
              className="rounded-2xl border-[rgba(232,236,244,0.14)] bg-[#1B202A] text-[#F3F1EC] hover:border-[rgba(232,236,244,0.24)] hover:bg-[#232936] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]">
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />
              {isRefreshing ? "Refreshing…" : "Refresh"}
            </Button>
            <Button variant="outline" size="sm" className="rounded-2xl border-[#FB7185]/30 bg-[#1B202A] text-[#FDA4AF] hover:border-[#FB7185]/50 hover:bg-[#FB7185]/12 hover:text-[#FDA4AF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FB7185]"
              onClick={() => { removeWallet(wallet.id); saveWallets(); toast.success(`Wallet "${wallet.name}" removed successfully!`); }}>
              <Trash2 className="h-4 w-4" />Remove Wallet
            </Button>
          </div>
        </div>

        <div>
          <p className="font-data text-[11px] font-semibold uppercase tracking-[0.2em] text-[#A6ADBC]">Total Governance Stake</p>
          <p className="font-data mt-3 text-2xl font-medium tabular-nums text-[#F3F1EC] sm:text-4xl" role="status" aria-busy={isLoading}>
            {info ? `${formatPyth(info.totalStakedPyth)} PYTH` : unavailableLabel}
          </p>
          <p className="mt-2 text-sm text-[#A6ADBC]">Active, warming up, and unstaking PYTH across all staking accounts.</p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {metrics.map(metric => (
            <div key={metric.label} className={`rounded-3xl border ${metric.borderClass} bg-[#1B202A]/85 p-5`}>
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: metric.accent }} aria-hidden />
                <p className={`font-data text-[11px] font-semibold uppercase tracking-[0.2em] ${metric.labelClass}`}>{metric.label}</p>
              </div>
              <p className="font-data mt-3 text-2xl font-medium tabular-nums text-[#F3F1EC]">{metric.amount === undefined ? unavailableLabel : `${formatPyth(metric.amount)} PYTH`}</p>
              <p className="mt-2 text-xs leading-relaxed text-[#6E7687]">{metric.description}</p>
            </div>
          ))}
        </div>

        <div className="space-y-4 border-t border-[rgba(232,236,244,0.08)] pt-6">
          <h4 className="font-display text-xl text-[#F3F1EC]">Staking Accounts</h4>
          {info === null ? (
            <p className="text-sm text-[#A6ADBC]">{isLoading ? "Loading governance positions…" : "Governance balances could not be loaded. Use Refresh to try again."}</p>
          ) : info.stakingAccounts.length === 0 ? (
            <p className="text-sm text-[#A6ADBC]">No Pyth staking accounts found for this wallet.</p>
          ) : (
            <div className="space-y-3">
              {info.stakingAccounts.map(account => (
                <div key={account.address} className="rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] p-4 transition-colors hover:border-[rgba(232,236,244,0.16)]">
                  <a href={`https://solscan.io/account/${account.address}`} target="_blank" rel="noreferrer"
                    className="inline-flex max-w-full items-start gap-2 rounded-sm text-[#4FD1C5] transition-colors hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]">
                    <span className="font-data break-all text-xs sm:text-sm">{account.address}</span>
                    <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  </a>
                  <p className="font-data mt-2 text-xs tabular-nums text-[#A6ADBC] sm:text-sm">
                    <span className="text-[#F3F1EC]">{formatPyth(account.totalStakedPyth)} PYTH</span> in governance ·{" "}
                    <span className="text-[#8CE6DD]">Active {formatPyth(account.activePyth)}</span> ·{" "}
                    <span className="text-[#F5D58E]">Warming up {formatPyth(account.warmingUpPyth)}</span> ·{" "}
                    <span className="text-[#FDA4AF]">Unstaking {formatPyth(account.unstakingPyth)}</span>
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
