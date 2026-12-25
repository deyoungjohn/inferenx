import { ExternalLink, Terminal } from "lucide-react";
import { Link } from "react-router-dom";
import { InferenxLogo } from "../components/brand/InferenxLogo";
import { VERIFIED_TESTNET_FACTORY, VERIFIED_TESTNET_TXS } from "../lib/gateway";

export function DocsPage() {
  return (
    <div className="min-h-dvh overflow-x-clip bg-bg text-fg">
      <header className="sticky top-0 z-40 border-b border-line-subtle bg-bg/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link to="/" className="flex items-center gap-2.5">
              <InferenxLogo size={24} />
              <span className="text-[14px] font-semibold tracking-[-0.02em] text-fg">
                Inferenx Docs
              </span>
            </Link>
            <nav className="hidden items-center gap-5 text-[13px] text-fg-secondary sm:flex">
              <a href="#quickstart" className="hover:text-fg">
                Quickstart
              </a>
              <a href="#protocol" className="hover:text-fg">
                Mode A Protocol
              </a>
              <a href="#agents" className="hover:text-fg">
                MCP &amp; Discovery
              </a>
              <a href="#proofs" className="hover:text-fg">
                On-Chain Proofs
              </a>
            </nav>
          </div>
          <Link
            to="/app"
            className="inline-flex items-center rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-[#111113] transition-opacity hover:opacity-90"
          >
            Open App
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-[920px] space-y-12 px-4 py-12 sm:px-6">
        <section>
          <p className="text-[11px] uppercase tracking-[0.08em] text-link">
            Developer Documentation
          </p>
          <h1 className="mt-2 text-[34px] font-semibold tracking-[-0.03em] text-fg">
            Pay-per-token AI over Stellar MPP Channels
          </h1>
          <p className="mt-3 text-[15px] leading-[1.65] text-fg-secondary">
            Inferenx exposes an OpenAI-compatible inference gateway metered by Stellar Soroban one-way payment channels (@stellar/mpp/channel). Autonomous agents lock a bounded deposit once, sign cumulative off-chain Ed25519 checkpoints mid-stream with zero per-token gas, and settle or unilaterally exit on-chain.
          </p>
        </section>

        {/* Quickstart */}
        <section id="quickstart" className="space-y-4">
          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
            1. CLI Quickstart (Testnet)
          </h2>
          <p className="text-[14px] text-fg-secondary">
            Run the full lifecycle—open a channel with Testnet Faucet, stream metered chat completions,
            top up, settle, and test unilateral dispute exit:
          </p>
          <pre className="overflow-x-auto rounded-card border border-line-subtle bg-surface p-5 text-[12px] leading-relaxed text-fg">
{`# Start the local gateway (loads OPENROUTER_API_KEY from .env)
pnpm --filter @inferenx/gateway run dev

# Open a channel on Testnet & register with gateway
pnpm run cli open --gateway https://testnet-api.inferenx.incepture.dev --network testnet --faucet --deposit 1.0 --asset XLM

# Stream metered inference (Testnet allows free OpenRouter models; Mainnet unlocks all paid models)
pnpm run cli chat "Explain Stellar Soroban channels" --model "google/gemma-4-26b-a4b-it:free"

# Generate metered images & multimodal vision inputs (available via REST API & CLI)
pnpm run cli image "Minimalist Stellar constellation logo" --out /tmp/testnet-image.png

# Top up, settle incrementally, or execute trustless unilateral dispute exit
pnpm run cli topup --amount 0.5
pnpm run cli settle
pnpm run cli dispute --wait`}
          </pre>
        </section>

        {/* Mode A Wire Protocol */}
        <section id="protocol" className="space-y-4">
          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
            2. Mode A SSE Checkpoint Metering
          </h2>
          <div className="rounded-card border border-line-subtle bg-surface p-5">
            <p className="text-[11px] uppercase tracking-[0.06em] text-fg-secondary">
              Why Streaming Channels Beat Per-Request x402 (Exact &amp; Upto)
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-fg-secondary">
              Standard x402 <code>exact</code> charges a flat fee per call, and even x402 v2{" "}
              <code>upto</code> still pre-authorizes a max ceiling and runs a facilitator/on-chain
              settlement on every single request. With Inferenx, an agent opens one Soroban channel
              (a hard blast-radius spend cap), streams hundreds of requests with zero per-request
              settlement via live mid-stream <code>mpp_checkpoint</code> Ed25519 vouchers that halt
              runaway streams before overspending, supports 5 Stellar SEP-41 stablecoins, and
              retains trustless unilateral exit via <code>close_start()</code> + <code>refund()</code>.
            </p>
            <p className="mt-3 border-t border-line-subtle pt-3 text-[12px] leading-relaxed text-muted">
              <strong className="font-medium text-fg-secondary">Unit economics note:</strong> The
              default 3% (300 bps) Mainnet gateway spread assumes direct provider API keys or
              OpenRouter BYOK/Enterprise upstream in production. Standard OpenRouter prepaid credits
              (5.0% USDC / 5.5% card top-up fee) are used here as a unified multi-provider hackathon
              upstream.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-card border border-line-subtle bg-surface p-5">
              <p className="text-[11px] uppercase tracking-[0.06em] text-link">
                Step 1 · HTTP 402 Discovery
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-fg-secondary">
                Requests without <code >X-MPP-Channel</code> receive{" "}
                <code >402 Payment Required</code> with a{" "}
                <code >WWW-Authenticate: Payment</code> challenge carrying
                the factory contract, gateway recipient key, and asset SAC.
              </p>
            </div>
            <div className="rounded-card border border-line-subtle bg-surface p-5">
              <p className="text-[11px] uppercase tracking-[0.06em] text-success">
                Step 2 · Mid-Stream Checkpoints
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-fg-secondary">
                Every checkpoint interval, the gateway emits{" "}
                <code >event: mpp_checkpoint</code>. The SDK signs the new
                cumulative commitment over <code >POST /v1/channels/:id/commit</code>{" "}
                and receives a signed <code >mpp_receipt</code> on completion.
              </p>
            </div>
          </div>
        </section>

        {/* Agents & MCP */}
        <section id="agents" className="space-y-4">
          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
            3. Agent Discovery &amp; MCP Server
          </h2>
          <p className="text-[14px] text-fg-secondary">
            Autonomous agents can self-configure from{" "}
            <code >GET /llms.txt</code> and{" "}
            <code >GET /.well-known/agent.json</code>, or mount{" "}
            <code >@inferenx/mcp-server</code> over stdio (or hosted Streamable HTTP at{" "}
            <code >/mcp</code>) with 6 Mainnet tools (7 on Testnet):{" "}
            <code >inferenx_gateway_info</code>,{" "}
            <code >inferenx_list_models</code>,{" "}
            <code >inferenx_channel_status</code>,{" "}
            <code >inferenx_chat</code>,{" "}
            <code >inferenx_settle_channel</code>,{" "}
            <code >inferenx_close_channel</code>, plus{" "}
            <code >inferenx_open_testnet_channel</code> on Testnet.
          </p>
          <div className="flex items-center gap-2 overflow-x-auto rounded-control border border-line-subtle bg-surface px-4 py-3 text-[12px] text-fg-secondary">
            <Terminal className="h-4 w-4 text-link" />
            <span>INFERENX_GATEWAY_URL=http://localhost:8787 pnpm --filter @inferenx/mcp-server run start</span>
          </div>
        </section>

        {/* Verified Testnet Proofs */}
        <section id="proofs" className="space-y-4">
          <h2 className="text-[22px] font-semibold tracking-[-0.02em] text-fg">
            4. Verified Testnet Proofs
          </h2>
          <div className="rounded-card border border-line-subtle bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-3 text-[13px]">
              <span className="text-fg-secondary">Channel Factory Contract</span>
              <a
                href={`https://stellar.expert/explorer/testnet/contract/${VERIFIED_TESTNET_FACTORY}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[12px] text-link hover:underline"
              >
                {VERIFIED_TESTNET_FACTORY}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
            <div className="mt-3 divide-y divide-line-subtle">
              {VERIFIED_TESTNET_TXS.map((tx) => (
                <div
                  key={tx.txHash}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[12px]"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="rounded-control border border-line-subtle bg-surface-2 px-2 py-0.5 text-[11px] uppercase text-fg">
                      {tx.type}
                    </span>
                    <span className="text-fg-secondary">
                      {tx.channelId.slice(0, 8)}…{tx.channelId.slice(-6)}
                    </span>
                  </div>
                  <a
                    href={tx.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-link hover:underline"
                  >
                    {tx.txHash.slice(0, 12)}…
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
