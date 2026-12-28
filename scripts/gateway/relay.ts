/**
 * Gives a local gateway its models without an API key. It looks like OpenRouter to the gateway, and
 * buys every answer from the hosted Inferenx gateway, over a payment channel of its own.
 */
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Keypair } from "@stellar/stellar-sdk";
import type { InferenxClient } from "../../packages/sdk-client/dist/index.js";

export interface Relay {
  baseUrl: string;
  apiKey: string;
  close: () => Promise<void>;
}

export async function startRelay(options: { client: InferenxClient; gatewayUrl: string; channelId: string; key: Keypair }): Promise<Relay> {
  const apiKey = randomBytes(24).toString("hex");
  const metered = options.client.createMeteredFetch({
    channelId: options.channelId,
    commitmentKeypair: options.key,
    mode: "stream-checkpoint",
    passthroughMpp: true,
    onCostLimit: () => {},
  });
  // OpenRouter's address for images is shorter than OpenAI's, which our gateway offers.
  const paths: Record<string, string> = { "/v1/chat/completions": "/v1/chat/completions", "/v1/images": "/v1/images/generations" };

  const server: Server = createServer(async (req, res) => {
    const path = paths[req.url ?? ""];
    if (req.method !== "POST" || !path || req.headers.authorization !== `Bearer ${apiKey}`) {
      res.writeHead(404).end();
      return;
    }
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const answer = await metered(options.gatewayUrl + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: Buffer.concat(chunks).toString("utf8"),
        signal: abort.signal,
      });
      const type = answer.headers.get("content-type") ?? "application/json";
      res.writeHead(answer.status, { "content-type": type });
      if (!type.includes("text/event-stream") || !answer.body) {
        res.end(await answer.text());
        return;
      }
      // Payment events stay here. The receipt's token counts go on as the usage that OpenRouter sends.
      let buffer = "";
      const decoder = new TextDecoder();
      for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const event of events) {
          if (!/^event: ?mpp_/m.test(event)) {
            res.write(`${event}\n\n`);
            continue;
          }
          if (!/^event: ?mpp_receipt/m.test(event)) continue;
          const receipt = JSON.parse(event.match(/^data: ?(.*)$/m)![1]!) as { promptTokens: number; completionTokens: number };
          const usage = { prompt_tokens: receipt.promptTokens, completion_tokens: receipt.completionTokens };
          res.write(`data: ${JSON.stringify({ choices: [], usage })}\n\n`);
        }
      }
      res.end(buffer);
    } catch (err) {
      if (res.headersSent) res.destroy();
      else res.writeHead(502, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: String(err).slice(0, 300) } }));
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    apiKey,
    close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
