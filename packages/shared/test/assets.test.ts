import { describe, expect, it } from "vitest";
import {
  buildDefaultAssetRegistry,
  loadAssetRegistryFromEnv,
  validateAssetForChannel,
  type AssetMetadata,
} from "../src/assets.js";

const VALID_CONTRACT_ID = "C" + "A".repeat(55);
const VALID_ISSUER = "G" + "B".repeat(55);

describe("SEP-41 asset registry and validation", () => {
  it("accepts a valid allowlisted USDC asset without clawback", () => {
    const [usdc] = buildDefaultAssetRegistry("testnet", VALID_CONTRACT_ID, VALID_ISSUER);
    expect(usdc).toBeDefined();
    const res = validateAssetForChannel(usdc!);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it("rejects assets with clawback or auth_required enabled by default", () => {
    const risky: AssetMetadata = {
      code: "PYUSD",
      name: "PayPal USD",
      network: "mainnet",
      contractId: VALID_CONTRACT_ID,
      issuer: VALID_ISSUER,
      decimals: 7,
      allowlisted: true,
      hasClawback: true,
      hasAuthRequired: true,
      enabled: true,
    };

    const res = validateAssetForChannel(risky);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBe(2);

    const relaxed = validateAssetForChannel(risky, {
      allowClawback: true,
      allowAuthRequired: true,
    });
    expect(relaxed.valid).toBe(true);
  });

  it("rejects non-allowlisted assets and invalid contract IDs", () => {
    const bad: AssetMetadata = {
      code: "EURC",
      name: "Euro Coin",
      network: "mainnet",
      contractId: "INVALID",
      issuer: "",
      decimals: 6,
      allowlisted: false,
      hasClawback: false,
      hasAuthRequired: false,
      enabled: true,
    };
    const res = validateAssetForChannel(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBe(3);
  });

  it("hydrates default multi-stablecoins + extra assets filtered by active network from env", () => {
    const extraContractId = "C" + "E".repeat(55);
    const extra: AssetMetadata[] = [
      {
        code: "USDe",
        name: "Ethena USDe",
        network: "mainnet",
        contractId: extraContractId,
        issuer: VALID_ISSUER,
        decimals: 7,
        allowlisted: true,
        hasClawback: false,
        hasAuthRequired: false,
        enabled: true,
      },
      {
        code: "USDe",
        name: "USDe Testnet",
        network: "testnet",
        contractId: "C" + "T".repeat(55),
        issuer: "",
        decimals: 7,
        allowlisted: true,
        hasClawback: false,
        hasAuthRequired: false,
        enabled: true,
      },
    ];

    const mainnetRegistry = loadAssetRegistryFromEnv({
      CHAIN_NETWORK: "mainnet",
      DEFAULT_ASSET_CONTRACT: VALID_CONTRACT_ID,
      EXTRA_ASSETS_JSON: JSON.stringify(extra),
    });

    expect(mainnetRegistry.map((a) => a.code)).toEqual([
      "USDC",
      "PYUSD",
      "USDT0",
      "EURC",
      "USDe",
      "XLM",
    ]);
  });
});
