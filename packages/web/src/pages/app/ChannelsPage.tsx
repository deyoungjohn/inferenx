import { CheckCircle2, ExternalLink, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { KpiCard } from "../../components/shell/KpiCard";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { MorphSelect, type MorphSelectOption } from "../../components/ui/MorphSelect";
import {
  type ChannelStatusResponse,
  disputeChannelInBrowser,
  fetchChannelStatus,
  fetchWalletChannels,
  formatAssetAmount,
  postChannelAction,
  shortenAddress,
} from "../../lib/gateway";
import {
  extractWalletErrorMessage,
  isWalletUserCancellation,
  signWithChainWallet,
} from "../../lib/wallets";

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
  return `${ledgers.toLocaleString()} ledgers`;
}

export function ChannelsPage() {
  const { gatewayUrl, session, health, activeNetwork, openWalletSheet } = useAppShell();
  const [walletChannels, setWalletChannels] = useState<ChannelStatusResponse[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState<string>(() => session?.channelId ?? "");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [status, setStatus] = useState<ChannelStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<"settle" | "close" | "close_start" | "refund" | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [lastTxUrl, setLastTxUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function inspect(id: string) {
    const clean = id.trim();
    if (!clean) {
      setStatus(null);
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    setLastTxUrl(null);
    try {
      const data = await fetchChannelStatus(clean, gatewayUrl);
      setStatus(data);
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : String(err));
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
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    }
    void loadChannels();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.funderPublicKey, session?.channelId, gatewayUrl, activeNetwork]);

  const channelOptions = useMemo<MorphSelectOption[]>(() => {
    const seen = new Set<string>();
    const opts: MorphSelectOption[] = [];
    for (const ch of walletChannels) {
      seen.add(ch.channelId);
      const assetTag = ch.assetCode === "NATIVE" ? "XLM" : (ch.assetCode ?? (ch.network === "testnet" ? "XLM" : "USDC"));
      opts.push({
        value: ch.channelId,
        label: shortenAddress(ch.channelId, 8, 6),
        provider: `${ch.status} · ${assetTag} · Deposited ${formatAssetAmount(ch.depositedUnits, ch.assetCode, ch.network)}`,
        meta: `${formatAssetAmount(ch.balanceUnits, ch.assetCode, ch.network)} left`,
        badge: ch.status === "OPEN" ? "Active" : undefined,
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
    setError(null);
    setMessage(null);
    setLastTxUrl(null);
    try {
      const res = await postChannelAction(
        status.channelId,
        action,
        gatewayUrl,
        session?.commitmentSecret,
      );
      const txHash = typeof res.txHash === "string" ? res.txHash : "";
      const explorerUrl = typeof res.explorerUrl === "string" ? res.explorerUrl : null;
      setMessage(
        `${action === "settle" ? "Incremental settlement" : "Cooperative close"} confirmed${txHash ? ` · tx ${txHash.slice(0, 14)}…` : ""}.`,
      );
      setLastTxUrl(explorerUrl);
      await inspect(status.channelId);
      if (session?.funderPublicKey) {
        const refreshed = await fetchWalletChannels(session.funderPublicKey, gatewayUrl);
        setWalletChannels(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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
    setError(null);
    setMessage(null);
    setLastTxUrl(null);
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
      setMessage(
        action === "close_start"
          ? `Unilateral dispute exit started on-chain (tx ${result.txHash.slice(0, 14)}…). Once the exit window elapses, click Claim Refund.`
          : `Unilateral refund claimed on-chain (tx ${result.txHash.slice(0, 14)}…). Remaining balance returned to your wallet.`,
      );
      setLastTxUrl(result.explorerUrl);
      await inspect(status.channelId);
      if (session.funderPublicKey) {
        const refreshed = await fetchWalletChannels(session.funderPublicKey, gatewayUrl);
        setWalletChannels(refreshed);
      }
    } catch (err) {
      if (isWalletUserCancellation(err)) return;
      setError(extractWalletErrorMessage(err));
    } finally {
      setActionBusy(null);
    }
  }

  const network = status?.network ?? health?.network ?? activeNetwork;
  const assetDisplay =
    status?.assetCode === "NATIVE"
      ? "XLM"
      : status?.assetCode || (network === "mainnet" ? "USDC" : "XLM");
  const assetLabel = `${assetDisplay} on ${network === "mainnet" ? "Mainnet" : "Testnet"}`;
  const explorerPrefix =
    network === "mainnet"
      ? "https://stellar.expert/explorer/public"
      : "https://stellar.expert/explorer/testnet";

  const deposited = BigInt(status?.depositedUnits ?? "0");
  const committed = BigInt(status?.latestCommittedUnits ?? "0");
  const pctUsed =
    deposited > 0n ? Math.min(100, Number((committed * 10000n) / deposited) / 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="One-Way Payment Channels"
        title="Channels"
        subtitle="Inspect on-chain channel reserves, cumulative commitments, incremental settlement, and unilateral exit safety."
        action={
          !session?.funderPublicKey ? (
            <button
              type="button"
              onClick={openWalletSheet}
              className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
            >
              Connect Wallet
            </button>
          ) : (
            <button
              type="button"
              onClick={() => selectedChannelId && void inspect(selectedChannelId)}
              disabled={loading || !selectedChannelId}
              className="rounded-full bg-surface-3 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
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
            : "Connect a wallet to load your on-chain payment channels automatically."
        }
        action={
          <button
            type="button"
            onClick={() => setManualOpen((v) => !v)}
            className="rounded-full bg-surface-3 px-3.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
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
              className="mt-4 rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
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
                className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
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
              className="flex-1 rounded-control border border-line bg-well px-3 py-2 text-[12px] text-fg placeholder:text-muted focus:border-fg focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !manualInput.trim()}
              className="rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {loading ? "Inspecting…" : "Inspect"}
            </button>
          </form>
        )}

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-control border border-[var(--red-7)] bg-[var(--red-3)]/70 p-3 text-[12px] text-danger">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {message && (
          <div className="mt-4 flex items-start justify-between gap-3 rounded-control border border-[var(--green-7)] bg-[var(--green-3)]/70 p-3 text-[12px] text-success">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{message}</span>
            </div>
            {lastTxUrl && (
              <a
                href={lastTxUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 underline"
              >
                View Tx
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
      </SectionCard>

      {status && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="State"
              value={status.status}
              tone={
                status.status === "OPEN"
                  ? "success"
                  : status.status === "CLOSING"
                    ? "warning"
                    : "default"
              }
              hint={`Exit window: ${formatExitWindow(status.refundWaitingPeriodLedgers)}`}
            />
            <KpiCard
              label="Deposited"
              value={formatAssetAmount(status.depositedUnits, status.assetCode, network)}
              hint={assetLabel}
            />
            <KpiCard
              label="Latest Committed"
              value={formatAssetAmount(status.latestCommittedUnits, status.assetCode, network)}
              hint={`Settled: ${formatAssetAmount(status.withdrawnUnits, status.assetCode, network)}`}
            />
            <KpiCard
              label="Remaining Balance"
              value={formatAssetAmount(status.balanceUnits, status.assetCode, network)}
              hint={`${status.tokensMetered.toLocaleString()} tokens metered`}
            />
          </div>

          <SectionCard
            title="Channel Lifecycle Controls"
            subtitle="Settle accrued commitments on-chain while keeping the channel open, or cooperatively close to refund unspent funds."
            action={
              <a
                href={`${explorerPrefix}/contract/${status.channelId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-3.5 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
              >
                Stellar Expert
                <ExternalLink className="h-3 w-3" />
              </a>
            }
          >
            {/* Usage bar (strictly monochrome white on dark track, capped at 0.00%) */}
            <div className="mb-5">
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="text-fg-secondary">Channel Utilization</span>
                <span className="tabular-nums text-fg">{pctUsed.toFixed(2)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full bg-white transition-all"
                  style={{ width: `${Math.max(pctUsed, committed > 0n ? 1 : 0)}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={actionBusy !== null || status.status !== "OPEN"}
                onClick={() => void handleAction("settle")}
                className="rounded-full bg-surface-3 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
              >
                {actionBusy === "settle" ? "Settling…" : "Incremental Settle"}
              </button>
              <button
                type="button"
                disabled={actionBusy !== null || status.status === "CLOSED"}
                onClick={() => void handleAction("close")}
                className="rounded-full bg-[var(--red-3)] px-4 py-2 text-[12px] font-medium text-danger transition-colors hover:bg-[#4e1821] disabled:opacity-50"
              >
                {actionBusy === "close" ? "Closing…" : "Cooperative Close"}
              </button>
            </div>

            {/* Browser-Native Unilateral Dispute Exit (no CLI required) */}
            <div className="mt-5 rounded-control border border-line-subtle bg-well p-4 text-[12px] text-fg-secondary">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-fg">Unilateral Dispute Exit (Non-Custodial)</p>
                  <p className="mt-1 text-muted">
                    If the gateway becomes unresponsive, sign directly against the Stellar contract
                    from your wallet: start the exit timer, then claim your remaining balance after
                    the waiting window elapses.
                  </p>
                  {status.closeEffectiveAtLedger !== null && (
                    <p className="mt-1.5 text-[11px] text-warning">
                      Dispute active · Refund unlocks at ledger{" "}
                      {status.closeEffectiveAtLedger.toLocaleString()}.
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={actionBusy !== null || status.status !== "OPEN"}
                    onClick={() => void handleDisputeAction("close_start")}
                    className="rounded-full bg-surface-3 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
                  >
                    {actionBusy === "close_start" ? "Starting Exit…" : "Start Dispute Exit"}
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy !== null || status.status !== "CLOSING"}
                    onClick={() => void handleDisputeAction("refund")}
                    className="rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90 disabled:opacity-40"
                  >
                    {actionBusy === "refund" ? "Claiming Refund…" : "Claim Refund"}
                  </button>
                </div>
              </div>
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
