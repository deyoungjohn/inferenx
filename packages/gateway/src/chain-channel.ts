import {
  COMMITMENT_PAYLOAD_WASM_HASH,
  buildCommitmentPayload,
  validateAssetForChannel,
  type L1Network,
} from "@inferenx/shared";
import {
  Account,
  Address,
  Contract,
  FeeBumpTransaction,
  Keypair,
  StrKey,
  Transaction,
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

/** Together a little longer than one ledger. */
const SIMULATION_RETRIES = 2;
const SIMULATION_RETRY_MS = 3_000;

export interface SponsoredOpenResult {
  channelId: string;
  txHash: string;
  explorerUrl: string;
  contractUrl: string;
  from: string;
  to: string;
  token: string;
  assetCode: string;
  amountUnits: string;
  feeChargedUnits: string;
  sponsored: true;
}

export class SponsoredOpenValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: 400 | 422 | 503 = 400,
  ) {
    super(message);
    this.name = "SponsoredOpenValidationError";
  }
}

/** Stellar refused the sponsored open before including it, so nobody paid a fee. */
export class SponsoredOpenRefusedError extends Error {}

export interface ValidatedSponsoredOpenTx {
  innerTx: Transaction;
  from: string;
  to: string;
  token: string;
  assetCode: string;
  commitmentKey: string;
  amountUnits: bigint;
  refundWaitingPeriodLedgers: number;
  innerFeeUnits: bigint;
  outerFeeUnits: bigint;
}

export type SponsoredOpenValidationConfig = Pick<
  GatewayConfig,
  | "network"
  | "networkPassphrase"
  | "channelFactoryContract"
  | "gatewayRecipientPublicKey"
  | "assets"
  | "maxChannelDepositUnits"
  | "minSponsoredDepositUnits"
  | "minRefundWaitingPeriodLedgers"
  | "maxFeeBumpUnits"
>;

/**
 * Strictly inspects a client-signed inner Factory::open transaction before the gateway
 * wraps it in a native Stellar FeeBumpTransaction and pays network gas.
 *
 * Fail-closed invariants:
 * 1. Must be a plain signed Transaction (not already a FeeBumpTransaction).
 * 2. Must contain exactly ONE operation: InvokeHostFunction -> InvokeContract.
 * 3. Target contract must strictly match `config.channelFactoryContract` and method `"open"`.
 * 4. Token must be on the gateway's SEP-41 asset allowlist and pass channel asset validation.
 * 5. `from` must match the inner transaction source account; `to` must match `config.gatewayRecipientPublicKey`.
 * 6. `amount` must be within `[minSponsoredDepositUnits, maxChannelDepositUnits]`.
 * 7. `refund_waiting_period` must be >= `config.minRefundWaitingPeriodLedgers`.
 * 8. Outer fee-bump max fee (`innerFee + baseFeeBump`) must not exceed `config.maxFeeBumpUnits`.
 */
export function validateSponsoredOpenTransaction(
  txXdr: string,
  config: SponsoredOpenValidationConfig,
): ValidatedSponsoredOpenTx {
  if (!config.channelFactoryContract || !config.gatewayRecipientPublicKey) {
    throw new SponsoredOpenValidationError(
      "SPONSOR_OPEN_UNAVAILABLE",
      "Gateway factory contract or recipient public key is not configured.",
      503,
    );
  }

  let parsed: Transaction | FeeBumpTransaction;
  try {
    parsed = TransactionBuilder.fromXDR(txXdr, config.networkPassphrase);
  } catch (err) {
    throw new SponsoredOpenValidationError(
      "INVALID_TX_XDR",
      `Failed to decode transaction XDR: ${err instanceof Error ? err.message : String(err)}`,
      400,
    );
  }

  if (parsed instanceof FeeBumpTransaction) {
    throw new SponsoredOpenValidationError(
      "NESTED_FEE_BUMP_NOT_ALLOWED",
      "Transaction is already a FeeBumpTransaction; submit the signed inner Factory::open transaction.",
      400,
    );
  }

  if (!parsed.signatures || parsed.signatures.length === 0) {
    throw new SponsoredOpenValidationError(
      "UNSIGNED_TRANSACTION",
      "Inner Factory::open transaction must be signed by the funder before sponsorship.",
      400,
    );
  }

  if (parsed.operations.length !== 1) {
    throw new SponsoredOpenValidationError(
      "INVALID_OPERATION_COUNT",
      `Sponsored transaction must contain exactly 1 operation (found ${parsed.operations.length}).`,
      400,
    );
  }

  const envelope = parsed.toEnvelope();
  const xdrOps =
    envelope.type === "envelopeTypeTx"
      ? envelope.v1.tx.operations
      : envelope.type === "envelopeTypeTxV0"
        ? envelope.v0.tx.operations
        : [];
  if (xdrOps.length !== 1) {
    throw new SponsoredOpenValidationError(
      "INVALID_OPERATION_COUNT",
      `Sponsored transaction must contain exactly 1 operation (found ${xdrOps.length}).`,
      400,
    );
  }

  const xdrOp = xdrOps[0]!;
  if (xdrOp.sourceAccount != null) {
    throw new SponsoredOpenValidationError(
      "OPERATION_SOURCE_MISMATCH",
      "Sponsored Factory::open operation must not override sourceAccount.",
      400,
    );
  }
  const opBody = xdrOp.body;
  if (opBody.type !== "invokeHostFunction") {
    throw new SponsoredOpenValidationError(
      "UNSUPPORTED_OPERATION",
      "Only Soroban InvokeContract calls to Factory::open are eligible for fee-bump sponsorship.",
      400,
    );
  }

  const hostFn = opBody.invokeHostFunctionOp.hostFunction;
  if (hostFn.type !== "hostFunctionTypeInvokeContract") {
    throw new SponsoredOpenValidationError(
      "UNSUPPORTED_OPERATION",
      "Only Soroban InvokeContract calls to Factory::open are eligible for fee-bump sponsorship.",
      400,
    );
  }

  const invokeArgs = hostFn.invokeContract;

  const targetContractId = Address.fromScAddress(invokeArgs.contractAddress).toString();
  if (targetContractId !== config.channelFactoryContract) {
    throw new SponsoredOpenValidationError(
      "UNTRUSTED_FACTORY_CONTRACT",
      `Contract ${targetContractId} does not match trusted gateway factory ${config.channelFactoryContract}.`,
      400,
    );
  }

  const rawFnName = invokeArgs.functionName as unknown;
  const methodName =
    typeof rawFnName === "string"
      ? rawFnName
      : rawFnName instanceof Uint8Array
        ? Buffer.from(rawFnName).toString("utf8")
        : String(rawFnName ?? "");
  if (methodName !== "open") {
    throw new SponsoredOpenValidationError(
      "UNSUPPORTED_FACTORY_METHOD",
      `Factory method "${methodName}" is not eligible for sponsorship; only "open" is permitted.`,
      400,
    );
  }

  const args = invokeArgs.args;
  if (args.length !== 7) {
    throw new SponsoredOpenValidationError(
      "INVALID_FACTORY_ARGS",
      `Factory::open expects 7 arguments (got ${args.length}).`,
      400,
    );
  }

  let salt: unknown;
  let token: string;
  let from: string;
  let commitmentKeyRaw: unknown;
  let to: string;
  let amountUnits: bigint;
  let refundWaitingPeriodLedgers: number;
  try {
    salt = scValToNative(args[0]!);
    token = String(scValToNative(args[1]!));
    from = String(scValToNative(args[2]!));
    commitmentKeyRaw = scValToNative(args[3]!);
    to = String(scValToNative(args[4]!));
    amountUnits = BigInt(scValToNative(args[5]!));
    refundWaitingPeriodLedgers = Number(scValToNative(args[6]!));
  } catch (err) {
    throw new SponsoredOpenValidationError(
      "INVALID_FACTORY_ARGS",
      `Could not decode Factory::open arguments: ${err instanceof Error ? err.message : String(err)}`,
      400,
    );
  }

  if (!(salt instanceof Uint8Array) || salt.length !== 32) {
    throw new SponsoredOpenValidationError(
      "INVALID_FACTORY_ARGS",
      "Factory::open salt argument must be 32 bytes.",
      400,
    );
  }

  if (!(commitmentKeyRaw instanceof Uint8Array) || commitmentKeyRaw.length !== 32) {
    throw new SponsoredOpenValidationError(
      "INVALID_FACTORY_ARGS",
      "Factory::open commitment_key argument must be a 32-byte Ed25519 public key.",
      400,
    );
  }
  const commitmentKey = StrKey.encodeEd25519PublicKey(Buffer.from(commitmentKeyRaw));

  if (!StrKey.isValidEd25519PublicKey(from) || from !== parsed.source) {
    throw new SponsoredOpenValidationError(
      "FUNDER_SOURCE_MISMATCH",
      "Factory::open `from` address must match the inner transaction source account.",
      400,
    );
  }

  const funderKp = Keypair.fromPublicKey(from);
  const txHashBytes = parsed.hash();
  const hasValidFunderSig = parsed.signatures.some((sig) => {
    try {
      const sigBytes = sig.signature.toBytes();
      return funderKp.verify(txHashBytes, sigBytes);
    } catch {
      return false;
    }
  });
  if (!hasValidFunderSig) {
    throw new SponsoredOpenValidationError(
      "INVALID_FUNDER_SIGNATURE",
      "Inner Factory::open transaction signature does not verify against the funder public key.",
      400,
    );
  }

  if (to !== config.gatewayRecipientPublicKey) {
    throw new SponsoredOpenValidationError(
      "RECIPIENT_MISMATCH",
      `Channel recipient ${to} does not match gateway recipient ${config.gatewayRecipientPublicKey}.`,
      400,
    );
  }

  const assetMeta = config.assets.find((a) => a.contractId === token);
  if (!assetMeta) {
    throw new SponsoredOpenValidationError(
      "UNSUPPORTED_ASSET",
      `Token contract ${token} is not in gateway allowlist.`,
      400,
    );
  }
  const assetCheck = validateAssetForChannel(assetMeta);
  if (!assetCheck.valid) {
    throw new SponsoredOpenValidationError(
      "UNSUPPORTED_ASSET",
      assetCheck.errors.join("; "),
      400,
    );
  }

  if (amountUnits < config.minSponsoredDepositUnits) {
    throw new SponsoredOpenValidationError(
      "DEPOSIT_BELOW_MINIMUM",
      `Sponsored open deposit (${amountUnits.toString()} units) is below minimum (${config.minSponsoredDepositUnits.toString()} units).`,
      400,
    );
  }

  if (amountUnits > config.maxChannelDepositUnits) {
    throw new SponsoredOpenValidationError(
      "DEPOSIT_EXCEEDS_CAP",
      `Sponsored open deposit (${amountUnits.toString()} units) exceeds cap (${config.maxChannelDepositUnits.toString()} units).`,
      400,
    );
  }

  if (
    !Number.isInteger(refundWaitingPeriodLedgers) ||
    refundWaitingPeriodLedgers < config.minRefundWaitingPeriodLedgers
  ) {
    throw new SponsoredOpenValidationError(
      "REFUND_WAIT_TOO_SHORT",
      `refund_waiting_period (${refundWaitingPeriodLedgers}) must be at least ${config.minRefundWaitingPeriodLedgers} ledgers.`,
      400,
    );
  }

  const innerFeeUnits = BigInt(parsed.fee);
  const feeBumpOverhead = config.network === "mainnet" ? 100_000n : 10_000n;
  const outerFeeUnits = innerFeeUnits + feeBumpOverhead;
  if (outerFeeUnits > config.maxFeeBumpUnits) {
    throw new SponsoredOpenValidationError(
      "FEE_EXCEEDS_CAP",
      `Required fee-bump max fee (${outerFeeUnits.toString()} stroops) exceeds MAX_FEE_BUMP_UNITS (${config.maxFeeBumpUnits.toString()} stroops).`,
      422,
    );
  }

  return {
    innerTx: parsed,
    from,
    to,
    token,
    assetCode: assetMeta.code,
    commitmentKey,
    amountUnits,
    refundWaitingPeriodLedgers,
    innerFeeUnits,
    outerFeeUnits,
  };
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
  /** Returns the channels with an active `close_start`, reading many channels per RPC call. */
  findDisputedChannels?(channelIds: string[]): Promise<string[]>;
  sponsorOpenChannel?(txXdr: string): Promise<SponsoredOpenResult>;
  verifyOpenTxHash?(txHash: string, expectedChannelId: string): Promise<boolean>;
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

/** How long a channel's key and dispute status may be reused between commitments. */
const COMMITMENT_STATE_TTL_MS = 5_000;
const MAX_CACHED_COMMITMENT_STATES = 1_000;

/** The chain could not be read, so a commitment is neither accepted nor rejected. Safe to retry. */
export class ChainUnavailableError extends Error {
  constructor(cause: unknown) {
    super("Stellar RPC is temporarily unavailable. Retry shortly.", { cause });
    this.name = "ChainUnavailableError";
  }
}

/** The transaction was sent and may still take effect, but nobody could say whether it did. */
export class OutcomeUnknownError extends ChainUnavailableError {}

interface CommitmentState {
  wasmHash: string;
  commitmentKey: string;
  closeEffectiveAtLedger: number | null;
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

/** The RPC accepts at most 200 keys per `getLedgerEntries` call. */
const LEDGER_ENTRIES_PER_READ = 200;

function contractIdOf(entry: unknown): string | null {
  const e = entry as { val?: { toXdrObject?: () => Record<string, unknown> } } | undefined;
  const data = e?.val?.toXdrObject?.().contractData as
    | { contract?: { contractId?: unknown } }
    | undefined;
  const raw = data?.contract?.contractId;
  return raw instanceof Uint8Array ? StrKey.encodeContract(Buffer.from(raw)) : null;
}

/**
 * Soroban RPC implementation targeting stellar-experimental/one-way-channel on Stellar Soroban.
 * Enforces contract WASM provenance against the configured Factory contract and extracts
 * the authoritative on-chain CommitmentKey and CloseEffectiveAtLedger directly from ledger state.
 */
export class RpcChainChannelService implements ChainChannelService {
  /** The gateway's own node first. If it has one, the public node is the second. */
  private readonly servers: rpc.Server[];
  private cachedFactoryWasmHash: string | null = null;
  private readonly commitmentStates = new Map<
    string,
    { expiresAt: number; state: Promise<CommitmentState> }
  >();

  constructor(private readonly config: GatewayConfig) {
    this.servers = [...new Set([config.paidRpcUrl, config.rpcUrl].filter(Boolean))].map((url) => {
      // Plain HTTP only for a node or gateway on this computer.
      const { protocol, hostname } = new URL(url);
      return new rpc.Server(url, { allowHttp: protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname) });
    });
  }

  /**
   * Asks each node in turn, for up to 3 rounds. Only for requests that are safe to repeat: reads,
   * and sending a transaction that is already signed. A contract that says no is not asked again.
   */
  private async ask<T>(request: (server: rpc.Server) => Promise<T>): Promise<T> {
    let problem: unknown;
    for (let round = 0; round < 3; round += 1) {
      if (round > 0) await new Promise((r) => setTimeout(r, 300 * round));
      for (const server of this.servers) {
        try {
          return await request(server);
        } catch (err) {
          // The Stellar SDK throws JSON-RPC errors as plain objects.
          problem = err instanceof Error ? err : new Error(`Stellar RPC error: ${JSON.stringify(err)}`);
          if ((problem as Error).message.includes("HostError")) throw problem;
        }
      }
    }
    throw new ChainUnavailableError(problem);
  }

  /** Sends a signed transaction. A node that is too busy to take it counts as a failed request. */
  private send(tx: Parameters<rpc.Server["sendTransaction"]>[0]): Promise<rpc.Api.SendTransactionResponse> {
    let sends = 0;
    return this.ask(async (server) => {
      sends += 1;
      const sent = await server.sendTransaction(tx);
      if (sent.status === "ERROR" && sends > 1) {
        // The first node may have taken it before it failed. Then it is refused here as already used.
        const { status } = await server.getTransaction(sent.hash);
        if (status !== rpc.Api.GetTransactionStatus.NOT_FOUND) return { ...sent, status: "DUPLICATE" };
      }
      if (sent.status === "TRY_AGAIN_LATER") throw new Error("The node is busy (TRY_AGAIN_LATER)");
      return sent;
    });
  }

  private async fetchContractInstance(contractId: string): Promise<ParsedContractInstance> {
    const contract = new Contract(contractId);
    // A node that is behind does not know a new contract yet, so ask again.
    const entry = await this.ask(async (server) => {
      const res = await server.getLedgerEntries(contract.getFootprint());
      if (!res.entries || res.entries.length === 0) {
        throw new Error(`Contract ledger instance not found for ${contractId}`);
      }
      return res.entries[0];
    });
    try {
      return extractContractInstance(entry);
    } catch (err) {
      throw new Error(`INVALID_CHANNEL_CONTRACT: ${err instanceof Error ? err.message : String(err)}`);
    }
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

    const sim = await this.ask((server) => server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Contract simulation failed for ${method} on ${channelId}: ${sim.error}`);
    }
    if (!sim.result?.retval) {
      throw new Error(`Contract simulation returned empty retval for ${method} on ${channelId}`);
    }
    return scValToNative(sim.result.retval) as T;
  }

  /**
   * Verifies the contract executable matches the trusted Factory's channel WASM and reads the
   * authoritative CommitmentKey and CloseEffectiveAtLedger from ledger storage.
   */
  private async readCommitmentState(channelId: string): Promise<CommitmentState> {
    let expectedWasmHash: string;
    let instance: ParsedContractInstance;
    try {
      [expectedWasmHash, instance] = await Promise.all([
        this.resolveExpectedChannelWasmHash(),
        this.fetchContractInstance(channelId),
      ]);
    } catch (err) {
      if (err instanceof ChainUnavailableError || (err as Error).message.startsWith("INVALID_CHANNEL_CONTRACT")) throw err;
      throw new ChainUnavailableError(err);
    }

    if (instance.wasmHash !== expectedWasmHash) {
      throw new Error(
        `UNTRUSTED_CHANNEL_CONTRACT: contract WASM hash (${instance.wasmHash.slice(0, 12)}...) does not match trusted factory channel WASM`,
      );
    }

    const rawCommitKey = instance.storageBySymbol.get("CommitmentKey")?.bytes;
    if (!rawCommitKey || !(rawCommitKey instanceof Uint8Array) || rawCommitKey.length !== 32) {
      throw new Error("INVALID_CHANNEL_CONTRACT: missing 32-byte CommitmentKey in contract storage");
    }

    const rawCloseLedger = instance.storageBySymbol.get("CloseEffectiveAtLedger")?.u32;
    return {
      wasmHash: instance.wasmHash,
      commitmentKey: StrKey.encodeEd25519PublicKey(Buffer.from(rawCommitKey)),
      closeEffectiveAtLedger: typeof rawCloseLedger === "number" ? rawCloseLedger : null,
    };
  }

  /**
   * Shares one RPC read between commitments that arrive close together. The TTL is far below the
   * refund waiting period, so a commitment accepted just after close_start can still be settled.
   */
  private cachedCommitmentState(channelId: string): Promise<CommitmentState> {
    const now = Date.now();
    const cached = this.commitmentStates.get(channelId);
    if (cached && cached.expiresAt > now) return cached.state;

    if (this.commitmentStates.size >= MAX_CACHED_COMMITMENT_STATES) {
      for (const [id, entry] of this.commitmentStates) {
        if (entry.expiresAt <= now) this.commitmentStates.delete(id);
      }
    }
    const state = this.readCommitmentState(channelId);
    const entry = { expiresAt: now + COMMITMENT_STATE_TTL_MS, state };
    this.commitmentStates.set(channelId, entry);
    state.catch(() => {
      if (this.commitmentStates.get(channelId) === entry) this.commitmentStates.delete(channelId);
    });
    return state;
  }

  async findDisputedChannels(channelIds: string[]): Promise<string[]> {
    const disputed: string[] = [];
    for (let i = 0; i < channelIds.length; i += LEDGER_ENTRIES_PER_READ) {
      const footprints = channelIds
        .slice(i, i + LEDGER_ENTRIES_PER_READ)
        .map((id) => new Contract(id).getFootprint());
      const { entries } = await this.ask((server) => server.getLedgerEntries(...footprints));
      for (const entry of entries) {
        const { storageBySymbol } = extractContractInstance(entry);
        if (typeof storageBySymbol.get("CloseEffectiveAtLedger")?.u32 !== "number") continue;
        const id = contractIdOf(entry);
        if (id) disputed.push(id);
      }
    }
    return disputed;
  }

  async getOnChainState(channelId: string): Promise<OnChainChannelSnapshot> {
    // 1. Verify contract provenance and read its key and dispute status, always uncached
    const { wasmHash, commitmentKey, closeEffectiveAtLedger } =
      await this.readCommitmentState(channelId);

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
      wasmHash,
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
    const state = await this.cachedCommitmentState(channelId);
    if (state.closeEffectiveAtLedger !== null) {
      return {
        valid: false,
        closeEffectiveAtLedger: state.closeEffectiveAtLedger,
        reason: "Channel close_start is active on-chain",
      };
    }

    // Always verify against the authoritative on-chain CommitmentKey
    if (state.commitmentKey !== commitmentKey) {
      return {
        valid: false,
        closeEffectiveAtLedger: null,
        reason: "Commitment key mismatch with on-chain channel state",
      };
    }

    const payloadBytes =
      state.wasmHash === COMMITMENT_PAYLOAD_WASM_HASH
        ? Buffer.from(
            buildCommitmentPayload({
              channelId,
              cumulativeAmountUnits: amountUnits,
              networkPassphrase: this.config.networkPassphrase,
            }),
          )
        : await this.simulateCommitmentPayload(channelId, amountUnits);

    try {
      const kp = Keypair.fromPublicKey(state.commitmentKey);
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

  /** Asks the contract for its payload when it is a build this code cannot encode locally. */
  private async simulateCommitmentPayload(
    channelId: string,
    amountUnits: bigint,
  ): Promise<Buffer> {
    try {
      const payload = await this.simulateGetter<Uint8Array>(channelId, "prepare_commitment", [
        nativeToScVal(amountUnits, { type: "i128" }),
      ]);
      return Buffer.from(payload);
    } catch (err) {
      throw err instanceof ChainUnavailableError ? err : new ChainUnavailableError(err);
    }
  }

  private submitQueue: Promise<unknown> = Promise.resolve();

  private async submitSignedChannelCall(
    channelId: string,
    method: "settle" | "close",
    amountUnits: bigint,
    signatureHex: string,
  ): Promise<SettlementTxResult> {
    if (!this.config.gatewaySignerSecretKey) {
      throw new Error("GATEWAY_SIGNER_SECRET_KEY is required to submit on-chain settle/close");
    }

    // Serialize all gateway-signer Soroban submissions so simultaneous settle/close calls
    // never race on the signer's account sequence number.
    let mayLand = false;
    const run = async (): Promise<SettlementTxResult> => {
      const signer = Keypair.fromSecret(this.config.gatewaySignerSecretKey!);
      const contract = new Contract(channelId);
      const sigBytes = Buffer.from(signatureHex, "hex");

      let sendRes: rpc.Api.SendTransactionResponse | undefined;
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        const account = await this.ask((server) => server.getAccount(signer.publicKey()));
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

        const prepared = await this.ask((server) => server.prepareTransaction(rawTx));
        if (BigInt(prepared.fee) > this.config.maxFeeBumpUnits) {
          throw new Error(
            `Prepared ${method} transaction fee (${prepared.fee}) exceeds MAX_FEE_BUMP_UNITS (${this.config.maxFeeBumpUnits})`,
          );
        }
        prepared.sign(signer);

        mayLand = true;
        sendRes = await this.send(prepared);
        if (sendRes.status !== "ERROR") {
          break;
        }
        mayLand = false;
        const serialized = JSON.stringify(sendRes.errorResult ?? sendRes);
        const isRetryableSeq =
          serialized.includes("txBadSeq") ||
          serialized.includes("tx_bad_seq");
        if (!isRetryableSeq || attempt === 4) {
          throw new Error(`Channel ${method} transaction rejected: ${serialized}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (!sendRes) {
        throw new Error(`Channel ${method} transaction did not return a response`);
      }

      const txHash = sendRes.hash;
      // Poll until confirmed before releasing the signer sequence lock
      for (let i = 0; i < 30; i++) {
        const txStatus = await this.ask((server) => server.getTransaction(txHash));
        if (txStatus.status === rpc.Api.GetTransactionStatus.SUCCESS) {
          return {
            txHash,
            explorerUrl: buildL1ExpertTxUrl(this.config.network, txHash),
          };
        }
        if (txStatus.status === rpc.Api.GetTransactionStatus.FAILED) {
          mayLand = false;
          throw new Error(`Channel ${method} transaction failed on-chain: ${txHash}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }

      throw new Error(`Channel ${method} transaction confirmation timed out: ${txHash}`);
    };

    const submit = () =>
      run().catch((err: unknown) => {
        throw mayLand ? new OutcomeUnknownError(err) : err;
      });
    const next = this.submitQueue.then(submit, submit);
    this.submitQueue = next.catch(() => undefined);
    return next;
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

  async sponsorOpenChannel(txXdr: string): Promise<SponsoredOpenResult> {
    if (!this.config.gatewaySignerSecretKey) {
      throw new SponsoredOpenValidationError(
        "SPONSOR_OPEN_UNAVAILABLE",
        "GATEWAY_SIGNER_SECRET_KEY is required to fee-bump sponsored channel opens.",
        503,
      );
    }

    const validated = validateSponsoredOpenTransaction(txXdr, this.config);

    // Pre-simulate innerTx before fee-bumping so failing/unfunded/expired txs never drain gateway XLM.
    // A node can be a ledger behind the one the caller used, and not know an account funded just now.
    let sim = await this.ask((server) => server.simulateTransaction(validated.innerTx));
    for (let i = 0; i < SIMULATION_RETRIES && rpc.Api.isSimulationError(sim); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, SIMULATION_RETRY_MS));
      sim = await this.ask((server) => server.simulateTransaction(validated.innerTx));
    }
    if (rpc.Api.isSimulationError(sim)) {
      console.error("[inferenx-gateway] Sponsored open simulation failed:", sim.error);
      throw new SponsoredOpenValidationError(
        "SIMULATION_FAILED",
        "Sponsored Factory::open simulation failed; verify stablecoin balance, trustline, and auth.",
        400,
      );
    }
    const simResourceFee = BigInt(sim.minResourceFee ?? "0");
    const allowedInclusionOverhead = this.config.network === "mainnet" ? 300_000n : 50_000n;
    const maxAllowedInnerFee = simResourceFee + allowedInclusionOverhead;
    if (validated.innerFeeUnits > maxAllowedInnerFee) {
      throw new SponsoredOpenValidationError(
        "EXCESSIVE_INNER_FEE",
        `Inner transaction fee (${validated.innerFeeUnits.toString()} stroops) exceeds simulated requirement (${maxAllowedInnerFee.toString()} stroops).`,
        422,
      );
    }

    const signer = Keypair.fromSecret(this.config.gatewaySignerSecretKey);
    const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
      signer.publicKey(),
      validated.outerFeeUnits.toString(),
      validated.innerTx,
      this.config.networkPassphrase,
    );
    feeBumpTx.sign(signer);

    const sendRes = await this.send(feeBumpTx);
    if (sendRes.status === "ERROR") {
      throw new SponsoredOpenRefusedError(
        `Fee-bumped Factory::open rejected (${sendRes.status}): ${JSON.stringify(sendRes.errorResult ?? sendRes)}`,
      );
    }

    const txHash = sendRes.hash;
    for (let i = 0; i < 40; i += 1) {
      const txStatus = await this.ask((server) => server.getTransaction(txHash));
      if (txStatus.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        if (!txStatus.returnValue) {
          throw new Error(`Fee-bumped Factory::open succeeded (${txHash}) but returned no channel ID`);
        }
        const channelId = String(scValToNative(txStatus.returnValue));
        return {
          channelId,
          txHash,
          explorerUrl: buildL1ExpertTxUrl(this.config.network, txHash),
          contractUrl: buildL1ExpertContractUrl(this.config.network, channelId),
          from: validated.from,
          to: validated.to,
          token: validated.token,
          assetCode: validated.assetCode,
          amountUnits: validated.amountUnits.toString(),
          feeChargedUnits: validated.outerFeeUnits.toString(),
          sponsored: true,
        };
      }
      if (txStatus.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Fee-bumped Factory::open failed on-chain: ${txHash}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    throw new Error(`Fee-bumped Factory::open confirmation timed out: ${txHash}`);
  }

  async verifyOpenTxHash(txHash: string, expectedChannelId: string): Promise<boolean> {
    try {
      const txStatus = await this.ask((server) => server.getTransaction(txHash));
      if (txStatus.status !== rpc.Api.GetTransactionStatus.SUCCESS || !txStatus.returnValue) {
        return false;
      }
      return String(scValToNative(txStatus.returnValue)) === expectedChannelId;
    } catch {
      return false;
    }
  }
}
