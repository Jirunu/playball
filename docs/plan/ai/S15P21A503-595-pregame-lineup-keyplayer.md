# S15P21A503-595 — 사전 요약에 최근 라인업 · 키플레이어 정보 추가 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-595](https://ssafy.atlassian.net/browse/S15P21A503-595) |
| 제목 | [AI] 사전 요약에 최근 라인업 · 키플레이어 정보 추가 |
| 브랜치 | `feature/S15P21A503-595-pregame-lineup-keyplayer` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | `ai/kbo-scraper`에 프리뷰 탭 5개 API(라인업 분석·키플레이어·팀 전력비교·선발투수 전력분석 2종) 크롤링 추가, `ai/server`의 `/api/pregame` 응답에 필드 추가, 개발용 대시보드(`pregame.html`)에 표시. |

## 왜 이 작업이 필요한가

`/api/pregame`은 현재 팀 순위·최근 5경기·상대전적·뉴스 요약만 제공한다. KBO
게임센터(`Schedule/GameCenter/Main.aspx`)의 "프리뷰" 탭을 직접 조사한 결과,
아래 데이터가 이미 공개적으로 서빙되고 있음을 확인했다(브라우저로 직접 열어
네트워크 요청을 가로채서 확인함):

- **라인업 분석**: "라인업 발표 전으로 최근 라인업 기준입니다" 문구와 함께
  양 팀 1~9번 타순·포지션·선수명·WAR. API: `POST ws/Schedule.asmx/GetLineUpAnalysis`.
  이건 오늘 경기의 확정 공식 선발 라인업(스포츠투아이 유료 실시간 데이터,
  `ai/CLAUDE.md`가 계속 제외하기로 한 것)이 **아니라**, 최근 경기 기준 공개
  데이터라 그 제약 대상이 아니다.
- **키플레이어**: "팀 전력비교" 탭의 "맞대결 키플레이어" — 팀별 타자 승리기여(%)·
  타율·OPS 상위 3명, 구체 기록(경기 날짜·타수·타점) 포함. API: `POST
  ws/Schedule.asmx/GetTeamKeyPlayer`. 엔드포인트 이름 자체가 "키플레이어"라
  KBO도 공식 개념으로 쓰고 있다.

두 API 모두 기존에 박스스코어를 가져올 때 쓰던 것과 같은 내부(ASMX) API
계열(`ws/Schedule.asmx/Get*`)이다. 직접 curl로 두드려 확인한 결과 정상
JSON이 아니라 "에러 | KBO홈페이지"라는 차단 HTML이 온다 — 박스스코어와 같은
봇 차단 패턴이므로, 같은 해법(Playwright로 페이지를 렌더링하며 페이지 자신이
호출하는 네트워크 응답을 가로채기)이 필요하다.

## 현재 상태

- `ai/kbo-scraper/boxscore_service.py`에 이미 같은 방식(Playwright + 네트워크
  가로채기)으로 `GetScoreBoardScroll`/`GetBoxScoreScroll`을 가져오는 코드가
  있다 — gameId 변환 규칙(`docs/box-score-data-source.md`)을 그대로 재사용
  할 수 있다.
- `ai/server/src/kbo_ai_server/routers/pregame.py`의 `get_pregame_brief()`가
  `PregameBriefResponse`를 조립한다. 이 함수에 새 필드를 추가해야 한다.
- 대시보드: `ai/server/static/pregame.html`이 `/api/pregame` 응답을 받아
  표로 렌더링한다(`ai/kbo-chatbot/static/dashboard.html`이 iframe으로 이
  페이지를 "사전 요약" 탭에 띄움).

## 무엇을 할 것인가

### 1. `ai/kbo-scraper` — 크롤링 추가

1. 라인업 분석과 키플레이어 각각의 **정확한 요청 파라미터·응답 JSON 스키마를
   먼저 실측**한다(지금은 화면에 렌더링된 값만 확인했고, 원본 JSON 구조는
   아직 안 봄) — Playwright로 페이지를 열고 `page.onResponse`로 실제 요청
   바디·응답 JSON을 캡처해서 `docs/box-score-data-source.md`와 같은 형식의
   조사 문서를 새로 쓴다(가칭 `docs/pregame-preview-data-source.md`).
2. **주의**: 수동 브라우저 테스트 중, `Main.aspx?...&section=PREVIEW`로
   직접 이동하는 것만으로는 이 두 API 호출이 안 일어나고, 해당 서브탭
   버튼(라인업 분석/팀 전력비교)을 실제로 클릭해야 요청이 발생하는 것으로
   보였다(박스스코어의 REVIEW 섹션은 페이지 로드만으로 자동 호출됨과 다름).
   Playwright 스크립트에도 해당 탭 버튼을 클릭하는 단계가 필요할 가능성이
   높다 - 실제 구현 중 재검증한다.
3. `schedule_server.py`(또는 `boxscore_service.py`와 같은 자리)에 새
   함수·엔드포인트를 추가한다(예: `GET /pregame-preview?gameId=...`) —
   라인업 분석 + 키플레이어 + 팀 전력비교 + 선발투수 전력분석(2개 API)을
   한 번에 가져와 반환한다(같은 페이지 세션 안에서 탭 3개만 클릭하면
   5개 API 응답을 전부 가로챌 수 있다 - 선발투수 전력분석은 기본 탭이라
   클릭 없이 자동 호출됨).
4. gameId 변환 규칙은 `docs/box-score-data-source.md`의 것을 그대로 쓴다.

### 2. `ai/server` — `/api/pregame` 응답 확장

1. `models/pregame.py`의 `PregameBriefResponse`에 필드 추가(가칭):
   ```python
   recent_lineup_a: list[LineupEntry] | None
   recent_lineup_b: list[LineupEntry] | None
   key_players_a: KeyPlayers | None
   key_players_b: KeyPlayers | None
   ```
   `LineupEntry`: `order`/`position`/`player`/`war`. `KeyPlayers`:
   `win_contribution`/`avg`/`ops` 각각 `list[{player, value}]`(상위 3명).
   추가로 `team_record_a/b`(`TeamRecord`: 시즌 성적·최근5경기·평균자책점·
   타율·평균득점·평균실점)와 `starter_analysis_a/b`(`StarterAnalysis`:
   `PitcherRecord` + `list[PitchKind]`)도 같은 방식으로 추가한다.
2. `routers/pregame.py`의 `get_pregame_brief()`에서 kbo-scraper의 새
   엔드포인트를 호출해 채운다. 실패 시(크롤링 실패, 경기 없음 등) 다른
   필드들처럼 `None` 폴백 - 전체 요청을 502로 만들지 않는다(기존 원칙
   S15P21A503-518과 동일).
3. **AI 원칙 준수 확인**: 라인업 분석의 WAR, 키플레이어의 승리기여도는
   이미 계산된 수치를 그대로 전달하는 것뿐이고 AI가 판단·가공하지 않으므로
   `ai/CLAUDE.md`의 "대리결정 금지" 원칙과 무관하다(순위·전적처럼 이미
   공개된 사실 수치를 그대로 전달).

### 3. 개발용 대시보드 — `ai/server/static/pregame.html`

1. 기존 비교 표(팀 순위/최근 5경기/상대전적/뉴스 요약)에 팀 전력비교
   행(평균자책점/타율/평균득점·실점)을 추가하고, 그 아래에 라인업 표
   (1~9번 타순), 키플레이어 목록(3개 카테고리 x 3명), 선발투수 전력분석
   (투수 기록 + 구종별 구사비율·구속)을 추가로 렌더링. `team_record`의
   `season_record`/`recent_form`은 표에 넣지 않는다 - 이미 위쪽 "팀 순위"·
   "최근 5경기" 행과 내용이 겹친다(사용자 확인 완료, API 필드 자체는
   유지 - 대시보드 렌더링만 생략). 데이터가 없으면(`null`) 해당 행을
   생략한다(기존 규칙과 동일한 관용구).

## 검증

1. `docs/pregame-preview-data-source.md` 조사 문서에 실제 캡처한 요청/응답
   원본을 남긴다(박스스코어 문서와 같은 형식).
2. `ai/kbo-scraper`: 새 엔드포인트를 로컬에서 직접 호출해 실제 라인업·
   키플레이어 데이터가 파싱되는지 확인(테스트 하니스 없음 - 실제 호출로
   검증, 기존 관행과 동일).
3. `ai/server`: `uv run pytest -q tests/test_pregame_router.py` — 신규
   필드에 대한 성공/폴백(크롤링 실패 시 `None`) 케이스 추가.
4. `uv run ruff check .` — MR 직전 1회.
5. 로컬 `ai/dev-all.sh`로 4개 서비스 기동 후 `pregame.html`에서 실제 오늘
   경기로 라인업·키플레이어가 표시되는지 육안 확인.

## 범위 확장 (구현 중 결정)

원래 계획은 "라인업 분석"·"키플레이어" 두 개만 다루고 나머지 세 API
(`GetTeamRecord`/`GetPitcherRecordAnalysis`/`GetPitKindAnalysis`)는 별도
백로그로 미룰 예정이었다(메모리에 `project_pregame_preview_backlog.md`로
기록해둠). 그런데 이 백로그를 BE에 전달할 API 요청 문서·티켓([S15P21A503-597])
을 만드는 과정에서 "구현된 것까지만 정확히 요청해야 한다"는 지적을 받아,
**이번 티켓 범위 안에서 5개 API 전부 구현하는 것으로 확장했다.** 아래
"무엇을 할 것인가"는 확장 후 최종 범위를 반영한 것이다.

## 하지 않을 것

- 오늘 경기의 확정 공식 선발 라인업(스포츠투아이 유료 데이터)은 여전히
  범위 밖 - 이번 티켓은 "최근 라인업"(발표 전 추정치)만 다룬다.
- `ai/kbo-web-prototype`(Next.js 프로토타입) 쪽은 건드리지 않는다 -
  이번 티켓은 `ai/server`의 개발용 대시보드(`pregame.html`)까지만.

## 열린 질문

- 라인업 분석·키플레이어 API의 정확한 요청 파라미터(어떤 키로 gameId를
  넘기는지 등)와 응답 JSON 필드명은 구현 착수 시 Playwright로 실측해야
  확정된다 - 위 필드 설계(`LineupEntry`/`KeyPlayers`)는 화면에 렌더링된
  내용 기준의 잠정안이며, 실측 결과에 따라 조정될 수 있다.
