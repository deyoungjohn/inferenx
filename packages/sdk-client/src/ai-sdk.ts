import { Keypair } from "@stellar/stellar-sdk";
import { isAllowedGatewayUrl, type CostLimitNotice, type L1Network } from "@inferenx/shared";
import { InferenxClient, type InferenxClientOptions } from "./client.js";

export interface InferenxAiSdkConfig {
  /** Inferenx gateway URL (defaults to Mainnet `https://api.inferenx.incepture.dev`). */
  gatewayUrl?: string;
  /** Stellar network (`mainnet` | `testnet`). Defaults to `mainnet`. */
  network?: L1Network;
  /** Open Stellar Soroban MPP channel contract ID (`C...`). */
  channelId: string;
  /** Scoped Ed25519 commitment keypair or secret (`S...`). */
  commitmentKeypair: Keypair | string;
  /** Metering mode (`stream-checkpoint` for Mode A mid-stream billing or `turn-based`). */
  mode?: "stream-checkpoint" | "turn-based";
  /** Maximum cumulative spend increase allowed per single request (7-decimal units). */
  maxCostUnitsPerRequest?: bigint;
  /** Called when that limit shaped an answer. By default a warning is logged. */
  onCostLimit?: (notice: CostLimitNotice) => void;
  /** Maximum single checkpoint delta auto-signed per step (7-decimal units). */
  maxDeltaUnitsPerCheckpoint?: bigint;
  /** Optional pinned gateway recipient public key (`G...`) for receipt verification. */
  expectedGatewayPublicKey?: string;
  /** Optional provider name override (defaults to `"inferenx"`). */
  name?: string;
  /** Optional custom InferenxClient instance or client options (e.g. custom fetchImpl / commitmentSigner). */
  client?: InferenxClient;
  clientOptions?: Omit<InferenxClientOptions, "gatewayUrl" | "network">;
}

/**
 * Configuration object directly compatible with Vercel AI SDK's
 * `createOpenAICompatible(...)` (`@ai-sdk/openai-compatible`) as well as
 * the official OpenAI TypeScript SDK (`new OpenAI(...)`).
 */
export interface InferenxOpenAICompatibleOptions {
  name: string;
  baseURL: string;
  apiKey: string;
  fetch: typeof fetch;
}

/**
 * Builds drop-in options for Vercel AI SDK (`@ai-sdk/openai-compatible`):
 *
 * ```ts
 * import { generateText } from "ai";
 * import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
 * import { createInferenxOpenAICompatibleOptions } from "@inferenx/sdk-client/ai-sdk";
 *
 * const inferenx = createOpenAICompatible(
 *   createInferenxOpenAICompatibleOptions({
 *     channelId: process.env.INFERENX_CHANNEL_ID!,
 *     commitmentKeypair: process.env.INFERENX_COMMITMENT_SECRET!,
 *   }),
 * );
 *
 * const { text } = await generateText({
 *   model: inferenx("openai/gpt-4o-mini"),
 *   prompt: "Explain Stellar Soroban payment channels.",
 * });
 * ```
 */
export function createInferenxOpenAICompatibleOptions(
  config: InferenxAiSdkConfig,
): InferenxOpenAICompatibleOptions {
  const gatewayUrl = (config.gatewayUrl ?? "https://api.inferenx.incepture.dev").replace(/\/+$/, "");
  if (!isAllowedGatewayUrl(gatewayUrl)) {
    throw new Error(`Invalid Inferenx gatewayUrl "${gatewayUrl}": must use https:// (or http:// on loopback only).`);
  }
  const network: L1Network = config.network ?? "mainnet";
  const commitmentKeypair =
    typeof config.commitmentKeypair === "string"
      ? Keypair.fromSecret(config.commitmentKeypair)
      : config.commitmentKeypair;

  const client =
    config.client ??
    new InferenxClient({
      gatewayUrl,
      network,
      ...config.clientOptions,
    });

  const meteredFetch = client.createMeteredFetch({
    channelId: config.channelId,
    commitmentKeypair,
    mode: config.mode ?? "stream-checkpoint",
    expectedGatewayPublicKey: config.expectedGatewayPublicKey,
    maxCostUnitsPerRequest: config.maxCostUnitsPerRequest,
    maxDeltaUnitsPerCheckpoint: config.maxDeltaUnitsPerCheckpoint,
    onCostLimit: config.onCostLimit,
  });

  return {
    name: config.name ?? "inferenx",
    baseURL: `${gatewayUrl}/v1`,
    // Placeholder required by OpenAI-compatible SDKs; Inferenx authenticates via Ed25519 PoP headers
    apiKey: "inferenx-mpp-channel",
    fetch: meteredFetch,
  };
}

/**
 * Convenience helper when passing an existing `@ai-sdk/openai-compatible`
 * `createOpenAICompatible` factory function without coupling `@inferenx/sdk-client`
 * to a specific Vercel AI SDK major version.
 */
export function createInferenxProvider<TProvider>(
  createOpenAICompatibleFn: (opts: InferenxOpenAICompatibleOptions) => TProvider,
  config: InferenxAiSdkConfig,
): TProvider {
  return createOpenAICompatibleFn(createInferenxOpenAICompatibleOptions(config));
}
