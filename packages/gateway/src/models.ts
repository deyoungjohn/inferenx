import { formatStroopsToDecimal, type ModelPricing } from "@inferenx/shared";

export interface InternalModelConfig {
  id: string;
  provider: string;
  contextWindow: number;
  inputPriceStroopsPer1M: bigint;
  outputPriceStroopsPer1M: bigint;
  supportsStreaming: boolean;
}

/**
 * Nominal gateway relay floor for `:free` OpenRouter models so Stellar MPP
 * payment channels still meter & settle non-zero micro-stroops per token
 * ($0.01 / 1M input, $0.02 / 1M output).
 */
export const FREE_MODEL_RELAY_INPUT_STROOPS_PER_1M = 100_000n;
export const FREE_MODEL_RELAY_OUTPUT_STROOPS_PER_1M = 200_000n;

/**
 * Built-in baseline OpenRouter model catalog with integer 7-decimal stroop pricing per 1M tokens.
 * (1 USDC = 10_000_000n stroops; e.g. $0.15/1M = 1_500_000n stroops/1M)
 */
export const DEFAULT_MODELS: InternalModelConfig[] = [
  {
    id: "openai/gpt-4o-mini",
    provider: "openrouter",
    contextWindow: 128_000,
    inputPriceStroopsPer1M: 2_000_000n, // $0.20 / 1M input
    outputPriceStroopsPer1M: 8_000_000n, // $0.80 / 1M output
    supportsStreaming: true,
  },
  {
    id: "anthropic/claude-sonnet-4",
    provider: "openrouter",
    contextWindow: 200_000,
    inputPriceStroopsPer1M: 35_000_000n, // $3.50 / 1M input
    outputPriceStroopsPer1M: 175_000_000n, // $17.50 / 1M output
    supportsStreaming: true,
  },
  {
    id: "google/gemini-2.5-flash",
    provider: "openrouter",
    contextWindow: 1_000_000,
    inputPriceStroopsPer1M: 3_500_000n, // $0.35 / 1M input
    outputPriceStroopsPer1M: 12_000_000n, // $1.20 / 1M output
    supportsStreaming: true,
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct",
    provider: "openrouter",
    contextWindow: 131_072,
    inputPriceStroopsPer1M: 5_000_000n, // $0.50 / 1M input
    outputPriceStroopsPer1M: 9_000_000n, // $0.90 / 1M output
    supportsStreaming: true,
  },
];

/**
 * Converts an OpenRouter per-token USD price string (e.g. "0.00000015" or "0")
 * into exact 7-decimal stroops per 1,000,000 tokens using pure string/BigInt math.
 *
 * Math: 1 USD = 10^7 stroops, 1M tokens = 10^6 tokens -> factor = 10^13.
 */
export function usdPerTokenToStroopsPer1M(
  usdPerTokenRaw: string | number | undefined,
  floorStroopsPer1M: bigint,
  markupBps: bigint = 0n,
): bigint {
  if (usdPerTokenRaw === undefined || usdPerTokenRaw === null) {
    return floorStroopsPer1M;
  }

  let str = String(usdPerTokenRaw).trim();
  if (!str || str === "0" || str.startsWith("-")) {
    return floorStroopsPer1M;
  }

  // Handle scientific notation (e.g. "1.5e-7") safely into fixed decimal string
  if (/[eE]/.test(str)) {
    const num = Number(str);
    if (!Number.isFinite(num) || num <= 0) return floorStroopsPer1M;
    str = num.toFixed(18);
  }

  if (!/^\d+(?:\.\d+)?$/.test(str)) {
    return floorStroopsPer1M;
  }

  const [whole = "0", frac = ""] = str.split(".");
  // Multiply by 10^13: take up to 13 fractional digits, rounding up if any remainder > 0
  const frac13 = frac.slice(0, 13).padEnd(13, "0");
  const remainder = frac.slice(13);
  const hasRemainder = /[1-9]/.test(remainder);

  let base = BigInt(whole) * 10_000_000_000_000n + BigInt(frac13) + (hasRemainder ? 1n : 0n);
  if (base <= 0n) {
    return floorStroopsPer1M;
  }

  if (markupBps > 0n) {
    base = (base * (10_000n + markupBps) + 9_999n) / 10_000n;
  }

  return base < floorStroopsPer1M ? floorStroopsPer1M : base;
}

export function serializeModelPricing(model: InternalModelConfig): ModelPricing {
  return {
    id: model.id,
    provider: model.provider,
    contextWindow: model.contextWindow,
    inputPriceStroopsPer1M: model.inputPriceStroopsPer1M.toString(),
    outputPriceStroopsPer1M: model.outputPriceStroopsPer1M.toString(),
    inputPriceUsdPer1M: formatStroopsToDecimal(model.inputPriceStroopsPer1M),
    outputPriceUsdPer1M: formatStroopsToDecimal(model.outputPriceStroopsPer1M),
    supportsStreaming: model.supportsStreaming,
  };
}

export function findModelById(
  modelId: string,
  models: InternalModelConfig[] = DEFAULT_MODELS,
): InternalModelConfig | undefined {
  return models.find((m) => m.id === modelId);
}

export interface ModelCatalogOptions {
  staticModels?: InternalModelConfig[];
  enableLiveOpenRouter?: boolean;
  openRouterCatalogUrl?: string;
  cacheTtlMs?: number;
  markupBps?: bigint;
  fetchImpl?: typeof fetch;
}

interface OpenRouterModelsResponse {
  data?: Array<{
    id?: string;
    context_length?: number;
    pricing?: {
      prompt?: string | number;
      completion?: string | number;
    };
  }>;
}

/**
 * Dynamic model catalog backed by built-in defaults + live OpenRouter `/api/v1/models`
 * discovery (cached with TTL) and automatic `:free` model relay pricing support.
 */
export class ModelCatalog {
  private readonly staticMap = new Map<string, InternalModelConfig>();
  private readonly liveMap = new Map<string, InternalModelConfig>();
  private readonly enableLiveOpenRouter: boolean;
  private readonly openRouterCatalogUrl: string;
  private readonly cacheTtlMs: number;
  private readonly markupBps: bigint;
  private readonly fetchImpl: typeof fetch;
  private lastFetchedAt = 0;

  constructor(options: ModelCatalogOptions = {}) {
    for (const m of options.staticModels ?? DEFAULT_MODELS) {
      this.staticMap.set(m.id, m);
    }
    this.enableLiveOpenRouter = options.enableLiveOpenRouter ?? false;
    this.openRouterCatalogUrl =
      options.openRouterCatalogUrl ?? "https://openrouter.ai/api/v1/models";
    this.cacheTtlMs = options.cacheTtlMs ?? 15 * 60 * 1000;
    this.markupBps = options.markupBps ?? 0n;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async refreshIfNeeded(force: boolean = false): Promise<void> {
    if (!this.enableLiveOpenRouter) return;
    const now = Date.now();
    if (!force && this.lastFetchedAt > 0 && now - this.lastFetchedAt < this.cacheTtlMs) {
      return;
    }

    try {
      const res = await this.fetchImpl(this.openRouterCatalogUrl, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;

      const json = (await res.json()) as OpenRouterModelsResponse;
      if (!Array.isArray(json.data)) return;

      this.liveMap.clear();
      for (const item of json.data) {
        if (!item?.id) continue;
        const inputPrice = usdPerTokenToStroopsPer1M(
          item.pricing?.prompt,
          FREE_MODEL_RELAY_INPUT_STROOPS_PER_1M,
          this.markupBps,
        );
        const outputPrice = usdPerTokenToStroopsPer1M(
          item.pricing?.completion,
          FREE_MODEL_RELAY_OUTPUT_STROOPS_PER_1M,
          this.markupBps,
        );

        this.liveMap.set(item.id, {
          id: item.id,
          provider: "openrouter",
          contextWindow:
            typeof item.context_length === "number" && item.context_length > 0
              ? item.context_length
              : 128_000,
          inputPriceStroopsPer1M: inputPrice,
          outputPriceStroopsPer1M: outputPrice,
          supportsStreaming: true,
        });
      }
      this.lastFetchedAt = now;
    } catch {
      // Non-fatal: keep static defaults + any previously cached models
    }
  }

  async listModels(): Promise<InternalModelConfig[]> {
    await this.refreshIfNeeded(false);
    if (this.liveMap.size === 0) {
      return Array.from(this.staticMap.values());
    }
    const merged = new Map<string, InternalModelConfig>(this.staticMap);
    for (const [id, m] of this.liveMap.entries()) {
      merged.set(id, m);
    }
    return Array.from(merged.values());
  }

  async resolveModel(modelId: string): Promise<InternalModelConfig | undefined> {
    const trimmed = modelId.trim();
    if (!trimmed) return undefined;

    const liveHit = this.liveMap.get(trimmed);
    if (liveHit) return liveHit;

    const staticHit = this.staticMap.get(trimmed);
    if (staticHit && !this.enableLiveOpenRouter) {
      return staticHit;
    }

    await this.refreshIfNeeded(false);

    const refreshedLiveHit = this.liveMap.get(trimmed);
    if (refreshedLiveHit) return refreshedLiveHit;
    if (staticHit) return staticHit;

    // Fallback for any OpenRouter `:free` model even if catalog endpoint is unreachable
    if (this.enableLiveOpenRouter && trimmed.endsWith(":free") && trimmed.includes("/")) {
      return {
        id: trimmed,
        provider: "openrouter",
        contextWindow: 128_000,
        inputPriceStroopsPer1M: FREE_MODEL_RELAY_INPUT_STROOPS_PER_1M,
        outputPriceStroopsPer1M: FREE_MODEL_RELAY_OUTPUT_STROOPS_PER_1M,
        supportsStreaming: true,
      };
    }

    return undefined;
  }
}
