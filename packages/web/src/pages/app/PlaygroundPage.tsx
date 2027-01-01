import { Keypair } from "@stellar/stellar-sdk";
import {
  CheckCircle2,
  ShieldAlert,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAppShell } from "../../components/shell/AppShellLayout";
import { PageHeader } from "../../components/shell/PageHeader";
import { SectionCard } from "../../components/shell/SectionCard";
import { AnswerText } from "../../components/ui/AnswerText";
import { MorphSelect, type MorphSelectOption } from "../../components/ui/MorphSelect";
import {
  type NetworkMode,
  buildBrowserAuthHeaders,
  formatAssetAmount,
  shortenAddress,
  signCommitmentBrowser,
  verifyReceiptBrowser,
} from "../../lib/gateway";
import { parseBody, plainError } from "../../lib/errors";
import {
  FALLBACK_FREE_MODELS,
  type OpenRouterModel,
  fetchLiveOpenRouterModels,
  formatContextWindow,
} from "../../lib/openrouter";
import { useToasts } from "../../components/ui/Toasts";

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
  /** Set here: whether the model thought first, and whether the answer hit this page's limit. */
  thought?: boolean;
  cut?: boolean;
}

/** The longest answer that this page asks for. */
const MAX_TOKENS = 2048;

const MAX_AUTO_SIGN_DELTA_UNITS = 2_000_000n; // $0.20 per step
const MAX_AUTO_SIGN_REQUEST_UNITS = 10_000_000n; // $1.00 per turn

interface PaymentRequiredState {
  estimatedUsd: string;
  network: string;
  reason: string;
}

const DEFAULT_PROMPT =
  "Explain in two sentences how Stellar Soroban one-way payment channels enable pay-per-token AI.";

const NO_ANSWER = "The answer did not come.";
const REFUSED = "The payment signature was not accepted.";

interface PlaygroundSnapshot {
  model: string;
  prompt: string;
  output: string;
  wireLog: WireEntry[];
  receipt: ReceiptSummary | null;
  paymentRequired: PaymentRequiredState | null;
  /** The channel that all of this was sent through. */
  channelId: string | null;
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
    channelId: null,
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
      channelId: typeof parsed.channelId === "string" ? parsed.channelId : null,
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
  const { gatewayUrl, session, openWalletSheet, health, activeNetwork, channelAsset } = useAppShell();
  const activeChannelAsset = channelAsset ?? (activeNetwork === "mainnet" ? "USDC" : "XLM");
  const formatWireCost = (units: string | bigint | null | undefined) => formatAssetAmount(units, activeChannelAsset, activeNetwork);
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
  /** Payments signed for the answer that is on its way. */
  const [signed, setSigned] = useState<{ count: number; units: bigint }>({ count: 0, units: 0n });
  const wireBox = useRef<HTMLDivElement>(null);
  const receiptCard = useRef<HTMLDivElement>(null);
  const [output, setOutput] = useState(initialSnap.output);
  const [wireLog, setWireLog] = useState<WireEntry[]>(initialSnap.wireLog);
  const [receipt, setReceipt] = useState<ReceiptSummary | null>(initialSnap.receipt);
  const [paymentRequired, setPaymentRequired] = useState<PaymentRequiredState | null>(
    initialSnap.paymentRequired,
  );
  const toasts = useToasts();
  const lastSignedUnitsRef = useRef<Map<string, bigint>>(new Map());
  const hydratedNetworkRef = useRef<NetworkMode>(network);

  const channelId = session?.channelId ?? null;
  const locked = channelId !== null && !session?.commitmentSecret;
  /** What the results on screen belong to. */
  const shownFor = useRef({ channelId: initialSnap.channelId, locked });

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
    setThinking(false);
    hydratedNetworkRef.current = network;
    shownFor.current = { channelId: snap.channelId, locked };
  }, [network, requestedModelParam, locked]);

  // Results and errors of a channel leave with it. So do those from before it was unlocked.
  useEffect(() => {
    const before = shownFor.current;
    shownFor.current = { channelId, locked };
    if (before.channelId === channelId && !(before.locked && !locked)) return;
    setOutput("");
    setWireLog([]);
    setReceipt(null);
    setPaymentRequired(null);
  }, [network, channelId, locked]);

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
      channelId,
    });
  }, [network, model, prompt, output, wireLog, receipt, paymentRequired, channelId]);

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

  // The newest line stays in view, unless someone has scrolled up to read.
  const followWire = useRef(true);
  const wireTop = useRef(0);
  useEffect(() => {
    const box = wireBox.current;
    if (box && followWire.current) box.scrollTop = box.scrollHeight;
  }, [wireLog]);

  function pushLog(tag: WireEntry["tag"], detail: string) {
    setWireLog((prev) => [...prev, { ts: nowStamp(), tag, detail }]);
  }

  // The button in a toast is pressed later, when the prompt, the model or the channel may have changed.
  const send = useRef<() => Promise<void>>(async () => {});
  const fail = (failed: string, why: unknown) => toasts.fail(failed, why, { label: "Try again", onClick: () => void send.current() });

  async function handleSend() {
    if (locked) {
      toasts.fail("This channel is locked.", "Paste its Agent Token first. The page needs it to sign for the answer.", { label: "Unlock", onClick: openWalletSheet });
      return;
    }
    setStreaming(true);
    setThinking(false);
    setOutput("");
    setReceipt(null);
    setPaymentRequired(null);
    setWireLog([]);
    setSigned({ count: 0, units: 0n });
    followWire.current = true;
    wireTop.current = 0;

    try {
      const requestBody = JSON.stringify({
        model,
        stream: true,
        max_tokens: MAX_TOKENS,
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
        redirect: "error",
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
              redirect: "error",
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
                redirect: "error",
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
        let estimatedUsd = "<$0.001";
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
            estimatedUsd = formatWireCost(parsed.requiredDeltaUnits);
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
                `Requested commitment delta (${formatWireCost(stepDelta.toString())}) exceeds browser auto-sign cap.`,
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
                redirect: "error",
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
              fail(REFUSED, plainError(commitRes.status, parseBody(commitErr), REFUSED));
              return;
            }
            setSigned((prev) => ({ count: prev.count + 1, units: reqUnits }));
            lastSignedUnits = reqUnits;
            lastSignedUnitsRef.current.set(session.channelId, reqUnits);
            pushLog(
              "COMMIT",
              `Auto-signed & accepted ${formatWireCost(requiredCumulativeUnits)} · retrying stream`,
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
              redirect: "error",
              headers,
              body: requestBody,
            });
          } catch (commitErr) {
            const msg =
              commitErr instanceof Error ? commitErr.message : String(commitErr);
            pushLog("ERROR", `Initial commitment signing failed: ${msg}`);
            fail("The payment could not be signed.", commitErr);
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
        fail(NO_ANSWER, plainError(res.status, parseBody(errText), NO_ANSWER));
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "message";
      let sawThinking = false;
      let sawVisibleOutput = false;
      let cut = false;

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
              `cumulative=${formatWireCost(cp.requiredCumulativeUnits)} (tokens=${cp.tokensEmitted ?? cp.tokensSoFar ?? "?"})`,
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
                    redirect: "error",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      cumulativeAmountUnits: cp.requiredCumulativeUnits,
                      signatureHex,
                    }),
                  },
                );
                if (commitRes.ok) {
                  setSigned((prev) => ({ count: prev.count + 1, units: reqUnits }));
                  lastSignedUnits = reqUnits;
                  lastSignedUnitsRef.current.set(session.channelId, reqUnits);
                  pushLog(
                    "COMMIT",
                    `Signed & accepted ${formatWireCost(cp.requiredCumulativeUnits)}`,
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
            let shown = "The model stopped before it was done. Try again, or choose another model.";
            try {
              const eObj = JSON.parse(dataStr) as { message?: string; error?: string };
              if (eObj.message) {
                if (eObj.message.includes("(429)")) {
                  msg = "This free model is temporarily rate-limited upstream (HTTP 429). Try another model or Free Models Router.";
                  shown = "This free model is busy right now. Try again, or choose another model.";
                } else if (eObj.message.includes("(503)")) {
                  msg = "This model is temporarily experiencing high demand upstream (HTTP 503). Please retry or pick another model.";
                  shown = "This model is in high demand right now. Try again, or choose another model.";
                } else {
                  msg = eObj.message;
                  shown = plainError(502, eObj, "The model stopped before it was done.");
                }
              }
            } catch {
              if (dataStr && dataStr.length < 200) msg = dataStr;
            }
            pushLog("ERROR", msg);
            fail(NO_ANSWER, shown);
            continue;
          }

          if (currentEvent === "mpp_receipt") {
            const r = JSON.parse(dataStr) as ReceiptSummary;
            const isVerified = verifyReceiptBrowser(r, health?.gatewayRecipientPublicKey);
            setReceipt({ ...r, verified: isVerified, thought: sawThinking, cut });
            pushLog(
              isVerified ? "RECEIPT" : "ERROR",
              `cost=${formatWireCost(r.costUnits)} · tokens=${r.promptTokens ?? 0}+${r.completionTokens ?? 0} · sig=${isVerified ? "verified" : "UNVERIFIED"}`,
            );
            continue;
          }

          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{
                finish_reason?: string | null;
                delta?: { content?: string; reasoning?: string; reasoning_content?: string };
              }>;
            };
            if (parsed.choices?.[0]?.finish_reason === "length") {
              cut = true;
              // The receipt may have come first.
              setReceipt((prev) => (prev ? { ...prev, cut } : prev));
            }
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
      fail(
        NO_ANSWER,
        isLocal
          ? `Your local gateway at ${gatewayUrl} is not running. Start it with "pnpm run dev", or enter another gateway in Settings.`
          : "The gateway cannot be reached. Check your connection and the gateway URL in Settings.",
      );
    } finally {
      setThinking(false);
      setStreaming(false);
    }
  }

  send.current = handleSend;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Playground"
        actions={
          <button
            type="button"
            onClick={openWalletSheet}
            className="btn inline-flex items-center rounded-full bg-surface-3 px-4 py-1.5 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
          >
            {session?.channelId
              ? `Channel ${shortenAddress(session.channelId, 5, 4)}`
              : session?.funderPublicKey
                ? `${session.walletName ?? "Wallet"} ${shortenAddress(session.funderPublicKey, 4, 4)}`
                : "Connect Wallet"}
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Model Search + Morph Select + Prompt + Clean 402 Card + Stream output */}
        <SectionCard
          className="lg:col-span-7"
          title="Inference Request"
          subtitle="Send a metered prompt through your active payment channel."
        >
          <div className="space-y-4">
            {/* Single searchable model selector */}
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-fg-secondary">
                Model
              </label>
              <MorphSelect
                options={selectOptions}
                value={model}
                onChange={setModel}
                searchable
                searchPlaceholder={
                  isTestnet ? "Search free models…" : "Search models…"
                }
                placeholder="Choose a model"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[12px] font-medium text-fg-secondary">
                Prompt
              </label>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="w-full rounded-control border border-field bg-well px-3.5 py-2.5 text-[13px] text-fg focus:border-fg focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12px] text-muted">
                {session?.channelId
                  ? session.commitmentSecret
                    ? "Your browser signs small payments while the answer is written."
                    : "This channel is locked. Paste its Agent Token to send prompts."
                  : "No channel attached — sending will preview the payment challenge."}
              </p>
              <button
                type="button"
                disabled={streaming || !prompt.trim()}
                onClick={() => void handleSend()}
                className="btn inline-flex items-center rounded-full bg-white px-5 py-2 text-[13px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {streaming ? "Streaming…" : "Send"}
              </button>
            </div>

            {/* What the answer costs, next to the button, so that nobody has to look for it */}
            {(receipt || (streaming && signed.count > 0)) && (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-control border border-line-subtle bg-well px-4 py-3 text-[13px]" aria-live={receipt ? "polite" : "off"}>
                {receipt ? (
                  <>
                    <p className="flex min-w-0 items-start gap-2 text-fg">
                      {receipt.verified ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />}
                      <span>
                        This answer cost <strong className="font-semibold tabular-nums">{formatWireCost(receipt.costUnits)}</strong>.{" "}
                        <span className="text-fg-secondary">{receipt.verified ? "Its receipt is verified." : "Its receipt could not be verified."}</span>
                      </span>
                    </p>
                    <button type="button" onClick={() => receiptCard.current?.scrollIntoView({ behavior: "smooth", block: "center" })} className="text-[12px] font-medium text-fg-secondary hover:text-fg">
                      See the receipt
                    </button>
                  </>
                ) : (
                  <p className="tabular-nums text-fg-secondary">
                    {signed.count} {signed.count === 1 ? "payment" : "payments"} signed, for up to {formatWireCost(signed.units)} on this channel
                  </p>
                )}
              </div>
            )}

            {/* Payment required */}
            {paymentRequired && (
              <div className="rounded-[16px] border border-line bg-well p-4 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line-subtle bg-surface-2 text-fg">
                      <Wallet className="h-4 w-4" />
                    </span>
                    <div>
                      <h3 className="text-[14px] font-semibold text-fg">
                        Payment Channel Required
                      </h3>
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
                    className="btn inline-flex items-center rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
                  >
                    Connect Wallet
                  </button>
                </div>
              </div>
            )}

            {/* Streamed response */}
            <div className="min-h-[140px] rounded-control bg-well p-4">
              <p className="mb-2 text-[12px] font-medium text-muted">
                Streamed response
              </p>
              {output ? (
                <AnswerText text={output} className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-fg" />
              ) : (
                <p className="text-[13px] text-muted">
                  {thinking ? "Thinking…" : "Response tokens will stream here as chunks arrive…"}
                </p>
              )}
              {receipt?.cut && (
                <p className="mt-3 border-t border-line-subtle pt-3 text-[12px] text-muted">
                  The answer ends here because this page asks for at most {MAX_TOKENS.toLocaleString("en-US")} tokens.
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
            <div
              ref={wireBox}
              onScroll={(e) => {
                const box = e.currentTarget;
                if (box.scrollTop < wireTop.current) followWire.current = false;
                else if (box.scrollHeight - box.scrollTop - box.clientHeight < 24) followWire.current = true;
                wireTop.current = box.scrollTop;
              }}
              className="font-code max-h-[300px] space-y-2 overflow-y-auto rounded-control border border-line-subtle bg-well p-3 text-[11px]"
            >
              {wireLog.length === 0 ? (
                <p className="font-sans text-[11.5px] text-muted">Run a prompt to inspect live protocol frames.</p>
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

          <div ref={receiptCard}>
          <SectionCard
            title="Signed Receipt"
            subtitle="The gateway signs the bill of each answer."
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
                    <p className="text-[11px] text-muted">Tokens</p>
                    <p className="mt-0.5 tabular-nums text-fg">
                      {((receipt.promptTokens ?? 0) + (receipt.completionTokens ?? 0)).toLocaleString("en-US")}
                    </p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-muted">
                      {(receipt.promptTokens ?? 0).toLocaleString("en-US")} prompt, {(receipt.completionTokens ?? 0).toLocaleString("en-US")} answer
                    </p>
                  </div>
                  <div className="rounded-control border border-line-subtle bg-well p-2.5">
                    <p className="text-[11px] text-muted">Cost</p>
                    <p className="mt-0.5 tabular-nums text-link">
                      {formatWireCost(receipt.costUnits)}
                    </p>
                  </div>
                </div>
                <p className="pt-1 text-[12px] leading-relaxed text-fg-secondary">
                  {receipt.verified && receipt.gatewayPublicKey
                    ? `Your browser checked this against the gateway's key, ${shortenAddress(receipt.gatewayPublicKey, 5, 4)}. `
                    : ""}
                  {receipt.thought ? "This model thinks before it answers, and its thinking counts as answer tokens. " : ""}
                  Checkpoints use an estimate and sign a little ahead. You pay only what the receipt says.
                </p>
                {receipt.gatewaySignature && (
                  <p className="truncate text-[11px] text-muted">
                    Signature: {receipt.gatewaySignature.slice(0, 44)}…
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[12px] text-muted">
                Send a prompt, and its receipt appears here.
              </p>
            )}
          </SectionCard>
          </div>
        </div>
      </div>
    </div>
  );
}
