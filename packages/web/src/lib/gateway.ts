import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

import { decodePayoutRecord, encodePayoutRecord, planPayout, type PayoutLog } from "@inferenx/shared/payout";

export type NetworkMode = "mainnet" | "testnet";

export interface GatewayHealth {
  status: string;
  service: string;
  protocol: string;
  network: NetworkMode;
  channelFactoryContract: string;
  defaultAssetContract: string;
  gatewayRecipientPublicKey?: string;
  experimentalUnauditedContract: boolean;
  maxChannelDepositUnits: string;
  minRefundWaitingPeriodLedgers?: number;
  rpcProxyAvailable?: boolean;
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
  scope?: "account" | "global";
  network: NetworkMode;
  totalChannels: number;
  activeChannels: number;
  totalRequests: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokensMetered?: number;
  totalSettledUnitsByAsset: Record<string, string>;
  recentTxs: RecentTx[];
}

export interface GatewayAsset {
  code: string;
  name: string;
  network: NetworkMode;
  contractId: string;
  issuer: string;
  decimals: number;
  allowlisted: boolean;
  enabled: boolean;
  validation?: { valid: boolean; errors: string[] };
}

export interface ChannelStatusResponse {
  channelId: string;
  network: NetworkMode;
  status: "OPEN" | "CLOSING" | "CLOSED";
  from: string;
  to: string;
  token: string;
  assetCode?: string;
  commitmentKey: string;
  depositedUnits: string;
  withdrawnUnits: string;
  balanceUnits: string;
  latestCommittedUnits: string;
  latestSignatureHex?: string;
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
  network: NetworkMode;
}

export interface OpenChannelInBrowserParams {
  /** The network that the user chose. Another one is refused before anything is signed. */
  network: NetworkMode;
  gatewayUrl?: string;
  funderPublicKey: string;
  funderSecret?: string;
  commitmentSecret?: string;
  assetContractId?: string;
  assetCode?: string;
  initialDepositUnits?: bigint;
  refundWaitingPeriodLedgers?: number;
  signTransaction?: (params: {
    xdr: string;
    network: NetworkMode;
    publicKey?: string;
  }) => Promise<string>;
  /** Called as soon as the deposit is onchain, before the gateway knows the channel. Save the keys here. */
  onOpened?: (opened: OpenChannelInBrowserResult) => void;
}

export interface OpenChannelInBrowserResult {
  channelId: string;
  txHash: string;
  commitmentPublicKey: string;
  commitmentSecret: string;
  network: NetworkMode;
}

const ACTIVE_NETWORK_KEY = "inferenx.activeNetwork";
const LEGACY_GATEWAY_URL_KEY = "inferenx.gatewayUrl";
const LEGACY_SESSION_KEY = "inferenx.browserSession";

function gatewayUrlKeyFor(network: NetworkMode): string {
  return `inferenx.gatewayUrl.${network}`;
}

function sessionKeyFor(network: NetworkMode): string {
  return `inferenx.browserSession.${network}`;
}

export const VERIFIED_MAINNET_FACTORY =
  "CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO";

export const VERIFIED_TESTNET_FACTORY =
  "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";

export const VERIFIED_MAINNET_AGENT_WALLET_FACTORY =
  "CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D";

export const VERIFIED_TESTNET_AGENT_WALLET_FACTORY =
  "CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L";

export const VERIFIED_AGENT_WALLET_WASM_HASH =
  "0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8";

export function getAgentWalletFactoryId(network: NetworkMode): string {
  return network === "mainnet"
    ? VERIFIED_MAINNET_AGENT_WALLET_FACTORY
    : VERIFIED_TESTNET_AGENT_WALLET_FACTORY;
}

export const VERIFIED_TESTNET_TXS: RecentTx[] = [
  {
    type: "open",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "10000000",
    txHash: "30f75110f76dee4cf80948f8e28751fd1bc08ba148288d6fdd77fdb952e04636",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/30f75110f76dee4cf80948f8e28751fd1bc08ba148288d6fdd77fdb952e04636",
    timestamp: "2026-12-21T15:04:00.000Z",
  },
  {
    type: "top_up",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "5000000",
    txHash: "5dad8b8b25a553653ee1a37d773fde82f047bfada5617d875f59919d5c705fbc",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/5dad8b8b25a553653ee1a37d773fde82f047bfada5617d875f59919d5c705fbc",
    timestamp: "2026-12-21T15:04:20.000Z",
  },
  {
    type: "settle",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "17",
    txHash: "83111715644d62721673994fc8960d4cda32b95ab4baad52549be8d33b8d47e1",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/83111715644d62721673994fc8960d4cda32b95ab4baad52549be8d33b8d47e1",
    timestamp: "2026-12-21T15:04:35.000Z",
  },
  {
    type: "close",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "NATIVE",
    amountUnits: "24",
    txHash: "c68b1900728cdc13a9518f87a351d2c4556911219807dadad80efb81d336261d",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/c68b1900728cdc13a9518f87a351d2c4556911219807dadad80efb81d336261d",
    timestamp: "2026-12-21T15:04:50.000Z",
  },
  {
    type: "dispute",
    channelId: "CCVWCPNGO4ASHXIU2HSWKJ4F7MSDSPXVYM5RCFFDZC7ZEKIA4DXGLKDZ",
    assetCode: "NATIVE",
    amountUnits: "14999984",
    txHash: "38be2260f3c234ad72ee587555cf28096919f95b5cd1059ee1c820a0d7e3cf63",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/38be2260f3c234ad72ee587555cf28096919f95b5cd1059ee1c820a0d7e3cf63",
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

export function getActiveNetwork(): NetworkMode {
  if (typeof window === "undefined") return "mainnet";
  try {
    const saved = localStorage.getItem(ACTIVE_NETWORK_KEY);
    if (saved === "testnet" || saved === "mainnet") return saved;
  } catch {
    // ignore storage errors
  }
  return "mainnet";
}

export function setActiveNetwork(network: NetworkMode): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ACTIVE_NETWORK_KEY, network);
  } catch {
    // ignore storage errors
  }
}

export function getDefaultGatewayUrl(network: NetworkMode = getActiveNetwork()): string {
  const isLocalHost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

  if (network === "testnet") {
    const envTestnet = (import.meta.env.VITE_TESTNET_GATEWAY_URL as string | undefined)?.trim();
    if (envTestnet) {
      const clean = sanitizeHttpUrl(envTestnet);
      if (clean) return clean;
    }
    return isLocalHost ? "http://localhost:8788" : "https://testnet-api.inferenx.incepture.dev";
  }

  const envMainnet = (import.meta.env.VITE_GATEWAY_URL as string | undefined)?.trim();
  if (envMainnet) {
    const clean = sanitizeHttpUrl(envMainnet);
    if (clean) return clean;
  }
  return isLocalHost ? "http://localhost:8787" : "https://api.inferenx.incepture.dev";
}

export function getGatewayUrl(network: NetworkMode = getActiveNetwork()): string {
  if (typeof window !== "undefined") {
    try {
      const saved = localStorage.getItem(gatewayUrlKeyFor(network));
      if (saved) {
        const clean = sanitizeHttpUrl(saved);
        if (clean) return clean;
      }
      // Clear legacy single-network override key once migrated
      if (localStorage.getItem(LEGACY_GATEWAY_URL_KEY)) {
        localStorage.removeItem(LEGACY_GATEWAY_URL_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }
  return getDefaultGatewayUrl(network);
}

export function setGatewayUrl(url: string, network: NetworkMode = getActiveNetwork()): void {
  const clean = sanitizeHttpUrl(url);
  if (!clean) {
    throw new Error("Gateway URL must start with http:// or https://");
  }
  localStorage.setItem(gatewayUrlKeyFor(network), clean);
}

export function getChainRpcUrl(network: NetworkMode): string {
  if (network === "mainnet") {
    const envMainnet = (
      (import.meta.env.VITE_MAINNET_RPC_URL as string | undefined) ??
      (import.meta.env.VITE_CHAIN_RPC_URL as string | undefined)
    )?.trim();
    if (envMainnet && !envMainnet.includes("testnet")) return envMainnet.replace(/\/+$/, "");
    return "https://mainnet.sorobanrpc.com";
  }
  const envTestnet = (import.meta.env.VITE_TESTNET_RPC_URL as string | undefined)?.trim();
  if (envTestnet) return envTestnet.replace(/\/+$/, "");
  return "https://soroban-testnet.stellar.org";
}

const inMemorySecrets: Record<NetworkMode, { funderSecret?: string; commitmentSecret?: string }> = {
  mainnet: {},
  testnet: {},
};

export function loadBrowserSession(network: NetworkMode = getActiveNetwork()): BrowserSession | null {
  try {
    // Clear any legacy localStorage session so secrets are never persisted across browser restarts
    if (typeof localStorage !== "undefined" && localStorage.getItem(LEGACY_SESSION_KEY)) {
      localStorage.removeItem(LEGACY_SESSION_KEY);
    }
    const key = sessionKeyFor(network);
    const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(key) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BrowserSession;
    const mem = inMemorySecrets[network];
    if (!parsed.funderSecret && mem.funderSecret) {
      parsed.funderSecret = mem.funderSecret;
    }
    if (!parsed.commitmentSecret && mem.commitmentSecret) {
      parsed.commitmentSecret = mem.commitmentSecret;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveBrowserSession(
  session: BrowserSession | null,
  network: NetworkMode = session?.network ?? getActiveNetwork(),
): void {
  if (typeof localStorage !== "undefined") {
    localStorage.removeItem(LEGACY_SESSION_KEY);
  }
  const key = sessionKeyFor(network);
  if (!session) {
    inMemorySecrets[network] = {};
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(key);
    return;
  }
  inMemorySecrets[network] = {
    funderSecret: session.funderSecret,
    commitmentSecret: session.commitmentSecret,
  };
  // Never persist private secrets to Web Storage on Mainnet
  const toPersist: BrowserSession =
    network === "mainnet"
      ? { ...session, network, funderSecret: undefined, commitmentSecret: undefined }
      : { ...session, network };
  if (typeof sessionStorage !== "undefined") {
    sessionStorage.setItem(key, JSON.stringify(toPersist));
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

let lastAuthTimestampMs = 0;

export async function buildBrowserAuthHeaders(params: {
  method: string;
  path: string;
  channelId: string;
  commitmentSecret: string;
  body?: string;
}): Promise<Record<string, string>> {
  // The gateway accepts a signed request once, so two equal requests must not share a timestamp.
  const now = Date.now();
  lastAuthTimestampMs =
    lastAuthTimestampMs - now > 1000 ? now : Math.max(now, lastAuthTimestampMs + 1);
  const timestamp = String(lastAuthTimestampMs);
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
  const sig = kp.sign(msg as unknown as Buffer);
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
    return kp.verify(data as unknown as Buffer, sigBytes as unknown as Buffer);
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
  const num = Number(val) / 10_000_000;
  return num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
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

export async function fetchGatewayAssets(baseUrl = getGatewayUrl()): Promise<GatewayAsset[]> {
  const res = await fetch(`${baseUrl}/v1/assets`);
  if (!res.ok) return [];
  const json = (await res.json()) as { data?: GatewayAsset[] };
  return (json.data ?? []).filter((a) => a.enabled && a.allowlisted && a.validation?.valid !== false);
}

export async function fetchGatewayStats(
  baseUrl = getGatewayUrl(),
  scope?: { from?: string; channelId?: string },
): Promise<GatewayStatsResponse> {
  const params = new URLSearchParams();
  if (scope?.from?.trim()) params.set("from", scope.from.trim());
  if (scope?.channelId?.trim()) params.set("channelId", scope.channelId.trim());
  const qs = params.toString();
  const res = await fetch(`${baseUrl}/v1/stats${qs ? `?${qs}` : ""}`);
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

export async function fetchWalletChannels(
  funderPublicKey: string,
  baseUrl = getGatewayUrl(),
): Promise<ChannelStatusResponse[]> {
  if (!funderPublicKey.trim()) return [];
  const res = await fetch(
    `${baseUrl}/v1/channels?from=${encodeURIComponent(funderPublicKey.trim())}`,
  );
  if (!res.ok) return [];
  const json = (await res.json()) as { data?: ChannelStatusResponse[] };
  return Array.isArray(json.data) ? json.data : [];
}

/** Remembers what closing a channel already signed on top of its requests, also after a reload. */
const payoutLog: PayoutLog = {
  load: (channelId) => {
    const raw = localStorage.getItem(`inferenx.closing.${channelId}`);
    return raw ? decodePayoutRecord(raw) : undefined;
  },
  save: (channelId, record) => localStorage.setItem(`inferenx.closing.${channelId}`, encodePayoutRecord(record)),
};

/** Settles or closes a channel. The gateway pays out only against a signature for the exact bill. */
export async function postChannelAction(
  channelId: string,
  action: "settle" | "close",
  baseUrl = getGatewayUrl(),
  commitmentSecret?: string,
): Promise<Record<string, unknown>> {
  if (!commitmentSecret) {
    throw new Error(
      `To ${action} this channel, attach its commitment secret key. Without it you can still take the deposit back under "Emergency exit".`,
    );
  }
  const path = `/v1/channels/${channelId}/${action}`;
  for (let attempt = 1; ; attempt += 1) {
    const status = await fetchChannelStatus(channelId, baseUrl);
    if (action === "close" && status.status === "CLOSED") return { ok: true, alreadyClosed: true };
    const billed = BigInt(status.billedUnits ?? "0");
    const withdrawn = BigInt(status.withdrawnUnits);
    const dueUnits = billed > withdrawn ? billed : withdrawn;
    const sign = (cumulativeAmountUnits: bigint) =>
      signCommitmentBrowser({
        channelId,
        cumulativeAmountUnits,
        network: status.network,
        commitmentKeypair: Keypair.fromSecret(commitmentSecret),
        gatewayUrl: baseUrl,
      });
    // Signatures are deterministic, so making the latest one again proves that it is ours.
    const committed = BigInt(status.latestCommittedUnits);
    const isOurs = committed > 0n && (await sign(committed)) === status.latestSignatureHex;
    const signedUnits = isOurs ? committed : 0n;
    let plan: ReturnType<typeof planPayout>;
    try {
      plan = planPayout({ action, dueUnits, signedUnits, last: payoutLog.load(channelId) });
    } catch {
      throw new Error("The gateway bills more than you signed for, so nothing was paid.");
    }
    if (plan.record.signedUnits > signedUnits) payoutLog.save(channelId, plan.record);
    const body = JSON.stringify({
      finalCommitmentUnits: plan.units.toString(),
      finalCommitmentSignatureHex: await sign(plan.units),
    });
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(await buildBrowserAuthHeaders({ method: "POST", path, channelId, commitmentSecret, body })),
      },
      body,
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (res.ok) return json;
    // An answer that finished after the status was read raises the bill: sign the new total.
    if (attempt < 3 && json.error === "FINAL_COMMITMENT_BELOW_BILLED") continue;
    throw new Error(String(json.error ?? json.message ?? `${action} failed (${res.status})`));
  }
}

/**
 * Opens a new one-way payment channel directly from the browser matching
 * `packages/sdk-client/src/channel-rpc.ts`, then registers it with the gateway.
 */
/**
 * On Testnet the account was often created a second ago, and the next RPC node has not seen it yet.
 * Asks again for up to 24 seconds. On Mainnet a missing account is one that was never funded.
 */
export async function retryNewAccount<T>(network: string, run: () => Promise<T>, waitMs = 1_500): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (err) {
      if (!/account not found/i.test(err instanceof Error ? err.message : String(err))) throw err;
      if (network === "mainnet") throw new Error("This wallet is not active on Stellar Mainnet yet. Send it a few XLM first.");
      if (attempt >= 16) throw new Error("Stellar Testnet has not shown the new test account yet. Try again in a minute.");
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

export async function openChannelInBrowser(
  params: OpenChannelInBrowserParams,
): Promise<OpenChannelInBrowserResult> {
  const gatewayUrl = (params.gatewayUrl ?? getGatewayUrl()).replace(/\/+$/, "");
  const health = await fetchGatewayHealth(gatewayUrl);
  if (health.network !== params.network) {
    throw new Error(`This gateway works on ${health.network}, not on ${params.network}. Nothing was sent. Check the gateway URL in Settings.`);
  }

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
  const refundWaitingPeriodLedgers =
    params.refundWaitingPeriodLedgers ??
    health.minRefundWaitingPeriodLedgers ??
    (health.network === "mainnet" ? 17_280 : 10);

  const fallbackRpcUrl = health.rpcProxyAvailable ? `${gatewayUrl}/v1/rpc` : undefined;
  const factory = new Contract(health.channelFactoryContract);

  const prepared = await retryNewAccount(health.network, () => withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const account = await server.getAccount(params.funderPublicKey);
    const rawTx = new TransactionBuilder(account, {
      fee: health.network === "mainnet" ? "100000" : "10000",
      networkPassphrase,
    })
      .addOperation(
        factory.call(
          "open",
          nativeToScVal(salt, { type: "bytes" }),
          nativeToScVal(params.assetContractId ?? health.defaultAssetContract, { type: "address" }),
          nativeToScVal(params.funderPublicKey, { type: "address" }),
          nativeToScVal(commitmentKeypair.rawPublicKey(), { type: "bytes" }),
          nativeToScVal(health.gatewayRecipientPublicKey, { type: "address" }),
          nativeToScVal(initialDepositUnits, { type: "i128" }),
          nativeToScVal(refundWaitingPeriodLedgers, { type: "u32" }),
        ),
      )
      .setTimeout(60)
      .build();
    return server.prepareTransaction(rawTx);
  }));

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

  const sendRes = await retryNewAccount(health.network, () => withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const res = await server.sendTransaction(signedTx);
    if (res.status === "TRY_AGAIN_LATER") {
      throw new Error("RPC_UNAVAILABLE: TRY_AGAIN_LATER");
    }
    if (res.status === "ERROR" && res.errorResult?.result.type === "txNoAccount") {
      throw new Error(`Account not found: ${params.funderPublicKey}`);
    }
    return res;
  }));
  if (sendRes.status === "ERROR") {
    throw new Error("Could not submit the channel open transaction to the network.");
  }

  let channelId = "";
  for (let i = 0; i < 30; i += 1) {
    const status = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, (server) =>
      server.getTransaction(sendRes.hash),
    );
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      if (!status.returnValue) {
        throw new Error("Channel transaction confirmed without returning a contract ID.");
      }
      channelId = String(scValToNative(status.returnValue));
      break;
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Channel open transaction failed onchain (${sendRes.hash}).`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!channelId) {
    throw new Error(`Timed out waiting for channel open confirmation (${sendRes.hash}).`);
  }
  if (!channelId.startsWith("C") || channelId.length !== 56) {
    throw new Error(`Unexpected channel contract ID returned: ${channelId}`);
  }

  const opened: OpenChannelInBrowserResult = {
    channelId,
    txHash: sendRes.hash,
    commitmentPublicKey: commitmentKeypair.publicKey(),
    commitmentSecret: commitmentKeypair.secret(),
    network: health.network,
  };
  // The deposit is onchain now. Hand over the keys before anything else can fail.
  params.onOpened?.(opened);
  await registerChannelInBrowser(gatewayUrl, {
    channelId,
    commitmentKey: opened.commitmentPublicKey,
    ...(params.assetCode ? { assetCode: params.assetCode } : {}),
    openTxHash: opened.txHash,
  });
  return opened;
}

/** Tells the gateway about a new channel. Stellar nodes can lag for a moment, so it tries for half a minute. */
async function registerChannelInBrowser(
  gatewayUrl: string,
  body: { channelId: string; commitmentKey: string; assetCode?: string; openTxHash: string },
): Promise<void> {
  let reason = "";
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 3_000));
    try {
      const res = await fetch(`${gatewayUrl}/v1/channels/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) return;
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      reason = data.message ?? data.error ?? `HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 404 && res.status !== 429) break;
    } catch {
      reason = "the gateway could not be reached";
    }
  }
  throw new Error(
    `Your channel ${body.channelId} is open on Stellar and its key is saved in this session, but the gateway could not register it: ${reason}`,
  );
}

export async function disputeChannelInBrowser(params: {
  action: "close_start" | "refund";
  channelId: string;
  network: NetworkMode;
  gatewayUrl?: string;
  funderPublicKey: string;
  funderSecret?: string;
  signTransaction?: (params: {
    xdr: string;
    network: NetworkMode;
    publicKey?: string;
  }) => Promise<string>;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const gatewayUrl = (params.gatewayUrl ?? getGatewayUrl(params.network)).replace(/\/+$/, "");
  const rpcUrl = getChainRpcUrl(params.network);
  const fallbackRpcUrl = `${gatewayUrl}/v1/rpc`;
  const networkPassphrase =
    params.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;

  const ch = new Contract(params.channelId);
  const prepared = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const account = await server.getAccount(params.funderPublicKey);
    const rawTx = new TransactionBuilder(account, {
      fee: params.network === "mainnet" ? "100000" : "10000",
      networkPassphrase,
    })
      .addOperation(ch.call(params.action))
      .setTimeout(60)
      .build();
    return server.prepareTransaction(rawTx);
  });

  let signedTx: ReturnType<typeof TransactionBuilder.fromXDR>;
  if (params.funderSecret) {
    prepared.sign(Keypair.fromSecret(params.funderSecret));
    signedTx = prepared;
  } else if (params.signTransaction) {
    const signedXdr = await params.signTransaction({
      xdr: prepared.toXDR(),
      network: params.network,
      publicKey: params.funderPublicKey,
    });
    signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } else {
    throw new Error("Connect your funder wallet to sign this unilateral exit transaction.");
  }

  const sendRes = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const res = await server.sendTransaction(signedTx);
    if (res.status === "TRY_AGAIN_LATER") {
      throw new Error("RPC_UNAVAILABLE: TRY_AGAIN_LATER");
    }
    return res;
  });
  if (sendRes.status === "ERROR") {
    throw new Error(`Could not submit ${params.action}() transaction to Stellar.`);
  }

  for (let i = 0; i < 30; i += 1) {
    const status = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, (server) =>
      server.getTransaction(sendRes.hash),
    );
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      const seg = params.network === "mainnet" ? "public" : "testnet";
      return {
        txHash: sendRes.hash,
        explorerUrl: `https://stellar.expert/explorer/${seg}/tx/${sendRes.hash}`,
      };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`${params.action}() transaction failed onchain (${sendRes.hash}).`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for ${params.action}() confirmation (${sendRes.hash}).`);
}

function isTransientBrowserRpcError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("500") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("bad gateway") ||
    msg.includes("service unavailable") ||
    msg.includes("rpc_unavailable") ||
    msg.includes("try_again_later") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("timeout")
  );
}

async function withBrowserRpcFallback<T>(
  primaryRpcUrl: string,
  fallbackRpcUrl: string | undefined,
  fn: (server: rpc.Server) => Promise<T>,
): Promise<T> {
  const primary = new rpc.Server(primaryRpcUrl);
  try {
    return await fn(primary);
  } catch (err) {
    const fallback = fallbackRpcUrl?.trim();
    if (!fallback || fallback === primaryRpcUrl || !isTransientBrowserRpcError(err)) {
      throw err;
    }
    const secondary = new rpc.Server(fallback);
    return await fn(secondary);
  }
}

const SIMULATION_DUMMY_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export async function signCommitmentBrowser(params: {
  channelId: string;
  cumulativeAmountUnits: bigint;
  network: NetworkMode;
  commitmentKeypair: Keypair;
  gatewayUrl?: string;
}): Promise<string> {
  const rpcUrl = getChainRpcUrl(params.network);
  const gatewayUrl = (params.gatewayUrl ?? getGatewayUrl(params.network)).replace(/\/+$/, "");
  const fallbackRpcUrl = `${gatewayUrl}/v1/rpc`;
  const networkPassphrase =
    params.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;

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

  const sim = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, (server) =>
    server.simulateTransaction(simTx),
  );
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
    if (usd < 0.01) return "<$0.01";
    return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  } catch {
    return "$0.00";
  }
}

export function formatAssetAmount(
  units: string | bigint | null | undefined,
  assetCode?: string | null,
  network?: NetworkMode,
): string {
  const code = (assetCode ?? "").toUpperCase();
  const isNative = code === "NATIVE" || code === "XLM" || (!code && network === "testnet");
  const isEur = code === "EURC";
  const suffix = isNative ? "XLM" : isEur ? "EURC" : null;

  if (units === null || units === undefined) {
    return suffix ? `0.00 ${suffix}` : "$0.00";
  }
  try {
    const raw = typeof units === "bigint" ? units : BigInt(units || "0");
    if (raw <= 0n) return suffix ? `0.00 ${suffix}` : "$0.00";
    const amount = Number(raw) / 10_000_000;
    if (amount < 0.01) return suffix ? `<0.01 ${suffix}` : "<$0.01";
    const formatted = amount.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return suffix ? `${formatted} ${suffix}` : `$${formatted}`;
  } catch {
    return suffix ? `0.00 ${suffix}` : "$0.00";
  }
}

export function normalizeExplorerUrl(
  url: string | undefined,
  txHash: string,
  network: NetworkMode,
): string {
  if (url && !url.includes("explorer.inferenx.dev")) {
    return url;
  }
  const segment = network === "mainnet" ? "public" : "testnet";
  return `https://stellar.expert/explorer/${segment}/tx/${txHash}`;
}

export interface AgentWalletBrowserState {
  walletContractId: string;
  network: NetworkMode;
  ownerPublicKey: string;
  agentPublicKey: string;
  dailyBudgetUnits: bigint;
  maxTxAmountUnits: bigint;
  windowLedgers: number;
  spentInWindowUnits: bigint;
  remainingBudgetUnits: bigint;
  isPaused: boolean;
  approvedMerchants: string[];
  approvedFactories: string[];
  approvedTokens: string[];
  tokenBalances: Record<string, bigint>;
  tokenBudgets: Record<
    string,
    {
      dailyBudgetUnits: bigint;
      maxTxAmountUnits: bigint;
      spentInWindowUnits: bigint;
      remainingBudgetUnits: bigint;
    }
  >;
}

async function simulateBrowserContractGetter<T>(params: {
  rpcUrl: string;
  fallbackRpcUrl?: string;
  networkPassphrase: string;
  contractId: string;
  method: string;
  args?: xdr.ScVal[];
}): Promise<T> {
  const contract = new Contract(params.contractId);
  const dummy = new Account(SIMULATION_DUMMY_ACCOUNT, "0");
  const tx = new TransactionBuilder(dummy, {
    fee: "100",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(contract.call(params.method, ...(params.args ?? [])))
    .setTimeout(30)
    .build();

  const sim = await withBrowserRpcFallback(params.rpcUrl, params.fallbackRpcUrl, (server) =>
    server.simulateTransaction(tx),
  );
  if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
    throw new Error(
      `Contract lookup failed: ${rpc.Api.isSimulationError(sim) ? sim.error : "empty response"}`,
    );
  }
  return scValToNative(sim.result.retval) as T;
}

function encodeBrowserEd25519Key(raw: unknown): string {
  if (raw instanceof Uint8Array && raw.length === 32) {
    return StrKey.encodeEd25519PublicKey(raw as unknown as Buffer);
  }
  return String(raw);
}

export async function fetchAgentWalletStateInBrowser(
  walletContractId: string,
  network: NetworkMode,
  gatewayUrl = getGatewayUrl(network),
): Promise<AgentWalletBrowserState> {
  const cleanId = walletContractId.trim();
  if (!/^C[A-Z2-7]{55}$/.test(cleanId)) {
    throw new Error("Enter a valid 56-character Stellar contract address starting with C.");
  }
  const rpcUrl = getChainRpcUrl(network);
  const fallbackRpcUrl = `${gatewayUrl.replace(/\/+$/, "")}/v1/rpc`;
  const networkPassphrase = network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
  const call = <T,>(contractId: string, method: string, args?: xdr.ScVal[]) =>
    simulateBrowserContractGetter<T>({
      rpcUrl,
      fallbackRpcUrl,
      networkPassphrase,
      contractId,
      method,
      args,
    });

  const [ownerRaw, agentRaw, dailyBudget, maxTx, windowLedgers] = await Promise.all([
    call<Uint8Array>(cleanId, "owner"),
    call<Uint8Array>(cleanId, "agent"),
    call<bigint>(cleanId, "daily_budget"),
    call<bigint>(cleanId, "max_tx_amount"),
    call<number | bigint>(cleanId, "window_ledgers"),
  ]);

  const [spent, remaining, isPaused, merchants, factories, tokens] = await Promise.all([
    call<bigint>(cleanId, "spent_in_window"),
    call<bigint>(cleanId, "remaining_budget"),
    call<boolean>(cleanId, "is_paused"),
    call<string[]>(cleanId, "approved_merchants"),
    call<string[]>(cleanId, "approved_factories"),
    call<string[]>(cleanId, "approved_tokens"),
  ]);

  const approvedTokens = (tokens ?? []).map(String);
  const tokenBalances: Record<string, bigint> = {};
  const tokenBudgets: AgentWalletBrowserState["tokenBudgets"] = {};

  for (const tok of approvedTokens) {
    try {
      const bal = await call<bigint>(tok, "balance", [
        nativeToScVal(cleanId, { type: "address" }),
      ]);
      tokenBalances[tok] = BigInt(bal);
    } catch {
      tokenBalances[tok] = 0n;
    }
    try {
      const tokArg = [nativeToScVal(tok, { type: "address" })];
      const [tDaily, tMax, tSpent, tRem] = await Promise.all([
        call<bigint>(cleanId, "token_daily_budget", tokArg),
        call<bigint>(cleanId, "token_max_tx_amount", tokArg),
        call<bigint>(cleanId, "token_spent_in_window", tokArg),
        call<bigint>(cleanId, "token_remaining_budget", tokArg),
      ]);
      tokenBudgets[tok] = {
        dailyBudgetUnits: BigInt(tDaily),
        maxTxAmountUnits: BigInt(tMax),
        spentInWindowUnits: BigInt(tSpent),
        remainingBudgetUnits: BigInt(tRem),
      };
    } catch {
      // Older v1 wallet fallback
    }
  }

  return {
    walletContractId: cleanId,
    network,
    ownerPublicKey: encodeBrowserEd25519Key(ownerRaw),
    agentPublicKey: encodeBrowserEd25519Key(agentRaw),
    dailyBudgetUnits: BigInt(dailyBudget),
    maxTxAmountUnits: BigInt(maxTx),
    windowLedgers: Number(windowLedgers),
    spentInWindowUnits: BigInt(spent),
    remainingBudgetUnits: BigInt(remaining),
    isPaused: Boolean(isPaused),
    approvedMerchants: (merchants ?? []).map(String),
    approvedFactories: (factories ?? []).map(String),
    approvedTokens,
    tokenBalances,
    tokenBudgets,
  };
}

export interface CreateAgentWalletBrowserParams {
  network: NetworkMode;
  gatewayUrl?: string;
  ownerPublicKey: string;
  ownerSecret?: string;
  dailyBudgetUnits: bigint;
  maxTxAmountUnits: bigint;
  windowLedgers?: number;
  approvedMerchants: string[];
  approvedFactories: string[];
  approvedTokens: string[];
  signTransaction?: (params: {
    xdr: string;
    network: NetworkMode;
    publicKey?: string;
  }) => Promise<string>;
}

export interface CreateAgentWalletBrowserResult {
  walletContractId: string;
  txHash: string;
  explorerUrl: string;
  contractUrl: string;
  ownerPublicKey: string;
  agentPublicKey: string;
  agentSecret: string;
  network: NetworkMode;
}

const MAX_BROWSER_RESOURCE_FEE_STROOPS = 50_000_000n;

/**
 * Deploys an isolated Agent Wallet v2 smart account in 1 Soroban transaction via
 * the verified AgentWalletFactory contract. The connected browser wallet remains
 * the non-custodial Owner; a fresh policy-limited hot Agent keypair is generated locally.
 */
export async function createAgentWalletInBrowser(
  params: CreateAgentWalletBrowserParams,
): Promise<CreateAgentWalletBrowserResult> {
  const gatewayUrl = (params.gatewayUrl ?? getGatewayUrl(params.network)).replace(/\/+$/, "");
  const rpcUrl = getChainRpcUrl(params.network);
  const fallbackRpcUrl = `${gatewayUrl}/v1/rpc`;
  const networkPassphrase = params.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
  const walletFactoryId = getAgentWalletFactoryId(params.network);

  const ownerRawPub = Keypair.fromPublicKey(params.ownerPublicKey).rawPublicKey();
  const agentKeypair = Keypair.random();
  const agentRawPub = agentKeypair.rawPublicKey();
  const salt = new Uint8Array(32);
  crypto.getRandomValues(salt);

  const factory = new Contract(walletFactoryId);
  const operation = factory.call(
    "create_wallet",
    nativeToScVal(salt, { type: "bytes" }),
    nativeToScVal(ownerRawPub, { type: "bytes" }),
    nativeToScVal(agentRawPub, { type: "bytes" }),
    nativeToScVal(params.dailyBudgetUnits, { type: "i128" }),
    nativeToScVal(params.maxTxAmountUnits, { type: "i128" }),
    nativeToScVal(params.windowLedgers ?? 17_280, { type: "u32" }),
    xdr.ScVal.scvVec(params.approvedMerchants.map((a) => new Address(a).toScVal())),
    xdr.ScVal.scvVec(params.approvedFactories.map((a) => new Address(a).toScVal())),
    xdr.ScVal.scvVec(params.approvedTokens.map((a) => new Address(a).toScVal())),
  );

  const prepared = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const account = await server.getAccount(params.ownerPublicKey);
    const rawTx = new TransactionBuilder(account, {
      fee: params.network === "mainnet" ? "100000" : "10000",
      networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(60)
      .build();
    const sim = await server.simulateTransaction(rawTx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Wallet deployment simulation failed: ${sim.error}`);
    }
    if ((sim.result?.auth ?? []).length > 0) {
      throw new Error("Security check failed: unexpected authorization entries returned during wallet creation.");
    }
    if (BigInt(sim.minResourceFee ?? 0) > MAX_BROWSER_RESOURCE_FEE_STROOPS) {
      throw new Error("Security check failed: RPC quoted an excessive resource fee.");
    }
    return rpc.assembleTransaction(rawTx, sim).build();
  });

  let signedTx: ReturnType<typeof TransactionBuilder.fromXDR>;
  if (params.ownerSecret) {
    prepared.sign(Keypair.fromSecret(params.ownerSecret));
    signedTx = prepared;
  } else if (params.signTransaction) {
    const signedXdr = await params.signTransaction({
      xdr: prepared.toXDR(),
      network: params.network,
      publicKey: params.ownerPublicKey,
    });
    signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } else {
    throw new Error("Connect your Stellar wallet to sign wallet creation.");
  }

  const sendRes = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const res = await server.sendTransaction(signedTx);
    if (res.status === "TRY_AGAIN_LATER") {
      throw new Error("RPC_UNAVAILABLE: TRY_AGAIN_LATER");
    }
    return res;
  });
  if (sendRes.status === "ERROR") {
    throw new Error("Could not submit the Agent Wallet creation transaction.");
  }

  let walletContractId = "";
  for (let i = 0; i < 30; i += 1) {
    const status = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, (server) =>
      server.getTransaction(sendRes.hash),
    );
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      if (!status.returnValue) {
        throw new Error("Wallet deployment confirmed without returning a contract address.");
      }
      walletContractId = String(scValToNative(status.returnValue));
      break;
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Wallet deployment failed onchain (${sendRes.hash}).`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!walletContractId || !/^C[A-Z2-7]{55}$/.test(walletContractId)) {
    throw new Error(`Timed out waiting for Agent Wallet deployment (${sendRes.hash}).`);
  }

  const seg = params.network === "mainnet" ? "public" : "testnet";
  return {
    walletContractId,
    txHash: sendRes.hash,
    explorerUrl: `https://stellar.expert/explorer/${seg}/tx/${sendRes.hash}`,
    contractUrl: `https://stellar.expert/explorer/${seg}/contract/${walletContractId}`,
    ownerPublicKey: params.ownerPublicKey,
    agentPublicKey: agentKeypair.publicKey(),
    agentSecret: agentKeypair.secret(),
    network: params.network,
  };
}

export async function fundAgentWalletInBrowser(params: {
  network: NetworkMode;
  gatewayUrl?: string;
  funderPublicKey: string;
  funderSecret?: string;
  walletContractId: string;
  tokenContractId: string;
  amountUnits: bigint;
  signTransaction?: (params: {
    xdr: string;
    network: NetworkMode;
    publicKey?: string;
  }) => Promise<string>;
}): Promise<{ txHash: string; explorerUrl: string }> {
  const gatewayUrl = (params.gatewayUrl ?? getGatewayUrl(params.network)).replace(/\/+$/, "");
  const rpcUrl = getChainRpcUrl(params.network);
  const fallbackRpcUrl = `${gatewayUrl}/v1/rpc`;
  const networkPassphrase = params.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;

  const token = new Contract(params.tokenContractId);
  const operation = token.call(
    "transfer",
    nativeToScVal(params.funderPublicKey, { type: "address" }),
    nativeToScVal(params.walletContractId, { type: "address" }),
    nativeToScVal(params.amountUnits, { type: "i128" }),
  );

  const prepared = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const account = await server.getAccount(params.funderPublicKey);
    const rawTx = new TransactionBuilder(account, {
      fee: params.network === "mainnet" ? "100000" : "10000",
      networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(60)
      .build();
    const sim = await server.simulateTransaction(rawTx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(`Funding simulation failed: ${sim.error}`);
    }
    if (BigInt(sim.minResourceFee ?? 0) > MAX_BROWSER_RESOURCE_FEE_STROOPS) {
      throw new Error("Security check failed: RPC quoted an excessive resource fee.");
    }
    return rpc.assembleTransaction(rawTx, sim).build();
  });

  let signedTx: ReturnType<typeof TransactionBuilder.fromXDR>;
  if (params.funderSecret) {
    prepared.sign(Keypair.fromSecret(params.funderSecret));
    signedTx = prepared;
  } else if (params.signTransaction) {
    const signedXdr = await params.signTransaction({
      xdr: prepared.toXDR(),
      network: params.network,
      publicKey: params.funderPublicKey,
    });
    signedTx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  } else {
    throw new Error("Connect your Stellar wallet to fund this Agent Wallet.");
  }

  const sendRes = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, async (server) => {
    const res = await server.sendTransaction(signedTx);
    if (res.status === "TRY_AGAIN_LATER") {
      throw new Error("RPC_UNAVAILABLE: TRY_AGAIN_LATER");
    }
    return res;
  });
  if (sendRes.status === "ERROR") {
    throw new Error("Could not submit the funding transaction.");
  }

  for (let i = 0; i < 30; i += 1) {
    const status = await withBrowserRpcFallback(rpcUrl, fallbackRpcUrl, (server) =>
      server.getTransaction(sendRes.hash),
    );
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      const seg = params.network === "mainnet" ? "public" : "testnet";
      return {
        txHash: sendRes.hash,
        explorerUrl: `https://stellar.expert/explorer/${seg}/tx/${sendRes.hash}`,
      };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Funding transaction failed onchain (${sendRes.hash}).`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  throw new Error(`Timed out waiting for funding confirmation (${sendRes.hash}).`);
}
