# Inferenx

**AI agents pay for exactly the tokens they use, from one small deposit on Stellar. No account, no API key, no credit card.**

**[Live app](https://inferenx.incepture.dev)** · **[Onchain proof](https://inferenx.incepture.dev/explorer)** · **[Check it yourself](#check-it-in-3-minutes)** · **[Docs](https://inferenx.incepture.dev/docs)**

[![CI](https://github.com/deyoungjohn/inferenx/actions/workflows/ci.yml/badge.svg)](https://github.com/deyoungjohn/inferenx/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/@inferenx/cli?label=npm&color=black)](https://www.npmjs.com/package/@inferenx/cli) ![Stellar: Mainnet and Testnet](https://img.shields.io/badge/Stellar-Mainnet%20%2B%20Testnet-black) [![MIT](https://img.shields.io/badge/license-MIT-black)](LICENSE)

![The playground: an answer streams on the left while the browser signs a payment every 64 tokens on the right, and the receipt is verified](.github/images/playground.png)

*A real answer on Testnet. Every 64 tokens the gateway asks for payment (`CHECKPOINT`) and the browser signs it (`COMMIT`). At the end it verifies a signed receipt.*

---

## Check it in 3 minutes

| Step | Do this | What you see |
| :--- | :--- | :--- |
| 1 | Open the [explorer](https://inferenx.incepture.dev/explorer) | Channels that were opened, settled and closed on Mainnet, each linked to its Stellar transaction |
| 2 | Open the [setup page](https://inferenx.incepture.dev/app/start), choose "Do it myself" and "Open a free channel" | A funded Testnet channel in about 20 seconds, without a wallet |
| 3 | In the same tab, open **Playground** in the menu and send a prompt | The screenshot above, live: `402`, signed checkpoints, verified receipt |
| 4 | Open **Channels** in the menu and press "Close channel" | One transaction pays the exact bill and returns the rest |

From a terminal, without a clone:

```bash
npx -y @inferenx/cli open --faucet --network testnet     # creates and funds an account, deposits 1 XLM
npx -y @inferenx/cli chat "Explain payment channels in one sentence."
npx -y @inferenx/cli close                               # pays the bill, returns the rest
```

From a clone, without any account or money:

```bash
pnpm install && pnpm adversarial             # repeats every bug we fixed: "69 of 69"
```

[`JUDGES.md`](JUDGES.md) has the longer checks, up to deploying your own copy of everything.

## The problem

An agent that needs an AI model today needs a human first: someone who signs up, enters a card and pastes an API key. That key can then spend without a limit the agent cannot break.

Paying per request, as with x402, removes the signup, but not two other problems. The price is fixed before the answer exists, so a one-line answer costs as much as a long one, or the seller loses money. And each request waits for its own transaction.

## What Inferenx does

The agent locks a small deposit in a [payment channel](https://github.com/stellar-experimental/one-way-channel), a Stellar contract. While an answer streams, the agent signs for the tokens so far. The signatures are offchain, so they are free and instant. Closing the channel takes one transaction, however many answers came before.

One real run on Mainnet, 27 December 2026: an agent [deposited 0.20 USDC](https://stellar.expert/explorer/public/tx/6247eafbec532aa9a1c4ca780b58c790339b7073851e4dfaeb347bfb9641afc7), got a long essay, several short answers and ten answers in parallel, and [closed the channel 50 seconds later](https://stellar.expert/explorer/public/tx/6771e1f6794be34f5c9ceb2147810d697a0069944e5356239dbad934030b3e86). The gateway got 0.0011452 USDC. The agent got 0.1988548 back.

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
  O["340+ models<br/>via OpenRouter"]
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
| [`packages/mcp-server`](packages/mcp-server) | Tools for Claude Code, Codex, Cursor and others | Signs on your machine |
| [`packages/cli`](packages/cli) | Terminal, local OpenAI-compatible proxy, ready-made agent, Stellar CLI plugin | `inferenx`, `stellar checkout` |
| [`packages/shared`](packages/shared) | Prices, receipts, agent tokens | Whole numbers with 7 decimals, never floating point |
| [`packages/web`](packages/web), [`python`](python), [`docs`](docs) | Web app, Python client, documentation | |

## What it uses of Stellar, with proof

Every link is a Mainnet transaction or the code that made it.

| Part of Stellar | What for | Proof |
| :--- | :--- | :--- |
| MPP payment channels (Soroban) | Pay per token, settle once | [Open](https://stellar.expert/explorer/public/tx/6247eafbec532aa9a1c4ca780b58c790339b7073851e4dfaeb347bfb9641afc7), [close](https://stellar.expert/explorer/public/tx/6771e1f6794be34f5c9ceb2147810d697a0069944e5356239dbad934030b3e86) |
| Refund without the gateway | The agent is never locked in | [Start](https://stellar.expert/explorer/public/tx/475a72896bfb8bceb53e56fd483b798d95eb0493d43ad7c3d9447d84d53ff29e), [refund a day later](https://stellar.expert/explorer/public/tx/9610fbdc6a72d2a103c4771aa90bb2b9fb3d13db975c376b518e0b267739c8ab) |
| Fee-bump transactions | An agent with USDC and no XLM can open a channel | [The gateway paid this fee](https://stellar.expert/explorer/public/tx/60b41023e55fa7a5517ceab9bf1332840dca128ba7bd46feca251d4f922a1d93) |
| Smart accounts (`__check_auth`) | Spending rules the agent cannot change | [Created](https://stellar.expert/explorer/public/tx/9b44c8768ffd086440643e7308aba258b3a2da1fdb79a5faa2a26db0abc1a238), [paid for answers](https://stellar.expert/explorer/public/tx/393d71a9ccb796d2532f781988e7873456b3edf2ad77c29a75c96b042114479c) |
| Six assets | USDC, PYUSD, USDT0, USDe, EURC, XLM | [Settled amounts per asset](https://api.inferenx.incepture.dev/v1/stats) |
| The Stellar exchange as price source | Converts EURC and XLM to dollars, without an oracle key | [`fx.ts`](packages/gateway/src/fx.ts) |
| x402 and MPP charge | The same agent can pay other sellers | [x402](https://stellar.expert/explorer/public/tx/34e20273dc714b17e40b3438317623f36e39ebc7d96e83880cbadf5465f00752), [MPP](https://stellar.expert/explorer/public/tx/7c3f94c1c3a81cce4ce896d2ebccd0aebea3495a5eb4e0e71fe82c87aa649b08) |
| Stellar CLI plugins | `stellar checkout <url>` pays any of the three | [`packages/cli`](packages/cli) |

![The explorer: 60 channels on Mainnet, the amounts settled in six assets, and a list of transactions](.github/images/explorer.png)

| What judges look for | Where to see it |
| :--- | :--- |
| A working product | Live on Mainnet and Testnet. [397 of 397 checks](scripts/verify/results/testnet-own-stack.md) on a stack built from a fresh clone, with transaction links |
| Something new | Metering inside a running answer, paid by signature. Limits that also hold in the contract |
| People who need it | It fits what agents already use: MCP, any OpenAI client, the Vercel AI SDK, LangChain, n8n, GitHub Actions, Python |
| Code quality | 16 test suites, [51 attacks](scripts/verify/README.md) and an [adversarial suite](scripts/verify/adversarial/README.md) that shows 64 of our own old bugs, then their fixes |

## Give it to an agent

```bash
claude mcp add inferenx-testnet -e CHAIN_NETWORK=testnet -- npx -y @inferenx/mcp-server
```

The agent can then open a free channel, stream tokens and close it by itself. The [setup page](https://inferenx.incepture.dev/app/start) has the same for Codex, Cursor, TypeScript, Python, GitHub Actions and apps that speak OpenAI.

![The setup page: choose what will use Inferenx, set it up, watch it work](.github/images/setup.png)

Machines can read [`/llms.txt`](https://api.inferenx.incepture.dev/llms.txt), [`/.well-known/agent.json`](https://api.inferenx.incepture.dev/.well-known/agent.json) and [`/.well-known/mpp.json`](https://api.inferenx.incepture.dev/.well-known/mpp.json). The gateway also speaks MCP at `/mcp` and A2A at `/a2a`. Coding agents that work on this repository start with [`AGENTS.md`](AGENTS.md).

## What is real, and what is limited

| | Mainnet | Testnet |
| :--- | :--- | :--- |
| Money | Real, at most 5 units per channel | Free |
| Models | 340+: text, vision, audio, video, images | Free models only |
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

The code is the same on both networks. SHA-256 of the channel: `3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62`. Of the agent wallet: `0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8`. Asset contracts are in the [docs](https://inferenx.incepture.dev/docs/resources/contracts).

## Run it locally

You need Node.js 22.12 or later and pnpm 10. Rust and the Stellar CLI are only for building the contracts.

```bash
pnpm install
pnpm run build && pnpm run typecheck && pnpm test
pnpm run gateway          # your own gateway on Testnet. Funds itself, no API key needed
pnpm run agents           # two agents do real work and pay for it, 2 to 4 minutes
```

| Setting | For | Default |
| :--- | :--- | :--- |
| none | `pnpm run gateway` buys its models from our gateway, like any agent | |
| `OPENROUTER_API_KEY` | Use your own model provider | |
| `INFERENX_FUNDER_SECRET` | Pay from your own account on Mainnet | A new, funded account on Testnet |
| `INFERENX_GATEWAY_URL` | Point the clients to another gateway | The hosted one |

[`.env.example`](.env.example) lists the rest, for a permanent gateway. License: [MIT](LICENSE).
