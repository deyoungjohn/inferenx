import type { GatewayConfig } from "./config.js";
import type { InternalModelConfig } from "./models.js";

/** Whether it draws from the free answers of our OpenRouter account. */
export function isFreeModel(model: InternalModelConfig): boolean {
  if (model.external) return false;
  return (
    model.id === "openrouter/free" ||
    model.id.endsWith(":free") ||
    (model.inputPriceUnitsPer1M === 0n && model.outputPriceUnitsPer1M === 0n)
  );
}

/** Testnet money is worth nothing, so a gateway there answers only with models that cost it nothing, or that its owner allows. */
export function isOffered(config: Pick<GatewayConfig, "network" | "openRouterApiKey">, model: InternalModelConfig): boolean {
  if (config.network !== "testnet") return true;
  return model.external ? model.external.testnet : !config.openRouterApiKey || isFreeModel(model);
}

/** A request that a model provider did not answer, in terms a caller can act on. */
export interface UpstreamFailure {
  status: 429 | 502 | 503;
  error: string;
  message: string;
  retryable: boolean;
  retryAfterSeconds?: number;
}

function secondsUntilReset(now = Date.now()): number {
  const day = 86_400_000;
  return Math.ceil((day - (now % day)) / 1000);
}

/** Describes a provider's error without its internals. */
export function describeUpstreamFailure(err: unknown): UpstreamFailure {
  const raw = err instanceof Error ? err.message : String(err);
  // Limits of this gateway's own OpenRouter account, which all free models share.
  if (raw.includes("free-models-per-day")) {
    return {
      status: 503,
      error: "FREE_ANSWERS_USED_UP",
      message:
        "This gateway has used up today's free answers from OpenRouter, for every free model. They come back at 00:00 UTC. Nothing was billed.",
      retryable: false,
      retryAfterSeconds: secondsUntilReset(),
    };
  }
  if (raw.includes("free-models-per-min")) {
    return {
      status: 503,
      error: "FREE_ANSWERS_BUSY",
      message:
        "This gateway has reached OpenRouter's limit of free answers per minute. Try again in a minute. Nothing was billed.",
      retryable: true,
      retryAfterSeconds: 60,
    };
  }
  if (raw.includes("429")) {
    return {
      status: 503,
      error: "UPSTREAM_ERROR",
      message: "Upstream provider is temporarily rate-limited (HTTP 429). Please retry shortly.",
      retryable: true,
      retryAfterSeconds: 10,
    };
  }
  if (raw.includes("503")) {
    return {
      status: 503,
      error: "UPSTREAM_ERROR",
      message: "Upstream provider is temporarily unavailable (HTTP 503). Please retry shortly.",
      retryable: true,
      retryAfterSeconds: 10,
    };
  }
  return {
    status: 502,
    error: "UPSTREAM_ERROR",
    message: "Upstream inference request failed. Please retry.",
    retryable: true,
  };
}

/** How long a used-up daily quota is believed before OpenRouter is asked again. */
const RECHECK_MS = 5 * 60_000;

/**
 * Shares out the free answers, which all callers of this gateway draw from one daily quota. Counts
 * start at 00:00 UTC, like the quota, and are kept in memory only.
 */
export class FreeAnswers {
  private day = 0;
  private readonly used = new Map<string, number>();
  private usedUp?: { until: number; failure: unknown };

  constructor(private readonly limits: { perChannel: number; perAddress: number }) {}

  /**
   * Counts one answer, or returns why it is refused. Pass no address when many users share one, as
   * behind a hosted MCP client.
   */
  take(model: InternalModelConfig, channelId: string, address?: string): UpstreamFailure | null {
    if (!isFreeModel(model) && !model.external?.testnet) return null;
    const now = Date.now();
    if (!model.external && this.usedUp && now < this.usedUp.until) return describeUpstreamFailure(this.usedUp.failure);
    const today = Math.floor(now / 86_400_000);
    if (today !== this.day) {
      this.day = today;
      this.used.clear();
    }
    const keys: Array<[key: string, who: string, limit: number]> = [
      [`channel:${channelId}`, "This channel", this.limits.perChannel],
    ];
    if (address) keys.push([`address:${address}`, "Your network address", this.limits.perAddress]);
    for (const [key, who, limit] of keys) {
      if ((this.used.get(key) ?? 0) < limit) continue;
      return {
        status: 429,
        error: "FREE_ANSWER_LIMIT",
        message: `${who} has had its ${limit} free answers for today. They come back at 00:00 UTC. The free answers are shared by everyone on this gateway. Nothing was billed.`,
        retryable: false,
        retryAfterSeconds: secondsUntilReset(now),
      };
    }
    for (const [key] of keys) this.used.set(key, (this.used.get(key) ?? 0) + 1);
    return null;
  }

  /** Remembers a used-up quota, so that the next callers hear it at once. */
  noteFailure(err: unknown, model: InternalModelConfig): void {
    if (model.external || describeUpstreamFailure(err).error !== "FREE_ANSWERS_USED_UP") return;
    const now = Date.now();
    this.usedUp = { until: Math.min(now + RECHECK_MS, now + secondsUntilReset(now) * 1000), failure: err };
  }
}
