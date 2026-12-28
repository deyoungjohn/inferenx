import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { buildPrompt } from "../../lib/setup";
import { CodeBlock } from "./CodeBlock";
import { Segmented } from "./SetupInstructions";

const TERMINAL = `npx -y @inferenx/cli open --faucet --network testnet
npx -y @inferenx/cli chat "Explain payment channels in one sentence."
npx -y @inferenx/cli close`;

/** The shortest way to a paid answer, on the landing page. */
export function QuickSetup() {
  const [tab, setTab] = useState<"prompt" | "terminal">("terminal");
  return (
    <section className="border-b border-line-subtle">
      <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-start gap-8 px-4 py-16 sm:px-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <h2 className="text-[30px] font-bold leading-[1.12] tracking-[-0.015em] text-fg sm:text-[36px]">
            Your first paid answer, in three commands
          </h2>
          <p className="mt-4 max-w-md text-[15.5px] leading-[1.6] text-fg-secondary">
            Open a free Testnet channel, ask a question, and get back what you did not spend. Or hand the job to
            your coding agent.
          </p>
          <Link to="/app/start" className="mt-5 inline-flex items-center gap-1.5 text-[14px] font-medium text-fg underline-offset-4 hover:underline">
            Connect Claude Code, Cursor or your own code <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="min-w-0 space-y-3 lg:col-span-7">
          <Segmented
            label="How to start"
            options={[
              { id: "terminal", label: "Terminal" },
              { id: "prompt", label: "Prompt for a coding agent" },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === "terminal" ? (
            <CodeBlock title="Terminal" code={TERMINAL} />
          ) : (
            <CodeBlock title="Prompt" code={buildPrompt("cli", "testnet")} wrap />
          )}
        </div>
      </div>
    </section>
  );
}
