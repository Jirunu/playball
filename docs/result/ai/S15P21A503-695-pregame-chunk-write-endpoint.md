# S15P21A503-695 — kbo-chatbot에 사전요약 청크 쓰기 엔드포인트 구현 (결과)

- **티켓**: [S15P21A503-695](https://ssafy.atlassian.net/browse/S15P21A503-695)
- **브랜치**: `feature/S15P21A503-695-pregame-chunk-write-endpoint`
- **계획 문서**: [plan/ai/S15P21A503-695-pregame-chunk-write-endpoint.md](../../plan/ai/S15P21A503-695-pregame-chunk-write-endpoint.md)
- **결과**: `kbo-chatbot`에 사전요약 청크를 저장하는 쓰기 엔드포인트(`POST /api/index`)를
  새로 만들었다. `event_id` 기준으로 upsert하고, 저장할 때마다 오늘 아닌 사전요약
  청크를 같이 정리한다. 로컬 pgvector로 저장·덮어쓰기·정리·동시 요청까지 전부
  실제로 호출해서 검증했다.

## 구조 — 무엇이 바뀌었는지

```
ai/kbo-chatbot/vector_store.py
  ├─ _ensure_table()              game_date DATE 컬럼 추가
  │                               (ALTER TABLE ... ADD COLUMN IF NOT EXISTS라
  │                                기존 운영 테이블에도 서비스 재시작 시 자동 적용됨)
  ├─ upsert_pregame_chunk()       신규 - 사전요약 청크 하나를 event_id 기준으로 upsert
  └─ cleanup_stale_pregame_chunks()  신규 - 오늘 아닌 category='pregame' 청크 삭제

ai/kbo-chatbot/server.py
  ├─ CORSMiddleware               신규 - 로컬 HTML(file://)에서 직접 테스트할 수 있게
  │                               허용(`kbo-scraper/schedule_server.py`와 동일 설정)
  └─ POST /api/index              신규 라우트 - 텍스트를 받아 임베딩 후 위 두 함수 호출
```

사용자가 직접 눈으로 확인할 수 있도록 로컬 테스트용 HTML 페이지도 만들었다:
`Desktop/사전요약-청크-저장-테스트.html` (기존 `Desktop/챗봇-로컬테스트.html`과 같은
패턴 - 서버 URL/입력값을 채우고 버튼으로 `POST /api/index`를 직접 호출).

## 그다음 코드 — 왜 이렇게 했는가

베팅 페이지(경기 상세) 챗봇이 팀명을 안 물어도 그 경기 기준으로 답하려면
`/api/pregame` 응답을 미리 저장해둬야 하는데, 저장(임베딩)하는 기능 자체가
`kbo-chatbot`에 없었다. 이 티켓은 그 저장 기능만 만든다 - 실제로 이 엔드포인트를
호출해서 챗봇 답변에 반영하는 로직은 후속 티켓(S15P21A503-696)에서 진행한다.

**청크 키를 `event_id`로 정한 이유**: 팀명+날짜 조합은 더블헤더(같은 두 팀이 하루
두 번 붙는 경우) 구분이 안 되는 문제가 있어, BE가 이미 다루는(`session_id =
${userId}:${eventId}`, `chatbot-screen-modes.md` 참고) `eventId`를 그대로
재사용하기로 했다 - 새 개념을 만들지 않고 BE가 이미 지불한 비용을 재사용.

**청소를 별도 배치 대신 upsert 시점에 같이 하는 이유**: 사전요약 호출 자체가
하루 1번이 원칙이라, 매번 새 청크를 쓸 때 "오늘 아닌 것들"을 같이 지우면
정확히 하루 1번(+실패 재시도分)만 실행되는 정리 작업이 되어 별도 크론/배치가
필요 없다.

**`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`로 계획을 바꾼 이유**: 원래 계획은
"EC2 운영 테이블에 사람이 직접 컬럼을 추가해야 한다"였는데, 구현 중 이 문장이
컬럼 유무와 무관하게 안전하게 반복 실행된다는 점을 활용해 `_ensure_table()`
안에 넣었다. 서비스가 뜰 때마다(로컬이든 EC2든) 자동으로 적용되어 별도 수동
마이그레이션 단계가 사라졌다 - 계획서에도 반영해뒀다.

`category`/`year`/`team`/`teamCode`/`player` 등 다른 카테고리가 쓰는 필터
컬럼은 사전요약 청크에서는 전부 NULL로 둔다 - 조회를 유사도 검색이 아니라
`event_id` 직접 매칭으로 할 계획(S15P21A503-696)이라 필요 없다.

## 검증 결과

로컬 pgvector(`ai/docker-compose.yml`, `ai-pgvector-1`)에 실제로 요청을 보내서 확인했다:

1. **저장**: 한글 텍스트 포함 사전요약을 `POST /api/index`로 보내고 `SELECT ...
   WHERE category='pregame'`로 정확히 저장됨을 확인.
   (참고: 이 환경의 Git Bash에서 `curl -d`로 한글이 포함된 JSON을 직접 넘기면
   인코딩이 깨져 파싱 에러가 남 - 파일로 저장해서 `--data-binary @file`로
   보내야 한다는 것을 확인함. 향후 같은 방식으로 테스트할 때 참고.)
2. **덮어쓰기**: 같은 `event_id`로 텍스트를 바꿔 다시 보냈을 때, 행이 늘지
   않고(`count=1` 유지) 텍스트만 갱신됨을 확인.
3. **정리(cleanup)**: 어제 날짜(`game_date = CURRENT_DATE - 1`)인 청크를 하나
   수동으로 만들어두고, 새 경기(다른 `event_id`)를 upsert했을 때 그 어제
   청크가 자동으로 삭제되고 응답의 `deleted_stale_ids`에 정확히 찍힘을 확인.
   오늘 날짜 청크 2개는 그대로 남음 - 삭제 조건이 정확히 `category='pregame'
   AND game_date < CURRENT_DATE`로만 좁혀져 있어 다른 카테고리·오늘 날짜는
   영향 없음.
4. **동시 요청**: `/api/retrieve`(읽기) 5개 + `/api/index`(쓰기) 1개를 동시에
   쏴서 전부 200 응답 확인 - 전역 psycopg 커넥션 하나를 공유하는 구조에서
   에러 없이 처리됨(가벼운 수준의 테스트, 아래 "남은 위험" 참고).
5. `python -m py_compile server.py vector_store.py` - 문법 오류 없음.
6. `ruff`는 `kbo-chatbot` 가상환경에 설치돼 있지 않아 실행 못 함(이 폴더에
   별도 lint 설정이 없음 - S15P21A503-670 결과 문서에서도 확인된 사실).

## 아직 안 끝난 것 / 남은 위험

- **동시성 테스트가 가벼운 수준이다** - 5개 동시 요청으로는 문제없었지만,
  실제 운영 트래픽 규모의 부하(수십~수백 동시 요청)에서 전역 커넥션 하나가
  버티는지는 확인 못 했다. 이번 기능(하루 1번 호출)의 실제 트래픽량을 고려하면
  급한 위험은 아니라고 판단.
- **접근 제어(인증)는 구현하지 않았다** - 계획서의 열린 질문 그대로 미해결.
  지금은 누구나 이 엔드포인트를 호출할 수 있다. 필요성이 확인되면 별도 작업.
- **EC2 실제 반영은 배포 후 확인 필요** - `ALTER TABLE ... ADD COLUMN IF NOT
  EXISTS`가 자동 적용되긴 하지만, 실제 EC2 배포·재시작 후 `game_date` 컬럼이
  진짜로 생겼는지, 기존 데이터가 안 깨졌는지는 배포 시점에 별도 확인이 필요.
- **이 엔드포인트를 실제로 호출해서 챗봇 답변에 반영하는 것은 이 티켓 범위가
  아니다** - S15P21A503-696에서 진행 예정.
