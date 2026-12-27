#!/usr/bin/env bash
set -euo pipefail

# One-command cold-clone judge & agent verification script for Inferenx.
#
# Usage:
#   bash scripts/cold-clone-verify.sh               # Local build, typecheck, tests, audit + live Mainnet/Testnet probes
#   bash scripts/cold-clone-verify.sh --testnet     # Also runs zero-secret live Testnet E2E (Friendbot + multimodal + dispute)

RUN_TESTNET=0
for arg in "$@"; do
  case "$arg" in
    --testnet) RUN_TESTNET=1 ;;
    -h|--help)
      echo "Usage: bash scripts/cold-clone-verify.sh [--testnet]"
      echo "  --testnet   Also run zero-secret live Testnet E2E (Friendbot + verify:bugs + verify:dispute + e2e:live)"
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
echo "=== [2/5] Installing Dependencies, Building, Typechecking & Testing ==="
pnpm install --frozen-lockfile
pnpm run build
pnpm run typecheck
pnpm test
pnpm run verify:bugs
pnpm audit --prod --audit-level=high

echo ""
echo "=== [3/5] Running Python Transport Unit Tests (if httpx + cryptography available) ==="
PY_BIN=""
if [ -x python/.venv/bin/python ]; then
  PY_BIN="python/.venv/bin/python"
elif command -v python3 >/dev/null 2>&1; then
  PY_BIN="python3"
fi
if [ -n "$PY_BIN" ] && "$PY_BIN" -c "import httpx, cryptography" >/dev/null 2>&1; then
  PYTHONPATH=python "$PY_BIN" -m unittest discover -s python/tests -v
else
  echo "Skipping Python unit tests (install httpx + cryptography to run locally)."
fi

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
  pnpm run verify:bugs --testnet --skip-local
  pnpm run verify:dispute --testnet
  pnpm run e2e:live -- --testnet
else
  echo "=== [5/5] Skipping Live Testnet On-Chain E2E (pass --testnet to execute) ==="
fi

echo ""
echo "ALL INFERENX VERIFICATION CHECKS PASSED."
