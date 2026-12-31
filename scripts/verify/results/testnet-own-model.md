# A gateway without OpenRouter

31 December 2026, Testnet. The gateway ran from this code with [`PROVIDERS_FILE`](../../../docs/guides/run-a-gateway.mdx) naming one model: `llama3.2:1b` in Ollama 0.40.26, on the same computer. It had no OpenRouter key, and its log names OpenRouter nowhere. The Stellar contracts and payments are real.

One paid answer, `pnpm run e2e:live --testnet --gateway http://127.0.0.1:8787 --model ollama/llama3.2:1b --prompt "In one sentence, what is a payment channel?"`:

```text
Open Tx:    https://stellar.expert/explorer/testnet/tx/aa18d7428bb70069aca7b4cc68dba46527f6d1855578062d07d1aff8ca4e518b
paid 0.0000013 XLM · 35+43 tokens · 1 mid-stream payments · receipt verified
Close Tx:   https://stellar.expert/explorer/testnet/tx/75bfd6c29d2092d3f78f7c50884f99d28d485a2924df1d9e7463cd9a6a99bfc6
```

The `channel` suite, with the same gateway and model:

```text
PASS  cost limit too low is refused (0.7s): nothing signed, nothing billed
PASS  single call with verified receipt (3.5s): cost 12 units
PASS  long answer with mid-stream payments (69.1s): 6041 characters, 29 checkpoints
PASS  cost limit stops an answer and explains why (21.6s): cost 52 of 53 units; options: raise_limit, continue, use_cheaper_model
PASS  5 parallel calls, one signer (3.4s): 5 of 5 answered
PASS  5 parallel calls, separate signers (6.1s): 5 of 5 answered
PASS  metered fetch (AI SDK path) (40.9s): finished with stop, cost 110 units
PASS  top-up raises the deposit of an open channel (3.8s): 0.25 XLM, https://stellar.expert/explorer/testnet/tx/9e72f522b4aead2b5201e58afddfa0660b5777ef7b8bf086f1936f7fda552725
PASS  ledger matches receipts (0.4s): 459 units billed
PASS  close pays exactly what was billed (4.8s): paid 459 units, refunded 0.2499541 XLM, https://stellar.expert/explorer/testnet/tx/4b7b4398328c1a9c10f26dbeb898f9293200b7eb4859b5ab131f4a3d3136d1ae

10 of 10 checks passed.
```

Cloudflare, OpenAI and Groq speak the same API. We have not tried them with a real account yet.
