import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  buildCreateSmartWalletOperation,
  buildWalletSignatureScVal,
  detectPaymentChallenge,
  executeStellarCheckout,
  parseAgentWalletError,
  parseWwwAuthenticatePayment,
} from "../src/index.js";

describe("smart-wallet helpers", () => {
  it("parses AgentWallet ContractError codes cleanly", () => {
    expect(parseAgentWalletError("HostError: Error(Contract, #4)")).toMatchObject({
      code: 4,
      name: "MerchantNotApproved",
    });
    expect(parseAgentWalletError("HostError: Error(Contract, #7)")).toMatchObject({
      code: 7,
      name: "DailyBudgetExceeded",
    });
    expect(parseAgentWalletError("HostError: Error(Contract, #3)")).toMatchObject({
      code: 3,
      name: "ActionNotAllowed",
    });
  });

  it("encodes WalletSignature ScVal with public_key and signature fields", () => {
    const kp = Keypair.random();
    const payload = Buffer.alloc(32, 7);
    const scVal = buildWalletSignatureScVal(kp, payload);
    expect(scVal).toBeDefined();
    expect(scVal.toXDR().length).toBeGreaterThan(96);
  });

  it("builds AgentWalletFactory::create_wallet operation for 1-click deployment", () => {
    const owner = Keypair.random().publicKey();
    const agent = Keypair.random().publicKey();
    const merchant = Keypair.random().publicKey();
    const factoryId = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
    const tokenId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const { operation, salt } = buildCreateSmartWalletOperation({
      walletFactoryContractId: factoryId,
      ownerPublicKey: owner,
      agentPublicKey: agent,
      dailyBudgetUnits: 5_000_000n,
      maxTxAmountUnits: 1_000_000n,
      approvedMerchants: [merchant],
      approvedFactories: [factoryId],
      approvedTokens: [tokenId],
    });
    expect(salt.length).toBe(32);
    expect(operation).toBeDefined();
  });
});

describe("universal Stellar x402 + MPP checkout engine", () => {
  it("parses IETF WWW-Authenticate Payment headers", () => {
    const parsed = parseWwwAuthenticatePayment(
      'Payment method="stellar", intent="channel", network="testnet", recipient="GABC", asset="CXYZ", currency="XLM", amount="10000"',
    );
    expect(parsed).toMatchObject({
      method: "stellar",
      intent: "channel",
      network: "testnet",
      recipient: "GABC",
      asset: "CXYZ",
      currency: "XLM",
      amount: "10000",
    });
  });

  it("detects x402 v2 PAYMENT-REQUIRED headers", () => {
    const x402Payload = {
      x402Version: 2,
      resource: { url: "https://api.example.com/paid" },
      accepts: [
        {
          scheme: "exact",
          network: "stellar:testnet",
          asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
          amount: "25000",
          payTo: Keypair.random().publicKey(),
          maxTimeoutSeconds: 60,
          extra: { feePayer: Keypair.random().publicKey() },
        },
      ],
    };
    const headers = new Headers({
      "payment-required": Buffer.from(JSON.stringify(x402Payload)).toString("base64"),
    });
    const detected = detectPaymentChallenge(headers, "");
    expect(detected?.protocol).toBe("x402-v2");
    if (detected?.protocol === "x402-v2") {
      expect(detected.amountUnits).toBe(25000n);
      expect(detected.network).toBe("testnet");
      expect(detected.feePayer).toBeDefined();
    }
  });

  it("executes x402 v2 checkout with PAYMENT-SIGNATURE and enforces maxAmountUnits", async () => {
    const payTo = Keypair.random().publicKey();
    const x402Body = {
      x402Version: 2,
      resource: { url: "https://merchant.example/data" },
      accepts: [
        {
          scheme: "exact",
          network: "stellar:testnet",
          asset: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
          amount: "50000",
          payTo,
          maxTimeoutSeconds: 60,
          extra: {},
        },
      ],
    };

    let receivedSignatureHeader: string | null = null;
    const mockFetch: typeof fetch = async (_input, init) => {
      const hdrs = new Headers(init?.headers);
      const sig = hdrs.get("payment-signature");
      if (!sig) {
        return new Response("Payment Required", {
          status: 402,
          headers: {
            "payment-required": Buffer.from(JSON.stringify(x402Body)).toString("base64"),
          },
        });
      }
      receivedSignatureHeader = sig;
      const respReceipt = Buffer.from(
        JSON.stringify({ success: true, transaction: "abc123txhash" }),
      ).toString("base64");
      return new Response(JSON.stringify({ ok: true, secret: "paid-data" }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "payment-response": respReceipt,
        },
      });
    };

    // Enforce maxAmountUnits cap
    await expect(
      executeStellarCheckout({
        url: "https://merchant.example/data",
        maxAmountUnits: 10000n,
        fetchImpl: mockFetch,
        x402TxBuilder: async () => "MOCK_XDR",
      }),
    ).rejects.toThrow("exceeds --max-amount cap");

    // Succeeds within cap
    const result = await executeStellarCheckout({
      url: "https://merchant.example/data",
      maxAmountUnits: 100000n,
      fetchImpl: mockFetch,
      x402TxBuilder: async () => "AAAA_MOCK_SIGNED_SOROBAN_XDR",
    });
    expect(result.paid).toBe(true);
    expect(result.protocol).toBe("x402-v2");
    expect(result.status).toBe(200);
    expect(result.txHash).toBe("abc123txhash");
    expect(JSON.parse(result.body)).toEqual({ ok: true, secret: "paid-data" });
    expect(receivedSignatureHeader).toBeTruthy();

    const decodedSig = JSON.parse(
      Buffer.from(receivedSignatureHeader!, "base64").toString("utf8"),
    ) as { x402Version: number; payload: { transaction: string } };
    expect(decodedSig.x402Version).toBe(2);
    expect(decodedSig.payload.transaction).toBe("AAAA_MOCK_SIGNED_SOROBAN_XDR");
  });

  it("executes MPP charge checkout with Authorization: Payment credential", async () => {
    const recipient = Keypair.random().publicKey();
    let receivedAuth = "";
    const mockFetch: typeof fetch = async (_input, init) => {
      const hdrs = new Headers(init?.headers);
      const auth = hdrs.get("authorization");
      if (!auth) {
        return new Response("Payment Required", {
          status: 402,
          headers: {
            "www-authenticate": `Payment method="stellar", intent="charge", network="testnet", recipient="${recipient}", asset="CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", currency="XLM", amount="15000"`,
          },
        });
      }
      receivedAuth = auth;
      return new Response(JSON.stringify({ paid: "yes" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await executeStellarCheckout({
      url: "https://merchant.example/charge-api",
      maxAmountUnits: 50000n,
      fetchImpl: mockFetch,
      mppChargePayer: async () => ({ txHash: "deadbeef1234", explorerUrl: "https://stellar.expert/explorer/testnet/tx/deadbeef1234" }),
    });
    expect(result.paid).toBe(true);
    expect(result.protocol).toBe("mpp-charge");
    expect(result.txHash).toBe("deadbeef1234");
    expect(receivedAuth).toContain('intent="charge"');
    expect(receivedAuth).toContain('txHash="deadbeef1234"');
  });
});
