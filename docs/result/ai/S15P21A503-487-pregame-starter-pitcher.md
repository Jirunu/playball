# S15P21A503-487 — /api/pregame 사전 요약에 실제 선발투수 이름 연결 (결과)

- **티켓**: [S15P21A503-487](https://ssafy.atlassian.net/browse/S15P21A503-487) — `[AI] /api/pregame 사전 요약에 실제 선발투수 이름 연결`
- **브랜치**: `fix/S15P21A503-474-news-team-attribution` (이어서 작업)
- **계획 문서**: [plan/ai/S15P21A503-487-pregame-starter-pitcher.md](../../plan/ai/S15P21A503-487-pregame-starter-pitcher.md)
- **결과**: `news_summary`에서 선발투수가 이름 없이 "선발 투수가 출전할 예정" 식으로
  뭉뚱그려지던 것을, Naver Sports 비공식 API의 경기 상세 엔드포인트에서 실제
  선발투수 이름을 가져와 채우도록 연결했다. 홈/원정 매핑이 절대 바뀌지 않도록
  전용 테스트로 검증했고, 실제 호출로 두 팀 모두 자기 팀 선발투수 이름만 정확히
  나오는 것을 확인했다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-web-prototype/lib/kbo/api.ts
  └─ fetchGameBasic(gameId)   신설 — kbo-cli(사용자의 별도 개인 프로젝트)의 동작하는
                              구현을 포팅. GET /schedule/games/{gameId} 호출
ai/kbo-web-prototype/app/api/relay/[gameId]/route.ts
  └─ GET 핸들러               목록 조회(sched)만 쓰던 것을, fetchGameBasic으로 보강
                              (실패 시 sched로 폴백)하도록 변경
ai/server/src/kbo_ai_server/routers/pregame.py
  └─ _fetch_starters()        신설 — 일정 목록에서 오늘자 team_a/team_b 경기를 찾고,
                              상세 엔드포인트로 양팀 선발투수 이름을 홈/원정 안전하게 매핑
  └─ get_pregame_brief()      _fetch_starters 결과를 양쪽 extract_team_info 호출에 전달
ai/server/src/kbo_ai_server/services/news_extraction_service.py
  └─ extract_team_info()      starter: str | None = None 파라미터 추가
  └─ _prompt_payload()        payload에 "starter" 키 추가
  └─ _SYSTEM_PROMPT           "starter 필드가 있으면 선발투수 이름을 자연스러운 문장으로
                              포함, 없으면 언급하지 않는다" 규칙 추가
ai/server/tests/test_pregame_router.py
  └─ test_fetch_starters_maps_home_and_away_correctly       신설 (핵심 — 순서 무관 검증)
  └─ test_fetch_starters_returns_none_when_game_not_found   신설
  └─ test_fetch_starters_returns_none_on_http_error         신설
  └─ 기존 조립 테스트 3개                                    _fetch_starters mock 반영
```

## 왜 이렇게 했는가

`ai/CLAUDE.md`에는 선발 라인업이 "스포츠투아이 유료 라이선스 영역이라 확보 불가,
MVP 범위에서 완전히 제외"로 명시돼 있었다. 그런데 사용자가 직접 확인해보니 실제
Naver 스포츠 페이지와 자신의 개인 프로젝트 `kbo-cli`(이 저장소와 무관한 별도
오픈소스 프로젝트, KBO 중계를 보는 터미널 TUI)에는 선발투수 정보가 정상적으로
떠 있었다. `kbo-cli`의 `src/api.ts`를 확인해 원인을 찾았다 — Naver Sports의
**일정 목록** 엔드포인트(`/schedule/games`)에는 선발투수 필드가 없지만, **경기
상세** 엔드포인트(`/schedule/games/{gameId}`, kbo-cli 자체 README에도 문서화가
안 돼 있던 엔드포인트)에는 `homeStarterName`/`awayStarterName`이 있었다.
`ai/kbo-web-prototype`은 `kbo-cli`와 같은 목록 엔드포인트를 쓰는 로직을 포팅해
두었지만, 이 상세 엔드포인트 호출(`fetchGameBasic`)만 누락돼 있었다.

사용자 지시에 따라 먼저 `ai/kbo-web-prototype`에 포팅하고("일단 ai 폴더 내에
있는 kbo-web-prototype에 반영해 해당 정보도 나오도록"), 이어서 `ai/server`의
`/api/pregame`에 연결했다("한 번 연결해봐").

## 최종 코드

`ai/server/src/kbo_ai_server/routers/pregame.py`:

```python
_NAVER_SPORTS_BASE = "https://api-gw.sports.naver.com"
_NAVER_UA = "kbo-web-prototype/0.1 (+personal project; prototype)"

def _fetch_starters(team_a: str, team_b: str) -> tuple[str | None, str | None]:
    """Naver Sports 비공식 API에서 오늘자 team_a vs team_b 경기의 선발투수를
    가져온다. team_a/team_b가 홈/원정 어느 쪽이든 반환 순서가 항상
    (team_a의 선발, team_b의 선발)이 되도록 상세 응답의 homeTeamName으로
    직접 판별한다 - 순서를 실수로 뒤집으면 상대팀 선발투수가 잘못된 팀 요약에
    들어가는 심각한 오류가 된다."""
    today_str = date.today().isoformat()
    try:
        headers = {"User-Agent": _NAVER_UA}
        schedule_res = httpx.get(
            f"{_NAVER_SPORTS_BASE}/schedule/games",
            params={"upperCategoryId": "kbaseball", "fromDate": today_str, "toDate": today_str},
            headers=headers, timeout=5.0,
        )
        schedule_res.raise_for_status()
        games = schedule_res.json().get("result", {}).get("games", [])
        game = next(
            (g for g in games if g.get("categoryId") == "kbo"
             and {g.get("homeTeamName"), g.get("awayTeamName")} == {team_a, team_b}),
            None,
        )
        if game is None:
            return None, None
        detail_res = httpx.get(
            f"{_NAVER_SPORTS_BASE}/schedule/games/{game['gameId']}",
            headers=headers, timeout=5.0,
        )
        detail_res.raise_for_status()
        detail = detail_res.json().get("result", {}).get("game", {})
        home_starter = detail.get("homeStarterName")
        away_starter = detail.get("awayStarterName")
        is_a_home = detail.get("homeTeamName") == team_a
        starter_a = home_starter if is_a_home else away_starter
        starter_b = away_starter if is_a_home else home_starter
        return starter_a, starter_b
    except httpx.HTTPError:
        return None, None
```

`{g.get("homeTeamName"), g.get("awayTeamName")} == {team_a, team_b}`로 집합
비교를 써서 요청 순서(`team_a`/`team_b` 어느 쪽이 홈인지)와 무관하게 경기를
찾고, 실제 선발투수 배정은 상세 응답의 `homeTeamName`을 다시 대조해서 판별한다
— 요청 순서에 의존하지 않는 이중 안전장치.

## 시행착오

구현 과정에서 자체적으로 만든 버그 두 개를 테스트 실행 전에 발견해 수정했다:

1. 불필요하게 남긴 잔여 줄(`today = httpx._utils.default_headers  # placeholder
   removed below`) — 삭제.
2. 오타로 잘못 쓴 도메인 상수(`https://naver-gw.sports.naver.com`, 존재하지 않는
   서브도메인) — `api-gw`로 정정.

## 검증 결과

- `uv run pytest -q tests/test_pregame_router.py` — **26 passed** (신규 3개 포함).
  - `test_fetch_starters_maps_home_and_away_correctly`가 핵심 — `team_a`/`team_b`를
    실제 경기의 홈/원정과 반대로 넣어도 반환값이 항상 요청한 팀 순서와 일치하는지
    검증한다.
- `uv run pytest -q`(전체 스위트) — **59 passed, 1 known-flaky**
  (`test_summary_router.py::test_summary_endpoint_returns_expected_schema`, 실제
  LLM 호출 테스트, `/pregame`과 무관, 이전부터 있던 플레이키).
- **실측 검증**: 로컬 `ai/server` 기동 후 `GET /api/pregame?team_a=두산&team_b=키움`
  실제 호출:
  - `news_summary_a`(두산, 홈): "...**벤자민**을 선발투수로 내세우며..."
  - `news_summary_b`(키움, 원정): "...오늘은 **박준현** 선수가 선발투수로
    나섭니다..."
  - 두산 요약에 키움 선발투수 이름이, 키움 요약에 두산 선발투수 이름이 섞이지
    않음을 확인 — 사용자가 명시적으로 우려했던 홈/원정 뒤바뀜이 재현되지 않았다.

## 아직 안 끝난 것 / 남은 위험

- Naver Sports 비공식 API이므로 스키마·엔드포인트가 예고 없이 바뀔 수 있다 —
  이미 다른 곳(`naver_news_service.py` 등)에서도 비공식 API를 쓰고 있어 이 자체는
  기존 리스크와 같은 성격이지만, 새 엔드포인트(`/schedule/games/{gameId}`)가
  추가된 만큼 리스크 표면도 늘었다.
- 경기 전날 등 선발투수가 아직 발표되지 않은 시점에는 `homeStarterName`/
  `awayStarterName`이 비어 있을 수 있다 — 이 경우 `starter=None`으로 넘어가고
  `news_summary`는 선발투수 언급 없이 생성된다(의도된 동작, 별도 처리 불필요).
  다만 "발표 전"과 "API 실패"를 구분하지 않고 둘 다 `None`으로 처리하므로, 둘을
  구분해서 로깅하고 싶다면 추후 개선 여지가 있다.
- `_fetch_starters`는 매 `/api/pregame` 호출마다 Naver에 실시간으로 2번 요청한다
  (목록 1회 + 상세 1회) — 캐싱은 이번 범위에서 다루지 않았다(세션 초반에 사용자가
  캐싱 이슈는 "일단 패스"하기로 한 것과 같은 결정 유지).
