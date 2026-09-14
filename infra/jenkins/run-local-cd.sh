#!/usr/bin/env bash
set -Eeuo pipefail

: "${PART:?}" "${DEPLOY_ENV:?}" "${DOCKERFILE:?}" "${BUILD_CONTEXT:?}" "${GIT_COMMIT:?}"
[[ "$PART" == fe || "$PART" == be || "$PART" == ai ]]
[[ "$DEPLOY_ENV" == dev || "$DEPLOY_ENV" == prod ]]
[[ "$GIT_COMMIT" =~ ^[0-9a-f]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$GIT_COMMIT" ]]

test -f "$DOCKERFILE"
image="pred-block-${PART}:${GIT_COMMIT}"

# FE 만 빌드 인자가 필요하다. VITE_ 값은 Vite 가 빌드 시점에 번들로 인라인하므로 런타임
# 환경변수로는 고칠 수 없다 — 여기서 넘기지 않으면 Dockerfile 기본값이 그대로 배포된다
# (S15P21A503-523).
#
# 파일을 source 하지 않는다. source 는 파일 안의 임의 셸 코드를 실행한다. KEY=value 줄만
# 골라 그대로 넘기면 그럴 일이 없다.
build_args=()
if [[ "$PART" == fe ]]; then
  args_file=infra/compose/fe.build.args
  test -f "$args_file"
  while IFS= read -r arg; do
    build_args+=(--build-arg "$arg")
  done < <(grep -E '^VITE_[A-Za-z0-9_]+=' "$args_file")
  # 파일은 있는데 읽힌 것이 없으면 형식이 깨진 것이다. 조용히 기본값으로 빌드하지 않는다.
  [[ ${#build_args[@]} -gt 0 ]]
fi

docker build "${build_args[@]}" -f "$DOCKERFILE" --target runtime -t "$image" "$BUILD_CONTEXT"

migration_image=""
chatbot_image=""
if [[ "$PART" == ai ]]; then
  : "${CHATBOT_DOCKERFILE:?}" "${CHATBOT_BUILD_CONTEXT:?}"
  test -f "$CHATBOT_DOCKERFILE"
  chatbot_image="pred-block-ai-chatbot:${GIT_COMMIT}"
  docker build -f "$CHATBOT_DOCKERFILE" --target runtime -t "$chatbot_image" "$CHATBOT_BUILD_CONTEXT"
fi
if [[ "$PART" == be ]]; then
  migration_image="pred-block-be-migration:${GIT_COMMIT}"
  docker build -f "$DOCKERFILE" --target migration -t "$migration_image" "$BUILD_CONTEXT"
fi

lock_dir="${DEPLOY_LOCK_DIR:-/tmp/pred-block-deploy-locks}"
mkdir -p "$lock_dir"
(
  flock -x 9
  DEPLOY_PULL_IMAGE=false DEPLOY_ROOT="$(pwd)/infra" bash infra/deploy/deploy-compose.sh "$PART" "$DEPLOY_ENV" "$image" "$migration_image" "$chatbot_image"
) 9>"$lock_dir/$DEPLOY_ENV.lock"
