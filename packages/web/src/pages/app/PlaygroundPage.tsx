import { Keypair } from "@stellar/stellar-sdk";
import {
  CheckCircle2,
  ExternalLink,
  Lock,
  ShieldAlert,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import {
  type GlassSearchItem,
  LiquidGlassSearch,
} from "../../components/ui/LiquidGlassSearch";
import { MorphSelect, type MorphSelectOption } from "../../components/ui/MorphSelect";
import {
  type NetworkMode,
  buildBrowserAuthHeaders,
  formatUsdFromUnits,
  shortenAddress,
  signCommitmentBrowser,
  verifyReceiptBrowser,
} from "../../lib/gateway";
import {
  FALLBACK_FREE_MODELS,
  type OpenRouterModel,
  fetchLiveOpenRouterModels,
  formatContextWindow,
} from "../../lib/openrouter";

interface WireEntry {
  ts: string;
  tag: "HTTP" | "402" | "CHECKPOINT" | "COMMIT" | "RECEIPT" | "ERROR";
  detail: string;
}

interface ReceiptSummary {
  requestId?: string;
  channelId?: string;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  costUnits?: string;
  cumulativeCommittedUnits?: string;
  timestamp?: string;
  gatewayPublicKey?: string;
  gatewaySignature?: string;
  verified?: boolean;
}

const MAX_AUTO_SIGN_DELTA_UNITS = 2_000_000n; // $0.20 per step
const MAX_AUTO_SIGN_REQUEST_UNITS = 10_000_000n; // $1.00 per turn

interface PaymentRequiredState {
  estimatedUsd: string;
  network: string;
  reason: string;
}

const DEFAULT_PROMPT =
  "Explain in two sentences how Stellar Soroban one-way payment channels enable pay-per-token AI.";

interface PlaygroundSnapshot {
  model: string;
  prompt: string;
  output: string;
  wireLog: WireEntry[];
  receipt: ReceiptSummary | null;
  paymentRequired: PaymentRequiredState | null;
  error: string | null;
}

function playgroundStorageKey(net: NetworkMode): string {
  return `inferenx.playground.v1.${net}`;
}

function loadPlaygroundSnapshot(net: NetworkMode, requestedModel: string | null): PlaygroundSnapshot {
  const fallback: PlaygroundSnapshot = {
    model: requestedModel || "nvidia/nemotron-3.5-super-vl:free",
    prompt: DEFAULT_PROMPT,
    output: "",
    wireLog: [],
    receipt: null,
    paymentRequired: null,
    error: null,
  };
  try {
    const raw = window.sessionStorage.getItem(playgroundStorageKey(net));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PlaygroundSnapshot>;
    return {
      model: requestedModel || (typeof parsed.model === "string" && parsed.model ? parsed.model : fallback.model),
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : fallback.prompt,
      output: typeof parsed.output === "string" ? parsed.output : "",
      wireLog: Array.isArray(parsed.wireLog) ? parsed.wireLog : [],
      receipt: parsed.receipt ?? null,
      paymentRequired: parsed.paymentRequired ?? null,
      error: typeof parsed.error === "string" ? parsed.error : null,
    };
  } catch {
    return fallback;
  }
}

function savePlaygroundSnapshot(net: NetworkMode, snap: PlaygroundSnapshot): void {
  try {
    window.sessionStorage.setItem(playgroundStorageKey(net), JSON.stringify(snap));
  } catch {
    // ignore storage quota errors
  }
}

function nowStamp(): string {
  return new Date().toISOString().slice(11, 23);
}

export function PlaygroundPage() {
  const { gatewayUrl, session, openWalletSheet, health, activeNetwork } = useAppShell();
  const [searchParams] = useSearchParams();

  const network = activeNetwork;
  const isTestnet = network === "testnet";
  const requestedModelParam = searchParams.get("model");

  const initialSnap = useMemo(
    () => loadPlaygroundSnapshot(network, requestedModelParam),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [models, setModels] = useState<OpenRouterModel[]>(FALLBACK_FREE_MODELS);
  const [model, setModel] = useState(initialSnap.model);
  const [prompt, setPrompt] = useState(initialSnap.prompt);
  const [streaming, setStreaming] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [output, setOutput] = useState(initialSnap.output);
  const [wireLog, setWireLog] = useState<WireEntry[]>(initialSnap.wireLog);
  const [receipt, setReceipt] = useState<ReceiptSummary | null>(initialSnap.receipt);
  const [paymentRequired, setPaymentRequired] = useState<PaymentRequiredState | null>(
    initialSnap.paymentRequired,
  );
  const [error, setError] = useState<string | null>(initialSnap.error);
  const lastSignedUnitsRef = useRef<Map<string, bigint>>(new Map());
  const hydratedNetworkRef = useRef<NetworkMode>(network);

  // Restore saved state whenever the user switches between Mainnet and Testnet tabs
  useEffect(() => {
    if (hydratedNetworkRef.current === network) return;
    const snap = loadPlaygroundSnapshot(network, requestedModelParam);
    setModel(snap.model);
    setPrompt(snap.prompt);
    setOutput(snap.output);
    setWireLog(snap.wireLog);
    setReceipt(snap.receipt);
    setPaymentRequired(snap.paymentRequired);
    setError(snap.error);
    setThinking(false);
    hydratedNetworkRef.current = network;
  }, [network, requestedModelParam]);

  // Persist current network's playground state on changes
  useEffect(() => {
    if (hydratedNetworkRef.current !== network) return;
    savePlaygroundSnapshot(network, {
      model,
      prompt,
      output,
      wireLog,
      receipt,
      paymentRequired,
      error,
    });
  }, [network, model, prompt, output, wireLog, receipt, paymentRequired, error]);

  useEffect(() => {
    let cancelled = false;
    fetchLiveOpenRouterModels(isTestnet).then((list) => {
      if (cancelled || list.length === 0) return;
      setModels(list);
      if (requestedModelParam && list.some((m) => m.id === requestedModelParam)) {
        setModel(requestedModelParam);
        return;
      }
      setModel((curr) => {
        if (list.some((m) => m.id === curr)) return curr;
        const preferred = list.find((m) => m.id.includes("nemotron")) ?? list[0];
        return preferred ? preferred.id : curr;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [isTestnet, requestedModelParam]);

  const providerLayers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of models) {
      counts.set(m.provider, (counts.get(m.provider) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([p]) => p);
  }, [models]);

  const selectOptions: MorphSelectOption[] = useMemo(
    () =>
      models.map((m) => ({
        value: m.id,
        label: m.name,
        provider: m.provider,
        meta: formatContextWindow(m.contextLength),
        badge: m.isFree ? "Free" : `$${m.inputPriceUsdPer1M}/1M`,
      })),
    [models],
  );

  const searchItems: GlassSearchItem[] = useMemo(
    () =>
      models.map((m) => ({
        value: m.id,
        label: m.name,
        description: `${m.provider} · ${formatContextWindow(m.contextLength)}`,
        layer: m.provider,
        badge: m.isFree ? "Free" : `$${m.inputPriceUsdPer1M}/1M`,
        keywords: [m.id, m.provider],
      })),
    [models],
  );

  function pushLog(tag: WireEntry["tag"], detail: string) {
    setWireLog((prev) => [...prev, { ts: nowStamp(), tag, detail }]);
  }

  async function handleSend() {
    setStreaming(true);
    setThinking(false);
    setOutput("");
    setReceipt(null);
    setPaymentRequired(null);
    setError(null);
    setWireLog([]);

    try {
      const requestBody = JSON.stringify({
        model,
        stream: true,
        max_tokens: 2048,
        messages: [{ role: "user", content: prompt }],
      });
      const requestBaselineUnits = session?.channelId
        ? (lastSignedUnitsRef.current.get(session.channelId) ?? 0n)
        : 0n;
      let lastSignedUnits = requestBaselineUnits;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-MPP-Mode": "stream-checkpoint",
      };
      if (session?.channelId) {
        headers["X-Inferenx-Channel-Id"] = session.channelId;
        headers["X-MPP-Channel"] = session.channelId;
        if (session.commitmentSecret) {
          Object.assign(
            headers,
            await buildBrowserAuthHeaders({
              method: "POST",
              path: "/v1/chat/completions",
              channelId: session.channelId,
              commitmentSecret: session.commitmentSecret,
              body: requestBody,
            }),
          );
        }
      }

      pushLog(
        "HTTP",
        `POST ${gatewayUrl}/v1/chat/completions · model=${model}${session?.channelId ? ` · channel=${shortenAddress(session.channelId, 6, 4)}` : " (no channel)"}`,
      );

      let res = await fetch(`${gatewayUrl}/v1/chat/completions`, {
        method: "POST",
        headers,
        body: requestBody,
      });

      // If the gateway restarted with an in-memory store, auto-re-register the channel seamlessly.
      if (res.status === 404 && session?.channelId && session.commitmentSecret) {
        const notFoundBody = await res.clone().text().catch(() => "");
        if (notFoundBody.includes("CHANNEL_NOT_FOUND")) {
          try {
            const kp = Keypair.fromSecret(session.commitmentSecret);
            const regRes = await fetch(`${gatewayUrl}/v1/channels/register`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                channelId: session.channelId,
                commitmentKey: kp.publicKey(),
              }),
            });
            if (regRes.ok) {
              pushLog(
                "HTTP",
                `Re-registered channel ${shortenAddress(session.channelId, 6, 4)} with gateway · retrying`,
              );
              res = await fetch(`${gatewayUrl}/v1/chat/completions`, {
                method: "POST",
                headers,
                body: requestBody,
              });
            }
          } catch {
            // fall through to standard 404 handling
          }
        }
      }

      if (res.status === 402) {
        const challenge = res.headers.get("WWW-Authenticate") ?? "";
        const rawBody = await res.text();
        let estimatedUsd = "<$0.01";
        let requiredCumulativeUnits: string | undefined;
        let depositedUnits: string | undefined;
        try {
          const parsed = JSON.parse(rawBody) as {
            requiredDeltaUnits?: string;
            requiredCumulativeUnits?: string;
            currentCommittedUnits?: string;
            depositedUnits?: string;
          };
          if (parsed.requiredDeltaUnits) {
            estimatedUsd = formatUsdFromUnits(parsed.requiredDeltaUnits);
          }
          requiredCumulativeUnits = parsed.requiredCumulativeUnits;
          depositedUnits = parsed.depositedUnits;
        } catch {
          // keep default estimate
        }
        pushLog("402", `HTTP 402 Payment Required · ${challenge.slice(0, 120)}`);

        const depositExhausted =
          requiredCumulativeUnits !== undefined &&
          depositedUnits !== undefined &&
          BigInt(requiredCumulativeUnits) > BigInt(depositedUnits);

        if (
          session?.channelId &&
          session.commitmentSecret &&
          requiredCumulativeUnits &&
          !depositExhausted
        ) {
          try {
            const reqUnits = BigInt(requiredCumulativeUnits);
            const stepDelta = reqUnits > lastSignedUnits ? reqUnits - lastSignedUnits : 0n;
            const requestDelta = reqUnits > requestBaselineUnits ? reqUnits - requestBaselineUnits : 0n;
            if (
              reqUnits <= 0n ||
              stepDelta > MAX_AUTO_SIGN_DELTA_UNITS ||
              requestDelta > MAX_AUTO_SIGN_REQUEST_UNITS
            ) {
              throw new Error(
                `Requested commitment delta (${formatUsdFromUnits(stepDelta.toString())}) exceeds browser auto-sign cap.`,
              );
            }
            const kp = Keypair.fromSecret(session.commitmentSecret);
            const signatureHex = await signCommitmentBrowser({
              channelId: session.channelId,
              cumulativeAmountUnits: reqUnits,
              network,
              commitmentKeypair: kp,
            });
            const commitRes = await fetch(
              `${gatewayUrl}/v1/channels/${encodeURIComponent(session.channelId)}/commit`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  cumulativeAmountUnits: requiredCumulativeUnits,
                  signatureHex,
                }),
              },
            );
            if (!commitRes.ok) {
              const commitErr = await commitRes.text().catch(() => "");
              pushLog("ERROR", `Initial commit rejected (${commitRes.status}): ${commitErr}`);
              setError(`Channel commitment rejected (${commitRes.status}): ${commitErr}`);
              return;
            }
            lastSignedUnits = reqUnits;
            lastSignedUnitsRef.current.set(session.channelId, reqUnits);
            pushLog(
              "COMMIT",
              `Auto-signed & accepted ${formatUsdFromUnits(requiredCumulativeUnits)} · retrying stream`,
            );
            if (session.commitmentSecret) {
              Object.assign(
                headers,
                await buildBrowserAuthHeaders({
                  method: "POST",
                  path: "/v1/chat/completions",
                  channelId: session.channelId,
                  commitmentSecret: session.commitmentSecret,
                  body: requestBody,
                }),
              );
            }
            res = await fetch(`${gatewayUrl}/v1/chat/completions`, {
              method: "POST",
              headers,
              body: requestBody,
            });
          } catch (commitErr) {
            const msg =
              commitErr instanceof Error ? commitErr.message : String(commitErr);
            pushLog("ERROR", `Initial commitment signing failed: ${msg}`);
            setError(`Could not sign initial channel commitment: ${msg}`);
            return;
          }
        }

        if (res.status === 402) {
          setPaymentRequired({
            estimatedUsd,
            network: isTestnet ? "Testnet" : "Mainnet",
            reason: depositExhausted
              ? "Your channel deposit is exhausted. Top up or open a new channel to continue."
              : session?.channelId
                ? "Your attached channel needs additional funds or a valid commitment key to continue."
                : "Connect a Stellar wallet or attach a funded payment channel to stream tokens.",
          });
          return;
        }
      }

      if (!res.ok || !res.body) {
        const errText = await res.text();
        let cleanMsg = `Gateway returned HTTP ${res.status}.`;
        try {
          const parsed = JSON.parse(errText) as { message?: string };
          if (parsed.message) cleanMsg = parsed.message;
        } catch {
          if (errText && errText.length < 180) cleanMsg = errText;
        }
        pushLog("ERROR", `HTTP ${res.status}: ${cleanMsg}`);
        setError(cleanMsg);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "message";
      let sawThinking = false;
      let sawVisibleOutput = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (line === "") {
            currentEvent = "message";
            continue;
          }
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;
          const dataStr = line.slice(5).trim();
          if (dataStr === "[DONE]") continue;

          if (currentEvent === "mpp_checkpoint") {
            const cp = JSON.parse(dataStr) as {
              channelId?: string;
              requiredCumulativeUnits?: string;
              tokensEmitted?: number;
              tokensSoFar?: number;
            };
            pushLog(
              "CHECKPOINT",
              `cumulative=${formatUsdFromUnits(cp.requiredCumulativeUnits)} (tokens=${cp.tokensEmitted ?? cp.tokensSoFar ?? "?"})`,
            );
            if (session?.channelId && session.commitmentSecret && cp.requiredCumulativeUnits) {
              try {
                if (!cp.channelId || cp.channelId !== session.channelId) {
                  throw new Error("Checkpoint channelId missing or does not match active session channel.");
                }
                const reqUnits = BigInt(cp.requiredCumulativeUnits);
                const stepDelta = reqUnits > lastSignedUnits ? reqUnits - lastSignedUnits : 0n;
                const requestDelta = reqUnits > requestBaselineUnits ? reqUnits - requestBaselineUnits : 0n;
                if (
                  reqUnits <= 0n ||
                  stepDelta > MAX_AUTO_SIGN_DELTA_UNITS ||
                  requestDelta > MAX_AUTO_SIGN_REQUEST_UNITS
                ) {
                  throw new Error("Checkpoint commitment exceeds browser auto-sign safety limit.");
                }
                const kp = Keypair.fromSecret(session.commitmentSecret);
                const signatureHex = await signCommitmentBrowser({
                  channelId: session.channelId,
                  cumulativeAmountUnits: reqUnits,
                  network,
                  commitmentKeypair: kp,
                });
                const commitRes = await fetch(
                  `${gatewayUrl}/v1/channels/${encodeURIComponent(session.channelId)}/commit`,
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      cumulativeAmountUnits: cp.requiredCumulativeUnits,
                      signatureHex,
                    }),
                  },
                );
                if (commitRes.ok) {
                  lastSignedUnits = reqUnits;
                  lastSignedUnitsRef.current.set(session.channelId, reqUnits);
                  pushLog(
                    "COMMIT",
                    `Signed & accepted ${formatUsdFromUnits(cp.requiredCumulativeUnits)}`,
                  );
                } else {
                  pushLog("ERROR", `Commit rejected (${commitRes.status})`);
                }
              } catch (commitErr) {
                pushLog(
                  "ERROR",
                  `Checkpoint sign failed: ${commitErr instanceof Error ? commitErr.message : String(commitErr)}`,
                );
              }
            } else {
              pushLog(
                "ERROR",
                "Checkpoint received but no commitment secret key is loaded in session.",
              );
            }
            continue;
          }

          if (currentEvent === "mpp_thinking") {
            sawThinking = true;
            setThinking(true);
            continue;
          }

          if (currentEvent === "error") {
            let msg = "Upstream provider returned an error while streaming.";
            try {
              const eObj = JSON.parse(dataStr) as { message?: string; error?: string };
              if (eObj.message) {
                if (eObj.message.includes("(429)")) {
                  msg = "This free model is temporarily rate-limited upstream (HTTP 429). Try another model or Free Models Router.";
                } else if (eObj.message.includes("(503)")) {
                  msg = "This model is temporarily experiencing high demand upstream (HTTP 503). Please retry or pick another model.";
                } else {
                  msg = eObj.message;
                }
              }
            } catch {
              if (dataStr && dataStr.length < 200) msg = dataStr;
            }
            pushLog("ERROR", msg);
            setError(msg);
            continue;
          }

          if (currentEvent === "mpp_receipt") {
            const r = JSON.parse(dataStr) as ReceiptSummary;
            const isVerified = verifyReceiptBrowser(r, health?.gatewayRecipientPublicKey);
            setReceipt({ ...r, verified: isVerified });
            pushLog(
              isVerified ? "RECEIPT" : "ERROR",
              `cost=${formatUsdFromUnits(r.costUnits)} · tokens=${r.promptTokens ?? 0}+${r.completionTokens ?? 0} · sig=${isVerified ? "verified" : "UNVERIFIED"}`,
            );
            continue;
          }

          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{
                delta?: { content?: string; reasoning?: string; reasoning_content?: string };
              }>;
            };
            const delta = parsed.choices?.[0]?.delta;
            const piece = delta?.content ?? delta?.reasoning ?? delta?.reasoning_content ?? "";
            if (piece) {
              sawVisibleOutput = true;
              setOutput((prev) => prev + piece);
            }
          } catch {
            // ignore non-JSON SSE keepalives
          }
        }
      }
      if (sawThinking && !sawVisibleOutput) {
        setOutput(
          "This reasoning model used its output token budget on internal reasoning before producing a final answer. Try a more concise prompt or another model.",
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushLog("ERROR", msg);
      const isLocal = gatewayUrl.includes("localhost") || gatewayUrl.includes("127.0.0.1");
      setError(
        isLocal
          ? `Local gateway is offline at ${gatewayUrl}. Run "pnpm run dev" (or "pnpm run dev:gateway" in another terminal) to start it, or configure a hosted gateway URL in Settings.`
          : `Could not reach the Inferenx gateway at ${gatewayUrl}. Check your gateway URL in Settings.`,
      );
    } finally {
      setThinking(false);
      setStreaming(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`Stellar ${network} · Streaming Metering`}
        title="Playground"
        subtitle="Stream tokens from OpenRouter models and watch mid-stream channel commitments sign live."
        actions={
          <button
            type="button"
            onClick={openWalletSheet}
            className="inline-flex items-center rounded-full bg-surface-3 px-4 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
          >
            {session?.channelId
              ? `Channel ${shortenAddress(session.channelId, 5, 4)}`
              : session?.funderPublicKey
                ? `${session.walletName ?? "Wallet"} · ${shortenAddress(session.funderPublicKey, 4, 4)}`
                : "Connect Wallet"}
          </button>
        }
      />

      {/* Testnet Free Models Policy Banner */}
      {isTestnet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line-subtle bg-surface px-4 py-3 text-[12px]">
          <div className="flex items-center gap-2.5 text-fg-secondary">
            <Lock className="h-3.5 w-3.5 shrink-0 text-fg-secondary" />
            <span>
              <strong className="font-semibold text-fg">Testnet testing mode:</strong> Only free
              OpenRouter models ({models.length} available) are accepted on Testnet. Switch to
              Mainnet to test all paid models.
            </span>
          </div>
          <a
            href="https://openrouter.ai/models?max_price=0"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-link hover:underline"
          >
            OpenRouter Free List
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Model Search + Morph Select + Prompt + Clean 402 Card + Stream output */}
        <SectionCard
          className="lg:col-span-7"
          title="Inference Request"
          subtitle="Send a metered prompt through your active payment channel."
        >
          <div className="space-y-4">
            {/* Liquid Glass Search + Morph Select for Free OpenRouter Models */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                  Model ({isTestnet ? `${models.length} Free Models` : `${models.length} Models`})
                </label>
                <span className="text-caption text-[11px] text-muted">
                  Search by provider or select below
                </span>
              </div>

              <LiquidGlassSearch
                items={searchItems}
                layers={providerLayers}
                placeholder={
                  isTestnet
                    ? "Search all free OpenRouter models…"
                    : "Search all OpenRouter models…"
                }
                onSelect={(item) => setModel(item.value)}
              />

              <MorphSelect
                options={selectOptions}
                value={model}
                onChange={setModel}
                placeholder="Choose a model"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                Prompt
              </label>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full rounded-control border border-line bg-well px-3.5 py-2.5 text-[13px] text-fg focus:border-line focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12px] text-muted">
                {session?.channelId
                  ? session.commitmentSecret
                    ? "Auto-signing mid-stream commitments in browser."
                    : "Channel attached (read-only; add commitment secret key to sign checkpoints)."
                  : "No channel attached — sending will preview the payment challenge."}
              </p>
              <button
                type="button"
                disabled={streaming || !prompt.trim()}
                onClick={() => void handleSend()}
                className="inline-flex items-center rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {streaming ? "Streaming…" : "Send Stream"}
              </button>
            </div>

            {/* Clean HTTP 402 Payment Required Card */}
            {paymentRequired && (
              <div className="rounded-[16px] border border-line bg-well p-4 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line-subtle bg-surface-2 text-fg">
                      <Wallet className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14px] font-semibold text-fg">
                          Payment Channel Required
                        </h3>
                        <span className="rounded-full border border-[var(--amber-7)] bg-[var(--amber-3)] px-2 py-0.5 text-[10px] font-medium text-warning">
                          HTTP 402
                        </span>
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-fg-secondary">
                        {paymentRequired.reason}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle pt-3.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                    <span className="rounded-full border border-line-subtle bg-surface px-2.5 py-1 text-fg-secondary">
                      {paymentRequired.network}
                    </span>
                    <span className="rounded-full border border-line-subtle bg-surface px-2.5 py-1 tabular-nums text-fg-secondary">
                      Est. turn {paymentRequired.estimatedUsd}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={openWalletSheet}
                    className="inline-flex items-center rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                  >
                    Connect Wallet
                  </button>
                </div>
              </div>
            )}

            {/* Non-402 error banner */}
            {error && (
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-[14px] border border-[var(--red-7)] bg-[var(--red-3)]/60 p-3.5 text-[12px] text-danger">
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="leading-relaxed">{error}</span>
                </div>
                <Link
                  to="/app/settings"
                  className="shrink-0 rounded-full border border-[var(--red-7)] bg-surface px-3 py-1 text-[11px] font-medium text-fg transition-colors hover:bg-surface-2"
                >
                  Open Settings
                </Link>
              </div>
            )}

            {/* Streamed response */}
            <div className="min-h-[140px] rounded-control border border-line-subtle bg-well p-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                Streamed Response
              </p>
              {output ? (
                <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg">
                  {output}
                </p>
              ) : (
                <p className="text-[13px] text-muted">
                  {thinking ? "Thinking…" : "Response tokens will stream here as chunks arrive…"}
                </p>
              )}
            </div>
          </div>
        </SectionCard>

        {/* Right: Protocol Wire Inspector & Signed Receipt */}
        <div className="space-y-5 lg:col-span-5">
          <SectionCard
            title="Protocol Wire Inspector"
            subtitle="Live payment challenges, mid-stream checkpoints, signatures, and receipts."
          >
            <div className="max-h-[300px] space-y-2 overflow-y-auto rounded-control border border-line-subtle bg-well p-3 text-[11.5px]">
              {wireLog.length === 0 ? (
                <p className="text-muted">Run a prompt to inspect live protocol frames.</p>
              ) : (
                wireLog.map((entry, idx) => (
                  <div key={`${entry.ts}-${idx}`} className="flex items-start gap-2 leading-snug">
                    <span className="shrink-0 tabular-nums text-muted">{entry.ts}</span>
                    <span
                      className={`shrink-0 font-semibold ${
                        entry.tag === "RECEIPT" || entry.tag === "COMMIT"
                          ? "text-success"
                          : entry.tag === "402" || entry.tag === "CHECKPOINT"
                            ? "text-warning"
                            : entry.tag === "ERROR"
                              ? "text-danger"
                              : "text-link"
                      }`}
                    >
                      {entry.tag}
                    </span>
                    <span className="min-w-0 break-all text-fg-secondary">{entry.detail}</span>
                  </div>
                ))
              )}
            </div>
          </SectionCard>

          <SectionCard
            title="Signed Receipt"
            subtitle="Signed cryptographic receipt attached when the stream completes."
          >
            {receipt ? (
              <div className="space-y-2 text-[12px]">
                {receipt.verified ? (
                  <div className="flex items-center gap-1.5 text-success">
                    <CheckCircle2 className="h-4 w-4" />
                    <span className="font-semibold">Cryptographic Receipt Verified</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-danger">
                    <ShieldAlert className="h-4 w-4" />
                    <span className="font-semibold">Receipt Signature Unverified</span>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="rounded-control border border-line-subtle bg-well p-2.5">
                    <p className="text-[10px] uppercase text-muted">Tokens</p>
                    <p className="mt-0.5 tabular-nums text-fg">
                      {(receipt.promptTokens ?? 0) + (receipt.completionTokens ?? 0)}
                    </p>
                  </div>
                  <div className="rounded-control border border-line-subtle bg-well p-2.5">
                    <p className="text-[10px] uppercase text-muted">Turn Cost</p>
                    <p className="mt-0.5 tabular-nums text-link">
                      {formatUsdFromUnits(receipt.costUnits)}
                    </p>
                  </div>
                </div>
                {receipt.gatewaySignature && (
                  <p className="truncate text-[11px] text-muted">
                    Signature: {receipt.gatewaySignature.slice(0, 44)}…
                  </p>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 text-[12px] text-muted">
                <Sparkles className="h-3.5 w-3.5" />
                Complete a metered stream to inspect the signed receipt.
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
