import {
  Check,
  CheckCircle2,
  Code2,
  Cpu,
  GitBranch,
  Layers,
  Radio,
  ShieldCheck,
  Terminal,
  Zap,
} from "lucide-react";

/**
 * Radial starburst particle ring matching expo.dev's hero centerpiece.
 */
export function HeroStarburst() {
  const rays = Array.from({ length: 48 }, (_, i) => {
    const angle = (i * 360) / 48;
    const rad = (angle * Math.PI) / 180;
    const inner = i % 2 === 0 ? 74 : 84;
    const outer = i % 3 === 0 ? 132 : i % 2 === 0 ? 116 : 104;
    const x1 = 150 + Math.cos(rad) * inner;
    const y1 = 150 + Math.sin(rad) * inner;
    const x2 = 150 + Math.cos(rad) * outer;
    const y2 = 150 + Math.sin(rad) * outer;
    const opacity = i % 3 === 0 ? 0.42 : 0.22;
    return { x1, y1, x2, y2, opacity, i };
  });

  const dots = Array.from({ length: 36 }, (_, i) => {
    const angle = (i * 360) / 36 + 5;
    const rad = (angle * Math.PI) / 180;
    const dist = i % 3 === 0 ? 140 : i % 2 === 0 ? 124 : 94;
    return {
      cx: 150 + Math.cos(rad) * dist,
      cy: 150 + Math.sin(rad) * dist,
      r: i % 4 === 0 ? 1.7 : 1.1,
      opacity: i % 3 === 0 ? 0.5 : 0.28,
      i,
    };
  });

  return (
    <div className="relative flex h-[280px] w-[280px] items-center justify-center sm:h-[300px] sm:w-[300px]">
      <svg viewBox="0 0 300 300" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <defs>
          <radialGradient id="heroGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.14" />
            <stop offset="55%" stopColor="#0090ff" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#0c0d0e" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="150" cy="150" r="145" fill="url(#heroGlow)" />
        {rays.map((r) => (
          <line
            key={r.i}
            x1={r.x1}
            y1={r.y1}
            x2={r.x2}
            y2={r.y2}
            stroke="#edeef0"
            strokeOpacity={r.opacity}
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeDasharray={r.i % 4 === 0 ? "4 6" : "2 5"}
          />
        ))}
        {dots.map((d) => (
          <circle
            key={d.i}
            cx={d.cx}
            cy={d.cy}
            r={d.r}
            fill="#edeef0"
            fillOpacity={d.opacity}
          />
        ))}
      </svg>
      <div className="relative flex h-24 w-24 items-center justify-center rounded-[22px] bg-white shadow-[0_0_60px_rgba(255,255,255,0.18)]">
        <svg viewBox="0 0 32 32" className="h-14 w-14" fill="none" aria-hidden="true">
          <path d="M8.5 8.5V23.5" stroke="#0090ff" strokeWidth="3.2" strokeLinecap="round" />
          <path
            d="M14.5 8.5L23.5 23.5M23.5 8.5L14.5 23.5"
            stroke="#111113"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  );
}

/**
 * Floating vertical isometric layered glass-pane blueprint matching expo.dev's
 * "Building blocks for agentic workflows" graphic (image_17660c.png).
 */
export function IsometricWorkflowGraphic({ activeStage }: { activeStage: string }) {
  const stageIdx =
    activeStage === "open" ? 0 : activeStage === "stream" ? 1 : activeStage === "settle" ? 2 : 3;

  return (
    <div className="relative flex w-full items-center justify-center py-2">
      <svg
        viewBox="0 0 460 440"
        className="h-auto w-full max-w-[440px]"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="paneBack" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#32353b" stopOpacity="0.58" />
            <stop offset="100%" stopColor="#1b1d20" stopOpacity="0.4" />
          </linearGradient>
          <linearGradient id="spotlightCard" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0d2847" stopOpacity="0.45" />
            <stop offset="72%" stopColor="#1c2c42" stopOpacity="0.72" />
            <stop offset="92%" stopColor="#dbeafe" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.55" />
          </linearGradient>
          <linearGradient id="cubeTop" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#26292e" />
            <stop offset="100%" stopColor="#1c1e22" />
          </linearGradient>
          <linearGradient id="cubeRight" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#696e77" />
            <stop offset="100%" stopColor="#43484e" />
          </linearGradient>
        </defs>

        {/* Plane 3 (Back solid dark rounded isometric glass slab) */}
        <g transform="translate(228, 36) skewY(28)">
          <rect
            x="0"
            y="0"
            width="148"
            height="252"
            rx="28"
            fill="url(#paneBack)"
            stroke={stageIdx === 3 ? "#60a5fa" : "#5a6169"}
            strokeWidth={stageIdx === 3 ? "1.6" : "1.1"}
          />
        </g>

        {/* Plane 2 (Middle solid glowing blue outline phone/channel pane + pill notch) */}
        <g transform="translate(152, 62) skewY(28)">
          <rect
            x="0"
            y="0"
            width="148"
            height="252"
            rx="28"
            fill="#141517"
            fillOpacity="0.55"
            stroke={stageIdx === 1 || stageIdx === 2 ? "#60a5fa" : "#3b9eff"}
            strokeWidth={stageIdx === 1 || stageIdx === 2 ? "1.8" : "1.35"}
          />
          {/* Pill notch */}
          <rect
            x="44"
            y="18"
            width="60"
            height="16"
            rx="8"
            fill="#141517"
            stroke="#3b9eff"
            strokeWidth="1.2"
          />
        </g>

        {/* Plane 1 (Front dashed blue outline pane) */}
        <g transform="translate(78, 96) skewY(28)">
          <rect
            x="0"
            y="0"
            width="148"
            height="252"
            rx="28"
            fill="none"
            stroke={stageIdx === 0 ? "#70b8ff" : "#3b9eff"}
            strokeWidth={stageIdx === 0 ? "1.6" : "1.2"}
            strokeDasharray="6 6"
          />
        </g>

        {/* Floating 3D isometric shaded cube centered between middle and front planes */}
        <g transform={`translate(182, ${166 + (stageIdx === 2 ? -10 : 0)})`}>
          {/* Top face */}
          <polygon
            points="52,0 104,28 52,56 0,28"
            fill="url(#cubeTop)"
            stroke="#edeef0"
            strokeWidth="1.2"
          />
          {/* Left face */}
          <polygon
            points="0,28 52,56 52,114 0,86"
            fill="#191b1f"
            stroke="#edeef0"
            strokeWidth="1.2"
          />
          {/* Right lit face */}
          <polygon
            points="52,56 104,28 104,86 52,114"
            fill="url(#cubeRight)"
            stroke="#edeef0"
            strokeWidth="1.2"
          />
        </g>

        {/* Front glowing glass voucher card */}
        <g transform="translate(86, 224) skewY(28)">
          <rect
            x="0"
            y="0"
            width="130"
            height="72"
            rx="16"
            fill="url(#spotlightCard)"
            stroke="#70b8ff"
            strokeWidth="1.35"
          />
        </g>

        {/* Blue orb checkpoint + dashed projection rays to crisp white agent head */}
        <circle cx="182" cy="296" r="18" fill="#60a5fa" />
        <line
          x1="168"
          y1="286"
          x2="112"
          y2="342"
          stroke="#70b8ff"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />
        <line
          x1="184"
          y1="312"
          x2="122"
          y2="356"
          stroke="#70b8ff"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />

        {/* Agent base diamond + crisp white minimalist agent sphere */}
        <polygon points="104,358 144,378 104,398 64,378" fill="#232529" />
        <circle cx="104" cy="348" r="22" fill="#f3f4f6" />
        <rect x="103" y="343" width="6" height="2" rx="1" fill="#111113" />
        <rect x="113" y="343" width="6" height="2" rx="1" fill="#111113" />
      </svg>
    </div>
  );
}

/**
 * 1:1 replication of left card visual from image_17d365.png:
 * Pure-black rounded-square hub tile, delicate thin curved connectors,
 * and 3 dark charcoal rounded-square interface tiles.
 */
export function HubSpokeGraphic() {
  return (
    <div className="flex flex-col items-center pt-2 pb-4">
      {/* Pure black hub tile */}
      <div className="flex h-[92px] w-[92px] items-center justify-center rounded-[24px] bg-[#000000] shadow-[0_14px_34px_rgba(0,0,0,0.55)]">
        <svg viewBox="0 0 32 32" className="h-11 w-11" fill="none" aria-hidden="true">
          <path d="M8.5 8.5V23.5" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" />
          <path
            d="M14.5 8.5L23.5 23.5M23.5 8.5L14.5 23.5"
            stroke="#ffffff"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Delicate smooth curved connectors */}
      <svg viewBox="0 0 340 84" className="h-[84px] w-full max-w-[340px]" fill="none" aria-hidden="true">
        <path
          d="M170 0 C170 42, 166 52, 62 66 C48 68, 44 74, 44 84"
          stroke="#2c2f34"
          strokeWidth="1.25"
        />
        <path d="M170 0 V84" stroke="#2c2f34" strokeWidth="1.25" />
        <path
          d="M170 0 C170 42, 174 52, 278 66 C292 68, 296 74, 296 84"
          stroke="#2c2f34"
          strokeWidth="1.25"
        />
      </svg>

      {/* 3 rounded-square charcoal tiles (NOT circular) */}
      <div className="grid w-full max-w-[340px] grid-cols-3 place-items-center gap-4">
        {[
          { label: "cli", icon: Terminal },
          { label: "sdk", icon: Code2 },
          { label: "mcp", icon: Cpu },
        ].map(({ label, icon: Icon }) => (
          <div
            key={label}
            className="flex h-[76px] w-[76px] flex-col items-center justify-center gap-1.5 rounded-[20px] bg-[#1e2023]"
          >
            <Icon className="h-6 w-6 text-[#b0b4ba]" />
            <span className="text-caption font-mono text-[10px] tracking-[0.04em] text-[#8b9098]">
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 1:1 replication of right card stacked UI from image_17d365.png:
 * Lighter charcoal narrower back card peeking behind a pure-black overlapping front card
 * with horizontal dark-to-emerald-green gradient status row.
 */
export function StackedSettlementCard() {
  return (
    <div className="mx-auto flex w-full max-w-[380px] flex-col items-center pt-6 pb-8">
      {/* Back narrower lighter-charcoal card peeking behind front card */}
      <div className="z-0 -mb-3 flex w-[88%] items-center justify-between rounded-t-[16px] border border-b-0 border-white/[0.06] bg-[#1e2023] px-4 pt-3 pb-6">
        <div className="flex items-center gap-2 text-[12.5px]">
          <GitBranch className="h-3.5 w-3.5 text-[#777b84]" />
          <span className="font-medium text-[#b0b4ba]">Channel settles</span>
          <span className="text-caption font-mono text-[#696e77]">#124</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-caption text-[11px] text-[#696e77]">4s ago</span>
          <span className="rounded-full bg-[#6b7078]/85 px-2.5 py-0.5 text-[10.5px] font-medium text-[#edeef0]">
            Settles
          </span>
        </div>
      </div>

      {/* Front full-width pure-black overlapping card */}
      <div className="z-10 w-full rounded-[20px] border border-white/[0.08] bg-[#050506] p-5 text-left shadow-[0_22px_48px_rgba(0,0,0,0.72)]">
        <div className="flex items-center gap-2.5 text-[15px] font-semibold text-white">
          <Layers className="h-4 w-4 text-white" />
          <span>Incremental settle()</span>
        </div>

        <div className="text-caption mt-4 grid grid-cols-3 text-[11.5px] text-[#777b84]">
          <span>Network</span>
          <span>Finality</span>
          <span className="text-right">Status</span>
        </div>

        {/* Inner rounded pill row with dark-to-emerald horizontal gradient */}
        <div className="mt-2 grid grid-cols-3 items-center rounded-[10px] border border-white/[0.06] bg-gradient-to-r from-[#141517] via-[#101c17] to-[#0c291c] px-3.5 py-2.5 text-[13px]">
          <div className="flex items-center gap-2 font-semibold text-white">
            <Zap className="h-3.5 w-3.5 text-white" />
            <span>Stellar</span>
          </div>
          <span className="font-medium text-[#c5c9d0]">4.2s</span>
          <div className="flex items-center justify-end gap-1.5 font-semibold text-[#3dd68c]">
            <span>100%</span>
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#3dd68c] text-[#050506]">
              <Check className="h-2.5 w-2.5 stroke-[3]" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Real SVG area chart matching expo.dev's "Built-in monitoring and observability" card.
 */
export function LatencyAreaChart() {
  const points = [
    [0, 56],
    [38, 44],
    [76, 62],
    [114, 52],
    [152, 70],
    [190, 48],
    [228, 36],
    [266, 50],
    [304, 30],
    [342, 34],
    [380, 26],
  ];
  const linePath = points
    .map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x} ${y}`)
    .join(" ");
  const areaPath = `${linePath} L 380 110 L 0 110 Z`;

  return (
    <div className="rounded-control border border-line-subtle bg-well p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-caption text-[11px] text-muted">Checkpoint signing latency</p>
          <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-fg">0.82ms</p>
          <p className="text-caption text-[11px] text-success">
            -0.18ms since last session
          </p>
        </div>
        <span className="text-caption inline-flex items-center gap-1.5 rounded-full border border-line-subtle bg-surface px-2.5 py-0.5 font-mono text-[10px] text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-success" />
          3.8K checkpoints
        </span>
      </div>

      <div className="mt-3">
        <svg viewBox="0 0 380 116" className="h-28 w-full overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id="latencyGreen" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#30a46c" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#30a46c" stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {[28, 56, 84].map((y) => (
            <line
              key={y}
              x1="0"
              y1={y}
              x2="380"
              y2={y}
              stroke="#2e3135"
              strokeDasharray="3 4"
              strokeWidth="1"
            />
          ))}
          <path d={areaPath} fill="url(#latencyGreen)" />
          <path
            d={linePath}
            fill="none"
            stroke="#3dd68c"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="380" cy="26" r="3.5" fill="#3dd68c" />
        </svg>
        <div className="text-caption mt-1 flex justify-between font-mono text-[10px] text-muted">
          <span>Turn 1</span>
          <span>Turn 4</span>
          <span>Turn 8</span>
          <span>Turn 12</span>
          <span>Now</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-5 gap-2 border-t border-line-subtle pt-3">
        {[
          { k: "Median", v: "0.82ms" },
          { k: "Avg", v: "1.14ms" },
          { k: "Min", v: "0.41ms" },
          { k: "P90", v: "1.85ms" },
          { k: "P99", v: "2.40ms" },
        ].map((m) => (
          <div key={m.k}>
            <p className="text-caption text-[10px] text-muted">{m.k}</p>
            <p className="mt-0.5 font-mono text-[12px] font-semibold tabular-nums text-fg">
              {m.v}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Full-width visual Console DAG workflow preview matching expo.dev's Workflows section.
 */
export function ConsoleWorkflowMockup() {
  return (
    <div className="overflow-hidden rounded-[28px] border border-white/[0.05] bg-[#141517] shadow-card">
      <div className="flex items-center justify-between border-b border-line-subtle bg-well px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-surface-3" />
          <span className="h-2.5 w-2.5 rounded-full bg-surface-3" />
          <span className="h-2.5 w-2.5 rounded-full bg-surface-3" />
          <span className="text-caption ml-2 font-mono text-[11px] text-muted">
            inferenx / channels / CBPJE3…6XL
          </span>
        </div>
        <span className="text-caption inline-flex items-center gap-1.5 rounded-full border border-[var(--green-7)] bg-[var(--green-3)] px-2.5 py-0.5 font-mono text-[10px] text-success">
          <CheckCircle2 className="h-3 w-3" />
          Verified on Stellar Testnet
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12">
        <div className="hidden border-r border-line-subtle bg-well/60 p-4 md:col-span-3 md:block">
          <p className="text-caption mb-2 font-mono text-[10px] uppercase tracking-[0.06em] text-muted">
            Console
          </p>
          <div className="space-y-1 text-[12px]">
            {[
              { name: "Overview", icon: Layers, active: false },
              { name: "Playground", icon: Terminal, active: false },
              { name: "Channel Graph", icon: GitBranch, active: true },
              { name: "Mode A Stream", icon: Radio, active: false },
              { name: "Dispute Exit", icon: ShieldCheck, active: false },
            ].map(({ name, icon: Icon, active }) => (
              <div
                key={name}
                className={`flex items-center gap-2 rounded-control px-2.5 py-1.5 font-medium ${
                  active ? "border border-line bg-surface-2 text-fg" : "text-fg-secondary"
                }`}
              >
                <Icon className="h-3.5 w-3.5 text-muted" />
                {name}
              </div>
            ))}
          </div>
        </div>

        <div className="p-6 md:col-span-9">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle pb-4">
            <div>
              <p className="text-[15px] font-semibold text-fg">Channel lifecycle pipeline</p>
              <p className="text-caption text-[12px] text-muted">
                One on-chain open, unlimited off-chain token vouchers, incremental settlement
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-control border border-line-subtle bg-well px-3 py-1 font-mono text-[11px] font-medium text-link">
              <Zap className="h-3 w-3" />
              0 gas per token
            </span>
          </div>

          <div className="mt-6 grid grid-cols-1 items-center gap-4 sm:grid-cols-4">
            {[
              { title: "Factory::open", sub: "1.0 XLM locked", time: "4.1s" },
              { title: "Mode A Stream", sub: "96 tokens · 17 str", time: "0.8ms/sig" },
              { title: "Channel::settle", sub: "Incremental claim", time: "4.3s" },
              { title: "Close / Refund", sub: "Non-custodial exit", time: "10 ledgers" },
            ].map((node, idx) => (
              <div key={node.title} className="relative">
                <div className="rounded-control border border-line bg-well p-3.5">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                    {node.title}
                  </span>
                  <p className="text-caption mt-1.5 font-mono text-[11px] text-muted">
                    {node.sub}
                  </p>
                  <p className="text-caption mt-2 font-mono text-[10px] text-link">{node.time}</p>
                </div>
                {idx < 3 && (
                  <div
                    aria-hidden
                    className="hidden sm:block absolute top-1/2 -right-4 h-[1.5px] w-4 bg-line"
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
