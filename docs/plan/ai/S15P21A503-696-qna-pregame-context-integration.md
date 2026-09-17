# S15P21A503-696 — qna_service에 사전요약 컨텍스트 연동 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-696](https://ssafy.atlassian.net/browse/S15P21A503-696) |
| 제목 | [AI] qna_service에 사전요약 컨텍스트 연동 |
| 브랜치 | `feature/S15P21A503-696-qna-pregame-context-integration` (S15P21A503-695 브랜치 위에서 분기 - 의존 관계) |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task) |
| 관련 | S15P21A503-695(이 작업이 의존, `blocks`로 연결됨) |
| 완료 기준 | 팀명 언급 없이 그 경기 관련 질문(예: "오늘 선발투수 누구야?")에 정확히 답한다 |

## 왜 이 작업이 필요한가

베팅 페이지(경기 상세, `/events/:id`) 챗봇이 팀명을 몰라도 그 페이지가 다루는
두 팀 기준으로 답해야 한다. S15P21A503-695에서 "사전요약을 저장하는 기능"을
만들었으니, 이제 `qna_service.py`가 그 저장된 걸 실제로 찾아서 답변에 쓰게
연결한다.

## 현재 상태

- `QnaRequest`(`models/qna.py`)에 **이미 `game_id` 필드가 선언돼 있지만 아무도
  안 쓴다** - `answer_question()`이 이 값을 읽지 않고, BE도 의도적으로 안 보내고
  있다(`be/src/clients/ai/adapters/http-ai.adapter.ts`의 주석 참고). 이번 작업은
  이 필드를 실제로 활용하는 것 - **새 필드를 만드는 게 아니라 기존 필드의
  방치를 푸는 것**이다.
- `team_a`/`team_b`는 신규 필드 - `/api/pregame`을 실시간 조회할 때 필요(그
  API 자체가 팀명을 파라미터로 받음, `game_id`로는 안 됨).
- S15P21A503-695가 만든 kbo-chatbot의 저장 엔드포인트(`POST /api/index`)와
  목록 조회(`GET /api/index`)는 있지만, **`game_id` 하나로 딱 찍어서 조회하는
  단건 조회 엔드포인트는 아직 없다** - 이번 티켓에서 추가한다.
- BE에 `game_id`(omit 해제)/`team_a`/`team_b` 추가를 요청하는 문서를 별도로
  전달했다(`Desktop/qna-team-context-필드추가-BE전달.md`) - 아직 BE 확인 전이라,
  로컬 테스트는 이 값들을 테스트 도구에서 직접 채워 넣는 방식으로 진행한다.

## 무엇을 할 것인가

### 1. `ai/kbo-chatbot` — 단건 조회 엔드포인트 추가

- `vector_store.py`에 `get_pregame_chunk(event_id: str) -> str | None` 추가 -
  `SELECT text FROM kbo_stats WHERE id = 'pregame-{event_id}'`.
- `server.py`에 `GET /api/index/{event_id}` 추가 - 있으면 텍스트 반환, 없으면 404.

### 2. `ai/server/.../models/qna.py`

- `QnaRequest`에 `team_a: str | None = None`, `team_b: str | None = None` 추가.
- 기존 `game_id` 필드의 주석("경기 화면에서 물어보는 경우에만 채워짐")은 이제
  실제로 읽힌다는 내용으로 갱신.

### 3. `ai/server/.../services/rag_client.py`

- `get_pregame_chunk(game_id: str) -> str | None` 추가 - kbo-chatbot의
  `GET /api/index/{event_id}` 호출, 실패/404면 `None` 반환(예외 던지지 않음,
  기존 `retrieve_chunks()`와 같은 폴백 스타일).
- `index_pregame_chunk(game_id: str, text: str, game_date: str) -> None` 추가 -
  `POST /api/index` 호출, 실패해도 조용히 무시(캐시 저장은 부가 기능이라 답변
  자체를 막으면 안 됨).

### 4. `ai/server/.../services/qna_service.py`

- `answer_question()`에서 `request.game_id`가 있으면:
  1. `rag_client.get_pregame_chunk(request.game_id)` 조회
  2. 있으면 → 그 텍스트를 evidence 맨 앞에 추가(질문 종류와 무관하게 항상 포함)
  3. 없고 `team_a`/`team_b`가 있으면 → `routers.pregame.get_pregame_brief(team_a,
     team_b)`를 직접 함수 호출해서 사전요약을 얻고, 이를 한 문단 텍스트로
     변환해 evidence에 추가 + `rag_client.index_pregame_chunk()`로 write-through
     저장(동기 처리 - 캐시 미스 때만 발생하는 경로라 약간의 지연은 감수)
- 사전요약 구조화 응답(`PregameBriefResponse`)을 한 문단 텍스트로 바꾸는 함수
  `_pregame_evidence_text()`를 `qna_service.py`(또는 `routers/pregame.py`)에
  추가 - 있는 필드만 자연스럽게 나열(팀 순위·최근 5경기·상대전적·선발투수·
  라인업·키플레이어 등, 없는 필드는 생략).

### 5. 로컬 테스트 도구

- 실제 서비스처럼 "경기를 선택하고 그 경기 기준으로 질문"하는 흐름을 눈으로
  볼 수 있는 HTML 테스트 페이지를 추가로 만든다(`Desktop/`) - 경기(팀 A/팀 B/
  game_id) 선택 UI + 그 값으로 `/qna`를 호출하는 채팅 UI. 다른 경기로 바꾸면
  그 경기 기준으로 답이 바뀌는 걸 확인할 수 있게.

## 검증

1. `game_id`로 미리 S15P21A503-695 도구로 사전요약을 저장해두고, `/qna`에 같은
   `game_id`로 "오늘 선발투수 누구야?" 질문 → 팀명 언급 없이 정확히 답하는지.
2. 캐시 미스(사전요약 저장 안 된 `game_id` + `team_a`/`team_b`만 있는 경우) →
   실시간 조회로 답이 나오고, 그 직후 pgvector에 저장됐는지(`GET /api/index`로
   확인) → 같은 질문 다시 하면 이번엔 캐시 히트로 빠르게 답하는지.
3. `game_id`/`team_a`/`team_b` 전부 없는 기존 호출(마이볼 등 일반 질문) - 기존
   동작 그대로 회귀 없는지.
4. 가드레일 회귀 확인 - 사전요약 정보가 evidence에 섞여도 승부예측/추천 표현이
   안 새어나가는지(-601/-625/-627/-668/-670/-671과 같은 패턴, 실제 GMS API로
   검증).
5. `uv run pytest -q`(`ai/server`) 전체 스위트, `uv run ruff check .`.

## 하지 않을 것

- write-through 저장을 비동기/백그라운드로 처리하지 않는다 - 캐시 미스 때만
  발생하는 드문 경로라 동기 처리로 충분하다고 보고, 필요성이 확인되면 나중에
  개선한다.
- BE의 `game_id`/`team_a`/`team_b` 전달 자체는 이 티켓 범위가 아니다(BE 파트
  작업, 별도 전달 문서로 요청함) - 로컬 테스트는 값을 직접 채워 넣는 방식으로
  진행한다.

## 열린 질문

- `_pregame_evidence_text()`의 문장 형식(어느 필드를 어떤 순서로 나열할지)은
  구현하면서 정한다 - 완료 기준(정확한 사실 답변)만 지키면 세부 문구는 자유.
- BE가 `game_id` 값으로 정확히 뭘 보낼지(자체 이벤트 PK vs KBO 경기 ID)는 아직
  확인 전 - 값 자체를 그대로 키로 쓰기만 하면 되므로 이 작업 자체를 막지는
  않지만, 확인되면 문서에 반영.
