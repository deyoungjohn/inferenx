#!/usr/bin/env tsx
/**
 * Turnkey judge verification script for Inferenx unilateral dispute resolution
 * (`close_start()` + `refund()`) and multimodal MPP image/vision metering.
 *
 * Usage:
 *   # Zero-config Testnet run (auto-faucets fresh XLM account, no .env required):
 *   pnpm run verify:dispute --testnet
 *
 *   # Mainnet run (requires INFERENX_FUNDER_SECRET with USDC/USDe/etc. + XLM for gas):
 *   INFERENX_FUNDER_SECRET=S... pnpm run verify:dispute --mainnet [--asset USDC|USDe|PYUSD|USDT0|EURC] [--deposit 0.05]
 */
import { writeFileSync } from "node:fs";
import { InferenxClient } from "../packages/sdk-client/src/index.js";
import {
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  parseDecimalToUnits,
  type L1Network,
} from "../packages/shared/src/index.js";
import { Keypair } from "@stellar/stellar-sdk";

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (idx === -1) return undefined;
  const tok = args[idx]!;
  return tok.includes("=") ? tok.slice(tok.indexOf("=") + 1) : args[idx + 1];
}

async function fundTestnet(publicKey: string): Promise<void> {
  const res = await fetch(
    `https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`,
  );
  if (!res.ok) {
    throw new Error(`Friendbot funding failed (${res.status}): ${await res.text()}`);
  }
}

async function waitAndRefund(
  client: InferenxClient,
  channelId: string,
  funderKeypair: Keypair,
  maxAttempts = 30,
  pollMs = 6_000,
): Promise<{ txHash: string; explorerUrl: string }> {
  for (let i = 1; i <= maxAttempts; i += 1) {
    try {
      return await client.refundChannel({ channelId, funderKeypair });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (i === maxAttempts) throw err;
      console.log(`  [wait ${i}/${maxAttempts}] waiting for refund_waiting_period (${msg.slice(0, 72)})...`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
  throw new Error("Timed out waiting for refund()");
}

async function main() {
  const args = process.argv.slice(2);
  const isMainnet = args.includes("--mainnet");
  const network: L1Network = isMainnet ? "mainnet" : "testnet";
  const gatewayUrl =
    getFlag(args, "gateway") ??
    (isMainnet
      ? "https://api.inferenx.incepture.dev"
      : "https://testnet-api.inferenx.incepture.dev");
  const rpcUrl =
    getFlag(args, "rpc-url") ??
    (isMainnet ? "https://mainnet.sorobanrpc.com" : "https://soroban-testnet.stellar.org");

  const rawAsset = getFlag(args, "asset") ?? (isMainnet ? "USDC" : "XLM");
  const assetCode =
    rawAsset.toUpperCase() === "NATIVE" || rawAsset.toUpperCase() === "XLM"
      ? "XLM"
      : rawAsset.toUpperCase() === "USDE"
        ? "USDe"
        : rawAsset.toUpperCase();
  const catalog = isMainnet ? MAINNET_STABLECOINS : TESTNET_ASSETS;
  const assetMeta = catalog.find((a) => a.code.toUpperCase() === assetCode.toUpperCase());
  if (!assetMeta) {
    throw new Error(`Unsupported ${network} asset "${rawAsset}". Supported: ${catalog.map((a) => a.code).join(", ")}`);
  }

  const depositDecimal = getFlag(args, "deposit") ?? (isMainnet ? "0.05" : "1.0");
  const depositUnits = parseDecimalToUnits(depositDecimal);
  const skipDispute = args.includes("--skip-dispute");
  const skipMultimodal = args.includes("--skip-multimodal");

  console.log(`\n=== Inferenx Judge Verification (${network.toUpperCase()} · ${assetMeta.code}) ===`);
  console.log(`Gateway: ${gatewayUrl}`);
  console.log(`RPC:     ${rpcUrl}`);

  let funderKeypair: Keypair;
  if (isMainnet) {
    const secret = getFlag(args, "funder-secret") ?? process.env.INFERENX_FUNDER_SECRET?.trim();
    if (!secret) {
      throw new Error("Mainnet verification requires INFERENX_FUNDER_SECRET=S... in env.");
    }
    funderKeypair = Keypair.fromSecret(secret);
    console.log(`Funder:  ${funderKeypair.publicKey()}`);
  } else {
    funderKeypair = Keypair.random();
    console.log(`Funding fresh Testnet account ${funderKeypair.publicKey()} via Friendbot...`);
    await fundTestnet(funderKeypair.publicKey());
  }

  const client = new InferenxClient({ gatewayUrl, network, rpcUrl });
  const health = (await client.getHealth()) as {
    channelFactoryContract: string;
    gatewayRecipientPublicKey: string;
  };

  // Part 1: Multimodal image metering (+ vision chat on Testnet)
  if (!skipMultimodal) {
    console.log(`\n[1/2] Opening ${depositDecimal} ${assetMeta.code} channel for multimodal MPP metering...`);
    const opened = await client.openChannel({
      factoryContractId: health.channelFactoryContract,
      assetContractId: assetMeta.contractId,
      assetCode: assetMeta.code,
      assetIssuer: assetMeta.issuer || undefined,
      funderKeypair,
      recipientPublicKey: health.gatewayRecipientPublicKey,
      initialDepositUnits: depositUnits,
    });
    console.log(`  Channel: ${opened.channelId}`);
    console.log(`  Open Tx: ${opened.explorerUrl}`);

    const imageModel = isMainnet ? "recraft/recraft-v4.1-flash-v2" : "inferenx/pixel-canvas:free";
    console.log(`  Generating image with ${imageModel}...`);
    const img = await client.generateImage({
      channelId: opened.channelId,
      commitmentKeypair: opened.commitmentKeypair,
      model: imageModel,
      prompt: "Minimalist Stellar constellation logo on dark background",
    });
    const outPath = `/tmp/inferenx-${network}-image.png`;
    if (img.data[0]?.b64_json) {
      const buf = Buffer.from(img.data[0].b64_json, "base64");
      writeFileSync(outPath, buf);
      console.log(`  Saved PNG: ${outPath} (${buf.length} bytes)`);
    }
    console.log(`  Cost:    ${img.usage.cost_units} units ($${img.usage.cost_usd})`);
    console.log(`  Receipt: ${img.receipt?.requestId ?? "none"} verified=${img.receiptVerified}`);

    if (!isMainnet) {
      console.log(`  Running multimodal vision chat (google/gemma-4-26b-a4b-it:free)...`);
      const chat = await client.chatCompletionsStream({
        channelId: opened.channelId,
        commitmentKeypair: opened.commitmentKeypair,
        model: "google/gemma-4-26b-a4b-it:free",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Describe this icon in one short sentence." },
              {
                type: "image_url",
                image_url: {
                  url: "https://upload.wikimedia.org/wikipedia/commons/thumb/5/56/Stellar_Symbol.png/240px-Stellar_Symbol.png",
                },
              },
            ],
          },
        ],
      });
      console.log(`  Vision reply: ${chat.content.trim().slice(0, 140) || "(stream completed)"}`);
      if (!skipDispute) {
        console.log(`\n[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...`);
        const cs = await client.closeStart({ channelId: opened.channelId, funderKeypair });
        console.log(`  Close-Start Tx: ${cs.explorerUrl}`);
        const rf = await waitAndRefund(client, opened.channelId, funderKeypair);
        console.log(`  Refund Tx:      ${rf.explorerUrl}`);
        console.log(`\nPASS: Full Testnet multimodal + unilateral dispute lifecycle verified on-chain.\n`);
        return;
      }
    }

    const closed = (await client.closeChannel(opened.channelId, opened.commitmentKeypair)) as {
      explorerUrl?: string;
    };
    console.log(`  Close Tx: ${closed.explorerUrl ?? "ok"}`);
  }

  // Part 2 (Mainnet): Fast unilateral dispute on an unregistered short-window channel
  if (!skipDispute) {
    const disputeDeposit = parseDecimalToUnits(isMainnet ? "0.02" : "1.0");
    console.log(`\n[2/2] Opening short-window (6-ledger) channel for unilateral dispute proof...`);
    const disputeCh = await client.openChannel({
      factoryContractId: health.channelFactoryContract,
      assetContractId: assetMeta.contractId,
      assetCode: assetMeta.code,
      assetIssuer: assetMeta.issuer || undefined,
      funderKeypair,
      recipientPublicKey: health.gatewayRecipientPublicKey,
      initialDepositUnits: disputeDeposit,
      refundWaitingPeriodLedgers: 6,
      skipRegister: true,
    });
    console.log(`  Dispute Channel: ${disputeCh.channelId}`);
    console.log(`  Open Tx:         ${disputeCh.explorerUrl}`);

    await new Promise((r) => setTimeout(r, 3_500));
    const cs = await client.closeStart({ channelId: disputeCh.channelId, funderKeypair });
    console.log(`  Close-Start Tx:  ${cs.explorerUrl}`);
    const rf = await waitAndRefund(client, disputeCh.channelId, funderKeypair);
    console.log(`  Refund Tx:       ${rf.explorerUrl}`);
  }

  console.log(`\nPASS: Full ${network.toUpperCase()} verification completed.\n`);
}

main().catch((err) => {
  console.error("Verification failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
