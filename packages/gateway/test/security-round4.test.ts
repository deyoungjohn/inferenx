import { signChannelAuthHeaders } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import type {
  ChainChannelService,
  OnChainChannelSnapshot,
  SettlementTxResult,
} from "../src/chain-channel.js";
import { loadGatewayConfig } from "../src/config.js";
import { ModelCatalog, usdPerTokenToUnitsPer1M } from "../src/models.js";
import { CommitNotifier, createMeteredSseStream } from "../src/sse-meter.js";
import { InMemoryChannelStore } from "../src/store.js";
import type { UpstreamChatRequest, UpstreamChunk, UpstreamProvider } from "../src/upstream.js";

const CHANNEL_ID = "C" + "R".repeat(55);
const ALLOWED_TOKEN = "C" + "U".repeat(55);
const SIG_VALID = "d".repeat(128);

class Round4MockChain implements ChainChannelService {
  constructor(public snapshot: OnChainChannelSnapshot) {}
  async getOnChainState(): Promise<OnChainChannelSnapshot> {
    return { ...this.snapshot };
  }
  async verifyCommitment(_id: string, _key: string, _amt: bigint, sig: string) {
    return {
      valid: sig === SIG_VALID,
      closeEffectiveAtLedger: this.snapshot.closeEffectiveAtLedger,
    };
  }
  async settleChannel(_id: string, amountUnits: bigint): Promise<SettlementTxResult> {
    this.snapshot.withdrawnUnits = amountUnits;
    return { txHash: "tx_settle", explorerUrl: "https://stellar.expert/explorer/public/tx/tx_settle" };
  }
  async closeChannel(_id: string, amountUnits: bigint): Promise<SettlementTxResult> {
    this.snapshot.withdrawnUnits = amountUnits;
    return { txHash: "tx_close", explorerUrl: "https://stellar.expert/explorer/public/tx/tx_close" };
  }
}

describe("Round 4 Post-Mainnet Security Regression Suite (R4-1..R4-8)", () => {
  it("R4-1: bills emitted output tokens even when client disconnects/cancels SSE before [DONE]", async () => {
    const store = new InMemoryChannelStore();
    const commitmentKp = Keypair.random();
    const receiptSigner = Keypair.random();
    await store.registerChannel({
      channelId: CHANNEL_ID,
      network: "mainnet",
      token: ALLOWED_TOKEN,
      assetCode: "USDC",
      funder: Keypair.random().publicKey(),
      recipient: receiptSigner.publicKey(),
      commitmentKey: commitmentKp.publicKey(),
      depositedUnits: "50000000",
      withdrawnUnits: "0",
      latestCommittedUnits: "10000000",
      latestSignatureHex: SIG_VALID,
      status: "OPEN",
      refundWaitingPeriodLedgers: 17280,
      closeEffectiveAtLedger: null,
      closeSends: 0,
      billedUnits: "0",
      reservedUnits: "0",
      tokensMetered: 0,
      updatedAt: new Date().toISOString(),
    });

    const reserveRes = await store.reserveBudget(CHANNEL_ID, 5_000_000n);
    expect(reserveRes.ok).toBe(true);

    const abortAwareUpstream: UpstreamProvider = {
      async *streamChatCompletion(_req: UpstreamChatRequest, signal?: AbortSignal): AsyncIterable<UpstreamChunk> {
        for (let i = 0; i < 10; i++) {
          if (signal?.aborted) return; // Exits without yielding "done", matching parseOpenAiSseStream
          yield { type: "delta", content: "word ", tokensDelta: 100 };
          await new Promise((r) => setTimeout(r, 10));
        }
        yield { type: "done", finishReason: "stop", promptTokens: 10, completionTokens: 1000 };
      },
    };

    const stream = createMeteredSseStream({
      channelId: CHANNEL_ID,
      model: {
        id: "anthropic/claude-sonnet-4",
        provider: "openrouter",
        contextWindow: 200_000,
        inputPriceUnitsPer1M: 35_000_000n,
        outputPriceUnitsPer1M: 175_000_000n,
        supportsStreaming: true,
      },
      request: { model: "anthropic/claude-sonnet-4", messages: [{ role: "user", content: "hi" }], maxTokens: 1000 },
      mode: "turn-based",
      promptTokensEstimate: 10,
      reservedUnits: 5_000_000n,
      store,
      upstream: abortAwareUpstream,
      commitNotifier: new CommitNotifier(),
      receiptSigner,
      metering: { checkpointIntervalTokens: 64, checkpointDeadlineMs: 1000, graceTokens: 16 },
    });

    const reader = stream.getReader();
    // Read 3 chunks (~300 output tokens) then disconnect mid-stream before [DONE]
    await reader.read();
    await reader.read();
    await reader.read();
    await reader.cancel();
    await new Promise((r) => setTimeout(r, 50));

    const ch = await store.getChannel(CHANNEL_ID);
    expect(ch).not.toBeNull();
    // Must have billed emitted output tokens (far above prompt-only cost of 350 units) and released reservation
    expect(BigInt(ch!.billedUnits)).toBeGreaterThan(10_000n);
    expect(BigInt(ch!.reservedUnits)).toBe(0n);
  });

  it("R4-2: excludes negative-priced (-1), openrouter/auto, and surcharge models from catalog", async () => {
    expect(() => usdPerTokenToUnitsPer1M("-1", 100_000n)).toThrow(/negative/i);

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "openrouter/auto", context_length: 200000, pricing: { prompt: "-1", completion: "-1" } },
            { id: "vendor/negative-model", context_length: 128000, pricing: { prompt: "-0.001", completion: "0.001" } },
            { id: "vendor/surcharge-model", context_length: 128000, pricing: { prompt: "0.000001", completion: "0.000002", request: "0.05" } },
            { id: "vendor/clean-model", context_length: 128000, pricing: { prompt: "0.000001", completion: "0.000002", request: "0", image: "0" } },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const catalog = new ModelCatalog({
      staticModels: [],
      enableLiveOpenRouter: true,
      markupBps: 300n,
      fetchImpl: mockFetch,
    });

    expect(await catalog.resolveModel("openrouter/auto")).toBeUndefined();
    expect(await catalog.resolveModel("vendor/negative-model")).toBeUndefined();
    expect(await catalog.resolveModel("vendor/surcharge-model")).toBeUndefined();

    const clean = await catalog.resolveModel("vendor/clean-model");
    expect(clean).toBeDefined();
    // $1/1M = 10_000_000 units + 3% markup = 10_300_000 units
    expect(clean!.inputPriceUnitsPer1M).toBe(10_300_000n);
  });

  it("R4-3: rejects channel registration when refundWaitingPeriodLedgers is below gateway minimum", async () => {
    const recipient = Keypair.random().publicKey();
    const commitmentKp = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "mainnet",
      DEFAULT_ASSET_CONTRACT: ALLOWED_TOKEN,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      UPSTREAM_PROVIDER: "mock",
    });
    expect(config.minRefundWaitingPeriodLedgers).toBe(17_280);

    const chain = new Round4MockChain({
      from: Keypair.random().publicKey(),
      to: recipient,
      token: ALLOWED_TOKEN,
      commitmentKey: commitmentKp.publicKey(),
      depositedUnits: 10_000_000n,
      withdrawnUnits: 0n,
      balanceUnits: 10_000_000n,
      refundWaitingPeriodLedgers: 10, // Attack: too short for Mainnet
      closeEffectiveAtLedger: null,
    });

    const app = createGatewayApp({ config, store: new InMemoryChannelStore(), chain });
    const res = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: commitmentKp.publicKey() }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; minRequiredLedgers: number };
    expect(body.error).toBe("REFUND_WAITING_PERIOD_TOO_SHORT");
    expect(body.minRequiredLedgers).toBe(17_280);
  });

  it("R4-5 & R4-8: rejects cross-network channel lookups and enforces maxChannelDepositUnits on top_up refresh", async () => {
    const recipient = Keypair.random().publicKey();
    const commitmentKp = Keypair.random();
    const store = new InMemoryChannelStore();

    // Seed a testnet channel into the shared store
    await store.registerChannel({
      channelId: CHANNEL_ID,
      network: "testnet",
      token: ALLOWED_TOKEN,
      assetCode: "XLM",
      funder: Keypair.random().publicKey(),
      recipient,
      commitmentKey: commitmentKp.publicKey(),
      depositedUnits: "10000000",
      withdrawnUnits: "0",
      latestCommittedUnits: "10000000",
      latestSignatureHex: SIG_VALID,
      status: "OPEN",
      refundWaitingPeriodLedgers: 17280,
      closeEffectiveAtLedger: null,
      closeSends: 0,
      billedUnits: "0",
      reservedUnits: "0",
      tokensMetered: 0,
      updatedAt: new Date().toISOString(),
    });

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "mainnet",
      DEFAULT_ASSET_CONTRACT: ALLOWED_TOKEN,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      MAX_CHANNEL_DEPOSIT_UNITS: "50000000",
      UPSTREAM_PROVIDER: "mock",
    });

    const chain = new Round4MockChain({
      from: Keypair.random().publicKey(),
      to: recipient,
      token: ALLOWED_TOKEN,
      commitmentKey: commitmentKp.publicKey(),
      depositedUnits: 1_000_000_000n, // 100 USDC top_up exceeding 5 USDC cap
      withdrawnUnits: 0n,
      balanceUnits: 1_000_000_000n,
      refundWaitingPeriodLedgers: 17280,
      closeEffectiveAtLedger: null,
    });

    const app = createGatewayApp({ config, store, chain });

    // R4-5: Mainnet gateway must refuse to serve a testnet channel record
    const getRes = await app.request(`/v1/channels/${CHANNEL_ID}`);
    expect(getRes.status).toBe(404);

    // Register a valid Mainnet channel, then try committing > maxChannelDepositUnits after top_up
    const mainnetChannelId = "C" + "M".repeat(55);
    await store.registerChannel({
      channelId: mainnetChannelId,
      network: "mainnet",
      token: ALLOWED_TOKEN,
      assetCode: "USDC",
      funder: Keypair.random().publicKey(),
      recipient,
      commitmentKey: commitmentKp.publicKey(),
      depositedUnits: "10000000",
      withdrawnUnits: "0",
      latestCommittedUnits: "0",
      latestSignatureHex: "",
      status: "OPEN",
      refundWaitingPeriodLedgers: 17280,
      closeEffectiveAtLedger: null,
      closeSends: 0,
      billedUnits: "0",
      reservedUnits: "0",
      tokensMetered: 0,
      updatedAt: new Date().toISOString(),
    });

    const commitRes = await app.request(`/v1/channels/${mainnetChannelId}/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cumulativeAmountUnits: "60000000", signatureHex: SIG_VALID }),
    });
    expect(commitRes.status).toBe(400);
    const commitBody = (await commitRes.json()) as { error: string };
    expect(commitBody.error).toBe("DEPOSIT_EXCEEDS_CAP");

    // Verify auth header helper stays unused-warning free
    const headers = signChannelAuthHeaders({
      method: "POST",
      path: "/v1/chat/completions",
      channelId: mainnetChannelId,
      commitmentSecret: commitmentKp.secret(),
      body: "{}",
    });
    expect(headers["X-Inferenx-Auth-Sig"]).toBeTruthy();
  });
});
