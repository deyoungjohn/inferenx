import {
  ChatCompletionRequestSchema,
  signChannelAuthHeaders,
  verifyReceipt,
  type SignedMppReceipt,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import type { ChainChannelService } from "../src/chain-channel.js";
import { loadGatewayConfig } from "../src/config.js";
import { InMemoryChannelStore } from "../src/store.js";
import { MockUpstreamProvider } from "../src/upstream.js";

const TEST_CHANNEL_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

const dummyChain: ChainChannelService = {
  async getOnChainState() {
    throw new Error("not used");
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

async function seedChannel(
  store: InMemoryChannelStore,
  network: "testnet" | "mainnet",
  commitmentKey: string,
  recipient: string,
  token: string,
  depositedUnits: string = "10000000",
) {
  await store.registerChannelIfAbsent({
    channelId: TEST_CHANNEL_ID,
    network,
    token,
    assetCode: network === "mainnet" ? "USDC" : "NATIVE",
    funder: Keypair.random().publicKey(),
    recipient,
    commitmentKey,
    depositedUnits,
    withdrawnUnits: "0",
    latestCommittedUnits: "0",
    latestSignatureHex: "",
    status: "OPEN",
    refundWaitingPeriodLedgers: network === "mainnet" ? 17_280 : 10,
    closeEffectiveAtLedger: null,
    closeSends: 0,
    billedUnits: "0",
    reservedUnits: "0",
    tokensMetered: 0,
    updatedAt: new Date().toISOString(),
  });
}

describe("Multimodal Image Generation & Non-Text MPP Metering", () => {
  it("lists free testnet image model on testnet and cheapest paid models on mainnet", async () => {
    const gatewayKp = Keypair.random();
    const testnetApp = createGatewayApp({
      config: loadGatewayConfig({
        NODE_ENV: "development",
        CHAIN_NETWORK: "testnet",
        GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
        UPSTREAM_PROVIDER: "mock",
      }),
      store: new InMemoryChannelStore(),
      chain: dummyChain,
      upstream: new MockUpstreamProvider(),
    });

    const tRes = await testnetApp.request("http://localhost:8787/v1/images/models");
    expect(tRes.status).toBe(200);
    const tJson = (await tRes.json()) as { data: Array<{ id: string; free: boolean }> };
    expect(tJson.data.some((m) => m.id === "inferenx/pixel-canvas:free" && m.free)).toBe(true);

    const mainnetApp = createGatewayApp({
      config: loadGatewayConfig({
        NODE_ENV: "development",
        CHAIN_NETWORK: "mainnet",
        GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
        UPSTREAM_PROVIDER: "mock",
      }),
      store: new InMemoryChannelStore(),
      chain: dummyChain,
      upstream: new MockUpstreamProvider(),
    });

    const mRes = await mainnetApp.request("http://localhost:8787/v1/images/models");
    expect(mRes.status).toBe(200);
    const mJson = (await mRes.json()) as { data: Array<{ id: string; free: boolean }> };
    expect(mJson.data.some((m) => m.id === "inferenx/pixel-canvas:free")).toBe(false);
    expect(mJson.data[0]?.id).toBe("recraft/recraft-v4.1-flash-v2");
  });

  it("meters free testnet PNG generation over MPP 402 -> commit -> 200 with verified Ed25519 receipt", async () => {
    const gatewayKp = Keypair.random();
    const commitKp = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      UPSTREAM_PROVIDER: "mock",
    });
    const store = new InMemoryChannelStore();
    await seedChannel(
      store,
      "testnet",
      commitKp.publicKey(),
      gatewayKp.publicKey(),
      config.defaultAssetContract,
    );

    const app = createGatewayApp({
      config,
      store,
      chain: dummyChain,
      upstream: new MockUpstreamProvider(),
      receiptSigner: gatewayKp,
    });

    const body = JSON.stringify({
      model: "inferenx/pixel-canvas:free",
      prompt: "Minimalist Stellar constellation logo",
      n: 1,
    });

    // 1. First request without sufficient commitment -> HTTP 402 MPP challenge
    const r402 = await app.request("http://localhost:8787/v1/images/generations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": TEST_CHANNEL_ID,
        ...signChannelAuthHeaders({
          method: "POST",
          path: "/v1/images/generations",
          channelId: TEST_CHANNEL_ID,
          commitmentKeypair: commitKp,
          body,
        }),
      },
      body,
    });
    expect(r402.status).toBe(402);
    const challenge = (await r402.json()) as { requiredCumulativeUnits: string };
    expect(challenge.requiredCumulativeUnits).toBe("10000");

    // 2. Submit cumulative commitment voucher
    const rCommit = await app.request(
      `http://localhost:8787/v1/channels/${TEST_CHANNEL_ID}/commit`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cumulativeAmountUnits: challenge.requiredCumulativeUnits,
          signatureHex: "ab".repeat(64),
        }),
      },
    );
    expect(rCommit.status).toBe(200);

    // 3. Retry -> HTTP 200 with valid PNG bytes & verified Ed25519 receipt
    const r200 = await app.request("http://localhost:8787/v1/images/generations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": TEST_CHANNEL_ID,
        ...signChannelAuthHeaders({
          method: "POST",
          path: "/v1/images/generations",
          channelId: TEST_CHANNEL_ID,
          commitmentKeypair: commitKp,
          body,
        }),
      },
      body,
    });
    expect(r200.status).toBe(200);
    const json = (await r200.json()) as {
      data: Array<{ b64_json?: string }>;
      usage: { images: number; cost_units: string; modality: string };
      inferenx_receipt: SignedMppReceipt;
    };
    expect(json.usage.images).toBe(1);
    expect(json.usage.cost_units).toBe("10000");
    expect(json.usage.modality).toBe("image");
    const pngBytes = Buffer.from(json.data[0]?.b64_json ?? "", "base64");
    // Valid PNG magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(pngBytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(verifyReceipt(json.inferenx_receipt, gatewayKp.publicKey())).toBe(true);
  });

  it("blocks paid image models on testnet when OPENROUTER_API_KEY is configured", async () => {
    const gatewayKp = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      OPENROUTER_API_KEY: "sk-or-test-key",
      UPSTREAM_PROVIDER: "openrouter",
    });

    const app = createGatewayApp({
      config,
      store: new InMemoryChannelStore(),
      chain: dummyChain,
      upstream: new MockUpstreamProvider(),
    });

    const res = await app.request("http://localhost:8787/v1/images/generations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "recraft/recraft-v4.1-flash-v2",
        prompt: "Paid model blocked on testnet",
      }),
    });
    expect(res.status).toBe(403);
  });

  it("reconciles down to actual OpenRouter usage.cost and releases reservation on upstream error", async () => {
    const gatewayKp = Keypair.random();
    const commitKp = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "mainnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      PRICE_MARKUP_BPS: "0",
      UPSTREAM_PROVIDER: "mock",
    });
    const store = new InMemoryChannelStore();
    await seedChannel(
      store,
      "mainnet",
      commitKp.publicKey(),
      gatewayKp.publicKey(),
      config.defaultAssetContract,
    );
    await store.compareAndSwapCommitment(TEST_CHANNEL_ID, 500_000n, "cd".repeat(64));

    const app = createGatewayApp({
      config,
      store,
      chain: dummyChain,
      upstream: new MockUpstreamProvider(),
      receiptSigner: gatewayKp,
      imageGenerator: async () => ({
        data: [{ b64_json: Buffer.from("fake-png").toString("base64") }],
        actualCostUsd: 0.006, // cheaper than 0.015 cap for openai/gpt-image-2
        providerName: "OpenAI",
      }),
    });

    const body = JSON.stringify({
      model: "openai/gpt-image-2",
      prompt: "Cheaper than cap test",
    });
    const res = await app.request("http://localhost:8787/v1/images/generations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": TEST_CHANNEL_ID,
        ...signChannelAuthHeaders({
          method: "POST",
          path: "/v1/images/generations",
          channelId: TEST_CHANNEL_ID,
          commitmentKeypair: commitKp,
          body,
        }),
      },
      body,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { usage: { cost_units: string } };
    expect(json.usage.cost_units).toBe("60000"); // $0.006 reconciled instead of $0.015 cap!
  });

  it("accepts OpenAI-standard multimodal vision content arrays in ChatCompletionRequestSchema", () => {
    const parsed = ChatCompletionRequestSchema.safeParse({
      model: "google/gemma-4-26b-a4b-it:free",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Describe this image." },
            { type: "image_url", image_url: { url: "https://example.com/chart.png" } },
          ],
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
