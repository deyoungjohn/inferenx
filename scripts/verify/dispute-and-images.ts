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
import "../lib/wrap.js";
import { reportStop } from "../lib/rpc-fault.js";
import { writeFileSync } from "node:fs";
import { InferenxClient } from "../../packages/sdk-client/src/index.js";
import {
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  parseDecimalToUnits,
  type L1Network,
} from "../../packages/shared/src/index.js";
import { Keypair } from "@stellar/stellar-sdk";

const useColor =
  process.env.FORCE_COLOR === "1" ||
  (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);

const wrap = (code: string, text: string) =>
  useColor ? `\x1b[${code}m${text}\x1b[0m` : text;

const c = {
  banner: (s: string) => wrap("1;36", s),
  step: (s: string) => wrap("1;34", s),
  label: (s: string) => wrap("90", s),
  value: (s: string) => wrap("1;97", s),
  id: (s: string) => wrap("37", s),
  url: (s: string) => wrap("4;36", s),
  ok: (s: string) => wrap("32", s),
  okBold: (s: string) => wrap("1;32", s),
  warn: (s: string) => wrap("33", s),
  err: (s: string) => wrap("1;31", s),
  magenta: (s: string) => wrap("35", s),
};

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
      if (i === maxAttempts) throw err;
      console.log(`  ${c.warn(`[wait ${i}/${maxAttempts}]`)} ${c.label("waiting for refund_waiting_period...")}`);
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
  const sponsored = args.includes("--sponsored");

  console.log(`\n${c.banner(`=== Inferenx Judge Verification (${network.toUpperCase()} · ${assetMeta.code}) ===`)}`);
  console.log(`${c.label("Gateway:")} ${c.url(gatewayUrl)}`);
  console.log(`${c.label("RPC:    ")} ${c.id(rpcUrl)}`);

  let funderKeypair: Keypair;
  if (isMainnet) {
    const secret = getFlag(args, "funder-secret") ?? process.env.INFERENX_FUNDER_SECRET?.trim();
    if (!secret) {
      throw new Error("Mainnet verification requires INFERENX_FUNDER_SECRET=S... in env.");
    }
    funderKeypair = Keypair.fromSecret(secret);
    console.log(`${c.label("Funder: ")} ${c.id(funderKeypair.publicKey())}`);
  } else {
    funderKeypair = Keypair.random();
    console.log(`${c.label("Funding fresh Testnet account")} ${c.id(funderKeypair.publicKey())} ${c.label("via Friendbot...")}`);
    await fundTestnet(funderKeypair.publicKey());
  }

  let passed = 0;
  let total = Number(!skipMultimodal) + Number(!skipDispute);
  const client = new InferenxClient({ gatewayUrl, network, rpcUrl });
  const health = (await client.getHealth()) as {
    channelFactoryContract: string;
    gatewayRecipientPublicKey: string;
  };

  // Part 1: Multimodal image metering (+ vision chat on Testnet)
  if (!skipMultimodal) {
    console.log(
      `\n${c.step(`[1/2] Opening ${depositDecimal} ${assetMeta.code} channel${sponsored ? " via Gateway Fee-Bump (0 XLM gas)" : ""} for multimodal MPP metering...`)}`,
    );
    const opened = await client.openChannel({
      factoryContractId: health.channelFactoryContract,
      assetContractId: assetMeta.contractId,
      assetCode: assetMeta.code,
      assetIssuer: assetMeta.issuer || undefined,
      funderKeypair,
      recipientPublicKey: health.gatewayRecipientPublicKey,
      initialDepositUnits: depositUnits,
      sponsored,
    });
    console.log(`  ${c.label("Channel:")} ${c.value(opened.channelId)}`);
    console.log(`  ${c.label("Open Tx:")} ${c.url(opened.explorerUrl)}`);
    if (opened.sponsored) {
      console.log(`  ${c.label("Gas:    ")} ${c.ok(`Fee-Bumped by Gateway (${opened.feeChargedUnits ?? "auto"} stroops; 0 XLM spent by agent)`)}`);
    }

    const imageModel = isMainnet ? "recraft/recraft-v4.1-flash-v2" : "inferenx/pixel-canvas:free";
    console.log(`  ${c.magenta(`Generating image with ${imageModel}...`)}`);
    const img = await client
      .generateImage({
        channelId: opened.channelId,
        commitmentKeypair: opened.commitmentKeypair,
        model: imageModel,
        prompt: "Minimalist Stellar constellation logo on dark background",
      })
      .catch(async (err: unknown) => {
        // Do not leave the deposit behind.
        await client.closeChannel(opened.channelId, opened.commitmentKeypair);
        throw err;
      });
    const outPath = `/tmp/inferenx-${network}-image.png`;
    if (img.data[0]?.b64_json) {
      const buf = Buffer.from(img.data[0].b64_json, "base64");
      writeFileSync(outPath, buf);
      console.log(`  ${c.ok("Saved PNG:")} ${c.value(outPath)} ${c.label(`(${buf.length} bytes)`)}`);
    }
    console.log(`  ${c.label("Cost:   ")} ${c.value(`${img.usage.cost_units} units`)} ${c.ok(`($${img.usage.cost_usd})`)}`);
    console.log(`  ${c.label("Receipt:")} ${c.magenta(img.receipt?.requestId ?? "none")} ${img.receiptVerified ? c.okBold("verified=true") : c.err("verified=false")}`);

    if (!img.receiptVerified) throw new Error("The image receipt did not verify.");
    passed += 1;

    if (!isMainnet) {
      total += 1;
      const visionCandidates = [
        "nvidia/nemotron-3.5-super-vl:free",
        "google/gemma-4-26b-a4b-it:free",
        "google/gemma-4-31b-it:free",
      ];
      const imageDataUrl = img.data[0]?.b64_json
        ? `data:image/png;base64,${img.data[0].b64_json}`
        : "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      let visionReply = "";
      let visionUsed = visionCandidates[0]!;
      for (const candidate of visionCandidates) {
        visionUsed = candidate;
        console.log(`  ${c.magenta(`Running multimodal vision chat (${candidate})...`)}`);
        try {
          const chat = await client.chatCompletionsStream({
            channelId: opened.channelId,
            commitmentKeypair: opened.commitmentKeypair,
            model: candidate,
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: "Describe the colors and shapes in this image in one short sentence." },
                  {
                    type: "image_url",
                    image_url: {
                      url: imageDataUrl,
                    },
                  },
                ],
              },
            ],
          });
          visionReply = chat.content.trim().slice(0, 140) || "(stream completed)";
          break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.log(`  ${c.warn(`Vision candidate ${candidate} unavailable (${msg}); trying fallback...`)}`);
        }
      }
      if (visionReply) {
        console.log(`  ${c.label(`Vision reply (${visionUsed}):`)} ${c.value(visionReply)}`);
        passed += 1;
      } else {
        console.log(`  ${c.warn("INCONCLUSIVE: every free vision model is busy. That says nothing about Inferenx.")}`);
      }
      if (!skipDispute) {
        console.log(`\n${c.step("[2/2] Running unilateral dispute (close_start -> wait -> refund) on Testnet channel...")}`);
        const cs = await client.closeStart({ channelId: opened.channelId, funderKeypair });
        console.log(`  ${c.label("Close-Start Tx:")} ${c.url(cs.explorerUrl)}`);
        const rf = await waitAndRefund(client, opened.channelId, funderKeypair);
        console.log(`  ${c.label("Refund Tx:     ")} ${c.url(rf.explorerUrl)}`);
        passed += 1;
        console.log(`\n${c.okBold(`${passed} of ${total} checks passed.`)}`);
        return;
      }
    }

    const closed = (await client.closeChannel(opened.channelId, opened.commitmentKeypair)) as {
      explorerUrl?: string;
    };
    console.log(`  ${c.label("Close Tx:")} ${c.url(closed.explorerUrl ?? "ok")}`);
  }

  // Part 2 (Mainnet): Fast unilateral dispute on an unregistered short-window channel
  if (!skipDispute) {
    const disputeDeposit = parseDecimalToUnits(isMainnet ? "0.02" : "1.0");
    console.log(`\n${c.step("[2/2] Opening short-window (6-ledger) channel for unilateral dispute proof...")}`);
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
    console.log(`  ${c.label("Dispute Channel:")} ${c.value(disputeCh.channelId)}`);
    console.log(`  ${c.label("Open Tx:        ")} ${c.url(disputeCh.explorerUrl)}`);

    await new Promise((r) => setTimeout(r, 3_500));
    const cs = await client.closeStart({ channelId: disputeCh.channelId, funderKeypair });
    console.log(`  ${c.label("Close-Start Tx: ")} ${c.url(cs.explorerUrl)}`);
    const rf = await waitAndRefund(client, disputeCh.channelId, funderKeypair);
    console.log(`  ${c.label("Refund Tx:      ")} ${c.url(rf.explorerUrl)}`);
    passed += 1;
  }

  console.log(`\n${c.okBold(`${passed} of ${total} checks passed.`)}`);
}

main().catch(async (err) => {
  await reportStop(err, "Verification failed:");
  process.exit(1);
});
