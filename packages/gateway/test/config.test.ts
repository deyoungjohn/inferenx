import { describe, expect, it } from "vitest";
import { TESTNET_DEFAULTS, loadGatewayConfig } from "../src/config.js";

describe("GatewayConfig Mainnet-only production guardrail", () => {
  it("loads Testnet defaults in development mode including deployed Factory contract", () => {
    const cfg = loadGatewayConfig({ NODE_ENV: "development" });
    expect(cfg.network).toBe("testnet");
    expect(cfg.channelFactoryContract).toBe(TESTNET_DEFAULTS.channelFactoryContract);
  });

  it("refuses to boot in production on Testnet unless explicitly overridden", () => {
    expect(() =>
      loadGatewayConfig({
        NODE_ENV: "production",
        CHAIN_NETWORK: "testnet",
      }),
    ).toThrow(/SECURITY GUARDRAIL/);

    const overridden = loadGatewayConfig({
      NODE_ENV: "production",
      CHAIN_NETWORK: "testnet",
      ALLOW_PUBLIC_TESTNET: "true",
    });
    expect(overridden.network).toBe("testnet");
  });

  it("allows production boot on Mainnet", () => {
    const cfg = loadGatewayConfig({
      NODE_ENV: "production",
      CHAIN_NETWORK: "mainnet",
      CHANNEL_FACTORY_CONTRACT: "C" + "M".repeat(55),
      DEFAULT_ASSET_CONTRACT: "C" + "U".repeat(55),
    });
    expect(cfg.network).toBe("mainnet");
    expect(cfg.maxChannelDepositUnits).toBe(50_000_000n);
  });
});
