import { Check, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { setGatewayUrl } from "../../lib/gateway";

export function SettingsPage() {
  const { gatewayUrl, activeNetwork, health, refreshHealth, session, setSession } = useAppShell();
  const [urlInput, setUrlInput] = useState(gatewayUrl);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setUrlInput(gatewayUrl);
  }, [gatewayUrl]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setGatewayUrl(urlInput, activeNetwork);
    await refreshHealth(activeNetwork);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Gateway & Session Configuration"
        title="Settings"
        subtitle="Configure the Inferenx gateway endpoint, verify discovery routes, and manage local browser keys."
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <SectionCard
          className="lg:col-span-7"
          title={`Gateway Endpoint (${activeNetwork === "mainnet" ? "Mainnet" : "Testnet"})`}
          subtitle="Point the console at your local dev gateway or hosted deployment for the selected network."
        >
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.05em] text-muted">
                Gateway Base URL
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
                className="w-full rounded-control border border-line bg-well px-3 py-2 text-[12px] text-fg focus:border-accent focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
              >
                {saved ? <Check className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
                {saved ? "Saved & Probed" : "Save & Test Connection"}
              </button>
              <span className="text-[11px] text-muted">
                {health ? `Connected (${health.network})` : "Not connected"}
              </span>
            </div>
          </form>

          <div className="mt-6 border-t border-line-subtle pt-4">
            <p className="text-[11px] font-medium uppercase tracking-[0.05em] text-muted">
              Machine-Readable Discovery Endpoints
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {["/health", "/v1/models", "/llms.txt", "/.well-known/agent.json"].map((ep) => (
                <a
                  key={ep}
                  href={`${gatewayUrl}${ep}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-control border border-line-subtle bg-well px-2.5 py-1 text-[11px] text-link hover:border-line"
                >
                  {ep}
                  <ExternalLink className="h-3 w-3" />
                </a>
              ))}
            </div>
          </div>
        </SectionCard>

        <SectionCard
          className="lg:col-span-5"
          title="Browser Session Storage"
          subtitle="Keys remain strictly in your browser storage and are never sent to Inferenx."
        >
          {session ? (
            <div className="space-y-3 text-[12px]">
              <p className="text-fg-secondary">
                Active session ({activeNetwork}):{" "}
                <strong className="text-fg">{session.walletName ?? session.mode}</strong>
              </p>
              <button
                type="button"
                onClick={() => setSession(null)}
                className="inline-flex items-center gap-1.5 rounded-control border border-[var(--red-7)] bg-[var(--red-3)]/70 px-3.5 py-2 text-[12px] font-medium text-danger transition-colors hover:bg-[var(--red-3)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Stored Session
              </button>
            </div>
          ) : (
            <p className="text-[12px] text-muted">
              No {activeNetwork} session currently stored in this browser.
            </p>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
