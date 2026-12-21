import {
  loadAssetRegistryFromEnv,
  type AssetMetadata,
  type StellarNetwork,
} from "@inferenx/shared";

export interface GatewayConfig {
  nodeEnv: string;
  port: number;
  network: StellarNetwork;
  rpcUrl: string;
  networkPassphrase: string;
  channelFactoryContract: string;
  defaultAssetContract: string;
  gatewayRecipientPublicKey: string;
  gatewaySignerSecretKey: string;
  mppSecretKey: string;
  maxChannelDepositStroops: bigint;
  autoSettleThresholdStroops: bigint;
  maxFeeBumpStroops: bigint;
  maxCloseSends: number;
  upstreamProvider: "openrouter" | "workers_ai" | "ollama" | "mock";
  openRouterApiKey: string;
  redisUrl: string;
  assets: AssetMetadata[];
  allowPublicTestnet: boolean;
}

export const TESTNET_DEFAULTS = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  channelFactoryContract: "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN",
  // Native XLM SAC on Stellar Testnet (override with Testnet USDC SAC in .env)
  defaultAssetContract: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
} as const;

export const MAINNET_DEFAULTS = {
  rpcUrl: "https://mainnet.sorobanrpc.com",
  networkPassphrase: "Public Global Stellar Network ; September 2015",
} as const;

/**
 * Loads and validates gateway configuration.
 *
 * SECURITY GUARDRAIL: Refuses to start in production (`NODE_ENV=production`) on Stellar Testnet
 * unless `ALLOW_PUBLIC_TESTNET=true` is explicitly set. This prevents a funded production
 * OpenRouter API key from ever being drained by free Testnet tokens.
 */
export function loadGatewayConfig(
  env: Record<string, string | undefined> = process.env,
): GatewayConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const network: StellarNetwork = env.STELLAR_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const allowPublicTestnet = env.ALLOW_PUBLIC_TESTNET === "true";

  if (nodeEnv === "production" && network === "testnet" && !allowPublicTestnet) {
    throw new Error(
      "SECURITY GUARDRAIL: Refusing to start hosted production gateway on Stellar Testnet. " +
        "Set STELLAR_NETWORK=mainnet for production (so funded upstream API keys only serve real value), " +
        "or set ALLOW_PUBLIC_TESTNET=true explicitly for a mock/sandbox deployment.",
    );
  }

  const rpcUrl =
    env.STELLAR_RPC_URL ??
    (network === "mainnet" ? MAINNET_DEFAULTS.rpcUrl : TESTNET_DEFAULTS.rpcUrl);
  const networkPassphrase =
    env.STELLAR_NETWORK_PASSPHRASE ??
    (network === "mainnet"
      ? MAINNET_DEFAULTS.networkPassphrase
      : TESTNET_DEFAULTS.networkPassphrase);

  const channelFactoryContract =
    env.CHANNEL_FACTORY_CONTRACT ??
    (network === "testnet" ? TESTNET_DEFAULTS.channelFactoryContract : "");

  const defaultAssetContract =
    env.DEFAULT_ASSET_CONTRACT ??
    (network === "testnet" ? TESTNET_DEFAULTS.defaultAssetContract : "");

  const assets = loadAssetRegistryFromEnv({
    ...env,
    STELLAR_NETWORK: network,
    DEFAULT_ASSET_CONTRACT: defaultAssetContract,
  });

  const upstreamRaw = env.UPSTREAM_PROVIDER ?? "openrouter";
  const upstreamProvider =
    upstreamRaw === "workers_ai" || upstreamRaw === "ollama" || upstreamRaw === "mock"
      ? upstreamRaw
      : "openrouter";

  return {
    nodeEnv,
    port: Number(env.PORT ?? "8787"),
    network,
    rpcUrl,
    networkPassphrase,
    channelFactoryContract,
    defaultAssetContract,
    gatewayRecipientPublicKey: env.GATEWAY_RECIPIENT_PUBLIC_KEY ?? "",
    gatewaySignerSecretKey: env.GATEWAY_SIGNER_SECRET_KEY ?? "",
    mppSecretKey: env.MPP_SECRET_KEY ?? "dev-insecure-mpp-secret-replace-in-prod",
    maxChannelDepositStroops: BigInt(env.MAX_CHANNEL_DEPOSIT_STROOPS ?? "50000000"),
    autoSettleThresholdStroops: BigInt(env.AUTO_SETTLE_THRESHOLD_STROOPS ?? "20000000"),
    maxFeeBumpStroops: BigInt(env.MAX_FEE_BUMP_STROOPS ?? "1000000"),
    maxCloseSends: Number(env.MAX_CLOSE_SENDS ?? "10"),
    upstreamProvider,
    openRouterApiKey: env.OPENROUTER_API_KEY ?? "",
    redisUrl: env.REDIS_URL ?? "",
    assets,
    allowPublicTestnet,
  };
}
