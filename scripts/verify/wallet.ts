/**
 * Checks agent wallets on a live network: deploys one, tries to break its limits, pays for inference
 * from it, takes a deposit back without the gateway's help, then returns what is left to the owner.
 * Run from the repository root:
 *
 *   INFERENX_FUNDER_SECRET=S... pnpm exec tsx scripts/verify/wallet.ts --mainnet
 *   pnpm exec tsx scripts/verify/wallet.ts --testnet        # funds itself
 *
 * Options: --asset USDC   --amount 0.15   --model openai/gpt-4o-mini
 * The funder owns the wallet. It needs the amount in the chosen asset, plus XLM for network fees.
 */
import "../lib/wrap.js";
import { walletFactory } from "../lib/own-stack.js";
import { isRpcFault, reportStop, RPC_NOTE } from "../lib/rpc-fault.js";
import { Contract, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { createPalette, sanitizeTerminalText } from "../../packages/cli/src/colors.js";
import {
  InferenxClient,
  closeStartFromSmartWallet,
  createSmartWalletViaFactory,
  defaultRpcConfig,
  fundSmartWallet,
  getAgentWalletState,
  getSmartWalletTokenBalance,
  openChannelFromSmartWallet,
  probeSmartWalletPolicy,
  refundFromSmartWallet,
  transferFromSmartWallet,
  updateSmartWalletPolicy,
} from "../../packages/sdk-client/src/index.js";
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
const amount = parseDecimalToUnits(option("amount") ?? "0.15");
const model = option("model") ?? (mainnet ? "openai/gpt-4o-mini" : "nvidia/nemotron-3.5-super-vl:free");
/** Only for the channel that never talks to the gateway, so the refund takes about 30 seconds. */
const SHORT_REFUND_WAIT_LEDGERS = 6;

const results: boolean[] = [];
async function check(name: string, run: () => Promise<string>): Promise<boolean> {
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
  results.push(ok);
  const seconds = `(${((Date.now() - started) / 1000).toFixed(1)}s)`;
  // Errors can carry text from the network, so strip any terminal codes before colouring it.
  const shown = sanitizeTerminalText(detail)
    .split(/(https?:\/\/\S+)/)
    .map((part, i) => (i % 2 === 1 ? c.url(part) : ok ? part : c.warn(part)))
    .join("");
  console.log(`${ok ? c.okBold("PASS") : rpcFault ? c.warn("RPC ") : c.err("FAIL")}  ${c.value(name)} ${c.label(seconds)}: ${shown}`);
  return ok;
}
function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The public RPC can serve a state from just before our last transaction, so look more than once. */
async function eventually(read: () => Promise<bigint>, wanted: bigint): Promise<bigint> {
  let value = await read();
  for (let i = 0; i < 10 && value !== wanted; i += 1) {
    await sleep(2_000);
    value = await read();
  }
  return value;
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
  const owner = await loadFunder();
  const agent = Keypair.random();
  const net = defaultRpcConfig(network, undefined, undefined, `${gatewayUrl}/v1/rpc`);
  const client = new InferenxClient({ gatewayUrl, network });
  const health = (await client.getHealth()) as {
    channelFactoryContract: string;
    gatewayRecipientPublicKey: string;
    minRefundWaitingPeriodLedgers: number;
  };
  const assets = (await client.listAssets()) as {
    data: Array<{ code: string; contractId: string; enabled?: boolean }>;
  };
  const asset = assets.data.find((a) => a.code.toUpperCase() === assetCode && a.enabled !== false);
  if (!asset) throw new Error(`${assetCode} is not enabled on ${gatewayUrl}`);
  const show = (units: bigint) => `${formatBaseUnitsToDecimal(units)} ${asset.code}`;
  // One transaction may move a third of the wallet; both channels together stay inside the budget.
  const deposit = amount / 3n;
  const budget = deposit * 2n;

  console.log(c.banner(`=== Inferenx Agent Wallet Check (${network.toUpperCase()}) ===`));
  console.log(`${c.label("Gateway:")} ${c.url(gatewayUrl)}`);
  console.log(`${c.label("Owner:  ")} ${c.id(owner.publicKey())}`);
  console.log(`${c.label("Amount: ")} ${c.value(show(amount))}`);
  const { walletContractId: wallet, explorerUrl } = await createSmartWalletViaFactory({
    net,
    walletFactoryContractId: walletFactory(network),
    submitterKeypair: owner,
    ownerPublicKey: owner.publicKey(),
    agentPublicKey: agent.publicKey(),
    dailyBudgetUnits: budget,
    maxTxAmountUnits: deposit,
    approvedMerchants: [health.gatewayRecipientPublicKey],
    approvedFactories: [health.channelFactoryContract],
    approvedTokens: [asset.contractId],
  });
  console.log(`${c.label("Wallet: ")} ${c.ok(wallet)}`);
  console.log(`${c.label("Created:")} ${c.url(explorerUrl)}\n`);

  const balance = () => getSmartWalletTokenBalance(net, wallet, asset.contractId);
  const signers = { net, walletContractId: wallet, agentKeypair: agent, submitterKeypair: owner };
  const openChannel = (commitmentKeypair: Keypair, refundWaitingPeriodLedgers: number) =>
    openChannelFromSmartWallet({
      ...signers,
      factoryContractId: health.channelFactoryContract,
      assetContractId: asset.contractId,
      commitmentKeypair,
      recipientPublicKey: health.gatewayRecipientPublicKey,
      initialDepositUnits: deposit,
      refundWaitingPeriodLedgers,
    });
  const transfer = (to: string, units: bigint) =>
    new Contract(asset.contractId).call(
      "transfer",
      nativeToScVal(wallet, { type: "address" }),
      nativeToScVal(to, { type: "address" }),
      nativeToScVal(units, { type: "i128" }),
    );
  /** Simulates the call as the agent. Nothing is submitted, even if the wallet allows it. */
  const expectBlocked = async (operation: ReturnType<Contract["call"]>, reason: string) => {
    const probe = await probeSmartWalletPolicy({
      net,
      walletContractId: wallet,
      signerKeypair: agent,
      submitterPublicKey: owner.publicKey(),
      operation,
    });
    expect(!probe.allowed, `the wallet allowed what ${reason} should block`);
    expect(probe.errorName === reason, `expected ${reason}, got ${probe.errorName ?? probe.rawError}`);
    return reason;
  };

  let paid = 0n;
  /** Channels whose deposit has not come back to the wallet yet. */
  const openChannels = new Set<string>();

  try {
    const funded = await check("owner funds the wallet", async () => {
      const tx = await fundSmartWallet({
        net,
        funderKeypair: owner,
        walletContractId: wallet,
        tokenContractId: asset.contractId,
        amountUnits: amount,
      });
      const held = await eventually(balance, amount);
      expect(held === amount, `the wallet holds ${show(held)}`);
      return `${show(held)}, ${tx.explorerUrl}`;
    });
    if (!funded) return;

    await check("agent cannot break the wallet's rules", async () => {
      const merchant = health.gatewayRecipientPublicKey;
      return [
        await expectBlocked(transfer(owner.publicKey(), 1_000n), "MerchantNotApproved"),
        await expectBlocked(transfer(merchant, deposit + 1n), "PerTxLimitExceeded"),
        await expectBlocked(
          new Contract(wallet).call("set_daily_budget", nativeToScVal(amount * 100n, { type: "i128" })),
          "ActionNotAllowed",
        ),
      ].join(", ");
    });

    await check("agent pays for inference and unused funds return to the wallet", async () => {
      const commitment = Keypair.random();
      const { channelId } = await openChannel(commitment, health.minRefundWaitingPeriodLedgers);
      openChannels.add(channelId);
      await client.registerChannel({
        channelId,
        commitmentKey: commitment.publicKey(),
        assetCode: asset.code,
      });
      let answered: Error | null = null;
      let cost = 0n;
      try {
        const r = await client.chatCompletionsStream({
          channelId,
          commitmentKeypair: commitment,
          model,
          maxTokens: 300,
          messages: [{ role: "user", content: "Explain smart accounts in one sentence." }],
          expectedGatewayPublicKey: health.gatewayRecipientPublicKey,
        });
        expect(r.receiptVerified && r.receipt !== null, "receipt did not verify");
        cost = BigInt(r.receipt.costUnits);
      } catch (err) {
        answered = err instanceof Error ? err : new Error(String(err));
      }
      // Close even if the answer failed, so the deposit is not left behind.
      const closed = await client.closeChannel(channelId, commitment);
      openChannels.delete(channelId);
      paid = BigInt(String(closed.finalWithdrawnUnits));
      if (answered) throw answered;
      expect(paid === cost, `paid ${paid} units, the receipt says ${cost}`);
      const held = await eventually(balance, amount - paid);
      expect(held === amount - paid, `the wallet holds ${show(held)}, expected ${show(amount - paid)}`);
      return `paid ${paid} units, ${closed.explorerUrl}`;
    });

    await check("agent recovers a deposit without the gateway", async () => {
      const { channelId } = await openChannel(Keypair.random(), SHORT_REFUND_WAIT_LEDGERS);
      openChannels.add(channelId);
      await closeStartFromSmartWallet({ ...signers, channelId });
      let refund: { explorerUrl: string } | undefined;
      for (let attempt = 1; !refund; attempt += 1) {
        await sleep(6_000);
        try {
          refund = await refundFromSmartWallet({ ...signers, channelId });
        } catch (err) {
          if (attempt >= 20) throw err;
        }
      }
      openChannels.delete(channelId);
      const held = await eventually(balance, amount - paid);
      expect(held === amount - paid, `the wallet holds ${show(held)}, expected ${show(amount - paid)}`);
      return `${show(deposit)} returned, ${refund.explorerUrl}`;
    });

    await check("daily budget is used up on chain", async () => {
      const spent = await eventually(
        async () => (await getAgentWalletState(net, wallet)).spentInWindowUnits,
        budget,
      );
      expect(spent === budget, `spent ${show(spent)} of ${show(budget)}`);
      const reason = await expectBlocked(
        transfer(health.gatewayRecipientPublicKey, 1_000n),
        "DailyBudgetExceeded",
      );
      return `${show(spent)} spent, then ${reason}`;
    });

    await check("owner can freeze the agent", async () => {
      await updateSmartWalletPolicy({
        net,
        walletContractId: wallet,
        ownerKeypair: owner,
        action: { type: "set_paused", paused: true },
      });
      await sleep(3_000);
      return expectBlocked(transfer(health.gatewayRecipientPublicKey, 1_000n), "WalletPaused");
    });
  } finally {
    await check("owner takes the remaining funds back", async () => {
      const held = await balance();
      if (held === 0n) return "the wallet was already empty";
      const tx = await transferFromSmartWallet({
        net,
        walletContractId: wallet,
        signerKeypair: owner,
        submitterKeypair: owner,
        tokenContractId: asset.contractId,
        recipientAddress: owner.publicKey(),
        amountUnits: held,
      });
      const left = await eventually(balance, 0n);
      expect(left === 0n, `${show(left)} is still in the wallet`);
      return `${show(held)} returned, ${tx.explorerUrl}`;
    });
  }

  const passed = results.filter(Boolean).length;
  const summary = `${passed} of ${results.length} checks passed.`;
  console.log(`\n${passed === results.length ? c.okBold(summary) : c.err(summary)}`);
  for (const channelId of openChannels) {
    console.log(
      c.warn(
        `Channel ${channelId} still holds ${show(deposit)}. Only wallet ${wallet} can recover it, signed by its owner.`,
      ),
    );
  }
  if (passed < results.length) process.exitCode = 1;
}

main().catch(async (err) => {
  await reportStop(sanitizeTerminalText(err instanceof Error ? err.message : String(err)));
  process.exitCode = 1;
});
