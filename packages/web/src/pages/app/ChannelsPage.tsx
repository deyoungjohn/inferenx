import { CheckCircle2, ExternalLink, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { KpiCard } from "../../components/shell/KpiCard";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import {
  type ChannelStatusResponse,
  fetchChannelStatus,
  formatStroops,
  postChannelAction,
} from "../../lib/gateway";

export function ChannelsPage() {
  const { gatewayUrl, session, health } = useAppShell();
  const [channelId, setChannelId] = useState(
    () =>
      session?.channelId ?? "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
  );
  const [status, setStatus] = useState<ChannelStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<"settle" | "close" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function inspect(id = channelId) {
    if (!id.trim()) return;
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const data = await fetchChannelStatus(id.trim(), gatewayUrl);
      setStatus(data);
    } catch (err) {
      setStatus(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (session?.channelId) {
      setChannelId(session.channelId);
      void inspect(session.channelId);
    }
  }, [session?.channelId]);

  async function handleAction(action: "settle" | "close") {
    if (!status) return;
    setActionBusy(action);
    setError(null);
    setMessage(null);
    try {
      const res = await postChannelAction(status.channelId, action, gatewayUrl);
      const txHash = typeof res.txHash === "string" ? res.txHash : "";
      setMessage(
        `${action === "settle" ? "Incremental settle()" : "Cooperative close()"} confirmed${txHash ? ` · tx ${txHash.slice(0, 14)}…` : ""}.`,
      );
      await inspect(status.channelId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionBusy(null);
    }
  }

  const network = status?.network ?? health?.network ?? "testnet";
  const explorerPrefix =
    network === "mainnet"
      ? "https://stellar.expert/explorer/public"
      : "https://stellar.expert/explorer/testnet";

  const deposited = BigInt(status?.depositedStroops ?? "0");
  const committed = BigInt(status?.latestCommittedStroops ?? "0");
  const pctUsed =
    deposited > 0n ? Math.min(100, Number((committed * 10000n) / deposited) / 100) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Soroban One-Way Channels"
        title="Channels"
        subtitle="Inspect on-chain channel reserves, cumulative commitments, incremental settlement, and unilateral exit safety."
      />

      {/* Search bar */}
      <SectionCard
        title="Inspect Channel Contract"
        subtitle="Query live channel state from the gateway and Soroban RPC."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void inspect();
          }}
          className="flex flex-col gap-3 sm:flex-row"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={channelId}
              onChange={(e) => setChannelId(e.target.value)}
              placeholder="Enter 56-character Soroban channel ID (C...)"
              className="w-full rounded-control border border-line bg-well py-2 pr-3 pl-9 font-mono text-[12px] text-fg placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Inspect
          </button>
        </form>

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-control border border-[var(--red-7)] bg-[var(--red-3)]/70 p-3 text-[12px] text-danger">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {message && (
          <div className="mt-3 flex items-start gap-2 rounded-control border border-[var(--green-7)] bg-[var(--green-3)]/70 p-3 text-[12px] text-success">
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
              tone={status.status === "OPEN" ? "success" : "warning"}
              hint={`Exit window: ${status.refundWaitingPeriodLedgers} ledgers`}
            />
            <KpiCard
              label="Deposited"
              value={`${formatStroops(status.depositedStroops)} XLM`}
              hint={`${status.depositedStroops} stroops`}
            />
            <KpiCard
              label="Latest Committed"
              value={`${status.latestCommittedStroops} stroops`}
              tone="accent"
              hint={`Withdrawn: ${status.withdrawnStroops} stroops`}
            />
            <KpiCard
              label="Remaining Balance"
              value={`${formatStroops(status.balanceStroops)} XLM`}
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
                className="inline-flex items-center gap-1 font-mono text-[12px] text-link hover:underline"
              >
                Stellar Explorer
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            }
          >
            {/* Usage bar */}
            <div className="mb-5">
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="text-fg-secondary">Channel Utilization</span>
                <span className="font-mono tabular-nums text-fg">{pctUsed.toFixed(4)}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-well">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{ width: `${Math.max(pctUsed, committed > 0n ? 1 : 0)}%` }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={actionBusy !== null || status.status !== "OPEN"}
                onClick={() => void handleAction("settle")}
                className="rounded-control border border-line bg-surface-2 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3 disabled:opacity-50"
              >
                {actionBusy === "settle" ? "Settling…" : "Incremental settle()"}
              </button>
              <button
                type="button"
                disabled={actionBusy !== null || status.status === "CLOSED"}
                onClick={() => void handleAction("close")}
                className="rounded-control border border-[var(--red-7)] bg-[var(--red-3)]/70 px-4 py-2 text-[12px] font-medium text-danger transition-colors hover:bg-[var(--red-3)] disabled:opacity-50"
              >
                {actionBusy === "close" ? "Closing…" : "Cooperative close()"}
              </button>
            </div>

            <div className="mt-5 rounded-control border border-line-subtle bg-well p-3.5 text-[12px] text-fg-secondary">
              <p className="font-semibold text-fg">Unilateral Dispute Exit (Non-Custodial)</p>
              <p className="mt-1">
                If a gateway becomes unresponsive, execute unilateral exit directly against Soroban
                using your funder key:
              </p>
              <code className="mt-2 block font-mono text-[11px] text-link">
                pnpm --filter @inferenx/cli run start -- dispute --channel {status.channelId} --wait
              </code>
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
