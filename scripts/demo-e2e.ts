import { existsSync } from "node:fs";
import { resolve } from "node:path";

const repoEnvPath = resolve(import.meta.dirname, "../.env");
if (existsSync(repoEnvPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(repoEnvPath);
}

import {
  InMemoryChannelStore,
  MockUpstreamProvider,
  OpenRouterUpstreamProvider,
  RpcChainChannelService,
  TESTNET_DEFAULTS,
  createGatewayApp,
  loadGatewayConfig,
} from "../packages/gateway/src/index.js";
import { InferenxClient } from "../packages/sdk-client/src/index.js";
import { Keypair } from "@stellar/stellar-sdk";

/**
 * Phase 3 Automated Testnet E2E Lifecycle + Live Mode A SSE Metering Smoke Test:
 *   1. Generates fresh funder, commitment, and gateway keypairs & funds via Testnet Faucet
 *   2. Opens a real one-way-channel via the deployed Testnet Channel Factory
 *   3. Runs Mode A streaming inference (`POST /v1/chat/completions`) with live mid-stream
 *      `mpp_checkpoint` off-chain signing (real OpenRouter if OPENROUTER_API_KEY is set,
 *      otherwise deterministic `--mock-llm` fallback) & verifies signed `mpp_receipt`
 *   4. Executes live on-chain `top_up()` on the open channel
 *   5. Executes incremental on-chain `settle()` while keeping the channel open
 *   6. Runs Turn 2 using automatic roll-forward prepaid credit (or top-up commitment)
 *   7. Executes cooperative `close()` and prints clickable Stellar Expert links for every tx
 */
async function fundViaTestnetFaucet(publicKey: string): Promise<void> {
  const faucetUrl = process.env.FAUCET_URL?.trim() || "https://friendbot.stellar.org";
  const res = await fetch(`${faucetUrl.replace(/\/+$/, "")}/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Testnet Faucet failed for ${publicKey}: ${res.status} ${await res.text()}`);
  }
}

async function main() {
  const forceMock = process.argv.includes("--mock-llm") || !process.env.OPENROUTER_API_KEY;
  const factoryId =
    process.env.CHANNEL_FACTORY_CONTRACT ?? TESTNET_DEFAULTS.channelFactoryContract;
  const assetContract =
    process.env.DEFAULT_ASSET_CONTRACT ?? TESTNET_DEFAULTS.defaultAssetContract;
  const assetCode =
    assetContract === TESTNET_DEFAULTS.defaultAssetContract ? "NATIVE" : "USDC";

  const funder = Keypair.random();
  const commitmentKp = Keypair.random();
  const gateway = Keypair.random();

  console.log("=== Inferenx Phase 3 Testnet E2E (Mode A SSE Metering + SDK) ===");
  console.log("Factory:   ", factoryId);
  console.log("Asset SAC: ", assetContract, `(${assetCode})`);
  console.log("Upstream:  ", forceMock ? "mock (--mock-llm / no OPENROUTER_API_KEY)" : "openrouter");
  console.log("Funder:    ", funder.publicKey());
  console.log("Gateway:   ", gateway.publicKey());
  console.log("Funding Testnet accounts via Testnet Faucet...");

  await Promise.all([
    fundViaTestnetFaucet(funder.publicKey()),
    fundViaTestnetFaucet(gateway.publicKey()),
  ]);

  const config = loadGatewayConfig({
    NODE_ENV: "development",
    CHAIN_NETWORK: "testnet",
    CHANNEL_FACTORY_CONTRACT: factoryId,
    DEFAULT_ASSET_CONTRACT: assetContract,
    GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
    GATEWAY_SIGNER_SECRET_KEY: gateway.secret(),
    MAX_CHANNEL_DEPOSIT_UNITS: "100000000", // 10 NATIVE / USDC on testnet
    UPSTREAM_PROVIDER: forceMock ? "mock" : "openrouter",
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY ?? "",
  });

  const store = new InMemoryChannelStore();
  const chain = new RpcChainChannelService(config);
  const upstream = forceMock
    ? new MockUpstreamProvider({ chunkDelayMs: 5 })
    : new OpenRouterUpstreamProvider(config.openRouterApiKey);

  const app = createGatewayApp({
    config,
    store,
    chain,
    upstream,
    receiptSigner: gateway,
    metering: {
      checkpointIntervalTokens: forceMock ? 6 : 32,
      checkpointDeadlineMs: 10_000,
      graceTokens: 8,
    },
  });

  const inProcessFetch: typeof fetch = async (input, init) => {
    const urlStr =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = urlStr.replace(/^https?:\/\/[^/]+/, "") || "/";
    return app.request(path, init);
  };

  const client = new InferenxClient({
    gatewayUrl: "http://inferenx.local",
    network: "testnet",
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.networkPassphrase,
    fetchImpl: inProcessFetch,
  });

  console.log("1. Opening one-way-channel via Factory & registering with gateway...");
  const opened = await client.openChannel({
    factoryContractId: factoryId,
    assetContractId: assetContract,
    assetCode,
    funderKeypair: funder,
    commitmentKeypair: commitmentKp,
    recipientPublicKey: gateway.publicKey(),
    initialDepositUnits: 10_000_000n, // 1.00 unit
    refundWaitingPeriodLedgers: 10,
  });
  console.log("   Channel ID: ", opened.channelId);
  console.log("   Contract:   ", opened.contractUrl);
  console.log("   Open Tx:    ", opened.explorerUrl);

  console.log("2. Running Mode A streaming inference with live mid-stream mpp_checkpoint signing...");
  const modelId = process.env.DEMO_MODEL ?? (forceMock ? "anthropic/claude-sonnet-4" : "openai/gpt-4o-mini");
  console.log("   Model:      ", modelId);
  const streamRes = await client.chatCompletionsStream({
    channelId: opened.channelId,
    commitmentKeypair: commitmentKp,
    model: modelId,
    messages: [
      {
        role: "user",
        content: "In one short sentence, explain why pay-per-token AI inference fits L1.",
      },
    ],
    maxTokens: 64,
    expectedGatewayPublicKey: gateway.publicKey(),
    onCheckpoint: (cp) => {
      console.log(
        `   [checkpoint] emitted=${cp.tokensEmitted} tokens -> signing cumulative=${cp.requiredCumulativeUnits} units`,
      );
    },
  });
  console.log("   Streamed:   ", streamRes.content.trim());
  console.log(
    "   Receipt:    ",
    streamRes.receipt
      ? `cost=${streamRes.receipt.costUnits} units, tokens=${streamRes.receipt.promptTokens}+${streamRes.receipt.completionTokens}, verified=${streamRes.receiptVerified}`
      : "MISSING",
  );
  if (!streamRes.receipt || !streamRes.receiptVerified) {
    throw new Error("Expected a cryptographically verified mpp_receipt");
  }

  console.log("3. Topping up open channel on-chain (+5,000,000 units)...");
  const topUpRes = await client.topUpChannel({
    channelId: opened.channelId,
    funderKeypair: funder,
    amountUnits: 5_000_000n,
  });
  console.log("   Top-Up Tx:  ", topUpRes.explorerUrl);

  console.log("4. Executing incremental on-chain settle() while keeping channel open...");
  const settleJson = await client.settleChannel(opened.channelId);
  console.log("   Settle Tx:  ", settleJson.explorerUrl);

  console.log("5. Running Turn 2 & cooperative close()...");
  const turn2Res = await client.chatCompletionsStream({
    channelId: opened.channelId,
    commitmentKeypair: commitmentKp,
    model: modelId,
    messages: [{ role: "user", content: "Say 'Channel settled' in 3 words." }],
    maxTokens: 16,
    expectedGatewayPublicKey: gateway.publicKey(),
  });
  console.log(
    "   Turn 2:     ",
    `${turn2Res.content.trim()} (cost=${turn2Res.receipt?.costUnits} units, verified=${turn2Res.receiptVerified})`,
  );

  const closeJson = await client.closeChannel(opened.channelId);
  console.log("   Close Tx:   ", closeJson.explorerUrl);
  console.log("=== Phase 3 E2E Lifecycle Complete ===");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
