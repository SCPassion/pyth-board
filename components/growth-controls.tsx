"use client";

import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const growthSelectClassName = "min-h-9 rounded-lg border border-[rgba(232,236,244,0.16)] bg-[#232936] px-3 py-1.5 text-xs font-medium text-[#F3F1EC] transition-colors hover:border-[#E6B85C]/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]";
export const growthActionClassName = "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-[rgba(232,236,244,0.16)] bg-[#1B202A] px-3 py-1.5 text-xs font-medium text-[#A6ADBC] transition-colors hover:border-[#E6B85C]/40 hover:bg-[#232936] hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]";

export function growthFilterClassName(active: boolean) {
  return cn("inline-flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#E6B85C]",
    active ? "border-[#E6B85C]/45 bg-[#E6B85C]/14 text-[#F5D58E]" : "border-[rgba(232,236,244,0.12)] bg-[#1B202A] text-[#A6ADBC] hover:border-[rgba(232,236,244,0.24)] hover:bg-[#232936] hover:text-[#F3F1EC]");
}

/** The same selected-state treatment for compact periods and more prominent view switches. */
export function GrowthSegmentedControl<T extends string>({ label, value, options, onChange, size = "sm", className }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: LucideIcon }[];
  onChange: (value: T) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  return <div role="group" aria-label={label} className={cn("inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-xl border border-[rgba(232,236,244,0.12)] bg-[#101318] p-1", className)}>
    {options.map(option => {
      const selected = value === option.value;
      const Icon = option.icon;
      return <button key={option.value} type="button" aria-pressed={selected} onClick={() => onChange(option.value)}
        className={cn("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]",
          size === "md" ? "min-h-10 px-4 py-2 text-sm" : "min-h-8 px-3 py-1.5 text-xs",
          selected ? "border-[#E6B85C]/45 bg-[#E6B85C]/16 text-[#F5D58E] shadow-sm" : "border-transparent text-[#A6ADBC] hover:border-[rgba(232,236,244,0.12)] hover:bg-[#1B202A] hover:text-[#F3F1EC]")}>
        {Icon && <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />}
        {option.label}
      </button>;
    })}
  </div>;
}
