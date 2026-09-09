#!/usr/bin/env bash
set -euo pipefail
case "${1:?part required}" in
  fe)
    pnpm install --frozen-lockfile
    pnpm --filter @app/shared build
    pnpm --filter fe lint
    pnpm --filter fe typecheck
    pnpm --filter fe build
    ;;
  be)
    pnpm install --frozen-lockfile
    pnpm generate
    pnpm --filter @app/shared build
    pnpm --filter @app/shared lint
    pnpm --filter @app/shared typecheck
    pnpm --filter be lint
    pnpm --filter be typecheck
    pnpm --filter be depcruise
    pnpm --filter be build
    pnpm --filter @app/shared test
    pnpm --filter be test
    ;;
  ai)
    cd ai/server
    uv sync --locked --dev
    uv run ruff check .
    uv run python ../../infra/jenkins/test-ai-dataset.py
    uv run python ../../infra/jenkins/run-ai-tests.py
    ;;
  contracts)
    pnpm install --frozen-lockfile
    pnpm --filter contracts compile
    pnpm --filter contracts test
    pnpm --filter contracts typecheck
    ;;
  infra)
    bash infra/jenkins/verify-compose.sh
    # Jenkins workspace는 named volume이라 호스트 daemon이 같은 경로를 못 본다. stdin으로 넘긴다.
    for script in infra/deploy/deploy-compose.sh infra/jenkins/*.sh; do
      echo "shellcheck: $script"
      docker run --rm -i koalaman/shellcheck:stable - < "$script"
    done
    ;;
  *) exit 2 ;;
esac
