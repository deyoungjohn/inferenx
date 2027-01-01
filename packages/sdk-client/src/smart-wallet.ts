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
  DEFAULT_MAX_RESOURCE_FEE_STROOPS,
  getL1ExpertContractUrl,
  getL1ExpertTxUrl,
  submitContractOperation,
  withRpcFallback,
  type RpcNetworkConfig,
} from "./channel-rpc.js";

const SIMULATION_DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export const AGENT_WALLET_WASM_HASH =
  "0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8";

export const AGENT_WALLET_FACTORIES = {
  mainnet: "CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D",
  testnet: "CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L",
} as const;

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
  17: "MultiTokenPolicyRequired",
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
 * Verifies that RPC-returned `sim.result.auth` entries NEVER request
 * `SourceAccount` authorization (protecting the outer gas submitter), that every authorization
 * entry for `walletContractId` matches the exact intended `InvokeContractArgs` verbatim, AND
 * that `subInvocations` are strictly empty (except whitelisted `__constructor` / exact-amount
 * `transfer` children on `Factory::open` and `Channel::top_up`).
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
  const rawFnName = (
    expectedInvokeArgs as unknown as { functionName?: Buffer | Uint8Array | string | (() => Buffer | string) }
  ).functionName;
  const expectedFnNameVal = typeof rawFnName === "function" ? rawFnName() : rawFnName;
  const expectedFnName = Buffer.isBuffer(expectedFnNameVal)
    ? expectedFnNameVal.toString("utf8")
    : String(expectedFnNameVal ?? "");
  const allowChannelChildren = expectedFnName === "open" || expectedFnName === "top_up";

  const rootArgsRaw = (expectedInvokeArgs as unknown as { args?: xdr.ScVal[] | (() => xdr.ScVal[]) }).args;
  const rootScArgs = typeof rootArgsRaw === "function" ? rootArgsRaw() : (rootArgsRaw ?? []);
  const expectedTokenAddr =
    expectedFnName === "open" && rootScArgs[1] ? String(scValToNative(rootScArgs[1])) : undefined;
  const expectedChannelAmount =
    expectedFnName === "open" && rootScArgs[5]
      ? BigInt(scValToNative(rootScArgs[5]))
      : expectedFnName === "top_up" && rootScArgs[0]
        ? BigInt(scValToNative(rootScArgs[0]))
        : undefined;
  const getContractAddr = (args: xdr.InvokeContractArgs): string => {
    const raw = (args as unknown as { contractAddress?: xdr.ScAddress | (() => xdr.ScAddress) })
      .contractAddress;
    const scAddr = typeof raw === "function" ? raw() : raw;
    if (!scAddr) throw new Error("Missing contractAddress on InvokeContractArgs");
    return Address.fromScAddress(scAddr).toString();
  };
  const rootContractAddr = getContractAddr(expectedInvokeArgs);

  let transferCount = 0;
  let ctorCount = 0;
  let deployedChannelAddr: string | undefined;
  let transferTo: string | undefined;

  const inspectSubInvocation = (sub: unknown, depth: number): void => {
    if (depth > 2) {
      throw new Error(
        `Security violation: nested sub-invocation depth exceeded on Smart Account "${expectedFnName}" call.`,
      );
    }
    const subObj = sub as {
      function?: (() => unknown) | unknown;
      subInvocations?: (() => unknown[]) | unknown[];
    };
    const subFn = (typeof subObj?.function === "function" ? subObj.function() : subObj?.function) as {
      type?: string;
      switch?: () => { name?: string };
      contractFn?: xdr.InvokeContractArgs | (() => xdr.InvokeContractArgs);
      value?: () => xdr.InvokeContractArgs;
    } | undefined;
    const subType = subFn?.type ?? subFn?.switch?.()?.name;
    const childArgs =
      subType === "sorobanAuthorizedFunctionTypeContractFn"
        ? typeof subFn?.contractFn === "function"
          ? subFn.contractFn()
          : subFn?.contractFn ?? (typeof subFn?.value === "function" ? subFn.value() : undefined)
        : undefined;
    if (!childArgs) {
      throw new Error(
        `Security violation: non-contract sub-invocation attached to Smart Account "${expectedFnName}" call.`,
      );
    }
    const childFnRaw = (
      childArgs as unknown as { functionName?: Buffer | Uint8Array | string | (() => Buffer | string) }
    ).functionName;
    const childFnVal = typeof childFnRaw === "function" ? childFnRaw() : childFnRaw;
    const childFnName = Buffer.isBuffer(childFnVal) ? childFnVal.toString("utf8") : String(childFnVal ?? "");
    const nestedRaw =
      typeof subObj?.subInvocations === "function" ? subObj.subInvocations() : (subObj?.subInvocations ?? []);
    const nested = Array.isArray(nestedRaw) ? nestedRaw : [];

    if (childFnName === "__constructor" && expectedFnName === "open") {
      ctorCount += 1;
      if (ctorCount > 1) {
        throw new Error(
          "Security violation: multiple __constructor sub-invocations attached to Smart Account Factory::open.",
        );
      }
      deployedChannelAddr = getContractAddr(childArgs);
      for (const n of nested) inspectSubInvocation(n, depth + 1);
      return;
    }
    if (childFnName === "transfer") {
      transferCount += 1;
      if (transferCount > 1) {
        throw new Error(
          `Security violation: multiple transfer sub-invocations (${transferCount}) attached to Smart Account "${expectedFnName}".`,
        );
      }
      if (nested.length > 0) {
        throw new Error(
          "Security violation: Smart Account transfer sub-invocation cannot contain nested sub-invocations.",
        );
      }
      const cArgsRaw = (childArgs as unknown as { args?: xdr.ScVal[] | (() => xdr.ScVal[]) }).args;
      const cScArgs = typeof cArgsRaw === "function" ? cArgsRaw() : (cArgsRaw ?? []);
      if (cScArgs.length !== 3) {
        throw new Error(
          `Security violation: Smart Account transfer sub-invocation must have 3 args (got ${cScArgs.length}).`,
        );
      }
      const childTokenAddr = getContractAddr(childArgs);
      const childFrom = String(scValToNative(cScArgs[0]!));
      const childTo = String(scValToNative(cScArgs[1]!));
      const transferAmt = BigInt(scValToNative(cScArgs[2]!));

      if (expectedTokenAddr && childTokenAddr !== expectedTokenAddr) {
        throw new Error(
          `Security violation: Smart Account transfer token (${childTokenAddr}) does not match Factory::open token (${expectedTokenAddr}).`,
        );
      }
      if (childFrom !== walletContractId) {
        throw new Error("Security violation: sub-invocation transfer source does not match Smart Account.");
      }
      if (expectedFnName === "top_up" && childTo !== rootContractAddr) {
        throw new Error(
          `Security violation: Smart Account top_up transfer recipient (${childTo}) does not match channel (${rootContractAddr}).`,
        );
      }
      transferTo = childTo;
      if (expectedChannelAmount === undefined || transferAmt !== expectedChannelAmount) {
        throw new Error(
          `Security violation: sub-invocation transfer amount (${transferAmt}) does not match "${expectedFnName}" amount (${expectedChannelAmount}).`,
        );
      }
      return;
    }
    throw new Error(
      `Security violation: unexpected sub-invocation "${childFnName}" attached to Smart Account "${expectedFnName}" call.`,
    );
  };

  let walletAuthCount = 0;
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
    walletAuthCount += 1;

    const rootInv = (
      typeof (entry as unknown as { rootInvocation?: () => xdr.SorobanAuthorizedInvocation }).rootInvocation === "function"
        ? (entry as unknown as { rootInvocation: () => xdr.SorobanAuthorizedInvocation }).rootInvocation()
        : (entry as unknown as { rootInvocation: xdr.SorobanAuthorizedInvocation }).rootInvocation
    ) as unknown as {
      function?: (() => unknown) | unknown;
      subInvocations?: (() => unknown[]) | unknown[];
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

    const subInvocationsRaw =
      typeof rootInv?.subInvocations === "function"
        ? rootInv.subInvocations()
        : (rootInv?.subInvocations ?? []);
    const subInvocations = Array.isArray(subInvocationsRaw) ? subInvocationsRaw : [];
    if (!allowChannelChildren) {
      if (subInvocations.length > 0) {
        throw new Error(
          `Security violation: RPC simulation attached ${subInvocations.length} unexpected sub-invocation(s) to Smart Account "${expectedFnName}" call.`,
        );
      }
    } else {
      for (const sub of subInvocations) {
        inspectSubInvocation(sub, 1);
      }
    }
  }
  // Compared at the end, because the node may list the two in any order.
  if (expectedFnName === "open" && deployedChannelAddr && transferTo && transferTo !== deployedChannelAddr) {
    throw new Error(
      `Security violation: Smart Account open transfer recipient (${transferTo}) does not match deployed channel (${deployedChannelAddr}).`,
    );
  }

  // A single contract call requires at most 1 root Smart Account authorization entry.
  if (walletAuthCount > 1) {
    throw new Error(
      `Security violation: RPC simulation returned ${walletAuthCount} Smart Account auth entries for "${expectedFnName}" (expected at most 1).`,
    );
  }
}

export interface TokenBudgetState {
  dailyBudgetUnits: bigint;
  maxTxAmountUnits: bigint;
  spentInWindowUnits: bigint;
  remainingBudgetUnits: bigint;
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
  tokenBudgets?: Record<string, TokenBudgetState>;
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
  const contract = new Contract(contractId);
  const dummy = new Account(SIMULATION_DUMMY_ACCOUNT, "0");
  const tx = new TransactionBuilder(dummy, {
    fee: "100",
    networkPassphrase: net.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await withRpcFallback(net, `simulate:${method}`, (server) =>
    server.simulateTransaction(tx),
  );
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
 * Fetches the on-chain policy and budget state of an Inferenx AgentWallet smart account. A token's budget
 * resets with the first payment after `windowLedgers`, so up to twice of it can go around a reset.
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

  const approvedTokensList = (tokens ?? []).map(String);
  const tokenBudgets: Record<string, TokenBudgetState> = {};
  for (const tok of approvedTokensList) {
    try {
      const tokArg = [nativeToScVal(tok, { type: "address" })];
      const [tDaily, tMax, tSpent, tRem] = await Promise.all([
        simulateWalletGetter<bigint>(net, walletContractId, "token_daily_budget", tokArg),
        simulateWalletGetter<bigint>(net, walletContractId, "token_max_tx_amount", tokArg),
        simulateWalletGetter<bigint>(net, walletContractId, "token_spent_in_window", tokArg),
        simulateWalletGetter<bigint>(net, walletContractId, "token_remaining_budget", tokArg),
      ]);
      tokenBudgets[tok] = {
        dailyBudgetUnits: BigInt(tDaily),
        maxTxAmountUnits: BigInt(tMax),
        spentInWindowUnits: BigInt(tSpent),
        remainingBudgetUnits: BigInt(tRem),
      };
    } catch {
      // Older v1 AgentWallet contracts do not expose per-token budget getters
    }
  }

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
    approvedTokens: approvedTokensList,
    ...(Object.keys(tokenBudgets).length > 0 ? { tokenBudgets } : {}),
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
export async function prepareSignedSmartWalletTransaction(
  params: PrepareSmartWalletTransactionParams,
): Promise<PreparedSmartWalletTransaction> {
  // Restarted as a whole on the fallback, so both simulations see the same ledger state.
  return withRpcFallback(params.net, "prepareSmartWalletTransaction", (server) =>
    prepareSmartWalletTransactionOn(server, params),
  );
}

interface PrepareSmartWalletTransactionParams {
  net: RpcNetworkConfig;
  walletContractId: string;
  signerKeypair: Keypair;
  submitterPublicKey: string;
  operation: ReturnType<Contract["call"]>;
  expirationLedgers?: number;
  fee?: string;
  maxResourceFeeStroops?: bigint;
}

interface PreparedSmartWalletTransaction {
  assembledTx: ReturnType<ReturnType<typeof rpc.assembleTransaction>["build"]>;
  simulation: rpc.Api.SimulateTransactionSuccessResponse;
  validUntilLedgerSeq: number;
}

/** Stands in for a fee payer that the server fills in itself. It exists on no network. */
export const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export async function loadSourceAccount(server: rpc.Server, publicKey: string): Promise<Account> {
  return publicKey === NULL_ACCOUNT ? new Account(publicKey, "0") : server.getAccount(publicKey);
}

async function prepareSmartWalletTransactionOn(
  server: rpc.Server,
  params: PrepareSmartWalletTransactionParams,
): Promise<PreparedSmartWalletTransaction> {
  const account = await loadSourceAccount(server, params.submitterPublicKey);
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

  const maxFee = params.maxResourceFeeStroops ?? DEFAULT_MAX_RESOURCE_FEE_STROOPS;
  if (BigInt(sim1.minResourceFee ?? 0) > maxFee) {
    throw new Error(
      `Security block: RPC quoted excessive pre-simulation resource fee (${sim1.minResourceFee} stroops > max ${maxFee.toString()} stroops).`,
    );
  }

  const latestLedger = sim1.latestLedger;
  const validUntilLedgerSeq = latestLedger + (params.expirationLedgers ?? 60);
  const rawAuthEntries = sim1.result?.auth ?? [];
  const hostFunction = extractInvokeHostFunction(params.operation);

  // Strictly verify RPC-returned auth entries and subInvocations before signing.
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

  const freshAccount = await loadSourceAccount(server, params.submitterPublicKey);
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

  // Re-verify sim2 auth entries and resource fee ceiling before assembling & signing outer tx.
  if (BigInt(sim2.minResourceFee ?? 0) > maxFee) {
    throw new Error(
      `Security block: RPC quoted excessive sim2 resource fee (${sim2.minResourceFee} stroops > max ${maxFee.toString()} stroops).`,
    );
  }
  if (sim2.result?.auth && sim2.result.auth.length > 0) {
    verifySmartWalletSimulationAuth(sim2.result.auth, params.walletContractId, hostFunction);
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
    sendRes = await withRpcFallback(params.net, "sendTransaction", (server) =>
      server.sendTransaction(assembledTx),
    );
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
    const { hash } = sendRes;
    const status = await withRpcFallback(params.net, "getTransaction", (server) =>
      server.getTransaction(hash),
    );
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
    | { type: "set_token_budget"; token: string; dailyBudgetUnits: bigint; maxTxAmountUnits: bigint }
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
    case "set_token_budget":
      op = wallet.call(
        "set_token_budget",
        nativeToScVal(params.action.token, { type: "address" }),
        nativeToScVal(params.action.dailyBudgetUnits, { type: "i128" }),
        nativeToScVal(params.action.maxTxAmountUnits, { type: "i128" }),
      );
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
