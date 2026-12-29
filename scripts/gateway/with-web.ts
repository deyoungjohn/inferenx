/** Runs the whole product on this computer: the website, and a Testnet gateway of its own. Ctrl-C stops both. */
import "../lib/wrap.js";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createPalette } from "../../packages/cli/dist/colors.js";
import { LocalGateway } from "./local.js";
import { describeHorizonFault, isHorizonFault } from "../lib/horizon.js";

const WEB = "http://localhost:5173";
const c = createPalette();
console.log(c.banner("=== Inferenx on this computer ==="));
const gateway = new LocalGateway({ network: "testnet", port: 8788, log: (line) => console.log(`  ${c.value(line)}`) });
let web: ReturnType<typeof spawn> | undefined;
let stopping = false;

async function stop(code = 0): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`\n  ${c.label("Stopping, and returning what is left ...")}`);
  web?.kill();
  await gateway.stop().catch((err: Error) => console.error(c.err(err.message)));
  process.exit(code);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());

try {
  await gateway.start();
  web = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--port", "5173", "--strictPort", "--logLevel", "warn"], {
    cwd: fileURLToPath(new URL("../../packages/web", import.meta.url)),
    env: { ...process.env, VITE_TESTNET_GATEWAY_URL: "http://localhost:8788", VITE_GATEWAY_URL: `${WEB}/gateway/mainnet` },
    stdio: ["ignore", "inherit", "inherit"],
  });
  web.on("exit", () => {
    if (stopping) return;
    console.error(c.err("The website stopped. Is another program using port 5173?"));
    void stop(1);
  });
  for (let i = 0; i < 60 && !stopping; i += 1) {
    if (await fetch(WEB).then((res) => res.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!stopping) {
    console.log(`
  ${c.okBold("Ready.")} Open ${c.value(`${WEB}/app/start`)} and press "Open a free channel".

    ${c.label("Testnet uses the gateway on this computer:")} ${c.value(gateway.url)}
    ${c.label("Mainnet uses our hosted gateway.")}

  ${c.label("Press Ctrl-C to stop.")}`);
  }
} catch (err) {
  console.error(c.err(isHorizonFault(err) ? describeHorizonFault(err) : err instanceof Error ? err.message : String(err)));
  await stop(1);
}
