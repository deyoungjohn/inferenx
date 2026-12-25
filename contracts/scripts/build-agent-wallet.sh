#!/usr/bin/env bash
set -euo pipefail

# Build the Inferenx AgentWallet Soroban Smart Account WASM binary.
# Requires: Stellar CLI 30.x (`stellar`) and Rust wasm32v1-none target.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WALLET_DIR="$ROOT_DIR/contracts/agent-wallet"
CLI="${CHAIN_CLI:-stellar}"

if ! command -v "$CLI" >/dev/null 2>&1; then
  echo "Error: ${CLI} CLI not found. Install Stellar CLI 30.x first." >&2
  exit 1
fi

cd "$WALLET_DIR"
echo "Running AgentWallet Rust unit & integration tests..."
cargo test

echo "Building AgentWallet Soroban WASM (wasm32v1-none)..."
"$CLI" contract build

WASM_PATH="$WALLET_DIR/target/wasm32v1-none/release/agent_wallet.wasm"
echo "Built AgentWallet WASM: $WASM_PATH ($(wc -c < "$WASM_PATH") bytes)"
