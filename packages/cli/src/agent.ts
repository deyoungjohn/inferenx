import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import {
  CostLimitError,
  createFilePayoutLog,
  InferenxClient,
  defaultRpcConfig,
  getAgentWalletState,
  getL1ExpertContractUrl,
  getSmartWalletTokenBalance,
  openChannelFromSmartWallet,
  probeSmartWalletPolicy,
  type AgentWalletState,
  ChannelRegistrationError,
} from "@inferenx/sdk-client";
import {
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  decodeAgentToken,
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  type L1Network,
} from "@inferenx/shared";
import { Contract, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { chooseFactory } from "./factory.js";
import { colorPerStream, createPalette, paintHelp, sanitizeTerminalText, streamSupportsColor } from "./colors.js";
import { defaultSessionPath, isSavedChannelOpen, loadSession, saveUnregisteredChannel } from "./session.js";
import {
  defaultWalletSessionPath,
  fundViaFriendbot,
  loadWalletSession,
  resolveStellarCliIdentitySecret,
} from "./stellar-keys.js";

export interface AgentCliIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  client?: InferenxClient;
}

export interface AgentRunContext {
  subcommand: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
  network: L1Network;
  gatewayUrl: string;
  rpcUrl?: string;
  networkPassphrase?: string;
  io: AgentCliIo;
}

interface BillingEntry {
  step: number;
  kind: "llm" | "image";
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUnits: bigint;
  receiptId: string;
  receiptVerified: boolean;
  note: string;
}

interface ParsedToolAction {
  thought?: string;
  tool: string;
  args: Record<string, unknown>;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "target",
  ".next",
  "bundles",
  "worktrees",
  ".data",
]);

function getStr(flags: Record<string, string | boolean>, key: string, fallback?: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : fallback;
}

const SENSITIVE_BASENAME_PATTERNS: ReadonlyArray<RegExp> = [
  /^\.env(\..+)?$/i,
  /\.env$/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  // With their backups, such as wallet.json.CABC.bak.json.
  /^(wallet|session)\.json(\..+)?$/i,
  /^\.(npmrc|netrc|pypirc|htpasswd|pgpass)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^secrets?\.(json|ya?ml|toml|txt|ini|cfg)$/i,
  /credentials\.(json|ya?ml|toml|txt|ini)$/i,
];

const SENSITIVE_DIR_SEGMENTS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".inferenx",
  ".kube",
  ".git",
  ".docker",
  ".config",
]);

const MAX_TOOL_READ_FILE_BYTES = 1_048_576; // 1 MB OOM/DoS ceiling

/**
 * Checks `lstatSync` directly (catching BOTH live and dangling symlinks)
 * before writing output files.
 */
export function assertNotSymlinkPath(filePath: string): void {
  try {
    const st = lstatSync(filePath);
    if (st.isSymbolicLink()) {
      throw new Error(`Security block: refusing to write through symlink at ${filePath}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return;
    }
    throw err;
  }
}

export function isSensitiveWorkspacePath(relOrAbsPath: string): boolean {
  const parts = relOrAbsPath.split(/[\\/]+/).filter(Boolean);
  for (const part of parts) {
    if (SENSITIVE_DIR_SEGMENTS.has(part.toLowerCase())) {
      return true;
    }
  }
  const base = basename(relOrAbsPath);
  return SENSITIVE_BASENAME_PATTERNS.some((re) => re.test(base));
}

export function redactSensitiveSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]")
    .replace(/\bifx_tok_v1\.[A-Za-z0-9_-]{20,}/g, "[REDACTED_INFERENX_AGENT_TOKEN]")
    .replace(/\bS[A-Z2-7]{55}\b/g, "[REDACTED_STELLAR_SECRET]")
    .replace(/\bsk-(?:or-v1-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[REDACTED_GITHUB_TOKEN]")
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi, "Bearer [REDACTED_TOKEN]");
}

/**
 * Resolves canonical real paths via `realpathSync` to defeat symlink escapes
 * and rejects sensitive dotfiles/credential files.
 */
export function jailPath(workspaceRoot: string, userPath: string): string {
  const lexicalRoot = resolve(workspaceRoot);
  const canonicalRoot = existsSync(lexicalRoot) ? realpathSync(lexicalRoot) : lexicalRoot;
  const candidate = resolve(canonicalRoot, userPath || ".");
  if (candidate !== canonicalRoot && !candidate.startsWith(canonicalRoot + sep)) {
    throw new Error(`Path "${userPath}" escapes sandbox workspace "${canonicalRoot}".`);
  }
  if (existsSync(candidate)) {
    const lst = lstatSync(candidate);
    if (lst.isSymbolicLink()) {
      throw new Error(`Security block: symlink "${userPath}" is not permitted inside agent sandbox.`);
    }
    const realCandidate = realpathSync(candidate);
    if (realCandidate !== canonicalRoot && !realCandidate.startsWith(canonicalRoot + sep)) {
      throw new Error(`Security block: canonical path of "${userPath}" escapes sandbox workspace.`);
    }
    const rel = relative(canonicalRoot, realCandidate);
    if (rel && isSensitiveWorkspacePath(rel)) {
      throw new Error(`Security block: reading sensitive file "${rel}" is prohibited in agent sandbox.`);
    }
    return realCandidate;
  }
  const relLex = relative(canonicalRoot, candidate);
  if (relLex && isSensitiveWorkspacePath(relLex)) {
    throw new Error(`Security block: accessing sensitive path "${relLex}" is prohibited in agent sandbox.`);
  }
  return candidate;
}

export function toolListFiles(workspaceRoot: string, dirArg: string): string {
  const target = jailPath(workspaceRoot, dirArg || ".");
  if (!existsSync(target)) return `Directory not found: ${dirArg}`;
  const stat = statSync(target);
  if (!stat.isDirectory()) return `Not a directory: ${dirArg}`;

  const entries = readdirSync(target, { withFileTypes: true })
    .filter((d) => !IGNORED_DIRS.has(d.name) && !d.isSymbolicLink() && !isSensitiveWorkspacePath(d.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 80);

  return entries
    .map((d) => {
      const rel = relative(workspaceRoot, join(target, d.name)) || d.name;
      return d.isDirectory() ? `[dir]  ${rel}/` : `[file] ${rel}`;
    })
    .join("\n") || "(empty directory)";
}

export function toolReadFile(
  workspaceRoot: string,
  fileArg: string,
  startLineRaw?: unknown,
  endLineRaw?: unknown,
): string {
  const target = jailPath(workspaceRoot, fileArg);
  if (!existsSync(target)) return `File not found: ${fileArg}`;
  const stat = statSync(target);
  if (!stat.isFile()) return `Not a regular file: ${fileArg}`;
  if (stat.size > MAX_TOOL_READ_FILE_BYTES) {
    return `Security block: file "${fileArg}" (${stat.size} bytes) exceeds the 1 MB agent sandbox read limit.`;
  }
  const raw = redactSensitiveSecrets(readFileSync(target, "utf8"));
  const lines = raw.split("\n");
  const start = Math.max(1, Number(startLineRaw) || 1);
  const end = Math.min(lines.length, Math.max(start, Number(endLineRaw) || start + 260));
  const slice = lines.slice(start - 1, Math.min(end, start + 280));
  const rendered = slice.map((l, idx) => `${start + idx}: ${l}`).join("\n");
  const clipped = rendered.length > 18_000 ? `${rendered.slice(0, 18_000)}\n...(truncated)` : rendered;
  return `File: ${relative(workspaceRoot, target)} (lines ${start}-${start + slice.length - 1} of ${lines.length})\n${clipped}`;
}

export function toolSearchCode(workspaceRoot: string, query: string, dirArg: string): string {
  const needle = query.trim().toLowerCase();
  if (!needle) return "Empty search query.";
  const root = jailPath(workspaceRoot, dirArg || ".");
  const canonicalRoot = existsSync(resolve(workspaceRoot)) ? realpathSync(resolve(workspaceRoot)) : resolve(workspaceRoot);
  const matches: string[] = [];
  const textExts = new Set([".ts", ".tsx", ".js", ".mjs", ".rs", ".toml", ".json", ".md", ".sh", ".yml", ".yaml"]);

  function walk(dir: string, depth: number): void {
    if (depth > 6 || matches.length >= 40) return;
    let items;
    try {
      items = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (matches.length >= 40) break;
      if (IGNORED_DIRS.has(item.name) || item.isSymbolicLink() || isSensitiveWorkspacePath(item.name)) continue;
      const full = join(dir, item.name);
      const rel = relative(canonicalRoot, full);
      if (isSensitiveWorkspacePath(rel)) continue;
      if (item.isDirectory()) {
        walk(full, depth + 1);
      } else if (item.isFile() && textExts.has(extname(item.name).toLowerCase())) {
        try {
          const realFile = realpathSync(full);
          if (realFile !== canonicalRoot && !realFile.startsWith(canonicalRoot + sep)) continue;
          const st = statSync(realFile);
          if (st.size > 256_000) continue;
          const lines = redactSensitiveSecrets(readFileSync(realFile, "utf8")).split("\n");
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i]!.toLowerCase().includes(needle)) {
              matches.push(`${rel}:${i + 1}: ${lines[i]!.trim().slice(0, 160)}`);
              if (matches.length >= 40) break;
            }
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  walk(root, 0);
  return matches.length > 0 ? matches.join("\n") : `No matches found for "${query}".`;
}

async function toolInspectStellarAccount(network: L1Network, address: string): Promise<string> {
  if (!/^G[A-Z2-7]{55}$/.test(address.trim())) {
    return `Invalid Stellar G... public key: ${address}`;
  }
  const horizon =
    network === "mainnet" ? "https://horizon.stellar.org" : "https://horizon-testnet.stellar.org";
  const [accRes, opsRes] = await Promise.all([
    fetch(`${horizon}/accounts/${encodeURIComponent(address.trim())}`, { signal: AbortSignal.timeout(10_000) }),
    fetch(`${horizon}/accounts/${encodeURIComponent(address.trim())}/operations?limit=8&order=desc`, {
      signal: AbortSignal.timeout(10_000),
    }),
  ]);
  if (!accRes.ok) {
    return `Horizon account lookup failed (${accRes.status}) for ${address}`;
  }
  const acc = (await accRes.json()) as {
    balances?: Array<{ asset_type: string; asset_code?: string; balance: string }>;
    sequence?: string;
    subentry_count?: number;
  };
  const ops = opsRes.ok
    ? ((await opsRes.json()) as {
        _embedded?: {
          records?: Array<{ type: string; created_at: string; transaction_hash: string }>;
        };
      })
    : {};
  const balLines = (acc.balances ?? []).map(
    (b) => `  - ${b.asset_type === "native" ? "XLM" : b.asset_code ?? "asset"}: ${b.balance}`,
  );
  const opLines = (ops._embedded?.records ?? []).map(
    (o) => `  - ${o.created_at} ${o.type} tx=${o.transaction_hash.slice(0, 14)}...`,
  );
  return [
    `Stellar ${network} Account ${address}:`,
    `Balances:`,
    ...balLines,
    `Recent Operations:`,
    ...(opLines.length > 0 ? opLines : ["  (none)"]),
  ].join("\n");
}

export function extractPartialFinishMarkdown(rawText: string): { title?: string; markdown: string } | null {
  if (!rawText.includes('"report_markdown"')) return null;
  const titleMatch = rawText.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const mdKeyIdx = rawText.indexOf('"report_markdown"');
  const colonIdx = rawText.indexOf(":", mdKeyIdx);
  const quoteIdx = rawText.indexOf('"', colonIdx + 1);
  if (quoteIdx === -1) return null;

  let out = "";
  for (let i = quoteIdx + 1; i < rawText.length; i += 1) {
    const ch = rawText[i]!;
    if (ch === "\\" && i + 1 < rawText.length) {
      const next = rawText[++i]!;
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else out += next;
    } else if (ch === '"') {
      break;
    } else {
      out += ch;
    }
  }
  const cleaned = out.trim();
  if (!cleaned) return null;
  let title: string | undefined;
  if (titleMatch?.[1]) {
    try {
      title = JSON.parse(`"${titleMatch[1]}"`) as string;
    } catch {
      title = titleMatch[1];
    }
  }
  return { title, markdown: cleaned };
}

export function parseAgentActionJson(rawText: string): ParsedToolAction | null {
  const trimmed = rawText.trim();
  const candidates: string[] = [];

  // 1. Prefer fenced ```json ... ``` blocks
  const fenceMatches = trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi);
  for (const m of fenceMatches) {
    if (m[1]) candidates.push(m[1].trim());
  }

  // 2. XML <tool_call>...</tool_call> blocks emitted by Qwen/GLM/open-weight models
  const xmlMatches = trimmed.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi);
  for (const m of xmlMatches) {
    const inner = m[1]?.trim() ?? "";
    if (!inner) continue;
    if (inner.startsWith("{")) {
      candidates.push(inner);
      continue;
    }
    // Format: tool_name<arg_key>k</arg_key><arg_value>v</arg_value>...
    const nameMatch = inner.match(/^([a-zA-Z0-9_-]+)/);
    if (nameMatch?.[1]) {
      const args: Record<string, unknown> = {};
      const kvMatches = inner.matchAll(/<arg_key>\s*([\s\S]*?)\s*<\/arg_key>\s*<arg_value>\s*([\s\S]*?)\s*<\/arg_value>/gi);
      for (const kv of kvMatches) {
        if (kv[1]) {
          const k = kv[1].trim();
          const v = (kv[2] ?? "").trim();
          args[k] = /^-?\d+$/.test(v) ? Number(v) : v;
        }
      }
      return { tool: nameMatch[1], args };
    }
  }

  // 3. Fallback to first balanced JSON object in text
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as Record<string, unknown>;
      const toolName =
        typeof parsed.tool === "string"
          ? parsed.tool.trim()
          : typeof parsed.name === "string"
            ? parsed.name.trim()
            : "";
      if (toolName.length > 0) {
        const rawArgs = parsed.args ?? parsed.arguments;
        const args =
          typeof rawArgs === "string"
            ? (() => {
                try {
                  return JSON.parse(rawArgs) as Record<string, unknown>;
                } catch {
                  return {};
                }
              })()
            : rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
              ? (rawArgs as Record<string, unknown>)
              : {};
        return {
          thought: typeof parsed.thought === "string" ? parsed.thought : undefined,
          tool: toolName,
          args,
        };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function buildSystemPrompt(opts: {
  workspaceRoot: string;
  network: L1Network;
  allowImage: boolean;
  walletId?: string;
}): string {
  const imageToolDoc = opts.allowImage
    ? `- generate_visual: { "prompt": "concise technical illustration prompt", "filename": "diagram.png" } — Generates a metered visual image over the SAME Inferenx MPP channel (use at most once when a visual adds value).`
    : "";
  return [
    "You are an autonomous technical engineering & Stellar on-chain analyst agent powered by Inferenx MPP payment channels.",
    `Target Stellar network: ${opts.network}. Sandboxed local workspace: ${opts.workspaceRoot}.`,
    opts.walletId
      ? `Your funds are protected by an on-chain Soroban AgentWallet smart account (${opts.walletId}) enforcing daily budget and approved-merchant limits.`
      : "",
    "",
    "You have real tools. Always inspect real files or live on-chain data before drawing conclusions—never fabricate file contents, line numbers, or balances.",
    "",
    "Available tools:",
    '- list_files: { "dir": "." } — List files and folders inside the workspace.',
    '- read_file: { "path": "relative/path", "start_line": 1, "end_line": 120 } — Read source code or docs.',
    '- search_code: { "query": "symbol_or_text", "dir": "." } — Search code across the workspace.',
    '- stellar_inspect_account: { "address": "G..." } — Inspect live Stellar Horizon balances & recent operations.',
    '- stellar_inspect_wallet: { "wallet_id": "C..." } — Inspect on-chain AgentWallet budget & merchant policy.',
    "- inferenx_gateway_stats: {} — Fetch live Inferenx gateway health, assets, and settlement telemetry.",
    imageToolDoc,
    '- finish: { "title": "Report Title", "report_markdown": "# Full Markdown report with concrete findings, exact file:line citations, and recommendations" }',
    "",
    "Protocol: Respond with ONLY ONE JSON object per turn (no extra commentary outside JSON):",
    '{ "thought": "brief reasoning about what to inspect next", "tool": "<tool_name>", "args": { ... } }',
    "Be thorough yet economical with tokens (you pay per token!). Aim to gather concrete evidence in 2-4 tool calls, then call `finish` with a crisp, evidence-backed Markdown report.",
  ]
    .filter(Boolean)
    .join("\n");
}

function printAgentHelp(io: AgentCliIo): void {
  io.stdout(
    paintHelp(
      [
      "Inferenx Autonomous Agent — Real Tool-Using Work Over Policy-Limited MPP Channels",
      "",
      "Usage:",
      '  inferenx agent run "<goal>" [options]',
      '  stellar inferenx agent run "<goal>" [options]',
      "",
      "Options:",
      "  --workspace <dir>         Local workspace directory the agent can inspect (default: cwd)",
      "  --out <file.md>           Output Markdown report path (default: ./inferenx-agent-report.md)",
      "  --wallet <C...>           Fund channel from an on-chain AgentWallet smart account",
      "  --use-wallet              Use saved AgentWallet from ~/.inferenx/wallet.json",
      "  --verify-limits           Run live on-chain __check_auth guardrail probes before starting work",
      "  --source <identity>       Stellar CLI identity for gas submission / EOA funding",
      "  --sponsored               Use zero-XLM fee-bumped Factory::open (EOA mode)",
      "  --faucet                  Auto-fund fresh Testnet account via Friendbot",
      "  --deposit <decimal>       Channel deposit (default: 0.20 on mainnet, 1.0 on testnet)",
      "  --factory <C...>          Channel factory of your own gateway (default: ours, and no other)",
      "  --max-spend <decimal>     Hard client spend ceiling across all turns (default: 0.20 on mainnet, 2.0 on testnet)",
      "  --model <id>              Primary/synthesis model (default: openai/gpt-4o-mini on mainnet, nvidia/nemotron-3.5-super-vl:free on testnet)",
      "  --planner-model <id>      Optional fast model for intermediate tool turns (multi-model routing on 1 channel)",
      "  --allow-image             Allow the agent to call /v1/images/generations on the same channel",
      "  --max-steps <N>           Maximum autonomous reasoning/tool turns (default: 6)",
      "  --keep-open               Keep the channel open after finishing instead of cooperative close",
      "",
      "Example:",
      '  inferenx agent run "Audit contracts/agent-wallet for authorization or budget bypass bugs" \\',
      "    --workspace ./contracts/agent-wallet --use-wallet --verify-limits --out ./audit-report.md",
      "",
      ].join("\n"),
      createPalette(streamSupportsColor(process.stdout)),
    ),
  );
}

export async function runAgentCommand(ctx: AgentRunContext): Promise<number> {
  const { subcommand, positionals, flags, network, gatewayUrl } = ctx;
  const io = colorPerStream(ctx.io);
  if (!subcommand || subcommand === "help" || flags.help) {
    printAgentHelp(io);
    return 0;
  }
  if (subcommand !== "run") {
    io.stderr(`${createPalette().err(`Unknown agent subcommand: ${subcommand}`)}\n`);
    printAgentHelp(io);
    return 1;
  }

  const c = createPalette();
  const goal = positionals.join(" ").trim();
  if (!goal) {
    throw new Error('Provide a task goal: inferenx agent run "Audit contracts/agent-wallet for auth bugs"');
  }

  const workspaceRoot = resolve(getStr(flags, "workspace", process.cwd())!);
  const outPath = resolve(getStr(flags, "out", "./inferenx-agent-report.md")!);
  const maxSteps = Math.max(2, Math.min(12, Number(getStr(flags, "max-steps", "6"))));
  const maxSpendUnits = parseDecimalToUnits(getStr(flags, "max-spend", network === "mainnet" ? "0.20" : "2.0")!);
  const allowImage = Boolean(flags["allow-image"]);

  const defaultModel =
    network === "mainnet" ? "openai/gpt-4o-mini" : "nvidia/nemotron-3.5-super-vl:free";
  const synthesisModel = getStr(flags, "model") ?? process.env.INFERENX_MODEL ?? defaultModel;
  const plannerModel = getStr(flags, "planner-model") ?? synthesisModel;

  const net = defaultRpcConfig(network, ctx.rpcUrl, ctx.networkPassphrase, `${gatewayUrl}/v1/rpc`);
  const client =
    io.client ??
    new InferenxClient({
      gatewayUrl,
      network,
      rpcUrl: net.rpcUrl,
      networkPassphrase: net.networkPassphrase,
      payoutLog: createFilePayoutLog(dirname(getStr(flags, "session") ?? defaultSessionPath())),
    });

  const walletSessionPath = getStr(flags, "wallet-session") ?? defaultWalletSessionPath();
  const savedWallet = loadWalletSession(walletSessionPath);
  const walletContractId =
    getStr(flags, "wallet") ?? (flags["use-wallet"] ? savedWallet?.walletContractId : undefined);

  const sessionPath = getStr(flags, "session") ?? defaultSessionPath();
  const savedSession = loadSession(sessionPath);

  const rawAgentToken = (getStr(flags, "token") ?? process.env.INFERENX_AGENT_TOKEN ?? "").trim();
  const decodedAgentToken = rawAgentToken ? decodeAgentToken(rawAgentToken) : null;

  const explicitChannelId = getStr(flags, "channel") ?? "";
  let channelId = explicitChannelId || decodedAgentToken?.channelId || "";
  let commitmentSecret =
    getStr(flags, "commitment-secret") ??
    process.env.INFERENX_COMMITMENT_SECRET ??
    (explicitChannelId
      ? savedSession?.channelId === explicitChannelId
        ? savedSession.commitmentSecret ?? ""
        : ""
      : decodedAgentToken?.commitmentSecret ?? "");

  if (explicitChannelId && !commitmentSecret) {
    throw new Error(
      `--channel ${explicitChannelId} was provided without a matching commitment secret (pass --commitment-secret, set INFERENX_COMMITMENT_SECRET, or use INFERENX_AGENT_TOKEN).`,
    );
  }
  let openTxUrl = "";
  let closeTxUrl = "";
  let walletBefore: AgentWalletState | null = null;
  let walletAfter: AgentWalletState | null = null;
  const guardrailNotes: string[] = [];
  let openedByAgent = false;

  const health = (await client.getHealth()) as {
    channelFactoryContract?: string;
    defaultAssetContract?: string;
    gatewayRecipientPublicKey?: string;
  };
  const recipientPublicKey = health.gatewayRecipientPublicKey ?? "";
  const openThrough = () => chooseFactory(network, health.channelFactoryContract, getStr(flags, "factory"));
  const assetCode = getStr(flags, "asset", network === "mainnet" ? "USDC" : "XLM")!;
  const knownAssets = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
  const matchedAsset = knownAssets.find((a) => a.code.toUpperCase() === assetCode.toUpperCase());
  const assetContractId = matchedAsset?.contractId ?? health.defaultAssetContract ?? "";

  io.stderr(`\n${c.banner(`=== Inferenx Autonomous Agent (${network.toUpperCase()}) ===`)}\n`);
  io.stderr(`${c.label("Gateway:  ")} ${c.url(gatewayUrl)}\n`);
  io.stderr(`${c.label("Workspace:")} ${c.id(workspaceRoot)}\n`);
  io.stderr(`${c.label("Planner:  ")} ${c.value(plannerModel)}\n`);
  io.stderr(`${c.label("Synthesis:")} ${c.value(synthesisModel)}\n`);
  io.stderr(`${c.label("Asset:    ")} ${c.value(assetCode)} ${c.label(`(max spend ${formatBaseUnitsToDecimal(maxSpendUnits)} · max ${maxSteps} steps)`)}\n`);
  io.stderr(`${c.label("Report:   ")} ${c.id(outPath)}\n`);

  // 1. Setup payment channel (Smart Account C..., existing channel, or EOA)
  if (!channelId || !commitmentSecret) {
    if (walletContractId) {
      io.stderr(`\n${c.step("1. Inspecting AgentWallet Smart Account & on-chain policy...")}\n`);
      walletBefore = await getAgentWalletState(net, walletContractId);
      io.stderr(`   ${c.label("Smart Wallet:")} ${c.ok(walletContractId)}\n`);
      io.stderr(`   ${c.label("Contract:    ")} ${c.url(getL1ExpertContractUrl(network, walletContractId))}\n`);
      io.stderr(
        `   ${c.label("Policy:      ")} ${c.value(`daily_budget=${formatBaseUnitsToDecimal(walletBefore.dailyBudgetUnits)} ${assetCode}`)} ${c.label(`· spent=${formatBaseUnitsToDecimal(walletBefore.spentInWindowUnits)} · remaining=${formatBaseUnitsToDecimal(walletBefore.remainingBudgetUnits)} · approved_merchants=${walletBefore.approvedMerchants.length}`)}\n`,
      );
      if (walletBefore.isPaused) {
        throw new Error(`AgentWallet ${walletContractId} is PAUSED by owner.`);
      }
      if (recipientPublicKey && !walletBefore.approvedMerchants.includes(recipientPublicKey)) {
        throw new Error(
          `Inferenx merchant ${recipientPublicKey} is NOT in AgentWallet's approved_merchants allowlist!`,
        );
      }

      const agentSecret =
        getStr(flags, "agent-secret") ??
        (getStr(flags, "agent-secret-file")
          ? readFileSync(getStr(flags, "agent-secret-file")!, "utf8").trim()
          : undefined) ??
        savedWallet?.agentSecret ??
        process.env.INFERENX_AGENT_SECRET ??
        "";
      if (!agentSecret) {
        throw new Error("Missing agent keypair for --wallet (--agent-secret-file or ~/.inferenx/wallet.json).");
      }
      const agentKp = Keypair.fromSecret(agentSecret);

      // Never auto-load Owner secret into the autonomous agent runtime.
      // Use a dedicated gas-only submitter (--source, --submitter-secret-file, or --faucet on testnet).
      let submitterKp: Keypair | null = null;
      if (getStr(flags, "source")) {
        submitterKp = resolveStellarCliIdentitySecret(getStr(flags, "source")!);
      } else if (getStr(flags, "submitter-secret-file")) {
        submitterKp = Keypair.fromSecret(readFileSync(getStr(flags, "submitter-secret-file")!, "utf8").trim());
      } else if (getStr(flags, "funder-secret-file")) {
        submitterKp = Keypair.fromSecret(readFileSync(getStr(flags, "funder-secret-file")!, "utf8").trim());
      } else if (process.env.INFERENX_SUBMITTER_SECRET) {
        submitterKp = Keypair.fromSecret(process.env.INFERENX_SUBMITTER_SECRET);
      } else if (process.env.INFERENX_FUNDER_SECRET) {
        submitterKp = Keypair.fromSecret(process.env.INFERENX_FUNDER_SECRET);
      } else if (flags.faucet && network === "testnet") {
        submitterKp = Keypair.random();
        io.stderr(
          `   ${c.label("Funding ephemeral Testnet gas submitter")} ${c.id(submitterKp.publicKey())}${c.label("...")}\n`,
        );
        await fundViaFriendbot(submitterKp.publicKey());
      }
      if (!submitterKp) {
        throw new Error(
          "Smart Account channel open requires a dedicated gas submitter (--source <id>, --submitter-secret-file, INFERENX_SUBMITTER_SECRET, or --faucet on testnet).",
        );
      }

      // Optional live on-chain guardrail probe proof
      if (flags["verify-limits"] && walletBefore.approvedTokens[0]) {
        io.stderr(`   ${c.magenta("Probing live on-chain __check_auth guardrails (zero gas)...")}\n`);
        const tokenC = new Contract(walletBefore.approvedTokens[0]);
        const rogue = !walletBefore.approvedMerchants.includes(submitterKp.publicKey())
          ? submitterKp.publicKey()
          : Keypair.random().publicKey();
        const pMerchant = await probeSmartWalletPolicy({
          net,
          walletContractId,
          signerKeypair: agentKp,
          submitterPublicKey: submitterKp.publicKey(),
          operation: tokenC.call(
            "transfer",
            nativeToScVal(walletContractId, { type: "address" }),
            nativeToScVal(rogue, { type: "address" }),
            nativeToScVal(1000n, { type: "i128" }),
          ),
        });
        const tokenBalance = await getSmartWalletTokenBalance(
          net,
          walletContractId,
          walletBefore.approvedTokens[0],
        ).catch(() => 0n);
        const capCandidate =
          walletBefore.maxTxAmountUnits > 0n && walletBefore.maxTxAmountUnits < walletBefore.remainingBudgetUnits
            ? walletBefore.maxTxAmountUnits
            : walletBefore.remainingBudgetUnits;
        const overAmt =
          tokenBalance > capCandidate ? capCandidate + 10_000n : walletBefore.remainingBudgetUnits + 10_000n;
        const pBudget = await probeSmartWalletPolicy({
          net,
          walletContractId,
          signerKeypair: agentKp,
          submitterPublicKey: submitterKp.publicKey(),
          operation: tokenC.call(
            "transfer",
            nativeToScVal(walletContractId, { type: "address" }),
            nativeToScVal(recipientPublicKey, { type: "address" }),
            nativeToScVal(overAmt, { type: "i128" }),
          ),
        });
        guardrailNotes.push(
          `Unapproved merchant transfer -> ${pMerchant.allowed ? "UNEXPECTEDLY ALLOWED" : `BLOCKED (${pMerchant.errorName ?? "rejected"})`}`,
          `Over-limit transfer (${formatBaseUnitsToDecimal(overAmt)}) -> ${pBudget.allowed ? "UNEXPECTEDLY ALLOWED" : `BLOCKED (${pBudget.errorName ?? "rejected"})`}`,
        );
        io.stderr(
          `   ${pMerchant.allowed ? c.err("FAIL") : c.okBold("PASS [BLOCKED]")} ${c.label("Unapproved merchant transfer ->")} ${c.magenta(pMerchant.errorName ?? "rejected")}\n`,
        );
        io.stderr(
          `   ${pBudget.allowed ? c.err("FAIL") : c.okBold("PASS [BLOCKED]")} ${c.label(`Over-limit transfer (${formatBaseUnitsToDecimal(overAmt)}) ->`)} ${c.magenta(pBudget.errorName ?? "rejected")}\n`,
        );
      }

      const depositDec = getStr(flags, "deposit", network === "mainnet" ? "0.10" : "1.0")!;
      const depositUnits = parseDecimalToUnits(depositDec);
      const commitKp = Keypair.random();
      const waitLedgers = network === "mainnet" ? 17_280 : 10;

      io.stderr(
        `\n${c.step(`2. Opening ${depositDec} ${assetCode} MPP channel funded by Smart Account...`)}\n`,
      );
      const opened = await openChannelFromSmartWallet({
        net,
        walletContractId,
        agentKeypair: agentKp,
        submitterKeypair: submitterKp,
        factoryContractId: openThrough(),
        assetContractId,
        commitmentKeypair: commitKp,
        recipientPublicKey,
        initialDepositUnits: depositUnits,
        refundWaitingPeriodLedgers: waitLedgers,
      });
      await client
        .registerChannel({
          channelId: opened.channelId,
          commitmentKey: commitKp.publicKey(),
          assetCode,
          openTxHash: opened.txHash,
        })
        .catch((err: unknown) =>
          saveUnregisteredChannel(
            new ChannelRegistrationError({ ...opened, commitmentKeypair: commitKp }, err),
            { gatewayUrl, network, assetCode },
            sessionPath,
            io.stderr,
          ),
        );
      channelId = opened.channelId;
      commitmentSecret = commitKp.secret();
      openTxUrl = opened.explorerUrl;
      openedByAgent = true;
      io.stderr(`   ${c.label("Channel ID:")} ${c.ok(channelId)}\n`);
      io.stderr(`   ${c.label("Contract:  ")} ${c.url(opened.contractUrl)}\n`);
      io.stderr(`   ${c.label("Open Tx:   ")} ${c.url(openTxUrl)}\n`);
    } else if (savedSession?.channelId && savedSession?.commitmentSecret && savedSession.network === network && (await isSavedChannelOpen(client, savedSession, gatewayUrl))) {
      channelId = savedSession.channelId;
      commitmentSecret = savedSession.commitmentSecret;
      io.stderr(`\n${c.step("1. Reusing active payment channel...")}\n`);
      io.stderr(`   ${c.label("Channel ID:")} ${c.ok(channelId)} ${c.label(`(${sessionPath})`)}\n`);
    } else {
      let funderKp: Keypair | null = null;
      if (getStr(flags, "source")) {
        funderKp = resolveStellarCliIdentitySecret(getStr(flags, "source")!);
      } else if (process.env.INFERENX_FUNDER_SECRET) {
        funderKp = Keypair.fromSecret(process.env.INFERENX_FUNDER_SECRET);
      } else if (flags.faucet && network === "testnet") {
        funderKp = Keypair.random();
        io.stderr(
          `${c.label("Funding ephemeral Testnet account")} ${c.id(funderKp.publicKey())} ${c.label("via Friendbot...")}\n`,
        );
        await fundViaFriendbot(funderKp.publicKey());
      }
      if (!funderKp) {
        throw new Error(
          "No active channel or wallet. Pass --wallet C... / --use-wallet, --source <id>, --channel + --commitment-secret, or --faucet on testnet.",
        );
      }
      const depositDec = getStr(flags, "deposit", network === "mainnet" ? "0.10" : "1.0")!;
      const sponsored = Boolean(flags.sponsored) || (network === "mainnet" && !flags["no-sponsored"]);
      io.stderr(
        `\n${c.step(`1. Opening ${depositDec} ${assetCode} payment channel${sponsored ? " via Gateway Fee-Bump (0 XLM gas)" : ""}...`)}\n`,
      );
      const funderKeypair = funderKp;
      const opened = await client.openChannel({
        factoryContractId: openThrough(),
        assetContractId,
        assetCode,
        assetIssuer: matchedAsset?.issuer,
        funderKeypair,
        recipientPublicKey,
        initialDepositUnits: parseDecimalToUnits(depositDec),
        sponsored,
      }).catch((err: unknown) =>
        saveUnregisteredChannel(
          err,
          {
            gatewayUrl,
            network,
            assetCode,
            // Never write a Mainnet or Stellar CLI key to the session file.
            ...(network === "testnet" && !getStr(flags, "source")
              ? { funderSecret: funderKeypair.secret() }
              : {}),
          },
          sessionPath,
          io.stderr,
        ),
      );
      channelId = opened.channelId;
      commitmentSecret = opened.commitmentKeypair.secret();
      openTxUrl = opened.explorerUrl;
      openedByAgent = true;
      io.stderr(`   ${c.label("Channel ID:")} ${c.ok(channelId)}\n`);
      io.stderr(`   ${c.label("Contract:  ")} ${c.url(opened.contractUrl)}\n`);
      io.stderr(`   ${c.label("Open Tx:   ")} ${c.url(openTxUrl)}\n`);
      if (opened.sponsored) {
        io.stderr(
          `   ${c.label("Fee-Bump:  ")} ${c.ok(`Gateway paid ${opened.feeChargedUnits ?? "auto"} stroops (0 XLM spent by agent)`)}\n`,
        );
      }
    }
  }

  const commitmentKeypair = Keypair.fromSecret(commitmentSecret);
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    {
      role: "system",
      content: buildSystemPrompt({
        workspaceRoot,
        network,
        allowImage,
        walletId: walletContractId,
      }),
    },
    {
      role: "user",
      content: `Task goal:\n${goal}\n\nBegin by inspecting the relevant workspace files or on-chain state with your tools.`,
    },
  ];

  const ledger: BillingEntry[] = [];
  let totalSpentUnits = 0n;
  let finalTitle = "Inferenx Autonomous Agent Report";
  let finalMarkdown = "";
  const generatedImages: string[] = [];
  let imageUsed = false;

  const loopStepNum = walletContractId ? 3 : 2;
  io.stderr(`\n${c.step(`${loopStepNum}. Running autonomous multi-step tool loop...`)}\n`);

  const runTurnWithTimeout = async <T>(label: string, fn: (signal: AbortSignal) => Promise<T>, timeoutMs = 60_000): Promise<T> => {
    const giveUp = new AbortController();
    const timer = setTimeout(
      () => giveUp.abort(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`)),
      timeoutMs,
    );
    // Whatever ignores the signal is left behind after a few more seconds.
    let lastResort: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(giveUp.signal),
        new Promise<never>((_, reject) => {
          giveUp.signal.addEventListener("abort", () => {
            lastResort = setTimeout(() => reject(giveUp.signal.reason as Error), 5_000);
          });
        }),
      ]);
    } finally {
      clearTimeout(timer);
      clearTimeout(lastResort);
    }
  };

  /** What the channel had been billed before this run. A gateway cannot raise it above what was signed. */
  const billedBefore = await (async () => {
    const signed = await client.signedUnits(channelId, commitmentKeypair);
    const status = (await client.getChannelStatus(channelId).catch(() => ({}))) as { billedUnits?: string };
    const billed = BigInt(status.billedUnits ?? 0);
    return billed < signed ? billed : signed;
  })();
  /**
   * Counts a call that ended without a receipt. Nobody knows its cost, but nothing can be charged that
   * was not signed, so everything signed in this run counts.
   */
  const countUnknownCost = async (): Promise<void> => {
    const most = (await client.signedUnits(channelId, commitmentKeypair)) - billedBefore;
    if (most > totalSpentUnits) totalSpentUnits = most;
  };

  const callModelWithRetry = async (
    label: string,
    preferredModel: string,
    maxTokens: number,
  ) => {
    const modelsToTry =
      network === "testnet"
        ? Array.from(new Set([preferredModel, "nvidia/nemotron-3.5-super-vl:free", "openrouter/free"]))
        : [preferredModel, preferredModel];
    let lastErr: unknown;
    for (let attempt = 0; attempt < modelsToTry.length; attempt += 1) {
      const m = modelsToTry[attempt]!;
      const remainingCap = maxSpendUnits - totalSpentUnits;
      if (remainingCap <= 0n) break;
      try {
        const result = await runTurnWithTimeout(`${label} (${m})`, (signal) =>
          client.chatCompletionsStream({
            channelId,
            commitmentKeypair,
            model: m,
            messages,
            maxTokens,
            temperature: 0.2,
            maxCostUnitsPerRequest: remainingCap,
            maxDeltaUnitsPerCheckpoint: remainingCap,
            expectedGatewayPublicKey: recipientPublicKey || undefined,
            signal,
          }),
        );
        if (result.content.trim().length === 0 && !result.costLimit) {
          throw new Error(`Empty response from ${m}`);
        }
        return { result, modelUsed: m };
      } catch (err) {
        // The remaining budget cannot cover this step, so trying again would not help.
        if (err instanceof CostLimitError) throw err;
        await countUnknownCost();
        lastErr = err;
        if (attempt + 1 < modelsToTry.length) {
          const safeMsg = sanitizeTerminalText(err instanceof Error ? err.message : String(err));
          io.stderr(
            `   ${c.warn(`[retry ${label}]`)} ${c.label(`${safeMsg}; retrying in 3s…`)}\n`,
          );
          await new Promise((r) => setTimeout(r, 3_000));
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  };

  try {
    for (let step = 1; step <= maxSteps; step += 1) {
    const isFinalBudgetStep = step === maxSteps;
    const stepModel = isFinalBudgetStep ? synthesisModel : plannerModel;
    const remainingCap = maxSpendUnits > totalSpentUnits ? maxSpendUnits - totalSpentUnits : 0n;
    if (remainingCap <= 0n) {
      io.stderr(
        `   ${c.warn("[budget cap]")} ${c.label(`Reached --max-spend ceiling (${formatBaseUnitsToDecimal(maxSpendUnits)}); stopping loop.`)}\n`,
      );
      break;
    }

    if (isFinalBudgetStep) {
      messages.push({
        role: "user",
        content:
          'This is your final turn. Call the `finish` tool now with `{ "title": "...", "report_markdown": "..." }` summarizing all concrete evidence you observed.',
      });
    }

    let res;
    let modelUsed = stepModel;
    try {
      const turn = await callModelWithRetry(
        `step ${step}`,
        stepModel,
        isFinalBudgetStep ? 3072 : 2048,
      );
      res = turn.result;
      modelUsed = turn.modelUsed;
    } catch (err) {
      io.stderr(
        `   ${c.warn(`[step ${step}/${maxSteps} warn]`)} ${c.label(`${sanitizeTerminalText(err instanceof Error ? err.message : String(err))}; moving to final synthesis.`)}\n`,
      );
      break;
    }

    const stepCost = res.receipt ? BigInt(res.receipt.costUnits) : 0n;
    totalSpentUnits += stepCost;
    if (res.costLimit) {
      io.stderr(
        `   ${c.warn("[budget cap]")} ${c.label(`Step ${step} was cut short because --max-spend (${formatBaseUnitsToDecimal(maxSpendUnits)}) is used up. Raise it for a complete run.`)}\n`,
      );
    }
    const action = parseAgentActionJson(res.content);
    const note = action ? `tool=${action.tool}` : "direct-response";

    ledger.push({
      step,
      kind: "llm",
      model: modelUsed,
      promptTokens: res.receipt?.promptTokens ?? 0,
      completionTokens: res.receipt?.completionTokens ?? 0,
      costUnits: stepCost,
      receiptId: res.receipt?.requestId ?? "n/a",
      receiptVerified: res.receiptVerified,
      note,
    });

    const stepBadge = c.step(`[step ${step}/${maxSteps}]`);
    const noteColored = action ? c.magenta(note) : c.label(note);
    const tokStr = `${res.receipt?.promptTokens ?? 0}+${res.receipt?.completionTokens ?? 0} tok`;
    const receiptTag = res.receiptVerified ? c.ok("verified=true") : c.warn("verified=false");
    io.stderr(
      `   ${stepBadge} ${c.id(modelUsed)} ${c.label("·")} ${noteColored} ${c.label("·")} ${c.label(tokStr)} ${c.label("·")} ${c.value(`${stepCost.toString()} units`)} ${c.label("·")} ${receiptTag}\n`,
    );

    messages.push({ role: "assistant", content: res.content });

    if (!action) {
      const partialFinish = extractPartialFinishMarkdown(res.content);
      if (partialFinish) {
        if (partialFinish.title) finalTitle = partialFinish.title;
        finalMarkdown = partialFinish.markdown;
        break;
      }
      // Only accept raw prose as final report if we already ran at least 1 tool OR hit the final step
      const ranAnyTool = ledger.some((e) => e.note.startsWith("tool=") || e.kind === "image");
      if ((ranAnyTool || isFinalBudgetStep) && !res.content.includes("<tool_call>") && res.content.trim().length > 80) {
        finalMarkdown = res.content.trim();
        break;
      }
      messages.push({
        role: "user",
        content:
          'Format error: do not use XML tags or plain prose yet. Output ONLY a raw JSON object: { "thought": "...", "tool": "list_files", "args": { "dir": "." } }.',
      });
      continue;
    }

    if (action.tool === "finish") {
      finalTitle =
        typeof action.args.title === "string" && action.args.title.trim()
          ? action.args.title.trim()
          : finalTitle;
      finalMarkdown =
        typeof action.args.report_markdown === "string" && action.args.report_markdown.trim()
          ? action.args.report_markdown.trim()
          : res.content;
      break;
    }

    // Execute the chosen real tool
    let toolOutput = "";
    try {
      switch (action.tool) {
        case "list_files":
          toolOutput = toolListFiles(workspaceRoot, String(action.args.dir ?? "."));
          break;
        case "read_file":
          toolOutput = toolReadFile(
            workspaceRoot,
            String(action.args.path ?? ""),
            action.args.start_line,
            action.args.end_line,
          );
          break;
        case "search_code":
          toolOutput = toolSearchCode(
            workspaceRoot,
            String(action.args.query ?? ""),
            String(action.args.dir ?? "."),
          );
          break;
        case "stellar_inspect_account":
          toolOutput = await toolInspectStellarAccount(network, String(action.args.address ?? ""));
          break;
        case "stellar_inspect_wallet": {
          const targetWallet = String(action.args.wallet_id ?? walletContractId ?? "");
          if (!targetWallet) {
            toolOutput = "No wallet_id provided.";
          } else {
            const st = await getAgentWalletState(net, targetWallet);
            toolOutput = JSON.stringify(
              {
                walletContractId: st.walletContractId,
                ownerPublicKey: st.ownerPublicKey,
                agentPublicKey: st.agentPublicKey,
                dailyBudget: formatBaseUnitsToDecimal(st.dailyBudgetUnits),
                spentInWindow: formatBaseUnitsToDecimal(st.spentInWindowUnits),
                remainingBudget: formatBaseUnitsToDecimal(st.remainingBudgetUnits),
                isPaused: st.isPaused,
                approvedMerchants: st.approvedMerchants,
              },
              null,
              2,
            );
          }
          break;
        }
        case "inferenx_gateway_stats": {
          const [h, sRes, aRes] = await Promise.all([
            client.getHealth(),
            fetch(`${gatewayUrl}/v1/stats`).then((r) => r.json()).catch(() => ({})),
            client.listAssets().catch(() => ({})),
          ]);
          toolOutput = JSON.stringify({ health: h, stats: sRes, assets: aRes }, null, 2).slice(0, 6000);
          break;
        }
        case "generate_visual": {
          if (!allowImage) {
            toolOutput = "generate_visual is disabled (re-run with --allow-image to enable).";
            break;
          }
          if (imageUsed) {
            toolOutput = "Visual already generated for this report (limit 1 per run).";
            break;
          }
          const imgPrompt = String(action.args.prompt ?? "").trim();
          const rawName = String(action.args.filename ?? "inferenx-agent-visual.png").replace(/[^a-zA-Z0-9._-]/g, "_");
          const imgModel =
            network === "mainnet" ? "recraft/recraft-v4.1-flash-v2" : "inferenx/pixel-canvas:free";
          const imgOutPath = resolve(dirname(outPath), rawName.endsWith(".png") ? rawName : `${rawName}.png`);
          const rem = maxSpendUnits > totalSpentUnits ? maxSpendUnits - totalSpentUnits : 0n;
          const imgRes = await client.generateImage({
            channelId,
            commitmentKeypair,
            model: imgModel,
            prompt: imgPrompt || "Clean technical diagram of Stellar MPP payment channels",
            maxCostUnitsPerRequest: rem,
            maxDeltaUnitsPerCheckpoint: rem,
            expectedGatewayPublicKey: recipientPublicKey || undefined,
          }).catch(async (err: unknown) => {
            await countUnknownCost();
            throw err;
          });
          const imgCost = BigInt(imgRes.usage.cost_units);
          totalSpentUnits += imgCost;
          imageUsed = true;
          if (imgRes.data[0]?.b64_json) {
            assertNotSymlinkPath(imgOutPath);
            mkdirSync(dirname(imgOutPath), { recursive: true });
            writeFileSync(imgOutPath, Buffer.from(imgRes.data[0].b64_json, "base64"));
            generatedImages.push(imgOutPath);
          }
          ledger.push({
            step,
            kind: "image",
            model: imgModel,
            promptTokens: imgRes.receipt?.promptTokens ?? 0,
            completionTokens: imgRes.data.length,
            costUnits: imgCost,
            receiptId: imgRes.receipt?.requestId ?? imgRes.id,
            receiptVerified: imgRes.receiptVerified,
            note: `image=${rawName}`,
          });
          io.stderr(
            `   ${c.magenta("[image]")} ${c.id(imgModel)} ${c.label("·")} ${c.value(imgOutPath)} ${c.label("·")} ${c.value(`${imgCost.toString()} units`)} ${c.label("·")} ${imgRes.receiptVerified ? c.ok("verified=true") : c.warn("verified=false")}\n`,
          );
          toolOutput = `Generated image saved to ${imgOutPath} (model=${imgModel}, cost=${imgCost.toString()} units, receipt=${imgRes.receipt?.requestId ?? imgRes.id}).`;
          break;
        }
        default:
          toolOutput = `Unknown tool "${action.tool}". Use one of: list_files, read_file, search_code, stellar_inspect_account, stellar_inspect_wallet, inferenx_gateway_stats, generate_visual, finish.`;
      }
    } catch (err) {
      toolOutput = `Tool "${action.tool}" error: ${err instanceof Error ? err.message : String(err)}`;
    }

    messages.push({
      role: "user",
      content: `Tool result (${action.tool}):\n${redactSensitiveSecrets(toolOutput).slice(0, 14_000)}`,
    });
  }

  // Guaranteed Final Synthesis Turn: if the agent used all tool steps gathering evidence
  // without invoking `finish`, run one dedicated synthesis call in plain Markdown.
  if (!finalMarkdown) {
    const remainingCap = maxSpendUnits > totalSpentUnits ? maxSpendUnits - totalSpentUnits : 0n;
    if (remainingCap > 0n) {
      io.stderr(
        `   ${c.banner("[synthesis]")} ${c.label(`All tool evidence collected; synthesizing final Markdown report with ${synthesisModel}...`)}\n`,
      );
      messages.push({
        role: "user",
        content:
          "Tool gathering is complete. Do NOT emit JSON or call any tools now. Write a clear, concise, evidence-backed Markdown report answering the user's goal directly using the exact file paths, line numbers, and on-chain values observed in the tool results above.",
      });
      try {
        const synthTurn = await callModelWithRetry(
          "synthesis",
          synthesisModel,
          3072,
        );
        const synthRes = synthTurn.result;
        const synthCost = synthRes.receipt ? BigInt(synthRes.receipt.costUnits) : 0n;
        totalSpentUnits += synthCost;
        ledger.push({
          step: ledger.length + 1,
          kind: "llm",
          model: synthTurn.modelUsed,
          promptTokens: synthRes.receipt?.promptTokens ?? 0,
          completionTokens: synthRes.receipt?.completionTokens ?? 0,
          costUnits: synthCost,
          receiptId: synthRes.receipt?.requestId ?? "n/a",
          receiptVerified: synthRes.receiptVerified,
          note: "final-synthesis",
        });
        io.stderr(
          `   ${c.banner("[synthesis]")} ${c.id(synthTurn.modelUsed)} ${c.label("·")} ${c.label(`${synthRes.receipt?.promptTokens ?? 0}+${synthRes.receipt?.completionTokens ?? 0} tok`)} ${c.label("·")} ${c.value(`${synthCost.toString()} units`)} ${c.label("·")} ${synthRes.receiptVerified ? c.ok("verified=true") : c.warn("verified=false")}\n`,
        );
        const parsedFinal = parseAgentActionJson(synthRes.content);
        if (parsedFinal?.tool === "finish" && typeof parsedFinal.args.report_markdown === "string") {
          if (typeof parsedFinal.args.title === "string" && parsedFinal.args.title.trim()) {
            finalTitle = parsedFinal.args.title.trim();
          }
          finalMarkdown = parsedFinal.args.report_markdown.trim();
        } else {
          finalMarkdown = synthRes.content.trim();
        }
      } catch (err) {
        io.stderr(
          `   ${c.warn("[synthesis warn]")} ${c.label(sanitizeTerminalText(err instanceof Error ? err.message : String(err)))}\n`,
        );
      }
    }
  }
  } finally {
    // Always cooperatively close channels opened by this agent run so unspent funds return to the Smart Account / EOA
    if (openedByAgent && !flags["keep-open"]) {
      const closeStepNum = walletContractId ? 4 : 3;
      try {
        io.stderr(
          `\n${c.step(`${closeStepNum}. Executing cooperative close() to settle & refund unspent deposit...`)}\n`,
        );
        const closed = (await client.closeChannel(channelId, commitmentKeypair)) as {
          txHash?: string;
          explorerUrl?: string;
        };
        closeTxUrl = closed.explorerUrl ?? closed.txHash ?? "";
      } catch (err) {
        io.stderr(
          `   ${c.warn("[close warning]")} ${c.label(err instanceof Error ? err.message : String(err))}\n`,
        );
      }
    }
  }

  if (walletContractId) {
    try {
      walletAfter = await getAgentWalletState(net, walletContractId);
    } catch {
      // Non-fatal
    }
  }

  // Assemble final Markdown deliverable + cryptographic Inferenx payment audit table
  const totalPromptTokens = ledger.reduce((s, e) => s + e.promptTokens, 0);
  const totalCompletionTokens = ledger.reduce((s, e) => s + e.completionTokens, 0);
  const onChainTxCount = (openTxUrl ? 1 : 0) + (closeTxUrl ? 1 : 0);

  const auditRows = ledger.map(
    (e) =>
      `| ${e.step} | ${e.kind} | \`${e.model}\` | ${e.note} | ${e.promptTokens} / ${e.completionTokens} | \`${e.costUnits.toString()}\` (${formatBaseUnitsToDecimal(e.costUnits)}) | \`${e.receiptId}\` (${e.receiptVerified ? "verified" : "unverified"}) |`,
  );

  const walletSection = walletBefore
    ? [
        "### On-Chain Smart Account (`AgentWallet`) Policy & Budget Proof",
        `- **Smart Account:** \`${walletBefore.walletContractId}\` ([Stellar Expert](${getL1ExpertContractUrl(network, walletBefore.walletContractId)}))`,
        `- **Daily Budget:** \`${formatBaseUnitsToDecimal(walletBefore.dailyBudgetUnits)}\` (${walletBefore.dailyBudgetUnits.toString()} units / ${walletBefore.windowLedgers} ledgers)`,
        `- **Remaining Budget Before Run:** \`${formatBaseUnitsToDecimal(walletBefore.remainingBudgetUnits)}\``,
        ...(walletAfter
          ? [`- **Remaining Budget After Run:** \`${formatBaseUnitsToDecimal(walletAfter.remainingBudgetUnits)}\` (spent this window: \`${formatBaseUnitsToDecimal(walletAfter.spentInWindowUnits)}\`)`]
          : []),
        `- **Approved Merchants:** ${walletBefore.approvedMerchants.map((m) => `\`${m}\``).join(", ")}`,
        ...(guardrailNotes.length > 0
          ? ["- **Live `__check_auth` Guardrail Probes:**", ...guardrailNotes.map((g) => `  - ${g}`)]
          : []),
        "",
      ]
    : [];

  const fullReport = [
    `# ${finalTitle}`,
    "",
    `> Generated autonomously by the **Inferenx Agent** on **${new Date().toISOString()}** over Stellar **${network}** MPP payment channels.`,
    `> **Goal:** ${goal}`,
    "",
    finalMarkdown || "_No final synthesis was produced within the allotted step/spend budget._",
    "",
    ...(generatedImages.length > 0
      ? ["## Generated Visual Assets", ...generatedImages.map((p) => `- \`${p}\``), ""]
      : []),
    "---",
    "",
    "## Cryptographic Payment & Metering Audit Ledger",
    "",
    ...walletSection,
    `- **MPP Channel:** \`${channelId}\` ([Stellar Expert](${getL1ExpertContractUrl(network, channelId)}))`,
    ...(openTxUrl ? [`- **Open Tx:** ${openTxUrl}`] : []),
    ...(closeTxUrl ? [`- **Cooperative Close Tx (unspent funds refunded):** ${closeTxUrl}`] : []),
    `- **Efficiency:** **${ledger.length} paid AI ${ledger.length === 1 ? "call" : "calls"}** settled with **${onChainTxCount} on-chain ${onChainTxCount === 1 ? "transaction" : "transactions"}** (zero per-call gas/latency).`,
    `- **Totals:** \`${totalPromptTokens}\` prompt + \`${totalCompletionTokens}\` completion tokens · **\`${totalSpentUnits.toString()}\` units** (\`${formatBaseUnitsToDecimal(totalSpentUnits)} ${assetCode}\`).`,
    "",
    "| Step | Kind | Model | Action | Prompt / Output | Cost (7-dec units) | Ed25519 Receipt |",
    "| :-: | :-: | :--- | :--- | :-: | :--- | :--- |",
    ...auditRows,
    "",
  ].join("\n");

  if (ledger.length === 0) {
    io.stderr(
      `\n${c.err("Autonomous agent failed: 0 metered model calls succeeded; no report was generated.")}\n`,
    );
    return 1;
  }

  assertNotSymlinkPath(outPath);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, fullReport, "utf8");

  io.stdout(`\n${c.okBold(`Autonomous agent completed in ${ledger.length} metered ${ledger.length === 1 ? "call" : "calls"}!`)}\n`);
  io.stdout(`   ${c.label("Report:      ")} ${c.value(outPath)}\n`);
  io.stdout(`   ${c.label("Channel:     ")} ${c.ok(channelId)}\n`);
  if (walletContractId) {
    io.stdout(`   ${c.label("Smart Wallet:")} ${c.id(walletContractId)}\n`);
    if (walletAfter) {
      io.stdout(
        `   ${c.label("Wallet Limit:")} ${c.value(`remaining ${formatBaseUnitsToDecimal(walletAfter.remainingBudgetUnits)} / ${formatBaseUnitsToDecimal(walletAfter.dailyBudgetUnits)} ${assetCode}`)} ${c.label(`(spent ${formatBaseUnitsToDecimal(walletAfter.spentInWindowUnits)})`)}\n`,
      );
    }
  }
  io.stdout(
    `   ${c.label("Total Billed:")} ${c.ok(`${totalSpentUnits.toString()} units (${formatBaseUnitsToDecimal(totalSpentUnits)} ${assetCode}) · ${totalPromptTokens}+${totalCompletionTokens} tokens`)}\n`,
  );
  if (openTxUrl) io.stdout(`   ${c.label("Open Tx:     ")} ${c.url(openTxUrl)}\n`);
  if (closeTxUrl) io.stdout(`   ${c.label("Close Tx:    ")} ${c.url(closeTxUrl)}\n`);
  io.stdout(`\n${c.okBold(`=== Autonomous Agent (${network.toUpperCase()}) Complete ===`)}\n`);
  return 0;
}
