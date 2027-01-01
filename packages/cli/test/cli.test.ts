import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InMemoryChannelStore,
  MockUpstreamProvider,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
} from "@inferenx/gateway";
import { InferenxClient } from "@inferenx/sdk-client";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { parseArgv, runCli } from "../src/cli.js";
import { saveSession } from "../src/session.js";

const CHANNEL_ID = "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL";
const ASSET_ID = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function makeInProcessFetch(app: ReturnType<typeof createGatewayApp>): typeof fetch {
  return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = urlStr.replace(/^https?:\/\/[^/]+/, "") || "/";
    return app.request(path, init);
  };
}

describe("@inferenx/cli", () => {
  it("parses positional args and flags cleanly", () => {
    const parsed = parseArgv([
      "chat",
      "Hello",
      "L1",
      "--model",
      "openai/gpt-4o-mini",
      "--max-tokens=32",
    ]);
    expect(parsed.command).toBe("chat");
    expect(parsed.positionals).toEqual(["Hello", "L1"]);
    expect(parsed.flags.model).toBe("openai/gpt-4o-mini");
    expect(parsed.flags["max-tokens"]).toBe("32");
  });

  it("runs models, status, chat (with live burn), and close against an in-process gateway", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "inferenx-cli-"));
    const sessionPath = join(tmpDir, "session.json");

    try {
      const gatewayKp = Keypair.random();
      const funderKp = Keypair.random();
      const commitmentKp = Keypair.random();

      const config = loadGatewayConfig({
        NODE_ENV: "development",
        CHAIN_NETWORK: "testnet",
        GATEWAY_RECIPIENT_PUBLIC_KEY: gatewayKp.publicKey(),
        GATEWAY_SIGNER_SECRET_KEY: gatewayKp.secret(),
        UPSTREAM_PROVIDER: "mock",
      });

      const chain: ChainChannelService = {
        async getOnChainState() {
          return {
            from: funderKp.publicKey(),
            to: gatewayKp.publicKey(),
            token: ASSET_ID,
            depositedUnits: 10_000_000n,
            withdrawnUnits: 0n,
            balanceUnits: 10_000_000n,
            refundWaitingPeriodLedgers: 10,
            closeEffectiveAtLedger: null,
          };
        },
        async verifyCommitment() {
          return { valid: true, closeEffectiveAtLedger: null };
        },
        async settleChannel() {
          return { txHash: "a".repeat(64), explorerUrl: "https://stellar.expert/explorer/testnet/tx/a" };
        },
        async closeChannel() {
          return { txHash: "b".repeat(64), explorerUrl: "https://stellar.expert/explorer/testnet/tx/b" };
        },
      };

      const app = createGatewayApp({
        config,
        store: new InMemoryChannelStore(),
        chain,
        upstream: new MockUpstreamProvider({ chunkDelayMs: 1, promptTokens: 10 }),
        receiptSigner: gatewayKp,
        metering: { checkpointIntervalTokens: 4, checkpointDeadlineMs: 1500, graceTokens: 2 },
      });

      const client = new InferenxClient({
        gatewayUrl: "http://inferenx.local",
        network: "testnet",
        fetchImpl: makeInProcessFetch(app),
        commitmentSigner: async () => "cc".repeat(64),
      });

      await client.registerChannel({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "NATIVE",
      });

      saveSession(
        {
          gatewayUrl: "http://inferenx.local",
          network: "testnet",
          channelId: CHANNEL_ID,
          assetCode: "NATIVE",
          funderSecret: funderKp.secret(),
          commitmentSecret: commitmentKp.secret(),
          updatedAt: new Date().toISOString(),
        },
        sessionPath,
      );

      let out = "";
      let err = "";
      const io = {
        stdout: (s: string) => {
          out += s;
        },
        stderr: (s: string) => {
          err += s;
        },
        client,
      };

      expect(await runCli(["models", "--session", sessionPath], io)).toBe(0);
      expect(out).toContain("openai/gpt-4o-mini");

      out = "";
      err = "";
      expect(
        await runCli(
          ["chat", "Explain", "L1", "--model", "anthropic/claude-sonnet-4", "--session", sessionPath],
          io,
        ),
      ).toBe(0);
      expect(out).toContain("Inferenx meters every streamed token");
      expect(err).toContain("[mpp_checkpoint]");
      expect(err).toContain("[mpp_receipt]");
      expect(err).toContain("verified=true");

      out = "";
      expect(await runCli(["close", "--session", sessionPath], io)).toBe(0);
      expect(out).toContain("https://stellar.expert/explorer/testnet/tx/b");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("uses the network that was asked for, not a gateway left over from the other one", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: unknown) => {
      asked.push(new URL(String(url)).host);
      return Response.json({ data: [] });
    });
    vi.stubEnv("INFERENX_GATEWAY_URL", "https://api.inferenx.incepture.dev/");
    const dir = mkdtempSync(join(tmpdir(), "ifx-net-"));
    const session = join(dir, "session.json");
    const io = { stdout: () => {}, stderr: () => {} };
    try {
      await runCli(["models", "--network", "testnet", "--session", session], io);
      expect(new Set(asked)).toEqual(new Set(["testnet-api.inferenx.incepture.dev"]));
      asked.length = 0;
      await runCli(["models", "--network", "mainnet", "--session", session], io);
      vi.stubEnv("INFERENX_GATEWAY_URL", "http://127.0.0.1:8787");
      await runCli(["models", "--network", "testnet", "--session", session], io);
      expect(new Set(asked)).toEqual(new Set(["api.inferenx.incepture.dev", "127.0.0.1:8787"]));
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("handles --version, unknown commands, invalid --network, and --deposit 0 before channel lookup", async () => {
    let out = "";
    let err = "";
    const io = {
      stdout: (s: string) => {
        out += s;
      },
      stderr: (s: string) => {
        err += s;
      },
    };

    expect(await runCli(["--version"], io)).toBe(0);
    expect(out).toMatch(/^inferenx \d+\.\d+\.\d+\n$/);

    out = "";
    err = "";
    expect(await runCli(["nonexistent-cmd"], io)).toBe(1);
    expect(err).toContain("Unknown command: nonexistent-cmd");

    await expect(runCli(["open", "--network", "manget"], io)).rejects.toThrow(/Invalid --network/i);
    await expect(runCli(["open", "--network", "testnet", "--deposit", "0"], io)).rejects.toThrow(
      /deposit must be greater than zero/i,
    );
  });
});
