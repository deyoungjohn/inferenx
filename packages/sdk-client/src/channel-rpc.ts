import { randomBytes } from "node:crypto";
import {
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  buildCommitmentPayload,
  type L1Network,
} from "@inferenx/shared";
import {
  Account,
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

/** Default client-side ceiling on RPC-quoted Soroban resource fee (5.0 XLM = 50_000_000 stroops). */
export const DEFAULT_MAX_RESOURCE_FEE_STROOPS = 50_000_000n;

function extractInvokeArgsFromHostFunction(hf: xdr.HostFunction): xdr.InvokeContractArgs {
  const hfAny = hf as unknown as {
    invokeContract?: xdr.InvokeContractArgs | (() => xdr.InvokeContractArgs);
    value?: () => xdr.InvokeContractArgs;
  };
  const args =
    typeof hfAny.invokeContract === "function"
      ? hfAny.invokeContract()
      : hfAny.invokeContract ?? (typeof hfAny.value === "function" ? hfAny.value() : undefined);
  if (!args) {
    throw new Error("Expected invokeContract host function for authorization check.");
  }
  return args;
}

function extractInvocationFunctionArgs(inv: unknown): {
  fnType: string;
  contractFn?: xdr.InvokeContractArgs;
  subInvocations: unknown[];
} {
  const invObj = inv as {
    function?: (() => unknown) | unknown;
    subInvocations?: (() => unknown[]) | unknown[];
  };
  const authFn = (typeof invObj?.function === "function" ? invObj.function() : invObj?.function) as
    | {
        type?: string;
        switch?: () => { name?: string };
        contractFn?: xdr.InvokeContractArgs | (() => xdr.InvokeContractArgs);
        value?: () => xdr.InvokeContractArgs;
      }
    | undefined;
  const fnType = authFn?.type ?? authFn?.switch?.()?.name ?? "";
  const contractFn =
    fnType === "sorobanAuthorizedFunctionTypeContractFn"
      ? typeof authFn?.contractFn === "function"
        ? authFn.contractFn()
        : authFn?.contractFn ?? (typeof authFn?.value === "function" ? authFn.value() : undefined)
      : undefined;
  const subsRaw =
    typeof invObj?.subInvocations === "function" ? invObj.subInvocations() : (invObj?.subInvocations ?? []);
  return {
    fnType,
    contractFn,
    subInvocations: Array.isArray(subsRaw) ? subsRaw : [],
  };
}

function decodeFnName(args: xdr.InvokeContractArgs): string {
  const raw = (args as unknown as { functionName?: Buffer | Uint8Array | string | (() => Buffer | string) })
    .functionName;
  const val = typeof raw === "function" ? raw() : raw;
  return Buffer.isBuffer(val) ? val.toString("utf8") : String(val ?? "");
}

function extractInvokeContractAddress(args: xdr.InvokeContractArgs): string {
  const raw = (args as unknown as { contractAddress?: xdr.ScAddress | (() => xdr.ScAddress) })
    .contractAddress;
  const scAddr = typeof raw === "function" ? raw() : raw;
  if (!scAddr) {
    throw new Error("Missing contractAddress on InvokeContractArgs");
  }
  return Address.fromScAddress(scAddr).toString();
}

function verifyAllowedChannelSubInvocations(
  rootFnName: string,
  rootArgs: xdr.InvokeContractArgs,
  subInvocations: unknown[],
): void {
  const allowChildren = rootFnName === "open" || rootFnName === "top_up";
  if (!allowChildren) {
    if (subInvocations.length > 0) {
      throw new Error(
        `Security violation: RPC simulation attached ${subInvocations.length} unexpected sub-invocation(s) to "${rootFnName}".`,
      );
    }
    return;
  }

  const expectedArgsList = (rootArgs as unknown as { args?: xdr.ScVal[] | (() => xdr.ScVal[]) }).args;
  const rootScArgs = typeof expectedArgsList === "function" ? expectedArgsList() : (expectedArgsList ?? []);
  // Factory::open(salt, token, from, commitment_key, to, amount, wait)
  // Channel::top_up(amount)
  const expectedTokenAddr =
    rootFnName === "open" && rootScArgs[1] ? String(scValToNative(rootScArgs[1])) : undefined;
  const expectedFromAddr =
    rootFnName === "open" && rootScArgs[2] ? String(scValToNative(rootScArgs[2])) : undefined;
  const expectedAmount =
    rootFnName === "open" && rootScArgs[5]
      ? BigInt(scValToNative(rootScArgs[5]))
      : rootFnName === "top_up" && rootScArgs[0]
        ? BigInt(scValToNative(rootScArgs[0]))
        : undefined;
  const rootContractAddr = extractInvokeContractAddress(rootArgs);

  let transferCount = 0;
  let ctorCount = 0;
  let deployedChannelAddr: string | undefined;

  const inspectSub = (sub: unknown, depth: number): void => {
    if (depth > 2) {
      throw new Error(`Security violation: nested sub-invocation depth exceeded for "${rootFnName}".`);
    }
    const { contractFn, subInvocations: nested } = extractInvocationFunctionArgs(sub);
    if (!contractFn) {
      throw new Error(`Security violation: non-contract sub-invocation attached to "${rootFnName}".`);
    }
    const childName = decodeFnName(contractFn);
    if (childName === "__constructor" && rootFnName === "open") {
      ctorCount += 1;
      if (ctorCount > 1) {
        throw new Error("Security violation: multiple __constructor sub-invocations attached to Factory::open.");
      }
      deployedChannelAddr = extractInvokeContractAddress(contractFn);
      for (const n of nested) inspectSub(n, depth + 1);
      return;
    }
    if (childName === "transfer") {
      transferCount += 1;
      if (transferCount > 1) {
        throw new Error(
          `Security violation: multiple transfer sub-invocations (${transferCount}) attached to "${rootFnName}".`,
        );
      }
      if (nested.length > 0) {
        throw new Error("Security violation: token::transfer sub-invocation cannot contain nested sub-invocations.");
      }
      const childArgsRaw = (contractFn as unknown as { args?: xdr.ScVal[] | (() => xdr.ScVal[]) }).args;
      const childScArgs = typeof childArgsRaw === "function" ? childArgsRaw() : (childArgsRaw ?? []);
      if (childScArgs.length !== 3) {
        throw new Error(
          `Security violation: token::transfer sub-invocation must have exactly 3 args (got ${childScArgs.length}).`,
        );
      }
      const childTokenAddr = extractInvokeContractAddress(contractFn);
      const childFrom = String(scValToNative(childScArgs[0]!));
      const childTo = String(scValToNative(childScArgs[1]!));
      const transferAmt = BigInt(scValToNative(childScArgs[2]!));

      if (expectedTokenAddr && childTokenAddr !== expectedTokenAddr) {
        throw new Error(
          `Security violation: sub-invocation transfer token (${childTokenAddr}) does not match Factory::open token (${expectedTokenAddr}).`,
        );
      }
      if (expectedFromAddr && childFrom !== expectedFromAddr) {
        throw new Error(
          `Security violation: sub-invocation transfer source (${childFrom}) does not match Factory::open funder (${expectedFromAddr}).`,
        );
      }
      if (rootFnName === "top_up" && childTo !== rootContractAddr) {
        throw new Error(
          `Security violation: top_up transfer recipient (${childTo}) does not match channel contract (${rootContractAddr}).`,
        );
      }
      if (rootFnName === "open" && deployedChannelAddr && childTo !== deployedChannelAddr) {
        throw new Error(
          `Security violation: open transfer recipient (${childTo}) does not match deployed channel (${deployedChannelAddr}).`,
        );
      }
      if (expectedAmount === undefined || transferAmt !== expectedAmount) {
        throw new Error(
          `Security violation: sub-invocation transfer amount (${transferAmt}) does not match "${rootFnName}" amount (${expectedAmount}).`,
        );
      }
      return;
    }
    throw new Error(
      `Security violation: unexpected sub-invocation "${childName}" attached to "${rootFnName}".`,
    );
  };

  for (const sub of subInvocations) {
    inspectSub(sub, 1);
  }
}

/**
 * R2-HIGH-2 defense: strictly verifies RPC-returned `sim.result.auth` entries and `minResourceFee`
 * before signing any EOA Soroban contract call in `submitContractOperation()` or `buildSignedOpenChannelTx()`.
 */
export function verifyEoaSimulationAuthAndFee(params: {
  rawAuthEntries: ReadonlyArray<xdr.SorobanAuthorizationEntry>;
  expectedHostFunction: xdr.HostFunction;
  minResourceFee?: string | number | bigint;
  maxResourceFeeStroops?: bigint;
}): void {
  const maxFee = params.maxResourceFeeStroops ?? DEFAULT_MAX_RESOURCE_FEE_STROOPS;
  const quotedFee = BigInt(params.minResourceFee ?? 0);
  if (quotedFee > maxFee) {
    throw new Error(
      `Security block: RPC quoted excessive Soroban resource fee (${quotedFee.toString()} stroops > max ${maxFee.toString()} stroops).`,
    );
  }

  const expectedArgs = extractInvokeArgsFromHostFunction(params.expectedHostFunction);
  const expectedXdrB64 = expectedArgs.toXDR("base64");
  const fnName = decodeFnName(expectedArgs);

  if (fnName === "create_wallet") {
    if (params.rawAuthEntries.length > 0) {
      throw new Error(
        `Security violation: create_wallet requires 0 authorization entries, but RPC returned ${params.rawAuthEntries.length}.`,
      );
    }
    return;
  }

  if (params.rawAuthEntries.length > 1) {
    throw new Error(
      `Security violation: RPC simulation returned ${params.rawAuthEntries.length} authorization entries (expected at most 1 for "${fnName}").`,
    );
  }

  for (const entry of params.rawAuthEntries) {
    const rootInv =
      typeof (entry as unknown as { rootInvocation?: () => unknown }).rootInvocation === "function"
        ? (entry as unknown as { rootInvocation: () => unknown }).rootInvocation()
        : (entry as unknown as { rootInvocation: unknown }).rootInvocation;
    const { contractFn, subInvocations } = extractInvocationFunctionArgs(rootInv);
    if (!contractFn || contractFn.toXDR("base64") !== expectedXdrB64) {
      throw new Error(
        `Security violation: RPC simulation returned an authorization entry that does not match "${fnName}".`,
      );
    }
    verifyAllowedChannelSubInvocations(fnName, expectedArgs, subInvocations);
  }
}

export interface RpcFallbackEvent {
  operation: string;
  primaryUrl: string;
  fallbackUrl: string;
  reason: string;
}

export interface TrustlineCreatedEvent {
  assetCode: string;
  assetIssuer: string;
  txHash: string;
  explorerUrl: string;
}

export interface RpcNetworkConfig {
  network: L1Network;
  rpcUrl: string;
  fallbackRpcUrl?: string;
  horizonUrl?: string;
  networkPassphrase: string;
  onRpcFallback?: (event: RpcFallbackEvent) => void;
  onTrustlineCreated?: (event: TrustlineCreatedEvent) => void;
}

/**
 * Checks whether `funderKeypair` already has a classic Stellar trustline for
 * `(assetCode, assetIssuer)` and automatically submits `Operation.changeTrust`
 * if missing. No-ops for native XLM (`NATIVE` / empty issuer).
 */
export async function ensureAssetTrustline(params: {
  net: RpcNetworkConfig;
  funderKeypair: Keypair;
  assetCode?: string;
  assetIssuer?: string;
}): Promise<{ created: boolean; txHash?: string; explorerUrl?: string }> {
  const rawCode = params.assetCode?.trim();
  const code = rawCode?.toUpperCase() === "USDE" ? "USDE" : rawCode;
  const issuer = params.assetIssuer?.trim();
  if (!code || !issuer || code.toUpperCase() === "NATIVE" || code.toUpperCase() === "XLM") {
    return { created: false };
  }

  const horizonUrl = (
    params.net.horizonUrl ??
    (params.net.network === "mainnet"
      ? "https://horizon.stellar.org"
      : "https://horizon-testnet.stellar.org")
  ).replace(/\/+$/, "");

  try {
    const res = await fetch(
      `${horizonUrl}/accounts/${encodeURIComponent(params.funderKeypair.publicKey())}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (res.ok) {
      const data = (await res.json()) as {
        balances?: Array<{ asset_code?: string; asset_issuer?: string }>;
      };
      const hasTrustline = (data.balances ?? []).some(
        (b) => b.asset_code === code && b.asset_issuer === issuer,
      );
      if (hasTrustline) {
        return { created: false };
      }
    }
  } catch {
    // If Horizon check fails transiently, skip auto-trustline rather than blocking open
    return { created: false };
  }

  const asset = new Asset(code, issuer);
  const tx = await withRpcFallback(params.net, "changeTrust:getAccount", async (server) => {
    const account = await server.getAccount(params.funderKeypair.publicKey());
    return new TransactionBuilder(account, {
      fee: params.net.network === "mainnet" ? "100000" : "10000",
      networkPassphrase: params.net.networkPassphrase,
    })
      .addOperation(Operation.changeTrust({ asset }))
      .setTimeout(60)
      .build();
  });
  tx.sign(params.funderKeypair);

  const sendRes = await withRpcFallback(params.net, "changeTrust:sendTransaction", async (server) => {
    const res = await server.sendTransaction(tx);
    if (res.status === "TRY_AGAIN_LATER") {
      throw new Error(`changeTrust sendTransaction failed (TRY_AGAIN_LATER): ${JSON.stringify(res)}`);
    }
    return res;
  });
  if (sendRes.status === "ERROR" || sendRes.status === "TRY_AGAIN_LATER") {
    throw new Error(`Auto changeTrust(${code}) failed (${sendRes.status}): ${JSON.stringify(sendRes)}`);
  }

  for (let i = 0; i < 40; i += 1) {
    const status = await withRpcFallback(params.net, "changeTrust:getTransaction", (server) =>
      server.getTransaction(sendRes.hash),
    );
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      const explorerUrl = getL1ExpertTxUrl(params.net.network, sendRes.hash);
      params.net.onTrustlineCreated?.({
        assetCode: code,
        assetIssuer: issuer,
        txHash: sendRes.hash,
        explorerUrl,
      });
      return { created: true, txHash: sendRes.hash, explorerUrl };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Auto changeTrust(${code}) failed on-chain: ${sendRes.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for auto changeTrust(${code}) tx ${sendRes.hash}`);
}

export function isTransientRpcError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("500") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("bad gateway") ||
    msg.includes("service unavailable") ||
    msg.includes("gateway timeout") ||
    msg.includes("rpc_unavailable") ||
    msg.includes("try_again_later") ||
    msg.includes("fetch failed") ||
    msg.includes("network error") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("enotfound") ||
    msg.includes("socket hang up") ||
    msg.includes("timeout")
  );
}

const RPC_ROUNDS = 3;

/** A public RPC node can be out of sync and briefly not know an account that exists. */
function isAccountNotFound(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith("Account not found");
}

/** The Stellar SDK throws JSON-RPC errors as plain `{ code, message }` objects. Makes a real Error of them. */
function toRpcError(err: unknown): unknown {
  if (err instanceof Error || typeof err !== "object" || err === null || !("message" in err)) return err;
  const { code, message } = err as { code?: unknown; message: unknown };
  return Object.assign(new Error(`Stellar RPC error${code === undefined ? "" : ` ${String(code)}`}: ${String(message)}`), { code });
}

/** JSON-RPC codes for a fault of the server (-32603, -32000 to -32099), and not of the request. */
function isRpcServerError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "number" && (code === -32603 || (code <= -32000 && code >= -32099));
}

/** Plain HTTP is allowed only on this computer, where a gateway of your own may run. */
function rpcServer(url: string): rpc.Server {
  const { protocol, hostname } = new URL(url);
  return new rpc.Server(url, { allowHttp: protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(hostname) });
}

/**
 * Runs `fn` against the configured RPC, then once against the fallback if the first one let us down.
 * If both fail, it waits and starts over, twice. A signed transaction that is sent again is
 * the same transaction, so nothing can happen twice.
 */
export async function withRpcFallback<T>(
  net: RpcNetworkConfig,
  operation: string,
  fn: (server: rpc.Server) => Promise<T>,
): Promise<T> {
  const fallbackUrl = net.fallbackRpcUrl?.trim();
  for (let round = 1; ; round += 1) {
    let problem: unknown;
    try {
      return await fn(rpcServer(net.rpcUrl));
    } catch (thrown) {
      problem = toRpcError(thrown);
    }
    const busy = isTransientRpcError(problem) || isRpcServerError(problem);
    if (!busy && !isAccountNotFound(problem)) throw problem;
    if (fallbackUrl && fallbackUrl !== net.rpcUrl) {
      net.onRpcFallback?.({
        operation,
        primaryUrl: net.rpcUrl,
        fallbackUrl,
        reason: problem instanceof Error ? problem.message : String(problem),
      });
      try {
        return await fn(rpcServer(fallbackUrl));
      } catch (thrown) {
        // A gateway without an RPC of its own has no fallback, so the first problem says more.
        const second = toRpcError(thrown);
        const absent = /404|not found/i.test(second instanceof Error ? second.message : String(second)) && !isAccountNotFound(second);
        if (!absent) problem = second;
        // This node did answer, and the answer is no.
        if (!absent && !isTransientRpcError(second) && !isRpcServerError(second) && !isAccountNotFound(second)) throw second;
      }
    }
    // An unknown account gets one more round: a node that is behind usually catches up in that time.
    if (round >= (busy ? RPC_ROUNDS : 2)) {
      if (!busy) throw problem;
      throw new Error(`Stellar RPC is unavailable: ${problem instanceof Error ? problem.message : String(problem)}`, { cause: problem });
    }
    await new Promise((r) => setTimeout(r, 1_500 * round));
  }
}

export function getL1ExpertTxUrl(network: L1Network, txHash: string): string {
  const seg = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${seg}/tx/${txHash}`;
}

export function getL1ExpertContractUrl(network: L1Network, contractId: string): string {
  const seg = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${seg}/contract/${contractId}`;
}


const MAX_PREPARED_TX_FEE_STROOPS = 5_000_000n; // 0.50 XLM hard cap against malicious RPC fee inflation

/**
 * Verifies a transaction returned by `server.prepareTransaction()` before signing:
 * - Caps total fee (`<= MAX_PREPARED_TX_FEE_STROOPS`) to block RPC resource-fee inflation
 * - Ensures at most 1 operation and, when `allowedContracts` is provided, every Soroban
 *   auth invocation targets only an expected contract ID (blocking injected unauthorized calls).
 */
interface AuthInvocationLike {
  function?: unknown;
  fn?: unknown;
  subInvocations?: unknown;
}

interface AuthFunctionLike {
  type?: string;
  switch?: () => { name?: string };
  contractFn?: unknown;
}

export interface PreparedTxTransferPolicy {
  /** Maximum total SEP-41 transfer amount (in base units) permitted across auth sub-invocations. */
  maxAmountUnits: bigint;
  /** Maximum number of SEP-41 `transfer` sub-invocations permitted (default 1). */
  maxTransferCount?: number;
}

const DISALLOWED_TOKEN_AUTH_FNS = new Set(["approve", "transfer_from", "burn", "burn_from"]);

function unwrapField<T>(val: T | (() => T)): T {
  return typeof val === "function" ? (val as () => T)() : val;
}

function decodeXdrSymbol(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw).toString("utf8");
  return String(raw ?? "");
}

function assertAllowedAuthInvocation(
  invocation: unknown,
  allowedContracts: Set<string>,
  transferPolicy: PreparedTxTransferPolicy | undefined,
  transferState: { count: number; totalUnits: bigint; ctorCount: number },
  depth = 0,
  parentFnName?: string,
): void {
  if (depth > 8) {
    throw new Error("Prepared transaction Soroban auth invocation tree exceeds max nesting depth.");
  }
  if (!invocation || typeof invocation !== "object") {
    throw new Error("Prepared transaction contains malformed Soroban auth invocation.");
  }
  const invObj = invocation as AuthInvocationLike;
  const rawFn = invObj.function !== undefined ? unwrapField(invObj.function) : unwrapField(invObj.fn);
  if (!rawFn || typeof rawFn !== "object") {
    throw new Error("Prepared transaction Soroban auth invocation is missing function descriptor.");
  }
  const fnObj = rawFn as AuthFunctionLike;
  const fnType = fnObj.type ?? fnObj.switch?.()?.name;
  if (fnType !== "sorobanAuthorizedFunctionTypeContractFn") {
    throw new Error(
      `Prepared transaction contains unauthorized Soroban auth function type (${String(fnType ?? "unknown")}).`,
    );
  }
  const rawContractFn = unwrapField(fnObj.contractFn);
  if (!rawContractFn || typeof rawContractFn !== "object") {
    throw new Error("Prepared transaction Soroban auth contractFn payload is missing.");
  }
  const contractFnObj = rawContractFn as {
    contractAddress?: unknown;
    functionName?: unknown;
    args?: unknown;
  };
  const rawAddr = unwrapField(contractFnObj.contractAddress);
  if (!rawAddr) {
    throw new Error("Prepared transaction Soroban auth contractAddress is missing.");
  }
  const contractId = Address.fromScAddress(
    rawAddr as Parameters<typeof Address.fromScAddress>[0],
  ).toString();
  const fnName = decodeXdrSymbol(unwrapField(contractFnObj.functionName));
  const isFactoryDeployedCtor =
    depth === 1 && parentFnName === "open" && fnName === "__constructor";

  if (isFactoryDeployedCtor) {
    transferState.ctorCount += 1;
    if (transferState.ctorCount > 1) {
      throw new Error(
        "Prepared transaction authorizes multiple __constructor sub-invocations under Factory::open.",
      );
    }
  } else if (!allowedContracts.has(contractId)) {
    throw new Error(
      `Prepared transaction authorizes unexpected contract ${contractId} (allowed: ${Array.from(allowedContracts).join(", ")}).`,
    );
  }

  if (transferPolicy) {
    if (DISALLOWED_TOKEN_AUTH_FNS.has(fnName)) {
      throw new Error(
        `Prepared transaction authorizes disallowed token function "${fnName}" on ${contractId}.`,
      );
    }
    if (fnName === "transfer") {
      transferState.count += 1;
      const maxCount = transferPolicy.maxTransferCount ?? 1;
      if (transferState.count > maxCount) {
        throw new Error(
          `Prepared transaction authorizes too many token transfer calls (${transferState.count} > ${maxCount}).`,
        );
      }
      const rawArgs = unwrapField(contractFnObj.args);
      if (!Array.isArray(rawArgs) || rawArgs.length !== 3) {
        throw new Error(
          `Prepared transaction transfer auth has unexpected argument count (${Array.isArray(rawArgs) ? rawArgs.length : "none"}; expected 3).`,
        );
      }
      const amountUnits = BigInt(
        scValToNative(rawArgs[2] as Parameters<typeof scValToNative>[0]),
      );
      if (amountUnits <= 0n) {
        throw new Error(
          `Prepared transaction transfer auth has non-positive amount (${amountUnits.toString()}).`,
        );
      }
      transferState.totalUnits += amountUnits;
      if (transferState.totalUnits > transferPolicy.maxAmountUnits) {
        throw new Error(
          `Prepared transaction transfer auth amount (${transferState.totalUnits.toString()} units) exceeds cap (${transferPolicy.maxAmountUnits.toString()} units).`,
        );
      }
    }
  }

  const rawSubs = unwrapField(invObj.subInvocations);
  if (Array.isArray(rawSubs)) {
    for (const sub of rawSubs) {
      assertAllowedAuthInvocation(
        sub,
        allowedContracts,
        transferPolicy,
        transferState,
        depth + 1,
        fnName,
      );
    }
  }
}

export function verifyPreparedTransactionBeforeSign(
  prepared: ReturnType<TransactionBuilder["build"]>,
  allowedContracts?: Set<string>,
  transferPolicy?: PreparedTxTransferPolicy,
): void {
  const feeStroops = BigInt(prepared.fee);
  if (feeStroops > MAX_PREPARED_TX_FEE_STROOPS) {
    throw new Error(
      `Prepared transaction fee (${feeStroops.toString()} stroops) exceeds safety cap (${MAX_PREPARED_TX_FEE_STROOPS.toString()} stroops).`,
    );
  }
  if (prepared.operations.length !== 1) {
    throw new Error(
      `Prepared transaction has unexpected operation count (${prepared.operations.length}); expected 1.`,
    );
  }
  if (allowedContracts && allowedContracts.size > 0) {
    const envelope = prepared.toEnvelope();
    const xdrOps =
      envelope.type === "envelopeTypeTx"
        ? envelope.v1.tx.operations
        : envelope.type === "envelopeTypeTxV0"
          ? envelope.v0.tx.operations
          : [];
    if (xdrOps.length !== 1) {
      throw new Error(
        `Prepared transaction envelope has unexpected operation count (${xdrOps.length}); expected 1.`,
      );
    }
    const opBody = xdrOps[0]!.body;
    if (opBody.type !== "invokeHostFunction") {
      throw new Error(
        `Prepared transaction has unexpected operation type (${opBody.type}); expected invokeHostFunction.`,
      );
    }
    const hostFn = opBody.invokeHostFunctionOp.hostFunction;
    if (hostFn.type !== "hostFunctionTypeInvokeContract") {
      throw new Error(
        `Prepared transaction hostFunction type (${hostFn.type}) is not hostFunctionTypeInvokeContract.`,
      );
    }
    const targetContractId = Address.fromScAddress(hostFn.invokeContract.contractAddress).toString();
    if (!allowedContracts.has(targetContractId)) {
      throw new Error(
        `Prepared transaction invokes unexpected contract ${targetContractId} (allowed: ${Array.from(allowedContracts).join(", ")}).`,
      );
    }
    const authEntries = opBody.invokeHostFunctionOp.auth ?? [];
    if (authEntries.length > 4) {
      throw new Error(
        `Prepared transaction contains excessive Soroban auth entries (${authEntries.length}).`,
      );
    }
    const transferState = { count: 0, totalUnits: 0n, ctorCount: 0 };
    for (const entry of authEntries) {
      const root = unwrapField((entry as { rootInvocation?: unknown }).rootInvocation);
      assertAllowedAuthInvocation(root, allowedContracts, transferPolicy, transferState, 0);
    }
  }
}

export async function submitContractOperation(
  net: RpcNetworkConfig,
  signer: Keypair,
  operation: ReturnType<Contract["call"]>,
  allowedContracts?: Set<string>,
  transferPolicy?: PreparedTxTransferPolicy,
  maxResourceFeeStroops: bigint = DEFAULT_MAX_RESOURCE_FEE_STROOPS,
): Promise<{ txHash: string; explorerUrl: string; returnValue?: unknown }> {
  const hostFunction = (
    operation as unknown as { body?: { invokeHostFunctionOp?: { hostFunction: xdr.HostFunction } } }
  ).body?.invokeHostFunctionOp?.hostFunction;
  if (!hostFunction) {
    throw new Error("Expected an invokeHostFunction operation in submitContractOperation()");
  }

  let sendRes: rpc.Api.SendTransactionResponse | undefined;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const prepared = await withRpcFallback(net, "simulateAndAssemble", async (server) => {
      const account = await server.getAccount(signer.publicKey());
      const rawTx = new TransactionBuilder(account, {
        fee: net.network === "mainnet" ? "100000" : "10000",
        networkPassphrase: net.networkPassphrase,
      })
        .addOperation(operation)
        .setTimeout(60)
        .build();
      const sim = await server.simulateTransaction(rawTx);
      if (rpc.Api.isSimulationError(sim)) {
        throw new Error(`Contract simulation failed: ${sim.error}`);
      }
      verifyEoaSimulationAuthAndFee({
        rawAuthEntries: sim.result?.auth ?? [],
        expectedHostFunction: hostFunction,
        minResourceFee: sim.minResourceFee,
        maxResourceFeeStroops,
      });
      return rpc.assembleTransaction(rawTx, sim).build();
    });

    verifyPreparedTransactionBeforeSign(prepared, allowedContracts, transferPolicy);
    prepared.sign(signer);
    sendRes = await withRpcFallback(net, "sendTransaction", async (server) => {
      const res = await server.sendTransaction(prepared);
      if (res.status === "TRY_AGAIN_LATER") {
        throw new Error(`Contract sendTransaction failed (TRY_AGAIN_LATER): ${JSON.stringify(res)}`);
      }
      return res;
    });
    if (sendRes.status !== "ERROR" && sendRes.status !== "TRY_AGAIN_LATER") {
      break;
    }
    const serialized = JSON.stringify(sendRes);
    const isSeqLag = serialized.includes("tx_bad_seq") || sendRes.status === "TRY_AGAIN_LATER";
    if (!isSeqLag || attempt === 4) {
      throw new Error(`Contract sendTransaction failed (${sendRes.status}): ${serialized}`);
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  if (!sendRes) {
    throw new Error("Contract sendTransaction did not return a response");
  }

  for (let i = 0; i < 40; i += 1) {
    const status = await withRpcFallback(net, "getTransaction", (server) => server.getTransaction(sendRes.hash));
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        txHash: sendRes.hash,
        explorerUrl: getL1ExpertTxUrl(net.network, sendRes.hash),
        returnValue: status.returnValue ? scValToNative(status.returnValue) : undefined,
      };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Contract transaction failed on-chain: ${sendRes.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for Contract tx ${sendRes.hash}`);
}

/**
 * Opens a new one-way-channel via FactoryContract::open:
 * open(salt: BytesN<32>, token: Address, from: Address, commitment_key: BytesN<32>, to: Address, amount: i128, refund_waiting_period: u32) -> Address
 */
/**
 * Prepares and signs a Factory::open inner transaction without submitting it,
 * ready to be wrapped in a Stellar FeeBumpTransaction by POST /v1/channels/sponsor-open
 * so an agent with 0 spendable XLM can open a stablecoin payment channel.
 */
export async function buildSignedOpenChannelTx(params: {
  net: RpcNetworkConfig;
  factoryContractId: string;
  assetContractId: string;
  funderKeypair: Keypair;
  commitmentKeypair: Keypair;
  recipientPublicKey: string;
  initialDepositUnits: bigint;
  refundWaitingPeriodLedgers: number;
  salt?: Buffer;
}): Promise<{ txXdr: string; salt: Buffer }> {
  const factory = new Contract(params.factoryContractId);
  const salt = params.salt ?? randomBytes(32);
  const operation = factory.call(
    "open",
    nativeToScVal(salt, { type: "bytes" }),
    nativeToScVal(params.assetContractId, { type: "address" }),
    nativeToScVal(params.funderKeypair.publicKey(), { type: "address" }),
    nativeToScVal(params.commitmentKeypair.rawPublicKey(), { type: "bytes" }),
    nativeToScVal(params.recipientPublicKey, { type: "address" }),
    nativeToScVal(params.initialDepositUnits, { type: "i128" }),
    nativeToScVal(params.refundWaitingPeriodLedgers, { type: "u32" }),
  );

  const hostFunction = (
    operation as unknown as { body?: { invokeHostFunctionOp?: { hostFunction: xdr.HostFunction } } }
  ).body?.invokeHostFunctionOp?.hostFunction;
  if (!hostFunction) {
    throw new Error("Expected an invokeHostFunction operation in buildSignedOpenChannelTx()");
  }

  const prepared = await withRpcFallback(params.net, "sponsorOpen:simulateTransaction", async (server) => {
    const account = await server.getAccount(params.funderKeypair.publicKey());
    const rawTx = new TransactionBuilder(account, {
      fee: "0",
      networkPassphrase: params.net.networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(60)
      .build();
    const sim = await server.simulateTransaction(rawTx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Sponsored open simulation failed: ${sim.error}`);
    }
    verifyEoaSimulationAuthAndFee({
      rawAuthEntries: sim.result?.auth ?? [],
      expectedHostFunction: hostFunction,
      minResourceFee: sim.minResourceFee,
    });
    return rpc.assembleTransaction(rawTx, sim).build();
  });

  verifyPreparedTransactionBeforeSign(prepared, new Set([params.factoryContractId, params.assetContractId]), { maxAmountUnits: params.initialDepositUnits, maxTransferCount: 1 });
  prepared.sign(params.funderKeypair);
  return { txXdr: prepared.toXDR(), salt };
}

export async function openChannelOnChain(params: {
  net: RpcNetworkConfig;
  factoryContractId: string;
  assetContractId: string;
  assetCode?: string;
  assetIssuer?: string;
  funderKeypair: Keypair;
  commitmentKeypair: Keypair;
  recipientPublicKey: string;
  initialDepositUnits: bigint;
  refundWaitingPeriodLedgers: number;
  salt?: Buffer;
}): Promise<{ channelId: string; contractUrl: string; txHash: string; explorerUrl: string }> {
  await ensureAssetTrustline({
    net: params.net,
    funderKeypair: params.funderKeypair,
    assetCode: params.assetCode,
    assetIssuer: params.assetIssuer,
  });

  const factory = new Contract(params.factoryContractId);
  const salt = params.salt ?? randomBytes(32);

  const res = await submitContractOperation(
    params.net,
    params.funderKeypair,
    factory.call(
      "open",
      nativeToScVal(salt, { type: "bytes" }),
      nativeToScVal(params.assetContractId, { type: "address" }),
      nativeToScVal(params.funderKeypair.publicKey(), { type: "address" }),
      nativeToScVal(params.commitmentKeypair.rawPublicKey(), { type: "bytes" }),
      nativeToScVal(params.recipientPublicKey, { type: "address" }),
      nativeToScVal(params.initialDepositUnits, { type: "i128" }),
      nativeToScVal(params.refundWaitingPeriodLedgers, { type: "u32" }),
    ),
    new Set([params.factoryContractId, params.assetContractId]),
    { maxAmountUnits: params.initialDepositUnits, maxTransferCount: 1 },
  );

  const channelId = String(res.returnValue);
  return {
    channelId,
    contractUrl: getL1ExpertContractUrl(params.net.network, channelId),
    txHash: res.txHash,
    explorerUrl: res.explorerUrl,
  };
}

export async function topUpChannelOnChain(params: {
  net: RpcNetworkConfig;
  channelId: string;
  funderKeypair: Keypair;
  amountUnits: bigint;
  assetContractId?: string;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const knownAssets = params.net.network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
  const allowedContracts = new Set<string>([
    params.channelId,
    ...(params.assetContractId
      ? [params.assetContractId]
      : knownAssets.map((a) => a.contractId)),
  ]);
  const res = await submitContractOperation(
    params.net,
    params.funderKeypair,
    ch.call("top_up", nativeToScVal(params.amountUnits, { type: "i128" })),
    allowedContracts,
    { maxAmountUnits: params.amountUnits, maxTransferCount: 1 },
  );
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

export async function closeStartOnChain(params: {
  net: RpcNetworkConfig;
  channelId: string;
  funderKeypair: Keypair;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitContractOperation(
    params.net,
    params.funderKeypair,
    ch.call("close_start"),
    new Set([params.channelId]),
    { maxAmountUnits: 0n, maxTransferCount: 0 },
  );
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

export async function refundChannelOnChain(params: {
  net: RpcNetworkConfig;
  channelId: string;
  funderKeypair: Keypair;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const ch = new Contract(params.channelId);
  const res = await submitContractOperation(
    params.net,
    params.funderKeypair,
    ch.call("refund"),
    new Set([params.channelId]),
    { maxAmountUnits: 0n, maxTransferCount: 0 },
  );
  return { txHash: res.txHash, explorerUrl: res.explorerUrl };
}

/**
 * Signs the payload of Channel::prepare_commitment(amount) with the ed25519 commitmentKeypair.
 * The payload is built locally, so no RPC endpoint can slow signing down or choose what is signed.
 */
export async function signChannelCommitment(params: {
  net: Pick<RpcNetworkConfig, "networkPassphrase">;
  channelId: string;
  cumulativeAmountUnits: bigint;
  commitmentKeypair: Keypair;
}): Promise<string> {
  const payload = buildCommitmentPayload({
    channelId: params.channelId,
    cumulativeAmountUnits: params.cumulativeAmountUnits,
    networkPassphrase: params.net.networkPassphrase,
  });
  return Buffer.from(params.commitmentKeypair.sign(Buffer.from(payload))).toString("hex");
}
