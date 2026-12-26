import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { L1Network } from "@inferenx/shared";

export interface CliSessionState {
  gatewayUrl: string;
  network: L1Network;
  channelId: string;
  assetCode: string;
  funderSecret?: string;
  commitmentSecret: string;
  gatewayRecipientPublicKey?: string;
  contractUrl?: string;
  updatedAt: string;
}

export function defaultSessionPath(): string {
  return join(homedir(), ".inferenx", "session.json");
}

export function loadSession(sessionPath: string = defaultSessionPath()): CliSessionState | null {
  if (!existsSync(sessionPath)) return null;
  const raw = readFileSync(sessionPath, "utf8");
  return JSON.parse(raw) as CliSessionState;
}

export function saveSession(
  state: CliSessionState,
  sessionPath: string = defaultSessionPath(),
): void {
  mkdirSync(dirname(sessionPath), { recursive: true, mode: 0o700 });
  writeFileSync(sessionPath, JSON.stringify(state, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  chmodSync(sessionPath, 0o600);
}
