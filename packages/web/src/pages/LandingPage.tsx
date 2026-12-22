import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Pause,
  Play,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import inferenxLogoSvg from "../assets/inferenx.svg";
import mcpPng from "../assets/logos/stack/mcp.png";
import openrouterSvg from "../assets/logos/stack/openrouter.svg";
import sorobanSvg from "../assets/logos/stack/soroban.svg";
import stellarSvg from "../assets/logos/stack/stellar.svg";
import { InferenxLogo } from "../components/brand/InferenxLogo";
import {
  AgentStackGraphic,
  ConsoleWorkflowMockup,
  HeroStarburst,
  HubSpokeGraphic,
  IsometricWorkflowGraphic,
  LatencyAreaChart,
  ModelMarquee50,
  StablecoinArcMarquee,
  StackedSettlementCard,
} from "../components/landing/LandingVisuals";
import { VERIFIED_TESTNET_FACTORY } from "../lib/gateway";

const WORKFLOW_STEPS = [
  {
    id: "open",
    title: "Open",
    summary:
      "Lock XLM or USDC once in a Soroban one-way payment channel. Your commitment key authorizes streaming spend without accounts or credit cards.",
  },
  {
    id: "stream",
    title: "Stream",
    summary:
      "Stream from 480+ models over standard SSE. Mid-stream checkpoints advance your cumulative off-chain ed25519 voucher in under a millisecond.",
  },
  {
    id: "settle",
    title: "Settle",
    summary:
      "Claim accrued stroops incrementally on-chain while the channel stays open, or top up live without interrupting active agent sessions.",
  },
  {
    id: "dispute",
    title: "Dispute",
    summary:
      "Non-custodial by design. Trigger unilateral close at any time and recover every unspent stroop directly from Soroban after the exit window.",
  },
] as const;

const INFRA_STACK = [
  { name: "Stellar", icon: stellarSvg },
  { name: "Soroban", icon: sorobanSvg },
  { name: "MPP Channels", icon: inferenxLogoSvg },
  { name: "OpenRouter", icon: openrouterSvg },
  { name: "MCP Protocol", icon: mcpPng },
];

export function LandingPage() {
  const [activeStep, setActiveStep] = useState<string>("open");
  const [autoCycle, setAutoCycle] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<"checkpoints" | "settlements">("checkpoints");

  useEffect(() => {
    if (!autoCycle) return;
    const ids = WORKFLOW_STEPS.map((s) => s.id);
    const t = setInterval(() => {
      setActiveStep((prev) => ids[(ids.indexOf(prev as (typeof ids)[number]) + 1) % ids.length]);
    }, 5500);
    return () => clearInterval(t);
  }, [autoCycle]);

  return (
    <div className="min-h-dvh bg-bg text-fg selection:bg-[var(--blue-3)] selection:text-link">
      {/* Sticky Expo-style dark header */}
      <header className="sticky top-0 z-40 border-b border-line-subtle/80 bg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-8">
            <Link to="/" className="flex items-center gap-2.5">
              <InferenxLogo size={28} />
              <span className="text-[16px] font-semibold tracking-[-0.02em] text-fg">
                Inferenx
              </span>
            </Link>
            <nav className="hidden items-center gap-6 text-[14px] font-medium text-fg-secondary md:flex">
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
                <ExternalLink className="h-3.5 w-3.5 text-muted" />
              </a>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="https://github.com/deyoungjohn/inferenx"
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1.5 rounded-full border border-line-subtle bg-surface px-3.5 py-1.5 text-[13px] font-medium text-fg-secondary transition-colors hover:border-line hover:text-fg sm:inline-flex"
            >
              <GitBranch className="h-3.5 w-3.5" />
              GitHub
            </a>
            <Link
              to="/app"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open App
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* 1. Asymmetric 3-Column Hero with Radial Starburst */}
        <section className="relative overflow-hidden border-b border-line-subtle">
          <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-center gap-10 px-4 py-20 sm:px-6 lg:grid-cols-12 lg:py-28">
            <div className="lg:col-span-5">
              <h1 className="text-[46px] font-bold leading-[1.04] tracking-[-0.035em] text-fg sm:text-[58px]">
                Pay-per-token AI infrastructure
              </h1>
              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                <Link
                  to="/app/playground"
                  className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-[14px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                >
                  Launch Playground
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  to="/docs"
                  className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-6 py-3 text-[14px] font-medium text-fg transition-colors hover:bg-surface-2"
                >
                  Read Docs
                </Link>
              </div>
            </div>

            <div className="flex items-center justify-center lg:col-span-3">
              <HeroStarburst />
            </div>

            <div className="lg:col-span-4">
              <Link
                to="/app/channels"
                className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-surface px-3.5 py-1.5 text-[12.5px] font-medium text-fg-secondary transition-colors hover:border-line hover:text-fg"
              >
                <span className="h-2 w-2 rounded-full bg-success" />
                <span className="font-semibold text-fg">Live on Testnet</span>
                <span className="text-muted">·</span>
                <span>MPP Channels</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted" />
              </Link>
              <p className="mt-5 text-[16.5px] leading-[1.6] text-fg-secondary">
                Stream tokens from 480+ AI models over Stellar Soroban payment channels. Sign
                sub-cent commitments mid-stream with zero API keys, zero credit cards, and
                non-custodial on-chain settlement.
              </p>
            </div>
          </div>
        </section>

        {/* 2. Big Curved 4-Step Workflow Section (matching expo.dev image_17660c.png) */}
        <section className="mx-auto max-w-[1240px] px-4 py-16 sm:px-6">
          <div className="rounded-[32px] border border-white/[0.04] bg-[#141517] px-8 py-14 sm:px-14 sm:py-16">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
              <div className="flex flex-col justify-between lg:col-span-5">
                <h2 className="text-[36px] font-bold leading-[1.08] tracking-[-0.03em] text-[#edeef0] sm:text-[44px]">
                  Building blocks
                  <br />
                  for pay-per-token
                  <br />
                  workflows
                </h2>

                <div className="mt-12 space-y-5">
                  {WORKFLOW_STEPS.map((step) => {
                    const active = step.id === activeStep;
                    return (
                      <div key={step.id}>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setActiveStep(step.id)}
                            className={`text-left text-[24px] tracking-[-0.02em] transition-colors ${
                              active
                                ? "font-semibold text-white"
                                : "font-medium text-[#8b9098] hover:text-[#c5c9d0]"
                            }`}
                          >
                            {step.title}
                          </button>
                          {active && (
                            <button
                              type="button"
                              onClick={() => setAutoCycle((p) => !p)}
                              aria-label={
                                autoCycle ? "Pause workflow cycle" : "Resume workflow cycle"
                              }
                              className="flex h-6 w-6 items-center justify-center rounded-full border-[1.5px] border-[#3b9eff] text-[#3b9eff] transition-colors hover:bg-[#0d2847]"
                            >
                              {autoCycle ? (
                                <Pause className="h-3 w-3 fill-current" />
                              ) : (
                                <Play className="h-3 w-3 fill-current" />
                              )}
                            </button>
                          )}
                        </div>
                        {active && (
                          <p className="mt-3 max-w-[400px] text-[16px] font-[450] leading-[1.6] text-[#9ea3ab]">
                            {step.summary}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-7">
                <IsometricWorkflowGraphic activeStage={activeStep} />
              </div>
            </div>
          </div>
        </section>

        {/* 3. Expo-Scale Bento Grid (matching image_88ff67.png 1:1) */}
        <section className="mx-auto max-w-[1240px] px-4 py-4 sm:px-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Tall Left SDK Card with User's Real Logo & Clean Pill Button (No Icon) */}
            <div className="flex min-h-[580px] flex-col items-center justify-between rounded-[32px] border border-white/[0.04] bg-[#141517] px-8 py-14 text-center sm:px-12 lg:col-span-5">
              <div className="relative my-4 flex h-56 w-56 items-center justify-center">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-full bg-radial from-white/[0.10] to-transparent blur-2xl"
                />
                <img
                  src={inferenxLogoSvg}
                  alt="Inferenx SDK"
                  className="relative h-48 w-48 rounded-[38px] object-contain shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
                />
              </div>

              <div className="mt-6">
                <h3 className="text-[36px] font-bold leading-[1.08] tracking-[-0.03em] text-fg sm:text-[42px]">
                  The Inferenx SDK
                </h3>
                <p className="mx-auto mt-3.5 max-w-[320px] text-[16.5px] leading-[1.55] text-fg-secondary">
                  One TypeScript package for HTTP 402 discovery, streaming checkpoints, and
                  cryptographic receipts.
                </p>
                <a
                  href="https://github.com/deyoungjohn/inferenx"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-8 inline-flex items-center justify-center rounded-full bg-white px-7 py-3 text-[14.5px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                >
                  deyoungjohn/inferenx
                </a>
              </div>
            </div>

            {/* Right Column: Top x402 MCP Card + 2 Large Bottom Marquee Cards */}
            <div className="grid grid-cols-1 gap-6 lg:col-span-7">
              {/* Top-Right: "Powering AI agents over x402" with stacked Agy/Codex/Claude + MCP on top */}
              <div className="relative flex min-h-[215px] items-center overflow-hidden rounded-[32px] border border-white/[0.04] bg-[#141517] px-8 py-8 sm:px-10">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-tr from-[#d97706]/18 via-[#0090ff]/16 to-[#0090ff]/24 blur-xl"
                />
                <div className="relative flex w-full flex-col items-start gap-6 sm:flex-row sm:items-center">
                  <AgentStackGraphic />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[24px] font-semibold tracking-[-0.025em] text-fg sm:text-[26px]">
                      Powering AI agents over x402
                    </h3>
                    <Link
                      to="/docs#agents"
                      className="mt-3 inline-flex items-center rounded-full border border-white/10 bg-[#26282d]/90 px-4 py-1.5 text-[13.5px] font-medium text-fg transition-colors hover:bg-[#31343b]"
                    >
                      Try the Inferenx MCP connector
                    </Link>
                  </div>
                </div>
              </div>

              {/* Bottom 2 Large Bento Cards */}
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                {/* 3-Column Vertical Marquee of 50 AI Model Logos */}
                <Link
                  to="/app/models"
                  className="group flex min-h-[345px] flex-col justify-between overflow-hidden rounded-[32px] border border-white/[0.04] bg-[#141517] px-6 pt-6 pb-8 text-center transition-colors hover:border-white/10"
                >
                  <ModelMarquee50 />
                  <div className="mt-5">
                    <h4 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.025em] text-fg sm:text-[24px]">
                      480+ live models
                      <br />
                      one channel away
                    </h4>
                  </div>
                </Link>

                {/* Rotating Arc Marquee of 5 True Supported Stellar Stablecoins */}
                <Link
                  to="/app/channels"
                  className="group flex min-h-[345px] flex-col justify-between overflow-hidden rounded-[32px] border border-white/[0.04] bg-[#141517] px-6 pt-6 pb-8 text-center transition-colors hover:border-white/10"
                >
                  <StablecoinArcMarquee />
                  <div className="mt-4">
                    <h4 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.025em] text-fg sm:text-[24px]">
                      5 stablecoins
                      <br />
                      supported
                    </h4>
                    <p className="text-caption mt-1.5 font-mono text-[11.5px] text-muted">
                      USDC · EURC · PYUSD · USDT0 · USDe
                    </p>
                  </div>
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Infrastructure Stack Divider with Real Public Web Icons (image_8878d9.png) */}
        <section className="mx-auto max-w-[1240px] px-4 py-20 text-center sm:px-6">
          <h2 className="text-[36px] font-bold tracking-[-0.03em] text-fg sm:text-[44px]">
            Infrastructure for your agents
          </h2>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-7 text-[15px] font-medium text-fg-secondary">
            {INFRA_STACK.map((item) => (
              <span key={item.name} className="inline-flex items-center gap-2.5">
                <img
                  src={item.icon}
                  alt={item.name}
                  className="h-5 w-5 rounded-[4px] object-contain"
                />
                {item.name}
              </span>
            ))}
          </div>
          <Link
            to="/docs"
            className="mt-8 inline-flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-[14px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
          >
            Learn more
          </Link>
        </section>

        {/* 5. 2-Column Feature Cards — 1:1 replication of image_17d365.png */}
        <section className="mx-auto grid max-w-[1240px] grid-cols-1 gap-6 px-4 pb-16 sm:px-6 md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-[32px] border border-white/[0.03] bg-[#141517] px-8 py-14 text-center sm:px-12 sm:py-16">
            <HubSpokeGraphic />
            <div className="mt-10">
              <h3 className="text-[34px] font-bold leading-[1.1] tracking-[-0.03em] text-[#edeef0] sm:text-[38px]">
                One channel
                <br />
                on every interface
              </h3>
              <p className="mx-auto mt-4 max-w-[360px] text-[15px] leading-[1.6] text-[#9ea3ab]">
                Fund a single Soroban payment channel and reuse it across CLI, TypeScript SDK, and
                autonomous MCP agents.
              </p>
              <Link
                to="/app/channels"
                className="mt-5 inline-flex items-center gap-1 text-[15px] font-medium text-[#52a8ff] transition-colors hover:text-[#70b8ff]"
              >
                Learn more <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-[32px] border border-white/[0.03] bg-[#141517] px-8 py-14 text-center sm:px-12 sm:py-16">
            <StackedSettlementCard />
            <div className="mt-10">
              <h3 className="text-[34px] font-bold leading-[1.1] tracking-[-0.03em] text-[#edeef0] sm:text-[38px]">
                Settle on-chain
                <br />
                without dropping streams
              </h3>
              <p className="mx-auto mt-4 max-w-[360px] text-[15px] leading-[1.6] text-[#9ea3ab]">
                Claim accrued vouchers incrementally on Stellar Soroban while keeping live AI
                sessions open and uninterrupted.
              </p>
              <Link
                to="/app/channels"
                className="mt-5 inline-flex items-center gap-1 text-[15px] font-medium text-[#52a8ff] transition-colors hover:text-[#70b8ff]"
              >
                Learn more <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </section>

        {/* 6. Full-Width 3-Pane Visual Showcase */}
        <section className="mx-auto max-w-[1240px] px-4 py-14 sm:px-6">
          <div className="text-center">
            <h2 className="text-[34px] font-bold tracking-[-0.03em] text-fg sm:text-[42px]">
              A payment channel in your agent&apos;s hands
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-[16px] text-fg-secondary">
              Every token chunk advances a signed off-chain voucher—with live receipts and on-chain
              proofs attached automatically.
            </p>
            <Link
              to="/app/playground"
              className="mt-4 inline-flex items-center gap-1 text-[15px] font-medium text-[#52a8ff] hover:text-[#70b8ff]"
            >
              Open Playground <ChevronRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="mt-10 grid grid-cols-1 items-center gap-6 rounded-[32px] border border-white/[0.04] bg-[#141517] p-7 shadow-card sm:p-9 lg:grid-cols-12">
            <div className="space-y-3.5 lg:col-span-4">
              <div className="rounded-[16px] border border-line-subtle bg-well p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[14px] font-semibold text-fg">MPP Channel Session</p>
                  <span className="text-caption rounded-full bg-[var(--green-3)] px-2.5 py-0.5 font-mono text-[10.5px] text-success">
                    OPEN
                  </span>
                </div>
                <p className="text-caption mt-1 font-mono text-[11.5px] text-muted">
                  CBPJE3PS…2ZAH6XL
                </p>
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line-subtle pt-3">
                  <div>
                    <p className="text-caption text-[10.5px] text-muted">Deposited</p>
                    <p className="font-mono text-[14px] font-semibold tabular-nums text-fg">
                      1.50 XLM
                    </p>
                  </div>
                  <div>
                    <p className="text-caption text-[10.5px] text-muted">Committed</p>
                    <p className="font-mono text-[14px] font-semibold tabular-nums text-link">
                      24 stroops
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3.5">
                <div className="rounded-[14px] border border-line-subtle bg-well p-3.5">
                  <p className="text-caption font-mono text-[10.5px] text-success">ed25519 ✓</p>
                  <p className="mt-1 text-[13px] font-semibold text-fg">Signed Receipt</p>
                  <p className="text-caption text-[11px] text-muted">96 tokens · 17 str</p>
                </div>
                <div className="rounded-[14px] border border-line-subtle bg-well p-3.5">
                  <p className="text-caption font-mono text-[10.5px] text-link">Soroban ✓</p>
                  <p className="mt-1 text-[13px] font-semibold text-fg">Settle Proof</p>
                  <p className="text-caption text-[11px] text-muted">tx 831117…47e1</p>
                </div>
              </div>
            </div>

            <div className="flex justify-center lg:col-span-4">
              <div className="w-full max-w-[290px] rounded-[32px] border-2 border-line bg-bg p-5 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
                <div className="mx-auto mb-4 h-1.5 w-16 rounded-full bg-surface-3" />
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-fg">Live Stream</span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success" />
                    Mode A
                  </span>
                </div>
                <div className="mt-3.5 rounded-[14px] border border-line-subtle bg-surface p-4">
                  <p className="text-[13.5px] leading-[1.6] text-fg-secondary">
                    Soroban payment channels meter AI streams down to a single stroop—settling
                    on-chain only when needed.
                  </p>
                </div>
                <div className="mt-4 space-y-2">
                  <div className="flex justify-between font-mono text-[11.5px]">
                    <span className="text-caption text-muted">Metered spend</span>
                    <span className="font-semibold text-fg">17 stroops</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
                    <div className="h-full w-2/3 rounded-full bg-accent" />
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-[16px] border border-line-subtle bg-well p-4 lg:col-span-4">
              <div className="grid grid-cols-2 gap-1 rounded-control bg-surface p-1 text-[12.5px]">
                <button
                  type="button"
                  onClick={() => setInspectorTab("checkpoints")}
                  className={`rounded-[7px] py-1.5 font-medium transition-colors ${
                    inspectorTab === "checkpoints"
                      ? "bg-white text-[#111113]"
                      : "text-fg-secondary hover:text-fg"
                  }`}
                >
                  Checkpoints
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab("settlements")}
                  className={`rounded-[7px] py-1.5 font-medium transition-colors ${
                    inspectorTab === "settlements"
                      ? "bg-white text-[#111113]"
                      : "text-fg-secondary hover:text-fg"
                  }`}
                >
                  Settlements
                </button>
              </div>
              <div className="mt-4 space-y-3 text-[12.5px]">
                {(inspectorTab === "checkpoints"
                  ? [
                      { t: "00:00.14", label: "Prompt metered", val: "32 tokens" },
                      { t: "00:00.28", label: "Checkpoint #1 signed", val: "11 stroops" },
                      { t: "00:00.46", label: "Checkpoint #2 signed", val: "17 stroops" },
                      { t: "00:00.64", label: "Receipt verified", val: "ed25519 ✓" },
                    ]
                  : [
                      { t: "Open", label: "Factory::open()", val: "1.00 XLM" },
                      { t: "Top-Up", label: "Channel::top_up()", val: "+0.50 XLM" },
                      { t: "Settle", label: "Channel::settle()", val: "17 stroops" },
                      { t: "Close", label: "Channel::close()", val: "Refunded ✓" },
                    ]
                ).map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between border-b border-line-subtle/60 pb-2.5 last:border-0 last:pb-0"
                  >
                    <div>
                      <span className="text-caption mr-2 font-mono text-[10.5px] text-muted">
                        {row.t}
                      </span>
                      <span className="font-medium text-fg">{row.label}</span>
                    </div>
                    <span className="font-mono text-[11.5px] font-medium text-link">{row.val}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 7. 2-Column Visual Cards: Unilateral Exit Stepper + REAL SVG Observability Chart */}
        <section className="mx-auto grid max-w-[1240px] grid-cols-1 gap-6 px-4 py-12 sm:px-6 md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-[32px] border border-white/[0.04] bg-[#141517] px-8 py-14 text-center sm:px-12">
            <div>
              <h3 className="text-[32px] font-bold leading-[1.1] tracking-[-0.03em] text-fg sm:text-[36px]">
                Trustless unilateral exit
              </h3>
              <p className="mx-auto mt-3 max-w-sm text-[15px] leading-[1.6] text-fg-secondary">
                If a gateway ever goes offline, recover your entire unspent deposit directly from
                Soroban with zero counterparty permission.
              </p>
              <Link
                to="/app/channels"
                className="mt-4 inline-flex items-center gap-1 text-[15px] font-medium text-[#52a8ff] hover:text-[#70b8ff]"
              >
                Inspect channels <ChevronRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="mx-auto mt-8 w-full max-w-[350px] rounded-[20px] border border-line bg-well p-5 text-left">
              <p className="text-caption text-center font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted">
                Unilateral Dispute Flow
              </p>
              <div className="mt-4 space-y-2.5">
                {["1. close_start()", "2. Wait 10 ledgers", "3. refund()"].map((step) => (
                  <div
                    key={step}
                    className="flex items-center justify-between rounded-control border border-line-subtle bg-surface px-3.5 py-2.5 text-[13px]"
                  >
                    <span className="font-medium text-fg">{step}</span>
                    <CheckCircle2 className="h-4 w-4 text-success" />
                  </div>
                ))}
              </div>
              <div className="mt-5 flex flex-col items-center gap-1.5 pt-2 text-center">
                <ShieldCheck className="h-7 w-7 text-success" />
                <p className="text-[14px] font-semibold text-fg">Unspent XLM recovered</p>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-[32px] border border-white/[0.04] bg-[#141517] px-8 py-14 sm:px-12">
            <LatencyAreaChart />
            <div className="mt-8 text-center">
              <h3 className="text-[32px] font-bold leading-[1.1] tracking-[-0.03em] text-fg sm:text-[36px]">
                Built-in metering and observability
              </h3>
              <p className="mx-auto mt-3 max-w-sm text-[15px] leading-[1.6] text-fg-secondary">
                Sub-millisecond off-chain voucher signing with exact BigInt stroop accounting and
                real-time settlement telemetry.
              </p>
              <Link
                to="/app"
                className="mt-4 inline-flex items-center gap-1 text-[15px] font-medium text-[#52a8ff] hover:text-[#70b8ff]"
              >
                View Console <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </section>

        {/* 8. Full-Width Console DAG Workflow Preview */}
        <section className="mx-auto max-w-[1240px] px-4 py-14 sm:px-6">
          <div className="mb-10 text-center">
            <h2 className="text-[34px] font-bold tracking-[-0.03em] text-fg sm:text-[42px]">
              Automate channels, metering, and settlement
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-[16px] text-fg-secondary">
              Inspect every open channel, signed voucher, and on-chain Soroban transaction from one
              unified console.
            </p>
            <Link
              to="/app"
              className="mt-4 inline-flex items-center gap-1 text-[15px] font-medium text-[#52a8ff] hover:text-[#70b8ff]"
            >
              Explore Console <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
          <ConsoleWorkflowMockup />
        </section>

        {/* 9. Bold Stacked Metric Strip */}
        <section className="my-10 border-y border-line-subtle bg-well/50 py-20">
          <div className="mx-auto max-w-[1240px] space-y-5 px-4 text-center sm:px-6">
            <p className="text-[34px] font-bold tracking-[-0.035em] text-fg sm:text-[50px]">
              480+ live{" "}
              <span className="inline-flex rounded-xl bg-[#182b24] px-3 py-0.5 align-middle font-mono text-[22px] text-success sm:text-[28px]">
                OpenRouter
              </span>{" "}
              models
            </p>
            <p className="text-[34px] font-bold tracking-[-0.035em] text-fg sm:text-[50px]">
              5 Stellar stablecoins supported
            </p>
            <p className="text-[34px] font-bold tracking-[-0.035em] text-fg sm:text-[50px]">
              7-decimal{" "}
              <span className="inline-flex rounded-xl bg-[#0d2847] px-3 py-0.5 align-middle font-mono text-[22px] text-link sm:text-[28px]">
                stroop
              </span>{" "}
              precision
            </p>
            <p className="text-[34px] font-bold tracking-[-0.035em] text-fg sm:text-[50px]">
              100% verifiable on Stellar
            </p>
          </div>
        </section>

        {/* 10. Closing CTA */}
        <section className="mx-auto max-w-[1240px] px-4 py-24 text-center sm:px-6">
          <h2 className="text-[40px] font-bold tracking-[-0.035em] text-fg sm:text-[54px]">
            Stream AI at sub-cent granularity
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-[17px] text-fg-secondary">
            Open a channel on Stellar Testnet in one click, or inspect the gateway console and live
            model catalog.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
            <Link
              to="/app"
              className="inline-flex items-center gap-2 rounded-full bg-white px-7 py-3 text-[14.5px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open Console
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/docs"
              className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-7 py-3 text-[14.5px] font-medium text-fg transition-colors hover:bg-surface-2"
            >
              Read Quickstart
            </Link>
          </div>
        </section>
      </main>

      {/* Structured 4-Column Footer */}
      <footer className="border-t border-line-subtle bg-well py-14">
        <div className="mx-auto grid max-w-[1240px] grid-cols-2 gap-8 px-4 sm:px-6 md:grid-cols-4">
          <div className="col-span-2 md:col-span-1">
            <div className="flex items-center gap-2.5">
              <InferenxLogo size={26} />
              <span className="text-[15px] font-semibold text-fg">Inferenx</span>
            </div>
            <p className="text-caption mt-3 text-[12.5px] leading-relaxed text-muted">
              Open-source pay-per-token AI inference gateway over Stellar MPP one-way payment
              channels.
            </p>
          </div>

          <div>
            <p className="text-[13px] font-semibold text-fg">Console</p>
            <ul className="mt-3 space-y-2.5 text-[13px] font-medium text-fg-secondary">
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
            <p className="text-[13px] font-semibold text-fg">Developers</p>
            <ul className="mt-3 space-y-2.5 text-[13px] font-medium text-fg-secondary">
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
            <p className="text-[13px] font-semibold text-fg">Stellar Testnet</p>
            <ul className="mt-3 space-y-2.5 text-[13px] font-medium text-fg-secondary">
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
                <span className="text-caption font-mono text-[11.5px] text-muted">
                  MIT License · Full Orbit
                </span>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
