# S15P21A503-498 — 경기 일정 조회 엔드포인트 신설 (결과)

- **티켓**: [S15P21A503-498](https://ssafy.atlassian.net/browse/S15P21A503-498) — `[AI] 경기 일정 조회 엔드포인트 신설`
- **브랜치**: `feature/S15P21A503-498-schedule-endpoint`
- **계획 문서**: [plan/ai/S15P21A503-498-schedule-endpoint.md](../../plan/ai/S15P21A503-498-schedule-endpoint.md)
- **결과**: `ai/server`에 `GET /api/schedule`을 신설해 `kbo-scraper`의 `/schedule/{date}`를
  감쌌다. 상태값을 BE의 `KBO_GAME_STATUSES`(`SCHEDULED`/`FINISHED`/`CANCELLED`)로
  변환하고, 날짜+시간을 KST ISO 8601 타임스탬프(`starts_at`)로 합쳐서 준다.
  [S15P21A503-485](https://ssafy.atlassian.net/browse/S15P21A503-485)로 BE→`kbo-scraper`
  네트워크가 끊긴 뒤 BE가 경기 일정을 가져올 수 있는 유일한 경로가 됐다.

## 구조 — 무엇이 생겼는지

```
ai/server/src/kbo_ai_server/models/schedule.py
  └─ GameInfo, ScheduleResponse          신규 응답 모델
ai/server/src/kbo_ai_server/routers/schedule.py
  └─ get_schedule()                      GET /api/schedule 신규
  └─ _to_starts_at()                     date+time을 KST ISO 타임스탬프로 합침
  └─ _STATUS_KO_TO_EN                    한국어 상태값 -> BE 영문 enum 매핑
ai/server/src/kbo_ai_server/main.py
  └─ schedule.router 등록
ai/server/tests/test_schedule_router.py
  └─ 상태값 매핑 3종, 타임스탬프 조합/실패, 휴식일, 날짜 기본값, 400/502  (9개)
```

## 왜 이렇게 했는가

`kbo-scraper`에는 `/schedule/{date}` 등 일정 엔드포인트가 이미 있었지만,
S15P21A503-485로 BE가 `kbo-scraper`에 더 이상 네트워크상 닿지 않게 되면서 BE가
경기 일정을 가져올 방법이 없어졌다. `ai/server`는 이미 `kbo-scraper`에 접근 가능한
유일한 서비스이므로(`ai-scraper` 망), `/api/pregame`이 `/teamrank`·`/recent-games`를
감싸는 것과 같은 패턴으로 `/schedule/{date}`를 감싸는 새 엔드포인트를 추가했다.

**상태값을 AI가 영문으로 변환해서 주는 이유**: `kbo-scraper`는 한국어
(`"예정"`/`"완료"`/`"취소"`)를 주는데, BE의 `packages/shared`에는 이미 영문
`KBO_GAME_STATUSES`가 정의돼 있다. 팀명 정규화를 AI 쪽이 전담하는 것과 같은
이유(BE가 별도 변환표를 두면 나중에 두 곳이 어긋날 위험)로 AI에서 변환해 준다.

**`starts_at`을 KST ISO 8601로 합치는 이유**: `kbo-scraper`가 주는 `date`("YYYY-MM-DD")와
`time`("HH:MM")은 따로 떨어져 있어 BE가 매번 조합해야 한다. 시간 형식이 없거나
이상하면(취소된 경기 등) 지어내지 않고 `null`로 정직하게 비운다.

## 검증 결과

- `uv run pytest -q tests/test_schedule_router.py` — **9 passed**.
- `uv run pytest -q`(전체 스위트) — **68 passed, 1 known-flaky**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`, 실제 LLM
  호출 테스트, `/schedule`과 무관, 이전부터 있던 플레이키).
- **실측 검증**: 로컬 `ai/server`+`kbo-scraper` 기동 후 실제 호출.
  - `GET /api/schedule`(오늘, 2026-09-11): 4경기 전부 `status: "SCHEDULED"`,
    `starts_at`이 실제 경기 시각(`18:30`)과 일치.
  - `GET /api/schedule?date=2026-09-09`(지난 날짜): 4경기 전부 `status: "FINISHED"`,
    `away_score`/`home_score`가 실제 스코어와 일치.

## 아직 안 끝난 것 / 남은 위험

- **상태값 변환 주체를 BE와 확인하지 못했다.** [S15P21A503-488 결과 문서](../backend/S15P21A503-488-kbo-game-table.md)에는
  "한글→영문 변환은 -490(BE)이 한다"고 적혀 있어, 이 엔드포인트가 이미 영문으로
  변환해서 주는 것과 계획이 어긋날 수 있다. -490 착수 전에 BE(조은진)와 맞춰야
  한다 — 계획서에 남긴 열린 질문 그대로 아직 미해결.
- `ai/server` 쪽에 캐싱이 없다 — `kbo-scraper` 자체의 내부 캐시(현재 TTL 120초,
  [S15P21A503-493](https://ssafy.atlassian.net/browse/S15P21A503-493) 진행 중)만 거친다.
- `stadium`/취소 사유(`note`) 등은 BE가 요청하지 않아 응답에서 뺐다 — 필요해지면
  별도 요청으로 추가.
