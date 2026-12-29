#!/usr/bin/env bash
set -euo pipefail

# Adds `stellar inferenx` to the Stellar CLI, which finds plugins as programs named `stellar-...` on your PATH.
# `stellar checkout` reaches us only up to Stellar CLI 30.0. Version 30.1 has a command of its own with that name.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLI_DIR="$ROOT_DIR/packages/cli"

# Pick a writable bin dir already on PATH (preferring ~/bin or ~/.local/bin)
BIN_DIR="${STELLAR_PLUGIN_DIR:-}"
if [ -z "$BIN_DIR" ]; then
  if [ -d "$HOME/bin" ] && [[ ":$PATH:" == *":$HOME/bin:"* ]]; then
    BIN_DIR="$HOME/bin"
  elif [ -d "$HOME/.local/bin" ] && [[ ":$PATH:" == *":$HOME/.local/bin:"* ]]; then
    BIN_DIR="$HOME/.local/bin"
  else
    BIN_DIR="$HOME/.local/bin"
    mkdir -p "$BIN_DIR"
  fi
fi

# Rebuild if dist/ artifacts are missing or older than TypeScript sources
if [ ! -f "$CLI_DIR/dist/stellar-checkout.js" ] || [ ! -f "$CLI_DIR/dist/bin.js" ] || \
   [ -n "$(find "$CLI_DIR/src" -name '*.ts' -newer "$CLI_DIR/dist/stellar-checkout.js" 2>/dev/null | head -n 1)" ]; then
  echo "Building @inferenx/cli..."
  pnpm --dir "$ROOT_DIR" --filter @inferenx/shared --filter @inferenx/sdk-client --filter @inferenx/cli run build
fi

for target in "$CLI_DIR/dist/stellar-checkout.js" "$CLI_DIR/dist/bin.js"; do
  if [ ! -f "$target" ] || [ -L "$target" ]; then
    echo "Error: expected regular build artifact at $target" >&2
    exit 1
  fi
  if [ ! -O "$target" ]; then
    echo "Error: refusing to install artifact not owned by current user: $target" >&2
    exit 1
  fi
  chmod 0755 "$target"
done

ln -sf "$CLI_DIR/dist/stellar-checkout.js" "$BIN_DIR/stellar-checkout"
ln -sf "$CLI_DIR/dist/bin.js" "$BIN_DIR/stellar-inferenx"

echo "Installed Stellar CLI plugins into $BIN_DIR:"
echo "  stellar inferenx <command>        everything the inferenx command can do"
echo "  stellar inferenx checkout <url>   pays x402, MPP and Inferenx endpoints"

if command -v stellar >/dev/null 2>&1; then
  echo ""
  echo "Verifying with \`stellar plugin ls\`:"
  stellar plugin ls || true
fi
