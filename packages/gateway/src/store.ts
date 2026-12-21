import type { GatewayStats, StellarNetwork } from "@inferenx/shared";
import { Redis } from "ioredis";

export type ChannelStatus = "OPEN" | "CLOSING" | "CLOSED";

export interface StoredChannelRecord {
  channelId: string;
  network: StellarNetwork;
  token: string;
  assetCode: string;
  funder: string;
  recipient: string;
  commitmentKey: string;
  depositedStroops: string;
  withdrawnStroops: string;
  latestCommittedStroops: string;
  latestSignatureHex: string;
  status: ChannelStatus;
  refundWaitingPeriodLedgers: number;
  closeEffectiveAtLedger: number | null;
  closeSends: number;
  billedStroops?: string;
  tokensMetered: number;
  updatedAt: string;
}

export interface RecentTxRecord {
  type: "open" | "top_up" | "settle" | "close" | "dispute";
  channelId: string;
  assetCode: string;
  amountStroops: string;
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
      currentCommittedStroops?: string;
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
        "depositedStroops" | "withdrawnStroops" | "closeEffectiveAtLedger" | "status"
      >
    >,
  ): Promise<StoredChannelRecord | null>;
  compareAndSwapCommitment(
    channelId: string,
    newAmountStroops: bigint,
    signatureHex: string,
    tokensDelta?: number,
  ): Promise<CasCommitResult>;
  markClosing(channelId: string): Promise<StoredChannelRecord | null>;
  incrementCloseSends(channelId: string, maxCloseSends: number): Promise<number>;
  recordSettle(
    channelId: string,
    newWithdrawnStroops: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null>;
  recordClose(
    channelId: string,
    finalWithdrawnStroops: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null>;
  recordBilledUsage(
    channelId: string,
    costStroops: bigint,
    promptTokens: number,
    completionTokens: number,
  ): Promise<StoredChannelRecord | null>;
  recordRequestMetrics(promptTokens: number, completionTokens: number): Promise<void>;
  getStats(network: StellarNetwork): Promise<GatewayStats>;
  getRecentTxs(limit?: number): Promise<RecentTxRecord[]>;
  closeConnection?(): Promise<void>;
}

/**
 * Zero-config in-memory atomic store for unit tests and local judge E2E runs.
 */
export class InMemoryChannelStore implements ChannelStore {
  private readonly channels = new Map<string, StoredChannelRecord>();
  private readonly recentTxs: RecentTxRecord[] = [];
  private totalRequests = 0;
  private totalPromptTokens = 0;
  private totalCompletionTokens = 0;
  private readonly settledByAsset = new Map<string, bigint>();

  async registerChannel(record: StoredChannelRecord): Promise<StoredChannelRecord> {
    const copy = { ...record, billedStroops: record.billedStroops ?? "0" };
    this.channels.set(record.channelId, copy);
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
        "depositedStroops" | "withdrawnStroops" | "closeEffectiveAtLedger" | "status"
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
    return { ...updated };
  }

  async compareAndSwapCommitment(
    channelId: string,
    newAmountStroops: bigint,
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
        currentCommittedStroops: rec.latestCommittedStroops,
      };
    }

    const current = BigInt(rec.latestCommittedStroops);
    const deposited = BigInt(rec.depositedStroops);

    if (newAmountStroops <= current) {
      return {
        ok: false,
        reason: "AMOUNT_NOT_INCREASING",
        currentCommittedStroops: rec.latestCommittedStroops,
      };
    }
    if (newAmountStroops > deposited) {
      return {
        ok: false,
        reason: "EXCEEDS_DEPOSIT",
        currentCommittedStroops: rec.latestCommittedStroops,
      };
    }

    const updated: StoredChannelRecord = {
      ...rec,
      latestCommittedStroops: newAmountStroops.toString(),
      latestSignatureHex: signatureHex,
      tokensMetered: rec.tokensMetered + tokensDelta,
      updatedAt: new Date().toISOString(),
    };
    this.channels.set(channelId, updated);
    return { ok: true, record: { ...updated } };
  }

  async markClosing(channelId: string): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    if (rec.status === "OPEN") {
      rec.status = "CLOSING";
      rec.updatedAt = new Date().toISOString();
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
    return rec.closeSends;
  }

  async recordSettle(
    channelId: string,
    newWithdrawnStroops: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;

    const prevWithdrawn = BigInt(rec.withdrawnStroops);
    const delta = newWithdrawnStroops > prevWithdrawn ? newWithdrawnStroops - prevWithdrawn : 0n;
    rec.withdrawnStroops = newWithdrawnStroops.toString();
    rec.updatedAt = new Date().toISOString();

    this.settledByAsset.set(
      rec.assetCode,
      (this.settledByAsset.get(rec.assetCode) ?? 0n) + delta,
    );
    this.pushTx(tx);
    return { ...rec };
  }

  async recordClose(
    channelId: string,
    finalWithdrawnStroops: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const rec = this.channels.get(channelId);
    if (!rec) return null;

    const prevWithdrawn = BigInt(rec.withdrawnStroops);
    const delta = finalWithdrawnStroops > prevWithdrawn ? finalWithdrawnStroops - prevWithdrawn : 0n;
    rec.withdrawnStroops = finalWithdrawnStroops.toString();
    rec.status = "CLOSED";
    rec.updatedAt = new Date().toISOString();

    this.settledByAsset.set(
      rec.assetCode,
      (this.settledByAsset.get(rec.assetCode) ?? 0n) + delta,
    );
    this.pushTx(tx);
    return { ...rec };
  }

  async recordBilledUsage(
    channelId: string,
    costStroops: bigint,
    promptTokens: number,
    completionTokens: number,
  ): Promise<StoredChannelRecord | null> {
    await this.recordRequestMetrics(promptTokens, completionTokens);
    const rec = this.channels.get(channelId);
    if (!rec) return null;
    const prevBilled = BigInt(rec.billedStroops ?? "0");
    rec.billedStroops = (prevBilled + costStroops).toString();
    rec.tokensMetered += promptTokens + completionTokens;
    rec.updatedAt = new Date().toISOString();
    return { ...rec };
  }

  async recordRequestMetrics(promptTokens: number, completionTokens: number): Promise<void> {
    this.totalRequests += 1;
    this.totalPromptTokens += promptTokens;
    this.totalCompletionTokens += completionTokens;
  }

  async getStats(network: StellarNetwork): Promise<GatewayStats> {
    let activeChannels = 0;
    for (const rec of this.channels.values()) {
      if (rec.status === "OPEN") activeChannels += 1;
    }

    const totalSettledStroopsByAsset: Record<string, string> = {};
    for (const [asset, amt] of this.settledByAsset.entries()) {
      totalSettledStroopsByAsset[asset] = amt.toString();
    }

    return {
      network,
      totalChannels: this.channels.size,
      activeChannels,
      totalRequests: this.totalRequests,
      totalPromptTokens: this.totalPromptTokens,
      totalCompletionTokens: this.totalCompletionTokens,
      totalSettledStroopsByAsset,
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
local current = redis.call("HGET", key, "latestCommittedStroops") or "0"
local deposited = redis.call("HGET", key, "depositedStroops") or "0"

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
  "latestCommittedStroops", newAmount,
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
        "depositedStroops" | "withdrawnStroops" | "closeEffectiveAtLedger" | "status"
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
    newAmountStroops: bigint,
    signatureHex: string,
    tokensDelta: number = 0,
  ): Promise<CasCommitResult> {
    const res = (await this.redis.eval(
      LUA_CAS_COMMIT,
      1,
      this.channelKey(channelId),
      newAmountStroops.toString(),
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
      currentCommittedStroops: res[2],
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
    newWithdrawnStroops: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const prev = BigInt(existing.withdrawnStroops);
    const delta = newWithdrawnStroops > prev ? newWithdrawnStroops - prev : 0n;

    await this.redis.hset(
      this.channelKey(channelId),
      "withdrawnStroops",
      newWithdrawnStroops.toString(),
      "updatedAt",
      new Date().toISOString(),
    );
    await this.incrementSettledAsset(existing.assetCode, delta);
    await this.pushTx(tx);
    return this.getChannel(channelId);
  }

  async recordClose(
    channelId: string,
    finalWithdrawnStroops: bigint,
    tx: RecentTxRecord,
  ): Promise<StoredChannelRecord | null> {
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const prev = BigInt(existing.withdrawnStroops);
    const delta = finalWithdrawnStroops > prev ? finalWithdrawnStroops - prev : 0n;

    await this.redis.hset(
      this.channelKey(channelId),
      "withdrawnStroops",
      finalWithdrawnStroops.toString(),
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
    costStroops: bigint,
    promptTokens: number,
    completionTokens: number,
  ): Promise<StoredChannelRecord | null> {
    await this.recordRequestMetrics(promptTokens, completionTokens);
    const existing = await this.getChannel(channelId);
    if (!existing) return null;
    const nextBilled = (BigInt(existing.billedStroops ?? "0") + costStroops).toString();
    const nextTokens = existing.tokensMetered + promptTokens + completionTokens;
    await this.redis.hset(
      this.channelKey(channelId),
      "billedStroops",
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

  async getStats(network: StellarNetwork): Promise<GatewayStats> {
    const [channels, rawStats] = await Promise.all([
      this.listChannels(),
      this.redis.hgetall("inferenx:stats:global"),
    ]);

    const activeChannels = channels.filter((c) => c.status === "OPEN").length;
    const totalSettledStroopsByAsset: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawStats)) {
      if (k.startsWith("totalSettledStroops:")) {
        totalSettledStroopsByAsset[k.slice("totalSettledStroops:".length)] = v;
      }
    }

    return {
      network,
      totalChannels: channels.length,
      activeChannels,
      totalRequests: Number(rawStats.totalRequests ?? "0"),
      totalPromptTokens: Number(rawStats.totalPromptTokens ?? "0"),
      totalCompletionTokens: Number(rawStats.totalCompletionTokens ?? "0"),
      totalSettledStroopsByAsset,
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
    const field = `totalSettledStroops:${assetCode}`;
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
      depositedStroops: r.depositedStroops,
      withdrawnStroops: r.withdrawnStroops,
      latestCommittedStroops: r.latestCommittedStroops,
      latestSignatureHex: r.latestSignatureHex,
      status: r.status,
      refundWaitingPeriodLedgers: String(r.refundWaitingPeriodLedgers),
      closeEffectiveAtLedger:
        r.closeEffectiveAtLedger === null ? "" : String(r.closeEffectiveAtLedger),
      closeSends: String(r.closeSends),
      billedStroops: r.billedStroops ?? "0",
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
      depositedStroops: raw.depositedStroops ?? "0",
      withdrawnStroops: raw.withdrawnStroops ?? "0",
      latestCommittedStroops: raw.latestCommittedStroops ?? "0",
      latestSignatureHex: raw.latestSignatureHex ?? "",
      status: (raw.status as ChannelStatus) ?? "OPEN",
      refundWaitingPeriodLedgers: Number(raw.refundWaitingPeriodLedgers ?? "0"),
      closeEffectiveAtLedger:
        raw.closeEffectiveAtLedger && raw.closeEffectiveAtLedger.length > 0
          ? Number(raw.closeEffectiveAtLedger)
          : null,
      closeSends: Number(raw.closeSends ?? "0"),
      billedStroops: raw.billedStroops ?? "0",
      tokensMetered: Number(raw.tokensMetered ?? "0"),
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
    };
  }
}
