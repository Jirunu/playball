#!/usr/bin/env bash
# infra/compose 아래 Compose 파일을 정적 검증한다. 컨테이너를 기동하지 않는다.
set -Eeuo pipefail

compose_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../compose" && pwd)"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

# Compose CLI가 Windows 네이티브인 경우 MSYS 경로를 이해하지 못한다.
host_path() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi
}

# 서비스의 env_file은 config 시점에 존재해야 하므로 빈 파일을 만들어 가리킨다.
: >"$tmp_dir/app.env"
: >"$tmp_dir/ai.env"
: >"$tmp_dir/scraper.env"

# 실제 배포값이 아니라 변수 치환을 통과시키기 위한 더미다. 비밀값을 넣지 않는다.
APP_ENV_FILE="$(host_path "$tmp_dir/app.env")"
export APP_ENV_FILE
AI_ENV_FILE="$(host_path "$tmp_dir/ai.env")"
export AI_ENV_FILE
SCRAPER_ENV_FILE="$(host_path "$tmp_dir/scraper.env")"
export SCRAPER_ENV_FILE
export BE_IMAGE=pred-block-be:ci-dummy
export FE_IMAGE=pred-block-fe:ci-dummy
export AI_IMAGE=pred-block-ai:ci-dummy
export CHATBOT_IMAGE=pred-block-ai-chatbot:ci-dummy
export SCRAPER_IMAGE=pred-block-kbo-scraper:ci-dummy
export BE_HOST_PORT=13001
export FE_HOST_PORT=14001
export POSTGRES_DB=ci-dummy
export POSTGRES_USER=ci-dummy
export POSTGRES_PASSWORD=ci-dummy
export AI_POSTGRES_DB=ci-dummy
export AI_POSTGRES_USER=ci-dummy
export AI_POSTGRES_PASSWORD=ci-dummy
export PGVECTOR_URL=postgresql://ci-dummy:ci-dummy@pgvector:5432/ci-dummy
export DOCKER_GID=999

# 배포가 실제로 사용하는 조합과 같게 맞춘다.
combos=(
  "compose.yml compose.dev.yml"
  "compose.yml compose.prod.yml"
  "compose.ai.yml"
  "compose.ai-data.yml"
  "compose.infra.yml"
  "compose.scraper.yml"
)

compose_args() {
  local file
  for file in $1; do printf -- '-f\n%s\n' "$compose_dir/$file"; done
}

failed=0
for combo in "${combos[@]}"; do
  mapfile -t args < <(compose_args "$combo")
  if docker compose "${args[@]}" config --quiet; then
    printf 'config OK: %s\n' "$combo"
  else
    printf 'config FAILED: %s\n' "$combo" >&2
    failed=1
  fi
done

# S15P21A503-398 불변식: scraper의 8020을 호스트에 바인딩하지 않는다.
rendered="$tmp_dir/scraper-rendered.yml"
if docker compose -f "$compose_dir/compose.scraper.yml" config >"$rendered"; then
  if grep -qE '^[[:space:]]*ports:' "$rendered"; then
    printf 'invariant FAILED: compose.scraper.yml에 host ports 매핑이 있다. 8020을 공인망에 노출하지 않는다.\n' >&2
    failed=1
  else
    printf 'invariant OK: compose.scraper.yml에 host ports 매핑 없음\n'
  fi
else
  printf 'invariant FAILED: compose.scraper.yml 렌더링 실패\n' >&2
  failed=1
fi

exit "$failed"
