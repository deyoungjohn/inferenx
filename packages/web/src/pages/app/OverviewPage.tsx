import { ArrowRight, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { KpiCard } from "../../components/shell/KpiCard";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { Pagination } from "../../components/ui/Pagination";
import {
  type GatewayStatsResponse,
  VERIFIED_TESTNET_TXS,
  fetchGatewayStats,
  formatAssetAmount,
  formatUsdFromUnits,
  normalizeExplorerUrl,
  shortenAddress,
} from "../../lib/gateway";

const TX_PAGE_SIZE = 10;

export function OverviewPage() {
  const { health, gatewayUrl, session, activeNetwork, openWalletSheet } = useAppShell();
  const [stats, setStats] = useState<GatewayStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [txPage, setTxPage] = useState(1);

  async function loadStats() {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchGatewayStats(gatewayUrl);
      setStats(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setTxPage(1);
    void loadStats();
  }, [gatewayUrl]);

  const totalTokens =
    (stats?.totalPromptTokens ?? 0) + (stats?.totalCompletionTokens ?? 0);
  const totalSettledUnits = Object.values(stats?.totalSettledUnitsByAsset ?? {}).reduce(
    (sum, v) => sum + BigInt(v || "0"),
    0n,
  );
  const ACTION_LABELS: Record<string, string> = {
    open: "Open",
    top_up: "Top Up",
    settle: "Settle",
    close: "Close",
    dispute: "Dispute",
  };
  const recentTxs =
    stats && stats.recentTxs.length > 0 ? stats.recentTxs : VERIFIED_TESTNET_TXS;
  const showingVerifiedFallback = !stats || stats.recentTxs.length === 0;
  const totalTxPages = Math.max(1, Math.ceil(recentTxs.length / TX_PAGE_SIZE));
  const safeTxPage = Math.min(txPage, totalTxPages);
  const paginatedTxs = recentTxs.slice(
    (safeTxPage - 1) * TX_PAGE_SIZE,
    safeTxPage * TX_PAGE_SIZE,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`Stellar ${health?.network ?? activeNetwork} · Gateway Overview`}
        title="Overview"
        subtitle="Live metering telemetry, active Soroban payment channels, and verifiable on-chain settlements."
        actions={
          <>
            <Link
              to="/app/settings"
              className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-well px-3 py-1.5 text-[12px] font-medium text-fg-secondary transition-colors hover:border-line hover:text-fg"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.status === "ok" ? "bg-success" : "bg-warning"
                }`}
              />
              {health?.status === "ok" ? "Gateway Online" : "Verified Testnet Telemetry"}
            </Link>
            <button
              type="button"
              onClick={() => void loadStats()}
              className="inline-flex items-center rounded-full bg-surface-3 px-4 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            <Link
              to="/app/playground"
              className="inline-flex items-center rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open Playground
            </Link>
          </>
        }
      />

      {/* 4 Temper KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Gateway Status"
          value={health?.status === "ok" ? "Online" : "Offline"}
          tone={health?.status === "ok" ? "success" : "warning"}
          hint={health ? `${health.protocol} · uptime ${health.uptimeSeconds}s` : error ? `Configure in Settings (${gatewayUrl})` : gatewayUrl}
        />
        <KpiCard
          label="Active Channels"
          value={stats ? `${stats.activeChannels} / ${stats.totalChannels}` : "—"}
          hint="Open Soroban one-way channels"
        />
        <KpiCard
          label="Tokens Metered"
          value={stats ? totalTokens.toLocaleString() : "—"}
          hint={
            stats
              ? `${stats.totalPromptTokens.toLocaleString()} in · ${stats.totalCompletionTokens.toLocaleString()} out`
              : "Prompt + completion tokens"
          }
        />
        <KpiCard
          label="Settled Volume"
          value={stats ? formatUsdFromUnits(totalSettledUnits) : "$0.00"}
          tone="accent"
          hint="Settled on-chain" 
        />
      </div>

      {/* Main 2-column content */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Recent on-chain settlements */}
        <SectionCard
          className="lg:col-span-8"
          title="On-Chain Channel Activity"
          subtitle={
            showingVerifiedFallback
              ? "Verified Testnet proofs (live gateway txs appear automatically)."
              : "Live settlements, opens, top-ups, and closes."
          }
          action={
            <Link
              to="/app/channels"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-link hover:underline"
            >
              Inspect channels <ArrowRight className="h-3 w-3" />
            </Link>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-line-subtle text-[11px] uppercase tracking-[0.05em] text-muted">
                  <th className="pb-2.5 pr-3 font-medium">Action</th>
                  <th className="pb-2.5 pr-3 font-medium">Channel</th>
                  <th className="pb-2.5 pr-3 font-medium">Amount</th>
                  <th className="pb-2.5 text-right font-medium">Transaction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {paginatedTxs.map((tx) => (
                  <tr key={`${tx.txHash}-${tx.type}`} className="hover:bg-surface-2/40">
                    <td className="py-2.5 pr-3">
                      <span className="inline-flex rounded-[6px] border border-line-subtle bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg">
                        {ACTION_LABELS[tx.type] ?? tx.type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-fg-secondary">
                      {shortenAddress(tx.channelId, 6, 5)}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-fg">
                      {formatAssetAmount(tx.amountUnits, tx.assetCode, health?.network ?? activeNetwork)}
                    </td>
                    <td className="py-2.5 text-right">
                      <a
                        href={normalizeExplorerUrl(tx.explorerUrl, tx.txHash, health?.network ?? activeNetwork)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-link hover:underline"
                      >
                        {tx.txHash.slice(0, 10)}…
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalTxPages > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-4">
              <p className="text-[12px] tabular-nums text-muted">
                Showing {(safeTxPage - 1) * TX_PAGE_SIZE + 1}–
                {Math.min(safeTxPage * TX_PAGE_SIZE, recentTxs.length)} of {recentTxs.length} transactions
              </p>
              <Pagination
                totalPages={totalTxPages}
                page={safeTxPage}
                onPageChange={setTxPage}
              />
            </div>
          )}
        </SectionCard>

        {/* Active session + quick actions */}
        <SectionCard
          className="lg:col-span-4"
          title="Active Channel Session"
          subtitle="Connect a wallet, fund a Testnet keypair, or attach a CLI channel."
        >
          {session ? (
            <div className="space-y-3 text-[12px]">
              <div className="rounded-control border border-line-subtle bg-well p-3">
                <p className="text-[11px] uppercase tracking-[0.05em] text-muted">Session Mode</p>
                <p className="mt-1 font-medium text-fg">{session.walletName ?? session.mode}</p>
              </div>
              {session.channelId && (
                <div className="rounded-control border border-line-subtle bg-well p-3">
                  <p className="text-[11px] uppercase tracking-[0.05em] text-muted">Channel ID</p>
                  <p className="mt-1 break-all text-[11px] text-link">
                    {session.channelId}
                  </p>
                </div>
              )}
              {session.funderPublicKey && (
                <div className="rounded-control border border-line-subtle bg-well p-3">
                  <p className="text-[11px] uppercase tracking-[0.05em] text-muted">Funder Key</p>
                  <p className="mt-1 break-all text-[11px] text-fg-secondary">
                    {session.funderPublicKey}
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={openWalletSheet}
                className="w-full rounded-full bg-surface-3 px-4 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
              >
                Manage Session
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p className="text-[13px] leading-relaxed text-fg-secondary">
                No channel attached yet. Attach an existing CLI channel or generate a 1-click
                Testnet keypair to stream paid tokens in the Playground.
              </p>
              <button
                type="button"
                onClick={openWalletSheet}
                className="inline-flex items-center rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
              >
                Connect Channel
              </button>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
