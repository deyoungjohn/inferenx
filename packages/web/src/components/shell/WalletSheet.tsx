import { Keypair } from "@stellar/stellar-sdk";
import { ArrowLeft, Check, ChevronDown, ExternalLink, X } from "lucide-react";
import { AnimatePresence, motion, MotionConfig, type Variants } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { cn } from "../../lib/cn";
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

import { MorphSelect } from "../ui/MorphSelect";
import { CopyChannelToken, UnlockChannel } from "./ChannelKey";

interface WalletSheetProps {
  open: boolean;
  onClose: () => void;
  session: BrowserSession | null;
  onSessionChange: (session: BrowserSession | null) => void;
  activeNetwork: NetworkMode;
  /** State of the session's channel. A closed one makes room for the next. */
  channelStatus: string | null;
  channelAsset: string | null;
}

type Step = "connect" | "open" | "ready";
const STEPS: Step[] = ["connect", "open", "ready"];

/** Going forward, the old step leaves to the left and the new one comes from the right. */
const SLIDE: Variants = {
  enter: (direction: number) => ({ x: direction > 0 ? "105%" : "-105%", opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (direction: number) => ({ x: direction > 0 ? "-105%" : "105%", opacity: 0 }),
};

const FEATURED_WALLET_IDS = ["extension", "webwallet", "signer", "mobile", "browser-signer", "desktop"];

const DEPOSIT_PRESET_AMOUNTS = [1, 2, 3, 4, 5] as const;

interface AssetSelectOption {
  code: string;
  contractId: string;
}

const ISSUERS: Record<string, string> = {
  XLM: "Stellar",
  USDC: "Circle",
  EURC: "Circle",
  PYUSD: "PayPal",
  USDT0: "Tether",
  USDe: "Ethena",
};

const FALLBACK_ASSETS_BY_NETWORK: Record<NetworkMode, AssetSelectOption[]> = {
  mainnet: [
    { code: "USDC", contractId: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75" },
    { code: "PYUSD", contractId: "CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2" },
    { code: "USDT0", contractId: "CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF" },
    { code: "EURC", contractId: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV" },
    { code: "USDe", contractId: "CCNOV6XVI2O5BSTA3232GIRUQULDEBV7IWGKM6QKI6II5OIIQTU24JJN" },
    { code: "XLM", contractId: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA" },
  ],
  testnet: [
    { code: "XLM", contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" },
    { code: "USDC", contractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA" },
    { code: "EURC", contractId: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ" },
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
  channelStatus,
  channelAsset,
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
  const overlayRef = useRef<HTMLDivElement>(null);
  const [stepHeight, setStepHeight] = useState<number | "auto">("auto");
  const [stepElement, setStepElement] = useState<HTMLDivElement | null>(null);
  /** Set when the visitor goes to another step than the one that is due. */
  const [chosenStep, setChosenStep] = useState<Step | null>(null);
  const hasChannel = Boolean(session?.channelId) && channelStatus !== "CLOSED";
  const step: Step = chosenStep ?? (hasChannel ? "ready" : session?.funderPublicKey ? "open" : "connect");
  const shownStep = useRef(step);
  const direction = STEPS.indexOf(step) >= STEPS.indexOf(shownStep.current) ? 1 : -1;
  useEffect(() => {
    shownStep.current = step;
  }, [step]);

  // The window grows and shrinks with its step.
  useLayoutEffect(() => {
    if (!stepElement) return;
    const observer = new ResizeObserver(() => setStepHeight(stepElement.offsetHeight));
    observer.observe(stepElement);
    return () => observer.disconnect();
  }, [stepElement]);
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
    setChosenStep(null);
    setError(null);
    setNotice(null);
    setAdvancedOpen(false);
    setOpenedChannelInfo(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setWalletNetworkMismatch(null);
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
      overlayRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [error, notice]);

  if (!open || kitModalOpen) return null;

  /** A connected account. The channel in use stays with its key, unless it belongs to another account. */
  function startSession(account: Pick<BrowserSession, "mode" | "walletName" | "funderPublicKey" | "funderSecret">, on: NetworkMode) {
    const keepsChannel = hasChannel && (!session?.funderPublicKey || session.funderPublicKey === account.funderPublicKey);
    const commitment = Keypair.random();
    onSessionChange({
      ...account,
      ...(keepsChannel
        ? {
            channelId: session?.channelId,
            commitmentPublicKey: session?.commitmentPublicKey,
            commitmentSecret: session?.commitmentSecret,
          }
        : { commitmentPublicKey: commitment.publicKey(), commitmentSecret: commitment.secret() }),
      network: on,
    });
    setOpenedChannelInfo(null);
    setChosenStep(null);
  }

  async function handleEphemeralTestnet() {
    setBusy("ephemeral");
    setError(null);
    setNotice(null);
    try {
      const funder = Keypair.random();
      await claimTestnetFaucet(funder.publicKey());
      startSession(
        {
          mode: "ephemeral",
          walletName: "Testnet test account",
          funderPublicKey: funder.publicKey(),
          funderSecret: funder.secret(),
        },
        "testnet",
      );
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
      startSession({ mode: "wallet", walletName: result.walletName, funderPublicKey: result.address }, network);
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
      startSession({ mode: "wallet", walletName: result.walletName, funderPublicKey: result.address }, network);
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
        network,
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
      setChosenStep("ready");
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
    // A key that was pasted for another channel must not stay with this one.
    const sameChannel = session?.channelId === trimmedChannel;
    if (!trimmedSecret && !sameChannel) commitmentPublicKey = undefined;
    onSessionChange({
      mode: session?.mode ?? "manual",
      walletName: session?.walletName ?? "Attached Channel",
      funderPublicKey: session?.funderPublicKey,
      funderSecret: session?.funderSecret,
      commitmentPublicKey,
      commitmentSecret: trimmedSecret || (sameChannel ? session?.commitmentSecret : undefined),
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

  const account = session?.funderPublicKey;
  const usesWallet = session?.mode === "wallet";
  const button = "btn inline-flex items-center justify-center rounded-full px-5 py-2.5 text-[13px] font-semibold transition disabled:opacity-50";
  const primary = cn(button, "bg-white text-[#111113] hover:opacity-90");
  const secondary = cn(button, "bg-surface-3 text-fg hover:bg-[#2d3036]");

  const connectStep = (
    <>
      <p className="text-[13px] leading-relaxed text-fg-secondary">
        Your wallet pays the deposit and gets back what you do not use.
      </p>
      <div className="mt-4">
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
      </div>
      <div className="mt-3 flex justify-center">
        <button type="button" disabled={busy !== null} onClick={() => void handleOpenWalletKitModal()} className={cn(secondary, "px-4 py-1.5 text-[12px]")}>
          {busy === "kit-modal" ? "Opening…" : "More Wallets"}
        </button>
      </div>

      {network === "testnet" && (
        <div className="mt-5 flex items-center justify-between gap-3 rounded-[14px] max-sm:flex-col max-sm:items-stretch border border-line-subtle bg-well p-4">
          <div>
            <p className="text-[13px] font-semibold text-fg">No wallet?</p>
            <p className="mt-0.5 text-[12px] text-muted">Use a new test account, already funded with Testnet XLM.</p>
          </div>
          <button type="button" disabled={busy !== null} onClick={() => void handleEphemeralTestnet()} className={cn(primary, "shrink-0 px-4 py-2 text-[12px]")}>
            {busy === "ephemeral" ? "Funding…" : "Use a test account"}
          </button>
        </div>
      )}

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
                  placeholder="S…"
                  className="w-full rounded-control border border-line bg-surface px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-line focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleAttachChannel}
                className="btn inline-flex w-full items-center justify-center rounded-full bg-surface-3 px-4 py-2.5 text-[13px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
              >
                Attach Channel Session
              </button>
            </div>
          )}
        </div>
    </>
  );

  const openStep = (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-[13px] text-fg-secondary">
          <span className="font-semibold text-fg">{session?.walletName ?? "Connected"}</span>
          {account && ` · ${shortenAddress(account, 5, 4)}`}
        </p>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => setChosenStep("connect")}
          className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-fg-secondary transition-colors hover:text-fg disabled:opacity-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Use another wallet
        </button>
      </div>

      {walletNetworkMismatch && (
        <p className="mt-4 rounded-control border border-[var(--amber-7)] bg-[var(--amber-3)]/50 px-3 py-2 text-[12px] leading-relaxed text-warning">
          Your wallet is set to {walletNetworkMismatch === "mainnet" ? "Mainnet" : "Testnet"}. Switch it to{" "}
          {network === "mainnet" ? "Mainnet" : "Testnet"} before you sign.
        </p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <p className="mb-1.5 text-[12px] font-medium text-fg-secondary">Asset</p>
          <MorphSelect
            label="Asset"
            disabled={busy !== null}
            value={selectedAssetObj?.code ?? ""}
            onChange={setSelectedAsset}
            options={availableAssets.map((a) => ({ value: a.code, label: a.code, provider: ISSUERS[a.code] ?? "Stellar asset" }))}
          />
        </div>
        <label className="flex flex-col">
          <span className="mb-1.5 text-[12px] font-medium text-fg-secondary">Amount ({selectedAssetDisplay})</span>
          <input
            type="text"
            inputMode="decimal"
            value={depositInput}
            onChange={(e) => handleDepositInputChange(e.target.value)}
            disabled={busy !== null}
            placeholder="1.00"
            className="min-h-0 w-full flex-1 rounded-[12px] border border-line-subtle bg-well px-3.5 text-[15px] font-medium tabular-nums text-fg placeholder:text-muted focus:border-line focus:outline-none"
          />
        </label>
      </div>

      <div className="mt-4 flex justify-center gap-1.5 max-sm:grid max-sm:grid-cols-5">
        {DEPOSIT_PRESET_AMOUNTS.map((amt) => {
          const presetUnits = BigInt(amt) * 10_000_000n;
          return (
            <button
              key={amt}
              type="button"
              disabled={busy !== null || (maxDepositUnits !== null && presetUnits > maxDepositUnits)}
              onClick={() => setDepositInput(String(amt))}
              className={cn(
                "whitespace-nowrap rounded-full px-3 py-1 text-[12px] font-medium tabular-nums max-sm:px-0 max-sm:py-2 max-sm:text-[11px] transition-colors disabled:opacity-40",
                parsedDepositUnits === presetUnits
                  ? "bg-white text-[#0b0c0d]"
                  : "bg-surface-3 text-fg-secondary hover:bg-[#2d3036] hover:text-fg",
              )}
            >
              {amt} {selectedAssetDisplay}
            </button>
          );
        })}
      </div>

      {exceedsMaxDeposit && maxDepositUnits !== null && (
        <p role="alert" className="mt-3 text-center text-[12px] text-danger">
          The most you can deposit on {network === "mainnet" ? "Mainnet" : "Testnet"} is {formatMaxTwoDecimals(maxDepositUnits)}{" "}
          {selectedAssetDisplay}.
        </p>
      )}

      <div className="mt-5 flex justify-center">
        <button
          type="button"
          disabled={busy !== null || !parsedDepositUnits || exceedsMaxDeposit}
          onClick={() => void handleOpenChannel()}
          className={cn(primary, "min-w-[180px]")}
        >
          {busy === "open-channel" ? "Opening…" : "Open Channel"}
        </button>
      </div>

      {network === "testnet" && usesWallet && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[12px] text-fg-secondary">
          <button type="button" disabled={busy !== null} onClick={() => void handleClaimTestTokens()} className="underline-offset-2 hover:text-fg hover:underline">
            {busy === "faucet" ? "Claiming…" : "Get free Testnet XLM"}
          </button>
          <a href="https://faucet.circle.com/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:text-fg hover:underline">
            Testnet USDC from Circle <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}
    </>
  );

  const channelId = openedChannelInfo?.channelId ?? session?.channelId ?? "";
  const readyStep = (
    <>
      <div className="flex items-center gap-3">
        <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full", session?.commitmentSecret ? "bg-[var(--green-3)] text-success" : "bg-surface-3 text-fg")}>
          <Check className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[14px] font-semibold text-fg">
            {openedChannelInfo ? `${openedChannelInfo.depositDisplay} deposited` : (session?.walletName ?? "Connected")}
          </p>
          <a
            href={`https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/contract/${channelId}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-[12px] text-fg-secondary underline-offset-2 hover:text-fg hover:underline"
          >
            Channel {shortenAddress(channelId, 8, 6)} <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {session && !session.commitmentSecret && (
        <div className="mt-4 rounded-[14px] border border-line-subtle bg-well p-4">
          <UnlockChannel session={session} onUnlock={onSessionChange} />
        </div>
      )}
      {session?.commitmentSecret && network === "mainnet" && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line-subtle bg-well p-4">
          <p className="min-w-0 flex-1 basis-[220px] text-[12.5px] leading-relaxed text-fg-secondary">
            For safety, a reload clears the channel’s key from this site. Save its Agent Token to go on later.
          </p>
          <CopyChannelToken session={session} assetCode={channelAsset ?? selectedAssetDisplay} gatewayUrl={getGatewayUrl(network)} />
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={() => { onClose(); navigate("/app/playground"); }} className={primary}>
          Open Playground
        </button>
        <button type="button" onClick={() => { onClose(); navigate("/app/channels"); }} className={secondary}>
          Inspect Channel
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 text-[12px] font-medium text-fg-secondary">
        <button type="button" onClick={() => setChosenStep("connect")} className="hover:text-fg">
          {account ? "Use another wallet" : "Connect a wallet"}
        </button>
        <button type="button" onClick={() => { setChosenStep(null); onSessionChange(null); }} className="hover:text-danger">
          Disconnect
        </button>
      </div>
    </>
  );

  const content = { connect: connectStep, open: openStep, ready: readyStep }[step];
  const title = { connect: "Connect a wallet", open: "Open a payment channel", ready: session?.commitmentSecret ? "Your channel is ready" : "Your channel is locked" }[step];

  return (
    <div ref={overlayRef} className="fixed inset-0 z-50 overflow-y-auto" onClick={onClose}>
      <div aria-hidden className="fixed inset-0 bg-black/75 backdrop-blur-sm" />
      <div className="relative flex min-h-full items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wallet-sheet-title"
          className="w-full max-w-lg overflow-x-clip rounded-[20px] border border-line bg-surface p-6 shadow-card"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 text-[12px] font-medium text-muted">
                {step !== "ready" && (
                  <span aria-hidden className="flex gap-1">
                    {(["connect", "open"] as const).map((s) => (
                      <span key={s} className={cn("h-1.5 rounded-full transition-all duration-300", s === step ? "w-5 bg-white" : "w-1.5 bg-surface-3")} />
                    ))}
                  </span>
                )}
                {step === "connect" ? "Step 1 of 2 · " : step === "open" ? "Step 2 of 2 · " : ""}
                {network === "mainnet" ? "Mainnet" : "Testnet"}
              </p>
              <h2 id="wallet-sheet-title" className="mt-1.5 text-[20px] font-semibold tracking-[-0.02em] text-fg">{title}</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-8 w-8 items-center justify-center rounded-control border border-line-subtle bg-surface-2 text-muted transition-colors hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {error && (
            <div role="alert" className="mt-4 break-words rounded-control border border-[var(--red-7)] bg-[var(--red-3)]/70 px-3.5 py-2.5 text-[12px] leading-relaxed text-danger">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="mt-4 rounded-control border border-[var(--green-7)] bg-[var(--green-3)]/70 px-3.5 py-2.5 text-[12px] leading-relaxed text-success">
              {notice}
            </div>
          )}

          <MotionConfig reducedMotion="user" transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
            <motion.div initial={false} animate={{ height: stepHeight }} className="relative mt-4">
              <AnimatePresence initial={false} custom={direction} mode="popLayout">
                <motion.div
                  key={step}
                  ref={(el: HTMLDivElement | null) => {
                    if (el) setStepElement(el);
                  }}
                  custom={direction}
                  variants={SLIDE}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="w-full"
                >
                  {content}
                </motion.div>
              </AnimatePresence>
            </motion.div>
          </MotionConfig>
        </div>
      </div>
    </div>
  );
}
