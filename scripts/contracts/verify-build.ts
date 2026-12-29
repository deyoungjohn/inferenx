/**
 * Rebuilds all four contracts from their source and compares them, byte for byte, with the code that
 * is deployed on Stellar. Needs rustup and git. Costs nothing and needs no account.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

/** What the deployed code was built with. Another version gives another hash. */
const RUST = "1.99.1";
const STELLAR_CLI = "30.0.1";
const CHANNEL_SOURCE = { repo: "https://github.com/stellar-experimental/one-way-channel", commit: "25dea1b" };
const OURS = fileURLToPath(new URL("../../contracts", import.meta.url));

const NETWORKS = [
  { name: "Mainnet", rpcs: ["https://mainnet.sorobanrpc.com", "https://soroban-rpc.mainnet.stellar.gateway.fm"], channels: "CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO", wallets: "CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D" },
  { name: "Testnet", rpcs: ["https://soroban-testnet.stellar.org", "https://soroban-rpc.testnet.stellar.gateway.fm"], channels: "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN", wallets: "CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L" },
] as const;

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const stop = (message: string): never => {
  console.error(message);
  process.exit(2);
};

function run(command: string, args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): string {
  const result = spawnSync(command, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, encoding: "utf8", maxBuffer: 1 << 26 });
  if (result.error) stop(`${command} could not be started: ${result.error.message}`);
  if (result.status !== 0) stop(`${command} ${args.join(" ")} failed:\n${`${result.stdout}${result.stderr}`.slice(-1_500)}`);
  return result.stdout;
}

/** The Stellar CLI writes its version into the code, so the build uses its own copy of that version. */
async function stellarCli(): Promise<string> {
  const targets: Record<string, string> = { "linux-x64": "x86_64-unknown-linux-gnu", "linux-arm64": "aarch64-unknown-linux-gnu", "darwin-x64": "x86_64-apple-darwin", "darwin-arm64": "aarch64-apple-darwin" };
  const target = targets[`${process.platform}-${process.arch}`];
  if (!target) return stop("This check runs on Linux and macOS. On Windows, use WSL.");
  const dir = join(homedir(), ".cache", "inferenx", `stellar-cli-${STELLAR_CLI}`);
  const file = join(dir, "stellar");
  if (!existsSync(file)) {
    const url = `https://github.com/stellar/stellar-cli/releases/download/v${STELLAR_CLI}/stellar-cli-${STELLAR_CLI}-${target}.tar.gz`;
    const res = await fetch(url).catch(() => null);
    if (!res?.ok) return stop(`Could not download the Stellar CLI ${STELLAR_CLI} from ${url}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "cli.tar.gz"), Buffer.from(await res.arrayBuffer()));
    run("tar", ["xzf", "cli.tar.gz"], { cwd: dir });
  }
  return file;
}

async function ask<T>(rpcs: readonly string[], question: (server: rpc.Server) => Promise<T>): Promise<T> {
  let last: unknown;
  for (const url of [...rpcs, rpcs[0]!]) {
    try {
      return await question(new rpc.Server(url));
    } catch (err) {
      last = err;
    }
  }
  return stop(`RPC: no Stellar node answered. This says nothing about the contracts. ${(last as Error).message}`);
}

/** The code that a factory gives to the contracts it creates. */
async function createdBy(rpcs: readonly string[], factory: string): Promise<string[]> {
  const entry = await ask(rpcs, (server) => server.getContractData(factory, xdr.ScVal.scvLedgerKeyContractInstance()));
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (value instanceof Uint8Array) {
      if (value.length === 32) found.push(Buffer.from(value).toString("hex"));
    } else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(instanceStorage(entry.val));
  return found;
}

function instanceStorage(data: rpc.Api.LedgerEntryResult["val"]): unknown {
  // Decoded from XDR once more, so that this does not depend on how the SDK wraps a ledger entry.
  const instance = (data as unknown as { contractData: { val: { instance: { storage: Array<{ key: xdr.ScVal; val: xdr.ScVal }> } } } }).contractData.val.instance;
  return instance.storage.map(({ val }) => scValToNative(val));
}

const outIndex = process.argv.indexOf("--out");
const outDir = outIndex > 0 ? process.argv[outIndex + 1] : undefined;
if (spawnSync("rustup", ["--version"]).status !== 0) stop("This check needs Rust with rustup: https://rustup.rs");

console.log(`Building with Rust ${RUST} and the Stellar CLI ${STELLAR_CLI}, as the deployed contracts were. The first time takes a few minutes.\n`);
run("rustup", ["toolchain", "install", RUST, "--profile", "minimal", "--target", "wasm32v1-none"]);
const cli = await stellarCli();
const work = mkdtempSync(join(tmpdir(), "inferenx-contracts-"));
run("git", ["clone", "--quiet", CHANNEL_SOURCE.repo, join(work, "one-way-channel")]);
run("git", ["checkout", "--quiet", CHANNEL_SOURCE.commit], { cwd: join(work, "one-way-channel") });
for (const source of [join(OURS, "agent-wallet"), join(OURS, "agent-wallet-factory"), join(work, "one-way-channel")]) {
  run(cli, ["contract", "build", "--locked", "--out-dir", join(work, "out")], { cwd: source, env: { RUSTUP_TOOLCHAIN: RUST, CARGO_TARGET_DIR: join(work, "target") } });
}
const built = (file: string) => sha256(readFileSync(join(work, "out", file)));
const code = { channel: built("channel.wasm"), channelFactory: built("channel_factory.wasm"), wallet: built("agent_wallet.wasm"), walletFactory: built("agent_wallet_factory.wasm") };

let failed = 0;
const compare = (what: string, mine: string, deployed: string[]) => {
  const same = deployed.includes(mine);
  if (!same) failed += 1;
  console.log(`${same ? "SAME     " : "DIFFERENT"}  ${what.padEnd(32)} ${mine}${same ? "" : `\n${" ".repeat(44)}deployed: ${deployed.join(", ") || "nothing found"}`}`);
};
for (const net of NETWORKS) {
  const deployed = async (id: string) => [sha256(await ask(net.rpcs, (server) => server.getContractWasmByContractId(id)))];
  compare(`${net.name}: channel factory`, code.channelFactory, await deployed(net.channels));
  compare(`${net.name}: channel`, code.channel, await createdBy(net.rpcs, net.channels));
  compare(`${net.name}: agent wallet factory`, code.walletFactory, await deployed(net.wallets));
  compare(`${net.name}: agent wallet`, code.wallet, await createdBy(net.rpcs, net.wallets));
}
if (outDir) {
  mkdirSync(outDir, { recursive: true });
  for (const file of ["channel.wasm", "channel_factory.wasm", "agent_wallet.wasm", "agent_wallet_factory.wasm"]) copyFileSync(join(work, "out", file), join(outDir, file));
}
console.log(`\nSource: contracts/ in this repository, and ${CHANNEL_SOURCE.repo}/tree/${CHANNEL_SOURCE.commit}`);
console.log(failed === 0 ? "8 of 8: the deployed code is exactly this source." : `${failed} of 8 differ.`);
process.exit(failed === 0 ? 0 : 1);
