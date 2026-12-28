/**
 * Spends a few thousandths of a dollar on a live gateway to check payments end to end, then closes
 * the channel. Run from the repository root:
 *
 *   INFERENX_FUNDER_SECRET=S... pnpm exec tsx scripts/verify/channel.ts --mainnet
 *   pnpm exec tsx scripts/verify/channel.ts --testnet        # funds itself
 *
 * Options: --deposit 0.20   --asset USDC   --model openai/gpt-4o-mini   --no-sponsor
 * The funder needs the deposit in the chosen asset. Gas is sponsored on Mainnet by default.
 */
import "../lib/wrap.js";
import { isRpcFault, reportStop, RPC_NOTE } from "../lib/rpc-fault.js";
import { Keypair } from "@stellar/stellar-sdk";
import { createPalette, sanitizeTerminalText } from "../../packages/cli/src/colors.js";
import { CostLimitError, InferenxClient } from "../../packages/sdk-client/src/index.js";
import { formatBaseUnitsToDecimal, parseDecimalToUnits } from "../../packages/shared/src/index.js";

const c = createPalette();
const argv = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const mainnet = argv.includes("--mainnet");
if (mainnet === argv.includes("--testnet")) {
  console.error(c.err("Pass exactly one of --mainnet or --testnet."));
  process.exit(1);
}

const network = mainnet ? "mainnet" : "testnet";
const ownGateway = process.argv.indexOf("--gateway") + 1;
const gatewayUrl = ownGateway ? process.argv[ownGateway]! : mainnet
  ? "https://api.inferenx.incepture.dev"
  : "https://testnet-api.inferenx.incepture.dev";
const assetCode = (option("asset") ?? (mainnet ? "USDC" : "XLM")).toUpperCase();
const deposit = parseDecimalToUnits(option("deposit") ?? "0.20");
const model = option("model") ?? (mainnet ? "openai/gpt-4o-mini" : "nvidia/nemotron-3.5-super-vl:free");
const sponsored = mainnet && !argv.includes("--no-sponsor");

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
async function check(name: string, run: () => Promise<string>): Promise<void> {
  const started = Date.now();
  let ok = true;
  let rpcFault = false;
  let detail: string;
  try {
    detail = await run();
  } catch (err) {
    ok = false;
    detail = err instanceof Error ? err.message : String(err);
    rpcFault = await isRpcFault(detail);
    if (rpcFault) detail = `${RPC_NOTE} ${detail}`;
  }
  results.push({ name, ok, detail });
  const seconds = `(${((Date.now() - started) / 1000).toFixed(1)}s)`;
  // Errors can carry text from the network, so strip any terminal codes before colouring it.
  const shown = sanitizeTerminalText(detail)
    .split(/(https?:\/\/\S+)/)
    .map((part, i) => (i % 2 === 1 ? c.url(part) : ok ? part : c.warn(part)))
    .join("");
  console.log(`${ok ? c.okBold("PASS") : rpcFault ? c.warn("RPC ") : c.err("FAIL")}  ${c.value(name)} ${c.label(seconds)}: ${shown}`);
}
function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function loadFunder(): Promise<Keypair> {
  const secret = process.env.INFERENX_FUNDER_SECRET?.trim();
  if (secret) return Keypair.fromSecret(secret);
  if (mainnet) throw new Error("Set INFERENX_FUNDER_SECRET to a funded Mainnet key.");
  const funder = Keypair.random();
  const res = await fetch(`https://friendbot.stellar.org/?addr=${funder.publicKey()}`);
  if (!res.ok) throw new Error(`Friendbot failed (${res.status})`);
  return funder;
}

async function main(): Promise<void> {
  const funder = await loadFunder();
  const newClient = () => new InferenxClient({ gatewayUrl, network });
  const client = newClient();
  const health = (await client.getHealth()) as {
    channelFactoryContract: string;
    gatewayRecipientPublicKey: string;
    minRefundWaitingPeriodLedgers?: number;
  };
  const assets = (await client.listAssets()) as {
    data: Array<{ code: string; contractId: string; issuer?: string; enabled?: boolean }>;
  };
  const asset = assets.data.find((a) => a.code.toUpperCase() === assetCode && a.enabled !== false);
  if (!asset) throw new Error(`${assetCode} is not enabled on ${gatewayUrl}`);

  console.log(c.banner(`=== Inferenx Live Check (${network.toUpperCase()}) ===`));
  console.log(`${c.label("Gateway:")} ${c.url(gatewayUrl)}`);
  console.log(`${c.label("Funder: ")} ${c.id(funder.publicKey())}`);
  console.log(`${c.label("Deposit:")} ${c.value(`${formatBaseUnitsToDecimal(deposit)} ${asset.code}`)}`);
  console.log(`${c.label("Model:  ")} ${c.value(model)}`);
  const { channelId, commitmentKeypair, explorerUrl } = await client.openChannel({
    factoryContractId: health.channelFactoryContract,
    assetContractId: asset.contractId,
    assetCode: asset.code,
    assetIssuer: asset.issuer || undefined,
    funderKeypair: funder,
    recipientPublicKey: health.gatewayRecipientPublicKey,
    initialDepositUnits: deposit,
    refundWaitingPeriodLedgers: health.minRefundWaitingPeriodLedgers,
    sponsored,
  });
  console.log(`${c.label("Channel:")} ${c.ok(channelId)}`);
  console.log(`${c.label("Opened: ")} ${c.url(explorerUrl)}\n`);

  let deposited = deposit;
  let receiptTotal = 0n;
  let longCost = 0n;
  const essay = "Write a 600 word essay on payment channels.";
  const ask = async (from: InferenxClient, prompt: string, maxTokens: number, maxCostUnits?: bigint) => {
    const r = await from.chatCompletionsStream({
      channelId,
      commitmentKeypair,
      model,
      maxTokens,
      maxCostUnitsPerRequest: maxCostUnits,
      messages: [{ role: "user", content: prompt }],
      expectedGatewayPublicKey: health.gatewayRecipientPublicKey,
    });
    if (r.receipt) receiptTotal += BigInt(r.receipt.costUnits);
    expect(r.receiptVerified === true, "receipt did not verify");
    if (maxCostUnits === undefined) {
      expect(r.finishReason === "stop" || r.finishReason === "length", `finished with ${r.finishReason}`);
      expect(r.content.trim().length > 0, "empty answer");
    }
    return r;
  };
  const parallel = async (clients: InferenxClient[]) => {
    const settled = await Promise.allSettled(
      clients.map((from, i) => ask(from, `Name one use of payment channels in 10 words. #${i}`, 300 + 50 * i)),
    );
    const failed = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected");
    const summary = `${settled.length - failed.length} of ${settled.length} answered`;
    expect(failed.length === 0, `${summary}; ${failed.map((f) => String(f.reason?.message ?? f.reason)).join(" | ")}`);
    return summary;
  };

  try {
    // First, while no credit is signed, so anything signed or billed shows up.
    await check("cost limit too low is refused", async () => {
      const outcome = await ask(newClient(), "Explain payment channels in one sentence.", 300, 1n).then(
        () => "the request was answered",
        (err: unknown) => err,
      );
      expect(outcome instanceof CostLimitError, `not refused by the gateway: ${outcome}`);
      expect(outcome.notice.options.length > 0, "the refusal offers no options");
      const status = await client.getChannelStatus(channelId);
      expect(String(status.latestCommittedUnits) === "0", `signed ${status.latestCommittedUnits} units`);
      expect(String(status.billedUnits) === "0", `billed ${status.billedUnits} units`);
      return "nothing signed, nothing billed";
    });
    await check("single call with verified receipt", async () => {
      const r = await ask(client, "Explain payment channels in one sentence.", 300);
      return `cost ${r.receipt?.costUnits} units`;
    });
    await check("long answer with mid-stream payments", async () => {
      const r = await ask(client, essay, 2500);
      longCost = BigInt(r.receipt?.costUnits ?? 0);
      expect(r.checkpoints.length > 0, "no checkpoint was needed, so nothing was tested");
      return `${r.content.length} characters, ${r.checkpoints.length} checkpoints`;
    });
    await check("cost limit stops an answer and explains why", async () => {
      const limit = longCost / 4n;
      expect(limit > 0n, "the long answer has no cost to compare with");
      const r = await ask(client, essay, 2500, limit);
      const cost = BigInt(r.receipt?.costUnits ?? 0);
      expect(r.finishReason === "cost_limit", `finished with ${r.finishReason}`);
      expect(r.costLimit?.code === "COST_LIMIT_REACHED", `no explanation: ${JSON.stringify(r.costLimit)}`);
      expect(cost <= limit, `cost ${cost} units, above the limit of ${limit}`);
      return `cost ${cost} of ${limit} units; options: ${r.costLimit.options.map((o) => o.action).join(", ")}`;
    });
    await check("5 parallel calls, one signer", () => parallel(Array.from({ length: 5 }, () => client)));
    await check("5 parallel calls, separate signers", () => parallel(Array.from({ length: 5 }, newClient)));
    await check("metered fetch (AI SDK path)", async () => {
      const metered = newClient().createMeteredFetch({ channelId, commitmentKeypair, passthroughMpp: true });
      const res = await metered(`${gatewayUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: true,
          max_tokens: 2000,
          messages: [{ role: "user", content: "Write a 400 word essay on micropayments." }],
        }),
      });
      const text = await res.text();
      const reason = /"finish_reason":"(\w+)"/.exec(text)?.[1];
      const cost = /"costUnits":"(\d+)"/.exec(text)?.[1];
      expect(res.ok && (reason === "stop" || reason === "length"), `status ${res.status}, finished with ${reason}`);
      expect(cost !== undefined, "no receipt in the stream");
      receiptTotal += BigInt(cost);
      return `finished with ${reason}, cost ${cost} units`;
    });
    await check("top-up raises the deposit of an open channel", async () => {
      const amountUnits = deposit / 4n;
      const { explorerUrl: tx } = await client.topUpChannel({ channelId, funderKeypair: funder, amountUnits });
      deposited += amountUnits;
      let seen = 0n;
      for (let i = 0; i < 10 && seen !== deposited; i += 1) {
        if (i > 0) await new Promise((r) => setTimeout(r, 2_000));
        seen = BigInt(String((await client.getChannelStatus(channelId)).depositedUnits));
      }
      expect(seen === deposited, `the gateway sees ${seen} units, expected ${deposited}`);
      return `${formatBaseUnitsToDecimal(deposited)} ${asset.code}, ${tx}`;
    });
    await check("ledger matches receipts", async () => {
      const status = await client.getChannelStatus(channelId);
      const billed = BigInt(String(status.billedUnits));
      expect(billed === receiptTotal, `billed ${billed} units, receipts add up to ${receiptTotal}`);
      return `${billed} units billed`;
    });
  } finally {
    await check("close pays exactly what was billed", async () => {
      let closed: Record<string, unknown> | undefined;
      for (let attempt = 1; !closed; attempt += 1) {
        try {
          closed = await client.closeChannel(channelId, commitmentKeypair);
        } catch (err) {
          if (attempt >= 8 || !String(err).includes("STREAM_IN_FLIGHT")) throw err;
          await new Promise((r) => setTimeout(r, 20_000));
        }
      }
      const status = await client.getChannelStatus(channelId);
      const paid = BigInt(String(closed.finalWithdrawnUnits));
      expect(paid === BigInt(String(status.billedUnits)), `paid ${paid}, billed ${status.billedUnits}`);
      return `paid ${paid} units, refunded ${formatBaseUnitsToDecimal(deposited - paid)} ${asset.code}, ${closed.explorerUrl}`;
    });
  }

  const failed = results.filter((r) => !r.ok);
  const summary = `${results.length - failed.length} of ${results.length} checks passed.`;
  console.log(`\n${failed.length === 0 ? c.okBold(summary) : c.err(summary)}`);
  if (results.at(-1)?.ok === false) {
    console.log(
      c.warn(
        `Channel ${channelId} may still be open. Its funder can always recover the deposit with the CLI's dispute command.`,
      ),
    );
  }
  if (failed.length > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  await reportStop(sanitizeTerminalText(err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
});
