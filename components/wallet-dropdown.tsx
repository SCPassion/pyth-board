"use client";

import type React from "react";

import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader, Plus, Trash2, Wallet, X } from "lucide-react";
import { useWalletInfosStore } from "@/store/store";
import { getGovernanceStakingInfo } from "@/action/pythActions";
import toast from "react-hot-toast";

interface WalletDropdownProps {
  isOpen: boolean;
  onClose: () => void;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

export function WalletDropdown({
  isOpen,
  onClose,
  containerRef,
}: WalletDropdownProps) {
  const { wallets, addWallet, removeWallet } = useWalletInfosStore();
  const [showAddForm, setShowAddForm] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Handle click outside to close dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      const clickedInsideContainer = containerRef?.current?.contains(target);

      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(target) &&
        !clickedInsideContainer
      ) {
        onClose();
      }
    }

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [containerRef, isOpen, onClose]);

  if (!isOpen) return null;

  // Change handleAddWallet to a client-side handler
  function handleAddWallet(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const name = String(formData.get("wallet-name") ?? "").trim();
    const address = String(formData.get("wallet-address") ?? "").trim();
    if (!name || !address || isLoading) return;

    if (wallets.some((wallet) => wallet.address === address)) {
      onClose();
      toast.error("This wallet address is already added.", {
        duration: 4000,
        style: {
          background: "#29161D",
          color: "#FDA4AF",
          border: "1px solid rgba(251,113,133,0.35)",
        },
      });
      return;
    }
    fetchPythStakingInfo(address, name);
  }

  async function fetchPythStakingInfo(walletAddress: string, name: string) {
    setIsLoading(true);
    try {
      const { info: pythStakingInfo, stakingAddress } =
        await getGovernanceStakingInfo(walletAddress);

      if (!pythStakingInfo) {
        throw new Error("Failed to fetch Pyth staking info");
      }

      addWallet({
        id: walletAddress,
        name,
        address: walletAddress,
        stakingAddress,
        stakingInfo: pythStakingInfo,
      });
      try {
        localStorage.setItem("wallets", JSON.stringify(useWalletInfosStore.getState().wallets));
      } catch { /* The wallet remains tracked if browser storage is unavailable. */ }
      setShowAddForm(false);

      // Success toast
      toast.success(`Wallet "${name}" added successfully!`, {
        duration: 4000,
        style: {
          background: "#132626",
          color: "#8CE6DD",
          border: "1px solid rgba(79,209,197,0.35)",
        },
      });
    } catch (error) {
      console.error("Error fetching Pyth staking info:", error);
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Failed to add wallet. Please try again later.";

      // Error toast with different styling
      toast.error(errorMessage, {
        duration: 5000,
        style: {
          background: "#29161D",
          color: "#FDA4AF",
          border: "1px solid rgba(251,113,133,0.35)",
        },
      });
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <>
      {/* Dropdown */}
      <Card
        ref={dropdownRef}
        className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100vh-6rem)] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-[24px] border-[rgba(232,236,244,0.16)] bg-[#151921] py-0 shadow-[0_24px_60px_rgba(4,6,10,0.58)] sm:max-h-[calc(100vh-8rem)]"
      >
        <CardHeader className="flex flex-row items-center justify-between px-6 pb-3 pt-6">
          <CardTitle className="font-display text-base font-medium text-[#F3F1EC] sm:text-lg">
            Manage wallets
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="h-8 w-8 cursor-pointer rounded-full p-0 text-[#A6ADBC] hover:bg-[rgba(232,236,244,0.06)] hover:text-[#F3F1EC]"
          >
            <X className="h-4 w-4" />
          </Button>
        </CardHeader>

        <CardContent className="space-y-4 px-6 pb-6">
          <div className="space-y-2">
            {wallets.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#1B202A] ring-1 ring-[rgba(232,236,244,0.08)]">
                  <Plus className="h-6 w-6 text-[#A6ADBC]" />
                </div>
                <p className="text-sm text-[#F3F1EC]/85">No wallets tracked</p>
                <p className="mt-1 text-xs text-[#6E7687]">
                  Track PYTH governance staking with a wallet address
                </p>
              </div>
            ) : (
              wallets.map((wallet) => (
                <div
                  key={wallet.id}
                  className="group rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] p-4 transition-colors duration-200 hover:border-[rgba(232,236,244,0.16)] hover:bg-[#232936]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-xl bg-[#E6B85C]/12 text-[#E6B85C] ring-1 ring-[#E6B85C]/25 sm:h-8 sm:w-8">
                        <Wallet className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:gap-1.5">
                        <p className="truncate text-sm font-medium text-[#F3F1EC] sm:text-base">
                          {wallet.name}
                        </p>
                        <p className="font-data break-all text-xs text-[#A6ADBC] sm:text-xs">
                          Solana:{" "}
                          {wallet.address.slice(0, 5) +
                            "..." +
                            wallet.address.slice(-4)}
                        </p>

                        <p className="font-data text-xs text-[#A6ADBC] tabular-nums">
                          Governance:{" "}
                          {wallet.stakingInfo?.kind === "governance"
                            ? `${wallet.stakingInfo.totalStakedPyth.toFixed(2)} PYTH`
                            : "Balance unavailable"}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-shrink-0 items-center gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeWallet(wallet.id);
                          localStorage.setItem(
                            "wallets",
                            JSON.stringify(
                              wallets.filter((w) => w.id !== wallet.id)
                            )
                          );
                          toast.success(
                            `Wallet "${wallet.name}" removed successfully!`,
                            {
                              duration: 3000,
                              style: {
                                background: "#132626",
                                color: "#8CE6DD",
                                border: "1px solid rgba(79,209,197,0.35)",
                              },
                            }
                          );
                          onClose();
                        }}
                        className="h-8 w-8 cursor-pointer rounded-full p-0 text-[#FB7185] transition-colors hover:bg-[#FB7185]/12 hover:text-[#FDA4AF]"
                      >
                        <Trash2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Add Wallet Form */}
          {showAddForm ? (
            <form
              onSubmit={handleAddWallet}
              className="flex-shrink-0 space-y-3 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#1B202A] p-4 transition-colors"
            >
              <p className="text-xs leading-relaxed text-[#A6ADBC]">Track governance balances across all staking accounts. No wallet connection or signing required.</p>
              <div className="space-y-2 sm:space-y-3">
                <Label htmlFor="wallet-name" className="text-sm text-[#F3F1EC]">
                  Wallet Name
                </Label>
                <Input
                  id="wallet-name"
                  name="wallet-name"
                  type="text"
                  placeholder="e.g., Trading Wallet"
                  className="rounded-xl border-[rgba(232,236,244,0.1)] bg-[#0D1014] text-sm text-[#F3F1EC] placeholder:text-[#6E7687] focus-visible:border-[#E6B85C]/50 focus-visible:ring-[#E6B85C]/25"
                  required
                />
              </div>
              <div className="space-y-2 sm:space-y-3">
                <Label
                  htmlFor="wallet-address"
                  className="text-sm text-[#F3F1EC]"
                >
                  Solana Wallet Address
                </Label>
                <Input
                  id="wallet-address"
                  name="wallet-address"
                  type="text"
                  placeholder="Enter Solana wallet address"
                  className="font-data rounded-xl border-[rgba(232,236,244,0.1)] bg-[#0D1014] text-xs text-[#F3F1EC] placeholder:text-[#6E7687] focus-visible:border-[#E6B85C]/50 focus-visible:ring-[#E6B85C]/25 sm:text-sm"
                  required
                />
              </div>
              <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                <Button
                  type="submit"
                  size="sm"
                  className="h-10 w-full rounded-xl bg-[#E6B85C] px-4 font-semibold text-[#0B0D11] transition-colors hover:bg-[#F5D58E] sm:w-auto"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <Loader className="mr-2 h-4 w-4 animate-spin" />
                  ) : null}
                  Add Wallet
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddForm(false)}
                  className="h-10 w-full rounded-xl border-[rgba(232,236,244,0.1)] bg-[#0D1014] text-[#A6ADBC] transition-colors hover:bg-[#232936] hover:text-[#F3F1EC] sm:w-auto"
                  disabled={isLoading}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button
              onClick={() => setShowAddForm(true)}
              className="h-11 w-full cursor-pointer gap-2 rounded-2xl bg-[#E6B85C] font-semibold text-[#0B0D11] transition-colors hover:bg-[#F5D58E]"
            >
              <Plus className="h-4 w-4" />
              Add New Wallet
            </Button>
          )}
        </CardContent>
      </Card>
    </>
  );
}
