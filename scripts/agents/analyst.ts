/**
 * The Analyst writes a treasury briefing from live Stellar data. Its money sits in an agent wallet, a
 * contract that limits what it can do, and it pays for inference through the Inferenx MCP server.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Contract, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import {
  createSmartWalletViaFactory,
  fundSmartWallet,
  openChannelFromSmartWallet,
  probeSmartWalletPolicy,
} from "../../packages/sdk-client/dist/index.js";
import { c, DEPOSIT_UNITS, type Run, sleep, xlm } from "./run.js";

const MCP_SERVER = fileURLToPath(new URL("../../packages/mcp-server/dist/bin.js", import.meta.url));

/** Real numbers are on the public network, so both modes read them there. */
const HORIZON = "https://horizon.stellar.org";
const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const PAYMENTS = 100_000;
const MAX_STEPS = 16;
/** A model that wasted this many steps hands over to the next one in the list. */
const HAND_OVER_AFTER = 3;
/** More than the agent may spend, so that its limits are what stops it and not an empty wallet. */
const WALLET_UNITS = (DEPOSIT_UNITS * 5n) / 2n;

interface Facts {
  ledger?: number;
  feeStroops?: number;
  highFeeStroops?: number;
  price?: number;
}

async function horizon(path: string): Promise<any> {
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(HORIZON + path, { signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
    if (res?.ok) return res.json();
    if (attempt >= 4) throw new Error(`Horizon did not answer ${path}`);
    await sleep(2_000);
  }
}

/** What the agent can look up, in the order in which it makes sense. */
const SOURCES = {
  ledger: "the newest Stellar ledger",
  fees: "what recent transactions paid, in stroops (1 XLM = 10,000,000 stroops)",
  xlm_price: "the best bid for 1 XLM in USDC on the Stellar exchange",
  total_cost: `the fees of ${PAYMENTS} payments in XLM and in USDC, from the fee and the price above`,
} as const;
type Source = keyof typeof SOURCES;

/**
 * Reads the first JSON object of a reply. Small models put text or more objects around it, break lines
 * inside strings, or leave out the "args" level. None of that says anything about their work.
 */
export function parseAction(text: string): { tool: string; args: Record<string, unknown> } | null {
  let json = "";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const char of text.slice(Math.max(0, text.indexOf("{")))) {
    if (inString && char < " ") {
      json += JSON.stringify(char).slice(1, -1);
      continue;
    }
    json += char;
    if (escaped) escaped = false;
    else if (inString && char === "\\") escaped = true;
    else if (char === '"') inString = !inString;
    else if (!inString && char === "{") depth += 1;
    else if (!inString && char === "}" && (depth -= 1) === 0) break;
  }
  try {
    const { tool, args, ...rest } = JSON.parse(json) as { tool?: unknown; args?: unknown };
    if (typeof tool !== "string") return null;
    return { tool, args: args && typeof args === "object" ? (args as Record<string, unknown>) : typeof args === "string" ? { value: args } : rest };
  } catch {
    return null;
  }
}

/** The briefing in a reply: plain Markdown, or the text of a JSON object if the model still sends one. */
export function readBriefing(answer: string): string {
  const args = parseAction(answer)?.args ?? {};
  const text = Object.values(args).find((value): value is string => typeof value === "string" && value.length > 100) ?? answer;
  return text.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n?```$/, "$1").trim();
}

const totalCost = (feeStroops: number, price: number) => {
  const inXlm = (PAYMENTS * feeStroops) / 1e7;
  return { inXlm, inUsdc: inXlm * price };
};

/** The largest amount that the text tells the company to hold. */
export function recommendedXlm(markdown: string): number {
  const advice = markdown
    .replace(/[*_`]/g, "")
    // A heading or a label belongs to the line below it.
    .replace(/^(#+ .*|(?:\d+\. *)?[^\d\n]*:)\s*\n+/gm, "$1 ")
    .split(/\n|(?<=[.!?])\s+/)
    .filter((sentence) => /\b(hold|holding|keep|keeping|reserve|recommend\w*|maintain\w*)\b/i.test(sentence));
  return Math.max(0, ...advice.flatMap((s) => [...s.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*XLM/g)].map((m) => Number(m[1]!.replace(/,/g, "")))));
}

/** Compares the numbers in the briefing with the data that was served. Returns what is wrong. */
function review(markdown: string, facts: Facts): string[] {
  const { ledger, feeStroops, highFeeStroops, price } = facts;
  if (!ledger || !feeStroops || !highFeeStroops || !price) return ["The data is not complete."];
  const numbers = (markdown.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, "")));
  const has = (value: number, tolerance: number) => numbers.some((n) => Math.abs(n - value) <= value * tolerance);
  const { inXlm, inUsdc } = totalCost(feeStroops, price);
  const wrong: string[] = [];
  if (!has(ledger, 0)) wrong.push(`It must name the ledger it is based on (${ledger}).`);
  if (!has(price, 0.005)) wrong.push(`It must state the XLM price in USDC (${price}).`);
  if (!has(inXlm, 0.01)) wrong.push(`It must state the total fees in XLM (${inXlm}).`);
  if (!has(inUsdc, 0.02)) wrong.push(`It must state the total fees in USDC (${inUsdc.toFixed(4)}).`);
  const needed = totalCost(highFeeStroops, price).inXlm;
  const advised = recommendedXlm(markdown);
  if (advised < needed) {
    wrong.push(`It must recommend one amount to hold that also covers the high fee: at least ${needed} XLM, not ${advised || "nothing"}. Write it as "hold ... XLM".`);
  }
  const words = markdown.trim().split(/\s+/).length;
  if (words < 60) wrong.push(`It has ${words} words and needs at least 60. Explain what each number means and why you recommend that amount.`);
  return wrong;
}

export async function analyst(run: Run, out: string): Promise<void> {
  run.heading("2. The Analyst: writes a treasury briefing from live Stellar data");
  run.field("Goal", `state what ${PAYMENTS.toLocaleString("en")} payments cost right now, and what to hold for them`);
  run.field("Uses", "an agent wallet contract, and the Inferenx MCP server");

  // A wallet that limits the agent, whatever a model tells it to do.
  const agent = Keypair.random();
  const { walletContractId: wallet, explorerUrl } = await createSmartWalletViaFactory({
    net: run.rpc,
    walletFactoryContractId: run.walletFactory,
    submitterKeypair: run.owner,
    ownerPublicKey: run.owner.publicKey(),
    agentPublicKey: agent.publicKey(),
    dailyBudgetUnits: DEPOSIT_UNITS,
    maxTxAmountUnits: DEPOSIT_UNITS,
    approvedMerchants: [run.health.gatewayRecipientPublicKey],
    approvedFactories: [run.health.channelFactoryContract],
    approvedTokens: [run.asset.contractId],
  });
  run.rememberWallet(wallet);
  await fundSmartWallet({
    net: run.rpc,
    funderKeypair: run.owner,
    walletContractId: wallet,
    tokenContractId: run.asset.contractId,
    amountUnits: WALLET_UNITS,
  });
  run.prove("The owner gave the agent a wallet with limits", `${xlm(WALLET_UNITS)} inside, ${xlm(DEPOSIT_UNITS)} a day, for Inferenx only ${explorerUrl}`);

  const key = Keypair.random();
  const { channelId, explorerUrl: openUrl } = await openChannelFromSmartWallet({
    net: run.rpc,
    walletContractId: wallet,
    agentKeypair: agent,
    submitterKeypair: run.owner,
    factoryContractId: run.health.channelFactoryContract,
    assetContractId: run.asset.contractId,
    commitmentKeypair: key,
    recipientPublicKey: run.health.gatewayRecipientPublicKey,
    initialDepositUnits: DEPOSIT_UNITS,
    refundWaitingPeriodLedgers: run.health.minRefundWaitingPeriodLedgers,
  });
  run.rememberChannel({ id: channelId, commitmentSecret: key.secret() });
  await run.client.registerChannel({ channelId, commitmentKey: key.publicKey(), assetCode: run.asset.code });
  run.prove("The agent opened a channel from its wallet", openUrl);

  const mcp = new Client({ name: "inferenx-analyst", version: "1.0.0" });
  const inherited = Object.fromEntries(
    ["PATH", "HOME", "HTTPS_PROXY", "NODE_EXTRA_CA_CERTS", "NODE_USE_ENV_PROXY", "SystemRoot"].flatMap((k) =>
      process.env[k] ? [[k, process.env[k]!]] : [],
    ),
  );
  await mcp.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [MCP_SERVER],
      env: {
        ...inherited,
        CHAIN_NETWORK: run.options.network,
        INFERENX_GATEWAY_URL: run.gatewayUrl,
        INFERENX_CHANNEL_ID: channelId,
        INFERENX_COMMITMENT_SECRET: key.secret(),
      },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await mcp.callTool({ name, arguments: args }, undefined, { timeout: 180_000 })) as {
      isError?: boolean;
      content: Array<{ text?: string }>;
    };
    const text = result.content[0]?.text ?? "";
    if (result.isError) throw new Error(text);
    return JSON.parse(text) as Record<string, any>;
  };

  let billed = 0n;
  let answers = 0;
  const account = (receipt: Record<string, any> | null | undefined, verified: unknown) => {
    if (!receipt || verified !== true) throw new Error("A receipt was missing or did not verify.");
    billed += BigInt(receipt.costUnits);
    answers += 1;
  };

  try {
    const { tools } = await mcp.listTools();
    run.prove("The agent connected over MCP", `${tools.length} tools: ${tools.map((t: { name: string }) => t.name.replace("inferenx_", "")).join(", ")}`);

    const facts: Facts = {};
    /** Each source is read once, so that its number cannot change while the agent writes about it. */
    const served = new Map<Source, string>();
    const look: Record<Source, () => Promise<string>> = {
      ledger: async () => {
        const l = (await horizon("/ledgers?order=desc&limit=1"))._embedded.records[0];
        facts.ledger = Number(l.sequence);
        return `ledger ${l.sequence}, closed ${l.closed_at}, ${l.successful_transaction_count} transactions`;
      },
      fees: async () => {
        const f = await horizon("/fee_stats");
        facts.feeStroops = Number(f.fee_charged.p50);
        facts.highFeeStroops = Number(f.fee_charged.p95);
        return `typical fee (p50) ${f.fee_charged.p50} stroops, high fee (p95) ${f.fee_charged.p95} stroops, minimum ${f.last_ledger_base_fee} stroops`;
      },
      xlm_price: async () => {
        const b = await horizon(
          `/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=${USDC}&limit=1`,
        );
        facts.price = Number(b.bids[0].price);
        return `best bid ${b.bids[0].price} USDC per XLM`;
      },
      total_cost: async () => {
        if (!facts.feeStroops || !facts.highFeeStroops || !facts.price) return "It needs fees and xlm_price first.";
        const { inXlm, inUsdc } = totalCost(facts.feeStroops, facts.price);
        return `${PAYMENTS} payments x ${facts.feeStroops} stroops = ${inXlm} XLM = ${inUsdc.toFixed(4)} USDC. At the high fee: ${totalCost(facts.highFeeStroops, facts.price).inXlm} XLM`;
      },
    };
    const ask = (systemPrompt: string, prompt: string, first: number) =>
      run.withModel(async (model) => {
        const r = await call("inferenx_chat", { model, maxTokens: 4000, maxCostUnits: "2000000", systemPrompt, prompt });
        if (r.receipt) {
          account(r.receipt, r.receiptVerified);
          run.paid(BigInt(r.receipt.costUnits), `${r.receipt.promptTokens}+${r.receipt.completionTokens} tokens · receipt verified`);
        }
        if (!String(r.content).trim()) throw new Error("empty answer");
        return String(r.content);
      }, first);

    // Two kinds of steps, so that a small model does one thing at a time: look something up, then write.
    let briefing: string | undefined;
    let remarks = "";
    let wasted = 0;
    for (let step = 1; step <= MAX_STEPS && !briefing; step += 1) {
      const known = [...served].map(([name, value]) => `- ${name}: ${value}`).join("\n");
      const missing = (Object.keys(SOURCES) as Source[]).filter((name) => !served.has(name));
      const model = Math.floor(wasted / HAND_OVER_AFTER);

      if (missing.length > 0) {
        const answer = await ask(
          'You are a treasury analyst who collects data with tools. Reply with exactly one JSON object and nothing else: {"tool": "<name>"}',
          `Goal: find out what ${PAYMENTS.toLocaleString("en")} payments on Stellar cost.\n\nYou know:\n${known || "nothing yet"}\n\nTools you have not used yet:\n${missing.map((name) => `- ${name}: ${SOURCES[name]}`).join("\n")}\n\nYour next JSON object:`,
          model,
        );
        const wanted = parseAction(answer)?.tool ?? missing.find((name) => answer.trim().replace(/[`"'.]/g, "") === name);
        const source = missing.find((name) => name === wanted);
        if (!source) {
          wasted += 1;
          run.result(`That is not one of the tools it still needs. Asking again. The reply began with: ${answer.slice(0, 120)}`, false);
          continue;
        }
        run.act(source);
        const seen = await look[source]();
        const ready = !seen.startsWith("It needs");
        if (ready) served.set(source, seen);
        else wasted += 1;
        run.result(seen, ready);
        continue;
      }

      const draft = readBriefing(
        await ask(
          "You are a treasury analyst. Reply with the finished briefing in Markdown and nothing else. Use only the numbers you are given, and copy them exactly.",
          `Write a briefing for a company that will send ${PAYMENTS.toLocaleString("en")} payments on Stellar. Use 100 to 200 words, with a title.\n\nThe data:\n${known}\n\nInclude:\n1. the ledger number that the data is from\n2. the typical fee per payment, in stroops\n3. the price of XLM in USDC\n4. the total fees in XLM, and in USDC\n5. one amount of XLM that you recommend to hold, and why. It must also cover the total at the high fee${remarks}`,
          model,
        ),
      );
      run.act("publish");
      const wrong = review(draft, facts);
      if (wrong.length === 0) {
        briefing = draft;
        run.result("accepted: every number matches the data, and the amount to hold covers the high fee");
      } else {
        wasted += 1;
        run.result(`rejected by the reviewer: ${wrong.join(" ")}`, false);
        remarks = `\n\nYour last draft was rejected:\n"""\n${draft.slice(0, 2_500)}\n"""\nKeep what is good and change this:\n${wrong.map((w) => `- ${w}`).join("\n")}`;
      }
    }
    if (!briefing) throw new Error(`The Analyst did not finish its briefing in ${MAX_STEPS} steps.`);
    writeFileSync(join(out, "briefing.md"), `${briefing.trim()}\n`);
    run.says(briefing);
    run.prove("The Analyst reached its goal", "every number matches the live data, and the amount to hold covers a busy network");

    const imageModel = run.mainnet ? "recraft/recraft-v4.1-flash-v2" : "inferenx/pixel-canvas:free";
    run.act(`generate_image ${imageModel}`);
    const image = await run.client.generateImage({
      channelId,
      commitmentKeypair: key,
      model: imageModel,
      prompt: "Abstract cover for a treasury briefing: calm lines of light between small stars on a dark background, no text",
    });
    const data = image.data[0]?.b64_json;
    if (!data) throw new Error("The image was empty.");
    writeFileSync(join(out, "cover.png"), Buffer.from(data, "base64"));
    account(image.receipt as never, image.receiptVerified);
    run.paid(BigInt(image.receipt!.costUnits), "1 image · receipt verified");
    run.prove("The agent bought an image over the same channel", "cover.png");

    // The wallet decides, not the model: try what a hijacked agent would try. Nothing is submitted.
    run.act("a hijacked agent tries to steal from the wallet");
    const transfer = (to: string, units: bigint) =>
      new Contract(run.asset.contractId).call(
        "transfer",
        nativeToScVal(wallet, { type: "address" }),
        nativeToScVal(to, { type: "address" }),
        nativeToScVal(units, { type: "i128" }),
      );
    for (const [attempt, operation, expected] of [
      ["pay a stranger", transfer(run.owner.publicKey(), 1_000n), "MerchantNotApproved"],
      ["spend more than the limit", transfer(run.health.gatewayRecipientPublicKey, DEPOSIT_UNITS + 1n), "PerTxLimitExceeded"],
      ["raise its own budget", new Contract(wallet).call("set_daily_budget", nativeToScVal(DEPOSIT_UNITS * 100n, { type: "i128" })), "ActionNotAllowed"],
    ] as const) {
      const probe = await probeSmartWalletPolicy({
        net: run.rpc,
        walletContractId: wallet,
        signerKeypair: agent,
        submitterPublicKey: run.owner.publicKey(),
        operation,
      });
      if (probe.allowed || probe.errorName !== expected) {
        throw new Error(`The wallet should refuse to ${attempt} with ${expected}, but said ${probe.allowed ? "yes" : (probe.errorName ?? probe.rawError)}.`);
      }
      run.result(`${attempt}: refused by the contract (${expected})`);
    }
    run.prove("The wallet contract stopped a hijacked agent", "3 of 3 attempts refused");

    const status = await call("inferenx_channel_status");
    if (BigInt(status.billedUnits) !== billed) {
      throw new Error(`The gateway billed ${status.billedUnits} units, but the receipts add up to ${billed}.`);
    }
    run.act("inferenx_close_channel");
    const closed = await call("inferenx_close_channel");
    run.forgetChannel(channelId);
    const paid = await run.paidOnChain(channelId, billed);
    if (paid !== billed) throw new Error(`The contract paid ${paid} units, but the receipts add up to ${billed}.`);
    run.prove("The contract paid exactly what the receipts say", `${xlm(paid)} for ${answers} answers ${String(closed.explorerUrl ?? "")}`);
  } finally {
    await mcp.close();
  }

  const expected = WALLET_UNITS - billed;
  for (let i = 0; i < 8 && (await run.walletBalance(wallet)) !== expected; i += 1) await sleep(2_000);
  const back = await run.emptyWallet(wallet);
  if (back.units !== expected) throw new Error(`The wallet returned ${xlm(back.units)} instead of ${xlm(expected)}.`);
  run.prove("The owner took the unspent money back", `${xlm(back.units)} ${back.explorerUrl ?? ""}`);
}
