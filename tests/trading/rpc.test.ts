import { describe, expect, it, vi } from "vitest";
import {
  computeWebhookAddressesHash,
  syncHeliusWebhook,
} from "@/lib/trading/helius-webhook";
import {
  fetchAccountOwnerPrograms,
  fetchParsedTransactionsBatch,
  fetchSignaturesForPool,
  postRpcJson,
} from "@/lib/trading/rpc";
import type { ParsedSolanaTx } from "@/lib/trading/types";

function makeMinimalTx(signature: string): ParsedSolanaTx {
  return {
    slot: 100,
    blockTime: 1_750_000_000,
    transaction: {
      signatures: [signature],
      message: { accountKeys: ["FeePayer1"], instructions: [] },
    },
    meta: { err: null },
  };
}

describe("fetchSignaturesForPool", () => {
  it("tracks newestSignature even when newest tx failed and sets reachedCap=false on partial page", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: [
            { signature: "FailedNewest", slot: 10, blockTime: 1000, err: { Err: 1 } },
            { signature: "OkSig1", slot: 9, blockTime: 999, err: null },
            { signature: "OkSig2", slot: 8, blockTime: 998, err: null },
          ],
        }),
        { status: 200 },
      ),
    );

    const res = await fetchSignaturesForPool(
      "https://rpc.example",
      "Pool1",
      { until: "PrevSig", limit: 10, maxPages: 2 },
      fetcher,
    );

    expect(res).toEqual({
      newestSignature: "FailedNewest",
      signatures: ["OkSig1", "OkSig2"],
      reachedCap: false,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("sets reachedCap=true when incremental polling fills maxPages * limit", async () => {
    const page1 = Array.from({ length: 3 }, (_, i) => ({
      signature: `SigP1_${i}`,
      slot: 100 - i,
      blockTime: 1000 - i,
      err: null,
    }));
    const page2 = Array.from({ length: 3 }, (_, i) => ({
      signature: `SigP2_${i}`,
      slot: 97 - i,
      blockTime: 997 - i,
      err: null,
    }));

    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: page1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ result: page2 }), { status: 200 }));

    const res = await fetchSignaturesForPool(
      "https://rpc.example",
      "Pool1",
      { until: "OldCursor", limit: 3, maxPages: 2 },
      fetcher,
    );

    expect(res.reachedCap).toBe(true);
    expect(res.newestSignature).toBe("SigP1_0");
    expect(res.signatures).toEqual([
      "SigP1_0",
      "SigP1_1",
      "SigP1_2",
      "SigP2_0",
      "SigP2_1",
      "SigP2_2",
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("retries single-object -32429 rate-limit errors in getSignaturesForAddress", async () => {
    const fetcher = vi
      .fn()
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
            result: [{ signature: "RecoveredSig", slot: 42, blockTime: 1000, err: null }],
          }),
          { status: 200 },
        ),
      );

    const res = await fetchSignaturesForPool(
      "https://rpc.example",
      "Pool1",
      { limit: 10, maxPages: 1, retryBaseDelayMs: 1 },
      fetcher,
    );

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(res).toEqual({
      newestSignature: "RecoveredSig",
      signatures: ["RecoveredSig"],
      reachedCap: false,
    });
  });
});

describe("fetchAccountOwnerPrograms", () => {
  it("maps account pubkeys to their on-chain owner programs and skips null accounts", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          result: {
            value: [
              { owner: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc" },
              null,
              { owner: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo" },
            ],
          },
        }),
        { status: 200 },
      ),
    );

    const owners = await fetchAccountOwnerPrograms(
      "https://rpc.example",
      ["PoolA", "Missing", "PoolB", "PoolA"],
      fetcher,
    );

    expect(owners.size).toBe(2);
    expect(owners.get("PoolA")).toBe("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
    expect(owners.get("PoolB")).toBe("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");
  });

  it("throws on persistent RPC errors instead of silently returning an empty map", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("Server Error", { status: 500 }));

    await expect(
      fetchAccountOwnerPrograms(
        "https://rpc.example",
        ["PoolA"],
        fetcher,
        { baseDelayMs: 1 },
      ),
    ).rejects.toThrow("Helius RPC HTTP 500");

    expect(fetcher).toHaveBeenCalledTimes(5); // initial + 4 retries
  });

  it("retries single-object JSON-RPC -32429 rate-limit errors", async () => {
    const fetcher = vi
      .fn()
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
            result: {
              value: [{ owner: "24Uqj9JCLxUeoC3hGfh5W3s9FM9uCHDS2SG3LYwBpyTi" }],
            },
          }),
          { status: 200 },
        ),
      );

    const owners = await fetchAccountOwnerPrograms(
      "https://rpc.example",
      ["8ibuDTaKWRopXKSgkAWZ1qdcdDkz5rtAdoK8t7Qgq97D"],
      fetcher,
      { baseDelayMs: 1 },
    );

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(owners.get("8ibuDTaKWRopXKSgkAWZ1qdcdDkz5rtAdoK8t7Qgq97D")).toBe(
      "24Uqj9JCLxUeoC3hGfh5W3s9FM9uCHDS2SG3LYwBpyTi",
    );
  });
});

describe("postRpcJson", () => {
  it("retries single-object -32429 rate limits and throws if exhausted", async () => {
    const okFetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32429, message: "throttled" } }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "ok" }), { status: 200 }),
      );

    const okRes = await postRpcJson(
      "https://rpc.example",
      { jsonrpc: "2.0", id: 1, method: "getHealth" },
      okFetcher,
      5_000,
      { baseDelayMs: 1 },
    );
    expect(okRes).toEqual({ jsonrpc: "2.0", id: 1, result: "ok" });
    expect(okFetcher).toHaveBeenCalledTimes(2);

    const failFetcher = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32429, message: "throttled" } }),
          { status: 200 },
        ),
      ),
    );
    await expect(
      postRpcJson(
        "https://rpc.example",
        { jsonrpc: "2.0", id: 1, method: "getHealth" },
        failFetcher,
        5_000,
        { baseDelayMs: 1, maxRetries: 2 },
      ),
    ).rejects.toThrow("Helius RPC rate limit (-32429)");
    expect(failFetcher).toHaveBeenCalledTimes(3);
  });
});

describe("fetchParsedTransactionsBatch", () => {
  it("retries ONLY failed/rate-limited items in a batch instead of re-sending successful items", async () => {
    const tx1 = makeMinimalTx("Sig1");
    const tx2 = makeMinimalTx("Sig2");
    const tx3 = makeMinimalTx("Sig3");

    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            { id: 1, result: tx1 },
            { id: 2, error: { code: -32429, message: "Too many requests" } },
            { id: 3, result: tx3 },
          ]),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ id: 1, result: tx2 }]),
          { status: 200 },
        ),
      );

    const results = await fetchParsedTransactionsBatch(
      "https://rpc.example",
      ["Sig1", "Sig2", "Sig3"],
      { batchSize: 5, pauseMs: 0, retryBaseDelayMs: 1 },
      fetcher,
    );

    expect(fetcher).toHaveBeenCalledTimes(2);
    // Verify 1st request sent all 3, and 2nd request re-sent ONLY Sig2!
    const firstBody = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
    expect(firstBody).toHaveLength(3);
    expect(secondBody).toHaveLength(1);
    expect(secondBody[0].params[0]).toBe("Sig2");

    expect(results.size).toBe(3);
    expect(results.get("Sig1")).toEqual(tx1);
    expect(results.get("Sig2")).toEqual(tx2);
    expect(results.get("Sig3")).toEqual(tx3);
  });

  it("does not retry null results or non-retryable JSON-RPC client errors", async () => {
    const tx1 = makeMinimalTx("Sig1");
    const fetcher = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          { id: 1, result: tx1 },
          { id: 2, result: null },
          { id: 3, error: { code: -32602, message: "Invalid param" } },
        ]),
        { status: 200 },
      ),
    );

    const results = await fetchParsedTransactionsBatch(
      "https://rpc.example",
      ["Sig1", "SigNull", "SigInvalid"],
      { batchSize: 5, pauseMs: 0, retryBaseDelayMs: 1 },
      fetcher,
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(results.size).toBe(1);
    expect(results.get("Sig1")).toEqual(tx1);
  });
});

describe("helius-webhook helpers", () => {
  it("computes deterministic, order- and duplicate-independent hex address hashes", () => {
    const h1 = computeWebhookAddressesHash(["VaultB", "VaultA", "VaultB", ""]);
    const h2 = computeWebhookAddressesHash(["VaultA", "VaultB"]);
    const h3 = computeWebhookAddressesHash(["VaultA", "VaultB", "VaultC"]);

    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{32}$/);
    expect(h3).not.toBe(h1);
  });

  it("syncHeliusWebhook sends PUT with raw/success config, deduplicated sorted addresses, and retries on 429/5xx", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response("Rate limit", { status: 429 }))
      .mockResolvedValueOnce(new Response("Server error", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ webhookID: "wh-123" }), { status: 200 }),
      );

    const result = await syncHeliusWebhook(
      {
        apiKey: "test-key",
        webhookId: "wh-123",
        webhookUrl: "https://example.convex.site/helius/pyth-trades",
        authHeader: "secret-token",
        accountAddresses: ["VaultZ", "VaultA", "VaultZ"],
        baseDelayMs: 1,
      },
      fetcher,
    );

    expect(result).toEqual({ webhookId: "wh-123", addressCount: 2 });
    expect(fetcher).toHaveBeenCalledTimes(3);

    const [calledUrl, calledInit] = fetcher.mock.calls[2];
    expect(calledUrl).toBe("https://api.helius.dev/v0/webhooks/wh-123?api-key=test-key");
    expect(calledInit?.method).toBe("PUT");
    expect(JSON.parse(String(calledInit?.body))).toEqual({
      webhookURL: "https://example.convex.site/helius/pyth-trades",
      transactionTypes: ["ANY"],
      accountAddresses: ["VaultA", "VaultZ"],
      webhookType: "raw",
      txnStatus: "success",
      authHeader: "secret-token",
    });
  });

  it("syncHeliusWebhook does not retry non-429 4xx responses", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("Unauthorized", { status: 401 }));

    await expect(
      syncHeliusWebhook(
        {
          apiKey: "bad-key",
          webhookId: "wh-123",
          webhookUrl: "https://example.convex.site/helius/pyth-trades",
          accountAddresses: ["VaultA"],
          baseDelayMs: 1,
        },
        fetcher,
      ),
    ).rejects.toThrow("Helius webhook PUT HTTP 401");

    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
