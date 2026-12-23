#!/usr/bin/env bash
set -euo pipefail

# Inferenx WSL -> Lightsail deployment & operations CLI
# Run from WSL anywhere once symlinked into ~/bin/inferenx.sh:
#   inferenx.sh --deploy
#   inferenx.sh --update
#   inferenx.sh --testnet --env
#   inferenx.sh --testnet --update
#   inferenx.sh --backup

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
REPO_ROOT="${INFERENX_REPO_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}"

TARGET_NETWORK="mainnet"
ARGS=()
for arg in "$@"; do
  if [[ "$arg" == "--testnet" ]]; then
    TARGET_NETWORK="testnet"
  elif [[ "$arg" == "--mainnet" ]]; then
    TARGET_NETWORK="mainnet"
  else
    ARGS+=("$arg")
  fi
done
set -- "${ARGS[@]}"

SSH_HOST="${DEPLOY_SSH_HOST:-lightsail}"
REMOTE_DIR="${DEPLOY_REMOTE_DIR:-/home/ubuntu/inferenx}"
REMOTE_BACKUP_DIR="${DEPLOY_REMOTE_BACKUP_DIR:-/home/ubuntu/backups/inferenx}"
LOCAL_BACKUP_DIR="${REPO_ROOT}/backups"
CADDYFILE_PATH="${DEPLOY_CADDYFILE:-/etc/caddy/Caddyfile}"

if [[ "$TARGET_NETWORK" == "testnet" ]]; then
  DOMAIN="${DEPLOY_DOMAIN:-testnet-api.inferenx.incepture.dev}"
  PM2_APP="${DEPLOY_PM2_APP:-inferenx-gateway-testnet}"
  GATEWAY_PORT="${DEPLOY_GATEWAY_PORT:-8788}"
  ENV_FILE_NAME="${DEPLOY_ENV_FILE:-.env.testnet}"
else
  DOMAIN="${DEPLOY_DOMAIN:-api.inferenx.incepture.dev}"
  PM2_APP="${DEPLOY_PM2_APP:-inferenx-gateway}"
  GATEWAY_PORT="${DEPLOY_GATEWAY_PORT:-8787}"
  ENV_FILE_NAME="${DEPLOY_ENV_FILE:-.env}"
fi

# Non-interactive SSH shells skip ~/.bashrc, so hydrate PATH for fnm/pnpm/pm2
# and prefer our isolated user-local pnpm 10 binary without touching global pnpm.
REMOTE_ENV_INIT='
export PATH="$HOME/.inferenx-tools/node_modules/.bin:$HOME/.local/bin:$HOME/.local/share/pnpm:$HOME/.npm-global/bin:/usr/local/bin:$PATH"
for fnm_dir in /opt/fnm "$HOME/.local/share/fnm" "$HOME/.fnm"; do
  if [[ -d "$fnm_dir" ]]; then
    export FNM_DIR="$fnm_dir"
    export PATH="$fnm_dir:$PATH"
    for bin_dir in "$fnm_dir"/aliases/default/bin "$fnm_dir"/node-versions/*/installation/bin; do
      [[ -d "$bin_dir" ]] && export PATH="$bin_dir:$PATH"
    done
  fi
done
if command -v fnm >/dev/null 2>&1; then
  eval "$(fnm env --shell bash 2>/dev/null)" || true
fi
if command -v node >/dev/null 2>&1; then
  export PATH="$HOME/.inferenx-tools/node_modules/.bin:$(dirname "$(command -v node)"):$PATH"
fi
'

log()  { printf "\033[1;36m[inferenx:%s]\033[0m %s\n" "$TARGET_NETWORK" "$*"; }
ok()   { printf "\033[1;32m[ok]\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m[warn]\033[0m %s\n" "$*"; }
err()  { printf "\033[1;31m[error]\033[0m %s\n" "$*" >&2; exit 1; }

usage() {
  cat <<EOF
Usage: inferenx.sh [--mainnet|--testnet] <command> [options]

Network target flags (default: --mainnet):
  --mainnet             Target api.inferenx.incepture.dev (port 8787, pm2: inferenx-gateway, .env)
  --testnet             Target testnet-api.inferenx.incepture.dev (port 8788, pm2: inferenx-gateway-testnet, .env.testnet)

Commands (run from WSL; operates on '${SSH_HOST}' -> https://${DOMAIN}):
  --deploy              Deploy app on server (skips already-installed tools, appends Caddy block safely, starts pm2)
  --update              Sync latest code to server, install/build, reload gateway, ensure Caddy block exists, verify /health
  --sync-env, --env     Upload local ${ENV_FILE_NAME} to server (chmod 600) and start/restart gateway
  --backup              Snapshot remote .data/* + .env/.env.testnet on server and download to ./backups/
  --restore <file>      Restore a backup .tar.gz archive to server and restart gateway
  --status              Show pm2 status, Caddy status, disk usage, and live /health JSON
  --logs [lines]        Tail live pm2 logs (default: 100 lines)
  --restart             Restart only ${PM2_APP} on server
  --test                Probe live HTTPS endpoints (/health, /v1/models, /v1/stats, /llms.txt, agent.json)
  --help                Show this help

Environment overrides:
  DEPLOY_SSH_HOST       SSH alias/host (default: lightsail)
  DEPLOY_DOMAIN         Public HTTPS domain (default: api.inferenx.incepture.dev / testnet-api.inferenx.incepture.dev)
  DEPLOY_REMOTE_DIR     Remote install directory (default: auto-detected \$HOME/inferenx)
  DEPLOY_CADDYFILE      Remote Caddyfile path (default: /etc/caddy/Caddyfile)
  DEPLOY_ENV_FILE       Local/remote env filename (default: .env / .env.testnet)
EOF
}

resolve_remote_home() {
  local rhome
  rhome="$(ssh "$SSH_HOST" 'printf %s "$HOME"')" || err "Cannot reach '${SSH_HOST}' via ssh."
  if [[ -z "${DEPLOY_REMOTE_DIR:-}" ]]; then
    REMOTE_DIR="${rhome}/inferenx"
  fi
  if [[ -z "${DEPLOY_REMOTE_BACKUP_DIR:-}" ]]; then
    REMOTE_BACKUP_DIR="${rhome}/backups/inferenx"
  fi
}

sync_code() {
  log "Bundling local HEAD and syncing to ${SSH_HOST}:${REMOTE_DIR}..."
  local tmp_bundle
  tmp_bundle="$(mktemp /tmp/inferenx-deploy-XXXXXX.bundle)"
  git -C "$REPO_ROOT" bundle create "$tmp_bundle" HEAD >/dev/null
  ssh "$SSH_HOST" "mkdir -p '${REMOTE_DIR}'"
  local remote_bundle
  remote_bundle="$(ssh "$SSH_HOST" "mktemp /tmp/inferenx-deploy-XXXXXX.bundle")"
  scp -q "$tmp_bundle" "${SSH_HOST}:${remote_bundle}"

  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" "$remote_bundle" <<'REMOTE'
set -euo pipefail
REMOTE_DIR="$1"
REMOTE_BUNDLE="$2"
trap 'rm -f "$REMOTE_BUNDLE"' EXIT
if [[ ! -d "$REMOTE_DIR/.git" ]]; then
  git clone "$REMOTE_BUNDLE" "$REMOTE_DIR"
else
  cd "$REMOTE_DIR"
  git fetch "$REMOTE_BUNDLE" HEAD
  git reset --hard FETCH_HEAD
fi
REMOTE
  rm -f "$tmp_bundle"
  ok "Code synced to ${SSH_HOST}:${REMOTE_DIR}"
}

sync_env() {
  local local_env="${REPO_ROOT}/${ENV_FILE_NAME}"
  [[ -f "$local_env" ]] || err "Local ${ENV_FILE_NAME} not found at ${local_env}."

  log "Uploading ${ENV_FILE_NAME} to ${SSH_HOST}:${REMOTE_DIR}/${ENV_FILE_NAME}..."
  ssh "$SSH_HOST" "mkdir -p '${REMOTE_DIR}'"
  scp -q "$local_env" "${SSH_HOST}:${REMOTE_DIR}/${ENV_FILE_NAME}"
  ssh "$SSH_HOST" "chmod 600 '${REMOTE_DIR}/${ENV_FILE_NAME}'"

  if grep -q '^CHAIN_NETWORK=testnet' "$local_env" && ! grep -q '^ALLOW_PUBLIC_TESTNET=true' "$local_env"; then
    warn "CHAIN_NETWORK=testnet without ALLOW_PUBLIC_TESTNET=true in ${ENV_FILE_NAME}: production gateway will refuse to boot unless you opt in explicitly."
  fi
  ok "${ENV_FILE_NAME} synced (chmod 600)"
}

check_server_deps() {
  log "Verifying required tools on ${SSH_HOST} (non-destructive; isolates pnpm 10 locally if needed)..."
  ssh "$SSH_HOST" bash -s <<REMOTE
set -euo pipefail
${REMOTE_ENV_INIT}

if ! command -v node >/dev/null 2>&1 || [[ "\$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 22 ]]; then
  echo "ERROR: Node.js 22+ is required on the server (found: \$(node -v 2>/dev/null || echo none))." >&2
  exit 1
fi

PNPM_MAJOR=0
if command -v pnpm >/dev/null 2>&1; then
  PNPM_MAJOR="\$(pnpm -v | cut -d. -f1)"
fi
if [[ "\$PNPM_MAJOR" -lt 10 ]]; then
  echo "Installing isolated pnpm@10.6.5 into \$HOME/.inferenx-tools (leaving global pnpm untouched)..."
  mkdir -p "\$HOME/.inferenx-tools"
  npm install --prefix "\$HOME/.inferenx-tools" --no-save pnpm@10.6.5
  export PATH="\$HOME/.inferenx-tools/node_modules/.bin:\$PATH"
fi

if ! command -v pm2 >/dev/null 2>&1; then
  echo "ERROR: pm2 not found in PATH on server (\$PATH). Install pm2 or expose it in PATH." >&2
  exit 1
fi

if ! command -v caddy >/dev/null 2>&1; then
  echo "ERROR: caddy not found on server; install Caddy first so existing reverse proxy configs are preserved." >&2
  exit 1
fi

echo "Found: node=\$(node -v), pnpm=\$(pnpm -v), pm2=\$(pm2 -v), caddy=\$(caddy version | head -n1)"
REMOTE
  ok "Server runtime dependencies verified"
}

configure_caddy() {
  log "Ensuring Caddy site block for https://${DOMAIN} -> 127.0.0.1:${GATEWAY_PORT} (append-only)..."
  ssh "$SSH_HOST" bash -s -- "$DOMAIN" "$GATEWAY_PORT" "$CADDYFILE_PATH" <<'REMOTE'
set -euo pipefail
DOMAIN="$1"
PORT="$2"
CADDYFILE="$3"

if [[ ! -f "$CADDYFILE" ]]; then
  echo "ERROR: ${CADDYFILE} not found on server. Set DEPLOY_CADDYFILE if it lives elsewhere." >&2
  exit 1
fi

if grep -qE "^[[:space:]]*${DOMAIN}([[:space:]]|\{|$)" "$CADDYFILE"; then
  echo "Caddyfile already contains a block for ${DOMAIN}; leaving ${CADDYFILE} untouched."
  exit 0
fi

BACKUP="${CADDYFILE}.bak.$(date -u +%Y%m%dT%H%M%SZ)"
sudo cp -p "$CADDYFILE" "$BACKUP"

sudo tee -a "$CADDYFILE" >/dev/null <<EOF

# Added by inferenx.sh (append-only)
${DOMAIN} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:${PORT} {
        flush_interval -1
        header_up X-Real-IP {remote_host}
        header_up -CF-Connecting-IP
    }
}
EOF

if ! sudo caddy validate --config "$CADDYFILE"; then
  echo "Caddy validation failed; restoring ${BACKUP}..." >&2
  sudo cp -p "$BACKUP" "$CADDYFILE"
  exit 1
fi

sudo systemctl reload caddy
REMOTE
  ok "Caddy verified/updated safely (append-only) for https://${DOMAIN}"
}

build_and_reload() {
  log "Building (if needed) and reloading ${PM2_APP} (${ENV_FILE_NAME}) on ${SSH_HOST}..."
  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" "$PM2_APP" "$ENV_FILE_NAME" "${FORCE_BUILD:-0}" <<REMOTE
set -euo pipefail
${REMOTE_ENV_INIT}
REMOTE_DIR="\$1"
PM2_APP="\$2"
ENV_FILE_NAME="\$3"
FORCE_BUILD="\$4"

cd "\$REMOTE_DIR"
CURRENT_SHA="\$(git rev-parse HEAD 2>/dev/null || echo '')"
BUILT_SHA_FILE="\${REMOTE_DIR}/.inferenx-built-sha"
LAST_BUILT_SHA=""
if [[ -f "\$BUILT_SHA_FILE" ]]; then
  LAST_BUILT_SHA="\$(cat "\$BUILT_SHA_FILE" 2>/dev/null || echo '')"
fi

if [[ "\$FORCE_BUILD" != "1" && -n "\$CURRENT_SHA" && "\$CURRENT_SHA" == "\$LAST_BUILT_SHA" && -f "packages/gateway/dist/server.js" ]]; then
  echo "Build already up-to-date for \${CURRENT_SHA:0:7}; skipping pnpm install & build."
else
  pnpm install --frozen-lockfile
  pnpm run build
  if [[ -n "\$CURRENT_SHA" ]]; then
    printf '%s\n' "\$CURRENT_SHA" > "\$BUILT_SHA_FILE"
  fi
fi

if pm2 describe "\$PM2_APP" >/dev/null 2>&1; then
  INFERENX_ENV_FILE="\$ENV_FILE_NAME" NODE_ENV=production pm2 reload "\$PM2_APP" --update-env || \
    INFERENX_ENV_FILE="\$ENV_FILE_NAME" NODE_ENV=production pm2 restart "\$PM2_APP" --update-env
else
  INFERENX_ENV_FILE="\$ENV_FILE_NAME" NODE_ENV=production pm2 start packages/gateway/dist/server.js --name "\$PM2_APP" --cwd "\$REMOTE_DIR" --update-env
fi
pm2 save
REMOTE
  ok "${PM2_APP} running"
}

check_health() {
  log "Checking https://${DOMAIN}/health ..."
  sleep 2
  if curl -fsS "https://${DOMAIN}/health"; then
    printf "\n"
    ok "Gateway healthy at https://${DOMAIN}"
  else
    warn "HTTPS check failed (DNS or TLS cert may still be propagating). Checking localhost on server:"
    ssh "$SSH_HOST" "curl -fsS http://127.0.0.1:${GATEWAY_PORT}/health"
    printf "\n"
  fi
}

cmd_deploy() {
  resolve_remote_home
  check_server_deps
  sync_code
  sync_env
  build_and_reload
  configure_caddy
  check_health
}

cmd_update() {
  resolve_remote_home
  check_server_deps
  sync_code
  build_and_reload
  configure_caddy
  check_health
}

cmd_sync_env() {
  resolve_remote_home
  sync_env
  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" "$PM2_APP" "$ENV_FILE_NAME" <<REMOTE
set -euo pipefail
${REMOTE_ENV_INIT}
REMOTE_DIR="\$1"
PM2_APP="\$2"
ENV_FILE_NAME="\$3"
if pm2 describe "\$PM2_APP" >/dev/null 2>&1; then
  INFERENX_ENV_FILE="\$ENV_FILE_NAME" NODE_ENV=production pm2 restart "\$PM2_APP" --update-env
elif [[ -f "\$REMOTE_DIR/packages/gateway/dist/server.js" ]]; then
  cd "\$REMOTE_DIR"
  INFERENX_ENV_FILE="\$ENV_FILE_NAME" NODE_ENV=production pm2 start packages/gateway/dist/server.js --name "\$PM2_APP" --cwd "\$REMOTE_DIR" --update-env
  pm2 save
else
  echo "Note: \$PM2_APP not started yet (build not present). Run 'inferenx.sh --${TARGET_NETWORK} --update' next."
fi
REMOTE
  check_health
}

cmd_backup() {
  resolve_remote_home
  local ts archive_name
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  archive_name="inferenx-backup-${ts}.tar.gz"
  mkdir -p "$LOCAL_BACKUP_DIR"

  log "Creating remote backup ${archive_name}..."
  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" "$REMOTE_BACKUP_DIR" "$archive_name" <<'REMOTE'
set -euo pipefail
REMOTE_DIR="$1"
BACKUP_DIR="$2"
ARCHIVE="$3"
mkdir -p "$BACKUP_DIR"
cd "$REMOTE_DIR"
PATHS=()
[[ -f ".env" ]] && PATHS+=(".env")
[[ -f ".env.testnet" ]] && PATHS+=(".env.testnet")
[[ -d "packages/gateway/.data" ]] && PATHS+=("packages/gateway/.data")
if [[ "${#PATHS[@]}" -eq 0 ]]; then
  echo "Nothing to back up (.env, .env.testnet, and packages/gateway/.data not found)." >&2
  exit 1
fi
umask 077
tar -czf "${BACKUP_DIR}/${ARCHIVE}" "${PATHS[@]}"
chmod 600 "${BACKUP_DIR}/${ARCHIVE}"
REMOTE

  scp -q "${SSH_HOST}:${REMOTE_BACKUP_DIR}/${archive_name}" "${LOCAL_BACKUP_DIR}/${archive_name}"
  chmod 600 "${LOCAL_BACKUP_DIR}/${archive_name}"
  ok "Backup saved to ${LOCAL_BACKUP_DIR}/${archive_name} (and ${SSH_HOST}:${REMOTE_BACKUP_DIR}/${archive_name})"
}

cmd_restore() {
  local archive="${1:-}"
  [[ -n "$archive" && -f "$archive" ]] || err "Provide a valid local backup .tar.gz file: inferenx.sh --restore backups/<file>.tar.gz"
  resolve_remote_home

  log "Uploading and restoring ${archive} to ${SSH_HOST}:${REMOTE_DIR}..."
  local remote_archive
  remote_archive="$(ssh "$SSH_HOST" "mktemp /tmp/inferenx-restore-XXXXXX.tar.gz")"
  scp -q "$archive" "${SSH_HOST}:${remote_archive}"
  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" "$PM2_APP" "$ENV_FILE_NAME" "$remote_archive" <<REMOTE
set -euo pipefail
${REMOTE_ENV_INIT}
REMOTE_DIR="\$1"
PM2_APP="\$2"
ENV_FILE_NAME="\$3"
REMOTE_ARCHIVE="\$4"
trap 'rm -f "\$REMOTE_ARCHIVE"' EXIT
mkdir -p "\$REMOTE_DIR"
tar -xzf "\$REMOTE_ARCHIVE" -C "\$REMOTE_DIR"
[[ -f "\$REMOTE_DIR/.env" ]] && chmod 600 "\$REMOTE_DIR/.env"
[[ -f "\$REMOTE_DIR/.env.testnet" ]] && chmod 600 "\$REMOTE_DIR/.env.testnet"
INFERENX_ENV_FILE="\$ENV_FILE_NAME" NODE_ENV=production pm2 restart "\$PM2_APP" --update-env
REMOTE
  ok "Restore complete"
  check_health
}

cmd_status() {
  resolve_remote_home
  ssh "$SSH_HOST" bash -s <<REMOTE
set -euo pipefail
${REMOTE_ENV_INIT}
pm2 status
echo '--- Caddy ---'
sudo systemctl is-active caddy
echo '--- Disk ---'
df -h /
REMOTE
  echo "--- Live /health (${DOMAIN}) ---"
  curl -fsS "https://${DOMAIN}/health" || ssh "$SSH_HOST" "curl -fsS http://127.0.0.1:${GATEWAY_PORT}/health"
  printf "\n"
}

cmd_logs() {
  local lines="${1:-100}"
  [[ "$lines" =~ ^[0-9]+$ ]] || err "Invalid line count: ${lines} (must be a positive integer)"
  ssh -t "$SSH_HOST" bash -s -- "$PM2_APP" "$lines" <<REMOTE
set -euo pipefail
${REMOTE_ENV_INIT}
pm2 logs "\$1" --lines "\$2"
REMOTE
}

cmd_restart() {
  resolve_remote_home
  ssh "$SSH_HOST" bash -s -- "$PM2_APP" "$ENV_FILE_NAME" <<REMOTE
set -euo pipefail
${REMOTE_ENV_INIT}
INFERENX_ENV_FILE="\$2" NODE_ENV=production pm2 restart "\$1" --update-env
REMOTE
  check_health
}

cmd_test() {
  local base="https://${DOMAIN}"
  log "Probing live endpoints at ${base}..."
  for ep in "/health" "/v1/models" "/v1/stats" "/llms.txt" "/.well-known/agent.json"; do
    local code
    code="$(curl -s -o /dev/null -w '%{http_code}' "${base}${ep}")"
    printf "  %-28s -> HTTP %s\n" "$ep" "$code"
  done
}

case "${1:-}" in
  --deploy)   cmd_deploy ;;
  --update)   cmd_update ;;
  --sync-env|--env) cmd_sync_env ;;
  --backup)   cmd_backup ;;
  --restore)  cmd_restore "${2:-}" ;;
  --status)   cmd_status ;;
  --logs)     cmd_logs "${2:-100}" ;;
  --restart)  cmd_restart ;;
  --test)     cmd_test ;;
  --help|-h|"") usage ;;
  *) err "Unknown command: $1. Run 'inferenx.sh --help'." ;;
esac
