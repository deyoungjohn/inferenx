import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { GatewayStats, L1Network } from "@inferenx/shared";
import { Redis } from "ioredis";
import {
  heldCommitments,
  MAX_STORED_COMMITMENTS,
  withCommitment,
  type SignedCommitment,
} from "./commitments.js";

export type ChannelStatus = "OPEN" | "CLOSING" | "CLOSED";

export interface StoredChannelRecord {
  channelId: string;
  network: L1Network;
  token: string;
  assetCode: string;
  funder: string;
  recipient: string;
  commitmentKey: string;
  depositedUnits: string;
  withdrawnUnits: string;
  latestCommittedUnits: string;
  latestSignatureHex: string;
  /**
   * Signed commitments still worth keeping, smallest first. A payout uses the one closest to the
   * bill, because the latest one may be far ahead of it.
   */
  commitments?: SignedCommitment[];
  status: ChannelStatus;
  refundWaitingPeriodLedgers: number;
  closeEffectiveAtLedger: number | null;
  closeSends: number;
  billedUnits?: string;
  /** Total reserved units, including every entry in `reservations`. */
  reservedUnits?: string;
  /** Leases backing `reservedUnits`, keyed by reservation ID. */
  reservations?: Record<string, ReservationLease>;
  /** When reserved units without a lease (written by older gateways) were first noticed. */
  untrackedReservedSince?: number | null;
  tokensMetered: number;
  updatedAt: string;
}

export interface ReservationLease {
  units: string;
  /** Unix epoch milliseconds after which an unrenewed reservation is abandoned. */
  expiresAt: number;
}

/** An abandoned reservation is released this long after its last renewal. */
export const RESERVATION_TTL_MS = 120_000;
export const RESERVATION_RENEW_INTERVAL_MS = 30_000;
/** Grace for reservations written before leases existed, so a rolling deploy cannot drop live ones. */
export const UNTRACKED_RESERVATION_GRACE_MS = 15 * 60_000;

export const STREAM_IN_FLIGHT_MESSAGE =
  "Cannot close channel while an active inference stream has reserved budget in flight. Wait for the stream to complete and retry; an abandoned stream is released automatically within about 2 minutes.";

export interface RecentTxRecord {
  type: "open" | "top_up" | "settle" | "close" | "dispute";
  channelId: string;
  assetCode: string;
  amountUnits: string;
  txHash: string;
  explorerUrl: string;
  timestamp: string;
}

export type CasCommitResult =
  | { ok: true; record: StoredChannelRecord }
  | {
      ok: false;
      reason:
        | "CHANNEL_NOT_FOUND"
        | "CHANNEL_NOT_OPEN"
        | "AMOUNT_NOT_INCREASING"
        | "EXCEEDS_DEPOSIT";
      currentCommittedUnits?: string;
    };

export type RegisterChannelResult =
  | { ok: true; record: StoredChannelRecord }
  | { ok: false; reason: "CHANNEL_ALREADY_EXISTS"; existing: StoredChannelRecord };

export type ReserveBudgetResult =
  | { ok: true; record: StoredChannelRecord }
  | {
      ok: false;
      reason: "CHANNEL_NOT_FOUND" | "CHANNEL_NOT_OPEN" | "INSUFFICIENT_COMMITTED_CREDIT";
      record?: StoredChannelRecord;
    };

export type PrepareCloseResult =
  | { ok: true; record: StoredChannelRecord }
  | {
      ok: false;
      reason: "CHANNEL_NOT_FOUND" | "ALREADY_CLOSED" | "NO_SIGNED_COMMITMENT" | "CLOSE_SEND_LIMIT";
      record?: StoredChannelRecord;
    };

export interface ChannelStore {
  registerChannel(record: StoredChannelRecord): Promise<StoredChannelRecord>;
  registerChannelIfAbsent(record: StoredChannelRecord): Promise<RegisterChannelResult>;
  getChannel(channelId: string): Promise<StoredChannelRecord | null>;
  listChannels(): Promise<StoredChannelRecord[]>;
  updateOnChainSnapshot(
    channelId: string,
    patch: Partial<
      Pick<
        StoredChannelRecord,
        "depositedUnits" | "withdrawnUnits" | "closeEffectiveAtLedger" | "status"
      >
    >,
  ): Promise<StoredChannelRecord | null>;
  compareAndSwapCommitment(
    channelId: string,
    newAmountUnits: bigint,
    signatureHex: string,
    tokensDelta?: number,
  ): Promise<CasCommitResult>;
  /** Reserves budget under `reservationId`; repeated calls with the same ID add to that reservation. */
  reserveBudget(
    channelId: string,
    amountUnits: bigint,
    reservationId?: string,
  ): Promise<ReserveBudgetResult>;
  /** Extends a live reservation's lease. */
  renewReservation(channelId: string, reservationId: string): Promise<void>;
  /** Releases reservations whose lease ran out and returns the up-to-date record. */
  releaseExpiredReservations(channelId: string): Promise<StoredChannelRecord | null>;
  reconcileBudget(
    channelId: string,
    reservedUnits: bigint,
    actualCostUnits: bigint,
    promptTokens: number,
    completionTokens: number,
    reservationId?: string,
  ): Promise<StoredChannelRecord | null>;
  markClosing(channelId: string): Promise<StoredChannelRecord | null>;
  restoreOpen(channelId: string): Promise<StoredChannelRecord | null>;
  incrementCloseSends(channelId: string, maxCloseSends: number): Promise<number>;
  prepareClose(
    channelId: string,
    maxCloseSends: number,
    allowExplicitSignatureOverride?: boolean,
  ): Promise<PrepareCloseResult>;
  recordSettle(
    channelId: string,
    newWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null>;
  recordClose(
    channelId: string,
    finalWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null>;
  recordBilledUsage(
    channelId: string,
    costUnits: bigint,
    promptTokens: number,
    completionTokens: number,
  ): Promise<StoredChannelRecord | null>;
  recordRequestMetrics(promptTokens: number, completionTokens: number): Promise<void>;
  /** Returns true the first time `key` is seen and false for repeats within `ttlMs`. */
  claimOnce(key: string, ttlMs: number): Promise<boolean>;
  /** Adds to a count that starts again each UTC day and survives a restart. Returns the new count; add 0 to read it. */
  countToday(key: string, add: number): Promise<number>;
  getStats(network: L1Network): Promise<GatewayStats>;
  getRecentTxs(limit?: number): Promise<RecentTxRecord[]>;
  appendTx(tx: RecentTxRecord): Promise<void>;
  closeConnection?(): Promise<void>;
}

const today = (): string => new Date().toISOString().slice(0, 10);

/** What a contract has paid out only grows, so an older answer or a slower transaction must not lower it. */
const larger = (current: string, next: string | undefined): string =>
  next !== undefined && BigInt(next) > BigInt(current || "0") ? next : current;

const STATUS_ORDER: Record<ChannelStatus, number> = { OPEN: 0, CLOSING: 1, CLOSED: 2 };

/** An answer from Stellar may be older than the record, so it never moves a status back. */
const further = (current: ChannelStatus, next: ChannelStatus | undefined): ChannelStatus =>
  next !== undefined && STATUS_ORDER[next] > STATUS_ORDER[current] ? next : current;

function releaseExpired(rec: StoredChannelRecord, now: number): boolean {
  const leases = rec.reservations ?? {};
  const total = BigInt(rec.reservedUnits ?? "0");
  let tracked = 0n;
  let live = 0n;
  const kept: Record<string, ReservationLease> = {};
  for (const [id, lease] of Object.entries(leases)) {
    tracked += BigInt(lease.units);
    if (lease.expiresAt > now) {
      kept[id] = lease;
      live += BigInt(lease.units);
    }
  }
  let untracked = total > tracked ? total - tracked : 0n;
  let since = rec.untrackedReservedSince ?? null;
  if (untracked === 0n) {
    since = null;
  } else if (since === null) {
    since = now;
  } else if (now - since >= UNTRACKED_RESERVATION_GRACE_MS) {
    untracked = 0n;
    since = null;
  }
  const next = (live + untracked).toString();
  const changed =
    next !== total.toString() ||
    since !== (rec.untrackedReservedSince ?? null) ||
    Object.keys(kept).length !== Object.keys(leases).length;
  rec.reservations = kept;
  rec.untrackedReservedSince = since;
  rec.reservedUnits = next;
  return changed;
}

/**
 * Keeps a reservation alive while its request runs. Returns a function that stops renewing.
 */
export function keepReservationAlive(
  store: ChannelStore,
  channelId: string,
  reservationId: string | undefined,
): () => void {
  if (!reservationId) return () => {};
  const timer = setInterval(() => {
    void store.renewReservation(channelId, reservationId).catch(() => {});
  }, RESERVATION_RENEW_INTERVAL_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Zero-config in-memory atomic store for unit tests and local end-to-end runs.
 */
export class InMemoryChannelStore implements ChannelStore {
  protected readonly channels = new Map<string, StoredChannelRecord>();
  protected readonly recentTxs: RecentTxRecord[] = [];
  protected totalRequests = 0;
  protected totalPromptTokens = 0;
  protected totalCompletionTokens = 0;
  protected readonly settledByAsset = new Map<string, bigint>();
  protected readonly claimedKeys = new Map<string, number>();
  protected daily: { day: string; counts: Record<string, number> } = { day: "", counts: {} };
  private nextClaimCleanupAt = 0;

  protected persist(): void {
    // No-op for pure in-memory store
  }

  async registerChannel(record: StoredChannelRecord): Promise<StoredChannelRecord> {
    const res = await this.registerChannelIfAbsent(record);
    if (!res.ok) {
      throw new Error(`ChannelAlreadyExistsError: channel ${record.channelId} is already registered`);
    }
    return res.record;
  }

  async registerChannelIfAbsent(record: StoredChannelRecord): Promise<RegisterChannelResult> {
    const existing = this.channels.get(record.channelId);
    if (existing) {
      return { ok: false, reason: "CHANNEL_ALREADY_EXISTS", existing: { ...existing } };
    }
    const copy: StoredChannelRecord = {
      ...record,
      billedUnits: record.billedUnits ?? "0",
      reservedUnits: record.reservedUnits ?? "0",
    };
    this.channels.set(record.channelId, copy);
    this.persist();
    return { ok: true, record: { ...copy } };
  }

  async getChannel(channelId: string): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    return rec ? { ...rec } : null;
  }

  async listChannels(): Promise<StoredChannelRecord[]> {
    return Array.from(this.channels.values()).map((r) => ({ ...r }));
  }

  async updateOnChainSnapshot(
    channelId: string,
    patch: Partial<
      Pick<
        StoredChannelRecord,
        "depositedUnits" | "withdrawnUnits" | "closeEffectiveAtLedger" | "status"
      >
    >,
  ): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    const updated: StoredChannelRecord = {
      ...rec,
      ...patch,
      status: further(rec.status, patch.status),
      closeEffectiveAtLedger: patch.closeEffectiveAtLedger ?? rec.closeEffectiveAtLedger,
      withdrawnUnits: larger(rec.withdrawnUnits, patch.withdrawnUnits),
      updatedAt: new Date().toISOString(),
    };
    this.channels.set(channelId, updated);
    this.persist();
    return { ...updated };
  }

  async compareAndSwapCommitment(
    channelId: string,
    newAmountUnits: bigint,
    signatureHex: string,
    tokensDelta: number = 0,
  ): Promise<CasCommitResult> {
    const rec = this.channels.get(channelId);
    if (!rec) {
      return { ok: false, reason: "CHANNEL_NOT_FOUND" };
    }
    if (rec.status !== "OPEN") {
      return {
        ok: false,
        reason: "CHANNEL_NOT_OPEN",
        currentCommittedUnits: rec.latestCommittedUnits,
      };
    }

    const current = BigInt(rec.latestCommittedUnits);
    const deposited = BigInt(rec.depositedUnits);

    if (newAmountUnits <= current) {
      return {
        ok: false,
        reason: "AMOUNT_NOT_INCREASING",
        currentCommittedUnits: rec.latestCommittedUnits,
      };
    }
    if (newAmountUnits > deposited) {
      return {
        ok: false,
        reason: "EXCEEDS_DEPOSIT",
        currentCommittedUnits: rec.latestCommittedUnits,
      };
    }

    const updated: StoredChannelRecord = {
      ...rec,
      latestCommittedUnits: newAmountUnits.toString(),
      latestSignatureHex: signatureHex,
      commitments: withCommitment(
        heldCommitments(rec),
        { units: newAmountUnits.toString(), signatureHex },
        BigInt(rec.billedUnits ?? "0"),
      ),
      tokensMetered: rec.tokensMetered + tokensDelta,
      updatedAt: new Date().toISOString(),
    };
    this.channels.set(channelId, updated);
    this.persist();
    return { ok: true, record: { ...updated } };
  }

  async renewReservation(channelId: string, reservationId: string): Promise<void> {
    const lease = this.channels.get(channelId)?.reservations?.[reservationId];
    if (!lease) return;
    lease.expiresAt = Date.now() + RESERVATION_TTL_MS;
    this.persist();
  }

  async releaseExpiredReservations(channelId: string): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    if (releaseExpired(rec, Date.now())) this.persist();
    return { ...rec };
  }

  async reserveBudget(
    channelId: string,
    amountUnits: bigint,
    reservationId?: string,
  ): Promise<ReserveBudgetResult> {
    const rec = this.channels.get(channelId);
    if (!rec) return { ok: false, reason: "CHANNEL_NOT_FOUND" };
    releaseExpired(rec, Date.now());
    if (rec.status !== "OPEN" || rec.closeEffectiveAtLedger !== null) {
      return { ok: false, reason: "CHANNEL_NOT_OPEN", record: { ...rec } };
    }
    const committed = BigInt(rec.latestCommittedUnits);
    const billed = BigInt(rec.billedUnits ?? "0");
    const reserved = BigInt(rec.reservedUnits ?? "0");
    if (billed + reserved + amountUnits > committed) {
      return { ok: false, reason: "INSUFFICIENT_COMMITTED_CREDIT", record: { ...rec } };
    }
    rec.reservedUnits = (reserved + amountUnits).toString();
    if (reservationId) {
      const previous = BigInt(rec.reservations?.[reservationId]?.units ?? "0");
      rec.reservations = {
        ...rec.reservations,
        [reservationId]: {
          units: (previous + amountUnits).toString(),
          expiresAt: Date.now() + RESERVATION_TTL_MS,
        },
      };
    }
    rec.updatedAt = new Date().toISOString();
    this.persist();
    return { ok: true, record: { ...rec } };
  }

  async reconcileBudget(
    channelId: string,
    reservedUnits: bigint,
    actualCostUnits: bigint,
    promptTokens: number,
    completionTokens: number,
    reservationId?: string,
  ): Promise<StoredChannelRecord | null> {
    if (promptTokens > 0 || completionTokens > 0) {
      await this.recordRequestMetrics(promptTokens, completionTokens);
    }
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    const prevReserved = BigInt(rec.reservedUnits ?? "0");
    // A lease that already expired has been released, so there is nothing left to subtract.
    const release = reservationId
      ? BigInt(rec.reservations?.[reservationId]?.units ?? "0")
      : reservedUnits;
    if (reservationId && rec.reservations) {
      const { [reservationId]: _released, ...remaining } = rec.reservations;
      rec.reservations = remaining;
    }
    const nextReserved = prevReserved > release ? prevReserved - release : 0n;
    const prevBilled = BigInt(rec.billedUnits ?? "0");
    rec.reservedUnits = nextReserved.toString();
    rec.billedUnits = (prevBilled + actualCostUnits).toString();
    rec.tokensMetered += promptTokens + completionTokens;
    rec.updatedAt = new Date().toISOString();
    this.persist();
    return { ...rec };
  }

  async markClosing(channelId: string): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    if (rec.status === "OPEN") {
      rec.status = "CLOSING";
      rec.updatedAt = new Date().toISOString();
      this.persist();
    }
    return { ...rec };
  }

  async incrementCloseSends(channelId: string, maxCloseSends: number): Promise<number> {
    const rec = this.channels.get(channelId);
    if (!rec) {
      throw new Error(`Channel not found: ${channelId}`);
    }
    if (rec.closeSends >= maxCloseSends) {
      throw new Error(
        `CloseSendLimitError: channel ${channelId} reached maxCloseSends (${maxCloseSends})`,
      );
    }
    rec.closeSends += 1;
    rec.updatedAt = new Date().toISOString();
    this.persist();
    return rec.closeSends;
  }

  async restoreOpen(channelId: string): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    if (rec.status === "CLOSING" && rec.closeEffectiveAtLedger === null) {
      rec.status = "OPEN";
      rec.updatedAt = new Date().toISOString();
      this.persist();
    }
    return { ...rec };
  }

  async prepareClose(
    channelId: string,
    maxCloseSends: number,
    allowExplicitSignatureOverride = false,
  ): Promise<PrepareCloseResult> {
    const rec = this.channels.get(channelId);
    if (!rec) return { ok: false, reason: "CHANNEL_NOT_FOUND" };
    if (rec.status === "CLOSED") {
      return { ok: false, reason: "ALREADY_CLOSED", record: { ...rec } };
    }
    if (!rec.latestSignatureHex && !allowExplicitSignatureOverride) {
      return { ok: false, reason: "NO_SIGNED_COMMITMENT", record: { ...rec } };
    }
    if (rec.closeSends >= maxCloseSends) {
      return { ok: false, reason: "CLOSE_SEND_LIMIT", record: { ...rec } };
    }
    rec.status = "CLOSING";
    rec.closeSends += 1;
    rec.updatedAt = new Date().toISOString();
    this.persist();
    return { ok: true, record: { ...rec } };
  }

  async recordSettle(
    channelId: string,
    newWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;

    const prevWithdrawn = BigInt(rec.withdrawnUnits);
    const delta = newWithdrawnUnits > prevWithdrawn ? newWithdrawnUnits - prevWithdrawn : 0n;
    rec.withdrawnUnits = larger(rec.withdrawnUnits, newWithdrawnUnits.toString());
    rec.updatedAt = new Date().toISOString();

    this.settledByAsset.set(
      rec.assetCode,
      (this.settledByAsset.get(rec.assetCode) ?? 0n) + delta,
    );
    this.pushTx(tx);
    this.persist();
    return { ...rec };
  }

  async recordClose(
    channelId: string,
    finalWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;

    const prevWithdrawn = BigInt(rec.withdrawnUnits);
    const delta = finalWithdrawnUnits > prevWithdrawn ? finalWithdrawnUnits - prevWithdrawn : 0n;
    rec.withdrawnUnits = larger(rec.withdrawnUnits, finalWithdrawnUnits.toString());
    rec.status = "CLOSED";
    rec.updatedAt = new Date().toISOString();

    this.settledByAsset.set(
      rec.assetCode,
      (this.settledByAsset.get(rec.assetCode) ?? 0n) + delta,
    );
    this.pushTx(tx);
    this.persist();
    return { ...rec };
  }

  async recordBilledUsage(
    channelId: string,
    costUnits: bigint,
    promptTokens: number,
    completionTokens: number,
  ): Promise<StoredChannelRecord | null> {
    await this.recordRequestMetrics(promptTokens, completionTokens);
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    const prevBilled = BigInt(rec.billedUnits ?? "0");
    rec.billedUnits = (prevBilled + costUnits).toString();
    rec.tokensMetered += promptTokens + completionTokens;
    rec.updatedAt = new Date().toISOString();
    this.persist();
    return { ...rec };
  }

  async recordRequestMetrics(promptTokens: number, completionTokens: number): Promise<void> {
    this.totalRequests += 1;
    this.totalPromptTokens += promptTokens;
    this.totalCompletionTokens += completionTokens;
    this.persist();
  }

  async getStats(network: L1Network): Promise<GatewayStats> {
    const channels = Array.from(this.channels.values());
    const settledRecord: Record<string, string> = {};
    for (const [asset, amount] of this.settledByAsset.entries()) {
      settledRecord[asset] = amount.toString();
    }
    return {
      network,
      totalChannels: channels.length,
      activeChannels: channels.filter((c) => c.status === "OPEN").length,
      totalRequests: this.totalRequests,
      totalPromptTokens: this.totalPromptTokens,
      totalCompletionTokens: this.totalCompletionTokens,
      totalSettledUnitsByAsset: settledRecord,
    };
  }

  async claimOnce(key: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    if (now >= this.nextClaimCleanupAt) {
      for (const [k, expiresAt] of this.claimedKeys) {
        if (now >= expiresAt) this.claimedKeys.delete(k);
      }
      this.nextClaimCleanupAt = now + 10_000;
    }
    if ((this.claimedKeys.get(key) ?? 0) > now) return false;
    this.claimedKeys.set(key, now + ttlMs);
    return true;
  }

  async countToday(key: string, add: number): Promise<number> {
    const day = today();
    if (this.daily.day !== day) this.daily = { day, counts: {} };
    const count = (this.daily.counts[key] ?? 0) + add;
    if (add !== 0) {
      this.daily.counts[key] = count;
      this.persist();
    }
    return count;
  }

  async getRecentTxs(limit: number = 25): Promise<RecentTxRecord[]> {
    return this.recentTxs.slice(0, limit);
  }

  async appendTx(tx: RecentTxRecord): Promise<void> {
    this.pushTx(tx);
    this.persist();
  }

  private pushTx(tx: RecentTxRecord): void {
    this.recentTxs.unshift(tx);
    if (this.recentTxs.length > 200) {
      this.recentTxs.length = 200;
    }
  }
}

interface PersistedDbSnapshot {
  channels: StoredChannelRecord[];
  recentTxs: RecentTxRecord[];
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  settledByAsset: Record<string, string>;
  daily: { day: string; counts: Record<string, number> };
  /** Requests that were used already, with the time until which each must be remembered. */
  claimedKeys: Record<string, number>;
}

/**
 * Lightweight file-backed persistent store for single-node local or VPS deployments
 * when REDIS_URL is not configured. Uses atomic unique-suffix 0600 temp-file + rename writes.
 */
export class FileBackedChannelStore extends InMemoryChannelStore {
  constructor(private readonly filePath: string) {
    super();
    this.loadFromDisk();
  }

  override async claimOnce(key: string, ttlMs: number): Promise<boolean> {
    const first = await super.claimOnce(key, ttlMs);
    if (first) this.persist();
    return first;
  }

  private loadFromDisk(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const raw = readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedDbSnapshot>;
      for (const ch of parsed.channels ?? []) {
        if (ch?.channelId) {
          this.channels.set(ch.channelId, {
            ...ch,
            billedUnits: ch.billedUnits ?? "0",
            reservedUnits: ch.reservedUnits ?? "0",
          });
        }
      }
      if (Array.isArray(parsed.recentTxs)) {
        this.recentTxs.push(...parsed.recentTxs.slice(0, 200));
      }
      this.totalRequests = Number(parsed.totalRequests ?? 0);
      this.totalPromptTokens = Number(parsed.totalPromptTokens ?? 0);
      this.totalCompletionTokens = Number(parsed.totalCompletionTokens ?? 0);
      for (const [asset, amt] of Object.entries(parsed.settledByAsset ?? {})) {
        this.settledByAsset.set(asset, BigInt(amt || "0"));
      }
      if (parsed.daily?.day && parsed.daily.counts) this.daily = parsed.daily;
      for (const [key, expiresAt] of Object.entries(parsed.claimedKeys ?? {})) {
        this.claimedKeys.set(key, expiresAt);
      }
    } catch (err) {
      console.warn(
        `[inferenx-gateway] Could not load local DB ${this.filePath}, starting fresh:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  protected override persist(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
      const settledByAsset: Record<string, string> = {};
      for (const [asset, amt] of this.settledByAsset.entries()) {
        settledByAsset[asset] = amt.toString();
      }
      const payload = JSON.stringify(
        {
          channels: Array.from(this.channels.values()),
          recentTxs: this.recentTxs,
          totalRequests: this.totalRequests,
          totalPromptTokens: this.totalPromptTokens,
          totalCompletionTokens: this.totalCompletionTokens,
          settledByAsset,
          daily: this.daily,
          claimedKeys: Object.fromEntries(this.claimedKeys),
        },
        null,
        2,
      );
      const tmp = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
      writeFileSync(tmp, payload, { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, this.filePath);
    } catch (err) {
      console.warn(
        `[inferenx-gateway] Could not persist local DB ${this.filePath}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}

/**
 * Shared Lua helpers for arbitrary-length non-negative integer string arithmetic.
 */
const LUA_BIGINT_HELPERS = `
local function stripZeros(s)
  local r = string.gsub(s or "0", "^0+", "")
  return (#r == 0) and "0" or r
end

local function cmpIntStr(a, b)
  a = stripZeros(a)
  b = stripZeros(b)
  if #a ~= #b then
    return #a > #b and 1 or -1
  end
  if a == b then return 0 end
  return a > b and 1 or -1
end

local function addIntStr(a, b)
  a = stripZeros(a)
  b = stripZeros(b)
  local i, j, carry = #a, #b, 0
  local out = {}
  while i > 0 or j > 0 or carry > 0 do
    local da = i > 0 and (string.byte(a, i) - 48) or 0
    local db = j > 0 and (string.byte(b, j) - 48) or 0
    local s = da + db + carry
    out[#out + 1] = string.char(48 + (s % 10))
    carry = math.floor(s / 10)
    i = i - 1
    j = j - 1
  end
  local rev = {}
  for k = #out, 1, -1 do rev[#rev + 1] = out[k] end
  return stripZeros(table.concat(rev))
end

local function subIntStrClamped(a, b)
  if cmpIntStr(a, b) <= 0 then return "0" end
  a = stripZeros(a)
  b = stripZeros(b)
  local i, j, borrow = #a, #b, 0
  local out = {}
  while i > 0 do
    local da = (string.byte(a, i) - 48) - borrow
    local db = j > 0 and (string.byte(b, j) - 48) or 0
    if da < db then
      da = da + 10
      borrow = 1
    else
      borrow = 0
    end
    out[#out + 1] = string.char(48 + (da - db))
    i = i - 1
    j = j - 1
  end
  local rev = {}
  for k = #out, 1, -1 do rev[#rev + 1] = out[k] end
  return stripZeros(table.concat(rev))
end
`;

/** Raises withdrawnUnits, never lowers it. Returns what it was before. */
const LUA_RAISE_WITHDRAWN = `
${LUA_BIGINT_HELPERS}
local before = redis.call("HGET", KEYS[1], "withdrawnUnits") or "0"
if cmpIntStr(ARGV[1], before) > 0 then
  redis.call("HSET", KEYS[1], "withdrawnUnits", stripZeros(ARGV[1]))
end
return before
`;

/** Moves a status forward, never back, in one step. */
const LUA_ADVANCE_STATUS = `
if redis.call("EXISTS", KEYS[1]) == 0 then return 0 end
local order = { OPEN = 0, CLOSING = 1, CLOSED = 2 }
local current = redis.call("HGET", KEYS[1], "status") or "OPEN"
if ARGV[1] ~= "" and order[ARGV[1]] > order[current] then
  redis.call("HSET", KEYS[1], "status", ARGV[1])
end
if ARGV[2] ~= "" then redis.call("HSET", KEYS[1], "closeEffectiveAtLedger", ARGV[2]) end
return 1
`;

const LUA_RESTORE_OPEN = `
local ledger = redis.call("HGET", KEYS[1], "closeEffectiveAtLedger") or ""
if redis.call("HGET", KEYS[1], "status") == "CLOSING" and ledger == "" then
  redis.call("HSET", KEYS[1], "status", "OPEN", "updatedAt", ARGV[1])
end
return 1
`;

const LUA_REGISTER_IF_ABSENT = `
local key = KEYS[1]
local indexKey = KEYS[2]
local channelId = ARGV[1]
if redis.call("EXISTS", key) == 1 then
  return {"EXISTS"}
end
local args = {}
for i = 2, #ARGV do
  args[#args + 1] = ARGV[i]
end
redis.call("HSET", key, unpack(args))
redis.call("SADD", indexKey, channelId)
return {"OK"}
`;

const LUA_CAS_COMMIT = `
${LUA_BIGINT_HELPERS}
local key = KEYS[1]
local newAmount = ARGV[1]
local newSig = ARGV[2]
local tokensDelta = tonumber(ARGV[3]) or 0
local updatedAt = ARGV[4]

if redis.call("EXISTS", key) == 0 then
  return {"ERR", "CHANNEL_NOT_FOUND", "0"}
end

local status = redis.call("HGET", key, "status")
local current = redis.call("HGET", key, "latestCommittedUnits") or "0"
local deposited = redis.call("HGET", key, "depositedUnits") or "0"

if status ~= "OPEN" then
  return {"ERR", "CHANNEL_NOT_OPEN", current}
end

if cmpIntStr(newAmount, current) <= 0 then
  return {"ERR", "AMOUNT_NOT_INCREASING", current}
end

if cmpIntStr(newAmount, deposited) > 0 then
  return {"ERR", "EXCEEDS_DEPOSIT", current}
end

-- Mirrors withCommitment in commitments.ts.
local held = {}
local rawHeld = redis.call("HGET", key, "commitments") or ""
local latestSig = redis.call("HGET", key, "latestSignatureHex") or ""
if rawHeld ~= "" then
  held = cjson.decode(rawHeld)
elseif latestSig ~= "" then
  held = { { units = current, signatureHex = latestSig } }
end
held[#held + 1] = { units = newAmount, signatureHex = newSig }
local billed = redis.call("HGET", key, "billedUnits") or "0"
local first = #held
for i = 1, #held do
  if cmpIntStr(held[i].units, billed) >= 0 then
    first = math.max(1, i - 1)
    break
  end
end
local kept = {}
for i = first, #held do
  if #kept < ${MAX_STORED_COMMITMENTS - 1} or i == #held then
    kept[#kept + 1] = held[i]
  end
end

redis.call("HSET", key,
  "commitments", cjson.encode(kept),
  "latestCommittedUnits", newAmount,
  "latestSignatureHex", newSig,
  "updatedAt", updatedAt
)
if tokensDelta > 0 then
  redis.call("HINCRBY", key, "tokensMetered", tokensDelta)
end
return {"OK", newAmount}
`;

/**
 * Mirrors `releaseExpired` above. Leases live in the `reservations` hash field as JSON.
 */
const LUA_RESERVATION_HELPERS = `
${LUA_BIGINT_HELPERS}
local function loadLeases(key)
  local raw = redis.call("HGET", key, "reservations")
  if not raw or raw == "" then return {} end
  return cjson.decode(raw)
end

local function saveLeases(key, leases)
  if next(leases) == nil then
    redis.call("HDEL", key, "reservations")
  else
    redis.call("HSET", key, "reservations", cjson.encode(leases))
  end
end

local function releaseExpired(key, now)
  local leases = loadLeases(key)
  local total = redis.call("HGET", key, "reservedUnits") or "0"
  local tracked, live, kept = "0", "0", {}
  for id, lease in pairs(leases) do
    tracked = addIntStr(tracked, lease.units)
    if tonumber(lease.expiresAt) > now then
      kept[id] = lease
      live = addIntStr(live, lease.units)
    end
  end
  local untracked = subIntStrClamped(total, tracked)
  local since = tonumber(redis.call("HGET", key, "untrackedReservedSince") or "")
  if untracked == "0" then
    since = nil
  elseif not since then
    since = now
  elseif now - since >= ${UNTRACKED_RESERVATION_GRACE_MS} then
    untracked = "0"
    since = nil
  end
  if since then
    redis.call("HSET", key, "untrackedReservedSince", string.format("%.0f", since))
  else
    redis.call("HDEL", key, "untrackedReservedSince")
  end
  saveLeases(key, kept)
  local reserved = addIntStr(live, untracked)
  redis.call("HSET", key, "reservedUnits", reserved)
  return kept, reserved
end
`;

const LUA_RELEASE_EXPIRED = `
${LUA_RESERVATION_HELPERS}
if redis.call("EXISTS", KEYS[1]) == 0 then return "0" end
local _, reserved = releaseExpired(KEYS[1], tonumber(ARGV[1]))
return reserved
`;

const LUA_RENEW_RESERVATION = `
${LUA_RESERVATION_HELPERS}
local leases = loadLeases(KEYS[1])
local lease = leases[ARGV[1]]
if lease then
  lease.expiresAt = ARGV[2]
  saveLeases(KEYS[1], leases)
end
return 1
`;

const LUA_RESERVE_BUDGET = `
${LUA_RESERVATION_HELPERS}
local key = KEYS[1]
local amount = ARGV[1]
local updatedAt = ARGV[2]
local reservationId = ARGV[3]
local now = tonumber(ARGV[4])
local expiresAt = ARGV[5]

if redis.call("EXISTS", key) == 0 then
  return {"ERR", "CHANNEL_NOT_FOUND"}
end

local leases, reserved = releaseExpired(key, now)

local status = redis.call("HGET", key, "status")
local closeLedger = redis.call("HGET", key, "closeEffectiveAtLedger") or ""
if status ~= "OPEN" or closeLedger ~= "" then
  return {"ERR", "CHANNEL_NOT_OPEN"}
end

local committed = redis.call("HGET", key, "latestCommittedUnits") or "0"
local billed = redis.call("HGET", key, "billedUnits") or "0"
local projected = addIntStr(addIntStr(billed, reserved), amount)

if cmpIntStr(projected, committed) > 0 then
  return {"ERR", "INSUFFICIENT_COMMITTED_CREDIT"}
end

if reservationId ~= "" then
  local previous = leases[reservationId] and leases[reservationId].units or "0"
  leases[reservationId] = { units = addIntStr(previous, amount), expiresAt = expiresAt }
  saveLeases(key, leases)
end

local nextReserved = addIntStr(reserved, amount)
redis.call("HSET", key, "reservedUnits", nextReserved, "updatedAt", updatedAt)
return {"OK", nextReserved}
`;

const LUA_RECONCILE_BUDGET = `
${LUA_RESERVATION_HELPERS}
local key = KEYS[1]
local release = ARGV[1]
local actualCost = ARGV[2]
local tokensDelta = tonumber(ARGV[3]) or 0
local updatedAt = ARGV[4]
local reservationId = ARGV[5]

if redis.call("EXISTS", key) == 0 then
  return {"ERR", "CHANNEL_NOT_FOUND"}
end

if reservationId ~= "" then
  -- A lease that already expired has been released, so there is nothing left to subtract.
  local leases = loadLeases(key)
  release = leases[reservationId] and leases[reservationId].units or "0"
  leases[reservationId] = nil
  saveLeases(key, leases)
end

local prevReserved = redis.call("HGET", key, "reservedUnits") or "0"
local prevBilled = redis.call("HGET", key, "billedUnits") or "0"
local nextReserved = subIntStrClamped(prevReserved, release)
local nextBilled = addIntStr(prevBilled, actualCost)

redis.call("HSET", key,
  "reservedUnits", nextReserved,
  "billedUnits", nextBilled,
  "updatedAt", updatedAt
)
if tokensDelta > 0 then
  redis.call("HINCRBY", key, "tokensMetered", tokensDelta)
end
return {"OK", nextBilled}
`;

const LUA_PREPARE_CLOSE = `
local key = KEYS[1]
local maxCloseSends = tonumber(ARGV[1]) or 10
local updatedAt = ARGV[2]
local allowSigOverride = ARGV[3] == "1"

if redis.call("EXISTS", key) == 0 then
  return {"ERR", "CHANNEL_NOT_FOUND"}
end

local status = redis.call("HGET", key, "status")
if status == "CLOSED" then
  return {"ERR", "ALREADY_CLOSED"}
end

local sig = redis.call("HGET", key, "latestSignatureHex") or ""
if sig == "" and not allowSigOverride then
  return {"ERR", "NO_SIGNED_COMMITMENT"}
end

local closeSends = tonumber(redis.call("HGET", key, "closeSends") or "0")
if closeSends >= maxCloseSends then
  return {"ERR", "CLOSE_SEND_LIMIT"}
end

redis.call("HSET", key, "status", "CLOSING", "updatedAt", updatedAt)
local nextSends = redis.call("HINCRBY", key, "closeSends", 1)
return {"OK", tostring(nextSends)}
`;

export class RedisChannelStore implements ChannelStore {
  private readonly redis: Redis;
  private readonly keyPrefix: string;

  constructor(redisUrlOrClient: string | Redis, network: L1Network = "testnet") {
    this.redis =
      typeof redisUrlOrClient === "string" ? new Redis(redisUrlOrClient) : redisUrlOrClient;
    this.keyPrefix = `inferenx:${network}`;
  }

  private channelKey(channelId: string): string {
    return `${this.keyPrefix}:channel:${channelId}`;
  }

  private get channelsIndexKey(): string {
    return `${this.keyPrefix}:channels:index`;
  }

  private get globalStatsKey(): string {
    return `${this.keyPrefix}:stats:global`;
  }

  private get settledByAssetKey(): string {
    return `${this.keyPrefix}:stats:settledByAsset`;
  }

  private get recentTxsKey(): string {
    return `${this.keyPrefix}:txs:recent`;
  }

  async registerChannel(record: StoredChannelRecord): Promise<StoredChannelRecord> {
    const res = await this.registerChannelIfAbsent(record);
    if (!res.ok) {
      throw new Error(`ChannelAlreadyExistsError: channel ${record.channelId} is already registered`);
    }
    return res.record;
  }

  async registerChannelIfAbsent(record: StoredChannelRecord): Promise<RegisterChannelResult> {
    const key = this.channelKey(record.channelId);
    const serialized = this.serialize({
      ...record,
      billedUnits: record.billedUnits ?? "0",
      reservedUnits: record.reservedUnits ?? "0",
    });
    const flatArgs: string[] = [record.channelId];
    for (const [k, v] of Object.entries(serialized)) {
      flatArgs.push(k, v);
    }
    const res = (await this.redis.eval(
      LUA_REGISTER_IF_ABSENT,
      2,
      key,
      this.channelsIndexKey,
      ...flatArgs,
    )) as [string];
    if (res[0] === "EXISTS") {
      const existing = await this.getChannel(record.channelId);
      if (existing) {
        return { ok: false, reason: "CHANNEL_ALREADY_EXISTS", existing };
      }
    }
    return {
      ok: true,
      record: {
        ...record,
        billedUnits: record.billedUnits ?? "0",
        reservedUnits: record.reservedUnits ?? "0",
      },
    };
  }

  async getChannel(channelId: string): Promise<StoredChannelRecord | null> {
    const raw = await this.redis.hgetall(this.channelKey(channelId));
    if (!raw || Object.keys(raw).length === 0) return null;
    return this.deserialize(raw);
  }

  async listChannels(): Promise<StoredChannelRecord[]> {
    const ids = await this.redis.smembers(this.channelsIndexKey);
    const records = await Promise.all(ids.map((id) => this.getChannel(id)));
    return records.filter((r): r is StoredChannelRecord => r !== null);
  }

  async updateOnChainSnapshot(
    channelId: string,
    patch: Partial<
      Pick<
        StoredChannelRecord,
        "depositedUnits" | "withdrawnUnits" | "closeEffectiveAtLedger" | "status"
      >
    >,
  ): Promise<StoredChannelRecord | null> {
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const fields: Record<string, string> = { updatedAt: new Date().toISOString() };
    if (patch.depositedUnits !== undefined) fields.depositedUnits = patch.depositedUnits;
    if (patch.withdrawnUnits !== undefined) await this.raiseWithdrawn(channelId, BigInt(patch.withdrawnUnits));
    await this.redis.hset(this.channelKey(channelId), fields);
    await this.redis.eval(
      LUA_ADVANCE_STATUS,
      1,
      this.channelKey(channelId),
      patch.status ?? "",
      String(patch.closeEffectiveAtLedger ?? ""),
    );
    return this.getChannel(channelId);
  }

  async compareAndSwapCommitment(
    channelId: string,
    newAmountUnits: bigint,
    signatureHex: string,
    tokensDelta: number = 0,
  ): Promise<CasCommitResult> {
    const res = (await this.redis.eval(
      LUA_CAS_COMMIT,
      1,
      this.channelKey(channelId),
      newAmountUnits.toString(),
      signatureHex,
      String(tokensDelta),
      new Date().toISOString(),
    )) as [string, string, string?];

    if (res[0] === "OK") {
      const updated = await this.getChannel(channelId);
      if (!updated) return { ok: false, reason: "CHANNEL_NOT_FOUND" };
      return { ok: true, record: updated };
    }

    return {
      ok: false,
      reason: res[1] as
        | "CHANNEL_NOT_FOUND"
        | "CHANNEL_NOT_OPEN"
        | "AMOUNT_NOT_INCREASING"
        | "EXCEEDS_DEPOSIT",
      currentCommittedUnits: res[2],
    };
  }

  async renewReservation(channelId: string, reservationId: string): Promise<void> {
    await this.redis.eval(
      LUA_RENEW_RESERVATION,
      1,
      this.channelKey(channelId),
      reservationId,
      String(Date.now() + RESERVATION_TTL_MS),
    );
  }

  async releaseExpiredReservations(channelId: string): Promise<StoredChannelRecord | null> {
    await this.redis.eval(
      LUA_RELEASE_EXPIRED,
      1,
      this.channelKey(channelId),
      String(Date.now()),
    );
    return this.getChannel(channelId);
  }

  async reserveBudget(
    channelId: string,
    amountUnits: bigint,
    reservationId?: string,
  ): Promise<ReserveBudgetResult> {
    const now = Date.now();
    const res = (await this.redis.eval(
      LUA_RESERVE_BUDGET,
      1,
      this.channelKey(channelId),
      amountUnits.toString(),
      new Date(now).toISOString(),
      reservationId ?? "",
      String(now),
      String(now + RESERVATION_TTL_MS),
    )) as [string, string];

    const record = await this.getChannel(channelId);
    if (res[0] === "OK" && record) {
      return { ok: true, record };
    }
    return {
      ok: false,
      reason: res[1] as "CHANNEL_NOT_FOUND" | "CHANNEL_NOT_OPEN" | "INSUFFICIENT_COMMITTED_CREDIT",
      record: record ?? undefined,
    };
  }

  async reconcileBudget(
    channelId: string,
    reservedUnits: bigint,
    actualCostUnits: bigint,
    promptTokens: number,
    completionTokens: number,
    reservationId?: string,
  ): Promise<StoredChannelRecord | null> {
    if (promptTokens > 0 || completionTokens > 0) {
      await this.recordRequestMetrics(promptTokens, completionTokens);
    }
    const res = (await this.redis.eval(
      LUA_RECONCILE_BUDGET,
      1,
      this.channelKey(channelId),
      reservedUnits.toString(),
      actualCostUnits.toString(),
      String(promptTokens + completionTokens),
      new Date().toISOString(),
      reservationId ?? "",
    )) as [string, string];
    if (res[0] !== "OK") return null;
    return this.getChannel(channelId);
  }

  async markClosing(channelId: string): Promise<StoredChannelRecord | null> {
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    if (existing.status === "OPEN") {
      await this.redis.hset(
        this.channelKey(channelId),
        "status",
        "CLOSING",
        "updatedAt",
        new Date().toISOString(),
      );
      existing.status = "CLOSING";
    }
    return existing;
  }

  async incrementCloseSends(channelId: string, maxCloseSends: number): Promise<number> {
    const res = await this.prepareClose(channelId, maxCloseSends);
    if (!res.ok) {
      if (res.reason === "CLOSE_SEND_LIMIT") {
        throw new Error(
          `CloseSendLimitError: channel ${channelId} reached maxCloseSends (${maxCloseSends})`,
        );
      }
      throw new Error(`Close prepare failed for ${channelId}: ${res.reason}`);
    }
    return res.record.closeSends;
  }

  async restoreOpen(channelId: string): Promise<StoredChannelRecord | null> {
    await this.redis.eval(LUA_RESTORE_OPEN, 1, this.channelKey(channelId), new Date().toISOString());
    return this.getChannel(channelId);
  }

  async prepareClose(
    channelId: string,
    maxCloseSends: number,
    allowExplicitSignatureOverride = false,
  ): Promise<PrepareCloseResult> {
    const res = (await this.redis.eval(
      LUA_PREPARE_CLOSE,
      1,
      this.channelKey(channelId),
      String(maxCloseSends),
      new Date().toISOString(),
      allowExplicitSignatureOverride ? "1" : "0",
    )) as [string, string];
    const record = await this.getChannel(channelId);
    if (res[0] === "OK" && record) {
      return { ok: true, record };
    }
    return {
      ok: false,
      reason: res[1] as
        | "CHANNEL_NOT_FOUND"
        | "ALREADY_CLOSED"
        | "NO_SIGNED_COMMITMENT"
        | "CLOSE_SEND_LIMIT",
      record: record ?? undefined,
    };
  }

  async recordSettle(
    channelId: string,
    newWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const prev = await this.raiseWithdrawn(channelId, newWithdrawnUnits);
    const delta = newWithdrawnUnits > prev ? newWithdrawnUnits - prev : 0n;

    await this.redis.hset(this.channelKey(channelId), "updatedAt", new Date().toISOString());
    await this.incrementSettledAsset(existing.assetCode, delta);
    await this.pushTx(tx);
    return this.getChannel(channelId);
  }

  async recordClose(
    channelId: string,
    finalWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const prev = await this.raiseWithdrawn(channelId, finalWithdrawnUnits);
    const delta = finalWithdrawnUnits > prev ? finalWithdrawnUnits - prev : 0n;

    await this.redis.hset(
      this.channelKey(channelId),
      "status",
      "CLOSED",
      "updatedAt",
      new Date().toISOString(),
    );
    await this.incrementSettledAsset(existing.assetCode, delta);
    await this.pushTx(tx);
    return this.getChannel(channelId);
  }

  async recordBilledUsage(
    channelId: string,
    costUnits: bigint,
    promptTokens: number,
    completionTokens: number,
  ): Promise<StoredChannelRecord | null> {
    return this.reconcileBudget(channelId, 0n, costUnits, promptTokens, completionTokens);
  }

  async recordRequestMetrics(promptTokens: number, completionTokens: number): Promise<void> {
    await this.redis
      .multi()
      .hincrby(this.globalStatsKey, "totalRequests", 1)
      .hincrby(this.globalStatsKey, "totalPromptTokens", promptTokens)
      .hincrby(this.globalStatsKey, "totalCompletionTokens", completionTokens)
      .exec();
  }

  async getStats(network: L1Network): Promise<GatewayStats> {
    const [channels, rawStats] = await Promise.all([
      this.listChannels(),
      this.redis.hgetall(this.globalStatsKey),
    ]);
    const settledRaw = await this.redis.hgetall(this.settledByAssetKey);
    return {
      network,
      totalChannels: channels.length,
      activeChannels: channels.filter((c) => c.status === "OPEN").length,
      totalRequests: Number(rawStats.totalRequests ?? "0"),
      totalPromptTokens: Number(rawStats.totalPromptTokens ?? "0"),
      totalCompletionTokens: Number(rawStats.totalCompletionTokens ?? "0"),
      totalSettledUnitsByAsset: settledRaw,
    };
  }

  private async raiseWithdrawn(channelId: string, units: bigint): Promise<bigint> {
    return BigInt(String(await this.redis.eval(LUA_RAISE_WITHDRAWN, 1, this.channelKey(channelId), units.toString())));
  }

  async countToday(key: string, add: number): Promise<number> {
    const name = `${this.keyPrefix}:daily:${today()}:${key}`;
    if (add === 0) return Number((await this.redis.get(name)) ?? 0);
    const count = await this.redis.incrby(name, add);
    await this.redis.expire(name, 2 * 86_400);
    return count;
  }

  async claimOnce(key: string, ttlMs: number): Promise<boolean> {
    const res = await this.redis.set(`${this.keyPrefix}:once:${key}`, "1", "PX", ttlMs, "NX");
    return res === "OK";
  }

  async getRecentTxs(limit: number = 25): Promise<RecentTxRecord[]> {
    const items = await this.redis.lrange(this.recentTxsKey, 0, limit - 1);
    return items.map((s) => JSON.parse(s) as RecentTxRecord);
  }

  async appendTx(tx: RecentTxRecord): Promise<void> {
    await this.pushTx(tx);
  }

  async closeConnection(): Promise<void> {
    await this.redis.quit();
  }

  private async incrementSettledAsset(assetCode: string, delta: bigint): Promise<void> {
    if (delta <= 0n) return;
    const current = BigInt((await this.redis.hget(this.settledByAssetKey, assetCode)) ?? "0");
    await this.redis.hset(this.settledByAssetKey, assetCode, (current + delta).toString());
  }

  private async pushTx(tx: RecentTxRecord): Promise<void> {
    await this.redis
      .multi()
      .lpush(this.recentTxsKey, JSON.stringify(tx))
      .ltrim(this.recentTxsKey, 0, 199)
      .exec();
  }

  private serialize(r: StoredChannelRecord): Record<string, string> {
    return {
      channelId: r.channelId,
      network: r.network,
      token: r.token,
      assetCode: r.assetCode,
      funder: r.funder,
      recipient: r.recipient,
      commitmentKey: r.commitmentKey,
      depositedUnits: r.depositedUnits,
      withdrawnUnits: r.withdrawnUnits,
      latestCommittedUnits: r.latestCommittedUnits,
      latestSignatureHex: r.latestSignatureHex,
      status: r.status,
      refundWaitingPeriodLedgers: String(r.refundWaitingPeriodLedgers),
      closeEffectiveAtLedger: r.closeEffectiveAtLedger === null ? "" : String(r.closeEffectiveAtLedger),
      closeSends: String(r.closeSends),
      billedUnits: r.billedUnits ?? "0",
      reservedUnits: r.reservedUnits ?? "0",
      tokensMetered: String(r.tokensMetered),
      updatedAt: r.updatedAt,
    };
  }

  private deserialize(raw: Record<string, string>): StoredChannelRecord {
    return {
      channelId: raw.channelId ?? "",
      network: (raw.network === "mainnet" ? "mainnet" : "testnet") as L1Network,
      token: raw.token ?? "",
      assetCode: raw.assetCode ?? "",
      funder: raw.funder ?? "",
      recipient: raw.recipient ?? "",
      commitmentKey: raw.commitmentKey ?? "",
      depositedUnits: raw.depositedUnits ?? "0",
      withdrawnUnits: raw.withdrawnUnits ?? "0",
      latestCommittedUnits: raw.latestCommittedUnits ?? "0",
      latestSignatureHex: raw.latestSignatureHex ?? "",
      ...(raw.commitments
        ? { commitments: JSON.parse(raw.commitments) as SignedCommitment[] }
        : {}),
      status: (raw.status as ChannelStatus) ?? "OPEN",
      refundWaitingPeriodLedgers: Number(raw.refundWaitingPeriodLedgers ?? "0"),
      closeEffectiveAtLedger:
        raw.closeEffectiveAtLedger && raw.closeEffectiveAtLedger !== ""
          ? Number(raw.closeEffectiveAtLedger)
          : null,
      closeSends: Number(raw.closeSends ?? "0"),
      billedUnits: raw.billedUnits ?? "0",
      reservedUnits: raw.reservedUnits ?? "0",
      tokensMetered: Number(raw.tokensMetered ?? "0"),
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
    };
  }
}
