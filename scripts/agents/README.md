# Two agents at work

The quickest way to see Inferenx working from end to end. Two agents get a wallet, do a real job with inference that they pay for per token, stop when the job is done, and get their unspent money back.

```bash
pnpm install
pnpm run agents               # Testnet: funds itself, about 2 minutes
```

On Mainnet, with real money:

```bash
export INFERENX_FUNDER_SECRET=$(stellar keys show my-key)   # the account that pays, or S...
pnpm run agents --mainnet
```

## What they do

| | The Engineer | The Analyst |
| :--- | :--- | :--- |
| Job | Repairs a billing library whose tests fail | Writes a treasury briefing from live Stellar data |
| Done when | All 10 tests pass, and so do 11 checks it never sees | Every number in the text matches the data it was given |
| Pays from | An ordinary account | An agent wallet: a contract with a daily budget and an allowlist |
| Uses | CLI, local OpenAI-compatible proxy, tool calls, streaming | MCP server, SDK, image generation |
| Also shows | An agent needs no crypto code at all | A hijacked agent cannot steal: 3 attempts are refused by the contract |

At the end of each job the script adds up the signed receipts and compares them with what the contract paid, read from a public Stellar node. They have to be equal to the last unit.

What the agents made is written to `agent-output/<network>`: the repaired code, the briefing, its cover image, and `run.md` with a link to every transaction.

## Mainnet

The script creates an account and sends 5 XLM to it from `INFERENX_FUNDER_SECRET`. The agents spend a few cents, and what is left goes back. Your key is used only for that one payment and is never written to disk.

Without `INFERENX_FUNDER_SECRET`, the script prints an address and waits until you send 5 XLM. Send from your own wallet and not from an exchange, or add `--return-to G...`.

The key of the new account is kept in `~/.inferenx-agents` until the money is back. If a run is interrupted, run the same command again: it closes open channels, empties the wallet and continues. Add `--collect` to only get the money back.

## Good to know

- The model's code runs in a separate Node process that can read only the project folder. It cannot write files, start programs or see your environment, and code that uses modules or global objects is refused.
- If a model gets stuck, the next one takes over. On Mainnet that is `gpt-4.1` after `gpt-4.1-mini`.
- `run.log` in the output folder has everything that was printed.
- Free Testnet models are sometimes busy. The agents then try two others.
- Models differ from run to run, so the number of steps and the cost do too.
- `--ask-for-funds` rehearses a Mainnet run on Testnet, including the waiting and the refund.
- `--only engineer` or `--only analyst` runs one agent. `--help` lists the other options.
