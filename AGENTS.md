# AGENTS.md — Inferenx

This repository contains **Inferenx**, an open-source pay-per-token AI inference gateway built on **Stellar Soroban** using **Machine Payments Protocol (MPP)** one-way payment channels (`@stellar/mpp/channel`).

Inferenx is built for autonomous AI agents (MCP, CLI, TypeScript SDK, headless scripts) that cannot hold credit cards or KYC'd API accounts: an agent opens one Soroban payment channel (a hard-capped spend boundary), streams 480+ models over zero-gas mid-stream Ed25519 checkpoints (`event: mpp_checkpoint`), pays exact 7-decimal token costs, and retains non-custodial unilateral exit (`close_start()` + `refund()`).

## Live Deployments & Verified Contracts

- **Web App & Playground:** `https://inferenx.incepture.dev`
- **Mainnet Gateway & Hosted MCP:** `https://api.inferenx.incepture.dev` (`POST /mcp`, `GET /llms.txt`, `GET /.well-known/agent.json`)
- **Testnet Gateway & Hosted MCP:** `https://testnet-api.inferenx.incepture.dev` (`POST /mcp`, `GET /llms.txt`, `GET /.well-known/agent.json`)
- **Stellar Mainnet Factory:** `CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO`
- **Stellar Testnet Factory:** `CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN`
- **Channel WASM Hash:** `3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62`
- **Stellar Mainnet AgentWalletFactory (v2):** `CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D`
- **Stellar Testnet AgentWalletFactory (v2):** `CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L`
- **AgentWallet (v2) WASM Hash:** `0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8`
- **Supported Mainnet SEP-41 Assets:** `USDC` (`CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`), `PYUSD` (`CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2`), `USDT0` (`CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF`), `EURC` (`CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV`)
- **Supported Testnet Assets:** `NATIVE` XLM (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`), `USDC` (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), `EURC` (`CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ`)

## Monorepo Structure

- `packages/shared` — 7-decimal `BigInt` SEP-41 pricing math, multi-stablecoin asset registry, Zod schemas, Ed25519 receipt signing & verification.
- `packages/gateway` — Hono OpenAI-compatible inference gateway (`/v1/chat/completions`, Mode A mid-stream `mpp_checkpoint` SSE metering, atomic budget reservation, `/v1/channels/*`, `/v1/rpc` restricted fallback proxy, `/mcp` Streamable HTTP MCP server, `/llms.txt`, `/.well-known/agent.json`, dispute/threshold sweeper, Redis & memory stores).
- `packages/sdk-client` — TypeScript client SDK for Soroban channel open/top-up/dispute, auto-trustline `changeTrust` detection, automatic public-to-gateway RPC fallback, and Mode A streaming checkpoint signing.
- `packages/mcp-server` — Stdio + Streamable HTTP MCP server exposing 6 pay-per-token tools (`inferenx_list_models`, `inferenx_open_channel`, `inferenx_chat`, `inferenx_channel_status`, `inferenx_settle_channel`, `inferenx_close_channel`).
- `packages/cli` — CLI (`open`, `chat`, `topup`, `status`, `settle`, `close`, `dispute`, `models`, `assets`) with local session persistence.
- `packages/web` — React + Vite + Tailwind v4 web app (Landing, Docs, Overview, Playground, Models, Channels with browser-native unilateral dispute exit, Settings, Stellar Wallets Kit + 1-click Testnet ephemeral session).
- `contracts/scripts` — Reproducible build and deployment scripts for `stellar-experimental/one-way-channel` (`build-wasm.sh`, `deploy-factory.sh`).
- `scripts/live-e2e.ts` — Full on-chain Testnet & Mainnet end-to-end verification script (`open` → Mode A stream + receipt verification → `status` → `settle` → `close`).

## Toolchain & Verification Commands

- **Node.js:** `>= 22` (`pnpm` `10.x`)
- **Stellar CLI (contract builds/deployments only):** `30.0.1`
- **Soroban Rust SDK (contract builds only):** `30.0.0`

```bash
# 1. Install, typecheck, build, and run the full unit & integration test suite
pnpm install
pnpm typecheck
pnpm test
pnpm build

# 2. Run the live on-chain Testnet E2E (auto-funds via Friendbot)
pnpm run e2e:live

# 3. Run the live on-chain Mainnet E2E (requires FUNDER_SECRET funded with XLM + USDC/PYUSD/USDT0/EURC)
FUNDER_SECRET=S... pnpm run e2e:live -- --mainnet --asset USDC --deposit 0.50
```

## UI Invariants

- **Audit Report Precedence Rule:** If any uploaded audit report (UI, UX, security, or code review) conflicts with an explicit user instruction or invariant listed below (e.g., Inter-only typography, max 10 rows per table via `Pagination`, filled `rounded-full` buttons without outlines, Expo monochrome palette, or per-wallet dashboard isolation), skip the conflicting recommendation. Ask the user whenever unsure.
- **Per-Wallet Dashboard Isolation Invariant:** Every `/app` dashboard view (`OverviewPage`, `ChannelsPage`, etc.) MUST scope channels, KPIs, and transaction tables strictly to the connected wallet (`?from=<G...>`) or attached channel (`?channelId=<C...>`). Never display global gateway activity or another address's CLI runs inside a user's dashboard.
- **Table Pagination & Active Circle Invariant:** Every data `<table>` across `packages/web` MUST paginate with a maximum of **10 rows per page** using `Pagination.tsx`, and the active page highlight circle MUST remain solid white (`bg-white` with dark text).
- **Models Search & Sidebar Chrome Invariant:** Keep the suggestive `LiquidGlassSearch` modal bar on `ModelsPage`, and do not place status dots inside the `Mainnet` / `Testnet` tabs or the `Connect Wallet` chip.
- **Inter-Only Typography Invariant:** The entire web UI strictly uses Inter (`Inter Variable`, `Inter`, sans-serif) with `tabular-nums` for numeric alignment. Never load or switch to monospace fonts.
- **Decimal Cap Invariant:** All displayed currency, asset, and percentage figures are capped at 2 decimal places (`0.00%`, `$0.00`, `<$0.01`, `1.00 XLM`).

## Safety & Experimental Disclosure

- Stellar's `one-way-channel` Soroban contract (`stellar-experimental/one-way-channel`) is **experimental and unaudited**.
- Never commit `.env` files, OpenRouter API keys, paid RPC keys, or Stellar secret keys (`S...`).
- Mainnet channel deposits are capped by the gateway (`MAX_CHANNEL_DEPOSIT_UNITS`) for user safety; funders always retain unilateral `close_start()` + `refund()` exit protection.
