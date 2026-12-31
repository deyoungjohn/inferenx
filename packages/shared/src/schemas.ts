import { z } from "zod";

export const UnitsStringSchema = z
  .string()
  .regex(/^\d+$/, "Must be a non-negative integer string in units");

export const ContractIdSchema = z
  .string()
  .regex(/^C[A-Z2-7]{55}$/, "Must be a valid Contract C... contract ID");

export const AccountPublicKeySchema = z
  .string()
  .regex(/^G[A-Z2-7]{55}$/, "Must be a valid Stellar G... public key");

/** Accepts either a classic Stellar EOA (G...) or a Soroban Smart Account contract (C...). */
export const StellarAddressSchema = z.union([AccountPublicKeySchema, ContractIdSchema]);

const SafeImageUrlSchema = z
  .string()
  .min(1)
  .max(2_000_000)
  .refine(
    (u) => u.startsWith("https://") || u.startsWith("data:image/"),
    "image_url must be an https:// URL or data:image/ URI",
  );

const SafeVideoUrlSchema = z
  .string()
  .min(1)
  .max(2_000_000)
  .refine(
    (u) => u.startsWith("https://") || u.startsWith("data:video/"),
    "video_url must be an https:// URL or data:video/ URI",
  );

export const ChatContentPartSchema = z.union([
  z.object({
    type: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("image_url"),
    image_url: z.object({
      url: SafeImageUrlSchema,
      detail: z.enum(["auto", "low", "high"]).optional(),
    }),
  }),
  z.object({
    type: z.literal("input_audio"),
    input_audio: z.object({
      data: z.string().min(1).max(700_000),
      format: z.string().min(1).max(16),
    }),
  }),
  z.object({
    type: z.literal("video_url"),
    video_url: z.object({
      url: SafeVideoUrlSchema,
    }),
  }),
]);

export type ChatContentPart = z.infer<typeof ChatContentPartSchema>;

export const ChatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.union([z.string(), z.array(ChatContentPartSchema).min(1)]).nullable().optional(),
  name: z.string().optional(),
  tool_call_id: z.string().optional(),
  tool_calls: z.array(z.record(z.string(), z.unknown())).optional(),
});

const BoundedChatMessagesSchema = z
  .array(ChatMessageSchema)
  .min(1)
  .superRefine((messages, ctx) => {
    let imageCount = 0;
    let audioCount = 0;
    let videoCount = 0;
    for (const msg of messages) {
      if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (part.type === "image_url") imageCount += 1;
          else if (part.type === "input_audio") audioCount += 1;
          else if (part.type === "video_url") videoCount += 1;
        }
      }
    }
    if (imageCount > 4) {
      ctx.addIssue({
        code: "custom",
        message: "At most 4 image_url parts are allowed per chat request.",
      });
    }
    if (audioCount > 1) {
      ctx.addIssue({
        code: "custom",
        message: "At most 1 input_audio part is allowed per chat request.",
      });
    }
    if (videoCount > 1) {
      ctx.addIssue({
        code: "custom",
        message: "At most 1 video_url part is allowed per chat request.",
      });
    }
  });

/** Most a request may cost, in the channel asset's base units. JSON strings avoid precision loss. */
export const MaxCostUnitsSchema = z.union([
  z.string().regex(/^[1-9]\d{0,18}$/, "must be a positive whole number of base units"),
  z.number().int().positive(),
]);

export const ChatCompletionRequestSchema = z.object({
  model: z.string().min(1),
  messages: BoundedChatMessagesSchema,
  stream: z.boolean().optional().default(false),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().max(128_000).optional(),
  /** OpenAI's newer name for `max_tokens`, sent by current OpenAI and LangChain clients. */
  max_completion_tokens: z.number().int().positive().max(128_000).optional(),
  top_p: z.number().min(0).max(1).optional(),
  frequency_penalty: z.number().min(-2).max(2).optional(),
  presence_penalty: z.number().min(-2).max(2).optional(),
  seed: z.number().int().optional(),
  stop: z.union([z.string(), z.array(z.string()).max(4)]).nullish(),
  parallel_tool_calls: z.boolean().optional(),
  max_cost_units: MaxCostUnitsSchema.optional(),
  tools: z.array(z.record(z.string(), z.unknown())).max(64).optional(),
  tool_choice: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
  response_format: z.looseObject({ type: z.enum(["text", "json_object", "json_schema"]) }).optional(),
  stream_options: z
    .object({
      include_usage: z.boolean().optional(),
    })
    .optional(),
});

export type ChatCompletionRequest = z.infer<typeof ChatCompletionRequestSchema>;

export const ALLOWED_IMAGE_ASPECT_RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16"] as const;
export const ALLOWED_IMAGE_RESOLUTIONS = ["1K"] as const;
export const ALLOWED_IMAGE_SIZES = ["512x512", "1024x1024"] as const;

export const ImageGenerationRequestSchema = z.object({
  model: z.string().min(1),
  prompt: z.string().min(1).max(4000),
  n: z.number().int().min(1).max(4).optional().default(1),
  aspect_ratio: z.enum(ALLOWED_IMAGE_ASPECT_RATIOS).optional(),
  resolution: z.enum(ALLOWED_IMAGE_RESOLUTIONS).optional(),
  size: z.enum(ALLOWED_IMAGE_SIZES).optional(),
  response_format: z.enum(["b64_json", "url"]).optional().default("b64_json"),
  max_cost_units: MaxCostUnitsSchema.optional(),
});

export type ImageGenerationRequest = z.infer<typeof ImageGenerationRequestSchema>;

export const ImageModelPricingSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  provider: z.string().min(1),
  modality: z.literal("image"),
  billingUnit: z.enum(["image", "token"]),
  priceUnitsPerImage: UnitsStringSchema,
  priceUsdPerImage: z.string(),
  networkScope: z.enum(["testnet", "mainnet", "both"]),
  free: z.boolean(),
});

export type ImageModelPricing = z.infer<typeof ImageModelPricingSchema>;

export const ImageModelsListResponseSchema = z.object({
  object: z.literal("list"),
  network: z.enum(["testnet", "mainnet"]),
  asset: z.string().min(1),
  data: z.array(ImageModelPricingSchema),
});

export const ModelPricingSchema = z.object({
  id: z.string().min(1),
  provider: z.string().min(1),
  contextWindow: z.number().int().positive(),
  inputPriceUnitsPer1M: UnitsStringSchema,
  outputPriceUnitsPer1M: UnitsStringSchema,
  inputPriceUsdPer1M: z.string(),
  outputPriceUsdPer1M: z.string(),
  supportsStreaming: z.boolean(),
});

export type ModelPricing = z.infer<typeof ModelPricingSchema>;

export const ModelsListResponseSchema = z.object({
  object: z.literal("list"),
  network: z.enum(["testnet", "mainnet"]),
  asset: z.string().min(1),
  data: z.array(ModelPricingSchema),
});

export const MppCheckpointEventSchema = z.object({
  streamId: z.string().min(1),
  channelId: ContractIdSchema,
  tokensEmitted: z.number().int().nonnegative(),
  requiredCumulativeUnits: UnitsStringSchema,
  deadlineMs: z.number().int().positive(),
});

export type MppCheckpointEvent = z.infer<typeof MppCheckpointEventSchema>;

export const MppReceiptPayloadSchema = z.object({
  requestId: z.string().min(1),
  channelId: ContractIdSchema,
  model: z.string().min(1),
  promptTokens: z.number().int().nonnegative(),
  completionTokens: z.number().int().nonnegative(),
  costUnits: UnitsStringSchema,
  cumulativeCommittedUnits: UnitsStringSchema,
  timestamp: z.string().datetime(),
});

export type MppReceiptPayload = z.infer<typeof MppReceiptPayloadSchema>;

export const SignedMppReceiptSchema = MppReceiptPayloadSchema.extend({
  gatewayPublicKey: AccountPublicKeySchema,
  gatewaySignature: z.string().regex(/^[0-9a-f]+$/i, "Must be a hex-encoded ed25519 signature"),
});

export type SignedMppReceipt = z.infer<typeof SignedMppReceiptSchema>;

export const ChannelCommitRequestSchema = z.object({
  streamId: z.string().min(1).optional(),
  cumulativeAmountUnits: UnitsStringSchema,
  signatureHex: z.string().regex(/^[0-9a-f]{128}$/i, "Must be a 64-byte hex ed25519 signature"),
});

export type ChannelCommitRequest = z.infer<typeof ChannelCommitRequestSchema>;

export const ChannelStatusEnum = z.enum(["OPEN", "CLOSING", "CLOSED"]);

export const ChannelStateSchema = z.object({
  channelId: ContractIdSchema,
  network: z.enum(["testnet", "mainnet"]),
  status: ChannelStatusEnum,
  from: StellarAddressSchema,
  to: AccountPublicKeySchema,
  token: ContractIdSchema,
  commitmentKey: AccountPublicKeySchema,
  depositedUnits: UnitsStringSchema,
  withdrawnUnits: UnitsStringSchema,
  balanceUnits: UnitsStringSchema,
  latestCommittedUnits: UnitsStringSchema,
  refundWaitingPeriodLedgers: z.number().int().nonnegative(),
  closeEffectiveAtLedger: z.number().int().nonnegative().nullable(),
  tokensMetered: z.number().int().nonnegative(),
  updatedAt: z.string().datetime(),
});

export type ChannelState = z.infer<typeof ChannelStateSchema>;

export const GatewayStatsSchema = z.object({
  network: z.enum(["testnet", "mainnet"]),
  totalChannels: z.number().int().nonnegative(),
  activeChannels: z.number().int().nonnegative(),
  totalRequests: z.number().int().nonnegative(),
  totalPromptTokens: z.number().int().nonnegative(),
  totalCompletionTokens: z.number().int().nonnegative(),
  totalSettledUnitsByAsset: z.record(z.string(), UnitsStringSchema),
});

export type GatewayStats = z.infer<typeof GatewayStatsSchema>;
