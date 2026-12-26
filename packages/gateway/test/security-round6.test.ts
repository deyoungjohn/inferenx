import { randomBytes } from "node:crypto";
import {
  ChatCompletionRequestSchema,
  ImageGenerationRequestSchema,
  MAINNET_STABLECOINS,
  validateAssetForChannel,
} from "@inferenx/shared";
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
import { FxRateUnavailableError, StellarDexFxService, convertUsdUnitsToAssetUnits } from "../src/fx.js";
import {
  SponsoredOpenValidationError,
  validateSponsoredOpenTransaction,
  type ChainChannelService,
} from "../src/chain-channel.js";
import { MAINNET_DEFAULTS, TESTNET_DEFAULTS, loadGatewayConfig } from "../src/config.js";
import { InMemoryChannelStore } from "../src/store.js";
import { MockUpstreamProvider, estimateMessagesPromptTokens } from "../src/upstream.js";

describe("Round 6 Security Hardening (R6-1 through R6-6)", () => {
  const gatewayKp = Keypair.random();
  const funderKp = Keypair.random();
  const attackerKp = Keypair.random();

  const mainnetConfig = loadGatewayConfig({
    NODE_ENV: "development",
    CHAIN_NETWORK: "mainnet",
    GATEWAY_SIGNER_SECRET_KEY: gatewayKp.secret(),
    GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
    UPSTREAM_PROVIDER: "mock",
  });

  it("R6-1: rejects forged funder signatures on sponsor-open and sanitizes 502 errors", async () => {
    const commitmentKp = Keypair.random();
    const factory = new Contract(MAINNET_DEFAULTS.channelFactoryContract);
    const tx = new TransactionBuilder(new Account(funderKp.publicKey(), "100"), {
      fee: "50000",
      networkPassphrase: MAINNET_DEFAULTS.networkPassphrase,
    })
      .addOperation(
        factory.call(
          "open",
          nativeToScVal(randomBytes(32), { type: "bytes" }),
          nativeToScVal(MAINNET_DEFAULTS.defaultAssetContract, { type: "address" }),
          nativeToScVal(funderKp.publicKey(), { type: "address" }),
          nativeToScVal(commitmentKp.rawPublicKey(), { type: "bytes" }),
          nativeToScVal(gatewayKp.publicKey(), { type: "address" }),
          nativeToScVal(500_000n, { type: "i128" }),
          nativeToScVal(17_280, { type: "u32" }),
        ),
      )
      .setTimeout(60)
      .build();
    // Sign with WRONG keypair (attacker instead of funder)
    tx.sign(attackerKp);

    try {
      validateSponsoredOpenTransaction(tx.toXDR(), mainnetConfig);
      expect.unreachable("Expected INVALID_FUNDER_SIGNATURE");
    } catch (err) {
      expect(err).toBeInstanceOf(SponsoredOpenValidationError);
      expect((err as SponsoredOpenValidationError).code).toBe("INVALID_FUNDER_SIGNATURE");
    }

    // Valid signature but chain throws raw internal error -> sanitized 502 message
    const validTx = TransactionBuilder.fromXDR(tx.toXDR(), MAINNET_DEFAULTS.networkPassphrase);
    validTx.sign(funderKp);
    const failingChain: ChainChannelService = {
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
        throw new Error("INTERNAL_RPC_SECRET_DETAIL_XYZ");
      },
    };
    const app = createGatewayApp({
      config: mainnetConfig,
      store: new InMemoryChannelStore(),
      chain: failingChain,
      upstream: new MockUpstreamProvider(),
    });
    const res = await app.request("http://localhost:8787/v1/channels/sponsor-open", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ txXdr: validTx.toXDR() }),
    });
    expect(res.status).toBe(502);
    const body = await res.text();
    expect(body).not.toContain("INTERNAL_RPC_SECRET_DETAIL_XYZ");
  });

  it("R6-2: blocks oversized image resolution/size arbitrage parameters", () => {
    expect(
      ImageGenerationRequestSchema.safeParse({
        model: "openai/gpt-image-2",
        prompt: "test",
        resolution: "4K",
      }).success,
    ).toBe(false);

    expect(
      ImageGenerationRequestSchema.safeParse({
        model: "openai/gpt-image-2",
        prompt: "test",
        size: "1536x1024",
      }).success,
    ).toBe(false);

    expect(
      ImageGenerationRequestSchema.safeParse({
        model: "openai/gpt-image-2",
        prompt: "test",
        resolution: "1K",
        size: "1024x1024",
        aspect_ratio: "16:9",
      }).success,
    ).toBe(true);
  });

  it("R6-3: validates multimodal URLs, caps media part counts, and applies conservative token estimates", () => {
    // Rejects non-https / non-data URLs
    expect(
      ChatCompletionRequestSchema.safeParse({
        model: "openai/gpt-4o-mini",
        messages: [
          {
            role: "user",
            content: [{ type: "image_url", image_url: { url: "file:///etc/passwd" } }],
          },
        ],
      }).success,
    ).toBe(false);

    // Rejects >4 images
    expect(
      ChatCompletionRequestSchema.safeParse({
        model: "openai/gpt-4o-mini",
        messages: [
          {
            role: "user",
            content: Array.from({ length: 5 }, () => ({
              type: "image_url" as const,
              image_url: { url: "https://example.com/a.png" },
            })),
          },
        ],
      }).success,
    ).toBe(false);

    // Conservative estimates prevent video/audio overdraft
    const videoEst = estimateMessagesPromptTokens([
      { role: "user", content: [{ type: "video_url", video_url: { url: "https://example.com/v.mp4" } }] },
    ]);
    const audioEst = estimateMessagesPromptTokens([
      { role: "user", content: [{ type: "input_audio", input_audio: { data: "AAAA", format: "wav" } }] },
    ]);
    expect(videoEst).toBeGreaterThanOrEqual(50_000);
    expect(audioEst).toBeGreaterThanOrEqual(10_000);
  });

  it("R6-4: blocks unrelated Stellar transactions on POST /v1/rpc and enforces per-IP daily quota", async () => {
    const okFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { status: "healthy" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const config = loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: "testnet",
      GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
      PAID_RPC_URL: "https://paid-rpc.internal.example",
      RPC_PROXY_PER_IP_DAILY_CAP: "2",
      UPSTREAM_PROVIDER: "mock",
    });

    const dummyChain: ChainChannelService = {
      async getOnChainState() {
        throw new Error("not used");
      },
      async verifyCommitment() {
        return { valid: true, closeEffectiveAtLedger: null };
      },
      async settleChannel() {
        return { txHash: "a".repeat(64), explorerUrl: "https://stellar.expert/explorer/testnet/tx/a" };
      },
      async closeChannel() {
        return { txHash: "b".repeat(64), explorerUrl: "https://stellar.expert/explorer/testnet/tx/b" };
      },
    };

    const app = createGatewayApp({
      config,
      store: new InMemoryChannelStore(),
      chain: dummyChain,
      upstream: new MockUpstreamProvider(),
      rpcProxyFetch: okFetch,
    });

    const paymentTx = new TransactionBuilder(new Account(funderKp.publicKey(), "1"), {
      fee: "100",
      networkPassphrase: TESTNET_DEFAULTS.networkPassphrase,
    })
      .addOperation(
        Operation.payment({
          destination: attackerKp.publicKey(),
          asset: Asset.native(),
          amount: "1",
        }),
      )
      .setTimeout(60)
      .build();

    const blocked = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "sendTransaction",
        params: { transaction: paymentTx.toXDR() },
      }),
    });
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error: string }).error).toBe("RPC_TX_NOT_ALLOWED");

    // Per-IP daily cap = 2
    for (let i = 0; i < 2; i += 1) {
      const ok = await app.request("http://localhost:8787/v1/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "getHealth" }),
      });
      expect(ok.status).toBe(200);
    }
    const capped = await app.request("http://localhost:8787/v1/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "getHealth" }),
    });
    expect(capped.status).toBe(429);
  });

  it("R6-5: ignores unverified openTxHash on /v1/channels/register", async () => {
    const channelId = "C" + "A".repeat(55);
    const commitmentKp = Keypair.random();
    const store = new InMemoryChannelStore();
    const chain: ChainChannelService = {
      async getOnChainState() {
        return {
          from: funderKp.publicKey(),
          to: gatewayKp.publicKey(),
          token: MAINNET_DEFAULTS.defaultAssetContract,
          commitmentKey: commitmentKp.publicKey(),
          depositedUnits: 500_000n,
          withdrawnUnits: 0n,
          balanceUnits: 500_000n,
          refundWaitingPeriodLedgers: 17_280,
          closeEffectiveAtLedger: null,
        };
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
      async verifyOpenTxHash() {
        return false;
      },
    };

    const app = createGatewayApp({
      config: mainnetConfig,
      store,
      chain,
      upstream: new MockUpstreamProvider(),
    });

    const reg = await app.request("http://localhost:8787/v1/channels/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId,
        commitmentKey: commitmentKp.publicKey(),
        openTxHash: "f".repeat(64),
      }),
    });
    expect(reg.status).toBe(201);
    const recent = await store.getRecentTxs(10);
    expect(recent.length).toBe(0);
  });

  it("R6-6: keeps Mainnet EURC enabled via Stellar Mainnet EURC/USDC DEX FX oracle with staleness guard", async () => {
    const eurc = MAINNET_STABLECOINS.find((a) => a.code === "EURC");
    expect(eurc).toBeDefined();
    expect(eurc?.enabled).toBe(true);
    expect(validateAssetForChannel(eurc!).valid).toBe(true);

    // 1 EURC = $1.10 USD -> $1.10 USD prompt costs 1.00 EURC
    expect(convertUsdUnitsToAssetUnits(11_000_000n, 1.1)).toBe(10_000_000n);
    // Anti-arbitrage: if EUR dips to $0.95 USD -> $0.95 USD prompt costs 1.00 EURC
    expect(convertUsdUnitsToAssetUnits(9_500_000n, 0.95)).toBe(10_000_000n);

    // Verify StellarDexFxService parses Horizon strict-send, caches within TTL, and fails closed past maxStaleMs
    let now = 1_000_000;
    let shouldFail = false;
    const fx = new StellarDexFxService({
      cacheTtlMs: 60_000,
      maxStaleMs: 120_000,
      nowFn: () => now,
      fetchFn: (async () => {
        if (shouldFail) {
          return new Response("down", { status: 503 });
        }
        return new Response(
          JSON.stringify({ _embedded: { records: [{ destination_amount: "108.5000000" }] } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });

    const q1 = await fx.getUsdPerAsset("EURC", "mainnet");
    expect(q1.source).toBe("stellar-mainnet-dex");
    expect(q1.usdPerAsset).toBeCloseTo(1.085, 6);

    // Horizon fails within maxStaleMs -> serves cached rate
    shouldFail = true;
    now += 90_000;
    const q2 = await fx.getUsdPerAsset("EURC", "mainnet");
    expect(q2.usdPerAsset).toBeCloseTo(1.085, 6);

    // Past maxStaleMs -> fails closed with FX_RATE_STALE (never falls back to 1:1)
    now += 60_000;
    await expect(fx.getUsdPerAsset("EURC", "mainnet")).rejects.toThrow(FxRateUnavailableError);

    // Mainnet native XLM rail uses the same keyless Horizon DEX/AMM FX oracle
    const xlm = MAINNET_STABLECOINS.find((a) => a.code === "XLM");
    expect(xlm).toBeDefined();
    expect(xlm?.contractId).toBe("CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA");
    expect(xlm?.enabled).toBe(true);
    expect(validateAssetForChannel(xlm!).valid).toBe(true);
    // 1 XLM = $0.25 USD -> $1.00 USD prompt costs 4.00 XLM
    expect(convertUsdUnitsToAssetUnits(10_000_000n, 0.25)).toBe(40_000_000n);

    const xlmFx = new StellarDexFxService({
      fetchFn: (async (url: string | URL | Request) => {
        const href = String(url);
        expect(href).toContain("source_asset_type=native");
        return new Response(
          JSON.stringify({ _embedded: { records: [{ destination_amount: "1250.0000000" }] } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });
    const xlmQuote = await xlmFx.getUsdPerAsset("XLM", "mainnet");
    expect(xlmQuote.source).toBe("stellar-mainnet-dex");
    expect(xlmQuote.usdPerAsset).toBeCloseTo(0.25, 6);

    // Thin-book / dust-bid fallback rejection (MAIN-MED-1)
    const dustFx = new StellarDexFxService({
      fetchFn: (async (url: string | URL | Request) => {
        const href = String(url);
        if (href.includes("/paths/strict-send")) {
          return new Response(JSON.stringify({ _embedded: { records: [] } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ bids: [{ price: "15.0", amount: "10.0" }] }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    await expect(dustFx.getUsdPerAsset("XLM", "mainnet")).rejects.toThrow(FxRateUnavailableError);
  });
});
