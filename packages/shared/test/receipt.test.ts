import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { signReceipt, verifyReceipt } from "../src/receipt.js";
import type { MppReceiptPayload } from "../src/schemas.js";

const SAMPLE_CHANNEL_ID = "C" + "D".repeat(55);

const SAMPLE_PAYLOAD: MppReceiptPayload = {
  requestId: "req_20261221_001",
  channelId: SAMPLE_CHANNEL_ID,
  model: "anthropic/claude-sonnet-4",
  promptTokens: 412,
  completionTokens: 189,
  costStroops: "9850",
  cumulativeCommittedStroops: "14200",
  timestamp: "2026-12-21T13:00:00.000Z",
};

describe("ed25519 receipt signing and verification", () => {
  it("signs and verifies a valid receipt", () => {
    const gatewayKp = Keypair.random();
    const signed = signReceipt(SAMPLE_PAYLOAD, gatewayKp);

    expect(signed.gatewayPublicKey).toBe(gatewayKp.publicKey());
    expect(verifyReceipt(signed)).toBe(true);
    expect(verifyReceipt(signed, gatewayKp.publicKey())).toBe(true);
  });

  it("detects tampering on billed cost or token counts", () => {
    const gatewayKp = Keypair.random();
    const signed = signReceipt(SAMPLE_PAYLOAD, gatewayKp);

    expect(verifyReceipt({ ...signed, costStroops: "9851" })).toBe(false);
    expect(verifyReceipt({ ...signed, completionTokens: 190 })).toBe(false);
  });

  it("rejects mismatched expected gateway public key", () => {
    const gatewayKp = Keypair.random();
    const otherKp = Keypair.random();
    const signed = signReceipt(SAMPLE_PAYLOAD, gatewayKp);

    expect(verifyReceipt(signed, otherKp.publicKey())).toBe(false);
  });
});
