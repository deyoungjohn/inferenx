import {
  buildChannelAuthMessage,
  DEFAULT_AUTH_MAX_SKEW_MS,
  sha256Hex,
  verifyChannelAuthHeaders,
} from "@inferenx/shared";
import type { ChannelStore } from "./store.js";

/** A signature stays valid for the allowed clock skew on both sides of its timestamp. */
export const REPLAY_WINDOW_MS = DEFAULT_AUTH_MAX_SKEW_MS * 2 + 5_000;

/**
 * Verifies a request's proof-of-possession headers and accepts each signed request only once.
 *
 * The signed message itself is the nonce: it covers the method, path, channel, millisecond
 * timestamp and body, so every client version is protected without a new header. The message is
 * remembered rather than the signature, since one message can have several valid signatures.
 */
export async function authorizeOnce(
  store: ChannelStore,
  params: Parameters<typeof verifyChannelAuthHeaders>[0],
): Promise<{ valid: boolean; reason?: string }> {
  const auth = verifyChannelAuthHeaders(params);
  if (!auth.valid) return auth;
  const message = buildChannelAuthMessage({
    method: params.method,
    path: params.path,
    channelId: params.channelId,
    timestamp: params.timestamp!.trim(),
    body: params.body,
  });
  return (await store.claimOnce(`auth:${sha256Hex(message)}`, REPLAY_WINDOW_MS))
    ? auth
    : {
        valid: false,
        reason:
          "This signed request was already used. Sign every request again, with a new timestamp.",
      };
}
