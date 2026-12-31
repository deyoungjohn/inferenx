import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signChannelAuthHeaders } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryChannelStore, createGatewayApp, loadGatewayConfig, parseProviders, type ChainChannelService } from "../src/index.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const CHAT = "/v1/chat/completions";
const closers: Array<() => void> = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const close of closers.splice(0)) close();
});

/** A model server on a real port. It keeps what it was asked. */
async function modelServer(status = 200) {
  const seen: Array<{ headers: IncomingHttpHeaders; url?: string; body: Record<string, any> }> = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    seen.push({ headers: req.headers, url: req.url, body: JSON.parse(text) });
    if (status !== 200) return res.writeHead(status).end("secret detail of the provider");
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello" } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 50 } })}\n\n`);
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(() => server.close());
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` };
}

async function gateway(providers: unknown[], env: Record<string, string> = {}) {
  const file = join(mkdtempSync(join(tmpdir(), "ifx-providers-")), "providers.json");
  writeFileSync(file, JSON.stringify({ providers }));
  const key = Keypair.random();
  const signer = Keypair.random();
  const config = loadGatewayConfig({
    NODE_ENV: "development",
    CHAIN_NETWORK: "testnet",
    GATEWAY_RECIPIENT_PUBLIC_KEY: key.publicKey(),
    GATEWAY_SIGNER_SECRET_KEY: key.secret(),
    PROVIDERS_FILE: file,
    ...env,
  });
  const store = new InMemoryChannelStore();
  await store.registerChannel({
    channelId: CHANNEL_ID,
    network: config.network,
    token: ASSET_ID,
    assetCode: "USDC",
    funder: signer.publicKey(),
    recipient: key.publicKey(),
    commitmentKey: signer.publicKey(),
    depositedUnits: "50000000",
    withdrawnUnits: "0",
    // Already signed for, so that these tests are only about the model.
    latestCommittedUnits: "10000000",
    latestSignatureHex: "ab".repeat(64),
    status: "OPEN",
    refundWaitingPeriodLedgers: 10,
    closeEffectiveAtLedger: null,
    closeSends: 0,
    tokensMetered: 0,
    updatedAt: new Date().toISOString(),
  });
  const chain = {
    getOnChainState: async () => ({
      from: signer.publicKey(), to: key.publicKey(), token: ASSET_ID, depositedUnits: 50_000_000n, withdrawnUnits: 0n,
      balanceUnits: 50_000_000n, refundWaitingPeriodLedgers: 10, closeEffectiveAtLedger: null,
    }),
    verifyCommitment: async () => ({ valid: true, closeEffectiveAtLedger: null }),
  } as unknown as ChainChannelService;
  const app = createGatewayApp({ config, store, chain, receiptSigner: key });
  const post = (path: string, payload: unknown) => {
    const body = JSON.stringify(payload);
    return app.request(path, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json", "X-Inferenx-Channel-Id": CHANNEL_ID, ...signChannelAuthHeaders({ method: "POST", path, channelId: CHANNEL_ID, commitmentKeypair: signer, body }) },
    });
  };
  const ask = async (model: string, content: unknown = "Hi", more: object = {}) => {
    const res = await post(CHAT, { model, messages: [{ role: "user", content }], max_tokens: 200, ...more });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const list = async () => ((await (await app.request("/v1/models")).json()) as { data: Array<Record<string, any>> }).data;
  const billed = async () => (await store.getChannel(CHANNEL_ID))!.billedUnits ?? "0";
  return { app, ask, list, billed };
}

const free = { inputUsdPer1M: 0, outputUsdPer1M: 0 };
const paid = { inputUsdPer1M: 1, outputUsdPer1M: 2 };

describe("model providers from PROVIDERS_FILE", () => {
  it("answers and bills without OpenRouter", async () => {
    const server = await modelServer();
    const asked: string[] = [];
    const realFetch = fetch;
    vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) => (asked.push(String(url)), realFetch(url, init)));
    const g = await gateway([{ name: "local", baseUrl: server.url, models: [{ id: "llama3.2:1b", ...free }] }]);
    expect((await g.list()).map((m) => [m.id, m.provider])).toEqual([["local/llama3.2:1b", "local"]]);
    const { status, body } = await g.ask("local/llama3.2:1b");
    expect([status, body.choices?.[0].message.content]).toEqual([200, "Hello"]);
    expect(server.seen[0]!.body).toMatchObject({ model: "llama3.2:1b", max_tokens: 200, stream: true });
    expect(server.seen[0]!.headers.authorization).toBeUndefined();
    expect(asked.every((url) => url.startsWith(server.url))).toBe(true);
    // An OpenRouter model, or a picture that OpenRouter would draw, is not on offer.
    expect((await g.ask("openai/gpt-4o-mini")).status).toBe(404);
    const images = (await (await g.app.request("/v1/images/models")).json()) as { data: Array<{ provider: string }> };
    expect(images.data.every((m) => m.provider === "inferenx")).toBe(true);
  });

  it("sends each model to its own provider with its own key, at its own price plus the markup", async () => {
    const [a, b] = [await modelServer(), await modelServer()];
    const g = await gateway(
      [
        { name: "one", baseUrl: a.url, apiKeyEnv: "ONE_KEY", models: [{ id: "@cf/meta/m", ...paid }] },
        { name: "two", baseUrl: b.url, apiKeyEnv: "TWO_KEY", maxTokensField: "max_completion_tokens", models: [{ id: "m", inputUsdPer1M: 10, outputUsdPer1M: 20 }] },
      ],
      { CHAIN_NETWORK: "mainnet", ONE_KEY: "key-one", TWO_KEY: "key-two" },
    );
    expect((await g.list()).map((m) => m.inputPriceUnitsPer1M)).toEqual(["10300000", "103000000"]);
    const first = await g.ask("one/@cf/meta/m");
    // 100 tokens at $1.03 and 50 at $2.06 per million
    expect(first.body.usage).toMatchObject({ prompt_tokens: 100, completion_tokens: 50 });
    expect(await g.billed()).toBe("2060");
    await g.ask("two/m");
    expect(a.seen.map((s) => [s.headers.authorization, s.body.model])).toEqual([["Bearer key-one", "@cf/meta/m"]]);
    expect(b.seen.map((s) => [s.headers.authorization, s.body.model, s.body.max_completion_tokens, s.body.max_tokens])).toEqual([["Bearer key-two", "m", 200, undefined]]);
  });

  it("bills nothing and says nothing about the provider when it fails", async () => {
    const server = await modelServer(500);
    const g = await gateway([{ name: "local", baseUrl: server.url, models: [{ id: "m", ...free }] }]);
    const { status, body } = await g.ask("local/m");
    expect([status, body.error]).toEqual([502, "UPSTREAM_ERROR"]);
    expect(JSON.stringify(body)).not.toMatch(/secret|127\.0\.0\.1/);
    expect(await g.billed()).toBe("0");
  });

  it("refuses paid models on Testnet unless the owner allows them, and media they do not take", async () => {
    const server = await modelServer();
    const g = await gateway([
      { name: "paid", baseUrl: server.url, models: [{ id: "m", ...paid }] },
      { name: "allowed", baseUrl: server.url, testnet: true, models: [{ id: "m", ...paid }, { id: "eyes", ...paid, images: true }] },
    ]);
    expect((await g.list()).map((m) => m.id)).toEqual(["allowed/m", "allowed/eyes"]);
    expect((await g.ask("paid/m")).body.error).toBe("TESTNET_FREE_MODELS_ONLY");
    const show = (url: string) => [{ type: "text", text: "What is this?" }, { type: "image_url", image_url: { url } }];
    const picture = show("data:image/png;base64,AAAA");
    const sound = [{ type: "input_audio", input_audio: { data: "AAAA", format: "wav" } }];
    expect((await g.ask("allowed/m", picture)).body.error).toBe("INPUT_NOT_SUPPORTED");
    expect((await g.ask("allowed/eyes", picture)).status).toBe(200);
    expect((await g.ask("allowed/eyes", sound)).body.error).toBe("INPUT_NOT_SUPPORTED");
    expect((await g.ask("allowed/eyes", show("https://example.org/a.png"))).body).toMatchObject({ error: "INPUT_NOT_SUPPORTED", message: expect.stringMatching(/only as data/) });
    expect(server.seen).toHaveLength(1);
  });

  it("explains a wrong file before the gateway starts", () => {
    const model = { id: "m", ...paid };
    const parse = (provider: object, env = {}) => () => parseProviders({ providers: [provider] }, { network: "mainnet", markupBps: 0n, env });
    expect(parse({ name: "a", baseUrl: "https://a.example/v1", apiKeyEnv: "A_KEY", models: [model] })).toThrow(/environment variable A_KEY/);
    expect(parse({ name: "a", baseUrl: "https://a.example/v1", apiKeyEnv: "sk-123", models: [model] })).toThrow(/not the key itself/);
    expect(parse({ name: "a", baseUrl: "https://a.example/v1", apiKey: "sk-123", models: [model] })).toThrow(/apiKey/);
    expect(parse({ name: "a", baseUrl: "http://a.example/v1", apiKeyEnv: "A_KEY", models: [model] }, { A_KEY: "k" })).toThrow(/only over https/);
    expect(parse({ name: "a", baseUrl: "file:///etc/passwd", models: [model] })).toThrow(/http or https/);
    expect(parse({ name: "a", baseUrl: "https://a.example/v1", models: [{ id: "m" }] })).toThrow(/inputUsdPer1M/);
    expect(parse({ name: "a", baseUrl: "https://a.example/v1", models: [{ ...model, inputUsdPer1M: -1 }] })).toThrow(/inputUsdPer1M/);
    expect(parse({ name: "a", baseUrl: "https://a.example/${ID}/v1", models: [model] })).toThrow(/environment variable ID/);
    expect(parse({ name: "a", baseUrl: "https://a.example/${ID}/v1", models: [model] }, { ID: "42" })()[0]!.baseUrl).toBe("https://a.example/42/v1");
    expect(() => loadGatewayConfig({ UPSTREAM_PROVIDER: "ollama" })).toThrow(/PROVIDERS_FILE/);
  });

  it("reads the example file", async () => {
    const example = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../../../providers.example.json", import.meta.url), "utf8"));
    const env = { CLOUDFLARE_ACCOUNT_ID: "42", CLOUDFLARE_API_TOKEN: "k" };
    const names = parseProviders(example, { network: "mainnet", markupBps: 300n, env }).map((p) => p.name);
    expect(names).toEqual(["ollama", "cloudflare"]);
  });
});
