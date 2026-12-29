import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import { loadGatewayConfig } from "../src/config.js";
import type { ChainChannelService } from "../src/chain-channel.js";
import { ModelCatalog } from "../src/models.js";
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

  it("lists only the models that it answers with: Testnet leaves out paid ones", async () => {
    const pricing = { prompt: "0.00000015", completion: "0.0000006" };
    const list = async (network: "mainnet" | "testnet") => {
      const app = createGatewayApp({
        config: loadGatewayConfig({
          NODE_ENV: "development",
          CHAIN_NETWORK: network,
          GATEWAY_RECIPIENT_PUBLIC_KEY: Keypair.random().publicKey(),
          OPENROUTER_API_KEY: "test",
        }),
        store: new InMemoryChannelStore(),
        chain: dummyL1,
        upstream: new MockUpstreamProvider(),
        modelCatalog: new ModelCatalog({
          enableLiveOpenRouter: true,
          fetchImpl: async () => Response.json({ data: [{ id: "a/paid", pricing }, { id: "a/open:free", pricing: { prompt: "0", completion: "0" } }] }),
        }),
      });
      const { data } = (await (await app.request("/v1/models")).json()) as { data: Array<{ id: string }> };
      return data.map((m) => m.id).sort();
    };
    expect(await list("testnet")).toEqual(["a/open:free"]);
    expect(await list("mainnet")).toEqual(["a/open:free", "a/paid"]);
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

  it("serves canonical /.well-known/agent-card.json, /.well-known/mpp.json, and live POST /a2a JSON-RPC", async () => {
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

    const cardRes = await app.request("http://localhost:8787/.well-known/agent-card.json");
    expect(cardRes.status).toBe(200);
    const card = (await cardRes.json()) as { protocolVersion: string; a2aEndpoint: string };
    expect(card.protocolVersion).toBe("0.3.0");
    expect(card.a2aEndpoint).toBe("http://localhost:8787/a2a");

    const mppRes = await app.request("http://localhost:8787/.well-known/mpp.json");
    expect(mppRes.status).toBe(200);
    const mpp = (await mppRes.json()) as { protocol: string; acceptedAssets: unknown[] };
    expect(mpp.protocol).toBe("MPP");
    expect(mpp.acceptedAssets.length).toBeGreaterThanOrEqual(1);

    const a2aRes = await app.request("http://localhost:8787/a2a", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "message/send",
        params: {
          message: {
            role: "user",
            parts: [{ kind: "text", text: "What models and pricing do you offer?" }],
          },
        },
      }),
    });
    expect(a2aRes.status).toBe(200);
    const rpc = (await a2aRes.json()) as {
      result: { status: { state: string }; artifacts: Array<{ parts: Array<{ kind: string; text?: string }> }> };
    };
    expect(rpc.result.status.state).toBe("completed");
    expect(rpc.result.artifacts[0].parts[0].text).toContain("Inferenx Gateway");
  });
});
