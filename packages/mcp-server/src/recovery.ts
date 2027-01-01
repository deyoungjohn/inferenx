/**
 * Desktop apps restart this server at any time, so the key of an open channel is kept on disk until
 * the channel is closed. A channel is also paid for on chain before the gateway knows it: if the
 * gateway cannot be reached in between, the next call has to finish the registration.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { InferenxClient } from "@inferenx/sdk-client";
import { Keypair } from "@stellar/stellar-sdk";

interface SavedChannel {
  channelId: string;
  commitmentSecret: string;
  gatewayUrl: string;
  network: string;
  assetCode: string;
  openedAt?: string;
  /** The gateway knows the channel. */
  registered?: boolean;
}

export function recoveryDirectory(): string {
  return process.env.INFERENX_RECOVERY_DIR?.trim() || join(homedir(), ".inferenx", "recovery");
}

export function createRecovery(options: {
  client: InferenxClient;
  gatewayUrl: string;
  network: string;
  secrets: Map<string, { commitmentKeypair: Keypair; funderKeypair?: Keypair }>;
}) {
  const { client, gatewayUrl, network, secrets } = options;
  const dir = recoveryDirectory();
  const kept = new Map<string, SavedChannel>();
  const fileOf = (channelId: string) => join(dir, `${channelId}.json`);

  const find = (channelId: string): SavedChannel | undefined => {
    const known = kept.get(channelId);
    if (known || !/^C[A-Z2-7]{55}$/.test(channelId)) return known;
    try {
      const saved = JSON.parse(readFileSync(fileOf(channelId), "utf8")) as SavedChannel;
      return saved.channelId === channelId && saved.network === network && saved.gatewayUrl === gatewayUrl ? saved : undefined;
    } catch {
      return undefined;
    }
  };
  const save = (entry: SavedChannel): void => {
    kept.set(entry.channelId, entry);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(fileOf(entry.channelId), JSON.stringify(entry, null, 2), { mode: 0o600 });
    } catch (err) {
      // stdout belongs to the MCP protocol.
      console.error(`[inferenx] Could not save the key of channel ${entry.channelId}: ${String(err)}`);
    }
  };
  const advice = (channelId: string): string =>
    `The deposit is safe. The next call for channel ${channelId} registers it again. To take the deposit back instead, set INFERENX_FUNDER_SECRET to the key that paid for it and run: npx @inferenx/cli dispute --wait --network ${network} --channel ${channelId}`;

  return {
    advice,
    /** The channels that are not closed yet, the last one first, so that a restart changes nothing. */
    open(): string[] {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return [];
      }
      return names
        .map((name) => find(name.replace(/\.json$/, "")))
        .filter((entry) => entry !== undefined)
        .sort((a, b) => (b.openedAt ?? "").localeCompare(a.openedAt ?? ""))
        .map((entry) => entry.channelId);
    },
    /** Keeps the channel's key until the channel is closed. The key that paid is not saved. */
    remember(channelId: string, key: Keypair, assetCode: string): void {
      save({ channelId, commitmentSecret: key.secret(), gatewayUrl, network, assetCode, openedAt: new Date().toISOString() });
    },
    markRegistered(channelId: string): void {
      const entry = find(channelId);
      if (entry && !entry.registered) save({ ...entry, registered: true });
    },
    /** For a closed channel, whose key is worth nothing any more. */
    forget(channelId: string): void {
      if (kept.delete(channelId) || find(channelId)) rmSync(fileOf(channelId), { force: true });
    },
    /** Loads the channel's key after a restart, and finishes a registration that was interrupted. */
    async resume(channelId: string): Promise<void> {
      const entry = find(channelId);
      if (!entry) return;
      const commitmentKeypair = Keypair.fromSecret(entry.commitmentSecret);
      if (!secrets.has(channelId)) secrets.set(channelId, { commitmentKeypair });
      if (entry.registered) return;
      try {
        await client.registerChannel({ channelId, commitmentKey: commitmentKeypair.publicKey(), assetCode: entry.assetCode });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (!reason.includes("CHANNEL_ALREADY_REGISTERED")) throw new Error(`${reason}\n${advice(channelId)}`);
      }
      save({ ...entry, registered: true });
    },
  };
}
