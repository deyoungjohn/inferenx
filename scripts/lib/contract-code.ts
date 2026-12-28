/** The WebAssembly of the contracts: ours is built from this repository, Stellar's is downloaded and checked. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rpc } from "@stellar/stellar-sdk";

const CONTRACTS = fileURLToPath(new URL("../../contracts", import.meta.url));
const TARGET = "wasm32v1-none";
/** The channel factory that Inferenx uses on Testnet, and the hashes of its code and of its channels. */
const FACTORY = "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
export const CHANNEL_HASH = "3fa539813cd0aa12bf73b3fbb2013ab9e7249a0a7b82825fe7f3531350947b62";
const FACTORY_HASH = "6a46b1b6de41671bbc87b0d2e8dfe7c58d442524e4b98ae1eb34ce011c30c46e";

export const wasmPath = (dir: string, file: string) => join(CONTRACTS, dir, "target", TARGET, "release", file);
export const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
export const hasRust = () => spawnSync("cargo", ["--version"]).status === 0;

export function cargo(dir: string, args: string[]): { ok: boolean; output: string } {
  const run = spawnSync("cargo", args, { cwd: join(CONTRACTS, dir), encoding: "utf8", maxBuffer: 1 << 26 });
  return { ok: run.status === 0, output: `${run.stdout ?? ""}${run.stderr ?? ""}` };
}

/**
 * Stellar's payment channel contracts. Another compiler version gives another hash, so this takes the
 * exact code that is in use and refuses anything else.
 */
export async function channelCode(): Promise<Array<{ file: string; path: string; hash: string }>> {
  const server = new rpc.Server("https://soroban-testnet.stellar.org");
  const found = [];
  for (const [file, hash, load] of [
    ["channel.wasm", CHANNEL_HASH, () => server.getContractWasmByHash(CHANNEL_HASH, "hex")],
    ["channel_factory.wasm", FACTORY_HASH, () => server.getContractWasmByContractId(FACTORY)],
  ] as const) {
    const path = wasmPath("one-way-channel", file);
    if (!existsSync(path)) {
      const code = await load();
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, code);
    }
    const seen = sha256(readFileSync(path));
    if (seen !== hash) throw new Error(`${path} has the hash ${seen}, expected ${hash}. Delete the file and try again.`);
    found.push({ file, path, hash });
  }
  return found;
}

/** Builds one of our contracts and returns where it is. */
export function buildContract(dir: "agent-wallet" | "agent-wallet-factory"): string {
  spawnSync("rustup", ["target", "add", TARGET]);
  const build = cargo(dir, ["build", "--locked", "--release", "--target", TARGET]);
  if (!build.ok) throw new Error(build.output.slice(-1_500));
  return wasmPath(dir, `${dir.replaceAll("-", "_")}.wasm`);
}
