/**
 * Runs the tests of the agent wallet and its factory. They need the payment channel contracts as
 * WebAssembly. Instead of building those, this downloads the exact code that is deployed on Testnet
 * and checks its hash, so the wallet is tested against what is really in use. Needs only Rust.
 */
import { buildContract, cargo, channelCode, hasRust } from "../lib/contract-code.js";
import { c, CANNOT_RUN } from "./adversarial/core.js";

async function main(): Promise<void> {
  console.log(c.banner("=== Inferenx: agent wallet contracts ==="));
  if (!hasRust()) {
    console.log(c.warn("Rust is not installed (https://rustup.rs)."));
    process.exit(CANNOT_RUN);
  }
  for (const { file, hash } of await channelCode()) console.log(`${c.label(file.padEnd(22))} ${c.id(hash)}`);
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
    if (dir === "agent-wallet") buildContract(dir);
  }
  const line = `${passed} of ${total} checks passed.`;
  console.log(`\n${passed === total ? c.okBold(line) : c.err(line)}`);
  process.exitCode = passed === total ? 0 : 1;
}

main().catch((err) => {
  console.error(c.err(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
