import { Keypair } from "@stellar/stellar-sdk";
import { Check, ExternalLink, KeyRound, Plug, RefreshCw, Sparkles, Unplug, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  type BrowserSession,
  fetchGatewayHealth,
  getGatewayUrl,
  shortenStellarAddress,
} from "../../lib/gateway";

interface WalletSheetProps {
  open: boolean;
  onClose: () => void;
  session: BrowserSession | null;
  onSessionChange: (session: BrowserSession | null) => void;
}

interface DetectedWallet {
  id: string;
  name: string;
  available: boolean;
  connect: () => Promise<string>;
}

function detectBrowserWallets(): DetectedWallet[] {
  const win = window as unknown as Record<string, unknown>;
  const freighter = win.freighterApi as
    | {
        requestAccess?: () => Promise<{ address?: string; error?: string }>;
        getPublicKey?: () => Promise<string>;
      }
    | undefined;
  const xbull = win.xBullSDK as { connect?: () => Promise<{ publicKey?: string }> } | undefined;

  return [
    {
      id: "freighter",
      name: "Freighter",
      available: Boolean(freighter),
      connect: async () => {
        if (!freighter) throw new Error("Freighter extension not detected in this browser.");
        if (freighter.requestAccess) {
          const res = await freighter.requestAccess();
          if (res.error) throw new Error(res.error);
          if (res.address) return res.address;
        }
        if (freighter.getPublicKey) {
          return await freighter.getPublicKey();
        }
        throw new Error("Freighter did not return a public key.");
      },
    },
    {
      id: "xbull",
      name: "xBull",
      available: Boolean(xbull),
      connect: async () => {
        if (!xbull?.connect) throw new Error("xBull extension not detected in this browser.");
        const res = await xbull.connect();
        if (!res.publicKey) throw new Error("xBull did not return a public key.");
        return res.publicKey;
      },
    },
  ];
}

export function WalletSheet({ open, onClose, session, onSessionChange }: WalletSheetProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [channelInput, setChannelInput] = useState(session?.channelId ?? "");
  const [commitSecretInput, setCommitSecretInput] = useState(session?.commitmentSecret ?? "");
  const [network, setNetwork] = useState<"testnet" | "mainnet">("testnet");

  useEffect(() => {
    if (!open) return;
    setError(null);
    setChannelInput(session?.channelId ?? "");
    setCommitSecretInput(session?.commitmentSecret ?? "");
    fetchGatewayHealth(getGatewayUrl())
      .then((h) => setNetwork(h.network))
      .catch(() => setNetwork("testnet"));
  }, [open, session]);

  if (!open) return null;

  const wallets = detectBrowserWallets();

  async function handleEphemeralTestnet() {
    setBusy("ephemeral");
    setError(null);
    try {
      const funder = Keypair.random();
      const commitment = Keypair.random();
      const friendbotRes = await fetch(
        `https://friendbot.stellar.org/?addr=${encodeURIComponent(funder.publicKey())}`,
      );
      if (!friendbotRes.ok) {
        throw new Error(`Friendbot returned HTTP ${friendbotRes.status}`);
      }
      onSessionChange({
        mode: "ephemeral",
        walletName: "Testnet Ephemeral Keypair",
        funderPublicKey: funder.publicKey(),
        funderSecret: funder.secret(),
        commitmentPublicKey: commitment.publicKey(),
        commitmentSecret: commitment.secret(),
        channelId: session?.channelId,
        network: "testnet",
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleWalletConnect(wallet: DetectedWallet) {
    setBusy(wallet.id);
    setError(null);
    try {
      const publicKey = await wallet.connect();
      const commitment = Keypair.random();
      onSessionChange({
        mode: "wallet",
        walletName: wallet.name,
        funderPublicKey: publicKey,
        commitmentPublicKey: commitment.publicKey(),
        commitmentSecret: commitment.secret(),
        channelId: session?.channelId,
        network,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  function handleAttachChannel() {
    setError(null);
    const trimmedChannel = channelInput.trim();
    if (!trimmedChannel.startsWith("C") || trimmedChannel.length !== 56) {
      setError("Channel ID must be a 56-character Stellar Soroban contract ID (starts with C).");
      return;
    }
    let commitmentPublicKey = session?.commitmentPublicKey;
    const trimmedSecret = commitSecretInput.trim();
    if (trimmedSecret) {
      try {
        commitmentPublicKey = Keypair.fromSecret(trimmedSecret).publicKey();
      } catch {
        setError("Commitment secret key is invalid (must be a valid Stellar S... ed25519 secret).");
        return;
      }
    }
    onSessionChange({
      mode: session?.mode ?? "manual",
      walletName: session?.walletName ?? "Attached Channel",
      funderPublicKey: session?.funderPublicKey,
      funderSecret: session?.funderSecret,
      commitmentPublicKey,
      commitmentSecret: trimmedSecret || session?.commitmentSecret,
      channelId: trimmedChannel,
      network,
    });
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-card border border-line bg-surface p-6 shadow-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line-subtle pb-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
              Stellar Channel Session · {network.toUpperCase()}
            </p>
            <h2 className="mt-1 text-[18px] font-semibold tracking-[-0.015em] text-fg">
              Connect Wallet or Attach Channel
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-8 w-8 items-center justify-center rounded-control border border-line-subtle bg-surface-2 text-fg-secondary transition-colors hover:bg-surface-3 hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {session && (
            <div className="flex items-center justify-between rounded-control border border-line-subtle bg-well px-3.5 py-2.5 text-[12px]">
              <div className="min-w-0">
                <p className="font-medium text-fg">{session.walletName ?? "Active Session"}</p>
                <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                  {session.channelId
                    ? `Channel ${shortenStellarAddress(session.channelId, 6, 6)}`
                    : session.funderPublicKey
                      ? `Account ${shortenStellarAddress(session.funderPublicKey, 6, 6)}`
                      : "Session configured"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSessionChange(null);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-control border border-line bg-surface-2 px-2.5 py-1.5 text-[11px] font-medium text-danger transition-colors hover:bg-surface-3"
              >
                <Unplug className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </div>
          )}

          {/* Option 1: 1-Click Testnet Ephemeral Session */}
          {network === "testnet" && (
            <div className="rounded-control border border-line-subtle bg-well p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[13px] font-semibold text-fg">
                    1-Click Testnet Ephemeral Session
                  </p>
                  <p className="mt-0.5 text-[12px] text-fg-secondary">
                    Generates a fresh browser ed25519 funder + commitment keypair and funds it via
                    Stellar Friendbot.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleEphemeralTestnet}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {busy === "ephemeral" ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Fund Keypair
                </button>
              </div>
            </div>
          )}

          {/* Option 2: Browser Wallet */}
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
              Browser Wallets
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {wallets.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => handleWalletConnect(w)}
                  className="flex items-center justify-between rounded-control border border-line-subtle bg-surface-2 px-3.5 py-2.5 text-left transition-colors hover:border-line hover:bg-surface-3 disabled:opacity-50"
                >
                  <div>
                    <p className="text-[13px] font-medium text-fg">{w.name}</p>
                    <p className="text-[11px] text-muted">
                      {w.available ? "Detected" : "Not installed"}
                    </p>
                  </div>
                  <Plug className="h-4 w-4 text-fg-secondary" />
                </button>
              ))}
            </div>
          </div>

          {/* Option 3: Attach Existing Channel + Commitment Secret */}
          <div className="space-y-3 border-t border-line-subtle pt-4">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                Attach Existing Channel (CLI / SDK)
              </p>
              <a
                href="/docs"
                className="inline-flex items-center gap-1 text-[11px] text-link hover:underline"
              >
                Open via CLI
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-fg-secondary">
                Channel Contract ID (<code className="font-mono">C...</code>)
              </label>
              <input
                type="text"
                value={channelInput}
                onChange={(e) => setChannelInput(e.target.value)}
                placeholder="CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL"
                className="w-full rounded-control border border-line bg-well px-3 py-2 font-mono text-[12px] text-fg placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-fg-secondary">
                Commitment Secret Key (<code className="font-mono">S...</code>, optional for
                read-only inspection)
              </label>
              <input
                type="password"
                value={commitSecretInput}
                onChange={(e) => setCommitSecretInput(e.target.value)}
                placeholder="S... (stays in localStorage; signs off-chain ed25519 checkpoints)"
                className="w-full rounded-control border border-line bg-well px-3 py-2 font-mono text-[12px] text-fg placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleAttachChannel}
              className="inline-flex w-full items-center justify-center gap-2 rounded-control border border-line bg-surface-2 px-4 py-2 text-[13px] font-medium text-fg transition-colors hover:bg-surface-3"
            >
              <KeyRound className="h-3.5 w-3.5 text-link" />
              Attach Channel Session
              {session?.channelId && <Check className="h-3.5 w-3.5 text-success" />}
            </button>
          </div>

          {error && (
            <div className="rounded-control border border-[var(--red-7)] bg-[var(--red-3)] px-3 py-2 text-[12px] text-danger">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
