import { Keypair } from "@stellar/stellar-sdk";
import {
  Check,
  Coins,
  ExternalLink,
  KeyRound,
  Plug,
  RefreshCw,
  Sparkles,
  Unplug,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  type BrowserSession,
  fetchGatewayHealth,
  getGatewayUrl,
  shortenStellarAddress,
} from "../../lib/gateway";
import {
  type WalletProviderId,
  type WalletStatus,
  claimFriendbotTestnetXlm,
  connectStellarWallet,
  detectInstalledWallets,
} from "../../lib/wallets";

interface WalletSheetProps {
  open: boolean;
  onClose: () => void;
  session: BrowserSession | null;
  onSessionChange: (session: BrowserSession | null) => void;
}

export function WalletSheet({ open, onClose, session, onSessionChange }: WalletSheetProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [channelInput, setChannelInput] = useState(session?.channelId ?? "");
  const [commitSecretInput, setCommitSecretInput] = useState(session?.commitmentSecret ?? "");
  const [network, setNetwork] = useState<"testnet" | "mainnet">("testnet");
  const [wallets, setWallets] = useState<WalletStatus[]>([
    { id: "varial", name: "Varial", installed: false, subtitle: "Checking extension…" },
    { id: "xbull", name: "xBull", installed: false, subtitle: "Checking extension…" },
  ]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setChannelInput(session?.channelId ?? "");
    setCommitSecretInput(session?.commitmentSecret ?? "");

    fetchGatewayHealth(getGatewayUrl())
      .then((h) => setNetwork(h.network))
      .catch(() => setNetwork("testnet"));

    detectInstalledWallets()
      .then(setWallets)
      .catch(() => {
        // keep default entries clickable
      });
  }, [open, session]);

  if (!open) return null;

  async function handleEphemeralTestnet() {
    setBusy("ephemeral");
    setError(null);
    setNotice(null);
    try {
      const funder = Keypair.random();
      const commitment = Keypair.random();
      await claimFriendbotTestnetXlm(funder.publicKey());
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
      setNotice("Created & funded Testnet keypair with 10,000 XLM via Friendbot.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleWalletConnect(walletId: WalletProviderId, walletName: string) {
    setBusy(walletId);
    setError(null);
    setNotice(null);
    try {
      const publicKey = await connectStellarWallet(walletId);
      const commitment = Keypair.random();
      onSessionChange({
        mode: "wallet",
        walletName,
        funderPublicKey: publicKey,
        commitmentPublicKey: commitment.publicKey(),
        commitmentSecret: commitment.secret(),
        channelId: session?.channelId,
        network,
      });
      setNotice(`Connected ${walletName} (${shortenStellarAddress(publicKey, 5, 4)}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleClaimTestTokens() {
    if (!session?.funderPublicKey) {
      setError("Connect Varial, xBull, or create an ephemeral keypair first to claim Testnet XLM.");
      return;
    }
    setBusy("faucet");
    setError(null);
    setNotice(null);
    try {
      await claimFriendbotTestnetXlm(session.funderPublicKey);
      setNotice(
        `Testnet account ${shortenStellarAddress(session.funderPublicKey, 5, 4)} is funded with Testnet XLM via Friendbot.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  function handleAttachChannel() {
    setError(null);
    setNotice(null);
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
        setError("Commitment secret key is invalid (must be a valid Stellar secret key).");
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-[20px] border border-line bg-surface p-6 shadow-card"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
              Stellar Channel Session · {network.toUpperCase()}
            </p>
            <h2 className="mt-1 text-[20px] font-semibold tracking-[-0.02em] text-fg">
              Connect Wallet or Attach Channel
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-8 w-8 items-center justify-center rounded-control border border-line-subtle bg-surface-2 text-muted transition-colors hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active session summary */}
        {session && (
          <div className="mt-5 flex items-center justify-between gap-3 rounded-control border border-[var(--green-7)] bg-[var(--green-3)]/50 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-success">
                <Check className="h-3.5 w-3.5" />
                {session.walletName ?? "Connected"}
              </div>
              <p className="mt-0.5 truncate text-[11px] text-fg-secondary">
                {session.channelId
                  ? `Channel ${shortenStellarAddress(session.channelId, 8, 6)}`
                  : session.funderPublicKey
                    ? `Account ${shortenStellarAddress(session.funderPublicKey, 8, 6)}`
                    : "Session active"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSessionChange(null)}
              className="inline-flex shrink-0 items-center gap-1 rounded-control border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-fg-secondary hover:text-danger"
            >
              <Unplug className="h-3 w-3" />
              Disconnect
            </button>
          </div>
        )}

        {/* 1-Click Testnet Ephemeral Session */}
        {network === "testnet" && (
          <div className="mt-5 rounded-[14px] border border-line-subtle bg-well p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold text-fg">
                  1-Click Testnet Ephemeral Session
                </p>
                <p className="mt-0.5 text-[12px] text-muted">
                  Generates a fresh browser funder and commitment keypair and funds it via Stellar
                  Friendbot.
                </p>
              </div>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleEphemeralTestnet()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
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

        {/* Browser Wallets (Varial via @stellar/varial-sdk & xBull via proper permissions/WalletConnect) */}
        <div className="mt-5">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
            Browser Wallets
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            {wallets.map((w) => (
              <button
                key={w.id}
                type="button"
                disabled={busy !== null}
                onClick={() => void handleWalletConnect(w.id, w.name)}
                className="flex items-center justify-between rounded-[12px] border border-line-subtle bg-well px-3.5 py-3 text-left transition-colors hover:border-line hover:bg-surface-2 disabled:opacity-50"
              >
                <div>
                  <p className="text-[13px] font-semibold text-fg">{w.name}</p>
                  <p className="text-[11px] text-muted">
                    {busy === w.id ? "Connecting…" : w.subtitle}
                  </p>
                </div>
                {busy === w.id ? (
                  <RefreshCw className="h-4 w-4 animate-spin text-fg-secondary" />
                ) : (
                  <Plug
                    className={`h-4 w-4 ${w.installed ? "text-success" : "text-muted"}`}
                  />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Claim Testnet Tokens (Faucets) */}
        {network === "testnet" && (
          <div className="mt-5 rounded-[14px] border border-line-subtle bg-well p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold text-fg">Claim Testnet Tokens</p>
                <p className="mt-0.5 text-[12px] text-muted">
                  Fund your connected Stellar Testnet wallet with free XLM or Testnet USDC.
                </p>
              </div>
              <button
                type="button"
                disabled={busy !== null || !session?.funderPublicKey}
                onClick={() => void handleClaimTestTokens()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3.5 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3 disabled:opacity-45"
              >
                {busy === "faucet" ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Coins className="h-3.5 w-3.5" />
                )}
                Claim XLM
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px]">
              <a
                href="https://faucet.circle.com/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-link hover:underline"
              >
                Circle Testnet USDC Faucet
                <ExternalLink className="h-3 w-3" />
              </a>
              <span className="text-muted">·</span>
              <a
                href="https://lab.stellar.org/account/fund"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-link hover:underline"
              >
                Stellar Laboratory Friendbot
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}

        {/* Attach existing CLI/SDK channel */}
        <div className="mt-5 border-t border-line-subtle pt-5">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
              Attach Existing Channel (CLI / SDK)
            </p>
            <a
              href="/docs#quickstart"
              className="inline-flex items-center gap-1 text-[11px] text-link hover:underline"
            >
              Open via CLI <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[12px] text-fg-secondary">
                Channel Contract ID
              </label>
              <input
                type="text"
                value={channelInput}
                onChange={(e) => setChannelInput(e.target.value)}
                placeholder="CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL"
                className="w-full rounded-control border border-line bg-well px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-line focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-fg-secondary">
                Commitment Secret Key (optional for read-only inspection)
              </label>
              <input
                type="password"
                value={commitSecretInput}
                onChange={(e) => setCommitSecretInput(e.target.value)}
                placeholder="Secret key (stays in browser storage; signs off-chain checkpoints)"
                className="w-full rounded-control border border-line bg-well px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-line focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleAttachChannel}
              className="inline-flex w-full items-center justify-center gap-2 rounded-control border border-line bg-surface-2 px-4 py-2.5 text-[13px] font-medium text-fg transition-colors hover:bg-surface-3"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Attach Channel Session
            </button>
          </div>
        </div>

        {notice && (
          <div className="mt-4 rounded-control border border-[var(--green-7)] bg-[var(--green-3)]/70 px-3.5 py-2.5 text-[12px] text-success">
            {notice}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-control border border-[var(--red-7)] bg-[var(--red-3)]/70 px-3.5 py-2.5 text-[12px] text-danger">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
