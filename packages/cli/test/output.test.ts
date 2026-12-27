import type { InferenxClient, StreamChatParams } from "@inferenx/sdk-client";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/cli.js";
import { createPalette, paintJson, streamSupportsColor } from "../src/colors.js";

const CHANNEL_ID = "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL";
afterEach(() => vi.unstubAllEnvs());

/** Runs `chat` against a client that replays a script of tokens and checkpoints (numbers). */
async function chat(script: Array<string | number>) {
  let stdout = "";
  let screen = "";
  const client = {
    getHealth: async () => ({}),
    chatCompletionsStream: async (params: StreamChatParams) => {
      for (const step of script) {
        if (typeof step === "string") params.onToken?.(step);
        else
          params.onCheckpoint?.({
            streamId: "s",
            channelId: CHANNEL_ID,
            tokensEmitted: step,
            requiredCumulativeUnits: String(step),
            deadlineMs: 1000,
          });
      }
      return { costLimit: null, receipt: null };
    },
  } as unknown as InferenxClient;
  await runCli(
    ["chat", "hi", "--channel", CHANNEL_ID, "--commitment-secret", Keypair.random().secret()],
    {
      client,
      stdout: (s) => {
        stdout += s;
        screen += s;
      },
      stderr: (s) => {
        if (!s.includes("security warning")) screen += s;
      },
    },
  );
  return { stdout, screen };
}

describe("chat output", () => {
  it("frames the answer and never splits a word around a checkpoint", async () => {
    vi.stubEnv("NO_COLOR", "1");
    const { stdout, screen } = await chat(["\n\n", 1, "Pay", 2, "ments", " work", 3, "."]);
    expect(stdout).toBe("Payments work.\n");
    const cp = (n: number) => `[mpp_checkpoint] tokens=${n} -> signed cumulative=${n} units\n`;
    expect(screen).toBe(
      `${cp(1)}\n--- Model Response ---\nPayments\n${cp(2)} work.\n----------------------\n${cp(3)}`,
    );
  });

  it("colours the answer differently from checkpoints and strips the model's own escape codes", async () => {
    vi.stubEnv("NO_COLOR", "");
    vi.stubEnv("FORCE_COLOR", "1");
    const { screen } = await chat(["Hi\x1b[2J", 1]);
    const c = createPalette(true);
    expect(screen).toContain(c.value("Hi"));
    expect(screen).toContain(c.magenta("[mpp_checkpoint]"));
    expect(screen).not.toContain("\x1b[2J");
  });
});

describe("colour support", () => {
  it("depends on each stream, NO_COLOR and FORCE_COLOR", () => {
    vi.stubEnv("NO_COLOR", "");
    vi.stubEnv("FORCE_COLOR", "");
    expect([streamSupportsColor({ isTTY: true }), streamSupportsColor({})]).toEqual([true, false]);
    vi.stubEnv("NO_COLOR", "1");
    expect(streamSupportsColor({ isTTY: true })).toBe(false);
  });

  it("only adds colour to JSON, never changes it", () => {
    const value = { a: "x: \"y\", z", b: [1, { c: null }], url: "https://example.com", d: {} };
    const painted = paintJson(value, createPalette(true));
    expect(painted).toContain("\x1b[");
    expect(JSON.parse(painted.replace(/\x1b\[[0-9;]*m/g, ""))).toEqual(value);
    expect(paintJson(value, createPalette(false))).toBe(JSON.stringify(value, null, 2));
  });
});
