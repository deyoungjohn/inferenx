/** What people read when a request fails. Codes and raw answers belong in the wire inspector only. */

const UNREACHABLE = "The gateway cannot be reached. Check your connection and the gateway URL in Settings, then try again.";

const BY_CODE: Record<string, string> = {
  CHANNEL_NOT_FOUND: "This gateway does not know that channel. Check the address, and that you are on the right network.",
  MODEL_NOT_FOUND: "This model is not offered any more. Choose another one.",
  SETTLE_THRESHOLD_NOT_MET:
    "Unsettled balance is below the onchain settlement threshold. Stream more tokens or close the channel to settle.",
};

/** Model IDs, as in "openai/gpt-4o-mini is not offered". */
const MODEL_ID = /(?<![\w/.:-])[a-z0-9~][a-z0-9-]*\/[a-z0-9][a-z0-9.-]*(?::[a-z]+)?(?![\w/])/g;

/** Text that was written for programs: calls, codes, hashes, JSON, HTML, stack traces, paths. */
export function looksRaw(text: string): boolean {
  return (
    text.length > 260 ||
    /HostError|Error\(|\w\(\)|\b[A-Za-z0-9]+_[A-Za-z0-9_]+|\btx[A-Z]\w+|\b[0-9a-f]{16,}\b|[{}<>]|\n\s*at |(?:^|\s)\/[a-z]/.test(text) ||
    /\bundefined\b|\bnull\b|is not a function|cannot read|unexpected token|simulation/i.test(text)
  );
}

/** Removes status codes, as in "unavailable (HTTP 503)". */
export function withoutStatusCodes(message: string): string {
  return message
    .replace(/\s*\((?:HTTP |status )?[1-5]\d\d\)/gi, "")
    .replace(/\bHTTP [1-5]\d\d\b:?\s*/g, "")
    .replace(MODEL_ID, "this model")
    .replace(/^this model/, "This model")
    .trim();
}

/** Text for a person: a sentence is kept, JSON, HTML and bare codes are not. */
export function plainError(status: number, body: { error?: unknown; message?: unknown } | null | undefined, failed: string): string {
  const known = typeof body?.error === "string" ? BY_CODE[body.error] : undefined;
  if (known) return known;
  const text = typeof body?.message === "string" ? withoutStatusCodes(body.message) : "";
  if (/\s/.test(text) && !looksRaw(text)) return text;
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

/** The last stop before any error reaches the screen. `failed` says what did not work: "The channel could not be closed." */
export function readableError(err: unknown, failed: string): string {
  const nested = (value: unknown): string => {
    if (typeof value === "string") return value;
    if (!value || typeof value !== "object") return "";
    const { message, error } = value as { message?: unknown; error?: unknown };
    return nested(message) || nested(error);
  };
  const text = nested(err).trim();
  if (/failed to fetch|load failed|networkerror/i.test(text)) return "No answer from the gateway or from Stellar. Check your connection and try again.";
  if (/rpc_unavailable|try_again_later|too many requests|bad gateway|service unavailable|\b(?:429|50[0234])\b/i.test(text)) {
    return `${failed} Stellar is busy right now. Try again in a minute.`;
  }
  if (/account not found/i.test(text)) return "This wallet is not active on Stellar yet. Send it a few XLM first.";
  if (/trustline/i.test(text)) return `${failed} This wallet has not added the asset yet. Add it in your wallet, then try again.`;
  if (/resulting balance is not within|balance is not sufficient|insufficient balance|underfunded/i.test(text)) {
    return `${failed} The wallet does not hold enough of this asset.`;
  }
  const plain = withoutStatusCodes(text);
  if (!/\s/.test(plain) || looksRaw(plain)) return `${failed} Try again. If it happens again, reload the page.`;
  return plain;
}

/** What Stellar says when it refuses a transaction. Nothing has happened then. */
export function refusedTransaction(code: string | undefined): string {
  switch (code) {
    case "txTooLate":
    case "txTooEarly":
      return "The confirmation came too late, so Stellar refused it. Nothing was sent. Try again, and confirm in your wallet within 5 minutes.";
    case "txBadSeq":
      return "Another transaction from this wallet went first. Nothing was sent. Wait a few seconds and try again.";
    case "txInsufficientBalance":
      return "This wallet has too little XLM for the network fee. Nothing was sent. Add about 1 XLM and try again.";
    case "txInsufficientFee":
      return "Stellar is very busy, and the fee was too low. Nothing was sent. Try again in a minute.";
    case "txBadAuth":
    case "txBadAuthExtra":
      return "The wallet signed with another account or for another network. Nothing was sent. Choose the connected account in your wallet and try again.";
    default:
      return "Stellar refused the transaction. Nothing was sent. Try again.";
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
