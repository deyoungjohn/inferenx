import type { ChainChannelService, OnChainChannelSnapshot } from "./chain-channel.js";
import type { GatewayConfig } from "./config.js";
import { commitmentWithinBill } from "./commitments.js";
import { claimDisputedUsage, settleBilledUsage } from "./settlement.js";
import type { ChannelStore, StoredChannelRecord } from "./store.js";

export interface SweepSummary {
  checked: number;
  settledThreshold: number;
  settledDispute: number;
  errors: number;
}

interface SweeperParams {
  config: GatewayConfig;
  store: ChannelStore;
  chain: ChainChannelService;
}

function emptySummary(): SweepSummary {
  return { checked: 0, settledThreshold: 0, settledDispute: 0, errors: 0 };
}

async function listUnsettled({ config, store }: SweeperParams): Promise<StoredChannelRecord[]> {
  return (await store.listChannels()).filter(
    (ch) =>
      ch.network === config.network &&
      (ch.status === "OPEN" || ch.status === "CLOSING") &&
      Boolean(ch.latestSignatureHex) &&
      BigInt(ch.latestCommittedUnits) > BigInt(ch.withdrawnUnits),
  );
}

/** Records that a channel is being disputed and claims what it owes. Returns whether it claimed. */
async function handleDispute(
  { store, chain }: SweeperParams,
  ch: StoredChannelRecord,
  onChain: OnChainChannelSnapshot,
): Promise<boolean> {
  const recorded = BigInt(ch.withdrawnUnits);
  const drained = onChain.balanceUnits === 0n;
  const updated = await store.updateOnChainSnapshot(ch.channelId, {
    depositedUnits:
      onChain.depositedUnits > BigInt(ch.depositedUnits || "0")
        ? onChain.depositedUnits.toString()
        : ch.depositedUnits,
    withdrawnUnits: (onChain.withdrawnUnits > recorded
      ? onChain.withdrawnUnits
      : recorded
    ).toString(),
    closeEffectiveAtLedger: onChain.closeEffectiveAtLedger,
    status: drained ? "CLOSED" : "CLOSING",
  });
  if (drained || !updated) return false;
  const claim = await claimDisputedUsage({ store, chain }, updated);
  if (!claim) return false;
  console.log(
    `[inferenx-sweeper] Dispute-triggered settle on ${ch.channelId}: ${claim.deltaUnits} units (tx=${claim.txHash})`,
  );
  return true;
}

function reportFailure(summary: SweepSummary, channelId: string, err: unknown): void {
  summary.errors += 1;
  console.error(
    `[inferenx-sweeper] Failed sweep check for ${channelId}:`,
    err instanceof Error ? err.message : String(err),
  );
}

/**
 * Single pass over all OPEN/CLOSING channels for `config.network`:
 * 1. If the funder started a dispute (`close_start()`), claims what the channel owes.
 * 2. Otherwise, once `config.autoSettleThresholdUnits` of billed usage is unsettled, settles with
 *    the largest commitment that does not exceed the bill.
 */
export async function runSweepOnce(params: SweeperParams): Promise<SweepSummary> {
  const { config, store, chain } = params;
  const summary = emptySummary();
  if (!config.gatewaySignerSecretKey) return summary;

  for (const ch of await listUnsettled(params)) {
    if (BigInt(ch.reservedUnits ?? "0") > 0n) {
      await store.releaseExpiredReservations(ch.channelId).catch(() => null);
    }
    summary.checked += 1;
    try {
      const onChain = await chain.getOnChainState(ch.channelId);
      if (onChain.closeEffectiveAtLedger !== null) {
        if (await handleDispute(params, ch, onChain)) summary.settledDispute += 1;
        continue;
      }

      const withdrawn =
        onChain.withdrawnUnits > BigInt(ch.withdrawnUnits)
          ? onChain.withdrawnUnits
          : BigInt(ch.withdrawnUnits);
      const payable = commitmentWithinBill(ch);
      if (!payable || BigInt(payable.units) - withdrawn < config.autoSettleThresholdUnits) continue;
      const settled = await settleBilledUsage(
        { store, chain },
        {
          record: { ...ch, withdrawnUnits: withdrawn.toString() },
          isOperator: true,
          minSettleUnits: config.autoSettleThresholdUnits,
        },
      );
      if (settled.ok && settled.kind === "paid") {
        summary.settledThreshold += 1;
        console.log(
          `[inferenx-sweeper] Threshold auto-settle on ${ch.channelId}: ${settled.deltaUnits} units (tx=${settled.txHash})`,
        );
      }
    } catch (err) {
      reportFailure(summary, ch.channelId, err);
    }
  }
  return summary;
}

/**
 * Looks only for disputes on channels that still owe something. One RPC read covers many channels,
 * so this can run far more often than a sweep: a payer may refund everything once the waiting
 * period ends, which is under a minute on Testnet.
 */
export async function runDisputeWatchOnce(params: SweeperParams): Promise<SweepSummary> {
  const { config, chain } = params;
  const summary = emptySummary();
  if (!config.gatewaySignerSecretKey || !chain.findDisputedChannels) return summary;

  const owing = (await listUnsettled(params)).filter(
    (ch) => BigInt(ch.billedUnits ?? "0") > BigInt(ch.withdrawnUnits),
  );
  if (owing.length === 0) return summary;
  summary.checked = owing.length;

  const disputed = new Set(await chain.findDisputedChannels(owing.map((ch) => ch.channelId)));
  for (const ch of owing) {
    if (!disputed.has(ch.channelId)) continue;
    try {
      const onChain = await chain.getOnChainState(ch.channelId);
      if (await handleDispute(params, ch, onChain)) summary.settledDispute += 1;
    } catch (err) {
      reportFailure(summary, ch.channelId, err);
    }
  }
  return summary;
}

/** Runs `task` every `intervalMs` without overlapping itself. */
function repeat(task: () => Promise<unknown>, intervalMs: number): { stop: () => void } {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void task()
      .catch((err: unknown) => {
        console.error(
          "[inferenx-sweeper] Pass failed:",
          err instanceof Error ? err.message : String(err),
        );
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

/**
 * Starts the background timers. Set an interval to `0` to disable it.
 * `intervalMs` (default 30 minutes) is the full sweep; `disputeWatchIntervalMs` is how often
 * disputes are looked for (default 10 seconds on Testnet, 60 seconds on Mainnet).
 */
export function startChannelSweeper(
  params: SweeperParams & { intervalMs?: number; disputeWatchIntervalMs?: number },
): { stop: () => void } {
  if (!params.config.gatewaySignerSecretKey) return { stop: () => {} };
  const sweepMs = params.intervalMs ?? 30 * 60 * 1000;
  const watchMs =
    params.disputeWatchIntervalMs ?? (params.config.network === "mainnet" ? 60_000 : 10_000);
  const timers = [
    ...(sweepMs > 0 ? [repeat(() => runSweepOnce(params), sweepMs)] : []),
    ...(watchMs > 0 ? [repeat(() => runDisputeWatchOnce(params), watchMs)] : []),
  ];
  return { stop: () => timers.forEach((t) => t.stop()) };
}
