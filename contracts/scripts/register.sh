#!/usr/bin/env bash
set -euo pipefail

# Gives our contracts a name in the Stellar Registry (https://rgstry.xyz). The contracts stay as they are.
#
#   ./contracts/scripts/register.sh testnet <stellar-cli-identity> --dry-run
#   ./contracts/scripts/register.sh mainnet <stellar-cli-identity>
#
# Needs the Stellar CLI 30 and its registry plugin: cargo binstall stellar-registry-cli
# The names go into the open part, `unverified/`. For the managed part, ask at
# https://github.com/stellar-registry/gov/issues/new/choose

NETWORK="${1:-}"
SOURCE="${2:-}"
DRY_RUN="${3:-}"
if [ -z "$SOURCE" ] || { [ -n "$DRY_RUN" ] && [ "$DRY_RUN" != "--dry-run" ]; }; then
  echo "Usage: $0 testnet|mainnet <stellar-cli-identity> [--dry-run]" >&2
  exit 2
fi
case "$NETWORK" in
  mainnet)
    export STELLAR_RPC_URL="${STELLAR_RPC_URL:-https://mainnet.sorobanrpc.com}"
    export STELLAR_NETWORK_PASSPHRASE="Public Global Stellar Network ; September 2015"
    CHANNELS=CB6EPALRD6YWCPQCY7DYP7VTTIHOH6ZT3E4OLZD3GD3XNLIUJ5LFBJUO
    WALLETS=CDFZVZWJKGLRAGADKLCNUZ3ZMHQSYU6ZTKPBD2JL5HGNRMJQQLVF4L3D ;;
  testnet)
    export STELLAR_RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
    export STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
    CHANNELS=CAOGIJSEJPQIUXUH5S5L4UHWEHXC6KAJ3DUWWPZ5KHDESK2FYXIFMUMN
    WALLETS=CBFHG6GV3PQR3K5IL53WU5QXY7ZZJQEC27GUYW4CIDDAPIUNKZ7RK36L ;;
  *) echo "The network is testnet or mainnet." >&2; exit 2 ;;
esac
if ! stellar registry --help >/dev/null 2>&1; then
  echo "The registry plugin is missing. Install it with: cargo binstall stellar-registry-cli" >&2
  exit 1
fi

# Runs one step. Code and contracts that already have a name keep it, so this can be repeated.
TAKEN='5\|11' # the registry's errors for a contract name and for code that is taken
registry() {
  local out
  if out="$(stellar registry "$@" --source "$SOURCE" ${DRY_RUN:+--dry-run} 2>&1)"; then
    echo "ok       $1 $3"
  elif grep -q "Error(Contract, #\(${TAKEN}\))" <<<"$out"; then
    echo "skipped  $1 $3: it already has a name in the registry"
  else
    echo "$out" >&2
    exit 1
  fi
}

# Our own code. The channel's code belongs to Stellar, so only our factory for it gets a name.
registry publish-hash --wasm-name unverified/inferenx-agent-wallet --version 1.0.0 --wasm-hash 0749e331c3fc3a081b31254cc271ffaa5ffe6945e3a3bcee81485872ae03d7b8
registry publish-hash --wasm-name unverified/inferenx-agent-wallet-factory --version 1.0.0 --wasm-hash bbefad86973da3fb44f146c940e187ef0c779ca380547db14ed3b8209bf7e8b6
registry register-contract --contract-name unverified/inferenx-wallet-factory --contract-address "$WALLETS"
registry register-contract --contract-name unverified/inferenx-channel-factory --contract-address "$CHANNELS"
echo "Done on $NETWORK${DRY_RUN:+ (dry run, nothing was sent)}."
