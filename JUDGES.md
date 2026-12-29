# Checking Inferenx

Everything the [README](README.md) says can be checked. This page goes from the quickest check to the most thorough one.

| You have | Run | Needs |
| :--- | :--- | :--- |
| 10 seconds | `curl -i -X POST https://testnet-api.inferenx.incepture.dev/v1/chat/completions -H 'content-type: application/json' -d '{"model":"nvidia/nemotron-3.5-super-vl:free","messages":[{"role":"user","content":"hi"}]}'` | Nothing. The gateway asks for payment: `402`, with the price |
| 1 minute | `npx -y @inferenx/cli open --faucet --network testnet`, then `chat "Hello"`, then `close` | Node.js 22 |
| 2 minutes | `pnpm install && pnpm adversarial` | A clone. Repeats every bug we fixed, 69 checks |
| 4 minutes | `pnpm run agents` | A clone. Two agents do real work and pay for it, on Testnet |
| 25 minutes | `pnpm run verify --testnet` | A clone. All 16 suites. Python and Rust for three of them |
| 25 minutes | `pnpm run reproduce --deploy-contracts` | A clone, Rust and your OpenRouter key. Nothing of ours but the code |

All of these fund themselves on Testnet. None needs an account with us.

## Two agents at work

Two agents get a wallet, do a real job with inference they pay for per token, stop when it is done, and get the rest of their money back. One repairs a broken code library until its tests pass. The other writes a briefing from live Stellar data, from a wallet contract that limits what it may spend. [More about them](scripts/agents/README.md).

```bash
pnpm run agents               # Testnet: funds itself, 2 to 4 minutes
pnpm run agents --mainnet     # prints an address, waits for 5 XLM, returns what is not spent
```

## Every test, with results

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

## Reproduce Everything Yourself
```bash
pnpm run reproduce                       # your OpenRouter key and a new gateway key
pnpm run reproduce --deploy-contracts    # also deploys your own copy of all four contracts (needs Rust)
```
On Testnet, with nothing of ours but the code. It asks for your OpenRouter key without showing it, creates a new Stellar key for the gateway with a trustline for every asset, starts the gateway on your computer and runs all 16 suites on it. The report lists every deployment and is written to `scripts/verify/results/testnet-own-stack.md`. Add `--no-tests` to keep the gateway running and try things yourself.

OpenRouter allows 50 free requests a day, or 1,000 once an account has bought 10 credits. The script checks this first, and a full run needs 75 to 100. With fewer, run a part: `--only agents,e2e`.

## Run Your Own Gateway
```bash
pnpm run gateway              # Testnet, on http://127.0.0.1:8787. Funds itself and needs no API key
```
It creates its own Stellar account and accepts every asset. If `OPENROUTER_API_KEY` is set, it uses that. Otherwise it buys its models from our hosted gateway, over a payment channel like any other agent. Ctrl-C stops it, closes the channel and returns what is left. [`.env.example`](.env.example) lists the settings for a permanent deployment.

## Single Checks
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

## Limits you may meet

- **Free answers on Testnet.** Testnet uses only free models, and OpenRouter allows our hosted gateway 1,000 free answers a day and 20 a minute, for all users together. One channel gets at most 100 free answers a day, and one network address 300. One full pass of `verify --testnet` uses about 75, so running all the tests once is no problem. We reached the limit ourselves by running everything many times in one day. The gateway then says so, bills nothing, and works again at 00:00 UTC.
- **Mainnet has no such quota.** It uses paid models.
- **Your own quota.** `pnpm run reproduce` with your own OpenRouter key does not touch ours.
- **`npm audit` alerts.** After installing our packages, `npm audit` reports 5 high alerts, all from `axios` 1.20.0. The newest Stellar SDK (17.5.0) asks for that version, so the fix has to come from Stellar. Our CLI does not need it: with `axios` deleted, it still opened a channel on Testnet. This repository already forces a fixed version.
- **Unaudited contracts.** The payment channel and the agent wallet are experimental, so the hosted gateway accepts at most 5 units per channel.

More about the tests and what they do not cover is in [`scripts/verify`](scripts/verify/README.md#known-limits).
