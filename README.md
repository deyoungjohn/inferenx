# Inferenx

**Pay-per-token AI inference over Stellar MPP payment channels (Protocol 30 "Bell").**

Built for **Stellar Hacks: Full Orbit**, Inferenx upgrades zero-account, zero-API-key AI inference from flat per-request HTTP 402 billing to true **streaming per-token micropayments** over Soroban `one-way-channel` payment channels (`@stellar/mpp/channel`), with full lifecycle support (`open`, off-chain cumulative commitments, `top_up`, incremental `settle`, cooperative `close`, and funder dispute resolution `close_start` + `refund`).

> **Experimental Contract Notice:** Stellar's `one-way-channel` Soroban contract is currently unaudited and the Stellar MPP channel specification is a draft. Mainnet usage is capped by default (`MAX_CHANNEL_DEPOSIT_STROOPS=50000000`, i.e., 5.00 USDC) and full Testnet parity is provided for zero-risk evaluation.

## Current Build Status
- [x] **Phase 1:** pnpm monorepo scaffold, `@inferenx/shared` (exact `BigInt` 7-decimal stroop pricing, SEP-41 multi-stablecoin registry & flag validator, Zod v4 schemas, ed25519 receipt signing), contract build/deploy scripts, and GitHub Actions CI.
- [ ] **Phase 2:** Hono MPP Gateway core (`@stellar/mpp/channel` + `@stellar/mpp/charge`), atomic commitment store, Testnet E2E lifecycle.
- [ ] **Phase 3:** Mode A live SSE mid-stream checkpoint metering, OpenRouter/Workers AI/Ollama adapters, `@inferenx/sdk-client`.
- [ ] **Phase 4:** `/llms.txt`, `/.well-known/agent.json` (A2A Agent Card), MCP server, and `inferenx` CLI.
- [ ] **Phase 5:** Interactive Web Playground (Stellar Wallets Kit) & public transparency dashboard.
- [ ] **Phase 6:** Multi-stablecoin guardrails, auto-`settle` sweeper, Mainnet Factory deployment & canary tx hashes.

## How to Run

### Prerequisites
- Node.js `>= 22.12.0`
- pnpm `>= 10.0.0`
- Stellar CLI `30.0.1` *(optional — only required for compiling/deploying the `one-way-channel` contract)*

### Build, Typecheck & Test
```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm test
```

### Deploy `one-way-channel` Factory (Testnet / Mainnet)
```bash
./contracts/scripts/build-wasm.sh
STELLAR_NETWORK=testnet STELLAR_SOURCE=<YOUR_STELLAR_CLI_IDENTITY> ./contracts/scripts/deploy-factory.sh
```