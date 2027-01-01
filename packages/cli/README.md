# @inferenx/cli

Pay-per-token AI inference from the terminal, paid over Stellar payment channels. No account or API key.

```bash
npx -y @inferenx/cli open --faucet --network testnet     # free Testnet channel
npx -y @inferenx/cli chat "Explain payment channels"
npx -y @inferenx/cli close                               # pays the exact bill, refunds the rest
```

It needs Node.js 22.12 or later.

- `inferenx proxy --port 4020` gives Cline, Aider, OpenCode, n8n, Open WebUI and CrewAI an OpenAI-compatible endpoint.
- `inferenx checkout <url>` pays any Stellar x402 or MPP endpoint.
- `inferenx agent run "<goal>"` runs a tool-using agent within a spending limit.
- `inferenx sessions` lists your saved channels. `sessions backup`, `restore` and `delete` manage their keys.
- `inferenx help` lists everything.

On Mainnet, first run `export INFERENX_FUNDER_SECRET=$(stellar keys show my-key)` for the account that pays, then pass `--network mainnet`. The payment channel contract is experimental and unaudited, so keep deposits small.

Docs: https://inferenx.incepture.dev
