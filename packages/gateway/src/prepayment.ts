import type { StoredChannelRecord } from "./store.js";

/** What anyone may sign ahead without being asked: 0.001 USDC or XLM. */
export const FREE_PREPAYMENT_UNITS = 10_000n;
/** Clients answering a quote sign ahead for their other requests in flight, by at most this much. */
const MAX_AHEAD_UNITS = 2_000_000n;
const MAX_PARALLEL = 64n;
const QUOTE_LIFETIME_MS = 15 * 60_000;

/**
 * Bounds how far a signed total may run ahead of the bill. In a dispute the payer can no longer be
 * asked for an exact signature, so a large prepayment could be claimed whole for a small bill. The
 * gateway therefore accepts what it asked for, some room for parallel requests, and little more.
 */
export class PrepaymentLimits {
  private readonly quotes = new Map<string, { mostUnits: bigint; expiresAt: number }>();

  /** Call this whenever the gateway asks a channel to sign for `requiredUnits`. */
  quote(channelId: string, requiredUnits: bigint, shortfallUnits: bigint): void {
    const ahead = shortfallUnits * MAX_PARALLEL;
    const mostUnits = requiredUnits + (ahead < MAX_AHEAD_UNITS ? ahead : MAX_AHEAD_UNITS);
    const now = Date.now();
    const earlier = this.current(channelId, now);
    this.quotes.set(channelId, {
      mostUnits: earlier > mostUnits ? earlier : mostUnits,
      expiresAt: now + QUOTE_LIFETIME_MS,
    });
    if (this.quotes.size > 10_000) {
      for (const [id, quote] of this.quotes) if (now >= quote.expiresAt) this.quotes.delete(id);
    }
  }

  /** The highest total this channel may sign for now. */
  most(rec: StoredChannelRecord): bigint {
    const billed = BigInt(rec.billedUnits ?? "0");
    const withdrawn = BigInt(rec.withdrawnUnits);
    const unasked =
      (billed > withdrawn ? billed : withdrawn) + BigInt(rec.reservedUnits ?? "0") + FREE_PREPAYMENT_UNITS;
    const quoted = this.current(rec.channelId, Date.now());
    return quoted > unasked ? quoted : unasked;
  }

  private current(channelId: string, now: number): bigint {
    const quote = this.quotes.get(channelId);
    return quote && now < quote.expiresAt ? quote.mostUnits : 0n;
  }
}

export function prepaymentRefusal(mostUnits: bigint): string {
  return `This total is far above what the channel owes, and a dispute could cost you all of it. Sign for at most ${mostUnits} units now. The gateway asks for more when a request needs it.`;
}
