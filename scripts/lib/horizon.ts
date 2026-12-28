/** Classic Stellar transactions for the scripts, with errors that say what is wrong. */
import { type Horizon, type Keypair, Networks, type Operation, TransactionBuilder } from "@stellar/stellar-sdk";

type AnyOperation = ReturnType<typeof Operation.payment>;

export const submitOperation = (server: Horizon.Server, network: "testnet" | "mainnet", source: Keypair, operation: unknown): Promise<string> =>
  submitOperations(server, network, source, [operation]);

export async function submitOperations(
  server: Horizon.Server,
  network: "testnet" | "mainnet",
  source: Keypair,
  operations: unknown[],
): Promise<string> {
  const builder = new TransactionBuilder(await server.loadAccount(source.publicKey()), {
    fee: "10000",
    networkPassphrase: network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET,
  });
  for (const operation of operations) builder.addOperation(operation as AnyOperation);
  const tx = builder.setTimeout(90).build();
  tx.sign(source);
  try {
    return (await server.submitTransaction(tx)).hash;
  } catch (err) {
    const codes = (err as { response?: { data?: { extras?: { result_codes?: { transaction?: string; operations?: string[] } } } } })
      .response?.data?.extras?.result_codes;
    if (!codes) throw err;
    const list = [codes.transaction, ...(codes.operations ?? [])].filter(Boolean).join(", ");
    const why = /underfunded|insufficient_balance|low_reserve/.test(list) ? `${source.publicKey()} does not have enough XLM` : "The transaction was refused";
    throw new Error(`${why} (${list}).`);
  }
}

/** XLM an account can send: its balance without the reserve that Stellar locks for each entry. */
export function spendableXlm(account: Horizon.AccountResponse): number {
  const native = account.balances.find((b) => b.asset_type === "native") as { balance: string; selling_liabilities?: string } | undefined;
  const entries = 2 + account.subentry_count + account.num_sponsoring - account.num_sponsored;
  return Math.max(0, Number(native?.balance ?? 0) - Number(native?.selling_liabilities ?? 0) - entries * 0.5);
}
