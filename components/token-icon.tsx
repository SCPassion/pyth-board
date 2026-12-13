import Image from "next/image";

const TOKEN_ICONS = {
  PYTH: "/pyth.svg",
  USDC: "/usdc.webp",
  USDT: "/usdt.svg",
  SOL: "/sol.webp",
} as const;

export type TokenSymbol = keyof typeof TOKEN_ICONS;

/** Resolves a token symbol string to a supported local icon key, or null. */
export function resolveTokenSymbol(symbol: string): TokenSymbol | null {
  const normalized = symbol.trim().toUpperCase();
  if (normalized === "WSOL") return "SOL";
  if (normalized in TOKEN_ICONS) {
    return normalized as TokenSymbol;
  }
  return null;
}

export function TokenIcon({
  symbol,
  size = 18,
  className = "",
}: {
  symbol: TokenSymbol;
  size?: number;
  className?: string;
}) {
  return (
    <Image
      src={TOKEN_ICONS[symbol]}
      alt={symbol}
      title={symbol}
      width={size}
      height={size}
      className={`shrink-0 rounded-full ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

/** Renders a TokenIcon when a local asset exists for the symbol, otherwise null. */
export function MaybeTokenIcon({
  symbol,
  size = 16,
  className = "",
}: {
  symbol: string;
  size?: number;
  className?: string;
}) {
  const resolved = resolveTokenSymbol(symbol);
  if (!resolved) return null;
  return <TokenIcon symbol={resolved} size={size} className={className} />;
}

export function TokenUnitLabel({ symbol }: { symbol: TokenSymbol }) {
  return (
    <p className="font-data mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-[#8f88a9]">
      <TokenIcon symbol={symbol} size={12} />
      {symbol}
    </p>
  );
}
