import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { InMemoryChannelStore, type StoredChannelRecord } from "../src/store.js";

const SAMPLE_CHANNEL = "C" + "A".repeat(55);
const SAMPLE_TOKEN = "C" + "T".repeat(55);

function makeChannel(): StoredChannelRecord {
  return {
    channelId: SAMPLE_CHANNEL,
    network: "testnet",
    token: SAMPLE_TOKEN,
    assetCode: "USDC",
    funder: Keypair.random().publicKey(),
    recipient: Keypair.random().publicKey(),
    commitmentKey: Keypair.random().publicKey(),
    depositedStroops: "10000000",
    withdrawnStroops: "0",
    latestCommittedStroops: "0",
    latestSignatureHex: "",
    status: "OPEN",
    refundWaitingPeriodLedgers: 10,
    closeEffectiveAtLedger: null,
    closeSends: 0,
    tokensMetered: 0,
    updatedAt: new Date().toISOString(),
  };
}

describe("InMemoryChannelStore atomic commitment CAS", () => {
  it("enforces strictly monotonic commitments and rejects regressions or deposit overflows", async () => {
    const store = new InMemoryChannelStore();
    await store.registerChannel(makeChannel());

    const r1 = await store.compareAndSwapCommitment(SAMPLE_CHANNEL, 500n, "a".repeat(128), 50);
    expect(r1.ok).toBe(true);

    // Equal or lower must be rejected
    const rSame = await store.compareAndSwapCommitment(SAMPLE_CHANNEL, 500n, "b".repeat(128));
    expect(rSame.ok).toBe(false);
    if (!rSame.ok) expect(rSame.reason).toBe("AMOUNT_NOT_INCREASING");

    const rLower = await store.compareAndSwapCommitment(SAMPLE_CHANNEL, 400n, "c".repeat(128));
    expect(rLower.ok).toBe(false);
    if (!rLower.ok) expect(rLower.reason).toBe("AMOUNT_NOT_INCREASING");

    // Exceeds deposit must be rejected
    const rOver = await store.compareAndSwapCommitment(
      SAMPLE_CHANNEL,
      10_000_001n,
      "d".repeat(128),
    );
    expect(rOver.ok).toBe(false);
    if (!rOver.ok) expect(rOver.reason).toBe("EXCEEDS_DEPOSIT");
  });

  it("blocks new commitments immediately once markClosing is called and caps closeSends", async () => {
    const store = new InMemoryChannelStore();
    await store.registerChannel(makeChannel());
    await store.compareAndSwapCommitment(SAMPLE_CHANNEL, 1000n, "a".repeat(128));

    const closing = await store.markClosing(SAMPLE_CHANNEL);
    expect(closing?.status).toBe("CLOSING");

    const afterClose = await store.compareAndSwapCommitment(
      SAMPLE_CHANNEL,
      2000n,
      "b".repeat(128),
    );
    expect(afterClose.ok).toBe(false);
    if (!afterClose.ok) expect(afterClose.reason).toBe("CHANNEL_NOT_OPEN");

    expect(await store.incrementCloseSends(SAMPLE_CHANNEL, 2)).toBe(1);
    expect(await store.incrementCloseSends(SAMPLE_CHANNEL, 2)).toBe(2);
    await expect(store.incrementCloseSends(SAMPLE_CHANNEL, 2)).rejects.toThrow(
      /CloseSendLimitError/,
    );
  });
});
