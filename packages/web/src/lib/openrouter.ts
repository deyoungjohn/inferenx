import { fetchGatewayModels, getGatewayUrl } from "./gateway";

export interface OpenRouterModel {
  id: string;
  name: string;
  provider: string;
  contextLength: number;
  isFree: boolean;
  inputPriceUsdPer1M: string;
  outputPriceUsdPer1M: string;
}

const OPENROUTER_MODELS_API = "https://openrouter.ai/api/v1/models";

/**
 * Fallback snapshot of live free OpenRouter models (max_price=0) in case
 * the browser is offline or rate-limited.
 */
export const FALLBACK_FREE_MODELS: OpenRouterModel[] = [
  {
    id: "nvidia/nemotron-3.5-super-vl:free",
    name: "Nemotron 3.5 Super VL",
    provider: "NVIDIA",
    contextLength: 1_000_000,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "nvidia/nemotron-3.5-lightning:free",
    name: "Nemotron 3.5 Lightning",
    provider: "NVIDIA",
    contextLength: 1_000_000,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "prime-intellect/intellect-4:free",
    name: "INTELLECT-4",
    provider: "Prime Intellect",
    contextLength: 1_048_576,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "z-ai/glm-5.3:free",
    name: "GLM 5.3",
    provider: "Z.ai",
    contextLength: 1_048_576,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "liquid/lfm-3-1.7b:free",
    name: "LFM3-1.7B",
    provider: "LiquidAI",
    contextLength: 262_144,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "particle-ai/particle-1:free",
    name: "Particle-1",
    provider: "Particle AI",
    contextLength: 1_048_576,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "recursive/flint-v1.1:free",
    name: "Flint 1.1",
    provider: "Recursive",
    contextLength: 262_144,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "scaledown/toolcall:free",
    name: "Toolcall",
    provider: "ScaleDown",
    contextLength: 1_000_000,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
  {
    id: "scaledown/toolcall-fast:free",
    name: "Toolcall Fast",
    provider: "ScaleDown",
    contextLength: 100_000,
    isFree: true,
    inputPriceUsdPer1M: "0",
    outputPriceUsdPer1M: "0",
  },
];

function extractProvider(id: string, displayName?: string): string {
  if (displayName && displayName.includes(":")) {
    return displayName.split(":")[0].trim();
  }
  const slug = id.replace(/^~/, "").split("/")[0] ?? "OpenRouter";
  return slug
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

function cleanDisplayName(id: string, rawName?: string): string {
  if (!rawName) return id;
  const withoutProvider = rawName.includes(":") ? rawName.split(":").slice(1).join(":").trim() : rawName;
  return withoutProvider.replace(/\s*\(free\)\s*$/i, "").trim();
}

export function isFreeOpenRouterModel(model: {
  id: string;
  inputPriceUsdPer1M?: string;
  outputPriceUsdPer1M?: string;
  isFree?: boolean;
}): boolean {
  if (model.isFree) return true;
  if (model.id.endsWith(":free")) return true;
  const inPrice = Number(model.inputPriceUsdPer1M ?? "NaN");
  const outPrice = Number(model.outputPriceUsdPer1M ?? "NaN");
  return Number.isFinite(inPrice) && Number.isFinite(outPrice) && inPrice === 0 && outPrice === 0;
}

export function formatContextWindow(tokens: number): string {
  if (!tokens || tokens <= 0) return "—";
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  return `${Math.round(tokens / 1000)}K`;
}

let cachedModels: OpenRouterModel[] | null = null;

/**
 * Fetches the live OpenRouter model catalog directly from OpenRouter's public API.
 * Mirrors https://openrouter.ai/models?max_price=0 when filtered by `onlyFree`.
 */
export async function fetchLiveOpenRouterModels(onlyFree: boolean): Promise<OpenRouterModel[]> {
  const [all, offered] = await Promise.all([
    loadOpenRouterModels(),
    fetchGatewayModels(getGatewayUrl(onlyFree ? "testnet" : "mainnet")).catch(() => []),
  ]);
  // OpenRouter knows the names. What is on offer, and at which price, is up to our gateway.
  const prices = new Map(offered.map((m) => [m.id, m]));
  const known = new Set(all.map((m) => m.id));
  // Models of another provider, on a gateway that has one.
  const others = offered
    .filter((m) => m.provider !== "openrouter" && !known.has(m.id))
    .map((m) => ({
      id: m.id,
      name: m.id.split("/").at(-1)!,
      provider: m.provider,
      contextLength: m.contextWindow,
      isFree: onlyFree,
      inputPriceUsdPer1M: showPrice(Number(m.inputPriceUsdPer1M)),
      outputPriceUsdPer1M: showPrice(Number(m.outputPriceUsdPer1M)),
    }));
  const list =
    prices.size === 0
      ? all
      : [...others, ...all.flatMap((m) => {
          const price = prices.get(m.id);
          if (!price) return [];
          if (m.isFree) return [m];
          return [{ ...m, inputPriceUsdPer1M: showPrice(Number(price.inputPriceUsdPer1M)), outputPriceUsdPer1M: showPrice(Number(price.outputPriceUsdPer1M)) }];
        })];
  return onlyFree ? list.filter((m) => m.isFree) : list;
}

/** 2 decimals, or 3 where the third one says something: "$0.075". */
const showPrice = (usd: number) => usd.toFixed(3).replace(/0$/, "");

async function loadOpenRouterModels(): Promise<OpenRouterModel[]> {
  if (!cachedModels) {
    try {
      const res = await fetch(OPENROUTER_MODELS_API);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        data?: Array<{
          id: string;
          name?: string;
          context_length?: number;
          architecture?: {
            modality?: string;
            output_modalities?: string[];
          };
          pricing?: {
            prompt?: string;
            completion?: string;
            request?: string;
            image?: string;
            audio?: string;
          };
        }>;
      };
      const rows = (json.data ?? [])
        .filter((m) => {
          if (!m.id || m.id.startsWith("~")) return false;
          if (m.id.startsWith("scaledown/toolcall")) return false;
          // Keep only models that can output text (excludes audio-only / image-only / embedding models)
          const outMods = m.architecture?.output_modalities;
          if (Array.isArray(outMods) && outMods.length > 0 && !outMods.includes("text")) {
            return false;
          }
          const modality = m.architecture?.modality ?? "";
          if (modality.includes("->")) {
            const outputPart = modality.split("->")[1] ?? "";
            if (!outputPart.includes("text")) return false;
          }
          return true;
        })
        .map((m) => {
          const promptUsdPerToken = Number(m.pricing?.prompt ?? "0");
          const completionUsdPerToken = Number(m.pricing?.completion ?? "0");
          const requestUsd = Number(m.pricing?.request ?? "0");
          const imageUsd = Number(m.pricing?.image ?? "0");
          const audioUsd = Number(m.pricing?.audio ?? "0");
          const isFree =
            m.id.endsWith(":free") ||
            (Number.isFinite(promptUsdPerToken) &&
              Number.isFinite(completionUsdPerToken) &&
              promptUsdPerToken === 0 &&
              completionUsdPerToken === 0 &&
              (!Number.isFinite(requestUsd) || requestUsd === 0) &&
              (!Number.isFinite(imageUsd) || imageUsd === 0) &&
              (!Number.isFinite(audioUsd) || audioUsd === 0));
          const inPer1M = Number.isFinite(promptUsdPerToken)
            ? (promptUsdPerToken === 0 ? "0" : showPrice(promptUsdPerToken * 1_000_000))
            : "0";
          const outPer1M = Number.isFinite(completionUsdPerToken)
            ? (completionUsdPerToken === 0 ? "0" : showPrice(completionUsdPerToken * 1_000_000))
            : "0";
          return {
            id: m.id,
            name: cleanDisplayName(m.id, m.name),
            provider: extractProvider(m.id, m.name),
            contextLength: m.context_length ?? 0,
            isFree,
            inputPriceUsdPer1M: inPer1M,
            outputPriceUsdPer1M: outPer1M,
          };
        });

      if (rows.length > 0) {
        cachedModels = rows;
      }
    } catch {
      cachedModels = FALLBACK_FREE_MODELS;
    }
  }

  return cachedModels ?? FALLBACK_FREE_MODELS;
}
