/** What both agents share: the owner's account, its keys on disk, printing, and proof of payment. */
import "../lib/wrap.js";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Asset, Horizon, Keypair, Operation } from "@stellar/stellar-sdk";
import { createPalette, sanitizeTerminalText } from "../../packages/cli/dist/colors.js";
import { loadGatewayConfig, RpcChainChannelService } from "../../packages/gateway/dist/index.js";
import {
  AGENT_WALLET_FACTORIES,
  defaultRpcConfig,
  getSmartWalletTokenBalance,
  InferenxClient,
  transferFromSmartWallet,
} from "../../packages/sdk-client/dist/index.js";
import { spendableXlm, submitOperation } from "../lib/horizon.js";
import { formatBaseUnitsToDecimal } from "../../packages/shared/dist/index.js";

export const c = createPalette();
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
export const xlm = (units: bigint) => `${formatBaseUnitsToDecimal(units)} XLM`;

/** Each agent may lock this much in its channel. What it does not spend comes back. */
export const DEPOSIT_UNITS = 10_000_000n;
/** Two deposits, the account's reserve, network fees, and room to spare. */
const FUNDING_XLM = 5;
/** Enough to go on with, for example after an interrupted run. */
const NEEDED_XLM = 3.5;

export interface SavedChannel {
  id: string;
  commitmentSecret: string;
}
interface State {
  ownerSecret: string;
  /** Where the money came from, and where the rest goes back to. */
  payer?: string;
  channels: SavedChannel[];
  wallets: string[];
}

export interface Proof {
  what: string;
  how: string;
}

export interface RunOptions {
  network: "testnet" | "mainnet";
  models: string[];
  gatewayUrl?: string;
  returnTo?: string;
  /** Print an address and wait for money, instead of using the Testnet faucet. */
  askForFunds: boolean;
}

export class Run {
  readonly mainnet: boolean;
  readonly gatewayUrl: string;
  readonly horizon: Horizon.Server;
  /** Keys live here until the money is back. Real money's keys outlive the run if something fails. */
  readonly dir: string;
  readonly client: InferenxClient;
  readonly proofs: Proof[] = [];
  readonly problems: string[] = [];
  owner!: Keypair;
  health!: { channelFactoryContract: string; gatewayRecipientPublicKey: string; minRefundWaitingPeriodLedgers: number };
  asset!: { code: string; contractId: string };
  modelCalls = 0;
  paidUnits = 0n;
  private state!: State;

  constructor(readonly options: RunOptions) {
    this.mainnet = options.network === "mainnet";
    this.gatewayUrl = options.gatewayUrl ?? `https://${this.mainnet ? "" : "testnet-"}api.inferenx.incepture.dev`;
    this.horizon = new Horizon.Server(`https://horizon${this.mainnet ? "" : "-testnet"}.stellar.org`);
    this.client = new InferenxClient({ gatewayUrl: this.gatewayUrl, network: options.network });
    if (options.askForFunds) {
      this.dir = join(homedir(), ".inferenx-agents", options.network);
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      chmodSync(this.dir, 0o700);
    } else {
      this.dir = realpathSync(mkdtempSync(join(tmpdir(), "inferenx-agents-")));
    }
  }

  get rpc() {
    return defaultRpcConfig(this.options.network, undefined, undefined, `${this.gatewayUrl}/v1/rpc`);
  }
  get walletFactory() {
    return AGENT_WALLET_FACTORIES[this.options.network];
  }
  private get statePath() {
    return join(this.dir, "keys.json");
  }
  private save(): void {
    writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), { mode: 0o600 });
  }

  // Printing ------------------------------------------------------------------------------------

  heading(text: string): void {
    console.log(`\n${c.step(text)}`);
  }
  field(label: string, value: string): void {
    console.log(`  ${c.label(label.padEnd(9))} ${value}`);
  }
  /** What an agent does. */
  act(text: string): void {
    console.log(`  ${c.value("›")} ${sanitizeTerminalText(text)}`);
  }
  result(text: string, good = true): void {
    for (const line of sanitizeTerminalText(text).trim().split("\n")) console.log(`    ${good ? c.ok(line) : c.warn(line)}`);
  }
  /** What a model wrote, set apart from everything around it. */
  says(text: string): void {
    for (const line of sanitizeTerminalText(text).trim().split("\n")) console.log(`  ${c.okBold("┃")} ${c.responseBody(line)}`);
  }
  paid(units: bigint, detail: string): void {
    this.modelCalls += 1;
    console.log(`    ${c.magenta(`paid ${xlm(units)} · ${detail}`)}`);
  }
  prove(what: string, how: string): void {
    this.proofs.push({ what, how });
    console.log(`  ${c.okBold("✓")} ${c.value(what)} ${c.label(how.replace(/https?:\/\/\S+/g, ""))}`);
    for (const link of how.match(/https?:\/\/\S+/g) ?? []) console.log(`    ${c.url(link)}`);
  }

  // Money ---------------------------------------------------------------------------------------

  async start(funderSecret?: string): Promise<void> {
    this.health = (await this.client.getHealth()) as unknown as Run["health"];
    const assets = (await this.client.listAssets()) as { data: Array<{ code: string; contractId: string; enabled?: boolean }> };
    const asset = assets.data.find((a) => a.code === "XLM" && a.enabled !== false);
    if (!asset) throw new Error(`XLM is not enabled on ${this.gatewayUrl}`);
    this.asset = asset;

    if (existsSync(this.statePath)) {
      this.state = JSON.parse(readFileSync(this.statePath, "utf8")) as State;
      this.owner = Keypair.fromSecret(this.state.ownerSecret);
      this.result("An earlier run was interrupted. Using its account and collecting what it left behind.", false);
      await this.collect();
    } else {
      this.owner = Keypair.random();
      this.state = { ownerSecret: this.owner.secret(), channels: [], wallets: [] };
      this.save();
    }
    this.field("Account", c.id(this.owner.publicKey()));
    if (this.options.askForFunds) await this.waitForFunds(funderSecret);
    else {
      const res = await fetch(`https://friendbot.stellar.org/?addr=${this.owner.publicKey()}`);
      if (!res.ok) throw new Error(`The Testnet faucet failed (${res.status}). Try again in a minute.`);
      this.field("Funded", c.ok("by the Testnet faucet, at no cost"));
    }
  }

  /** XLM the account can spend, or null while it does not exist. */
  private async spendable(): Promise<number | null> {
    try {
      return spendableXlm(await this.horizon.loadAccount(this.owner.publicKey()));
    } catch (err) {
      if ((err as { response?: { status?: number } }).response?.status === 404) return null;
      throw err;
    }
  }

  private async waitForFunds(funderSecret?: string): Promise<void> {
    let held = await this.spendable();
    if (held !== null && held >= NEEDED_XLM) return this.field("Funded", c.ok(`${held.toFixed(2)} XLM from the earlier run`));
    const amount = String(FUNDING_XLM - Math.floor(Math.max(0, held ?? 0)));

    if (funderSecret) {
      const funder = Keypair.fromSecret(funderSecret);
      const destination = this.owner.publicKey();
      const available = spendableXlm(await this.horizon.loadAccount(funder.publicKey()));
      if (available < Number(amount) + 0.01) {
        // Nothing was sent to this account yet, so its key is worth nothing.
        if (held === null) rmSync(this.dir, { recursive: true, force: true });
        throw new Error(
          `The agents need ${amount} XLM, but ${funder.publicKey()} can send only ${available.toFixed(2)}: Stellar locks 0.5 XLM for each asset an account holds. Add XLM and run this again.`,
        );
      }
      await this.submit(
        funder,
        held === null
          ? Operation.createAccount({ destination, startingBalance: amount })
          : Operation.payment({ destination, asset: Asset.native(), amount }),
      );
      this.state.payer = funder.publicKey();
      this.save();
      return this.field("Funded", c.ok(`${amount} XLM from ${funder.publicKey()}`));
    }

    console.log(`
  ${c.warn("The agents need money.")} Send at least ${c.value(`${amount} XLM`)} on Stellar ${this.mainnet ? "Mainnet" : "Testnet"} to:

      ${c.okBold(this.owner.publicKey())}

  ${c.label("They spend a few cents. The rest goes back to the address that sent it, so use your own")}
  ${c.label("wallet and not an exchange, or restart with --return-to G... The key is kept in")}
  ${c.label(`${this.statePath} until then, so it is safe to stop and run this again.`)}
`);
    const deadline = Date.now() + 30 * 60_000;
    process.stdout.write(`  ${c.label("Waiting")}`);
    while (held === null || held < NEEDED_XLM) {
      if (Date.now() > deadline) throw new Error("No money arrived within 30 minutes. Run this again to continue.");
      await sleep(5_000);
      process.stdout.write(c.label("."));
      held = await this.spendable().catch(() => held);
    }
    process.stdout.write("\n");
    this.field("Funded", c.ok(`${held.toFixed(2)} XLM to spend. Starting.`));
  }

  private submit(source: Keypair, operation: ReturnType<typeof Operation.payment>): Promise<string> {
    return submitOperation(this.horizon, this.options.network, source, operation);
  }

  // Everything that holds money is written down before it is used, so nothing can be lost --------

  rememberChannel(channel: SavedChannel): void {
    this.state.channels.push(channel);
    this.save();
  }
  forgetChannel(id: string): void {
    this.state.channels = this.state.channels.filter((ch) => ch.id !== id);
    this.save();
  }
  rememberWallet(id: string): void {
    this.state.wallets.push(id);
    this.save();
  }

  walletBalance = (wallet: string) => getSmartWalletTokenBalance(this.rpc, wallet, this.asset.contractId);

  /** The owner takes back everything an agent wallet still holds. */
  async emptyWallet(wallet: string): Promise<{ units: bigint; explorerUrl?: string }> {
    const units = await this.walletBalance(wallet);
    if (units === 0n) return { units };
    const { explorerUrl } = await transferFromSmartWallet({
      net: this.rpc,
      walletContractId: wallet,
      signerKeypair: this.owner,
      submitterKeypair: this.owner,
      tokenContractId: this.asset.contractId,
      recipientAddress: this.owner.publicKey(),
      amountUnits: units,
    });
    this.state.wallets = this.state.wallets.filter((w) => w !== wallet);
    this.save();
    return { units, explorerUrl };
  }

  /** Closes channels and empties wallets that an error or an interrupted run left open. */
  private async collect(): Promise<void> {
    for (const channel of [...this.state.channels]) {
      try {
        const key = Keypair.fromSecret(channel.commitmentSecret);
        const status = (await this.client.getChannelStatus(channel.id).catch(async () => {
          // It was opened, but the run stopped before the gateway heard of it.
          await this.client.registerChannel({ channelId: channel.id, commitmentKey: key.publicKey(), assetCode: this.asset.code });
          return {};
        })) as { status?: string };
        if (status.status !== "CLOSED") {
          await this.client.closeChannel(channel.id, key);
          this.result(`Closed channel ${channel.id}`);
        }
        this.forgetChannel(channel.id);
      } catch (err) {
        this.problems.push(`Channel ${channel.id} is still open: ${errorText(err)}`);
      }
    }
    for (const wallet of [...this.state.wallets]) {
      await this.emptyWallet(wallet).catch((err) => this.problems.push(`Wallet ${wallet} still holds money: ${errorText(err)}`));
    }
  }

  /** Returns what is left. The keys are deleted only when nothing depends on them any more. */
  async finish(): Promise<void> {
    if (!this.state) return;
    await this.collect();
    if (this.options.askForFunds && existsSync(this.statePath)) {
      try {
        if (this.problems.length > 0) throw new Error("money is still locked, see above");
        const payer = this.options.returnTo ?? this.state.payer ?? (await this.findPayer());
        if (payer) {
          const held = await this.spendable();
          if (held !== null) {
            const hash = await this.submit(this.owner, Operation.accountMerge({ destination: payer }));
            this.field("Returned", `${c.ok(`about ${(held + 1).toFixed(2)} XLM to ${payer}`)}\n            ${c.url(`https://stellar.expert/explorer/${this.mainnet ? "public" : "testnet"}/tx/${hash}`)}`);
          }
        }
      } catch (err) {
        this.problems.push(`The account ${this.owner.publicKey()} was not returned: ${errorText(err)}`);
      }
      if (this.problems.length > 0) {
        this.problems.push(`Its key is in ${this.statePath}. Run the same command again to collect what is left.`);
        return;
      }
    }
    rmSync(this.dir, { recursive: true, force: true });
  }

  private async findPayer(): Promise<string | undefined> {
    const { records } = await this.horizon.payments().forAccount(this.owner.publicKey()).order("asc").limit(1).call();
    const first = records[0] as { type?: string; funder?: string } | undefined;
    return first?.type === "create_account" ? first.funder : undefined;
  }

  /** What the contract says the gateway was paid, read from a public node and not from the gateway. */
  async paidOnChain(channelId: string, expected: bigint): Promise<bigint> {
    const chain = new RpcChainChannelService(
      loadGatewayConfig({
        NODE_ENV: "development",
        CHAIN_NETWORK: this.options.network,
        GATEWAY_RECIPIENT_PUBLIC_KEY: this.health.gatewayRecipientPublicKey,
      }),
    );
    let paid = -1n;
    for (let i = 0; i < 8 && paid !== expected; i += 1) {
      if (i > 0) await sleep(2_000);
      paid = (await chain.getOnChainState(channelId)).withdrawnUnits;
    }
    this.paidUnits += paid;
    return paid;
  }

  /** Tries the next model when a free one is overloaded. Errors of our own are not retried. */
  async withModel<T>(ask: (model: string) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const model = this.options.models[attempt % this.options.models.length]!;
      try {
        return await ask(model);
      } catch (err) {
        const busy = /UPSTREAM|upstream|provider|overloaded|ended early|model stopped|empty answer|50[234]/i.test(errorText(err));
        if (!busy || attempt >= 5) throw err;
        this.result(`${model} is busy, trying again (${errorText(err).slice(0, 90)})`, false);
        await sleep(attempt < this.options.models.length ? 1_000 : 8_000);
      }
    }
  }
}
