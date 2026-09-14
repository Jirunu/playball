#!/usr/bin/env bash
# 저장소 사본(infra/nginx/*.conf)과 호스트의 sites-enabled 파일을 비교한다.
#
# 이것은 CI 스크립트가 아니라 호스트에서 사람이 직접 돌리는 스크립트다.
# Jenkins 는 /etc/nginx 를 마운트하지 않는다 — compose.infra.yml 이 붙이는 것은
# jenkins-home · docker.sock · /etc/pred-block 셋뿐이다. 그래서 CI 에서는 돌 수 없고,
# 그 사실을 위치로 드러내려고 infra/jenkins/ 가 아니라 infra/nginx/ 에 둔다.
#
# 사용: EC2 에서 저장소 체크아웃 루트 기준으로
#   bash infra/nginx/check-drift.sh
#
# 결과는 셋으로 구분한다.
#   같음           → OK        (종료 0)
#   다름           → DRIFT     (종료 1) — 어느 쪽이 맞는지는 사람이 판단한다
#   호스트에 없음  → NOT APPLIED (종료 1) — 아직 적용되지 않았다는 뜻이지 드리프트가 아니다
# 셋째를 "다름" 과 뭉치면 prod 를 세우기 전까지 매번 같은 경고가 나고, 사람은 그걸
# 무시하는 법을 배운다.
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
sites_dir="/etc/nginx/sites-enabled"

# 저장소 파일명(.conf) ↔ 호스트 파일명(확장자 없음)
pairs=(
  "pred-block-develop.conf pred-block-develop"
  "pred-block-prod.conf    pred-block-prod"
)

drift=0
not_applied=0

for pair in "${pairs[@]}"; do
  read -r repo_name host_name <<<"$pair"
  repo_file="$repo_dir/$repo_name"
  host_file="$sites_dir/$host_name"

  if [[ ! -f "$repo_file" ]]; then
    printf 'MISSING: 저장소에 %s 가 없다\n' "$repo_file" >&2
    drift=1
    continue
  fi

  if [[ ! -e "$host_file" ]]; then
    printf 'NOT APPLIED: %s 가 호스트에 없다 — 아직 적용되지 않았다 (정본: %s)\n' \
      "$host_file" "$repo_file"
    not_applied=1
    continue
  fi

  if [[ ! -r "$host_file" ]]; then
    printf 'UNREADABLE: %s 를 읽을 수 없다. sudo 로 다시 실행한다\n' "$host_file" >&2
    drift=1
    continue
  fi

  if diff -u "$repo_file" "$host_file"; then
    printf 'OK: %s == %s\n' "$repo_file" "$host_file"
  else
    printf 'DRIFT: %s 와 %s 가 다르다 (위 diff 는 -가 저장소, +가 호스트)\n' \
      "$repo_file" "$host_file" >&2
    drift=1
  fi
done

if [[ "$drift" -ne 0 ]]; then
  printf '\n드리프트가 있다. 어느 쪽이 맞는지 판단한 뒤 infra/nginx/README.md 의 절차로 맞춘다.\n' >&2
  exit 1
fi

if [[ "$not_applied" -ne 0 ]]; then
  printf '\n아직 호스트에 적용되지 않은 사이트가 있다. 드리프트는 아니다.\n'
  exit 2
fi

printf '\n모든 사이트가 저장소 사본과 일치한다.\n'
