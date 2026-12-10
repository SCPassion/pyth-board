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

interface JsonRpcErrorLike {
  code?: number;
  message?: unknown;
}

function isRateLimitJsonRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as JsonRpcErrorLike;
  if (err.code === -32429 || err.code === 429) return true;
  return isRateLimitMessage(String(err.message ?? ""));
}

function isRetryableJsonRpcError(error: unknown): boolean {
  if (isRateLimitJsonRpcError(error)) return true;
  if (!error || typeof error !== "object") return false;
  const code = (error as JsonRpcErrorLike).code;
  // Transient server-side JSON-RPC errors (-32000..-32099, -32603 internal error)
  return (typeof code === "number" && ((code <= -32000 && code >= -32099) || code === -32603));
}

function computeBackoffMs(
  attempt: number,
  retryAfterHeader?: string | null,
  baseDelayMs = 2_000,
): number {
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1_000, 15_000);
  }
  const exp = Math.min(baseDelayMs * 2 ** attempt, 16_000);
  // Equal jitter: [50%, 100%] of exponential backoff to avoid thundering herds.
  return Math.round(exp * (0.5 + Math.random() * 0.5));
}

export interface PostRpcJsonOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  checkBatchRateLimit?: boolean;
}

export async function postRpcJson(
  endpoint: string,
  body: unknown,
  fetcher: typeof fetch = fetch,
  timeoutMs = 20_000,
  options: PostRpcJsonOptions = {},
): Promise<unknown> {
  const maxRetries = options.maxRetries ?? MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? 2_000;
  const checkBatchRateLimit = options.checkBatchRateLimit ?? true;

  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          const delay = computeBackoffMs(
            attempt,
            response.headers.get("retry-after"),
            baseDelayMs,
          );
          await pause(delay);
          continue;
        }
        throw new Error(`Helius RPC HTTP ${response.status}`);
      }
      const json = await response.json();

      // Handle single-object JSON-RPC rate-limit errors (e.g. code -32429 inside HTTP 200)
      if (!Array.isArray(json) && json !== null && typeof json === "object" && "error" in json) {
        const rpcError = (json as { error?: JsonRpcErrorLike }).error;
        if (isRateLimitJsonRpcError(rpcError)) {
          if (attempt < maxRetries) {
            await pause(computeBackoffMs(attempt, null, baseDelayMs));
            continue;
          }
          throw new Error(
            `Helius RPC rate limit (${rpcError?.code ?? -32429}): ${String(rpcError?.message ?? "rate limited")}`,
          );
        }
      }

      // Handle batch JSON-RPC rate-limit errors inside HTTP 200 array envelopes
      if (checkBatchRateLimit && Array.isArray(json)) {
        const rateLimitedItem = json.find(
          (item) =>
            item !== null &&
            typeof item === "object" &&
            "error" in item &&
            isRateLimitJsonRpcError((item as { error?: unknown }).error),
        ) as { error?: JsonRpcErrorLike } | undefined;
        if (rateLimitedItem) {
          if (attempt < maxRetries) {
            await pause(computeBackoffMs(attempt, null, baseDelayMs));
            continue;
          }
          throw new Error(
            `Helius RPC batch rate limit (${rateLimitedItem.error?.code ?? -32429}): ${String(rateLimitedItem.error?.message ?? "rate limited")}`,
          );
        }
      }

      return json;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        attempt >= maxRetries ||
        (message.startsWith("Helius RPC HTTP 4") && !isRateLimitMessage(message)) ||
        message.startsWith("Helius RPC rate limit") ||
        message.startsWith("Helius RPC batch rate limit")
      ) {
        throw error instanceof Error ? error : new Error(message);
      }
      await pause(computeBackoffMs(attempt, null, baseDelayMs));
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
  options: { until?: string; limit: number; maxPages?: number; retryBaseDelayMs?: number },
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
      20_000,
      options.retryBaseDelayMs !== undefined
        ? { baseDelayMs: options.retryBaseDelayMs }
        : undefined,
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
  options: { batchSize?: number; pauseMs?: number; retryBaseDelayMs?: number } = {},
  fetcher: typeof fetch = fetch,
): Promise<Map<string, ParsedSolanaTx>> {
  const batchSize = Math.max(1, Math.min(25, options.batchSize ?? 5));
  const pauseMs = Math.max(0, options.pauseMs ?? 1_000);
  const retryBaseDelayMs = options.retryBaseDelayMs ?? 2_000;
  const results = new Map<string, ParsedSolanaTx>();

  for (let offset = 0; offset < signatures.length; offset += batchSize) {
    if (offset > 0 && pauseMs > 0) await pause(pauseMs);
    let pending = signatures.slice(offset, offset + batchSize);

    for (let attempt = 0; pending.length > 0 && attempt <= MAX_RETRIES; attempt++) {
      if (attempt > 0) {
        await pause(computeBackoffMs(attempt - 1, null, retryBaseDelayMs));
      }

      const idToSig = new Map<number, string>();
      const batchRequest = pending.map((signature, idx) => {
        const id = idx + 1;
        idToSig.set(id, signature);
        return {
          jsonrpc: "2.0",
          id,
          method: "getTransaction",
          params: [
            signature,
            {
              encoding: "jsonParsed",
              maxSupportedTransactionVersion: 1,
              commitment: "finalized",
            },
          ],
        };
      });

      const response = await postRpcJson(
        endpoint,
        batchRequest,
        fetcher,
        25_000,
        { checkBatchRateLimit: false, baseDelayMs: retryBaseDelayMs },
      );
      if (!Array.isArray(response)) {
        throw new Error("Unexpected batch getTransaction response");
      }

      const seenIds = new Set<number>();
      const nextPending: string[] = [];

      for (const item of response as Array<{
        id?: number;
        result?: ParsedSolanaTx | null;
        error?: JsonRpcErrorLike;
      }>) {
        const itemId = typeof item?.id === "number" ? item.id : undefined;
        if (itemId !== undefined) seenIds.add(itemId);
        const expectedSig = itemId !== undefined ? idToSig.get(itemId) : undefined;

        if (item?.error) {
          if (expectedSig && isRetryableJsonRpcError(item.error)) {
            nextPending.push(expectedSig);
          }
          continue;
        }

        const tx = item?.result;
        const sig = tx?.transaction?.signatures?.[0] ?? expectedSig;
        if (tx && typeof sig === "string") {
          results.set(sig, tx);
        }
      }

      // Retry any signature whose response item was omitted from the batch envelope.
      for (const [id, sig] of idToSig.entries()) {
        if (!seenIds.has(id)) {
          nextPending.push(sig);
        }
      }

      pending = nextPending;
    }
  }

  return results;
}

export async function fetchAccountOwnerPrograms(
  endpoint: string,
  addresses: string[],
  fetcher: typeof fetch = fetch,
  options: { baseDelayMs?: number } = {},
): Promise<Map<string, string>> {
  const unique = [...new Set(addresses.filter((a) => typeof a === "string" && a.length > 0))];
  const owners = new Map<string, string>();
  const chunkSize = 100;

  for (let offset = 0; offset < unique.length; offset += chunkSize) {
    if (offset > 0) await pause(200);
    const slice = unique.slice(offset, offset + chunkSize);
    const envelope = (await postRpcJson(
      endpoint,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "getMultipleAccounts",
        params: [slice, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }],
      },
      fetcher,
      20_000,
      options.baseDelayMs !== undefined ? { baseDelayMs: options.baseDelayMs } : undefined,
    )) as {
      result?: { value?: Array<{ owner?: string } | null> };
      error?: { code?: number; message?: string };
    };

    if (envelope?.error) {
      throw new Error(
        `getMultipleAccounts error ${envelope.error.code ?? ""}: ${envelope.error.message ?? "unknown"}`,
      );
    }

    const values = envelope?.result?.value;
    if (!Array.isArray(values)) {
      throw new Error("Unexpected getMultipleAccounts response");
    }

    for (let i = 0; i < slice.length; i++) {
      const ownerProgram = values[i]?.owner;
      if (typeof ownerProgram === "string" && ownerProgram.length > 0) {
        owners.set(slice[i], ownerProgram);
      }
    }
  }

  return owners;
}
