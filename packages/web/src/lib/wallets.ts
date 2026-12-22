import {
  getAddress as varialGetAddress,
  isConnected as varialIsConnected,
  requestAccess as varialRequestAccess,
  signTransaction as varialSignTransaction,
} from "@stellar/varial-sdk";
import { xBullWalletConnect } from "@creit.tech/xbull-wallet-connect";

export type WalletProviderId = "varial" | "xbull";

export interface WalletStatus {
  id: WalletProviderId;
  name: string;
  installed: boolean;
  subtitle: string;
}

interface InjectedXBullSDK {
  connect: (permissions: {
    canRequestPublicKey?: boolean;
    canRequestSign?: boolean;
  }) => Promise<void>;
  getPublicKey: () => Promise<string>;
  sign: (params: {
    xdr: string;
    network?: string;
    publicKey?: string;
  }) => Promise<string>;
}

function getInjectedXBull(): InjectedXBullSDK | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { xBullSDK?: InjectedXBullSDK }).xBullSDK;
}

/**
 * Detect Varial (via official postMessage API) and xBull (extension or WalletConnect).
 */
export async function detectInstalledWallets(): Promise<WalletStatus[]> {
  let varialInstalled = false;
  try {
    const res = await Promise.race([
      varialIsConnected(),
      new Promise<{ isConnected: boolean }>((resolve) =>
        setTimeout(() => resolve({ isConnected: false }), 1200),
      ),
    ]);
    varialInstalled = Boolean(res?.isConnected);
  } catch {
    varialInstalled = false;
  }

  const xbullInjected = Boolean(getInjectedXBull());

  return [
    {
      id: "varial",
      name: "Varial",
      installed: varialInstalled,
      subtitle: varialInstalled ? "Extension ready" : "Browser extension",
    },
    {
      id: "xbull",
      name: "xBull",
      installed: xbullInjected,
      subtitle: xbullInjected ? "Extension ready" : "Extension or Web",
    },
  ];
}

/**
 * Connect Varial using @stellar/varial-sdk v7 (requestAccess -> getAddress).
 */
export async function connectVarialWallet(): Promise<string> {
  const access = await varialRequestAccess();
  if (access?.error) {
    throw new Error(access.error);
  }
  if (access?.address) {
    return access.address;
  }
  const addr = await varialGetAddress();
  if (addr?.error) {
    throw new Error(addr.error);
  }
  if (!addr?.address) {
    throw new Error("Varial did not return a public key. Unlock Varial and approve access.");
  }
  return addr.address;
}

/**
 * Connect xBull using the proper permissions object on window.xBullSDK,
 * falling back cleanly to @creit.tech/xbull-wallet-connect bridge.
 */
export async function connectXBullWallet(): Promise<string> {
  const sdk = getInjectedXBull();
  if (sdk && typeof sdk.connect === "function" && typeof sdk.getPublicKey === "function") {
    await sdk.connect({
      canRequestPublicKey: true,
      canRequestSign: true,
    });
    const publicKey = await sdk.getPublicKey();
    if (!publicKey) {
      throw new Error("xBull did not return a public key.");
    }
    return publicKey;
  }

  const bridge = new xBullWalletConnect();
  try {
    const publicKey = await bridge.connect();
    if (!publicKey) {
      throw new Error("xBull did not return a public key.");
    }
    return publicKey;
  } finally {
    bridge.closeConnections();
  }
}

export async function connectStellarWallet(id: WalletProviderId): Promise<string> {
  if (id === "varial") return connectVarialWallet();
  return connectXBullWallet();
}

export async function signWithStellarWallet(params: {
  walletId: WalletProviderId;
  xdr: string;
  networkPassphrase: string;
  publicKey?: string;
}): Promise<string> {
  if (params.walletId === "varial") {
    const res = await varialSignTransaction(params.xdr, {
      networkPassphrase: params.networkPassphrase,
      address: params.publicKey,
    });
    if (res?.error) throw new Error(res.error);
    if (!res?.signedTxXdr) throw new Error("Varial did not return a signed transaction.");
    return res.signedTxXdr;
  }

  const sdk = getInjectedXBull();
  if (sdk && typeof sdk.sign === "function") {
    return await sdk.sign({
      xdr: params.xdr,
      network: params.networkPassphrase,
      publicKey: params.publicKey,
    });
  }

  const bridge = new xBullWalletConnect();
  try {
    return await bridge.sign({
      xdr: params.xdr,
      network: params.networkPassphrase,
      publicKey: params.publicKey,
    });
  } finally {
    bridge.closeConnections();
  }
}

/**
 * Claim 10,000 Testnet XLM from Stellar Friendbot for any Testnet public key.
 */
export async function claimFriendbotTestnetXlm(publicKey: string): Promise<void> {
  const res = await fetch(
    `https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`,
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (body.includes("createAccountAlreadyExist")) {
      return; // Already funded on Testnet
    }
    throw new Error(`Friendbot could not fund this account (HTTP ${res.status}).`);
  }
}
