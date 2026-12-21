import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Pause,
  Play,
  Cpu,
  ExternalLink,
  GitBranch,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import sdkSculpture from "../assets/sdk-ix-sculpture.webp";
import { InferenxLogo } from "../components/brand/InferenxLogo";
import {
  ConsoleWorkflowMockup,
  HeroStarburst,
  HubSpokeGraphic,
  IsometricWorkflowGraphic,
  LatencyAreaChart,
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

const ECOSYSTEM_BADGES = [
  { abbr: "ST", label: "Stellar", bg: "bg-[#1a2433] text-[#70b8ff]" },
  { abbr: "SB", label: "Soroban", bg: "bg-[#251d33] text-[#d19dff]" },
  { abbr: "OR", label: "OpenRouter", bg: "bg-[#182b24] text-[#3dd68c]" },
  { abbr: "OA", label: "OpenAI API", bg: "bg-[#212225] text-[#edeef0]" },
  { abbr: "AN", label: "Anthropic", bg: "bg-[#302008] text-[#ffca16]" },
  { abbr: "GM", label: "Gemini", bg: "bg-[#0d2847] text-[#70b8ff]" },
  { abbr: "LM", label: "Llama", bg: "bg-[#1b2436] text-[#93c5fd]" },
  { abbr: "NV", label: "NVIDIA", bg: "bg-[#132d21] text-[#3dd68c]" },
  { abbr: "MC", label: "MCP", bg: "bg-[#2b2019] text-[#fdba74]" },
];

const MODEL_GALLERY_TILES = [
  { name: "GPT-4o mini", vendor: "OpenAI", accent: "from-[#1e293b] to-[#0f172a]" },
  { name: "Claude Sonnet", vendor: "Anthropic", accent: "from-[#3b2511] to-[#1c130a]" },
  { name: "Gemini 2.5", vendor: "Google", accent: "from-[#0d2847] to-[#091728]" },
  { name: "Nemotron VL", vendor: "NVIDIA", accent: "from-[#132d21] to-[#0b1912]" },
  { name: "Llama 3.3", vendor: "Meta", accent: "from-[#1e2238] to-[#111322]" },
  { name: "DeepSeek R1", vendor: "DeepSeek", accent: "from-[#2d1c3b] to-[#170f1f]" },
];

export function LandingPage() {
  const [activeStep, setActiveStep] = useState<string>("open");
  const [autoCycle, setAutoCycle] = useState<boolean>(true);

  useEffect(() => {
    if (!autoCycle) return;
    const ids = WORKFLOW_STEPS.map((s) => s.id);
    const t = setInterval(() => {
      setActiveStep((prev) => ids[(ids.indexOf(prev as (typeof ids)[number]) + 1) % ids.length]);
    }, 5500);
    return () => clearInterval(t);
  }, [autoCycle]);
  const [inspectorTab, setInspectorTab] = useState<"checkpoints" | "settlements">("checkpoints");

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
        {/* 1. Asymmetric 3-Column Hero with Radial Starburst */}
        <section className="relative overflow-hidden border-b border-line-subtle">
          <div className="mx-auto grid max-w-[1200px] grid-cols-1 items-center gap-8 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:py-24">
            <div className="lg:col-span-5">
              <h1 className="text-[40px] font-semibold leading-[1.06] tracking-[-0.03em] text-fg sm:text-[52px]">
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

            <div className="flex items-center justify-center lg:col-span-3">
              <HeroStarburst />
            </div>

            <div className="lg:col-span-4">
              <Link
                to="/app/channels"
                className="inline-flex items-center gap-2 rounded-full border border-line-subtle bg-surface px-3 py-1 text-[12px] font-medium text-fg-secondary transition-colors hover:border-line hover:text-fg"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                <span className="font-semibold text-fg">Live on Testnet</span>
                <span className="text-muted">·</span>
                <span>MPP Channels</span>
                <ArrowRight className="h-3 w-3 text-muted" />
              </Link>
              <p className="mt-4 text-[15px] leading-[1.6] text-fg-secondary">
                Stream tokens from 480+ AI models over Stellar Soroban payment channels. Sign
                sub-cent commitments mid-stream with zero API keys, zero credit cards, and
                non-custodial on-chain settlement.
              </p>
            </div>
          </div>

          {/* Visual Ecosystem Icon Strip (matching expo.dev app icon strip) */}
          <div className="border-t border-line-subtle/70 bg-well/50 py-6">
            <div className="mx-auto max-w-[1200px] px-4 text-center sm:px-6">
              <p className="text-caption font-mono text-[11px] uppercase tracking-[0.08em] text-muted">
                480+ MODELS · STELLAR SOROBAN · ZERO-KEY AGENT ACCESS
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                {ECOSYSTEM_BADGES.map((item) => (
                  <div
                    key={item.label}
                    title={item.label}
                    className={`flex h-11 w-11 items-center justify-center rounded-xl border border-line-subtle font-mono text-[12px] font-semibold shadow-card transition-transform hover:-translate-y-0.5 ${item.bg}`}
                  >
                    {item.abbr}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 2. Big Curved 4-Step Workflow Section (matching expo.dev image_17660c.png) */}
        <section className="mx-auto max-w-[1200px] px-4 py-16 sm:px-6">
          <div className="rounded-[32px] border border-white/[0.04] bg-[#141517] px-8 py-12 sm:px-14 sm:py-16">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
              <div className="flex flex-col justify-between lg:col-span-5">
                <h2 className="text-[34px] font-semibold leading-[1.08] tracking-[-0.03em] text-[#edeef0] sm:text-[42px]">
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
                            className={`text-left text-[22px] tracking-[-0.02em] transition-colors ${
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
                              aria-label={autoCycle ? "Pause workflow cycle" : "Resume workflow cycle"}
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
                          <p className="mt-3 max-w-[380px] text-[15px] font-[450] leading-[1.6] text-[#9ea3ab]">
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

        {/* 3. Visual Bento Grid (3D Sculpture SDK + Warm Amber MCP + Model Gallery + Floating Badge) */}
        <section className="mx-auto max-w-[1200px] px-4 py-2 sm:px-6">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Tall left SDK card with custom 3D metallic sculpture (ZERO code blocks!) */}
            <div className="flex flex-col items-center justify-between rounded-card border border-line-subtle bg-surface p-8 text-center shadow-card lg:col-span-5">
              <div className="relative my-2 flex h-56 w-56 items-center justify-center">
                <img
                  src={sdkSculpture}
                  alt="Inferenx 3D geometric IX sculpture"
                  className="h-56 w-56 rounded-2xl object-contain [mask-image:radial-gradient(circle,black_62%,transparent_96%)]"
                />
              </div>
              <div className="mt-4">
                <h3 className="text-[28px] font-semibold tracking-[-0.025em] text-fg">
                  The Inferenx SDK
                </h3>
                <p className="mx-auto mt-2 max-w-xs text-[14px] leading-[1.55] text-fg-secondary">
                  One TypeScript package for HTTP 402 discovery, streaming checkpoints, and
                  cryptographic receipts.
                </p>
                <a
                  href="https://github.com/deyoungjohn/inferenx"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  deyoungjohn/inferenx
                </a>
              </div>
            </div>

            {/* Right column: Warm-amber MCP banner + 2 visual bento cards */}
            <div className="grid grid-cols-1 gap-5 lg:col-span-7">
              {/* Warm amber glow card matching expo.dev MCP card */}
              <div className="relative overflow-hidden rounded-card border border-line-subtle bg-surface p-7 shadow-card">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#d97706]/25 via-[#ffc53d]/10 to-transparent"
                />
                <div className="relative flex flex-col items-start gap-5 sm:flex-row sm:items-center">
                  {/* Tilted dual icon badges */}
                  <div className="flex shrink-0 items-center -space-x-2">
                    <div className="flex h-14 w-14 -rotate-6 items-center justify-center rounded-2xl bg-gradient-to-br from-[#f97316] to-[#ea580c] text-white shadow-lg">
                      <Sparkles className="h-7 w-7" />
                    </div>
                    <div className="flex h-14 w-14 rotate-6 items-center justify-center rounded-2xl border border-line bg-[#111113] font-mono text-[13px] font-semibold text-fg shadow-lg">
                      MCP
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[20px] font-semibold tracking-[-0.02em] text-fg">
                      Powering AI-native agents
                    </h3>
                    <p className="mt-1 text-[13.5px] leading-[1.55] text-fg-secondary">
                      Built-in MCP server, llms.txt, and A2A agent card for autonomous discovery.
                    </p>
                  </div>
                  <Link
                    to="/docs"
                    className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-link hover:underline"
                  >
                    Connect <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>

              {/* Bottom 2 compact visual cards */}
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                {/* Visual Model Gallery Mockup (matching expo.dev photo grid card) */}
                <Link
                  to="/app/models"
                  className="group flex flex-col justify-between overflow-hidden rounded-card border border-line-subtle bg-surface p-6 text-center shadow-card transition-colors hover:border-line"
                >
                  <div className="mx-auto w-full max-w-[240px] overflow-hidden rounded-xl border border-line-subtle bg-well p-2.5">
                    <div className="grid grid-cols-3 gap-1.5">
                      {MODEL_GALLERY_TILES.map((tile) => (
                        <div
                          key={tile.name}
                          className={`flex h-14 flex-col justify-end rounded-lg bg-gradient-to-br p-1.5 text-left ${tile.accent}`}
                        >
                          <span className="truncate text-[9px] font-semibold text-fg">
                            {tile.name}
                          </span>
                          <span className="text-caption truncate text-[8px] text-fg-secondary">
                            {tile.vendor}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center justify-around rounded-lg bg-surface-2 py-1 text-[9px] font-medium text-fg-secondary">
                      <span>Chat</span>
                      <span className="text-link">Models</span>
                      <span>Pricing</span>
                    </div>
                  </div>
                  <div className="mt-5">
                    <h4 className="text-[16px] font-semibold text-fg">
                      480+ live models
                    </h4>
                    <p className="text-caption mt-1 text-[12px] text-muted">
                      one channel away
                    </p>
                  </div>
                </Link>

                {/* Floating white {mpp} badge card (matching expo.dev {OBJ-C} card) */}
                <Link
                  to="/app/channels"
                  className="group relative flex flex-col items-center justify-between overflow-hidden rounded-card border border-line-subtle bg-surface p-6 text-center shadow-card transition-colors hover:border-line"
                >
                  <div className="relative my-6 flex h-24 w-24 items-center justify-center">
                    <div
                      aria-hidden
                      className="absolute inset-0 rounded-full bg-radial from-white/15 to-transparent blur-md"
                    />
                    <div className="relative flex h-20 w-20 items-center justify-center rounded-[20px] bg-white font-mono text-[16px] font-semibold text-[#111113] shadow-[0_12px_32px_rgba(0,0,0,0.5)] transition-transform group-hover:-translate-y-1">
                      {"{mpp}"}
                    </div>
                  </div>
                  <div>
                    <h4 className="text-[16px] font-semibold text-fg">
                      Zero API keys required
                    </h4>
                    <p className="text-caption mt-1 text-[12px] text-muted">
                      Your channel is your credential
                    </p>
                  </div>
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Infrastructure Stack Divider (matching expo.dev) */}
        <section className="mx-auto max-w-[1200px] px-4 py-16 text-center sm:px-6">
          <h2 className="text-[26px] font-semibold tracking-[-0.025em] text-fg sm:text-[32px]">
            Infrastructure for your agents
          </h2>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-5 text-[13px] font-medium text-fg-secondary">
            {[
              { name: "Stellar", icon: Layers },
              { name: "Soroban", icon: Lock },
              { name: "MPP Channels", icon: Zap },
              { name: "OpenRouter", icon: Cpu },
              { name: "MCP Protocol", icon: Sparkles },
            ].map(({ name, icon: Icon }) => (
              <span key={name} className="inline-flex items-center gap-2">
                <Icon className="h-4 w-4 text-link" />
                {name}
              </span>
            ))}
          </div>
          <Link
            to="/docs"
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
          >
            Learn more
          </Link>
        </section>

        {/* 5. 2-Column Feature Cards — 1:1 replication of image_17d365.png */}
        <section className="mx-auto grid max-w-[1200px] grid-cols-1 gap-6 px-4 pb-16 sm:px-6 md:grid-cols-2">
          {/* Left card */}
          <div className="flex flex-col justify-between rounded-[32px] border border-white/[0.03] bg-[#141517] px-8 py-14 text-center sm:px-12 sm:py-16">
            <HubSpokeGraphic />
            <div className="mt-10">
              <h3 className="text-[32px] font-semibold leading-[1.12] tracking-[-0.03em] text-[#edeef0] sm:text-[36px]">
                One channel
                <br />
                on every interface
              </h3>
              <p className="mx-auto mt-4 max-w-[340px] text-[14px] leading-[1.6] text-[#9ea3ab]">
                Fund a single Soroban payment channel and reuse it across CLI, TypeScript SDK, and
                autonomous MCP agents.
              </p>
              <Link
                to="/app/channels"
                className="mt-5 inline-flex items-center gap-1 text-[14px] font-medium text-[#52a8ff] transition-colors hover:text-[#70b8ff]"
              >
                Learn more <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          {/* Right card */}
          <div className="flex flex-col justify-between rounded-[32px] border border-white/[0.03] bg-[#141517] px-8 py-14 text-center sm:px-12 sm:py-16">
            <StackedSettlementCard />
            <div className="mt-10">
              <h3 className="text-[32px] font-semibold leading-[1.12] tracking-[-0.03em] text-[#edeef0] sm:text-[36px]">
                Settle on-chain
                <br />
                without dropping streams
              </h3>
              <p className="mx-auto mt-4 max-w-[340px] text-[14px] leading-[1.6] text-[#9ea3ab]">
                Claim accrued vouchers incrementally on Stellar Soroban while keeping live AI
                sessions open and uninterrupted.
              </p>
              <Link
                to="/app/channels"
                className="mt-5 inline-flex items-center gap-1 text-[14px] font-medium text-[#52a8ff] transition-colors hover:text-[#70b8ff]"
              >
                Learn more <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </section>

        {/* 6. Full-Width 3-Pane Visual Showcase (matching expo.dev "A device in your agent's hands") */}
        <section className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6">
          <div className="text-center">
            <h2 className="text-[28px] font-semibold tracking-[-0.025em] text-fg sm:text-[34px]">
              A payment channel in your agent&apos;s hands
            </h2>
            <p className="mx-auto mt-2.5 max-w-xl text-[14.5px] text-fg-secondary">
              Every token chunk advances a signed off-chain voucher—with live receipts and on-chain
              proofs attached automatically.
            </p>
            <Link
              to="/app/playground"
              className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline"
            >
              Open Playground <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-8 grid grid-cols-1 items-center gap-5 rounded-card border border-line-subtle bg-surface p-6 shadow-card lg:grid-cols-12">
            {/* Left session card + proof thumbnails */}
            <div className="space-y-3 lg:col-span-4">
              <div className="rounded-control border border-line-subtle bg-well p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-semibold text-fg">MPP Channel Session</p>
                  <span className="text-caption rounded-full bg-[var(--green-3)] px-2 py-0.5 font-mono text-[10px] text-success">
                    OPEN
                  </span>
                </div>
                <p className="text-caption mt-1 font-mono text-[11px] text-muted">
                  CBPJE3PS…2ZAH6XL
                </p>
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line-subtle pt-3">
                  <div>
                    <p className="text-caption text-[10px] text-muted">Deposited</p>
                    <p className="font-mono text-[13px] font-semibold tabular-nums text-fg">
                      1.50 XLM
                    </p>
                  </div>
                  <div>
                    <p className="text-caption text-[10px] text-muted">Committed</p>
                    <p className="font-mono text-[13px] font-semibold tabular-nums text-link">
                      24 stroops
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-control border border-line-subtle bg-well p-3">
                  <p className="text-caption font-mono text-[10px] text-success">ed25519 ✓</p>
                  <p className="mt-1 text-[12px] font-medium text-fg">Signed Receipt</p>
                  <p className="text-caption text-[10px] text-muted">96 tokens · 17 str</p>
                </div>
                <div className="rounded-control border border-line-subtle bg-well p-3">
                  <p className="text-caption font-mono text-[10px] text-link">Soroban ✓</p>
                  <p className="mt-1 text-[12px] font-medium text-fg">Settle Proof</p>
                  <p className="text-caption text-[10px] text-muted">tx 831117…47e1</p>
                </div>
              </div>
            </div>

            {/* Center sleek Agent Stream Frame (matching expo.dev centered device) */}
            <div className="flex justify-center lg:col-span-4">
              <div className="w-full max-w-[270px] rounded-[28px] border-2 border-line bg-bg p-4 shadow-[0_20px_50px_rgba(0,0,0,0.6)]">
                <div className="mx-auto mb-4 h-1.5 w-14 rounded-full bg-surface-3" />
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-fg">Live Stream</span>
                  <span className="inline-flex items-center gap-1 font-mono text-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success" />
                    Mode A
                  </span>
                </div>
                <div className="mt-3 rounded-xl border border-line-subtle bg-surface p-3.5">
                  <p className="text-[12.5px] leading-[1.6] text-fg-secondary">
                    Soroban payment channels meter AI streams down to a single stroop—settling
                    on-chain only when needed.
                  </p>
                </div>
                <div className="mt-4 space-y-2">
                  <div className="flex justify-between font-mono text-[11px]">
                    <span className="text-caption text-muted">Metered spend</span>
                    <span className="font-semibold text-fg">17 stroops</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                    <div className="h-full w-2/3 rounded-full bg-accent" />
                  </div>
                </div>
              </div>
            </div>

            {/* Right interactive tabbed timeline */}
            <div className="rounded-control border border-line-subtle bg-well p-4 lg:col-span-4">
              <div className="grid grid-cols-2 gap-1 rounded-control bg-surface p-1 text-[12px]">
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
              <div className="mt-4 space-y-2.5 text-[12px]">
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
                    className="flex items-center justify-between border-b border-line-subtle/60 pb-2 last:border-0 last:pb-0"
                  >
                    <div>
                      <span className="text-caption mr-2 font-mono text-[10px] text-muted">
                        {row.t}
                      </span>
                      <span className="font-medium text-fg">{row.label}</span>
                    </div>
                    <span className="font-mono text-[11px] font-medium text-link">{row.val}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 7. 2-Column Visual Cards: Unilateral Exit Stepper + REAL SVG Observability Chart */}
        <section className="mx-auto grid max-w-[1200px] grid-cols-1 gap-5 px-4 py-12 sm:px-6 md:grid-cols-2">
          {/* Left: Unilateral Exit UI Mockup (matching expo.dev App Store Launch card) */}
          <div className="flex flex-col justify-between rounded-card border border-line-subtle bg-surface p-8 text-center shadow-card">
            <div>
              <h3 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
                Trustless unilateral exit
              </h3>
              <p className="mx-auto mt-2 max-w-sm text-[13.5px] leading-[1.6] text-fg-secondary">
                If a gateway ever goes offline, recover your entire unspent deposit directly from
                Soroban with zero counterparty permission.
              </p>
              <Link
                to="/app/channels"
                className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline"
              >
                Inspect channels <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="mx-auto mt-7 w-full max-w-[330px] rounded-xl border border-line bg-well p-4 text-left">
              <p className="text-caption text-center font-mono text-[10px] uppercase tracking-[0.08em] text-muted">
                Unilateral Dispute Flow
              </p>
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between rounded-control border border-line-subtle bg-surface px-3 py-2 text-[12px]">
                  <span className="font-medium text-fg">1. close_start()</span>
                  <CheckCircle2 className="h-4 w-4 text-success" />
                </div>
                <div className="flex items-center justify-between rounded-control border border-line-subtle bg-surface px-3 py-2 text-[12px]">
                  <span className="font-medium text-fg">2. Wait 10 ledgers</span>
                  <CheckCircle2 className="h-4 w-4 text-success" />
                </div>
                <div className="flex items-center justify-between rounded-control border border-line-subtle bg-surface px-3 py-2 text-[12px]">
                  <span className="font-medium text-fg">3. refund()</span>
                  <CheckCircle2 className="h-4 w-4 text-success" />
                </div>
              </div>
              <div className="mt-4 flex flex-col items-center gap-1 pt-2 text-center">
                <ShieldCheck className="h-6 w-6 text-success" />
                <p className="text-[13px] font-semibold text-fg">Unspent XLM recovered</p>
              </div>
            </div>
          </div>

          {/* Right: Real SVG Observability Chart Card (matching expo.dev Time to Interactive card) */}
          <div className="flex flex-col justify-between rounded-card border border-line-subtle bg-surface p-8 shadow-card">
            <LatencyAreaChart />
            <div className="mt-7 text-center">
              <h3 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
                Built-in metering and observability
              </h3>
              <p className="mx-auto mt-2 max-w-sm text-[13.5px] leading-[1.6] text-fg-secondary">
                Sub-millisecond off-chain voucher signing with exact BigInt stroop accounting and
                real-time settlement telemetry.
              </p>
              <Link
                to="/app"
                className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline"
              >
                View Console <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </section>

        {/* 8. Full-Width Console DAG Workflow Preview */}
        <section className="mx-auto max-w-[1200px] px-4 py-12 sm:px-6">
          <div className="mb-8 text-center">
            <h2 className="text-[28px] font-semibold tracking-[-0.025em] text-fg sm:text-[34px]">
              Automate channels, metering, and settlement
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-[14.5px] text-fg-secondary">
              Inspect every open channel, signed voucher, and on-chain Soroban transaction from one
              unified console.
            </p>
            <Link
              to="/app"
              className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-link hover:underline"
            >
              Explore Console <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <ConsoleWorkflowMockup />
        </section>

        {/* 9. Bold Stacked Metric Strip with Inline Micro-Badges */}
        <section className="my-8 border-y border-line-subtle bg-well/50 py-16">
          <div className="mx-auto max-w-[1200px] space-y-4 px-4 text-center sm:px-6">
            <p className="text-[28px] font-semibold tracking-[-0.03em] text-fg sm:text-[42px]">
              480+ live{" "}
              <span className="inline-flex rounded-lg bg-[#182b24] px-2.5 py-0.5 align-middle font-mono text-[18px] text-success sm:text-[24px]">
                OpenRouter
              </span>{" "}
              models
            </p>
            <p className="text-[28px] font-semibold tracking-[-0.03em] text-fg sm:text-[42px]">
              0 API keys or credit cards
            </p>
            <p className="text-[28px] font-semibold tracking-[-0.03em] text-fg sm:text-[42px]">
              7-decimal{" "}
              <span className="inline-flex rounded-lg bg-[#0d2847] px-2.5 py-0.5 align-middle font-mono text-[18px] text-link sm:text-[24px]">
                stroop
              </span>{" "}
              precision
            </p>
            <p className="text-[28px] font-semibold tracking-[-0.03em] text-fg sm:text-[42px]">
              100% verifiable on Stellar
            </p>
          </div>
        </section>

        {/* 10. Closing CTA */}
        <section className="mx-auto max-w-[1200px] px-4 py-20 text-center sm:px-6">
          <h2 className="text-[34px] font-semibold tracking-[-0.03em] text-fg sm:text-[46px]">
            Stream AI at sub-cent granularity
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-[15px] text-fg-secondary">
            Open a channel on Stellar Testnet in one click, or inspect the gateway console and live
            model catalog.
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

      {/* Structured 4-Column Footer */}
      <footer className="border-t border-line-subtle bg-well py-12">
        <div className="mx-auto grid max-w-[1200px] grid-cols-2 gap-8 px-4 sm:px-6 md:grid-cols-4">
          <div className="col-span-2 md:col-span-1">
            <div className="flex items-center gap-2">
              <InferenxLogo size={24} />
              <span className="text-[14px] font-semibold text-fg">Inferenx</span>
            </div>
            <p className="text-caption mt-3 text-[12px] leading-relaxed text-muted">
              Open-source pay-per-token AI inference gateway over Stellar MPP one-way payment
              channels.
            </p>
          </div>

          <div>
            <p className="text-[12px] font-semibold text-fg">Console</p>
            <ul className="mt-3 space-y-2 text-[12px] font-medium text-fg-secondary">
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
            <ul className="mt-3 space-y-2 text-[12px] font-medium text-fg-secondary">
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
            <ul className="mt-3 space-y-2 text-[12px] font-medium text-fg-secondary">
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
                <span className="text-caption font-mono text-[11px] text-muted">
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
