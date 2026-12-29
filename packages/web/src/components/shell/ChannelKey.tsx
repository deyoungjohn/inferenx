import { decodeAgentToken, encodeAgentToken } from "@inferenx/shared/agent-token";
import { Keypair } from "@stellar/stellar-sdk";
import { Check, KeyRound } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { BrowserSession } from "../../lib/gateway";
import { useToasts } from "../ui/Toasts";

export interface PastedChannel {
  channelId: string;
  commitmentSecret?: string;
  /** Known only from an Agent Token. */
  network?: "mainnet" | "testnet";
}

/** The channel that a whole Agent Token is for, or undefined while it is incomplete. */
export function channelOfToken(text: string): string | undefined {
  try {
    return decodeAgentToken(text.trim()).channelId;
  } catch {
    return undefined;
  }
}

/** Reads a channel ID, an Agent Token or a commitment key from any of the fields, in any order. */
export function readPastedChannel(...fields: string[]): PastedChannel {
  const parts = fields.join(" ").split(/[\s,;]+/).filter(Boolean);
  const id = parts.find((part) => /^C[A-Z2-7]{55}$/.test(part));
  const pastedToken = parts.find((part) => part.startsWith("ifx_tok_"));
  if (pastedToken) {
    let token;
    try {
      token = decodeAgentToken(pastedToken);
    } catch {
      throw new Error("This Agent Token is incomplete. Copy it again.");
    }
    if (id && id !== token.channelId) throw new Error("The Agent Token is for another channel than the channel ID.");
    return { channelId: token.channelId, commitmentSecret: token.commitmentSecret, network: token.network };
  }
  const secret = parts.find((part) => part.startsWith("S"));
  if (!id) throw new Error("Paste the whole Agent Token, or a channel ID. An ID starts with C and has 56 characters.");
  if (secret) {
    try {
      Keypair.fromSecret(secret);
    } catch {
      throw new Error("The channel key is not complete. It starts with S and has 56 characters.");
    }
  }
  return { channelId: id, commitmentSecret: secret };
}

/** Reads a channel's key from what was pasted: an Agent Token or the commitment key itself. */
export function readChannelKey(pasted: string, session: BrowserSession): string {
  const text = pasted.trim();
  let secret = text;
  if (text.startsWith("ifx_tok_")) {
    let token;
    try {
      token = decodeAgentToken(text);
    } catch {
      throw new Error("This Agent Token is incomplete. Copy it again.");
    }
    if (token.channelId !== session.channelId) throw new Error("This Agent Token is for another channel.");
    secret = token.commitmentSecret;
  }
  let publicKey: string;
  try {
    publicKey = Keypair.fromSecret(secret).publicKey();
  } catch {
    throw new Error("Paste the whole Agent Token, or the key of the channel.");
  }
  if (session.commitmentPublicKey && publicKey !== session.commitmentPublicKey) {
    throw new Error("This key belongs to another channel.");
  }
  return secret;
}

/** For a channel whose key is gone, as after a reload on Mainnet, where the page never stores it. */
export function UnlockChannel({ session, onUnlock, children }: {
  session: BrowserSession;
  onUnlock: (session: BrowserSession) => void;
  /** Another button for the same row. */
  children?: ReactNode;
}) {
  const [value, setValue] = useState("");
  const toasts = useToasts();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const commitmentSecret = readChannelKey(value, session);
          onUnlock({ ...session, commitmentSecret, commitmentPublicKey: Keypair.fromSecret(commitmentSecret).publicKey() });
        } catch (err) {
          toasts.fail("The channel could not be unlocked.", err);
        }
      }}
    >
      <p className="text-[12.5px] leading-relaxed text-fg-secondary">
        The channel is still open. For safety, this site does not store its key on Mainnet, so a reload clears it. Paste the
        Agent Token you saved to go on.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          type="password"
          autoComplete="off"
          aria-label="Agent Token or channel key"
          placeholder="ifx_tok_…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-9 min-w-0 shrink-0 rounded-control sm:flex-1 sm:shrink border border-field bg-well px-3 text-[12.5px] text-fg placeholder:text-muted focus:border-fg focus:outline-none"
        />
        <div className="btn-row flex shrink-0 gap-2">
        <button
          type="submit"
          disabled={!value.trim()}
          className="btn h-9 shrink-0 rounded-full bg-white px-4 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          Unlock
        </button>
        {children}
        </div>
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-muted">
        No token? Your money is safe. Take it back with your wallet: Channels, “Advanced: Emergency exit”.
      </p>
    </form>
  );
}

/** Copies the channel as an Agent Token. */
export function CopyChannelToken({ session, assetCode, gatewayUrl }: { session: BrowserSession; assetCode: string; gatewayUrl: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const { channelId, commitmentSecret } = session;
  if (!channelId || !commitmentSecret) return null;
  return (
    <button
      type="button"
      onClick={() => {
        const token = encodeAgentToken({ network: session.network, gatewayUrl, channelId, assetCode, commitmentSecret });
        navigator.clipboard.writeText(token).then(() => setState("copied"), () => setState("failed"));
      }}
      className="btn inline-flex h-8 items-center gap-1.5 rounded-full bg-surface-3 px-4 text-[12px] font-medium text-fg transition-colors hover:bg-[#2d3036]"
    >
      {state === "copied" ? <Check className="h-3.5 w-3.5 text-success" /> : <KeyRound className="h-3.5 w-3.5" />}
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Could not copy" : "Copy Agent Token"}</span>
    </button>
  );
}
