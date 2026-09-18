# S15P21A503-790 — /api/pregame 선발투수 전력분석이 Naver "오늘 경기" 조회 실패 시 통째로 비는 문제 수정 (계획)

- **티켓**: [S15P21A503-790](https://ssafy.atlassian.net/browse/S15P21A503-790)
- **브랜치**: `bugfix/S15P21A503-790-pregame-preview-naver-dependency`
- **담당**: 박진우
- **완료 기준**: kbo-scraper 자체 스케줄 데이터로 홈/원정을 판단해서, Naver Sports
  조회가 실패해도 선발투수/라인업/키플레이어/팀기록이 정상적으로 채워지는지 확인한다.

## 왜 필요한가

`_fetch_pregame_preview()`가 kbo-scraper의 라인업·키플레이어·선발분석을 가져오기
전에, Naver Sports API로 "오늘 경기"를 찾아 홈/원정을 판단한다
(`_find_todays_game()`). 이 조회가 실패하면 kbo-scraper 호출 자체를 건너뛰고
전부 null로 폴백한다. 실측: SSG vs NC(어제 경기)로 `/api/pregame` 호출 시 선발
투수·라인업·키플레이어·팀기록 전부 null.

kbo-scraper는 자체 `/schedule-today`에 이미 홈/원정 정보(`awayTeam`/`homeTeam`)가
있어서 Naver 없이도 홈/원정 판단이 가능한데, 이전 구현이 이미 있던 Naver 조회
(`_fetch_starters()`가 쓰던 것)를 재사용하면서 불필요하게 그 성공 여부에
얹혀가는 구조가 됐다.

## 무엇을 할 것인가

`ai/server/src/kbo_ai_server/routers/pregame.py`:

1. `_find_todays_game_via_scraper(team_a, team_b) -> dict | None` 신규 - kbo-scraper의
   `/schedule-today`를 호출해 team_a·team_b가 맞붙는 오늘 경기를 찾는다.
2. `_fetch_pregame_preview()`의 `game` 파라미터를 없애고, 내부에서
   `_find_todays_game_via_scraper()`를 직접 호출해서 홈/원정을 판단하도록 바꾼다 -
   Naver(`_find_todays_game()`)의 성공 여부와 완전히 무관해진다.
3. `_build_pregame_brief()`의 호출부 갱신 - `_fetch_starters()`(가벼운 선발투수
   이름, 뉴스 요약용)는 그대로 Naver의 `todays_game`을 쓰고, `_fetch_pregame_preview()`
   호출에서는 `todays_game` 인자를 뺀다.

## 하지 않을 것

- `_fetch_starters()`/뉴스 요약용 선발투수 이름은 건드리지 않는다 - Naver의
  실시간 relay 데이터가 필요한 부분이라 kbo-scraper로 대체할 근거 데이터가 없다.
- `_find_todays_game()`(Naver) 자체를 제거하지 않는다 - 여전히 뉴스 요약 경로에서
  쓰인다.

## 검증

- SSG vs NC(어제 경기, Naver 조회 실패 재현 조건)로 `/api/pregame` 호출 → 라인업/
  키플레이어/팀기록/선발분석이 채워지는지 확인.
- 오늘 실제 경기(키움 vs 두산 등)로 기존 정상 동작 회귀 확인.
- `uv run pytest -q` / `uv run ruff check .`.
