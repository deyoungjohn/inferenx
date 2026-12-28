# Two agents at work

The quickest way to see Inferenx working from end to end. Two agents get a wallet, do a real job with inference that they pay for per token, stop when the job is done, and get their unspent money back.

```bash
pnpm install
pnpm run agents               # Testnet: funds itself, about 2 minutes
pnpm run agents --mainnet     # Mainnet: prints an address and waits for 5 XLM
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

The script creates an account, prints its address and waits until you send 5 XLM. The agents spend a few cents, and what is left goes back to the address that sent it. Send from your own wallet and not from an exchange, or add `--return-to G...`.

The account's key is kept in `~/.inferenx-agents` until the money is back. If a run is interrupted, run the same command again: it closes open channels, empties the wallet and continues. Add `--collect` to only get the money back.

To skip the question, set `INFERENX_FUNDER_SECRET` to a funded key. It is used once, to send the 5 XLM, and is never written to disk.

## Good to know

- The model's code runs in a separate Node process that can read only the project folder. It cannot write files, start programs or see your environment, and code that uses modules or global objects is refused.
- If a model is not done halfway, the next one takes over. On Mainnet that is `gpt-4o` after `gpt-4o-mini`.
- `run.log` in the output folder has everything that was printed.
- Free Testnet models are sometimes busy. The agents then try two others.
- Models differ from run to run, so the number of steps and the cost do too.
- `--ask-for-funds` rehearses a Mainnet run on Testnet, including the waiting and the refund.
- `--only engineer` or `--only analyst` runs one agent. `--help` lists the other options.
