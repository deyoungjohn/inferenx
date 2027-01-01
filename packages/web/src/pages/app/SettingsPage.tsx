import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { setGatewayUrl } from "../../lib/gateway";
import { useToasts } from "../../components/ui/Toasts";

export function SettingsPage() {
  const { gatewayUrl, activeNetwork, health, refreshHealth, session, setSession } = useAppShell();
  const [urlInput, setUrlInput] = useState(gatewayUrl);
  const [saved, setSaved] = useState(false);
  const toasts = useToasts();
  const network = useRef(activeNetwork);
  network.current = activeNetwork;

  useEffect(() => {
    setUrlInput(gatewayUrl);
  }, [gatewayUrl]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      setGatewayUrl(urlInput, activeNetwork);
    } catch (err) {
      toasts.fail("The gateway URL was not saved.", err instanceof Error ? err.message : undefined);
      return;
    }
    await refreshHealth();
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <SectionCard className="lg:col-span-7" title="Gateway endpoint">
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-fg-secondary">
                Gateway URL
              </label>
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder={
                  activeNetwork === "mainnet"
                    ? "https://api.inferenx.incepture.dev"
                    : "https://testnet-api.inferenx.incepture.dev"
                }
                className="w-full rounded-control border border-field bg-well px-3 py-2 text-[12.5px] text-fg focus:border-fg focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                className="btn inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
              >
                {saved ? "Saved" : "Save endpoint"}
              </button>
              {!health && (
                <span className="text-[12px] text-warning">Gateway unreachable</span>
              )}
            </div>
          </form>

          <div className="mt-6 border-t border-line-subtle pt-4">
            <p className="text-[12px] font-medium text-fg-secondary">Discovery endpoints</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
              {["/health", "/v1/models", "/llms.txt", "/.well-known/agent.json", "/.well-known/agent-card.json", "/.well-known/mpp.json"].map((ep) => (
                <a
                  key={ep}
                  href={`${gatewayUrl}${ep}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] text-fg-secondary hover:text-fg hover:underline"
                >
                  <code>{ep}</code>
                  <ExternalLink className="h-3 w-3 text-muted" />
                </a>
              ))}
            </div>
          </div>
        </SectionCard>

        <SectionCard className="lg:col-span-5" title="Browser session storage">
          {session ? (
            <div className="space-y-4 text-[12.5px]">
              <p className="text-fg-secondary">
                Connected wallet:{" "}
                <strong className="font-medium text-fg">{session.walletName ?? session.mode}</strong>
              </p>
              <button
                type="button"
                onClick={() => {
                  setSession(null);
                  toasts.tell("Session cleared", "This browser has forgotten the wallet and the channel.", {
                    label: "Undo",
                    // Sessions belong to a network, so it cannot come back on the other one.
                    onClick: () => network.current === activeNetwork && setSession(session),
                  });
                }}
                className="btn inline-flex h-8 items-center rounded-full bg-[var(--red-3)] px-4 text-[12px] font-medium text-danger transition-colors hover:bg-[#4e1821]"
              >
                Clear stored session
              </button>
            </div>
          ) : (
            <p className="text-[12.5px] text-muted">
              No session currently stored in this browser.
            </p>
          )}
        </SectionCard>

        <SectionCard className="lg:col-span-12" title="Setup guide">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-[12.5px] text-fg-secondary">
              Connect a coding agent, the terminal or your own code to Inferenx, with commands and prompts to copy.
            </p>
            <Link
              to="/app/start"
              className="btn inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open setup guide
            </Link>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
