import { describe, expect, it } from "vitest";
import { parseDexScreenerPythPools } from "@/lib/trading/pools";
import { PYTH_MINT, USDC_MINT, WSOL_MINT } from "@/lib/trading/constants";

describe("parseDexScreenerPythPools", () => {
  it("filters, normalizes, deduplicates, sorts, and caps to top 15 Solana PYTH pools", () => {
    const pairs = [
      // Non-solana chain should be ignored
      {
        chainId: "ethereum",
        dexId: "uniswap",
        pairAddress: "0x123",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: USDC_MINT, symbol: "USDC" },
        liquidity: { usd: 500_000 },
        volume: { h24: 500_000 },
      },
      // Low liquidity and volume should be ignored
      {
        chainId: "solana",
        dexId: "orca",
        labels: ["wp"],
        pairAddress: "TinyPool111111111111111111111111111111111111",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: WSOL_MINT, symbol: "SOL" },
        liquidity: { usd: 100 },
        volume: { h24: 10 },
      },
      // Reversed base/quote (SOL/PYTH) should still extract SOL as counter quote
      {
        chainId: "solana",
        dexId: "orca",
        labels: ["wp"],
        pairAddress: "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM",
        baseToken: { address: WSOL_MINT, symbol: "SOL" },
        quoteToken: { address: PYTH_MINT, symbol: "PYTH" },
        liquidity: { usd: 55_000 },
        volume: { h24: 170_000 },
      },
      // Duplicate pairAddress with lower score should be ignored
      {
        chainId: "solana",
        dexId: "orca",
        labels: ["wp"],
        pairAddress: "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: WSOL_MINT, symbol: "SOL" },
        liquidity: { usd: 50_000 },
        volume: { h24: 10_000 },
      },
      // Generate 16 additional Raydium/Meteora pools to verify top-15 cap
      ...Array.from({ length: 16 }, (_, idx) => ({
        chainId: "solana",
        dexId: idx % 2 === 0 ? "raydium" : "meteora",
        labels: [idx % 2 === 0 ? "CLMM" : "DLMM"],
        pairAddress: `PoolAddr${String(idx).padStart(2, "0")}1111111111111111111111111111111111`,
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: USDC_MINT, symbol: "USDC" },
        liquidity: { usd: 1_000 + idx * 500 },
        volume24hUsd: undefined,
        volume: { h24: 100 + idx * 1_000 },
      })),
    ];

    const parsed = parseDexScreenerPythPools(pairs);
    expect(parsed).toHaveLength(15);
    expect(parsed[0]).toEqual({
      poolAddress: "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM",
      dex: "Orca",
      poolType: "Whirlpool",
      quoteMint: WSOL_MINT,
      quoteSymbol: "SOL",
      liquidityUsd: 55_000,
      volume24hUsd: 170_000,
    });
    expect(parsed.some((p) => p.poolAddress === "TinyPool111111111111111111111111111111111111")).toBe(false);
    // Highest-volume extra pool (#15) is second; lowest-volume extra pool (#0) was capped out
    expect(parsed[1].poolAddress).toContain("PoolAddr15");
    expect(parsed.some((p) => p.poolAddress.includes("PoolAddr00"))).toBe(false);
  });

  it("throws on non-array payload", () => {
    expect(() => parseDexScreenerPythPools({ pairs: [] })).toThrow();
  });
});
