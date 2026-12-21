import {
  ChannelCommitRequestSchema,
  StellarContractIdSchema,
  StellarPublicKeySchema,
  validateAssetForChannel,
} from "@inferenx/shared";
import { Hono } from "hono";
import { z } from "zod";
import type { GatewayConfig } from "./config.js";
import { DEFAULT_MODELS, serializeModelPricing } from "./models.js";
import { buildMppChallengeHeader } from "./mpp.js";
import type { StellarChannelService } from "./stellar-channel.js";
import type { ChannelStore } from "./store.js";

export interface GatewayDependencies {
  config: GatewayConfig;
  store: ChannelStore;
  stellar: StellarChannelService;
}

const RegisterChannelBodySchema = z.object({
  channelId: StellarContractIdSchema,
  commitmentKey: StellarPublicKeySchema,
  assetCode: z.string().min(1).default("USDC"),
});

export function createGatewayApp(deps: GatewayDependencies): Hono {
  const { config, store, stellar } = deps;
  const app = new Hono();
  const startedAt = Date.now();

  app.get("/health", (c) => {
    return c.json({
      status: "ok",
      service: "inferenx-gateway",
      protocol: "Stellar Protocol 30 (Bell)",
      network: config.network,
      channelFactoryContract: config.channelFactoryContract,
      defaultAssetContract: config.defaultAssetContract,
      experimentalUnauditedContract: true,
      maxChannelDepositStroops: config.maxChannelDepositStroops.toString(),
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.get("/v1/models", (c) => {
    return c.json({
      object: "list",
      network: config.network,
      asset: "USDC",
      data: DEFAULT_MODELS.map(serializeModelPricing),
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
    const onChain = await stellar.getOnChainState(channelId);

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

    if (onChain.depositedStroops > config.maxChannelDepositStroops) {
      return c.json(
        {
          error: "DEPOSIT_EXCEEDS_CAP",
          depositedStroops: onChain.depositedStroops.toString(),
          maxChannelDepositStroops: config.maxChannelDepositStroops.toString(),
          notice:
            "Stellar one-way-channel is unaudited; Mainnet/gateway deposit cap is enforced for user safety.",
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
      depositedStroops: onChain.depositedStroops.toString(),
      withdrawnStroops: onChain.withdrawnStroops.toString(),
      latestCommittedStroops: onChain.withdrawnStroops.toString(),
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
    const parsedId = StellarContractIdSchema.safeParse(channelId);
    if (!parsedId.success) {
      return c.json({ error: "INVALID_CHANNEL_ID" }, 400);
    }

    const stored = await store.getChannel(channelId);
    if (!stored) {
      return c.json({ error: "CHANNEL_NOT_FOUND" }, 404);
    }

    try {
      const onChain = await stellar.getOnChainState(channelId);
      const refreshed = await store.updateOnChainSnapshot(channelId, {
        depositedStroops: onChain.depositedStroops.toString(),
        withdrawnStroops: onChain.withdrawnStroops.toString(),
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
        depositedStroops: onChain.depositedStroops.toString(),
        withdrawnStroops: onChain.withdrawnStroops.toString(),
        balanceStroops: onChain.balanceStroops.toString(),
        latestCommittedStroops: stored.latestCommittedStroops,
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
        depositedStroops: stored.depositedStroops,
        withdrawnStroops: stored.withdrawnStroops,
        balanceStroops: (
          BigInt(stored.depositedStroops) - BigInt(stored.withdrawnStroops)
        ).toString(),
        latestCommittedStroops: stored.latestCommittedStroops,
        refundWaitingPeriodLedgers: stored.refundWaitingPeriodLedgers,
        closeEffectiveAtLedger: stored.closeEffectiveAtLedger,
        tokensMetered: stored.tokensMetered,
        updatedAt: stored.updatedAt,
      });
    }
  });

  /**
   * Out-of-band cumulative commitment endpoint (used during Mode A SSE checkpoints & tests).
   * Enforces Soroban prepare_commitment verification, Immediate Dispute Guard, and atomic CAS.
   */
  app.post("/v1/channels/:id/commit", async (c) => {
    const channelId = c.req.param("id");
    const parsedId = StellarContractIdSchema.safeParse(channelId);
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

    const amount = BigInt(parsedBody.data.cumulativeAmountStroops);
    const verification = await stellar.verifyCommitment(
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

    const cas = await store.compareAndSwapCommitment(
      channelId,
      amount,
      parsedBody.data.signatureHex,
    );

    if (!cas.ok) {
      const statusCode =
        cas.reason === "CHANNEL_NOT_OPEN"
          ? 409
          : cas.reason === "EXCEEDS_DEPOSIT"
            ? 402
            : 400;

      if (cas.reason === "EXCEEDS_DEPOSIT") {
        const challenge = buildMppChallengeHeader(config, {
          intent: "channel",
          amountStroops: amount - BigInt(stored.depositedStroops),
          assetCode: stored.assetCode,
          assetContract: stored.token,
          description: "Top up Stellar MPP payment channel to continue",
          channelId,
          cumulativeAmountStroops: BigInt(stored.latestCommittedStroops),
        });
        c.header("WWW-Authenticate", challenge);
      }

      return c.json(
        {
          error: cas.reason,
          currentCommittedStroops: cas.currentCommittedStroops,
        },
        statusCode,
      );
    }

    return c.json({
      ok: true,
      channelId,
      latestCommittedStroops: cas.record.latestCommittedStroops,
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

    const latest = BigInt(stored.latestCommittedStroops);
    const withdrawn = BigInt(stored.withdrawnStroops);
    if (latest <= withdrawn || !stored.latestSignatureHex) {
      return c.json({
        ok: true,
        settled: false,
        message: "No unsettled commitment delta to sweep",
        withdrawnStroops: stored.withdrawnStroops,
      });
    }

    const txRes = await stellar.settleChannel(channelId, latest, stored.latestSignatureHex);
    const updated = await store.recordSettle(channelId, latest, {
      type: "settle",
      channelId,
      assetCode: stored.assetCode,
      amountStroops: (latest - withdrawn).toString(),
      txHash: txRes.txHash,
      explorerUrl: txRes.explorerUrl,
      timestamp: new Date().toISOString(),
    });

    return c.json({
      ok: true,
      settled: true,
      channelId,
      settledDeltaStroops: (latest - withdrawn).toString(),
      withdrawnStroops: updated?.withdrawnStroops ?? latest.toString(),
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
        withdrawnStroops: snapshot.withdrawnStroops,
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
    const finalAmount = BigInt(snapshot.latestCommittedStroops);
    const txRes = await stellar.closeChannel(
      channelId,
      finalAmount,
      snapshot.latestSignatureHex,
    );

    const closed = await store.recordClose(channelId, finalAmount, {
      type: "close",
      channelId,
      assetCode: snapshot.assetCode,
      amountStroops: finalAmount.toString(),
      txHash: txRes.txHash,
      explorerUrl: txRes.explorerUrl,
      timestamp: new Date().toISOString(),
    });

    return c.json({
      ok: true,
      channelId,
      status: closed?.status ?? "CLOSED",
      finalWithdrawnStroops: closed?.withdrawnStroops ?? finalAmount.toString(),
      txHash: txRes.txHash,
      explorerUrl: txRes.explorerUrl,
    });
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

  return app;
}
