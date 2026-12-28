/**
 * Tells a failing Stellar RPC node apart from a fault of our own. Public nodes are sometimes busy or
 * behind, and that says nothing about Inferenx. Only errors that name the node count. Everything
 * else stays a failure, and an RPC fault never counts as a pass.
 */
import { createPalette } from "../../packages/cli/src/colors.js";

const NODE_FAULT = /CHAIN_UNAVAILABLE|RPC_UNAVAILABLE|Stellar RPC is (temporarily )?unavailable|Stellar RPC error:? -32(603|0\d\d)|preflight queue full|TRY_AGAIN_LATER|public Horizon server failed/;
export const RPC_NOTE = "A public Stellar server failed. This is not a fault of Inferenx, so run it again.";

export async function isRpcFault(text: string): Promise<boolean> {
  if (NODE_FAULT.test(text)) return true;
  // The RPC node says that an account does not exist. Horizon knows whether that is true.
  const account = text.match(/Account not found: (G[A-Z2-7]{55})/)?.[1];
  if (!account) return false;
  const found = await Promise.all(
    ["horizon", "horizon-testnet"].map((host) => fetch(`https://${host}.stellar.org/accounts/${account}`).then((r) => r.ok, () => false)),
  );
  return found.includes(true);
}

/** Prints why a script stopped. The harness looks for the word at the start of the line. */
export async function reportStop(err: unknown, prefix = ""): Promise<void> {
  const c = createPalette();
  const text = err instanceof Error ? err.message : String(err);
  if (await isRpcFault(text)) console.error(`${c.warn("RPC ")} ${c.warn(RPC_NOTE)}\n      ${text}`);
  else console.error(`${prefix ? `${c.err(prefix)} ` : ""}${c.err(text)}`);
}
