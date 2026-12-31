import { OutcomeUnknownError, type ChainChannelService } from "./chain-channel.js";
import { NEGLIGIBLE_UNITS, commitmentCovering, dueUnits, heldCommitments } from "./commitments.js";
import { STREAM_IN_FLIGHT_MESSAGE, type ChannelStore, type StoredChannelRecord } from "./store.js";

export interface FinalCommitment {
  units: string;
  signatureHex: string;
}

export type SettlementStatus = 400 | 402 | 409 | 429;

export type SettlementOutcome =
  | {
      ok: true;
      kind: "paid";
      paidUnits: bigint;
      deltaUnits: bigint;
      txHash: string;
      explorerUrl: string;
      record: StoredChannelRecord;
    }
  | { ok: true; kind: "already_closed"; record: StoredChannelRecord }
  | {
      ok: false;
      status: SettlementStatus;
      error: string;
      message: string;
      details?: Record<string, string>;
    };

interface SettlementDeps {
  store: ChannelStore;
  chain: ChainChannelService;
}

function refuse(
  status: SettlementStatus,
  error: string,
  message: string,
  details?: Record<string, string>,
): Extract<SettlementOutcome, { ok: false }> {
  return { ok: false, status, error, message, details };
}

/** Checks a commitment the payer signed for this payout. Throws when the chain cannot be read. */
async function checkSigned(
  deps: SettlementDeps,
  rec: StoredChannelRecord,
  final: FinalCommitment,
): Promise<Extract<SettlementOutcome, { ok: false }> | null> {
  if (!/^\d+$/.test(final.units) || !/^[0-9a-f]{128}$/i.test(final.signatureHex)) {
    return refuse(
      400,
      "INVALID_FINAL_COMMITMENT_FORMAT",
      "finalCommitmentUnits must be a whole number and finalCommitmentSignatureHex 128 hex characters.",
    );
  }
  if (BigInt(final.units) > BigInt(rec.depositedUnits)) {
    return refuse(
      400,
      "EXCEEDS_DEPOSIT",
      `finalCommitmentUnits (${final.units}) exceeds channel deposit (${rec.depositedUnits}).`,
    );
  }
  const verified = await deps.chain.verifyCommitment(
    rec.channelId,
    rec.commitmentKey,
    BigInt(final.units),
    final.signatureHex,
  );
  return verified.valid
    ? null
    : refuse(
        400,
        "INVALID_FINAL_COMMITMENT_SIGNATURE",
        "finalCommitmentSignatureHex is not a valid signature for finalCommitmentUnits.",
      );
}

/**
 * Closes a channel for exactly what is due. Without a signature for that amount the payer is asked
 * for one; only an operator, who cannot sign, may close with the nearest commitment held.
 */
export async function closeForAmountDue(
  deps: SettlementDeps,
  params: {
    record: StoredChannelRecord;
    final?: FinalCommitment;
    isOperator?: boolean;
    maxCloseSends: number;
  },
): Promise<SettlementOutcome> {
  const { store, chain } = deps;
  const { record } = params;
  const { channelId } = record;
  if (record.status === "CLOSED") return { ok: true, kind: "already_closed", record };
  if (record.status === "CLOSING") {
    // An earlier close may have gone through without us hearing of it.
    const onChain = await chain.getOnChainState(channelId);
    if (onChain.closeEffectiveAtLedger !== null && onChain.balanceUnits === 0n) {
      const closed = await store.updateOnChainSnapshot(channelId, {
        withdrawnUnits: onChain.withdrawnUnits.toString(),
        closeEffectiveAtLedger: onChain.closeEffectiveAtLedger,
        status: "CLOSED",
      });
      return { ok: true, kind: "already_closed", record: closed ?? record };
    }
  }
  /** Only undoes what this call did: another close may still be on its way. */
  const reopen = async () => {
    if (record.status === "OPEN") await store.restoreOpen(channelId);
  };

  const due = dueUnits(record);
  let payout = params.final;
  if (payout) {
    if (/^\d+$/.test(payout.units) && BigInt(payout.units) !== due) {
      const below = BigInt(payout.units) < due;
      return refuse(
        400,
        below ? "FINAL_COMMITMENT_BELOW_BILLED" : "FINAL_COMMITMENT_ABOVE_BILLED",
        `finalCommitmentUnits (${payout.units}) must be exactly the amount due, ${due} units (billedUnits=${record.billedUnits ?? "0"}, withdrawnUnits=${record.withdrawnUnits}).`,
        { requiredUnits: due.toString() },
      );
    }
    const problem = await checkSigned(deps, record, payout);
    if (problem) return problem;
  } else {
    if (heldCommitments(record).length === 0) {
      return refuse(
        400,
        "NO_SIGNED_COMMITMENT",
        `Nothing has been signed on this channel. Pass finalCommitmentUnits='${due}' and finalCommitmentSignatureHex to close it, or call close_start and refund.`,
        { requiredUnits: due.toString() },
      );
    }
    const held = heldCommitments(record);
    const details = {
      requiredUnits: due.toString(),
      currentCommittedUnits: record.latestCommittedUnits,
    };
    if (BigInt(record.latestCommittedUnits) < due) {
      return refuse(
        402,
        "UNPAID_BALANCE_REQUIRES_COMMITMENT",
        `Billed usage (${due} units) exceeds latest signed commitment (${record.latestCommittedUnits} units). Sign a final commitment for ${due} units to close.`,
        details,
      );
    }
    const exact = held.find((c) => BigInt(c.units) === due);
    if (!exact && !params.isOperator) {
      return refuse(
        409,
        "FINAL_COMMITMENT_REQUIRED",
        `This channel has signed for more than the ${due} units due. Sign a final commitment for ${due} units (finalCommitmentUnits + finalCommitmentSignatureHex) so that the rest is refunded.`,
        details,
      );
    }
    payout = exact ?? commitmentCovering(record, due)!;
  }

  const busy = refuse(409, "STREAM_IN_FLIGHT", STREAM_IN_FLIGHT_MESSAGE);
  const reserved = (await store.releaseExpiredReservations(channelId))?.reservedUnits ?? "0";
  if (BigInt(reserved) > 0n) return { ...busy, details: { reservedUnits: reserved } };

  const prep = await store.prepareClose(channelId, params.maxCloseSends, true);
  if (!prep.ok) {
    if (prep.reason === "ALREADY_CLOSED") {
      return { ok: true, kind: "already_closed", record: prep.record ?? record };
    }
    return refuse(429, prep.reason, `Close rejected: ${prep.reason}.`);
  }
  // A request may have started or been billed since the amount due was read.
  if (dueUnits(prep.record) !== due || BigInt(prep.record.reservedUnits ?? "0") > 0n) {
    await reopen();
    return busy;
  }

  const paidUnits = BigInt(payout.units);
  let tx: Awaited<ReturnType<ChainChannelService["closeChannel"]>>;
  try {
    tx = await chain.closeChannel(channelId, paidUnits, payout.signatureHex);
  } catch (err) {
    // A transaction that was sent can still land, so the channel stays closing until the close is
    // asked for again.
    if (!(err instanceof OutcomeUnknownError)) await reopen();
    throw err;
  }
  const closed = await store.recordClose(channelId, paidUnits, {
    type: "close",
    channelId,
    assetCode: record.assetCode,
    amountUnits: paidUnits.toString(),
    txHash: tx.txHash,
    explorerUrl: tx.explorerUrl,
    timestamp: new Date().toISOString(),
  });
  return {
    ok: true,
    kind: "paid",
    paidUnits,
    deltaUnits: paidUnits - BigInt(record.withdrawnUnits),
    txHash: tx.txHash,
    explorerUrl: tx.explorerUrl,
    record: closed ?? prep.record,
  };
}

const SETTLE_COOLDOWN_MS = 30_000;
const payoutsInProgress = new Set<string>();

/** Pays out part of the bill and keeps the channel open. Never takes more than was billed. */
export async function settleBilledUsage(
  deps: SettlementDeps,
  params: {
    record: StoredChannelRecord;
    final?: FinalCommitment;
    isOperator?: boolean;
    minSettleUnits: bigint;
  },
): Promise<SettlementOutcome> {
  const { record } = params;
  const billed = BigInt(record.billedUnits ?? "0");
  const withdrawn = BigInt(record.withdrawnUnits);
  if (billed <= withdrawn) {
    return refuse(
      400,
      "NOTHING_BILLED_TO_SETTLE",
      "No billed usage above withdrawnUnits to settle. Use cooperative close to refund unused pre-committed funds.",
      { billedUnits: billed.toString(), withdrawnUnits: withdrawn.toString() },
    );
  }
  if (!params.isOperator && billed - withdrawn < params.minSettleUnits) {
    return refuse(
      400,
      "SETTLE_THRESHOLD_NOT_MET",
      "Billed usage not yet settled is below the minimum incremental settlement threshold; close the channel to settle smaller balances.",
      {
        unsettledDeltaUnits: (billed - withdrawn).toString(),
        minSettleUnits: params.minSettleUnits.toString(),
      },
    );
  }

  let payout = params.final;
  if (payout) {
    if (
      /^\d+$/.test(payout.units) &&
      (BigInt(payout.units) > billed || BigInt(payout.units) <= withdrawn)
    ) {
      return refuse(
        400,
        "FINAL_COMMITMENT_OUT_OF_RANGE",
        `finalCommitmentUnits (${payout.units}) must be above withdrawnUnits (${withdrawn}) and no more than billedUnits (${billed}).`,
        { requiredUnits: billed.toString() },
      );
    }
    const problem = await checkSigned(deps, record, payout);
    if (problem) return problem;
  } else {
    const held = params.isOperator
      ? heldCommitments(record).filter((c) => BigInt(c.units) <= billed).at(-1)
      : heldCommitments(record).find((c) => BigInt(c.units) === billed);
    if (!held || BigInt(held.units) <= withdrawn) {
      return refuse(
        409,
        "FINAL_COMMITMENT_REQUIRED",
        `Sign a commitment for the ${billed} units billed (finalCommitmentUnits + finalCommitmentSignatureHex) to settle them.`,
        { requiredUnits: billed.toString() },
      );
    }
    payout = held;
  }

  // Each payout costs the gateway a network fee, so the amount paid counts, not the amount billed.
  const delta = BigInt(payout.units) - withdrawn;
  if (!params.isOperator && delta < params.minSettleUnits) {
    return refuse(
      400,
      "SETTLE_THRESHOLD_NOT_MET",
      `This would pay out ${delta} units, below the minimum of ${params.minSettleUnits}. Sign for all ${billed} units billed, or close the channel.`,
      { requiredUnits: billed.toString(), unsettledDeltaUnits: delta.toString(), minSettleUnits: params.minSettleUnits.toString() },
    );
  }

  const { channelId } = record;
  if (payoutsInProgress.has(channelId)) {
    return refuse(409, "SETTLE_IN_PROGRESS", "This channel is being settled already. Read its status in a few seconds.");
  }
  payoutsInProgress.add(channelId);
  try {
    if (!params.isOperator && !(await deps.store.claimOnce(`settle:${channelId}`, SETTLE_COOLDOWN_MS))) {
      return refuse(429, "SETTLE_COOLDOWN", "Please wait before triggering another settle.");
    }
    return await payOut(deps, record, payout);
  } finally {
    payoutsInProgress.delete(channelId);
  }
}

async function payOut(
  deps: SettlementDeps,
  record: StoredChannelRecord,
  payout: FinalCommitment,
): Promise<Extract<SettlementOutcome, { kind: "paid" }>> {
  const paidUnits = BigInt(payout.units);
  const deltaUnits = paidUnits - BigInt(record.withdrawnUnits);
  const tx = await deps.chain.settleChannel(record.channelId, paidUnits, payout.signatureHex);
  const updated = await deps.store.recordSettle(record.channelId, paidUnits, {
    type: "settle",
    channelId: record.channelId,
    assetCode: record.assetCode,
    amountUnits: deltaUnits.toString(),
    txHash: tx.txHash,
    explorerUrl: tx.explorerUrl,
    timestamp: new Date().toISOString(),
  });
  return {
    ok: true,
    kind: "paid",
    paidUnits,
    deltaUnits,
    txHash: tx.txHash,
    explorerUrl: tx.explorerUrl,
    record: updated ?? record,
  };
}

/**
 * Claims what a disputed channel owes. The payer has stopped cooperating, so this uses the smallest
 * commitment held that covers the bill. If only a large prepayment does, and the bill is negligible,
 * it claims nothing. `record` must carry the on-chain withdrawn amount.
 */
export async function claimDisputedUsage(
  deps: SettlementDeps,
  record: StoredChannelRecord,
): Promise<Extract<SettlementOutcome, { kind: "paid" }> | null> {
  const withdrawn = BigInt(record.withdrawnUnits);
  const billed = BigInt(record.billedUnits ?? "0");
  const payout = billed > withdrawn ? commitmentCovering(record, billed) : null;
  if (!payout || BigInt(payout.units) <= withdrawn) return null;
  if (BigInt(payout.units) - billed > NEGLIGIBLE_UNITS && billed - withdrawn <= NEGLIGIBLE_UNITS) return null;
  if (payoutsInProgress.has(record.channelId)) return null;
  payoutsInProgress.add(record.channelId);
  try {
    return await payOut(deps, record, payout);
  } finally {
    payoutsInProgress.delete(record.channelId);
  }
}
