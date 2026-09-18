#!/usr/bin/env bash
set -euo pipefail

# 🔴 FE 의 VITE_* 키 목록을 빌드 **전에** 대조한다 (S15P21A503-748).
#
# S15P21A503-747 에서 배포 번들이 통째로 비어 나갔다(284KB, 정상 675KB). 어댑터 키가
# fe/.env.example 에만 있고 배포 경로 두 곳에 없었던 것이 원인이다. 아래 번들 표지 검사는
# 그것을 통과시켰다.
#
# 🔴 CI 와 CD 가 서로 다른 것을 읽어서 한쪽만 맞아도 조용히 어긋난다.
#   · CI : fe.build.args 만 export 한다 → 키가 없으면 undefined → 죽은 번들
#   · CD : run-local-cd.sh 가 --build-arg 로 넘긴다 → 없으면 Dockerfile 의 ARG 기본값
# 그래서 Dockerfile 의 드리프트는 CI 번들에 드러나지 않는다. 이 검사만 잡는다.
#
# 정본은 fe/src 다. 세 파일끼리만 대조하면 **어디에도 키를 안 넣은 경우**가 통과한다
# — 세 파일이 사이좋게 일치하고 번들은 죽는다.
#
# 값은 비교하지 않는다. 맞춰야 하는 것은 키 목록이다 (.env.example 은 mock, 배포는 http).
verify_fe_build_args() {
  local src args darg denv example rc=0 name list label missing extra
  # import.meta.env[...] 같은 동적 접근은 쓰지 않는다. 쓰기 시작하면 이 추출이 거짓이 된다.
  src=$(grep -rhoE 'import\.meta\.env\.VITE_[A-Za-z0-9_]+' fe/src |
    sed 's/^.*env\.//' | sort -u)
  args=$(grep -oE '^VITE_[A-Za-z0-9_]+' infra/compose/fe.build.args | sort -u)
  darg=$(grep -oE '^ARG[[:space:]]+VITE_[A-Za-z0-9_]+' fe/Dockerfile |
    grep -oE 'VITE_[A-Za-z0-9_]+' | sort -u)
  # ENV 는 첫 줄이 'ENV KEY=' 이고 나머지는 이음줄이다. 이음줄 백슬래시가 깨져 두 항목이
  # 한 줄에 붙으면 뒤엣것이 누락되어 ARG 와 어긋난다 (S15P21A503-747 에서 실제로 났다).
  denv=$(grep -oE '^(ENV[[:space:]]+)?[[:space:]]*VITE_[A-Za-z0-9_]+=' fe/Dockerfile |
    grep -oE 'VITE_[A-Za-z0-9_]+' | sort -u)
  # 주석 줄은 세지 않는다 — 소스가 읽지 않는 키가 주석으로 남아 있다.
  example=$(grep -oE '^VITE_[A-Za-z0-9_]+' fe/.env.example | sort -u)

  if [[ -z "$src" ]]; then
    echo 'fe/src 에서 VITE_ 키를 하나도 찾지 못했다. 추출 방법이 깨졌다 (S15P21A503-748).' >&2
    return 1
  fi

  for name in args darg denv example; do
    case "$name" in
      args)    list="$args";    label='infra/compose/fe.build.args' ;;
      darg)    list="$darg";    label='fe/Dockerfile 의 ARG' ;;
      denv)    list="$denv";    label='fe/Dockerfile 의 ENV' ;;
      example) list="$example"; label='fe/.env.example' ;;
    esac
    # 접두사를 여기서 붙인다. echo | sed 는 shellcheck SC2001 에 걸린다.
    missing=$(comm -23 <(echo "$src") <(echo "$list") | sed 's/^/  - /')
    extra=$(comm -13 <(echo "$src") <(echo "$list") | sed 's/^/  - /')
    if [[ -n "$missing" ]]; then
      echo "[$label] 에 없다 — fe/src 가 읽는 키다:" >&2
      echo "$missing" >&2
      rc=1
    fi
    if [[ -n "$extra" ]]; then
      echo "[$label] 에만 있다 — fe/src 가 읽지 않는다:" >&2
      echo "$extra" >&2
      rc=1
    fi
  done

  if [[ $rc -ne 0 ]]; then
    echo '🔴 VITE_* 키 목록이 어긋났다. 배포 번들이 비어 나갈 수 있다 (S15P21A503-748).' >&2
  fi
  return $rc
}

# 🔴 번들에 어댑터 오류 문구가 **남아 있으면 안 된다** (S15P21A503-748).
#
# 값이 올바르면 어댑터 선택자의 조건이 정적으로 거짓이 되어 throw 와 그 문구가 통째로
# 제거된다. 틀리면 그 문구만 남고 앱 트리가 사라진다. 실측했다.
#
#   표지                      정상 684KB   죽은 번들 280KB
#   /api/v1                   있음         있음   ← 633 의 가드가 747 을 놓친 이유
#   '값이 올바르지 않습니다'  없음         있음
#
# ⚠️ 양성 표지(화면 문구가 "있어야 한다")를 쓰지 않는다. 문구는 바뀐다 — S15P21A503-785 가
#    내 베팅 문구 30곳을 요체로 바꿨다. 음성 표지는 어댑터 선택자 옆에 있어 UI 와 무관하다.
#
# ⚠️ 키 목록 검사가 이것을 대신하지 못한다. 값 오타(=htp)는 키가 다 맞아도 번들을 죽인다.
verify_fe_bundle_alive() {
  local marker='값이 올바르지 않습니다'
  # 문구가 바뀌면 이 검사가 조용히 무력해진다. 통과시키지 않고 실패시킨다.
  if ! grep -rqF -- "$marker" fe/src; then
    echo '표지 문구를 fe/src 에서 찾지 못했다. 어댑터 선택자의 문구를 바꿨으면 여기도' >&2
    echo '함께 고친다 (S15P21A503-748).' >&2
    return 1
  fi
  if grep -rqF -- "$marker" fe/dist/assets; then
    echo 'FE 번들에 어댑터 오류 문구가 남아 있다 = 앱 트리가 제거된 죽은 번들이다.' >&2
    echo 'VITE_* 값이 올바른지 확인한다 (S15P21A503-748).' >&2
    return 1
  fi
}

case "${1:?part required}" in
  # 키 목록만 단독으로 돌린다. push 전에 사람이 돌릴 수 있고, 가드 자체를 검증할 수 있다.
  fe-build-args)
    verify_fe_build_args
    ;;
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

    # 🔴 키 목록을 빌드 전에 본다 (S15P21A503-748). 여기서 막히면 죽은 번들을 만들지
    # 않는다. 근거는 파일 상단 verify_fe_build_args 주석에 있다.
    verify_fe_build_args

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

    # 🔴 위 표지만으로는 부족하다. S15P21A503-747 의 죽은 번들에도 '/api/v1' 이 남아
    # 있었다(실측). 값 오류까지 잡는 음성 표지를 함께 본다 (S15P21A503-748).
    verify_fe_bundle_alive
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
