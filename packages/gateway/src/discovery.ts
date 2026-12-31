import { randomUUID } from "node:crypto";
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

  const assetLines = config.assets
    .filter((a) => a.enabled && a.allowlisted)
    .map((a) => `- \`${a.code}\` (${a.name}): SAC \`${a.contractId}\` (${a.decimals} decimals)`)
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
    "## Accepted SEP-41 Assets",
    assetLines || "- Default network asset",
    "",
    "## Discovery & Protocol Endpoints",
    `- \`GET ${origin}/health\` — Service status, network, factory contract, deposit cap`,
    `- \`GET ${origin}/llms.txt\` — This machine-readable agent guide`,
    `- \`GET ${origin}/.well-known/agent.json\` — A2A Agent Card (v0.3.0) for autonomous discovery`,
    `- \`GET ${origin}/.well-known/agent-card.json\` — Canonical A2A v0.3 Agent Card alias`,
    `- \`GET ${origin}/.well-known/mpp.json\` — Machine-readable MPP payment & asset manifest`,
    `- \`POST ${origin}/a2a\` — A2A JSON-RPC 2.0 endpoint (\`message/send\`, \`tasks/send\`) for live model/pricing/channel discovery`,
    `- \`POST ${origin}/mcp\` — Hosted MCP 2025-03-26 Streamable HTTP server (connect any MCP agent with zero repo cloning)`,
    `- \`GET ${origin}/v1/models\` — Full dynamic model catalog with exact 7-decimal unit pricing`,
    `- \`GET ${origin}/v1/assets\` — Allowlisted SEP-41 stablecoins & assets`,
    `- \`POST ${origin}/v1/channels/sponsor-open\` — Native Stellar Fee-Bump sponsorship for \`Factory::open\` (zero spendable XLM needed)`,
    `- \`POST ${origin}/v1/channels/register\` — Register an on-chain \`one-way-channel\` with the gateway`,
    `- \`GET ${origin}/v1/channels/:id\` — Combined on-chain + off-chain channel state`,
    `- \`POST ${origin}/v1/channels/:id/commit\` — Submit monotonic cumulative ed25519 commitment (Mode A / Mode B)`,
    `- \`POST ${origin}/v1/chat/completions\` — OpenAI-compatible streaming & non-streaming inference (text + multimodal vision/audio/video inputs)`,
    `- \`GET ${origin}/v1/images/models\` — Multimodal image generation catalog with per-image SEP-41 unit pricing`,
    `- \`POST ${origin}/v1/images/generations\` — Pay-per-image generation metered over the same Stellar MPP payment channel`,
    `- \`POST ${origin}/v1/channels/:id/settle\` — Incremental on-chain \`settle()\` keeping channel OPEN`,
    `- \`POST ${origin}/v1/channels/:id/close\` — Cooperative \`close()\` settling final delta + refunding remainder`,
    `- \`GET ${origin}/v1/stats\` — Public transparency metrics & recent Stellar Expert tx links (pass \`?from=G...\` for account scope)`,
    "",
    "## Mode A Streaming Quickstart",
    "1. Call `Factory::open(salt, token, from, commitment_key, to, amount, refund_waiting_period)` on Stellar.",
    "2. Register the deployed channel via `POST /v1/channels/register`.",
    "3. Call `POST /v1/chat/completions` with `X-Inferenx-Channel-Id: <C...>` and `X-MPP-Mode: stream-checkpoint`.",
    "4. On HTTP `402` or mid-stream `event: mpp_checkpoint`, sign `Channel::prepare_commitment(requiredCumulativeUnits)` off-chain and POST to `/v1/channels/:id/commit`. Sign no more than asked: in a dispute, the gateway takes the smallest signed total that covers the bill, so a large prepayment can be lost.",
    "5. Verify the final `event: mpp_receipt` ed25519 signature; unused micro-buffers roll forward automatically.",
    "",
    "## Limiting what a request may cost",
    "- Send `max_cost_units` (a string, in the channel asset's base units) in the body of a chat or image request. There is no limit when it is omitted.",
    "- An answer that reaches the limit stops early with `finish_reason: \"cost_limit\"`. The same chunk or response carries `inferenx_cost_limit`, with a message and the options for going on. This is not an error.",
    "- If the limit cannot cover the prompt and a short answer, or an image's price, the request is refused with HTTP 400 `COST_LIMIT_TOO_LOW` and nothing is billed.",
    "",
    "## Featured Models (see GET /v1/models for full catalog)",
    modelLines,
    "",
  ].join("\n");
}

/**
 * Generates an A2A v0.3-compatible Agent Card at `/.well-known/agent.json`
 * and `/.well-known/agent-card.json`.
 */
export function buildAgentCard(
  config: GatewayConfig,
  models: InternalModelConfig[],
  baseUrl: string,
): Record<string, unknown> {
  const origin = baseUrl.replace(/\/+$/, "");
  const acceptedAssets = config.assets
    .filter((a) => a.enabled && a.allowlisted)
    .map((a) => ({
      code: a.code,
      name: a.name,
      contractId: a.contractId,
      issuer: a.issuer,
      decimals: a.decimals,
    }));

  return {
    protocolVersion: "0.3.0",
    name: "Inferenx",
    description:
      "Pay-per-token AI inference gateway over Stellar MPP one-way payment channels (Soroban). Stream LLM tokens across 450+ models with off-chain ed25519 checkpoints, multi-stablecoin SEP-41 settlement, and zero per-token gas fees.",
    url: `${origin}/a2a`,
    preferredTransport: "JSONRPC",
    version: "0.2.0",
    documentationUrl: `${origin}/llms.txt`,
    a2aEndpoint: `${origin}/a2a`,
    mcpEndpoint: `${origin}/mcp`,
    provider: {
      organization: "Inferenx",
      url: "https://inferenx.incepture.dev",
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    securitySchemes: {
      mppStellarChannel: {
        type: "http",
        scheme: "Payment",
        description:
          "Stellar Soroban MPP one-way payment channel (`@stellar/mpp/channel`) with monotonic ed25519 commitments.",
      },
    },
    security: [{ mppStellarChannel: [] }],
    authentication: {
      schemes: ["MPP-Stellar-Channel", "MPP-Stellar-Charge"],
      credentials: null,
    },
    payment: {
      protocol: "MPP",
      spec: "https://mpp.dev",
      network: `stellar:${config.network}`,
      rpcUrl: config.rpcUrl,
      channelFactoryContract: config.channelFactoryContract,
      defaultAssetContract: config.defaultAssetContract,
      acceptedAssets,
      recipient: config.gatewayRecipientPublicKey,
      maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
      modes: ["stream-checkpoint", "turn-based"],
      experimentalUnauditedContract: true,
    },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/event-stream", "application/json"],
    skills: [
      {
        id: "model-catalog",
        name: "Model Catalog & Pricing Discovery",
        description:
          "Search the live model list, context windows, and exact 7-decimal SEP-41 per-million-token pricing without requiring a payment channel.",
        tags: ["models", "pricing", "discovery", "openrouter", "stellar"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["application/json", "text/plain"],
        examples: [
          "List available models and their USDC per-million-token pricing",
          "Which stablecoins does Inferenx accept on Stellar Mainnet?",
        ],
      },
      {
        id: "pay-per-token-chat",
        name: "Pay-Per-Token LLM Inference",
        description:
          "OpenAI-compatible /v1/chat/completions metered in 7-decimal Stellar SEP-41 units with mid-stream mpp_checkpoint signing and ed25519 mpp_receipt verification.",
        tags: ["llm", "inference", "stellar", "mpp", "payment-channels", "sse"],
        inputModes: ["application/json", "text/plain"],
        outputModes: ["text/event-stream", "application/json"],
        examples: [
          "Stream a completion from openai/gpt-4o-mini paying exact units per token via a Stellar MPP channel",
        ],
      },
      {
        id: "multimodal-image-generation",
        name: "Pay-Per-Image Generation & Multimodal Inference",
        description:
          "Generate images via POST /v1/images/generations (Recraft V4.1 Flash V2 from $0.007/image on Mainnet, free deterministic canvas on Testnet) and send vision/audio/video inputs to /v1/chat/completions over the same Stellar MPP channel.",
        tags: ["images", "multimodal", "vision", "stellar", "mpp", "openrouter"],
        inputModes: ["application/json", "text/plain"],
        outputModes: ["application/json", "image/png"],
        examples: [
          "Generate an image with recraft/recraft-v4.1-flash-v2 paying exact SEP-41 units over a Stellar MPP channel",
        ],
      },
      {
        id: "channel-lifecycle",
        name: "Stellar Payment Channel Management",
        description:
          "Register, inspect, commit, incrementally settle, and cooperatively close one-way-channel contracts on Stellar Soroban, with unilateral close_start() + refund() exit protection.",
        tags: ["stellar", "soroban", "one-way-channel", "settlement", "non-custodial"],
        inputModes: ["application/json"],
        outputModes: ["application/json"],
        examples: [
          "How do I open and register a PYUSD or USDC payment channel on Stellar Mainnet?",
        ],
      },
    ],
    modelsCount: models.length,
    endpoints: {
      health: `${origin}/health`,
      llmsTxt: `${origin}/llms.txt`,
      agentCard: `${origin}/.well-known/agent-card.json`,
      mppDiscovery: `${origin}/.well-known/mpp.json`,
      a2a: `${origin}/a2a`,
      mcp: `${origin}/mcp`,
      models: `${origin}/v1/models`,
      assets: `${origin}/v1/assets`,
      chatCompletions: `${origin}/v1/chat/completions`,
      imageModels: `${origin}/v1/images/models`,
      imageGenerations: `${origin}/v1/images/generations`,
      sponsorOpenChannel: `${origin}/v1/channels/sponsor-open`,
      registerChannel: `${origin}/v1/channels/register`,
      stats: `${origin}/v1/stats`,
      explorer: "https://inferenx.incepture.dev/explorer",
    },
  };
}

/**
 * Machine-readable MPP discovery manifest at `/.well-known/mpp.json`.
 */
export function buildMppDiscovery(
  config: GatewayConfig,
  models: InternalModelConfig[],
  baseUrl: string,
): Record<string, unknown> {
  const origin = baseUrl.replace(/\/+$/, "");
  return {
    protocol: "MPP",
    version: "1.0",
    scheme: "MPP-Stellar-Channel",
    network: `stellar:${config.network}`,
    rpcUrl: config.rpcUrl,
    channelFactoryContract: config.channelFactoryContract,
    recipient: config.gatewayRecipientPublicKey,
    maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
    acceptedAssets: config.assets
      .filter((a) => a.enabled && a.allowlisted)
      .map((a) => ({
        code: a.code,
        name: a.name,
        contractId: a.contractId,
        issuer: a.issuer,
        decimals: a.decimals,
      })),
    resources: [
      {
        path: "/v1/chat/completions",
        url: `${origin}/v1/chat/completions`,
        method: "POST",
        metering: "per-token-streaming",
        modes: ["stream-checkpoint", "turn-based"],
        modelsCount: models.length,
        catalogUrl: `${origin}/v1/models`,
      },
      {
        path: "/v1/images/generations",
        url: `${origin}/v1/images/generations`,
        method: "POST",
        metering: "per-image-unit-settlement",
        modes: ["turn-based"],
        catalogUrl: `${origin}/v1/images/models`,
      },
    ],
    discovery: {
      llmsTxt: `${origin}/llms.txt`,
      agentCard: `${origin}/.well-known/agent-card.json`,
      a2a: `${origin}/a2a`,
      mcp: `${origin}/mcp`,
      stats: `${origin}/v1/stats`,
      explorer: "https://inferenx.incepture.dev/explorer",
    },
  };
}

interface A2aRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: {
    id?: string;
    message?: {
      contextId?: string;
      role?: string;
      parts?: Array<{ kind?: string; type?: string; text?: string }>;
    };
  };
}

/**
 * Lightweight A2A JSON-RPC 2.0 handler for `POST /a2a` (`message/send`, `tasks/send`,
 * `agent/authenticatedExtendedCard`) enabling autonomous agents to query live models,
 * SEP-41 stablecoin support, and Stellar MPP channel onboarding instructions.
 */
export function handleA2aRpc(
  body: unknown,
  config: GatewayConfig,
  models: InternalModelConfig[],
  baseUrl: string,
): { status: number; payload: Record<string, unknown> } {
  if (!body || typeof body !== "object") {
    return {
      status: 400,
      payload: {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC request" },
      },
    };
  }

  const req = body as A2aRpcRequest;
  const id = req.id ?? null;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return {
      status: 400,
      payload: {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Expected jsonrpc '2.0' and method" },
      },
    };
  }

  if (req.method === "agent/authenticatedExtendedCard") {
    return {
      status: 200,
      payload: {
        jsonrpc: "2.0",
        id,
        result: buildAgentCard(config, models, baseUrl),
      },
    };
  }

  if (req.method !== "message/send" && req.method !== "tasks/send") {
    return {
      status: 200,
      payload: {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: `Method '${req.method}' not supported. Supported methods: message/send, tasks/send, agent/authenticatedExtendedCard.`,
        },
      },
    };
  }

  const sent = req.params?.message?.parts;
  const parts = Array.isArray(sent) ? sent : [];
  const queryText = parts
    .map((p) => (typeof p?.text === "string" ? p.text : ""))
    .join(" ")
    .trim();
  const q = queryText.toLowerCase();

  const origin = baseUrl.replace(/\/+$/, "");
  const enabledAssets = config.assets.filter((a) => a.enabled && a.allowlisted);
  const serializedModels = models.map(serializeModelPricing);
  const matchingModels = q
    ? serializedModels
        .filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            m.provider.toLowerCase().includes(q) ||
            q.split(/\s+/).some((tok) => tok.length >= 3 && m.id.toLowerCase().includes(tok)),
        )
        .slice(0, 8)
    : serializedModels.slice(0, 8);
  const featured = matchingModels.length > 0 ? matchingModels : serializedModels.slice(0, 8);

  const summaryLines = [
    `Inferenx Gateway (${config.network}) — ${models.length} models metered per token over Stellar Soroban MPP one-way payment channels.`,
    `Factory: ${config.channelFactoryContract || "unset"} | Recipient: ${config.gatewayRecipientPublicKey || "unset"}`,
    `Accepted SEP-41 assets: ${enabledAssets.map((a) => a.code).join(", ") || "USDC"}`,
    `Models (${featured.length} shown): ${featured
      .map((m) => `${m.id} ($${m.inputPriceUsdPer1M}/$${m.outputPriceUsdPer1M} per 1M)`)
      .join("; ")}`,
    `To stream paid inference: open a channel on ${config.channelFactoryContract}, register via POST ${origin}/v1/channels/register, and call POST ${origin}/v1/chat/completions or connect MCP at ${origin}/mcp.`,
  ];

  const taskId = req.params?.id || `a2a_${randomUUID()}`;
  return {
    status: 200,
    payload: {
      jsonrpc: "2.0",
      id,
      result: {
        id: taskId,
        contextId: req.params?.message?.contextId || randomUUID(),
        kind: "task",
        status: {
          state: "completed",
          timestamp: new Date().toISOString(),
        },
        artifacts: [
          {
            artifactId: `${taskId}-catalog`,
            name: "inferenx-discovery",
            parts: [
              { kind: "text", text: summaryLines.join("\n") },
              {
                kind: "data",
                data: {
                  network: `stellar:${config.network}`,
                  channelFactoryContract: config.channelFactoryContract,
                  recipient: config.gatewayRecipientPublicKey,
                  acceptedAssets: enabledAssets.map((a) => ({
                    code: a.code,
                    contractId: a.contractId,
                    decimals: a.decimals,
                  })),
                  models: featured,
                  endpoints: {
                    chatCompletions: `${origin}/v1/chat/completions`,
                    sponsorOpenChannel: `${origin}/v1/channels/sponsor-open`,
                    registerChannel: `${origin}/v1/channels/register`,
                    mcp: `${origin}/mcp`,
                    mppDiscovery: `${origin}/.well-known/mpp.json`,
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };
}
