/**
 * Runs every test of the project, times it and says what passed. See README.md here.
 *
 *   pnpm run verify               everything that needs no network and no money
 *   pnpm run verify --testnet     everything, funds itself
 *   INFERENX_FUNDER_SECRET=S... pnpm run verify --mainnet
 */
import { execFileSync, spawn } from "node:child_process";
import { arch, cpus, platform } from "node:os";
import { join, relative } from "node:path";
import { writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { GATEWAY_XLM, LocalGateway, RELAY_USDC } from "../gateway/local.js";
import { horizonServer, spendableXlm } from "../lib/horizon.js";
import { ownContracts } from "../lib/own-stack.js";
import { terminalColumns, wrap } from "../lib/wrap.js";
import { c, CANNOT_RUN, REPO_ROOT } from "./adversarial/core.js";

type Network = "testnet" | "mainnet";
interface Suite {
  id: string;
  group: "Product" | "Code" | "Adversarial" | "Security";
  title: string;
  /** One or more commands. `null` means that the suite cannot run in this mode. */
  commands: (network?: Network) => string[][] | null;
}

const script = (file: string, ...args: string[]) => ["tsx", `scripts/${file}`, ...args];
const vitest = (name: string, ...args: string[]) => ["pnpm", "--filter", `@inferenx/${name}`, "exec", "vitest", "run", ...args];
/** Gateway tests that play an attacker. */
const ATTACKS = ["test/security", "test/rpc-proxy", "test/channel-guard", "test/commitment-verification", "test/rate-limit"];
const live = (file: string, ...args: string[]) => (network?: Network) => (network ? [script(file, `--${network}`, ...args)] : null);

/** The product at work comes first, then its code, then the attempts to break it. */
const SUITES: Suite[] = [
  { id: "agents", group: "Product", title: "Two agents do real work and pay for it", commands: live("agents/index.ts") },
  { id: "features", group: "Product", title: "Every CLI command, accepted assets, official AI SDK, OpenAI and A2A clients, plugin, images, vision and audio", commands: live("verify/features.ts") },
  { id: "e2e", group: "Product", title: "One small agent: open, work, settle, close", commands: live("live-e2e.ts") },
  { id: "channel", group: "Product", title: "Parallel calls, cost limits, top-up and exact close on one channel", commands: live("verify/channel.ts") },
  { id: "wallet", group: "Product", title: "Agent wallet: limits, inference, refund without the gateway, withdrawal", commands: live("verify/wallet.ts") },
  { id: "payments", group: "Product", title: "Real payments to x402 and MPP servers", commands: live("verify/payments.ts") },
  { id: "python", group: "Product", title: "Python client on a real channel", commands: live("verify/python-client.ts") },
  { id: "action", group: "Product", title: "GitHub Action: a question, a pull request review and a cost limit", commands: live("verify/action.ts") },
  {
    id: "unit",
    group: "Code",
    title: "Unit and integration tests of the gateway, SDK, CLI, MCP server and shared code",
    commands: () => [
      ...["shared", "sdk-client", "mcp-server", "cli"].map((name) => vitest(name)),
      vitest("gateway", ...ATTACKS.flatMap((file) => ["--exclude", `${file}*`])),
    ],
  },
  { id: "python-unit", group: "Code", title: "Python client tests", commands: () => [script("verify/python-tests.ts")] },
  {
    id: "contracts",
    group: "Code",
    title: "Agent wallet and wallet factory contracts, tested with the deployed channel contract",
    commands: () => [script("verify/contracts.ts")],
  },
  {
    id: "adversarial",
    group: "Adversarial",
    title: "Adversarial suite: every bug we fixed, repeated with injected faults",
    commands: () => [script("verify/adversarial/index.ts")],
  },
  {
    id: "adversarial-live",
    group: "Adversarial",
    title: "Adversarial suite: every bug that needs a real gateway and real contracts",
    commands: live("verify/adversarial/index.ts", "--skip-local"),
  },
  {
    id: "threats-code",
    group: "Security",
    title: "Attacks on the gateway code: forgery, replay, races, theft of fees, leaks",
    commands: () => [vitest("gateway", ...ATTACKS)],
  },
  { id: "threats", group: "Security", title: "Attacks on the deployed gateway and on our client", commands: live("verify/threats.ts") },
];

const HELP = `Usage: pnpm run verify [options]

  (no option)        Everything that needs no network account and no money
  --testnet          Everything, on Testnet. Funds itself
  --mainnet          Everything, on Mainnet. Needs INFERENX_FUNDER_SECRET with 6 XLM and 0.50 USDC
                     to spare. Returns what is not spent
  --local-gateway    Starts the gateway of this code on this computer and tests that one instead
                     of the hosted one. On Mainnet it needs 8 XLM and 1 USDC more
  --only <ids>       Some suites, such as --only threats,wallet, or a group: product, code, security
  --skip <ids>       Leave some out
  --quiet            Show only the result of each suite
  --report           Write scripts/verify/results/<local|testnet|mainnet>.md
  --list             List the suites`;

/** `adversarial` is not among them, because a suite has that name. */
const GROUPS = ["Product", "Code", "Security"];

const argv = process.argv.slice(2).filter((a) => a !== "--");
const lists = new Map<string, Set<string>>();
const flags = new Set<string>();
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]!;
  if (["--testnet", "--mainnet", "--local-gateway", "--quiet", "--report", "--list", "--help"].includes(arg)) flags.add(arg);
  else if ((arg === "--only" || arg === "--skip") && argv[i + 1]) {
    const ids = argv[(i += 1)]!.split(",").map((s) => s.trim()).flatMap((id) => {
      const group = GROUPS.find((g) => g.toLowerCase() === id);
      return group ? SUITES.filter((s) => s.group === group).map((s) => s.id) : [id];
    });
    const unknown = ids.filter((id) => !SUITES.some((s) => s.id === id));
    if (unknown.length) fail(`Unknown suite: ${unknown.join(", ")}. Use --list to see them.`);
    lists.set(arg, new Set(ids));
  } else fail(`Unknown or incomplete option: ${arg}\n\n${HELP}`);
}

function fail(message: string): never {
  console.error(c.err(message));
  process.exit(2);
}

interface Result extends Pick<Suite, "id" | "group" | "title"> {
  /** `rpc`: stopped by a failing Stellar RPC node. Not our fault, but not a pass either. */
  outcome: "pass" | "fail" | "skip" | "rpc";
  passed: number;
  total: number;
  seconds: number;
  output: string;
}

/** Adds up what the different tools print about their results. */
function count(output: string): { passed: number; total: number } {
  const sum = { passed: 0, total: 0 };
  for (const [, passed, total] of output.matchAll(/^(\d+) of (\d+) checks passed/gm)) {
    sum.passed += Number(passed);
    sum.total += Number(total);
  }
  for (const [, line] of output.matchAll(/^\s+Tests {2}(.+)$/gm)) {
    const passed = Number(line!.match(/(\d+) passed/)?.[1] ?? 0);
    sum.passed += passed;
    sum.total += passed + Number(line!.match(/(\d+) failed/)?.[1] ?? 0);
  }
  const python = output.match(/^Ran (\d+) tests?/m);
  if (python) {
    const bad = [...output.matchAll(/(?:failures|errors)=(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);
    sum.total += Number(python[1]);
    sum.passed += Number(python[1]) - bad;
  }
  const steps = output.match(/(\d+) steps proven/);
  if (steps) {
    sum.passed += Number(steps[1]);
    sum.total += Number(steps[1]);
  }
  return sum;
}

async function run(suite: Suite, commands: string[][], gatewayUrl?: string): Promise<Result> {
  const started = Date.now();
  let output = "";
  let code = 0;
  for (const [command, ...given] of commands) {
    const args = gatewayUrl && !suite.commands(undefined) ? [...given, "--gateway", gatewayUrl] : given;
    const exit = await new Promise<number>((resolve) => {
      const child = spawn(command!, args, {
        cwd: REPO_ROOT,
        shell: process.platform === "win32",
        // Only the live suites get to see a real key.
        env: { ...process.env, OPENROUTER_API_KEY: "", ...(suite.commands(undefined) ? { INFERENX_FUNDER_SECRET: "" } : {}), ...(process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: "1" } : {}), ...(process.stdout.columns ? { COLUMNS: String(process.stdout.columns) } : {}) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      for (const [stream, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]] as const) {
        stream.on("data", (chunk: Buffer) => {
          output += chunk.toString();
          if (!flags.has("--quiet")) target.write(chunk);
        });
      }
      child.on("error", (err) => {
        output += `${err.message}\n`;
        resolve(1);
      });
      child.on("close", (exitCode) => resolve(exitCode ?? 1));
    });
    code ||= exit;
  }
  output = output.replace(/\x1b\[[0-9;]*m/g, "");
  const outcome = code === 0 ? "pass" : code === CANNOT_RUN ? "skip" : /^RPC /m.test(output) && !/^(FAIL|ERR) /m.test(output) ? "rpc" : "fail";
  const { id, group, title } = suite;
  return { id, group, title, outcome, ...count(output), seconds: (Date.now() - started) / 1000, output };
}

const time = (seconds: number) => (seconds < 60 ? `${Math.round(seconds)}s` : `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, "0")}s`);
/** "19 of 20", or nothing for a script that is one single check. */
const checks = (r: Result) => (r.total ? `${r.passed} of ${r.total}` : r.outcome === "pass" ? "1 of 1" : r.outcome === "skip" ? "-" : "0 of 1");

/** What the run used, when it was not our hosted gateway. */
function setup(localGateway: boolean): string {
  if (!localGateway) return "";
  const models = process.env.INFERENX_OWN_KEY ? "models from OpenRouter with an API key of the person who ran it" : "models bought from the hosted gateway";
  const contracts = ownContracts
    ? `, and contracts deployed for this run:\n\n${ownContracts.steps.map((s) => `- ${s.what}: ${s.url ? `[${s.how}](${s.url})` : `\`${s.how}\``}`).join("\n")}\n`
    : ".\n";
  return `\nThe gateway was started from this code, with a new Stellar key and ${models}${contracts}`;
}

function report(results: Result[], mode: string, seconds: number, localGateway: boolean): string {
  const label = { pass: "Pass", fail: "**Fail**", skip: "Not run", rpc: "Stellar RPC fault" };
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  const tidy = (s: string) => s.replaceAll(REPO_ROOT, ".").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return `# Verification results: ${mode}

Written by \`pnpm run verify${mode === "local" ? "" : ` --${mode}`} --report\` at commit \`${commit}\`, ${new Date().toISOString()}. ${platform()} ${arch()}, ${cpus().length} CPUs, Node ${process.versions.node}. Total time: ${time(seconds)}.
${setup(localGateway)}
| Suite | What it covers | Passed | Time | Result |
| :--- | :--- | ---: | ---: | :--- |
${results.map((r) => `| [\`${r.id}\`](#${r.id}) | ${r.title} | ${checks(r)} | ${time(r.seconds)} | ${label[r.outcome]} |`).join("\n")}

${results.map((r) => `## ${r.id}\n\n<details><summary>${r.title}</summary>\n\n\`\`\`text\n${tidy(r.output)}\n\`\`\`\n\n</details>`).join("\n\n")}
`;
}

/** Better to say so now than to fail in the middle. The amounts include what is only lent. */
async function checkFunds(ids: string[], localGateway: boolean): Promise<void> {
  const funder = Keypair.fromSecret(process.env.INFERENX_FUNDER_SECRET!.trim()).publicKey();
  const account = await horizonServer("mainnet").loadAccount(funder);
  const usdc = Number(
    account.balances.find((b) => "asset_issuer" in b && b.asset_code === "USDC" && b.asset_issuer.startsWith("GA5ZSEJY"))?.balance ?? 0,
  );
  const xlm = spendableXlm(account);
  const xlmNeeded = (ids.includes("agents") ? 6 : ids.includes("payments") ? 4 : 2) + (localGateway ? GATEWAY_XLM : 0);
  const usdcNeeded = 0.5 + (localGateway ? RELAY_USDC : 0);
  if (xlm < xlmNeeded || usdc < usdcNeeded) {
    fail(
      `${funder} can spend ${xlm.toFixed(2)} XLM and ${usdc.toFixed(2)} USDC. This run needs ${xlmNeeded} XLM and ${usdcNeeded.toFixed(2)} USDC, and returns what it does not spend. Stellar locks 0.5 XLM for each asset an account holds, on top of 1 XLM.`,
    );
  }
}

async function main(): Promise<number> {
  if (flags.has("--help")) return console.log(HELP), 0;
  if (flags.has("--list")) {
    for (const s of SUITES) console.log(`${c.id(s.id.padEnd(16))} ${c.label(s.group.padEnd(11))} ${s.title}`);
    return 0;
  }
  if (flags.has("--testnet") && flags.has("--mainnet")) fail("Choose --testnet or --mainnet.");
  const network = flags.has("--mainnet") ? "mainnet" : flags.has("--testnet") ? "testnet" : undefined;
  if (network === "mainnet" && !process.env.INFERENX_FUNDER_SECRET?.trim()) {
    fail("Set INFERENX_FUNDER_SECRET to a Mainnet account with 6 XLM and 0.50 USDC to spare.");
  }
  const mode = network ?? "local";
  const only = lists.get("--only");
  const chosen = SUITES.flatMap((suite) => {
    const commands = suite.commands(network);
    if ((only && !only.has(suite.id)) || lists.get("--skip")?.has(suite.id)) return [];
    if (!commands && only) fail(`"${suite.id}" needs --testnet or --mainnet.`);
    return commands ? [{ suite, commands }] : [];
  });

  if (network === "mainnet") await checkFunds(chosen.map(({ suite }) => suite.id), flags.has("--local-gateway"));

  console.log(c.banner(`=== Inferenx verification (${mode}): ${chosen.length} suites ===`));
  let gateway: LocalGateway | undefined;
  if (flags.has("--local-gateway")) {
    if (!network) fail("--local-gateway needs --testnet or --mainnet.");
    console.log(`\n${c.step("Starting the gateway of this code")}`);
    gateway = new LocalGateway({
      network,
      funder: network === "mainnet" ? Keypair.fromSecret(process.env.INFERENX_FUNDER_SECRET!.trim()) : undefined,
      log: (text) => console.log(`  ${c.value(text)}`),
    });
    await gateway.start();
  }
  const started = Date.now();
  const results: Result[] = [];
  for (const [i, { suite, commands }] of chosen.entries()) {
    console.log(`\n${c.step(`[${i + 1}/${chosen.length}] ${suite.id}: ${suite.title}`)}`);
    let result = await run(suite, commands, gateway?.url);
    // The other steps of a script can fail because of it, so one fault is enough to start over.
    if (result.outcome !== "pass" && /^RPC /m.test(result.output)) {
      console.log(c.warn(`A public Stellar server failed during ${suite.id}. Running this suite once more.`));
      const first = result;
      result = await run(suite, commands, gateway?.url);
      const why = first.output.match(/^RPC .*(?:\n {6,}.*)*/m)![0];
      result.output = `This is the second attempt. A public Stellar server failed during the first:\n${why}\n\n${result.output}`;
      result.seconds += first.seconds;
    }
    results.push(result);
    const line = `${suite.id}: ${checks(result)} passed in ${time(result.seconds)}`;
    console.log({ pass: c.okBold(`PASS ${line}`), fail: c.err(`FAIL ${line}`), rpc: c.warn(`RPC  ${line}. A public Stellar server failed twice, which is not a fault of Inferenx`), skip: c.warn(`SKIP ${suite.id}: ${result.output.trim().split("\n").at(-1)}`) }[result.outcome]);
    if (result.outcome === "fail" && flags.has("--quiet")) console.log(result.output.split("\n").slice(-25).join("\n"));
  }
  const seconds = (Date.now() - started) / 1000;
  let leftBehind = "";
  if (gateway) {
    console.log(`\n${c.step("Stopping the local gateway")}`);
    await gateway.stop().catch((err: Error) => console.log(c.err((leftBehind = err.message))));
  }

  console.log(`\n${c.banner("=== Summary ===")}`);
  let group = "";
  for (const r of results) {
    if (r.group !== group) console.log(c.step((group = r.group)));
    const badge = { pass: c.okBold("PASS"), fail: c.err("FAIL"), skip: c.warn("SKIP"), rpc: c.warn("RPC ") }[r.outcome];
    console.log(`  ${badge} ${c.value(r.id.padEnd(16))} ${checks(r).padStart(10)}  ${c.label(time(r.seconds).padStart(7))}  ${wrap(r.title, (terminalColumns() ?? 200) - 47, 0).replaceAll("\n", `\n${" ".repeat(46)}`)}`);
  }
  const count = (outcome: string) => results.filter((r) => r.outcome === outcome).length;
  // A check without a result must not hide behind the word PASS of its suite.
  const inconclusive = results.flatMap((r) => [...r.output.matchAll(/^SKIP (\S+) .+$/gm)].map((m) => `${m[1]} (${r.id})`));
  const untested = results.flatMap((r) => r.output.replace(/\s+/g, " ").match(/Not tested here: [^.]+/g) ?? []);
  for (const text of untested) console.log(`\n${c.warn(text)}.`);
  const line = `${count("pass")} of ${results.length} suites passed${count("skip") ? `, ${count("skip")} not run` : ""}${count("rpc") ? `, ${count("rpc")} stopped by a failing Stellar RPC node (run again: --only ${results.filter((r) => r.outcome === "rpc").map((r) => r.id).join(",")})` : ""}, ${results.reduce((n, r) => n + (r.total ? r.passed : Number(r.outcome === "pass")), 0)} checks passed${inconclusive.length ? `, ${inconclusive.length} without a result: ${inconclusive.join(", ")}` : ""}, in ${time(seconds)}.`;
  console.log(`\n${count("fail") ? c.err(line) : count("skip") || count("rpc") || inconclusive.length ? c.warn(line) : c.okBold(line)}`);
  if (flags.has("--report")) {
    const name = process.env.INFERENX_OWN_KEY ? `${mode}-own-stack` : gateway ? `${mode}-local-gateway` : mode;
    const file = join(REPO_ROOT, "scripts/verify/results", `${name}.md`);
    writeFileSync(file, report(results, mode, seconds, Boolean(gateway)));
    console.log(`${c.label("Report:")} ${c.value(relative(process.cwd(), file))}`);
  }
  return count("fail") || count("rpc") || leftBehind ? 1 : 0;
}

main().then(
  (exit) => process.exit(exit),
  (err) => fail(err instanceof Error ? err.message : String(err)),
);
