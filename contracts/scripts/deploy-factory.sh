#!/usr/bin/env bash
set -euo pipefail

# Upload one-way-channel WASM and deploy the Channel Factory contract on Testnet or Mainnet.
# Usage:
#   CHAIN_NETWORK=testnet CHAIN_SOURCE=<identity> ./contracts/scripts/deploy-factory.sh
#   CHAIN_NETWORK=mainnet CHAIN_SOURCE=<identity> ADMIN_PUBLIC_KEY=<G...> ./contracts/scripts/deploy-factory.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTRACT_DIR="$ROOT_DIR/contracts/one-way-channel"
RELEASE_DIR="$CONTRACT_DIR/target/wasm32v1-none/release"
NETWORK="${CHAIN_NETWORK:-testnet}"
SOURCE="${CHAIN_SOURCE:-}"

if [ -z "$SOURCE" ]; then
  echo "Usage: CHAIN_NETWORK=testnet|mainnet CHAIN_SOURCE=<chain-cli-identity> $0" >&2
  exit 1
fi

if ! command -v chain >/dev/null 2>&1; then
  echo "Error: chain CLI not found. Install L1 CLI 30.0.1 first." >&2
  exit 1
fi

CHANNEL_WASM="$RELEASE_DIR/channel.wasm"
FACTORY_WASM="$RELEASE_DIR/channel_factory.wasm"

if [ ! -f "$CHANNEL_WASM" ] || [ ! -f "$FACTORY_WASM" ]; then
  echo "WASM artifacts missing in $RELEASE_DIR. Run ./contracts/scripts/build-wasm.sh first." >&2
  exit 1
fi

ADMIN_PUBLIC_KEY="${ADMIN_PUBLIC_KEY:-$(chain keys address "$SOURCE")}"

echo "Uploading channel WASM ($CHANNEL_WASM) to $NETWORK..."
CHANNEL_WASM_HASH="$(chain contract upload \
  --network "$NETWORK" \
  --source "$SOURCE" \
  --wasm "$CHANNEL_WASM")"

echo "Channel WASM Hash: $CHANNEL_WASM_HASH"
echo "Deploying Channel Factory ($FACTORY_WASM) to $NETWORK with admin $ADMIN_PUBLIC_KEY..."

FACTORY_ID="$(chain contract deploy \
  --network "$NETWORK" \
  --source "$SOURCE" \
  --wasm "$FACTORY_WASM" \
  -- \
  --admin "$ADMIN_PUBLIC_KEY" \
  --wasm_hash "$CHANNEL_WASM_HASH")"

EXPLORER_BASE="https://explorer.inferenx.dev/explorer/testnet"
if [ "$NETWORK" = "mainnet" ] || [ "$NETWORK" = "public" ]; then
  EXPLORER_BASE="https://explorer.inferenx.dev/explorer/public"
fi

echo ""
echo "=== Deployment Complete ($NETWORK) ==="
echo "CHANNEL_WASM_HASH=$CHANNEL_WASM_HASH"
echo "CHANNEL_FACTORY_CONTRACT=$FACTORY_ID"
echo "Explorer: $EXPLORER_BASE/contract/$FACTORY_ID"
