import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  InMemoryChannelStore,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
} from "../src/index.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";

function gateway() {
  const recipient = Keypair.random();
  const app = createGatewayApp({
    config: loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: recipient.publicKey(),
      GATEWAY_SIGNER_SECRET_KEY: recipient.secret(),
      UPSTREAM_PROVIDER: "mock",
      RATE_LIMIT_MAX_PER_MINUTE: "10",
      COMMIT_RATE_LIMIT_MAX_PER_MINUTE: "20",
    }),
    store: new InMemoryChannelStore(),
    chain: {} as ChainChannelService,
    receiptSigner: recipient,
  });
  const statuses = async (count: number, path: string, method = "GET"): Promise<Response[]> => {
    const responses: Response[] = [];
    for (let i = 0; i < count; i += 1) responses.push(await app.request(path, { method }));
    return responses;
  };
  return { statuses };
}

const limited = (responses: Response[]) => responses.filter((r) => r.status === 429).length;

describe("rate limits", () => {
  it("gives commits their own allowance", async () => {
    const { statuses } = gateway();
    expect(limited(await statuses(15, "/v1/assets"))).toBe(5);
    // Other requests are exhausted, but payments still go through, up to their own limit.
    const commits = await statuses(25, `/v1/channels/${CHANNEL_ID}/commit`, "POST");
    expect(limited(commits)).toBe(5);
    expect(Number(commits.at(-1)?.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("does not let commits use up the allowance for other requests", async () => {
    const { statuses } = gateway();
    await statuses(25, `/v1/channels/${CHANNEL_ID}/commit`, "POST");
    expect(limited(await statuses(10, "/v1/assets"))).toBe(0);
  });

  it("counts lookalike paths as ordinary requests", async () => {
    const { statuses } = gateway();
    expect(limited(await statuses(12, `/v1/channels/${CHANNEL_ID}/commit`))).toBe(2);
    expect(limited(await statuses(1, "/v1/channels/x/y/commit", "POST"))).toBe(1);
  });
});
