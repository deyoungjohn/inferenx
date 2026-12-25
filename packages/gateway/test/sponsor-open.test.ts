import { randomBytes } from "node:crypto";
import {
  Account,
  Asset,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
} from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createGatewayApp } from "../src/app.js";
import {
  SponsoredOpenValidationError,
  validateSponsoredOpenTransaction,
  type ChainChannelService,
} from "../src/chain-channel.js";
import { MAINNET_DEFAULTS, loadGatewayConfig } from "../src/config.js";
import { InMemoryChannelStore } from "../src/store.js";
import { MockUpstreamProvider } from "../src/upstream.js";

const MAINNET_PASSPHRASE = MAINNET_DEFAULTS.networkPassphrase;
const FACTORY_ID = MAINNET_DEFAULTS.channelFactoryContract;
const USDC_ID = MAINNET_DEFAULTS.defaultAssetContract;

function buildValidOpenTx(params: {
  funder: Keypair;
  recipient: string;
  factoryId?: string;
  method?: string;
  tokenId?: string;
  fromOverride?: string;
  amountUnits?: bigint;
  waitLedgers?: number;
  fee?: string;
  sign?: boolean;
  extraOp?: boolean;
}) {
  const commitmentKp = Keypair.random();
  const factory = new Contract(params.factoryId ?? FACTORY_ID);
  const account = new Account(params.funder.publicKey(), "100");
  const builder = new TransactionBuilder(account, {
    fee: params.fee ?? "50000",
    networkPassphrase: MAINNET_PASSPHRASE,
  }).addOperation(
    factory.call(
      params.method ?? "open",
      nativeToScVal(randomBytes(32), { type: "bytes" }),
      nativeToScVal(params.tokenId ?? USDC_ID, { type: "address" }),
      nativeToScVal(params.fromOverride ?? params.funder.publicKey(), { type: "address" }),
      nativeToScVal(commitmentKp.rawPublicKey(), { type: "bytes" }),
      nativeToScVal(params.recipient, { type: "address" }),
      nativeToScVal(params.amountUnits ?? 500_000n, { type: "i128" }),
      nativeToScVal(params.waitLedgers ?? 17_280, { type: "u32" }),
    ),
  );
  if (params.extraOp) {
    builder.addOperation(
      Operation.payment({
        destination: params.recipient,
        asset: Asset.native(),
        amount: "1",
      }),
    );
  }
  const tx = builder.setTimeout(60).build();
  if (params.sign !== false) {
    tx.sign(params.funder);
  }
  return { tx, txXdr: tx.toXDR(), commitmentKp };
}

describe("Fee-Bumped Factory::open validation & endpoint", () => {
  const gatewayKp = Keypair.random();
  const funderKp = Keypair.random();

  const mainnetConfig = loadGatewayConfig({
    NODE_ENV: "development",
    CHAIN_NETWORK: "mainnet",
    GATEWAY_SIGNER_SECRET_KEY: gatewayKp.secret(),
    GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
    UPSTREAM_PROVIDER: "mock",
  });

  it("accepts a valid signed Mainnet Factory::open inner transaction", () => {
    const { txXdr, commitmentKp } = buildValidOpenTx({
      funder: funderKp,
      recipient: gatewayKp.publicKey(),
      amountUnits: 500_000n,
      waitLedgers: 17_280,
      fee: "50000",
    });

    const validated = validateSponsoredOpenTransaction(txXdr, mainnetConfig);
    expect(validated.from).toBe(funderKp.publicKey());
    expect(validated.to).toBe(gatewayKp.publicKey());
    expect(validated.token).toBe(USDC_ID);
    expect(validated.assetCode).toBe("USDC");
    expect(validated.commitmentKey).toBe(commitmentKp.publicKey());
    expect(validated.amountUnits).toBe(500_000n);
    expect(validated.refundWaitingPeriodLedgers).toBe(17_280);
    expect(validated.outerFeeUnits).toBe(150_000n);
  });

  it("rejects unsigned, nested fee-bump, multi-op, and non-InvokeContract transactions", () => {
    const unsigned = buildValidOpenTx({
      funder: funderKp,
      recipient: gatewayKp.publicKey(),
      sign: false,
    });
    expect(() => validateSponsoredOpenTransaction(unsigned.txXdr, mainnetConfig)).toThrow(
      SponsoredOpenValidationError,
    );
    try {
      validateSponsoredOpenTransaction(unsigned.txXdr, mainnetConfig);
    } catch (err) {
      expect((err as SponsoredOpenValidationError).code).toBe("UNSIGNED_TRANSACTION");
    }

    const valid = buildValidOpenTx({
      funder: funderKp,
      recipient: gatewayKp.publicKey(),
    });
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      gatewayKp.publicKey(),
      "200000",
      valid.tx,
      MAINNET_PASSPHRASE,
    );
    feeBump.sign(gatewayKp);
    try {
      validateSponsoredOpenTransaction(feeBump.toXDR(), mainnetConfig);
      expect.unreachable();
    } catch (err) {
      expect((err as SponsoredOpenValidationError).code).toBe("NESTED_FEE_BUMP_NOT_ALLOWED");
    }

    const multiOp = buildValidOpenTx({
      funder: funderKp,
      recipient: gatewayKp.publicKey(),
      extraOp: true,
    });
    try {
      validateSponsoredOpenTransaction(multiOp.txXdr, mainnetConfig);
      expect.unreachable();
    } catch (err) {
      expect((err as SponsoredOpenValidationError).code).toBe("INVALID_OPERATION_COUNT");
    }

    const paymentTx = new TransactionBuilder(new Account(funderKp.publicKey(), "100"), {
      fee: "100",
      networkPassphrase: MAINNET_PASSPHRASE,
    })
      .addOperation(
        Operation.payment({
          destination: gatewayKp.publicKey(),
          asset: Asset.native(),
          amount: "1",
        }),
      )
      .setTimeout(60)
      .build();
    paymentTx.sign(funderKp);
    try {
      validateSponsoredOpenTransaction(paymentTx.toXDR(), mainnetConfig);
      expect.unreachable();
    } catch (err) {
      expect((err as SponsoredOpenValidationError).code).toBe("UNSUPPORTED_OPERATION");
    }
  });

  it("rejects untrusted factory, wrong method, wrong recipient, unsupported asset, bad bounds, and fee cap", () => {
    const otherRecipient = Keypair.random().publicKey();
    const cases: Array<[string, Parameters<typeof buildValidOpenTx>[0]]> = [
      [
        "UNTRUSTED_FACTORY_CONTRACT",
        {
          funder: funderKp,
          recipient: gatewayKp.publicKey(),
          factoryId: "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN",
        },
      ],
      [
        "UNSUPPORTED_FACTORY_METHOD",
        { funder: funderKp, recipient: gatewayKp.publicKey(), method: "close" },
      ],
      [
        "RECIPIENT_MISMATCH",
        { funder: funderKp, recipient: otherRecipient },
      ],
      [
        "FUNDER_SOURCE_MISMATCH",
        { funder: funderKp, recipient: gatewayKp.publicKey(), fromOverride: otherRecipient },
      ],
      [
        "UNSUPPORTED_ASSET",
        {
          funder: funderKp,
          recipient: gatewayKp.publicKey(),
          tokenId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        },
      ],
      [
        "DEPOSIT_BELOW_MINIMUM",
        { funder: funderKp, recipient: gatewayKp.publicKey(), amountUnits: 100_000n },
      ],
      [
        "DEPOSIT_EXCEEDS_CAP",
        { funder: funderKp, recipient: gatewayKp.publicKey(), amountUnits: 999_000_000n },
      ],
      [
        "REFUND_WAIT_TOO_SHORT",
        { funder: funderKp, recipient: gatewayKp.publicKey(), waitLedgers: 10 },
      ],
      [
        "FEE_EXCEEDS_CAP",
        { funder: funderKp, recipient: gatewayKp.publicKey(), fee: "6000000" },
      ],
    ];

    for (const [expectedCode, params] of cases) {
      const { txXdr } = buildValidOpenTx(params);
      try {
        validateSponsoredOpenTransaction(txXdr, mainnetConfig);
        expect.unreachable(`Expected ${expectedCode}`);
      } catch (err) {
        expect((err as SponsoredOpenValidationError).code).toBe(expectedCode);
      }
    }
  });

  it("handles POST /v1/channels/sponsor-open lifecycle, /health flag, and rate limiting", async () => {
    let sponsorCalls = 0;
    const mockChain: ChainChannelService = {
      async getOnChainState() {
        throw new Error("not used");
      },
      async verifyCommitment() {
        return { valid: true, closeEffectiveAtLedger: null };
      },
      async settleChannel() {
        return { txHash: "a".repeat(64), explorerUrl: "https://stellar.expert/explorer/public/tx/a" };
      },
      async closeChannel() {
        return { txHash: "b".repeat(64), explorerUrl: "https://stellar.expert/explorer/public/tx/b" };
      },
      async sponsorOpenChannel() {
        sponsorCalls += 1;
        return {
          channelId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
          txHash: "c".repeat(64),
          explorerUrl: `https://stellar.expert/explorer/public/tx/${"c".repeat(64)}`,
          contractUrl:
            "https://stellar.expert/explorer/public/contract/CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
          from: funderKp.publicKey(),
          to: gatewayKp.publicKey(),
          token: USDC_ID,
          assetCode: "USDC",
          amountUnits: "500000",
          feeChargedUnits: "150000",
          sponsored: true,
        };
      },
    };

    const limitedConfig = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "mainnet",
      GATEWAY_SIGNER_SECRET_KEY: gatewayKp.secret(),
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      UPSTREAM_PROVIDER: "mock",
      SPONSOR_OPEN_RPM: "2",
      SPONSOR_OPEN_DAILY_CAP: "10",
    });

    const app = createGatewayApp({
      config: limitedConfig,
      store: new InMemoryChannelStore(),
      chain: mockChain,
      upstream: new MockUpstreamProvider(),
    });

    const health = (await (await app.request("http://localhost:8787/health")).json()) as {
      feeBumpSponsorAvailable: boolean;
      minSponsoredDepositUnits: string;
    };
    expect(health.feeBumpSponsorAvailable).toBe(true);
    expect(health.minSponsoredDepositUnits).toBe("500000");

    // 1. Invalid recipient rejected with 400 (does not call chain.sponsorOpenChannel)
    const badTx = buildValidOpenTx({ funder: funderKp, recipient: Keypair.random().publicKey() });
    const badRes = await app.request("http://localhost:8787/v1/channels/sponsor-open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ txXdr: badTx.txXdr }),
    });
    expect(badRes.status).toBe(400);
    expect(sponsorCalls).toBe(0);

    // 2. Valid tx succeeds with 200
    const goodTx = buildValidOpenTx({ funder: funderKp, recipient: gatewayKp.publicKey() });
    const okRes = await app.request("http://localhost:8787/v1/channels/sponsor-open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ txXdr: goodTx.txXdr }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { sponsored: boolean; channelId: string };
    expect(okBody.sponsored).toBe(true);
    expect(okBody.channelId).toMatch(/^C/);
    expect(sponsorCalls).toBe(1);

    // 3. Third request in same minute hits per-IP RPM limit (SPONSOR_OPEN_RPM=2)
    const thirdRes = await app.request("http://localhost:8787/v1/channels/sponsor-open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ txXdr: goodTx.txXdr }),
    });
    expect(thirdRes.status).toBe(429);
    const thirdBody = (await thirdRes.json()) as { error: string };
    expect(thirdBody.error).toBe("SPONSOR_RATE_LIMITED");
  });
});
