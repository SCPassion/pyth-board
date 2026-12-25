"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronDown, Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { WalletDropdown } from "@/components/wallet-dropdown";
import { PriceTicker } from "@/components/price-ticker";
import { GovernanceHeaderStat } from "@/components/governance-header-stat";
import { useAppLoading } from "@/components/app-loading-context";

interface TopHeaderProps {
  isMobileMenuOpen: boolean;
  onMobileMenuToggle: () => void;
}

function WalletRefreshCompleteNotice({ completedAt }: { completedAt: number }) {
  const [phase, setPhase] = useState<"visible" | "fading" | "hidden">(() => {
    const elapsed = Date.now() - completedAt;
    return elapsed >= 1800 ? "hidden" : elapsed >= 1200 ? "fading" : "visible";
  });

  useEffect(() => {
    const elapsed = Date.now() - completedAt;
    if (elapsed >= 1800) return;

    const fadeTimer = setTimeout(() => setPhase("fading"), Math.max(0, 1200 - elapsed));
    const hideTimer = setTimeout(() => setPhase("hidden"), Math.max(0, 1800 - elapsed));
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, [completedAt]);

  if (phase === "hidden") return null;

  return (
    <div
      className={`hidden max-w-[24rem] truncate rounded-full border border-[#4FD1C5]/25 bg-[#4FD1C5]/10 px-3 py-1 text-[11px] font-medium text-[#8CE6DD] transition-all duration-500 2xl:inline-flex ${phase === "fading" ? "translate-y-[-4px] opacity-0" : "translate-y-0 opacity-100"}`}
      title="Governance balances refreshed"
    >
      Governance balances refreshed
    </div>
  );
}

export function TopHeader({
  isMobileMenuOpen,
  onMobileMenuToggle,
}: TopHeaderProps) {
  const [showWalletDropdown, setShowWalletDropdown] = useState(false);
  const { isRefreshingWallets, lastWalletRefreshAt, walletRefreshError } =
    useAppLoading();
  const pathname = usePathname();
  const walletMenuRef = useRef<HTMLDivElement>(null);

  const pageTitle =
    pathname === "/"
      ? "Dashboard"
      : pathname.startsWith("/wallets")
        ? "Wallets"
        : pathname.startsWith("/reserve")
          ? "DAO Reserve"
          : pathname.startsWith("/revenue")
            ? "Protocol Revenue"
            : pathname.startsWith("/growth")
              ? "Growth"
              : pathname.startsWith("/activity")
                ? "Trading Activity"
                : pathname.startsWith("/entropy")
                  ? "Entropy"
                  : pathname.startsWith("/about")
                    ? "About"
                    : pathname.startsWith("/terms")
                      ? "Terms of Use"
                      : pathname.startsWith("/privacy")
                        ? "Privacy Policy"
                        : pathname.startsWith("/licenses")
                          ? "Third-Party Licenses"
                          : "Sightline";

  const walletRefreshStatus =
    walletRefreshError
      ? {
          label: walletRefreshError,
          className:
            "border-[#E6B85C]/30 bg-[#E6B85C]/10 text-[#F5D58E]",
        }
      : isRefreshingWallets
        ? {
            label: "Refreshing governance balances...",
            className:
              "border-[#4FD1C5]/30 bg-[#4FD1C5]/12 text-[#8CE6DD] shadow-[0_0_24px_rgba(79,209,197,0.2)] animate-pulse",
          }
        : null;

  return (
    <header className="flex min-h-[72px] flex-wrap items-center justify-between gap-3 border-b border-[rgba(232,236,244,0.08)] bg-[#0D1014] px-3 py-3 sm:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={onMobileMenuToggle}
          className="rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#151921] p-2 text-[#F3F1EC] hover:border-[rgba(232,236,244,0.16)] hover:bg-[#1B202A] md:hidden"
        >
          {isMobileMenuOpen ? (
            <X className="h-5 w-5" />
          ) : (
            <Menu className="h-5 w-5" />
          )}
        </Button>

        <div className="flex min-w-0 items-center gap-2">
          <p className="font-display truncate text-lg text-[#F3F1EC] sm:text-xl">
            {pageTitle}
          </p>
          <span className="font-data hidden rounded-lg border border-[rgba(232,236,244,0.08)] bg-[#151921] px-2 py-0.5 text-[11px] tracking-[0.1em] text-[#A6ADBC] sm:inline-flex">
            v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.8.0"}
          </span>
          {walletRefreshStatus ? (
            <div
              className={`hidden max-w-[24rem] truncate rounded-full border px-3 py-1 text-[11px] font-medium xl:inline-flex ${walletRefreshStatus.className}`}
              title={walletRefreshStatus.label}
            >
              {walletRefreshStatus.label}
            </div>
          ) : lastWalletRefreshAt !== null ? (
            <WalletRefreshCompleteNotice key={lastWalletRefreshAt} completedAt={lastWalletRefreshAt} />
          ) : null}
        </div>
      </div>

      <div className="hidden shrink-0 lg:flex">
        <GovernanceHeaderStat />
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <div className="hidden items-center xl:flex">
          <PriceTicker />
        </div>

        <div ref={walletMenuRef} className="relative">
          <Button
            variant="ghost"
            className="h-9 rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] px-3 text-sm text-[#F3F1EC] hover:border-[rgba(var(--page-accent-rgb),0.4)] hover:bg-[#232936]"
            onClick={() => setShowWalletDropdown(!showWalletDropdown)}
          >
            <div className="h-2 w-2 rounded-full bg-[#4FD1C5] shadow-[0_0_8px_rgba(79,209,197,0.65)]" />
            Wallets
            <ChevronDown className="h-4 w-4 shrink-0 text-[#A6ADBC]" />
          </Button>

          <WalletDropdown
            isOpen={showWalletDropdown}
            onClose={() => setShowWalletDropdown(false)}
            containerRef={walletMenuRef}
          />
        </div>
      </div>
    </header>
  );
}
