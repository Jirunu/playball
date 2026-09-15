# S15P21A503-611 — kbo-scraper 프리뷰·박스스코어 스크래핑의 Playwright 브라우저 재사용 (결과)

- **티켓**: [S15P21A503-611](https://ssafy.atlassian.net/browse/S15P21A503-611)
- **브랜치**: `chore/S15P21A503-611-pregame-preview-browser-reuse`
- **계획 문서**: [plan/ai/S15P21A503-611-pregame-preview-browser-reuse.md](../../plan/ai/S15P21A503-611-pregame-preview-browser-reuse.md)
- **결과**: `boxscore_service.py`에 프로세스 전역 Playwright 브라우저 싱글턴
  `_get_browser()`를 추가하고, `scrape_box_score()`와 `scrape_pregame_preview()`
  둘 다 요청마다 브라우저를 새로 띄우는 대신 이 싱글턴을 재사용하도록
  고쳤다. 실측으로 `/boxscore` 첫 호출 21.1초 → 두 번째 호출 4.9초로
  확인했다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-scraper/boxscore_service.py
  ├─ _browser_lock, _browser, _playwright  (신규 전역 변수)
  ├─ _get_browser()                        (신규 - schedule_server.py의
  │                                          _get_driver()와 같은 패턴)
  └─ scrape_box_score()                    with sync_playwright()... ->
                                            _get_browser().new_page()

ai/kbo-scraper/pregame_preview_service.py
  └─ scrape_pregame_preview()              boxscore_service._get_browser()를
                                            import해서 재사용
```

## 그다음 코드 — 왜 이렇게 했는가

`scrape_box_score()`와 `scrape_pregame_preview()` 둘 다 원래 함수 안에서
`with sync_playwright() as p: browser = p.chromium.launch(...); ...
browser.close()`로 매 호출마다 Chromium 프로세스를 새로 띄우고 종료했다.
같은 서버(`schedule_server.py`)의 Selenium 드라이버(`_get_driver()`)는
전역 싱글턴으로 한 번만 띄워 재사용하는 것과 대비됐고, 브라우저 프로세스
기동 자체가 무거운 작업(실측 확인 - 아래 검증 결과)이라 매 요청 반복하면
낭비였다.

`_get_browser()`를 `pregame_preview_service.py`가 아니라 `boxscore_service.py`
에 둔 이유: `pregame_preview_service.py`가 이미 `boxscore_service.py`에서
`GAME_CENTER_URL`/`build_game_id`/`TEAM_INFO`를 import해서 쓰고 있어 같은
방향(프리뷰 쪽이 박스스코어 쪽 유틸을 가져다 쓴다)으로 공유 헬퍼를 두는 게
기존 구조와 일관된다. 계획서 작성 중 `boxscore_service.py`도 완전히 같은
브라우저-재기동 패턴을 쓰고 있는 걸 확인해서 이번 티켓 범위에 함께
포함했다(사용자 확인).

`browser.close()`를 호출하지 않고 `page.close()`만 하는 이유: 브라우저
인스턴스 자체는 프로세스 생애주기 동안 계속 살아있어야 재사용이 가능하다 -
탭(`page`)만 요청마다 열고 닫는다. `_get_browser()`는 더블체크락(전역 변수를
락 없이 먼저 확인하고, `None`일 때만 락을 잡고 다시 확인)으로 초기화하는데,
`_get_driver()`가 하지 않는 이 패턴을 추가한 이유는 여러 요청이 동시에 첫
호출로 들어올 때 브라우저가 중복으로 여러 개 뜨는 걸 막기 위함이다 - 브라우저
"생성"만 락으로 보호하고, 생성된 뒤의 `new_page()`/스크래핑 자체는
직렬화하지 않는다(Playwright의 `Browser`가 여러 `Page`를 동시에 여는 것을
지원하므로).

## 검증 결과

kbo-scraper는 별도 테스트 스위트가 없어(확인함) 로컬 실측으로 검증했다 -
사용자의 `dev-all.sh`(포트 8020)는 건드리지 않고, 임시로 포트 8021에
`schedule_server.py`를 띄워 테스트한 뒤 종료했다.

- **`/boxscore`(2026-09-13 NC@두산) 연속 호출**: 1차 21.1초 → 2차 4.9초.
  두 응답 바이트가 완전히 동일(679바이트, `diff` 확인) - 브라우저 재사용
  후에도 파싱이 깨지지 않음을 확인.
- **`/pregame-preview`(2026-09-15 롯데@삼성) 연속 호출**: 1차 8.6초 → 2차
  8.4초로 큰 차이가 안 보였다 - 이 엔드포인트는 `page.wait_for_timeout()`
  누적 6초(2000+1000+1500+1500ms, 서브탭 클릭 대기용, 코드 자체 로직)가
  응답 시간을 지배해서 브라우저 기동 절감분(`/boxscore`에서 확인된
  약 16초)이 상대적으로 가려진 것으로 보인다 - 두 응답 바이트도 완전히
  동일(4292바이트)해서 재사용 후 데이터 정확성엔 문제없음을 확인했다.
- `python -m py_compile boxscore_service.py pregame_preview_service.py` -
  문법 오류 없음.

## 아직 안 끝난 것 / 남은 위험

- 완료 기준(`scrape_pregame_preview()`/`scrape_box_score()` 브라우저 재사용)은
  충족했다.
- 브라우저 프로세스가 좀비로 남지 않는지는 별도 정리 훅(`atexit`) 없이도
  프로세스 종료 시 OS가 자식 프로세스를 정리하는 것에 의존한다 - 장시간
  운영 중 비정상 종료(강제 kill 등) 시 좀비가 남을 가능성은 배제 못 했다
  (Selenium `_get_driver()`도 같은 방식이라 기존 관례와 일관되지만, 근본
  해결은 아님).
- 동시 요청이 실제로 몰릴 때(여러 `page`가 한 `browser`에서 동시에 열리는
  상황)의 부하 테스트는 하지 않았다 - 개발 서버 특성상 순차 호출만으로
  검증했다.
