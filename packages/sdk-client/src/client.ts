import {
  CostLimitNoticeSchema,
  formatCostLimitNotice,
  MppCheckpointEventSchema,
  SignedMppReceiptSchema,
  assertSecureOrLocalUrl,
  calculateTokenCostUnits,
  planPayout,
  signChannelAuthHeaders,
  verifyReceipt,
  type ChatContentPart,
  type CostLimitNotice,
  type L1Network,
  type MppCheckpointEvent,
  type PayoutLog,
  type PayoutRecord,
  type SignedMppReceipt,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import {
  buildSignedOpenChannelTx,
  closeStartOnChain,
  openChannelOnChain,
  refundChannelOnChain,
  signChannelCommitment,
  topUpChannelOnChain,
  type RpcFallbackEvent,
  type RpcNetworkConfig,
  type TrustlineCreatedEvent,
} from "./channel-rpc.js";

export type CommitmentSignerFn = (
  channelId: string,
  cumulativeAmountUnits: bigint,
  commitmentKeypair: Keypair,
) => Promise<string>;

export interface ClientRetryEvent {
  operation: string;
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  reason: string;
}

export interface InferenxClientOptions {
  gatewayUrl: string;
  /** Default `maxCostUnitsPerRequest` for every request this client makes. */
  maxCostUnitsPerRequest?: bigint;
  network?: L1Network;
  rpcUrl?: string;
  fallbackRpcUrl?: string;
  networkPassphrase?: string;
  fetchImpl?: typeof fetch;
  onRetry?: (event: ClientRetryEvent) => void;
  onRpcFallback?: (event: RpcFallbackEvent) => void;
  onTrustlineCreated?: (event: TrustlineCreatedEvent) => void;
  /**
   * Optional custom commitment signer override (defaults to Contract prepare_commitment simulation).
   */
  commitmentSigner?: CommitmentSignerFn;
  /**
   * Remembers across restarts what closing a channel already signed on top of its requests, for
   * example `createFilePayoutLog(dir)`. Unset: remembered only as long as this client exists.
   */
  payoutLog?: PayoutLog;
}

export interface OpenChannelParams {
  factoryContractId: string;
  assetContractId: string;
  assetCode?: string;
  assetIssuer?: string;
  funderKeypair: Keypair;
  commitmentKeypair?: Keypair;
  recipientPublicKey: string;
  initialDepositUnits: bigint;
  refundWaitingPeriodLedgers?: number;
  /**
   * Called as soon as the channel exists on-chain, before it is registered with the gateway. Save
   * the keys here: if registration fails they are the only way to reach the deposit.
   */
  onOpened?: (channel: OpenedChannel) => void | Promise<void>;
  /** Skip POST /v1/channels/register (useful for fast unilateral dispute tests with short wait periods). */
  skipRegister?: boolean;
  /** Wrap signed Factory::open tx in a gateway Stellar FeeBumpTransaction (0 XLM gas spent by funder). */
  sponsored?: boolean;
}

export interface OpenedChannel {
  channelId: string;
  txHash: string;
  explorerUrl: string;
  contractUrl: string;
  commitmentKeypair: Keypair;
  sponsored?: boolean;
  feeChargedUnits?: string;
}

/**
 * The channel is open and funded on-chain, but the gateway did not register it. Keep
 * `channel.commitmentKeypair` and call `registerChannel()` again; the deposit is not lost.
 */
export class ChannelRegistrationError extends Error {
  constructor(
    readonly channel: OpenedChannel,
    cause: unknown,
  ) {
    super(
      `Channel ${channel.channelId} was opened and funded, but registering it with the gateway failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
    this.name = "ChannelRegistrationError";
  }
}

export interface StreamChatParams {
  channelId: string;
  commitmentKeypair: Keypair;
  model: string;
  messages: Array<{ role: "system" | "user" | "assistant" | "tool"; content: string | ChatContentPart[] }>;
  maxTokens?: number;
  temperature?: number;
  mode?: "stream-checkpoint" | "turn-based";
  expectedGatewayPublicKey?: string;
  /**
   * Most this request may cost, in base units. The gateway stops an answer that reaches it and
   * explains why in `costLimit`; a request it cannot cover at all throws `CostLimitError`.
   * The client also refuses to sign for more. Unset: answers are never stopped for cost, and only
   * a price-based ceiling on signatures applies.
   */
  maxCostUnitsPerRequest?: bigint;
  /** Maximum single checkpoint delta allowed to be auto-signed (default 2_000_000n = $0.20). */
  maxDeltaUnitsPerCheckpoint?: bigint;
  onToken?: (token: string) => void;
  onCheckpoint?: (checkpoint: MppCheckpointEvent) => void;
  onReceipt?: (receipt: SignedMppReceipt, verified: boolean) => void;
  onCostLimit?: (notice: CostLimitNotice) => void;
  /** Gives the request up. Nothing more is signed for it, and the gateway bills what was written so far. */
  signal?: AbortSignal;
}

export interface StreamChatResult {
  content: string;
  finishReason: string;
  checkpoints: MppCheckpointEvent[];
  receipt: SignedMppReceipt | null;
  receiptVerified: boolean;
  /** Set when `maxCostUnitsPerRequest` cut the answer short (`finishReason` is "cost_limit"). */
  costLimit: CostLimitNotice | null;
}

/** The gateway refused a request before running it because its cost limit was too low. */
export class CostLimitError extends Error {
  constructor(readonly notice: CostLimitNotice) {
    super(formatCostLimitNotice(notice));
    this.name = "CostLimitError";
  }
}

export interface GenerateImageParams {
  channelId: string;
  commitmentKeypair: Keypair;
  model: string;
  prompt: string;
  n?: number;
  aspectRatio?: string;
  resolution?: string;
  size?: string;
  responseFormat?: "b64_json" | "url";
  expectedGatewayPublicKey?: string;
  maxCostUnitsPerRequest?: bigint;
  maxDeltaUnitsPerCheckpoint?: bigint;
}

export interface GenerateImageResult {
  id: string;
  model: string;
  provider: string;
  data: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
  usage: {
    images: number;
    cost_units: string;
    cost_usd: string;
    modality: string;
  };
  receipt: SignedMppReceipt | null;
  receiptVerified: boolean;
}

const DEFAULT_MAX_COST_UNITS_PER_REQUEST = 10_000_000n;
const DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT = 2_000_000n;

// Default per-request cap: a multiple of the request's quoted worst-case price, within these bounds.
// The margin is wide because one signature covers the whole channel: when separate signers share it,
// a signer can end up authorizing its siblings' usage too, and cannot tell that from overcharging.
const DEFAULT_COST_CAP_MULTIPLIER = 16n;
const MIN_DEFAULT_COST_CAP_UNITS = 500_000n; // $0.05
const GATEWAY_DEFAULT_OUTPUT_TOKENS = 2048;
const MODEL_PRICE_CACHE_MS = 10 * 60 * 1000;
/** Assets worth at least about $1, where USD prices are a safe upper bound in asset units. */
const USD_PRICED_ASSETS = new Set(["USDC", "PYUSD", "USDT0", "USDE", "EURC"]);
const MAX_402_ATTEMPTS = 20;
const MAX_COMMIT_ATTEMPTS = 5;
const RETRYABLE_COMMIT_STATUSES = new Set([429, 500, 502, 503, 504]);

interface CatalogEntry {
  id?: string;
  inputPriceUnitsPer1M?: string;
  outputPriceUnitsPer1M?: string;
  priceUnitsPerImage?: string;
}

/** Tracks what a single request may authorize. */
interface SpendGuard {
  channelId: string;
  commitmentKeypair: Keypair;
  /** Verified cumulative total when the request started. */
  baselineUnits: bigint;
  maxCostUnits: bigint;
  maxDeltaUnits: bigint;
  /** Set when the caller can give the request up. */
  signal?: AbortSignal;
  /** True when the caller set `maxCostUnitsPerRequest`. */
  explicitCap: boolean;
  /** One request has one cost, however many receipts the gateway sends for it. */
  costRecorded?: boolean;
  release: () => void;
}

function readReceiptHeader(res: Response): SignedMppReceipt | null {
  try {
    const parsed = SignedMppReceiptSchema.safeParse(JSON.parse(res.headers.get("x-inferenx-receipt") ?? "null"));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Reads the notice the gateway attaches when a cost limit shaped an answer. */
function readCostLimitNotice(payload: unknown): CostLimitNotice | null {
  const raw = (payload as { inferenx_cost_limit?: unknown } | null)?.inferenx_cost_limit;
  if (raw === undefined) return null;
  const parsed = CostLimitNoticeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

async function throwIfCostLimited(res: Response): Promise<void> {
  if (res.status !== 400) return;
  const parsed = CostLimitNoticeSchema.safeParse(await res.clone().json().catch(() => null));
  if (parsed.success) throw new CostLimitError(parsed.data);
}

/** Adds a cost limit to a JSON request body, keeping a lower one the caller already set. */
function applyCostLimit(
  body: string,
  limit: bigint | undefined,
): { body: string; limit: bigint | undefined } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return { body, limit };
  }
  const own = /^[1-9]\d*$/.test(String(parsed.max_cost_units))
    ? BigInt(String(parsed.max_cost_units))
    : undefined;
  if (limit === undefined || (own !== undefined && own <= limit)) return { body, limit: own };
  return { body: JSON.stringify({ ...parsed, max_cost_units: limit.toString() }), limit };
}

export class InferenxClient {
  private readonly gatewayUrl: string;
  private readonly net: RpcNetworkConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly onRetry?: (event: ClientRetryEvent) => void;
  private readonly commitmentSigner: CommitmentSignerFn;
  private readonly defaultMaxCostUnits: bigint | undefined;
  private readonly knownCommitmentKeys = new Map<string, Keypair>();
  private readonly lastSignedUnits = new Map<string, bigint>();
  /** Totals whose signature has left this client, confirmed or not. */
  private readonly sentUnits = new Map<string, bigint>();
  private readonly commitChains = new Map<string, Promise<unknown>>();
  private readonly inFlightStreams = new Map<string, number>();
  /**
   * Highest cumulative total the caps of requests now in flight allow. Pooling them
   * per channel keeps parallel calls from counting each other's spend against their own cap.
   */
  private readonly spendCeilings = new Map<string, bigint>();
  /** Signed total when this client started on a channel, plus what its own requests cost since. */
  private readonly accountedUnits = new Map<string, bigint>();
  /** What requests agreed to, apart from what closing or settling signed on top of it. */
  private readonly payouts = new Map<string, PayoutRecord>();
  private readonly payoutLog?: PayoutLog;
  private readonly channelAssets = new Map<string, string>();
  private readonly catalogs = new Map<string, { at: number; data: Promise<CatalogEntry[]> }>();

  /**
   * Cryptographically verifies that this commitment keypair previously signed `claimedUnits`
   * by checking the gateway-supplied Ed25519 signature against deterministic RFC 8032 output.
   * Prevents a malicious gateway from spoofing a high baseline after a signer restart to bypass spend caps.
   */
  private async verifyOwnedCommitmentProof(
    channelId: string,
    claimedUnits: bigint,
    claimedSignatureHex: string | undefined,
    commitmentKeypair: Keypair,
  ): Promise<boolean> {
    if (claimedUnits <= 0n || !claimedSignatureHex || !/^[0-9a-f]{128}$/i.test(claimedSignatureHex)) {
      return false;
    }
    try {
      const expectedSig = await this.commitmentSigner(channelId, claimedUnits, commitmentKeypair);
      return expectedSig.toLowerCase() === claimedSignatureHex.toLowerCase();
    } catch {
      return false;
    }
  }

  /**
   * Hydrates `lastSignedUnits` once on first use of a channel after a signer restart,
   * strictly verifying the gateway's `latestSignatureHex` against our own deterministic Ed25519 signature.
   */
  private async hydrateVerifiedBaseline(
    channelId: string,
    commitmentKeypair: Keypair,
  ): Promise<bigint> {
    const existing = this.lastSignedUnits.get(channelId);
    if (existing !== undefined) return existing;
    try {
      const status = await this.getChannelStatus(channelId);
      if (typeof status.assetCode === "string") {
        this.channelAssets.set(channelId, status.assetCode);
      }
      const claimed = BigInt(String(status.latestCommittedUnits ?? "0"));
      const sig = typeof status.latestSignatureHex === "string" ? status.latestSignatureHex : undefined;
      if (claimed > 0n && (await this.verifyOwnedCommitmentProof(channelId, claimed, sig, commitmentKeypair))) {
        this.lastSignedUnits.set(channelId, claimed);
        return claimed;
      }
    } catch {
      // Ignore if status fetch fails; 402 path will verify proof when needed
    }
    return 0n;
  }

  constructor(options: InferenxClientOptions) {
    assertSecureOrLocalUrl(options.gatewayUrl);
    this.gatewayUrl = options.gatewayUrl.replace(/\/+$/, "");
    const network: L1Network = options.network ?? "testnet";
    this.net = {
      network,
      rpcUrl:
        options.rpcUrl?.trim() ||
        (network === "mainnet"
          ? "https://mainnet.sorobanrpc.com"
          : "https://soroban-testnet.stellar.org"),
      fallbackRpcUrl:
        options.fallbackRpcUrl?.trim() ||
        (this.gatewayUrl ? `${this.gatewayUrl}/v1/rpc` : undefined),
      networkPassphrase:
        options.networkPassphrase?.trim() ||
        (network === "mainnet"
          ? "Public Global Stellar Network ; September 2015"
          : "Test SDF Network ; September 2015"),
      onRpcFallback: options.onRpcFallback,
      onTrustlineCreated: options.onTrustlineCreated,
    };
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.defaultMaxCostUnits = options.maxCostUnitsPerRequest;
    this.payoutLog = options.payoutLog;
    this.onRetry = options.onRetry;
    this.commitmentSigner =
      options.commitmentSigner ??
      ((channelId, cumulativeAmountUnits, commitmentKeypair) =>
        signChannelCommitment({
          net: this.net,
          channelId,
          cumulativeAmountUnits,
          commitmentKeypair,
        }));
  }

  private assertWithinSpendCap(guard: SpendGuard, requestedCumulative: bigint): void {
    guard.signal?.throwIfAborted();
    if (requestedCumulative <= 0n) {
      throw new Error(`Refusing to sign non-positive commitment (${requestedCumulative.toString()})`);
    }
    const prevSigned = this.lastSignedUnits.get(guard.channelId) ?? guard.baselineUnits;
    const stepDelta = requestedCumulative > prevSigned ? requestedCumulative - prevSigned : 0n;
    if (stepDelta > guard.maxDeltaUnits) {
      throw new Error(
        `Refusing to auto-sign commitment delta ${stepDelta.toString()} units (exceeds maxDeltaUnitsPerCheckpoint=${guard.maxDeltaUnits.toString()})`,
      );
    }
    if (requestedCumulative > this.spendCeiling(guard)) {
      const requestSpend = requestedCumulative - guard.baselineUnits;
      throw new Error(
        `Refusing to auto-sign total request spend ${requestSpend.toString()} units (exceeds maxCostUnitsPerRequest=${guard.maxCostUnits.toString()}${guard.explicitCap ? "" : ", the default for this model and maxTokens; set maxCostUnitsPerRequest to change it"})`,
      );
    }
  }

  private resolveCostLimit(requested: bigint | undefined): bigint | undefined {
    const limit = requested ?? this.defaultMaxCostUnits;
    if (limit !== undefined && limit <= 0n) {
      throw new Error(`maxCostUnitsPerRequest must be greater than zero (got ${limit}).`);
    }
    return limit;
  }

  private spendCeiling(guard: SpendGuard): bigint {
    const own = guard.baselineUnits + guard.maxCostUnits;
    return this.spendCeilings.get(guard.channelId) ?? own;
  }

  /**
   * Remembers what a request cost. The end of an answer can cost a little more than was signed while
   * it streamed, and the gateway asks for the rest with the next request. That is not a cost of the
   * next request. Only one verified receipt counts, and never for more than the request's own limit,
   * so whatever a gateway sends, it cannot get more signed than the limits of all requests together.
   */
  private recordCost(guard: SpendGuard, receipt: SignedMppReceipt | null, verified: boolean): void {
    if (!receipt || !verified || guard.costRecorded || receipt.channelId !== guard.channelId) return;
    guard.costRecorded = true;
    const cost = BigInt(receipt.costUnits);
    const counted = cost < guard.maxCostUnits ? cost : guard.maxCostUnits;
    this.accountedUnits.set(guard.channelId, (this.accountedUnits.get(guard.channelId) ?? 0n) + counted);
  }

  /** The highest total signed for a channel, whether or not its gateway confirmed it. It can collect no more. */
  async signedUnits(channelId: string, commitmentKeypair: Keypair): Promise<bigint> {
    const confirmed = await this.hydrateVerifiedBaseline(channelId, commitmentKeypair);
    const sent = this.sentUnits.get(channelId) ?? 0n;
    return sent > confirmed ? sent : confirmed;
  }

  /** Starts accounting for one request. Always call `release()` when it ends. */
  private async openSpendGuard(params: {
    channelId: string;
    commitmentKeypair: Keypair;
    path: string;
    body: string | undefined;
    maxCostUnitsPerRequest?: bigint;
    maxDeltaUnitsPerCheckpoint?: bigint;
    signal?: AbortSignal;
  }): Promise<SpendGuard> {
    const { channelId } = params;
    this.knownCommitmentKeys.set(channelId, params.commitmentKeypair);
    this.inFlightStreams.set(channelId, (this.inFlightStreams.get(channelId) ?? 0) + 1);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      const remaining = (this.inFlightStreams.get(channelId) ?? 1) - 1;
      if (remaining > 0) {
        this.inFlightStreams.set(channelId, remaining);
      } else {
        this.inFlightStreams.delete(channelId);
        this.spendCeilings.delete(channelId);
      }
    };

    try {
      const explicitCap = params.maxCostUnitsPerRequest !== undefined;
      await this.hydrateVerifiedBaseline(channelId, params.commitmentKeypair);
      const maxCostUnits =
        params.maxCostUnitsPerRequest ??
        (await this.estimateDefaultCostCap(channelId, params.path, params.body));
      // Read after every await: a sibling may have signed in the meantime.
      const signedUnits = this.lastSignedUnits.get(channelId) ?? 0n;
      const accounted = this.accountedUnits.get(channelId);
      if (accounted === undefined) this.accountedUnits.set(channelId, signedUnits);
      const baselineUnits = accounted !== undefined && accounted > signedUnits ? accounted : signedUnits;
      const pooled = this.spendCeilings.get(channelId) ?? baselineUnits;
      this.spendCeilings.set(channelId, pooled + maxCostUnits);
      return {
        channelId,
        commitmentKeypair: params.commitmentKeypair,
        baselineUnits,
        maxCostUnits,
        maxDeltaUnits: params.maxDeltaUnitsPerCheckpoint ?? DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT,
        explicitCap,
        signal: params.signal,
        release,
      };
    } catch (err) {
      release();
      throw err;
    }
  }

  /**
   * Bounds a request by its own worst-case price instead of a flat amount. Falls back to the flat
   * ceiling when the price is unknown or the channel's asset is not worth about a dollar.
   */
  private async estimateDefaultCostCap(
    channelId: string,
    path: string,
    body: string | undefined,
  ): Promise<bigint> {
    try {
      if (!body || !(await this.hasUsdPricedUnits(channelId))) {
        return DEFAULT_MAX_COST_UNITS_PER_REQUEST;
      }
      const request = JSON.parse(body) as {
        model?: string;
        max_tokens?: number;
        max_completion_tokens?: number;
        n?: number;
      };
      const isImage = path.endsWith("/images/generations");
      const entry = (await this.loadCatalog(isImage)).find((m) => m.id === request.model);
      let quoted: bigint;
      if (isImage) {
        if (!entry?.priceUnitsPerImage) return DEFAULT_MAX_COST_UNITS_PER_REQUEST;
        quoted = BigInt(entry.priceUnitsPerImage) * BigInt(request.n ?? 1);
      } else {
        if (!entry?.inputPriceUnitsPer1M || !entry.outputPriceUnitsPer1M) {
          return DEFAULT_MAX_COST_UNITS_PER_REQUEST;
        }
        // Two bytes per token over-counts prompts in practice; the multiplier absorbs the rest.
        quoted = calculateTokenCostUnits(
          Math.ceil(new TextEncoder().encode(body).length / 2),
          request.max_completion_tokens ?? request.max_tokens ?? GATEWAY_DEFAULT_OUTPUT_TOKENS,
          BigInt(entry.inputPriceUnitsPer1M),
          BigInt(entry.outputPriceUnitsPer1M),
        );
      }
      const cap = quoted * DEFAULT_COST_CAP_MULTIPLIER;
      if (cap < MIN_DEFAULT_COST_CAP_UNITS) return MIN_DEFAULT_COST_CAP_UNITS;
      return cap < DEFAULT_MAX_COST_UNITS_PER_REQUEST ? cap : DEFAULT_MAX_COST_UNITS_PER_REQUEST;
    } catch {
      return DEFAULT_MAX_COST_UNITS_PER_REQUEST;
    }
  }

  private async hasUsdPricedUnits(channelId: string): Promise<boolean> {
    // The gateway pegs every Testnet asset to $1.
    if (this.net.network === "testnet") return true;
    if (!this.channelAssets.has(channelId)) {
      const status = await this.getChannelStatus(channelId);
      this.channelAssets.set(channelId, String(status.assetCode ?? ""));
    }
    return USD_PRICED_ASSETS.has((this.channelAssets.get(channelId) ?? "").toUpperCase());
  }

  private loadCatalog(images: boolean): Promise<CatalogEntry[]> {
    const key = images ? "images" : "chat";
    const cached = this.catalogs.get(key);
    if (cached && Date.now() - cached.at < MODEL_PRICE_CACHE_MS) return cached.data;
    const data = (images ? this.listImageModels() : this.listModels()).then((res) =>
      Array.isArray(res.data) ? (res.data as CatalogEntry[]) : [],
    );
    this.catalogs.set(key, { at: Date.now(), data });
    data.catch(() => this.catalogs.delete(key));
    return data;
  }

  /**
   * Accepts a higher signed total from another signer of this channel, but only with our own
   * signature as proof. Raises this request's limits by exactly what was already signed elsewhere.
   */
  private async acceptProvenTotal(
    guard: SpendGuard,
    claimedUnits: bigint,
    signatureHex: string | undefined,
  ): Promise<boolean> {
    if (claimedUnits <= (this.lastSignedUnits.get(guard.channelId) ?? 0n)) return false;
    const proven = await this.verifyOwnedCommitmentProof(
      guard.channelId,
      claimedUnits,
      signatureHex,
      guard.commitmentKeypair,
    );
    const current = this.lastSignedUnits.get(guard.channelId) ?? 0n;
    if (!proven || claimedUnits <= current) return false;
    const raisedBy = claimedUnits - current;
    this.lastSignedUnits.set(guard.channelId, claimedUnits);
    guard.baselineUnits += raisedBy;
    this.accountedUnits.set(guard.channelId, (this.accountedUnits.get(guard.channelId) ?? 0n) + raisedBy);
    const pooled = this.spendCeilings.get(guard.channelId);
    if (pooled !== undefined) {
      this.spendCeilings.set(guard.channelId, pooled + raisedBy);
    }
    return true;
  }

  /** Signs and submits a mid-stream checkpoint within the request's spend caps. */
  private async payCheckpoint(guard: SpendGuard, cp: MppCheckpointEvent): Promise<void> {
    if (cp.channelId !== guard.channelId) {
      throw new Error(
        `Refusing to sign checkpoint for mismatched channelId (${cp.channelId} !== ${guard.channelId})`,
      );
    }
    const requiredUnits = BigInt(cp.requiredCumulativeUnits);
    try {
      this.assertWithinSpendCap(guard, requiredUnits);
    } catch (err) {
      // Another signer on this channel may have moved the total on; check before refusing.
      const status = await this.getChannelStatus(guard.channelId).catch(() => null);
      const raised =
        status !== null &&
        (await this.acceptProvenTotal(
          guard,
          BigInt(String(status.latestCommittedUnits ?? "0")),
          typeof status.latestSignatureHex === "string" ? status.latestSignatureHex : undefined,
        ));
      if (!raised) throw err;
      this.assertWithinSpendCap(guard, requiredUnits);
    }
    await this.submitCommitment(guard.channelId, requiredUnits, guard.commitmentKeypair);
  }

  /**
   * Sends a request and pays HTTP 402 challenges until it is accepted, so parallel callers
   * sharing one channel converge. Returns the last response, which is still a 402 when the
   * attempts run out.
   */
  private async sendPaying402(guard: SpendGuard, send: () => Promise<Response>): Promise<Response> {
    let res = await send();
    const maxAttempts = Math.max(
      MAX_402_ATTEMPTS,
      (this.inFlightStreams.get(guard.channelId) ?? 1) + 2,
    );
    for (let attempt = 0; attempt < maxAttempts && res.status === 402; attempt += 1) {
      const challengeText = await res.text();
      const challenge = JSON.parse(challengeText) as {
        requiredCumulativeUnits?: string;
        currentCommittedUnits?: string;
        currentCommittedSignatureHex?: string;
        requiredDeltaUnits?: string;
      };
      if (!challenge.requiredCumulativeUnits) {
        return new Response(challengeText, { status: 402, headers: res.headers });
      }
      if (attempt > 0) {
        // Jitter so separate signer processes sharing a channel do not retry in lockstep.
        await new Promise((r) => setTimeout(r, Math.random() * Math.min(1000, 50 * 2 ** attempt)));
      }

      if (challenge.currentCommittedUnits) {
        await this.acceptProvenTotal(
          guard,
          BigInt(challenge.currentCommittedUnits),
          challenge.currentCommittedSignatureHex,
        );
      }

      const requiredUnits = BigInt(challenge.requiredCumulativeUnits);
      const localCommitted = this.lastSignedUnits.get(guard.channelId) ?? guard.baselineUnits;
      let targetUnits = requiredUnits;

      // Pre-commit headroom for sibling calls, within spend caps. Losing a race means other
      // signers are active too, so widen headroom on each retry.
      const contenders = (this.inFlightStreams.get(guard.channelId) ?? 1) - 1 + attempt;
      if (contenders > 0) {
        const singleDelta =
          challenge.requiredDeltaUnits && BigInt(challenge.requiredDeltaUnits) > 0n
            ? BigInt(challenge.requiredDeltaUnits)
            : requiredUnits > localCommitted
              ? requiredUnits - localCommitted
              : 0n;
        const desired = requiredUnits + singleDelta * BigInt(contenders);
        const capByDelta = localCommitted + guard.maxDeltaUnits;
        const capByRequest = this.spendCeiling(guard);
        const maxSafe = capByDelta < capByRequest ? capByDelta : capByRequest;
        if (desired > targetUnits && maxSafe > targetUnits) {
          targetUnits = desired < maxSafe ? desired : maxSafe;
        }
      }

      this.assertWithinSpendCap(guard, targetUnits);
      await this.submitCommitment(guard.channelId, targetUnits, guard.commitmentKeypair);
      res = await send();
    }
    return res;
  }

  async getHealth(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/health`);
    if (!res.ok) throw new Error(`Gateway /health failed (${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  async listModels(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/models`);
    if (!res.ok) throw new Error(`Gateway /v1/models failed (${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  async listImageModels(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/images/models`);
    if (!res.ok) throw new Error(`Gateway /v1/images/models failed (${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  async listAssets(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/assets`);
    if (!res.ok) throw new Error(`Gateway /v1/assets failed (${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  /**
   * Opens a one-way payment channel on-chain via the ChannelFactory contract
   * and registers it with the Inferenx gateway.
   */
  async openChannel(params: OpenChannelParams): Promise<{
    channelId: string;
    txHash: string;
    explorerUrl: string;
    contractUrl: string;
    commitmentKeypair: Keypair;
    gatewayChannel: Record<string, unknown>;
    sponsored?: boolean;
    feeChargedUnits?: string;
  }> {
    const commitmentKeypair = params.commitmentKeypair ?? Keypair.random();
    const refundWaitingPeriodLedgers =
      params.refundWaitingPeriodLedgers ?? (this.net.network === "mainnet" ? 17_280 : 10);

    let onChain: {
      channelId: string;
      txHash: string;
      explorerUrl: string;
      contractUrl: string;
      sponsored?: boolean;
      feeChargedUnits?: string;
    };

    if (params.sponsored) {
      const { txXdr } = await buildSignedOpenChannelTx({
        net: this.net,
        factoryContractId: params.factoryContractId,
        assetContractId: params.assetContractId,
        funderKeypair: params.funderKeypair,
        commitmentKeypair,
        recipientPublicKey: params.recipientPublicKey,
        initialDepositUnits: params.initialDepositUnits,
        refundWaitingPeriodLedgers,
      });

      const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/sponsor-open`, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ txXdr }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`POST /v1/channels/sponsor-open failed (${res.status}): ${text}`);
      }
      const data = (await res.json()) as {
        channelId: string;
        txHash: string;
        explorerUrl: string;
        contractUrl: string;
        feeChargedUnits?: string;
      };
      onChain = {
        channelId: data.channelId,
        txHash: data.txHash,
        explorerUrl: data.explorerUrl,
        contractUrl: data.contractUrl,
        sponsored: true,
        feeChargedUnits: data.feeChargedUnits,
      };
    } else {
      onChain = await openChannelOnChain({
        net: this.net,
        factoryContractId: params.factoryContractId,
        funderKeypair: params.funderKeypair,
        recipientPublicKey: params.recipientPublicKey,
        assetContractId: params.assetContractId,
        assetCode: params.assetCode,
        assetIssuer: params.assetIssuer,
        initialDepositUnits: params.initialDepositUnits,
        refundWaitingPeriodLedgers,
        commitmentKeypair,
      });
    }

    const channel: OpenedChannel = { ...onChain, commitmentKeypair };
    this.knownCommitmentKeys.set(onChain.channelId, commitmentKeypair);
    this.lastSignedUnits.set(onChain.channelId, 0n);
    await params.onOpened?.(channel);

    let gatewayChannel: Record<string, unknown> = { skipped: true, channelId: onChain.channelId };
    if (!params.skipRegister) {
      try {
        gatewayChannel = await this.registerChannel({
          channelId: onChain.channelId,
          commitmentKey: commitmentKeypair.publicKey(),
          assetCode: params.assetCode,
          openTxHash: onChain.txHash,
        });
      } catch (err) {
        throw new ChannelRegistrationError(channel, err);
      }
    }

    return {
      ...onChain,
      commitmentKeypair,
      gatewayChannel,
    };
  }

  async registerChannel(params: {
    channelId: string;
    commitmentKey: string;
    assetCode?: string;
    openTxHash?: string;
    maxAttempts?: number;
  }): Promise<Record<string, unknown>> {
    const maxAttempts = params.maxAttempts ?? 6;
    const retryDelaysMs = [1_500, 2_500, 4_000, 6_000, 8_000];
    let lastError = "unknown error";

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const regRes = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/register`, {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            channelId: params.channelId,
            commitmentKey: params.commitmentKey,
            assetCode: params.assetCode ?? (this.net.network === "mainnet" ? "USDC" : "XLM"),
            ...(params.openTxHash ? { openTxHash: params.openTxHash } : {}),
          }),
        });
        if (regRes.ok) {
          const regJson = (await regRes.json()) as { channel: Record<string, unknown> };
          return regJson.channel;
        }
        const errBody = await regRes.text();
        lastError = `Gateway channel registration failed (${regRes.status}): ${errBody}`;
        const isTransient =
          regRes.status === 429 ||
          regRes.status === 502 ||
          regRes.status === 503 ||
          regRes.status === 504 ||
          errBody.includes("RPC_UNAVAILABLE");
        if (!isTransient || attempt === maxAttempts) {
          throw new Error(lastError);
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        const isTransient =
          lastError.includes("RPC_UNAVAILABLE") ||
          lastError.includes("(502)") ||
          lastError.includes("(503)") ||
          lastError.includes("(504)") ||
          lastError.includes("(429)") ||
          lastError.toLowerCase().includes("fetch failed") ||
          lastError.toLowerCase().includes("timeout");
        if (!isTransient || attempt === maxAttempts) {
          throw err instanceof Error ? err : new Error(lastError);
        }
      }
      const delayMs = retryDelaysMs[Math.min(attempt - 1, retryDelaysMs.length - 1)]!;
      this.onRetry?.({
        operation: "registerChannel",
        attempt,
        maxAttempts,
        delayMs,
        reason: lastError,
      });
      await new Promise((r) => setTimeout(r, delayMs));
    }

    throw new Error(lastError);
  }

  async getChannelStatus(channelId: string): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}`);
    if (!res.ok) throw new Error(`getChannelStatus failed (${res.status}): ${await res.text()}`);
    return (await res.json()) as Record<string, unknown>;
  }

  async topUpChannel(params: {
    channelId: string;
    funderKeypair: Keypair;
    amountUnits: bigint;
    /** The channel's asset. With it, the transaction may move no other one. */
    assetContractId?: string;
  }): Promise<{ txHash: string; explorerUrl: string }> {
    return topUpChannelOnChain({
      net: this.net,
      channelId: params.channelId,
      funderKeypair: params.funderKeypair,
      amountUnits: params.amountUnits,
      assetContractId: params.assetContractId,
    });
  }

  async closeStart(params: {
    channelId: string;
    funderKeypair: Keypair;
  }): Promise<{ txHash: string; explorerUrl: string }> {
    return closeStartOnChain({
      net: this.net,
      channelId: params.channelId,
      funderKeypair: params.funderKeypair,
    });
  }

  async refundChannel(params: {
    channelId: string;
    funderKeypair: Keypair;
  }): Promise<{ txHash: string; explorerUrl: string }> {
    return refundChannelOnChain({
      net: this.net,
      channelId: params.channelId,
      funderKeypair: params.funderKeypair,
    });
  }

  /** Posts a signed commitment. Commits are idempotent, so transient failures are retried. */
  private async postCommitment(
    channelId: string,
    cumulativeAmountUnits: bigint,
    signatureHex: string,
  ): Promise<Response> {
    const body = JSON.stringify({
      cumulativeAmountUnits: cumulativeAmountUnits.toString(),
      signatureHex,
    });
    for (let attempt = 1; ; attempt += 1) {
      const isLast = attempt >= MAX_COMMIT_ATTEMPTS;
      try {
        const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}/commit`, {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/json" },
          body,
        });
        if (isLast || !RETRYABLE_COMMIT_STATUSES.has(res.status)) return res;
        await res.body?.cancel();
      } catch (err) {
        if (isLast) throw err;
      }
      // 0.1-0.2 s, doubling: all attempts together stay well inside a checkpoint deadline.
      await new Promise((r) => setTimeout(r, 100 * 2 ** (attempt - 1) * (1 + Math.random())));
    }
  }

  /**
   * Signs a total and sends it to the gateway. The SDK does this by itself, a little at a time.
   *
   * Calling it yourself with more than you have used is a prepayment. A normal close pays only the
   * bill, but in a dispute the gateway can only present a total that you signed, and takes the
   * smallest one that covers the bill. It therefore refuses totals far above the bill.
   */
  async submitCommitment(
    channelId: string,
    cumulativeAmountUnits: bigint,
    commitmentKeypair: Keypair,
  ): Promise<Record<string, unknown>> {
    const prevChain = this.commitChains.get(channelId) ?? Promise.resolve();
    const run = async (): Promise<Record<string, unknown>> => {
      const localCommitted = this.lastSignedUnits.get(channelId) ?? 0n;
      if (localCommitted >= cumulativeAmountUnits) {
        return {
          ok: true,
          idempotent: true,
          channelId,
          latestCommittedUnits: localCommitted.toString(),
        };
      }

      const signatureHex = await this.commitmentSigner(
        channelId,
        cumulativeAmountUnits,
        commitmentKeypair,
      );

      if (cumulativeAmountUnits > (this.sentUnits.get(channelId) ?? 0n)) this.sentUnits.set(channelId, cumulativeAmountUnits);
      const res = await this.postCommitment(channelId, cumulativeAmountUnits, signatureHex);

      if (!res.ok) {
        const errText = await res.text();
        try {
          const parsedErr = JSON.parse(errText) as {
            error?: string;
            currentCommittedUnits?: string;
          };
          if (parsedErr.error === "AMOUNT_NOT_INCREASING" && parsedErr.currentCommittedUnits) {
            const current = BigInt(parsedErr.currentCommittedUnits);
            if (current >= cumulativeAmountUnits) {
              return {
                ok: true,
                idempotent: true,
                channelId,
                latestCommittedUnits: current.toString(),
              };
            }
          }
        } catch {
          // fall through to throw
        }
        throw new Error(`submitCommitment failed (${res.status}): ${errText}`);
      }
      const data = (await res.json()) as Record<string, unknown>;
      this.knownCommitmentKeys.set(channelId, commitmentKeypair);
      // Record only what this signer signed; never a gateway-reported total.
      const prev = this.lastSignedUnits.get(channelId) ?? 0n;
      if (cumulativeAmountUnits > prev) {
        this.lastSignedUnits.set(channelId, cumulativeAmountUnits);
      }
      return data;
    };

    const next = prevChain.then(run, run);
    this.commitChains.set(
      channelId,
      next.catch(() => undefined),
    );
    return next;
  }

  /** Pays out what has been billed so far and keeps the channel open. */
  async settleChannel(
    channelId: string,
    commitmentKeypair?: Keypair,
  ): Promise<Record<string, unknown>> {
    return this.requestPayout("settle", channelId, commitmentKeypair);
  }

  /**
   * Closes the channel for exactly what was billed and refunds the rest. Closing a channel that is
   * already closed succeeds with `alreadyClosed: true`.
   */
  async closeChannel(
    channelId: string,
    commitmentKeypair?: Keypair,
    options?: {
      /** @deprecated Ignored: a close never pays more than was billed. */
      exactBilled?: boolean;
      /**
       * Most to sign beyond what this channel's requests agreed to, when the bill came out higher.
       * By default a quarter of that, at least 1_000n and at most 1_000_000n (0.10 USDC), and nothing
       * for a channel that was never used. It is granted once per channel, not once per call. Set
       * `payoutLog` on the client to keep that true after a restart of your program.
       */
      maxShortfallUnits?: bigint;
    },
  ): Promise<Record<string, unknown>> {
    return this.requestPayout("close", channelId, commitmentKeypair, options?.maxShortfallUnits);
  }

  private async requestPayout(
    action: "settle" | "close",
    channelId: string,
    commitmentKeypair: Keypair | undefined,
    maxShortfallUnits?: bigint,
  ): Promise<Record<string, unknown>> {
    const kp = commitmentKeypair ?? this.knownCommitmentKeys.get(channelId);
    const path = `/v1/channels/${channelId}/${action}`;

    for (let attempt = 1; ; attempt += 1) {
      let body: string | undefined;
      if (kp) {
        const status = await this.getChannelStatus(channelId);
        if (action === "close" && status.status === "CLOSED") {
          return {
            ok: true,
            alreadyClosed: true,
            channelId,
            withdrawnUnits: String(status.withdrawnUnits ?? "0"),
          };
        }
        const dueUnits = await this.verifyAmountDue(action, channelId, status, kp, maxShortfallUnits);
        body = JSON.stringify({
          finalCommitmentUnits: dueUnits.toString(),
          finalCommitmentSignatureHex: await this.commitmentSigner(channelId, dueUnits, kp),
        });
      }
      const res = await this.fetchImpl(`${this.gatewayUrl}${path}`, {
        method: "POST",
        redirect: "error",
        headers: {
          ...(body ? { "content-type": "application/json" } : {}),
          ...(kp
            ? signChannelAuthHeaders({
                method: "POST",
                path,
                channelId,
                commitmentKeypair: kp,
                body,
              })
            : {}),
        },
        ...(body ? { body } : {}),
      });
      if (res.ok) return (await res.json()) as Record<string, unknown>;
      const text = await res.text();
      // A request that finished after the status was read raises the bill: sign the new total.
      if (attempt < 3 && text.includes("FINAL_COMMITMENT_BELOW_BILLED")) continue;
      throw new Error(`${action}Channel failed (${res.status}): ${text}`);
    }
  }

  /**
   * Returns what the channel owes, after checking it against what this signer has signed so far.
   * A bill can be slightly above that, because prompts are priced before they are counted, but a
   * gateway asking for much more is refused. Settling can wait for the next payment, so it never
   * signs for more than requests agreed to.
   */
  private async verifyAmountDue(
    action: "settle" | "close",
    channelId: string,
    status: Record<string, unknown>,
    kp: Keypair,
    maxShortfallUnits: bigint | undefined,
  ): Promise<bigint> {
    const billedUnits = BigInt(String(status.billedUnits ?? "0"));
    const withdrawnUnits = BigInt(String(status.withdrawnUnits ?? "0"));
    const committedUnits = BigInt(String(status.latestCommittedUnits ?? "0"));
    const latestSignature =
      typeof status.latestSignatureHex === "string" ? status.latestSignatureHex : undefined;

    let signedUnits = this.lastSignedUnits.get(channelId) ?? 0n;
    if (
      committedUnits > signedUnits &&
      latestSignature &&
      (await this.verifyOwnedCommitmentProof(channelId, committedUnits, latestSignature, kp))
    ) {
      signedUnits = committedUnits;
      this.lastSignedUnits.set(channelId, committedUnits);
    }

    const dueUnits = billedUnits > withdrawnUnits ? billedUnits : withdrawnUnits;
    const { units, record } = planPayout({
      action,
      dueUnits,
      signedUnits,
      provenUnits: this.accountedUnits.get(channelId),
      last: this.payouts.get(channelId) ?? this.payoutLog?.load(channelId),
      maxShortfallUnits,
    });
    // Saved before anything is signed: a run that stops here must not get the extra again.
    if (record.signedUnits > signedUnits) this.payoutLog?.save(channelId, record);
    this.payouts.set(channelId, record);
    return units;
  }

  /**
   * Executes a Mode A (or Mode B) streaming chat completion:
   *  - Attaches ed25519 proof-of-possession auth headers
   *  - Automatically resolves HTTP 402 Payment Required within strict spend-cap guardrails
   *  - Validates `mpp_checkpoint` schema, channelId binding, and spend caps before signing
   *  - Verifies the final `mpp_receipt` ed25519 signature
   */
  async chatCompletionsStream(params: StreamChatParams): Promise<StreamChatResult> {
    const mode = params.mode ?? "stream-checkpoint";
    const maxCostUnits = this.resolveCostLimit(params.maxCostUnitsPerRequest);
    const payload = JSON.stringify({
      model: params.model,
      messages: params.messages,
      max_tokens: params.maxTokens,
      temperature: params.temperature,
      stream: true,
      ...(maxCostUnits !== undefined ? { max_cost_units: maxCostUnits.toString() } : {}),
    });
    const guard = await this.openSpendGuard({
      channelId: params.channelId,
      commitmentKeypair: params.commitmentKeypair,
      path: "/v1/chat/completions",
      body: payload,
      maxCostUnitsPerRequest: maxCostUnits,
      maxDeltaUnitsPerCheckpoint: params.maxDeltaUnitsPerCheckpoint,
      signal: params.signal,
    });

    try {
      const res = await this.sendPaying402(guard, () =>
        this.fetchImpl(`${this.gatewayUrl}/v1/chat/completions`, {
          method: "POST",
          redirect: "error",
          headers: {
            "content-type": "application/json",
            "x-inferenx-channel-id": params.channelId,
            "x-mpp-mode": mode,
            ...signChannelAuthHeaders({
              method: "POST",
              path: "/v1/chat/completions",
              channelId: params.channelId,
              commitmentKeypair: params.commitmentKeypair,
              body: payload,
            }),
          },
          body: payload,
          signal: params.signal,
        }),
      );

      if (!res.ok || !res.body) {
        await throwIfCostLimited(res);
        throw new Error(`chatCompletionsStream failed (${res.status}): ${await res.text()}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "message";
      let content = "";
      let finishReason = "stop";
      let receivedDone = false;
      const checkpoints: MppCheckpointEvent[] = [];
      let receipt: SignedMppReceipt | null = null;
      let receiptVerified = false;
      let costLimit: CostLimitNotice | null = null;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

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
              if (dataStr === "[DONE]") {
                receivedDone = true;
                continue;
              }
              const parsed = JSON.parse(dataStr) as Record<string, unknown>;

              if (currentEvent === "mpp_checkpoint") {
                const cp = MppCheckpointEventSchema.parse(parsed);
                checkpoints.push(cp);
                params.onCheckpoint?.(cp);
                await this.payCheckpoint(guard, cp);
              } else if (currentEvent === "mpp_receipt") {
                receipt = parsed as unknown as SignedMppReceipt;
                receiptVerified = verifyReceipt(receipt, params.expectedGatewayPublicKey);
                this.recordCost(guard, receipt, receiptVerified);
                params.onReceipt?.(receipt, receiptVerified);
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
                  | Array<{ delta?: { content?: string }; finish_reason?: string | null }>
                  | undefined;
                const first = choices?.[0];
                if (first?.delta?.content) {
                  content += first.delta.content;
                  params.onToken?.(first.delta.content);
                }
                if (first?.finish_reason) {
                  finishReason = first.finish_reason;
                }
                const notice = readCostLimitNotice(parsed);
                if (notice) {
                  costLimit = notice;
                  params.onCostLimit?.(notice);
                }
              }
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      if (!receivedDone && !receipt) {
        throw new Error(
          `Upstream stream terminated prematurely without completion or receipt (finishReason=${finishReason}, contentLength=${content.length}).`,
        );
      }

      return {
        content,
        finishReason,
        checkpoints,
        receipt,
        receiptVerified,
        costLimit,
      };
    } finally {
      guard.release();
    }
  }

  /**
   * Generates one or more images via POST /v1/images/generations metered over a Stellar MPP
   * payment channel, automatically signing HTTP 402 commitment challenges within spend caps
   * and verifying the gateway's Ed25519 receipt.
   */
  async generateImage(params: GenerateImageParams): Promise<GenerateImageResult> {
    const requestBody: Record<string, unknown> = {
      model: params.model,
      prompt: params.prompt,
      n: params.n ?? 1,
      response_format: params.responseFormat ?? "b64_json",
    };
    const maxCostUnits = this.resolveCostLimit(params.maxCostUnitsPerRequest);
    if (maxCostUnits !== undefined) requestBody.max_cost_units = maxCostUnits.toString();
    if (params.aspectRatio) requestBody.aspect_ratio = params.aspectRatio;
    if (params.resolution) requestBody.resolution = params.resolution;
    if (params.size) requestBody.size = params.size;
    const payload = JSON.stringify(requestBody);

    const guard = await this.openSpendGuard({
      channelId: params.channelId,
      commitmentKeypair: params.commitmentKeypair,
      path: "/v1/images/generations",
      body: payload,
      maxCostUnitsPerRequest: maxCostUnits,
      maxDeltaUnitsPerCheckpoint: params.maxDeltaUnitsPerCheckpoint,
    });
    let res: Response;
    try {
      res = await this.sendPaying402(guard, () =>
        this.fetchImpl(`${this.gatewayUrl}/v1/images/generations`, {
          method: "POST",
          redirect: "error",
          headers: {
            "content-type": "application/json",
            "x-inferenx-channel-id": params.channelId,
            ...signChannelAuthHeaders({
              method: "POST",
              path: "/v1/images/generations",
              channelId: params.channelId,
              commitmentKeypair: params.commitmentKeypair,
              body: payload,
            }),
          },
          body: payload,
        }),
      );
    } finally {
      guard.release();
    }

    if (!res.ok) {
      await throwIfCostLimited(res);
      throw new Error(`generateImage failed (${res.status}): ${await res.text()}`);
    }

    const json = (await res.json()) as {
      id: string;
      model: string;
      provider: string;
      data: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
      usage: { images: number; cost_units: string; cost_usd: string; modality: string };
      inferenx_receipt?: SignedMppReceipt;
    };

    const receipt = json.inferenx_receipt ?? null;
    const receiptVerified = receipt
      ? verifyReceipt(receipt, params.expectedGatewayPublicKey)
      : false;
    this.recordCost(guard, receipt, receiptVerified);

    return {
      id: json.id,
      model: json.model,
      provider: json.provider,
      data: json.data ?? [],
      usage: json.usage,
      receipt,
      receiptVerified,
    };
  }

  /**
   * Drop-in OpenAI SDK-compatible `fetch` wrapper that attaches channel & PoP auth headers
   * and transparently signs & retries HTTP 402 Payment Required responses within spend caps.
   * Streaming responses also have their `mpp_checkpoint` events paid, so long answers are not cut
   * off, and `mpp_*` events are removed unless `passthroughMpp` is set.
   */
  createMeteredFetch(params: {
    channelId: string;
    commitmentKeypair: Keypair;
    mode?: "stream-checkpoint" | "turn-based";
    expectedGatewayPublicKey?: string;
    maxCostUnitsPerRequest?: bigint;
    maxDeltaUnitsPerCheckpoint?: bigint;
    /** Forward `mpp_*` SSE events to the caller after handling them (default false). */
    passthroughMpp?: boolean;
    /** Called when a cost limit shaped an answer. By default a warning is logged. */
    onCostLimit?: (notice: CostLimitNotice) => void;
  }): typeof fetch {
    this.knownCommitmentKeys.set(params.channelId, params.commitmentKeypair);
    const mode = params.mode ?? "stream-checkpoint";

    return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const gateway = new URL(this.gatewayUrl);
      const target = new URL(urlStr, gateway);
      // The signatures prove who pays, and a 402 answer makes this client sign. Only the gateway may see either.
      if (target.origin !== gateway.origin) {
        throw new Error(`Refused: this fetch pays only ${gateway.origin}, not ${target.origin}. Nothing was sent.`);
      }
      const path = target.pathname;
      const method = (init?.method ?? (input instanceof Request ? input.method : "POST")).toUpperCase();
      const isInference =
        method === "POST" && /\/v1\/(chat\/completions|images\/generations)$/.test(path);
      const { body, limit } =
        isInference && typeof init?.body === "string"
          ? applyCostLimit(init.body, this.resolveCostLimit(params.maxCostUnitsPerRequest))
          : { body: init?.body, limit: undefined };
      const reportCostLimit =
        params.onCostLimit ??
        ((notice: CostLimitNotice) => console.warn(`[inferenx] ${formatCostLimitNotice(notice)}`));

      const buildInit = (): RequestInit => {
        const headers = new Headers(init?.headers);
        headers.set("x-inferenx-channel-id", params.channelId);
        headers.set("x-mpp-mode", mode);
        if (body !== init?.body) headers.delete("content-length");
        const auth = signChannelAuthHeaders({
          method,
          path,
          channelId: params.channelId,
          commitmentKeypair: params.commitmentKeypair,
          body: typeof body === "string" ? body : "",
        });
        for (const [k, v] of Object.entries(auth)) {
          headers.set(k, v);
        }
        return { ...init, body, headers, redirect: "error" };
      };

      const verifyReceiptHeader = (res: Response): Response => {
        if (!params.expectedGatewayPublicKey) return res;
        const rawReceipt = res.headers.get("x-inferenx-receipt");
        if (!rawReceipt) return res;
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawReceipt);
        } catch {
          throw new Error("Gateway returned malformed x-inferenx-receipt header.");
        }
        const checked = SignedMppReceiptSchema.safeParse(parsed);
        if (!checked.success || !verifyReceipt(checked.data, params.expectedGatewayPublicKey)) {
          throw new Error(
            `Gateway x-inferenx-receipt signature failed verification against pinned key ${params.expectedGatewayPublicKey}.`,
          );
        }
        return res;
      };

      // Reading needs no signature.
      if (method !== "POST") return this.fetchImpl(input, { ...init, redirect: "error" });

      const guard = await this.openSpendGuard({
        channelId: params.channelId,
        commitmentKeypair: params.commitmentKeypair,
        path,
        body: typeof body === "string" ? body : undefined,
        maxCostUnitsPerRequest: limit,
        maxDeltaUnitsPerCheckpoint: params.maxDeltaUnitsPerCheckpoint,
      });
      let streaming = false;
      try {
        const res = verifyReceiptHeader(
          await this.sendPaying402(guard, () => this.fetchImpl(input, buildInit())),
        );
        const isSse = (res.headers.get("content-type") ?? "").includes("text/event-stream");
        const headerReceipt = isSse ? null : readReceiptHeader(res);
        this.recordCost(guard, headerReceipt, headerReceipt !== null && verifyReceipt(headerReceipt, params.expectedGatewayPublicKey));
        if (!res.ok || !res.body || !isSse) {
          if (limit !== undefined) {
            const payload: unknown = await res.clone().json().catch(() => null);
            const refused = CostLimitNoticeSchema.safeParse(payload);
            const notice = refused.success ? refused.data : readCostLimitNotice(payload);
            if (notice) reportCostLimit(notice);
          }
          return res;
        }
        streaming = true;
        return new Response(
          this.payStreamCheckpoints(res.body, guard, {
            passthroughMpp: params.passthroughMpp ?? false,
            onCostLimit: reportCostLimit,
            expectedGatewayPublicKey: params.expectedGatewayPublicKey,
          }),
          { status: res.status, statusText: res.statusText, headers: res.headers },
        );
      } finally {
        if (!streaming) guard.release();
      }
    };
  }

  /** Forwards an SSE body while paying its checkpoints; errors the stream if one is refused. */
  private payStreamCheckpoints(
    body: ReadableStream<Uint8Array>,
    guard: SpendGuard,
    options: {
      passthroughMpp: boolean;
      expectedGatewayPublicKey?: string;
      onCostLimit: (notice: CostLimitNotice) => void;
    },
  ): ReadableStream<Uint8Array> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    let buffer = "";

    const handleFrame = async (frame: string): Promise<string> => {
      const lines = frame.split("\n").map((line) => line.trim());
      const event = lines.find((l) => l.startsWith("event:"))?.slice(6).trim() ?? "message";
      const data = lines
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("\n");
      if (event === "mpp_checkpoint") {
        await this.payCheckpoint(guard, MppCheckpointEventSchema.parse(JSON.parse(data)));
      } else if (event === "mpp_receipt") {
        const receipt = SignedMppReceiptSchema.safeParse(JSON.parse(data));
        const verified = receipt.success && verifyReceipt(receipt.data, options.expectedGatewayPublicKey);
        if (receipt.success) this.recordCost(guard, receipt.data, verified);
        if (!options.expectedGatewayPublicKey) {
          // Nobody asked for verification.
        } else if (!verified) {
          throw new Error(
            `Gateway mpp_receipt signature failed verification against pinned key ${options.expectedGatewayPublicKey}.`,
          );
        }
      } else if (event === "message" && data.includes('"inferenx_cost_limit"')) {
        const notice = readCostLimitNotice(JSON.parse(data));
        if (notice) options.onCostLimit(notice);
      }
      return event.startsWith("mpp_") && !options.passthroughMpp ? "" : `${frame}\n\n`;
    };

    return new ReadableStream<Uint8Array>({
      // Read eagerly: a checkpoint must be paid on time even when the caller reads slowly.
      start: async (controller) => {
        try {
          let finished = false;
          while (!finished) {
            const { done, value } = await reader.read();
            finished = done;
            buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
            const frames = buffer.split("\n\n");
            buffer = done ? "" : (frames.pop() ?? "");
            for (const frame of frames) {
              const out = frame.trim() ? await handleFrame(frame) : "";
              if (out) controller.enqueue(encoder.encode(out));
            }
          }
          controller.close();
        } catch (err) {
          controller.error(err);
          await reader.cancel(err).catch(() => {});
        } finally {
          guard.release();
        }
      },
      cancel: async (reason) => {
        guard.release();
        await reader.cancel(reason);
      },
    });
  }
}
