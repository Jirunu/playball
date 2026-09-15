# S15P21A503-612 — kbo-scraper의 date.today() 타임존 미지정 사용을 KST 명시로 수정 (결과)

- **티켓**: [S15P21A503-612](https://ssafy.atlassian.net/browse/S15P21A503-612)
- **브랜치**: `bugfix/S15P21A503-612-kbo-scraper-kst-timezone-fix`
- **계획 문서**: [plan/ai/S15P21A503-612-kbo-scraper-kst-timezone-fix.md](../../plan/ai/S15P21A503-612-kbo-scraper-kst-timezone-fix.md)
- **결과**: `schedule_server.py`의 `date.today()` 5곳을
  `datetime.now(ZoneInfo("Asia/Seoul")).date()`로 바꿔 KST를 명시적으로
  지정했다. `requirements.txt`에 `tzdata`를 추가했다. S15P21A503-560이
  `ai/server`에 적용한 것과 동일한 패턴을 별도 서비스인 `kbo-scraper`에도
  적용한 것이다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-scraper/schedule_server.py
  ├─ import          date 제거(더는 직접 안 씀), zoneinfo.ZoneInfo 추가
  ├─ _KST            신규 상수 (ZoneInfo("Asia/Seoul"))
  ├─ get_today_schedule()    date.today() -> datetime.now(_KST).date()
  ├─ get_latest_result()     date.today() -> datetime.now(_KST).date()
  ├─ get_recent_schedule()   date.today() -> datetime.now(_KST).date()
  └─ get_recent_games()      date.today() -> datetime.now(_KST).date()
ai/kbo-scraper/requirements.txt
  └─ tzdata 추가
```

## 그다음 코드 — 왜 이렇게 했는가

S15P21A503-560에서 `ai/server`의 `pregame.py`/`schedule.py`는 이미
`date.today()`(시스템 타임존 의존)를 `datetime.now(ZoneInfo("Asia/Seoul")).date()`
로 고쳤다 - 컨테이너에 `TZ` 환경변수가 없으면 Docker 기본값인 UTC로 돌 수
있고, UTC는 KST보다 9시간 느려서 한국 시간 자정~오전 9시 사이엔
`date.today()`가 하루 전 날짜를 반환할 위험이 있기 때문이다.

같은 문제가 `ai/kbo-scraper/schedule_server.py`에는 적용되지 않고 남아있었다
- `ai/server`와 별도로 배포되는 독립 FastAPI 서비스라 -560 당시엔 손대지
않았던 것으로 보인다. 이 파일은 일정 조회(`/schedule-today`,
`/schedule-latest-result`, `/schedule`, `/recent-games`)의 "오늘" 기준점
역할을 하므로 같은 위험이 그대로 있었다.

`date` import를 제거한 이유: 5곳의 `date.today()`를 모두 `datetime.now(_KST).date()`
로 바꾸고 나니 `datetime.date` 클래스 자체를 직접 참조하는 곳이 남지
않았다(`datetime.strptime(...).date()`처럼 `datetime` 인스턴스의 메서드
호출만 남음) - 안 쓰는 import라 지웠다.

`tzdata`를 추가한 이유: -560과 동일 - `ZoneInfo("Asia/Seoul")`은 OS의 IANA
타임존 DB를 찾는데, 최소 Linux 이미지나 Windows는 이게 없을 수 있다.
`kbo-scraper`는 `ai/server`와 별도 `requirements.txt`를 쓰는 독립
서비스라(`pyproject.toml` 공유 안 함) 여기에도 따로 추가해야 했다.

## 검증 결과

`kbo-scraper`는 별도 테스트 스위트가 없어(확인함) 로컬 실측으로 검증했다 -
사용자의 `dev-all.sh`(포트 8020)는 건드리지 않고, 임시로 포트 8022에
`schedule_server.py`를 띄워 테스트한 뒤 종료했다.

- `python -m py_compile schedule_server.py` - 문법 오류 없음.
- `ZoneInfo("Asia/Seoul")`이 로컬 환경(Windows)에서 `tzdata` 설치 상태로
  정상 로드됨을 확인(-560 작업 때 이미 전역 설치돼 있었음).
- 네 엔드포인트 모두 실제 호출로 확인: `/schedule-today`, `/schedule?days=1`
  - 오늘(2026-09-15, KST) 날짜로 정확히 응답. `/schedule-latest-result` -
  가장 최근 완료 경기(2026-09-13)를 정확히 찾음. `/recent-games?team=두산`
  - 최근 완료 경기 3개를 날짜 역순으로 정확히 반환.

## 아직 안 끝난 것 / 남은 위험

- 완료 기준(5곳 모두 KST 명시)은 충족했다.
- **로컬 환경의 시스템 시계 자체가 이미 KST라서, "UTC로 도는 컨테이너에서
  자정 근처에 하루 어긋나던 문제가 실제로 고쳐졌는지"는 이 환경에서 직접
  재현·비교할 수 없었다** - -560 때와 같은 한계. 로직상 `ZoneInfo("Asia/Seoul")`
  로 고정했으니 시스템 타임존과 무관하게 항상 KST로 계산되는 것은 코드
  검토로 확실하다.
- `ai` 컨테이너에 `TZ` 환경변수를 추가하는 인프라 보강은 하지 않았다(계획서
  "하지 않을 것" 참고, -560과 동일한 판단).
