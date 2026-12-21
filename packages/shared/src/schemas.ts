import { z } from "zod";

export const StroopsStringSchema = z
  .string()
  .regex(/^\d+$/, "Must be a non-negative integer string in stroops");

export const StellarContractIdSchema = z
  .string()
  .regex(/^C[A-Z2-7]{55}$/, "Must be a valid Soroban C... contract ID");

export const StellarPublicKeySchema = z
  .string()
  .regex(/^G[A-Z2-7]{55}$/, "Must be a valid Stellar G... public key");

export const ChatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string(),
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

export const ModelPricingSchema = z.object({
  id: z.string().min(1),
  provider: z.string().min(1),
  contextWindow: z.number().int().positive(),
  inputPriceStroopsPer1M: StroopsStringSchema,
  outputPriceStroopsPer1M: StroopsStringSchema,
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
  channelId: StellarContractIdSchema,
  tokensEmitted: z.number().int().nonnegative(),
  requiredCumulativeStroops: StroopsStringSchema,
  deadlineMs: z.number().int().positive(),
});

export type MppCheckpointEvent = z.infer<typeof MppCheckpointEventSchema>;

export const MppReceiptPayloadSchema = z.object({
  requestId: z.string().min(1),
  channelId: StellarContractIdSchema,
  model: z.string().min(1),
  promptTokens: z.number().int().nonnegative(),
  completionTokens: z.number().int().nonnegative(),
  costStroops: StroopsStringSchema,
  cumulativeCommittedStroops: StroopsStringSchema,
  timestamp: z.string().datetime(),
});

export type MppReceiptPayload = z.infer<typeof MppReceiptPayloadSchema>;

export const SignedMppReceiptSchema = MppReceiptPayloadSchema.extend({
  gatewayPublicKey: StellarPublicKeySchema,
  gatewaySignature: z.string().regex(/^[0-9a-f]+$/i, "Must be a hex-encoded ed25519 signature"),
});

export type SignedMppReceipt = z.infer<typeof SignedMppReceiptSchema>;

export const ChannelCommitRequestSchema = z.object({
  streamId: z.string().min(1).optional(),
  cumulativeAmountStroops: StroopsStringSchema,
  signatureHex: z.string().regex(/^[0-9a-f]{128}$/i, "Must be a 64-byte hex ed25519 signature"),
});

export type ChannelCommitRequest = z.infer<typeof ChannelCommitRequestSchema>;

export const ChannelStatusEnum = z.enum(["OPEN", "CLOSING", "CLOSED"]);

export const ChannelStateSchema = z.object({
  channelId: StellarContractIdSchema,
  network: z.enum(["testnet", "mainnet"]),
  status: ChannelStatusEnum,
  from: StellarPublicKeySchema,
  to: StellarPublicKeySchema,
  token: StellarContractIdSchema,
  commitmentKey: StellarPublicKeySchema,
  depositedStroops: StroopsStringSchema,
  withdrawnStroops: StroopsStringSchema,
  balanceStroops: StroopsStringSchema,
  latestCommittedStroops: StroopsStringSchema,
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
  totalSettledStroopsByAsset: z.record(z.string(), StroopsStringSchema),
});

export type GatewayStats = z.infer<typeof GatewayStatsSchema>;
