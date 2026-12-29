import { existsSync, mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InferenxClient } from "@inferenx/sdk-client";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { backupExistingSession, loadSession, saveSession, type CliSessionState } from "../src/session.js";

const A = "CBLRSQTBBKERVDCEXGQALEBU6KCNFOEQW4WKTNH253YVZH52CIVJHNIW";
const B = "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL";

const state = (channelId: string, updatedAt = "2026-12-29T03:00:00.000Z"): CliSessionState => ({
  gatewayUrl: "https://gateway.example", network: "testnet", assetCode: "XLM", channelId,
  commitmentSecret: Keypair.random().secret(), funderSecret: Keypair.random().secret(), updatedAt,
});

/** A active, B backed up by opening A over it, as the CLI does. */
function setup(states: Record<string, unknown> = {}) {
  const path = join(mkdtempSync(join(tmpdir(), "ifx-sessions-")), "session.json");
  const [a, b] = [state(A), state(B, "2026-12-28T03:00:00.000Z")];
  saveSession(b, path);
  let warned = "";
  backupExistingSession(path, A, (s) => (warned += s));
  saveSession(a, path);
  const client = {
    getChannelStatus: async (id: string) => {
      if (!states[id]) throw new Error("offline");
      return states[id];
    },
  } as unknown as InferenxClient;
  const run = async (...args: string[]) => {
    let out = "";
    await runCli(["sessions", ...args, "--session", path], { client, stdout: (s) => (out += s), stderr: (s) => (out += s) });
    // On a terminal the CLI prints in colour; these tests are about the words.
    return out.replace(/\u001b\[[0-9;]*m/g, "");
  };
  return { path, a, b, run, warned, backup: `${path}.${B.slice(0, 12)}.bak.json` };
}

describe("inferenx sessions", () => {
  it("lists the active session and backups with their state, and never a key", async () => {
    const { run, a, b, warned } = setup({ [A]: { status: "OPEN", balanceUnits: "9999940" } });
    const out = await run();
    expect(out).toMatch(new RegExp(`active +${A}[\\s\\S]*OPEN, 0\\.999994 XLM left[\\s\\S]*backup +${B}[\\s\\S]*unknown`));
    for (const secret of [a, b].flatMap((s) => [s.commitmentSecret, s.funderSecret!])) expect(out).not.toContain(secret);
    expect(warned).toContain(`inferenx sessions restore ${B.slice(0, 12)}`);
  });

  it("switches back to a backup by its first letters or its file, and keeps the other one", async () => {
    const { run, path, a, b, backup } = setup();
    await run("restore", "cbpje3");
    expect(loadSession(path)).toEqual(b);
    expect(existsSync(backup)).toBe(false);
    await run("restore", `${path}.${A.slice(0, 12)}.bak.json`);
    expect(loadSession(path)).toEqual(a);
    expect(loadSession(backup)).toEqual(b);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o077).toBe(0);
  });

  it("leaves a restored file from elsewhere in place, and refuses what is no session", async () => {
    const { run, path, b } = setup();
    const outside = join(mkdtempSync(join(tmpdir(), "ifx-usb-")), "copy.json");
    saveSession(b, outside);
    await run("restore", outside);
    expect(loadSession(path)?.channelId).toBe(B);
    expect(existsSync(outside)).toBe(true);
    writeFileSync(outside, "{}");
    await expect(run("restore", outside)).rejects.toThrow("not an Inferenx session");
    await expect(run("restore", "CB")).rejects.toThrow("fits 2 channels");
    await expect(run("restore", "CXYZ")).rejects.toThrow("No saved session");
    await expect(run("restore")).rejects.toThrow("Say which one");
  });

  it("deletes the keys of a closed channel only, unless forced", async () => {
    const { run, backup, path } = setup({ [A]: { status: "OPEN", balanceUnits: "5" }, [B]: { status: "CLOSED" } });
    await expect(run("delete", A)).rejects.toThrow("is OPEN");
    await run("delete", B);
    expect(existsSync(backup)).toBe(false);
    await run("backup");
    await run("delete", "--force", A);
    expect(readdirSync(join(path, ".."))).toEqual([]);
    expect(await run()).toContain("No saved sessions");
  });

  it("does not delete when the gateway cannot say whether the channel is closed", async () => {
    const { run, backup } = setup();
    await expect(run("delete", B)).rejects.toThrow("did not say");
    expect(existsSync(backup)).toBe(true);
  });
});
