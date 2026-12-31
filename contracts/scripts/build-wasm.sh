#!/usr/bin/env bash
set -euo pipefail

# Build stellar-experimental/one-way-channel channel & factory WASM binaries.
# Requires: Stellar CLI 30.x (`stellar`) and Rust wasm32v1-none target.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTRACT_DIR="$ROOT_DIR/contracts/one-way-channel"
# The commit that runs on Stellar, also in scripts/contracts/verify-build.ts. A newer one is code that nobody here has read.
CONTRACT_COMMIT="25dea1b"
CLI="${CHAIN_CLI:-stellar}"

if ! command -v "$CLI" >/dev/null 2>&1; then
  echo "Error: ${CLI} CLI not found. Install Stellar CLI 30.x first: https://developers.stellar.org/docs/tools/cli/install-cli" >&2
  exit 1
fi

echo "Using Stellar CLI: $("$CLI" --version)"

if [ ! -d "$CONTRACT_DIR/.git" ] && [ ! -f "$CONTRACT_DIR/Cargo.toml" ]; then
  echo "Cloning stellar-experimental/one-way-channel into $CONTRACT_DIR..."
  git clone https://github.com/stellar-experimental/one-way-channel.git "$CONTRACT_DIR"
  git -C "$CONTRACT_DIR" checkout --quiet "$CONTRACT_COMMIT"
fi

cd "$CONTRACT_DIR"
echo "Building Soroban WASM contracts..."
"$CLI" contract build

echo "Built WASM artifacts:"
find target/wasm32v1-none/release -maxdepth 1 -name "*.wasm" -print
