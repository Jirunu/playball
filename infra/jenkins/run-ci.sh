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
  *) exit 2 ;;
esac
