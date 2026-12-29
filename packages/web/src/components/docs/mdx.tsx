import { Check, ChevronRight, Clipboard, Info, Lightbulb, type LucideIcon, TriangleAlert } from "lucide-react";
import type { MDXComponents } from "mdx/types";
import { Children, type ComponentProps, type ReactElement, type ReactNode, isValidElement, useState } from "react";
import { Link } from "react-router-dom";
import { cn } from "../../lib/cn";
import { DocsIcon } from "./DocsIcon";

const SITE = "https://inferenx.incepture.dev";

/** Links between pages, to the app, and to other sites. */
function DocsLink({ href = "", children, className }: { href?: string; children?: ReactNode; className?: string }) {
  // The app answers on more than one address. Stay on the one that the reader is on.
  const to = href.startsWith(SITE) ? href.slice(SITE.length) || "/" : href.startsWith("/") ? `/docs${href}` : undefined;
  if (to) return <Link to={to} className={className}>{children}</Link>;
  if (href.startsWith("#")) return <a href={href} className={className}>{children}</a>;
  return <a href={href} target="_blank" rel="noreferrer" className={className}>{children}</a>;
}

function CopyButton({ code, label }: { code: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : `Copy ${label}`}
      onClick={() => {
        void navigator.clipboard.writeText(code).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        });
      }}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-3 hover:text-fg"
    >
      {copied ? <Check className="h-4 w-4 text-success" /> : <Clipboard className="h-4 w-4" />}
    </button>
  );
}

interface CodeFrameProps {
  title: string;
  code: string;
  /** Made by our own build from docs/, so it is safe to insert. */
  html: string;
}

function Frame({ header, code, html, label }: { header: ReactNode; code: string; html: string; label: string }) {
  return (
    <div className="docs-code my-5 min-w-0 rounded-[16px] border border-line bg-surface-2 p-0.5">
      <div className="flex min-h-9 items-center justify-between gap-2 pl-4 pr-1">
        <div className="flex min-w-0 gap-4 overflow-x-auto text-[13px] font-medium text-fg">{header}</div>
        <CopyButton code={code} label={label} />
      </div>
      <div className="overflow-hidden rounded-[14px] bg-bg text-[14px] leading-6" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function CodeFrame({ title, code, html }: CodeFrameProps) {
  return <Frame header={<span className="truncate py-2">{title}</span>} code={code} html={html} label={title} />;
}

function CodeGroup({ children }: { children: ReactNode }) {
  const frames = Children.toArray(children).filter(
    (c): c is ReactElement<CodeFrameProps> => isValidElement<CodeFrameProps>(c) && Boolean(c.props.code),
  );
  const [active, setActive] = useState(0);
  const { title, code, html } = frames[active]!.props;
  return (
    <Frame
      label={title}
      code={code}
      html={html}
      header={frames.map((frame, i) => (
        <button
          key={frame.props.title}
          type="button"
          aria-pressed={i === active}
          onClick={() => setActive(i)}
          className={cn(
            "whitespace-nowrap border-b-2 py-2 transition-colors",
            i === active ? "border-fg text-fg" : "border-transparent text-muted hover:text-fg",
          )}
        >
          {frame.props.title}
        </button>
      ))}
    />
  );
}

function callout(Icon: LucideIcon, tone: string) {
  return function Callout({ children }: { children: ReactNode }) {
    return (
      <div className={cn("docs-callout my-5 flex gap-3 rounded-[16px] border px-5 py-4 text-[14px] leading-6", tone)}>
        <Icon aria-hidden className="mt-1 h-4 w-4 shrink-0" />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    );
  };
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="docs-step">
      <p className="docs-step-title">{title}</p>
      <div>{children}</div>
    </li>
  );
}

function Card({ title, icon, href, children }: { title: string; icon: string; href: string; children: ReactNode }) {
  return (
    <DocsLink href={href} className="docs-card block rounded-[16px] border border-line px-6 py-5 transition-colors hover:border-fg-secondary">
      <DocsIcon name={icon} className="h-6 w-6 text-fg" />
      <div className="mt-4 text-[16px] font-semibold text-fg">{title}</div>
      <div className="docs-card-text">{children}</div>
    </DocsLink>
  );
}

function Accordion({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-b border-line last:border-0">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 text-[15px] font-medium leading-6 text-fg transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
        {title}
      </summary>
      <div className="docs-accordion px-5 pb-1 sm:pl-12">{children}</div>
    </details>
  );
}

export const mdxComponents: MDXComponents = {
  a: DocsLink as MDXComponents["a"],
  h2: ({ id, children }: ComponentProps<"h2">) => <h2 id={id}><a href={`#${id}`}>{children}</a></h2>,
  h3: ({ id, children }: ComponentProps<"h3">) => <h3 id={id}><a href={`#${id}`}>{children}</a></h3>,
  table: ({ children }: ComponentProps<"table">) => <div className="my-5 overflow-x-auto"><table>{children}</table></div>,
  CodeFrame,
  CodeGroup,
  Card,
  CardGroup: ({ children }: { children: ReactNode }) => <div className="my-5 grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>,
  Steps: ({ children }: { children: ReactNode }) => <ol className="docs-steps">{children}</ol>,
  Step,
  AccordionGroup: ({ children }: { children: ReactNode }) => <div className="my-5 overflow-hidden rounded-[16px] border border-line">{children}</div>,
  Accordion,
  Note: callout(Info, "border-line bg-surface-2 text-fg"),
  Tip: callout(Lightbulb, "border-[var(--green-7)] bg-[var(--green-3)]/50 text-success"),
  Warning: callout(TriangleAlert, "border-[var(--amber-7)] bg-[var(--amber-3)]/60 text-warning"),
};
