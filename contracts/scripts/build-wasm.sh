#!/usr/bin/env bash
set -euo pipefail

# Build stellar-experimental/one-way-channel channel & factory WASM binaries.
# Requires: stellar-cli 30.0.1 and Rust wasm32v1-none target.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTRACT_DIR="$ROOT_DIR/contracts/one-way-channel"

if ! command -v stellar >/dev/null 2>&1; then
  echo "Error: stellar CLI not found. Install Stellar CLI 30.0.1 first." >&2
  exit 1
fi

echo "Using Stellar CLI: $(stellar --version)"

if [ ! -d "$CONTRACT_DIR/.git" ] && [ ! -f "$CONTRACT_DIR/Cargo.toml" ]; then
  echo "Cloning stellar-experimental/one-way-channel into $CONTRACT_DIR..."
  git clone https://github.com/stellar-experimental/one-way-channel.git "$CONTRACT_DIR"
fi

cd "$CONTRACT_DIR"
echo "Building Soroban WASM contracts..."
stellar contract build

echo "Built WASM artifacts:"
find target/wasm32v1-none/release -maxdepth 1 -name "*.wasm" -print
