import { type ReactNode, type RefObject, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";

const GAP = 8;
const EDGE = 12;
const TALLEST = 430;

/**
 * A menu that floats over the whole page, so that no card can cut it off. It follows its anchor, and
 * opens upwards when there is more room there.
 */
export function FloatingMenu({ anchor, menu, open, className, children }: {
  anchor: RefObject<HTMLElement | null>;
  menu: RefObject<HTMLDivElement | null>;
  open: boolean;
  className?: string;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    const follow = () => {
      const box = anchor.current?.getBoundingClientRect();
      const style = menu.current?.style;
      if (box && style) {
        const below = window.innerHeight - box.bottom - GAP - EDGE;
        const above = box.top - GAP - EDGE;
        const up = below < 240 && above > below;
        style.left = `${box.left}px`;
        style.width = `${box.width}px`;
        style.top = up ? "auto" : `${box.bottom + GAP}px`;
        style.bottom = up ? `${window.innerHeight - box.top + GAP}px` : "auto";
        style.maxHeight = `${Math.min(TALLEST, Math.max(140, up ? above : below))}px`;
        style.transformOrigin = up ? "bottom" : "top";
      }
      // The anchor moves when anything scrolls or grows, so look again in every frame.
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [anchor, menu, open]);

  return createPortal(
    <div
      ref={menu}
      inert={!open}
      className={cn(
        "fixed z-[70] flex flex-col overflow-hidden",
        "transition-[opacity,scale,visibility] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
        open ? "visible scale-100 opacity-100" : "invisible scale-[0.98] opacity-0",
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
