#!/usr/bin/env bash
set -Eeuo pipefail
part="${1:?part required}" environment="${2:?environment required}" image="${3:?image required}"
migration_image="${4:-}"
chatbot_image="${5:-}"
root="${DEPLOY_ROOT:-/srv/pred-block/deploy}"

if [[ ! -d "$root/compose" ]]; then
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fi

if [[ "$part" == ai ]]; then
  [[ -n "$chatbot_image" ]]
  env_file=/etc/pred-block/ai.env
  export AI_IMAGE="$image" CHATBOT_IMAGE="$chatbot_image" AI_ENV_FILE="$env_file"
  export AI_NETWORK_NAME="${AI_NETWORK_NAME:-pred-block-ai-network}"
  compose=(docker compose --env-file "$env_file" -f "$root/compose/compose.ai.yml")
  if ! docker network inspect "$AI_NETWORK_NAME" >/dev/null 2>&1; then
    docker network create --driver bridge "$AI_NETWORK_NAME" >/dev/null
  fi
else
  [[ "$environment" == dev || "$environment" == prod ]]
  env_file="/etc/pred-block/$environment.env"
  export APP_ENV_FILE="$env_file"
  BE_HOST_PORT="$( [[ "$environment" == dev ]] && echo 13001 || echo 13000 )"
  export BE_HOST_PORT
  FE_HOST_PORT="$( [[ "$environment" == dev ]] && echo 14001 || echo 14000 )"
  export FE_HOST_PORT
  export BE_IMAGE="${BE_IMAGE:-registry.invalid/be:unset}" FE_IMAGE="${FE_IMAGE:-registry.invalid/fe:unset}"
  if [[ "$part" == be ]]; then BE_IMAGE="$image"; service=backend; else FE_IMAGE="$image"; service=frontend; fi
  export BE_IMAGE FE_IMAGE
  compose=(docker compose --env-file "$env_file" -f "$root/compose/compose.yml" -f "$root/compose/compose.$environment.yml")
  "${compose[@]}" up -d postgres
  if [[ "$part" == be ]]; then
    [[ -n "$migration_image" ]]
    docker run --rm --network "pred-block-${environment}_app" --env-file "$env_file" "$migration_image"
  fi
fi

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
