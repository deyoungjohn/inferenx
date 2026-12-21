import {
  verifyReceipt,
  type MppCheckpointEvent,
  type SignedMppReceipt,
  type StellarNetwork,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import {
  closeStartOnChain,
  openChannelOnChain,
  refundChannelOnChain,
  signChannelCommitment,
  topUpChannelOnChain,
  type SorobanNetworkConfig,
} from "./soroban.js";

export type CommitmentSignerFn = (
  channelId: string,
  cumulativeAmountStroops: bigint,
  commitmentKeypair: Keypair,
) => Promise<string>;

export interface InferenxClientOptions {
  gatewayUrl: string;
  network?: StellarNetwork;
  rpcUrl?: string;
  networkPassphrase?: string;
  fetchImpl?: typeof fetch;
  /**
   * Optional custom commitment signer override (defaults to Soroban prepare_commitment simulation).
   */
  commitmentSigner?: CommitmentSignerFn;
}

export interface OpenChannelParams {
  factoryContractId: string;
  assetContractId: string;
  assetCode?: string;
  funderKeypair: Keypair;
  commitmentKeypair?: Keypair;
  recipientPublicKey: string;
  initialDepositStroops: bigint;
  refundWaitingPeriodLedgers?: number;
}

export interface StreamChatParams {
  channelId: string;
  commitmentKeypair: Keypair;
  model: string;
  messages: Array<{ role: "system" | "user" | "assistant" | "tool"; content: string }>;
  maxTokens?: number;
  temperature?: number;
  mode?: "stream-checkpoint" | "turn-based";
  expectedGatewayPublicKey?: string;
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

export class InferenxClient {
  private readonly gatewayUrl: string;
  private readonly net: SorobanNetworkConfig;
  private readonly fetchImpl: typeof fetch;
  private readonly commitmentSigner: CommitmentSignerFn;

  constructor(options: InferenxClientOptions) {
    this.gatewayUrl = options.gatewayUrl.replace(/\/+$/, "");
    const network: StellarNetwork = options.network ?? "testnet";
    this.net = {
      network,
      rpcUrl:
        options.rpcUrl ??
        (network === "mainnet"
          ? "https://mainnet.sorobanrpc.com"
          : "https://soroban-testnet.stellar.org"),
      networkPassphrase:
        options.networkPassphrase ??
        (network === "mainnet"
          ? "Public Global Stellar Network ; September 2015"
          : "Test SDF Network ; September 2015"),
    };
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.commitmentSigner =
      options.commitmentSigner ??
      ((channelId, cumulativeAmountStroops, commitmentKeypair) =>
        signChannelCommitment({
          net: this.net,
          channelId,
          cumulativeAmountStroops,
          commitmentKeypair,
        }));
  }

  async getHealth(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/health`);
    if (!res.ok) throw new Error(`Health check failed (${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  async listModels(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/models`);
    if (!res.ok) throw new Error(`listModels failed (${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  async listAssets(): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/assets`);
    if (!res.ok) throw new Error(`listAssets failed (${res.status})`);
    return (await res.json()) as Record<string, unknown>;
  }

  async getChannelStatus(channelId: string): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}`);
    if (!res.ok) throw new Error(`getChannelStatus failed (${res.status}): ${await res.text()}`);
    return (await res.json()) as Record<string, unknown>;
  }

  async registerChannel(params: {
    channelId: string;
    commitmentKey: string;
    assetCode?: string;
  }): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelId: params.channelId,
        commitmentKey: params.commitmentKey,
        assetCode: params.assetCode ?? "USDC",
      }),
    });
    if (!res.ok) {
      throw new Error(`registerChannel failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  /**
   * Opens a one-way-channel on Stellar via the Factory contract and registers it with the gateway.
   */
  async openChannel(params: OpenChannelParams): Promise<{
    channelId: string;
    commitmentKeypair: Keypair;
    contractUrl: string;
    txHash: string;
    explorerUrl: string;
  }> {
    const commitmentKeypair = params.commitmentKeypair ?? Keypair.random();
    const opened = await openChannelOnChain({
      net: this.net,
      factoryContractId: params.factoryContractId,
      assetContractId: params.assetContractId,
      funderKeypair: params.funderKeypair,
      commitmentKeypair,
      recipientPublicKey: params.recipientPublicKey,
      initialDepositStroops: params.initialDepositStroops,
      refundWaitingPeriodLedgers:
        params.refundWaitingPeriodLedgers ?? (this.net.network === "mainnet" ? 360 : 10),
    });

    await this.registerChannel({
      channelId: opened.channelId,
      commitmentKey: commitmentKeypair.publicKey(),
      assetCode: params.assetCode ?? "USDC",
    });

    return {
      ...opened,
      commitmentKeypair,
    };
  }

  async topUpChannel(params: {
    channelId: string;
    funderKeypair: Keypair;
    amountStroops: bigint;
  }): Promise<{ txHash: string; explorerUrl: string }> {
    return topUpChannelOnChain({
      net: this.net,
      channelId: params.channelId,
      funderKeypair: params.funderKeypair,
      amountStroops: params.amountStroops,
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
    cumulativeAmountStroops: bigint,
    commitmentKeypair: Keypair,
  ): Promise<Record<string, unknown>> {
    const signatureHex = await this.commitmentSigner(
      channelId,
      cumulativeAmountStroops,
      commitmentKeypair,
    );

    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cumulativeAmountStroops: cumulativeAmountStroops.toString(),
        signatureHex,
      }),
    });

    if (!res.ok) {
      throw new Error(`submitCommitment failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async settleChannel(channelId: string): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}/settle`, {
      method: "POST",
    });
    if (!res.ok) {
      throw new Error(`settleChannel failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async closeChannel(channelId: string): Promise<Record<string, unknown>> {
    const res = await this.fetchImpl(`${this.gatewayUrl}/v1/channels/${channelId}/close`, {
      method: "POST",
    });
    if (!res.ok) {
      throw new Error(`closeChannel failed (${res.status}): ${await res.text()}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  /**
   * Executes a Mode A (or Mode B) streaming chat completion:
   *  - Automatically resolves HTTP 402 Payment Required by signing & posting the required cumulative commitment
   *  - Automatically responds to mid-stream `mpp_checkpoint` SSE events out-of-band
   *  - Verifies the final `mpp_receipt` ed25519 signature
   */
  async chatCompletionsStream(params: StreamChatParams): Promise<StreamChatResult> {
    const mode = params.mode ?? "stream-checkpoint";
    const payload = JSON.stringify({
      model: params.model,
      messages: params.messages,
      max_tokens: params.maxTokens,
      temperature: params.temperature,
      stream: true,
    });

    const headers: Record<string, string> = {
      "content-type": "application/json",
      "x-inferenx-channel-id": params.channelId,
      "x-mpp-mode": mode,
    };

    let res = await this.fetchImpl(`${this.gatewayUrl}/v1/chat/completions`, {
      method: "POST",
      headers,
      body: payload,
    });

    if (res.status === 402) {
      const challenge = (await res.json()) as { requiredCumulativeStroops?: string };
      if (!challenge.requiredCumulativeStroops) {
        throw new Error(`Received 402 without requiredCumulativeStroops: ${JSON.stringify(challenge)}`);
      }
      await this.submitCommitment(
        params.channelId,
        BigInt(challenge.requiredCumulativeStroops),
        params.commitmentKeypair,
      );

      res = await this.fetchImpl(`${this.gatewayUrl}/v1/chat/completions`, {
        method: "POST",
        headers,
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
            if (dataStr === "[DONE]") continue;
            const parsed = JSON.parse(dataStr) as Record<string, unknown>;

            if (currentEvent === "mpp_checkpoint") {
              const cp = parsed as unknown as MppCheckpointEvent;
              checkpoints.push(cp);
              params.onCheckpoint?.(cp);
              await this.submitCommitment(
                cp.channelId,
                BigInt(cp.requiredCumulativeStroops),
                params.commitmentKeypair,
              );
            } else if (currentEvent === "mpp_receipt") {
              receipt = parsed as unknown as SignedMppReceipt;
              receiptVerified = verifyReceipt(receipt, params.expectedGatewayPublicKey);
              params.onReceipt?.(receipt, receiptVerified);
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

    return {
      content,
      finishReason,
      checkpoints,
      receipt,
      receiptVerified,
    };
  }

  /**
   * Drop-in OpenAI SDK-compatible `fetch` wrapper that attaches channel headers
   * and transparently signs & retries HTTP 402 Payment Required responses.
   */
  createMeteredFetch(params: {
    channelId: string;
    commitmentKeypair: Keypair;
    mode?: "stream-checkpoint" | "turn-based";
  }): typeof fetch {
    const mode = params.mode ?? "stream-checkpoint";

    return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      headers.set("x-inferenx-channel-id", params.channelId);
      headers.set("x-mpp-mode", mode);

      const firstRes = await this.fetchImpl(input, { ...init, headers });
      if (firstRes.status !== 402) {
        return firstRes;
      }

      const challenge = (await firstRes.json()) as { requiredCumulativeStroops?: string };
      if (!challenge.requiredCumulativeStroops) {
        return new Response(JSON.stringify(challenge), {
          status: 402,
          headers: firstRes.headers,
        });
      }

      await this.submitCommitment(
        params.channelId,
        BigInt(challenge.requiredCumulativeStroops),
        params.commitmentKeypair,
      );

      return this.fetchImpl(input, { ...init, headers });
    };
  }
}
