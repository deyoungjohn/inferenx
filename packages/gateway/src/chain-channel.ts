import type { L1Network } from "@inferenx/shared";
import {
  Account,
  Contract,
  Keypair,
  StrKey,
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
  commitmentKey?: string;
  wasmHash?: string;
  depositedUnits: bigint;
  withdrawnUnits: bigint;
  balanceUnits: bigint;
  refundWaitingPeriodLedgers: number;
  closeEffectiveAtLedger: number | null;
}

export interface SettlementTxResult {
  txHash: string;
  explorerUrl: string;
}

export interface ChainChannelService {
  getOnChainState(channelId: string): Promise<OnChainChannelSnapshot>;
  verifyCommitment(
    channelId: string,
    commitmentKey: string,
    amountUnits: bigint,
    signatureHex: string,
  ): Promise<{ valid: boolean; closeEffectiveAtLedger: number | null; reason?: string }>;
  settleChannel(
    channelId: string,
    amountUnits: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult>;
  closeChannel(
    channelId: string,
    amountUnits: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult>;
}

export function buildL1ExpertTxUrl(network: L1Network, txHash: string): string {
  const segment = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/tx/${txHash}`;
}

export function buildL1ExpertContractUrl(
  network: L1Network,
  contractId: string,
): string {
  const segment = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/contract/${contractId}`;
}

const SIMULATION_DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

interface ParsedContractInstance {
  wasmHash: string;
  storageBySymbol: Map<string, Record<string, unknown>>;
}

function extractContractInstance(entry: unknown): ParsedContractInstance {
  const e = entry as { val?: { toXdrObject?: () => Record<string, unknown> } } | undefined;
  const xdrObj = e?.val?.toXdrObject?.();
  const contractData = xdrObj?.contractData as
    | { val?: { instance?: { executable?: { wasmHash?: Uint8Array }; storage?: Array<{ key?: { vec?: Array<{ sym?: string }> }; val?: Record<string, unknown> }> } } }
    | undefined;
  const instance = contractData?.val?.instance;
  const wasmBytes = instance?.executable?.wasmHash;
  if (!wasmBytes || !(wasmBytes instanceof Uint8Array) || wasmBytes.length !== 32) {
    throw new Error("Contract instance is missing a valid 32-byte WASM executable hash");
  }
  const wasmHash = Buffer.from(wasmBytes).toString("hex").toLowerCase();
  const storageBySymbol = new Map<string, Record<string, unknown>>();
  for (const item of instance?.storage ?? []) {
    const rawSym = item.key?.vec?.[0]?.sym as unknown;
    const sym =
      typeof rawSym === "string"
        ? rawSym
        : rawSym && typeof rawSym === "object" && "bytes" in rawSym && (rawSym as { bytes?: unknown }).bytes instanceof Uint8Array
          ? Buffer.from((rawSym as { bytes: Uint8Array }).bytes).toString("utf8")
          : rawSym instanceof Uint8Array
            ? Buffer.from(rawSym).toString("utf8")
            : rawSym != null
              ? String(rawSym)
              : "";
    if (sym && item.val) {
      storageBySymbol.set(sym, item.val);
    }
  }
  return { wasmHash, storageBySymbol };
}

/**
 * Contract RPC implementation targeting chain-experimental/one-way-channel on Channel Protocol.
 * Enforces contract WASM provenance against the configured Factory contract and extracts
 * the authoritative on-chain CommitmentKey and CloseEffectiveAtLedger directly from ledger state.
 */
export class RpcChainChannelService implements ChainChannelService {
  private readonly server: rpc.Server;
  private cachedFactoryWasmHash: string | null = null;

  constructor(private readonly config: GatewayConfig) {
    this.server = new rpc.Server(config.paidRpcUrl || config.rpcUrl);
  }

  private async fetchContractInstance(contractId: string): Promise<ParsedContractInstance> {
    const contract = new Contract(contractId);
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await this.server.getLedgerEntries(contract.getFootprint());
        if (!res.entries || res.entries.length === 0) {
          throw new Error(`Contract ledger instance not found for ${contractId}`);
        }
        return extractContractInstance(res.entries[0]);
      } catch (err) {
        lastErr = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
      }
    }
    throw lastErr instanceof Error
      ? lastErr
      : new Error(`Failed to fetch ledger instance for ${contractId}`);
  }

  private async resolveExpectedChannelWasmHash(): Promise<string> {
    if (this.config.expectedChannelWasmHash) {
      return this.config.expectedChannelWasmHash;
    }
    if (this.cachedFactoryWasmHash) {
      return this.cachedFactoryWasmHash;
    }
    if (!this.config.channelFactoryContract) {
      throw new Error("CHANNEL_FACTORY_CONTRACT or EXPECTED_CHANNEL_WASM_HASH must be configured");
    }
    const factoryInstance = await this.fetchContractInstance(this.config.channelFactoryContract);
    const wasmVal = factoryInstance.storageBySymbol.get("WasmHash");
    const wasmBytes = wasmVal?.bytes;
    if (!wasmBytes || !(wasmBytes instanceof Uint8Array) || wasmBytes.length !== 32) {
      throw new Error(
        `Factory contract ${this.config.channelFactoryContract} is missing WasmHash in instance storage`,
      );
    }
    this.cachedFactoryWasmHash = Buffer.from(wasmBytes).toString("hex").toLowerCase();
    return this.cachedFactoryWasmHash;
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

    let sim: Awaited<ReturnType<typeof this.server.simulateTransaction>> | undefined;
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        sim = await this.server.simulateTransaction(tx);
        break;
      } catch (err) {
        lastErr = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
      }
    }
    if (!sim) {
      throw lastErr instanceof Error
        ? lastErr
        : new Error(`RPC request failed for ${method} on ${channelId}`);
    }
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Contract simulation failed for ${method} on ${channelId}: ${sim.error}`);
    }
    if (!sim.result?.retval) {
      throw new Error(`Contract simulation returned empty retval for ${method} on ${channelId}`);
    }
    return scValToNative(sim.result.retval) as T;
  }

  async getOnChainState(channelId: string): Promise<OnChainChannelSnapshot> {
    // 1. Verify contract executable WASM hash matches the trusted Factory's channel WASM hash
    //    and read authoritative CommitmentKey & CloseEffectiveAtLedger directly from ledger storage.
    const [expectedWasmHash, instance] = await Promise.all([
      this.resolveExpectedChannelWasmHash(),
      this.fetchContractInstance(channelId),
    ]);

    if (instance.wasmHash !== expectedWasmHash) {
      throw new Error(
        `UNTRUSTED_CHANNEL_CONTRACT: contract WASM hash (${instance.wasmHash.slice(0, 12)}...) does not match trusted factory channel WASM`,
      );
    }

    const rawCommitKey = instance.storageBySymbol.get("CommitmentKey")?.bytes;
    if (!rawCommitKey || !(rawCommitKey instanceof Uint8Array) || rawCommitKey.length !== 32) {
      throw new Error("INVALID_CHANNEL_CONTRACT: missing 32-byte CommitmentKey in contract storage");
    }
    const commitmentKey = StrKey.encodeEd25519PublicKey(Buffer.from(rawCommitKey));

    const rawCloseLedger = instance.storageBySymbol.get("CloseEffectiveAtLedger")?.u32;
    const closeEffectiveAtLedger =
      typeof rawCloseLedger === "number" ? rawCloseLedger : null;

    // 2. Batch RPC getter reads in small groups to avoid dropping sockets on public RPC endpoints
    const [from, to, token] = await Promise.all([
      this.simulateGetter<string>(channelId, "from"),
      this.simulateGetter<string>(channelId, "to"),
      this.simulateGetter<string>(channelId, "token"),
    ]);
    const [deposited, withdrawn, balance, refundWaitingPeriod] = await Promise.all([
      this.simulateGetter<bigint>(channelId, "deposited"),
      this.simulateGetter<bigint>(channelId, "withdrawn"),
      this.simulateGetter<bigint>(channelId, "balance"),
      this.simulateGetter<number | bigint>(channelId, "refund_waiting_period"),
    ]);

    return {
      from: String(from),
      to: String(to),
      token: String(token),
      commitmentKey,
      wasmHash: instance.wasmHash,
      depositedUnits: BigInt(deposited),
      withdrawnUnits: BigInt(withdrawn),
      balanceUnits: BigInt(balance),
      refundWaitingPeriodLedgers: Number(refundWaitingPeriod),
      closeEffectiveAtLedger,
    };
  }

  async verifyCommitment(
    channelId: string,
    commitmentKey: string,
    amountUnits: bigint,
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

    // Always verify against the authoritative on-chain CommitmentKey when present
    const authoritativeKey = state.commitmentKey ?? commitmentKey;
    if (state.commitmentKey && state.commitmentKey !== commitmentKey) {
      return {
        valid: false,
        closeEffectiveAtLedger: null,
        reason: "Commitment key mismatch with on-chain channel state",
      };
    }

    const contract = new Contract(channelId);
    const dummySource = new Account(SIMULATION_DUMMY_ACCOUNT, "0");
    const tx = new TransactionBuilder(dummySource, {
      fee: "100",
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call("prepare_commitment", nativeToScVal(amountUnits, { type: "i128" })),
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
      const kp = Keypair.fromPublicKey(authoritativeKey);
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
    amountUnits: bigint,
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
      fee: this.config.network === "mainnet" ? "100000" : "10000",
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call(
          method,
          nativeToScVal(amountUnits, { type: "i128" }),
          nativeToScVal(sigBytes, { type: "bytes" }),
        ),
      )
      .setTimeout(60)
      .build();

    const prepared = await this.server.prepareTransaction(rawTx);
    if (BigInt(prepared.fee) > this.config.maxFeeBumpUnits) {
      throw new Error(
        `Prepared ${method} transaction fee (${prepared.fee}) exceeds MAX_FEE_BUMP_UNITS (${this.config.maxFeeBumpUnits})`,
      );
    }
    prepared.sign(signer);

    const sendRes = await this.server.sendTransaction(prepared);
    if (sendRes.status === "ERROR") {
      throw new Error(`Channel ${method} transaction rejected: ${JSON.stringify(sendRes.errorResult)}`);
    }

    const txHash = sendRes.hash;
    // Poll briefly until confirmed
    for (let i = 0; i < 20; i++) {
      const txStatus = await this.server.getTransaction(txHash);
      if (txStatus.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return {
          txHash,
          explorerUrl: buildL1ExpertTxUrl(this.config.network, txHash),
        };
      }
      if (txStatus.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Channel ${method} transaction failed on-chain: ${txHash}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    throw new Error(`Channel ${method} transaction confirmation timed out: ${txHash}`);
  }

  async settleChannel(
    channelId: string,
    amountUnits: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult> {
    return this.submitSignedChannelCall(channelId, "settle", amountUnits, signatureHex);
  }

  async closeChannel(
    channelId: string,
    amountUnits: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult> {
    return this.submitSignedChannelCall(channelId, "close", amountUnits, signatureHex);
  }
}
