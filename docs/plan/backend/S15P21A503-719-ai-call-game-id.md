# [S15P21A503-719] AI 호출에 경기 식별자(`game_id`) 전달 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-719](https://ssafy.atlassian.net/browse/S15P21A503-719) `[BE] AI 호출에 경기 식별자(game_id) 전달` |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 브랜치 | `feature/S15P21A503-719-ai-call-game-id` (`develop` 기준) |
| 담당 | 조은진 (BE) |
| 관련 | [S15P21A503-696](https://ssafy.atlassian.net/browse/S15P21A503-696) `[AI] qna_service에 사전요약 컨텍스트 연동` (**완료** — 이 티켓이 받는 쪽) · [S15P21A503-674](https://ssafy.atlassian.net/browse/S15P21A503-674) (같은 함수를 고쳤다, **머지됨**) · [S15P21A503-504](https://ssafy.atlassian.net/browse/S15P21A503-504) (정오 수집 잡) |

**완료 기준** (티켓 원문)

- `/qna` 요청 바디에 `game_id`·`team_a`·`team_b`가 실린다 (경기 연결이 없는 이벤트면 셋 다 생략)
- `/api/pregame` 요청에 `game_id` 쿼리가 실린다
- `pnpm lint` · `pnpm typecheck` · `pnpm test` 통과

> ✅ **선행 조건 확인됨.** 티켓 비고의 *"674 머지 후 착수"* 는 충족됐다 — `develop`(`22d55bd5`)에 674(`9e808416`)와 682(`22d55bd5`)가 둘 다 들어와 있다.

---

## 1. 왜 이 작업이 필요한가

**AI 는 이미 `game_id` 를 읽는데 BE 가 안 보낸다.** S15P21A503-696 이 AI 쪽에 캐시 경로를 깔아 놓았고, 그 경로의 입구가 `game_id` 하나다. 지금은 그 값이 항상 비어 있어서 **깔아 둔 길이 한 번도 안 밟힌다.**

구체적으로 `qna_service._fetch_pregame_evidence()` 의 첫 줄이 이렇다.

```python
if not request.game_id:
    return []
```

경기 상세 화면에서 *"오늘 선발 누구야?"* 를 물어도 그 경기의 사전요약이 근거에 안 들어간다. 사전 정보는 **경기당 한 번 수집해서 `ai_contents` 에 이미 갖고 있는 값**인데, 챗봇은 그것을 못 보고 RAG·웹 검색만으로 답하는 셈이다.

같은 이유로 `/api/pregame` 의 write-through 저장도 안 돈다. 라우터가 `if game_id:` 일 때만 백그라운드로 캐시를 채우는데(`routers/pregame.py:497`), BE 의 정오 수집 잡이 그 쿼리를 안 실어서 **캐시를 채우는 유일한 예정 경로가 죽어 있다.**

정리하면 **BE 가 네 글자(`game_id`)를 안 보내서 AI 쪽 기능 하나가 통째로 잠들어 있다.** 이 티켓은 그 값을 채워 보내는 것 하나다.

---

## 2. 현재 상태

### 2-1. 값이 흐르는 경로 (지금)

```text
[정오 수집 잡]  PregameCollectWorker.collectOne(game)
  └─ AiPort.fetchPregameBrief({ awayTeam, homeTeam })        ← gameId 가 없다
     └─ GET /api/pregame?team_a=..&team_b=..                 ← game_id 쿼리 없음
        └─ AI: if game_id:  … write_through_pregame_cache()   ✗ 안 탄다

[챗봇]  BettingEventAiService.askQuestion(rawId, userId, body)
  └─ AiPort.askQuestion({ question, sessionId })             ← gameId·팀명이 없다
     └─ POST /qna { question, session_id }                    ← game_id 없음
        └─ AI: if not request.game_id: return []              ✗ 사전요약이 근거에서 빠진다
```

### 2-2. 지금 코드의 자리

| 파일 | 지금 |
|---|---|
| [`clients/ai/ai.port.ts`](../../../be/src/clients/ai/ai.port.ts) | `FetchPregameBriefParams` 는 `awayTeam`·`homeTeam` 둘, `AskQuestionParams` 는 `question`·`sessionId` 둘 |
| [`clients/ai/adapters/http-ai.adapter.ts`](../../../be/src/clients/ai/adapters/http-ai.adapter.ts) `askQuestion` | 본문에 `game_id` 를 **일부러 안 싣고**, 그 이유를 주석으로 적어 뒀다 — *"AI 가 선언만 해 두고 `answer_question` 이 읽지 않는다"*. **696 이 그 전제를 깼다.** 주석이 지금은 틀린 말이다 |
| 같은 파일 `fetchPregameBrief` | `team_a`·`team_b` 쿼리만 붙인다 |
| [`modules/kbo-games/pregame-collect.worker.ts`](../../../be/src/modules/kbo-games/pregame-collect.worker.ts) `collectOne` | `game.id` 를 갖고 있는데 AI 로는 팀명만 넘긴다 (`gameKey` 로 DB 에만 쓴다) |
| [`modules/betting-events/betting-event-ai.service.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.ts) `askQuestion` | 이벤트 존재 확인에 `select: { id: true }` 만 한다 — **경기 연결을 안 읽는다.** 같은 파일의 `getPregameBrief` 는 `select: { kboGame: { select: { id: true } } }` 로 이미 읽고 있다 |
| [`clients/ai/adapters/fallback-ai.adapter.ts`](../../../be/src/clients/ai/adapters/fallback-ai.adapter.ts) | 인자를 안 보거나 팀명만 본다 — **고칠 것이 없다** |

### 2-3. AI 쪽이 기대하는 모양 (`-696` 머지분)

| | 타입 | 필수 | 없을 때 |
|---|---|---|---|
| `POST /qna` `game_id` | `str \| None` | 선택 | 사전요약 근거를 통째로 건너뛴다 |
| `POST /qna` `team_a` / `team_b` | `str \| None` | 선택 | **캐시 미스일 때만** 쓰인다. `game_id` 없이 오면 조용히 무시 |
| `GET /api/pregame` `game_id` | `str \| None` | 선택 | write-through 저장을 건너뛴다 |

**`eventId` 가 아니라 `kboGame.id` 다** (계약 §4-2 가 명시). 두 경로가 **같은 문자열**을 키로 써야 캐시가 맞는다 — 정오 잡이 `/api/pregame?game_id=42` 로 저장한 것을 챗봇이 `{"game_id": "42"}` 로 찾는다.

---

## 3. 무엇을 할 것인가

### 3-0. 결정한 것 세 가지

**(1) `FetchPregameBriefParams.gameId` 는 필수로 넣는다.**
부르는 곳이 `collectOne` 하나뿐이고 거기서 `game.id` 는 항상 있다. 선택으로 두면 "안 보내도 되는 호출"이 있다는 뜻이 되는데 그런 호출이 없다. 반대로 `AskQuestionParams` 쪽은 **선택**이다 — 관리자가 손으로 만든 이벤트에는 경기가 안 붙어 있다.

**(2) `/qna` 로 갈 셋은 평평한 필드 셋이 아니라 `game` 객체 하나로 받는다.** (2026-09-17 확정)

```ts
export interface AskQuestionParams {
  question: string;
  sessionId: string;
  /** 경기가 붙은 이벤트에서만 채운다 — `bettingEvent.kboGame` 을 그대로 넘긴다. */
  game?: { id: bigint; awayTeam: string; homeTeam: string };
}
```

`gameId?`·`teamA?`·`teamB?` 셋을 나란히 두는 것보다 **막아 주는 것이 둘 더 있다.**

1. **`eventId` 를 넣는 실수가 컴파일 에러가 된다.** `askQuestion` 안에는 `eventId` 가 바로 옆에 있고 세션 키가 이미 그것을 쓴다(`${userId}:${eventId}`) — `gameId: string` 이면 타입이 안 막는다. 객체 모양이면 `bigint` 를 그 자리에 못 넣는다. 호출부는 `game: event.kboGame ?? undefined` 한 줄이다.
2. **"셋 다 보내거나 셋 다 생략" 이 규칙에서 구조가 된다.** 한 덩어리라 쪼개서 보낼 수가 없다. 지킬 규칙이 하나 없어진다.

`bigint → string` 변환은 **어댑터가 한다.** 셋 중 `id` 만 따로 문자열로 바꿔 넘기면 위 1번이 다시 열린다 (`FetchPregameBriefParams` 는 반대다 — §3-1 참고).

티켓 완료 기준의 *"경기 연결이 없는 이벤트면 셋 다 생략"* 은 그대로 지켜진다. AI 가 `team_a`/`team_b` 만 온 경우를 조용히 무시하므로 섞어 보낼 이유도 없다.

**(3) `AI_TIMEOUT_MS`(15초)는 이번에 안 건드린다.** (2026-09-17 확정)
`team_a`/`team_b` 를 같이 보내면 캐시 미스일 때 챗봇 응답이 15초를 넘을 수 있다 — 근거와 대안은 §6-1 에 남겼다. **AI 가 요구하는 값은 일단 다 보내고, 실제로 타임아웃이 잦은 것으로 드러나면 그때 상향한다.** 미리 올리면 근거 없이 정한 숫자가 화면이 기다리는 시간으로 굳는다.

### 3-1. 파일별 변경

| 파일 | 무엇을 |
|---|---|
| `clients/ai/ai.port.ts` | `FetchPregameBriefParams` 에 `gameId: string` 추가. `AskQuestionParams` 에 `game?: { id, awayTeam, homeTeam }` 추가 — `kboGame` 이라는 것을 주석으로 못 박는다 (§3-0 (2)) |
| `clients/ai/adapters/http-ai.adapter.ts` | `fetchPregameBrief`: `url.searchParams.set('game_id', params.gameId)`. `askQuestion`: `game` 이 있을 때만 세 키(`game_id`·`team_a`·`team_b`)를 본문에 얹고 `id` 를 여기서 문자열로 바꾼다. **틀린 주석을 고친다** (§2-2) |
| `modules/kbo-games/pregame-collect.worker.ts` | `fetchPregameBrief` 호출에 `gameId: game.id.toString()` 추가 |
| `modules/betting-events/betting-event-ai.service.ts` | 이벤트 조회 `select` 를 `{ id: true, kboGame: { select: { id: true, awayTeam: true, homeTeam: true } } }` 로 넓히고, `game: event.kboGame ?? undefined` 로 넘긴다 |

**`bigint → string` 변환 자리가 두 호출에서 갈린다 — 의도한 것이다.**

- `askQuestion` 은 **어댑터가** 바꾼다. 포트가 `bigint` 를 받아야 `eventId` 가 못 들어온다 (§3-0 (2)).
- `fetchPregameBrief` 는 **부르는 쪽이** 바꿔 `string` 으로 넘긴다. 저쪽은 `collectOne(game)` 안에 `game` 밖에 없어 헷갈릴 값이 아예 없고, 그 계약이 `chain` 포트들이 ID 를 문자열로 받는 것과 같은 모양이다. **여기서 굳이 `bigint` 로 바꾸면** 안 해도 될 포트 계약 변경이 하나 는다 (§2-3 최소 변경).

### 3-2. 테스트

| 파일 | 무엇을 |
|---|---|
| `clients/ai/adapters/http-ai.adapter.spec.ts` | `/api/pregame` 쿼리에 `game_id` 가 실리는지 (`:194` 근처). `/qna` 본문 기대값을 다섯 키로 바꾸고 (`:821` 의 *"question 과 session_id 만 보낸다"* 케이스가 뒤집힌다), **`game` 없이 부르면 세 키가 안 실리는** 케이스를 새로 넣는다 |
| `modules/kbo-games/pregame-collect.worker.spec.ts` | 호출 인자 기대값(`:251`)에 `gameId` 추가 |
| `modules/betting-events/betting-event-ai.service.spec.ts` | `makeService` 의 `event` 목에 `kboGame` 을 태우고, ① 경기가 붙은 이벤트는 `game` 을 넘긴다 ② 경기가 없는 이벤트(`kboGame: null`)는 안 넘긴다 — 두 케이스 |

⚠️ **①의 픽스처에서 `eventId` 와 `kboGame.id` 를 다른 숫자로 쓴다** — 예: `event: { id: 12n, kboGame: { id: 42n, … } }`, 기대 `game_id`= `'42'`. 기존 스펙은 이벤트 ID 하나(`12n`)만 쓰는데, 경기 ID 를 같은 숫자로 두면 **`eventId` 를 보내는 버그가 테스트를 통과한다.** §6-2 가 말하는 실수가 바로 그것이라, 숫자를 갈라 두는 것이 그 자리의 방어다.

### 3-3. 문서

[`docs/ai_api_contract.md`](../../../docs/ai_api_contract.md) §4-2 의 `game_id`·`team_a`/`team_b` 줄은 이미 *"채워 보낸다"* 로 **앞당겨 쓰여 있다.** 이번 티켓이 그 서술을 실제로 참으로 만든다. §4-1(사전 정보) 표에는 `game_id` 줄이 아예 없으므로 **한 줄 더한다.** 그 외 계약 변경은 없다 — **FE 계약은 한 글자도 안 바뀐다** (요청/응답 DTO 그대로).

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 포트·어댑터에 필드를 더한다 | `pnpm typecheck` 가 `collectOne` 의 인자 누락을 잡아 준다 (`gameId` 필수) |
| 2. 어댑터 스펙 | `pnpm test` — `/api/pregame` 쿼리에 `game_id`, `/qna` 본문에 세 키, `gameId` 없으면 미포함 |
| 3. 서비스 스펙 | `pnpm test` — 경기 연결 유/무 두 갈래로 `askQuestion` 인자가 갈리는지 |
| 4. 워커 스펙 | `pnpm test` — `fetchPregameBrief` 인자에 `gameId` |
| 5. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` · `pnpm test` |

**로컬 수동 확인은 하지 않는다.** `AI_ADAPTER=fallback` 인 로컬에서는 `FallbackAiAdapter` 가 인자를 보지 않으므로 아무것도 달라지지 않고, `http` 로 붙이려면 `ai` + `kbo-scraper` + `kbo-chatbot` 세 컨테이너가 필요하다. 실제 캐시 적중은 **AI 파트와 함께 배포 환경에서 확인할 일**이라 §6 에 남긴다.

---

## 5. 하지 않을 것

- **FE 를 건드리지 않는다.** 요청 본문(`{ question }`)도 응답도 그대로다.
- **AI 쪽 코드를 건드리지 않는다.** 받는 쪽은 -696 에서 이미 끝났다. 관측용 응답 필드(`pregame_context_used`)도 **요청하지 않는다** — 필요해지는 조건은 §6-2 에 적었다.
- **`AI_TIMEOUT_MS` 를 조정하지 않는다** (§3-0 (3) · §6-1 에서 확정). 증상이 보이면 별도 티켓으로 올린다.
- **`createRecap`·`fetchSchedule` 에 식별자를 더하지 않는다.** AI 가 안 받는다.
- **캐시 적중률·모니터링을 만들지 않는다.** 이 티켓 범위 밖이다.
- **정오 잡 밖에서 `/api/pregame` 을 부르는 새 경로를 만들지 않는다.**

---

## 6. 남은 위험 (열린 질문은 2026-09-17 에 닫혔다)

### 6-1. 🟠 `/qna` 에 `team_a`/`team_b` 를 같이 보내면 챗봇이 타임아웃할 수 있다

> ✅ **A안으로 확정** (2026-09-17). *"AI 가 요구하는 건 일단 다 보내고, 시간이 진짜 부족한 것으로 드러나면 그때 타임아웃을 올린다."* 아래는 그 판단의 근거이자, 나중에 증상이 나타났을 때 다시 읽을 자리다.

완료 기준이 셋을 다 보내라고 하는데, **캐시 미스일 때 그 둘이 AI 안에서 실시간 스크래핑을 켠다.**

```python
# qna_service._fetch_pregame_evidence()
cached = get_pregame_chunk(request.game_id)      # kbo-chatbot 조회 (httpx timeout 10초)
if cached: return cached.split("\n")
if not (request.team_a and request.team_b): return []
brief = _build_pregame_brief(request.team_a, request.team_b)   # ← 스크래퍼 + 뉴스 + LLM 추출
```

`_build_pregame_brief` 는 **`AI_PREGAME_TIMEOUT_MS`(140초)가 존재하는 이유가 되는 그 호출**이다. 그런데 챗봇이 쓰는 타임아웃은 **`AI_TIMEOUT_MS` 15초**(화면이 기다리는 값)다. 즉 캐시 미스 한 번이 사용자에게 **502 `AI_UNAVAILABLE`** 로 나간다 — 근거 없이라도 답할 수 있었던 질문인데.

거기에 캐시 **적중** 경로도 `kbo-chatbot` 왕복이 앞에 붙는다(타임아웃 10초). 그 서비스가 느린 날에는 15초 예산의 3분의 2를 조회에만 쓰고 LLM 호출이 남은 5초 안에 끝나야 한다.

| | 보내는 것 | 캐시 미스일 때 | 완료 기준 |
|---|---|---|---|
| **✅ A안 (채택)** | `game_id` + 팀명 둘 | 실시간 조회 → **15초 초과 → 502** | 그대로 충족 |
| B안 | `game_id` 만 | 근거 없이 바로 답한다 (지금과 같음) | 한 줄이 안 맞아 티켓 수정 필요 |
| C안 | A안 + `AI_TIMEOUT_MS` 상향 | 사용자가 최대 N초 기다린다 | 충족 + 환경변수 1개 변경 |

**A안인 이유는 캐시 미스가 정상 경로가 아니기 때문이다.** 정오 잡(그리고 이벤트 생성 워커)이 **모든 경기에 대해 `/api/pregame` 을 한 번씩 불러 write-through 로 채워 둔다.** 그러니 미스는 `kbo-chatbot` 이 재시작해 인덱스를 잃었거나 그날 수집이 실패한 드문 경우고, 그때 한 사람이 502 를 한 번 받고 **다음 요청부터는 채워진 캐시로 정상화**된다(AI 가 그 자리에서 write-through 한다). B안은 그 자가 치유 경로까지 같이 없앤다.

**C안을 지금 같이 하지 않는 이유**는 올릴 근거가 아직 없어서다. 미스가 얼마나 잦은지도, 실시간 조회가 실제로 몇 초인지도 아직 모른다. 그 상태에서 숫자를 올리면 **근거 없이 정한 값이 화면이 기다리는 시간으로 굳는다.** 지금 값(15초)을 그대로 두면 증상이 502 로 눈에 띄고, 그때 실측해서 올리면 된다.

**⚠️ 증상이 나타났을 때 볼 것** — BE 로그에 `질의응답 실패 — eventId=... (timeout 15000ms)` 가 반복되면 이 자리다. 고칠 선택지가 셋이다: ① `AI_TIMEOUT_MS` 상향(C안) ② AI 쪽에서 실시간 조회를 백그라운드로 돌리고 그 질문은 근거 없이 답하기 ③ B안으로 후퇴. **어느 것도 이 티켓 범위가 아니다** — 별도 티켓을 판다.

### 6-2. 🟡 두 경로가 같은 키 문자열을 써야 한다

정오 잡이 `/api/pregame?game_id=42` 로 저장한 것을 챗봇이 `{"game_id": "42"}` 로 찾는다. 두 값이 어긋나면 캐시가 영원히 안 맞는다.

> 📝 **초안은 이 위험을 "조용히 실패한다" 로 적었는데, 그건 틀렸다.** A안(§6-1)을 고른 순간 전제가 바뀐다 — 캐시가 안 맞으면 AI 가 **매번 실시간 조회로 넘어가고**, 그것이 15초 예산을 넘겨 502 가 된다. 조용한 것은 B안(팀명 안 보냄)이었을 때뿐이다.

**어긋날 수 있는 경로는 사실 하나뿐이다.**

| | 위험 | 왜 |
|---|---|---|
| 포맷 차이 | **없음** | `bigint → 10진 문자열` 은 `.toString()`·`String()`·템플릿이 전부 `"42"` |
| **잘못된 값 (`eventId`)** | **이것뿐** | `askQuestion` 안에 `eventId` 가 바로 옆에 있고 세션 키가 이미 그것을 쓴다 |
| 캐시가 비어 있음 | 있음 | 키 문제가 아니라 관측 문제 — 아래 |

**막는 방법 둘을 §3 에 넣었다.** ① `game` 객체로 받아 `eventId` 투입을 컴파일 에러로 만든다(§3-0 (2)) ② 스펙 픽스처에서 두 ID 를 다른 숫자로 쓴다(§3-2). 그래도 뚫리면 **배포 직후 전 질문이 502 로 쏟아져** 눈에 띈다.

**런타임 검증은 안 만든다.** 대조할 자리가 BE 안에 없다 — `chatbot` 컨테이너는 `compose.ai.yml` 에서 `networks: [ai]` 하나뿐이고 BE 가 붙는 `backend-ai` 망에 없다. **BE 는 캐시를 조회할 수 없다.**

**남는 것은 미스율 수치다.** 502 빈도로 "뭔가 이상하다" 까지는 알지만 "미스 10%" 는 모른다. 그것이 필요해지는 시점은 §6-1 의 타임아웃을 정밀하게 판단할 때인데, 그 판단 자체를 "증상이 보이면 그때" 로 미뤄 둔 상태라 **지금 아쉬운 값이 아니다.** 필요해지면 AI 파트에 `/qna` 응답 필드 하나(`pregame_context_used`)를 요청하면 된다 — **이 티켓에서는 AI 코드를 건드리지 않기로 했다** (2026-09-17 확정).

### 6-3. 배포 환경에서만 확인되는 것

실제 캐시 적중은 `ai` · `kbo-scraper` · `kbo-chatbot` 세 컨테이너가 다 떠 있어야 보인다(§4). **AI 파트와 함께 확인할 일**로 남긴다 — 이 티켓의 검증은 "BE 가 값을 실어 보낸다" 까지다.

---

## 7. 참고

| 문서 | 무엇 |
|---|---|
| [`docs/ai_api_contract.md`](../../../docs/ai_api_contract.md) §4 | AI 응답 ↔ FE 필드 대응표. `game_id` 서술이 이미 들어가 있다 |
| [`docs/plan/ai/S15P21A503-696-qna-pregame-context-integration.md`](../ai/S15P21A503-696-qna-pregame-context-integration.md) | 받는 쪽 설계 |
| [`docs/result/backend/S15P21A503-674-ai-question-session-id.md`](../../result/backend/S15P21A503-674-ai-question-session-id.md) | 같은 함수를 직전에 고친 티켓 |
| [`docs/result/backend/S15P21A503-486-ai-contents-keys.md`](../../result/backend/S15P21A503-486-ai-contents-keys.md) | `gameId` 와 `eventId` 를 나눠 매다는 이유 |
