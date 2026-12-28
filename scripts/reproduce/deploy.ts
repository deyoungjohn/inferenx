/** Deploys all four contracts to Testnet from a new account. Needs Rust, but no Stellar CLI. */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Address, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";
import { defaultRpcConfig } from "../../packages/sdk-client/dist/index.js";
import { withRpcFallback } from "../../packages/sdk-client/dist/channel-rpc.js";
import { buildContract, channelCode, sha256 } from "../lib/contract-code.js";
import type { OwnContracts } from "../lib/own-stack.js";

const net = defaultRpcConfig("testnet", undefined, undefined, "https://soroban-rpc.testnet.stellar.gateway.fm");
const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

async function submit(signer: Keypair, operation: unknown): Promise<{ hash: string; result: unknown }> {
  const tx = await withRpcFallback(net, "prepare", async (server) => {
    const raw = new TransactionBuilder(await server.getAccount(signer.publicKey()), { fee: "100000", networkPassphrase: net.networkPassphrase })
      .addOperation(operation as never)
      .setTimeout(120)
      .build();
    return server.prepareTransaction(raw);
  });
  tx.sign(signer);
  const sent = await withRpcFallback(net, "send", async (server) => {
    const res = await server.sendTransaction(tx);
    if (res.status === "TRY_AGAIN_LATER") throw new Error("TRY_AGAIN_LATER");
    return res;
  });
  for (let i = 0; i < 60; i += 1) {
    const status = await withRpcFallback(net, "confirm", (server) => server.getTransaction(sent.hash));
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, result: status.returnValue && scValToNative(status.returnValue) };
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`The transaction failed: ${txUrl(sent.hash)}`);
    if (sent.status === "ERROR" && i > 5) throw new Error(`The transaction was refused: ${JSON.stringify(sent.errorResult)}`);
    await new Promise((r) => setTimeout(r, 1_500));
  }
  throw new Error(`Not confirmed in time: ${txUrl(sent.hash)}`);
}

export async function deployContracts(log: (what: string, how: string, url?: string) => void): Promise<OwnContracts> {
  const steps: OwnContracts["steps"] = [];
  const step = (what: string, how: string, url?: string) => (steps.push({ what, how, url }), log(what, how, url));

  const [channel, channelFactory] = await channelCode();
  const files = {
    channel: channel!.path,
    channelFactory: channelFactory!.path,
    wallet: buildContract("agent-wallet"),
    walletFactory: buildContract("agent-wallet-factory"),
  };
  const deployer = Keypair.random();
  const faucet = await fetch(`https://friendbot.stellar.org/?addr=${deployer.publicKey()}`);
  if (!faucet.ok) throw new Error(`The Testnet faucet failed (${faucet.status}). Try again in a minute.`);
  step("Account that deploys", deployer.publicKey());

  const upload = async (what: string, path: string): Promise<Buffer> => {
    const wasm = readFileSync(path);
    const { hash } = await submit(deployer, Operation.uploadContractWasm({ wasm }));
    step(what, `uploaded, code ${sha256(wasm).slice(0, 12)}…`, txUrl(hash));
    return Buffer.from(sha256(wasm), "hex");
  };
  const deploy = async (what: string, path: string, creates: Buffer): Promise<string> => {
    const wasmHash = await upload(`${what}, code`, path);
    const { hash, result } = await submit(
      deployer,
      Operation.createCustomContract({
        address: new Address(deployer.publicKey()),
        wasmHash,
        salt: randomBytes(32),
        // Both factories take their administrator and the code of the contracts that they create.
        constructorArgs: [new Address(deployer.publicKey()).toScVal(), nativeToScVal(creates, { type: "bytes" })],
      }),
    );
    step(what, String(result), txUrl(hash));
    return String(result);
  };
  const channelHash = await upload("Payment channel (by Stellar)", files.channel);
  const channels = await deploy("Payment channel factory (by Stellar)", files.channelFactory, channelHash);
  const walletHash = await upload("Agent wallet", files.wallet);
  const wallets = await deploy("Agent wallet factory", files.walletFactory, walletHash);
  return { channelFactory: channels, walletFactory: wallets, steps };
}
