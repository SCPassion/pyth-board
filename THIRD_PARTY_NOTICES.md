# Third-Party Notices

Sightline (`sightline.scptech.xyz`, formerly `pyth.scptech.xyz`) incorporates open-source software, self-hosted fonts, and public data feeds. Most production dependencies are licensed under permissive terms (MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, or 0BSD). The sections below document assets requiring explicit notices, compound/dual licenses, server-only weak-copyleft components, and upstream data attributions.

> Note: This file reflects verified production dependencies (excluding `devDependencies`). It does not grant a license to Sightline's own source code; see the repository maintainer for licensing questions.

---

## 1. Self-Hosted Webfonts (SIL Open Font License 1.1)

Full license texts are stored alongside the font binaries in `app/fonts/`:

- **Archivo** (`app/fonts/archivo-latin-normal.woff2`, v25 variable Latin)
  - Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo)
  - License: SIL Open Font License, Version 1.1 (`app/fonts/ARCHIVO-OFL.txt`)
  - Reserved Font Name: None declared

- **Fraunces** (`app/fonts/fraunces-latin-normal.woff2`, `app/fonts/fraunces-latin-italic.woff2`, variable Latin)
  - Copyright 2018 The Fraunces Project Authors (https://github.com/undercasetype/Fraunces)
  - License: SIL Open Font License, Version 1.1 (`app/fonts/FRAUNCES-OFL.txt`)
  - Reserved Font Name: None declared

- **IBM Plex Mono** (`app/fonts/ibm-plex-mono-latin-{400,500,600}.woff2`, v23 static Latin)
  - Copyright © 2017 IBM Corp.
  - License: SIL Open Font License, Version 1.1 (`app/fonts/IBM-PLEX-MONO-OFL.txt`)
  - Reserved Font Name: **`"Plex"`** (modified versions must not use `"Plex"` in their font name)

---

## 2. Attribution-Required & Notable Production Packages

| Package | License | Scope | Verification / Notes |
|---|---|---|---|
| `caniuse-lite` | `CC-BY-4.0` | Build / Server (transitive via `next`) | Browser compatibility dataset by Fyrd (Alexis Deveria) / Can I Use. Credit provided pursuant to Creative Commons Attribution 4.0 International (`https://github.com/browserslist/caniuse-lite`). |
| `@pythnetwork/staking-sdk` (`0.3.0`) | `Apache-2.0` | Server-only | `license` field omitted in npm/lockfile metadata; verified `Apache-2.0` (`Copyright 2025 Pyth Data Association`) from `node_modules/@pythnetwork/staking-sdk/LICENSE`. |
| `text-encoding-utf-8` (`1.0.2`) | `Unlicense` | Server-only (transitive via `borsh`) | `license` field omitted in npm/lockfile metadata; verified public-domain dedication from `node_modules/text-encoding-utf-8/LICENSE.md`. |
| `@coral-xyz/anchor` (`0.30.1` / `0.29.0`) | `(MIT OR Apache-2.0)` | Server-only (transitive) | Dual-licensed permissive Solana framework dependency. |
| `pako` (`2.1.0`) | `(MIT AND Zlib)` | Transitive | Compression library under combined MIT and Zlib terms. |
| `victory-vendor` (`36.9.2`) | `MIT AND ISC` | Client / Charting (transitive via `recharts`) | Vendored d3 helpers used by Recharts. |
| `eyes` (`0.1.8`) | `MIT` | Transitive | Legacy array `["MIT"]` license metadata. |
| `@vercel/analytics` (`2.0.1`) | `MIT` | Client / Telemetry | Cookieless web analytics SDK by Vercel (`Copyright (c) 2026 Vercel, Inc.`). Verified in `node_modules/@vercel/analytics/package.json` and `LICENSE`. |

> `@vercel/speed-insights` (`1.2.0`, Apache-2.0) was unused and removed from production dependencies.

---

## 3. Weak-Copyleft Server-Only Libraries (Not Client-Bundled)

These libraries are unmodified server-side dependencies executed only in Node.js or Convex runtime environments. Verification against `.next/static` confirmed none of their code is bundled into browser JavaScript.

| Package | License | Copyright / Notes |
|---|---|---|
| `rpc-websockets` (`7.11.0` direct & `9.3.2` nested under `@solana/web3.js`) | `LGPL-3.0-only` | Copyright (c) Elpheria j.d.o.o. Server-side Solana RPC WebSocket transport only. See `https://www.gnu.org/licenses/lgpl-3.0.html`. |
| `sharp` (`0.34.4`) & `@img/sharp-libvips-*` (`1.2.3`, optional platform binaries; `@img/sharp-wasm32` / `win32-*`) | `Apache-2.0` / `LGPL-3.0-or-later` | Transitive Next.js server-side image optimization dependencies (`sharp` itself is Apache-2.0; `libvips` bindings are LGPL-3.0-or-later). |

---

## 4. Upstream Data Providers & Attributions

Sightline consumes public APIs and links to external explorers governed by their own terms:

- **GeckoTerminal** — *Powered by GeckoTerminal* (`https://www.geckoterminal.com/`): Solana `$PYTH` pool discovery and 24h liquidity/volume metrics.
- **CoinGecko** — (`https://www.coingecko.com/`): Browser spot `PYTH/USD` price quote via keyless public API.
- **DexScreener** — (`https://dexscreener.com/`): Cross-source Solana `$PYTH` pool discovery.
- **DeFiLlama** — (`https://defillama.com/`): Current, 24h historical, and chart prices for SOL, PYTH, and tracked EVM native gas tokens (`coins.llama.fi`).
- **Helius** — (`https://www.helius.dev/`): Solana RPC endpoints and raw transaction webhook delivery.
- **Solscan** — (`https://solscan.io/`): Block explorer links and public wallet labels (public attributions do not establish beneficial ownership).
- **Jupiter** — (`https://jup.ag/`): Recurring (DCA) and trigger order readouts.
- **dRPC** — (`https://drpc.org/`): EVM JSON-RPC infrastructure for Pyth Entropy event indexing.
- **Pyth Entropy** — (`https://entropy-explorer.pyth.network/`): On-chain randomness contract events and Entropy Explorer links.
- **Pyth Network** — (`https://pyth.network/`): Hermes price feeds, Pyth Lazer symbol listings, and Governance Forum data.

---

## 5. Trademarks & Third-Party Assets

`PYTH` is a trademark of the Pyth Data Association. Sightline is an independent, unofficial community dashboard created by SCPTech and is not affiliated with, endorsed by, or verified by the Pyth Data Association, Douro Labs, the Pythian Council, or any Pyth Network data publisher.

All third-party token names, symbols, logos, and DEX/protocol/aggregator/network marks displayed in the interface — including `SOL`, `USDC`, `USDT`, `WBTC`, `WETH`, `JUP`, `RAY`, `ORCA`, `BONK`, `WIF`, `HNT`, `JitoSOL`, `mSOL`, `bSOL`, `cbBTC`, `PYUSD`, `USDS`, `USDG`, `USD1`, `C98`, `PUMP`, `ETH`, `APE`, `HYPE`, `MON`, `BERA`, `S`, Orca, Raydium, Meteora, Jupiter, and referenced EVM network/explorer names — are trademarks or assets of their respective owners and are used strictly for identification.
