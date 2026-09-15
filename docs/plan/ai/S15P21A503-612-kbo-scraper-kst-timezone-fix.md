# S15P21A503-612 — kbo-scraper의 date.today() 타임존 미지정 사용을 KST 명시로 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-612](https://ssafy.atlassian.net/browse/S15P21A503-612) |
| 제목 | [AI] kbo-scraper의 date.today() 타임존 미지정 사용을 KST 명시로 수정 |
| 브랜치 | `bugfix/S15P21A503-612-kbo-scraper-kst-timezone-fix` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | `schedule_server.py`의 `date.today()` 호출 5곳 모두 KST를 명시적으로 지정한다(-560과 동일한 패턴). |

## 왜 이 작업이 필요한가

S15P21A503-560에서 `ai/server`의 `pregame.py`/`schedule.py`는 `date.today()`
(시스템 타임존 의존)를 `datetime.now(ZoneInfo("Asia/Seoul")).date()`로 이미
고쳤다 - 컨테이너에 `TZ` 환경변수가 없으면 UTC로 돌아서, 한국 시간
자정~오전 9시 사이엔 `date.today()`가 하루 전 날짜를 반환할 위험이 있기
때문이다.

같은 문제가 `ai/kbo-scraper/schedule_server.py`에는 적용되지 않고 남아있었다
- S15P21A503-607(kbo-scraper 효율성 점검) 중 재확인됨. 이 파일은 일정
조회(`/schedule-today`, `/schedule-latest-result`, `/schedule`,
`/recent-games`)의 "오늘" 기준점 역할을 하므로, 자정 근처에 하루 어긋난
날짜로 조회하면 당일 경기 목록이나 최근 경기 결과가 실제와 다르게 나올 수
있다.

## 현재 상태

`schedule_server.py`에서 `date.today()`를 타임존 지정 없이 쓰는 곳 5군데:

- `get_today_schedule()` (173, 174행) - 당일 경기 목록
- `get_latest_result()` (182행) - 직전 경기 결과 탐색 시작점
- `get_recent_schedule()` (260행) - 최근 N일 일정
- `get_recent_games()` (279행) - 팀별 최근 완료 경기 탐색 시작점

## 무엇을 할 것인가

1. 파일 상단에 `from zoneinfo import ZoneInfo`를 추가하고, 모듈 레벨 상수
   `_KST = ZoneInfo("Asia/Seoul")`를 둔다(-560과 동일한 패턴).
2. 위 5곳의 `date.today()`를 `datetime.now(_KST).date()`로 바꾼다
   (`datetime`은 이미 이 파일에서 import돼 있음).
3. `requirements.txt`에 `tzdata`를 추가한다 - Windows나 최소 Linux 이미지는
   IANA 타임존 DB가 없어 `ZoneInfo("Asia/Seoul")`가 `ZoneInfoNotFoundError`를
   던질 수 있다(-560에서 로컬 Windows 환경에 실제 재현됨). `ai/server`는
   `pyproject.toml`에 이미 추가돼 있으나, `kbo-scraper`는 별도
   `requirements.txt`를 쓰는 독립 서비스라 여기에도 따로 추가해야 한다.

## 검증

1. `kbo-scraper`는 별도 테스트 스위트가 없다(확인함) - 로컬에서
   `schedule_server.py`를 재기동해 `/schedule-today`, `/schedule`,
   `/recent-games`를 실제 호출해서 정상 응답(오늘 날짜가 KST 기준으로
   정확한지)을 확인한다.
2. `pip install -r requirements.txt` 후 `ZoneInfoNotFoundError` 없이
   `ZoneInfo("Asia/Seoul")`가 로드되는지 확인한다(로컬 Windows 환경 특성상
   중요).

## 하지 않을 것

- `pregame_preview_service.py`/`boxscore_service.py`/`kbo_teamrank.py` 등
  다른 kbo-scraper 파일은 `date.today()`를 쓰지 않는다(확인함) - 범위 밖.
- `ai` 컨테이너에 `TZ` 환경변수를 추가하는 인프라 변경은 하지 않는다(-560과
  같은 이유 - 애플리케이션 코드에서 명시적으로 지정하는 쪽이 더 안전).

## 열린 질문

없음.
