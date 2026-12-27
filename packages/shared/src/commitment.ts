import { Address, hash, nativeToScVal } from "@stellar/stellar-sdk";

/** Channel contract build whose commitment encoding `buildCommitmentPayload` reproduces. */
export const COMMITMENT_PAYLOAD_WASM_HASH =
  "3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62";

const COMMITMENT_DOMAIN = "chancmmt";

/**
 * Builds the bytes `Channel::prepare_commitment(amount)` returns, without an RPC call.
 * The contract hashes nothing: it XDR-encodes the amount, channel, domain and network ID.
 */
export function buildCommitmentPayload(params: {
  channelId: string;
  cumulativeAmountUnits: bigint;
  networkPassphrase: string;
}): Uint8Array {
  const networkId = hash(new TextEncoder().encode(params.networkPassphrase) as Buffer);
  const commitment = nativeToScVal(
    {
      amount: params.cumulativeAmountUnits,
      channel: Address.fromString(params.channelId),
      domain: COMMITMENT_DOMAIN,
      network: networkId,
    },
    {
      type: {
        amount: ["symbol", "i128"],
        channel: ["symbol", "address"],
        domain: ["symbol", "symbol"],
        network: ["symbol", "bytes"],
      },
    },
  );
  return Uint8Array.from(commitment.toXDR());
}
