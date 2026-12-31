# Verification

One command runs every test of this project, times it and says what passed.

```bash
pnpm install
pnpm run verify               # 5 suites that need no network account and no money
pnpm run verify --testnet     # all 15 suites; funds itself

export INFERENX_FUNDER_SECRET=$(stellar keys show my-key)   # the account that pays, or S...
pnpm run verify --mainnet
```

Add `--local-gateway` to test a gateway built from this code instead of the hosted one. It starts by itself, needs no API key, and is stopped at the end.

**326 of 326 checks passed on Mainnet, on our hosted gateway:** [full output](results/mainnet.md).

All recorded results: [Testnet, own key, gateway and contracts](results/testnet-own-stack.md), [Testnet, on the hosted gateway](results/testnet.md), [Mainnet, own gateway](results/mainnet-local-gateway.md), [Mainnet, on the hosted gateway](results/mainnet.md) and [the two agents there](results/mainnet-agents.md). Add `--report` to write your own.

`pnpm run reproduce [--deploy-contracts]` does the same on Testnet with your own OpenRouter key, a new gateway key with its own trustlines and, with the option, your own copy of all four contracts. Every suite then uses those.

## When a Stellar RPC node fails

Public nodes are sometimes busy or a few seconds behind. The gateway and the clients then ask a second node. If both fail, the check runs again after 8 seconds, and a script that is one long flow starts over. If that fails too, the result is `RPC`, with the error of the node. Only errors that name the node are treated this way, and such a check never counts as a pass. The rule is in [`rpc-fault.ts`](../lib/rpc-fault.ts).

## Suites

The product at work comes first, then its code, then the attempts to break it.

| ID | What it covers | Runs offline |
| :--- | :--- | :--- |
| `agents` | [Two agents do real work](../agents/README.md) and pay for it | |
| `features` | Every CLI command as its own process, a refund without the gateway, the accepted assets, the official Vercel AI SDK, OpenAI SDK and A2A client, the agent plugin, image generation, image and audio input | |
| `e2e` | One small agent, in under a minute | |
| `channel` | Parallel calls, cost limits, top-up and exact close | |
| `wallet` | Agent wallet limits, inference, refund without the gateway, withdrawal by the owner | |
| `payments` | Real payments to x402 and MPP servers | |
| `python` | Python client on a real channel | |
| `action` | The GitHub Action's own script: a question, a pull request review and a cost limit | |
| `unit` | Gateway, SDK, CLI, MCP server and shared code | Yes |
| `python-unit` | Python client | Yes |
| `contracts` | Agent wallet and its factory, tested with the channel contract that is deployed | Downloads the contract |
| `adversarial` | [Adversarial suite](adversarial/README.md): every bug we fixed, repeated with injected faults | Yes |
| `adversarial-live` | Adversarial suite: every bug that needs a real gateway and real contracts | |
| `threats-code` | Attacks on the gateway code | Yes |
| `threats` | Attacks on the deployed gateway and on our own client | |

`--only threats,wallet` runs some, `--only product`, `code` or `security` runs a group, `--skip agents` leaves some out, `--quiet` shows only results, and `--list` lists them. A suite that needs a program you do not have (Rust or Python 3.10) is shown as `SKIP` and never counts as a pass. A single check without a result is named in the last line of the summary.

## Threats

| Threat | What stops it | Shown by |
| :--- | :--- | :--- |
| Spending from someone else's channel | Every request is signed with the channel's key, over its path and body | `threats` T01, `adversarial` G17 |
| Sending a captured request again | A signed request is accepted once | T02, G04 |
| Paying with forged or raised amounts | Payments are signed for one amount and one channel, and checked against the deposit | T03, G16 |
| Taking over or closing a channel | The key is read from the contract, and a channel registers once | T04 |
| Fake channel contracts or tokens | Only the known contract code and listed assets are accepted | T05, `threats-code` |
| Making the gateway pay for other transactions | It sponsors only opening a channel to itself | T06, `threats-code` |
| Reaching internal addresses through image links | Only `https` and inline images are accepted | T07 |
| Models without a fixed price | They are not offered | T08 |
| Leaking secrets | Pages and errors are searched for them | T09, G12 |
| Reading without paying | Billing covers what was written, even if the caller leaves | L13, G07 |
| A gateway that lies about the bill | The SDK signs only what it can account for, and receipts cannot raise a limit | S02 to S04, S14, S15 |
| A gateway that sends you to its own contract | The client deposits only into known contracts | T11 |
| A gateway that disappears or refuses to close | The owner takes the deposit back alone | `features` F03, `wallet` |
| A hijacked agent | The wallet contract enforces its limits | `wallet`, `agents`, `contracts` |
| A model that controls the terminal | Control codes are removed | C03, C10 |

The payment channel contract by Stellar and our wallet contracts are experimental and unaudited.

## What is real

Everything in the live suites: the deployed gateway, Stellar contracts and models. Two sellers in `payments` run on your computer, because x402 and MPP need someone to pay. They are built with the official packages. On Testnet the public x402.org service submits the x402 payment. It does not serve Mainnet, so there, and when it is down, its official code runs locally with a temporary account.

## Mainnet

With `--local-gateway`, a run needs 8 XLM and 1 USDC more. The gateway gets an account of its own, and its money, what it earned included, returns to yours at the end. If a run is killed, the next one collects what was left first. The keys are in `~/.inferenx-gateway` until then.

`pnpm run verify --mainnet` needs 6 XLM and 0.50 USDC to spare on one account, and checks that first. Stellar locks 1 XLM, plus 0.5 for each asset the account holds, and that does not count. It spends about 2 XLM on network fees and a few cents on inference, and returns the rest when each suite ends.

## Adding tests

- A bug you fixed: `adversarial/`, and see it fail on the old code with `pnpm adversarial --before`.
- An attack: `threats.ts`, or `packages/gateway/test` if it needs a fault that a healthy gateway does not have.
- A new CLI command, client or asset: `features.ts`.
- A new suite: one entry in `SUITES` in `index.ts`. Print `N of M checks passed.` and the harness counts it.

## Known limits

- **Free models.** On Testnet, everyone on the hosted gateway shares 1,000 free answers a day and 20 a minute. One full pass uses about 75. A check that gets no answer after three attempts is inconclusive and does not count as a pass. Mainnet uses paid models and has no such quota.
- **EURC on Testnet.** Nobody sells it on the Testnet exchange. It comes only from [Circle's faucet](https://faucet.circle.com), which wants a person. F08 therefore pays in XLM and USDC there and says that EURC was not tested. On Mainnet it pays in all six assets.
- **Free models and pictures.** Nvidia's free models are listed with image input, but answered every picture we sent with HTTP 503. The checks, and `inferenx chat --image-url`, use Google's Gemma on Testnet.
- **Prepaying.** Whoever signs a large total in advance can lose it in a dispute, because the contract pays only totals that were signed. For bills up to 0.0001 USDC the gateway claims nothing instead (G20). The SDK, CLI and proxy sign a little at a time, so this needs `submitCommitment` or a large commitment through the hosted MCP server.
- **Killed clients.** The gateway stops 10 ms after a connection is cut (G19). A proxy in between can keep the connection open. We measured 11 seconds with curl from inside a cloud sandbox, for 124 to 215 units.
- **`npm audit`** reports `axios` 1.20.0, which `@stellar/stellar-sdk` 17.5.0 asks for by exact version. This repository overrides it.

## Not covered

- Buttons of the web app, which is a viewer for people. Agents do not use it.
- Video input. It takes the same path as image and audio input, which are covered.
- Installing the plugin into the Stellar CLI. The commands that it installs are covered.
- A payout while a channel stays open, on a real network: it needs a bill of about 2 USDC. It is covered with a simulated chain (G03).
- A2A 1.0. The gateway speaks 0.3, which the official 0.3 clients use.
