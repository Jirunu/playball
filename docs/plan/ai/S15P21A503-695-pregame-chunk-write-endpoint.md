# S15P21A503-695 — kbo-chatbot에 사전요약 청크 쓰기 엔드포인트 구현 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-695](https://ssafy.atlassian.net/browse/S15P21A503-695) |
| 제목 | [AI] kbo-chatbot에 사전요약 청크 쓰기 엔드포인트 구현 |
| 브랜치 | `feature/S15P21A503-695-pregame-chunk-write-endpoint` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task - 이 프로젝트에 에픽 계층 자체가 아직 없음) |
| 관련 | S15P21A503-696(이 작업에 의존, `blocks`로 연결됨) |
| 완료 기준 | 새 엔드포인트로 사전요약 텍스트를 보내면 pgvector에 upsert되고, 오늘 아닌 pregame 청크는 자동 삭제된다 |

## 왜 이 작업이 필요한가

베팅 페이지(경기 상세, `/events/:id`)의 챗봇이 팀명을 언급 안 해도("오늘 선발투수
누구야?") 그 페이지가 다루는 두 팀 기준으로 답해야 한다. 이걸 위해 `/api/pregame`
응답을 챗봇이 항상 근거로 쓸 수 있게 미리 저장해둬야 하는데, 저장하려면 텍스트를
임베딩(벡터로 변환)해야 하고 이 기능은 지금 `kbo-chatbot`에만 있다 - 근데 "저장해줘"라는
요청을 받는 기능 자체가 없다. 이걸 새로 만드는 작업이다.

이 작업 전 검토한 대안(EC2 임베딩 없이 직접 컨텍스트 주입, GPU 자체 임베딩, 작업 큐
방식)과 비교·평가한 내용은 `Desktop/사전요약-챗봇반영-방식-비교.md` 참고 - 이 문서
기준으로 "EC2 자체 임베딩"으로 팀이 결정했다.

## 현재 상태

- `ai/kbo-chatbot/server.py`에는 `/api/chat`, `/api/retrieve` 두 엔드포인트만 있다 -
  둘 다 읽기 전용(질문 임베딩 → 검색). 쓰기 엔드포인트 없음.
- `ai/kbo-chatbot/vector_store.py`의 `upsert()`는 이미 있고 재사용 가능하다. 다만
  테이블(`kbo_stats`) 스키마에 `id/text/embedding/category/year/team/teamCode/player`만
  있고, "그 청크가 며칠 경기 것인지" 저장할 날짜 컬럼이 없다.
- `Dockerfile` 주석에 "이 컨테이너는 질문 하나씩 임베딩하는 검색 전용 역할만 한다"고
  명시돼 있음 - 쓰기 기능 추가는 이 역할 경계를 의도적으로 넓히는 것.
- EC2 실제 운영 pgvector 테이블은 이미 존재하는 상태라, 코드의 `CREATE TABLE IF NOT
  EXISTS`만으로는 새 컬럼이 자동으로 안 생긴다 - 별도 마이그레이션 필요.
- 사전요약(`/api/pregame`) 호출은 하루 1번이 원칙(실패 시 재시도) - 이 엔드포인트가
  받는 트래픽도 그 빈도에 맞춰 적을 것으로 예상.

## 무엇을 할 것인가

### 1. `ai/kbo-chatbot/vector_store.py`

- `_ensure_table()`에 `game_date DATE` 컬럼 추가(신규 설치 기준. 기존 운영 테이블은
  아래 4번 마이그레이션으로 별도 반영).
- `upsert_pregame_chunk(event_id: str, text: str, vector: list[float], game_date: str)`
  함수 추가(또는 기존 `upsert()`를 그대로 재사용하고 호출부에서 `category='pregame'`,
  `id=f"pregame-{event_id}"`로 행을 구성 - 구현 시 더 단순한 쪽으로 결정).
- `cleanup_stale_pregame_chunks()` 함수 추가: `DELETE FROM kbo_stats WHERE
  category='pregame' AND game_date < CURRENT_DATE`. 새 청크 upsert 직후 호출한다.

### 2. `ai/kbo-chatbot/server.py`

- `POST /api/index` 라우트 신설. 요청 바디: `{"event_id": str, "text": str, "game_date": str}`.
  처리: `embed_batch([text])` → `vector_store`에 upsert → `cleanup_stale_pregame_chunks()` 호출.
  응답: 성공 여부만(`{"ok": true}`).
- 인증/접근 제어는 열린 질문으로 남김(아래 참고) - 우선 내부 호출 전제로 구현하고
  필요성이 확인되면 추가.

### 3. 동시성 확인

- `vector_store.py`의 전역 psycopg 커넥션(`_conn`)에 읽기(`/api/retrieve`)와 쓰기가
  동시에 몰릴 때 문제없는지 로컬에서 간단한 동시 요청 부하 테스트로 확인한다
  (예: `/api/retrieve` 여러 개 + `/api/index` 하나를 동시에 쏴보기).

### 4. EC2 운영 DB 마이그레이션 — 별도 수동 작업 불필요로 변경

- 계획 당시엔 사람이 직접 `ALTER TABLE`을 실행해야 한다고 봤으나, 구현하면서
  `_ensure_table()` 안에 `ALTER TABLE {TABLE_NAME} ADD COLUMN IF NOT EXISTS
  game_date DATE`를 넣는 쪽으로 바꿨다 - 이 문장은 컬럼이 이미 있든 없든
  안전하게 반복 실행 가능해서, 서비스가 시작할 때마다(로컬이든 EC2든) 자동으로
  적용된다. **별도 수동 마이그레이션 단계가 사라졌다.**

## 검증

1. 로컬(`ai/docker-compose.yml` pgvector)에서 `POST /api/index`로 텍스트 하나 보내고
   `SELECT * FROM kbo_stats WHERE category='pregame'`로 저장 확인.
2. 같은 `event_id`로 두 번 보내서 upsert(덮어쓰기)가 되는지, 다른 `event_id`는
   별도 행으로 쌓이는지 확인.
3. `game_date`를 어제 날짜로 넣은 행을 하나 만들어두고, 새 요청을 보냈을 때 그 행이
   삭제되는지 확인(청소 로직 검증).
4. 동시 요청 부하 테스트(위 3번) 결과 에러 없는지 확인.
5. `python -m py_compile` 또는 동등한 문법 확인(이 저장소에 kbo-chatbot 전용 테스트
   스위트 없음, S15P21A503-670 결과 문서에서도 확인된 사실).

## 하지 않을 것

- 인증/권한 체계를 새로 설계하지 않는다 - 우선 내부 호출 전제로 구현하고, 필요성이
  분명해지면 별도 작업으로 진행한다.
- `qna_service.py`가 이 엔드포인트를 실제로 호출하는 로직은 이 티켓 범위가 아니다
  (S15P21A503-696에서 진행, 이 티켓이 그 작업을 막는다 - `blocks` 링크로 연결됨).
- "하루 1번 호출"을 누가 트리거하는지(FE 페이지 진입 시점 vs 별도 스케줄)는 이
  티켓 범위 밖이다 - 엔드포인트 자체는 호출 주체와 무관하게 동작하도록 만든다.

## 열린 질문

- `POST /api/index`에 최소한의 접근 제어(예: 내부 전용 헤더 검증)가 필요한지 - 같은
  EC2 내부 통신이면 지금은 없어도 될 것 같으나 확정 필요.
- 엔드포인트 이름(`/api/index`)이 최종인지 - 구현 중 더 명확한 이름이 떠오르면 변경
  가능.
