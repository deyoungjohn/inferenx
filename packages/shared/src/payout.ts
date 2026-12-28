/**
 * Decides which total a payer signs when a channel is settled or closed. The gateway asks for its
 * bill, which can be slightly above what requests agreed to, because prompts are priced before they
 * are counted. What may be added on top is granted once per channel, however often a close is tried.
 */

/** What a channel's requests agreed to, kept apart from what closing it signed on top. */
export interface PayoutRecord {
  agreedUnits: bigint;
  signedUnits: bigint;
}

/**
 * Remembers payouts between runs of a program. Without it, every new run would count the extra that
 * an earlier close signed as agreed, and could add to it again.
 */
export interface PayoutLog {
  load(channelId: string): PayoutRecord | undefined;
  save(channelId: string, record: PayoutRecord): void;
}

const MIN_SHORTFALL_UNITS = 1_000n;
const MAX_SHORTFALL_UNITS = 1_000_000n;

/** A quarter of what was agreed, within bounds, and nothing on a channel that was never used. */
function defaultShortfall(agreedUnits: bigint): bigint {
  if (agreedUnits <= 0n) return 0n;
  const quarter = agreedUnits / 4n;
  if (quarter < MIN_SHORTFALL_UNITS) return MIN_SHORTFALL_UNITS;
  return quarter > MAX_SHORTFALL_UNITS ? MAX_SHORTFALL_UNITS : quarter;
}

export interface PayoutRequest {
  action: "settle" | "close";
  /** What the gateway says is owed in total. */
  dueUnits: bigint;
  /** The highest total this signer is proven to have signed. */
  signedUnits: bigint;
  /** What verified receipts prove this signer's own requests cost. */
  provenUnits?: bigint;
  last?: PayoutRecord;
  /** Overrides the default extra for a close. */
  maxShortfallUnits?: bigint;
}

/** Returns the total to sign and the record to keep. Throws when the bill is not explained by use. */
export function planPayout(request: PayoutRequest): { units: bigint; record: PayoutRecord } {
  const { action, dueUnits, signedUnits } = request;
  const last = request.last ?? { agreedUnits: 0n, signedUnits: 0n };
  const agreedUnits =
    signedUnits > last.signedUnits ? last.agreedUnits + signedUnits - last.signedUnits : last.agreedUnits;
  const provenUnits = request.provenUnits ?? 0n;
  const explained = provenUnits > signedUnits ? provenUnits : signedUnits;
  // Settling can wait for the next payment, so it never signs for more than requests agreed to.
  if (action === "settle") {
    return { units: dueUnits < explained ? dueUnits : explained, record: last };
  }

  const allowance = request.maxShortfallUnits ?? defaultShortfall(agreedUnits);
  const most = agreedUnits + allowance > explained ? agreedUnits + allowance : explained;
  if (dueUnits > most) {
    throw new Error(
      `Refusing to sign for ${dueUnits} units: requests on this channel agreed to ${agreedUnits}, and closing may add ${allowance}. If the bill is right, pass maxShortfallUnits (CLI: --max-shortfall-units).`,
    );
  }
  return {
    units: dueUnits,
    record: { agreedUnits, signedUnits: dueUnits > signedUnits ? dueUnits : signedUnits },
  };
}

export function encodePayoutRecord(record: PayoutRecord): string {
  return JSON.stringify({ agreedUnits: record.agreedUnits.toString(), signedUnits: record.signedUnits.toString() });
}

export function decodePayoutRecord(raw: string): PayoutRecord {
  const saved = JSON.parse(raw) as Record<string, unknown>;
  return { agreedUnits: BigInt(String(saved.agreedUnits)), signedUnits: BigInt(String(saved.signedUnits)) };
}
