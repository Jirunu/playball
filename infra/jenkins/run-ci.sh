#!/usr/bin/env bash
set -euo pipefail
case "${1:?part required}" in
  fe)
    pnpm install --frozen-lockfile
    pnpm --filter @app/shared build
    pnpm --filter fe lint
    pnpm --filter fe typecheck

    # 🔴 배포와 같은 값으로 빌드한다 (S15P21A503-633).
    #
    # 이 값이 없으면 빌드가 실패하는 것이 아니라 **조용히 빈 앱이 나온다.** Vite 는
    # import.meta.env.VITE_* 를 빌드 타임에 인라인하므로, 키가 없으면 어댑터 선택자의
    # throw 가 상수로 접히고 rollup 이 그 아래 트리를 전부 제거한다. 실제로 CI 는 앱 코드가
    # 하나도 없는 221KB 번들을 만들고 통과하고 있었다(실측. 정상은 618KB).
    #
    # .env 는 gitignore 라 CI 체크아웃에 없다. fe/.env.example 을 복사하는 방법도 있지만
    # 그쪽은 어댑터가 전부 mock 이라 **배포되는 조합이 아니다.** 배포 인자 정본
    # (S15P21A503-523)을 그대로 쓰면 CI 가 실제로 나가는 설정을 검증한다.
    #
    # 파일을 만들지 않고 환경변수로 넣는다 — Vite 는 .env 뿐 아니라 process.env 의
    # VITE_* 도 읽는다. source 를 쓰지 않는 것은 run-local-cd.sh 와 같은 이유다.
    test -f infra/compose/fe.build.args
    while IFS= read -r arg; do
      # shellcheck disable=SC2163  # 이름이 파일에서 오는 의도된 동적 export 다
      export "${arg?}"
    done < <(grep -E '^VITE_[A-Za-z0-9_]+=' infra/compose/fe.build.args)

    pnpm --filter fe build

    # 🔴 번들에 앱이 실제로 들어 있는지 본다. 위 export 를 빠뜨리거나 어댑터 키가 하나 늘
    # 때 다시 조용해지는 것을 여기서 막는다.
    #
    # 판정을 **크기가 아니라 표지 문자열**로 한다. 크기 하한은 코드가 줄면 오탐이고 벤더가
    # 늘면 누락이다. '/api/v1' 은 앱의 모든 API 모듈이 쓰는 접두사라 앱 트리가 사라지면
    # 반드시 함께 사라진다 — 죽은 번들에 없고 살아있는 번들에 있는 것을 실측했다.
    #
    # ⚠️ React 런타임 심볼(createRoot 등)을 표지로 쓰면 안 된다. **죽은 번들에도 남아 있어**
    # 그대로 통과시킨다.
    if ! grep -rqF -- '/api/v1' fe/dist/assets; then
      echo 'FE 번들에 앱 코드가 없다. VITE_* 주입이 빠졌는지 확인한다 (S15P21A503-633).' >&2
      exit 1
    fi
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
