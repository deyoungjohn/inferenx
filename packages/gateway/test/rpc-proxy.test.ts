import { Account, Contract, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import type { ChainChannelService } from "../src/chain-channel.js";
import { TESTNET_DEFAULTS, loadGatewayConfig } from "../src/config.js";
import { InMemoryChannelStore } from "../src/store.js";
import { MockUpstreamProvider } from "../src/upstream.js";

const SECRET_PAID_RPC = "https://rpc.private-provider.example/v1/secret-api-key-987654321";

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

function makeApp(envOverrides: Record<string, string | undefined> = {}, rpcProxyFetch?: typeof fetch) {
  const gatewayKp = Keypair.random();
  const config = loadGatewayConfig({
    NODE_ENV: "development",
    CHAIN_NETWORK: "testnet",
    GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
    UPSTREAM_PROVIDER: "mock",
    ...envOverrides,
  });
  return createGatewayApp({
    config,
    store: new InMemoryChannelStore(),
    chain: dummyChain,
    upstream: new MockUpstreamProvider(),
    rpcProxyFetch,
  });
}

describe("Restricted Paid RPC Fallback Proxy (POST /v1/rpc)", () => {
  it("returns 503 when PAID_RPC_URL is not configured and reports rpcProxyAvailable=false on /health", async () => {
    const app = makeApp();
    const healthRes = await app.request("http://localhost:8787/health");
    const health = (await healthRes.json()) as { rpcProxyAvailable: boolean };
    expect(health.rpcProxyAvailable).toBe(false);

    const res = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("RPC_PROXY_UNAVAILABLE");
  });

  it("never leaks PAID_RPC_URL on /health, /llms.txt, /.well-known/agent.json, or upstream errors", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error(`connect ECONNREFUSED ${SECRET_PAID_RPC}`);
    };
    const app = makeApp({ PAID_RPC_URL: SECRET_PAID_RPC }, failingFetch);

    const healthRes = await app.request("http://localhost:8787/health");
    const healthText = await healthRes.text();
    expect(healthText).not.toContain("secret-api-key-987654321");
    expect(healthText).not.toContain("private-provider.example");
    expect((JSON.parse(healthText) as { rpcProxyAvailable: boolean }).rpcProxyAvailable).toBe(true);

    const llmsText = await (await app.request("http://localhost:8787/llms.txt")).text();
    expect(llmsText).not.toContain("secret-api-key-987654321");

    const agentJson = await (await app.request("http://localhost:8787/.well-known/agent.json")).text();
    expect(agentJson).not.toContain("secret-api-key-987654321");

    const rpcRes = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
    });
    expect(rpcRes.status).toBe(502);
    const rpcText = await rpcRes.text();
    expect(rpcText).not.toContain("secret-api-key-987654321");
    expect(rpcText).not.toContain("private-provider.example");
  });

  it("forwards allowlisted methods and blocks disallowed methods and batch arrays", async () => {
    let forwardedUrl = "";
    let forwardedMethod = "";
    const mockFetch: typeof fetch = async (input, init) => {
      forwardedUrl = String(input);
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      forwardedMethod = parsed.method ?? "";
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { sequence: 12345 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const app = makeApp({ PAID_RPC_URL: SECRET_PAID_RPC }, mockFetch);

    const okRes = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
    });
    expect(okRes.status).toBe(200);
    expect(forwardedUrl).toBe(SECRET_PAID_RPC);
    expect(forwardedMethod).toBe("getLatestLedger");

    const blockedRes = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "getEvents", params: {} }),
    });
    expect(blockedRes.status).toBe(403);
    expect(((await blockedRes.json()) as { error: string }).error).toBe("RPC_METHOD_NOT_ALLOWED");

    const batchRes = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "getHealth" }]),
    });
    expect(batchRes.status).toBe(400);
    expect(((await batchRes.json()) as { error: string }).error).toBe("RPC_BATCH_NOT_ALLOWED");
  });

  it("rejects oversized RPC payloads above 64 KB", async () => {
    const app = makeApp({ PAID_RPC_URL: SECRET_PAID_RPC });
    const huge = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "simulateTransaction",
      params: { transaction: "A".repeat(70 * 1024) },
    });
    const res = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: huge,
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { error: string }).error).toBe("RPC_PAYLOAD_TOO_LARGE");
  });

  it("enforces separate read RPM, stricter sendTransaction RPM, and daily quota cap", async () => {
    const okFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "healthy" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const app = makeApp(
      {
        PAID_RPC_URL: SECRET_PAID_RPC,
        RPC_PROXY_READ_RPM: "2",
        RPC_PROXY_SEND_RPM: "1",
        RPC_PROXY_DAILY_CAP: "100",
      },
      okFetch,
    );

    const sampleKp = Keypair.random();
    const factoryTx = new TransactionBuilder(new Account(sampleKp.publicKey(), "1"), {
      fee: "100",
      networkPassphrase: TESTNET_DEFAULTS.networkPassphrase,
    })
      .addOperation(new Contract(TESTNET_DEFAULTS.channelFactoryContract).call("open"))
      .setTimeout(60)
      .build();
    const factoryTxXdr = factoryTx.toXDR();

    const postRpc = (method: string, params?: Record<string, unknown>) =>
      app.request("http://localhost:8787/v1/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }),
      });

    // 2 reads allowed, 3rd rate-limited
    expect((await postRpc("getHealth")).status).toBe(200);
    expect((await postRpc("getLatestLedger")).status).toBe(200);
    const readLimited = await postRpc("getHealth");
    expect(readLimited.status).toBe(429);
    expect(readLimited.headers.get("retry-after")).toBeTruthy();
    expect(((await readLimited.json()) as { error: string }).error).toBe("RPC_RATE_LIMITED");

    // sendTransaction has its own stricter bucket (1 allowed, 2nd rate-limited)
    expect((await postRpc("sendTransaction", { transaction: factoryTxXdr })).status).toBe(200);
    const sendLimited = await postRpc("sendTransaction", { transaction: factoryTxXdr });
    expect(sendLimited.status).toBe(429);
    expect(((await sendLimited.json()) as { error: string }).error).toBe("RPC_RATE_LIMITED");

    // Global daily quota cap test
    const capApp = makeApp(
      {
        PAID_RPC_URL: SECRET_PAID_RPC,
        RPC_PROXY_READ_RPM: "10",
        RPC_PROXY_DAILY_CAP: "2",
      },
      okFetch,
    );
    const postCap = () =>
      capApp.request("http://localhost:8787/v1/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      });
    expect((await postCap()).status).toBe(200);
    expect((await postCap()).status).toBe(200);
    const capRes = await postCap();
    expect(capRes.status).toBe(429);
    expect(((await capRes.json()) as { error: string }).error).toBe("RPC_DAILY_QUOTA_EXCEEDED");
  });
});
