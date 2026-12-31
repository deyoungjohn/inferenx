import { randomUUID } from "node:crypto";
import {
  calculateTokenCostUnits,
  signReceipt,
  type CostLimitNotice,
  type MppCheckpointEvent,
  type SignedMppReceipt,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { convertUsdUnitsToAssetUnits } from "./fx.js";
import type { RequestCostLimit } from "./cost-limit.js";
import type { InternalModelConfig } from "./models.js";
import type { GatewayDrain } from "./drain.js";
import { describeUpstreamFailure } from "./free-answers.js";
import { keepReservationAlive, type ChannelStore } from "./store.js";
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
  /** Billed when the caller leaves before the provider has reported the real number. */
  promptTokensEstimate: number;
  /** What checkpoints reserve for the prompt, when it can count far more than the estimate. */
  mostPromptTokens?: number;
  reservedUnits?: bigint;
  usdPerAsset?: number;
  store: ChannelStore;
  upstream: UpstreamProvider;
  commitNotifier: CommitNotifier;
  receiptSigner: Keypair;
  metering: MeteringOptions;
  /** Lease ID the initial budget was reserved under. */
  reservationId?: string;
  drain?: GatewayDrain;
  /** Told when the provider fails, before the caller is. */
  onUpstreamFailure?: (err: unknown) => void;
  /** Told when a checkpoint asks the caller to sign for more. */
  onQuote?: (requiredUnits: bigint, shortfallUnits: bigint) => void;
  /** Set when the caller limited what this request may cost. */
  costLimit?: RequestCostLimit;
}

function formatOpenAiChunk(
  requestId: string,
  modelId: string,
  content: string | null,
  finishReason: string | null,
  toolCalls?: Array<Record<string, unknown>>,
  costLimitNotice?: CostLimitNotice | null,
): string {
  const delta: Record<string, unknown> = {};
  if (content !== null) delta.content = content;
  if (toolCalls && toolCalls.length > 0) delta.tool_calls = toolCalls;
  const payload = {
    id: requestId,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: modelId,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason,
      },
    ],
    ...(costLimitNotice ? { inferenx_cost_limit: costLimitNotice } : {}),
  };
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function formatNamedSseEvent(eventName: string, data: unknown): string {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** The price of a request, held to the caller's cost limit if it set one. */
function billableUnits(
  ctx: { model: InternalModelConfig; usdPerAsset?: number; costLimit?: RequestCostLimit },
  promptTokens: number,
  completionTokens: number,
): bigint {
  const cost = convertUsdUnitsToAssetUnits(
    calculateTokenCostUnits(
      promptTokens,
      completionTokens,
      ctx.model.inputPriceUnitsPer1M,
      ctx.model.outputPriceUnitsPer1M,
    ),
    ctx.usdPerAsset ?? 1,
  );
  return ctx.costLimit?.billable(cost) ?? cost;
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
  signal: AbortSignal,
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
    if (remainingMs <= 0 || signal.aborted) {
      return { ok: false, committedUnits: committed, status: ch.status };
    }

    await notifier.waitForUpdate(channelId, Math.min(remainingMs, 250));
  }
}

/**
 * Turns the abort error a provider throws on shutdown into a normal end of stream, so the
 * caller still gets a receipt for the partial answer it is billed for.
 */
async function* endOnShutdown<T>(
  source: AsyncIterable<T>,
  shutdown: AbortSignal | undefined,
): AsyncGenerator<T> {
  try {
    yield* source;
  } catch (err) {
    if (!shutdown?.aborted) throw err;
  }
}

/**
 * Creates a metered Web ReadableStream (text/event-stream) implementing Mode A
 * mid-stream `mpp_checkpoint` verification with atomic incremental budget reservation,
 * disconnect-safe token billing, grace-window abort on missed commitment,
 * exact BigInt usage reconciliation, roll-forward prepaid credit, and signed `mpp_receipt`.
 */
export function createMeteredSseStream(ctx: StreamMeterContext): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const requestId = `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const streamId = `str_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const abortController = new AbortController();
  let totalReservedUnits = ctx.reservedUnits ?? 0n;
  let streamClosed = false;
  let callerLeft = false;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueue = (chunk: string) => {
        if (streamClosed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          streamClosed = true;
        }
      };

      const safeClose = () => {
        if (streamClosed) return;
        streamClosed = true;
        try {
          controller.close();
        } catch {
          // Controller already closed or cancelled by client
        }
      };

      /** Sends the final chunk, explaining itself when the caller's cost limit ended the answer. */
      const enqueueFinish = (
        finishReason: string,
        promptTokens: number,
        completionTokens: number,
      ): void => {
        const concluded = ctx.costLimit?.conclude({
          finishReason,
          completionTokens,
          costUnits: billableUnits(ctx, promptTokens, completionTokens),
        });
        enqueue(
          formatOpenAiChunk(
            requestId,
            ctx.model.id,
            null,
            concluded?.finishReason ?? finishReason,
            undefined,
            concluded?.notice,
          ),
        );
      };

      const inFlight = ctx.drain?.begin();
      const onShutdown = () => abortController.abort();
      inFlight?.signal.addEventListener("abort", onShutdown, { once: true });
      const stopRenewing = keepReservationAlive(ctx.store, ctx.channelId, ctx.reservationId);

      let emittedTokens = 0;
      let finalPromptTokens = ctx.promptTokensEstimate;
      let finalCompletionTokens = 0;
      let receivedDone = false;
      let paymentAborted = false;
      let costLimitAborted = false;
      let reconciled = false;
      let nextCheckpointAt = ctx.metering.checkpointIntervalTokens;
      const reservedCost = (completionTokens: number): bigint =>
        convertUsdUnitsToAssetUnits(
          calculateTokenCostUnits(
            ctx.mostPromptTokens ?? ctx.promptTokensEstimate,
            completionTokens,
            ctx.model.inputPriceUnitsPer1M,
            ctx.model.outputPriceUnitsPer1M,
          ),
          ctx.usdPerAsset ?? 1,
        );

      /** Bills an answer that broke off. A provider that failed before its first word costs nothing. */
      const billBrokenOff = async (): Promise<void> => {
        const completionTokens = receivedDone
          ? finalCompletionTokens
          : Math.max(finalCompletionTokens, emittedTokens);
        // When the caller hung up, the provider already had the prompt.
        const owed = completionTokens > 0 || callerLeft;
        await ctx.store
          .reconcileBudget(
            ctx.channelId,
            totalReservedUnits,
            owed ? billableUnits(ctx, finalPromptTokens, completionTokens) : 0n,
            owed ? finalPromptTokens : 0,
            completionTokens,
            ctx.reservationId,
          )
          .catch(() => {});
      };

      try {
        for await (const chunk of endOnShutdown(
          ctx.upstream.streamChatCompletion(ctx.request, abortController.signal),
          inFlight?.signal,
        )) {
          if (chunk.type === "delta") {
            emittedTokens += chunk.tokensDelta;
            let delivered = false;
            const deliver = () => {
              if (delivered) return;
              delivered = true;
              if (chunk.content.length > 0 || (chunk.toolCalls && chunk.toolCalls.length > 0)) {
                enqueue(
                  formatOpenAiChunk(
                    requestId,
                    ctx.model.id,
                    chunk.content.length > 0 ? chunk.content : null,
                    null,
                    chunk.toolCalls,
                  ),
                );
              } else if (chunk.reasoning) {
                enqueue(
                  formatNamedSseEvent("mpp_thinking", { streamId, tokensEmitted: emittedTokens }),
                );
              }
            };
            // Some providers send a long answer or a tool call in one piece. What goes beyond the signed
            // amount waits for its checkpoint.
            const waitsForPayment =
              ctx.mode === "stream-checkpoint" &&
              reservedCost(Math.min(emittedTokens, ctx.costLimit?.maxTokens ?? emittedTokens)) > totalReservedUnits;
            if (!waitsForPayment) deliver();

            // Providers normally stop at maxTokens themselves. Streamed counts are estimates, so only
            // step in when one has clearly ignored it.
            if (
              ctx.costLimit &&
              emittedTokens >= ctx.costLimit.maxTokens * 2 + ctx.metering.checkpointIntervalTokens
            ) {
              costLimitAborted = true;
              abortController.abort();
              break;
            }

            // Mode A: enforce mid-stream checkpoints with atomic incremental reservation
            if (ctx.mode === "stream-checkpoint" && emittedTokens >= nextCheckpointAt) {
              // Never ask for credit beyond what a cost limit lets this answer use.
              const targetOutputTokens = Math.min(
                emittedTokens + ctx.metering.checkpointIntervalTokens,
                ctx.costLimit?.maxTokens ?? Number.POSITIVE_INFINITY,
              );
              const projectedTurnCost = reservedCost(targetOutputTokens);
              const additionalReserveNeeded =
                projectedTurnCost > totalReservedUnits
                  ? projectedTurnCost - totalReservedUnits
                  : 0n;

              if (additionalReserveNeeded > 0n) {
                let stepReservation = await ctx.store.reserveBudget(
                  ctx.channelId,
                  additionalReserveNeeded,
                  ctx.reservationId,
                );

                // Siblings can consume freshly committed credit first: ask again until the deadline.
                const checkpointDeadline = Date.now() + ctx.metering.checkpointDeadlineMs;
                while (
                  !stepReservation.ok &&
                  stepReservation.reason === "INSUFFICIENT_COMMITTED_CREDIT" &&
                  Date.now() < checkpointDeadline &&
                  !abortController.signal.aborted
                ) {
                  const rec = stepReservation.record ?? (await ctx.store.getChannel(ctx.channelId));
                  if (!rec || rec.status !== "OPEN") {
                    paymentAborted = true;
                    abortController.abort();
                    break;
                  }
                  const requiredCumulative =
                    BigInt(rec.billedUnits ?? "0") +
                    BigInt(rec.reservedUnits ?? "0") +
                    additionalReserveNeeded;

                  const checkpointEvent: MppCheckpointEvent = {
                    streamId,
                    channelId: ctx.channelId,
                    tokensEmitted: emittedTokens,
                    requiredCumulativeUnits: requiredCumulative.toString(),
                    deadlineMs: ctx.metering.checkpointDeadlineMs,
                  };
                  ctx.onQuote?.(requiredCumulative, additionalReserveNeeded);
                  enqueue(formatNamedSseEvent("mpp_checkpoint", checkpointEvent));

                  const waited = await waitForCommitmentThreshold(
                    ctx.store,
                    ctx.commitNotifier,
                    ctx.channelId,
                    requiredCumulative,
                    Math.max(1, checkpointDeadline - Date.now()),
                    abortController.signal,
                  );

                  if (!waited.ok) {
                    paymentAborted = true;
                    abortController.abort();
                    break;
                  }

                  // Re-attempt atomic reservation after fresh commitment arrives
                  stepReservation = await ctx.store.reserveBudget(
                    ctx.channelId,
                    additionalReserveNeeded,
                    ctx.reservationId,
                  );
                }

                if (paymentAborted || !stepReservation.ok) {
                  paymentAborted = true;
                  abortController.abort();
                  if (!delivered) emittedTokens -= chunk.tokensDelta;
                  break;
                }

                totalReservedUnits += additionalReserveNeeded;
              }

              nextCheckpointAt = emittedTokens + ctx.metering.checkpointIntervalTokens;
            }
            deliver();
          } else if (chunk.type === "done") {
            receivedDone = true;
            finalPromptTokens = chunk.promptTokens;
            finalCompletionTokens = chunk.completionTokens;
            enqueueFinish(chunk.finishReason, chunk.promptTokens, chunk.completionTokens);
          }
        }

        if (paymentAborted && !inFlight?.signal.aborted) {
          finalCompletionTokens = Math.max(finalCompletionTokens, emittedTokens);
          enqueue(formatOpenAiChunk(requestId, ctx.model.id, null, "payment_required"));
        } else if (!receivedDone) {
          // Client disconnected/cancelled before [DONE] — bill all emitted output tokens
          finalCompletionTokens = Math.max(finalCompletionTokens, emittedTokens);
          if (inFlight?.signal.aborted) {
            enqueue(formatOpenAiChunk(requestId, ctx.model.id, null, "gateway_shutdown"));
          } else if (costLimitAborted) {
            enqueueFinish("length", finalPromptTokens, finalCompletionTokens);
          }
        }

        // Exact BigInt reconciliation
        const exactCostUnits = billableUnits(ctx, finalPromptTokens, finalCompletionTokens);

        const updatedChannel = await ctx.store.reconcileBudget(
          ctx.channelId,
          totalReservedUnits,
          exactCostUnits,
          finalPromptTokens,
          finalCompletionTokens,
          ctx.reservationId,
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
        if (!reconciled) {
          await billBrokenOff();
          reconciled = true;
        }
        ctx.onUpstreamFailure?.(err);
        const { status: _status, ...failure } = describeUpstreamFailure(err);
        enqueue(formatNamedSseEvent("error", failure));
        enqueue("data: [DONE]\n\n");
      } finally {
        if (!reconciled && totalReservedUnits > 0n) await billBrokenOff();
        stopRenewing();
        inFlight?.signal.removeEventListener("abort", onShutdown);
        inFlight?.end();
        safeClose();
      }
    },
    cancel() {
      callerLeft = true;
      streamClosed = true;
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
  usdPerAsset?: number;
  store: ChannelStore;
  upstream: UpstreamProvider;
  receiptSigner: Keypair;
  reservationId?: string;
  drain?: GatewayDrain;
  /** Aborts when the caller disconnects: stops the model and bills only what it wrote so far. */
  clientSignal?: AbortSignal;
  /** Set when the caller limited what this request may cost. */
  costLimit?: RequestCostLimit;
}): Promise<{
  body: Record<string, unknown>;
  receipt: SignedMppReceipt;
}> {
  const requestId = `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const reservedUnits = ctx.reservedUnits ?? 0n;
  let content = "";
  const accumulatedToolCalls = new Map<
    number,
    { id: string; type: string; function: { name: string; arguments: string } }
  >();
  let finishReason = "stop";
  let promptTokens = ctx.promptTokensEstimate;
  let completionTokens = 0;
  let reconciled = false;
  let receivedDone = false;
  const inFlight = ctx.drain?.begin();
  const signals = [inFlight?.signal, ctx.clientSignal].filter((s) => s !== undefined);
  const stopSignal = signals.length > 0 ? AbortSignal.any(signals) : undefined;
  const stopRenewing = keepReservationAlive(ctx.store, ctx.channelId, ctx.reservationId);

  try {
    try {
      for await (const chunk of ctx.upstream.streamChatCompletion(ctx.request, stopSignal)) {
        if (chunk.type === "delta") {
          content += chunk.content;
          if (chunk.toolCalls) {
            for (const tc of chunk.toolCalls) {
              const idx = typeof tc.index === "number" ? tc.index : 0;
              const existing = accumulatedToolCalls.get(idx) ?? {
                id: "",
                type: "function",
                function: { name: "", arguments: "" },
              };
              if (typeof tc.id === "string" && tc.id) existing.id = tc.id;
              if (typeof tc.type === "string" && tc.type) existing.type = tc.type;
              const fn = tc.function as { name?: string; arguments?: string } | undefined;
              if (typeof fn?.name === "string") existing.function.name += fn.name;
              if (typeof fn?.arguments === "string") existing.function.arguments += fn.arguments;
              accumulatedToolCalls.set(idx, existing);
            }
          }
          completionTokens += chunk.tokensDelta;
        } else if (chunk.type === "done") {
          receivedDone = true;
          finishReason = chunk.finishReason;
          promptTokens = chunk.promptTokens;
          completionTokens = chunk.completionTokens;
        }
      }
    } catch (err) {
      if (!ctx.clientSignal?.aborted) throw err;
    }
    if (inFlight?.signal.aborted && !receivedDone) {
      throw new Error("Upstream request stopped: gateway is restarting (503). Please retry.");
    }

    const exactCostUnits = billableUnits(ctx, promptTokens, completionTokens);

    const updated = await ctx.store.reconcileBudget(
      ctx.channelId,
      reservedUnits,
      exactCostUnits,
      promptTokens,
      completionTokens,
      ctx.reservationId,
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

    const concluded = ctx.costLimit?.conclude({
      finishReason,
      completionTokens,
      costUnits: exactCostUnits,
    });

    const toolCallsList =
      accumulatedToolCalls.size > 0
        ? Array.from(accumulatedToolCalls.entries())
            .sort(([a], [b]) => a - b)
            .map(([, v]) => v)
        : undefined;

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
            message: {
              role: "assistant",
              content: toolCallsList && !content ? null : content,
              ...(toolCallsList ? { tool_calls: toolCallsList } : {}),
            },
            finish_reason: concluded?.finishReason ?? finishReason,
          },
        ],
        ...(concluded?.notice ? { inferenx_cost_limit: concluded.notice } : {}),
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
      await ctx.store
        .reconcileBudget(ctx.channelId, reservedUnits, 0n, 0, 0, ctx.reservationId)
        .catch(() => {});
    }
    stopRenewing();
    inFlight?.end();
  }
}
