import { describe, expect, it, vi } from "vitest";
import {
  MAX_TRACKED_POOLS,
  ON_CHAIN_DEX_POOL_LABELS,
  decodePoolPythVaultFromAccountData,
  encodeBase58,
  fetchMultiSourcePythPools,
  parseDexScreenerPythPools,
  parseGeckoTerminalPythPools,
  resolveDexAndPoolTypeFromOwnerProgram,
  resolvePoolPythVaults,
  resolvePoolsPythVaultsBatch,
} from "@/lib/trading/pools";
import {
  DEX_PROGRAMS,
  HNT_MINT,
  METEORA_DYNAMIC_VAULT_PROGRAM,
  PYTH_MINT,
  USDC_MINT,
  WSOL_MINT,
} from "@/lib/trading/constants";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function decodeBase58(input: string): Uint8Array {
  let leadingOnes = 0;
  while (leadingOnes < input.length && input[leadingOnes] === "1") {
    leadingOnes++;
  }
  const bytes: number[] = [0];
  for (let i = leadingOnes; i < input.length; i++) {
    const val = BASE58_ALPHABET.indexOf(input[i]);
    if (val < 0) throw new Error(`Invalid base58 char: ${input[i]}`);
    let carry = val;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(leadingOnes + (leadingOnes < input.length ? bytes.length : 0));
  if (leadingOnes < input.length) {
    for (let i = 0; i < bytes.length; i++) {
      out[out.length - 1 - i] = bytes[i];
    }
  }
  if (out.length === 32) return out;
  const padded = new Uint8Array(32);
  padded.set(out, 32 - out.length);
  return padded;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function buildPoolBuffer(
  size: number,
  writes: Array<{ offset: number; pubkey: string }>,
): Uint8Array {
  const buf = new Uint8Array(size);
  for (const { offset, pubkey } of writes) {
    buf.set(decodeBase58(pubkey), offset);
  }
  return buf;
}

describe("parseDexScreenerPythPools", () => {
  it("filters, normalizes, deduplicates, sorts, and caps to top 30 Solana PYTH pools", () => {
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
      // Duplicate pairAddress with lower score should merge via max()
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
      // Generate 32 additional Raydium/Meteora pools to verify top-30 cap
      ...Array.from({ length: 32 }, (_, idx) => ({
        chainId: "solana",
        dexId: idx % 2 === 0 ? "raydium" : "meteora",
        labels: [idx % 2 === 0 ? "CLMM" : "DLMM"],
        pairAddress: `PoolAddr${String(idx).padStart(2, "0")}1111111111111111111111111111111111`,
        baseToken: { address: PYTH_MINT, symbol: "PYTH" },
        quoteToken: { address: USDC_MINT, symbol: "USDC" },
        liquidity: { usd: 1_000 + idx * 500 },
        volume: { h24: 100 + idx * 1_000 },
      })),
    ];

    const parsed = parseDexScreenerPythPools(pairs);
    expect(parsed).toHaveLength(MAX_TRACKED_POOLS);
    expect(parsed[0]).toEqual({
      poolAddress: "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM",
      dex: "Orca",
      poolType: "Whirlpool",
      quoteMint: WSOL_MINT,
      quoteSymbol: "SOL",
      liquidityUsd: 55_000,
      volume24hUsd: 170_000,
    });
    expect(parsed.some((p) => p.poolAddress === "TinyPool111111111111111111111111111111111111")).toBe(
      false,
    );
    expect(parsed[1].poolAddress).toContain("PoolAddr31");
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

describe("parseGeckoTerminalPythPools & fetchMultiSourcePythPools", () => {
  it("parses GeckoTerminal JSON:API pools, normalizes DEX slugs, extracts txns24h, and applies enter filter", () => {
    const payload = {
      data: [
        {
          id: "solana_36Rk6HH9j1jAqGbWTvPs6gbVYDgRjpex4RDv9689KfZA",
          type: "pool",
          attributes: {
            name: "HNT / PYTH 0.3%",
            address: "36Rk6HH9j1jAqGbWTvPs6gbVYDgRjpex4RDv9689KfZA",
            reserve_in_usd: "4200.50",
            volume_usd: { h24: "1375.25" },
            transactions: { h24: { buys: 120, sells: 121 } },
          },
          relationships: {
            base_token: { data: { id: `solana_${HNT_MINT}` } },
            quote_token: { data: { id: `solana_${PYTH_MINT}` } },
            dex: { data: { id: "orca" } },
          },
        },
        {
          id: "solana_ActiveLiqPool111111111111111111111111111",
          type: "pool",
          attributes: {
            name: "PYTH / USDC",
            address: "ActiveLiqPool111111111111111111111111111",
            reserve_in_usd: "2500",
            volume_usd: { h24: "20" }, // <$50 vol, but liq>=2000 & txns>=5 => passes!
            transactions: { h24: { buys: 3, sells: 4 } },
          },
          relationships: {
            base_token: { data: { id: `solana_${PYTH_MINT}` } },
            quote_token: { data: { id: `solana_${USDC_MINT}` } },
            dex: { data: { id: "raydium-clmm" } },
          },
        },
        {
          id: "solana_DeadLiqPool11111111111111111111111111111",
          type: "pool",
          attributes: {
            name: "PYTH / USDC",
            address: "DeadLiqPool11111111111111111111111111111",
            reserve_in_usd: "8000",
            volume_usd: { h24: "10" }, // <$50 vol AND txns=2 < 5 => rejected!
            transactions: { h24: { buys: 1, sells: 1 } },
          },
          relationships: {
            base_token: { data: { id: `solana_${PYTH_MINT}` } },
            quote_token: { data: { id: `solana_${USDC_MINT}` } },
            dex: { data: { id: "meteora-dlmm" } },
          },
        },
      ],
    };

    const parsed = parseGeckoTerminalPythPools(payload);
    expect(parsed).toEqual([
      {
        poolAddress: "36Rk6HH9j1jAqGbWTvPs6gbVYDgRjpex4RDv9689KfZA",
        dex: "Orca",
        poolType: "Whirlpool",
        quoteMint: HNT_MINT,
        quoteSymbol: "HNT",
        liquidityUsd: 4200.5,
        volume24hUsd: 1375.25,
        txns24h: 241,
      },
      {
        poolAddress: "ActiveLiqPool111111111111111111111111111",
        dex: "Raydium",
        poolType: "CLMM",
        quoteMint: USDC_MINT,
        quoteSymbol: "USDC",
        liquidityUsd: 2500,
        volume24hUsd: 20,
        txns24h: 7,
      },
    ]);

    expect(() => parseGeckoTerminalPythPools({ invalid: true })).toThrow();
  });

  it("unions GeckoTerminal (p1+p2) + DexScreener taking max volume/liq/txns24h and tolerates single-source failure", async () => {
    const sharedPool = "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM";
    const gtOnlyPool = "36Rk6HH9j1jAqGbWTvPs6gbVYDgRjpex4RDv9689KfZA";
    const dsOnlyPool = "9n3dSLrERZQp95dHXywft7xV8D8xnGFLaUHtEhQVaXaC";

    const fetcher = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("geckoterminal") && url.includes("page=1")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                attributes: {
                  address: sharedPool,
                  reserve_in_usd: "55000",
                  volume_usd: { h24: "158250" }, // higher than DS!
                  transactions: { h24: { buys: 500, sells: 450 } },
                },
                relationships: {
                  base_token: { data: { id: `solana_${PYTH_MINT}` } },
                  quote_token: { data: { id: `solana_${WSOL_MINT}` } },
                  dex: { data: { id: "orca" } },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("geckoterminal") && url.includes("page=2")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                attributes: {
                  name: "HNT / PYTH 0.3%",
                  address: gtOnlyPool,
                  reserve_in_usd: "4500",
                  volume_usd: { h24: "1375" },
                  transactions: { h24: { buys: 120, sells: 121 } },
                },
                relationships: {
                  base_token: { data: { id: `solana_${HNT_MINT}` } },
                  quote_token: { data: { id: `solana_${PYTH_MINT}` } },
                  dex: { data: { id: "orca" } },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([
          {
            chainId: "solana",
            dexId: "orca",
            labels: ["wp"],
            pairAddress: sharedPool,
            baseToken: { address: PYTH_MINT, symbol: "PYTH" },
            quoteToken: { address: WSOL_MINT, symbol: "SOL" },
            liquidity: { usd: 62_000 }, // higher than GT!
            volume: { h24: 68_715 },
            txns: { h24: { buys: 600, sells: 600 } }, // higher than GT!
          },
          {
            chainId: "solana",
            dexId: "raydium",
            labels: ["CLMM"],
            pairAddress: dsOnlyPool,
            baseToken: { address: PYTH_MINT, symbol: "PYTH" },
            quoteToken: { address: WSOL_MINT, symbol: "SOL" },
            liquidity: { usd: 210_000 },
            volume: { h24: 150_000 },
            txns: { h24: { buys: 400, sells: 410 } },
          },
        ]),
        { status: 200 },
      );
    });

    const pools = await fetchMultiSourcePythPools(fetcher);
    expect(pools).toHaveLength(3);
    expect(pools[0]).toEqual({
      poolAddress: sharedPool,
      dex: "Orca",
      poolType: "Whirlpool",
      quoteMint: WSOL_MINT,
      quoteSymbol: "SOL",
      liquidityUsd: 62_000,
      volume24hUsd: 158_250,
      txns24h: 1_200,
    });
    expect(pools[1].poolAddress).toBe(dsOnlyPool);
    expect(pools[2].poolAddress).toBe(gtOnlyPool);

    // Tolerates GeckoTerminal failure when DexScreener succeeds
    const gtFailFetcher = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("geckoterminal")) {
        return new Response("Rate Limited", { status: 429 });
      }
      return new Response(
        JSON.stringify([
          {
            chainId: "solana",
            dexId: "raydium",
            labels: ["CLMM"],
            pairAddress: dsOnlyPool,
            baseToken: { address: PYTH_MINT, symbol: "PYTH" },
            quoteToken: { address: WSOL_MINT, symbol: "SOL" },
            liquidity: { usd: 50_000 },
            volume: { h24: 50_000 },
          },
        ]),
        { status: 200 },
      );
    });
    const dsOnlyResult = await fetchMultiSourcePythPools(gtFailFetcher);
    expect(dsOnlyResult).toHaveLength(1);
    expect(dsOnlyResult[0].poolAddress).toBe(dsOnlyPool);

    // Throws when BOTH sources fail
    const allFailFetcher = vi.fn().mockResolvedValue(new Response("Down", { status: 503 }));
    await expect(fetchMultiSourcePythPools(allFailFetcher)).rejects.toThrow(
      "All pool discovery sources failed",
    );
  });

  it("prefers specific DexScreener poolTypes (DLMM, CPMM) over generic GeckoTerminal Pools/AMM labels", async () => {
    const meteoraDlmmPool = "6UJJapja111111111111111111111111111111111111";
    const raydiumCpmmPool = "EAFMNQMH111111111111111111111111111111111111";

    const fetcher = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("geckoterminal") && url.includes("page=1")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                attributes: {
                  address: meteoraDlmmPool,
                  reserve_in_usd: "12000",
                  volume_usd: { h24: "2500" },
                  transactions: { h24: { buys: 20, sells: 18 } },
                },
                relationships: {
                  base_token: { data: { id: `solana_${PYTH_MINT}` } },
                  quote_token: { data: { id: `solana_${WSOL_MINT}` } },
                  dex: { data: { id: "meteora" } }, // generic -> Meteora Pools
                },
              },
              {
                attributes: {
                  address: raydiumCpmmPool,
                  reserve_in_usd: "8000",
                  volume_usd: { h24: "1200" },
                  transactions: { h24: { buys: 15, sells: 10 } },
                },
                relationships: {
                  base_token: { data: { id: `solana_${PYTH_MINT}` } },
                  quote_token: { data: { id: `solana_${USDC_MINT}` } },
                  dex: { data: { id: "raydium" } }, // generic -> Raydium AMM
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("geckoterminal") && url.includes("page=2")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            chainId: "solana",
            dexId: "meteora",
            labels: ["DLMM"],
            pairAddress: meteoraDlmmPool,
            baseToken: { address: PYTH_MINT, symbol: "PYTH" },
            quoteToken: { address: WSOL_MINT, symbol: "SOL" },
            liquidity: { usd: 11_000 },
            volume: { h24: 2_000 },
          },
          {
            chainId: "solana",
            dexId: "raydium",
            labels: ["CPMM"],
            pairAddress: raydiumCpmmPool,
            baseToken: { address: PYTH_MINT, symbol: "PYTH" },
            quoteToken: { address: USDC_MINT, symbol: "USDC" },
            liquidity: { usd: 7_500 },
            volume: { h24: 1_000 },
          },
        ]),
        { status: 200 },
      );
    });

    const pools = await fetchMultiSourcePythPools(fetcher);
    const byAddr = new Map(pools.map((p) => [p.poolAddress, p]));
    expect(byAddr.get(meteoraDlmmPool)).toMatchObject({
      dex: "Meteora",
      poolType: "DLMM",
    });
    expect(byAddr.get(raydiumCpmmPool)).toMatchObject({
      dex: "Raydium",
      poolType: "CPMM",
    });
  });
});

describe("resolveDexAndPoolTypeFromOwnerProgram", () => {
  it("maps every known on-chain DEX program ID cleanly and matches DEX_PROGRAMS", () => {
    expect(
      resolveDexAndPoolTypeFromOwnerProgram("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc"),
    ).toEqual({ dex: "Orca", poolType: "Whirlpool" });
    expect(
      resolveDexAndPoolTypeFromOwnerProgram("CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK"),
    ).toEqual({ dex: "Raydium", poolType: "CLMM" });
    expect(
      resolveDexAndPoolTypeFromOwnerProgram("CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C"),
    ).toEqual({ dex: "Raydium", poolType: "CPMM" });
    expect(
      resolveDexAndPoolTypeFromOwnerProgram("675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8"),
    ).toEqual({ dex: "Raydium", poolType: "AMM" });
    expect(
      resolveDexAndPoolTypeFromOwnerProgram("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo"),
    ).toEqual({ dex: "Meteora", poolType: "DLMM" });
    expect(
      resolveDexAndPoolTypeFromOwnerProgram("Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB"),
    ).toEqual({ dex: "Meteora", poolType: "Pools" });
    expect(
      resolveDexAndPoolTypeFromOwnerProgram("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"),
    ).toEqual({ dex: "Meteora", poolType: "DAMM v2" });

    // Every explicit ON_CHAIN_DEX_POOL_LABELS entry and every DEX_PROGRAMS entry round-trips identically
    for (const [programId, expectedFull] of Object.entries(DEX_PROGRAMS)) {
      const resolved = resolveDexAndPoolTypeFromOwnerProgram(programId);
      expect(resolved, programId).not.toBeNull();
      expect([resolved!.dex, resolved!.poolType].filter(Boolean).join(" ")).toBe(expectedFull);
    }
    for (const [programId, label] of Object.entries(ON_CHAIN_DEX_POOL_LABELS)) {
      expect([label.dex, label.poolType].filter(Boolean).join(" ")).toBe(DEX_PROGRAMS[programId]);
    }

    expect(resolveDexAndPoolTypeFromOwnerProgram("UnknownProg1111111111111111111111111111111")).toBeNull();
    expect(resolveDexAndPoolTypeFromOwnerProgram(undefined)).toBeNull();
  });
});

describe("encodeBase58 & decodePoolPythVaultFromAccountData", () => {
  it("encodes 32-byte Solana pubkeys accurately including leading zeros", () => {
    expect(encodeBase58(new Uint8Array(32))).toBe("11111111111111111111111111111111");
    expect(encodeBase58(decodeBase58(PYTH_MINT))).toBe(PYTH_MINT);
    expect(encodeBase58(decodeBase58(WSOL_MINT))).toBe(WSOL_MINT);
    expect(encodeBase58(decodeBase58(USDC_MINT))).toBe(USDC_MINT);
  });

  it("decodes exact verified byte offsets across all 7 DEXes and Meteora DynVault PDA", () => {
    const vaultA = "9xE5nckYaxJ2Bq8gt7xcGRKcUMvHWpxUEAWh8ZU3bppQ";
    const vaultB = "CKzYCVH5opbXrC9Zt2g4o8Pee1oaKGPbEDozhWdJqRdg";
    const dynVaultPda = "8ibuDTaKWRopXKSgkAWZ1qdcdDkz5rtAdoK8t7Qgq97D";
    const sharedMeteoraPythVault = "CfeackFTVg5zE7MgckmYS6LhVcfEU27pt9UrTS8WZAK2";

    const cases: Array<{
      name: string;
      owner: string;
      size: number;
      mintA: number;
      mintB: number;
      vaultAOffset: number;
      vaultBOffset: number;
      isDyn?: boolean;
    }> = [
      {
        name: "Orca Whirlpool",
        owner: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
        size: 653,
        mintA: 101,
        mintB: 181,
        vaultAOffset: 133,
        vaultBOffset: 213,
      },
      {
        name: "Raydium CLMM",
        owner: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
        size: 1544,
        mintA: 73,
        mintB: 105,
        vaultAOffset: 137,
        vaultBOffset: 169,
      },
      {
        name: "Raydium CPMM",
        owner: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
        size: 637,
        mintA: 168,
        mintB: 200,
        vaultAOffset: 72,
        vaultBOffset: 104,
      },
      {
        name: "Raydium AMM V4",
        owner: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
        size: 752,
        mintA: 400,
        mintB: 432,
        vaultAOffset: 336,
        vaultBOffset: 368,
      },
      {
        name: "Meteora DLMM",
        owner: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
        size: 904,
        mintA: 88,
        mintB: 120,
        vaultAOffset: 152,
        vaultBOffset: 184,
      },
      {
        name: "Meteora DYN",
        owner: "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB",
        size: 944,
        mintA: 40,
        mintB: 72,
        vaultAOffset: 104,
        vaultBOffset: 136,
        isDyn: true,
      },
      {
        name: "Meteora DAMM v2",
        owner: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
        size: 1112,
        mintA: 168,
        mintB: 200,
        vaultAOffset: 232,
        vaultBOffset: 264,
      },
    ];

    for (const c of cases) {
      // PYTH as mintA
      const bufA = buildPoolBuffer(c.size, [
        { offset: c.mintA, pubkey: PYTH_MINT },
        { offset: c.mintB, pubkey: WSOL_MINT },
        { offset: c.vaultAOffset, pubkey: c.isDyn ? dynVaultPda : vaultA },
        { offset: c.vaultBOffset, pubkey: vaultB },
      ]);
      expect(decodePoolPythVaultFromAccountData(c.owner, bufA), `${c.name} mintA`).toEqual(
        c.isDyn ? { dynamicVaultPda: dynVaultPda } : { vaultAddress: vaultA },
      );

      // PYTH as mintB
      const bufB = buildPoolBuffer(c.size, [
        { offset: c.mintA, pubkey: USDC_MINT },
        { offset: c.mintB, pubkey: PYTH_MINT },
        { offset: c.vaultAOffset, pubkey: vaultA },
        { offset: c.vaultBOffset, pubkey: c.isDyn ? dynVaultPda : vaultB },
      ]);
      expect(decodePoolPythVaultFromAccountData(c.owner, bufB), `${c.name} mintB`).toEqual(
        c.isDyn ? { dynamicVaultPda: dynVaultPda } : { vaultAddress: vaultB },
      );

      // Truncated buffer rejected
      expect(
        decodePoolPythVaultFromAccountData(c.owner, bufA.subarray(0, c.size - 1)),
        `${c.name} truncated`,
      ).toBeNull();
    }

    // Meteora DynVault PDA (1232B, token_vault @ 19, mint @ 83)
    const dynBuf = buildPoolBuffer(1232, [
      { offset: 19, pubkey: sharedMeteoraPythVault },
      { offset: 83, pubkey: PYTH_MINT },
    ]);
    expect(decodePoolPythVaultFromAccountData(METEORA_DYNAMIC_VAULT_PROGRAM, dynBuf)).toEqual({
      vaultAddress: sharedMeteoraPythVault,
    });

    // Unknown program or non-PYTH pair returns null
    expect(decodePoolPythVaultFromAccountData("UnknownProg1111111111111111111111111111111", dynBuf)).toBeNull();
  });
});

describe("resolvePoolsPythVaultsBatch", () => {
  it("batches 7-DEX decoding, Meteora DYN 2nd hop, unknown DEX fallback, and jsonParsed verification", async () => {
    const orcaPool = "8erNF5u3CHrqZJXtkfY8CjSxFYF1yqHmN8uDbAhk6tWM";
    const meteoraDynPool = "HghWoQ1111111111111111111111111111111111111";
    const unknownDexPool = "UnknownDexPool11111111111111111111111111111";
    const drainedPool = "DrainedPool11111111111111111111111111111111";

    const orcaVault = "9xE5nckYaxJ2Bq8gt7xcGRKcUMvHWpxUEAWh8ZU3bppQ";
    const dynVaultPda = "8ibuDTaKWRopXKSgkAWZ1qdcdDkz5rtAdoK8t7Qgq97D";
    const meteoraSharedVault = "CfeackFTVg5zE7MgckmYS6LhVcfEU27pt9UrTS8WZAK2";
    const fallbackVault = "FallbackVault111111111111111111111111111111";
    const drainedVault = "CKzYCVH5opbXrC9Zt2g4o8Pee1oaKGPbEDozhWdJqRdg";

    const orcaBuf = buildPoolBuffer(653, [
      { offset: 101, pubkey: PYTH_MINT },
      { offset: 181, pubkey: WSOL_MINT },
      { offset: 133, pubkey: orcaVault },
    ]);
    const dynPoolBuf = buildPoolBuffer(944, [
      { offset: 40, pubkey: WSOL_MINT },
      { offset: 72, pubkey: PYTH_MINT },
      { offset: 136, pubkey: dynVaultPda },
    ]);
    const dynPdaBuf = buildPoolBuffer(1232, [
      { offset: 19, pubkey: meteoraSharedVault },
      { offset: 83, pubkey: PYTH_MINT },
    ]);
    const drainedBuf = buildPoolBuffer(637, [
      { offset: 168, pubkey: PYTH_MINT },
      { offset: 200, pubkey: USDC_MINT },
      { offset: 72, pubkey: drainedVault },
    ]);

    const fetcher = vi.fn().mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
      if (body.method === "getMultipleAccounts") {
        const addrs = body.params[0] as string[];
        const cfg = body.params[1] as { encoding: string };
        if (cfg.encoding === "base64" && addrs.includes(orcaPool)) {
          return new Response(
            JSON.stringify({
              result: {
                value: [
                  {
                    owner: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
                    data: [toBase64(orcaBuf), "base64"],
                  },
                  {
                    owner: "Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB",
                    data: [toBase64(dynPoolBuf), "base64"],
                  },
                  {
                    owner: "SomeFutureDex111111111111111111111111111111",
                    data: [toBase64(new Uint8Array(64)), "base64"],
                  },
                  {
                    owner: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
                    data: [toBase64(drainedBuf), "base64"],
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        if (cfg.encoding === "base64" && addrs.includes(dynVaultPda)) {
          return new Response(
            JSON.stringify({
              result: {
                value: [
                  {
                    owner: METEORA_DYNAMIC_VAULT_PROGRAM,
                    data: [toBase64(dynPdaBuf), "base64"],
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        if (cfg.encoding === "jsonParsed") {
          const parsedByVault: Record<string, unknown> = {
            [orcaVault]: {
              data: { parsed: { info: { mint: PYTH_MINT, tokenAmount: { uiAmount: 1_250_000.5 } } } },
            },
            [meteoraSharedVault]: {
              data: { parsed: { info: { mint: PYTH_MINT, tokenAmount: { uiAmount: 85_000 } } } },
            },
            [fallbackVault]: {
              data: { parsed: { info: { mint: PYTH_MINT, tokenAmount: { uiAmount: 4_200 } } } },
            },
            [drainedVault]: {
              data: { parsed: { info: { mint: PYTH_MINT, tokenAmount: { uiAmount: 0 } } } },
            },
          };
          return new Response(
            JSON.stringify({
              result: { value: addrs.map((a) => parsedByVault[a] ?? null) },
            }),
            { status: 200 },
          );
        }
      }
      if (body.method === "getTokenAccountsByOwner") {
        return new Response(
          JSON.stringify({
            result: { value: [{ pubkey: fallbackVault }] },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected RPC call: ${body.method}`);
    });

    const resolved = await resolvePoolsPythVaultsBatch(
      "https://rpc.example",
      [
        { poolAddress: orcaPool },
        { poolAddress: meteoraDynPool },
        { poolAddress: unknownDexPool },
        { poolAddress: drainedPool },
      ],
      fetcher,
      { baseDelayMs: 1 },
    );

    expect(resolved.get(orcaPool)).toEqual({
      vaults: [orcaVault],
      balance: 1_250_000.5,
      dex: "Orca",
      poolType: "Whirlpool",
    });
    expect(resolved.get(meteoraDynPool)).toEqual({
      vaults: [meteoraSharedVault],
      balance: 85_000,
      dex: "Meteora",
      poolType: "Pools",
    });
    expect(resolved.get(unknownDexPool)).toEqual({ vaults: [fallbackVault], balance: 4_200 });
    expect(resolved.get(drainedPool)).toEqual({
      vaults: [drainedVault],
      balance: 0,
      dex: "Raydium",
      poolType: "CPMM",
    });
    // 1 base64 pools + 1 base64 dynVaultPda + 1 fallback getTokenAccountsByOwner + 1 jsonParsed verify = 4 calls
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("overrides mislabeled Meteora DLMM (GT Pools) and Raydium CPMM (GT AMM) pools via on-chain owner", async () => {
    const meteoraDlmmPool = "6UJJapja111111111111111111111111111111111111";
    const raydiumCpmmPool = "EAFMNQMH111111111111111111111111111111111111";
    const unknownPool = "UnknownDexPool22222222222222222222222222222";

    const dlmmVault = "9xE5nckYaxJ2Bq8gt7xcGRKcUMvHWpxUEAWh8ZU3bppQ";
    const cpmmVault = "CKzYCVH5opbXrC9Zt2g4o8Pee1oaKGPbEDozhWdJqRdg";
    const unknownVault = "CfeackFTVg5zE7MgckmYS6LhVcfEU27pt9UrTS8WZAK2";

    const dlmmBuf = buildPoolBuffer(904, [
      { offset: 88, pubkey: PYTH_MINT },
      { offset: 120, pubkey: WSOL_MINT },
      { offset: 152, pubkey: dlmmVault },
    ]);
    const cpmmBuf = buildPoolBuffer(637, [
      { offset: 168, pubkey: PYTH_MINT },
      { offset: 200, pubkey: USDC_MINT },
      { offset: 72, pubkey: cpmmVault },
    ]);

    const fetcher = vi.fn().mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
      if (body.method === "getMultipleAccounts") {
        const addrs = body.params[0] as string[];
        const cfg = body.params[1] as { encoding: string };
        if (cfg.encoding === "base64") {
          return new Response(
            JSON.stringify({
              result: {
                value: [
                  {
                    owner: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", // Meteora DLMM
                    data: [toBase64(dlmmBuf), "base64"],
                  },
                  {
                    owner: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", // Raydium CPMM
                    data: [toBase64(cpmmBuf), "base64"],
                  },
                  {
                    owner: "CustomDexProg111111111111111111111111111111",
                    data: [toBase64(new Uint8Array(64)), "base64"],
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        if (cfg.encoding === "jsonParsed") {
          const byVault: Record<string, unknown> = {
            [dlmmVault]: {
              data: { parsed: { info: { mint: PYTH_MINT, tokenAmount: { uiAmount: 25_000 } } } },
            },
            [cpmmVault]: {
              data: { parsed: { info: { mint: PYTH_MINT, tokenAmount: { uiAmount: 12_500 } } } },
            },
            [unknownVault]: {
              data: { parsed: { info: { mint: PYTH_MINT, tokenAmount: { uiAmount: 500 } } } },
            },
          };
          return new Response(
            JSON.stringify({ result: { value: addrs.map((a) => byVault[a] ?? null) } }),
            { status: 200 },
          );
        }
      }
      if (body.method === "getTokenAccountsByOwner") {
        return new Response(
          JSON.stringify({ result: { value: [{ pubkey: unknownVault }] } }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected RPC call: ${body.method}`);
    });

    const pools = [
      { poolAddress: meteoraDlmmPool, dex: "Meteora", poolType: "Pools" },
      { poolAddress: raydiumCpmmPool, dex: "Raydium", poolType: "AMM" },
      { poolAddress: unknownPool, dex: "CustomDEX", poolType: "Pool" },
    ];

    const resolved = await resolvePoolsPythVaultsBatch("https://rpc.example", pools, fetcher, {
      baseDelayMs: 1,
    });

    // Returned map carries authoritative on-chain dex & poolType
    expect(resolved.get(meteoraDlmmPool)).toEqual({
      vaults: [dlmmVault],
      balance: 25_000,
      dex: "Meteora",
      poolType: "DLMM",
    });
    expect(resolved.get(raydiumCpmmPool)).toEqual({
      vaults: [cpmmVault],
      balance: 12_500,
      dex: "Raydium",
      poolType: "CPMM",
    });
    expect(resolved.get(unknownPool)).toEqual({
      vaults: [unknownVault],
      balance: 500,
    });

    // Passed-in pool objects are normalized in-place while unknown owners keep discovery metadata
    expect(pools[0]).toMatchObject({ dex: "Meteora", poolType: "DLMM" });
    expect(pools[1]).toMatchObject({ dex: "Raydium", poolType: "CPMM" });
    expect(pools[2]).toMatchObject({ dex: "CustomDEX", poolType: "Pool" });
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
