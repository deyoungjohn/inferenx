import {
  type ISupportedWallet,
  Networks,
  StellarWalletsKit as WalletKit,
  SwkAppDarkTheme,
} from "@creit.tech/stellar-wallets-kit";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";

export type WalletAvailabilityKind = "installed" | "web-popup" | "not-installed";

export interface WalletOption {
  id: string;
  name: string;
  isAvailable: boolean;
  availability: WalletAvailabilityKind;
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
const webPopupWalletIds = new Set<string>();

function toKitNetwork(network: "testnet" | "mainnet"): Networks {
  return network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
}

/**
 * Detect whether a wallet kit module is a web-popup / bridge wallet whose
 * `isAvailable()` always resolves true in a normal browser without probing
 * for an installed browser extension.
 */
const KNOWN_WEB_POPUP_WALLET_IDS = new Set([
  "albedo",
  "xbull",
  "ghostsig",
  "hana",
  "hot-wallet",
  "klever",
  "lobstr",
  "wallet_connect",
  "walletconnect",
  "rabet-web",
]);

function isWebPopupModule(mod: {
  productId?: string;
  productName?: string;
  isAvailable?: () => Promise<boolean>;
}): boolean {
  const id = (mod.productId ?? "").toLowerCase();
  const name = (mod.productName ?? "").toLowerCase();
  if (
    KNOWN_WEB_POPUP_WALLET_IDS.has(id) ||
    name.includes("albedo") ||
    name.includes("xbull") ||
    name.includes("ghostsig") ||
    name.includes("walletconnect")
  ) {
    return true;
  }
  if (typeof mod.isAvailable !== "function") return false;
  const src = mod.isAvailable.toString().replace(/\s+/g, " ").trim();
  // Matches both unminified (`true`) and Vite/esbuild-minified (`!0`) constant-true implementations
  if (/return\s*(?:Promise\.resolve\(\s*)?(?:true|!0)\s*\)?\s*;?\s*\}$/.test(src)) {
    return true;
  }
  if (/=>\s*(?:Promise\.resolve\(\s*)?(?:true|!0)\s*\)?$/.test(src)) {
    return true;
  }
  if (/window\??\.open\s*===?\s*["']function["']/.test(src)) {
    return true;
  }
  return false;
}

/**
 * Initialize Stellar Wallets Kit once with dark Expo/Inter theme and all default Stellar wallet modules
 * (browser extensions, web wallets, and hardware signers).
 */
export function ensureWalletKit(network: "testnet" | "mainnet" = "testnet"): void {
  const target = toKitNetwork(network);
  if (!kitInitialized) {
    const modules = defaultModules();
    webPopupWalletIds.clear();
    for (const mod of modules) {
      if (mod?.productId && isWebPopupModule(mod)) {
        webPopupWalletIds.add(mod.productId);
      }
    }
    WalletKit.init({
      network: target,
      modules,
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
  // What browsers say when a request got no answer at all.
  if (err instanceof TypeError && /failed to fetch|load failed|networkerror/i.test(err.message)) {
    return "No answer from the gateway or from Stellar. Check your connection and try again.";
  }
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
 * Return supported wallets from Web3 Wallet Kit with accurate availability classification:
 * - "installed": browser extension/provider was actually detected
 * - "web-popup": opens a web popup/bridge (always callable without an extension)
 * - "not-installed": extension was not detected in this browser
 */
export async function getSupportedChainWallets(
  network: "testnet" | "mainnet" = "testnet",
): Promise<WalletOption[]> {
  ensureWalletKit(network);
  try {
    const list: ISupportedWallet[] = await WalletKit.refreshSupportedWallets();
    const mapped: WalletOption[] = list.map((w) => {
      const idLower = w.id.toLowerCase();
      const nameLower = w.name.toLowerCase();
      const isPopup =
        webPopupWalletIds.has(w.id) ||
        KNOWN_WEB_POPUP_WALLET_IDS.has(idLower) ||
        nameLower.includes("albedo") ||
        nameLower.includes("xbull") ||
        nameLower.includes("ghostsig") ||
        nameLower.includes("walletconnect");
      const availability: WalletAvailabilityKind = isPopup
        ? "web-popup"
        : w.isAvailable
          ? "installed"
          : "not-installed";
      return {
        id: w.id,
        name: w.name === "Wallet" ? "Extension Wallet" : w.name,
        isAvailable: Boolean(w.isAvailable),
        availability,
        icon: w.icon,
        url: w.url,
      };
    });

    const rank: Record<WalletAvailabilityKind, number> = {
      installed: 0,
      "web-popup": 1,
      "not-installed": 2,
    };
    return mapped.sort((a, b) => rank[a.availability] - rank[b.availability]);
  } catch {
    return [
      { id: "extension", name: "Extension Wallet", isAvailable: false, availability: "not-installed" },
      { id: "webwallet", name: "Web Wallet", isAvailable: true, availability: "web-popup" },
      { id: "signer", name: "Signer Wallet", isAvailable: true, availability: "web-popup" },
      { id: "mobile", name: "Mobile Wallet", isAvailable: false, availability: "not-installed" },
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
 * Connect directly to a specific Web3 Wallet Kit module by ID.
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

/**
 * Best-effort probe of the currently connected wallet's active network.
 * Returns null if the wallet does not expose `getNetwork()` or is not connected.
 */
export async function getConnectedWalletNetwork(): Promise<"testnet" | "mainnet" | null> {
  if (!kitInitialized) return null;
  try {
    const kitAny = WalletKit as unknown as {
      getNetwork?: () => Promise<{ network?: string; networkPassphrase?: string }>;
    };
    if (typeof kitAny.getNetwork !== "function") return null;
    const res = await kitAny.getNetwork();
    const pass = (res?.networkPassphrase ?? "").toLowerCase();
    const net = (res?.network ?? "").toLowerCase();
    if (pass.includes("public global stellar network") || net === "public" || net === "mainnet") {
      return "mainnet";
    }
    if (pass.includes("test sdf network") || net === "testnet") {
      return "testnet";
    }
    return null;
  } catch {
    return null;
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
    if (isWalletUserCancellation(err)) {
      throw err;
    }
    throw new Error(extractWalletErrorMessage(err));
  }
}

/**
 * Claim 10,000 Testnet NATIVE from Testnet Faucet for any Testnet public key.
 */
export async function claimTestnetFaucet(publicKey: string): Promise<void> {
  const faucetUrl =
    (import.meta.env.VITE_FAUCET_URL as string | undefined)?.trim() || "https://friendbot.stellar.org";
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(`${faucetUrl.replace(/\/+$/, "")}/?addr=${encodeURIComponent(publicKey)}`).catch(() => null);
    if (res?.ok) return;
    const body = (await res?.text().catch(() => "")) ?? "";
    // Already funded. A first try whose answer got lost also ends here.
    if (/createAccountAlreadyExist|already funded/i.test(body)) return;
    if (attempt === 3 || (res && res.status < 429)) {
      throw new Error(`Stellar's Testnet faucet did not fund the account (${res ? `HTTP ${res.status}` : "no answer"}). Try again in a minute.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500 * attempt));
  }
}
