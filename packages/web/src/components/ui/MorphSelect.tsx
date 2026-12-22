import { Check, ChevronDown, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";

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
  className?: string;
}

/**
 * Spring-morphing select inspired by beui.dev/components/motion/select/morph.
 * Smoothly morphs from a compact trigger pill into an elevated dark-surface list.
 */
export function MorphSelect({
  options,
  value,
  onChange,
  placeholder = "Select a model",
  emptyLabel = "No models available",
  className,
}: MorphSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const idx = options.findIndex((o) => o.value === value);
    setActiveIndex(idx >= 0 ? idx : 0);
  }, [open, options, value]);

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
      setActiveIndex((prev) => (prev + 1) % Math.max(options.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + Math.max(options.length, 1)) % Math.max(options.length, 1));
    } else if (e.key === "Enter" && options[activeIndex]) {
      e.preventDefault();
      onChange(options[activeIndex].value);
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      {/* Morphing container */}
      <div
        className={cn(
          "overflow-hidden border bg-well transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
          open
            ? "rounded-[18px] border-line bg-surface shadow-[0_20px_50px_rgba(0,0,0,0.65)] ring-1 ring-white/[0.06]"
            : "rounded-[12px] border-line-subtle hover:border-line",
        )}
      >
        {/* Trigger header */}
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          onClick={() => setOpen((p) => !p)}
          onKeyDown={handleKeyDown}
          className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-surface-2 text-fg-secondary">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-medium text-fg">
                  {selected ? selected.label : placeholder}
                </span>
                {selected?.badge && (
                  <span className="shrink-0 rounded-full border border-[var(--green-7)] bg-[var(--green-3)] px-2 py-0.5 text-[10px] font-medium text-success">
                    {selected.badge}
                  </span>
                )}
              </div>
              {selected && (
                <p className="text-caption truncate text-[11px] text-muted">
                  {selected.provider}
                  {selected.meta ? ` · ${selected.meta}` : ""}
                </p>
              )}
            </div>
          </div>
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-muted transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
              open && "rotate-180 text-fg",
            )}
          />
        </button>

        {/* Morphed expandable listbox */}
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
            open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">
            <div className="border-t border-line-subtle/80" />
            <ul
              role="listbox"
              className="max-h-64 overflow-y-auto p-1.5"
            >
              {options.length === 0 ? (
                <li className="px-3 py-4 text-center text-[12px] text-muted">{emptyLabel}</li>
              ) : (
                options.map((opt, idx) => {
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
                              <span className="shrink-0 rounded-full border border-[var(--green-7)]/70 bg-[var(--green-3)]/80 px-1.5 py-0.5 text-[10px] font-medium text-success">
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-caption truncate text-[11px] text-muted">
                            {opt.provider}
                            {opt.meta ? ` · ${opt.meta}` : ""}
                          </p>
                        </div>
                        {isSelected && <Check className="h-4 w-4 shrink-0 text-fg" />}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
