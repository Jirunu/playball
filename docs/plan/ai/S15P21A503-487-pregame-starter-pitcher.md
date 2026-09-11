# S15P21A503-487 — /api/pregame 사전 요약에 실제 선발투수 이름 연결 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-487](https://ssafy.atlassian.net/browse/S15P21A503-487) |
| 제목 | [AI] /api/pregame 사전 요약에 실제 선발투수 이름 연결 |
| 브랜치 | `fix/S15P21A503-474-news-team-attribution` (이어서 작업, 별도 브랜치 안 팜) |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 완료 기준 | 홈/원정 어느 쪽으로 팀을 넣어도 각 팀 `news_summary`에 해당 팀 선발투수 이름만 정확히 매칭되어 나온다(상대팀 선발투수 이름이 섞이지 않음). |

## 왜 이 작업이 필요한가

[S15P21A503-474](../result/ai/S15P21A503-474-news-team-attribution.md) 5차 트리밍 작업
이후에도 `news_summary`가 선발투수를 "두산의 선발 투수가 출전할 예정이며"처럼
**이름 없이** 뭉뚱그려 언급했다. 뉴스 스니펫에는 애초에 그날 선발투수 이름이
안 나오는 경우가 많아 트리밍만으로는 해결이 안 된다 — 별도 데이터 소스가 필요하다.

`ai/kbo-scraper`/`ai/dataset`에는 선발 라인업 데이터가 없다(`ai/CLAUDE.md`에도
"선발 라인업: 확보 불가 — 스포츠투아이 유료 라이선스 영역, MVP 범위에서 완전히
제외"로 명시돼 있음). 그런데 사용자의 별도 개인 프로젝트 `C:/workspace/kbo-cli`
(무관한 개인 오픈소스, KBO 중계 TUI)에 Naver Sports 비공식 API로 선발투수 이름을
가져오는 동작하는 코드(`fetchGameBasic`)가 이미 있었고, 같은 로직을 포팅한
`ai/kbo-web-prototype`에는 이 함수만 빠져 있었다는 것을 확인했다. 이 엔드포인트가
실제로 선발투수 이름(`homeStarterName`/`awayStarterName`)을 제공하므로, "확보
불가"였던 제약이 더 이상 유효하지 않다.

## 현재 상태

- `ai/kbo-web-prototype/lib/kbo/api.ts`에 일정 목록 조회(`fetchSchedule`)만 있고
  경기 상세(`fetchGameBasic`, 선발투수 포함)는 없다.
- `ai/server`의 `news_extraction_service.extract_team_info()`는 선발투수 정보를
  받는 파라미터 자체가 없다.

## 무엇을 할 것인가

1. `ai/kbo-web-prototype/lib/kbo/api.ts`에 `kbo-cli`의 `fetchGameBasic` 구현을
   포팅한다 (`GET /schedule/games/{gameId}`, User-Agent 기존 것 재사용).
2. `ai/kbo-web-prototype/app/api/relay/[gameId]/route.ts`에서 기존 목록 조회
   결과(`sched`, 선발투수 없음) 대신 `fetchGameBasic` 결과로 보강하되, 실패 시
   `sched`로 폴백한다(`kbo-cli`와 동일 패턴, 다른 자동 수집 실패 폴백 원칙과 일치).
3. `ai/server/src/kbo_ai_server/routers/pregame.py`에 `_fetch_starters(team_a,
   team_b) -> tuple[str|None, str|None]`을 추가한다. Naver 일정 목록에서 오늘
   날짜 + 두 팀 조합으로 경기를 찾고, 그 경기의 상세 엔드포인트를 호출해
   `homeStarterName`/`awayStarterName`을 가져온다. **홈/원정 매핑이 절대 바뀌면
   안 되므로**, 상세 응답의 `homeTeamName`이 `team_a`와 일치하는지로 판별해서
   반환 순서(`starter_a`, `starter_b`)를 맞춘다. 실패 시 `(None, None)`.
4. `news_extraction_service.extract_team_info()`에 `starter: str | None = None`
   파라미터를 추가해 프롬프트 payload와 시스템 프롬프트에 반영한다 — 있으면
   자연스러운 문장으로 포함하고, 없으면 언급하지 않는다(지어내지 않음).
5. `get_pregame_brief()`에서 `_fetch_starters` 호출 결과를 양쪽
   `extract_team_info` 호출에 각각 넘긴다.

## 검증

1. 단위 테스트 — `_fetch_starters`의 홈/원정 매핑이 `team_a`/`team_b` 순서와
   무관하게 항상 올바른지(핵심 위험), 경기를 못 찾거나 HTTP 에러일 때
   `(None, None)`으로 폴백하는지.
2. 기존 `test_pregame_router.py`의 조립 테스트들을 새 시그니처에 맞게 갱신.
3. **실측 재검증이 핵심**: 로컬 `ai/server`에 실제 호출(`GET /api/pregame?
   team_a=두산&team_b=키움`)해서 두 팀 요약에 각자의 실제 선발투수 이름이
   정확히 나오는지, 서로 바뀌어 나오지 않는지 확인한다.

## 하지 않을 것

- `relay` 엔드포인트의 승률(`metricOption.homeTeamWinRate` 등) 필드는 어떤 경우에도
  가져오거나 노출하지 않는다 — `ai/CLAUDE.md`의 "승패 예측·확률 단정 금지" 원칙 위반.
- 선발투수 정보가 없는 경우(경기 전날 등) 억지로 추측하지 않는다 — 언급을 생략한다.
- `kbo-web-prototype`의 실시간 중계 화면 디자인 등 이번 티켓과 무관한 부분은
  건드리지 않는다.

## 열린 질문

없음.
