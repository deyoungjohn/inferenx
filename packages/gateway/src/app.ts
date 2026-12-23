import {
  ChannelCommitRequestSchema,
  ContractIdSchema,
  AccountPublicKeySchema,
  calculateTokenCostUnits,
  validateAssetForChannel,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { GatewayConfig } from "./config.js";
import { buildAgentCard, renderLlmsTxt } from "./discovery.js";
import { registerMcpHttpRoutes } from "./mcp-http.js";
import { DEFAULT_MODELS, ModelCatalog, serializeModelPricing } from "./models.js";
import { buildMppChallengeHeader } from "./mpp.js";
import {
  CommitNotifier,
  DEFAULT_METERING_OPTIONS,
  createMeteredSseStream,
  runNonStreamingCompletion,
  type MeteringOptions,
} from "./sse-meter.js";
import type { ChainChannelService } from "./chain-channel.js";
import type { ChannelStore } from "./store.js";
import {
  createUpstreamProvider,
  estimateMessagesPromptTokens,
  type UpstreamProvider,
} from "./upstream.js";

export interface GatewayDependencies {
  config: GatewayConfig;
  store: ChannelStore;
  chain: ChainChannelService;
  upstream?: UpstreamProvider;
  metering?: Partial<MeteringOptions>;
  receiptSigner?: Keypair;
  modelCatalog?: ModelCatalog;
}

const ChatCompletionsBodySchema = z.object({
  model: z.string().min(1),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant", "tool"]),
        content: z.string(),
      }),
    )
    .min(1),
  stream: z.boolean().optional().default(false),
  max_tokens: z.number().int().positive().max(32_768).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const RegisterChannelBodySchema = z.object({
  channelId: ContractIdSchema,
  commitmentKey: AccountPublicKeySchema,
  assetCode: z.string().min(1).default("USDC"),
});

export function createGatewayApp(deps: GatewayDependencies): Hono {
  const { config, store, chain } = deps;
  const upstream = deps.upstream ?? createUpstreamProvider(config);
  const metering: MeteringOptions = {
    ...DEFAULT_METERING_OPTIONS,
    ...deps.metering,
  };
  const receiptSigner =
    deps.receiptSigner ??
    (config.gatewaySignerSecretKey
      ? Keypair.fromSecret(config.gatewaySignerSecretKey)
      : Keypair.random());
  const modelCatalog =
    deps.modelCatalog ??
    new ModelCatalog({
      enableLiveOpenRouter: config.upstreamProvider === "openrouter",
    });
  const commitNotifier = new CommitNotifier();
  const app = new Hono();
  app.use(
    "*",
    cors({
      origin: "*",
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "X-MPP-Channel",
        "X-MPP-Channel-Id",
        "X-MPP-Mode",
        "X-Inferenx-Channel-Id",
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
  const startedAt = Date.now();

  app.get("/health", (c) => {
    return c.json({
      status: "ok",
      service: "inferenx-gateway",
      protocol: "One-Way Channel Protocol",
      network: config.network,
      channelFactoryContract: config.channelFactoryContract,
      defaultAssetContract: config.defaultAssetContract,
      gatewayRecipientPublicKey: config.gatewayRecipientPublicKey,
      experimentalUnauditedContract: true,
      maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.get("/llms.txt", async (c) => {
    const models = await modelCatalog.listModels();
    const origin = new URL(c.req.url).origin;
    return c.text(renderLlmsTxt(config, models, origin), 200, {
      "Content-Type": "text/plain; charset=utf-8",
    });
  });

  app.get("/.well-known/agent.json", async (c) => {
    const models = await modelCatalog.listModels();
    const origin = new URL(c.req.url).origin;
    return c.json(buildAgentCard(config, models, origin));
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
   * Registers an already-deployed on-chain `one-way-channel` with the gateway.
   * Verifies on-chain recipient, asset allowlist, dispute status, and Mainnet deposit cap.
   */
  app.post("/v1/channels/register", async (c) => {
    const rawBody = await c.req.json().catch(() => null);
    const parsed = RegisterChannelBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        { error: "INVALID_REQUEST", details: parsed.error.flatten() },
        400,
      );
    }

    const { channelId, commitmentKey, assetCode } = parsed.data;
    let onChain: Awaited<ReturnType<typeof chain.getOnChainState>>;
    try {
      onChain = await chain.getOnChainState(channelId);
    } catch (err) {
      return c.json(
        {
          error: "RPC_UNAVAILABLE",
          message:
            err instanceof Error
              ? `Could not verify channel on-chain via RPC: ${err.message}`
              : "Could not verify channel on-chain via RPC. Please retry.",
        },
        502,
      );
    }

    if (
      config.gatewayRecipientPublicKey &&
      onChain.to !== config.gatewayRecipientPublicKey
    ) {
      return c.json(
        {
          error: "RECIPIENT_MISMATCH",
          expectedRecipient: config.gatewayRecipientPublicKey,
          actualRecipient: onChain.to,
        },
        400,
      );
    }

    const assetMeta = config.assets.find(
      (a) => a.contractId === onChain.token || a.code === assetCode,
    );
    if (assetMeta) {
      const check = validateAssetForChannel(assetMeta);
      if (!check.valid) {
        return c.json(
          { error: "UNSUPPORTED_ASSET", details: check.errors },
          400,
        );
      }
    } else if (config.assets.length > 0) {
      return c.json(
        {
          error: "UNSUPPORTED_ASSET",
          details: [`Token contract ${onChain.token} is not in gateway allowlist`],
        },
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
            "L1 one-way-channel is unaudited; Mainnet/gateway deposit cap is enforced for user safety.",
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

    const record = await store.registerChannel({
      channelId,
      network: config.network,
      token: onChain.token,
      assetCode: assetMeta?.code ?? assetCode,
      funder: onChain.from,
      recipient: onChain.to,
      commitmentKey,
      depositedUnits: onChain.depositedUnits.toString(),
      withdrawnUnits: onChain.withdrawnUnits.toString(),
      latestCommittedUnits: onChain.withdrawnUnits.toString(),
      latestSignatureHex: "",
      status: "OPEN",
      refundWaitingPeriodLedgers: onChain.refundWaitingPeriodLedgers,
      closeEffectiveAtLedger: null,
      closeSends: 0,
      tokensMetered: 0,
      updatedAt: new Date().toISOString(),
    });

    return c.json({ channel: record }, 201);
  });

  app.get("/v1/channels/:id", async (c) => {
    const channelId = c.req.param("id");
    const parsedId = ContractIdSchema.safeParse(channelId);
    if (!parsedId.success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const stored = await store.getChannel(channelId);
    if (!stored) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }

    try {
      const onChain = await chain.getOnChainState(channelId);
      const refreshed = await store.updateOnChainSnapshot(channelId, {
        depositedUnits: onChain.depositedUnits.toString(),
        withdrawnUnits: onChain.withdrawnUnits.toString(),
        closeEffectiveAtLedger: onChain.closeEffectiveAtLedger,
      });

      return c.json({
        channelId,
        network: stored.network,
        status: refreshed?.status ?? stored.status,
        from: onChain.from,
        to: onChain.to,
        token: onChain.token,
        commitmentKey: stored.commitmentKey,
        depositedUnits: onChain.depositedUnits.toString(),
        withdrawnUnits: onChain.withdrawnUnits.toString(),
        balanceUnits: onChain.balanceUnits.toString(),
        latestCommittedUnits: stored.latestCommittedUnits,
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
    if (!stored) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }
    if (stored.status !== "OPEN") {
      return c.json({ error: "CHANNEL_NOT_OPEN", status: stored.status }, 409);
    }

    const amount = BigInt(parsedBody.data.cumulativeAmountUnits);
    const verification = await chain.verifyCommitment(
      channelId,
      stored.commitmentKey,
      amount,
      parsedBody.data.signatureHex,
    );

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
          message: verification.reason ?? "Commitment signature verification failed",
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
    if (!cas.ok && cas.reason === "EXCEEDS_DEPOSIT") {
      const freshOnChain = await chain.getOnChainState(channelId);
      if (freshOnChain.depositedUnits > BigInt(stored.depositedUnits)) {
        await store.updateOnChainSnapshot(channelId, {
          depositedUnits: freshOnChain.depositedUnits.toString(),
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
          description: "Top up L1 MPP payment channel to continue",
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
   */
  app.post("/v1/channels/:id/settle", async (c) => {
    const channelId = c.req.param("id");
    const stored = await store.getChannel(channelId);
    if (!stored) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }
    if (stored.status !== "OPEN") {
      return c.json({ error: "CHANNEL_NOT_OPEN", status: stored.status }, 409);
    }

    const latest = BigInt(stored.latestCommittedUnits);
    const withdrawn = BigInt(stored.withdrawnUnits);
    if (latest <= withdrawn || !stored.latestSignatureHex) {
      return c.json({
        ok: true,
        settled: false,
        message: "No unsettled commitment delta to sweep",
        withdrawnUnits: stored.withdrawnUnits,
      });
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
   * Atomically marks CLOSING, enforces maxCloseSends, settles earned funds, and refunds funder.
   */
  app.post("/v1/channels/:id/close", async (c) => {
    const channelId = c.req.param("id");
    const snapshot = await store.markClosing(channelId);
    if (!snapshot) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }
    if (snapshot.status === "CLOSED") {
      return c.json({
        ok: true,
        alreadyClosed: true,
        channelId,
        withdrawnUnits: snapshot.withdrawnUnits,
      });
    }

    if (!snapshot.latestSignatureHex) {
      return c.json(
        {
          error: "NO_SIGNED_COMMITMENT",
          message: "Cannot close with zero signed commitments; funder may call close_start/refund.",
        },
        400,
      );
    }

    await store.incrementCloseSends(channelId, config.maxCloseSends);
    const finalAmount = BigInt(snapshot.latestCommittedUnits);
    const txRes = await chain.closeChannel(
      channelId,
      finalAmount,
      snapshot.latestSignatureHex,
    );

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
   * OpenAI-compatible chat completions metered per-token over L1 MPP channels.
   * Supports:
   *  - Mode A (`X-MPP-Mode: stream-checkpoint` + `stream: true`): mid-stream `mpp_checkpoint` SSE
   *    events with out-of-band `/v1/channels/:id/commit`, grace-window abort, and signed `mpp_receipt`.
   *  - Mode B (default): turn-based HTTP 402 pre-authorization with automatic roll-forward credit.
   */
  app.post("/v1/chat/completions", async (c) => {
    const rawBody = await c.req.json().catch(() => null);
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

    const promptTokensEstimate = estimateMessagesPromptTokens(body.messages);
    const initialWindowTokens =
      mode === "stream-checkpoint" && body.stream
        ? Math.min(body.max_tokens ?? metering.checkpointIntervalTokens, metering.checkpointIntervalTokens)
        : (body.max_tokens ?? 512);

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
          message: "Provide X-Inferenx-Channel-Id with a funded L1 MPP one-way channel",
          requiredDeltaUnits: initialTurnCostUnits.toString(),
          factoryContract: config.channelFactoryContract,
          assetContract: config.defaultAssetContract,
          recipient: config.gatewayRecipientPublicKey,
          network: config.network,
        },
        402,
      );
    }

    const stored = await store.getChannel(channelId);
    if (!stored) {
      return c.json(
        {
          error: "CHANNEL_NOT_FOUND",
          message: `Channel ${channelId} is not registered with this gateway. Call POST /v1/channels/register first.`,
        },
        404,
      );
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

    const billedUnits = BigInt(stored.billedUnits ?? "0");
    const committedUnits = BigInt(stored.latestCommittedUnits);
    const requiredCumulativeUnits = billedUnits + initialTurnCostUnits;

    if (committedUnits < requiredCumulativeUnits) {
      const shortfall = requiredCumulativeUnits - committedUnits;
      const challenge = buildMppChallengeHeader(config, {
        intent: "channel",
        amountUnits: shortfall,
        assetCode: stored.assetCode,
        assetContract: stored.token,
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
          billedUnits: billedUnits.toString(),
          requiredCumulativeUnits: requiredCumulativeUnits.toString(),
          requiredDeltaUnits: shortfall.toString(),
          depositedUnits: stored.depositedUnits,
        },
        402,
      );
    }

    const upstreamReq = {
      model: model.id,
      messages: body.messages,
      maxTokens: body.max_tokens,
      temperature: body.temperature,
    };

    if (body.stream) {
      const stream = createMeteredSseStream({
        channelId,
        model,
        request: upstreamReq,
        mode,
        promptTokensEstimate,
        store,
        upstream,
        commitNotifier,
        receiptSigner,
        metering,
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
      store,
      upstream,
      receiptSigner,
    });

    c.header("X-Inferenx-Channel-Id", channelId);
    c.header("X-Inferenx-Receipt", JSON.stringify(result.receipt));
    return c.json(result.body, 200);
  });

  app.get("/v1/stats", async (c) => {
    const [stats, recentTxs] = await Promise.all([
      store.getStats(config.network),
      store.getRecentTxs(25),
    ]);
    return c.json({
      ...stats,
      recentTxs,
    });
  });

  registerMcpHttpRoutes(app, {
    config,
    store,
    chain,
    upstream,
    modelCatalog,
    receiptSigner,
  });

  return app;
}
