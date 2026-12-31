import { Check, ExternalLink, Loader2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Keypair } from "@stellar/stellar-sdk";
import { CodeBlock } from "../../components/setup/CodeBlock";
import { SetupInstructions } from "../../components/setup/SetupInstructions";
import { Tabs } from "../../components/ui/Tabs";
import { CopyChannelToken, UnlockChannel } from "../../components/shell/ChannelKey";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { cn } from "../../lib/cn";
import {
  type ChannelStatusResponse,
  fetchChannelStatus,
  formatAssetAmount,
  formatExactAmount,
  openChannelInBrowser,
  shortenAddress,
} from "../../lib/gateway";
import { type MethodProgress, type SetupProgress, loadSetupProgress, saveSetupProgress, startOnboarding } from "../../lib/onboarding";
import { CHAT_MODELS, type MethodId, SETUP_METHODS, buildPrompt } from "../../lib/setup";
import { claimTestnetFaucet, extractWalletErrorMessage } from "../../lib/wallets";
import { useToasts } from "../../components/ui/Toasts";

const POLL_MS = 4_000;
const CHANNEL_ID = /^C[A-Z2-7]{55}$/;

function Step({ number, title, done, last, children }: { number: number; title: string; done?: boolean; last?: boolean; children: ReactNode }) {
  return (
    <li className="relative pb-10 sm:pl-12 last:pb-0">
      {!last && <span aria-hidden className="absolute bottom-0 left-[13px] top-8 hidden w-px bg-line-subtle sm:block" />}
      <div className="flex items-center gap-3">
        <span
          className={cn(
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums sm:absolute sm:left-0 sm:top-0",
            done ? "bg-[var(--green-3)] text-success" : "bg-surface-3 text-fg",
          )}
        >
          {done ? <Check className="h-4 w-4" aria-label="Done" /> : number}
        </span>
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-fg">{title}</h2>
      </div>
      <div className="mt-4 min-w-0">{children}</div>
    </li>
  );
}

export function StartPage() {
  const { session, setSession, activeNetwork, switchNetwork, gatewayUrl, openWalletSheet, channelRevision, bumpChannelRevision } = useAppShell();
  const [progress, setProgress] = useState(loadSetupProgress);
  const method: MethodId = SETUP_METHODS.find((m) => m.id === progress.method)?.id ?? "mcp";
  const stepKey = `${method}:${activeNetwork}`;
  const steps = progress.steps?.[stepKey] ?? {};
  const setupBy = steps.setupBy === "prompt" ? "prompt" : "self";
  const pastedId = steps.pasted ?? "";
  const update = (change: (prev: SetupProgress) => SetupProgress) =>
    setProgress((prev) => {
      const next = change(prev);
      saveSetupProgress({ method: next.method, steps: next.steps });
      return next;
    });
  const remember = (change: Partial<MethodProgress>) =>
    update((prev) => ({ ...prev, steps: { ...prev.steps, [stepKey]: { ...prev.steps?.[stepKey], ...change } } }));
  const [opening, setOpening] = useState<string | null>(null);
  const toasts = useToasts();
  const [status, setStatus] = useState<ChannelStatusResponse | null>(null);

  // A first visit starts on Testnet, where everything is free.
  useEffect(() => {
    if (startOnboarding()) switchNetwork("testnet");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = SETUP_METHODS.find((m) => m.id === method)!;
  const testnet = activeNetwork === "testnet";
  const pasted = pastedId.trim();
  // On Mainnet the agent gets the channel of this page, so there may be nothing to paste.
  const ownsWatched = setupBy === "self" || (!pasted && !testnet);
  const watchedId = steps.doneWith ?? (ownsWatched ? session?.channelId : CHANNEL_ID.test(pasted) ? pasted : undefined);
  const current = status?.channelId === watchedId ? status : null;
  const assetCode = current?.assetCode === "NATIVE" ? "XLM" : (current?.assetCode ?? (testnet ? "XLM" : "USDC"));
  // The channel of this page. A reload keeps it, and on Mainnet it takes the key away.
  const connected = session?.channelId && !(current?.channelId === session.channelId && current.status === "CLOSED") ? session : null;
  const ownChannel =
    connected?.channelId && connected.commitmentSecret
      ? { channelId: connected.channelId, commitmentSecret: connected.commitmentSecret, assetCode }
      : undefined;
  const running = steps.doneWith !== undefined;

  // One channel serves every option, so each one counts only what was used while it was chosen.
  const used = current?.tokensMetered;
  useEffect(() => {
    if (running || used === undefined || !watchedId) return;
    const before = ownsWatched ? steps.before : { channelId: watchedId, tokens: 0 };
    if (before?.channelId !== watchedId) remember({ before: { channelId: watchedId, tokens: used } });
    else if (used > before.tokens) remember({ doneWith: watchedId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, used, watchedId, ownsWatched, stepKey, steps.before?.channelId]);

  function choose(id: MethodId) {
    const key = `${id}:${activeNetwork}`;
    update((prev) => ({ ...prev, method: id, steps: { ...prev.steps, [key]: { ...prev.steps?.[key], before: undefined } } }));
  }

  useEffect(() => {
    if (!watchedId) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const next = await fetchChannelStatus(watchedId, gatewayUrl);
        if (stopped) return;
        setStatus(next);
      } catch {
        // The channel may not be registered yet. Ask again.
      }
      if (!stopped) timer = window.setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [watchedId, gatewayUrl, channelRevision]);

  async function openFreeChannel() {
    try {
      setOpening("Funding a test account…");
      const funder = Keypair.random();
      await claimTestnetFaucet(funder.publicKey());
      setOpening("Opening the channel on Stellar…");
      await openChannelInBrowser({
        network: "testnet",
        gatewayUrl,
        funderPublicKey: funder.publicKey(),
        funderSecret: funder.secret(),
        initialDepositUnits: 10_000_000n,
        onOpened: (opened) => {
          setOpening("Registering with the gateway…");
          setSession({
            mode: "ephemeral",
            walletName: "Testnet test account",
            funderPublicKey: funder.publicKey(),
            funderSecret: funder.secret(),
            commitmentPublicKey: opened.commitmentPublicKey,
            commitmentSecret: opened.commitmentSecret,
            channelId: opened.channelId,
            network: "testnet",
          });
        },
      });
      bumpChannelRevision();
    } catch (err) {
      toasts.fail("The free channel could not be opened.", extractWalletErrorMessage(err));
    } finally {
      setOpening(null);
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Set up your first agent"
        description="Three steps, about two minutes. No account and no API key."
        actions={
          <Tabs
            label="Network"
            options={[
              { id: "testnet", label: "Testnet" },
              { id: "mainnet", label: "Mainnet" },
            ]}
            value={activeNetwork}
            onChange={switchNetwork}
          />
        }
      />

      <ol className="max-w-[860px]">
        <Step number={1} title="Choose what will use Inferenx" done>
          <div role="radiogroup" aria-label="Connection method" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {SETUP_METHODS.map((m) => {
              const active = m.id === method;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => m.id !== method && choose(m.id)}
                  className={cn(
                    "flex items-start gap-3 rounded-card border p-4 text-left transition-colors",
                    active ? "border-fg-secondary bg-surface-2" : "border-line-subtle bg-surface hover:border-line hover:bg-surface-2",
                  )}
                >
                  <m.icon className={cn("mt-0.5 h-4 w-4 shrink-0", active ? "text-fg" : "text-muted")} />
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold text-fg">{m.label}</span>
                    <span className="mt-0.5 block text-[12.5px] leading-snug text-fg-secondary">{m.summary}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Step>

        <Step number={2} title="Set it up" done={running}>
          <Tabs
            label="Who does the setup"
            options={[
              { id: "self", label: "Do it myself" },
              { id: "prompt", label: "Coding Agent" },
            ]}
            value={setupBy}
            onChange={(id) => remember({ setupBy: id })}
          />

          {setupBy === "prompt" ? (
            <div className="mt-5 space-y-4">
              <p className="text-[13px] leading-relaxed text-fg-secondary">
                Paste this into Claude Code, Codex, Cursor or another agent that can run commands.{" "}
                {testnet
                  ? "It opens a free channel by itself. The prompt holds no keys."
                  : "The prompt holds no keys. First give the CLI your Mainnet channel, with the command under “Do it myself”, Terminal."}
              </p>
              <CodeBlock title={`Prompt: ${selected.label}`} code={buildPrompt(method, activeNetwork)} wrap />
            </div>
          ) : (
            <div className="mt-5 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-line-subtle bg-surface p-4">
                <div className="min-w-0 flex-1 basis-[260px]">
                  <p className="text-[13.5px] font-semibold text-fg">
                    {connected?.channelId && !opening
                      ? `Channel ${shortenAddress(connected.channelId, 6, 5)} is ${ownChannel ? "ready" : "open, but locked"}`
                      : "Open a payment channel"}
                  </p>
                  {connected && !ownChannel && !opening ? (
                    <div className="mt-2">
                      <UnlockChannel session={connected} onUnlock={setSession}>
                        <Link to="/app/channels" className="btn inline-flex h-9 items-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]">
                          Manage
                        </Link>
                      </UnlockChannel>
                    </div>
                  ) : (
                  <p className="mt-1 text-[12.5px] leading-relaxed text-fg-secondary">
                    {ownChannel && !opening
                      ? `It is already in the commands below. Its key can spend only what is in this channel.${testnet ? "" : " A reload clears the key, so save the Agent Token."}`
                      : testnet
                        ? "One click makes a test account, funds it with free XLM and deposits 1 XLM."
                        : "Connect a wallet and deposit a small amount. The contract is unaudited, so deposits are capped. You get back what you do not use."}
                  </p>
                  )}
                </div>
                {connected && !ownChannel && !opening ? null : connected && !opening ? (
                  <div className="btn-row flex flex-wrap items-center gap-2">
                    {ownChannel && !testnet && <CopyChannelToken session={connected} assetCode={assetCode} gatewayUrl={gatewayUrl} />}
                    {ownChannel && (
                      <Link to="/app/playground" className="btn inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90">
                        Try it in the Playground
                      </Link>
                    )}
                    <Link to="/app/channels" className="btn inline-flex h-8 items-center rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]">
                      Manage
                    </Link>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={opening !== null}
                    onClick={() => (testnet ? void openFreeChannel() : openWalletSheet())}
                    className="btn inline-flex h-9 w-full items-center justify-center gap-2 rounded-full bg-white px-5 sm:w-auto text-[12.5px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    {opening && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span aria-live="polite">{opening ?? (testnet ? "Open a free channel" : session?.funderPublicKey ? "Open a channel" : "Connect a wallet")}</span>
                  </button>
                )}
              </div>
              <SetupInstructions method={method} locked={Boolean(connected && !ownChannel)} context={{ network: activeNetwork, gatewayUrl, channel: opening ? undefined : ownChannel }} />
            </div>
          )}
        </Step>

        <Step number={3} title="Watch it work" done={running} last>
          {setupBy === "prompt" && (
            <label className="mb-4 block">
              <span className="mb-2 block text-[13px] text-fg-secondary">Paste the channel ID that your agent gives you:</span>
              <input
                value={pastedId}
                onChange={(e) => remember({ pasted: e.target.value, doneWith: undefined })}
                placeholder="C…"
                spellCheck={false}
                aria-invalid={pasted !== "" && !CHANNEL_ID.test(pasted)}
                className="h-10 w-full rounded-control border border-field bg-well px-3.5 text-[13px] text-fg placeholder:text-muted focus:border-fg focus:outline-none"
              />
              {pasted !== "" && !CHANNEL_ID.test(pasted) && (
                <span className="mt-1.5 block text-[12px] text-warning">A channel ID starts with C and has 56 characters.</span>
              )}
            </label>
          )}
          <div className="rounded-card border border-line-subtle bg-surface p-5" aria-live="polite">
            {running && current ? (
              <>
                <p className="text-[15px] font-semibold text-fg">Your agent is running on Inferenx</p>
                <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {[
                    ["Tokens used", current.tokensMetered.toLocaleString()],
                    ["Paid so far", formatExactAmount(current.billedUnits ?? current.latestCommittedUnits, current.assetCode, activeNetwork)],
                    ["Left in the channel", formatAssetAmount(current.balanceUnits, current.assetCode, activeNetwork)],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-[12px] text-muted">{label}</dt>
                      <dd className="mt-1 text-[18px] font-semibold tabular-nums text-fg">{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-4 text-[13px] text-fg-secondary">
                  When you are done, close the channel to get the rest of the deposit back.
                </p>
                <div className="btn-row mt-4 flex flex-wrap items-center gap-2.5">
                  {session?.channelId === current.channelId ? (
                    <Link to="/app/channels" className="btn inline-flex h-8 items-center rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90">
                      Close or manage the channel
                    </Link>
                  ) : null}
                  <a
                    href={`https://stellar.expert/explorer/${testnet ? "testnet" : "public"}/contract/${current.channelId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
                  >
                    See it on Stellar <ExternalLink className="h-3 w-3" />
                  </a>
                  <a href={selected.docs} target="_blank" rel="noreferrer" className="btn inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]">
                    What to do next <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                {session?.channelId !== current.channelId && (
                  <CodeBlock className="mt-4" title="Terminal" code="npx -y @inferenx/cli close" />
                )}
              </>
            ) : (
              <div className="flex items-start gap-3">
                {watchedId ? (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-fg-secondary" />
                ) : (
                  <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-surface-3" />
                )}
                <div>
                  <p className="text-[13.5px] font-medium text-fg">
                    {watchedId ? "Waiting for your agent’s first request" : "Nothing to watch yet"}
                  </p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-fg-secondary">
                    {watchedId
                      ? testnet
                        ? `This updates by itself. If the model is busy, wait a minute or use another free one than ${CHAT_MODELS.testnet}.`
                        : "This updates by itself, a few seconds after the answer."
                      : "Finish step 2, and the first paid request shows up here."}
                  </p>
                </div>
              </div>
            )}
          </div>
        </Step>
      </ol>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line-subtle pt-5 text-[13px] font-medium text-fg-secondary">
        <a href={selected.docs} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-fg">Guide for this method <ExternalLink className="h-3 w-3" /></a>
        <Link to="/app/playground" className="hover:text-fg">Try a model in the browser</Link>
        <Link to="/app" className="hover:text-fg">Skip for now</Link>
      </div>
    </div>
  );
}
