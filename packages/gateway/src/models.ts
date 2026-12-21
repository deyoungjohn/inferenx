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
 * Default OpenRouter model catalog with integer 7-decimal stroop pricing per 1M tokens.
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
