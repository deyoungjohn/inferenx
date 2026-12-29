import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { Pagination } from "./Pagination";

const SELECT_PAGE_SIZE = 10;

export interface MorphSelectOption {
  value: string;
  label: string;
  provider: string;
  meta?: string;
  badge?: string;
}

interface MorphSelectProps {
  options: MorphSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyLabel?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
  /** Names the field for screen readers. */
  label?: string;
  className?: string;
}

/**
 * Spring-morphing select inspired by beui.dev/components/motion/select/morph.
 * Trigger stays anchored in flow while the elevated dark-surface option list floats above content.
 */
export function MorphSelect({
  options,
  value,
  onChange,
  placeholder = "Select a model",
  emptyLabel = "No models available",
  searchable = false,
  searchPlaceholder = "Search…",
  disabled,
  label,
  className,
}: MorphSelectProps) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [activeIndex, setActiveIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);
  const filteredOptions = useMemo(() => {
    if (!searchable || !searchQuery.trim()) return options;
    const q = searchQuery.trim().toLowerCase();
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.provider.toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q),
    );
  }, [options, searchable, searchQuery]);
  const totalPages = Math.max(1, Math.ceil(filteredOptions.length / SELECT_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageOptions = useMemo(() => {
    const start = (safePage - 1) * SELECT_PAGE_SIZE;
    return filteredOptions.slice(start, start + SELECT_PAGE_SIZE);
  }, [filteredOptions, safePage]);

  useEffect(() => {
    if (!open) return;
    const idx = options.findIndex((o) => o.value === value);
    if (idx >= 0) {
      setPage(Math.floor(idx / SELECT_PAGE_SIZE) + 1);
      setActiveIndex(idx % SELECT_PAGE_SIZE);
    } else {
      setPage(1);
      setActiveIndex(0);
    }
  }, [open, options, value]);

  useEffect(() => {
    setActiveIndex(0);
  }, [safePage]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(pageOptions.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex(
        (prev) => (prev - 1 + Math.max(pageOptions.length, 1)) % Math.max(pageOptions.length, 1),
      );
    } else if (e.key === "Enter" && pageOptions[activeIndex]) {
      e.preventDefault();
      onChange(pageOptions[activeIndex].value);
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className={cn("relative z-20", className)}>
      {/* Anchored trigger button */}
      <button
        type="button"
        role="combobox"
        aria-label={label}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((p) => !p)}
        onKeyDown={handleKeyDown}
        className={cn(
          "flex w-full items-center justify-between gap-3 border bg-well px-3.5 py-2.5 text-left transition-[border-radius,border-color,background-color,box-shadow] disabled:opacity-60 duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]",
          open
            ? "rounded-[16px] border-field bg-surface ring-1 ring-white/[0.08]"
            : "rounded-[12px] border-field hover:border-muted",
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-[13px] font-medium text-fg">
                {selected ? selected.label : placeholder}
              </span>
              {selected?.badge && (
                <span className="shrink-0 text-[11px] font-medium text-muted">
                  {selected.badge}
                </span>
              )}
            </div>
            {selected && (
              <div className="flex flex-wrap items-center gap-x-3 text-[11px] text-muted">
                <span>{selected.provider}</span>
                {selected.meta && <span className="tabular-nums">{selected.meta}</span>}
              </div>
            )}
          </div>
        </div>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]",
            open && "rotate-180 text-fg",
          )}
        />
      </button>

      {/* Floating dropdown menu (position: absolute — zero layout shift) */}
      <div
        inert={!open}
        className={cn(
          "absolute top-full right-0 left-0 z-40 mt-2 origin-top overflow-hidden rounded-[18px] border border-line bg-[#141518]",
          "shadow-[0_24px_60px_rgba(0,0,0,0.78)] ring-1 ring-white/[0.06]",
          "transition-[opacity,transform,translate,scale] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          open
            ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
            : "pointer-events-none -translate-y-1.5 scale-[0.98] opacity-0",
        )}
      >
        {searchable && (
          <div className="border-b border-white/[0.08] px-3 py-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder={searchPlaceholder}
                className="w-full rounded-control bg-well py-1.5 pr-3 pl-8 text-[12px] text-fg placeholder:text-muted focus:outline-none"
              />
            </div>
          </div>
        )}
        <ul role="listbox" className="max-h-[330px] overflow-y-auto p-1.5">
          {pageOptions.length === 0 ? (
            <li className="px-3 py-4 text-center text-[12px] text-muted">{emptyLabel}</li>
          ) : (
            pageOptions.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === activeIndex;
              return (
                <li key={opt.value} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-[10px] px-3 py-2 text-left transition-colors",
                      isSelected
                        ? "bg-surface-3 text-fg"
                        : isHighlighted
                          ? "bg-surface-2 text-fg"
                          : "text-fg-secondary hover:bg-surface-2",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-fg">
                          {opt.label}
                        </span>
                        {opt.badge && (
                          <span className="shrink-0 text-[11px] font-medium text-muted">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 text-[11px] text-muted">
                        <span>{opt.provider}</span>
                        {opt.meta && <span className="tabular-nums">{opt.meta}</span>}
                      </div>
                    </div>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-fg" />}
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
