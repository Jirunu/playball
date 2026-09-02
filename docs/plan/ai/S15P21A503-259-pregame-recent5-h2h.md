# S15P21A503-259 — 최근 5경기·팀간 상대전적 /pregame 연동

- **티켓**: [S15P21A503-259](https://ssafy.atlassian.net/browse/S15P21A503-259)
- **브랜치**: `feature/S15P21A503-259-pregame-recent5-h2h`
- **담당**: 박진우 (AI 파트)
- **상위 에픽**: `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다` (S15P21A503-93)
  - 상위 스토리: `Slice 1.3.2 이벤트 AI 사전 정보와 챗봇을 이용한다` (S15P21A503-135)
  - 관련: S15P21A503-182 (`/pregame` 기반 구현, 팀 순위+뉴스)
- **완료 기준**: `PregameBriefResponse`에 최근 5경기 전적과 팀간 상대전적 필드가 추가되고, 실제 두 팀 조합(`GET /api/pregame?team_a=...&team_b=...`)으로 호출했을 때 두 필드 모두 값이 채워진다.

## 왜 이 작업이 필요한가

사용자가 요청한 "AI 사전 요약 제공 정보 목록" 6개 중 **팀 순위·팀 뉴스는 이미 구현되어 있다** (S15P21A503-182). 나머지 4개 중 이 티켓은 **최근 5경기**와 **팀간 상대전적** 두 개를 다룬다 — 둘 다 이미 존재하는 데이터(경기 일정 크롤링 결과, 팀 순위표 크롤링 결과)를 연결하기만 하면 되는 낮은 불확실성의 작업이라, 새 추출 로직이 필요한 나머지 2개(부상자 추출·특이사항 — S15P21A503-260)와 분리했다.

## 현재 상태

- `ai/server/src/kbo_ai_server/routers/pregame.py`의 `GET /api/pregame`은 `dataset/kbo_2026_teamrank.json`의 `teams`(순위표)만 읽어서 `TeamRankInfo` 두 개와, `naver_news_service.search_news()`로 뉴스만 채운다.
- `dataset/kbo_2026_teamrank.json`에는 `head_to_head`라는 **이미 존재하는 팀별 상대전적 배열**이 있다 — 실측 구조:
  ```json
  {"team": "삼성", "vs": {"KT": "9-3-0", "KIA": "5-9-0", ...}, "total": "68-44-3"}
  ```
  `vs`의 값은 `"승-패-무"` 문자열. `pregame.py`가 이 필드를 아직 안 읽는다.
- `ai/kbo-scraper/schedule_server.py`(포트 8020)는 월 단위로 KBO 일정을 긁어 캐싱하는 서버다. `GET /schedule-latest-result`처럼 **날짜를 거슬러 올라가며** 원하는 조건을 찾는 패턴은 있지만(`get_latest_result`), **팀 하나를 지정해서 그 팀의 최근 N경기만** 뽑는 엔드포인트는 없다. `GET /schedule?days=N`은 전체 팀 경기를 날짜 창으로만 반환한다 — 특정 팀은 매일 경기가 없으므로(우천취소·비기는날 등) 날짜 창만으로는 "정확히 5경기"를 보장 못 한다.
- `ai/server/config.py`의 `kbo_scraper_base_url`은 주석에 "아직 이 값을 실제로 쓰는 코드는 없음(죽은 설정값)"이라고 적혀 있다 — `ai/server`가 `kbo-scraper`를 HTTP로 호출한 적이 아직 없다는 뜻. 이 티켓이 그 첫 연동이 된다.

## 무엇을 할 것인가

### 1. `ai/kbo-scraper/schedule_server.py` — 팀별 최근 N경기 엔드포인트 추가

`get_latest_result()`의 "날짜를 거슬러 올라가며 조건을 찾는" 패턴을 재사용해서, 지정한 팀의 완료된 경기를 최근 순으로 N개(기본 5개) 모을 때까지 월 단위로 거슬러 올라가는 `GET /recent-games` 엔드포인트를 추가한다.

```python
@app.get("/recent-games")
def get_recent_games(team: str, count: int = 5):
    """지정한 팀의 최근 완료 경기 N개(기본 5개)를 날짜 역순으로 반환한다.
    시즌 초반이라 N경기가 안 쌓였으면 있는 만큼만 반환한다(에러 아님)."""
    ...
```

- 이미 있는 `_get_month_games(year, month)` 캐시를 그대로 활용한다.
- 한 팀이 `awayTeam` 또는 `homeTeam`으로 나온 완료(`status == "완료"`) 경기만 걸러서 날짜 역순 정렬 후 앞에서 N개.
- 현재 달에서 부족하면 이전 달로 넘어간다 (최대 몇 개월까지 거슬러 갈지는 시즌 시작월 기준으로 안전하게 제한 — 예: 최대 6개월).

### 2. `ai/server/src/kbo_ai_server/models/pregame.py` — 응답 스키마 확장

경기별 리스트가 아니라 `/summary`의 `recent_form`(`"3승 2패"`)과 같은 **문자열 요약**으로 통일한다(사용자 확인 완료).

```python
class PregameBriefResponse(BaseModel):
    team_a: TeamRankInfo
    team_b: TeamRankInfo
    news_a: list[NewsSnippet]
    news_b: list[NewsSnippet]
    recent_form_a: str  # "최근 5경기 3승 2패" 형태. 5경기 미만이면 있는 만큼만 집계
    recent_form_b: str
    head_to_head: str
```

### 3. `ai/server/src/kbo_ai_server/routers/pregame.py` — 연동

- `_load_teamrank()`가 이미 반환하는 dict에 `head_to_head` 배열도 함께 인덱싱하도록 확장하거나, 별도 `_head_to_head(teams_data, team_a, team_b)` 헬퍼를 추가해서 `team_a`의 `vs[team_b]`("승-패-무" 문자열)를 사람이 읽는 문장으로 변환한다. 예: `"삼성 9승 3패 0무"`.
- `_recent_form(team_name)` 헬퍼를 추가해서 `httpx.get(f"{settings.kbo_scraper_base_url}/recent-games", params={"team": team_name})`를 호출하고, 경기 dict의 `awayTeam`/`homeTeam`/`awayScore`/`homeScore` 중 어느 쪽이 우리 팀인지 판별해 승/패/무를 센 뒤 `"최근 N경기 W승 L패"`(무가 있으면 `"D무"`도 붙임) 문자열로 합친다. 5경기 미만이면 실제로 받은 개수(N)를 그대로 문구에 반영한다("있는 만큼만" — 사용자 확인 완료).
- `naver_news_service.search_news()`처럼, `kbo-scraper`가 응답하지 않을 때(연결 실패)는 **에러로 죽지 않고 빈 리스트로 폴백**한다 (`ai/CLAUDE.md`의 "모든 자동 수집은 실패해도 서비스가 죽지 않도록" 원칙).
- `config.py`의 `kbo_scraper_base_url` 주석("죽은 설정값")을 지운다 — 이제 실제로 쓰인다.

### 4. (계획 이후 추가) `ai/server/static/pregame.html` — AI 파트 자체 미리보기 페이지 갱신

이 파일은 FE가 아니라 AI 파트 자체 개발용 페이지다(`kbo-chatbot/static/dashboard.html`의 "사전 요약" 탭이 iframe으로 띄움). 원래 계획엔 없었지만, 응답 스키마만 바꾸고 이 페이지를 그대로 두면 실제 화면에서 새 필드를 검증할 방법이 없어서 계획에 추가한다 — 새 필드 3개(`recent_form_a`/`b`, `head_to_head`)를 화면에 그리고, "아직 미구현" 문구를 최신 상태로 갱신한다.

## 검증

1. `kbo-scraper/schedule_server.py`를 로컬에서 띄우고 `GET /recent-games?team=KIA&count=5`를 직접 호출 → 완료된 경기 5개(또는 시즌 초반이면 그보다 적은 개수)가 날짜 역순으로 온다.
2. `ai/server`를 띄우고 `GET /api/pregame?team_a=KIA&team_b=삼성` 호출 → `recent_form_a`/`recent_form_b`/`head_to_head`가 모두 채워진 응답을 받는다.
3. `kbo-scraper`를 꺼둔 채로 같은 요청을 호출 → 500으로 죽지 않고 `recent_form_a`/`b`가 "정보 없음"류의 안전한 문자열로 오는지 확인 (뉴스 폴백과 동일한 방식).
4. `head_to_head`가 순서(team_a 기준 승-패-무)를 정확히 반영하는지, 실제 `kbo_2026_teamrank.json` 값과 대조.

## 하지 않을 것

- 부상자·결장 정보 추출, 특이사항 — S15P21A503-260에서 별도로 다룬다.
- FE `사전 요약` 탭 UI 구현 — AI 파트 응답 스키마까지만 이 티켓 범위이고, 화면 쪽은 FE 파트 영역이라 요청 없이 건드리지 않는다.
- `/summary`(`SummaryResponse`)는 건드리지 않는다 — 이번 요청은 `/pregame` 탭 한정.

## 열린 질문 (해결됨)

1. ~~경기별 리스트 vs 문자열 요약~~ → **문자열 요약**(`/summary`의 `recent_form`과 동일한 형태)로 확정.
2. ~~5경기 미만일 때 처리~~ → **있는 만큼만 집계**로 확정.
