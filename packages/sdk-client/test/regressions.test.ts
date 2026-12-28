import { InMemoryChannelStore, MockUpstreamProvider, createGatewayApp, loadGatewayConfig, type ChainChannelService } from "@inferenx/gateway";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { InferenxClient } from "../src/client.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sign = async (ch: string, a: bigint, kp: Keypair) => Buffer.from(kp.sign(Buffer.from(`${ch}:${a}`))).toString("hex");

type Call = { client: InferenxClient; kp: Keypair; index: number };
type Caller = (call: Call) => Promise<string>;

const viaStreamApi = (model: string): Caller => async ({ client, kp, index }) => {
  const r = await client.chatCompletionsStream({ channelId: CHANNEL_ID, commitmentKeypair: kp, model, maxTokens: 300 + 100 * index, messages: [{ role: "user", content: `#${index}` }] });
  return r.finishReason;
};
const viaMeteredFetch = (model: string): Caller => async ({ client, kp, index }) => {
  const metered = client.createMeteredFetch({ channelId: CHANNEL_ID, commitmentKeypair: kp });
  const res = await metered("http://inferenx.local/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model, stream: true, max_tokens: 300 + 100 * index, messages: [{ role: "user", content: `#${index}` }] }) });
  const text = await res.text();
  if (!res.ok) return `status ${res.status}`;
  if (text.includes("mpp_")) return "leaked an mpp_ event";
  return /"finish_reason":"(\w+)"/.exec(text)?.[1] ?? "no finish reason";
};

async function parallel(sharedClient: boolean, call: Caller = viaStreamApi("openai/gpt-4o-mini"), calls = 5) {
  const gw = Keypair.random(), funder = Keypair.random(), kp = Keypair.random();
  const chain: ChainChannelService = {
    async getOnChainState() {
      return { from: funder.publicKey(), to: gw.publicKey(), token: ASSET_ID, depositedUnits: 10_000_000n, withdrawnUnits: 0n, balanceUnits: 10_000_000n, refundWaitingPeriodLedgers: 10, closeEffectiveAtLedger: null };
    },
    async verifyCommitment() { await sleep(40); return { valid: true, closeEffectiveAtLedger: null }; },
    async settleChannel() { return { txHash: "a".repeat(64), explorerUrl: "https://x/a" }; },
    async closeChannel() { return { txHash: "b".repeat(64), explorerUrl: "https://x/b" }; },
  };
  const app = createGatewayApp({
    config: loadGatewayConfig({ NODE_ENV: "development", CHAIN_NETWORK: "testnet", GATEWAY_RECIPIENT_PUBLIC_KEY: gw.publicKey(), GATEWAY_SIGNER_SECRET_KEY: gw.secret(), UPSTREAM_PROVIDER: "mock", RATE_LIMIT_MAX_PER_MINUTE: "100000" }),
    store: new InMemoryChannelStore(), chain, receiptSigner: gw,
    upstream: new MockUpstreamProvider({ chunkDelayMs: 1, promptTokens: 20, tokens: Array.from({ length: 400 }, (_, i) => `t${i} `) }),
    metering: { checkpointIntervalTokens: 64, checkpointDeadlineMs: 12000, graceTokens: 16 }, // production defaults
  });
  const mk = () => new InferenxClient({
    gatewayUrl: "http://inferenx.local", network: "testnet", commitmentSigner: sign,
    fetchImpl: async (input, init) => { await sleep(20 + Math.random() * 60); return app.request(String(input).replace(/^https?:\/\/[^/]+/, ""), init); },
  });
  const first = mk();
  await first.registerChannel({ channelId: CHANNEL_ID, commitmentKey: kp.publicKey(), assetCode: "XLM" });
  return Promise.all(Array.from({ length: calls }, async (_, i) => {
    try {
      return await call({ client: sharedClient ? first : mk(), kp, index: i });
    } catch (e) { return `threw: ${(e as Error).message.slice(0, 220)}`; }
  }));
}
const okReason = (r: string) => r === "stop" || r === "length";

const callers: Array<[string, Caller]> = [
  ["stream API", viaStreamApi("openai/gpt-4o-mini")],
  ["metered fetch", viaMeteredFetch("openai/gpt-4o-mini")],
  ["stream API, expensive model", viaStreamApi("anthropic/claude-sonnet-4")],
  ["metered fetch, expensive model", viaMeteredFetch("anthropic/claude-sonnet-4")],
];

describe.each(callers)("parallel calls under realistic latency: %s", (_name, caller) => {
  it.each([["one signer", true], ["separate signers", false]] as const)("%s: every call completes", async (_signers, shared) => {
    const all: string[] = [];
    for (let k = 0; k < 2; k++) all.push(...(await parallel(shared, caller)));
    expect(all.filter((r) => !okReason(r)).join("\n")).toBe("");
  }, 60_000);
});

it("ten separate signers on an expensive model stay within their default caps", async () => {
  const all = await parallel(false, viaStreamApi("anthropic/claude-sonnet-4"), 10);
  expect(all.filter((r) => !okReason(r)).join("\n")).toBe("");
}, 60_000);

describe("signer never trusts gateway-reported totals", () => {
  const J = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s });
  async function attack(commitReply: Response, second: "chat" | "close") {
    const kp = Keypair.random(); const sent: bigint[] = []; let n = 0; let lie = false;
    const c = new InferenxClient({ gatewayUrl: "http://evil", network: "testnet", commitmentSigner: sign, fetchImpl: async (u, i) => {
      const url = String(u), b = i?.body ? JSON.parse(String(i.body)) : {};
      if (url.endsWith("/commit")) { sent.push(BigInt(b.cumulativeAmountUnits)); return commitReply.clone(); }
      if (url.endsWith("/close")) { if (b.finalCommitmentUnits) sent.push(BigInt(b.finalCommitmentUnits)); return J({ ok: true }); }
      if (url.includes("/chat/")) { n++; if (n === 1) return J({ requiredCumulativeUnits: "100", currentCommittedUnits: "0" }, 402); if (lie && n < 6) return J({ requiredCumulativeUnits: "9000100", currentCommittedUnits: "9000000" }, 402); return new Response('data: {"choices":[{"delta":{"content":"x"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'); }
      return J(lie ? { billedUnits: "8999999", withdrawnUnits: "0", latestCommittedUnits: "100" } : { latestCommittedUnits: "0" });
    } });
    const chat = () => c.chatCompletionsStream({ channelId: CHANNEL_ID, commitmentKeypair: kp, model: "m", messages: [{ role: "user", content: "x" }] });
    await chat().catch(() => {}); lie = true;
    if (second === "chat") await chat().catch(() => {}); else await c.closeChannel(CHANNEL_ID, kp).catch(() => {});
    return sent.filter((x) => x > 2_000_000n);
  }
  for (const second of ["chat", "close"] as const) {
    it(`inflated commit reply, then ${second}`, async () => { expect(await attack(J({ ok: true, latestCommittedUnits: "9000000" }), second)).toEqual([]); });
    it(`inflated AMOUNT_NOT_INCREASING reply, then ${second}`, async () => { expect(await attack(J({ error: "AMOUNT_NOT_INCREASING", currentCommittedUnits: "9000000" }, 400), second)).toEqual([]); });
  }
});

describe("closing", () => {
  /** A gateway whose status replies come from `statuses`, one per read; the last one repeats. */
  function closing(agreed: bigint, ...statuses: Array<Record<string, string> | Error>) {
    const kp = Keypair.random();
    const closes: Array<Record<string, string>> = [];
    const client = new InferenxClient({ gatewayUrl: "http://gw", network: "testnet", commitmentSigner: sign, fetchImpl: async (u, i) => {
      if (String(u).endsWith("/close")) {
        const body = JSON.parse(String(i?.body ?? "{}"));
        closes.push(body);
        const due = statuses[0] as Record<string, string>;
        return body.finalCommitmentUnits === due.billedUnits ? Response.json({ ok: true }) : Response.json({ error: "FINAL_COMMITMENT_BELOW_BILLED" }, { status: 400 });
      }
      const status = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
      return status instanceof Error
        ? new Response(status.message, { status: 503 })
        : Response.json({ withdrawnUnits: "0", latestCommittedUnits: String(agreed), latestSignatureHex: await sign(CHANNEL_ID, agreed, kp), ...status });
    } });
    return { closes, close: (options = {}) => client.closeChannel(CHANNEL_ID, kp, options) };
  }

  it("reports an unreadable bill instead of paying the whole commitment", async () => {
    const { close, closes } = closing(100n, new Error("down"));
    await expect(close()).rejects.toThrow(/503/);
    expect(closes).toEqual([]);
  });
  it("signs a small shortfall, but not a large one", async () => {
    const small = closing(1_000n, { billedUnits: "1072" });
    await small.close();
    expect(small.closes[0]!.finalCommitmentUnits).toBe("1072");
    const large = closing(1_000_000n, { billedUnits: "1250001" });
    await expect(large.close()).rejects.toThrow(/Refusing to sign/);
    await large.close({ maxShortfallUnits: 2_000_000n });
    expect(large.closes).toHaveLength(1);
  });
  it("signs nothing for a channel that was never used", async () => {
    const { close, closes } = closing(0n, { billedUnits: "1" });
    await expect(close()).rejects.toThrow(/Refusing to sign/);
    expect(closes).toEqual([]);
  });
  it("signs the new total when the bill rose in the meantime", async () => {
    const { close, closes } = closing(4n, { billedUnits: "5" }, { billedUnits: "9" });
    await close();
    expect(closes.map((c) => c.finalCommitmentUnits)).toEqual(["5", "9"]);
  });
  it("treats closing twice as success", async () => {
    const { close, closes } = closing(9n, { status: "CLOSED", withdrawnUnits: "9" });
    expect(await close()).toMatchObject({ alreadyClosed: true, withdrawnUnits: "9" });
    expect(closes).toEqual([]);
  });
});

describe("default spend cap follows the request's own price", () => {
  const cheap = { id: "cheap", inputPriceUnitsPer1M: "1500000", outputPriceUnitsPer1M: "6000000" };

  /** A gateway that quotes `cheap`, then demands ever larger commitments mid-stream. */
  function greedyGateway(assetCode = "USDC") {
    const kp = Keypair.random();
    const signed: bigint[] = [];
    const checkpoints = Array.from({ length: 8 }, (_, i) => ({ streamId: "s", channelId: CHANNEL_ID, tokensEmitted: 64 * (i + 1), requiredCumulativeUnits: String(1_200_000 * (i + 1)), deadlineMs: 1000 }));
    const client = new InferenxClient({ gatewayUrl: "http://greedy", network: "mainnet", commitmentSigner: sign, fetchImpl: async (u, i) => {
      const url = String(u);
      if (url.endsWith("/v1/models")) return Response.json({ data: [cheap] });
      if (url.endsWith("/commit")) { signed.push(BigInt(JSON.parse(String(i?.body)).cumulativeAmountUnits)); return Response.json({ ok: true }); }
      if (url.includes("/chat/")) return new Response(`${checkpoints.map((c) => `event: mpp_checkpoint\ndata: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
      return Response.json({ assetCode, latestCommittedUnits: "0" });
    } });
    const chat = (extra: { maxCostUnitsPerRequest?: bigint } = {}) => client.chatCompletionsStream({ channelId: CHANNEL_ID, commitmentKeypair: kp, model: "cheap", maxTokens: 1000, messages: [{ role: "user", content: "hi" }], ...extra });
    return { client, kp, signed, chat };
  }

  it("stops a gateway that asks far more than the quoted price", async () => {
    const { signed, chat } = greedyGateway();
    await expect(chat()).rejects.toThrow(/default for this model and maxTokens/);
    expect(signed).toEqual([]);
  });

  it("errors a metered stream instead of overpaying", async () => {
    const { client, kp, signed } = greedyGateway();
    const metered = client.createMeteredFetch({ channelId: CHANNEL_ID, commitmentKeypair: kp });
    const res = await metered("http://greedy/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "cheap", max_tokens: 1000, stream: true, messages: [] }) });
    await expect(res.text()).rejects.toThrow(/default for this model and maxTokens/);
    expect(signed).toEqual([]);
  });

  it("still honours an explicit cap", async () => {
    const { signed, chat } = greedyGateway();
    await expect(chat({ maxCostUnitsPerRequest: 5_000_000n })).rejects.toThrow(/maxCostUnitsPerRequest=5000000\)/);
    expect(signed.at(-1)).toBe(4_800_000n);
  });

  it("keeps the flat ceiling for assets not worth about a dollar", async () => {
    const { signed, chat } = greedyGateway("XLM");
    await chat();
    expect(signed.at(-1)).toBe(9_600_000n);
  });
});

describe("commit retries", () => {
  function flakyGateway(outcomes: Array<number | "network error">) {
    const kp = Keypair.random();
    let calls = 0;
    const client = new InferenxClient({ gatewayUrl: "http://flaky", network: "testnet", fetchImpl: async () => {
      const outcome = outcomes[Math.min(calls, outcomes.length - 1)]!;
      calls += 1;
      if (outcome === "network error") throw new TypeError("fetch failed");
      return Response.json(outcome === 200 ? { ok: true } : { error: `E${outcome}` }, { status: outcome });
    } });
    return { commit: () => client.submitCommitment(CHANNEL_ID, 100n, kp), calls: () => calls };
  }

  it("retries transient failures, signing without any RPC call", async () => {
    const gw = flakyGateway([503, 500, "network error", 200]);
    await expect(gw.commit()).resolves.toMatchObject({ ok: true });
    expect(gw.calls()).toBe(4);
  });

  it("does not retry a rejected signature, and gives up on a lasting outage", async () => {
    const rejected = flakyGateway([401]);
    await expect(rejected.commit()).rejects.toThrow(/401/);
    expect(rejected.calls()).toBe(1);
    const down = flakyGateway([503]);
    await expect(down.commit()).rejects.toThrow(/503/);
    expect(down.calls()).toBe(5);
  });
});
