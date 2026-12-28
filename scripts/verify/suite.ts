/** Runs one list of live checks from the command line. Used by the threat, payment and Python suites. */
import { c, loadCode, REPO_ROOT, runChecks, type Check } from "./adversarial/core.js";
import { Live } from "./adversarial/live.js";

export async function runSuite(title: string, checks: Array<Check<Live>>, channels = 1): Promise<never> {
  const argv = process.argv.slice(2).filter((a) => a !== "--");
  const value = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const mainnet = argv.includes("--mainnet");
  if (mainnet === argv.includes("--testnet")) {
    console.error(`${c.err("Pass --testnet or --mainnet.")} Options: --only <IDs>, --model <id>, --gateway <url>`);
    process.exit(2);
  }
  const only = value("--only") ? new Set(value("--only")!.toUpperCase().split(",")) : undefined;
  const network = mainnet ? "mainnet" : "testnet";
  const live = new Live(await loadCode(REPO_ROOT), {
    network,
    channels,
    gatewayUrl: value("--gateway"),
    model: value("--model"),
    funderSecret: process.env.INFERENX_FUNDER_SECRET?.trim() || undefined,
  });
  let failed = 1;
  let left: string[] = [];
  try {
    console.log(c.banner(`=== ${title} (${network}) ===`));
    await live.start();
    console.log(`${c.label("Gateway:")} ${c.url(live.gatewayUrl)}`);
    console.log(`${c.label("Funder: ")} ${c.id(live.funder.publicKey())}\n`);
    const results = await runChecks("live", checks, live, { only });
    const passed = results.filter((r) => r.outcome === "pass").length;
    const skipped = results.filter((r) => r.outcome === "skip").length;
    failed = results.length - passed - skipped;
    const line = `${passed} of ${results.length} checks passed${skipped ? `, ${skipped} inconclusive` : ""}.`;
    console.log(`\n${failed ? c.err(line) : skipped ? c.warn(line) : c.okBold(line)}`);
  } catch (err) {
    console.error(c.err(err instanceof Error ? err.message : String(err)));
  } finally {
    left = await live.finish();
    for (const text of left) console.log(c.err(text));
  }
  process.exit(failed || left.length ? 1 : 0);
}
