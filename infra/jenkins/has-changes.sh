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
  be) pattern='^(be/|contracts/|packages/|package.json$|pnpm-lock.yaml$|pnpm-workspace.yaml$|infra/compose/|infra/jenkins/(Dockerfile$|Jenkinsfile\.be\.|has-changes\.sh$|run-ci\.sh$))' ;;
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
