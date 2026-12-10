import { describe, expect, it, vi } from "vitest";
import {
  fetchAccountOwnerPrograms,
  fetchSignaturesForPool,
} from "@/lib/trading/rpc";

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
});
