import type { ParsedSolanaTx } from "./types";

const MAX_RETRIES = 4;

export function resolveHeliusRpcEndpoint(): string {
  const primary = process.env.PRIMARY_SOLANA_RPC_URL?.trim();
  if (primary) return primary;
  const apiKey = process.env.HELIUS_API_KEY?.trim();
  if (apiKey) return `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`;
  throw new Error("Missing PRIMARY_SOLANA_RPC_URL or HELIUS_API_KEY");
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function isRateLimitMessage(message: string): boolean {
  return /429|rate limit|too many requests/i.test(message);
}

async function postRpcJson(
  endpoint: string,
  body: unknown,
  fetcher: typeof fetch,
  timeoutMs = 20_000,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        if (isRetryableStatus(response.status) && attempt < MAX_RETRIES) {
          const retryAfter = Number(response.headers.get("retry-after"));
          const delay =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(retryAfter * 1_000, 15_000)
              : 2_000 * 2 ** attempt;
          await pause(delay);
          continue;
        }
        throw new Error(`Helius RPC HTTP ${response.status}`);
      }
      const json = await response.json();
      // Helius can return JSON-RPC -32429 inside a 200 array/object envelope
      const hasBatchRateLimit =
        Array.isArray(json) &&
        json.some(
          (item) =>
            item &&
            typeof item === "object" &&
            "error" in item &&
            isRateLimitMessage(String((item as { error?: { message?: unknown } }).error?.message ?? "")),
        );
      if (hasBatchRateLimit && attempt < MAX_RETRIES) {
        await pause(2_000 * 2 ** attempt);
        continue;
      }
      return json;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= MAX_RETRIES || (message.startsWith("Helius RPC HTTP 4") && !isRateLimitMessage(message))) {
        throw error instanceof Error ? error : new Error(message);
      }
      await pause(2_000 * 2 ** attempt);
    }
  }
}

export interface SignatureRow {
  signature: string;
  slot: number;
  blockTime: number | null;
  err: unknown;
}

export async function fetchSignaturesForPool(
  endpoint: string,
  poolAddress: string,
  options: { until?: string; limit: number; maxPages?: number },
  fetcher: typeof fetch = fetch,
): Promise<{ newestSignature: string | null; signatures: string[]; reachedCap: boolean }> {
  const maxPages = Math.max(1, options.maxPages ?? (options.until ? 2 : 1));
  const limit = Math.min(100, Math.max(1, options.limit));
  const collected: string[] = [];
  const seen = new Set<string>();
  let newestSignature: string | null = null;
  let before: string | undefined;
  let reachedCap = false;

  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, unknown> = {
      limit,
      commitment: "finalized",
    };
    if (options.until) params.until = options.until;
    if (before) params.before = before;

    const envelope = (await postRpcJson(
      endpoint,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "getSignaturesForAddress",
        params: [poolAddress, params],
      },
      fetcher,
    )) as { result?: SignatureRow[]; error?: { code?: number; message?: string } };

    if (envelope?.error) {
      throw new Error(
        `getSignaturesForAddress error ${envelope.error.code ?? ""}: ${envelope.error.message ?? "unknown"}`,
      );
    }
    const rows = Array.isArray(envelope?.result) ? envelope.result : [];
    if (rows.length === 0) break;

    if (!newestSignature) {
      newestSignature = rows[0].signature;
    }

    for (const row of rows) {
      if (row.err === null && !seen.has(row.signature)) {
        seen.add(row.signature);
        collected.push(row.signature);
      }
    }

    if (!options.until || rows.length < limit) break;
    if (page === maxPages - 1) {
      reachedCap = true;
      break;
    }
    before = rows[rows.length - 1].signature;
  }

  return { newestSignature, signatures: collected, reachedCap };
}

export async function fetchParsedTransactionsBatch(
  endpoint: string,
  signatures: string[],
  options: { batchSize?: number; pauseMs?: number } = {},
  fetcher: typeof fetch = fetch,
): Promise<Map<string, ParsedSolanaTx>> {
  const batchSize = Math.max(1, Math.min(25, options.batchSize ?? 5));
  const pauseMs = Math.max(0, options.pauseMs ?? 1_000);
  const results = new Map<string, ParsedSolanaTx>();

  for (let offset = 0; offset < signatures.length; offset += batchSize) {
    if (offset > 0 && pauseMs > 0) await pause(pauseMs);
    const slice = signatures.slice(offset, offset + batchSize);
    const batchRequest = slice.map((signature, idx) => ({
      jsonrpc: "2.0",
      id: idx + 1,
      method: "getTransaction",
      params: [
        signature,
        {
          encoding: "jsonParsed",
          maxSupportedTransactionVersion: 1,
          commitment: "finalized",
        },
      ],
    }));

    const response = await postRpcJson(endpoint, batchRequest, fetcher, 25_000);
    if (!Array.isArray(response)) {
      throw new Error("Unexpected batch getTransaction response");
    }

    for (const item of response as Array<{
      id?: number;
      result?: ParsedSolanaTx | null;
    }>) {
      const tx = item?.result;
      const sig = tx?.transaction?.signatures?.[0];
      if (tx && typeof sig === "string") {
        results.set(sig, tx);
      }
    }
  }

  return results;
}

export async function fetchAccountOwnerPrograms(
  endpoint: string,
  addresses: string[],
  fetcher: typeof fetch = fetch,
): Promise<Map<string, string>> {
  const unique = [...new Set(addresses.filter((a) => typeof a === "string" && a.length > 0))];
  const owners = new Map<string, string>();
  const chunkSize = 100;

  for (let offset = 0; offset < unique.length; offset += chunkSize) {
    if (offset > 0) await pause(200);
    const slice = unique.slice(offset, offset + chunkSize);
    try {
      const envelope = (await postRpcJson(
        endpoint,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "getMultipleAccounts",
          params: [slice, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }],
        },
        fetcher,
      )) as { result?: { value?: Array<{ owner?: string } | null> } };

      const values = envelope?.result?.value ?? [];
      for (let i = 0; i < slice.length; i++) {
        const ownerProgram = values[i]?.owner;
        if (typeof ownerProgram === "string" && ownerProgram.length > 0) {
          owners.set(slice[i], ownerProgram);
        }
      }
    } catch {
      // Best-effort enrichment; fall back to tracked pool/vault lists if unavailable.
    }
  }

  return owners;
}
