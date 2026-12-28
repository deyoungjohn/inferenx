import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { Pagination } from "../../components/ui/Pagination";
import { isFirstVisit, isOnboardingDone } from "../../lib/onboarding";
import {
  type GatewayStatsResponse,
  fetchGatewayStats,
  formatAssetAmount,
  normalizeExplorerUrl,
  shortenAddress,
} from "../../lib/gateway";

const TX_PAGE_SIZE = 10;

export function OverviewPage() {
  const { health, gatewayUrl, session, activeNetwork, openWalletSheet, channelRevision } = useAppShell();
  const [stats, setStats] = useState<GatewayStatsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txPage, setTxPage] = useState(1);

  const scopeFunder = session?.funderPublicKey?.trim() || undefined;
  const scopeChannelId = !scopeFunder ? session?.channelId?.trim() || undefined : undefined;
  const hasConnectedIdentity = Boolean(scopeFunder || scopeChannelId);

  async function loadStats() {
    if (!hasConnectedIdentity) {
      setStats(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchGatewayStats(gatewayUrl, {
        from: scopeFunder,
        channelId: scopeChannelId,
      });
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
  }, [gatewayUrl, scopeFunder, scopeChannelId, channelRevision]);

  const totalTokens =
    stats?.totalTokensMetered ??
    (stats?.totalPromptTokens ?? 0) + (stats?.totalCompletionTokens ?? 0);
  const settledAssetEntries = Object.entries(stats?.totalSettledUnitsByAsset ?? {})
    .map(([code, units]) => [code === "NATIVE" ? "XLM" : code, units] as const)
    .filter(([, units]) => BigInt(units || "0") > 0n);
  const ACTION_LABELS: Record<string, string> = {
    open: "Open",
    top_up: "Top up",
    settle: "Settle",
    close: "Close",
    dispute: "Dispute",
  };
  const recentTxs = hasConnectedIdentity ? (stats?.recentTxs ?? []) : [];
  const totalTxPages = Math.max(1, Math.ceil(recentTxs.length / TX_PAGE_SIZE));
  const safeTxPage = Math.min(txPage, totalTxPages);
  const paginatedTxs = recentTxs.slice(
    (safeTxPage - 1) * TX_PAGE_SIZE,
    safeTxPage * TX_PAGE_SIZE,
  );

  // First-time visitors start with the setup guide. It opens by itself only once.
  if (isFirstVisit() && !session) return <Navigate to="/app/start" replace />;

  const isGatewayOffline = health !== null && health.status !== "ok";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        actions={
          <>
            {(isGatewayOffline || error) && (
              <Link
                to="/app/settings"
                className="inline-flex h-8 items-center gap-2 rounded-full bg-surface-3 px-3.5 text-[12px] font-medium text-warning transition-colors hover:bg-[#2d3036]"
              >
                <span className="h-2 w-2 rounded-full bg-warning" />
                Gateway offline
              </Link>
            )}
            <Link
              to="/app/playground"
              className="inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open Playground
            </Link>
          </>
        }
      />

      {!isOnboardingDone() && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-line-subtle bg-surface px-5 py-4">
          <div>
            <p className="text-[13.5px] font-semibold text-fg">Set up your first agent</p>
            <p className="mt-1 text-[12.5px] text-fg-secondary">
              Copy a command or a prompt, and see your agent make its first paid request.
            </p>
          </div>
          <Link
            to="/app/start"
            className="inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
          >
            Continue setup
          </Link>
        </div>
      )}

      {/* Borderless horizontal summary strip — strictly scoped to connected address/channel */}
      <div className="grid grid-cols-1 gap-6 border-b border-line-subtle pb-5 sm:grid-cols-3">
        <div>
          <p className="text-[12px] text-muted">Active channels</p>
          <p className="mt-1 text-[22px] font-semibold tabular-nums text-fg">
            {hasConnectedIdentity
              ? stats
                ? `${stats.activeChannels} / ${stats.totalChannels}`
                : "—"
              : "0 / 0"}
          </p>
        </div>
        <div>
          <p className="text-[12px] text-muted">Tokens metered</p>
          <p className="mt-1 text-[22px] font-semibold tabular-nums text-fg">
            {hasConnectedIdentity ? (stats ? totalTokens.toLocaleString() : "—") : "0"}
          </p>
        </div>
        <div>
          <p className="text-[12px] text-muted">Settled volume</p>
          <p className="mt-1 text-[22px] font-semibold tabular-nums text-fg">
            {hasConnectedIdentity && stats
              ? settledAssetEntries.length > 0
                ? settledAssetEntries
                    .map(([code, units]) => formatAssetAmount(units, code, activeNetwork))
                    .join(" · ")
                : formatAssetAmount("0", activeNetwork === "mainnet" ? "USDC" : "XLM", activeNetwork)
              : formatAssetAmount("0", activeNetwork === "mainnet" ? "USDC" : "XLM", activeNetwork)}
          </p>
        </div>
      </div>

      {/* Main 2-column content */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Connected wallet's on-chain channel activity */}
        <SectionCard
          className="lg:col-span-8"
          title="On-chain channel activity"
          action={
            <div className="flex items-center gap-3">
              {hasConnectedIdentity && (
                <button
                  type="button"
                  onClick={() => void loadStats()}
                  disabled={loading}
                  className="inline-flex h-7 items-center rounded-full bg-surface-3 px-3 text-[11.5px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
                >
                  {loading ? "Refreshing…" : "Refresh"}
                </button>
              )}
              <Link
                to="/app/channels"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-fg-secondary hover:text-fg hover:underline"
              >
                View channels <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          }
        >
          {!hasConnectedIdentity ? (
            <div className="flex flex-col items-start gap-3 py-4">
              <p className="text-[13px] leading-relaxed text-fg-secondary">
                Connect your Stellar wallet or attach a channel to view your on-chain transactions.
              </p>
              <button
                type="button"
                onClick={openWalletSheet}
                className="inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
              >
                Connect wallet
              </button>
            </div>
          ) : paginatedTxs.length === 0 ? (
            <div className="py-4">
              <p className="text-[13px] leading-relaxed text-fg-secondary">
                {loading
                  ? "Loading on-chain activity for your wallet…"
                  : "No on-chain transactions recorded for this wallet yet. Open, settle, or close a channel to see your activity here."}
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-line-subtle text-[12px] text-muted">
                      <th className="pb-2.5 pr-3 font-medium">Action</th>
                      <th className="pb-2.5 pr-3 font-medium">Channel</th>
                      <th className="pb-2.5 pr-3 font-medium">Amount</th>
                      <th className="pb-2.5 text-right font-medium">Transaction</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-subtle">
                    {paginatedTxs.map((tx) => {
                      const url = normalizeExplorerUrl(
                        tx.explorerUrl,
                        tx.txHash,
                        health?.network ?? activeNetwork,
                      );
                      return (
                        <tr
                          key={`${tx.txHash}-${tx.type}`}
                          onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                          className="group cursor-pointer transition-colors hover:bg-surface-2/60"
                        >
                          <td className="py-2.5 pr-3">
                            <span
                              className={
                                tx.type === "dispute"
                                  ? "font-medium text-warning"
                                  : "font-medium text-fg"
                              }
                            >
                              {ACTION_LABELS[tx.type] ?? tx.type}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums text-fg-secondary">
                            {shortenAddress(tx.channelId, 6, 5)}
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums text-fg">
                            {formatAssetAmount(
                              tx.amountUnits,
                              tx.assetCode,
                              health?.network ?? activeNetwork,
                            )}
                          </td>
                          <td className="py-2.5 text-right">
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 tabular-nums text-fg-secondary group-hover:text-fg"
                            >
                              {tx.txHash.slice(0, 10)}…
                              <ArrowUpRight className="h-3.5 w-3.5 text-muted group-hover:text-fg" />
                            </a>
                          </td>
                        </tr>
                      );
                    })}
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
            </>
          )}
        </SectionCard>

        {/* Active session — flat key-value list without nested bordered boxes */}
        <SectionCard className="lg:col-span-4" title="Active channel session">
          {session ? (
            <div className="space-y-4 text-[12.5px]">
              <dl className="divide-y divide-line-subtle">
                <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0">
                  <dt className="text-muted">Wallet</dt>
                  <dd className="font-medium text-fg">{session.walletName ?? session.mode}</dd>
                </div>
                {session.channelId && (
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-muted">Channel</dt>
                    <dd className="tabular-nums text-fg-secondary">
                      {shortenAddress(session.channelId, 6, 5)}
                    </dd>
                  </div>
                )}
                {session.funderPublicKey && (
                  <div className="flex items-center justify-between gap-3 py-2.5 last:pb-0">
                    <dt className="text-muted">Address</dt>
                    <dd className="tabular-nums text-fg-secondary">
                      {shortenAddress(session.funderPublicKey, 6, 5)}
                    </dd>
                  </div>
                )}
              </dl>
              <button
                type="button"
                onClick={openWalletSheet}
                className="inline-flex h-8 w-full items-center justify-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
              >
                Switch wallet
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p className="text-[13px] leading-relaxed text-fg-secondary">
                No channel attached yet. Connect a Stellar wallet or attach an existing channel to
                stream tokens in the Playground.
              </p>
              <button
                type="button"
                onClick={openWalletSheet}
                className="inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
              >
                Connect channel
              </button>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
