import type { ReactNode } from "react";

export function PageHeader({
  eyebrow: _eyebrow,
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
    <div className="border-b border-line-subtle pb-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-[24px]">
            {title}
          </h1>
          {desc && <p className="mt-1.5 text-[13px] text-fg-secondary">{desc}</p>}
        </div>
        {right && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{right}</div>}
      </div>
    </div>
  );
}
