/**
 * Runs the GitHub Action's own script (`.github/actions/inferenx-run`) as a runner would, against the
 * live gateway and on a real channel. The workflow "Test the Inferenx action" does it on GitHub itself.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { Inconclusive, must, REPO_ROOT, type Check } from "./adversarial/core.js";
import type { Live } from "./adversarial/live.js";
import { runCommand } from "../lib/run-command.js";
import { runSuite } from "./suite.js";

const action = readFileSync(join(REPO_ROOT, ".github/actions/inferenx-run/action.yml"), "utf8");
/** The first runs the model. The second posts its answer, and is the only one with the GitHub token. */
const [script, commentScript] = action.split(/\n {4}- name: /).flatMap((step) => /\n {6}run: \|\n([\s\S]*)$/.exec(step)?.[1]!.replace(/^ {8}/gm, "") ?? []) as [string, string];
const version = /cli-version:[\s\S]*?default: "([^"]+)"/.exec(action)![1]!;
/** The action installs its CLI from npm. Before a release that version is not there yet, so this code's CLI stands in. */
const published = spawnSync("npm", ["view", `@inferenx/cli@${version}`, "version"], { encoding: "utf8" }).stdout?.trim() === version;
const cli = published ? `@inferenx/cli ${version} from npm` : "the CLI of this code";

const dir = mkdtempSync(join(tmpdir(), "ifx-action-"));
const bin = join(dir, "bin");
mkdirSync(bin);
const command = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
// Stands in for GitHub's own CLI, and keeps the comment that would have been posted.
command("gh", `while [ $# -gt 0 ]; do [ "$1" = "--body-file" ] && cat "$2" > "${dir}/comment.md"; shift; done`);
if (!published) command("npx", `shift 2; exec "${process.execPath}" "${join(REPO_ROOT, "packages/cli/dist/bin.js")}" "$@"`);

interface Run {
  code: number | null;
  log: string;
  response: string;
}

async function runAction(live: Live, inputs: Record<string, string>, { cwd = dir, withToken = true, comment = false } = {}): Promise<Run> {
  if (process.platform === "win32") throw new Inconclusive("needs bash");
  const channel = await live.main();
  const token = live.code.shared.encodeAgentToken({
    network: live.options.network,
    gatewayUrl: live.gatewayUrl,
    channelId: channel.id,
    assetCode: live.asset.code,
    commitmentSecret: channel.key.secret(),
  });
  const output = join(dir, `output-${Date.now()}`);
  writeFileSync(output, "");
  const inherited = Object.fromEntries(
    ["HOME", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "NODE_USE_ENV_PROXY"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])),
  );
  const run = await runCommand("bash", ["-c", script], {
    cwd,
    timeout: 240_000,
    env: {
      ...inherited,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      INFERENX_AGENT_TOKEN: withToken ? token : "",
      INFERENX_MODE: "chat",
      INFERENX_MODEL: live.model,
      INFERENX_MAX_TOKENS: "600",
      INFERENX_MAX_COST_USD: "0.05",
      INFERENX_MAX_DIFF_CHARS: "24000",
      INFERENX_CLI_VERSION: version,
      GITHUB_OUTPUT: output,
      ...inputs,
    },
  });
  // What a later step reads as `steps.<id>.outputs.response`.
  const outputs = readFileSync(output, "utf8");
  const response = /^response<<(\S+)\n([\s\S]*?)\n\1$/m.exec(outputs)?.[2]?.trim() ?? "";
  if (comment && /^answered=true$/m.test(outputs)) {
    await runCommand("bash", ["-c", commentScript], { cwd, env: { PATH: `${bin}${delimiter}${process.env.PATH}`, PR_NUMBER: "7", REVIEW: response } });
  }
  return { code: run.status, log: `${run.stdout}${run.stderr}`, response };
}

/** The action ends with an error when the model is busy. Only then is it asked again. */
const answered = (live: Live, inputs: Record<string, string>, options?: { cwd: string; comment: boolean }) =>
  live.whenModelAnswers(async () => {
    const run = await runAction(live, inputs, options);
    if (run.code !== 0 || !run.response) throw new Error(run.log.trim().split("\n").at(-1) || "the model stopped");
    return run;
  });

/** A checkout of a pull request with a planted bug. */
function pullRequest(): string {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "init.defaultBranch=main", ...args], { cwd, stdio: "ignore" });
  const work = join(dir, "work");
  mkdirSync(work);
  const commit = (text: string, message: string) => {
    writeFileSync(join(work, "price.js"), text);
    git(work, "add", ".");
    git(work, "commit", "-m", message);
  };
  git(work, "init");
  commit("export const total = (price, tax) => price + tax;\n", "first");
  git(work, "checkout", "-b", "pr");
  commit("export const total = (price, tax) => price - tax;\n", "change the total");
  git(dir, "clone", "--branch", "pr", `file://${work}`, "checkout");
  return join(dir, "checkout");
}

const checks: Array<Check<Live>> = [
  {
    id: "R01",
    area: "CI",
    title: "A question is answered, paid for and handed to the next step",
    run: async (live) => {
      const channel = await live.main();
      const before = (await live.status(channel)).billed;
      const run = await answered(live, { INFERENX_PROMPT: "Name one use of a payment channel, in a short sentence." });
      const cost = (await live.status(channel)).billed - before;
      must(cost > 0n, "nothing was billed");
      must(run.log.includes(`::add-mask::${channel.key.secret()}`), "the channel's key is not masked in the log");
      must(!run.response.includes(channel.key.secret()), "the answer holds the channel's key");
      return `${run.response.length} characters for ${cost} units, with ${cli}`;
    },
  },
  {
    id: "R02",
    area: "CI",
    title: "A pull request is reviewed and the review is posted",
    run: async (live) => {
      const run = await answered(
        live,
        {
          INFERENX_MODE: "pr-review",
          INFERENX_MAX_TOKENS: "1200",
          GITHUB_BASE_REF: "main",
        },
        { cwd: pullRequest(), comment: true },
      );
      const comment = existsSync(join(dir, "comment.md")) ? readFileSync(join(dir, "comment.md"), "utf8") : "";
      must(comment.includes(run.response), "the review was not posted as a comment");
      must(/price|tax|total|subtract|minus/i.test(run.response), `the review is not about the change: ${run.response.slice(0, 160)}`);
      return `"${run.response.replace(/\s+/g, " ").slice(0, 90)}..."`;
    },
  },
  {
    id: "R03",
    area: "CI",
    title: "A run cannot cost more than its limit",
    run: async (live) => {
      const channel = await live.main();
      const before = (await live.status(channel)).billed;
      const limit = 5n;
      const run = await runAction(live, { INFERENX_PROMPT: "Write a long story about the sea. ".repeat(40), INFERENX_MAX_COST_USD: "0.0000005" });
      const cost = (await live.status(channel)).billed - before;
      must(cost <= limit, `it cost ${cost} units with a limit of ${limit}`);
      must(run.code !== 0 || /cost/i.test(run.log), "nothing says that the limit was reached");
      return `limit ${limit} units, cost ${cost}${cost === 0n ? ", refused before anything was billed" : ", stopped early"}`;
    },
  },
  {
    id: "R04",
    area: "CI",
    title: "Without a channel it stops with a clear error",
    run: async (live) => {
      const run = await runAction(live, { INFERENX_PROMPT: "hi" }, { withToken: false });
      must(run.code === 1 && run.log.includes("::error::Provide either 'agent-token'"), run.log.slice(-200));
      return "the workflow fails and names the missing input";
    },
  },
];

await runSuite("Inferenx: GitHub Action", checks);
