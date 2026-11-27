#!/usr/bin/env bash

set -Eeuo pipefail
IFS=$'\n\t'

APP_NAME="${APP_NAME:-apiclient-test}"
APP_PORT="${APP_PORT:-3206}"
APP_DOMAIN="${APP_DOMAIN:-apiclientteste.mifide.com}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"
HEALTH_RETRIES="${HEALTH_RETRIES:-15}"
HEALTH_DELAY_SECONDS="${HEALTH_DELAY_SECONDS:-2}"
PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
LOCAL_HEALTH_URL="http://127.0.0.1:${APP_PORT}/"
PUBLIC_HEALTH_URL="https://${APP_DOMAIN}/"
BACKUP_DIR=""
PROCESS_EXISTED=0

log() {
  printf '[deploy] %s\n' "$*"
}

fail() {
  printf '[deploy] ERREUR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "Commande requise introuvable: $1"
}

read_env_value() {
  local key="$1"
  awk -F= -v wanted="$key" '
    /^[[:space:]]*#/ { next }
    {
      current=$1
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", current)
      if (current == wanted) {
        value=substr($0, index($0, "=") + 1)
        gsub(/^[[:space:]]+|[[:space:]]+$/, "", value)
        print value
      }
    }
  ' .env | tail -n 1
}

validate_configuration() {
  [[ -f .env ]] || fail "Fichier .env absent dans ${PROJECT_DIR}"

  local configured_port
  configured_port="$(read_env_value PORT)"
  if [[ -n "$configured_port" && "$configured_port" != "$APP_PORT" ]]; then
    fail ".env contient PORT=${configured_port}, mais ce deploiement utilise le port ${APP_PORT}"
  fi

  local configured_node_env
  configured_node_env="$(read_env_value NODE_ENV | tr '[:upper:]' '[:lower:]')"
  if [[ -n "$configured_node_env" && "$configured_node_env" != "production" ]]; then
    fail ".env contient NODE_ENV=${configured_node_env}; la version PM2 doit utiliser production"
  fi

  local jwt_access_secret sbs_service_secret core_jwt_secret core_sync_token core_base_url
  jwt_access_secret="$(read_env_value JWT_ACCESS_SECRET)"
  if [[ -z "$jwt_access_secret" || "$jwt_access_secret" == change-me* || ${#jwt_access_secret} -lt 32 ]]; then
    fail "JWT_ACCESS_SECRET doit etre configure et contenir au moins 32 caracteres"
  fi

  sbs_service_secret="$(read_env_value SBS_SERVICE_JWT_SECRET)"
  if [[ -z "$sbs_service_secret" ]]; then
    sbs_service_secret="$(read_env_value SBS_JWT_SECRET)"
  fi
  if [[ -z "$sbs_service_secret" || "$sbs_service_secret" == change-me* || ${#sbs_service_secret} -lt 32 ]]; then
    fail "SBS_SERVICE_JWT_SECRET (ou SBS_JWT_SECRET) doit contenir au moins 32 caracteres"
  fi
  if [[ "$sbs_service_secret" == "$jwt_access_secret" ]]; then
    fail "SBS_SERVICE_JWT_SECRET doit etre distinct de JWT_ACCESS_SECRET"
  fi

  core_base_url="$(read_env_value CORE_BANKING_BASE_URL)"
  if [[ -n "$core_base_url" && "$core_base_url" != https://* ]]; then
    fail "CORE_BANKING_BASE_URL doit utiliser HTTPS en production"
  fi

  core_jwt_secret="$(read_env_value CORE_BANKING_JWT_SECRET)"
  if [[ -n "$core_base_url" && ( -z "$core_jwt_secret" || "$core_jwt_secret" == change-me* || ${#core_jwt_secret} -lt 32 ) ]]; then
    fail "CORE_BANKING_JWT_SECRET doit contenir au moins 32 caracteres"
  fi

  core_sync_token="$(read_env_value CORE_SYNC_TOKEN)"
  if [[ -n "$core_sync_token" && ( "$core_sync_token" == change-me* || ${#core_sync_token} -lt 32 ) ]]; then
    fail "CORE_SYNC_TOKEN doit contenir au moins 32 caracteres"
  fi

  local payment_provider
  payment_provider="$(read_env_value MYAPIOPERATOR | tr '[:upper:]' '[:lower:]')"
  if [[ "$payment_provider" == "paynote" ]]; then
    local webhook_secret webhook_url orange_webhook_url mtn_webhook_url
    local orange_client_id orange_client_secret orange_customer_key orange_customer_secret
    local orange_mode orange_x_auth_token orange_channel_user_msisdn orange_pin
    webhook_secret="$(read_env_value PAYNOTE_WEBHOOK_SECRET)"
    webhook_url="$(read_env_value PAYNOTE_NOTIF_URL)"
    orange_mode="$(read_env_value PAYNOTE_ORANGE_MODE | tr '[:upper:]' '[:lower:]')"
    orange_client_id="$(read_env_value PAYNOTE_ORANGE_TOKEN_CLIENT_ID)"
    orange_client_secret="$(read_env_value PAYNOTE_ORANGE_TOKEN_CLIENT_SECRET)"
    orange_customer_key="$(read_env_value PAYNOTE_ORANGE_CUSTOMER_KEY)"
    orange_customer_secret="$(read_env_value PAYNOTE_ORANGE_CUSTOMER_SECRET)"
    orange_x_auth_token="$(read_env_value PAYNOTE_ORANGE_X_AUTH_TOKEN)"
    orange_channel_user_msisdn="$(read_env_value PAYNOTE_ORANGE_CHANNEL_USER_MSISDN)"
    orange_pin="$(read_env_value PAYNOTE_ORANGE_PIN)"

    [[ -n "$webhook_secret" ]] || fail "PAYNOTE_WEBHOOK_SECRET est obligatoire lorsque Paynote est actif"
    [[ -n "$orange_customer_key" ]] || fail "PAYNOTE_ORANGE_CUSTOMER_KEY est obligatoire avec Orange"
    [[ -n "$orange_customer_secret" ]] || fail "PAYNOTE_ORANGE_CUSTOMER_SECRET est obligatoire avec Orange"
    if [[ "$orange_mode" == "legacy" ]]; then
      [[ -n "$orange_x_auth_token" ]] || fail "PAYNOTE_ORANGE_X_AUTH_TOKEN est obligatoire avec l'ancienne API Orange"
      [[ -n "$orange_channel_user_msisdn" ]] || fail "PAYNOTE_ORANGE_CHANNEL_USER_MSISDN est obligatoire avec l'ancienne API Orange"
      [[ -n "$orange_pin" ]] || fail "PAYNOTE_ORANGE_PIN est obligatoire avec l'ancienne API Orange"
    else
      [[ -n "$orange_client_id" ]] || fail "PAYNOTE_ORANGE_TOKEN_CLIENT_ID est obligatoire avec la nouvelle API Orange"
      [[ -n "$orange_client_secret" ]] || fail "PAYNOTE_ORANGE_TOKEN_CLIENT_SECRET est obligatoire avec la nouvelle API Orange"
    fi
    if [[ -n "$webhook_url" ]]; then
      [[ "$webhook_url" == "https://${APP_DOMAIN}/api/paynote/webhook"* ]] ||
        fail "PAYNOTE_NOTIF_URL doit utiliser https://${APP_DOMAIN}/api/paynote/webhook"
    else
      orange_webhook_url="$(read_env_value PAYNOTE_ORANGE_NOTIF_URL)"
      mtn_webhook_url="$(read_env_value PAYNOTE_MTN_NOTIF_URL)"
      [[ "$orange_webhook_url" == "https://${APP_DOMAIN}/api/paynote/webhook"* ]] ||
        fail "PAYNOTE_ORANGE_NOTIF_URL doit utiliser https://${APP_DOMAIN}/api/paynote/webhook"
      [[ "$mtn_webhook_url" == "https://${APP_DOMAIN}/api/paynote/webhook"* ]] ||
        fail "PAYNOTE_MTN_NOTIF_URL doit utiliser https://${APP_DOMAIN}/api/paynote/webhook"
    fi
  fi
}

wait_for_health() {
  local attempt
  for ((attempt = 1; attempt <= HEALTH_RETRIES; attempt++)); do
    if curl --silent --show-error --fail --max-time 10 "$LOCAL_HEALTH_URL" >/dev/null; then
      return 0
    fi
    log "Service pas encore pret (${attempt}/${HEALTH_RETRIES})"
    sleep "$HEALTH_DELAY_SECONDS"
  done
  return 1
}

rollback_runtime() {
  log "Echec du controle local, restauration de la version precedente"
  if [[ "$PROCESS_EXISTED" -eq 1 && -n "$BACKUP_DIR" && -d "$BACKUP_DIR/dist" ]]; then
    [[ "$PROJECT_DIR" != "/" ]] || fail "Chemin projet invalide pour la restauration"
    rm -rf -- "$PROJECT_DIR/dist"
    cp -a -- "$BACKUP_DIR/dist" "$PROJECT_DIR/dist"
    PORT="$APP_PORT" NODE_ENV=production pm2 reload "$APP_NAME" --update-env
  else
    pm2 delete "$APP_NAME" >/dev/null 2>&1 || true
  fi
}

main() {
  cd "$PROJECT_DIR"

  require_command node
  require_command npm
  require_command pm2
  require_command curl
  require_command awk
  require_command tail
  require_command tr
  require_command mktemp
  require_command npx
  if [[ "${SKIP_GIT_PULL:-0}" != "1" ]]; then
    require_command git
  fi

  if command -v flock >/dev/null 2>&1; then
    exec 9>"${TMPDIR:-/tmp}/${APP_NAME}.deploy.lock"
    flock -n 9 || fail "Un autre deploiement ${APP_NAME} est deja en cours"
  fi

  validate_configuration

  if pm2 describe "$APP_NAME" >/dev/null 2>&1; then
    PROCESS_EXISTED=1
  fi

  BACKUP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/${APP_NAME}.deploy.XXXXXX")"
  trap 'rm -rf -- "$BACKUP_DIR"' EXIT
  if [[ -d dist ]]; then
    cp -a -- dist "$BACKUP_DIR/dist"
  fi

  if [[ "${SKIP_GIT_PULL:-0}" != "1" ]] && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    if ! git diff --quiet || ! git diff --cached --quiet; then
      fail "Le depot contient des modifications suivies non validees; deploiement annule"
    fi
    log "Mise a jour de la branche ${DEPLOY_BRANCH}"
    git fetch --prune origin "$DEPLOY_BRANCH"
    git merge --ff-only "origin/${DEPLOY_BRANCH}"
  fi

  log "Installation reproductible des dependances"
  npm ci --no-audit --no-fund

  if [[ "${SKIP_TESTS:-0}" != "1" ]]; then
    log "Execution des tests"
    npm test -- --runInBand --forceExit
  fi

  log "Compilation de l API"
  npm run build

  log "Application des migrations"
  npx typeorm migration:run -d dist/data-source.js

  export PORT="$APP_PORT"
  export NODE_ENV=production

  if [[ "$PROCESS_EXISTED" -eq 1 ]]; then
    log "Rechargement PM2 sans interruption: ${APP_NAME}"
    pm2 reload "$APP_NAME" --update-env
  else
    log "Demarrage du processus PM2: ${APP_NAME}"
    pm2 start "$PROJECT_DIR/dist/main.js" \
      --name "$APP_NAME" \
      --cwd "$PROJECT_DIR" \
      --time
  fi

  if ! wait_for_health; then
    pm2 logs "$APP_NAME" --lines 80 --nostream || true
    rollback_runtime
    fail "Le service ne repond pas sur ${LOCAL_HEALTH_URL}"
  fi

  pm2 save
  log "Controle local reussi: ${LOCAL_HEALTH_URL}"

  if [[ "${SKIP_PUBLIC_CHECK:-0}" != "1" ]]; then
    if curl --silent --show-error --fail --max-time 15 "$PUBLIC_HEALTH_URL" >/dev/null; then
      log "Controle public reussi: ${PUBLIC_HEALTH_URL}"
    else
      log "ATTENTION: le service local fonctionne, mais ${PUBLIC_HEALTH_URL} ne repond pas. Verifiez Nginx, DNS et TLS."
    fi
  fi

  log "Deploiement termine. Processus PM2=${APP_NAME}, port=${APP_PORT}, domaine=${APP_DOMAIN}"
}

main "$@"
