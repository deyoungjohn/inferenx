import { Address, hash, nativeToScVal } from "@stellar/stellar-sdk";
import type { L1Network } from "./assets.js";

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

/** Longest wait before a payer can take the deposit back alone. A longer one would lock it up. */
export const MAX_REFUND_WAITING_PERIOD_LEDGERS: Record<L1Network, number> = {
  mainnet: 120_960, // ~7 days
  testnet: 17_280, // ~24 hours
};

/** The factories that deploy the channel build this code was written for. */
export const TRUSTED_CHANNEL_FACTORIES: Record<L1Network, ReadonlySet<string>> = {
  mainnet: new Set(["CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO"]),
  testnet: new Set(["CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN"]),
};
