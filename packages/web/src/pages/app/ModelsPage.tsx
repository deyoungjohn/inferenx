import { ArrowRight, ExternalLink, Lock } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import {
  type GlassSearchItem,
  LiquidGlassSearch,
} from "../../components/ui/LiquidGlassSearch";
import { Pagination } from "../../components/ui/Pagination";
import {
  FALLBACK_FREE_MODELS,
  type OpenRouterModel,
  fetchLiveOpenRouterModels,
  formatContextWindow,
} from "../../lib/openrouter";

const MODELS_PAGE_SIZE = 10;

export function ModelsPage() {
  const { activeNetwork } = useAppShell();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const isTestnet = activeNetwork === "testnet";

  const [models, setModels] = useState<OpenRouterModel[]>(FALLBACK_FREE_MODELS);
  const [loading, setLoading] = useState(true);

  const query = searchParams.get("q") ?? "";
  const pageParam = Number(searchParams.get("page") ?? "1");
  const page = Number.isFinite(pageParam) && pageParam >= 1 ? Math.floor(pageParam) : 1;

  function setQuery(next: string) {
    const params = new URLSearchParams(searchParams);
    if (next.trim()) params.set("q", next);
    else params.delete("q");
    params.delete("page");
    setSearchParams(params, { replace: true });
  }

  function setPage(next: number) {
    const params = new URLSearchParams(searchParams);
    if (next > 1) params.set("page", String(next));
    else params.delete("page");
    setSearchParams(params, { replace: true });
  }

  async function loadModels() {
    setLoading(true);
    try {
      const list = await fetchLiveOpenRouterModels(isTestnet);
      setModels(list);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadModels();
  }, [isTestnet]);

  const providerLayers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of models) {
      counts.set(m.provider, (counts.get(m.provider) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([p]) => p);
  }, [models]);

  const searchItems: GlassSearchItem[] = useMemo(
    () =>
      models.map((m) => ({
        value: m.id,
        label: m.name,
        description: `${m.provider}  ${formatContextWindow(m.contextLength)}`,
        layer: m.provider,
        badge: m.isFree ? "Free" : `$${m.inputPriceUsdPer1M}/1M`,
        keywords: [m.id, m.provider],
      })),
    [models],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q),
    );
  }, [models, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / MODELS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageModels = useMemo(() => {
    const start = (safePage - 1) * MODELS_PAGE_SIZE;
    return filtered.slice(start, start + MODELS_PAGE_SIZE);
  }, [filtered, safePage]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Models"
        actions={
          <button
            type="button"
            onClick={() => void loadModels()}
            className="btn inline-flex h-8 items-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        }
      />

      {isTestnet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-surface px-4 py-3 text-[12px]">
          <div className="flex items-center gap-2.5 text-fg-secondary">
            <Lock className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
            <span>
              <strong className="font-semibold text-fg">Testnet mode:</strong> Only free OpenRouter
              models are accepted because Testnet tokens have no real value.
            </span>
          </div>
          <a
            href="https://openrouter.ai/models?max_price=0"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-fg hover:underline"
          >
            View on OpenRouter
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      <div className="space-y-4">
        <LiquidGlassSearch
          items={searchItems}
          layers={providerLayers}
          placeholder={
            isTestnet ? "Search free OpenRouter models…" : "Search OpenRouter models…"
          }
          onQueryChange={setQuery}
          onSelect={(item) =>
            navigate(`/app/playground?model=${encodeURIComponent(item.value)}`)
          }
        />

        <div className="overflow-x-auto rounded-[12px] border border-line-subtle bg-surface px-3.5 py-3 sm:px-5">
          <table className="w-full text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-line-subtle text-[12px] text-muted">
                <th className="pb-2.5 pr-3 font-medium">Model</th>
                <th className="pb-2.5 pr-3 font-medium">Provider</th>
                <th className="pb-2.5 pr-3 font-medium">Context</th>
                <th className="pb-2.5 pr-3 font-medium"><span className="max-sm:hidden">Input / output (per 1M)</span><span className="sm:hidden">$ per 1M</span></th>
                <th className="hidden w-8 pb-2.5 text-right font-medium sm:table-cell" aria-label="Open" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {pageModels.map((m) => (
                <tr
                  key={m.id}
                  onClick={() => navigate(`/app/playground?model=${encodeURIComponent(m.id)}`)}
                  className="group cursor-pointer transition-colors hover:bg-surface-2/60"
                >
                  <td className="py-2.5 pr-3 font-medium text-fg">{m.name}</td>
                  <td className="py-2.5 pr-3 text-fg-secondary">{m.provider}</td>
                  <td className="py-2.5 pr-3 tabular-nums text-fg-secondary">
                    {formatContextWindow(m.contextLength)}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-fg-secondary">
                    {m.isFree ? (
                      <span className="text-muted">Free</span>
                    ) : (
                      `$${m.inputPriceUsdPer1M} / $${m.outputPriceUsdPer1M}`
                    )}
                  </td>
                  <td className="hidden py-2.5 text-right sm:table-cell">
                    <ArrowRight className="ml-auto h-3.5 w-3.5 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-fg" />
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-muted">
                    No matching models found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {totalPages > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-4">
              <p className="text-[12px] tabular-nums text-muted">
                Showing {(safePage - 1) * MODELS_PAGE_SIZE + 1}–
                {Math.min(safePage * MODELS_PAGE_SIZE, filtered.length)} of {filtered.length} models
              </p>
              <Pagination
                totalPages={totalPages}
                page={safePage}
                onPageChange={setPage}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
