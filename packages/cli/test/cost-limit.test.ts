import {
  InMemoryChannelStore,
  MockUpstreamProvider,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
  type UpstreamProvider,
} from "@inferenx/gateway";
import { CostLimitError, InferenxClient } from "@inferenx/sdk-client";
import { signChannelAuthHeaders, type CostLimitNotice } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { startInferenxProxy } from "../src/proxy.js";

const CHANNEL_ID = "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const GATEWAY = "http://inferenx.local";
const MODEL = "anthropic/claude-sonnet-4";
const LONG_ANSWER = Array.from({ length: 400 }, (_, i) => `t${i} `);

/** A real gateway in this process, whose model writes 400 tokens unless told to stop sooner. */
async function harness(
  upstream: UpstreamProvider = new MockUpstreamProvider({ chunkDelayMs: 0, tokens: LONG_ANSWER }),
) {
  const gateway = Keypair.random();
  const commitment = Keypair.random();
  const store = new InMemoryChannelStore();
  const tx = { txHash: "a".repeat(64), explorerUrl: "https://x/a" };
  const chain: ChainChannelService = {
    getOnChainState: async () => ({
      from: Keypair.random().publicKey(),
      to: gateway.publicKey(),
      token: ASSET_ID,
      depositedUnits: 50_000_000n,
      withdrawnUnits: 0n,
      balanceUnits: 50_000_000n,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
    }),
    verifyCommitment: async () => ({ valid: true, closeEffectiveAtLedger: null }),
    settleChannel: async () => tx,
    closeChannel: async () => tx,
  };
  const app = createGatewayApp({
    config: loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
      GATEWAY_SIGNER_SECRET_KEY: gateway.secret(),
      UPSTREAM_PROVIDER: "mock",
    }),
    store,
    chain,
    upstream,
    receiptSigner: gateway,
    metering: { checkpointIntervalTokens: 16, checkpointDeadlineMs: 1500, graceTokens: 2 },
  });
  const newClient = (maxCostUnitsPerRequest?: bigint) =>
    new InferenxClient({
      gatewayUrl: GATEWAY,
      network: "testnet",
      maxCostUnitsPerRequest,
      commitmentSigner: async () => "cc".repeat(64),
      fetchImpl: async (input, init) => app.request(String(input).replace(GATEWAY, ""), init),
    });
  const client = newClient();
  await client.registerChannel({
    channelId: CHANNEL_ID,
    commitmentKey: commitment.publicKey(),
    assetCode: "XLM",
  });
  const channel = { channelId: CHANNEL_ID, commitmentKeypair: commitment };
  const ask = (maxCostUnitsPerRequest?: bigint, from = client) =>
    from.chatCompletionsStream({
      ...channel,
      model: MODEL,
      maxTokens: 1000,
      messages: [{ role: "user", content: "hi" }],
      maxCostUnitsPerRequest,
    });
  const ledger = async () => {
    const record = await store.getChannel(CHANNEL_ID);
    return {
      signed: BigInt(record?.latestCommittedUnits ?? "0"),
      billed: BigInt(record?.billedUnits ?? "0"),
      reserved: BigInt(record?.reservedUnits ?? "0"),
    };
  };
  const giveCredit = (units: bigint) => store.compareAndSwapCommitment(CHANNEL_ID, units, "cc".repeat(64));
  return { app, client, newClient, channel, commitment, ask, ledger, giveCredit };
}

const requestBody = (extra: Record<string, unknown> = {}) => ({
  model: MODEL,
  max_tokens: 1000,
  messages: [{ role: "user", content: "hi" }],
  ...extra,
});

describe("per-request cost limit", () => {
  it("never stops an answer when no limit is set", async () => {
    const { ask } = await harness();
    const full = await ask();
    expect([full.finishReason, full.costLimit]).toEqual(["stop", null]);
  });

  it("stops within the limit even when plenty of signed credit is left, and says why", async () => {
    const { ask, ledger, giveCredit } = await harness();
    await giveCredit(1_000_000n);

    const cut = await ask(20_000n);
    expect(cut.finishReason).toBe("cost_limit");
    expect(cut.content.length).toBeGreaterThan(0);
    expect(cut.costLimit).toMatchObject({
      code: "COST_LIMIT_REACHED",
      maxCostUnits: "20000",
      costUnits: cut.receipt?.costUnits,
    });
    expect(cut.costLimit?.message).toMatch(/cost limit of 20000 units.*not an error/);
    expect(cut.costLimit?.options.map((o) => o.action)).toEqual([
      "raise_limit",
      "continue",
      "use_cheaper_model",
    ]);
    const cost = BigInt(cut.receipt!.costUnits);
    expect(cost).toBeGreaterThan(15_000n);
    expect(cost).toBeLessThanOrEqual(20_000n);
    expect(await ledger()).toEqual({ signed: 1_000_000n, billed: cost, reserved: 0n });

    // Following the first option gives the whole answer.
    const raised = BigInt(cut.costLimit!.options[0]!.maxCostUnits!);
    const full = await ask(raised);
    expect([full.finishReason, full.costLimit]).toEqual(["stop", null]);
  });

  it("pays checkpoints up to the limit without tripping the client's own cap", async () => {
    const { ask, ledger } = await harness();
    const cut = await ask(20_000n);
    expect(cut.finishReason).toBe("cost_limit");
    expect(cut.checkpoints.length).toBeGreaterThan(0);
    expect((await ledger()).signed).toBeLessThanOrEqual(20_000n);
  });

  it("lets parallel limited requests share a channel", async () => {
    const { ask, ledger } = await harness();
    const answers = await Promise.all(Array.from({ length: 5 }, () => ask(20_000n)));
    expect(answers.map((a) => a.finishReason)).toEqual(Array(5).fill("cost_limit"));
    expect((await ledger()).billed).toBeLessThanOrEqual(100_000n);
  });

  it("refuses a limit that cannot cover a short answer, without signing or billing", async () => {
    const { ask, ledger } = await harness();
    const error = await ask(1n).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(CostLimitError);
    const { notice, message } = error as CostLimitError;
    expect(notice).toMatchObject({ code: "COST_LIMIT_TOO_LOW", costUnits: "0" });
    expect(message).toMatch(/Nothing was billed[\s\S]*Options:\n- Send the request again/);
    expect(await ledger()).toEqual({ signed: 0n, billed: 0n, reserved: 0n });
  });

  it("uses the client-wide default, which one request can override", async () => {
    const { newClient, ask } = await harness();
    const limited = newClient(20_000n);
    expect((await ask(undefined, limited)).finishReason).toBe("cost_limit");
    expect((await ask(5_000_000n, limited)).finishReason).toBe("stop");
    await expect(ask(0n, limited)).rejects.toThrow(/greater than zero/);
  });

  it("stops a provider that ignores the token limit", async () => {
    class Runaway extends MockUpstreamProvider {
      override async *streamChatCompletion(
        ...[req, signal]: Parameters<MockUpstreamProvider["streamChatCompletion"]>
      ): ReturnType<MockUpstreamProvider["streamChatCompletion"]> {
        yield* super.streamChatCompletion({ ...req, maxTokens: undefined }, signal);
      }
    }
    const { ask, ledger } = await harness(new Runaway({ chunkDelayMs: 0, tokens: LONG_ANSWER }));
    const cut = await ask(10_000n);
    expect(cut.finishReason).toBe("cost_limit");
    expect(cut.content.trim().split(" ").length).toBeLessThan(LONG_ANSWER.length);
    const { billed, reserved } = await ledger();
    expect([billed, reserved]).toEqual([BigInt(cut.receipt!.costUnits), 0n]);
  });

  it("never bills above the limit when a prompt turns out larger than estimated", async () => {
    for (const stream of [true, false]) {
      const { ask, client, channel, ledger } = await harness(
        new MockUpstreamProvider({ chunkDelayMs: 0, promptTokens: 5000, tokens: ["Hello"] }),
      );
      if (stream) {
        const answer = await ask(20_000n);
        expect([answer.finishReason, answer.costLimit]).toEqual(["stop", null]);
        expect(answer.receipt!.costUnits).toBe("20000");
      } else {
        const res = await client.createMeteredFetch({ ...channel, maxCostUnitsPerRequest: 20_000n })(
          `${GATEWAY}/v1/chat/completions`,
          { method: "POST", body: JSON.stringify(requestBody({})) },
        );
        expect(res.status).toBe(200);
      }
      expect((await ledger()).billed).toBe(20_000n);
    }
  });

  it("covers metered fetch: streaming, plain JSON and refusals", async () => {
    const { client, channel } = await harness();
    const notices: CostLimitNotice[] = [];
    const metered = (limit?: bigint) =>
      client.createMeteredFetch({
        ...channel,
        maxCostUnitsPerRequest: limit,
        onCostLimit: (notice) => notices.push(notice),
      });
    const post = async (limit: bigint | undefined, extra: Record<string, unknown>) => {
      const res = await metered(limit)(`${GATEWAY}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestBody(extra)),
      });
      return { status: res.status, text: await res.text() };
    };

    expect((await post(20_000n, { stream: true })).text).toContain('"finish_reason":"cost_limit"');
    const json = JSON.parse((await post(undefined, { max_cost_units: "20000" })).text);
    expect(json.choices[0].finish_reason).toBe("cost_limit");
    expect(json.inferenx_cost_limit.code).toBe("COST_LIMIT_REACHED");
    const refused = await post(1n, { max_cost_units: "20000" });
    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text).error).toMatchObject({
      code: "COST_LIMIT_TOO_LOW",
      message: expect.stringContaining("Options:"),
    });
    expect(notices.map((n) => n.code)).toEqual([
      "COST_LIMIT_REACHED",
      "COST_LIMIT_REACHED",
      "COST_LIMIT_TOO_LOW",
    ]);
  });

  it("refuses an image that costs more than the limit", async () => {
    const { client, channel, ledger } = await harness();
    const image = client.generateImage({
      ...channel,
      model: "google/gemini-3.1-flash-lite-image",
      prompt: "a cat",
      maxCostUnitsPerRequest: 1n,
    });
    await expect(image).rejects.toThrow(/this image costs \d+ units, above/);
    expect((await ledger()).billed).toBe(0n);
  });

  it("logs the reason in the local proxy and passes it on", async () => {
    const { client, channel } = await harness();
    let logs = "";
    const proxy = await startInferenxProxy({
      client,
      gatewayUrl: GATEWAY,
      network: "testnet",
      ...channel,
      assetCode: "XLM",
      host: "127.0.0.1",
      port: 0,
      apiKey: "local",
      maxCostUnitsPerRequest: 20_000n,
      log: (line) => {
        logs += line;
      },
    });
    try {
      const res = await fetch(`${proxy.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer local" },
        body: JSON.stringify(requestBody({ stream: true })),
      });
      expect(await res.text()).toContain('"code":"COST_LIMIT_REACHED"');
      expect(logs).toContain("[cost limit] Stopped early");
    } finally {
      await proxy.close();
    }
  });

  it("explains itself to hosted MCP agents", async () => {
    const { app, commitment, giveCredit } = await harness();
    await giveCredit(1_000_000n);
    const call = async (maxCostUnits: string) => {
      const args = {
        channelId: CHANNEL_ID,
        model: MODEL,
        prompt: "hi",
        systemPrompt: "",
        maxTokens: 1000,
        maxCostUnits,
        authNonce: `nonce-cost-limit-${maxCostUnits}`,
      };
      const timestamp = String(Date.now());
      const auth = signChannelAuthHeaders({
        method: "POST",
        path: "/mcp/inferenx_chat",
        channelId: CHANNEL_ID,
        commitmentKeypair: commitment,
        body: JSON.stringify(args),
        timestamp,
      });
      const res = await app.request("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "inferenx_chat",
            arguments: {
              ...args,
              authTimestamp: timestamp,
              authSignatureHex: auth["x-inferenx-auth-sig"],
            },
          },
        }),
      });
      const { result } = (await res.json()) as {
        result: {
          isError?: boolean;
          content: Array<{ text: string }>;
          structuredContent: Record<string, unknown>;
        };
      };
      return { ...result, text: result.content[0]!.text };
    };

    const cut = await call("20000");
    expect(cut.isError ?? false).toBe(false);
    expect(cut.text).toMatch(/t0 [\s\S]*\*\*Cost limit\*\*\nStopped early[\s\S]*Options:/);
    expect(cut.structuredContent.costLimit).toMatchObject({ code: "COST_LIMIT_REACHED" });

    const refused = await call("1");
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/Nothing was billed/);
  });
});
