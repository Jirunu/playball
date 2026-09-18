# S15P21A503-790 — /api/pregame 선발투수 전력분석이 Naver "오늘 경기" 조회 실패 시 통째로 비는 문제 수정 (결과)

- **티켓**: [S15P21A503-790](https://ssafy.atlassian.net/browse/S15P21A503-790)
- **브랜치**: `bugfix/S15P21A503-790-pregame-preview-naver-dependency`
- **계획 문서**: [plan/ai/S15P21A503-790-pregame-preview-naver-dependency.md](../../plan/ai/S15P21A503-790-pregame-preview-naver-dependency.md)
- **결과**: `_fetch_pregame_preview()`가 홈/원정 판단에 Naver 대신 kbo-scraper 자체
  `/schedule-today`를 쓰도록 바꿨다. Naver 조회가 실패해도(또는 아예 안 써도)
  라인업/키플레이어/팀기록/선발분석이 정상적으로 채워진다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/routers/pregame.py
  ├─ _find_todays_game_via_scraper()   (신규) kbo-scraper /schedule-today로
  │                                     오늘 team_a·team_b 경기 조회
  └─ _fetch_pregame_preview(team_a, team_b)   game 파라미터 제거, 내부에서
                                        _find_todays_game_via_scraper() 직접 호출
```

## 그다음 코드 — 왜 이렇게 했는가

`_fetch_pregame_preview()`가 kbo-scraper의 라인업·키플레이어·선발분석을 가져오기
전에 Naver Sports API로 "오늘 경기"를 찾아 홈/원정을 판단했다(`_find_todays_game()`).
이 조회가 실패하면(경기가 오늘 날짜가 아니거나 Naver가 매치를 못 찾으면)
kbo-scraper 호출 자체를 건너뛰고 전부 null로 폴백했다.

이 결합은 애초에 불필요했다 - kbo-scraper는 자기 `/schedule-today`에 이미
`awayTeam`/`homeTeam`을 갖고 있어서 Naver 없이도 홈/원정 판단이 가능하다. 예전
구현이 `_fetch_starters()`(선발투수 이름, 뉴스 요약용 - 이건 Naver의 실시간 relay
데이터가 진짜 필요함)가 쓰던 Naver 조회를 재사용하면서 생긴 불필요한 결합이었다.

`_fetch_starters()`/뉴스 요약 경로는 그대로 Naver를 쓴다 - kbo-scraper에는
대체할 근거 데이터(실시간 선발 라인업 발표)가 없다. `_fetch_pregame_preview()`만
분리했다.

## 검증 결과

- `uv run pytest -q` - **93 passed**(기존 90 + 이번에 추가한 3개 -
  `_find_todays_game_via_scraper`의 성공/경기없음/HTTP에러 케이스), 1 known-flaky
  (`test_summary_router.py`, 무관).
  - 기존 `_fetch_pregame_preview` 관련 테스트 3개를 새 시그니처(`game` 파라미터
    제거)에 맞게 갱신 - `/schedule-today`를 mock하도록 바꿈.
- `uv run ruff check .` - **All checks passed!**
- 로컬 서버로 실제 확인:
  - 오늘 실제 경기(키움 vs 두산) - `/api/pregame` 호출 시 라인업/키플레이어/팀기록/
    선발분석 전부 정상 채워짐(회귀 없음).
  - **디커플링 직접 증명**: `_find_todays_game`(Naver)을 완전히 죽인(항상 `None`
    반환) 상태로 `_fetch_pregame_preview("키움", "두산")`을 직접 호출 - 여전히
    라인업/선발분석/팀기록 전부 정상 반환됨을 확인.
  - SSG vs NC(어제 경기)로도 확인해봤는데, 이 경우는 kbo-scraper 자체
    `/schedule-today`에도 오늘 경기가 없어서(애초에 오늘 그 매치업이 없음)
    정상적으로 빈 값이 나온다 - 버그가 아니라 맞는 동작. 원래 재현하려던
    "kbo-scraper는 오늘 경기를 아는데 Naver만 실패하는" 케이스는 실제 서비스에서
    타이밍이 안 맞으면 발생하는데, 로컬에서 강제 재현이 어려워 위 디커플링 직접
    증명으로 대체했다.

## 아직 안 끝난 것 / 남은 위험

- `_fetch_starters()`(뉴스 요약용 선발투수 이름)는 여전히 Naver에 의존한다 -
  이 티켓 범위 밖으로 명시했던 부분. Naver가 실패하면 뉴스 요약 문장에서
  선발투수 언급만 빠지고(`starter_a`/`starter_b`가 `None`), 나머지는 영향 없다.
- 완료 기준 충족, 별도 남은 위험 없음.
