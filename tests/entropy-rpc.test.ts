import { describe, expect, it, vi } from "vitest";
import {
  ethCall,
  fetchEntropyPrices,
  fetchLogsAdaptive,
  getBlockHeader,
  getLatestBlockNumber,
  parseHermesPrice,
  postEvmRpcJson,
} from "@/lib/entropy";
import type { EntropyRawLog } from "@/lib/entropy";

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("postEvmRpcJson and RPC helpers", () => {
  it("retries HTTP 429 and HTTP 200 JSON-RPC rate limits", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "rate limited" }, 429, { "retry-after": "0" }))
      .mockResolvedValueOnce(
        jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32429, message: "Too many requests" } }),
      )
      .mockResolvedValueOnce(jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x10" }));

    const result = await postEvmRpcJson<string>(
      "https://rpc.example",
      { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] },
      fetcher,
      { maxRetries: 3, baseDelayMs: 1 },
    );
    expect(result).toBe("0x10");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("fails over across endpoints for getLatestBlockNumber, getBlockHeader, ethCall", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 400))
      .mockResolvedValueOnce(jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x2a" }))
      .mockResolvedValueOnce(
        jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          result: {
            number: "0x2a",
            hash: "0xAAA",
            parentHash: "0x999",
            timestamp: "0x64",
          },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x01" }));

    const endpoints = ["https://bad.rpc", "https://good.rpc"];
    expect(
      await getLatestBlockNumber(endpoints, { fetcher, baseDelayMs: 1, maxRetries: 0 }),
    ).toBe(42);
    expect(
      await getBlockHeader(["https://good.rpc"], 42, { fetcher, baseDelayMs: 1, maxRetries: 0 }),
    ).toEqual({
      number: 42,
      hash: "0xaaa",
      parentHash: "0x999",
      timestamp: 100,
    });
    expect(
      await ethCall(["https://good.rpc"], "0x0000000000000000000000000000000000000001", "0x1234", "latest", {
        fetcher,
        baseDelayMs: 1,
        maxRetries: 0,
      }),
    ).toBe("0x01");
  });
});

describe("fetchLogsAdaptive", () => {
  const sampleLog = (block: number): EntropyRawLog => ({
    address: "0x6e7d74fa7d5c90fef9f0512987605a6d546181bb",
    topics: ["0x" + "1".repeat(64)],
    data: "0x",
    blockNumber: "0x" + block.toString(16),
    transactionHash: "0x" + "a".repeat(64),
    logIndex: "0x0",
  });

  it("halves chunk size on -32602 and 413 until succeeding", async () => {
    const seenRanges: Array<[number, number]> = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        params: [{ fromBlock: string; toBlock: string }];
      };
      const from = parseInt(body.params[0].fromBlock, 16);
      const to = parseInt(body.params[0].toBlock, 16);
      seenRanges.push([from, to]);
      const span = to - from + 1;
      if (span > 250) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "block range too large" },
        });
      }
      if (span > 125) {
        return jsonResponse({ error: "payload too large" }, 413);
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
    });

    const res = await fetchLogsAdaptive({
      address: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
      fromBlock: 1000,
      toBlock: 1249, // 250 blocks
      endpoints: ["https://drpc.example"],
      defaultChunkSize: 500,
      minChunkSize: 50,
      maxChunksPerTick: 10,
      fetcher,
      rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
    });

    expect(res.reachedTarget).toBe(true);
    expect(res.lastScannedBlock).toBe(1249);
    expect(res.chunksUsed).toBe(2);
    expect(res.logs).toHaveLength(2);
    expect(res.rpcUsed).toBe("https://drpc.example");
    // 500-range capped to 250 -> 413 -> halved to 125 -> succeeds twice
    expect(seenRanges).toEqual([
      [1000, 1249],
      [1000, 1124],
      [1125, 1249],
    ]);
  });

  it("fails over from dRPC primary to public RPC when primary keeps failing", async () => {
    const calledUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes("drpc")) {
        return jsonResponse({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "unavailable" } });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(50)] });
    });

    const res = await fetchLogsAdaptive({
      address: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
      fromBlock: 1,
      toBlock: 100,
      endpoints: ["https://lb.drpc.org/ogrpc?network=base&dkey=x", "https://public.base.org"],
      defaultChunkSize: 100,
      minChunkSize: 100,
      maxChunksPerTick: 5,
      fetcher,
      rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
    });

    expect(res.rpcUsed).toBe("https://public.base.org");
    expect(res.reachedTarget).toBe(true);
    expect(res.logs).toHaveLength(1);
    expect(calledUrls).toEqual([
      "https://lb.drpc.org/ogrpc?network=base&dkey=x",
      "https://public.base.org",
    ]);
  });

  it("halves chunk size on Etherlink -32603 'more than 500 blocks' without retrying", async () => {
    const seenRanges: Array<[number, number]> = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        params: [{ fromBlock: string; toBlock: string }];
      };
      const from = parseInt(body.params[0].fromBlock, 16);
      const to = parseInt(body.params[0].toBlock, 16);
      seenRanges.push([from, to]);
      const span = to - from + 1;
      if (span > 500) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: {
            code: -32603,
            message: "Cannot request logs over more than 500 blocks",
          },
        });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
    });

    const res = await fetchLogsAdaptive({
      address: ["0x23f0e8FAeE7bbb405E7A7C3d60138FCfd43d7509"],
      fromBlock: 1000,
      toBlock: 1999, // 1000 blocks
      endpoints: ["https://node.mainnet.etherlink.com"],
      defaultChunkSize: 1000,
      minChunkSize: 100,
      maxChunksPerTick: 10,
      fetcher,
      rpcOptions: { maxRetries: 3, baseDelayMs: 1 },
    });

    expect(res.reachedTarget).toBe(true);
    expect(res.chunksUsed).toBe(2);
    expect(res.logs).toHaveLength(2);
    // Zero retries on -32603 range limit: 1 rejected call + 2 successful 500-block calls.
    expect(seenRanges).toEqual([
      [1000, 1999],
      [1000, 1499],
      [1500, 1999],
    ]);
  });

  it("does not retry -32001 block range errors and fails over immediately", async () => {
    const calledUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes("nodies.app")) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: {
            code: -32001,
            message: "Block range too large: maximum allowed is 50 blocks",
          },
        });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(100)] });
    });

    const res = await fetchLogsAdaptive({
      address: ["0xdF21D137Aadc95588205586636710ca2890538d5"],
      fromBlock: 100,
      toBlock: 399, // 300 blocks
      endpoints: [
        "https://optimism-public.nodies.app",
        "https://mainnet.optimism.io",
      ],
      defaultChunkSize: 300,
      minChunkSize: 100,
      maxChunksPerTick: 5,
      fetcher,
      rpcOptions: { maxRetries: 3, baseDelayMs: 1 },
    });

    expect(res.rpcUsed).toBe("https://mainnet.optimism.io");
    expect(res.reachedTarget).toBe(true);
    // Halves 300->150->100 once each (zero retries!), then fails over immediately.
    expect(calledUrls).toEqual([
      "https://optimism-public.nodies.app",
      "https://optimism-public.nodies.app",
      "https://optimism-public.nodies.app",
      "https://mainnet.optimism.io",
    ]);
  });

  it("respects maxChunksPerTick for partial catch-up", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse({ jsonrpc: "2.0", id: 1, result: [] }),
    );
    const res = await fetchLogsAdaptive({
      address: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
      fromBlock: 100,
      toBlock: 1099, // 10 chunks of 100
      endpoints: ["https://rpc.example"],
      defaultChunkSize: 100,
      minChunkSize: 50,
      maxChunksPerTick: 3,
      fetcher,
      rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
    });

    expect(res.reachedTarget).toBe(false);
    expect(res.chunksUsed).toBe(3);
    expect(res.lastScannedBlock).toBe(399);
  });

  it("returns immediately when fromBlock > toBlock", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const res = await fetchLogsAdaptive({
      address: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
      fromBlock: 200,
      toBlock: 100,
      endpoints: ["https://rpc.example"],
      fetcher,
    });
    expect(res.reachedTarget).toBe(true);
    expect(res.chunksUsed).toBe(0);
    expect(res.lastScannedBlock).toBe(199);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("fetchEntropyPrices", () => {
  const sampleFeeds = [
    {
      nativeSymbol: "ETH",
      hermesPriceId: "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
      llamaCoinId: "coingecko:ethereum",
    },
    {
      nativeSymbol: "KAIA",
      hermesPriceId: "0x452d40e01473f95aa9930911b4392197b3551b37ac92a049e87487b654b4ebbe",
      llamaCoinId: "coingecko:kaia",
    },
    {
      nativeSymbol: "MON",
      hermesPriceId: "0x31491744e2dbf6df7fcf4ac0820d18a609b49076d45066d3568424e62f686cd1",
      llamaCoinId: "coingecko:monad",
    },
  ];

  it("uses dynamic Hermes exponent (never hardcoded 1e-8)", () => {
    expect(parseHermesPrice("25001234", -4)).toBeCloseTo(2500.1234, 6);
    expect(parseHermesPrice("250000000000", -8)).toBeCloseTo(2500, 6);
    expect(parseHermesPrice("420000000", -10)).toBeCloseTo(0.042, 8);
    expect(parseHermesPrice("0", -8)).toBeNull();
    expect(parseHermesPrice("-5", -8)).toBeNull();
  });

  it("uses DeFiLlama as primary and skips Hermes when all symbols resolve", async () => {
    const calledUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes("coins.llama.fi")) {
        return jsonResponse({
          coins: {
            "coingecko:ethereum": { price: 3200.5, timestamp: 1_700_000_010 },
            "coingecko:kaia": { price: 0.12, timestamp: 1_700_000_010 },
            "coingecko:monad": { price: 0.05, timestamp: 1_700_000_010 },
          },
        });
      }
      throw new Error(`Unexpected URL: ${String(url)}`);
    });

    const result = await fetchEntropyPrices({
      feeds: sampleFeeds,
      fetcher,
      now: 1_700_000_020_000,
    });

    expect(result.errors).toEqual([]);
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toContain("coins.llama.fi");
    expect(result.prices.ETH).toEqual({
      usd: 3200.5,
      source: "defillama",
      updatedAt: 1_700_000_010_000,
    });
    expect(result.prices.KAIA.source).toBe("defillama");
    expect(result.prices.MON.source).toBe("defillama");
  });

  it("falls back to Hermes v2 (with Bearer key when provided) and cached prices for missing tokens", async () => {
    let hermesAuth: string | null = null;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if (String(url).includes("coins.llama.fi")) {
        return jsonResponse({
          coins: {
            "coingecko:kaia": { price: 0.12, timestamp: 1_700_000_010 },
          },
        });
      }
      if (String(url).includes("hermes.pyth.network")) {
        const headers = new Headers(init?.headers);
        hermesAuth = headers.get("authorization");
        return jsonResponse({
          parsed: [
            {
              id: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
              price: { price: "320050", expo: -2, publish_time: 1_700_000_000 },
            },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${String(url)}`);
    });

    const result = await fetchEntropyPrices({
      feeds: sampleFeeds,
      hermesApiKey: "test-hermes-key",
      cachedPrices: {
        MON: { usd: 0.05, source: "defillama", updatedAt: 1_699_999_000_000 },
      },
      fetcher,
      now: 1_700_000_020_000,
    });

    expect(result.errors).toEqual([]);
    expect(hermesAuth).toBe("Bearer test-hermes-key");
    expect(result.prices.ETH).toEqual({
      usd: 3200.5,
      source: "hermes",
      updatedAt: 1_700_000_000_000,
    });
    expect(result.prices.KAIA).toEqual({
      usd: 0.12,
      source: "defillama",
      updatedAt: 1_700_000_010_000,
    });
    expect(result.prices.MON).toEqual({
      usd: 0.05,
      source: "cached",
      updatedAt: 1_699_999_000_000,
    });
  });

  it("supports preferHermes and falls back to DeFiLlama on Hermes failure", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      if (String(url).includes("hermes.pyth.network")) {
        return jsonResponse({}, 503);
      }
      return jsonResponse({
        coins: {
          "coingecko:ethereum": { price: 2500, timestamp: 1_700_000_100 },
          "coingecko:kaia": { price: 0.08, timestamp: 1_700_000_100 },
          "coingecko:monad": { price: 0.01, timestamp: 1_700_000_100 },
        },
      });
    });

    const result = await fetchEntropyPrices({
      feeds: sampleFeeds,
      preferHermes: true,
      fetcher,
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("Hermes HTTP 503");
    expect(result.prices.ETH.source).toBe("defillama");
    expect(result.prices.KAIA.source).toBe("defillama");
    expect(result.prices.MON.source).toBe("defillama");
  });
});
