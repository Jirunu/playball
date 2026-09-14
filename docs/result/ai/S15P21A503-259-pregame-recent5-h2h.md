# [S15P21A503-259] 최근 5경기·팀간 상대전적 /pregame 연동 — 결과 문서

- **티켓**: [S15P21A503-259](https://ssafy.atlassian.net/browse/S15P21A503-259) — `[AI] 최근 5경기·팀간 상대전적 /pregame 연동`
- **브랜치**: `feature/S15P21A503-259-pregame-recent5-h2h`
- **계획 문서**: [plan/ai/S15P21A503-259-pregame-recent5-h2h.md](../../plan/ai/S15P21A503-259-pregame-recent5-h2h.md)
- **결과**: `GET /api/pregame` 응답에 `recent_form_a`/`recent_form_b`/`head_to_head` 3개 필드 추가. 코드 변경 4개 파일(`schedule_server.py`, `pregame.py` 모델·라우터, `pregame.html`), 주석 정리 1개 파일(`config.py`)

## 구조 — 무엇이 어디에 생겼는지

```
ai/kbo-scraper/schedule_server.py     ... GET /recent-games 엔드포인트 추가 (신규)
ai/server/
  ├─ src/kbo_ai_server/
  │   ├─ config.py                    ... kbo_scraper_base_url 주석 정리("죽은 설정값" 문구 제거)
  │   ├─ models/pregame.py            ... recent_form_a/b, head_to_head 필드 추가
  │   └─ routers/pregame.py           ... _recent_form(), _head_to_head(), _load_head_to_head() 추가
  └─ static/pregame.html              ... 새 필드 3개를 실제로 화면에 그리도록 갱신
```

`static/pregame.html`은 FE 코드가 아니라 **AI 파트 자체 개발용 미리보기 페이지**다 (`ai/kbo-chatbot/static/dashboard.html`의 "사전 요약" 탭이 iframe으로 이 페이지를 띄운다). 계획서에는 없었지만, 응답 스키마만 바꾸고 이 페이지를 그대로 두면 새 필드가 눈에 전혀 안 보여서 검증 자체가 안 되길래 계획을 벗어나 같이 손봤다.

데이터 흐름은 두 갈래다.

- **최근 5경기**: `ai/server` → HTTP → `kbo-scraper`(`GET /recent-games`) → 그 안에서 KBO 사이트를 실시간 스크래핑(캐시 있음). `ai/server`가 `kbo-scraper`를 호출하는 **첫 연동**이다 (`config.py`의 `kbo_scraper_base_url`이 그동안 죽어있던 값이었음).
- **팀간 상대전적**: `ai/server`가 이미 갖고 있는 `ai/dataset/kbo_2026_teamrank.json`의 `head_to_head` 배열을 그대로 읽는다 — 새 데이터 소스 없음, 이미 크롤링돼 있던 걸 처음 연결한 것뿐이다.

## 코드

### 1. `ai/kbo-scraper/schedule_server.py` — `GET /recent-games`

```python
@app.get("/recent-games")
def get_recent_games(team: str, count: int = 5):
    collected: list[dict] = []
    d = date.today()
    for _ in range(6):  # 최대 6개월 거슬러 올라감
        games = _get_month_games(d.year, d.month)
        collected.extend(g for g in games if g["status"] == "완료" and team in (g["awayTeam"], g["homeTeam"]))
        if len(collected) >= count:
            break
        d = d.replace(day=1) - timedelta(days=1)
    collected.sort(key=lambda g: (g["date"], g["time"]), reverse=True)
    return {"team": team, "count": len(collected[:count]), "games": collected[:count]}
```

기존 `get_latest_result()`가 쓰던 "날짜를 거슬러 올라가며 조건을 찾는" 패턴을 재사용했다. 팀 하나가 매일 경기하는 게 아니라서(우천취소·휴식일 등) 고정된 날짜 창(`GET /schedule?days=N`)으로는 "정확히 5경기"를 보장 못 하는데, 이 엔드포인트는 원하는 경기 수가 채워질 때까지 월 단위로 계속 거슬러 올라가므로 그 문제가 없다. 이미 있는 `_get_month_games()` 캐시(120초 TTL)를 그대로 재사용해서 추가 스크래핑 비용은 없다.

### 2. `ai/server/.../models/pregame.py`

```python
class PregameBriefResponse(BaseModel):
    """부상자 등 결장 정보(key_absence)는 아직 미구현 - S15P21A503-260 참고."""
    team_a: TeamRankInfo
    team_b: TeamRankInfo
    news_a: list[NewsSnippet]
    news_b: list[NewsSnippet]
    recent_form_a: str
    recent_form_b: str
    head_to_head: str
```

경기별 리스트가 아니라 `/summary`의 `recent_form`(`"3승 2패"`)과 같은 문자열 요약으로 통일했다 — 계획 단계에서 사용자와 확정.

### 3. `ai/server/.../routers/pregame.py`

- `_recent_form(team_name)`: `kbo-scraper`의 `/recent-games`를 호출해 승/패/무를 세고 `"최근 N경기 W승 L패"`(무가 있으면 `"D무"` 추가) 문자열을 만든다. `kbo-scraper`가 응답하지 않으면(연결 실패·타임아웃) 예외를 던지지 않고 `"정보 없음"`으로 폴백한다 — 뉴스 검색(`_team_news`)이 실패해도 서비스가 안 죽는 것과 같은 패턴. 타임아웃은 **20초**로 잡았다 — 처음엔 뉴스 API처럼 5초로 했다가, `kbo-scraper`의 (연,월) 캐시가 비어있을 때 `/recent-games`가 내부적으로 Selenium 스크래핑을 새로 하느라 5초를 넘기는 걸 실측으로 확인해서 늘렸다(아래 검증 3번 참고).
- `_load_head_to_head()` / `_head_to_head()`: `kbo_2026_teamrank.json`의 `head_to_head` 배열(`{"team": "삼성", "vs": {"KIA": "5-9-0", ...}, "total": "..."}`)에서 `team_a`의 `vs[team_b]`(`"승-패-무"` 문자열)를 사람이 읽는 문장으로 바꾼다.
- `get_pregame_brief()`가 위 두 헬퍼를 호출해 응답에 채운다.

## 검증 결과

계획서의 4개 검증 항목을 실제로 로컬에서 돌려서 확인했다.

1. `kbo-scraper`를 띄우고 `GET /recent-games?team=KIA&count=5` 직접 호출 → 완료 경기 5개가 날짜 역순으로 옴 (2026-09-01 ~ 2026-08-23).
2. `ai/server`를 띄우고 `GET /api/pregame?team_a=KIA&team_b=삼성` 호출 → `recent_form_a: "최근 5경기 3승 2패"`, `recent_form_b: "최근 5경기 4승 0패 1무"`, `head_to_head: "KIA 9승 5패"` 확인.
   - `head_to_head` 값은 `kbo_2026_teamrank.json`의 삼성 쪽 로우(`vs.KIA: "5-9-0"`, 삼성 기준 5승 9패)와 대조해서 KIA 기준으로 뒤집으면 9승 5패가 맞는지 교차 검증함 — 일치.
3. `kbo-scraper` 프로세스를 강제 종료한 채로 같은 요청 재호출 → 500 에러 없이 `recent_form_a`/`b`가 `"정보 없음"`으로, `head_to_head`는 로컬 파일 기반이라 영향 없이 정상 값(`"KIA 9승 5패"`) 유지됨을 확인.
4. **실제 대시보드(`http://localhost:8010/dashboard.html`의 "사전 요약" 탭 → `pregame.html`)에서 확인하다가 버그 발견**: `kbo-scraper`를 막 재시작해서 (연,월) 캐시가 빈 상태로 `/api/pregame`을 호출하니 `recent_form_a`만 `"정보 없음"`으로 나옴. 원인은 콜드 캐시일 때 `/recent-games` 내부 Selenium 스크래핑이 5초를 넘겨서 `_recent_form()`의 `httpx.get(timeout=5.0)`이 타임아웃난 것 — 캐시가 데워진 뒤 재호출하면 정상 동작해서 재현 확인함. 타임아웃을 20초로 늘리고 재기동 후 콜드 캐시 상황에서도 정상 동작 확인.
5. `pnpm lint`/`pnpm typecheck`는 이 프로젝트의 루트 스크립트(TS 대상)라 Python뿐인 이번 변경에는 대상이 아니다 — 대신 `python -m py_compile`로 변경된 파이썬 파일 문법 확인함.

## 아직 안 끝난 것 / 남은 위험

- **부상자·결장 정보, 특이사항** — 이 티켓 범위 밖. S15P21A503-260에서 별도 진행.
- **진짜 FE(`fe/`)의 `/pregame` 탭 UI 연동** — 이번에 고친 `pregame.html`은 AI 파트 자체 개발용 미리보기일 뿐이다. `fe/`에는 `pregame`/`recent_form`/`head_to_head`를 참조하는 코드가 전혀 없다(grep 0건) — 실제 서비스 화면에 붙이는 건 FE 파트 작업이 별도로 필요하다.
- **`GET /recent-games`의 "최대 6개월" 상한** — 시즌 중이면 항상 몇 주 안에 5경기가 채워지므로 문제 없지만, 시즌 오프시즌(스토브리그) 기간에 호출하면 6개월을 다 돌아도 5경기가 안 채워질 수 있다 — 이 경우 있는 경기만큼만 반환되고 에러는 안 난다(의도된 동작).
