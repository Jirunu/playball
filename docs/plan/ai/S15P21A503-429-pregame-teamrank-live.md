# S15P21A503-429 — /api/pregame 팀 순위·상대전적을 kbo-scraper 실시간 조회로 전환 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-429](https://ssafy.atlassian.net/browse/S15P21A503-429) |
| 제목 | [AI] /api/pregame 팀 순위·상대전적을 정적 파일 대신 kbo-scraper 실시간 조회로 전환 |
| 브랜치 | `feat/S15P21A503-429-pregame-teamrank-live` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (S15P21A503-422/428과 동일하게 독립 Task) |
| 완료 기준 | `/api/pregame`이 로컬 파일 없이도 동작하고, 팀 순위·상대전적이 매 호출 시(또는 캐시 주기마다) 최신으로 갱신된다. |

## 왜 이 작업이 필요한가

`ai/server/src/kbo_ai_server/routers/pregame.py`의 `_load_teamrank()`/`_load_head_to_head()`가
`ai/dataset/kbo_2026_teamrank.json`을 로컬 파일로 직접 읽는다. 확인 결과:

- 이 파일은 `ai/dataset/.gitignore`(`kbo_2026_*.json`)로 git 추적에서 제외돼 있다.
- `ai/server/Dockerfile`은 처음 만들어진 커밋(`ae5e6de`)부터 지금까지 `src/`만 `COPY`했고
  `dataset/`을 이미지에 넣은 적이 단 한 번도 없다.
- `infra/compose/compose.ai.yml`의 `ai` 서비스에는 볼륨 마운트가 없다.

즉 **EC2에 배포된 컨테이너에는 이 파일이 애초에 존재한 적이 없다** — `/api/pregame` 호출 시
`_load_teamrank()`의 `open(_TEAMRANK_FILE)`이 `FileNotFoundError`를 던져 처음부터 계속 500
이었을 것으로 추정된다(아직 EC2 실측 전).

설령 파일을 이미지에 넣어 당장의 에러만 막더라도, 팀 순위는 경기 결과에 따라 매일 바뀌는
데이터라 빌드 시점에 고정된 정적 파일로는 근본적으로 안 맞는다.

## 현재 상태

- `ai/kbo-scraper/kbo-teamrank.py`가 이미 순위(`teams`)·상대전적(`head_to_head`)을 한 번에
  크롤링해서 `collect_current_season(season)` 함수로 반환한다(Selenium, KBO
  `Record/TeamRank/TeamRank.aspx` 페이지). 지금은 `if __name__ == "__main__"`으로만
  실행되는 일회성 CLI 스크립트고, 결과를 JSON 파일로 저장한다(`save_json`).
- `ai/kbo-scraper/schedule_server.py`는 이미 EC2 배포 대상(S15P21A503-398)이고,
  Selenium 드라이버 재사용(`_get_driver`, `_driver_lock`)과 TTL 캐시(`_get_month_games`,
  120초) 패턴이 이미 구현돼 있다.
- `pregame.py`의 `_recent_form()`이 이미 `settings.kbo_scraper_base_url`로 kbo-scraper를
  HTTP 호출하는 선례가 있다 — 이번 작업이 그 패턴을 그대로 확장하는 것이다.
- `kbo-teamrank.py`는 파일명에 하이픈이 있어 `import kbo-teamrank`가 파이썬 문법상
  불가능하다(식별자 규칙 위반) — `schedule_server.py`가 이 로직을 쓰려면 파일명을
  `kbo_teamrank.py`(언더스코어)로 바꿔야 한다.

## 무엇을 할 것인가

### 1. `ai/kbo-scraper/kbo-teamrank.py` → `kbo_teamrank.py` 리네임

- `git mv`로 리네임. 내용은 바꾸지 않는다(단, `if __name__ == "__main__"` CLI 실행부는
  그대로 유지 — 로컬에서 수동 실행도 계속 가능해야 함).

### 2. `ai/kbo-scraper/schedule_server.py`에 `GET /teamrank` 추가

- `from kbo_teamrank import collect_current_season`
- 모듈 전역 캐시 변수(`_teamrank_cache: tuple[float, dict] | None`)와 TTL 상수
  (`_TEAMRANK_TTL_SECONDS`, 6시간 — 순위는 하루 한 번 정도만 바뀌므로 `_get_month_games`의
  120초보다 훨씬 길게 잡는다)를 둔다.
- `_get_teamrank()`가 캐시 유효하면 그대로 반환, 만료됐으면 `collect_current_season(2026)`을
  다시 호출해 갱신한다 — `_get_month_games`와 동일한 캐싱 패턴.
- `collect_current_season`이 내부적으로 자체 드라이버를 새로 만들고(`create_driver`)
  끝나면 `quit()`하는 구조라, `schedule_server.py`의 전역 드라이버(`_get_driver`)와는
  별개로 동작한다 — 이번 티켓에서는 통합하지 않는다(동시 실행 시 크롬 인스턴스가 잠깐
  두 개 뜰 수 있지만, TTL이 길어 충돌 빈도가 낮고 기존 `_driver_lock`은 일정 조회용으로
  그대로 둔다).

### 3. `ai/server/src/kbo_ai_server/routers/pregame.py` 수정

- `_TEAMRANK_FILE`, `_load_teamrank()`, `_load_head_to_head()`를 제거한다.
- `_fetch_teamrank_data()` 하나를 추가해 `kbo-scraper`의 `/teamrank`를 **한 번만** 호출하고
  (`httpx.get(f"{settings.kbo_scraper_base_url}/teamrank", timeout=30.0)`), 그 결과에서
  `teams`/`head_to_head`를 팀명 키 딕셔너리로 변환하는 헬퍼 두 개로 나눈다 — 기존에
  `_load_teamrank()`/`_load_head_to_head()`가 파일을 두 번 열던 것과 달리 네트워크
  호출은 한 번만 하도록 통합한다.
- 호출 실패(`httpx.HTTPError`)는 `_recent_form`처럼 조용히 폴백하지 않는다 — 순위는
  응답의 핵심 데이터라, 실패 시 `HTTPException(status_code=502, ...)`로 명확하게
  알린다(`schedule_server.py`의 `/boxscore`와 같은 패턴).

## 검증

1. `schedule_server.py`의 `_get_teamrank()` 캐시 로직(TTL 안/밖)을 단위 테스트로 확인한다
   (`kbo-scraper`에 기존 pytest 인프라가 없어 이번에도 새로 추가하지 않고, 순수 로직만
   가능하면 격리 검증 — S15P21A503-404/416과 동일한 판단).
2. `pregame.py`의 `_fetch_teamrank_data()` 및 두 헬퍼를 mock으로 단위 테스트한다(정상
   응답, kbo-scraper 실패 시 502).
3. 기존 `test_pregame_router.py`의 조립 테스트들이 `_load_teamrank`/`_load_head_to_head`
   대신 새 헬퍼를 mock하도록 갱신한다 — 회귀 없는지 확인.
4. 로컬에 실제 Selenium/Chrome 환경이 없으면 `/teamrank` 엔드포인트의 실제 크롤링까지는
   재현하지 못한다 — 이 경우 결과 문서에 미실행 항목으로 남긴다.

## 하지 않을 것

- `kbo-teamrank.py`(리네임 후 `kbo_teamrank.py`)의 크롤링 로직 자체(파싱 방식, historical
  모드)는 바꾸지 않는다.
- `schedule_server.py`의 전역 드라이버(`_get_driver`)와 `kbo_teamrank.py`의 자체 드라이버를
  통합하는 리팩터링은 하지 않는다.
- BE(`be/`)·FE(`fe/`) 코드는 건드리지 않는다.
- `ai/dataset/kbo_2026_teamrank.json` 파일 자체나 `.gitignore` 설정은 건드리지 않는다
  (더 이상 참조하지 않게 될 뿐, 파일 삭제는 범위 밖 — 로컬 개발자가 참고용으로 쓸 수도
  있음).

## 열린 질문

- TTL을 6시간으로 잡은 건 임의 판단이다 — 실제 운영에서 더 짧게/길게 조정이 필요하면
  알려달라.
