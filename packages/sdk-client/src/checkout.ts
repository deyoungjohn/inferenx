import {
  MAINNET_STABLECOINS,
  MppCheckpointEventSchema,
  TESTNET_ASSETS,
  signChannelAuthHeaders,
  verifyReceipt,
  type L1Network,
  type MppCheckpointEvent,
  type SignedMppReceipt,
} from "@inferenx/shared";
import {
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import {
  DEFAULT_MAX_RESOURCE_FEE_STROOPS,
  submitContractOperation,
  type RpcNetworkConfig,
  withRpcFallback,
} from "./channel-rpc.js";
import { ChannelRegistrationError, InferenxClient } from "./client.js";
import {
  NULL_ACCOUNT,
  buildSignedX402TransferFromSmartWallet,
  loadSourceAccount,
  openChannelFromSmartWallet,
  transferFromSmartWallet,
} from "./smart-wallet.js";

export interface X402PaymentRequirement {
  scheme: string;
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: Record<string, unknown>;
}

export interface X402ResourceInfo {
  url?: string;
  description?: string;
  mimeType?: string;
}

export type DetectedPaymentChallenge =
  | {
      protocol: "mpp-channel";
      network: L1Network;
      recipient: string;
      asset: string;
      currency: string;
      amountUnits: bigint;
      requiredCumulativeUnits?: bigint;
      factory?: string;
      channelId?: string;
      description?: string;
      rawHeader: string;
    }
  | {
      protocol: "mpp-charge";
      network: L1Network;
      recipient: string;
      asset: string;
      currency: string;
      amountUnits: bigint;
      description?: string;
      rawHeader: string;
      /** Set for standard MPP servers, which submit a signed transaction instead of a hash. */
      signedTransaction?: {
        /** The server pays the network fee, so only the transfer authorization is signed. */
        feesSponsored: boolean;
        maxTimeoutSeconds: number;
        /** The challenge exactly as received, which the credential must repeat. */
        challenge: Record<string, string>;
      };
    }
  | {
      protocol: "x402-v2" | "x402-v1";
      network: L1Network;
      caip2Network: string;
      scheme: string;
      recipient: string;
      asset: string;
      amountUnits: bigint;
      maxTimeoutSeconds: number;
      feePayer?: string;
      /** The facilitator pays the network fee from an account it chooses itself. */
      feesSponsored?: boolean;
      requirement: X402PaymentRequirement;
      resource?: X402ResourceInfo;
    };

export interface CheckoutOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Classic EOA funder/payer keypair (also used as outer tx submitter when walletContractId is set). */
  funderKeypair?: Keypair;
  /** Optional Soroban AgentWallet smart account contract ID (C...). */
  walletContractId?: string;
  /** Agent (or owner) Ed25519 keypair used to sign AgentWallet::__check_auth entries. */
  agentKeypair?: Keypair;
  /** Optional existing MPP channel ID + commitment keypair to reuse without opening a new channel. */
  channelId?: string;
  commitmentKeypair?: Keypair;
  /** Initial deposit when opening a new MPP channel on the fly (defaults to 0.05 USDC on mainnet, 1.0 XLM on testnet). */
  channelDepositUnits?: bigint;
  /** Preferred asset code for opening MPP channels (defaults to USDC on mainnet, XLM on testnet). */
  assetCode?: string;
  /** Use gateway fee-bump sponsorship (`POST /v1/channels/sponsor-open`) when opening an EOA MPP channel. Defaults to auto-enabled on Mainnet when gateway supports it. */
  sponsored?: boolean;
  /** Explicitly opt out of automatic Mainnet fee-bump sponsorship (pay XLM gas directly). */
  noSponsored?: boolean;
  /** Cooperatively close newly opened MPP channel immediately after the checkout completes. */
  autoClose?: boolean;
  /** Maximum spend allowed for this checkout command (hard client safety cap). */
  maxAmountUnits?: bigint;
  /** Inspect the 402 payment challenge without paying or signing. */
  dryRun?: boolean;
  /** Explicit allowlist of additional SEP-41 asset contract IDs (C...) permitted beyond known catalog tokens. */
  allowedAssets?: string[];
  /** Explicit allowlist of additional MPP channel factory contract IDs (C...) permitted beyond official factories. */
  allowedFactories?: string[];
  /** Escape hatch to bypass default asset/factory allowlists (NOT recommended on Mainnet). */
  allowUntrustedContracts?: boolean;
  /** Optional pinned gateway recipient public key for receipt signature verification on reused channels. */
  expectedGatewayPublicKey?: string;
  network?: L1Network;
  rpcUrl?: string;
  networkPassphrase?: string;
  fetchImpl?: typeof fetch;
  onStatus?: (message: string) => void;
  onToken?: (token: string) => void;
  onCheckpoint?: (cp: MppCheckpointEvent) => void;
  /** Optional custom x402 tx builder (used in unit tests). */
  x402TxBuilder?: (challenge: Extract<DetectedPaymentChallenge, { protocol: "x402-v2" | "x402-v1" }>) => Promise<string>;
  /** Optional custom MPP charge payer (used in unit tests). */
  mppChargePayer?: (challenge: Extract<DetectedPaymentChallenge, { protocol: "mpp-charge" }>) => Promise<{ txHash: string; explorerUrl?: string }>;
}

export interface CheckoutResult {
  paid: boolean;
  dryRun?: boolean;
  protocol?: DetectedPaymentChallenge["protocol"];
  challenge?: DetectedPaymentChallenge;
  network?: L1Network;
  assetCode?: string;
  assetContractId?: string;
  status: number;
  contentType: string;
  body: string;
  txHash?: string;
  explorerUrl?: string;
  contractUrl?: string;
  sponsored?: boolean;
  feeChargedUnits?: string;
  channelId?: string;
  commitmentSecret?: string;
  openedNewChannel?: boolean;
  closedChannelTxHash?: string;
  closeExplorerUrl?: string;
  checkpoints?: MppCheckpointEvent[];
  receipt?: SignedMppReceipt | null;
  receiptVerified?: boolean;
  paymentResponse?: Record<string, unknown> | null;
}

const CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;
const STELLAR_ADDRESS_RE = /^[GC][A-Z2-7]{55}$/;
const MIN_X402_TIMEOUT_SECONDS = 15;
const MAX_X402_TIMEOUT_SECONDS = 300;
const MAX_REFUND_WAITING_PERIOD_LEDGERS: Record<L1Network, number> = {
  mainnet: 120_960, // ~7 days
  testnet: 17_280, // ~24 hours
};

export const TRUSTED_CHANNEL_FACTORIES: Record<L1Network, ReadonlySet<string>> = {
  mainnet: new Set(["CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO"]),
  testnet: new Set(["CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN"]),
};

function assertAllowedAssetContract(
  network: L1Network,
  assetContractId: string,
  options: Pick<CheckoutOptions, "allowedAssets" | "allowUntrustedContracts">,
): void {
  if (!CONTRACT_ID_RE.test(assetContractId)) {
    throw new Error(`Invalid Stellar asset contract ID in 402 challenge: "${assetContractId}"`);
  }
  if (options.allowUntrustedContracts) return;
  const catalog = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
  const inCatalog = catalog.some((a) => a.contractId === assetContractId);
  const inUserAllowlist = (options.allowedAssets ?? []).includes(assetContractId);
  if (!inCatalog && !inUserAllowlist) {
    throw new Error(
      `Security block: 402 challenge requested unallowlisted ${network} asset contract ${assetContractId}. Pass --allow-asset ${assetContractId} (or allowedAssets) if you explicitly trust this token.`,
    );
  }
}

function assertAllowedFactoryContract(
  network: L1Network,
  factoryContractId: string,
  options: Pick<CheckoutOptions, "allowedFactories" | "allowUntrustedContracts">,
): void {
  if (!CONTRACT_ID_RE.test(factoryContractId)) {
    throw new Error(`Invalid Stellar factory contract ID in 402 challenge: "${factoryContractId}"`);
  }
  if (options.allowUntrustedContracts) return;
  const trusted = TRUSTED_CHANNEL_FACTORIES[network].has(factoryContractId);
  const inUserAllowlist = (options.allowedFactories ?? []).includes(factoryContractId);
  if (!trusted && !inUserAllowlist) {
    throw new Error(
      `Security block: 402 challenge requested unallowlisted ${network} channel factory ${factoryContractId}. Pass --allow-factory ${factoryContractId} (or allowedFactories) if you explicitly trust this factory.`,
    );
  }
}

function verifyX402TransferAuthEntries(
  rawAuth: ReadonlyArray<import("@stellar/stellar-sdk").xdr.SorobanAuthorizationEntry>,
  expectedHostFunction: import("@stellar/stellar-sdk").xdr.HostFunction,
  requireExactlyOne: boolean,
): void {
  if (requireExactlyOne && rawAuth.length !== 1) {
    throw new Error(
      `Security violation: x402 simulation returned ${rawAuth.length} authorization entries (expected exactly 1 transfer entry).`,
    );
  }
  if (!requireExactlyOne && rawAuth.length > 1) {
    throw new Error(
      `Security violation: x402 simulation returned ${rawAuth.length} authorization entries (expected at most 1 transfer entry).`,
    );
  }

  const hfAny = expectedHostFunction as unknown as {
    type?: string;
    invokeContract?:
      | import("@stellar/stellar-sdk").xdr.InvokeContractArgs
      | (() => import("@stellar/stellar-sdk").xdr.InvokeContractArgs);
    value?: () => import("@stellar/stellar-sdk").xdr.InvokeContractArgs;
  };
  const expectedArgs =
    typeof hfAny.invokeContract === "function"
      ? hfAny.invokeContract()
      : hfAny.invokeContract ?? (typeof hfAny.value === "function" ? hfAny.value() : undefined);
  if (!expectedArgs) {
    throw new Error("Expected invokeContract host function for x402 authorization check.");
  }
  const expectedXdrB64 = expectedArgs.toXDR("base64");

  for (const entry of rawAuth) {
    const rootInv = (
      typeof (entry as unknown as { rootInvocation?: () => unknown }).rootInvocation === "function"
        ? (entry as unknown as { rootInvocation: () => unknown }).rootInvocation()
        : (entry as unknown as { rootInvocation: unknown }).rootInvocation
    ) as {
      function?: (() => unknown) | unknown;
      subInvocations?: (() => unknown[]) | unknown[];
    };
    const subInvocations =
      typeof rootInv?.subInvocations === "function"
        ? rootInv.subInvocations()
        : (rootInv?.subInvocations ?? []);
    if (Array.isArray(subInvocations) && subInvocations.length > 0) {
      throw new Error(
        `Security violation: x402 simulation contained ${subInvocations.length} unexpected nested sub-invocation(s).`,
      );
    }
    const authFn = (
      typeof rootInv?.function === "function" ? rootInv.function() : rootInv?.function
    ) as {
      type?: string;
      switch?: () => { name?: string };
      contractFn?:
        | import("@stellar/stellar-sdk").xdr.InvokeContractArgs
        | (() => import("@stellar/stellar-sdk").xdr.InvokeContractArgs);
      value?: () => import("@stellar/stellar-sdk").xdr.InvokeContractArgs;
    } | undefined;
    const fnType = authFn?.type ?? authFn?.switch?.()?.name;
    const actualArgs =
      fnType === "sorobanAuthorizedFunctionTypeContractFn"
        ? typeof authFn?.contractFn === "function"
          ? authFn.contractFn()
          : authFn?.contractFn ?? (typeof authFn?.value === "function" ? authFn.value() : undefined)
        : undefined;
    if (!actualArgs || actualArgs.toXDR("base64") !== expectedXdrB64) {
      throw new Error(
        "Security violation: x402 simulation authorization entry does not match the exact SEP-41 transfer(from, payTo, amount) call.",
      );
    }
  }
}

export function normalizeStellarNetwork(raw?: string | null): L1Network {
  const s = (raw ?? "").trim().toLowerCase();
  if (s === "mainnet" || s === "pubnet" || s === "public" || s === "stellar:pubnet" || s === "stellar:mainnet") {
    return "mainnet";
  }
  return "testnet";
}

export function defaultRpcConfig(
  network: L1Network,
  rpcUrl?: string,
  networkPassphrase?: string,
  fallbackRpcUrl?: string,
): RpcNetworkConfig {
  return {
    network,
    rpcUrl:
      rpcUrl?.trim() ||
      (network === "mainnet"
        ? "https://mainnet.sorobanrpc.com"
        : "https://soroban-testnet.stellar.org"),
    fallbackRpcUrl,
    networkPassphrase:
      networkPassphrase?.trim() ||
      (network === "mainnet"
        ? "Public Global Stellar Network ; September 2015"
        : "Test SDF Network ; September 2015"),
  };
}

/**
 * Parses an IETF `WWW-Authenticate: Payment ...` header into key-value attributes.
 */
export function parseWwwAuthenticatePayment(header: string): Record<string, string> | null {
  const match = header.match(/(?:^|,\s*)Payment\s+(.+)$/i);
  if (!match?.[1]) return null;
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(match[1])) !== null) {
    attrs[m[1]!] = m[2]?.replace(/\\(.)/g, "$1") ?? m[3] ?? "";
  }
  return Object.keys(attrs).length > 0 ? attrs : null;
}

function isStellarX402Network(network: string): boolean {
  const lower = network.trim().toLowerCase();
  return (
    lower === "stellar" ||
    lower === "stellar-testnet" ||
    lower === "stellar-mainnet" ||
    lower === "stellar-pubnet" ||
    lower.startsWith("stellar:")
  );
}

function parseX402Requirement(
  req: Record<string, unknown>,
  protocol: "x402-v2" | "x402-v1",
  resource?: X402ResourceInfo,
): Extract<DetectedPaymentChallenge, { protocol: "x402-v2" | "x402-v1" }> | null {
  const networkRaw = String(req.network ?? "");
  if (!isStellarX402Network(networkRaw)) return null;
  const amountRaw = String(req.amount ?? req.maxAmountRequired ?? "0");
  const payTo = String(req.payTo ?? "").trim();
  const asset = String(req.asset ?? "").trim();
  if (!STELLAR_ADDRESS_RE.test(payTo) || !CONTRACT_ID_RE.test(asset) || !/^\d+$/.test(amountRaw)) {
    return null;
  }
  const extra = (req.extra && typeof req.extra === "object" ? req.extra : {}) as Record<string, unknown>;
  const rawFeePayer = typeof extra.feePayer === "string" ? extra.feePayer.trim() : "";
  const feePayer = rawFeePayer && STELLAR_ADDRESS_RE.test(rawFeePayer) ? rawFeePayer : undefined;
  const rawTimeout = Number(req.maxTimeoutSeconds ?? 60);
  const clampedTimeout =
    Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.min(MAX_X402_TIMEOUT_SECONDS, Math.max(MIN_X402_TIMEOUT_SECONDS, Math.floor(rawTimeout)))
      : 60;
  const net = normalizeStellarNetwork(networkRaw);

  return {
    protocol,
    network: net,
    caip2Network: networkRaw.includes(":") ? networkRaw : net === "mainnet" ? "stellar:pubnet" : "stellar:testnet",
    scheme: String(req.scheme ?? "exact"),
    recipient: payTo,
    asset,
    amountUnits: BigInt(amountRaw),
    maxTimeoutSeconds: clampedTimeout,
    feePayer,
    feesSponsored: extra.areFeesSponsored === true,
    requirement: {
      scheme: String(req.scheme ?? "exact"),
      network: networkRaw,
      asset,
      amount: amountRaw,
      payTo,
      maxTimeoutSeconds: clampedTimeout,
      extra,
    },
    resource,
  };
}

/** Reads a standard MPP charge, whose terms are base64url JSON in the `request` parameter. */
/**
 * When a payment request expires, in milliseconds. Shops write a date, or a number of seconds or
 * milliseconds. NaN: there is a time, but it cannot be read.
 */
function expiryTime(raw: string): number {
  const text = raw.trim();
  if (/^\d{9,10}$/.test(text)) return Number(text) * 1000;
  if (/^\d{12,13}$/.test(text)) return Number(text);
  // Date.parse also makes a date of texts such as "offer 2099", so only real date formats reach it.
  return /^\d{4}-\d{2}-\d{2}T|^[A-Z][a-z]{2}, \d/.test(text) ? Date.parse(text) : Number.NaN;
}

function parseStandardMppCharge(
  attrs: Record<string, string>,
  rawHeader: string,
): Extract<DetectedPaymentChallenge, { protocol: "mpp-charge" }> | null {
  let request: {
    amount?: unknown;
    currency?: unknown;
    recipient?: unknown;
    methodDetails?: { network?: unknown; feePayer?: unknown; credentialTypes?: unknown };
  };
  try {
    request = JSON.parse(Buffer.from(attrs.request!, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const amount = String(request?.amount ?? "");
  const asset = String(request?.currency ?? "");
  const recipient = String(request?.recipient ?? "");
  const network = String(request?.methodDetails?.network ?? "stellar:testnet");
  if (
    !/^\d+$/.test(amount) ||
    !CONTRACT_ID_RE.test(asset) ||
    !STELLAR_ADDRESS_RE.test(recipient) ||
    !isStellarX402Network(network)
  ) {
    return null;
  }
  const credentialTypes = request.methodDetails?.credentialTypes;
  if (Array.isArray(credentialTypes) && !credentialTypes.includes("transaction")) return null;

  const secondsLeft = attrs.expires !== undefined
    ? Math.floor((expiryTime(attrs.expires) - Date.now()) / 1000)
    : MAX_X402_TIMEOUT_SECONDS;
  return {
    protocol: "mpp-charge",
    network: normalizeStellarNetwork(network),
    recipient,
    asset,
    currency: asset,
    amountUnits: BigInt(amount),
    description: attrs.description,
    rawHeader,
    signedTransaction: {
      feesSponsored: request.methodDetails?.feePayer === true,
      maxTimeoutSeconds: Math.min(
        MAX_X402_TIMEOUT_SECONDS,
        Math.max(MIN_X402_TIMEOUT_SECONDS, secondsLeft || MIN_X402_TIMEOUT_SECONDS),
      ),
      challenge: attrs,
    },
  };
}

/**
 * Inspects an HTTP 402 response and detects whether the server speaks:
 *  - x402 v2 (`PAYMENT-REQUIRED` base64 header)
 *  - x402 v1 (`accepts[]` JSON body)
 *  - MPP Channel (`WWW-Authenticate: Payment method="stellar", intent="channel"`)
 *  - MPP Charge (`WWW-Authenticate: Payment method="stellar", intent="charge"`)
 */
export function detectPaymentChallenge(
  headers: Headers,
  bodyText: string,
): DetectedPaymentChallenge | null {
  // 1. x402 v2: PAYMENT-REQUIRED base64-encoded JSON header
  const x402Header = headers.get("payment-required");
  if (x402Header) {
    try {
      const decoded = JSON.parse(Buffer.from(x402Header.trim(), "base64").toString("utf8")) as {
        x402Version?: number;
        resource?: X402ResourceInfo;
        accepts?: Array<Record<string, unknown>>;
      };
      for (const req of decoded.accepts ?? []) {
        const parsed = parseX402Requirement(req, "x402-v2", decoded.resource);
        if (parsed) return parsed;
      }
    } catch {
      // Fall through to other detectors
    }
  }

  // 2. MPP: WWW-Authenticate: Payment method="stellar", intent="channel" | "charge"
  const wwwAuth = headers.get("www-authenticate");
  if (wwwAuth) {
    const attrs = parseWwwAuthenticatePayment(wwwAuth);
    if (attrs && (attrs.method?.toLowerCase() === "stellar" || attrs.method?.toLowerCase() === "chain")) {
      let bodyJson: Record<string, unknown> = {};
      try {
        bodyJson = JSON.parse(bodyText) as Record<string, unknown>;
      } catch {
        // Non-JSON 402 body
      }
      const intent = (attrs.intent ?? "channel").toLowerCase();
      if (intent === "charge" && attrs.request) return parseStandardMppCharge(attrs, wwwAuth);
      const network = normalizeStellarNetwork(attrs.network);
      const amountUnits = /^\d+$/.test(attrs.amount ?? "") ? BigInt(attrs.amount!) : 0n;
      const requiredCumulativeStr =
        typeof bodyJson.requiredCumulativeUnits === "string"
          ? bodyJson.requiredCumulativeUnits
          : attrs.cumulativeAmount;
      const requiredCumulativeUnits =
        requiredCumulativeStr && /^\d+$/.test(requiredCumulativeStr)
          ? BigInt(requiredCumulativeStr)
          : undefined;

      const recipientAttr = (attrs.recipient ?? "").trim();
      const assetAttr = (attrs.asset ?? "").trim();
      const factoryAttr = attrs.factory?.trim();
      if (recipientAttr && !STELLAR_ADDRESS_RE.test(recipientAttr)) return null;
      if (assetAttr && !CONTRACT_ID_RE.test(assetAttr)) return null;
      if (factoryAttr && !CONTRACT_ID_RE.test(factoryAttr)) return null;

      if (intent === "charge") {
        if (!recipientAttr || !assetAttr) return null;
        return {
          protocol: "mpp-charge",
          network,
          recipient: recipientAttr,
          asset: assetAttr,
          currency: attrs.currency ?? "USDC",
          amountUnits,
          description: attrs.description,
          rawHeader: wwwAuth,
        };
      }

      return {
        protocol: "mpp-channel",
        network,
        recipient: recipientAttr,
        asset: assetAttr,
        currency: attrs.currency ?? "USDC",
        amountUnits,
        requiredCumulativeUnits,
        factory: factoryAttr,
        channelId: attrs.channel ?? (typeof bodyJson.channelId === "string" ? bodyJson.channelId : undefined),
        description: attrs.description,
        rawHeader: wwwAuth,
      };
    }
  }

  // 3. x402 v1 (or headerless x402 v2 in JSON body): { accepts: [...] }
  try {
    const parsedBody = JSON.parse(bodyText) as {
      x402Version?: number;
      resource?: X402ResourceInfo;
      accepts?: Array<Record<string, unknown>>;
    };
    if (Array.isArray(parsedBody.accepts)) {
      const proto = parsedBody.x402Version === 2 ? "x402-v2" : "x402-v1";
      for (const req of parsedBody.accepts) {
        const parsed = parseX402Requirement(req, proto, parsedBody.resource);
        if (parsed) return parsed;
      }
    }
  } catch {
    // Not JSON
  }

  return null;
}

/**
 * Builds a signed Soroban SEP-41 token::transfer transaction XDR for Stellar x402 (`exact` scheme)
 * and standard MPP charges. When the server pays the fee without naming its account, the
 * transaction gets the all-zero source account, which the server replaces with its own.
 * Supports both classic Stellar accounts (`G...`) and `AgentWallet` smart accounts (`C...`).
 */
export async function buildSignedStellarX402Tx(params: {
  net: RpcNetworkConfig;
  challenge: {
    recipient: string;
    asset: string;
    amountUnits: bigint;
    maxTimeoutSeconds: number;
    feePayer?: string;
    feesSponsored?: boolean;
  };
  funderKeypair?: Keypair;
  walletContractId?: string;
  agentKeypair?: Keypair;
}): Promise<string> {
  const { challenge } = params;
  const feePayer = challenge.feePayer ?? (challenge.feesSponsored ? NULL_ACCOUNT : undefined);
  // The x402 facilitator refuses authorizations that outlive the payment's own time limit.
  const timeoutLedgers = Math.ceil(challenge.maxTimeoutSeconds / 5);
  const expirationLedgers = challenge.feePayer ? Math.max(12, timeoutLedgers + 4) : timeoutLedgers;

  if (params.walletContractId) {
    if (!params.agentKeypair) {
      throw new Error("x402 smart-wallet payment requires --agent-secret (or agentKeypair).");
    }
    const sourcePublicKey = feePayer ?? params.funderKeypair?.publicKey();
    if (!sourcePublicKey) {
      throw new Error(
        "x402 smart-wallet payment requires either a server feePayer or a submitter --funder-secret.",
      );
    }
    const built = await buildSignedX402TransferFromSmartWallet({
      net: params.net,
      walletContractId: params.walletContractId,
      agentKeypair: params.agentKeypair,
      sourcePublicKey,
      signOuterWith: feePayer ? undefined : params.funderKeypair,
      tokenContractId: params.challenge.asset,
      recipientAddress: params.challenge.recipient,
      amountUnits: params.challenge.amountUnits,
      expirationLedgers,
    });
    return built.txXdr;
  }

  if (!params.funderKeypair) {
    throw new Error("x402 payment requires --funder-secret / --source (or --wallet + --agent-secret).");
  }

  const token = new Contract(params.challenge.asset);
  const op = token.call(
    "transfer",
    nativeToScVal(params.funderKeypair.publicKey(), { type: "address" }),
    nativeToScVal(params.challenge.recipient, { type: "address" }),
    nativeToScVal(params.challenge.amountUnits, { type: "i128" }),
  );

  const sourcePubKey = feePayer ?? params.funderKeypair.publicKey();
  const account = await withRpcFallback(params.net, "x402:getAccount", (server) => loadSourceAccount(server, sourcePubKey));
  const baseFee = params.net.network === "mainnet" ? "100000" : "10000";
  const rawTx = new TransactionBuilder(account, {
    fee: baseFee,
    networkPassphrase: params.net.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(params.challenge.maxTimeoutSeconds)
    .build();

  const sim = await withRpcFallback(params.net, "x402:simulate", (server) => server.simulateTransaction(rawTx));
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`x402 Soroban simulation failed: ${sim.error}`);
  }
  if (BigInt(sim.minResourceFee ?? 0) > DEFAULT_MAX_RESOURCE_FEE_STROOPS) {
    throw new Error(
      `Security block: RPC quoted excessive x402 resource fee (${sim.minResourceFee} stroops > max ${DEFAULT_MAX_RESOURCE_FEE_STROOPS.toString()} stroops).`,
    );
  }

  const body = (op as unknown as { body: { invokeHostFunctionOp: { hostFunction: import("@stellar/stellar-sdk").xdr.HostFunction } } }).body;
  const rawAuth = sim.result?.auth ?? [];

  if (feePayer) {
    // CRIT-1: strictly verify simulation returned ONLY the expected single SEP-41 transfer auth entry
    verifyX402TransferAuthEntries(rawAuth, body.invokeHostFunctionOp.hostFunction, true);
    // Gasless x402 facilitator mode: sign only the funder's SorobanAuthorizationEntry
    const validUntil = sim.latestLedger + expirationLedgers;
    const signedAuth = await Promise.all(
      rawAuth.map((entry) =>
        authorizeEntry(entry, params.funderKeypair!, validUntil, params.net.networkPassphrase),
      ),
    );
    const txWithAuth = new TransactionBuilder(account, {
      fee: baseFee,
      networkPassphrase: params.net.networkPassphrase,
    })
      .addOperation(
        Operation.invokeHostFunction({
          func: body.invokeHostFunctionOp.hostFunction,
          auth: signedAuth,
        }),
      )
      .setTimeout(params.challenge.maxTimeoutSeconds)
      .build();
    const sim2 = await withRpcFallback(params.net, "x402:simulateSigned", (server) => server.simulateTransaction(txWithAuth));
    if (rpc.Api.isSimulationError(sim2)) {
      throw new Error(`x402 signed auth simulation failed: ${sim2.error}`);
    }
    if (BigInt(sim2.minResourceFee ?? 0) > DEFAULT_MAX_RESOURCE_FEE_STROOPS) {
      throw new Error(
        `Security block: RPC quoted excessive x402 sim2 resource fee (${sim2.minResourceFee} stroops > max ${DEFAULT_MAX_RESOURCE_FEE_STROOPS.toString()} stroops).`,
      );
    }
    return rpc.assembleTransaction(txWithAuth, sim2).build().toXDR();
  }

  // CRIT-1: verify direct EOA simulation has no unexpected sub-invocations before signing
  verifyX402TransferAuthEntries(rawAuth, body.invokeHostFunctionOp.hostFunction, false);
  const assembled = rpc.assembleTransaction(rawTx, sim).build();
  assembled.sign(params.funderKeypair);
  return assembled.toXDR();
}

/** Pays a standard MPP charge: the server checks and submits the signed transfer. */
async function paySignedMppCharge(params: {
  options: CheckoutOptions;
  net: RpcNetworkConfig;
  challenge: Extract<DetectedPaymentChallenge, { protocol: "mpp-charge" }>;
  method: string;
  baseHeaders: Record<string, string>;
  fetchImpl: typeof fetch;
}): Promise<CheckoutResult> {
  const { options, net, challenge, method } = params;
  const terms = challenge.signedTransaction!;
  const transaction = await buildSignedStellarX402Tx({
    net,
    challenge: {
      recipient: challenge.recipient,
      asset: challenge.asset,
      amountUnits: challenge.amountUnits,
      maxTimeoutSeconds: terms.maxTimeoutSeconds,
      feesSponsored: terms.feesSponsored,
    },
    funderKeypair: options.funderKeypair,
    walletContractId: options.walletContractId,
    agentKeypair: options.agentKeypair,
  });
  const payer = options.walletContractId ?? options.funderKeypair!.publicKey();
  const credential = Buffer.from(
    JSON.stringify({
      challenge: terms.challenge,
      payload: { type: "transaction", transaction },
      source: `did:pkh:stellar:${net.network === "mainnet" ? "pubnet" : "testnet"}:${payer}`,
    }),
  ).toString("base64url");
  const header =
    terms.challenge.header?.toLowerCase() === "payment-authorization"
      ? "Payment-Authorization"
      : "Authorization";

  const paidRes = await params.fetchImpl(options.url, {
    method,
    headers: { ...params.baseHeaders, [header]: `Payment ${credential}` },
    body: method === "GET" || method === "HEAD" ? undefined : options.body,
    redirect: "error",
  });
  let txHash: string | undefined;
  try {
    const receipt = JSON.parse(
      Buffer.from(paidRes.headers.get("payment-receipt") ?? "", "base64url").toString("utf8"),
    ) as { reference?: unknown };
    if (typeof receipt.reference === "string") txHash = receipt.reference;
  } catch {
    // The receipt is optional.
  }
  return {
    paid: paidRes.ok,
    protocol: "mpp-charge",
    challenge,
    status: paidRes.status,
    contentType: paidRes.headers.get("content-type") ?? "",
    body: await paidRes.text(),
    txHash,
  };
}

/**
 * Universal Stellar HTTP 402 checkout client supporting:
 *  - MPP Channels (`intent="channel"`, including Mode A mid-stream SSE checkpointing)
 *  - MPP Charge (`intent="charge"`, one-shot SEP-41 transfer)
 *  - x402 v2 (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE`) & x402 v1 (`X-PAYMENT`)
 *  - Both classic Stellar EOAs (`G...`) and policy-enforced `AgentWallet` Smart Accounts (`C...`)
 */
export async function executeStellarCheckout(options: CheckoutOptions): Promise<CheckoutResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const method = (options.method ?? (options.body ? "POST" : "GET")).toUpperCase();
  const baseHeaders: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.body && !Object.keys(baseHeaders).some((k) => k.toLowerCase() === "content-type")) {
    baseHeaders["content-type"] = "application/json";
  }

  // If reusing an existing MPP channel on an Inferenx endpoint, attach channel + PoP headers upfront
  const initialHeaders: Record<string, string> = { ...baseHeaders };
  if (options.channelId && options.commitmentKeypair) {
    const pathname = new URL(options.url).pathname;
    initialHeaders["x-inferenx-channel-id"] = options.channelId;
    initialHeaders["x-mpp-mode"] = "stream-checkpoint";
    Object.assign(
      initialHeaders,
      signChannelAuthHeaders({
        method,
        path: pathname,
        channelId: options.channelId,
        commitmentKeypair: options.commitmentKeypair,
        body: options.body ?? "",
      }),
    );
  }

  const consumeMppSseStream = async (
    streamRes: Response,
    streamChannelId: string,
    streamCommitmentKp: Keypair | undefined,
    streamSdkClient: InferenxClient | undefined,
    maxUnits: bigint,
    expectedGatewayPublicKey?: string,
  ): Promise<{
    bodyOut: string;
    checkpoints: MppCheckpointEvent[];
    receipt: SignedMppReceipt | null;
    receiptVerified: boolean;
  }> => {
    const reader = streamRes.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let currentEvent = "message";
    let bodyOut = "";
    const checkpoints: MppCheckpointEvent[] = [];
    let receipt: SignedMppReceipt | null = null;
    let receiptVerified = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (line === "") {
            currentEvent = "message";
            continue;
          }
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (line.startsWith("data:")) {
            const dataStr = line.slice(5).trim();
            if (dataStr === "[DONE]") continue;
            const parsed = JSON.parse(dataStr) as Record<string, unknown>;
            if (currentEvent === "mpp_checkpoint") {
              const cp = MppCheckpointEventSchema.parse(parsed);
              if (streamChannelId && cp.channelId !== streamChannelId) {
                throw new Error(`Mismatched checkpoint channelId (${cp.channelId} !== ${streamChannelId})`);
              }
              const nextUnits = BigInt(cp.requiredCumulativeUnits);
              if (nextUnits > maxUnits) {
                throw new Error(
                  `Mid-stream checkpoint (${nextUnits.toString()} units) exceeds --max-amount cap (${maxUnits.toString()} units).`,
                );
              }
              checkpoints.push(cp);
              options.onCheckpoint?.(cp);
              if (streamSdkClient && streamCommitmentKp && streamChannelId) {
                await streamSdkClient.submitCommitment(streamChannelId, nextUnits, streamCommitmentKp);
              }
            } else if (currentEvent === "mpp_receipt") {
              receipt = parsed as unknown as SignedMppReceipt;
              // R3-LOW-1: Fail closed when expectedGatewayPublicKey cannot be pinned.
              receiptVerified = expectedGatewayPublicKey
                ? verifyReceipt(receipt, expectedGatewayPublicKey)
                : false;
            } else if (currentEvent === "error") {
              const errMsg =
                typeof parsed.message === "string"
                  ? parsed.message
                  : typeof parsed.error === "string"
                    ? parsed.error
                    : JSON.stringify(parsed);
              throw new Error(`Upstream stream error: ${errMsg}`);
            } else {
              const choices = parsed.choices as
                | Array<{ delta?: { content?: string } }>
                | undefined;
              const tok = choices?.[0]?.delta?.content;
              if (tok) {
                bodyOut += tok;
                options.onToken?.(tok);
              }
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    return { bodyOut, checkpoints, receipt, receiptVerified };
  };

  // R2-MED-1: Enforce redirect: "error" when attaching signed channel PoP credentials upfront.
  const firstRes = await fetchImpl(options.url, {
    method,
    headers: initialHeaders,
    body: method === "GET" || method === "HEAD" ? undefined : options.body,
    ...(options.channelId && options.commitmentKeypair ? { redirect: "error" as const } : {}),
  });

  if (firstRes.status !== 402) {
    const contentType = firstRes.headers.get("content-type") ?? "";
    const maxAmountUnits = options.maxAmountUnits ?? 10_000_000n;
    if (firstRes.ok && contentType.includes("text/event-stream") && firstRes.body) {
      const origin = new URL(options.url).origin;
      const netCfg = defaultRpcConfig(
        options.network ?? (options.url.includes("testnet") ? "testnet" : "mainnet"),
        options.rpcUrl,
        options.networkPassphrase,
      );
      const streamClient =
        options.channelId && options.commitmentKeypair
          ? new InferenxClient({
              gatewayUrl: origin,
              network: netCfg.network,
              rpcUrl: netCfg.rpcUrl,
              networkPassphrase: netCfg.networkPassphrase,
              fetchImpl,
            })
          : undefined;
      // R2-MED-1: Pin expectedGatewayPublicKey on reused-channel 200 SSE fast path.
      let pinnedGatewayKey = options.expectedGatewayPublicKey;
      if (!pinnedGatewayKey && streamClient) {
        try {
          const h = (await streamClient.getHealth()) as { gatewayRecipientPublicKey?: string };
          pinnedGatewayKey = h.gatewayRecipientPublicKey || undefined;
        } catch {
          // Best-effort health lookup
        }
      }
      const streamed = await consumeMppSseStream(
        firstRes,
        options.channelId ?? "",
        options.commitmentKeypair,
        streamClient,
        maxAmountUnits,
        pinnedGatewayKey,
      );
      let closedChannelTxHash: string | undefined;
      let closeExplorerUrl: string | undefined;
      if (options.autoClose && options.channelId && options.commitmentKeypair && streamClient) {
        options.onStatus?.(`Cooperatively closing channel ${options.channelId}...`);
        const closed = await streamClient.closeChannel(options.channelId, options.commitmentKeypair);
        closedChannelTxHash = typeof closed.txHash === "string" ? closed.txHash : undefined;
        closeExplorerUrl = typeof closed.explorerUrl === "string" ? closed.explorerUrl : undefined;
      }
      return {
        paid: Boolean(options.channelId),
        protocol: options.channelId ? "mpp-channel" : undefined,
        network: netCfg.network,
        assetCode: options.assetCode ?? (netCfg.network === "mainnet" ? "USDC" : "XLM"),
        status: firstRes.status,
        contentType,
        body: streamed.bodyOut,
        channelId: options.channelId,
        closedChannelTxHash,
        closeExplorerUrl,
        checkpoints: streamed.checkpoints,
        receipt: streamed.receipt,
        receiptVerified: streamed.receiptVerified,
      };
    }
    const text = await firstRes.text();
    return {
      paid: false,
      status: firstRes.status,
      contentType,
      body: text,
    };
  }

  const firstBody = await firstRes.text();
  const challenge = detectPaymentChallenge(firstRes.headers, firstBody);
  if (!challenge) {
    throw new Error(
      `Endpoint returned HTTP 402 Payment Required, but no supported Stellar MPP or x402 challenge was detected.\nBody: ${firstBody.slice(0, 400)}`,
    );
  }

  const expiresText = "signedTransaction" in challenge ? challenge.signedTransaction?.challenge?.expires : undefined;
  if (expiresText !== undefined) {
    const expires = expiryTime(expiresText);
    if (Number.isNaN(expires)) {
      throw new Error(`This payment request says it expires at "${expiresText.slice(0, 60)}", which is not a time. Nothing was paid. Ask the shop for a new one.`);
    }
    if (expires <= Date.now()) {
      throw new Error(`This payment request expired at ${new Date(expires).toISOString()}. Nothing was paid. Ask the shop for a new one.`);
    }
  }

  if (options.dryRun) {
    return {
      paid: false,
      dryRun: true,
      protocol: challenge.protocol,
      challenge,
      status: 402,
      contentType: firstRes.headers.get("content-type") ?? "",
      body: firstBody,
    };
  }

  const maxAmountUnits = options.maxAmountUnits ?? 10_000_000n; // default $1.00 / 1.0 unit safety cap

  // HIGH-5: Never allow an untrusted 402 server to silently hijack a Testnet/unspecified run onto Mainnet.
  if (challenge.network === "mainnet" && options.network !== "mainnet") {
    throw new Error(
      "Security block: endpoint returned a Stellar Mainnet 402 challenge, but --network mainnet was not explicitly specified. Re-run with --network mainnet to authorize Mainnet spend.",
    );
  }
  if (options.network && options.network !== challenge.network) {
    throw new Error(
      `Network mismatch: requested --network ${options.network}, but endpoint returned a ${challenge.network} 402 challenge.`,
    );
  }

  const net = defaultRpcConfig(
    options.network ?? challenge.network,
    options.rpcUrl,
    options.networkPassphrase,
    // The shop may not be an Inferenx gateway, so the second node is always our own.
    `https://${challenge.network === "mainnet" ? "" : "testnet-"}api.inferenx.incepture.dev/v1/rpc`,
  );

  // =========================================================================
  // RAIL 1: x402 (v2 PAYMENT-SIGNATURE & v1 X-PAYMENT)
  // =========================================================================
  if (challenge.protocol === "x402-v2" || challenge.protocol === "x402-v1") {
    // CRIT-1 & HIGH-4: Enforce asset contract allowlist before applying maxAmountUnits or signing.
    assertAllowedAssetContract(net.network, challenge.asset, options);
    if (challenge.amountUnits > maxAmountUnits) {
      throw new Error(
        `x402 price (${challenge.amountUnits.toString()} units) exceeds --max-amount cap (${maxAmountUnits.toString()} units).`,
      );
    }

    options.onStatus?.(
      `[${challenge.protocol}] Paying ${challenge.amountUnits.toString()} units to ${challenge.recipient} on ${challenge.caip2Network}${options.walletContractId ? ` via Smart Account ${options.walletContractId}` : ""}...`,
    );

    const txXdr = options.x402TxBuilder
      ? await options.x402TxBuilder(challenge)
      : await buildSignedStellarX402Tx({
          net,
          challenge,
          funderKeypair: options.funderKeypair,
          walletContractId: options.walletContractId,
          agentKeypair: options.agentKeypair,
        });

    const paymentPayload =
      challenge.protocol === "x402-v2"
        ? {
            x402Version: 2,
            resource: challenge.resource ?? { url: options.url },
            accepted: challenge.requirement,
            payload: {
              transaction: txXdr,
              networkPassphrase: net.networkPassphrase,
            },
          }
        : {
            x402Version: 1,
            scheme: challenge.scheme,
            network: challenge.requirement.network,
            payload: {
              transaction: txXdr,
              networkPassphrase: net.networkPassphrase,
            },
          };

    const encodedHeader = Buffer.from(JSON.stringify(paymentPayload), "utf8").toString("base64");
    const retryHeaders: Record<string, string> = {
      ...baseHeaders,
      ...(challenge.protocol === "x402-v2"
        ? { "PAYMENT-SIGNATURE": encodedHeader }
        : { "X-PAYMENT": encodedHeader }),
    };

    const paidRes = await fetchImpl(options.url, {
      method,
      headers: retryHeaders,
      body: method === "GET" || method === "HEAD" ? undefined : options.body,
      redirect: "error",
    });
    const paidBody = await paidRes.text();
    const rawPayResp =
      paidRes.headers.get("payment-response") ?? paidRes.headers.get("x-payment-response");
    let paymentResponse: Record<string, unknown> | null = null;
    if (rawPayResp) {
      try {
        paymentResponse = JSON.parse(Buffer.from(rawPayResp, "base64").toString("utf8")) as Record<string, unknown>;
      } catch {
        paymentResponse = { raw: rawPayResp };
      }
    }

    return {
      paid: paidRes.ok,
      protocol: challenge.protocol,
      challenge,
      status: paidRes.status,
      contentType: paidRes.headers.get("content-type") ?? "",
      body: paidBody,
      txHash: typeof paymentResponse?.transaction === "string" ? paymentResponse.transaction : undefined,
      paymentResponse,
    };
  }

  // =========================================================================
  // RAIL 2: MPP Charge (one-shot SEP-41 transfer)
  // =========================================================================
  if (challenge.protocol === "mpp-charge") {
    // CRIT-1 & HIGH-4: Enforce asset contract allowlist before applying maxAmountUnits or signing.
    assertAllowedAssetContract(net.network, challenge.asset, options);
    if (challenge.amountUnits > maxAmountUnits) {
      throw new Error(
        `MPP charge price (${challenge.amountUnits.toString()} units) exceeds --max-amount cap (${maxAmountUnits.toString()} units).`,
      );
    }
    options.onStatus?.(
      `[mpp-charge] Paying ${challenge.amountUnits.toString()} units (${challenge.currency}) to ${challenge.recipient}${options.walletContractId ? ` via Smart Account ${options.walletContractId}` : ""}...`,
    );

    let payTx: { txHash: string; explorerUrl?: string };
    if (challenge.signedTransaction) {
      return paySignedMppCharge({ options, net, challenge, method, baseHeaders, fetchImpl });
    }
    if (options.mppChargePayer) {
      payTx = await options.mppChargePayer(challenge);
    } else if (options.walletContractId) {
      if (!options.agentKeypair || !options.funderKeypair) {
        throw new Error(
          "MPP charge via Smart Account requires --agent-secret and a gas submitter (--funder-secret / --source).",
        );
      }
      payTx = await transferFromSmartWallet({
        net,
        walletContractId: options.walletContractId,
        signerKeypair: options.agentKeypair,
        submitterKeypair: options.funderKeypair,
        tokenContractId: challenge.asset,
        recipientAddress: challenge.recipient,
        amountUnits: challenge.amountUnits,
      });
    } else {
      if (!options.funderKeypair) {
        throw new Error("MPP charge payment requires --funder-secret / --source.");
      }
      const token = new Contract(challenge.asset);
      const res = await submitContractOperation(
        net,
        options.funderKeypair,
        token.call(
          "transfer",
          nativeToScVal(options.funderKeypair.publicKey(), { type: "address" }),
          nativeToScVal(challenge.recipient, { type: "address" }),
          nativeToScVal(challenge.amountUnits, { type: "i128" }),
        ),
      );
      payTx = { txHash: res.txHash, explorerUrl: res.explorerUrl };
    }

    const authCredential = `Payment method="stellar", intent="charge", network="${challenge.network}", txHash="${payTx.txHash}", amount="${challenge.amountUnits.toString()}", asset="${challenge.asset}", recipient="${challenge.recipient}"`;
    const paidRes = await fetchImpl(options.url, {
      method,
      headers: {
        ...baseHeaders,
        Authorization: authCredential,
      },
      body: method === "GET" || method === "HEAD" ? undefined : options.body,
      redirect: "error",
    });
    const paidBody = await paidRes.text();
    return {
      paid: paidRes.ok,
      protocol: "mpp-charge",
      challenge,
      status: paidRes.status,
      contentType: paidRes.headers.get("content-type") ?? "",
      body: paidBody,
      txHash: payTx.txHash,
      explorerUrl: payTx.explorerUrl,
    };
  }

  // =========================================================================
  // RAIL 3: MPP Payment Channel (intent="channel", including Mode A SSE!)
  // =========================================================================
  if (challenge.protocol !== "mpp-channel") {
    throw new Error(`Unsupported payment protocol: ${String((challenge as { protocol?: unknown }).protocol)}`);
  }
  const gatewayOrigin = new URL(options.url).origin;
  const pathname = new URL(options.url).pathname;
  const sdkClient = new InferenxClient({
    gatewayUrl: gatewayOrigin,
    network: net.network,
    rpcUrl: net.rpcUrl,
    networkPassphrase: net.networkPassphrase,
    fetchImpl,
  });

  let activeChannelId = options.channelId ?? challenge.channelId ?? "";
  let activeCommitmentKeypair = options.commitmentKeypair;
  let openedNewChannel = false;
  let openTxHash: string | undefined;
  let openExplorerUrl: string | undefined;
  let openContractUrl: string | undefined;
  let usedSponsored = false;
  let feeChargedUnits: string | undefined;

  // Resolve asset cleanly: Mainnet defaults strictly to USDC (not XLM); Testnet defaults to XLM.
  const preferredAssetCode =
    options.assetCode?.trim() || (net.network === "mainnet" ? "USDC" : "XLM");
  const normalizedRequestedCode =
    preferredAssetCode.toUpperCase() === "NATIVE" || preferredAssetCode.toUpperCase() === "XLM"
      ? "XLM"
      : preferredAssetCode.toUpperCase() === "USDE"
        ? "USDe"
        : preferredAssetCode.toUpperCase();
  const knownAssets = net.network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
  let resolvedAssetCode = normalizedRequestedCode;
  let resolvedAssetContractId = challenge.asset;
  let resolvedAssetIssuer: string | undefined;

  const catalogMatch = knownAssets.find(
    (a) => a.code.toUpperCase() === normalizedRequestedCode.toUpperCase(),
  );
  if (catalogMatch) {
    resolvedAssetCode = catalogMatch.code;
    resolvedAssetContractId = catalogMatch.contractId;
    resolvedAssetIssuer = catalogMatch.issuer || undefined;
  }

  // Probe /health & /v1/assets so checkout honors live asset contracts (e.g. Mainnet XLM/EURC/USDe)
  // and automatically bakes in Fee-Bumped zero-XLM sponsorship on Mainnet when available.
  let gatewayHealth: {
    channelFactoryContract?: string;
    defaultAssetContract?: string;
    gatewayRecipientPublicKey?: string;
    minRefundWaitingPeriodLedgers?: number;
    feeBumpSponsorAvailable?: boolean;
    minSponsoredDepositUnits?: string;
  } = {};
  try {
    gatewayHealth = (await sdkClient.getHealth()) as typeof gatewayHealth;
  } catch {
    // Fallback to 402 challenge header fields
  }
  try {
    const assetsPayload = (await sdkClient.listAssets()) as {
      data?: Array<{
        code: string;
        contractId: string;
        issuer?: string;
        enabled?: boolean;
        allowlisted?: boolean;
      }>;
    };
    const liveAsset = assetsPayload.data?.find(
      (a) =>
        a.code.toUpperCase() === normalizedRequestedCode.toUpperCase() &&
        a.enabled !== false &&
        a.allowlisted !== false,
    );
    if (liveAsset) {
      resolvedAssetCode = liveAsset.code;
      resolvedAssetContractId = liveAsset.contractId;
      resolvedAssetIssuer = liveAsset.issuer || undefined;
    } else if (options.assetCode) {
      const supported = (assetsPayload.data ?? [])
        .filter((a) => a.enabled !== false)
        .map((a) => a.code)
        .join(", ");
      throw new Error(
        `Asset "${options.assetCode}" is not enabled on ${gatewayOrigin}. Supported: ${supported || "USDC"}`,
      );
    }
  } catch (err) {
    if (options.assetCode && err instanceof Error && err.message.includes("is not enabled on")) {
      throw err;
    }
  }

  if (!activeChannelId || !activeCommitmentKeypair) {
    const factoryId = challenge.factory ?? gatewayHealth.channelFactoryContract;
    const recipient = challenge.recipient || gatewayHealth.gatewayRecipientPublicKey || "";
    if (!factoryId || !resolvedAssetContractId || !recipient) {
      throw new Error("MPP channel 402 challenge missing factory, asset, or recipient attributes.");
    }
    if (!STELLAR_ADDRESS_RE.test(recipient)) {
      throw new Error(`Invalid Stellar recipient address in MPP challenge: "${recipient}"`);
    }
    // CRIT-1 & HIGH-4: Enforce trusted factory and asset contract allowlists before signing Factory::open.
    assertAllowedFactoryContract(net.network, factoryId, options);
    assertAllowedAssetContract(net.network, resolvedAssetContractId, options);

    const minSponsoredUnits = gatewayHealth.minSponsoredDepositUnits
      ? BigInt(gatewayHealth.minSponsoredDepositUnits)
      : net.network === "mainnet"
        ? 500_000n
        : 100_000n;

    // Auto-enable Gateway Fee-Bump sponsorship on Mainnet EOA opens when available & not opted out,
    // so agents holding USDC with 0 spendable XLM can open channels with zero extra flags.
    const wantSponsored =
      !options.walletContractId &&
      !options.noSponsored &&
      (Boolean(options.sponsored) ||
        (net.network === "mainnet" && Boolean(gatewayHealth.feeBumpSponsorAvailable)));

    const defaultDepositUnits =
      net.network === "mainnet"
        ? challenge.amountUnits > minSponsoredUnits
          ? challenge.amountUnits * 2n
          : minSponsoredUnits // 0.05 USDC default on Mainnet (satisfies MIN_SPONSORED_DEPOSIT_UNITS)
        : challenge.amountUnits > 1_000_000n
          ? challenge.amountUnits * 2n
          : 1_000_000n;

    const depositUnits = options.channelDepositUnits ?? defaultDepositUnits;
    if (depositUnits > maxAmountUnits) {
      throw new Error(
        `Channel deposit (${depositUnits.toString()} units) exceeds --max-amount cap (${maxAmountUnits.toString()} units).`,
      );
    }

    const effectiveSponsored = wantSponsored && depositUnits >= minSponsoredUnits;
    if (options.sponsored && !gatewayHealth.feeBumpSponsorAvailable) {
      throw new Error(
        `--sponsored was requested, but ${gatewayOrigin}/health reports feeBumpSponsorAvailable=false.`,
      );
    }
    if (options.sponsored && depositUnits < minSponsoredUnits) {
      throw new Error(
        `--sponsored deposit (${depositUnits.toString()} units) is below gateway minimum (${minSponsoredUnits.toString()} units).`,
      );
    }

    const newCommitKp = Keypair.random();
    const rawWaitLedgers =
      gatewayHealth.minRefundWaitingPeriodLedgers ?? (net.network === "mainnet" ? 17_280 : 10);
    const maxAllowedWait = MAX_REFUND_WAITING_PERIOD_LEDGERS[net.network];
    if (
      !Number.isInteger(rawWaitLedgers) ||
      rawWaitLedgers < 1 ||
      rawWaitLedgers > maxAllowedWait
    ) {
      throw new Error(
        `Security block: gateway advertised unsafe refund waiting period (${String(rawWaitLedgers)} ledgers; max allowed on ${net.network} is ${maxAllowedWait} ledgers).`,
      );
    }
    const waitLedgers = rawWaitLedgers;

    if (options.walletContractId) {
      if (!options.agentKeypair || !options.funderKeypair) {
        throw new Error(
          "Opening an MPP channel from a Smart Account requires --agent-secret and a gas submitter (--funder-secret / --source).",
        );
      }
      options.onStatus?.(
        `Opening ${depositUnits.toString()}-unit ${resolvedAssetCode} channel from Smart Account ${options.walletContractId} -> merchant ${recipient}...`,
      );
      const opened = await openChannelFromSmartWallet({
        net,
        walletContractId: options.walletContractId,
        agentKeypair: options.agentKeypair,
        submitterKeypair: options.funderKeypair,
        factoryContractId: factoryId,
        assetContractId: resolvedAssetContractId,
        commitmentKeypair: newCommitKp,
        recipientPublicKey: recipient,
        initialDepositUnits: depositUnits,
        refundWaitingPeriodLedgers: waitLedgers,
      });
      await sdkClient
        .registerChannel({
          channelId: opened.channelId,
          commitmentKey: newCommitKp.publicKey(),
          assetCode: resolvedAssetCode,
          openTxHash: opened.txHash,
        })
        .catch((err: unknown) => {
          throw new ChannelRegistrationError({ ...opened, commitmentKeypair: newCommitKp }, err);
        });
      activeChannelId = opened.channelId;
      activeCommitmentKeypair = newCommitKp;
      openedNewChannel = true;
      openTxHash = opened.txHash;
      openExplorerUrl = opened.explorerUrl;
      openContractUrl = opened.contractUrl;
    } else {
      if (!options.funderKeypair) {
        throw new Error(
          "Opening an MPP channel requires --funder-secret / --source (or --wallet + --agent-secret).",
        );
      }
      options.onStatus?.(
        effectiveSponsored
          ? `Opening ${depositUnits.toString()}-unit ${resolvedAssetCode} channel via Gateway Fee-Bump (0 XLM gas)...`
          : `Opening ${depositUnits.toString()}-unit ${resolvedAssetCode} channel on-chain...`,
      );
      const opened = await sdkClient.openChannel({
        factoryContractId: factoryId,
        assetContractId: resolvedAssetContractId,
        assetCode: resolvedAssetCode,
        assetIssuer: resolvedAssetIssuer,
        funderKeypair: options.funderKeypair,
        commitmentKeypair: newCommitKp,
        recipientPublicKey: recipient,
        initialDepositUnits: depositUnits,
        refundWaitingPeriodLedgers: waitLedgers,
        sponsored: effectiveSponsored,
      });
      activeChannelId = opened.channelId;
      activeCommitmentKeypair = newCommitKp;
      openedNewChannel = true;
      openTxHash = opened.txHash;
      openExplorerUrl = opened.explorerUrl;
      openContractUrl = opened.contractUrl;
      usedSponsored = Boolean(opened.sponsored);
      feeChargedUnits = opened.feeChargedUnits;
    }
  }

  const buildAuthRetryHeaders = (): Record<string, string> => ({
    ...baseHeaders,
    "x-inferenx-channel-id": activeChannelId,
    "x-mpp-mode": "stream-checkpoint",
    ...signChannelAuthHeaders({
      method,
      path: pathname,
      channelId: activeChannelId,
      commitmentKeypair: activeCommitmentKeypair!,
      body: options.body ?? "",
    }),
  });

  // If we opened a fresh channel (or server didn't yet see channelId), probe once with channel headers to get exact requiredCumulativeUnits
  let requiredCumulative = challenge.requiredCumulativeUnits;
  let retryRes = await fetchImpl(options.url, {
    method,
    headers: buildAuthRetryHeaders(),
    body: method === "GET" || method === "HEAD" ? undefined : options.body,
    redirect: "error",
  });

  if (retryRes.status === 402) {
    const secondBody = await retryRes.text();
    try {
      const parsed = JSON.parse(secondBody) as { requiredCumulativeUnits?: string };
      if (parsed.requiredCumulativeUnits) {
        requiredCumulative = BigInt(parsed.requiredCumulativeUnits);
      }
    } catch {
      // Fallback to header amount
    }
    const commitAmount = requiredCumulative ?? challenge.amountUnits;
    if (commitAmount <= 0n) {
      throw new Error(`Received 402 without a valid requiredCumulativeUnits: ${secondBody}`);
    }
    if (commitAmount > maxAmountUnits) {
      throw new Error(
        `MPP commitment (${commitAmount.toString()} units) exceeds --max-amount cap (${maxAmountUnits.toString()} units).`,
      );
    }

    options.onStatus?.(
      `Signing off-chain Ed25519 commitment (${commitAmount.toString()} units) on ${activeChannelId}...`,
    );
    await sdkClient.submitCommitment(activeChannelId, commitAmount, activeCommitmentKeypair);

    retryRes = await fetchImpl(options.url, {
      method,
      headers: buildAuthRetryHeaders(),
      body: method === "GET" || method === "HEAD" ? undefined : options.body,
      redirect: "error",
    });
  }

  const contentType = retryRes.headers.get("content-type") ?? "";
  const checkpoints: MppCheckpointEvent[] = [];
  let receipt: SignedMppReceipt | null = null;
  let receiptVerified = false;
  let bodyOut = "";
  const expectedGatewayPublicKey =
    challenge.recipient || gatewayHealth.gatewayRecipientPublicKey || undefined;

  if (retryRes.ok && contentType.includes("text/event-stream") && retryRes.body) {
    const streamed = await consumeMppSseStream(
      retryRes,
      activeChannelId,
      activeCommitmentKeypair,
      sdkClient,
      maxAmountUnits,
      expectedGatewayPublicKey,
    );
    bodyOut = streamed.bodyOut;
    checkpoints.push(...streamed.checkpoints);
    receipt = streamed.receipt;
    receiptVerified = streamed.receiptVerified;
  } else {
    bodyOut = await retryRes.text();
    const receiptHeader = retryRes.headers.get("x-inferenx-receipt");
    if (receiptHeader) {
      try {
        receipt = JSON.parse(receiptHeader) as SignedMppReceipt;
        // R3-LOW-1: Fail closed when expectedGatewayPublicKey cannot be pinned.
        receiptVerified = expectedGatewayPublicKey
          ? verifyReceipt(receipt, expectedGatewayPublicKey)
          : false;
      } catch {
        // Ignore malformed receipt header
      }
    }
  }

  let closedChannelTxHash: string | undefined;
  let closeExplorerUrl: string | undefined;
  if (options.autoClose && activeChannelId && activeCommitmentKeypair) {
    options.onStatus?.(`Cooperatively closing channel ${activeChannelId}...`);
    const closed = await sdkClient.closeChannel(activeChannelId, activeCommitmentKeypair);
    closedChannelTxHash = typeof closed.txHash === "string" ? closed.txHash : undefined;
    closeExplorerUrl = typeof closed.explorerUrl === "string" ? closed.explorerUrl : undefined;
  }

  return {
    paid: retryRes.ok,
    protocol: "mpp-channel",
    challenge,
    network: net.network,
    assetCode: resolvedAssetCode,
    assetContractId: resolvedAssetContractId,
    status: retryRes.status,
    contentType,
    body: bodyOut,
    txHash: openTxHash,
    explorerUrl: openExplorerUrl,
    contractUrl: openContractUrl,
    sponsored: usedSponsored,
    feeChargedUnits,
    channelId: activeChannelId,
    // LOW-3: Omit commitmentSecret when the channel was already cooperatively closed.
    commitmentSecret: closedChannelTxHash ? undefined : activeCommitmentKeypair.secret(),
    openedNewChannel,
    closedChannelTxHash,
    closeExplorerUrl,
    checkpoints,
    receipt,
    receiptVerified,
  };
}
