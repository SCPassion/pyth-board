import { describe, expect, it, vi } from "vitest";
import {
  parseDexScreenerPythPools,
  resolvePoolPythVaults,
} from "@/lib/trading/pools";
import { DEX_PROGRAMS, PYTH_MINT, USDC_MINT, WSOL_MINT } from "@/lib/trading/constants";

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

  it("normalizes Meteora DYN/DYN2, Phoenix, and Raydium LaunchLab labels to match DEX_PROGRAMS", () => {
    const dexProgramNames = new Set(Object.values(DEX_PROGRAMS));
    const parsed = parseDexScreenerPythPools([
      {
        chainId: "solana",
        dexId: "meteora",
        labels: ["DYN"],
        pairAddress: "MetDyn1111111111111111111111111111111111111",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: USDC_MINT, symbol: "USDC" },
        liquidity: { usd: 20_000 },
        volume: { h24: 10_000 },
      },
      {
        chainId: "solana",
        dexId: "meteora",
        labels: ["DYN2"],
        pairAddress: "MetDyn2111111111111111111111111111111111111",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: WSOL_MINT, symbol: "SOL" },
        liquidity: { usd: 20_000 },
        volume: { h24: 9_000 },
      },
      {
        chainId: "solana",
        dexId: "phoenix",
        pairAddress: "PhxPool111111111111111111111111111111111111",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: USDC_MINT, symbol: "USDC" },
        liquidity: { usd: 20_000 },
        volume: { h24: 8_000 },
      },
      {
        chainId: "solana",
        dexId: "raydium",
        labels: ["LaunchLab"],
        pairAddress: "RayLaunch1111111111111111111111111111111111",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: WSOL_MINT, symbol: "SOL" },
        liquidity: { usd: 10_000 },
        volume: { h24: 7_000 },
      },
    ]);

    expect(parsed.map((p) => `${p.dex} ${p.poolType}`.trim())).toEqual([
      "Meteora Pools",
      "Meteora DAMM v2",
      "Phoenix",
      "Raydium LaunchLab",
    ]);
    for (const pool of parsed) {
      expect(dexProgramNames.has(`${pool.dex} ${pool.poolType}`.trim())).toBe(true);
    }
  });

  it("weights 24h volume strongly over idle high-TVL liquidity", () => {
    const parsed = parseDexScreenerPythPools([
      {
        chainId: "solana",
        dexId: "orca",
        labels: ["wp"],
        pairAddress: "IdleHighTvl11111111111111111111111111111111",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: USDC_MINT, symbol: "USDC" },
        liquidity: { usd: 200_000 },
        volume: { h24: 0 },
      },
      {
        chainId: "solana",
        dexId: "raydium",
        labels: ["CLMM"],
        pairAddress: "ActiveLowTvl1111111111111111111111111111111",
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: WSOL_MINT, symbol: "SOL" },
        liquidity: { usd: 5_000 },
        volume: { h24: 15_000 },
      },
    ]);

    expect(parsed[0].poolAddress).toBe("ActiveLowTvl1111111111111111111111111111111");
    expect(parsed[1].poolAddress).toBe("IdleHighTvl11111111111111111111111111111111");
  });
});

describe("resolvePoolPythVaults", () => {
  it("retries via postRpcJson on HTTP 429 and JSON-RPC -32429 before returning deduplicated vaults", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response("Too Many Requests", { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32429, message: "max usage reached" },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              value: [
                { pubkey: "VaultA1111111111111111111111111111111111111" },
                { pubkey: "VaultA1111111111111111111111111111111111111" },
                { pubkey: "VaultB1111111111111111111111111111111111111" },
              ],
            },
          }),
          { status: 200 },
        ),
      );

    const vaults = await resolvePoolPythVaults(
      "https://rpc.example",
      "PoolAddr11111111111111111111111111111111111",
      fetcher,
      { baseDelayMs: 1 },
    );

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(vaults).toEqual([
      "VaultA1111111111111111111111111111111111111",
      "VaultB1111111111111111111111111111111111111",
    ]);
  });

  it("returns empty array cleanly when RPC persistently fails", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("Bad Request", { status: 400 }));
    const vaults = await resolvePoolPythVaults(
      "https://rpc.example",
      "PoolAddr11111111111111111111111111111111111",
      fetcher,
      { baseDelayMs: 1 },
    );
    expect(vaults).toEqual([]);
  });
});
