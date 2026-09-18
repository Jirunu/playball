# S15P21A503-770 — 사전요약 라인업/키플레이어/선발분석이 Playwright 스레드 충돌로 항상 정보 없음으로 뜨는 문제 수정 (계획)

- **티켓**: [S15P21A503-770](https://ssafy.atlassian.net/browse/S15P21A503-770)
- **제목**: [AI] 사전요약 라인업/키플레이어/선발분석이 Playwright 스레드 충돌로 항상 정보 없음으로 뜨는 문제 수정
- **브랜치**: `bugfix/S15P21A503-770-pregame-preview-thread-crash`
- **담당**: 박진우
- **상위 에픽**: 없음 (동일 파트 최근 버그 티켓들 -670/-720도 에픽 미지정 — 선례를 따름)
- **완료 기준**: `/pregame-preview` 호출이 스레드에 관계없이 안정적으로 성공한다. 실제 경기(키움 vs 두산)로
  라인업·키플레이어·선발분석·팀 기록이 정상적으로 채워지는지 확인한다.

## 왜 이 작업이 필요한가

`pregame.html`(사전 요약 개발용 대시보드)에서 팀 평균자책점·타율·득실점, 최근 라인업, 키플레이어,
선발투수 전력분석이 항상 "정보 없음"/"-"로 뜬다는 리포트로 시작. 재현해보니 `ai/server`의
`/api/pregame` 자체는 정상 응답하지만(팀 순위·최근5경기·상대전적·뉴스요약은 채워짐), 이 네
항목만 전부 `null`이었다.

원인을 추적한 결과 `kbo-scraper`(8020)의 `/pregame-preview`가 아예 502를 내고 있었다:

```
$ curl "localhost:8020/pregame-preview?game_date=2026-09-18&away_team=키움&home_team=두산"
{"detail":"사전 요약 라인업/키플레이어 조회 실패: cannot switch to a different thread (which happens to have exited)"}
```

`ai/server`의 `pregame.py`(`_fetch_pregame_preview()`)는 이 kbo-scraper 호출을 `httpx.HTTPError`로
잡아서 조용히 전부 `None`으로 폴백하도록 설계돼 있어서(선발투수 정보와 같은 "부가 정보" 취급,
S15P21A503-607 참고) 화면에는 에러 없이 그냥 빈 값으로만 보였다 — 이 폴백 자체는 의도된 설계라
바꾸지 않는다. 문제는 kbo-scraper 쪽에서 매번 실패하고 있다는 것.

**근본 원인**: `boxscore_service.py`의 `_get_browser()`가 Playwright 브라우저를 **모듈 전역
싱글턴**으로, 최초 호출한 스레드에서 lazy 초기화한다(`_browser_lock`으로 가드). `/boxscore`·
`/pregame-preview` 둘 다 FastAPI의 sync `def` 라우트라서 매 요청이 anyio 스레드풀의 워커
스레드에서 실행되는데, **Playwright sync API는 자신을 시작(`sync_playwright().start()`)한 그
OS 스레드에만 묶여 있다.** anyio 스레드풀은 유휴 워커를 주기적으로 정리하는데, 브라우저를 최초로
띄운 스레드가 그 사이 정리되고 나면 이후 어느 스레드에서 호출하든 정확히 이 에러
("cannot switch to a different thread (which happens to have exited)")로 깨진다. 타이밍에
좌우되는 문제라 상시 재현되지 않고 간헐적이다.

`/boxscore`도 같은 `_get_browser()` 싱글턴을 쓰므로 이론상 같은 문제를 안고 있다 — 지금까지
현상으로 드러나지 않은 건 우연히 같은 스레드가 재사용됐을 뿐일 가능성이 높다.

## 현재 상태

- `_get_browser()`(`boxscore_service.py:28-40`)가 브라우저·Playwright 인스턴스를 전역
  변수 2개(`_browser`, `_playwright`)로 관리, `threading.Lock`으로 최초 생성만 보호한다 —
  "어느 스레드에서 쓰는지"는 전혀 통제하지 않는다.
- 호출부 2곳 전부 sync 라우트에서 직접 호출:
  - `schedule_server.py:200-207` `/boxscore` → `scrape_box_score()` (`boxscore_service.py`)
  - `schedule_server.py:210-217` `/pregame-preview` → `scrape_pregame_preview()`
    (`pregame_preview_service.py`, 내부에서 `boxscore_service._get_browser()`를 그대로 재사용)
- 이 둘 외에 `_get_browser()`를 부르는 곳은 없음(확인함, grep 결과 위 2곳뿐).
- `schedule_server.py`에는 같은 종류의 전역 싱글턴 패턴이 하나 더 있다 — Selenium
  `_get_driver()`(S15P21A503-611, 일정 크롤링용). Selenium WebDriver는 스레드에 묶이지 않는
  HTTP 클라이언트라 이 버그의 영향을 받지 않는다 — **이번 수정 범위에 포함하지 않는다.**

## 무엇을 할 것인가

**핵심 아이디어**: Playwright를 쓰는 모든 호출을 전용 단일 워커 스레드 하나로 고정한다. 그
스레드는 프로세스 생존 기간 내내 유지되는 `ThreadPoolExecutor(max_workers=1)`이 소유하므로,
anyio 스레드풀이 무엇을 하든 브라우저는 항상 자신을 시작한 바로 그 스레드에서만 호출된다.

1. **`ai/kbo-scraper/boxscore_service.py`**
   - `concurrent.futures.ThreadPoolExecutor` import 추가.
   - `_browser`/`_playwright`/`_browser_lock` 옆에 모듈 전역
     `scrape_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="playwright-scraper")`
     추가. `_get_browser()` 자체는 그대로 둔다(무엇이 문제인지는 "어느 스레드에서 부르는가"이지
     함수 내부 로직이 아니므로).

2. **`ai/kbo-scraper/schedule_server.py`**
   - `/boxscore`(200-207행), `/pregame-preview`(210-217행) 두 라우트에서 `scrape_box_score(...)`/
     `scrape_pregame_preview(...)`를 직접 부르는 대신
     `boxscore_service.scrape_executor.submit(scrape_box_score, ...).result()` 형태로 그
     전용 스레드에 제출하고 결과를 기다리도록 바꾼다. 기존 `try/except Exception` → 502 처리는
     그대로 유지(퓨처의 `.result()`가 워커 스레드에서 난 예외를 그대로 다시 던져준다).

이 변경으로 두 라우트의 Playwright 호출이 항상 같은 스레드에서 실행되고, 그 스레드가 도중에
정리될 일이 없어져(anyio 스레드풀 소속이 아니므로) "cannot switch to a different thread" 자체가
구조적으로 재발할 수 없게 된다. 부수 효과로, 지금까지 잠재해 있던 "여러 요청이 동시에 같은
브라우저 객체를 서로 다른 스레드에서 건드리는" 경합도 함께 없어진다(한 워커가 순차 처리).

## 검증

| 단계 | 확인 방법 |
|---|---|
| kbo-scraper 재시작 후 `/pregame-preview` 정상 응답 | `curl "localhost:8020/pregame-preview?game_date=<오늘>&away_team=키움&home_team=두산"` → 200 + 라인업/키플레이어/팀기록/선발분석 채워짐 |
| `/boxscore` 회귀 없음 | 기존에 정상이던 완료 경기로 동일 curl 호출 → 기존과 동일한 응답 유지 |
| `ai/server`까지 이어서 정상화 | `curl "localhost:8000/api/pregame?team_a=키움&team_b=두산"` → `recent_lineup_*`/`key_players_*`/`team_record_*`/`starter_analysis_*`가 더 이상 `null`이 아님 |
| `pregame.html` 실제 화면 확인 | 브라우저로 `http://localhost:8000/pregame.html` 열어 키움 vs 두산 선택, 해당 섹션들이 채워지는지 육안 확인 |

`kbo-scraper`는 테스트 하니스·lint 설정이 없는 프로토타입이라(기존에 확인된 사실) 자동화된
테스트/lint/typecheck 실행 대상이 아니다 — 위 수동 검증으로 대체한다.

## 하지 않을 것

- Selenium `_get_driver()`(S15P21A503-611) 쪽은 이 버그와 무관하므로 건드리지 않는다.
- Playwright를 async API로 전환하는 더 큰 리팩터링은 하지 않는다 — 이번 버그의 최소 수정 범위를
  벗어난다.
- 브라우저 인스턴스를 요청마다 새로 띄우는 방식으로 바꾸지 않는다 — 기존 설계(무거운 기동 비용을
  피하기 위한 재사용)를 유지하면서 "어느 스레드에서 재사용하는가"만 고친다.

## 열린 질문

없음.
