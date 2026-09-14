# S15P21A503-560 — date.today() 타임존 미지정 사용을 KST 명시로 수정 (결과)

- **티켓**: [S15P21A503-560](https://ssafy.atlassian.net/browse/S15P21A503-560)
- **브랜치**: `feature/S15P21A503-550-schedule-stadium-name` (이어서 작업)
- **계획 문서**: [plan/ai/S15P21A503-560-kst-timezone-fix.md](../../plan/ai/S15P21A503-560-kst-timezone-fix.md)
- **결과**: `pregame.py`·`schedule.py`의 `date.today()`를 `datetime.now(ZoneInfo(
  "Asia/Seoul")).date()`로 바꿔 KST를 명시적으로 지정했다. `ruff` DTZ011 경고가
  사라졌다.

## 구조 — 무엇이 바뀌었는지

```
ai/server/src/kbo_ai_server/routers/pregame.py
  └─ import         date -> datetime, zoneinfo.ZoneInfo 추가
  └─ _KST           신규 상수 (ZoneInfo("Asia/Seoul"))
  └─ _fetch_starters()  date.today() -> datetime.now(_KST).date()
ai/server/src/kbo_ai_server/routers/schedule.py
  └─ import         datetime, zoneinfo.ZoneInfo 추가 (date_cls는 fromisoformat용으로 유지)
  └─ _KST           신규 상수
  └─ get_schedule()  date_cls.today() -> datetime.now(_KST).date()
ai/server/tests/test_schedule_router.py
  └─ test_schedule_defaults_to_today_when_date_omitted  기대값도 _KST 기준으로 계산하도록 수정
ai/server/pyproject.toml
  └─ tzdata 의존성 추가
```

## 왜 이렇게 했는가

`A503-ai-ci`가 `ruff`의 `DTZ011` 규칙("date.today() 타임존 미지정 사용")에
걸려 실패했다. `date.today()`는 서버/컨테이너의 시스템 시계 타임존에 의존하는데,
`ai` 컨테이너에는 `TZ` 환경변수가 설정돼 있지 않다(compose·Dockerfile 확인) —
EC2 호스트 자체는 `timedatectl`로 KST 확인됐지만, Docker 컨테이너는 호스트
타임존을 자동으로 물려받지 않고 기본값(UTC)으로 도는 경우가 흔하다. UTC는
KST보다 9시간 느려서, 한국 시간 자정~오전 9시 사이에 `date.today()`를 부르면
**하루 전 날짜**가 나올 수 있다 — `/api/schedule`(날짜 생략 시 "오늘")과
`/api/pregame`의 선발투수 조회(오늘 경기 찾기) 둘 다 이 창구로 잘못된 날짜를
쓸 위험이 있었다.

**`tzdata` 의존성을 추가한 이유**: `zoneinfo.ZoneInfo("Asia/Seoul")`은 OS의
IANA 타임존 DB를 찾는데, Windows는 이게 아예 없고 최소(slim) Linux 이미지도
없을 수 있다. 실제로 이 수정을 로컬(Windows)에서 테스트하다가
`ZoneInfoNotFoundError`가 재현됐다 — `tzdata`는 같은 정보를 담은 순수 파이썬
패키지라 설치만 하면 OS와 무관하게 항상 동작한다(Python 공식 문서가 권장하는
방식).

**테스트도 같이 고친 이유**: 기존 테스트가 기대값을 `date_cls.today()`(시스템
타임존 의존)로 구하고 있었는데, 앱이 이제 KST로 고정됐으니 테스트도 같은
기준으로 맞추지 않으면 테스트 자체가 CI 러너의 타임존에 따라 흔들릴 수 있었다
(같은 종류의 버그가 테스트 코드에도 있었던 셈).

## 검증 결과

- `uv run ruff check .` — **All checks passed!** (DTZ011 포함 전체 통과)
- `uv run pytest -q`(전체 스위트) — **78 passed, 1 known-flaky**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`,
  실제 LLM 호출 테스트, 이번 변경과 무관).
- **실측 검증**: 로컬 `ai/server` 재기동 후 `GET /api/schedule`(날짜 생략)
  실제 호출 — 응답의 `date`가 실제 오늘 날짜(2026-09-14, KST 기준)와 정확히
  일치함을 확인.

## 아직 안 끝난 것 / 남은 위험

- **자정~오전 9시(UTC 기준 전날) 구간에서의 실제 동작은 그 시간대에
  재실측하지 못했다** — 로직상 확실히 KST로 고정되지만, 실제 그 시간대에
  호출해서 이전엔 하루 어긋났다가 지금은 맞는지 직접 비교 검증은 안 했다.
- `ai` 컨테이너에 `TZ` 환경변수를 추가하는 인프라 차원의 보강은 하지 않았다
  (계획서 "하지 않을 것" 참고) — 애플리케이션 코드에서 명시적으로 지정하는
  것으로 충분하다고 판단했지만, 다른 곳에서 타임존 관련 코드가 추가될 때마다
  같은 패턴(`ZoneInfo("Asia/Seoul")` 명시)을 반복해야 한다.
