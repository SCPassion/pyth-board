"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import toast from "react-hot-toast";
import { cn } from "@/lib/utils";

export interface CopyHashButtonProps {
  value: string;
  label?: string;
  toastMessage?: string;
  className?: string;
}

export function CopyHashButton({
  value,
  label,
  toastMessage,
  className,
}: CopyHashButtonProps) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const successMessage =
    toastMessage ?? (label ? `${label} copied` : "Copied to clipboard");

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(successMessage);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      toast.error("Could not copy value. Please select and copy manually.");
    }
  };

  const idleAriaLabel = label ? `Copy ${label}` : "Copy to clipboard";

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? successMessage : idleAriaLabel}
      title={copied ? successMessage : idleAriaLabel}
      className={cn(
        "relative inline-grid shrink-0 cursor-pointer place-items-center rounded-lg border border-[rgba(232,236,244,0.12)] bg-[#1B202A] text-[#A6ADBC] transition-colors hover:border-[#4FD1C5]/40 hover:bg-[#232936] hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]",
        label ? "h-8 px-2.5 text-xs font-medium" : "h-7 w-7",
        copied && "border-[#4FD1C5]/40 bg-[#4FD1C5]/12 text-[#8CE6DD]",
        className
      )}
    >
      <span
        aria-hidden={copied ? true : undefined}
        className={cn(
          "col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 whitespace-nowrap",
          copied && "invisible"
        )}
      >
        <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {label ? <span>{label}</span> : null}
      </span>
      <span
        aria-hidden={copied ? undefined : true}
        className={cn(
          "col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 whitespace-nowrap",
          !copied && "invisible"
        )}
      >
        <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {label ? <span>Copied</span> : null}
      </span>
      <span className="sr-only" aria-live="polite">
        {copied ? successMessage : ""}
      </span>
    </button>
  );
}
