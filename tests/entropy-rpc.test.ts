import { describe, expect, it, vi } from "vitest";
import {
  ethCall,
  EvmRpcError,
  fetchEntropyPrices,
  fetchLogsAdaptive,
  getBlockHeader,
  getEntropyChainById,
  getLatestBlockNumber,
  parseHermesPrice,
  postEvmRpcJson,
  redactRpcSecrets,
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

  it("parses JSON-RPC error code/message from HTTP 400 and includes plain-text snippet", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32602, message: "block range greater than 1000 max" },
          },
          400,
        ),
      )
      .mockResolvedValueOnce(
        new Response("Bad Request:   " + "x".repeat(250), { status: 400 }),
      );

    await expect(
      postEvmRpcJson(
        "https://rpc.soneium.org",
        { jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{}] },
        fetcher,
        { maxRetries: 3, baseDelayMs: 1 },
      ),
    ).rejects.toMatchObject({
      name: "EvmRpcError",
      status: 400,
      code: -32602,
      message: "EVM RPC HTTP 400 (-32602): block range greater than 1000 max",
    });

    await expect(
      postEvmRpcJson(
        "https://rpc.example",
        { jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{}] },
        fetcher,
        { maxRetries: 0, baseDelayMs: 1 },
      ),
    ).rejects.toThrow(/EVM RPC HTTP 400: Bad Request: x+\.\.\.$/);

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry HTTP 500 responses with a chunk-limit JSON-RPC body", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        { jsonrpc: "2.0", id: 1, error: { message: "block range too large" } },
        500,
      ),
    );

    let caught: unknown;
    try {
      await postEvmRpcJson(
        "https://rpc.example",
        { jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{}] },
        fetcher,
        { maxRetries: 3, baseDelayMs: 1 },
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(EvmRpcError);
    expect((caught as EvmRpcError).status).toBe(500);
    expect((caught as EvmRpcError).message).toContain("block range too large");
    expect(fetcher).toHaveBeenCalledTimes(1);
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

  it("halves chunk size on HTTP 400 JSON-RPC -32602 (Soneium/Ink)", async () => {
    const seenRanges: Array<[number, number]> = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        params: [{ fromBlock: string; toBlock: string }];
      };
      const from = parseInt(body.params[0].fromBlock, 16);
      const to = parseInt(body.params[0].toBlock, 16);
      seenRanges.push([from, to]);
      if (to - from + 1 > 1000) {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            error: { code: -32602, message: "block range greater than 1000 max" },
            id: 1,
          },
          400,
        );
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
    });

    const res = await fetchLogsAdaptive({
      address: ["0x0708325268dF9F66270F1401206434524814508b"],
      fromBlock: 1000,
      toBlock: 2999,
      endpoints: ["https://rpc.soneium.org"],
      defaultChunkSize: 2000,
      minChunkSize: 100,
      maxChunksPerTick: 10,
      fetcher,
      rpcOptions: { maxRetries: 3, baseDelayMs: 1 },
    });

    expect(res.reachedTarget).toBe(true);
    expect(res.chunksUsed).toBe(2);
    expect(seenRanges).toEqual([
      [1000, 2999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("fails over immediately on HyperEVM -32005 rate limit and halves on drpc.org HTTP 400 code 35", async () => {
    const calls: Array<{ host: string; span: number }> = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        params: [{ fromBlock: string; toBlock: string }];
      };
      const from = parseInt(body.params[0].fromBlock, 16);
      const to = parseInt(body.params[0].toBlock, 16);
      const span = to - from + 1;
      const host = new URL(String(url)).host;
      calls.push({ host, span });

      if (host === "rpc.hyperliquid.xyz") {
        return jsonResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32005, message: "rate limited" },
        });
      }
      if (span > 101) {
        return jsonResponse(
          {
            id: 1,
            jsonrpc: "2.0",
            error: {
              message: "ranges over 100 blocks are not supported on free plan",
              code: 35,
            },
          },
          400,
        );
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [] });
    });

    const res = await fetchLogsAdaptive({
      address: ["0xfA25E653b44586dBbe27eE9d252192F0e4956683"],
      fromBlock: 1000,
      toBlock: 1123, // 124 blocks
      endpoints: ["https://rpc.hyperliquid.xyz/evm", "https://hyperliquid.drpc.org"],
      defaultChunkSize: 1000,
      minChunkSize: 50,
      maxChunksPerTick: 10,
      fetcher,
      rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
    });

    expect(res.reachedTarget).toBe(true);
    expect(res.rpcUsed).toBe("https://hyperliquid.drpc.org");
    expect(res.chunksUsed).toBe(2);
    // Primary -32005 "rate limited" fails over immediately (no halving); drpc.org halves 124 -> 62.
    expect(calls).toEqual([
      { host: "rpc.hyperliquid.xyz", span: 124 },
      { host: "hyperliquid.drpc.org", span: 124 },
      { host: "hyperliquid.drpc.org", span: 62 },
      { host: "hyperliquid.drpc.org", span: 62 },
    ]);
  });

  it("fails over immediately on HTTP 403 -32602 archive token errors (PublicNode)", async () => {
    const calledUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      calledUrls.push(String(url));
      if (String(url).includes("publicnode")) {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            error: {
              code: -32602,
              message: "Archive requests require a personal token. Get one at: https://www.allnodes.com/publicnode",
            },
            id: 1,
          },
          403,
        );
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(100)] });
    });

    const res = await fetchLogsAdaptive({
      address: ["0x7698E925FfC29655576D0b361D75Af579e20AdAc"],
      fromBlock: 100,
      toBlock: 1099,
      endpoints: [
        "https://arbitrum-one-rpc.publicnode.com",
        "https://arb1.arbitrum.io/rpc",
      ],
      defaultChunkSize: 1000,
      minChunkSize: 100,
      maxChunksPerTick: 5,
      fetcher,
      rpcOptions: { maxRetries: 3, baseDelayMs: 1 },
    });

    expect(res.reachedTarget).toBe(true);
    expect(res.rpcUsed).toBe("https://arb1.arbitrum.io/rpc");
    expect(calledUrls).toEqual([
      "https://arbitrum-one-rpc.publicnode.com",
      "https://arb1.arbitrum.io/rpc",
    ]);
  });

  it("tunes Soneium defaultChunkSize and Ink primary public RPC", () => {
    expect(getEntropyChainById(1868)?.defaultChunkSize).toBe(1000);
    expect(getEntropyChainById(57073)?.publicRpcUrls[0]).toBe(
      "https://rpc-qnd.inkonchain.com",
    );
  });

  it("retries HTTP 429 and -32005 rate limits without halving chunks, halves on status 413, and skips bare 413 or reverts", async () => {
    // 1. HTTP 429 with "Rate limit exceeded" retries with backoff and does NOT halve chunks.
    const rate429Fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { jsonrpc: "2.0", id: 1, error: { code: -32005, message: "Rate limit exceeded" } },
          429,
          { "retry-after": "0" },
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ jsonrpc: "2.0", id: 1, result: "0x1" }));
    expect(
      await postEvmRpcJson<string>(
        "https://rpc.example",
        { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] },
        rate429Fetcher,
        { maxRetries: 2, baseDelayMs: 1 },
      ),
    ).toBe("0x1");
    expect(rate429Fetcher).toHaveBeenCalledTimes(2);

    // 2. HTTP 200 -32005 "Compute units limit exceeded" retries then fails over WITHOUT halving.
    const cuUrls: string[] = [];
    const cuFetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      cuUrls.push(String(url));
      if (String(url).includes("throttled")) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32005, message: "Compute units limit exceeded" },
        });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(100)] });
    });
    const cuRes = await fetchLogsAdaptive({
      address: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
      fromBlock: 100,
      toBlock: 2099,
      endpoints: ["https://throttled.rpc", "https://healthy.rpc"],
      defaultChunkSize: 2000,
      minChunkSize: 100,
      maxChunksPerTick: 10,
      fetcher: cuFetcher,
      rpcOptions: { maxRetries: 1, baseDelayMs: 1 },
    });
    expect(cuRes.reachedTarget).toBe(true);
    expect(cuRes.rpcUsed).toBe("https://healthy.rpc");
    // 1 initial + 1 retry on throttled.rpc, then immediate failover (zero halving).
    expect(cuUrls).toEqual([
      "https://throttled.rpc",
      "https://throttled.rpc",
      "https://healthy.rpc",
    ]);

    // 3. Bare "413" in message does NOT halve; explicit HTTP status 413 DOES halve.
    const bare413Urls: string[] = [];
    const bare413Fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      bare413Urls.push(String(url));
      if (String(url).includes("bad")) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32000, message: "Block 0x413 not found" },
        });
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [] });
    });
    await fetchLogsAdaptive({
      address: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
      fromBlock: 100,
      toBlock: 1099,
      endpoints: ["https://bad.rpc", "https://good.rpc"],
      defaultChunkSize: 1000,
      minChunkSize: 100,
      fetcher: bare413Fetcher,
      rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
    });
    expect(bare413Urls).toEqual(["https://bad.rpc", "https://good.rpc"]);

    const status413Ranges: Array<[number, number]> = [];
    const status413Fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        params: [{ fromBlock: string; toBlock: string }];
      };
      const from = parseInt(body.params[0].fromBlock, 16);
      const to = parseInt(body.params[0].toBlock, 16);
      status413Ranges.push([from, to]);
      if (to - from + 1 > 500) {
        return jsonResponse({ error: "Request Entity Too Large" }, 413);
      }
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: [] });
    });
    const res413 = await fetchLogsAdaptive({
      address: ["0x6E7D74FA7d5c90FEF9F0512987605a6d546181Bb"],
      fromBlock: 1000,
      toBlock: 1999,
      endpoints: ["https://rpc.example"],
      defaultChunkSize: 1000,
      minChunkSize: 100,
      fetcher: status413Fetcher,
      rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
    });
    expect(res413.reachedTarget).toBe(true);
    expect(status413Ranges).toEqual([
      [1000, 1999],
      [1000, 1499],
      [1500, 1999],
    ]);

    // 4. Deterministic reverts are NOT retried.
    for (const revertMsg of ["execution reverted", "invalid opcode"]) {
      const revertFetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32000, message: revertMsg },
        }),
      );
      await expect(
        postEvmRpcJson(
          "https://rpc.example",
          { jsonrpc: "2.0", id: 1, method: "eth_call", params: [] },
          revertFetcher,
          { maxRetries: 3, baseDelayMs: 1 },
        ),
      ).rejects.toThrow(revertMsg);
      expect(revertFetcher).toHaveBeenCalledTimes(1);
    }
  });

  describe("cramped-chunk failover", () => {
    const drpcUrl = "https://lb.drpc.org/ogrpc?network=arbitrum&dkey=test";
    const pub1Url = "https://arb1.arbitrum.io/rpc";
    const pub2Url = "https://arbitrum-one-rpc.publicnode.com";
    const contract = "0x7698E925FfC29655576D0b361D75Af579e20AdAc";

    const parseRange = (init?: RequestInit): [number, number] => {
      const body = JSON.parse(String(init?.body)) as {
        params: [{ fromBlock: string; toBlock: string }];
      };
      return [
        parseInt(body.params[0].fromBlock, 16),
        parseInt(body.params[0].toBlock, 16),
      ];
    };

    const freePlanError = () =>
      jsonResponse(
        {
          id: 1,
          jsonrpc: "2.0",
          error: {
            code: 35,
            message: "ranges over 100 blocks are not supported on free plan",
          },
        },
        400,
      );

    it("(a) probes fallback at defaultChunkSize when dRPC halves down to minChunkSize", async () => {
      const calls: Array<{ url: string; span: number }> = [];
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
        const [from, to] = parseRange(init);
        const span = to - from + 1;
        calls.push({ url: String(url), span });
        if (String(url) === drpcUrl) {
          return span > 100
            ? freePlanError()
            : jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
        }
        return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
      });

      const res = await fetchLogsAdaptive({
        address: [contract],
        fromBlock: 1000,
        toBlock: 4999, // 4000 blocks > 2000 default
        endpoints: [drpcUrl, pub1Url],
        defaultChunkSize: 2000,
        minChunkSize: 100,
        maxChunksPerTick: 10,
        fetcher,
        rpcOptions: { maxRetries: 3, baseDelayMs: 1 },
      });

      expect(res.reachedTarget).toBe(true);
      expect(res.rpcUsed).toBe(pub1Url);
      expect(res.chunksUsed).toBe(2);
      expect(res.logs).toHaveLength(2);
      // dRPC halves 2000->1000->500->250->125, then probes pub1 at 2000 (skipping 100 on dRPC)
      expect(calls).toEqual([
        { url: drpcUrl, span: 2000 },
        { url: drpcUrl, span: 1000 },
        { url: drpcUrl, span: 500 },
        { url: drpcUrl, span: 250 },
        { url: drpcUrl, span: 125 },
        { url: pub1Url, span: 2000 },
        { url: pub1Url, span: 2000 },
      ]);
    });

    it("(b) probes fallback with maxRetries=0 and timeoutMs<=10_000 on 429/500/timeout, then reverts to cramped dRPC without re-probing", async () => {
      const failureModes: Array<() => Promise<Response>> = [
        async () => jsonResponse({ error: "rate limited" }, 429),
        async () => jsonResponse({ error: "internal error" }, 500),
        async () => {
          throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        },
      ];

      for (const failFallback of failureModes) {
        const calls: Array<{ url: string; span: number }> = [];
        const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
        try {
          const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
            const [from, to] = parseRange(init);
            const span = to - from + 1;
            calls.push({ url: String(url), span });
            if (String(url) === pub1Url) {
              return failFallback();
            }
            return span > 100
              ? freePlanError()
              : jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
          });

          const res = await fetchLogsAdaptive({
            address: [contract],
            fromBlock: 1000,
            toBlock: 3199, // 2200 blocks > 2000 default
            endpoints: [drpcUrl, pub1Url],
            defaultChunkSize: 2000,
            minChunkSize: 100,
            maxChunksPerTick: 5,
            fetcher,
            rpcOptions: { maxRetries: 3, baseDelayMs: 1, timeoutMs: 20_000 },
          });

          expect(res.rpcUsed).toBe(drpcUrl);
          expect(res.chunksUsed).toBe(5);
          expect(res.reachedTarget).toBe(false);
          expect(res.lastScannedBlock).toBe(1499);

          const pub1Calls = calls.filter((c) => c.url === pub1Url);
          // Exactly one probe attempt (maxRetries: 0) and never re-probed after reverting.
          expect(pub1Calls).toEqual([{ url: pub1Url, span: 2000 }]);

          // Probe timeout capped at 10_000ms (index 5 = first call to pub1 after 5 dRPC halving calls).
          expect(timeoutSpy.mock.calls[5][0]).toBe(10_000);
          // Normal timeout restored after reverting to dRPC.
          expect(timeoutSpy.mock.calls[6][0]).toBe(20_000);
        } finally {
          timeoutSpy.mockRestore();
        }
      }
    });

    it("(c) continues to fallback 2 at defaultChunkSize when fallback 1 hard-fails", async () => {
      const calls: Array<{ url: string; span: number }> = [];
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
        const [from, to] = parseRange(init);
        const span = to - from + 1;
        calls.push({ url: String(url), span });
        if (String(url) === drpcUrl) {
          return span > 100
            ? freePlanError()
            : jsonResponse({ jsonrpc: "2.0", id: 1, result: [] });
        }
        if (String(url) === pub1Url) {
          return jsonResponse({ error: "server error" }, 500);
        }
        return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
      });

      const res = await fetchLogsAdaptive({
        address: [contract],
        fromBlock: 1000,
        toBlock: 4999,
        endpoints: [drpcUrl, pub1Url, pub2Url],
        defaultChunkSize: 2000,
        minChunkSize: 100,
        maxChunksPerTick: 10,
        fetcher,
        rpcOptions: { maxRetries: 3, baseDelayMs: 1 },
      });

      expect(res.reachedTarget).toBe(true);
      expect(res.rpcUsed).toBe(pub2Url);
      expect(res.chunksUsed).toBe(2);
      // pub1 probed once (maxRetries: 0), then pub2 succeeds for both 2000-block chunks.
      expect(calls.filter((c) => c.url === pub1Url)).toEqual([
        { url: pub1Url, span: 2000 },
      ]);
      expect(calls.filter((c) => c.url === pub2Url)).toEqual([
        { url: pub2Url, span: 2000 },
        { url: pub2Url, span: 2000 },
      ]);
    });

    it("(d) reverts to primary dRPC when all endpoints are cramped down to minChunkSize", async () => {
      const calls: Array<{ url: string; span: number }> = [];
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
        const [from, to] = parseRange(init);
        const span = to - from + 1;
        calls.push({ url: String(url), span });
        return span > 100
          ? freePlanError()
          : jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
      });

      const res = await fetchLogsAdaptive({
        address: [contract],
        fromBlock: 1000,
        toBlock: 3199, // 2200 blocks > 2000
        endpoints: [drpcUrl, pub1Url],
        defaultChunkSize: 2000,
        minChunkSize: 100,
        maxChunksPerTick: 3,
        fetcher,
        rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
      });

      expect(res.rpcUsed).toBe(drpcUrl);
      expect(res.chunksUsed).toBe(3);
      expect(res.lastScannedBlock).toBe(1299);
      // Neither endpoint wastes a 100-block call on pub1; reverts directly to dRPC at 100.
      expect(calls).toEqual([
        { url: drpcUrl, span: 2000 },
        { url: drpcUrl, span: 1000 },
        { url: drpcUrl, span: 500 },
        { url: drpcUrl, span: 250 },
        { url: drpcUrl, span: 125 },
        { url: pub1Url, span: 2000 },
        { url: pub1Url, span: 1000 },
        { url: pub1Url, span: 500 },
        { url: pub1Url, span: 250 },
        { url: pub1Url, span: 125 },
        { url: drpcUrl, span: 100 },
        { url: drpcUrl, span: 100 },
        { url: drpcUrl, span: 100 },
      ]);
    });

    it("(e) throws cleanly without looping when fallback fails and reverted primary rejects minChunkSize", async () => {
      for (const primaryMinFailure of [
        () => jsonResponse({ error: "primary died" }, 502),
        () => freePlanError(),
      ]) {
        const calls: Array<{ url: string; span: number }> = [];
        const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
          const [from, to] = parseRange(init);
          const span = to - from + 1;
          calls.push({ url: String(url), span });
          if (String(url) === pub1Url) {
            return jsonResponse({ error: "fallback failed" }, 500);
          }
          return span > 100 ? freePlanError() : primaryMinFailure();
        });

        await expect(
          fetchLogsAdaptive({
            address: [contract],
            fromBlock: 1000,
            toBlock: 4999,
            endpoints: [drpcUrl, pub1Url],
            defaultChunkSize: 2000,
            minChunkSize: 100,
            maxChunksPerTick: 10,
            fetcher,
            rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
          }),
        ).rejects.toBeInstanceOf(EvmRpcError);

        // Must never loop back to pub1 after reverting to dRPC.
        expect(calls).toEqual([
          { url: drpcUrl, span: 2000 },
          { url: drpcUrl, span: 1000 },
          { url: drpcUrl, span: 500 },
          { url: drpcUrl, span: 250 },
          { url: drpcUrl, span: 125 },
          { url: pub1Url, span: 2000 },
          { url: drpcUrl, span: 100 },
        ]);
      }
    });

    it("(f) does not probe fallbacks when remaining blocks <= defaultChunkSize", async () => {
      const calledUrls: string[] = [];
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
        calledUrls.push(String(url));
        const [from, to] = parseRange(init);
        const span = to - from + 1;
        return span > 100
          ? freePlanError()
          : jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
      });

      const res = await fetchLogsAdaptive({
        address: [contract],
        fromBlock: 1000,
        toBlock: 2999, // exactly 2000 blocks == defaultChunkSize
        endpoints: [drpcUrl, pub1Url],
        defaultChunkSize: 2000,
        minChunkSize: 100,
        maxChunksPerTick: 30,
        fetcher,
        rpcOptions: { maxRetries: 0, baseDelayMs: 1 },
      });

      expect(res.reachedTarget).toBe(true);
      expect(res.rpcUsed).toBe(drpcUrl);
      expect(res.chunksUsed).toBe(20);
      expect(calledUrls).not.toContain(pub1Url);
    });

    it("(g) reverts to cramped dRPC at minChunkSize if fallback wins chunk 1 at defaultChunkSize then fails chunk 2", async () => {
      const calls: Array<{ url: string; from: number; span: number }> = [];
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
        const [from, to] = parseRange(init);
        const span = to - from + 1;
        calls.push({ url: String(url), from, span });
        if (String(url) === pub1Url) {
          if (from === 1000) {
            return jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(1000)] });
          }
          return jsonResponse({ error: "fallback died on chunk 2" }, 500);
        }
        return span > 100
          ? freePlanError()
          : jsonResponse({ jsonrpc: "2.0", id: 1, result: [sampleLog(from)] });
      });

      const res = await fetchLogsAdaptive({
        address: [contract],
        fromBlock: 1000,
        toBlock: 4999, // 2 chunks of 2000
        endpoints: [drpcUrl, pub1Url],
        defaultChunkSize: 2000,
        minChunkSize: 100,
        maxChunksPerTick: 30,
        fetcher,
        rpcOptions: { maxRetries: 1, baseDelayMs: 1 },
      });

      expect(res.reachedTarget).toBe(true);
      expect(res.rpcUsed).toBe(drpcUrl);
      expect(res.chunksUsed).toBe(21); // 1 chunk on pub1 (2000) + 20 chunks on dRPC (100 each)
      expect(res.logs).toHaveLength(21);
      // Chunk 2 on pub1 ran with normal rpcOptions (maxRetries: 1 => 2 attempts), confirming probeActive was cleared.
      const pub1Chunk2Calls = calls.filter(
        (c) => c.url === pub1Url && c.from === 3000,
      );
      expect(pub1Chunk2Calls).toHaveLength(2);
      // Then reverted to dRPC at 100 for 3000..4999.
      const drpcRecoveryCalls = calls.filter(
        (c) => c.url === drpcUrl && c.from >= 3000,
      );
      expect(drpcRecoveryCalls).toHaveLength(20);
      expect(drpcRecoveryCalls.every((c) => c.span === 100)).toBe(true);
    });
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

describe("redactRpcSecrets", () => {
  it("redacts dkey, truncated dkey, api_key, Bearer tokens, and DRPC_API_KEY env values", () => {
    const prevKey = process.env.DRPC_API_KEY;
    process.env.DRPC_API_KEY = "super-secret-drpc-env-value-1234";
    try {
      expect(
        redactRpcSecrets(
          "GET https://lb.drpc.org/ogrpc?network=base&dkey=abc123def456 failed",
        ),
      ).toBe("GET https://lb.drpc.org/ogrpc?network=base&dkey=[REDACTED] failed");

      expect(redactRpcSecrets("dkey=truncatedSecret999")).toBe(
        "dkey=[REDACTED]",
      );

      expect(
        redactRpcSecrets("https://rpc.example?api_key=myKey123&token=tok456"),
      ).toBe("https://rpc.example?api_key=[REDACTED]&token=[REDACTED]");

      expect(
        redactRpcSecrets("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.foo.bar"),
      ).toBe("Authorization: Bearer [REDACTED]");

      expect(
        redactRpcSecrets("raw leak: super-secret-drpc-env-value-1234 in body"),
      ).toBe("raw leak: [REDACTED] in body");

      process.env.DRPC_API_KEY = "abc+def/ghi=123";
      expect(
        redactRpcSecrets(
          `encoded leak: ${encodeURIComponent("abc+def/ghi=123")} in body`,
        ),
      ).toBe("encoded leak: [REDACTED] in body");
      expect(redactRpcSecrets("raw leak: abc+def/ghi=123 in body")).toBe(
        "raw leak: [REDACTED] in body",
      );
    } finally {
      if (prevKey === undefined) delete process.env.DRPC_API_KEY;
      else process.env.DRPC_API_KEY = prevKey;
    }
  });

  it("redacts secrets in EvmRpcError constructor and parseHttpErrorResponse JSON/text paths", async () => {
    const err = new EvmRpcError(
      "Upstream failed at https://lb.drpc.org/ogrpc?network=base&dkey=ctorSecret123 Bearer mytok.123",
      { status: 502 },
    );
    expect(err.message).not.toContain("ctorSecret123");
    expect(err.message).not.toContain("mytok.123");
    expect(err.message).toContain("dkey=[REDACTED]");
    expect(err.message).toContain("Bearer [REDACTED]");

    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            jsonrpc: "2.0",
            id: 1,
            error: {
              code: -32000,
              message:
                "Bad key on https://lb.drpc.org/ogrpc?network=base&dkey=jsonSecret789",
            },
          },
          401,
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          "Unauthorized for " +
            "a".repeat(120) +
            " https://lb.drpc.org/ogrpc?dkey=snippetSecret456&other=1",
          { status: 401 },
        ),
      );

    await expect(
      postEvmRpcJson(
        "https://lb.drpc.org/ogrpc?dkey=jsonSecret789",
        { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] },
        fetcher,
        { maxRetries: 0, baseDelayMs: 1 },
      ),
    ).rejects.toThrow(/dkey=\[REDACTED\]/);

    let snippetErr: unknown;
    try {
      await postEvmRpcJson(
        "https://lb.drpc.org/ogrpc?dkey=snippetSecret456",
        { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] },
        fetcher,
        { maxRetries: 0, baseDelayMs: 1 },
      );
    } catch (e) {
      snippetErr = e;
    }
    expect(snippetErr).toBeInstanceOf(EvmRpcError);
    expect((snippetErr as EvmRpcError).message).not.toContain("snippetSecret");
    expect((snippetErr as EvmRpcError).message).toContain("dkey=[REDACTED]");
  });
});
