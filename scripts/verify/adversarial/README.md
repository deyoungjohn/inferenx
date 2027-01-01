# Adversarial verification suite

We tested Inferenx hard from 26 December to 1 January, let others review it, and fixed what broke. This suite repeats the exact steps that went wrong, for the gateway, SDK, CLI and MCP servers, and checks what happens now. Nothing needs to be written or configured to run it.

```bash
git clone https://github.com/deyoungjohn/inferenx && cd inferenx
npm install -g pnpm@10 && pnpm install

pnpm adversarial                # 110 local checks: 1 minute, no network, no money
pnpm adversarial --before       # the same checks on the old code, where 105 bugs show up
pnpm adversarial --testnet      # plus 17 live checks; funds itself, about 5 minutes
```

A [recorded Testnet run](../results/adversarial-testnet.md) lists the bugs known on that day. Needs Node 22.12 or later and git. One check needs Python 3.10 and is skipped without it. On Mainnet, the live checks open two channels of 0.10 USDC each with sponsored gas, spend less than a cent, and refund the rest:

```bash
export INFERENX_FUNDER_SECRET=$(stellar keys show my-key)   # the account that pays, or S...
pnpm adversarial --mainnet
```

## Reading the output

```
PASS G02 A dispute claim stays close to the bill (0.1s)
       was:  the gateway claimed everything the user had ever signed: 3,000,000 units for a bill of 15
       now:  signed up to 3,000,000 units, billed 15, claimed 20
```

`was` is the bug as it was found. `now` is what this run measured. `SKIP` means that a check could not be carried out, usually because a free Testnet model was busy, and it never counts as a pass. The exit code is 0 only if nothing failed.

## Why believe a passing check?

A check that always passes proves nothing. `--before` checks out the commits from before each fix, builds them in a temporary folder and runs the same checks there. Each one has to report its bug. Four checks are guards for things that never broke, such as forged signatures, and those have to hold on the old code too.

## What is real and what is simulated

| Part | Real | Simulated |
| :--- | :--- | :--- |
| Local (`G`, `M`, `S`, `C`, `A`, `Y`) | Gateway, SDK, CLI, MCP server, GitHub Action and Python code | The model, and the chain, which refuses payouts without a valid signature |
| Live (`L`) | Everything: deployed gateway, Stellar contracts, models, published npm packages | One failed registration, caused by a local proxy in L01 |

The local part exists because a healthy gateway cannot be asked to crash, lie or lose its RPC node.

## Options

| Option | Effect |
| :--- | :--- |
| `--list` | List all checks |
| `--only G01,L06` | Run some checks. L02 to L05 use the channel from L01 |
| `--skip-local` | Live checks only |
| `--report results.md` | Also write the results as a Markdown table |
| `--dispute` | On Mainnet, also dispute a channel. This locks 0.10 USDC for about a day |
| `--gateway`, `--model` | Use another gateway or model |

Channel keys are kept on disk until each channel is closed: in the temporary folder on Testnet and in `~/.inferenx-verify` on Mainnet. If a channel cannot be closed, the suite prints the command that recovers the deposit. Your funder key is never written to disk.

## Other suites

This is one part of [`pnpm run verify`](../README.md), which also covers the Python client, agent wallets, payments to other servers and attacks.

## Adding a check

Add an object to `local.ts` or `live.ts`: an ID, what must hold, what used to happen, and a `run` function that repeats the steps. Call `must(condition, whatYouSaw)` for the expected behaviour. Then run it with `--before`. If the bug does not show up, the check is not testing it. Set `seenIn` if the bug first appeared in a later release.
