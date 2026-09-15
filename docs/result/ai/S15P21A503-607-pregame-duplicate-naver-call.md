# S15P21A503-607 — /api/pregame의 Naver Sports 오늘 경기 조회 중복 호출 수정 (결과)

- **티켓**: [S15P21A503-607](https://ssafy.atlassian.net/browse/S15P21A503-607)
- **브랜치**: `bugfix/S15P21A503-607-pregame-duplicate-naver-call`
- **계획 문서**: [plan/ai/S15P21A503-607-pregame-duplicate-naver-call.md](../../plan/ai/S15P21A503-607-pregame-duplicate-naver-call.md)
- **결과**: `_fetch_starters()`/`_fetch_pregame_preview()`가 각자 내부에서
  `_find_todays_game()`을 호출하던 것을 없애고, `get_pregame_brief()`가 한 번만
  호출해서 그 결과를 두 함수에 넘기도록 고쳤다. `/api/pregame` 요청당 Naver
  Sports 호출이 4번(2번씩 중복) → 2번으로 줄었다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/routers/pregame.py
  ├─ get_pregame_brief()
  │    └─ todays_game = _find_todays_game(team_a, team_b)  # 요청당 1번만
  ├─ _fetch_starters(team_a, team_b, game)        # game을 파라미터로 받음
  └─ _fetch_pregame_preview(team_a, team_b, game) # game을 파라미터로 받음
```

`_find_todays_game(team_a, team_b) -> dict | None` 자체는 그대로 두었다 -
바뀐 건 "누가 이 함수를 호출하는가"뿐이다. 이전엔 `_fetch_starters()`와
`_fetch_pregame_preview()`가 각자 호출했지만, 이제는 `get_pregame_brief()`가
한 번 호출해서 나온 `game` 딕셔너리(또는 경기 없음/조회 실패 시 `None`)를
두 함수에 그대로 전달한다.

## 그다음 코드 — 왜 이렇게 했는가

두 함수가 완전히 같은 조회("오늘 team_a·team_b 경기 찾기")를 각자 독립적으로
하고 있었다 - `_fetch_starters()`는 선발투수를 뽑기 위해, `_fetch_pregame_preview()`는
라인업·키플레이어 등을 스크래핑할 때 넘길 `away_team`/`home_team`을 정하기
위해 필요했다. `get_pregame_brief()`가 두 함수를 순서대로 호출하면서 같은
Naver Sports 조회(`/schedule/games` + `/schedule/games/{id}`, 2개 호출)가
요청당 2번씩(총 4번) 나갔다.

캐싱을 추가하는 대신 **호출 지점을 하나로 합치는** 방식을 택했다 - 이번
문제는 "같은 요청 안에서 같은 걸 두 번 묻는" 구조적 중복이지, 여러 요청에
걸친 반복 조회가 아니라서 캐싱은 범위 밖(계획서의 "하지 않을 것" 참고)이고
구조를 고치는 쪽이 더 단순하다.

`game is None`일 때의 폴백 동작은 그대로 유지했다 - `_fetch_starters()`는
`(None, None)`, `_fetch_pregame_preview()`는 `_EMPTY_PREGAME_PREVIEW`를
반환한다(둘 다 기존 동작과 동일, 시그니처만 바뀜).

## 검증 결과

- `uv run pytest -q tests/test_pregame_router.py` — **33 passed**.
  - `_find_todays_game()`을 직접 검증하는 테스트 3개(신규, 기존 `_fetch_starters`
    테스트에서 분리) 추가.
  - `_fetch_starters()`/`_fetch_pregame_preview()` 테스트는 `game` 딕셔너리를
    직접 구성해서 넘기는 방식으로 단순화(더 이상 Naver Sports 응답을
    monkeypatch할 필요 없음).
  - 엔드투엔드 테스트 4개(`test_pregame_endpoint_*`)는 `_find_todays_game`도
    함께 mock하도록 수정 - 안 그러면 mock되지 않은 `_find_todays_game()`이
    `get_pregame_brief()`에서 직접 호출되면서 실제 네트워크 요청을 시도하게 됨.
- `uv run pytest -q` 전체 스위트 — **85 passed, 1 known-flaky**
  (`test_summary_endpoint_returns_expected_schema`, 이번 변경과 무관 - LLM
  mock 응답 파싱과 관련된 기존 flaky 테스트).
- `uv run ruff check .` — **All checks passed!**

## 아직 안 끝난 것 / 남은 위험

- 완료 기준(`_find_todays_game()`이 요청당 1번만 호출)은 충족했다.
- 계획서에서 범위 밖으로 명시한 것들은 그대로 남아있다: `_find_todays_game()`
  자체의 캐싱 없음, Playwright 브라우저 재사용 없음, kbo-scraper의
  `date.today()` KST 미지정 - 전부 별도 티켓 대상.
- 실제 Naver Sports 호출 횟수가 줄었는지는 코드 구조상 명백해서(호출 지점이
  물리적으로 하나로 합쳐짐) 별도 로그 확인은 하지 않았다.
