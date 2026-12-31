import { encodeAgentToken } from "@inferenx/shared/agent-token";
import { Check, ExternalLink, KeyRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { SetupInstructions } from "../../components/setup/SetupInstructions";
import { Tabs } from "../../components/ui/Tabs";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { KpiCard } from "../../components/shell/KpiCard";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { MorphSelect, type MorphSelectOption } from "../../components/ui/MorphSelect";
import {
  type ChannelStatusResponse,
  disputeChannelInBrowser,
  fetchChannelStatus,
  fetchGatewayStats,
  fetchWalletChannels,
  formatAssetAmount,
  normalizeExplorerUrl,
  postChannelAction,
  shortenAddress,
} from "../../lib/gateway";
import { type MethodId, SETUP_METHODS } from "../../lib/setup";
import {
  extractWalletErrorMessage,
  isWalletUserCancellation,
  signWithChainWallet,
} from "../../lib/wallets";
import { useToasts } from "../../components/ui/Toasts";

function formatExitWindow(ledgers: number): string {
  const totalSeconds = Math.max(0, ledgers) * 5;
  if (totalSeconds >= 3600) {
    const hours = Math.round(totalSeconds / 3600);
    return `~${hours}h (${ledgers.toLocaleString()} ledgers)`;
  }
  if (totalSeconds >= 60) {
    const mins = Math.max(1, Math.round(totalSeconds / 60));
    return `~${mins}m (${ledgers.toLocaleString()} ledgers)`;
  }
  return `~${totalSeconds}s (${ledgers.toLocaleString()} ledgers)`;
}

const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** "OPEN" as "Open". */
const statusLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();

export function ChannelsPage() {
  const { gatewayUrl, session, health, activeNetwork, openWalletSheet, channelRevision, bumpChannelRevision } = useAppShell();
  const [searchParams, setSearchParams] = useSearchParams();
  const [walletChannels, setWalletChannels] = useState<ChannelStatusResponse[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState<string>(() => searchParams.get("channel") || session?.channelId || "");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [status, setStatus] = useState<ChannelStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [closing, setClosing] = useState<{ channelId: string; url: string } | null>(null);
  const closedCard = useRef<HTMLDivElement>(null);
  const [actionBusy, setActionBusy] = useState<"settle" | "close" | "close_start" | "refund" | null>(
    null,
  );
  const [copiedMode, setCopiedMode] = useState<"token" | null>(null);
  const [setupMethod, setSetupMethod] = useState<MethodId>("mcp");

  const canExportAgentToken = Boolean(
    status &&
      status.status === "OPEN" &&
      session?.commitmentSecret &&
      session.channelId === status.channelId,
  );

  async function handleCopyAgentToken(kind: "token") {
    if (!status || !session?.commitmentSecret) return;
    try {
      const token = encodeAgentToken({
        network,
        gatewayUrl,
        channelId: status.channelId,
        assetCode: status.assetCode || (network === "mainnet" ? "USDC" : "XLM"),
        commitmentSecret: session.commitmentSecret,
      });
      await navigator.clipboard.writeText(token);
      setCopiedMode(kind);
      window.setTimeout(() => setCopiedMode((prev) => (prev === kind ? null : prev)), 2500);
    } catch {
      toasts.fail("The Agent Token could not be copied.", "Allow this page to use the clipboard, then try again.");
    }
  }
  const toasts = useToasts();

  async function inspect(id: string) {
    const clean = id.trim();
    if (!clean) {
      setStatus(null);
      return;
    }
    setLoading(true);
    try {
      const data = await fetchChannelStatus(clean, gatewayUrl);
      setStatus(data);
    } catch (err) {
      setStatus(null);
      toasts.fail("The channel could not be loaded.", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadChannels() {
      if (!session?.funderPublicKey) {
        setWalletChannels([]);
        if (session?.channelId) {
          setSelectedChannelId(session.channelId);
          void inspect(session.channelId);
        } else {
          setSelectedChannelId("");
          setStatus(null);
        }
        return;
      }

      setLoadingList(true);
      try {
        const list = await fetchWalletChannels(session.funderPublicKey, gatewayUrl);
        if (cancelled) return;
        setWalletChannels(list);
        const preferred =
          (session.channelId && list.some((c) => c.channelId === session.channelId)
            ? session.channelId
            : list[0]?.channelId) ??
          session.channelId ??
          "";
        setSelectedChannelId(preferred);
        if (preferred) {
          void inspect(preferred);
        } else {
          setStatus(null);
        }
      } catch {
        if (!cancelled) toasts.fail("Your channels could not be loaded.", "The gateway did not answer. Press Refresh in a minute.");
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    }
    void loadChannels();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.funderPublicKey, session?.channelId, gatewayUrl, activeNetwork, channelRevision]);

  // The transaction that closed the channel, so that it can still be found after the message is gone.
  const closedId = status?.status === "CLOSED" ? status.channelId : null;
  useEffect(() => {
    if (!closedId) return;
    let cancelled = false;
    fetchGatewayStats(gatewayUrl, { channelId: closedId })
      .then(({ recentTxs }) => {
        const tx = recentTxs.find((t) => t.type === "close");
        if (tx && !cancelled) setClosing({ channelId: closedId, url: normalizeExplorerUrl(tx.explorerUrl, tx.txHash, activeNetwork) });
      })
      .catch(() => {
        // The contract link is still there.
      });
    return () => {
      cancelled = true;
    };
  }, [closedId, gatewayUrl, activeNetwork]);

  const channelOptions = useMemo<MorphSelectOption[]>(() => {
    const seen = new Set<string>();
    const opts: MorphSelectOption[] = [];
    for (const ch of walletChannels) {
      seen.add(ch.channelId);
      const assetTag = ch.assetCode === "NATIVE" ? "XLM" : (ch.assetCode ?? (ch.network === "testnet" ? "XLM" : "USDC"));
      opts.push({
        value: ch.channelId,
        label: shortenAddress(ch.channelId, 8, 6),
        provider: `${statusLabel(ch.status)} · ${assetTag} · Deposited ${formatAssetAmount(ch.depositedUnits, ch.assetCode, ch.network)}`,
        meta: ch.status === "CLOSED" ? undefined : `${formatAssetAmount(ch.balanceUnits, ch.assetCode, ch.network)} left`,
        badge: ch.status === "CLOSING" ? "Closing" : ch.status === "CLOSED" ? "Closed" : undefined,
      });
    }
    if (session?.channelId && !seen.has(session.channelId)) {
      opts.unshift({
        value: session.channelId,
        label: shortenAddress(session.channelId, 8, 6),
        provider: "Current session channel",
        badge: "Session",
      });
    }
    return opts;
  }, [walletChannels, session?.channelId]);

  async function handleAction(action: "settle" | "close") {
    if (!status) return;
    setActionBusy(action);
    try {
      const res = await postChannelAction(
        status.channelId,
        action,
        gatewayUrl,
        session?.commitmentSecret,
      );
      toasts.done(
        action === "settle" ? "Settled" : "Channel closed",
        action === "settle" ? "The gateway was paid for the answers so far. The channel stays open." : session?.mode === "ephemeral" ? "The bill is paid, and the rest is back in your test account." : "The bill is paid, and the rest is back in your wallet.",
        typeof res.txHash === "string" ? normalizeExplorerUrl(String(res.explorerUrl ?? ""), res.txHash, activeNetwork) : null,
      );
      await inspect(status.channelId);
      if (action === "close") closedCard.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      bumpChannelRevision();
      if (session?.funderPublicKey) {
        const refreshed = await fetchWalletChannels(session.funderPublicKey, gatewayUrl);
        setWalletChannels(refreshed);
      }
    } catch (err) {
      toasts.fail(action === "settle" ? "The channel could not be settled." : "The channel could not be closed.", err);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleDisputeAction(action: "close_start" | "refund") {
    if (!status) return;
    if (!session?.funderPublicKey) {
      openWalletSheet();
      return;
    }
    setActionBusy(action);
    try {
      const result = await disputeChannelInBrowser({
        action,
        channelId: status.channelId,
        network: status.network ?? activeNetwork,
        gatewayUrl,
        funderPublicKey: session.funderPublicKey,
        funderSecret: session.mode === "ephemeral" ? session.funderSecret : undefined,
        signTransaction: session.mode === "ephemeral" ? undefined : signWithChainWallet,
      });
      toasts.done(
        action === "close_start" ? "Exit started" : "Refund claimed",
        action === "close_start" ? "When the exit window is over, press Claim refund." : "The rest of the deposit is back in your wallet.",
        result.explorerUrl,
      );
      await inspect(status.channelId);
      bumpChannelRevision();
      if (session.funderPublicKey) {
        const refreshed = await fetchWalletChannels(session.funderPublicKey, gatewayUrl);
        setWalletChannels(refreshed);
      }
    } catch (err) {
      if (isWalletUserCancellation(err)) return;
      toasts.fail(action === "close_start" ? "The exit could not be started." : "The refund could not be claimed.", extractWalletErrorMessage(err));
    } finally {
      setActionBusy(null);
    }
  }

  const network = status?.network ?? health?.network ?? activeNetwork;
  const assetDisplay =
    status?.assetCode === "NATIVE"
      ? "XLM"
      : status?.assetCode || (network === "mainnet" ? "USDC" : "XLM");
  const closed = status?.status === "CLOSED";
  const deposited = BigInt(status?.depositedUnits || "0");
  // What the gateway has earned. After closing, it is what the contract paid out.
  const paidOut = BigInt(status?.withdrawnUnits || "0");
  const billed = closed ? paidOut : max(BigInt(status?.billedUnits || "0"), paidOut);
  const left = max(deposited - billed, 0n);
  const amount = (units: bigint) => formatAssetAmount(units, status?.assetCode, network);
  const assetLabel = `${assetDisplay} on ${network === "mainnet" ? "Mainnet" : "Testnet"}`;
  const explorerPrefix =
    network === "mainnet"
      ? "https://stellar.expert/explorer/public"
      : "https://stellar.expert/explorer/testnet";

  return (
    <div className="space-y-6">
      <PageHeader
                title="Channels"
                action={
          !session?.funderPublicKey ? (
            <button
              type="button"
              onClick={openWalletSheet}
              className="btn rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
            >
              Connect Wallet
            </button>
          ) : (
            <button
              type="button"
              onClick={() => selectedChannelId && void inspect(selectedChannelId)}
              disabled={loading || !selectedChannelId}
              className="btn rounded-full bg-surface-3 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          )
        }
      />

      {/* Wallet Channel Selector */}
      <SectionCard
        title="Your Payment Channels"
        subtitle={
          session?.funderPublicKey
            ? `Channels owned by ${shortenAddress(session.funderPublicKey, 6, 4)} on Stellar ${network === "mainnet" ? "Mainnet" : "Testnet"}.`
            : "Connect a wallet to load your onchain payment channels automatically."
        }
        action={
          <button
            type="button"
            onClick={() => setManualOpen((v) => !v)}
            className="btn rounded-full bg-surface-3 px-3.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
          >
            {manualOpen ? "Hide manual lookup" : "Lookup by ID"}
          </button>
        }
      >
        {!session?.funderPublicKey && channelOptions.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <p className="text-[13px] font-medium text-fg">No wallet connected</p>
            <p className="mt-1 max-w-sm text-[12px] text-muted">
              Connect your Stellar wallet to automatically list and manage your active payment channels.
            </p>
            <button
              type="button"
              onClick={openWalletSheet}
              className="btn mt-4 rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
            >
              Connect Wallet
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <MorphSelect
                options={channelOptions}
                value={selectedChannelId}
                onChange={(nextId) => {
                  setSelectedChannelId(nextId);
                  const params = new URLSearchParams(searchParams);
                  if (nextId) params.set("channel", nextId);
                  else params.delete("channel");
                  setSearchParams(params, { replace: true });
                  void inspect(nextId);
                }}
                placeholder={
                  loadingList
                    ? "Loading wallet channels…"
                    : channelOptions.length === 0
                      ? "No channels found for this wallet"
                      : "Select a payment channel"
                }
                emptyLabel={
                  loadingList
                    ? "Loading wallet channels…"
                    : "No channels registered for this wallet yet"
                }
              />
            </div>
            {channelOptions.length === 0 && !loadingList && (
              <button
                type="button"
                onClick={openWalletSheet}
                className="btn rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
              >
                Open Channel
              </button>
            )}
          </div>
        )}

        {manualOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = manualInput.trim();
              if (!clean) return;
              setSelectedChannelId(clean);
              void inspect(clean);
            }}
            className="mt-4 flex flex-col gap-2.5 border-t border-line-subtle pt-4 sm:flex-row"
          >
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Paste any 56-character channel contract ID (C...)"
              className="flex-1 rounded-control border border-field bg-well px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-fg focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !manualInput.trim()}
              className="btn rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading ? "Inspecting…" : "Inspect"}
            </button>
          </form>
        )}

      </SectionCard>

      {status && (
        <>
          {closed && (
            <div ref={closedCard} className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-line-subtle bg-surface p-5">
              <div className="flex min-w-0 flex-1 basis-[280px] items-start gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--green-3)] text-success">
                  <Check className="h-3.5 w-3.5" />
                </span>
                <div>
                  <p className="text-[15px] font-semibold text-fg">This channel is closed</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-fg-secondary">
                    Of {amount(deposited)}, the gateway got <strong className="font-semibold tabular-nums text-fg">{amount(billed)}</strong> for{" "}
                    {status.tokensMetered.toLocaleString("en-US")} tokens, and{" "}
                    <strong className="font-semibold tabular-nums text-fg">{amount(left)}</strong> went back to{" "}
                    {session?.mode === "ephemeral" && session.funderPublicKey === status.from ? "your test account" : shortenAddress(status.from, 5, 4)}.
                  </p>
                </div>
              </div>
              <a
                href={closing?.channelId === status.channelId ? closing.url : `${explorerPrefix}/contract/${status.channelId}`}
                target="_blank"
                rel="noreferrer"
                className="btn inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
              >
                {closing?.channelId === status.channelId ? "View the transaction" : "View on Stellar"}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
          {/* On a phone the four figures would push the buttons out of sight, so they come second. */}
          <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 max-sm:order-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="State"
              value={statusLabel(status.status)}
              tone={
                status.status === "OPEN"
                  ? "success"
                  : status.status === "CLOSING"
                    ? "warning"
                    : "default"
              }
              hint={closed ? "Nothing more can be spent" : `Refund without the gateway: ${formatExitWindow(status.refundWaitingPeriodLedgers).replace(/ \(.*/, "")}`}
            />
            <KpiCard
              label="Deposited"
              value={formatAssetAmount(status.depositedUnits, status.assetCode, network)}
              hint={assetLabel}
            />
            <KpiCard
              label={closed ? "Paid" : "Used so far"}
              value={amount(billed)}
              hint={`${status.tokensMetered.toLocaleString("en-US")} tokens`}
            />
            <KpiCard
              label={closed ? "Returned" : "Left"}
              value={amount(left)}
              hint={closed ? "To the account that opened it" : "Comes back when you close"}
            />
          </div>

          {!closed && (
          <SectionCard
            title="Close or settle"
            subtitle="Closing pays the bill and returns the rest, in one transaction. Settling pays the gateway so far, and the channel stays open."
            action={
              <a
                href={`${explorerPrefix}/contract/${status.channelId}`}
                target="_blank"
                rel="noreferrer"
                className="btn inline-flex items-center gap-1 rounded-full bg-surface-3 px-3.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
              >
                Stellar Expert
                <ExternalLink className="h-3 w-3" />
              </a>
            }
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={actionBusy !== null || status.status === "CLOSED"}
                onClick={() => void handleAction("close")}
                className="btn inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {actionBusy === "close" ? "Closing…" : "Close channel"}
              </button>
              <button
                type="button"
                disabled={
                  actionBusy !== null ||
                  status.status !== "OPEN" ||
                  BigInt(status.latestCommittedUnits || "0") <= BigInt(status.withdrawnUnits || "0")
                }
                title={
                  BigInt(status.latestCommittedUnits || "0") <= BigInt(status.withdrawnUnits || "0")
                    ? "No unsettled balance available to settle yet"
                    : undefined
                }
                onClick={() => void handleAction("settle")}
                className="btn inline-flex h-8 items-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
              >
                {actionBusy === "settle" ? "Settling…" : "Settle now"}
              </button>
              <button
                type="button"
                disabled={!canExportAgentToken}
                title={
                  canExportAgentToken
                    ? "Copy a scoped Agent Token (channelId + commitment key) for CLI, local proxy, or GitHub Actions"
                    : "Available for open channels created or attached with a commitment secret in this session"
                }
                onClick={() => void handleCopyAgentToken("token")}
                className="btn inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-40"
              >
                {copiedMode === "token" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-success" />
                    Copied Agent Token
                  </>
                ) : (
                  <>
                    <KeyRound className="h-3.5 w-3.5" />
                    Copy Agent Token
                  </>
                )}
              </button>
            </div>

            {/* Collapsible Emergency Exit (auto-open when a dispute is active) */}
            <details
              open={status.status === "CLOSING" && status.closeEffectiveAtLedger !== null}
              className="mt-5 border-t border-line-subtle pt-4 text-[12px] text-fg-secondary"
            >
              <summary className="cursor-pointer font-medium text-fg-secondary hover:text-fg">
                Advanced: Emergency exit
              </summary>
              <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-muted">
                    If the gateway becomes unresponsive, sign directly against the Stellar contract
                    from your wallet and claim your remaining balance after the{" "}
                    {formatExitWindow(status.refundWaitingPeriodLedgers)} exit window.
                  </p>
                  {status.status === "CLOSING" && status.closeEffectiveAtLedger !== null && (
                    <p className="mt-1.5 text-[11.5px] text-warning">
                      Dispute active — refund unlocks at ledger{" "}
                      {status.closeEffectiveAtLedger.toLocaleString()}.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={actionBusy !== null || status.status !== "OPEN"}
                    onClick={() => void handleDisputeAction("close_start")}
                    className="btn inline-flex h-8 items-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
                  >
                    {actionBusy === "close_start" ? "Starting exit…" : "Start dispute exit"}
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy !== null || status.status !== "CLOSING"}
                    onClick={() => void handleDisputeAction("refund")}
                    className="btn inline-flex h-8 items-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-40"
                  >
                    {actionBusy === "refund" ? "Claiming refund…" : "Claim refund"}
                  </button>
                </div>
              </div>
            </details>
          </SectionCard>
          )}
          </div>

          {status.status === "OPEN" && (
            <SectionCard
              title="Use this channel"
              subtitle="Commands for your agent. Their key can spend only what is in this channel."
            >
              {canExportAgentToken && session?.commitmentSecret ? (
                <div className="space-y-5">
                  <Tabs
                    label="Connection method"
                    options={SETUP_METHODS.map(({ id, label }) => ({ id, label }))}
                    value={setupMethod}
                    onChange={setSetupMethod}
                  />
                  <SetupInstructions
                    method={setupMethod}
                    context={{
                      network,
                      gatewayUrl,
                      channel: {
                        channelId: status.channelId,
                        commitmentSecret: session.commitmentSecret,
                        assetCode: status.assetCode || (network === "mainnet" ? "USDC" : "XLM"),
                      },
                    }}
                  />
                </div>
              ) : (
                <p className="text-[13px] leading-relaxed text-fg-secondary">
                  This browser session does not hold the channel&apos;s spending key. Attach the channel with its
                  key in the wallet panel, or open a new one there.
                </p>
              )}
            </SectionCard>
          )}
        </>
      )}
    </div>
  );
}
