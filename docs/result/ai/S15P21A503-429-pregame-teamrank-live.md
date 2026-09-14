# S15P21A503-429 — /api/pregame 팀 순위·상대전적을 kbo-scraper 실시간 조회로 전환 (결과)

- **티켓**: [S15P21A503-429](https://ssafy.atlassian.net/browse/S15P21A503-429) — `[AI] /api/pregame 팀 순위·상대전적을 정적 파일 대신 kbo-scraper 실시간 조회로 전환`
- **브랜치**: `feat/S15P21A503-429-pregame-teamrank-live`
- **계획 문서**: [plan/ai/S15P21A503-429-pregame-teamrank-live.md](../../plan/ai/S15P21A503-429-pregame-teamrank-live.md)
- **결과**: `/api/pregame`이 더 이상 로컬 파일(`ai/dataset/kbo_2026_teamrank.json`)을 읽지
  않고, `kbo-scraper`의 새 엔드포인트 `GET /teamrank`(6시간 캐시)를 실시간으로 호출한다.

## 구조 — 무엇이 어디에 생겼는지

```
ai/kbo-scraper/
├── kbo-teamrank.py → kbo_teamrank.py   리네임 (하이픈은 파이썬 모듈명으로 못 씀)
└── schedule_server.py
      ├── TEAMRANK_SEASON, TEAMRANK_CACHE_TTL_SECONDS   신설
      ├── _teamrank_cache                                신설 - TTL 캐시 변수
      ├── _get_teamrank()                                신설 - 캐시 로직
      └── GET /teamrank                                  신설 - 엔드포인트

ai/server/src/kbo_ai_server/routers/pregame.py
      ├── _TEAMRANK_FILE, _load_teamrank(), _load_head_to_head()   삭제
      ├── _fetch_teamrank_data()                                    신설 - kbo-scraper HTTP 호출
      ├── _teamrank_by_team(), _head_to_head_by_team()              신설 - 응답 변환 헬퍼
      └── get_pregame_brief()                                       위 세 함수를 쓰도록 수정
```

## 왜 이렇게 했는가

`ai/dataset/kbo_2026_teamrank.json`이 `.gitignore`로 제외돼 있고 `ai/server/Dockerfile`도
`src/`만 `COPY`해서, 배포된 EC2 컨테이너에는 이 파일이 존재한 적이 없다 — 계획서에 정리한
근거 그대로다. 게다가 순위는 경기 결과에 따라 매일 바뀌는 데이터라 정적 파일 자체가
부적합했다.

`kbo-scraper`(`schedule_server.py`)는 이미 EC2 배포 대상이고 `_recent_form()`이 이미
같은 서버를 HTTP로 호출하는 선례가 있어서, 같은 패턴을 확장했다. `kbo_teamrank.py`의
`collect_current_season()`이 이미 순위+상대전적을 한 번에 반환하므로, 이를 감싸는
엔드포인트 하나만 추가하면 됐다.

**캐시 TTL을 6시간으로 잡은 이유**: 순위는 하루에 한 번(경기 종료 후) 정도만 바뀌므로,
일정 캐시(120초)만큼 짧게 잡을 필요가 없다 — Selenium 크롤링 비용과 KBO 사이트 부하를
줄이는 쪽을 우선했다.

**실패 시 502로 응답하는 이유**: `_recent_form()`처럼 "정보 없음"으로 조용히 폴백하지
않았다. 순위는 응답의 핵심 데이터(`team_a`/`team_b` 필드 자체)라, 조용히 비워두면
사용자가 원인을 알 수 없는 이상한 응답을 받게 된다 — `kbo-scraper`의 `/boxscore`와 같은
패턴으로 명확하게 502를 반환한다.

## 코드

```python
# ai/kbo-scraper/schedule_server.py
TEAMRANK_SEASON = 2026
TEAMRANK_CACHE_TTL_SECONDS = 6 * 60 * 60
_teamrank_cache: tuple[float, dict] | None = None

def _get_teamrank() -> dict:
    global _teamrank_cache
    from kbo_teamrank import collect_current_season

    now = time.time()
    if _teamrank_cache and now - _teamrank_cache[0] < TEAMRANK_CACHE_TTL_SECONDS:
        return _teamrank_cache[1]
    data = collect_current_season(TEAMRANK_SEASON)
    _teamrank_cache = (now, data)
    return data

@app.get("/teamrank")
def get_teamrank():
    try:
        return _get_teamrank()
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"팀 순위 조회 실패: {e}")
```

```python
# ai/server/src/kbo_ai_server/routers/pregame.py
def _fetch_teamrank_data() -> dict:
    try:
        response = httpx.get(f"{settings.kbo_scraper_base_url}/teamrank", timeout=30.0)
        response.raise_for_status()
    except httpx.HTTPError as error:
        raise HTTPException(
            status_code=502, detail=f"팀 순위 조회 실패: {type(error).__name__}"
        ) from error
    return response.json()
```

## 검증 결과

- `ai/server/tests/test_pregame_router.py`:
  - 기존 3개 조립 테스트를 `_load_teamrank`/`_load_head_to_head` mock에서
    `_fetch_teamrank_data` 하나를 mock하는 방식으로 갱신(raw `teams`/`head_to_head`
    리스트를 반환하게 하고, 실제 `_teamrank_by_team`/`_head_to_head_by_team`을 그대로
    통과시켜 변환 로직도 같이 검증됨).
  - `test_pregame_endpoint_returns_404_for_unknown_team`을 빈 데이터를 반환하도록
    수정(더 이상 로컬 파일에 의존하지 않으므로).
  - `test_pregame_endpoint_returns_502_when_kbo_scraper_unreachable`을 새로 추가 —
    kbo-scraper 연결 실패 시 502가 나는지 확인.
- `uv run pytest tests/test_pregame_router.py -q` — **22 passed**.
- `uv run pytest -q`(전체 스위트) — **55 passed, 1 failed**. 실패 1건은
  `test_summary_router.py::test_summary_endpoint_returns_expected_schema`로, 기존에
  반복 확인된 플레이키 테스트(실제 LLM 호출)라 이번 변경과 무관.
- `ai/kbo-scraper`는 pytest 인프라가 없어(기존 -404/-416/-428과 동일 판단) 새로 추가하지
  않았다. `schedule_server.py`/`kbo_teamrank.py`는 `py -m py_compile`로 문법 오류만 확인.
- 이 로컬 환경에 Selenium/Chrome 실행 환경이 없어 `/teamrank`의 실제 크롤링·캐시 동작은
  재현하지 못했다 — 아래 "남은 위험" 참고.

## 아직 안 끝난 것 / 남은 위험

- **`GET /teamrank`의 실제 크롤링 동작을 EC2/로컬 Selenium 환경에서 아직 검증 못 함** —
  문법 확인과 단위 테스트(mock)만 했다. EC2 재배포 후 실제로 `curl /teamrank`가 정상
  응답하는지, `/api/pregame`이 더 이상 500/에러 없이 동작하는지 실측이 필요하다.
- `kbo_teamrank.py`의 `collect_current_season`은 자체 드라이버를 매번 새로 만들고
  끝나면 종료한다(`schedule_server.py`의 전역 드라이버 재사용과 별개 경로) — 캐시 TTL이
  길어(6시간) 충돌 빈도는 낮지만, 완전히 통합된 구조는 아니다(계획서에서 이번 범위 밖으로
  명시).
- kbo-chatbot RAG는 여전히 `ai/dataset/kbo_2026_teamrank.json` 정적 파일을 사용 중이다
  (`ADR-0003`) — 이번 티켓 범위 밖이며, 별도로 같은 문제가 있는지 확인이 필요할 수 있다.
