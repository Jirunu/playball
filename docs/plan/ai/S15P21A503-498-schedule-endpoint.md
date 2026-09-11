# S15P21A503-498 — 경기 일정 조회 엔드포인트 신설 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-498](https://ssafy.atlassian.net/browse/S15P21A503-498) |
| 제목 | [AI] 경기 일정 조회 엔드포인트 신설 |
| 브랜치 | `feature/S15P21A503-498-schedule-endpoint` |
| 담당 | 박진우 (BE 조은진이 만들어 배정) |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준(티켓 원문) | 날짜를 주면 그날 경기 목록이 오고, 취소된 경기가 구분된다. |

## 왜 이 작업이 필요한가

[S15P21A503-485](https://ssafy.atlassian.net/browse/S15P21A503-485)로 네트워크가
바뀌어 **BE는 더 이상 `kbo-scraper`에 직접 접근할 수 없다**(`backend-scraper` 망
자체가 없어지고 `ai-scraper` 망으로 대체돼 `ai`만 붙어 있음). `kbo-scraper`에는
`/schedule-today`·`/schedule/{date}` 등 경기 일정 엔드포인트가 이미 있지만 BE가
못 부른다. BE의 자동화 파이프라인([S15P21A503-490](https://ssafy.atlassian.net/browse/S15P21A503-490)
"KBO 경기 일정 수집 잡", 매일 06시 실행 예정, `docs/result/backend/S15P21A503-488-kbo-game-table.md`
참고)이 `kbo_games` 테이블을 채우려면 유일한 경로인 `ai/server`를 거쳐야 한다.

## 현재 상태

- `kbo-scraper`(`schedule_server.py`)에 `GET /schedule/{target_date}`가 이미 있고,
  `(year, month)` 단위 인메모리 캐시(현재 TTL 120초)를 거쳐 응답한다.
- `ai/server`에는 이걸 감싸는 엔드포인트가 없다.
- 응답 필드는 한국어 상태값(`"예정"`/`"완료"`/`"취소"`)을 쓰는데, BE의
  `packages/shared/src/statuses.ts`에 이미 등록된 `KboGame.status`용 enum은
  `KBO_GAME_STATUSES = ["SCHEDULED", "FINISHED", "CANCELLED"]`(영문)이다.

## 무엇을 할 것인가

### 1. `ai/server`에 `GET /api/schedule` 신설

```
GET /api/schedule?date={YYYY-MM-DD}   # date 생략 시 오늘 날짜(KST)
```

응답 (200):
```json
{
  "date": "2026-09-11",
  "games": [
    {
      "away_team": "두산",
      "home_team": "키움",
      "starts_at": "2026-09-11T18:30:00+09:00",
      "status": "SCHEDULED",
      "away_score": null,
      "home_score": null
    }
  ]
}
```

- 새 라우터 `ai/server/src/kbo_ai_server/routers/schedule.py`, 새 모델
  `ai/server/src/kbo_ai_server/models/schedule.py` (기존 `pregame.py`와 같은 패턴).
- 내부적으로 `kbo-scraper`의 `GET /schedule/{date}`를 호출한다(이미 `settings.kbo_scraper_base_url`
  이 있음, `pregame.py`의 `_fetch_teamrank_data()`와 같은 방식).
- **상태값을 한국어→BE 영문 enum으로 변환해서 내려준다** (`"예정"→"SCHEDULED"`,
  `"완료"→"FINISHED"`, `"취소"→"CANCELLED"`). 팀 이름 정규화를 AI 쪽에서 이미
  전담하고 있는 것과 같은 이유 — BE가 별도 변환표를 두면 나중에 두 곳이
  어긋날 위험이 있다.
- **`date`+`time`을 합쳐 KST(+09:00) ISO 8601 타임스탬프(`starts_at`)로 만든다.**
  `time`이 없거나(`"-"` 등) 파싱 불가능하면 `starts_at`은 `null`로 정직하게
  비운다(지어내지 않음).
- 경기가 없는 날(휴식일)은 `games: []` — 에러 아님, kbo-scraper와 동일한 정상 응답.
- `stadium`/`note`/`time`(원본 문자열)은 BE가 요청한 값(양 팀·시작 시각·취소
  여부·점수)에 없으므로 응답에서 뺀다 — 필요해지면 그때 추가한다.
- kbo-scraper 연결 실패 시 `502`(팀 순위 조회와 동일한 정책, `_fetch_teamrank_data()` 참고).

### 2. 테스트

- `test_schedule_router.py` 신설: 상태값 매핑(예정/완료/취소 3종), `starts_at` 조합
  로직(정상/파싱 실패), 빈 배열(휴식일), kbo-scraper 실패 시 502.

## 검증

1. 단위 테스트로 상태값 매핑·타임스탬프 조합·에러 처리 확인.
2. 로컬에서 실제 `GET /api/schedule?date=2026-09-11` 호출해 kbo-scraper 응답과
   대조(팀명·점수·상태가 실제 경기와 일치하는지).
3. 오늘 날짜 기본값 동작 확인(`date` 파라미터 생략).

## 하지 않을 것

- `kbo-scraper`의 캐시 TTL 자체는 건드리지 않는다([S15P21A503-493](https://ssafy.atlassian.net/browse/S15P21A503-493)
  범위).
- `ai/server` 쪽에 별도 캐싱을 추가하지 않는다 — 이번 티켓 범위 밖([S15P21A503-489](https://ssafy.atlassian.net/browse/S15P21A503-489)와
  같은 패턴이 필요해지면 별도 티켓).
- 특정 팀 필터링, 페이지네이션 등 BE가 요청하지 않은 기능은 추가하지 않는다.

## 열린 질문 — BE와 확인 필요

- **상태값을 AI가 영문(`SCHEDULED`/`FINISHED`/`CANCELLED`)으로 변환해서 줄지,
  아니면 한국어 원본을 그대로 줄지.** [S15P21A503-488 결과 문서](../../result/backend/S15P21A503-488-kbo-game-table.md)에는
  "스크래퍼는 한글을 준다... 변환은 -490이 한다"고 적혀 있어, 원래는 BE가 직접
  변환할 계획이었다. 이 계획서는 팀명 정규화와 같은 이유로 **AI가 변환해서
  주는 쪽으로 잡았지만**, BE가 이미 -490 쪽에 변환 로직을 준비해뒀다면 중복이
  되므로 착수 전 BE에 확인이 필요하다.
