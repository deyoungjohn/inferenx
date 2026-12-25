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

export const ChatContentPartSchema = z.union([
  z.object({
    type: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("image_url"),
    image_url: z.object({
      url: z.string().min(1),
      detail: z.enum(["auto", "low", "high"]).optional(),
    }),
  }),
  z.object({
    type: z.literal("input_audio"),
    input_audio: z.object({
      data: z.string().min(1),
      format: z.string().min(1),
    }),
  }),
  z.object({
    type: z.literal("video_url"),
    video_url: z.object({
      url: z.string().min(1),
    }),
  }),
]);

export type ChatContentPart = z.infer<typeof ChatContentPartSchema>;

export const ChatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.union([z.string(), z.array(ChatContentPartSchema).min(1)]),
  name: z.string().optional(),
});

export const ChatCompletionRequestSchema = z.object({
  model: z.string().min(1),
  messages: z.array(ChatMessageSchema).min(1),
  stream: z.boolean().optional().default(false),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().max(128_000).optional(),
  stream_options: z
    .object({
      include_usage: z.boolean().optional(),
    })
    .optional(),
});

export type ChatCompletionRequest = z.infer<typeof ChatCompletionRequestSchema>;

export const ImageGenerationRequestSchema = z.object({
  model: z.string().min(1),
  prompt: z.string().min(1).max(4000),
  n: z.number().int().min(1).max(4).optional().default(1),
  aspect_ratio: z.string().min(1).max(16).optional(),
  resolution: z.string().min(1).max(16).optional(),
  size: z.string().min(1).max(32).optional(),
  response_format: z.enum(["b64_json", "url"]).optional().default("b64_json"),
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
  from: AccountPublicKeySchema,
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
