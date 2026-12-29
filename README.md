# Inferenx

**Pay-per-token AI inference over Stellar Soroban MPP payment channels (`@stellar/mpp/channel`), policy-enforced Agent Wallet smart accounts, and a universal Stellar CLI checkout plugin.**

Inferenx enables autonomous AI agents (MCP, A2A, CLI, TypeScript SDK, Python, headless scripts) to pay for 340+ text, vision, audio, video, and image models without credit cards, API keys, or KYC accounts: an agent opens one Soroban payment channel (optionally gasless via native Stellar Fee-Bumped `Factory::open` for 0-XLM USDC agents), streams tokens over zero-gas mid-stream Ed25519 checkpoints (`event: mpp_checkpoint`), pays exact 7-decimal `BigInt` costs with verifiable Ed25519 receipts, and retains non-custodial unilateral exit (`close_start()` + `refund()`).

> **Experimental Contract Disclosure:** Stellar's `one-way-channel` Soroban contract (`stellar-experimental/one-way-channel`) and `AgentWallet` smart account are experimental and unaudited. Mainnet channel deposits are capped by default (`MAX_CHANNEL_DEPOSIT_UNITS`) for user safety, and full Testnet parity is provided for zero-risk evaluation.

---

## Live Deployments & Verified Soroban Contracts

| Component | Network | Address / URL |
| :--- | :--- | :--- |
| **Web App, Playground, Agent Wallet UI & Explorer** | Mainnet + Testnet | https://inferenx.incepture.dev (`/app/wallet`, `/app/playground`, `/explorer`) |
| **Mainnet Gateway, Hosted MCP & A2A** | Stellar Mainnet | https://api.inferenx.incepture.dev (`POST /mcp`, `POST /a2a`, `GET /llms.txt`, `GET /.well-known/agent.json`, `GET /.well-known/mpp.json`) |
| **Testnet Gateway, Hosted MCP & A2A** | Stellar Testnet | https://testnet-api.inferenx.incepture.dev (`POST /mcp`, `POST /a2a`, `GET /llms.txt`) |
| **MPP Channel Factory** | Stellar Mainnet | [`CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO`](https://stellar.expert/explorer/public/contract/CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO) |
| **MPP Channel Factory** | Stellar Testnet | [`CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN`](https://stellar.expert/explorer/testnet/contract/CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN) |
| **AgentWalletFactory (v2)** | Stellar Mainnet | [`CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D`](https://stellar.expert/explorer/public/contract/CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D) |
| **AgentWalletFactory (v2)** | Stellar Testnet | [`CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L`](https://stellar.expert/explorer/testnet/contract/CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L) |
| **Channel WASM Hash** | Mainnet & Testnet | `3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62` |
| **AgentWallet (v2) WASM Hash** | Mainnet & Testnet | `0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8` |

### Supported Mainnet SEP-41 Assets (All 6 Live)
- **USDC** (`CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`)
- **PYUSD** (`CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2`)
- **USDT0** (`CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF`)
- **USDe** (`CCNOV6XVI2O5BSTA3232GIRUQULDEBV7IWGKM6QKI6II5OIIQTU24JJN`)
- **EURC** (`CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV` — keyless Stellar Mainnet DEX/AMM FX oracle)
- **XLM** (`CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA` — keyless Stellar Mainnet DEX/AMM FX oracle)

---

## Core Capabilities

### 1. Streaming Pay-Per-Token MPP Payment Channels
- **Mode A SSE Mid-Stream Checkpoints:** Zero-gas off-chain Ed25519 voucher increments mid-stream (`event: mpp_checkpoint`), paying exact 7-decimal `BigInt` token & image costs across 340+ models.
- **Zero-XLM-Gas Onboarding:** Native Stellar Fee-Bumped `Factory::open` (`POST /v1/channels/sponsor-open`) lets agents holding USDC with `0` spendable XLM open channels seamlessly.
- **Non-Custodial Unilateral Exit:** Funders can always reclaim unspent funds on-chain via `close_start()` + `refund()` if a gateway ever goes offline.

#### Limiting what one request may cost

Limits are optional and set in the channel asset's base units (10,000,000 units = 1 USDC). Without one, an answer is never stopped for its cost.

| Client | How to set it |
| --- | --- |
| HTTP API, or any OpenAI SDK | `max_cost_units` in the request body |
| `@inferenx/sdk-client` | `maxCostUnitsPerRequest`, per request or for the whole client |
| Local MCP server | `maxCostUnits` on `inferenx_chat`, or `INFERENX_MAX_COST_UNITS` for all calls |
| Hosted MCP server | `maxCostUnits` on `inferenx_chat` |
| CLI and local proxy | `--max-cost-units` |
| Python | `max_cost_units_per_request` |

An answer that reaches its limit ends with `finish_reason: "cost_limit"`, and `inferenx_cost_limit` explains why and lists the options: raise the limit, continue from the partial answer, or use a cheaper model. A limit too low for the prompt and a short answer is refused with `COST_LIMIT_TOO_LOW` before anything is billed.

The gateway counts tokens as they are billed, but has to estimate the prompt beforehand. If the prompt turns out larger, the cost can pass the limit slightly, and the response says so with `COST_LIMIT_EXCEEDED`.

### 2. Policy-Enforced Agent Wallet Smart Accounts (`contracts/agent-wallet` + `/app/wallet`)
A Soroban `CustomAccountInterface` (`__check_auth`) smart account that cryptographically separates the **Owner** key (offline/browser wallet, unrestricted admin + 2-step `propose_owner`/`accept_owner` + `upgrade()`) from the hot **Agent** key:
- **Per-Token Rolling Daily Budgets & Per-Tx Caps:** Independent `TokenPolicy(Address)` accounting per asset (prevents multi-token unit confusion; new tokens fail closed at `0` until explicitly configured).
- **Strict Allowlists:** Agent can only pay approved merchants, approved SEP-41 tokens, and approved MPP channel factories, with bounded `refund_waiting_period` ceilings (`<= 120,960` ledgers default).
- **1-Click Browser Creation:** Deploy an isolated `AgentWallet` in a single Soroban transaction via `AgentWalletFactory` at https://inferenx.incepture.dev/app/wallet (or via `stellar inferenx wallet deploy`).
- **Live On-Chain Guardrail Probes:** `stellar inferenx wallet verify-limits` simulates real attacks on-chain (zero gas) proving `MerchantNotApproved (#4)`, `PerTxLimitExceeded (#8)`, and `ActionNotAllowed (#3)`.

### 3. Universal Stellar CLI Plugin (`stellar checkout` / `stellar inferenx`)
Install directly into `stellar plugin ls`:
```bash
pnpm run plugin:install
stellar plugin ls   # -> checkout, inferenx
```
Supports all three Stellar HTTP 402 payment rails from one `curl`-compatible command:
- **MPP Payment Channels** (`WWW-Authenticate: Payment method="stellar", intent="channel"`, Mode A SSE streaming, Mainnet defaults to `USDC` with automatic Fee-Bumped 0-XLM sponsorship)
- **MPP Charge** (`intent="charge"`, one-shot SEP-41 transfer; works with servers built on the official `@stellar/mpp`)
- **x402 v2 & v1** (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` & `X-PAYMENT` Stellar `exact` scheme)

Two limits to know about:
- Our own gateway offers `intent="channel"` in its own header format, because no standard one covers this channel contract. Stock MPP clients cannot pay it; use this SDK, CLI, MCP server or proxy.
- The x402.org facilitator refuses payments from an `AgentWallet`, because the wallet also emits an event that records the spend. Pay x402 endpoints from a normal account, or use a facilitator that accepts smart accounts.

```bash
# Pay any Stellar x402 or MPP endpoint with a single command (EOA or AgentWallet Smart Account)
stellar checkout https://api.inferenx.incepture.dev/v1/chat/completions \
  -X POST \
  -d '{"model":"openai/gpt-4o-mini","stream":true,"messages":[{"role":"user","content":"Hello Stellar"}]}' \
  --network mainnet --source inferenx-agent --auto-close
```

### 4. Autonomous Tool-Using Agent (`stellar checkout agent run`)
Demonstrates Inferenx in real multi-step autonomous work: inspects a local sandboxed workspace (`list_files`, `read_file`, `search_code`), queries live Stellar Horizon & Soroban state, generates optional metered visuals (`/v1/images/generations`), runs live on-chain `AgentWallet` `__check_auth` guardrail probes (`--verify-limits`), and writes an evidence-backed Markdown report with a cryptographic Ed25519 receipt audit ledger — all billed over one MPP payment channel and cooperatively closed on exit.

```bash
stellar checkout agent run "Audit contracts/agent-wallet for auth and budget invariants" \
  --network testnet --gateway https://testnet-api.inferenx.incepture.dev \
  --workspace ./contracts/agent-wallet --use-wallet --verify-limits --out ./audit-report.md
```

### 5. Ecosystem Integrations
- **Hosted & Stdio MCP:** `npx -y @inferenx/mcp-server` signs payments locally, so an agent can open a channel, chat and close it (`server.json`, `gemini-extension.json`). The hosted `https://api.inferenx.incepture.dev/mcp` never sees your keys, so clients must sign its paid calls themselves.
- **Local OpenAI-Compatible Proxy:** `inferenx proxy --port 4020` bridges Cline, Aider, OpenCode, n8n, Open WebUI and CrewAI with zero per-call signing boilerplate. In n8n, turn off "Use Responses API". Cursor sends requests from its own servers and cannot reach `localhost`, so it needs the proxy behind a public HTTPS address (`--allow-remote --api-key <token>`).
- **Scoped Agent Token & GitHub Action:** `ifx_tok_v1.<base64url>` channel-scoped tokens + reusable `.github/actions/inferenx-run/action.yml`. Check it with `pnpm run verify --testnet --only action`, or run the workflow [Test the Inferenx action](.github/workflows/action-test.yml) in a fork. It needs no secret.
- **SDK Adapters:** `@inferenx/sdk-client/ai-sdk` (Vercel AI SDK), `@inferenx/sdk-client/agent-plugin` (ElizaOS / Daydreams / Mastra / LangChain JS), and Python `httpx` transport (`python/`).

---

## Monorepo Structure

| Package / Path | Description |
| :--- | :--- |
| `contracts/agent-wallet` | Policy-enforced Soroban `CustomAccountInterface` smart account (v2) |
| `contracts/agent-wallet-factory` | 1-click deterministic `AgentWalletFactory` (full init-param + `wasm_hash` salt binding, 2-step admin) |
| `contracts/scripts` | Build & deploy scripts for `one-way-channel`, `agent-wallet`, and `agent-wallet-factory` |
| `packages/shared` | 7-decimal `BigInt` pricing math, Mainnet/Testnet SEP-41 registry, Zod v4 schemas, Ed25519 receipts, scoped agent tokens |
| `packages/gateway` | Hono OpenAI-compatible MPP gateway, Mode A SSE metering, `/v1/images/generations`, Fee-Bumped `/v1/channels/sponsor-open`, DEX FX oracle, `/mcp`, `/a2a`, `/v1/rpc` proxy, sweeper |
| `packages/sdk-client` | TypeScript SDK (`InferenxClient`, universal x402/MPP checkout engine, Smart Account client, AI SDK & agent framework adapters) |
| `packages/cli` | `inferenx` CLI + `stellar-checkout` / `stellar-inferenx` Stellar CLI plugins + `wallet` + autonomous `agent` + local `proxy` |
| `packages/mcp-server` | Stdio & Streamable HTTP MCP server |
| `packages/web` | React + Vite + Tailwind v4 web console (Landing, First-agent setup, Explorer, Playground, Channels, 1-Click Agent Wallet UI, Models, Settings) |
| `docs` | The documentation. The web app builds it into its `/docs` pages |
| `python/` | Standalone Python `httpx` transport (`InferenxTransport` / `AsyncInferenxTransport`) |

---

## Quickstart & Verification

Your first paid answer, on Testnet and without a clone:

```bash
npx -y @inferenx/cli open --faucet --network testnet
npx -y @inferenx/cli chat "Explain payment channels in one sentence."
npx -y @inferenx/cli close
```

The [setup page](https://inferenx.incepture.dev/app/start) does the same for Claude Code, Codex, Cursor, your own code and more, with commands and a prompt to copy. The [documentation](https://inferenx.incepture.dev/docs) has the details. Its source is in [`docs`](docs).

### Prerequisites
- Node.js `>= 22.12.0` & `pnpm 10.x`
- Stellar CLI `30.0.1` + Rust `wasm32v1-none` *(only required for compiling/deploying Soroban contracts)*

### Build, Typecheck & Test
```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm test
```

### Start Here: Two Agents at Work
Two agents get a wallet, do a real job with inference they pay for per token, stop when it is done, and get the rest of their money back. One repairs a broken code library until its tests pass. The other writes a briefing from live Stellar data, from a wallet contract that limits what it may spend. [More about them](scripts/agents/README.md).
```bash
pnpm run agents               # Testnet: funds itself, 2 to 4 minutes
pnpm run agents --mainnet     # prints an address, waits for 5 XLM, returns what is not spent
```

### Run Every Test
```bash
pnpm run verify                              # no account and no money needed
pnpm run verify --testnet                    # everything, on our hosted gateway; funds itself
pnpm run verify --testnet --local-gateway    # everything, on a gateway built from this code
```

Recorded on 28 and 29 December 2026, from a fresh clone:

- Testnet, own stack: a new gateway key and freshly deployed contracts, on a gateway built from the clone, after release 0.1.16. 397 checks in 23 minutes, all passed. [Full output with transaction links](scripts/verify/results/testnet-own-stack.md)
- Testnet, on our hosted gateway, version 0.1.16: 395 of 396 checks in 23 minutes. [Full output](scripts/verify/results/testnet.md). One check had no result: every free model that can see images was busy at that moment. The same check passed when we repeated it, and in the run above.
- Mainnet, on a gateway built from the clone, version 0.1.14: 372 of 373 checks in 26 minutes. [Full output](scripts/verify/results/mainnet-local-gateway.md). The one that failed asks about a sound: the provider of that model returned an error, and the check did not try a second model. Now it does, and it passed on Mainnet the same evening.
- Also on Mainnet: [version 0.1.12 on our hosted gateway](scripts/verify/results/mainnet.md), [the two agents there](scripts/verify/results/mainnet-agents.md), and [a dispute with its refund a day later](scripts/verify/results/mainnet-dispute.md).

| Suite | What it covers | Testnet, own stack | Time | Testnet, hosted | Time | Mainnet | Time |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `agents` | Two agents do real work and pay for it | 12 of 12 | 2m 32s | 12 of 12 | 3m 19s | 12 of 12 | 3m 11s |
| `features` | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 5m 18s | 15 of 15 | 5m 32s | 14 of 15 | 8m 20s |
| `e2e` | One small agent: open, work, settle, close | 1 of 1 | 32s | 1 of 1 | 45s | 1 of 1 | 27s |
| `channel` | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 1m 44s | 10 of 10 | 2m 26s | 10 of 10 | 1m 03s |
| `wallet` | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 24s | 7 of 7 | 1m 28s | 7 of 7 | 1m 42s |
| `images` | Image generation, vision, and taking a deposit back without the gateway | 3 of 3 | 1m 45s | 2 of 3 | 1m 15s | 2 of 2 | 1m 20s |
| `payments` | Real payments to x402 and MPP servers | 5 of 5 | 32s | 5 of 5 | 30s | 5 of 5 | 60s |
| `python` | Python client on a real channel | 6 of 6 | 49s | 6 of 6 | 45s | 6 of 6 | 42s |
| `action` | GitHub Action: a question, a pull request review and a cost limit | 4 of 4 | 42s | 4 of 4 | 40s | - | - |
| `unit` | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 164 of 164 | 1m 22s | 164 of 164 | 1m 22s | 160 of 160 | 1m 29s |
| `python-unit` | Python client tests | 22 of 22 | 3s | 22 of 22 | 3s | 22 of 22 | 4s |
| `contracts` | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 2s | 11 of 11 | 1s | 11 of 11 | 3m 00s |
| `adversarial` | Adversarial suite: every bug we fixed, repeated with injected faults | 69 of 69 | 1m 04s | 68 of 68 | 54s | 55 of 55 | 1m 01s |
| `adversarial-live` | Adversarial suite: every bug that needs a real gateway and real contracts | 17 of 17 | 4m 14s | 17 of 17 | 3m 11s | 16 of 16 | 2m 02s |
| `threats-code` | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 39 of 39 | 7s | 39 of 39 | 6s | 39 of 39 | 6s |
| `threats` | Attacks on the deployed gateway and on our client | 12 of 12 | 27s | 12 of 12 | 27s | 12 of 12 | 32s |

`action` is newer than the runs marked `-`.

The first run of `contracts` takes about 3 minutes longer, to compile.

Each suite, the list of threats and how to run a single one are described in [`scripts/verify`](scripts/verify/README.md).

A public Stellar RPC node is sometimes busy. When that stops a check, the check runs again. If it happens twice, the result says `RPC` and not `FAIL`, because the fault is not in Inferenx. It does not count as a pass either.

### Limitations

- **Free answers on Testnet.** Testnet uses only free models, and OpenRouter allows our hosted gateway 1,000 free answers a day and 20 a minute, for all users together. One channel gets at most 100 free answers a day, and one network address 300. One full pass of `verify --testnet` uses about 75, so running all the tests once is no problem. We reached the limit ourselves by running everything many times in one day. The gateway then says so, bills nothing, and works again at 00:00 UTC.
- **Mainnet has no such quota.** It uses paid models.
- **Your own quota.** `pnpm run reproduce` with your own OpenRouter key does not touch ours.
- **`npm audit` alerts.** After installing our packages, `npm audit` reports 5 high alerts, all from `axios` 1.20.0. The newest Stellar SDK (17.5.0) asks for that version, so the fix has to come from Stellar. Our CLI does not need it: with `axios` deleted, it still opened a channel on Testnet. This repository already forces a fixed version.
- **Unaudited contracts.** The payment channel and the agent wallet are experimental, so the hosted gateway accepts at most 5 units per channel.

More about the tests and what they do not cover is in [`scripts/verify`](scripts/verify/README.md#known-limits).

### Reproduce Everything Yourself
```bash
pnpm run reproduce                       # your OpenRouter key and a new gateway key
pnpm run reproduce --deploy-contracts    # also deploys your own copy of all four contracts (needs Rust)
```
On Testnet, with nothing of ours but the code. It asks for your OpenRouter key without showing it, creates a new Stellar key for the gateway with a trustline for every asset, starts the gateway on your computer and runs all 16 suites on it. The report lists every deployment and is written to `scripts/verify/results/testnet-own-stack.md`. Add `--no-tests` to keep the gateway running and try things yourself.

OpenRouter allows 50 free requests a day, or 1,000 once an account has bought 10 credits. The script checks this first, and a full run needs 75 to 100. With fewer, run a part: `--only agents,e2e`.

### Run Your Own Gateway
```bash
pnpm run gateway              # Testnet, on http://127.0.0.1:8787. Funds itself and needs no API key
```
It creates its own Stellar account and accepts every asset. If `OPENROUTER_API_KEY` is set, it uses that. Otherwise it buys its models from our hosted gateway, over a payment channel like any other agent. Ctrl-C stops it, closes the channel and returns what is left. [`.env.example`](.env.example) lists the settings for a permanent deployment.

### Single Checks
```bash
pnpm run e2e:live --testnet          # one small agent: open, work, settle, close (30 seconds)
pnpm adversarial                     # adversarial suite: every bug we fixed, repeated
pnpm adversarial --before            # the same checks on the old code: 64 bugs show up
pnpm run verify:threats --testnet    # attacks on the deployed gateway
pnpm run verify --testnet --only features    # every CLI command, every asset, AI SDK, OpenAI, A2A
pnpm run verify:dispute --testnet    # images, and a refund without the gateway

# Mainnet with your own key. Gas is sponsored, so USDC is enough
INFERENX_FUNDER_SECRET=S... pnpm run e2e:live --mainnet --asset USDC --deposit 0.05 --sponsored

# How long the storage of our contracts is paid for, and renewing it (anyone can)
pnpm run contracts:renew --check

# Deploy your own agent wallet
stellar inferenx wallet deploy --network testnet --faucet --daily-budget 5.0 --max-tx 3.0 --fund 5.0
stellar inferenx wallet verify-limits --network testnet
```
