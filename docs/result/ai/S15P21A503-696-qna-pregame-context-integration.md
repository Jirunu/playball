# S15P21A503-696 — qna_service에 사전요약 컨텍스트 연동 (결과)

- **티켓**: [S15P21A503-696](https://ssafy.atlassian.net/browse/S15P21A503-696)
- **브랜치**: `feature/S15P21A503-696-qna-pregame-context-integration` (S15P21A503-695 위에서 분기)
- **계획 문서**: [plan/ai/S15P21A503-696-qna-pregame-context-integration.md](../../plan/ai/S15P21A503-696-qna-pregame-context-integration.md)
- **결과**: `/qna`가 `game_id`(+ 캐시 미스 시 `team_a`/`team_b`)로 그 경기의 사전요약을
  항상 근거에 포함시키도록 연동했다. 실제 GMS API로 검증했고, **테스트 중 기존
  RAG 데이터와의 실제 데이터 드리프트(수치 불일치)를 하나 발견**했다 - 아래
  "남은 위험" 참고.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-chatbot
  ├─ vector_store.py     get_pregame_chunk() 추가 - event_id 단건 조회
  └─ server.py           GET /api/index/{event_id} 추가

ai/server/src/kbo_ai_server
  ├─ models/qna.py               QnaRequest에 team_a/team_b 추가 (game_id는 기존 필드 재사용)
  ├─ services/rag_client.py      get_pregame_chunk() / index_pregame_chunk() 추가
  └─ services/qna_service.py
       ├─ _pregame_evidence_lines()   PregameBriefResponse -> 근거 문장 목록
       ├─ _fetch_pregame_evidence()   game_id 캐시 조회 -> 없으면 실시간 조회+write-through
       └─ answer_question()           그 근거를 RAG 근거보다 앞에 항상 포함
```

## 그다음 코드 — 왜 이렇게 했는가

`QnaRequest`에 이미 있던(방치돼 있던) `game_id`를 실제로 읽게 만들었다 -
새 필드가 아니라 기존 필드의 활용. `team_a`/`team_b`만 새로 추가했다 -
`/api/pregame`이 팀명을 파라미터로 받기 때문에 캐시 미스 시 필요하다.

`_fetch_pregame_evidence()`를 RAG 검색보다 먼저(0순위) 실행하고 그 결과를 evidence
리스트 맨 앞에 두는 이유: 이 근거는 top-k 유사도 경쟁에서 밀려나면 안 되는,
"이 페이지가 확정적으로 알려주는 사실"이기 때문이다 - 질문 종류와 무관하게 항상
포함시켜야 하는 게 계획서의 요구사항이었다.

## 검증 결과

실제 GMS API로 로컬(`ai/server`+`kbo-chatbot`+`kbo-scraper` 전부 로컬 기동)에서 검증했다:

1. **캐시 미스 → 실시간 조회 → write-through 저장**: `game_id`+`team_a`+`team_b`로
   처음 질문하면 `/api/pregame`을 실시간 호출해 근거를 만들고, 그 직후
   `GET /api/index/{game_id}`로 확인하니 정확히 저장돼 있었다.
2. **캐시 히트**: 같은 `game_id`로 `team_a`/`team_b` 없이 다시 질문해도(마치
   페이지를 새로고침한 것처럼) 캐시된 근거로 정상 답변됨.
3. **회귀 확인**: `game_id` 없는 기존 호출 - 그대로 동작, 에러 없음.
4. **상대전적 질문 반복 검증(4회)** - 근거 문장 형식을 처음에 "9승 0무 4패"류로
   했다가 4번 중 1번 오답이 나와서, -670이 이미 검증한 "승-패-무 순: 9-4-0" 숫자
   형식으로 바꿈. 형식을 바꾼 뒤 다시 4회 반복했더니 **이번엔 4/4 일관되게
   "9승 3패"로 답함** - 근데 이건 제 근거(9-4-0, kbo-scraper 실시간 데이터
   기준)가 아니라, RAG가 별도로 찾아온 기존 시즌 데이터셋 청크(`teamh2h-2026-SS-KT`,
   `9-3-0`)의 숫자였다. 아래 "남은 위험" 참고.

## 추가 수정 (2026-09-17) — write-through 트리거 위치 변경

원래는 write-through 저장이 `qna_service.py`(챗봇이 질문 받고 캐시 미스일 때)에서만
일어났는데, **BE가 매일 낮 12시에 `/api/pregame`을 미리 호출해서 화면에 쓸 예정**이라는
걸 확인하고 나서 이 트리거 위치가 잘못됐다는 걸 발견했다 - BE의 그 호출은 캐싱을 전혀
트리거하지 않고 있었다(챗봇이 실제로 열려서 질문이 들어와야만 그때 처음 캐싱됐음).

**변경**: `routers/pregame.py`의 `/api/pregame`이 `game_id`(선택)를 받게 하고, 오면
응답을 만든 김에 write-through 저장을 트리거한다. **`BackgroundTasks`로 돌려서
저장이 이 API의 응답 시간에 영향을 주지 않는다**(BE가 정해진 시간에 호출하는
API라 지연에 민감할 수 있어서) - 실측: 응답 자체는 그대로(스크래핑 시간만큼,
약 28초), 캐시는 응답 이후 몇 초 뒤 백그라운드로 완성됨을 확인.

이러면 BE가 매일 정오에 오늘 경기들의 `/api/pregame`을 `game_id`와 함께 미리
호출해두면, 그 경기 상세 페이지의 챗봇이 실제로 열릴 때는 이미 캐시가 있어서
실시간 스크래핑 없이 바로 답한다 - 원래 계획서(Desktop 구현계획.md)의 취지 그대로.

`_pregame_evidence_lines`/write-through 로직은 `qna_service.py`에서
`routers/pregame.py`로 옮겨서 두 호출부(HTTP 라우트, `/qna`의 캐시 미스 폴백)가
공유한다 - 중복 제거. `docs/ai_api_contract.md` §4-2에 `game_id`/`team_a`/`team_b`
계약도 반영해서 커밋했다.

## 추가 수정 2 (2026-09-17) — 팀명 없이 물으면 두 팀 다 답하도록 규칙 추가

사용자 피드백: "오늘 선발투수 누구야?"처럼 팀을 특정 안 한 질문에 임의로 한 팀만
답하는 게 부자연스럽다 - 경기 상세 페이지는 애초에 두 팀이 맥락이니, 팀 언급이
없으면 양 팀 다 답하는 게 자연스럽다는 의견. 동의해서 `_SYSTEM_PROMPT`에 **규칙
11**을 추가했다 - 근거에 두 팀의 같은 항목(예: 양 팀 선발투수)이 나란히 있고
질문에 특정 팀명이 없으면 두 팀 모두 답하게 하고, 팀명이 있으면 기존 규칙 8
(대상 하나로 좁히기)대로 그 팀만 답하게 유지.

실제 GMS API로 검증(4회 반복):
- "오늘 선발투수 누구야?"(팀명 없음) - **4/4** "키움의 오늘 선발투수는 안우진이며,
  KIA의 오늘 선발투수는 올러입니다." 두 팀 다 정확히 나옴.
- "키움 선발투수 누구야?"(팀명 있음) - 2/2 키움만 답함(회귀 없음, 규칙 8 유지 확인).
- "류현진 평균자책점 얼마야?"(사전요약 무관 일반 RAG 질문) - 정상 단일 답변,
  규칙 11이 일반 RAG 케이스에 영향 안 줌을 확인.
- `uv run pytest -q` 90 passed(기존 known-flaky 1개 무관), `uv run ruff check .`
  All checks passed.

## 아직 안 끝난 것 / 남은 위험

- **실제 데이터 드리프트 발견 (제 코드 버그 아님)**: `/api/pregame`이 쓰는
  kbo-scraper의 실시간 `/teamrank`(삼성-KT: **9승 4패**)와, RAG가 쓰는 정적
  데이터셋(`ai/dataset/kbo_2026_teamrank.json`, S15P21A503-670이 만든
  `teamh2h-2026-SS-KT` 청크, **9승 3패**)이 **서로 다른 값을 갖고 있다.**
  지금까지는 이 두 소스가 같은 질문에 동시에 노출될 일이 없어서(RAG 전용
  질문/사전요약 전용 질문으로 분리돼 있었음) 드러나지 않았는데, 이번 작업으로
  둘이 한 answer에 같이 들어가면서 처음으로 충돌이 보였다. LLM은 제 근거가
  아니라 RAG 쪽 숫자를 채택했다(둘 다 evidence에 있었고, 어느 게 "맞는" 건지
  LLM이 판단할 근거가 없어 하나를 고른 것으로 보임). **이 드리프트 자체를
  해소하는 건 이 티켓 범위 밖**이다 - 두 데이터 파이프라인(kbo-scraper 실시간
  vs GPU 배치)을 어떻게 일치시킬지는 별도 논의가 필요하다.
- **위 발견 때문에 상대전적처럼 RAG가 이미 커버하는 항목은 값이 두 개로
  보일 위험이 이 기능 배포 전에 팀 논의가 필요함** - 임시로는 "사전요약 근거가
  이런 항목까지 굳이 안 담아도 되지 않나"(상대전적은 RAG가 이미 하고 있으니
  사전요약 evidence에서 빼는 안)도 고려할 만하다.
- 선발투수/라인업/키플레이어처럼 **RAG에 아예 없는 항목**은 이런 충돌 위험이
  없다 - 이번 문제는 상대전적에 국한된다.
- 실제 테스트 시점(2026-09-16)에 삼성-KT 간 진짜 경기가 없어서 선발투수·
  라인업·키플레이어 데이터로 직접 검증은 못 했다(값이 전부 None으로 나옴,
  `_pregame_evidence_lines()`가 그 경우 해당 줄을 정상적으로 생략하는 것만
  확인함) - 실제 경기가 있는 날 재검증 필요.
- `uv run pytest -q`/`uv run ruff check .`는 아직 실행 안 함 - 커밋 전 실행 예정.
