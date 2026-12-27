import { z } from "zod";

/** `finish_reason` of an answer the gateway stopped to stay within the caller's cost limit. */
export const COST_LIMIT_FINISH_REASON = "cost_limit";

export const CostLimitOptionSchema = z.object({
  action: z.string(),
  description: z.string(),
  /** For `raise_limit`: a limit that covers the whole request. */
  maxCostUnits: z.string().optional(),
});

/**
 * Tells a caller that its own cost limit, not an error, shaped the outcome.
 *
 * - `COST_LIMIT_REACHED`: the answer was stopped early and is incomplete.
 * - `COST_LIMIT_TOO_LOW`: the request was refused before it ran, and nothing was billed.
 * - `COST_LIMIT_EXCEEDED`: the model used more tokens than estimated, so the cost passed the limit.
 */
export const CostLimitNoticeSchema = z.object({
  code: z.enum(["COST_LIMIT_REACHED", "COST_LIMIT_TOO_LOW", "COST_LIMIT_EXCEEDED"]),
  message: z.string(),
  maxCostUnits: z.string(),
  costUnits: z.string(),
  options: z.array(CostLimitOptionSchema),
});

export type CostLimitOption = z.infer<typeof CostLimitOptionSchema>;
export type CostLimitNotice = z.infer<typeof CostLimitNoticeSchema>;

/** Renders a notice with its options as plain text, for logs, terminals and tool results. */
export function formatCostLimitNotice(notice: CostLimitNotice): string {
  return [
    notice.message,
    ...(notice.options.length > 0 ? ["Options:"] : []),
    ...notice.options.map((option) => `- ${option.description}`),
  ].join("\n");
}
