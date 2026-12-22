# AGENTS.md — Inferenx Judge & Developer Runbook

This repository contains **Inferenx**, an open-source pay-per-token AI inference gateway built on **L1 Channel Protocol ("v1")** using **Machine Payments Protocol (MPP)** one-way payment channels (`@chain/mpp/channel`).

## Prerequisites
- **Node.js:** `>= 22.12.0`
- **pnpm:** `10.6.5` (or `>= 10.0.0`)
- **L1 CLI (for contract builds/deployments only):** `30.0.1`
- **L1 Contract Rust SDK (for contract builds only):** `30.0.0`

## How to Run (Verification Commands)

```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm test
```

*(End-to-end Testnet demo command `pnpm run demo:e2e` and hosted gateway/playground instructions are added in Phases 2–5.)*

## Workspace Layout
- `packages/shared`: `BigInt` 7-decimal unit pricing math, SEP-41 asset registry & flag validator, Zod API/SSE/channel schemas, and ed25519 receipt signing/verification.
- `contracts/scripts`: Build and deployment scripts for `chain-experimental/one-way-channel` and its Channel Factory on Testnet and Mainnet.
- Upcoming packages (Phases 2–5): `packages/gateway`, `packages/sdk-client`, `packages/mcp-server`, `packages/cli`, `packages/web`.

## Security & Mainnet Disclosure
- L1's `one-way-channel` contract is currently **experimental and unaudited**.
- Never commit secrets or Mainnet private keys. Configure environment variables via `.env` (copied from `.env.example`) or your hosting provider's secret manager.
- Mainnet deployments enforce `MAX_CHANNEL_DEPOSIT_UNITS` (default 5.00 USDC) and automated `settle()` sweeps.
