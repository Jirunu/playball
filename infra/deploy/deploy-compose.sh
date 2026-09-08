#!/usr/bin/env bash
set -Eeuo pipefail
part="${1:?part required}" environment="${2:?environment required}" image="${3:?image required}"
migration_image="${4:-}"
root="${DEPLOY_ROOT:-/srv/pred-block/deploy}"

if [[ ! -d "$root/compose" ]]; then
  root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fi

if [[ "$part" == ai ]]; then
  env_file=/etc/pred-block/ai.env
  export AI_IMAGE="$image" AI_ENV_FILE="$env_file"
  compose=(docker compose --env-file "$env_file" -f "$root/compose/compose.ai.yml")
  service=ai
else
  [[ "$environment" == dev || "$environment" == prod ]]
  env_file="/etc/pred-block/$environment.env"
  export APP_ENV_FILE="$env_file"
  export BE_HOST_PORT="$( [[ "$environment" == dev ]] && echo 13001 || echo 13000 )"
  export FE_HOST_PORT="$( [[ "$environment" == dev ]] && echo 14001 || echo 14000 )"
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

old_image="$("${compose[@]}" ps -q "$service" | xargs -r docker inspect --format '{{.Config.Image}}')"
if [[ "$part" == ai && "${DEPLOY_PULL_IMAGE:-true}" == true ]]; then
  "${compose[@]}" pull "$service"
fi
"${compose[@]}" up -d --no-deps "$service"
container="$("${compose[@]}" ps -q "$service")"
for _ in $(seq 1 30); do
  status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container")"
  [[ "$status" == healthy ]] && exit 0
  [[ "$status" =~ ^(unhealthy|exited|dead)$ ]] && break
  sleep 5
done

if [[ -n "$old_image" ]]; then
  [[ "$part" == fe ]] && export FE_IMAGE="$old_image"
  [[ "$part" == be ]] && export BE_IMAGE="$old_image"
  [[ "$part" == ai ]] && export AI_IMAGE="$old_image"
  "${compose[@]}" up -d --no-deps "$service"
fi
echo "Deployment health check failed; rollback requested." >&2
exit 1
