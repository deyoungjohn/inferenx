import { formatBaseUnitsToDecimal, type ModelPricing } from "@inferenx/shared";

export interface InternalModelConfig {
  id: string;
  provider: string;
  contextWindow: number;
  inputPriceUnitsPer1M: bigint;
  outputPriceUnitsPer1M: bigint;
  supportsStreaming: boolean;
  /** The provider says this model thinks before answering unless told otherwise. */
  reasonsByDefault?: boolean;
  /** The provider's list does not rule out that this model thinks when nobody asks it to. */
  mayReason?: boolean;
  /** The provider charges more for audio than for text. We bill one input price, so audio is refused. */
  audioCostsMore?: boolean;
  /** Longer prompts, in our own estimate, are refused, because the provider charges more for them. */
  maxPromptTokens?: number;
  /** Set for a model from `PROVIDERS_FILE`: whether it takes pictures, and whether this Testnet gateway offers it. */
  external?: { images: boolean; testnet: boolean };
}

/**
 * Nominal gateway relay floor for `:free` OpenRouter models so Stellar MPP
 * payment channels still meter & settle non-zero micro-units per token
 * ($0.01 / 1M input, $0.02 / 1M output).
 */
export const FREE_MODEL_RELAY_INPUT_UNITS_PER_1M = 100_000n;
export const FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M = 200_000n;

/**
 * Dynamic routers without deterministic per-token pricing (e.g. `openrouter/auto`,
 * which uses "-1" sentinel pricing and can route to $5-$75/1M frontier models) are
 * explicitly denied to prevent Mainnet pricing arbitrage.
 */
export const DENIED_DYNAMIC_MODEL_IDS = new Set<string>(["openrouter/auto"]);

/** From here on, a price for long prompts is not worth charging everyone for. */
const LONG_PROMPT_TOKENS = 100_000;

/** Batch models only work through OpenRouter's Batch API. The others search the web by themselves, for a fee per search. */
const DENIED_MODEL_PATTERN = /:batch$|:online$|^perplexity\/|search|deep-research/;

/**
 * Used only while OpenRouter's own list cannot be read, because models are retired without notice.
 * Built-in baseline OpenRouter model catalog with integer 7-decimal unit pricing per 1M tokens.
 * (1 USDC = 10_000_000n units; e.g. $0.15/1M = 1_500_000n units/1M)
 */
export const DEFAULT_MODELS: InternalModelConfig[] = [
  {
    id: "openai/gpt-4o-mini",
    provider: "openrouter",
    contextWindow: 128_000,
    inputPriceUnitsPer1M: 2_000_000n, // $0.20 / 1M input
    outputPriceUnitsPer1M: 8_000_000n, // $0.80 / 1M output
    supportsStreaming: true,
  },
  {
    id: "anthropic/claude-sonnet-4",
    provider: "openrouter",
    contextWindow: 200_000,
    inputPriceUnitsPer1M: 35_000_000n, // $3.50 / 1M input
    outputPriceUnitsPer1M: 175_000_000n, // $17.50 / 1M output
    supportsStreaming: true,
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct",
    provider: "openrouter",
    contextWindow: 131_072,
    inputPriceUnitsPer1M: 5_000_000n, // $0.50 / 1M input
    outputPriceUnitsPer1M: 9_000_000n, // $0.90 / 1M output
    supportsStreaming: true,
  },
];

/**
 * Parses a non-negative decimal price string. Returns `null` if missing, negative
 * (such as OpenRouter's `"-1"` sentinel for variable/auto-routed models), or invalid.
 */
function parseNonNegativePriceNumber(raw: string | number | undefined): number | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (!str || str.startsWith("-")) return null;
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

/**
 * Returns true if an optional non-token OpenRouter surcharge field is strictly positive or negative/variable.
 */
function hasUnsupportedSurcharge(raw: string | number | undefined): boolean {
  if (raw === undefined || raw === null) return false;
  const str = String(raw).trim();
  if (!str || str === "0") return false;
  const num = Number(str);
  if (!Number.isFinite(num)) return true;
  return num !== 0;
}

/**
 * Converts an OpenRouter per-token USD price string (e.g. "0.00000015" or "0")
 * into exact 7-decimal units per 1,000,000 tokens using pure string/BigInt math.
 *
 * Math: 1 USD = 10^7 units, 1M tokens = 10^6 tokens -> factor = 10^13.
 */
export function usdPerTokenToUnitsPer1M(
  usdPerTokenRaw: string | number | undefined,
  floorUnitsPer1M: bigint,
  markupBps: bigint = 0n,
): bigint {
  if (usdPerTokenRaw === undefined || usdPerTokenRaw === null) {
    return floorUnitsPer1M;
  }

  let str = String(usdPerTokenRaw).trim();
  if (str.startsWith("-")) {
    throw new Error(`Invalid negative token price: ${str}`);
  }
  if (!str || str === "0") {
    return floorUnitsPer1M;
  }

  // Handle scientific notation (e.g. "1.5e-7") safely into fixed decimal string
  if (/[eE]/.test(str)) {
    const num = Number(str);
    if (!Number.isFinite(num) || num < 0) {
      throw new Error(`Invalid token price: ${str}`);
    }
    if (num === 0) return floorUnitsPer1M;
    str = num.toFixed(18);
  }

  if (!/^\d+(?:\.\d+)?$/.test(str)) {
    throw new Error(`Unparseable token price: ${str}`);
  }

  const [whole = "0", frac = ""] = str.split(".");
  // Multiply by 10^13: take up to 13 fractional digits, rounding up if any remainder > 0
  const frac13 = frac.slice(0, 13).padEnd(13, "0");
  const remainder = frac.slice(13);
  const hasRemainder = /[1-9]/.test(remainder);

  let base = BigInt(whole) * 10_000_000_000_000n + BigInt(frac13) + (hasRemainder ? 1n : 0n);
  if (base <= 0n) {
    return floorUnitsPer1M;
  }

  if (markupBps > 0n) {
    base = (base * (10_000n + markupBps) + 9_999n) / 10_000n;
  }

  return base < floorUnitsPer1M ? floorUnitsPer1M : base;
}

const HEAVY_REASONING_PATTERN =
  /(?:^|\/|-|_)(?:r1|qwq|o1|o3|o4|thinking|reasoning|nemotron|flint|gpt-oss)(?:$|\/|-|_|:)/i;

export function isHeavyReasoningModel(modelId: string): boolean {
  return HEAVY_REASONING_PATTERN.test(modelId);
}

/**
 * Whether the model may think without showing it. Such tokens are bought like any others, but are
 * reported only once the answer is over, so no checkpoint can ask for them in time. Nobody can tell
 * what a model from `PROVIDERS_FILE` does.
 */
export function mayThinkUnseen(model: InternalModelConfig): boolean {
  return Boolean(model.external || model.mayReason || model.reasonsByDefault) || isHeavyReasoningModel(model.id);
}

export function serializeModelPricing(
  model: InternalModelConfig,
): ModelPricing & { reasonsHeavily: boolean } {
  return {
    id: model.id,
    provider: model.provider,
    contextWindow: model.contextWindow,
    inputPriceUnitsPer1M: model.inputPriceUnitsPer1M.toString(),
    outputPriceUnitsPer1M: model.outputPriceUnitsPer1M.toString(),
    inputPriceUsdPer1M: formatBaseUnitsToDecimal(model.inputPriceUnitsPer1M),
    outputPriceUsdPer1M: formatBaseUnitsToDecimal(model.outputPriceUnitsPer1M),
    supportsStreaming: model.supportsStreaming,
    reasonsHeavily: Boolean(model.reasonsByDefault) || isHeavyReasoningModel(model.id),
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
  /** Models of other providers. They win over an OpenRouter model of the same ID. */
  externalModels?: InternalModelConfig[];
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
    architecture?: { output_modalities?: string[] };
    reasoning?: { mandatory?: boolean; default_enabled?: boolean } | null;
    pricing?: {
      prompt?: string | number;
      completion?: string | number;
      request?: string | number;
      image?: string | number;
      audio?: string | number;
      /** Other prices for long prompts, or at some times of the day. */
      overrides?: Array<{ min_prompt_tokens?: number; prompt?: string | number; completion?: string | number; input_cache_write?: string | number }>;
      web_search?: string | number;
      internal_reasoning?: string | number;
      input_cache_write?: string | number;
    };
  }>;
}

/**
 * Dynamic model catalog backed by built-in defaults + live OpenRouter `/api/v1/models`
 * discovery (cached with TTL) and automatic `:free` model relay pricing support.
 */
export class ModelCatalog {
  private readonly staticMap = new Map<string, InternalModelConfig>();
  private readonly externalMap = new Map<string, InternalModelConfig>();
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
    for (const m of options.externalModels ?? []) this.externalMap.set(m.id, m);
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
        // Exclude dynamic/variable-rate routers and models with negative or unparseable prices
        if (DENIED_DYNAMIC_MODEL_IDS.has(item.id) || DENIED_MODEL_PATTERN.test(item.id)) continue;
        // Images and videos that a chat model draws have a price of their own.
        if (item.architecture?.output_modalities?.some((kind) => kind === "image" || kind === "video")) continue;
        const promptNum = parseNonNegativePriceNumber(item.pricing?.prompt);
        const completionNum = parseNonNegativePriceNumber(item.pricing?.completion);
        if (promptNum === null || completionNum === null) continue;
        // Exclude models with surcharges not accounted for in per-token billing. A `web_search` price
        // is none: requests can only bring their own functions as tools, so nothing here can start a search.
        const imageNum = parseNonNegativePriceNumber(item.pricing?.image ?? 0);
        if (hasUnsupportedSurcharge(item.pricing?.request) || imageNum === null || imageNum > promptNum) {
          continue;
        }

        let inputPrice: bigint;
        let outputPrice: bigint;
        let maxPromptTokens: number | undefined;
        try {
          // We offer one price per model, so it has to be the highest that can apply. A higher price for
          // very long prompts is left out, and such prompts are refused.
          const all = Array.isArray(item.pricing?.overrides) ? item.pricing.overrides : [];
          const forLong = all.filter((tier) => (tier.min_prompt_tokens ?? 0) >= LONG_PROMPT_TOKENS);
          const overrides = all.filter((tier) => !forLong.includes(tier));
          // Half, because the provider may count more tokens than we estimate.
          if (forLong.length > 0) maxPromptTokens = Math.floor(Math.min(...forLong.map((tier) => tier.min_prompt_tokens!)) / 2);
          // OpenAI stores prompts by itself since GPT-5.6, and charges more for a prompt that it stores.
          const stored = /^~?openai\//.test(item.id) ? [item.pricing, ...overrides].map((tier) => ({ prompt: tier?.input_cache_write })) : [];
          const tiers: Array<{ prompt?: string | number; completion?: string | number } | undefined> = [item.pricing, ...stored, ...overrides];
          const highest = (field: "prompt" | "completion", floor: bigint) =>
            tiers
              .map((tier) => usdPerTokenToUnitsPer1M(tier?.[field], floor, this.markupBps))
              .reduce((a, b) => (b > a ? b : a));
          inputPrice = highest("prompt", FREE_MODEL_RELAY_INPUT_UNITS_PER_1M);
          outputPrice = highest("completion", FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M);
          if (item.pricing?.internal_reasoning !== undefined && item.pricing?.internal_reasoning !== null) {
            const reasoningNum = parseNonNegativePriceNumber(item.pricing.internal_reasoning);
            if (reasoningNum === null) continue;
            if (reasoningNum > 0) {
              const reasoningPrice = usdPerTokenToUnitsPer1M(
                item.pricing.internal_reasoning,
                FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M,
                this.markupBps,
              );
              if (reasoningPrice > outputPrice) {
                outputPrice = reasoningPrice;
              }
            }
          }
        } catch {
          continue;
        }

        this.liveMap.set(item.id, {
          id: item.id,
          provider: "openrouter",
          contextWindow:
            typeof item.context_length === "number" && item.context_length > 0
              ? item.context_length
              : 128_000,
          inputPriceUnitsPer1M: inputPrice,
          outputPriceUnitsPer1M: outputPrice,
          supportsStreaming: true,
          ...(maxPromptTokens ? { maxPromptTokens } : {}),
          audioCostsMore: (parseNonNegativePriceNumber(item.pricing?.audio) ?? 0) > promptNum,
          reasonsByDefault: Boolean(
            item.reasoning?.mandatory || item.reasoning?.default_enabled,
          ),
          mayReason: Boolean(item.reasoning) && item.reasoning?.default_enabled !== false,
        });
      }
      this.lastFetchedAt = now;
    } catch {
      // Non-fatal: keep static defaults + any previously cached models
    }
  }

  async listModels(): Promise<InternalModelConfig[]> {
    const others = (await this.listOwnModels()).filter((m) => !this.externalMap.has(m.id));
    return [...this.externalMap.values(), ...others];
  }

  private async listOwnModels(): Promise<InternalModelConfig[]> {
    await this.refreshIfNeeded(false);
    if (this.liveMap.size === 0) {
      return Array.from(this.staticMap.values());
    }
    // The built-in models come first, but only those that OpenRouter still has.
    const first = [...this.staticMap.keys()].flatMap((id) => this.liveMap.get(id) ?? []);
    return [...new Set([...first, ...this.liveMap.values()])];
  }

  async resolveModel(modelId: string): Promise<InternalModelConfig | undefined> {
    const trimmed = modelId.trim();
    if (!trimmed || DENIED_DYNAMIC_MODEL_IDS.has(trimmed)) return undefined;

    const external = this.externalMap.get(trimmed);
    if (external) return external;

    const liveHit = this.liveMap.get(trimmed);
    if (liveHit) return liveHit;

    const staticHit = this.staticMap.get(trimmed);
    if (staticHit && !this.enableLiveOpenRouter) {
      return staticHit;
    }

    await this.refreshIfNeeded(false);

    const refreshedLiveHit = this.liveMap.get(trimmed);
    if (refreshedLiveHit) return refreshedLiveHit;
    if (staticHit && this.liveMap.size === 0) return staticHit;

    // The catalog could not be read, so a `:free` model may still exist. Once it has been read, a
    // model missing from it does not.
    if (this.lastFetchedAt === 0 && this.enableLiveOpenRouter && trimmed.endsWith(":free") && trimmed.includes("/")) {
      return {
        id: trimmed,
        provider: "openrouter",
        contextWindow: 128_000,
        inputPriceUnitsPer1M: FREE_MODEL_RELAY_INPUT_UNITS_PER_1M,
        outputPriceUnitsPer1M: FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M,
        supportsStreaming: true,
      };
    }

    return undefined;
  }
}
