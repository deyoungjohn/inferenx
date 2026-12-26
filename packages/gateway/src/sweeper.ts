import type { ChainChannelService } from "./chain-channel.js";
import type { GatewayConfig } from "./config.js";
import type { ChannelStore } from "./store.js";

export interface SweepSummary {
  checked: number;
  settledThreshold: number;
  settledDispute: number;
  errors: number;
}

/**
 * Single pass over all OPEN/CLOSING channels for `config.network`:
 * 1. If on-chain `closeEffectiveAtLedger !== null` (funder initiated `close_start()`),
 *    immediately settles any unsettled delta (`latestCommittedUnits > withdrawnUnits`)
 *    well inside `MIN_REFUND_WAITING_PERIOD_LEDGERS`.
 * 2. Otherwise, if `latestCommittedUnits - withdrawnUnits >= config.autoSettleThresholdUnits`,
 *    sweeps the earned commitment delta on-chain.
 */
export async function runSweepOnce(params: {
  config: GatewayConfig;
  store: ChannelStore;
  chain: ChainChannelService;
}): Promise<SweepSummary> {
  const { config, store, chain } = params;
  const summary: SweepSummary = {
    checked: 0,
    settledThreshold: 0,
    settledDispute: 0,
    errors: 0,
  };

  if (!config.gatewaySignerSecretKey) {
    return summary;
  }

  const channels = await store.listChannels();
  for (const ch of channels) {
    if (ch.network !== config.network) continue;
    if (ch.status !== "OPEN" && ch.status !== "CLOSING") continue;

    if (BigInt(ch.reservedUnits ?? "0") > 0n) {
      await store.releaseExpiredReservations(ch.channelId).catch(() => null);
    }

    const latest = BigInt(ch.latestCommittedUnits);
    const withdrawn = BigInt(ch.withdrawnUnits);
    if (latest <= withdrawn || !ch.latestSignatureHex) continue;

    summary.checked += 1;
    try {
      const onChain = await chain.getOnChainState(ch.channelId);
      const effectiveWithdrawn =
        onChain.withdrawnUnits > withdrawn ? onChain.withdrawnUnits : withdrawn;
      const unsettledDelta = latest > effectiveWithdrawn ? latest - effectiveWithdrawn : 0n;

      if (onChain.closeEffectiveAtLedger !== null) {
        const isFullyDrained = onChain.balanceUnits === 0n;
        await store.updateOnChainSnapshot(ch.channelId, {
          depositedUnits: onChain.depositedUnits > BigInt(ch.depositedUnits || "0") ? onChain.depositedUnits.toString() : ch.depositedUnits,
          withdrawnUnits: effectiveWithdrawn.toString(),
          closeEffectiveAtLedger: onChain.closeEffectiveAtLedger,
          status: isFullyDrained ? "CLOSED" : "CLOSING",
        });

        if (!isFullyDrained && unsettledDelta > 0n) {
          const txRes = await chain.settleChannel(ch.channelId, latest, ch.latestSignatureHex);
          await store.recordSettle(ch.channelId, latest, {
            type: "settle",
            channelId: ch.channelId,
            assetCode: ch.assetCode,
            amountUnits: unsettledDelta.toString(),
            txHash: txRes.txHash,
            explorerUrl: txRes.explorerUrl,
            timestamp: new Date().toISOString(),
          });
          summary.settledDispute += 1;
          console.log(
            `[inferenx-sweeper] Dispute-triggered settle on ${ch.channelId}: ${unsettledDelta} units (tx=${txRes.txHash})`,
          );
        }
        continue;
      }

      const billed = BigInt(ch.billedUnits ?? "0");
      if (billed > effectiveWithdrawn && unsettledDelta >= config.autoSettleThresholdUnits) {
        const txRes = await chain.settleChannel(ch.channelId, latest, ch.latestSignatureHex);
        await store.recordSettle(ch.channelId, latest, {
          type: "settle",
          channelId: ch.channelId,
          assetCode: ch.assetCode,
          amountUnits: unsettledDelta.toString(),
          txHash: txRes.txHash,
          explorerUrl: txRes.explorerUrl,
          timestamp: new Date().toISOString(),
        });
        summary.settledThreshold += 1;
        console.log(
          `[inferenx-sweeper] Threshold auto-settle on ${ch.channelId}: ${unsettledDelta} units (tx=${txRes.txHash})`,
        );
      }
    } catch (err) {
      summary.errors += 1;
      console.error(
        `[inferenx-sweeper] Failed sweep check for ${ch.channelId}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  return summary;
}

/**
 * Starts a non-overlapping background sweeper timer.
 * Default interval: 30 minutes (`SWEEPER_INTERVAL_MS`, set `0` to disable).
 */
export function startChannelSweeper(params: {
  config: GatewayConfig;
  store: ChannelStore;
  chain: ChainChannelService;
  intervalMs?: number;
}): { stop: () => void } {
  const intervalMs = params.intervalMs ?? 30 * 60 * 1000;
  if (intervalMs <= 0 || !params.config.gatewaySignerSecretKey) {
    return { stop: () => {} };
  }

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runSweepOnce(params);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }

  return {
    stop: () => clearInterval(timer),
  };
}
