# Verification

One command runs every test of this project, times it and says what passed.

```bash
pnpm install
pnpm run verify               # 5 suites that need no network account and no money
pnpm run verify --testnet     # all 15 suites; funds itself
INFERENX_FUNDER_SECRET=S... pnpm run verify --mainnet
```

Recorded results with full output: [Testnet](results/testnet.md). Add `--report` to write your own.

## Suites

| ID | What it covers | Runs offline |
| :--- | :--- | :--- |
| `unit` | Gateway, SDK, CLI, MCP server and shared code | Yes |
| `python-unit` | Python client | Yes |
| `contracts` | Agent wallet and its factory, tested with the channel contract that is deployed | Downloads the contract |
| `bugs` | [Every bug we fixed](bugs/README.md), repeated with injected faults | Yes |
| `threats-code` | Attacks on the gateway code | Yes |
| `threats` | Attacks on the deployed gateway and on our own client | |
| `agents` | [Two agents do real work](../agents/README.md) and pay for it | |
| `e2e` | One small agent, in under a minute | |
| `bugs-live` | Every bug that needs a real gateway and real contracts | |
| `channel` | Parallel calls, cost limits, top-up and exact close | |
| `wallet` | Agent wallet limits, inference, refund without the gateway, withdrawal by the owner | |
| `images` | Image generation, vision, and taking a deposit back without the gateway | |
| `payments` | Real payments to x402 and MPP servers | |
| `python` | Python client on a real channel | |
| `web` | Every page of the web app, then open, pay and close in a real browser | |

`--only threats,wallet` runs some, `--skip web` leaves some out, `--quiet` shows only results, and `--list` lists them. A suite that needs a program you do not have (Rust, Python 3.10 or Chrome) is shown as `SKIP` and never counts as a pass.

## Threats

| Threat | What stops it | Shown by |
| :--- | :--- | :--- |
| Spending from someone else's channel | Every request is signed with the channel's key, over its path and body | `threats` T01, `bugs` G17 |
| Sending a captured request again | A signed request is accepted once | T02, G04 |
| Paying with forged or raised amounts | Payments are signed for one amount and one channel, and checked against the deposit | T03, G16 |
| Taking over or closing a channel | The key is read from the contract, and a channel registers once | T04 |
| Fake channel contracts or tokens | Only the known contract code and listed assets are accepted | T05, `threats-code` |
| Making the gateway pay for other transactions | It sponsors only opening a channel to itself | T06, `threats-code` |
| Reaching internal addresses through image links | Only `https` and inline images are accepted | T07 |
| Models without a fixed price | They are not offered | T08 |
| Leaking secrets | Pages and errors are searched for them | T09, G12 |
| Reading without paying | Billing covers what was written, even if the caller leaves | L13, G07 |
| A gateway that lies about the bill | The SDK signs only what it can account for | S02 to S04 |
| A gateway that sends you to its own contract | The client deposits only into known contracts | T11 |
| A gateway that disappears or refuses to close | The owner takes the deposit back alone | `images`, `wallet` |
| A hijacked agent | The wallet contract enforces its limits | `wallet`, `agents`, `contracts` |
| A model that controls the terminal | Control codes are removed | C03 |

The payment channel contract by Stellar and our wallet contracts are experimental and unaudited.

## What is real

Everything in the live suites: the deployed gateway, Stellar contracts, models and the web app. Two sellers in `payments` run on your computer, because x402 and MPP need someone to pay. They are built with the official packages. On Testnet the public x402.org service submits the x402 payment. It does not serve Mainnet, so there its official code runs locally with a temporary account.

## Mainnet

`pnpm run verify --mainnet` needs about 12 XLM and 0.50 USDC on one account. It spends a few cents, and unspent deposits return when each suite ends. `web` only checks the pages there, because a wallet has to be connected by its owner.

## Adding tests

- A bug you fixed: `bugs/`, and see it fail on the old code with `pnpm run verify:bugs --before`.
- An attack: `threats.ts`, or `packages/gateway/test` if it needs a fault that a healthy gateway does not have.
- A new suite: one entry in `SUITES` in `index.ts`. Print `N of M checks passed.` and the harness counts it.
