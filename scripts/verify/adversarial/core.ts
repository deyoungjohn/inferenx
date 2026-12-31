/** Shared pieces of the adversarial verification suite: what a check is, how it runs and how it reports. */
import "../../lib/wrap.js";
import { isRpcFault, RPC_NOTE } from "../../lib/rpc-fault.js";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Keypair as StellarKeypair } from "@stellar/stellar-sdk";
import { createPalette, sanitizeTerminalText } from "../../../packages/cli/src/colors.js";

export const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
/** The repository root does not depend on the Stellar SDK, so take it from a package that does. */
export const stellar = createRequire(join(REPO_ROOT, "packages/sdk-client/package.json"))(
  "@stellar/stellar-sdk",
) as typeof import("@stellar/stellar-sdk");
export const Keypair = stellar.Keypair;
export type Keypair = StellarKeypair;

export const c = createPalette();
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Exit code of a suite that needs a program this computer does not have. */
export const CANNOT_RUN = 77;

export type Area = "Gateway" | "SDK" | "CLI" | "MCP" | "CI" | "Payments" | "Python";

export interface Check<Ctx> {
  id: string;
  area: Area;
  /** What must hold. */
  title: string;
  /** What went wrong before the fix. Left out for guards that always held. */
  bug?: string;
  /**
   * The release that showed the bug, for bugs that a later change introduced. By default `--before`
   * uses the code from before the first fix.
   */
  seenIn?: "0.1.4" | "0.1.8" | "0.1.10" | "0.1.13" | "0.1.15" | "0.1.17" | "0.1.18";
  /** Performs the steps that used to go wrong and returns what was seen. */
  run: (ctx: Ctx) => Promise<string>;
}

/** The product did something it must not do. Any other error means the check itself broke. */
export class Violation extends Error {}
/** The check could not be carried out, for example because a free model was busy. */
export class Inconclusive extends Error {}

export function must(condition: unknown, seen: string): asserts condition {
  if (!condition) throw new Violation(seen);
}

/** `rpc`: a Stellar RPC node failed, twice. Not our fault, but not a pass either. */
export type Outcome = "pass" | "fail" | "error" | "skip" | "rpc";
export interface Result {
  id: string;
  area: Area;
  title: string;
  bug?: string;
  part: string;
  outcome: Outcome;
  detail: string;
  seconds: number;
}

/**
 * `before` runs the checks against code from before the fixes, where a violation is the expected
 * result: it shows that the bug was real and that the check detects it.
 */
export async function runChecks<Ctx>(
  part: string,
  checks: Array<Check<Ctx>>,
  ctx: Ctx,
  options: { only?: Set<string>; before?: boolean; quiet?: boolean; live?: boolean } = {},
): Promise<Result[]> {
  const results: Result[] = [];
  for (const check of checks) {
    if (options.only && !options.only.has(check.id)) continue;
    const started = Date.now();
    let outcome: Outcome = "pass";
    let detail: string;
    const unmute = options.quiet ? muteConsole() : () => {};
    try {
      try {
        detail = await check.run(ctx);
      } catch (err) {
        if (!options.live || !(await isRpcFault(String(err)))) throw err;
        await sleep(8_000);
        detail = `${await check.run(ctx)} (second attempt: a Stellar RPC node failed during the first)`;
      }
    } catch (err) {
      detail = err instanceof Error ? err.message : String(err);
      outcome = err instanceof Violation ? "fail" : err instanceof Inconclusive ? "skip" : "error";
      if (options.live && (await isRpcFault(detail))) {
        outcome = "rpc";
        detail = `${RPC_NOTE} ${detail}`;
      }
    }
    unmute();
    const seconds = (Date.now() - started) / 1000;
    detail = sanitizeTerminalText(detail).replace(/\s+/g, " ").trim().slice(0, 400);
    const { id, area, title, bug } = check;
    results.push({ id, area, title, bug, part, outcome, detail, seconds });
    print(results.at(-1)!, options.before ?? false);
  }
  return results;
}

/** Hides what the code under test logs, such as the errors that a check causes on purpose. */
function muteConsole(): () => void {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  return () => void Object.assign(console, { log, warn, error });
}

function print(r: Result, before: boolean): void {
  const badge = before
    ? {
        pass: r.bug ? c.label("NOT SEEN ") : c.okBold("HELD     "),
        fail: r.bug ? c.warn("BUG SHOWN") : c.err("FAIL     "),
        error: c.label("N/A      "),
        skip: c.label("SKIP     "),
        rpc: c.label("SKIP     "),
      }[r.outcome]
    : {
        pass: c.okBold("PASS"),
        fail: c.err("FAIL"),
        error: c.err("ERR "),
        skip: c.warn("SKIP"),
        rpc: c.warn("RPC "),
      }[r.outcome];
  console.log(`${badge} ${c.id(r.id)} ${c.value(r.title)} ${c.label(`(${r.seconds.toFixed(1)}s)`)}`);
  const indent = "       ";
  if (r.bug && !before) console.log(`${indent}${c.label(`was:  ${r.bug}`)}`);
  const text = r.detail
    .split(/(https?:\/\/[^\s,]+)/)
    .map((s, i) => (i % 2 ? c.url(s) : r.outcome === "pass" ? s : c.warn(s)))
    .join("");
  console.log(`${indent}${c.label(before ? "seen: " : "now:  ")}${text}`);
}

/** The built packages of one checkout, so that the same checks can run on old and new code. */
export async function loadCode(root: string) {
  const load = async (path: string) => {
    const file = join(root, "packages", path);
    if (!existsSync(file)) throw new Error(`${file} is missing. Run "pnpm run build" first.`);
    return import(pathToFileURL(file).href);
  };
  const requireFrom = createRequire(join(root, "packages/mcp-server/package.json"));
  const dependency = (name: string) => import(pathToFileURL(requireFrom.resolve(name)).href);
  return {
    root,
    gateway: (await load("gateway/dist/index.js")) as typeof import("../../../packages/gateway/src/index.js"),
    sweeper: (await load("gateway/dist/sweeper.js")) as typeof import("../../../packages/gateway/src/sweeper.js"),
    sdk: (await load("sdk-client/dist/index.js")) as typeof import("../../../packages/sdk-client/src/index.js"),
    rpc: (await load("sdk-client/dist/channel-rpc.js")) as typeof import("../../../packages/sdk-client/src/channel-rpc.js"),
    plugin: (await load("sdk-client/dist/agent-plugin.js")) as typeof import("../../../packages/sdk-client/src/agent-plugin.js"),
    shared: (await load("shared/dist/index.js")) as typeof import("../../../packages/shared/src/index.js"),
    cli: (await load("cli/dist/cli.js")) as typeof import("../../../packages/cli/src/cli.js"),
    proxy: (await load("cli/dist/proxy.js")) as typeof import("../../../packages/cli/src/proxy.js"),
    mcp: (await load("mcp-server/dist/server.js")) as typeof import("../../../packages/mcp-server/src/server.js"),
    mcpClient: await dependency("@modelcontextprotocol/sdk/client/index.js"),
    mcpMemory: await dependency("@modelcontextprotocol/sdk/inMemory.js"),
    mcpStdio: await dependency("@modelcontextprotocol/sdk/client/stdio.js"),
  };
}
export type Code = Awaited<ReturnType<typeof loadCode>>;

/** Runs a CLI command in this process and captures both streams. */
export async function cli(
  code: Code,
  argv: string[],
  client?: unknown,
  env: Record<string, string | undefined> = {},
): Promise<{ stdout: string; stderr: string; exit: number; error?: string }> {
  // Nothing from the caller's own setup may leak into a check.
  const clean = Object.fromEntries(
    Object.keys(process.env)
      .filter((k) => k.startsWith("INFERENX_"))
      .map((k) => [k, undefined]),
  );
  const restore = setEnv({ ...clean, NO_COLOR: "1", FORCE_COLOR: undefined, ...env });
  const out = { stdout: "", stderr: "", exit: 1, error: undefined as string | undefined };
  try {
    out.exit = await code.cli.runCli(argv, {
      stdout: (s) => void (out.stdout += s),
      stderr: (s) => void (out.stderr += s),
      client: client as never,
    });
  } catch (err) {
    out.error = err instanceof Error ? err.message : String(err);
  } finally {
    restore();
  }
  return out;
}

export function setEnv(values: Record<string, string | undefined>): () => void {
  const previous = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  const apply = (all: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(all)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  apply(values);
  return () => apply(previous);
}

/** Pretends that this process writes to a terminal, or that it does not. */
export function setTerminal(stdout: boolean, stderr: boolean): () => void {
  const previous = [process.stdout.isTTY, process.stderr.isTTY] as const;
  process.stdout.isTTY = stdout;
  process.stderr.isTTY = stderr;
  return () => {
    process.stdout.isTTY = previous[0];
    process.stderr.isTTY = previous[1];
  };
}
