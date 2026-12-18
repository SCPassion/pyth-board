# `$PYTH` Solana Trading Activity Tracker (`/activity`)

Documentation covering the architecture, classification logic, database/RPC cost optimizations, live benchmark results, frontend design, and production operations runbook for Pyth Board's [`/activity`](https://pyth.scptech.xyz/activity) page.

---

## 1. Overview & Design Goals

The `/activity` tracker monitors real-time on-chain DEX trading activity for **`$PYTH`** (`HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3`, 6 decimals) on Solana. It replaced the legacy instruction-specific `tracker*` implementation with a from-scratch, balance-delta architecture designed around three constraints:

1. **Near-real-time visibility (~1–2s)** from Solana confirmation to the `/activity` UI.
2. **Automatic pool & vault coverage** capturing >99.9% of `$PYTH` Solana DEX volume without manual maintenance.
3. **Free/near-free operating cost**: stays within **Helius Free (\$0/mo, 1M credits/mo, 1 active webhook)** and **Convex Starter (\$0/mo base + ~\$0.00–\$0.25/mo typical)**.

---

## 2. Architecture & Data Flow

```mermaid
flowchart LR
  Solana["Solana Mainnet Confirmed Swaps"] -->|"Helius Raw Webhook (txnStatus=success)"| HTTP["POST /helius/pyth-trades"]
  HTTP --> Norm["raw-normalizer + Balance-Delta Classifier"]
  Norm --> Trades[("pythDexTrades, pythWhaleTrades & pythSeenNonSwapSigs")]
  CronRollup["30m Rollup Cron"] -->|"Folds new trades"| Buckets[("Hourly/Daily Rollup Buckets")]
  CronRollup -->|"30m short / 2h long"| Cache[("pythDexSummaryCache")]
  Cache -->|"1-doc read + unified live delta overlay"| UI["/activity Dashboard (~1-2s live)"]
  Trades -->|"Live Feed, Whale Index & Live Delta Tail"| UI
  Discovery["6h Discovery Cron (GeckoTerminal + DexScreener)"] -->|"7-DEX Batch Vault Decode + Sync"| HeliusAPI["Helius Webhook PUT"]
  Reconcile["60m / 120m Reconciliation Cron"] -->|"Backfills any missed sigs"| Trades
```

### Real-Time Webhook Pipeline
1. **Helius Raw Webhook** watches the active `$PYTH` pool token vaults with `webhookType: "raw"`, `txnStatus: "success"` (failed txs are filtered at Helius's edge for 0 credits), and `transactionTypes: ["ANY"]`.
2. **`POST /helius/pyth-trades`** (`convex/http.ts`) validates the `Authorization` header against `HELIUS_WEBHOOK_SECRET || HELIUS_API_KEY`, flattens v0 lookup-table addresses and inner instruction program IDs via `normalizeRawTransaction` (`lib/trading/raw-normalizer.ts`), resolves any uncached token account owners via `fetchAccountOwnerPrograms`, and classifies each transaction.
3. Valid trades insert into `pythDexTrades`; transactions that touch watched vaults without changing pool/trader `$PYTH` balances (`zero_pyth_delta` MEV/arb no-ops) record their signature in `pythSeenNonSwapSigs` so hourly reconciliation never re-fetches them.

### Balance-Delta Classification (`lib/trading/classifier.ts`)
Instead of brittle per-router instruction decoders that break on new aggregators or obfuscated programs, swaps are classified directly from pre/post token & SOL balance changes (with `maxSupportedTransactionVersion: 1` support):

- **`BUY`**: Net trader `$PYTH` increase paired with net counter-asset spend across tracked pools/vaults.
- **`SELL`**: Net trader `$PYTH` decrease paired with net counter-asset receipt.
- **`ARB`**: Keeper/bot cycle with small residual `$PYTH` profit (<5% of cycled `$PYTH`, falling through from net-delta checks when cycled volume dominates) or counter-asset profit on a closed `$PYTH` loop.
- **`INTERMEDIATE`**: Multi-hop pass-through where `$PYTH` is bridged cleanly between two non-`$PYTH` tokens.
- **Aggregator & Pool Attributions**:
  - Pairs keeper-paid **Jupiter DCA / Limit Order** fills across Order PDAs and the underlying user wallet.
  - Excludes Meteora Dynamic Vaults (`24Uqj9…`) and `Tokenkeg…`/`Tokenz…` program-owned fee vaults from trader attribution (`POOL_OWNER_PROGRAMS` / `NON_TRADER_OWNER_PROGRAMS`).
  - Merges WSOL + native SOL balance changes (excluding Jito tip transfers) and validates USD spot/counter prices with a `[0.85x, 1.15x]` outlier band on `INTERMEDIATE` legs.

---

## 3. Automatic Pool & Vault Discovery (`lib/trading/pools.ts`)

Every **6 hours** (`discover pyth dex pools` cron in `convex/crons.ts`):

1. **Multi-Source Pool Fetch**: Queries **GeckoTerminal** (pages 1–2) and **DexScreener** for `$PYTH` pools, ranking up to the **top 30 active pools** with 4-cycle (24h) hysteresis (`lowActivityStreak`) so pools never flap in/out.
2. **7-DEX Batched Vault Resolution (`resolvePoolsPythVaultsBatch`)**: Decodes `$PYTH` vaults in a single batched `getMultipleAccounts` RPC call across 7 DEX account layouts (**Orca Whirlpool**, **Raydium CLMM** [excluding reward vaults], **Raydium CPMM**, **Raydium AMM V4**, **Meteora DLMM**, **Meteora Dynamic Vaults**, **Meteora DAMM v2**) and derives authoritative `{ dex, poolType }` labels directly from each pool's on-chain `account.owner` program.
3. **Diff-Only Webhook Update (`lib/trading/helius-webhook.ts`)**: Computes a pure-JS 128-bit FNV-1a hash (`computeWebhookAddressesHash`) of the sorted vault list and issues `PUT https://api.helius.xyz/v0/webhooks/{webhookId}` only when `force` is set or the vault hash changes.
4. **Anchor-Only First-Time Sync (`convex/pythTradingSync.ts`)**: When a pool has `lastSignature === null`, the first reconciliation anchors the latest signature (`limit: 1`) with 0 `getTransaction` calls so quiet pools never backfill incomplete pre-launch history.

---

## 4. Convex Database Design & Cost Optimizations

### Schema Tables (`convex/schema.ts`)
- **`pythDexPools`** (`by_poolAddress`, `by_active`): Tracked Solana pools, resolved `$PYTH` vaults, 24h metrics, hysteresis streak, and reconciliation cursors.
- **`pythDexTrades`** (`by_signature`, `by_blockTime`, `by_trader_and_blockTime`): Raw verified swaps with 3 lean indexes; automatically pruned after **3 days**.
- **`pythWhaleTrades`** (`by_signature`, `by_blockTime`, `by_trader_and_blockTime`): Dedicated mirror of `>= $100` swaps populated idempotently on ingest (and via paginated `backfillWhaleTrades`) and retained for **7 days** (independent of the 3-day raw window).
- **Incremental Rollup Tables** (retained permanently):
  - `pythDexBuckets` (`by_bucketStart`): Hourly flow totals (`pyth` & `usd` volume and counts by kind).
  - `pythDexVenueBuckets` (`by_bucketStart`, `by_bucketStart_and_name`): Hourly venue splits.
  - `pythDexRouterBuckets` (`by_bucketStart`, `by_bucketStart_and_name`): Hourly router/aggregator splits.
  - `pythDexTraderBuckets` (`by_dayStart`, `by_dayStart_and_trader`): Daily per-trader buy/sell/volume rollups eliminating truncation on `24h`/`7d`/`30d` rankings.
- **`pythDexSummaryCache`** (`by_key`): Single-document cached `overview` and directional/all `breakdown` snapshots per window plus `watermarkCreationTime` / `watermarkBlockTime`.
- **`pythDexSyncState`** (`by_key`): Singleton `"main"` state tracking `trackingSince`, `latestPriceUsd`, `lastTradeAt`, `summaryCacheIds`, `webhookAddressesHash`, compact `webhookConfigJson`, sync lease locks, and fallback prices.
- **`pythKnownOwners`** (`by_address`, `by_ownerProgram`, `by_updatedAt`): Stores non-System-Program owners (PDAs/vaults) fetched via `by_address` point lookups (`lookupKnownOwners` / `getWebhookContext({ candidateOwners })`) with a **14-day TTL** pruned in `pruneOldTrades`, while plain EOAs stay cached in isolate memory (`MAX_IN_MEMORY_KNOWN_OWNERS = 5,000`).
- **`pythSeenNonSwapSigs`** (`by_signature`, `by_seenAt`): 48-hour cache of inspected non-swap transactions so reconciliation skips redundant RPC lookups.

### Key DB & RPC Optimizations
1. **1-Doc Webhook Context + Point Lookups**: `upsertPools` serializes active pools (`{ a, d, t, v }`) into `pythDexSyncState.webhookConfigJson` so `getWebhookContext` reads 1 document instead of scanning `pythDexPools` + `pythKnownOwners`; candidate owners from incoming transactions are resolved via bounded `by_address` point lookups (`lookupKnownOwners`), and warm isolates retain PDAs ahead of EOAs across 30m refreshes.
2. **Dedicated `pythWhaleTrades` (`>= $100`) & Bounded Filtered Pagination**: `recentTrades` routes `minUsd >= 100` to `pythWhaleTrades` (skipping redundant `usdValue >= 100` post-filtering on `$100+` queries) and applies `maximumRowsRead <= 600` whenever any `.filter()` predicate is active, with explicit empty-window `"Search older trades"` UX when a scanned window has 0 matches.
3. **30-Minute Unified Rollup + Patch-by-ID**: `runIncrementalRollups` runs every 30 minutes (`SHORT_CACHE_REFRESH_MS = 30m` / `40m` TTL for `1h`/`6h`/`12h`/`24h`; `LONG_CACHE_REFRESH_MS = 120m` / `135m` TTL for `7d`/`30d`/`all`; `2h` computed on demand with 5m bars), aggregates capped rollup buckets without triggering raw trade scans, and patches `pythDexSummaryCache` directly via `state.summaryCacheIds` with 0 KB cache re-reads.
4. **Unified `dashboardSummary` Live Delta Overlay (`by_creation_time`)**: `/activity` subscribes to one `dashboardSummary` query that reads `pythDexSummaryCache` once and `loadLiveDeltaTrades` once via `.withIndex("by_creation_time", q => q.gt("_creationTime", watermarkCreationTime))` (eliminating 2m lookback re-reads and catching late reconciliation trades while keeping KPIs, charts, and breakdowns ~1–2s live with 0% double-counting). Standalone `overview` and `breakdown` queries remain available for homepage widgets and CLI checks.
5. **Reconciliation Efficiency**: Runs every **60m** (Tier-1 top 3 pools) / **120m** (Tier-2 pools #4–#30), skips both `pythDexTrades` and `pythSeenNonSwapSigs` in one batched `filterExistingSignatures` call, and only invokes `lookupKnownOwners` when recovered transactions exist (0 owner reads on 0-missed-sig ticks).
6. **Client Visibility Pause**: The React dashboard pauses Convex subscriptions (`"skip"`) when `document.visibilityState === "hidden"`.

---

## 5. Frontend `/activity` Dashboard

- **Header & Navigation**: Cohesive cyan monospace `BETA` pill in [app/activity/page.tsx](file:///Users/scp/Documents/Github/pyth-board/app/activity/page.tsx) and the sidebar ([lib/navigation.ts](file:///Users/scp/Documents/Github/pyth-board/lib/navigation.ts), [components/sidebar.tsx](file:///Users/scp/Documents/Github/pyth-board/components/sidebar.tsx)).
- **Live Market Pulse Strip**: Shows stream state (`Live`/`Paused`/`Degraded`), latest `PYTH DEX` spot price, **`Tracking since`** launch date, active pool count, and relative **`Last trade`** age.
- **KPIs & Sentiment**: 4 directional KPI cards with `$USD` equivalents (`PYTH Bought`, `PYTH Sold`, `Net PYTH Flow`, `Directional USD Volume`) paired with a **Buy vs Sell Pressure** gradient split bar.
- **Section 01 — Flow Chart**: Recharts `ComposedChart` plotting diverging Buy/Sell bars (`PYTH` or `USD` toggle), an optional Arb/Routed bar, a right-axis **Cumulative Net** line, and explicit aligned `0` ticks on both axes.
- **Progressive Timeframe Unlocking**: `1h` and `All` are always visible; `2h`, `6h`, `12h`, `24h`, `7d`, and `30d` unlock automatically once `now - trackingSince` reaches each window duration (defaulting to `All` during the first 24h, then `24h`).
- **Section 02 — Participants & Venues**: Un-truncated Top Net Buyers/Sellers (with USD estimates and repo-verified known wallet tags like `Pythian Council Ops` / `DAO Treasury` from [lib/trading/known-wallets.ts](file:///Users/scp/Documents/Github/pyth-board/lib/trading/known-wallets.ts)), Observed Venues & Routers, and expandable Tracked Pool Inventory.
- **Section 03 — Live Trade Tape**: 3-day rolling raw feed (7-day rolling feed for `$100+` whale filters) with kind pills (`BUY`/`SELL`/`ARB`/`INTERMEDIATE`), **Min Size whale pills** (`All`, `$100+`, `$1K+`, `$10K+`), `$1K+` row highlighting, venue/wallet filters, relative timestamps (UTC hover), and clickable rows opening the Trade Execution Details dialog.

---

## 6. File Map

| Layer | File | Purpose |
|---|---|---|
| Core Trading Lib | `lib/trading/constants.ts`, `types.ts` | `$PYTH` mint, DEX program IDs, `TradeWindow` durations, types |
| Raw Normalization | `lib/trading/raw-normalizer.ts` | Flattens v0 raw webhook/RPC txs + loaded lookup-table addresses |
| Classifier | `lib/trading/classifier.ts` | Balance-delta swap classification, routing attribution, USD valuation |
| Pool & Vault Discovery | `lib/trading/pools.ts`, `rpc.ts`, `helius-webhook.ts` | Multi-source discovery, 7-DEX vault decoder, paced RPC, FNV-1a webhook sync |
| Wallet Labels | `lib/trading/known-wallets.ts` | Maps Pyth Treasury, Council Ops, and tracked entity addresses |
| Convex Backend | `convex/schema.ts`, `convex/crons.ts`, `convex/http.ts` | Tables (`pythWhaleTrades`, `webhookConfigJson`), 6h/30m/60m/daily crons, `/helius/pyth-trades` webhook endpoint |
| Queries & Rollups | `convex/pythTrading.ts`, `convex/pythTradingSync.ts` | `dashboardSummary`/`overview`/`breakdown` live delta overlay, `recentTrades` whale routing, `lookupKnownOwners`, `backfillWhaleTrades`, rollups, pruning, reconciliation |
| Frontend UI | `app/activity/page.tsx`, `components/activity/trading-activity-dashboard.tsx`, `trading-methodology.tsx` | Masthead, Pulse strip, KPIs, `ComposedChart`, rankings, trade tape, methodology |
| Tests | `tests/trading/*.test.ts` | 6 unit/integration test suites (`classifier`, `convex`, `known-wallets`, `pools`, `raw-normalizer`, `rpc`) |

---

## 7. Benchmark & Verification Summary

### Live 3-Way Benchmark (Live Helius Raw Webhook vs Birdeye Terminal vs Direct Helius RPC)
| Metric | Result |
|---|---|
| **Real-Time Webhook Latency (`_creationTime - blockTime`)** | **`1.21s` p50 · `1.78s` p95 · `1.93s` max** (100% sub-2s across 24 live swaps) |
| **Steady-State Webhook Delivery vs Helius RPC** | **`100.0%` (`24/24`)** after Helius's ~45s toggle propagation warmup |
| **RPC-to-Convex Classifier Parity** | **`100.0%` (`29/29`)** identical across all classified fields |
| **Webhook Credit Efficiency** | **`90.0%`** swaps vs `10.0%` MEV no-ops (`16.7%` failed txs filtered free by `txnStatus: "success"`) |
| **Birdeye Terminal Recall (`>=$0.01` trades)** | **`100.0%`** (`23/23` unique txs, `31/31` rows, **`100.0%` side accuracy**) |
| **Birdeye Overall Volume Recall (incl. `<$0.01` probes)** | **`99.98%`** (all missed txs were `<$0.01` DFlow private RFQ / micro-DLMM dust probes totaling `$0.044`) |
| **Accuracy vs Birdeye (`>=$1` trades)** | **`0.0016%`** median PYTH diff · **`0.24%`** median USD diff · **0** price outliers `>5%` |
| **Tracked Pool Coverage** | **22–23 active pools (~99.93% of 24h Solana DEX volume)** |

- **Automated Test Suite**: 56/56 test files, 407/407 tests passing (`npx vitest run`), 0 TypeScript errors (`npx tsc --noEmit`), 0 ESLint errors, Next.js production build green (23/23 routes).

---

## 8. Operations Runbook & Cost Estimates

### Required Convex Environment Variables
| Variable | Purpose |
|---|---|
| `HELIUS_API_KEY` | Helius RPC/Webhook API key (also fallback webhook auth secret) |
| `HELIUS_WEBHOOK_ID` | Target Helius Raw Webhook UUID for the deployment |
| `HELIUS_WEBHOOK_SECRET` | Optional dedicated webhook `Authorization` header secret (recommended in production) |
| `NEXT_PUBLIC_CONVEX_SITE_URL` | Convex HTTP actions origin (`https://<deployment>.convex.site`) used when syncing webhook URL |
| `PYTH_TRADING_SYNC_ENABLED` | Set `"false"` to pause webhook ingest, discovery, reconciliation, rollups, and pruning cleanly (returns `HTTP 200 "Paused"`) |

> **Important (Helius Free Limit):** Helius Free V3 supports **1 active webhook** per key. Always keep the **dev** webhook (`active: false`) and Convex dev (`PYTH_TRADING_SYNC_ENABLED=false`) paused whenever **production** is active.

### Maintenance Commands (Production: `--prod`)
```bash
# Discover pools, decode vaults, refresh webhookConfigJson, and sync Helius webhook target + addresses
npx convex run --prod pythTradingSync:discoverPools '{"force":true}'

# Paginated idempotent backfill of existing >= $100 trades into pythWhaleTrades
npx convex run --prod pythTrading:backfillWhaleTrades '{}'

# Manually trigger incremental trade reconciliation or forced rollup cache rebuild
npx convex run --prod pythTradingSync:syncTrades '{"force":true}'
npx convex run --prod pythTrading:runIncrementalRollups '{"force":true}'

# Inspect current tracker state (trackingSince, latestPriceUsd, pool inventory)
npx convex run --prod pythTrading:status '{}'
```

### Known Boundaries & Monthly Cost Estimates
- **Scope**: Tracks public Solana AMM/CLMM DEX pools only (excludes CEXes and private OTC/RFQ EOA makers). Bots operating via program-owned vaults attribute trades to the vault PDA.
- **Estimated Monthly Spend (Helius Free + Convex Starter in US East)**:
  - **Helius Free**: **\$0/mo** (`~200k–290k / 1,000,000` credits/mo, >3× headroom).
  - **Convex Starter (\$0 base)**: **\$0.00 – \$0.25/mo** under normal volume (`~0.88–0.96 GB/mo` background DB I/O inside the 1 GB free allowance); **~\$0.55 – \$3.00/mo** in a 3× bull month; **~\$3 – \$5/mo realistic ceiling** bounded by Helius Free's 1M credit cap.
