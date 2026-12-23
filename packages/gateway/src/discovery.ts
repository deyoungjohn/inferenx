import type { GatewayConfig } from "./config.js";
import type { InternalModelConfig } from "./models.js";
import { serializeModelPricing } from "./models.js";

/**
 * Generates machine-readable `/llms.txt` documentation so autonomous AI agents
 * can discover Inferenx endpoints, pricing, Stellar MPP channel contracts, and Mode A SSE metering.
 */
export function renderLlmsTxt(
  config: GatewayConfig,
  models: InternalModelConfig[],
  baseUrl: string,
): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const topModels = models.slice(0, 10).map(serializeModelPricing);
  const modelLines = topModels
    .map(
      (m) =>
        `- \`${m.id}\`: $${m.inputPriceUsdPer1M}/1M input (${m.inputPriceUnitsPer1M} units), $${m.outputPriceUsdPer1M}/1M output (${m.outputPriceUnitsPer1M} units), context ${m.contextWindow}`,
    )
    .join("\n");

  return [
    "# Inferenx — Pay-Per-Token AI Inference over Stellar MPP Channels",
    "",
    "> OpenAI-compatible AI inference gateway metered per-token over Stellar Soroban `one-way-channel` payment channels (`@stellar/mpp/channel`). Zero API keys, zero subscriptions, zero per-token on-chain gas fees.",
    "",
    "## Network & Contracts",
    `- Network: \`${config.network}\``,
    `- Soroban RPC: \`${config.rpcUrl}\``,
    `- Channel Factory Contract: \`${config.channelFactoryContract || "unset"}\``,
    `- Default Asset SAC: \`${config.defaultAssetContract || "unset"}\``,
    `- Gateway Recipient: \`${config.gatewayRecipientPublicKey || "unset"}\``,
    `- Max Channel Deposit Cap (units): \`${config.maxChannelDepositUnits.toString()}\``,
    "- Experimental Notice: Stellar's `one-way-channel` is experimental and unaudited (see https://mpp.dev/payment-methods). Funders retain unilateral `close_start()` + `refund()` protection.",
    "",
    "## Endpoints",
    `- \`GET ${origin}/health\` — Service status, network, factory contract, deposit cap`,
    `- \`GET ${origin}/llms.txt\` — This machine-readable agent guide`,
    `- \`GET ${origin}/.well-known/agent.json\` — A2A Agent Card for autonomous discovery`,
    `- \`POST ${origin}/mcp\` — Hosted MCP 2025-03-26 Streamable HTTP server (connect any MCP agent with zero repo cloning)`,
    `- \`GET ${origin}/v1/models\` — Full dynamic model catalog with exact 7-decimal unit pricing`,
    `- \`GET ${origin}/v1/assets\` — Allowlisted SEP-41 stablecoins & assets`,
    `- \`POST ${origin}/v1/channels/register\` — Register an on-chain \`one-way-channel\` with the gateway`,
    `- \`GET ${origin}/v1/channels/:id\` — Combined on-chain + off-chain channel state`,
    `- \`POST ${origin}/v1/channels/:id/commit\` — Submit monotonic cumulative ed25519 commitment (Mode A / Mode B)`,
    `- \`POST ${origin}/v1/chat/completions\` — OpenAI-compatible streaming & non-streaming inference`,
    `- \`POST ${origin}/v1/channels/:id/settle\` — Incremental on-chain \`settle()\` keeping channel OPEN`,
    `- \`POST ${origin}/v1/channels/:id/close\` — Cooperative \`close()\` settling final delta + refunding remainder`,
    `- \`GET ${origin}/v1/stats\` — Public transparency dashboard metrics & recent Stellar Expert tx links`,
    "",
    "## Mode A Streaming Quickstart",
    "1. Call `Factory::open(salt, token, from, commitment_key, to, amount, refund_waiting_period)` on Stellar.",
    "2. Register the deployed channel via `POST /v1/channels/register`.",
    "3. Call `POST /v1/chat/completions` with `X-Inferenx-Channel-Id: <C...>` and `X-MPP-Mode: stream-checkpoint`.",
    "4. On HTTP `402` or mid-stream `event: mpp_checkpoint`, sign `Channel::prepare_commitment(requiredCumulativeUnits)` off-chain and POST to `/v1/channels/:id/commit`.",
    "5. Verify the final `event: mpp_receipt` ed25519 signature; unused micro-buffers roll forward automatically.",
    "",
    "## Featured Models (see GET /v1/models for full catalog)",
    modelLines,
    "",
  ].join("\n");
}

/**
 * Generates an A2A-compatible Agent Card at `/.well-known/agent.json`.
 */
export function buildAgentCard(
  config: GatewayConfig,
  models: InternalModelConfig[],
  baseUrl: string,
): Record<string, unknown> {
  const origin = baseUrl.replace(/\/+$/, "");
  return {
    name: "Inferenx",
    description:
      "Pay-per-token AI inference gateway over Stellar MPP one-way payment channels (Soroban). Stream LLM tokens with off-chain ed25519 checkpoints and zero per-token gas fees.",
    url: origin,
    version: "0.1.0",
    documentationUrl: `${origin}/llms.txt`,
    mcpEndpoint: `${origin}/mcp`,
    provider: {
      organization: "Inferenx",
      url: "https://github.com/deyoungjohn/inferenx",
    },
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    authentication: {
      schemes: ["MPP-Stellar-Channel", "MPP-Stellar-Charge"],
      credentials: null,
    },
    payment: {
      protocol: "MPP",
      network: `stellar:${config.network}`,
      rpcUrl: config.rpcUrl,
      channelFactoryContract: config.channelFactoryContract,
      defaultAssetContract: config.defaultAssetContract,
      recipient: config.gatewayRecipientPublicKey,
      maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
      modes: ["stream-checkpoint", "turn-based"],
      experimentalUnauditedContract: true,
    },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/event-stream", "application/json"],
    skills: [
      {
        id: "pay-per-token-chat",
        name: "Pay-Per-Token LLM Inference",
        description:
          "OpenAI-compatible /v1/chat/completions metered in 7-decimal Stellar SEP-41 units with mid-stream mpp_checkpoint signing and ed25519 mpp_receipt verification.",
        tags: ["llm", "inference", "stellar", "mpp", "payment-channels", "sse"],
        examples: [
          "Stream a completion from openai/gpt-4o-mini paying exact units per token via Stellar MPP channel",
        ],
      },
      {
        id: "channel-lifecycle",
        name: "Stellar Payment Channel Management",
        description:
          "Register, inspect, commit, incrementally settle, and cooperatively close one-way-channel contracts on Stellar Soroban.",
        tags: ["stellar", "soroban", "one-way-channel", "settlement"],
      },
    ],
    modelsCount: models.length,
    endpoints: {
      health: `${origin}/health`,
      llmsTxt: `${origin}/llms.txt`,
      models: `${origin}/v1/models`,
      assets: `${origin}/v1/assets`,
      chatCompletions: `${origin}/v1/chat/completions`,
      registerChannel: `${origin}/v1/channels/register`,
      stats: `${origin}/v1/stats`,
    },
  };
}
