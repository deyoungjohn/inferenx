import { randomUUID } from "node:crypto";
import {
  calculateTokenCostUnits,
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
  checkpointDeadlineMs: 12000,
  graceTokens: 16,
};

export interface StreamMeterContext {
  channelId: string;
  model: InternalModelConfig;
  request: UpstreamChatRequest;
  mode: "stream-checkpoint" | "turn-based";
  promptTokensEstimate: number;
  reservedUnits?: bigint;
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

function sanitizeUpstreamError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("(429)") || raw.includes("429")) {
    return "Upstream provider is temporarily rate-limited (HTTP 429). Please retry shortly.";
  }
  if (raw.includes("(503)") || raw.includes("503")) {
    return "Upstream provider is temporarily unavailable (HTTP 503). Please retry shortly.";
  }
  return "Upstream inference request failed. Please retry.";
}

/**
 * Waits up to `deadlineMs` for the channel's cumulative commitment to reach at least
 * `requiredCumulativeUnits` while remaining in `OPEN` status.
 */
async function waitForCommitmentThreshold(
  store: ChannelStore,
  notifier: CommitNotifier,
  channelId: string,
  requiredCumulativeUnits: bigint,
  deadlineMs: number,
): Promise<{ ok: boolean; committedUnits: bigint; status: string }> {
  const deadline = Date.now() + deadlineMs;

  while (true) {
    const ch = await store.getChannel(channelId);
    if (!ch) {
      return { ok: false, committedUnits: 0n, status: "NOT_FOUND" };
    }
    const committed = BigInt(ch.latestCommittedUnits);
    if (ch.status !== "OPEN") {
      return { ok: false, committedUnits: committed, status: ch.status };
    }
    if (committed >= requiredCumulativeUnits) {
      return { ok: true, committedUnits: committed, status: ch.status };
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return { ok: false, committedUnits: committed, status: ch.status };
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
  const reservedUnits = ctx.reservedUnits ?? 0n;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueue = (chunk: string) => {
        controller.enqueue(encoder.encode(chunk));
      };

      let emittedTokens = 0;
      let finalPromptTokens = ctx.promptTokensEstimate;
      let finalCompletionTokens = 0;
      let paymentAborted = false;
      let reconciled = false;
      let nextCheckpointAt = ctx.metering.checkpointIntervalTokens;

      const initialChannel = await ctx.store.getChannel(ctx.channelId);
      const baseBilledUnits = BigInt(initialChannel?.billedUnits ?? "0");
      const otherReservedUnits =
        BigInt(initialChannel?.reservedUnits ?? "0") > reservedUnits
          ? BigInt(initialChannel?.reservedUnits ?? "0") - reservedUnits
          : 0n;

      try {
        for await (const chunk of ctx.upstream.streamChatCompletion(
          ctx.request,
          abortController.signal,
        )) {
          if (chunk.type === "delta") {
            emittedTokens += chunk.tokensDelta;
            if (chunk.content.length > 0) {
              enqueue(formatOpenAiChunk(requestId, ctx.model.id, chunk.content, null));
            } else if (chunk.reasoning) {
              enqueue(
                formatNamedSseEvent("mpp_thinking", { streamId, tokensEmitted: emittedTokens }),
              );
            }

            // Mode A: enforce mid-stream checkpoints every checkpointIntervalTokens
            if (ctx.mode === "stream-checkpoint" && emittedTokens >= nextCheckpointAt) {
              const targetOutputTokens = emittedTokens + ctx.metering.checkpointIntervalTokens;
              const projectedTurnCost = calculateTokenCostUnits(
                ctx.promptTokensEstimate,
                targetOutputTokens,
                ctx.model.inputPriceUnitsPer1M,
                ctx.model.outputPriceUnitsPer1M,
              );
              const requiredCumulative = baseBilledUnits + otherReservedUnits + projectedTurnCost;

              const currentRec = await ctx.store.getChannel(ctx.channelId);
              const currentCommitted = BigInt(currentRec?.latestCommittedUnits ?? "0");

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
                  requiredCumulativeUnits: requiredCumulative.toString(),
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
        const exactCostUnits = calculateTokenCostUnits(
          finalPromptTokens,
          finalCompletionTokens,
          ctx.model.inputPriceUnitsPer1M,
          ctx.model.outputPriceUnitsPer1M,
        );

        const updatedChannel = await ctx.store.reconcileBudget(
          ctx.channelId,
          reservedUnits,
          exactCostUnits,
          finalPromptTokens,
          finalCompletionTokens,
        );
        reconciled = true;

        const receipt: SignedMppReceipt = signReceipt(
          {
            requestId,
            channelId: ctx.channelId,
            model: ctx.model.id,
            promptTokens: finalPromptTokens,
            completionTokens: finalCompletionTokens,
            costUnits: exactCostUnits.toString(),
            cumulativeCommittedUnits: updatedChannel?.latestCommittedUnits ?? "0",
            timestamp: new Date().toISOString(),
          },
          ctx.receiptSigner,
        );

        enqueue(formatNamedSseEvent("mpp_receipt", receipt));
        enqueue("data: [DONE]\n\n");
      } catch (err) {
        console.error("[inferenx-gateway] Upstream stream error:", err);
        if (!reconciled && reservedUnits > 0n) {
          await ctx.store.reconcileBudget(ctx.channelId, reservedUnits, 0n, 0, 0).catch(() => {});
          reconciled = true;
        }
        enqueue(
          formatNamedSseEvent("error", {
            error: "UPSTREAM_ERROR",
            message: sanitizeUpstreamError(err),
          }),
        );
        enqueue("data: [DONE]\n\n");
      } finally {
        if (!reconciled && reservedUnits > 0n) {
          await ctx.store.reconcileBudget(ctx.channelId, reservedUnits, 0n, 0, 0).catch(() => {});
        }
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
  reservedUnits?: bigint;
  store: ChannelStore;
  upstream: UpstreamProvider;
  receiptSigner: Keypair;
}): Promise<{
  body: Record<string, unknown>;
  receipt: SignedMppReceipt;
}> {
  const requestId = `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const reservedUnits = ctx.reservedUnits ?? 0n;
  let content = "";
  let finishReason = "stop";
  let promptTokens = ctx.promptTokensEstimate;
  let completionTokens = 0;
  let reconciled = false;

  try {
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

    const exactCostUnits = calculateTokenCostUnits(
      promptTokens,
      completionTokens,
      ctx.model.inputPriceUnitsPer1M,
      ctx.model.outputPriceUnitsPer1M,
    );

    const updated = await ctx.store.reconcileBudget(
      ctx.channelId,
      reservedUnits,
      exactCostUnits,
      promptTokens,
      completionTokens,
    );
    reconciled = true;

    const receipt = signReceipt(
      {
        requestId,
        channelId: ctx.channelId,
        model: ctx.model.id,
        promptTokens,
        completionTokens,
        costUnits: exactCostUnits.toString(),
        cumulativeCommittedUnits: updated?.latestCommittedUnits ?? "0",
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
  } finally {
    if (!reconciled && reservedUnits > 0n) {
      await ctx.store.reconcileBudget(ctx.channelId, reservedUnits, 0n, 0, 0).catch(() => {});
    }
  }
}
