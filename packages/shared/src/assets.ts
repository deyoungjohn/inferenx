import { STROOPS_DECIMALS } from "./pricing.js";

export type StellarNetwork = "testnet" | "mainnet";
export type AssetCode = "USDC" | "EURC" | "PYUSD" | "USDT0" | "USDe";

export interface AssetMetadata {
  code: AssetCode;
  name: string;
  network: StellarNetwork;
  contractId: string;
  issuer: string;
  decimals: number;
  allowlisted: boolean;
  hasClawback: boolean;
  hasAuthRequired: boolean;
  enabled: boolean;
}

export interface AssetValidationOptions {
  allowClawback?: boolean;
  allowAuthRequired?: boolean;
  requireAllowlisted?: boolean;
}

export interface AssetValidationResult {
  valid: boolean;
  errors: string[];
}

const STELLAR_CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;
const STELLAR_PUBLIC_KEY_RE = /^G[A-Z2-7]{55}$/;

/**
 * Default SEP-41 multi-stablecoin template entries.
 * Contract IDs and issuers are hydrated via environment variables (`DEFAULT_ASSET_CONTRACT`,
 * `EXTRA_ASSETS_JSON`) so deployments always pin verified network-specific addresses.
 */
export function buildDefaultAssetRegistry(
  network: StellarNetwork,
  defaultAssetContractId: string,
  defaultIssuer: string = "",
): AssetMetadata[] {
  return [
    {
      code: "USDC",
      name: "USD Coin (SEP-41)",
      network,
      contractId: defaultAssetContractId,
      issuer: defaultIssuer,
      decimals: STROOPS_DECIMALS,
      allowlisted: true,
      hasClawback: false,
      hasAuthRequired: false,
      enabled: true,
    },
  ];
}

/**
 * Validates a SEP-41 asset configuration before accepting it for payment channels.
 * Protects the gateway from clawback traps, unverified issuers, and precision mismatches.
 */
export function validateAssetForChannel(
  asset: AssetMetadata,
  options: AssetValidationOptions = {},
): AssetValidationResult {
  const {
    allowClawback = false,
    allowAuthRequired = false,
    requireAllowlisted = true,
  } = options;

  const errors: string[] = [];

  if (!asset.enabled) {
    errors.push(`Asset ${asset.code} is disabled`);
  }
  if (requireAllowlisted && !asset.allowlisted) {
    errors.push(`Asset ${asset.code} is not on the gateway allowlist`);
  }
  if (!STELLAR_CONTRACT_ID_RE.test(asset.contractId)) {
    errors.push(`Asset ${asset.code} has invalid Soroban contract ID: ${asset.contractId}`);
  }
  if (asset.issuer !== "" && !STELLAR_PUBLIC_KEY_RE.test(asset.issuer)) {
    errors.push(`Asset ${asset.code} has invalid Stellar issuer key: ${asset.issuer}`);
  }
  if (asset.decimals !== STROOPS_DECIMALS) {
    errors.push(
      `Asset ${asset.code} has unsupported decimals (${asset.decimals}); expected ${STROOPS_DECIMALS}`,
    );
  }
  if (asset.hasClawback && !allowClawback) {
    errors.push(`Asset ${asset.code} has clawback enabled and is rejected by gateway policy`);
  }
  if (asset.hasAuthRequired && !allowAuthRequired) {
    errors.push(`Asset ${asset.code} has auth_required enabled and is rejected by gateway policy`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Loads asset registry from environment variables (`STELLAR_NETWORK`, `DEFAULT_ASSET_CONTRACT`,
 * optional `EXTRA_ASSETS_JSON`).
 */
export function loadAssetRegistryFromEnv(
  env: Record<string, string | undefined>,
): AssetMetadata[] {
  const network: StellarNetwork = env.STELLAR_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const defaultContract = env.DEFAULT_ASSET_CONTRACT ?? "";
  const registry: AssetMetadata[] = defaultContract
    ? buildDefaultAssetRegistry(network, defaultContract, env.DEFAULT_ASSET_ISSUER ?? "")
    : [];

  if (env.EXTRA_ASSETS_JSON && env.EXTRA_ASSETS_JSON.trim().length > 0) {
    const parsed = JSON.parse(env.EXTRA_ASSETS_JSON) as AssetMetadata[];
    if (!Array.isArray(parsed)) {
      throw new TypeError("EXTRA_ASSETS_JSON must be a JSON array of AssetMetadata");
    }
    for (const item of parsed) {
      if (item.network === network) {
        registry.push(item);
      }
    }
  }

  return registry;
}
