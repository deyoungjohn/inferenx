import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import {
  ceilDivBigInt,
  formatBaseUnitsToDecimal,
  usdToBaseUnits,
  type ImageGenerationRequest,
  type ImageModelPricing,
  type L1Network,
} from "@inferenx/shared";

export interface InternalImageModelConfig {
  id: string;
  name: string;
  provider: string;
  billingUnit: "image" | "token";
  basePriceUnitsPerImage: bigint;
  networkScope: "testnet" | "mainnet" | "both";
  free: boolean;
}

export interface GeneratedImageItem {
  b64_json?: string;
  url?: string;
  revised_prompt?: string;
}

export interface ImageGenerationUpstreamResult {
  data: GeneratedImageItem[];
  actualCostUsd?: number;
  providerName?: string;
  generationId?: string;
}

export type ImageGeneratorFn = (
  req: ImageGenerationRequest,
  model: InternalImageModelConfig,
) => Promise<ImageGenerationUpstreamResult>;

/**
 * Curated image generation catalog verified against OpenRouter `/api/v1/images/models`.
 *
 * - Testnet: `inferenx/pixel-canvas:free` provides a zero-upstream-cost deterministic PNG
 *   generator (billed at a nominal 0.001 XLM/USDC = 10,000 units per image so Stellar
 *   Testnet MPP payment channel vouchers genuinely increment and settle on-chain).
 * - Mainnet: sorted cheapest-first (`recraft/recraft-v4.1-flash-v2` at $0.007/image).
 */
export const DEFAULT_IMAGE_MODELS: InternalImageModelConfig[] = [
  {
    id: "inferenx/pixel-canvas:free",
    name: "Inferenx Pixel Canvas (Testnet Free)",
    provider: "inferenx",
    billingUnit: "image",
    basePriceUnitsPerImage: 10_000n, // 0.001 XLM/USDC nominal Testnet channel metering floor
    networkScope: "testnet",
    free: true,
  },
  {
    id: "recraft/recraft-v4.1-flash-v2",
    name: "Recraft V4.1 Flash V2",
    provider: "openrouter",
    billingUnit: "image",
    basePriceUnitsPerImage: 70_000n, // $0.007 / image (cheapest flat-rate on OpenRouter)
    networkScope: "mainnet",
    free: false,
  },
  {
    id: "meta/muse-image-2",
    name: "Meta: Muse Image 2",
    provider: "openrouter",
    billingUnit: "image",
    basePriceUnitsPerImage: 100_000n, // $0.010 / image
    networkScope: "mainnet",
    free: false,
  },
  {
    id: "black-forest-labs/flux.2-klein-4b",
    name: "FLUX.2 Klein 4B",
    provider: "openrouter",
    billingUnit: "image",
    basePriceUnitsPerImage: 140_000n, // $0.014 / image
    networkScope: "mainnet",
    free: false,
  },
  {
    id: "openai/gpt-image-2",
    name: "OpenAI: GPT Image 2",
    provider: "openrouter",
    billingUnit: "token",
    basePriceUnitsPerImage: 150_000n, // $0.015 reservation cap; reconciles down to actual usage.cost (~$0.006-$0.013)
    networkScope: "mainnet",
    free: false,
  },
  {
    id: "google/gemini-3.1-flash-lite-image",
    name: "Google: Gemini 3.1 Flash Lite Image",
    provider: "openrouter",
    billingUnit: "token",
    basePriceUnitsPerImage: 350_000n, // $0.035 reservation cap; reconciles to actual usage.cost
    networkScope: "mainnet",
    free: false,
  },
  {
    id: "google/gemini-2.5-flash-image",
    name: "Google: Gemini 2.5 Flash Image",
    provider: "openrouter",
    billingUnit: "token",
    basePriceUnitsPerImage: 390_000n, // $0.039 reservation cap; reconciles to actual usage.cost
    networkScope: "mainnet",
    free: false,
  },
];

export function effectiveImagePriceUnits(
  model: InternalImageModelConfig,
  markupBps: bigint = 0n,
): bigint {
  if (model.free || markupBps <= 0n) {
    return model.basePriceUnitsPerImage;
  }
  return ceilDivBigInt(
    model.basePriceUnitsPerImage * (10_000n + markupBps),
    10_000n,
  );
}

export function serializeImageModelPricing(
  model: InternalImageModelConfig,
  markupBps: bigint = 0n,
): ImageModelPricing {
  const units = effectiveImagePriceUnits(model, markupBps);
  return {
    id: model.id,
    name: model.name,
    provider: model.provider,
    modality: "image",
    billingUnit: model.billingUnit,
    priceUnitsPerImage: units.toString(),
    priceUsdPerImage: formatBaseUnitsToDecimal(units),
    networkScope: model.networkScope,
    free: model.free,
  };
}

export function listImageModelsForNetwork(
  network: L1Network,
  markupBps: bigint = 0n,
): ImageModelPricing[] {
  return DEFAULT_IMAGE_MODELS.filter((m) => {
    if (network === "mainnet") {
      return m.networkScope === "mainnet" || m.networkScope === "both";
    }
    return true;
  }).map((m) => serializeImageModelPricing(m, markupBps));
}

export function resolveImageModel(
  modelId: string,
  network: L1Network,
): InternalImageModelConfig | undefined {
  const trimmed = modelId.trim();
  const found = DEFAULT_IMAGE_MODELS.find((m) => m.id === trimmed);
  if (!found) return undefined;
  if (network === "mainnet" && found.networkScope === "testnet") {
    return undefined;
  }
  return found;
}

/**
 * Computes IEEE 802.3 CRC32 for PNG chunk integrity.
 */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a valid, deterministic 256x256 RGB PNG image (base64-encoded)
 * seeded from the prompt hash with zero native dependencies. Used for the
 * free Testnet `inferenx/pixel-canvas:free` model and offline mock tests.
 */
export function generateDeterministicTestnetPng(prompt: string, variantIndex: number = 0): string {
  const width = 256;
  const height = 256;
  const digest = createHash("sha256")
    .update(`inferenx:pixel-canvas:v1:${variantIndex}:${prompt}`)
    .digest();

  const c1 = [digest[0]!, digest[1]!, digest[2]!];
  const c2 = [digest[3]!, digest[4]!, digest[5]!];
  const accent = [
    128 + (digest[6]! % 128),
    128 + (digest[7]! % 128),
    128 + (digest[8]! % 128),
  ];

  // Raw scanlines: 1 filter byte (0 = None) + width * 3 RGB bytes per row
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  const cx = 64 + (digest[9]! % 128);
  const cy = 64 + (digest[10]! % 128);
  const radius = 36 + (digest[11]! % 48);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0;
    const ty = y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const tx = x / (width - 1);
      const dx = x - cx;
      const dy = y - cy;
      const inOrb = dx * dx + dy * dy <= radius * radius;
      const grid = x % 32 === 0 || y % 32 === 0;

      let r = Math.round(c1[0]! * (1 - tx) + c2[0]! * tx);
      let g = Math.round(c1[1]! * (1 - ty) + c2[1]! * ty);
      let b = Math.round(c1[2]! * (1 - (tx + ty) / 2) + c2[2]! * ((tx + ty) / 2));

      if (inOrb) {
        r = Math.round(r * 0.35 + accent[0]! * 0.65);
        g = Math.round(g * 0.35 + accent[1]! * 0.65);
        b = Math.round(b * 0.35 + accent[2]! * 0.65);
      } else if (grid) {
        r = Math.min(255, r + 18);
        g = Math.min(255, g + 18);
        b = Math.min(255, b + 18);
      }

      const px = rowOffset + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: Truecolor RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = deflateSync(raw, { level: 6 });

  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}

/**
 * Reconciles actual OpenRouter `usage.cost` (USD) against the reserved channel budget.
 * Never exceeds `reservedUnits` (prevents overdraft) and falls back to `reservedUnits`
 * when the upstream omits `usage.cost`.
 */
export function reconcileImageCostUnits(
  reservedUnits: bigint,
  actualCostUsd: number | undefined,
  markupBps: bigint,
): bigint {
  if (
    typeof actualCostUsd !== "number" ||
    !Number.isFinite(actualCostUsd) ||
    actualCostUsd <= 0
  ) {
    return reservedUnits;
  }
  const actualUnits = usdToBaseUnits(actualCostUsd, markupBps);
  if (actualUnits <= 0n) return reservedUnits;
  return actualUnits < reservedUnits ? actualUnits : reservedUnits;
}

export function createOpenRouterImageGenerator(
  apiKey: string,
  baseUrl: string = "https://openrouter.ai/api/v1",
  fetchImpl: typeof fetch = fetch,
): ImageGeneratorFn {
  const cleanBase = baseUrl.replace(/\/+$/, "");

  return async (
    req: ImageGenerationRequest,
    model: InternalImageModelConfig,
  ): Promise<ImageGenerationUpstreamResult> => {
    if (model.free || model.provider === "inferenx") {
      const count = req.n ?? 1;
      const data: GeneratedImageItem[] = [];
      for (let i = 0; i < count; i += 1) {
        data.push({
          b64_json: generateDeterministicTestnetPng(req.prompt, i),
          revised_prompt: req.prompt,
        });
      }
      return {
        data,
        providerName: "inferenx-testnet-canvas",
      };
    }

    if (!apiKey) {
      throw new Error("OPENROUTER_API_KEY is required for paid image generation models.");
    }

    const payload: Record<string, unknown> = {
      model: model.id,
      prompt: req.prompt,
      n: req.n ?? 1,
      response_format: req.response_format ?? "b64_json",
    };
    if (req.aspect_ratio) payload.aspect_ratio = req.aspect_ratio;
    if (req.resolution) payload.resolution = req.resolution;
    if (req.size) payload.size = req.size;

    const res = await fetchImpl(`${cleanBase}/images`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://inferenx.incepture.dev",
        "X-Title": "Inferenx Pay-Per-Token Gateway",
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`OpenRouter image upstream error (${res.status}): ${errText.slice(0, 300)}`);
    }

    const json = (await res.json()) as {
      data?: GeneratedImageItem[];
      usage?: { cost?: number };
    };
    const items = Array.isArray(json.data) ? json.data : [];
    if (items.length === 0) {
      throw new Error("OpenRouter image upstream returned no image data.");
    }

    return {
      data: items,
      actualCostUsd: typeof json.usage?.cost === "number" ? json.usage.cost : undefined,
      providerName: res.headers.get("x-provider-name") ?? "openrouter",
      generationId: res.headers.get("x-generation-id") ?? undefined,
    };
  };
}
