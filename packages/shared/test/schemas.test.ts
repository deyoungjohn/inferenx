import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  ChannelCommitRequestSchema,
  ChannelStateSchema,
  ChatCompletionRequestSchema,
  MppCheckpointEventSchema,
} from "../src/schemas.js";

const SAMPLE_CONTRACT = "C" + "A".repeat(55);

describe("shared Zod schemas", () => {
  it("parses valid OpenAI chat completion requests with defaults", () => {
    const parsed = ChatCompletionRequestSchema.parse({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Hello L1" }],
    });
    expect(parsed.stream).toBe(false);
    expect(parsed.model).toBe("openai/gpt-4o-mini");
  });

  it("validates SSE mpp_checkpoint events", () => {
    const evt = MppCheckpointEventSchema.parse({
      streamId: "str_123",
      channelId: SAMPLE_CONTRACT,
      tokensEmitted: 64,
      requiredCumulativeUnits: "14200",
      deadlineMs: 3000,
    });
    expect(evt.tokensEmitted).toBe(64);
  });

  it("validates out-of-band channel commitment payloads", () => {
    const commit = ChannelCommitRequestSchema.parse({
      streamId: "str_123",
      cumulativeAmountUnits: "14200",
      signatureHex: "a".repeat(128),
    });
    expect(commit.cumulativeAmountUnits).toBe("14200");
    expect(() =>
      ChannelCommitRequestSchema.parse({
        cumulativeAmountUnits: "-5",
        signatureHex: "a".repeat(128),
      }),
    ).toThrow();
  });

  it("validates full ChannelState combining on-chain getters and off-chain state", () => {
    const from = Keypair.random().publicKey();
    const to = Keypair.random().publicKey();
    const commitmentKey = Keypair.random().publicKey();

    const state = ChannelStateSchema.parse({
      channelId: SAMPLE_CONTRACT,
      network: "testnet",
      status: "OPEN",
      from,
      to,
      token: SAMPLE_CONTRACT,
      commitmentKey,
      depositedUnits: "10000000",
      withdrawnUnits: "0",
      balanceUnits: "10000000",
      latestCommittedUnits: "14200",
      refundWaitingPeriodLedgers: 120,
      closeEffectiveAtLedger: null,
      tokensMetered: 601,
      updatedAt: "2026-12-21T13:00:00.000Z",
    });

    expect(state.status).toBe("OPEN");
    expect(state.closeEffectiveAtLedger).toBeNull();

    // Also validates channels funded by a Soroban Smart Account contract (C...)
    const smartAccountState = ChannelStateSchema.parse({
      ...state,
      from: SAMPLE_CONTRACT,
    });
    expect(smartAccountState.from).toBe(SAMPLE_CONTRACT);
  });
});
