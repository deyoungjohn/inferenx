import { ChannelRegistrationError, type InferenxClient } from "@inferenx/sdk-client";
import { createPalette, streamSupportsColor } from "./colors.js";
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

export interface SessionPathOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  exists?: (path: string) => boolean;
}

/**
 * Resolves the Inferenx CLI session file path across Linux, macOS, and Windows:
 * 1. `INFERENX_SESSION_FILE` (explicit full file path override)
 * 2. `INFERENX_CONFIG_DIR` (`<dir>/session.json`)
 * 3. OS-native config directory:
 *    - Windows: `%APPDATA%\inferenx\session.json`
 *    - macOS: `$XDG_CONFIG_HOME/inferenx/session.json` or `~/Library/Application Support/inferenx/session.json`
 *    - Linux/BSD/WSL: `$XDG_CONFIG_HOME/inferenx/session.json` or `~/.config/inferenx/session.json`
 * 4. Transparent backwards-compatibility fallback to legacy `~/.inferenx/session.json`
 *    if that file already exists and the OS-native path does not.
 */
export function defaultSessionPath(options: SessionPathOptions = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? homedir();
  const exists = options.exists ?? existsSync;

  const explicitFile = env.INFERENX_SESSION_FILE?.trim();
  if (explicitFile) return explicitFile;

  const explicitDir = env.INFERENX_CONFIG_DIR?.trim();
  if (explicitDir) return join(explicitDir, "session.json");

  let nativePath: string;
  if (platform === "win32") {
    const appData = env.APPDATA?.trim() || join(home, "AppData", "Roaming");
    nativePath = join(appData, "inferenx", "session.json");
  } else if (platform === "darwin") {
    const xdg = env.XDG_CONFIG_HOME?.trim();
    nativePath = xdg
      ? join(xdg, "inferenx", "session.json")
      : join(home, "Library", "Application Support", "inferenx", "session.json");
  } else {
    const xdg = env.XDG_CONFIG_HOME?.trim() || join(home, ".config");
    nativePath = join(xdg, "inferenx", "session.json");
  }

  if (!exists(nativePath)) {
    const legacyPath = join(home, ".inferenx", "session.json");
    if (exists(legacyPath)) {
      return legacyPath;
    }
  }

  return nativePath;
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
  if (process.platform !== "win32") {
    try {
      chmodSync(sessionPath, 0o600);
    } catch (err) {
      process.stderr.write(
        `[inferenx] Warning: could not enforce 0600 permissions on ${sessionPath} (${
          err instanceof Error ? err.message : String(err)
        }). Ensure this file is not readable by other local users.\n`,
      );
    }
  }
}

/** Where the backup of a channel's session goes, next to the active one. */
export function backupPathOf(sessionPath: string, channelId: string): string {
  return `${sessionPath}.${channelId.slice(0, 12)}.bak.json`;
}

export function backupExistingSession(sessionPath: string, nextChannelId: string, stderr: (s: string) => void): void {
  const prev = loadSession(sessionPath);
  if (prev?.channelId && prev.channelId !== nextChannelId) {
    const backupPath = backupPathOf(sessionPath, prev.channelId);
    saveSession(prev, backupPath);
    const c = createPalette(streamSupportsColor(process.stderr));
    stderr(
      `${c.label(`[inferenx] Backed up previous session (${prev.channelId}) to ${backupPath} before overwriting ${sessionPath}. Use it again with: inferenx sessions restore ${prev.channelId.slice(0, 12)}`)}\n`,
    );
  }
}

/**
 * Keeps the keys of a channel that was funded but could not be registered, which would otherwise
 * be lost with the failed command, then rethrows with what to do next.
 */
export function saveUnregisteredChannel(
  err: unknown,
  session: Pick<CliSessionState, "gatewayUrl" | "network" | "assetCode" | "funderSecret">,
  sessionPath: string,
  stderr: (s: string) => void,
): never {
  if (!(err instanceof ChannelRegistrationError)) throw err;
  const { channelId, commitmentKeypair, contractUrl } = err.channel;
  backupExistingSession(sessionPath, channelId, stderr);
  saveSession(
    {
      ...session,
      channelId,
      commitmentSecret: commitmentKeypair.secret(),
      contractUrl,
      updatedAt: new Date().toISOString(),
    },
    sessionPath,
  );
  throw new Error(
    `${err.message}\nIts keys are saved in ${sessionPath}. Run \`inferenx register\` to try again, or \`inferenx dispute --wait\` to take the deposit back.`,
  );
}

/**
 * Whether the channel in a session file can still pay at this gateway. A closed channel, or one that
 * belongs to another gateway, cannot. If the gateway cannot be asked, the request that follows says why.
 */
export async function isSavedChannelOpen(
  client: Pick<InferenxClient, "getChannelStatus">,
  session: Pick<CliSessionState, "gatewayUrl" | "channelId">,
  gatewayUrl: string,
): Promise<boolean> {
  const origin = (url: string) => url.replace(/\/+$/, "");
  if (origin(session.gatewayUrl) !== origin(gatewayUrl)) return false;
  try {
    const { status } = (await client.getChannelStatus(session.channelId)) as { status?: string };
    return status === undefined || status === "OPEN";
  } catch (err) {
    return !/\(404\)|NOT_FOUND/.test(err instanceof Error ? err.message : String(err));
  }
}
