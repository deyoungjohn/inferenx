import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  AccountPublicKeySchema,
  CHANNEL_AUTH_SIGNATURE_HEADER,
  CHANNEL_AUTH_TIMESTAMP_HEADER,
  ChannelCommitRequestSchema,
  ChatCompletionRequestSchema,
  ContractIdSchema,
  ImageGenerationRequestSchema,
  StellarAddressSchema,
  calculateImageCostUnits,
  calculateTokenCostUnits,
  formatBaseUnitsToDecimal,
  signReceipt,
  validateAssetForChannel,
  verifyChannelAuthHeaders,
} from "@inferenx/shared";
import { Address, FeeBumpTransaction, Keypair, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import {
  ChainUnavailableError,
  SponsoredOpenValidationError,
  validateSponsoredOpenTransaction,
  type ChainChannelService,
} from "./chain-channel.js";
import type { GatewayConfig } from "./config.js";
import { buildAgentCard, buildMppDiscovery, handleA2aRpc, renderLlmsTxt } from "./discovery.js";
import {
  FxRateUnavailableError,
  StellarDexFxService,
  convertUsdUnitsToAssetUnits,
  type FxRateService,
} from "./fx.js";
import {
  createOpenRouterImageGenerator,
  effectiveImagePriceUnits,
  listImageModelsForNetwork,
  reconcileImageCostUnits,
  resolveImageModel,
  type ImageGeneratorFn,
} from "./images.js";
import { registerMcpHttpRoutes } from "./mcp-http.js";
import { ModelCatalog, serializeModelPricing } from "./models.js";
import { buildMppChallengeHeader } from "./mpp.js";
import {
  CommitNotifier,
  DEFAULT_METERING_OPTIONS,
  createMeteredSseStream,
  runNonStreamingCompletion,
  type MeteringOptions,
} from "./sse-meter.js";
import { RequestCostLimit, costLimitErrorBody, imageCostLimitNotice } from "./cost-limit.js";
import type { GatewayDrain } from "./drain.js";
import {
  STREAM_IN_FLIGHT_MESSAGE,
  keepReservationAlive,
  type ChannelStore,
} from "./store.js";
import {
  createUpstreamProvider,
  estimateMessagesPromptTokens,
  estimateTextTokens,
  type UpstreamProvider,
} from "./upstream.js";

const RegisterChannelBodySchema = z.object({
  channelId: ContractIdSchema,
  commitmentKey: AccountPublicKeySchema,
  assetCode: z.string().min(1).optional(),
  openTxHash: z.string().regex(/^[0-9a-f]{64}$/i).optional(),
});

const SponsorOpenBodySchema = z.object({
  txXdr: z.string().min(16).max(32_768),
});

const ChatCompletionsBodySchema = ChatCompletionRequestSchema.extend({
  max_tokens: z.number().int().positive().max(32_768).optional(),
});

const MAX_OUTPUT_TOKENS = 32_768;
const DEFAULT_OUTPUT_TOKENS = 2048;

export interface GatewayDependencies {
  config: GatewayConfig;
  store: ChannelStore;
  chain: ChainChannelService;
  upstream?: UpstreamProvider;
  imageGenerator?: ImageGeneratorFn;
  modelCatalog?: ModelCatalog;
  receiptSigner?: Keypair;
  metering?: Partial<MeteringOptions>;
  rpcProxyFetch?: typeof fetch;
  fxService?: FxRateService;
  /** Lets the process settle in-flight inference before exiting. */
  drain?: GatewayDrain;
}

function deriveReceiptSigner(config: GatewayConfig): Keypair {
  if (config.gatewaySignerSecretKey && config.gatewaySignerSecretKey.startsWith("S")) {
    try {
      return Keypair.fromSecret(config.gatewaySignerSecretKey);
    } catch {
      // Fall through to deterministic dev signer
    }
  }
  const seed = createHash("sha256").update(config.mppSecretKey).digest();
  return Keypair.fromRawEd25519Seed(seed);
}

function maskChannelId(channelId: string): string {
  if (channelId.length <= 12) return channelId;
  return `${channelId.slice(0, 6)}...${channelId.slice(-4)}`;
}

function isValidOperatorKey(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Answers a retryable 503 when the chain could not be read; rethrows anything else. */
function chainUnavailable(c: Context, err: unknown): Response {
  if (!(err instanceof ChainUnavailableError)) throw err;
  console.error("[inferenx-gateway] Commitment not verified, RPC unavailable:", err.cause);
  c.header("Retry-After", "1");
  return c.json({ error: "CHAIN_UNAVAILABLE", message: err.message, retryable: true }, 503);
}

export function createGatewayApp(deps: GatewayDependencies): Hono {
  const { config, store, chain } = deps;
  const modelCatalog =
    deps.modelCatalog ??
    new ModelCatalog({
      enableLiveOpenRouter: config.upstreamProvider === "openrouter",
      markupBps: config.priceMarkupBps,
    });
  const upstream: UpstreamProvider = deps.upstream ?? createUpstreamProvider(config);
  const imageGenerator: ImageGeneratorFn =
    deps.imageGenerator ??
    createOpenRouterImageGenerator(
      config.upstreamProvider === "mock" ? "" : config.openRouterApiKey,
      process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1",
    );

  const receiptSigner = deps.receiptSigner ?? deriveReceiptSigner(config);
  const fxService: FxRateService = deps.fxService ?? new StellarDexFxService();
  const metering: MeteringOptions = {
    ...DEFAULT_METERING_OPTIONS,
    ...deps.metering,
  };
  const commitNotifier = new CommitNotifier();
  const app = new Hono();

  // Security headers & request body limit (512 KB)
  app.use("*", secureHeaders());
  app.use(
    "*",
    bodyLimit({
      maxSize: 512 * 1024,
      onError: (c) => c.json({ error: "PAYLOAD_TOO_LARGE" }, 413),
    }),
  );

  // Refuse new inference while shutting down; commits stay open so active streams can be paid for.
  const refuseWhileDraining: MiddlewareHandler = async (c, next) => {
    if (c.req.method === "POST" && deps.drain?.draining) {
      c.header("Retry-After", "10");
      return c.json(
        { error: "GATEWAY_RESTARTING", message: "Gateway is restarting. Please retry shortly." },
        503,
      );
    }
    await next();
  };
  app.use("/v1/chat/completions", refuseWhileDraining);
  app.use("/v1/images/generations", refuseWhileDraining);
  app.use("/mcp", refuseWhileDraining);

  // Configurable CORS allowlist (defaults to * in dev if CORS_ALLOWED_ORIGINS is unset)
  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (config.corsAllowedOrigins.length === 0) {
          return config.nodeEnv === "production" ? "" : "*";
        }
        return config.corsAllowedOrigins.includes(origin) ? origin : "";
      },
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "X-MPP-Channel",
        "X-MPP-Channel-Id",
        "X-MPP-Mode",
        "X-Inferenx-Channel-Id",
        "X-Inferenx-Auth-Ts",
        "X-Inferenx-Auth-Sig",
        "X-Inferenx-Operator-Key",
        "Mcp-Session-Id",
      ],
      exposeHeaders: [
        "Mcp-Session-Id",
        "WWW-Authenticate",
        "X-MPP-Channel",
        "X-MPP-Mode",
        "X-Inferenx-Channel-Id",
        "X-Inferenx-Receipt",
      ],
    }),
  );

  // Sliding-window per-IP rate limiter using only trusted proxy headers
  type RateBuckets = Map<string, { count: number; resetAt: number }>;
  const rateBuckets: RateBuckets = new Map();
  // Payment commits are counted apart from other requests: one streamed answer needs several, and
  // refusing them cuts off answers that are already being paid for.
  const commitRateBuckets: RateBuckets = new Map();
  const isCommitRequest = (method: string, path: string): boolean =>
    method === "POST" && /^\/v1\/channels\/[^/]+\/commit$/.test(path);
  const resolveClientIp = (req: { header: (name: string) => string | undefined }): string => {
    if (config.trustProxy === "cloudflare") {
      return req.header("cf-connecting-ip")?.trim() || req.header("x-real-ip")?.trim() || "local";
    }
    if (config.trustProxy === "caddy") {
      // Always use the rightmost X-Forwarded-For entry appended by Caddy (client-unspoofable)
      const xff = req.header("x-forwarded-for");
      if (xff) {
        const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
        if (parts.length > 0) return parts[parts.length - 1]!;
      }
    }
    return "local";
  };
  app.use("*", async (c, next) => {
    const ip = resolveClientIp(c.req);
    const now = Date.now();
    const [buckets, maxPerMinute] = isCommitRequest(c.req.method, c.req.path)
      ? [commitRateBuckets, config.commitRateLimitMaxPerMinute]
      : [rateBuckets, config.rateLimitMaxPerMinute];
    const bucket = buckets.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      buckets.set(ip, { count: 1, resetAt: now + 60_000 });
    } else {
      bucket.count += 1;
      if (bucket.count > maxPerMinute) {
        c.header("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
        return c.json({ error: "RATE_LIMITED", message: "Too many requests; retry shortly." }, 429);
      }
    }
    if (buckets.size > 10_000) {
      for (const [k, v] of buckets.entries()) {
        if (now >= v.resetAt) buckets.delete(k);
      }
    }
    await next();
  });

  const startedAt = Date.now();
  const settleCooldowns = new Map<string, number>();

  const resolvePublicOrigin = (reqUrl: string): string => {
    if (config.publicBaseUrl) return config.publicBaseUrl;
    return new URL(reqUrl).origin;
  };

  app.get("/health", (c) => {
    return c.json({
      status: "ok",
      service: "inferenx-gateway",
      protocol: "MPP-Stellar-Channel",
      network: config.network,
      channelFactoryContract: config.channelFactoryContract,
      defaultAssetContract: config.defaultAssetContract,
      gatewayRecipientPublicKey: config.gatewayRecipientPublicKey,
      experimentalUnauditedContract: true,
      maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
      minRefundWaitingPeriodLedgers: config.minRefundWaitingPeriodLedgers,
      rpcProxyAvailable: Boolean(config.rpcProxyEnabled && config.paidRpcUrl),
      feeBumpSponsorAvailable: Boolean(config.sponsorOpenEnabled && config.gatewaySignerSecretKey),
      minSponsoredDepositUnits: config.minSponsoredDepositUnits.toString(),
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  // Restricted, rate-limited Soroban JSON-RPC fallback proxy backed by PAID_RPC_URL.
  // Never exposes PAID_RPC_URL in responses, headers, or logs.
  const ALLOWED_RPC_METHODS = new Set([
    "getHealth",
    "getLatestLedger",
    "getAccount",
    "getLedgerEntries",
    "simulateTransaction",
    "sendTransaction",
    "getTransaction",
  ]);
  const RPC_PROXY_MAX_BODY_BYTES = 64 * 1024;
  const rpcProxyFetch = deps.rpcProxyFetch ?? fetch;
  const rpcReadBuckets = new Map<string, { count: number; resetAt: number }>();
  const rpcSendBuckets = new Map<string, { count: number; resetAt: number }>();
  const rpcPerIpDailyUsage = new Map<string, { dayKey: string; count: number }>();
  let rpcDailyUsage = { dayKey: new Date().toISOString().slice(0, 10), count: 0 };

  app.post("/v1/rpc", async (c) => {
    if (!config.rpcProxyEnabled || !config.paidRpcUrl) {
      return c.json(
        {
          error: "RPC_PROXY_UNAVAILABLE",
          message: "Gateway RPC fallback proxy is not enabled.",
        },
        503,
      );
    }

    const rawBody = await c.req.text();
    if (Buffer.byteLength(rawBody, "utf8") > RPC_PROXY_MAX_BODY_BYTES) {
      return c.json(
        {
          error: "RPC_PAYLOAD_TOO_LARGE",
          message: "RPC request body exceeds 64 KB limit.",
        },
        413,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return c.json(
        { error: "INVALID_JSON", message: "Invalid JSON-RPC payload." },
        400,
      );
    }

    if (Array.isArray(parsed)) {
      return c.json(
        {
          error: "RPC_BATCH_NOT_ALLOWED",
          message: "JSON-RPC batch requests are not permitted on this proxy.",
        },
        400,
      );
    }

    const reqObj = parsed as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown } | null;
    if (!reqObj || typeof reqObj !== "object" || reqObj.jsonrpc !== "2.0" || typeof reqObj.method !== "string") {
      return c.json(
        {
          error: "INVALID_JSONRPC",
          message: "Expected a single JSON-RPC 2.0 request object.",
        },
        400,
      );
    }

    const method = reqObj.method;
    if (!ALLOWED_RPC_METHODS.has(method)) {
      return c.json(
        {
          error: "RPC_METHOD_NOT_ALLOWED",
          message: `RPC method "${method}" is not allowed on this proxy.`,
        },
        403,
      );
    }

    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    if (rpcDailyUsage.dayKey !== today) {
      rpcDailyUsage = { dayKey: today, count: 0 };
    }
    if (rpcDailyUsage.count >= config.rpcProxyDailyCap) {
      return c.json(
        {
          error: "RPC_DAILY_QUOTA_EXCEEDED",
          message: "Daily RPC fallback quota reached; use a public or personal Stellar RPC endpoint.",
        },
        429,
      );
    }

    const ip = resolveClientIp(c.req);
    const ipDay = rpcPerIpDailyUsage.get(ip);
    if (ipDay && ipDay.dayKey === today && ipDay.count >= config.rpcProxyPerIpDailyCap) {
      return c.json(
        {
          error: "RPC_DAILY_QUOTA_EXCEEDED",
          message: "Per-IP daily RPC fallback quota reached; use a public or personal Stellar RPC endpoint.",
        },
        429,
      );
    }

    const isSend = method === "sendTransaction";
    if (isSend) {
      // R6-4: Fail-closed sendTransaction filter — only relay transactions targeting Inferenx
      // factory, registered channel contracts, or allowlisted asset changeTrust operations.
      const rpcParams = reqObj.params as { transaction?: unknown } | undefined;
      const txXdr = typeof rpcParams?.transaction === "string" ? rpcParams.transaction : "";
      if (!txXdr) {
        return c.json(
          { error: "INVALID_RPC_TX", message: "sendTransaction requires a base64 transaction XDR." },
          400,
        );
      }
      let decodedTx: ReturnType<typeof TransactionBuilder.fromXDR>;
      try {
        decodedTx = TransactionBuilder.fromXDR(txXdr, config.networkPassphrase);
      } catch {
        return c.json(
          { error: "INVALID_RPC_TX", message: "Malformed transaction XDR for sendTransaction." },
          400,
        );
      }
      const innerTx = decodedTx instanceof FeeBumpTransaction ? decodedTx.innerTransaction : decodedTx;
      const env = innerTx.toEnvelope();
      const xdrOps =
        env.type === "envelopeTypeTx"
          ? env.v1.tx.operations
          : env.type === "envelopeTypeTxV0"
            ? env.v0.tx.operations
            : [];
      if (xdrOps.length === 0) {
        return c.json(
          { error: "RPC_TX_NOT_ALLOWED", message: "Transaction contains no operations." },
          403,
        );
      }
      const allowedAssets = new Set(config.assets.map((a) => a.contractId));
      const allowedIssuers = new Set(config.assets.map((a) => a.issuer).filter(Boolean));
      for (const xdrOp of xdrOps) {
        const body = xdrOp.body;
        if (body.type === "invokeHostFunction") {
          const hostFn = body.invokeHostFunctionOp.hostFunction;
          if (hostFn.type !== "hostFunctionTypeInvokeContract") {
            return c.json(
              { error: "RPC_TX_NOT_ALLOWED", message: "Only Inferenx contract calls may be relayed via /v1/rpc." },
              403,
            );
          }
          const targetContract = Address.fromScAddress(hostFn.invokeContract.contractAddress).toString();
          const isFactory = targetContract === config.channelFactoryContract;
          const isAllowedAsset = allowedAssets.has(targetContract);
          const isRegisteredChannel = !isFactory && !isAllowedAsset && Boolean(await store.getChannel(targetContract));
          if (!isFactory && !isAllowedAsset && !isRegisteredChannel) {
            return c.json(
              { error: "RPC_TX_NOT_ALLOWED", message: "Transaction targets a contract outside Inferenx scope." },
              403,
            );
          }
        } else if (body.type === "changeTrust") {
          const line = body.changeTrustOp.line;
          const issuerKey =
            line.type === "assetTypeCreditAlphanum4" && line.alphaNum4.issuer.type === "publicKeyTypeEd25519"
              ? StrKey.encodeEd25519PublicKey(line.alphaNum4.issuer.ed25519.toBytes())
              : line.type === "assetTypeCreditAlphanum12" && line.alphaNum12.issuer.type === "publicKeyTypeEd25519"
                ? StrKey.encodeEd25519PublicKey(line.alphaNum12.issuer.ed25519.toBytes())
                : "";
          if (!issuerKey || !allowedIssuers.has(issuerKey)) {
            return c.json(
              { error: "RPC_TX_NOT_ALLOWED", message: "changeTrust asset issuer is not on the Inferenx allowlist." },
              403,
            );
          }
        } else {
          return c.json(
            { error: "RPC_TX_NOT_ALLOWED", message: "Operation type is not permitted on the Inferenx RPC relay." },
            403,
          );
        }
      }
    }

    const buckets = isSend ? rpcSendBuckets : rpcReadBuckets;
    const limit = isSend ? config.rpcProxySendRpm : config.rpcProxyReadRpm;
    const bucket = buckets.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      buckets.set(ip, { count: 1, resetAt: now + 60_000 });
    } else if (bucket.count >= limit) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      c.header("Retry-After", String(retryAfterSec));
      return c.json(
        {
          error: "RPC_RATE_LIMITED",
          message: isSend
            ? "RPC transaction submission rate limit exceeded; retry shortly."
            : "RPC fallback rate limit exceeded; retry shortly.",
        },
        429,
      );
    } else {
      bucket.count += 1;
    }

    if (buckets.size > 10_000) {
      for (const [k, v] of buckets.entries()) {
        if (now >= v.resetAt) buckets.delete(k);
      }
    }

    rpcDailyUsage.count += 1;
    if (!ipDay || ipDay.dayKey !== today) {
      rpcPerIpDailyUsage.set(ip, { dayKey: today, count: 1 });
    } else {
      ipDay.count += 1;
    }
    if (rpcPerIpDailyUsage.size > 10_000) {
      for (const [k, v] of rpcPerIpDailyUsage.entries()) {
        if (v.dayKey !== today) rpcPerIpDailyUsage.delete(k);
      }
    }

    const forwardedPayload: Record<string, unknown> = {
      jsonrpc: "2.0",
      id: reqObj.id ?? 1,
      method,
    };
    if (reqObj.params !== undefined) {
      forwardedPayload.params = reqObj.params;
    }

    try {
      const upstreamRes = await rpcProxyFetch(config.paidRpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(forwardedPayload),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await upstreamRes.text();
      if (!upstreamRes.ok) {
        return c.json(
          {
            error: "RPC_UPSTREAM_ERROR",
            message: `Upstream Stellar RPC returned HTTP ${upstreamRes.status}.`,
          },
          502,
        );
      }
      return c.body(text, 200, {
        "Content-Type": "application/json; charset=utf-8",
      });
    } catch {
      return c.json(
        {
          error: "RPC_UPSTREAM_ERROR",
          message: "Upstream Stellar RPC failed to respond.",
        },
        502,
      );
    }
  });

  app.get("/llms.txt", async (c) => {
    const models = await modelCatalog.listModels();
    const origin = resolvePublicOrigin(c.req.url);
    return c.text(renderLlmsTxt(config, models, origin), 200, {
      "Content-Type": "text/plain; charset=utf-8",
    });
  });

  app.get("/.well-known/agent.json", async (c) => {
    const models = await modelCatalog.listModels();
    const origin = resolvePublicOrigin(c.req.url);
    return c.json(buildAgentCard(config, models, origin));
  });

  app.get("/.well-known/agent-card.json", async (c) => {
    const models = await modelCatalog.listModels();
    const origin = resolvePublicOrigin(c.req.url);
    return c.json(buildAgentCard(config, models, origin));
  });

  app.get("/.well-known/mpp.json", async (c) => {
    const models = await modelCatalog.listModels();
    const origin = resolvePublicOrigin(c.req.url);
    return c.json(buildMppDiscovery(config, models, origin));
  });

  app.post("/a2a", async (c) => {
    const body = await c.req.json().catch(() => null);
    const models = await modelCatalog.listModels();
    const origin = resolvePublicOrigin(c.req.url);
    const { status, payload } = handleA2aRpc(body, config, models, origin);
    return c.json(payload, status as 200 | 400);
  });

  app.get("/v1/models", async (c) => {
    const models = await modelCatalog.listModels();
    return c.json({
      object: "list",
      network: config.network,
      asset: "USDC",
      data: models.map(serializeModelPricing),
    });
  });

  app.get("/v1/images/models", (c) => {
    const models = listImageModelsForNetwork(config.network, config.priceMarkupBps);
    return c.json({
      object: "list",
      network: config.network,
      asset: config.assets[0]?.code ?? "USDC",
      data: models,
    });
  });

  app.get("/v1/assets", (c) => {
    const validated = config.assets.map((asset) => ({
      ...asset,
      validation: validateAssetForChannel(asset),
    }));
    return c.json({
      network: config.network,
      data: validated,
    });
  });

  /**
   * Lists channels registered with this gateway for a specific funder wallet (`?from=G...`).
   * Never enumerates all wallets when `from` is omitted.
   */
  app.get("/v1/channels", async (c) => {
    const from = c.req.query("from")?.trim() ?? "";
    if (!from) {
      return c.json({ network: config.network, data: [] });
    }
    const parsedFrom = StellarAddressSchema.safeParse(from);
    if (!parsedFrom.success) {
      return c.json(
        { error: "INVALID_REQUEST", message: "Invalid Stellar funder address (expected G... or C...)." },
        400,
      );
    }
    const all = await store.listChannels();
    const matching = all
      .filter((ch) => ch.funder === from && ch.network === config.network)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((ch) => {
        const dep = BigInt(ch.depositedUnits || "0");
        const committed = BigInt(ch.latestCommittedUnits || "0");
        const bal = dep > committed ? dep - committed : 0n;
        return {
          channelId: ch.channelId,
          network: ch.network,
          status: ch.status,
          from: ch.funder,
          to: ch.recipient,
          token: ch.token,
          assetCode: ch.assetCode === "NATIVE" ? "XLM" : ch.assetCode,
          commitmentKey: ch.commitmentKey,
          depositedUnits: ch.depositedUnits,
          withdrawnUnits: ch.withdrawnUnits,
          balanceUnits: bal.toString(),
          latestCommittedUnits: ch.latestCommittedUnits,
          billedUnits: ch.billedUnits,
          refundWaitingPeriodLedgers: ch.refundWaitingPeriodLedgers,
          closeEffectiveAtLedger: ch.closeEffectiveAtLedger,
          tokensMetered: ch.tokensMetered,
          updatedAt: ch.updatedAt,
        };
      });
    return c.json({ network: config.network, data: matching });
  });

  /**
   * Registers an already-deployed on-chain `one-way-channel` with the gateway.
   * Create-once: rejects overwrites of existing channel records.
   * Verifies contract WASM provenance, on-chain recipient, strict token allowlist,
   * authoritative on-chain commitment key, dispute status, and deposit cap.
   */
  const sponsorOpenBuckets = new Map<string, { count: number; resetAt: number }>();
  let sponsorOpenDailyUsage = { dayKey: new Date().toISOString().slice(0, 10), count: 0 };

  app.post("/v1/channels/sponsor-open", async (c) => {
    if (
      !config.sponsorOpenEnabled ||
      !config.gatewaySignerSecretKey ||
      !chain.sponsorOpenChannel
    ) {
      return c.json(
        {
          error: "SPONSOR_OPEN_UNAVAILABLE",
          message: "Gateway fee-bump sponsorship for Factory::open is not enabled.",
        },
        503,
      );
    }

    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    if (sponsorOpenDailyUsage.dayKey !== today) {
      sponsorOpenDailyUsage = { dayKey: today, count: 0 };
    }
    if (sponsorOpenDailyUsage.count >= config.sponsorOpenDailyCap) {
      return c.json(
        {
          error: "SPONSOR_DAILY_CAP_EXCEEDED",
          message: "Daily fee-bump sponsorship quota reached; open the channel directly with your own XLM gas.",
        },
        429,
      );
    }

    const ip = resolveClientIp(c.req);
    const bucket = sponsorOpenBuckets.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      sponsorOpenBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    } else if (bucket.count >= config.sponsorOpenRpm) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      c.header("Retry-After", String(retryAfterSec));
      return c.json(
        {
          error: "SPONSOR_RATE_LIMITED",
          message: "Too many fee-bump sponsorship requests from this IP; retry shortly.",
        },
        429,
      );
    } else {
      bucket.count += 1;
    }

    if (sponsorOpenBuckets.size > 10_000) {
      for (const [k, v] of sponsorOpenBuckets.entries()) {
        if (now >= v.resetAt) sponsorOpenBuckets.delete(k);
      }
    }

    const rawBody = await c.req.json().catch(() => null);
    const parsed = SponsorOpenBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "INVALID_REQUEST", details: parsed.error.flatten() },
        400,
      );
    }

    try {
      validateSponsoredOpenTransaction(parsed.data.txXdr, config);
    } catch (err) {
      if (err instanceof SponsoredOpenValidationError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode);
      }
      return c.json(
        {
          error: "INVALID_SPONSOR_TX",
          message: err instanceof Error ? err.message : "Invalid sponsored open transaction.",
        },
        400,
      );
    }

    sponsorOpenDailyUsage.count += 1;
    try {
      const result = await chain.sponsorOpenChannel(parsed.data.txXdr);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof SponsoredOpenValidationError) {
        return c.json({ error: err.code, message: err.message }, err.statusCode);
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[inferenx-gateway] Fee-bumped Factory::open failed:", msg);
      return c.json(
        {
          error: "SPONSOR_OPEN_FAILED",
          message: "Fee-bumped Factory::open submission failed; verify account balance and retry.",
        },
        502,
      );
    }
  });

  app.post("/v1/channels/register", async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = RegisterChannelBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "INVALID_REQUEST", details: parsed.error.flatten() },
        400,
      );
    }

    const { channelId, commitmentKey } = parsed.data;

    // Fast-path create-once check before RPC
    const existing = await store.getChannel(channelId);
    if (existing) {
      return c.json(
        {
          error: "CHANNEL_ALREADY_REGISTERED",
          message: "Channel is already registered with this gateway.",
        },
        409,
      );
    }

    if (!config.gatewayRecipientPublicKey) {
      return c.json(
        {
          error: "GATEWAY_MISCONFIGURED",
          message: "Gateway recipient public key is not configured.",
        },
        503,
      );
    }

    let onChain: Awaited<ReturnType<typeof chain.getOnChainState>>;
    try {
      onChain = await chain.getOnChainState(channelId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[inferenx-gateway] Channel registration RPC check failed:", msg);
      if (msg.includes("UNTRUSTED_CHANNEL_CONTRACT") || msg.includes("INVALID_CHANNEL_CONTRACT")) {
        return c.json(
          {
            error: "UNTRUSTED_CHANNEL_CONTRACT",
            message: "Channel contract did not pass trusted factory WASM verification.",
          },
          400,
        );
      }
      return c.json(
        {
          error: "RPC_UNAVAILABLE",
          message: "Could not verify channel on-chain via RPC. Please retry.",
        },
        502,
      );
    }

    if (onChain.to !== config.gatewayRecipientPublicKey) {
      return c.json(
        {
          error: "RECIPIENT_MISMATCH",
          expectedRecipient: config.gatewayRecipientPublicKey,
          actualRecipient: onChain.to,
        },
        400,
      );
    }

    // Verify authoritative on-chain CommitmentKey when present
    if (onChain.commitmentKey && onChain.commitmentKey !== commitmentKey) {
      return c.json(
        {
          error: "COMMITMENT_KEY_MISMATCH",
          message: "Submitted commitmentKey does not match the channel's on-chain CommitmentKey.",
        },
        400,
      );
    }
    const authoritativeCommitmentKey = onChain.commitmentKey ?? commitmentKey;

    // Strict SEP-41 asset allowlist match by verified on-chain token contract ID only (fail-closed)
    const assetMeta = config.assets.find((a) => a.contractId === onChain.token);
    if (!assetMeta) {
      return c.json(
        {
          error: "UNSUPPORTED_ASSET",
          details: [`Token contract ${onChain.token} is not in gateway allowlist`],
        },
        400,
      );
    }
    const assetCheck = validateAssetForChannel(assetMeta);
    if (!assetCheck.valid) {
      return c.json(
        { error: "UNSUPPORTED_ASSET", details: assetCheck.errors },
        400,
      );
    }

    if (onChain.depositedUnits > config.maxChannelDepositUnits) {
      return c.json(
        {
          error: "DEPOSIT_EXCEEDS_CAP",
          depositedUnits: onChain.depositedUnits.toString(),
          maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
          notice:
            "Stellar one-way-channel is unaudited; Mainnet/gateway deposit cap is enforced for user safety.",
        },
        400,
      );
    }

    if (onChain.refundWaitingPeriodLedgers < config.minRefundWaitingPeriodLedgers) {
      return c.json(
        {
          error: "REFUND_WAITING_PERIOD_TOO_SHORT",
          actualLedgers: onChain.refundWaitingPeriodLedgers,
          minRequiredLedgers: config.minRefundWaitingPeriodLedgers,
          message: `Channel refund waiting period (${onChain.refundWaitingPeriodLedgers} ledgers) is below gateway minimum (${config.minRefundWaitingPeriodLedgers} ledgers).`,
        },
        400,
      );
    }

    if (onChain.closeEffectiveAtLedger !== null) {
      return c.json(
        {
          error: "CHANNEL_CLOSING",
          closeEffectiveAtLedger: onChain.closeEffectiveAtLedger,
        },
        409,
      );
    }

    const regResult = await store.registerChannelIfAbsent({
      channelId,
      network: config.network,
      token: onChain.token,
      assetCode: assetMeta.code,
      funder: onChain.from,
      recipient: onChain.to,
      commitmentKey: authoritativeCommitmentKey,
      depositedUnits: onChain.depositedUnits.toString(),
      withdrawnUnits: onChain.withdrawnUnits.toString(),
      latestCommittedUnits: onChain.withdrawnUnits.toString(),
      latestSignatureHex: "",
      status: "OPEN",
      refundWaitingPeriodLedgers: onChain.refundWaitingPeriodLedgers,
      closeEffectiveAtLedger: null,
      closeSends: 0,
      billedUnits: "0",
      reservedUnits: "0",
      tokensMetered: 0,
      updatedAt: new Date().toISOString(),
    });

    if (!regResult.ok) {
      return c.json(
        {
          error: "CHANNEL_ALREADY_REGISTERED",
          message: "Channel is already registered with this gateway.",
        },
        409,
      );
    }

    if (parsed.data.openTxHash && chain.verifyOpenTxHash) {
      const txVerified = await chain.verifyOpenTxHash(parsed.data.openTxHash, channelId);
      if (txVerified) {
        const seg = config.network === "mainnet" ? "public" : "testnet";
        await store.appendTx({
          type: "open",
          channelId,
          assetCode: assetMeta.code,
          amountUnits: onChain.depositedUnits.toString(),
          txHash: parsed.data.openTxHash,
          explorerUrl: `https://stellar.expert/explorer/${seg}/tx/${parsed.data.openTxHash}`,
          timestamp: new Date().toISOString(),
        });
      }
    }

    return c.json({ channel: regResult.record }, 201);
  });

  app.get("/v1/channels/:id", async (c) => {
    const channelId = c.req.param("id");
    const parsedId = ContractIdSchema.safeParse(channelId);
    if (!parsedId.success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const stored = await store.getChannel(channelId);
    if (!stored || stored.network !== config.network) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }

    try {
      const onChain = await chain.getOnChainState(channelId);
      const preservedDeposited =
        onChain.depositedUnits > BigInt(stored.depositedUnits || "0")
          ? onChain.depositedUnits.toString()
          : stored.depositedUnits;
      const isDisputedAndDrained =
        onChain.closeEffectiveAtLedger !== null && onChain.balanceUnits === 0n;
      const nextStatus = isDisputedAndDrained
        ? "CLOSED"
        : onChain.closeEffectiveAtLedger !== null
          ? "CLOSING"
          : stored.status;
      const refreshed = await store.updateOnChainSnapshot(channelId, {
        depositedUnits: preservedDeposited,
        withdrawnUnits: onChain.withdrawnUnits.toString(),
        closeEffectiveAtLedger: onChain.closeEffectiveAtLedger,
        status: nextStatus,
      });

      // Immediately claim earned funds if funder initiated close_start() during a short waiting window
      if (
        onChain.closeEffectiveAtLedger !== null &&
        !isDisputedAndDrained &&
        stored.latestSignatureHex &&
        BigInt(stored.latestCommittedUnits) > onChain.withdrawnUnits &&
        BigInt(stored.billedUnits ?? "0") > onChain.withdrawnUnits &&
        config.gatewaySignerSecretKey
      ) {
        const latestCommit = BigInt(stored.latestCommittedUnits);
        const delta = latestCommit - onChain.withdrawnUnits;
        void chain
          .settleChannel(channelId, latestCommit, stored.latestSignatureHex)
          .then((txRes) =>
            store.recordSettle(channelId, latestCommit, {
              type: "settle",
              channelId,
              assetCode: stored.assetCode,
              amountUnits: delta.toString(),
              txHash: txRes.txHash,
              explorerUrl: txRes.explorerUrl,
              timestamp: new Date().toISOString(),
            }),
          )
          .catch(() => {
            // Sweeper will retry if this opportunistic dispute claim races
          });
      }

      return c.json({
        channelId,
        network: stored.network,
        status: refreshed?.status ?? stored.status,
        from: onChain.from,
        to: onChain.to,
        token: onChain.token,
        assetCode: stored.assetCode === "NATIVE" ? "XLM" : stored.assetCode,
        commitmentKey: stored.commitmentKey,
        depositedUnits: preservedDeposited,
        withdrawnUnits: onChain.withdrawnUnits.toString(),
        balanceUnits: onChain.balanceUnits.toString(),
        latestCommittedUnits: stored.latestCommittedUnits,
        latestSignatureHex: stored.latestSignatureHex,
        billedUnits: stored.billedUnits ?? "0",
        refundWaitingPeriodLedgers: onChain.refundWaitingPeriodLedgers,
        closeEffectiveAtLedger: onChain.closeEffectiveAtLedger,
        tokensMetered: stored.tokensMetered,
        updatedAt: refreshed?.updatedAt ?? stored.updatedAt,
      });
    } catch {
      return c.json({
        channelId,
        network: stored.network,
        status: stored.status,
        from: stored.funder,
        to: stored.recipient,
        token: stored.token,
        commitmentKey: stored.commitmentKey,
        depositedUnits: stored.depositedUnits,
        withdrawnUnits: stored.withdrawnUnits,
        balanceUnits: (
          BigInt(stored.depositedUnits) - BigInt(stored.withdrawnUnits)
        ).toString(),
        latestCommittedUnits: stored.latestCommittedUnits,
        latestSignatureHex: stored.latestSignatureHex,
        billedUnits: stored.billedUnits ?? "0",
        refundWaitingPeriodLedgers: stored.refundWaitingPeriodLedgers,
        closeEffectiveAtLedger: stored.closeEffectiveAtLedger,
        tokensMetered: stored.tokensMetered,
        updatedAt: stored.updatedAt,
      });
    }
  });

  /**
   * Out-of-band cumulative commitment endpoint (used during Mode A SSE checkpoints & tests).
   * Enforces Contract prepare_commitment verification, Immediate Dispute Guard, and atomic CAS.
   */
  app.post("/v1/channels/:id/commit", async (c) => {
    const channelId = c.req.param("id");
    const parsedId = ContractIdSchema.safeParse(channelId);
    if (!parsedId.success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const rawBody = await c.req.json().catch(() => null);
    const parsedBody = ChannelCommitRequestSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return c.json(
        { error: "INVALID_COMMITMENT_PAYLOAD", details: parsedBody.error.flatten() },
        400,
      );
    }

    const stored = await store.getChannel(channelId);
    if (!stored || stored.network !== config.network) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }
    if (stored.status !== "OPEN") {
      return c.json({ error: "CHANNEL_NOT_OPEN", status: stored.status }, 409);
    }

    const amount = BigInt(parsedBody.data.cumulativeAmountUnits);
    let verification: Awaited<ReturnType<ChainChannelService["verifyCommitment"]>>;
    try {
      verification = await chain.verifyCommitment(
        channelId,
        stored.commitmentKey,
        amount,
        parsedBody.data.signatureHex,
      );
    } catch (err) {
      return chainUnavailable(c, err);
    }

    if (verification.closeEffectiveAtLedger !== null) {
      await store.updateOnChainSnapshot(channelId, {
        closeEffectiveAtLedger: verification.closeEffectiveAtLedger,
        status: "CLOSING",
      });
      return c.json(
        {
          error: "CHANNEL_CLOSING",
          message: "Voucher rejected: close_start is active on-chain",
          closeEffectiveAtLedger: verification.closeEffectiveAtLedger,
        },
        409,
      );
    }

    if (!verification.valid) {
      return c.json(
        {
          error: "INVALID_SIGNATURE",
          message: "Commitment signature verification failed",
        },
        401,
      );
    }

    let cas = await store.compareAndSwapCommitment(
      channelId,
      amount,
      parsedBody.data.signatureHex,
    );

    // If deposit looks exceeded, refresh on-chain balance in case funder just called top_up()
    // R4-8: Enforce maxChannelDepositUnits cap on top_up() refresh as well
    if (!cas.ok && cas.reason === "EXCEEDS_DEPOSIT") {
      let freshOnChain: Awaited<ReturnType<ChainChannelService["getOnChainState"]>>;
      try {
        freshOnChain = await chain.getOnChainState(channelId);
      } catch (err) {
        return chainUnavailable(c, err);
      }
      if (amount > config.maxChannelDepositUnits) {
        return c.json(
          {
            error: "DEPOSIT_EXCEEDS_CAP",
            maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
            message: "Commitment exceeds gateway maximum channel deposit cap.",
          },
          400,
        );
      }
      const cappedDeposit =
        freshOnChain.depositedUnits > config.maxChannelDepositUnits
          ? config.maxChannelDepositUnits
          : freshOnChain.depositedUnits;
      if (cappedDeposit > BigInt(stored.depositedUnits)) {
        await store.updateOnChainSnapshot(channelId, {
          depositedUnits: cappedDeposit.toString(),
          withdrawnUnits: freshOnChain.withdrawnUnits.toString(),
        });
        cas = await store.compareAndSwapCommitment(
          channelId,
          amount,
          parsedBody.data.signatureHex,
        );
      }
    }

    if (!cas.ok) {
      // Parallel callers can validly race with an equal or slightly lower commitment
      // after another request already raised latestCommittedUnits. Because the signature
      // already verified above, treat this as idempotent success so parallel calls don't fail.
      if (cas.reason === "AMOUNT_NOT_INCREASING") {
        commitNotifier.notify(channelId);
        return c.json({
          ok: true,
          idempotent: true,
          channelId,
          latestCommittedUnits: cas.currentCommittedUnits ?? stored.latestCommittedUnits,
          updatedAt: new Date().toISOString(),
        });
      }

      const statusCode =
        cas.reason === "CHANNEL_NOT_OPEN"
          ? 409
          : cas.reason === "EXCEEDS_DEPOSIT"
            ? 402
            : 400;

      if (cas.reason === "EXCEEDS_DEPOSIT") {
        const currentRec = (await store.getChannel(channelId)) ?? stored;
        const challenge = buildMppChallengeHeader(config, {
          intent: "channel",
          amountUnits: amount - BigInt(currentRec.depositedUnits),
          assetCode: currentRec.assetCode,
          assetContract: currentRec.token,
          description: "Top up Stellar MPP payment channel to continue",
          channelId,
          cumulativeAmountUnits: BigInt(currentRec.latestCommittedUnits),
        });
        c.header("WWW-Authenticate", challenge);
      }

      return c.json(
        {
          error: cas.reason,
          currentCommittedUnits: cas.currentCommittedUnits,
        },
        statusCode,
      );
    }

    commitNotifier.notify(channelId);

    return c.json({
      ok: true,
      channelId,
      latestCommittedUnits: cas.record.latestCommittedUnits,
      updatedAt: cas.record.updatedAt,
    });
  });

  /**
   * Incremental on-chain settlement (`settle`) keeping the channel OPEN.
   * Requires channel proof-of-possession auth or valid operator API key.
   */
  app.post("/v1/channels/:id/settle", async (c) => {
    const channelId = c.req.param("id");
    const parsedId = ContractIdSchema.safeParse(channelId);
    if (!parsedId.success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const stored = await store.getChannel(channelId);
    if (!stored || stored.network !== config.network) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }

    const isOperator = isValidOperatorKey(
      c.req.header("x-inferenx-operator-key"),
      config.operatorApiKey,
    );
    if (!isOperator) {
      const auth = verifyChannelAuthHeaders({
        method: "POST",
        path: `/v1/channels/${channelId}/settle`,
        channelId,
        commitmentPublicKey: stored.commitmentKey,
        timestamp: c.req.header(CHANNEL_AUTH_TIMESTAMP_HEADER),
        signatureHex: c.req.header(CHANNEL_AUTH_SIGNATURE_HEADER),
      });
      if (!auth.valid) {
        return c.json({ error: "UNAUTHORIZED", message: auth.reason }, 401);
      }
    }

    if (stored.status !== "OPEN") {
      return c.json({ error: "CHANNEL_NOT_OPEN", status: stored.status }, 409);
    }

    const latest = BigInt(stored.latestCommittedUnits);
    const withdrawn = BigInt(stored.withdrawnUnits);
    const billed = BigInt(stored.billedUnits ?? "0");
    if (latest <= withdrawn || !stored.latestSignatureHex) {
      return c.json({
        ok: true,
        settled: false,
        message: "No unsettled commitment delta to sweep",
        withdrawnUnits: stored.withdrawnUnits,
      });
    }

    const unsettledDelta = latest - withdrawn;
    if (!isOperator && unsettledDelta < config.autoSettleThresholdUnits) {
      return c.json(
        {
          error: "SETTLE_THRESHOLD_NOT_MET",
          message:
            "Unsettled delta is below the minimum incremental settlement threshold; close the channel to settle smaller balances.",
          unsettledDeltaUnits: unsettledDelta.toString(),
          minSettleUnits: config.autoSettleThresholdUnits.toString(),
        },
        400,
      );
    }
    if (!isOperator && billed <= withdrawn) {
      return c.json(
        {
          error: "NOTHING_BILLED_TO_SETTLE",
          message:
            "No billed usage above withdrawnUnits to settle. Use cooperative close to refund unused pre-committed funds.",
          billedUnits: billed.toString(),
          withdrawnUnits: withdrawn.toString(),
        },
        400,
      );
    }

    const lastSettleAt = settleCooldowns.get(channelId) ?? 0;
    const nowMs = Date.now();
    if (!isOperator && nowMs - lastSettleAt < 30_000) {
      return c.json(
        { error: "SETTLE_COOLDOWN", message: "Please wait before triggering another settle." },
        429,
      );
    }
    settleCooldowns.set(channelId, nowMs);
    if (settleCooldowns.size > 5_000) {
      for (const [k, ts] of settleCooldowns.entries()) {
        if (nowMs - ts >= 30_000) settleCooldowns.delete(k);
      }
    }

    const txRes = await chain.settleChannel(channelId, latest, stored.latestSignatureHex);
    const updated = await store.recordSettle(channelId, latest, {
      type: "settle",
      channelId,
      assetCode: stored.assetCode,
      amountUnits: (latest - withdrawn).toString(),
      txHash: txRes.txHash,
      explorerUrl: txRes.explorerUrl,
      timestamp: new Date().toISOString(),
    });

    return c.json({
      ok: true,
      settled: true,
      channelId,
      settledDeltaUnits: (latest - withdrawn).toString(),
      withdrawnUnits: updated?.withdrawnUnits ?? latest.toString(),
      txHash: txRes.txHash,
      explorerUrl: txRes.explorerUrl,
    });
  });

  /**
   * Crash-safe cooperative close (`closeWithLatestCommitment` pattern).
   * Requires channel proof-of-possession auth or valid operator API key.
   * Atomically validates signed commitment + closeSends BEFORE marking CLOSING.
   */
  app.post("/v1/channels/:id/close", async (c) => {
    const channelId = c.req.param("id");
    const parsedId = ContractIdSchema.safeParse(channelId);
    if (!parsedId.success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const existing = await store.getChannel(channelId);
    if (!existing || existing.network !== config.network) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }

    const rawBody = await c.req.text().catch(() => "");
    let closeBody: {
      finalCommitmentUnits?: string;
      finalCommitmentSignatureHex?: string;
    } = {};
    if (rawBody.trim().length > 0) {
      try {
        const parsedJson = JSON.parse(rawBody) as Record<string, unknown>;
        if (
          typeof parsedJson.finalCommitmentUnits === "string" &&
          typeof parsedJson.finalCommitmentSignatureHex === "string"
        ) {
          closeBody = {
            finalCommitmentUnits: parsedJson.finalCommitmentUnits,
            finalCommitmentSignatureHex: parsedJson.finalCommitmentSignatureHex,
          };
        }
      } catch {
        return c.json({ error: "INVALID_JSON_BODY" }, 400);
      }
    }

    const isOperator = isValidOperatorKey(
      c.req.header("x-inferenx-operator-key"),
      config.operatorApiKey,
    );
    if (!isOperator) {
      const auth = verifyChannelAuthHeaders({
        method: "POST",
        path: `/v1/channels/${channelId}/close`,
        channelId,
        commitmentPublicKey: existing.commitmentKey,
        body: rawBody,
        timestamp: c.req.header(CHANNEL_AUTH_TIMESTAMP_HEADER),
        signatureHex: c.req.header(CHANNEL_AUTH_SIGNATURE_HEADER),
      });
      if (!auth.valid) {
        return c.json({ error: "UNAUTHORIZED", message: auth.reason }, 401);
      }
    }

    let closeAmountOverride: bigint | null = null;
    let closeSigOverride: string | null = null;
    const billedTotal = BigInt(existing.billedUnits ?? "0");
    const withdrawnTotal = BigInt(existing.withdrawnUnits);
    const depositedTotal = BigInt(existing.depositedUnits);
    const minRequiredClose = billedTotal > withdrawnTotal ? billedTotal : withdrawnTotal;

    if (closeBody.finalCommitmentUnits && closeBody.finalCommitmentSignatureHex) {
      if (!/^\d+$/.test(closeBody.finalCommitmentUnits) || !/^[0-9a-f]{128}$/i.test(closeBody.finalCommitmentSignatureHex)) {
        return c.json({ error: "INVALID_FINAL_COMMITMENT_FORMAT" }, 400);
      }
      const requestedFinal = BigInt(closeBody.finalCommitmentUnits);
      if (requestedFinal < minRequiredClose) {
        return c.json(
          {
            error: "FINAL_COMMITMENT_BELOW_BILLED",
            message: `finalCommitmentUnits (${requestedFinal.toString()}) must be >= max(billedUnits=${billedTotal.toString()}, withdrawnUnits=${withdrawnTotal.toString()}).`,
            requiredUnits: minRequiredClose.toString(),
          },
          400,
        );
      }
      if (requestedFinal > depositedTotal) {
        return c.json(
          {
            error: "EXCEEDS_DEPOSIT",
            message: `finalCommitmentUnits (${requestedFinal.toString()}) exceeds channel deposit (${depositedTotal.toString()}).`,
          },
          400,
        );
      }
      let verified: Awaited<ReturnType<ChainChannelService["verifyCommitment"]>>;
      try {
        verified = await chain.verifyCommitment(
          channelId,
          existing.commitmentKey,
          requestedFinal,
          closeBody.finalCommitmentSignatureHex,
        );
      } catch (err) {
        return chainUnavailable(c, err);
      }
      if (!verified.valid) {
        return c.json({ error: "INVALID_FINAL_COMMITMENT_SIGNATURE" }, 400);
      }
      closeAmountOverride = requestedFinal;
      closeSigOverride = closeBody.finalCommitmentSignatureHex;
    } else if (billedTotal > BigInt(existing.latestCommittedUnits)) {
      return c.json(
        {
          error: "UNPAID_BALANCE_REQUIRES_COMMITMENT",
          message: `Billed usage (${billedTotal.toString()} units) exceeds latest signed commitment (${existing.latestCommittedUnits} units). Sign a final commitment for >= ${billedTotal.toString()} units before closing.`,
          requiredUnits: billedTotal.toString(),
          currentCommittedUnits: existing.latestCommittedUnits,
        },
        402,
      );
    }

    const reservedNow = (await store.releaseExpiredReservations(channelId))?.reservedUnits ?? "0";
    if (BigInt(reservedNow) > 0n) {
      return c.json(
        {
          error: "STREAM_IN_FLIGHT",
          message: STREAM_IN_FLIGHT_MESSAGE,
          reservedUnits: reservedNow,
        },
        409,
      );
    }

    const prep = await store.prepareClose(channelId, config.maxCloseSends, Boolean(closeSigOverride));
    if (!prep.ok) {
      if (prep.reason === "CHANNEL_NOT_FOUND") {
        return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
      }
      if (prep.reason === "ALREADY_CLOSED") {
        return c.json({
          ok: true,
          alreadyClosed: true,
          channelId,
          withdrawnUnits: prep.record?.withdrawnUnits ?? existing.withdrawnUnits,
        });
      }
      if (prep.reason === "NO_SIGNED_COMMITMENT" && !closeSigOverride) {
        return c.json(
          {
            error: "NO_SIGNED_COMMITMENT",
            message:
              "Cannot close with zero signed commitments; pass finalCommitmentUnits='0' + finalCommitmentSignatureHex or call close_start/refund.",
          },
          400,
        );
      }
      return c.json(
        { error: "CLOSE_SEND_LIMIT", message: "Channel reached maximum close send attempts." },
        429,
      );
    }

    const snapshot = prep.record;
    const finalAmount = closeAmountOverride ?? BigInt(snapshot.latestCommittedUnits);
    const finalSig = closeSigOverride ?? snapshot.latestSignatureHex;
    let txRes: Awaited<ReturnType<typeof chain.closeChannel>>;
    try {
      txRes = await chain.closeChannel(channelId, finalAmount, finalSig);
    } catch (closeErr) {
      await store.restoreOpen(channelId);
      throw closeErr;
    }

    const closed = await store.recordClose(channelId, finalAmount, {
      type: "close",
      channelId,
      assetCode: snapshot.assetCode,
      amountUnits: finalAmount.toString(),
      txHash: txRes.txHash,
      explorerUrl: txRes.explorerUrl,
      timestamp: new Date().toISOString(),
    });

    return c.json({
      ok: true,
      channelId,
      status: closed?.status ?? "CLOSED",
      finalWithdrawnUnits: closed?.withdrawnUnits ?? finalAmount.toString(),
      txHash: txRes.txHash,
      explorerUrl: txRes.explorerUrl,
    });
  });

  /**
   * OpenAI-compatible chat completions metered per-token over Stellar MPP channels.
   * Requires proof-of-possession auth, atomic budget reservation, and bounded maxTokens.
   */
  app.post("/v1/chat/completions", async (c) => {
    const rawBodyText = await c.req.text();
    let rawBody: unknown = null;
    try {
      rawBody = JSON.parse(rawBodyText);
    } catch {
      rawBody = null;
    }
    const parsed = ChatCompletionsBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "INVALID_REQUEST", details: parsed.error.flatten() },
        400,
      );
    }

    const body = parsed.data;
    const model = await modelCatalog.resolveModel(body.model);
    if (!model) {
      const available = await modelCatalog.listModels();
      return c.json(
        {
          error: "MODEL_NOT_FOUND",
          model: body.model,
          availableModels: available.slice(0, 25).map((m) => m.id),
        },
        404,
      );
    }

    const isFreeModel =
      model.id === "openrouter/free" ||
      model.id.endsWith(":free") ||
      (model.inputPriceUnitsPer1M === 0n && model.outputPriceUnitsPer1M === 0n);
    if (config.network === "testnet" && Boolean(config.openRouterApiKey) && !isFreeModel) {
      return c.json(
        {
          error: "TESTNET_FREE_MODELS_ONLY",
          model: model.id,
          message:
            "Only free OpenRouter models are accepted on Testnet. Switch to Mainnet to access paid models.",
        },
        403,
      );
    }

    const modeHeader = c.req.header("x-mpp-mode")?.toLowerCase();
    const mode: "stream-checkpoint" | "turn-based" =
      modeHeader === "stream-checkpoint" ? "stream-checkpoint" : "turn-based";

    const channelId =
      c.req.header("x-inferenx-channel-id") ?? c.req.header("x-mpp-channel-id") ?? "";

    const effectiveMaxTokens = Math.min(
      body.max_tokens ?? DEFAULT_OUTPUT_TOKENS,
      MAX_OUTPUT_TOKENS,
    );
    const promptTokensEstimate = estimateMessagesPromptTokens(body.messages);
    const initialWindowTokens =
      mode === "stream-checkpoint" && body.stream
        ? Math.min(effectiveMaxTokens, metering.checkpointIntervalTokens)
        : effectiveMaxTokens;

    const initialTurnCostUnits = calculateTokenCostUnits(
      promptTokensEstimate,
      initialWindowTokens,
      model.inputPriceUnitsPer1M,
      model.outputPriceUnitsPer1M,
    );

    if (!channelId) {
      const challenge = buildMppChallengeHeader(config, {
        intent: "channel",
        amountUnits: initialTurnCostUnits,
        assetCode: "USDC",
        assetContract: config.defaultAssetContract,
        description: `Pay-per-token inference for ${model.id}`,
      });
      c.header("WWW-Authenticate", challenge);
      return c.json(
        {
          error: "PAYMENT_REQUIRED",
          mode,
          message: "Provide X-Inferenx-Channel-Id with a funded Stellar MPP one-way channel",
          requiredDeltaUnits: initialTurnCostUnits.toString(),
          factoryContract: config.channelFactoryContract,
          assetContract: config.defaultAssetContract,
          recipient: config.gatewayRecipientPublicKey,
          network: config.network,
        },
        402,
      );
    }

    if (!ContractIdSchema.safeParse(channelId).success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const stored = await store.getChannel(channelId);
    if (!stored || stored.network !== config.network) {
      return c.json(
        {
          error: "CHANNEL_NOT_FOUND",
          message: `Channel ${channelId} is not registered with this gateway. Call POST /v1/channels/register first.`,
        },
        404,
      );
    }

    // Proof-of-possession auth prevents third-party credit theft and body tampering
    const auth = verifyChannelAuthHeaders({
      method: "POST",
      path: "/v1/chat/completions",
      channelId,
      commitmentPublicKey: stored.commitmentKey,
      body: rawBodyText,
      timestamp: c.req.header(CHANNEL_AUTH_TIMESTAMP_HEADER),
      signatureHex: c.req.header(CHANNEL_AUTH_SIGNATURE_HEADER),
    });
    if (!auth.valid) {
      return c.json({ error: "UNAUTHORIZED", message: auth.reason }, 401);
    }

    if (stored.status !== "OPEN" || stored.closeEffectiveAtLedger !== null) {
      return c.json(
        {
          error: "CHANNEL_CLOSING",
          status: stored.status,
          closeEffectiveAtLedger: stored.closeEffectiveAtLedger,
        },
        409,
      );
    }

    let chatUsdPerAsset = 1;
    try {
      const fxQuote = await fxService.getUsdPerAsset(stored.assetCode, config.network);
      chatUsdPerAsset = fxQuote.usdPerAsset;
    } catch (err) {
      if (err instanceof FxRateUnavailableError) {
        return c.json({ error: err.code, message: err.message }, 503);
      }
      return c.json(
        { error: "FX_RATE_STALE", message: "FX rate unavailable for channel asset." },
        503,
      );
    }
    let costLimit: RequestCostLimit | undefined;
    if (body.max_cost_units !== undefined) {
      const planned = RequestCostLimit.plan({
        maxCostUnits: BigInt(body.max_cost_units),
        promptTokensEstimate:
          promptTokensEstimate + (body.tools ? estimateTextTokens(JSON.stringify(body.tools)) : 0),
        requestedMaxTokens: effectiveMaxTokens,
        cost: (promptTokens, completionTokens) =>
          convertUsdUnitsToAssetUnits(
            calculateTokenCostUnits(
              promptTokens,
              completionTokens,
              model.inputPriceUnitsPer1M,
              model.outputPriceUnitsPer1M,
            ),
            chatUsdPerAsset,
          ),
      });
      if (!planned.ok) return c.json(costLimitErrorBody(planned.notice), 400);
      costLimit = planned.limit;
    }
    const maxTokens = costLimit?.maxTokens ?? effectiveMaxTokens;
    const effectiveInitialTurnCostUnits = convertUsdUnitsToAssetUnits(
      maxTokens < initialWindowTokens
        ? calculateTokenCostUnits(
            promptTokensEstimate,
            maxTokens,
            model.inputPriceUnitsPer1M,
            model.outputPriceUnitsPer1M,
          )
        : initialTurnCostUnits,
      chatUsdPerAsset,
    );

    // Atomic budget reservation prevents concurrent TOCTOU overdrafts
    const reservationId = randomUUID();
    const reservation = await store.reserveBudget(
      channelId,
      effectiveInitialTurnCostUnits,
      reservationId,
    );
    if (!reservation.ok) {
      if (reservation.reason === "CHANNEL_NOT_OPEN") {
        return c.json(
          {
            error: "CHANNEL_CLOSING",
            status: reservation.record?.status ?? stored.status,
            closeEffectiveAtLedger:
              reservation.record?.closeEffectiveAtLedger ?? stored.closeEffectiveAtLedger,
          },
          409,
        );
      }
      const cur = reservation.record ?? stored;
      const billedUnits = BigInt(cur.billedUnits ?? "0");
      const reservedUnits = BigInt(cur.reservedUnits ?? "0");
      const committedUnits = BigInt(cur.latestCommittedUnits);
      const requiredCumulativeUnits = billedUnits + reservedUnits + effectiveInitialTurnCostUnits;
      const shortfall =
        requiredCumulativeUnits > committedUnits ? requiredCumulativeUnits - committedUnits : 0n;

      const challenge = buildMppChallengeHeader(config, {
        intent: "channel",
        amountUnits: shortfall,
        assetCode: cur.assetCode,
        assetContract: cur.token,
        description: `Authorize ${model.id} inference on channel ${channelId}`,
        channelId,
        cumulativeAmountUnits: requiredCumulativeUnits,
      });
      c.header("WWW-Authenticate", challenge);
      return c.json(
        {
          error: "PAYMENT_REQUIRED",
          mode,
          channelId,
          currentCommittedUnits: committedUnits.toString(),
          currentCommittedSignatureHex: cur.latestSignatureHex,
          billedUnits: billedUnits.toString(),
          requiredCumulativeUnits: requiredCumulativeUnits.toString(),
          requiredDeltaUnits: shortfall.toString(),
          depositedUnits: cur.depositedUnits,
        },
        402,
      );
    }

    const upstreamReq = {
      model: model.id,
      messages: body.messages,
      maxTokens,
      temperature: body.temperature,
      ...(body.tools ? { tools: body.tools } : {}),
      ...(body.tool_choice !== undefined ? { toolChoice: body.tool_choice } : {}),
      ...(body.response_format !== undefined ? { responseFormat: body.response_format } : {}),
    };

    if (body.stream) {
      const stream = createMeteredSseStream({
        channelId,
        model,
        request: upstreamReq,
        mode,
        promptTokensEstimate,
        reservedUnits: effectiveInitialTurnCostUnits,
        usdPerAsset: chatUsdPerAsset,
        store,
        upstream,
        commitNotifier,
        receiptSigner,
        metering,
        reservationId,
        drain: deps.drain,
        costLimit,
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Inferenx-Channel-Id": channelId,
          "X-MPP-Mode": mode,
        },
      });
    }

    const result = await runNonStreamingCompletion({
      channelId,
      model,
      request: upstreamReq,
      promptTokensEstimate,
      reservedUnits: effectiveInitialTurnCostUnits,
      usdPerAsset: chatUsdPerAsset,
      store,
      upstream,
      receiptSigner,
      reservationId,
      drain: deps.drain,
      costLimit,
    });

    c.header("X-Inferenx-Channel-Id", channelId);
    c.header("X-Inferenx-Receipt", JSON.stringify(result.receipt));
    return c.json(result.body, 200);
  });

  app.post("/v1/images/generations", async (c) => {
    const rawBodyText = await c.req.text();
    let rawBody: unknown = null;
    try {
      rawBody = JSON.parse(rawBodyText);
    } catch {
      rawBody = null;
    }
    const parsed = ImageGenerationRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "INVALID_REQUEST", details: parsed.error.flatten() },
        400,
      );
    }

    const body = parsed.data;
    const model = resolveImageModel(body.model, config.network);
    if (!model) {
      const available = listImageModelsForNetwork(config.network, config.priceMarkupBps);
      return c.json(
        {
          error: "IMAGE_MODEL_NOT_FOUND",
          model: body.model,
          availableModels: available.map((m) => m.id),
        },
        404,
      );
    }

    if (config.network === "testnet" && Boolean(config.openRouterApiKey) && !model.free) {
      return c.json(
        {
          error: "TESTNET_FREE_MODELS_ONLY",
          model: model.id,
          message:
            "Only free image models (inferenx/pixel-canvas:free) are accepted on Testnet. Switch to Mainnet for paid OpenRouter image models.",
        },
        403,
      );
    }

    const imageCount = body.n ?? 1;
    const unitPrice = effectiveImagePriceUnits(model, config.priceMarkupBps);
    const estimatedCostUnits = calculateImageCostUnits(imageCount, unitPrice);

    const channelId =
      c.req.header("x-inferenx-channel-id") ?? c.req.header("x-mpp-channel-id") ?? "";

    if (!channelId) {
      const challenge = buildMppChallengeHeader(config, {
        intent: "channel",
        amountUnits: estimatedCostUnits,
        assetCode: config.assets[0]?.code ?? "USDC",
        assetContract: config.defaultAssetContract,
        description: `Pay-per-image generation for ${model.id}`,
      });
      c.header("WWW-Authenticate", challenge);
      return c.json(
        {
          error: "PAYMENT_REQUIRED",
          mode: "turn-based",
          message: "Provide X-Inferenx-Channel-Id with a funded Stellar MPP one-way channel",
          requiredDeltaUnits: estimatedCostUnits.toString(),
          factoryContract: config.channelFactoryContract,
          assetContract: config.defaultAssetContract,
          recipient: config.gatewayRecipientPublicKey,
          network: config.network,
        },
        402,
      );
    }

    if (!ContractIdSchema.safeParse(channelId).success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const stored = await store.getChannel(channelId);
    if (!stored || stored.network !== config.network) {
      return c.json(
        {
          error: "CHANNEL_NOT_FOUND",
          message: `Channel ${channelId} is not registered with this gateway. Call POST /v1/channels/register first.`,
        },
        404,
      );
    }

    const auth = verifyChannelAuthHeaders({
      method: "POST",
      path: "/v1/images/generations",
      channelId,
      commitmentPublicKey: stored.commitmentKey,
      body: rawBodyText,
      timestamp: c.req.header(CHANNEL_AUTH_TIMESTAMP_HEADER),
      signatureHex: c.req.header(CHANNEL_AUTH_SIGNATURE_HEADER),
    });
    if (!auth.valid) {
      return c.json({ error: "UNAUTHORIZED", message: auth.reason }, 401);
    }

    if (stored.status !== "OPEN" || stored.closeEffectiveAtLedger !== null) {
      return c.json(
        {
          error: "CHANNEL_CLOSING",
          status: stored.status,
          closeEffectiveAtLedger: stored.closeEffectiveAtLedger,
        },
        409,
      );
    }

    let imgUsdPerAsset = 1;
    try {
      const fxQuote = await fxService.getUsdPerAsset(stored.assetCode, config.network);
      imgUsdPerAsset = fxQuote.usdPerAsset;
    } catch (err) {
      if (err instanceof FxRateUnavailableError) {
        return c.json({ error: err.code, message: err.message }, 503);
      }
      return c.json(
        { error: "FX_RATE_STALE", message: "FX rate unavailable for channel asset." },
        503,
      );
    }
    const effectiveEstimatedCostUnits = convertUsdUnitsToAssetUnits(
      estimatedCostUnits,
      imgUsdPerAsset,
    );
    if (body.max_cost_units !== undefined) {
      const notice = imageCostLimitNotice(
        BigInt(body.max_cost_units),
        effectiveEstimatedCostUnits,
        imageCount,
      );
      if (notice) return c.json(costLimitErrorBody(notice), 400);
    }

    const reservationId = randomUUID();
    const reservation = await store.reserveBudget(
      channelId,
      effectiveEstimatedCostUnits,
      reservationId,
    );
    if (!reservation.ok) {
      if (reservation.reason === "CHANNEL_NOT_OPEN") {
        return c.json(
          {
            error: "CHANNEL_CLOSING",
            status: reservation.record?.status ?? stored.status,
            closeEffectiveAtLedger:
              reservation.record?.closeEffectiveAtLedger ?? stored.closeEffectiveAtLedger,
          },
          409,
        );
      }
      const cur = reservation.record ?? stored;
      const billedUnits = BigInt(cur.billedUnits ?? "0");
      const reservedUnits = BigInt(cur.reservedUnits ?? "0");
      const committedUnits = BigInt(cur.latestCommittedUnits);
      const requiredCumulativeUnits = billedUnits + reservedUnits + effectiveEstimatedCostUnits;
      const shortfall =
        requiredCumulativeUnits > committedUnits ? requiredCumulativeUnits - committedUnits : 0n;

      const challenge = buildMppChallengeHeader(config, {
        intent: "channel",
        amountUnits: shortfall,
        assetCode: cur.assetCode,
        assetContract: cur.token,
        description: `Authorize ${model.id} image generation on channel ${channelId}`,
        channelId,
        cumulativeAmountUnits: requiredCumulativeUnits,
      });
      c.header("WWW-Authenticate", challenge);
      return c.json(
        {
          error: "PAYMENT_REQUIRED",
          mode: "turn-based",
          channelId,
          currentCommittedUnits: committedUnits.toString(),
          currentCommittedSignatureHex: cur.latestSignatureHex,
          billedUnits: billedUnits.toString(),
          requiredCumulativeUnits: requiredCumulativeUnits.toString(),
          requiredDeltaUnits: shortfall.toString(),
          depositedUnits: cur.depositedUnits,
        },
        402,
      );
    }

    const requestId = `img_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    let reconciled = false;
    const inFlight = deps.drain?.begin();
    const stopRenewing = keepReservationAlive(store, channelId, reservationId);

    try {
      const generated = await imageGenerator(body, model);
      const actualCostUsdUnits = reconcileImageCostUnits(
        estimatedCostUnits,
        generated.actualCostUsd,
        model.free ? 0n : config.priceMarkupBps,
      );
      const actualCostUnits = convertUsdUnitsToAssetUnits(actualCostUsdUnits, imgUsdPerAsset);

      const promptUnits = Math.max(1, Math.ceil(body.prompt.length / 4));
      const updated = await store.reconcileBudget(
        channelId,
        effectiveEstimatedCostUnits,
        actualCostUnits,
        promptUnits,
        generated.data.length,
        reservationId,
      );
      reconciled = true;

      const receipt = signReceipt(
        {
          requestId,
          channelId,
          model: model.id,
          promptTokens: promptUnits,
          completionTokens: generated.data.length,
          costUnits: actualCostUnits.toString(),
          cumulativeCommittedUnits: updated?.latestCommittedUnits ?? stored.latestCommittedUnits,
          timestamp: new Date().toISOString(),
        },
        receiptSigner,
      );

      c.header("X-Inferenx-Channel-Id", channelId);
      c.header("X-Inferenx-Receipt", JSON.stringify(receipt));
      return c.json(
        {
          id: requestId,
          object: "image.generation",
          created: Math.floor(Date.now() / 1000),
          model: model.id,
          provider: generated.providerName ?? model.provider,
          data: generated.data,
          usage: {
            images: generated.data.length,
            cost_units: actualCostUnits.toString(),
            cost_usd: formatBaseUnitsToDecimal(actualCostUsdUnits),
            modality: "image",
          },
          inferenx_receipt: receipt,
        },
        200,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[inferenx-gateway] Image generation failed:", msg);
      return c.json(
        {
          error: "IMAGE_GENERATION_FAILED",
          message: "Upstream image generation failed; please retry or select another model.",
        },
        502,
      );
    } finally {
      if (!reconciled && effectiveEstimatedCostUnits > 0n) {
        await store
          .reconcileBudget(channelId, effectiveEstimatedCostUnits, 0n, 0, 0, reservationId)
          .catch(() => {});
      }
      stopRenewing();
      inFlight?.end();
    }
  });

  app.get("/v1/stats", async (c) => {
    const fromParam = c.req.query("from")?.trim();
    const channelIdParam = c.req.query("channelId")?.trim();
    const explorerSegment = config.network === "mainnet" ? "public" : "testnet";

    const formatTx = (tx: {
      type: "open" | "top_up" | "settle" | "close" | "dispute";
      channelId: string;
      assetCode: string;
      amountUnits: string;
      txHash: string;
      explorerUrl: string;
      timestamp: string;
    }) => ({
      ...tx,
      channelId: maskChannelId(tx.channelId),
      explorerUrl:
        tx.explorerUrl && !tx.explorerUrl.includes("explorer.inferenx.dev")
          ? tx.explorerUrl
          : `https://stellar.expert/explorer/${explorerSegment}/tx/${tx.txHash}`,
    });

    if (fromParam || channelIdParam) {
      if (fromParam && !StellarAddressSchema.safeParse(fromParam).success) {
        return c.json({ error: "INVALID_FUNDER_ADDRESS", message: "Query parameter 'from' must be a valid Stellar G... or C... address." }, 400);
      }
      if (channelIdParam && !ContractIdSchema.safeParse(channelIdParam).success) {
        return c.json({ error: "INVALID_CHANNEL_ID", message: "Query parameter 'channelId' must be a valid Soroban C... contract ID." }, 400);
      }
      const [channels, allRecentTxs] = await Promise.all([
        store.listChannels(),
        store.getRecentTxs(200),
      ]);
      const ownedChannels = channels.filter(
        (ch) =>
          (fromParam ? ch.funder === fromParam : true) &&
          (channelIdParam ? ch.channelId === channelIdParam : true),
      );
      const ownedIds = new Set(ownedChannels.map((ch) => ch.channelId));
      const settledByAsset: Record<string, bigint> = {};
      let totalTokensMetered = 0;
      for (const ch of ownedChannels) {
        totalTokensMetered += ch.tokensMetered || 0;
        const withdrawn = BigInt(ch.withdrawnUnits || "0");
        if (withdrawn > 0n) {
          settledByAsset[ch.assetCode] = (settledByAsset[ch.assetCode] ?? 0n) + withdrawn;
        }
      }
      const totalSettledUnitsByAsset: Record<string, string> = {};
      for (const [asset, units] of Object.entries(settledByAsset)) {
        totalSettledUnitsByAsset[asset] = units.toString();
      }
      const scopedTxs = allRecentTxs
        .filter((tx) => ownedIds.has(tx.channelId))
        .slice(0, 100);
      return c.json({
        scope: "account" as const,
        network: config.network,
        totalChannels: ownedChannels.length,
        activeChannels: ownedChannels.filter((ch) => ch.status === "OPEN").length,
        totalRequests: 0,
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        totalTokensMetered,
        totalSettledUnitsByAsset,
        recentTxs: scopedTxs.map(formatTx),
      });
    }

    const [stats, recentTxs] = await Promise.all([
      store.getStats(config.network),
      store.getRecentTxs(100),
    ]);
    return c.json({
      scope: "global" as const,
      ...stats,
      recentTxs: recentTxs.map(formatTx),
    });
  });

  registerMcpHttpRoutes(app, {
    config,
    store,
    chain,
    upstream,
    modelCatalog,
    receiptSigner,
    fxService,
    drain: deps.drain,
  });

  return app;
}
