# S15P21A503-607 — /api/pregame의 Naver Sports 오늘 경기 조회 중복 호출 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-607](https://ssafy.atlassian.net/browse/S15P21A503-607) |
| 제목 | [AI] /api/pregame이 Naver Sports 오늘 경기 조회를 중복 호출하는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-607-pregame-duplicate-naver-call` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | `_find_todays_game()`이 `/api/pregame` 요청당 1번만 호출되도록 고친다. |

## 왜 이 작업이 필요한가

`kbo-scraper` 코드 효율성 점검 중 발견: `ai/server/routers/pregame.py`의
`_find_todays_game(team_a, team_b)`가 `_fetch_starters()`(선발투수)와
`_fetch_pregame_preview()`(라인업·키플레이어 등, S15P21A503-595)에서 각각
독립적으로 호출된다. 둘 다 완전히 같은 조회("오늘 team_a·team_b 경기 찾기")
인데, `get_pregame_brief()`가 두 함수를 순서대로 호출하면서 Naver Sports API
(`/schedule/games` + `/schedule/games/{id}`)가 요청당 2배(4번)로 나간다.
`docs/ai_api_contract.md`가 이미 "네이버 호출량"에 신경 쓰라고 명시한
민감한 지점이라 고칠 가치가 있다.

## 현재 상태

- `_find_todays_game(team_a, team_b) -> dict | None` — Naver Sports에서
  오늘 경기를 찾아 상세 정보를 반환.
- `_fetch_starters(team_a, team_b)`가 내부에서 `_find_todays_game()` 호출.
- `_fetch_pregame_preview(team_a, team_b)`가 내부에서 또 `_find_todays_game()` 호출.
- `get_pregame_brief()`가 두 함수를 순서대로 호출 → 중복.

## 무엇을 할 것인가

1. `_fetch_starters()`/`_fetch_pregame_preview()`의 시그니처를 바꿔서
   `game: dict | None`을 파라미터로 받게 한다(내부에서 `_find_todays_game()`을
   더 이상 호출하지 않음).
2. `get_pregame_brief()`에서 `_find_todays_game(team_a, team_b)`을 한 번만
   호출하고, 그 결과를 두 함수에 그대로 넘긴다.
3. 기존 단위 테스트(`test_fetch_starters_*`, `test_fetch_pregame_preview_*`)의
   호출부를 새 시그니처(`game` 인자 전달)에 맞게 고친다 - 테스트가 검증하는
   내용(홈/원정 매핑, `game is None`일 때 폴백)은 그대로 유지한다.

## 검증

1. `uv run pytest -q tests/test_pregame_router.py` — 시그니처 변경 반영한
   테스트 전부 통과.
2. `uv run pytest -q` 전체 스위트 회귀 없는지 확인.
3. `uv run ruff check .` — MR 직전 1회.
4. (선택) 실제 호출로 Naver Sports 요청 횟수가 줄었는지 로그 확인 - 코드
   구조상 명백해서 필수는 아님.

## 하지 않을 것

- `_find_todays_game()` 자체의 캐싱(TTL 등)은 추가하지 않는다 - 이번
  범위는 "요청 하나 안에서의 중복 제거"만이다.
- 별도로 발견한 참고 사항(Playwright 브라우저 재사용 안 함, kbo-scraper의
  `date.today()` KST 미지정)은 이번 티켓 범위 밖 - 필요해지면 별도 티켓.

## 열린 질문

없음.
