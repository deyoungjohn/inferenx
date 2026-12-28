/** Remembers in this browser whether the visitor has seen the setup page. Holds nothing else. */
const KEY = "inferenx.onboarding";

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return "done"; // Without storage, never send the visitor back to the setup page again and again.
  }
}

function write(value: "started" | "done"): void {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // ignore storage errors
  }
}

/** True until the setup page has been opened once. */
export function isFirstVisit(): boolean {
  return read() === null;
}

/** Notes that the setup page was opened. Returns true the first time. */
export function startOnboarding(): boolean {
  if (!isFirstVisit()) return false;
  write("started");
  return true;
}

export function finishOnboarding(): void {
  write("done");
}

export function isOnboardingDone(): boolean {
  return read() === "done";
}
