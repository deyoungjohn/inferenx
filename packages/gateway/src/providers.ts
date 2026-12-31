import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { L1Network } from "@inferenx/shared";
import { z } from "zod";
import {
  FREE_MODEL_RELAY_INPUT_UNITS_PER_1M,
  FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M,
  type InternalModelConfig,
} from "./models.js";

/**
 * Model providers besides OpenRouter: any service with an OpenAI-compatible `/chat/completions`,
 * such as OpenAI, Groq, Cloudflare Workers AI or an Ollama on this computer. `PROVIDERS_FILE` names a
 * JSON file that lists them. `providers.example.json` shows one.
 */
const Price = z.number().finite().min(0).max(100_000);
const ProvidersFileSchema = z.strictObject({
  providers: z
    .array(
      z.strictObject({
        /** Starts the public ID of its models: `groq` and `llama-x` become `groq/llama-x`. */
        name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "use lower-case letters, digits and dashes"),
        /** Up to and including `/v1`. `${NAME}` is replaced by that environment variable. */
        baseUrl: z.string().min(1),
        /** The environment variable that holds the key. The key itself does not belong in the file. */
        apiKeyEnv: z.string().regex(/^[A-Z_][A-Z0-9_]*$/, "name an environment variable, not the key itself").optional(),
        /** Testnet money is worth nothing, so models that cost you something are refused there unless you say so. */
        testnet: z.boolean().optional(),
        maxTokensField: z.enum(["max_tokens", "max_completion_tokens"]).optional(),
        models: z
          .array(
            z.strictObject({
              /** As the provider writes it. */
              id: z.string().regex(/^[\w@~.:/-]{1,150}$/),
              inputUsdPer1M: Price,
              outputUsdPer1M: Price,
              contextWindow: z.number().int().positive().optional(),
              /** Whether it sees pictures at the price of text. Audio and video are always refused. */
              images: z.boolean().optional(),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

export interface ModelProvider {
  name: string;
  baseUrl: string;
  apiKey: string;
  maxTokensField: "max_tokens" | "max_completion_tokens";
  /** Public model ID to the provider's own. */
  upstreamIds: Map<string, string>;
  models: InternalModelConfig[];
}

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

export function parseProviders(
  json: unknown,
  options: { network: L1Network; markupBps: bigint; env: Record<string, string | undefined> },
): ModelProvider[] {
  const parsed = ProvidersFileSchema.safeParse(json);
  if (!parsed.success) {
    const { path, message } = parsed.error.issues[0]!;
    throw new Error(`${path.join(".") || "the file"}: ${message}`);
  }
  const names = new Set<string>();
  return parsed.data.providers.map((p) => {
    if (names.has(p.name)) throw new Error(`${p.name} is listed twice`);
    names.add(p.name);
    const read = (name: string) => {
      const value = options.env[name]?.trim();
      if (!value) throw new Error(`${p.name} needs the environment variable ${name}`);
      return value;
    };
    const baseUrl = p.baseUrl.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (_, name: string) => read(name)).replace(/\/+$/, "");
    const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      throw new Error(`${p.name}: baseUrl must be an http or https address without a password`);
    }
    if (p.apiKeyEnv && url.protocol === "http:" && !LOOPBACK.test(url.hostname)) {
      throw new Error(`${p.name}: a key is sent only over https, or to this computer`);
    }
    const upstreamIds = new Map<string, string>();
    const models = p.models.map((m): InternalModelConfig => {
      const id = `${p.name}/${m.id}`;
      if (upstreamIds.has(id)) throw new Error(`${id} is listed twice`);
      upstreamIds.set(id, m.id);
      return {
        id,
        provider: p.name,
        contextWindow: m.contextWindow ?? 32_000,
        inputPriceUnitsPer1M: price(m.inputUsdPer1M, FREE_MODEL_RELAY_INPUT_UNITS_PER_1M, options.markupBps),
        outputPriceUnitsPer1M: price(m.outputUsdPer1M, FREE_MODEL_RELAY_OUTPUT_UNITS_PER_1M, options.markupBps),
        supportsStreaming: true,
        external: {
          images: m.images ?? false,
          testnet: options.network === "testnet" && (p.testnet ?? (m.inputUsdPer1M === 0 && m.outputUsdPer1M === 0)),
        },
      };
    });
    return {
      name: p.name,
      baseUrl,
      apiKey: p.apiKeyEnv ? read(p.apiKeyEnv) : "",
      // OpenAI's newer models refuse the old name. Others do not know the new one.
      maxTokensField: p.maxTokensField ?? (url.hostname === "api.openai.com" ? "max_completion_tokens" : "max_tokens"),
      upstreamIds,
      models,
    };
  });
}

/** Dollars to units, rounded up. Never below what a free model costs, so that channels always meter something. */
function price(usdPer1M: number, floor: bigint, markupBps: bigint): bigint {
  const units = BigInt(Math.ceil(Number((usdPer1M * 10_000_000).toFixed(3))));
  const marked = (units * (10_000n + markupBps) + 9_999n) / 10_000n;
  return marked < floor ? floor : marked;
}

export function loadProviders(options: Parameters<typeof parseProviders>[1]): ModelProvider[] {
  const file = options.env.PROVIDERS_FILE?.trim();
  if (!file) return [];
  const path = resolve(file);
  try {
    return parseProviders(JSON.parse(readFileSync(path, "utf8")), options);
  } catch (err) {
    throw new Error(`PROVIDERS_FILE (${path}): ${err instanceof Error ? err.message : String(err)}`);
  }
}
