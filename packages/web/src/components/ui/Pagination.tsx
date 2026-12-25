import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  type MouseEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../../lib/cn";

export const paginationMessages = {
  label: "Pagination",
  previous: "Previous page",
  next: "Next page",
  back: "Back {count} pages",
  forward: "Forward {count} pages",
  page: "Page {page}",
};

export type PaginationMessages = typeof paginationMessages;

type PaginationItem = number | "ellipsis-start" | "ellipsis-end";

/**
 * Fixed-slot page range (beui.dev/components/motion/pagination):
 * keeps a consistent slot count as the active page moves so the row never shifts width.
 */
export function paginationRange(
  page: number,
  totalPages: number,
  siblings = 1,
  boundaries = 1,
): PaginationItem[] {
  const range = (start: number, end: number) =>
    Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);

  const slots = boundaries * 2 + siblings * 2 + 3;
  if (totalPages <= slots) return range(1, totalPages);

  const left = Math.max(page - siblings, boundaries);
  const right = Math.min(page + siblings, totalPages - boundaries);

  const showStart = left > boundaries + 2;
  const showEnd = right < totalPages - (boundaries + 1);

  if (!showStart && showEnd) {
    return [
      ...range(1, siblings * 2 + boundaries + 2),
      "ellipsis-end",
      ...range(totalPages - boundaries + 1, totalPages),
    ];
  }

  if (showStart && !showEnd) {
    return [
      ...range(1, boundaries),
      "ellipsis-start",
      ...range(totalPages - (boundaries + 1 + siblings * 2), totalPages),
    ];
  }

  return [
    ...range(1, boundaries),
    "ellipsis-start",
    ...range(left, right),
    "ellipsis-end",
    ...range(totalPages - boundaries + 1, totalPages),
  ];
}

export interface PaginationProps extends Omit<ComponentPropsWithoutRef<"nav">, "onChange" | "children"> {
  /** Number of pages, starting from 1. */
  totalPages: number;
  /** The current page, 1-based, for controlled use. */
  page?: number;
  /** Initial page when uncontrolled. Default: 1 */
  defaultPage?: number;
  /** Called with the new 1-based page number. */
  onPageChange?: (page: number) => void;
  /** Pages shown either side of the current one. Default: 1 */
  siblings?: number;
  /** Pages always shown at each end. Default: 1 */
  boundaries?: number;
  /** Pages an ellipsis jumps when pressed. Default: 5 */
  jump?: number;
  /** Compact sizing for dropdown/search popovers. */
  compact?: boolean;
  /** Prevent mousedown focus loss when rendered inside an input popover. */
  preventFocusLoss?: boolean;
  /** Override any built-in aria labels. */
  labels?: Partial<PaginationMessages>;
}

function formatMessage(template: string, vars?: Record<string, number | string>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}

/**
 * Motion Pagination inspired by beui.dev/components/motion/pagination:
 * page numbers under a spring-gliding active-page pill with hover-to-jump ellipses.
 */
export function Pagination({
  totalPages,
  page,
  defaultPage = 1,
  onPageChange,
  siblings = 1,
  boundaries = 1,
  jump = 5,
  compact = false,
  preventFocusLoss = false,
  className,
  "aria-label": ariaLabel,
  labels,
  ...props
}: PaginationProps) {
  const total = Math.max(1, Math.floor(totalPages));
  const clamp = (value: number) => Math.min(total, Math.max(1, Math.round(value)));
  const [internal, setInternal] = useState(() => clamp(defaultPage));
  const current = clamp(page ?? internal);

  const listRef = useRef<HTMLUListElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const [pillStyle, setPillStyle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const msgs = { ...paginationMessages, ...labels };

  const go = (next: number) => {
    const target = clamp(next);
    if (target === current) return;
    if (page === undefined) setInternal(target);
    onPageChange?.(target);
  };

  const handleMouseDown = (e: MouseEvent<HTMLButtonElement>) => {
    if (preventFocusLoss) {
      e.preventDefault();
    }
  };

  const measurePill = useCallback(() => {
    const listEl = listRef.current;
    const activeEl = itemRefs.current.get(current);
    if (!listEl || !activeEl) return;
    const listRect = listEl.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    setPillStyle({
      left: activeRect.left - listRect.left,
      width: activeRect.width,
      ready: true,
    });
  }, [current]);

  useLayoutEffect(() => {
    measurePill();
  }, [measurePill, total, siblings, boundaries, compact]);

  if (total <= 1) return null;

  const items = paginationRange(current, total, siblings, boundaries);
  const controlBase = cn(
    "relative z-10 inline-flex items-center justify-center rounded-full tabular-nums outline-none",
    "transition-[color,background-color,transform] duration-150 ease-out",
    "focus-visible:ring-2 focus-visible:ring-white/30 active:scale-[0.94] motion-reduce:active:scale-100",
    compact ? "h-7 min-w-7 px-1.5 text-[11.5px]" : "h-8 min-w-8 px-2 text-[13px] sm:h-9 sm:min-w-9",
  );

  return (
    <nav
      aria-label={ariaLabel ?? msgs.label}
      className={cn("flex items-center justify-center", className)}
      {...props}
    >
      <ul ref={listRef} className="relative flex items-center gap-0.5 sm:gap-1">
        {/* Spring-gliding current-page pill */}
        {pillStyle.ready && (
          <li
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute top-0 bottom-0 z-0 rounded-full bg-white shadow-sm",
              "transition-[transform,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            )}
            style={{
              transform: `translate3d(${pillStyle.left}px, 0, 0)`,
              width: `${pillStyle.width}px`,
            }}
          />
        )}

        {/* Previous */}
        <li>
          <button
            type="button"
            aria-label={msgs.previous}
            disabled={current === 1}
            onMouseDown={handleMouseDown}
            onClick={() => go(current - 1)}
            className={cn(
              controlBase,
              "text-muted hover:bg-white/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-35",
            )}
          >
            <ChevronLeft className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
          </button>
        </li>

        {/* Page numbers & jump ellipses */}
        {items.map((item) => {
          if (typeof item !== "number") {
            const isBack = item === "ellipsis-start";
            const Chevrons = isBack ? ChevronsLeft : ChevronsRight;
            return (
              <li key={item}>
                <button
                  type="button"
                  aria-label={formatMessage(isBack ? msgs.back : msgs.forward, { count: jump })}
                  onMouseDown={handleMouseDown}
                  onClick={() => go(current + (isBack ? -jump : jump))}
                  className={cn(
                    controlBase,
                    "group text-muted hover:bg-white/[0.06] hover:text-fg",
                  )}
                >
                  <span className="transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0">
                    …
                  </span>
                  <Chevrons
                    className={cn(
                      "absolute opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100",
                      compact ? "h-3.5 w-3.5" : "h-4 w-4",
                    )}
                  />
                </button>
              </li>
            );
          }

          const isCurrent = item === current;
          return (
            <li key={item}>
              <button
                ref={(el) => {
                  if (el) {
                    itemRefs.current.set(item, el);
                  } else {
                    itemRefs.current.delete(item);
                  }
                }}
                type="button"
                aria-label={formatMessage(msgs.page, { page: item })}
                aria-current={isCurrent ? "page" : undefined}
                onMouseDown={handleMouseDown}
                onClick={() => go(item)}
                className={cn(
                  controlBase,
                  isCurrent
                    ? "font-semibold text-[#111113]"
                    : "text-muted hover:bg-white/[0.06] hover:text-fg",
                )}
              >
                {item}
              </button>
            </li>
          );
        })}

        {/* Next */}
        <li>
          <button
            type="button"
            aria-label={msgs.next}
            disabled={current === total}
            onMouseDown={handleMouseDown}
            onClick={() => go(current + 1)}
            className={cn(
              controlBase,
              "text-muted hover:bg-white/[0.06] hover:text-fg disabled:pointer-events-none disabled:opacity-35",
            )}
          >
            <ChevronRight className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
          </button>
        </li>
      </ul>
    </nav>
  );
}
