# [S15P21A503-719] AI 호출에 경기 식별자(`game_id`) 전달 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-719](https://ssafy.atlassian.net/browse/S15P21A503-719) `[BE] AI 호출에 경기 식별자(game_id) 전달` |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 브랜치 | `feature/S15P21A503-719-ai-call-game-id` (`develop` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-719-ai-call-game-id.md`](../../plan/backend/S15P21A503-719-ai-call-game-id.md) |
| 담당 | 조은진 (BE) |

**한 줄 결과** — BE 가 AI 의 두 호출에 `kbo_games.id` 를 실어 보내기 시작했다. 이걸로 S15P21A503-696 이 AI 쪽에 깔아 둔 **사전요약 캐시 경로가 처음으로 동작한다.** 프로덕션 코드는 4개 파일에서 13줄, FE 계약은 안 바뀐다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **사전 정보 / 사전요약** | 경기 하나의 순위·최근 5경기·상대전적·선발투수·라인업·뉴스 요약. AI 가 `GET /api/pregame` 으로 만들어 준다 |
| **정오 수집 잡** | `PregameCollectWorker`. 매일 12시(KST)에 오늘 경기마다 사전 정보를 한 번씩 받아 저장한다. 선발 기사가 정오에 떠서 12시다 |
| **`kbo-chatbot`** | 챗봇의 RAG 벡터 저장소를 들고 있는 별도 컨테이너(8010). **BE 는 여기 못 닿는다** — `ai` 만 닿는다 |
| **사전요약 캐시** | `kbo-chatbot` 의 벡터 테이블에 `id = 'pregame-{game_id}'` 로 저장되는 청크. 챗봇이 답할 때 근거로 쓴다 |
| **write-through** | `/api/pregame` 이 응답을 만든 **김에** 그 캐시까지 채우는 것. 캐시를 채우려고 따로 부르는 호출이 없다 |
| **`game_id`** | 위 캐시의 키. **`bettingEvent.id` 가 아니라 `kbo_games.id`** 다 |

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 값이 흐르는 경로 (이 티켓 이후)

```text
[쓰는 쪽]  매일 12시 · 또는 이벤트 생성 시점
  PregameCollectWorker.collectOne(game)
    └─ AiPort.fetchPregameBrief({ awayTeam, homeTeam, gameId: '7' })      ← 이 티켓
       └─ GET /api/pregame?team_a=..&team_b=..&game_id=7
          ├─ 응답 → BE 가 ai_contents(PRE_INFO) 에 저장               [화면용 · 영구]
          └─ AI 가 백그라운드로 kbo-chatbot 에 'pregame-7' 저장        [근거용 · 오늘치]

[읽는 쪽]  사용자가 경기 상세에서 질문할 때
  BettingEventAiService.askQuestion(rawId, userId, body)
    └─ AiPort.askQuestion({ question, sessionId, game: { id: 7n, … } })  ← 이 티켓
       └─ POST /qna { question, session_id, game_id: '7', team_a, team_b }
          └─ AI 가 'pregame-7' 을 찾아 근거 **맨 앞**에 꽂고 답한다
```

**두 경로가 같은 문자열(`'7'`)을 써야 맞는다.** 그것이 이 티켓에서 제일 조심한 지점이고, §2-1 의 설계가 전부 거기서 나왔다.

### 1-2. 같은 내용이 저장되는 곳이 둘이다

| | BE `ai_contents` | `kbo-chatbot` 벡터 테이블 |
|---|---|---|
| 쓰임 | 경기 상세 화면의 "사전 정보" 영역 | 챗봇 답변의 근거 |
| 키 | `gameId = 7` | `id = 'pregame-7'` |
| 수명 | **영구** (경기당 한 줄, 한 번 쓰고 끝) | **오늘치만** (`game_date < CURRENT_DATE` 를 새 저장 때마다 정리) |
| 누가 쓰나 | BE 가 직접 INSERT | **AI 가 BE 요청을 처리하는 김에** |
| 이 티켓 이전 | ✅ 채워지고 있었다 | ❌ 한 번도 안 채워졌다 |

### 1-3. 바뀐 파일

```text
be/src/clients/ai/
├── ai.port.ts                          계약 2개 확장 + 메서드 주석 2개 정정
└── adapters/http-ai.adapter.ts         쿼리 1개 · 본문 3키 조건부

be/src/modules/
├── kbo-games/pregame-collect.worker.ts     gameId 전달
└── betting-events/betting-event-ai.service.ts  select 확장 + game 전달

docs/ai_api_contract.md                 §4-1 에 game_id 행 추가 · §4-2 두 행 갱신
```

프로덕션 4개 파일 **13줄**(주석 제외), 스펙 5개 파일. 새 의존성·새 계층·새 DB 컬럼·마이그레이션은 없다.

---

## 2. 코드 — 파일별로

### 2-1. `ai.port.ts` — 계약을 넓히면서 실수 하나를 타입으로 막았다

**쓰는 쪽은 평평한 필수 필드다.**

```ts
export interface FetchPregameBriefParams {
  awayTeam: string;
  homeTeam: string;
  gameId: string;   // 필수
}
```

옵셔널로 두지 않은 이유는 *"안 보내도 되는 호출"* 이 없어서다. 부르는 곳이 `collectOne` 하나뿐이고 거기서 `game.id` 는 항상 있다. **실제로 이 `required` 가 일을 했다** — 타입체크가 스펙 3곳의 누락을 잡아냈다(§3).

**읽는 쪽은 객체 하나다.** 여기가 설계상 갈린 자리다.

```ts
export interface AskQuestionParams {
  question: string;
  sessionId: string;
  game?: { id: bigint; awayTeam: string; homeTeam: string };
}
```

`gameId?: string` · `teamA?` · `teamB?` 셋을 나란히 두는 쪽이 자연스러워 보이지만, **그러면 이 코드가 통과한다**:

```ts
await this.ai.askQuestion({
  sessionId: `${userId}:${eventId}`,
  gameId: eventId.toString(),   // 🔴 틀렸는데 컴파일된다
});
```

`askQuestion` 안에는 `eventId` 가 바로 위 줄에서 세션 키로 쓰이고 있어서 **이 저장소에서 제일 손이 미끄러지기 쉬운 자리**다. 그리고 틀려도 **예외가 안 난다** — 캐시만 영영 안 맞고, 챗봇은 "근거 없음" 으로 멀쩡히 답한다.

객체로 받으면 `bigint` 를 그 자리에 못 넣어 **컴파일이 막는다.** 덤으로 *"셋을 같이 보내거나 같이 생략한다"* 가 지켜야 할 규칙이 아니라 **쪼갤 수 없는 모양**이 된다.

`bigint → string` 변환 자리도 그래서 두 호출에서 갈린다.

| | 변환하는 곳 | 왜 |
|---|---|---|
| `askQuestion` | **어댑터** | 포트가 `bigint` 를 받아야 위 방어가 성립한다 |
| `fetchPregameBrief` | **부르는 쪽** | `collectOne(game)` 안에는 `game` 밖에 없어 헷갈릴 값이 아예 없다. 굳이 바꾸면 안 해도 될 계약 변경이 하나 는다 |

**주석 두 개를 정정했다.** 둘 다 이번 변경으로 틀린 말이 됐다.

- `askQuestion` — *"단발이고 아무것도 저장하지 않는다"* → **"BE 는** 아무것도 저장하지 않는다". AI 쪽은 세션(S15P21A503-674)과 캐시(이 티켓)를 저장한다
- `fetchPregameBrief` — 조회만 하는 호출이 아니게 됐다는 것을 적었다

### 2-2. `http-ai.adapter.ts` — "보내지 않는다" 던 주석을 지웠다

이 파일에는 이런 주석이 있었다.

```ts
// `game_id` 를 보내지 않는다 — AI 가 선언만 해 두고 `answer_question` 이 읽지 않는다
// (`docs/ai_api_contract.md` §4-2).
```

**S15P21A503-696 이 그 전제를 깼다.** 지금 `qna_service._fetch_pregame_evidence()` 의 첫 줄이 `if not request.game_id: return []` 이라, 그 값이 없으면 사전요약을 통째로 건너뛴다. 주석을 지우고 조건부 전송으로 바꿨다.

```ts
body: JSON.stringify({
  question: params.question,
  session_id: params.sessionId,
  ...(params.game && {
    game_id: params.game.id.toString(),
    team_a: params.game.awayTeam,
    team_b: params.game.homeTeam,
  }),
}),
```

**`null` 이나 빈 문자열로 채우지 않는다.** AI 가 `game_id` 의 **유무**로 경로를 정하기 때문에, 빈 문자열을 보내면 그 판정이 흐려진다. 사전 정보 쪽은 필수라 그냥 얹는다.

```ts
url.searchParams.set('game_id', params.gameId);
```

### 2-3. `pregame-collect.worker.ts` · `betting-event-ai.service.ts` — 한 줄씩

워커는 이미 `game.id` 를 손에 들고 있었다(`gameKey` 로 DB 에만 쓰고 있었다). 한 줄 얹는 게 전부다.

서비스는 이벤트 조회의 `select` 를 넓혔다. 같은 파일의 `getPregameBrief` 가 이미 하고 있던 것과 같은 조회다.

```ts
select: {
  id: true,
  kboGame: { select: { id: true, awayTeam: true, homeTeam: true } },
},
…
game: event.kboGame ?? undefined,
```

**경기가 안 붙은 이벤트도 정상이다** — 관리자가 손으로 만든 경우고, 그때는 안 넘긴다. AI 의 `/qna` 는 경기 없이도 답한다(계약 §2-2 의 실패 목록에 그 경우가 없다).

### 2-4. 스펙 — 숫자를 일부러 갈라 놨다

제일 중요한 한 줄은 이거다.

```ts
event: { id: 12n, kboGame: { id: 777n, awayTeam: '두산', homeTeam: 'LG' } }
// 기대: game: { id: 777n, … }
```

기존 스펙은 이벤트 ID 하나(`12n`)만 썼다. **경기 ID 를 같은 숫자로 뒀으면 `eventId` 를 넘기는 버그가 테스트를 통과한다.** 어댑터 스펙에서도 세션 키 안의 번호(`42`)와 `game_id`(`777`)를 다른 숫자로 뒀다. §2-1 이 타입으로 막은 실수를 테스트가 한 겹 더 받는다.

그 외:

| 스펙 | 무엇 |
|---|---|
| `http-ai.adapter.spec.ts` | `/api/pregame` 쿼리에 `game_id` · `/qna` 본문에 다섯 키 · **경기가 없으면 세 키가 아예 안 실리는** 케이스 신규 |
| `betting-event-ai.service.spec.ts` | 경기 유무 두 갈래 (`game` 을 넘긴다 / `undefined` 다) |
| `pregame-collect.worker.spec.ts` | 호출 인자에 `gameId: '7'` |
| `fallback-ai.adapter.spec.ts` · `ai.module.spec.ts` | 필수 필드 추가에 따른 호출 보정 (§3) |

### 2-5. `docs/ai_api_contract.md`

§4-2 의 두 행이 *"`-696`부터 AI가 읽는다 … 채워 보낸다"* 로 **앞당겨 쓰여 있었다.** 이 티켓이 그 서술을 참으로 만들어서 *"`-719`부터 BE가 보낸다"* 로 고쳤다. §4-1(사전 정보)에는 `game_id` 행이 아예 없어 한 줄 더했다.

§4-2 표의 **열 수도 고쳤다** — 헤더가 2열인데 그 두 행만 3칸이라 마지막 칸이 렌더링에서 잘리고 있었다. 이번에 그 두 행을 고치면서 헤더에 `비고` 열을 더했다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ 통과 (`packages/shared` · `be` · `fe`) |
| `pnpm typecheck` | ✅ 통과 (`packages/shared` · `contracts` · `be` · `fe`) |
| `pnpm test` | ✅ 통과 — **926 passed** · 44 skipped · 1 todo / 971 |

**타입체크가 실제로 버그를 잡았다.** 첫 실행에서 `FetchPregameBriefParams.gameId` 를 필수로 둔 덕에 세 곳이 걸렸다 — `fallback-ai.adapter.spec.ts` 2곳, `ai.module.spec.ts` 1곳. 옵셔널이었으면 조용히 지나갔을 자리다. 보정 후 재실행해 통과했다.

**스킵 44건은 이 티켓과 무관하다.** `CHAIN_E2E_*` 환경변수가 없어 체인 실어댑터 스펙 3종이 건너뛰어진 것이고, 이 브랜치 이전부터 그렇다.

**로컬 수동 확인은 하지 않았다.** `AI_ADAPTER=fallback` 인 로컬에서는 `FallbackAiAdapter` 가 인자를 보지 않아 아무것도 달라지지 않고, `http` 로 붙이려면 `ai` · `kbo-scraper` · `kbo-chatbot` 세 컨테이너가 필요하다.

---

## 4. 아직 안 끝난 것 / 남은 위험

완료 기준 세 줄은 **전부 채웠다.** 아래는 이 티켓이 **일부러 안 한 것들**이다.

### 4-1. 🟠 캐시 미스가 챗봇 타임아웃이 될 수 있다 (계획서 §6-1)

`team_a`/`team_b` 를 같이 보내기 때문에, 캐시가 없으면 AI 가 **그 자리에서 실시간 스크래핑**으로 넘어간다(`_build_pregame_brief`). 그건 `AI_PREGAME_TIMEOUT_MS`(140초)가 존재하는 이유가 되는 호출인데, 챗봇이 쓰는 타임아웃은 **`AI_TIMEOUT_MS` 15초**(화면이 기다리는 값)다.

**그래도 다 보내기로 했다.** 캐시 미스는 정상 경로가 아니다 — 정오 잡이 모든 경기를 채워 두고, 미스가 나도 AI 가 그 자리에서 write-through 해서 **다음 요청부터는 히트**다. 그러니 피해는 "한 사람이 502 를 한 번" 이고, `game_id` 만 보내는 대안(B안)은 그 자가 치유 경로까지 없앤다.

**`AI_TIMEOUT_MS` 는 올리지 않았다.** 미스가 얼마나 잦은지, 실시간 조회가 실제로 몇 초인지 아직 모른다. 그 상태에서 올리면 근거 없이 정한 숫자가 화면 대기시간으로 굳는다.

> 🔎 **증상이 나타났을 때 볼 것** — BE 로그에 `질의응답 실패 — eventId=... (timeout 15000ms)` 가 반복되면 이 자리다. 선택지가 셋이고 **전부 별도 티켓이다**: ① `AI_TIMEOUT_MS` 상향 ② AI 쪽에서 실시간 조회를 백그라운드로 돌리고 그 질문은 근거 없이 답하기 ③ 팀명을 빼고 `game_id` 만 보내기

### 4-2. 🟡 미스율 수치를 알 방법이 없다

502 빈도로 *"뭔가 이상하다"* 까지는 알지만 *"미스 10%"* 는 모른다. **BE 가 캐시를 직접 조회할 수 없기 때문이다** — `compose.ai.yml` 에서 `chatbot` 컨테이너는 `networks: [ai]` 하나뿐이고 BE 가 붙는 `backend-ai` 망에 없다.

정확한 수치가 필요하면 **AI 쪽 응답 필드 하나**(`pregame_context_used: bool`)면 된다. `_fetch_pregame_evidence()` 가 빈 리스트를 돌려줬는지만 보는 값이라 AI 쪽도 몇 줄이다. **이번엔 AI 코드를 안 건드리기로 해서 요청하지 않았다.** 4-1 의 판단을 정밀하게 해야 할 때 같이 꺼낼 카드다.

### 4-3. 실제 캐시 적중은 배포 환경에서만 보인다

이 티켓의 검증 범위는 **"BE 가 값을 실어 보낸다"** 까지다. `game_id` 로 캐시가 실제로 채워지고 챗봇 답변이 좋아지는지는 세 컨테이너가 다 뜬 환경에서 **AI 파트와 함께 확인할 일**이다.

눈으로 확인하는 방법이 하나 있다 — `kbo-chatbot` 의 `GET /api/index` 가 저장된 청크 목록(`id`·`game_date`)을 준다. 정오 잡이 한 번 돈 뒤 그 목록의 `pregame-{n}` 들이 `kbo_games.id` 와 맞는지 보면 §2-1 이 막으려던 키 어긋남까지 한 번에 확인된다. **BE 에서는 못 부른다**(망이 안 닿음) — AI 파트 쪽에서 봐야 한다.

---

## 5. 참고

| 문서 | 무엇 |
|---|---|
| [`docs/plan/backend/S15P21A503-719-ai-call-game-id.md`](../../plan/backend/S15P21A503-719-ai-call-game-id.md) | 이 작업의 계획서 · 결정 근거 |
| [`docs/ai_api_contract.md`](../../ai_api_contract.md) §4 | AI ↔ FE 필드 대응표 (이번에 §4-1 · §4-2 갱신) |
| [`docs/plan/ai/S15P21A503-696-qna-pregame-context-integration.md`](../../plan/ai/S15P21A503-696-qna-pregame-context-integration.md) | 받는 쪽(AI) 설계 |
| [`docs/result/backend/S15P21A503-674-ai-question-session-id.md`](./S15P21A503-674-ai-question-session-id.md) | 같은 함수를 직전에 고친 티켓 (세션 키) |
| [`docs/result/backend/S15P21A503-486-ai-contents-keys.md`](./S15P21A503-486-ai-contents-keys.md) | `gameId` 와 `eventId` 를 나눠 매다는 이유 |
