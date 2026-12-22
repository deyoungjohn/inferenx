import {
  type ISupportedWallet,
  Networks,
  StellarWalletsKit as WalletKit,
  SwkAppDarkTheme,
} from "@creit.tech/stellar-wallets-kit";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";

export interface WalletOption {
  id: string;
  name: string;
  isAvailable: boolean;
  icon?: string;
  url?: string;
}

export interface WalletConnectResult {
  address: string;
  walletId: string;
  walletName: string;
}

let kitInitialized = false;
let currentKitNetwork: "testnet" | "mainnet" = "testnet";

function toKitNetwork(network: "testnet" | "mainnet"): Networks {
  return network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
}

/**
 * Initialize Web3 Wallet Kit once with dark Expo/Inter theme and all default L1 wallet modules
 * (browser extensions, web wallets, and hardware signers).
 */
export function ensureWalletKit(network: "testnet" | "mainnet" = "testnet"): void {
  const target = toKitNetwork(network);
  if (!kitInitialized) {
    WalletKit.init({
      network: target,
      modules: defaultModules(),
      theme: {
        ...SwkAppDarkTheme,
        background: "#16171a",
        "background-secondary": "#1c1d21",
        "foreground-strong": "#f3f4f6",
        foreground: "#e5e7eb",
        "foreground-secondary": "#9ca3af",
        border: "#2a2c32",
        primary: "#ffffff",
        "primary-foreground": "#111113",
        "border-radius": "16px",
        "font-family": '"Inter Variable", Inter, -apple-system, BlinkMacSystemFont, sans-serif',
      },
    });
    kitInitialized = true;
    currentKitNetwork = network;
    return;
  }

  if (currentKitNetwork !== network) {
    WalletKit.setNetwork(target);
    currentKitNetwork = network;
  }
}

/**
 * Normalize any error thrown by Web3 Wallet Kit or browser wallet extensions
 * (which often reject with plain objects like `{ code: -1, message: "User declined access" }`).
 */
export function extractWalletErrorMessage(err: unknown): string {
  if (!err) return "Wallet connection failed.";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || "Wallet connection failed.";
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message.trim()) {
      return obj.message.trim();
    }
    if (obj.error && typeof obj.error === "object") {
      const nested = obj.error as Record<string, unknown>;
      if (typeof nested.message === "string" && nested.message.trim()) {
        return nested.message.trim();
      }
    }
    if (typeof obj.error === "string" && obj.error.trim()) {
      return obj.error.trim();
    }
    if (typeof obj.ext === "string" && obj.ext.trim()) {
      return obj.ext.trim();
    }
  }
  return "Wallet connection failed.";
}

/**
 * Returns true when the user simply closed or declined a wallet popup —
 * these should reset cleanly without showing a red error banner.
 */
export function isWalletUserCancellation(err: unknown): boolean {
  if (err && typeof err === "object") {
    const code = (err as { code?: unknown }).code;
    // Standard Web3 Wallet Kit / Extension Wallet / Web Wallet cancel & decline codes
    if (code === -1 || code === -4 || code === 4001) {
      const msg = extractWalletErrorMessage(err).toLowerCase();
      if (
        !msg ||
        msg.includes("cancel") ||
        msg.includes("declin") ||
        msg.includes("reject") ||
        msg.includes("closed") ||
        msg.includes("denied") ||
        msg.includes("user")
      ) {
        return true;
      }
    }
  }
  const msg = extractWalletErrorMessage(err).toLowerCase();
  return (
    msg.includes("user declined") ||
    msg.includes("user rejected") ||
    msg.includes("user canceled") ||
    msg.includes("user cancelled") ||
    msg.includes("modal closed") ||
    msg.includes("closed by user") ||
    msg.includes("request cancelled") ||
    msg.includes("request canceled") ||
    msg.includes("access denied")
  );
}

/**
 * Return supported wallets from Web3 Wallet Kit (with Extension Wallet normalized if any legacy label appears).
 */
export async function getSupportedChainWallets(
  network: "testnet" | "mainnet" = "testnet",
): Promise<WalletOption[]> {
  ensureWalletKit(network);
  try {
    const list: ISupportedWallet[] = await WalletKit.refreshSupportedWallets();
    return list.map((w) => ({
      id: w.id,
      name: w.name === "Wallet" ? "Extension Wallet" : w.name,
      isAvailable: Boolean(w.isAvailable),
      icon: w.icon,
      url: w.url,
    }));
  } catch {
    return [
      { id: "extension", name: "Extension Wallet", isAvailable: false },
      { id: "webwallet", name: "Web Wallet", isAvailable: true },
      { id: "signer", name: "Signer Wallet", isAvailable: true },
      { id: "mobile", name: "Mobile Wallet", isAvailable: false },
    ];
  }
}

/**
 * Open the full Web3 Wallet Kit authentication modal (Extension Wallet, Web Wallet, Signer Wallet, Browser Signer, Mobile Wallet, Desktop Wallet, etc.).
 * Returns null if the user closes/cancels the modal.
 */
export async function openChainWalletsModal(
  network: "testnet" | "mainnet" = "testnet",
): Promise<WalletConnectResult | null> {
  ensureWalletKit(network);
  try {
    const { address } = await WalletKit.authModal();
    if (!address) return null;
    let walletId = "chain-wallet";
    let walletName = "Browser Wallet";
    try {
      const mod = WalletKit.selectedModule;
      if (mod?.productId) walletId = mod.productId;
      if (mod?.productName) {
        walletName = mod.productName === "Wallet" ? "Extension Wallet" : mod.productName;
      }
    } catch {
      // keep default label
    }
    return { address, walletId, walletName };
  } catch (err) {
    if (isWalletUserCancellation(err)) {
      return null;
    }
    throw new Error(extractWalletErrorMessage(err));
  }
}

/**
 * Connect directly to a specific Web3 Wallet Kit module by ID (e.g. "extension", "webwallet", "signer").
 * Returns null if the user cancels/declines the wallet popup.
 */
export async function connectChainWalletById(
  walletId: string,
  walletName: string,
  network: "testnet" | "mainnet" = "testnet",
): Promise<WalletConnectResult | null> {
  ensureWalletKit(network);
  try {
    WalletKit.setWallet(walletId);
    const { address } = await WalletKit.fetchAddress();
    if (!address) {
      throw new Error(`${walletName} did not return a public key.`);
    }
    return { address, walletId, walletName };
  } catch (err) {
    if (isWalletUserCancellation(err)) {
      return null;
    }
    throw new Error(extractWalletErrorMessage(err));
  }
}

export async function signWithChainWallet(params: {
  xdr: string;
  network: "testnet" | "mainnet";
  publicKey?: string;
}): Promise<string> {
  ensureWalletKit(params.network);
  try {
    const res = await WalletKit.signTransaction(params.xdr, {
      networkPassphrase: toKitNetwork(params.network),
      address: params.publicKey,
    });
    if (!res?.signedTxXdr) {
      throw new Error("Wallet did not return a signed transaction.");
    }
    return res.signedTxXdr;
  } catch (err) {
    throw new Error(extractWalletErrorMessage(err));
  }
}

/**
 * Claim 10,000 Testnet NATIVE from Testnet Faucet for any Testnet public key.
 */
export async function claimTestnetFaucet(publicKey: string): Promise<void> {
  const res = await fetch(
    `${((import.meta.env.VITE_FAUCET_URL as string | undefined) ?? "").replace(/\/+$/, "")}/?addr=${encodeURIComponent(publicKey)}`,
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (body.includes("createAccountAlreadyExist")) {
      return; // Already funded on Testnet
    }
    throw new Error(`Testnet Faucet could not fund this account (HTTP ${res.status}).`);
  }
}
