import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Card } from "./Card";

export function SectionCard({
  id,
  icon: Icon,
  title,
  description,
  subtitle,
  action,
  className,
  popups = false,
  children,
}: {
  id?: string;
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Set when a menu inside may reach past the card, which would cut it off otherwise. */
  popups?: boolean;
  children: ReactNode;
}) {
  const desc = description ?? subtitle;

  return (
    <Card id={id} className={cn(popups ? "z-10" : "overflow-hidden", className)}>
      <div className="flex items-center justify-between gap-4 max-sm:has-[.btn]:flex-col max-sm:has-[.btn]:items-stretch border-b rounded-t-[inherit] border-line-subtle bg-well/60 px-5 py-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {Icon && (
            <Icon className="h-4 w-4 shrink-0 text-muted" />
          )}
          <div className="min-w-0">
            <h2 className="text-[13px] font-medium tracking-[-0.01em] text-fg">{title}</h2>
            {desc && <p className="mt-0.5 text-[12px] text-muted">{desc}</p>}
          </div>
        </div>
        {action && <div className="flex shrink-0 gap-2 whitespace-nowrap">{action}</div>}
      </div>
      <div className="p-5">{children}</div>
    </Card>
  );
}
