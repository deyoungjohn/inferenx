/**
 * Shows how long the storage of the deployed contracts is paid for, and renews it for 180 days.
 *
 *   pnpm run contracts:renew                 Testnet, funds itself
 *   INFERENX_FUNDER_SECRET=S... pnpm run contracts:renew --mainnet
 *   ... --check                              only shows the state
 *   ... --days 130                           for a shorter time, which costs less
 */
import "../lib/wrap.js";
import { BASE_FEE, Keypair, Networks, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { createPalette } from "../../packages/cli/dist/colors.js";
import { reportStop } from "../lib/rpc-fault.js";
import { contractStorage, type Entry } from "../lib/storage.js";

const c = createPalette();
const mainnet = process.argv.includes("--mainnet");
const network = mainnet ? "mainnet" : "testnet";
const days = process.argv.includes("--days") ? Number(process.argv[process.argv.indexOf("--days") + 1]) : 180;
/** Stellar allows 180 days. The room is for the time until the transaction is in. */
const LEDGERS = Math.min(Math.floor((days * 86_400) / 5), 3_110_400 - 1_000);
/** Refuse to pay more. 180 days cost about 130 XLM on Testnet, where they are free. */
const MAX_FEE_XLM = mainnet ? 20 : 2_000;
const server = new rpc.Server(mainnet ? "https://mainnet.sorobanrpc.com" : "https://soroban-testnet.stellar.org");

const show = (entries: Entry[]) => {
  for (const e of entries) {
    const left = e.daysLeft < 0 ? c.err("archived") : e.daysLeft < 14 ? c.warn(`${e.daysLeft.toFixed(1)} days left`) : c.ok(`${Math.floor(e.daysLeft)} days left`);
    console.log(`  ${c.value(e.name.padEnd(32))} ${left}`);
  }
};

async function submit(signer: Keypair, kind: "restore" | "extend", entries: Entry[]): Promise<void> {
  const keys = entries.map((e) => xdr.LedgerKey.fromXDR(e.key, "base64"));
  const footprint = new SorobanDataBuilder();
  const raw = new TransactionBuilder(await server.getAccount(signer.publicKey()), { fee: BASE_FEE, networkPassphrase: mainnet ? Networks.PUBLIC : Networks.TESTNET })
    .addOperation(kind === "restore" ? Operation.restoreFootprint({}) : Operation.extendFootprintTtl({ extendTo: LEDGERS }))
    .setSorobanData((kind === "restore" ? footprint.setReadWrite(keys) : footprint.setReadOnly(keys)).build())
    .setTimeout(120)
    .build();
  const tx = await server.prepareTransaction(raw);
  const fee = Number(tx.fee) / 1e7;
  if (fee > MAX_FEE_XLM) throw new Error(`This would cost ${fee.toFixed(2)} XLM, more than the limit of ${MAX_FEE_XLM}. Choose fewer days with --days.`);
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`Refused: ${JSON.stringify(sent.errorResult)}`);
  const result = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${kind} did not succeed: ${sent.hash}`);
  console.log(`  ${c.ok("✓")} ${kind === "restore" ? "Restored" : "Renewed"} ${entries.length} entries, at most ${fee.toFixed(2)} XLM`);
  console.log(`    ${c.url(`https://stellar.expert/explorer/${mainnet ? "public" : "testnet"}/tx/${sent.hash}`)}`);
}

async function main(): Promise<void> {
  if (!(days > 0)) throw new Error("--days needs a number.");
  console.log(c.banner(`=== Inferenx: storage of the contracts (${network}) ===`));
  const before = await contractStorage(server, network);
  show(before);
  if (process.argv.includes("--check")) return;
  const secret = process.env.INFERENX_FUNDER_SECRET?.trim();
  if (mainnet && !secret) throw new Error("Set INFERENX_FUNDER_SECRET to the account that pays.");
  const signer = mainnet ? Keypair.fromSecret(secret!) : Keypair.random();
  if (!mainnet && !(await fetch(`https://friendbot.stellar.org/?addr=${signer.publicKey()}`)).ok) throw new Error("The Testnet faucet failed. Try again in a minute.");
  console.log("");
  const archived = before.filter((e) => e.daysLeft < 0);
  if (archived.length) await submit(signer, "restore", archived);
  await submit(signer, "extend", before);
  console.log("");
  show(await contractStorage(server, network));
}

main().catch(async (err) => {
  await reportStop(err);
  process.exitCode = 1;
});
