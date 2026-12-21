import { randomBytes } from "node:crypto";
import type { StellarNetwork } from "@inferenx/shared";
import {
  Account,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

const SIMULATION_DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export interface SorobanNetworkConfig {
  network: StellarNetwork;
  rpcUrl: string;
  networkPassphrase: string;
}

export function getStellarExpertTxUrl(network: StellarNetwork, txHash: string): string {
  const seg = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${seg}/tx/${txHash}`;
}

export function getStellarExpertContractUrl(network: StellarNetwork, contractId: string): string {
  const seg = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${seg}/contract/${contractId}`;
}

export async function submitSorobanOperation(
  net: SorobanNetworkConfig,
  signer: Keypair,
  operation: ReturnType<Contract["call"]>,
): Promise<{ txHash: string; explorerUrl: string; returnValue?: unknown }> {
  const server = new rpc.Server(net.rpcUrl);
  const account = await server.getAccount(signer.publicKey());

  const rawTx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: net.networkPassphrase,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(rawTx);
  prepared.sign(signer);
  const sendRes = await server.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`Soroban sendTransaction error: ${JSON.stringify(sendRes)}`);
  }

  for (let i = 0; i < 30; i += 1) {
    const status = await server.getTransaction(sendRes.hash);
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        txHash: sendRes.hash,
        explorerUrl: getStellarExpertTxUrl(net.network, sendRes.hash),
        returnValue: status.returnValue ? scValToNative(status.returnValue) : undefined,
      };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Soroban transaction failed on-chain: ${sendRes.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for Soroban tx ${sendRes.hash}`);
}

/**
 * Opens a new one-way-channel via FactoryContract::open:
 * open(salt: BytesN<32>, token: Address, from: Address, commitment_key: BytesN<32>, to: Address, amount: i128, refund_waiting_period: u32) -> Address
 */
export async function openChannelOnChain(params: {
  net: SorobanNetworkConfig;
  factoryContractId: string;
  assetContractId: string;
  funderKeypair: Keypair;
  commitmentKeypair: Keypair;
  recipientPublicKey: string;
  initialDepositStroops: bigint;
  refundWaitingPeriodLedgers: number;
  salt?: Buffer;
}): Promise<{ channelId: string; contractUrl: string; txHash: string; explorerUrl: string }> {
  const factory = new Contract(params.factoryContractId);
  const salt = params.salt ?? randomBytes(32);

  const res = await submitSorobanOperation(
    params.net,
    params.funderKeypair,
    factory.call(
      "open",
      nativeToScVal(salt, { type: "bytes" }),
      nativeToScVal(params.assetContractId, { type: "address" }),
      nativeToScVal(params.funderKeypair.publicKey(), { type: "address" }),
      nativeToScVal(params.commitmentKeypair.rawPublicKey(), { type: "bytes" }),
      nativeToScVal(params.recipientPublicKey, { type: "address" }),
      nativeToScVal(params.initialDepositStroops, { type: "i128" }),
      nativeToScVal(params.refundWaitingPeriodLedgers, { type: "u32" }),
    ),
  );

  const channelId = String(res.returnValue);
  return {
    channelId,
    contractUrl: getStellarExpertContractUrl(params.net.network, channelId),
    txHash: res.txHash,
    explorerUrl: res.explorerUrl,
  };
}

export async function topUpChannelOnChain(params: {
  net: SorobanNetworkConfig;
  channelId: string;
  funderKeypair: Keypair;
  amountStroops: bigint;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitSorobanOperation(
    params.net,
    params.funderKeypair,
    ch.call("top_up", nativeToScVal(params.amountStroops, { type: "i128" })),
  );
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

export async function closeStartOnChain(params: {
  net: SorobanNetworkConfig;
  channelId: string;
  funderKeypair: Keypair;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitSorobanOperation(
    params.net,
    params.funderKeypair,
    ch.call("close_start"),
  );
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

export async function refundChannelOnChain(params: {
  net: SorobanNetworkConfig;
  channelId: string;
  funderKeypair: Keypair;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitSorobanOperation(
    params.net,
    params.funderKeypair,
    ch.call("refund"),
  );
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

/**
 * Simulates Channel::prepare_commitment(amount) on Soroban RPC and signs the returned
 * XDR commitment bytes with the ed25519 commitmentKeypair.
 */
export async function signChannelCommitment(params: {
  net: SorobanNetworkConfig;
  channelId: string;
  cumulativeAmountStroops: bigint;
  commitmentKeypair: Keypair;
}): Promise<string> {
  const server = new rpc.Server(params.net.rpcUrl);
  const ch = new Contract(params.channelId);
  const dummy = new Account(SIMULATION_DUMMY_ACCOUNT, "0");

  const simTx = new TransactionBuilder(dummy, {
    fee: "100",
    networkPassphrase: params.net.networkPassphrase,
  })
    .addOperation(
      ch.call(
        "prepare_commitment",
        nativeToScVal(params.cumulativeAmountStroops, { type: "i128" }),
      ),
    )
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(simTx);
  if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
    throw new Error(
      `prepare_commitment simulation failed on ${params.channelId}: ${
        rpc.Api.isSimulationError(sim) ? sim.error : "empty retval"
      }`,
    );
  }

  const raw = scValToNative(sim.result.retval);
  const payloadBytes =
    raw instanceof Uint8Array
      ? Buffer.from(raw)
      : Buffer.isBuffer(raw)
        ? raw
        : Buffer.from(sim.result.retval.toXDR());

  return Buffer.from(params.commitmentKeypair.sign(payloadBytes)).toString("hex");
}
