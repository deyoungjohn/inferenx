import {
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

export interface GatewayHealth {
  status: string;
  service: string;
  protocol: string;
  network: "testnet" | "mainnet";
  channelFactoryContract: string;
  defaultAssetContract: string;
  gatewayRecipientPublicKey?: string;
  experimentalUnauditedContract: boolean;
  maxChannelDepositUnits: string;
  uptimeSeconds: number;
}

export interface ModelItem {
  id: string;
  provider: string;
  contextWindow: number;
  inputPriceUnitsPer1M: string;
  outputPriceUnitsPer1M: string;
  inputPriceUsdPer1M: string;
  outputPriceUsdPer1M: string;
  supportsStreaming: boolean;
}

export interface RecentTx {
  type: "open" | "top_up" | "settle" | "close" | "dispute";
  channelId: string;
  assetCode: string;
  amountUnits: string;
  txHash: string;
  explorerUrl: string;
  timestamp: string;
}

export interface GatewayStatsResponse {
  network: "testnet" | "mainnet";
  totalChannels: number;
  activeChannels: number;
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalSettledUnitsByAsset: Record<string, string>;
  recentTxs: RecentTx[];
}

export interface ChannelStatusResponse {
  channelId: string;
  network: "testnet" | "mainnet";
  status: "OPEN" | "CLOSING" | "CLOSED";
  from: string;
  to: string;
  token: string;
  commitmentKey: string;
  depositedUnits: string;
  withdrawnUnits: string;
  balanceUnits: string;
  latestCommittedUnits: string;
  billedUnits?: string;
  refundWaitingPeriodLedgers: number;
  closeEffectiveAtLedger: number | null;
  tokensMetered: number;
  updatedAt: string;
}

export interface BrowserSession {
  mode: "ephemeral" | "wallet" | "manual";
  walletName?: string;
  funderPublicKey?: string;
  funderSecret?: string;
  commitmentPublicKey?: string;
  commitmentSecret?: string;
  channelId?: string;
  network: "testnet" | "mainnet";
}

export interface OpenChannelInBrowserParams {
  gatewayUrl?: string;
  funderPublicKey: string;
  funderSecret?: string;
  commitmentSecret?: string;
  initialDepositUnits?: bigint;
  refundWaitingPeriodLedgers?: number;
  signTransaction?: (params: {
    xdr: string;
    network: "testnet" | "mainnet";
    publicKey?: string;
  }) => Promise<string>;
}

export interface OpenChannelInBrowserResult {
  channelId: string;
  txHash: string;
  commitmentPublicKey: string;
  commitmentSecret: string;
  network: "testnet" | "mainnet";
}

const GATEWAY_URL_KEY = "inferenx.gatewayUrl";
const SESSION_KEY = "inferenx.browserSession";

export const VERIFIED_TESTNET_FACTORY =
  "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";

export const VERIFIED_TESTNET_TXS: RecentTx[] = [
  {
    type: "open",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "10000000",
    txHash: "30f75110f76dee4cf80948f8e28751fd1bc08ba148288d6fdd77fdb952e04636",
    explorerUrl:
      "https://explorer.inferenx.dev/testnet/tx/30f75110f76dee4cf80948f8e28751fd1bc08ba148288d6fdd77fdb952e04636",
    timestamp: "2026-12-21T15:04:00.000Z",
  },
  {
    type: "top_up",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "5000000",
    txHash: "5dad8b8b25a553653ee1a37d773fde82f047bfada5617d875f59919d5c705fbc",
    explorerUrl:
      "https://explorer.inferenx.dev/testnet/tx/5dad8b8b25a553653ee1a37d773fde82f047bfada5617d875f59919d5c705fbc",
    timestamp: "2026-12-21T15:04:20.000Z",
  },
  {
    type: "settle",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "17",
    txHash: "83111715644d62721673994fc8960d4cda32b95ab4baad52549be8d33b8d47e1",
    explorerUrl:
      "https://explorer.inferenx.dev/testnet/tx/83111715644d62721673994fc8960d4cda32b95ab4baad52549be8d33b8d47e1",
    timestamp: "2026-12-21T15:04:35.000Z",
  },
  {
    type: "close",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "24",
    txHash: "c68b1900728cdc13a9518f87a351d2c4556911219807dadad80efb81d336261d",
    explorerUrl:
      "https://explorer.inferenx.dev/testnet/tx/c68b1900728cdc13a9518f87a351d2c4556911219807dadad80efb81d336261d",
    timestamp: "2026-12-21T15:04:50.000Z",
  },
  {
    type: "dispute",
    channelId: "CCVWCPNGO4ASHXIU2HSWKJ4F7MSDSPXVYM5RCFFDZC7ZEKIA4DXGLKDZ",
    assetCode: "NATIVE",
    amountUnits: "14999984",
    txHash: "38be2260f3c234ad72ee587555cf28096919f95b5cd1059ee1c820a0d7e3cf63",
    explorerUrl:
      "https://explorer.inferenx.dev/testnet/tx/38be2260f3c234ad72ee587555cf28096919f95b5cd1059ee1c820a0d7e3cf63",
    timestamp: "2026-12-21T15:40:15.000Z",
  },
];

function sanitizeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function getGatewayUrl(): string {
  const saved = typeof window !== "undefined" ? localStorage.getItem(GATEWAY_URL_KEY) : null;
  if (saved) {
    const clean = sanitizeHttpUrl(saved);
    if (clean) return clean;
  }
  const envUrl = (import.meta.env.VITE_GATEWAY_URL as string | undefined) ?? "http://localhost:8787";
  return sanitizeHttpUrl(envUrl) ?? "http://localhost:8787";
}

export function setGatewayUrl(url: string): void {
  const clean = sanitizeHttpUrl(url);
  if (!clean) {
    throw new Error("Gateway URL must start with http:// or https://");
  }
  localStorage.setItem(GATEWAY_URL_KEY, clean);
}

export function getChainRpcUrl(network: "testnet" | "mainnet"): string {
  const envUrl = (import.meta.env.VITE_CHAIN_RPC_URL as string | undefined)?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, "");
  throw new Error(
    `Missing VITE_CHAIN_RPC_URL for ${network}. Set VITE_CHAIN_RPC_URL in packages/web/.env to open payment channels or sign commitments in the browser.`,
  );
}

let inMemoryFunderSecret: string | undefined;
let inMemoryCommitmentSecret: string | undefined;

export function loadBrowserSession(): BrowserSession | null {
  try {
    // Clear any legacy localStorage session so secrets are never persisted across browser restarts
    if (typeof localStorage !== "undefined" && localStorage.getItem(SESSION_KEY)) {
      localStorage.removeItem(SESSION_KEY);
    }
    const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(SESSION_KEY) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BrowserSession;
    if (!parsed.funderSecret && inMemoryFunderSecret) {
      parsed.funderSecret = inMemoryFunderSecret;
    }
    if (!parsed.commitmentSecret && inMemoryCommitmentSecret) {
      parsed.commitmentSecret = inMemoryCommitmentSecret;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveBrowserSession(session: BrowserSession | null): void {
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(SESSION_KEY);
  }
  if (!session) {
    inMemoryFunderSecret = undefined;
    inMemoryCommitmentSecret = undefined;
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(SESSION_KEY);
    return;
  }
  inMemoryFunderSecret = session.funderSecret;
  inMemoryCommitmentSecret = session.commitmentSecret;
  // Never persist private secrets to Web Storage on Mainnet
  const toPersist: BrowserSession =
    session.network === "mainnet"
      ? { ...session, funderSecret: undefined, commitmentSecret: undefined }
      : { ...session };
  if (typeof sessionStorage !== "undefined") {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(toPersist));
  }
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildBrowserAuthHeaders(params: {
  method: string;
  path: string;
  channelId: string;
  commitmentSecret: string;
  body?: string;
}): Promise<Record<string, string>> {
  const timestamp = String(Date.now());
  const bodyBytes = new TextEncoder().encode(params.body ?? "");
  const digest = await crypto.subtle.digest("SHA-256", bodyBytes);
  const bodyHash = bytesToHex(new Uint8Array(digest));
  const canonical = [
    "inferenx:auth:v2",
    params.method.toUpperCase(),
    params.path,
    params.channelId,
    timestamp,
    bodyHash,
  ].join(":");
  const kp = Keypair.fromSecret(params.commitmentSecret);
  const msg = new TextEncoder().encode(canonical);
  const sig = kp.sign(Buffer.from(msg));
  return {
    "X-Inferenx-Auth-Ts": timestamp,
    "X-Inferenx-Auth-Sig": bytesToHex(new Uint8Array(sig)),
  };
}

export function verifyReceiptBrowser(
  receipt: {
    requestId?: string;
    channelId?: string;
    model?: string;
    promptTokens?: number;
    completionTokens?: number;
    costUnits?: string;
    cumulativeCommittedUnits?: string;
    timestamp?: string;
    gatewayPublicKey?: string;
    gatewaySignature?: string;
  },
  expectedGatewayPublicKey?: string,
): boolean {
  try {
    if (
      !receipt.requestId ||
      !receipt.channelId ||
      !receipt.model ||
      receipt.promptTokens === undefined ||
      receipt.completionTokens === undefined ||
      !receipt.costUnits ||
      !receipt.cumulativeCommittedUnits ||
      !receipt.timestamp ||
      !receipt.gatewayPublicKey ||
      !receipt.gatewaySignature
    ) {
      return false;
    }
    if (!expectedGatewayPublicKey || receipt.gatewayPublicKey !== expectedGatewayPublicKey) {
      return false;
    }
    const canonical = JSON.stringify({
      channelId: receipt.channelId,
      completionTokens: receipt.completionTokens,
      costUnits: receipt.costUnits,
      cumulativeCommittedUnits: receipt.cumulativeCommittedUnits,
      model: receipt.model,
      promptTokens: receipt.promptTokens,
      requestId: receipt.requestId,
      timestamp: receipt.timestamp,
    });
    const data = new TextEncoder().encode(`inferenx:receipt:v1:${canonical}`);
    const kp = Keypair.fromPublicKey(receipt.gatewayPublicKey);
    const sigBytes = hexToBytes(receipt.gatewaySignature);
    return kp.verify(Buffer.from(data), Buffer.from(sigBytes));
  } catch {
    return false;
  }
}

export function shortenAddress(addr: string, head = 4, tail = 4): string {
  if (!addr || addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export function formatBaseUnits(unitsStr: string | bigint): string {
  const val = typeof unitsStr === "bigint" ? unitsStr : BigInt(unitsStr || "0");
  const whole = val / 10_000_000n;
  const frac = (val % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export async function fetchGatewayHealth(baseUrl = getGatewayUrl()): Promise<GatewayHealth> {
  const res = await fetch(`${baseUrl}/health`);
  if (!res.ok) throw new Error(`Gateway /health returned ${res.status}`);
  return (await res.json()) as GatewayHealth;
}

export async function fetchGatewayModels(baseUrl = getGatewayUrl()): Promise<ModelItem[]> {
  const res = await fetch(`${baseUrl}/v1/models`);
  if (!res.ok) throw new Error(`Gateway /v1/models returned ${res.status}`);
  const json = (await res.json()) as { data?: ModelItem[] };
  return json.data ?? [];
}

export async function fetchGatewayStats(baseUrl = getGatewayUrl()): Promise<GatewayStatsResponse> {
  const res = await fetch(`${baseUrl}/v1/stats`);
  if (!res.ok) throw new Error(`Gateway /v1/stats returned ${res.status}`);
  return (await res.json()) as GatewayStatsResponse;
}

export async function fetchChannelStatus(
  channelId: string,
  baseUrl = getGatewayUrl(),
): Promise<ChannelStatusResponse> {
  const res = await fetch(`${baseUrl}/v1/channels/${encodeURIComponent(channelId)}`);
  if (!res.ok) throw new Error(`Channel lookup failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as ChannelStatusResponse;
}

export async function postChannelAction(
  channelId: string,
  action: "settle" | "close",
  baseUrl = getGatewayUrl(),
  commitmentSecret?: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = commitmentSecret
    ? await buildBrowserAuthHeaders({
        method: "POST",
        path: `/v1/channels/${channelId}/${action}`,
        channelId,
        commitmentSecret,
      })
    : {};
  const res = await fetch(`${baseUrl}/v1/channels/${encodeURIComponent(channelId)}/${action}`, {
    method: "POST",
    headers,
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(json.error ?? json.message ?? `${action} failed (${res.status})`));
  }
  return json;
}

/**
 * Opens a new one-way payment channel directly from the browser matching
 * `packages/sdk-client/src/channel-rpc.ts`, then registers it with the gateway.
 */
export async function openChannelInBrowser(
  params: OpenChannelInBrowserParams,
): Promise<OpenChannelInBrowserResult> {
  const gatewayUrl = (params.gatewayUrl ?? getGatewayUrl()).replace(/\/+$/, "");
  const health = await fetchGatewayHealth(gatewayUrl);

  if (!health.channelFactoryContract) {
    throw new Error("Gateway /health did not return a channel factory contract ID.");
  }
  if (!health.gatewayRecipientPublicKey) {
    throw new Error("Gateway /health did not return a recipient public key.");
  }
  if (!health.defaultAssetContract) {
    throw new Error("Gateway /health did not return a default asset contract ID.");
  }

  const rpcUrl = getChainRpcUrl(health.network);
  const networkPassphrase =
    health.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;

  const commitmentKeypair = params.commitmentSecret
    ? Keypair.fromSecret(params.commitmentSecret)
    : Keypair.random();

  const salt = new Uint8Array(32);
  crypto.getRandomValues(salt);

  const initialDepositUnits = params.initialDepositUnits ?? 10_000_000n;
  const refundWaitingPeriodLedgers = params.refundWaitingPeriodLedgers ?? 10;

  const server = new rpc.Server(rpcUrl);
  const account = await server.getAccount(params.funderPublicKey);
  const factory = new Contract(health.channelFactoryContract);

  const rawTx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(
      factory.call(
        "open",
        nativeToScVal(salt, { type: "bytes" }),
        nativeToScVal(health.defaultAssetContract, { type: "address" }),
        nativeToScVal(params.funderPublicKey, { type: "address" }),
        nativeToScVal(commitmentKeypair.rawPublicKey(), { type: "bytes" }),
        nativeToScVal(health.gatewayRecipientPublicKey, { type: "address" }),
        nativeToScVal(initialDepositUnits, { type: "i128" }),
        nativeToScVal(refundWaitingPeriodLedgers, { type: "u32" }),
      ),
    )
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(rawTx);

  let signedTx: ReturnType<typeof TransactionBuilder.fromXDR>;
  if (params.funderSecret) {
    prepared.sign(Keypair.fromSecret(params.funderSecret));
    signedTx = prepared;
  } else if (params.signTransaction) {
    const signedXdr = await params.signTransaction({
      xdr: prepared.toXDR(),
      network: health.network,
      publicKey: params.funderPublicKey,
    });
    signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } else {
    throw new Error("No signing method available for this wallet session.");
  }

  const sendRes = await server.sendTransaction(signedTx);
  if (sendRes.status === "ERROR") {
    throw new Error("Could not submit the channel open transaction to the network.");
  }

  let channelId = "";
  for (let i = 0; i < 30; i += 1) {
    const status = await server.getTransaction(sendRes.hash);
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      if (!status.returnValue) {
        throw new Error("Channel transaction confirmed without returning a contract ID.");
      }
      channelId = String(scValToNative(status.returnValue));
      break;
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Channel open transaction failed on-chain (${sendRes.hash}).`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!channelId) {
    throw new Error(`Timed out waiting for channel open confirmation (${sendRes.hash}).`);
  }
  if (!channelId.startsWith("C") || channelId.length !== 56) {
    throw new Error(`Unexpected channel contract ID returned: ${channelId}`);
  }

  const regRes = await fetch(`${gatewayUrl}/v1/channels/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      channelId,
      commitmentKey: commitmentKeypair.publicKey(),
    }),
  });
  if (!regRes.ok) {
    const errText = await regRes.text().catch(() => "");
    throw new Error(
      `Channel ${shortenAddress(channelId, 6, 4)} opened on-chain, but gateway registration failed (${regRes.status}): ${errText}`,
    );
  }

  return {
    channelId,
    txHash: sendRes.hash,
    commitmentPublicKey: commitmentKeypair.publicKey(),
    commitmentSecret: commitmentKeypair.secret(),
    network: health.network,
  };
}

const SIMULATION_DUMMY_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export async function signCommitmentBrowser(params: {
  channelId: string;
  cumulativeAmountUnits: bigint;
  network: "testnet" | "mainnet";
  commitmentKeypair: Keypair;
}): Promise<string> {
  const rpcUrl = getChainRpcUrl(params.network);
  const networkPassphrase =
    params.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;

  const server = new rpc.Server(rpcUrl);
  const ch = new Contract(params.channelId);
  const dummy = new Account(SIMULATION_DUMMY_ACCOUNT, "0");

  const simTx = new TransactionBuilder(dummy, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(
      ch.call(
        "prepare_commitment",
        nativeToScVal(params.cumulativeAmountUnits, { type: "i128" }),
      ),
    )
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(simTx);
  if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
    throw new Error(
      `prepare_commitment simulation failed: ${
        rpc.Api.isSimulationError(sim) ? sim.error : "missing retval"
      }`,
    );
  }

  const rawBytes = scValToNative(sim.result.retval) as Uint8Array;
  const sig = params.commitmentKeypair.sign(rawBytes as unknown as Buffer);
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function formatUsdFromUnits(units: string | bigint | null | undefined): string {
  if (units === null || units === undefined) return "$0.00";
  try {
    const raw = typeof units === "bigint" ? units : BigInt(units || "0");
    if (raw <= 0n) return "$0.00";
    const usd = Number(raw) / 10_000_000;
    if (usd < 0.01) return `$${usd.toFixed(4)}`;
    return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  } catch {
    return "$0.00";
  }
}
