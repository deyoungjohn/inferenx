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
import type { GatewayConfig } from "./config.js";

export interface OnChainChannelSnapshot {
  from: string;
  to: string;
  token: string;
  depositedStroops: bigint;
  withdrawnStroops: bigint;
  balanceStroops: bigint;
  refundWaitingPeriodLedgers: number;
  closeEffectiveAtLedger: number | null;
}

export interface SettlementTxResult {
  txHash: string;
  explorerUrl: string;
}

export interface StellarChannelService {
  getOnChainState(channelId: string): Promise<OnChainChannelSnapshot>;
  verifyCommitment(
    channelId: string,
    commitmentKey: string,
    amountStroops: bigint,
    signatureHex: string,
  ): Promise<{ valid: boolean; closeEffectiveAtLedger: number | null; reason?: string }>;
  settleChannel(
    channelId: string,
    amountStroops: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult>;
  closeChannel(
    channelId: string,
    amountStroops: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult>;
}

export function buildStellarExpertTxUrl(network: StellarNetwork, txHash: string): string {
  const segment = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/tx/${txHash}`;
}

export function buildStellarExpertContractUrl(
  network: StellarNetwork,
  contractId: string,
): string {
  const segment = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/contract/${contractId}`;
}

const SIMULATION_DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/**
 * Soroban RPC implementation targeting stellar-experimental/one-way-channel on Protocol 30 ("Bell").
 */
export class SorobanChannelService implements StellarChannelService {
  private readonly server: rpc.Server;

  constructor(private readonly config: GatewayConfig) {
    this.server = new rpc.Server(config.rpcUrl);
  }

  private async simulateGetter<T>(
    channelId: string,
    method: string,
    args: ReturnType<typeof nativeToScVal>[] = [],
  ): Promise<T> {
    const contract = new Contract(channelId);
    const dummySource = new Account(SIMULATION_DUMMY_ACCOUNT, "0");
    const tx = new TransactionBuilder(dummySource, {
      fee: "100",
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Soroban simulation failed for ${method} on ${channelId}: ${sim.error}`);
    }
    if (!sim.result?.retval) {
      throw new Error(`Soroban simulation returned empty retval for ${method} on ${channelId}`);
    }
    return scValToNative(sim.result.retval) as T;
  }

  async getOnChainState(channelId: string): Promise<OnChainChannelSnapshot> {
    const [from, to, token, deposited, withdrawn, balance, refundWaitingPeriod] =
      await Promise.all([
        this.simulateGetter<string>(channelId, "from"),
        this.simulateGetter<string>(channelId, "to"),
        this.simulateGetter<string>(channelId, "token"),
        this.simulateGetter<bigint>(channelId, "deposited"),
        this.simulateGetter<bigint>(channelId, "withdrawn"),
        this.simulateGetter<bigint>(channelId, "balance"),
        this.simulateGetter<number | bigint>(channelId, "refund_waiting_period"),
      ]);

    // Check optional close_effective_at_ledger if exposed; otherwise null when open
    let closeEffectiveAtLedger: number | null = null;
    try {
      const val = await this.simulateGetter<number | bigint | null>(
        channelId,
        "close_effective_at_ledger",
      );
      if (val !== null && val !== undefined) {
        closeEffectiveAtLedger = Number(val);
      }
    } catch {
      // Contract build exposes 14 standard functions; close_start state is detected on settle/close
      closeEffectiveAtLedger = null;
    }

    return {
      from: String(from),
      to: String(to),
      token: String(token),
      depositedStroops: BigInt(deposited),
      withdrawnStroops: BigInt(withdrawn),
      balanceStroops: BigInt(balance),
      refundWaitingPeriodLedgers: Number(refundWaitingPeriod),
      closeEffectiveAtLedger,
    };
  }

  async verifyCommitment(
    channelId: string,
    commitmentKey: string,
    amountStroops: bigint,
    signatureHex: string,
  ): Promise<{ valid: boolean; closeEffectiveAtLedger: number | null; reason?: string }> {
    const state = await this.getOnChainState(channelId);
    if (state.closeEffectiveAtLedger !== null) {
      return {
        valid: false,
        closeEffectiveAtLedger: state.closeEffectiveAtLedger,
        reason: "Channel close_start is active on-chain",
      };
    }

    const contract = new Contract(channelId);
    const dummySource = new Account(SIMULATION_DUMMY_ACCOUNT, "0");
    const tx = new TransactionBuilder(dummySource, {
      fee: "100",
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call("prepare_commitment", nativeToScVal(amountStroops, { type: "i128" })),
      )
      .setTimeout(30)
      .build();

    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
      return {
        valid: false,
        closeEffectiveAtLedger: null,
        reason: rpc.Api.isSimulationError(sim)
          ? `prepare_commitment failed: ${sim.error}`
          : "prepare_commitment returned no bytes",
      };
    }

    const rawVal = scValToNative(sim.result.retval);
    const payloadBytes =
      rawVal instanceof Uint8Array
        ? Buffer.from(rawVal)
        : Buffer.isBuffer(rawVal)
          ? rawVal
          : Buffer.from(sim.result.retval.toXDR());

    try {
      const kp = Keypair.fromPublicKey(commitmentKey);
      const sigBytes = Buffer.from(signatureHex, "hex");
      const valid = kp.verify(payloadBytes, sigBytes);
      return {
        valid,
        closeEffectiveAtLedger: null,
        reason: valid ? undefined : "Invalid ed25519 commitment signature",
      };
    } catch (err) {
      return {
        valid: false,
        closeEffectiveAtLedger: null,
        reason: err instanceof Error ? err.message : "Signature verification error",
      };
    }
  }

  private async submitSignedChannelCall(
    channelId: string,
    method: "settle" | "close",
    amountStroops: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult> {
    if (!this.config.gatewaySignerSecretKey) {
      throw new Error("GATEWAY_SIGNER_SECRET_KEY is required to submit on-chain settle/close");
    }

    const signer = Keypair.fromSecret(this.config.gatewaySignerSecretKey);
    const account = await this.server.getAccount(signer.publicKey());
    const contract = new Contract(channelId);
    const sigBytes = Buffer.from(signatureHex, "hex");

    const rawTx = new TransactionBuilder(account, {
      fee: this.config.maxFeeBumpStroops.toString(),
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call(
          method,
          nativeToScVal(amountStroops, { type: "i128" }),
          nativeToScVal(sigBytes, { type: "bytes" }),
        ),
      )
      .setTimeout(60)
      .build();

    const prepared = await this.server.prepareTransaction(rawTx);
    if (BigInt(prepared.fee) > this.config.maxFeeBumpStroops) {
      throw new Error(
        `Simulated fee ${prepared.fee} exceeds maxFeeBumpStroops (${this.config.maxFeeBumpStroops})`,
      );
    }

    prepared.sign(signer);
    const sendRes = await this.server.sendTransaction(prepared);
    if (sendRes.status === "ERROR") {
      throw new Error(`Soroban sendTransaction failed for ${method}: ${JSON.stringify(sendRes)}`);
    }

    // Poll until confirmed (bounded)
    const txHash = sendRes.hash;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const txStatus = await this.server.getTransaction(txHash);
      if (txStatus.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return {
          txHash,
          explorerUrl: buildStellarExpertTxUrl(this.config.network, txHash),
        };
      }
      if (txStatus.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Soroban transaction failed on-chain (${method}): ${txHash}`);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    throw new Error(`Timed out waiting for Soroban confirmation (${method}): ${txHash}`);
  }

  async settleChannel(
    channelId: string,
    amountStroops: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult> {
    return this.submitSignedChannelCall(channelId, "settle", amountStroops, signatureHex);
  }

  async closeChannel(
    channelId: string,
    amountStroops: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult> {
    return this.submitSignedChannelCall(channelId, "close", amountStroops, signatureHex);
  }
}
