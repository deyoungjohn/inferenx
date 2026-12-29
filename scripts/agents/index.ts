/**
 * Two agents do real work and pay for it with Inferenx, from an empty account to the last refund.
 * See README.md here.
 *
 *   pnpm run agents               on Testnet, funds itself
 *   export INFERENX_FUNDER_SECRET=$(stellar keys show my-key)
 *   pnpm run agents --mainnet     takes 5 XLM from that account and sends back what is left
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reportStop } from "../lib/rpc-fault.js";
import { analyst } from "./analyst.js";
import { engineer } from "./engineer.js";
import { c, errorText, Run, xlm } from "./run.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HELP = `Usage: pnpm run agents [options]

  --testnet          The default. The agents get a free account from the faucet.
  --mainnet          Takes 5 XLM from the account in INFERENX_FUNDER_SECRET. What is not spent goes
                     back. Without that key, it prints an address and waits for the money.
  --ask-for-funds    On Testnet, wait for money as on Mainnet, to rehearse a Mainnet run
  --collect          Only get back money that a stopped run left behind
  --only <name>      Run only "engineer" or "analyst"
  --return-to <G...> Where the rest of the money goes (default: whoever sent it)
  --model <id>       Use this model for everything
  --gateway <url>    Another gateway, such as your own
  --out <dir>        Where to write what the agents made (default: agent-output/<network>)`;

const TESTNET_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
];
const AGENTS = { engineer, analyst };

const argv = process.argv.slice(2).filter((a) => a !== "--");
const values = new Map<string, string>();
const flags = new Set<string>();
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]!;
  if (["--testnet", "--mainnet", "--ask-for-funds", "--collect", "--help"].includes(arg)) flags.add(arg);
  else if (["--only", "--return-to", "--model", "--gateway", "--out"].includes(arg) && argv[i + 1]) values.set(arg, argv[(i += 1)]!);
  else {
    console.error(`${c.err(`Unknown or incomplete option: ${arg}`)}\n\n${HELP}`);
    process.exit(2);
  }
}

async function main(): Promise<number> {
  if (flags.has("--help")) {
    console.log(HELP);
    return 0;
  }
  if (flags.has("--mainnet") && flags.has("--testnet")) throw new Error("Choose --testnet or --mainnet.");
  const network = flags.has("--mainnet") ? "mainnet" : "testnet";
  const only = values.get("--only");
  if (only && !(only in AGENTS)) throw new Error('--only takes "engineer" or "analyst".');
  const returnTo = values.get("--return-to");
  if (returnTo && !/^G[A-Z2-7]{55}$/.test(returnTo)) throw new Error("--return-to takes an account address (G...).");

  const started = Date.now();
  const run = new Run({
    network,
    models: values.has("--model") ? [values.get("--model")!] : network === "mainnet" ? ["openai/gpt-4.1-mini", "openai/gpt-4.1", "openai/gpt-4o"] : TESTNET_MODELS,
    gatewayUrl: values.get("--gateway"),
    returnTo,
    askForFunds: network === "mainnet" || flags.has("--ask-for-funds") || flags.has("--collect"),
  });
  const out = resolve(values.get("--out") ?? join(ROOT, "agent-output", network));
  mkdirSync(out, { recursive: true });

  // Everything that is printed is also kept, so that a failed run can be looked into.
  const logFile = join(out, "run.log");
  writeFileSync(logFile, "");
  const print = console.log;
  console.log = (text = "") => {
    appendFileSync(logFile, `${String(text).replace(/\x1b\[[0-9;]*m/g, "")}\n`);
    print(text);
  };

  console.log(c.banner(`=== Inferenx: two agents at work (${network}) ===`));
  run.field("Gateway", c.url(run.gatewayUrl));
  let failure: string | undefined;
  if (flags.has("--collect")) {
    if (!(await run.recover())) return console.log("  Nothing was left behind."), 0;
    await run.finish();
    for (const problem of run.problems) console.log(`  ${c.err(problem)}`);
    return run.problems.length ? 1 : 0;
  }
  try {
    await run.start(process.env.INFERENX_FUNDER_SECRET?.trim() || undefined);
    for (const [name, work] of Object.entries(AGENTS)) if (!only || only === name) await work(run, out);
  } catch (err) {
    failure = errorText(err);
    console.log("");
    await reportStop(failure);
  }
  await run.finish();

  const seconds = Math.round((Date.now() - started) / 1000);
  const time = `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
  const summary = `${run.proofs.length} steps proven in ${time}. ${run.modelCalls} paid answers for ${xlm(run.paidUnits)}.`;
  writeFileSync(
    join(out, "run.md"),
    [
      `# Two agents at work (${network})`,
      "",
      `${new Date().toISOString()}. ${summary}${failure ? ` **Stopped: ${failure}**` : ""}`,
      "",
      "| Step | Evidence |",
      "| :--- | :--- |",
      ...run.proofs.map((p) => `| ${p.what} | ${p.how.replace(/https?:\/\/\S+/g, (u) => `[on chain](${u})`)} |`),
      "",
    ].join("\n"),
  );
  run.heading("Result");
  for (const problem of run.problems) console.log(`  ${c.err(problem)}`);
  console.log(`  ${failure || run.problems.length ? c.err(`Failed. ${summary}`) : c.okBold(summary)}`);
  run.field("Files", c.value(relative(process.cwd(), out) || "."));
  return failure || run.problems.length ? 1 : 0;
}

main().then(
  (exit) => process.exit(exit),
  (err) => {
    console.error(c.err(errorText(err)));
    process.exit(1);
  },
);
