import { encodeAgentToken } from "@inferenx/shared/agent-token";
import { Blocks, Bot, Braces, Code2, GitPullRequest, PlugZap, SquareTerminal, type LucideIcon } from "lucide-react";
import type { NetworkMode } from "./gateway";

/** Every command and prompt the site shows for connecting an agent comes from this file. */

export type MethodId = "mcp" | "cli" | "agent" | "proxy" | "typescript" | "python" | "action";

export interface SetupMethod {
  id: MethodId;
  label: string;
  summary: string;
  icon: LucideIcon;
  docs: string;
}

export const SETUP_METHODS: SetupMethod[] = [
  { id: "mcp", label: "Coding agent", summary: "Claude Code, Codex, Cursor and other MCP clients", icon: PlugZap, docs: "/docs/agents/mcp" },
  { id: "cli", label: "Terminal", summary: "Ask a model from the command line", icon: SquareTerminal, docs: "/docs/cli/overview" },
  { id: "agent", label: "Ready-made agent", summary: "Reads your files and writes a report", icon: Bot, docs: "/docs/agents/autonomous-agent" },
  { id: "proxy", label: "An app you already use", summary: "Cline, Aider, OpenCode, n8n, Open WebUI", icon: Blocks, docs: "/docs/agents/local-proxy" },
  { id: "typescript", label: "TypeScript", summary: "Your own agent, with the OpenAI SDK", icon: Braces, docs: "/docs/sdk/typescript" },
  { id: "python", label: "Python", summary: "OpenAI SDK, LangChain and LangGraph", icon: Code2, docs: "/docs/sdk/python" },
  { id: "action", label: "GitHub Action", summary: "Review pull requests with a spending cap", icon: GitPullRequest, docs: "/docs/guides/github-action" },
];

export const CHAT_MODELS: Record<NetworkMode, string> = {
  testnet: "nvidia/nemotron-3.5-super-vl:free",
  mainnet: "openai/gpt-4o-mini",
};

const QUESTION = "Explain payment channels in one sentence.";

export interface SetupContext {
  network: NetworkMode;
  gatewayUrl: string;
  /** Missing until a channel is open in this browser session. The commands then show placeholders. */
  channel?: { channelId: string; commitmentSecret: string; assetCode: string };
}

export interface Snippet {
  title: string;
  /** What to do with it, shown above the code. */
  text: string;
  code: string;
  /** Replaced on screen, never in what is copied. */
  secrets: string[];
  /** Holds a placeholder until a channel is open. */
  needsChannel: boolean;
}

function credentials(ctx: SetupContext) {
  if (!ctx.channel) {
    return { token: "<AGENT_TOKEN>", channelId: "<CHANNEL_ID>", secret: "<COMMITMENT_SECRET>", secrets: [] as string[] };
  }
  const token = encodeAgentToken({ network: ctx.network, gatewayUrl: ctx.gatewayUrl, ...ctx.channel });
  return {
    token,
    channelId: ctx.channel.channelId,
    secret: ctx.channel.commitmentSecret,
    secrets: [token, ctx.channel.commitmentSecret],
  };
}

export type McpClient = "claude" | "codex" | "json";

export const MCP_CLIENTS: Array<{ id: McpClient; label: string }> = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "json", label: "Cursor & more" },
];

const TS_AGENT = (model: string) => `import OpenAI from "openai";
import { Keypair } from "@stellar/stellar-sdk";
import { InferenxClient } from "@inferenx/sdk-client";
import { decodeAgentToken } from "@inferenx/shared";

const { gatewayUrl, network, channelId, commitmentSecret } =
  decodeAgentToken(process.env.INFERENX_AGENT_TOKEN);
const inferenx = new InferenxClient({ gatewayUrl, network });

const openai = new OpenAI({
  baseURL: \`\${gatewayUrl}/v1\`,
  apiKey: "not-needed",
  fetch: inferenx.createMeteredFetch({
    channelId,
    commitmentKeypair: Keypair.fromSecret(commitmentSecret),
  }),
});

const answer = await openai.chat.completions.create({
  model: "${model}",
  messages: [{ role: "user", content: "${QUESTION}" }],
});
console.log(answer.choices[0].message.content);`;

const PY_AGENT = (model: string) => `import os

import httpx
from openai import OpenAI
from inferenx import InferenxTransport, decode_agent_token

token = os.environ["INFERENX_AGENT_TOKEN"]

client = OpenAI(
    base_url=decode_agent_token(token)["gateway_url"] + "/v1",
    api_key="not-needed",
    http_client=httpx.Client(transport=InferenxTransport.from_agent_token(token)),
)

answer = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "${QUESTION}"}],
)
print(answer.choices[0].message.content)`;

const WORKFLOW = (model: string) => `name: Inferenx review
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: deyoungjohn/inferenx/.github/actions/inferenx-run@v0.1.22
        with:
          agent-token: \${{ secrets.INFERENX_AGENT_TOKEN }}
          mode: pr-review
          model: ${model}
          max-cost-usd: "0.05"
          post-pr-comment: "true"`;

export function buildSnippets(method: MethodId, ctx: SetupContext, mcpClient: McpClient = "claude"): Snippet[] {
  const { token, channelId, secret, secrets } = credentials(ctx);
  const model = CHAT_MODELS[ctx.network];
  const withChannel = (title: string, text: string, code: string): Snippet => ({ title, text, code, secrets, needsChannel: true });
  const plain = (title: string, text: string, code: string): Snippet => ({ title, text, code, secrets: [], needsChannel: false });
  /** A key inside a command stays in the shell's history. So the key is copied alone and pasted into a hidden prompt. */
  const readKey = (what: string, value: string, name: string): Snippet[] => [
    withChannel(`Your ${what}`, `Copy the ${what}. Whoever has it can spend this channel, so do not share it.`, value),
    plain(
      "Terminal",
      `Run this, paste the ${what} and press Enter. You will not see it, and it stays out of your shell's history. In PowerShell, run $env:${name} = Read-Host instead.`,
      `read -rs ${name} && export ${name}`,
    ),
  ];
  const readToken = readKey("agent token", token, "INFERENX_AGENT_TOKEN");
  const importToken = [
    ...readToken,
    plain("Terminal", "Give the command line your channel. You only do this once.", "npx -y @inferenx/cli import-token"),
  ];

  switch (method) {
    case "mcp": {
      const env: Array<[string, string]> = [
        ["CHAIN_NETWORK", ctx.network],
        ["INFERENX_CHANNEL_ID", channelId],
        ["INFERENX_COMMITMENT_SECRET", mcpClient === "json" ? secret : '"$INFERENX_COMMITMENT_SECRET"'],
      ];
      const hosted = `https://${ctx.network === "mainnet" ? "" : "testnet-"}api.inferenx.incepture.dev`;
      if (ctx.gatewayUrl !== hosted) env.push(["INFERENX_GATEWAY_URL", ctx.gatewayUrl]);
      const ask = plain(
        mcpClient === "json" ? "Prompt" : "Prompt for your agent",
        "Restart the agent so that it loads the new tools, then ask it:",
        "Use inferenx_chat to explain payment channels in one sentence. Then show me what it cost with inferenx_channel_status.",
      );
      if (mcpClient === "json") {
        return [
          withChannel(
            "mcp.json",
            "Add this to your MCP settings. For Cursor that is ~/.cursor/mcp.json.",
            JSON.stringify(
              { mcpServers: { inferenx: { command: "npx", args: ["-y", "@inferenx/mcp-server"], env: Object.fromEntries(env) } } },
              null,
              2,
            ),
          ),
          ask,
        ];
      }
      const flags = env.map(([key, value]) => `  --env ${key}=${value} \\`).join("\n");
      return [
        ...readKey("channel key", secret, "INFERENX_COMMITMENT_SECRET"),
        withChannel(
          "Terminal",
          "In the same terminal, add the Inferenx tools. Payments are signed on your computer.",
          mcpClient === "claude"
            ? `claude mcp add \\\n${flags}\n  --transport stdio inferenx -- npx -y @inferenx/mcp-server`
            : `codex mcp add inferenx \\\n${flags}\n  -- npx -y @inferenx/mcp-server`,
        ),
        ask,
      ];
    }
    case "cli":
      return [...importToken, plain("Terminal", "Ask something. The answer is paid for as it streams.", `npx -y @inferenx/cli chat "${QUESTION}"`)];
    case "agent":
      return [
        ...readToken,
        plain(
          "Terminal",
          "In the same terminal, go to a project folder and run this. The agent reads files there, and writes only the report.",
          `npx -y @inferenx/cli agent run "Summarize this project and list its three biggest risks" \\\n  --workspace . --out report.md`,
        ),
      ];
    case "proxy":
      return [
        ...importToken,
        plain("Terminal", "Start the proxy and leave it running. It signs the payments for your app, and prints a new key for it.", "npx -y @inferenx/cli proxy --port 4020"),
        plain(
          "App settings",
          "In your app, choose an OpenAI-compatible provider and enter:",
          `Base URL:  http://127.0.0.1:4020/v1\nAPI key:   the OPENAI_API_KEY that the proxy prints\nModel:     ${model}`,
        ),
        plain(
          "Terminal",
          "Or try it first from a second terminal. Run the two export lines that the proxy prints, then:",
          `curl http://127.0.0.1:4020/v1/chat/completions \\\n  -H "Authorization: Bearer $OPENAI_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${model}","messages":[{"role":"user","content":"${QUESTION}"}]}'`,
        ),
      ];
    case "typescript":
      return [
        plain("Terminal", "Install the packages in a new folder.", "npm init -y\nnpm install @inferenx/sdk-client @inferenx/shared @stellar/stellar-sdk openai"),
        plain("agent.mjs", "Save this as agent.mjs. It is the OpenAI SDK with one extra option, fetch.", TS_AGENT(model)),
        ...readToken,
        plain("Terminal", "Run it in the same terminal.", "node agent.mjs"),
      ];
    case "python":
      return [
        plain("Terminal", "Install the package.", 'python3 -m venv .venv\nsource .venv/bin/activate\npip install "inferenx[openai]"'),
        plain("agent.py", "Save this as agent.py. It is the OpenAI SDK with its own HTTP client.", PY_AGENT(model)),
        ...readToken,
        plain("Terminal", "Run it in the same terminal.", "python agent.py"),
      ];
    case "action":
      return [
        readToken[0]!,
        plain("Terminal", "In your repository, save the channel as a secret. The command asks for it: paste the token.", "gh secret set INFERENX_AGENT_TOKEN"),
        plain(".github/workflows/inferenx-review.yml", "Add this workflow, commit it, and open a pull request.", WORKFLOW(model)),
      ];
  }
}

/** What the prompt asks the coding agent to build, after it has a channel. */
const GOALS: Record<MethodId, (model: string) => string> = {
  mcp: () => `Add the Inferenx MCP server to yourself, using your own way of adding MCP servers:
   - command: npx -y @inferenx/mcp-server
   - environment: CHAIN_NETWORK, INFERENX_CHANNEL_ID and INFERENX_COMMITMENT_SECRET, with the values from the session file that the CLI printed. Copy them with a script, so that the secret never appears in this conversation.
   Then ask me to restart you. After the restart, call inferenx_chat with a one-sentence question.`,
  cli: () => `Ask a question: npx -y @inferenx/cli chat "${QUESTION}"`,
  agent: () => `Run the ready-made agent in this folder. Export the channel first, without printing it:
   INFERENX_AGENT_TOKEN="$(npx -y @inferenx/cli export-token)" npx -y @inferenx/cli agent run "Summarize this project and list its three biggest risks" --workspace . --out report.md
   Then show me report.md.`,
  proxy: (model) => `Start the local proxy in the background: npx -y @inferenx/cli proxy --port 4020
   It prints an API key of its own.
   Ask me which app I want to connect. Configure it as an OpenAI-compatible provider with base URL http://127.0.0.1:4020/v1, that API key and model ${model}. Test it with one request.`,
  typescript: (model) => `Install @inferenx/sdk-client, @inferenx/shared, @stellar/stellar-sdk and openai. Create agent.mjs with exactly this code:

${TS_AGENT(model)}

   Run it with the channel in the environment, without printing it:
   INFERENX_AGENT_TOKEN="$(npx -y @inferenx/cli export-token)" node agent.mjs`,
  python: (model) => `In a virtual environment, install the package: pip install "inferenx[openai]". Create agent.py with exactly this code:

${PY_AGENT(model)}

   Run it with the channel in the environment, without printing it:
   INFERENX_AGENT_TOKEN="$(npx -y @inferenx/cli export-token)" python agent.py`,
  action: (model) => `Save the channel as a secret of this GitHub repository, without printing it:
   npx -y @inferenx/cli export-token | gh secret set INFERENX_AGENT_TOKEN
   Create .github/workflows/inferenx-review.yml with exactly this content, and open a pull request with it:

${WORKFLOW(model)}`,
};

/**
 * A prompt for a coding agent. It never contains a key: on Testnet the agent opens a free channel of
 * its own, and on Mainnet the person has already given the CLI their channel.
 */
export function buildPrompt(method: MethodId, network: NetworkMode): string {
  const channel =
    network === "testnet"
      ? `Open a free channel on Stellar Testnet: npx -y @inferenx/cli open --faucet --network testnet
   It creates its own test account, so no key or money of mine is needed.`
      : `Use my Mainnet channel, which I have already given to the CLI. Check it with: npx -y @inferenx/cli status --network mainnet
   If there is no channel, stop and tell me to follow the steps under "Do it myself", Terminal, on https://inferenx.incepture.dev/app/start. Never ask me for a key.`;
  const free =
    network === "testnet"
      ? "Testnet accepts only models whose IDs end in :free. If one is busy, wait a minute or pick another from: npx -y @inferenx/cli models"
      : "This spends real money. Do not make more requests than the steps need.";
  return `Set up my first agent on Inferenx, which sells AI inference per token over Stellar payment channels. There is no account and no API key. You need Node.js 22.12 or later.

1. ${channel}
2. ${GOALS[method](CHAT_MODELS[network])}
3. Tell me the channel ID, the answer you got, and what it cost (npx -y @inferenx/cli status).

Rules:
- Never print, commit or repeat a secret key (S...) or an agent token (ifx_tok_v1...).
- ${free}
- Do not close the channel. I will do that with: npx -y @inferenx/cli close
- Docs, if you need them: https://inferenx.incepture.dev/docs`;
}

/** Hides secrets on screen. The copy button still copies the real text. */
export function maskSecrets(code: string, secrets: string[]): string {
  return secrets.reduce((text, secret) => text.split(secret).join(`${secret.slice(0, secret.startsWith("ifx") ? 14 : 4)}••••••••`), code);
}
