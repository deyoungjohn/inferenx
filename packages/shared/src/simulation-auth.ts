import { Address, scValToNative, type xdr } from "@stellar/stellar-sdk";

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
  const raw = (args as unknown as { functionName?: Uint8Array | string | (() => Uint8Array | string) })
    .functionName;
  const val = typeof raw === "function" ? raw() : raw;
  // The website runs this too, and browsers have no Buffer.
  return val instanceof Uint8Array ? new TextDecoder().decode(val) : String(val ?? "");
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
  let transferTo: string | undefined;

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
      transferTo = childTo;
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
  // Compared at the end, because the node may list the two in any order.
  if (rootFnName === "open" && deployedChannelAddr && transferTo && transferTo !== deployedChannelAddr) {
    throw new Error(
      `Security violation: open transfer recipient (${transferTo}) does not match deployed channel (${deployedChannelAddr}).`,
    );
  }
}

/**
 * Strictly verifies RPC-returned `sim.result.auth` entries and `minResourceFee`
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
