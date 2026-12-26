import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeAgentToken, encodeAgentToken } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { loadSession } from "../src/session.js";

const SAMPLE_CHANNEL = "CCNMODLKBIX64RY27JPL6KPGHAWATIHAVOCCREBOK5GY7I45WJXEKZKH";

describe("@inferenx/cli Agent Token handoff", () => {
  it("imports a scoped ifx_tok_v1 token into session.json and exports it back identically", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inferenx-token-test-"));
    const sessionFile = join(dir, "session.json");
    try {
      const kp = Keypair.random();
      const token = encodeAgentToken({
        network: "mainnet",
        gatewayUrl: "https://api.inferenx.incepture.dev",
        channelId: SAMPLE_CHANNEL,
        assetCode: "USDC",
        commitmentSecret: kp.secret(),
      });

      let out = "";
      const code = await runCli(["import-token", token, "--session", sessionFile], {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
      });
      expect(code).toBe(0);
      expect(out).toContain(SAMPLE_CHANNEL);

      const saved = loadSession(sessionFile);
      expect(saved).not.toBeNull();
      expect(saved?.channelId).toBe(SAMPLE_CHANNEL);
      expect(saved?.commitmentSecret).toBe(kp.secret());
      expect(saved?.funderSecret).toBeUndefined();

      let exported = "";
      const expCode = await runCli(["export-token", "--session", sessionFile], {
        stdout: (s) => {
          exported += s;
        },
        stderr: () => {},
      });
      expect(expCode).toBe(0);
      expect(decodeAgentToken(exported.trim())).toEqual({
        v: 1,
        network: "mainnet",
        gatewayUrl: "https://api.inferenx.incepture.dev",
        channelId: SAMPLE_CHANNEL,
        assetCode: "USDC",
        commitmentSecret: kp.secret(),
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
