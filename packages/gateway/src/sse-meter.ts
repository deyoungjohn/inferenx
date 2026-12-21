import { randomUUID } from "node:crypto";
import {
  calculateTokenCostStroops,
  signReceipt,
  type MppCheckpointEvent,
  type SignedMppReceipt,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import type { InternalModelConfig } from "./models.js";
import type { ChannelStore } from "./store.js";
import type { UpstreamChatRequest, UpstreamProvider } from "./upstream.js";

/**
 * In-process event notifier that wakes up streaming checkpoint waiters immediately
 * when POST /v1/channels/:id/commit persists a higher cumulative commitment.
 */
export class CommitNotifier {
  private readonly listeners = new Map<string, Set<() => void>>();

  notify(channelId: string): void {
    const set = this.listeners.get(channelId);
    if (!set) return;
    for (const fn of set) {
      fn();
    }
  }

  waitForUpdate(channelId: string, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const onUpdate = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve(true);
      };

      const cleanup = () => {
        const set = this.listeners.get(channelId);
        if (set) {
          set.delete(onUpdate);
          if (set.size === 0) {
            this.listeners.delete(channelId);
          }
        }
      };

      let set = this.listeners.get(channelId);
      if (!set) {
        set = new Set();
        this.listeners.set(channelId, set);
      }
      set.add(onUpdate);

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(false);
      }, timeoutMs);
    });
  }
}

export interface MeteringOptions {
  checkpointIntervalTokens: number;
  checkpointDeadlineMs: number;
  graceTokens: number;
}

export const DEFAULT_METERING_OPTIONS: MeteringOptions = {
  checkpointIntervalTokens: 64,
  checkpointDeadlineMs: 3000,
  graceTokens: 16,
};

export interface StreamMeterContext {
  channelId: string;
  model: InternalModelConfig;
  request: UpstreamChatRequest;
  mode: "stream-checkpoint" | "turn-based";
  promptTokensEstimate: number;
  store: ChannelStore;
  upstream: UpstreamProvider;
  commitNotifier: CommitNotifier;
  receiptSigner: Keypair;
  metering: MeteringOptions;
}

function formatOpenAiChunk(
  requestId: string,
  modelId: string,
  content: string | null,
  finishReason: string | null,
): string {
  const payload = {
    id: requestId,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: modelId,
    choices: [
      {
        index: 0,
        delta: content !== null ? { content } : {},
        finish_reason: finishReason,
      },
    ],
  };
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function formatNamedSseEvent(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Waits up to `deadlineMs` for the channel's cumulative commitment to reach at least
 * `requiredCumulativeStroops` while remaining in `OPEN` status.
 */
async function waitForCommitmentThreshold(
  store: ChannelStore,
  notifier: CommitNotifier,
  channelId: string,
  requiredCumulativeStroops: bigint,
  deadlineMs: number,
): Promise<{ ok: boolean; committedStroops: bigint; status: string }> {
  const deadline = Date.now() + deadlineMs;

  while (true) {
    const ch = await store.getChannel(channelId);
    if (!ch) {
      return { ok: false, committedStroops: 0n, status: "NOT_FOUND" };
    }
    const committed = BigInt(ch.latestCommittedStroops);
    if (ch.status !== "OPEN") {
      return { ok: false, committedStroops: committed, status: ch.status };
    }
    if (committed >= requiredCumulativeStroops) {
      return { ok: true, committedStroops: committed, status: ch.status };
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return { ok: false, committedStroops: committed, status: ch.status };
    }

    await notifier.waitForUpdate(channelId, Math.min(remainingMs, 250));
  }
}

/**
 * Creates a metered Web ReadableStream (text/event-stream) implementing Mode A
 * mid-stream `mpp_checkpoint` verification, grace-window abort on missed commitment,
 * exact BigInt usage reconciliation, roll-forward prepaid credit, and signed `mpp_receipt`.
 */
export function createMeteredSseStream(ctx: StreamMeterContext): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const requestId = `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const streamId = `str_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const abortController = new AbortController();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueue = (chunk: string) => {
        controller.enqueue(encoder.encode(chunk));
      };

      let emittedTokens = 0;
      let finalPromptTokens = ctx.promptTokensEstimate;
      let finalCompletionTokens = 0;
      let paymentAborted = false;
      let nextCheckpointAt = ctx.metering.checkpointIntervalTokens;

      const initialChannel = await ctx.store.getChannel(ctx.channelId);
      const baseBilledStroops = BigInt(initialChannel?.billedStroops ?? "0");

      try {
        for await (const chunk of ctx.upstream.streamChatCompletion(
          ctx.request,
          abortController.signal,
        )) {
          if (chunk.type === "delta") {
            emittedTokens += chunk.tokensDelta;
            enqueue(formatOpenAiChunk(requestId, ctx.model.id, chunk.content, null));

            // Mode A: enforce mid-stream checkpoints every checkpointIntervalTokens
            if (ctx.mode === "stream-checkpoint" && emittedTokens >= nextCheckpointAt) {
              const targetOutputTokens = emittedTokens + ctx.metering.checkpointIntervalTokens;
              const projectedTurnCost = calculateTokenCostStroops(
                ctx.promptTokensEstimate,
                targetOutputTokens,
                ctx.model.inputPriceStroopsPer1M,
                ctx.model.outputPriceStroopsPer1M,
              );
              const requiredCumulative = baseBilledStroops + projectedTurnCost;

              const currentRec = await ctx.store.getChannel(ctx.channelId);
              const currentCommitted = BigInt(currentRec?.latestCommittedStroops ?? "0");

              if (!currentRec || currentRec.status !== "OPEN") {
                paymentAborted = true;
                abortController.abort();
                break;
              }

              if (currentCommitted < requiredCumulative) {
                const checkpointEvent: MppCheckpointEvent = {
                  streamId,
                  channelId: ctx.channelId,
                  tokensEmitted: emittedTokens,
                  requiredCumulativeStroops: requiredCumulative.toString(),
                  deadlineMs: ctx.metering.checkpointDeadlineMs,
                };
                enqueue(formatNamedSseEvent("mpp_checkpoint", checkpointEvent));

                const waited = await waitForCommitmentThreshold(
                  ctx.store,
                  ctx.commitNotifier,
                  ctx.channelId,
                  requiredCumulative,
                  ctx.metering.checkpointDeadlineMs,
                );

                if (!waited.ok) {
                  paymentAborted = true;
                  abortController.abort();
                  break;
                }
              }

              nextCheckpointAt = emittedTokens + ctx.metering.checkpointIntervalTokens;
            }
          } else if (chunk.type === "done") {
            finalPromptTokens = chunk.promptTokens;
            finalCompletionTokens = chunk.completionTokens;
            enqueue(formatOpenAiChunk(requestId, ctx.model.id, null, chunk.finishReason));
          }
        }

        if (paymentAborted) {
          finalCompletionTokens = emittedTokens;
          enqueue(formatOpenAiChunk(requestId, ctx.model.id, null, "payment_required"));
        }

        // Exact BigInt reconciliation
        const exactCostStroops = calculateTokenCostStroops(
          finalPromptTokens,
          finalCompletionTokens,
          ctx.model.inputPriceStroopsPer1M,
          ctx.model.outputPriceStroopsPer1M,
        );

        const updatedChannel = await ctx.store.recordBilledUsage(
          ctx.channelId,
          exactCostStroops,
          finalPromptTokens,
          finalCompletionTokens,
        );

        const receipt: SignedMppReceipt = signReceipt(
          {
            requestId,
            channelId: ctx.channelId,
            model: ctx.model.id,
            promptTokens: finalPromptTokens,
            completionTokens: finalCompletionTokens,
            costStroops: exactCostStroops.toString(),
            cumulativeCommittedStroops: updatedChannel?.latestCommittedStroops ?? "0",
            timestamp: new Date().toISOString(),
          },
          ctx.receiptSigner,
        );

        enqueue(formatNamedSseEvent("mpp_receipt", receipt));
        enqueue("data: [DONE]\n\n");
      } catch (err) {
        const message = err instanceof Error ? err.message : "Upstream stream error";
        enqueue(formatNamedSseEvent("error", { error: "UPSTREAM_ERROR", message }));
        enqueue("data: [DONE]\n\n");
      } finally {
        controller.close();
      }
    },
    cancel() {
      abortController.abort();
    },
  });
}

/**
 * Executes a non-streaming (`stream: false`) chat completion with exact BigInt
 * usage reconciliation and a signed `mpp_receipt`.
 */
export async function runNonStreamingCompletion(ctx: {
  channelId: string;
  model: InternalModelConfig;
  request: UpstreamChatRequest;
  promptTokensEstimate: number;
  store: ChannelStore;
  upstream: UpstreamProvider;
  receiptSigner: Keypair;
}): Promise<{
  body: Record<string, unknown>;
  receipt: SignedMppReceipt;
}> {
  const requestId = `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  let content = "";
  let finishReason = "stop";
  let promptTokens = ctx.promptTokensEstimate;
  let completionTokens = 0;

  for await (const chunk of ctx.upstream.streamChatCompletion(ctx.request)) {
    if (chunk.type === "delta") {
      content += chunk.content;
      completionTokens += chunk.tokensDelta;
    } else if (chunk.type === "done") {
      finishReason = chunk.finishReason;
      promptTokens = chunk.promptTokens;
      completionTokens = chunk.completionTokens;
    }
  }

  const exactCostStroops = calculateTokenCostStroops(
    promptTokens,
    completionTokens,
    ctx.model.inputPriceStroopsPer1M,
    ctx.model.outputPriceStroopsPer1M,
  );

  const updated = await ctx.store.recordBilledUsage(
    ctx.channelId,
    exactCostStroops,
    promptTokens,
    completionTokens,
  );

  const receipt = signReceipt(
    {
      requestId,
      channelId: ctx.channelId,
      model: ctx.model.id,
      promptTokens,
      completionTokens,
      costStroops: exactCostStroops.toString(),
      cumulativeCommittedStroops: updated?.latestCommittedStroops ?? "0",
      timestamp: new Date().toISOString(),
    },
    ctx.receiptSigner,
  );

  return {
    receipt,
    body: {
      id: requestId,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1000),
      model: ctx.model.id,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: finishReason,
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
      inferenx_receipt: receipt,
    },
  };
}
