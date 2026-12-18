"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import toast from "react-hot-toast";
import { cn } from "@/lib/utils";

interface CopyAddressButtonProps {
  address: string;
  className?: string;
}

export function CopyAddressButton({
  address,
  className,
}: CopyAddressButtonProps) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(address);
      setCopied(true);
      toast.success("Solana tip address copied");
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      toast.error("Could not copy address. Please select and copy manually.");
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? "Solana tip address copied" : "Copy Solana tip address"}
      className={cn(
        "inline-grid h-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-cyan-300/25 bg-cyan-300/12 px-4 text-sm font-medium text-cyan-50 transition-colors hover:bg-cyan-300/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300",
        copied && "border-emerald-300/35 bg-emerald-300/15 text-emerald-100",
        className
      )}
    >
      <span
        aria-hidden={copied ? true : undefined}
        className={cn(
          "col-start-1 row-start-1 inline-flex items-center justify-center gap-2 whitespace-nowrap",
          copied && "invisible"
        )}
      >
        <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Copy Address</span>
      </span>
      <span
        aria-hidden={copied ? undefined : true}
        className={cn(
          "col-start-1 row-start-1 inline-flex items-center justify-center gap-2 whitespace-nowrap",
          !copied && "invisible"
        )}
      >
        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Copied</span>
      </span>
      <span className="sr-only" aria-live="polite">
        {copied ? "Solana tip address copied" : ""}
      </span>
    </button>
  );
}
