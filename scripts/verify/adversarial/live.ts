/**
 * Checks against the deployed gateway and real Stellar contracts. Testnet funds itself. Mainnet
 * opens two sponsored channels of 0.10 USDC each, spends less than a cent, and closes
 * both.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { cli, Inconclusive, Keypair, must, sleep, stellar, Violation, type Check, type Code } from "./core.js";

const CHAT = "/v1/chat/completions";
const EMOJI = "🍵🫖🧋🪷".repeat(120);
const EMOJI_TOKENS = 1440;
const CHINESE = "你好世界我们来聊一聊关于茶叶的历史和文化吧".repeat(20);

interface Channel {
  id: string;
  key: Keypair;
  open: boolean;
  /** Waiting for its refund: the keys stay on disk and the suite does not try to close it. */
  disputed?: boolean;
}

export interface LiveOptions {
  network: "testnet" | "mainnet";
  gatewayUrl?: string;
  model?: string;
  /** Mainnet only. Testnet always uses a fresh account from the faucet. */
  funderSecret?: string;
  /** How many channels the run will open. */
  channels: number;
}

export class Live {
  readonly mainnet: boolean;
  readonly gatewayUrl: string;
  readonly model: string;
  readonly depositUnits: bigint;
  /** Mainnet keys go to the home folder, because a refund can take a day. */
  readonly dir: string;
  readonly session: string;
  readonly channels: Channel[] = [];
  funder!: Keypair;
  health!: Record<string, any>;
  assets!: Array<{ code: string; contractId: string; issuer?: string; enabled?: boolean }>;
  asset!: { code: string; contractId: string; issuer?: string };
  /** Price per million tokens in the channel's units. */
  price = { input: 0n, output: 0n };
  /** Opened by the CLI and shared by the CLI and MCP checks. */
  tools?: Channel;
  private mainChannel?: Promise<Channel>;
  private nextRequestAt = 0;

  constructor(readonly code: Code, readonly options: LiveOptions) {
    this.mainnet = options.network === "mainnet";
    this.gatewayUrl =
      options.gatewayUrl ?? `https://${this.mainnet ? "" : "testnet-"}api.inferenx.incepture.dev`;
    this.model =
      options.model ?? (this.mainnet ? "openai/gpt-4o-mini" : "nvidia/nemotron-3.5-super-vl:free");
    const parent = this.mainnet ? join(homedir(), ".inferenx-verify") : tmpdir();
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    this.dir = mkdtempSync(join(parent, "ifx-verify-"));
    this.session = join(this.dir, "session.json");
    this.depositUnits = this.mainnet ? 1_000_000n : 10_000_000n;
  }

  /** Keeps the suite below the gateway's rate limit, and waits when it is reached anyway. */
  readonly fetch: typeof fetch = async (input, init) => {
    for (let attempt = 1; ; attempt += 1) {
      const wait = this.nextRequestAt - Date.now();
      this.nextRequestAt = Math.max(Date.now(), this.nextRequestAt) + 100;
      if (wait > 0) await sleep(wait);
      const res = await fetch(input, init);
      if (res.status !== 429 || attempt >= 4) return res;
      if (!(await res.clone().text()).includes("RATE_LIMITED")) return res;
      await sleep((Number(res.headers.get("retry-after")) || 15) * 1000 + 500);
    }
  };

  newClient = () =>
    new this.code.sdk.InferenxClient({
      gatewayUrl: this.gatewayUrl,
      network: this.options.network,
      fetchImpl: this.fetch,
    });

  async start(): Promise<void> {
    const client = this.newClient();
    this.health = (await client.getHealth()) as Record<string, any>;
    this.assets = ((await client.listAssets()) as { data: Live["assets"] }).data;
    const code = this.mainnet ? "USDC" : "XLM";
    const asset = this.assets.find((a) => a.code === code && a.enabled !== false);
    if (!asset) throw new Error(`${code} is not enabled on ${this.gatewayUrl}`);
    this.asset = asset;
    const models = ((await client.listModels()) as { data: Array<Record<string, any>> }).data;
    const model = models.find((m) => m.id === this.model);
    if (!model) throw new Error(`${this.model} is not offered by ${this.gatewayUrl}`);
    this.price = { input: BigInt(model.inputPriceUnitsPer1M), output: BigInt(model.outputPriceUnitsPer1M) };

    if (this.mainnet) {
      const needed = Number(this.depositUnits * BigInt(this.options.channels)) / 1e7;
      if (!this.options.funderSecret) {
        throw new Error(`Set INFERENX_FUNDER_SECRET to a Mainnet account holding at least ${needed} USDC.`);
      }
      this.funder = Keypair.fromSecret(this.options.funderSecret);
      const res = await fetch(`https://horizon.stellar.org/accounts/${this.funder.publicKey()}`);
      const { balances = [] } = (await res.json()) as { balances?: Array<Record<string, string>> };
      const held = balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === asset.issuer)?.balance ?? "0";
      if (Number(held) < needed) {
        throw new Error(`${this.funder.publicKey()} holds ${held} USDC, but this run needs ${needed}. Unspent USDC is refunded.`);
      }
    } else {
      this.funder = Keypair.random();
      const res = await fetch(`https://friendbot.stellar.org/?addr=${this.funder.publicKey()}`);
      if (!res.ok) throw new Error(`The Testnet faucet failed (${res.status}). Try again in a minute.`);
    }
  }

  async openChannel(depositUnits = this.depositUnits): Promise<Channel> {
    const open = (attempt: number): Promise<Channel> =>
      this.newClient()
        .openChannel({
          factoryContractId: this.health.channelFactoryContract,
          assetContractId: this.asset.contractId,
          assetCode: this.asset.code,
          assetIssuer: this.asset.issuer || undefined,
          funderKeypair: this.funder,
          recipientPublicKey: this.health.gatewayRecipientPublicKey,
          initialDepositUnits: depositUnits,
          refundWaitingPeriodLedgers: this.health.minRefundWaitingPeriodLedgers,
          sponsored: this.mainnet,
          onOpened: (ch) => void this.remember(ch.channelId, ch.commitmentKeypair),
        })
        .then(
          ({ channelId }) => this.channels.find((ch) => ch.id === channelId)!,
          async (err: Error) => {
            if (attempt >= 3 || this.mainnet) throw new Error(`could not open a channel: ${err.message}`);
            await sleep(5000);
            return open(attempt + 1);
          },
        );
    return open(1);
  }

  /** Writes the keys to disk until the channel is closed, so an interrupted run loses nothing. */
  remember(id: string, key: Keypair): Channel {
    const channel = { id, key, open: true };
    this.channels.push(channel);
    writeFileSync(
      join(this.dir, `${id}.json`),
      JSON.stringify({
        gatewayUrl: this.gatewayUrl,
        network: this.options.network,
        channelId: id,
        assetCode: this.asset.code,
        commitmentSecret: key.secret(),
        ...(this.mainnet ? {} : { funderSecret: this.funder.secret() }),
        updatedAt: new Date().toISOString(),
      }),
      { mode: 0o600 },
    );
    return channel;
  }

  closed(channel: Channel): void {
    channel.open = false;
    rmSync(join(this.dir, `${channel.id}.json`), { force: true });
  }

  /** The channel used by the checks that only send requests. */
  main(): Promise<Channel> {
    this.mainChannel ??= this.openChannel();
    return this.mainChannel;
  }

  ask(channel: Channel, prompt: string, extra: Record<string, unknown> = {}, client = this.newClient()) {
    return client.chatCompletionsStream({
      channelId: channel.id,
      commitmentKeypair: channel.key,
      model: this.model,
      maxTokens: 60,
      messages: [{ role: "user", content: prompt }],
      expectedGatewayPublicKey: this.health.gatewayRecipientPublicKey,
      ...extra,
    });
  }

  /** Free models are sometimes overloaded, which says nothing about Inferenx. */
  async whenModelAnswers<T>(run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const busy = /FREE_ANSWER|free answers|UPSTREAM|upstream|provider|overloaded|ended early|model stopped/.test(message);
        if (err instanceof Violation || !busy) throw err;
        if (attempt >= 3) throw new Inconclusive(`${this.model} did not answer 3 times: ${message}`);
        await sleep(10_000);
      }
    }
  }

  async status(channel: Channel) {
    const s = (await this.newClient().getChannelStatus(channel.id)) as Record<string, any>;
    return {
      billed: BigInt(s.billedUnits),
      signed: BigInt(s.latestCommittedUnits),
      paid: BigInt(s.withdrawnUnits),
      reserved: BigInt(s.reservedUnits ?? 0),
      status: String(s.status),
    };
  }

  /** Reads the channel contract through a public RPC node, without asking the gateway. */
  /** Public nodes can lag behind, so this asks again while the payout is not the expected one. */
  async onChain(channel: Channel, expected?: bigint) {
    const config = this.code.gateway.loadGatewayConfig({
      NODE_ENV: "development",
      CHAIN_NETWORK: this.options.network,
      GATEWAY_RECIPIENT_PUBLIC_KEY: this.health.gatewayRecipientPublicKey,
      // A public node first, so that this does not depend on the gateway that is being checked.
      PAID_RPC_URL: `https://${this.mainnet ? "mainnet.sorobanrpc.com" : "soroban-testnet.stellar.org"}`,
      CHAIN_RPC_URL: `${this.gatewayUrl}/v1/rpc`,
    });
    const chain = new this.code.gateway.RpcChainChannelService(config);
    let state = await chain.getOnChainState(channel.id);
    for (let i = 0; i < 8 && expected !== undefined && state.withdrawnUnits !== expected; i += 1) {
      await sleep(2_000);
      state = await chain.getOnChainState(channel.id);
    }
    return state;
  }

  /** Cooperative close, waiting for answers that are still being billed. */
  async close(channel: Channel): Promise<Record<string, any>> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await this.newClient().closeChannel(channel.id, channel.key);
        this.closed(channel);
        return result;
      } catch (err) {
        if (attempt >= 8 || !String(err).includes("STREAM_IN_FLIGHT")) throw err;
        await sleep(15_000);
      }
    }
  }

  signed(channel: Channel, path: string, body: string) {
    return {
      "content-type": "application/json",
      "x-inferenx-channel-id": channel.id,
      ...this.code.shared.signChannelAuthHeaders({
        method: "POST",
        path,
        channelId: channel.id,
        commitmentKeypair: channel.key,
        body,
      }),
    };
  }

  /** Pays in advance for one chat of `maxTokens`: asks for its price, then signs for it. */
  async prepay(channel: Channel, maxTokens: number): Promise<bigint> {
    const body = JSON.stringify({ model: this.model, max_tokens: maxTokens, messages: [{ role: "user", content: "Say hi." }] });
    const res = await this.fetch(this.gatewayUrl + CHAT, { method: "POST", body, headers: this.signed(channel, CHAT, body) });
    const quote = (await res.json()) as { requiredCumulativeUnits?: string };
    // Not a 402: the channel had enough credit already.
    if (res.status !== 402 || !quote.requiredCumulativeUnits) return (await this.status(channel)).signed;
    const units = BigInt(quote.requiredCumulativeUnits);
    await this.newClient().submitCommitment(channel.id, units, channel.key);
    return units;
  }

  /** A total far above the bill, which the gateway must not even store. */
  async signFarAhead(channel: Channel): Promise<bigint> {
    const units = (this.depositUnits * 9n) / 10n;
    const answer = await this.newClient()
      .submitCommitment(channel.id, units, channel.key)
      .then(() => "accepted", (err: Error) => err.message);
    must(answer.includes("COMMITMENT_TOO_FAR_AHEAD"), `signing for ${units} units, far above the bill: ${answer.slice(0, 160)}`);
    return units;
  }

  /** Calls a tool of the hosted MCP server with a signed request. */
  async hostedMcp(channel: Channel, tool: string, body: Record<string, unknown>, args: Record<string, unknown> = {}) {
    const headers = this.signed(channel, `/mcp/${tool}`, JSON.stringify(body)) as Record<string, string>;
    const call = async () => {
      const res = await this.fetch(`${this.gatewayUrl}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: tool,
            arguments: {
              ...body,
              ...args,
              authTimestamp: headers["x-inferenx-auth-ts"],
              authSignatureHex: headers["x-inferenx-auth-sig"],
            },
          },
        }),
      });
      const { result, error } = (await res.json()) as any;
      return {
        isError: Boolean(error ?? result?.isError),
        text: String(error?.message ?? result?.content?.[0]?.text ?? ""),
        data: result?.structuredContent as Record<string, any> | undefined,
      };
    };
    return { ...(await call()), again: call };
  }

  cli(argv: string[], env: Record<string, string | undefined> = {}) {
    return cli(this.code, [...argv, "--network", this.options.network, "--session", this.session], undefined, env);
  }

  /** Closes what the checks left open and says how to recover anything that could not be closed. */
  async finish(): Promise<string[]> {
    const left: string[] = [];
    for (const channel of this.channels.filter((ch) => ch.open && !ch.disputed)) {
      await this.close(channel).catch((err: Error) => {
        left.push(
          `Channel ${channel.id} is still open (${err.message.slice(0, 120)}). Its keys are in ${join(this.dir, `${channel.id}.json`)}. To close it: pnpm cli close --session <that file>. To take the deposit back without the gateway: pnpm cli dispute --session <that file>`,
        );
      });
    }
    if (left.length === 0 && !this.channels.some((ch) => ch.disputed)) rmSync(this.dir, { recursive: true, force: true });
    return left;
  }
}

/** What a child process needs from this one: where programs are, and how to reach the network. */
const inherited = (...names: string[]) =>
  Object.fromEntries(names.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));

const nonce = () => `verify-${Keypair.random().publicKey().slice(1, 25)}`;

/** Passes requests on to the gateway, except for the registrations it is told to fail. */
async function failingRegistration(live: Live) {
  let failing = true;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (failing && req.url === "/v1/channels/register") {
      res.writeHead(400, { "content-type": "application/json" });
      res.end('{"error":"SIMULATED_FAILURE"}');
      return;
    }
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([k]) => k === "content-type" || k.startsWith("x-")),
    ) as Record<string, string>;
    const answer = await live.fetch(live.gatewayUrl + req.url, {
      method: req.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    res.writeHead(answer.status, { "content-type": answer.headers.get("content-type") ?? "application/json" });
    res.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    recover: () => void (failing = false),
    stop: () => void server.close(),
  };
}

function toolsChannel(live: Live): Channel {
  if (!live.tools) throw new Error("L01 did not open the channel that this check uses.");
  return live.tools;
}

export const liveChecks: Array<Check<Live>> = [
  {
    id: "L01",
    area: "CLI",
    title: "A deposit survives a failed registration: the keys are saved and `register` finishes the job",
    bug: "the channel was funded on-chain, then the command failed and its only keys were lost",
    run: async (live) => {
      const proxy = await failingRegistration(live);
      try {
        const amount = live.code.shared.formatBaseUnitsToDecimal(live.depositUnits);
        const open = await live.cli(
          ["open", "--deposit", amount, "--asset", live.asset.code, "--gateway", proxy.url, ...(live.mainnet ? ["--sponsored"] : [])],
          { INFERENX_FUNDER_SECRET: live.funder.secret() },
        );
        if (!existsSync(live.session)) {
          must(!/registr/i.test(open.error ?? ""), "the keys were not saved");
          throw new Error(open.error ?? "the channel was not opened");
        }
        const saved = JSON.parse(readFileSync(live.session, "utf8")) as Record<string, string>;
        // Keep the funder's key out of the temporary file; later commands do not need it.
        const { funderSecret: _omitted, ...rest } = saved;
        writeFileSync(live.session, JSON.stringify({ ...rest, gatewayUrl: live.gatewayUrl }), { mode: 0o600 });
        const channel = live.remember(saved.channelId!, Keypair.fromSecret(saved.commitmentSecret!));
        must(/inferenx register/.test(open.error ?? ""), `the error does not say what to do: ${open.error}`);
        proxy.recover();
        const register = await live.cli(["register"]);
        must(register.exit === 0, `register failed: ${register.error}`);
        live.tools = channel;
        return `channel ${channel.id} was recovered and registered`;
      } finally {
        proxy.stop();
      }
    },
  },
  {
    id: "L02",
    area: "CLI",
    title: "Piped output is clean: the answer alone on stdout, and status as valid JSON",
    bug: "payment messages and colour codes were mixed into output that scripts read",
    run: async (live) => {
      const channel = toolsChannel(live);
      const chat = await live.whenModelAnswers(async () => {
        const r = await live.cli(["chat", "Reply with the single word: ready", "--model", live.model, "--max-tokens", "400"]);
        if (r.error || !r.stdout.trim()) throw new Error(`the model stopped: ${r.error ?? r.stderr.slice(-200)}`);
        return r;
      });
      must(!/mpp_|\x1b\[|Model Response/.test(chat.stdout), `stdout: ${chat.stdout}`);
      const status = await live.cli(["status"]);
      const parsed = JSON.parse(status.stdout) as { channelId: string };
      must(parsed.channelId === channel.id, "status is about another channel");
      return `stdout was exactly "${chat.stdout.trim().slice(0, 60)}"; status parsed as JSON`;
    },
  },
  {
    id: "L03",
    area: "MCP",
    title: "The local MCP server works with default settings",
    bug: "the default model was refused on Testnet, and an empty gateway setting broke every call",
    run: async (live) => {
      const channel = toolsChannel(live);
      const { mcpClient, mcpStdio } = live.code;
      const transport = new mcpStdio.StdioClientTransport({
        command: process.execPath,
        args: [join(live.code.root, "packages/mcp-server/dist/bin.js")],
        stderr: "ignore",
        env: {
          ...inherited("PATH", "HOME", "SystemRoot", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY", "NODE_EXTRA_CA_CERTS"),
          CHAIN_NETWORK: live.options.network,
          // As sent by hosts that pass unset options as empty text.
          INFERENX_GATEWAY_URL: live.options.gatewayUrl ?? "",
          INFERENX_MAX_COST_UNITS: "",
          INFERENX_FUNDER_SECRET: "",
          INFERENX_CHANNEL_ID: channel.id,
          INFERENX_COMMITMENT_SECRET: channel.key.secret(),
        },
      });
      const mcp = new mcpClient.Client({ name: "adversarial-verification", version: "1.0.0" });
      await mcp.connect(transport);
      try {
        const answer = await live.whenModelAnswers(async () => {
          const r = (await mcp.callTool(
            { name: "inferenx_chat", arguments: { prompt: "Say hello.", maxTokens: 400 } },
            undefined,
            { timeout: 180_000 },
          )) as any;
          const text = String(r.content?.[0]?.text);
          if (r.isError) throw new Error(text);
          return JSON.parse(text);
        });
        must(answer.receiptVerified === true, "the receipt did not verify");
        return `version ${mcp.getServerVersion()?.version}; ${answer.model} answered for ${answer.receipt.costUnits} units, receipt verified`;
      } finally {
        await mcp.close();
      }
    },
  },
  {
    id: "L04",
    area: "MCP",
    title: "Hosted MCP runs a signed call once and closes for the exact bill only",
    bug: "it accepted a payout of 9,000,000 units for a bill of 12",
    run: async (live) => {
      const channel = toolsChannel(live);
      const networkPassphrase = live.mainnet ? stellar.Networks.PUBLIC : stellar.Networks.TESTNET;
      const signUnits = (units: bigint) =>
        Buffer.from(
          channel.key.sign(
            Buffer.from(
              live.code.shared.buildCommitmentPayload({
                channelId: channel.id,
                cumulativeAmountUnits: units,
                networkPassphrase,
              }),
            ),
          ),
        ).toString("hex");
      const tooMuch = await live.signFarAhead(channel);
      await live.prepay(channel, 1000);

      const chat = await live.whenModelAnswers(async () => {
        const r = await live.hostedMcp(channel, "inferenx_chat", {
          channelId: channel.id,
          model: live.model,
          prompt: "Say hello.",
          systemPrompt: "",
          maxTokens: 400,
          authNonce: nonce(),
        });
        if (r.isError) throw new Error(r.text);
        return r;
      });
      must(typeof chat.data?.answer === "string", "structuredContent has no answer");
      const again = await chat.again();
      must(again.isError && /replay/i.test(again.text), `the same call again: ${again.text.slice(0, 100)}`);

      const close = (units?: bigint) =>
        live.hostedMcp(
          channel,
          "inferenx_close_channel",
          { channelId: channel.id, finalCommitmentUnits: units?.toString() ?? "", authNonce: nonce() },
          units === undefined ? { finalCommitmentUnits: undefined } : { finalCommitmentSignatureHex: signUnits(units) },
        );
      const { billed } = await live.status(channel);
      must((await close()).isError, "closed without an exact amount");
      must((await close(tooMuch)).isError, `accepted ${tooMuch} units for a bill of ${billed}`);
      const exact = await close(billed);
      must(!exact.isError, exact.text);
      live.closed(channel);
      const { withdrawnUnits } = await live.onChain(channel, billed);
      must(withdrawnUnits === billed, `billed ${billed}, paid on-chain ${withdrawnUnits}`);
      return `replay refused; ${tooMuch} units refused; paid ${withdrawnUnits} of ${billed} billed, tx ${exact.data?.txHash}`;
    },
  },
  {
    id: "L05",
    area: "CLI",
    title: "Closing a closed channel is not an error",
    bug: "a second close failed with INVALID_FINAL_COMMITMENT_SIGNATURE",
    run: async (live) => {
      const channel = toolsChannel(live);
      if (channel.open) await live.close(channel);
      const { exit, error, stdout } = await live.cli(["close"]);
      must(exit === 0 && /already closed/.test(stdout), `${error ?? stdout}`);
      return stdout.trim();
    },
  },
  {
    id: "L06",
    area: "Gateway",
    title: "Chinese and emoji prompts are covered by what was signed",
    bug: "they were billed at up to 8 times the signed amount, and the channel could not be closed",
    run: async (live) => {
      const channel = await live.main();
      // This channel has no credit yet, so each prompt must be paid for by its own signature.
      const seen: string[] = [];
      for (const [name, prompt] of [["Chinese", CHINESE], ["emoji", EMOJI]] as const) {
        await live.whenModelAnswers(() => live.ask(channel, prompt));
        const { billed, signed } = await live.status(channel);
        must(billed <= signed, `${name}: signed ${signed} units, billed ${billed}`);
        seen.push(`${name}: billed ${billed} of ${signed} signed`);
      }
      return seen.join("; ");
    },
  },
  {
    id: "L07",
    area: "SDK",
    title: "Five equal questions at once all get answers",
    bug: "parallel calls broke each other's payments; 2 of 5 were answered",
    run: async (live) => {
      const channel = await live.main();
      const seen: string[] = [];
      for (const shared of [true, false]) {
        const one = live.newClient();
        const outcomes = await Promise.all(
          Array.from({ length: 5 }, () =>
            live
              .whenModelAnswers(async () => {
                const r = await live.ask(channel, "Name one use of payment channels.", { maxTokens: 300 }, shared ? one : live.newClient());
                if (r.finishReason === "error") throw new Error("the model stopped");
                return r.finishReason === "stop" || r.finishReason === "length" ? "ok" : r.finishReason;
              })
              .catch((err: Error) => {
                if (err instanceof Inconclusive) throw err;
                return err.message.slice(0, 120);
              }),
          ),
        );
        const bad = outcomes.filter((o) => o !== "ok");
        must(bad.length === 0, `${5 - bad.length} of 5 answered: ${bad.join(" | ")}`);
        seen.push(`5 of 5 with ${shared ? "one signer" : "separate signers"}`);
      }
      return seen.join("; ");
    },
  },
  {
    id: "L08",
    area: "SDK",
    title: "The metered fetch pays during a long answer and hides payment events",
    bug: "answers for the AI SDK and LangChain stopped at the first payment",
    run: async (live) => {
      const channel = await live.main();
      let payments = 0;
      const client = new live.code.sdk.InferenxClient({
        gatewayUrl: live.gatewayUrl,
        network: live.options.network,
        fetchImpl: (url, init) => {
          if (String(url).endsWith("/commit")) payments += 1;
          return live.fetch(url, init);
        },
      });
      const metered = client.createMeteredFetch({ channelId: channel.id, commitmentKeypair: channel.key });
      const text = await live.whenModelAnswers(async () => {
        const res = await metered(live.gatewayUrl + CHAT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: live.model,
            stream: true,
            max_tokens: 1500,
            messages: [{ role: "user", content: "Write a 700 word essay on tea." }],
          }),
        });
        const body = await res.text();
        if (!res.ok || /"finish_reason":"error"|"UPSTREAM_ERROR"/.test(body)) throw new Error(`the model stopped: ${res.status}`);
        return body;
      });
      const reason = /"finish_reason":"(\w+)"/.exec(text)?.[1];
      must(reason === "stop" || reason === "length", `the answer ended with ${reason}`);
      must(!text.includes("mpp_"), "payment events reached the application");
      must(payments > 0, "no payment was needed, so nothing was tested");
      return `finished with ${reason}, ${payments} payments on the way, no payment events in the output`;
    },
  },
  {
    id: "L09",
    area: "Gateway",
    title: "max_completion_tokens limits the answer and the bill",
    bug: "a limit of 20 tokens was ignored and 650 were billed",
    run: async (live) => {
      const channel = await live.main();
      const metered = live.newClient().createMeteredFetch({ channelId: channel.id, commitmentKeypair: channel.key });
      const usage = await live.whenModelAnswers(async () => {
        const res = await metered(live.gatewayUrl + CHAT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            model: live.model,
            max_completion_tokens: 20,
            messages: [{ role: "user", content: "Write a 400 word essay about tea." }],
          }),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(text);
        return JSON.parse(text).usage as { completion_tokens: number };
      });
      must(usage.completion_tokens <= 40, `billed ${usage.completion_tokens} tokens for a limit of 20`);
      return `billed ${usage.completion_tokens} tokens for a limit of 20`;
    },
  },
  {
    id: "L10",
    area: "Gateway",
    title: "A request's cost limit is never passed",
    bug: "a limit of 60 units ended in a bill of 370",
    run: async (live) => {
      const channel = await live.main();
      const units = (tokens: number, price: bigint) => (BigInt(tokens) * price) / 1_000_000n + 1n;
      const tight = units(EMOJI_TOKENS / 3, live.price.input);
      const before = await live.status(channel);
      const refusal = await live.whenModelAnswers(() =>
        live.ask(channel, EMOJI, { maxCostUnitsPerRequest: tight, maxTokens: 200 }).then(
          () => null,
          (err: Error) => {
            if (err.name === "CostLimitError") return err;
            throw err;
          },
        ),
      );
      const afterTight = await live.status(channel);
      must(afterTight.billed - before.billed <= tight, `limit ${tight}, billed ${afterTight.billed - before.billed}`);

      const limit = units(60, live.price.input) + units(150, live.price.output);
      const answer = await live.whenModelAnswers(() =>
        live.ask(channel, "Write a 600 word essay on tea.", { maxCostUnitsPerRequest: limit, maxTokens: 2000 }),
      );
      const { billed } = await live.status(channel);
      const cost = billed - afterTight.billed;
      must(cost <= limit, `limit ${limit}, billed ${cost}`);
      if (answer.finishReason === "stop" && cost < limit) throw new Inconclusive(`the model stopped by itself after ${cost} of ${limit} units`);
      must(answer.finishReason === "cost_limit" && answer.costLimit?.options.length, `the answer ended with ${answer.finishReason}`);
      return `long emoji prompt with a limit of ${tight}: ${refusal ? "refused, nothing billed" : "within the limit"}; essay stopped at ${cost} of ${limit} units, with an explanation`;
    },
  },
  {
    id: "L11",
    area: "Gateway",
    title: "An unknown model gives 404 with JSON",
    bug: "a made-up free model gave a bare 'Internal Server Error'",
    run: async (live) => {
      const channel = await live.main();
      const body = JSON.stringify({ model: "nope/not-a-model:free", messages: [{ role: "user", content: "hi" }] });
      const res = await live.fetch(live.gatewayUrl + CHAT, { method: "POST", body, headers: live.signed(channel, CHAT, body) });
      const text = await res.text();
      must(res.status === 404 && text.includes("MODEL_NOT_FOUND"), `${res.status} ${text.slice(0, 100)}`);
      return "404 MODEL_NOT_FOUND";
    },
  },
  {
    id: "L12",
    area: "Gateway",
    title: "The same signed request is accepted once",
    bug: "each repeat was run and billed again",
    run: async (live) => {
      const channel = await live.main();
      await live.prepay(channel, 100);
      const body = JSON.stringify({ model: live.model, max_tokens: 16, messages: [{ role: "user", content: "Say hi." }] });
      const request = { method: "POST", body, headers: live.signed(channel, CHAT, body) };
      const first = await live.fetch(live.gatewayUrl + CHAT, request);
      await first.text();
      const { billed } = await live.status(channel);
      const codes: number[] = [];
      for (let i = 0; i < 2; i += 1) {
        const res = await live.fetch(live.gatewayUrl + CHAT, request);
        await res.text();
        codes.push(res.status);
      }
      const after = await live.status(channel);
      must(codes.every((s) => s === 401) && after.billed === billed, `repeats: ${codes.join(", ")}; billed ${billed}, then ${after.billed}`);
      return `repeats: ${codes.join(", ")}; the bill stayed at ${billed} units`;
    },
  },
  {
    id: "L13",
    area: "Gateway",
    title: "When a stream is dropped, billing stops, and the channel cannot close before that",
    bug: "the model kept writing after the caller left, and the whole answer was billed",
    run: async (live) => {
      const channel = await live.main();
      const before = await live.status(channel);
      const maxTokens = 3000;
      const full = (BigInt(maxTokens) * live.price.output) / 1_000_000n;
      await live.prepay(channel, maxTokens + 500);
      const body = JSON.stringify({
        model: live.model,
        stream: true,
        max_tokens: maxTokens,
        messages: [{ role: "user", content: "Write a 3000 word essay on the history of tea. Do not stop early." }],
      });
      const caller = new AbortController();
      const res = await fetch(live.gatewayUrl + CHAT, {
        method: "POST",
        body,
        headers: live.signed(channel, CHAT, body),
        signal: caller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`the stream did not start: ${res.status} ${await res.text()}`);
      const reader = res.body.getReader();
      let received = "";
      const started = Date.now();
      while (Date.now() - started < 60_000 && (received.match(/^data:/gm)?.length ?? 0) < 3) {
        const { done, value } = await reader.read();
        if (done) throw new Inconclusive("the model finished before the stream could be dropped");
        received += Buffer.from(value).toString();
      }
      if (/\[DONE\]|event: error/.test(received)) throw new Inconclusive("the model failed or finished before the stream could be dropped");
      const early = await live
        .newClient()
        .closeChannel(channel.id, channel.key)
        .then(() => "accepted", (err: Error) => err.message);
      if (early === "accepted") live.closed(channel);
      must(/STREAM_IN_FLIGHT/.test(early), `close during the stream: ${early}`);
      caller.abort();
      const dropped = Date.now();
      let now = await live.status(channel);
      while (now.reserved > 0n && Date.now() - dropped < 60_000) {
        await sleep(500);
        now = await live.status(channel);
      }
      const seconds = ((Date.now() - dropped) / 1000).toFixed(1);
      const cost = now.billed - before.billed;
      await sleep(5000);
      const later = await live.status(channel);
      must(later.billed === now.billed, `the bill still grew from ${now.billed} to ${later.billed}`);
      must(Number(seconds) < 8 && cost < full / 2n, `billing ended ${seconds} s after the drop, at ${cost} of about ${full} units`);
      return `close refused during the stream; billing ended ${seconds} s after the drop, at ${cost} of about ${full} units`;
    },
  },
  {
    id: "L14",
    area: "Gateway",
    title: "The final close pays exactly the bill, and closing twice is safe",
    bug: "a close paid everything signed so far, not what was used",
    run: async (live) => {
      const channel = await live.main();
      must(channel.open, "the channel was closed too early");
      const result = await live.close(channel);
      const { billed, status } = await live.status(channel);
      const { withdrawnUnits } = await live.onChain(channel, billed);
      must(withdrawnUnits === billed && status === "CLOSED", `billed ${billed}, paid on-chain ${withdrawnUnits}, status ${status}`);
      const again = await live.newClient().closeChannel(channel.id, channel.key);
      must((again as any).alreadyClosed === true, "the second close did not report alreadyClosed");
      const refunded = live.code.shared.formatBaseUnitsToDecimal(live.depositUnits - billed);
      return `billed ${billed} units, paid ${withdrawnUnits} on-chain, ${refunded} ${live.asset.code} refunded, ${result.explorerUrl}`;
    },
  },
  {
    id: "L15",
    area: "Gateway",
    title: "The gateway can receive every asset it accepts",
    bug: "some Testnet channels could be opened but not closed, because the gateway had no trustline",
    run: async (live) => {
      const account = live.health.gatewayRecipientPublicKey;
      const res = await fetch(`https://horizon${live.mainnet ? "" : "-testnet"}.stellar.org/accounts/${account}`);
      if (!res.ok) throw new Inconclusive(`Horizon answered ${res.status}`);
      const { balances } = (await res.json()) as { balances: Array<Record<string, string>> };
      const assets = live.assets.filter((a) => a.enabled !== false && a.issuer?.startsWith("G"));
      const missing = assets.filter((a) => !balances.some((b) => b.asset_code?.toUpperCase() === a.code.toUpperCase() && b.asset_issuer === a.issuer));
      must(missing.length === 0, `no trustline for ${missing.map((a) => a.code).join(", ")}`);
      return `it has a trustline for each of the ${assets.length} that need one`;
    },
  },
  {
    id: "L16",
    area: "CLI",
    title: "The published packages install and run, and each has a README",
    bug: "`npx @inferenx/cli` failed, `npm install` never finished, and npm showed no description",
    run: async () => {
      const dir = mkdtempSync(join(tmpdir(), "ifx-npm-"));
      try {
        const run = spawnSync("npx", ["-y", "@inferenx/cli@latest", "--version"], {
          cwd: dir,
          encoding: "utf8",
          timeout: 180_000,
          shell: process.platform === "win32",
        });
        must(run.status === 0 && /inferenx \d/.test(run.stdout), run.error?.message ?? run.stderr.slice(-200));
        const missing: string[] = [];
        for (const name of ["cli", "mcp-server", "sdk-client", "shared"]) {
          const res = await fetch(`https://registry.npmjs.org/@inferenx/${name}`);
          if (!res.ok) throw new Inconclusive(`the npm registry answered ${res.status}`);
          const { readme } = (await res.json()) as { readme?: string };
          if (!readme || readme.length < 100 || /no readme/i.test(readme)) missing.push(name);
        }
        must(missing.length === 0, `no README: ${missing.join(", ")}`);
        return `npx printed "${run.stdout.trim()}"; 4 of 4 packages have a README`;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
];

/** Needs a larger deposit and, for the refund, a waiting period: a minute on Testnet, a day on Mainnet. */
export const disputeCheck: Check<Live> = {
  id: "L17",
  area: "Gateway",
  title: "A disputed channel pays its bill, and only its bill, without anyone asking for its status",
  bug: "the gateway got 0 for a bill of 12, or 3,000,000 if it noticed in time",
  run: async (live) => {
    const channel = await live.openChannel();
    await live.whenModelAnswers(() => live.ask(channel, "Say hi."));
    const refused = await live.signFarAhead(channel);
    await live.prepay(channel, 1000);
    const settle = await live
      .newClient()
      .settleChannel(channel.id, channel.key)
      .then(() => "accepted", (err: Error) => err.message);
    const { billed, paid, signed: signedUnits } = await live.status(channel);
    must(paid <= billed, `settling paid ${paid} for a bill of ${billed}`);

    const file = join(live.dir, `${channel.id}.json`);
    const funder = { INFERENX_FUNDER_SECRET: live.funder.secret() };
    const run = (command: string) =>
      cli(live.code, [command, "--network", live.options.network, "--session", file], undefined, funder);
    const dispute = await run("dispute");
    if (dispute.exit !== 0) throw new Error(`dispute failed: ${dispute.error}`);
    channel.disputed = live.mainnet;
    // Only the chain is read from here on. A status request would alert the gateway.
    const deadline = Date.now() + (live.mainnet ? 180_000 : 45_000);
    let claimed = 0n;
    while (claimed === 0n && Date.now() < deadline) {
      await sleep(5000);
      claimed = (await live.onChain(channel)).withdrawnUnits;
    }
    must(claimed > 0n, `billed ${billed} units, nothing was claimed in time`);
    must(claimed <= billed + 1_000n, `billed ${billed} units, claimed ${claimed}`);
    const summary = `prepaying ${refused} units was refused; signed ${signedUnits}, billed ${billed}, settle ${/THRESHOLD/.test(settle) ? "waits for a larger amount" : "paid the bill"}, claimed ${claimed}`;
    if (live.mainnet) {
      throw new Inconclusive(
        `${summary}. The refund is due in about 24 hours: INFERENX_FUNDER_SECRET=S... pnpm cli refund --network mainnet --session ${file}`,
      );
    }
    let refund = await run("refund");
    for (let i = 0; i < 15 && refund.exit !== 0; i += 1) {
      await sleep(5000);
      refund = await run("refund");
    }
    must(refund.exit === 0, `inferenx refund failed: ${refund.error}`);
    const { status } = await live.status(channel);
    must(status !== "OPEN", "the refunded channel is still shown as OPEN");
    live.closed(channel);
    return `${summary}; the rest was refunded and the channel is ${status}`;
  },
};
