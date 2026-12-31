import { Fragment, type ReactNode } from "react";

/** Bold and code, as models write them. Everything stays text, so an answer cannot add anything else to the page. */
function inline(line: string): ReactNode[] {
  return line.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((part, i) => {
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>;
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) return <code key={i} className="font-code text-[0.92em]">{part.slice(1, -1)}</code>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** An answer of a model, with its headings, lists, bold and code. Code blocks keep their lines as they are. */
export function AnswerText({ text, className }: { text: string; className?: string }) {
  let inCode = false;
  const lines = text.split("\n").flatMap((line, i): ReactNode[] => {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      return [];
    }
    if (inCode) return [<span key={i} className="font-code block min-h-[1lh] text-[0.92em]">{line}</span>];
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) return [<strong key={i} className="block min-h-[1lh] font-semibold">{inline(heading[1]!.replace(/\*\*/g, ""))}</strong>];
    return [<span key={i} className="block min-h-[1lh]">{inline(line.replace(/^(\s*)[-*]\s+/, "$1• "))}</span>];
  });
  return <div className={className}>{lines}</div>;
}
