import { UNITS_DECIMALS } from "./pricing.js";

export type L1Network = "testnet" | "mainnet";
export type AssetCode = "USDC" | "EURC" | "PYUSD" | "USDT0" | "USDe" | "XLM" | "NATIVE";

export function normalizeAssetCode(code?: string | null): string {
  const trimmed = code?.trim();
  if (!trimmed) return "";
  if (trimmed.toUpperCase() === "NATIVE" || trimmed.toUpperCase() === "XLM") return "XLM";
  if (trimmed.toUpperCase() === "USDE") return "USDe";
  return trimmed;
}

export interface AssetMetadata {
  code: AssetCode;
  name: string;
  network: L1Network;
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

const CHAIN_CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;
const CHAIN_PUBLIC_KEY_RE = /^G[A-Z2-7]{55}$/;

/**
 * Verified Stellar Mainnet SEP-41 Stellar Asset Contracts (SACs).
 * Each SAC contract ID is deterministically derived from its official issuer
 * via CAP-46-6 (ENVELOPE_TYPE_CONTRACT_ID / CONTRACT_ID_PREIMAGE_FROM_ASSET).
 */
export const MAINNET_STABLECOINS: readonly AssetMetadata[] = [
  {
    code: "USDC",
    name: "USD Coin (Circle)",
    network: "mainnet",
    contractId: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    enabled: true,
  },
  {
    code: "PYUSD",
    name: "PayPal USD (Paxos)",
    network: "mainnet",
    contractId: "CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2",
    issuer: "GDQE7IXJ4HUHV6RQHIUPRJSEZE4DRS5WY577O2FY6YQ5LVWZ7JZTU2V5",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    enabled: true,
  },
  {
    code: "USDT0",
    name: "Tether USD (USDT0)",
    network: "mainnet",
    contractId: "CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF",
    issuer: "GATISXX6BZ6NC7IKQBY37CJD4SOZL3CYZJWXEDG6JVIY4WBS6KXJHN6Q",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    enabled: true,
  },
  {
    code: "EURC",
    name: "Euro Coin (Circle)",
    network: "mainnet",
    contractId: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
    issuer: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    // R6-6: Dynamically converted via Stellar Mainnet EURC/USDC DEX FX oracle with staleness guard
    enabled: true,
  },
  {
    code: "USDe",
    name: "Ethena USDe",
    network: "mainnet",
    contractId: "CCNOV6XVI2O5BSTA3232GIRUQULDEBV7IWGKM6QKI6II5OIIQTU24JJN",
    issuer: "GDJ5BNU5NN6NQ54D7OX6NQTUYNBZ42CAT33QGM5BIQ2QIYADAC5ICH47",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    enabled: true,
  },
  {
    code: "XLM",
    name: "Stellar Lumens (XLM)",
    network: "mainnet",
    contractId: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
    issuer: "",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    // Dynamically converted via Stellar Mainnet XLM/USDC DEX FX oracle with staleness guard
    enabled: true,
  },
] as const;

export const MAINNET_ASSETS = MAINNET_STABLECOINS;

export const TESTNET_ASSETS: readonly AssetMetadata[] = [
  {
    code: "XLM",
    name: "Stellar Lumens (Testnet XLM)",
    network: "testnet",
    contractId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    issuer: "",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    enabled: true,
  },
  {
    code: "USDC",
    name: "USD Coin (Circle Testnet)",
    network: "testnet",
    contractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    enabled: true,
  },
  {
    code: "EURC",
    name: "Euro Coin (Circle Testnet)",
    network: "testnet",
    contractId: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
    issuer: "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO",
    decimals: UNITS_DECIMALS,
    allowlisted: true,
    hasClawback: false,
    hasAuthRequired: false,
    enabled: true,
  },
] as const;

/**
 * Default SEP-41 multi-stablecoin registry for the target network.
 * Preserves any custom `defaultAssetContractId` override first, then appends
 * all verified built-in SEP-41 stablecoins for that network without duplicates.
 */
export function buildDefaultAssetRegistry(
  network: L1Network,
  defaultAssetContractId: string,
  defaultIssuer: string = "",
): AssetMetadata[] {
  const presets = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
  const result: AssetMetadata[] = [];
  const seenContracts = new Set<string>();
  const seenCodes = new Set<string>();

  if (defaultAssetContractId) {
    const matchedPreset = presets.find((a) => a.contractId === defaultAssetContractId);
    if (matchedPreset) {
      result.push({ ...matchedPreset });
      seenContracts.add(matchedPreset.contractId);
      seenCodes.add(matchedPreset.code);
    } else {
      result.push({
        code: "USDC",
        name: "USD Coin (SEP-41)",
        network,
        contractId: defaultAssetContractId,
        issuer: defaultIssuer,
        decimals: UNITS_DECIMALS,
        allowlisted: true,
        hasClawback: false,
        hasAuthRequired: false,
        enabled: true,
      });
      seenContracts.add(defaultAssetContractId);
      seenCodes.add("USDC");
    }
  }

  for (const asset of presets) {
    if (!seenContracts.has(asset.contractId) && !seenCodes.has(asset.code)) {
      result.push({ ...asset });
      seenContracts.add(asset.contractId);
      seenCodes.add(asset.code);
    }
  }

  return result;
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
  if (!CHAIN_CONTRACT_ID_RE.test(asset.contractId)) {
    errors.push(`Asset ${asset.code} has invalid Contract contract ID: ${asset.contractId}`);
  }
  if (asset.issuer !== "" && !CHAIN_PUBLIC_KEY_RE.test(asset.issuer)) {
    errors.push(`Asset ${asset.code} has invalid Stellar issuer key: ${asset.issuer}`);
  }
  if (asset.decimals !== UNITS_DECIMALS) {
    errors.push(
      `Asset ${asset.code} has unsupported decimals (${asset.decimals}); expected ${UNITS_DECIMALS}`,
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
 * Loads asset registry from environment variables (`CHAIN_NETWORK`, `DEFAULT_ASSET_CONTRACT`,
 * optional `EXTRA_ASSETS_JSON`).
 */
export function loadAssetRegistryFromEnv(
  env: Record<string, string | undefined>,
): AssetMetadata[] {
  const network: L1Network = env.CHAIN_NETWORK === "mainnet" ? "mainnet" : "testnet";
  const defaultContract = env.DEFAULT_ASSET_CONTRACT ?? "";
  const registry: AssetMetadata[] = defaultContract
    ? buildDefaultAssetRegistry(network, defaultContract, env.DEFAULT_ASSET_ISSUER ?? "")
    : [];

  if (env.EXTRA_ASSETS_JSON && env.EXTRA_ASSETS_JSON.trim().length > 0) {
    const parsed = JSON.parse(env.EXTRA_ASSETS_JSON) as AssetMetadata[];
    if (!Array.isArray(parsed)) {
      throw new TypeError("EXTRA_ASSETS_JSON must be a JSON array of AssetMetadata");
    }
    const seenContracts = new Set(registry.map((a) => a.contractId));
    const seenCodes = new Set(registry.map((a) => a.code));
    for (const item of parsed) {
      if (
        item.network === network &&
        !seenContracts.has(item.contractId) &&
        !seenCodes.has(item.code)
      ) {
        registry.push(item);
        seenContracts.add(item.contractId);
        seenCodes.add(item.code);
      }
    }
  }

  return registry;
}
