import { ArrowRight, ExternalLink, Lock } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import {
  type GlassSearchItem,
  LiquidGlassSearch,
} from "../../components/ui/LiquidGlassSearch";
import { Pagination } from "../../components/ui/Pagination";

const MODELS_PAGE_SIZE = 10;
import {
  FALLBACK_FREE_MODELS,
  type OpenRouterModel,
  fetchLiveOpenRouterModels,
  formatContextWindow,
} from "../../lib/openrouter";

export function ModelsPage() {
  const { activeNetwork } = useAppShell();
  const navigate = useNavigate();

  const network = activeNetwork;
  const isTestnet = network === "testnet";

  const [models, setModels] = useState<OpenRouterModel[]>(FALLBACK_FREE_MODELS);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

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
        description: `${m.provider} · ${formatContextWindow(m.contextLength)}`,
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

  useEffect(() => {
    setPage(1);
  }, [query, isTestnet]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`OpenRouter Catalog · L1 ${network}`}
        title="Models"
        subtitle={
          isTestnet
            ? "Live free OpenRouter models available for Testnet pay-per-token channel testing."
            : "Live OpenRouter models metered per million tokens on Mainnet."
        }
        actions={
          <button
            type="button"
            onClick={() => void loadModels()}
            className="inline-flex items-center rounded-control border border-line bg-surface-2 px-3 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3"
          >
            {loading ? "Refreshing…" : `Refresh (${models.length})`}
          </button>
        }
      />

      {isTestnet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line-subtle bg-surface px-4 py-3 text-[12px]">
          <div className="flex items-center gap-2.5 text-fg-secondary">
            <Lock className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
            <span>
              <strong className="font-semibold text-fg">Testnet mode:</strong> Only free OpenRouter
              models are accepted because Testnet tokens have no real value. Switch to Mainnet to
              access all paid models.
            </span>
          </div>
          <a
            href="https://openrouter.ai/models?max_price=0"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-link hover:underline"
          >
            View on OpenRouter
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      <SectionCard
        title="Model Directory"
        subtitle={
          isTestnet
            ? "All free OpenRouter models available to test immediately in the Playground."
            : "Live per-million-token pricing across all supported OpenRouter models."
        }
      >
        <div className="mb-5">
          <LiquidGlassSearch
            items={searchItems}
            layers={providerLayers}
            placeholder={
              isTestnet ? "Search all free OpenRouter models…" : "Search all OpenRouter models…"
            }
            onQueryChange={setQuery}
            onSelect={(item) =>
              navigate(`/app/playground?model=${encodeURIComponent(item.value)}`)
            }
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-line-subtle text-[11px] uppercase tracking-[0.05em] text-muted">
                <th className="pb-2.5 pr-3 font-medium">Model</th>
                <th className="pb-2.5 pr-3 font-medium">Provider</th>
                <th className="pb-2.5 pr-3 font-medium">Context</th>
                <th className="pb-2.5 pr-3 font-medium">Pricing</th>
                <th className="pb-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {pageModels.map((m) => (
                <tr key={m.id} className="hover:bg-surface-2/40">
                  <td className="py-2.5 pr-3 font-medium text-fg">{m.name}</td>
                  <td className="py-2.5 pr-3 text-fg-secondary">{m.provider}</td>
                  <td className="py-2.5 pr-3 tabular-nums text-fg-secondary">
                    {formatContextWindow(m.contextLength)}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-fg-secondary">
                    {m.isFree ? (
                      <span className="rounded-full border border-[var(--green-7)] bg-[var(--green-3)] px-2 py-0.5 text-[10.5px] font-medium text-success">
                        Free
                      </span>
                    ) : (
                      `$${m.inputPriceUsdPer1M} / $${m.outputPriceUsdPer1M}`
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    <Link
                      to={`/app/playground?model=${encodeURIComponent(m.id)}`}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-link hover:underline"
                    >
                      Try <ArrowRight className="h-3 w-3" />
                    </Link>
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
        </div>

        {totalPages > 1 && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-4">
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
      </SectionCard>
    </div>
  );
}
