/**
 * The Engineer repairs a small billing library until its tests pass. It is an ordinary OpenAI-style
 * agent: it knows nothing about Stellar and only talks to the local Inferenx proxy, which pays for
 * each answer while it streams.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { loadSession, runCli, startInferenxProxy } from "../../packages/cli/dist/index.js";
import { formatBaseUnitsToDecimal, parseDecimalToUnits } from "../../packages/shared/dist/index.js";
import { c, DEPOSIT_UNITS, type Run, xlm } from "./run.js";

const PROJECT = fileURLToPath(new URL("./project", import.meta.url));
const FILES = ["README.md", "billing.mjs", "billing.test.mjs"];
const MAX_STEPS = 24;

const tool = (name: string, description: string, parameters: Record<string, string> = {}) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: {
      type: "object",
      properties: Object.fromEntries(Object.entries(parameters).map(([k, d]) => [k, { type: "string", description: d }])),
      required: Object.keys(parameters),
    },
  },
});
const TOOLS = [
  tool("list_files", "List the files of the project."),
  tool("read_file", "Read one file.", { path: "File name" }),
  tool("write_file", "Replace billing.mjs. Send the complete new file.", { content: "The whole file" }),
  tool("run_tests", "Run the tests and see which ones fail."),
];

interface ToolCall {
  id: string;
  function: { name: string; arguments: string };
}
interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: Array<ToolCall & { type: "function" }>;
  tool_call_id?: string;
}

/** One streaming request, exactly as any OpenAI client would send it. */
async function complete(proxy: { baseUrl: string; apiKey: string }, model: string, messages: Message[], tools: boolean) {
  const res = await fetch(`${proxy.baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${proxy.apiKey}` },
    body: JSON.stringify({ model, messages, stream: true, max_tokens: 6000, ...(tools ? { tools: TOOLS } : {}) }),
  });
  if (!res.ok) throw new Error(`(${res.status}) ${(await res.text()).slice(0, 300)}`);
  let content = "";
  const calls: ToolCall[] = [];
  for (const line of (await res.text()).split("\n")) {
    if (!line.startsWith("data: ") || line.includes("[DONE]")) continue;
    const event = JSON.parse(line.slice(6)) as {
      error?: unknown;
      choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index?: number; id?: string; function?: Partial<ToolCall["function"]> }> } }>;
    };
    if (event.error) throw new Error(`upstream: ${JSON.stringify(event.error).slice(0, 200)}`);
    const delta = event.choices?.[0]?.delta;
    content += delta?.content ?? "";
    for (const part of delta?.tool_calls ?? []) {
      const call = (calls[part.index ?? 0] ??= { id: "", function: { name: "", arguments: "" } });
      call.id ||= part.id ?? "";
      call.function.name ||= part.function?.name ?? "";
      call.function.arguments += part.function?.arguments ?? "";
    }
  }
  if (!content.trim() && calls.length === 0) throw new Error("empty answer");
  return { content: content.trim(), calls: calls.filter(Boolean) };
}

/**
 * Runs code that a model wrote. It gets no environment, can read only the project, and cannot write
 * files or start programs. Code that reaches for modules or globals it does not need is refused.
 */
function runInSandbox(dir: string, file: string): { ok: boolean; output: string } {
  const source = readFileSync(join(dir, "billing.mjs"), "utf8");
  const banned = source.match(/\b(import|require|process|globalThis|global|fetch|WebSocket|eval|Function|constructor)\b/);
  if (banned) return { ok: false, output: `Refused to run: billing.mjs must not use "${banned[0]}".` };
  const permission = process.allowedNodeEnvironmentFlags.has("--permission") ? "--permission" : "--experimental-permission";
  const run = spawnSync(process.execPath, ["--no-warnings", permission, `--allow-fs-read=${dir}`, join(dir, file)], {
    cwd: dir,
    // In a zone east of Greenwich, the usual `new Date(y, m, d).toISOString()` is a day early, and right code fails.
    env: { TZ: "UTC" },
    encoding: "utf8",
    timeout: 10_000,
  });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`.trim().slice(0, 4_000);
  return { ok: run.status === 0, output: output || "The tests did not finish within 10 seconds." };
}

/** Cases the agent never sees, so that it cannot pass by writing the expected answers down. */
const ACCEPTANCE = `
import assert from "node:assert/strict";
import { applyDiscount, dueDate, invoice, tieredCost } from "./billing.mjs";
const tiers = [{ upTo: 10, centsPerUnit: 9 }, { upTo: 50, centsPerUnit: 4 }, { upTo: null, centsPerUnit: 2 }];
assert.equal(tieredCost(0, tiers), 0);
assert.equal(tieredCost(10, tiers), 90);
assert.equal(tieredCost(11, tiers), 94);
assert.equal(tieredCost(73, tiers), 296);
assert.equal(applyDiscount(333, 50) >= 166 && applyDiscount(333, 50) <= 167, true);
assert.equal(applyDiscount(1001, 25), 751);
assert.equal(applyDiscount(1, 200), 0);
assert.equal(dueDate("2027-12-31", 1), "2028-01-01");
assert.equal(dueDate("2028-02-28", 1), "2028-02-29");
assert.equal(dueDate("2026-05-05", 0), "2026-05-05");
assert.deepEqual(invoice({ name: "Z", units: 20, issued: "2027-02-27", termDays: 2 }, tiers), { name: "Z", subtotal: 130, total: 130, due: "2027-03-01" });
console.log("ok");
`;

export async function engineer(run: Run, out: string): Promise<void> {
  const dir = join(run.dir, "project");
  mkdirSync(dir, { recursive: true });
  for (const name of FILES) cpSync(join(PROJECT, name), join(dir, name));
  const session = join(run.dir, "engineer.json");

  /** Runs a CLI command here, so that the key of the account never appears in a command line. */
  const cli = async (...argv: string[]) => {
    console.log(`  ${c.label("$")} ${c.value(`inferenx ${argv.join(" ")}`)}`);
    let output = "";
    const saved = process.env.INFERENX_FUNDER_SECRET;
    process.env.INFERENX_FUNDER_SECRET = run.owner.secret();
    try {
      const common = ["--network", run.options.network, "--gateway", run.gatewayUrl, "--session", session];
      const exit = await runCli([...argv, ...common], { stdout: (s) => void (output += s), stderr: (s) => void (output += s) });
      if (exit !== 0) throw new Error(`inferenx ${argv[0]} failed: ${output}`);
    } finally {
      if (saved === undefined) delete process.env.INFERENX_FUNDER_SECRET;
      else process.env.INFERENX_FUNDER_SECRET = saved;
      const opened = loadSession(session);
      if (argv[0] === "open" && opened) run.rememberChannel({ id: opened.channelId, commitmentSecret: opened.commitmentSecret });
    }
    return output.replace(/\x1b\[[0-9;]*m/g, "");
  };

  run.heading("1. The Engineer: repairs a broken billing library");
  const before = runInSandbox(dir, "billing.test.mjs");
  run.field("Goal", `make all tests pass ${c.label(`(now: ${before.output.split("\n").at(-1)})`)}`);
  run.field("Uses", "CLI, and the local OpenAI-compatible proxy. The agent holds no key and sees no payment.");

  const opened = await cli("open", "--deposit", formatBaseUnitsToDecimal(DEPOSIT_UNITS), "--asset", "XLM");
  const { channelId, commitmentSecret } = loadSession(session)!;
  run.prove("The CLI opened a payment channel", `${xlm(DEPOSIT_UNITS)} ${opened.match(/https:\/\/\S+\/tx\/\S+/)?.[0] ?? channelId}`);

  /** The proxy reports each receipt here after checking its signature. */
  const receipts: Array<{ units: bigint; tokens: string; verified: boolean }> = [];
  const proxy = await startInferenxProxy({
    client: run.client,
    gatewayUrl: run.gatewayUrl,
    network: run.options.network,
    channelId,
    assetCode: "XLM",
    commitmentKeypair: Keypair.fromSecret(commitmentSecret),
    port: 0,
    expectedGatewayPublicKey: run.health.gatewayRecipientPublicKey,
    log: (line) => {
      const m = line.match(/tokens=(\S+) cost=([\d.]+) .*verified=(\w+)/);
      if (m) receipts.push({ tokens: m[1]!, units: parseDecimalToUnits(m[2]!), verified: m[3] === "true" });
    },
  });
  run.field("Proxy", c.url(`${proxy.baseUrl}/v1`));

  const messages: Message[] = [
    {
      role: "system",
      content:
        "You are a careful software engineer. Work with the tools only. Read the README, the code and the tests first, then run the tests, then fix every bug in billing.mjs and run the tests again. Repeat until all pass. You can call several tools in one reply. Follow the README, not only the tests. billing.mjs is a plain ES module without imports. Do not ask questions.",
    },
    { role: "user", content: "The billing library is broken and customers get wrong invoices. Fix it." },
  ];
  const ask = async (tools: boolean, step = 1) => {
    const known = receipts.length;
    const answer = await run.withModel((model) => complete(proxy, model, messages, tools), step > MAX_STEPS / 2 ? 1 : 0);
    for (const r of receipts.slice(known)) run.paid(r.units, `${r.tokens} tokens · receipt ${r.verified ? "verified" : "NOT VERIFIED"}`);
    return answer;
  };
  let done = false;
  let testsPass = false;
  const use = (call: ToolCall): string => {
    let args: Record<string, string> = {};
    try {
      args = JSON.parse(call.function.arguments || "{}") as Record<string, string>;
    } catch {
      return "The arguments were not valid JSON. Send them again.";
    }
    switch (call.function.name) {
      case "list_files":
        run.act("list_files");
        return FILES.join("\n");
      case "read_file": {
        const name = String(args.path ?? "").replace(/^\.?\//, "");
        run.act(`read_file ${name}`);
        return FILES.includes(name) ? readFileSync(join(dir, name), "utf8") : `There is no file ${name}. Files: ${FILES.join(", ")}`;
      }
      case "write_file": {
        if (!args.content?.includes("export")) return "Nothing was written. Send the complete file as content.";
        writeFileSync(join(dir, "billing.mjs"), args.content);
        run.act(`write_file billing.mjs (${args.content.split("\n").length} lines)`);
        return "Saved. Run the tests.";
      }
      case "run_tests": {
        run.act("run_tests");
        const { ok, output } = runInSandbox(dir, "billing.test.mjs");
        run.result(output.split("\n").filter((l) => !l.startsWith("PASS")).join("\n"), ok);
        testsPass = ok;
        return output;
      }
      default:
        return `There is no tool ${call.function.name}.`;
    }
  };

  try {
    for (let step = 1; step <= MAX_STEPS && !done; step += 1) {
      const { content, calls } = await ask(true, step);
      if (content && calls.length > 0) run.says(content.slice(0, 400));
      messages.push({
        role: "assistant",
        content,
        ...(calls.length ? { tool_calls: calls.map((call) => ({ ...call, type: "function" as const })) } : {}),
      });
      for (const call of calls) messages.push({ role: "tool", tool_call_id: call.id, content: use(call) });
      if (testsPass) {
        testsPass = false;
        writeFileSync(join(dir, "acceptance.mjs"), ACCEPTANCE);
        const hidden = runInSandbox(dir, "acceptance.mjs");
        done = hidden.ok;
        if (!done) {
          const reason = hidden.output.match(/(?:AssertionError|Error).*?:([\s\S]{0,400})/)?.[0] ?? hidden.output;
          run.result("The visible tests pass, but the review with other inputs failed.", false);
          messages.push({ role: "user", content: `A review with other inputs still fails:\n${reason}\nRead the README again and fix the general case.` });
        }
      } else if (calls.length === 0) {
        messages.push({ role: "user", content: "You are done when run_tests shows that all tests pass. Continue with the tools." });
      }
    }
    if (!done) throw new Error(`The Engineer did not repair the library in ${MAX_STEPS} steps.`);
    cpSync(join(dir, "billing.mjs"), join(out, "billing.mjs"));
    run.prove("The Engineer reached its goal", "all 10 tests pass, and so do 11 checks it never saw");
    messages.push({ role: "user", content: "All tests pass. Name each bug you fixed in one short line. No code." });
    run.says((await ask(false)).content);
  } finally {
    await proxy.close();
  }

  const billed = receipts.reduce((sum, r) => sum + r.units, 0n);
  if (receipts.length === 0 || receipts.some((r) => !r.verified)) throw new Error("A receipt was missing or did not verify.");
  run.prove("Every answer came with a signed receipt", `${receipts.length} receipts, all verified`);
  const closed = await cli("close");
  run.forgetChannel(channelId);
  const paid = await run.paidOnChain(channelId, billed);
  if (paid !== billed) throw new Error(`The contract paid ${paid} units, but the receipts add up to ${billed}.`);
  run.prove("The contract paid exactly what the receipts say", `${xlm(paid)}, ${xlm(DEPOSIT_UNITS - paid)} refunded ${closed.match(/https:\/\/\S+\/tx\/\S+/)?.[0] ?? ""}`);
}
