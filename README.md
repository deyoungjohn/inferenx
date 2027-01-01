# Inferenx

**AI agents pay for exactly the tokens they use, from one small deposit on Stellar. No account, no API key, no credit card.**

**326 of 326 checks passed on Stellar Mainnet, with real money, on our hosted gateway.** [See the full output](scripts/verify/results/mainnet.md). It is live now, in six assets.

**[Demo video](https://youtu.be/3Y1LP-RVLmg)** · **[Live app](https://inferenx.incepture.dev)** · **[Onchain proof](https://inferenx.incepture.dev/explorer)** · **[Mainnet proofs](MAINNET_PROOFS.md)** · **[Check it yourself](#check-it-in-3-minutes)** · **[Docs](https://inferenx.incepture.dev/docs)** · **[DoraHacks](https://dorahacks.io/build/57425)**

[![CI](https://github.com/deyoungjohn/inferenx/actions/workflows/ci.yml/badge.svg)](https://github.com/deyoungjohn/inferenx/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/@inferenx/cli?label=npm&color=black)](https://www.npmjs.com/package/@inferenx/cli) ![Stellar: Mainnet and Testnet](https://img.shields.io/badge/Stellar-Mainnet%20%2B%20Testnet-black) [![MIT](https://img.shields.io/badge/license-MIT-black)](LICENSE)

![The playground on Stellar Mainnet: a GPT-4o-mini answer streams on the left while the browser auto-signs a payment every 64 tokens on the right, ending with a verified 791-token receipt under $0.01](.github/images/playground.png)

*A live `GPT-4o-mini` stream on Stellar Mainnet (`$0.50` prepaid channel). The gateway returns HTTP `402`, requests payment every 64 tokens (`CHECKPOINT`), and the browser auto-signs each voucher (`COMMIT`) before verifying a signed receipt for 791 tokens (`<$0.01`).*

---

## Check it in 3 minutes

| Step | Do this | What you see |
| :--- | :--- | :--- |
| 1 | Open the [explorer](https://inferenx.incepture.dev/explorer) | Channels that were opened, settled and closed on Mainnet, each linked to its Stellar transaction |
| 2 | Open the [setup page](https://inferenx.incepture.dev/app/start) and press "Open a free channel" | A Testnet channel with 1 XLM, in about 20 seconds and without a wallet |
| 3 | Press "Try it in the Playground", then "Send" | Your browser signs small payments while the answer is written. Then the bill, usually under 0.0001 XLM, on a verified receipt |
| 4 | Open **Channels** in the menu and press "Close channel" | One Stellar transaction pays that bill and returns the rest. The page shows both amounts and links to it |

Steps 2 to 4 run on Testnet with a free model. The picture above shows the same page on Mainnet.

From a terminal, without a clone. It needs Node.js 22.12 or later (`node --version` shows yours):

```bash
npx -y @inferenx/cli open --faucet --network testnet     # creates and funds an account, deposits 1 XLM
npx -y @inferenx/cli chat "Explain payment channels in one sentence."
npx -y @inferenx/cli close                               # pays the bill, returns the rest
```

### Run everything from a clone

It needs Node.js 22.12 or later and git, and no account, key or money. On Testnet it funds itself.

Paste this and see results in 2 to 3 minutes, downloads included: one agent that works and pays on Testnet, then every bug we ever fixed, repeated.

```bash
git clone https://github.com/deyoungjohn/inferenx.git
cd inferenx
npm install -g pnpm@10
pnpm install
pnpm run verify --testnet --only e2e,adversarial
```

**Then the rest,** in the same folder:

```bash
pnpm run agents                             # 3 minutes: two agents do real work and pay for it
pnpm run verify --testnet --skip agents     # 20 minutes: the other 14 suites, with transaction links
pnpm run local                              # the website and your own gateway, on http://localhost:5173
```

If your terminal or agent stops commands after 10 minutes, run the 14 suites in parts:

```bash
pnpm run verify --testnet --only features
pnpm run verify --testnet --only e2e,channel,wallet,payments,python,action
pnpm run verify --testnet --only code
pnpm run verify --testnet --only adversarial,adversarial-live,security
```

Suites that need Python or Rust are skipped, and say so, if you do not have them. [All commands](#all-commands), also for Mainnet, are further down.

More real money on Mainnet: [`MAINNET_PROOFS.md`](MAINNET_PROOFS.md) lists 44 transactions with their times, from six assets to a refund without the gateway.

> [!NOTE]
> **No wallet is needed for the steps above.** If you connect a wallet later, Blockaid currently flags our new domain as a false positive. All source code is public here, and `pnpm run local` runs the exact same app on your own computer.

## The problem

An agent that needs an AI model today needs a human first: someone who signs up, enters a card and pastes an API key. That key can then spend without a limit the agent cannot break.

Paying per request, as with x402, removes the signup, but not two other problems. The price is fixed before the answer exists, so a one-line answer costs as much as a long one, or the seller loses money. And each request waits for its own transaction.

## What Inferenx does

The agent locks a small deposit in a [payment channel](https://github.com/stellar-experimental/one-way-channel), a Stellar contract. While an answer streams, the agent signs for the tokens so far. The signatures are offchain, so they are free and instant. Closing the channel takes one transaction, however many answers came before.

One real run on Mainnet, 27 December 2026: an agent [deposited 0.20 USDC](https://stellar.expert/explorer/public/tx/6247eafbec532aa9a1c4ca780b58c790339b7073851e4dfaeb347bfb9641afc7), got a long essay, several short answers and ten answers in parallel, and [closed the channel 50 seconds later](https://stellar.expert/explorer/public/tx/6771e1f6794be34f5c9ceb2147810d697a0069944e5356239dbad934030b3e86). The gateway got 0.0011452 USDC. The agent got 0.1988548 back.

The deposit does not have to be in USDC: six assets work, among them EURC, PYUSD and USDT0. And the same agent can pay others. Its wallet and its limits also hold when it buys from an x402 or MPP seller:

```bash
stellar inferenx wallet deploy --network testnet --faucet --daily-budget 5.0 --max-tx 3.0 --fund 5.0
stellar inferenx checkout https://example.com/paid-endpoint --network testnet --use-wallet
```

The explorer then shows both sides: our channels, and x402 payments on Stellar by anyone.

What protects each side is enforced by code, not by a promise:

- **The gateway cannot take more than was signed.** The contract checks the signature, and the agent signs one small step at a time, never the whole deposit.
- **The gateway cannot keep the deposit.** If it disappears, the agent takes the rest back alone. [We did that on Mainnet](scripts/verify/results/mainnet-dispute.md).
- **The agent cannot use tokens without paying.** If a signature is late, the stream stops.
- **A hijacked agent cannot empty its wallet.** The optional [agent wallet](contracts/agent-wallet) contract holds the budget, a limit per payment and a list of allowed recipients.

## How it works

```mermaid
flowchart LR
  subgraph A["Agent (holds its keys)"]
    C["MCP server, CLI, SDK,<br/>local proxy or browser"]
  end
  subgraph G["Inferenx gateway (sees no private key)"]
    M["Token meter"]
    S["Settlement"]
  end
  subgraph L["Stellar"]
    CH["Payment channel<br/>contract"]
    W["Agent wallet<br/>contract (optional)"]
  end
  O["Models: 340+ via OpenRouter,<br/>or your own providers"]
  C -- "1. open: one deposit" --> CH
  W -. "limits what may be deposited" .-> CH
  C -- "2. request" --> M
  M <--> O
  M -- "3. tokens, and a bill every 64 tokens" --> C
  C -- "4. signature for the total so far" --> M
  M -- "5. signed receipt" --> C
  S -- "6. close: exact bill to the gateway, rest to the agent" --> CH
  C -. "without the gateway: take the rest back" .-> CH
```

| Path | Role | Key part |
| :--- | :--- | :--- |
| [`packages/gateway`](packages/gateway) | Meters answers, checks signatures, settles | [`sse-meter.ts`](packages/gateway/src/sse-meter.ts), [`commitments.ts`](packages/gateway/src/commitments.ts), [`settlement.ts`](packages/gateway/src/settlement.ts) |
| [`contracts/agent-wallet`](contracts/agent-wallet) | A smart account with spending rules, in Rust | `__check_auth`, a daily budget per token, a recipient list |
| [`contracts/agent-wallet-factory`](contracts/agent-wallet-factory) | Creates such a wallet in one transaction | The address depends on all its settings |
| [`packages/sdk-client`](packages/sdk-client) | TypeScript client | Opens, signs, closes, and pays x402 and MPP sellers |
| [`packages/mcp-server`](packages/mcp-server) | Tools for Claude Code, Codex and others | Signs on your machine |
| [`packages/cli`](packages/cli) | Terminal, local OpenAI-compatible proxy, ready-made agent, Stellar CLI plugin | `inferenx`, `stellar inferenx` |
| [`packages/shared`](packages/shared) | Prices, receipts, agent tokens | Whole numbers with 7 decimals, never floating point |
| [`packages/web`](packages/web), [`python`](python), [`docs`](docs) | Web app, Python client, documentation | |

## What it uses of Stellar, with proof

Every link is a Mainnet transaction or the code that made it.

| Part of Stellar | What for | Proof |
| :--- | :--- | :--- |
| MPP payment channels (Soroban) | Pay per token, settle once | [Open](https://stellar.expert/explorer/public/tx/6247eafbec532aa9a1c4ca780b58c790339b7073851e4dfaeb347bfb9641afc7), [close](https://stellar.expert/explorer/public/tx/6771e1f6794be34f5c9ceb2147810d697a0069944e5356239dbad934030b3e86) |
| Refund without the gateway | The agent is never locked in | [Start](https://stellar.expert/explorer/public/tx/475a72896bfb8bceb53e56fd483b798d95eb0493d43ad7c3d9447d84d53ff29e), [refund a day later](https://stellar.expert/explorer/public/tx/9610fbdc6a72d2a103c4771aa90bb2b9fb3d13db975c376b518e0b267739c8ab) |
| Fee-bump transactions | An agent with USDC and no XLM can open a channel | [The gateway paid this fee](https://stellar.expert/explorer/public/tx/60b41023e55fa7a5517ceab9bf1332840dca128ba7bd46feca251d4f922a1d93) |
| Smart accounts (`__check_auth`) | A daily budget, a limit per payment and approved sellers only, for channels, x402 and MPP | [Created](https://stellar.expert/explorer/public/tx/9b44c8768ffd086440643e7308aba258b3a2da1fdb79a5faa2a26db0abc1a238), [paid for answers](https://stellar.expert/explorer/public/tx/393d71a9ccb796d2532f781988e7873456b3edf2ad77c29a75c96b042114479c) |
| Six assets | The gateway sells in USDC, PYUSD, USDT0, USDe, EURC and XLM | [One channel in each](MAINNET_PROOFS.md#1-pay-per-token-in-six-assets) |
| The Stellar exchange as price source | Converts EURC and XLM to dollars, without an oracle key | [`fx.ts`](packages/gateway/src/fx.ts) |
| x402 and MPP charge | The same agent can pay other sellers | [x402](https://stellar.expert/explorer/public/tx/34e20273dc714b17e40b3438317623f36e39ebc7d96e83880cbadf5465f00752), [MPP](https://stellar.expert/explorer/public/tx/7c3f94c1c3a81cce4ce896d2ebccd0aebea3495a5eb4e0e71fe82c87aa649b08) |
| Stellar CLI plugins | `stellar inferenx checkout <url>` pays all three from the command line | [`packages/cli`](packages/cli) |
| Horizon | The explorer finds x402 payments on Stellar and adds them up | [x402 on Stellar](https://inferenx.incepture.dev/explorer?view=x402) |
| Reproducible builds | The deployed code is exactly the public source | `pnpm run verify:contracts`: 8 of 8 |

![The explorer: 60 channels on Mainnet, the amounts settled in six assets, and a list of transactions](.github/images/explorer.png)

## Give it to an agent

```bash
claude mcp add inferenx-testnet -e CHAIN_NETWORK=testnet -- npx -y @inferenx/mcp-server
```

The agent can then open a free channel, stream tokens and close it by itself. The [setup page](https://inferenx.incepture.dev/app/start) has the same for Codex, TypeScript, Python, GitHub Actions and apps that speak OpenAI.

![The setup page: choose what will use Inferenx, set it up, watch it work](.github/images/setup.png)

Machines can read [`/llms.txt`](https://api.inferenx.incepture.dev/llms.txt), [`/.well-known/agent.json`](https://api.inferenx.incepture.dev/.well-known/agent.json) and [`/.well-known/mpp.json`](https://api.inferenx.incepture.dev/.well-known/mpp.json). The gateway also speaks MCP at `/mcp` and A2A at `/a2a`. Coding agents that work on this repository start with [`AGENTS.md`](AGENTS.md).

## What it works with

We ran these ourselves and got paid answers, on Testnet or Mainnet, except where the table says otherwise.

| | How it connects | Your code changes |
| :--- | :--- | :--- |
| **Web3 agent frameworks** | | |
| [ElizaOS](docs/sdk/typescript.mdx) | Plugin with 5 actions: open, chat, draw, status, close | A few lines |
| [Stellar Agent Kit](docs/sdk/typescript.mdx) | The same plugin, as Stellar Agent Kit actions | A few lines |
| Daydreams | Model provider | A few lines |
| [Rig](docs/agents/local-proxy.mdx) (Rust) | Local proxy | None |
| **Other agent frameworks** | | |
| Mastra, LangChain, LangGraph | Plugin, or a paying `fetch` or `httpx` client | A few lines |
| CrewAI | Local proxy | None |
| **SDKs** | | |
| Vercel AI SDK, OpenAI SDK for JS and [Python](docs/sdk/python.mdx) | Model provider, `fetch`, `httpx` transport | A few lines |
| **Coding agents and apps** | | |
| [Claude Code, Codex, Gemini CLI](docs/agents/mcp.mdx) and other MCP clients | MCP server, tested with the official MCP client | None |
| [Aider, Cline, OpenCode, Open WebUI, n8n](docs/agents/local-proxy.mdx) | Local proxy with the OpenAI API | None |
| **Protocols and tools** | | |
| Google A2A | Agent card and `/a2a`, tested with the official client | None |
| x402 and MPP sellers | `inferenx checkout`, with the agent's own wallet and limits | None |
| Stellar CLI | `stellar inferenx checkout` | None |
| [GitHub Actions](docs/guides/github-action.mdx) | Reviews pull requests within a fixed budget | None |

## Everything it can do

| For | Feature |
| :--- | :--- |
| Answers | 340+ models that write, see images, hear audio and watch video. Tool calls, JSON output, streaming, parallel requests on one channel. [Image generation](docs/guides/images-and-files.mdx) with a fixed price per image |
| Paying | Six assets. Opening [without XLM](docs/cli/channels.mdx), because the gateway pays the network fee. Top-up and settlement while the channel stays open. A [signed receipt](docs/concepts/receipts.mdx) for every answer, which the client checks |
| [Spending limits](docs/guides/limit-spending.mdx) | Per answer, per step and per deposit. The [agent wallet](docs/guides/agent-wallet.mdx) contract adds a daily budget that [resets](docs/guides/agent-wallet.mdx#how-the-daily-budget-resets) about once a day, approved recipients and a pause button for the owner |
| [Agent Tokens](docs/concepts/agent-tokens.mdx) | One string gives another agent, computer or CI job access to one channel, and never to the account behind it |
| [Ready-made agent](docs/agents/autonomous-agent.mdx) | `inferenx agent run "<goal>"` reads a project, uses tools and writes a report within its budget |
| [Buying from others](docs/guides/pay-other-services.mdx) | The same agent pays x402, MPP charge and MPP channel endpoints, with a price limit and a dry run |
| Getting out | Close at any time, or [take the deposit back without us](docs/guides/disputes.mdx) |
| Seeing what happens | A playground with a wire inspector, a dashboard per wallet, and a public [explorer](https://inferenx.incepture.dev/explorer) for our channels and for x402 on Stellar |
| [Running it yourself](docs/guides/run-a-gateway.mdx) | `pnpm run local` starts the website and a gateway of your own |
| [Any model provider](docs/guides/run-a-gateway.mdx#your-own-models) | A gateway can sell models from any service with an OpenAI-compatible API, beside OpenRouter or without it. [Shown on Testnet](scripts/verify/results/testnet-own-model.md) with Llama on our own computer: 10 of 10 channel checks |

## Verification results

**On Mainnet, with real money: 326 of 326 checks passed** on our hosted gateway, the one you can use now. 13 suites in 11 minutes. [Full output with transaction links](scripts/verify/results/mainnet.md).

Then we ran all 16 suites on Mainnet, on a gateway built from this code: 400 of 401. All 90 checks that use the live network passed, agents and every asset included. The one that failed is an offline test of ours: it compared the CLI's output with plain text, and a terminal shows it in colour. The test is fixed and passes in both cases. [Full output with transaction links](scripts/verify/results/mainnet-local-gateway.md).

More on Mainnet:

- [44 transactions with their times](MAINNET_PROOFS.md): six assets, an agent without XLM, a smart wallet with limits, x402 and MPP sellers, and a refund without the gateway
- [Two agents at work](scripts/verify/results/mainnet-agents.md) and [a dispute with its refund a day later](scripts/verify/results/mainnet-dispute.md)
- Live numbers: [`/v1/stats`](https://api.inferenx.incepture.dev/v1/stats) and the [explorer](https://inferenx.incepture.dev/explorer)

On Testnet, which you can repeat for free:

- 397 of 397 checks in 23 minutes, with a new gateway key and freshly deployed contracts, on a gateway built from the clone. [Full output](scripts/verify/results/testnet-own-stack.md)
- 395 of 396 on our hosted gateway. [Full output](scripts/verify/results/testnet.md). One check had no result: every free model that can see images was busy at that moment. The same check passed when we repeated it, and in the run above.

All of it was recorded on 28 and 29 December 2026: Mainnet with versions 0.1.12 (hosted gateway) and 0.1.17 (all 16 suites), Testnet with 0.1.16. The fixes since then have their own checks, in the next section.

<details>
<summary>Full 16-suite breakdown (Mainnet &amp; Testnet)</summary>

| Suite | What it covers | Mainnet, all suites | Time | Testnet, own stack | Time | Testnet, hosted | Time |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `agents` | Two agents do real work and pay for it | 12 of 12 | 2m 25s | 12 of 12 | 2m 32s | 12 of 12 | 3m 19s |
| `features` | Every CLI command, every asset, official AI SDK, OpenAI and A2A clients, plugin, vision and audio | 15 of 15 | 8m 52s | 15 of 15 | 5m 18s | 15 of 15 | 5m 32s |
| `e2e` | One small agent: open, work, settle, close | 1 of 1 | 32s | 1 of 1 | 32s | 1 of 1 | 45s |
| `channel` | Parallel calls, cost limits, top-up and exact close on one channel | 10 of 10 | 1m 03s | 10 of 10 | 1m 44s | 10 of 10 | 2m 26s |
| `wallet` | Agent wallet: limits, inference, refund without the gateway, withdrawal | 7 of 7 | 1m 47s | 7 of 7 | 1m 24s | 7 of 7 | 1m 28s |
| `images` | Image generation, vision, and a refund without the gateway. Now part of `features` | 2 of 2 | 1m 21s | 3 of 3 | 1m 45s | 2 of 3 | 1m 15s |
| `payments` | Real payments to x402 and MPP servers | 5 of 5 | 1m 09s | 5 of 5 | 32s | 5 of 5 | 30s |
| `python` | Python client on a real channel | 6 of 6 | 43s | 6 of 6 | 49s | 6 of 6 | 45s |
| `action` | GitHub Action: a question, a pull request review and a cost limit | 4 of 4 | 59s | 4 of 4 | 42s | 4 of 4 | 40s |
| `unit` | Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code | 169 of 170 | 1m 24s | 164 of 164 | 1m 22s | 164 of 164 | 1m 22s |
| `python-unit` | Python client tests | 22 of 22 | 4s | 22 of 22 | 3s | 22 of 22 | 3s |
| `contracts` | Agent wallet and wallet factory contracts, tested with the deployed channel contract | 11 of 11 | 12s | 11 of 11 | 2s | 11 of 11 | 1s |
| `adversarial` | Adversarial suite: every bug we fixed, repeated with injected faults | 69 of 69 | 1m 13s | 69 of 69 | 1m 04s | 68 of 68 | 54s |
| `adversarial-live` | Adversarial suite: every bug that needs a real gateway and real contracts | 16 of 16 | 2m 09s | 17 of 17 | 4m 14s | 17 of 17 | 3m 11s |
| `threats-code` | Attacks on the gateway code: forgery, replay, races, theft of fees, leaks | 39 of 39 | 7s | 39 of 39 | 7s | 39 of 39 | 6s |
| `threats` | Attacks on the deployed gateway and on our client | 12 of 12 | 32s | 12 of 12 | 27s | 12 of 12 | 27s |

</details>

The first run of `contracts` takes about 3 minutes longer, to compile.

A public Stellar node is sometimes busy. Then the check runs again, and if it happens twice, the result says `RPC`: not a failure of Inferenx, and not a pass either. Every suite, the list of attacks and what they do not cover are in [`scripts/verify`](scripts/verify/README.md).

`reproduce` asks for your OpenRouter key without showing it. OpenRouter allows 50 free requests a day, or 1,000 once an account has bought 10 credits, and a full run needs 75 to 100. With fewer, run a part: `--only agents,e2e`.

## New since 29 December

Outside testers followed this README, and outside reviewers went through the code. We repeated each finding before we fixed it, and released the result as 0.1.18 to 0.1.22.

- **You see the exact proof.** The Playground shows the bill next to the button, and closing shows what was paid and what came back, in the browser and in the terminal.
- **Your own models.** A gateway can sell models from Ollama, Cloudflare, OpenAI, Groq and others, [beside OpenRouter or without it](docs/guides/run-a-gateway.mdx#your-own-models).
- **An agent cannot talk its way past a limit.** The MCP server puts at most 5 units in a channel, opens one at a time and tops up only its own. Only the owner can change that.
- **Clients sign only what they built, for the gateway you chose.** They refuse redirects, unknown contracts and, over the internet, plain `http://`.
- **The gateway is paid for everything it buys.** Answer formats, hidden thinking, large images and videos are counted before the model runs.
- **Keys stay out of sight.** The key of a Mainnet account is never saved, and the setup page's commands hold no keys.

`pnpm adversarial` repeats every bug we fixed: 110 checks, of which 105 fail on the old code. The full list is under [What's new](https://inferenx.incepture.dev/docs/resources/whats-new).

## What is real, and what is limited

| | Mainnet | Testnet |
| :--- | :--- | :--- |
| Money | Real, at most 5 units per channel | Free |
| Models | 340+: text, vision, audio, video, images | Free models only |
| Price | OpenRouter's price plus 3% | Free Testnet XLM |
| Contracts, signatures, receipts, refunds | Real | Real, the same code |
| Simulated | Nothing | Nothing. The tests without network use a stand-in model and say so |

- **The contracts are not audited.** The channel contract comes from Stellar and is experimental. The agent wallet is ours. That is why deposits are capped.
- **You trust the gateway for the answer.** The contract protects the money, not the quality. The receipt proves what you were billed, not which model ran.
- **A refund without the gateway takes about a day on Mainnet.** The gateway needs that time to claim what you signed.
- **Standard MPP clients cannot pay our gateway yet,** because there is no standard offer for this channel contract. Use our clients or the local proxy.
- **Free answers on Testnet are shared:** 1,000 requests a day for everyone.

The full list is under [known limitations](https://inferenx.incepture.dev/docs/resources/limitations).

## Contracts

| Contract | Mainnet | Testnet |
| :--- | :--- | :--- |
| Channel factory | [`CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO`](https://stellar.expert/explorer/public/contract/CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO) | [`CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN`](https://stellar.expert/explorer/testnet/contract/CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN) |
| Agent wallet factory | [`CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D`](https://stellar.expert/explorer/public/contract/CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D) | [`CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L`](https://stellar.expert/explorer/testnet/contract/CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L) |
| Gateway | [`api.inferenx.incepture.dev`](https://api.inferenx.incepture.dev/health) | [`testnet-api.inferenx.incepture.dev`](https://testnet-api.inferenx.incepture.dev/health) |

The code is the same on both networks, and `pnpm run verify:contracts` proves it.

SHA-256 of the channel:

```text
3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62
```

SHA-256 of the agent wallet:

```text
0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8
```

Asset contracts are in the [docs](https://inferenx.incepture.dev/docs/resources/contracts).

## For judges

| What judges look for | Where to see it |
| :--- | :--- |
| A working product | Live on Mainnet with real money: [326 of 326 checks](scripts/verify/results/mainnet.md) on our hosted gateway and [44 documented transactions](MAINNET_PROOFS.md). [397 of 397 on Testnet](scripts/verify/results/testnet-own-stack.md), which you can repeat for free |
| Something new | Metering inside a running answer, paid by signature. Limits that also hold in the contract |
| People who need it | It fits what agents already use: ElizaOS, Stellar Agent Kit, Daydreams, Rig, MCP, any OpenAI client, LangChain, n8n and [more](#what-it-works-with) |
| Code quality | 15 test suites, [53 attacks](scripts/verify/README.md) and an [adversarial suite](scripts/verify/adversarial/README.md) that shows 105 of our own old bugs, then their fixes |

## All commands

In the folder of [your clone](#run-everything-from-a-clone):

| Command | What it shows | Time |
| :--- | :--- | ---: |
| `pnpm run agents` | One agent repairs a broken code library until its tests pass. Another writes a briefing from live Stellar data, from a wallet that limits its spending. Both pay per token and get the rest back | 3 min |
| `pnpm run verify --testnet` | All 15 suites on our hosted gateway. Add `--local-gateway` to test a gateway built from your clone | 23 min |
| `pnpm run reproduce --deploy-contracts` | The same with nothing of ours: your OpenRouter key, a new gateway, and your own copy of all four contracts. Needs Rust | 25 min |
| `pnpm run e2e:live --testnet` | One small agent: open, work, settle, close | 30 s |
| `pnpm adversarial` | Every bug we fixed, repeated: 110 of 110. With `--before`, on the old code: 105 bugs show up | 1 min |
| `pnpm run verify:threats --testnet` | Attacks on the deployed gateway and on our client | 30 s |
| `pnpm run verify:contracts` | Rebuilds all four contracts and compares them, byte for byte, with Mainnet and Testnet. Needs Rust | 5 min |
| `pnpm run local` | The website and a gateway of your own. Ctrl-C stops both and returns the money | stays on |
| `pnpm run gateway` | Only the gateway, on http://127.0.0.1:8787 | stays on |

A single suite: `pnpm run verify --testnet --only features`.

**On Mainnet**, first name the account that pays. Every command below uses it, and sends back what is not spent:

```bash
export INFERENX_FUNDER_SECRET=$(stellar keys show my-key)   # the account that pays, or S...
pnpm run agents --mainnet                   # needs 5 XLM, spends about 0.1
pnpm run e2e:live --mainnet --asset USDC --deposit 0.05 --sponsored
pnpm run verify --mainnet                   # needs 6 XLM and 0.50 USDC
```

## Versions and settings

| Tool | Version | For |
| :--- | :--- | :--- |
| Node.js | 22.12 or later | Everything |
| pnpm | 10 | Everything |
| Rust, with rustup | Tested with 1.100 | Contract tests, `reproduce`, `verify:contracts` |
| Python | 3.10 or later | The Python client |
| Stellar CLI | Not needed. Tested with 30.1.0, the newest | Only for the plugin: `pnpm run plugin:install` |

Stellar runs protocol 30. The contracts were built with Rust 1.99.1, Soroban SDK 25.3 and Stellar CLI 30.0.1. `verify:contracts` fetches those by itself and leaves your own versions alone. Since version 30.1 the Stellar CLI has a `checkout` command of its own, which is why ours is `stellar inferenx checkout`.

```bash
pnpm run build && pnpm run typecheck && pnpm test     # the usual three
pnpm run dev:web                                      # only the website, reloads when you edit it
```

| Setting | For | Default |
| :--- | :--- | :--- |
| `OPENROUTER_API_KEY` | Models from your own OpenRouter account | `pnpm run gateway` and `local` buy models from our gateway, like any agent |
| `PROVIDERS_FILE` | Models from anywhere else, as in [`providers.example.json`](providers.example.json) | None |
| `INFERENX_FUNDER_SECRET` | Paying from your own account on Mainnet | A new, funded account on Testnet |
| `INFERENX_GATEWAY_URL` | Pointing the clients to another gateway | The hosted one |

[`.env.example`](.env.example) lists the rest, for a permanent gateway. License: [MIT](LICENSE).
