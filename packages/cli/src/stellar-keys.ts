import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { L1Network } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { backupPathOf } from "./session.js";

export interface WalletSessionState {
  walletContractId: string;
  network: L1Network;
  gatewayUrl: string;
  ownerPublicKey: string;
  agentPublicKey: string;
  agentSecret: string;
  dailyBudgetUnits: string;
  maxTxAmountUnits: string;
  windowLedgers: number;
  approvedMerchants: string[];
  approvedFactories: string[];
  approvedTokens: string[];
  contractUrl?: string;
  updatedAt: string;
}

/** `INFERENX_CONFIG_DIR` moves this file together with the channel's session. */
export function defaultWalletSessionPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.INFERENX_CONFIG_DIR?.trim() || join(homedir(), ".inferenx"), "wallet.json");
}

export function loadWalletSession(
  walletPath: string = defaultWalletSessionPath(),
): WalletSessionState | null {
  if (!existsSync(walletPath)) return null;
  return JSON.parse(readFileSync(walletPath, "utf8")) as WalletSessionState;
}

/**
 * Saves a wallet with its agent key. The key of another wallet in the same file is moved to a backup
 * first, because there is no other copy of it. Returns where that backup is.
 */
export function saveWalletSession(
  state: WalletSessionState,
  walletPath: string = defaultWalletSessionPath(),
): string | undefined {
  const previous = loadWalletSession(walletPath);
  const backup =
    previous?.walletContractId && previous.walletContractId !== state.walletContractId
      ? backupPathOf(walletPath, previous.walletContractId)
      : undefined;
  if (previous && backup) writeWallet(previous, backup);
  writeWallet(state, walletPath);
  return backup;
}

function writeWallet(state: WalletSessionState, walletPath: string): void {
  // Never persist unrestricted ownerSecret alongside hot agentSecret on disk.
  const sanitized = { ...state } as WalletSessionState & { ownerSecret?: unknown };
  delete sanitized.ownerSecret;
  mkdirSync(dirname(walletPath), { recursive: true, mode: 0o700 });
  writeFileSync(walletPath, JSON.stringify(sanitized, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  chmodSync(walletPath, 0o600);
}

const STELLAR_IDENTITY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ALLOWED_CHAIN_CLI_BASENAMES = new Set(["stellar", "soroban"]);

/**
 * Validates `CHAIN_CLI` against trusted binary basenames (`stellar` / `soroban`)
 * and rejects path traversal (`..`) so a poisoned environment variable cannot execute arbitrary binaries
 * with `STELLAR_ACCOUNT` credentials.
 */
export function resolveTrustedChainCli(rawEnv: string | undefined = process.env.CHAIN_CLI): string {
  const cli = (rawEnv ?? "").trim() || "stellar";
  if (cli.includes("\0") || cli.split(/[\\/]+/).includes("..")) {
    throw new Error(`Security block: invalid CHAIN_CLI path "${cli}".`);
  }
  const base = basename(cli);
  if (!ALLOWED_CHAIN_CLI_BASENAMES.has(base)) {
    throw new Error(
      `Security block: CHAIN_CLI must refer to a "stellar" or "soroban" binary (got "${cli}").`,
    );
  }
  return cli;
}

export function validateStellarIdentityName(identityName: string): string {
  const trimmed = identityName.trim();
  if (!trimmed) {
    throw new Error("Empty Stellar identity name passed to --source.");
  }
  if (!STELLAR_IDENTITY_RE.test(trimmed)) {
    throw new Error(
      `Invalid Stellar CLI identity name "${trimmed}": must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/ (cannot start with '-').`,
    );
  }
  return trimmed;
}

/**
 * Resolves a Stellar secret key (`S...`) from a Stellar CLI identity name via `stellar keys show -- <name>`.
 * Enables native `--source <identity>` ergonomics inside `stellar inferenx checkout` and `inferenx`.
 */
export function resolveStellarCliIdentitySecret(identityName: string): Keypair {
  const trimmed = identityName.trim();
  if (!trimmed) {
    throw new Error("Empty Stellar identity name passed to --source.");
  }
  if (/^S[A-Z2-7]{55}$/.test(trimmed)) {
    return Keypair.fromSecret(trimmed);
  }
  const safeName = validateStellarIdentityName(trimmed);
  const cli = resolveTrustedChainCli();
  try {
    const secret = execFileSync(cli, ["keys", "show", "--", safeName], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (!/^S[A-Z2-7]{55}$/.test(secret)) {
      throw new Error(`stellar keys show ${safeName} did not return a valid S... secret key.`);
    }
    return Keypair.fromSecret(secret);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to resolve Stellar CLI identity "${safeName}" via \`${cli} keys show\`: ${msg}`,
    );
  }
}

export async function fundViaFriendbot(publicKey: string): Promise<void> {
  const faucetUrl = process.env.FAUCET_URL?.trim() || "https://friendbot.stellar.org";
  const res = await fetch(`${faucetUrl.replace(/\/+$/, "")}/?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Testnet Friendbot funding failed (${res.status}): ${await res.text()}`);
  }
}
