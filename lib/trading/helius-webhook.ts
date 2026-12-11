const HELIUS_WEBHOOKS_API_BASE = "https://api.helius.dev/v0/webhooks";
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 1_000;

const FNV_OFFSET_64_A = 0xcbf29ce484222325n;
const FNV_OFFSET_64_B = 0x84222325cbf29ce4n;
const FNV_PRIME_64 = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

function fnv1a64Hex(input: string, seed: bigint): string {
  let hash = seed;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * FNV_PRIME_64) & MASK_64;
  }
  return hash.toString(16).padStart(16, "0");
}

function normalizeAddressList(addresses: string[]): string[] {
  return [
    ...new Set(
      addresses
        .filter((addr): addr is string => typeof addr === "string")
        .map((addr) => addr.trim())
        .filter((addr) => addr.length > 0),
    ),
  ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Pure-JS deterministic 128-bit FNV-1a hex hash of deduplicated,
 * lexicographically sorted webhook account addresses. Runs natively in
 * Convex V8 with zero Node/crypto dependencies.
 */
export function computeWebhookAddressesHash(addresses: string[]): string {
  const canonical = normalizeAddressList(addresses).join(",");
  return `${fnv1a64Hex(canonical, FNV_OFFSET_64_A)}${fnv1a64Hex(canonical, FNV_OFFSET_64_B)}`;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function computeBackoffMs(
  attempt: number,
  retryAfterHeader: string | null,
  baseDelayMs: number,
): number {
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1_000, 15_000);
  }
  const exp = Math.min(baseDelayMs * 2 ** attempt, 16_000);
  return Math.round(exp * (0.5 + Math.random() * 0.5));
}

export interface SyncHeliusWebhookParams {
  apiKey: string;
  webhookId: string;
  webhookUrl: string;
  authHeader?: string;
  accountAddresses: string[];
  maxRetries?: number;
  baseDelayMs?: number;
}

/**
 * Updates an existing Helius Raw Webhook via PUT /v0/webhooks/{webhookId}
 * with `webhookType: "raw"`, `txnStatus: "success"`, `transactionTypes: ["ANY"]`,
 * and deduplicated sorted `accountAddresses`. Retries automatically on 429/5xx.
 */
export async function syncHeliusWebhook(
  params: SyncHeliusWebhookParams,
  fetcher: typeof fetch = fetch,
): Promise<{ webhookId: string; addressCount: number }> {
  const apiKey = params.apiKey?.trim();
  const webhookId = params.webhookId?.trim();
  const webhookUrl = params.webhookUrl?.trim();
  if (!apiKey) throw new Error("Missing Helius API key for webhook sync");
  if (!webhookId) throw new Error("Missing Helius webhookId for webhook sync");
  if (!webhookUrl) throw new Error("Missing webhookUrl for webhook sync");

  const accountAddresses = normalizeAddressList(params.accountAddresses);
  const maxRetries = params.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = params.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;

  const url = `${HELIUS_WEBHOOKS_API_BASE}/${encodeURIComponent(webhookId)}?api-key=${encodeURIComponent(apiKey)}`;
  const body: Record<string, unknown> = {
    webhookURL: webhookUrl,
    transactionTypes: ["ANY"],
    accountAddresses,
    webhookType: "raw",
    txnStatus: "success",
  };
  if (params.authHeader && params.authHeader.trim().length > 0) {
    body.authHeader = params.authHeader.trim();
  }

  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetcher(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });

      if (!response.ok) {
        if (isRetryableStatus(response.status) && attempt < maxRetries) {
          await pause(
            computeBackoffMs(attempt, response.headers.get("retry-after"), baseDelayMs),
          );
          continue;
        }
        const detail = await response.text().catch(() => "");
        throw new Error(
          `Helius webhook PUT HTTP ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        );
      }

      let returnedId = webhookId;
      try {
        const json = (await response.json()) as { webhookID?: unknown; webhookId?: unknown };
        if (typeof json?.webhookID === "string" && json.webhookID.length > 0) {
          returnedId = json.webhookID;
        } else if (typeof json?.webhookId === "string" && json.webhookId.length > 0) {
          returnedId = json.webhookId;
        }
      } catch {
        // Accept empty/non-JSON 2xx responses cleanly
      }

      return {
        webhookId: returnedId,
        addressCount: accountAddresses.length,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        attempt >= maxRetries ||
        (message.startsWith("Helius webhook PUT HTTP 4") &&
          !message.startsWith("Helius webhook PUT HTTP 429"))
      ) {
        throw error instanceof Error ? error : new Error(message);
      }
      await pause(computeBackoffMs(attempt, null, baseDelayMs));
    }
  }
}
