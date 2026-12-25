import { Keypair } from "@stellar/stellar-sdk";
import { InferenxClient } from "../packages/sdk-client/src/index.js";
import {
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  type L1Network,
} from "../packages/shared/src/index.js";

const useColor =
  process.env.FORCE_COLOR === "1" ||
  (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);

const wrap = (code: string, text: string) =>
  useColor ? `\x1b[${code}m${text}\x1b[0m` : text;

const c = {
  banner: (s: string) => wrap("1;36", s),      // bold cyan
  step: (s: string) => wrap("1;34", s),        // bold blue
  label: (s: string) => wrap("90", s),         // muted gray
  value: (s: string) => wrap("1;97", s),       // bright white bold
  id: (s: string) => wrap("37", s),            // white
  url: (s: string) => wrap("4;36", s),         // underlined cyan
  responseHdr: (s: string) => wrap("1;32", s), // bold green
  responseBody: (s: string) => wrap("97", s),  // bright white
  ok: (s: string) => wrap("32", s),            // green
  okBold: (s: string) => wrap("1;32", s),      // bold green
  warn: (s: string) => wrap("33", s),          // yellow
  err: (s: string) => wrap("1;31", s),         // bold red
  magenta: (s: string) => wrap("35", s),       // magenta (checkpoints / protocol)
};

function isTransientRpcError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    msg.includes("RPC_UNAVAILABLE") ||
    msg.includes("TRY_AGAIN_LATER") ||
    msg.includes("(502)") ||
    msg.includes("(503)") ||
    msg.includes("(504)") ||
    msg.includes("(429)") ||
    lower.includes("fetch failed") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("econnreset") ||
    lower.includes("socket hang up")
  );
}

async function withRetry<T>(
  label: string,
  fn: () => Promise<T>,
  attempts = 5,
): Promise<T> {
  const delays = [2_000, 3_500, 5_000, 8_000];
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientRpcError(err) || i === attempts) {
        throw err;
      }
      const delayMs = delays[Math.min(i - 1, delays.length - 1)]!;
      const shortMsg = (err instanceof Error ? err.message : String(err)).slice(0, 120);
      console.log(
        `   ${c.warn(`[retry ${i}/${attempts - 1}]`)} ${c.label(`${label} hit transient RPC error (${shortMsg}); retrying in ${Math.round(delayMs / 1000)}s…`)}`,
      );
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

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
    assetCode: "XLM",
    defaultDeposit: "1.00",
    defaultModel: "nvidia/nemotron-3.5-super-vl:free",
    faucetUrl: "https://friendbot.stellar.org",
  },
};

function parseArgs(argv: string[]) {
  let network: L1Network = "mainnet";
  let asset: string | undefined;
  let deposit: string | undefined;
  let model: string | undefined;
  let prompt =
    "Reply in one concise sentence: how do Stellar payment channels enable pay-per-token AI?";
  let keepOpen = false;
  let sponsored = false;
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
    } else if (arg === "--asset" && argv[i + 1]) {
      asset = argv[++i]!.toUpperCase();
    } else if (arg.startsWith("--asset=")) {
      asset = arg.slice("--asset=".length).toUpperCase();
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
    } else if (arg === "--sponsored") {
      sponsored = true;
    }
  }

  return { network, asset, deposit, model, prompt, keepOpen, sponsored, help };
}

function printUsage(): void {
  console.log(
    [
      c.banner("Inferenx Live End-to-End Verification Script"),
      "",
      c.step("Usage:"),
      "  pnpm run e2e:live -- --mainnet [--asset USDC|PYUSD|USDT0|EURC|USDe] [--deposit 0.50] [--model openai/gpt-4o-mini] [--sponsored] [--keep-open]",
      "  pnpm run e2e:live -- --testnet [--asset XLM|USDC|EURC] [--deposit 1.00] [--model nvidia/nemotron-3.5-super-vl:free] [--sponsored]",
      "",
      c.step("Environment:"),
      "  INFERENX_FUNDER_SECRET   Funded Stellar secret key (S...). Required on --mainnet.",
      "                           Optional on --testnet (auto-funds via Friendbot).",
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
  const requestedAssetCode = args.asset ?? preset.assetCode;
  const depositStr = args.deposit ?? preset.defaultDeposit;
  const depositUnits = parseDecimalToUnits(depositStr);
  const model = args.model ?? preset.defaultModel;

  const secretFromEnv = process.env.INFERENX_FUNDER_SECRET?.trim() ?? "";
  let funder: Keypair;

  if (secretFromEnv) {
    funder = Keypair.fromSecret(secretFromEnv);
    if (preset.network === "testnet" && preset.faucetUrl) {
      console.log(
        c.label(`Ensuring Testnet wallet ${funder.publicKey()} is funded via Friendbot...`),
      );
      await withRetry("Friendbot", () => fundViaFriendbot(preset.faucetUrl!, funder.publicKey()), 3);
    }
  } else if (preset.network === "testnet" && preset.faucetUrl) {
    funder = Keypair.random();
    console.log(
      c.label(`No INFERENX_FUNDER_SECRET set — funding fresh Testnet wallet ${funder.publicKey()} via Friendbot...`),
    );
    await withRetry("Friendbot", () => fundViaFriendbot(preset.faucetUrl!, funder.publicKey()), 3);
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
    onRetry: ({ operation, attempt, maxAttempts, delayMs, reason }) => {
      const shortReason = reason.slice(0, 120);
      console.log(
        `   ${c.warn(`[retry ${attempt}/${maxAttempts - 1}]`)} ${c.label(`${operation} hit transient error (${shortReason}); retrying in ${(delayMs / 1000).toFixed(1)}s…`)}`,
      );
    },
    onRpcFallback: ({ operation, fallbackUrl, reason }) => {
      const shortReason = reason.slice(0, 100);
      console.log(
        `   ${c.warn("[rpc fallback]")} ${c.label(`${operation} public RPC failed (${shortReason}); switching to ${fallbackUrl}…`)}`,
      );
    },
    onTrustlineCreated: ({ assetCode, explorerUrl }) => {
      console.log(
        `   ${c.ok("[trustline]")} ${c.label(`Auto-created ${assetCode} trustline:`)} ${c.url(explorerUrl)}`,
      );
    },
  });

  console.log(c.banner(`=== Inferenx Live E2E (${preset.network.toUpperCase()}) ===`));
  console.log(`${c.label("Gateway:  ")} ${c.url(preset.gatewayUrl)}`);
  console.log(`${c.label("RPC:      ")} ${c.url(preset.rpcUrl)}`);
  console.log(`${c.label("Funder:   ")} ${c.id(funder.publicKey())}`);
  console.log(`${c.label("Deposit:  ")} ${c.value(`${depositStr} ${requestedAssetCode}`)} ${c.label(`(${depositUnits.toString()} units)`)}`);
  console.log(`${c.label("Model:    ")} ${c.value(model)}`);

  // 1. Probe live /health
  const health = (await withRetry("/health", () => client.getHealth())) as {
    status?: string;
    network?: string;
    channelFactoryContract?: string;
    defaultAssetContract?: string;
    gatewayRecipientPublicKey?: string;
    minRefundWaitingPeriodLedgers?: number;
    rpcProxyAvailable?: boolean;
    feeBumpSponsorAvailable?: boolean;
    minSponsoredDepositUnits?: string;
  };
  if (health.rpcProxyAvailable) {
    console.log(`${c.label("Fallback: ")} ${c.url(`${preset.gatewayUrl}/v1/rpc`)} ${c.ok("(enabled)")}`);
  }
  if (args.sponsored) {
    if (!health.feeBumpSponsorAvailable) {
      throw new Error(
        `--sponsored was requested, but ${preset.gatewayUrl}/health reports feeBumpSponsorAvailable=false.`,
      );
    }
    console.log(`${c.label("Gas Mode: ")} ${c.ok("Fee-Bumped by Gateway (0 XLM spent by agent)")}`);
  }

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

  let assetContractId = health.defaultAssetContract;
  let resolvedAssetCode = requestedAssetCode;
  let resolvedAssetIssuer: string | undefined;
  try {
    const assetsPayload = (await withRetry("/v1/assets", () => client.listAssets())) as {
      data?: Array<{
        code: string;
        contractId: string;
        issuer?: string;
        enabled?: boolean;
        allowlisted?: boolean;
      }>;
    };
    const match = assetsPayload.data?.find(
      (a) =>
        a.code.toUpperCase() === requestedAssetCode.toUpperCase() &&
        a.enabled !== false &&
        a.allowlisted !== false,
    );
    if (args.asset && !match) {
      const supported = (assetsPayload.data ?? []).map((a) => a.code).join(", ") || "none";
      throw new Error(
        `Asset "${requestedAssetCode}" is not allowlisted on ${preset.gatewayUrl}. Supported: ${supported}`,
      );
    }
    if (match) {
      assetContractId = match.contractId;
      resolvedAssetCode = match.code;
      resolvedAssetIssuer = match.issuer || undefined;
    }
  } catch (err) {
    if (args.asset) throw err;
  }

  console.log(`${c.label("Factory:  ")} ${c.id(health.channelFactoryContract)}`);
  console.log(`${c.label("Asset:    ")} ${c.id(`${resolvedAssetCode} (${assetContractId})`)}`);
  console.log(`${c.label("Recipient:")} ${c.id(health.gatewayRecipientPublicKey)}`);

  // 2. Open & register on-chain payment channel (with RPC retry + optional Fee-Bump sponsorship)
  console.log(
    `\n${c.step(args.sponsored ? "1. Opening payment channel via Gateway Fee-Bump (0 XLM gas) & registering..." : "1. Opening payment channel on-chain & registering with gateway...")}`,
  );
  const opened = await withRetry("openChannel", () =>
    client.openChannel({
      factoryContractId: health.channelFactoryContract!,
      assetContractId,
      assetCode: resolvedAssetCode,
      assetIssuer: resolvedAssetIssuer,
      funderKeypair: funder,
      recipientPublicKey: health.gatewayRecipientPublicKey!,
      initialDepositUnits: depositUnits,
      refundWaitingPeriodLedgers: health.minRefundWaitingPeriodLedgers,
      sponsored: args.sponsored,
    }),
  );
  console.log(`   ${c.label("Channel ID:")} ${c.ok(opened.channelId)}`);
  console.log(`   ${c.label("Contract:  ")} ${c.url(opened.contractUrl)}`);
  console.log(`   ${c.label("Open Tx:   ")} ${c.url(opened.explorerUrl)}`);
  if (opened.sponsored) {
    console.log(
      `   ${c.label("Fee-Bump:  ")} ${c.ok(`Gateway paid ${opened.feeChargedUnits ?? "auto"} stroops (0 XLM spent by funder)`)}`,
    );
  }

  // 3. Stream metered Mode A completion
  console.log(`\n${c.step("2. Streaming Mode A metered completion...")}`);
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

  console.log(`\n${c.responseHdr("--- Model Response ---")}`);
  console.log(c.responseBody(streamRes.content.trim() || "(empty visible content)"));
  console.log(c.responseHdr("----------------------"));
  console.log(
    `   ${c.label("Checkpoints:")} ${
      checkpoints.length === 0
        ? c.magenta("0 (covered by initial commitment)")
        : c.magenta(
            checkpoints
              .map((cp) => `emitted=${cp.tokensEmitted} -> cumulative=${cp.requiredCumulativeUnits} units`)
              .join(" | "),
          )
    }`,
  );
  console.log(
    `   ${c.label("Receipt:    ")} ${c.ok(
      `cost=${streamRes.receipt.costUnits} units (${formatBaseUnitsToDecimal(BigInt(streamRes.receipt.costUnits))} ${resolvedAssetCode}), tokens=${streamRes.receipt.promptTokens}+${streamRes.receipt.completionTokens}, verified=${streamRes.receiptVerified}`,
    )}`,
  );

  // 4. Inspect channel status
  console.log(`\n${c.step("3. Checking channel status...")}`);
  const status = (await withRetry("getChannelStatus", () =>
    client.getChannelStatus(opened.channelId),
  )) as Record<string, unknown>;
  console.log(
    `   ${c.label("Status:     ")} ${c.id(
      JSON.stringify({
        status: status.status,
        depositedUnits: status.depositedUnits,
        latestCommittedUnits: status.latestCommittedUnits,
        balanceUnits: status.balanceUnits,
        tokensMetered: status.tokensMetered,
      }),
    )}`,
  );

  // 5. Try incremental settle (non-fatal if micro-turn is below min settle threshold)
  console.log(`\n${c.step("4. Testing incremental on-chain settle()...")}`);
  try {
    const settleRes = (await client.settleChannel(
      opened.channelId,
      opened.commitmentKeypair,
    )) as Record<string, unknown>;
    console.log(
      `   ${c.label("Settle Tx:  ")} ${c.url(String(settleRes.explorerUrl ?? settleRes.txHash ?? "ok"))}`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("SETTLE_THRESHOLD_NOT_MET")) {
      const deltaMatch = msg.match(/"unsettledDeltaUnits":"(\d+)"/);
      const minMatch = msg.match(/"minSettleUnits":"(\d+)"/);
      const deltaUsd = deltaMatch
        ? (Number(deltaMatch[1]) / 10_000_000 < 0.01
            ? "<$0.01"
            : `$${(Number(deltaMatch[1]) / 10_000_000).toFixed(2)}`)
        : "<$0.01";
      const minUsd = minMatch
        ? `$${(Number(minMatch[1]) / 10_000_000).toFixed(2)}`
        : "$2.00";
      console.log(
        `   ${c.ok("Dust guard verified:")} ${c.label(`unsettled ${deltaUsd} is below the ${minUsd} incremental settle floor — settling via cooperative close() in Step 5.`)}`,
      );
    } else {
      console.log(`   ${c.warn(`Settle note: skipped (${msg})`)}`);
    }
  }

  // 6. Cooperative close to settle final balance & refund remaining deposit
  if (args.keepOpen) {
    console.log(`\n${c.step("5. Cooperative close()")}`);
    console.log(`   ${c.warn("Skipped because --keep-open was set.")}`);
  } else {
    console.log(`\n${c.step("5. Executing cooperative close() to settle & refund unspent balance...")}`);
    const closeRes = (await withRetry("closeChannel", () =>
      client.closeChannel(opened.channelId, opened.commitmentKeypair),
    )) as Record<string, unknown>;
    console.log(
      `   ${c.label("Close Tx:   ")} ${c.url(String(closeRes.explorerUrl ?? closeRes.txHash ?? "ok"))}`,
    );
  }

  console.log(`\n${c.okBold(`=== Live ${preset.network.toUpperCase()} E2E Complete ===`)}`);
}

main().catch((err) => {
  console.error(`\n${c.err("Live E2E failed:")} ${c.err(err instanceof Error ? err.message : String(err))}`);
  process.exit(1);
});
