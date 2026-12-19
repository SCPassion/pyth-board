"use client";

import { useWalletInfosStore } from "@/store/store";
import { WalletSection } from "@/components/wallet-section";
import { Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PageMasthead } from "@/components/page-masthead";
import { SectionRule } from "@/components/section-rule";

export default function WalletsPage() {
  const { wallets } = useWalletInfosStore();

  return (
    <div className="w-full min-w-0 space-y-16 sm:space-y-20">
      <PageMasthead
        eyebrow="Wallet Management"
        title="Your wallets and governance stake."
        description="Governance balances and staking accounts for every tracked wallet, including active stake, warmup, and unstaking."
        right={
          <Badge
            variant="outline"
            className="font-data w-fit rounded-xl border-[rgba(232,236,244,0.12)] bg-[#1B202A] px-3 py-1 text-xs tabular-nums text-[#F3F1EC]"
          >
            {wallets.length} Wallet{wallets.length === 1 ? "" : "s"} Tracked
          </Badge>
        }
      />

      {wallets.length === 0 ? (
        <section className="rounded-[30px] border border-[rgba(232,236,244,0.08)] bg-[#151921] px-6 py-14 text-center shadow-[0_20px_50px_rgba(4,6,10,0.34)] sm:px-8 sm:py-20">
          <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-[#1B202A] ring-1 ring-[#4FD1C5]/25 sm:h-24 sm:w-24">
            <Wallet className="h-10 w-10 text-[#4FD1C5] sm:h-12 sm:w-12" />
          </div>
          <h3 className="font-display mb-4 text-2xl text-[#F3F1EC]">
            No Wallets Tracked
          </h3>
          <p className="mx-auto max-w-md text-sm leading-relaxed text-[#A6ADBC] sm:text-base">
            Add a wallet address from the header to track PYTH governance stake,
            warmup, and unstaking. No wallet connection or signing required.
          </p>
        </section>
      ) : (
        <section className="space-y-7 pb-2">
          <SectionRule
            index="01"
            title="Wallet Portfolio"
            description="Review governance balances and staking accounts for each tracked wallet."
            right={
              <Badge
                variant="outline"
                className="font-data w-fit rounded-xl border-[#4FD1C5]/25 bg-[#1B202A] px-3 py-1 text-xs tabular-nums text-[#8CE6DD]"
              >
                {wallets.length} Active
              </Badge>
            }
          />

          <div className="space-y-8">
            {wallets.map((wallet) => (
              <WalletSection key={wallet.id} wallet={wallet} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
