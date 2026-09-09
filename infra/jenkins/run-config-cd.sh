#!/usr/bin/env bash
# 이미지를 바꾸지 않고 Compose 설정만 반영한다. 이미지를 빌드하지 않는다.
set -Eeuo pipefail
: "${DEPLOY_ENV:?}" "${CONFIG_TARGET:?}" "${GIT_COMMIT:?}"
[[ "$DEPLOY_ENV" == dev || "$DEPLOY_ENV" == prod ]]
[[ "$CONFIG_TARGET" == app || "$CONFIG_TARGET" == ai ]]
[[ "$GIT_COMMIT" =~ ^[0-9a-f]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$GIT_COMMIT" ]]

# app은 환경별 Compose project이고 ai는 환경 구분이 없는 단일 project다.
target="$DEPLOY_ENV"
if [[ "$CONFIG_TARGET" == ai ]]; then target=ai; fi

# 파트 CD와 같은 lock 파일을 써야 같은 환경의 배포가 직렬화된다.
lock_dir="${DEPLOY_LOCK_DIR:-/tmp/pred-block-deploy-locks}"
mkdir -p "$lock_dir"
(
  flock -x 9
  DEPLOY_ROOT="$(pwd)/infra" bash infra/deploy/deploy-compose.sh config "$target"
) 9>"$lock_dir/$DEPLOY_ENV.lock"
