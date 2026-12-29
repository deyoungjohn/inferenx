import { Check, Copy } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { maskSecrets } from "../../lib/setup";

/** Comments, strings and options, in the colours of the code on the docs pages. */
const TOKENS = /(^\s*(?:#|\/\/).*$)|("(?:[^"\\\n]|\\.)*"|'[^'\n]*')|((?<=\s)--?[a-z][\w-]*)/gim;

function highlight(line: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of line.matchAll(TOKENS)) {
    parts.push(line.slice(end, match.index));
    const color = match[1] ? "text-muted" : match[2] ? "text-[#99ffe4]" : "text-[#ffc799]";
    parts.push(<span key={match.index} className={color}>{match[0]}</span>);
    end = match.index + match[0].length;
  }
  parts.push(line.slice(end));
  return parts;
}

/** Shell commands get a prompt sign, which is neither selected nor copied. */
function CodeLines({ code, shell }: { code: string; shell: boolean }) {
  const lines = code.split("\n");
  return lines.map((line, i) => (
    <span key={i}>
      {shell && line.trim() && !line.trimStart().startsWith("#") && !lines[i - 1]?.endsWith("\\") && (
        <span aria-hidden className="select-none text-muted">{"$ "}</span>
      )}
      {highlight(line)}
      {i < lines.length - 1 && "\n"}
    </span>
  ));
}

export function CodeBlock({
  title,
  code,
  secrets = [],
  disabledReason,
  wrap,
  fill,
  className,
}: {
  title: string;
  code: string;
  secrets?: string[];
  /** Shown in place of the copy button while the code still holds placeholders. */
  disabledReason?: string;
  wrap?: boolean;
  /** Takes the height of its parent. What does not fit is scrolled, without a scroll bar. */
  fill?: boolean;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setState("copied");
    } catch {
      setState("failed");
    }
    window.setTimeout(() => setState("idle"), 2000);
  }

  return (
    <div className={cn("min-w-0 overflow-hidden rounded-card border border-line-subtle bg-well text-left", fill && "flex h-full flex-col", className)}>
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-line-subtle pl-4 pr-1.5">
        <span className="truncate text-[12px] font-medium text-fg-secondary">{title}</span>
        {disabledReason ? (
          <span className="pr-2.5 text-[12px] text-muted">{disabledReason}</span>
        ) : (
          <button
            type="button"
            onClick={() => void copy()}
            aria-label={`Copy ${title}`}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-[12px] font-medium text-fg transition-colors hover:bg-surface-3"
          >
            {state === "copied" ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
            <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : "Copy"}</span>
          </button>
        )}
      </div>
      <pre
        tabIndex={0}
        className={cn(
          fill ? "no-scrollbar min-h-0 flex-1 [mask-image:linear-gradient(to_bottom,black_calc(100%-28px),transparent)]" : "max-h-[420px]",
          "overflow-auto p-4 text-[12.5px] leading-[1.75] text-fg",
          wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre",
        )}
      >
        <code>{wrap ? maskSecrets(code, secrets) : <CodeLines code={maskSecrets(code, secrets)} shell={title === "Terminal"} />}</code>
      </pre>
    </div>
  );
}
