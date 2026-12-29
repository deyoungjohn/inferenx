/** Pill tabs with a sliding selection. Adapted from beUI (https://beui.dev/components/motion/tabs, MIT). */
import { cancelFrame, frame, motion, MotionConfig, useReducedMotion, type Transition } from "motion/react";
import { useCallback, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "../../lib/cn";

const GLIDE: Transition = { type: "spring", stiffness: 245, damping: 36, mass: 1.2 };
const EASE_OUT = [0.16, 1, 0.3, 1] as const;

export interface TabOption<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  /** Makes the tab a link to another page. Give it to all tabs of a bar or to none. */
  href?: string;
}

const SIZES = {
  sm: { list: "p-[3px]", tab: "px-3 py-1 text-[11.5px]" },
  md: { list: "p-1", tab: "px-3.5 py-1.5 text-[13px]" },
  lg: { list: "p-1.5", tab: "px-6 py-2.5 text-[15px] sm:px-8 sm:text-[16px]" },
};

export function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
  size = "md",
  fill = false,
  className,
}: {
  /** What the tabs choose, for screen readers. */
  label: string;
  options: Array<TabOption<T>>;
  value: T;
  onChange?: (next: T) => void;
  size?: keyof typeof SIZES;
  /** Stretches the tabs over the full width. */
  fill?: boolean;
  className?: string;
}) {
  const layoutId = useId();
  const reduce = useReducedMotion();
  const viewportRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  // Up to three tabs share the width of a phone. More of them scroll.
  const phoneFill = !fill && options.length <= 3;
  const links = options.some((option) => option.href);

  const measure = useCallback(() => {
    const view = viewportRef.current;
    if (!view) return;
    const left = view.scrollLeft > 1;
    const right = view.scrollLeft < view.scrollWidth - view.clientWidth - 1;
    setEdges((before) => (before.left === left && before.right === right ? before : { left, right }));
  }, []);

  // Keeps the selected tab in view, without moving the page.
  useLayoutEffect(() => {
    const view = viewportRef.current;
    const tab = listRef.current?.querySelector<HTMLElement>("[data-active=true]");
    if (!view || !tab) return;
    const frameBox = view.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const delta = box.left < frameBox.left + 28 ? box.left - frameBox.left - 28 : box.right > frameBox.right - 28 ? box.right - frameBox.right + 28 : 0;
    if (delta && view.scrollWidth > view.clientWidth + 1) view.scrollBy({ left: delta, behavior: reduce ? "instant" : "smooth" });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return () => observer.disconnect();
  }, [value, options.length, measure, reduce]);

  // The dark label shows only where the pill is, so letters change colour as it passes them.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    let still = 0;
    let frames = 0;
    let previous: number | undefined;
    const sync = () => {
      const pill = list.querySelector("[data-pill]")?.getBoundingClientRect();
      if (!pill) return cancelFrame(sync);
      const labels = [...list.querySelectorAll<HTMLElement>("[data-label]")];
      const clips = labels.map((node) => {
        const box = node.getBoundingClientRect();
        const left = Math.max(0, Math.min(box.width, pill.left - box.left));
        const right = Math.max(0, Math.min(box.width, box.right - pill.right));
        return left + right >= box.width ? "inset(0 100% 0 0)" : `inset(0 ${right}px 0 ${left}px)`;
      });
      labels.forEach((node, i) => (node.style.clipPath = clips[i]!));
      frames += 1;
      still = previous !== undefined && Math.abs(pill.left - previous) < 0.01 ? still + 1 : 0;
      previous = pill.left;
      if (frames > 2 && still > 2) cancelFrame(sync);
    };
    const start = () => {
      frames = 0;
      still = 0;
      previous = undefined;
      cancelFrame(sync);
      frame.postRender(sync, true);
    };
    start();
    const observer = new ResizeObserver(start);
    observer.observe(list);
    return () => {
      observer.disconnect();
      cancelFrame(sync);
    };
  }, [value, options.length]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (links) return;
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
    const at = tabs.indexOf(event.target as HTMLElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1 + tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    const next = tabs[to % tabs.length]!;
    next.focus();
    next.click();
  };

  const mask = `linear-gradient(to right, ${edges.left ? "transparent, black 32px" : "black, black"}, ${edges.right ? "black calc(100% - 32px), transparent" : "black"})`;
  return (
    <MotionConfig transition={reduce ? { duration: 0 } : GLIDE}>
      <motion.div
        layoutRoot
        className={cn("max-w-full min-w-0 overflow-hidden rounded-full border border-line-subtle bg-surface-2", fill ? "w-full" : "w-full sm:w-fit", className)}
      >
        <motion.div
          ref={viewportRef}
          layoutScroll
          onScroll={measure}
          className="overflow-x-auto"
          style={edges.left || edges.right ? { maskImage: mask } : undefined}
        >
          <div
            ref={listRef}
            role={links ? undefined : "tablist"}
            aria-label={label}
            onKeyDown={onKeyDown}
            className={cn("flex items-center gap-1", fill ? "w-full" : phoneFill ? "w-full sm:w-max" : "w-max min-w-full", SIZES[size].list)}
          >
            {options.map((option) => {
              const active = option.id === value;
              const content = (
                <>
                  {option.icon}
                  {option.label}
                </>
              );
              const inner = (
                <>
                  {content}
                  <span
                    data-label=""
                    aria-hidden
                    className="pointer-events-none absolute inset-0 inline-flex items-center justify-center gap-[inherit] text-[#111113]"
                    style={{ clipPath: "inset(0 100% 0 0)" }}
                  >
                    {content}
                  </span>
                </>
              );
              const style = cn(
                "relative z-10 inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-full font-medium text-fg-secondary outline-none transition-colors hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-muted",
                SIZES[size].tab,
                phoneFill ? "max-sm:px-1 max-[420px]:text-[12.5px]" : !fill && "max-sm:px-2.5",
              );
              return (
                <div key={option.id} data-active={active} className={cn("relative", fill ? "min-w-0 flex-1" : phoneFill ? "min-w-0 flex-1 basis-0 sm:shrink-0 sm:flex-none" : "shrink-0 grow sm:grow-0")}>
                  {active && (
                    <motion.span data-pill="" layoutId={layoutId} layout style={{ borderRadius: 9999 }} className="absolute inset-0 bg-white" />
                  )}
                  {option.href ? (
                    <Link to={option.href} aria-current={active ? "true" : undefined} className={style}>{inner}</Link>
                  ) : (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={active}
                      tabIndex={active ? 0 : -1}
                      onClick={() => onChange?.(option.id)}
                      className={style}
                    >
                      {inner}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </motion.div>
      </motion.div>
    </MotionConfig>
  );
}

/** Content that belongs to a tab. It fades in whenever `id` changes. */
export function TabPanel({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      key={id}
      initial={{ opacity: 0, y: reduce ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: EASE_OUT }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
