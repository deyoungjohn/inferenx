import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  loadAssetRegistryFromEnv,
  type AssetMetadata,
  type L1Network,
} from "@inferenx/shared";
import { loadProviders, type ModelProvider } from "./providers.js";

export interface GatewayConfig {
  nodeEnv: string;
  port: number;
  network: L1Network;
  rpcUrl: string;
  paidRpcUrl: string;
  rpcProxyEnabled: boolean;
  rpcProxyReadRpm: number;
  rpcProxySendRpm: number;
  rpcProxyDailyCap: number;
  rpcProxyPerIpDailyCap: number;
  networkPassphrase: string;
  channelFactoryContract: string;
  expectedChannelWasmHash: string;
  defaultAssetContract: string;
  gatewayRecipientPublicKey: string;
  gatewaySignerSecretKey: string;
  mppSecretKey: string;
  operatorApiKey: string;
  publicBaseUrl: string;
  corsAllowedOrigins: string[];
  trustProxy: "caddy" | "cloudflare" | "none";
  rateLimitMaxPerMinute: number;
  commitRateLimitMaxPerMinute: number;
  freeAnswersPerChannel: number;
  freeAnswersPerAddress: number;
  maxChannelDepositUnits: bigint;
  minRefundWaitingPeriodLedgers: number;
  priceMarkupBps: bigint;
  autoSettleThresholdUnits: bigint;
  maxFeeBumpUnits: bigint;
  maxCloseSends: number;
  sponsorOpenEnabled: boolean;
  sponsorOpenRpm: number;
  sponsorOpenDailyCap: number;
  minSponsoredDepositUnits: bigint;
  upstreamProvider: "openrouter" | "mock";
  openRouterApiKey: string;
  /** Other model providers, from `PROVIDERS_FILE`. Without an OpenRouter key they are the only ones. */
  providers: ModelProvider[];
  redisUrl: string;
  assets: AssetMetadata[];
  allowPublicTestnet: boolean;
}

const DEV_PLACEHOLDER_MPP_SECRET = "dev-insecure-mpp-secret-replace-in-prod";

export const TESTNET_DEFAULTS = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  channelFactoryContract: "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN",
  // Native XLM SAC on Testnet (override with Testnet USDC SAC in .env if desired)
  defaultAssetContract: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
} as const;

export const MAINNET_DEFAULTS = {
  rpcUrl: "https://mainnet.sorobanrpc.com",
  networkPassphrase: "Public Global Stellar Network ; September 2015",
  channelFactoryContract: "CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO",
  // Official Circle Mainnet USDC SAC
  defaultAssetContract: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
} as const;

/**
 * Loads and validates gateway configuration.
 *
 * SECURITY GUARDRAILS:
 * 1. Refuses to start in production (`NODE_ENV=production`) on Testnet unless
 *    `ALLOW_PUBLIC_TESTNET=true` is explicitly set.
 * 2. Fails fast in production if required keys, contracts, RPC URL, network
 *    passphrase (Mainnet), or MPP_SECRET_KEY are missing or use dev placeholders.
 */
export function loadGatewayConfig(
  env: Record<string, string | undefined> = process.env,
): GatewayConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const network: L1Network = env.CHAIN_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const allowPublicTestnet = env.ALLOW_PUBLIC_TESTNET === "true";

  if (nodeEnv === "production" && network === "testnet" && !allowPublicTestnet) {
    throw new Error(
      "SECURITY GUARDRAIL: Refusing to start hosted production gateway on Testnet. " +
        "Set CHAIN_NETWORK=mainnet for production (so funded upstream API keys only serve real value), " +
        "or set ALLOW_PUBLIC_TESTNET=true explicitly for a mock/sandbox deployment.",
    );
  }

  const rpcUrl = (
    env.CHAIN_RPC_URL ??
    (network === "mainnet" ? MAINNET_DEFAULTS.rpcUrl : TESTNET_DEFAULTS.rpcUrl)
  ).trim();

  const paidRpcUrl = env.PAID_RPC_URL?.trim() ?? "";
  const rpcProxyEnabled =
    env.RPC_PROXY_ENABLED === "false"
      ? false
      : env.RPC_PROXY_ENABLED === "true"
        ? Boolean(paidRpcUrl)
        : Boolean(paidRpcUrl);
  const parsePositiveInt = (raw: string | undefined, fallback: number, min = 1): number => {
    const n = Number(raw);
    return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
  };
  const rpcProxyReadRpm = parsePositiveInt(env.RPC_PROXY_READ_RPM, 20, 1);
  const rpcProxySendRpm = parsePositiveInt(env.RPC_PROXY_SEND_RPM, 5, 1);
  const rpcProxyDailyCap = parsePositiveInt(env.RPC_PROXY_DAILY_CAP, 5000, 1);
  const rpcProxyPerIpDailyCap = parsePositiveInt(env.RPC_PROXY_PER_IP_DAILY_CAP, 500, 1);

  const networkPassphrase = (
    env.CHAIN_NETWORK_PASSPHRASE ??
    (network === "mainnet"
      ? MAINNET_DEFAULTS.networkPassphrase
      : TESTNET_DEFAULTS.networkPassphrase)
  ).trim();

  const channelFactoryContract = (
    env.CHANNEL_FACTORY_CONTRACT ??
    (network === "mainnet"
      ? MAINNET_DEFAULTS.channelFactoryContract
      : TESTNET_DEFAULTS.channelFactoryContract)
  ).trim();

  const defaultAssetContract = (
    env.DEFAULT_ASSET_CONTRACT ??
    (network === "mainnet"
      ? MAINNET_DEFAULTS.defaultAssetContract
      : TESTNET_DEFAULTS.defaultAssetContract)
  ).trim();

  const assets = loadAssetRegistryFromEnv({
    ...env,
    CHAIN_NETWORK: network,
    DEFAULT_ASSET_CONTRACT: defaultAssetContract,
  });

  const upstreamRaw = env.UPSTREAM_PROVIDER ?? "openrouter";
  if (upstreamRaw === "workers_ai" || upstreamRaw === "ollama") {
    throw new Error(`UPSTREAM_PROVIDER=${upstreamRaw} is gone. List it in PROVIDERS_FILE instead, as in providers.example.json.`);
  }
  const upstreamProvider = upstreamRaw === "mock" ? upstreamRaw : "openrouter";

  const gatewaySignerSecretKey = env.GATEWAY_SIGNER_SECRET_KEY?.trim() ?? "";
  const gatewayRecipientPublicKey = (() => {
    const explicit = env.GATEWAY_RECIPIENT_PUBLIC_KEY?.trim() ?? "";
    if (explicit && StrKey.isValidEd25519PublicKey(explicit)) return explicit;
    if (explicit) {
      console.warn(
        `[inferenx-gateway] Ignoring invalid GATEWAY_RECIPIENT_PUBLIC_KEY (${explicit.length} chars); falling back to GATEWAY_SIGNER_SECRET_KEY.`,
      );
    }
    if (gatewaySignerSecretKey.startsWith("S")) {
      try {
        return Keypair.fromSecret(gatewaySignerSecretKey).publicKey();
      } catch {
        return "";
      }
    }
    return "";
  })();

  const mppSecretKey = (env.MPP_SECRET_KEY ?? DEV_PLACEHOLDER_MPP_SECRET).trim();

  if (nodeEnv === "production") {
    const missing: string[] = [];
    if (!gatewayRecipientPublicKey) missing.push("GATEWAY_RECIPIENT_PUBLIC_KEY");
    if (!gatewaySignerSecretKey) missing.push("GATEWAY_SIGNER_SECRET_KEY");
    if (!channelFactoryContract) missing.push("CHANNEL_FACTORY_CONTRACT");
    if (!defaultAssetContract) missing.push("DEFAULT_ASSET_CONTRACT");
    if (!rpcUrl) missing.push("CHAIN_RPC_URL");
    if (!networkPassphrase) missing.push("CHAIN_NETWORK_PASSPHRASE");
    if (!mppSecretKey || mppSecretKey === DEV_PLACEHOLDER_MPP_SECRET) {
      missing.push("MPP_SECRET_KEY (non-placeholder)");
    }
    // Without it, the links in the discovery files would repeat whatever host a caller names.
    if (!env.PUBLIC_BASE_URL?.trim()) missing.push("PUBLIC_BASE_URL");
    if (missing.length > 0) {
      throw new Error(
        `SECURITY GUARDRAIL: Missing required production configuration: ${missing.join(", ")}`,
      );
    }
  }

  const corsAllowedOrigins = (env.CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Default to 17,280 ledgers (~24h at 5s/ledger) on Mainnet, 10 ledgers on Testnet
  const defaultMinRefundLedgers = network === "mainnet" ? 17_280 : 10;
  const parsedMinRefund = Number(env.MIN_REFUND_WAITING_PERIOD_LEDGERS ?? defaultMinRefundLedgers);
  const minRefundWaitingPeriodLedgers =
    Number.isFinite(parsedMinRefund) && parsedMinRefund >= 0
      ? Math.floor(parsedMinRefund)
      : defaultMinRefundLedgers;

  // Default 300 bps (3%) markup on Mainnet to cover estimation variance & settlement fees
  const defaultMarkupBps = network === "mainnet" ? "300" : "0";
  const priceMarkupBps = BigInt(env.PRICE_MARKUP_BPS ?? defaultMarkupBps);

  return {
    nodeEnv,
    port: Number(env.PORT ?? "8787"),
    network,
    rpcUrl,
    paidRpcUrl,
    rpcProxyEnabled,
    rpcProxyReadRpm,
    rpcProxySendRpm,
    rpcProxyDailyCap,
    rpcProxyPerIpDailyCap,
    networkPassphrase,
    channelFactoryContract,
    expectedChannelWasmHash: env.EXPECTED_CHANNEL_WASM_HASH?.trim().toLowerCase() ?? "",
    defaultAssetContract,
    gatewayRecipientPublicKey,
    gatewaySignerSecretKey,
    mppSecretKey,
    operatorApiKey: env.OPERATOR_API_KEY?.trim() ?? "",
    publicBaseUrl: env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") ?? "",
    corsAllowedOrigins,
    trustProxy:
      env.TRUST_PROXY === "cloudflare"
        ? "cloudflare"
        : env.TRUST_PROXY === "none"
          ? "none"
          : nodeEnv === "production"
            ? "caddy"
            : "none",
    rateLimitMaxPerMinute: Math.max(10, Number(env.RATE_LIMIT_MAX_PER_MINUTE ?? "120")),
    commitRateLimitMaxPerMinute: Math.max(
      10,
      Number(env.COMMIT_RATE_LIMIT_MAX_PER_MINUTE ?? "600"),
    ),
    freeAnswersPerChannel: Math.max(1, Number(env.FREE_ANSWERS_PER_CHANNEL_PER_DAY ?? "100")),
    freeAnswersPerAddress: Math.max(1, Number(env.FREE_ANSWERS_PER_ADDRESS_PER_DAY ?? "300")),
    maxChannelDepositUnits: BigInt(env.MAX_CHANNEL_DEPOSIT_UNITS ?? "50000000"),
    minRefundWaitingPeriodLedgers,
    priceMarkupBps,
    autoSettleThresholdUnits: BigInt(env.AUTO_SETTLE_THRESHOLD_UNITS ?? "20000000"),
    maxFeeBumpUnits: BigInt(env.MAX_FEE_BUMP_UNITS ?? "5000000"),
    maxCloseSends: Number(env.MAX_CLOSE_SENDS ?? "10"),
    sponsorOpenEnabled:
      env.SPONSOR_OPEN_ENABLED === "false"
        ? false
        : env.SPONSOR_OPEN_ENABLED === "true"
          ? Boolean(gatewaySignerSecretKey)
          : Boolean(gatewaySignerSecretKey),
    sponsorOpenRpm: parsePositiveInt(env.SPONSOR_OPEN_RPM, 5, 1),
    sponsorOpenDailyCap: parsePositiveInt(
      env.SPONSOR_OPEN_DAILY_CAP,
      network === "mainnet" ? 100 : 500,
      1,
    ),
    minSponsoredDepositUnits: BigInt(
      env.MIN_SPONSORED_DEPOSIT_UNITS ?? (network === "mainnet" ? "500000" : "100000"),
    ),
    upstreamProvider,
    openRouterApiKey: env.OPENROUTER_API_KEY ?? "",
    providers: loadProviders({ network, markupBps: priceMarkupBps, env }),
    redisUrl: env.REDIS_URL ?? "",
    assets,
    allowPublicTestnet,
  };
}
