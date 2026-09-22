# S15P21A503-770 — 사전요약 라인업/키플레이어/선발분석이 Playwright 스레드 충돌로 항상 정보 없음으로 뜨는 문제 수정 (결과)

- **티켓**: [S15P21A503-770](https://ssafy.atlassian.net/browse/S15P21A503-770)
- **브랜치**: `bugfix/S15P21A503-770-pregame-preview-thread-crash`
- **계획 문서**: [plan/ai/S15P21A503-770-pregame-preview-thread-crash.md](../../plan/ai/S15P21A503-770-pregame-preview-thread-crash.md)
- **결과**: `kbo-scraper`가 Playwright 브라우저를 쓰는 두 엔드포인트(`/boxscore`,
  `/pregame-preview`)의 실제 호출을 전용 단일 스레드로 고정해서, 브라우저를 시작한
  스레드가 anyio 스레드풀 회전으로 사라져 버리는 문제를 구조적으로 없앴다.

## §0 개념 정리

- **Playwright sync API 스레드 고정**: Playwright의 동기(sync) API는 내부적으로
  greenlet 기반 드라이버 연결을 쓰는데, 이 연결은 `sync_playwright().start()`를 호출한
  바로 그 OS 스레드에서만 이어서 쓸 수 있다. 다른 스레드에서 같은 브라우저 객체를 쓰려고
  하면 `cannot switch to a different thread`류 에러가 난다.
- **anyio 스레드풀**: FastAPI/Starlette가 `def`(비동기가 아닌) 라우트를 실행할 때 쓰는
  워커 스레드 풀. 요청마다 어느 워커가 뽑히는지 보장이 없고, 유휴 워커는 주기적으로
  정리(exit)된다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-scraper/boxscore_service.py
  └─ scrape_executor  (신규)  ThreadPoolExecutor(max_workers=1) - Playwright 전용 단일 워커
     (_get_browser()는 그대로, "누가 부르는가"만 바뀜)

ai/kbo-scraper/schedule_server.py
  ├─ GET /boxscore          scrape_box_score(...) 직접 호출
  │                         -> scrape_executor.submit(scrape_box_score, ...).result()
  └─ GET /pregame-preview   scrape_pregame_preview(...) 직접 호출
                            -> scrape_executor.submit(scrape_pregame_preview, ...).result()
```

## 그다음 코드 — 왜 이렇게 했는가

리포트된 증상: `pregame.html`에서 팀 평균자책점·타율·득실점, 양 팀 최근 라인업·키플레이어·
선발투수 전력분석이 항상 "정보 없음"/"-"로 표시됨.

재현·추적 순서:
1. `ai/server`의 `/api/pregame`을 직접 호출 — 팀 순위·최근5경기·상대전적·뉴스요약은
   정상, 위 6개 항목만 전부 `null`.
2. 이 6개 항목의 출처인 `kbo-scraper`의 `/pregame-preview`를 직접 호출 —
   `{"detail":"사전 요약 라인업/키플레이어 조회 실패: cannot switch to a different
   thread (which happens to have exited)"}` 502 확인.
3. `ai/server`의 `pregame.py`(`_fetch_pregame_preview()`)는 이 실패를 `httpx.HTTPError`로
   잡아 조용히 `None`으로 폴백하도록 이미 설계돼 있음(선발투수 정보처럼 "있으면 좋은"
   부가 정보 취급, S15P21A503-607) — 이 폴백 자체는 의도된 동작이라 그대로 뒀다. 문제는
   kbo-scraper 쪽에서 매번 실패하고 있었다는 것.
4. 원인은 `boxscore_service.py`의 `_get_browser()` — Playwright 브라우저를 모듈 전역
   싱글턴으로 최초 호출한 스레드에 lazy 초기화하는데, `/boxscore`·`/pregame-preview` 둘
   다 sync 라우트라 anyio 스레드풀의 아무 워커에서나 실행된다. 브라우저를 최초로 띄운
   워커가 나중에 정리(exit)되고 나면, 그 이후 어느 스레드가 호출하든 위 에러로 깨진다 -
   타이밍에 좌우돼 간헐적으로만 재현된다.

가장 근본적인 해결은 **Playwright를 쓰는 모든 실제 호출이 항상 같은 스레드에서만
일어나도록 강제하는 것**이다. `boxscore_service.py`에 `ThreadPoolExecutor(max_workers=1)`
(`scrape_executor`)을 하나 두고, `schedule_server.py`의 두 라우트가 `scrape_box_score`/
`scrape_pregame_preview`를 직접 부르는 대신 이 executor에 제출해서 결과를 기다리도록
바꿨다. 이 전용 워커 스레드는 anyio 풀 소속이 아니라 프로세스가 살아있는 동안 절대
정리되지 않으므로, `_get_browser()`가 최초로 브라우저를 띄운 스레드가 사라지는 일
자체가 없어진다.

`_get_browser()` 함수 자체(전역 싱글턴 + 락으로 최초 생성 보호)는 바꾸지 않았다 - 무거운
브라우저 기동 비용을 재사용으로 피한다는 기존 설계는 그대로 유효하고, 문제는 "누가
부르는가"였지 함수 내부 로직이 아니었다.

같은 패턴을 쓰는 Selenium `_get_driver()`(S15P21A503-611, 일정 크롤링용)는 건드리지
않았다 - Selenium WebDriver는 스레드에 묶이지 않는 HTTP 클라이언트라 이 버그의 영향을
받지 않는다.

## 검증 결과

kbo-scraper는 테스트 하니스·lint 설정이 없는 프로토타입이라(기존에 확인된 사실) 자동화된
테스트/lint/typecheck는 실행 대상이 아니다. 로컬에서 실제 서버를 재기동해 수동 검증했다:

- `python -m py_compile boxscore_service.py schedule_server.py pregame_preview_service.py`
  — 문법 오류 없음.
- 로컬 kbo-scraper(8020) 프로세스를 재기동(수정 전 코드로 떠 있던 프로세스 종료 후
  새 코드로 재기동)한 뒤:
  - **수정 전(재현)**: `curl "localhost:8020/pregame-preview?game_date=2026-09-18&
    away_team=키움&home_team=두산"` → 502 `cannot switch to a different thread`.
  - **수정 후**: 동일 호출 → 200, `recentLineupAway/Home`·`keyPlayersAway/Home`·
    `teamRecordAway/Home`·`starterAway/Home` 전부 정상 데이터로 채워짐 확인.
  - **`/boxscore` 회귀 확인**: 완료 경기(2026-09-17 키움 vs KIA)로 `curl
    "localhost:8020/boxscore?..."` → 200, 결승타·2루타·병살타 등 기존과 동일한 형태로
    정상 응답.
- `ai/server`(8000)의 `/api/pregame?team_a=키움&team_b=두산`까지 이어서 확인 —
  `recent_lineup_a/b`·`key_players_a/b`·`team_record_a/b`·`starter_analysis_a/b`가
  더 이상 `null`이 아니라 실제 데이터로 채워짐(브라우저에서 `pregame.html`을 직접 여는
  대신, 화면이 그리는 것과 동일한 API 응답으로 확인 — 사용자가 원본 리포트에서 본 화면과
  같은 데이터 소스).

## 아직 안 끝난 것 / 남은 위험

- **다른 팀 조합·다른 경기로는 검증하지 않았다** — 키움 vs 두산 1경기, 완료 경기(키움 vs
  KIA) 1건으로만 확인했다. `docs/pregame-preview-data-source.md`가 이미 기록한 기존
  리스크(비공식 API 의존, 선수 카드 마크업 하드코딩)는 이번 수정과 무관하게 그대로 남아
  있다.
- **동시 요청 시 처리량 저하** — `/boxscore`·`/pregame-preview` 요청이 이제 전용 워커
  하나로 직렬화된다(계획서에서 이미 언급한 트레이드오프). 개발/데모 규모 트래픽에서는
  문제가 안 될 것으로 판단했지만, 실측 부하 테스트는 하지 않았다.
- EC2 배포본에는 반영 안 됨 — 로컬 코드만 수정했고, 배포·재기동은 별도.
