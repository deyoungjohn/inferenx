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
