/** Checks the Python client against the live gateway, on a channel that is opened and closed here. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { must, type Check } from "./adversarial/core.js";
import type { Live } from "./adversarial/live.js";
import { findPython } from "./python-env.js";
import { runSuite } from "./suite.js";

const python = findPython();
const SCRIPT = fileURLToPath(new URL("./python-client.py", import.meta.url));

const check = (id: string, title: string, name: string): Check<Live> => ({
  id,
  area: "Python",
  title,
  run: async (live) => {
    const channel = await live.main();
    const token = live.code.shared.encodeAgentToken({
      network: live.options.network,
      gatewayUrl: live.gatewayUrl,
      channelId: channel.id,
      assetCode: live.asset.code,
      commitmentSecret: channel.key.secret(),
    });
    return live.whenModelAnswers(async () => {
      const env = { ...process.env, INFERENX_AGENT_TOKEN: token, GATEWAY: live.gatewayUrl, GATEWAY_KEY: live.health.gatewayRecipientPublicKey, MODEL: live.model };
      delete (env as Record<string, unknown>).INFERENX_FUNDER_SECRET;
      const run = spawnSync(python.path, [SCRIPT, name], { env: { ...env, PYTHONPATH: python.packageDir }, encoding: "utf8", timeout: 240_000 });
      const last = run.stdout?.trim().split("\n").at(-1);
      if (!last?.startsWith("{")) throw new Error(run.stderr?.trim().split("\n").at(-1) || "the script printed nothing");
      const { ok, detail } = JSON.parse(last) as { ok: boolean; detail: string };
      must(ok, detail);
      return detail;
    });
  },
});

await runSuite("Inferenx: Python client", [
  check("Y01", "A plain request is paid for with an agent token", "plain"),
  check("Y02", "A streamed answer is paid for while it is written", "streaming"),
  check("Y03", "Several requests at once share one channel", "parallel"),
  check("Y04", "A request above its cost limit is refused", "limit"),
  check("Y05", "The channel's key never signs for another host", "other_host"),
  {
    id: "Y06",
    area: "Python",
    title: "The contract pays exactly what Python was billed",
    run: async (live) => {
      const channel = await live.main();
      const { billed } = await live.status(channel);
      must(billed > 0n, "nothing was billed");
      const closed = await live.close(channel);
      const { withdrawnUnits } = await live.onChain(channel, billed);
      must(withdrawnUnits - billed <= 1_000n && billed - withdrawnUnits <= 1_000n, `billed ${billed}, paid ${withdrawnUnits}`);
      return `billed ${billed} units, paid ${withdrawnUnits}, ${closed.explorerUrl}`;
    },
  },
]);
