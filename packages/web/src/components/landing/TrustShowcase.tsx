import type { CSSProperties, ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Coins,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  UserX,
  Wallet,
} from "lucide-react";
import { cn } from "../../lib/cn";
import { InferenxLogo } from "../brand/InferenxLogo";

const ADVANCE_MS = 6000;

interface TrustPoint {
  id: string;
  icon: typeof KeyRound;
  title: string;
  body: string;
  visual: ReactNode;
}

function ApprovalRow({
  logo,
  wallet,
  what,
  actionLabel = "Approve",
}: {
  logo: ReactNode;
  wallet: string;
  what: string;
  actionLabel?: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3.5 text-fg shadow-card">
      {logo}
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-sm font-medium text-fg">{wallet}</span>
        <span className="block truncate text-xs text-muted">{what}</span>
      </span>
      <span className="shrink-0 rounded-full border border-line bg-surface-3 px-3 py-1 text-xs font-medium text-fg">
        {actionLabel}
      </span>
    </div>
  );
}

interface TimelineStep {
  id: string;
  title: string;
  state: "done" | "failed";
}

function GuardTimeline({
  steps,
  reduced,
}: {
  steps: readonly TimelineStep[];
  reduced: boolean;
}) {
  return (
    <ol className="relative text-left">
      {steps.map((step, i) => {
        const last = i === steps.length - 1;
        return (
          <li key={step.id} className="relative flex gap-4 pb-6 last:pb-0">
            {!last ? (
              <span
                aria-hidden="true"
                className="absolute top-9 bottom-1 left-[17px] w-0.5 overflow-hidden rounded-full bg-line"
              >
                <span
                  className={cn(
                    "block w-full bg-[#16c784]",
                    !reduced && "transition-[height] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  )}
                  style={{ height: step.state === "done" ? "100%" : "0%" }}
                />
              </span>
            ) : null}
            <span className="relative z-10 shrink-0">
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-[11px] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_8px_18px_rgba(0,0,0,0.35)]",
                  step.state === "done"
                    ? "bg-gradient-to-b from-[#22d38a] to-[#089981]"
                    : "bg-gradient-to-b from-[#ff5260] to-[#d92638]",
                )}
              >
                {step.state === "done" ? (
                  <Check className="size-4 stroke-[2.5]" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-4 stroke-[2.2]" aria-hidden="true" />
                )}
              </span>
            </span>
            <div className="min-w-0 flex-1 pt-1.5">
              <p className="text-sm font-medium text-fg">{step.title}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function MeteringBreakdownCard() {
  return (
    <div className="flex w-full max-w-sm flex-col gap-3 rounded-3xl border border-line bg-surface p-5 text-left text-sm text-fg shadow-card">
      <p className="text-[11px] font-medium uppercase tracking-[0.09em] text-muted">
        Live · 1,000 tokens · Claude Sonnet 4
      </p>
      <dl className="flex flex-col gap-2.5 text-[13px]">
        <div className="flex items-center justify-between gap-3">
          <dt className="flex items-center gap-2 text-muted">
            <span className="size-2 rounded-full bg-fg-secondary" aria-hidden="true" />
            OpenRouter upstream rate
          </dt>
          <dd className="font-medium tabular-nums text-fg">$0.0030</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="flex items-center gap-2 text-muted">
            <span className="size-2 rounded-full bg-success" aria-hidden="true" />
            Per-token Soroban gas
          </dt>
          <dd className="font-medium tabular-nums text-fg">$0.0000</dd>
        </div>
        <div className="flex items-center justify-between gap-3 text-muted">
          <dt className="flex items-center gap-2">
            <span className="size-2 rounded-full bg-preview" aria-hidden="true" />
            Inferenx gateway markup
          </dt>
          <dd className="font-medium tabular-nums text-success">0%</dd>
        </div>
        <div className="mt-1 flex items-center justify-between border-t border-line pt-3 font-medium">
          <dt className="text-fg">Total billed on channel</dt>
          <dd className="tabular-nums text-success">$0.0030</dd>
        </div>
      </dl>
    </div>
  );
}

export function TrustShowcase() {
  const [active, setActive] = useState(0);
  const [still, setStill] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setStill(mq.matches);
    const handler = (e: MediaQueryListEvent) => setStill(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const points: readonly TrustPoint[] = [
    {
      id: "custody",
      icon: KeyRound,
      title: "Your keys, your Soroban channel",
      body: "Inferenx never holds custody of your funds. Your wallet locks a bounded balance in a one-way Soroban payment channel, and your key can trigger a unilateral exit anytime.",
      visual: (
        <div className="flex w-full max-w-sm flex-col gap-3">
          <ApprovalRow
            logo={
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.08] text-fg-secondary">
                <Wallet className="size-4" aria-hidden="true" />
              </span>
            }
            wallet="Your Stellar wallet"
            what="Lock $25.00 deposit in Soroban channel"
            actionLabel="Approve"
          />
          <ApprovalRow
            logo={
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#3dd68c]/18 text-[#3dd68c]">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </span>
            }
            wallet="Channel Commitment Key"
            what="Sign off-chain per-token vouchers only"
            actionLabel="Bound"
          />
        </div>
      ),
    },
    {
      id: "gate",
      icon: RefreshCw,
      title: "Mid-stream checkpoint guard",
      body: "Every streaming response meters exact tokens in lockstep with signed payment checkpoints. If a request exceeds your channel cap, the stream halts before overspending.",
      visual: (
        <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-5 shadow-card">
          <GuardTimeline
            reduced={still}
            steps={[
              { id: "challenge", title: "HTTP 402 challenge verified", state: "done" },
              { id: "cap", title: "Voucher above channel cap blocked", state: "failed" },
              { id: "receipt", title: "Signed payment receipt issued", state: "done" },
            ]}
          />
        </div>
      ),
    },
    {
      id: "metering",
      icon: Coins,
      title: "Exact token metering before settlement",
      body: "Prompt and completion tokens are priced with exact integer precision across Stellar SEP-41 stablecoins—settling incrementally on-chain with zero gas per token.",
      visual: <MeteringBreakdownCard />,
    },
    {
      id: "account",
      icon: UserX,
      title: "No account, no API keys",
      body: "No email, no credit card, no vendor lock-in. Open a Stellar payment channel once, point any OpenAI SDK, CLI, or MCP agent at Inferenx, and pay strictly for tokens streamed.",
      visual: (
        <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-3xl border border-line bg-surface p-6 text-center text-fg shadow-card">
          <InferenxLogo size={48} className="rounded-2xl" />
          <p className="text-base font-medium text-fg">Open, stream, settle.</p>
          <p className="text-sm text-muted">
            Non-custodial on Stellar. Verified on-chain, nowhere else.
          </p>
        </div>
      ),
    },
  ];

  const point = points[active] ?? points[0];

  return (
    <section id="trust" className="mx-auto max-w-[1240px] px-4 py-16 sm:px-6 sm:py-20">
      <div className="grid items-center gap-10 lg:grid-cols-[1fr_1.1fr]">
        {/* Left column: Temper borderless list with full-row sweep fill */}
        <div className="flex flex-col gap-6">
          <p className="text-caption text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
            / Trust
          </p>
          <h2 className="text-[36px] font-bold leading-[1.08] tracking-[-0.03em] text-fg text-balance sm:text-[44px]">
            Pay-per-token, safe by design.
          </h2>

          <ul className="flex flex-col gap-2">
            {points.map((p, i) => {
              const IconComp = p.icon;
              const isActive = i === active;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setActive(i)}
                    aria-pressed={isActive}
                    className={cn(
                      "relative w-full overflow-hidden rounded-2xl px-4 py-3.5 text-left transition-colors",
                      isActive ? "bg-surface ring-1 ring-line" : "hover:bg-surface",
                    )}
                  >
                    {isActive && !still ? (
                      <span
                        key={`${p.id}-${active}-fill`}
                        aria-hidden="true"
                        className="temper-progress-fill pointer-events-none absolute inset-0"
                        style={
                          {
                            "--progress-duration": `${ADVANCE_MS}ms`,
                            background:
                              "linear-gradient(90deg, rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0.13) 100%)",
                          } as CSSProperties
                        }
                        onAnimationEnd={() => setActive((n) => (n + 1) % points.length)}
                      />
                    ) : null}

                    <span className="relative flex items-center gap-3 text-[15px] font-medium text-fg">
                      <IconComp
                        className={cn(
                          "size-4 shrink-0",
                          isActive ? "text-fg" : "text-muted",
                        )}
                        aria-hidden="true"
                      />
                      {p.title}
                    </span>

                    {isActive ? (
                      <span className="relative mt-1.5 block pl-7 text-[14px] font-[450] leading-relaxed text-fg-secondary">
                        {p.body}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Right column: Dark showcase panel with dot-grid, blurred bottom glow & tilted rising visual */}
        <div className="relative isolate flex min-h-[24rem] flex-col overflow-hidden rounded-[2.25rem] border border-line bg-surface-2 p-6 text-fg shadow-card sm:min-h-[30rem] sm:p-8">
          {/* Subtle fading dot-grid pattern */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -z-10"
            style={{
              backgroundImage:
                "radial-gradient(circle, rgba(128, 128, 140, 0.22) 1px, transparent 1px)",
              backgroundSize: "18px 18px",
              WebkitMaskImage: "linear-gradient(to bottom, black 0%, transparent 75%)",
              maskImage: "linear-gradient(to bottom, black 0%, transparent 75%)",
            }}
          />

          {/* Large blurred bottom radial glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-40 left-1/2 -z-10 h-96 w-[130%] -translate-x-1/2 rounded-full blur-2xl"
            style={{
              background:
                "radial-gradient(closest-side, rgba(176, 180, 186, 0.20), rgba(119, 123, 132, 0.08) 55%, transparent)",
            }}
          />

          {/* Top caption bar */}
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-[0.08em] text-muted">
            <span>
              / 0{active + 1} — {point.title}
            </span>
            <span className="tabular-nums">
              {active + 1} / {points.length}
            </span>
          </div>

          {/* Tilted rising showcase card */}
          <div className="flex flex-1 items-center justify-center py-8">
            <div key={point.id} className="temper-rise flex w-full justify-center">
              <div className="flex w-full max-w-sm -rotate-2 justify-center drop-shadow-[0_30px_40px_rgba(0,0,0,0.55)]">
                {point.visual}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
