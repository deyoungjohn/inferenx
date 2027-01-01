import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePayoutRecord, encodePayoutRecord, type PayoutLog } from "@inferenx/shared";

/** Keeps a small file per channel in `directory`. It holds amounts only, no keys. */
export function createFilePayoutLog(directory: string): PayoutLog {
  const fileOf = (channelId: string) => {
    if (!/^C[A-Z2-7]{55}$/.test(channelId)) throw new Error(`Not a channel ID: ${channelId}`);
    return join(directory, `${channelId}.closing.json`);
  };
  return {
    load(channelId) {
      let raw: string;
      try {
        raw = readFileSync(fileOf(channelId), "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw err;
      }
      try {
        return decodePayoutRecord(raw);
      } catch {
        throw new Error(`${fileOf(channelId)} is damaged, so what this channel agreed to is unknown. Delete it to start over.`);
      }
    },
    save(channelId, record) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(fileOf(channelId), `${encodePayoutRecord(record)}\n`, { mode: 0o600 });
    },
  };
}
