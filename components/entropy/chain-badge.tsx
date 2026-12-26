import { cn } from "@/lib/utils";

export interface ChainBadgeProps {
  chainId: number;
  name: string;
  nativeSymbol?: string;
  compact?: boolean;
  variant?: "pill" | "plain";
  className?: string;
}

interface ChainVisual {
  initials: string;
  color: string;
}

const KNOWN_CHAINS: Readonly<Record<number, ChainVisual>> = {
  10: { initials: "OP", color: "#F87171" },
  143: { initials: "MON", color: "#A78BFA" },
  146: { initials: "S", color: "#FB923C" },
  999: { initials: "HYP", color: "#34D399" },
  1868: { initials: "SON", color: "#4FD1C5" },
  8217: { initials: "KAI", color: "#A3E635" },
  8453: { initials: "BAS", color: "#3B82F6" },
  33139: { initials: "APE", color: "#E6B85C" },
  42161: { initials: "ARB", color: "#38BDF8" },
  42793: { initials: "XTZ", color: "#2DD4BF" },
  57073: { initials: "INK", color: "#F472B6" },
  80094: { initials: "BER", color: "#F59E0B" },
};

const FALLBACK_COLORS = [
  "#4FD1C5",
  "#E6B85C",
  "#60A5FA",
  "#A78BFA",
  "#34D399",
  "#FB923C",
  "#F472B6",
  "#38BDF8",
] as const;

function deriveInitials(name: string, nativeSymbol?: string): string {
  const symbol = nativeSymbol?.trim().replace(/[^a-zA-Z0-9]/g, "");
  if (symbol && symbol.length <= 3) {
    return symbol.toUpperCase();
  }

  const words = name
    .trim()
    .split(/[\s\-_]+/)
    .map((part) => part.replace(/[^a-zA-Z0-9]/g, ""))
    .filter(Boolean);

  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }

  const cleaned = words[0] ?? "CH";
  return cleaned.slice(0, 3).toUpperCase();
}

function getFallbackVisual(
  chainId: number,
  name: string,
  nativeSymbol?: string
): ChainVisual {
  const seed = Math.abs(chainId) + name.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const color = FALLBACK_COLORS[seed % FALLBACK_COLORS.length];
  return {
    initials: deriveInitials(name, nativeSymbol),
    color,
  };
}

export function getChainColor(chainId: number, name: string): string {
  return (KNOWN_CHAINS[chainId] ?? getFallbackVisual(chainId, name)).color;
}

export function ChainBadge({
  chainId,
  name,
  nativeSymbol,
  compact = false,
  variant = "pill",
  className,
}: ChainBadgeProps) {
  const visual = KNOWN_CHAINS[chainId] ?? getFallbackVisual(chainId, name, nativeSymbol);

  return (
    <span
      title={nativeSymbol ? `${name} (${nativeSymbol} · ID ${chainId})` : `${name} (ID ${chainId})`}
      className={cn(
        variant === "plain"
          ? cn(
              "inline-flex min-w-0 max-w-full items-center gap-1.5 text-[#F3F1EC]",
              compact ? "text-[11px]" : "text-xs"
            )
          : cn(
              "inline-flex min-w-0 max-w-full items-center rounded-full border border-[rgba(232,236,244,0.1)] bg-[#1B202A]/85 text-[#F3F1EC]",
              compact ? "gap-1.5 px-2 py-0.5 text-[11px]" : "gap-2 px-2.5 py-1 text-xs"
            ),
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "font-data inline-flex shrink-0 items-center justify-center rounded-full font-semibold leading-none tracking-[0.04em]",
          compact ? "h-4 min-w-4 px-1 text-[9px]" : "h-5 min-w-5 px-1.5 text-[9.5px]"
        )}
        style={{
          backgroundColor: `${visual.color}1F`,
          color: visual.color,
          boxShadow: `inset 0 0 0 1px ${visual.color}4A`,
        }}
      >
        {visual.initials}
      </span>
      <span className="truncate font-medium">{name}</span>
      {!compact && nativeSymbol ? (
        <span className="font-data hidden shrink-0 text-[10px] tracking-[0.06em] text-[#A6ADBC] sm:inline">
          {nativeSymbol}
        </span>
      ) : null}
    </span>
  );
}
