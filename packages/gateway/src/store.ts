import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { GatewayStats, L1Network } from "@inferenx/shared";
import { Redis } from "ioredis";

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
  status: ChannelStatus;
  refundWaitingPeriodLedgers: number;
  closeEffectiveAtLedger: number | null;
  closeSends: number;
  billedUnits?: string;
  tokensMetered: number;
  updatedAt: string;
}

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

export interface ChannelStore {
  registerChannel(record: StoredChannelRecord): Promise<StoredChannelRecord>;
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
  markClosing(channelId: string): Promise<StoredChannelRecord | null>;
  incrementCloseSends(channelId: string, maxCloseSends: number): Promise<number>;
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
  getStats(network: L1Network): Promise<GatewayStats>;
  getRecentTxs(limit?: number): Promise<RecentTxRecord[]>;
  closeConnection?(): Promise<void>;
}

/**
 * Zero-config in-memory atomic store for unit tests and local judge E2E runs.
 */
export class InMemoryChannelStore implements ChannelStore {
  protected readonly channels = new Map<string, StoredChannelRecord>();
  protected readonly recentTxs: RecentTxRecord[] = [];
  protected totalRequests = 0;
  protected totalPromptTokens = 0;
  protected totalCompletionTokens = 0;
  protected readonly settledByAsset = new Map<string, bigint>();

  protected persist(): void {
    // No-op for pure in-memory store
  }

  async registerChannel(record: StoredChannelRecord): Promise<StoredChannelRecord> {
    const copy = { ...record, billedUnits: record.billedUnits ?? "0" };
    this.channels.set(record.channelId, copy);
    this.persist();
    return copy;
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
      tokensMetered: rec.tokensMetered + tokensDelta,
      updatedAt: new Date().toISOString(),
    };
    this.channels.set(channelId, updated);
    this.persist();
    return { ok: true, record: { ...updated } };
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

  async recordSettle(
    channelId: string,
    newWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;

    const prevWithdrawn = BigInt(rec.withdrawnUnits);
    const delta = newWithdrawnUnits > prevWithdrawn ? newWithdrawnUnits - prevWithdrawn : 0n;
    rec.withdrawnUnits = newWithdrawnUnits.toString();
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
    rec.withdrawnUnits = finalWithdrawnUnits.toString();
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
    let activeChannels = 0;
    for (const rec of this.channels.values()) {
      if (rec.status === "OPEN") activeChannels += 1;
    }

    const totalSettledUnitsByAsset: Record<string, string> = {};
    for (const [asset, amt] of this.settledByAsset.entries()) {
      totalSettledUnitsByAsset[asset] = amt.toString();
    }

    return {
      network,
      totalChannels: this.channels.size,
      activeChannels,
      totalRequests: this.totalRequests,
      totalPromptTokens: this.totalPromptTokens,
      totalCompletionTokens: this.totalCompletionTokens,
      totalSettledUnitsByAsset,
    };
  }

  async getRecentTxs(limit: number = 25): Promise<RecentTxRecord[]> {
    return this.recentTxs.slice(0, limit);
  }

  private pushTx(tx: RecentTxRecord): void {
    this.recentTxs.unshift(tx);
    if (this.recentTxs.length > 100) {
      this.recentTxs.length = 100;
    }
  }
}



/**
 * Local file-backed persistent store so channels, commitments, and stats survive
 * local gateway restarts without requiring a Redis daemon.
 */
export class FileBackedChannelStore extends InMemoryChannelStore {
  constructor(private readonly filePath: string) {
    super();
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.filePath, "utf8")) as {
        channels?: StoredChannelRecord[];
        recentTxs?: RecentTxRecord[];
        totalRequests?: number;
        totalPromptTokens?: number;
        totalCompletionTokens?: number;
        settledByAsset?: Record<string, string>;
      };
      for (const ch of raw.channels ?? []) {
        this.channels.set(ch.channelId, ch);
      }
      if (Array.isArray(raw.recentTxs)) {
        this.recentTxs.push(...raw.recentTxs.slice(0, 100));
      }
      this.totalRequests = raw.totalRequests ?? 0;
      this.totalPromptTokens = raw.totalPromptTokens ?? 0;
      this.totalCompletionTokens = raw.totalCompletionTokens ?? 0;
      for (const [asset, amt] of Object.entries(raw.settledByAsset ?? {})) {
        this.settledByAsset.set(asset, BigInt(amt));
      }
    } catch (err) {
      console.warn(
        `[inferenx-gateway] Could not load local DB ${this.filePath}; starting fresh:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  protected override persist(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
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
        },
        null,
        2,
      );
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, payload, "utf8");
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
 * Atomic Lua compare-and-swap script for strictly monotonic cumulative commitments in Redis.
 * Compares arbitrary-length non-negative integer strings cleanly without Lua 53-bit float loss.
 */
const LUA_CAS_COMMIT = `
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

local function cmpIntStr(a, b)
  if #a ~= #b then
    return #a > #b and 1 or -1
  end
  if a == b then return 0 end
  return a > b and 1 or -1
end

if cmpIntStr(newAmount, current) <= 0 then
  return {"ERR", "AMOUNT_NOT_INCREASING", current}
end

if cmpIntStr(newAmount, deposited) > 0 then
  return {"ERR", "EXCEEDS_DEPOSIT", current}
end

redis.call("HSET", key,
  "latestCommittedUnits", newAmount,
  "latestSignatureHex", newSig,
  "updatedAt", updatedAt
)
if tokensDelta > 0 then
  redis.call("HINCRBY", key, "tokensMetered", tokensDelta)
end
return {"OK", newAmount}
`;

export class RedisChannelStore implements ChannelStore {
  private readonly redis: Redis;

  constructor(redisUrlOrClient: string | Redis) {
    this.redis =
      typeof redisUrlOrClient === "string" ? new Redis(redisUrlOrClient) : redisUrlOrClient;
  }

  private channelKey(channelId: string): string {
    return `inferenx:channel:${channelId}`;
  }

  async registerChannel(record: StoredChannelRecord): Promise<StoredChannelRecord> {
    const key = this.channelKey(record.channelId);
    await this.redis.hset(key, this.serialize(record));
    await this.redis.sadd("inferenx:channels:index", record.channelId);
    return { ...record };
  }

  async getChannel(channelId: string): Promise<StoredChannelRecord | null> {
    const raw = await this.redis.hgetall(this.channelKey(channelId));
    if (!raw || Object.keys(raw).length === 0) return null;
    return this.deserialize(raw);
  }

  async listChannels(): Promise<StoredChannelRecord[]> {
    const ids = await this.redis.smembers("inferenx:channels:index");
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
    const updated: StoredChannelRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.redis.hset(this.channelKey(channelId), this.serialize(updated));
    return updated;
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
    const current = Number((await this.redis.hget(this.channelKey(channelId), "closeSends")) ?? "0");
    if (current >= maxCloseSends) {
      throw new Error(
        `CloseSendLimitError: channel ${channelId} reached maxCloseSends (${maxCloseSends})`,
      );
    }
    return this.redis.hincrby(this.channelKey(channelId), "closeSends", 1);
  }

  async recordSettle(
    channelId: string,
    newWithdrawnUnits: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const prev = BigInt(existing.withdrawnUnits);
    const delta = newWithdrawnUnits > prev ? newWithdrawnUnits - prev : 0n;

    await this.redis.hset(
      this.channelKey(channelId),
      "withdrawnUnits",
      newWithdrawnUnits.toString(),
      "updatedAt",
      new Date().toISOString(),
    );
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
    const prev = BigInt(existing.withdrawnUnits);
    const delta = finalWithdrawnUnits > prev ? finalWithdrawnUnits - prev : 0n;

    await this.redis.hset(
      this.channelKey(channelId),
      "withdrawnUnits",
      finalWithdrawnUnits.toString(),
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
    await this.recordRequestMetrics(promptTokens, completionTokens);
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const nextBilled = (BigInt(existing.billedUnits ?? "0") + costUnits).toString();
    const nextTokens = existing.tokensMetered + promptTokens + completionTokens;
    await this.redis.hset(
      this.channelKey(channelId),
      "billedUnits",
      nextBilled,
      "tokensMetered",
      String(nextTokens),
      "updatedAt",
      new Date().toISOString(),
    );
    return this.getChannel(channelId);
  }

  async recordRequestMetrics(promptTokens: number, completionTokens: number): Promise<void> {
    await this.redis
      .multi()
      .hincrby("inferenx:stats:global", "totalRequests", 1)
      .hincrby("inferenx:stats:global", "totalPromptTokens", promptTokens)
      .hincrby("inferenx:stats:global", "totalCompletionTokens", completionTokens)
      .exec();
  }

  async getStats(network: L1Network): Promise<GatewayStats> {
    const [channels, rawStats] = await Promise.all([
      this.listChannels(),
      this.redis.hgetall("inferenx:stats:global"),
    ]);

    const activeChannels = channels.filter((c) => c.status === "OPEN").length;
    const totalSettledUnitsByAsset: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawStats)) {
      if (k.startsWith("totalSettledUnits:")) {
        totalSettledUnitsByAsset[k.slice("totalSettledUnits:".length)] = v;
      }
    }

    return {
      network,
      totalChannels: channels.length,
      activeChannels,
      totalRequests: Number(rawStats.totalRequests ?? "0"),
      totalPromptTokens: Number(rawStats.totalPromptTokens ?? "0"),
      totalCompletionTokens: Number(rawStats.totalCompletionTokens ?? "0"),
      totalSettledUnitsByAsset,
    };
  }

  async getRecentTxs(limit: number = 25): Promise<RecentTxRecord[]> {
    const items = await this.redis.lrange("inferenx:txs:recent", 0, limit - 1);
    return items.map((i) => JSON.parse(i) as RecentTxRecord);
  }

  async closeConnection(): Promise<void> {
    await this.redis.quit();
  }

  private async incrementSettledAsset(assetCode: string, delta: bigint): Promise<void> {
    if (delta <= 0n) return;
    const field = `totalSettledUnits:${assetCode}`;
    const prev = BigInt((await this.redis.hget("inferenx:stats:global", field)) ?? "0");
    await this.redis.hset("inferenx:stats:global", field, (prev + delta).toString());
  }

  private async pushTx(tx: RecentTxRecord): Promise<void> {
    await this.redis
      .multi()
      .lpush("inferenx:txs:recent", JSON.stringify(tx))
      .ltrim("inferenx:txs:recent", 0, 99)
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
      closeEffectiveAtLedger:
        r.closeEffectiveAtLedger === null ? "" : String(r.closeEffectiveAtLedger),
      closeSends: String(r.closeSends),
      billedUnits: r.billedUnits ?? "0",
      tokensMetered: String(r.tokensMetered),
      updatedAt: r.updatedAt,
    };
  }

  private deserialize(raw: Record<string, string>): StoredChannelRecord {
    return {
      channelId: raw.channelId ?? "",
      network: raw.network === "mainnet" ? "mainnet" : "testnet",
      token: raw.token ?? "",
      assetCode: raw.assetCode ?? "USDC",
      funder: raw.funder ?? "",
      recipient: raw.recipient ?? "",
      commitmentKey: raw.commitmentKey ?? "",
      depositedUnits: raw.depositedUnits ?? "0",
      withdrawnUnits: raw.withdrawnUnits ?? "0",
      latestCommittedUnits: raw.latestCommittedUnits ?? "0",
      latestSignatureHex: raw.latestSignatureHex ?? "",
      status: (raw.status as ChannelStatus) ?? "OPEN",
      refundWaitingPeriodLedgers: Number(raw.refundWaitingPeriodLedgers ?? "0"),
      closeEffectiveAtLedger:
        raw.closeEffectiveAtLedger && raw.closeEffectiveAtLedger.length > 0
          ? Number(raw.closeEffectiveAtLedger)
          : null,
      closeSends: Number(raw.closeSends ?? "0"),
      billedUnits: raw.billedUnits ?? "0",
      tokensMetered: Number(raw.tokensMetered ?? "0"),
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
    };
  }
}
