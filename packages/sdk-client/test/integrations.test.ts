import {
  InMemoryChannelStore,
  MockUpstreamProvider,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
} from "@inferenx/gateway";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  InferenxClient,
  createInferenxAgentPlugin,
  createInferenxOpenAICompatibleOptions,
  createInferenxProvider,
} from "../src/index.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function makeInProcessFetch(app: ReturnType<typeof createGatewayApp>): typeof fetch {
  return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = urlStr.replace(/^https?:\/\/[^/]+/, "") || "/";
    return app.request(path, init);
  };
}

function createHarness() {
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
    upstream: new MockUpstreamProvider({ chunkDelayMs: 1, promptTokens: 12 }),
    receiptSigner: gatewayKp,
    metering: {
      checkpointIntervalTokens: 4,
      checkpointDeadlineMs: 1500,
      graceTokens: 2,
    },
  });

  const client = new InferenxClient({
    gatewayUrl: "http://127.0.0.1:8787",
    network: "testnet",
    fetchImpl: makeInProcessFetch(app),
    commitmentSigner: async () => "ef".repeat(64),
  });

  return { client, commitmentKp };
}

describe("@inferenx/sdk-client external integrations", () => {
  it("builds Vercel AI SDK / OpenAI-compatible options that auto-sign PoP & 402 commitments", async () => {
    const { client, commitmentKp } = createHarness();
    await client.registerChannel({
      channelId: CHANNEL_ID,
      commitmentKey: commitmentKp.publicKey(),
      assetCode: "XLM",
    });

    const opts = createInferenxOpenAICompatibleOptions({
      gatewayUrl: "http://127.0.0.1:8787",
      network: "testnet",
      channelId: CHANNEL_ID,
      commitmentKeypair: commitmentKp.secret(),
      client,
    });

    expect(opts.name).toBe("inferenx");
    expect(opts.baseURL).toBe("http://127.0.0.1:8787/v1");
    expect(opts.apiKey).toBe("inferenx-mpp-channel");

    const provider = createInferenxProvider(
      (received) => ({
        baseURL: received.baseURL,
        call: (body: Record<string, unknown>) =>
          received.fetch(`${received.baseURL}/chat/completions`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
      }),
      {
        gatewayUrl: "http://127.0.0.1:8787",
        network: "testnet",
        channelId: CHANNEL_ID,
        commitmentKeypair: commitmentKp,
        client,
      },
    );

    const res = await provider.call({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hello from Vercel AI SDK" }],
      stream: false,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    expect(json.choices?.[0]?.message?.content?.length ?? 0).toBeGreaterThan(0);
  });

  it("exposes ElizaOS-compatible actions and generic agent tools for chat, status, and close", async () => {
    const { client, commitmentKp } = createHarness();
    await client.registerChannel({
      channelId: CHANNEL_ID,
      commitmentKey: commitmentKp.publicKey(),
      assetCode: "XLM",
    });

    const plugin = createInferenxAgentPlugin({
      gatewayUrl: "http://127.0.0.1:8787",
      network: "testnet",
      channelId: CHANNEL_ID,
      commitmentSecret: commitmentKp.secret(),
      defaultModel: "openai/gpt-4o-mini",
      client,
    });

    expect(plugin.name).toBe("@inferenx/agent-plugin");
    expect(plugin.actions.map((a) => a.name)).toEqual([
      "INFERENX_OPEN_CHANNEL",
      "INFERENX_CHAT",
      "INFERENX_GENERATE_IMAGE",
      "INFERENX_CHANNEL_STATUS",
      "INFERENX_CLOSE_CHANNEL",
    ]);
    expect(plugin.tools).toHaveLength(5);

    const statusTool = plugin.tools.find((t) => t.name === "INFERENX_CHANNEL_STATUS")!;
    const status = await statusTool.execute({});
    expect(status.channelId).toBe(CHANNEL_ID);

    const chatAction = plugin.actions.find((a) => a.name === "INFERENX_CHAT")!;
    expect(await chatAction.validate()).toBe(true);
    const chatRes = await chatAction.handler({ prompt: "Summarize Stellar payment channels" });
    expect(chatRes.success).toBe(true);
    expect(chatRes.text.length).toBeGreaterThan(0);
    expect(chatRes.data?.receiptVerified).toBe(true);

    // The way ElizaOS calls it: (runtime, message, state, options, callback)
    const replies: unknown[] = [];
    const message = { content: { text: "Say hello", source: "discord" } };
    const viaEliza = await chatAction.handler({}, message, undefined, {}, async (r: unknown) => {
      replies.push(r);
    });
    expect(viaEliza.success).toBe(true);
    expect(replies).toEqual([{ text: viaEliza.text, actions: ["INFERENX_CHAT"] }]);
    const wrongModel = await chatAction.handler({}, message, undefined, {
      parameters: { model: "no/such-model" },
    });
    expect(wrongModel.text).toContain("MODEL_NOT_FOUND");

    const closeAction = plugin.actions.find((a) => a.name === "INFERENX_CLOSE_CHANNEL")!;
    const closeRes = await closeAction.handler({});
    expect(closeRes.success).toBe(true);
    expect(closeRes.data?.txHash).toBe("b".repeat(64));

    // Deposit cap guardrail (MAIN-HIGH-2): LLM cannot drain parent funderSecret with an unbounded deposit
    const cappedPlugin = createInferenxAgentPlugin({
      gatewayUrl: "http://127.0.0.1:8787",
      network: "testnet",
      funderSecret: Keypair.random().secret(),
      maxDepositUnits: 10_000_000n, // 1.00 XLM ceiling
      client,
    });
    const openTool = cappedPlugin.tools.find((t) => t.name === "INFERENX_OPEN_CHANNEL")!;
    await expect(openTool.execute({ deposit: "500", assetCode: "XLM" })).rejects.toThrow(
      /maxDepositUnits/i,
    );
  });
});
