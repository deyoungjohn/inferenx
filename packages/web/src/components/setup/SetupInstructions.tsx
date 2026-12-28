import { useState } from "react";
import { cn } from "../../lib/cn";
import { type McpClient, type MethodId, type SetupContext, MCP_CLIENTS, buildSnippets } from "../../lib/setup";
import { CodeBlock } from "./CodeBlock";

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full gap-1 overflow-x-auto rounded-control border border-line-subtle bg-well p-1">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === value}
          onClick={() => onChange(option.id)}
          className={cn(
            "whitespace-nowrap rounded-[6px] px-3 py-1.5 text-[12.5px] font-medium transition-colors",
            option.id === value ? "bg-surface-3 text-fg" : "text-muted hover:text-fg-secondary",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The commands for one method, ready to paste. */
export function SetupInstructions({ method, context }: { method: MethodId; context: SetupContext }) {
  const [client, setClient] = useState<McpClient>("claude");
  return (
    <div className="space-y-5">
      {method === "mcp" && <Segmented label="Your coding agent" options={MCP_CLIENTS} value={client} onChange={setClient} />}
      {buildSnippets(method, context, client).map((snippet, index) => (
        <div key={`${method}-${client}-${index}`}>
          <p className="mb-2 text-[13px] text-fg-secondary">{snippet.text}</p>
          <CodeBlock
            title={snippet.title}
            code={snippet.code}
            secrets={snippet.secrets}
            wrap={snippet.title.startsWith("Prompt")}
            disabledReason={snippet.needsChannel && !context.channel ? "Open a channel first" : undefined}
          />
        </div>
      ))}
    </div>
  );
}
