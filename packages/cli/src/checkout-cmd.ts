import { readFileSync } from "node:fs";
import {
  executeStellarCheckout,
  InferenxClient,
  type CheckoutOptions,
} from "@inferenx/sdk-client";
import {
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  type L1Network,
  type MppCheckpointEvent,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { assertNotAnOption } from "./options.js";
import { colorPerStream, createPalette, isTerminal, sanitizeTerminalText } from "./colors.js";
import {
  defaultSessionPath,
  isSavedChannelOpen,
  loadSession,
  saveSession,
  saveUnregisteredChannel,
} from "./session.js";
import {
  defaultWalletSessionPath,
  fundViaFriendbot,
  loadWalletSession,
  resolveStellarCliIdentitySecret,
} from "./stellar-keys.js";

export interface CheckoutCliIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  fetchImpl?: typeof fetch;
}

export interface ParsedCheckoutArgs {
  url?: string;
  method?: string;
  headers: Record<string, string>;
  body?: string;
  flags: Record<string, string | boolean>;
  positionals: string[];
}

/**
 * Curl-compatible argument parser for `stellar inferenx checkout` / `inferenx checkout`.
 * Supports `-X/--method`, `-H/--header` (repeatable), `-d/--data`, plus long `--key value` flags.
 */
export function parseCheckoutArgv(argv: string[]): ParsedCheckoutArgs {
  const headers: Record<string, string> = {};
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  let method: string | undefined;
  let body: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i]!;
    if (tok === "-X" || tok === "--method") {
      method = argv[++i];
    } else if (tok === "-H" || tok === "--header") {
      const raw = argv[++i] ?? "";
      const sep = raw.indexOf(":");
      if (sep !== -1) {
        headers[raw.slice(0, sep).trim()] = raw.slice(sep + 1).trim();
      }
    } else if (tok === "-d" || tok === "--data") {
      body = argv[++i];
    } else if (tok === "-h" || tok === "--help") {
      flags.help = true;
    } else if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      assertNotAnOption(tok);
      positionals.push(tok);
    }
  }

  return {
    url: positionals[0],
    method,
    headers,
    body,
    flags,
    positionals,
  };
}

function getStr(flags: Record<string, string | boolean>, key: string, fallback?: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : fallback;
}

export function printCheckoutHelp(io: CheckoutCliIo): void {
  const c = createPalette();
  io.stdout(
    [
      c.banner("stellar inferenx checkout — Universal Stellar CLI Plugin for x402 & MPP Endpoints"),
      "",
      c.step("Usage:"),
      "  stellar inferenx checkout <url> [options]",
      "  inferenx checkout <url> [options]",
      "",
      c.step("Supported Payment Rails:"),
      `  ${c.ok("•")} ${c.value("MPP Channels")}  ${c.label('(WWW-Authenticate: Payment intent="channel", Mode A SSE streaming)')}`,
      `  ${c.ok("•")} ${c.value("MPP Charge")}    ${c.label('(WWW-Authenticate: Payment intent="charge", one-shot SEP-41 transfer)')}`,
      `  ${c.ok("•")} ${c.value("x402 v2 & v1")}  ${c.label("(PAYMENT-REQUIRED / PAYMENT-SIGNATURE & X-PAYMENT Stellar exact)")}`,
      "",
      c.step("Options:"),
      "  -X, --method <VERB>          HTTP method (default: GET, or POST when -d is set)",
      '  -H, --header "Key: Val"      Custom HTTP header (repeatable)',
      "  -d, --data '<payload>'       Request body (JSON or raw text)",
      "  --source <stellar-identity>  Sign using a local `stellar keys` identity (e.g. inferenx-agent)",
      "  --asset <CODE>               Settlement asset (default: USDC on mainnet, XLM on testnet)",
      "  --wallet <C...>              Pay from a policy-enforced AgentWallet smart account",
      "  --use-wallet                 Use saved AgentWallet from ~/.inferenx/wallet.json",
      "  --agent-secret-file <path>   Agent signing key file for --wallet",
      "  --max-amount <decimal>       Hard safety cap per checkout (default: 1.0)",
      "  --deposit <decimal>          Initial deposit if opening a new MPP channel (default: 0.05 USDC mainnet / 1.0 XLM testnet)",
      "  --sponsored                  Force Gateway Fee-Bump sponsorship (auto-enabled on Mainnet for 0-XLM USDC agents)",
      "  --no-sponsored / --self-gas  Disable automatic Mainnet fee-bump sponsorship and pay XLM gas directly",
      "  --auto-close                 Cooperatively close MPP channel immediately after checkout",
      "  --dry-run                    Inspect the 402 x402/MPP challenge without paying (JSON)",
      "  --raw                        Print raw response body only to stdout (for scripting/piping)",
      "  --faucet                     Auto-fund a fresh Testnet account via Friendbot",
      "  --allow-asset <C...>         Allow additional SEP-41 asset contract(s) (comma-separated)",
      "  --allow-factory <C...>       Allow additional MPP channel factory contract(s) (comma-separated)",
      "  --network <testnet|mainnet>  Target Stellar network (defaults to testnet; pass --network mainnet for Mainnet spend)",
      "  --session <path>             Persist/reuse open MPP channel (default: ~/.inferenx/session.json)",
      "",
      c.step("Plugin subcommands:"),
      "  stellar inferenx wallet ...  Manage policy-enforced AgentWallet smart accounts",
      "  stellar inferenx agent  ...  Run the autonomous tool-using Inferenx agent",
      "",
      c.step("Examples:"),
      "  stellar inferenx checkout https://api.inferenx.incepture.dev/v1/chat/completions \\",
      '    -X POST -d \'{"model":"openai/gpt-4o-mini","stream":true,"messages":[{"role":"user","content":"Hi"}]}\' \\',
      "    --source inferenx-agent --auto-close",
      "  stellar inferenx checkout https://merchant.example/x402/resource --wallet C... --max-amount 0.10",
      "",
    ].join("\n"),
  );
}

export async function runCheckoutCommand(
  argv: string[],
  baseIo: CheckoutCliIo = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  },
): Promise<number> {
  const io = colorPerStream(baseIo);
  const parsed = parseCheckoutArgv(argv);
  if (parsed.flags.help || !parsed.url) {
    printCheckoutHelp(io);
    return parsed.flags.help ? 0 : 1;
  }

  const c = createPalette();
  const rawMode = Boolean(parsed.flags.raw);
  const dryRun = Boolean(parsed.flags["dry-run"]);
  // Raw output is passed on unchanged, unless a terminal would act on control codes in it.
  const writeRaw = (text: string) =>
    baseIo.stdout(isTerminal(process.stdout) ? sanitizeTerminalText(text) : text);

  const sessionPath = getStr(parsed.flags, "session") ?? defaultSessionPath();
  const savedSession = loadSession(sessionPath);
  const walletSessionPath = getStr(parsed.flags, "wallet-session") ?? defaultWalletSessionPath();
  const savedWallet = loadWalletSession(walletSessionPath);

  const explicitNetwork = getStr(parsed.flags, "network");
  const network: L1Network | undefined =
    explicitNetwork === "mainnet"
      ? "mainnet"
      : explicitNetwork === "testnet"
        ? "testnet"
        : undefined;

  // Resolve wallet contract (only if --wallet passed, or --use-wallet flag)
  const walletContractId =
    getStr(parsed.flags, "wallet") ??
    (parsed.flags["use-wallet"] ? savedWallet?.walletContractId : undefined);

  // Resolve funder / gas-submitter keypair (CRIT-3: NEVER auto-load ownerSecret from wallet.json)
  let funderKeypair: Keypair | undefined;
  const sourceIdentity = getStr(parsed.flags, "source");
  const submitterFile = getStr(parsed.flags, "submitter-secret-file");
  const funderFile = getStr(parsed.flags, "funder-secret-file");
  const funderDirect = getStr(parsed.flags, "funder-secret");
  if (sourceIdentity) {
    funderKeypair = resolveStellarCliIdentitySecret(sourceIdentity);
  } else if (submitterFile) {
    funderKeypair = Keypair.fromSecret(readFileSync(submitterFile, "utf8").trim());
  } else if (funderFile) {
    funderKeypair = Keypair.fromSecret(readFileSync(funderFile, "utf8").trim());
  } else if (funderDirect) {
    io.stderr(
      `${c.warn("[security warning]")} ${c.label("Prefer --source or --funder-secret-file over --funder-secret.")}\n`,
    );
    funderKeypair = Keypair.fromSecret(funderDirect);
  } else if (parsed.flags.faucet && (network ?? "testnet") === "testnet") {
    funderKeypair = Keypair.random();
    if (!rawMode && !dryRun) {
      io.stderr(
        `${c.label("Funding fresh Testnet account")} ${c.id(funderKeypair.publicKey())} ${c.label("via Friendbot...")}\n`,
      );
    }
    await fundViaFriendbot(funderKeypair.publicKey());
  } else if (process.env.INFERENX_SUBMITTER_SECRET && walletContractId) {
    funderKeypair = Keypair.fromSecret(process.env.INFERENX_SUBMITTER_SECRET);
  } else if (savedSession?.funderSecret && savedSession.network === (network ?? "testnet")) {
    funderKeypair = Keypair.fromSecret(savedSession.funderSecret);
  } else if (process.env.INFERENX_FUNDER_SECRET) {
    funderKeypair = Keypair.fromSecret(process.env.INFERENX_FUNDER_SECRET);
  }

  // Resolve agent keypair when paying from a Smart Account
  let agentKeypair: Keypair | undefined;
  const agentFile = getStr(parsed.flags, "agent-secret-file");
  const agentDirect = getStr(parsed.flags, "agent-secret");
  if (agentFile) {
    agentKeypair = Keypair.fromSecret(readFileSync(agentFile, "utf8").trim());
  } else if (agentDirect) {
    io.stderr(
      `${c.warn("[security warning]")} ${c.label("Prefer --agent-secret-file or INFERENX_AGENT_SECRET over --agent-secret.")}\n`,
    );
    agentKeypair = Keypair.fromSecret(agentDirect);
  } else if (walletContractId && savedWallet?.agentSecret) {
    agentKeypair = Keypair.fromSecret(savedWallet.agentSecret);
  } else if (process.env.INFERENX_AGENT_SECRET) {
    agentKeypair = Keypair.fromSecret(process.env.INFERENX_AGENT_SECRET);
  }

  // Reuse existing session channel if origin matches and --new-channel was not set
  const targetOrigin = new URL(parsed.url).origin;
  const canReuseChannel =
    !parsed.flags["new-channel"] &&
    !walletContractId &&
    savedSession &&
    savedSession.gatewayUrl.replace(/\/+$/, "") === targetOrigin &&
    savedSession.channelId &&
    savedSession.commitmentSecret &&
    !getStr(parsed.flags, "channel") &&
    (await isSavedChannelOpen(
      new InferenxClient({ gatewayUrl: targetOrigin, network: savedSession.network }),
      savedSession,
      targetOrigin,
    ));

  const channelId = getStr(parsed.flags, "channel") ?? (canReuseChannel ? savedSession!.channelId : undefined);
  const commitmentSecret =
    getStr(parsed.flags, "commitment-secret") ??
    (canReuseChannel ? savedSession!.commitmentSecret : undefined);

  const maxAmountUnits = parseDecimalToUnits(getStr(parsed.flags, "max-amount", "1.0")!);
  const channelDepositUnits = getStr(parsed.flags, "deposit")
    ? parseDecimalToUnits(getStr(parsed.flags, "deposit")!)
    : undefined;
  const assetCodeFlag = getStr(parsed.flags, "asset");
  const noSponsored = Boolean(parsed.flags["no-sponsored"] || parsed.flags["self-gas"]);
  const allowedAssets = getStr(parsed.flags, "allow-asset")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedFactories = getStr(parsed.flags, "allow-factory")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const bufferedCheckpoints: MppCheckpointEvent[] = [];
  let streamedAnyToken = false;
  let responseHeaderPrinted = false;
  let stepCounter = 0;

  if (!rawMode && !dryRun) {
    const netLabel = (network ?? (parsed.url.includes("testnet") ? "testnet" : "mainnet")).toUpperCase();
    io.stderr(`\n${c.banner(`=== Stellar Checkout (${netLabel}) ===`)}\n`);
    io.stderr(`${c.label("Endpoint: ")} ${c.url(parsed.url)}\n`);
    if (walletContractId) {
      io.stderr(`${c.label("Wallet:   ")} ${c.ok(walletContractId)} ${c.label("(AgentWallet Smart Account)")}\n`);
    } else if (funderKeypair) {
      io.stderr(`${c.label("Payer:    ")} ${c.id(funderKeypair.publicKey())}\n`);
    }
    if (assetCodeFlag) {
      io.stderr(`${c.label("Asset:    ")} ${c.value(assetCodeFlag.toUpperCase())}\n`);
    }
  }

  const checkoutOpts: CheckoutOptions = {
    url: parsed.url,
    method: parsed.method,
    headers: parsed.headers,
    body: parsed.body,
    funderKeypair,
    walletContractId,
    agentKeypair,
    channelId,
    commitmentKeypair: commitmentSecret ? Keypair.fromSecret(commitmentSecret) : undefined,
    channelDepositUnits,
    assetCode: assetCodeFlag,
    sponsored: Boolean(parsed.flags.sponsored),
    noSponsored,
    autoClose: Boolean(parsed.flags["auto-close"]),
    maxAmountUnits,
    dryRun,
    allowedAssets,
    allowedFactories,
    expectedGatewayPublicKey: canReuseChannel ? savedSession?.gatewayRecipientPublicKey : undefined,
    network,
    rpcUrl: getStr(parsed.flags, "rpc-url"),
    fetchImpl: io.fetchImpl,
    onStatus: (msg) => {
      if (rawMode || dryRun) return;
      // Close model response block before post-stream status (e.g. cooperative close)
      if (responseHeaderPrinted) {
        io.stdout(`\n${c.responseHdr("----------------------")}\n`);
        responseHeaderPrinted = false;
      }
      stepCounter += 1;
      io.stderr(`\n${c.step(`${stepCounter}. ${msg}`)}\n`);
    },
    onToken: (tok) => {
      streamedAnyToken = true;
      if (rawMode) {
        writeRaw(tok);
        return;
      }
      if (!responseHeaderPrinted) {
        io.stdout(`\n${c.responseHdr("--- Model Response ---")}\n`);
        responseHeaderPrinted = true;
      }
      io.stdout(c.responseBody(sanitizeTerminalText(tok)));
    },
    onCheckpoint: (cp) => {
      // Buffer mid-stream checkpoints so model prose streams cleanly uninterrupted
      bufferedCheckpoints.push(cp);
    },
  };

  const guessedNetwork = parsed.url.includes("testnet") ? "testnet" : "mainnet";
  const result = await executeStellarCheckout(checkoutOpts).catch((err: unknown) => {
    const net = network ?? guessedNetwork;
    return saveUnregisteredChannel(
      err,
      {
        gatewayUrl: targetOrigin,
        network: net,
        assetCode: assetCodeFlag?.toUpperCase() ?? (net === "mainnet" ? "USDC" : "XLM"),
        ...(net === "testnet" && !sourceIdentity && !walletContractId && funderKeypair
          ? { funderSecret: funderKeypair.secret() }
          : {}),
      },
      sessionPath,
      io.stderr,
    );
  });

  if (result.dryRun && result.challenge) {
    io.stdout(
      JSON.stringify(
        {
          dryRun: true,
          protocol: result.protocol,
          network: result.challenge.network,
          recipient: result.challenge.recipient,
          asset: result.challenge.asset,
          amountUnits: result.challenge.amountUnits.toString(),
          amountDecimal: formatBaseUnitsToDecimal(result.challenge.amountUnits),
          ...("factory" in result.challenge ? { factory: result.challenge.factory } : {}),
          ...("feePayer" in result.challenge && result.challenge.feePayer
            ? { feePayer: result.challenge.feePayer }
            : {}),
        },
        null,
        2,
      ) + "\n",
    );
    return 0;
  }

  if (responseHeaderPrinted) {
    io.stdout(`\n${c.responseHdr("----------------------")}\n`);
    responseHeaderPrinted = false;
  } else if (streamedAnyToken) {
    io.stdout("\n");
  } else if (result.body) {
    if (rawMode) {
      writeRaw(result.body.endsWith("\n") ? result.body : `${result.body}\n`);
    } else {
      io.stdout(`\n${c.responseHdr("--- Response ---")}\n`);
      io.stdout(`${c.responseBody(sanitizeTerminalText(result.body.trim()))}\n`);
      io.stdout(`${c.responseHdr("----------------")}\n`);
    }
  }

  if (!result.paid && walletContractId && result.body?.includes("event_not_transfer")) {
    io.stderr(
      `${c.warn("This x402 facilitator does not accept smart accounts: the AgentWallet records each spend with an event, and the facilitator allows none. Nothing was paid. Pay from a normal account instead (--source or --funder-secret-file).")}\n`,
    );
  }

  // Persist opened MPP channel for reuse when --auto-close is not set
  // HIGH-5: NEVER persist funderSecret on Mainnet or when resolved from a Stellar CLI --source identity.
  if (
    result.protocol === "mpp-channel" &&
    result.openedNewChannel &&
    !parsed.flags["auto-close"] &&
    result.channelId &&
    result.commitmentSecret &&
    !walletContractId
  ) {
    const resolvedNet = result.network ?? result.challenge?.network ?? network ?? "testnet";
    const mayPersistFunderSecret = resolvedNet === "testnet" && !sourceIdentity;
    saveSession(
      {
        gatewayUrl: targetOrigin,
        network: resolvedNet,
        channelId: result.channelId,
        assetCode:
          result.assetCode ??
          (result.challenge && "currency" in result.challenge ? result.challenge.currency : "USDC"),
        ...(mayPersistFunderSecret && funderKeypair ? { funderSecret: funderKeypair.secret() } : {}),
        commitmentSecret: result.commitmentSecret,
        ...(result.challenge?.recipient ? { gatewayRecipientPublicKey: result.challenge.recipient } : {}),
        updatedAt: new Date().toISOString(),
      },
      sessionPath,
    );
  }

  if (!rawMode && result.paid) {
    const assetLabel =
      result.assetCode ??
      (result.challenge && "currency" in result.challenge
        ? result.challenge.currency
        : result.network === "mainnet"
          ? "USDC"
          : "XLM");

    io.stderr(`   ${c.label("Protocol:   ")} ${c.magenta(result.protocol ?? "mpp")} ${c.label(`(HTTP ${result.status})`)}\n`);
    if (result.channelId) {
      io.stderr(`   ${c.label("Channel ID: ")} ${c.ok(result.channelId)}\n`);
    }
    if (result.contractUrl) {
      io.stderr(`   ${c.label("Contract:   ")} ${c.url(result.contractUrl)}\n`);
    }
    if (result.explorerUrl) {
      io.stderr(`   ${c.label("Open Tx:    ")} ${c.url(result.explorerUrl)}\n`);
    } else if (result.txHash) {
      io.stderr(`   ${c.label("Payment Tx: ")} ${c.id(result.txHash)}\n`);
    }
    if (result.sponsored) {
      io.stderr(
        `   ${c.label("Fee-Bump:   ")} ${c.ok(`Gateway paid ${result.feeChargedUnits ?? "auto"} stroops (0 XLM spent by agent)`)}\n`,
      );
    }
    if (result.protocol === "mpp-channel") {
      const cpText =
        bufferedCheckpoints.length === 0
          ? "0 (covered by initial commitment)"
          : bufferedCheckpoints
              .map((cp) => `emitted=${cp.tokensEmitted} -> cumulative=${cp.requiredCumulativeUnits} units`)
              .join(" | ");
      io.stderr(`   ${c.label("Checkpoints:")} ${c.magenta(cpText)}\n`);
    }
    if (result.receipt) {
      const costStr = `cost=${result.receipt.costUnits} units (${formatBaseUnitsToDecimal(BigInt(result.receipt.costUnits))} ${assetLabel}), tokens=${result.receipt.promptTokens}+${result.receipt.completionTokens}, verified=${result.receiptVerified}`;
      io.stderr(
        `   ${c.label("Receipt:    ")} ${result.receiptVerified ? c.ok(costStr) : c.warn(costStr)}\n`,
      );
    }
    if (result.closeExplorerUrl || result.closedChannelTxHash) {
      io.stderr(
        `   ${c.label("Close Tx:   ")} ${c.url(result.closeExplorerUrl ?? result.closedChannelTxHash!)}\n`,
      );
    }
    const netTag = (result.network ?? result.challenge?.network ?? network ?? "mainnet").toUpperCase();
    io.stderr(`\n${c.okBold(`=== Stellar Checkout (${netTag}) Complete ===`)}\n`);
  }

  return result.status >= 200 && result.status < 300 ? 0 : 1;
}
