import { CheckCircle2, ExternalLink, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { KpiCard } from "../../components/shell/KpiCard";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { MorphSelect, type MorphSelectOption } from "../../components/ui/MorphSelect";
import {
  type ChannelStatusResponse,
  fetchChannelStatus,
  fetchWalletChannels,
  formatUsdFromUnits,
  postChannelAction,
  shortenAddress,
} from "../../lib/gateway";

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
  const [actionBusy, setActionBusy] = useState<"settle" | "close" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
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

  // Fetch channels owned by the connected wallet whenever wallet or network changes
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
      opts.push({
        value: ch.channelId,
        label: shortenAddress(ch.channelId, 8, 6),
        provider: `${ch.status} · Deposited ${formatUsdFromUnits(ch.depositedUnits)}`,
        meta: `${formatUsdFromUnits(ch.balanceUnits)} left`,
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
    try {
      const res = await postChannelAction(
        status.channelId,
        action,
        gatewayUrl,
        session?.commitmentSecret,
      );
      const txHash = typeof res.txHash === "string" ? res.txHash : "";
      setMessage(
        `${action === "settle" ? "Incremental settlement" : "Cooperative close"} confirmed${txHash ? ` · tx ${txHash.slice(0, 14)}…` : ""}.`,
      );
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

  const network = status?.network ?? health?.network ?? activeNetwork;
  const assetLabel = network === "mainnet" ? "USDC on Mainnet" : "XLM on Testnet";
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
              className="rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
            >
              Connect Wallet
            </button>
          ) : (
            <button
              type="button"
              onClick={() => selectedChannelId && void inspect(selectedChannelId)}
              disabled={loading || !selectedChannelId}
              className="rounded-full border border-line bg-surface-2 px-4 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3 disabled:opacity-50"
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
            className="rounded-full border border-line bg-surface-2 px-3 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:text-fg"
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
              className="mt-4 rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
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
                className="rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#0b0c0d] transition-opacity hover:opacity-90"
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
              className="rounded-full border border-line bg-surface-2 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3 disabled:opacity-50"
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
          <div className="mt-4 flex items-start gap-2 rounded-control border border-[var(--green-7)] bg-[var(--green-3)]/70 p-3 text-[12px] text-success">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{message}</span>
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
              value={formatUsdFromUnits(status.depositedUnits)}
              hint={assetLabel}
            />
            <KpiCard
              label="Latest Committed"
              value={formatUsdFromUnits(status.latestCommittedUnits)}
              hint={`Settled: ${formatUsdFromUnits(status.withdrawnUnits)}`}
            />
            <KpiCard
              label="Remaining Balance"
              value={formatUsdFromUnits(status.balanceUnits)}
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
                className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-3 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:text-fg"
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
                className="rounded-full border border-line bg-surface-2 px-4 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3 disabled:opacity-50"
              >
                {actionBusy === "settle" ? "Settling…" : "Incremental Settle"}
              </button>
              <button
                type="button"
                disabled={actionBusy !== null || status.status === "CLOSED"}
                onClick={() => void handleAction("close")}
                className="rounded-full border border-[var(--red-7)] bg-[var(--red-3)]/70 px-4 py-1.5 text-[12px] font-medium text-danger transition-colors hover:bg-[var(--red-3)] disabled:opacity-50"
              >
                {actionBusy === "close" ? "Closing…" : "Cooperative Close"}
              </button>
            </div>

            <div className="mt-5 rounded-control border border-line-subtle bg-well p-3.5 text-[12px] text-fg-secondary">
              <p className="font-medium text-fg">Unilateral Dispute Exit (Non-Custodial)</p>
              <p className="mt-1 text-muted">
                If a gateway becomes unresponsive, execute unilateral exit directly against Stellar
                using your funder key:
              </p>
              <code className="mt-2 block break-all text-[11px] text-fg-secondary">
                pnpm run cli -- dispute --channel {status.channelId} --wait
              </code>
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
