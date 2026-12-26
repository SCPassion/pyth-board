# Sightline

**Sightline by SCPTech** (`https://sightline.scptech.xyz`, formerly **Pyth Board** / `pyth.scptech.xyz`) is an independent, read-only community analytics dashboard for Pyth Network (`$PYTH`) governance staking, DAO reserves, protocol revenue, network growth, live Solana DEX trading activity, and multi-chain EVM Pyth Entropy usage. It is a personal, unofficial project and is not affiliated with or endorsed by the Pyth Data Association, Douro Labs, the Pythian Council, or Pyth Network data publishers. Figures can be incomplete, delayed, or incorrect and are not financial advice. Verify important information with official sources.

Current app version: **0.8.1**.

## Site pages

| Route | What it shows |
| --- | --- |
| `/` | Protocol Overview (price feeds, on-chain buybacks, protocol revenue, Solana DEX trading activity, and a compact 24h Pyth Entropy card), market metrics, and governance staking portfolio for tracked wallets. |
| `/wallets` | Per-wallet governance stake, active balances, warmup, cooldown, and staking accounts. Wallets are saved in the browser. |
| `/reserve` | DAO Treasury and Pythian Council Ops balances, tracked asset valuations, PYTH swaps, buyback metrics, and reserve history. |
| `/revenue` | Douro Labs reports from the Pyth forum: DAO distributions, revenue trends, product breakdowns, and a report archive. |
| `/growth` | Daily price-feed counts by status; native PYTH holder counts and top-100 balance changes; governance staker counts, top stakes, and unstaking cooldowns. |
| `/activity` | Live Solana DEX trading activity for `$PYTH` across tracked Orca, Raydium, and Meteora pools, with buy/sell flows, whale filters, top net traders, venues, and execution details. |
| `/entropy` | **Beta** — Multi-chain EVM tracker for Pyth Entropy randomness requests, fulfillment rates, callback gas efficiency, DAO/provider fee splits, unwithdrawn accrued fees, and top consumer dApps. |
| `/about` | Project disclosures, data limitations, third-party links, and voluntary community support. |
| `/terms` | Terms of use, API disclaimers, and liability notices (linked from footer and `/about`). |
| `/privacy` | Privacy policy covering `localStorage`, Convex, Vercel Web Analytics, and external links (linked from footer and `/about`). |
| `/licenses` | Third-party software, SIL OFL 1.1 font credits, CC-BY-4.0 notices, and trademark disclaimers (linked from footer and `/about`). |

The desktop header also shows the network-wide governance stake independently of tracked wallets, plus SOL and PYTH prices and 24-hour changes. The layout supports mobile screens, and the site includes a web manifest and install prompt.

### Growth tracking

The **price-feed counts** job runs daily at **04:15 UTC**. It reads the same public JSON counters used by [Pyth Explore](https://app.pyth.com/explore/all), from `https://app.pyth.com/api/price-feeds/facets`, without an API key. One snapshot per UTC date records Stable, Coming soon, and Inactive; total listed is their sum, including announced and inactive feeds. Growth has independent status toggles and 30-day, 90-day, one-year, and all-history views. The dashboard charts total listed feeds. This tracks catalogue counts, not prices or individual feed transitions.

All three counters must be present, unique, non-negative safe integers, and have a positive combined total. Additional statuses with positive counts are rejected until their treatment is defined. Failed fetches retry after 5 minutes and then 30 minutes without storing partial data or zero placeholders. The first successful snapshot for a date is retained; subsequent runs skip that date. History starts with the first successful collection, missed days remain gaps, and stale counts are labelled. The website endpoint may change independently of this app.

After pushing the backend to a development deployment, initialize today's snapshot with `npx convex run pythPriceFeedCollection:collect '{}'`. The daily cron handles subsequent collections. Collection and storage are internal functions; only latest-count and paginated-history queries are public.

The **native PYTH holders** job runs daily at **03:00 UTC**. It groups positive native PYTH token-account balances by Solana owner, records the total holder count and top 100 owners in the same collection, and retains 35 calendar days of top-100 snapshots. The leaderboard shows the top 10, 50, or 100, with balance and rank changes against snapshots from 1, 7, or 30 calendar days earlier. These are daily comparisons, not rolling 24-hour measurements. An address absent from an earlier top 100 has an unknown earlier balance and is shown as new to the list; no previous balance is inferred.

The holder view includes sourced entity labels and an optional **Exclude pooled custody** filter for labeled exchange, broker, custodian, and staking-custody wallets. Filtering applies within the recorded top 100; it does not fetch replacement owners below that rank. Labels are public explorer attributions, not proof of beneficial ownership. The bars show retained, added, or removed PYTH when comparison history exists. Staked PYTH is not attributed back to the original staking wallet in this leaderboard.

The **governance stakers** job runs daily at **15:00 UTC**. It shows the top 10 voting-eligible governance stakes and the top 10 amounts in pending or active unstaking cooldown, grouped by owner. Expanding an unstaking row shows when its cooldown starts and when the PYTH becomes available to withdraw. Pending cooldown can still carry voting power, so an owner may appear in both lists. Oracle Integrity Staking and fully unlocked positions are outside these rankings.

### Trading Activity

Trading Activity monitors live Solana DEX swaps for **`$PYTH`** (`HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3`) through a **Helius Raw Webhook** (`POST /helius/pyth-trades`, `txnStatus: "success"`) watching active pool `$PYTH` vaults, paired with a balance-delta classifier (`lib/trading/classifier.ts`) that classifies `BUY`, `SELL`, `ARB`, and `INTERMEDIATE` executions directly from pre/post balance changes without brittle per-router instruction decoders.

- **Automatic pool & vault discovery**: Runs every 6 hours (`discover pyth dex pools`), querying GeckoTerminal and DexScreener for up to the top 30 active pools across **Orca Whirlpool**, **Raydium CLMM / CPMM / AMM V4**, and **Meteora DLMM / Dynamic Vaults / DAMM v2**, resolving `$PYTH` vaults in a single batched `getMultipleAccounts` RPC call, syncing Helius webhook addresses only when changed, and running hourly/2-hour reconciliation as a safety net.
- **Live dashboard & metrics (~1–2s)**: A unified cache + live delta overlay (`dashboardSummary`) keeps the Live Market Pulse Strip (`PYTH DEX` price, `Tracking since`, active pool count, `Last trade`), KPIs, Buy vs Sell pressure, diverging flow chart (`PYTH`/`USD` toggle + Cumulative Net), top net traders (with repo-verified entity tags), and venue/router breakdowns up to date as swaps land, with progressive timeframe unlocking (`1h`, `2h`, `6h`, `12h`, `24h`, `7d`, `30d`, `All`).
- **Permanent aggregates & rolling trade tape**: Hourly and daily rollup buckets are retained **permanently** from `trackingSince` so `7d`, `30d`, and `All` volumes, charts, venues, and top traders accumulate indefinitely. Individual swap scrollback retains **7 days** for `$100+` whale trades (`pythWhaleTrades`) and **3 days** for the full raw trade tape (`pythDexTrades`).

See [docs/pyth-trading-activity.md](docs/pyth-trading-activity.md) for the complete architecture, database/RPC cost optimizations, benchmark notes, and operations runbook.

### Pyth Entropy (Beta)

`/entropy` tracks on-chain **Pyth Entropy** usage across **10 active EVM mainnets** (`ApeChain`, `Arbitrum One`, `Base`, `Berachain`, `HyperEVM`, `Ink`, `Monad`, `Optimism`, `Soneium`, and `Sonic`). It reads events via keyed **dRPC** (`DRPC_API_KEY`) with **adaptive chunk sizing and cramped-chunk public-RPC failover** (when a primary endpoint throttles `eth_getLogs` down to `minChunkSize` during large backlogs, it probes wider-chunk public RPCs and safely reverts to dRPC if a fallback errors or times out), reconciles exact DAO/provider fees from on-chain state, deduplicates dual V1+V2 event emissions, and uses **Lean Mode** retention (`3-day` recent request tape, `35-day` consumer daily buckets, `90-day` hourly rollups, and permanent daily/monthly rollups).

Lifetime **All-time (tracked chains)** totals and share bars sit above the `24h` / `7d` / `30d` / `All` window controls so cumulative counts are never mixed with windowed fee/request KPIs. These totals reflect currently tracked chains only (preserving paused or deprecated tracked chains while excluding retired or untracked deployments). A compact 24h **Pyth Entropy** overview card also appears in Protocol Overview on `/`.

All three Entropy background crons (`syncEntropyChains` every 30 min, `pruneEntropyData` daily at **05:30 UTC**, and `checkEntropyChainRegistry` daily at **06:00 UTC**) are gated by `PYTH_ENTROPY_SYNC_ENABLED=true` in Convex environment variables.

#### Update cadence (batched, not real-time)

Unlike `/activity` (webhook-driven for near-real-time swaps), `/entropy` uses scheduled batched polling to keep dRPC and Convex usage minimal.

- **Chain polling tiers** (`syncEntropyChains` runs every 30 minutes and polls each chain when due):
  - **Tier 1 (~30 min)**: ApeChain, Base, HyperEVM, Ink, Monad
  - **Tier 2 (~60 min)**: Arbitrum One, Berachain, Soneium, Sonic
  - **Tier 3 (~120 min)**: Optimism
- **Summary cache refresh windows**:
  - **`24h`**: refreshes on every 30-minute tick that observes new activity (top consumers refresh roughly every **2 hours**, or alongside `7d`/`30d` rebuilds).
  - **`7d`**: refreshes every **~6 hours**.
  - **`30d` & `All`**: refresh every **~23 hours**.
- **Fee & contract config**: updates automatically on fee-change events (`PythFeeSet`, `ProviderFeeUpdated`, `ProviderDefaultGasLimitUpdated`), reconciles exact accrued fees on active ticks, and refreshes at least every **24 hours** on quiet chains (idle provider checks every **6 hours**).

#### Adding or managing supported Entropy chains

**1. Automatic discovery (daily at 06:00 UTC)**

`checkEntropyChainRegistry` (`convex/pythEntropyPrune.ts`) checks Pyth's upstream `EvmEntropyContracts.json` and `EvmChains.json` using `ETag` (`304 Not Modified`):
- **New mainnets** are added automatically with `status: "discovered"` and `active: false` (testnets and ignored chain IDs are skipped) so they never spend RPC quota until you opt in.
- **New V3 proxy contracts** on an already-tracked chain are appended automatically to `contractAddresses[]` and tracked alongside existing proxies with isolated deduplication keys.
- **Deprecated chains** (with no active replacement entry) are paused automatically (`active: false`, `status: "deprecated_upstream"`) while preserving historical metrics.

**2. Add or activate a chain live (no code deploy needed)**

Run `pythEntropyAdmin:upsertChain` with the chain's RPC, explorer, and native-token price-feed metadata (required fields match `convex/pythEntropyAdmin.ts`):

```bash
npx convex run --prod pythEntropyAdmin:upsertChain '{
  "chainId": 8333,
  "slug": "b3",
  "name": "B3 Mainnet",
  "tier": 3,
  "active": true,
  "contractAddresses": ["0x..."],
  "drpcSlug": "b3",
  "publicRpcUrls": ["https://mainnet-rpc.b3.fun"],
  "explorerBaseUrl": "https://explorer.b3.fun",
  "entropyExplorerChainName": "b3",
  "nativeSymbol": "ETH",
  "hermesPriceId": "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
  "llamaCoinId": "coingecko:ethereum"
}'
```

Optional fields include `nativeDecimals` (default `18`), `defaultProvider`, `finalityLagBlocks`, `defaultChunkSize`, `minChunkSize`, `maxChunksPerTick`, and `revealDelayBlocks`. Tier controls polling cadence (`1` = ~30m, `2` = ~60m, `3` = ~120m).

New chains anchor from the current live `safeHead` with **no historical backfill**. It will start tracking on the next cron tick, or trigger it immediately:

```bash
npx convex run --prod pythEntropySync:syncEntropyChains '{"force": true}'
```

**3. Add a chain permanently to defaults (code & benchmark parity)**

To bake a chain into default seeds and the live CLI benchmark:
1. Add the config entry to `DEFAULT_ENTROPY_CHAINS` in `lib/entropy/chains.ts` (use checksummed contract addresses and verify the `drpcSlug` and `publicRpcUrls`).
2. Mirror the entry in `CHAINS` in `scripts/benchmark-entropy.mjs` (parity is enforced automatically by `tests/entropy-benchmark.test.ts`).
3. Optionally add a color/initials entry in `components/entropy/chain-badge.tsx`.
4. Update the default-chain count assertions in `tests/entropy-codec.test.ts` and `tests/entropy-sync.test.ts`.
5. Run `npm test && npm run benchmark:entropy`, deploy Convex, and run `npx convex run --prod pythEntropyAdmin:seedDefaultChains '{}'`.

**4. Pause, remove, or ignore a chain**

```bash
# Pause tracking while keeping historical stats
npx convex run --prod pythEntropyAdmin:setChainActive '{"chainId": 8333, "active": false}'

# Remove a chain and purge all stored Entropy rows for it
npx convex run --prod pythEntropyAdmin:removeChain '{"chainId": 8333, "purgeData": true}'
```

To prevent auto-discovery and the benchmark parity check from flagging an intentionally excluded chain (currently Etherlink `42793`, Kaia `8217`, and Abstract `2741`), add its numeric chain ID to `IGNORED_UPSTREAM_CHAIN_IDS` in both `convex/pythEntropyPrune.ts` and `scripts/benchmark-entropy.mjs`.

## Data sources

- Governance positions come from the Pyth staking SDK and Solana RPC through server actions. Wallet totals include active, warming up, and pending or active unstaking positions across all owned accounts; OIS and fully unlocked positions are excluded. Legacy saved wallets retain their names and addresses, but cached OIS balances are discarded before refreshing governance data. Tracked wallet addresses are stored in browser `localStorage`; the site does not request wallet signing or store private keys.
- Reserve balances, Jupiter DCA vaults, and swaps come from tracked Solana accounts. Convex jobs maintain reserve holdings and hourly buyback snapshots.
- Revenue reports come from the Pyth forum and are synced to Convex.
- Growth uses scheduled holder, governance staker, and price-feed collections. Trading Activity ingests live Solana DEX swaps via **Helius** Raw Webhooks into Convex, backed by pool discovery via **GeckoTerminal** and **DexScreener**, incremental rollups, and reconciliation.
- Pyth Entropy reads EVM contract events and on-chain fee state via **dRPC** and public EVM RPC fallbacks, discovers deployments from Pyth's upstream contract and chain registries, and links to **Pyth Entropy Explorer** and per-chain block explorers.
- Spot pricing uses **DeFiLlama** (header ticker, server-side trading snapshots, and tracked EVM native gas tokens with Pyth Hermes fallback) and **CoinGecko** (browser live PYTH quote on `/`). Public wallet attribution labels link to **Solscan** and do not establish beneficial ownership.

Third-party APIs, RPC availability, collection schedules, and supported asset lists can affect freshness and coverage. Reserve valuation focuses on tracked assets such as SOL, PYTH, USDC, and USDT. Wallet onboarding requires both a Solana wallet address and a staking account address.

## Convex integration

Native holder, governance staker, price-feed, reserve holding, and Douro report jobs run daily, and buyback metrics run hourly. The native-holder collector retries transient Solana RPC failures on the same page and writes no partial snapshot when a scan fails. Its top-100 ranking is stored with the daily holder count; separate indexed snapshot and latest-leaderboard tables serve comparisons without scanning the full holder population on every page load.

Selecting a holder bubble shows that wallet’s daily PYTH balance history for the selected comparison period. The history query reads at most 31 retained daily ranking snapshots and runs only while a wallet is selected. It adds no collection jobs or RPC requests. History ends at the latest successful collection even if collection is paused or overdue; missing dates, owners outside the daily top 100, and incompatible collection baselines remain gaps. Tooltips and the expandable balance table preserve exact token amounts. Tests use `convex-test` locally and do not require resuming a paused development deployment. Deploy the new `pythHolderRankings:history` query with the frontend when the cloud is ready.

The hourly buyback job fetches parsed transactions in paced batches of five and retries rate-limited batches. After an interruption, it scans back to its saved signature cursor and processes up to 300 of the **oldest unprocessed signatures** per run, continuing on later hourly runs without skipping the remainder. This limit counts all transactions on the tracked account, not only buybacks. If more than 10,000 unprocessed signatures cannot be scanned safely, the job fails without advancing the cursor. The RPC fallback list no longer includes the unavailable Project Serum or unauthenticated Ankr endpoints.

Trading Activity uses the HTTP webhook endpoint (`POST /helius/pyth-trades`) alongside four scheduled jobs in `convex/crons.ts`: 6-hour pool & vault discovery, 30-minute incremental rollups & summary cache refresh, 60-minute reconciliation, and daily retention pruning (3-day raw trades, 7-day `$100+` whale trades, 14-day `pythKnownOwners` TTL, and 48-hour non-swap signatures; rollup buckets are retained permanently). Collection can be paused per deployment via `PYTH_TRADING_SYNC_ENABLED=false`. See [docs/pyth-trading-activity.md](docs/pyth-trading-activity.md) for the full architecture and operations runbook.

Pyth Entropy runs three scheduled jobs in `convex/crons.ts`: 30-minute tiered sync with continuation catch-up (`syncEntropyChains`), daily **05:30 UTC** lean-mode retention pruning (`pruneEntropyData`), and daily **06:00 UTC** `ETag`-cached upstream registry discovery (`checkEntropyChainRegistry`). All three jobs are gated per deployment by `PYTH_ENTROPY_SYNC_ENABLED=true`.

## Search visibility

The canonical production site is `https://sightline.scptech.xyz`. A permanent (`308`) host redirect in `next.config.ts` forwards all legacy `pyth.scptech.xyz/:path*` traffic (preserving path and query string) to `https://sightline.scptech.xyz/:path*`. Page titles,
descriptions, keywords, canonical URLs, OpenGraph/X `1200×630` preview cards (`/og/[slug]`), JSON-LD structured data (`WebSite`,
`Organization`, `WebPage`, `Dataset` for `/entropy`, and `BreadcrumbList`), and social
metadata are defined in `lib/seo.ts`. Public routes—including `/revenue`,
`/entropy`, `/about`, `/terms`, `/privacy`, and `/licenses`—are server-rendered so search crawlers receive full HTML on first load. `/sitemap.xml`
lists all public pages with
`changeFrequency` and `priority`, while `/robots.txt` allows crawling (excluding
`/api/`) and points to the sitemap. Growth's `?preview=sample` view and Vercel
preview deployments use `noindex` (with preview deployments also disallowed in
`/robots.txt`). These metadata settings do not change wallet storage, data
fetching, calculations, charts, or page interactions.

After deployment, keep `pyth.scptech.xyz` attached in Vercel Domains so the redirect fires, verify `sightline.scptech.xyz` in Google Search Console, submit
`https://sightline.scptech.xyz/sitemap.xml`, and inspect the home, reserve, revenue,
growth, activity, and entropy URLs to request indexing. Search Console verification
requires the site owner's account and either the requested DNS record or
verification tag. Submission does not guarantee indexing or rankings.

## Run locally

Use a Node.js version compatible with Next.js 16 and npm. Install dependencies, then copy `.env.local.example` to `.env.local` and fill in the values needed for your development deployment. Set Convex environment variables in Convex rather than exposing provider keys as `NEXT_PUBLIC_*` values. In particular, keep `HELIUS_API_KEY`, `HELIUS_WEBHOOK_SECRET`, and `DRPC_API_KEY` private; the webhook endpoint checks `HELIUS_WEBHOOK_SECRET` (falling back to `HELIUS_API_KEY`). Leave `PYTH_ENTROPY_SYNC_ENABLED` unset on development deployments when not actively testing Entropy sync.

```bash
npm install
cp .env.local.example .env.local
npm run dev:all
```

`dev:all` starts Next.js and Convex development together. Open [http://localhost:3000](http://localhost:3000). If Convex is already running, use `npm run dev` for the site alone. Local development does not require enabling the Trading Activity webhook collector.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server. |
| `npm run dev:convex` | Start Convex development. |
| `npm run dev:all` | Start Next.js and Convex development together. |
| `npm run dev:webpack` | Start Next.js development without the explicit Turbopack flag. |
| `npm run build` | Create a production build. |
| `npm run start` | Serve the production build. |
| `npm test` | Run the Vitest suite once. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run benchmark:entropy` | Run the live Pyth Entropy RPC, codec, price, and registry parity benchmark. |
| `npm run lint` | Run the repository's lint script. |
| `npm run rebuild` | Rebuild installed npm packages. |

## Stack

Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Radix UI primitives, Zustand, Convex, Solana Web3.js, the Pyth staking SDK, Recharts, and Vitest.

## License

This project is licensed under the [MIT License](LICENSE). Third-party software, SIL Open Font License 1.1 self-hosted font notices (`app/fonts/*-OFL.txt`, including the IBM Plex Reserved Font Name `"Plex"`), CC-BY-4.0 attribution, and upstream data-provider acknowledgements are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and on `/licenses`.
