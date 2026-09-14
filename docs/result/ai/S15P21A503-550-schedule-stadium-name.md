# S15P21A503-550 — /api/schedule 응답에 구장 정식명 추가 (결과)

- **티켓**: [S15P21A503-550](https://ssafy.atlassian.net/browse/S15P21A503-550) — `[AI] /api/schedule 응답에 구장 정식명 추가`
- **브랜치**: `feature/S15P21A503-550-schedule-stadium-name`
- **계획 문서**: [plan/ai/S15P21A503-550-schedule-stadium-name.md](../../plan/ai/S15P21A503-550-schedule-stadium-name.md)
- **결과**: `GET /api/schedule` 응답에 `stadium` 필드를 추가했다. `kbo-scraper`가
  주는 축약명(`"고척"`)을 정식명(`"고척스카이돔"`)으로 변환하고, 변환표에
  없는 미지의 구장명은 `null`이 아니라 축약명을 그대로 내보낸다(티켓이
  강하게 요구한 부분).

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/models/schedule.py
  └─ GameInfo            stadium: str 필드 추가
ai/server/src/kbo_ai_server/routers/schedule.py
  └─ _STADIUM_ABBR_TO_FULL   신규 - 축약명 -> 정식명 변환표(실측된 9개)
  └─ get_schedule()          stadium을 변환표 통과시켜(.get(abbr, abbr)) 응답에 포함
ai/server/tests/test_schedule_router.py
  └─ 변환 확인, 표에 없는 구장명 통과 확인  (신규 2개, 총 11개)
```

## 왜 이렇게 했는가

`kbo-scraper`(`schedule_server.py`)는 이미 구장을 축약명으로 긁어서 응답에
포함하고 있었지만, `ai/server`의 `GET /api/schedule`(S15P21A503-498)이
`GameInfo`를 만들 때 이 값을 버리고 있었다(당시 BE가 요청한 필드에 없어서
일부러 제외했었음). FE가 이벤트 목록 카드에 구장을 띄우려면(S15P21A503-528)
이 값이 필요해 다시 채워 넣었다.

**변환 위치를 `ai/server` 라우터로 정한 이유**: 티켓이 스크래퍼/라우터 둘 다
가능하다고 했지만, 라우터에 이미 `_STATUS_KO_TO_EN`(한글→영문 상태 변환)이
있어 BE용 가공을 한곳에 모을 수 있다는 이유로 라우터 쪽을 택했다.

**변환표 키를 실제 스크래퍼 출력으로 확정**: 로컬 `kbo-scraper`를 2026-09-08
~09-11 날짜로 직접 호출해 실제 축약명 9개(`잠실`·`고척`·`수원`·`창원`·`대전`·
`대구`·`사직`·`광주`·`문학`)를 확인했다. 티켓이 언급한 제2구장 3개(울산·
포항·청주)는 해당 기간에 경기가 없어 실측할 방법이 없었고, 짐작으로 표에
넣지 않기로 했다(사용자 확인 완료) — 표에 없는 키는 아래 폴백으로 축약명이
그대로 나가 안전하게 처리된다.

**표에 없는 키는 축약명을 그대로 내보낸다**: 대전이 2025년에 "한화생명
볼파크"로 새로 개명된 사례처럼, 구장 이름이나 신설 구장이 생겨도 이 표는
에러 없이 조용히 낡을 수 있다. `null`을 반환하면 화면에 빈칸이 뜨지만,
축약명을 그대로 반환하면 최소한 `대구`처럼 알아볼 수 있는 값이 뜬다 —
티켓이 명시적으로 요구한 동작이다.

## 검증 결과

- `uv run pytest -q tests/test_schedule_router.py` — **11 passed** (신규
  2개 포함: 변환표 매칭 케이스, 표에 없는 구장명 통과 케이스).
- `uv run pytest -q`(전체 스위트) — **78 passed, 1 known-flaky**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`,
  실제 LLM 호출 테스트, `/schedule`과 무관, 이전부터 있던 플레이키).
- **실측 검증**: 로컬 `ai/server`+`kbo-scraper` 재기동 후 `GET /api/schedule?
  date=2026-09-11` 실제 호출 — 4경기 전부 정식명으로 정확히 변환됨을 확인:
  - `대구` → `대구삼성라이온즈파크`
  - `사직` → `사직야구장`
  - `광주` → `광주-기아 챔피언스필드`
  - `대전` → `한화생명 볼파크`

## 아직 안 끝난 것 / 남은 위험

- **울산·포항·청주(제2구장)는 표에 아예 없다** — 실측할 방법이 없어 짐작으로
  채우지 않기로 했다(사용자 확인 완료). 이 구장에서 경기가 열리면 폴백으로
  축약명이 그대로 나간다(정식명 대신 축약명이 보이는 정도의 저하, 에러·빈
  값은 아님). 실제 축약명을 확인할 방법이 생기면 표에 추가한다.
- 변환표는 하드코딩이라, KBO 구장이 개명·신설될 때마다 수동으로 갱신해야
  한다(이번 티켓 범위에서는 자동화하지 않기로 결정 — 계획서 "하지 않을 것"
  참고).
