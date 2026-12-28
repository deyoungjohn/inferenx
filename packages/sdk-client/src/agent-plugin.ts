import {
  DEFAULT_CHAT_MODELS,
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  formatCostLimitNotice,
  parseDecimalToUnits,
  type L1Network,
} from "@inferenx/shared";
import { Keypair } from "@stellar/stellar-sdk";
import { InferenxClient, type InferenxClientOptions } from "./client.js";

export interface InferenxAgentPluginConfig {
  /** Inferenx gateway URL (defaults to Mainnet `https://api.inferenx.incepture.dev`). */
  gatewayUrl?: string;
  /** Stellar network (`mainnet` | `testnet`). Defaults to `mainnet`. */
  network?: L1Network;
  /** Optional pre-opened channel ID (`C...`). Can also be opened dynamically via `INFERENX_OPEN_CHANNEL`. */
  channelId?: string;
  /** Optional Stellar funder secret (`S...`) for opening, topping up, or disputing channels. */
  funderSecret?: string;
  /** Optional scoped commitment secret (`S...`) for signing inference checkpoints. */
  commitmentSecret?: string;
  /** Default model for `INFERENX_CHAT` (defaults to a free model on Testnet and `openai/gpt-4o-mini` on Mainnet). */
  defaultModel?: string;
  /** Default image model for `INFERENX_GENERATE_IMAGE`. */
  defaultImageModel?: string;
  /** Use native Stellar Fee-Bumped `Factory::open` (0 XLM gas) when opening channels. */
  sponsoredOpenByDefault?: boolean;
  /** Hard ceiling on LLM-initiated channel deposits in 7-decimal units (default 50_000_000n = $5.00). */
  maxDepositUnits?: bigint;
  /** Maximum number of channels an LLM may open in a single plugin session (default 1). */
  maxChannelsPerSession?: number;
  /** Optional allowlist of trusted ChannelFactory contract IDs (C...). */
  allowedFactoryContracts?: string[];
  /** Optional pinned gateway public key (G...) for Ed25519 receipt verification. */
  expectedGatewayPublicKey?: string;
  /** Per-request spend cap in 7-decimal units. */
  maxCostUnitsPerRequest?: bigint;
  /** Per-checkpoint spend delta cap in 7-decimal units. */
  maxDeltaUnitsPerCheckpoint?: bigint;
  /** Optional pre-configured InferenxClient (useful for testing or custom RPCs). */
  client?: InferenxClient;
  clientOptions?: Omit<InferenxClientOptions, "gatewayUrl" | "network">;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/**
 * ElizaOS-compatible Action shape (also directly adaptable to Daydreams,
 * Stellar Agent Kit, Mastra, and LangChain JS DynamicStructuredTool).
 */
export interface ElizaCompatibleAction {
  name: string;
  similes: string[];
  description: string;
  /** ElizaOS passes the runtime and message; other callers pass nothing. */
  validate: (...args: any[]) => Promise<boolean>;
  handler: ElizaCompatibleHandler;
}

export interface ElizaActionResult {
  success: boolean;
  text: string;
  data?: Record<string, unknown>;
}

/** Called by ElizaOS as `(runtime, message, state, options, callback)`, or directly with params. */
export interface ElizaCompatibleHandler {
  (params: Record<string, unknown>): Promise<ElizaActionResult>;
  (
    runtime: any,
    message: any,
    state?: any,
    options?: any,
    callback?: any,
    responses?: any,
  ): Promise<ElizaActionResult>;
}

/**
 * Reads a tool's arguments from an ElizaOS call. Only the tool's own parameters are taken, from
 * the action options first and then the message; a missing `prompt` is what the user wrote.
 */
function elizaArguments(
  tool: AgentToolDefinition,
  message: { content?: Record<string, unknown> },
  options: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const content = message.content ?? {};
  const names = Object.keys((tool.parameters.properties ?? {}) as Record<string, unknown>);
  const args: Record<string, unknown> = {};
  for (const source of [
    content,
    content.params,
    options,
    options?.params,
    options?.parameters,
  ] as Array<Record<string, unknown> | undefined>) {
    for (const name of names) {
      if (source && typeof source === "object" && source[name] != null) args[name] = source[name];
    }
  }
  if (names.includes("prompt") && !args.prompt) args.prompt = content.text;
  return args;
}

export interface InferenxElizaPlugin {
  name: string;
  description: string;
  actions: ElizaCompatibleAction[];
  tools: AgentToolDefinition[];
}

/**
 * Creates framework-agnostic tool definitions + ElizaOS-compatible actions
 * that let Web3-native AI agents (ElizaOS, Daydreams, Rig, Stellar Agent Kit)
 * fund and consume 340+ LLM & image models directly from their Stellar wallet.
 */
export function createInferenxAgentPlugin(
  config: InferenxAgentPluginConfig = {},
): InferenxElizaPlugin {
  const gatewayUrl = (config.gatewayUrl ?? "https://api.inferenx.incepture.dev").replace(/\/+$/, "");
  const network: L1Network = config.network ?? "mainnet";
  const client =
    config.client ??
    new InferenxClient({
      gatewayUrl,
      network,
      ...config.clientOptions,
    });

  const maxDepositUnits = config.maxDepositUnits ?? 50_000_000n;
  const maxChannelsPerSession = config.maxChannelsPerSession ?? 1;
  const defaultFactory =
    network === "mainnet"
      ? "CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO"
      : "CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN";
  const allowedFactories = new Set(
    (config.allowedFactoryContracts ?? [defaultFactory])
      .map((c) => c.trim())
      .filter((c) => c.length > 0),
  );
  let channelsOpenedInSession = 0;
  let activeChannelId = config.channelId ?? "";
  let activeCommitmentSecret = config.commitmentSecret ?? "";
  const funderSecret = config.funderSecret ?? "";
  const defaultModel = config.defaultModel ?? DEFAULT_CHAT_MODELS[network];
  const defaultImageModel =
    config.defaultImageModel ??
    (network === "mainnet" ? "recraft/recraft-v4.1-flash-v2" : "inferenx/pixel-canvas:free");

  const openChannelTool: AgentToolDefinition = {
    name: "INFERENX_OPEN_CHANNEL",
    description:
      "Open a hard-capped Stellar Soroban MPP payment channel for pay-per-token AI inference (supports zero-XLM-gas fee-bumped open on Mainnet).",
    parameters: {
      type: "object",
      properties: {
        asset: { type: "string", description: "Asset code: USDC, PYUSD, USDT0, USDe, EURC, or XLM" },
        deposit: { type: "string", description: "Deposit amount in decimal units (e.g. '0.50')" },
        sponsored: { type: "boolean", description: "Use native Stellar Fee-Bumped open (0 XLM gas)" },
      },
    },
    async execute(args) {
      if (!funderSecret) {
        throw new Error("INFERENX_OPEN_CHANNEL requires funderSecret in plugin config.");
      }
      const assetCode = String(args.asset ?? (network === "mainnet" ? "USDC" : "XLM"));
      const depositStr = String(args.deposit ?? (network === "mainnet" ? "0.50" : "1.0"));
      const sponsored =
        typeof args.sponsored === "boolean"
          ? args.sponsored
          : (config.sponsoredOpenByDefault ?? network === "mainnet");

      const health = (await client.getHealth()) as {
        channelFactoryContract?: string;
        defaultAssetContract?: string;
        gatewayRecipientPublicKey?: string;
      };
      if (channelsOpenedInSession >= maxChannelsPerSession) {
        throw new Error(
          `INFERENX_OPEN_CHANNEL refused: session channel limit (${maxChannelsPerSession}) reached.`,
        );
      }
      const depositUnits = parseDecimalToUnits(depositStr);
      if (depositUnits <= 0n || depositUnits > maxDepositUnits) {
        throw new Error(
          `INFERENX_OPEN_CHANNEL refused: deposit ${depositUnits.toString()} units exceeds maxDepositUnits (${maxDepositUnits.toString()}).`,
        );
      }

      const known = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
      const matched = known.find((a) => a.code.toUpperCase() === assetCode.toUpperCase());
      if (!matched) {
        throw new Error(`INFERENX_OPEN_CHANNEL refused: unknown or unallowlisted asset "${assetCode}" on ${network}.`);
      }
      const assetContractId = matched.contractId;
      if (!health.channelFactoryContract || !health.gatewayRecipientPublicKey || !assetContractId) {
        throw new Error("Gateway /health missing factory, recipient, or asset contract metadata.");
      }
      if (allowedFactories && !allowedFactories.has(health.channelFactoryContract)) {
        throw new Error(
          `INFERENX_OPEN_CHANNEL refused: factory ${health.channelFactoryContract} is not in allowedFactoryContracts.`,
        );
      }

      const commitmentKeypair = activeCommitmentSecret
        ? Keypair.fromSecret(activeCommitmentSecret)
        : Keypair.random();
      const opened = await client.openChannel({
        factoryContractId: health.channelFactoryContract,
        assetContractId,
        assetCode: matched.code,
        assetIssuer: matched.issuer,
        funderKeypair: Keypair.fromSecret(funderSecret),
        commitmentKeypair,
        recipientPublicKey: health.gatewayRecipientPublicKey,
        initialDepositUnits: depositUnits,
        sponsored,
        onOpened: ({ channelId }) => {
          channelsOpenedInSession += 1;
          activeChannelId = channelId;
          activeCommitmentSecret = commitmentKeypair.secret();
        },
      });
      return {
        channelId: opened.channelId,
        txHash: opened.txHash,
        explorerUrl: opened.explorerUrl,
        contractUrl: opened.contractUrl,
        assetCode: matched?.code ?? assetCode,
        sponsored,
      };
    },
  };

  const chatTool: AgentToolDefinition = {
    name: "INFERENX_CHAT",
    description:
      "Run pay-per-token AI chat inference over an active Inferenx Stellar MPP channel with verified Ed25519 receipts.",
    parameters: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string", description: "User prompt to send to the model" },
        model: { type: "string", description: "OpenRouter model ID (e.g. openai/gpt-4o-mini)" },
        systemPrompt: { type: "string", description: "Optional system prompt" },
        maxTokens: { type: "number", description: "Optional max output tokens" },
        channelId: { type: "string", description: "Optional channel ID override" },
      },
    },
    async execute(args) {
      const channelId = String(args.channelId ?? activeChannelId);
      if (!channelId || !activeCommitmentSecret) {
        throw new Error("No active Inferenx channel. Call INFERENX_OPEN_CHANNEL or pass channelId + commitmentSecret.");
      }
      const prompt = String(args.prompt ?? "").trim();
      if (!prompt) throw new Error("prompt is required.");
      const model = String(args.model ?? defaultModel);
      const messages: Array<{ role: "system" | "user"; content: string }> = [];
      if (typeof args.systemPrompt === "string" && args.systemPrompt.trim()) {
        messages.push({ role: "system", content: args.systemPrompt.trim() });
      }
      messages.push({ role: "user", content: prompt });

      const res = await client.chatCompletionsStream({
        channelId,
        commitmentKeypair: Keypair.fromSecret(activeCommitmentSecret),
        model,
        messages,
        maxTokens: typeof args.maxTokens === "number" ? args.maxTokens : undefined,
        expectedGatewayPublicKey: config.expectedGatewayPublicKey,
        maxCostUnitsPerRequest: config.maxCostUnitsPerRequest,
        maxDeltaUnitsPerCheckpoint: config.maxDeltaUnitsPerCheckpoint,
      });

      return {
        content: res.content,
        model,
        channelId,
        finishReason: res.finishReason,
        ...(res.costLimit
          ? { costLimit: res.costLimit, notice: formatCostLimitNotice(res.costLimit) }
          : {}),
        checkpoints: res.checkpoints.length,
        receipt: res.receipt,
        receiptVerified: res.receiptVerified,
      };
    },
  };

  const imageTool: AgentToolDefinition = {
    name: "INFERENX_GENERATE_IMAGE",
    description:
      "Generate an AI image metered over an active Inferenx Stellar MPP payment channel.",
    parameters: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string", description: "Image generation prompt" },
        model: { type: "string", description: "Image model ID (e.g. recraft/recraft-v4.1-flash-v2)" },
        channelId: { type: "string", description: "Optional channel ID override" },
      },
    },
    async execute(args) {
      const channelId = String(args.channelId ?? activeChannelId);
      if (!channelId || !activeCommitmentSecret) {
        throw new Error("No active Inferenx channel. Call INFERENX_OPEN_CHANNEL or pass channelId + commitmentSecret.");
      }
      const prompt = String(args.prompt ?? "").trim();
      if (!prompt) throw new Error("prompt is required.");
      const model = String(args.model ?? defaultImageModel);
      const res = await client.generateImage({
        channelId,
        commitmentKeypair: Keypair.fromSecret(activeCommitmentSecret),
        model,
        prompt,
        expectedGatewayPublicKey: config.expectedGatewayPublicKey,
        maxCostUnitsPerRequest: config.maxCostUnitsPerRequest,
        maxDeltaUnitsPerCheckpoint: config.maxDeltaUnitsPerCheckpoint,
      });
      return {
        id: res.id,
        model: res.model,
        provider: res.provider,
        images: res.data.length,
        usage: res.usage,
        receipt: res.receipt,
        receiptVerified: res.receiptVerified,
      };
    },
  };

  const statusTool: AgentToolDefinition = {
    name: "INFERENX_CHANNEL_STATUS",
    description: "Inspect on-chain deposit and off-chain metered spend for an Inferenx channel.",
    parameters: {
      type: "object",
      properties: {
        channelId: { type: "string", description: "Channel ID (defaults to active channel)" },
      },
    },
    async execute(args) {
      const channelId = String(args.channelId ?? activeChannelId);
      if (!channelId) throw new Error("channelId is required.");
      return (await client.getChannelStatus(channelId)) as Record<string, unknown>;
    },
  };

  const closeTool: AgentToolDefinition = {
    name: "INFERENX_CLOSE_CHANNEL",
    description:
      "Cooperatively close an Inferenx Stellar MPP channel, settling metered spend and refunding unspent balance.",
    parameters: {
      type: "object",
      properties: {
        channelId: { type: "string", description: "Channel ID (defaults to active channel)" },
      },
    },
    async execute(args) {
      const channelId = String(args.channelId ?? activeChannelId);
      if (!channelId) throw new Error("channelId is required.");
      const kp = activeCommitmentSecret ? Keypair.fromSecret(activeCommitmentSecret) : undefined;
      return (await client.closeChannel(channelId, kp)) as Record<string, unknown>;
    },
  };

  const tools = [openChannelTool, chatTool, imageTool, statusTool, closeTool];

  const similesMap: Record<string, string[]> = {
    INFERENX_OPEN_CHANNEL: ["OPEN_INFERENCE_CHANNEL", "FUND_AI_CHANNEL", "CREATE_MPP_CHANNEL"],
    INFERENX_CHAT: ["ASK_LLM", "INFERENX_INFERENCE", "PAY_PER_TOKEN_CHAT"],
    INFERENX_GENERATE_IMAGE: ["GENERATE_IMAGE", "CREATE_IMAGE_MPP"],
    INFERENX_CHANNEL_STATUS: ["CHECK_AI_BUDGET", "CHANNEL_BALANCE"],
    INFERENX_CLOSE_CHANNEL: ["CLOSE_AI_CHANNEL", "REFUND_CHANNEL"],
  };

  const actions: ElizaCompatibleAction[] = tools.map((tool) => ({
    name: tool.name,
    similes: similesMap[tool.name] ?? [],
    description: tool.description,
    validate: async () => Boolean(activeChannelId || funderSecret),
    handler: async (first: any, message?: any, _state?: any, options?: any, callback?: any) => {
      const isElizaCall = Boolean(message) && typeof message === "object";
      const args = isElizaCall ? elizaArguments(tool, message, options) : (first ?? {});
      const result = await tool.execute(args as Record<string, unknown>).then(
        (data): ElizaActionResult => ({
          success: true,
          text:
            typeof data.content === "string"
              ? data.content
              : `${tool.name} succeeded (${JSON.stringify(data)})`,
          data,
        }),
        (err: unknown): ElizaActionResult => ({
          success: false,
          text: err instanceof Error ? err.message : String(err),
        }),
      );
      if (typeof callback === "function") {
        await callback({ text: result.text, actions: [tool.name] });
      }
      return result;
    },
  }));

  return {
    name: "@inferenx/agent-plugin",
    description:
      "Pay-per-token AI inference (340+ text & image models) over Stellar Soroban MPP one-way payment channels.",
    actions,
    tools,
  };
}
