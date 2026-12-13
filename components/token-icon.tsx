import Image from "next/image";

const TOKEN_ICONS = {
  PYTH: "/pyth.svg",
  USDC: "/usdc.webp",
  USDT: "/usdt.svg",
  SOL: "/sol.webp",
  JUP: "/tokens/jup.png",
  JITOSOL: "/tokens/jitosol.png",
  MSOL: "/tokens/msol.png",
  BSOL: "/tokens/bsol.png",
  PYUSD: "/tokens/pyusd.png",
  USDG: "/tokens/usdg.png",
  USDS: "/tokens/usds.webp",
  USD1: "/tokens/usd1.png",
  HNT: "/tokens/hnt.png",
  PUMP: "/tokens/pump.jpg",
  C98: "/tokens/c98.png",
  BONK: "/tokens/bonk.jpg",
  WIF: "/tokens/wif.jpg",
  RAY: "/tokens/ray.jpg",
  ORCA: "/tokens/orca.png",
  CBBTC: "/tokens/cbbtc.webp",
  WBTC: "/tokens/wbtc.png",
  WETH: "/tokens/weth.png",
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

/**
 * Renders a TokenIcon when a local asset exists for the symbol.
 * When `fallback` is true and no local icon exists, renders a circular
 * 2-character monogram badge (skipping aggregate buckets like "Other").
 */
export function MaybeTokenIcon({
  symbol,
  size = 16,
  className = "",
  fallback = false,
}: {
  symbol: string;
  size?: number;
  className?: string;
  fallback?: boolean;
}) {
  const resolved = resolveTokenSymbol(symbol);
  if (resolved) {
    return <TokenIcon symbol={resolved} size={size} className={className} />;
  }
  const trimmed = symbol.trim();
  if (!fallback || trimmed.length === 0 || trimmed.toLowerCase() === "other") {
    return null;
  }
  const clean = trimmed.replace(/^\$/, "").replace(/[^a-zA-Z0-9]/g, "");
  const monogram = clean.slice(0, 2).toUpperCase() || "?";
  return (
    <span
      aria-hidden="true"
      title={trimmed}
      className={`inline-flex shrink-0 items-center justify-center rounded-full border border-violet-300/25 bg-violet-400/15 font-data font-semibold uppercase leading-none text-violet-200 ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(8, Math.round(size * 0.48)),
      }}
    >
      {monogram}
    </span>
  );
}

export function TokenUnitLabel({ symbol }: { symbol: TokenSymbol }) {
  return (
    <p className="font-data mb-2 flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-[#8f88a9]">
      <TokenIcon symbol={symbol} size={12} />
      {symbol}
    </p>
  );
}
