import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

for (const envPath of [
  resolve(__dirname, "../.env"),
  resolve(__dirname, "../packages/gateway/.env"),
  resolve(__dirname, "../packages/web/.env"),
]) {
  if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Ignore malformed or unreadable optional env files
    }
  }
}

import { Keypair } from "@stellar/stellar-sdk";
import { InferenxClient } from "../packages/sdk-client/dist/index.js";

/**
 * Clean autonomous streaming agent demo.
 * - Loads .env automatically from repo root, packages/gateway/.env, and packages/web/.env.
 * - Streams agent prose uninterrupted to stdout (zero mid-sentence checkpoint noise).
 * - Buffers mid-stream checkpoints and prints billing/receipt telemetry cleanly to stderr
 *   in a separate footer block after each completed turn.
 */
const GATEWAY =
  process.env.INFERENX_GATEWAY_URL ||
  process.env.VITE_GATEWAY_URL ||
  "https://inferenx.incepture.dev";
const NETWORK = (process.env.CHAIN_NETWORK === "mainnet" ? "mainnet" : "testnet") as
  | "testnet"
  | "mainnet";
const RPC_URL = process.env.CHAIN_RPC_URL || process.env.VITE_CHAIN_RPC_URL || "";
const FAUCET_URL = process.env.FAUCET_URL || process.env.VITE_FAUCET_URL || "";
const FUNDER_SECRET = process.env.FUNDER_SECRET_KEY || "";
const MODEL =
  process.env.INFERENX_MODEL ||
  (NETWORK === "testnet" ? "openrouter/free" : "openai/gpt-4o-mini");

const DIM = "\x1b[2m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const RESET = "\x1b[0m";

async function main() {
  if (!RPC_URL) {
    throw new Error(
      "Set CHAIN_RPC_URL (or VITE_CHAIN_RPC_URL) in your environment or .env before running demo:agent.",
    );
  }

  let funder: Keypair;
  if (FUNDER_SECRET) {
    funder = Keypair.fromSecret(FUNDER_SECRET);
  } else {
    if (NETWORK !== "testnet" || !FAUCET_URL) {
      throw new Error(
        "Set FUNDER_SECRET_KEY (or FAUCET_URL / VITE_FAUCET_URL on testnet) in your environment or .env.",
      );
    }
    funder = Keypair.random();
    process.stderr.write(
      `${DIM}[setup] Funding ephemeral Testnet wallet ${funder.publicKey()}...${RESET}\n`,
    );
    const fRes = await fetch(`${FAUCET_URL}?addr=${encodeURIComponent(funder.publicKey())}`);
    if (!fRes.ok) throw new Error(`Faucet failed: HTTP ${fRes.status}`);
  }

  const commitmentKeypair = Keypair.random();
  const client = new InferenxClient({
    gatewayUrl: GATEWAY,
    network: NETWORK,
    rpcUrl: RPC_URL,
  });

  const health = await client.getHealth();
  const opened = await client.openChannel({
    funderKeypair: funder,
    commitmentKeypair,
    factoryContractId: String(health.channelFactoryContract),
    assetContractId: String(health.defaultAssetContract),
    recipientPublicKey: String(health.gatewayRecipientPublicKey),
    initialDepositUnits: 10_000_000n,
    refundWaitingPeriodLedgers: 10,
  });
  process.stderr.write(`${DIM}[setup] Channel open: ${opened.channelId} (${GATEWAY})${RESET}\n`);

  const prompts = [
    "Give a 2-sentence technical summary of pay-per-token AI inference.",
    "Now list 3 concrete agent use cases where per-token settlement beats monthly subscriptions.",
  ];

  const history: Array<{ role: "user" | "assistant"; content: string }> = [];

  for (const prompt of prompts) {
    history.push({ role: "user", content: prompt });
    process.stderr.write(`\n${CYAN}User:${RESET} ${prompt}\n${GREEN}Agent:${RESET}\n`);

    const checkpoints: string[] = [];

    const res = await client.chatCompletionsStream({
      channelId: opened.channelId,
      commitmentKeypair,
      model: MODEL,
      messages: history,
      onToken: (token) => {
        // Pure, uninterrupted agent prose on stdout
        process.stdout.write(token);
      },
      onCheckpoint: (cp) => {
        // Record quietly without interrupting streamed prose
        checkpoints.push(cp.requiredCumulativeUnits);
      },
    });

    process.stdout.write("\n");
    history.push({ role: "assistant", content: res.content });

    // Separate telemetry footer printed cleanly to stderr after the response finishes
    const cpSummary =
      checkpoints.length > 0
        ? `${checkpoints.length} checkpoint${checkpoints.length > 1 ? "s" : ""} (${checkpoints.join(" -> ")} units)`
        : "prepaid credit";
    const tokens = res.receipt
      ? `${res.receipt.promptTokens}+${res.receipt.completionTokens} tokens`
      : "n/a";
    const cost = res.receipt ? `${res.receipt.costUnits} units` : "n/a";
    const verified = res.receiptVerified ? "verified" : "unverified";

    process.stderr.write(
      `${DIM}  └─ billing: ${tokens} · ${cost} · ${cpSummary} · receipt ${verified}${RESET}\n`,
    );
  }

  const closed = await client.closeChannel(opened.channelId);
  process.stderr.write(
    `\n${DIM}[settlement] Channel closed cooperatively · tx=${String(closed.txHash ?? "ok")}${RESET}\n`,
  );
}

main().catch((err) => {
  process.stderr.write(`Agent error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
