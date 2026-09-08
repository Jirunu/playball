#!/usr/bin/env bash
set -Eeuo pipefail

: "${PART:?}" "${DEPLOY_ENV:?}" "${DOCKERFILE:?}" "${BUILD_CONTEXT:?}" "${GIT_COMMIT:?}"
[[ "$PART" == fe || "$PART" == be || "$PART" == ai ]]
[[ "$DEPLOY_ENV" == dev || "$DEPLOY_ENV" == prod ]]
[[ "$GIT_COMMIT" =~ ^[0-9a-f]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$GIT_COMMIT" ]]

test -f "$DOCKERFILE"
image="pred-block-${PART}:${GIT_COMMIT}"
docker build -f "$DOCKERFILE" --target runtime -t "$image" "$BUILD_CONTEXT"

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
