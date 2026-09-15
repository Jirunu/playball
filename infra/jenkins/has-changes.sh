#!/usr/bin/env bash
set -euo pipefail
part="${1:?part required}"

if [[ -n "${gitlabMergeRequestIid:-}" && -n "${gitlabTargetBranch:-}" ]]; then
  base="origin/${gitlabTargetBranch}"
elif [[ "${gitlabBefore:-}" =~ ^[0-9a-fA-F]{40}$ && ! "${gitlabBefore}" =~ ^0+$ ]]; then
  base="$gitlabBefore"
elif [[ -n "${GIT_PREVIOUS_SUCCESSFUL_COMMIT:-}" ]]; then
  base="$GIT_PREVIOUS_SUCCESSFUL_COMMIT"
else
  base=HEAD^
fi

printf 'Change detection base: %s\n' "$base"
git rev-parse --verify "$base^{commit}" >/dev/null 2>&1 || {
  printf 'Base commit is unavailable; running the part for safety.\n'
  exit 0
}

case "$part" in
  fe) pattern='^(fe/|packages/shared/|package.json$|pnpm-lock.yaml$|pnpm-workspace.yaml$|infra/compose/|infra/jenkins/(Dockerfile$|Jenkinsfile\.fe\.|has-changes\.sh$|run-ci\.sh$))' ;;
  # infra/compose/ 를 통째로 넣지 않고 BE 배포가 실제로 읽는 파일만 열거한다
  # (deploy-compose.sh 의 setup_app_target: compose.yml + compose.<env>.yml).
  # ERE 라 negative lookahead 가 없어 FE 전용 파일을 빼는 대신 쓰는 것을 열거한다.
  # 🔴 열거의 대가: BE 가 새 compose 파일을 쓰게 되면 여기에도 추가해야 한다. 빠뜨리면
  #    그 파일만 바뀐 커밋에서 BE CI 가 실패가 아니라 스킵으로 조용히 안 돈다.
  be) pattern='^(be/|contracts/|packages/|package.json$|pnpm-lock.yaml$|pnpm-workspace.yaml$|infra/compose/compose\.(yml|dev\.yml|prod\.yml)$|infra/jenkins/(Dockerfile$|Jenkinsfile\.be\.|has-changes\.sh$|run-ci\.sh$))' ;;
  ai) pattern='^(ai/server/|infra/compose/compose\.ai\.yml$|infra/jenkins/(Dockerfile$|Jenkinsfile\.ai\.|has-changes\.sh$|run-ci\.sh$))' ;;
  contracts) pattern='^(contracts/|packages/test-vectors/|packages/shared/|package.json$|pnpm-lock.yaml$|pnpm-workspace.yaml$|infra/jenkins/(Dockerfile$|Jenkinsfile\.contracts\.|has-changes\.sh$|run-ci\.sh$))' ;;
  infra) pattern='^(infra/compose/|infra/deploy/|infra/jenkins/(Dockerfile$|Jenkinsfile\.infra\.|has-changes\.sh$|run-ci\.sh$|verify-compose\.sh$))' ;;
  *) exit 2 ;;
esac
changed="$(git diff --name-only "$base"...HEAD)"
printf '%s\n' "$changed"
while IFS= read -r path; do
  [[ "$path" =~ $pattern ]] && exit 0
done <<< "$changed"
exit 1
