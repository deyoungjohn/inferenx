import { randomUUID } from "node:crypto";
import { signChannelAuthHeaders } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { Redis } from "ioredis";
import { describe, expect, it } from "vitest";
import {
  InMemoryChannelStore,
  MockUpstreamProvider,
  RedisChannelStore,
  createGatewayApp,
  estimatePromptTextTokens,
  loadGatewayConfig,
  runDisputeWatchOnce,
  runSweepOnce,
  type ChainChannelService,
  type ChannelStore,
} from "../src/index.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const CHAT = "/v1/chat/completions";
const SETTLE = `/v1/channels/${CHANNEL_ID}/settle`;
const CLOSE = `/v1/channels/${CHANNEL_ID}/close`;

/** Stands in for a real signature: valid only for the amount it names. */
const sig = (units: bigint | number) => units.toString(16).padStart(128, "0");

const stores: Array<[string, () => ChannelStore]> = [["in-memory", () => new InMemoryChannelStore()]];
// Set TEST_REDIS_URL to a disposable Redis to cover the Lua scripts as well.
if (process.env.TEST_REDIS_URL) {
  const redis = new Redis(process.env.TEST_REDIS_URL);
  stores.push([
    "redis",
    () => {
      const isolated = new RedisChannelStore(redis, "testnet");
      Object.assign(isolated, { keyPrefix: `test:${randomUUID()}` });
      return isolated;
    },
  ]);
}

async function harness(
  store: ChannelStore = new InMemoryChannelStore(),
  upstream = new MockUpstreamProvider({ chunkDelayMs: 0, promptTokens: 10, tokens: ["Hi"] }),
) {
  const gateway = Keypair.random();
  const signer = Keypair.random();
  const config = loadGatewayConfig({
    NODE_ENV: "development",
    CHAIN_NETWORK: "testnet",
    GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
    GATEWAY_SIGNER_SECRET_KEY: gateway.secret(),
    UPSTREAM_PROVIDER: "mock",
    AUTO_SETTLE_THRESHOLD_UNITS: "100",
  });
  await store.registerChannel({
    channelId: CHANNEL_ID,
    network: "testnet",
    token: ASSET_ID,
    assetCode: "XLM",
    funder: Keypair.random().publicKey(),
    recipient: gateway.publicKey(),
    commitmentKey: signer.publicKey(),
    depositedUnits: "10000000",
    withdrawnUnits: "0",
    latestCommittedUnits: "0",
    latestSignatureHex: "",
    status: "OPEN",
    refundWaitingPeriodLedgers: 10,
    closeEffectiveAtLedger: null,
    closeSends: 0,
    tokensMetered: 0,
    updatedAt: new Date().toISOString(),
  });
  const onChain = { withdrawn: 0n, closeLedger: null as number | null };
  const paid: Array<[string, bigint]> = [];
  const pay = (kind: string) => async (_id: string, units: bigint, signature: string) => {
    if (signature !== sig(units)) throw new Error("contract: bad signature");
    paid.push([kind, units]);
    onChain.withdrawn = units;
    return { txHash: "a".repeat(64), explorerUrl: "https://x/a" };
  };
  const chain: ChainChannelService = {
    getOnChainState: async () => ({
      from: gateway.publicKey(),
      to: gateway.publicKey(),
      token: ASSET_ID,
      depositedUnits: 10_000_000n,
      withdrawnUnits: onChain.withdrawn,
      balanceUnits: 10_000_000n - onChain.withdrawn,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: onChain.closeLedger,
    }),
    findDisputedChannels: async (ids) => (onChain.closeLedger === null ? [] : ids),
    verifyCommitment: async (_id, _key, units, signature) => ({
      valid: signature === sig(units),
      closeEffectiveAtLedger: null,
    }),
    settleChannel: pay("settle"),
    closeChannel: pay("close"),
  };
  const app = createGatewayApp({ config, store, chain, receiptSigner: gateway, upstream });
  const signed = (path: string, body?: string) => ({
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-inferenx-channel-id": CHANNEL_ID,
      ...signChannelAuthHeaders({
        method: "POST",
        path,
        channelId: CHANNEL_ID,
        commitmentKeypair: signer,
        body,
      }),
    },
  });
  const post = async (path: string, body?: unknown) => {
    const res = await app.request(path, signed(path, body && JSON.stringify(body)));
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };
  const commit = (...amounts: bigint[]) =>
    amounts.reduce<Promise<unknown>>(
      (prev, units) => prev.then(() => store.compareAndSwapCommitment(CHANNEL_ID, units, sig(units))),
      Promise.resolve(),
    );
  const bill = (units: bigint) => store.recordBilledUsage(CHANNEL_ID, units, 1, 1);
  return { app, chain, config, store, onChain, paid, signed, post, commit, bill };
}

const final = (units: bigint) => ({
  finalCommitmentUnits: units.toString(),
  finalCommitmentSignatureHex: sig(units),
});

describe.each(stores)("payouts (%s store)", (_name, makeStore) => {
  it("closes for exactly what is due and nothing more", async () => {
    const h = await harness(makeStore());
    await h.commit(9_000_000n);
    await h.bill(12n);
    const plain = await h.post(CLOSE);
    expect([plain.status, plain.json.error, plain.json.requiredUnits]).toEqual([
      409,
      "FINAL_COMMITMENT_REQUIRED",
      "12",
    ]);
    const tooMuch = await h.post(CLOSE, final(9_000_000n));
    expect(tooMuch.json.error).toBe("FINAL_COMMITMENT_ABOVE_BILLED");
    expect((await h.post(CLOSE, final(11n))).json.error).toBe("FINAL_COMMITMENT_BELOW_BILLED");
    expect(h.paid).toEqual([]);
    expect((await h.post(CLOSE, final(12n))).status).toBe(200);
    expect(h.paid).toEqual([["close", 12n]]);
    // Closing again is not an error, whatever is sent along.
    expect((await h.post(CLOSE, final(12n))).json.alreadyClosed).toBe(true);
    expect((await h.post(CLOSE)).json.alreadyClosed).toBe(true);
  });

  it("closes a channel whose bill passed what was signed", async () => {
    const h = await harness(makeStore());
    await h.commit(30n);
    await h.bill(72n);
    expect((await h.post(CLOSE)).json.error).toBe("UNPAID_BALANCE_REQUIRES_COMMITMENT");
    expect((await h.post(CLOSE, final(72n))).status).toBe(200);
    expect(h.paid).toEqual([["close", 72n]]);
  });

  it("settles only billed usage", async () => {
    const h = await harness(makeStore());
    await h.commit(2_000_000n);
    await h.bill(6n);
    expect((await h.post(SETTLE)).json.error).toBe("SETTLE_THRESHOLD_NOT_MET");
    await h.bill(194n);
    expect((await h.post(SETTLE)).json.requiredUnits).toBe("200");
    expect((await h.post(SETTLE, final(2_000_000n))).json.error).toBe(
      "FINAL_COMMITMENT_OUT_OF_RANGE",
    );
    expect((await h.post(SETTLE, final(200n))).json.settledDeltaUnits).toBe("200");
    expect(h.paid).toEqual([["settle", 200n]]);
  });

  it("claims disputes without a status read, with the smallest commitment that covers the bill", async () => {
    const h = await harness(makeStore());
    await h.commit(10n, 20n, 3_000_000n);
    await h.bill(15n);
    await runDisputeWatchOnce(h);
    expect(h.paid).toEqual([]);
    h.onChain.closeLedger = 100;
    expect((await runDisputeWatchOnce(h)).settledDispute).toBe(1);
    expect(h.paid).toEqual([["settle", 20n]]);
    await runDisputeWatchOnce(h);
    await runSweepOnce(h);
    expect(h.paid).toHaveLength(1);
  });

  it("forgoes a negligible shortfall instead of claiming far more than the bill", async () => {
    const h = await harness(makeStore());
    await h.commit(13n, 3_000_000n);
    await h.bill(14n);
    h.onChain.closeLedger = 100;
    await runDisputeWatchOnce(h);
    expect(h.paid).toEqual([["settle", 13n]]);
  });

  it("claims nothing for a negligible bill when only a large prepayment covers it", async () => {
    const h = await harness(makeStore());
    await h.commit(3_000_000n);
    await h.bill(55n);
    h.onChain.closeLedger = 100;
    await runDisputeWatchOnce(h);
    expect(h.paid).toEqual([]);
  });

  it("does not let an early small commitment hide a large bill", async () => {
    const h = await harness(makeStore());
    await h.commit(1n, 3_000_000n);
    await h.bill(1_400_000n);
    h.onChain.closeLedger = 100;
    await runDisputeWatchOnce(h);
    expect(h.paid).toEqual([["settle", 3_000_000n]]);
  });

  it("claims nothing in a dispute when nothing was billed", async () => {
    const h = await harness(makeStore());
    await h.commit(3_000_000n);
    h.onChain.closeLedger = 100;
    await runDisputeWatchOnce(h);
    await runSweepOnce(h);
    expect(h.paid).toEqual([]);
  });

  it("sweeps with a commitment that does not exceed the bill", async () => {
    const h = await harness(makeStore());
    await h.commit(100n, 150n);
    await h.bill(180n);
    await h.commit(5_000_000n);
    await runSweepOnce(h);
    expect(h.paid).toEqual([["settle", 150n]]);
  });

  it("runs a signed request once", async () => {
    const h = await harness(makeStore());
    await h.commit(1_000_000n);
    const request = h.signed(
      CHAT,
      JSON.stringify({ model: "openai/gpt-4o-mini", messages: [{ role: "user", content: "hi" }] }),
    );
    const statuses = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await h.app.request(CHAT, request)).status);
    expect(statuses).toEqual([200, 401, 401]);
  });
});

describe("chat requests", () => {
  it("honours max_completion_tokens and forwards sampling fields", async () => {
    const seen: any[] = [];
    const upstream = new MockUpstreamProvider({ chunkDelayMs: 0, tokens: Array(50).fill("x ") });
    const run = upstream.streamChatCompletion.bind(upstream);
    upstream.streamChatCompletion = (req, signal) => {
      seen.push(req);
      return run(req, signal);
    };
    const h = await harness(new InMemoryChannelStore(), upstream);
    await h.commit(1_000_000n);
    const { json } = await h.post(CHAT, {
      model: "openai/gpt-4o-mini",
      max_completion_tokens: 5,
      stop: ["END"],
      messages: [{ role: "user", content: "hi" }],
    });
    expect(json.usage.completion_tokens).toBe(5);
    expect([seen[0].maxTokens, seen[0].sampling.stop]).toEqual([5, ["END"]]);
  });

  it("answers an upstream failure with JSON", async () => {
    const upstream = new MockUpstreamProvider();
    upstream.streamChatCompletion = async function* () {
      throw new Error("OpenRouter upstream error (500): secret detail");
    };
    const h = await harness(new InMemoryChannelStore(), upstream);
    await h.commit(1_000_000n);
    const { status, json } = await h.post(CHAT, {
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "hi" }],
    });
    expect([status, json.error]).toEqual([502, "UPSTREAM_ERROR"]);
    expect(JSON.stringify(json)).not.toContain("secret");
  });
});

describe("prompt estimate", () => {
  // Token counts are the highest of the o200k, cl100k and Llama 3 tokenizers.
  it.each([
    ["Chinese", "你好世界我们来聊一聊关于茶叶的历史和文化吧龘靐齉".repeat(30), 1020],
    ["emoji", "🍵🫖🧋🪷".repeat(120), 1440],
    ["symbols", "∮∯⨌⟁⟒⍟⌬⏣".repeat(80), 1600],
    ["spaced digits", "8 3 9 1 0 4 ".repeat(100), 1200],
    ["Hindi", "मुझे चाय के इतिहास के बारे में बताइए ".repeat(20), 701],
    ["Amharic", "ስለ ሻይ ታሪክ ንገረኝ ".repeat(20), 661],
  ])("covers %s", (_name, text, tokens) => {
    expect(estimatePromptTextTokens(text)).toBeGreaterThanOrEqual(tokens * 0.95);
    expect(estimatePromptTextTokens(text)).toBeLessThan(tokens * 2);
  });

  it("stays close for plain English", () => {
    const text = "Explain how a payment channel works in two short paragraphs. ".repeat(50);
    expect(estimatePromptTextTokens(text) / (text.length / 4)).toBeLessThan(1.3);
  });
});

describe("a caller that disconnects", () => {
  it.each([true, false])("stops the model and pays only for what it wrote (stream: %s)", async (stream) => {
    const upstream = new MockUpstreamProvider({ chunkDelayMs: 5, tokens: Array(2000).fill("x ") });
    const h = await harness(new InMemoryChannelStore(), upstream);
    await h.commit(9_000_000n);
    const caller = new AbortController();
    const request = h.signed(
      CHAT,
      JSON.stringify({
        model: "openai/gpt-4o-mini",
        stream,
        max_tokens: 2000,
        messages: [{ role: "user", content: "hi" }],
      }),
    );
    const answer = (async () => h.app.request(CHAT, { ...request, signal: caller.signal }))();
    await new Promise((r) => setTimeout(r, 100));
    if (stream) await (await answer).body!.cancel();
    else caller.abort();
    await new Promise((r) => setTimeout(r, 50));
    const rec = (await h.store.getChannel(CHANNEL_ID))!;
    expect(rec.reservedUnits).toBe("0");
    expect(Number(rec.billedUnits)).toBeGreaterThan(0);
    expect(Number(rec.billedUnits)).toBeLessThan(400);
  });
});
