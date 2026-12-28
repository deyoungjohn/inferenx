import { Keypair } from "@stellar/stellar-sdk";
import {
  Check,
  ChevronDown,
  ExternalLink,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  type BrowserSession,
  type GatewayAsset,
  type NetworkMode,
  fetchGatewayAssets,
  fetchGatewayHealth,
  getGatewayUrl,
  openChannelInBrowser,
  shortenAddress,
} from "../../lib/gateway";
import {
  type WalletOption,
  claimTestnetFaucet,
  connectChainWalletById,
  extractWalletErrorMessage,
  getConnectedWalletNetwork,
  getSupportedChainWallets,
  isWalletUserCancellation,
  openChainWalletsModal,
  signWithChainWallet,
} from "../../lib/wallets";

interface WalletSheetProps {
  open: boolean;
  onClose: () => void;
  session: BrowserSession | null;
  onSessionChange: (session: BrowserSession | null) => void;
  activeNetwork: NetworkMode;
}

const FEATURED_WALLET_IDS = ["extension", "webwallet", "signer", "mobile", "browser-signer", "desktop"];

const DEPOSIT_PRESET_AMOUNTS = [1, 2, 3, 4, 5] as const;

interface AssetSelectOption {
  code: string;
  label: string;
  contractId: string;
}

const FALLBACK_ASSETS_BY_NETWORK: Record<NetworkMode, AssetSelectOption[]> = {
  mainnet: [
    {
      code: "USDC",
      label: "USDC (Circle)",
      contractId: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    },
    {
      code: "PYUSD",
      label: "PYUSD (PayPal)",
      contractId: "CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2",
    },
    {
      code: "USDT0",
      label: "USDT0 (Tether)",
      contractId: "CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF",
    },
    {
      code: "EURC",
      label: "EURC (Circle)",
      contractId: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
    },
    {
      code: "USDe",
      label: "USDe (Ethena)",
      contractId: "CCNOV6XVI2O5BSTA3232GIRUQULDEBV7IWGKM6QKI6II5OIIQTU24JJN",
    },
  ],
  testnet: [
    {
      code: "XLM",
      label: "XLM (Testnet)",
      contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    },
    {
      code: "USDC",
      label: "USDC (Testnet)",
      contractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    },
    {
      code: "EURC",
      label: "EURC (Testnet)",
      contractId: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
    },
  ],
};

function parseTwoDecimalToBaseUnits(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const units = BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
  return units > 0n ? units : null;
}

function formatMaxTwoDecimals(units: bigint): string {
  const whole = units / 10_000_000n;
  const frac = Number((units % 10_000_000n) / 100_000n);
  return `${whole}.${String(frac).padStart(2, "0")}`;
}

export function WalletSheet({
  open,
  onClose,
  session,
  onSessionChange,
  activeNetwork,
}: WalletSheetProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [channelInput, setChannelInput] = useState(session?.channelId ?? "");
  const [commitSecretInput, setCommitSecretInput] = useState(session?.commitmentSecret ?? "");
  const [network, setNetwork] = useState<NetworkMode>(activeNetwork);
  const [gatewayAssets, setGatewayAssets] = useState<AssetSelectOption[]>(
    () => FALLBACK_ASSETS_BY_NETWORK[activeNetwork],
  );
  const [selectedAsset, setSelectedAsset] = useState<string>(
    activeNetwork === "mainnet" ? "USDC" : "NATIVE",
  );
  const [depositInput, setDepositInput] = useState<string>("1");
  const [maxDepositUnits, setMaxDepositUnits] = useState<bigint | null>(null);
  const [walletNetworkMismatch, setWalletNetworkMismatch] = useState<NetworkMode | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [kitModalOpen, setKitModalOpen] = useState(false);
  const [openedChannelInfo, setOpenedChannelInfo] = useState<{
    channelId: string;
    depositDisplay: string;
    explorerUrl: string;
  } | null>(null);
  const navigate = useNavigate();
  const modalRef = useRef<HTMLDivElement>(null);
  const [wallets, setWallets] = useState<WalletOption[]>([]);

  useEffect(() => {
    setNetwork(activeNetwork);
    const defaults = FALLBACK_ASSETS_BY_NETWORK[activeNetwork];
    setGatewayAssets(defaults);
    setSelectedAsset(defaults[0]?.code ?? "USDC");
  }, [activeNetwork]);

  // Pre-load real Stellar wallets immediately on mount / network switch so Connect Wallet
  // shows the real wallet grid right away without flashing placeholder cards.
  useEffect(() => {
    let active = true;
    getSupportedChainWallets(activeNetwork)
      .then((list) => {
        if (!active || !list || list.length === 0) return;
        const featured = FEATURED_WALLET_IDS.map((id) => list.find((w) => w.id === id)).filter(
          (w): w is WalletOption => Boolean(w),
        );
        setWallets(featured.length > 0 ? featured : list.slice(0, 6));
      })
      .catch(() => {
        // keep current wallet list if kit query fails
      });
    return () => {
      active = false;
    };
  }, [activeNetwork]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setWalletNetworkMismatch(null);
    setOpenedChannelInfo(null);
    setChannelInput(session?.channelId ?? "");
    setCommitSecretInput(session?.commitmentSecret ?? "");

    let active = true;
    const gwUrl = getGatewayUrl(activeNetwork);
    Promise.all([fetchGatewayHealth(gwUrl), fetchGatewayAssets(gwUrl)])
      .then(([h, liveAssets]) => {
        if (!active) return;
        setNetwork(h.network);
        const mapped: AssetSelectOption[] =
          liveAssets.length > 0
            ? liveAssets.map((a: GatewayAsset) => ({
                code: a.code === "NATIVE" ? "XLM" : a.code,
                label: a.code === "NATIVE" || a.code === "XLM" ? "XLM (Testnet)" : `${a.code} (${a.name.replace(/\s*\([^)]*\)/, "")})`,
                contractId: a.contractId,
              }))
            : FALLBACK_ASSETS_BY_NETWORK[h.network];
        setGatewayAssets(mapped);
        setSelectedAsset((prev) => (mapped.some((a) => a.code === prev) ? prev : mapped[0]?.code ?? "USDC"));
        try {
          setMaxDepositUnits(h.maxChannelDepositUnits ? BigInt(h.maxChannelDepositUnits) : null);
        } catch {
          setMaxDepositUnits(null);
        }
        return getSupportedChainWallets(h.network);
      })
      .catch(() => getSupportedChainWallets(activeNetwork))
      .then((list) => {
        if (!active || !list || list.length === 0) return;
        const featured = FEATURED_WALLET_IDS.map((id) => list.find((w) => w.id === id)).filter(
          (w): w is WalletOption => Boolean(w),
        );
        setWallets(featured.length > 0 ? featured : list.slice(0, 6));
      })
      .catch(() => {
        // keep current wallet options
      });

    if (session?.mode === "wallet") {
      getConnectedWalletNetwork()
        .then((walletNet) => {
          if (!active) return;
          if (walletNet && walletNet !== activeNetwork) {
            setWalletNetworkMismatch(walletNet);
          } else {
            setWalletNetworkMismatch(null);
          }
        })
        .catch(() => {
          // ignore if wallet does not support getNetwork()
        });
    }

    return () => {
      active = false;
    };
  }, [open, session, activeNetwork]);


  useEffect(() => {
    if (error || notice) {
      modalRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [error, notice]);

  if (!open || kitModalOpen) return null;

  async function handleEphemeralTestnet() {
    setBusy("ephemeral");
    setError(null);
    setNotice(null);
    try {
      const funder = Keypair.random();
      const commitment = Keypair.random();
      await claimTestnetFaucet(funder.publicKey());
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
      setNotice("Created & funded Testnet keypair via Testnet Faucet. Open your payment channel below.");
    } catch (err) {
      setError(extractWalletErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleOpenWalletKitModal() {
    setBusy("kit-modal");
    setKitModalOpen(true);
    setError(null);
    setNotice(null);
    try {
      const result = await openChainWalletsModal(network);
      if (!result) {
        return;
      }
      const commitment = Keypair.random();
      onSessionChange({
        mode: "wallet",
        walletName: result.walletName,
        funderPublicKey: result.address,
        commitmentPublicKey: commitment.publicKey(),
        commitmentSecret: commitment.secret(),
        channelId: session?.channelId,
        network,
      });
      setNotice(`Connected ${result.walletName} (${shortenAddress(result.address, 5, 4)}).`);
    } catch (err) {
      setError(extractWalletErrorMessage(err));
    } finally {
      setKitModalOpen(false);
      setBusy(null);
    }
  }

  async function handleWalletConnect(walletId: string, walletName: string) {
    setBusy(walletId);
    setError(null);
    setNotice(null);
    try {
      const result = await connectChainWalletById(walletId, walletName, network);
      if (!result) {
        return;
      }
      const commitment = Keypair.random();
      onSessionChange({
        mode: "wallet",
        walletName: result.walletName,
        funderPublicKey: result.address,
        commitmentPublicKey: commitment.publicKey(),
        commitmentSecret: commitment.secret(),
        channelId: session?.channelId,
        network,
      });
      setNotice(`Connected ${result.walletName} (${shortenAddress(result.address, 5, 4)}).`);
    } catch (err) {
      setError(extractWalletErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const parsedDepositUnits = parseTwoDecimalToBaseUnits(depositInput);
  const exceedsMaxDeposit =
    parsedDepositUnits !== null &&
    maxDepositUnits !== null &&
    parsedDepositUnits > maxDepositUnits;
  const availableAssets = gatewayAssets.length > 0 ? gatewayAssets : FALLBACK_ASSETS_BY_NETWORK[network];
  const selectedAssetObj = availableAssets.find((a) => a.code === selectedAsset) ?? availableAssets[0];
  const selectedAssetDisplay = selectedAssetObj?.code === "NATIVE" ? "XLM" : (selectedAssetObj?.code ?? "USDC");

  function handleDepositInputChange(raw: string) {
    if (raw === "" || /^\d*(?:\.\d{0,2})?$/.test(raw)) {
      setDepositInput(raw);
    }
  }

  async function handleOpenChannel() {
    if (!session?.funderPublicKey) {
      setError("Connect a wallet or create an ephemeral Testnet keypair first.");
      return;
    }
    if (!parsedDepositUnits) {
      setError(`Enter a valid ${selectedAsset} amount (up to 2 decimal places).`);
      return;
    }
    if (exceedsMaxDeposit && maxDepositUnits !== null) {
      setError(
        `Maximum channel deposit on ${network} is ${formatMaxTwoDecimals(maxDepositUnits)} ${selectedAsset}.`,
      );
      return;
    }
    setBusy("open-channel");
    setError(null);
    setNotice(null);
    try {
      const result = await openChannelInBrowser({
        gatewayUrl: getGatewayUrl(network),
        funderPublicKey: session.funderPublicKey,
        funderSecret: session.mode === "ephemeral" ? session.funderSecret : undefined,
        commitmentSecret: session.commitmentSecret,
        assetContractId: selectedAssetObj?.contractId,
        assetCode: selectedAssetObj?.code,
        initialDepositUnits: parsedDepositUnits,
        signTransaction: session.mode === "ephemeral" ? undefined : signWithChainWallet,
        onOpened: (opened) =>
          onSessionChange({
            ...session,
            channelId: opened.channelId,
            commitmentPublicKey: opened.commitmentPublicKey,
            commitmentSecret: opened.commitmentSecret,
            network: opened.network,
          }),
      });
      // Again, now that the gateway knows the channel and can show its balance.
      onSessionChange({
        ...session,
        channelId: result.channelId,
        commitmentPublicKey: result.commitmentPublicKey,
        commitmentSecret: result.commitmentSecret,
        network: result.network,
      });
      setChannelInput(result.channelId);
      setCommitSecretInput(result.commitmentSecret);
      const seg = result.network === "mainnet" ? "public" : "testnet";
      setOpenedChannelInfo({
        channelId: result.channelId,
        depositDisplay: `${depositInput} ${selectedAssetDisplay}`,
        explorerUrl: `https://stellar.expert/explorer/${seg}/contract/${result.channelId}`,
      });
      setNotice(
        `Payment channel ${shortenAddress(result.channelId, 6, 5)} opened and registered with the gateway.`,
      );
    } catch (err) {
      if (isWalletUserCancellation(err)) {
        return;
      }
      setError(extractWalletErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function handleClaimTestTokens() {
    if (!session?.funderPublicKey) {
      setError("Connect a Stellar wallet or create an ephemeral keypair first to claim Testnet XLM.");
      return;
    }
    setBusy("faucet");
    setError(null);
    setNotice(null);
    try {
      await claimTestnetFaucet(session.funderPublicKey);
      setNotice(
        `Testnet account ${shortenAddress(session.funderPublicKey, 5, 4)} is funded with Testnet XLM via Stellar Friendbot.`,
      );
    } catch (err) {
      setError(extractWalletErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function handleAttachChannel() {
    setError(null);
    setNotice(null);
    const trimmedChannel = channelInput.trim();
    if (!trimmedChannel.startsWith("C") || trimmedChannel.length !== 56) {
      setError("Channel ID must be a 56-character Soroban contract ID (starts with C).");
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

  function renderWalletStatus(w: WalletOption) {
    if (busy === w.id) {
      return { label: "Connecting…", textClass: "text-fg-secondary", iconClass: "text-fg-secondary" };
    }
    if (w.availability === "installed") {
      return { label: "Installed", textClass: "text-success", iconClass: "text-success" };
    }
    if (w.availability === "web-popup") {
      return { label: "Web", textClass: "text-fg-secondary", iconClass: "text-muted" };
    }
    return { label: "Not installed", textClass: "text-muted", iconClass: "text-muted" };
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={modalRef}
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
              Connect Wallet or Open Channel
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

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-control border border-[var(--red-7)] bg-[var(--red-3)]/70 px-3.5 py-2.5 text-[12px] leading-relaxed text-danger"
          >
            {error}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="mt-4 rounded-control border border-[var(--green-7)] bg-[var(--green-3)]/70 px-3.5 py-2.5 text-[12px] leading-relaxed text-success"
          >
            {notice}
          </div>
        )}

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
                  ? `Channel ${shortenAddress(session.channelId, 8, 6)}`
                  : session.funderPublicKey
                    ? `Account ${shortenAddress(session.funderPublicKey, 8, 6)}`
                    : "Session active"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSessionChange(null)}
              className="inline-flex shrink-0 items-center rounded-control border border-line bg-surface px-2.5 py-1.5 text-[11px] font-medium text-fg-secondary hover:text-danger"
            >
              Disconnect
            </button>
          </div>
        )}

        {/* Post-deploy Channel Ready confirmation with Open Playground CTA */}
        {openedChannelInfo && (
          <div className="mt-4 rounded-[14px] border border-[var(--green-7)] bg-[var(--green-3)]/40 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold text-success">
                  Channel Ready · {openedChannelInfo.depositDisplay}
                </p>
                <p className="mt-1 break-all text-[11px] text-fg-secondary">
                  {openedChannelInfo.channelId}
                </p>
              </div>
              <a
                href={openedChannelInfo.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 text-[11px] text-link hover:underline"
              >
                Stellar Expert
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate("/app/playground");
                }}
                className="inline-flex items-center rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
              >
                Open Playground
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate("/app/channels");
                }}
                className="inline-flex items-center rounded-full bg-surface-3 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
              >
                Inspect Channel
              </button>
            </div>
          </div>
        )}

        {/* Prominent 1-Click Open Payment Channel card */}
        {session?.funderPublicKey && !session.channelId && (
          <div className="mt-4 rounded-[14px] border border-line bg-surface-2 p-4 shadow-card">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-well text-fg">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[14px] font-semibold text-fg">Open Payment Channel</p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-fg-secondary">
                    Deploy and register a one-way payment channel for{" "}
                    {shortenAddress(session.funderPublicKey, 5, 4)} in one step. No CLI required.
                  </p>
                </div>
              </div>
            </div>

            {walletNetworkMismatch && (
              <div className="mt-3 rounded-control border border-[var(--amber-7)] bg-[var(--amber-3)]/50 px-3 py-2 text-[11.5px] leading-relaxed text-warning">
                Your connected wallet is set to{" "}
                <strong className="font-semibold">
                  {walletNetworkMismatch === "mainnet" ? "Mainnet" : "Testnet"}
                </strong>
                . Switch your wallet to{" "}
                <strong className="font-semibold">
                  {network === "mainnet" ? "Mainnet" : "Testnet"}
                </strong>{" "}
                before signing.
              </div>
            )}

            <div className="mt-3.5 space-y-3 border-t border-line-subtle pt-3.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-[0.05em] text-muted">
                    Asset
                  </label>
                  <select
                    value={selectedAsset}
                    onChange={(e) => setSelectedAsset(e.target.value)}
                    disabled={busy !== null}
                    className="w-full rounded-control border border-line bg-well px-3 py-2 text-[12px] font-medium text-fg focus:border-accent focus:outline-none"
                  >
                    {availableAssets.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium uppercase tracking-[0.05em] text-muted">
                    Amount ({selectedAssetDisplay})
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={depositInput}
                    onChange={(e) => handleDepositInputChange(e.target.value)}
                    disabled={busy !== null}
                    placeholder="0.61"
                    className="w-full rounded-control border border-line bg-well px-3 py-2 text-[12px] tabular-nums text-fg placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {DEPOSIT_PRESET_AMOUNTS.map((amt) => {
                    const presetUnits = BigInt(amt) * 10_000_000n;
                    const selected = parsedDepositUnits === presetUnits;
                    const disabledByCap =
                      maxDepositUnits !== null && presetUnits > maxDepositUnits;
                    return (
                      <button
                        key={amt}
                        type="button"
                        disabled={busy !== null || disabledByCap}
                        onClick={() => setDepositInput(String(amt))}
                        className={`rounded-full px-3 py-1 text-[11px] font-medium tabular-nums transition-colors disabled:opacity-40 ${
                          selected
                            ? "bg-white text-[#0b0c0d] font-semibold"
                            : "bg-surface-3 text-fg-secondary hover:bg-[#2d3036] hover:text-fg"
                        }`}
                      >
                        {amt} {selectedAssetDisplay}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={busy !== null || !parsedDepositUnits || exceedsMaxDeposit}
                  onClick={() => void handleOpenChannel()}
                  className="inline-flex shrink-0 items-center rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {busy === "open-channel" ? "Opening…" : "Open Channel"}
                </button>
              </div>

              {exceedsMaxDeposit && maxDepositUnits !== null && (
                <p className="text-[11px] text-danger">
                  Maximum deposit on {network} is {formatMaxTwoDecimals(maxDepositUnits)}{" "}
                  {selectedAsset}.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Web3 Wallet Kit */}
        <div className="mt-5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
              Wallets
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {wallets.map((w) => {
              const status = renderWalletStatus(w);
              return (
                <button
                  key={w.id}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleWalletConnect(w.id, w.name)}
                  className="flex items-center justify-between gap-2 rounded-[12px] border border-line-subtle bg-well px-3.5 py-2.5 text-left transition-colors hover:border-line hover:bg-surface-2 disabled:opacity-50"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {w.icon ? (
                      <img
                        src={w.icon}
                        alt={w.name}
                        className="h-6 w-6 shrink-0 rounded-full object-contain"
                      />
                    ) : (
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold text-fg">
                        {w.name.slice(0, 1)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-fg">{w.name}</p>
                      <p className={`truncate text-[11px] ${status.textClass}`}>{status.label}</p>
                    </div>
                  </div>

                </button>
              );
            })}
          </div>

          <div className="mt-3 flex justify-center">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleOpenWalletKitModal()}
              className="inline-flex items-center rounded-full bg-surface-3 px-4 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
            >
              {busy === "kit-modal" ? "Opening…" : "More Wallets"}
            </button>
          </div>
        </div>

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
                className="inline-flex shrink-0 items-center rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {busy === "ephemeral" ? "Funding…" : "Fund Keypair"}
              </button>
            </div>
          </div>
        )}

        {/* Claim Testnet Tokens (Faucets) */}
        {network === "testnet" && (
          <div className="mt-4 rounded-[14px] border border-line-subtle bg-well p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold text-fg">Claim Testnet Tokens</p>
                <p className="mt-0.5 text-[12px] text-muted">
                  Fund your connected Testnet wallet with free Testnet XLM or Testnet USDC.
                </p>
              </div>
              <button
                type="button"
                disabled={busy !== null || !session?.funderPublicKey}
                onClick={() => void handleClaimTestTokens()}
                className="inline-flex shrink-0 items-center rounded-full bg-surface-3 px-4 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-45"
              >
                {busy === "faucet" ? "Claiming…" : "Claim Testnet XLM"}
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
                href="https://laboratory.stellar.org/#account-creator?network=test"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-link hover:underline"
              >
                Stellar Friendbot (XLM)
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}

        {/* Collapsible Advanced: Attach existing CLI/SDK channel */}
        <div className="mt-5 border-t border-line-subtle pt-4">
          <button
            type="button"
            onClick={() => setAdvancedOpen((prev) => !prev)}
            aria-expanded={advancedOpen}
            className="flex w-full items-center justify-between gap-2 rounded-control px-1 py-1 text-left transition-colors hover:text-fg"
          >
            <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
              Attach existing channel (CLI or SDK)
            </span>
            <ChevronDown
              className={`h-4 w-4 text-muted transition-transform duration-200 ${
                advancedOpen ? "rotate-180 text-fg" : ""
              }`}
            />
          </button>

          {advancedOpen && (
            <div className="mt-3 space-y-3 rounded-[14px] border border-line-subtle bg-well p-4">
              <div className="flex items-center justify-between">
                <p className="text-[12px] text-fg-secondary">
                  Paste a channel contract opened via CLI or SDK.
                </p>
                <a
                  href="/docs/quickstart"
                  className="inline-flex shrink-0 items-center gap-1 text-[11px] text-link hover:underline"
                >
                  Open via CLI <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-fg-secondary">
                  Channel Contract ID
                </label>
                <input
                  type="text"
                  value={channelInput}
                  onChange={(e) => setChannelInput(e.target.value)}
                  placeholder="CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL"
                  className="w-full rounded-control border border-line bg-surface px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-line focus:outline-none"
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
                  className="w-full rounded-control border border-line bg-surface px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-line focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleAttachChannel}
                className="inline-flex w-full items-center justify-center rounded-full bg-surface-3 px-4 py-2.5 text-[13px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
              >
                Attach Channel Session
              </button>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
