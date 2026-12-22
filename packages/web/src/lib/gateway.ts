import {
  Account,
  Contract,
  type Keypair,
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
  maxChannelDepositStroops: string;
  uptimeSeconds: number;
}

export interface ModelItem {
  id: string;
  provider: string;
  contextWindow: number;
  inputPriceStroopsPer1M: string;
  outputPriceStroopsPer1M: string;
  inputPriceUsdPer1M: string;
  outputPriceUsdPer1M: string;
  supportsStreaming: boolean;
}

export interface RecentTx {
  type: "open" | "top_up" | "settle" | "close" | "dispute";
  channelId: string;
  assetCode: string;
  amountStroops: string;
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
  totalSettledStroopsByAsset: Record<string, string>;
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
  depositedStroops: string;
  withdrawnStroops: string;
  balanceStroops: string;
  latestCommittedStroops: string;
  billedStroops?: string;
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

const GATEWAY_URL_KEY = "inferenx.gatewayUrl";
const SESSION_KEY = "inferenx.browserSession";

export const VERIFIED_TESTNET_FACTORY =
  "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";

export const VERIFIED_TESTNET_TXS: RecentTx[] = [
  {
    type: "open",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "XLM",
    amountStroops: "10000000",
    txHash: "30f75110f76dee4cf80948f8e28751fd1bc08ba148288d6fdd77fdb952e04636",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/30f75110f76dee4cf80948f8e28751fd1bc08ba148288d6fdd77fdb952e04636",
    timestamp: "2026-12-21T15:04:00.000Z",
  },
  {
    type: "top_up",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "XLM",
    amountStroops: "5000000",
    txHash: "5dad8b8b25a553653ee1a37d773fde82f047bfada5617d875f59919d5c705fbc",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/5dad8b8b25a553653ee1a37d773fde82f047bfada5617d875f59919d5c705fbc",
    timestamp: "2026-12-21T15:04:20.000Z",
  },
  {
    type: "settle",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "XLM",
    amountStroops: "17",
    txHash: "83111715644d62721673994fc8960d4cda32b95ab4baad52549be8d33b8d47e1",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/83111715644d62721673994fc8960d4cda32b95ab4baad52549be8d33b8d47e1",
    timestamp: "2026-12-21T15:04:35.000Z",
  },
  {
    type: "close",
    channelId: "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL",
    assetCode: "XLM",
    amountStroops: "24",
    txHash: "c68b1900728cdc13a9518f87a351d2c4556911219807dadad80efb81d336261d",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/c68b1900728cdc13a9518f87a351d2c4556911219807dadad80efb81d336261d",
    timestamp: "2026-12-21T15:04:50.000Z",
  },
  {
    type: "dispute",
    channelId: "CCVWCPNGO4ASHXIU2HSWKJ4F7MSDSPXVYM5RCFFDZC7ZEKIA4DXGLKDZ",
    assetCode: "XLM",
    amountStroops: "14999984",
    txHash: "38be2260f3c234ad72ee587555cf28096919f95b5cd1059ee1c820a0d7e3cf63",
    explorerUrl:
      "https://stellar.expert/explorer/testnet/tx/38be2260f3c234ad72ee587555cf28096919f95b5cd1059ee1c820a0d7e3cf63",
    timestamp: "2026-12-21T15:40:15.000Z",
  },
];

export function getGatewayUrl(): string {
  const saved = typeof window !== "undefined" ? localStorage.getItem(GATEWAY_URL_KEY) : null;
  if (saved) return saved.replace(/\/+$/, "");
  const envUrl = (import.meta.env.VITE_GATEWAY_URL as string | undefined) ?? "http://localhost:8787";
  return envUrl.replace(/\/+$/, "");
}

export function setGatewayUrl(url: string): void {
  localStorage.setItem(GATEWAY_URL_KEY, url.trim().replace(/\/+$/, ""));
}

export function loadBrowserSession(): BrowserSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as BrowserSession) : null;
  } catch {
    return null;
  }
}

export function saveBrowserSession(session: BrowserSession | null): void {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function shortenStellarAddress(addr: string, head = 4, tail = 4): string {
  if (!addr || addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export function formatStroops(stroopsStr: string | bigint): string {
  const val = typeof stroopsStr === "bigint" ? stroopsStr : BigInt(stroopsStr || "0");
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
): Promise<Record<string, unknown>> {
  const res = await fetch(`${baseUrl}/v1/channels/${encodeURIComponent(channelId)}/${action}`, {
    method: "POST",
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(String(json.error ?? json.message ?? `${action} failed (${res.status})`));
  }
  return json;
}

const SIMULATION_DUMMY_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export async function signCommitmentBrowser(params: {
  channelId: string;
  cumulativeAmountStroops: bigint;
  network: "testnet" | "mainnet";
  commitmentKeypair: Keypair;
}): Promise<string> {
  const rpcUrl =
    params.network === "mainnet"
      ? "https://mainnet.sorobanrpc.com"
      : "https://soroban-testnet.stellar.org";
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
        nativeToScVal(params.cumulativeAmountStroops, { type: "i128" }),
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

export function formatUsdFromStroops(stroops: string | bigint | null | undefined): string {
  if (stroops === null || stroops === undefined) return "$0.00";
  try {
    const raw = typeof stroops === "bigint" ? stroops : BigInt(stroops || "0");
    if (raw <= 0n) return "$0.00";
    const usd = Number(raw) / 10_000_000;
    if (usd < 0.01) return `$${usd.toFixed(4)}`;
    return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  } catch {
    return "$0.00";
  }
}
