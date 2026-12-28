# @inferenx/sdk-client

TypeScript SDK for pay-per-token AI inference over Stellar payment channels.

```ts
import { InferenxClient } from "@inferenx/sdk-client";

const client = new InferenxClient({
  gatewayUrl: "https://testnet-api.inferenx.incepture.dev",
  network: "testnet",
});

const result = await client.chatCompletionsStream({
  channelId, // from client.openChannel(...) or `npx @inferenx/cli open`
  commitmentKeypair,
  model: "nvidia/nemotron-3.5-super-vl:free",
  messages: [{ role: "user", content: "Hello" }],
  maxCostUnitsPerRequest: 20_000n, // optional
});

await client.closeChannel(channelId, commitmentKeypair); // pays the exact bill, refunds the rest
```

- `client.createMeteredFetch(...)` is a drop-in `fetch` for the OpenAI SDK and LangChain JS.
- `@inferenx/sdk-client/ai-sdk` adapts the Vercel AI SDK.
- `@inferenx/sdk-client/agent-plugin` provides ElizaOS actions, and tools for Mastra and LangChain.
- When opening a channel, pass `onOpened` to save its keys before it is registered with the gateway.
- If your program closes channels and may restart, pass `payoutLog: createFilePayoutLog("./closing")` to the client. It remembers what a failed close already signed.
- Sign only what the gateway asks for. In a dispute it can claim the smallest signed total that covers its bill, so it refuses large prepayments.

The payment channel contract is experimental and unaudited, so keep deposits small.

Docs: https://inferenx.incepture.dev
