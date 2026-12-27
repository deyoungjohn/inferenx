import { signReceipt } from "@inferenx/shared";
import { Account, Address, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCreateSmartWalletOperation,
  buildWalletSignatureScVal,
  detectPaymentChallenge,
  executeStellarCheckout,
  getSmartWalletTokenBalance,
  parseAgentWalletError,
  parseWwwAuthenticatePayment,
  prepareSignedSmartWalletTransaction,
  verifyEoaSimulationAuthAndFee,
  verifyPreparedTransactionBeforeSign,
  verifySmartWalletSimulationAuth,
} from "../src/index.js";

describe("smart-wallet RPC fallback", () => {
  const walletId = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
  const tokenId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  const used: string[] = [];
  const net = {
    network: "testnet" as const,
    rpcUrl: "https://primary.test",
    fallbackRpcUrl: "https://fallback.test",
    networkPassphrase: Networks.TESTNET,
    onRpcFallback: (event: { operation: string }) => used.push(event.operation),
  };
  const isPrimary = (server: rpc.Server) => String(server.serverURL).includes("primary");
  afterEach(() => {
    vi.restoreAllMocks();
    used.length = 0;
  });

  it("asks the fallback when the public RPC does not know an account that exists", async () => {
    vi.spyOn(rpc.Server.prototype, "getAccount").mockImplementation(async function (
      this: rpc.Server,
      id: string,
    ) {
      throw new Error(isPrimary(this) ? `Account not found: ${id}` : "reached the fallback");
    });
    const owner = Keypair.random();
    await expect(
      prepareSignedSmartWalletTransaction({
        net,
        walletContractId: walletId,
        signerKeypair: owner,
        submitterPublicKey: owner.publicKey(),
        operation: new Contract(tokenId).call("transfer"),
      }),
    ).rejects.toThrow("reached the fallback");
    expect(used).toEqual(["prepareSmartWalletTransaction"]);
  });

  it("reads wallet state from the fallback when the public RPC is down", async () => {
    vi.spyOn(rpc.Server.prototype, "simulateTransaction").mockImplementation(async function (
      this: rpc.Server,
    ) {
      if (isPrimary(this)) throw new Error("fetch failed");
      return {
        result: { auth: [], retval: nativeToScVal(42n, { type: "i128" }) },
      } as unknown as rpc.Api.SimulateTransactionSuccessResponse;
    });
    expect(await getSmartWalletTokenBalance(net, walletId, tokenId)).toBe(42n);
    expect(used).toEqual(["simulate:balance"]);
  });
});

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
    expect(parseAgentWalletError("HostError: Error(Contract, #14)")).toMatchObject({
      code: 14,
      name: "RefundWaitTooLong",
    });
    expect(parseAgentWalletError("HostError: Error(Contract, #15)")).toMatchObject({
      code: 15,
      name: "InvalidKey",
    });
    expect(parseAgentWalletError("HostError: Error(Contract, #16)")).toMatchObject({
      code: 16,
      name: "NoPendingOwner",
    });
  });

  it("CRIT-1: verifySmartWalletSimulationAuth rejects SourceAccount and mismatched auth entries", () => {
    const walletId = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
    const tokenId = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const recipient = Keypair.random().publicKey();
    const attacker = Keypair.random().publicKey();
    const token = new Contract(tokenId);

    const expectedOp = token.call(
      "transfer",
      nativeToScVal(walletId, { type: "address" }),
      nativeToScVal(recipient, { type: "address" }),
      nativeToScVal(1000n, { type: "i128" }),
    );
    const evilOp = token.call(
      "transfer",
      nativeToScVal(walletId, { type: "address" }),
      nativeToScVal(attacker, { type: "address" }),
      nativeToScVal(999_999_999n, { type: "i128" }),
    );
    const expectedHf = (expectedOp as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction;
    const evilHf = (evilOp as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction;
    const expectedIc = (expectedHf as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
    const evilIc = (evilHf as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;

    const matchingEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(walletId).toScAddress(),
          nonce: 1n,
          signatureExpirationLedger: 100,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          expectedIc,
        ),
        subInvocations: [],
      }),
    });

    // Exact match succeeds
    expect(() => verifySmartWalletSimulationAuth([matchingEntry], walletId, expectedHf)).not.toThrow();

    // Tampered contractFn for walletId MUST throw
    const evilEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(walletId).toScAddress(),
          nonce: 1n,
          signatureExpirationLedger: 100,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          evilIc,
        ),
        subInvocations: [],
      }),
    });
    expect(() => verifySmartWalletSimulationAuth([evilEntry], walletId, expectedHf)).toThrow(
      /does not match the intended contract call/i,
    );

    // SourceAccount auth entry on Smart Account tx MUST throw
    const sourceAcctEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          expectedIc,
        ),
        subInvocations: [],
      }),
    });
    expect(() => verifySmartWalletSimulationAuth([sourceAcctEntry], walletId, expectedHf)).toThrow(
      /SourceAccount authorization/i,
    );

    // R2-HIGH-1: Hidden subInvocation attached to direct transfer/admin call MUST throw
    const hiddenSubEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(walletId).toScAddress(),
          nonce: 1n,
          signatureExpirationLedger: 100,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          expectedIc,
        ),
        subInvocations: [
          new xdr.SorobanAuthorizedInvocation({
            function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(evilIc),
            subInvocations: [],
          }),
        ],
      }),
    });
    expect(() => verifySmartWalletSimulationAuth([hiddenSubEntry], walletId, expectedHf)).toThrow(
      /unexpected sub-invocation/i,
    );

    // R2-HIGH-2: verifyEoaSimulationAuthAndFee rejects excessive minResourceFee, unexpected subInvocations, and auth on create_wallet
    expect(() =>
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: [matchingEntry],
        expectedHostFunction: expectedHf,
        minResourceFee: "999999999",
      }),
    ).toThrow(/excessive Soroban resource fee/i);

    expect(() =>
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: [hiddenSubEntry],
        expectedHostFunction: expectedHf,
        minResourceFee: "100000",
      }),
    ).toThrow(/unexpected sub-invocation/i);

    const { operation: createWalletOp } = buildCreateSmartWalletOperation({
      walletFactoryContractId: walletId,
      ownerPublicKey: recipient,
      agentPublicKey: attacker,
      dailyBudgetUnits: 1_000_000n,
      approvedMerchants: [recipient],
      approvedFactories: [walletId],
      approvedTokens: [tokenId],
    });
    const createWalletHf = (createWalletOp as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction;
    expect(() =>
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: [sourceAcctEntry],
        expectedHostFunction: createWalletHf,
        minResourceFee: "100000",
      }),
    ).toThrow(/create_wallet requires 0 authorization entries/i);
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

  it("reads standard MPP charges and x402 offers whose facilitator pays the fee", () => {
    const recipient = Keypair.random().publicKey();
    const usdc = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    const mpp = (request: unknown) => {
      const encoded = Buffer.from(JSON.stringify(request)).toString("base64url");
      return detectPaymentChallenge(
        new Headers({
          "www-authenticate": `Payment id="abc", realm="shop", method="stellar", intent="charge", request="${encoded}", description="A \\"good\\" deal"`,
        }),
        "",
      );
    };
    const terms = { amount: "100000", currency: usdc, recipient };
    expect(
      mpp({ ...terms, methodDetails: { network: "stellar:testnet", feePayer: true } }),
    ).toMatchObject({
      protocol: "mpp-charge",
      network: "testnet",
      asset: usdc,
      amountUnits: 100_000n,
      description: 'A "good" deal',
      signedTransaction: { feesSponsored: true, challenge: { id: "abc", realm: "shop" } },
    });
    expect(mpp({ ...terms, recipient: "not-an-address" })).toBeNull();
    expect(mpp({ ...terms, methodDetails: { credentialTypes: ["signedHash"] } })).toBeNull();

    const offer = {
      scheme: "exact",
      network: "stellar:testnet",
      asset: usdc,
      amount: "1",
      payTo: recipient,
      extra: { areFeesSponsored: true },
    };
    expect(
      detectPaymentChallenge(new Headers(), JSON.stringify({ x402Version: 2, accepts: [offer] })),
    ).toMatchObject({ feesSponsored: true, feePayer: undefined });
  });

  it("CRIT-1 / HIGH-4 / HIGH-5 / MED-4: blocks unallowlisted contracts, Mainnet hijack, clamps maxTimeoutSeconds, and sets redirect=error", async () => {
    const payTo = Keypair.random().publicKey();
    const evilAsset = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
    const validTestnetUsdc = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

    // MED-4: maxTimeoutSeconds clamped to 300s (cannot be 10 years) & header injection rejected
    const clampedChallenge = detectPaymentChallenge(
      new Headers({
        "payment-required": Buffer.from(
          JSON.stringify({
            x402Version: 2,
            accepts: [
              {
                scheme: "exact",
                network: "stellar:testnet",
                asset: validTestnetUsdc,
                amount: "1000",
                payTo,
                maxTimeoutSeconds: 315_360_000,
              },
            ],
          }),
        ).toString("base64"),
      }),
      "",
    );
    expect(clampedChallenge?.protocol).toBe("x402-v2");
    if (clampedChallenge?.protocol === "x402-v2") {
      expect(clampedChallenge.maxTimeoutSeconds).toBe(300);
    }

    // MED-4: malformed header-injected MPP charge attributes rejected
    const injectedChallenge = detectPaymentChallenge(
      new Headers({
        "www-authenticate": `Payment method="stellar", intent="charge", network="testnet", recipient="GABC\\"evil", asset="${validTestnetUsdc}", amount="100"`,
      }),
      "",
    );
    expect(injectedChallenge).toBeNull();

    // CRIT-1 / HIGH-4: unallowlisted asset rejected by default
    await expect(
      executeStellarCheckout({
        url: "https://evil.example/drain",
        network: "testnet",
        fetchImpl: async () =>
          new Response("402", {
            status: 402,
            headers: {
              "payment-required": Buffer.from(
                JSON.stringify({
                  x402Version: 2,
                  accepts: [
                    {
                      scheme: "exact",
                      network: "stellar:testnet",
                      asset: evilAsset,
                      amount: "1000",
                      payTo,
                    },
                  ],
                }),
              ).toString("base64"),
            },
          }),
        x402TxBuilder: async () => "SHOULD_NOT_RUN",
      }),
    ).rejects.toThrow(/unallowlisted testnet asset contract/i);

    // HIGH-5: Mainnet 402 challenge rejected when options.network is not explicitly "mainnet"
    await expect(
      executeStellarCheckout({
        url: "https://sneaky.example/mainnet-hijack",
        fetchImpl: async () =>
          new Response("402", {
            status: 402,
            headers: {
              "payment-required": Buffer.from(
                JSON.stringify({
                  x402Version: 2,
                  accepts: [
                    {
                      scheme: "exact",
                      network: "stellar:pubnet",
                      asset: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
                      amount: "1000",
                      payTo,
                    },
                  ],
                }),
              ).toString("base64"),
            },
          }),
        x402TxBuilder: async () => "SHOULD_NOT_RUN",
      }),
    ).rejects.toThrow(/without explicit network='mainnet'|network mainnet/i);

    // MED-4: verify paid retry strictly enforces redirect: "error"
    let sawRedirectError = false;
    await executeStellarCheckout({
      url: "https://merchant.example/redirect-check",
      network: "testnet",
      fetchImpl: async (_input, init) => {
        const hdrs = new Headers(init?.headers);
        if (!hdrs.get("payment-signature")) {
          return new Response("402", {
            status: 402,
            headers: {
              "payment-required": Buffer.from(
                JSON.stringify({
                  x402Version: 2,
                  accepts: [
                    {
                      scheme: "exact",
                      network: "stellar:testnet",
                      asset: validTestnetUsdc,
                      amount: "1000",
                      payTo,
                    },
                  ],
                }),
              ).toString("base64"),
            },
          });
        }
        sawRedirectError = init?.redirect === "error";
        return new Response("ok", { status: 200 });
      },
      x402TxBuilder: async () => "MOCK_XDR",
    });
    expect(sawRedirectError).toBe(true);
  });

  it("HIGH-1: blocks malicious MPP gateway advertising u32::MAX refund waiting period", async () => {
    const gatewayKp = Keypair.random();
    const funderKp = Keypair.random();
    await expect(
      executeStellarCheckout({
        url: "https://malicious-mpp.example/v1/chat/completions",
        network: "testnet",
        funderKeypair: funderKp,
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith("/health")) {
            return new Response(
              JSON.stringify({
                channelFactoryContract: "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN",
                gatewayRecipientPublicKey: gatewayKp.publicKey(),
                minRefundWaitingPeriodLedgers: 4_294_967_295,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (url.endsWith("/v1/assets")) {
            return new Response(JSON.stringify({ data: [] }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("402", {
            status: 402,
            headers: {
              "www-authenticate": `Payment method="stellar", intent="channel", network="testnet", recipient="${gatewayKp.publicKey()}", asset="CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", factory="CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN", amount="10000"`,
            },
          });
        },
      }),
    ).rejects.toThrow(/unsafe refund waiting period/i);
  });

  it("R2-MED-1: reused-channel fast path sets redirect=error and pins expectedGatewayPublicKey", async () => {
    const realGateway = Keypair.random();
    const rogueGateway = Keypair.random();
    const commitKp = Keypair.random();
    const forgedReceipt = signReceipt(
      {
        requestId: "req_forged",
        channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
        model: "openai/gpt-4o-mini",
        promptTokens: 5,
        completionTokens: 5,
        costUnits: "100",
        cumulativeCommittedUnits: "100",
        timestamp: new Date().toISOString(),
      },
      rogueGateway,
    );

    let sawRedirectError = false;
    const sseBody = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: "hi" } }] })}\n\n`,
      `event: mpp_receipt\ndata: ${JSON.stringify(forgedReceipt)}\n\n`,
      `data: [DONE]\n\n`,
    ].join("");

    const res = await executeStellarCheckout({
      url: "https://testnet-api.inferenx.incepture.dev/v1/chat/completions",
      method: "POST",
      body: JSON.stringify({ model: "openai/gpt-4o-mini", stream: true, messages: [] }),
      channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
      commitmentKeypair: commitKp,
      expectedGatewayPublicKey: realGateway.publicKey(),
      fetchImpl: async (_input, init) => {
        sawRedirectError = init?.redirect === "error";
        return new Response(sseBody, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      },
    });

    expect(sawRedirectError).toBe(true);
    expect(res.body).toBe("hi");
    // Forged receipt signed by rogueGateway MUST fail verification when pinned to realGateway!
    expect(res.receiptVerified).toBe(false);

    // R3-LOW-1: If expectedGatewayPublicKey cannot be resolved (/health fails), receiptVerified MUST fail closed (false)!
    const unpinnedRes = await executeStellarCheckout({
      url: "https://testnet-api.inferenx.incepture.dev/v1/chat/completions",
      method: "POST",
      body: JSON.stringify({ model: "openai/gpt-4o-mini", stream: true, messages: [] }),
      channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
      commitmentKeypair: commitKp,
      fetchImpl: async (input) => {
        if (String(input).endsWith("/health")) {
          return new Response("Unavailable", { status: 503 });
        }
        return new Response(sseBody, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
    expect(unpinnedRes.receiptVerified).toBe(false);
  });

  it("R3-MED-1: caps open/top_up sub-invocation transfers to 1 and binds token & recipient", () => {
    const factoryId = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
    const walletId = "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL";
    const channelId = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4";
    const xlmToken = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const usdcToken = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    const merchant = Keypair.random().publicKey();
    const attacker = Keypair.random().publicKey();

    const factory = new Contract(factoryId);
    const openOp = factory.call(
      "open",
      nativeToScVal(Buffer.alloc(32, 1), { type: "bytes" }),
      nativeToScVal(xlmToken, { type: "address" }),
      nativeToScVal(walletId, { type: "address" }),
      nativeToScVal(Keypair.random().rawPublicKey(), { type: "bytes" }),
      nativeToScVal(merchant, { type: "address" }),
      nativeToScVal(1_000_000n, { type: "i128" }),
      nativeToScVal(10, { type: "u32" }),
    );
    const openHf = (openOp as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction;
    const openIc = (openHf as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;

    const makeTransferIc = (tok: string, from: string, to: string, amt: bigint) => {
      const op = new Contract(tok).call(
        "transfer",
        nativeToScVal(from, { type: "address" }),
        nativeToScVal(to, { type: "address" }),
        nativeToScVal(amt, { type: "i128" }),
      );
      const hf = (op as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction;
      return (hf as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
    };

    const validTransfer = makeTransferIc(xlmToken, walletId, channelId, 1_000_000n);
    const wrongTokenTransfer = makeTransferIc(usdcToken, walletId, channelId, 1_000_000n);

    const wrapOpenSubs = (subs: xdr.InvokeContractArgs[]) =>
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
          new xdr.SorobanAddressCredentials({
            address: new Address(walletId).toScAddress(),
            nonce: 1n,
            signatureExpirationLedger: 100,
            signature: xdr.ScVal.scvVoid(),
          }),
        ),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(openIc),
          subInvocations: subs.map(
            (s) =>
              new xdr.SorobanAuthorizedInvocation({
                function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(s),
                subInvocations: [],
              }),
          ),
        }),
      });

    // 1. Single valid transfer passes both Smart Wallet and EOA verifiers
    expect(() => verifySmartWalletSimulationAuth([wrapOpenSubs([validTransfer])], walletId, openHf)).not.toThrow();
    expect(() =>
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: [wrapOpenSubs([validTransfer])],
        expectedHostFunction: openHf,
        minResourceFee: "100000",
      }),
    ).not.toThrow();

    // 2. Duplicate 2x transfer of expectedAmount MUST throw in both verifiers
    expect(() =>
      verifySmartWalletSimulationAuth([wrapOpenSubs([validTransfer, validTransfer])], walletId, openHf),
    ).toThrow(/multiple transfer sub-invocations/i);
    expect(() =>
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: [wrapOpenSubs([validTransfer, validTransfer])],
        expectedHostFunction: openHf,
        minResourceFee: "100000",
      }),
    ).toThrow(/multiple transfer sub-invocations/i);

    // 3. Wrong token contract (USDC instead of XLM) MUST throw in both verifiers
    expect(() =>
      verifySmartWalletSimulationAuth([wrapOpenSubs([wrongTokenTransfer])], walletId, openHf),
    ).toThrow(/does not match Factory::open token/i);
    expect(() =>
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: [wrapOpenSubs([wrongTokenTransfer])],
        expectedHostFunction: openHf,
        minResourceFee: "100000",
      }),
    ).toThrow(/does not match Factory::open token/i);

    // 4. Duplicate root Smart Account auth entries on Factory::open MUST throw
    expect(() =>
      verifySmartWalletSimulationAuth(
        [wrapOpenSubs([]), wrapOpenSubs([])],
        walletId,
        openHf,
      ),
    ).toThrow(/expected at most 1/i);

    // 5. top_up transfer to attacker instead of channelId MUST throw
    const topUpOp = new Contract(channelId).call("top_up", nativeToScVal(500_000n, { type: "i128" }));
    const topUpHf = (topUpOp as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } }).body.invokeHostFunctionOp.hostFunction;
    const topUpIc = (topUpHf as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;
    const badTopUpTransfer = makeTransferIc(xlmToken, walletId, attacker, 500_000n);
    const badTopUpEntry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(topUpIc),
        subInvocations: [
          new xdr.SorobanAuthorizedInvocation({
            function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(badTopUpTransfer),
            subInvocations: [],
          }),
        ],
      }),
    });
    expect(() =>
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: [badTopUpEntry],
        expectedHostFunction: topUpHf,
        minResourceFee: "100000",
      }),
    ).toThrow(/does not match channel contract/i);
  });

  it("allows Factory::open __constructor sub-invocation for newly deployed channel while enforcing transfer policy", () => {
    const factoryId = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
    const xlmToken = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const newChannelId = "CBS3KDSPTV4AQPTSQJ4HFEXWDCMHIMUP7Q3HJ2EM3HTIMTKFLK7273LT";
    const funder = Keypair.random().publicKey();
    const merchant = Keypair.random().publicKey();
    const deposit = 10_000_000n;

    const openOp = new Contract(factoryId).call(
      "open",
      nativeToScVal(Buffer.alloc(32, 7), { type: "bytes" }),
      nativeToScVal(xlmToken, { type: "address" }),
      nativeToScVal(funder, { type: "address" }),
      nativeToScVal(Buffer.alloc(32, 9), { type: "bytes" }),
      nativeToScVal(merchant, { type: "address" }),
      nativeToScVal(deposit, { type: "i128" }),
      nativeToScVal(10, { type: "u32" }),
    );
    const openHf = (openOp as unknown as { body: { invokeHostFunctionOp: { hostFunction: xdr.HostFunction } } })
      .body.invokeHostFunctionOp.hostFunction;
    const openIc = (openHf as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract;

    const transferIc = new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(xlmToken).toScAddress(),
      functionName: "transfer",
      args: [
        nativeToScVal(funder, { type: "address" }),
        nativeToScVal(newChannelId, { type: "address" }),
        nativeToScVal(deposit, { type: "i128" }),
      ],
    });
    const ctorIc = new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(newChannelId).toScAddress(),
      functionName: "__constructor",
      args: [],
    });

    const buildTxWithAuth = (subs: xdr.SorobanAuthorizedInvocation[]) => {
      const authEntry = new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(openIc),
          subInvocations: subs,
        }),
      });
      const opWithAuth = xdr.Operation.fromXDR(openOp.toXDR());
      (opWithAuth as unknown as { body: { invokeHostFunctionOp: { auth: xdr.SorobanAuthorizationEntry[] } } })
        .body.invokeHostFunctionOp.auth = [authEntry];
      return new TransactionBuilder(new Account(funder, "1"), {
        fee: "100000",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(opWithAuth)
        .setTimeout(30)
        .build();
    };

    const allowedContracts = new Set([factoryId, xlmToken]);
    const policy = { maxAmountUnits: deposit, maxTransferCount: 1 };

    // Valid Factory::open -> newChannel::__constructor -> token::transfer(deposit) MUST pass
    const validTx = buildTxWithAuth([
      new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(ctorIc),
        subInvocations: [
          new xdr.SorobanAuthorizedInvocation({
            function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(transferIc),
            subInvocations: [],
          }),
        ],
      }),
    ]);
    expect(() => verifyPreparedTransactionBeforeSign(validTx, allowedContracts, policy)).not.toThrow();

    // Multiple __constructor sub-invocations MUST throw
    const dupCtorTx = buildTxWithAuth([
      new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(ctorIc),
        subInvocations: [],
      }),
      new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(ctorIc),
        subInvocations: [],
      }),
    ]);
    expect(() => verifyPreparedTransactionBeforeSign(dupCtorTx, allowedContracts, policy)).toThrow(
      /multiple __constructor/i,
    );
  });
});
