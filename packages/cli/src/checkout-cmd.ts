import { readFileSync } from "node:fs";
import {
  executeStellarCheckout,
  type CheckoutOptions,
} from "@inferenx/sdk-client";
import {
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  type L1Network,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { defaultSessionPath, loadSession, saveSession } from "./session.js";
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
 * Curl-compatible argument parser for `stellar checkout` / `inferenx checkout`.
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
  io.stdout(
    [
      "stellar checkout — Universal Stellar CLI Plugin for x402 & MPP Endpoints",
      "",
      "Usage:",
      "  stellar checkout <url> [options]",
      "  inferenx checkout <url> [options]",
      "",
      "Pays HTTP 402 endpoints automatically over:",
      "  • MPP Channels  (WWW-Authenticate: Payment intent=\"channel\", including Mode A SSE streaming)",
      "  • MPP Charge    (WWW-Authenticate: Payment intent=\"charge\", one-shot SEP-41 transfer)",
      "  • x402 v2 & v1  (PAYMENT-REQUIRED / PAYMENT-SIGNATURE & X-PAYMENT Stellar exact scheme)",
      "",
      "Options:",
      "  -X, --method <VERB>          HTTP method (default: GET, or POST when -d is set)",
      "  -H, --header \"Key: Val\"      Custom HTTP header (repeatable)",
      "  -d, --data '<payload>'       Request body (JSON or raw text)",
      "  --source <stellar-identity>  Sign using a local `stellar keys` identity (e.g. inferenx-agent)",
      "  --wallet <C...>              Pay from a policy-enforced AgentWallet smart account",
      "  --agent-secret-file <path>   Agent signing key file for --wallet (or saved ~/.inferenx/wallet.json)",
      "  --max-amount <decimal>       Hard safety cap per checkout (default: 1.0)",
      "  --deposit <decimal>          Initial deposit if opening a new MPP channel",
      "  --sponsored                  Zero-XLM fee-bumped MPP channel open (gateway pays XLM gas)",
      "  --auto-close                 Cooperatively close MPP channel immediately after checkout",
      "  --dry-run                    Inspect the 402 x402/MPP challenge without paying",
      "  --faucet                     Auto-fund a fresh Testnet account via Friendbot",
      "  --network <testnet|mainnet>  Target Stellar network (auto-detected from 402 challenge if omitted)",
      "  --session <path>             Persist/reuse open MPP channel (default: ~/.inferenx/session.json)",
      "",
      "Plugin subcommands:",
      "  stellar checkout wallet ...  Manage policy-enforced AgentWallet smart accounts",
      "  stellar checkout agent  ...  Run the autonomous tool-using Inferenx agent",
      "",
      "Examples:",
      "  stellar checkout https://api.inferenx.incepture.dev/v1/chat/completions \\",
      "    -X POST -d '{\"model\":\"openai/gpt-4o-mini\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"Hi\"}]}' \\",
      "    --source inferenx-agent --sponsored --auto-close",
      "  stellar checkout https://merchant.example/x402/resource --wallet C... --max-amount 0.10",
      "",
    ].join("\n"),
  );
}

export async function runCheckoutCommand(
  argv: string[],
  io: CheckoutCliIo = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
  },
): Promise<number> {
  const parsed = parseCheckoutArgv(argv);
  if (parsed.flags.help || !parsed.url) {
    printCheckoutHelp(io);
    return parsed.flags.help ? 0 : 1;
  }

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

  // Resolve funder / submitter keypair
  let funderKeypair: Keypair | undefined;
  const sourceIdentity = getStr(parsed.flags, "source");
  const funderFile = getStr(parsed.flags, "funder-secret-file");
  const funderDirect = getStr(parsed.flags, "funder-secret");
  if (sourceIdentity) {
    funderKeypair = resolveStellarCliIdentitySecret(sourceIdentity);
  } else if (funderFile) {
    funderKeypair = Keypair.fromSecret(readFileSync(funderFile, "utf8").trim());
  } else if (funderDirect) {
    io.stderr("[security warning] Prefer --source or --funder-secret-file over --funder-secret.\n");
    funderKeypair = Keypair.fromSecret(funderDirect);
  } else if (parsed.flags.faucet && (network ?? "testnet") === "testnet") {
    funderKeypair = Keypair.random();
    io.stderr(`[checkout] Funding fresh Testnet account ${funderKeypair.publicKey()} via Friendbot...\n`);
    await fundViaFriendbot(funderKeypair.publicKey());
  } else if (savedWallet?.ownerSecret && walletContractId) {
    funderKeypair = Keypair.fromSecret(savedWallet.ownerSecret);
  } else if (savedSession?.funderSecret) {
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
    savedSession.commitmentSecret;

  const channelId = getStr(parsed.flags, "channel") ?? (canReuseChannel ? savedSession!.channelId : undefined);
  const commitmentSecret =
    getStr(parsed.flags, "commitment-secret") ??
    (canReuseChannel ? savedSession!.commitmentSecret : undefined);

  const maxAmountUnits = parseDecimalToUnits(getStr(parsed.flags, "max-amount", "1.0")!);
  const channelDepositUnits = getStr(parsed.flags, "deposit")
    ? parseDecimalToUnits(getStr(parsed.flags, "deposit")!)
    : undefined;

  let streamedAnyToken = false;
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
    sponsored: Boolean(parsed.flags.sponsored),
    autoClose: Boolean(parsed.flags["auto-close"]),
    maxAmountUnits,
    dryRun: Boolean(parsed.flags["dry-run"]),
    network,
    rpcUrl: getStr(parsed.flags, "rpc-url"),
    fetchImpl: io.fetchImpl,
    onStatus: (msg) => io.stderr(`${msg}\n`),
    onToken: (tok) => {
      streamedAnyToken = true;
      io.stdout(tok);
    },
    onCheckpoint: (cp) => {
      io.stderr(
        `\n[checkout:mpp_checkpoint] tokens=${cp.tokensEmitted} -> cumulative=${cp.requiredCumulativeUnits} units\n`,
      );
    },
  };

  const result = await executeStellarCheckout(checkoutOpts);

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

  if (streamedAnyToken) {
    io.stdout("\n");
  } else if (result.body) {
    io.stdout(result.body.endsWith("\n") ? result.body : `${result.body}\n`);
  }

  // Persist opened MPP channel for reuse when --auto-close is not set
  if (
    result.protocol === "mpp-channel" &&
    result.openedNewChannel &&
    !parsed.flags["auto-close"] &&
    result.channelId &&
    result.commitmentSecret &&
    !walletContractId
  ) {
    saveSession(
      {
        gatewayUrl: targetOrigin,
        network: result.challenge?.network ?? network ?? "testnet",
        channelId: result.channelId,
        assetCode:
          result.challenge && "currency" in result.challenge ? result.challenge.currency : "USDC",
        funderSecret: funderKeypair?.secret(),
        commitmentSecret: result.commitmentSecret,
        updatedAt: new Date().toISOString(),
      },
      sessionPath,
    );
  }

  if (result.paid) {
    const parts: string[] = [`protocol=${result.protocol}`, `status=${result.status}`];
    if (result.channelId) parts.push(`channel=${result.channelId}`);
    if (result.txHash) parts.push(`tx=${result.txHash}`);
    if (result.closedChannelTxHash) parts.push(`closeTx=${result.closedChannelTxHash}`);
    if (result.receipt) {
      parts.push(
        `tokens=${result.receipt.promptTokens}+${result.receipt.completionTokens}`,
        `cost=${result.receipt.costUnits} units (${formatBaseUnitsToDecimal(BigInt(result.receipt.costUnits))})`,
        `receiptVerified=${result.receiptVerified}`,
      );
    }
    io.stderr(`[stellar-checkout] ${parts.join(" · ")}\n`);
  }

  return result.status >= 200 && result.status < 300 ? 0 : 1;
}
