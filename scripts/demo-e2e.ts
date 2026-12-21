import { randomBytes } from "node:crypto";
import {
  Account,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import {
  InMemoryChannelStore,
  SorobanChannelService,
  TESTNET_DEFAULTS,
  buildStellarExpertContractUrl,
  buildStellarExpertTxUrl,
  createGatewayApp,
  loadGatewayConfig,
} from "../packages/gateway/src/index.js";

/**
 * Phase 2 Automated Stellar Testnet E2E Lifecycle Smoke Test:
 *   1. Generates fresh funder, commitment, and gateway keypairs
 *   2. Funds funder & gateway via Stellar Testnet Friendbot
 *   3. Opens a one-way-channel via the deployed Testnet Channel Factory
 *   4. Registers the channel with an in-process Inferenx gateway
 *   5. Signs & verifies 2 cumulative off-chain commitments via prepare_commitment
 *   6. Executes incremental on-chain settle() while keeping the channel open
 *   7. Executes cooperative close() and prints Stellar Expert links for every tx
 */
async function fundViaFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Friendbot failed for ${publicKey}: ${res.status} ${await res.text()}`);
  }
}

async function submitSorobanOp(
  server: rpc.Server,
  signer: Keypair,
  networkPassphrase: string,
  operation: ReturnType<Contract["call"]>,
) {
  const account = await server.getAccount(signer.publicKey());
  const rawTx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(rawTx);
  prepared.sign(signer);
  const sendRes = await server.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`sendTransaction ERROR: ${JSON.stringify(sendRes)}`);
  }

  for (let i = 0; i < 30; i += 1) {
    const status = await server.getTransaction(sendRes.hash);
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash: sendRes.hash, result: status.returnValue };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed on-chain: ${sendRes.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for tx ${sendRes.hash}`);
}

async function main() {
  const factoryId =
    process.env.CHANNEL_FACTORY_CONTRACT ?? TESTNET_DEFAULTS.channelFactoryContract;
  const assetContract =
    process.env.DEFAULT_ASSET_CONTRACT ?? TESTNET_DEFAULTS.defaultAssetContract;
  const assetCode =
    assetContract === TESTNET_DEFAULTS.defaultAssetContract ? "XLM" : "USDC";

  const funder = Keypair.random();
  const commitmentKp = Keypair.random();
  const gateway = Keypair.random();

  console.log("=== Inferenx Testnet E2E Lifecycle ===");
  console.log("Factory:   ", factoryId);
  console.log("Asset SAC: ", assetContract, `(${assetCode})`);
  console.log("Funder:    ", funder.publicKey());
  console.log("Gateway:   ", gateway.publicKey());
  console.log("Funding Testnet accounts via Friendbot...");

  await Promise.all([
    fundViaFriendbot(funder.publicKey()),
    fundViaFriendbot(gateway.publicKey()),
  ]);

  const config = loadGatewayConfig({
    NODE_ENV: "development",
    STELLAR_NETWORK: "testnet",
    CHANNEL_FACTORY_CONTRACT: factoryId,
    DEFAULT_ASSET_CONTRACT: assetContract,
    GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
    GATEWAY_SIGNER_SECRET_KEY: gateway.secret(),
    MAX_CHANNEL_DEPOSIT_STROOPS: "100000000", // 10 XLM / USDC on testnet
  });

  const server = new rpc.Server(config.rpcUrl);
  const factory = new Contract(factoryId);
  const salt = randomBytes(32);
  const initialDeposit = 10_000_000n; // 1.00 unit (7 decimals)
  const refundWaitingPeriod = 10; // 10 ledgers on testnet

  console.log("1. Opening one-way-channel via Factory...");
  // FactoryContract::open(salt, token, from, commitment_key, to, amount, refund_waiting_period)
  const openRes = await submitSorobanOp(
    server,
    funder,
    config.networkPassphrase,
    factory.call(
      "open",
      nativeToScVal(salt, { type: "bytes" }),
      nativeToScVal(assetContract, { type: "address" }),
      nativeToScVal(funder.publicKey(), { type: "address" }),
      nativeToScVal(commitmentKp.rawPublicKey(), { type: "bytes" }),
      nativeToScVal(gateway.publicKey(), { type: "address" }),
      nativeToScVal(initialDeposit, { type: "i128" }),
      nativeToScVal(refundWaitingPeriod, { type: "u32" }),
    ),
  );

  const channelId = String(scValToNative(openRes.result!));
  console.log("   Channel ID: ", channelId);
  console.log("   Contract:   ", buildStellarExpertContractUrl("testnet", channelId));
  console.log("   Open Tx:    ", buildStellarExpertTxUrl("testnet", openRes.hash));

  const store = new InMemoryChannelStore();
  const stellar = new SorobanChannelService(config);
  const app = createGatewayApp({ config, store, stellar });

  console.log("2. Registering channel with Inferenx gateway...");
  const regRes = await app.request("/v1/channels/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      channelId,
      commitmentKey: commitmentKp.publicKey(),
      assetCode,
    }),
  });
  if (!regRes.ok) {
    throw new Error(`Register failed (${regRes.status}): ${await regRes.text()}`);
  }

  async function signCommitment(amountStroops: bigint): Promise<string> {
    const ch = new Contract(channelId);
    const dummy = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");
    const simTx = new TransactionBuilder(dummy, {
      fee: "100",
      networkPassphrase: config.networkPassphrase,
    })
      .addOperation(
        ch.call("prepare_commitment", nativeToScVal(amountStroops, { type: "i128" })),
      )
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(simTx);
    if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
      throw new Error("prepare_commitment simulation failed");
    }
    const raw = scValToNative(sim.result.retval);
    const bytes =
      raw instanceof Uint8Array
        ? Buffer.from(raw)
        : Buffer.from(sim.result.retval.toXDR());
    return Buffer.from(commitmentKp.sign(bytes)).toString("hex");
  }

  console.log("3. Signing & submitting cumulative off-chain commitments...");
  for (const amt of [250_000n, 600_000n]) {
    const sigHex = await signCommitment(amt);
    const commitRes = await app.request(`/v1/channels/${channelId}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cumulativeAmountStroops: amt.toString(),
        signatureHex: sigHex,
      }),
    });
    if (!commitRes.ok) {
      throw new Error(`Commit ${amt} failed (${commitRes.status}): ${await commitRes.text()}`);
    }
    console.log(`   Committed ${amt} stroops off-chain -> OK`);
  }

  console.log("4. Executing incremental on-chain settle()...");
  const settleRes = await app.request(`/v1/channels/${channelId}/settle`, { method: "POST" });
  const settleJson = (await settleRes.json()) as Record<string, unknown>;
  if (!settleRes.ok) {
    throw new Error(`Settle failed (${settleRes.status}): ${JSON.stringify(settleJson)}`);
  }
  console.log("   Settle Tx:  ", settleJson.explorerUrl);

  console.log("5. Submitting post-settle commitment (900,000 stroops) & cooperative close()...");
  const finalSig = await signCommitment(900_000n);
  const finalCommitRes = await app.request(`/v1/channels/${channelId}/commit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      cumulativeAmountStroops: "900000",
      signatureHex: finalSig,
    }),
  });
  if (!finalCommitRes.ok) {
    throw new Error(`Final commit failed: ${await finalCommitRes.text()}`);
  }

  const closeRes = await app.request(`/v1/channels/${channelId}/close`, { method: "POST" });
  const closeJson = (await closeRes.json()) as Record<string, unknown>;
  if (!closeRes.ok) {
    throw new Error(`Close failed (${closeRes.status}): ${JSON.stringify(closeJson)}`);
  }
  console.log("   Close Tx:   ", closeJson.explorerUrl);
  console.log("=== E2E Lifecycle Complete ===");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
