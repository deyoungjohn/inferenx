import { ArrowRight, ExternalLink, RefreshCw, Terminal, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { KpiCard } from "../../components/shell/KpiCard";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import {
  type GatewayStatsResponse,
  VERIFIED_TESTNET_TXS,
  fetchGatewayStats,
  formatStroops,
  shortenStellarAddress,
} from "../../lib/gateway";

export function OverviewPage() {
  const { health, gatewayUrl, session, openWalletSheet } = useAppShell();
  const [stats, setStats] = useState<GatewayStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
    void loadStats();
  }, [gatewayUrl]);

  const totalTokens =
    (stats?.totalPromptTokens ?? 0) + (stats?.totalCompletionTokens ?? 0);
  const settledXlm = stats?.totalSettledStroopsByAsset?.XLM ?? "0";
  const recentTxs =
    stats && stats.recentTxs.length > 0 ? stats.recentTxs : VERIFIED_TESTNET_TXS;
  const showingVerifiedFallback = !stats || stats.recentTxs.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`Stellar ${health?.network ?? "testnet"} · Gateway Overview`}
        title="Overview"
        subtitle="Live metering telemetry, active Soroban payment channels, and verifiable on-chain settlements."
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadStats()}
              className="inline-flex items-center gap-1.5 rounded-control border border-line bg-surface-2 px-3 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <Link
              to="/app/playground"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              <Terminal className="h-3.5 w-3.5" />
              Open Playground
            </Link>
          </>
        }
      />

      {/* Gateway connectivity notice if offline */}
      {error && (
        <div className="rounded-control border border-[var(--amber-7)] bg-[var(--amber-3)]/60 px-4 py-3 text-[12px] text-warning">
          Gateway unreachable at <code className="font-mono">{gatewayUrl}</code> ({error}). Start it
          locally with <code className="font-mono">pnpm --filter @inferenx/gateway run dev</code> or
          update the URL in{" "}
          <Link to="/app/settings" className="underline">
            Settings
          </Link>
          .
        </div>
      )}

      {/* 4 Temper KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Gateway Status"
          value={health?.status === "ok" ? "Online" : "Offline"}
          tone={health?.status === "ok" ? "success" : "warning"}
          hint={health ? `${health.protocol} · uptime ${health.uptimeSeconds}s` : gatewayUrl}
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
          value={stats ? `${formatStroops(settledXlm)} XLM` : "—"}
          tone="accent"
          hint={`${settledXlm} stroops on-chain`}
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
              ? "Showing verified Stellar Testnet lifecycle proofs (live gateway transactions will appear here automatically)."
              : "Live settlements, opens, top-ups, and closes recorded by this gateway."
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
                {recentTxs.map((tx) => (
                  <tr key={`${tx.txHash}-${tx.type}`} className="hover:bg-surface-2/40">
                    <td className="py-2.5 pr-3">
                      <span className="inline-flex rounded-control border border-line-subtle bg-surface-2 px-2 py-0.5 font-mono text-[11px] uppercase text-fg">
                        {tx.type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-fg-secondary">
                      {shortenStellarAddress(tx.channelId, 6, 5)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-fg">
                      {tx.amountStroops} stroops
                    </td>
                    <td className="py-2.5 text-right">
                      <a
                        href={tx.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-link hover:underline"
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
                  <p className="mt-1 break-all font-mono text-[11px] text-link">
                    {session.channelId}
                  </p>
                </div>
              )}
              {session.funderPublicKey && (
                <div className="rounded-control border border-line-subtle bg-well p-3">
                  <p className="text-[11px] uppercase tracking-[0.05em] text-muted">Funder Key</p>
                  <p className="mt-1 break-all font-mono text-[11px] text-fg-secondary">
                    {session.funderPublicKey}
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={openWalletSheet}
                className="w-full rounded-control border border-line bg-surface-2 px-3 py-2 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3"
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
                className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
              >
                <Wallet className="h-3.5 w-3.5" />
                Connect Channel
              </button>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
