/**
 * Runs the gateway of this repository on this computer with an account of its own: funded, able to
 * receive every accepted asset, and with models that need no API key. Stops without leaving money
 * behind.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Asset, type Horizon, Keypair, Networks, Operation } from "@stellar/stellar-sdk";
import { loadProviders } from "../../packages/gateway/dist/providers.js";
import { InferenxClient } from "../../packages/sdk-client/dist/index.js";
import { CHANNEL_HASH } from "../lib/contract-code.js";
import { horizonServer, spendableXlm, submitOperations } from "../lib/horizon.js";
import { ownContracts } from "../lib/own-stack.js";
import { startRelay, type Relay } from "./relay.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** Mainnet: 1 XLM and 0.5 per asset stay locked. The rest pays for settling and sponsored channels. */
export const GATEWAY_XLM = 8;
/** What the relay may spend on models. */
export const RELAY_USDC = 1;

interface State {
  secret: string;
  relay?: { channelId: string; commitmentSecret: string };
}

export interface LocalGatewayOptions {
  network: "testnet" | "mainnet";
  /** Pays for the gateway's account and gets the rest back. Testnet uses the faucet without it. */
  funder?: Keypair;
  port?: number;
  log?: (line: string) => void;
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  return port;
}

/** The file and the variables it names, which are all that the gateway needs of the caller's own settings. */
function providerSettings(): Record<string, string> {
  const file = process.env.PROVIDERS_FILE?.trim();
  if (!file) return {};
  const path = resolve(file);
  const names = [...readFileSync(path, "utf8").matchAll(/"apiKeyEnv"\s*:\s*"([A-Z_][A-Z0-9_]*)"|\$\{([A-Z_][A-Z0-9_]*)\}/g)].map((m) => (m[1] ?? m[2])!);
  return { PROVIDERS_FILE: path, ...Object.fromEntries(names.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : []))) };
}

export class LocalGateway {
  url = "";
  /** From the caller's PROVIDERS_FILE. The first one is a good default for a first question. */
  readonly ownModels: string[];
  readonly dir: string;
  private readonly mainnet: boolean;
  private readonly horizon: Horizon.Server;
  private readonly hosted: string;
  private readonly client: InferenxClient;
  private state!: State;
  private relay?: Relay;
  private child?: ChildProcess;

  constructor(private readonly options: LocalGatewayOptions) {
    this.mainnet = options.network === "mainnet";
    // A mistake in the file should show before any money moves.
    this.ownModels = loadProviders({ network: options.network, markupBps: 0n, env: process.env })
      .flatMap((p) => p.models)
      .filter((m) => this.mainnet || m.external?.testnet)
      .map((m) => m.id);
    this.horizon = horizonServer(this.options.network);
    this.hosted = `https://${this.mainnet ? "" : "testnet-"}api.inferenx.incepture.dev`;
    this.client = new InferenxClient({ gatewayUrl: this.hosted, network: options.network });
    if (options.funder) {
      this.dir = join(homedir(), ".inferenx-gateway", options.network);
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      chmodSync(this.dir, 0o700);
    } else {
      this.dir = mkdtempSync(join(tmpdir(), "inferenx-gateway-"));
    }
  }

  private get key(): Keypair {
    return Keypair.fromSecret(this.state.secret);
  }
  private get statePath(): string {
    return join(this.dir, "keys.json");
  }
  get logPath(): string {
    return join(this.dir, "gateway.log");
  }
  private log(line: string): void {
    this.options.log?.(line);
  }
  private save(): void {
    writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), { mode: 0o600 });
  }

  async start(): Promise<string> {
    if (existsSync(this.statePath)) {
      this.log("An earlier gateway was interrupted. Getting its money back first.");
      this.state = JSON.parse(readFileSync(this.statePath, "utf8")) as State;
      await this.returnMoney();
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    }
    this.state = { secret: Keypair.random().secret() };
    this.save();
    try {
      await this.fund();
      const upstream = await this.models();
      await this.launch(upstream);
      return this.url;
    } catch (err) {
      await this.stop().catch((error: Error) => this.log(error.message));
      throw err;
    }
  }

  /** Creates the account and lets it receive every accepted asset. */
  private async fund(): Promise<void> {
    const destination = this.key.publicKey();
    const { funder } = this.options;
    if (funder) {
      const available = spendableXlm(await this.horizon.loadAccount(funder.publicKey()));
      if (available < GATEWAY_XLM) {
        rmSync(this.dir, { recursive: true, force: true });
        throw new Error(`A local gateway needs ${GATEWAY_XLM} XLM, but ${funder.publicKey()} can send only ${available.toFixed(2)}. Most of it is returned.`);
      }
      await submitOperations(this.horizon, this.options.network, funder, [Operation.createAccount({ destination, startingBalance: String(GATEWAY_XLM) })]);
    } else {
      const res = await fetch(`https://friendbot.stellar.org/?addr=${destination}`);
      if (!res.ok) throw new Error(`The Testnet faucet failed (${res.status}). Try again in a minute.`);
    }
    const passphrase = this.mainnet ? Networks.PUBLIC : Networks.TESTNET;
    const { data } = (await this.client.listAssets()) as { data: Array<{ code: string; issuer?: string; contractId: string }> };
    const trust = data
      .filter((a) => a.issuer)
      .map((a) => {
        // USDe is written USDE on chain. The contract address says which spelling is the real one.
        const asset = [a.code, a.code.toUpperCase()].map((code) => new Asset(code, a.issuer)).find((x) => x.contractId(passphrase) === a.contractId);
        if (!asset) throw new Error(`${a.code} does not match its contract.`);
        return Operation.changeTrust({ asset });
      });
    const hash = await submitOperations(this.horizon, this.options.network, this.key, trust);
    this.log(`New key ${destination}`);
    this.log(`Trustlines for ${trust.length} assets: https://stellar.expert/explorer/${this.mainnet ? "public" : "testnet"}/tx/${hash}`);
    if (ownContracts) this.log(`Channel factory ${ownContracts.channelFactory}, your own`);
  }

  /** Your own providers, or your OpenRouter key. With neither, models are bought from the hosted gateway. */
  private async models(): Promise<{ key: string; baseUrl: string }> {
    const own = process.env.OPENROUTER_API_KEY?.trim();
    if (own) {
      this.log("Models: OpenRouter, with your OPENROUTER_API_KEY");
      return { key: own, baseUrl: process.env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1" };
    }
    if (process.env.PROVIDERS_FILE?.trim()) {
      if (this.ownModels.length === 0) throw new Error("No model of your PROVIDERS_FILE is free, and Testnet money is worth nothing. Add \"testnet\": true to a provider to allow it anyway.");
      this.log(`Models: ${this.ownModels.join(", ")}, from your PROVIDERS_FILE`);
      return { key: "", baseUrl: "https://openrouter.ai/api/v1" };
    }
    const health = (await this.client.getHealth()) as Record<string, any>;
    const { data } = (await this.client.listAssets()) as { data: Array<{ code: string; issuer?: string; contractId: string }> };
    const asset = data.find((a) => a.code === (this.mainnet ? "USDC" : "XLM"))!;
    const { channelId, commitmentKeypair } = await this.client.openChannel({
      factoryContractId: health.channelFactoryContract,
      assetContractId: asset.contractId,
      assetCode: asset.code,
      assetIssuer: asset.issuer || undefined,
      funderKeypair: this.mainnet ? this.options.funder! : this.key,
      recipientPublicKey: health.gatewayRecipientPublicKey,
      initialDepositUnits: BigInt(this.mainnet ? RELAY_USDC : 5) * 10_000_000n,
      refundWaitingPeriodLedgers: health.minRefundWaitingPeriodLedgers,
      sponsored: this.mainnet,
      onOpened: (ch) => {
        this.state.relay = { channelId: ch.channelId, commitmentSecret: ch.commitmentKeypair.secret() };
        this.save();
      },
    });
    this.relay = await startRelay({ client: this.client, gatewayUrl: this.hosted, channelId, key: commitmentKeypair });
    this.log("Models: bought from the hosted gateway over a payment channel, so no API key is needed");
    return { key: this.relay.apiKey, baseUrl: this.relay.baseUrl };
  }

  private async launch(upstream: { key: string; baseUrl: string }): Promise<void> {
    const port = this.options.port ?? (await freePort());
    this.url = `http://127.0.0.1:${port}`;
    const log = createWriteStream(this.logPath, { mode: 0o600 });
    const inherited = Object.fromEntries(
      ["PATH", "HOME", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "NODE_USE_ENV_PROXY", "SystemRoot"].flatMap((k) =>
        process.env[k] ? [[k, process.env[k]!]] : [],
      ),
    );
    this.child = spawn(process.execPath, [join(ROOT, "packages/gateway/dist/server.js")], {
      env: {
        ...inherited,
        ...providerSettings(),
        // A .env file of yours is meant for another gateway.
        INFERENX_ENV_FILE: join(this.dir, "none.env"),
        NODE_ENV: "development",
        CHAIN_NETWORK: this.options.network,
        PORT: String(port),
        PUBLIC_BASE_URL: this.url,
        LOCAL_DB_PATH: join(this.dir, "channels.json"),
        EXPECTED_CHANNEL_WASM_HASH: CHANNEL_HASH,
        ...(ownContracts ? { CHANNEL_FACTORY_CONTRACT: ownContracts.channelFactory } : {}),
        GATEWAY_SIGNER_SECRET_KEY: this.state.secret,
        GATEWAY_RECIPIENT_PUBLIC_KEY: this.key.publicKey(),
        MPP_SECRET_KEY: randomBytes(32).toString("hex"),
        // A public node fails now and then. With a second one, the gateway and its clients can change over.
        PAID_RPC_URL: process.env.PAID_RPC_URL?.trim() || `https://soroban-rpc.${this.options.network}.stellar.gateway.fm`,
        RPC_PROXY_READ_RPM: "300",
        RPC_PROXY_SEND_RPM: "60",
        SPONSOR_OPEN_RPM: "30",
        UPSTREAM_PROVIDER: "openrouter",
        OPENROUTER_API_KEY: upstream.key,
        OPENROUTER_BASE_URL: upstream.baseUrl,
      },
      stdio: ["ignore", "pipe", "pipe"],
      // Ctrl-C must not stop it before the channels that use it are closed.
      detached: process.platform !== "win32",
    });
    this.child.stdout!.pipe(log);
    this.child.stderr!.pipe(log);
    for (let i = 0; i < 60; i += 1) {
      if (this.child.exitCode !== null) break;
      const ok = await fetch(`${this.url}/health`).then((r) => r.ok, () => false);
      if (ok) return this.log(`Gateway ${this.url}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`The gateway did not start: ${readFileSync(this.logPath, "utf8").slice(-600)}`);
  }

  async stop(): Promise<void> {
    if (this.child && this.child.exitCode === null) {
      const exited = new Promise((r) => this.child!.once("exit", r));
      this.child.kill("SIGTERM");
      await Promise.race([exited, new Promise((r) => setTimeout(r, 12_000))]);
      if (this.child.exitCode === null) this.child.kill("SIGKILL");
    }
    await this.relay?.close();
    if (existsSync(this.statePath)) await this.returnMoney();
  }

  /** Closes the relay's channel, sends what the gateway earned to the funder, and closes its account. */
  private async returnMoney(): Promise<void> {
    const { relay } = this.state;
    if (relay) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await this.client.closeChannel(relay.channelId, Keypair.fromSecret(relay.commitmentSecret));
          break;
        } catch (err) {
          if (attempt >= 20 || !String(err).includes("STREAM_IN_FLIGHT")) throw new Error(`${String(err)}. The keys are in ${this.statePath}.`);
          await new Promise((r) => setTimeout(r, 10_000));
        }
      }
      delete this.state.relay;
      this.save();
    }
    const { funder } = this.options;
    if (funder) {
      const account = await this.horizon.loadAccount(this.key.publicKey()).catch((err: { response?: { status?: number } }) => {
        if (err.response?.status === 404) return undefined;
        throw err;
      });
      if (account) {
        const { balances: accepted } = await this.horizon.loadAccount(funder.publicKey());
        const operations = account.balances.flatMap((b) => {
          if (!("asset_issuer" in b)) return [];
          const asset = new Asset(b.asset_code, b.asset_issuer);
          const welcome = accepted.some((x) => "asset_issuer" in x && x.asset_code === b.asset_code && x.asset_issuer === b.asset_issuer);
          return [
            ...(Number(b.balance) > 0 ? [Operation.payment({ destination: welcome ? funder.publicKey() : b.asset_issuer, asset, amount: b.balance })] : []),
            Operation.changeTrust({ asset, limit: "0" }),
          ];
        });
        await submitOperations(this.horizon, this.options.network, this.key, [...operations, Operation.accountMerge({ destination: funder.publicKey() })]);
        const native = account.balances.find((b) => b.asset_type === "native")!.balance;
        this.log(`Returned about ${Number(native).toFixed(2)} XLM to ${funder.publicKey()}`);
      }
    }
    rmSync(this.dir, { recursive: true, force: true });
  }
}
