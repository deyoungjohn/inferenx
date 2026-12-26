import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { timingSafeEqual } from "node:crypto";
import type { InferenxClient } from "@inferenx/sdk-client";
import {
  MppCheckpointEventSchema,
  SignedMppReceiptSchema,
  formatBaseUnitsToDecimal,
  type L1Network,
} from "@inferenx/shared";
import type { Keypair } from "@stellar/stellar-sdk";

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export interface InferenxProxyOptions {
  client: InferenxClient;
  gatewayUrl: string;
  network: L1Network;
  channelId: string;
  assetCode: string;
  commitmentKeypair: Keypair;
  host?: string;
  port?: number;
  allowRemote?: boolean;
  /** Optional local bearer token required on incoming OpenAI requests. */
  apiKey?: string;
  /** Preserve raw mpp_* SSE events downstream instead of stripping them for strict OpenAI clients. */
  passthroughMpp?: boolean;
  maxCostUnitsPerRequest?: bigint;
  maxDeltaUnitsPerCheckpoint?: bigint;
  log?: (line: string) => void;
}

export interface RunningInferenxProxy {
  server: Server;
  host: string;
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}

function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

function matchesApiKey(authHeader: string | undefined, expected: string): boolean {
  if (!authHeader) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match?.[1]) return false;
  const a = Buffer.from(match[1], "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function writeCorsHeaders(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  writeCorsHeaders(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : (chunk as Buffer);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("REQUEST_BODY_TOO_LARGE");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Starts a local OpenAI-compatible HTTP proxy that bridges standard AI tools
 * (Cursor, Cline, Aider, OpenCode, n8n, Open WebUI, OpenAI SDKs) to an
 * Inferenx Stellar MPP payment channel.
 *
 * Incoming requests need only point `OPENAI_BASE_URL` at `http://127.0.0.1:<port>/v1`.
 * The proxy transparently attaches Ed25519 PoP auth, handles HTTP 402 challenges,
 * signs mid-stream `mpp_checkpoint` commitments, verifies receipts, and strips
 * non-standard `mpp_*` SSE events so strict OpenAI clients never choke.
 */
export async function startInferenxProxy(
  options: InferenxProxyOptions,
): Promise<RunningInferenxProxy> {
  const host = options.host?.trim() || "127.0.0.1";
  const port = options.port ?? 4020;

  if (!options.allowRemote && !isLoopbackHost(host)) {
    throw new Error(
      `Refusing to bind Inferenx proxy to non-loopback host "${host}". Pass --allow-remote to override.`,
    );
  }

  const gatewayBase = options.gatewayUrl.replace(/\/+$/, "");
  const log = options.log ?? ((line: string) => process.stderr.write(line));
  const maxCostUnitsPerRequest = options.maxCostUnitsPerRequest ?? 10_000_000n;
  const maxDeltaUnitsPerCheckpoint = options.maxDeltaUnitsPerCheckpoint ?? 2_000_000n;

  const meteredFetch = options.client.createMeteredFetch({
    channelId: options.channelId,
    commitmentKeypair: options.commitmentKeypair,
    mode: "stream-checkpoint",
    maxCostUnitsPerRequest,
    maxDeltaUnitsPerCheckpoint,
  });

  // Track cumulative spend seen by this proxy instance for mid-stream checkpoint caps
  let lastSubmittedUnits = 0n;

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? "GET").toUpperCase();
    const rawUrl = req.url ?? "/";
    let pathname = "/";
    try {
      pathname = new URL(rawUrl, "http://127.0.0.1").pathname;
    } catch {
      pathname = rawUrl;
    }

    if (method === "OPTIONS") {
      writeCorsHeaders(res);
      res.statusCode = 204;
      res.end();
      return;
    }

    if (pathname === "/health" && method === "GET") {
      sendJson(res, 200, {
        status: "ok",
        proxy: "inferenx-openai-proxy",
        gatewayUrl: gatewayBase,
        network: options.network,
        channelId: options.channelId,
        assetCode: options.assetCode,
      });
      return;
    }

    if (options.apiKey && !matchesApiKey(req.headers.authorization, options.apiKey)) {
      sendJson(res, 401, {
        error: {
          message: "Invalid local proxy Authorization bearer token.",
          type: "authentication_error",
          code: "invalid_api_key",
        },
      });
      return;
    }

    // Read-only catalog passthroughs
    if (method === "GET" && (pathname === "/v1/models" || pathname === "/v1/images/models")) {
      const upstreamRes = await meteredFetch(`${gatewayBase}${rawUrl}`, { method: "GET" });
      writeCorsHeaders(res);
      res.statusCode = upstreamRes.status;
      res.setHeader(
        "Content-Type",
        upstreamRes.headers.get("content-type") ?? "application/json; charset=utf-8",
      );
      res.end(await upstreamRes.text());
      return;
    }

    // Metered POST endpoints: /v1/chat/completions & /v1/images/generations
    if (
      method === "POST" &&
      (pathname === "/v1/chat/completions" || pathname === "/v1/images/generations")
    ) {
      let bodyText: string;
      try {
        bodyText = await readBody(req);
      } catch (err) {
        if (err instanceof Error && err.message === "REQUEST_BODY_TOO_LARGE") {
          sendJson(res, 413, {
            error: { message: "Request body exceeds 10 MB proxy limit.", type: "invalid_request_error" },
          });
          return;
        }
        throw err;
      }

      const upstreamRes = await meteredFetch(`${gatewayBase}${pathname}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyText,
      });

      const contentType = upstreamRes.headers.get("content-type") ?? "application/json; charset=utf-8";
      writeCorsHeaders(res);

      // Non-streaming JSON response (images, stream: false, or upstream error)
      if (!contentType.includes("text/event-stream") || !upstreamRes.body) {
        const text = await upstreamRes.text();
        const receiptHeader = upstreamRes.headers.get("x-inferenx-receipt");
        if (receiptHeader) {
          try {
            const parsedReceipt = SignedMppReceiptSchema.safeParse(JSON.parse(receiptHeader));
            if (parsedReceipt.success) {
              const r = parsedReceipt.data;
              const costDec = formatBaseUnitsToDecimal(BigInt(r.costUnits));
              log(
                `[inferenx-proxy] ${pathname} model=${r.model} tokens=${r.promptTokens}+${r.completionTokens} cost=${costDec} ${options.assetCode}\n`,
              );
            }
          } catch {
            // Ignore unparseable receipt header
          }
        }
        res.statusCode = upstreamRes.status;
        res.setHeader("Content-Type", contentType);
        res.end(text);
        return;
      }

      // Streaming SSE response: sign mid-stream mpp_checkpoint events & strip mpp_* framing
      res.statusCode = upstreamRes.status;
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let requestBaseline = lastSubmittedUnits;
      const pendingCommits: Array<Promise<void>> = [];

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split("\n\n");
          buffer = blocks.pop() ?? "";

          for (const rawBlock of blocks) {
            const trimmed = rawBlock.trim();
            if (!trimmed) continue;

            let eventType = "message";
            const dataLines: string[] = [];
            for (const line of trimmed.split("\n")) {
              if (line.startsWith("event:")) {
                eventType = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).trim());
              }
            }
            const dataStr = dataLines.join("\n");

            if (eventType === "mpp_checkpoint") {
              const parsed = MppCheckpointEventSchema.safeParse(JSON.parse(dataStr));
              if (parsed.success) {
                const required = BigInt(parsed.data.requiredCumulativeUnits);
                const prev = lastSubmittedUnits;
                if (requestBaseline === 0n && prev > 0n) {
                  requestBaseline = prev;
                }
                const delta = required > prev ? required - prev : 0n;
                const requestTotal = required > requestBaseline ? required - requestBaseline : 0n;
                if (delta <= maxDeltaUnitsPerCheckpoint && requestTotal <= maxCostUnitsPerRequest) {
                  lastSubmittedUnits = required > prev ? required : prev;
                  const commitPromise = options.client
                    .submitCommitment(options.channelId, required, options.commitmentKeypair)
                    .then(() => {
                      log(
                        `[inferenx-proxy] [mpp_checkpoint] emitted=${parsed.data.tokensEmitted} -> committed=${required.toString()} units\n`,
                      );
                    })
                    .catch((commitErr) => {
                      log(
                        `[inferenx-proxy] [mpp_checkpoint] commit failed: ${
                          commitErr instanceof Error ? commitErr.message : String(commitErr)
                        }\n`,
                      );
                    });
                  pendingCommits.push(commitPromise);
                } else {
                  log(
                    `[inferenx-proxy] [mpp_checkpoint] rejected by local spend cap (delta=${delta.toString()}, requestTotal=${requestTotal.toString()})\n`,
                  );
                }
              }
              if (options.passthroughMpp) {
                res.write(`${rawBlock}\n\n`);
              }
              continue;
            }

            if (eventType === "mpp_receipt") {
              try {
                const parsedReceipt = SignedMppReceiptSchema.safeParse(JSON.parse(dataStr));
                if (parsedReceipt.success) {
                  const r = parsedReceipt.data;
                  const costDec = formatBaseUnitsToDecimal(BigInt(r.costUnits));
                  const committed = BigInt(r.cumulativeCommittedUnits);
                  if (committed > lastSubmittedUnits) {
                    lastSubmittedUnits = committed;
                  }
                  log(
                    `[inferenx-proxy] [mpp_receipt] model=${r.model} tokens=${r.promptTokens}+${r.completionTokens} cost=${costDec} ${options.assetCode}\n`,
                  );
                }
              } catch {
                // Ignore malformed receipt
              }
              if (options.passthroughMpp) {
                res.write(`${rawBlock}\n\n`);
              }
              continue;
            }

            if (eventType === "mpp_thinking") {
              if (options.passthroughMpp) {
                res.write(`${rawBlock}\n\n`);
              }
              continue;
            }

            // Forward standard OpenAI SSE chunk or [DONE] verbatim
            res.write(`${rawBlock}\n\n`);
          }
        }
      } finally {
        await Promise.allSettled(pendingCommits);
        res.end();
      }
      return;
    }

    sendJson(res, 404, {
      error: {
        message: `Unsupported endpoint ${method} ${pathname}. Supported: GET /health, GET /v1/models, GET /v1/images/models, POST /v1/chat/completions, POST /v1/images/generations.`,
        type: "invalid_request_error",
      },
    });
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      log(`[inferenx-proxy] request error: ${msg}\n`);
      if (!res.headersSent) {
        sendJson(res, 502, {
          error: { message: msg, type: "proxy_error" },
        });
      } else {
        res.end();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const boundPort = addr.port;
  const displayHost = host.includes(":") ? `[${host}]` : host;
  const baseUrl = `http://${displayHost}:${boundPort}`;

  return {
    server,
    host,
    port: boundPort,
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
