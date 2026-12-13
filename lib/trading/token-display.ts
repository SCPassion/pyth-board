import { KNOWN_TOKENS } from "@/lib/trading/constants";

/** Additional Solana token mints resolved purely for frontend display. */
export const EXTRA_DISPLAY_TOKENS: Record<string, string> = {
  pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn: "PUMP",
  C98A4nkJXhpVZNAZdHUA95RpTF3T4whtQubL3YobiUX9: "C98",
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: "BONK",
  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: "WIF",
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": "RAY",
  orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE: "ORCA",
  cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij: "cbBTC",
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "WBTC",
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "WETH",
};

/**
 * Resolves a human-readable counter token ticker from its mint address first
 * (so previously indexed trades with truncated symbols like `pump…9Dfn` show
 * their real ticker immediately), falling back to the stored symbol or "SOL".
 */
export function resolveTradeCounterSymbol(
  counterMint?: string | null,
  counterSymbol?: string | null,
): string {
  if (counterMint) {
    const known = KNOWN_TOKENS[counterMint];
    if (known) return known.symbol;
    const extra = EXTRA_DISPLAY_TOKENS[counterMint];
    if (extra) return extra;
  }
  const trimmed = counterSymbol?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "SOL";
}
