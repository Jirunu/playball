# S15P21A503-611 — kbo-scraper 프리뷰 스크래핑의 Playwright 브라우저 재사용 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-611](https://ssafy.atlassian.net/browse/S15P21A503-611) |
| 제목 | [AI] kbo-scraper 프리뷰·박스스코어 스크래핑이 Playwright 브라우저를 요청마다 새로 띄우는 문제 개선 |
| 브랜치 | `chore/S15P21A503-611-pregame-preview-browser-reuse` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | `scrape_pregame_preview()`와 `scrape_box_score()` 둘 다 브라우저 인스턴스를 요청마다 새로 띄우지 않고, `schedule_server.py`의 Selenium 드라이버(`_get_driver()`)처럼 프로세스 전역으로 재사용한다. |

## 왜 이 작업이 필요한가

kbo-scraper 효율성 점검(S15P21A503-607) 중 발견: `pregame_preview_service.py`의
`scrape_pregame_preview()`가 요청마다 `sync_playwright()` 컨텍스트를 열고
`p.chromium.launch(headless=True)`로 새 Chromium 프로세스를 띄운 뒤, 응답을
가로챈 다음 `browser.close()`로 종료한다. 브라우저 프로세스 기동은 무거운
작업(수백 ms~초 단위)인데, 같은 서버의 Selenium 드라이버(`_get_driver()`,
`schedule_server.py`)는 전역 싱글턴으로 한 번 띄운 뒤 계속 재사용하는 것과
대비된다. `/pregame-preview`를 호출할 때마다 이 기동 비용이 매번 들어가
불필요한 지연·리소스 낭비로 이어진다.

**계획서 작성 중 `boxscore_service.py`의 `scrape_box_score()`도 완전히 같은
패턴(`with sync_playwright() as p: ... browser.close()`)을 쓰고 있음을
확인했다** - `/boxscore`, `/recap`(내부적으로 박스스코어를 다시 스크래핑하는
경로가 있다면)도 같은 낭비가 있어 이번 티켓 범위에 함께 포함한다(사용자
확인 완료).

## 현재 상태

- `scrape_pregame_preview()`(`pregame_preview_service.py` 239행~)와
  `scrape_box_score()`(`boxscore_service.py` 155행~) 둘 다 함수 내부에서
  `with sync_playwright() as p:` 블록으로 매번 브라우저를 열고 닫는다.
- `_get_driver()`(Selenium, `schedule_server.py` 52행~) 같은 재사용 가능한
  전역 인스턴스 패턴이 두 파일 어디에도 없다.
- `pregame_preview_service.py`는 이미 `boxscore_service.py`에서
  `GAME_CENTER_URL`/`build_game_id`/`TEAM_INFO`를 import해서 쓰고 있다 -
  같은 방향으로 공유 헬퍼를 두는 게 기존 구조와 맞는다.

## 무엇을 할 것인가

1. `boxscore_service.py`에 모듈 레벨 Playwright 인스턴스를 유지하는
   `_get_browser()` 헬퍼를 추가한다 - `schedule_server.py`의 `_get_driver()`와
   같은 패턴(전역 변수 + `threading.Lock`으로 동시 초기화 방지).
   - `sync_playwright().start()`로 Playwright 컨텍스트 자체를 프로세스
     생애주기 동안 유지하고, `browser = playwright.chromium.launch(headless=True)`도
     한 번만 만들어 재사용한다.
2. `scrape_box_score()`와 `scrape_pregame_preview()`(`pregame_preview_service.py`에서
   `boxscore_service`의 `_get_browser()`를 import해서 사용) 둘 다 매 호출마다
   브라우저를 새로 만들지 않고 `_get_browser()`가 반환한 인스턴스에서
   `browser.new_page()`로 새 탭만 열고, 끝나면 `page.close()`로 탭만
   닫는다(`browser.close()` 호출 안 함).
3. 동시 요청 시 같은 브라우저 인스턴스에서 여러 페이지를 동시에 열 수
   있는지 확인한다 - Playwright의 `Browser` 객체는 여러 `Page`를 동시에
   여는 것을 지원하므로(공식 문서 기준) `_driver_lock`처럼 전체 스크래핑을
   직렬화할 필요는 없고, 브라우저 인스턴스 "생성" 자체만 락으로 보호하면
   된다 - `_get_driver()`가 스크래핑 전체를 락으로 감싸는 것(`_scrape_month()`
   안에서 `with _driver_lock:`)과는 다른 지점.

## 검증

1. `kbo-scraper`는 별도 테스트 스위트가 없다(확인함) - 로컬에서
   `schedule_server.py`를 재기동해 `/pregame-preview`와 `/boxscore`를
   각각 연속으로 여러 번 호출해서, 매번 정상 응답이 오는지(브라우저 재사용
   후에도 응답 파싱이 깨지지 않는지) 확인한다.
2. 브라우저 프로세스가 요청마다 새로 뜨지 않는지 확인한다 - 연속 호출 시
   두 번째 호출부터 응답 시간이 눈에 띄게 줄어드는지(첫 브라우저 기동
   비용이 없어짐) 비교한다.
3. 프로세스 종료 시 브라우저가 좀비 프로세스로 남지 않는지 확인한다
   (필요하면 `atexit` 정리 훅 고려 - 아래 "무엇을 할 것인가"에서 다루지
   않았다면 구현 중 재검토).

## 하지 않을 것

- 여러 브라우저 컨텍스트(시크릿 모드 격리 등)를 도입하지 않는다 - 지금
  스크래핑은 쿠키·세션에 의존하지 않아 페이지 재사용만으로 충분하다.

## 열린 질문

없음.

## 열린 질문

없음.
