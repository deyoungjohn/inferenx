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
  children,
}: {
  id?: string;
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const desc = description ?? subtitle;

  return (
    <Card id={id} className={cn("p-5", className)}>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          {Icon && (
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-line-subtle bg-surface-2 text-fg-secondary">
              <Icon className="h-3.5 w-3.5" />
            </span>
          )}
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-fg">{title}</h2>
            {desc && <p className="mt-0.5 text-[12px] text-muted">{desc}</p>}
          </div>
        </div>
        {action && <div className="shrink-0 whitespace-nowrap">{action}</div>}
      </div>
      {children}
    </Card>
  );
}
