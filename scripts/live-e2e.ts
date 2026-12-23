import { Keypair } from "@stellar/stellar-sdk";
import { InferenxClient } from "../packages/sdk-client/src/index.js";
import {
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  type L1Network,
} from "../packages/shared/src/index.js";

interface NetworkPreset {
  network: L1Network;
  gatewayUrl: string;
  rpcUrl: string;
  networkPassphrase: string;
  assetCode: string;
  defaultDeposit: string;
  defaultModel: string;
  faucetUrl?: string;
}

const NETWORK_PRESETS: Record<L1Network, NetworkPreset> = {
  mainnet: {
    network: "mainnet",
    gatewayUrl: "https://api.inferenx.incepture.dev",
    rpcUrl: "https://mainnet.sorobanrpc.com",
    networkPassphrase: "Public Global Stellar Network ; September 2015",
    assetCode: "USDC",
    defaultDeposit: "0.50",
    defaultModel: "openai/gpt-4o-mini",
  },
  testnet: {
    network: "testnet",
    gatewayUrl: "https://testnet-api.inferenx.incepture.dev",
    rpcUrl: "https://soroban-testnet.stellar.org",
    networkPassphrase: "Test SDF Network ; September 2015",
    assetCode: "NATIVE",
    defaultDeposit: "1.00",
    defaultModel: "nvidia/nemotron-3.5-super-vl:free",
    faucetUrl: "https://friendbot.stellar.org",
  },
};

function parseArgs(argv: string[]) {
  let network: L1Network = "mainnet";
  let deposit: string | undefined;
  let model: string | undefined;
  let prompt =
    "Reply in one concise sentence: how do Stellar payment channels enable pay-per-token AI?";
  let keepOpen = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--mainnet" || arg === "mainnet") {
      network = "mainnet";
    } else if (arg === "--testnet" || arg === "testnet") {
      network = "testnet";
    } else if (arg === "--network" && argv[i + 1]) {
      const val = argv[++i]!;
      if (val !== "mainnet" && val !== "testnet") {
        throw new Error(`Invalid --network value "${val}". Expected "mainnet" or "testnet".`);
      }
      network = val;
    } else if (arg.startsWith("--network=")) {
      const val = arg.slice("--network=".length);
      if (val !== "mainnet" && val !== "testnet") {
        throw new Error(`Invalid --network value "${val}". Expected "mainnet" or "testnet".`);
      }
      network = val;
    } else if (arg === "--deposit" && argv[i + 1]) {
      deposit = argv[++i]!;
    } else if (arg.startsWith("--deposit=")) {
      deposit = arg.slice("--deposit=".length);
    } else if (arg === "--model" && argv[i + 1]) {
      model = argv[++i]!;
    } else if (arg.startsWith("--model=")) {
      model = arg.slice("--model=".length);
    } else if (arg === "--prompt" && argv[i + 1]) {
      prompt = argv[++i]!;
    } else if (arg.startsWith("--prompt=")) {
      prompt = arg.slice("--prompt=".length);
    } else if (arg === "--keep-open") {
      keepOpen = true;
    }
  }

  return { network, deposit, model, prompt, keepOpen, help };
}

function printUsage(): void {
  console.log(
    [
      "Inferenx Live End-to-End Verification Script",
      "",
      "Usage:",
      "  pnpm run e2e:live -- --mainnet [--deposit 0.50] [--model openai/gpt-4o-mini] [--keep-open]",
      "  pnpm run e2e:live -- --testnet [--deposit 1.00] [--model nvidia/nemotron-3.5-super-vl:free]",
      "",
      "Environment:",
      "  INFERENX_FUNDER_SECRET   Funded Stellar secret key (S...). Required on --mainnet.",
      "                           Optional on --testnet (auto-funds fresh keypair via Friendbot if omitted).",
    ].join("\n"),
  );
}

async function fundViaFriendbot(faucetUrl: string, publicKey: string): Promise<void> {
  const res = await fetch(`${faucetUrl}/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    const body = await res.text();
    if (body.includes("createAccountAlreadyExist")) {
      return;
    }
    throw new Error(`Friendbot funding failed (${res.status}): ${body}`);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const preset = NETWORK_PRESETS[args.network];
  const depositStr = args.deposit ?? preset.defaultDeposit;
  const depositUnits = parseDecimalToUnits(depositStr);
  const model = args.model ?? preset.defaultModel;

  const secretFromEnv = process.env.INFERENX_FUNDER_SECRET?.trim() ?? "";
  let funder: Keypair;

  if (secretFromEnv) {
    funder = Keypair.fromSecret(secretFromEnv);
    if (preset.network === "testnet" && preset.faucetUrl) {
      console.log(`Ensuring Testnet wallet ${funder.publicKey()} is funded via Friendbot...`);
      await fundViaFriendbot(preset.faucetUrl, funder.publicKey());
    }
  } else if (preset.network === "testnet" && preset.faucetUrl) {
    funder = Keypair.random();
    console.log(`No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet ${funder.publicKey()} via Friendbot...`);
    await fundViaFriendbot(preset.faucetUrl, funder.publicKey());
  } else {
    throw new Error(
      [
        "Missing INFERENX_FUNDER_SECRET in environment (required for --mainnet).",
        'Export it first: export INFERENX_FUNDER_SECRET="$(stellar keys show inferenx-agent)"',
      ].join("\n"),
    );
  }

  const client = new InferenxClient({
    gatewayUrl: preset.gatewayUrl,
    network: preset.network,
    rpcUrl: preset.rpcUrl,
    networkPassphrase: preset.networkPassphrase,
  });

  console.log(`=== Inferenx Live E2E (${preset.network.toUpperCase()}) ===`);
  console.log("Gateway: ", preset.gatewayUrl);
  console.log("RPC:     ", preset.rpcUrl);
  console.log("Funder:  ", funder.publicKey());
  console.log("Deposit: ", `${depositStr} ${preset.assetCode} (${depositUnits.toString()} units)`);
  console.log("Model:   ", model);

  // 1. Probe live /health
  const health = (await client.getHealth()) as {
    status?: string;
    network?: string;
    channelFactoryContract?: string;
    defaultAssetContract?: string;
    gatewayRecipientPublicKey?: string;
    minRefundWaitingPeriodLedgers?: number;
  };

  if (
    health.status !== "ok" ||
    !health.channelFactoryContract ||
    !health.defaultAssetContract ||
    !health.gatewayRecipientPublicKey
  ) {
    throw new Error(`Unexpected /health payload from ${preset.gatewayUrl}: ${JSON.stringify(health)}`);
  }
  if (health.network && health.network !== preset.network) {
    throw new Error(
      `Gateway network mismatch: expected "${preset.network}", got "${health.network}".`,
    );
  }

  console.log("Factory: ", health.channelFactoryContract);
  console.log("Asset:   ", health.defaultAssetContract);
  console.log("Recipient:", health.gatewayRecipientPublicKey);

  // 2. Open & register on-chain payment channel
  console.log("\n1. Opening payment channel on-chain & registering with gateway...");
  const opened = await client.openChannel({
    factoryContractId: health.channelFactoryContract,
    assetContractId: health.defaultAssetContract,
    assetCode: preset.assetCode,
    funderKeypair: funder,
    recipientPublicKey: health.gatewayRecipientPublicKey,
    initialDepositUnits: depositUnits,
    refundWaitingPeriodLedgers: health.minRefundWaitingPeriodLedgers,
  });
  console.log("   Channel ID: ", opened.channelId);
  console.log("   Contract:   ", opened.contractUrl);
  console.log("   Open Tx:    ", opened.explorerUrl);

  // 3. Stream metered Mode A completion
  console.log("\n2. Streaming Mode A metered completion...");
  const checkpoints: Array<{ tokensEmitted: number; requiredCumulativeUnits: string }> = [];
  const streamRes = await client.chatCompletionsStream({
    channelId: opened.channelId,
    commitmentKeypair: opened.commitmentKeypair,
    model,
    messages: [{ role: "user", content: args.prompt }],
    maxTokens: 2048,
    expectedGatewayPublicKey: health.gatewayRecipientPublicKey,
    onCheckpoint: (cp) => {
      checkpoints.push({
        tokensEmitted: cp.tokensEmitted,
        requiredCumulativeUnits: cp.requiredCumulativeUnits,
      });
    },
  });

  if (!streamRes.receipt || !streamRes.receiptVerified) {
    throw new Error(
      `Expected cryptographically verified mpp_receipt (verified=${String(streamRes.receiptVerified)}).`,
    );
  }

  console.log("\n--- Model Response ---");
  console.log(streamRes.content.trim() || "(empty visible content)");
  console.log("----------------------");
  console.log(
    "   Checkpoints:",
    checkpoints.length === 0
      ? "0 (covered by initial commitment)"
      : checkpoints
          .map((c) => `emitted=${c.tokensEmitted} -> cumulative=${c.requiredCumulativeUnits} units`)
          .join(" | "),
  );
  console.log(
    "   Receipt:    ",
    `cost=${streamRes.receipt.costUnits} units (${formatBaseUnitsToDecimal(BigInt(streamRes.receipt.costUnits))} ${preset.assetCode}), tokens=${streamRes.receipt.promptTokens}+${streamRes.receipt.completionTokens}, verified=${streamRes.receiptVerified}`,
  );

  // 4. Inspect channel status
  console.log("\n3. Checking channel status...");
  const status = (await client.getChannelStatus(opened.channelId)) as Record<string, unknown>;
  console.log(
    "   Status:     ",
    JSON.stringify({
      status: status.status,
      depositedUnits: status.depositedUnits,
      latestCommittedUnits: status.latestCommittedUnits,
      balanceUnits: status.balanceUnits,
      tokensMetered: status.tokensMetered,
    }),
  );

  // 5. Try incremental settle (non-fatal if micro-turn is below min settle threshold)
  console.log("\n4. Testing incremental on-chain settle()...");
  try {
    const settleRes = (await client.settleChannel(
      opened.channelId,
      opened.commitmentKeypair,
    )) as Record<string, unknown>;
    console.log("   Settle Tx:  ", String(settleRes.explorerUrl ?? settleRes.txHash ?? "ok"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`   Settle note: skipped (${msg})`);
  }

  // 6. Cooperative close to settle final balance & refund remaining deposit
  if (args.keepOpen) {
    console.log("\n5. Skipping close() because --keep-open was set.");
  } else {
    console.log("\n5. Executing cooperative close() to settle & refund unspent balance...");
    const closeRes = (await client.closeChannel(
      opened.channelId,
      opened.commitmentKeypair,
    )) as Record<string, unknown>;
    console.log("   Close Tx:   ", String(closeRes.explorerUrl ?? closeRes.txHash ?? "ok"));
  }

  console.log(`\n=== Live ${preset.network.toUpperCase()} E2E Complete ===`);
}

main().catch((err) => {
  console.error("\nLive E2E failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
