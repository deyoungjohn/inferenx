import { z } from "zod";
import type { L1Network } from "./assets.js";

export const AGENT_TOKEN_PREFIX = "ifx_tok_v1.";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Validates that a gateway URL uses `https://`, allowing `http://` strictly for
 * local loopback development hosts (`localhost`, `127.0.0.1`, `[::1]`).
 */
export function isAllowedGatewayUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export const InferenxAgentTokenSchema = z.object({
  v: z.literal(1),
  network: z.enum(["mainnet", "testnet"]),
  gatewayUrl: z
    .string()
    .url()
    .refine(isAllowedGatewayUrl, "gatewayUrl must use https:// (or http:// on loopback only)"),
  channelId: z.string().regex(/^C[A-Z2-7]{55}$/, "channelId must be a valid Soroban contract ID (C...)"),
  assetCode: z.string().min(1).max(16),
  commitmentSecret: z
    .string()
    .regex(/^S[A-Z2-7]{55}$/, "commitmentSecret must be a valid Stellar Ed25519 secret (S...)"),
});

export type InferenxAgentTokenPayload = z.infer<typeof InferenxAgentTokenSchema>;

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToUtf8(b64url: string): string {
  const normalized = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes a scoped, spend-capped Inferenx channel credential (`channelId` + `commitmentSecret`)
 * into a portable `ifx_tok_v1.<base64url>` token suitable for CLI, local proxy, Python transport,
 * and GitHub Actions Secrets. Never includes a funder treasury secret.
 */
export function encodeAgentToken(input: {
  network: L1Network;
  gatewayUrl: string;
  channelId: string;
  assetCode: string;
  commitmentSecret: string;
}): string {
  const payload = InferenxAgentTokenSchema.parse({
    v: 1,
    network: input.network,
    gatewayUrl: input.gatewayUrl.replace(/\/+$/, ""),
    channelId: input.channelId.trim(),
    assetCode: input.assetCode.trim().toUpperCase(),
    commitmentSecret: input.commitmentSecret.trim(),
  });
  return `${AGENT_TOKEN_PREFIX}${utf8ToBase64Url(JSON.stringify(payload))}`;
}

/**
 * Decodes and validates a portable `ifx_tok_v1.<base64url>` Inferenx Agent Token.
 */
export function decodeAgentToken(token: string): InferenxAgentTokenPayload {
  const trimmed = token.trim();
  if (!trimmed.startsWith(AGENT_TOKEN_PREFIX)) {
    throw new Error(`Invalid Inferenx agent token: expected prefix "${AGENT_TOKEN_PREFIX}"`);
  }
  const encoded = trimmed.slice(AGENT_TOKEN_PREFIX.length);
  if (!encoded) {
    throw new Error("Invalid Inferenx agent token: empty payload");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(base64UrlToUtf8(encoded));
  } catch {
    throw new Error("Invalid Inferenx agent token: malformed base64url JSON");
  }
  return InferenxAgentTokenSchema.parse(parsed);
}
