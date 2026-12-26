import type {
  EntropyBlockHeader,
  EntropyFetchLogsResult,
  EntropyRawLog,
} from "./types";

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 1_000;
const DEFAULT_TIMEOUT_MS = 20_000;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function isRateLimitMessage(message: string): boolean {
  return /429|rate limit|too many requests|cu limit|compute units/i.test(
    message,
  );
}

interface JsonRpcErrorLike {
  code?: number;
  message?: unknown;
}

export function redactRpcSecrets(text: string): string {
  let redacted = text
    .replace(
      /([?&](?:dkey|api[_-]?key|apikey|key|token|secret)=)[^&\s"'<>]+/gi,
      "$1[REDACTED]",
    )
    .replace(/(\bdkey=)[^&\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]");
  const rawKey =
    typeof process !== "undefined" ? process.env?.DRPC_API_KEY?.trim() : "";
  if (rawKey && rawKey.length >= 8) {
    redacted = redacted.split(rawKey).join("[REDACTED]");
    const encodedKey = encodeURIComponent(rawKey);
    if (encodedKey !== rawKey) {
      redacted = redacted.split(encodedKey).join("[REDACTED]");
    }
  }
  return redacted;
}

export class EvmRpcError extends Error {
  readonly code?: number;
  readonly status?: number;

  constructor(message: string, opts: { code?: number; status?: number } = {}) {
    super(redactRpcSecrets(message));
    this.name = "EvmRpcError";
    this.code = opts.code;
    this.status = opts.status;
  }
}

function isRateLimitJsonRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as JsonRpcErrorLike;
  if (err.code === -32429 || err.code === 429 || err.code === -32005) {
    return true;
  }
  return isRateLimitMessage(String(err.message ?? ""));
}

const RATE_LIMIT_MESSAGE_RE =
  /rate.?limit|compute units|too many requests|quota|throttl/i;

const NON_RETRYABLE_REVERT_RE = /execution reverted|invalid opcode|revert/i;

const CHUNK_LIMIT_MESSAGE_RE =
  /block range|range is too large|too many results|more than \d+ blocks|ranges? over \d+ blocks|not supported on free plan|exceed maximum block|exceeds max|maximum allowed is \d+|query returned more than|max.*range|upgrade your subscription|payload too large|timed out|timeout|aborted|invalid params|response size/i;

const MAX_ERROR_BODY_SNIPPET = 200;

interface ParsedHttpRpcError {
  rpcError?: JsonRpcErrorLike;
  snippet?: string;
}

async function parseHttpErrorResponse(
  response: Response,
): Promise<ParsedHttpRpcError> {
  try {
    const raw = await response.text();
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const json = JSON.parse(trimmed) as { error?: unknown };
      if (
        json &&
        typeof json === "object" &&
        json.error &&
        typeof json.error === "object"
      ) {
        const rpcErr = json.error as JsonRpcErrorLike;
        return {
          rpcError:
            typeof rpcErr.message === "string"
              ? { ...rpcErr, message: redactRpcSecrets(rpcErr.message) }
              : rpcErr,
        };
      }
    } catch {
      // Fall through to plain-text snippet for non-JSON error bodies.
    }
    const collapsed = redactRpcSecrets(trimmed.replace(/\s+/g, " "));
    return {
      snippet:
        collapsed.length > MAX_ERROR_BODY_SNIPPET
          ? `${collapsed.slice(0, MAX_ERROR_BODY_SNIPPET)}...`
          : collapsed,
    };
  } catch {
    return {};
  }
}

function isRetryableJsonRpcError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as JsonRpcErrorLike;
  const message = String(err.message ?? "");
  // Never retry deterministic EVM reverts.
  if (NON_RETRYABLE_REVERT_RE.test(message)) return false;
  // Never retry block-range/chunk limit errors — let fetchLogsAdaptive halve or fail over immediately.
  if (CHUNK_LIMIT_MESSAGE_RE.test(message)) return false;
  if (isRateLimitJsonRpcError(error)) return true;
  const code = err.code;
  return (
    typeof code === "number" &&
    ((code <= -32000 && code >= -32099) || code === -32603)
  );
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return true;
    }
    return /timed out|timeout|aborted/i.test(error.message);
  }
  return /timed out|timeout|aborted/i.test(String(error));
}

function isChunkLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof EvmRpcError) {
    if (error.status === 429) return false;
    if (error.status === 413) return true;
  }
  if (RATE_LIMIT_MESSAGE_RE.test(message)) return false;
  if (error instanceof EvmRpcError) {
    // HTTP 403 auth/archive errors (e.g. PublicNode "-32602 Archive requests require a personal token")
    // must fail over unless the message explicitly reports a chunk/range limit.
    if (error.status === 403) return CHUNK_LIMIT_MESSAGE_RE.test(message);
    if (error.code === -32602) return true;
    // Some RPCs (e.g. HyperEVM) overload -32005 for pure rate limits; fail over instead of halving.
    if (
      error.code === -32005 &&
      !(isRateLimitMessage(message) && !CHUNK_LIMIT_MESSAGE_RE.test(message))
    ) {
      return true;
    }
  }
  return CHUNK_LIMIT_MESSAGE_RE.test(message);
}

function computeBackoffMs(
  attempt: number,
  retryAfterHeader?: string | null,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
): number {
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1_000, 15_000);
  }
  const exp = Math.min(baseDelayMs * 2 ** attempt, 16_000);
  // Equal jitter: [50%, 100%] of exponential backoff to avoid thundering herds.
  return Math.round(exp * (0.5 + Math.random() * 0.5));
}

export interface PostEvmRpcJsonOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}

export async function postEvmRpcJson<T = unknown>(
  endpoint: string,
  body: unknown,
  fetcher: typeof fetch = fetch,
  options: PostEvmRpcJsonOptions = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const parsed = await parseHttpErrorResponse(response);
        const rpcError = parsed.rpcError;
        const rpcErrMessage = String(rpcError?.message ?? "");
        const isChunkLimitBody =
          rpcError !== undefined &&
          response.status !== 429 &&
          !RATE_LIMIT_MESSAGE_RE.test(rpcErrMessage) &&
          CHUNK_LIMIT_MESSAGE_RE.test(rpcErrMessage);
        if (
          !isChunkLimitBody &&
          isRetryableStatus(response.status) &&
          attempt < maxRetries
        ) {
          const delay = computeBackoffMs(
            attempt,
            response.headers.get("retry-after"),
            baseDelayMs,
          );
          await pause(delay);
          continue;
        }
        if (rpcError) {
          const codeLabel =
            rpcError.code !== undefined ? String(rpcError.code) : "unknown";
          const messageText = String(rpcError.message ?? "unknown");
          throw new EvmRpcError(
            `EVM RPC HTTP ${response.status} (${codeLabel}): ${messageText}`,
            { status: response.status, code: rpcError.code },
          );
        }
        const suffix = parsed.snippet ? `: ${parsed.snippet}` : "";
        throw new EvmRpcError(`EVM RPC HTTP ${response.status}${suffix}`, {
          status: response.status,
        });
      }

      const json = (await response.json()) as {
        result?: T;
        error?: JsonRpcErrorLike;
      };

      if (json && typeof json === "object" && "error" in json && json.error) {
        const rpcError = json.error;
        const msg = `EVM RPC error (${rpcError.code ?? "unknown"}): ${String(rpcError.message ?? "unknown")}`;
        if (isRetryableJsonRpcError(rpcError) && attempt < maxRetries) {
          await pause(computeBackoffMs(attempt, null, baseDelayMs));
          continue;
        }
        throw new EvmRpcError(msg, { code: rpcError.code });
      }

      return json.result as T;
    } catch (error) {
      if (error instanceof EvmRpcError) {
        // Retry decisions for EvmRpcError already happened before throwing.
        throw error;
      }

      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= maxRetries) {
        throw error instanceof Error ? error : new Error(message);
      }
      await pause(computeBackoffMs(attempt, null, baseDelayMs));
    }
  }
}

export function toBlockHex(block: number): string {
  return "0x" + Math.max(0, Math.floor(block)).toString(16);
}

function parseHexBlockNumber(hex: string): number {
  const n = parseInt(hex, 16);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid hex number from RPC: ${hex}`);
  }
  return n;
}

export interface RpcCallOptions extends PostEvmRpcJsonOptions {
  fetcher?: typeof fetch;
}

export async function getLatestBlockNumber(
  endpoints: string | string[],
  options: RpcCallOptions = {},
): Promise<number> {
  const list = Array.isArray(endpoints) ? endpoints : [endpoints];
  const fetcher = options.fetcher ?? fetch;
  let lastError: unknown;

  for (const endpoint of list) {
    try {
      const hex = await postEvmRpcJson<string>(
        endpoint,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_blockNumber",
          params: [],
        },
        fetcher,
        options,
      );
      return parseHexBlockNumber(hex);
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`eth_blockNumber failed across ${list.length} endpoints`);
}

export async function getBlockHeader(
  endpoints: string | string[],
  blockTagOrNumber: number | "latest" | "finalized" | "safe",
  options: RpcCallOptions = {},
): Promise<EntropyBlockHeader | null> {
  const list = Array.isArray(endpoints) ? endpoints : [endpoints];
  const fetcher = options.fetcher ?? fetch;
  const tag =
    typeof blockTagOrNumber === "number"
      ? toBlockHex(blockTagOrNumber)
      : blockTagOrNumber;
  let lastError: unknown;

  for (const endpoint of list) {
    try {
      const block = await postEvmRpcJson<{
        number?: string;
        hash?: string;
        parentHash?: string;
        timestamp?: string;
      } | null>(
        endpoint,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_getBlockByNumber",
          params: [tag, false],
        },
        fetcher,
        options,
      );
      if (!block || !block.number || !block.hash || !block.parentHash) {
        return null;
      }
      return {
        number: parseHexBlockNumber(block.number),
        hash: block.hash.toLowerCase(),
        parentHash: block.parentHash.toLowerCase(),
        timestamp: block.timestamp ? parseHexBlockNumber(block.timestamp) : 0,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`eth_getBlockByNumber failed across ${list.length} endpoints`);
}

export async function ethCall(
  endpoints: string | string[],
  to: string,
  data: string,
  blockTag: number | "latest" | "finalized" | "safe" = "latest",
  options: RpcCallOptions = {},
): Promise<string> {
  const list = Array.isArray(endpoints) ? endpoints : [endpoints];
  const fetcher = options.fetcher ?? fetch;
  const tag = typeof blockTag === "number" ? toBlockHex(blockTag) : blockTag;
  let lastError: unknown;

  for (const endpoint of list) {
    try {
      const result = await postEvmRpcJson<string>(
        endpoint,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to, data }, tag],
        },
        fetcher,
        options,
      );
      if (typeof result !== "string") {
        throw new Error("eth_call returned non-string result");
      }
      return result;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`eth_call failed across ${list.length} endpoints`);
}

export interface FetchLogsAdaptiveParams {
  address: string[];
  fromBlock: number;
  toBlock: number;
  topics?: Array<string | string[] | null>;
  endpoints: string[];
  defaultChunkSize?: number;
  minChunkSize?: number;
  maxChunksPerTick?: number;
  fetcher?: typeof fetch;
  rpcOptions?: PostEvmRpcJsonOptions;
}

/**
 * Adaptive eth_getLogs scanner:
 * - Tries endpoints in order (dRPC primary when configured, then public fallbacks).
 * - Halves chunk size down to `minChunkSize` on range/size/timeout/`-32602`/413 errors.
 * - When an endpoint is cramped down to `minChunkSize` with more than `defaultChunkSize`
 *   blocks remaining, probes later endpoints at `defaultChunkSize` (fast-fail with
 *   `maxRetries: 0` and capped timeout) and reverts to the cramped endpoint at
 *   `minChunkSize` (locked, no re-probing) if fallbacks fail or are also cramped.
 * - Honors `maxChunksPerTick` so Convex actions stay safely within runtime budgets.
 */
export async function fetchLogsAdaptive(
  params: FetchLogsAdaptiveParams,
): Promise<EntropyFetchLogsResult> {
  const {
    address,
    fromBlock,
    toBlock,
    topics,
    endpoints,
    defaultChunkSize = 2000,
    minChunkSize = 100,
    maxChunksPerTick = 15,
    fetcher = fetch,
    rpcOptions,
  } = params;

  if (endpoints.length === 0) {
    throw new Error("fetchLogsAdaptive requires at least one RPC endpoint");
  }
  if (fromBlock > toBlock) {
    return {
      logs: [],
      lastScannedBlock: fromBlock - 1,
      reachedTarget: true,
      rpcUsed: endpoints[0],
      chunksUsed: 0,
    };
  }

  const effectiveDefault = Math.max(minChunkSize, defaultChunkSize);
  const normalizedAddresses = address.map((a) => a.toLowerCase());
  const logs: EntropyRawLog[] = [];
  let cursor = fromBlock;
  let chunkSize = effectiveDefault;
  let chunksUsed = 0;
  let endpointIndex = 0;
  let crampedFallbackIndex: number | null = null;
  let probeActive = false;
  let lockedToCramped = false;
  let rpcUsed = endpoints[0];

  const advanceOrRevert = (): boolean => {
    if (!lockedToCramped && endpointIndex + 1 < endpoints.length) {
      endpointIndex += 1;
      chunkSize = effectiveDefault;
      probeActive = crampedFallbackIndex !== null;
      return true;
    }
    if (crampedFallbackIndex !== null && !lockedToCramped) {
      endpointIndex = crampedFallbackIndex;
      chunkSize = minChunkSize;
      probeActive = false;
      lockedToCramped = true;
      return true;
    }
    return false;
  };

  while (cursor <= toBlock && chunksUsed < maxChunksPerTick) {
    const chunkEnd = Math.min(toBlock, cursor + chunkSize - 1);
    const filter: Record<string, unknown> = {
      address:
        normalizedAddresses.length === 1
          ? normalizedAddresses[0]
          : normalizedAddresses,
      fromBlock: toBlockHex(cursor),
      toBlock: toBlockHex(chunkEnd),
    };
    if (topics && topics.length > 0) {
      filter.topics = topics;
    }

    const endpoint = endpoints[endpointIndex];
    const callOptions = probeActive
      ? {
          ...rpcOptions,
          maxRetries: 0,
          timeoutMs: Math.min(
            rpcOptions?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            10_000,
          ),
        }
      : rpcOptions;
    let chunkSucceeded = false;
    let lastError: unknown;

    try {
      const result = await postEvmRpcJson<EntropyRawLog[]>(
        endpoint,
        {
          jsonrpc: "2.0",
          id: chunksUsed + 1,
          method: "eth_getLogs",
          params: [filter],
        },
        fetcher,
        callOptions,
      );
      if (!Array.isArray(result)) {
        throw new Error(
          `eth_getLogs returned non-array result for block range ${cursor}-${chunkEnd}`,
        );
      }
      chunksUsed += 1;
      rpcUsed = endpoint;
      logs.push(...result);
      cursor = chunkEnd + 1;
      if (probeActive && chunkSize > minChunkSize) {
        // Restore normal rpcOptions while keeping crampedFallbackIndex intact
        // so a later hard failure on the fallback can still revert safely.
        probeActive = false;
      }
      chunkSucceeded = true;
    } catch (err) {
      lastError = err;
      if (!(probeActive && isTimeoutError(err)) && isChunkLimitError(err)) {
        const actualSpan = chunkEnd - cursor + 1;
        const effectiveSize = Math.min(chunkSize, actualSpan);
        if (effectiveSize > minChunkSize) {
          const nextChunkSize = Math.max(
            minChunkSize,
            Math.floor(effectiveSize / 2),
          );
          if (
            nextChunkSize <= minChunkSize &&
            !lockedToCramped &&
            effectiveDefault > minChunkSize &&
            toBlock - cursor + 1 > effectiveDefault &&
            endpoints.length > 1
          ) {
            if (crampedFallbackIndex === null) {
              crampedFallbackIndex = endpointIndex;
            }
            if (advanceOrRevert()) {
              continue;
            }
          }
          chunkSize = nextChunkSize;
          continue;
        }
      }
    }

    if (!chunkSucceeded) {
      if (advanceOrRevert()) {
        continue;
      }
      throw lastError instanceof Error
        ? lastError
        : new Error(`eth_getLogs failed at block range ${cursor}-${chunkEnd}`);
    }
  }

  return {
    logs,
    lastScannedBlock: cursor - 1,
    reachedTarget: cursor > toBlock,
    rpcUsed,
    chunksUsed,
  };
}
