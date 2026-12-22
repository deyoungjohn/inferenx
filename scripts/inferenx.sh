#!/usr/bin/env bash
set -euo pipefail

# Inferenx WSL -> Lightsail deployment & operations CLI
# Run from WSL inside the inferenx repository:
#   ./scripts/inferenx.sh --deploy
#   ./scripts/inferenx.sh --update
#   ./scripts/inferenx.sh --backup

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

SSH_HOST="${DEPLOY_SSH_HOST:-lightsail}"
DOMAIN="${DEPLOY_DOMAIN:-inferenx.incepture.dev}"
REMOTE_DIR="${DEPLOY_REMOTE_DIR:-/home/ubuntu/inferenx}"
REMOTE_BACKUP_DIR="${DEPLOY_REMOTE_BACKUP_DIR:-/home/ubuntu/backups/inferenx}"
LOCAL_BACKUP_DIR="${REPO_ROOT}/backups"
PM2_APP="${DEPLOY_PM2_APP:-inferenx-gateway}"
GATEWAY_PORT="${DEPLOY_GATEWAY_PORT:-8787}"

log()  { printf "\033[1;36m[inferenx]\033[0m %s\n" "$*"; }
ok()   { printf "\033[1;32m[ok]\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m[warn]\033[0m %s\n" "$*"; }
err()  { printf "\033[1;31m[error]\033[0m %s\n" "$*" >&2; exit 1; }

usage() {
  cat <<EOF
Usage: ./scripts/inferenx.sh <command> [options]

Commands (run from WSL; operates on '${SSH_HOST}' -> https://${DOMAIN}):
  --deploy              Full first-time setup + deploy (Node 22, pnpm, pm2, Caddy HTTPS, build, start)
  --update              Sync latest code to server, install/build, reload gateway, verify /health
  --sync-env            Upload local .env to server (chmod 600) and reload gateway
  --backup              Snapshot remote .data/channels.json + .env on server and download to ./backups/
  --restore <file>      Restore a backup .tar.gz archive to server and restart gateway
  --status              Show pm2 status, Caddy status, disk usage, and live /health JSON
  --logs [lines]        Tail live pm2 logs (default: 100 lines)
  --restart             Restart the gateway process on server
  --test                Probe live HTTPS endpoints (/health, /v1/models, /v1/stats, /llms.txt, agent.json)
  --help                Show this help

Environment overrides:
  DEPLOY_SSH_HOST       SSH alias/host (default: lightsail)
  DEPLOY_DOMAIN         Public HTTPS domain (default: inferenx.incepture.dev)
  DEPLOY_REMOTE_DIR     Remote install directory (default: auto-detected \$HOME/inferenx)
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
  trap 'rm -f "$tmp_bundle"' RETURN

  git -C "$REPO_ROOT" bundle create "$tmp_bundle" HEAD >/dev/null
  ssh "$SSH_HOST" "mkdir -p '${REMOTE_DIR}'"
  scp -q "$tmp_bundle" "${SSH_HOST}:/tmp/inferenx-deploy.bundle"

  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" <<'REMOTE'
set -euo pipefail
REMOTE_DIR="$1"
if [[ ! -d "$REMOTE_DIR/.git" ]]; then
  git clone /tmp/inferenx-deploy.bundle "$REMOTE_DIR"
else
  cd "$REMOTE_DIR"
  git fetch /tmp/inferenx-deploy.bundle HEAD
  git reset --hard FETCH_HEAD
fi
rm -f /tmp/inferenx-deploy.bundle
REMOTE
  ok "Code synced to ${SSH_HOST}:${REMOTE_DIR}"
}

sync_env() {
  local local_env="${REPO_ROOT}/.env"
  [[ -f "$local_env" ]] || err "Local .env not found at ${local_env}."

  log "Uploading .env to ${SSH_HOST}:${REMOTE_DIR}/.env..."
  ssh "$SSH_HOST" "mkdir -p '${REMOTE_DIR}'"
  scp -q "$local_env" "${SSH_HOST}:${REMOTE_DIR}/.env"
  ssh "$SSH_HOST" "chmod 600 '${REMOTE_DIR}/.env'"

  # Ensure ALLOW_PUBLIC_TESTNET is present when CHAIN_NETWORK=testnet in production
  if grep -q '^CHAIN_NETWORK=testnet' "$local_env" && ! grep -q '^ALLOW_PUBLIC_TESTNET=' "$local_env"; then
    warn "Adding ALLOW_PUBLIC_TESTNET=true on server because CHAIN_NETWORK=testnet (remove when switching to mainnet)."
    ssh "$SSH_HOST" "printf '\nALLOW_PUBLIC_TESTNET=true\n' >> '${REMOTE_DIR}/.env'"
  fi
  ok ".env synced (chmod 600)"
}

install_server_deps() {
  log "Checking Node 22, pnpm, pm2, and Caddy on ${SSH_HOST}..."
  ssh "$SSH_HOST" bash -s <<'REMOTE'
set -euo pipefail

# Node 22+
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 22 ]]; then
  echo "Installing Node.js 22..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

# pnpm 10
if ! command -v pnpm >/dev/null 2>&1; then
  echo "Installing pnpm..."
  sudo npm install -g pnpm@10.6.5
fi

# pm2
if ! command -v pm2 >/dev/null 2>&1; then
  echo "Installing pm2..."
  sudo npm install -g pm2
fi

# Caddy
if ! command -v caddy >/dev/null 2>&1; then
  echo "Installing Caddy..."
  sudo apt-get update -y
  sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y caddy
fi
REMOTE
  ok "Server runtime dependencies ready"
}

configure_caddy() {
  log "Configuring Caddy HTTPS reverse proxy for https://${DOMAIN} -> 127.0.0.1:${GATEWAY_PORT}..."
  ssh "$SSH_HOST" bash -s -- "$DOMAIN" "$GATEWAY_PORT" <<'REMOTE'
set -euo pipefail
DOMAIN="$1"
PORT="$2"

sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
${DOMAIN} {
    encode zstd gzip
    reverse_proxy 127.0.0.1:${PORT} {
        flush_interval -1
    }
}
EOF

sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl enable caddy
sudo systemctl reload caddy || sudo systemctl restart caddy
REMOTE
  ok "Caddy configured for https://${DOMAIN}"
}

build_and_reload() {
  log "Installing packages, building monorepo, and reloading ${PM2_APP} on ${SSH_HOST}..."
  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" "$PM2_APP" <<'REMOTE'
set -euo pipefail
REMOTE_DIR="$1"
PM2_APP="$2"

cd "$REMOTE_DIR"
pnpm install --frozen-lockfile || pnpm install
pnpm run build

if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
  NODE_ENV=production pm2 reload "$PM2_APP" --update-env || NODE_ENV=production pm2 restart "$PM2_APP" --update-env
else
  NODE_ENV=production pm2 start "pnpm --filter @inferenx/gateway start" --name "$PM2_APP" --cwd "$REMOTE_DIR"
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
  install_server_deps
  sync_code
  sync_env
  build_and_reload
  configure_caddy
  check_health
}

cmd_update() {
  resolve_remote_home
  sync_code
  build_and_reload
  check_health
}

cmd_sync_env() {
  resolve_remote_home
  sync_env
  ssh "$SSH_HOST" "NODE_ENV=production pm2 restart '${PM2_APP}' --update-env"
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
[[ -d "packages/gateway/.data" ]] && PATHS+=("packages/gateway/.data")
if [[ "${#PATHS[@]}" -eq 0 ]]; then
  echo "Nothing to back up (.env and packages/gateway/.data not found)." >&2
  exit 1
fi
tar -czf "${BACKUP_DIR}/${ARCHIVE}" "${PATHS[@]}"
REMOTE

  scp -q "${SSH_HOST}:${REMOTE_BACKUP_DIR}/${archive_name}" "${LOCAL_BACKUP_DIR}/${archive_name}"
  ok "Backup saved to ${LOCAL_BACKUP_DIR}/${archive_name} (and ${SSH_HOST}:${REMOTE_BACKUP_DIR}/${archive_name})"
}

cmd_restore() {
  local archive="${1:-}"
  [[ -n "$archive" && -f "$archive" ]] || err "Provide a valid local backup .tar.gz file: ./scripts/inferenx.sh --restore backups/<file>.tar.gz"
  resolve_remote_home

  log "Uploading and restoring ${archive} to ${SSH_HOST}:${REMOTE_DIR}..."
  scp -q "$archive" "${SSH_HOST}:/tmp/inferenx-restore.tar.gz"
  ssh "$SSH_HOST" bash -s -- "$REMOTE_DIR" "$PM2_APP" <<'REMOTE'
set -euo pipefail
REMOTE_DIR="$1"
PM2_APP="$2"
mkdir -p "$REMOTE_DIR"
tar -xzf /tmp/inferenx-restore.tar.gz -C "$REMOTE_DIR"
[[ -f "$REMOTE_DIR/.env" ]] && chmod 600 "$REMOTE_DIR/.env"
rm -f /tmp/inferenx-restore.tar.gz
NODE_ENV=production pm2 restart "$PM2_APP" --update-env
REMOTE
  ok "Restore complete"
  check_health
}

cmd_status() {
  resolve_remote_home
  ssh "$SSH_HOST" "pm2 status && echo '--- Caddy ---' && sudo systemctl is-active caddy && echo '--- Disk ---' && df -h /"
  echo "--- Live /health ---"
  curl -fsS "https://${DOMAIN}/health" || ssh "$SSH_HOST" "curl -fsS http://127.0.0.1:${GATEWAY_PORT}/health"
  printf "\n"
}

cmd_logs() {
  local lines="${1:-100}"
  ssh -t "$SSH_HOST" "pm2 logs '${PM2_APP}' --lines '${lines}'"
}

cmd_restart() {
  resolve_remote_home
  ssh "$SSH_HOST" "NODE_ENV=production pm2 restart '${PM2_APP}' --update-env"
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
  --sync-env) cmd_sync_env ;;
  --backup)   cmd_backup ;;
  --restore)  cmd_restore "${2:-}" ;;
  --status)   cmd_status ;;
  --logs)     cmd_logs "${2:-100}" ;;
  --restart)  cmd_restart ;;
  --test)     cmd_test ;;
  --help|-h|"") usage ;;
  *) err "Unknown command: $1. Run './scripts/inferenx.sh --help'." ;;
esac
