"use client"

import type React from "react"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

interface AddWalletDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAddWallet: (address: string, name: string) => void
}

export function AddWalletDialog({ open, onOpenChange, onAddWallet }: AddWalletDialogProps) {
  const [address, setAddress] = useState("")
  const [name, setName] = useState("")
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!address.trim() || !name.trim()) return

    setIsLoading(true)

    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 1000))

    onAddWallet(address.trim(), name.trim())
    setAddress("")
    setName("")
    setIsLoading(false)
    onOpenChange(false)
  }

  const isValidSolanaAddress = (addr: string) => {
    return addr.length >= 32 && addr.length <= 44 && /^[A-Za-z0-9]+$/.test(addr)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-[24px] border-[rgba(232,236,244,0.16)] bg-[#151921] text-[#F3F1EC] shadow-[0_28px_70px_rgba(4,6,10,0.58)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-xl font-medium text-[#F3F1EC]">Add New Wallet</DialogTitle>
          <DialogDescription className="text-[#A6ADBC]">Enter your Solana wallet address to track your PYTH governance staking.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="wallet-name" className="text-[#F3F1EC]">Wallet Name</Label>
            <Input
              id="wallet-name"
              placeholder="e.g., Main Wallet"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-xl border-[rgba(232,236,244,0.1)] bg-[#0D1014] text-[#F3F1EC] placeholder:text-[#6E7687] focus-visible:border-[#E6B85C]/50 focus-visible:ring-[#E6B85C]/25"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="wallet-address" className="text-[#F3F1EC]">Wallet Address</Label>
            <Input
              id="wallet-address"
              placeholder="Enter Solana wallet address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="font-data rounded-xl border-[rgba(232,236,244,0.1)] bg-[#0D1014] text-sm text-[#F3F1EC] placeholder:text-[#6E7687] focus-visible:border-[#E6B85C]/50 focus-visible:ring-[#E6B85C]/25"
              required
            />
            {address && !isValidSolanaAddress(address) && (
              <p className="text-sm text-[#FB7185]">Please enter a valid Solana address</p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isLoading}
              className="rounded-xl border-[rgba(232,236,244,0.12)] bg-[#0D1014] text-[#A6ADBC] hover:bg-[#1B202A] hover:text-[#F3F1EC]"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!address.trim() || !name.trim() || !isValidSolanaAddress(address) || isLoading}
              className="rounded-xl bg-[#E6B85C] font-semibold text-[#0B0D11] hover:bg-[#F5D58E]"
            >
              {isLoading ? "Adding..." : "Add Wallet"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
