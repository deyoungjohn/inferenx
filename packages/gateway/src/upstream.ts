import type { ChatContentPart } from "@inferenx/shared";
import type { GatewayConfig } from "./config.js";
import { isHeavyReasoningModel } from "./models.js";
import type { ModelProvider } from "./providers.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | ChatContentPart[] | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<Record<string, unknown>>;
}

export interface UpstreamChatRequest {
  model: string;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** Standard OpenAI sampling fields, forwarded unchanged under their own names. */
  sampling?: Record<string, unknown>;
  tools?: Array<Record<string, unknown>>;
  toolChoice?: string | Record<string, unknown>;
  responseFormat?: Record<string, unknown>;
}

export type UpstreamChunk =
  | {
      type: "delta";
      content: string;
      reasoning?: string;
      toolCalls?: Array<Record<string, unknown>>;
      tokensDelta: number;
    }
  | {
      type: "done";
      finishReason: string;
      promptTokens: number;
      completionTokens: number;
    };

export interface UpstreamProvider {
  readonly name: string;
  streamChatCompletion(
    req: UpstreamChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<UpstreamChunk>;
}

/**
 * Rough token estimator (~4 chars per token) for intermediate SSE deltas before upstream returns final exact usage.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Estimates the tokens in a prompt, erring on the high side. Tokenizers get about 4 characters of
 * plain English into a token, but some models spend one on every digit, and other scripts, symbols
 * and emoji cost 1 to 4 tokens per character.
 */
export function estimatePromptTextTokens(text: string): number {
  let tokens = 0;
  let i = 0;
  while (i < text.length) {
    const code = text.codePointAt(i)!;
    const start = i;
    if (isLetter(code)) {
      let mixedCase = false;
      while (i < text.length && isLetter(text.charCodeAt(i))) {
        if (i > start && text.charCodeAt(i) < 97) mixedCase = true;
        i += 1;
      }
      const length = i - start;
      // Encoded data and capitals split into short pieces.
      tokens += mixedCase || length > 20 ? length / 1.5 : length / 4;
      continue;
    }
    i += code > 0xffff ? 2 : 1;
    let run = 1;
    while (run < 16 && text.codePointAt(i) === code && !isDigit(code) && code < 0x80) {
      i += 1;
      run += 1;
    }
    // Repeated spaces, dashes and similar are merged into one token.
    if (run > 3) tokens += 1;
    else if (code <= 32) tokens += isDigit(text.charCodeAt(i)) ? 1 : run / 4;
    else tokens += run * tokensPerCharacter(code);
  }
  return text ? Math.max(1, Math.ceil(tokens)) : 0;
}

const isLetter = (code: number): boolean =>
  (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
const isDigit = (code: number): boolean => code >= 48 && code <= 57;

function tokensPerCharacter(code: number): number {
  if (isDigit(code)) return 1;
  if (code < 0x80) return 0.7; // ASCII punctuation
  if (code >= 0x300 && code < 0x370) return 2; // combining accents
  if (code < 0x1000) return 1.1; // Latin, Cyrillic, Arabic, Indic, Thai
  if (code >= 0x1e00 && code < 0x2000) return 2; // Vietnamese, Yoruba, polytonic Greek
  if (code < 0x2000) return 3; // Ethiopic, Khmer and other less common scripts
  if (code < 0x2070) return 1; // typographic quotes and dashes
  if (code < 0x3000) return 3; // symbols
  if (code < 0xe000) return 1.5; // Chinese, Japanese, Korean
  return code > 0xffff ? 4 : 3;
}

/**
 * What a large image counts. This much is signed for before the model runs, because the real number is
 * known only afterwards. OpenAI counts 33 times more tokens per image on GPT-4o mini, up to 48,169.
 */
export function mostImageTokens(model: string): number {
  return /gpt-4o-mini/.test(model) ? 48_200 : 6_000;
}

/** What a typical image counts. It is billed when the caller leaves before the real number is known. */
export function usualImageTokens(model: string): number {
  return /gpt-4o-mini/.test(model) ? 25_500 : 1_600;
}

/** Everything in a request that the provider counts as prompt. */
export function estimateRequestPromptTokens(
  req: Pick<UpstreamChatRequest, "messages" | "tools" | "toolChoice" | "responseFormat">,
  imageTokens?: number,
  videoTokens?: number,
): number {
  let total = estimateMessagesPromptTokens(req.messages, imageTokens, videoTokens);
  for (const extra of [req.tools, req.toolChoice, req.responseFormat]) {
    if (extra !== undefined) total += estimatePromptTextTokens(typeof extra === "string" ? extra : JSON.stringify(extra));
  }
  return total;
}

export function estimateMessagesPromptTokens(messages: ChatMessage[], imageTokens = 1_600, videoTokens = 50_000): number {
  let total = 8; // Chat templates add a few tokens around the conversation.
  for (const m of messages) {
    total += 4 + estimatePromptTextTokens(m.name ?? "") + estimatePromptTextTokens(m.tool_call_id ?? "");
    if (typeof m.content === "string") {
      total += estimatePromptTextTokens(m.content);
    } else if (Array.isArray(m.content)) {
      for (const part of m.content) {
        if (part.type === "text") {
          total += estimatePromptTextTokens(part.text);
        } else if (part.type === "image_url") {
          total += imageTokens;
        } else if (part.type === "input_audio") {
          total += 10_000;
        } else if (part.type === "video_url") {
          total += videoTokens;
        }
      }
    }
    if (Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      total += estimatePromptTextTokens(JSON.stringify(m.tool_calls));
    }
  }
  return Math.max(1, total);
}

/**
 * Shared OpenAI-compatible SSE stream parser used by every provider.
 */
/** Anything else from a provider cannot be billed, so our own estimate counts instead. */
const isTokenCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

async function* parseOpenAiSseStream(
  response: Response,
  fallbackPromptTokens: number,
  signal?: AbortSignal,
): AsyncIterable<UpstreamChunk> {
  if (!response.body) {
    throw new Error("Upstream response body is empty");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let estimatedCompletionTokens = 0;
  let finalPromptTokens: number | null = null;
  let finalCompletionTokens: number | null = null;
  let finishReason = "stop";
  let inThinkBlock = false;

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
        return;
      }

      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(":")) continue;
        if (!line.startsWith("data:")) continue;

        const payload = line.slice(5).trim();
        if (payload === "[DONE]") {
          yield {
            type: "done",
            finishReason,
            promptTokens: finalPromptTokens ?? fallbackPromptTokens,
            completionTokens: finalCompletionTokens ?? estimatedCompletionTokens,
          };
          return;
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(payload) as Record<string, unknown>;
        } catch {
          continue;
        }

        // Once an answer has started, a provider can report a failure only inside the stream.
        if (parsed.error) {
          await reader.cancel().catch(() => {});
          const { code, message } =
            typeof parsed.error === "object" ? (parsed.error as { code?: unknown; message?: unknown }) : { code: parsed.error, message: parsed.message };
          throw new Error(`Upstream stream error (${String(code ?? "unknown")}): ${String(message ?? "")}`);
        }

        const usage = parsed.usage as
          | { prompt_tokens?: unknown; completion_tokens?: unknown }
          | undefined;
        if (usage) {
          if (isTokenCount(usage.prompt_tokens)) finalPromptTokens = usage.prompt_tokens;
          if (isTokenCount(usage.completion_tokens)) finalCompletionTokens = usage.completion_tokens;
        }

        const choices = parsed.choices as
          | Array<{
              delta?: {
                content?: string | null;
                reasoning?: string | null;
                reasoning_content?: string | null;
                tool_calls?: Array<Record<string, unknown>>;
              };
              finish_reason?: string | null;
            }>
          | undefined;
        const first = choices?.[0];
        if (first?.finish_reason) {
          finishReason = first.finish_reason;
        }
        const rawContent = typeof first?.delta?.content === "string" ? first.delta.content : "";
        const rawReasoning =
          (typeof first?.delta?.reasoning === "string" ? first.delta.reasoning : "") ||
          (typeof first?.delta?.reasoning_content === "string" ? first.delta.reasoning_content : "");
        const rawToolCalls = Array.isArray(first?.delta?.tool_calls) ? first.delta.tool_calls : undefined;

        // Strip inline <think>...</think> blocks if a model embeds reasoning inside delta.content
        let visibleContent = "";
        let extractedReasoning = rawReasoning;
        if (rawContent.length > 0) {
          let rem = rawContent;
          while (rem.length > 0) {
            if (inThinkBlock) {
              const endIdx = rem.indexOf("</think>");
              if (endIdx === -1) {
                extractedReasoning += rem;
                rem = "";
              } else {
                extractedReasoning += rem.slice(0, endIdx);
                inThinkBlock = false;
                rem = rem.slice(endIdx + "</think>".length);
              }
            } else {
              const startIdx = rem.indexOf("<think>");
              if (startIdx === -1) {
                visibleContent += rem;
                rem = "";
              } else {
                visibleContent += rem.slice(0, startIdx);
                inThinkBlock = true;
                rem = rem.slice(startIdx + "<think>".length);
              }
            }
          }
        }

        if (visibleContent.length > 0 || extractedReasoning.length > 0 || (rawToolCalls && rawToolCalls.length > 0)) {
          const basisText =
            visibleContent || extractedReasoning || (rawToolCalls ? JSON.stringify(rawToolCalls) : "");
          const tokensDelta = estimateTextTokens(basisText);
          estimatedCompletionTokens += tokensDelta;
          yield {
            type: "delta",
            content: visibleContent,
            ...(extractedReasoning.length > 0 ? { reasoning: extractedReasoning } : {}),
            ...(rawToolCalls && rawToolCalls.length > 0 ? { toolCalls: rawToolCalls } : {}),
            tokensDelta,
          };
        }
      }
    }

    yield {
      type: "done",
      finishReason,
      promptTokens: finalPromptTokens ?? fallbackPromptTokens,
      completionTokens: finalCompletionTokens ?? estimatedCompletionTokens,
    };
  } finally {
    reader.releaseLock();
  }
}

export class OpenRouterUpstreamProvider implements UpstreamProvider {
  readonly name = "openrouter";

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string = "https://openrouter.ai/api/v1",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async *streamChatCompletion(
    req: UpstreamChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<UpstreamChunk> {
    if (!this.apiKey) {
      throw new Error("OPENROUTER_API_KEY is required when UPSTREAM_PROVIDER=openrouter");
    }

    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://inferenx.dev",
        "X-Title": "Inferenx Pay-Per-Token Gateway",
      },
      body: JSON.stringify({
        model: req.model,
        messages: req.messages,
        max_tokens: req.maxTokens,
        temperature: req.temperature,
        ...req.sampling,
        ...(req.tools && req.tools.length > 0 ? { tools: req.tools } : {}),
        ...(req.toolChoice !== undefined ? { tool_choice: req.toolChoice } : {}),
        ...(req.responseFormat !== undefined ? { response_format: req.responseFormat } : {}),
        stream: true,
        stream_options: { include_usage: true },
        // Only send explicit reasoning budget to heavy-reasoning models (e.g. Nemotron, R1, QwQ, o1/o3).
        // Sending `reasoning` to non-reasoning models like Gemma 26B can inadvertently enable thinking mode.
        ...(isHeavyReasoningModel(req.model)
          ? {
              reasoning: req.maxTokens
                ? { max_tokens: Math.max(64, Math.floor(req.maxTokens * 0.5)), exclude: false }
                : { effort: "medium", exclude: false },
            }
          : {}),
      }),
      signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`OpenRouter upstream error (${res.status}): ${errBody.slice(0, 300)}`);
    }

    yield* parseOpenAiSseStream(res, estimateRequestPromptTokens(req, usualImageTokens(req.model)), signal);
  }
}

/** Any service with an OpenAI-compatible `/chat/completions`, from `PROVIDERS_FILE`. */
export class OpenAiCompatibleUpstreamProvider implements UpstreamProvider {
  readonly name: string;

  constructor(
    private readonly provider: ModelProvider,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.name = provider.name;
  }

  async *streamChatCompletion(
    req: UpstreamChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<UpstreamChunk> {
    const { baseUrl, apiKey, maxTokensField, upstreamIds } = this.provider;
    const res = await this.fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: upstreamIds.get(req.model) ?? req.model,
        messages: req.messages,
        [maxTokensField]: req.maxTokens,
        temperature: req.temperature,
        ...req.sampling,
        ...(req.tools && req.tools.length > 0 ? { tools: req.tools } : {}),
        ...(req.toolChoice !== undefined ? { tool_choice: req.toolChoice } : {}),
        ...(req.responseFormat !== undefined ? { response_format: req.responseFormat } : {}),
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`${this.name} upstream error (${res.status}): ${errBody.slice(0, 300)}`);
    }

    yield* parseOpenAiSseStream(res, estimateRequestPromptTokens(req, usualImageTokens(req.model)), signal);
  }
}

/** Sends each request to the provider that has the model, and everything else to the main one. */
export class RoutedUpstreamProvider implements UpstreamProvider {
  readonly name = "routed";
  private readonly routes = new Map<string, UpstreamProvider>();

  constructor(
    providers: ModelProvider[],
    private readonly main: UpstreamProvider,
    fetchImpl: typeof fetch = fetch,
  ) {
    for (const provider of providers) {
      const upstream = new OpenAiCompatibleUpstreamProvider(provider, fetchImpl);
      for (const id of provider.upstreamIds.keys()) this.routes.set(id, upstream);
    }
  }

  streamChatCompletion(req: UpstreamChatRequest, signal?: AbortSignal): AsyncIterable<UpstreamChunk> {
    return (this.routes.get(req.model) ?? this.main).streamChatCompletion(req, signal);
  }
}

export interface MockUpstreamOptions {
  tokens?: string[];
  chunkDelayMs?: number;
  promptTokens?: number;
}

/**
 * Deterministic mock streaming LLM provider for offline unit tests and end-to-end runs without a key.
 */
export class MockUpstreamProvider implements UpstreamProvider {
  readonly name = "mock";
  private readonly defaultTokens: string[];
  private readonly chunkDelayMs: number;
  private readonly fixedPromptTokens?: number;

  constructor(options: MockUpstreamOptions = {}) {
    this.defaultTokens =
      options.tokens ??
      [
        "Inferenx ",
        "meters ",
        "every ",
        "streamed ",
        "token ",
        "over ",
        "Stellar ",
        "MPP ",
        "one-way ",
        "payment ",
        "channels ",
        "with ",
        "zero ",
        "per-token ",
        "on-chain ",
        "fees.",
      ];
    this.chunkDelayMs = options.chunkDelayMs ?? 5;
    this.fixedPromptTokens = options.promptTokens;
  }

  async *streamChatCompletion(
    req: UpstreamChatRequest,
    signal?: AbortSignal,
  ): AsyncIterable<UpstreamChunk> {
    const promptTokens = this.fixedPromptTokens ?? estimateRequestPromptTokens(req);
    const maxTokens = req.maxTokens ?? this.defaultTokens.length;
    const tokensToEmit = this.defaultTokens.slice(0, Math.max(1, maxTokens));

    let emitted = 0;
    for (const token of tokensToEmit) {
      if (signal?.aborted) {
        return;
      }
      if (this.chunkDelayMs > 0) {
        await new Promise((r) => setTimeout(r, this.chunkDelayMs));
      }
      if (signal?.aborted) {
        return;
      }
      emitted += 1;
      yield {
        type: "delta",
        content: token,
        tokensDelta: 1,
      };
    }

    yield {
      type: "done",
      finishReason: emitted < this.defaultTokens.length ? "length" : "stop",
      promptTokens,
      completionTokens: emitted,
    };
  }
}

export function createUpstreamProvider(
  config: GatewayConfig,
  env: Record<string, string | undefined> = process.env,
): UpstreamProvider {
  switch (config.upstreamProvider) {
    case "openrouter":
      return new OpenRouterUpstreamProvider(
        config.openRouterApiKey,
        env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1",
      );
    case "mock":
    default:
      return new MockUpstreamProvider();
  }
}
