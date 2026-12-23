import { randomBytes } from "node:crypto";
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
import { calculateTokenCostUnits } from "@inferenx/shared";
import type { Hono } from "hono";
import type { ChainChannelService } from "./chain-channel.js";
import type { GatewayConfig } from "./config.js";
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
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = { name: "inferenx-mcp", version: "0.1.0" };
const SIMULATION_DUMMY_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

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
              "Zero-setup Testnet sandbox helper: funds an ephemeral Testnet wallet via faucet, opens a 1-way payment channel on-chain, registers it with the gateway, and returns channelId + commitmentSecret so the agent can immediately call inferenx_chat.",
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
        "Run a pay-per-token LLM completion over an open Inferenx payment channel. Returns the clean final answer in content and separates billing/receipt telemetry into structuredContent.",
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
            description: "Optional maximum output tokens (default 512).",
          },
          commitmentSecret: {
            type: "string",
            description:
              "Optional S... commitment secret key to auto-authorize the turn commitment if the channel needs additional prepaid credit.",
          },
        },
        required: ["channelId", "prompt"],
      },
    },
    {
      name: "inferenx_settle_channel",
      description:
        "Trigger incremental on-chain settle() on an open channel without closing it.",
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
      name: "inferenx_close_channel",
      description:
        "Cooperatively close an Inferenx payment channel, settling earned funds and refunding the remaining deposit to the funder.",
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
  ];
  return tools;
}

async function signCommitmentRpc(
  config: GatewayConfig,
  channelId: string,
  cumulativeAmountUnits: bigint,
  commitmentKeypair: Keypair,
): Promise<string> {
  const server = new rpc.Server(config.rpcUrl);
  const ch = new Contract(channelId);
  const dummy = new Account(SIMULATION_DUMMY_ACCOUNT, "0");
  const simTx = new TransactionBuilder(dummy, {
    fee: "100",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      ch.call("prepare_commitment", nativeToScVal(cumulativeAmountUnits, { type: "i128" })),
    )
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(simTx);
  if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
    throw new Error(
      `prepare_commitment failed: ${rpc.Api.isSimulationError(sim) ? sim.error : "missing retval"}`,
    );
  }
  const rawBytes = scValToNative(sim.result.retval) as Uint8Array;
  const sig = commitmentKeypair.sign(Buffer.from(rawBytes));
  return Buffer.from(sig).toString("hex");
}

function parseDecimalToUnits(decimalStr: string): bigint {
  const cleaned = decimalStr.trim();
  const [wholePart = "0", fracPart = ""] = cleaned.split(".");
  const whole = BigInt(wholePart || "0");
  const frac = BigInt(fracPart.padEnd(7, "0").slice(0, 7));
  return whole * 10_000_000n + frac;
}

function jsonRpcOk(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcErr(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function toolOk(text: string, structuredContent?: Record<string, unknown>) {
  return {
    content: [{ type: "text", text }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

function toolErr(message: string) {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

/**
 * Mounts a stateless MCP 2025-03-26 Streamable HTTP endpoint at `/mcp`
 * so any remote MCP client (Claude Code, Cursor, Windsurf, OpenAI Agents, etc.)
 * can connect directly with a single URL and zero repo cloning.
 */
export function registerMcpHttpRoutes(app: Hono, deps: McpHttpDeps): void {
  const { config, store, chain, upstream, modelCatalog, receiptSigner } = deps;

  app.get("/mcp", (c) => {
    return c.json(
      {
        name: SERVER_INFO.name,
        version: SERVER_INFO.version,
        protocolVersion: PROTOCOL_VERSION,
        transport: "streamable-http",
        network: config.network,
        endpoint: "/mcp",
        usage: "Send MCP JSON-RPC 2.0 requests via POST /mcp (initialize, tools/list, tools/call).",
      },
      200,
    );
  });

  app.delete("/mcp", (c) => c.body(null, 200));

  app.post("/mcp", async (c) => {
    const body = (await c.req.json().catch(() => null)) as JsonRpcRequest | null;
    if (!body || typeof body.method !== "string") {
      return c.json(jsonRpcErr(null, -32600, "Invalid JSON-RPC request"), 400);
    }

    const id = body.id ?? null;
    const method = body.method;
    const params = body.params ?? {};

    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return c.body(null, 202);
    }

    if (method === "ping") {
      return c.json(jsonRpcOk(id, {}), 200);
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

    if (method === "tools/list") {
      return c.json(jsonRpcOk(id, { tools: buildToolList(config.network === "testnet") }), 200);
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
          const limit = Math.min(100, Math.max(1, Number(args.limit ?? 20)));
          const onlyFree =
            typeof args.onlyFree === "boolean" ? args.onlyFree : config.network === "testnet";
          const all = await modelCatalog.listModels();
          const filtered = onlyFree
            ? all.filter(
                (m) =>
                  m.id === "openrouter/free" ||
                  m.id.endsWith(":free") ||
                  (m.inputPriceUnitsPer1M === 0n && m.outputPriceUnitsPer1M === 0n),
              )
            : all;
          const items = filtered
            .filter((m) => !m.id.startsWith("~") && !m.id.startsWith("scaledown/toolcall"))
            .slice(0, limit)
            .map(serializeModelPricing);
          return c.json(
            jsonRpcOk(
              id,
              toolOk(JSON.stringify({ network: config.network, count: items.length, models: items }, null, 2), {
                network: config.network,
                count: items.length,
                models: items,
              }),
            ),
            200,
          );
        }

        if (toolName === "inferenx_open_testnet_channel") {
          if (config.network !== "testnet") {
            return c.json(
              jsonRpcOk(id, toolErr("inferenx_open_testnet_channel is only available on Testnet.")),
              200,
            );
          }
          const faucetUrl = process.env.FAUCET_URL?.trim();
          if (!faucetUrl) {
            return c.json(
              jsonRpcOk(id, toolErr("FAUCET_URL is not configured on this gateway.")),
              200,
            );
          }
          const depositUnits = parseDecimalToUnits(String(args.depositDecimal ?? "1.0"));
          if (depositUnits <= 0n || depositUnits > config.maxChannelDepositUnits) {
            return c.json(
              jsonRpcOk(
                id,
                toolErr(`Deposit must be > 0 and <= ${config.maxChannelDepositUnits.toString()} units.`),
              ),
              200,
            );
          }

          const funder = Keypair.random();
          const commitKp = Keypair.random();
          const fRes = await fetch(`${faucetUrl}?addr=${encodeURIComponent(funder.publicKey())}`);
          if (!fRes.ok) {
            return c.json(jsonRpcOk(id, toolErr(`Testnet faucet failed (${fRes.status}).`)), 200);
          }

          const server = new rpc.Server(config.rpcUrl);
          const account = await server.getAccount(funder.publicKey());
          const factory = new Contract(config.channelFactoryContract);
          const salt = new Uint8Array(randomBytes(32));

          const rawTx = new TransactionBuilder(account, {
            fee: "100",
            networkPassphrase: Networks.TESTNET,
          })
            .addOperation(
              factory.call(
                "open",
                nativeToScVal(salt, { type: "bytes" }),
                nativeToScVal(config.defaultAssetContract, { type: "address" }),
                nativeToScVal(funder.publicKey(), { type: "address" }),
                nativeToScVal(commitKp.rawPublicKey(), { type: "bytes" }),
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
            return c.json(jsonRpcOk(id, toolErr("Channel open transaction submission failed.")), 200);
          }

          let channelId = "";
          for (let i = 0; i < 30; i += 1) {
            const st = await server.getTransaction(sendRes.hash);
            if (st.status === rpc.Api.GetTransactionStatus.SUCCESS && st.returnValue) {
              channelId = String(scValToNative(st.returnValue));
              break;
            }
            if (st.status === rpc.Api.GetTransactionStatus.FAILED) {
              return c.json(jsonRpcOk(id, toolErr(`Channel open tx failed (${sendRes.hash}).`)), 200);
            }
            await new Promise((r) => setTimeout(r, 1500));
          }
          if (!channelId) {
            return c.json(jsonRpcOk(id, toolErr("Timed out waiting for channel confirmation.")), 200);
          }

          const onChain = await chain.getOnChainState(channelId);
          await store.registerChannel({
            channelId,
            network: config.network,
            token: onChain.token,
            assetCode: "NATIVE",
            funder: onChain.from,
            recipient: onChain.to,
            commitmentKey: commitKp.publicKey(),
            depositedUnits: onChain.depositedUnits.toString(),
            withdrawnUnits: onChain.withdrawnUnits.toString(),
            latestCommittedUnits: onChain.withdrawnUnits.toString(),
            latestSignatureHex: "",
            status: "OPEN",
            refundWaitingPeriodLedgers: onChain.refundWaitingPeriodLedgers,
            closeEffectiveAtLedger: null,
            closeSends: 0,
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
          const stored = await store.getChannel(channelId);
          if (!stored) {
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
            updatedAt: stored.updatedAt,
          };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(payload, null, 2), payload)), 200);
        }

        if (toolName === "inferenx_chat") {
          const channelId = String(args.channelId ?? "");
          const prompt = String(args.prompt ?? "").trim();
          const modelId = String(
            args.model ?? (config.network === "testnet" ? "openrouter/free" : "openai/gpt-4o-mini"),
          );
          const systemPrompt = typeof args.systemPrompt === "string" ? args.systemPrompt : undefined;
          const maxTokens = typeof args.maxTokens === "number" ? args.maxTokens : 512;
          const commitmentSecret =
            typeof args.commitmentSecret === "string" ? args.commitmentSecret.trim() : "";

          if (!channelId || !prompt) {
            return c.json(jsonRpcOk(id, toolErr("Both channelId and prompt are required.")), 200);
          }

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
              jsonRpcOk(id, toolErr("Only free models are accepted on Testnet (e.g. openrouter/free).")),
              200,
            );
          }

          const stored = await store.getChannel(channelId);
          if (!stored) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} is not registered.`)), 200);
          }
          if (stored.status !== "OPEN") {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} is ${stored.status}.`)), 200);
          }

          const messages = [
            ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
            { role: "user" as const, content: prompt },
          ];
          const promptTokensEstimate = estimateMessagesPromptTokens(messages);
          const turnCostUnits = calculateTokenCostUnits(
            promptTokensEstimate,
            maxTokens,
            model.inputPriceUnitsPer1M,
            model.outputPriceUnitsPer1M,
          );
          const billedUnits = BigInt(stored.billedUnits ?? "0");
          const committedUnits = BigInt(stored.latestCommittedUnits);
          const requiredCumulative = billedUnits + turnCostUnits;

          if (committedUnits < requiredCumulative) {
            if (!commitmentSecret) {
              return c.json(
                jsonRpcOk(
                  id,
                  toolErr(
                    `Payment required: channel needs cumulative commitment >= ${requiredCumulative.toString()} units (current=${committedUnits.toString()}). Submit POST /v1/channels/${channelId}/commit or pass commitmentSecret.`,
                  ),
                ),
                200,
              );
            }
            const kp = Keypair.fromSecret(commitmentSecret);
            const sigHex = await signCommitmentRpc(config, channelId, requiredCumulative, kp);
            const verification = await chain.verifyCommitment(
              channelId,
              stored.commitmentKey,
              requiredCumulative,
              sigHex,
            );
            if (!verification.valid) {
              return c.json(
                jsonRpcOk(id, toolErr(verification.reason ?? "Invalid commitment signature for channel.")),
                200,
              );
            }
            const cas = await store.compareAndSwapCommitment(channelId, requiredCumulative, sigHex, 0);
            if (!cas.ok) {
              return c.json(jsonRpcOk(id, toolErr(`Commitment rejected: ${cas.reason}`)), 200);
            }
          }

          const result = await runNonStreamingCompletion({
            channelId,
            model,
            request: { model: model.id, messages, maxTokens },
            promptTokensEstimate,
            store,
            upstream,
            receiptSigner,
          });

          const choices = result.body.choices as Array<{ message?: { content?: string } }>;
          const answerText = (choices?.[0]?.message?.content ?? "").trim();

          return c.json(
            jsonRpcOk(
              id,
              toolOk(answerText, {
                channelId,
                model: model.id,
                receipt: result.receipt,
                usage: result.body.usage,
              }),
            ),
            200,
          );
        }

        if (toolName === "inferenx_settle_channel") {
          const channelId = String(args.channelId ?? "");
          const stored = await store.getChannel(channelId);
          if (!stored) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} not found.`)), 200);
          }
          const latest = BigInt(stored.latestCommittedUnits);
          const withdrawn = BigInt(stored.withdrawnUnits);
          if (latest <= withdrawn || !stored.latestSignatureHex) {
            return c.json(
              jsonRpcOk(id, toolOk("No unsettled delta to sweep.", { settled: false, channelId })),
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
          const out = { ok: true, channelId, settledDeltaUnits: (latest - withdrawn).toString(), txHash: txRes.txHash };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(out, null, 2), out)), 200);
        }

        if (toolName === "inferenx_close_channel") {
          const channelId = String(args.channelId ?? "");
          const snapshot = await store.markClosing(channelId);
          if (!snapshot) {
            return c.json(jsonRpcOk(id, toolErr(`Channel ${channelId} not found.`)), 200);
          }
          if (snapshot.status === "CLOSED") {
            return c.json(jsonRpcOk(id, toolOk("Channel already closed.", { alreadyClosed: true, channelId })), 200);
          }
          if (!snapshot.latestSignatureHex) {
            return c.json(
              jsonRpcOk(id, toolErr("Cannot close with zero signed commitments.")),
              200,
            );
          }
          await store.incrementCloseSends(channelId, config.maxCloseSends);
          const finalAmount = BigInt(snapshot.latestCommittedUnits);
          const txRes = await chain.closeChannel(channelId, finalAmount, snapshot.latestSignatureHex);
          await store.recordClose(channelId, finalAmount, {
            type: "close",
            channelId,
            assetCode: snapshot.assetCode,
            amountUnits: finalAmount.toString(),
            txHash: txRes.txHash,
            explorerUrl: txRes.explorerUrl,
            timestamp: new Date().toISOString(),
          });
          const out = { ok: true, channelId, status: "CLOSED", finalWithdrawnUnits: finalAmount.toString(), txHash: txRes.txHash };
          return c.json(jsonRpcOk(id, toolOk(JSON.stringify(out, null, 2), out)), 200);
        }

        return c.json(jsonRpcErr(id, -32601, `Unknown tool: ${toolName}`), 200);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return c.json(jsonRpcOk(id, toolErr(msg)), 200);
      }
    }

    return c.json(jsonRpcErr(id, -32601, `Method not found: ${method}`), 200);
  });
}
