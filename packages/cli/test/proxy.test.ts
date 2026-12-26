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
import { startInferenxProxy } from "../src/proxy.js";
import { defaultSessionPath } from "../src/session.js";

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

describe("cross-platform session path resolution", () => {
  it("resolves OS-native config paths and env overrides without hardcoding ~/.inferenx", () => {
    expect(
      defaultSessionPath({
        env: { INFERENX_SESSION_FILE: "/custom/dir/my-session.json" },
        platform: "linux",
        homeDir: "/home/alice",
        exists: () => false,
      }),
    ).toBe("/custom/dir/my-session.json");

    expect(
      defaultSessionPath({
        env: { INFERENX_CONFIG_DIR: "/opt/inferenx" },
        platform: "linux",
        homeDir: "/home/alice",
        exists: () => false,
      }),
    ).toBe("/opt/inferenx/session.json");

    expect(
      defaultSessionPath({
        env: { XDG_CONFIG_HOME: "/home/alice/.xdg" },
        platform: "linux",
        homeDir: "/home/alice",
        exists: () => false,
      }),
    ).toBe("/home/alice/.xdg/inferenx/session.json");

    expect(
      defaultSessionPath({
        env: {},
        platform: "darwin",
        homeDir: "/Users/alice",
        exists: () => false,
      }),
    ).toBe("/Users/alice/Library/Application Support/inferenx/session.json");

    expect(
      defaultSessionPath({
        env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming" },
        platform: "win32",
        homeDir: "C:\\Users\\alice",
        exists: () => false,
      }),
    ).toContain("inferenx");

    // Falls back seamlessly when a legacy ~/.inferenx/session.json already exists
    expect(
      defaultSessionPath({
        env: {},
        platform: "linux",
        homeDir: "/home/alice",
        exists: (p) => p === "/home/alice/.inferenx/session.json",
      }),
    ).toBe("/home/alice/.inferenx/session.json");
  });
});

describe("inferenx proxy (local OpenAI-compatible shim)", () => {
  async function createTestHarness() {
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
      upstream: new MockUpstreamProvider({ chunkDelayMs: 1, promptTokens: 10 }),
      receiptSigner: gatewayKp,
      metering: { checkpointIntervalTokens: 4, checkpointDeadlineMs: 1500, graceTokens: 2 },
    });

    const client = new InferenxClient({
      gatewayUrl: "http://inferenx.local",
      network: "testnet",
      fetchImpl: makeInProcessFetch(app),
      commitmentSigner: async () => "cc".repeat(64),
    });

    await client.registerChannel({
      channelId: CHANNEL_ID,
      commitmentKey: commitmentKp.publicKey(),
      assetCode: "XLM",
    });

    return { client, commitmentKp };
  }

  it("refuses non-loopback host binding unless allowRemote is explicitly true", async () => {
    const { client, commitmentKp } = await createTestHarness();
    await expect(
      startInferenxProxy({
        client,
        gatewayUrl: "http://inferenx.local",
        network: "testnet",
        channelId: CHANNEL_ID,
        assetCode: "XLM",
        commitmentKeypair: commitmentKp,
        host: "0.0.0.0",
        port: 0,
        allowRemote: true,
      }),
    ).rejects.toThrow(/--api-key/i);

    await expect(
      startInferenxProxy({
        client,
        gatewayUrl: "http://inferenx.local",
        network: "testnet",
        channelId: CHANNEL_ID,
        assetCode: "XLM",
        commitmentKeypair: commitmentKp,
        host: "0.0.0.0",
        port: 0,
      }),
    ).rejects.toThrow(/non-loopback/);
  });

  it("bridges standard OpenAI streaming & non-streaming requests over MPP channels and strips mpp_* SSE events", async () => {
    const { client, commitmentKp } = await createTestHarness();
    let logs = "";
    const proxy = await startInferenxProxy({
      client,
      gatewayUrl: "http://inferenx.local",
      network: "testnet",
      channelId: CHANNEL_ID,
      assetCode: "XLM",
      commitmentKeypair: commitmentKp,
      host: "127.0.0.1",
      port: 0,
      apiKey: "local-dev-token",
      log: (line) => {
        logs += line;
      },
    });

    try {
      // 1. Health check works without bearer token
      const healthRes = await fetch(`${proxy.baseUrl}/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as { status: string; authRequired?: boolean; channelId?: string };
      expect(health.status).toBe("ok");
      expect(health.authRequired).toBe(true);
      expect(health.channelId).toBeUndefined();
      expect(healthRes.headers.get("access-control-allow-origin")).toBeNull();

      // 2. Rejects missing/wrong local API key when apiKey is configured
      const unauthRes = await fetch(`${proxy.baseUrl}/v1/models`);
      expect(unauthRes.status).toBe(401);

      // 3. Proxies GET /v1/models with valid bearer token
      const modelsRes = await fetch(`${proxy.baseUrl}/v1/models`, {
        headers: { Authorization: "Bearer local-dev-token" },
      });
      expect(modelsRes.status).toBe(200);
      const modelsJson = (await modelsRes.json()) as { data: Array<{ id: string }> };
      expect(modelsJson.data.some((m) => m.id === "openai/gpt-4o-mini")).toBe(true);

      // 4. Streaming OpenAI chat completion: auto-signs 402 + mid-stream mpp_checkpoint, strips mpp_* events
      const streamRes = await fetch(`${proxy.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer local-dev-token",
        },
        body: JSON.stringify({
          model: "anthropic/claude-sonnet-4",
          stream: true,
          messages: [{ role: "user", content: "Hello from Cursor" }],
        }),
      });
      expect(streamRes.status).toBe(200);
      expect(streamRes.headers.get("content-type")).toContain("text/event-stream");
      const sseBody = await streamRes.text();
      expect(sseBody).toContain("chat.completion.chunk");
      expect(sseBody).toContain("data: [DONE]");
      // Internal MPP events must be stripped by default for strict OpenAI clients
      expect(sseBody).not.toContain("event: mpp_checkpoint");
      expect(sseBody).not.toContain("event: mpp_receipt");
      // Proxy stderr logs show mid-stream checkpoint signing + receipt verification
      expect(logs).toContain("[mpp_checkpoint]");
      expect(logs).toContain("[mpp_receipt]");

      // 5. Non-streaming OpenAI chat completion
      const nonStreamRes = await fetch(`${proxy.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer local-dev-token",
        },
        body: JSON.stringify({
          model: "openai/gpt-4o-mini",
          stream: false,
          messages: [{ role: "user", content: "One-shot check" }],
        }),
      });
      expect(nonStreamRes.status).toBe(200);
      const nonStreamJson = (await nonStreamRes.json()) as {
        object: string;
        choices: Array<{ message: { content: string } }>;
      };
      expect(nonStreamJson.object).toBe("chat.completion");
      expect(nonStreamJson.choices[0]?.message.content.length).toBeGreaterThan(0);
    } finally {
      await proxy.close();
    }
  });
});
