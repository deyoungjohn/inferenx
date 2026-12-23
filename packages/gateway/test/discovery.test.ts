import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import { loadGatewayConfig } from "../src/config.js";
import type { ChainChannelService } from "../src/chain-channel.js";
import { InMemoryChannelStore } from "../src/store.js";
import { MockUpstreamProvider } from "../src/upstream.js";

const dummyL1: ChainChannelService = {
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

describe("Agent Discovery (/llms.txt & /.well-known/agent.json)", () => {
  it("serves machine-readable /llms.txt with network, factory contract, and model pricing", async () => {
    const gatewayKp = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      UPSTREAM_PROVIDER: "mock",
    });

    const app = createGatewayApp({
      config,
      store: new InMemoryChannelStore(),
      chain: dummyL1,
      upstream: new MockUpstreamProvider(),
    });

    const res = await app.request("http://localhost:8787/llms.txt");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    const text = await res.text();
    expect(text).toContain("# Inferenx");
    expect(text).toContain(config.channelFactoryContract);
    expect(text).toContain("/v1/chat/completions");
    expect(text).toContain("openai/gpt-4o-mini");
  });

  it("serves valid A2A Agent Card at /.well-known/agent.json", async () => {
    const gatewayKp = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      UPSTREAM_PROVIDER: "mock",
    });

    const app = createGatewayApp({
      config,
      store: new InMemoryChannelStore(),
      chain: dummyL1,
      upstream: new MockUpstreamProvider(),
    });

    const res = await app.request("http://localhost:8787/.well-known/agent.json");
    expect(res.status).toBe(200);
    const card = (await res.json()) as {
      name: string;
      payment: { protocol: string; network: string; channelFactoryContract: string };
      skills: Array<{ id: string }>;
    };
    expect(card.name).toBe("Inferenx");
    expect(card.payment.protocol).toBe("MPP");
    expect(card.payment.network).toBe("stellar:testnet");
    expect(card.payment.channelFactoryContract).toBe(config.channelFactoryContract);
    expect(card.skills.length).toBeGreaterThanOrEqual(2);
  });
});
