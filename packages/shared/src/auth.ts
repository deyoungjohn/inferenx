import { createHash } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";

export const CHANNEL_AUTH_TIMESTAMP_HEADER = "x-inferenx-auth-ts";
export const CHANNEL_AUTH_SIGNATURE_HEADER = "x-inferenx-auth-sig";
export const DEFAULT_AUTH_MAX_SKEW_MS = 60 * 1000;

export interface ChannelAuthPayload {
  method: string;
  path: string;
  channelId: string;
  timestamp: string;
  body?: string;
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

/**
 * Produces canonical domain-separated bytes for channel proof-of-possession auth,
 * binding HTTP method, path, channelId, timestamp, and SHA-256 hash of the raw request body.
 */
export function buildChannelAuthMessage(payload: ChannelAuthPayload): Buffer {
  const canonical = [
    "inferenx:auth:v2",
    payload.method.toUpperCase(),
    payload.path,
    payload.channelId,
    payload.timestamp,
    sha256Hex(payload.body ?? ""),
  ].join(":");
  return Buffer.from(canonical, "utf8");
}

let lastTimestampMs = 0;

/** The gateway accepts a signed request once, so two equal requests must not share a timestamp. */
function uniqueTimestamp(): string {
  const now = Date.now();
  // A clock that was set back must not leave timestamps in the future.
  lastTimestampMs = lastTimestampMs - now > 1000 ? now : Math.max(now, lastTimestampMs + 1);
  return String(lastTimestampMs);
}

/**
 * Signs channel proof-of-possession HTTP headers using the channel's ed25519 commitment keypair.
 */
export function signChannelAuthHeaders(params: {
  method: string;
  path: string;
  channelId: string;
  commitmentKeypair: Keypair | string;
  body?: string;
  timestamp?: string;
}): Record<string, string> {
  const keypair =
    typeof params.commitmentKeypair === "string"
      ? Keypair.fromSecret(params.commitmentKeypair)
      : params.commitmentKeypair;
  const timestamp = params.timestamp ?? uniqueTimestamp();
  const msg = buildChannelAuthMessage({
    method: params.method,
    path: params.path,
    channelId: params.channelId,
    timestamp,
    body: params.body,
  });
  const signatureHex = Buffer.from(keypair.sign(msg)).toString("hex");
  return {
    [CHANNEL_AUTH_TIMESTAMP_HEADER]: timestamp,
    [CHANNEL_AUTH_SIGNATURE_HEADER]: signatureHex,
  };
}

/**
 * Verifies channel proof-of-possession headers against the channel's authoritative commitment public key.
 */
export function verifyChannelAuthHeaders(params: {
  method: string;
  path: string;
  channelId: string;
  commitmentPublicKey: string;
  body?: string;
  timestamp?: string | null;
  signatureHex?: string | null;
  maxSkewMs?: number;
  nowMs?: number;
}): { valid: boolean; reason?: string } {
  const tsRaw = params.timestamp?.trim() ?? "";
  const sigHex = params.signatureHex?.trim() ?? "";
  if (!tsRaw || !sigHex) {
    return { valid: false, reason: "Missing channel authentication headers" };
  }
  if (!/^\d+$/.test(tsRaw)) {
    return { valid: false, reason: "Invalid authentication timestamp" };
  }
  const tsMs = Number(tsRaw);
  const nowMs = params.nowMs ?? Date.now();
  const maxSkewMs = params.maxSkewMs ?? DEFAULT_AUTH_MAX_SKEW_MS;
  if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > maxSkewMs) {
    return { valid: false, reason: "Authentication timestamp expired or skewed" };
  }
  if (!/^[0-9a-f]{128}$/i.test(sigHex)) {
    return { valid: false, reason: "Invalid ed25519 signature format" };
  }

  try {
    const kp = Keypair.fromPublicKey(params.commitmentPublicKey);
    const msg = buildChannelAuthMessage({
      method: params.method,
      path: params.path,
      channelId: params.channelId,
      timestamp: tsRaw,
      body: params.body,
    });
    const ok = kp.verify(msg, Buffer.from(sigHex, "hex"));
    return ok ? { valid: true } : { valid: false, reason: "Invalid channel auth signature" };
  } catch {
    return { valid: false, reason: "Failed to verify channel auth signature" };
  }
}
