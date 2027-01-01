import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ChannelRegistrationError,
  type InferenxClient,
  type StreamChatParams,
} from "@inferenx/sdk-client";
import { DEFAULT_CHAT_MODELS, DEFAULT_VISION_MODELS } from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { parseArgv, runCli } from "../src/cli.js";
import { isSavedChannelOpen, loadSession } from "../src/session.js";

const CHANNEL_ID = "CBPJE3PSJM5WGUARH4SDQOMHJIMDOIAIDLMDGTG3C4AZ346PQ2ZAH6XL";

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
  const checkpoint = (n: number) => `[mpp_checkpoint] about ${n} tokens so far -> signed for at most ${n} units on this channel\n`;

  it("frames the answer on a terminal and never splits a word around a checkpoint", async () => {
    const { isTTY } = process.stdout;
    process.stdout.isTTY = true;
    try {
      const { stdout, screen } = await chat(["\n\n", 1, "Pay", 2, "ments", " work", 3, "."]);
      expect(stdout).toBe("Payments work.\n");
      expect(screen).toBe(
        `${checkpoint(1)}\n--- Model Response ---\nPayments\n${checkpoint(2)} work.\n----------------------\n${checkpoint(3)}`,
      );
    } finally {
      process.stdout.isTTY = isTTY;
    }
  });

  it("writes the whole answer first when a program reads it", async () => {
    const { screen } = await chat([1, "Pay", 2, "ments", " work", 3, "."]);
    expect(screen).toBe(`Payments work.\n${checkpoint(1)}${checkpoint(2)}${checkpoint(3)}`);
  });

  it("asks a model that sees pictures when a picture is sent", async () => {
    const asked: string[] = [];
    const client = {
      getHealth: async () => ({}),
      chatCompletionsStream: async (params: StreamChatParams) => (asked.push(params.model), { costLimit: null, receipt: null }),
    } as unknown as InferenxClient;
    const io = { client, stdout: () => {}, stderr: () => {} };
    const common = ["--network", "testnet", "--channel", CHANNEL_ID, "--commitment-secret", Keypair.random().secret()];
    await runCli(["chat", "hi", ...common], io);
    await runCli(["chat", "What is this?", "--image-url", "https://example.org/a.png", ...common], io);
    expect(asked).toEqual([DEFAULT_CHAT_MODELS.testnet, DEFAULT_VISION_MODELS.testnet]);
  });

  it("keeps the first line's indentation and passes piped text on unchanged", async () => {
    const { stdout } = await chat(["\n", "    ", "def f():", "\n        x\x1b[31m"]);
    expect(stdout).toBe("    def f():\n        x\x1b[31m\n");
  });

  it("strips the escape codes of a model on a terminal", async () => {
    const { isTTY } = process.stdout;
    process.stdout.isTTY = true;
    try {
      expect((await chat(["Hi\x1b[2J\x1b]0;title\x07"])).stdout).toBe("Hi\n");
    } finally {
      process.stdout.isTTY = isTTY;
    }
  });

  it("explains an empty answer", async () => {
    expect((await chat(["\n"])).screen).toContain("[empty answer]");
  });
});

describe("arguments", () => {
  it("accepts global options before the command", () => {
    expect(parseArgv(["--network", "testnet", "--session=/s", "models", "--limit", "5"])).toEqual({
      command: "models",
      positionals: [],
      flags: { limit: "5", network: "testnet", session: "/s" },
    });
  });

  it("rejects a limit that is not a number", async () => {
    const client = {} as InferenxClient;
    const io = { client, stdout: () => {}, stderr: () => {} };
    await expect(runCli(["models", "--limit", "abc"], io)).rejects.toThrow(/Invalid --limit/);
  });
});

describe("opening a channel", () => {
  it("saves the keys when the gateway does not register it", async () => {
    const session = join(mkdtempSync(join(tmpdir(), "ifx-")), "s.json");
    const channel = {
      channelId: CHANNEL_ID,
      txHash: "a",
      explorerUrl: "https://x",
      contractUrl: "https://x",
      commitmentKeypair: Keypair.random(),
    };
    const funder = Keypair.random();
    const client = {
      getHealth: async () => ({
        channelFactoryContract: "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN",
        gatewayRecipientPublicKey: funder.publicKey(),
      }),
      openChannel: async () => {
        throw new ChannelRegistrationError(channel, new Error("gateway down"));
      },
    } as unknown as InferenxClient;
    await expect(
      runCli(
        ["open", "--network", "testnet", "--session", session, "--funder-secret", funder.secret()],
        { client, stdout: () => {}, stderr: () => {} },
      ),
    ).rejects.toThrow(/inferenx register/);
    expect(loadSession(session)).toMatchObject({
      channelId: CHANNEL_ID,
      commitmentSecret: channel.commitmentKeypair.secret(),
      funderSecret: funder.secret(),
    });
  });
});

describe("reusing a saved channel", () => {
  const session = { gatewayUrl: "https://gateway.example/", channelId: CHANNEL_ID };
  const answering = (answer: () => unknown) => ({ getChannelStatus: async () => answer() }) as never;
  const failing = (message: string) =>
    answering(() => {
      throw new Error(message);
    });

  it("uses it only while it is open at the same gateway", async () => {
    const open = answering(() => ({ status: "OPEN" }));
    expect(await isSavedChannelOpen(open, session, "https://gateway.example")).toBe(true);
    expect(await isSavedChannelOpen(open, session, "http://127.0.0.1:8787")).toBe(false);
    expect(await isSavedChannelOpen(answering(() => ({ status: "CLOSED" })), session, session.gatewayUrl)).toBe(false);
    expect(await isSavedChannelOpen(failing("getChannelStatus failed (404)"), session, session.gatewayUrl)).toBe(false);
  });

  it("does not open a second channel only because the gateway did not answer", async () => {
    expect(await isSavedChannelOpen(failing("fetch failed"), session, session.gatewayUrl)).toBe(true);
  });
});
