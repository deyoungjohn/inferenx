#!/usr/bin/env bash
set -euo pipefail

# Upload one-way-channel WASM and deploy the Channel Factory contract on Stellar Testnet or Mainnet.
# Usage:
#   STELLAR_NETWORK=testnet STELLAR_SOURCE=<identity> ./contracts/scripts/deploy-factory.sh
#   STELLAR_NETWORK=mainnet STELLAR_SOURCE=<identity> ADMIN_PUBLIC_KEY=<G...> ./contracts/scripts/deploy-factory.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTRACT_DIR="$ROOT_DIR/contracts/one-way-channel"
NETWORK="${STELLAR_NETWORK:-testnet}"
SOURCE="${STELLAR_SOURCE:-}"

if [ -z "$SOURCE" ]; then
  echo "Usage: STELLAR_NETWORK=testnet|mainnet STELLAR_SOURCE=<stellar-cli-identity> $0" >&2
  exit 1
fi

if ! command -v stellar >/dev/null 2>&1; then
  echo "Error: stellar CLI not found. Install Stellar CLI 30.0.1 first." >&2
  exit 1
fi

CHANNEL_WASM="$(find "$CONTRACT_DIR/target" -name "*one_way_channel*.wasm" ! -name "*factory*" | head -n 1 || true)"
FACTORY_WASM="$(find "$CONTRACT_DIR/target" -name "*factory*.wasm" | head -n 1 || true)"

if [ -z "$CHANNEL_WASM" ] || [ -z "$FACTORY_WASM" ]; then
  echo "WASM artifacts missing. Run ./contracts/scripts/build-wasm.sh first." >&2
  exit 1
fi

ADMIN_PUBLIC_KEY="${ADMIN_PUBLIC_KEY:-$(stellar keys address "$SOURCE")}"

echo "Uploading channel WASM ($CHANNEL_WASM) to $NETWORK..."
CHANNEL_WASM_HASH="$(stellar contract upload \
  --network "$NETWORK" \
  --source "$SOURCE" \
  --wasm "$CHANNEL_WASM")"

echo "Channel WASM Hash: $CHANNEL_WASM_HASH"
echo "Deploying Channel Factory ($FACTORY_WASM) to $NETWORK with admin $ADMIN_PUBLIC_KEY..."

FACTORY_ID="$(stellar contract deploy \
  --network "$NETWORK" \
  --source "$SOURCE" \
  --wasm "$FACTORY_WASM" \
  -- \
  --admin "$ADMIN_PUBLIC_KEY" \
  --wasm_hash "$CHANNEL_WASM_HASH")"

EXPLORER_BASE="https://stellar.expert/explorer/testnet"
if [ "$NETWORK" = "mainnet" ] || [ "$NETWORK" = "public" ]; then
  EXPLORER_BASE="https://stellar.expert/explorer/public"
fi

echo ""
echo "=== Deployment Complete ($NETWORK) ==="
echo "CHANNEL_WASM_HASH=$CHANNEL_WASM_HASH"
echo "CHANNEL_FACTORY_CONTRACT=$FACTORY_ID"
echo "Explorer: $EXPLORER_BASE/contract/$FACTORY_ID"
