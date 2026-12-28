import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InMemoryChannelStore,
  createGatewayApp,
  loadGatewayConfig,
  type ChainChannelService,
  type UpstreamChunk,
  type UpstreamProvider,
} from "@inferenx/gateway";
import { InferenxClient } from "@inferenx/sdk-client";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  assertNotSymlinkPath,
  extractPartialFinishMarkdown,
  jailPath,
  parseAgentActionJson,
  redactSensitiveSecrets,
  toolListFiles,
  toolReadFile,
  toolSearchCode,
} from "../src/agent.js";
import { parseCheckoutArgv, runCheckoutCommand } from "../src/checkout-cmd.js";
import { runCli } from "../src/cli.js";
import { sanitizeTerminalText } from "../src/colors.js";
import { saveSession } from "../src/session.js";
import {
  resolveTrustedChainCli,
  saveWalletSession,
  validateStellarIdentityName,
  type WalletSessionState,
} from "../src/stellar-keys.js";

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

class ScriptedAgentUpstream implements UpstreamProvider {
  readonly name = "scripted-agent-mock";
  private turn = 0;

  async *streamChatCompletion(): AsyncGenerator<UpstreamChunk> {
    this.turn += 1;
    let payload: string;
    if (this.turn === 1) {
      payload = JSON.stringify({
        thought: "Inspect the workspace directory first.",
        tool: "list_files",
        args: { dir: "." },
      });
    } else if (this.turn === 2) {
      payload = JSON.stringify({
        thought: "Read the smart contract file to check policy checks.",
        tool: "read_file",
        args: { path: "policy.rs", start_line: 1, end_line: 50 },
      });
    } else if (this.turn === 3) {
      payload = JSON.stringify({
        thought: "Generate a technical architecture visual on the same channel.",
        tool: "generate_visual",
        args: { prompt: "AgentWallet policy guardrails diagram", filename: "guardrails.png" },
      });
    } else {
      payload = JSON.stringify({
        thought: "All evidence collected; produce final audit report.",
        tool: "finish",
        args: {
          title: "Autonomous Policy Audit Report",
          report_markdown:
            "## Findings\n- Verified `policy.rs:1` enforces `daily_budget` and `approved_merchants` inside `__check_auth`.\n- No privilege escalation vectors found.",
        },
      });
    }

    const words = payload.match(/\S+\s*/g) ?? [payload];
    for (const w of words) {
      yield { type: "delta", content: w, tokensDelta: 1 };
    }
    yield {
      type: "done",
      finishReason: "stop",
      promptTokens: 42 * this.turn,
      completionTokens: words.length,
    };
  }
}

describe("stellar-checkout CLI plugin & autonomous agent", () => {
  it("parses curl-style checkout arguments (-X, repeatable -H, -d, --wallet, --dry-run)", () => {
    const parsed = parseCheckoutArgv([
      "https://api.inferenx.incepture.dev/v1/chat/completions",
      "-X",
      "POST",
      "-H",
      "Accept: text/event-stream",
      "-H",
      "X-Custom: ok",
      "-d",
      '{"model":"openai/gpt-4o-mini"}',
      "--source",
      "inferenx-agent",
      "--wallet",
      CHANNEL_ID,
      "--max-amount",
      "0.25",
      "--dry-run",
    ]);

    expect(parsed.url).toBe("https://api.inferenx.incepture.dev/v1/chat/completions");
    expect(parsed.method).toBe("POST");
    expect(parsed.headers).toEqual({
      Accept: "text/event-stream",
      "X-Custom": "ok",
    });
    expect(parsed.body).toBe('{"model":"openai/gpt-4o-mini"}');
    expect(parsed.flags.source).toBe("inferenx-agent");
    expect(parsed.flags.wallet).toBe(CHANNEL_ID);
    expect(parsed.flags["max-amount"]).toBe("0.25");
    expect(parsed.flags["dry-run"]).toBe(true);
  });

  it("separates model response from checkpoints and telemetry during streaming checkout", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "inferenx-checkout-sep-"));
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
      const store = new InMemoryChannelStore();
      const app = createGatewayApp({
        config,
        store,
        chain,
        upstream: new ScriptedAgentUpstream(),
        receiptSigner: gatewayKp,
        metering: { checkpointIntervalTokens: 4, checkpointDeadlineMs: 1500, graceTokens: 2 },
      });
      const inProcFetch = makeInProcessFetch(app);
      const client = new InferenxClient({
        gatewayUrl: "http://inferenx.local",
        network: "testnet",
        fetchImpl: inProcFetch,
        commitmentSigner: async () => "ee".repeat(64),
      });
      await client.registerChannel({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "XLM",
      });
      saveSession(
        {
          gatewayUrl: "http://inferenx.local",
          network: "testnet",
          channelId: CHANNEL_ID,
          assetCode: "XLM",
          funderSecret: funderKp.secret(),
          commitmentSecret: commitmentKp.secret(),
          updatedAt: new Date().toISOString(),
        },
        sessionPath,
      );

      // Commit upfront so checkout streams cleanly in-process without needing RPC simulation
      await store.compareAndSwapCommitment(CHANNEL_ID, 5_000_000n, "ee".repeat(64));

      let out = "";
      let err = "";
      const code = await runCheckoutCommand(
        [
          "http://inferenx.local/v1/chat/completions",
          "-X",
          "POST",
          "-d",
          JSON.stringify({
            model: "anthropic/claude-sonnet-4",
            stream: true,
            messages: [{ role: "user", content: "Hello" }],
          }),
          "--session",
          sessionPath,
        ],
        {
          stdout: (s) => {
            out += s;
          },
          stderr: (s) => {
            err += s;
          },
          fetchImpl: inProcFetch,
        },
      );

      expect(code).toBe(0);
      expect(out).toContain("--- Model Response ---");
      expect(out).toContain("----------------------");
      // Model response stdout must NOT contain raw checkpoint noise
      expect(out).not.toContain("[checkout:mpp_checkpoint]");
      expect(out).not.toContain("Checkpoints:");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports --dry-run inspection of x402 v2 endpoints via checkout command", async () => {
    const payTo = Keypair.random().publicKey();
    const x402Challenge = {
      x402Version: 2,
      resource: { url: "https://merchant.example/quote" },
      accepts: [
        {
          scheme: "exact",
          network: "stellar:testnet",
          asset: ASSET_ID,
          amount: "50000",
          payTo,
          maxTimeoutSeconds: 60,
          extra: {},
        },
      ],
    };

    const mockFetch: typeof fetch = async () =>
      new Response("Payment Required", {
        status: 402,
        headers: {
          "payment-required": Buffer.from(JSON.stringify(x402Challenge)).toString("base64"),
        },
      });

    let out = "";
    const code = await runCheckoutCommand(
      ["https://merchant.example/quote", "--dry-run"],
      {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
        fetchImpl: mockFetch,
      },
    );

    expect(code).toBe(0);
    const json = JSON.parse(out) as Record<string, unknown>;
    expect(json.dryRun).toBe(true);
    expect(json.protocol).toBe("x402-v2");
    expect(json.recipient).toBe(payTo);
    expect(json.amountUnits).toBe("50000");
  });

  it("parses fenced and raw JSON tool actions cleanly", () => {
    const a1 = parseAgentActionJson('```json\n{"thought":"check","tool":"list_files","args":{"dir":"."}}\n```');
    expect(a1?.tool).toBe("list_files");
    expect(a1?.args).toEqual({ dir: "." });

    const a2 = parseAgentActionJson('Sure: {"tool":"finish","args":{"title":"Done","report_markdown":"ok"}}');
    expect(a2?.tool).toBe("finish");

    const a3 = parseAgentActionJson(
      'Checking files.<tool_call>read_file<arg_key>path</arg_key><arg_value>src/lib.rs</arg_value><arg_key>start_line</arg_key><arg_value>1</arg_value></tool_call>',
    );
    expect(a3?.tool).toBe("read_file");
    expect(a3?.args).toEqual({ path: "src/lib.rs", start_line: 1 });

    const partial = extractPartialFinishMarkdown(
      '{"tool":"finish","args":{"title":"Partial Audit","report_markdown":"## Summary\\n- Found 0 bugs.',
    );
    expect(partial?.title).toBe("Partial Audit");
    expect(partial?.markdown).toBe("## Summary\n- Found 0 bugs.");
  });

  it("runs a real multi-step tool-using agent (files + metered image + verified receipts) over one MPP channel", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "inferenx-agent-test-"));
    const workspaceDir = join(tmpDir, "workspace");
    const reportPath = join(tmpDir, "audit-report.md");
    const sessionPath = join(tmpDir, "session.json");

    try {
      const gatewayKp = Keypair.random();
      const funderKp = Keypair.random();
      const commitmentKp = Keypair.random();

      // Create real workspace files for the agent to inspect
      const { mkdirSync } = await import("node:fs");
      mkdirSync(workspaceDir, { recursive: true });
      writeFileSync(
        join(workspaceDir, "policy.rs"),
        "pub fn check_auth(daily_budget: i128, approved_merchants: &[&str]) -> bool { daily_budget > 0 && !approved_merchants.is_empty() }\n",
      );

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
            from: CHANNEL_ID, // Smart Account contract address as channel funder!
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
        upstream: new ScriptedAgentUpstream(),
        receiptSigner: gatewayKp,
        metering: { checkpointIntervalTokens: 8, checkpointDeadlineMs: 1500, graceTokens: 4 },
      });

      const client = new InferenxClient({
        gatewayUrl: "http://inferenx.local",
        network: "testnet",
        fetchImpl: makeInProcessFetch(app),
        commitmentSigner: async () => "dd".repeat(64),
      });

      await client.registerChannel({
        channelId: CHANNEL_ID,
        commitmentKey: commitmentKp.publicKey(),
        assetCode: "XLM",
      });

      saveSession(
        {
          gatewayUrl: "http://inferenx.local",
          network: "testnet",
          channelId: CHANNEL_ID,
          assetCode: "XLM",
          funderSecret: funderKp.secret(),
          commitmentSecret: commitmentKp.secret(),
          updatedAt: new Date().toISOString(),
        },
        sessionPath,
      );

      let out = "";
      let err = "";
      const code = await runCli(
        [
          "agent",
          "run",
          "Audit policy.rs and create a visual summary",
          "--workspace",
          workspaceDir,
          "--out",
          reportPath,
          "--session",
          sessionPath,
          "--allow-image",
          "--max-steps",
          "5",
          "--model",
          "anthropic/claude-sonnet-4",
        ],
        {
          stdout: (s) => {
            out += s;
          },
          stderr: (s) => {
            err += s;
          },
          client,
        },
      );

      expect(code).toBe(0);
      expect(out).toContain("Autonomous agent completed in 5 metered calls!");
      expect(err).toContain("tool=list_files");
      expect(err).toContain("tool=read_file");
      expect(err).toContain("tool=generate_visual");
      expect(err).toContain("tool=finish");
      expect(existsSync(reportPath)).toBe(true);
      expect(existsSync(join(tmpDir, "guardrails.png"))).toBe(true);

      const report = readFileSync(reportPath, "utf8");
      expect(report).toContain("# Autonomous Policy Audit Report");
      expect(report).toContain("Cryptographic Payment & Metering Audit Ledger");
      expect(report).toContain("inferenx/pixel-canvas:free");
      expect(report).toContain("(verified)");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("CRIT-3 / HIGH-2 / MED-5 / LOW-2: enforces wallet.json isolation, agent symlink/secret sandbox, CLI identity validation, and ANSI stripping", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "inferenx-sec-test-"));
    const workspace = join(tmpDir, "workspace");
    const outsideSecret = join(tmpDir, "outside-secret.txt");
    const walletJsonPath = join(tmpDir, "wallet.json");
    try {
      mkdirSync(workspace, { recursive: true });
      writeFileSync(outsideSecret, "TOP_SECRET_OUTSIDE_FILE\n");
      symlinkSync(outsideSecret, join(workspace, "escape-link.txt"));
      writeFileSync(join(workspace, ".env"), "OPENROUTER_API_KEY=sk-or-v1-abcdefghijklmnopqrstuvwxyz123456\n");
      writeFileSync(join(workspace, "wallet.json"), '{"agentSecret":"SAAA"}\n');
      const fakeSecret = Keypair.random().secret();
      writeFileSync(
        join(workspace, "notes.md"),
        `Normal text\nLeaked seed: ${fakeSecret}\nKey: sk-or-v1-abcdefghijklmnopqrstuvwxyz123456\n`,
      );

      // CRIT-3: saveWalletSession strips any ownerSecret even if cast at runtime
      const ownerKp = Keypair.random();
      const agentKp = Keypair.random();
      saveWalletSession(
        {
          walletContractId: CHANNEL_ID,
          network: "testnet",
          gatewayUrl: "https://testnet-api.inferenx.incepture.dev",
          ownerPublicKey: ownerKp.publicKey(),
          ownerSecret: ownerKp.secret(),
          agentPublicKey: agentKp.publicKey(),
          agentSecret: agentKp.secret(),
          dailyBudgetUnits: "50000000",
          maxTxAmountUnits: "0",
          windowLedgers: 17280,
          approvedMerchants: [],
          approvedFactories: [],
          approvedTokens: [],
          updatedAt: new Date().toISOString(),
        } as WalletSessionState,
        walletJsonPath,
      );
      const savedRaw = readFileSync(walletJsonPath, "utf8");
      expect(savedRaw).not.toContain("ownerSecret");
      expect(savedRaw).not.toContain(ownerKp.secret());

      // HIGH-2: symlink escape blocked
      expect(() => jailPath(workspace, "escape-link.txt")).toThrow(/symlink/i);
      // HIGH-2: .env and wallet.json blocked
      expect(() => jailPath(workspace, ".env")).toThrow(/sensitive/i);
      expect(() => jailPath(workspace, "wallet.json")).toThrow(/sensitive/i);
      // HIGH-2: list_files hides symlinks and sensitive dotfiles
      const listed = toolListFiles(workspace, ".");
      expect(listed).toContain("notes.md");
      expect(listed).not.toContain("escape-link.txt");
      expect(listed).not.toContain(".env");
      expect(listed).not.toContain("wallet.json");
      // HIGH-2: read_file & search_code redact Stellar S... secrets & API keys
      const readOut = toolReadFile(workspace, "notes.md");
      expect(readOut).not.toContain(fakeSecret);
      expect(readOut).toContain("[REDACTED_STELLAR_SECRET]");
      expect(readOut).toContain("[REDACTED_API_KEY]");
      const searchOut = toolSearchCode(workspace, "Leaked", ".");
      expect(searchOut).not.toContain(fakeSecret);
      expect(searchOut).toContain("[REDACTED_STELLAR_SECRET]");
      expect(redactSensitiveSecrets(`Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc`)).toBe(
        "Bearer [REDACTED_TOKEN]",
      );

      // MED-5: CLI identity validation blocks option injection
      expect(validateStellarIdentityName("inferenx-agent_1.test")).toBe("inferenx-agent_1.test");
      expect(() => validateStellarIdentityName("--global")).toThrow(/Invalid Stellar CLI identity/i);
      expect(() => validateStellarIdentityName("-v")).toThrow(/Invalid Stellar CLI identity/i);

      // LOW-2: ANSI CSI & OSC clipboard sequences stripped
      const dirty = "Hello \x1b]52;c;ZXZpbA==\x07\x1b[31mWorld\x1b[0m\nLine 2";
      expect(sanitizeTerminalText(dirty)).toBe("Hello World\nLine 2");

      // R2-MED-2: .git/config, .config/stellar, .docker/config.json, and >1MB files blocked
      mkdirSync(join(workspace, ".git"), { recursive: true });
      writeFileSync(join(workspace, ".git", "config"), "[remote \"origin\"]\nurl = https://user:token@github.com/a/b.git\n");
      expect(() => jailPath(workspace, ".git/config")).toThrow(/sensitive/i);
      expect(() => jailPath(workspace, ".config/stellar/identity/default.toml")).toThrow(/sensitive/i);
      expect(() => jailPath(workspace, ".docker/config.json")).toThrow(/sensitive/i);

      writeFileSync(join(workspace, "huge.txt"), "A".repeat(1_100_000));
      expect(toolReadFile(workspace, "huge.txt")).toContain("exceeds the 1 MB agent sandbox read limit");

      // R2-MED-4: resolveTrustedChainCli blocks untrusted binaries and path traversal
      expect(resolveTrustedChainCli("stellar")).toBe("stellar");
      expect(resolveTrustedChainCli("/home/dell/bin/stellar")).toBe("/home/dell/bin/stellar");
      expect(resolveTrustedChainCli("soroban")).toBe("soroban");
      expect(() => resolveTrustedChainCli("/tmp/evil-stealer")).toThrow(/CHAIN_CLI/i);
      expect(() => resolveTrustedChainCli("../bin/stellar")).toThrow(/invalid CHAIN_CLI/i);

      // R3-LOW-2: assertNotSymlinkPath blocks BOTH live and dangling symlinks
      const danglingLink = join(tmpDir, "dangling-report.md");
      symlinkSync(join(tmpDir, "does-not-exist-yet.md"), danglingLink);
      expect(() => assertNotSymlinkPath(danglingLink)).toThrow(/refusing to write through symlink/i);
      expect(() => assertNotSymlinkPath(join(tmpDir, "fresh-report.md"))).not.toThrow();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
