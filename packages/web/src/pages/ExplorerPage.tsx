import { ArrowUpRight, ExternalLink, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { InferenxLogo } from "../components/brand/InferenxLogo";
import { AssetAmounts } from "../components/explorer/AssetAmounts";
import { X402Payments } from "../components/explorer/X402Payments";
import { TabPanel, Tabs } from "../components/ui/Tabs";
import { Pagination } from "../components/ui/Pagination";
import {
  type GatewayStatsResponse,
  type NetworkMode,
  VERIFIED_MAINNET_FACTORY,
  VERIFIED_TESTNET_FACTORY,
  fetchGatewayStats,
  formatAssetAmount,
  getGatewayUrl,
  normalizeExplorerUrl,
  shortenAddress,
} from "../lib/gateway";
import { useToasts } from "../components/ui/Toasts";

const TX_PAGE_SIZE = 10;
const ACTION_FILTERS = ["all", "open", "settle", "close", "dispute"] as const;
type ActionFilter = (typeof ACTION_FILTERS)[number];

const ACTION_LABELS: Record<string, string> = {
  all: "All",
  open: "Open",
  top_up: "Top up",
  settle: "Settle",
  close: "Close",
  dispute: "Dispute",
};

export function ExplorerPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const netParam = searchParams.get("network") === "testnet" ? "testnet" : "mainnet";
  const actionParam = (searchParams.get("action") ?? "all") as ActionFilter;
  const actionFilter: ActionFilter = ACTION_FILTERS.includes(actionParam) ? actionParam : "all";
  const view = searchParams.get("view") === "x402" ? "x402" : "channels";
  const query = searchParams.get("q") ?? "";
  const pageParam = Number(searchParams.get("page") ?? "1");
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.floor(pageParam) : 1;

  const [network, setNetwork] = useState<NetworkMode>(netParam);
  const [stats, setStats] = useState<GatewayStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const toasts = useToasts();

  useEffect(() => {
    setNetwork(netParam);
  }, [netParam]);

  function updateParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next, { replace: true });
  }

  async function load(targetNet: NetworkMode) {
    setLoading(true);
    try {
      const data = await fetchGatewayStats(getGatewayUrl(targetNet));
      setStats(data);
    } catch (err) {
      toasts.fail("The figures could not be loaded.", err, { label: "Try again", onClick: () => void load(targetNet) });
      setStats(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(network);
  }, [network]);

  const filteredTxs = useMemo(() => {
    const list = stats?.recentTxs ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((tx) => {
      if (actionFilter !== "all" && tx.type !== actionFilter) return false;
      if (!q) return true;
      return (
        tx.channelId.toLowerCase().includes(q) ||
        tx.txHash.toLowerCase().includes(q) ||
        tx.assetCode.toLowerCase().includes(q) ||
        tx.type.toLowerCase().includes(q)
      );
    });
  }, [stats, actionFilter, query]);

  const totalPages = Math.max(1, Math.ceil(filteredTxs.length / TX_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedTxs = useMemo(() => {
    const start = (safePage - 1) * TX_PAGE_SIZE;
    return filteredTxs.slice(start, start + TX_PAGE_SIZE);
  }, [filteredTxs, safePage]);

  const totalTokens =
    (stats?.totalPromptTokens ?? 0) + (stats?.totalCompletionTokens ?? 0);
  const settledByAsset = useMemo(() => {
    const totals = new Map<string, bigint>();
    for (const [rawCode, units] of Object.entries(stats?.totalSettledUnitsByAsset ?? {})) {
      const code = rawCode === "NATIVE" ? "XLM" : rawCode;
      totals.set(code, (totals.get(code) ?? 0n) + BigInt(units || "0"));
    }
    return totals;
  }, [stats]);
  const factoryId = network === "mainnet" ? VERIFIED_MAINNET_FACTORY : VERIFIED_TESTNET_FACTORY;
  const explorerPrefix =
    network === "mainnet"
      ? "https://stellar.expert/explorer/public"
      : "https://stellar.expert/explorer/testnet";

  return (
    <div className="min-h-dvh bg-bg text-fg">
      {/* External header matching LandingPage */}
      <header className="sticky top-0 z-40 border-b border-line-subtle/80 bg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-8">
            <Link to="/" className="flex items-center gap-2.5">
              <InferenxLogo size={28} />
              <span className="text-[16px] font-semibold tracking-[-0.02em] text-fg">
                Inferenx
              </span>
            </Link>
            <nav className="hidden items-center gap-6 text-[14px] font-medium text-fg-secondary md:flex">
              <Link to="/docs" className="transition-colors hover:text-fg">
                Docs
              </Link>
              <Link to="/explorer" className="text-fg">
                Explorer
              </Link>
              <Link to="/app/playground" className="transition-colors hover:text-fg">
                Playground
              </Link>
              <Link to="/app/models" className="transition-colors hover:text-fg">
                Models
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="https://github.com/deyoungjohn/inferenx"
              target="_blank"
              rel="noreferrer"
              className="hidden text-[13px] font-medium text-fg-secondary transition-colors hover:text-fg sm:inline-flex"
            >
              GitHub
            </a>
            <Link
              to="/app"
              className="btn inline-flex h-9 items-center rounded-full bg-white px-5 text-[13px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open App
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1240px] space-y-8 px-4 py-10 sm:px-6">
        {/* Title + Network Switch */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line-subtle pb-6">
          <div>
            <h1 className="text-[28px] font-bold leading-tight tracking-[-0.015em] text-fg sm:text-[32px]">
              Explorer
            </h1>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Tabs
              label="Network"
              options={[{ id: "mainnet", label: "Mainnet" }, { id: "testnet", label: "Testnet" }]}
              value={network}
              onChange={(net) => updateParams({ network: net, page: null })}
            />
            {view === "channels" && <button
              type="button"
              onClick={() => void load(network)}
              disabled={loading}
              className="btn inline-flex h-8 items-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036] disabled:opacity-50"
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>}
          </div>
        </div>

        <Tabs
          size="lg"
          className="mx-auto"
          label="What to show"
          options={[
            { id: "channels", label: "Inferenx channels" },
            { id: "x402", label: "x402 on Stellar" },
          ]}
          value={view}
          onChange={(next) => updateParams({ view: next === "x402" ? "x402" : null, action: null, q: null, page: null })}
        />

        <TabPanel id={view} className="space-y-8">
        {view === "x402" ? <X402Payments network={network} /> : <>
        <p className="max-w-3xl text-[14px] leading-relaxed text-fg-secondary">
          Payment channels that agents opened through the hosted Inferenx gateway, with links to their Stellar transactions. Channels
          opened anywhere else are not included. Channel IDs are shortened, and we store no personal data.
        </p>

        {/* Network summary strip */}
        <div className="grid grid-cols-1 gap-6 border-t border-line-subtle pt-6 sm:grid-cols-3">
          <div>
            <p className="text-[12px] text-muted">Channels</p>
            <p className="mt-1 text-[24px] font-semibold tabular-nums text-fg">
              {stats ? `${stats.activeChannels} / ${stats.totalChannels}` : "—"}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">Active / total registered</p>
          </div>
          <div>
            <p className="text-[12px] text-muted">Tokens metered</p>
            <p className="mt-1 text-[24px] font-semibold tabular-nums text-fg">
              {stats ? totalTokens.toLocaleString() : "—"}
            </p>
            <p className="mt-0.5 text-[12px] tabular-nums text-muted">
              {stats
                ? `${stats.totalPromptTokens.toLocaleString()} prompt, ${stats.totalCompletionTokens.toLocaleString()} completion`
                : "Prompt and completion"}
            </p>
          </div>
          <div>
            <p className="text-[12px] text-muted">Factory contract</p>
            <a
              href={`${explorerPrefix}/contract/${factoryId}`}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-flex items-center gap-1.5 text-[14px] font-medium tabular-nums text-fg hover:underline"
            >
              {shortenAddress(factoryId, 8, 6)}
              <ExternalLink className="h-3.5 w-3.5 text-muted" />
            </a>
            <p className="mt-0.5 text-[12px] text-muted">Stellar Expert ({network})</p>
          </div>
        </div>
        <AssetAmounts title="Settled by asset" totals={settledByAsset} network={network} loading={loading} />

        {/* Filter bar + search */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            label="Transaction type"
            options={ACTION_FILTERS.map((id) => ({ id, label: ACTION_LABELS[id] }))}
            value={actionFilter}
            onChange={(act) => updateParams({ action: act === "all" ? null : act, page: null })}
          />
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => updateParams({ q: e.target.value || null, page: null })}
              placeholder="Filter by channel, asset, or tx…"
              className="w-full rounded-[12px] border border-field bg-surface py-2 pr-3.5 pl-10 text-[12.5px] text-fg placeholder:text-muted focus:border-fg focus:outline-none"
            />
          </div>
        </div>

        {/* Paginated Transaction Table (max 10 rows per page invariant) */}
        <div className="overflow-x-auto rounded-[12px] border border-line-subtle bg-surface px-3.5 py-3 sm:px-5">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line-subtle text-[12px] text-muted">
                <th className="pb-3 pr-2 font-medium sm:pr-4">Action</th>
                <th className="hidden pb-3 pr-4 font-medium sm:table-cell">Asset</th>
                <th className="pb-3 pr-2 font-medium sm:pr-4">Channel</th>
                <th className="pb-3 pr-2 font-medium sm:pr-4">Amount</th>
                <th className="pb-3 font-medium max-sm:text-right sm:pr-4">Timestamp</th>
                <th className="hidden pb-3 text-right font-medium sm:table-cell">Transaction</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {paginatedTxs.map((tx) => {
                const url = normalizeExplorerUrl(tx.explorerUrl, tx.txHash, network);
                return (
                  <tr
                    key={`${tx.txHash}-${tx.type}`}
                    onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                    className="group cursor-pointer transition-colors hover:bg-surface-2/60"
                  >
                    <td className="py-3 pr-2 font-medium text-fg sm:pr-4">
                      <span className={tx.type === "dispute" ? "text-warning" : "text-fg"}>
                        {ACTION_LABELS[tx.type] ?? tx.type}
                      </span>
                    </td>
                    <td className="hidden py-3 pr-4 text-fg-secondary sm:table-cell">{tx.assetCode === "NATIVE" ? "XLM" : tx.assetCode}</td>
                    <td className="whitespace-nowrap py-3 pr-2 tabular-nums text-fg-secondary sm:pr-4">
                      <span className="hidden sm:inline">{shortenAddress(tx.channelId, 6, 5)}</span>
                      <span className="sm:hidden">{shortenAddress(tx.channelId, 4, 4)}</span>
                    </td>
                    <td className="py-3 pr-2 tabular-nums text-fg sm:pr-4">
                      {formatAssetAmount(tx.amountUnits, tx.assetCode, network)}
                    </td>
                    <td className="whitespace-nowrap py-3 tabular-nums text-muted max-sm:text-right sm:pr-4">
                      {tx.timestamp ? (
                        <>
                          <span className="hidden sm:inline">{new Date(tx.timestamp).toLocaleString()}</span>
                          <span className="sm:hidden">
                            {new Date(tx.timestamp).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
                          </span>
                        </>
                      ) : "—"}
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="View the transaction on Stellar"
                        onClick={(e) => e.stopPropagation()}
                        className="-my-2 -mr-2 inline-flex p-2 align-middle text-fg sm:hidden"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    </td>
                    <td className="hidden py-3 text-right sm:table-cell">
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 tabular-nums text-fg-secondary group-hover:text-fg"
                      >
                        {tx.txHash.slice(0, 12)}…
                        <ArrowUpRight className="h-3.5 w-3.5 text-muted group-hover:text-fg" />
                      </a>
                    </td>
                  </tr>
                );
              })}
              {paginatedTxs.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-muted">
                    {loading ? "Loading…" : `No matching transactions found on ${network}.`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {totalPages > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-4">
              <p className="text-[12px] tabular-nums text-muted">
                Showing {(safePage - 1) * TX_PAGE_SIZE + 1}–
                {Math.min(safePage * TX_PAGE_SIZE, filteredTxs.length)} of{" "}
                {/* The gateway sends the newest 100. */}
                {filteredTxs.length === 100 ? "the newest 100" : filteredTxs.length} transactions
              </p>
              <Pagination
                totalPages={totalPages}
                page={safePage}
                onPageChange={(next) => updateParams({ page: next > 1 ? String(next) : null })}
              />
            </div>
          )}
        </div>
        </>}
        </TabPanel>
      </main>
    </div>
  );
}
