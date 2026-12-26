import {
  MppCheckpointEventSchema,
  SignedMppReceiptSchema,
  signChannelAuthHeaders,
  verifyReceipt,
  type ChatContentPart,
  type L1Network,
  type MppCheckpointEvent,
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
  /** Skip POST /v1/channels/register (useful for fast unilateral dispute tests with short wait periods). */
  skipRegister?: boolean;
  /** Wrap signed Factory::open tx in a gateway Stellar FeeBumpTransaction (0 XLM gas spent by funder). */
  sponsored?: boolean;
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
  /** Maximum cumulative spend increase allowed for a single request (default 10_000_000n = $1.00). */
  maxCostUnitsPerRequest?: bigint;
  /** Maximum single checkpoint delta allowed to be auto-signed (default 2_000_000n = $0.20). */
  maxDeltaUnitsPerCheckpoint?: bigint;
  onToken?: (token: string) => void;
  onCheckpoint?: (checkpoint: MppCheckpointEvent) => void;
  onReceipt?: (receipt: SignedMppReceipt, verified: boolean) => void;
}

export interface StreamChatResult {
  content: string;
  finishReason: string;
  checkpoints: MppCheckpointEvent[];
  receipt: SignedMppReceipt | null;
  receiptVerified: boolean;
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

export class InferenxClient {
  private readonly gatewayUrl: string;
  private readonly net: RpcNetworkConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly onRetry?: (event: ClientRetryEvent) => void;
  private readonly commitmentSigner: CommitmentSignerFn;
  private readonly knownCommitmentKeys = new Map<string, Keypair>();
  private readonly lastSignedUnits = new Map<string, bigint>();
  private readonly commitChains = new Map<string, Promise<unknown>>();
  private readonly inFlightStreams = new Map<string, number>();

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

  private assertWithinSpendCap(
    channelId: string,
    requestedCumulative: bigint,
    requestBaselineUnits: bigint,
    maxCostUnitsPerRequest: bigint,
    maxDeltaUnitsPerCheckpoint: bigint,
  ): void {
    if (requestedCumulative <= 0n) {
      throw new Error(`Refusing to sign non-positive commitment (${requestedCumulative.toString()})`);
    }
    const prevSigned = this.lastSignedUnits.get(channelId) ?? requestBaselineUnits;
    const stepDelta = requestedCumulative > prevSigned ? requestedCumulative - prevSigned : 0n;
    if (stepDelta > maxDeltaUnitsPerCheckpoint) {
      throw new Error(
        `Refusing to auto-sign commitment delta ${stepDelta.toString()} units (exceeds maxDeltaUnitsPerCheckpoint=${maxDeltaUnitsPerCheckpoint.toString()})`,
      );
    }
    const requestSpend =
      requestedCumulative > requestBaselineUnits ? requestedCumulative - requestBaselineUnits : 0n;
    if (requestSpend > maxCostUnitsPerRequest) {
      throw new Error(
        `Refusing to auto-sign total request spend ${requestSpend.toString()} units (exceeds maxCostUnitsPerRequest=${maxCostUnitsPerRequest.toString()})`,
      );
    }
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

    const gatewayChannel = params.skipRegister
      ? { skipped: true, channelId: onChain.channelId }
      : await this.registerChannel({
          channelId: onChain.channelId,
          commitmentKey: commitmentKeypair.publicKey(),
          assetCode: params.assetCode,
          openTxHash: onChain.txHash,
        });
    this.knownCommitmentKeys.set(onChain.channelId, commitmentKeypair);
    this.lastSignedUnits.set(onChain.channelId, 0n);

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
  }): Promise<{ txHash: string; explorerUrl: string }> {
    return topUpChannelOnChain({
      net: this.net,
      channelId: params.channelId,
      funderKeypair: params.funderKeypair,
      amountUnits: params.amountUnits,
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

      const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}/commit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cumulativeAmountUnits: cumulativeAmountUnits.toString(),
          signatureHex,
        }),
      });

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

  async settleChannel(
    channelId: string,
    commitmentKeypair?: Keypair,
  ): Promise<Record<string, unknown>> {
    const kp = commitmentKeypair ?? this.knownCommitmentKeys.get(channelId);
    const headers: Record<string, string> = kp
      ? signChannelAuthHeaders({
          method: "POST",
          path: `/v1/channels/${channelId}/settle`,
          channelId,
          commitmentKeypair: kp,
        })
      : {};
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}/settle`, {
      method: "POST",
      headers,
    });
    if (!res.ok) {
      throw new Error(`settleChannel failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async closeChannel(
    channelId: string,
    commitmentKeypair?: Keypair,
    options?: { exactBilled?: boolean },
  ): Promise<Record<string, unknown>> {
    const kp = commitmentKeypair ?? this.knownCommitmentKeys.get(channelId);
    let bodyStr: string | undefined;

    // Default exactBilled=true when a commitment keypair is available: signs a final
    // commitment matching max(billedUnits, withdrawnUnits) ONLY when targetUnits <= verifiedCeiling
    // so cooperative close avoids overpayment without allowing a malicious gateway to drain the channel.
    if (kp && options?.exactBilled !== false) {
      try {
        const status = await this.getChannelStatus(channelId);
        const billedUnits = BigInt(String(status.billedUnits ?? "0"));
        const withdrawnUnits = BigInt(String(status.withdrawnUnits ?? "0"));
        const committedUnits = BigInt(String(status.latestCommittedUnits ?? "0"));
        const latestSigHex =
          typeof status.latestSignatureHex === "string" ? status.latestSignatureHex : undefined;

        let verifiedCeiling = this.lastSignedUnits.get(channelId) ?? 0n;
        if (committedUnits > verifiedCeiling && latestSigHex) {
          const proven = await this.verifyOwnedCommitmentProof(
            channelId,
            committedUnits,
            latestSigHex,
            kp,
          );
          if (proven) {
            verifiedCeiling = committedUnits;
            this.lastSignedUnits.set(channelId, committedUnits);
          }
        }

        const targetUnits = billedUnits > withdrawnUnits ? billedUnits : withdrawnUnits;
        if (targetUnits >= 0n && targetUnits < verifiedCeiling) {
          const finalSig = await this.commitmentSigner(channelId, targetUnits, kp);
          bodyStr = JSON.stringify({
            finalCommitmentUnits: targetUnits.toString(),
            finalCommitmentSignatureHex: finalSig,
          });
        }
      } catch {
        // Fall back to standard close using gateway's latest signed commitment
      }
    }

    const headers: Record<string, string> = {
      ...(bodyStr ? { "content-type": "application/json" } : {}),
      ...(kp
        ? signChannelAuthHeaders({
            method: "POST",
            path: `/v1/channels/${channelId}/close`,
            channelId,
            commitmentKeypair: kp,
            body: bodyStr,
          })
        : {}),
    };
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}/close`, {
      method: "POST",
      headers,
      ...(bodyStr ? { body: bodyStr } : {}),
    });
    if (!res.ok) {
      throw new Error(`closeChannel failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  /**
   * Executes a Mode A (or Mode B) streaming chat completion:
   *  - Attaches ed25519 proof-of-possession auth headers
   *  - Automatically resolves HTTP 402 Payment Required within strict spend-cap guardrails
   *  - Validates `mpp_checkpoint` schema, channelId binding, and spend caps before signing
   *  - Verifies the final `mpp_receipt` ed25519 signature
   */
  async chatCompletionsStream(params: StreamChatParams): Promise<StreamChatResult> {
    this.knownCommitmentKeys.set(params.channelId, params.commitmentKeypair);
    const mode = params.mode ?? "stream-checkpoint";
    const maxCostUnitsPerRequest =
      params.maxCostUnitsPerRequest ?? DEFAULT_MAX_COST_UNITS_PER_REQUEST;
    const maxDeltaUnitsPerCheckpoint =
      params.maxDeltaUnitsPerCheckpoint ?? DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT;
    const prevInFlight = this.inFlightStreams.get(params.channelId) ?? 0;
    this.inFlightStreams.set(params.channelId, prevInFlight + 1);

    try {
      let requestBaselineUnits = await this.hydrateVerifiedBaseline(
        params.channelId,
        params.commitmentKeypair,
      );

      const payload = JSON.stringify({
        model: params.model,
        messages: params.messages,
        max_tokens: params.maxTokens,
        temperature: params.temperature,
        stream: true,
      });

      const buildHeaders = (): Record<string, string> => ({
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
      });

      let res = await this.fetchImpl(`${this.gatewayUrl}/v1/chat/completions`, {
        method: "POST",
        headers: buildHeaders(),
        body: payload,
      });

      // Retry 402 with concurrent-call headroom so parallel requests sharing one channel
      // converge cleanly without exhausting retries or cutting off mid-answer.
      const maxAttempts = Math.max(12, (this.inFlightStreams.get(params.channelId) ?? 1) + 2);
      for (let attempt = 0; attempt < maxAttempts && res.status === 402; attempt += 1) {
        if (attempt > 0) {
          // Jitter so separate signer processes sharing a channel do not retry in lockstep.
          await new Promise((r) => setTimeout(r, Math.random() * Math.min(1000, 50 * 2 ** attempt)));
        }
        const challenge = (await res.json()) as {
          requiredCumulativeUnits?: string;
          currentCommittedUnits?: string;
          currentCommittedSignatureHex?: string;
          requiredDeltaUnits?: string;
        };
        if (!challenge.requiredCumulativeUnits) {
          throw new Error(`Received 402 without requiredCumulativeUnits: ${JSON.stringify(challenge)}`);
        }

        // Only hydrate baseline after a process restart when the gateway proves we actually
        // signed `currentCommittedUnits` (prevents malicious-gateway spend-cap bypass).
        if (challenge.currentCommittedUnits) {
          const claimedCurrent = BigInt(challenge.currentCommittedUnits);
          if (claimedCurrent > (this.lastSignedUnits.get(params.channelId) ?? 0n)) {
            const proven = await this.verifyOwnedCommitmentProof(
              params.channelId,
              claimedCurrent,
              challenge.currentCommittedSignatureHex,
              params.commitmentKeypair,
            );
            if (proven) {
              this.lastSignedUnits.set(params.channelId, claimedCurrent);
              requestBaselineUnits = claimedCurrent;
            }
          }
        }

        const requiredUnits = BigInt(challenge.requiredCumulativeUnits);
        const activeCount = this.inFlightStreams.get(params.channelId) ?? 1;
        const localCommitted = this.lastSignedUnits.get(params.channelId) ?? requestBaselineUnits;
        let targetCommitUnits = requiredUnits;

        // When multiple requests are in flight on the same channel, pre-commit headroom
        // for sibling calls while strictly respecting per-checkpoint and per-request spend caps.
        // Losing a race means other signers are active too, so widen headroom on each retry.
        const contenders = activeCount - 1 + attempt;
        if (contenders > 0) {
          const singleDelta =
            challenge.requiredDeltaUnits && BigInt(challenge.requiredDeltaUnits) > 0n
              ? BigInt(challenge.requiredDeltaUnits)
              : requiredUnits > localCommitted
                ? requiredUnits - localCommitted
                : 0n;
          const desired = requiredUnits + singleDelta * BigInt(contenders);
          const capByDelta = localCommitted + maxDeltaUnitsPerCheckpoint;
          const capByReq = requestBaselineUnits + maxCostUnitsPerRequest;
          const maxSafe = capByDelta < capByReq ? capByDelta : capByReq;
          if (desired > targetCommitUnits && maxSafe > targetCommitUnits) {
            targetCommitUnits = desired < maxSafe ? desired : maxSafe;
          }
        }

        this.assertWithinSpendCap(
          params.channelId,
          targetCommitUnits,
          requestBaselineUnits,
          maxCostUnitsPerRequest,
          maxDeltaUnitsPerCheckpoint,
        );

        await this.submitCommitment(
          params.channelId,
          targetCommitUnits,
          params.commitmentKeypair,
        );

        res = await this.fetchImpl(`${this.gatewayUrl}/v1/chat/completions`, {
          method: "POST",
          headers: buildHeaders(),
          body: payload,
        });
      }

      if (!res.ok || !res.body) {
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
                if (cp.channelId !== params.channelId) {
                  throw new Error(
                    `Refusing to sign checkpoint for mismatched channelId (${cp.channelId} !== ${params.channelId})`,
                  );
                }
                const requiredUnits = BigInt(cp.requiredCumulativeUnits);
                this.assertWithinSpendCap(
                  params.channelId,
                  requiredUnits,
                  requestBaselineUnits,
                  maxCostUnitsPerRequest,
                  maxDeltaUnitsPerCheckpoint,
                );
                checkpoints.push(cp);
                params.onCheckpoint?.(cp);
                await this.submitCommitment(
                  params.channelId,
                  requiredUnits,
                  params.commitmentKeypair,
                );
              } else if (currentEvent === "mpp_receipt") {
                receipt = parsed as unknown as SignedMppReceipt;
                receiptVerified = verifyReceipt(receipt, params.expectedGatewayPublicKey);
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
      };
    } finally {
      const cur = this.inFlightStreams.get(params.channelId) ?? 1;
      if (cur <= 1) {
        this.inFlightStreams.delete(params.channelId);
      } else {
        this.inFlightStreams.set(params.channelId, cur - 1);
      }
    }
  }

  /**
   * Generates one or more images via POST /v1/images/generations metered over a Stellar MPP
   * payment channel, automatically signing HTTP 402 commitment challenges within spend caps
   * and verifying the gateway's Ed25519 receipt.
   */
  async generateImage(params: GenerateImageParams): Promise<GenerateImageResult> {
    this.knownCommitmentKeys.set(params.channelId, params.commitmentKeypair);
    const maxCostUnitsPerRequest =
      params.maxCostUnitsPerRequest ?? DEFAULT_MAX_COST_UNITS_PER_REQUEST;
    const maxDeltaUnitsPerCheckpoint =
      params.maxDeltaUnitsPerCheckpoint ?? DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT;

    const requestBody: Record<string, unknown> = {
      model: params.model,
      prompt: params.prompt,
      n: params.n ?? 1,
      response_format: params.responseFormat ?? "b64_json",
    };
    if (params.aspectRatio) requestBody.aspect_ratio = params.aspectRatio;
    if (params.resolution) requestBody.resolution = params.resolution;
    if (params.size) requestBody.size = params.size;
    const payload = JSON.stringify(requestBody);

    const buildHeaders = (): Record<string, string> => ({
      "content-type": "application/json",
      "x-inferenx-channel-id": params.channelId,
      ...signChannelAuthHeaders({
        method: "POST",
        path: "/v1/images/generations",
        channelId: params.channelId,
        commitmentKeypair: params.commitmentKeypair,
        body: payload,
      }),
    });

    const requestBaselineUnits = await this.hydrateVerifiedBaseline(
      params.channelId,
      params.commitmentKeypair,
    );

    let res = await this.fetchImpl(`${this.gatewayUrl}/v1/images/generations`, {
      method: "POST",
      headers: buildHeaders(),
      body: payload,
    });

    if (res.status === 402) {
      const challenge = (await res.json()) as {
        requiredCumulativeUnits?: string;
        currentCommittedUnits?: string;
      };
      if (!challenge.requiredCumulativeUnits) {
        throw new Error(`HTTP 402 without requiredCumulativeUnits: ${JSON.stringify(challenge)}`);
      }
      const requiredUnits = BigInt(challenge.requiredCumulativeUnits);
      this.assertWithinSpendCap(
        params.channelId,
        requiredUnits,
        requestBaselineUnits,
        maxCostUnitsPerRequest,
        maxDeltaUnitsPerCheckpoint,
      );

      await this.submitCommitment(
        params.channelId,
        requiredUnits,
        params.commitmentKeypair,
      );

      res = await this.fetchImpl(`${this.gatewayUrl}/v1/images/generations`, {
        method: "POST",
        headers: buildHeaders(),
        body: payload,
      });
    }

    if (!res.ok) {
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
   */
  createMeteredFetch(params: {
    channelId: string;
    commitmentKeypair: Keypair;
    mode?: "stream-checkpoint" | "turn-based";
    expectedGatewayPublicKey?: string;
    maxCostUnitsPerRequest?: bigint;
    maxDeltaUnitsPerCheckpoint?: bigint;
  }): typeof fetch {
    this.knownCommitmentKeys.set(params.channelId, params.commitmentKeypair);
    const mode = params.mode ?? "stream-checkpoint";
    const maxCostUnitsPerRequest =
      params.maxCostUnitsPerRequest ?? DEFAULT_MAX_COST_UNITS_PER_REQUEST;
    const maxDeltaUnitsPerCheckpoint =
      params.maxDeltaUnitsPerCheckpoint ?? DEFAULT_MAX_DELTA_UNITS_PER_CHECKPOINT;

    return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      let path = "/v1/chat/completions";
      try {
        path = new URL(urlStr).pathname;
      } catch {
        // Keep default path for relative URLs
      }
      const method = (init?.method ?? "POST").toUpperCase();

      const buildInit = (): RequestInit => {
        const headers = new Headers(init?.headers);
        headers.set("x-inferenx-channel-id", params.channelId);
        headers.set("x-mpp-mode", mode);
        const auth = signChannelAuthHeaders({
          method,
          path,
          channelId: params.channelId,
          commitmentKeypair: params.commitmentKeypair,
          body: typeof init?.body === "string" ? init.body : "",
        });
        for (const [k, v] of Object.entries(auth)) {
          headers.set(k, v);
        }
        return { ...init, headers };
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

      const firstRes = await this.fetchImpl(input, buildInit());
      if (firstRes.status !== 402) {
        return verifyReceiptHeader(firstRes);
      }

      const challenge = (await firstRes.json()) as {
        requiredCumulativeUnits?: string;
        currentCommittedUnits?: string;
      };
      if (!challenge.requiredCumulativeUnits) {
        return new Response(JSON.stringify(challenge), {
          status: 402,
          headers: firstRes.headers,
        });
      }

      const requestBaselineUnits = await this.hydrateVerifiedBaseline(
      params.channelId,
      params.commitmentKeypair,
    );
      const requiredUnits = BigInt(challenge.requiredCumulativeUnits);
      this.assertWithinSpendCap(
        params.channelId,
        requiredUnits,
        requestBaselineUnits,
        maxCostUnitsPerRequest,
        maxDeltaUnitsPerCheckpoint,
      );

      await this.submitCommitment(
        params.channelId,
        requiredUnits,
        params.commitmentKeypair,
      );

      return verifyReceiptHeader(await this.fetchImpl(input, buildInit()));
    };
  }
}
