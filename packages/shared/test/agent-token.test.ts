import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  AGENT_TOKEN_PREFIX,
  decodeAgentToken,
  encodeAgentToken,
} from "../src/agent-token.js";

const SAMPLE_CHANNEL = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";

describe("@inferenx/shared agent-token", () => {
  it("round-trips a scoped channel credential without exposing any funder secret", () => {
    const kp = Keypair.random();
    const token = encodeAgentToken({
      network: "mainnet",
      gatewayUrl: "https://api.inferenx.incepture.dev/",
      channelId: SAMPLE_CHANNEL,
      assetCode: "usdc",
      commitmentSecret: kp.secret(),
    });

    expect(token.startsWith(AGENT_TOKEN_PREFIX)).toBe(true);
    const decoded = decodeAgentToken(token);
    expect(decoded).toEqual({
      v: 1,
      network: "mainnet",
      gatewayUrl: "https://api.inferenx.incepture.dev",
      channelId: SAMPLE_CHANNEL,
      assetCode: "USDC",
      commitmentSecret: kp.secret(),
    });
  });

  it("rejects malformed prefixes, non-HTTPS remote gateway URLs, or invalid channel/secret formats", () => {
    expect(() => decodeAgentToken("not_a_token")).toThrow(/expected prefix/i);
    expect(() => decodeAgentToken(`${AGENT_TOKEN_PREFIX}!!!invalid!!!`)).toThrow();
    expect(() =>
      encodeAgentToken({
        network: "mainnet",
        gatewayUrl: "http://evil.example.com",
        channelId: SAMPLE_CHANNEL,
        assetCode: "USDC",
        commitmentSecret: Keypair.random().secret(),
      }),
    ).toThrow(/https/i);
    // Loopback HTTP is still allowed for local dev
    expect(() =>
      encodeAgentToken({
        network: "testnet",
        gatewayUrl: "http://127.0.0.1:8787",
        channelId: SAMPLE_CHANNEL,
        assetCode: "XLM",
        commitmentSecret: Keypair.random().secret(),
      }),
    ).not.toThrow();
    expect(() =>
      encodeAgentToken({
        network: "mainnet",
        gatewayUrl: "https://api.inferenx.incepture.dev",
        channelId: "GBADADDRESS",
        assetCode: "USDC",
        commitmentSecret: Keypair.random().secret(),
      }),
    ).toThrow();
  });
});
