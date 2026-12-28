/**
 * Pays real x402 and MPP servers on chain. The servers run here, but they are built with the official
 * packages, and on Testnet the public x402.org service checks and submits the x402 payments. On
 * Mainnet that service does not exist, so its official code runs here with an account of its own.
 */
import { spawn } from "node:child_process";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { Horizon, Keypair, Operation } from "@stellar/stellar-sdk";
import { x402Facilitator } from "@x402/core/facilitator";
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme as FacilitatorScheme } from "@x402/stellar/exact/facilitator";
import { ExactStellarScheme as ServerScheme } from "@x402/stellar/exact/server";
import { Hono } from "hono";
import { submitOperation } from "../lib/horizon.js";
import { must, type Check } from "./adversarial/core.js";
import type { Live } from "./adversarial/live.js";
import { extraFactories } from "../lib/own-stack.js";
import { runSuite } from "./suite.js";

/** 0.01 XLM */
const PRICE = 100_000n;
const caip = (live: Live) => (live.mainnet ? "stellar:pubnet" : "stellar:testnet") as "stellar:testnet";
const xlmContract = (live: Live) => live.assets.find((a) => a.code === "XLM")!.contractId;
const close = (server: { close: (done: () => void) => unknown }) => new Promise<void>((r) => void server.close(() => r()));

function horizon(live: Live) {
  const server = new Horizon.Server(`https://horizon${live.mainnet ? "" : "-testnet"}.stellar.org`);
  const submit = (source: Keypair, operation: ReturnType<typeof Operation.payment>) =>
    submitOperation(server, live.options.network, source, operation);
  /** Looks up what one transaction moved, so that no payment is taken on a server's word. */
  const received = async (hash: string, to: string, from: string) => {
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetch(`${server.serverURL.toString().replace(/\/$/, "")}/transactions/${hash}/operations`);
      if (res.ok) {
        const { _embedded } = (await res.json()) as {
          _embedded: { records: Array<{ asset_balance_changes?: Array<{ from: string; to: string; amount: string }> }> };
        };
        return _embedded.records
          .flatMap((r) => r.asset_balance_changes ?? [])
          .filter((ch) => ch.to === to && ch.from === from)
          .reduce((sum, ch) => sum + BigInt(Math.round(Number(ch.amount) * 1e7)), 0n);
      }
      if (attempt >= 10) throw new Error(`Horizon does not know transaction ${hash}`);
      await new Promise((r) => setTimeout(r, 2_000));
    }
  };
  return { submit, received };
}

async function withX402Server<T>(live: Live, runHere: boolean, use: (url: string) => Promise<T>): Promise<T> {
  let facilitator: FacilitatorClient;
  let returnMoney = async () => {};
  if (runHere) {
    const account = Keypair.random();
    const { submit } = horizon(live);
    await submit(live.funder, Operation.createAccount({ destination: account.publicKey(), startingBalance: "2" }));
    returnMoney = async () => void (await submit(account, Operation.accountMerge({ destination: live.funder.publicKey() })));
    const own = new x402Facilitator().register(
      caip(live),
      new FacilitatorScheme([createEd25519Signer(account.secret(), caip(live))], {
        rpcConfig: { url: live.mainnet ? "https://mainnet.sorobanrpc.com" : "https://soroban-testnet.stellar.org" },
        maxTransactionFeeStroops: 5_000_000,
        inclusionFeeStroops: 10_000,
      }),
    );
    facilitator = {
      verify: (payload, requirements) => own.verify(payload, requirements),
      settle: (payload, requirements) => own.settle(payload, requirements),
      getSupported: async () => own.getSupported() as never,
    };
  } else {
    facilitator = new HTTPFacilitatorClient({ url: "https://x402.org/facilitator" });
  }
  const app = new Hono();
  app.use(
    paymentMiddleware(
      {
        "GET /report": {
          accepts: [
            {
              scheme: "exact",
              network: caip(live),
              payTo: live.health.gatewayRecipientPublicKey,
              price: { asset: xlmContract(live), amount: PRICE.toString() },
            },
          ],
          description: "A paid report",
          mimeType: "application/json",
        },
      },
      new x402ResourceServer(facilitator).register(caip(live), new ServerScheme()),
    ),
  );
  app.get("/report", (ctx) => ctx.json({ report: "paid content" }));
  const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }) as Server;
  await new Promise<void>((r) => (server.listening ? r() : server.once("listening", r)));
  try {
    return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/report`);
  } finally {
    await close(server);
    await returnMoney();
  }
}

async function withMppServer<T>(live: Live, use: (url: string) => Promise<T>): Promise<T> {
  const program = fileURLToPath(new URL("./mpp-server/server.mjs", import.meta.url));
  const network = live.mainnet ? "pubnet" : "testnet";
  const server = spawn(process.execPath, [program, network, live.health.gatewayRecipientPublicKey, xlmContract(live)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let errors = "";
  server.stderr.on("data", (chunk: Buffer) => void (errors += chunk.toString()));
  try {
    const port = await new Promise<number>((resolve, reject) => {
      server.stdout.once("data", (chunk: Buffer) => resolve(Number(chunk.toString())));
      server.once("exit", () => reject(new Error(`The MPP server did not start: ${errors.slice(-300)}`)));
    });
    return await use(`http://127.0.0.1:${port}/report`);
  } finally {
    server.kill();
  }
}

const checkout = (live: Live, url: string, extra: Record<string, unknown> = {}) =>
  live.code.sdk.executeStellarCheckout({ url, network: live.options.network, funderKeypair: live.funder, ...extra });

async function mustHavePaid(live: Live, result: Awaited<ReturnType<typeof checkout>>): Promise<string> {
  must(result.paid && result.status === 200, `the server answered ${result.status}: ${result.body.slice(0, 200)}`);
  must(result.body.includes("paid content"), `no paid content: ${result.body.slice(0, 200)}`);
  const hash = result.txHash ?? String(result.paymentResponse?.transaction ?? "");
  must(/^[0-9a-f]{64}$/.test(hash), "no transaction hash was reported");
  const got = await horizon(live).received(hash, live.health.gatewayRecipientPublicKey, live.funder.publicKey());
  must(got === PRICE, `the seller received ${got} units instead of ${PRICE}`);
  return `0.01 XLM reached the seller, https://stellar.expert/explorer/${live.mainnet ? "public" : "testnet"}/tx/${hash}`;
}

const checks: Array<Check<Live>> = [
  {
    id: "P01",
    area: "Payments",
    title: "An x402 server is paid on chain and hands over its content",
    run: async (live) => {
      let note = "";
      if (!live.mainnet) {
        const first = await withX402Server(live, false, (url) => checkout(live, url)).catch((err: Error) => err);
        if (!(first instanceof Error) && first.status === 200) return `settled by x402.org: ${await mustHavePaid(live, first)}`;
        // Its own code decides whether our payment was wrong or the public service had a bad moment.
        const reason = first instanceof Error ? first.message : (first.paymentResponse?.errorReason ?? `status ${first.status}`);
        note = `x402.org did not settle it (${String(reason).slice(0, 120)}), so its official code ran here: `;
      }
      return note + (await withX402Server(live, true, async (url) => mustHavePaid(live, await checkout(live, url))));
    },
  },
  {
    id: "P02",
    area: "Payments",
    title: "An official MPP charge server is paid on chain and hands over its content",
    run: (live) => withMppServer(live, async (url) => mustHavePaid(live, await checkout(live, url))),
  },
  {
    id: "P03",
    area: "Payments",
    title: "A price above the buyer's limit is refused before anything is signed",
    run: (live) =>
      withMppServer(live, async (url) => {
        const error = await checkout(live, url, { maxAmountUnits: PRICE - 1n }).then(
          (r) => (r.paid ? undefined : r.body),
          (err: Error) => err.message,
        );
        must(error !== undefined, "it paid more than the limit");
        must(/limit|exceed|max/i.test(error), `it failed for another reason: ${error}`);
        return error;
      }),
  },
  {
    id: "P04",
    area: "Payments",
    title: "A dry run shows the price and pays nothing",
    run: (live) =>
      withMppServer(live, async (url) => {
        const r = await checkout(live, url, { dryRun: true });
        must(!r.paid && !r.txHash, "the dry run paid");
        const { challenge } = r;
        must(challenge && "amountUnits" in challenge && challenge.amountUnits === PRICE, "the price was not shown");
        return `${challenge.protocol}, ${challenge.amountUnits} units, nothing paid`;
      }),
  },
  {
    id: "P05",
    area: "Payments",
    title: "One checkout opens a channel, streams an answer, verifies the receipt and closes",
    run: async (live) =>
      live.whenModelAnswers(async () => {
        const r = await checkout(live, `${live.gatewayUrl}/v1/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model: live.model, stream: true, max_tokens: 400, messages: [{ role: "user", content: "Say hello." }] }),
          channelDepositUnits: live.depositUnits,
          assetCode: live.asset.code,
          autoClose: true,
          allowedFactories: extraFactories,
        });
        if (r.status !== 200) throw new Error(`upstream: ${r.status} ${r.body.slice(0, 200)}`);
        must(r.receiptVerified, "the receipt did not verify");
        must(r.closedChannelTxHash, "the channel was not closed");
        return `paid ${r.receipt?.costUnits} units, closed in ${r.closeExplorerUrl}`;
      }),
  },
];

await runSuite("Inferenx: x402 and MPP payments", checks);
