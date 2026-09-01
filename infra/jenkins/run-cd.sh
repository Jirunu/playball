#!/usr/bin/env bash
set -Eeuo pipefail
: "${PART:?}" "${DEPLOY_ENV:?}" "${DOCKERFILE:?}" "${BUILD_CONTEXT:?}"
: "${REGISTRY_HOST:?}" "${REGISTRY_NAMESPACE:?}" "${REGISTRY_USER:?}" "${REGISTRY_PASSWORD:?}" "${DEPLOY_HOST:?}"

test -f "$DOCKERFILE"
image="$REGISTRY_HOST/$REGISTRY_NAMESPACE/$PART:$GIT_COMMIT"
printf '%s' "$REGISTRY_PASSWORD" | docker login "$REGISTRY_HOST" -u "$REGISTRY_USER" --password-stdin
docker build -f "$DOCKERFILE" --target runtime -t "$image" "$BUILD_CONTEXT"
docker push "$image"

migration_image=""
if [[ "$PART" == be ]]; then
  migration_image="$REGISTRY_HOST/$REGISTRY_NAMESPACE/$PART:$GIT_COMMIT-migration"
  docker build -f "$DOCKERFILE" --target migration -t "$migration_image" "$BUILD_CONTEXT"
  docker push "$migration_image"
fi

tar -cf - infra/compose infra/deploy/deploy-compose.sh |
  ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "ubuntu@$DEPLOY_HOST" \
    'mkdir -p /srv/pred-block/deploy && tar -xf - -C /srv/pred-block/deploy --strip-components=1'
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "ubuntu@$DEPLOY_HOST" \
  "bash /srv/pred-block/deploy/deploy/deploy-compose.sh '$PART' '$DEPLOY_ENV' '$image' '$migration_image'"
