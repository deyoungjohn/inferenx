#!/usr/bin/env bash
set -euo pipefail

# Build chain-experimental/one-way-channel channel & factory WASM binaries.
# Requires: chain-cli 30.0.1 and Rust wasm32v1-none target.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTRACT_DIR="$ROOT_DIR/contracts/one-way-channel"

if ! command -v chain >/dev/null 2>&1; then
  echo "Error: chain CLI not found. Install L1 CLI 30.0.1 first." >&2
  exit 1
fi

echo "Using L1 CLI: $(chain --version)"

if [ ! -d "$CONTRACT_DIR/.git" ] && [ ! -f "$CONTRACT_DIR/Cargo.toml" ]; then
  echo "Cloning chain-experimental/one-way-channel into $CONTRACT_DIR..."
  git clone https://github.com/chain-experimental/one-way-channel.git "$CONTRACT_DIR"
fi

cd "$CONTRACT_DIR"
echo "Building L1 Contract WASM contracts..."
chain contract build

echo "Built WASM artifacts:"
find target/wasm32v1-none/release -maxdepth 1 -name "*.wasm" -print
