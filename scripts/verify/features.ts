/**
 * Uses what the README describes the way a user would: every CLI command as its own process, every
 * accepted asset, the official AI SDK, OpenAI and A2A clients, the agent plugin, and media input.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClientFactory } from "@a2a-js/sdk/client";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { streamText } from "ai";
import OpenAI from "openai";
import { createInferenxOpenAICompatibleOptions } from "../../packages/sdk-client/dist/ai-sdk.js";
import { horizonServer, submitOperation } from "../lib/horizon.js";
import { Inconclusive, must, REPO_ROOT, sleep, type Check } from "./adversarial/core.js";
import type { Live } from "./adversarial/live.js";
import { extraFactories, ownContracts, walletFactory } from "../lib/own-stack.js";
import { contractStorage } from "../lib/storage.js";
import { runSuite } from "./suite.js";

type Channel = Awaited<ReturnType<Live["main"]>>;
const BUSY = /UPSTREAM|upstream|provider|overloaded|ended early|empty answer|429|50[234]/;

/** Runs an installed command as a user would. The key is passed in the environment, never as text. */
async function command(live: Live, bin: "bin" | "stellar-checkout", args: string[], session = live.session): Promise<string> {
  const network = ["--network", live.options.network];
  const own = bin === "bin" ? ["--gateway", live.gatewayUrl, "--session", session] : [];
  return new Promise((resolve, reject) =>
    execFile(
      process.execPath,
      [join(REPO_ROOT, "packages/cli/dist", `${bin}.js`), ...args, ...network, ...own],
      {
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "", INFERENX_CONFIG_DIR: live.dir, INFERENX_FUNDER_SECRET: live.funder.secret(), INFERENX_OWNER_SECRET: live.funder.secret() },
        timeout: 420_000,
        maxBuffer: 1 << 24,
      },
      (err, stdout, stderr) => {
        const output = `${stdout}\n${stderr}`;
        if (err) reject(new Error(`${args.slice(0, 2).join(" ")}: ${output.trim().slice(-350)}`));
        else resolve(output);
      },
    ),
  );
}

/** The channel that `open` wrote to a session file, so that it is closed even if a check fails. */
function adopt(live: Live, session: string): Channel {
  const { channelId, commitmentSecret } = JSON.parse(readFileSync(session, "utf8")) as { channelId: string; commitmentSecret: string };
  return live.remember(channelId, Keypair.fromSecret(commitmentSecret) as never);
}

const deposit = (live: Live) => (live.mainnet ? "0.10" : "1");
const asked = (text: string, pattern: RegExp, what: string) => must(pattern.test(text), `${what}: ${text.trim().slice(-250)}`);

/** Little is on sale on Testnet, so buy no more than one deposit takes. */
const BUY = "0.12";

/** Sells what is left of an asset, so that the next person can buy it. */
async function giveBack(live: Live, asset: { code: string; issuer?: string }): Promise<void> {
  if (live.mainnet || !asset.issuer) return;
  const horizon = horizonServer("testnet");
  const { balances } = await horizon.loadAccount(live.funder.publicKey());
  const left = balances.find((b) => "asset_issuer" in b && b.asset_issuer === asset.issuer)?.balance ?? "0";
  if (!Number(left)) return;
  const token = new Asset(asset.code, asset.issuer);
  const { records } = await horizon.strictSendPaths(token, left, [Asset.native()]).call();
  const route = records.sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0];
  if (!route) return;
  await submitOperation(
    horizon,
    "testnet",
    live.funder as never,
    Operation.pathPaymentStrictSend({
      sendAsset: token,
      sendAmount: left,
      destination: live.funder.publicKey(),
      destAsset: Asset.native(),
      destMin: "0.0000001",
      path: route.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))),
    }) as never,
  );
}

/** Testnet accounts buy the other assets on the Stellar exchange with free XLM. */
async function acquire(live: Live, asset: { code: string; issuer?: string }): Promise<boolean> {
  if (!asset.issuer) return true;
  const horizon = horizonServer(live.mainnet ? "mainnet" : "testnet");
  if (!live.mainnet) {
    const token = new Asset(asset.code, asset.issuer);
    await submitOperation(horizon, "testnet", live.funder as never, Operation.changeTrust({ asset: token }) as never);
    const { records } = await horizon.strictReceivePaths([Asset.native()], token, BUY).call();
    const route = records.sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0];
    if (!route) return false;
    await submitOperation(
      horizon,
      "testnet",
      live.funder as never,
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: "5000",
        destination: live.funder.publicKey(),
        destAsset: token,
        destAmount: BUY,
        path: route.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))),
      }) as never,
    );
  }
  const { balances } = await horizon.loadAccount(live.funder.publicKey());
  const held = balances.find((b) => "asset_issuer" in b && b.asset_issuer === asset.issuer && b.asset_code.toUpperCase() === asset.code.toUpperCase());
  return Number(held?.balance ?? 0) >= 0.1;
}

/** A red square, 64 by 64, and two seconds of a 440 Hz tone. */
const RED_SQUARE =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsItw/dMZxQi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywLQTQDx3uY1cQAAAABJRU5ErkJggg==";
function tone(): string {
  const rate = 16_000;
  const samples = rate * 2;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) wav.writeInt16LE(Math.round(12_000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return wav.toString("base64");
}

/** Asks each model in turn. Wrong answers fail the check, and only if no model answers at all is it inconclusive. */
async function firstAnswer(live: Live, models: string[], content: unknown[], right = /\S/): Promise<{ model: string; text: string }> {
  const channel = await live.main();
  const problems: string[] = [];
  const wrong: string[] = [];
  for (const model of [...models, ...models]) {
    try {
      const r = await live.ask(channel, "", { model, maxTokens: 1500, messages: [{ role: "user", content }] });
      must(r.receiptVerified, "the receipt did not verify");
      const text = r.content.trim();
      if (right.test(text)) return { model, text };
      if (text) wrong.push(`${model}: "${text.slice(0, 80)}"`);
      else problems.push(`${model}: empty answer (finish reason: ${r.finishReason ?? "none"})`);
    } catch (err) {
      // The gateway reports a failing provider and bills nothing. Another model may still answer.
      if (!(err instanceof Error) || !(BUSY.test(err.message) || /upstream/i.test(err.message))) throw err;
      problems.push(`${model}: ${err.message.replace(/^Upstream stream error: /, "")}`);
    }
    await sleep(4_000);
  }
  must(wrong.length === 0, `no model gave the right answer: ${wrong.join("; ")}`);
  throw new Inconclusive(`no model answered: ${problems.join("; ").slice(0, 250)}`);
}

const checks: Array<Check<Live>> = [
  {
    id: "F01",
    area: "CLI",
    title: "The CLI lists models, opens a channel with sponsored gas, and shows its state",
    run: async (live) => {
      asked(await command(live, "bin", ["models", "--limit", "5"]), /\/[\w.-]+/, "models");
      asked(await command(live, "bin", ["image-models"]), /\/[\w.-]+/, "image-models");
      const opened = await command(live, "bin", ["open", "--deposit", deposit(live), "--asset", live.asset.code, "--sponsored"]);
      const channel = adopt(live, live.session);
      live.tools = channel;
      asked(await command(live, "bin", ["status"]), /OPEN/, "status");
      return `channel ${channel.id}, ${opened.match(/https:\/\/\S+\/tx\/\w+/)?.[0]}`;
    },
  },
  {
    id: "F02",
    area: "CLI",
    title: "`chat`, `image`, `topup`, `settle`, `register` and `close` work on that channel",
    run: async (live) => {
      const channel = live.tools;
      if (!channel) throw new Error("F01 did not open a channel.");
      await live.whenModelAnswers(async () => {
        asked(await command(live, "bin", ["chat", "Say hello.", "--model", live.model, "--max-tokens", "400"]), /verified=true|verified/i, "chat");
      });
      const picture = join(live.dir, "picture.png");
      const drawn = await command(live, "bin", ["image", "A small lighthouse", "--out", picture]);
      const size = readFileSync(picture).length;
      must(size > 100, "the image is empty");
      asked(drawn, /verified=true/, "image receipt");
      asked(await command(live, "bin", ["topup", "--amount", live.mainnet ? "0.02" : "0.5"]), /\/tx\/\w+/, "topup");
      const settle = await command(live, "bin", ["settle"]).catch((err: Error) => err.message);
      asked(settle, /threshold|\/tx\/\w+/i, "settle");
      asked(await command(live, "bin", ["register"]).catch((err: Error) => err.message), /already registered/, "register");
      const { billed } = await live.status(channel);
      const closed = await command(live, "bin", ["close"]);
      live.closed(channel);
      const { withdrawnUnits } = await live.onChain(channel, billed);
      must(withdrawnUnits === billed, `billed ${billed}, paid ${withdrawnUnits}`);
      return `image of ${size} bytes; billed ${billed} units, paid ${withdrawnUnits}, ${closed.match(/https:\/\/\S+\/tx\/\w+/)?.[0]}`;
    },
  },
  {
    id: "F03",
    area: "CLI",
    title: "`dispute --wait` takes the deposit back without the gateway",
    run: async (live) => {
      const session = join(live.dir, "dispute-session.json");
      await command(
        live,
        "bin",
        ["open", "--deposit", live.mainnet ? "0.05" : "1", "--asset", live.asset.code, "--wait-ledgers", "6", "--no-register"],
        session,
      );
      const { channelId } = JSON.parse(readFileSync(session, "utf8")) as { channelId: string };
      const output = await command(live, "bin", ["dispute", "--wait"], session);
      const links = output.match(/https:\/\/\S+\/tx\/\w+/g) ?? [];
      must(links.length >= 2, `expected a start and a refund: ${output.slice(-250)}`);
      return `channel ${channelId}, refunded in ${links.at(-1)}`;
    },
  },
  {
    id: "F04",
    area: "CLI",
    title: "An agent token lets another computer spend from a channel, without the owner's key",
    run: async (live) => {
      const channel = await live.main();
      const owner = join(live.dir, `${channel.id}.json`);
      const token = (await command(live, "bin", ["export-token"], owner)).match(/ifx_tok_v1\.[\w-]+/)?.[0];
      must(token, "no token was printed");
      const decoded = JSON.stringify(live.code.shared.decodeAgentToken(token));
      must(!decoded.includes(live.funder.secret()), "the token contains the owner's key");
      const other = join(live.dir, "other-computer.json");
      await command(live, "bin", ["import-token", token], other);
      const before = (await live.status(channel)).billed;
      await live.whenModelAnswers(() => command(live, "bin", ["chat", "Say hello.", "--model", live.model, "--max-tokens", "400"], other));
      const spent = (await live.status(channel)).billed - before;
      must(spent > 0n, "nothing was billed to the channel");
      return `the other computer spent ${spent} units`;
    },
  },
  {
    id: "F05",
    area: "CLI",
    title: "`wallet deploy`, `status`, `verify-limits` and `pause` manage an agent wallet",
    run: async (live) => {
      const amount = live.mainnet ? "0.10" : "2";
      const limits = live.mainnet ? ["--daily-budget", "0.05", "--max-tx", "0.03"] : ["--daily-budget", "1", "--max-tx", "0.5"];
      const deployed = await command(live, "bin", ["wallet", "deploy", "--asset", live.asset.code, ...limits, "--fund", amount, "--wallet-factory", walletFactory(live.options.network)]);
      const wallet = deployed.match(/\bC[A-Z2-7]{55}\b/)?.[0];
      must(wallet, `no wallet address: ${deployed.slice(-250)}`);
      must(existsSync(join(live.dir, "wallet.json")), "the wallet's key was not saved in INFERENX_CONFIG_DIR, so it may have replaced one of yours");
      const net = live.code.sdk.defaultRpcConfig(live.options.network, undefined, undefined, `${live.gatewayUrl}/v1/rpc`);
      try {
        asked(await command(live, "bin", ["wallet", "status", wallet]), /budget/i, "status");
        const probes = await command(live, "bin", ["wallet", "verify-limits", wallet]);
        const blocked = probes.match(/PASS \[BLOCKED\]/g)?.length ?? 0;
        must(blocked === 3, `blocked ${blocked} of 3: ${probes.slice(-300)}`);
        asked(await command(live, "bin", ["wallet", "pause", wallet]), /\/tx\/\w+|paused/i, "pause");
      } finally {
        // The owner can still take the money out of a paused wallet.
        for (let empty = 0, attempt = 0; empty < 2 && attempt < 10; attempt += 1) {
          const units = await live.code.sdk.getSmartWalletTokenBalance(net, wallet, live.asset.contractId).catch(() => -1n);
          if (units === 0n) empty += 1;
          else if (units > 0n) {
            await live.code.sdk
              .transferFromSmartWallet({
                net,
                walletContractId: wallet,
                signerKeypair: live.funder,
                submitterKeypair: live.funder,
                tokenContractId: live.asset.contractId,
                recipientAddress: live.funder.publicKey(),
                amountUnits: units,
              })
              .catch(() => undefined);
          }
          await sleep(2_000);
        }
      }
      return `wallet ${wallet}: 3 of 3 attacks blocked, paused, ${amount} ${live.asset.code} returned to its owner`;
    },
  },
  {
    id: "F06",
    area: "CLI",
    title: "`agent run` opens a new channel after the last one was closed, reads a project and writes a report",
    run: async (live) => {
      const workspace = join(live.dir, "workspace");
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, "limits.ts"), "export const DAILY_BUDGET = 250;\nexport const MAX_PAYMENT = 40;\n");
      const report = join(live.dir, "report.md");
      const output = await live.whenModelAnswers(() =>
        command(live, "bin", [
          "agent", "run", "Read limits.ts and state the value of DAILY_BUDGET.",
          "--workspace", workspace, "--out", report, "--deposit", deposit(live), "--asset", live.asset.code, "--model", live.model, "--max-steps", "4",
        ]),
      );
      const text = readFileSync(report, "utf8");
      must(text.includes("250"), `the report does not name the value: ${text.slice(0, 250)}`);
      return `report of ${text.split(/\s+/).length} words names the right value, ${output.match(/https:\/\/stellar\.expert\S+/g)?.at(-1) ?? "channel closed"}`;
    },
  },
  {
    id: "F07",
    area: "CLI",
    title: "`stellar inferenx checkout` pays for an answer with one command and closes the channel",
    run: async (live) => {
      const body = JSON.stringify({ model: live.model, stream: true, max_tokens: 400, messages: [{ role: "user", content: "Say hello." }] });
      const output = await live.whenModelAnswers(() =>
        command(live, "stellar-checkout", [`${live.gatewayUrl}/v1/chat/completions`, "-X", "POST", "-d", body, "--deposit", deposit(live), "--auto-close", ...extraFactories.flatMap((f) => ["--allow-factory", f])]),
      );
      const links = output.match(/https:\/\/\S+\/tx\/\w+/g) ?? [];
      must(links.length >= 2, `expected an open and a close: ${output.slice(-300)}`);
      return `opened, answered and closed in ${links.at(-1)}`;
    },
  },
  {
    id: "F08",
    area: "Gateway",
    title: "Accepted assets pay for an answer and are settled on chain",
    run: async (live) => {
      const seen: string[] = [];
      const missing: string[] = [];
      const main = live.asset;
      try {
        for (const asset of live.assets.filter((a) => a.enabled !== false)) {
          if (!(await acquire(live, asset))) {
            missing.push(asset.code);
            continue;
          }
          live.asset = asset as Live["asset"];
          // The hosted gateway sponsors 5 channels a minute.
          if (live.mainnet && seen.length > 0) await sleep(13_000);
          const channel = await live.openChannel(asset.issuer ? 1_000_000n : 10_000_000n);
          await live.whenModelAnswers(async () => {
            const r = await live.ask(channel, "Say hello.", { maxTokens: 400 });
            must(r.receiptVerified, `${asset.code}: the receipt did not verify`);
          });
          const { billed } = await live.status(channel);
          await live.close(channel);
          const { withdrawnUnits } = await live.onChain(channel, billed);
          must(billed > 0n && withdrawnUnits === billed, `${asset.code}: billed ${billed}, paid ${withdrawnUnits}`);
          seen.push(`${asset.code} ${billed} units`);
          await giveBack(live, asset).catch(() => undefined);
        }
      } finally {
        live.asset = main;
      }
      if (live.mainnet && missing.length) throw new Inconclusive(`paid in ${seen.join(", ")}. The funder holds less than 0.10 of ${missing.join(", ")}`);
      // XLM is free on Testnet and USDC is sold there. EURC comes only from Circle's faucet, which wants a person.
      if (missing.includes("USDC")) throw new Inconclusive(`paid in ${seen.join(", ")}. The Testnet exchange has too little USDC`);
      return `${seen.join(", ")}${missing.length ? `. Not tested here: ${missing.join(", ")}, which nobody sells on Testnet. Mainnet runs test it` : ""}`;
    },
  },
  {
    id: "F09",
    area: "SDK",
    title: "The official Vercel AI SDK and OpenAI SDK stream paid answers",
    run: async (live) => {
      const channel = await live.main();
      const options = createInferenxOpenAICompatibleOptions({
        gatewayUrl: live.gatewayUrl,
        network: live.options.network,
        channelId: channel.id,
        commitmentKeypair: channel.key.secret(),
        expectedGatewayPublicKey: live.health.gatewayRecipientPublicKey,
      });
      const before = (await live.status(channel)).billed;
      const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
      const vercel = await live.whenModelAnswers(async () => {
        const text = await streamText({ model: createOpenAICompatible(options)(live.model), prompt: "Write 60 words about tea.", maxOutputTokens: 1200, maxRetries: 0 }).text;
        if (!text.trim()) throw new Error("upstream: empty answer");
        return text;
      });
      const openai = await live.whenModelAnswers(async () => {
        const stream = await new OpenAI({ baseURL: options.baseURL, apiKey: options.apiKey, fetch: options.fetch, maxRetries: 0 }).chat.completions.create({
          model: live.model,
          stream: true,
          max_tokens: 1200,
          messages: [{ role: "user", content: "Write 60 words about coffee." }],
        });
        let text = "";
        for await (const part of stream) text += part.choices[0]?.delta?.content ?? "";
        if (!text.trim()) throw new Error("upstream: empty answer");
        return text;
      });
      must(!/mpp_/.test(vercel + openai), "a payment event reached the caller");
      return `AI SDK: ${words(vercel)} words, OpenAI SDK: ${words(openai)} words, ${(await live.status(channel)).billed - before} units`;
    },
  },
  {
    id: "F10",
    area: "SDK",
    title: "The agent plugin opens, chats, draws, reports and closes on its own",
    run: async (live) => {
      const plugin = live.code.plugin.createInferenxAgentPlugin({
        gatewayUrl: live.gatewayUrl,
        network: live.options.network,
        funderSecret: live.funder.secret(),
        commitmentSecret: undefined,
        allowedFactoryContracts: ownContracts && extraFactories,
        expectedGatewayPublicKey: live.health.gatewayRecipientPublicKey,
      });
      const use = async (name: string, args: Record<string, unknown> = {}) => {
        const tool = plugin.tools.find((t) => t.name === name);
        must(tool, `there is no ${name}`);
        return (await tool.execute(args)) as Record<string, any>;
      };
      const opened = await use("INFERENX_OPEN_CHANNEL", { deposit: deposit(live), asset: live.asset.code });
      try {
        await live.whenModelAnswers(async () => {
          const r = await use("INFERENX_CHAT", { prompt: "Say hello.", model: live.model, maxTokens: 400 });
          must(r.receiptVerified, "the receipt did not verify");
        });
        await use("INFERENX_GENERATE_IMAGE", { prompt: "A small lighthouse" });
        const second = await use("INFERENX_OPEN_CHANNEL", { deposit: deposit(live) }).then(() => "", (err: Error) => err.message);
        must(second.includes("limit"), "a second channel was opened, which a model must not be able to do");
        must(JSON.stringify(await use("INFERENX_CHANNEL_STATUS")).includes(opened.channelId), "status is about another channel");
      } finally {
        await use("INFERENX_CLOSE_CHANNEL");
      }
      const state = (await live.newClient().getChannelStatus(opened.channelId)) as { status: string; billedUnits: string };
      must(state.status === "CLOSED" && BigInt(state.billedUnits) > 0n, `the channel is ${state.status}`);
      return `channel ${opened.channelId}, ${state.billedUnits} units; a second channel was refused`;
    },
  },
  {
    id: "F11",
    area: "Gateway",
    title: "Google's official A2A client reads the agent card and gets an answer",
    run: async (live) => {
      const client = await new ClientFactory().createFromUrl(live.gatewayUrl);
      const reply = await client.sendMessage({
        message: { kind: "message", role: "user", messageId: crypto.randomUUID(), parts: [{ kind: "text", text: "What does openai/gpt-4o-mini cost?" }] },
      } as never);
      const text = JSON.stringify(reply);
      must(text.length > 50 && !/"error"/.test(text), text.slice(0, 250));
      must(text.includes("contextId"), "the reply has no contextId");
      return `reply of ${text.length} characters with a contextId`;
    },
  },
  {
    id: "F12",
    area: "Gateway",
    title: "The pages that agents discover the gateway by agree with the chain",
    run: async (live) => {
      const get = async (path: string) => (await live.fetch(live.gatewayUrl + path)).text();
      const [card, legacy, mpp, llms, stats] = await Promise.all(
        ["/.well-known/agent-card.json", "/.well-known/agent.json", "/.well-known/mpp.json", "/llms.txt", "/v1/stats"].map(get),
      );
      const factory = String(live.health.channelFactoryContract);
      for (const [name, text] of Object.entries({ card, legacy, mpp })) {
        must(JSON.parse(text!) && text!.includes(factory), `${name} does not name the channel factory`);
      }
      must(JSON.parse(mpp!).recipient === live.health.gatewayRecipientPublicKey, "mpp.json names another recipient");
      must(llms!.includes("/v1/chat/completions"), "llms.txt does not name the endpoint");
      JSON.parse(stats!);
      const code = live.mainnet ? "CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO" : "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
      must(factory === (ownContracts?.channelFactory ?? code), "the factory is not the one in the README");
      if (ownContracts) return "agent card, mpp.json, llms.txt and stats all match";
      // Stellar archives a contract when its storage is no longer paid for. Then no channel opens or closes.
      const net = live.code.sdk.defaultRpcConfig(live.options.network, undefined, undefined, `${live.gatewayUrl}/v1/rpc`);
      const storage = await live.code.rpc.withRpcFallback(net, "storage", (server) => contractStorage(server as never, live.options.network));
      const days = Math.floor(Math.min(...storage.map((e) => e.daysLeft)));
      must(days >= 2, `the storage of the contracts ${days < 0 ? "is archived" : `ends in ${days} days`}. Run: pnpm run contracts:renew${live.mainnet ? " --mainnet" : ""}`);
      return `agent card, mpp.json, llms.txt and stats all match; the contracts are paid for another ${days} days`;
    },
  },
  {
    id: "F13",
    area: "Gateway",
    title: "Models see images, and the answer is metered",
    run: async (live) => {
      const models = live.mainnet
        ? ["openai/gpt-4o-mini", "qwen/qwen3.8-omni-flash"]
        : // Nvidia's free models are listed with image input too, but answer every picture with 503.
          ["google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free"];
      const { model, text } = await firstAnswer(live, models, [
        { type: "text", text: "Which color fills this picture? Answer with one word." },
        { type: "image_url", image_url: { url: `data:image/png;base64,${RED_SQUARE}` } },
      ]);
      must(/red/i.test(text), `${model} saw "${text.slice(0, 80)}" in a red square`);
      return `${model}: "${text.slice(0, 60)}"`;
    },
  },
  {
    id: "F14",
    area: "Gateway",
    title: "Models hear audio, and the answer is metered",
    run: async (live) => {
      const models = live.mainnet ? ["openai/gpt-audio-mini", "qwen/qwen3.8-omni-flash", "xiaomi/mimo-v2.6-flash"] : ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"];
      // No mention of voices: some models refuse to say anything about who is speaking.
      const { model, text } = await firstAnswer(
        live,
        models,
        [
          { type: "text", text: "Which sound is in this recording: a steady beep, rain, applause or silence? Answer with one word." },
          { type: "input_audio", input_audio: { data: tone(), format: "wav" } },
        ],
        /\b(beep|tone|hum\b|sine)|electronic/i,
      );
      return `${model}: "${text.slice(0, 60)}"`;
    },
  },
  {
    id: "F15",
    area: "Gateway",
    title: "The shared channel pays exactly what all of these used",
    run: async (live) => {
      const channel = await live.main();
      const { billed } = await live.status(channel);
      const closed = await live.close(channel);
      const { withdrawnUnits } = await live.onChain(channel, billed);
      must(withdrawnUnits === billed, `billed ${billed}, paid ${withdrawnUnits}`);
      return `billed ${billed} units, paid ${withdrawnUnits}, ${closed.explorerUrl}`;
    },
  },
];

await runSuite("Inferenx: features", checks, 4);
