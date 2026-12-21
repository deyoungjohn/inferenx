import {
  ArrowRight,
  Check,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  GitBranch,
  Layers,
  Lock,
  Radio,
  ShieldCheck,
  Terminal,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { InferenxLogo } from "../components/brand/InferenxLogo";
import { VERIFIED_TESTNET_FACTORY } from "../lib/gateway";

const WORKFLOW_STEPS = [
  {
    id: "open",
    title: "Open",
    summary:
      "Lock a small XLM or USDC balance once in a Soroban one-way-channel via Factory::open(). Register your ed25519 commitment key—no accounts, no credit cards.",
    command: "inferenx open --deposit 10000000 --friendbot",
    badge: "1 on-chain tx",
  },
  {
    id: "stream",
    title: "Stream",
    summary:
      "Call OpenAI-compatible /v1/chat/completions. Every N tokens, Inferenx emits an SSE mpp_checkpoint event; your SDK signs a cumulative off-chain voucher in <1 ms.",
    command: 'inferenx chat --model "nvidia/nemotron-3.5-super-vl:free" "Explain Soroban"',
    badge: "0 gas per token",
  },
  {
    id: "settle",
    title: "Settle",
    summary:
      "Batch hundreds of micro-billed turns into a single on-chain settle() withdrawal while the channel stays open, or top_up() seamlessly without interrupting streams.",
    command: "inferenx settle && inferenx topup --amount 5000000",
    badge: "Incremental",
  },
  {
    id: "dispute",
    title: "Dispute",
    summary:
      "Never trust the gateway with custody. Call close_start() at any time, wait the refund_waiting_period ledgers, and call refund() to recover every unspent stroop.",
    command: "inferenx dispute --wait",
    badge: "Non-custodial exit",
  },
] as const;

const WIRE_LOGS = [
  { ts: "00:00.01", kind: "HTTP", text: "POST /v1/chat/completions · X-MPP-Channel: CBPJE3…6XL" },
  { ts: "00:00.14", kind: "SSE", text: 'data: {"choices":[{"delta":{"content":"Soroban"}}]}' },
  { ts: "00:00.28", kind: "CHECKPOINT", text: "event: mpp_checkpoint · requiredCumulative: 11 stroops" },
  { ts: "00:00.29", kind: "COMMIT", text: "POST /v1/channels/…/commit · ed25519 sig verified (0.8 ms)" },
  { ts: "00:00.64", kind: "RECEIPT", text: "event: mpp_receipt · tokens=32+64 · cost=17 stroops · verified=true" },
];

export function LandingPage() {
  const [activeStep, setActiveStep] = useState<string>("open");
  const currentStep = WORKFLOW_STEPS.find((s) => s.id === activeStep) ?? WORKFLOW_STEPS[0];

  return (
    <div className="min-h-dvh bg-bg text-fg selection:bg-[var(--blue-3)] selection:text-link">
      {/* Sticky Expo-style dark header */}
      <header className="sticky top-0 z-40 border-b border-line-subtle/80 bg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1200px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-7">
            <Link to="/" className="flex items-center gap-2.5">
              <InferenxLogo size={26} />
              <span className="text-[15px] font-semibold tracking-[-0.02em] text-fg">
                Inferenx
              </span>
            </Link>
            <nav className="hidden items-center gap-5 text-[13px] font-medium text-fg-secondary md:flex">
              <Link to="/docs" className="transition-colors hover:text-fg">
                Docs
              </Link>
              <Link to="/app/playground" className="transition-colors hover:text-fg">
                Playground
              </Link>
              <Link to="/app/models" className="transition-colors hover:text-fg">
                Models
              </Link>
              <Link to="/app/channels" className="transition-colors hover:text-fg">
                Channels
              </Link>
              <a
                href={`https://stellar.expert/explorer/testnet/contract/${VERIFIED_TESTNET_FACTORY}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 transition-colors hover:text-fg"
              >
                Contract
                <ExternalLink className="h-3 w-3 text-muted" />
              </a>
            </nav>
          </div>
          <div className="flex items-center gap-2.5">
            <a
              href="https://github.com/deyoungjohn/inferenx"
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-full border border-line-subtle bg-surface px-3 py-1.5 text-[12px] font-medium text-fg-secondary transition-colors hover:border-line hover:text-fg sm:inline-flex"
            >
              <GitBranch className="h-3.5 w-3.5" />
              GitHub
            </a>
            <Link
              to="/app"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open App
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* 1. Asymmetric 3-Column Hero (expo.dev layout) */}
        <section className="relative overflow-hidden border-b border-line-subtle">
          <div className="mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-10 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:py-24">
            {/* Left column */}
            <div className="lg:col-span-5">
              <h1 className="text-[40px] font-semibold leading-[1.08] tracking-[-0.03em] text-fg sm:text-[52px]">
                Pay-per-token AI infrastructure
              </h1>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  to="/app/playground"
                  className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-[13px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                >
                  Launch Playground
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  to="/docs"
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-5 py-2.5 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2"
                >
                  Read Docs
                </Link>
              </div>
            </div>

            {/* Center emblem over dot field */}
            <div className="flex items-center justify-center lg:col-span-3">
              <div className="expo-dot-field relative flex h-56 w-56 items-center justify-center rounded-full border border-line-subtle/60">
                <div className="absolute inset-4 rounded-full bg-radial from-white/[0.06] to-transparent" />
                <div className="relative flex h-24 w-24 items-center justify-center rounded-[22px] bg-white shadow-[0_0_50px_rgba(255,255,255,0.14)]">
                  <svg viewBox="0 0 32 32" className="h-14 w-14" fill="none" aria-hidden="true">
                    <path
                      d="M7.5 23.5L15.2 8.5C15.55 7.82 16.45 7.82 16.8 8.5L24.5 23.5"
                      stroke="#111113"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M11.6 18.2H20.4"
                      stroke="#0090ff"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
              </div>
            </div>

            {/* Right column */}
            <div className="lg:col-span-4">
              <Link
                to="/app/channels"
                className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-surface px-3 py-1 text-[11px] font-medium text-fg-secondary transition-colors hover:border-line hover:text-fg"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                <span className="font-semibold text-fg">Live on Testnet</span>
                <span className="text-muted">·</span>
                <span>MPP One-Way Channels</span>
                <ArrowRight className="h-3 w-3 text-muted" />
              </Link>
              <p className="mt-4 text-[15px] leading-[1.6] text-fg-secondary">
                Stream tokens from 480+ AI models over Stellar Soroban payment channels. Sign
                sub-cent ed25519 checkpoints mid-stream with zero API keys, zero credit cards, and
                non-custodial on-chain settlement.
              </p>
            </div>
          </div>

          {/* Ecosystem strip */}
          <div className="border-t border-line-subtle/70 bg-well/60 py-5">
            <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 sm:px-6">
              <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
                BUILT FOR AUTONOMOUS AGENTS &amp; DEVELOPERS
              </span>
              <div className="flex flex-wrap items-center gap-2.5 text-[12px] font-medium text-fg-secondary">
                {[
                  "Stellar Soroban",
                  "MPP Channels",
                  "OpenAI API Compatible",
                  "OpenRouter Catalog",
                  "MCP Server",
                  "A2A / llms.txt",
                ].map((label) => (
                  <span
                    key={label}
                    className="rounded-control border border-line-subtle bg-surface px-3 py-1"
                  >
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 2. Interactive 4-Step Workflow Switcher (expo.dev "Develop/Validate/Deploy/Monitor") */}
        <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6">
          <div className="rounded-card border border-line-subtle bg-surface p-6 shadow-card sm:p-8">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <h2 className="text-[24px] font-semibold tracking-[-0.02em] text-fg sm:text-[28px]">
                  Building blocks for pay-per-token workflows
                </h2>
                <div className="mt-6 space-y-1">
                  {WORKFLOW_STEPS.map((step) => {
                    const active = step.id === activeStep;
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => setActiveStep(step.id)}
                        className={`w-full rounded-control border px-4 py-3 text-left transition-colors ${
                          active
                            ? "border-line bg-surface-2 text-fg"
                            : "border-transparent text-muted hover:bg-surface-2/50 hover:text-fg-secondary"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[15px] font-semibold">{step.title}</span>
                          <span className="font-mono text-[11px] text-link">{step.badge}</span>
                        </div>
                        {active && (
                          <p className="mt-2 text-[13px] leading-[1.55] text-fg-secondary">
                            {step.summary}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right architectural schematic */}
              <div className="flex flex-col justify-between rounded-control border border-line-subtle bg-well p-6 lg:col-span-7">
                <div className="flex items-center justify-between border-b border-line-subtle pb-3">
                  <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-muted">
                    Stage · {currentStep.title}
                  </span>
                  <span className="rounded-full border border-[var(--blue-7)] bg-[var(--blue-3)] px-2.5 py-0.5 font-mono text-[11px] text-link">
                    @stellar/mpp/channel
                  </span>
                </div>

                {/* Schematic nodes */}
                <div className="my-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div
                    className={`rounded-control border p-4 ${
                      activeStep === "open" || activeStep === "dispute"
                        ? "border-accent bg-[var(--blue-3)]/40"
                        : "border-line-subtle bg-surface"
                    }`}
                  >
                    <Layers className="h-4 w-4 text-link" />
                    <p className="mt-2 text-[13px] font-semibold text-fg">Soroban Channel</p>
                    <p className="mt-1 font-mono text-[11px] text-muted">
                      open · top_up · settle · close · refund
                    </p>
                  </div>
                  <div
                    className={`rounded-control border p-4 ${
                      activeStep === "stream"
                        ? "border-accent bg-[var(--blue-3)]/40"
                        : "border-line-subtle bg-surface"
                    }`}
                  >
                    <Radio className="h-4 w-4 text-success" />
                    <p className="mt-2 text-[13px] font-semibold text-fg">Mode A SSE Meter</p>
                    <p className="mt-1 font-mono text-[11px] text-muted">
                      mpp_checkpoint · ed25519 commit
                    </p>
                  </div>
                  <div
                    className={`rounded-control border p-4 ${
                      activeStep === "settle"
                        ? "border-accent bg-[var(--blue-3)]/40"
                        : "border-line-subtle bg-surface"
                    }`}
                  >
                    <Cpu className="h-4 w-4 text-preview" />
                    <p className="mt-2 text-[13px] font-semibold text-fg">Upstream Relay</p>
                    <p className="mt-1 font-mono text-[11px] text-muted">
                      480+ OpenRouter models · BigInt
                    </p>
                  </div>
                </div>

                <div className="rounded-control border border-line-subtle bg-bg px-4 py-3 font-mono text-[12px] text-fg">
                  <span className="mr-2 select-none text-muted">$</span>
                  {currentStep.command}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Bento Feature Grid (expo.dev SDK + warm-amber MCP glow + 2 compact cards) */}
        <section className="mx-auto max-w-[1200px] px-4 py-4 sm:px-6">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Tall left SDK card */}
            <div className="flex flex-col justify-between rounded-card border border-line-subtle bg-surface p-7 shadow-card lg:col-span-5">
              <div>
                <div className="flex h-12 w-12 items-center justify-center rounded-control border border-line bg-surface-2">
                  <Code2 className="h-6 w-6 text-fg" />
                </div>
                <h3 className="mt-6 text-[24px] font-semibold tracking-[-0.02em] text-fg">
                  The Inferenx SDK
                </h3>
                <p className="mt-2 text-[14px] leading-[1.6] text-fg-secondary">
                  Drop-in TypeScript client with automatic HTTP 402 discovery, mid-stream
                  ed25519 checkpoint signing, and cryptographic receipt verification.
                </p>
              </div>
              <div className="mt-6 space-y-4">
                <pre className="overflow-x-auto rounded-control border border-line-subtle bg-well p-4 font-mono text-[12px] leading-relaxed text-fg-secondary">
{`const client = new InferenxClient({
  gatewayUrl, channelId, commitmentKeypair
});
const { receipt } = await client.chatCompletionsStream({
  model: "openai/gpt-4o-mini",
  messages: [{ role: "user", content: "Hello" }]
});`}
                </pre>
                <Link
                  to="/docs"
                  className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                >
                  @inferenx/sdk-client
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* Right column: Warm-amber MCP banner + 2 compact cards */}
            <div className="grid grid-cols-1 gap-5 lg:col-span-7">
              {/* Warm amber glow card matching expo.dev MCP card */}
              <div className="relative overflow-hidden rounded-card border border-line-subtle bg-surface p-7 shadow-card">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[var(--amber-9)]/15 to-transparent"
                />
                <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                  <div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--amber-7)] bg-[var(--amber-3)] px-2.5 py-0.5 font-mono text-[11px] text-warning">
                      <Zap className="h-3 w-3" />
                      MCP + Agent Discovery
                    </span>
                    <h3 className="mt-3 text-[20px] font-semibold tracking-[-0.02em] text-fg">
                      Powering autonomous AI agents
                    </h3>
                    <p className="mt-1.5 max-w-md text-[13px] leading-[1.55] text-fg-secondary">
                      Agents discover pricing via <code className="font-mono">/llms.txt</code> and{" "}
                      <code className="font-mono">/.well-known/agent.json</code>, then call{" "}
                      <code className="font-mono">@inferenx/mcp-server</code> tools directly.
                    </p>
                  </div>
                  <Link
                    to="/docs"
                    className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-link hover:underline"
                  >
                    Connect MCP
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>

              {/* 2 compact cards */}
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="rounded-card border border-line-subtle bg-surface p-6 shadow-card">
                  <Cpu className="h-5 w-5 text-link" />
                  <h4 className="mt-4 text-[16px] font-semibold text-fg">480+ live models</h4>
                  <p className="mt-1.5 text-[13px] leading-[1.55] text-fg-secondary">
                    Dynamic OpenRouter catalog converted to exact BigInt stroops per 1M tokens.
                  </p>
                  <Link
                    to="/app/models"
                    className="mt-4 inline-flex items-center gap-1 text-[12px] font-medium text-link hover:underline"
                  >
                    Browse catalog <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>

                <div className="rounded-card border border-line-subtle bg-surface p-6 shadow-card">
                  <Lock className="h-5 w-5 text-success" />
                  <h4 className="mt-4 text-[16px] font-semibold text-fg">
                    Zero accounts or API keys
                  </h4>
                  <p className="mt-1.5 text-[13px] leading-[1.55] text-fg-secondary">
                    Your Stellar channel contract IS your credential. Unspent funds stay under your
                    key&apos;s unilateral exit control.
                  </p>
                  <Link
                    to="/app/channels"
                    className="mt-4 inline-flex items-center gap-1 text-[12px] font-medium text-link hover:underline"
                  >
                    Inspect channels <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Full-Width 3-Pane Showcase (Mode A Live Inspector) */}
        <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6">
          <div className="text-center">
            <h2 className="text-[28px] font-semibold tracking-[-0.025em] text-fg sm:text-[34px]">
              A payment channel inside every token stream
            </h2>
            <p className="mx-auto mt-2.5 max-w-2xl text-[15px] text-fg-secondary">
              Watch cumulative ed25519 vouchers advance in lockstep with Server-Sent Events—and
              verify every signed receipt locally.
            </p>
            <Link
              to="/app/playground"
              className="mt-4 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline"
            >
              Try live Playground <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 rounded-card border border-line-subtle bg-surface p-5 shadow-card lg:grid-cols-12">
            {/* Pane 1: Channel status */}
            <div className="rounded-control border border-line-subtle bg-well p-4 lg:col-span-3">
              <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-muted">
                Channel State
              </p>
              <p className="mt-2 font-mono text-[12px] text-fg">CBPJE3PS…2ZAH6XL</p>
              <div className="mt-4 space-y-2.5 text-[12px]">
                <div className="flex justify-between">
                  <span className="text-muted">Status</span>
                  <span className="font-mono text-success">OPEN</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Deposited</span>
                  <span className="font-mono tabular-nums text-fg">1.5000000 XLM</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Committed</span>
                  <span className="font-mono tabular-nums text-link">24 stroops</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Exit Window</span>
                  <span className="font-mono tabular-nums text-fg-secondary">10 ledgers</span>
                </div>
              </div>
            </div>

            {/* Pane 2: Token stream */}
            <div className="rounded-control border border-line-subtle bg-well p-4 lg:col-span-4">
              <div className="flex items-center justify-between">
                <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-muted">
                  SSE Stream · Mode A
                </p>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-success">
                  <CheckCircle2 className="h-3 w-3" /> Verified
                </span>
              </div>
              <p className="mt-3 text-[13px] leading-[1.6] text-fg-secondary">
                &ldquo;Soroban one-way channels let an AI agent lock XLM once and stream
                off-chain ed25519 commitments every few tokens—settling on-chain only when
                needed.&rdquo;
              </p>
              <div className="mt-4 flex items-center justify-between border-t border-line-subtle pt-3 font-mono text-[11px] text-muted">
                <span>32 prompt + 64 completion</span>
                <span className="text-fg">17 stroops</span>
              </div>
            </div>

            {/* Pane 3: Wire protocol log */}
            <div className="rounded-control border border-line-subtle bg-well p-4 lg:col-span-5">
              <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-muted">
                Protocol Wire Log
              </p>
              <div className="mt-3 space-y-2 font-mono text-[11px]">
                {WIRE_LOGS.map((entry) => (
                  <div key={entry.ts} className="flex gap-2.5 leading-snug">
                    <span className="shrink-0 text-muted">{entry.ts}</span>
                    <span className="shrink-0 text-link">{entry.kind}</span>
                    <span className="truncate text-fg-secondary">{entry.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 5. 2-Column Trust & Accounting Cards */}
        <section className="mx-auto grid max-w-[1200px] grid-cols-1 gap-5 px-4 pb-16 sm:px-6 md:grid-cols-2">
          <div className="rounded-card border border-line-subtle bg-surface p-7 shadow-card">
            <ShieldCheck className="h-5 w-5 text-success" />
            <h3 className="mt-4 text-[20px] font-semibold tracking-[-0.02em] text-fg">
              Trustless unilateral exit
            </h3>
            <p className="mt-2 text-[14px] leading-[1.6] text-fg-secondary">
              If the gateway ever goes offline or refuses cooperative close, invoke{" "}
              <code className="font-mono text-[12px] text-fg">close_start()</code> directly on
              Soroban. After the refund waiting period,{" "}
              <code className="font-mono text-[12px] text-fg">refund()</code> returns your entire
              unsettled balance.
            </p>
            <div className="mt-5 flex items-center gap-2 font-mono text-[11px] text-success">
              <Check className="h-3.5 w-3.5" />
              Verified on Stellar Testnet · tx 38be2260…cf63
            </div>
          </div>

          <div className="rounded-card border border-line-subtle bg-surface p-7 shadow-card">
            <Terminal className="h-5 w-5 text-link" />
            <h3 className="mt-4 text-[20px] font-semibold tracking-[-0.02em] text-fg">
              Exact BigInt stroop metering
            </h3>
            <p className="mt-2 text-[14px] leading-[1.6] text-fg-secondary">
              Every token is metered with integer ceiling division—zero floating-point rounding
              drift. Cryptographic ed25519 receipts bind request ID, model, token counts, and
              cumulative commitment.
            </p>
            <div className="mt-5 flex items-center gap-2 font-mono text-[11px] text-link">
              <Check className="h-3.5 w-3.5" />
              37/37 automated unit &amp; integration tests passing
            </div>
          </div>
        </section>

        {/* 6. Bold Stacked Metric Strip (expo.dev signature) */}
        <section className="border-y border-line-subtle bg-well/50 py-16">
          <div className="mx-auto max-w-[1200px] space-y-3 px-4 text-center sm:px-6">
            {[
              "480+ live OpenRouter models",
              "0 API keys or credit cards",
              "7-decimal stroop precision",
              "100% verifiable on Stellar",
            ].map((stat) => (
              <p
                key={stat}
                className="text-[28px] font-semibold tracking-[-0.03em] text-fg sm:text-[40px]"
              >
                {stat}
              </p>
            ))}
          </div>
        </section>

        {/* 7. Closing CTA */}
        <section className="mx-auto max-w-[1200px] px-4 py-20 text-center sm:px-6">
          <h2 className="text-[32px] font-semibold tracking-[-0.03em] text-fg sm:text-[44px]">
            Stream AI at sub-cent granularity
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-[15px] text-fg-secondary">
            Open a channel on Stellar Testnet in one click, or inspect the gateway console and
            live model catalog.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/app"
              className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-[13px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open Console
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/docs"
              className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-6 py-2.5 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2"
            >
              Read Quickstart
            </Link>
          </div>
        </section>
      </main>

      {/* Structured Footer */}
      <footer className="border-t border-line-subtle bg-well py-12">
        <div className="mx-auto grid max-w-[1200px] grid-cols-2 gap-8 px-4 sm:px-6 md:grid-cols-4">
          <div className="col-span-2 md:col-span-1">
            <div className="flex items-center gap-2">
              <InferenxLogo size={24} />
              <span className="text-[14px] font-semibold text-fg">Inferenx</span>
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-muted">
              Open-source pay-per-token AI inference gateway over Stellar MPP one-way payment
              channels.
            </p>
          </div>

          <div>
            <p className="text-[12px] font-semibold text-fg">Console</p>
            <ul className="mt-3 space-y-2 text-[12px] text-fg-secondary">
              <li>
                <Link to="/app" className="hover:text-fg">
                  Overview
                </Link>
              </li>
              <li>
                <Link to="/app/playground" className="hover:text-fg">
                  Playground
                </Link>
              </li>
              <li>
                <Link to="/app/channels" className="hover:text-fg">
                  Channels
                </Link>
              </li>
              <li>
                <Link to="/app/models" className="hover:text-fg">
                  Models
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <p className="text-[12px] font-semibold text-fg">Developers</p>
            <ul className="mt-3 space-y-2 text-[12px] text-fg-secondary">
              <li>
                <Link to="/docs" className="hover:text-fg">
                  Documentation
                </Link>
              </li>
              <li>
                <a
                  href="https://github.com/deyoungjohn/inferenx"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-fg"
                >
                  GitHub Repository
                </a>
              </li>
              <li>
                <Link to="/app/settings" className="hover:text-fg">
                  Gateway Settings
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <p className="text-[12px] font-semibold text-fg">Stellar Testnet</p>
            <ul className="mt-3 space-y-2 text-[12px] text-fg-secondary">
              <li>
                <a
                  href={`https://stellar.expert/explorer/testnet/contract/${VERIFIED_TESTNET_FACTORY}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-fg"
                >
                  Channel Factory
                </a>
              </li>
              <li>
                <span className="font-mono text-[11px] text-muted">MIT License · Full Orbit</span>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
