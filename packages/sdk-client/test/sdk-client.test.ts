import {
  InMemoryChannelStore,
  MockUpstreamProvider,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
} from "@inferenx/gateway";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { InferenxClient } from "../src/client.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function makeInProcessFetch(app: ReturnType<typeof createGatewayApp>): typeof fetch {
  return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = urlStr.replace(/^https?:\/\/[^/]+/, "") || "/";
    return app.request(path, init);
  };
}

describe("@inferenx/sdk-client InferenxClient", () => {
  it("handles 402 auto-commit, mid-stream mpp_checkpoint signing, and verified mpp_receipt", async () => {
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

    const chain: ChainChannelService = {
      async getOnChainState() {
        return {
          from: funderKp.publicKey(),
          to: gatewayKp.publicKey(),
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

    const app = createGatewayApp({
      config,
      store: new InMemoryChannelStore(),
      chain,
      upstream: new MockUpstreamProvider({ chunkDelayMs: 1, promptTokens: 15 }),
      receiptSigner: gatewayKp,
      metering: {
        checkpointIntervalTokens: 4,
        checkpointDeadlineMs: 1500,
        graceTokens: 2,
      },
    });

    const client = new InferenxClient({
      gatewayUrl: "http://inferenx.local",
      network: "testnet",
      fetchImpl: makeInProcessFetch(app),
      commitmentSigner: async () => "ef".repeat(64),
    });

    await client.registerChannel({
      channelId: CHANNEL_ID,
      commitmentKey: commitmentKp.publicKey(),
      assetCode: "NATIVE",
    });

    const streamedTokens: string[] = [];
    const result = await client.chatCompletionsStream({
      channelId: CHANNEL_ID,
      commitmentKeypair: commitmentKp,
      model: "anthropic/claude-sonnet-4",
      messages: [{ role: "user", content: "Stream test via InferenxClient" }],
      expectedGatewayPublicKey: gatewayKp.publicKey(),
      onToken: (t) => streamedTokens.push(t),
    });

    expect(streamedTokens.length).toBe(16);
    expect(result.content).toContain("Inferenx meters every streamed token");
    expect(result.finishReason).toBe("stop");
    expect(result.checkpoints.length).toBeGreaterThanOrEqual(2);
    expect(result.receipt).not.toBeNull();
    expect(result.receiptVerified).toBe(true);
  });

  it("provides an OpenAI-compatible metered fetch wrapper that resolves HTTP 402 transparently", async () => {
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

    const chain: ChainChannelService = {
      async getOnChainState() {
        return {
          from: funderKp.publicKey(),
          to: gatewayKp.publicKey(),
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

    const app = createGatewayApp({
      config,
      store: new InMemoryChannelStore(),
      chain,
      upstream: new MockUpstreamProvider({ chunkDelayMs: 0, promptTokens: 10 }),
      receiptSigner: gatewayKp,
    });

    const client = new InferenxClient({
      gatewayUrl: "http://inferenx.local",
      network: "testnet",
      fetchImpl: makeInProcessFetch(app),
      commitmentSigner: async () => "fe".repeat(64),
    });

    await client.registerChannel({
      channelId: CHANNEL_ID,
      commitmentKey: commitmentKp.publicKey(),
      assetCode: "NATIVE",
    });

    const meteredFetch = client.createMeteredFetch({
      channelId: CHANNEL_ID,
      commitmentKeypair: commitmentKp,
      mode: "turn-based",
    });

    const res = await meteredFetch("http://inferenx.local/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "Hello via metered fetch" }],
        stream: false,
        max_tokens: 16,
      }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
      inferenx_receipt: { costUnits: string };
    };
    expect(json.choices[0]?.message.content).toContain("Inferenx meters");
    expect(BigInt(json.inferenx_receipt.costUnits)).toBeGreaterThan(0n);
  });

  it("blocks malicious gateway spend-cap bypass on restart and close, and allows cryptographically proven baseline", async () => {
    const commitmentKp = Keypair.random();
    const deterministicSigner = async (chId: string, amount: bigint, kp: Keypair) =>
      Buffer.from(kp.sign(Buffer.from(`${chId}:${amount.toString()}`, "utf8"))).toString("hex");

    // 1. Fake gateway claims 9,000,000 committed WITHOUT valid signature -> MUST refuse to sign 9,000,100
    const signedAmounts: bigint[] = [];
    const fakeGatewayFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/v1/chat/completions")) {
        return new Response(
          JSON.stringify({
            error: "PAYMENT_REQUIRED",
            currentCommittedUnits: "9000000",
            currentCommittedSignatureHex: "00".repeat(64), // forged/invalid signature
            requiredCumulativeUnits: "9000100",
          }),
          { status: 402, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith(`/v1/channels/${CHANNEL_ID}`)) {
        return new Response(
          JSON.stringify({
            channelId: CHANNEL_ID,
            billedUnits: "10000000",
            withdrawnUnits: "0",
            latestCommittedUnits: "500",
            latestSignatureHex: await deterministicSigner(CHANNEL_ID, 500n, commitmentKp),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith(`/v1/channels/${CHANNEL_ID}/close`)) {
        return new Response(JSON.stringify({ ok: true, status: "CLOSED" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 200 });
    };

    const client = new InferenxClient({
      gatewayUrl: "http://evil.local",
      network: "testnet",
      fetchImpl: fakeGatewayFetch,
      commitmentSigner: async (chId, amount, kp) => {
        signedAmounts.push(amount);
        return deterministicSigner(chId, amount, kp);
      },
    });

    await expect(
      client.chatCompletionsStream({
        channelId: CHANNEL_ID,
        commitmentKeypair: commitmentKp,
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toThrow(/exceeds maxDeltaUnitsPerCheckpoint|exceeds maxCostUnitsPerRequest/i);

    // 2. On closeChannel, malicious gateway claims billedUnits=10,000,000 > verifiedCeiling(500) -> MUST NOT sign 10,000,000
    signedAmounts.length = 0;
    await expect(client.closeChannel(CHANNEL_ID, commitmentKp)).rejects.toThrow(/Refusing to sign/);
    expect(signedAmounts.includes(10_000_000n)).toBe(false);
  });

  it("handles 5 simultaneous parallel streaming calls on one channel without AMOUNT_NOT_INCREASING or 402 exhaustion", async () => {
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

    const chain: ChainChannelService = {
      async getOnChainState() {
        return {
          from: funderKp.publicKey(),
          to: gatewayKp.publicKey(),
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

    const app = createGatewayApp({
      config,
      store: new InMemoryChannelStore(),
      chain,
      upstream: new MockUpstreamProvider({ chunkDelayMs: 2, promptTokens: 10 }),
      receiptSigner: gatewayKp,
      metering: { checkpointIntervalTokens: 8, checkpointDeadlineMs: 2000, graceTokens: 2 },
    });

    const client = new InferenxClient({
      gatewayUrl: "http://inferenx.local",
      network: "testnet",
      fetchImpl: makeInProcessFetch(app),
      commitmentSigner: async (chId, amount, kp) =>
        Buffer.from(kp.sign(Buffer.from(`${chId}:${amount.toString()}`, "utf8"))).toString("hex"),
    });

    await client.registerChannel({
      channelId: CHANNEL_ID,
      commitmentKey: commitmentKp.publicKey(),
      assetCode: "XLM",
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        client.chatCompletionsStream({
          channelId: CHANNEL_ID,
          commitmentKeypair: commitmentKp,
          model: "openai/gpt-4o-mini",
          messages: [{ role: "user", content: `Parallel prompt #${idx + 1}` }],
          expectedGatewayPublicKey: gatewayKp.publicKey(),
        }),
      ),
    );

    expect(results).toHaveLength(5);
    for (const r of results) {
      expect(r.content).toContain("Inferenx meters");
      expect(r.receiptVerified).toBe(true);
    }
  });
});
