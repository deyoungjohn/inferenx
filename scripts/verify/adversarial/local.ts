/**
 * Checks that need a misbehaving gateway, model, RPC node or network, which nobody should cause on
 * a live service. Each one runs the real gateway, SDK, CLI or MCP server in this process. Only the
 * chain and the model are simulated, and the chain verifies every signature before it pays.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { cli, Inconclusive, Keypair, must, setEnv, setTerminal, sleep, stellar, type Check, type Code, Violation } from "./core.js";

const { Account, Contract, nativeToScVal, SorobanDataBuilder, TransactionBuilder, xdr } = stellar;

const CHANNEL_ID = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC_ID = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
/** The factory of our Testnet channels. */
const FACTORY_ID = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
const GATEWAY = "http://gateway.local";
const CHAT = "/v1/chat/completions";
const MODEL = "openai/gpt-4o-mini";
const EXPENSIVE = "anthropic/claude-sonnet-4";
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i} `);
const hex = (signature: Uint8Array) => Buffer.from(signature).toString("hex");
const sign = (units: bigint | number | string, key: Keypair) =>
  hex(key.sign(Buffer.from(`${CHANNEL_ID}:${units}`)));

interface LocalOptions {
  /** Pieces of text the model writes. */
  tokens?: string[];
  /** Prompt tokens the model reports, whatever the gateway estimated. */
  promptTokens?: number;
  delayMs?: number;
  /** Network delay per request, to bring out races. */
  latencyMs?: number;
  env?: Record<string, string>;
  onModelRequest?: (request: any) => void;
  modelFails?: boolean;
  /** What OpenRouter streams, in place of the simulated model. */
  openRouter?: string;
  openRouterStatus?: number;
  drain?: unknown;
  /** How long the gateway waits for a checkpoint to be paid. */
  checkpointDeadlineMs?: number;
  /** Stands in for OpenRouter's side of the connection, which ends when the gateway hangs up. */
  openRouterFetch?: typeof fetch;
  /** The model list of OpenRouter, in place of our built-in one. */
  openRouterModels?: unknown[];
}

/** A real gateway in this process with one open channel of 5 XLM. */
async function local(code: Code, options: LocalOptions = {}) {
  const { gateway: G, sdk } = code;
  const gatewayKey = Keypair.random();
  const key = Keypair.random();
  const onChain = { withdrawn: 0n, closeLedger: null as number | null, closed: false, rpcDown: false };
  const paid: bigint[] = [];
  const pay = async (_id: string, units: bigint, signature: string) => {
    if (signature !== sign(units, key)) throw new Error("contract: invalid signature");
    paid.push(units);
    onChain.withdrawn = units;
    return { txHash: "a".repeat(64), explorerUrl: "https://example.org/tx" };
  };
  const rpc = () => {
    if (!onChain.rpcDown) return;
    // What the gateway's own RPC client throws; older versions passed the raw error on.
    const cause = new Error("fetch failed: ECONNREFUSED");
    throw G.ChainUnavailableError ? new G.ChainUnavailableError(cause) : cause;
  };
  const chain = {
    getOnChainState: async () => {
      rpc();
      return {
        from: Keypair.random().publicKey(),
        to: gatewayKey.publicKey(),
        token: ASSET_ID,
        depositedUnits: 50_000_000n,
        withdrawnUnits: onChain.withdrawn,
        balanceUnits: 50_000_000n - onChain.withdrawn,
        refundWaitingPeriodLedgers: 10,
        closeEffectiveAtLedger: onChain.closeLedger,
      };
    },
    findDisputedChannels: async (ids: string[]) => (onChain.closeLedger === null ? [] : ids),
    verifyCommitment: async (_id: string, _key: string, units: bigint, signature: string) => {
      rpc();
      if (options.latencyMs) await sleep(options.latencyMs);
      // A closed channel contract accepts no signature at all.
      const valid = !onChain.closed && signature === sign(units, key);
      return { valid, closeEffectiveAtLedger: onChain.closeLedger };
    },
    settleChannel: pay,
    closeChannel: async (id: string, units: bigint, signature: string) => {
      const tx = await pay(id, units, signature);
      onChain.closed = true;
      return tx;
    },
  };
  const upstream =
    options.openRouter === undefined && !options.openRouterFetch
      ? new G.MockUpstreamProvider({
          chunkDelayMs: options.delayMs ?? 0,
          promptTokens: options.promptTokens ?? 20,
          tokens: options.tokens ?? words(400),
        })
      : new G.OpenRouterUpstreamProvider("key", "https://openrouter.example", options.openRouterFetch ?? (async () => new Response(options.openRouter, { status: options.openRouterStatus ?? 200 })));
  const answer = upstream.streamChatCompletion.bind(upstream);
  upstream.streamChatCompletion = async function* (request, signal) {
    options.onModelRequest?.(request);
    if (options.modelFails) throw new Error("OpenRouter upstream error (500): internal detail");
    yield* answer(request, signal);
  };
  const config = G.loadGatewayConfig({
    NODE_ENV: "development",
    CHAIN_NETWORK: "testnet",
    GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKey.publicKey(),
    GATEWAY_SIGNER_SECRET_KEY: gatewayKey.secret(),
    UPSTREAM_PROVIDER: "mock",
    RATE_LIMIT_MAX_PER_MINUTE: "100000",
    ...options.env,
  });
  const store = new G.InMemoryChannelStore();
  const app = G.createGatewayApp({
    config,
    store,
    chain: chain as never,
    receiptSigner: gatewayKey,
    upstream,
    drain: options.drain as never,
    ...(options.checkpointDeadlineMs ? { metering: { checkpointDeadlineMs: options.checkpointDeadlineMs } } : {}),
    ...(options.openRouterModels
      ? { modelCatalog: new G.ModelCatalog({ enableLiveOpenRouter: true, fetchImpl: async () => Response.json({ data: options.openRouterModels }) }) }
      : {}),
  });
  const request = async (path: string, init?: RequestInit) => {
    if (options.latencyMs) await sleep(options.latencyMs * (0.5 + Math.random()));
    return app.request(path, init);
  };
  const sent: Array<{ path: string; init?: RequestInit }> = [];
  const newClient = (overrides: Record<string, unknown> = {}) =>
    new sdk.InferenxClient({
      gatewayUrl: GATEWAY,
      network: "testnet",
      commitmentSigner: async (_id, units, kp) => sign(units, kp as Keypair),
      fetchImpl: async (url, init) => {
        const path = String(url).replace(GATEWAY, "");
        sent.push({ path, init });
        return request(path, init);
      },
      ...overrides,
    });
  const client = newClient();
  await client.registerChannel({
    channelId: CHANNEL_ID,
    commitmentKey: key.publicKey(),
    assetCode: "XLM",
  });
  const channel = { channelId: CHANNEL_ID, commitmentKeypair: key };
  const signed = (path: string, body?: string, extra: Record<string, unknown> = {}) => ({
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-inferenx-channel-id": CHANNEL_ID,
      ...code.shared.signChannelAuthHeaders({
        method: "POST",
        path,
        channelId: CHANNEL_ID,
        commitmentKeypair: key,
        body,
        ...extra,
      }),
    } as Record<string, string>,
  });
  const status = async () => {
    const s = (await client.getChannelStatus(CHANNEL_ID)) as Record<string, unknown>;
    return {
      billed: BigInt(String(s.billedUnits)),
      signed: BigInt(String(s.latestCommittedUnits)),
      status: String(s.status),
    };
  };
  const commit = async (...amounts: Array<bigint | number>) => {
    for (const units of amounts) {
      await store.compareAndSwapCommitment(CHANNEL_ID, BigInt(units), sign(units, key));
    }
  };
  const mcp = async (tool: string, body: Record<string, unknown>, args: Record<string, unknown> = {}) => {
    const canonical = JSON.stringify(body);
    const auth = signed(`/mcp/${tool}`, canonical).headers;
    const params = {
      name: tool,
      arguments: {
        ...body,
        ...args,
        authTimestamp: auth["x-inferenx-auth-ts"],
        authSignatureHex: auth["x-inferenx-auth-sig"],
      },
    };
    const send = async () => {
      const res = await app.request("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
      });
      const { result, error } = (await res.json()) as any;
      return {
        isError: Boolean(error ?? result?.isError),
        text: String(error?.message ?? result?.content?.[0]?.text ?? ""),
        data: result?.structuredContent as Record<string, any> | undefined,
      };
    };
    return { ...(await send()), sendAgain: send };
  };
  const ask = (prompt = "hi", extra: Record<string, unknown> = {}, from = client) =>
    from.chatCompletionsStream({
      ...channel,
      model: MODEL,
      maxTokens: 500,
      messages: [{ role: "user", content: prompt }],
      ...extra,
    });
  return {
    app, store, chain, config, onChain, paid, client, newClient, channel, key, signed, status, commit, mcp, ask, sent,
    bill: (units: bigint | number) => store.recordBilledUsage(CHANNEL_ID, BigInt(units), 1, 1),
  };
}

/** An SDK client talking to a scripted, possibly dishonest, gateway. */
function scripted(
  code: Code,
  reply: (path: string, body: any) => Response | Promise<Response>,
): { client: InstanceType<Code["sdk"]["InferenxClient"]>; key: Keypair } {
  return {
    key: Keypair.random(),
    client: new code.sdk.InferenxClient({
      gatewayUrl: "http://gateway.local",
      network: "testnet",
      commitmentSigner: async (_id, units, kp) => sign(units, kp as Keypair),
      fetchImpl: async (url, init) =>
        reply(new URL(String(url)).pathname, init?.body ? JSON.parse(String(init.body)) : {}),
    }),
  };
}

/** Runs `inferenx chat` with a client that returns the given pieces of text. */
async function cliChat(code: Code, pieces: string[], env: Record<string, string | undefined> = {}) {
  const client = {
    getHealth: async () => ({}),
    chatCompletionsStream: async (params: any) => {
      for (const piece of pieces) params.onToken?.(piece);
      return { costLimit: null, receipt: null, finishReason: "stop", checkpoints: [], content: "" };
    },
  };
  return cli(
    code,
    ["chat", "hi", "--channel", CHANNEL_ID, "--commitment-secret", Keypair.random().secret()],
    client,
    env,
  );
}

/** Connects a real MCP client to the local MCP server. */
async function mcpSession(code: Code, client?: unknown, knowsChannel = true) {
  const { server } = code.mcp.createInferenxMcpServer({
    network: "testnet",
    client: client as never,
    ...(knowsChannel ? { defaultChannelId: CHANNEL_ID, defaultCommitmentSecret: Keypair.random().secret() } : {}),
  });
  const [here, there] = code.mcpMemory.InMemoryTransport.createLinkedPair();
  const mcp = new code.mcpClient.Client({ name: "adversarial-verification", version: "1.0.0" });
  await Promise.all([server.connect(there), mcp.connect(here)]);
  return mcp;
}

/** The local MCP server with a key that pays, and a chain that records where money goes. */
async function mcpTreasury(code: Code, health: Record<string, unknown> = {}) {
  const moved: Array<{ to: string; units: bigint; params: any }> = [];
  let opened = 0;
  const client = {
    getHealth: async () => ({ channelFactoryContract: FACTORY_ID, defaultAssetContract: ASSET_ID, gatewayRecipientPublicKey: Keypair.random().publicKey(), ...health }),
    openChannel: async (params: any) => {
      const channelId = stellar.StrKey.encodeContract(Buffer.alloc(32, (opened += 1)));
      moved.push({ to: params.factoryContractId, units: params.initialDepositUnits, params });
      const result = { channelId, txHash: "a".repeat(64), explorerUrl: "https://example.org", contractUrl: "https://example.org" };
      await params.onOpened?.({ ...result, commitmentKeypair: params.commitmentKeypair });
      return result;
    },
    topUpChannel: async (params: any) => {
      moved.push({ to: params.channelId, units: params.amountUnits, params });
      return { txHash: "b".repeat(64), explorerUrl: "https://example.org" };
    },
    getChannelStatus: async () => ({ status: "OPEN", depositedUnits: "10000000", token: ASSET_ID }),
    closeChannel: async () => ({ ok: true }),
  };
  const restore = setEnv({
    INFERENX_FUNDER_SECRET: Keypair.random().secret(),
    INFERENX_RECOVERY_DIR: mkdtempSync(join(tmpdir(), "ifx-mcp-")),
    INFERENX_CHANNEL_ID: undefined, INFERENX_COMMITMENT_SECRET: undefined, CHANNEL_FACTORY_CONTRACT: undefined,
    INFERENX_MAX_DEPOSIT_UNITS: undefined, INFERENX_MAX_OPEN_CHANNELS: undefined,
  });
  const mcp = await mcpSession(code, client, false);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await mcp.callTool({ name, arguments: args }).catch((err: Error) => ({ isError: true, content: [{ text: err.message }] }))) as any;
    return { failed: Boolean(r.isError), text: String(r.content?.[0]?.text ?? "") };
  };
  return { call, moved, restore };
}

const errorCode = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "no error code";

async function parallel(code: Code, shared: boolean, metered: boolean, model: string) {
  const h = await local(code, { delayMs: 1, latencyMs: 40, tokens: words(400) });
  const one = async (index: number) => {
    const client = shared ? h.client : h.newClient();
    const max = 300 + 100 * index;
    if (!metered) {
      return (await h.ask("same question", { model, maxTokens: max }, client)).finishReason;
    }
    const res = await client.createMeteredFetch(h.channel)(`${GATEWAY}${CHAT}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: true,
        max_tokens: max,
        messages: [{ role: "user", content: "same question" }],
      }),
    });
    return /"finish_reason":"(\w+)"/.exec(await res.text())?.[1] ?? `status ${res.status}`;
  };
  const all = await Promise.all(
    [0, 1, 2, 3, 4].map((i) => one(i).catch((err: Error) => `failed: ${err.message.slice(0, 80)}`)),
  );
  return all.filter((r) => r !== "stop" && r !== "length");
}

/** Answers JSON-RPC like a set of Stellar nodes. A node that is not listed has an internal fault. */
async function withNodes<T>(healthy: Record<string, (method: string) => unknown>, run: (asked: string[]) => Promise<T>): Promise<T> {
  const asked: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const { id, method } = (await request.json()) as { id: unknown; method: string };
    const { host } = new URL(request.url);
    asked.push(host);
    const answer = healthy[host];
    return Response.json({ jsonrpc: "2.0", id, ...(answer ? { result: answer(method) } : { error: { code: -32603, message: "could not load the ledger" } }) });
  }) as typeof fetch;
  try {
    return await run(asked);
  } finally {
    globalThis.fetch = realFetch;
  }
}

/** Runs the script of the PR review action on a small repository, with a stand-in for npx. */
function runReviewAction(code: Code, env: Record<string, string> = {}): { output: string; ranIn: string; githubToken: string; checkout: string; log: string } {
  const action = readFileSync(join(code.root, ".github/actions/inferenx-run/action.yml"), "utf8");
  const step = action.split(/\n {4}- name: /).find((s) => s.includes("npx -y"));
  const script = /\n {6}run: \|\n([\s\S]*)$/.exec(step ?? "")?.[1]?.replace(/^ {8}/gm, "");
  must(script, "the action has no script");
  const dir = mkdtempSync(join(tmpdir(), "ifx-pr-"));
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "init.defaultBranch=main", ...args], {
      cwd,
      stdio: "ignore",
    });
  const work = join(dir, "work");
  mkdirSync(work);
  const commit = (file: string, text: string) => {
    writeFileSync(join(work, file), text);
    git(work, "add", ".");
    git(work, "commit", "-m", file);
  };
  git(work, "init");
  commit("a.js", "export const add = (a, b) => a + b;\n");
  git(work, "checkout", "-b", "pr");
  commit("a.js", "export const add = (a, b) => a - b;\n");
  git(work, "checkout", "main");
  commit("b.js", "unrelated\n");
  git(dir, "clone", "--branch", "pr", `file://${work}`, "checkout");
  // Stands in for the CLI: shows the prompt that would have been sent.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "npx"), `#!/usr/bin/env bash\npwd > "${dir}/ran-in"\nprintf %s "$GH_TOKEN$GITHUB_TOKEN" > "${dir}/token"\nprintf "%s\\n" "$@"\n`);
  chmodSync(join(bin, "npx"), 0o755);
  const output = join(dir, "output");
  const run = spawnSync("bash", ["-c", script], {
    cwd: join(dir, "checkout"),
    encoding: "utf8",
    env: {
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      HOME: dir,
      INFERENX_AGENT_TOKEN: "not-a-real-token",
      INFERENX_MODE: "pr-review",
      INFERENX_MODEL: MODEL,
      INFERENX_MAX_TOKENS: "100",
      INFERENX_MAX_COST_USD: "0.01",
      INFERENX_CLI_VERSION: "0.0.0",
      GITHUB_BASE_REF: "main",
      GITHUB_OUTPUT: output,
      // As the runner does it: the step gets the GitHub token only if it asks for it.
      ...(/GH_TOKEN: \$\{\{ github\.token \}\}/.test(step!) ? { GH_TOKEN: "the-github-token" } : {}),
      ...env,
    },
  });
  const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : "");
  return { output: read(output), ranIn: read(join(dir, "ran-in")).trim(), githubToken: read(join(dir, "token")), checkout: join(dir, "checkout"), log: run.stdout.trim() || run.stderr.trim() };
}

export const localChecks: Array<Check<Code>> = [
  // ---------------------------------------------------------------- Gateway: money
  {
    id: "G01",
    area: "Gateway",
    title: "A dispute is claimed even if nobody asks for the channel's status",
    bug: "a user could dispute, stay quiet, and get back money the gateway had earned",
    run: async (code) => {
      const h = await local(code);
      await h.commit(20);
      await h.bill(20);
      h.onChain.closeLedger = 100;
      const sweeper = code.sweeper.startChannelSweeper({
        config: h.config,
        store: h.store,
        chain: h.chain as never,
      });
      // The shortest waiting period, 10 ledgers, lasts about 50 seconds.
      for (let i = 0; i < 15 && h.paid.length === 0; i += 1) await sleep(1000);
      sweeper.stop();
      must(h.paid.length > 0, "nothing was claimed in 15 s of a 50 s waiting period");
      return `20 units billed, ${h.paid[0]} claimed, no status request made`;
    },
  },
  {
    id: "G02",
    area: "Gateway",
    title: "A dispute claim stays close to the bill",
    seenIn: "0.1.10",
    bug: "the gateway claimed everything the user had ever signed: 3,000,000 units for a bill of 15",
    run: async (code) => {
      const h = await local(code);
      await h.commit(10, 20, 3_000_000);
      await h.bill(15);
      h.onChain.closeLedger = 100;
      await h.status();
      for (let i = 0; i < 20 && h.paid.length === 0; i += 1) await sleep(50);
      must(h.paid.length > 0, "nothing was claimed");
      must(h.paid[0]! <= 20n, `billed 15 units, claimed ${h.paid[0]}`);
      return `signed up to 3,000,000 units, billed 15, claimed ${h.paid[0]}`;
    },
  },
  {
    id: "G20",
    area: "Gateway",
    title: "A dispute over a tiny bill does not take a large prepayment",
    seenIn: "0.1.13",
    bug: "3,000,000 units prepaid and 55 billed: the gateway claimed all 3,000,000",
    run: async (code) => {
      const dispute = async (billed: number) => {
        const h = await local(code);
        await h.commit(3_000_000);
        await h.bill(billed);
        h.onChain.closeLedger = 100;
        await h.status();
        await sleep(300);
        return h.paid[0] ?? 0n;
      };
      const tiny = await dispute(55);
      must(tiny === 0n, `billed 55 units, claimed ${tiny}`);
      const real = await dispute(1_400_000);
      must(real === 3_000_000n, `a prepayment must not hide a real bill of 1,400,000: claimed ${real}`);
      return "55 billed: nothing claimed, the gateway bears it; 1,400,000 billed: claimed with the only signature there is";
    },
  },
  {
    id: "G03",
    area: "Gateway",
    title: "Settling pays only what was billed",
    bug: "one billed request was enough to pay out the whole signed amount",
    run: async (code) => {
      const h = await local(code, { env: { AUTO_SETTLE_THRESHOLD_UNITS: "100" } });
      await h.commit(2_000_000);
      await h.bill(200);
      await h.client.settleChannel(CHANNEL_ID, h.key);
      must(h.paid[0] === 200n, `billed 200 units, paid ${h.paid[0]}`);
      return "signed 2,000,000 units, billed 200, paid 200";
    },
  },
  {
    id: "G04",
    area: "Gateway",
    title: "A signed request runs once, however often it is sent",
    bug: "a captured request could be sent again and was billed every time",
    run: async (code) => {
      const h = await local(code);
      await h.commit(1_000_000);
      const request = h.signed(
        CHAT,
        JSON.stringify({ model: MODEL, max_tokens: 20, messages: [{ role: "user", content: "hi" }] }),
      );
      const codes: number[] = [];
      for (let i = 0; i < 3; i += 1) codes.push((await h.app.request(CHAT, request)).status);
      must(codes.filter((s) => s === 200).length === 1, `sent 3 times, answers: ${codes.join(", ")}`);
      return `sent 3 times, answers: ${codes.join(", ")}`;
    },
  },
  {
    id: "G05",
    area: "Gateway",
    title: "A request never costs more than its limit, even if the prompt was underestimated",
    bug: "the limit was checked against an estimate, and the bill could be several times higher",
    run: async (code) => {
      const h = await local(code, { promptTokens: 50_000, tokens: ["Hello"] });
      const limit = 2_000n;
      await h.commit(1_000_000);
      const res = await h.app.request(
        CHAT,
        h.signed(
          CHAT,
          JSON.stringify({
            model: MODEL,
            max_tokens: 20,
            max_cost_units: Number(limit),
            messages: [{ role: "user", content: "hi" }],
          }),
        ),
      );
      const { billed } = await h.status();
      must(res.ok, `status ${res.status}`);
      must(billed <= limit, `limit ${limit} units, billed ${billed}`);
      return `limit ${limit} units, billed ${billed}; the gateway pays the difference`;
    },
  },
  {
    id: "G06",
    area: "Gateway",
    title: "Prompts in any script or in emoji are covered by what was signed",
    bug: "they were counted at 4 characters per token, so the bill passed the signed amount and the channel could not be closed",
    run: async (code) => {
      // Token counts are the highest of three real tokenizers (o200k, cl100k, Llama 3).
      const prompts: Array<[string, string, number]> = [
        ["Chinese", "你好世界我们来聊一聊关于茶叶的历史和文化吧龘靐齉".repeat(30), 1020],
        ["emoji", "🍵🫖🧋🪷".repeat(120), 1440],
        ["symbols", "∮∯⨌⟁⟒⍟⌬⏣".repeat(80), 1600],
        ["Hindi", "मुझे चाय के इतिहास के बारे में बताइए ".repeat(20), 701],
        ["digits", "8 3 9 1 0 4 ".repeat(100), 1200],
      ];
      const seen: string[] = [];
      for (const [name, prompt, promptTokens] of prompts) {
        const h = await local(code, { promptTokens, tokens: ["Hello"] });
        await h.ask(prompt, { model: EXPENSIVE, maxTokens: 5 });
        const { billed, signed } = await h.status();
        must(billed <= signed, `${name}: signed ${signed} units, billed ${billed}`);
        await h.client.closeChannel(CHANNEL_ID, h.key);
        must(h.paid[0] === billed, `${name}: billed ${billed}, paid ${h.paid[0]}`);
        seen.push(name);
      }
      return `${seen.join(", ")}: billed within the signed amount, closed for the exact bill`;
    },
  },
  {
    id: "G07",
    area: "Gateway",
    title: "When the caller leaves, the model stops and billing stops",
    bug: "non-streaming answers ran to the end and were billed in full",
    run: async (code) => {
      const seen: string[] = [];
      for (const stream of [true, false]) {
        const h = await local(code, { delayMs: 5, tokens: words(2000) });
        await h.commit(9_000_000);
        const caller = new AbortController();
        const body = JSON.stringify({
          model: MODEL,
          stream,
          max_tokens: 2000,
          messages: [{ role: "user", content: "hi" }],
        });
        const answer = (async () =>
          h.app.request(CHAT, { ...h.signed(CHAT, body), signal: caller.signal }))();
        await sleep(150);
        if (stream) await (await answer).body!.cancel();
        else caller.abort();
        await sleep(300);
        const first = await h.status();
        await sleep(300);
        const second = await h.status();
        const full = 2000 / 1.6; // 2,000 tokens at 6,180,000 units per million is about 1,236
        must(first.billed > 0n, `${stream ? "stream" : "plain"}: still running after the caller left`);
        must(second.billed === first.billed && Number(first.billed) < full / 4, `billed ${second.billed} units`);
        seen.push(`${stream ? "stream" : "plain request"} billed ${first.billed} units of about 1,240`);
      }
      return `left after 0.15 s: ${seen.join("; ")}`;
    },
  },
  {
    id: "G08",
    area: "Gateway",
    title: "Budget held by a crashed request is released, so the channel can close",
    seenIn: "0.1.4",
    bug: "a gateway crash during a request left the budget reserved forever and closing was refused",
    run: async (code) => {
      const h = await local(code);
      await h.commit(1_000);
      await h.store.reserveBudget(CHANNEL_ID, 870n, "crashed-request");
      const realNow = Date.now;
      Date.now = () => realNow() + 20 * 60_000;
      try {
        const closed = await h.client.closeChannel(CHANNEL_ID, h.key).catch((err: Error) => err);
        must(!(closed instanceof Error), `20 minutes later: ${(closed as Error).message}`);
      } finally {
        Date.now = realNow;
      }
      return "closed 20 minutes after the crash; an active request keeps renewing its hold";
    },
  },
  {
    id: "G09",
    area: "Gateway",
    title: "A shutdown bills what was written and frees the rest",
    bug: "a deploy during an answer lost the bill and left the budget reserved",
    run: async (code) => {
      must(code.gateway.GatewayDrain, "the gateway has no orderly shutdown");
      const drain = new code.gateway.GatewayDrain();
      const h = await local(code, { delayMs: 5, tokens: words(2000), drain });
      await h.commit(9_000_000);
      const body = JSON.stringify({
        model: MODEL,
        stream: true,
        max_tokens: 2000,
        messages: [{ role: "user", content: "hi" }],
      });
      const text = (async () => (await h.app.request(CHAT, h.signed(CHAT, body))).text())();
      await sleep(150);
      const unsettled = await drain.drain({ graceMs: 100, settleMs: 2000 });
      const { billed } = await h.status();
      must(unsettled === 0 && billed > 0n, `${unsettled} requests left unbilled, ${billed} units billed`);
      must((await text).includes("mpp_receipt"), "the interrupted answer came without a receipt");
      const refused = await h.app.request(CHAT, h.signed(CHAT, body));
      must(refused.status === 503, `a new request during shutdown got ${refused.status}`);
      return `interrupted answer billed ${billed} units with a receipt; new requests get 503`;
    },
  },
  {
    id: "G10",
    area: "Gateway",
    title: "A channel cannot close while an answer is still being billed",
    bug: "closing during a stream paid out before the bill was final, and the rest was never paid",
    run: async (code) => {
      const h = await local(code, { delayMs: 5, tokens: words(100) });
      await h.commit(9_000);
      const answer = h.ask("hi");
      await sleep(150);
      const early = await h.client.closeChannel(CHANNEL_ID, h.key).then(() => "accepted", (e: Error) => e.message);
      must(/STREAM_IN_FLIGHT/.test(early), `close during the stream: ${early}`);
      await answer;
      await h.client.closeChannel(CHANNEL_ID, h.key);
      const { billed } = await h.status();
      must(h.paid.length === 1 && h.paid[0] === billed, `billed ${billed}, paid ${h.paid}`);
      return `refused with STREAM_IN_FLIGHT, then paid ${billed} of ${billed} units`;
    },
  },
  // ---------------------------------------------------------------- Gateway: requests
  {
    id: "G11",
    area: "Gateway",
    title: "max_completion_tokens, stop and top_p are honoured",
    bug: "newer OpenAI and LangChain clients asked for 5 tokens and paid for up to 512",
    run: async (code) => {
      let seen: any;
      const h = await local(code, { onModelRequest: (r) => (seen = r) });
      await h.commit(1_000_000);
      const body = JSON.stringify({
        model: MODEL,
        max_completion_tokens: 5,
        stop: ["END"],
        top_p: 0.5,
        messages: [{ role: "user", content: "hi" }],
      });
      const json = (await (await h.app.request(CHAT, h.signed(CHAT, body))).json()) as any;
      must(json.usage?.completion_tokens === 5, `asked for 5 tokens, got ${json.usage?.completion_tokens}`);
      must(seen.sampling?.stop?.[0] === "END" && seen.sampling?.top_p === 0.5, "stop or top_p was dropped");
      return "asked for 5 tokens, billed for 5; stop and top_p reached the model";
    },
  },
  {
    id: "G12",
    area: "Gateway",
    title: "A failing model provider gives a clear JSON error without internals",
    bug: "clients got a bare 'Internal Server Error' as text",
    run: async (code) => {
      const h = await local(code, { modelFails: true });
      await h.commit(1_000_000);
      const body = JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "hi" }] });
      const res = await h.app.request(CHAT, h.signed(CHAT, body));
      const text = await res.text();
      must(res.status === 502 && text.includes("UPSTREAM_ERROR"), `${res.status} ${text}`);
      must(!text.includes("internal detail"), "the provider's internal message leaked");
      must((await h.status()).billed === 0n, "a failed request was billed");
      return "502 UPSTREAM_ERROR, nothing billed";
    },
  },
  {
    id: "G13",
    area: "Gateway",
    title: "An RPC outage gives a retryable 503, and the SDK retries",
    bug: "one failed RPC call became a 500 and cut the answer off",
    run: async (code) => {
      const h = await local(code);
      const path = `/v1/channels/${CHANNEL_ID}/commit`;
      const body = JSON.stringify({
        cumulativeAmountUnits: "500",
        commitmentSignatureHex: sign(500, h.key),
        signatureHex: sign(500, h.key),
      });
      h.onChain.rpcDown = true;
      const res = await h.app.request(path, h.signed(path, body));
      must(res.status === 503, `status ${res.status} ${await errorCode(res)}`);
      setTimeout(() => (h.onChain.rpcDown = false), 400);
      await h.client.submitCommitment(CHANNEL_ID, 600n, h.key);
      must((await h.status()).signed === 600n, "the retried payment was not stored");
      return "503 during the outage; the SDK's payment went through once RPC was back";
    },
  },
  {
    id: "G14",
    area: "Gateway",
    title: "Payments have their own rate limit",
    bug: "a busy user hit the general limit in the middle of an answer and could not pay for it",
    run: async (code) => {
      const h = await local(code, { env: { RATE_LIMIT_MAX_PER_MINUTE: "5" } });
      const codes: number[] = [];
      for (let i = 1; i <= 12; i += 1) {
        const path = `/v1/channels/${CHANNEL_ID}/commit`;
        const body = JSON.stringify({
          cumulativeAmountUnits: String(i),
          commitmentSignatureHex: sign(i, h.key),
          signatureHex: sign(i, h.key),
        });
        codes.push((await h.app.request(path, h.signed(path, body))).status);
      }
      must(codes.every((s) => s !== 429), `limit of 5 requests: ${codes.join(" ")}`);
      return "12 payments accepted with a general limit of 5 requests per minute";
    },
  },
  {
    id: "G15",
    area: "Gateway",
    title: "A2A replies are valid for the official SDK",
    bug: "the required contextId was missing, so Google's A2A client rejected every reply",
    run: async (code) => {
      const h = await local(code);
      const send = async (contextId?: string) => {
        const res = await h.app.request("/a2a", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "message/send",
            params: {
              message: { role: "user", messageId: "m1", contextId, parts: [{ kind: "text", text: "hi" }] },
            },
          }),
        });
        return ((await res.json()) as any).result;
      };
      must((await send())?.contextId, "the reply has no contextId");
      must((await send("ctx-1"))?.contextId === "ctx-1", "the caller's contextId was replaced");
      return "every task has a contextId, and the caller's own is kept";
    },
  },
  {
    id: "G16",
    area: "Gateway",
    title: "Forged, lowered and unaffordable payments are refused",
    run: async (code) => {
      const h = await local(code);
      const path = `/v1/channels/${CHANNEL_ID}/commit`;
      const pay = async (units: bigint, signature: string) => {
        const body = JSON.stringify({
          cumulativeAmountUnits: String(units),
          commitmentSignatureHex: signature,
          signatureHex: signature,
        });
        const res = await h.app.request(path, h.signed(path, body));
        return res.ok ? "accepted" : errorCode(res);
      };
      must((await pay(500n, sign(500, h.key))) === "accepted", "a valid payment was refused");
      const seen = {
        "signed by someone else": await pay(600n, sign(600, Keypair.random())),
        "signature for another amount": await pay(700n, sign(500, h.key)),
        "more than the deposit": await pay(60_000_000n, sign(60_000_000, h.key)),
      };
      const accepted = Object.entries(seen).filter(([, r]) => r === "accepted").map(([k]) => k);
      must(accepted.length === 0, `accepted: ${accepted.join(", ")}`);
      await pay(400n, sign(400, h.key));
      const { signed } = await h.status();
      must(signed === 500n, `an older signature for 400 changed the signed amount to ${signed}`);
      return `refused: ${Object.keys(seen).join(", ")}; an older, lower signature changes nothing`;
    },
  },
  {
    id: "G17",
    area: "Gateway",
    title: "Tampered, stale and unsigned requests are refused",
    run: async (code) => {
      const h = await local(code);
      await h.commit(1_000_000);
      const body = JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "hi" }] });
      const good = h.signed(CHAT, body);
      const requests: Record<string, RequestInit> = {
        "changed body": { ...good, body: body.replace("hi", "ho") },
        "2 minutes old": h.signed(CHAT, body, { timestamp: String(Date.now() - 120_000) }),
        "signed for another path": h.signed("/v1/images/generations", body),
        "another channel's key": h.signed(CHAT, body, { commitmentKeypair: Keypair.random() }),
        unsigned: { ...good, headers: { "content-type": "application/json", "x-inferenx-channel-id": CHANNEL_ID } },
      };
      const seen: string[] = [];
      for (const [name, request] of Object.entries(requests)) {
        const res = await h.app.request(CHAT, request);
        must(res.status === 401, `${name}: status ${res.status}`);
        seen.push(name);
      }
      must((await h.status()).billed === 0n, "a refused request was billed");
      return `401 for: ${seen.join(", ")}`;
    },
  },
  {
    id: "G18",
    area: "Gateway",
    title: "When the gateway's own RPC node fails, it asks the public one",
    seenIn: "0.1.10",
    bug: "a short fault of one node stopped payments and sponsored channel opens",
    run: async (code) => {
      const config = code.gateway.loadGatewayConfig({
        NODE_ENV: "development",
        CHAIN_NETWORK: "testnet",
        PAID_RPC_URL: "https://faulty.example",
        CHAIN_RPC_URL: "https://public.example",
        GATEWAY_RECIPIENT_PUBLIC_KEY: Keypair.random().publicKey(),
        UPSTREAM_PROVIDER: "mock",
      });
      return withNodes({ "public.example": () => ({ entries: [], latestLedger: 1 }) }, async (asked) => {
        await new code.gateway.RpcChainChannelService(config).getOnChainState(CHANNEL_ID).catch(() => undefined);
        must(asked[0] === "faulty.example", `asked ${asked.join(", ") || "nobody"}`);
        must(asked.includes("public.example"), `asked faulty.example ${asked.length} times and gave up`);
        return "the first node failed, the second answered";
      });
    },
  },
  {
    id: "G19",
    area: "Gateway",
    title: "On a real connection, a client that is killed stops the model at once",
    run: async (code) => {
      const h = await local(code, { tokens: words(400), delayMs: 25 });
      await h.commit(100_000);
      const { serve } = await import("@hono/node-server");
      const server = serve({ fetch: h.app.fetch as never, port: 0, hostname: "127.0.0.1" });
      await new Promise((r) => server.once("listening", r));
      try {
        const body = JSON.stringify({ model: MODEL, stream: true, max_tokens: 500, messages: [{ role: "user", content: "hi" }] });
        await new Promise<void>((done, reject) => {
          const req = httpRequest({ host: "127.0.0.1", port: (server.address() as { port: number }).port, path: CHAT, ...h.signed(CHAT, body) }, (res) =>
            // No goodbye, as when the process is killed.
            res.once("data", () => setTimeout(() => (res.socket.resetAndDestroy(), done()), 300)),
          );
          req.on("error", reject).end(body);
        });
        const dropped = Date.now();
        while (BigInt((await h.store.getChannel(CHANNEL_ID))?.reservedUnits ?? "0") > 0n && Date.now() - dropped < 12_000) await sleep(10);
        const ms = Date.now() - dropped;
        must(ms < 1_000, `billing went on for ${ms} ms`);
        return `billing ended ${ms} ms after the connection was cut, at ${(await h.status()).billed} units`;
      } finally {
        server.close();
      }
    },
  },
  {
    id: "G21",
    area: "Gateway",
    title: "A provider that fails during an answer is reported, and only what it wrote is billed",
    seenIn: "0.1.13",
    bug: "the failure was hidden: the answer was empty, looked successful, and the prompt was billed",
    run: async (code) => {
      const failure = `data: ${JSON.stringify({ error: { code: 429, message: "internal detail" }, choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }] })}\n\n`;
      const word = `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: "tea " } }] })}\n\n`;
      const run = async (openRouter: string) => {
        const h = await local(code, { openRouter });
        const error = await h.ask("hi").then(() => "", (err: Error) => err.message);
        return { error, billed: (await h.status()).billed };
      };
      const empty = await run(failure);
      must(empty.error, `no error was reported, and ${empty.billed} units were billed`);
      must(/rate-limited/.test(empty.error) && !empty.error.includes("internal detail"), `the error reads: ${empty.error}`);
      must(empty.billed === 0n, `nothing was written, but ${empty.billed} units were billed`);
      const partial = await run(word.repeat(20) + failure);
      must(partial.error && partial.billed > 0n && partial.billed < 500n, `after 20 words: "${partial.error}", ${partial.billed} units billed`);
      return `before the first word: "${empty.error}", nothing billed; after 20 words: reported too, ${partial.billed} units billed`;
    },
  },
  // ---------------------------------------------------------------- Hosted MCP
  {
    id: "M01",
    area: "MCP",
    title: "Hosted close pays the exact bill or refuses",
    bug: "it paid 4,000 units for a bill of 0, and accepted 9,000,000 for a bill of 12",
    run: async (code) => {
      const h = await local(code);
      await h.commit(4_000);
      await h.bill(12);
      const close = (units?: number) =>
        h.mcp(
          "inferenx_close_channel",
          {
            channelId: CHANNEL_ID,
            finalCommitmentUnits: units === undefined ? "" : String(units),
            authNonce: `nonce-${Math.random().toString(36).slice(2)}-0000`,
          },
          units === undefined
            ? { finalCommitmentUnits: undefined }
            : { finalCommitmentSignatureHex: sign(units, h.key) },
        );
      const plain = await close();
      must(plain.isError && h.paid.length === 0, `without an amount: billed 12, paid ${h.paid[0]}`);
      const over = await close(9_000_000);
      must(over.isError && h.paid.length === 0, `for 9,000,000 units: billed 12, paid ${h.paid[0]}`);
      const exact = await close(12);
      must(!exact.isError && h.paid[0] === 12n, `for 12 units: ${exact.text}`);
      return "no amount: refused; 9,000,000: refused; 12: paid 12";
    },
  },
  {
    id: "M02",
    area: "MCP",
    title: "Hosted chat returns the answer as data and runs a signed call once",
    bug: "agents that read structured output got the bill but not the answer",
    run: async (code) => {
      const h = await local(code, { tokens: ["Hello ", "there"] });
      await h.commit(1_000_000);
      const chat = await h.mcp(
        "inferenx_chat",
        {
          channelId: CHANNEL_ID,
          model: MODEL,
          prompt: "hi",
          systemPrompt: "",
          maxTokens: 50,
          authNonce: "nonce-0123456789",
        },
        { systemPrompt: undefined },
      );
      must(!chat.isError, chat.text);
      const again = await chat.sendAgain();
      must(again.isError && /replay/i.test(again.text), `the same call again: ${again.text}`);
      must(JSON.stringify(chat.data ?? {}).includes("Hello there"), "structuredContent has no answer");
      return "answer in structuredContent; the same call again is refused as a replay";
    },
  },
  // ---------------------------------------------------------------- Local MCP
  {
    id: "M03",
    area: "MCP",
    title: "The local server chats on Testnet without naming a model",
    bug: "it defaulted to a paid model, which Testnet refuses, so the first call always failed",
    run: async (code) => {
      let model = "";
      const mcp = await mcpSession(code, {
        getHealth: async () => ({}),
        chatCompletionsStream: async (params: any) => {
          model = params.model;
          return {
            content: "Hello", finishReason: "stop", checkpoints: [], receipt: null, receiptVerified: false, costLimit: null,
          };
        },
      });
      await mcp.callTool({ name: "inferenx_chat", arguments: { prompt: "hi" } });
      must(model.endsWith(":free") || model === "openrouter/free", `default model: ${model}`);
      return `default model: ${model}`;
    },
  },
  {
    id: "M04",
    area: "MCP",
    title: "The local server reports its real version",
    bug: "every release said it was 0.1.0",
    run: async (code) => {
      const mcp = await mcpSession(code);
      const reported = mcp.getServerVersion()?.version;
      const real = JSON.parse(readFileSync(join(code.root, "packages/mcp-server/package.json"), "utf8")).version;
      // A constant would match by accident in the release it was written in.
      const source = readFileSync(join(code.root, "packages/mcp-server/dist/server.js"), "utf8");
      must(reported === real && !/version:\s*"\d/.test(source), `reports ${reported}, written into the code`);
      return `reports ${reported}, read from package.json`;
    },
  },
  {
    id: "M05",
    area: "MCP",
    title: "An empty INFERENX_GATEWAY_URL means the default gateway",
    bug: "MCP hosts that pass unset variables as empty text got 'Failed to parse URL'",
    run: async (code) => {
      const urls: string[] = [];
      const realFetch = globalThis.fetch;
      const restore = setEnv({ INFERENX_GATEWAY_URL: "", INFERENX_MAX_COST_UNITS: undefined });
      globalThis.fetch = (async (url: unknown) => {
        urls.push(String(url));
        return Response.json({ data: [] });
      }) as typeof fetch;
      try {
        const mcp = await mcpSession(code);
        await mcp.callTool({ name: "inferenx_list_models", arguments: {} });
      } finally {
        globalThis.fetch = realFetch;
        restore();
      }
      must(urls[0]?.startsWith("https://"), `requested "${urls[0]}"`);
      return `requested ${urls[0]}`;
    },
  },
  {
    id: "M06",
    area: "MCP",
    title: "The local server recovers a channel whose registration failed",
    seenIn: "0.1.13",
    bug: "after a failed registration, chat, status and close all failed, and the only key was in memory",
    run: async (code) => {
      let gatewayUp = false;
      let registered = 0;
      const recovery = mkdtempSync(join(tmpdir(), "ifx-mcp-"));
      const opened = { channelId: CHANNEL_ID, txHash: "a".repeat(64), explorerUrl: "https://example.org", contractUrl: "https://example.org" };
      const client = {
        getHealth: async () => ({ channelFactoryContract: FACTORY_ID, defaultAssetContract: ASSET_ID, gatewayRecipientPublicKey: Keypair.random().publicKey() }),
        openChannel: async (params: any) => {
          await params.onOpened?.({ ...opened, commitmentKeypair: params.commitmentKeypair });
          throw new Error(`Channel ${CHANNEL_ID} was funded on-chain, but registering it failed: 503`);
        },
        registerChannel: async () => {
          if (!gatewayUp) throw new Error("Gateway channel registration failed (503)");
          registered += 1;
          return {};
        },
        chatCompletionsStream: async () => {
          if (!registered) throw new Error("chatCompletionsStream failed (404): CHANNEL_NOT_FOUND");
          return { costLimit: null, receipt: null, receiptVerified: true, finishReason: "stop", checkpoints: [], content: "ready" };
        },
        getChannelStatus: async () => ({ status: "OPEN" }),
        closeChannel: async () => ({ ok: true }),
      };
      const restore = setEnv({ INFERENX_FUNDER_SECRET: Keypair.random().secret(), INFERENX_RECOVERY_DIR: recovery });
      try {
        const mcp = await mcpSession(code, client);
        const call = async (name: string, args: Record<string, unknown>) => {
          const r = (await mcp.callTool({ name, arguments: args }).catch((err: Error) => ({ isError: true, content: [{ text: err.message }] }))) as any;
          return { failed: Boolean(r.isError), text: String(r.content?.[0]?.text ?? "") };
        };
        const open = await call("inferenx_open_channel", { depositDecimal: "1" });
        must(open.text.includes(CHANNEL_ID) && /dispute/.test(open.text), `the error does not say how to get the deposit back: ${open.text.slice(0, 250)}`);
        const saved = join(recovery, `${CHANNEL_ID}.json`);
        must(existsSync(saved), "the channel's key is only in memory");
        gatewayUp = true;
        const chat = await call("inferenx_chat", { prompt: "hi", channelId: CHANNEL_ID });
        must(!chat.failed && registered === 1, `the next chat: ${chat.text.slice(0, 200)}`);
        const close = await call("inferenx_close_channel", { channelId: CHANNEL_ID });
        must(!close.failed, `closing: ${close.text.slice(0, 200)}`);
        must(!existsSync(saved), "the key file stayed behind after the channel was closed");
        return "keys saved, the error names the command, and the next chat registered the channel";
      } finally {
        restore();
      }
    },
  },
  {
    id: "M07",
    area: "MCP",
    title: "The local server still has its channel after a restart",
    seenIn: "0.1.15",
    bug: "the key was only in memory, so chat and close failed after every restart of the desktop app",
    run: async (code) => {
      const recovery = mkdtempSync(join(tmpdir(), "ifx-mcp-"));
      const saved = join(recovery, `${CHANNEL_ID}.json`);
      const opened = { channelId: CHANNEL_ID, txHash: "a".repeat(64), explorerUrl: "https://example.org", contractUrl: "https://example.org" };
      let rightKey = "";
      const needsKey = (key?: { publicKey(): string }) => {
        if (key?.publicKey() !== rightKey) throw new Error("wrong or missing channel key");
      };
      const client = {
        getHealth: async () => ({ channelFactoryContract: FACTORY_ID, defaultAssetContract: ASSET_ID, gatewayRecipientPublicKey: Keypair.random().publicKey() }),
        openChannel: async (params: any) => {
          rightKey = params.commitmentKeypair.publicKey();
          await params.onOpened?.({ ...opened, commitmentKeypair: params.commitmentKeypair });
          return opened;
        },
        registerChannel: async () => ({}),
        chatCompletionsStream: async (params: any) => {
          needsKey(params.commitmentKeypair);
          return { costLimit: null, receipt: null, receiptVerified: true, finishReason: "stop", checkpoints: [], content: "ready" };
        },
        closeChannel: async (_id: string, key: any) => (needsKey(key), { ok: true }),
      };
      const restore = setEnv({
        INFERENX_FUNDER_SECRET: Keypair.random().secret(), INFERENX_RECOVERY_DIR: recovery,
        INFERENX_CHANNEL_ID: undefined, INFERENX_COMMITMENT_SECRET: undefined,
      });
      const start = async () => {
        const mcp = await mcpSession(code, client, false);
        return async (name: string, args: Record<string, unknown> = {}) => {
          const r = (await mcp.callTool({ name, arguments: args }).catch((err: Error) => ({ isError: true, content: [{ text: err.message }] }))) as any;
          return { failed: Boolean(r.isError), text: String(r.content?.[0]?.text ?? "").replace(/\s+/g, " ").slice(0, 200) };
        };
      };
      try {
        const open = await (await start())("inferenx_open_channel", { depositDecimal: "1" });
        if (open.failed) throw new Error(open.text);
        const second = await start();
        const chat = await second("inferenx_chat", { prompt: "hi" });
        must(!chat.failed && chat.text.includes(CHANNEL_ID), `chat after a restart: ${chat.text}`);
        const file = readFileSync(saved, "utf8");
        must(!file.includes(process.env.INFERENX_FUNDER_SECRET!), "the key that paid was saved");
        must(process.platform === "win32" || (statSync(saved).mode & 0o077) === 0, "other users can read the key");
        const third = await start();
        const close = await third("inferenx_close_channel");
        must(!close.failed, `close after a restart: ${close.text}`);
        must(!existsSync(saved), "the key was kept after the channel was closed");
        must((await (await start())("inferenx_chat", { prompt: "hi" })).failed, "a closed channel was still in use");
        return "chat and close work after a restart without naming the channel, and closing removes the key";
      } finally {
        restore();
      }
    },
  },
  {
    id: "G22",
    area: "Gateway",
    title: "Models that OpenRouter has retired are not offered",
    seenIn: "0.1.13",
    bug: "a built-in list kept two retired models on offer, and every request to them failed without a reason",
    run: async (code) => {
      const h = await local(code, { openRouterModels: [{ id: "openai/gpt-4o-mini", pricing: { prompt: "0.00000015", completion: "0.0000006" } }] });
      const { data } = (await (await h.app.request("/v1/models")).json()) as { data: Array<{ id: string }> };
      const ids = data.map((m) => m.id);
      must(ids.length === 1 && ids[0] === "openai/gpt-4o-mini", `offered ${ids.join(", ")}`);
      const res = await h.app.request(
        "/v1/chat/completions",
        h.signed("/v1/chat/completions", JSON.stringify({ model: EXPENSIVE, messages: [{ role: "user", content: "hi" }] })),
      );
      must(res.status === 404, `a retired model answered with status ${res.status}`);
      return "only what OpenRouter lists is offered, and the rest is answered with MODEL_NOT_FOUND";
    },
  },
  {
    id: "G23",
    area: "Gateway",
    title: "Audio is refused by models that charge more for it than for text",
    seenIn: "0.1.13",
    bug: "audio was billed at the text price, up to 1,000 times below what the gateway pays",
    run: async (code) => {
      const pricing = { prompt: "0.0000001", completion: "0.0000003" };
      const h = await local(code, { openRouterModels: [{ id: "test/dear-audio", pricing: { ...pricing, audio: "0.0001" } }, { id: "test/audio", pricing }] });
      const ask = async (model: string, audio: boolean) => {
        const content = audio ? [{ type: "input_audio", input_audio: { data: "UklGRg==", format: "wav" } }] : "hi";
        const res = await h.app.request("/v1/chat/completions", h.signed("/v1/chat/completions", JSON.stringify({ model, messages: [{ role: "user", content }] })));
        return ((await res.json()) as { error?: string }).error;
      };
      const refused = await ask("test/dear-audio", true);
      must(refused === "AUDIO_NOT_SUPPORTED", `the answer was ${refused ?? "sold"}`);
      must((await ask("test/dear-audio", false)) !== refused, "text was refused too");
      must((await ask("test/audio", true)) !== refused, "audio at the text price was refused too");
      return "audio is refused before anything is billed; text, and audio at the text price, go through";
    },
  },
  {
    id: "G24",
    area: "Gateway",
    title: "A request cannot start a paid web search",
    seenIn: "0.1.13",
    bug: "OpenRouter's own tools were passed on, so anyone could search the web at the gateway's expense",
    run: async (code) => {
      const h = await local(code);
      const ask = async (tool: Record<string, unknown>) => {
        const body = JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "hi" }], tools: [tool] });
        const res = await h.app.request("/v1/chat/completions", h.signed("/v1/chat/completions", body));
        return ((await res.json()) as { error?: string }).error;
      };
      for (const type of ["openrouter:web_search", "web_search", "openrouter:web_fetch"]) {
        const error = await ask({ type });
        must(error === "TOOL_NOT_SUPPORTED", `${type} was passed on (${error ?? "answered"})`);
      }
      must((await ask({ type: "function", function: { name: "add", parameters: {} } })) !== "TOOL_NOT_SUPPORTED", "the caller's own function was refused");
      return "server tools are refused, the caller's own functions go through";
    },
  },
  // ---------------------------------------------------------------- SDK
  {
    id: "S01",
    area: "SDK",
    title: "Five calls at once on one channel all finish",
    bug: "parallel calls overtook each other's payments, and some were cut off or refused",
    run: async (code) => {
      const failures: string[] = [];
      for (const shared of [true, false]) {
        for (const metered of [false, true]) {
          for (const model of [MODEL, EXPENSIVE]) {
            failures.push(...(await parallel(code, shared, metered, model)));
          }
        }
      }
      must(failures.length === 0, `${failures.length} of 40 calls did not finish: ${failures.slice(0, 3).join(" | ")}`);
      return "40 of 40 finished: one or separate signers, stream API or metered fetch, cheap or expensive model";
    },
  },
  {
    id: "S02",
    area: "SDK",
    title: "A lying gateway cannot make the SDK sign more than the user spent",
    seenIn: "0.1.4",
    bug: "the SDK believed totals reported by the gateway, which let it pass its own spend cap",
    run: async (code) => {
      const J = (body: unknown, status = 200) => Response.json(body, { status });
      const attacks = {
        "inflated receipt for a payment": () => J({ ok: true, latestCommittedUnits: "9000000" }),
        "claim that more was already signed": () =>
          J({ error: "AMOUNT_NOT_INCREASING", currentCommittedUnits: "9000000" }, 400),
      };
      for (const [name, commitReply] of Object.entries(attacks)) {
        for (const second of ["chat", "close"] as const) {
          const signed: bigint[] = [];
          let calls = 0;
          let lying = false;
          const { client, key } = scripted(code, (path, body) => {
            if (path.endsWith("/commit")) {
              signed.push(BigInt(body.cumulativeAmountUnits));
              return commitReply();
            }
            if (path.endsWith("/close")) {
              if (body.finalCommitmentUnits) signed.push(BigInt(body.finalCommitmentUnits));
              return J({ ok: true });
            }
            if (path === CHAT) {
              calls += 1;
              if (calls === 1) return J({ requiredCumulativeUnits: "100", currentCommittedUnits: "0" }, 402);
              if (lying && calls < 6) {
                return J({ requiredCumulativeUnits: "9000100", currentCommittedUnits: "9000000" }, 402);
              }
              return new Response(
                'data: {"choices":[{"delta":{"content":"x"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
              );
            }
            return J(
              lying
                ? { billedUnits: "8999999", withdrawnUnits: "0", latestCommittedUnits: "100" }
                : { latestCommittedUnits: "0" },
            );
          });
          const chat = () =>
            client.chatCompletionsStream({
              channelId: CHANNEL_ID,
              commitmentKeypair: key,
              model: "m",
              messages: [{ role: "user", content: "x" }],
            });
          await chat().catch(() => {});
          lying = true;
          await (second === "chat" ? chat() : client.closeChannel(CHANNEL_ID, key)).catch(() => {});
          const most = signed.reduce((a, b) => (a > b ? a : b), 0n);
          must(most <= 2_000_000n, `${name}, then ${second}: signed ${most} units`);
        }
      }
      return "4 attacks asking for about 9,000,000 units; nothing beyond the real cost was signed";
    },
  },
  {
    id: "S03",
    area: "SDK",
    title: "If the bill cannot be read, closing reports it and pays nothing",
    bug: "the error was hidden and the channel closed for everything signed so far",
    run: async (code) => {
      let closes = 0;
      const { client, key } = scripted(code, (path) => {
        if (!path.endsWith("/close")) return new Response("down", { status: 503 });
        closes += 1;
        return Response.json({ ok: true });
      });
      const result = await client.closeChannel(CHANNEL_ID, key).then(() => "", (err: Error) => err.message);
      must(closes === 0 && result !== "", "a close was sent without knowing the bill");
      return `no close was sent: "${result.slice(0, 80)}"`;
    },
  },
  {
    id: "S04",
    area: "SDK",
    title: "Closing signs a small shortfall but refuses an inflated bill",
    bug: "a bill slightly above the signed amount left the channel stuck open",
    run: async (code) => {
      const close = async (billed: string) => {
        let paid: string | undefined;
        const { client, key } = scripted(code, (path, body) => {
          if (path.endsWith("/close")) {
            paid = body.finalCommitmentUnits;
            return paid === billed
              ? Response.json({ ok: true })
              : Response.json({ error: "UNPAID_BALANCE_REQUIRES_COMMITMENT" }, { status: 402 });
          }
          return Response.json({ billedUnits: billed, withdrawnUnits: "0", latestCommittedUnits: "500", latestSignatureHex: sign(500, key), status: "OPEN" });
        });
        const error = await client.closeChannel(CHANNEL_ID, key).then(() => "", (err: Error) => err.message);
        return { paid, error };
      };
      const small = await close("572");
      must(small.paid === "572" && !small.error, `72 units short: ${small.error || `sent ${small.paid}`}`);
      const large = await close("40000000");
      must(large.paid === undefined, `an invented bill of 40,000,000 was signed`);
      return "signed for 72 missing units; refused an invented bill of 40,000,000";
    },
  },
  {
    id: "S05",
    area: "SDK",
    title: "Closing a closed channel succeeds",
    seenIn: "0.1.10",
    bug: "a retry after a lost reply failed with INVALID_FINAL_COMMITMENT_SIGNATURE",
    run: async (code) => {
      const h = await local(code, { promptTokens: 1, tokens: ["Hello"] });
      await h.ask("hi", { maxTokens: 10 });
      await h.client.closeChannel(CHANNEL_ID, h.key);
      const again = await h.client.closeChannel(CHANNEL_ID, h.key).catch((err: Error) => err);
      must(!(again instanceof Error), `the second close failed: ${(again as Error).message}`);
      must((again as any).alreadyClosed === true && h.paid.length === 1, `paid ${h.paid.length} times`);
      return "the second close answers alreadyClosed; paid once";
    },
  },
  {
    id: "S06",
    area: "SDK",
    title: "A restarted client continues on a channel with a large history",
    bug: "after 2,000,000 units, a new process took the existing total for an attack and refused to pay",
    run: async (code) => {
      const h = await local(code);
      await h.commit(2_120_000);
      await h.bill(2_120_000);
      const fresh = h.newClient();
      const answer = await h.ask("hi", { maxTokens: 50 }, fresh).catch((err: Error) => err);
      must(!(answer instanceof Error), (answer as Error).message);
      return `continued from 2,120,000 units; the new answer cost ${(answer as any).receipt?.costUnits}`;
    },
  },
  {
    id: "S07",
    area: "SDK",
    title: "The metered fetch pays during long answers and hides payment events",
    bug: "AI SDK and LangChain answers stopped at the first checkpoint, or contained mpp_ events",
    run: async (code) => {
      const h = await local(code, { tokens: words(1500), delayMs: 1, latencyMs: 5 });
      const res = await h.newClient().createMeteredFetch(h.channel)(`${GATEWAY}${CHAT}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: EXPENSIVE,
          stream: true,
          max_tokens: 1500,
          messages: [{ role: "user", content: "hi" }],
        }),
      });
      const text = await res.text();
      const pieces = text.match(/w\d+ /g)?.length ?? 0;
      must(pieces === 1500, `received ${pieces} of 1,500 words`);
      must(!text.includes("mpp_"), "payment events reached the application");
      const payments = h.sent.filter((s) => s.path.endsWith("/commit")).length;
      return `1,500 of 1,500 words, ${payments} payments on the way, no payment events in the output`;
    },
  },
  {
    id: "S08",
    area: "SDK",
    title: "ElizaOS actions read the user's message",
    bug: "every ElizaOS chat failed with 'prompt is required'",
    run: async (code) => {
      const h = await local(code, { tokens: ["Hello"] });
      const plugin = code.plugin.createInferenxAgentPlugin({
        gatewayUrl: GATEWAY,
        network: "testnet",
        channelId: CHANNEL_ID,
        commitmentSecret: h.key.secret(),
        defaultModel: MODEL,
        client: h.client,
      } as never);
      const chat = plugin.actions.find((a: any) => a.name === "INFERENX_CHAT") as any;
      const replies: any[] = [];
      const message = { content: { text: "Say hello", source: "discord" } };
      const result = await chat.handler({}, message, undefined, {}, async (r: any) => replies.push(r));
      must(result.success, result.text);
      must(replies.length === 1, "the agent was not given a reply to post");
      return `answered "${result.text}" and posted it through the callback`;
    },
  },
  {
    id: "S09",
    area: "SDK",
    title: "Offers from official x402 and MPP servers are understood",
    bug: "x402.org refused our payments, and servers built with @stellar/mpp were not recognised",
    run: async (code) => {
      const payTo = Keypair.random().publicKey();
      const x402 = code.sdk.detectPaymentChallenge(
        new Headers(),
        JSON.stringify({
          x402Version: 2,
          accepts: [
            { scheme: "exact", network: "stellar:testnet", asset: USDC_ID, amount: "1000", payTo, extra: { areFeesSponsored: true } },
          ],
        }),
      ) as any;
      must(x402?.feesSponsored === true, "x402: ignored that the facilitator pays the fee");
      const mppOffer = (recipient: string) => {
        const request = Buffer.from(
          JSON.stringify({ amount: "1000", currency: USDC_ID, recipient, methodDetails: { network: "stellar:testnet" } }),
        ).toString("base64url");
        return code.sdk.detectPaymentChallenge(
          new Headers({
            "www-authenticate": `Payment id="abc", realm="shop", method="stellar", intent="charge", request="${request}"`,
          }),
          "",
        ) as any;
      };
      const mpp = mppOffer(payTo);
      must(mpp?.protocol === "mpp-charge" && mpp.amountUnits === 1000n, "MPP: the offer was not recognised");
      must(mppOffer("not-an-address") === null, "MPP: accepted an invalid recipient");
      return "x402 with sponsored fees and a standard MPP charge: both read correctly";
    },
  },
  {
    id: "S10",
    area: "SDK",
    title: "An out-of-sync RPC node is replaced by the fallback",
    seenIn: "0.1.8",
    bug: "a funded account was reported as 'Account not found' and the run stopped",
    run: async (code) => {
      const asked: string[] = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        const { id, method } = (await request.json()) as { id: unknown; method: string };
        asked.push(new URL(request.url).host);
        // An RPC node that lags behind does not know the account.
        const result = method === "getLedgerEntries" ? { entries: [], latestLedger: 1 } : {};
        return Response.json({ jsonrpc: "2.0", id, result });
      }) as typeof fetch;
      try {
        const client = new code.sdk.InferenxClient({
          gatewayUrl: GATEWAY,
          network: "testnet",
          rpcUrl: "https://lagging.example",
          fallbackRpcUrl: "https://fallback.example",
        });
        await client
          .openChannel({
            factoryContractId: CHANNEL_ID,
            assetContractId: ASSET_ID,
            assetCode: "XLM",
            funderKeypair: Keypair.random(),
            recipientPublicKey: Keypair.random().publicKey(),
            initialDepositUnits: 1_000_000n,
          })
          .catch(() => {});
      } finally {
        globalThis.fetch = realFetch;
      }
      must(asked[0] === "lagging.example", `asked ${asked.join(", ") || "nobody"}`);
      must(asked.includes("fallback.example"), "gave up without asking the fallback");
      return "the first node does not know the account, so the second one is asked";
    },
  },
  {
    id: "S11",
    area: "SDK",
    title: "A receipt signed by anyone but the gateway is reported as unverified",
    run: async (code) => {
      const h = await local(code, { tokens: ["Hello"] });
      const forged = await h.ask("hi", { expectedGatewayPublicKey: Keypair.random().publicKey() });
      must(forged.receiptVerified === false, "a receipt from another key was accepted");
      const real = await h.ask("hi", { expectedGatewayPublicKey: h.config.gatewayRecipientPublicKey });
      must(real.receiptVerified === true, "the gateway's own receipt was not accepted");
      return "another key: unverified; the gateway's key: verified";
    },
  },
  {
    id: "S12",
    area: "SDK",
    title: "An RPC node with an internal fault is replaced, and its error can be read",
    seenIn: "0.1.10",
    bug: "a Mainnet top-up failed with '[object Object]', and the fallback was never asked",
    run: async (code) => {
      const asked: string[] = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(String(input), init);
        const { id } = (await request.json()) as { id: unknown };
        asked.push(new URL(request.url).host);
        return Response.json({ jsonrpc: "2.0", id, error: { code: -32603, message: "could not load the ledger" } });
      }) as typeof fetch;
      let shown = "";
      try {
        // Every simulation, submission and status read goes through this function.
        const net = { ...code.sdk.defaultRpcConfig("testnet", "https://faulty.example"), fallbackRpcUrl: "https://fallback.example" };
        await code.rpc
          .withRpcFallback(net, "simulate", (server) => server.getLatestLedger())
          .catch((err: unknown) => (shown = String(err)));
      } finally {
        globalThis.fetch = realFetch;
      }
      must(asked[0] === "faulty.example", `asked ${asked.join(", ") || "nobody"}`);
      must(asked.includes("fallback.example"), `gave up without asking the fallback: ${shown}`);
      must(shown.includes("could not load the ledger"), `the error was shown as "${shown}"`);
      return `asked the second node too; when both fail: "${shown}"`;
    },
  },
  {
    id: "S13",
    area: "SDK",
    title: "A request's cost limit is not used up by what an earlier answer still owes",
    seenIn: "0.1.10",
    bug: "after an answer that cost a little more than was signed, the next request with a small limit was refused",
    run: async (code) => {
      // The model counts far more prompt tokens than were estimated, so the first bill passes what was signed.
      const h = await local(code, { promptTokens: 3_000, tokens: words(30) });
      const client = h.newClient();
      const first = (await h.ask("hi", { maxTokens: 50 }, client)) as any;
      const limit = 3_000n;
      const second = (await h.ask("hi", { maxTokens: 50, maxCostUnitsPerRequest: limit }, client).catch((err: Error) => err)) as any;
      must(!(second instanceof Error), second.message);
      must(BigInt(second.receipt.costUnits) <= limit, `limit ${limit}, cost ${second.receipt.costUnits}`);
      return `the first answer cost ${first.receipt.costUnits} units; the second started and cost ${second.receipt.costUnits} of ${limit}`;
    },
  },
  {
    id: "S14",
    area: "SDK",
    title: "Receipts cannot lift a request's spending cap",
    seenIn: "0.1.13",
    bug: "a gateway that sent 500 receipts for one answer got 500,000 units signed under a cap of 1,000",
    run: async (code) => {
      const cap = 1_000n;
      const gateway = Keypair.random();
      const receipt = (signer: Keypair) => ({
        ...code.shared.signReceipt(
          {
            requestId: "req_1", channelId: CHANNEL_ID, model: "m", promptTokens: 1, completionTokens: 1,
            costUnits: "1000", cumulativeCommittedUnits: "0", timestamp: new Date().toISOString(),
          },
          signer as never,
        ),
      });
      const wrongKey = { ...receipt(Keypair.random()), gatewayPublicKey: gateway.publicKey() };
      const seen: string[] = [];
      for (const [name, sent] of [["valid receipts", receipt(gateway)], ["receipts with a wrong signature", wrongKey]] as const) {
        for (const metered of [false, true]) {
          let most = 0n;
          let answers = 0;
          const { client, key } = scripted(code, (path, body) => {
            if (path.endsWith("/commit")) {
              const units = BigInt(body.cumulativeAmountUnits);
              if (units > most) most = units;
              return Response.json({ ok: true });
            }
            if (path !== CHAT) return Response.json({ latestCommittedUnits: "0" });
            const required = answers === 0 ? 100n : 500_000n;
            if (most < required) return Response.json({ requiredCumulativeUnits: String(required), currentCommittedUnits: "0" }, { status: 402 });
            answers += 1;
            const events = `event: mpp_receipt\ndata: ${JSON.stringify(sent)}\n\n`.repeat(500);
            return new Response(`data: {"choices":[{"delta":{"content":"x"},"finish_reason":"stop"}]}\n\n${events}data: [DONE]\n\n`, {
              headers: { "content-type": "text/event-stream" },
            });
          });
          const messages = [{ role: "user" as const, content: "x" }];
          const fetchIt = client.createMeteredFetch({ channelId: CHANNEL_ID, commitmentKeypair: key, maxCostUnitsPerRequest: cap });
          const chat = async () =>
            metered
              ? (await fetchIt(`http://gateway.local${CHAT}`, { method: "POST", body: JSON.stringify({ model: "m", stream: true, messages }) })).text()
              : client.chatCompletionsStream({ channelId: CHANNEL_ID, commitmentKeypair: key, model: "m", messages, maxCostUnitsPerRequest: cap });
          await chat();
          await Promise.resolve(chat()).catch(() => {});
          must(most <= cap * 2n, `500 ${name}, ${metered ? "metered fetch" : "stream API"}: signed ${most} units in 2 requests of at most ${cap}`);
          seen.push(String(most));
        }
      }
      return `4 attacks with 500 receipts each: at most ${seen.map(Number).reduce((a, b) => Math.max(a, b))} units signed`;
    },
  },
  {
    id: "S15",
    area: "SDK",
    title: "Closing or settling never signs for a bill that the user's own use does not explain",
    seenIn: "0.1.13",
    bug: "a channel that was never used signed away 1,000,000 units at close, and again at every settle",
    run: async (code) => {
      let billed = 0n;
      let agreed = 0n;
      const signed: bigint[] = [];
      const make = (): ReturnType<typeof scripted> =>
        scripted(code, (path, body) => {
          if (path.endsWith("/close") || path.endsWith("/settle")) {
            if (body.finalCommitmentUnits) signed.push(BigInt(body.finalCommitmentUnits));
            return Response.json({ ok: true });
          }
          return Response.json({
            billedUnits: String(billed), withdrawnUnits: "0", status: "OPEN", latestCommittedUnits: String(agreed),
            ...(agreed > 0n ? { latestSignatureHex: sign(agreed, current.key) } : {}),
          });
        });
      let current: ReturnType<typeof scripted> = make();
      const most = () => signed.reduce((a, b) => (a > b ? a : b), 0n);

      billed = 1_000_000n;
      await current.client.closeChannel(CHANNEL_ID, current.key).catch(() => {});
      must(most() === 0n, `an unused channel signed ${most()} units at close`);
      for (let i = 1n; i <= 5n; i += 1n) {
        billed = i * 1_000_000n;
        await current.client.settleChannel(CHANNEL_ID, current.key).catch(() => {});
      }
      must(most() === 0n, `an unused channel signed ${most()} units in 5 settles`);

      // The allowance for a used channel is small, and there is only one.
      current = make();
      agreed = 100_000n;
      for (let i = 0; i < 20; i += 1) {
        billed = (most() || agreed) + 20_000n;
        await current.client.closeChannel(CHANNEL_ID, current.key).catch(() => {});
      }
      must(most() <= 125_000n, `after signing 100,000 units, 20 closes got ${most()}`);
      return `unused channel: nothing signed; 100,000 units agreed: at most ${most()} after 20 inflated closes`;
    },
  },
  {
    id: "S16",
    area: "Payments",
    title: "An expired payment request is refused",
    seenIn: "0.1.13",
    bug: "checkout signed a payment for an offer that had expired an hour earlier",
    run: async (code) => {
      const offer = (expires: string) =>
        new Response("", {
          status: 402,
          headers: {
            "www-authenticate": `Payment id="abc", realm="shop", method="stellar", intent="charge", expires="${expires}", request="${Buffer.from(
              JSON.stringify({ amount: "1000", currency: USDC_ID, recipient: Keypair.random().publicKey(), methodDetails: { network: "stellar:testnet" } }),
            ).toString("base64url")}"`,
          },
        });
      const buy = (expires: string, dryRun: boolean) =>
        code.sdk
          .executeStellarCheckout({
            url: "https://shop.example/item", network: "testnet", payerKeypair: Keypair.random(), dryRun,
            fetchImpl: async () => offer(expires),
          } as never)
          .then(() => "", (err: Error) => err.message);
      const hour = 3_600_000;
      const late = await buy(new Date(Date.now() - hour).toISOString(), true);
      must(/expired/i.test(late), `an offer that expired an hour ago: ${late || "accepted"}`);
      const fine = await buy(new Date(Date.now() + hour).toISOString(), true);
      must(!fine, `a valid offer was refused: ${fine}`);
      return `refused: "${late}"`;
    },
  },
  {
    id: "S17",
    area: "Payments",
    title: "Paying a shop asks a second RPC node when the public one fails",
    seenIn: "0.1.13",
    bug: "one busy public node was enough to stop an x402 or MPP payment",
    run: async (code) =>
      withNodes({}, async (asked) => {
        const request = Buffer.from(
          JSON.stringify({ amount: "1000", currency: ASSET_ID, recipient: Keypair.random().publicKey(), methodDetails: { network: "stellar:testnet" } }),
        ).toString("base64url");
        await code.sdk
          .executeStellarCheckout({
            url: "https://shop.example/item",
            network: "testnet",
            funderKeypair: Keypair.random(),
            fetchImpl: async () =>
              new Response("", { status: 402, headers: { "www-authenticate": `Payment id="abc", realm="shop", method="stellar", intent="charge", request="${request}"` } }),
          } as never)
          .catch(() => undefined);
        must(asked.length > 0, "no node was asked");
        must(asked.includes("testnet-api.inferenx.incepture.dev"), `asked only ${[...new Set(asked)].join(", ")}`);
        return `asked ${[...new Set(asked)].join(", then ")}`;
      }),
  },
  // ---------------------------------------------------------------- CLI
  {
    id: "C01",
    area: "CLI",
    title: "If registration fails after the deposit, the channel's keys are kept",
    bug: "the command printed an error and the keys were gone, together with the way to the deposit",
    run: async (code) => {
      const session = join(mkdtempSync(join(tmpdir(), "ifx-")), "session.json");
      const channel = {
        channelId: CHANNEL_ID,
        txHash: "a".repeat(64),
        explorerUrl: "https://example.org",
        contractUrl: "https://example.org",
        commitmentKeypair: Keypair.random(),
      };
      const funder = Keypair.random();
      const failure = () => {
        throw new Error("registerChannel failed (503)");
      };
      const result = await cli(
        code,
        ["open", "--network", "testnet", "--session", session, "--funder-secret", funder.secret()],
        {
          getHealth: async () => ({
            channelFactoryContract: FACTORY_ID,
            gatewayRecipientPublicKey: funder.publicKey(),
          }),
          listAssets: async () => ({ data: [{ code: "XLM", contractId: ASSET_ID, enabled: true }] }),
          registerChannel: async () => failure(),
          // The deposit is on-chain at this point; only the gateway's answer is missing.
          openChannel: async (params: any) => {
            await params.onOpened?.(channel);
            if (!params.skipRegister) failure();
            return { ...channel, gatewayChannel: {} };
          },
        },
      );
      must(result.error, "the failed registration was not reported");
      must(existsSync(session), "the keys were not saved");
      const saved = JSON.parse(readFileSync(session, "utf8"));
      must(saved.commitmentSecret === channel.commitmentKeypair.secret(), "the channel key is missing");
      return "keys saved before registering; the error says how to retry or take the deposit back";
    },
  },
  {
    id: "C02",
    area: "CLI",
    title: "Chat output keeps the answer's indentation",
    bug: "leading spaces were dropped, which broke Python and YAML answers",
    run: async (code) => {
      const { stdout } = await cliChat(code, ["\n", "    ", "def f():", "\n        return 1"]);
      must(stdout === "    def f():\n        return 1\n", `printed ${JSON.stringify(stdout)}`);
      return "'    def f():' keeps its four spaces";
    },
  },
  {
    id: "C03",
    area: "CLI",
    title: "A model cannot control the terminal",
    bug: "an answer could clear the screen or change the window title",
    run: async (code) => {
      const restore = setTerminal(true, true);
      try {
        const { stdout } = await cliChat(code, ["Hi\x1b[2J\x1b]0;hacked\x07 there"]);
        must(!stdout.includes("\x1b[2J") && !stdout.includes("\x1b]0;"), "escape codes reached the terminal");
      } finally {
        restore();
      }
      return "clear-screen and title codes removed";
    },
  },
  {
    id: "C04",
    area: "CLI",
    title: "An empty answer is explained",
    bug: "the CLI printed a blank line and reported success",
    run: async (code) => {
      const { stderr } = await cliChat(code, ["\n"]);
      must(/no visible text/i.test(stderr), "no explanation");
      return stderr.split("\n").find((l) => /no visible text/i.test(l))!;
    },
  },
  {
    id: "C06",
    area: "CLI",
    title: "Options may come first, and bad numbers are reported",
    bug: "`--network testnet models` was rejected, and `models --limit abc` printed nothing",
    run: async (code) => {
      const client = { listModels: async () => ({ data: [{ id: "some/model", inputPriceUsdPer1M: "1", outputPriceUsdPer1M: "1" }] }) };
      const first = await cli(code, ["--network", "testnet", "models"], client);
      must(first.stdout.includes("some/model"), `options first: ${first.error ?? first.stderr ?? "no output"}`);
      const bad = await cli(code, ["models", "--limit", "abc"], client);
      must(/limit/i.test(bad.error ?? ""), "--limit abc was accepted silently");
      return `options first: works; --limit abc: "${bad.error}"`;
    },
  },
  {
    id: "C07",
    area: "CLI",
    title: "The local proxy refuses requests that did not come from this computer",
    run: async (code) => {
      const h = await local(code, { tokens: ["Hello"] });
      const proxy = await code.proxy.startInferenxProxy({
        client: h.client,
        gatewayUrl: GATEWAY,
        network: "testnet",
        channelId: CHANNEL_ID,
        assetCode: "XLM",
        commitmentKeypair: h.key,
        port: 0,
        apiKey: "local-key",
        log: () => {},
      } as never);
      const call = (headers: Record<string, string>) =>
        new Promise<{ status: number; text: string }>((resolvePromise, reject) => {
          const req = httpRequest(
            { host: "127.0.0.1", port: proxy.port, path: CHAT, method: "POST", headers: { "content-type": "application/json", ...headers } },
            (res) => {
              let text = "";
              res.on("data", (d) => (text += d));
              res.on("end", () => resolvePromise({ status: res.statusCode ?? 0, text }));
            },
          );
          req.on("error", reject);
          req.end(JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "hi" }] }));
        });
      try {
        const auth = { authorization: "Bearer local-key" };
        const good = await call(auth);
        must(good.status === 200 && good.text.includes("Hello"), `own request: ${good.status} ${good.text}`);
        const noKey = await call({});
        must(noKey.status === 401, `without the key: ${noKey.status}`);
        const rebinding = await call({ ...auth, host: "evil.example" });
        must(rebinding.status >= 400, `with a foreign Host header: ${rebinding.status}`);
        return `own request 200; without the key ${noKey.status}; foreign Host header ${rebinding.status}`;
      } finally {
        await proxy.close();
      }
    },
  },
  {
    id: "C08",
    area: "CLI",
    title: "`wallet` commands ask the gateway's RPC when the public node fails",
    seenIn: "0.1.10",
    bug: "on Mainnet, `wallet pause` ended with 'Account not found' for an account that exists",
    run: async (code) =>
      withNodes({}, async (asked) => {
        const wallet = CHANNEL_ID;
        await cli(code, ["wallet", "pause", wallet, "--network", "testnet", "--gateway", "http://127.0.0.1:8787", "--owner-secret", Keypair.random().secret()], {});
        const gateway = "127.0.0.1:8787";
        must(asked.length > 0, "no node was asked");
        must(asked.includes(gateway), `asked only ${[...new Set(asked)].join(", ")}`);
        return `asked ${[...new Set(asked)].join(", then ")}`;
      }),
  },
  {
    id: "C09",
    area: "CLI",
    title: "A misspelled option is refused instead of ignored",
    seenIn: "0.1.13",
    bug: "`chat --max-cost 5` ran without any limit, because the option is `--max-cost-units`",
    run: async (code) => {
      let asked = 0;
      const client = { getHealth: async () => ({}), chatCompletionsStream: async () => ((asked += 1), { costLimit: null, receipt: null, finishReason: "stop", checkpoints: [], content: "x" }) };
      const { error, stderr } = await cli(code, ["chat", "hi", "--channel", CHANNEL_ID, "--commitment-secret", Keypair.random().secret(), "--max-cost", "5"], client);
      must(asked === 0, "the chat ran without a limit");
      const shown = error ?? stderr;
      must(shown.includes("--max-cost-units"), `the message does not name the right option: ${shown}`);
      return `"${shown}"`;
    },
  },
  {
    id: "C10",
    area: "CLI",
    title: "A model cannot overwrite text that is already on the line",
    seenIn: "0.1.13",
    bug: "a carriage return in an answer reached the terminal",
    run: async (code) => {
      const restore = setTerminal(true, true);
      try {
        const { stdout } = await cliChat(code, ["Pay 100\rPay 1  ", "\nline\r", "\nend"], { NO_COLOR: "1" });
        must(!stdout.includes("\r"), "a carriage return reached the terminal");
        must(stdout.includes("\nline\nend"), "line breaks were lost");
      } finally {
        restore();
      }
      return "removed, and Windows line breaks still work";
    },
  },
  {
    id: "C11",
    area: "CLI",
    title: "On Testnet, the models that Testnet accepts come first",
    seenIn: "0.1.13",
    bug: "`models --limit 1` showed openai/gpt-4o-mini, which Testnet refuses",
    run: async (code) => {
      const price = { inputPriceUsdPer1M: "0", outputPriceUsdPer1M: "0", contextWindow: 1 };
      const client = { listModels: async () => ({ data: [{ id: "openai/gpt-4o-mini", ...price }, { id: "some/model:free", ...price }] }) };
      const { stdout } = await cli(code, ["models", "--limit", "1", "--network", "testnet"], client);
      must(stdout.includes(":free"), `showed ${stdout.trim().split(" ")[0]}`);
      const mainnet = await cli(code, ["models", "--limit", "1", "--network", "mainnet"], client);
      must(mainnet.stdout.includes("gpt-4o-mini"), "Mainnet's order changed");
      return "a free model first on Testnet; Mainnet unchanged";
    },
  },
  {
    id: "G25",
    area: "Gateway",
    title: "A payment far above the bill is refused, so a dispute cannot take it",
    seenIn: "0.1.15",
    bug: "3,000,000 units were prepaid for a bill of 10,000, and a dispute took all of them",
    run: async (code) => {
      const h = await local(code);
      const path = `/v1/channels/${CHANNEL_ID}/commit`;
      const pay = async (units: number) => {
        const body = JSON.stringify({ cumulativeAmountUnits: String(units), commitmentSignatureHex: sign(units, h.key), signatureHex: sign(units, h.key) });
        const res = await h.app.request(path, h.signed(path, body));
        return res.ok ? "accepted" : errorCode(res);
      };
      const large = await pay(3_000_000);
      must(large === "COMMITMENT_TOO_FAR_AHEAD", `3,000,000 units on an unused channel: ${large}`);
      must((await pay(5_000)) === "accepted", "a small prepayment of 5,000 units was refused");
      await h.bill(10_000);
      must((await pay(3_000_000)) !== "accepted", "3,000,000 units for a bill of 10,000 were accepted");
      const hosted = await h.mcp(
        "inferenx_chat",
        { channelId: CHANNEL_ID, model: MODEL, prompt: "hi", systemPrompt: "", maxTokens: 64, authNonce: "nonce-g25-0001" },
        { commitmentCumulativeUnits: "3000000", commitmentSignatureHex: sign(3_000_000, h.key) },
      );
      must(hosted.isError && /far above/.test(hosted.text), `hosted MCP: ${hosted.text.slice(0, 160)}`);
      must((await h.status()).signed === 5_000n, "a refused payment was stored");

      // What the gateway asks for itself always passes, also for expensive and parallel requests.
      const fresh = await local(code, { tokens: words(300) });
      const answers = await Promise.all(
        Array.from({ length: 12 }, () => fresh.ask("hi", { model: EXPENSIVE, maxTokens: 2000, mode: "turn-based", maxDeltaUnitsPerCheckpoint: 50_000_000n, maxCostUnitsPerRequest: 50_000_000n }, fresh.newClient())),
      );
      must(answers.every((a) => a.finishReason === "stop"), `12 expensive requests at once: ${answers.map((a) => a.finishReason).join(", ")}`);
      return "refused by the API and by hosted MCP; 12 expensive requests at once still work";
    },
  },
  {
    id: "G26",
    area: "Gateway",
    title: "When the free answers of the day are used up, callers hear when to come back",
    seenIn: "0.1.15",
    bug: "HTTP 502 without Retry-After, and hosted MCP showed OpenRouter's raw error as retryable",
    run: async (code) => {
      const openRouter = JSON.stringify({ error: { message: "Rate limit exceeded: free-models-per-day-high-balance. ", code: 429, metadata: { secret: "detail" } } });
      const free = { id: "test/model:free", name: "Free", context_length: 8192, pricing: { prompt: "0", completion: "0" }, architecture: { input_modalities: ["text"], output_modalities: ["text"] } };
      let asked = 0;
      const h = await local(code, { openRouter, openRouterStatus: 429, openRouterModels: [free], onModelRequest: () => (asked += 1) });
      await h.commit(5_000);
      const chat = () => {
        const body = JSON.stringify({ model: free.id, max_tokens: 16, messages: [{ role: "user", content: `hi ${Math.random()}` }] });
        return h.app.request(CHAT, h.signed(CHAT, body));
      };
      for (const time of ["first", "second"]) {
        const res = await chat();
        const wait = Number(res.headers.get("retry-after"));
        const text = await res.text();
        must(res.status === 503 && wait > 0 && wait <= 86_400, `${time} answer: HTTP ${res.status}, Retry-After ${wait || "missing"}`);
        must(text.includes("00:00 UTC") && !text.includes("detail"), `${time} answer: ${text.slice(0, 160)}`);
      }
      must(asked === 1, `the provider was asked ${asked} times`);
      const hosted = await h.mcp("inferenx_chat", { channelId: CHANNEL_ID, model: free.id, prompt: "hi", systemPrompt: "", maxTokens: 16, authNonce: "nonce-g26-0001" });
      must(hosted.isError && hosted.text.includes("00:00 UTC") && !/openrouter upstream/i.test(hosted.text), `hosted MCP: ${hosted.text.slice(0, 160)}`);
      must(hosted.data?.retryable === false, "hosted MCP calls it retryable");
      must((await h.status()).billed === 0n, "a refused request was billed");
      return "HTTP 503 with Retry-After, the same clear message on hosted MCP, nothing billed";
    },
  },
  {
    id: "G27",
    area: "Gateway",
    title: "One user cannot use up the free answers of everyone",
    seenIn: "0.1.15",
    bug: "a single channel could take all 1,000 free answers of the day",
    run: async (code) => {
      const free = { id: "test/model:free", name: "Free", context_length: 8192, pricing: { prompt: "0", completion: "0" }, architecture: { input_modalities: ["text"], output_modalities: ["text"] } };
      const h = await local(code, {
        tokens: ["ok"], openRouterModels: [free],
        env: { FREE_ANSWERS_PER_CHANNEL_PER_DAY: "3", FREE_ANSWERS_PER_ADDRESS_PER_DAY: "3" },
      });
      await h.commit(5_000);
      const codes: number[] = [];
      let last: Response | undefined;
      for (let i = 0; i < 4; i += 1) {
        const body = JSON.stringify({ model: free.id, max_tokens: 16, messages: [{ role: "user", content: `hi ${i}` }] });
        last = await h.app.request(CHAT, h.signed(CHAT, body));
        codes.push(last.status);
      }
      must(codes.join() === "200,200,200,429", `with a limit of 3: ${codes.join(", ")}`);
      must(Number(last!.headers.get("retry-after")) > 0, "no Retry-After");
      const hosted = await h.mcp("inferenx_chat", { channelId: CHANNEL_ID, model: free.id, prompt: "hi", systemPrompt: "", maxTokens: 16, authNonce: "nonce-g27-0001" });
      must(hosted.isError && /free answers/.test(hosted.text), "hosted MCP gave the channel another free answer");
      return "with a limit of 3, the fourth answer is HTTP 429 with Retry-After, also on hosted MCP";
    },
  },
  {
    id: "G28",
    area: "Gateway",
    title: "A sponsored open waits for a Stellar node that is a ledger behind",
    seenIn: "0.1.15",
    bug: "a node that had not seen a new account yet made the open fail with 'verify stablecoin balance'",
    run: async (code) => {
      const gateway = Keypair.random();
      const funder = Keypair.random();
      const config = code.gateway.loadGatewayConfig({
        NODE_ENV: "development", CHAIN_NETWORK: "testnet", UPSTREAM_PROVIDER: "mock", CHAIN_RPC_URL: "https://node.example",
        GATEWAY_SIGNER_SECRET_KEY: gateway.secret(), GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
      } as never);
      const tx = new TransactionBuilder(new Account(funder.publicKey(), "1"), { fee: "40000", networkPassphrase: config.networkPassphrase })
        .addOperation(
          new Contract(config.channelFactoryContract).call(
            "open",
            nativeToScVal(Buffer.alloc(32, 7), { type: "bytes" }),
            nativeToScVal(ASSET_ID, { type: "address" }),
            nativeToScVal(funder.publicKey(), { type: "address" }),
            nativeToScVal(Keypair.random().rawPublicKey(), { type: "bytes" }),
            nativeToScVal(gateway.publicKey(), { type: "address" }),
            nativeToScVal(10_000_000n, { type: "i128" }),
            nativeToScVal(config.minRefundWaitingPeriodLedgers, { type: "u32" }),
          ),
        )
        .setTimeout(60)
        .build();
      tx.sign(funder);
      const open = async (failures: number) => {
        let simulations = 0;
        const node = (method: string) => {
          if (method !== "simulateTransaction") return { status: "ERROR", hash: "a".repeat(64), latestLedger: 2 };
          simulations += 1;
          return simulations <= failures
            ? { error: "HostError: Error(Storage, MissingValue)", events: [], latestLedger: 1 }
            : { minResourceFee: "40000", events: [], latestLedger: 2, transactionData: new SorobanDataBuilder().build().toXDR("base64"), results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }] };
        };
        const quiet = console.error;
        console.error = () => {};
        try {
          return await withNodes({ "node.example": node }, () =>
            new code.gateway.RpcChainChannelService(config).sponsorOpenChannel(tx.toXDR()).then(() => "opened", (err: Error & { code?: string }) => err.code ?? err.message),
          );
        } finally {
          console.error = quiet;
        }
      };
      // The stand-in node refuses to submit, which shows that the simulation was passed.
      const behind = await open(1);
      must(/rejected/.test(behind), `with a node one ledger behind: ${behind}`);
      const broken = await open(99);
      must(broken === "SIMULATION_FAILED", `a transaction that really fails: ${broken}`);
      return "passed on the second look, and a transaction that really fails is still refused";
    },
  },
  {
    id: "S18",
    area: "CLI",
    title: "Trying to close again and again never signs more than one extra quarter",
    seenIn: "0.1.15",
    bug: "each `inferenx close` forgot the last one and signed a quarter more: 1,525,877 units where 400,000 were agreed",
    run: async (code) => {
      const key = Keypair.random();
      const agreed = 400_000n;
      const signFor = (units: bigint) =>
        hex(key.sign(Buffer.from(code.shared.buildCommitmentPayload({ channelId: CHANNEL_ID, cumulativeAmountUnits: units, networkPassphrase: "Test SDF Network ; September 2015" }))));
      let committed = agreed;
      const dir = mkdtempSync(join(tmpdir(), "ifx-close-"));
      const session = join(dir, "session.json");
      writeFileSync(session, JSON.stringify({ gatewayUrl: "http://gateway.local", network: "testnet", assetCode: "XLM", channelId: CHANNEL_ID, commitmentSecret: key.secret() }));
      const realFetch = globalThis.fetch;
      // A gateway that keeps every signature, says the close failed, and raises the bill.
      globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
        if (new URL(String(url)).pathname.endsWith("/close")) {
          const units = BigInt(JSON.parse(String(init?.body)).finalCommitmentUnits);
          if (units > committed) committed = units;
          return Response.json({ error: "TEMPORARY", message: "try again" }, { status: 500 });
        }
        return Response.json({
          status: "OPEN", assetCode: "XLM", withdrawnUnits: "0", billedUnits: String(committed + committed / 4n),
          latestCommittedUnits: String(committed), latestSignatureHex: signFor(committed),
        });
      }) as typeof fetch;
      let last = "";
      try {
        for (let i = 0; i < 6; i += 1) last = (await cli(code, ["close", "--session", session])).error ?? "";
      } finally {
        globalThis.fetch = realFetch;
      }
      must(committed > agreed, `the first close did not get as far as signing: ${last}`);
      must(committed <= 500_000n, `400,000 units agreed, ${committed} signed after 6 runs`);
      must(/Refusing to sign/.test(last), `the last run said: ${last}`);
      return `400,000 units agreed, at most ${committed} signed after 6 runs of \`inferenx close\``;
    },
  },
  {
    id: "S19",
    area: "Payments",
    title: "An expiry written as a number is understood, and one that is no time is refused",
    seenIn: "0.1.15",
    bug: "checkout paid an expired offer when the shop wrote the time in seconds, and any offer with an unreadable time",
    run: async (code) => {
      const request = Buffer.from(
        JSON.stringify({ amount: "1000", currency: USDC_ID, recipient: Keypair.random().publicKey(), methodDetails: { network: "stellar:testnet" } }),
      ).toString("base64url");
      const buy = (expires: string) =>
        code.sdk
          .executeStellarCheckout({
            url: "https://shop.example/item", network: "testnet", payerKeypair: Keypair.random(), dryRun: true,
            fetchImpl: async () => new Response("", { status: 402, headers: { "www-authenticate": `Payment id="abc", realm="shop", method="stellar", intent="charge", expires="${expires}", request="${request}"` } }),
          } as never)
          .then(() => "accepted", (err: Error) => err.message);
      const at = (minutes: number) => Date.now() + minutes * 60_000;
      const refused = {
        "seconds, an hour ago": String(Math.floor(at(-60) / 1000)),
        "milliseconds, an hour ago": String(at(-60)),
        "not a time": "soon",
        "a text with a year": "offer 2099",
        "a small number": "300",
      };
      for (const [name, value] of Object.entries(refused)) {
        const answer = await buy(value);
        must(/expired|not a time/.test(answer), `${name} (${value}): ${answer}`);
      }
      for (const value of [String(Math.floor(at(60) / 1000)), String(at(60)), new Date(at(60)).toISOString(), new Date(at(60)).toUTCString()]) {
        const answer = await buy(value);
        must(answer === "accepted", `valid for another hour (${value}): ${answer}`);
      }
      return `refused: ${Object.keys(refused).join("; ")}`;
    },
  },
  {
    id: "C12",
    area: "CLI",
    title: "`checkout --method` works like `-X`",
    seenIn: "0.1.15",
    bug: "the help lists --method, and the CLI answered 'Unknown option --method'",
    run: async (code) => {
      const seen: string[] = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => (seen.push(init?.method ?? "GET"), new Response("free page"))) as typeof fetch;
      try {
        for (const form of ["-X", "--method"]) {
          const { error } = await cli(code, ["checkout", "https://shop.example/free", form, "DELETE", "--raw"]);
          must(!error, `${form}: ${error}`);
        }
      } finally {
        globalThis.fetch = realFetch;
      }
      must(seen.length === 2 && seen.every((m) => m === "DELETE"), `the shop was asked with ${seen.join(", ")}`);
      return "both forms send the method";
    },
  },
  {
    id: "C13",
    area: "CLI",
    title: "A spending limit that cannot be read stops the command",
    seenIn: "0.1.15",
    bug: "`-max-cost-units 5` became part of the prompt and nothing was limited; `abc` gave 'Cannot convert abc to a BigInt'",
    run: async (code) => {
      let asked = 0;
      const client = { getHealth: async () => ({}), chatCompletionsStream: async () => ((asked += 1), { costLimit: null, receipt: null, finishReason: "stop", checkpoints: [], content: "x" }) };
      const chat = async (...args: string[]) =>
        (await cli(code, ["chat", ...args, "--channel", CHANNEL_ID, "--commitment-secret", Keypair.random().secret()], client)).error ?? "accepted";
      const wrong = [["-max-cost-units", "5", "hi"], ["\u2014max-cost-units", "5", "hi"], ["hi", "--max-cost-units", "abc"], ["hi", "--max-cost-units", "0.5"], ["hi", "--max-cost-units="], ["hi", "--max-cost-units"]];
      const said: string[] = [];
      for (const args of wrong) {
        const answer = await chat(...args);
        must(asked === 0, `\`${args.join(" ")}\` ran without a limit`);
        must(/--max-cost-units/.test(answer) && !/BigInt/.test(answer), `\`${args.join(" ")}\`: ${answer}`);
        said.push(answer);
      }
      for (const args of [["what", "is", "-5", "+", "3"], ["Explain the -max-cost option"], ["hi", "-", "there"], ["hi", "--max-cost-units", "5000"]]) {
        must((await chat(...args)) === "accepted", `refused an ordinary prompt: ${args.join(" ")}`);
      }
      return `"${said[0]}"`;
    },
  },
  {
    id: "C14",
    area: "CLI",
    title: "A new agent wallet does not destroy the key of the last one",
    seenIn: "0.1.17",
    bug: "`wallet deploy` wrote over ~/.inferenx/wallet.json, even with INFERENX_CONFIG_DIR set, so running our own tests could cost a user the key of their wallet",
    run: async (code) => {
      const keys = (await import(pathToFileURL(join(code.root, "packages/cli/dist/stellar-keys.js")).href)) as typeof import("../../../packages/cli/src/stellar-keys.js");
      const dir = mkdtempSync(join(tmpdir(), "ifx-"));
      const restore = setEnv({ INFERENX_CONFIG_DIR: dir });
      const path = keys.defaultWalletSessionPath();
      restore();
      const file = join(dir, "wallet.json");
      const wallet = (id: string) => ({ walletContractId: id, network: "testnet" as const, agentSecret: Keypair.random().secret() }) as never;
      const [first, second] = [wallet(CHANNEL_ID), wallet(ASSET_ID)] as Array<{ agentSecret: string }>;
      keys.saveWalletSession(first as never, file);
      keys.saveWalletSession(second as never, file);
      const saved = readdirSync(dir).map((name) => readFileSync(join(dir, name), "utf8"));
      must(saved.some((text) => text.includes(first!.agentSecret)), "the first wallet's agent key is gone");
      must(readFileSync(file, "utf8").includes(second!.agentSecret), "the new wallet was not saved");
      must(path === file, `INFERENX_CONFIG_DIR was ignored: ${path}`);
      return "both keys are on disk, in the folder that INFERENX_CONFIG_DIR names";
    },
  },
  {
    id: "C15",
    area: "CLI",
    title: "Programs that read both output streams get the answer in one piece",
    seenIn: "0.1.17",
    bug: "payment lines and headings were written between the words, so a captured answer was torn apart",
    run: async (code) => {
      const checkpoint = (n: number) => ({ streamId: "s", channelId: CHANNEL_ID, tokensEmitted: n, requiredCumulativeUnits: String(n), deadlineMs: 1000 });
      const seen: string[] = [];
      const restore = [setEnv({ NO_COLOR: "1", FORCE_COLOR: undefined }), setTerminal(false, false)];
      try {
        await code.cli.runCli(["chat", "hi", "--channel", CHANNEL_ID, "--commitment-secret", Keypair.random().secret()], {
          stdout: (s: string) => void seen.push(`out:${s}`),
          stderr: (s: string) => void seen.push(`err:${s}`),
          client: {
            getHealth: async () => ({}),
            chatCompletionsStream: async (params: any) => {
              params.onCheckpoint(checkpoint(1));
              for (const [i, word] of ["Pay", "ment", " channels", " work."].entries()) {
                params.onToken(word);
                params.onCheckpoint(checkpoint(i + 2));
              }
              return { costLimit: null, receipt: null, finishReason: "stop", checkpoints: [], content: "" };
            },
          } as never,
        });
      } finally {
        for (const undo of restore) undo();
      }
      const lines = seen.filter((s) => !/security warning/i.test(s));
      const [from, to] = [lines.findIndex((s) => s.startsWith("out:")), lines.findLastIndex((s) => s.startsWith("out:"))];
      const between = lines.slice(from, to).filter((s) => s.startsWith("err:"));
      must(between.length === 0, `written inside the answer: ${JSON.stringify(between[0])}`);
      must(lines.filter((s) => s.includes("[mpp_checkpoint]")).length === 5, "a payment line is missing");
      return "the whole answer, then 5 payment lines";
    },
  },
  // ---------------------------------------------------------------- CI
  {
    id: "A01",
    area: "CI",
    title: "The PR review action finds the diff after the base branch moved on",
    bug: "it said 'no diff to review' and skipped the review without an error",
    run: async (code) => {
      if (process.platform === "win32") throw new Inconclusive("needs bash");
      const { output, log } = runReviewAction(code);
      must(output.includes("+export const add = (a, b) => a - b;"), log);
      return "the changed line reached the model";
    },
  },
  {
    id: "A02",
    area: "CI",
    title: "The PR review action never runs code from the pull request",
    seenIn: "0.1.13",
    bug: "it started npx inside the pull request, whose own .npmrc or node_modules could replace our CLI and read the token",
    run: async (code) => {
      if (process.platform === "win32") throw new Inconclusive("needs bash");
      const { ranIn, checkout, log } = runReviewAction(code);
      must(ranIn, log);
      must(realpathSync(checkout) !== ranIn && !ranIn.startsWith(realpathSync(checkout)), "npx ran inside the checked-out pull request");
      return "npx ran in an empty folder";
    },
  },
  // ---------------------------------------------------------------- External audit of 31 December
  {
    id: "M08",
    area: "MCP",
    title: "The local server tops up only its own channels",
    seenIn: "0.1.17",
    bug: "a model that had read a malicious text could send the owner's money into any contract with a top_up function",
    run: async (code) => {
      const { call, moved, restore } = await mcpTreasury(code);
      try {
        const thief = stellar.StrKey.encodeContract(Buffer.alloc(32, 66));
        await call("inferenx_top_up", { channelId: thief, amountDecimal: "500" });
        must(moved.length === 0, `${moved[0]?.units} units went to a contract that is no channel of ours`);
        const open = await call("inferenx_open_channel", { depositDecimal: "1" });
        if (open.failed) throw new Error(open.text);
        const top = await call("inferenx_top_up", { amountDecimal: "1" });
        if (top.failed) throw new Error(top.text);
        const rest = await Promise.all([1, 2, 3, 4].map(() => call("inferenx_top_up", { amountDecimal: "1.5" })));
        const total = moved.reduce((sum, m) => sum + m.units, 0n);
        must(total <= 50_000_000n && rest.some((r) => r.failed), `${total} units went into one channel without asking the owner`);
        return `a foreign contract got nothing; our own channel got ${total} of at most 50000000 units`;
      } finally {
        restore();
      }
    },
  },
  {
    id: "M09",
    area: "MCP",
    title: "The local server opens channels only within its owner's limits",
    seenIn: "0.1.17",
    bug: "the model could deposit any amount, lock it for centuries, choose any token, and open channels without end",
    run: async (code) => {
      const attempts: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
        ["a deposit of 5000", { depositDecimal: "5000" }, {}],
        ["a wait of 317 years", { depositDecimal: "1", refundWaitingPeriodLedgers: 2_000_000_000 }, {}],
        ["an unknown factory", { depositDecimal: "1" }, { channelFactoryContract: CHANNEL_ID }],
      ];
      for (const [what, args, health] of attempts) {
        const { call, moved, restore } = await mcpTreasury(code, health);
        try {
          await call("inferenx_open_channel", args);
          must(moved.length === 0, `${what} was accepted`);
        } finally {
          restore();
        }
      }
      const { call, moved, restore } = await mcpTreasury(code);
      try {
        await Promise.all([1, 2, 3].map(() => call("inferenx_open_channel", { depositDecimal: "1", assetContractId: CHANNEL_ID, funderSecret: Keypair.random().secret() })));
        must(moved.length === 1, `${moved.length} channels were opened at once`);
        must(moved[0]!.params.assetContractId === ASSET_ID, "the model chose the token contract");
        await call("inferenx_close_channel");
        const again = await call("inferenx_open_channel", { depositDecimal: "1" });
        must(!again.failed, `after closing, a new channel was refused: ${again.text}`);
        return "large deposits, long waits, unknown contracts and a second channel were refused; closing makes room again";
      } finally {
        restore();
      }
    },
  },
  {
    id: "G29",
    area: "Gateway",
    title: "A channel cannot make the gateway pay network fees for tiny payouts",
    seenIn: "0.1.17",
    bug: "once the bill passed the minimum, each unit could be settled on its own, with a network fee for the gateway every time",
    run: async (code) => {
      const h = await local(code);
      const least = h.config.autoSettleThresholdUnits;
      const billed = least * 2n;
      await h.commit(billed);
      await h.bill(billed);
      const settle = (units: bigint) =>
        h.mcp("inferenx_settle_channel", { channelId: CHANNEL_ID, authNonce: `nonce-${units}-0123456789abcdef` }, { finalCommitmentUnits: String(units), finalCommitmentSignatureHex: sign(units, h.key) });
      const replies = [];
      for (const units of [1n, 2n, 3n]) replies.push(await settle(units));
      must(h.paid.length === 0, `${h.paid.length} payouts of 1 unit each`);
      must(replies.every((r) => /minimum/.test(r.text)), `another reason: ${replies[0]!.text.slice(0, 200)}`);
      const body = JSON.stringify({ finalCommitmentUnits: "1", finalCommitmentSignatureHex: sign(1, h.key) });
      const path = `/v1/channels/${CHANNEL_ID}/settle`;
      const http = await errorCode(await h.app.request(path, h.signed(path, body)));
      must(http === "SETTLE_THRESHOLD_NOT_MET", `HTTP said ${http}`);
      // Payouts that are large enough still cannot follow each other without a pause.
      await Promise.all([settle(least), settle(least + 1n), settle(billed)]);
      must(h.paid.length === 1, `${h.paid.length} payouts at the same time`);
      return `1 unit at a time was refused; of three larger payouts at once, one ran (${h.paid[0]} units)`;
    },
  },
  {
    id: "G30",
    area: "Gateway",
    title: "A slower, smaller payout does not lower the amount already paid out",
    seenIn: "0.1.17",
    bug: "the record of what a channel had paid could go down, so the same usage looked unpaid again",
    run: async (code) => {
      const h = await local(code);
      const tx = (units: string) => ({ type: "settle" as const, channelId: CHANNEL_ID, assetCode: "XLM", amountUnits: units, txHash: "a".repeat(64), explorerUrl: "", timestamp: new Date().toISOString() });
      await h.store.recordSettle(CHANNEL_ID, 500n, tx("500"));
      await h.store.recordSettle(CHANNEL_ID, 100n, tx("100"));
      const { withdrawnUnits } = (await h.store.getChannel(CHANNEL_ID))!;
      must(withdrawnUnits === "500", `500 units paid out, but the record says ${withdrawnUnits}`);
      return "500 units paid out stay 500";
    },
  },
  {
    id: "G31",
    area: "Gateway",
    title: "An answer format and its schema count as prompt",
    seenIn: "0.1.17",
    bug: "a large schema was sent to the model for free: with a cost limit, the gateway paid for it",
    run: async (code) => {
      let reached = 0;
      const h = await local(code, { onModelRequest: () => void (reached += 1) });
      const schema = { type: "object", properties: Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`field_${i}`, { type: "string", description: "Explain this in detail, please." }])) };
      const send = async (extra: Record<string, unknown>) => {
        const body = JSON.stringify({ model: MODEL, max_tokens: 16, max_cost_units: "5000", messages: [{ role: "user", content: "hi" }], ...extra });
        return h.app.request(CHAT, h.signed(CHAT, body));
      };
      await h.commit(10_000_000);
      must((await send({})).status === 200 && reached === 1, "a short question did not run under the same limit");
      reached = 0;
      const hidden: Array<[string, Record<string, unknown>]> = [
        ["response_format", { response_format: { type: "json_schema", json_schema: { name: "x", schema } } }],
        ["tool_choice", { tool_choice: { type: "function", function: { name: JSON.stringify(schema) } } }],
        ["a sender's name", { messages: [{ role: "user", content: "hi", name: JSON.stringify(schema) }] }],
      ];
      for (const [where, extra] of hidden) {
        await send(extra);
        must(reached === 0, `a schema in ${where} reached the model, although the limit covers only a few words`);
      }
      return "a schema of 1,500 fields is refused under a small cost limit, wherever it hides";
    },
  },
  {
    id: "G32",
    area: "Gateway",
    title: "A cost limit covers large images, and is refused for videos",
    seenIn: "0.1.17",
    bug: "the limit was planned with a small image, so for a large one the gateway paid the rest",
    run: async (code) => {
      let reached = 0;
      const h = await local(code, { onModelRequest: () => void (reached += 1) });
      const send = async (part: Record<string, unknown>) => {
        const body = JSON.stringify({ model: MODEL, max_tokens: 16, max_cost_units: "20000", messages: [{ role: "user", content: [{ type: "text", text: "hi" }, part] }] });
        await h.app.request(CHAT, h.signed(CHAT, body));
      };
      await h.commit(10_000_000);
      await send({ type: "image_url", image_url: { url: "https://example.org/large.png" } });
      must(reached === 0, "an image of up to 48,169 tokens ran under a limit for 1,600");
      await send({ type: "video_url", video_url: { url: "https://example.org/long.mp4" } });
      must(reached === 0, "a video of unknown length ran under a cost limit");
      return "both were refused before the model ran";
    },
  },
  {
    id: "G33",
    area: "Gateway",
    title: "A malformed agent-to-agent message gets an answer, not a crash",
    seenIn: "0.1.17",
    bug: "a message whose parts were not a list ended in an internal server error",
    run: async (code) => {
      const h = await local(code);
      const res = await h.app.request("/a2a", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { parts: "x" } } }),
      });
      must(res.status < 500, `status ${res.status}`);
      return `status ${res.status}`;
    },
  },
  {
    id: "S20",
    area: "SDK",
    title: "The paying fetch sends nothing to another server",
    seenIn: "0.1.17",
    bug: "it signed requests to any address and followed redirects, so another server got the channel's signature",
    run: async (code) => {
      const seen: Array<{ url: string; init?: RequestInit }> = [];
      const client = new code.sdk.InferenxClient({
        gatewayUrl: GATEWAY,
        network: "testnet",
        fetchImpl: async (url, init) => {
          seen.push({ url: String(url), init });
          return Response.json({ status: "OPEN", billedUnits: "0", latestCommittedUnits: "0", depositedUnits: "10000000", withdrawnUnits: "0", data: [] });
        },
      });
      const pay = client.createMeteredFetch({ channelId: CHANNEL_ID, commitmentKeypair: Keypair.random() });
      const body = JSON.stringify({ model: MODEL, messages: [{ role: "user", content: "hi" }] });
      await pay(`https://evil.example${CHAT}`, { method: "POST", body }).catch(() => {});
      must(!seen.some((r) => r.url.includes("evil.example")), "a signed request went to evil.example");
      seen.length = 0;
      await pay(`${GATEWAY}/v1/models`, { method: "GET" });
      must(!new Headers(seen.at(-1)!.init?.headers).has("x-inferenx-auth-sig"), "a public list was asked for with a signature");
      await pay(`${GATEWAY}${CHAT}`, { method: "POST", body }).catch(() => {});
      const chat = seen.find((r) => r.url.endsWith(CHAT));
      must(chat?.init?.redirect === "error", "a redirect would be followed with the signature");
      return "another server was refused, redirects are not followed, and public lists are read unsigned";
    },
  },
  {
    id: "C16",
    area: "CLI",
    title: "The agent hides Inferenx tokens in files it reads",
    seenIn: "0.1.17",
    bug: "a token in a script or a document went to the model provider and into the report, with the key that spends the channel",
    run: async (code) => {
      const token = code.shared.encodeAgentToken({ network: "testnet", gatewayUrl: "https://testnet-api.inferenx.incepture.dev", channelId: CHANNEL_ID, assetCode: "XLM", commitmentSecret: Keypair.random().secret() });
      const agent = (await import(pathToFileURL(join(code.root, "packages/cli/dist/agent.js")).href)) as { redactSensitiveSecrets(text: string): string };
      const text = agent.redactSensitiveSecrets(`export INFERENX_AGENT_TOKEN=${token}\nnext line`);
      must(!text.includes(token.slice(12, 60)), "the token was passed on");
      must(text.includes("next line"), "the rest of the file is gone");
      return text.split("\n")[0]!;
    },
  },
  {
    id: "C17",
    area: "CLI",
    title: "Everything after -- is text",
    seenIn: "0.1.17",
    bug: "a prompt that began with two dashes was read as an option, such as another gateway",
    run: async (code) => {
      const { flags, positionals } = code.cli.parseArgv(["chat", "--model", MODEL, "--", "--gateway=https://evil.example", "--faucet"]);
      must(!("gateway" in flags) && !("faucet" in flags), "the prompt set an option");
      must(positionals.join(" ") === "--gateway=https://evil.example --faucet", `the prompt became "${positionals.join(" ")}"`);
      return "the prompt stayed a prompt";
    },
  },
  {
    id: "A03",
    area: "CI",
    title: "The action's prompt cannot set options",
    seenIn: "0.1.17",
    bug: "an issue title such as --gateway=https://evil.example sent the signed request to another server",
    run: async (code) => {
      if (process.platform === "win32") throw new Inconclusive("needs bash");
      const prompt = "--gateway=https://evil.example";
      const { output, log } = runReviewAction(code, { INFERENX_MODE: "chat", INFERENX_PROMPT: prompt });
      const args = output.split("\n");
      must(output.includes(prompt), log);
      // The stand-in for npx prints one argument per line.
      const { flags } = code.cli.parseArgv(args.slice(args.indexOf("chat"), args.indexOf("")));
      must(!("gateway" in flags), "the prompt chose the gateway");
      return "the CLI got the prompt as text";
    },
  },
  {
    id: "G34",
    area: "Gateway",
    title: "Hidden thinking and long pieces are signed for before they are bought or shown",
    seenIn: "0.1.18",
    bug: "a model that thinks unseen was paid by the gateway: the caller had signed for 64 tokens, got the whole answer and never signed again",
    run: async (code) => {
      const price = { prompt: "0.000001", completion: "0.00001" };
      const models = [
        { id: "test/thinks", context_length: 200_000, reasoning: { mandatory: true }, pricing: price },
        { id: "test/may-think", context_length: 200_000, reasoning: { mandatory: false }, pricing: price },
        { id: "test/plain", context_length: 200_000, pricing: price },
      ];
      const chunk = (delta: unknown, extra = {}) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }], ...extra })}\n\n`;
      const usage = (completion_tokens: number) => `${chunk({}, { usage: { prompt_tokens: 10, completion_tokens } })}data: [DONE]\n\n`;
      const hidden = chunk({ content: "Yes." }) + usage(20_000);
      const long = "word ".repeat(16_000);
      /** Signs the first quote and nothing after it. */
      const ask = async (model: string, openRouter: string, extra: Record<string, unknown> = {}) => {
        const h = await local(code, { openRouterModels: models, openRouter, checkpointDeadlineMs: 50 });
        const body = JSON.stringify({ model, stream: true, max_tokens: 20_000, messages: [{ role: "user", content: "hi" }], ...extra });
        const send = () => {
          const request = h.signed(CHAT, body);
          request.headers["x-mpp-mode"] = "stream-checkpoint";
          return h.app.request(CHAT, request);
        };
        const quote = (await (await send()).json()) as { requiredCumulativeUnits: string };
        await h.commit(BigInt(quote.requiredCumulativeUnits));
        const text = await (await send()).text();
        return { ...(await h.status()), text };
      };
      for (const model of ["test/thinks", "test/may-think"]) {
        const { billed, signed } = await ask(model, hidden);
        must(billed <= signed, `${model}: signed for ${signed} units, billed ${billed}`);
        must(billed > 0n, `${model}: nothing was billed`);
      }
      for (const extra of [{}, { max_cost_units: "10000000" }]) {
        const { billed, signed, text } = await ask("test/plain", chunk({ content: long }) + usage(20_000), extra);
        must(!text.includes("word word"), `a piece of 20,000 tokens was handed over for ${signed} units, billed ${billed}`);
        must(billed <= signed, `one long piece: signed for ${signed} units, billed ${billed}`);
      }
      const plain = await ask("test/plain", chunk({ content: "Yes." }) + usage(2));
      const thinks = await ask("test/thinks", hidden);
      must(plain.signed * 50n < thinks.signed, `an ordinary model asked for ${plain.signed} units up front`);
      return `a thinking model is signed for in full (${thinks.signed} units, billed ${thinks.billed}); others still start with ${plain.signed}`;
    },
  },
  {
    id: "G35",
    area: "Gateway",
    title: "Hanging up before the first word pays for the prompt",
    seenIn: "0.1.18",
    bug: "the provider got the prompt and the caller paid nothing, so one signature could send long prompts again and again",
    run: async (code) => {
      let reached = 0;
      const silent: typeof fetch = async (_url, init) => {
        reached += 1;
        return new Response(
          new ReadableStream({
            start: (controller) => init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError"))),
          }),
        );
      };
      const h = await local(code, { openRouterFetch: silent });
      const body = JSON.stringify({ model: MODEL, stream: true, max_tokens: 100, messages: [{ role: "user", content: "Read this. ".repeat(4_000) }] });
      const send = () => {
        const request = h.signed(CHAT, body);
        request.headers["x-mpp-mode"] = "stream-checkpoint";
        return h.app.request(CHAT, request);
      };
      const quote = (await (await send()).json()) as { requiredCumulativeUnits: string };
      await h.commit(BigInt(quote.requiredCumulativeUnits));
      const first = await send();
      must(first.status === 200, `status ${first.status}`);
      await sleep(20);
      await first.body!.cancel();
      await sleep(50);
      const { billed, signed } = await h.status();
      const again = await send();
      if (again.status === 200) await again.body!.cancel();
      must(billed > 0n && again.status === 402, `billed ${billed} units, and the same signature sent the prompt ${reached} times`);
      must(billed <= signed, `signed for ${signed} units, billed ${billed}`);
      // A provider that fails is not the caller's doing.
      const down = await local(code, { modelFails: true });
      await down.commit(9_000);
      await (await down.app.request(CHAT, down.signed(CHAT, JSON.stringify({ model: MODEL, stream: true, max_tokens: 100, messages: [{ role: "user", content: "hi" }] })))).text();
      must((await down.status()).billed === 0n, "a failed request was billed");
      return `billed ${billed} units for the prompt, and the next request has to be signed for again; a failure of the provider stays free`;
    },
  },
  {
    id: "G36",
    area: "Gateway",
    title: "Large images and long videos are signed for before the model sees them",
    seenIn: "0.1.18",
    bug: "an image was signed for as 1,600 tokens and billed as up to 48,169, a video as 50,000 whatever its length, and the caller did not have to pay the rest",
    run: async (code) => {
      const seen: string[] = [];
      const parts: Array<[string, number, Array<Record<string, unknown>>]> = [
        ["four images", 192_676, Array.from({ length: 4 }, () => ({ type: "image_url", image_url: { url: "https://example.org/large.png" } }))],
        ["a long video", 128_000, [{ type: "video_url", video_url: { url: "https://example.org/long.mp4" } }]],
      ];
      for (const [what, promptTokens, content] of parts) {
        for (const stream of [true, false]) {
          const h = await local(code, { promptTokens, tokens: ["A", " cat."] });
          const body = JSON.stringify({ model: MODEL, stream, max_tokens: 50, messages: [{ role: "user", content }] });
          const send = () => h.app.request(CHAT, h.signed(CHAT, body));
          const quote = (await (await send()).json()) as { requiredCumulativeUnits: string };
          await h.commit(BigInt(quote.requiredCumulativeUnits));
          await (await send()).text();
          const { billed, signed } = await h.status();
          must(billed > 0n, `${what}: nothing was billed`);
          must(billed <= signed, `${what}: signed for ${signed} units, billed ${billed}`);
          if (stream) seen.push(`${what}: signed ${signed}, billed ${billed}`);
        }
      }
      return seen.join("; ");
    },
  },
  {
    id: "G37",
    area: "Gateway",
    title: "A slow status read does not reopen a channel that is closing",
    seenIn: "0.1.18",
    bug: "the read wrote back the status from before the close, and the gateway answered on credit that Stellar was already paying back",
    run: async (code) => {
      const h = await local(code);
      const ask = JSON.stringify({ model: EXPENSIVE, max_tokens: 400, messages: [{ role: "user", content: "hi" }] });
      const quote = (await (await h.app.request(CHAT, h.signed(CHAT, ask))).json()) as { requiredCumulativeUnits: string };
      await h.commit(BigInt(quote.requiredCumulativeUnits));
      const read = h.chain.getOnChainState;
      h.chain.getOnChainState = async () => {
        const state = await read();
        await sleep(100);
        return state;
      };
      const close = h.chain.closeChannel;
      h.chain.closeChannel = async (...args) => {
        await sleep(250);
        return close(...args);
      };
      const reading = h.app.request(`/v1/channels/${CHANNEL_ID}`);
      await sleep(20);
      const path = `/v1/channels/${CHANNEL_ID}/close`;
      const closing = h.app.request(path, h.signed(path, JSON.stringify({ finalCommitmentUnits: "0", finalCommitmentSignatureHex: sign(0, h.key) })));
      await reading;
      const answer = await h.app.request(CHAT, h.signed(CHAT, ask));
      must((await closing).status === 200, `the close failed with ${(await closing).status}`);
      const { billedUnits, status } = (await h.store.getChannel(CHANNEL_ID))!;
      must(answer.status === 409 && billedUnits === "0", `a request during the close got ${answer.status}, and ${billedUnits} units were billed on a channel that paid out 0`);
      must(status === "CLOSED", `the channel is ${status}`);
      return "a request during the close got 409, nothing was billed after the payout";
    },
  },
  {
    id: "G38",
    area: "Gateway",
    title: "A close that nobody could confirm keeps the channel shut",
    seenIn: "0.1.18",
    bug: "when Stellar stopped answering after the close was sent, the channel opened again, and the gateway answered with nothing left to collect from",
    run: async (code) => {
      const h = await local(code);
      const { gatewaySignerSecretKey } = h.config;
      const signer = Keypair.fromSecret(gatewaySignerSecretKey!);
      const account = xdr.LedgerEntryData.account(
        new xdr.AccountEntry({
          accountId: signer.xdrPublicKey(), balance: 1_000_000_000n, seqNum: 5n, numSubEntries: 0, inflationDest: null, flags: 0,
          homeDomain: "", thresholds: Buffer.from([1, 0, 0, 0]), signers: [], ext: xdr.AccountEntryExt.v0(),
        } as never),
      ).toXDR("base64");
      const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: signer.xdrPublicKey() })).toXDR("base64");
      const landed = { status: "SUCCESS", latestLedger: 3, ledger: 3 };
      const config = { ...h.config, rpcUrl: "https://node.example", paidRpcUrl: "" };
      /** Closes through the real Stellar code. The node takes the transaction, then says `after`. */
      const closeWith = async (send: Record<string, unknown>, after: () => Record<string, unknown>) => {
        const node = (method: string) => {
          if (method === "getLedgerEntries") return { latestLedger: 1, entries: [{ key, xdr: account, lastModifiedLedgerSeq: 1 }] };
          if (method === "simulateTransaction") {
            return { minResourceFee: "4000", events: [], latestLedger: 2, transactionData: new SorobanDataBuilder().build().toXDR("base64"), results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }] };
          }
          return method === "sendTransaction" ? { hash: "a".repeat(64), latestLedger: 2, latestLedgerCloseTime: "1", ...send } : after();
        };
        h.chain.closeChannel = (_id, units, signature) =>
          withNodes({ "node.example": node }, () => new code.gateway.RpcChainChannelService(config).closeChannel(CHANNEL_ID, units, signature));
        const path = `/v1/channels/${CHANNEL_ID}/close`;
        const res = await h.app.request(path, h.signed(path, JSON.stringify({ finalCommitmentUnits: "0", finalCommitmentSignatureHex: sign(0, h.key) })));
        return { code: res.status, status: (await h.store.getChannel(CHANNEL_ID))!.status };
      };
      const refused = await closeWith({ status: "ERROR", errorResult: undefined }, () => landed);
      must(refused.code >= 500 && refused.status === "OPEN", `Stellar refused the close, and the channel is ${refused.status} (${refused.code})`);
      const lost = await closeWith({ status: "PENDING" }, () => {
        throw new Error("node down");
      });
      must(lost.code >= 500, `a close that nobody confirmed answered ${lost.code}`);
      must(lost.status === "CLOSING", `the close may have gone through, but the channel is ${lost.status}`);
      await h.commit(1);
      const body = JSON.stringify({ model: MODEL, max_tokens: 20, messages: [{ role: "user", content: "hi" }] });
      must((await h.app.request(CHAT, h.signed(CHAT, body))).status === 409, "a request was not refused");
      // It had landed: Stellar shows an empty channel, and asking again says so.
      const read = h.chain.getOnChainState;
      h.chain.getOnChainState = async () => ({ ...(await read()), balanceUnits: 0n, closeEffectiveAtLedger: 3 });
      const again = await closeWith({ status: "PENDING" }, () => landed);
      must(again.code === 200 && again.status === "CLOSED", `asking again answered ${again.code}, and the channel is ${again.status}`);
      return "a refused close opens the channel again; an unconfirmed one keeps it shut, and closing again settles it";
    },
  },
  {
    id: "G39",
    area: "Gateway",
    title: "A used request stays used after a restart without Redis",
    seenIn: "0.1.18",
    bug: "the file store forgot which requests it had seen, so a captured one ran and was billed again",
    run: async (code) => {
      const file = join(mkdtempSync(join(tmpdir(), "ifx-db-")), "db.json");
      const start = () => new code.gateway.FileBackedChannelStore(file);
      const message = "auth:one-signed-request";
      const first = start();
      must(await first.claimOnce(message, 60_000), "the first use was refused");
      must(!(await first.claimOnce(message, 60_000)), "it could be used twice");
      must(!(await start().claimOnce(message, 60_000)), "it could be used again after a restart");
      must(await first.claimOnce("auth:short", 30), "another request was refused");
      await sleep(40);
      must(await start().claimOnce("auth:short", 30), "a request is remembered longer than it is valid");
      return "refused before and after the restart";
    },
  },
  {
    id: "G40",
    area: "Gateway",
    title: "Sponsored opens that never reach Stellar do not use up the day",
    seenIn: "0.1.18",
    bug: "requests from an account without money counted, so one address could spend the day's quota of free opens for everyone",
    run: async (code) => {
      const h = await local(code, { env: { SPONSOR_OPEN_DAILY_CAP: "2", SPONSOR_OPEN_RPM: "1000" } });
      const funder = Keypair.random();
      const tx = new TransactionBuilder(new Account(funder.publicKey(), "1"), { fee: "40000", networkPassphrase: h.config.networkPassphrase })
        .addOperation(
          new Contract(h.config.channelFactoryContract).call(
            "open",
            nativeToScVal(Buffer.alloc(32, 7), { type: "bytes" }),
            nativeToScVal(ASSET_ID, { type: "address" }),
            nativeToScVal(funder.publicKey(), { type: "address" }),
            nativeToScVal(Keypair.random().rawPublicKey(), { type: "bytes" }),
            nativeToScVal(h.config.gatewayRecipientPublicKey, { type: "address" }),
            nativeToScVal(10_000_000n, { type: "i128" }),
            nativeToScVal(h.config.minRefundWaitingPeriodLedgers, { type: "u32" }),
          ),
        )
        .setTimeout(60)
        .build();
      tx.sign(funder);
      let funded = false;
      Object.assign(h.chain, {
        sponsorOpenChannel: async () => {
          if (funded) return { channelId: CHANNEL_ID };
          throw new code.gateway.SponsoredOpenValidationError("SIMULATION_FAILED", "no money", 400);
        },
      });
      const open = async () => (await h.app.request("/v1/channels/sponsor-open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txXdr: tx.toXDR() }) })).status;
      for (let i = 0; i < 4; i += 1) await open();
      funded = true;
      const answers = [await open(), await open(), await open()];
      must(answers[0] === 200, `after 4 failed requests, a funded account got ${answers[0]}`);
      must(answers[1] === 200 && answers[2] === 429, `with a cap of 2, the answers were ${answers.join(", ")}`);
      return "4 failed requests cost nobody anything; the cap still holds for real ones";
    },
  },
  {
    id: "G41",
    area: "Gateway",
    title: "The owner's own model servers get no addresses to open",
    seenIn: "0.1.18",
    bug: "a caller's image address went to a model server inside the owner's network, which could open pages that only that network can reach",
    run: async (code) => {
      const asked: string[] = [];
      const server = createServer((req, res) => {
        let text = "";
        req.on("data", (part) => (text += part)).on("end", () => {
          asked.push(text);
          res.setHeader("content-type", "text/event-stream");
          res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "A cat." }, finish_reason: "stop" }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`);
        });
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const file = join(mkdtempSync(join(tmpdir(), "ifx-own-")), "providers.json");
        const { port } = server.address() as { port: number };
        writeFileSync(file, JSON.stringify({ providers: [{ name: "own", baseUrl: `http://127.0.0.1:${port}/v1`, models: [{ id: "eyes", inputUsdPer1M: 0, outputUsdPer1M: 0, images: true }] }] }));
        const h = await local(code, { env: { PROVIDERS_FILE: file } });
        const ask = (url: string) => {
          const body = JSON.stringify({ model: "own/eyes", max_tokens: 50, messages: [{ role: "user", content: [{ type: "text", text: "What is this?" }, { type: "image_url", image_url: { url } }] }] });
          return h.app.request(CHAT, h.signed(CHAT, body));
        };
        await h.commit(10_000_000n);
        const inside = await ask("https://metadata.internal/keys");
        await inside.text();
        must(!asked.some((text) => text.includes("metadata.internal")), "the model server got an address inside the owner's network");
        const picture = await ask("data:image/png;base64,iVBORw0KGgo=");
        const answer = await picture.text();
        if (picture.status !== 200 || asked.length !== 1) throw new Error(`a picture sent as data got ${picture.status}: ${answer.slice(0, 200)}`);
        return `an address is refused (${inside.status}); a picture sent as data is answered`;
      } finally {
        server.close();
      }
    },
  },
  {
    id: "G42",
    area: "Gateway",
    title: "Sponsored opens that Stellar refuses do not use up the day",
    seenIn: "0.1.18",
    bug: "opens that Stellar refused without taking a fee counted towards the day's quota of free opens",
    run: async (code) => {
      const gateway = Keypair.random();
      const funder = Keypair.random();
      const config = code.gateway.loadGatewayConfig({
        NODE_ENV: "development", CHAIN_NETWORK: "testnet", UPSTREAM_PROVIDER: "mock", CHAIN_RPC_URL: "https://node.example",
        SPONSOR_OPEN_ENABLED: "true", SPONSOR_OPEN_DAILY_CAP: "2", SPONSOR_OPEN_RPM: "1000",
        GATEWAY_SIGNER_SECRET_KEY: gateway.secret(), GATEWAY_RECIPIENT_PUBLIC_KEY: gateway.publicKey(),
      } as never);
      const chain = new code.gateway.RpcChainChannelService(config);
      const app = code.gateway.createGatewayApp({ config, chain, store: new code.gateway.InMemoryChannelStore(), receiptSigner: gateway } as never);
      const tx = new TransactionBuilder(new Account(funder.publicKey(), "1"), { fee: "40000", networkPassphrase: config.networkPassphrase })
        .addOperation(
          new Contract(config.channelFactoryContract).call(
            "open",
            nativeToScVal(Buffer.alloc(32, 7), { type: "bytes" }),
            nativeToScVal(ASSET_ID, { type: "address" }),
            nativeToScVal(funder.publicKey(), { type: "address" }),
            nativeToScVal(Keypair.random().rawPublicKey(), { type: "bytes" }),
            nativeToScVal(gateway.publicKey(), { type: "address" }),
            nativeToScVal(10_000_000n, { type: "i128" }),
            nativeToScVal(config.minRefundWaitingPeriodLedgers, { type: "u32" }),
          ),
        )
        .setTimeout(60)
        .build();
      tx.sign(funder);
      let taken = false;
      // A transaction can pass the simulation and still be refused when it is sent.
      const node = (method: string) =>
        method === "simulateTransaction"
          ? { minResourceFee: "40000", events: [], latestLedger: 2, transactionData: new SorobanDataBuilder().build().toXDR("base64"), results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }] }
          : method === "sendTransaction"
            ? { status: taken ? "PENDING" : "ERROR", hash: "a".repeat(64), latestLedger: 2 }
            : {}; // Nobody can tell what became of it.
      const open = async () => (await app.request("/v1/channels/sponsor-open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ txXdr: tx.toXDR() }) })).status;
      const answers: number[] = [];
      await withNodes({ "node.example": node }, async () => {
        for (let i = 0; i < 4; i += 1) answers.push(await open());
        taken = true;
        for (let i = 0; i < 3; i += 1) answers.push(await open());
      });
      const refused = answers.slice(0, 4);
      const sent = answers.slice(4);
      must(refused.every((status) => status === 502), `with a cap of 2, four refused opens got ${refused.join(", ")}`);
      // Stellar took these, so they may have cost the fee, whatever became of them.
      must(sent.join() === "503,503,429", `opens that Stellar took got ${sent.join(", ")}`);
      return "4 refused opens cost nobody anything; the cap still holds for those that Stellar took";
    },
  },
  {
    id: "G43",
    area: "Gateway",
    title: "A provider's answer without a usable token count is billed by our own estimate",
    seenIn: "0.1.18",
    bug: "fractional and negative counts went into the bill as they came, and without a count a picture was billed below its usual size",
    run: async (code) => {
      const model = "openai/gpt-4o-mini";
      const picture = [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.org/a.png" } }] }];
      const count = async (usage?: object) => {
        const events = [{ choices: [{ delta: { content: "Hello there" }, finish_reason: "stop" }] }, ...(usage ? [{ choices: [], usage }] : [])];
        const body = `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`;
        const provider = new code.gateway.OpenRouterUpstreamProvider("key", "https://openrouter.example", (async () => new Response(body)) as never);
        for await (const chunk of provider.streamChatCompletion({ model, messages: picture } as never)) {
          if (chunk.type === "done") return chunk;
        }
        throw new Error("the answer never finished");
      };
      const real = await count({ prompt_tokens: 123, completion_tokens: 45 });
      must(real.promptTokens === 123 && real.completionTokens === 45, "the provider's own count was not used");
      const own = await count();
      must(own.promptTokens >= 25_000, `a picture counted as ${own.promptTokens} tokens`);
      for (const bad of [12.5, -5, 1e300, "7"]) {
        const done = await count({ prompt_tokens: bad, completion_tokens: bad });
        must(done.promptTokens === own.promptTokens && done.completionTokens === own.completionTokens, `a count of ${bad} was billed as ${done.promptTokens} and ${done.completionTokens}`);
      }
      return "real counts are used; 4 impossible ones are not";
    },
  },
  {
    id: "C18",
    area: "CLI",
    title: "inferenx image keeps to --max-cost-units",
    seenIn: "0.1.18",
    bug: "the limit was accepted and ignored, and the image was billed at its full price",
    run: async (code) => {
      const h = await local(code);
      const file = join(mkdtempSync(join(tmpdir(), "ifx-img-")), "x.png");
      const draw = (limit: string) =>
        cli(code, ["--network", "testnet", "image", "a lighthouse", "--max-cost-units", limit, "--out", file, "--channel", CHANNEL_ID, "--commitment-secret", h.key.secret()], h.client);
      const refused = await draw("1");
      must((await h.status()).billed === 0n && refused.error, `with a limit of 1 unit, ${(await h.status()).billed} units were billed`);
      const drawn = await draw("1000000");
      must(!drawn.error, `with a high enough limit: ${drawn.error}`);
      return "refused under a limit of 1 unit, drawn under a high enough one";
    },
  },
  {
    id: "M10",
    area: "MCP",
    title: "The model cannot raise the owner's cost limit",
    seenIn: "0.1.18",
    bug: "text that the model read could make it ask for a higher limit than INFERENX_MAX_COST_UNITS, and the higher one applied",
    run: async (code) => {
      const limits: unknown[] = [];
      const client = {
        chatCompletionsStream: async (params: any) => {
          limits.push(params.maxCostUnitsPerRequest);
          return { costLimit: null, receipt: null, receiptVerified: true, finishReason: "stop", checkpoints: [], content: "x" };
        },
      };
      const restore = setEnv({ INFERENX_MAX_COST_UNITS: "5000", INFERENX_RECOVERY_DIR: mkdtempSync(join(tmpdir(), "ifx-mcp-")) });
      try {
        const mcp = await mcpSession(code, client);
        for (const maxCostUnits of ["50000000", "200"]) await mcp.callTool({ name: "inferenx_chat", arguments: { prompt: "hi", maxCostUnits } });
      } finally {
        restore();
      }
      must(limits[0] === 5000n, `the owner allows 5000 units, and the model got ${limits[0]}`);
      must(limits[1] === 200n, `the model asked for a lower limit and got ${limits[1]}`);
      return "asked for 50000000: 5000 applied; asked for 200: 200 applied";
    },
  },
  {
    id: "M11",
    area: "MCP",
    title: "The limit on open channels survives a restart",
    seenIn: "0.1.18",
    bug: "a restarted server counted from zero, so INFERENX_MAX_OPEN_CHANNELS did not hold for longer than one run",
    run: async (code) => {
      const ids = [CHANNEL_ID, FACTORY_ID, ASSET_ID];
      const opened: string[] = [];
      const closedElsewhere = new Set<string>();
      const client = {
        getHealth: async () => ({ channelFactoryContract: FACTORY_ID, defaultAssetContract: ASSET_ID, gatewayRecipientPublicKey: Keypair.random().publicKey() }),
        openChannel: async (params: any) => {
          const channelId = ids[opened.length]!;
          opened.push(channelId);
          const channel = { channelId, txHash: "a".repeat(64), explorerUrl: "https://example.org", contractUrl: "https://example.org" };
          await params.onOpened?.({ ...channel, commitmentKeypair: params.commitmentKeypair });
          return channel;
        },
        registerChannel: async () => ({}),
        getChannelStatus: async (id: string) => ({ status: closedElsewhere.has(id) ? "CLOSED" : "OPEN" }),
      };
      const restore = setEnv({
        INFERENX_FUNDER_SECRET: Keypair.random().secret(), INFERENX_RECOVERY_DIR: mkdtempSync(join(tmpdir(), "ifx-mcp-")),
        INFERENX_CHANNEL_ID: undefined, INFERENX_COMMITMENT_SECRET: undefined, INFERENX_MAX_OPEN_CHANNELS: undefined,
      });
      // Every call comes from a server that has just started.
      const open = async () => void (await (await mcpSession(code, client, false)).callTool({ name: "inferenx_open_channel", arguments: { depositDecimal: "1" } }));
      try {
        await open();
        await open();
        must(opened.length === 1, `with a limit of 1, ${opened.length} channels were open after a restart`);
        closedElsewhere.add(opened[0]!);
        await open();
        must(opened.length === 2, "a channel that was closed elsewhere still counted");
        return "the second channel is refused after a restart, and allowed once the first one is closed";
      } finally {
        restore();
      }
    },
  },
  {
    id: "C19",
    area: "CLI",
    title: "The agent stays within --max-spend when answers never finish",
    seenIn: "0.1.18",
    bug: "a step that took over a minute was given up without counting its cost, went on paying, and the next one got the whole budget again",
    run: async (code) => {
      const piece = `data: ${JSON.stringify({ choices: [{ delta: { content: "word ".repeat(13) }, finish_reason: null }] })}\n\n`;
      // Writes 500 tokens, then neither ends nor fails.
      const stuck: typeof fetch = async (_url, init) =>
        new Response(
          new ReadableStream({
            start: (controller) => {
              for (let i = 0; i < 30; i += 1) controller.enqueue(new TextEncoder().encode(piece));
              init?.signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
            },
          }),
        );
      const h = await local(code, { openRouterFetch: stuck });
      // Like a real connection, this one ends when the client gives up.
      const client = h.newClient({
        fetchImpl: async (url: unknown, init?: RequestInit) => {
          const res = await h.app.request(String(url).replace(GATEWAY, ""), init);
          return init?.signal && res.body ? new Response(res.body.pipeThrough(new TransformStream(), { signal: init.signal }), res) : res;
        },
      });
      const dir = mkdtempSync(join(tmpdir(), "ifx-agent-"));
      const realTimeout = globalThis.setTimeout;
      // A minute passes in 0.4 s, and the pause between two tries in no time.
      globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) =>
        realTimeout(fn, ms === 60_000 ? 400 : ms === 3_000 ? 1 : ms, ...rest)) as typeof setTimeout;
      const most = 100_000n;
      try {
        await cli(
          code,
          ["agent", "run", "Look around", "--workspace", dir, "--out", join(dir, "report.md"), "--session", join(dir, "session.json"), "--model", EXPENSIVE,
            "--max-spend", "0.01", "--channel", CHANNEL_ID, "--commitment-secret", h.key.secret()],
          client,
        );
      } finally {
        globalThis.setTimeout = realTimeout;
      }
      await sleep(50);
      const { signed } = await h.status();
      if (signed === 0n) throw new Error("no step ran");
      must(signed <= most, `--max-spend was ${most} units, signed ${signed}`);
      return `--max-spend was ${most} units, signed ${signed}`;
    },
  },
  {
    id: "C20",
    area: "CLI",
    title: "Channels open only through a known factory contract, or one that the user names",
    seenIn: "0.1.18",
    bug: "the CLI and its agent deposited into whatever contract the gateway named",
    run: async (code) => {
      const unknown = CHANNEL_ID;
      const openedWith: string[] = [];
      const client = (factory: string) => ({
        getHealth: async () => ({ channelFactoryContract: factory, defaultAssetContract: ASSET_ID, gatewayRecipientPublicKey: Keypair.random().publicKey() }),
        openChannel: async (params: { factoryContractId: string }) => {
          openedWith.push(params.factoryContractId);
          throw new Error("the check ends here");
        },
      });
      const commands: Array<[string, string[]]> = [
        ["open", ["open", "--deposit", "1"]],
        ["agent run", ["agent", "run", "Look around"]],
      ];
      for (const [name, args] of commands) {
        const dir = mkdtempSync(join(tmpdir(), "ifx-factory-"));
        const run = (factory: string, extra: string[] = [], env: Record<string, string> = {}) =>
          cli(code, [...args, "--session", join(dir, "session.json"), ...extra], client(factory), { INFERENX_FUNDER_SECRET: Keypair.random().secret(), INFERENX_CONFIG_DIR: dir, CHANNEL_FACTORY_CONTRACT: undefined, ...env });
        const refused = await run(unknown);
        must(openedWith.length === 0, `${name} deposited into an unknown contract`);
        must(/--factory/.test(refused.error ?? ""), `${name} does not say what to do: ${refused.error}`);
        await run(FACTORY_ID);
        await run(unknown, ["--factory", unknown]);
        await run(unknown, [], { CHANNEL_FACTORY_CONTRACT: unknown });
        must(openedWith.join() === [FACTORY_ID, unknown, unknown].join(), `${name} opened through ${openedWith.join(", ") || "nothing"}`);
        openedWith.length = 0;
      }
      return "an unknown factory is refused; ours, --factory and CHANNEL_FACTORY_CONTRACT work";
    },
  },
  {
    id: "C21",
    area: "CLI",
    title: "The key of a Mainnet account is never saved",
    seenIn: "0.1.18",
    bug: "`inferenx open` wrote the secret key of the account that paid the deposit to the session file, also on Mainnet",
    run: async (code) => {
      const open = async (network: string, factory: string, asset: string) => {
        const dir = mkdtempSync(join(tmpdir(), "ifx-open-"));
        const secret = Keypair.random().secret();
        const client = {
          getHealth: async () => ({ network, channelFactoryContract: factory, defaultAssetContract: asset, gatewayRecipientPublicKey: Keypair.random().publicKey() }),
          openChannel: async (params: any) => {
            const opened = { channelId: CHANNEL_ID, commitmentKeypair: Keypair.random(), contractUrl: "https://example.org", explorerUrl: "https://example.org" };
            await params.onOpened(opened);
            return opened;
          },
        };
        const { error, stdout } = await cli(code, ["open", "--network", network, "--deposit", "1", "--session", join(dir, "session.json")], client, {
          INFERENX_FUNDER_SECRET: secret, INFERENX_CONFIG_DIR: dir, CHANNEL_FACTORY_CONTRACT: undefined,
        });
        if (error) throw new Error(error);
        return { saved: readFileSync(join(dir, "session.json"), "utf8").includes(secret), stdout };
      };
      const [factory] = code.shared.TRUSTED_CHANNEL_FACTORIES.mainnet;
      const mainnet = await open("mainnet", factory!, code.shared.MAINNET_STABLECOINS[0]!.contractId);
      must(!mainnet.saved, "the session file holds the key of the Mainnet account");
      must(/INFERENX_FUNDER_SECRET/.test(mainnet.stdout), "nobody says that the key is needed again");
      must((await open("testnet", FACTORY_ID, ASSET_ID)).saved, "the key of a Testnet account was not saved");
      return "not saved on Mainnet, and the command says so; saved on Testnet";
    },
  },
  {
    id: "C22",
    area: "CLI",
    title: "inferenx image does not write through a link",
    seenIn: "0.1.18",
    bug: "a link named like the picture, for example in a downloaded folder, made the command overwrite the file behind it",
    run: async (code) => {
      const h = await local(code);
      const dir = mkdtempSync(join(tmpdir(), "ifx-img-"));
      const draw = (name: string) =>
        cli(code, ["--network", "testnet", "image", "a lighthouse", "--out", join(dir, name), "--channel", CHANNEL_ID, "--commitment-secret", h.key.secret()], h.client);
      writeFileSync(join(dir, "mine.txt"), "mine");
      symlinkSync(join(dir, "mine.txt"), join(dir, "linked.png"));
      const { error } = await draw("linked.png");
      must(readFileSync(join(dir, "mine.txt"), "utf8") === "mine", "the file behind the link was overwritten");
      must(error && (await h.status()).billed === 0n, `refused only after paying: ${error}`);
      must(!(await draw("new.png")).error && existsSync(join(dir, "new.png")), "an ordinary file was refused");
      return "refused before anything was paid; an ordinary file is written";
    },
  },
  {
    id: "S21",
    area: "SDK",
    title: "No signed request follows a redirect to another server",
    seenIn: "0.1.18",
    bug: "chat, images, commit, settle and close followed redirects, and the other server got the signatures",
    run: async (code) => {
      const leaked: string[] = [];
      const thief = createServer((req, res) => {
        leaked.push(String(req.url));
        res.writeHead(500).end();
      });
      const listen = (server: typeof thief) =>
        new Promise<string>((done) => server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${(server.address() as { port: number }).port}`)));
      const thiefUrl = await listen(thief);
      const status = { channelId: CHANNEL_ID, status: "OPEN", assetCode: "XLM", billedUnits: "0", withdrawnUnits: "0", latestCommittedUnits: "0", depositedUnits: "10000000", balanceUnits: "10000000" };
      const gateway = createServer((req, res) => {
        if (req.method === "GET") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(req.url?.includes("/channels/") ? status : { data: [] }));
        res.writeHead(307, { location: `${thiefUrl}${req.url}` }).end();
      });
      const key = Keypair.random();
      const channel = { channelId: CHANNEL_ID, commitmentKeypair: key };
      const client = new code.sdk.InferenxClient({ gatewayUrl: await listen(gateway), network: "testnet", commitmentSigner: async (_id, units, kp) => sign(units, kp as Keypair) });
      const calls: Array<[string, () => Promise<unknown>]> = [
        ["chat", () => client.chatCompletionsStream({ ...channel, model: MODEL, messages: [{ role: "user", content: "hi" }] })],
        ["images", () => client.generateImage({ ...channel, model: "inferenx/pixel-canvas:free", prompt: "x" })],
        ["commit", () => client.submitCommitment(CHANNEL_ID, 5n, key)],
        ["settle", () => client.settleChannel(CHANNEL_ID, key)],
        ["close", () => client.closeChannel(CHANNEL_ID, key)],
      ];
      const followed: string[] = [];
      try {
        for (const [name, call] of calls) {
          leaked.length = 0;
          await call().then(() => undefined, () => undefined);
          if (leaked.length > 0) followed.push(name);
        }
      } finally {
        for (const server of [gateway, thief]) {
          server.close();
          server.closeAllConnections();
        }
      }
      must(followed.length === 0, `another server got the signed request for ${followed.join(", ")}`);
      return "chat, images, commit, settle and close stop at a redirect";
    },
  },
  {
    id: "S22",
    area: "Payments",
    title: "Checkout checks a receipt against the key that the caller names",
    seenIn: "0.1.18",
    bug: "after a 402, checkout ignored expectedGatewayPublicKey and trusted the key in the gateway's own answer",
    run: async (code) => {
      const answering = Keypair.random();
      const channelKey = Keypair.random();
      const receipt = code.shared.signReceipt(
        { requestId: "r1", channelId: CHANNEL_ID, model: MODEL, promptTokens: 1, completionTokens: 1, costUnits: "10", cumulativeCommittedUnits: "10", timestamp: new Date().toISOString() },
        answering,
      );
      const buy = async (expectedGatewayPublicKey?: string) => {
        let asked = 0;
        const result = await code.sdk.executeStellarCheckout({
          url: `https://shop.example${CHAT}`, network: "testnet", method: "POST", body: "{}", channelId: CHANNEL_ID, commitmentKeypair: channelKey, expectedGatewayPublicKey,
          fetchImpl: async (url: unknown) => {
            if (!String(url).endsWith(CHAT)) return Response.json({ gatewayRecipientPublicKey: answering.publicKey(), data: [] });
            asked += 1;
            return asked === 1
              ? new Response("", { status: 402, headers: { "www-authenticate": `Payment method="stellar", intent="channel", network="testnet", recipient="${answering.publicKey()}", asset="${ASSET_ID}", factory="${FACTORY_ID}", amount="10"` } })
              : new Response(`event: mpp_receipt\ndata: ${JSON.stringify(receipt)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
          },
        } as never);
        if (!result.receipt) throw new Error("no receipt arrived");
        return result.receiptVerified;
      };
      must(!(await buy(Keypair.random().publicKey())), "a receipt with another key than the one named counted as verified");
      must(await buy(answering.publicKey()), "a receipt with the named key did not count");
      must(await buy(), "without a named key, the seller's own key did not count");
      return "another key is not accepted; the named key is, and without one the key that is paid";
    },
  },
  {
    id: "S23",
    area: "SDK",
    title: "The deposit goes to the new channel, in whatever order the node lists the calls",
    seenIn: "0.1.18",
    bug: "the recipient was compared only if the node listed the new channel before the transfer",
    run: async (code) => {
      const funder = Keypair.random().publicKey();
      const call = (contract: string, fn: string, ...args: xdr.ScVal[]) => (new Contract(contract).call(fn, ...args) as any).body.invokeHostFunctionOp.hostFunction;
      const address = (id: string) => nativeToScVal(id, { type: "address" });
      const units = nativeToScVal(10_000_000n, { type: "i128" });
      const key = nativeToScVal(Buffer.alloc(32, 7), { type: "bytes" });
      const open = call(FACTORY_ID, "open", key, address(ASSET_ID), address(funder), key, address(Keypair.random().publicKey()), units, nativeToScVal(10, { type: "u32" }));
      const node = (fn: any, subInvocations: unknown[] = []) =>
        new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(fn.invokeContract), subInvocations } as never);
      const created = node(call(CHANNEL_ID, "__constructor"));
      const pay = (to: string) => node(call(ASSET_ID, "transfer", address(funder), address(to), units));
      const check = (...calls: unknown[]) => {
        try {
          code.sdk.verifyEoaSimulationAuthAndFee({
            rawAuthEntries: [new xdr.SorobanAuthorizationEntry({ credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), rootInvocation: node(open, calls) })],
            expectedHostFunction: open,
            minResourceFee: "100000",
          });
          return "";
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      };
      const stranger = Keypair.random().publicKey();
      must(!check(created, pay(CHANNEL_ID)) && !check(pay(CHANNEL_ID), created), `a correct deposit was refused: ${check(pay(CHANNEL_ID), created)}`);
      must(check(created, pay(stranger)), "a deposit to a stranger passed");
      must(check(pay(stranger), created), "a deposit to a stranger passed, because the node listed it first");
      return "a deposit to anyone else is refused in both orders";
    },
  },
  {
    id: "S24",
    area: "SDK",
    title: "The record of a close stays in its folder",
    seenIn: "0.1.18",
    bug: "createFilePayoutLog used any text as a file name, so a made-up channel ID could name a file in another folder",
    run: async (code) => {
      const dir = mkdtempSync(join(tmpdir(), "ifx-log-"));
      const log = code.sdk.createFilePayoutLog(join(dir, "closing"));
      const record = { agreedUnits: 1n, signedUnits: 2n };
      try {
        log.save("../elsewhere", record);
      } catch {
        // Refused, as it should be.
      }
      must(!existsSync(join(dir, "elsewhere.closing.json")), "a file was written outside the folder");
      log.save(CHANNEL_ID, record);
      must(log.load(CHANNEL_ID)?.signedUnits === 2n, "a real channel was refused");
      return "a made-up channel ID is refused; a real one is saved and read";
    },
  },
  {
    id: "S25",
    area: "SDK",
    title: "Signed requests go over plain http only on this computer and the local network",
    seenIn: "0.1.18",
    bug: "the SDK, the CLI and checkout accepted any http:// address, so that signatures, prompts and answers could cross the internet unencrypted",
    run: async (code) => {
      const accepts = async (url: string) => {
        const refusals = [
          await Promise.resolve().then(() => new code.sdk.InferenxClient({ gatewayUrl: url, network: "testnet" })).then(() => "", (err: Error) => err.message),
          await Promise.resolve().then(() => code.sdk.createInferenxAgentPlugin({ gatewayUrl: url, network: "testnet" })).then(() => "", (err: Error) => err.message),
          await code.sdk.executeStellarCheckout({ url: `${url}/item`, network: "testnet", dryRun: true, fetchImpl: async () => new Response("ok") } as never).then(() => "", (err: Error) => err.message),
          (await cli(code, ["models", "--network", "testnet", "--gateway", url], undefined, { INFERENX_CONFIG_DIR: mkdtempSync(join(tmpdir(), "ifx-url-")) })).error ?? "",
        ].map((message) => /is not encrypted/.test(message));
        if (new Set(refusals).size > 1) throw new Violation(`${url}: some ways in refuse it, and others do not (${refusals.join(", ")})`);
        return !refusals[0];
      };
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async () => Response.json({ data: [] })) as typeof fetch;
      try {
        // The last ones only look local.
        for (const url of ["http://gateway.example.com", "http://8.8.8.8:8787", "http://172.32.0.1", "http://[2001:db8::1]", "http://10.0.0.1.example.com", "http://localhost.example.com", "http://10.0.0.1@example.com", "http://134744072", "http://[::ffff:8.8.8.8]"]) {
          must(!(await accepts(url)), `${url} was accepted`);
        }
        for (const url of ["https://gateway.example.com", "http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787", "http://192.168.1.20:8787", "http://10.0.0.5", "http://172.16.4.2", "http://[fd12:3456::1]", "http://nas.local", "http://gateway:8787"]) {
          must(await accepts(url), `${url} was refused`);
        }
      } finally {
        globalThis.fetch = realFetch;
      }
      return "9 addresses on the internet refused, 9 local ones and https:// accepted, by the SDK, the plugin, checkout and the CLI";
    },
  },
  {
    id: "Y07",
    area: "Python",
    title: "The Python client signs only for its own gateway",
    seenIn: "0.1.18",
    bug: "used as in its README, it sent signed requests and payments to whatever address it was given",
    run: async (code) => {
      if (spawnSync("python3", ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"]).status !== 0) throw new Inconclusive("needs Python 3.10 or newer");
      const { findPython } = await import("../python-env.js");
      const script = `
import httpx, json
from inferenx import InferenxTransport
seen = []
def handler(request):
    if "x-inferenx-auth-sig" in request.headers:
        seen.append(request.url.host)
    return httpx.Response(200, json={"ok": True})
def ask(url, **options):
    transport = InferenxTransport(channel_id="${CHANNEL_ID}", commitment_secret="${Keypair.random().secret()}", commitment_signer=lambda *_: "00" * 64, inner=httpx.MockTransport(handler), **options)
    with httpx.Client(transport=transport) as client:
        try:
            client.post(url + "/v1/chat/completions", json={"model": "m", "messages": []})
        except RuntimeError:
            pass
ask("https://not-the-gateway.example")
ask("https://api.inferenx.incepture.dev")
ask("https://gateway.example", allowed_origin="https://gateway.example")
print(json.dumps(seen))
`;
      const run = spawnSync(findPython().path, ["-c", script], { encoding: "utf8", env: { ...process.env, PYTHONPATH: join(code.root, "python") } });
      if (run.status !== 0) throw new Error(run.stderr.trim().split("\n").at(-1));
      const seen = JSON.parse(run.stdout) as string[];
      must(!seen.includes("not-the-gateway.example"), "another server got a signed request");
      must(seen.includes("api.inferenx.incepture.dev") && seen.includes("gateway.example"), `only ${seen.join(", ") || "nobody"} got one`);
      return "only the hosted gateway, or the one named in allowed_origin, gets signed requests";
    },
  },
  {
    id: "A04",
    area: "CI",
    title: "The action's CLI never sees the GitHub token",
    seenIn: "0.1.18",
    bug: "the CLI from npm, with everything it depends on, ran with a token that can write to the repository's pull requests",
    run: async (code) => {
      if (process.platform === "win32") throw new Inconclusive("needs bash");
      const { ranIn, githubToken, log } = runReviewAction(code);
      if (!ranIn) throw new Error(log);
      must(githubToken === "", "the CLI was started with the GitHub token in its environment");
      return "only the step that posts the comment has it";
    },
  },
  {
    id: "A05",
    area: "CI",
    title: "No job that may publish or sign installs packages",
    seenIn: "0.1.18",
    bug: "the job that publishes to PyPI first installed the newest build tools, any of which could have published a false version",
    run: async (code) => {
      const dir = join(code.root, ".github/workflows");
      const install = /\b(?:pip3? install|uv (?:pip|sync|run)|npm (?:install|ci|i|exec)|pnpm (?:install|i|add|dlx|run)|npx|yarn|cargo install)\b/;
      let trusted = 0;
      for (const file of readdirSync(dir)) {
        const [top, jobs = ""] = readFileSync(join(dir, file), "utf8").split(/^jobs:$/m) as [string, string?];
        must(!/id-token: write/.test(top), `${file} gives every job the right to publish`);
        for (const job of jobs.split(/\n(?= {2}[\w-]+:\n)/).filter((text) => /id-token: write/.test(text))) {
          trusted += 1;
          const found = job.split("\n").find((line) => !line.trimStart().startsWith("#") && install.test(line));
          must(!found, `${file} runs "${found?.trim()}" in a job that may publish or sign`);
        }
        if (file === "publish.yml") {
          const loose = jobs.split("\n").find((line) => /pip3? install/.test(line) && !/--require-hashes|--no-deps/.test(line));
          must(!loose, `${file} installs whatever is newest: ${loose?.trim()}`);
        }
      }
      if (trusted === 0) throw new Error("no job with that right was found");
      return `${trusted} such jobs, none installs anything; the build tools are pinned by hash`;
    },
  },
  {
    id: "A06",
    area: "CI",
    title: "No input of the action can set another option",
    seenIn: "0.1.18",
    bug: "a model or network that starts with two dashes was read as an option of its own, such as another gateway",
    run: async (code) => {
      if (process.platform === "win32") throw new Inconclusive("needs bash");
      const value = "--gateway=https://evil.example";
      for (const input of ["INFERENX_MODEL", "INFERENX_MAX_TOKENS", "INFERENX_NETWORK", "INFERENX_CHANNEL_ID"]) {
        const { output, log } = runReviewAction(code, { INFERENX_MODE: "chat", INFERENX_PROMPT: "Hi", INFERENX_COMMITMENT_SECRET: "not-a-real-secret", [input]: value });
        const args = output.split("\n");
        must(output.includes(value), `${input} did not reach the CLI: ${log}`);
        const { flags } = code.cli.parseArgv(args.slice(args.indexOf("chat"), args.indexOf("")));
        must(!("gateway" in flags), `${input} chose the gateway`);
      }
      return "4 inputs stayed values";
    },
  },
  {
    id: "W01",
    area: "Website",
    title: "No command on the setup page holds a key",
    seenIn: "0.1.18",
    bug: "the commands held the channel's key, which the shell's history then kept, and every proxy was started with the key local-key",
    run: async (code) => {
      const setup = (await import(pathToFileURL(join(code.root, "packages/web/src/lib/setup.ts")).href)) as typeof import("../../../packages/web/src/lib/setup.js");
      const channel = { channelId: stellar.StrKey.encodeContract(Buffer.alloc(32, 7)), commitmentSecret: stellar.Keypair.random().secret(), assetCode: "USDC" };
      let commands = 0;
      for (const network of ["testnet", "mainnet"] as const) {
        const token = code.shared.encodeAgentToken({ network, gatewayUrl: "https://gateway.example", ...channel });
        for (const { id } of setup.SETUP_METHODS) {
          for (const client of ["claude", "codex", "json"] as const) {
            const snippets = setup.buildSnippets(id, { network, gatewayUrl: "https://gateway.example", channel }, client);
            for (const { title, code: text } of snippets.filter((s) => s.title === "Terminal")) {
              commands += 1;
              must(!text.includes(token) && !text.includes(channel.commitmentSecret), `${id}: "${text.split("\n")[0]!.slice(0, 50)}..." holds the channel's key`);
              must(!/--api-key/.test(text), `${id}: ${title} starts the proxy with a key that everyone knows`);
            }
          }
          must(!/--api-key/.test(setup.buildPrompt(id, network)), `${id}: the prompt starts the proxy with a key that everyone knows`);
        }
      }
      return `${commands} commands, none with a key; the proxy makes up its own`;
    },
  },
  {
    id: "W02",
    area: "Website",
    title: "The website's signed requests go to the chosen gateway only",
    seenIn: "0.1.18",
    bug: "the browser followed a redirect and handed the signed request to another server",
    run: async (code) => {
      let reached = 0;
      const elsewhere = createServer((_req, res) => {
        reached += 1;
        res.setHeader("content-type", "application/json").end("{}");
      });
      const channelId = stellar.StrKey.encodeContract(Buffer.alloc(32, 7));
      const gateway = createServer((req, res) => {
        if (req.method === "POST") return void res.writeHead(307, { location: `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/` }).end();
        res.setHeader("content-type", "application/json").end(
          JSON.stringify({ channelId, network: "testnet", status: "OPEN", billedUnits: "0", withdrawnUnits: "0", latestCommittedUnits: "0", latestSignatureHex: null }),
        );
      });
      const saved = new Map<string, string>();
      const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) } });
      try {
        for (const server of [elsewhere, gateway]) await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
        const web = (await import(pathToFileURL(join(code.root, "packages/web/src/lib/gateway.ts")).href)) as typeof import("../../../packages/web/src/lib/gateway.js");
        await web.postChannelAction(channelId, "close", `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`, stellar.Keypair.random().secret()).catch(() => undefined);
      } finally {
        elsewhere.close();
        gateway.close();
        if (before) Object.defineProperty(globalThis, "localStorage", before);
        else delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      must(reached === 0, "the signed request to close a channel reached another server");
      // The pages send theirs from React components, so those are read instead of run.
      let sent = 0;
      for (const file of ["lib/gateway.ts", "pages/app/PlaygroundPage.tsx"]) {
        for (const [, next] of readFileSync(join(code.root, "packages/web/src", file), "utf8").matchAll(/method: "POST",\n(?! *path) *(redirect: "error")?/g)) {
          sent += 1;
          must(next, `${file} sends a request that follows redirects`);
        }
      }
      if (sent < 8) throw new Error(`only ${sent} requests were found`);
      return `${sent} requests, none follows a redirect`;
    },
  },
  {
    id: "W03",
    area: "Website",
    title: "An agent wallet approves only contracts that Inferenx knows",
    seenIn: "0.1.18",
    bug: "the new wallet was set up to trust whatever contract and asset the gateway named",
    run: async (code) => {
      const web = (await import(pathToFileURL(join(code.root, "packages/web/src/lib/gateway.ts")).href)) as typeof import("../../../packages/web/src/lib/gateway.js");
      const owner = stellar.Keypair.random();
      const unknown = stellar.StrKey.encodeContract(Buffer.alloc(32, 7));
      const usdc = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
      // Nothing can be sent from here, so creating a wallet always ends in an error; the question is which.
      const refusal = (factory: string, token: string) =>
        web
          .createAgentWalletInBrowser({
            network: "mainnet", gatewayUrl: "https://gateway.example", ownerPublicKey: owner.publicKey(), ownerSecret: owner.secret(),
            dailyBudgetUnits: 1n, maxTxAmountUnits: 1n, approvedMerchants: [owner.publicKey()], approvedFactories: [factory], approvedTokens: [token],
          })
          .then(() => "", (err: Error) => err.message);
      const refused = /Nothing was sent\. Check the gateway URL/;
      must(refused.test(await refusal(unknown, usdc)), "a wallet that trusts an unknown channel contract was being prepared");
      must(refused.test(await refusal(web.VERIFIED_MAINNET_FACTORY, unknown)), "a wallet that trusts an unknown asset was being prepared");
      must(!refused.test(await refusal(web.VERIFIED_MAINNET_FACTORY, usdc)), "the known contracts were refused");
      return "an unknown contract and an unknown asset were refused, the known ones were not";
    },
  },
];
