import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signChannelAuthHeaders } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { Redis } from "ioredis";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FileBackedChannelStore,
  GatewayDrain,
  InMemoryChannelStore,
  MockUpstreamProvider,
  RESERVATION_TTL_MS,
  RedisChannelStore,
  UNTRACKED_RESERVATION_GRACE_MS,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
  type ChannelStore,
  type StoredChannelRecord,
} from "../src/index.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function channel(overrides: Partial<StoredChannelRecord> = {}): StoredChannelRecord {
  return {
    channelId: CHANNEL_ID,
    network: "testnet",
    token: ASSET_ID,
    assetCode: "XLM",
    funder: Keypair.random().publicKey(),
    recipient: Keypair.random().publicKey(),
    commitmentKey: Keypair.random().publicKey(),
    depositedUnits: "10000000",
    withdrawnUnits: "0",
    latestCommittedUnits: "1000",
    latestSignatureHex: "ab".repeat(64),
    status: "OPEN",
    refundWaitingPeriodLedgers: 10,
    closeEffectiveAtLedger: null,
    closeSends: 0,
    tokensMetered: 0,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

let clockOffset = 0;
function advance(ms: number): void {
  clockOffset += ms;
  const real = performance.timeOrigin;
  vi.spyOn(Date, "now").mockImplementation(() => Math.floor(real + performance.now()) + clockOffset);
}
afterEach(() => {
  vi.restoreAllMocks();
  clockOffset = 0;
});

const stores: Array<[string, () => Promise<ChannelStore>]> = [
  ["in-memory", async () => new InMemoryChannelStore()],
  [
    "file-backed",
    async () => new FileBackedChannelStore(join(mkdtempSync(join(tmpdir(), "ifx-")), "db.json")),
  ],
];
// Set TEST_REDIS_URL to a disposable Redis to cover the Lua scripts as well.
if (process.env.TEST_REDIS_URL) {
  stores.push([
    "redis",
    async () => {
      const redis = new Redis(process.env.TEST_REDIS_URL!);
      await redis.del(`inferenx:testnet:channel:${CHANNEL_ID}`);
      return new RedisChannelStore(redis, "testnet");
    },
  ]);
}

describe.each(stores)("reservation leases (%s store)", (_name, makeStore) => {
  it("releases an abandoned reservation after its lease and keeps a renewed one", async () => {
    const store = await makeStore();
    await store.registerChannel(channel());
    await store.reserveBudget(CHANNEL_ID, 300n, "dead");
    await store.reserveBudget(CHANNEL_ID, 200n, "alive");
    await store.reserveBudget(CHANNEL_ID, 50n, "alive");
    expect((await store.releaseExpiredReservations(CHANNEL_ID))?.reservedUnits).toBe("550");

    advance(RESERVATION_TTL_MS - 1000);
    await store.renewReservation(CHANNEL_ID, "alive");
    advance(2000);
    expect((await store.releaseExpiredReservations(CHANNEL_ID))?.reservedUnits).toBe("250");

    const done = await store.reconcileBudget(CHANNEL_ID, 250n, 120n, 1, 1, "alive");
    expect([done?.reservedUnits, done?.billedUnits]).toEqual(["0", "120"]);
    await store.closeConnection?.();
  });

  it("frees expired budget for the next request and never releases it twice", async () => {
    const store = await makeStore();
    await store.registerChannel(channel());
    await store.reserveBudget(CHANNEL_ID, 900n, "dead");
    expect((await store.reserveBudget(CHANNEL_ID, 400n, "next")).ok).toBe(false);
    advance(RESERVATION_TTL_MS + 1);
    expect((await store.reserveBudget(CHANNEL_ID, 400n, "next")).ok).toBe(true);

    // The first request turns up late: it is still billed, but must not free "next".
    const late = await store.reconcileBudget(CHANNEL_ID, 900n, 100n, 1, 1, "dead");
    expect([late?.reservedUnits, late?.billedUnits]).toEqual(["400", "100"]);
    await store.closeConnection?.();
  });

  it("releases units an older gateway left behind, but only after the grace period", async () => {
    const store = await makeStore();
    await store.registerChannel(channel({ reservedUnits: "870" }));
    expect((await store.releaseExpiredReservations(CHANNEL_ID))?.reservedUnits).toBe("870");
    advance(UNTRACKED_RESERVATION_GRACE_MS - 1000);
    expect((await store.releaseExpiredReservations(CHANNEL_ID))?.reservedUnits).toBe("870");
    advance(2000);
    expect((await store.releaseExpiredReservations(CHANNEL_ID))?.reservedUnits).toBe("0");
    await store.closeConnection?.();
  });
});

describe.each(stores)("channel status (%s store)", (_name, makeStore) => {
  it("never moves back because of an older answer from the chain", async () => {
    const store = await makeStore();
    await store.registerChannel(channel());
    const old = { status: "OPEN" as const, closeEffectiveAtLedger: null };
    await store.prepareClose(CHANNEL_ID, 10, true);
    expect((await store.updateOnChainSnapshot(CHANNEL_ID, old))?.status).toBe("CLOSING");
    expect((await store.restoreOpen(CHANNEL_ID))?.status).toBe("OPEN");

    const disputed = await store.updateOnChainSnapshot(CHANNEL_ID, { status: "CLOSING", closeEffectiveAtLedger: 7 });
    expect([disputed?.status, disputed?.closeEffectiveAtLedger]).toEqual(["CLOSING", 7]);
    const after = await store.updateOnChainSnapshot(CHANNEL_ID, old);
    expect([after?.status, after?.closeEffectiveAtLedger]).toEqual(["CLOSING", 7]);
    expect((await store.restoreOpen(CHANNEL_ID))?.status).toBe("CLOSING");

    expect((await store.updateOnChainSnapshot(CHANNEL_ID, { status: "CLOSED" }))?.status).toBe("CLOSED");
    expect((await store.updateOnChainSnapshot(CHANNEL_ID, { status: "CLOSING" }))?.status).toBe("CLOSED");
    expect((await store.restoreOpen(CHANNEL_ID))?.status).toBe("CLOSED");
    await store.closeConnection?.();
  });

  it("counts down again what was not used", async () => {
    const store = await makeStore();
    const key = `test-${crypto.randomUUID()}`;
    await store.countToday(key, 1);
    await store.countToday(key, -1);
    expect(await store.countToday(key, 0)).toBe(0);
    await store.closeConnection?.();
  });
});

describe.each(stores)("payout records (%s store)", (_name, makeStore) => {
  it("never lowers what was paid out, and counts per day", async () => {
    const store = await makeStore();
    await store.registerChannel(channel());
    const tx = { type: "settle" as const, channelId: CHANNEL_ID, assetCode: "XLM", amountUnits: "1", txHash: "a".repeat(64), explorerUrl: "", timestamp: "" };
    expect((await store.recordSettle(CHANNEL_ID, 1000n, tx))?.withdrawnUnits).toBe("1000");
    expect((await store.recordSettle(CHANNEL_ID, 999n, tx))?.withdrawnUnits).toBe("1000");
    expect((await store.updateOnChainSnapshot(CHANNEL_ID, { withdrawnUnits: "20" }))?.withdrawnUnits).toBe("1000");
    expect((await store.recordClose(CHANNEL_ID, 1200n, tx))?.withdrawnUnits).toBe("1200");

    const key = `test-${crypto.randomUUID()}`;
    expect(await store.countToday(key, 0)).toBe(0);
    await store.countToday(key, 2);
    expect(await store.countToday(key, 1)).toBe(3);
    await store.closeConnection?.();
  });
});

it("keeps the daily counts of the file store over a restart", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "ifx-")), "db.json");
  await new FileBackedChannelStore(file).countToday("sponsor-open", 7);
  expect(await new FileBackedChannelStore(file).countToday("sponsor-open", 0)).toBe(7);
});

/** Throws when aborted, as the fetch-based providers do. */
class AbortingUpstream extends MockUpstreamProvider {
  override async *streamChatCompletion(
    ...args: Parameters<MockUpstreamProvider["streamChatCompletion"]>
  ): ReturnType<MockUpstreamProvider["streamChatCompletion"]> {
    yield* super.streamChatCompletion(...args);
    args[1]?.throwIfAborted();
  }
}

async function harness(tokens: number, chunkDelayMs: number) {
  const gateway = Keypair.random();
  const commitment = Keypair.random();
  const store = new InMemoryChannelStore();
  await store.registerChannel(
    channel({ commitmentKey: commitment.publicKey(), latestCommittedUnits: "5000000" }),
  );
  const chain: ChainChannelService = {
    async getOnChainState() {
      return {
        from: Keypair.random().publicKey(),
        to: gateway.publicKey(),
        token: ASSET_ID,
        depositedUnits: 10_000_000n,
        withdrawnUnits: 0n,
        balanceUnits: 10_000_000n,
        refundWaitingPeriodLedgers: 10,
        closeEffectiveAtLedger: null,
      };
    },
    async verifyCommitment() {
      return { valid: true, closeEffectiveAtLedger: null };
    },
    async settleChannel() {
      return { txHash: "a".repeat(64), explorerUrl: "https://x/a" };
    },
    async closeChannel() {
      return { txHash: "b".repeat(64), explorerUrl: "https://x/b" };
    },
  };
  const drain = new GatewayDrain();
  const app = createGatewayApp({
    config: loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
      GATEWAY_SIGNER_SECRET_KEY: gateway.secret(),
      UPSTREAM_PROVIDER: "mock",
    }),
    store,
    chain,
    drain,
    receiptSigner: gateway,
    upstream: new AbortingUpstream({
      chunkDelayMs,
      promptTokens: 20,
      tokens: Array.from({ length: tokens }, (_, i) => `t${i} `),
    }),
  });
  const post = async (path: string, body?: string): Promise<Response> =>
    app.request(path, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-inferenx-channel-id": CHANNEL_ID,
        "x-mpp-mode": "stream-checkpoint",
        ...signChannelAuthHeaders({
          method: "POST",
          path,
          channelId: CHANNEL_ID,
          commitmentKeypair: commitment,
          body,
        }),
      },
    });
  const chat = (stream: boolean) =>
    post(
      "/v1/chat/completions",
      JSON.stringify({
        model: "anthropic/claude-sonnet-4",
        stream,
        max_tokens: 1000,
        messages: [{ role: "user", content: "hi" }],
      }),
    );
  return { store, drain, post, chat };
}

describe("closing a channel with reserved budget", () => {
  it("refuses while a lease is live and succeeds once an abandoned one expires", async () => {
    const { store, post } = await harness(1, 0);
    await store.reserveBudget(CHANNEL_ID, 870n, "lost-in-a-restart");
    const path = `/v1/channels/${CHANNEL_ID}/close`;
    const body = JSON.stringify({
      finalCommitmentUnits: "0",
      finalCommitmentSignatureHex: "ab".repeat(64),
    });
    expect((await post(path, body)).status).toBe(409);
    advance(RESERVATION_TTL_MS + 1);
    expect((await post(path, body)).status).toBe(200);
  });
});

describe("shutdown", () => {
  it("lets short requests finish, then bills what a long stream emitted and frees its budget", async () => {
    const { store, drain, chat } = await harness(5000, 2);
    const res = await chat(true);
    const body = res.text();
    await new Promise((r) => setTimeout(r, 100));
    expect(await drain.drain({ graceMs: 50, settleMs: 2000 })).toBe(0);
    const text = await body;
    expect(text).toContain("gateway_shutdown");
    expect(text).toContain("event: mpp_receipt");
    const rec = await store.getChannel(CHANNEL_ID);
    expect(BigInt(rec?.billedUnits ?? "0")).toBeGreaterThan(0n);
    expect(rec?.reservedUnits).toBe("0");
  });

  it("does not bill a non-streaming request that never got its answer", async () => {
    const { store, drain, chat } = await harness(5000, 2);
    const pending = chat(false);
    await new Promise((r) => setTimeout(r, 100));
    await drain.drain({ graceMs: 10, settleMs: 2000 });
    expect((await pending).status).toBeGreaterThanOrEqual(500);
    const rec = await store.getChannel(CHANNEL_ID);
    expect([rec?.billedUnits, rec?.reservedUnits]).toEqual(["0", "0"]);
  });

  it("refuses new inference while draining", async () => {
    const { drain, chat } = await harness(10, 0);
    await drain.drain({ graceMs: 0, settleMs: 0 });
    const res = await chat(true);
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("10");
  });
});
