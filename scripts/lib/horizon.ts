/** Classic Stellar transactions for the scripts, with errors that say what is wrong. */
import { Horizon, type Keypair, Networks, type Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";

type AnyOperation = ReturnType<typeof Operation.payment>;

/** Horizon, which reads an account again when the server fails, and then says whose fault it was. */
export function horizonServer(network: "testnet" | "mainnet"): Horizon.Server {
  const server = new Horizon.Server(`https://horizon${network === "mainnet" ? "" : "-testnet"}.stellar.org`);
  const load = server.loadAccount.bind(server);
  server.loadAccount = async (id) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await load(id);
      } catch (err) {
        if (!isHorizonFault(err)) throw err;
        if (attempt === 3) throw Object.assign(new Error(describeHorizonFault(err)), { response: { status: statusOf(err) ?? 503 } });
        await new Promise((r) => setTimeout(r, 1_500));
      }
    }
  };
  return server;
}

export const submitOperation = (server: Horizon.Server, network: "testnet" | "mainnet", source: Keypair, operation: unknown): Promise<string> =>
  submitOperations(server, network, source, [operation]);

export async function submitOperations(
  server: Horizon.Server,
  network: "testnet" | "mainnet",
  source: Keypair,
  operations: unknown[],
): Promise<string> {
  const passphrase = network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
  const build = (account: ConstructorParameters<typeof TransactionBuilder>[0]) => {
    const builder = new TransactionBuilder(account, { fee: "10000", networkPassphrase: passphrase });
    for (const operation of operations) builder.addOperation(operation as AnyOperation);
    const tx = builder.setTimeout(90).build();
    tx.sign(source);
    return tx;
  };
  let tx: ReturnType<typeof build> | undefined;
  try {
    tx = build(await server.loadAccount(source.publicKey()));
    return (await server.submitTransaction(tx)).hash;
  } catch (err) {
    const codes = (err as { response?: { data?: { extras?: { result_codes?: { transaction?: string; operations?: string[] } } } } })
      .response?.data?.extras?.result_codes;
    if (codes) {
      const list = [codes.transaction, ...(codes.operations ?? [])].filter(Boolean).join(", ");
      const why = /underfunded|insufficient_balance|low_reserve/.test(list) ? `${source.publicKey()} does not have enough XLM` : "The transaction was refused";
      throw new Error(`${why} (${list}).`);
    }
    if (!isHorizonFault(err)) throw err;
    // The same transaction again if Horizon may have taken it. It can only count once.
    return submitWithRpc(network, tx ?? (async (rpcServer) => build(await rpcServer.getAccount(source.publicKey())))).catch((second: Error) => {
      throw new Error(`${describeHorizonFault(err)} The public RPC node did not help either: ${second.message}`);
    });
  }
}

type Signed = ReturnType<TransactionBuilder["build"]>;

async function submitWithRpc(network: "testnet" | "mainnet", tx: Signed | ((server: rpc.Server) => Promise<Signed>)): Promise<string> {
  const server = new rpc.Server(network === "mainnet" ? "https://mainnet.sorobanrpc.com" : "https://soroban-testnet.stellar.org");
  const signed = typeof tx === "function" ? await tx(server) : tx;
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`the transaction was not accepted (${sent.status}).`);
  const result = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (result.status !== "SUCCESS") throw new Error(`the transaction ended as ${result.status} (${sent.hash}).`);
  return sent.hash;
}

function statusOf(err: unknown): number | undefined {
  return (err as { response?: { status?: number } } | undefined)?.response?.status;
}

/** True when Stellar's Horizon server failed or could not be reached, and not when it refused something. */
export function isHorizonFault(err: unknown): boolean {
  const status = statusOf(err);
  return status !== undefined ? status >= 500 || status === 429 : /fetch failed|network error|timeout|ECONN|ENOTFOUND|EAI_AGAIN/i.test(String((err as Error)?.message));
}

export function describeHorizonFault(err: unknown): string {
  const status = statusOf(err);
  if ((err as Error).message?.startsWith("Stellar's public Horizon")) return (err as Error).message;
  return `Stellar's public Horizon server failed (${status ? `HTTP ${status}` : (err as Error).message}). This is a fault of that server, not of Inferenx. Try again in a few minutes.`;
}

/** XLM an account can send: its balance without the reserve that Stellar locks for each entry. */
export function spendableXlm(account: Horizon.AccountResponse): number {
  const native = account.balances.find((b) => b.asset_type === "native") as { balance: string; selling_liabilities?: string } | undefined;
  const entries = 2 + account.subentry_count + account.num_sponsoring - account.num_sponsored;
  return Math.max(0, Number(native?.balance ?? 0) - Number(native?.selling_liabilities ?? 0) - entries * 0.5);
}
