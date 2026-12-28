/**
 * Sells one report for 0.01 XLM. Started by ../payments.ts:
 * node server.mjs <testnet|pubnet> <recipient> <asset contract>
 */
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { Mppx, stellar } from "@stellar/mpp/charge/server";
import { Store } from "mppx/server";

const [network, recipient, currency] = process.argv.slice(2);
const mpp = Mppx.create({
  secretKey: randomBytes(32).toString("hex"),
  realm: "inferenx-verify",
  methods: [
    stellar.charge({
      recipient,
      currency,
      network: `stellar:${network}`,
      store: Store.memory(),
      ...(network === "pubnet" ? { rpcUrl: "https://mainnet.sorobanrpc.com" } : {}),
    }),
  ],
});
const server = createServer(async (req, res) => {
  try {
    const request = new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers: req.headers });
    const result = await mpp.charge({ amount: "0.01", description: "A paid report" })(request);
    const answer =
      result.status === 402 ? result.challenge : result.withReceipt(Response.json({ report: "paid content" }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(await answer.text());
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});
server.listen(0, "127.0.0.1", () => process.stdout.write(`${server.address().port}\n`));
