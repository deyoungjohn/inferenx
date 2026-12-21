import { CheckCircle2, Code2, Cpu, GitBranch, Layers, Radio, ShieldCheck, Terminal, Zap } from "lucide-react";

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
 * Isometric 3D blueprint illustration matching expo.dev's workflow switcher graphic.
 */
export function IsometricWorkflowGraphic({ activeStage }: { activeStage: string }) {
  const layers = [
    { id: "open", label: "Soroban Channel Escrow", y: 68 },
    { id: "stream", label: "Mode A SSE Token Meter", y: 120 },
    { id: "settle", label: "Incremental Settlement", y: 172 },
    { id: "dispute", label: "Unilateral Refund Exit", y: 224 },
  ];

  return (
    <div className="relative flex h-full min-h-[300px] w-full items-center justify-center overflow-hidden rounded-control bg-well/60 p-4">
      <svg viewBox="0 0 460 320" className="h-auto w-full max-w-[440px]" aria-hidden="true">
        <defs>
          <linearGradient id="isoBlueFill" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0090ff" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#205d9e" stopOpacity="0.18" />
          </linearGradient>
          <linearGradient id="isoDarkFill" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#272a2d" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#18191b" stopOpacity="0.25" />
          </linearGradient>
        </defs>

        {/* Subtle isometric wireframe grid backdrop */}
        <g stroke="#2e3135" strokeOpacity="0.45" strokeWidth="1">
          <line x1="230" y1="22" x2="230" y2="296" strokeDasharray="3 4" />
          <line x1="95" y1="90" x2="95" y2="250" strokeDasharray="3 4" />
          <line x1="365" y1="90" x2="365" y2="250" strokeDasharray="3 4" />
        </g>

        {/* Render bottom-to-top so upper layers overlap naturally */}
        {[...layers].reverse().map((layer) => {
          const isActive = layer.id === activeStage;
          const cy = layer.y;
          const pts = `230,${cy - 36} 352,${cy} 230,${cy + 36} 108,${cy}`;
          const sideLeft = `108,${cy} 230,${cy + 36} 230,${cy + 46} 108,${cy + 10}`;
          const sideRight = `352,${cy} 230,${cy + 36} 230,${cy + 46} 352,${cy + 10}`;
          return (
            <g key={layer.id} className="transition-all duration-300">
              <polygon
                points={sideLeft}
                fill={isActive ? "#0d2847" : "#18191b"}
                stroke={isActive ? "#3b9eff" : "#363a3f"}
                strokeWidth={isActive ? "1.3" : "0.9"}
              />
              <polygon
                points={sideRight}
                fill={isActive ? "#103561" : "#212225"}
                stroke={isActive ? "#3b9eff" : "#363a3f"}
                strokeWidth={isActive ? "1.3" : "0.9"}
              />
              <polygon
                points={pts}
                fill={isActive ? "url(#isoBlueFill)" : "url(#isoDarkFill)"}
                stroke={isActive ? "#70b8ff" : "#43484e"}
                strokeWidth={isActive ? "1.5" : "1"}
              />
              {/* Internal isometric grid lines on active plane */}
              {isActive && (
                <g stroke="#70b8ff" strokeOpacity="0.45" strokeWidth="0.9">
                  <line x1="169" y1={cy - 18} x2="291" y2={cy + 18} />
                  <line x1="291" y1={cy - 18} x2="169" y2={cy + 18} />
                  <circle cx="230" cy={cy} r="5" fill="#70b8ff" />
                </g>
              )}
              <text
                x="366"
                y={cy + 4}
                fill={isActive ? "#edeef0" : "#696e77"}
                fontSize="11"
                fontWeight={isActive ? "600" : "400"}
                fontFamily="Inter Variable, Inter, sans-serif"
              >
                {layer.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * Hub-and-spoke diagram matching expo.dev's "Get your app on every device" card.
 */
export function HubSpokeGraphic() {
  return (
    <div className="flex flex-col items-center py-4">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface-2 shadow-card">
        <svg viewBox="0 0 32 32" className="h-8 w-8" fill="none" aria-hidden="true">
          <path d="M8.5 8.5V23.5" stroke="#0090ff" strokeWidth="3.2" strokeLinecap="round" />
          <path
            d="M14.5 8.5L23.5 23.5M23.5 8.5L14.5 23.5"
            stroke="#edeef0"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <svg viewBox="0 0 300 68" className="h-16 w-[280px]" fill="none" aria-hidden="true">
        <path d="M150 0 V28 C150 44 50 32 50 68" stroke="#363a3f" strokeWidth="1.4" />
        <path d="M150 0 V68" stroke="#363a3f" strokeWidth="1.4" />
        <path d="M150 0 V28 C150 44 250 32 250 68" stroke="#363a3f" strokeWidth="1.4" />
      </svg>
      <div className="grid w-[280px] grid-cols-3 place-items-center gap-4">
        {[
          { label: "CLI", icon: Terminal },
          { label: "SDK", icon: Code2 },
          { label: "MCP", icon: Cpu },
        ].map(({ label, icon: Icon }) => (
          <div key={label} className="flex flex-col items-center gap-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-line bg-surface-2 text-fg">
              <Icon className="h-5 w-5" />
            </div>
            <span className="text-caption text-[11px] text-muted">{label}</span>
          </div>
        ))}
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
    <div className="overflow-hidden rounded-card border border-line-subtle bg-surface shadow-card">
      {/* Window chrome */}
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
        {/* Mini left console sidebar */}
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
                  active
                    ? "border border-line bg-surface-2 text-fg"
                    : "text-fg-secondary"
                }`}
              >
                <Icon className="h-3.5 w-3.5 text-muted" />
                {name}
              </div>
            ))}
          </div>
        </div>

        {/* Right DAG Workflow Graph */}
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

          {/* Visual Node Graph */}
          <div className="mt-6 grid grid-cols-1 items-center gap-4 sm:grid-cols-4">
            {[
              { title: "Factory::open", sub: "1.0 XLM locked", time: "4.1s" },
              { title: "Mode A Stream", sub: "96 tokens · 17 str", time: "0.8ms/sig" },
              { title: "Channel::settle", sub: "Incremental claim", time: "4.3s" },
              { title: "Close / Refund", sub: "Non-custodial exit", time: "10 ledgers" },
            ].map((node, idx) => (
              <div key={node.title} className="relative">
                <div className="rounded-control border border-line bg-well p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                      {node.title}
                    </span>
                  </div>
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
