import { signChannelAuthHeaders,
  verifyReceipt, type MppCheckpointEvent, type SignedMppReceipt } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import { loadGatewayConfig } from "../src/config.js";
import type { ChainChannelService } from "../src/chain-channel.js";
import { describeUpstreamFailure } from "../src/free-answers.js";
import { InMemoryChannelStore } from "../src/store.js";
import { MockUpstreamProvider } from "../src/upstream.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function makeMockL1(
  gatewayPublicKey: string,
  funderPublicKey: string,
): ChainChannelService {
  return {
    async getOnChainState() {
      return {
        from: funderPublicKey,
        to: gatewayPublicKey,
        token: ASSET_ID,
        depositedUnits: 10_000_000n,
        withdrawnUnits: 0n,
        balanceUnits: 10_000_000n,
        refundWaitingPeriodLedgers: 10,
        closeEffectiveAtLedger: null,
      };
    },
    async verifyCommitment() {
      return { valid: true, closeEffectiveAtLedger: null };
    },
    async settleChannel() {
      return { txHash: "a".repeat(64), explorerUrl: "https://stellar.expert/explorer/testnet/tx/a" };
    },
    async closeChannel() {
      return { txHash: "b".repeat(64), explorerUrl: "https://stellar.expert/explorer/testnet/tx/b" };
    },
  };
}

interface ParsedSseResult {
  content: string;
  finishReasons: string[];
  checkpoints: MppCheckpointEvent[];
  receipt: SignedMppReceipt | null;
}

async function consumeSseResponse(
  res: Response,
  onCheckpoint?: (cp: MppCheckpointEvent) => Promise<void>,
): Promise<ParsedSseResult> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";
  let content = "";
  const finishReasons: string[] = [];
  const checkpoints: MppCheckpointEvent[] = [];
  let receipt: SignedMppReceipt | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line === "") {
        currentEvent = "message";
        continue;
      }
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
        continue;
      }
      if (line.startsWith("data:")) {
        const dataStr = line.slice(5).trim();
        if (dataStr === "[DONE]") continue;
        const parsed = JSON.parse(dataStr) as Record<string, unknown>;

        if (currentEvent === "mpp_checkpoint") {
          const cp = parsed as unknown as MppCheckpointEvent;
          checkpoints.push(cp);
          if (onCheckpoint) {
            await onCheckpoint(cp);
          }
        } else if (currentEvent === "mpp_receipt") {
          receipt = parsed as unknown as SignedMppReceipt;
        } else {
          const choices = parsed.choices as
            | Array<{ delta?: { content?: string }; finish_reason?: string | null }>
            | undefined;
          const first = choices?.[0];
          if (first?.delta?.content) content += first.delta.content;
          if (first?.finish_reason) finishReasons.push(first.finish_reason);
        }
      }
    }
  }

  return { content, finishReasons, checkpoints, receipt };
}

describe("Mode A SSE checkpoint metering & Mode B HTTP 402 flow", () => {
  it("streams Mode A with mid-stream mpp_checkpoint commits and verifies signed mpp_receipt", async () => {
    const gatewayKp = Keypair.random();
    const funderKp = Keypair.random();
    const commitmentKp = Keypair.random();

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      GATEWAY_SIGNER_SECRET_KEY: gatewayKp.secret(),
      UPSTREAM_PROVIDER: "mock",
    });

    const store = new InMemoryChannelStore();
    const chain = makeMockL1(gatewayKp.publicKey(), funderKp.publicKey());
    const upstream = new MockUpstreamProvider({
      chunkDelayMs: 1,
      promptTokens: 20,
    });

    const app = createGatewayApp({
      config,
      store,
      chain,
      upstream,
      receiptSigner: gatewayKp,
      metering: {
        checkpointIntervalTokens: 4,
        checkpointDeadlineMs: 1500,
        graceTokens: 2,
      },
    });

    // Register channel
    const reg = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "NATIVE",
      }),
    });
    expect(reg.status).toBe(201);

    // First attempt without commitment returns 402 with exact requiredCumulativeUnits
    const body1 = JSON.stringify({
      model: "anthropic/claude-sonnet-4",
      messages: [{ role: "user", content: "Explain L1 MPP channels" }],
      stream: true,
    });
    const firstAttempt = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({ method: "POST", path: "/v1/chat/completions", channelId: CHANNEL_ID, commitmentKeypair: commitmentKp, body: body1 }),
        "x-mpp-mode": "stream-checkpoint",
      },
      body: body1,
    });
    expect(firstAttempt.status).toBe(402);
    expect(firstAttempt.headers.get("www-authenticate")).toContain("Payment");
    const challenge = (await firstAttempt.json()) as { requiredCumulativeUnits: string };

    // Commit exact initial window amount
    const initCommit = await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cumulativeAmountUnits: challenge.requiredCumulativeUnits,
        signatureHex: "ab".repeat(64),
      }),
    });
    expect(initCommit.status).toBe(200);

    // Stream Mode A and auto-commit on every mpp_checkpoint
    const streamRes = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({ method: "POST", path: "/v1/chat/completions", channelId: CHANNEL_ID, commitmentKeypair: commitmentKp, body: body1 }),
        "x-mpp-mode": "stream-checkpoint",
      },
      body: body1,
    });
    expect(streamRes.status).toBe(200);

    const parsed = await consumeSseResponse(streamRes, async (cp) => {
      const res = await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cumulativeAmountUnits: cp.requiredCumulativeUnits,
          signatureHex: "cd".repeat(64),
        }),
      });
      expect(res.status).toBe(200);
    });

    expect(parsed.checkpoints.length).toBeGreaterThanOrEqual(2);
    expect(parsed.content).toContain("Inferenx meters every streamed token");
    expect(parsed.finishReasons).toContain("stop");
    expect(parsed.receipt).not.toBeNull();
    expect(verifyReceipt(parsed.receipt!, gatewayKp.publicKey())).toBe(true);
    expect(parsed.receipt!.completionTokens).toBe(16);
  });

  it("aborts upstream stream with finish_reason=payment_required when client misses checkpoint", async () => {
    const gatewayKp = Keypair.random();
    const funderKp = Keypair.random();
    const commitmentKp = Keypair.random();

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      GATEWAY_SIGNER_SECRET_KEY: gatewayKp.secret(),
      UPSTREAM_PROVIDER: "mock",
    });

    const store = new InMemoryChannelStore();
    const app = createGatewayApp({
      config,
      store,
      chain: makeMockL1(gatewayKp.publicKey(), funderKp.publicKey()),
      upstream: new MockUpstreamProvider({ chunkDelayMs: 1, promptTokens: 20 }),
      receiptSigner: gatewayKp,
      metering: {
        checkpointIntervalTokens: 4,
        checkpointDeadlineMs: 80,
        graceTokens: 2,
      },
    });

    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "NATIVE",
      }),
    });

    // Authorize only the first window
    const body2 = JSON.stringify({
      model: "anthropic/claude-sonnet-4",
      messages: [{ role: "user", content: "Hello" }],
      stream: true,
    });
    const c402 = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({ method: "POST", path: "/v1/chat/completions", channelId: CHANNEL_ID, commitmentKeypair: commitmentKp, body: body2 }),
        "x-mpp-mode": "stream-checkpoint",
      },
      body: body2,
    });
    const { requiredCumulativeUnits } = (await c402.json()) as {
      requiredCumulativeUnits: string;
    };

    await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cumulativeAmountUnits: requiredCumulativeUnits,
        signatureHex: "11".repeat(64),
      }),
    });

    // Do NOT commit on checkpoint -> stream must abort cleanly
    const streamRes = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({ method: "POST", path: "/v1/chat/completions", channelId: CHANNEL_ID, commitmentKeypair: commitmentKp, body: body2 }),
        "x-mpp-mode": "stream-checkpoint",
      },
      body: body2,
    });

    const parsed = await consumeSseResponse(streamRes);
    expect(parsed.checkpoints.length).toBe(1);
    expect(parsed.finishReasons).toContain("payment_required");
    expect(parsed.receipt).not.toBeNull();
    expect(parsed.receipt!.completionTokens).toBe(4);
    expect(verifyReceipt(parsed.receipt!, gatewayKp.publicKey())).toBe(true);
  });

  it("rolls forward unused prepaid credit into Turn 2 without requiring a new commitment", async () => {
    const gatewayKp = Keypair.random();
    const funderKp = Keypair.random();
    const commitmentKp = Keypair.random();

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      GATEWAY_SIGNER_SECRET_KEY: gatewayKp.secret(),
      UPSTREAM_PROVIDER: "mock",
    });

    const store = new InMemoryChannelStore();
    const app = createGatewayApp({
      config,
      store,
      chain: makeMockL1(gatewayKp.publicKey(), funderKp.publicKey()),
      upstream: new MockUpstreamProvider({ chunkDelayMs: 0, promptTokens: 10 }),
      receiptSigner: gatewayKp,
    });

    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "NATIVE",
      }),
    });

    // Commit a generous 10,000 units buffer once
    await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cumulativeAmountUnits: "10000",
        signatureHex: "22".repeat(64),
      }),
    });

    // Turn 1 (non-streaming Mode B)
    const turn1Body = JSON.stringify({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Turn 1" }],
      stream: false,
      max_tokens: 16,
    });
    const turn1 = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({ method: "POST", path: "/v1/chat/completions", channelId: CHANNEL_ID, commitmentKeypair: commitmentKp, body: turn1Body }),
      },
      body: turn1Body,
    });
    expect(turn1.status).toBe(200);
    const t1Json = (await turn1.json()) as { inferenx_receipt: SignedMppReceipt };
    expect(verifyReceipt(t1Json.inferenx_receipt, gatewayKp.publicKey())).toBe(true);

    // Turn 2 succeeds immediately with zero new commitment thanks to roll-forward credit
    const turn2Body = JSON.stringify({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Turn 2" }],
      stream: false,
      max_tokens: 16,
    });
    const turn2 = await app.request("/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        ...signChannelAuthHeaders({ method: "POST", path: "/v1/chat/completions", channelId: CHANNEL_ID, commitmentKeypair: commitmentKp, body: turn2Body }),
      },
      body: turn2Body,
    });
    expect(turn2.status).toBe(200);
    const t2Json = (await turn2.json()) as { inferenx_receipt: SignedMppReceipt };
    expect(verifyReceipt(t2Json.inferenx_receipt, gatewayKp.publicKey())).toBe(true);

    const ch = await store.getChannel(CHANNEL_ID);
    const expectedBilled =
      BigInt(t1Json.inferenx_receipt.costUnits) + BigInt(t2Json.inferenx_receipt.costUnits);
    expect(ch?.billedUnits).toBe(expectedBilled.toString());
  });
});

describe("describeUpstreamFailure", () => {
  const body = (limit: string) => new Error(`OpenRouter upstream error (429): {"error":{"message":"Rate limit exceeded: ${limit}. ","code":429}}`);

  it("tells the daily and the per-minute limit of the gateway's account apart from a busy provider", () => {
    const daily = describeUpstreamFailure(body("free-models-per-day"));
    expect(daily).toMatchObject({ status: 503, retryable: false, message: expect.stringContaining("00:00 UTC") });
    expect(daily.retryAfterSeconds).toBeGreaterThan(0);
    expect(daily.retryAfterSeconds).toBeLessThanOrEqual(86_400);
    expect(describeUpstreamFailure(body("free-models-per-min")).message).toContain("per minute");
    expect(describeUpstreamFailure(new Error("OpenRouter upstream error (429): busy")).message).toContain("temporarily rate-limited");
  });
});
