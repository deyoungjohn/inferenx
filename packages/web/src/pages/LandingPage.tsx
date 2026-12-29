import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import inferenxLogoSvg from "../assets/inferenx.svg";
import mcpPng from "../assets/logos/stack/mcp.png";
import openrouterSvg from "../assets/logos/stack/openrouter.svg";
import contractSvg from "../assets/logos/stack/contracts.svg";
import chainSvg from "../assets/logos/stack/settlement.svg";
import { QuickSetup } from "../components/setup/QuickSetup";
import { InferenxLogo } from "../components/brand/InferenxLogo";
import {
  AgentStackGraphic,
  ConsoleWorkflowMockup,
  HeroStarburst,
  HubSpokeGraphic,
  LatencyAreaChart,
  ModelMarquee50,
  StablecoinArcMarquee,
  StackedSettlementCard,
} from "../components/landing/LandingVisuals";
import { CountUp, HeroTitle, Reveal, RevealGroup, RevealItem } from "../components/landing/Reveal";
import { TabPanel, Tabs } from "../components/ui/Tabs";
import { TrustShowcase } from "../components/landing/TrustShowcase";
import { VERIFIED_MAINNET_FACTORY, VERIFIED_TESTNET_FACTORY, getGatewayUrl } from "../lib/gateway";

const INFRA_STACK = [
  { name: "Stellar", icon: chainSvg },
  { name: "Soroban", icon: contractSvg },
  { name: "MPP Channels", icon: inferenxLogoSvg },
  { name: "OpenRouter", icon: openrouterSvg },
  { name: "MCP Protocol", icon: mcpPng },
];

export function LandingPage() {
  const [inspectorTab, setInspectorTab] = useState<"checkpoints" | "settlements">("checkpoints");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [liveModelCount, setLiveModelCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${getGatewayUrl("mainnet")}/v1/models`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { data?: Array<{ id: string }> } | null) => {
        // "~" marks a second name for a model that is listed already.
        const count = json?.data?.filter((m) => !m.id.startsWith("~")).length ?? 0;
        if (active && count > 0) setLiveModelCount(count);
      })
      .catch(() => {
        // keep fallback
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  const modelCountLabel = liveModelCount ? `${liveModelCount.toLocaleString()}` : "340+";

  return (
    <div className="min-h-dvh bg-bg text-fg">
      {/* Sticky header */}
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
              <Link to="/explorer" className="transition-colors hover:text-fg">
                Explorer
              </Link>
              <Link to="/app/playground" className="transition-colors hover:text-fg">
                Playground
              </Link>
              <Link to="/app/models" className="transition-colors hover:text-fg">
                Models
              </Link>
              <a
                href={`https://stellar.expert/explorer/public/contract/${VERIFIED_MAINNET_FACTORY}`}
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
              className="hidden text-[13px] font-medium text-fg-secondary transition-colors hover:text-fg sm:inline-flex"
            >
              GitHub
            </a>
            <Link
              to="/app"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open App
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-3 text-fg transition-colors hover:bg-[#2d3036] md:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      {mobileMenuOpen && (
        <>
          <div
            aria-hidden
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 top-[65px] z-30 bg-black/50 md:hidden"
          />
          <div className="fixed inset-x-0 top-[65px] z-40 border-b border-line-subtle bg-bg/95 px-4 py-4 shadow-[0_18px_40px_rgba(0,0,0,0.55)] backdrop-blur-md md:hidden">
            <nav className="flex flex-col gap-2 text-[14px] font-medium text-fg-secondary">
              <Link
                to="/docs"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-control px-3 py-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                Docs
              </Link>
              <Link
                to="/explorer"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-control px-3 py-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                Explorer
              </Link>
              <Link
                to="/app/playground"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-control px-3 py-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                Playground
              </Link>
              <Link
                to="/app/models"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-control px-3 py-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                Models
              </Link>
              <a
                href={`https://stellar.expert/explorer/public/contract/${VERIFIED_MAINNET_FACTORY}`}
                target="_blank"
                rel="noreferrer"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex items-center gap-1.5 rounded-control px-3 py-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                Soroban Factory
                <ExternalLink className="h-3.5 w-3.5 text-muted" />
              </a>
              <a
                href="https://github.com/deyoungjohn/inferenx"
                target="_blank"
                rel="noreferrer"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-control px-3 py-2 transition-colors hover:bg-surface-2 hover:text-fg"
              >
                GitHub
              </a>
            </nav>
          </div>
        </>
      )}

      <main>
        {/* 1. Asymmetric 3-Column Hero with Radial Starburst */}
        <section className="relative overflow-hidden border-b border-line-subtle">
          <div className="mx-auto grid max-w-[1240px] grid-cols-1 items-center gap-10 px-4 py-20 sm:px-6 lg:grid-cols-12 lg:py-28">
            <div className="lg:col-span-5">
              <HeroTitle text="The AI inference gateway built for autonomous agents" className="text-[46px] font-bold leading-[1.08] tracking-[-0.015em] text-fg sm:text-[58px]" />
              <Reveal delay={0.35} className="mt-8 flex flex-wrap items-center gap-3.5">
                <Link
                  to="/app/start"
                  className="btn inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-[14px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                >
                  Set up your first agent
                </Link>
                <Link
                  to="/docs"
                  className="btn inline-flex items-center gap-2 rounded-full border border-line bg-surface px-6 py-3 text-[14px] font-medium text-fg transition-colors hover:bg-surface-2"
                >
                  Read Docs
                </Link>
              </Reveal>
            </div>

            <Reveal delay={0.2} className="flex items-center justify-center lg:col-span-3">
              <HeroStarburst />
            </Reveal>

            <Reveal delay={0.45} className="lg:col-span-4">
              <Link
                to="/app/channels"
                className="inline-flex items-center gap-2 text-[13px] font-medium text-fg-secondary transition-colors hover:text-fg"
              >
                <span className="relative h-2 w-2 rounded-full bg-success"><span className="ping-soft absolute inset-0 rounded-full bg-success" /></span>
                <span className="font-semibold text-fg">Live on Stellar Testnet and Mainnet</span>
                <ArrowRight className="h-3.5 w-3.5 text-muted" />
              </Link>
              <Link
                to="/docs/resources/verification"
                className="mt-2 block text-[13px] font-medium text-fg-secondary transition-colors hover:text-fg"
              >
                <span className="font-semibold text-fg">326 of 326</span> checks passed on Mainnet, with real money
              </Link>
              <p className="mt-5 text-[16.5px] leading-[1.6] text-fg-secondary">
                Built for autonomous AI agents without credit cards or API keys. Open one
                Stellar Soroban payment channel, stream {modelCountLabel} models over zero-gas mid-stream
                Ed25519 checkpoints, and settle exact token costs with unilateral onchain exit.
              </p>
            </Reveal>
          </div>
        </section>

        <QuickSetup />

        {/* 2. How trust works */}
        <TrustShowcase />

        {/* 3. Feature grid */}
        <section className="mx-auto max-w-[1240px] px-4 py-4 sm:px-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Tall Left SDK Card with User's Real Logo & Clean Pill Button (No Icon) */}
            <Reveal className="flex min-h-[580px] flex-col items-center justify-between rounded-[16px] border border-white/[0.04] bg-[#141517] px-8 py-14 text-center sm:px-12 lg:col-span-5">
              <div className="relative my-4 flex h-56 w-56 items-center justify-center">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-full bg-radial from-white/[0.10] to-transparent blur-2xl"
                />
                <img
                  src={inferenxLogoSvg}
                  alt="Inferenx SDK"
                  className="float-y relative h-48 w-48 rounded-[16px] object-contain shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
                />
              </div>

              <div className="mt-6">
                <h3 className="text-[36px] font-bold leading-[1.08] tracking-[-0.015em] text-fg sm:text-[42px]">
                  The Inferenx SDK
                </h3>
                <p className="mx-auto mt-3.5 max-w-[320px] text-[16.5px] leading-[1.55] text-fg-secondary">
                  One TypeScript package for payment discovery, streaming checkpoints, and
                  cryptographic receipts.
                </p>
                <a
                  href="https://github.com/deyoungjohn/inferenx"
                  target="_blank"
                  rel="noreferrer"
                  className="btn mt-8 inline-flex items-center justify-center rounded-full bg-white px-7 py-3 text-[14.5px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                >
                  deyoungjohn/inferenx
                </a>
              </div>
            </Reveal>

            {/* Right Column: Top x402 MCP Card + 2 Large Bottom Marquee Cards */}
            <div className="grid grid-cols-1 gap-6 lg:col-span-7">
              {/* Top-Right: Agent-first streaming MPP card */}
              <Reveal delay={0.1} className="relative flex min-h-[215px] items-center overflow-hidden rounded-[16px] border border-white/[0.05] bg-[#141517] px-8 py-8 sm:px-10">
                <div className="relative flex w-full flex-col items-start gap-6 sm:flex-row sm:items-center">
                  <AgentStackGraphic />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[24px] font-semibold tracking-[-0.01em] text-fg sm:text-[26px]">
                      Beyond per-request x402 settlement
                    </h3>
                    <p className="mt-2 max-w-[380px] text-[13.5px] leading-[1.55] text-fg-secondary">
                      One channel funds hundreds of zero-gas mid-stream checkpoints via hosted
                      MCP, CLI, or SDK—with channel deposit as a hard spend cap.
                    </p>
                    <Link
                      to="/docs/agents/overview"
                      className="btn mt-3 inline-flex items-center rounded-full bg-[#26282d]/90 px-4 py-1.5 text-[13.5px] font-medium text-fg transition-colors hover:bg-[#31343b]"
                    >
                      Connect MCP or CLI
                    </Link>
                  </div>
                </div>
              </Reveal>

              {/* Bottom 2 Large Bento Cards */}
              <Reveal delay={0.2} className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                {/* 3-Column Vertical Marquee of 50 AI Model Logos */}
                <Link
                  to="/app/models"
                  className="group flex min-h-[345px] flex-col justify-between overflow-hidden rounded-[16px] border border-white/[0.04] bg-[#141517] px-6 pt-6 pb-8 text-center transition-colors hover:border-white/10"
                >
                  <ModelMarquee50 />
                  <div className="mt-5">
                    <h4 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.01em] text-fg sm:text-[24px]">
                      {modelCountLabel} live models
                      <br />
                      one channel away
                    </h4>
                  </div>
                </Link>

                {/* Rotating Arc Marquee of Supported Stellar Stablecoins */}
                <Link
                  to="/app/channels"
                  className="group flex min-h-[345px] flex-col justify-between overflow-hidden rounded-[16px] border border-white/[0.04] bg-[#141517] px-6 pt-6 pb-8 text-center transition-colors hover:border-white/10"
                >
                  <StablecoinArcMarquee />
                  <div className="mt-4">
                    <h4 className="text-[22px] font-semibold leading-[1.2] tracking-[-0.01em] text-fg sm:text-[24px]">
                      5 stablecoins
                      <br />
                      supported
                    </h4>
                    <p className="text-caption mt-1.5 text-[11.5px] text-muted">
                      USDC · EURC · PYUSD · USDT0 · USDe
                    </p>
                  </div>
                </Link>
              </Reveal>
            </div>
          </div>
        </section>

        {/* 4. Infrastructure Stack Divider with Real Public Web Icons */}
        <section className="mx-auto max-w-[1240px] px-4 py-20 text-center sm:px-6">
          <Reveal><h2 className="text-[36px] font-bold tracking-[-0.015em] text-fg sm:text-[44px]">
            Infrastructure for your agents
          </h2>
          <RevealGroup className="mt-6 flex flex-wrap items-center justify-center gap-7 text-[15px] font-medium text-fg-secondary">
            {INFRA_STACK.map((item) => (
              <RevealItem as="span" key={item.name} className="inline-flex items-center gap-2.5">
                <img
                  src={item.icon}
                  alt={item.name}
                  className="h-5 w-5 rounded-[4px] object-contain"
                />
                {item.name}
              </RevealItem>
            ))}
          </RevealGroup>
          <Link
            to="/docs"
            className="btn mt-8 inline-flex items-center gap-2 rounded-full bg-white px-6 py-2.5 text-[14px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
          >
            Read Architecture Docs
          </Link></Reveal>
        </section>

        {/* 4b. Standard x402 vs Inferenx Comparison (flat monochrome cards, no gradient) */}
        <section className="mx-auto max-w-[1040px] px-4 pb-20 sm:px-6">
          <Reveal className="text-center">
            <h2 className="text-[36px] font-bold leading-[1.08] tracking-[-0.015em] text-fg sm:text-[48px]">
              Why pay per token
              <br />
              through Inferenx?
            </h2>
          </Reveal>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Left: Standard x402. Both cards have the same fixed height. */}
            <Reveal>
              <h3 className="mb-4 flex h-[30px] items-center justify-center text-center text-[20px] font-semibold tracking-[-0.01em] text-muted">
                Per-Request x402 Exact &amp; Upto
              </h3>
              <div className="flex min-h-[408px] items-center rounded-[16px] border border-line-subtle bg-[#111214] p-7 sm:p-8 md:min-h-[440px] lg:min-h-[400px]">
                <RevealGroup as="ul" className="space-y-5 text-[15px] text-muted">
                  {[
                    "Onchain or facilitator settlement on every API call",
                    "x402 v2 upto still pre-authorizes a max ceiling per request",
                    "No mid-stream checkpoint halting on runaway streams",
                    "Per-call facilitator latency and signing overhead",
                    "No reusable multi-request channel with unilateral exit",
                  ].map((item) => (
                    <RevealItem as="li" key={item} className="flex items-start gap-3.5">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--red-3)] text-danger">
                        <X className="h-3 w-3" />
                      </span>
                      <span className="line-through decoration-muted/60">{item}</span>
                    </RevealItem>
                  ))}
                </RevealGroup>
              </div>
            </Reveal>

            {/* Right: Inferenx (no gradient) */}
            <Reveal delay={0.12}>
              <div className="mb-4 flex h-[30px] items-center justify-center gap-2.5">
                <InferenxLogo size={24} />
                <h3 className="text-[20px] font-semibold tracking-[-0.01em] text-fg">
                  Inferenx
                </h3>
              </div>
              <div className="flex min-h-[408px] items-center rounded-[16px] border border-line bg-[#141517] p-7 sm:p-8 md:min-h-[440px] lg:min-h-[400px]">
                <RevealGroup as="ul" className="space-y-5 text-[15px] font-medium text-fg">
                  {[
                    "1 channel open funds hundreds of calls with zero per-request settlement",
                    "Live mid-stream Ed25519 checkpoints meter the exact token cost",
                    "Hard channel deposit cap halts runaway streams mid-generation",
                    "5 Stellar SEP-41 stablecoins (USDC, PYUSD, EURC, USDT0, USDe)",
                    <>Non-custodial Soroban channel with trustless <code className="text-[0.88em]">close_start()</code> + <code className="text-[0.88em]">refund()</code></>,
                  ].map((item, i) => (
                    <RevealItem as="li" key={i} className="flex items-start gap-3.5">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--green-3)] text-success">
                        <Check className="h-3 w-3" />
                      </span>
                      <span>{item}</span>
                    </RevealItem>
                  ))}
                </RevealGroup>
              </div>
            </Reveal>
          </div>
        </section>

        {/* 5. 2-Column Feature Cards */}
        <section className="mx-auto grid max-w-[1240px] grid-cols-1 gap-6 px-4 pb-16 sm:px-6 md:grid-cols-2">
          <Reveal className="flex flex-col justify-between rounded-[16px] border border-white/[0.03] bg-[#141517] px-8 py-14 text-center sm:px-12 sm:py-16">
            <HubSpokeGraphic />
            <div className="mt-10">
              <h3 className="text-[34px] font-bold leading-[1.1] tracking-[-0.015em] text-[#edeef0] sm:text-[38px]">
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
                className="mt-5 inline-flex items-center gap-1 text-[14px] font-medium text-fg underline-offset-4 hover:underline"
              >
                Inspect Channels <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </Reveal>

          <Reveal delay={0.12} className="flex flex-col justify-between rounded-[16px] border border-white/[0.05] bg-[#141517] px-8 py-14 text-center sm:px-12 sm:py-16">
            <StackedSettlementCard />
            <div className="mt-10">
              <h3 className="text-[34px] font-bold leading-[1.12] tracking-[-0.015em] text-[#edeef0] sm:text-[38px]">
                Settle onchain
                <br />
                without dropping streams
              </h3>
              <p className="mx-auto mt-4 max-w-[360px] text-[15px] leading-[1.6] text-[#9ea3ab]">
                Claim accrued vouchers incrementally on Stellar while keeping live AI
                sessions open and uninterrupted.
              </p>
              <Link
                to="/docs/concepts/payment-channels"
                className="mt-5 inline-flex items-center gap-1 text-[14px] font-medium text-fg underline-offset-4 hover:underline"
              >
                View Settlement Protocol <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </Reveal>
        </section>

        {/* 6. Full-Width 3-Pane Visual Showcase */}
        <section className="mx-auto max-w-[1240px] px-4 py-14 sm:px-6">
          <Reveal className="text-center">
            <h2 className="text-[34px] font-bold tracking-[-0.015em] text-fg sm:text-[42px]">
              A payment channel in your agent&apos;s hands
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-[16px] text-fg-secondary">
              Every token chunk advances a signed offchain voucher—with live receipts and onchain
              proofs attached automatically.
            </p>
            <Link
              to="/app/playground"
              className="mt-4 inline-flex items-center gap-1 text-[14px] font-medium text-fg underline-offset-4 hover:underline"
            >
              Open Playground
            </Link>
          </Reveal>

          <Reveal delay={0.1} className="mt-10 grid grid-cols-1 items-center gap-6 rounded-[16px] border border-white/[0.04] bg-[#141517] p-7 shadow-card sm:p-9 lg:grid-cols-12">
            <div className="space-y-3.5 lg:col-span-4">
              <div className="rounded-[16px] border border-line-subtle bg-well p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[14px] font-semibold text-fg">MPP Channel Session</p>
                  <span className="rounded-[6px] bg-[var(--green-3)] px-2 py-0.5 font-mono text-[11px] text-success">
                    Open
                  </span>
                </div>
                <p className="mt-1 font-mono text-[11.5px] text-muted">
                  CBPJE3PS…2ZAH6XL
                </p>
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line-subtle pt-3">
                  <div>
                    <p className="text-caption text-[10.5px] text-muted">Deposited</p>
                    <p className="font-mono text-[14px] font-semibold tabular-nums text-fg">
                      $15.00
                    </p>
                  </div>
                  <div>
                    <p className="text-caption text-[10.5px] text-muted">Committed</p>
                    <p className="font-mono text-[14px] font-semibold tabular-nums text-fg">
                      24 units
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3.5">
                <div className="rounded-[10px] border border-line-subtle bg-well p-3.5">
                  <p className="font-mono text-[10.5px] text-success">Verified ✓</p>
                  <p className="mt-1 text-[13px] font-semibold text-fg">Signed Receipt</p>
                  <p className="font-mono text-[11px] text-muted">96 tokens · 17 units</p>
                </div>
                <div className="rounded-[10px] border border-line-subtle bg-well p-3.5">
                  <p className="font-mono text-[10.5px] text-fg-secondary">Soroban ✓</p>
                  <p className="mt-1 text-[13px] font-semibold text-fg">Settle Proof</p>
                  <p className="font-mono text-[11px] text-muted">tx 831117…47e1</p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-4">
              <div className="rounded-[12px] border border-line-subtle bg-well p-5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold text-fg">Live Stream</span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success" />
                    Mode A
                  </span>
                </div>
                <div className="mt-3.5 rounded-[10px] border border-line-subtle bg-surface p-4">
                  <p className="text-[13.5px] leading-[1.6] text-fg-secondary">
                    Soroban payment channels meter AI streams token by token, and settle onchain only
                    when needed.
                  </p>
                </div>
                <div className="mt-4 space-y-2">
                  <div className="flex justify-between text-[11.5px]">
                    <span className="text-caption text-muted">Metered spend</span>
                    <span className="font-mono font-semibold text-fg">17 units</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                    <motion.div
                      className="h-full w-2/3 origin-left rounded-full bg-white"
                      initial={{ scaleX: 0 }}
                      whileInView={{ scaleX: 1 }}
                      viewport={{ once: true }}
                      transition={{ duration: 1.6, ease: "easeOut", delay: 0.3 }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-[16px] border border-line-subtle bg-well p-4 lg:col-span-4">
              <Tabs
                label="Inspector"
                fill
                options={[{ id: "checkpoints", label: "Checkpoints" }, { id: "settlements", label: "Settlements" }]}
                value={inspectorTab}
                onChange={setInspectorTab}
              />
              <TabPanel id={inspectorTab} className="mt-4 space-y-3 text-[12.5px]">
                {(inspectorTab === "checkpoints"
                  ? [
                      { t: "00:00.14", label: "Prompt metered", val: "32 tokens" },
                      { t: "00:00.28", label: "Checkpoint #1 signed", val: "11 units" },
                      { t: "00:00.46", label: "Checkpoint #2 signed", val: "17 units" },
                      { t: "00:00.64", label: "Receipt verified", val: "Verified ✓" },
                    ]
                  : [
                      { t: "Open", label: "Channel opened", val: "$3.00" },
                      { t: "Top-Up", label: "Channel topped up", val: "+$2.00" },
                      { t: "Settle", label: "Incremental settlement", val: "$0.0017" },
                      { t: "Close", label: "Cooperative close", val: "Refunded ✓" },
                    ]
                ).map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-2 border-b border-line-subtle/60 pb-2.5 last:border-0 last:pb-0"
                  >
                    <div>
                      <span className="mr-2 font-mono text-[11px] text-muted">
                        {row.t}
                      </span>
                      <span className="font-medium text-fg">{row.label}</span>
                    </div>
                    <span className="font-mono text-[11.5px] font-medium text-fg-secondary">{row.val}</span>
                  </div>
                ))}
              </TabPanel>
            </div>
          </Reveal>
        </section>

        {/* 7. 2-Column Visual Cards: Unilateral Exit Stepper + REAL SVG Observability Chart */}
        <section className="mx-auto grid max-w-[1240px] grid-cols-1 gap-6 px-4 py-12 sm:px-6 md:grid-cols-2">
          <Reveal className="flex flex-col justify-between rounded-[16px] border border-white/[0.04] bg-[#141517] px-8 py-14 text-center sm:px-12">
            <div>
              <h3 className="text-[32px] font-bold leading-[1.1] tracking-[-0.015em] text-fg sm:text-[36px]">
                Trustless unilateral exit
              </h3>
              <p className="mx-auto mt-3 max-w-sm text-[15px] leading-[1.6] text-fg-secondary">
                If a gateway ever goes offline, recover your entire unspent deposit directly from
                Soroban with zero counterparty permission.
              </p>
              <Link
                to="/app/channels"
                className="mt-4 inline-flex items-center gap-1 text-[14px] font-medium text-fg underline-offset-4 hover:underline"
              >
                Inspect channels <ChevronRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="mx-auto mt-8 w-full max-w-[350px] rounded-[12px] border border-line bg-well p-5 text-left">
              <p className="text-center text-[12px] font-medium text-muted">
                Unilateral dispute flow
              </p>
              <RevealGroup stagger={0.35} className="mt-4 space-y-2.5">
                {["1. Start exit", "2. Wait 10 ledgers", "3. Claim refund"].map((step) => (
                  <RevealItem
                    key={step}
                    className="flex items-center justify-between rounded-control border border-line-subtle bg-surface px-3.5 py-2.5 text-[13px]"
                  >
                    <span className="font-medium text-fg">{step}</span>
                    <CheckCircle2 className="h-4 w-4 text-success" />
                  </RevealItem>
                ))}
              </RevealGroup>
              <div className="mt-5 flex flex-col items-center gap-1.5 pt-2 text-center">
                <ShieldCheck className="h-7 w-7 text-success" />
                <p className="text-[14px] font-semibold text-fg">Unspent balance recovered</p>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.12} className="flex flex-col justify-between rounded-[16px] border border-white/[0.04] bg-[#141517] px-8 py-14 sm:px-12">
            <LatencyAreaChart />
            <div className="mt-8 text-center">
              <h3 className="text-[32px] font-bold leading-[1.1] tracking-[-0.015em] text-fg sm:text-[36px]">
                Built-in metering and observability
              </h3>
              <p className="mx-auto mt-3 max-w-sm text-[15px] leading-[1.6] text-fg-secondary">
                Sub-millisecond offchain voucher signing with exact integer token accounting and
                real-time settlement telemetry.
              </p>
              <Link
                to="/app"
                className="mt-4 inline-flex items-center gap-1 text-[14px] font-medium text-fg underline-offset-4 hover:underline"
              >
                Open Gateway Overview <ChevronRight className="h-4 w-4" />
              </Link>
            </div>
          </Reveal>
        </section>

        {/* 8. Full-Width Console DAG Workflow Preview */}
        <section className="mx-auto max-w-[1240px] px-4 py-14 sm:px-6">
          <Reveal className="mb-10 text-center">
            <h2 className="text-[34px] font-bold tracking-[-0.015em] text-fg sm:text-[42px]">
              Automate channels, metering, and settlement
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-[16px] text-fg-secondary">
              Inspect every open channel, signed voucher, and onchain Stellar transaction from one
              unified console.
            </p>
            <Link
              to="/app"
              className="mt-4 inline-flex items-center gap-1 text-[14px] font-medium text-fg underline-offset-4 hover:underline"
            >
              Open App <ChevronRight className="h-4 w-4" />
            </Link>
          </Reveal>
          <Reveal delay={0.1}><ConsoleWorkflowMockup /></Reveal>
        </section>

        {/* 9. Bold Stacked Metric Strip */}
        <section className="my-10 border-y border-line-subtle bg-well/50 py-20">
          <RevealGroup stagger={0.18} className="mx-auto max-w-[1240px] space-y-5 px-4 text-center sm:px-6">
            <RevealItem className="text-[34px] font-bold tracking-[-0.015em] text-fg sm:text-[50px]">
              <CountUp text={modelCountLabel} /> live{" "}
              <span className="inline-flex rounded-xl bg-[#182b24] px-3 py-0.5 align-middle text-[22px] text-success sm:text-[28px]">
                OpenRouter
              </span>{" "}
              models
            </RevealItem>
            <RevealItem className="text-[34px] font-bold tracking-[-0.015em] text-fg sm:text-[50px]">
              Multi-stablecoin SEP-41 support
            </RevealItem>
            <RevealItem className="text-[34px] font-bold tracking-[-0.015em] text-fg sm:text-[50px]">
              100% verifiable on Stellar
            </RevealItem>
          </RevealGroup>
        </section>

        {/* 10. Closing CTA */}
        <section className="mx-auto max-w-[1240px] px-4 py-24 text-center sm:px-6">
          <Reveal>
          <h2 className="text-[40px] font-bold tracking-[-0.015em] text-fg sm:text-[54px]">
            Stream AI at sub-cent granularity
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-[17px] text-fg-secondary">
            Open a channel on Testnet in one click, or inspect the gateway console and live
            model catalog.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
            <Link
              to="/app"
              className="btn inline-flex items-center gap-2 rounded-full bg-white px-7 py-3 text-[14.5px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
            >
              Open App
            </Link>
            <Link
              to="/docs"
              className="btn inline-flex items-center gap-2 rounded-full border border-line bg-surface px-7 py-3 text-[14.5px] font-medium text-fg transition-colors hover:bg-surface-2"
            >
              Read Quickstart
            </Link>
          </div>
          </Reveal>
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
            </ul>
          </div>

          <div>
            <p className="text-[13px] font-semibold text-fg">Contracts</p>
            <ul className="mt-3 space-y-2.5 text-[13px] font-medium text-fg-secondary">
              <li>
                <a
                  href={`https://stellar.expert/explorer/public/contract/${VERIFIED_MAINNET_FACTORY}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-fg"
                >
                  Mainnet channel factory
                </a>
              </li>
              <li>
                <a
                  href={`https://stellar.expert/explorer/testnet/contract/${VERIFIED_TESTNET_FACTORY}`}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-fg"
                >
                  Testnet channel factory
                </a>
              </li>
              <li>
                <span className="text-caption text-[11.5px] text-muted">
                  MIT License · Inferenx
                </span>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
