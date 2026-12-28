/**
 * Reproduces everything on Testnet with nothing of ours but the code: your OpenRouter key, a gateway
 * with a new Stellar key and its own trustlines, and, if you want, your own contracts.
 *
 *   pnpm run reproduce                       new gateway key, the contracts that are already deployed
 *   pnpm run reproduce --deploy-contracts    also deploys all four contracts first (needs Rust)
 */
import "../lib/wrap.js";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createPalette } from "../../packages/cli/dist/colors.js";
import { hasRust } from "../lib/contract-code.js";
import type { OwnContracts } from "../lib/own-stack.js";
import { reportStop } from "../lib/rpc-fault.js";
import { deployContracts } from "./deploy.js";

const c = createPalette();
/** A full run made 72 requests. The rest is room for busy models. */
const REQUESTS = 100;
const HELP = `Usage: pnpm run reproduce [options]

  --deploy-contracts   Deploy your own copy of all four contracts first. Needs Rust
  --only <suites>      Only some suites, such as --only agents,e2e
  --skip <suites>      Leave some out
  --quiet              Show only the result of each suite
  --no-tests           Deploy and start the gateway, and keep it running to try things yourself

Testnet only. Asks for your OpenRouter key, or reads it from OPENROUTER_API_KEY. The key stays in
memory and goes only to your own gateway.`;

const argv = process.argv.slice(2).filter((a) => a !== "--");
const has = (flag: string) => argv.includes(flag);
const forwarded: string[] = [];
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]!;
  if (arg === "--only" || arg === "--skip") forwarded.push(arg, argv[(i += 1)] ?? "");
  else if (arg === "--quiet") forwarded.push(arg);
  else if (arg === "--mainnet") stop("This script is for Testnet. For Mainnet, see scripts/verify/README.md.");
  else if (!["--deploy-contracts", "--no-tests", "--testnet", "--help"].includes(arg)) stop(`Unknown option: ${arg}\n\n${HELP}`);
}

function stop(message: string): never {
  console.error(c.err(message));
  process.exit(2);
}
const show = (what: string, how: string, url?: string) => {
  console.log(`  ${c.ok("✓")} ${c.value(what)} ${how}`);
  if (url) console.log(`    ${c.url(url)}`);
};

/** Reads a line without showing it. */
async function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) stop("Set OPENROUTER_API_KEY to your OpenRouter key. Get one at https://openrouter.ai/keys.");
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  let text = "";
  try {
    for await (const chunk of process.stdin) {
      for (const char of String(chunk)) {
        if (char === "\r" || char === "\n") return text.trim();
        if (char === "\u0003") process.exit(130);
        text = char === "\u007f" ? text.slice(0, -1) : text + char;
      }
    }
    return text.trim();
  } finally {
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write("\n");
  }
}

async function apiKey(): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY?.trim() || (await askHidden(`  ${c.label("Your OpenRouter key (it is not shown):")} `));
  if (!key) stop("A key is needed. Get one at https://openrouter.ai/keys.");
  const base = process.env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1";
  const res = await fetch(`${base}/key`, { headers: { authorization: `Bearer ${key}` } });
  if (res.status === 401 || res.status === 403) stop("OpenRouter does not accept this key.");
  const { data } = (await res.json().catch(() => ({}))) as { data?: { free_model_daily_requests?: { limit?: number; remaining?: number } } };
  const free = data?.free_model_daily_requests;
  if (!res.ok || typeof free?.remaining !== "number") {
    show("OpenRouter key", res.ok ? "accepted" : `could not be checked (${res.status}), going on`);
    return key;
  }
  show("OpenRouter key", `accepted, ${free.remaining} of ${free.limit} free requests left today`);
  if (free.remaining < REQUESTS && !has("--only") && !has("--no-tests")) {
    stop(
      `A full run needs about ${REQUESTS} requests. OpenRouter allows 50 a day, or 1,000 once an account has bought 10 credits.
Run a part of it:  pnpm run reproduce ${has("--deploy-contracts") ? "--deploy-contracts " : ""}--only agents,e2e
Or run everything without a key of your own:  pnpm run verify --testnet --local-gateway`,
    );
  }
  return key;
}

async function main(): Promise<number> {
  if (has("--help")) return console.log(HELP), 0;
  console.log(c.banner("=== Inferenx: reproduce everything on Testnet ==="));

  console.log(`\n${c.step("1. This computer")}`);
  show("Node.js", process.versions.node);
  if (has("--deploy-contracts")) {
    if (!hasRust()) stop("Deploying the contracts needs Rust. Install it from https://rustup.rs, or leave out --deploy-contracts.");
    show("Rust", spawnSync("cargo", ["--version"], { encoding: "utf8" }).stdout.trim());
  }

  console.log(`\n${c.step("2. Models")}`);
  const key = await apiKey();

  console.log(`\n${c.step("3. Contracts")}`);
  let contracts: OwnContracts | undefined;
  if (has("--deploy-contracts")) {
    console.log(`  ${c.label("Building and deploying. The first build takes a few minutes ...")}`);
    contracts = await deployContracts(show);
  } else {
    show("Using the contracts that are already on Testnet.", "Add --deploy-contracts to deploy your own");
  }

  console.log(`\n${c.step("4. Gateway")}`);
  console.log(`  ${c.label("Gets a new Stellar key, money from the faucet, and a trustline for every asset.")}`);
  const [file, ...args] = has("--no-tests")
    ? ["gateway/index.ts"]
    : ["verify/index.ts", "--testnet", "--local-gateway", "--report", ...forwarded];
  const env: NodeJS.ProcessEnv = { ...process.env, OPENROUTER_API_KEY: key, INFERENX_OWN_KEY: "1" };
  // Settings of a gateway you may run elsewhere do not belong in this one.
  delete env.INFERENX_FUNDER_SECRET;
  if (contracts) env.INFERENX_OWN_CONTRACTS = JSON.stringify(contracts);
  const child = spawn("tsx", [fileURLToPath(new URL(`../${file}`, import.meta.url)), ...args], { stdio: "inherit", env, shell: process.platform === "win32" });
  // Ctrl-C reaches the child too, which stops the gateway properly.
  process.on("SIGINT", () => {});
  return new Promise((done) => child.on("close", (code) => done(code ?? 1)));
}

main().then(
  (code) => process.exit(code),
  async (err) => {
    await reportStop(err);
    process.exit(1);
  },
);
