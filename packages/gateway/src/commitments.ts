import type { StoredChannelRecord } from "./store.js";

/** One cumulative amount the payer has signed for. */
export interface SignedCommitment {
  units: string;
  signatureHex: string;
}

/** Bounds the record size when a client signs many commitments far ahead of its usage. */
export const MAX_STORED_COMMITMENTS = 64;

/** Every commitment still held for a channel, smallest first. */
export function heldCommitments(
  rec: Pick<StoredChannelRecord, "commitments" | "latestCommittedUnits" | "latestSignatureHex">,
): SignedCommitment[] {
  if (rec.commitments && rec.commitments.length > 0) return rec.commitments;
  // Records written before the history existed only have the latest one.
  return rec.latestSignatureHex
    ? [{ units: rec.latestCommittedUnits, signatureHex: rec.latestSignatureHex }]
    : [];
}

/**
 * Adds a commitment and drops the ones that can no longer be needed: everything below the bill
 * except the highest, which is what a payout that must not exceed the bill would use.
 */
export function withCommitment(
  held: SignedCommitment[],
  added: SignedCommitment,
  billedUnits: bigint,
): SignedCommitment[] {
  const all = [...held, added];
  const firstCovering = all.findIndex((c) => BigInt(c.units) >= billedUnits);
  const kept = firstCovering === -1 ? all.slice(-1) : all.slice(Math.max(0, firstCovering - 1));
  return kept.length <= MAX_STORED_COMMITMENTS
    ? kept
    : [...kept.slice(0, MAX_STORED_COMMITMENTS - 1), kept[kept.length - 1]!];
}

/** Differences up to this many units (0.0001 USDC) are not worth an over- or underpayment. */
export const NEGLIGIBLE_UNITS = 1_000n;

/**
 * The commitment to claim with when the payer can no longer be asked for an exact one: the smallest
 * that covers the bill, or the largest held if none does. When covering the bill would take far
 * more than it, a commitment that is only negligibly short is used instead.
 */
export function commitmentCovering(
  rec: StoredChannelRecord,
  dueUnits: bigint,
): SignedCommitment | null {
  const held = heldCommitments(rec);
  const covering = held.find((c) => BigInt(c.units) >= dueUnits);
  const below = held.filter((c) => BigInt(c.units) < dueUnits).at(-1);
  if (!covering || !below) return covering ?? below ?? null;
  const excess = BigInt(covering.units) - dueUnits;
  const shortfall = dueUnits - BigInt(below.units);
  return excess > NEGLIGIBLE_UNITS && shortfall <= NEGLIGIBLE_UNITS ? below : covering;
}

/** The largest commitment that does not take more than was billed. */
export function commitmentWithinBill(rec: StoredChannelRecord): SignedCommitment | null {
  const billed = BigInt(rec.billedUnits ?? "0");
  return heldCommitments(rec).filter((c) => BigInt(c.units) <= billed).at(-1) ?? null;
}

/** What the gateway is owed in total: the bill, or what it already withdrew if that is more. */
export function dueUnits(rec: StoredChannelRecord): bigint {
  const billed = BigInt(rec.billedUnits ?? "0");
  const withdrawn = BigInt(rec.withdrawnUnits);
  return billed > withdrawn ? billed : withdrawn;
}
