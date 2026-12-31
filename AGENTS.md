# AGENTS.md — Inferenx

This repository contains **Inferenx**, an open-source pay-per-token AI inference gateway built on **Stellar Soroban** using **Machine Payments Protocol (MPP)** one-way payment channels (`@stellar/mpp/channel`).

Inferenx is built for autonomous AI agents (MCP, A2A, CLI, TypeScript SDK, headless scripts) that cannot hold credit cards or KYC'd API accounts: an agent opens one Soroban payment channel (optionally gasless via native Stellar Fee-Bumped `Factory::open`), streams 340+ text, vision, audio, video, and image models over zero-gas mid-stream Ed25519 checkpoints (`event: mpp_checkpoint`), pays exact 7-decimal token/image costs, and retains non-custodial unilateral exit (`close_start()` + `refund()`).

## Live Deployments & Verified Contracts

- **Web App, Playground & Public Explorer:** `https://inferenx.incepture.dev` (`/explorer` public telemetry feed; mirror: `https://tryinferenx.vercel.app`)
- **Mainnet Gateway, Hosted MCP & A2A:** `https://api.inferenx.incepture.dev` (`POST /mcp`, `POST /a2a`, `GET /llms.txt`, `GET /.well-known/agent.json`, `GET /.well-known/mpp.json`)
- **Testnet Gateway, Hosted MCP & A2A:** `https://testnet-api.inferenx.incepture.dev` (`POST /mcp`, `POST /a2a`, `GET /llms.txt`, `GET /.well-known/agent.json`, `GET /.well-known/mpp.json`)
- **Stellar Mainnet Factory:** `CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO`
- **Stellar Testnet Factory:** `CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN`
- **Channel WASM Hash:** `3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62`
- **Stellar Mainnet AgentWalletFactory (v2):** `CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D`
- **Stellar Testnet AgentWalletFactory (v2):** `CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L`
- **AgentWallet (v2) WASM Hash:** `0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8`
- **Supported Mainnet SEP-41 Assets (5 stablecoins + native XLM, all enabled):**
  - `USDC` (`CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`)
  - `PYUSD` (`CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2`)
  - `USDT0` (`CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF`)
  - `USDe` (`CCNOV6XVI2O5BSTA3232GIRUQULDEBV7IWGKM6QKI6II5OIIQTU24JJN`)
  - `EURC` (`CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV` — keyless Stellar Mainnet `EURC/USDC` DEX/AMM FX oracle, 1m TTL + 15m fail-closed staleness guard)
  - `XLM` (`CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA` — keyless Stellar Mainnet `XLM/USDC` DEX/AMM FX oracle, 1m TTL + 15m fail-closed staleness guard)
- **Supported Testnet Assets:** `XLM` (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`), `USDC` (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`)

## Monorepo Structure

- `packages/shared` — 7-decimal `BigInt` SEP-41 pricing math, 5-stablecoin Mainnet + Testnet asset registry, Zod schemas (including multimodal & image validation), Ed25519 receipt signing & verification.
- `packages/gateway` — Hono OpenAI-compatible inference gateway (`/v1/chat/completions` with multimodal `image_url`/`input_audio`/`video_url`, `/v1/images/models`, `/v1/images/generations`, Mode A mid-stream `mpp_checkpoint` SSE metering, atomic budget reservation, `/v1/channels/*` including native Fee-Bumped `POST /v1/channels/sponsor-open`, Stellar Mainnet `EURC/USDC` DEX FX oracle, scoped `/v1/rpc` fallback proxy, `/mcp` Streamable HTTP MCP server, `/a2a` JSON-RPC discovery, `/llms.txt`, `/.well-known/agent.json`, `/.well-known/mpp.json`, dispute/threshold sweeper, Redis & memory stores).
- `packages/sdk-client` — TypeScript client SDK for Soroban channel open (standard + gasless `sponsored: true` fee-bump), top-up, dispute, image generation (`generateImage()`), auto-trustline `changeTrust` detection, automatic public-to-gateway RPC fallback, and Mode A streaming checkpoint signing.
- `packages/mcp-server` — Stdio + Streamable HTTP MCP server exposing pay-per-token tools (`inferenx_list_models`, `inferenx_open_channel`, `inferenx_chat`, `inferenx_channel_status`, `inferenx_settle_channel`, `inferenx_close_channel`, plus Testnet faucet tool).
- `packages/cli` — CLI (`open [--sponsored]`, `chat [--image-url]`, `image`, `image-models`, `proxy [--port 4020]` local OpenAI-compatible shim for Cline/Aider/OpenCode/n8n, `topup`, `status`, `settle`, `close`, `dispute`, `models`) with cross-platform OS-native session persistence (`INFERENX_SESSION_FILE`, `INFERENX_CONFIG_DIR`, Windows `%APPDATA%`, macOS `Application Support`, Linux XDG).
- `packages/web` — React + Vite + Tailwind v4 web app (Landing, Docs, Public `/explorer`, Overview, Playground, Models, Channels with browser-native unilateral dispute exit, Settings, Stellar Wallets Kit + 1-click Testnet ephemeral session).
- `contracts/scripts` — Reproducible build and deployment scripts for `stellar-experimental/one-way-channel` (`build-wasm.sh`, `deploy-factory.sh`).
- `scripts/agents/` — Two agents that do real work and pay for it (`pnpm run agents [--mainnet]`). The quickest way to see the product work.
- `scripts/gateway/` — A gateway of your own in one command (`pnpm run gateway`), without an API key. `pnpm run verify --testnet --local-gateway` tests it.
- `providers.example.json` — Models from other providers for a gateway of your own (`PROVIDERS_FILE`), beside OpenRouter or without it.
- `scripts/contracts/` — `pnpm run contracts:renew [--check]`. Stellar archives contracts whose storage is not paid for. Testnet pays for 7 days on deployment, Mainnet for 120.
- `scripts/reproduce/` — `pnpm run reproduce [--deploy-contracts]`: everything on Testnet with a new gateway key, the caller's OpenRouter key and, if asked, freshly deployed contracts.
- `scripts/live-e2e.ts` — One small agent in under a minute (`pnpm run e2e:live --testnet|--mainnet [--sponsored]`): `open` → tool calls with streamed, paid answers → `status` → `settle` → `close`.
- `scripts/verify/` — Every test behind one command (`pnpm run verify [--testnet|--mainnet] [--only <ids>] [--report]`). New suites are one entry in `index.ts`. When you fix a bug, add a check in `scripts/verify/adversarial/` and confirm it with `pnpm adversarial --before`. When you find an attack, add it to `threats.ts`.

- `MAINNET_PROOFS.md` — Real payments on Mainnet, each with its transaction and time.

## Toolchain & Verification Commands

- **Node.js:** `>= 22` (`pnpm` `10.x`)
- **Stellar CLI (contract builds/deployments only):** `30.0.1`
- **Soroban Rust SDK (contract builds only):** `30.0.0`

```bash
# 1. Install, build, typecheck, and run the full unit & integration test suite
pnpm install
pnpm build
pnpm typecheck
pnpm test

# 2. Run every test suite (add --testnet for the live ones; they fund themselves)
pnpm run verify

# 3. Watch two agents do real work on Testnet
pnpm run agents
```

## External Integrations & Registry Manifests

- **Local OpenAI Proxy (`@inferenx/cli`)**: `inferenx proxy --port 4020` binds `127.0.0.1` by default, auto-signs Ed25519 PoP + HTTP 402 + mid-stream `mpp_checkpoint`, and strips `mpp_*` SSE frames for Cline, Aider, OpenCode, n8n, Open WebUI and CrewAI. Cursor needs a public HTTPS address, not `localhost`.
- **MCP & Gemini CLI Manifests**: Root `server.json` (`io.github.deyoungjohn/inferenx` for Official MCP Registry via `mcp-publisher`) and `gemini-extension.json` (Gemini CLI, running the local `npx -y @inferenx/mcp-server` so that payments can be signed). `@inferenx/mcp-server` declares `mcpName: "io.github.deyoungjohn/inferenx"` and `publishConfig.access = "public"`.
- **Vercel AI SDK & OpenAI TS Adapter**: `@inferenx/sdk-client/ai-sdk` (`createInferenxOpenAICompatibleOptions`, `createInferenxProvider`) wraps `createMeteredFetch` for `@ai-sdk/openai-compatible` and `openai` JS/TS SDKs.
- **Web3 Agent Framework Plugin**: `@inferenx/sdk-client/agent-plugin` (`createInferenxAgentPlugin`) exports ElizaOS-compatible `actions` (`INFERENX_OPEN_CHANNEL`, `INFERENX_CHAT`, `INFERENX_GENERATE_IMAGE`, `INFERENX_CHANNEL_STATUS`, `INFERENX_CLOSE_CHANNEL`) and framework-agnostic `tools` for Stellar Agent Kit, Mastra and LangChain JS. Daydreams uses the AI SDK provider, and Rig the local proxy.
- **Python `httpx` Transport (`python/`)**: Standalone PyPI package (`inferenx`) providing `InferenxTransport` and `AsyncInferenxTransport` with Stellar StrKey Ed25519 `inferenx:auth:v2` PoP signing, 402 auto-commit, mid-stream `mpp_checkpoint` handling, spend caps, and `mpp_*` SSE stripping for `openai.OpenAI` / `AsyncOpenAI`, LangGraph, and CrewAI (`PYTHONPATH=python python3 -m unittest discover -s python/tests`).

- **Scoped Spend-Capped Agent Token & GitHub Action**: Portable `ifx_tok_v1.<base64url>` (`encodeAgentToken`/`decodeAgentToken` in `@inferenx/shared`, zero funder secret) supported by Web UI (`Copy Agent Token` & `Copy proxy command` on `ChannelsPage`), CLI (`inferenx import-token`, `inferenx export-token`, `INFERENX_AGENT_TOKEN` env var), Python (`InferenxTransport.from_agent_token`), and reusable composite GitHub Action `.github/actions/inferenx-run/action.yml` (+ `.github/examples/inferenx-pr-review.yml`).

## UI Invariants

- **Per-Wallet Dashboard Isolation Invariant:** Every `/app` dashboard view (`OverviewPage`, `ChannelsPage`, etc.) MUST scope channels, KPIs, and transaction tables strictly to the connected wallet (`?from=<G...>`) or attached channel (`?channelId=<C...>`). Never display global gateway activity or another address's CLI runs inside a user's dashboard.
- **Table Pagination & Active Circle Invariant:** Every data `<table>` across `packages/web` MUST paginate with a maximum of **10 rows per page** using `Pagination.tsx`, and the active page highlight circle MUST remain solid white (`bg-white` with dark text).
- **Models Search & Sidebar Chrome Invariant:** Keep the suggestive `LiquidGlassSearch` modal bar on `ModelsPage`, and do not place status dots inside the `Mainnet` / `Testnet` tabs or the `Connect Wallet` chip.
- **Typography Invariant:** The web UI uses Inter with `tabular-nums` for numbers. Only code uses JetBrains Mono.
- **Decimal Cap Invariant:** All displayed currency, asset, and percentage figures are capped at 2 decimal places (`0.00%`, `$0.00`, `<$0.01`, `1.00 XLM`). The one exception is a bill and what it leaves (receipt, channel, closing): these show every digit, with `formatExactAmount`.

- **Floating Menus Invariant:** Menus and dialogs float over the page (`FloatingMenu.tsx`, or a portal to `document.body`), so that no card can cut them off.
- **Messages Invariant:** Results and errors go through `useToasts()` in plain words. Status codes and model IDs appear only in the wire inspector.

## Safety & Experimental Disclosure

- Stellar's `one-way-channel` Soroban contract (`stellar-experimental/one-way-channel`) is **experimental and unaudited**.
- Never commit `.env` files, OpenRouter API keys, paid RPC keys, or Stellar secret keys (`S...`).
- Mainnet channel deposits are capped by the gateway (`MAX_CHANNEL_DEPOSIT_UNITS`) for user safety; funders always retain unilateral `close_start()` + `refund()` exit protection.
