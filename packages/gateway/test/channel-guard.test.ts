import { signChannelAuthHeaders } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import { loadGatewayConfig } from "../src/config.js";
import type {
  OnChainChannelSnapshot,
  SettlementTxResult,
  ChainChannelService,
} from "../src/chain-channel.js";
import { InMemoryChannelStore } from "../src/store.js";

const CHANNEL_ID = "C" + "A".repeat(55);
const TOKEN_ID = "C" + "T".repeat(55);
const SIG_VALID = "f".repeat(128);
const SIG_BAD = "0".repeat(128);

class MockChainChannelService implements ChainChannelService {
  snapshot: OnChainChannelSnapshot;
  txCounter = 0;

  constructor(snapshot: OnChainChannelSnapshot) {
    this.snapshot = snapshot;
  }

  async getOnChainState(): Promise<OnChainChannelSnapshot> {
    return { ...this.snapshot };
  }

  async verifyCommitment(
    _channelId: string,
    _commitmentKey: string,
    _amountUnits: bigint,
    signatureHex: string,
  ) {
    if (this.snapshot.closeEffectiveAtLedger !== null) {
      return {
        valid: false,
        closeEffectiveAtLedger: this.snapshot.closeEffectiveAtLedger,
        reason: "close_start active",
      };
    }
    return {
      valid: signatureHex === SIG_VALID,
      closeEffectiveAtLedger: null,
      reason: signatureHex === SIG_VALID ? undefined : "Invalid signature",
    };
  }

  async settleChannel(_channelId: string, amountUnits: bigint): Promise<SettlementTxResult> {
    this.txCounter += 1;
    this.snapshot.withdrawnUnits = amountUnits;
    this.snapshot.balanceUnits = this.snapshot.depositedUnits - amountUnits;
    const txHash = `settle_tx_${this.txCounter}`;
    return { txHash, explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}` };
  }

  async closeChannel(_channelId: string, amountUnits: bigint): Promise<SettlementTxResult> {
    this.txCounter += 1;
    this.snapshot.withdrawnUnits = amountUnits;
    this.snapshot.balanceUnits = 0n;
    const txHash = `close_tx_${this.txCounter}`;
    return { txHash, explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}` };
  }
}

describe("Gateway HTTP lifecycle & security guards", () => {
  it("runs register -> commit -> settle -> close and updates transparency stats", async () => {
    const recipient = Keypair.random().publicKey();
    const funder = Keypair.random().publicKey();
    const commitmentKp = Keypair.random();
    const commitmentKey = commitmentKp.publicKey();

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      DEFAULT_ASSET_CONTRACT: TOKEN_ID,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      MAX_CHANNEL_DEPOSIT_UNITS: "50000000",
      AUTO_SETTLE_THRESHOLD_UNITS: "10000",
    });

    const chain = new MockChainChannelService({
      from: funder,
      to: recipient,
      token: TOKEN_ID,
      depositedUnits: 10_000_000n,
      withdrawnUnits: 0n,
      balanceUnits: 10_000_000n,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
    });
    const store = new InMemoryChannelStore();
    const app = createGatewayApp({ config, store, chain });

    // Health check
    const health = await app.request("/health");
    expect(health.status).toBe(200);

    // Register channel
    const reg = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey, assetCode: "USDC" }),
    });
    expect(reg.status).toBe(201);

    // Reject invalid signature
    const badCommit = await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cumulativeAmountUnits: "1000", signatureHex: SIG_BAD }),
    });
    expect(badCommit.status).toBe(401);

    // Valid commitment
    const okCommit = await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cumulativeAmountUnits: "10000", signatureHex: SIG_VALID }),
    });
    expect(okCommit.status).toBe(200);

    // Settle before any usage is billed MUST be rejected (NOTHING_BILLED_TO_SETTLE)
    const unbilledSettle = await app.request(`/v1/channels/${CHANNEL_ID}/settle`, {
      method: "POST",
      headers: signChannelAuthHeaders({ method: "POST", path: `/v1/channels/${CHANNEL_ID}/settle`, channelId: CHANNEL_ID, commitmentKeypair: commitmentKp }),
    });
    expect(unbilledSettle.status).toBe(400);
    expect(((await unbilledSettle.json()) as { error: string }).error).toBe("NOTHING_BILLED_TO_SETTLE");

    // Record billed usage matching commitment, then incremental settle keeps channel OPEN
    await store.recordBilledUsage(CHANNEL_ID, 10_000n, 100, 100);
    const settle = await app.request(`/v1/channels/${CHANNEL_ID}/settle`, {
      method: "POST",
      headers: signChannelAuthHeaders({ method: "POST", path: `/v1/channels/${CHANNEL_ID}/settle`, channelId: CHANNEL_ID, commitmentKeypair: commitmentKp }),
    });
    expect(settle.status).toBe(200);
    const settleJson = (await settle.json()) as { settled: boolean; settledDeltaUnits: string };
    expect(settleJson.settled).toBe(true);
    expect(settleJson.settledDeltaUnits).toBe("10000");

    // Cooperative close
    const close = await app.request(`/v1/channels/${CHANNEL_ID}/close`, {
      method: "POST",
      headers: signChannelAuthHeaders({ method: "POST", path: `/v1/channels/${CHANNEL_ID}/close`, channelId: CHANNEL_ID, commitmentKeypair: commitmentKp }),
    });
    expect(close.status).toBe(200);
    const closeJson = (await close.json()) as { status: string };
    expect(closeJson.status).toBe("CLOSED");

    // Stats reflect settled volume and recent txs
    const stats = await app.request("/v1/stats");
    const statsJson = (await stats.json()) as {
      totalChannels: number;
      activeChannels: number;
      recentTxs: unknown[];
    };
    expect(statsJson.totalChannels).toBe(1);
    expect(statsJson.activeChannels).toBe(0);
    expect(statsJson.recentTxs.length).toBe(2);
  });

  it("enforces Immediate Dispute Guard (409) when close_start is active on-chain", async () => {
    const recipient = Keypair.random().publicKey();
    const funder = Keypair.random().publicKey();
    const commitmentKp = Keypair.random();
    const commitmentKey = commitmentKp.publicKey();

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      DEFAULT_ASSET_CONTRACT: TOKEN_ID,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
    });

    const chain = new MockChainChannelService({
      from: funder,
      to: recipient,
      token: TOKEN_ID,
      depositedUnits: 10_000_000n,
      withdrawnUnits: 0n,
      balanceUnits: 10_000_000n,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
    });
    const store = new InMemoryChannelStore();
    const app = createGatewayApp({ config, store, chain });

    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey }),
    });

    // Simulate funder invoking close_start() on-chain
    chain.snapshot.closeEffectiveAtLedger = 999999;

    const commit = await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cumulativeAmountUnits: "5000", signatureHex: SIG_VALID }),
    });
    expect(commit.status).toBe(409);
  });

  it("rejects channel registration exceeding MAX_CHANNEL_DEPOSIT_UNITS cap", async () => {
    const recipient = Keypair.random().publicKey();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "mainnet",
      DEFAULT_ASSET_CONTRACT: TOKEN_ID,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      MAX_CHANNEL_DEPOSIT_UNITS: "50000000",
    });

    const chain = new MockChainChannelService({
      from: Keypair.random().publicKey(),
      to: recipient,
      token: TOKEN_ID,
      depositedUnits: 100_000_000n, // 10 USDC > 5 USDC cap
      withdrawnUnits: 0n,
      balanceUnits: 100_000_000n,
      refundWaitingPeriodLedgers: 120,
      closeEffectiveAtLedger: null,
    });
    const app = createGatewayApp({ config, store: new InMemoryChannelStore(), chain });

    const reg = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: CHANNEL_ID,
        commitmentKey: Keypair.random().publicKey(),
      }),
    });
    expect(reg.status).toBe(400);
  });

  it("lists a closed channel with nothing left in it", async () => {
    const funder = Keypair.random().publicKey();
    const recipient = Keypair.random().publicKey();
    const commitmentKey = Keypair.random().publicKey();
    const store = new InMemoryChannelStore();
    const app = createGatewayApp({
      config: loadGatewayConfig({
        NODE_ENV: "development",
        CHAIN_NETWORK: "testnet",
        DEFAULT_ASSET_CONTRACT: TOKEN_ID,
        GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      }),
      store,
      chain: new MockChainChannelService({
        from: funder,
        to: recipient,
        token: TOKEN_ID,
        depositedUnits: 10_000_000n,
        withdrawnUnits: 0n,
        balanceUnits: 10_000_000n,
        refundWaitingPeriodLedgers: 10,
        closeEffectiveAtLedger: null,
      }),
    });
    await store.registerChannel({
      channelId: CHANNEL_ID,
      network: "testnet",
      token: TOKEN_ID,
      assetCode: "XLM",
      funder,
      recipient,
      commitmentKey,
      depositedUnits: "10000000",
      withdrawnUnits: "0",
      latestCommittedUnits: "108",
      latestSignatureHex: SIG_VALID,
      status: "OPEN",
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
      closeSends: 0,
      tokensMetered: 0,
      updatedAt: new Date().toISOString(),
    });
    const listed = async () => {
      const res = await app.request(`/v1/channels?from=${funder}`);
      return ((await res.json()) as { data: Array<{ status: string; balanceUnits: string }> }).data[0];
    };
    expect(await listed()).toMatchObject({ status: "OPEN", balanceUnits: "9999892" });
    await store.recordClose(CHANNEL_ID, 108n, {
      type: "close",
      channelId: CHANNEL_ID,
      assetCode: "XLM",
      amountUnits: "108",
      txHash: "close_tx",
      explorerUrl: "",
      timestamp: new Date().toISOString(),
    });
    expect(await listed()).toMatchObject({ status: "CLOSED", balanceUnits: "0" });
  });

  it("reads the chain once for many status requests, and again after a payout", async () => {
    const recipient = Keypair.random().publicKey();
    const store = new InMemoryChannelStore();
    let reads = 0;
    const chain = new MockChainChannelService({
      from: Keypair.random().publicKey(),
      to: recipient,
      token: TOKEN_ID,
      depositedUnits: 10_000_000n,
      withdrawnUnits: 0n,
      balanceUnits: 10_000_000n,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
    });
    const read = chain.getOnChainState.bind(chain);
    chain.getOnChainState = async () => {
      reads += 1;
      return read();
    };
    const config = loadGatewayConfig({ NODE_ENV: "development", CHAIN_NETWORK: "testnet", DEFAULT_ASSET_CONTRACT: TOKEN_ID, GATEWAY_RECIPIENT_PUBLIC_KEY: recipient, OPERATOR_API_KEY: "o".repeat(40) });
    const app = createGatewayApp({ config, store, chain });
    const registered = await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey: Keypair.random().publicKey() }),
    });
    expect(registered.status).toBe(201);
    reads = 0;
    const status = async () => (await (await app.request(`/v1/channels/${CHANNEL_ID}`)).json()) as { withdrawnUnits: string };
    await Promise.all(Array.from({ length: 20 }, status));
    expect(reads).toBe(1);

    await store.compareAndSwapCommitment(CHANNEL_ID, 500n, SIG_VALID);
    await store.recordBilledUsage(CHANNEL_ID, 500n, 1, 1);
    const settled = await app.request(`/v1/channels/${CHANNEL_ID}/settle`, { method: "POST", headers: { "x-inferenx-operator-key": "o".repeat(40) } });
    expect(settled.status).toBe(200);
    expect((await status()).withdrawnUnits).toBe("500");
    expect(reads).toBe(2);
  });
});
