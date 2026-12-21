import { Keypair } from "@stellar/stellar-sdk";
import {
  MppReceiptPayloadSchema,
  SignedMppReceiptSchema,
  type MppReceiptPayload,
  type SignedMppReceipt,
} from "./schemas.js";

/**
 * Produces canonical deterministic UTF-8 bytes for an MppReceiptPayload
 * so gateway signing and third-party verification are bit-for-bit identical.
 */
export function serializeReceiptPayload(payload: MppReceiptPayload): Buffer {
  const validated = MppReceiptPayloadSchema.parse(payload);
  const canonical = JSON.stringify({
    channelId: validated.channelId,
    completionTokens: validated.completionTokens,
    costStroops: validated.costStroops,
    cumulativeCommittedStroops: validated.cumulativeCommittedStroops,
    model: validated.model,
    promptTokens: validated.promptTokens,
    requestId: validated.requestId,
    timestamp: validated.timestamp,
  });
  return Buffer.from(`inferenx:receipt:v1:${canonical}`, "utf8");
}

/**
 * Signs a receipt payload using a Stellar ed25519 Keypair (or S... secret key).
 */
export function signReceipt(
  payload: MppReceiptPayload,
  signer: Keypair | string,
): SignedMppReceipt {
  const keypair = typeof signer === "string" ? Keypair.fromSecret(signer) : signer;
  const data = serializeReceiptPayload(payload);
  const signature = keypair.sign(data);

  return SignedMppReceiptSchema.parse({
    ...payload,
    gatewayPublicKey: keypair.publicKey(),
    gatewaySignature: Buffer.from(signature).toString("hex"),
  });
}

/**
 * Verifies a SignedMppReceipt against its embedded gatewayPublicKey
 * (and optionally asserts an expected gateway public key).
 */
export function verifyReceipt(
  receipt: SignedMppReceipt,
  expectedGatewayPublicKey?: string,
): boolean {
  const parsed = SignedMppReceiptSchema.safeParse(receipt);
  if (!parsed.success) return false;

  const validReceipt = parsed.data;
  if (
    expectedGatewayPublicKey &&
    validReceipt.gatewayPublicKey !== expectedGatewayPublicKey
  ) {
    return false;
  }

  try {
    const keypair = Keypair.fromPublicKey(validReceipt.gatewayPublicKey);
    const data = serializeReceiptPayload(validReceipt);
    const sigBytes = Buffer.from(validReceipt.gatewaySignature, "hex");
    return keypair.verify(data, sigBytes);
  } catch {
    return false;
  }
}
