/** What people read when a request fails. Codes and raw answers belong in the wire inspector only. */

const UNREACHABLE = "The gateway cannot be reached. Check your connection and the gateway URL in Settings, then try again.";

const BY_CODE: Record<string, string> = {
  CHANNEL_NOT_FOUND: "This gateway does not know that channel. Check the address, and that you are on the right network.",
  MODEL_NOT_FOUND: "This model is not offered any more. Choose another one.",
  SETTLE_THRESHOLD_NOT_MET:
    "Unsettled balance is below the onchain settlement threshold. Stream more tokens or close the channel to settle.",
};

/** Removes status codes, as in "unavailable (HTTP 503)". */
export function withoutStatusCodes(message: string): string {
  return message
    .replace(/\s*\((?:HTTP |status )?[1-5]\d\d\)/gi, "")
    .replace(/\bHTTP [1-5]\d\d\b:?\s*/g, "")
    .trim();
}

/** Text for a person: a sentence is kept, JSON, HTML and bare codes are not. */
export function plainError(status: number, body: { error?: unknown; message?: unknown } | null | undefined, failed: string): string {
  const known = typeof body?.error === "string" ? BY_CODE[body.error] : undefined;
  if (known) return known;
  const text = typeof body?.message === "string" ? withoutStatusCodes(body.message) : "";
  if (/\s/.test(text) && !/^[[{<]/.test(text)) return text;
  if (status === 429) return `${failed} There are too many requests right now. Try again in a minute.`;
  if (status >= 500) return `${failed} The gateway is not available right now. Try again in a minute.`;
  return `${failed} Reload the page and try again.`;
}

export function parseBody(text: string): { error?: unknown; message?: unknown } | null {
  try {
    return JSON.parse(text) as { error?: unknown; message?: unknown };
  } catch {
    return null;
  }
}

/** Reads JSON from the gateway, or throws an error that can be shown as it is. */
export async function getJson<T>(url: string, failed: string): Promise<T> {
  const res = await fetch(url).catch(() => {
    throw new Error(UNREACHABLE);
  });
  if (!res.ok) throw new Error(plainError(res.status, parseBody(await res.text().catch(() => "")), failed));
  return (await res.json()) as T;
}
