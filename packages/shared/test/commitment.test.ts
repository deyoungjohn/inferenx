import { describe, expect, it } from "vitest";
import { buildCommitmentPayload } from "../src/index.js";

// Returned by simulating prepare_commitment(110) on this Testnet channel.
const CHANNEL_ID = "CDCDP5CBHWKRRSPDUCDUNEXNBFZRU5IKMOYJCVBSLNHNWJRBX56LY467";
const CONTRACT_OUTPUT =
  "0000001100000001000000040000000f00000006616d6f756e7400000000000a0000000000000000000000000000006e0000000f000000076368616e6e656c000000001200000001c437f4413d9518c9e3a0874692ed09731a750a63b09154325b4edb2621bf7cbc0000000f00000006646f6d61696e00000000000f000000086368616e636d6d740000000f000000076e6574776f726b000000000d00000020cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472";

describe("buildCommitmentPayload", () => {
  const build = (cumulativeAmountUnits: bigint, networkPassphrase: string) =>
    Buffer.from(
      buildCommitmentPayload({ channelId: CHANNEL_ID, cumulativeAmountUnits, networkPassphrase }),
    ).toString("hex");
  const testnet = "Test SDF Network ; September 2015";

  it("matches the bytes the contract returns", () => {
    expect(build(110n, testnet)).toBe(CONTRACT_OUTPUT);
  });

  it("binds the amount and the network", () => {
    expect(build(111n, testnet)).not.toBe(CONTRACT_OUTPUT);
    expect(build(110n, "Public Global Stellar Network ; September 2015")).not.toBe(CONTRACT_OUTPUT);
  });
});
