import { Keypair, StrKey } from "@stellar/stellar-sdk";
import {
  loadAssetRegistryFromEnv,
  type AssetMetadata,
  type L1Network,
} from "@inferenx/shared";

export interface GatewayConfig {
  nodeEnv: string;
  port: number;
  network: L1Network;
  rpcUrl: string;
  networkPassphrase: string;
  channelFactoryContract: string;
  defaultAssetContract: string;
  gatewayRecipientPublicKey: string;
  gatewaySignerSecretKey: string;
  mppSecretKey: string;
  maxChannelDepositUnits: bigint;
  autoSettleThresholdUnits: bigint;
  maxFeeBumpUnits: bigint;
  maxCloseSends: number;
  upstreamProvider: "openrouter" | "workers_ai" | "ollama" | "mock";
  openRouterApiKey: string;
  redisUrl: string;
  assets: AssetMetadata[];
  allowPublicTestnet: boolean;
}

export const TESTNET_DEFAULTS = {
  rpcUrl: "",
  networkPassphrase: "Test SDF Network ; September 2015",
  channelFactoryContract: "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN",
  // Native NATIVE SAC on Testnet (override with Testnet USDC SAC in .env)
  defaultAssetContract: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
} as const;

export const MAINNET_DEFAULTS = {
  rpcUrl: "",
  networkPassphrase: "Public Global L1 Network ; September 2015",
} as const;

/**
 * Loads and validates gateway configuration.
 *
 * SECURITY GUARDRAIL: Refuses to start in production (`NODE_ENV=production`) on Testnet
 * unless `ALLOW_PUBLIC_TESTNET=true` is explicitly set. This prevents a funded production
 * OpenRouter API key from ever being drained by free Testnet tokens.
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

  const rpcUrl =
    env.CHAIN_RPC_URL ??
    (network === "mainnet" ? MAINNET_DEFAULTS.rpcUrl : TESTNET_DEFAULTS.rpcUrl);
  const networkPassphrase =
    env.CHAIN_NETWORK_PASSPHRASE ??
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
    CHAIN_NETWORK: network,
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
    gatewayRecipientPublicKey: (() => {
      const explicit = env.GATEWAY_RECIPIENT_PUBLIC_KEY?.trim() ?? "";
      if (explicit && StrKey.isValidEd25519PublicKey(explicit)) return explicit;
      if (explicit) {
        console.warn(
          `[inferenx-gateway] Ignoring invalid GATEWAY_RECIPIENT_PUBLIC_KEY (${explicit.length} chars); falling back to GATEWAY_SIGNER_SECRET_KEY.`,
        );
      }
      const secret = env.GATEWAY_SIGNER_SECRET_KEY?.trim() ?? "";
      if (secret.startsWith("S")) {
        try {
          return Keypair.fromSecret(secret).publicKey();
        } catch {
          return "";
        }
      }
      return "";
    })(),
    gatewaySignerSecretKey: env.GATEWAY_SIGNER_SECRET_KEY?.trim() ?? "",
    mppSecretKey: env.MPP_SECRET_KEY ?? "dev-insecure-mpp-secret-replace-in-prod",
    maxChannelDepositUnits: BigInt(env.MAX_CHANNEL_DEPOSIT_UNITS ?? "50000000"),
    autoSettleThresholdUnits: BigInt(env.AUTO_SETTLE_THRESHOLD_UNITS ?? "20000000"),
    maxFeeBumpUnits: BigInt(env.MAX_FEE_BUMP_UNITS ?? "1000000"),
    maxCloseSends: Number(env.MAX_CLOSE_SENDS ?? "10"),
    upstreamProvider,
    openRouterApiKey: env.OPENROUTER_API_KEY ?? "",
    redisUrl: env.REDIS_URL ?? "",
    assets,
    allowPublicTestnet,
  };
}
