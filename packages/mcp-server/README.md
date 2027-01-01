# @inferenx/mcp-server

A local MCP server that lets an agent buy AI inference per token over Stellar payment channels. It signs payments on your machine; keys never leave it. The key of an open channel stays in `~/.inferenx/recovery` until the channel is closed, so a restart changes nothing.

```json
{
  "mcpServers": {
    "inferenx": {
      "command": "npx",
      "args": ["-y", "@inferenx/mcp-server"],
      "env": {
        "CHAIN_NETWORK": "testnet",
        "INFERENX_FUNDER_SECRET": "S..."
      }
    }
  }
}
```

Tools: `inferenx_list_models`, `inferenx_open_channel`, `inferenx_chat`, `inferenx_channel_status`, `inferenx_top_up`, `inferenx_close_channel`.

| Variable | Meaning |
| :--- | :--- |
| `CHAIN_NETWORK` | `testnet` (default) or `mainnet`. Testnet accepts only free models. |
| `INFERENX_FUNDER_SECRET` | Account that opens and tops up channels. |
| `INFERENX_CHANNEL_ID`, `INFERENX_COMMITMENT_SECRET` | Use a channel that is already open. |
| `INFERENX_MAX_COST_UNITS` | Most each request may cost (10000000 units = 1 USDC or 1 XLM). A model can ask for less, not for more. |
| `INFERENX_MAX_DEPOSIT_UNITS` | Most a channel may hold, top-ups included (default 50000000). |
| `INFERENX_MAX_OPEN_CHANNELS` | Channels it may have open at a time (default 1). |

The payment channel contract is experimental and unaudited, so keep deposits small.

Docs: https://inferenx.incepture.dev
