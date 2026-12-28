import { COMMITMENT_PAYLOAD_WASM_HASH, buildCommitmentPayload } from "@inferenx/shared";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ChainUnavailableError,
  InMemoryChannelStore,
  RpcChainChannelService,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
} from "../src/index.js";

const CHANNEL_ID = "CDCDP5CBHWKRRSPDUCDUNEXNBFZRU5IKMOYJCVBSLNHNWJRBX56LY467";
const gateway = Keypair.random();
const signer = Keypair.random();

const config = loadGatewayConfig({
  NODE_ENV: "development",
  CHAIN_NETWORK: "testnet",
  GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
  GATEWAY_SIGNER_SECRET_KEY: gateway.secret(),
  EXPECTED_CHANNEL_WASM_HASH: COMMITMENT_PAYLOAD_WASM_HASH,
  UPSTREAM_PROVIDER: "mock",
});

function sign(amount: bigint): string {
  const payload = buildCommitmentPayload({
    channelId: CHANNEL_ID,
    cumulativeAmountUnits: amount,
    networkPassphrase: config.networkPassphrase,
  });
  return Buffer.from(signer.sign(Buffer.from(payload))).toString("hex");
}

/** The real chain service on top of a fake RPC server that counts calls. */
function chainWithFakeRpc() {
  const rpcState = { reads: 0, failing: false, closeLedger: undefined as number | undefined };
  const chain = new RpcChainChannelService(config);
  const storage = () => [
    {
      key: { vec: [{ sym: "CommitmentKey" }] },
      val: { bytes: new Uint8Array(StrKey.decodeEd25519PublicKey(signer.publicKey())) },
    },
    { key: { vec: [{ sym: "CloseEffectiveAtLedger" }] }, val: { u32: rpcState.closeLedger } },
  ];
  const server = {
    async getLedgerEntries() {
      rpcState.reads += 1;
      if (rpcState.failing) throw new Error("socket hang up");
      const wasmHash = new Uint8Array(Buffer.from(COMMITMENT_PAYLOAD_WASM_HASH, "hex"));
      const instance = { executable: { wasmHash }, storage: storage() };
      return { entries: [{ val: { toXdrObject: () => ({ contractData: { val: { instance } } }) } }] };
    },
    async simulateTransaction() {
      throw new Error("commitment verification must not simulate");
    },
  };
  Object.assign(chain, { servers: [server] });
  const verify = (amount: bigint, signature = sign(amount)) =>
    chain.verifyCommitment(CHANNEL_ID, signer.publicKey(), amount, signature);
  return { chain, rpcState, verify };
}

afterEach(() => vi.restoreAllMocks());

describe("commitment verification", () => {
  it("verifies a burst of commitments with one RPC read", async () => {
    const { rpcState, verify } = chainWithFakeRpc();
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => verify(BigInt(i + 1))));
    expect(results.every((r) => r.valid)).toBe(true);
    expect(rpcState.reads).toBe(1);
  });

  it("asks the second node when the first one fails", async () => {
    const { chain, verify } = chainWithFakeRpc();
    const [healthy] = (chain as unknown as { servers: unknown[] }).servers;
    const asked: string[] = [];
    const faulty = {
      getLedgerEntries: async () => {
        asked.push("faulty");
        throw { code: -32603, message: "could not load the ledger" };
      },
    };
    Object.assign(chain, { servers: [faulty, healthy] });
    expect((await verify(1n)).valid).toBe(true);
    expect(asked).toEqual(["faulty"]);
  });

  it("rejects a signature over a different amount", async () => {
    const { verify } = chainWithFakeRpc();
    expect((await verify(100n, sign(99n))).valid).toBe(false);
  });

  it("notices a dispute once the cached state expires", async () => {
    const { rpcState, verify } = chainWithFakeRpc();
    expect((await verify(1n)).valid).toBe(true);
    rpcState.closeLedger = 1234;
    const later = Date.now() + 5_001;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect(await verify(2n)).toMatchObject({ valid: false, closeEffectiveAtLedger: 1234 });
  });

  it("does not cache an RPC failure", async () => {
    const { rpcState, verify } = chainWithFakeRpc();
    rpcState.failing = true;
    await expect(verify(1n)).rejects.toThrow(ChainUnavailableError);
    rpcState.failing = false;
    expect((await verify(1n)).valid).toBe(true);
  });
});

describe("POST /v1/channels/:id/commit", () => {
  it("answers a retryable 503 while the RPC is down, then accepts the same commitment", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { chain, rpcState } = chainWithFakeRpc();
    const store = new InMemoryChannelStore();
    await store.registerChannel({
      channelId: CHANNEL_ID,
      network: "testnet",
      token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      assetCode: "XLM",
      funder: Keypair.random().publicKey(),
      recipient: gateway.publicKey(),
      commitmentKey: signer.publicKey(),
      depositedUnits: "10000000",
      withdrawnUnits: "0",
      latestCommittedUnits: "0",
      latestSignatureHex: "",
      status: "OPEN",
      refundWaitingPeriodLedgers: 10,
      closeEffectiveAtLedger: null,
      closeSends: 0,
      tokensMetered: 0,
      updatedAt: new Date().toISOString(),
    });
    const app = createGatewayApp({ config, store, chain: chain as ChainChannelService, receiptSigner: gateway });
    const commit = () =>
      app.request(`/v1/channels/${CHANNEL_ID}/commit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cumulativeAmountUnits: "100", signatureHex: sign(100n) }),
      });

    rpcState.failing = true;
    const down = await commit();
    expect([down.status, down.headers.get("retry-after")]).toEqual([503, "1"]);
    expect(await down.json()).toMatchObject({ error: "CHAIN_UNAVAILABLE", retryable: true });
    expect((await store.getChannel(CHANNEL_ID))?.latestCommittedUnits).toBe("0");

    rpcState.failing = false;
    expect((await commit()).status).toBe(200);
    expect((await store.getChannel(CHANNEL_ID))?.latestCommittedUnits).toBe("100");
  });
});
