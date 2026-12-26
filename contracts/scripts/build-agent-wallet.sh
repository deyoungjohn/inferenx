#!/usr/bin/env bash
set -euo pipefail

# Build both the Inferenx AgentWallet Smart Account AND AgentWalletFactory Soroban WASMs.
# Requires: Stellar CLI 30.x (`stellar`) and Rust wasm32v1-none target.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WALLET_DIR="$ROOT_DIR/contracts/agent-wallet"
FACTORY_DIR="$ROOT_DIR/contracts/agent-wallet-factory"
CLI="${CHAIN_CLI:-stellar}"

# LOW-1: Validate CHAIN_CLI against trusted binary basenames (stellar / soroban)
CLI_BASE="$(basename -- "$CLI")"
if [ "$CLI_BASE" != "stellar" ] && [ "$CLI_BASE" != "soroban" ]; then
  echo "Error: CHAIN_CLI must refer to a 'stellar' or 'soroban' binary (got '$CLI')." >&2
  exit 1
fi
if ! command -v "$CLI" >/dev/null 2>&1; then
  echo "Error: ${CLI} CLI not found. Install Stellar CLI 30.x first." >&2
  exit 1
fi

cd "$WALLET_DIR"
echo "1. Testing & building AgentWallet smart account..."
cargo test
"$CLI" contract build
WASM_PATH="$WALLET_DIR/target/wasm32v1-none/release/agent_wallet.wasm"
echo "   Built: $WASM_PATH ($(wc -c < "$WASM_PATH") bytes)"

cd "$FACTORY_DIR"
echo "2. Testing & building AgentWalletFactory..."
cargo test
"$CLI" contract build
FACTORY_WASM="$FACTORY_DIR/target/wasm32v1-none/release/agent_wallet_factory.wasm"
echo "   Built: $FACTORY_WASM ($(wc -c < "$FACTORY_WASM") bytes)"
