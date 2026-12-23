import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import type {
  ChainChannelService,
  OnChainChannelSnapshot,
  SettlementTxResult,
} from "../src/chain-channel.js";
import { loadGatewayConfig } from "../src/config.js";
import { InMemoryChannelStore } from "../src/store.js";
import { runSweepOnce } from "../src/sweeper.js";

class SweeperMockChain implements ChainChannelService {
  public settledCalls: Array<{ channelId: string; amountUnits: bigint }> = [];
  constructor(private readonly snapshots: Map<string, OnChainChannelSnapshot>) {}
  async getOnChainState(channelId: string): Promise<OnChainChannelSnapshot> {
    const snap = this.snapshots.get(channelId);
    if (!snap) throw new Error("NOT_FOUND");
    return { ...snap };
  }
  async verifyCommitment() {
    return { valid: true, closeEffectiveAtLedger: null };
  }
  async settleChannel(channelId: string, amountUnits: bigint): Promise<SettlementTxResult> {
    this.settledCalls.push({ channelId, amountUnits });
    const snap = this.snapshots.get(channelId);
    if (snap) snap.withdrawnUnits = amountUnits;
    return { txHash: `tx_${channelId.slice(0, 6)}`, explorerUrl: "https://stellar.expert/explorer/public/tx/mock" };
  }
  async closeChannel(): Promise<SettlementTxResult> {
    return { txHash: "tx_close", explorerUrl: "https://stellar.expert/explorer/public/tx/close" };
  }
}

describe("Automated Channel Settlement & Dispute Sweeper", () => {
  it("sweeps channels above autoSettleThresholdUnits, immediately settles close_start disputes, and skips below-threshold channels", async () => {
    const signer = Keypair.random();
    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "mainnet",
      GATEWAY_SIGNER_SECRET_KEY: signer.secret(),
      GATEWAY_RECIPIENT_PUBLIC_KEY: signer.publicKey(),
      AUTO_SETTLE_THRESHOLD_UNITS: "20000000", // $2.00
    });

    const chThreshold = "C" + "A".repeat(55);
    const chDispute = "C" + "B".repeat(55);
    const chBelow = "C" + "C".repeat(55);
    const token = "C" + "U".repeat(55);
    const sig = "a".repeat(128);

    const store = new InMemoryChannelStore();
    for (const [id, committed] of [
      [chThreshold, "25000000"], // >= $2.00 threshold
      [chDispute, "500000"],     // below threshold, but close_start active!
      [chBelow, "500000"],       // below threshold and no dispute -> skip
    ] as const) {
      await store.registerChannel({
        channelId: id,
        network: "mainnet",
        token,
        assetCode: "USDC",
        funder: Keypair.random().publicKey(),
        recipient: signer.publicKey(),
        commitmentKey: Keypair.random().publicKey(),
        depositedUnits: "50000000",
        withdrawnUnits: "0",
        latestCommittedUnits: committed,
        latestSignatureHex: sig,
        status: "OPEN",
        refundWaitingPeriodLedgers: 17280,
        closeEffectiveAtLedger: null,
        closeSends: 0,
        billedUnits: committed,
        reservedUnits: "0",
        tokensMetered: 100,
        updatedAt: new Date().toISOString(),
      });
    }

    const snapshots = new Map<string, OnChainChannelSnapshot>([
      [chThreshold, { from: "G1", to: signer.publicKey(), token, depositedUnits: 50_000_000n, withdrawnUnits: 0n, balanceUnits: 50_000_000n, refundWaitingPeriodLedgers: 17280, closeEffectiveAtLedger: null }],
      [chDispute, { from: "G2", to: signer.publicKey(), token, depositedUnits: 50_000_000n, withdrawnUnits: 0n, balanceUnits: 50_000_000n, refundWaitingPeriodLedgers: 17280, closeEffectiveAtLedger: 55_000_000 }],
      [chBelow, { from: "G3", to: signer.publicKey(), token, depositedUnits: 50_000_000n, withdrawnUnits: 0n, balanceUnits: 50_000_000n, refundWaitingPeriodLedgers: 17280, closeEffectiveAtLedger: null }],
    ]);
    const chain = new SweeperMockChain(snapshots);

    const summary = await runSweepOnce({ config, store, chain });
    expect(summary.checked).toBe(3);
    expect(summary.settledThreshold).toBe(1);
    expect(summary.settledDispute).toBe(1);
    expect(summary.errors).toBe(0);
    expect(chain.settledCalls.map((c) => c.channelId).sort()).toEqual([chThreshold, chDispute].sort());

    const disputeRec = await store.getChannel(chDispute);
    expect(disputeRec?.status).toBe("CLOSING");
    expect(disputeRec?.withdrawnUnits).toBe("500000");

    const belowRec = await store.getChannel(chBelow);
    expect(belowRec?.withdrawnUnits).toBe("0");
  });
});
