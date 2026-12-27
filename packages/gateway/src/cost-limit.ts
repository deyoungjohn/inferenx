import {
  COST_LIMIT_FINISH_REASON,
  formatCostLimitNotice,
  type CostLimitNotice,
  type CostLimitOption,
} from "@inferenx/shared";

/** Smallest answer worth starting; below this the request is refused instead of being cut short. */
const MIN_OUTPUT_TOKENS = 16;

const CHEAPER_MODEL: CostLimitOption = {
  action: "use_cheaper_model",
  description: "Use a cheaper model. Prices are listed at GET /v1/models.",
};

function raiseLimit(maxCostUnits: bigint, covers: string): CostLimitOption {
  return {
    action: "raise_limit",
    description: `Send the request again with a cost limit of ${maxCostUnits} units, which covers ${covers}.`,
    maxCostUnits: maxCostUnits.toString(),
  };
}

/** Applies a caller's cost limit to one chat request by bounding how much the model may write. */
export class RequestCostLimit {
  private constructor(
    readonly maxCostUnits: bigint,
    /** Output tokens the request may use: what was asked for, or fewer if the limit requires it. */
    readonly maxTokens: number,
    private readonly requestedMaxTokens: number,
    private readonly fullCostUnits: bigint,
  ) {}

  static plan(params: {
    maxCostUnits: bigint;
    promptTokensEstimate: number;
    requestedMaxTokens: number;
    /** Cost in the channel's asset units. */
    cost: (promptTokens: number, completionTokens: number) => bigint;
  }): { ok: true; limit: RequestCostLimit } | { ok: false; notice: CostLimitNotice } {
    const { maxCostUnits, requestedMaxTokens, cost } = params;
    // Prompt estimates are rough, so leave room for the real count to come out higher.
    const promptTokens = Math.ceil(params.promptTokensEstimate * 1.1) + 16;
    const fullCostUnits = cost(promptTokens, requestedMaxTokens);

    let low = 0;
    let high = requestedMaxTokens;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (cost(promptTokens, mid) <= maxCostUnits) low = mid;
      else high = mid - 1;
    }

    const minimum = Math.min(MIN_OUTPUT_TOKENS, requestedMaxTokens);
    if (low < minimum) {
      return {
        ok: false,
        notice: {
          code: "COST_LIMIT_TOO_LOW",
          message: `Not started: the cost limit of ${maxCostUnits} units does not cover the prompt and a short answer, which need about ${cost(promptTokens, minimum)} units. Nothing was billed.`,
          maxCostUnits: maxCostUnits.toString(),
          costUnits: "0",
          options: [
            raiseLimit(fullCostUnits, `an answer of up to ${requestedMaxTokens} tokens`),
            { action: "shorten_prompt", description: "Shorten the prompt." },
            CHEAPER_MODEL,
          ],
        },
      };
    }
    return {
      ok: true,
      limit: new RequestCostLimit(maxCostUnits, low, requestedMaxTokens, fullCostUnits),
    };
  }

  /** Decides how a finished answer is reported. `notice` is null when the limit played no part. */
  conclude(outcome: { finishReason: string; completionTokens: number; costUnits: bigint }): {
    finishReason: string;
    notice: CostLimitNotice | null;
  } {
    const { costUnits, completionTokens } = outcome;
    const stoppedByLimit =
      this.maxTokens < this.requestedMaxTokens && outcome.finishReason === "length";

    if (stoppedByLimit) {
      return {
        finishReason: COST_LIMIT_FINISH_REASON,
        notice: {
          code: "COST_LIMIT_REACHED",
          message: `Stopped early: this answer reached the request's cost limit of ${this.maxCostUnits} units, so it is incomplete. This is not an error. It used ${completionTokens} output tokens and cost ${costUnits} units.`,
          maxCostUnits: this.maxCostUnits.toString(),
          costUnits: costUnits.toString(),
          options: [
            raiseLimit(
              this.fullCostUnits,
              `the full ${this.requestedMaxTokens} output tokens requested`,
            ),
            {
              action: "continue",
              description:
                "Continue from here: send the partial answer back as an assistant message and ask the model to go on. The new request has its own limit.",
            },
            CHEAPER_MODEL,
          ],
        },
      };
    }

    if (costUnits > this.maxCostUnits) {
      return {
        finishReason: outcome.finishReason,
        notice: {
          code: "COST_LIMIT_EXCEEDED",
          message: `This request cost ${costUnits} units, above its limit of ${this.maxCostUnits}, because the model counted more tokens than the gateway estimated.`,
          maxCostUnits: this.maxCostUnits.toString(),
          costUnits: costUnits.toString(),
          options: [raiseLimit(this.fullCostUnits, "a request of this size"), CHEAPER_MODEL],
        },
      };
    }
    return { finishReason: outcome.finishReason, notice: null };
  }
}

/** Images have a fixed price, so a limit below it refuses the request before it runs. */
export function imageCostLimitNotice(
  maxCostUnits: bigint,
  costUnits: bigint,
  imageCount: number,
): CostLimitNotice | null {
  if (costUnits <= maxCostUnits) return null;
  const images = imageCount === 1 ? "this image costs" : `these ${imageCount} images cost`;
  return {
    code: "COST_LIMIT_TOO_LOW",
    message: `Not started: ${images} ${costUnits} units, above the request's cost limit of ${maxCostUnits}. Nothing was billed.`,
    maxCostUnits: maxCostUnits.toString(),
    costUnits: "0",
    options: [
      raiseLimit(costUnits, "the full price"),
      ...(imageCount > 1
        ? [{ action: "request_fewer_images", description: "Ask for fewer images." }]
        : []),
      {
        action: "use_cheaper_model",
        description: "Use a cheaper model. Prices are listed at GET /v1/images/models.",
      },
    ],
  };
}

/** OpenAI-shaped, because SDKs built for that API only surface `error.message`. */
export function costLimitErrorBody(notice: CostLimitNotice): Record<string, unknown> {
  return {
    error: {
      message: formatCostLimitNotice(notice),
      type: "invalid_request_error",
      code: notice.code,
    },
    ...notice,
  };
}
