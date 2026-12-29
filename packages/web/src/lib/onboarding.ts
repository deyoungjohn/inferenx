/** Remembers in this browser how far the visitor is on the setup page. Holds choices and channel IDs, never a key. */
const KEY = "inferenx.onboarding";
const PROGRESS_KEY = "inferenx.onboarding.progress";

export interface SetupProgress {
  method?: string;
  setupBy?: string;
  client?: string;
  /** The channel ID that was pasted, for each network. */
  pasted?: Partial<Record<"testnet" | "mainnet", string>>;
}

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return "done"; // Without storage, never send the visitor back to the setup page again and again.
  }
}

/** True until the setup page has been opened once. */
export function isFirstVisit(): boolean {
  return read() === null;
}

/** Notes that the setup page was opened. Returns true the first time. */
export function startOnboarding(): boolean {
  if (!isFirstVisit()) return false;
  try {
    localStorage.setItem(KEY, "started");
  } catch {
    // ignore storage errors
  }
  return true;
}

export function loadSetupProgress(): SetupProgress {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as SetupProgress) : {};
  } catch {
    return {};
  }
}

export function saveSetupProgress(change: SetupProgress): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...loadSetupProgress(), ...change }));
  } catch {
    // ignore storage errors
  }
}
