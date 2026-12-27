import { randomBytes, randomUUID } from "node:crypto";
import {
  AccountPublicKeySchema,
  ContractIdSchema,
  DEFAULT_AUTH_MAX_SKEW_MS,
  UnitsStringSchema,
  calculateTokenCostUnits,
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  verifyChannelAuthHeaders,
  formatCostLimitNotice,
  type CostLimitNotice,
} from "@inferenx/shared";
import {
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import type { Hono } from "hono";
import { z } from "zod";
import { ChainUnavailableError, type ChainChannelService } from "./chain-channel.js";
import type { GatewayConfig } from "./config.js";
import {
  FxRateUnavailableError,
  StellarDexFxService,
  convertUsdUnitsToAssetUnits,
  type FxRateService,
} from "./fx.js";
import { type ModelCatalog, serializeModelPricing } from "./models.js";
import { runNonStreamingCompletion } from "./sse-meter.js";
import { RequestCostLimit } from "./cost-limit.js";
import type { GatewayDrain } from "./drain.js";
import { STREAM_IN_FLIGHT_MESSAGE, type ChannelStore } from "./store.js";
import { estimateMessagesPromptTokens, type UpstreamProvider } from "./upstream.js";

export interface McpHttpDeps {
  config: GatewayConfig;
  store: ChannelStore;
  chain: ChainChannelService;
  upstream: UpstreamProvider;
  modelCatalog: ModelCatalog;
  receiptSigner: Keypair;
  fxService?: FxRateService;
  drain?: GatewayDrain;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = { name: "inferenx-mcp", version: "0.1.0" };

const AuthNonceSchema = z
  .string()
  .trim()
  .min(8, "authNonce must be at least 8 characters")
  .max(128, "authNonce must be at most 128 characters")
  .regex(/^[A-Za-z0-9._-]+$/, "authNonce must contain only [A-Za-z0-9._-]");

const McpChatArgsSchema = z.object({
  channelId: ContractIdSchema,
  prompt: z
    .string()
    .min(1)
    .max(32_000)
    .refine((s) => s.trim().length > 0, "prompt cannot be blank"),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().max(8_000).optional(),
  maxTokens: z.number().int().min(1).max(32_768).default(512),
  maxCostUnits: UnitsStringSchema.refine((s) => BigInt(s) > 0n, "must be positive").optional(),
  authTimestamp: z.string().regex(/^\d+$/),
  authNonce: AuthNonceSchema,
  authSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i),
  commitmentCumulativeUnits: UnitsStringSchema.optional(),
  commitmentSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i).optional(),
});

const McpAuthChannelArgsSchema = z.object({
  channelId: ContractIdSchema,
  authTimestamp: z.string().regex(/^\d+$/),
  authNonce: AuthNonceSchema,
  authSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i),
});

const McpCloseChannelArgsSchema = McpAuthChannelArgsSchema.extend({
  finalCommitmentUnits: UnitsStringSchema.optional(),
  finalCommitmentSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i).optional(),
});

const McpPrepareOpenChannelArgsSchema = z.object({
  funderPublicKey: AccountPublicKeySchema,
  commitmentPublicKey: AccountPublicKeySchema,
  depositDecimal: z.string().trim().min(1).max(32),
  assetCode: z.string().trim().min(1).max(16).optional(),
  refundWaitingPeriodLedgers: z.number().int().min(1).max(1_000_000).optional(),
  sponsored: z.boolean().optional().default(false),
});

function buildMcpChatCanonicalBody(params: {
  channelId: string;
  model: string;
  prompt: string;
  systemPrompt?: string;
  maxTokens: number;
  maxCostUnits?: string;
  authNonce: string;
}): string {
  return JSON.stringify({
    channelId: params.channelId,
    model: params.model,
    prompt: params.prompt,
    systemPrompt: params.systemPrompt ?? "",
    maxTokens: params.maxTokens,
    // Only present when used, so signatures from clients that predate it stay valid.
    ...(params.maxCostUnits !== undefined ? { maxCostUnits: params.maxCostUnits } : {}),
    authNonce: params.authNonce,
  });
}

function buildMcpSettleCanonicalBody(params: {
  channelId: string;
  authNonce: string;
}): string {
  return JSON.stringify({
    channelId: params.channelId,
    authNonce: params.authNonce,
  });
}

function buildMcpCloseCanonicalBody(params: {
  channelId: string;
  finalCommitmentUnits?: string;
  authNonce: string;
}): string {
  return JSON.stringify({
    channelId: params.channelId,
    finalCommitmentUnits: params.finalCommitmentUnits ?? "",
    authNonce: params.authNonce,
  });
}

function buildToolList(isTestnet: boolean) {
  const tools = [
    {
      name: "inferenx_gateway_info",
      description:
        "Get Inferenx gateway network, channel factory contract, default asset, recipient public key, deposit cap, and supported assets.",
      inputSchema: {
        type: "object",
        properties: {},
      },
    },
    {
      name: "inferenx_list_models",
      description:
        "List available LLM models on the Inferenx gateway with per-1M token pricing.",
      inputSchema: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            description: "Maximum number of models to return (default 20, max 100).",
          },
          onlyFree: {
            type: "boolean",
            description: "If true, return only free-tier models (default true on Testnet).",
          },
        },
      },
    },
    {
      name: "inferenx_prepare_open_channel",
      description:
        "Non-custodial Mainnet & Testnet onboarding: simulates and returns an unsigned Soroban Factory::open transaction XDR ready for the user's wallet or CLI to sign and submit (supports zero-XLM-gas sponsored=true fee-bump mode). Private keys never leave the caller.",
      inputSchema: {
        type: "object",
        properties: {
          funderPublicKey: {
            type: "string",
            description: "56-character G... Stellar funder public key that will sign and fund the channel.",
          },
          commitmentPublicKey: {
            type: "string",
            description:
              "56-character G... Ed25519 commitment public key generated locally by the agent (keep the S... secret local).",
          },
          depositDecimal: {
            type: "string",
            description: "Initial deposit in decimal asset units (e.g. '0.50' USDC on Mainnet, '1.0' XLM on Testnet).",
          },
          assetCode: {
            type: "string",
            description: "Asset symbol (Mainnet: USDC, PYUSD, USDT0, USDe, EURC, XLM; Testnet: XLM, USDC, EURC).",
          },
          refundWaitingPeriodLedgers: {
            type: "integer",
            description: "Unilateral dispute waiting period in ledgers (defaults to gateway minimum).",
          },
          sponsored: {
            type: "boolean",
            description:
              "If true, builds a fee=0 inner transaction ready to sign and POST to /v1/channels/sponsor-open for zero-XLM-gas onboarding.",
          },
        },
        required: ["funderPublicKey", "commitmentPublicKey", "depositDecimal"],
      },
    },
    ...(isTestnet
      ? [
          {
            name: "inferenx_open_testnet_channel",
            description:
              "Zero-setup Testnet sandbox helper: funds an ephemeral Testnet wallet via faucet, opens a 1-way payment channel on-chain, registers it with the gateway, and returns channelId + commitmentKeypair for local signing.",
            inputSchema: {
              type: "object",
              properties: {
                depositDecimal: {
                  type: "string",
                  description: "Initial deposit in token units (default '1.0').",
                },
              },
            },
          },
        ]
      : []),
    {
      name: "inferenx_channel_status",
      description:
        "Inspect live on-chain balance, deposited/withdrawn totals, and off-chain cumulative commitment state for an Inferenx payment channel.",
      inputSchema: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description: "56-character C... payment channel contract ID.",
          },
        },
        required: ["channelId"],
      },
    },
    {
      name: "inferenx_chat",
      description:
        "Run a pay-per-token LLM completion over an open Inferenx payment channel. Clients sign auth and commitments locally (private keys are never sent over HTTP). Returns clean final answer in content and billing/receipt telemetry in structuredContent.",
      inputSchema: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description: "56-character C... payment channel contract ID.",
          },
          prompt: {
            type: "string",
            description: "User prompt to send to the model.",
          },
          model: {
            type: "string",
            description: "Model ID (e.g. 'openrouter/free' on Testnet, 'openai/gpt-4o-mini' on Mainnet).",
          },
          systemPrompt: {
            type: "string",
            description: "Optional system prompt.",
          },
          maxTokens: {
            type: "integer",
            description: "Maximum output tokens (1..32768, default 512).",
          },
          maxCostUnits: {
            type: "string",
            description:
              "Optional limit on what this request may cost, in the channel asset's base units (10000000 units = 1 USDC or 1 XLM). If the answer reaches it, the answer stops early and the result says so, with options. No limit when omitted.",
          },
          authTimestamp: {
            type: "string",
            description: "Unix epoch milliseconds signed for proof-of-possession.",
          },
          authNonce: {
            type: "string",
            description:
              "Single-use random nonce (8..128 chars, [A-Za-z0-9._-]) bound into the request signature to prevent replay.",
          },
          authSignatureHex: {
            type: "string",
            description:
              "64-byte hex ed25519 signature over inferenx:auth:v2:POST:/mcp/inferenx_chat:<channelId>:<authTimestamp>:<sha256Hex(JSON.stringify({channelId,model,prompt,systemPrompt,maxTokens,authNonce}))> (use '' for omitted systemPrompt, resolved default model, and default maxTokens=512; if you pass maxCostUnits, add it between maxTokens and authNonce).",
          },
          commitmentCumulativeUnits: {
            type: "string",
            description: "Optional pre-signed cumulative commitment amount in base units.",
          },
          commitmentSignatureHex: {
            type: "string",
            description:
              "Optional 64-byte hex ed25519 signature over the bytes returned by simulating Soroban Channel::prepare_commitment(i128(commitmentCumulativeUnits)) on channelId.",
          },
        },
        required: ["channelId", "prompt", "authTimestamp", "authNonce", "authSignatureHex"],
      },
    },
    {
      name: "inferenx_settle_channel",
      description:
        "Trigger incremental on-chain settle() on an open channel without closing it (requires proof-of-possession signature).",
      inputSchema: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description: "56-character C... payment channel contract ID.",
          },
          authTimestamp: {
            type: "string",
            description: "Unix epoch milliseconds signed for proof-of-possession.",
          },
          authNonce: {
            type: "string",
            description: "Single-use random nonce (8..128 chars, [A-Za-z0-9._-]) to prevent replay.",
          },
          authSignatureHex: {
            type: "string",
            description:
              "64-byte hex ed25519 signature over inferenx:auth:v2:POST:/mcp/inferenx_settle_channel:<channelId>:<authTimestamp>:<sha256Hex(JSON.stringify({channelId,authNonce}))>.",
          },
        },
        required: ["channelId", "authTimestamp", "authNonce", "authSignatureHex"],
      },
    },
    {
      name: "inferenx_close_channel",
      description:
        "Cooperatively close an Inferenx payment channel, settling earned funds and refunding the remaining deposit to the funder (requires proof-of-possession signature).",
      inputSchema: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description: "56-character C... payment channel contract ID.",
          },
          authTimestamp: {
            type: "string",
            description: "Unix epoch milliseconds signed for proof-of-possession.",
          },
          authNonce: {
            type: "string",
            description: "Single-use random nonce (8..128 chars, [A-Za-z0-9._-]) to prevent replay.",
          },
          authSignatureHex: {
            type: "string",
            description:
              "64-byte hex ed25519 signature over inferenx:auth:v2:POST:/mcp/inferenx_close_channel:<channelId>:<authTimestamp>:<sha256Hex(JSON.stringify({channelId,finalCommitmentUnits,authNonce}))> (use '' when finalCommitmentUnits is omitted).",
          },
          finalCommitmentUnits: {
            type: "string",
            description:
              "Optional exact final cumulative units (>= billedUnits and >= withdrawnUnits) to settle on close with zero overpayment.",
          },
          finalCommitmentSignatureHex: {
            type: "string",
            description:
              "Optional 64-byte hex ed25519 commitment signature over Channel::prepare_commitment(finalCommitmentUnits) paired with finalCommitmentUnits.",
          },
        },
        required: ["channelId", "authTimestamp", "authNonce", "authSignatureHex"],
      },
    },
  ];
  return tools;
}

function jsonRpcOk(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function jsonRpcErr(id: string | number | null | undefined, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function toolOk(text: string, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: "text", text }],
    ...(structuredContent ? { structuredContent } : {}),
    isError: false,
  };
}

function toolErr(message: string, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: "text", text: message }],
    ...(structuredContent ? { structuredContent } : {}),
    isError: true,
  };
}

/**
 * Mounts a stateless MCP Streamable HTTP endpoint (`POST /mcp`, `GET /mcp`, `DELETE /mcp`)
 * directly on the Inferenx gateway so remote AI agents can connect over HTTPS without cloning
 * or transmitting private keys over the wire.
 */
export function registerMcpHttpRoutes(app: Hono, deps: McpHttpDeps): void {
  const { config, store, chain, upstream, modelCatalog, receiptSigner } = deps;
  const fxService: FxRateService = deps.fxService ?? new StellarDexFxService();
  const faucetBuckets = new Map<string, { count: number; resetAt: number }>();
  const usedAuthNonces = new Map<string, number>();
  const nonceTtlMs = DEFAULT_AUTH_MAX_SKEW_MS * 2;

  const consumeAuthNonce = (channelId: string, nonce: string): boolean => {
    const now = Date.now();
    if (usedAuthNonces.size > 10_000) {
      for (const [k, exp] of usedAuthNonces.entries()) {
        if (now >= exp) usedAuthNonces.delete(k);
      }
      if (usedAuthNonces.size > 50_000) {
        usedAuthNonces.clear();
      }
    }
    const key = `${channelId}:${nonce}`;
    const existing = usedAuthNonces.get(key);
    if (existing !== undefined && now < existing) {
      return false;
    }
    usedAuthNonces.set(key, now + nonceTtlMs);
    return true;
  };

  app.get("/mcp", (c) => {
    c.header("Allow", "POST, DELETE");
    return c.json(
      {
        error: "Method Not Allowed: Streamable HTTP SSE stream is not enabled on GET /mcp; use POST /mcp for JSON-RPC tool calls.",
        name: SERVER_INFO.name,
        version: SERVER_INFO.version,
        protocolVersion: PROTOCOL_VERSION,
        endpoint: "/mcp",
        network: config.network,
        tools: buildToolList(config.network === "testnet").map((t) => t.name),
      },
      405,
    );
  });

  app.delete("/mcp", (c) => c.body(null, 204));

  app.post("/mcp", async (c) => {
    const raw = (await c.req.json().catch(() => null)) as JsonRpcRequest | null;
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.jsonrpc !== "2.0" || !raw.method) {
      return c.json(jsonRpcErr(null, -32600, "Invalid JSON-RPC 2.0 request"), 400);
    }
    if (raw.params !== undefined && (raw.params === null || typeof raw.params !== "object" || Array.isArray(raw.params))) {
      return c.json(jsonRpcErr(raw.id, -32602, "Invalid params: expected JSON object"), 200);
    }

    const id = raw.id;
    const method = raw.method;
    const params = (raw.params ?? {}) as Record<string, unknown>;

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return c.body(null, 202);
    }

    if (method === "initialize") {
      return c.json(
        jsonRpcOk(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        }),
        200,
      );
    }

    if (method === "ping") {
      return c.json(jsonRpcOk(id, {}), 200);
    }

    if (method === "tools/list") {
      return c.json(
        jsonRpcOk(id, {
          tools: buildToolList(config.network === "testnet"),
        }),
        200,
      );
    }

    if (method === "tools/call") {
      const toolName = String(params.name ?? "");
      const args = (params.arguments ?? {}) as Record<string, unknown>;

      try {
        if (toolName === "inferenx_gateway_info") {
          const info = {
            service: "inferenx-gateway",
            network: config.network,
            channelFactoryContract: config.channelFactoryContract,
            defaultAssetContract: config.defaultAssetContract,
            gatewayRecipientPublicKey: config.gatewayRecipientPublicKey,
            maxChannelDepositUnits: config.maxChannelDepositUnits.toString(),
            assets: config.assets,
            fxNote:
              config.network === "testnet"
                ? "Testnet XLM is pegged 1:1 USD for sandbox testing. On Mainnet, XLM and EURC convert live via the keyless Stellar Mainnet DEX/AMM FX oracle."
                : "Mainnet USD-pegged stablecoins (USDC, PYUSD, USDT0, USDe) settle 1:1 USD; EURC and native XLM convert live via the keyless Stellar Mainnet DEX/AMM FX oracle.",
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(info, null, 2), info)), 200);
        }

        if (toolName === "inferenx_list_models") {
          let limit = 20;
          if (args.limit !== undefined) {
            const parsedLimit = typeof args.limit === "number" ? args.limit : Number.NaN;
            if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
              return c.json(
                jsonRpcOk(
                  id,
                  toolErr("Invalid arguments for inferenx_list_models: limit must be an integer between 1 and 100."),
                ),
                200,
              );
            }
            limit = parsedLimit;
          }
          const onlyFree =
            typeof args.onlyFree === "boolean" ? args.onlyFree : config.network === "testnet";
          let models = await modelCatalog.listModels();
          if (onlyFree) {
            models = models.filter(
              (m) =>
                m.id === "openrouter/free" ||
                m.id.endsWith(":free") ||
                (m.inputPriceUnitsPer1M === 0n && m.outputPriceUnitsPer1M === 0n),
            );
          }
          const items = models.slice(0, limit).map(serializeModelPricing);
          const payload = {
            network: config.network,
            count: items.length,
            pricingNote:
              "Models tagged ':free' have $0.00 upstream provider cost; Inferenx applies a nominal $0.01/1M input & $0.02/1M output relay floor so MPP channels exercise non-zero off-chain commitments and on-chain settlement." +
              (config.network === "testnet"
                ? " Testnet XLM is pegged 1:1 USD for sandbox testing (Mainnet XLM uses live Stellar DEX FX)."
                : ""),
            models: items,
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(payload, null, 2), payload)), 200);
        }

        if (toolName === "inferenx_prepare_open_channel") {
          const parsed = McpPrepareOpenChannelArgsSchema.safeParse(args);
          if (!parsed.success) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  `Invalid arguments for inferenx_prepare_open_channel: ${parsed.error.issues[0]?.message ?? "validation failed"}`,
                ),
              ),
              200,
            );
          }
          if (!config.rpcUrl) {
            return c.json(
              jsonRpcOk(id, toolErr("Gateway is missing CHAIN_RPC_URL for Soroban simulation.")),
              200,
            );
          }
          const {
            funderPublicKey,
            commitmentPublicKey,
            depositDecimal,
            assetCode,
            refundWaitingPeriodLedgers,
            sponsored,
          } = parsed.data;

          let depositUnits: bigint;
          try {
            depositUnits = parseDecimalToUnits(depositDecimal, 7);
          } catch {
            return c.json(
              jsonRpcOk(id, toolErr("Invalid depositDecimal format; provide a positive decimal number.")),
              200,
            );
          }
          if (depositUnits <= 0n) {
            return c.json(jsonRpcOk(id, toolErr("depositDecimal must be greater than zero.")), 200);
          }
          if (depositUnits > config.maxChannelDepositUnits) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  `Requested deposit (${depositUnits.toString()} units) exceeds gateway cap (${config.maxChannelDepositUnits.toString()} units).`,
                ),
              ),
              200,
            );
          }

          const requestedCode = (
            assetCode ?? (config.network === "mainnet" ? "USDC" : "XLM")
          ).toUpperCase();
          const asset = config.assets.find((a) => {
            const code = a.code.toUpperCase();
            return (
              code === requestedCode ||
              (requestedCode === "XLM" && code === "NATIVE") ||
              (requestedCode === "NATIVE" && code === "XLM")
            );
          });
          if (!asset) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  `Unsupported ${config.network} asset "${requestedCode}". Supported: ${config.assets.map((a) => (a.code === "NATIVE" ? "XLM" : a.code)).join(", ")}.`,
                ),
              ),
              200,
            );
          }

          const waitLedgers = refundWaitingPeriodLedgers ?? config.minRefundWaitingPeriodLedgers;
          if (waitLedgers < config.minRefundWaitingPeriodLedgers) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  `refundWaitingPeriodLedgers (${waitLedgers}) must be >= ${config.minRefundWaitingPeriodLedgers} on ${config.network}.`,
                ),
              ),
              200,
            );
          }

          const server = new rpc.Server(config.rpcUrl);
          const networkPassphrase =
            config.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
          const funderAccount = await server.getAccount(funderPublicKey);
          const factory = new Contract(config.channelFactoryContract);
          const salt = randomBytes(32);
          const commitmentRawPubKey = Keypair.fromPublicKey(commitmentPublicKey).rawPublicKey();

          const rawTx = new TransactionBuilder(funderAccount, {
            fee: sponsored ? "0" : config.network === "mainnet" ? "100000" : "10000",
            networkPassphrase,
          })
            .addOperation(
              factory.call(
                "open",
                nativeToScVal(salt, { type: "bytes" }),
                nativeToScVal(asset.contractId, { type: "address" }),
                nativeToScVal(funderPublicKey, { type: "address" }),
                nativeToScVal(commitmentRawPubKey, { type: "bytes" }),
                nativeToScVal(config.gatewayRecipientPublicKey, { type: "address" }),
                nativeToScVal(depositUnits, { type: "i128" }),
                nativeToScVal(waitLedgers, { type: "u32" }),
              ),
            )
            .setTimeout(300)
            .build();

          const sim = await server.simulateTransaction(rawTx);
          if (rpc.Api.isSimulationError(sim)) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(`Soroban Factory::open simulation failed: ${sim.error}`),
              ),
              200,
            );
          }
          const assembled = rpc.assembleTransaction(rawTx, sim).build();
          const predictedChannelId = sim.result?.retval
            ? String(scValToNative(sim.result.retval))
            : undefined;
          const displayAsset = asset.code === "NATIVE" ? "XLM" : asset.code;
          const out = {
            network: config.network,
            networkPassphrase,
            factoryContractId: config.channelFactoryContract,
            assetCode: displayAsset,
            assetContractId: asset.contractId,
            funderPublicKey,
            commitmentPublicKey,
            recipientPublicKey: config.gatewayRecipientPublicKey,
            depositUnits: depositUnits.toString(),
            refundWaitingPeriodLedgers: waitLedgers,
            sponsored,
            ...(predictedChannelId ? { predictedChannelId } : {}),
            unsignedTxXdr: assembled.toXDR(),
            nextSteps: sponsored
              ? [
                  "1. Sign unsignedTxXdr with your funder wallet (Freighter/Varial/CLI) without paying XLM gas.",
                  "2. POST the signed XDR to /v1/channels/sponsor-open to have Inferenx fee-bump and submit it on-chain.",
                  "3. POST { channelId, commitmentKey: commitmentPublicKey, assetCode } to /v1/channels/register.",
                ]
              : [
                  "1. Sign and submit unsignedTxXdr with your funder wallet (Freighter/Varial/CLI) on Stellar.",
                  "2. POST { channelId, commitmentKey: commitmentPublicKey, assetCode } to /v1/channels/register.",
                  "3. Call inferenx_chat signing requests locally with your commitmentSecret (or use npx @inferenx/mcp-server).",
                ],
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(out, null, 2), out)), 200);
        }

        if (toolName === "inferenx_open_testnet_channel") {
          if (config.network !== "testnet") {
            return c.json(
              jsonRpcOk(id, toolErr("inferenx_open_testnet_channel is only available on Testnet.")),
              200,
            );
          }
          const ip = (() => {
            if (config.trustProxy === "cloudflare") {
              return c.req.header("cf-connecting-ip")?.trim() || c.req.header("x-real-ip")?.trim() || "local";
            }
            if (config.trustProxy === "caddy") {
              // Always use the rightmost X-Forwarded-For entry appended by Caddy (client-unspoofable)
              const xff = c.req.header("x-forwarded-for");
              if (xff) {
                const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
                if (parts.length > 0) return parts[parts.length - 1]!;
              }
            }
            return "local";
          })();
          const now = Date.now();
          if (faucetBuckets.size > 5_000) {
            for (const [k, v] of faucetBuckets.entries()) {
              if (now >= v.resetAt) faucetBuckets.delete(k);
            }
            if (faucetBuckets.size > 10_000) {
              faucetBuckets.clear();
            }
          }
          const bucket = faucetBuckets.get(ip);
          if (!bucket || now >= bucket.resetAt) {
            faucetBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
          } else {
            bucket.count += 1;
            if (bucket.count > 5) {
              return c.json(
                jsonRpcOk(id, toolErr("Rate limit exceeded for Testnet faucet channel creation.")),
                200,
              );
            }
          }

          const faucetUrl = process.env.FAUCET_URL?.trim();
          if (!faucetUrl || !config.rpcUrl) {
            return c.json(
              jsonRpcOk(id, toolErr("Gateway missing FAUCET_URL or CHAIN_RPC_URL on Testnet.")),
              200,
            );
          }
          const depositDecimal = String(args.depositDecimal ?? "1.0").trim();
          let depositUnits: bigint;
          try {
            depositUnits = parseDecimalToUnits(depositDecimal, 7);
          } catch {
            return c.json(
              jsonRpcOk(id, toolErr("Invalid depositDecimal format; provide a positive decimal number.")),
              200,
            );
          }
          if (depositUnits <= 0n) {
            return c.json(
              jsonRpcOk(id, toolErr("Requested deposit must be greater than zero.")),
              200,
            );
          }
          if (depositUnits > config.maxChannelDepositUnits) {
            return c.json(
              jsonRpcOk(id, toolErr("Requested deposit exceeds gateway deposit cap.")),
              200,
            );
          }

          const funder = Keypair.random();
          const commitKp = Keypair.random();
          const fRes = await fetch(`${faucetUrl}?addr=${encodeURIComponent(funder.publicKey())}`);
          if (!fRes.ok) {
            return c.json(jsonRpcOk(id, toolErr(`Testnet faucet returned HTTP ${fRes.status}`)), 200);
          }

          const server = new rpc.Server(config.paidRpcUrl || config.rpcUrl);
          const account = await server.getAccount(funder.publicKey());
          const factory = new Contract(config.channelFactoryContract);
          const salt = randomBytes(32);
          const passphrase = config.networkPassphrase || Networks.TESTNET;

          const rawTx = new TransactionBuilder(account, {
            fee: "100000",
            networkPassphrase: passphrase,
          })
            .addOperation(
              factory.call(
                "open",
                nativeToScVal(salt, { type: "bytes" }),
                nativeToScVal(config.defaultAssetContract, { type: "address" }),
                nativeToScVal(funder.publicKey(), { type: "address" }),
                nativeToScVal(Buffer.from(commitKp.rawPublicKey()), { type: "bytes" }),
                nativeToScVal(config.gatewayRecipientPublicKey, { type: "address" }),
                nativeToScVal(depositUnits, { type: "i128" }),
                nativeToScVal(10, { type: "u32" }),
              ),
            )
            .setTimeout(60)
            .build();

          const prepared = await server.prepareTransaction(rawTx);
          prepared.sign(funder);
          const sendRes = await server.sendTransaction(prepared);
          if (sendRes.status === "ERROR") {
            return c.json(jsonRpcOk(id, toolErr("Channel open transaction rejected by RPC.")), 200);
          }

          let channelId = "";
          for (let i = 0; i < 20; i++) {
            const txInfo = await server.getTransaction(sendRes.hash);
            if (txInfo.status === rpc.Api.GetTransactionStatus.SUCCESS) {
              if (txInfo.returnValue) {
                channelId = String(scValToNative(txInfo.returnValue));
              }
              break;
            }
            if (txInfo.status === rpc.Api.GetTransactionStatus.FAILED) {
              return c.json(jsonRpcOk(id, toolErr("Channel open transaction failed on-chain.")), 200);
            }
            await new Promise((r) => setTimeout(r, 1000));
          }

          if (!channelId) {
            return c.json(jsonRpcOk(id, toolErr("Timed out waiting for channel open tx.")), 200);
          }

          const onChain = await chain.getOnChainState(channelId);
          await store.registerChannelIfAbsent({
            channelId,
            network: config.network,
            token: onChain.token,
            assetCode: config.assets[0]?.code ?? "XLM",
            funder: onChain.from,
            recipient: onChain.to,
            commitmentKey: onChain.commitmentKey ?? commitKp.publicKey(),
            depositedUnits: onChain.depositedUnits.toString(),
            withdrawnUnits: onChain.withdrawnUnits.toString(),
            latestCommittedUnits: onChain.withdrawnUnits.toString(),
            latestSignatureHex: "",
            status: "OPEN",
            refundWaitingPeriodLedgers: onChain.refundWaitingPeriodLedgers,
            closeEffectiveAtLedger: null,
            closeSends: 0,
            billedUnits: "0",
            reservedUnits: "0",
            tokensMetered: 0,
            updatedAt: new Date().toISOString(),
          });

          const out = {
            channelId,
            txHash: sendRes.hash,
            network: config.network,
            depositedUnits: onChain.depositedUnits.toString(),
            commitmentPublicKey: commitKp.publicKey(),
            commitmentSecret: commitKp.secret(),
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(out, null, 2), out)), 200);
        }

        if (toolName === "inferenx_channel_status") {
          const channelId = String(args.channelId ?? "");
          if (!ContractIdSchema.safeParse(channelId).success) {
            return c.json(jsonRpcOk(id, toolErr("Invalid channelId format.")), 200);
          }
          const stored = await store.getChannel(channelId);
          if (!stored || stored.network !== config.network) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} not found.`)), 200);
          }
          const payload = {
            channelId: stored.channelId,
            network: stored.network,
            status: stored.status,
            depositedUnits: stored.depositedUnits,
            withdrawnUnits: stored.withdrawnUnits,
            latestCommittedUnits: stored.latestCommittedUnits,
            billedUnits: stored.billedUnits ?? "0",
            tokensMetered: stored.tokensMetered,
            closeEffectiveAtLedger: stored.closeEffectiveAtLedger,
            updatedAt: stored.updatedAt,
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(payload, null, 2), payload)), 200);
        }

        if (toolName === "inferenx_chat") {
          const parsed = McpChatArgsSchema.safeParse(args);
          if (!parsed.success) {
            const detail = parsed.error.issues
              .map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`)
              .join("; ");
            return c.json(
              jsonRpcOk(id, toolErr(`Invalid arguments for inferenx_chat: ${detail}`)),
              200,
            );
          }
          const {
            channelId,
            prompt,
            systemPrompt,
            maxTokens: requestedMaxTokens,
            maxCostUnits,
            authTimestamp,
            authNonce,
            authSignatureHex,
            commitmentCumulativeUnits,
            commitmentSignatureHex,
          } = parsed.data;
          const modelId =
            parsed.data.model ??
            (config.network === "testnet" ? "openrouter/free" : "openai/gpt-4o-mini");

          const model = await modelCatalog.resolveModel(modelId);
          if (!model) {
            return c.json(jsonRpcOk(id, toolErr(`Model not found: ${modelId}`)), 200);
          }
          const isFreeModel =
            model.id === "openrouter/free" ||
            model.id.endsWith(":free") ||
            (model.inputPriceUnitsPer1M === 0n && model.outputPriceUnitsPer1M === 0n);
          if (config.network === "testnet" && Boolean(config.openRouterApiKey) && !isFreeModel) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr("Only free models are accepted on Testnet (e.g. openrouter/free)."),
              ),
              200,
            );
          }

          const stored = await store.getChannel(channelId);
          if (!stored || stored.network !== config.network) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} is not registered.`)), 200);
          }
          const auth = verifyChannelAuthHeaders({
            method: "POST",
            path: "/mcp/inferenx_chat",
            channelId,
            commitmentPublicKey: stored.commitmentKey,
            body: buildMcpChatCanonicalBody({
              channelId,
              model: modelId,
              prompt,
              systemPrompt,
              maxTokens: requestedMaxTokens,
              maxCostUnits,
              authNonce,
            }),
            timestamp: authTimestamp,
            signatureHex: authSignatureHex,
          });
          if (!auth.valid) {
            return c.json(jsonRpcOk(id, toolErr(`Unauthorized: ${auth.reason}`)), 200);
          }
          if (!consumeAuthNonce(channelId, authNonce)) {
            return c.json(
              jsonRpcOk(id, toolErr("Unauthorized: replay detected (authNonce already used).")),
              200,
            );
          }
          if (stored.status !== "OPEN" || stored.closeEffectiveAtLedger !== null) {
            return c.json(
              jsonRpcOk(id, toolErr(`Channel ${channelId} is not open (${stored.status}).`)),
              200,
            );
          }

          if (commitmentCumulativeUnits && commitmentSignatureHex) {
            const amount = BigInt(commitmentCumulativeUnits);
            const verification = await chain.verifyCommitment(
              channelId,
              stored.commitmentKey,
              amount,
              commitmentSignatureHex,
            );
            if (verification.closeEffectiveAtLedger !== null) {
              await store.updateOnChainSnapshot(channelId, {
                closeEffectiveAtLedger: verification.closeEffectiveAtLedger,
                status: "CLOSING",
              });
              return c.json(
                jsonRpcOk(
                  id,
                  toolErr(
                    `Channel ${channelId} is in closing dispute window (effective ledger ${verification.closeEffectiveAtLedger}).`,
                  ),
                ),
                200,
              );
            }
            if (!verification.valid) {
              return c.json(
                jsonRpcOk(id, toolErr("Invalid commitment signature for channel.")),
                200,
              );
            }
            const cas = await store.compareAndSwapCommitment(
              channelId,
              amount,
              commitmentSignatureHex,
              0,
            );
            // Treat AMOUNT_NOT_INCREASING as idempotent success when a parallel call already committed >= amount
            if (!cas.ok && cas.reason !== "AMOUNT_NOT_INCREASING") {
              return c.json(jsonRpcOk(id, toolErr(`Commitment rejected: ${cas.reason}`)), 200);
            }
          }

          const messages = [
            ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
            { role: "user" as const, content: prompt },
          ];
          let usdPerAsset = 1;
          try {
            const quote = await fxService.getUsdPerAsset(stored.assetCode, config.network);
            usdPerAsset = quote.usdPerAsset;
          } catch (err) {
            const msg =
              err instanceof FxRateUnavailableError
                ? err.message
                : "FX rate unavailable for channel asset";
            return c.json(jsonRpcOk(id, toolErr(msg)), 200);
          }

          const promptTokensEstimate = estimateMessagesPromptTokens(messages);
          const costOf = (promptTokens: number, completionTokens: number): bigint =>
            convertUsdUnitsToAssetUnits(
              calculateTokenCostUnits(
                promptTokens,
                completionTokens,
                model.inputPriceUnitsPer1M,
                model.outputPriceUnitsPer1M,
              ),
              usdPerAsset,
            );
          let costLimit: RequestCostLimit | undefined;
          if (maxCostUnits !== undefined) {
            const planned = RequestCostLimit.plan({
              maxCostUnits: BigInt(maxCostUnits),
              promptTokensEstimate,
              requestedMaxTokens,
              cost: costOf,
            });
            if (!planned.ok) {
              return c.json(
                jsonRpcOk(id, toolErr(formatCostLimitNotice(planned.notice), planned.notice)),
                200,
              );
            }
            costLimit = planned.limit;
          }
          const maxTokens = costLimit?.maxTokens ?? requestedMaxTokens;
          const turnCostUnits = costOf(promptTokensEstimate, maxTokens);

          const reservationId = randomUUID();
          const reservation = await store.reserveBudget(channelId, turnCostUnits, reservationId);
          if (!reservation.ok) {
            const cur = reservation.record ?? stored;
            const needed =
              BigInt(cur.billedUnits ?? "0") + BigInt(cur.reservedUnits ?? "0") + turnCostUnits;
            const paymentRequiredDetails = {
              code: "PAYMENT_REQUIRED",
              channelId,
              assetCode: cur.assetCode === "NATIVE" ? "XLM" : cur.assetCode,
              requiredUnits: needed.toString(),
              currentCommittedUnits: cur.latestCommittedUnits,
              billedUnits: cur.billedUnits ?? "0",
              signingFormat:
                "Simulate Soroban Channel::prepare_commitment(i128(requiredUnits)) on channelId and Ed25519-sign the returned bytes with your commitmentSecret, then pass commitmentCumulativeUnits + commitmentSignatureHex (or POST /v1/channels/<channelId>/commit).",
              localSignerTip:
                "For automatic zero-manual-signing without exposing secrets in LLM context, connect via the local stdio MCP server: npx @inferenx/mcp-server.",
            };
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  `Payment required:\n${JSON.stringify(paymentRequiredDetails, null, 2)}`,
                  paymentRequiredDetails,
                ),
              ),
              200,
            );
          }

          let result: Awaited<ReturnType<typeof runNonStreamingCompletion>>;
          try {
            result = await runNonStreamingCompletion({
              channelId,
              model,
              request: { model: model.id, messages, maxTokens },
              promptTokensEstimate,
              reservedUnits: turnCostUnits,
              usdPerAsset,
              store,
              upstream,
              receiptSigner,
              reservationId,
              drain: deps.drain,
              costLimit,
            });
          } catch (upstreamErr) {
            const rawMsg = upstreamErr instanceof Error ? upstreamErr.message : String(upstreamErr);
            const retryable =
              /429|500|502|503|504|timeout|timed out|fetch failed|econnreset|upstream/i.test(rawMsg);
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  retryable
                    ? `Upstream inference provider error (retryable): ${rawMsg.slice(0, 220)}`
                    : `Inference request failed: ${rawMsg.slice(0, 220)}`,
                  { retryable, model: model.id, channelId },
                ),
              ),
              200,
            );
          }

          const choices = result.body.choices as Array<{
            message?: { content?: string };
            finish_reason?: string | null;
          }>;
          const answerText = (choices?.[0]?.message?.content ?? "").trim();
          const finishReason = choices?.[0]?.finish_reason ?? "stop";
          const usage = (result.body.usage ?? {}) as {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
            completion_tokens_details?: { reasoning_tokens?: number };
          };
          const reasoningTokens = usage.completion_tokens_details?.reasoning_tokens ?? 0;
          const updatedCh = (await store.getChannel(channelId)) ?? stored;
          const displayAsset = updatedCh.assetCode === "NATIVE" ? "XLM" : updatedCh.assetCode;
          const deposited = BigInt(updatedCh.depositedUnits);
          const committed = BigInt(updatedCh.latestCommittedUnits);
          const billedTotal = BigInt(updatedCh.billedUnits ?? "0");
          const remainingDeposit = deposited > committed ? deposited - committed : 0n;
          const costUnits = BigInt(result.receipt.costUnits);
          const tokenBreakdown =
            reasoningTokens > 0
              ? `${usage.prompt_tokens ?? 0} prompt + ${usage.completion_tokens ?? 0} completion (incl. ${reasoningTokens} reasoning) = ${usage.total_tokens ?? 0} total`
              : `${usage.prompt_tokens ?? 0} prompt + ${usage.completion_tokens ?? 0} completion = ${usage.total_tokens ?? 0} total`;
          const costLimitNotice = result.body.inferenx_cost_limit as CostLimitNotice | undefined;
          const emptyAnswerWarning =
            answerText.length === 0 && !costLimitNotice
              ? `Warning: ${model.id} returned empty visible text (finish_reason=${finishReason}). Reasoning models may exhaust maxTokens on internal thinking — try increasing maxTokens or selecting a model with reasonsHeavily=false.`
              : null;
          const receiptSummary = [
            answerText ||
              (costLimitNotice
                ? "[No visible text: the cost limit was used up before the model wrote an answer. Reasoning models think first, so try a higher limit or a model with reasonsHeavily=false.]"
                : `[No visible text returned — ${emptyAnswerWarning}]`),
            ...(costLimitNotice
              ? ["", "---", "**Cost limit**", formatCostLimitNotice(costLimitNotice)]
              : []),
            "",
            "---",
            "**Inferenx Metering & Signed Ed25519 Receipt**",
            `- **Model:** \`${model.id}\` · **Channel:** \`${channelId}\``,
            `- **Tokens:** ${tokenBreakdown}`,
            `- **Turn Cost:** ${costUnits.toString()} units (${formatBaseUnitsToDecimal(costUnits)} ${displayAsset})`,
            `- **Channel Totals:** billed=${billedTotal.toString()} · committed=${committed.toString()} · remaining_deposit=${remainingDeposit.toString()} units (${formatBaseUnitsToDecimal(remainingDeposit)} ${displayAsset})`,
            ...(committed > billedTotal
              ? [
                  `- **Close Tip:** committed (${committed.toString()}) > billed (${billedTotal.toString()}). Surplus carries forward to future turns, or pass \`finalCommitmentUnits="${billedTotal.toString()}"\` + signature to \`inferenx_close_channel\` to settle exact billed units.`,
                ]
              : []),
            ...(billedTotal > committed
              ? [
                  `- **Payment Due Before Close:** billed (${billedTotal.toString()}) > committed (${committed.toString()}). Sign a final commitment for >= ${billedTotal.toString()} units before closing.`,
                ]
              : []),
            `- **Receipt ID:** \`${result.receipt.requestId}\``,
            `- **Gateway Public Key:** \`${result.receipt.gatewayPublicKey}\``,
            `- **Ed25519 Signature:** \`${result.receipt.gatewaySignature}\``,
          ].join("\n");

          return c.json(
            jsonRpcOk(
              id,
              toolOk(receiptSummary, {
                channelId,
                model: model.id,
                answer: answerText,
                assetCode: displayAsset,
                finishReason,
                ...(emptyAnswerWarning ? { warning: emptyAnswerWarning } : {}),
                ...(costLimitNotice ? { costLimit: costLimitNotice } : {}),
                billedUnitsTotal: billedTotal.toString(),
                committedUnitsTotal: committed.toString(),
                remainingDepositUnits: remainingDeposit.toString(),
                receipt: result.receipt,
                usage: result.body.usage,
              }),
            ),
            200,
          );
        }

        if (toolName === "inferenx_settle_channel") {
          const parsed = McpAuthChannelArgsSchema.safeParse(args);
          if (!parsed.success) {
            const detail = parsed.error.issues
              .map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`)
              .join("; ");
            return c.json(
              jsonRpcOk(id, toolErr(`Invalid arguments for inferenx_settle_channel: ${detail}`)),
              200,
            );
          }
          const { channelId, authTimestamp, authNonce, authSignatureHex } = parsed.data;
          const stored = await store.getChannel(channelId);
          if (!stored || stored.network !== config.network) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} not found.`)), 200);
          }
          const auth = verifyChannelAuthHeaders({
            method: "POST",
            path: "/mcp/inferenx_settle_channel",
            channelId,
            commitmentPublicKey: stored.commitmentKey,
            body: buildMcpSettleCanonicalBody({ channelId, authNonce }),
            timestamp: authTimestamp,
            signatureHex: authSignatureHex,
          });
          if (!auth.valid) {
            return c.json(jsonRpcOk(id, toolErr(`Unauthorized: ${auth.reason}`)), 200);
          }
          if (!consumeAuthNonce(channelId, authNonce)) {
            return c.json(
              jsonRpcOk(id, toolErr("Unauthorized: replay detected (authNonce already used).")),
              200,
            );
          }
          if (stored.status !== "OPEN") {
            return c.json(
              jsonRpcOk(id, toolErr(`Channel ${channelId} is not open (${stored.status}).`)),
              200,
            );
          }
          const latest = BigInt(stored.latestCommittedUnits);
          const withdrawn = BigInt(stored.withdrawnUnits);
          const billed = BigInt(stored.billedUnits ?? "0");
          if (latest <= withdrawn || !stored.latestSignatureHex) {
            return c.json(
              jsonRpcOk(id, toolOk("No unsettled delta to sweep.", { settled: false, channelId })),
              200,
            );
          }
          if (billed <= withdrawn) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  "Nothing billed above withdrawnUnits to settle. Close the channel cooperatively to refund unused pre-committed funds.",
                ),
              ),
              200,
            );
          }
          const unsettledDelta = latest - withdrawn;
          if (unsettledDelta < config.autoSettleThresholdUnits) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  `Unsettled delta (${unsettledDelta}) is below minimum settle threshold (${config.autoSettleThresholdUnits}); close the channel to settle smaller balances.`,
                ),
              ),
              200,
            );
          }
          const txRes = await chain.settleChannel(channelId, latest, stored.latestSignatureHex);
          await store.recordSettle(channelId, latest, {
            type: "settle",
            channelId,
            assetCode: stored.assetCode,
            amountUnits: (latest - withdrawn).toString(),
            txHash: txRes.txHash,
            explorerUrl: txRes.explorerUrl,
            timestamp: new Date().toISOString(),
          });
          const out = {
            ok: true,
            channelId,
            settledDeltaUnits: (latest - withdrawn).toString(),
            txHash: txRes.txHash,
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(out, null, 2), out)), 200);
        }

        if (toolName === "inferenx_close_channel") {
          const parsed = McpCloseChannelArgsSchema.safeParse(args);
          if (!parsed.success) {
            const detail = parsed.error.issues
              .map((i) => `${i.path.join(".") || "arguments"}: ${i.message}`)
              .join("; ");
            return c.json(
              jsonRpcOk(id, toolErr(`Invalid arguments for inferenx_close_channel: ${detail}`)),
              200,
            );
          }
          const {
            channelId,
            authTimestamp,
            authNonce,
            authSignatureHex,
            finalCommitmentUnits,
            finalCommitmentSignatureHex,
          } = parsed.data;
          const existing = await store.getChannel(channelId);
          if (!existing || existing.network !== config.network) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} not found.`)), 200);
          }
          const auth = verifyChannelAuthHeaders({
            method: "POST",
            path: "/mcp/inferenx_close_channel",
            channelId,
            commitmentPublicKey: existing.commitmentKey,
            body: buildMcpCloseCanonicalBody({ channelId, finalCommitmentUnits, authNonce }),
            timestamp: authTimestamp,
            signatureHex: authSignatureHex,
          });
          if (!auth.valid) {
            return c.json(jsonRpcOk(id, toolErr(`Unauthorized: ${auth.reason}`)), 200);
          }
          if (!consumeAuthNonce(channelId, authNonce)) {
            return c.json(
              jsonRpcOk(id, toolErr("Unauthorized: replay detected (authNonce already used).")),
              200,
            );
          }

          let closeAmountOverride: bigint | null = null;
          let closeSigOverride: string | null = null;
          const existingBilled = BigInt(existing.billedUnits ?? "0");
          const existingCommitted = BigInt(existing.latestCommittedUnits);
          if (finalCommitmentUnits && finalCommitmentSignatureHex) {
            const requestedFinal = BigInt(finalCommitmentUnits);
            const withdrawn = BigInt(existing.withdrawnUnits);
            const deposited = BigInt(existing.depositedUnits);
            const minRequired = existingBilled > withdrawn ? existingBilled : withdrawn;
            if (requestedFinal < minRequired) {
              return c.json(
                jsonRpcOk(
                  id,
                  toolErr(
                    `finalCommitmentUnits (${requestedFinal.toString()}) must be >= max(billedUnits=${existingBilled.toString()}, withdrawnUnits=${withdrawn.toString()}).`,
                  ),
                ),
                200,
              );
            }
            if (requestedFinal > deposited) {
              return c.json(
                jsonRpcOk(
                  id,
                  toolErr(
                    `finalCommitmentUnits (${requestedFinal.toString()}) exceeds channel deposit (${deposited.toString()}).`,
                  ),
                ),
                200,
              );
            }
            const verified = await chain.verifyCommitment(
              channelId,
              existing.commitmentKey,
              requestedFinal,
              finalCommitmentSignatureHex,
            );
            if (!verified.valid) {
              return c.json(
                jsonRpcOk(id, toolErr("Invalid finalCommitmentSignatureHex for channel close.")),
                200,
              );
            }
            closeAmountOverride = requestedFinal;
            closeSigOverride = finalCommitmentSignatureHex;
          } else if (existingBilled > existingCommitted) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(
                  `Cannot close with unpaid balance: billedUnits (${existingBilled.toString()}) > latestCommittedUnits (${existingCommitted.toString()}). Sign and pass finalCommitmentUnits="${existingBilled.toString()}" + finalCommitmentSignatureHex.`,
                  {
                    code: "UNPAID_BALANCE_REQUIRES_COMMITMENT",
                    requiredUnits: existingBilled.toString(),
                    currentCommittedUnits: existingCommitted.toString(),
                  },
                ),
              ),
              200,
            );
          }

          const live = await store.releaseExpiredReservations(channelId);
          if (BigInt(live?.reservedUnits ?? "0") > 0n) {
            return c.json(
              jsonRpcOk(id, toolErr(STREAM_IN_FLIGHT_MESSAGE)),
              200,
            );
          }

          const prep = await store.prepareClose(channelId, config.maxCloseSends, Boolean(closeSigOverride));
          if (!prep.ok) {
            if (prep.reason === "ALREADY_CLOSED") {
              return c.json(
                jsonRpcOk(
                  id,
                  toolOk("Channel already closed.", { alreadyClosed: true, channelId }),
                ),
                200,
              );
            }
            if (prep.reason === "NO_SIGNED_COMMITMENT" && !closeSigOverride) {
              return c.json(
                jsonRpcOk(
                  id,
                  toolErr(
                    "Cannot close with zero signed commitments; pass finalCommitmentUnits='0' + finalCommitmentSignatureHex to close an unused channel.",
                  ),
                ),
                200,
              );
            }
            return c.json(jsonRpcOk(id, toolErr(`Close rejected: ${prep.reason}`)), 200);
          }
          const snapshot = prep.record;
          const finalAmount = closeAmountOverride ?? BigInt(snapshot.latestCommittedUnits);
          const finalSig = closeSigOverride ?? snapshot.latestSignatureHex;
          let txRes: Awaited<ReturnType<typeof chain.closeChannel>>;
          try {
            txRes = await chain.closeChannel(channelId, finalAmount, finalSig);
          } catch (closeErr) {
            await store.restoreOpen(channelId);
            throw closeErr;
          }
          await store.recordClose(channelId, finalAmount, {
            type: "close",
            channelId,
            assetCode: snapshot.assetCode,
            amountUnits: finalAmount.toString(),
            txHash: txRes.txHash,
            explorerUrl: txRes.explorerUrl,
            timestamp: new Date().toISOString(),
          });
          const out = {
            ok: true,
            channelId,
            status: "CLOSED",
            billedUnits: snapshot.billedUnits ?? "0",
            finalWithdrawnUnits: finalAmount.toString(),
            txHash: txRes.txHash,
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(out, null, 2), out)), 200);
        }

        return c.json(jsonRpcErr(id, -32601, `Unknown tool: ${toolName}`), 200);
      } catch (err) {
        console.error("[inferenx-mcp] Tool call failed:", err);
        if (err instanceof ChainUnavailableError) {
          return c.json(
            jsonRpcOk(id, toolErr(err.message, { code: "CHAIN_UNAVAILABLE", retryable: true })),
            200,
          );
        }
        return c.json(
          jsonRpcOk(id, toolErr("Tool execution failed due to an internal error.")),
          200,
        );
      }
    }

    return c.json(jsonRpcErr(id, -32601, `Method not found: ${method}`), 200);
  });
}
