"use client";

import { useState } from "react";
import Image from "next/image";
import stakingLocation from "@/public/pyth_stakingLocation.png";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { HelpCircle, X, ExternalLink } from "lucide-react";

export function StakingHelpPopup() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setIsOpen(true)}
        className="h-6 w-6 cursor-pointer p-1 text-[#A6ADBC] hover:text-[#F3F1EC]"
      >
        <HelpCircle className="h-4 w-4" />
        <span className="sr-only">Help - Where to find staking account</span>
      </Button>

      {isOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-50 bg-[#05070A]/75 backdrop-blur-[2px]"
            onClick={() => setIsOpen(false)}
          />

          {/* Popup */}
          <Card className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 transform overflow-y-auto rounded-[24px] border-[rgba(232,236,244,0.16)] bg-[#151921] shadow-[0_28px_70px_rgba(4,6,10,0.62)]">
            <CardHeader className="flex flex-row items-center justify-between pb-4">
              <CardTitle className="font-display text-xl font-medium text-[#F3F1EC]">
                Where to find your Staking Account Address
              </CardTitle>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsOpen(false)}
                className="rounded-full text-[#A6ADBC] hover:bg-[rgba(232,236,244,0.06)] hover:text-[#F3F1EC]"
              >
                <X className="h-5 w-5" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-4">
                <p className="leading-relaxed text-[#A6ADBC]">
                  To find your staking account address, follow these steps on{" "}
                  <a
                    href="https://staking.pyth.network"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#4FD1C5] underline underline-offset-2 hover:text-[#8CE6DD]"
                  >
                    staking.pyth.network
                    <ExternalLink className="h-3 w-3" />
                  </a>
                  :
                </p>

                <div className="rounded-xl border border-[rgba(232,236,244,0.08)] bg-[#0D1014] p-4">
                  <Image
                    src={stakingLocation}
                    alt="Pyth Network staking interface showing wallet management"
                    sizes="(max-width: 672px) 100vw, 592px"
                    className="h-auto w-full rounded-lg border border-[rgba(232,236,244,0.1)]"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#E6B85C] text-xs font-bold text-[#0B0D11]">
                      1
                    </div>
                    <div>
                      <p className="font-medium text-[#F3F1EC]">
                        Connect your Solana wallet
                      </p>
                      <p className="text-sm text-[#A6ADBC]">
                        Click &quot;Connect Wallet&quot; and connect your Solana wallet
                        (Phantom, Solflare, etc.)
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#E6B85C] text-xs font-bold text-[#0B0D11]">
                      2
                    </div>
                    <div>
                      <p className="font-medium text-[#F3F1EC]">
                        Navigate to &quot;Stake account&quot;
                      </p>
                      <p className="text-sm text-[#A6ADBC]">
                        Review your governance stake and its warmup or cooldown
                        status. Add your Solana wallet address to this dashboard;
                        staking accounts are discovered automatically.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-[#4FD1C5]/25 bg-[#4FD1C5]/[0.07] p-4">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-[#4FD1C5]">
                      <span className="text-xs font-bold text-[#0B0D11]">i</span>
                    </div>
                    <div>
                      <p className="text-sm font-medium text-[#8CE6DD]">
                        Important Note
                      </p>
                      <p className="text-sm text-[#A6ADBC]">
                        Use your Solana wallet address to track governance stake.
                        The dashboard discovers all Pyth staking accounts owned
                        by it. Wallets without governance positions show a zero
                        governance balance.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3 border-t border-[rgba(232,236,244,0.08)] pt-4">
                <Button
                  variant="outline"
                  onClick={() =>
                    window.open("https://staking.pyth.network", "_blank")
                  }
                  className="rounded-xl border-[#E6B85C]/35 bg-[#1B202A] text-[#F5D58E] hover:border-[#E6B85C]/55 hover:bg-[#232936]"
                >
                  <ExternalLink className="mr-2 h-4 w-4" />
                  Open Pyth Staking
                </Button>
                <Button
                  onClick={() => setIsOpen(false)}
                  className="rounded-xl bg-[#E6B85C] font-semibold text-[#0B0D11] hover:bg-[#F5D58E]"
                >
                  Got it!
                </Button>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
