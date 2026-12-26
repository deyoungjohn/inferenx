import { randomBytes } from "node:crypto";
import {
  Account,
  Address,
  Contract,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  getL1ExpertContractUrl,
  getL1ExpertTxUrl,
  submitContractOperation,
  type RpcNetworkConfig,
} from "./channel-rpc.js";

const SIMULATION_DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export const AGENT_WALLET_ERROR_CODES: Record<number, string> = {
  1: "UnauthorizedSigner",
  2: "WalletPaused",
  3: "ActionNotAllowed",
  4: "MerchantNotApproved",
  5: "TokenNotApproved",
  6: "FactoryNotApproved",
  7: "DailyBudgetExceeded",
  8: "PerTxLimitExceeded",
  9: "InvalidArguments",
  10: "InvalidAmount",
  11: "AmountOverflow",
  12: "InvalidWindow",
  13: "ChannelNotOwned",
  14: "RefundWaitTooLong",
  15: "InvalidKey",
  16: "NoPendingOwner",
};

export interface ParsedAgentWalletError {
  code?: number;
  name?: string;
  raw: string;
}

export function parseAgentWalletError(
  rawError: string,
  events?: ReadonlyArray<{ toXdrObject?: () => unknown }>,
): ParsedAgentWalletError {
  const match = rawError.match(/Error\(Contract,\s*#(\d+)\)/);
  if (match) {
    const code = Number(match[1]);
    return {
      code,
      name: AGENT_WALLET_ERROR_CODES[code] ?? `ContractError#${code}`,
      raw: rawError,
    };
  }
  // Soroban wraps __check_auth contract errors inside `HostError: Error(Auth, InvalidAction)`
  // while emitting the exact `Contract` error code in diagnostic events.
  if (events) {
    for (const ev of events) {
      try {
        const obj = ev.toXdrObject?.() as {
          event?: {
            body?: {
              v0?: {
                topics?: Array<{ sym?: string; error?: { type?: number; contractCode?: number } }>;
                data?: { vec?: Array<{ error?: { type?: number; contractCode?: number } }> };
              };
            };
          };
        };
        const topics = obj?.event?.body?.v0?.topics ?? [];
        for (const t of topics) {
          if (t?.error?.type === 0 && typeof t.error.contractCode === "number") {
            const code = t.error.contractCode;
            return {
              code,
              name: AGENT_WALLET_ERROR_CODES[code] ?? `ContractError#${code}`,
              raw: rawError,
            };
          }
        }
        const vec = obj?.event?.body?.v0?.data?.vec ?? [];
        for (const item of vec) {
          if (item?.error?.type === 0 && typeof item.error.contractCode === "number") {
            const code = item.error.contractCode;
            return {
              code,
              name: AGENT_WALLET_ERROR_CODES[code] ?? `ContractError#${code}`,
              raw: rawError,
            };
          }
        }
      } catch {
        // Ignore non-standard events
      }
    }
  }
  return { raw: rawError };
}

function extractAuthCredentialType(entry: xdr.SorobanAuthorizationEntry): string {
  const creds = (
    typeof (entry as unknown as { credentials?: () => unknown }).credentials === "function"
      ? (entry as unknown as { credentials: () => unknown }).credentials()
      : entry.credentials
  ) as { type?: string; switch?: () => { name?: string } } | undefined;
  return creds?.type ?? creds?.switch?.()?.name ?? "";
}

function extractAuthCredentialAddress(entry: xdr.SorobanAuthorizationEntry): string | null {
  const creds = (
    typeof (entry as unknown as { credentials?: () => unknown }).credentials === "function"
      ? (entry as unknown as { credentials: () => unknown }).credentials()
      : entry.credentials
  ) as {
    type?: string;
    address?: { address?: xdr.ScAddress };
    addressV2?: { address?: xdr.ScAddress };
  } | undefined;
  if (creds?.type === "sorobanCredentialsAddress" && creds.address?.address) {
    return Address.fromScAddress(creds.address.address).toString();
  }
  if (creds?.type === "sorobanCredentialsAddressV2" && creds.addressV2?.address) {
    return Address.fromScAddress(creds.addressV2.address).toString();
  }
  return null;
}

/**
 * CRIT-1 defense: verifies that RPC-returned `sim.result.auth` entries NEVER request
 * `SourceAccount` authorization (protecting the outer gas submitter) and that every
 * authorization entry for `walletContractId` matches the exact intended `InvokeContractArgs`
 * of `expectedHostFunction` verbatim.
 */
export function verifySmartWalletSimulationAuth(
  rawAuthEntries: ReadonlyArray<xdr.SorobanAuthorizationEntry>,
  walletContractId: string,
  expectedHostFunction: xdr.HostFunction,
): void {
  const hfAny = expectedHostFunction as unknown as {
    type?: string;
    invokeContract?: xdr.InvokeContractArgs | (() => xdr.InvokeContractArgs);
    value?: () => xdr.InvokeContractArgs;
  };
  const expectedInvokeArgs =
    typeof hfAny.invokeContract === "function"
      ? hfAny.invokeContract()
      : hfAny.invokeContract ?? (typeof hfAny.value === "function" ? hfAny.value() : undefined);
  if (!expectedInvokeArgs) {
    throw new Error("Expected invokeContract host function for Smart Account authorization check.");
  }
  const expectedXdrB64 = expectedInvokeArgs.toXDR("base64");

  for (const entry of rawAuthEntries) {
    const credType = extractAuthCredentialType(entry);
    if (credType === "sorobanCredentialsSourceAccount") {
      throw new Error(
        "Security violation: RPC simulation requested SourceAccount authorization on a Smart Account transaction. Aborting to protect gas submitter.",
      );
    }

    const entryAddr = extractAuthCredentialAddress(entry);
    if (entryAddr !== walletContractId) {
      continue;
    }

    const rootInv = (
      typeof (entry as unknown as { rootInvocation?: () => xdr.SorobanAuthorizedInvocation }).rootInvocation === "function"
        ? (entry as unknown as { rootInvocation: () => xdr.SorobanAuthorizedInvocation }).rootInvocation()
        : (entry as unknown as { rootInvocation: xdr.SorobanAuthorizedInvocation }).rootInvocation
    ) as unknown as {
      function?: (() => unknown) | unknown;
    };

    const authFn = (
      typeof rootInv?.function === "function" ? rootInv.function() : rootInv?.function
    ) as {
      type?: string;
      switch?: () => { name?: string };
      contractFn?: xdr.InvokeContractArgs | (() => xdr.InvokeContractArgs);
      value?: () => xdr.InvokeContractArgs;
    } | undefined;

    const fnSwitch = authFn?.type ?? authFn?.switch?.()?.name;
    const actualArgs =
      fnSwitch === "sorobanAuthorizedFunctionTypeContractFn"
        ? typeof authFn?.contractFn === "function"
          ? authFn.contractFn()
          : authFn?.contractFn ?? (typeof authFn?.value === "function" ? authFn.value() : undefined)
        : undefined;

    if (!actualArgs || actualArgs.toXDR("base64") !== expectedXdrB64) {
      throw new Error(
        "Security violation: RPC simulation returned a SorobanAuthorizationEntry for the Smart Account that does not match the intended contract call.",
      );
    }
  }
}

export interface AgentWalletState {
  walletContractId: string;
  ownerPublicKey: string;
  agentPublicKey: string;
  dailyBudgetUnits: bigint;
  maxTxAmountUnits: bigint;
  windowLedgers: number;
  windowStartLedger: number;
  spentInWindowUnits: bigint;
  remainingBudgetUnits: bigint;
  isPaused: boolean;
  approvedMerchants: string[];
  approvedFactories: string[];
  approvedTokens: string[];
}

export interface SmartWalletPolicyProbeResult {
  allowed: boolean;
  errorCode?: number;
  errorName?: string;
  rawError?: string;
}

/**
 * Encodes `WalletSignature { public_key: BytesN<32>, signature: BytesN<64> }` matching
 * `contracts/agent-wallet/src/lib.rs`.
 */
export function buildWalletSignatureScVal(
  signerKeypair: Keypair,
  payloadHash: Uint8Array,
): xdr.ScVal {
  const sig = signerKeypair.sign(Buffer.from(payloadHash));
  return nativeToScVal(
    {
      public_key: signerKeypair.rawPublicKey(),
      signature: sig,
    },
    {
      type: {
        public_key: ["symbol", null],
        signature: ["symbol", null],
      },
    },
  );
}

function extractInvokeHostFunction(op: ReturnType<Contract["call"]>): xdr.HostFunction {
  const body = (op as unknown as { body?: { type?: string; invokeHostFunctionOp?: { hostFunction: xdr.HostFunction } } }).body;
  if (body?.type === "invokeHostFunction" && body.invokeHostFunctionOp?.hostFunction) {
    return body.invokeHostFunctionOp.hostFunction;
  }
  throw new Error("Expected an invokeHostFunction operation from Contract.call()");
}

async function simulateWalletGetter<T>(
  net: RpcNetworkConfig,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<T> {
  const server = new rpc.Server(net.rpcUrl);
  const contract = new Contract(contractId);
  const dummy = new Account(SIMULATION_DUMMY_ACCOUNT, "0");
  const tx = new TransactionBuilder(dummy, {
    fee: "100",
    networkPassphrase: net.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
    throw new Error(
      `Getter ${method} failed on ${contractId}: ${rpc.Api.isSimulationError(sim) ? sim.error : "empty retval"}`,
    );
  }
  return scValToNative(sim.result.retval) as T;
}

function encodeRawPubkey(raw: unknown): string {
  if (raw instanceof Uint8Array && raw.length === 32) {
    return StrKey.encodeEd25519PublicKey(Buffer.from(raw));
  }
  return String(raw);
}

/**
 * Fetches complete on-chain policy and rolling budget state of an Inferenx AgentWallet smart account.
 */
export async function getAgentWalletState(
  net: RpcNetworkConfig,
  walletContractId: string,
): Promise<AgentWalletState> {
  const [ownerRaw, agentRaw, dailyBudget, maxTx, windowLedgers, windowStart] = await Promise.all([
    simulateWalletGetter<Uint8Array>(net, walletContractId, "owner"),
    simulateWalletGetter<Uint8Array>(net, walletContractId, "agent"),
    simulateWalletGetter<bigint>(net, walletContractId, "daily_budget"),
    simulateWalletGetter<bigint>(net, walletContractId, "max_tx_amount"),
    simulateWalletGetter<number | bigint>(net, walletContractId, "window_ledgers"),
    simulateWalletGetter<number | bigint>(net, walletContractId, "window_start_ledger"),
  ]);

  const [spent, remaining, isPaused, merchants, factories, tokens] = await Promise.all([
    simulateWalletGetter<bigint>(net, walletContractId, "spent_in_window"),
    simulateWalletGetter<bigint>(net, walletContractId, "remaining_budget"),
    simulateWalletGetter<boolean>(net, walletContractId, "is_paused"),
    simulateWalletGetter<string[]>(net, walletContractId, "approved_merchants"),
    simulateWalletGetter<string[]>(net, walletContractId, "approved_factories"),
    simulateWalletGetter<string[]>(net, walletContractId, "approved_tokens"),
  ]);

  return {
    walletContractId,
    ownerPublicKey: encodeRawPubkey(ownerRaw),
    agentPublicKey: encodeRawPubkey(agentRaw),
    dailyBudgetUnits: BigInt(dailyBudget),
    maxTxAmountUnits: BigInt(maxTx),
    windowLedgers: Number(windowLedgers),
    windowStartLedger: Number(windowStart),
    spentInWindowUnits: BigInt(spent),
    remainingBudgetUnits: BigInt(remaining),
    isPaused: Boolean(isPaused),
    approvedMerchants: (merchants ?? []).map(String),
    approvedFactories: (factories ?? []).map(String),
    approvedTokens: (tokens ?? []).map(String),
  };
}

export async function getSmartWalletTokenBalance(
  net: RpcNetworkConfig,
  walletContractId: string,
  tokenContractId: string,
): Promise<bigint> {
  const bal = await simulateWalletGetter<bigint>(net, tokenContractId, "balance", [
    nativeToScVal(walletContractId, { type: "address" }),
  ]);
  return BigInt(bal);
}

/**
 * Prepares and signs a Soroban transaction whose `SorobanAuthorizationEntry` for `walletContractId`
 * is authorized via `AgentWallet::__check_auth` using `signerKeypair` (Owner or Agent).
 *
 * Re-simulates WITH the signed `WalletSignature` so Soroban executes `__check_auth` for real,
 * enforcing on-chain limits immediately and populating the exact persistent/instance write footprint.
 */
export async function prepareSignedSmartWalletTransaction(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  signerKeypair: Keypair;
  submitterPublicKey: string;
  operation: ReturnType<Contract["call"]>;
  expirationLedgers?: number;
  fee?: string;
}): Promise<{
  assembledTx: ReturnType<ReturnType<typeof rpc.assembleTransaction>["build"]>;
  simulation: rpc.Api.SimulateTransactionSuccessResponse;
  validUntilLedgerSeq: number;
}> {
  const server = new rpc.Server(params.net.rpcUrl);
  const account = await server.getAccount(params.submitterPublicKey);
  const baseFee = params.fee ?? (params.net.network === "mainnet" ? "100000" : "10000");

  const rawTx = new TransactionBuilder(account, {
    fee: baseFee,
    networkPassphrase: params.net.networkPassphrase,
  })
    .addOperation(params.operation)
    .setTimeout(60)
    .build();

  const sim1 = await server.simulateTransaction(rawTx);
  if (rpc.Api.isSimulationError(sim1)) {
    const parsed = parseAgentWalletError(String(sim1.error), sim1.events);
    throw new Error(
      `Smart wallet pre-simulation failed (${parsed.name ?? "SIMULATION_ERROR"}): ${sim1.error}`,
    );
  }

  const latestLedger = sim1.latestLedger;
  const validUntilLedgerSeq = latestLedger + (params.expirationLedgers ?? 60);
  const rawAuthEntries = sim1.result?.auth ?? [];
  const hostFunction = extractInvokeHostFunction(params.operation);

  // CRIT-1: strictly verify RPC-returned auth entries match the intended operation before signing.
  verifySmartWalletSimulationAuth(rawAuthEntries, params.walletContractId, hostFunction);

  const signedAuthEntries = await Promise.all(
    rawAuthEntries.map(async (entry) => {
      const entryAddr = extractAuthCredentialAddress(entry);
      if (entryAddr !== params.walletContractId) {
        return entry;
      }
      return authorizeEntry(
        entry,
        async (_preimage, payload) => ({
          signatureScVal: buildWalletSignatureScVal(params.signerKeypair, payload),
        }),
        validUntilLedgerSeq,
        params.net.networkPassphrase,
        params.walletContractId,
      );
    }),
  );

  const freshAccount = await server.getAccount(params.submitterPublicKey);
  const txWithSignedAuth = new TransactionBuilder(freshAccount, {
    fee: baseFee,
    networkPassphrase: params.net.networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: hostFunction,
        auth: signedAuthEntries,
      }),
    )
    .setTimeout(60)
    .build();

  // Re-simulate WITH the signed WalletSignature so __check_auth executes and populates storage write footprints
  const sim2 = await server.simulateTransaction(txWithSignedAuth);
  if (rpc.Api.isSimulationError(sim2)) {
    const parsed = parseAgentWalletError(String(sim2.error), sim2.events);
    const label = parsed.name ? `${parsed.name} (#${parsed.code})` : "SIMULATION_ERROR";
    const err = new Error(`AgentWallet policy rejected transaction [${label}]: ${sim2.error}`);
    (err as Error & { walletError?: ParsedAgentWalletError }).walletError = parsed;
    throw err;
  }

  const assembledTx = rpc.assembleTransaction(txWithSignedAuth, sim2).build();
  return {
    assembledTx,
    simulation: sim2,
    validUntilLedgerSeq,
  };
}

/**
 * Signs `walletContractId`'s Soroban authorization entry via `AgentWallet::__check_auth`,
 * signs the outer transaction envelope with `submitterKeypair`, submits on-chain, and waits for finality.
 */
export async function submitSmartWalletOperation(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  signerKeypair: Keypair;
  submitterKeypair: Keypair;
  operation: ReturnType<Contract["call"]>;
  expirationLedgers?: number;
}): Promise<{ txHash: string; explorerUrl: string; returnValue?: unknown }> {
  const server = new rpc.Server(params.net.rpcUrl);
  let sendRes: rpc.Api.SendTransactionResponse | undefined;

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const { assembledTx } = await prepareSignedSmartWalletTransaction({
      net: params.net,
      walletContractId: params.walletContractId,
      signerKeypair: params.signerKeypair,
      submitterPublicKey: params.submitterKeypair.publicKey(),
      operation: params.operation,
      expirationLedgers: params.expirationLedgers,
    });

    assembledTx.sign(params.submitterKeypair);
    sendRes = await server.sendTransaction(assembledTx);
    if (sendRes.status !== "ERROR" && sendRes.status !== "TRY_AGAIN_LATER") {
      break;
    }
    const serialized = JSON.stringify(sendRes);
    const isSeqLag = serialized.includes("tx_bad_seq") || sendRes.status === "TRY_AGAIN_LATER";
    if (!isSeqLag || attempt === 4) {
      throw new Error(`Smart wallet sendTransaction failed (${sendRes.status}): ${serialized}`);
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }

  if (!sendRes) {
    throw new Error("Smart wallet sendTransaction returned no response");
  }

  for (let i = 0; i < 40; i += 1) {
    const status = await server.getTransaction(sendRes.hash);
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        txHash: sendRes.hash,
        explorerUrl: getL1ExpertTxUrl(params.net.network, sendRes.hash),
        returnValue: status.returnValue ? scValToNative(status.returnValue) : undefined,
      };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Smart wallet transaction failed on-chain: ${sendRes.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for smart wallet tx ${sendRes.hash}`);
}

/**
 * Simulates an AgentWallet-authorized call WITHOUT submitting on-chain.
 * Useful for proving policy enforcement (MerchantNotApproved, DailyBudgetExceeded, ActionNotAllowed).
 */
export async function probeSmartWalletPolicy(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  signerKeypair: Keypair;
  submitterPublicKey: string;
  operation: ReturnType<Contract["call"]>;
}): Promise<SmartWalletPolicyProbeResult> {
  try {
    await prepareSignedSmartWalletTransaction({
      net: params.net,
      walletContractId: params.walletContractId,
      signerKeypair: params.signerKeypair,
      submitterPublicKey: params.submitterPublicKey,
      operation: params.operation,
    });
    return { allowed: true };
  } catch (err) {
    const walletErr = (err as Error & { walletError?: ParsedAgentWalletError }).walletError;
    const raw = err instanceof Error ? err.message : String(err);
    const parsed = walletErr ?? parseAgentWalletError(raw);
    return {
      allowed: false,
      errorCode: parsed.code,
      errorName: parsed.name,
      rawError: raw,
    };
  }
}

/**
 * Opens an Inferenx `one-way-channel` funded directly by the `AgentWallet` smart account (`from = C...`).
 * Enforces on-chain daily budget, per-tx cap, approved factory, approved token, and approved merchant.
 */
export async function openChannelFromSmartWallet(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  agentKeypair: Keypair;
  submitterKeypair: Keypair;
  factoryContractId: string;
  assetContractId: string;
  commitmentKeypair: Keypair;
  recipientPublicKey: string;
  initialDepositUnits: bigint;
  refundWaitingPeriodLedgers: number;
  salt?: Buffer;
}): Promise<{ channelId: string; contractUrl: string; txHash: string; explorerUrl: string }> {
  const factory = new Contract(params.factoryContractId);
  const salt = params.salt ?? randomBytes(32);

  const op = factory.call(
    "open",
    nativeToScVal(salt, { type: "bytes" }),
    nativeToScVal(params.assetContractId, { type: "address" }),
    nativeToScVal(params.walletContractId, { type: "address" }),
    nativeToScVal(params.commitmentKeypair.rawPublicKey(), { type: "bytes" }),
    nativeToScVal(params.recipientPublicKey, { type: "address" }),
    nativeToScVal(params.initialDepositUnits, { type: "i128" }),
    nativeToScVal(params.refundWaitingPeriodLedgers, { type: "u32" }),
  );

  const res = await submitSmartWalletOperation({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.agentKeypair,
    submitterKeypair: params.submitterKeypair,
    operation: op,
  });

  const channelId = String(res.returnValue);
  return {
    channelId,
    contractUrl: getL1ExpertContractUrl(params.net.network, channelId),
    txHash: res.txHash,
    explorerUrl: res.explorerUrl,
  };
}

export async function topUpChannelFromSmartWallet(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  agentKeypair: Keypair;
  submitterKeypair: Keypair;
  channelId: string;
  amountUnits: bigint;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitSmartWalletOperation({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.agentKeypair,
    submitterKeypair: params.submitterKeypair,
    operation: ch.call("top_up", nativeToScVal(params.amountUnits, { type: "i128" })),
  });
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

export async function closeStartFromSmartWallet(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  agentKeypair: Keypair;
  submitterKeypair: Keypair;
  channelId: string;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitSmartWalletOperation({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.agentKeypair,
    submitterKeypair: params.submitterKeypair,
    operation: ch.call("close_start"),
  });
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

export async function refundFromSmartWallet(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  agentKeypair: Keypair;
  submitterKeypair: Keypair;
  channelId: string;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitSmartWalletOperation({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.agentKeypair,
    submitterKeypair: params.submitterKeypair,
    operation: ch.call("refund"),
  });
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

/**
 * Executes a direct SEP-41 token transfer from the Smart Account (`x402` or MPP `charge`).
 */
export async function transferFromSmartWallet(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  signerKeypair: Keypair;
  submitterKeypair: Keypair;
  tokenContractId: string;
  recipientAddress: string;
  amountUnits: bigint;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const token = new Contract(params.tokenContractId);
  const res = await submitSmartWalletOperation({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.signerKeypair,
    submitterKeypair: params.submitterKeypair,
    operation: token.call(
      "transfer",
      nativeToScVal(params.walletContractId, { type: "address" }),
      nativeToScVal(params.recipientAddress, { type: "address" }),
      nativeToScVal(params.amountUnits, { type: "i128" }),
    ),
  });
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

/**
 * Builds & signs a Soroban SEP-41 transfer transaction XDR authorized by `AgentWallet::__check_auth`
 * without broadcasting (for x402 facilitator submission in `PAYMENT-SIGNATURE`).
 */
export async function buildSignedX402TransferFromSmartWallet(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  agentKeypair: Keypair;
  sourcePublicKey: string;
  signOuterWith?: Keypair;
  tokenContractId: string;
  recipientAddress: string;
  amountUnits: bigint;
  expirationLedgers?: number;
}): Promise<{ txXdr: string; validUntilLedgerSeq: number }> {
  const token = new Contract(params.tokenContractId);
  const op = token.call(
    "transfer",
    nativeToScVal(params.walletContractId, { type: "address" }),
    nativeToScVal(params.recipientAddress, { type: "address" }),
    nativeToScVal(params.amountUnits, { type: "i128" }),
  );
  const { assembledTx, validUntilLedgerSeq } = await prepareSignedSmartWalletTransaction({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.agentKeypair,
    submitterPublicKey: params.sourcePublicKey,
    operation: op,
    expirationLedgers: params.expirationLedgers,
  });
  if (params.signOuterWith) {
    assembledTx.sign(params.signOuterWith);
  }
  return {
    txXdr: assembledTx.toXDR(),
    validUntilLedgerSeq,
  };
}

/**
 * Funds a Smart Account contract (`C...`) by transferring SEP-41 tokens (XLM or stablecoin)
 * from a classic Stellar account (`G...`).
 */
export async function fundSmartWallet(params: {
  net: RpcNetworkConfig;
  funderKeypair: Keypair;
  walletContractId: string;
  tokenContractId: string;
  amountUnits: bigint;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const token = new Contract(params.tokenContractId);
  const res = await submitContractOperation(
    params.net,
    params.funderKeypair,
    token.call(
      "transfer",
      nativeToScVal(params.funderKeypair.publicKey(), { type: "address" }),
      nativeToScVal(params.walletContractId, { type: "address" }),
      nativeToScVal(params.amountUnits, { type: "i128" }),
    ),
  );
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

/**
 * Owner-only administrative updates on `AgentWallet`.
 */
export async function updateSmartWalletPolicy(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  ownerKeypair: Keypair;
  submitterKeypair?: Keypair;
  action:
    | { type: "set_daily_budget"; amountUnits: bigint }
    | { type: "set_max_tx_amount"; amountUnits: bigint }
    | { type: "approve_merchant"; merchant: string }
    | { type: "revoke_merchant"; merchant: string }
    | { type: "approve_factory"; factory: string }
    | { type: "approve_token"; token: string }
    | { type: "set_paused"; paused: boolean }
    | { type: "set_agent"; agentPublicKey: string };
}): Promise<{ txHash: string; explorerUrl: string }> {
  const wallet = new Contract(params.walletContractId);
  let op: ReturnType<Contract["call"]>;
  switch (params.action.type) {
    case "set_daily_budget":
      op = wallet.call("set_daily_budget", nativeToScVal(params.action.amountUnits, { type: "i128" }));
      break;
    case "set_max_tx_amount":
      op = wallet.call("set_max_tx_amount", nativeToScVal(params.action.amountUnits, { type: "i128" }));
      break;
    case "approve_merchant":
      op = wallet.call("approve_merchant", nativeToScVal(params.action.merchant, { type: "address" }));
      break;
    case "revoke_merchant":
      op = wallet.call("revoke_merchant", nativeToScVal(params.action.merchant, { type: "address" }));
      break;
    case "approve_factory":
      op = wallet.call("approve_factory", nativeToScVal(params.action.factory, { type: "address" }));
      break;
    case "approve_token":
      op = wallet.call("approve_token", nativeToScVal(params.action.token, { type: "address" }));
      break;
    case "set_paused":
      op = wallet.call("set_paused", nativeToScVal(params.action.paused, { type: "bool" }));
      break;
    case "set_agent":
      op = wallet.call(
        "set_agent",
        nativeToScVal(Keypair.fromPublicKey(params.action.agentPublicKey).rawPublicKey(), { type: "bytes" }),
      );
      break;
  }

  const res = await submitSmartWalletOperation({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.ownerKeypair,
    submitterKeypair: params.submitterKeypair ?? params.ownerKeypair,
    operation: op,
  });
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

/**
 * Owner-only in-place Soroban WASM upgrade (`AgentWallet::upgrade(new_wasm_hash)`).
 */
export async function upgradeSmartWallet(params: {
  net: RpcNetworkConfig;
  walletContractId: string;
  ownerKeypair: Keypair;
  submitterKeypair?: Keypair;
  newWasmHashHex: string;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const hashBytes = Buffer.from(params.newWasmHashHex.trim(), "hex");
  if (hashBytes.length !== 32) {
    throw new Error(`Invalid 32-byte WASM hash hex: ${params.newWasmHashHex}`);
  }
  const wallet = new Contract(params.walletContractId);
  const res = await submitSmartWalletOperation({
    net: params.net,
    walletContractId: params.walletContractId,
    signerKeypair: params.ownerKeypair,
    submitterKeypair: params.submitterKeypair ?? params.ownerKeypair,
    operation: wallet.call("upgrade", nativeToScVal(hashBytes, { type: "bytes" })),
  });
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

/**
 * Builds the `AgentWalletFactory::create_wallet(...)` Soroban operation for 1-click browser
 * or CLI deployment of an isolated `AgentWallet` smart account.
 */
export function buildCreateSmartWalletOperation(params: {
  walletFactoryContractId: string;
  ownerPublicKey: string;
  agentPublicKey: string;
  dailyBudgetUnits: bigint;
  maxTxAmountUnits?: bigint;
  windowLedgers?: number;
  approvedMerchants: string[];
  approvedFactories: string[];
  approvedTokens: string[];
  salt?: Buffer;
}): { operation: ReturnType<Contract["call"]>; salt: Buffer } {
  const factory = new Contract(params.walletFactoryContractId);
  const salt = params.salt ?? randomBytes(32);
  const operation = factory.call(
    "create_wallet",
    nativeToScVal(salt, { type: "bytes" }),
    nativeToScVal(Keypair.fromPublicKey(params.ownerPublicKey).rawPublicKey(), { type: "bytes" }),
    nativeToScVal(Keypair.fromPublicKey(params.agentPublicKey).rawPublicKey(), { type: "bytes" }),
    nativeToScVal(params.dailyBudgetUnits, { type: "i128" }),
    nativeToScVal(params.maxTxAmountUnits ?? 0n, { type: "i128" }),
    nativeToScVal(params.windowLedgers ?? 17_280, { type: "u32" }),
    xdr.ScVal.scvVec(params.approvedMerchants.map((a) => new Address(a).toScVal())),
    xdr.ScVal.scvVec(params.approvedFactories.map((a) => new Address(a).toScVal())),
    xdr.ScVal.scvVec(params.approvedTokens.map((a) => new Address(a).toScVal())),
  );
  return { operation, salt };
}

/**
 * Deploys a new isolated `AgentWallet` smart account via `AgentWalletFactory::create_wallet`
 * in a single Soroban transaction (no WASM upload needed per user).
 */
export async function createSmartWalletViaFactory(params: {
  net: RpcNetworkConfig;
  walletFactoryContractId: string;
  submitterKeypair: Keypair;
  ownerPublicKey: string;
  agentPublicKey: string;
  dailyBudgetUnits: bigint;
  maxTxAmountUnits?: bigint;
  windowLedgers?: number;
  approvedMerchants: string[];
  approvedFactories: string[];
  approvedTokens: string[];
  salt?: Buffer;
}): Promise<{ walletContractId: string; contractUrl: string; txHash: string; explorerUrl: string }> {
  const { operation } = buildCreateSmartWalletOperation(params);
  const res = await submitContractOperation(params.net, params.submitterKeypair, operation);
  const walletContractId = String(res.returnValue);
  return {
    walletContractId,
    contractUrl: getL1ExpertContractUrl(params.net.network, walletContractId),
    txHash: res.txHash,
    explorerUrl: res.explorerUrl,
  };
}
