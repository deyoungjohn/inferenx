import { randomBytes } from "node:crypto";
import {
  ContractIdSchema,
  UnitsStringSchema,
  calculateTokenCostUnits,
  formatBaseUnitsToDecimal,
  parseDecimalToUnits,
  verifyChannelAuthHeaders,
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
import type { ChainChannelService } from "./chain-channel.js";
import type { GatewayConfig } from "./config.js";
import {
  FxRateUnavailableError,
  StellarDexFxService,
  convertUsdUnitsToAssetUnits,
  type FxRateService,
} from "./fx.js";
import { type ModelCatalog, serializeModelPricing } from "./models.js";
import { runNonStreamingCompletion } from "./sse-meter.js";
import type { ChannelStore } from "./store.js";
import { estimateMessagesPromptTokens, type UpstreamProvider } from "./upstream.js";

export interface McpHttpDeps {
  config: GatewayConfig;
  store: ChannelStore;
  chain: ChainChannelService;
  upstream: UpstreamProvider;
  modelCatalog: ModelCatalog;
  receiptSigner: Keypair;
  fxService?: FxRateService;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = { name: "inferenx-mcp", version: "0.1.0" };

const McpChatArgsSchema = z.object({
  channelId: ContractIdSchema,
  prompt: z.string().trim().min(1).max(32_000),
  model: z.string().min(1).optional(),
  systemPrompt: z.string().max(8_000).optional(),
  maxTokens: z.number().int().min(1).max(32_768).default(512),
  authTimestamp: z.string().regex(/^\d+$/),
  authSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i),
  commitmentCumulativeUnits: UnitsStringSchema.optional(),
  commitmentSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i).optional(),
});

const McpAuthChannelArgsSchema = z.object({
  channelId: ContractIdSchema,
  authTimestamp: z.string().regex(/^\d+$/),
  authSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i),
});

const McpCloseChannelArgsSchema = McpAuthChannelArgsSchema.extend({
  finalCommitmentUnits: UnitsStringSchema.optional(),
  finalCommitmentSignatureHex: z.string().regex(/^[0-9a-f]{128}$/i).optional(),
});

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
          authTimestamp: {
            type: "string",
            description: "Unix epoch milliseconds signed for proof-of-possession.",
          },
          authSignatureHex: {
            type: "string",
            description:
              "64-byte hex ed25519 signature over inferenx:auth:v2:POST:/mcp/inferenx_chat:<channelId>:<authTimestamp>:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855.",
          },
          commitmentCumulativeUnits: {
            type: "string",
            description: "Optional pre-signed cumulative commitment amount in base units.",
          },
          commitmentSignatureHex: {
            type: "string",
            description: "Optional 64-byte hex ed25519 signature for commitmentCumulativeUnits.",
          },
        },
        required: ["channelId", "prompt", "authTimestamp", "authSignatureHex"],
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
          authSignatureHex: {
            type: "string",
            description:
              "64-byte hex ed25519 signature over inferenx:auth:v2:POST:/mcp/inferenx_settle_channel:<channelId>:<authTimestamp>:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855.",
          },
        },
        required: ["channelId", "authTimestamp", "authSignatureHex"],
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
          authSignatureHex: {
            type: "string",
            description:
              "64-byte hex ed25519 signature over inferenx:auth:v2:POST:/mcp/inferenx_close_channel:<channelId>:<authTimestamp>:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855.",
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
        required: ["channelId", "authTimestamp", "authSignatureHex"],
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

  app.get("/mcp", (c) => {
    return c.json({
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      protocolVersion: PROTOCOL_VERSION,
      transport: "streamable-http",
      endpoint: "/mcp",
      network: config.network,
      tools: buildToolList(config.network === "testnet").map((t) => t.name),
    });
  });

  app.delete("/mcp", (c) => c.body(null, 204));

  app.post("/mcp", async (c) => {
    const raw = (await c.req.json().catch(() => null)) as JsonRpcRequest | null;
    if (!raw || typeof raw !== "object" || raw.jsonrpc !== "2.0" || !raw.method) {
      return c.json(jsonRpcErr(null, -32600, "Invalid JSON-RPC 2.0 request"), 400);
    }

    const { id, method, params = {} } = raw;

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
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(info, null, 2), info)), 200);
        }

        if (toolName === "inferenx_list_models") {
          const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 100);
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
          const payload = { network: config.network, count: items.length, models: items };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(payload, null, 2), payload)), 200);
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
            return c.json(
              jsonRpcOk(id, toolErr("Invalid arguments for inferenx_chat.")),
              200,
            );
          }
          const {
            channelId,
            prompt,
            systemPrompt,
            maxTokens,
            authTimestamp,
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
            timestamp: authTimestamp,
            signatureHex: authSignatureHex,
          });
          if (!auth.valid) {
            return c.json(jsonRpcOk(id, toolErr(`Unauthorized: ${auth.reason}`)), 200);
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
            if (!cas.ok) {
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
          const turnCostUnits = convertUsdUnitsToAssetUnits(
            calculateTokenCostUnits(
              promptTokensEstimate,
              maxTokens,
              model.inputPriceUnitsPer1M,
              model.outputPriceUnitsPer1M,
            ),
            usdPerAsset,
          );

          const reservation = await store.reserveBudget(channelId, turnCostUnits);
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

          const result = await runNonStreamingCompletion({
            channelId,
            model,
            request: { model: model.id, messages, maxTokens },
            promptTokensEstimate,
            reservedUnits: turnCostUnits,
            usdPerAsset,
            store,
            upstream,
            receiptSigner,
          });

          const choices = result.body.choices as Array<{ message?: { content?: string } }>;
          const answerText = (choices?.[0]?.message?.content ?? "").trim();
          const usage = (result.body.usage ?? {}) as {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
          const updatedCh = (await store.getChannel(channelId)) ?? stored;
          const displayAsset = updatedCh.assetCode === "NATIVE" ? "XLM" : updatedCh.assetCode;
          const deposited = BigInt(updatedCh.depositedUnits);
          const committed = BigInt(updatedCh.latestCommittedUnits);
          const billedTotal = BigInt(updatedCh.billedUnits ?? "0");
          const remainingDeposit = deposited > committed ? deposited - committed : 0n;
          const costUnits = BigInt(result.receipt.costUnits);
          const receiptSummary = [
            answerText,
            "",
            "---",
            "**Inferenx Metering & Signed Ed25519 Receipt**",
            `- **Model:** \`${model.id}\` · **Channel:** \`${channelId}\``,
            `- **Tokens:** ${usage.prompt_tokens ?? 0} prompt + ${usage.completion_tokens ?? 0} completion = ${usage.total_tokens ?? 0} total`,
            `- **Turn Cost:** ${costUnits.toString()} units (${formatBaseUnitsToDecimal(costUnits)} ${displayAsset})`,
            `- **Channel Totals:** billed=${billedTotal.toString()} · committed=${committed.toString()} · remaining_deposit=${remainingDeposit.toString()} units (${formatBaseUnitsToDecimal(remainingDeposit)} ${displayAsset})`,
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
                assetCode: displayAsset,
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
            return c.json(
              jsonRpcOk(id, toolErr("Invalid arguments for inferenx_settle_channel.")),
              200,
            );
          }
          const { channelId, authTimestamp, authSignatureHex } = parsed.data;
          const stored = await store.getChannel(channelId);
          if (!stored || stored.network !== config.network) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} not found.`)), 200);
          }
          const auth = verifyChannelAuthHeaders({
            method: "POST",
            path: "/mcp/inferenx_settle_channel",
            channelId,
            commitmentPublicKey: stored.commitmentKey,
            timestamp: authTimestamp,
            signatureHex: authSignatureHex,
          });
          if (!auth.valid) {
            return c.json(jsonRpcOk(id, toolErr(`Unauthorized: ${auth.reason}`)), 200);
          }
          if (stored.status !== "OPEN") {
            return c.json(
              jsonRpcOk(id, toolErr(`Channel ${channelId} is not open (${stored.status}).`)),
              200,
            );
          }
          const latest = BigInt(stored.latestCommittedUnits);
          const withdrawn = BigInt(stored.withdrawnUnits);
          if (latest <= withdrawn || !stored.latestSignatureHex) {
            return c.json(
              jsonRpcOk(id, toolOk("No unsettled delta to sweep.", { settled: false, channelId })),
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
            return c.json(
              jsonRpcOk(id, toolErr("Invalid arguments for inferenx_close_channel.")),
              200,
            );
          }
          const {
            channelId,
            authTimestamp,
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
            timestamp: authTimestamp,
            signatureHex: authSignatureHex,
          });
          if (!auth.valid) {
            return c.json(jsonRpcOk(id, toolErr(`Unauthorized: ${auth.reason}`)), 200);
          }

          let closeAmountOverride: bigint | null = null;
          let closeSigOverride: string | null = null;
          if (finalCommitmentUnits && finalCommitmentSignatureHex) {
            const requestedFinal = BigInt(finalCommitmentUnits);
            const billed = BigInt(existing.billedUnits ?? "0");
            const withdrawn = BigInt(existing.withdrawnUnits);
            const deposited = BigInt(existing.depositedUnits);
            const minRequired = billed > withdrawn ? billed : withdrawn;
            if (requestedFinal < minRequired) {
              return c.json(
                jsonRpcOk(
                  id,
                  toolErr(
                    `finalCommitmentUnits (${requestedFinal.toString()}) must be >= max(billedUnits=${billed.toString()}, withdrawnUnits=${withdrawn.toString()}).`,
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
          }

          const prep = await store.prepareClose(channelId, config.maxCloseSends);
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
                jsonRpcOk(id, toolErr("Cannot close with zero signed commitments.")),
                200,
              );
            }
            return c.json(jsonRpcOk(id, toolErr(`Close rejected: ${prep.reason}`)), 200);
          }
          const snapshot = prep.record;
          const finalAmount = closeAmountOverride ?? BigInt(snapshot.latestCommittedUnits);
          const finalSig = closeSigOverride ?? snapshot.latestSignatureHex;
          const txRes = await chain.closeChannel(
            channelId,
            finalAmount,
            finalSig,
          );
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
        return c.json(
          jsonRpcOk(id, toolErr("Tool execution failed due to an internal error.")),
          200,
        );
      }
    }

    return c.json(jsonRpcErr(id, -32601, `Method not found: ${method}`), 200);
  });
}
