/**
 * Starts a gateway of your own from this code and keeps it running until Ctrl-C.
 *
 *   pnpm run gateway                                    Testnet, funds itself
 *   INFERENX_FUNDER_SECRET=S... pnpm run gateway --mainnet
 *   PROVIDERS_FILE=providers.json pnpm run gateway      with models of your own, see providers.example.json
 */
import "../lib/wrap.js";
import { Keypair } from "@stellar/stellar-sdk";
import { createPalette } from "../../packages/cli/dist/colors.js";
import { describeHorizonFault, isHorizonFault } from "../lib/horizon.js";
import { LocalGateway } from "./local.js";

const c = createPalette();
const argv = process.argv.slice(2);
const network = argv.includes("--mainnet") ? "mainnet" : "testnet";
const port = argv.includes("--port") ? Number(argv[argv.indexOf("--port") + 1]) : 8787;
const secret = process.env.INFERENX_FUNDER_SECRET?.trim();
if (network === "mainnet" && !secret) {
  console.error(c.err("Set INFERENX_FUNDER_SECRET to a Mainnet account with 8 XLM and 1 USDC to spare."));
  process.exit(2);
}
console.log(c.banner(`=== Inferenx: your own gateway (${network}) ===`));
const gateway = new LocalGateway({
  network,
  port,
  funder: network === "mainnet" ? Keypair.fromSecret(secret!) : undefined,
  log: (line) => console.log(`  ${c.value(line)}`),
});
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log(`\n  ${c.label("Stopping, and returning what is left ...")}`);
  await gateway.stop().catch((err: Error) => console.error(c.err(err.message)));
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
try {
  await gateway.start();
  console.log(`
  ${c.okBold("Ready.")} In another terminal:

    ${c.value(
      gateway.ownModels.length
        ? `pnpm run e2e:live --${network} --gateway ${gateway.url} --model ${gateway.ownModels[0]} --prompt "Say hello."`
        : `pnpm run agents --${network} --gateway ${gateway.url}`,
    )}
    ${c.value(`curl ${gateway.url}/health`)}

  ${c.label(`Its log is in ${gateway.logPath}. Press Ctrl-C to stop it.`)}`);
  setInterval(() => {}, 1 << 30);
} catch (err) {
  console.error(c.err(isHorizonFault(err) ? describeHorizonFault(err) : err instanceof Error ? err.message : String(err)));
  process.exit(1);
}
