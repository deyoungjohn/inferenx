/**
 * Reproduces every bug that was found in testing and shows that it is fixed. See README.md here.
 *
 *   pnpm adversarial                 local checks only, no network
 *   pnpm adversarial --testnet       also against live Testnet; funds itself
 *   INFERENX_FUNDER_SECRET=S... pnpm adversarial --mainnet
 *   pnpm adversarial --before        runs the local checks on the old code, to show the bugs
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { c, loadCode, REPO_ROOT, runChecks, type Check, type Result } from "./core.js";
import { disputeCheck, Live, liveChecks } from "./live.js";
import { localChecks } from "./local.js";

/** The commits that `--before` builds. */
const OLD_CODE: Record<string, { commit: string; label: string }> = {
  first: { commit: "960efe8", label: "26 Dec, before the first fix" },
  "0.1.4": { commit: "afc8497", label: "release 0.1.4" },
  "0.1.8": { commit: "f083beb", label: "release 0.1.8" },
  "0.1.10": { commit: "39480f7", label: "release 0.1.10" },
  "0.1.13": { commit: "3df51b0", label: "release 0.1.13" },
  "0.1.15": { commit: "76260b7", label: "release 0.1.15" },
  "0.1.17": { commit: "31c35dc", label: "release 0.1.17" },
  "0.1.18": { commit: "9a8f5a3", label: "release 0.1.18" },
};

const HELP = `Usage: pnpm adversarial [options]

  (no option)        Local checks only: about a minute, no network, no money
  --testnet          Also check the live Testnet gateway and contracts (funds itself, about 5 minutes)
  --mainnet          Also check live Mainnet. Needs INFERENX_FUNDER_SECRET with 0.20 USDC; spends
                     less than a cent and refunds the rest. Gas is sponsored.
  --before           Run the local checks on the code from before the fixes, to see the bugs
  --only G01,L06     Run some checks only (L02 to L05 need L01)
  --skip-local       Run the live checks only
  --dispute          On Mainnet, also dispute a channel (0.10 USDC more, refunded
                     after about a day)
  --report <file>    Also write the results as Markdown
  --model <id>       Model for the live checks
  --gateway <url>    Another gateway, such as your own
  --list             List all checks`;

const argv = process.argv.slice(2).filter((a) => a !== "--");
const VALUE_OPTIONS = ["--only", "--report", "--model", "--gateway"];
const FLAGS = ["--testnet", "--mainnet", "--before", "--skip-local", "--dispute", "--list", "--help"];
const values = new Map<string, string>();
const flags = new Set<string>();
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]!;
  if (FLAGS.includes(arg)) flags.add(arg);
  else if (VALUE_OPTIONS.includes(arg) && argv[i + 1]) values.set(arg, argv[(i += 1)]!);
  else {
    console.error(c.err(`Unknown or incomplete option: ${arg}`) + `\n\n${HELP}`);
    process.exit(2);
  }
}

async function runBefore(only?: Set<string>): Promise<Result[]> {
  const results: Result[] = [];
  const dir = mkdtempSync(join(tmpdir(), "ifx-before-"));
  const run = (cwd: string, command: string, args: string[]) =>
    execFileSync(command, args, { cwd, stdio: ["ignore", "ignore", "pipe"], shell: process.platform === "win32" });
  try {
    for (const [key, { commit, label }] of Object.entries(OLD_CODE)) {
      const checks = localChecks.filter((k) => (k.seenIn ?? "first") === key && (!only || only.has(k.id)));
      if (checks.length === 0) continue;
      console.log(`\n${c.step(`Building the code of ${label} (${commit})...`)}`);
      const root = join(dir, key);
      try {
        run(REPO_ROOT, "git", ["cat-file", "-e", `${commit}^{commit}`]);
      } catch {
        throw new Error(`Commit ${commit} is not in this clone. Run "git fetch --unshallow" first.`);
      }
      run(REPO_ROOT, "git", ["clone", "--quiet", "--no-checkout", REPO_ROOT, root]);
      run(root, "git", ["checkout", "--quiet", commit]);
      run(root, "pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
      run(root, "pnpm", ["-r", "--filter", "!./packages/web", "run", "build"]);
      results.push(
        ...(await runChecks(`before (${key})`, checks, await loadCode(root), { before: true, quiet: true })),
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return results;
}

function summarize(results: Result[], before: boolean, leftovers: string[]): number {
  const count = (outcome: string) => results.filter((r) => r.outcome === outcome).length;
  console.log("");
  if (before) {
    const bugs = results.filter((r) => r.bug);
    const shown = bugs.filter((r) => r.outcome === "fail").length;
    console.log(c.okBold(`${shown} of ${bugs.length} bugs shown in the old code.`));
    console.log(c.label("Run `pnpm adversarial` to see the same checks pass on the current code."));
    return shown === bugs.length ? 0 : 1;
  }
  const failed = count("fail") + count("error");
  const rpc = count("rpc");
  const line = `${count("pass")} of ${results.length} checks passed${failed ? `, ${failed} failed` : ""}${count("skip") ? `, ${count("skip")} inconclusive` : ""}${rpc ? `, ${rpc} stopped by a failing Stellar RPC node` : ""}.`;
  console.log(failed ? c.err(line) : count("skip") || rpc ? c.warn(line) : c.okBold(line));
  for (const r of results.filter((x) => x.outcome !== "pass")) {
    console.log(`  ${c.warn(`${r.id} ${r.title}: ${r.detail}`)}`);
  }
  for (const text of leftovers) console.log(c.err(text));
  return failed || rpc || leftovers.length ? 1 : 0;
}

function markdown(results: Result[], title: string): string {
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/</g, "&lt;");
  const label = { pass: "Pass", fail: "**Fail**", error: "**Error**", skip: "Inconclusive", rpc: "Stellar RPC fault" };
  const rows = results.map(
    (r) =>
      `| ${r.id} | ${r.area} | ${cell(r.title)} | ${cell(r.bug ?? "Guard that always held")} | ${label[r.outcome]} | ${cell(r.detail)} |`,
  );
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  return [
    `# ${title}`,
    "",
    `Commit \`${commit}\`, ${new Date().toISOString()}. ${results.filter((r) => r.outcome === "pass").length} of ${results.length} passed.`,
    "",
    "| ID | Area | What must hold | What used to happen | Result | Seen in this run |",
    "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ...rows,
    "",
  ].join("\n");
}

async function main(): Promise<number> {
  if (flags.has("--help")) {
    console.log(HELP);
    return 0;
  }
  const all: Array<Check<never>> = [...localChecks, ...liveChecks, disputeCheck];
  if (flags.has("--list")) {
    for (const k of all) console.log(`${c.id(k.id)} ${c.label(k.area.padEnd(8))} ${k.title}${k.bug ? "" : c.label(" (guard)")}`);
    return 0;
  }
  const only = values.has("--only")
    ? new Set(values.get("--only")!.split(",").map((s) => s.trim().toUpperCase()))
    : undefined;
  const unknown = [...(only ?? [])].filter((id) => !all.some((k) => k.id === id));
  if (unknown.length > 0) throw new Error(`Unknown check: ${unknown.join(", ")}. Use --list to see them.`);
  const network = flags.has("--mainnet") ? "mainnet" : flags.has("--testnet") ? "testnet" : undefined;
  if (flags.has("--mainnet") && flags.has("--testnet")) throw new Error("Choose --testnet or --mainnet.");

  if (flags.has("--before")) {
    console.log(c.banner("=== Inferenx adversarial verification: the old code ==="));
    return summarize(await runBefore(only), true, []);
  }

  console.log(c.banner(`=== Inferenx adversarial verification${network ? ` (${network})` : ""} ===`));
  const code = await loadCode(REPO_ROOT);
  const results: Result[] = [];
  const leftovers: string[] = [];
  if (!flags.has("--skip-local")) {
    console.log(`\n${c.step("Local checks: real gateway, SDK, CLI and MCP code with injected faults")}`);
    results.push(...(await runChecks("local", localChecks, code, { only, quiet: true })));
  }
  if (network) {
    const live = new Live(code, {
      network,
      gatewayUrl: values.get("--gateway"),
      model: values.get("--model"),
      funderSecret: process.env.INFERENX_FUNDER_SECRET?.trim() || undefined,
      channels: flags.has("--dispute") ? 3 : 2,
    });
    try {
      await live.start();
      console.log(`\n${c.step(`Live checks on ${network}`)}`);
      console.log(`${c.label("Gateway:")} ${c.url(live.gatewayUrl)}`);
      console.log(`${c.label("Funder: ")} ${c.id(live.funder.publicKey())}`);
      console.log(`${c.label("Model:  ")} ${c.value(live.model)}`);
      results.push(...(await runChecks("live", liveChecks, live, { only, live: true })));
      if (network === "testnet" || flags.has("--dispute")) {
        results.push(...(await runChecks("live", [disputeCheck], live, { only, live: true })));
      }
    } finally {
      leftovers.push(...(await live.finish()));
    }
  }
  const report = values.get("--report");
  if (report) {
    writeFileSync(resolve(report), markdown(results, `Inferenx adversarial verification${network ? ` on ${network}` : ""}`));
    console.log(`\n${c.label("Report:")} ${c.value(resolve(report))}`);
  }
  return summarize(results, false, leftovers);
}

main().then(
  (exit) => process.exit(exit),
  (err) => {
    console.error(c.err(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  },
);
