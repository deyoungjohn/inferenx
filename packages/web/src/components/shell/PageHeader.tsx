import type { ReactNode } from "react";
import { Card } from "./Card";

export function PageHeader({
  eyebrow,
  title,
  description,
  subtitle,
  action,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  actions?: ReactNode;
}) {
  const desc = description ?? subtitle;
  const right = action ?? actions;

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && (
            <p className="mb-1 font-mono text-[11px] uppercase tracking-[0.06em] text-muted">
              {eyebrow}
            </p>
          )}
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-[24px]">
            {title}
          </h1>
          {desc && <p className="mt-1 text-[13px] text-fg-secondary">{desc}</p>}
        </div>
        {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
      </div>
    </Card>
  );
}
