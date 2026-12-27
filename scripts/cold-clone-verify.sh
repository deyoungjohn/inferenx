#!/usr/bin/env bash
set -euo pipefail

# One-command cold-clone judge & agent verification script for Inferenx.
#
# Usage:
#   bash scripts/cold-clone-verify.sh               # Local build, typecheck, tests, audit + live Mainnet/Testnet probes
#   bash scripts/cold-clone-verify.sh --testnet     # Also runs zero-secret live Testnet E2E (agents, attacks, payments, wallet, web app)

RUN_TESTNET=0
for arg in "$@"; do
  case "$arg" in
    --testnet) RUN_TESTNET=1 ;;
    -h|--help)
      echo "Usage: bash scripts/cold-clone-verify.sh [--testnet]"
      echo "  --testnet   Also run zero-secret live Testnet E2E (agents, attacks, payments, wallet, web app; about 12 minutes)"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "=== [1/5] Checking Toolchain (Node >= 22, pnpm) ==="
node -v
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "ERROR: Node.js >= 22 is required (found $(node -v))." >&2
  exit 1
fi
pnpm -v

echo ""
echo "=== [2/5] Installing Dependencies, Building & Typechecking ==="
pnpm install --frozen-lockfile
pnpm run build
pnpm run typecheck
pnpm audit --prod --audit-level=high

echo ""
echo "=== [3/5] Running Every Offline Test Suite ==="
pnpm run verify --quiet

echo ""
echo "=== [4/5] Probing Live Mainnet, Testnet & Web Endpoints ==="
probe() {
  local url="$1"
  local expected="${2:-200}"
  local code
  code=$(curl -sS -o /tmp/inferenx_probe_body -w "%{http_code}" --max-time 15 "$url")
  if [ "$code" != "$expected" ]; then
    echo "FAIL: $url returned HTTP $code (expected $expected)" >&2
    exit 1
  fi
  echo "PASS [$code] $url"
}

probe "https://api.inferenx.incepture.dev/health"
probe "https://api.inferenx.incepture.dev/v1/assets"
probe "https://api.inferenx.incepture.dev/v1/models"
probe "https://api.inferenx.incepture.dev/v1/images/models"
probe "https://api.inferenx.incepture.dev/v1/stats"
probe "https://api.inferenx.incepture.dev/llms.txt"
probe "https://api.inferenx.incepture.dev/.well-known/agent.json"
probe "https://api.inferenx.incepture.dev/.well-known/mpp.json"
probe "https://testnet-api.inferenx.incepture.dev/health"
probe "https://inferenx.incepture.dev"
probe "https://inferenx.incepture.dev/explorer"
probe "https://inferenx.incepture.dev/app/wallet"
rm -f /tmp/inferenx_probe_body

echo ""
if [ "$RUN_TESTNET" -eq 1 ]; then
  echo "=== [5/5] Running Zero-Secret Live Testnet On-Chain Verification ==="
  pnpm run verify --testnet --quiet --skip unit,python-unit,contracts,bugs,threats-code
else
  echo "=== [5/5] Skipping Live Testnet On-Chain E2E (pass --testnet to execute) ==="
fi

echo ""
echo "ALL INFERENX VERIFICATION CHECKS PASSED."
