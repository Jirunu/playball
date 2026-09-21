# S15P21A503-800 — 경기 미연결 이벤트의 AI 질의응답 요청 거절 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-800](https://ssafy.atlassian.net/browse/S15P21A503-800) · 작업 · `BE` · Low |
| 브랜치 | `feature/S15P21A503-800-ai-question-requires-game` — `develop` @ `cf381969` 에서 분기 |
| 계획서 | [`docs/plan/backend/S15P21A503-800-ai-question-requires-game.md`](../../plan/backend/S15P21A503-800-ai-question-requires-game.md) |
| 선행 | [S15P21A503-799](https://ssafy.atlassian.net/browse/S15P21A503-799) (FE 차단 · 머지 완료) · [S15P21A503-814](https://ssafy.atlassian.net/browse/S15P21A503-814) (연결 여부 조회 경로 · 머지 완료) |
| 결과 | 경기가 안 붙은 이벤트에 질문하면 **`409` `AI_QUESTION_NOT_AVAILABLE`** 로 거절하고 **AI 를 부르지 않는다.** 로컬 실서버에서 거절 · 정상 응답 · Swagger 세 갈래를 모두 눈으로 확인했다(§3). |

---

## §0 먼저 알아야 하는 것

### 0-1. 베팅 이벤트에는 경기가 안 붙어 있을 수 있다

베팅 이벤트는 보통 워커가 KBO 경기에서 자동으로 만들지만, **관리자가 폼으로 직접 만들 수도
있다**([-488](https://ssafy.atlassian.net/browse/S15P21A503-488)). 그렇게 만든 이벤트에는 붙은
경기가 없다 — `kbo_games` 에 그 이벤트를 가리키는 줄이 없다.

### 0-2. 질의응답의 답은 "붙은 경기"에서 나온다

`POST /betting-events/{id}/ai-questions` 는 이벤트에 붙은 경기를 찾아 그 `kbo_games.id` 를
AI 에 같이 넘긴다([-719](https://ssafy.atlassian.net/browse/S15P21A503-719)). AI 는 그 번호로
**정오 수집 잡이 미리 채워 둔 사전요약 캐시**를 꺼내 답변 근거 맨 앞에 꽂는다.

**그래서 경기가 없으면 근거도 없다.** 이전 코드는 그때 경기를 빼고 AI 를 불렀고, AI 는
사전요약 없이 RAG·웹 검색만으로 답했다 — *"오늘 선발 누구야?"* 에 **이 이벤트와 아무 상관
없는 경기의 선발**이 답으로 나갈 수 있었다. 틀린 값이 그럴듯하게 나가는 쪽이라 사용자가
알아챌 수 없다.

### 0-3. 화면은 이미 안 부르는데, 경로는 열려 있었다

[-799](https://ssafy.atlassian.net/browse/S15P21A503-799) 가 챗봇 도크에서 그 이벤트를 만나면
**자유 질문 창 대신 고정 질문 창**을 열게 고쳤다. 그러나 그것은 **화면의 결정**이고, HTTP
경로는 그대로 열려 있었다 — 주소만 알면 `curl` 한 번으로 같은 답을 받을 수 있었고, 그 호출
하나하나에 **LLM 요금이 실제로 나갔다.**

> **이 티켓이 닫은 것은 뒤쪽이다.** 화면이 안 부르기로 한 것과 서버가 안 받는 것은 다른 층이다.

## §1 구조 — 무엇이 어디에 생겼나

거절 하나를 넣는 일이라 새 파일은 없다. **네 층에 한 조각씩** 들어갔다.

```
[betting-event-ai.controller.ts]   Swagger 에 409 를 드러낸다      ← 완료 기준 3
        │  askQuestion(params, user, body)
        ▼
[betting-event-ai.service.ts]      🆕 경기 연결 검사 → 거절         ← 완료 기준 1
        │                              ⛔ 여기서 끊기면 AI 를 안 부른다
        ▼
[AiPort.askQuestion]               (변경 없음 — 포트는 그대로 둔다)
        
[codes.ts]                         🆕 AI_QUESTION_NOT_AVAILABLE
[docs/ai_api_contract.md] §2-2     실패 표에 줄 하나 (FE 가 보는 정본)
```

### 1-1. 거절의 모양 — 왜 404 가 아니라 409 인가

이벤트에 경기가 안 붙어 있을 때 **AI 영역의 네 경로가 서로 다르게 답한다.** 일부러 그렇다.

| 경로 | 메서드 | 경기 미연결일 때 | 왜 |
|---|---|---|---|
| `…/pregame-brief` | GET | `404` `PREGAME_BRIEF_NOT_READY` | 달라는 산출물이 없다 |
| `…/result-summary` | GET | `404` `RESULT_SUMMARY_NOT_READY` | 〃 |
| `…/relay` | GET | `404` `RELAY_NOT_AVAILABLE` | 〃 |
| `…/ai-availability` | GET | `200` `{ hasGame: false }` | **그게 이 경로가 답하려는 질문이다** |
| **`…/ai-questions`** | **POST** | **`409` `AI_QUESTION_NOT_AVAILABLE`** | **없는 게 아니라 할 수 없는 것이다** |

앞의 셋은 **GET** 이라 404 가 *"네가 달라는 산출물이 없다"* 는 사실 진술로 성립한다.
질의응답은 **아무것도 읽어 주지 않는 POST 액션**이라 없는 것이 없다 — 있는 것은 *"그 이벤트
상태에서는 그 동작을 할 수 없다"* 는 거절이고, `api_convention` §2 가 그 자리를 **409** 로
못 박아 두었다(*"리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422"*). 저장소에서
같은 계열이 `BET_EVENT_CLOSED` · `CLAIM_NOT_SETTLED` · `RAFFLE_CLOSED` 다.

**코드 이름에 `_NOT_READY` 를 쓰지 않았다.** 그 접미사는 *"나중에는 생긴다"* 는 뜻인데,
수동 생성 이벤트에는 경기가 **영영 붙지 않는다.** 영구적 불가를 뜻하는 `RELAY_NOT_AVAILABLE`
쪽 이름을 따랐다 — 화면은 재시도를 권하면 안 된다.

> 🔴 **공통 `NOT_FOUND` 와 갈라 둔 것이 핵심이다.** 한 코드로 묶으면 화면이 *이벤트가 없다*
> 로 읽고 사용자를 목록으로 튕긴다. 이웃 셋이 전부 같은 이유로 갈라 둔 자리다.
> §3 의 실서버 확인에서 두 코드가 실제로 갈리는 것을 봤다.

## §2 코드 — 파일별로

### 2-1. `be/src/common/errors/codes.ts` — 코드 추가

AI 경기 정보 도메인 절, `RESULT_SUMMARY_NOT_READY` 와 `AI_UNAVAILABLE` 사이에 넣었다.

```ts
AI_QUESTION_NOT_AVAILABLE: 'AI_QUESTION_NOT_AVAILABLE',
```

주석에 **셋을 남겼다** — ① 왜 이웃 셋의 404 가 아니라 409 인지, ② 왜 `_NOT_READY` 가 아닌지,
③ 왜 공통 `NOT_FOUND` 와 갈라야 하는지. 이 셋은 코드만 봐서는 복원되지 않는 판단이다.

### 2-2. `betting-event-ai.service.ts` — 판단을 뒤집은 자리

이전 코드에는 **"요구하지 않는다"가 주석으로 못 박혀 있었다.** 그 주석을 지우지 않고
뒤집었다 — 지우면 왜 바뀌었는지가 사라진다.

```ts
// (이전) 경기 연결을 **요구하지는 않는다** — AI 의 `/qna` 는 경기 없이도 답하고 …
// (지금) 🔴 **경기 연결을 요구한다** (S15P21A503-800). 붙어 있으면 AI 에 같이 넘겨 그
//        경기의 사전요약을 근거로 쓰게 하고(-719), **안 붙어 있으면 아예 부르지 않는다.**
const event = await this.prisma.bettingEvent.findUnique({ … });

if (event === null) throw this.eventNotFound();

// 관리자가 손으로 만든 이벤트다(-488). **AI 를 부르기 전에 막는다** — 한 번 부르면
// 답의 근거가 다른 경기여도 LLM 요금은 그대로 나간다.
if (event.kboGame === null) throw this.questionNotAvailable();
```

**검사를 `try` 블록 앞, `this.ai.askQuestion` 앞에 둔 것이 완료 기준 1 이다.** 뒤에 두면
거절은 되지만 요금은 이미 나간다.

**덤으로 한 줄이 단순해졌다.** 널 검사가 타입을 좁혀 주므로 `?? undefined` 가 필요 없다.

```ts
- game: event.kboGame ?? undefined,
+ game: event.kboGame,
```

거절 팩토리는 이웃(`eventNotFound` · `briefNotReady` · `summaryNotReady`) 옆에 나란히 두었다.

```ts
private questionNotAvailable(): AppException {
  return new AppException(
    ERROR_CODES.AI_QUESTION_NOT_AVAILABLE,
    HttpStatus.CONFLICT,
    '이 이벤트에는 연결된 경기가 없어 질문에 답할 수 없습니다.',
  );
}
```

파일 머리의 *"넷 중 셋은 DB 만 읽고 하나만 AI 를 부른다"* 표도 한 줄 고쳤다 — 질의응답이
이제 `eventId → kbo_games 존재 확인 → [AiPort]` 다.

### 2-3. `betting-event-ai.controller.ts` — Swagger (완료 기준 3)

`@ApiErrorEnvelope(409, …)` 를 404 와 502 사이에 넣고, `@ApiOperation` 설명 앞머리에 *왜
거절하는지* 와 *화면은 애초에 안 부른다* 를 한 문단 넣었다. **이웃 셋과 상태 코드가 다른
이유를 응답 설명 안에 적었다** — 네 경로를 나란히 보는 사람이 반드시 걸려 넘어질 자리다.

### 2-4. `betting-event-ai.service.spec.ts` — 테스트 하나를 뒤집었다

**지운 것**

```ts
it('경기가 안 붙은 이벤트에서도 답한다 — 경기는 안 넘긴다', …)
```

이 테스트가 이제 거짓이다. 그 자리에 두 개를 넣었다.

```ts
describe('경기가 안 붙은 이벤트 — 거절한다', () => {
  it('409 AI_QUESTION_NOT_AVAILABLE 이다', …)
  it('🔴 AI 를 부르지 않는다', …)   // expect(askQuestion).not.toHaveBeenCalled()
});
```

**픽스처도 고쳤다 — 이게 diff 의 절반이다.** 이 묶음의 테스트 대부분이
`makeService({ event: { id: 12n } })` 로 **`kboGame` 키가 아예 없는** 이벤트를 세우고
있었다. Prisma 는 그 `select` 에서 항상 `null` 아니면 객체를 주므로 **실제로는 일어날 수 없는
모양**이고, `undefined === null` 이 거짓이라 새 검사에 걸리지도 않는다 — 통과는 하지만 *틀린
이유로* 통과한다. 묶음 앞에 픽스처 하나를 두고 전부 그것을 쓰게 했다.

```ts
const LINKED_GAME = { id: 777n, awayTeam: '두산', homeTeam: 'LG' };
```

> ⚠️ 이벤트 번호(`12`)와 경기 번호(`777`)를 **일부러 다르게** 뒀다. 같은 숫자로 두면
> `eventId` 를 `game` 자리에 넣는 버그가 통과한다 — 그 실수는 예외를 내지 않고 AI 쪽
> 사전요약 캐시만 영영 안 맞게 만든다([-719](https://ssafy.atlassian.net/browse/S15P21A503-719)).
> 원래 한 테스트에만 있던 주의가 이제 묶음 전체에 걸린다.

### 2-5. `docs/ai_api_contract.md` §2-2 — FE 가 보는 정본

실패 표에 409 줄을 넣고, 아래에 **화면은 이 응답을 만날 일이 없다**(도크가 먼저 가른다)는 것과
**이웃 셋과 상태 코드가 다른 이유**를 인용문으로 붙였다.

### 2-6. 하지 않은 것

| | 왜 |
|---|---|
| `AiPort.game` 을 필수로 좁히기 | 그 필드는 **AI 서버가 무엇을 받을 수 있는가**를 적은 칸이고 `/qna` 는 실제로 경기 없이도 답한다. 우리 정책을 AI 클라이언트 계약에 새기면 둘이 어긋나고, `http-ai.adapter.spec.ts` 의 *"경기 없이 부르면 `game_id` 를 안 싣는다"* 라는 **유효한 AI 쪽 테스트**가 지워진다 |
| FE 변경 | -799 가 이미 호출을 막았다. `isRetryableError` 가 4xx 를 재시도 대상에서 빼므로 만에 하나 맞아도 **재시도 버튼 없이 서버 문구만** 뜬다. `CommonErrorCode` 에도 안 넣는다 — 도메인 코드다(`api_convention` §9-1) |
| 이웃 세 경로의 404 → 409 통일 | 그쪽은 GET 이라 지금 계약이 맞다. FE·목업이 그 코드를 물고 있어 범위가 통째로 달라진다 |
| `ai/` 변경 | 이 티켓은 *"우리가 안 부른다"* 이지 *"AI 가 못 하게 한다"* 가 아니다 |
| e2e 스펙 신설 | 거절 조건이 서비스 한 겹이라 유닛으로 덮인다. 대신 **로컬 실서버로 직접 확인했다**(§3-2) |

## §3 검증 결과

### 3-1. 단위 테스트

```
pnpm --filter be exec jest src/modules/betting-events/betting-event-ai.service.spec.ts
  → Test Suites: 1 passed · Tests: 39 passed

pnpm --filter be test
  → Test Suites: 81 passed, 81 total · Tests: 1816 passed, 1816 total
```

완료 기준 2(*기존 동작 그대로*)는 이 묶음의 나머지 테스트가 **무수정 통과**하는 것으로
갚았다 — 세션 키 생성 · 응답 옮김 · DB 미기록 · 경기 전달 · `AiError` → 502 변환 ·
비-`AiError` 통과.

### 3-2. 로컬 실서버 (`localhost:3000`, `AI_ADAPTER=fallback`)

| 확인 | 요청 | 결과 |
|---|---|---|
| 거절 (완료 기준 1) | `POST /api/v1/betting-events/1/ai-questions` (`hasGame: false`) | **`409`** `{"code":"AI_QUESTION_NOT_AVAILABLE","message":"이 이벤트에는 연결된 경기가 없어 질문에 답할 수 없습니다."}` |
| 정상 응답 (완료 기준 2) | `POST /api/v1/betting-events/4/ai-questions` (`hasGame: true`) | **`200`** `{"answer":"…","isGuardrailTriggered":false}` |
| `NOT_FOUND` 와 갈린다 | `POST /api/v1/betting-events/999/ai-questions` | **`404`** `{"code":"NOT_FOUND"}` |
| Swagger (완료 기준 3) | `GET /api/v1/docs-json` | 해당 라우트 응답 목록이 `200, 400, 401, 404, 409, 502` 이고 409 설명에 코드명이 들어 있다 |

> 대상 이벤트는 `/ai-availability`([-814](https://ssafy.atlassian.net/browse/S15P21A503-814))로
> 훑어 골랐다 — 로컬 시드에서 경기가 붙은 것은 `4` 하나뿐이다.
> `4` 의 답변 문구가 *"확인이 어렵습니다"* 인 것은 로컬이 `fallback` 어댑터라 그렇다.
> **여기서 봐야 할 것은 문구가 아니라 `200` 으로 나간다는 것**이다.

### 3-3. 린트 · 타입체크

각각 한 번씩 돌렸다.

```
pnpm lint       → packages/shared · fe · be 전부 Done (경고 없음)
pnpm typecheck  → packages/shared · contracts · fe · be 전부 Done
```

## §4 아직 안 끝난 것 · 남은 위험

- **e2e 는 안 돌렸다.** `pnpm --filter be test:e2e` 는 DB 가 필요해 로컬에서 건너뛰었다.
  이 변경이 닿는 e2e 는 `auth-guard.e2e-spec.ts` 하나이고 그것은 **토큰 없는 401 만** 본다 —
  경기 연결을 보기 전에 가드에서 끊기므로 영향이 없다. CI 에서 확인된다.
- **완료 기준 셋은 모두 채웠다.** 못 채운 것은 없다.
- **남은 위험 — 이 경로에 `AI_QUESTION_NOT_AVAILABLE` 을 아는 소비자가 아직 없다.**
  FE 는 이 응답을 만나지 않는 것을 전제로 둔다(도크가 먼저 가른다). 만약 -799 의 판정이
  어긋나 화면이 이 409 를 받으면, 재시도 버튼 없이 위 `message` 가 챗봇 오류 문구로 그대로
  뜬다 — 사용자에게 뜻이 통하는 문장이라 별도 처리를 넣지 않았다.

  **도크가 먼저 묻는다는 것만으로는 근거가 모자란다** — 판정(`/ai-availability`)과 질문
  (`/ai-questions`)은 별개 요청이라, 그 사이에 값이 바뀌면 캐시해 둔 판정이 낡는다. 안
  바뀐다: `kbo_games.bettingEventId` 에 쓰는 코드는
  [`indexer/handlers/event-created.ts`](../../../be/src/indexer/handlers/event-created.ts) 하나뿐이고
  **`NULL → 값` 한 방향이며 되돌리는 코드가 없다.** 409 를 만들 수 있는 방향
  (`hasGame` 이 `true → false`)이 아예 존재하지 않는다. 링크는 베팅 이벤트 행을 만드는
  **같은 트랜잭션 안**에서 걸리므로 *"이벤트는 조회되는데 경기는 아직 안 붙은"* 중간 상태도
  관측되지 않는다.
- **`be/prisma/seed.ts` 의 수정은 이 티켓 것이 아니다.** 작업 트리에 남아 있는
  [-772](https://ssafy.atlassian.net/browse/S15P21A503-772) 수동 확인용 임시 블록이다.
  이 티켓의 커밋에 담지 않았다.
