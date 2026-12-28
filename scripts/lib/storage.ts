/**
 * Stellar keeps a contract only as long as its storage is paid for. After that it is archived, and the
 * next transaction that needs it has to pay for all of it. Testnet pays for 7 days on deployment.
 */
import { Contract, StrKey, xdr } from "@stellar/stellar-sdk";
import type { rpc } from "@stellar/stellar-sdk";
import { AGENT_WALLET_FACTORIES, AGENT_WALLET_WASM_HASH } from "../../packages/sdk-client/dist/index.js";
import { TRUSTED_CHANNEL_FACTORIES } from "../../packages/sdk-client/dist/index.js";
import { CHANNEL_HASH } from "./contract-code.js";

export interface Entry {
  name: string;
  /** Base64 ledger key. */
  key: string;
  /** Below 0: archived. */
  daysLeft: number;
}

const codeKey = (hash: string) => Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from(hash, "hex")]).toString("base64");

/** Both factories, their code, and the code of what they create. */
export async function contractStorage(server: rpc.Server, network: "testnet" | "mainnet"): Promise<Entry[]> {
  const { sequence } = await server.getLatestLedger();
  const read = async (key: string) => {
    const { entries } = await server.getLedgerEntries(xdr.LedgerKey.fromXDR(key, "base64"));
    const entry = entries[0];
    if (!entry) throw new Error(`${key} is not on ${network}.`);
    const until = entry.liveUntilLedgerSeq ?? 0;
    return { entry, daysLeft: until <= sequence ? -1 : ((until - sequence) * 5) / 86_400 };
  };
  const found: Entry[] = [];
  for (const [name, id, creates] of [
    ["Payment channel", [...TRUSTED_CHANNEL_FACTORIES[network]][0]!, CHANNEL_HASH],
    ["Agent wallet", AGENT_WALLET_FACTORIES[network], AGENT_WALLET_WASM_HASH],
  ] as const) {
    if (!StrKey.isValidContract(id)) throw new Error(`${id} is not a contract.`);
    const instance = new Contract(id).getFootprint().toXDR("base64");
    const factory = await read(instance);
    const executable = JSON.stringify(factory.entry.val.toXdrObject(), (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString("hex") : typeof v === "bigint" ? String(v) : v));
    const hash = executable.match(/"executable":\{[^}]*?([0-9a-f]{64})/)?.[1];
    if (!hash) throw new Error(`${id} has no code.`);
    found.push({ name: `${name} factory`, key: instance, daysLeft: factory.daysLeft });
    found.push({ name: `${name} factory, code`, key: codeKey(hash), daysLeft: (await read(codeKey(hash))).daysLeft });
    found.push({ name: `${name}, code`, key: codeKey(creates), daysLeft: (await read(codeKey(creates))).daysLeft });
  }
  return found;
}
