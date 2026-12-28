/**
 * A channel is paid for on chain before the gateway knows it. If the gateway cannot be reached in
 * between, the channel's key must survive, and the next call has to finish the registration.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { InferenxClient } from "@inferenx/sdk-client";
import { Keypair } from "@stellar/stellar-sdk";

interface Pending {
  channelId: string;
  commitmentSecret: string;
  gatewayUrl: string;
  network: string;
  assetCode: string;
}

export function createRecovery(options: {
  client: InferenxClient;
  gatewayUrl: string;
  network: string;
  secrets: Map<string, { commitmentKeypair: Keypair; funderKeypair?: Keypair }>;
}) {
  const { client, gatewayUrl, network, secrets } = options;
  const dir = process.env.INFERENX_RECOVERY_DIR?.trim() || join(homedir(), ".inferenx", "recovery");
  const pending = new Map<string, Pending>();
  const fileOf = (channelId: string) => join(dir, `${channelId}.json`);

  const find = (channelId: string): Pending | undefined => {
    const known = pending.get(channelId);
    if (known || !/^C[A-Z2-7]{55}$/.test(channelId)) return known;
    try {
      const saved = JSON.parse(readFileSync(fileOf(channelId), "utf8")) as Pending;
      return saved.channelId === channelId && saved.network === network && saved.gatewayUrl === gatewayUrl ? saved : undefined;
    } catch {
      return undefined;
    }
  };
  const forget = (channelId: string): void => {
    if (pending.delete(channelId) || find(channelId)) rmSync(fileOf(channelId), { force: true });
  };
  const advice = (channelId: string): string =>
    `The deposit is safe. The next call for channel ${channelId} registers it again. To take the deposit back instead, set INFERENX_FUNDER_SECRET to the key that paid for it and run: npx @inferenx/cli dispute --wait --network ${network} --channel ${channelId}`;

  return {
    advice,
    forget,
    /** Keeps the channel's key until the gateway has registered it. The key that paid is not saved. */
    remember(channelId: string, key: Keypair, assetCode: string): void {
      const entry = { channelId, commitmentSecret: key.secret(), gatewayUrl, network, assetCode };
      pending.set(channelId, entry);
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(fileOf(channelId), JSON.stringify(entry, null, 2), { mode: 0o600 });
      } catch (err) {
        // stdout belongs to the MCP protocol.
        console.error(`[inferenx] Could not save the key of channel ${channelId}: ${String(err)}`);
      }
    },
    /** Finishes an interrupted registration, also after a restart of this server. */
    async register(channelId: string): Promise<void> {
      const entry = find(channelId);
      if (!entry) return;
      const commitmentKeypair = Keypair.fromSecret(entry.commitmentSecret);
      if (!secrets.has(channelId)) secrets.set(channelId, { commitmentKeypair });
      try {
        await client.registerChannel({ channelId, commitmentKey: commitmentKeypair.publicKey(), assetCode: entry.assetCode });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (!reason.includes("CHANNEL_ALREADY_REGISTERED")) throw new Error(`${reason}\n${advice(channelId)}`);
      }
      forget(channelId);
    },
  };
}
