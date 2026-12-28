import { createRecovery, recoveryDirectory } from "./recovery.js";
import { createRequire } from "node:module";
import { createFilePayoutLog, InferenxClient } from "@inferenx/sdk-client";
import {
  DEFAULT_CHAT_MODELS,
  formatCostLimitNotice,
  MAINNET_STABLECOINS,
  TESTNET_ASSETS,
  parseDecimalToUnits,
  type L1Network,
} from "@inferenx/shared";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Keypair } from "@stellar/stellar-sdk";
import { z } from "zod";

const { version: PACKAGE_VERSION } = createRequire(import.meta.url)("../package.json") as {
  version: string;
};

export interface InferenxMcpOptions {
  client?: InferenxClient;
  gatewayUrl?: string;
  network?: L1Network;
  defaultFunderSecret?: string;
  defaultCommitmentSecret?: string;
  defaultChannelId?: string;
}

export interface ManagedChannelSecrets {
  funderKeypair?: Keypair;
  commitmentKeypair: Keypair;
}

export interface InferenxMcpToolHandlers {
  listModels: (args: { limit?: number }) => Promise<Record<string, unknown>>;
  openChannel: (args: {
    depositDecimal: string;
    funderSecret?: string;
    assetCode?: string;
    assetContractId?: string;
    refundWaitingPeriodLedgers?: number;
  }) => Promise<Record<string, unknown>>;
  chat: (args: {
    prompt: string;
    model: string;
    channelId?: string;
    commitmentSecret?: string;
    systemPrompt?: string;
    maxTokens?: number;
    maxCostUnits?: string;
  }) => Promise<Record<string, unknown>>;
  channelStatus: (args: { channelId?: string }) => Promise<Record<string, unknown>>;
  topUp: (args: {
    amountDecimal: string;
    channelId?: string;
    funderSecret?: string;
  }) => Promise<Record<string, unknown>>;
  closeChannel: (args: { channelId?: string }) => Promise<Record<string, unknown>>;
}

function parseCostLimitEnv(raw: string | undefined): bigint | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^[1-9]\d{0,18}$/.test(value)) {
    throw new Error("INFERENX_MAX_COST_UNITS must be a positive whole number of base units.");
  }
  return BigInt(value);
}

function asToolResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

/**
 * Creates the Inferenx MCP Server exposing all 6 pay-per-token Stellar MPP tools:
 *  - inferenx_list_models
 *  - inferenx_open_channel
 *  - inferenx_chat
 *  - inferenx_channel_status
 *  - inferenx_top_up
 *  - inferenx_close_channel
 */
export function createInferenxMcpServer(options: InferenxMcpOptions = {}): {
  server: McpServer;
  handlers: InferenxMcpToolHandlers;
  channelSecrets: Map<string, ManagedChannelSecrets>;
} {
  const network: L1Network =
    options.network ?? (process.env.CHAIN_NETWORK === "mainnet" ? "mainnet" : "testnet");
  const defaultHostedGateway =
    network === "mainnet"
      ? "https://api.inferenx.incepture.dev"
      : "https://testnet-api.inferenx.incepture.dev";
  const gatewayUrl =
    options.gatewayUrl ?? (process.env.INFERENX_GATEWAY_URL?.trim() || defaultHostedGateway);

  const client =
    options.client ??
    new InferenxClient({
      gatewayUrl,
      network,
      rpcUrl: process.env.CHAIN_RPC_URL,
      networkPassphrase: process.env.CHAIN_NETWORK_PASSPHRASE,
      maxCostUnitsPerRequest: parseCostLimitEnv(process.env.INFERENX_MAX_COST_UNITS),
      payoutLog: createFilePayoutLog(recoveryDirectory()),
    });

  const channelSecrets = new Map<string, ManagedChannelSecrets>();
  let activeChannelId = options.defaultChannelId ?? process.env.INFERENX_CHANNEL_ID ?? "";
  const defaultFunderSecret =
    options.defaultFunderSecret ?? process.env.INFERENX_FUNDER_SECRET ?? "";
  const defaultCommitmentSecret =
    options.defaultCommitmentSecret ?? process.env.INFERENX_COMMITMENT_SECRET ?? "";

  if (activeChannelId && defaultCommitmentSecret) {
    channelSecrets.set(activeChannelId, {
      commitmentKeypair: Keypair.fromSecret(defaultCommitmentSecret),
      funderKeypair: defaultFunderSecret ? Keypair.fromSecret(defaultFunderSecret) : undefined,
    });
  }

  const recovery = createRecovery({ client, gatewayUrl, network, secrets: channelSecrets });
  // A channel chosen in the settings comes first.
  activeChannelId ||= recovery.latest() ?? "";

  const handlers: InferenxMcpToolHandlers = {
    async listModels({ limit }) {
      const res = (await client.listModels()) as {
        network?: string;
        data?: Array<Record<string, unknown>>;
      };
      const items = Array.isArray(res.data) ? res.data : [];
      // Testnet accepts only free models, so they come first there.
      const refused = (m: Record<string, unknown>) => network === "testnet" && !String(m.id).endsWith(":free");
      items.sort((a, b) => Number(refused(a)) - Number(refused(b)));
      const capped = limit && limit > 0 ? items.slice(0, limit) : items.slice(0, 30);
      return {
        network: res.network ?? network,
        totalAvailable: items.length,
        models: capped,
      };
    },

    async openChannel(args) {
      const funderSecret = args.funderSecret ?? defaultFunderSecret;
      if (!funderSecret) {
        throw new Error(
          "funderSecret (or INFERENX_FUNDER_SECRET env var) is required to open a channel on-chain.",
        );
      }

      const health = (await client.getHealth()) as {
        channelFactoryContract?: string;
        defaultAssetContract?: string;
      };
      const factoryContractId =
        health.channelFactoryContract ?? process.env.CHANNEL_FACTORY_CONTRACT ?? "";
      const catalog = network === "mainnet" ? MAINNET_STABLECOINS : TESTNET_ASSETS;
      const requestedCodeRaw = (args.assetCode ?? (network === "mainnet" ? "USDC" : "XLM")).trim();
      const normalizedCode =
        requestedCodeRaw.toUpperCase() === "NATIVE" || requestedCodeRaw.toUpperCase() === "XLM"
          ? "XLM"
          : requestedCodeRaw.toUpperCase() === "USDE"
            ? "USDe"
            : requestedCodeRaw.toUpperCase();
      const matchedAsset = catalog.find(
        (a) =>
          a.code.toUpperCase() === normalizedCode.toUpperCase() ||
          (normalizedCode === "XLM" && a.code.toUpperCase() === "NATIVE"),
      );
      if (!args.assetContractId && !matchedAsset) {
        throw new Error(
          `Unsupported ${network} assetCode "${requestedCodeRaw}". Supported assets: ${catalog.map((a) => (a.code === "NATIVE" ? "XLM" : a.code)).join(", ")}.`,
        );
      }
      const assetContractId =
        args.assetContractId ??
        matchedAsset?.contractId ??
        health.defaultAssetContract ??
        process.env.DEFAULT_ASSET_CONTRACT ??
        "";
      const resolvedAssetCode = matchedAsset
        ? matchedAsset.code === "NATIVE"
          ? "XLM"
          : matchedAsset.code
        : normalizedCode;

      // Resolve gateway recipient from health or env
      const agentCardRes = await client.getHealth();
      const recipientPublicKey =
        String(agentCardRes.gatewayRecipientPublicKey ?? "") ||
        process.env.GATEWAY_RECIPIENT_PUBLIC_KEY ||
        "";

      if (!factoryContractId || !assetContractId || !recipientPublicKey) {
        throw new Error(
          "Missing factoryContractId, assetContractId, or gateway recipient public key.",
        );
      }

      const funderKeypair = Keypair.fromSecret(funderSecret);
      const commitmentKeypair = Keypair.random();
      const depositUnits = parseDecimalToUnits(args.depositDecimal);
      if (depositUnits <= 0n) {
        throw new Error("depositDecimal must be greater than zero.");
      }

      let funded = "";
      const opened = await client.openChannel({
        factoryContractId,
        assetContractId,
        assetCode: resolvedAssetCode,
        assetIssuer: matchedAsset?.issuer || undefined,
        funderKeypair,
        commitmentKeypair,
        recipientPublicKey,
        initialDepositUnits: depositUnits,
        refundWaitingPeriodLedgers: args.refundWaitingPeriodLedgers,
        onOpened: ({ channelId }) => {
          activeChannelId = channelId;
          channelSecrets.set(channelId, { funderKeypair, commitmentKeypair });
          funded = channelId;
          recovery.remember(channelId, commitmentKeypair, resolvedAssetCode);
        },
      }).catch((err: unknown) => {
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(funded ? `${reason}\n${recovery.advice(funded)}` : reason);
      });
      recovery.markRegistered(opened.channelId);

      return {
        channelId: opened.channelId,
        commitmentPublicKey: commitmentKeypair.publicKey(),
        contractUrl: opened.contractUrl,
        openTxHash: opened.txHash,
        openTxUrl: opened.explorerUrl,
        depositUnits: depositUnits.toString(),
      };
    },

    async chat(args) {
      const channelId = args.channelId ?? activeChannelId;
      if (!channelId) {
        throw new Error("No active channelId. Call inferenx_open_channel first or pass channelId.");
      }

      await recovery.resume(channelId);
      const storedSecrets = channelSecrets.get(channelId);
      const commitmentKeypair = args.commitmentSecret
        ? Keypair.fromSecret(args.commitmentSecret)
        : storedSecrets?.commitmentKeypair ??
          (defaultCommitmentSecret ? Keypair.fromSecret(defaultCommitmentSecret) : null);

      if (!commitmentKeypair) {
        throw new Error(
          `No commitment keypair found for channel ${channelId}. Pass commitmentSecret or open the channel via inferenx_open_channel.`,
        );
      }

      const messages: Array<{ role: "system" | "user"; content: string }> = [];
      if (args.systemPrompt) {
        messages.push({ role: "system", content: args.systemPrompt });
      }
      messages.push({ role: "user", content: args.prompt });

      const result = await client.chatCompletionsStream({
        channelId,
        commitmentKeypair,
        model: args.model,
        messages,
        maxTokens: args.maxTokens,
        maxCostUnitsPerRequest: args.maxCostUnits ? BigInt(args.maxCostUnits) : undefined,
      });

      const warning = result.costLimit
        ? formatCostLimitNotice(result.costLimit)
        : result.content.trim().length === 0
          ? `Model ${args.model} returned empty visible text (finishReason=${result.finishReason}). Try increasing maxTokens or selecting a non-reasoning model.`
          : undefined;

      return {
        channelId,
        model: args.model,
        content: result.content,
        finishReason: result.finishReason,
        ...(warning ? { warning } : {}),
        ...(result.costLimit ? { costLimit: result.costLimit } : {}),
        checkpointsCount: result.checkpoints.length,
        receipt: result.receipt,
        receiptVerified: result.receiptVerified,
      };
    },

    async channelStatus(args) {
      const channelId = args.channelId ?? activeChannelId;
      if (!channelId) {
        throw new Error("No active channelId. Pass channelId or open a channel first.");
      }
      await recovery.resume(channelId);
      const status = await client.getChannelStatus(channelId);
      if (status.status === "CLOSED") recovery.forget(channelId);
      return status;
    },

    async topUp(args) {
      const channelId = args.channelId ?? activeChannelId;
      if (!channelId) {
        throw new Error("No active channelId. Pass channelId or open a channel first.");
      }
      const storedSecrets = channelSecrets.get(channelId);
      const funderKeypair = args.funderSecret
        ? Keypair.fromSecret(args.funderSecret)
        : storedSecrets?.funderKeypair ??
          (defaultFunderSecret ? Keypair.fromSecret(defaultFunderSecret) : null);
      if (!funderKeypair) {
        throw new Error("funderSecret (or INFERENX_FUNDER_SECRET) is required to top up.");
      }

      const amountUnits = parseDecimalToUnits(args.amountDecimal);
      const res = await client.topUpChannel({
        channelId,
        funderKeypair,
        amountUnits,
      });
      return {
        channelId,
        amountUnits: amountUnits.toString(),
        txHash: res.txHash,
        explorerUrl: res.explorerUrl,
      };
    },

    async closeChannel(args) {
      const channelId = args.channelId ?? activeChannelId;
      if (!channelId) {
        throw new Error("No active channelId. Pass channelId or open a channel first.");
      }
      await recovery.resume(channelId);
      const storedSecrets = channelSecrets.get(channelId);
      const kp =
        storedSecrets?.commitmentKeypair ??
        (defaultCommitmentSecret ? Keypair.fromSecret(defaultCommitmentSecret) : undefined);
      const closed = await client.closeChannel(channelId, kp);
      recovery.forget(channelId);
      return closed;
    },
  };

  const server = new McpServer({
    name: "inferenx-mcp-server",
    version: PACKAGE_VERSION,
  });

  server.registerTool(
    "inferenx_list_models",
    {
      description:
        "List available LLM models on the Inferenx gateway with exact 7-decimal Stellar SEP-41 unit and USD per-1M token pricing.",
      inputSchema: {
        limit: z.number().int().positive().max(100).optional(),
      },
    },
    async (args) => asToolResult(await handlers.listModels(args)),
  );

  server.registerTool(
    "inferenx_open_channel",
    {
      description:
        "Open a new Stellar Soroban one-way payment channel via the Inferenx Factory contract and register it with the gateway.",
      inputSchema: {
        depositDecimal: z.string().describe("Initial deposit amount in token units, e.g. '1.0'"),
        funderSecret: z
          .string()
          .optional()
          .describe(
            "Deprecated: configure INFERENX_FUNDER_SECRET in the MCP server env instead of passing secrets in LLM tool calls.",
          ),
        assetCode: z.string().optional().describe("Asset code such as USDC or NATIVE"),
        assetContractId: z.string().optional().describe("Optional SEP-41 token contract ID (C...)"),
        refundWaitingPeriodLedgers: z.number().int().positive().optional(),
      },
    },
    async (args) => asToolResult(await handlers.openChannel(args)),
  );

  server.registerTool(
    "inferenx_chat",
    {
      description:
        "Run a Mode A pay-per-token streaming LLM completion over an open Stellar MPP payment channel with automatic mid-stream checkpoint signing and signed mpp_receipt verification.",
      inputSchema: {
        prompt: z.string().min(1),
        model: z
          .string()
          .default(DEFAULT_CHAT_MODELS[network])
          .describe(
            network === "testnet"
              ? "Model ID. Testnet accepts only free models, whose IDs end in :free."
              : "Model ID from inferenx_list_models.",
          ),
        channelId: z.string().optional(),
        commitmentSecret: z
          .string()
          .optional()
          .describe(
            "Deprecated: configure INFERENX_COMMITMENT_SECRET in the MCP server env instead of passing secrets in LLM tool calls.",
          ),
        systemPrompt: z.string().optional(),
        maxTokens: z.number().int().positive().max(8192).optional(),
        maxCostUnits: z
          .string()
          .regex(/^[1-9]\d{0,18}$/)
          .optional()
          .describe(
            "Optional limit on what this request may cost, in the channel asset's base units (10000000 units = 1 USDC or 1 XLM). If the answer reaches it, the answer stops early and the result's warning says so, with options. Defaults to INFERENX_MAX_COST_UNITS, or no limit.",
          ),
      },
    },
    async (args) => asToolResult(await handlers.chat(args)),
  );

  server.registerTool(
    "inferenx_channel_status",
    {
      description:
        "Inspect live on-chain balance, deposited/withdrawn totals, and off-chain cumulative commitment state for an Inferenx Stellar payment channel.",
      inputSchema: {
        channelId: z.string().optional(),
      },
    },
    async (args) => asToolResult(await handlers.channelStatus(args)),
  );

  server.registerTool(
    "inferenx_top_up",
    {
      description:
        "Deposit additional SEP-41 tokens into an open Inferenx payment channel on-chain without interrupting active inference sessions.",
      inputSchema: {
        amountDecimal: z.string().describe("Top-up amount in token units, e.g. '0.5'"),
        channelId: z.string().optional(),
        funderSecret: z.string().optional(),
      },
    },
    async (args) => asToolResult(await handlers.topUp(args)),
  );

  server.registerTool(
    "inferenx_close_channel",
    {
      description:
        "Cooperatively close an Inferenx payment channel, settling the final earned delta to the gateway and refunding the remaining deposit to the funder.",
      inputSchema: {
        channelId: z.string().optional(),
      },
    },
    async (args) => asToolResult(await handlers.closeChannel(args)),
  );

  return { server, handlers, channelSecrets };
}
