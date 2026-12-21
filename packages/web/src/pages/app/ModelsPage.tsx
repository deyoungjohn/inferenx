import { ArrowRight, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { type ModelItem, fetchGatewayModels } from "../../lib/gateway";

export function ModelsPage() {
  const { gatewayUrl } = useAppShell();
  const [models, setModels] = useState<ModelItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyFree, setOnlyFree] = useState(false);

  async function loadModels() {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchGatewayModels(gatewayUrl);
      setModels(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadModels();
  }, [gatewayUrl]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (onlyFree && !m.id.includes(":free")) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q);
    });
  }, [models, query, onlyFree]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Dynamic OpenRouter Catalog"
        title="Models"
        subtitle="Live token pricing converted to exact Stellar stroops per 1M tokens."
        actions={
          <button
            type="button"
            onClick={() => void loadModels()}
            className="inline-flex items-center gap-1.5 rounded-control border border-line bg-surface-2 px-3 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh ({models.length})
          </button>
        }
      />

      <SectionCard
        title="Model Pricing Directory"
        subtitle="Showing exact BigInt stroop rates returned by GET /v1/models."
      >
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by model ID or provider…"
              className="w-full rounded-control border border-line bg-well py-2 pr-3 pl-9 text-[12px] text-fg placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-fg-secondary">
            <input
              type="checkbox"
              checked={onlyFree}
              onChange={(e) => setOnlyFree(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--blue-9)]"
            />
            Show <code className="font-mono">:free</code> relay models only
          </label>
        </div>

        {error && (
          <div className="mb-4 rounded-control border border-[var(--amber-7)] bg-[var(--amber-3)]/60 px-3.5 py-2.5 text-[12px] text-warning">
            Could not load models from <code className="font-mono">{gatewayUrl}/v1/models</code>:{" "}
            {error}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-line-subtle text-[11px] uppercase tracking-[0.05em] text-muted">
                <th className="pb-2.5 pr-3 font-medium">Model ID</th>
                <th className="pb-2.5 pr-3 font-medium">Context</th>
                <th className="pb-2.5 pr-3 font-medium">Input / 1M</th>
                <th className="pb-2.5 pr-3 font-medium">Output / 1M</th>
                <th className="pb-2.5 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {filtered.slice(0, 120).map((m) => (
                <tr key={m.id} className="hover:bg-surface-2/40">
                  <td className="py-2.5 pr-3 font-mono text-fg">{m.id}</td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-fg-secondary">
                    {m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : "—"}
                  </td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-fg-secondary">
                    {Number(m.inputPriceStroopsPer1M).toLocaleString()} str
                  </td>
                  <td className="py-2.5 pr-3 font-mono tabular-nums text-fg-secondary">
                    {Number(m.outputPriceStroopsPer1M).toLocaleString()} str
                  </td>
                  <td className="py-2.5 text-right">
                    <Link
                      to={`/app/playground?model=${encodeURIComponent(m.id)}`}
                      className="inline-flex items-center gap-1 font-medium text-link hover:underline"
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
        {filtered.length > 120 && (
          <p className="mt-3 text-[11px] text-muted">
            Showing first 120 of {filtered.length} matching models. Narrow your filter to find a
            specific model.
          </p>
        )}
      </SectionCard>
    </div>
  );
}
