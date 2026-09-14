# S15P21A503-560 — date.today() 타임존 미지정 사용을 KST 명시로 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-560](https://ssafy.atlassian.net/browse/S15P21A503-560) |
| 제목 | [AI] date.today() 타임존 미지정 사용을 KST 명시로 수정 |
| 브랜치 | `feature/S15P21A503-550-schedule-stadium-name` (이어서 작업, 파일이 -550과 겹치지 않는 부분이라 커밋은 따로 함) |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | `pregame.py`·`schedule.py` 두 곳 모두 KST를 명시적으로 지정해서 컨테이너 시스템 타임존과 무관하게 항상 정확한 한국 날짜를 계산한다. ruff DTZ011 경고가 사라진다. |

## 왜 이 작업이 필요한가

`A503-ai-ci` 빌드가 `ruff`의 `DTZ011`("date.today() 타임존 미지정 사용") 규칙에
걸려 실패했다 — `pregame.py`의 `_fetch_starters()`, `schedule.py`의
`get_schedule()` 둘 다 `date.today()`를 타임존 지정 없이 쓰고 있었다.

`date.today()`는 **컨테이너/서버의 시스템 시계 타임존**을 기준으로 "오늘"을
계산한다. EC2 호스트는 `timedatectl` 실측 결과 `Asia/Seoul(KST)`로 맞춰져
있지만, `ai` 컨테이너에는 `TZ` 환경변수가 없어(compose·Dockerfile 어디에도
설정 안 됨) Docker 기본값인 UTC로 돌 가능성이 높다. UTC는 KST보다 9시간
느리므로, 한국 시간 자정~오전 9시 사이엔 `date.today()`가 **하루 전 날짜**를
반환해 `/api/schedule`(날짜 생략 시 "오늘"로 처리)과 `/api/pregame`의 선발투수
조회(오늘 경기를 찾는 로직)가 잘못된 날짜로 조회할 위험이 있다.

## 현재 상태

- `ai/server/src/kbo_ai_server/routers/pregame.py`: `_fetch_starters()`가
  `date.today().isoformat()`로 오늘 날짜를 구해 Naver Sports 일정 조회에 씀.
- `ai/server/src/kbo_ai_server/routers/schedule.py`: `get_schedule()`이 `date`
  파라미터 생략 시 `date_cls.today().isoformat()`로 기본값을 구함.

## 무엇을 할 것인가

1. 두 파일 모두 `datetime.now(ZoneInfo("Asia/Seoul")).date()`로 바꿔 KST를
   명시적으로 지정한다. 모듈 레벨 상수 `_KST = ZoneInfo("Asia/Seoul")`를 각
   파일에 둔다.
2. `pyproject.toml`에 `tzdata` 의존성을 추가한다 — Windows나 최소(slim) Linux
   이미지는 OS에 IANA 타임존 DB가 없어 `zoneinfo.ZoneInfo("Asia/Seoul")`가
   `ZoneInfoNotFoundError`를 던질 수 있다(실제로 이 세션의 로컬 Windows
   환경에서 재현됨). `tzdata`는 순수 파이썬 패키지라 OS와 무관하게 항상
   동작한다 — Python 공식 문서가 권장하는 방식.
3. `schedule.py`의 `date_cls`(= `datetime.date`)는 `fromisoformat()` 검증에
   계속 쓰인다(문자열 파싱은 타임존과 무관해서 그대로 둬도 안전) — import는
   유지한다.
4. 테스트: `test_schedule_defaults_to_today_when_date_omitted`가
   `schedule_module.date_cls.today()`로 기대값을 구하고 있었는데, 이것도
   시스템 타임존에 기대는 방식이라 앱의 새 동작(KST 고정)과 어긋날 수 있다 —
   테스트도 같은 `_KST` 기준으로 기대값을 구하도록 고친다.

## 검증

1. `uv run ruff check .` — DTZ011 경고가 사라지는지 확인.
2. `uv run pytest -q` — 전체 스위트 회귀 없는지 확인.
3. 로컬 실측: `/api/schedule`을 날짜 없이 호출해 실제 오늘(KST) 날짜가
   정확히 나오는지 확인.

## 하지 않을 것

- `ai` 컨테이너에 `TZ` 환경변수를 추가하는 인프라 변경은 하지 않는다 —
  애플리케이션 코드에서 명시적으로 타임존을 지정하는 쪽이 컨테이너 설정에
  기대지 않아 더 안전하다(이번 방식 자체가 그 목적).
- `-550`(구장 정식명)과 파일이 겹치지 않아 같은 브랜치에서 이어서 작업하되
  커밋은 분리한다.

## 열린 질문

없음.
