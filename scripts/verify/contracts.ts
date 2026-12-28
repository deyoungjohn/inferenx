/**
 * Runs the tests of the agent wallet and its factory. They need the payment channel contracts as
 * WebAssembly. Instead of building those, this downloads the exact code that is deployed on Testnet
 * and checks its hash, so the wallet is tested against what is really in use. Needs only Rust.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { rpc } from "@stellar/stellar-sdk";
import { c, CANNOT_RUN, REPO_ROOT } from "./adversarial/core.js";

const CONTRACTS = join(REPO_ROOT, "contracts");
const FACTORY = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
const CHANNEL_HASH = "3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62";
const TARGET = "wasm32v1-none";
const release = `target/${TARGET}/release`;

const cargo = (dir: string, args: string[]) => {
  const run = spawnSync("cargo", args, { cwd: join(CONTRACTS, dir), encoding: "utf8", maxBuffer: 1 << 26 });
  return { ok: run.status === 0, output: `${run.stdout ?? ""}${run.stderr ?? ""}` };
};
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

async function deployedCode(): Promise<void> {
  const server = new rpc.Server("https://soroban-testnet.stellar.org");
  for (const [file, load, expected] of [
    ["channel.wasm", () => server.getContractWasmByHash(CHANNEL_HASH, "hex"), CHANNEL_HASH],
    ["channel_factory.wasm", () => server.getContractWasmByContractId(FACTORY), undefined],
  ] as const) {
    const path = join(CONTRACTS, "one-way-channel", release, file);
    if (!existsSync(path)) {
      const code = await load();
      if (expected && sha256(code) !== expected) throw new Error(`${file} does not have the expected hash.`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, code);
    }
    console.log(`${c.label(file.padEnd(22))} ${c.id(sha256(readFileSync(path)))}`);
  }
}

async function main(): Promise<void> {
  console.log(c.banner("=== Inferenx: agent wallet contracts ==="));
  if (spawnSync("cargo", ["--version"]).status !== 0) {
    console.log(c.warn("Rust is not installed (https://rustup.rs)."));
    process.exit(CANNOT_RUN);
  }
  await deployedCode();
  spawnSync("rustup", ["target", "add", TARGET]);
  let passed = 0;
  let total = 0;
  for (const dir of ["agent-wallet", "agent-wallet-factory"]) {
    console.log(`\n${c.step(dir)}`);
    const { output } = cargo(dir, ["test", "--locked"]);
    const tests = [...output.matchAll(/^test (.+?)(?: - should panic)? \.\.\. (\w+)/gm)];
    if (tests.length === 0) throw new Error(output.slice(-1_500));
    for (const [, name, outcome] of tests) {
      total += 1;
      if (outcome === "ok") passed += 1;
      console.log(`${outcome === "ok" ? c.okBold("PASS") : c.err("FAIL")} ${name!.replace(/^test::/, "").replaceAll("_", " ")}`);
    }
    // The factory's tests deploy the wallet.
    if (dir === "agent-wallet") {
      const build = cargo(dir, ["build", "--locked", "--release", "--target", TARGET]);
      if (!build.ok) throw new Error(build.output.slice(-1_500));
    }
  }
  const line = `${passed} of ${total} checks passed.`;
  console.log(`\n${passed === total ? c.okBold(line) : c.err(line)}`);
  process.exitCode = passed === total ? 0 : 1;
}

main().catch((err) => {
  console.error(c.err(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
