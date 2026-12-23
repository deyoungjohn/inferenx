#!/usr/bin/env bash
set -euo pipefail

# Upload one-way-channel WASM and deploy the Channel Factory contract on Stellar Testnet or Mainnet.
# Usage:
#   CHAIN_NETWORK=testnet CHAIN_SOURCE=<identity> ./contracts/scripts/deploy-factory.sh
#   CHAIN_NETWORK=inferenx-mainnet CHAIN_SOURCE=<identity> ADMIN_PUBLIC_KEY=<G...> ./contracts/scripts/deploy-factory.sh

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTRACT_DIR="$ROOT_DIR/contracts/one-way-channel"
RELEASE_DIR="$CONTRACT_DIR/target/wasm32v1-none/release"
CLI="${CHAIN_CLI:-stellar}"
NETWORK="${CHAIN_NETWORK:-testnet}"
SOURCE="${CHAIN_SOURCE:-}"
FEE="${DEPLOY_FEE:-100000}"

if [ -z "$SOURCE" ]; then
  echo "Usage: CHAIN_NETWORK=testnet|inferenx-mainnet CHAIN_SOURCE=<stellar-cli-identity> $0" >&2
  exit 1
fi

if ! command -v "$CLI" >/dev/null 2>&1; then
  echo "Error: ${CLI} CLI not found. Install Stellar CLI 30.x first." >&2
  exit 1
fi

CHANNEL_WASM="$RELEASE_DIR/channel.wasm"
FACTORY_WASM="$RELEASE_DIR/channel_factory.wasm"

if [ ! -f "$CHANNEL_WASM" ] || [ ! -f "$FACTORY_WASM" ]; then
  echo "WASM artifacts missing in $RELEASE_DIR. Run ./contracts/scripts/build-wasm.sh first." >&2
  exit 1
fi

ADMIN_PUBLIC_KEY="${ADMIN_PUBLIC_KEY:-$("$CLI" keys address "$SOURCE")}"

echo "Uploading channel WASM ($CHANNEL_WASM) to $NETWORK (fee=$FEE stroops)..."
CHANNEL_WASM_HASH="$("$CLI" contract upload \
  --network "$NETWORK" \
  --source "$SOURCE" \
  --fee "$FEE" \
  --wasm "$CHANNEL_WASM")"

echo "Channel WASM Hash: $CHANNEL_WASM_HASH"
echo "Deploying Channel Factory ($FACTORY_WASM) to $NETWORK with admin $ADMIN_PUBLIC_KEY (fee=$FEE stroops)..."

FACTORY_ID="$("$CLI" contract deploy \
  --network "$NETWORK" \
  --source "$SOURCE" \
  --fee "$FEE" \
  --wasm "$FACTORY_WASM" \
  -- \
  --admin "$ADMIN_PUBLIC_KEY" \
  --wasm_hash "$CHANNEL_WASM_HASH")"

EXPLORER_BASE="https://stellar.expert/explorer/testnet"
if [[ "$NETWORK" == *"mainnet"* ]] || [ "$NETWORK" = "public" ]; then
  EXPLORER_BASE="https://stellar.expert/explorer/public"
fi

echo ""
echo "=== Deployment Complete ($NETWORK) ==="
echo "CHANNEL_WASM_HASH=$CHANNEL_WASM_HASH"
echo "CHANNEL_FACTORY_CONTRACT=$FACTORY_ID"
echo "Explorer: $EXPLORER_BASE/contract/$FACTORY_ID"
