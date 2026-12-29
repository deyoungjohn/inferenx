import { CornerDownLeft, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { Pagination } from "./Pagination";

const SEARCH_PAGE_SIZE = 10;

export interface GlassSearchItem {
  value: string;
  label: string;
  description?: string;
  layer: string;
  badge?: string;
  keywords?: string[];
}

interface LiquidGlassSearchProps {
  items: GlassSearchItem[];
  layers: string[];
  placeholder?: string;
  onSelect: (item: GlassSearchItem) => void;
  onQueryChange?: (query: string) => void;
  emptyText?: string;
  className?: string;
}

/**
 * Translucent frosted liquid-glass search field with budding provider-layer droplets,
 * floating results popover (zero layout shift), live ranked results, and keyboard navigation
 * (inspired by liquidglass.onemorethink.dev/docs/search).
 */
export function LiquidGlassSearch({
  items,
  layers,
  placeholder = "Search free OpenRouter models…",
  onSelect,
  onQueryChange,
  emptyText = "No matching models",
  className,
}: LiquidGlassSearchProps) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeLayer, setActiveLayer] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const visibleDroplets = useMemo(() => layers.slice(0, 4), [layers]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const scoped = activeLayer ? items.filter((i) => i.layer === activeLayer) : items;
    if (!q) return scoped;

    const scored = scoped
      .map((item) => {
        const label = item.label.toLowerCase();
        const desc = (item.description ?? "").toLowerCase();
        const val = item.value.toLowerCase();
        const kw = (item.keywords ?? []).join(" ").toLowerCase();
        let score = 0;
        if (label.startsWith(q)) score = 100;
        else if (label.includes(` ${q}`)) score = 80;
        else if (label.includes(q)) score = 60;
        else if (item.layer.toLowerCase().startsWith(q)) score = 50;
        else if (val.includes(q) || desc.includes(q) || kw.includes(q)) score = 30;
        return { item, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));

    return scored.map((r) => r.item);
  }, [items, query, activeLayer]);

  const totalPages = Math.max(1, Math.ceil(results.length / SEARCH_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageResults = useMemo(() => {
    const start = (safePage - 1) * SEARCH_PAGE_SIZE;
    return results.slice(start, start + SEARCH_PAGE_SIZE);
  }, [results, safePage]);

  const showResults = focused && (query.trim().length > 0 || activeLayer !== null);
  const showDroplets =
    focused && query.trim().length === 0 && activeLayer === null && visibleDroplets.length > 0;

  useEffect(() => {
    setPage(1);
    setHighlightIdx(0);
  }, [query, activeLayer, items]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [safePage]);

  useEffect(() => {
    function onOutside(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) {
        setFocused(false);
      }
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  function updateQuery(next: string) {
    setQuery(next);
    onQueryChange?.(next);
  }

  function handleSelect(item: GlassSearchItem) {
    onSelect(item);
    updateQuery("");
    setActiveLayer(null);
    setFocused(false);
    inputRef.current?.blur();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      if (query) {
        updateQuery("");
      } else if (activeLayer) {
        setActiveLayer(null);
      } else {
        setFocused(false);
        inputRef.current?.blur();
      }
      return;
    }
    if (e.key === "Backspace" && !query && activeLayer) {
      setActiveLayer(null);
      return;
    }
    if (!showResults || pageResults.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((p) => (p + 1) % pageResults.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((p) => (p - 1 + pageResults.length) % pageResults.length);
    } else if (e.key === "Enter" && pageResults[highlightIdx]) {
      e.preventDefault();
      handleSelect(pageResults[highlightIdx]);
    }
  }

  return (
    <div ref={rootRef} className={cn("relative z-30", className)}>
      {/* Fixed-height liquid-glass input pill */}
      <div
        className={cn(
          "flex min-h-[48px] items-center gap-2 rounded-[20px] border border-white/[0.11] bg-[#16171a]/85 px-3.5 backdrop-blur-xl transition-all duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_10px_28px_rgba(0,0,0,0.4)]",
          focused && "border-white/[0.20] bg-[#1a1c20]/95",
        )}
      >
        <Search className="h-4 w-4 shrink-0 text-muted" />

        {activeLayer && (
          <button
            type="button"
            onClick={() => setActiveLayer(null)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.14] bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium text-fg transition-colors hover:bg-white/[0.14]"
          >
            {activeLayer}
            <X className="h-3 w-3 text-muted" />
          </button>
        )}

        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={showResults}
          aria-label={placeholder}
          value={query}
          onFocus={() => setFocused(true)}
          onChange={(e) => updateQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={activeLayer ? `Filter ${activeLayer} models…` : placeholder}
          className="min-w-0 flex-1 bg-transparent py-2.5 text-[13px] text-fg placeholder:text-muted focus:outline-none"
        />

        {/* Budding provider droplets when focused & empty */}
        {showDroplets && (
          <div className="hidden items-center gap-1.5 sm:flex">
            {visibleDroplets.map((layer) => (
              <button
                key={layer}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setActiveLayer(layer)}
                className="rounded-full border border-white/[0.10] bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-fg-secondary transition-all duration-200 hover:border-white/[0.18] hover:bg-white/[0.12] hover:text-fg"
              >
                {layer}
              </button>
            ))}
          </div>
        )}

        {(query || activeLayer) && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              updateQuery("");
              setActiveLayer(null);
              inputRef.current?.focus();
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-white/[0.08] hover:text-fg"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Floating glass suggestions popover (position: absolute — zero layout shift) */}
      <div
        className={cn(
          "absolute top-full right-0 left-0 z-50 mt-2 origin-top overflow-hidden rounded-[20px] border border-white/[0.14] bg-[#141518]/95 backdrop-blur-2xl",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.10),0_24px_60px_rgba(0,0,0,0.75)]",
          "transition-[opacity,transform,translate,scale] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          showResults
            ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
            : "pointer-events-none -translate-y-1.5 scale-[0.98] opacity-0",
        )}
      >
        <ul role="listbox" className="max-h-72 overflow-y-auto p-1.5">
          {pageResults.length === 0 ? (
            <li className="px-3 py-4 text-center text-[12px] text-muted">{emptyText}</li>
          ) : (
            pageResults.map((item, idx) => {
              const active = idx === highlightIdx;
              return (
                <li key={item.value} role="option" aria-selected={active}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handleSelect(item)}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-[12px] px-3 py-2 text-left transition-colors",
                      active ? "bg-white/[0.10] text-fg" : "text-fg-secondary hover:bg-white/[0.05]",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-fg">
                          {item.label}
                        </span>
                        {item.badge && (
                          <span className="shrink-0 rounded-full border border-[var(--green-7)]/70 bg-[var(--green-3)]/80 px-1.5 py-0.5 text-[10px] font-medium text-success">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      {item.description && (
                        <p className="text-caption truncate text-[11px] text-muted">
                          {item.description}
                        </p>
                      )}
                    </div>
                    {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted" />}
                  </button>
                </li>
              );
            })
          )}
        </ul>
        {totalPages > 1 && (
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] bg-[#111215]/90 px-3 py-2">
            <span className="text-[11px] tabular-nums text-muted">
              Page {safePage} of {totalPages}
            </span>
            <Pagination
              compact
              preventFocusLoss
              siblings={0}
              boundaries={1}
              totalPages={totalPages}
              page={safePage}
              onPageChange={setPage}
            />
          </div>
        )}
      </div>
    </div>
  );
}
