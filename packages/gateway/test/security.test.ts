import { signChannelAuthHeaders } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import type {
  ChainChannelService,
  OnChainChannelSnapshot,
  SettlementTxResult,
} from "../src/chain-channel.js";
import { loadGatewayConfig } from "../src/config.js";
import { InMemoryChannelStore } from "../src/store.js";
import type { UpstreamChatRequest, UpstreamChunk, UpstreamProvider } from "../src/upstream.js";

const CHANNEL_ID = "C" + "B".repeat(55);
const ALLOWED_TOKEN = "C" + "T".repeat(55);
const FAKE_TOKEN = "C" + "F".repeat(55);
const SIG_VALID = "e".repeat(128);

class SecurityMockChain implements ChainChannelService {
  constructor(public snapshot: OnChainChannelSnapshot) {}
  async getOnChainState(): Promise<OnChainChannelSnapshot> {
    return { ...this.snapshot };
  }
  async verifyCommitment(_id: string, _key: string, _amt: bigint, sig: string) {
    return {
      valid: sig === SIG_VALID,
      closeEffectiveAtLedger: this.snapshot.closeEffectiveAtLedger,
    };
  }
  async settleChannel(_id: string, amountUnits: bigint): Promise<SettlementTxResult> {
    this.snapshot.withdrawnUnits = amountUnits;
    return { txHash: "tx_settle", explorerUrl: "https://stellar.expert/explorer/testnet/tx/tx_settle" };
  }
  async closeChannel(_id: string, amountUnits: bigint): Promise<SettlementTxResult> {
    this.snapshot.withdrawnUnits = amountUnits;
    return { txHash: "tx_close", explorerUrl: "https://stellar.expert/explorer/testnet/tx/tx_close" };
  }
}

class SlowUpstream implements UpstreamProvider {
  async *streamChatCompletion(_req: UpstreamChatRequest): AsyncIterable<UpstreamChunk> {
    await new Promise((r) => setTimeout(r, 80));
    yield { type: "delta", content: "ok", tokensDelta: 2 };
    yield { type: "done", finishReason: "stop", promptTokens: 5, completionTokens: 2 };
  }
}

describe("Security audit regression suite (Critical & High findings)", () => {
  function setup(overrides?: Partial<OnChainChannelSnapshot>) {
    const recipient = Keypair.random().publicKey();
    const funder = Keypair.random().publicKey();
    const commitmentKp = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      DEFAULT_ASSET_CONTRACT: ALLOWED_TOKEN,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      UPSTREAM_PROVIDER: "mock",
    });
    const chain = new SecurityMockChain({
      from: funder,
      to: recipient,
      token: ALLOWED_TOKEN,
      commitmentKey: commitmentKp.publicKey(),
      depositedUnits: 10_000_000n,
      withdrawnUnits: 0n,
      balanceUnits: 10_000_000n,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
      ...overrides,
    });
    const store = new InMemoryChannelStore();
    const app = createGatewayApp({ config, store, chain, upstream: new SlowUpstream() });
    return { app, store, chain, commitmentKp };
  }

  it("rejects re-registration overwrite (409) and preserves committed state [Finding #2]", async () => {
    const { app, store, commitmentKp } = setup();
    const r1 = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: commitmentKp.publicKey() }),
    });
    expect(r1.status).toBe(201);

    await store.compareAndSwapCommitment(CHANNEL_ID, 500_000n, SIG_VALID);

    const r2 = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: Keypair.random().publicKey() }),
    });
    expect(r2.status).toBe(409);

    const rec = await store.getChannel(CHANNEL_ID);
    expect(rec?.latestCommittedUnits).toBe("500000");
    expect(rec?.commitmentKey).toBe(commitmentKp.publicKey());
  });

  it("blocks SEP-41 asset allowlist bypass via spoofed assetCode [Finding #3]", async () => {
    const { app, commitmentKp } = setup({ token: FAKE_TOKEN });
    const res = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "USDC",
      }),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("UNSUPPORTED_ASSET");
  });

  it("rejects mismatched commitmentKey vs on-chain CommitmentKey [Finding #4]", async () => {
    const { app } = setup();
    const attackerKey = Keypair.random().publicKey();
    const res = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: attackerKey }),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("COMMITMENT_KEY_MISMATCH");
  });

  it("rejects unauthenticated chat, settle, and close calls (401) [Finding #5]", async () => {
    const { app, commitmentKp } = setup();
    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: commitmentKp.publicKey() }),
    });

    const chatRes = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-inferenx-channel-id": CHANNEL_ID },
      body: JSON.stringify({ model: "openai/gpt-4o-mini", messages: [{ role: "user", content: "hi" }] }),
    });
    expect(chatRes.status).toBe(401);

    const settleRes = await app.request(`/v1/channels/${CHANNEL_ID}/settle`, { method: "POST" });
    expect(settleRes.status).toBe(401);

    const closeRes = await app.request(`/v1/channels/${CHANNEL_ID}/close`, { method: "POST" });
    expect(closeRes.status).toBe(401);
  });

  it("does not lock channel in CLOSING when closing with zero signed commitments [Finding #5/#11]", async () => {
    const { app, store, commitmentKp } = setup();
    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: commitmentKp.publicKey() }),
    });

    const closeRes = await app.request(`/v1/channels/${CHANNEL_ID}/close`, {
      method: "POST",
      headers: signChannelAuthHeaders({
        method: "POST",
        path: `/v1/channels/${CHANNEL_ID}/close`,
        channelId: CHANNEL_ID,
        commitmentKeypair: commitmentKp,
      }),
    });
    expect(closeRes.status).toBe(400);
    const rec = await store.getChannel(CHANNEL_ID);
    expect(rec?.status).toBe("OPEN");
  });

  it("prevents concurrent TOCTOU overdraft via atomic reserveBudget [Finding #6]", async () => {
    const { app, store, commitmentKp } = setup();
    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: commitmentKp.publicKey() }),
    });

    // Probe exact 1-turn cost, then commit exactly 1x turn cost (not enough for 2 concurrent turns)
    const chatBody = JSON.stringify({
      model: "openai/gpt-4o-mini",
      max_tokens: 100,
      stream: false,
      messages: [{ role: "user", content: "hello" }],
    });
    const probe = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({
          method: "POST",
          path: "/v1/chat/completions",
          channelId: CHANNEL_ID,
          commitmentKeypair: commitmentKp,
          body: chatBody,
        }),
      },
      body: chatBody,
    });
    expect(probe.status).toBe(402);
    const probeJson = (await probe.json()) as { requiredCumulativeUnits: string };
    await store.compareAndSwapCommitment(CHANNEL_ID, BigInt(probeJson.requiredCumulativeUnits), SIG_VALID);

    const makeReq = () =>
      app.request("/v1/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-inferenx-channel-id": CHANNEL_ID,
          ...signChannelAuthHeaders({
            method: "POST",
            path: "/v1/chat/completions",
            channelId: CHANNEL_ID,
            commitmentKeypair: commitmentKp,
            body: chatBody,
          }),
        },
        body: chatBody,
      });

    const [r1, r2] = await Promise.all([makeReq(), makeReq()]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 402]);
  });

  it("does not expose commitmentSecret parameter on remote /mcp inferenx_chat [Finding #9]", async () => {
    const { app } = setup();
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      result: { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> };
    };
    const chatTool = json.result.tools.find((t) => t.name === "inferenx_chat");
    expect(chatTool).toBeDefined();
    expect(chatTool?.inputSchema.properties).not.toHaveProperty("commitmentSecret");
    expect(chatTool?.inputSchema.properties).toHaveProperty("authSignatureHex");
  });

  it("rejects tampered request body when PoP auth signature covers a different payload [R2-9]", async () => {
    const { app, commitmentKp } = setup();
    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "USDC",
        assetContract: ALLOWED_TOKEN,
      }),
    });

    const signedBody = JSON.stringify({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "harmless prompt" }],
      stream: false,
    });
    const tamperedBody = JSON.stringify({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "tampered expensive prompt" }],
      stream: false,
    });

    const res = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({
          method: "POST",
          path: "/v1/chat/completions",
          channelId: CHANNEL_ID,
          commitmentKeypair: commitmentKp,
          body: signedBody,
        }),
      },
      body: tamperedBody,
    });
    expect(res.status).toBe(401);
  });

  it("blocks dust /settle gas-griefing below autoSettleThresholdUnits for non-operators [R2-5]", async () => {
    const { app, store, commitmentKp } = setup();
    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "USDC",
        assetContract: ALLOWED_TOKEN,
      }),
    });
    await store.compareAndSwapCommitment(CHANNEL_ID, 1n, SIG_VALID);
    await store.recordBilledUsage(CHANNEL_ID, 1n, 1, 0);

    const res = await app.request(`/v1/channels/${CHANNEL_ID}/settle`, {
      method: "POST",
      headers: signChannelAuthHeaders({
        method: "POST",
        path: `/v1/channels/${CHANNEL_ID}/settle`,
        channelId: CHANNEL_ID,
        commitmentKeypair: commitmentKp,
      }),
    });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toBe("SETTLE_THRESHOLD_NOT_MET");
  });

  it("fails closed on CORS in production when CORS_ALLOWED_ORIGINS is unset [R2-6]", async () => {
    const { store, chain } = setup();
    const baseCfg = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      DEFAULT_ASSET_CONTRACT: ALLOWED_TOKEN,
      GATEWAY_RECIPIENT_PUBLIC_KEY: Keypair.random().publicKey(),
    });
    const prodApp = createGatewayApp({
      config: { ...baseCfg, nodeEnv: "production", corsAllowedOrigins: [] },
      store,
      chain,
    });
    const res = await prodApp.request("/health", {
      method: "GET",
      headers: { origin: "https://evil.example" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).not.toBe("*");
    expect(res.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });

  it("exposes inferenx_prepare_open_channel and enforces payload-bound single-use nonce auth on /mcp", async () => {
    const { app, commitmentKp } = setup();
    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "USDC",
        assetContract: ALLOWED_TOKEN,
      }),
    });

    const listRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }> };
    };
    const prepTool = listJson.result.tools.find((t) => t.name === "inferenx_prepare_open_channel");
    expect(prepTool).toBeDefined();
    expect(prepTool?.inputSchema.properties).toHaveProperty("funderPublicKey");
    expect(prepTool?.inputSchema.properties).toHaveProperty("commitmentPublicKey");
    expect(prepTool?.inputSchema.properties).toHaveProperty("sponsored");

    const ts = String(Date.now());
    const nonce = "nonce-unique-123456";
    const model = "openai/gpt-4o-mini";
    const canonicalBody = JSON.stringify({
      channelId: CHANNEL_ID,
      model,
      prompt: "Hello world",
      systemPrompt: "",
      maxTokens: 64,
      authNonce: nonce,
    });
    const sigHeaders = signChannelAuthHeaders({
      method: "POST",
      path: "/mcp/inferenx_chat",
      channelId: CHANNEL_ID,
      commitmentKeypair: commitmentKp,
      body: canonicalBody,
      timestamp: ts,
    });
    const sigHex = sigHeaders["x-inferenx-auth-sig"]!;

    // 1. Tampered prompt MUST be rejected (body hash mismatch)
    const tamperedRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "inferenx_chat",
          arguments: {
            channelId: CHANNEL_ID,
            model,
            prompt: "Tampered prompt!",
            maxTokens: 64,
            authTimestamp: ts,
            authNonce: nonce,
            authSignatureHex: sigHex,
          },
        },
      }),
    });
    const tamperedJson = (await tamperedRes.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(tamperedJson.result.isError).toBe(true);
    expect(tamperedJson.result.content[0]?.text).toMatch(/Unauthorized/i);

    // 2. Valid signed request passes auth (reaches 402 payment required with structured guidance)
    const validRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "inferenx_chat",
          arguments: {
            channelId: CHANNEL_ID,
            model,
            prompt: "Hello world",
            maxTokens: 64,
            authTimestamp: ts,
            authNonce: nonce,
            authSignatureHex: sigHex,
          },
        },
      }),
    });
    const validJson = (await validRes.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(validJson.result.content[0]?.text).toMatch(/PAYMENT_REQUIRED/i);

    // 3. Replaying the exact same authNonce MUST be rejected
    const replayRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "inferenx_chat",
          arguments: {
            channelId: CHANNEL_ID,
            model,
            prompt: "Hello world",
            maxTokens: 64,
            authTimestamp: ts,
            authNonce: nonce,
            authSignatureHex: sigHex,
          },
        },
      }),
    });
    const replayJson = (await replayRes.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(replayJson.result.isError).toBe(true);
    expect(replayJson.result.content[0]?.text).toMatch(/replay detected/i);

    // 4. Omitting authNonce (legacy empty-body signature) MUST be rejected with explicit authNonce error
    const legacySigHeaders = signChannelAuthHeaders({
      method: "POST",
      path: "/mcp/inferenx_chat",
      channelId: CHANNEL_ID,
      commitmentKeypair: commitmentKp,
      timestamp: ts,
    });
    const noNonceRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: {
          name: "inferenx_chat",
          arguments: {
            channelId: CHANNEL_ID,
            model,
            prompt: "Hello world",
            maxTokens: 64,
            authTimestamp: ts,
            authSignatureHex: legacySigHeaders["x-inferenx-auth-sig"]!,
          },
        },
      }),
    });
    const noNonceJson = (await noNonceRes.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(noNonceJson.result.isError).toBe(true);
    expect(noNonceJson.result.content[0]?.text).toMatch(/authNonce/i);
  });

  it("enforces GET /mcp 405 (F03), MCP input validation (F14), A2A streaming=false (F15), and native tool_calls schema (F02)", async () => {
    const { app, commitmentKp } = setup();

    // F03: GET /mcp returns 405 Method Not Allowed with Allow header
    const getMcp = await app.request("/mcp", { method: "GET" });
    expect(getMcp.status).toBe(405);
    expect(getMcp.headers.get("allow")).toContain("POST");

    // F14: params: null returns JSON-RPC -32602 (NOT HTTP 500)
    const nullParamsRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/list", params: null }),
    });
    expect(nullParamsRes.status).toBe(200);
    const nullParamsJson = (await nullParamsRes.json()) as { error?: { code: number } };
    expect(nullParamsJson.error?.code).toBe(-32602);

    // F14: limit: "abc" returns explicit tool error
    const badLimitRes = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "inferenx_list_models", arguments: { limit: "abc" } },
      }),
    });
    expect(badLimitRes.status).toBe(200);
    const badLimitJson = (await badLimitRes.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(badLimitJson.result.isError).toBe(true);
    expect(badLimitJson.result.content[0]?.text).toMatch(/limit/i);

    // F15: A2A card capabilities.streaming is false
    const a2aRes = await app.request("/.well-known/agent.json", { method: "GET" });
    expect(a2aRes.status).toBe(200);
    const a2aJson = (await a2aRes.json()) as { capabilities?: { streaming?: boolean } };
    expect(a2aJson.capabilities?.streaming).toBe(false);

    // F02: Chat completions accepts tools, tool_choice, response_format, and role: "tool" without 400
    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "USDC",
        assetContract: ALLOWED_TOKEN,
      }),
    });
    const toolBody = JSON.stringify({
      model: "openai/gpt-4o-mini",
      messages: [
        { role: "user", content: "What is 2+2?" },
        { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "add", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "call_1", content: "4" },
      ],
      tools: [{ type: "function", function: { name: "add", parameters: { type: "object" } } }],
      tool_choice: "auto",
      response_format: { type: "json_object" },
      stream: false,
    });
    const toolRes = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({
          method: "POST",
          path: "/v1/chat/completions",
          channelId: CHANNEL_ID,
          commitmentKeypair: commitmentKp,
          body: toolBody,
        }),
      },
      body: toolBody,
    });
    // Should pass validation and reach 402 payment required (NOT 400 invalid schema)
    expect(toolRes.status).toBe(402);
  });
});
