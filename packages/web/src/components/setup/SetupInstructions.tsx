import { useState } from "react";
import { type McpClient, type MethodId, type SetupContext, MCP_CLIENTS, buildSnippets } from "../../lib/setup";
import { TabPanel, Tabs } from "../ui/Tabs";
import { CodeBlock } from "./CodeBlock";

/** The commands for one method, ready to paste. */
export function SetupInstructions({ method, context }: { method: MethodId; context: SetupContext }) {
  const [client, setClient] = useState<McpClient>("claude");
  return (
    <div className="space-y-5">
      {method === "mcp" && <Tabs label="Your coding agent" options={MCP_CLIENTS} value={client} onChange={setClient} />}
      <TabPanel id={`${method}-${client}`} className="space-y-5">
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
      </TabPanel>
    </div>
  );
}
