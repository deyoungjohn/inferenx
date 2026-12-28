import {
  InMemoryChannelStore,
  MockUpstreamProvider,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
} from "@inferenx/gateway";
import { InferenxClient } from "@inferenx/sdk-client";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createInferenxMcpServer } from "../src/server.js";

const CHANNEL_ID = "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function makeInProcessFetch(app: ReturnType<typeof createGatewayApp>): typeof fetch {
  return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = urlStr.replace(/^https?:\/\/[^/]+/, "") || "/";
    return app.request(path, init);
  };
}

describe("@inferenx/mcp-server 6-tool suite", () => {
  it("lists models, streams metered chat with checkpoints, inspects status, and closes channel", async () => {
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
      upstream: new MockUpstreamProvider({
        chunkDelayMs: 1,
        promptTokens: 12,
        tokens: ["Inferenx ", "meters ", "every ", "streamed ", "token.", ...Array(40).fill(" More")],
      }),
      receiptSigner: gatewayKp,
      metering: { checkpointIntervalTokens: 4, checkpointDeadlineMs: 1500, graceTokens: 2 },
    });

    const client = new InferenxClient({
      gatewayUrl: "http://inferenx.local",
      network: "testnet",
      fetchImpl: makeInProcessFetch(app),
      commitmentSigner: async () => "aa".repeat(64),
    });

    await client.registerChannel({
      channelId: CHANNEL_ID,
      commitmentKey: commitmentKp.publicKey(),
      assetCode: "NATIVE",
    });

    const { handlers } = createInferenxMcpServer({
      client,
      network: "testnet",
      defaultChannelId: CHANNEL_ID,
      defaultCommitmentSecret: commitmentKp.secret(),
      defaultFunderSecret: funderKp.secret(),
    });

    // 1. inferenx_list_models
    const modelsRes = await handlers.listModels({ limit: 5 });
    const listed = (modelsRes.models as Array<{ id: string }>).map((m) => m.id);
    expect(listed).toContain("openai/gpt-4o-mini");
    expect(listed).toContain("anthropic/claude-sonnet-4");

    // 2. inferenx_chat
    const chatRes = await handlers.chat({
      prompt: "Explain pay-per-token inference",
      model: "anthropic/claude-sonnet-4",
    });
    expect(String(chatRes.content)).toContain("Inferenx meters every streamed token");
    expect(chatRes.receiptVerified).toBe(true);
    expect(Number(chatRes.checkpointsCount)).toBeGreaterThanOrEqual(2);

    // A cost limit that stops the answer is explained in the result.
    const limited = await handlers.chat({
      prompt: "Explain pay-per-token inference",
      model: "anthropic/claude-sonnet-4",
      maxCostUnits: "6000",
    });
    expect(limited.finishReason).toBe("cost_limit");
    expect(limited.warning).toMatch(/Stopped early[\s\S]*Options:/);
    expect(limited.costLimit).toMatchObject({ code: "COST_LIMIT_REACHED", maxCostUnits: "6000" });

    // 3. inferenx_channel_status
    const statusRes = await handlers.channelStatus({});
    expect(statusRes.channelId).toBe(CHANNEL_ID);
    expect(statusRes.status).toBe("OPEN");

    // 4. inferenx_close_channel
    const closeRes = await handlers.closeChannel({});
    expect(closeRes.ok).toBe(true);
    expect(closeRes.status).toBe("CLOSED");
    expect(closeRes.txHash).toBe("b".repeat(64));
  });
});
