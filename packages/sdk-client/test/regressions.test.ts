import { InMemoryChannelStore, MockUpstreamProvider, createGatewayApp, loadGatewayConfig, type ChainChannelService } from "@inferenx/gateway";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { InferenxClient } from "../src/client.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sign = async (ch: string, a: bigint, kp: Keypair) => Buffer.from(kp.sign(Buffer.from(`${ch}:${a}`))).toString("hex");

async function parallel(sharedClient: boolean, calls = 5) {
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
    config: loadGatewayConfig({ NODE_ENV: "development", CHAIN_NETWORK: "testnet", GATEWAY_RECIPIENT_PUBLIC_KEY: gw.publicKey(), GATEWAY_SIGNER_SECRET_KEY: gw.secret(), UPSTREAM_PROVIDER: "mock" }),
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
      const r = await (sharedClient ? first : mk()).chatCompletionsStream({ channelId: CHANNEL_ID, commitmentKeypair: kp, model: "openai/gpt-4o-mini", maxTokens: 300 + 100 * i, messages: [{ role: "user", content: `#${i}` }] });
      return r.finishReason;
    } catch (e) { return `threw: ${(e as Error).message.slice(0, 40)}`; }
  }));
}
const okReason = (r: string) => r === "stop" || r === "length";

describe("parallel calls under realistic latency", () => {
  for (const shared of [true, false])
    it(`${shared ? "one signer" : "separate signers"}: every call completes`, async () => {
      const all: string[] = [];
      for (let k = 0; k < 4; k++) all.push(...(await parallel(shared)));
      console.log(shared ? "one signer" : "separate", JSON.stringify(all.reduce<Record<string, number>>((a, r) => ((a[r] = (a[r] ?? 0) + 1), a), {})));
      expect(all.filter((r) => !okReason(r))).toEqual([]);
    }, 120_000);
});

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
