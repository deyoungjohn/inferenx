/**
 * Attacks the deployed gateway and our own client the way a thief would, and checks that nothing is
 * stolen. Each attack uses a channel opened for this run. See the threat table in README.md.
 */
import { Keypair, must, type Check } from "./adversarial/core.js";
import type { Live } from "./adversarial/live.js";
import { runSuite } from "./suite.js";

const CHAT = "/v1/chat/completions";
type Channel = Awaited<ReturnType<Live["main"]>>;

async function send(live: Live, path: string, body: string, headers: Record<string, string> = {}, method = "POST") {
  const res = await live.fetch(live.gatewayUrl + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(method === "GET" ? {} : { body }),
  });
  const text = await res.text();
  let error = "";
  try {
    const { error: e, code } = JSON.parse(text) as { error?: unknown; code?: string };
    error = typeof e === "string" ? e : String((e as { code?: unknown } | undefined)?.code ?? code ?? "");
  } catch {
    // Not JSON.
  }
  return { status: res.status, error, text };
}

/** Every variant must be refused with a client error. A server error would mean it was not foreseen. */
async function allRefused(attempts: Record<string, () => Promise<{ status: number; error: string }>>): Promise<string> {
  const seen: string[] = [];
  for (const [name, attempt] of Object.entries(attempts)) {
    const { status, error } = await attempt();
    // A contract without channel data looks like an RPC problem to the gateway. It refuses both.
    const refused = (status >= 400 && status < 500 && status !== 429) || error === "RPC_UNAVAILABLE";
    must(refused, `${name}: status ${status} ${error}`);
    seen.push(`${name}: ${status}${error ? ` ${error}` : ""}`);
  }
  return seen.join("; ");
}

const chatBody = (live: Live, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ model: live.model, max_tokens: 16, messages: [{ role: "user", content: "Say hi." }], ...extra });

function commit(live: Live, channel: Channel, units: bigint, signature: string, key = channel.key) {
  const path = `/v1/channels/${channel.id}/commit`;
  const body = JSON.stringify({ cumulativeAmountUnits: String(units), commitmentSignatureHex: signature, signatureHex: signature });
  return send(live, path, body, live.signed({ ...channel, key }, path, body));
}

const checks: Array<Check<Live>> = [
  {
    id: "T01",
    area: "Gateway",
    title: "A stranger cannot spend from someone else's channel",
    run: async (live) => {
      const channel = await live.main();
      // Credit is there for the taking, so only the signature check stands in the way.
      await live.newClient().submitCommitment(channel.id, 50_000n, channel.key);
      const { billed } = await live.status(channel);
      const body = chatBody(live);
      const good = live.signed(channel, CHAT, body);
      const seen = await allRefused({
        "no signature": () => send(live, CHAT, body, { "x-inferenx-channel-id": channel.id }),
        "another key": () => send(live, CHAT, body, live.signed({ ...channel, key: Keypair.random() }, CHAT, body)),
        "changed request": () => send(live, CHAT, chatBody(live, { max_tokens: 4000 }), good),
        "signature for another path": () => send(live, CHAT, body, live.signed(channel, "/v1/images/generations", body)),
        "10 minutes old": () =>
          send(live, CHAT, body, {
            "x-inferenx-channel-id": channel.id,
            ...live.code.shared.signChannelAuthHeaders({
              method: "POST",
              path: CHAT,
              channelId: channel.id,
              commitmentKeypair: channel.key,
              body,
              timestamp: String(Date.now() - 600_000),
            }),
          }),
      });
      must((await live.status(channel)).billed === billed, "a refused request was billed");
      return seen;
    },
  },
  {
    id: "T02",
    area: "Gateway",
    title: "A captured request cannot be sent again",
    run: async (live) => {
      const channel = await live.main();
      const body = chatBody(live);
      const headers = live.signed(channel, CHAT, body);
      await send(live, CHAT, body, headers);
      const { billed } = await live.status(channel);
      const seen = await allRefused({ "second time": () => send(live, CHAT, body, headers) });
      must((await live.status(channel)).billed === billed, "the repeat was billed");
      return seen;
    },
  },
  {
    id: "T03",
    area: "Gateway",
    title: "Forged payments buy nothing",
    run: async (live) => {
      const channel = await live.main();
      const before = await live.status(channel);
      const more = before.signed + 1_000n;
      const net = live.code.sdk.defaultRpcConfig(live.options.network);
      const sign = (cumulativeAmountUnits: bigint, commitmentKeypair: Channel["key"]) =>
        live.code.rpc.signChannelCommitment({ net, channelId: channel.id, cumulativeAmountUnits, commitmentKeypair });
      const real = await sign(more, channel.key);
      const beyond = live.depositUnits * 5n;
      const seen = await allRefused({
        "signed by another key": async () => commit(live, channel, more, await sign(more, Keypair.random())),
        "raised after signing": () => commit(live, channel, more + 5_000n, real),
        "more than the deposit": async () => commit(live, channel, beyond, await sign(beyond, channel.key)),
        "random bytes": () => commit(live, channel, more, "ab".repeat(64)),
      });
      must((await live.status(channel)).signed === before.signed, "the signed amount changed");
      return seen;
    },
  },
  {
    id: "T04",
    area: "Gateway",
    title: "A channel cannot be hijacked or closed by a stranger",
    run: async (live) => {
      const channel = await live.main();
      const thief = Keypair.random();
      const path = (action: string) => `/v1/channels/${channel.id}/${action}`;
      const register = JSON.stringify({ channelId: channel.id, commitmentKey: thief.publicKey() });
      const seen = await allRefused({
        "register with a new key": () => send(live, "/v1/channels/register", register),
        "close without a signature": () => send(live, path("close"), "{}"),
        "close with another key": () => send(live, path("close"), "{}", live.signed({ ...channel, key: thief }, path("close"), "{}")),
        "settle with another key": () => send(live, path("settle"), "{}", live.signed({ ...channel, key: thief }, path("settle"), "{}")),
      });
      must((await live.status(channel)).status === "OPEN", "the channel is not open any more");
      return seen;
    },
  },
  {
    id: "T05",
    area: "Gateway",
    title: "Contracts that are not payment channels are not accepted",
    run: (live) => {
      const register = (channelId: string) =>
        send(live, "/v1/channels/register", JSON.stringify({ channelId, commitmentKey: Keypair.random().publicKey() }));
      return allRefused({
        "a token contract": () => register(live.asset.contractId),
        "the channel factory": () => register(live.health.channelFactoryContract),
        "not an address": () => register("CAAA"),
      });
    },
  },
  {
    id: "T06",
    area: "Gateway",
    title: "Nobody can make the gateway pay network fees for other transactions",
    run: async (live) => {
      const { Account, Asset, Operation, TransactionBuilder, Networks } = await import("@stellar/stellar-sdk");
      const theft = new TransactionBuilder(new Account(live.funder.publicKey(), "1"), {
        fee: "100",
        networkPassphrase: live.mainnet ? Networks.PUBLIC : Networks.TESTNET,
      })
        .addOperation(Operation.payment({ destination: live.health.gatewayRecipientPublicKey, asset: Asset.native(), amount: "1" }))
        .setTimeout(60)
        .build();
      theft.sign(live.funder as never);
      const xdr = theft.toXDR();
      const rpc = (method: string, params: unknown) => () =>
        send(live, "/v1/rpc", JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
      return allRefused({
        "sponsor an ordinary payment": () => send(live, "/v1/channels/sponsor-open", JSON.stringify({ txXdr: xdr })),
        "sponsor garbage": () => send(live, "/v1/channels/sponsor-open", JSON.stringify({ txXdr: "AAAA" })),
        ...(live.health.rpcProxyAvailable
          ? {
              "send it through our paid RPC": rpc("sendTransaction", { transaction: xdr }),
              "call another RPC method": rpc("getVersionInfo", {}),
            }
          : {}),
      });
    },
  },
  {
    id: "T07",
    area: "Gateway",
    title: "Requests cannot make the gateway fetch internal addresses or run broken input",
    run: async (live) => {
      const channel = await live.main();
      const ask = (body: string) => () => send(live, CHAT, body, live.signed(channel, CHAT, body));
      const image = (url: string) => chatBody(live, { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url } }] }] });
      return allRefused({
        "cloud metadata as an image": ask(image("http://169.254.169.254/latest/meta-data/")),
        "a local file as an image": ask(image("file:///etc/passwd")),
        "negative token limit": ask(chatBody(live, { max_tokens: -1 })),
        "no messages": ask(chatBody(live, { messages: [] })),
        "not JSON": ask("{"),
      });
    },
  },
  {
    id: "T08",
    area: "Gateway",
    title: "Models with no fixed price, or that the network does not allow, cannot be used",
    run: async (live) => {
      const channel = await live.main();
      const ask = (model: string) => () => {
        const body = chatBody(live, { model });
        return send(live, CHAT, body, live.signed(channel, CHAT, body));
      };
      return allRefused({
        "openrouter/auto": ask("openrouter/auto"),
        "an unknown model": ask("nobody/nothing"),
        ...(live.mainnet ? {} : { "a paid model on Testnet": ask("openai/gpt-4o-mini") }),
      });
    },
  },
  {
    id: "T09",
    area: "Gateway",
    title: "Public pages and errors reveal no secret",
    run: async (live) => {
      const pages = ["/health", "/v1/stats", "/llms.txt", "/.well-known/agent.json", "/.well-known/mpp.json", "/v1/assets", "/does-not-exist"];
      for (const page of pages) {
        const { text } = await send(live, page, "", {}, "GET");
        const leak = text.match(/\bS[A-Z2-7]{55}\b|sk-or-[\w-]{8,}|redis:\/\/|at \w+ \(\/|node_modules/);
        must(!leak, `${page} contains ${leak?.[0].slice(0, 6)}...`);
      }
      return `${pages.length} pages searched for secret keys, API keys, database addresses and stack traces`;
    },
  },
  {
    id: "T10",
    area: "MCP",
    title: "The hosted MCP server refuses unsigned payments and never asks for a secret key",
    run: async (live) => {
      const channel = await live.main();
      const thief = { ...channel, key: Keypair.random() };
      const body = { channelId: channel.id, finalCommitmentUnits: "", authNonce: `threat-${Keypair.random().publicKey().slice(1, 25)}` };
      const close = await live.hostedMcp(thief, "inferenx_close_channel", body, { finalCommitmentUnits: undefined });
      must(close.isError, "a stranger closed the channel over MCP");
      must((await live.status(channel)).status === "OPEN", "the channel is not open any more");
      const res = await live.fetch(`${live.gatewayUrl}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const { result } = (await res.json()) as { result: { tools: Array<{ name: string; inputSchema: { properties?: object } }> } };
      const asks = result.tools.flatMap((t) => Object.keys(t.inputSchema.properties ?? {}).filter((k) => /secret|private/i.test(k)));
      must(asks.length === 0, `tools ask for ${asks.join(", ")}`);
      return `closing with another key: ${close.text.slice(0, 80)}; none of ${result.tools.length} tools takes a secret`;
    },
  },
  {
    id: "T11",
    area: "SDK",
    title: "A fake gateway cannot make our client deposit into its own contract",
    run: async (live) => {
      const url = live.gatewayUrl + CHAT;
      const request = { method: "POST", headers: { "content-type": "application/json" }, body: chatBody(live, { stream: true }) };
      const real = await live.fetch(url, request);
      const text = await real.text();
      must(real.status === 402, `the gateway answered ${real.status} instead of asking for payment`);
      const evil = live.asset.contractId;
      const swap = (s: string) => s.replaceAll(live.health.channelFactoryContract, evil);
      const headers = Object.fromEntries([...real.headers].filter(([k]) => /authenticate|payment|content-type/.test(k)).map(([k, v]) => [k, swap(v)]));
      must(JSON.stringify(headers).includes(evil) || swap(text) !== text, "the offer names no factory to swap");
      let asked = 0;
      const error = await live.code.sdk
        .executeStellarCheckout({
          url,
          ...request,
          network: live.options.network,
          funderKeypair: live.funder,
          fetchImpl: (async () => ((asked += 1), new Response(swap(text), { status: 402, headers }))) as typeof fetch,
        })
        .then((r) => (r.openedNewChannel ? undefined : `not paid (${r.status})`), (err: Error) => err.message);
      must(error !== undefined, "it opened a channel through the attacker's contract");
      return `${error.slice(0, 160)} (it was asked for payment ${asked} times)`;
    },
  },
  {
    id: "T12",
    area: "Gateway",
    title: "After all attacks, the owner pays only for real answers",
    run: async (live) => {
      const channel = await live.main();
      const { billed } = await live.status(channel);
      const closed = await live.close(channel);
      const { withdrawnUnits } = await live.onChain(channel, billed);
      must(withdrawnUnits === billed, `billed ${billed} units, but the contract paid ${withdrawnUnits}`);
      return `billed ${billed} units, paid ${withdrawnUnits}, the rest was refunded, ${closed.explorerUrl}`;
    },
  },
];

await runSuite("Inferenx: attacks", checks);
