import { chooseFactory } from "./factory.js";
import { assertKnownOptions, assertNotAnOption, unitsOption } from "./options.js";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { createFilePayoutLog, InferenxClient } from "@inferenx/sdk-client";
import {
  DEFAULT_CHAT_MODELS,
  DEFAULT_VISION_MODELS,
  formatCostLimitNotice,
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  decodeAgentToken,
  encodeAgentToken,
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  type L1Network,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { assertNotSymlinkPath, runAgentCommand } from "./agent.js";
import { runCheckoutCommand } from "./checkout-cmd.js";
import {
  colorPerStream,
  createPalette,
  isTerminal,
  paintHelp,
  paintJson,
  paintLinks,
  sanitizeTerminalText,
  streamSupportsColor,
} from "./colors.js";
import { startInferenxProxy } from "./proxy.js";
import {
  backupExistingSession,
  defaultSessionPath,
  loadSession,
  saveSession,
  saveUnregisteredChannel,
  type CliSessionState,
} from "./session.js";
import { runSessionsCommand } from "./sessions.js";
import { runWalletCommand } from "./wallet.js";

export interface CliIo {
  stdout: (chunk: string) => void;
  stderr: (chunk: string) => void;
  client?: InferenxClient;
}

interface ParsedFlags {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const { version: CLI_VERSION } = createRequire(import.meta.url)("../package.json") as {
  version: string;
};

const GLOBAL_VALUE_FLAGS = /^--(gateway|network|rpc-url|session|token|token-file)(=|$)/;

/** Allows global options before the command: `inferenx --network testnet models`. */
function commandFirst(argv: string[]): string[] {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  let end = 0;
  while (end < args.length) {
    const match = GLOBAL_VALUE_FLAGS.exec(args[end]!);
    if (!match) break;
    end += match[2] === "=" ? 1 : 2;
  }
  return [...args.slice(end), ...args.slice(0, end)];
}

const assetName = (code: unknown): string => (/^(native|xlm)$/i.test(String(code)) ? "XLM" : sanitizeTerminalText(String(code ?? "")));

export function parseArgv(argv: string[]): ParsedFlags {
  const normalized = commandFirst(argv);
  const [command = "help", ...rest] = normalized;
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!;
    // Everything after `--` is text, even if it looks like an option.
    if (token === "--") {
      positionals.push(...rest.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = rest[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      if (command !== "checkout") assertNotAnOption(token);
      positionals.push(token);
    }
  }

  return { command, positionals, flags };
}


function readSecretFlagOrFile(
  flags: Record<string, string | boolean>,
  flagName: string,
  fileFlagName: string,
  envVar: string,
  fallback: string,
  stderr: (s: string) => void,
): string {
  const filePath = getStringFlag(flags, fileFlagName);
  if (filePath) {
    return readFileSync(filePath, "utf8").trim();
  }
  const direct = getStringFlag(flags, flagName);
  if (direct) {
    const c = createPalette(streamSupportsColor(process.stderr));
    stderr(
      `${c.warn(`[security warning] Passing --${flagName} on the command line exposes secrets in process listings and shell history. Prefer ${envVar} or --${fileFlagName}.`)}\n`,
    );
    return direct;
  }
  return fallback || process.env[envVar] || "";
}

function getStringFlag(
  flags: Record<string, string | boolean>,
  key: string,
  fallback?: string,
): string | undefined {
  const val = flags[key];
  if (typeof val === "string") return val;
  return fallback;
}

function getCountFlag(
  flags: Record<string, string | boolean>,
  key: string,
): number | undefined {
  const raw = flags[key];
  if (raw === undefined) return undefined;
  const count = Number(raw);
  if (raw === true || !Number.isInteger(count) || count < 1) {
    throw new Error(`Invalid --${key} "${raw}": expected a whole number of 1 or more.`);
  }
  return count;
}

function printHelp(io: CliIo): void {
  const text = [
    "Inferenx CLI — Pay-Per-Token AI Inference over Stellar MPP Channels",
    "",
    "Usage: inferenx <command> [options]",
    "",
    "Commands:",
    "  models       [--limit 20]                            List gateway chat models & unit pricing",
    "  image-models                                         List multimodal image models & per-image pricing",
    "  open         [--deposit 1.0] [--asset XLM] [--sponsored] [--faucet] [--wait-ledgers N] [--no-register]",
    "                                                       Open (& register) a Stellar channel",
    "  chat         \"<prompt>\" [--model ...] [--image-url <url>]  Stream Mode A metered completion",
    "  image        \"<prompt>\" [--model ...] [--out img.png]      Generate image metered over MPP channel",
    "  status   [--channel C...]                            Inspect on-chain + off-chain state",
    "  topup    --amount <decimal> [--channel C...]         Top up open channel on-chain",
    "  settle   [--channel C...]                            Pay out billed usage and keep the channel open",
    "  close    [--channel C...] [--max-shortfall-units N]  Cooperative close() + refund remainder",
    "  register [--channel C...] [--asset USDC]             Register an open channel again if the gateway missed it",
    "  dispute  [--wait] [--channel C...]                   Unilateral close_start() [+ refund()]",
    "  checkout <url> [-X POST] [-d '...'] [--source <id>] [--wallet C...]",
    "                                                       Pay any Stellar x402 or MPP endpoint (also `stellar inferenx checkout`)",
    "  wallet   <deploy|status|fund|set-budget|approve-merchant|revoke-merchant|pause|verify-limits>",
    "                                                       Manage policy-enforced Soroban AgentWallet smart accounts",
    "  agent    run \"<goal>\" [--workspace <dir>] [--wallet C...] [--out report.md]",
    "                                                       Run the autonomous tool-using agent over Inferenx MPP",
    "  proxy    [--port 4020] [--host 127.0.0.1] [--api-key <token>] [--passthrough-mpp]",
    "                                                       Start local OpenAI-compatible proxy (Cline/Aider/OpenCode/n8n)",
    "  sessions [list|backup|restore|delete] [<channel>]    List saved channels, back up, switch back or delete their keys",
    "  import-token <ifx_tok_v1...>                         Import scoped Agent Token into local session.json",
    "  export-token                                         Export active channel as a scoped Agent Token",
    "",
    "Global options:",
    "  --gateway <url>      Gateway base URL (default: $INFERENX_GATEWAY_URL or the hosted gateway)",
    "  --network <net>      Stellar network: testnet | mainnet",
    "  --session <path>     Session file path (default: OS config dir or $INFERENX_SESSION_FILE)",
    "  --token <token>      Scoped Agent Token (or $INFERENX_AGENT_TOKEN env var; no session file needed)",
    "",
  ].join("\n");
  io.stdout(paintHelp(text, createPalette(streamSupportsColor(process.stdout))));
}

async function fundViaTestnetFaucet(publicKey: string): Promise<void> {
  const faucetUrl = process.env.FAUCET_URL?.trim() || "https://friendbot.stellar.org";
  const res = await fetch(`${faucetUrl.replace(/\/+$/, "")}/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Testnet Faucet funding failed (${res.status}): ${await res.text()}`);
  }
}

const KNOWN_CLI_COMMANDS = new Set([
  "help",
  "version",
  "models",
  "image-models",
  "open",
  "register",
  "chat",
  "image",
  "status",
  "topup",
  "settle",
  "close",
  "dispute",
  "refund",
  "checkout",
  "wallet",
  "agent",
  "proxy",
  "sessions",
  "session",
  "import-token",
  "export-token",
]);

export async function runCli(
  rawArgv: string[],
  baseIo: CliIo = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  },
): Promise<number> {
  const argv = commandFirst(rawArgv);
  const io = colorPerStream(baseIo);
  const { command, positionals, flags } = parseArgv(argv);
  const out = createPalette(streamSupportsColor(process.stdout));
  const err = createPalette(streamSupportsColor(process.stderr));
  const done = (message: string) => io.stdout(`${out.okBold(message)}\n`);
  const field = (label: string, value: string) =>
    io.stdout(`  ${out.label(label.padEnd(11))} ${value}\n`);
  const progress = (message: string) => io.stderr(`${err.step(message)}\n`);
  if (command === "help" || flags.help || command === "--help" || command === "-h") {
    printHelp(io);
    return 0;
  }
  if (command === "version" || command === "--version" || command === "-v" || flags.version) {
    io.stdout(`inferenx ${CLI_VERSION}\n`);
    return 0;
  }
  if (!KNOWN_CLI_COMMANDS.has(command)) {
    io.stderr(`${err.err(`Unknown command: ${command}`)}\n`);
    printHelp(io);
    return 1;
  }

  assertKnownOptions(command, flags);

  if (command === "checkout") {
    return runCheckoutCommand(argv.slice(1), io);
  }

  const sessionPath = getStringFlag(flags, "session") ?? defaultSessionPath();

  const readTokenInput = (positional?: string): string => {
    const fileFlag = getStringFlag(flags, "token-file");
    if (fileFlag) {
      return readFileSync(fileFlag, "utf8").trim();
    }
    const cliFlag = getStringFlag(flags, "token");
    if (positional || cliFlag) {
      io.stderr(
        `${err.warn("[inferenx] Warning: passing an Agent Token via CLI argv can expose your scoped commitment secret in shell history or process listings. Prefer INFERENX_AGENT_TOKEN or --token-file.")}\n`,
      );
      return (positional ?? cliFlag ?? "").trim();
    }
    return (process.env.INFERENX_AGENT_TOKEN ?? "").trim();
  };

  if (command === "sessions" || command === "session") {
    return runSessionsCommand(positionals, flags, sessionPath, io, out);
  }

  if (command === "import-token") {
    const rawToken = readTokenInput(positionals[0]);
    if (!rawToken) {
      throw new Error("Provide a scoped Agent Token: inferenx import-token ifx_tok_v1...");
    }
    const decoded = decodeAgentToken(rawToken);
    backupExistingSession(sessionPath, decoded.channelId, io.stderr);
    saveSession(
      {
        gatewayUrl: decoded.gatewayUrl,
        network: decoded.network,
        channelId: decoded.channelId,
        assetCode: decoded.assetCode,
        commitmentSecret: decoded.commitmentSecret,
        updatedAt: new Date().toISOString(),
      },
      sessionPath,
    );
    done(`Imported scoped Inferenx Agent Token for ${decoded.channelId} (${decoded.network} · ${decoded.assetCode})`);
    field("Gateway:", out.url(decoded.gatewayUrl));
    field("Session:", out.id(sessionPath));
    return 0;
  }

  const rawTokenInput = readTokenInput();
  const tokenSession: CliSessionState | null = rawTokenInput
    ? (() => {
        const d = decodeAgentToken(rawTokenInput);
        return {
          gatewayUrl: d.gatewayUrl,
          network: d.network,
          channelId: d.channelId,
          assetCode: d.assetCode,
          commitmentSecret: d.commitmentSecret,
          updatedAt: new Date().toISOString(),
        };
      })()
    : null;

  const rawSaved = tokenSession ?? loadSession(sessionPath);
  const explicitNet = getStringFlag(flags, "network");
  if (explicitNet && explicitNet !== "mainnet" && explicitNet !== "testnet") {
    throw new Error(`Invalid --network "${explicitNet}". Expected "mainnet" or "testnet".`);
  }
  const saved = explicitNet && rawSaved?.network && rawSaved.network !== explicitNet ? null : rawSaved;

  const networkRaw =
    explicitNet ??
    saved?.network ??
    process.env.CHAIN_NETWORK ??
    "testnet";
  if (networkRaw !== "mainnet" && networkRaw !== "testnet") {
    throw new Error(`Invalid network "${networkRaw}". Expected "mainnet" or "testnet".`);
  }
  const network: L1Network = networkRaw;

  const hosted = { mainnet: "https://api.inferenx.incepture.dev", testnet: "https://testnet-api.inferenx.incepture.dev" };
  let namedGateway = saved?.gatewayUrl ?? process.env.INFERENX_GATEWAY_URL?.trim();
  // A setting left over from the other network must not win over the network that was asked for.
  const otherNetwork: L1Network = network === "mainnet" ? "testnet" : "mainnet";
  if ((explicitNet || saved?.network) && namedGateway?.replace(/\/+$/, "") === hosted[otherNetwork]) {
    if (!getStringFlag(flags, "gateway")) {
      io.stderr(`The gateway in your settings is for ${otherNetwork === "mainnet" ? "Mainnet" : "Testnet"}, so this uses ${hosted[network]}\n`);
    }
    namedGateway = undefined;
  }
  const gatewayUrl = getStringFlag(flags, "gateway") ?? (namedGateway || hosted[network]);

  const envNetworkRaw = process.env.CHAIN_NETWORK?.trim().toLowerCase();
  const envPassphrase = process.env.CHAIN_NETWORK_PASSPHRASE ?? "";
  const envRpc = process.env.CHAIN_RPC_URL ?? "";
  const inferredEnvNetwork: L1Network | undefined =
    envNetworkRaw === "mainnet" || envNetworkRaw === "testnet"
      ? envNetworkRaw
      : envPassphrase.includes("Public Global Stellar Network") || envRpc.toLowerCase().includes("mainnet")
        ? "mainnet"
        : envPassphrase.includes("Test SDF Network") || envRpc.toLowerCase().includes("testnet")
          ? "testnet"
          : undefined;
  const envMatchesTargetNetwork = !inferredEnvNetwork || inferredEnvNetwork === network;
  const rpcUrl =
    getStringFlag(flags, "rpc-url") ??
    (envMatchesTargetNetwork ? process.env.CHAIN_RPC_URL : undefined);
  const networkPassphrase = envMatchesTargetNetwork
    ? process.env.CHAIN_NETWORK_PASSPHRASE
    : undefined;

  const client =
    io.client ??
    new InferenxClient({
      gatewayUrl,
      network,
      rpcUrl,
      networkPassphrase,
      payoutLog: createFilePayoutLog(dirname(sessionPath)),
    });

  if (command === "wallet") {
    const [subcommand = "help", ...restPos] = positionals;
    return runWalletCommand({
      subcommand,
      positionals: restPos,
      flags,
      network,
      gatewayUrl,
      rpcUrl,
      networkPassphrase,
      io,
    });
  }

  if (command === "agent") {
    const [subcommand = "help", ...restPos] = positionals;
    return runAgentCommand({
      subcommand,
      positionals: restPos,
      flags,
      network,
      gatewayUrl,
      rpcUrl,
      networkPassphrase,
      io,
    });
  }

  if (command === "models") {
    const limit = getCountFlag(flags, "limit") ?? 20;
    const res = (await client.listModels()) as {
      data?: Array<{
        id: string;
        inputPriceUsdPer1M: string;
        outputPriceUsdPer1M: string;
        contextWindow: number;
      }>;
    };
    // Testnet accepts only free models, so they come first there.
    const refused = (id: string) => network === "testnet" && !id.endsWith(":free");
    const items = (res.data ?? []).sort((a, b) => Number(refused(a.id)) - Number(refused(b.id))).slice(0, limit);
    for (const m of items) {
      io.stdout(
        `${out.value(m.id.padEnd(42))} ${out.label("in=")}${out.ok(`$${m.inputPriceUsdPer1M}/1M`)}  ${out.label("out=")}${out.ok(`$${m.outputPriceUsdPer1M}/1M`)}  ${out.label(`ctx=${m.contextWindow}`)}\n`,
      );
    }
    return 0;
  }

  if (command === "image-models") {
    const res = (await client.listImageModels()) as {
      data?: Array<{
        id: string;
        priceUsdPerImage: string;
        priceUnitsPerImage: string;
        billingUnit: string;
        free: boolean;
      }>;
    };
    for (const m of res.data ?? []) {
      const tag = m.free ? "[FREE-TESTNET]" : `[${m.billingUnit}]`;
      io.stdout(
        `${out.value(m.id.padEnd(40))} ${out.ok(`$${m.priceUsdPerImage}/img`)} ${out.label(`(${m.priceUnitsPerImage} units)`)} ${out.magenta(tag)}\n`,
      );
    }
    return 0;
  }

  if (command === "open") {
    const depositDecimal = getStringFlag(flags, "deposit", "1.0")!;
    const depositUnits = parseDecimalToUnits(depositDecimal);
    if (depositUnits <= 0n) {
      throw new Error(`Invalid --deposit "${depositDecimal}": deposit must be greater than zero.`);
    }
    const useTestnetFaucet = Boolean(flags.faucet);
    const hasExplicitSecretFlag = Boolean(
      getStringFlag(flags, "funder-secret") || getStringFlag(flags, "funder-secret-file"),
    );
    let funderSecret =
      useTestnetFaucet && network === "testnet" && !hasExplicitSecretFlag
        ? ""
        : readSecretFlagOrFile(flags, "funder-secret", "funder-secret-file", "INFERENX_FUNDER_SECRET", "", io.stderr);

    let funderKeypair: Keypair;
    if (funderSecret) {
      funderKeypair = Keypair.fromSecret(funderSecret);
    } else if (useTestnetFaucet && network === "testnet") {
      funderKeypair = Keypair.random();
      funderSecret = funderKeypair.secret();
      progress(`Funding fresh Testnet account ${funderKeypair.publicKey()} via Testnet Faucet...`);
      await fundViaTestnetFaucet(funderKeypair.publicKey());
    } else {
      throw new Error(
        "Provide --funder-secret S... (or INFERENX_FUNDER_SECRET), or pass --faucet on testnet.",
      );
    }

    const health = (await client.getHealth()) as {
      channelFactoryContract?: string;
      defaultAssetContract?: string;
      gatewayRecipientPublicKey?: string;
    };
    const factoryContractId = chooseFactory(network, health.channelFactoryContract, getStringFlag(flags, "factory"));
    const rawAssetCode = getStringFlag(flags, "asset", network === "mainnet" ? "USDC" : "XLM")!;
    const assetCode =
      rawAssetCode.toUpperCase() === "NATIVE" || rawAssetCode.toUpperCase() === "XLM"
        ? "XLM"
        : rawAssetCode.toUpperCase() === "USDE"
          ? "USDe"
          : rawAssetCode;
    const knownAssets = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
    const matchedAsset = knownAssets.find((a) => a.code.toUpperCase() === assetCode.toUpperCase());
    const assetContractId =
      getStringFlag(flags, "asset-contract") ??
      matchedAsset?.contractId ??
      health.defaultAssetContract ??
      process.env.DEFAULT_ASSET_CONTRACT ??
      "";
    const assetIssuer = matchedAsset?.issuer || undefined;
    const recipientPublicKey =
      getStringFlag(flags, "recipient") ??
      health.gatewayRecipientPublicKey ??
      process.env.GATEWAY_RECIPIENT_PUBLIC_KEY ??
      "";
    const waitLedgers = getCountFlag(flags, "wait-ledgers");

    if (!factoryContractId || !assetContractId || !recipientPublicKey) {
      throw new Error(
        "Gateway /health did not provide factoryContract, defaultAssetContract, or gatewayRecipientPublicKey.",
      );
    }

    const skipRegister = Boolean(flags["no-register"]);
    const sponsored = Boolean(flags.sponsored);
    // The key of a Mainnet account is never written to the session file.
    const channelSession = { gatewayUrl, network, assetCode, ...(network === "testnet" ? { funderSecret } : {}) };
    const opened = await client
      .openChannel({
        factoryContractId,
        assetContractId,
        assetCode,
        assetIssuer,
        funderKeypair,
        recipientPublicKey,
        initialDepositUnits: depositUnits,
        refundWaitingPeriodLedgers: waitLedgers,
        skipRegister,
        sponsored,
        // Save the keys before registering: they are the only way back to the deposit.
        onOpened: (channel) => {
          backupExistingSession(sessionPath, channel.channelId, io.stderr);
          saveSession(
            {
              ...channelSession,
              channelId: channel.channelId,
              commitmentSecret: channel.commitmentKeypair.secret(),
              contractUrl: channel.contractUrl,
              updatedAt: new Date().toISOString(),
            },
            sessionPath,
          );
        },
      })
      .catch((err: unknown) =>
        saveUnregisteredChannel(err, channelSession, sessionPath, io.stderr),
      );

    done(skipRegister ? "Channel opened on-chain (gateway registration skipped)!" : "Channel opened & registered!");
    field("Channel ID:", out.ok(opened.channelId));
    field("Contract:", out.url(opened.contractUrl));
    field("Open Tx:", out.url(opened.explorerUrl));
    if (opened.sponsored) {
      field("Gas Mode:", `Fee-Bumped by Gateway (0 XLM spent by agent; fee=${opened.feeChargedUnits ?? "auto"} stroops)`);
    }
    field("Session:", out.id(sessionPath));
    if (network === "mainnet") {
      io.stdout("The key of your account is not saved. To top up, or to take the deposit back without the gateway, set INFERENX_FUNDER_SECRET again.\n");
    }
    return 0;
  }

  const channelId = getStringFlag(flags, "channel") ?? saved?.channelId ?? "";
  if (!channelId) {
    throw new Error("No active channel. Run `inferenx open` first or pass --channel C...");
  }

  if (command === "register") {
    const commitmentSecret = readSecretFlagOrFile(flags, "commitment-secret", "commitment-secret-file", "INFERENX_COMMITMENT_SECRET", saved?.commitmentSecret ?? "", io.stderr);
    if (!commitmentSecret) throw new Error("Missing commitment secret for this channel.");
    await client.registerChannel({
      channelId,
      commitmentKey: Keypair.fromSecret(commitmentSecret).publicKey(),
      assetCode: getStringFlag(flags, "asset") ?? saved?.assetCode,
    });
    done(`Channel ${channelId} is registered.`);
    return 0;
  }

  if (command === "status") {
    const status = await client.getChannelStatus(channelId);
    io.stdout(paintJson(status, out) + "\n");
    return 0;
  }

  if (command === "export-token") {
    const commitmentSecret = readSecretFlagOrFile(
      flags,
      "commitment-secret",
      "commitment-secret-file",
      "INFERENX_COMMITMENT_SECRET",
      saved?.commitmentSecret ?? "",
      io.stderr,
    );
    if (!channelId || !commitmentSecret) {
      throw new Error("No active channel + commitment secret to export. Run `inferenx open` or pass --channel and --commitment-secret.");
    }
    const token = encodeAgentToken({
      network,
      gatewayUrl,
      channelId,
      assetCode: saved?.assetCode ?? (network === "mainnet" ? "USDC" : "XLM"),
      commitmentSecret,
    });
    io.stdout(token + "\n");
    return 0;
  }

  if (command === "chat") {
    const prompt = positionals.join(" ").trim();
    if (!prompt) {
      throw new Error('Provide a prompt: inferenx chat "Explain Stellar MPP channels"');
    }
    const commitmentSecret = readSecretFlagOrFile(flags, "commitment-secret", "commitment-secret-file", "INFERENX_COMMITMENT_SECRET", saved?.commitmentSecret ?? "", io.stderr);
    if (!commitmentSecret) {
      throw new Error("Missing commitment secret. Run `inferenx open` or pass --commitment-secret.");
    }

    const imageUrl = getStringFlag(flags, "image-url");
    const model =
      getStringFlag(flags, "model") ??
      process.env.DEMO_MODEL ??
      (imageUrl ? DEFAULT_VISION_MODELS : DEFAULT_CHAT_MODELS)[network];
    const maxTokens = getCountFlag(flags, "max-tokens");

    const messages = imageUrl
      ? [
          {
            role: "user" as const,
            content: [
              { type: "text" as const, text: prompt },
              { type: "image_url" as const, image_url: { url: imageUrl } },
            ],
          },
        ]
      : [{ role: "user" as const, content: prompt }];

    const maxCostUnitsPerRequest = unitsOption(flags, "max-cost-units");
    const maxDeltaUnitsPerCheckpoint = unitsOption(flags, "max-delta-units");

    let expectedGatewayPublicKey =
      getStringFlag(flags, "gateway-public-key") ?? process.env.GATEWAY_RECIPIENT_PUBLIC_KEY?.trim() ?? undefined;
    if (!expectedGatewayPublicKey) {
      try {
        const health = (await client.getHealth()) as { gatewayRecipientPublicKey?: string };
        if (typeof health.gatewayRecipientPublicKey === "string") {
          expectedGatewayPublicKey = health.gatewayRecipientPublicKey;
        }
      } catch {
        // Best-effort health lookup; receipt verification will still check embedded key
      }
    }

    // The answer goes to stdout; everything about paying for it goes to stderr. On a terminal,
    // checkpoints that arrive while a word is being written wait until it is complete. Elsewhere,
    // such as in an agent that reads both streams, they wait until the whole answer is out, because
    // nothing keeps two streams in order.
    const onTerminal = isTerminal(process.stdout);
    const showInColor = streamSupportsColor(process.stdout);
    const write = (text: string) => {
      const safe = onTerminal ? sanitizeTerminalText(text) : text;
      // Straight to the stream when piped, so the answer arrives exactly as the model wrote it.
      if (showInColor) io.stdout(out.value(safe));
      else baseIo.stdout(safe);
    };
    let leadingSpace = "";
    const waiting: string[] = [];
    let checkpoints = 0;
    let answerStarted = false;
    let midLine = false;
    const flushCheckpoints = () => {
      if (waiting.length === 0) return;
      if (midLine) io.stderr("\n");
      midLine = false;
      for (const line of waiting.splice(0)) io.stderr(line);
    };
    const printToken = (text: string) => {
      let token = text;
      if (token.length === 0) return;
      if (!answerStarted) {
        // Reasoning models often send blank lines before the answer itself. Skip them, but keep
        // the indentation of the first line that has text.
        leadingSpace += token;
        if (leadingSpace.trim().length === 0) return;
        token = leadingSpace.replace(/^(?:[^\S\n]*\n)+/, "");
        answerStarted = true;
        if (onTerminal) {
          flushCheckpoints();
          io.stderr(`\n${err.responseHdr("--- Model Response ---")}\n`);
        }
      } else if (onTerminal && /^\s/.test(token)) {
        flushCheckpoints();
      }
      write(token);
      midLine = !token.endsWith("\n");
    };

    const result = await client.chatCompletionsStream({
      channelId,
      commitmentKeypair: Keypair.fromSecret(commitmentSecret),
      model,
      messages,
      maxTokens,
      expectedGatewayPublicKey,
      maxCostUnitsPerRequest,
      maxDeltaUnitsPerCheckpoint,
      onToken: printToken,
      onCheckpoint: (cp) => {
        checkpoints += 1;
        waiting.push(
          `${err.magenta("[mpp_checkpoint]")} ${err.label(`about ${cp.tokensEmitted} tokens so far -> signed for at most ${cp.requiredCumulativeUnits} units on this channel`)}\n`,
        );
        if (onTerminal && (!answerStarted || !midLine)) flushCheckpoints();
      },
    });

    io.stdout("\n");
    midLine = false;
    if (!onTerminal) await new Promise((resolve) => setTimeout(resolve, 50));
    else if (answerStarted) io.stderr(`${err.responseHdr("----------------------")}\n`);
    flushCheckpoints();
    if (!answerStarted && !result.costLimit) {
      io.stderr(
        `${err.warn(`[empty answer] ${sanitizeTerminalText(model)} returned no visible text (finish reason: ${result.finishReason}). It may have used all its tokens on reasoning: raise --max-tokens or choose another model.`)}\n`,
      );
    }
    if (result.costLimit) {
      io.stderr(`${err.warn(`[cost limit] ${formatCostLimitNotice(result.costLimit)}`)}\n`);
    }
    if (result.receipt) {
      const { model: used, promptTokens, completionTokens, costUnits } = result.receipt;
      const dec = formatBaseUnitsToDecimal(BigInt(costUnits));
      const verified = `verified=${result.receiptVerified}`;
      io.stderr(
        `${err.magenta("[mpp_receipt]")} ${err.label(`model=${used} tokens=${promptTokens}+${completionTokens}`)} ${err.value(`cost=${dec}${saved?.assetCode ? ` ${assetName(saved.assetCode)}` : ""} (${costUnits} units)`)} ${result.receiptVerified ? err.okBold(verified) : err.err(verified)}\n`,
      );
      if (checkpoints > 0) {
        io.stderr(`${err.label("You pay the cost on the receipt. Checkpoints sign a little ahead of it, for everything on the channel.")}\n`);
      }
    }
    return 0;
  }

  if (command === "image") {
    const prompt = positionals.join(" ").trim();
    if (!prompt) {
      throw new Error('Provide a prompt: inferenx image "Minimalist Stellar constellation logo"');
    }
    const commitmentSecret = readSecretFlagOrFile(
      flags,
      "commitment-secret",
      "commitment-secret-file",
      "INFERENX_COMMITMENT_SECRET",
      saved?.commitmentSecret ?? "",
      io.stderr,
    );
    if (!commitmentSecret) {
      throw new Error("Missing commitment secret. Run `inferenx open` or pass --commitment-secret.");
    }

    const defaultImgModel =
      network === "mainnet" ? "recraft/recraft-v4.1-flash-v2" : "inferenx/pixel-canvas:free";
    const model = getStringFlag(flags, "model") ?? defaultImgModel;
    const n = getCountFlag(flags, "n") ?? 1;
    const aspectRatio = getStringFlag(flags, "aspect-ratio");
    const resolution = getStringFlag(flags, "resolution");
    const outPath = getStringFlag(flags, "out", "inferenx-output.png")!;
    assertNotSymlinkPath(outPath);

    progress(`Generating image with ${model} over MPP channel ${channelId}...`);
    const result = await client.generateImage({
      channelId,
      commitmentKeypair: Keypair.fromSecret(commitmentSecret),
      model,
      prompt,
      n,
      aspectRatio,
      resolution,
      maxCostUnitsPerRequest: unitsOption(flags, "max-cost-units"),
    });

    const first = result.data[0];
    if (first?.b64_json) {
      const buf = Buffer.from(first.b64_json, "base64");
      writeFileSync(outPath, buf);
      done(`Image saved to ${outPath} (${buf.length} bytes)`);
    } else if (first?.url) {
      done(`Image URL: ${first.url}`);
    }
    field("Model:", `${out.value(result.model)} ${out.label(`(${result.provider})`)}`);
    field("Cost:", `${out.value(`${result.usage.cost_units} units`)} ${out.label(`($${result.usage.cost_usd})`)}`);
    if (result.receipt) {
      const verified = `verified=${result.receiptVerified}`;
      field(
        "Receipt:",
        `${out.magenta(result.receipt.requestId)} ${result.receiptVerified ? out.okBold(verified) : out.err(verified)}`,
      );
    }
    return 0;
  }

  if (command === "topup") {
    const amountStr = getStringFlag(flags, "amount") ?? positionals[0];
    if (!amountStr) {
      throw new Error("Provide --amount <decimal>, e.g. inferenx topup --amount 0.5");
    }
    const funderSecret = readSecretFlagOrFile(flags, "funder-secret", "funder-secret-file", "INFERENX_FUNDER_SECRET", saved?.funderSecret ?? "", io.stderr);
    if (!funderSecret) {
      throw new Error("Missing funder secret. Pass --funder-secret S... or set INFERENX_FUNDER_SECRET.");
    }
    const amountUnits = parseDecimalToUnits(amountStr);
    const res = await client.topUpChannel({
      channelId,
      funderKeypair: Keypair.fromSecret(funderSecret),
      amountUnits,
    });
    done(`Top-up confirmed (+${amountUnits} units)`);
    field("Tx:", out.url(res.explorerUrl));
    return 0;
  }

  if (command === "settle") {
    const commitmentSecret = readSecretFlagOrFile(flags, "commitment-secret", "commitment-secret-file", "INFERENX_COMMITMENT_SECRET", saved?.commitmentSecret ?? "", io.stderr);
    const kp = commitmentSecret ? Keypair.fromSecret(commitmentSecret) : undefined;
    const res = (await client.settleChannel(channelId, kp)) as Record<string, unknown>;
    if (res.settled === false) {
      done(String(res.message ?? "Nothing to settle."));
      return 0;
    }
    done("Incremental settle confirmed:");
    field("Tx:", out.url(String(res.explorerUrl ?? res.txHash ?? "ok")));
    return 0;
  }

  if (command === "close") {
    const commitmentSecret = readSecretFlagOrFile(flags, "commitment-secret", "commitment-secret-file", "INFERENX_COMMITMENT_SECRET", saved?.commitmentSecret ?? "", io.stderr);
    const kp = commitmentSecret ? Keypair.fromSecret(commitmentSecret) : undefined;
    const res = (await client.closeChannel(channelId, kp, { maxShortfallUnits: unitsOption(flags, "max-shortfall-units") })) as Record<string, unknown>;
    done(res.alreadyClosed ? `Channel ${channelId} is already closed.` : "Channel closed:");
    // The channel is closed either way, so a failed read only leaves out the amounts.
    const end = await client.getChannelStatus(channelId).catch(() => null);
    if (end?.status === "CLOSED") {
      const paid = BigInt(String(end.withdrawnUnits ?? "0"));
      const deposited = BigInt(String(end.depositedUnits ?? "0"));
      const asset = assetName(end.assetCode ?? saved?.assetCode);
      field("Paid:", `${formatBaseUnitsToDecimal(paid)} ${asset}`);
      if (deposited >= paid) field("Returned:", `${formatBaseUnitsToDecimal(deposited - paid)} ${asset}`);
    }
    if (!res.alreadyClosed) field("Tx:", out.url(String(res.explorerUrl ?? res.txHash ?? "ok")));
    return 0;
  }

  if (command === "dispute") {
    const funderSecret = readSecretFlagOrFile(flags, "funder-secret", "funder-secret-file", "INFERENX_FUNDER_SECRET", saved?.funderSecret ?? "", io.stderr);
    if (!funderSecret) {
      throw new Error("Missing the key of the account that paid the deposit. Set INFERENX_FUNDER_SECRET or pass --funder-secret-file.");
    }
    const funderKeypair = Keypair.fromSecret(funderSecret);

    progress(`Initiating unilateral close_start() on channel ${channelId}...`);
    const startRes = await client.closeStart({ channelId, funderKeypair });
    done("close_start() confirmed!");
    field("Close-Start Tx:", out.url(startRes.explorerUrl));

    if (flags.wait) {
      const pollMs = Number(getStringFlag(flags, "poll-ms", "6000"));
      const maxAttempts = Number(getStringFlag(flags, "max-attempts", "30"));
      progress("Waiting for refund_waiting_period to elapse before calling refund()...");
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        await new Promise((r) => setTimeout(r, pollMs));
        try {
          const refundRes = await client.refundChannel({ channelId, funderKeypair });
          done("refund() confirmed! Remaining deposit reclaimed.");
          field("Refund Tx:", out.url(refundRes.explorerUrl));
          return 0;
        } catch {
          io.stderr(
            `  ${err.warn(`[attempt ${attempt}/${maxAttempts}]`)} ${err.label("waiting for refund_waiting_period...")}\n`,
          );
        }
      }
      throw new Error("Timed out waiting for refund_waiting_period to elapse.");
    }

    io.stdout(`Run ${out.value("`inferenx refund`")} once refund_waiting_period elapses.\n`);
    return 0;
  }

  if (command === "refund") {
    const funderSecret = readSecretFlagOrFile(flags, "funder-secret", "funder-secret-file", "INFERENX_FUNDER_SECRET", saved?.funderSecret ?? "", io.stderr);
    if (!funderSecret) {
      throw new Error("Missing the key of the account that paid the deposit. Set INFERENX_FUNDER_SECRET or pass --funder-secret-file.");
    }
    const funderKeypair = Keypair.fromSecret(funderSecret);
    const refundRes = await client.refundChannel({ channelId, funderKeypair });
    done("refund() confirmed! Remaining deposit reclaimed.");
    field("Refund Tx:", out.url(refundRes.explorerUrl));
    return 0;
  }

  if (command === "proxy") {
    const commitmentSecret = readSecretFlagOrFile(
      flags,
      "commitment-secret",
      "commitment-secret-file",
      "INFERENX_COMMITMENT_SECRET",
      saved?.commitmentSecret ?? "",
      io.stderr,
    );
    if (!commitmentSecret) {
      throw new Error(
        "Missing commitment secret. Run `inferenx open` first, or set INFERENX_COMMITMENT_SECRET / --commitment-secret-file.",
      );
    }

    const host = getStringFlag(flags, "host", "127.0.0.1")!;
    const portRaw = getStringFlag(flags, "port", "4020")!;
    const port = Number(portRaw);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`Invalid --port value: ${portRaw}`);
    }
    const apiKey =
      getStringFlag(flags, "api-key") ?? process.env.INFERENX_PROXY_API_KEY?.trim() ?? undefined;
    const allowRemote = Boolean(flags["allow-remote"]);
    const passthroughMpp = Boolean(flags["passthrough-mpp"]);
    const maxCostUnitsPerRequest = unitsOption(flags, "max-cost-units");
    const maxDeltaUnitsPerCheckpoint = unitsOption(flags, "max-delta-units");

    const corsOrigins = getStringFlag(flags, "cors-origin")
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    let expectedGatewayPublicKey =
      getStringFlag(flags, "gateway-public-key") ?? process.env.GATEWAY_RECIPIENT_PUBLIC_KEY?.trim() ?? undefined;
    if (!expectedGatewayPublicKey) {
      try {
        const health = (await client.getHealth()) as { gatewayRecipientPublicKey?: string };
        if (typeof health.gatewayRecipientPublicKey === "string") {
          expectedGatewayPublicKey = health.gatewayRecipientPublicKey;
        }
      } catch {
        // Ignore if gateway /health is temporarily unreachable
      }
    }

    const running = await startInferenxProxy({
      client,
      gatewayUrl,
      network,
      channelId,
      assetCode: saved?.assetCode ?? (network === "mainnet" ? "USDC" : "XLM"),
      commitmentKeypair: Keypair.fromSecret(commitmentSecret),
      host,
      port,
      allowRemote,
      apiKey,
      corsOrigins,
      expectedGatewayPublicKey,
      passthroughMpp,
      maxCostUnitsPerRequest,
      maxDeltaUnitsPerCheckpoint,
      log: (line) =>
        io.stderr(
          paintLinks(line, err)
            .replace(/^\[inferenx-proxy\]/, (tag) => err.label(tag))
            .replace(/\[(mpp_checkpoint|mpp_receipt)\]/, (tag) => err.magenta(tag))
            .replace(/\[cost limit\]|stream stopped:/, (tag) => err.warn(tag))
            .replace(/verified=false|error:/, (word) => err.err(word))
            .replace("verified=true", (word) => err.okBold(word)),
        ),
    });

    done(`Inferenx local OpenAI-compatible proxy listening on ${running.baseUrl}/v1`);
    field("Gateway:", `${out.url(gatewayUrl)} ${out.label(`(${network})`)}`);
    field("Channel:", out.ok(channelId));
    field("Session:", out.id(sessionPath));
    field("Usage:", out.value(`export OPENAI_BASE_URL=${running.baseUrl}/v1`));
    field("", out.value(`export OPENAI_API_KEY=${apiKey ? "<your-proxy-api-key>" : running.apiKey}`));
    io.stdout(`${out.label("Press Ctrl+C to stop.")}\n`);

    await new Promise<void>((resolve) => {
      const shutdown = () => {
        void running.close().finally(() => resolve());
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    });
    return 0;
  }

  io.stderr(`${err.err(`Unknown command: ${command}`)}\n`);
  printHelp(io);
  return 1;
}
