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

  it("hydrates default + extra assets filtered by active network from env", () => {
    const extra: AssetMetadata[] = [
      {
        code: "EURC",
        name: "Euro Coin",
        network: "mainnet",
        contractId: VALID_CONTRACT_ID,
        issuer: VALID_ISSUER,
        decimals: 7,
        allowlisted: true,
        hasClawback: false,
        hasAuthRequired: false,
        enabled: true,
      },
      {
        code: "USDT0",
        name: "USDT0 Testnet",
        network: "testnet",
        contractId: VALID_CONTRACT_ID,
        issuer: "",
        decimals: 7,
        allowlisted: true,
        hasClawback: false,
        hasAuthRequired: false,
        enabled: true,
      },
    ];

    const mainnetRegistry = loadAssetRegistryFromEnv({
      STELLAR_NETWORK: "mainnet",
      DEFAULT_ASSET_CONTRACT: VALID_CONTRACT_ID,
      EXTRA_ASSETS_JSON: JSON.stringify(extra),
    });

    expect(mainnetRegistry.map((a) => a.code)).toEqual(["USDC", "EURC"]);
  });
});
