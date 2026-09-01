#!/usr/bin/env bash
set -euo pipefail
part="${1:?part required}"
base="${2:?base required}"
git rev-parse --verify "$base^{commit}" >/dev/null 2>&1 || exit 0
case "$part" in
  fe) pattern='^(fe/|packages/shared/|package.json$|pnpm-lock.yaml$|pnpm-workspace.yaml$|infra/compose/|infra/jenkins/Jenkinsfile\.fe\.)' ;;
  be) pattern='^(be/|contracts/deployments/|packages/|package.json$|pnpm-lock.yaml$|pnpm-workspace.yaml$|infra/compose/|infra/jenkins/Jenkinsfile\.be\.)' ;;
  ai) pattern='^(ai/server/|infra/compose/compose\.ai\.yml$|infra/jenkins/Jenkinsfile\.ai\.)' ;;
  contracts) pattern='^(contracts/|packages/test-vectors/|package.json$|pnpm-lock.yaml$|pnpm-workspace.yaml$|infra/jenkins/Jenkinsfile\.contracts\.)' ;;
  *) exit 2 ;;
esac
changed="$(git diff --name-only "$base"...HEAD)"
printf '%s\n' "$changed"
printf '%s\n' "$changed" | grep -Eq "$pattern"
