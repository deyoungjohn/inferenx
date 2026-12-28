import { describe, expect, it } from "vitest";
import {
  FREE_MODEL_RELAY_INPUT_UNITS_PER_1M,
  FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M,
  ModelCatalog,
  usdPerTokenToUnitsPer1M,
} from "../src/models.js";

describe("Dynamic OpenRouter ModelCatalog & pricing conversion", () => {
  it("converts OpenRouter USD-per-token strings into exact BigInt units per 1M tokens", () => {
    // $0.15 / 1M tokens -> 0.00000015 USD/token -> 1_500_000 units / 1M
    expect(usdPerTokenToUnitsPer1M("0.00000015", 100_000n)).toBe(1_500_000n);
    // $3.00 / 1M tokens -> 0.000003 USD/token -> 30_000_000 units / 1M
    expect(usdPerTokenToUnitsPer1M("0.000003", 100_000n)).toBe(30_000_000n);
    // Scientific notation 2.5e-7 -> $0.25 / 1M -> 2_500_000 units / 1M
    expect(usdPerTokenToUnitsPer1M("2.5e-7", 100_000n)).toBe(2_500_000n);
    // Free model ("0") uses nominal relay floor so MPP channels still meter non-zero units
    expect(usdPerTokenToUnitsPer1M("0", FREE_MODEL_RELAY_INPUT_UNITS_PER_1M)).toBe(
      FREE_MODEL_RELAY_INPUT_UNITS_PER_1M,
    );
  });

  it("discovers models dynamically from OpenRouter /api/v1/models", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: "nvidia/nemotron-3.5-super-vl:free",
              context_length: 131072,
              pricing: { prompt: "0", completion: "0" },
            },
            {
              id: "deepseek/deepseek-chat-v3",
              context_length: 65536,
              pricing: { prompt: "0.00000027", completion: "0.0000011" },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const catalog = new ModelCatalog({
      enableLiveOpenRouter: true,
      fetchImpl: mockFetch,
    });

    const freeModel = await catalog.resolveModel("nvidia/nemotron-3.5-super-vl:free");
    expect(freeModel).toBeDefined();
    expect(freeModel!.inputPriceUnitsPer1M).toBe(FREE_MODEL_RELAY_INPUT_UNITS_PER_1M);
    expect(freeModel!.outputPriceUnitsPer1M).toBe(FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M);

    const deepseek = await catalog.resolveModel("deepseek/deepseek-chat-v3");
    expect(deepseek).toBeDefined();
    expect(deepseek!.inputPriceUnitsPer1M).toBe(2_700_000n);
    expect(deepseek!.outputPriceUnitsPer1M).toBe(11_000_000n);
  });

  it("falls back cleanly for any :free OpenRouter model even if catalog endpoint is offline", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("network down");
    };
    const catalog = new ModelCatalog({
      enableLiveOpenRouter: true,
      fetchImpl: failingFetch,
    });

    const resolved = await catalog.resolveModel("nvidia/nemotron-3.5-super-vl:free");
    expect(resolved).toBeDefined();
    expect(resolved!.id).toBe("nvidia/nemotron-3.5-super-vl:free");
    expect(resolved!.outputPriceUnitsPer1M).toBe(FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M);
  });

  it("uses the highest price of a model that has several", async () => {
    const pricing = { prompt: "0.0000001", completion: "0.0000004", overrides: [{ min_prompt_tokens: 32000, prompt: "0.0000003", completion: "0.0000004" }, { prompt: "0.0000002", completion: "0.0000012" }] };
    const catalog = new ModelCatalog({ enableLiveOpenRouter: true, fetchImpl: async () => Response.json({ data: [{ id: "a/tiered", pricing }] }) });
    const model = await catalog.resolveModel("a/tiered");
    expect(model!.inputPriceUnitsPer1M).toBe(3_000_000n);
    expect(model!.outputPriceUnitsPer1M).toBe(12_000_000n);
    expect(model!.maxPromptTokens).toBeUndefined();
  });

  it("keeps the normal price when only very long prompts cost more, and limits the prompt", async () => {
    const pricing = { prompt: "0.000008", completion: "0.00004", overrides: [{ min_prompt_tokens: 272000, prompt: "0.000016", completion: "0.00006" }] };
    const catalog = new ModelCatalog({ enableLiveOpenRouter: true, fetchImpl: async () => Response.json({ data: [{ id: "a/long", pricing }] }) });
    const model = await catalog.resolveModel("a/long");
    expect(model!.inputPriceUnitsPer1M).toBe(80_000_000n);
    expect(model!.outputPriceUnitsPer1M).toBe(400_000_000n);
    expect(model!.maxPromptTokens).toBe(136_000);
  });

  it("offers models that only list a search price, and leaves out what per-token billing cannot cover", async () => {
    const pricing = { prompt: "0.000002", completion: "0.00001", web_search: "0.01" };
    const data = [
      { id: "anthropic/claude-x", pricing: { ...pricing, input_cache_write: "0.0000025" } },
      { id: "openai/gpt-x", pricing: { ...pricing, input_cache_write: "0.0000025" } },
      { id: "google/sees-images", pricing: { ...pricing, image: "0.000002" } },
      { id: "google/dear-images", pricing: { ...pricing, image: "0.000003" } },
      { id: "google/draws", pricing, architecture: { output_modalities: ["image", "text"] } },
      { id: "perplexity/sonar", pricing },
      { id: "openai/gpt-x:batch", pricing },
      { id: "google/per-request", pricing: { ...pricing, request: "0.04" } },
    ];
    const catalog = new ModelCatalog({ enableLiveOpenRouter: true, fetchImpl: async () => Response.json({ data }) });
    const models = await catalog.listModels();
    expect(models.map((m) => m.id)).toEqual(["anthropic/claude-x", "openai/gpt-x", "google/sees-images"]);
    // Claude stores a prompt only when asked to, which our API does not pass on. OpenAI does it always.
    expect(models.map((m) => m.inputPriceUnitsPer1M)).toEqual([20_000_000n, 25_000_000n, 20_000_000n]);
  });
});
