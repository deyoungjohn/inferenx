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
/** A model that is not done by then hands over to the next one in the list. */
const HAND_OVER_AFTER = 8;
/** More than the agent may spend, so that its limits are what stops it and not an empty wallet. */
const WALLET_UNITS = (DEPOSIT_UNITS * 5n) / 2n;

interface Facts {
  ledger?: number;
  feeStroops?: number;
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

/** Plain arithmetic only: numbers, + - * / and brackets. */
function calculate(input: string): string {
  const expression = input.replace(/(\d),(?=\d{3})/g, "$1");
  if (!/^[\d\s.+\-*/()eE]{1,200}$/.test(expression) || /[eE](?![-+]?\d)|\*\*|\/\//.test(expression)) {
    return "Only numbers and + - * / ( ) are allowed.";
  }
  try {
    const value = Number(new Function(`"use strict"; return (${expression});`)());
    return Number.isFinite(value) ? String(value) : "That has no finite result.";
  } catch {
    return "That expression is not valid.";
  }
}

const TOOLS = `ledger        {}                     the newest Stellar ledger
fees          {}                     what recent transactions paid, in stroops (1 XLM = 10,000,000 stroops)
xlm_price     {}                     the best bid for 1 XLM in USDC on the Stellar exchange
calculate     {"expression": "..."}  arithmetic with + - * / ( )
publish       {"markdown": "..."}    hand in the finished briefing`;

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

/** The named argument, or the only text there is if the model gave it another name. */
const textArgument = (args: Record<string, unknown>, name: string) =>
  String(args[name] ?? Object.values(args).find((value) => typeof value === "string") ?? "");

/** Compares the numbers in the briefing with the data that was served. Returns what is wrong. */
function review(markdown: string, facts: Facts): string[] {
  const { ledger, feeStroops, price } = facts;
  if (!ledger || !feeStroops || !price) return ["Fetch ledger, fees and xlm_price first."];
  const numbers = (markdown.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, "")));
  const has = (value: number, tolerance: number) => numbers.some((n) => Math.abs(n - value) <= value * tolerance);
  const costXlm = (PAYMENTS * feeStroops) / 1e7;
  const wrong: string[] = [];
  if (!has(ledger, 0)) wrong.push(`It must name the ledger it is based on (${ledger}).`);
  if (!has(price, 0.005)) wrong.push(`It must state the XLM price in USDC (${price}).`);
  if (!has(costXlm, 0.01)) wrong.push(`The fees for ${PAYMENTS} payments in XLM are missing or wrong. Formula: ${PAYMENTS} * fee / 10000000.`);
  if (!has(costXlm * price, 0.02)) wrong.push("The same fees in USDC are missing or wrong. Formula: XLM amount * price. Give at least 4 decimals.");
  const words = markdown.trim().split(/\s+/).length;
  if (words < 60) wrong.push(`It has ${words} words and needs at least 80. Explain what each number means and why you recommend that amount.`);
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
    const log: string[] = [];
    /** Each source is read once, so that its number cannot change while the agent writes about it. */
    const served = new Map<string, string>();
    let briefing: string | undefined;
    for (let step = 1; step <= MAX_STEPS && !briefing; step += 1) {
      const answer = await run.withModel(async (model) => {
        const r = await call("inferenx_chat", {
          model,
          maxTokens: 4000,
          maxCostUnits: "2000000",
          systemPrompt: `You are a treasury analyst who uses tools. Reply with exactly one JSON object and nothing else: {"tool": "<name>", "args": {...}}\n\nTools:\n${TOOLS}\n\nNever invent a number. Fetch the data, calculate, then publish.`,
          prompt: `Task: write a briefing of 80 to 200 words in Markdown, with a title, for a company that will send ${PAYMENTS.toLocaleString("en")} payments on Stellar. State the ledger number the data is from, the typical (p50) fee per payment in stroops, the XLM price in USDC, the total fees in XLM and in USDC (4 decimals), and recommend how much XLM to hold.\n\nWhat you did so far:\n${log.join("\n") || "nothing yet"}\n\nYour next JSON object:`,
        });
        if (r.receipt) {
          account(r.receipt, r.receiptVerified);
          run.paid(BigInt(r.receipt.costUnits), `${r.receipt.promptTokens}+${r.receipt.completionTokens} tokens · receipt verified`);
        }
        if (!String(r.content).trim()) throw new Error("empty answer");
        return String(r.content);
      }, step > HAND_OVER_AFTER ? 1 : 0);
      const action = parseAction(answer);
      if (!action) {
        log.push("- Your last reply was not one valid JSON object. Escape line breaks in strings as \\n.");
        run.result(`The reply was not valid JSON. Asking again. It began with: ${answer.slice(0, 120)}`, false);
        continue;
      }
      let seen = served.get(action.tool);
      const expression = action.tool === "calculate" ? textArgument(action.args, "expression") : "";
      if (seen === undefined) switch (action.tool) {
        case "ledger": {
          const l = (await horizon("/ledgers?order=desc&limit=1"))._embedded.records[0];
          facts.ledger = Number(l.sequence);
          seen = `ledger ${l.sequence}, closed ${l.closed_at}, ${l.successful_transaction_count} transactions`;
          break;
        }
        case "fees": {
          const f = await horizon("/fee_stats");
          facts.feeStroops = Number(f.fee_charged.p50);
          seen = `p50 ${f.fee_charged.p50} stroops, p95 ${f.fee_charged.p95} stroops, minimum ${f.last_ledger_base_fee} stroops`;
          break;
        }
        case "xlm_price": {
          const b = await horizon(
            `/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=${USDC}&limit=1`,
          );
          facts.price = Number(b.bids[0].price);
          seen = `best bid ${b.bids[0].price} USDC per XLM`;
          break;
        }
        case "calculate":
          seen = calculate(expression);
          break;
        case "publish": {
          const markdown = textArgument(action.args, "markdown");
          const wrong = review(markdown, facts);
          if (wrong.length === 0) briefing = markdown;
          seen = wrong.length ? `rejected by the reviewer: ${wrong.join(" ")}` : "accepted: every number matches the data";
          // Without its own draft, a model writes the same one again.
          if (wrong.length) log.push(`- Your draft was:\n"""\n${markdown.slice(0, 2_500)}\n"""\nKeep what is good, change what the reviewer asks for, and publish it again.`);
          break;
        }
        default:
          seen = "there is no such tool";
      }
      if (["ledger", "fees", "xlm_price"].includes(action.tool)) served.set(action.tool, seen);
      const shown = `${action.tool} ${expression}`.trim();
      run.act(shown);
      run.result(seen, !/^(rejected|there is no|Only|That)/.test(seen));
      log.push(`- ${shown} -> ${seen}`);
    }
    if (!briefing) throw new Error(`The Analyst did not finish its briefing in ${MAX_STEPS} steps.`);
    writeFileSync(join(out, "briefing.md"), `${briefing.trim()}\n`);
    run.says(briefing);
    run.prove("The Analyst reached its goal", "every number in the briefing matches the live data");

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
