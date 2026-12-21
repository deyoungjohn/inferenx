import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Card } from "./Card";

export function KpiCard({
  icon: Icon,
  label,
  value,
  sublabel,
  hint,
  chip,
  tone,
}: {
  icon?: LucideIcon;
  label: string;
  value: string | number;
  sublabel?: string;
  hint?: string;
  chip?: ReactNode;
  tone?: "default" | "success" | "warning" | "danger" | "accent";
}) {
  const sub = sublabel ?? hint;
  const toneClass =
    tone === "success"
      ? "text-success"
      : tone === "warning"
        ? "text-warning"
        : tone === "danger"
          ? "text-danger"
          : tone === "accent"
            ? "text-link"
            : "text-fg";

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
          {label}
        </span>
        {chip ?? (Icon ? <Icon className="h-3.5 w-3.5 text-muted" /> : null)}
      </div>
      <p className={cn("mt-2 font-mono text-[22px] font-semibold tabular-nums leading-tight", toneClass)}>
        {value}
      </p>
      {sub && <p className="mt-1 truncate text-[11px] text-muted">{sub}</p>}
    </Card>
  );
}
