import { Contract, Keypair, Networks, nativeToScVal, type xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeExplorerUrl, openChannelInBrowser, signCommitmentBrowser } from "../../web/src/lib/gateway.js";
import { TESTNET_ASSETS } from "../src/assets.js";
import { TRUSTED_CHANNEL_FACTORIES, buildCommitmentPayload } from "../src/commitment.js";
import { verifyEoaSimulationAuthAndFee } from "../src/simulation-auth.js";

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const XLM = TESTNET_ASSETS.find((a) => a.code === "XLM")!.contractId;
const USDC = TESTNET_ASSETS.find((a) => a.code === "USDC")!.contractId;

afterEach(() => vi.unstubAllGlobals());

describe("what the website signs", () => {
  it("builds a payment itself and asks no server what to sign", async () => {
    const asked = vi.fn();
    vi.stubGlobal("fetch", asked);
    const key = Keypair.random();
    const signature = await signCommitmentBrowser({ channelId: CHANNEL_ID, cumulativeAmountUnits: 108n, network: "testnet", commitmentKeypair: key });
    const payload = buildCommitmentPayload({ channelId: CHANNEL_ID, cumulativeAmountUnits: 108n, networkPassphrase: Networks.TESTNET });
    expect(key.verify(Buffer.from(payload), Buffer.from(signature, "hex"))).toBe(true);
    expect(asked).not.toHaveBeenCalled();
  });

  it("checks a prepared transaction in a browser, where there is no Buffer", () => {
    const call = new Contract(CHANNEL_ID).call("top_up", nativeToScVal(5n, { type: "i128" }));
    const expectedHostFunction = (call as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction;
    vi.stubGlobal("Buffer", undefined);
    const check = (minResourceFee: string) => () => verifyEoaSimulationAuthAndFee({ rawAuthEntries: [], expectedHostFunction, minResourceFee });
    expect(check("100000")).not.toThrow();
    expect(check("50000001")).toThrow(/excessive/);
  });

  it("opens no channel on the word of a dishonest gateway", async () => {
    const honest = {
      network: "testnet",
      channelFactoryContract: [...TRUSTED_CHANNEL_FACTORIES.testnet][0],
      defaultAssetContract: XLM,
      gatewayRecipientPublicKey: Keypair.random().publicKey(),
      minRefundWaitingPeriodLedgers: 10,
    };
    let hosts: string[] = [];
    const open = async (health: object, asset: { assetContractId?: string; assetCode?: string } = {}) => {
      const signTransaction = vi.fn();
      hosts = [];
      vi.stubGlobal("fetch", async (input: unknown) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        hosts.push(url.host);
        if (url.pathname === "/health") return Response.json({ ...honest, ...health });
        return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32600, message: "the Stellar node was asked" } });
      });
      const reason = await openChannelInBrowser({
        network: "testnet",
        gatewayUrl: "https://gateway.example",
        funderPublicKey: Keypair.random().publicKey(),
        signTransaction,
        ...asset,
      }).then(() => "opened", (err: Error) => err.message);
      expect(signTransaction).not.toHaveBeenCalled();
      return { reason, onlyGateway: hosts.every((h) => h === "gateway.example") };
    };
    expect(await open({ channelFactoryContract: CHANNEL_ID })).toMatchObject({ reason: expect.stringMatching(/contract that Inferenx does not know/), onlyGateway: true });
    expect(await open({ minRefundWaitingPeriodLedgers: 2_000_000_000 })).toMatchObject({ reason: expect.stringMatching(/too long/), onlyGateway: true });
    expect(await open({ defaultAssetContract: CHANNEL_ID })).toMatchObject({ reason: expect.stringMatching(/wrong address/), onlyGateway: true });
    expect(await open({}, { assetContractId: USDC, assetCode: "XLM" })).toMatchObject({ reason: expect.stringMatching(/wrong address/), onlyGateway: true });
    // An honest one gets past these checks, to the Stellar node. The new account is not there yet, so do not wait.
    void open({}, { assetContractId: XLM, assetCode: "NATIVE" });
    await vi.waitFor(() => expect(hosts).toContain("soroban-testnet.stellar.org"));
  });

  it("links only to the explorer", () => {
    const real = `https://stellar.expert/explorer/testnet/tx/${"a".repeat(64)}`;
    expect(normalizeExplorerUrl(real, "a".repeat(64), "testnet")).toBe(real);
    for (const url of ["javascript:alert(1)", "http://stellar.expert/x", "https://evil.example/tx/1", "https://stellar.expert.evil.example/x", undefined]) {
      expect(normalizeExplorerUrl(url, "a".repeat(64), "testnet")).toBe(real);
    }
  });
});
