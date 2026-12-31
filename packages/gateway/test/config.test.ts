import { Keypair } from "@stellar/stellar-sdk";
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

    const signer = Keypair.random();
    const overridden = loadGatewayConfig({
      NODE_ENV: "production",
      CHAIN_NETWORK: "testnet",
      ALLOW_PUBLIC_TESTNET: "true",
      CHAIN_RPC_URL: "https://rpc.example.test",
      GATEWAY_SIGNER_SECRET_KEY: signer.secret(),
      GATEWAY_RECIPIENT_PUBLIC_KEY: signer.publicKey(),
      MPP_SECRET_KEY: "a".repeat(64),
      PUBLIC_BASE_URL: "https://testnet-api.example.test",
    });
    expect(overridden.network).toBe("testnet");
  });

  it("fails fast in production when required keys or passphrase are missing", () => {
    expect(() =>
      loadGatewayConfig({
        NODE_ENV: "production",
        CHAIN_NETWORK: "mainnet",
        CHANNEL_FACTORY_CONTRACT: "C" + "M".repeat(55),
        DEFAULT_ASSET_CONTRACT: "C" + "U".repeat(55),
      }),
    ).toThrow(/Missing required production configuration/);
  });

  it("allows production boot on Mainnet when all required secrets are set", () => {
    const signer = Keypair.random();
    const cfg = loadGatewayConfig({
      NODE_ENV: "production",
      CHAIN_NETWORK: "mainnet",
      CHAIN_RPC_URL: "https://rpc.example.main",
      CHAIN_NETWORK_PASSPHRASE: "Public Global Mainnet Passphrase",
      CHANNEL_FACTORY_CONTRACT: "C" + "M".repeat(55),
      DEFAULT_ASSET_CONTRACT: "C" + "U".repeat(55),
      GATEWAY_SIGNER_SECRET_KEY: signer.secret(),
      GATEWAY_RECIPIENT_PUBLIC_KEY: signer.publicKey(),
      MPP_SECRET_KEY: "b".repeat(64),
      PUBLIC_BASE_URL: "https://api.example.test",
    });
    expect(cfg.network).toBe("mainnet");
    expect(cfg.maxChannelDepositUnits).toBe(50_000_000n);
  });
});
