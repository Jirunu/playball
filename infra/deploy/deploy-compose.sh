#!/usr/bin/env bash
set -Eeuo pipefail
part="${1:?part required}" environment="${2:?environment required}"
image="${3:-}"
migration_image="${4:-}"
chatbot_image="${5:-}"
root="${DEPLOY_ROOT:-/srv/pred-block/deploy}"

if [[ ! -d "$root/compose" ]]; then
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fi

# Compose 파일이 external로 선언한 네트워크는 아무 project도 자동 생성하지 않는다.
export AI_NETWORK_NAME="${AI_NETWORK_NAME:-pred-block-ai-network}"
export BACKEND_AI_NETWORK_NAME="${BACKEND_AI_NETWORK_NAME:-pred-block-backend-ai-network}"
export BACKEND_SCRAPER_NETWORK_NAME="${BACKEND_SCRAPER_NETWORK_NAME:-pred-block-backend-scraper-network}"

ensure_network() {
  docker network inspect "$1" >/dev/null 2>&1 && return 0
  docker network create --driver bridge "$1" >/dev/null
}

ensure_network "$AI_NETWORK_NAME"
ensure_network "$BACKEND_AI_NETWORK_NAME"
ensure_network "$BACKEND_SCRAPER_NETWORK_NAME"

# env 파일이 없으면 compose 오류가 "서비스가 없다"로 오인된다. 먼저 명확히 실패시킨다.
require_env_file() {
  [[ -f "$env_file" ]] && return 0
  echo "Env file not found: $env_file" >&2
  exit 1
}

setup_ai_target() {
  env_file=/etc/pred-block/ai.env
  require_env_file
  export AI_ENV_FILE="$env_file"
  compose=(docker compose --env-file "$env_file" -f "$root/compose/compose.ai.yml")
}

setup_app_target() {
  [[ "$1" == dev || "$1" == prod ]]
  env_file="/etc/pred-block/$1.env"
  require_env_file
  export APP_ENV_FILE="$env_file"
  BE_HOST_PORT="$( [[ "$1" == dev ]] && echo 13001 || echo 13000 )"
  export BE_HOST_PORT
  FE_HOST_PORT="$( [[ "$1" == dev ]] && echo 14001 || echo 14000 )"
  export FE_HOST_PORT
  compose=(docker compose --env-file "$env_file" -f "$root/compose/compose.yml" -f "$root/compose/compose.$1.yml")
}

wait_for_health() {
  local container="$1"
  [[ -n "$container" ]] || return 1
  for _ in $(seq 1 30); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null || true)"
    [[ "$status" == healthy ]] && return 0
    [[ "$status" =~ ^(unhealthy|exited|dead)$ ]] && return 1
    sleep 5
  done
  return 1
}

# 실행 중 컨테이너의 이미지를 resolved_image에 담는다. 알 수 없으면 실패한다.
# 설정 적용은 새 이미지를 도입하지 않는다. 모르는 채로 up하면 placeholder 이미지로 재생성된다.
require_running_image() {
  local service="$1" container
  container="$("${compose[@]}" ps -q "$service" 2>/dev/null || true)"
  resolved_image=""
  if [[ -n "$container" ]]; then
    resolved_image="$(docker inspect --format '{{.Config.Image}}' "$container" 2>/dev/null || true)"
  fi
  if [[ -z "$resolved_image" ]]; then
    echo "Cannot apply config: service '$service' is not running, so its image is unknown." >&2
    echo "Deploy that part first. Config mode never introduces a new image." >&2
    return 1
  fi
}

apply_config() {
  local service
  "${compose[@]}" up -d
  for service in "$@"; do
    if ! wait_for_health "$("${compose[@]}" ps -q "$service")"; then
      echo "Config apply failed: '$service' did not become healthy." >&2
      echo "Config mode has no rollback. Revert the compose change in the repository and run again." >&2
      return 1
    fi
  done
}

# 이미지를 바꾸지 않고 Compose 설정만 반영한다. 마이그레이션을 실행하지 않는다.
if [[ "$part" == config ]]; then
  case "$environment" in
    dev|prod)
      setup_app_target "$environment"
      # ps가 파일을 보간할 수 있도록 placeholder를 먼저 넣는다. up 전에 실제 값으로 덮는다.
      export BE_IMAGE="${BE_IMAGE:-registry.invalid/be:unset}" FE_IMAGE="${FE_IMAGE:-registry.invalid/fe:unset}"
      require_running_image backend; be_current="$resolved_image"
      require_running_image frontend; fe_current="$resolved_image"
      export BE_IMAGE="$be_current" FE_IMAGE="$fe_current"
      apply_config postgres backend frontend
      ;;
    ai)
      setup_ai_target
      export AI_IMAGE="${AI_IMAGE:-registry.invalid/ai:unset}" CHATBOT_IMAGE="${CHATBOT_IMAGE:-registry.invalid/chatbot:unset}"
      require_running_image ai; ai_current="$resolved_image"
      require_running_image chatbot; chatbot_current="$resolved_image"
      export AI_IMAGE="$ai_current" CHATBOT_IMAGE="$chatbot_current"
      apply_config chatbot ai
      ;;
    *)
      echo "Config target must be dev, prod or ai." >&2
      exit 2
      ;;
  esac
  echo "Compose config applied without image change."
  exit 0
fi

if [[ -z "$image" ]]; then
  echo "Image argument is required for part '$part'." >&2
  exit 2
fi

if [[ "$part" == ai ]]; then
  [[ -n "$chatbot_image" ]]
  setup_ai_target
  export AI_IMAGE="$image" CHATBOT_IMAGE="$chatbot_image"
else
  setup_app_target "$environment"
  export BE_IMAGE="${BE_IMAGE:-registry.invalid/be:unset}" FE_IMAGE="${FE_IMAGE:-registry.invalid/fe:unset}"
  if [[ "$part" == be ]]; then BE_IMAGE="$image"; service=backend; else FE_IMAGE="$image"; service=frontend; fi
  export BE_IMAGE FE_IMAGE
  "${compose[@]}" up -d postgres
  if [[ "$part" == be ]]; then
    [[ -n "$migration_image" ]]
    docker run --rm --network "pred-block-${environment}_app" --env-file "$env_file" "$migration_image"
  fi
fi

if [[ "$part" == ai ]]; then
  old_ai_image="$("${compose[@]}" ps -q ai | xargs -r docker inspect --format '{{.Config.Image}}')"
  old_chatbot_image="$("${compose[@]}" ps -q chatbot | xargs -r docker inspect --format '{{.Config.Image}}')"
  if [[ "${DEPLOY_PULL_IMAGE:-false}" == true ]]; then
    "${compose[@]}" pull ai chatbot
  fi
  "${compose[@]}" up -d --no-deps chatbot
  chatbot_container="$("${compose[@]}" ps -q chatbot)"
  if wait_for_health "$chatbot_container"; then
    "${compose[@]}" up -d --no-deps ai
    ai_container="$("${compose[@]}" ps -q ai)"
    wait_for_health "$ai_container" && exit 0
  fi

  if [[ -n "$old_chatbot_image" ]]; then
    export CHATBOT_IMAGE="$old_chatbot_image"
    "${compose[@]}" up -d --no-deps chatbot || true
  else
    "${compose[@]}" rm -sf chatbot || true
  fi
  if [[ -n "$old_ai_image" ]]; then
    export AI_IMAGE="$old_ai_image"
    "${compose[@]}" up -d --no-deps ai || true
  else
    "${compose[@]}" rm -sf ai || true
  fi
else
  service=ai
  [[ "$part" == fe ]] && service=frontend
  [[ "$part" == be ]] && service=backend
  old_image="$("${compose[@]}" ps -q "$service" | xargs -r docker inspect --format '{{.Config.Image}}')"
  "${compose[@]}" up -d --no-deps "$service"
  container="$("${compose[@]}" ps -q "$service")"
  wait_for_health "$container" && exit 0

  if [[ -n "$old_image" ]]; then
    [[ "$part" == fe ]] && export FE_IMAGE="$old_image"
    [[ "$part" == be ]] && export BE_IMAGE="$old_image"
    "${compose[@]}" up -d --no-deps "$service" || true
  fi
fi

echo "Deployment health check failed; rollback requested." >&2
exit 1
