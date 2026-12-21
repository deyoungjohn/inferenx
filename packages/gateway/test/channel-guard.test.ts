import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import { loadGatewayConfig } from "../src/config.js";
import type {
  OnChainChannelSnapshot,
  SettlementTxResult,
  StellarChannelService,
} from "../src/stellar-channel.js";
import { InMemoryChannelStore } from "../src/store.js";

const CHANNEL_ID = "C" + "A".repeat(55);
const TOKEN_ID = "C" + "T".repeat(55);
const SIG_VALID = "f".repeat(128);
const SIG_BAD = "0".repeat(128);

class MockStellarChannelService implements StellarChannelService {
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
    _amountStroops: bigint,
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

  async settleChannel(_channelId: string, amountStroops: bigint): Promise<SettlementTxResult> {
    this.txCounter += 1;
    this.snapshot.withdrawnStroops = amountStroops;
    this.snapshot.balanceStroops = this.snapshot.depositedStroops - amountStroops;
    const txHash = `settle_tx_${this.txCounter}`;
    return { txHash, explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}` };
  }

  async closeChannel(_channelId: string, amountStroops: bigint): Promise<SettlementTxResult> {
    this.txCounter += 1;
    this.snapshot.withdrawnStroops = amountStroops;
    this.snapshot.balanceStroops = 0n;
    const txHash = `close_tx_${this.txCounter}`;
    return { txHash, explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}` };
  }
}

describe("Gateway HTTP lifecycle & security guards", () => {
  it("runs register -> commit -> settle -> close and updates transparency stats", async () => {
    const recipient = Keypair.random().publicKey();
    const funder = Keypair.random().publicKey();
    const commitmentKey = Keypair.random().publicKey();

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      STELLAR_NETWORK: "testnet",
      DEFAULT_ASSET_CONTRACT: TOKEN_ID,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      MAX_CHANNEL_DEPOSIT_STROOPS: "50000000",
    });

    const stellar = new MockStellarChannelService({
      from: funder,
      to: recipient,
      token: TOKEN_ID,
      depositedStroops: 10_000_000n,
      withdrawnStroops: 0n,
      balanceStroops: 10_000_000n,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
    });
    const store = new InMemoryChannelStore();
    const app = createGatewayApp({ config, store, stellar });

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
      body: JSON.stringify({ cumulativeAmountStroops: "1000", signatureHex: SIG_BAD }),
    });
    expect(badCommit.status).toBe(401);

    // Valid commitment
    const okCommit = await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cumulativeAmountStroops: "250000", signatureHex: SIG_VALID }),
    });
    expect(okCommit.status).toBe(200);

    // Incremental settle keeps channel OPEN
    const settle = await app.request(`/v1/channels/${CHANNEL_ID}/settle`, { method: "POST" });
    expect(settle.status).toBe(200);
    const settleJson = (await settle.json()) as { settled: boolean; settledDeltaStroops: string };
    expect(settleJson.settled).toBe(true);
    expect(settleJson.settledDeltaStroops).toBe("250000");

    // Cooperative close
    const close = await app.request(`/v1/channels/${CHANNEL_ID}/close`, { method: "POST" });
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
    const commitmentKey = Keypair.random().publicKey();

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      STELLAR_NETWORK: "testnet",
      DEFAULT_ASSET_CONTRACT: TOKEN_ID,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
    });

    const stellar = new MockStellarChannelService({
      from: funder,
      to: recipient,
      token: TOKEN_ID,
      depositedStroops: 10_000_000n,
      withdrawnStroops: 0n,
      balanceStroops: 10_000_000n,
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
    });
    const store = new InMemoryChannelStore();
    const app = createGatewayApp({ config, store, stellar });

    await app.request("/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelId: CHANNEL_ID, commitmentKey }),
    });

    // Simulate funder invoking close_start() on-chain
    stellar.snapshot.closeEffectiveAtLedger = 999999;

    const commit = await app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cumulativeAmountStroops: "5000", signatureHex: SIG_VALID }),
    });
    expect(commit.status).toBe(409);
  });

  it("rejects channel registration exceeding MAX_CHANNEL_DEPOSIT_STROOPS cap", async () => {
    const recipient = Keypair.random().publicKey();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      STELLAR_NETWORK: "mainnet",
      DEFAULT_ASSET_CONTRACT: TOKEN_ID,
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient,
      MAX_CHANNEL_DEPOSIT_STROOPS: "50000000",
    });

    const stellar = new MockStellarChannelService({
      from: Keypair.random().publicKey(),
      to: recipient,
      token: TOKEN_ID,
      depositedStroops: 100_000_000n, // 10 USDC > 5 USDC cap
      withdrawnStroops: 0n,
      balanceStroops: 100_000_000n,
      refundWaitingPeriodLedgers: 120,
      closeEffectiveAtLedger: null,
    });
    const app = createGatewayApp({ config, store: new InMemoryChannelStore(), stellar });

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
});
