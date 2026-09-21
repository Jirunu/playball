# S15P21A503-800 · 경기 미연결 이벤트의 AI 질의응답 요청 거절

| | |
|---|---|
| 티켓 | [S15P21A503-800](https://ssafy.atlassian.net/browse/S15P21A503-800) · 작업 · `BE` · Low |
| 제목 | [BE] 경기 미연결 이벤트의 AI 질의응답 요청 거절 |
| 브랜치 | `feature/S15P21A503-800-ai-question-requires-game` — `develop` @ `cf381969` 에서 2026-09-21 생성 |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 관련 | [-799](https://ssafy.atlassian.net/browse/S15P21A503-799) (FE 가 화면에서 호출을 막는다 · **선행 · 머지 완료** — 이 브랜치의 분기점이 그 머지 커밋이다) · [-814](https://ssafy.atlassian.net/browse/S15P21A503-814) (연결 여부 조회 경로 · 머지 완료) · [-719](https://ssafy.atlassian.net/browse/S15P21A503-719) (질의에 `gameId` 를 실어 사전요약을 근거로 쓰게 한 티켓) · [-488](https://ssafy.atlassian.net/browse/S15P21A503-488) (관리자 수동 생성 이벤트에는 경기가 없다) |

**완료 기준 (티켓 원문)**

1. 연결된 경기가 없는 이벤트에 질의하면 거절하고 AI 를 호출하지 않는다
2. 경기가 연결된 이벤트의 기존 동작과 응답은 그대로다
3. 거절 응답의 상태코드와 오류 코드가 Swagger 에 드러난다

---

## 1. 왜 이 작업이 필요한가

**답이 나가긴 하는데 그 답의 근거가 이 이벤트와 무관하다.**

`POST /betting-events/{id}/ai-questions` 는 이벤트에 붙은 경기를 찾아
([-719](https://ssafy.atlassian.net/browse/S15P21A503-719)) AI 에 같이 넘긴다. AI 는 그
`game_id` 로 **정오 수집 잡이 채워 둔 사전요약 캐시**를 찾아 답변 근거 맨 앞에 꽂는다.

관리자가 폼으로 직접 만든 이벤트([-488](https://ssafy.atlassian.net/browse/S15P21A503-488))
에는 붙은 경기가 없다. 그때 BE 는 `game` 을 빼고 부르고, AI 는 **사전요약 없이 RAG·웹 검색만
으로** 답한다. 즉 *"오늘 선발 누구야?"* 에 **이 이벤트와 아무 상관 없는 경기의 선발**이 답으로
나갈 수 있다. 틀린 값이 그럴듯하게 나가는 쪽이라 사용자가 알아채지 못한다.

**[-799](https://ssafy.atlassian.net/browse/S15P21A503-799) 가 그 화면에서 자유 질문 창 대신
고정 질문 창을 열게 고쳤다. 그러나 그것은 화면의 결정이고, 경로는 그대로 열려 있다.**
주소만 알면 `curl` 한 번으로 같은 답을 받을 수 있고, 그 호출마다 **LLM 요금이 실제로 나간다.**
화면이 안 부르기로 한 것과 서버가 안 받는 것은 다른 층이다 — 이 티켓이 뒤쪽을 닫는다.

> 같은 자리를 이미 세 경로가 닫아 두었다. 사전 정보·사후 요약·중계는 **경기가 안 붙어 있으면
> 각자의 도메인 코드로 거절한다**(§2-2). 질의응답만 열려 있다.

## 2. 현재 상태

### 2-1. 서비스는 경기 연결을 **일부러** 요구하지 않는다

[`betting-event-ai.service.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.ts)
의 `askQuestion` 에 그 판단이 주석으로 남아 있다.

```ts
// 경기 연결을 **요구하지는 않는다** — AI 의 `/qna` 는 경기 없이도 답하고, 계약 §2-2 의
// 실패 목록에도 그 경우가 없다. 다만 붙어 있으면 AI 에 같이 넘겨 ...
const event = await this.prisma.bettingEvent.findUnique({ ... });
if (event === null) throw this.eventNotFound();

const answer = await this.ai.askQuestion({
  question: body.question,
  sessionId: `${userId}:${eventId}`,
  game: event.kboGame ?? undefined,   // ← 여기서 조용히 빠진다
});
```

**이 티켓은 그 판단을 뒤집는 것이다.** AI 가 답할 수 있다는 것과 우리가 그 답을 내보내도
된다는 것은 다르다 — 근거가 다른 경기이기 때문이다.

### 2-2. 같은 조건을 이웃 세 경로는 이미 거절한다

| 경로 | 메서드 | 경기 미연결일 때 |
|---|---|---|
| `…/pregame-brief` | GET | `404` `PREGAME_BRIEF_NOT_READY` |
| `…/result-summary` | GET | `404` `RESULT_SUMMARY_NOT_READY` |
| `…/relay` | GET | `404` `RELAY_NOT_AVAILABLE` |
| `…/ai-questions` | **POST** | **없음 — 그냥 답한다** ← 이 티켓 |
| `…/ai-availability` | GET | `200` `{ hasGame: false }` (그게 이 경로의 질문이다) |

셋 다 **공통 `NOT_FOUND` 와 갈라 둔 도메인 코드**를 쓴다. 이유가 같다 — 이벤트 자체가 없으면
화면이 목록으로 돌려보내야 하고, 그 안의 한 영역만 없으면 상세는 그대로 둬야 한다.

### 2-3. 프론트는 이미 안 부른다

[-799](https://ssafy.atlassian.net/browse/S15P21A503-799) 가 챗봇 도크에
`useEventGamePresence` 를 붙여, 경기가 안 붙은 이벤트에서는 **고정 질문 창**을 연다. 그 창은
`askAiQuestion` 을 호출하지 않는다. **그래서 이 변경은 정상 화면 흐름을 하나도 건드리지
않는다** — 닫는 것은 화면 밖 경로다.

> 그 티켓은 `develop` 에 머지됐다(`cf381969`). 이 브랜치가 거기서 갈라져 나왔으므로 **FE 의
> 차단이 이미 들어 있는 상태에서 작업한다.**

## 3. 무엇을 할 것인가

### 3-0. 거절의 모양 — `409` `AI_QUESTION_NOT_AVAILABLE`

**상태코드는 409 다.** `api_convention` §2 가 *"리소스 상태 때문이면 409, 요청 값 자체가
규칙 위반이면 422"* 로 못 박아 두었다. 요청의 `question` 은 멀쩡하고, 막히는 이유는 **그
이벤트의 상태**(경기가 안 붙어 있다)다.

**이웃 셋의 404 를 따라가지 않는 이유는 메서드가 다르기 때문이다.** 셋은 GET 이고, 거기서의
404 는 *"네가 달라는 산출물이 없다"* 라는 사실 진술이다. 이 경로는 **아무것도 읽어 주지 않는
POST 액션**이라 없는 것이 없다 — 있는 것은 *"그 이벤트에서는 그 동작을 할 수 없다"* 는
거절이고, 그 자리를 저장소는 일관되게 409 로 쓴다(`BET_EVENT_CLOSED`, `CLAIM_NOT_SETTLED`,
`RAFFLE_CLOSED`).

**코드 이름은 `AI_QUESTION_NOT_AVAILABLE` 이다.** `_NOT_READY` 를 쓰지 않는다 — 그 접미사는
*"나중에는 생긴다"* 는 뜻인데, 수동 생성 이벤트에는 경기가 **영영 붙지 않는다.** 영구적
불가를 뜻하는 `RELAY_NOT_AVAILABLE` 쪽 이름을 따른다.

> 🔴 공통 `NOT_FOUND` 와 반드시 갈라 둔다. 한 코드로 묶으면 화면이 **이벤트가 없는 것**으로
> 읽고 사용자를 목록으로 튕긴다. 이웃 셋이 전부 같은 이유로 갈라 둔 자리다.

### 3-1. 파일별 변경

| 파일 | 변경 |
|---|---|
| [`be/src/common/errors/codes.ts`](../../../be/src/common/errors/codes.ts) | `AI_QUESTION_NOT_AVAILABLE` 추가 (AI 경기 정보 도메인 절). 왜 409 인지 · 왜 `NOT_FOUND` 와 가르는지 · 왜 `_NOT_READY` 가 아닌지를 주석에 남긴다 |
| [`be/src/modules/betting-events/betting-event-ai.service.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.ts) | `askQuestion` 에서 `event.kboGame === null` 이면 던진다. **`this.ai.askQuestion` 앞이다** — AI 를 부르지 않는 것이 완료 기준 1 이다. 뒤집힌 판단을 주석으로 갱신하고, 거절 팩토리 `questionNotAvailable()` 을 이웃(`briefNotReady` 등) 옆에 둔다. 널 검사가 타입을 좁혀 주므로 `game: event.kboGame ?? undefined` 는 `game: event.kboGame` 이 된다 |
| [`be/src/modules/betting-events/betting-event-ai.controller.ts`](../../../be/src/modules/betting-events/betting-event-ai.controller.ts) | `@ApiErrorEnvelope(409, …)` 추가 + `@ApiOperation` 설명에 한 문단 (완료 기준 3) |
| [`be/src/modules/betting-events/betting-event-ai.service.spec.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.spec.ts) | **기존 테스트 하나를 뒤집는다** — `'경기가 안 붙은 이벤트에서도 답한다 — 경기는 안 넘긴다'`(L611) 는 이제 거짓이다. 그 자리에 §4 의 세 테스트를 둔다 |
| [`docs/ai_api_contract.md`](../../../docs/ai_api_contract.md) §2-2 | 실패 표에 줄 하나. 이 문서가 FE 가 보는 정본이다 |

### 3-2. 포트(`AiPort`)는 건드리지 않는다

`AskQuestionParams.game` 은 계속 **선택**(`game?`)으로 둔다. 필수로 바꾸면 타입이 규칙을
강제해 주지만, 그 필드는 **AI 서버가 무엇을 받을 수 있는가**를 적은 칸이고 `/qna` 는 실제로
경기 없이도 답한다. 우리 쪽 정책을 AI 클라이언트 계약에 새기면 둘이 어긋난다.
`http-ai.adapter.spec.ts` 의 *"경기 없이 부르면 `game_id` 를 안 싣는다"* 테스트도 여전히 AI
쪽 동작을 지키는 유효한 테스트다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 경기 미연결 이벤트에 질의하면 409 `AI_QUESTION_NOT_AVAILABLE` | 유닛 — `kboGame: null` 로 `askQuestion` 호출, `AppException` 의 코드·상태 단언 |
| 2. **그때 AI 를 부르지 않는다** (완료 기준 1) | 유닛 — 같은 케이스에서 `expect(askQuestion).not.toHaveBeenCalled()` |
| 3. 없는 이벤트는 여전히 `NOT_FOUND` 다 (코드가 갈린다) | 유닛 — 기존 테스트(L627) 그대로 통과 |
| 4. 경기가 붙은 이벤트의 동작·응답이 그대로다 (완료 기준 2) | 유닛 — 기존 6 개 테스트(세션 키·응답 옮김·DB 미기록·경기 전달·502 변환·비-`AiError` 통과) 무수정 통과 |
| 5. Swagger 에 409 와 코드가 드러난다 (완료 기준 3) | `pnpm dev` → `/docs` 에서 해당 라우트의 409 응답 확인 |
| 6. 회귀 | `pnpm test` (BE 단위 + e2e) · MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |

> 5 번은 로컬 기동이 필요하다. 못 돌리면 결과 문서에 **"실행하지 못한 검증"** 으로 적는다.

## 5. 하지 않을 것

- **FE 를 건드리지 않는다.** [-799](https://ssafy.atlassian.net/browse/S15P21A503-799) 가
  이미 호출을 막았고, FE 의 오류 처리는 이 코드를 따로 알 필요가 없다 —
  `isRetryableError` 가 4xx 를 재시도 대상에서 빼므로 재시도 버튼 없이 서버 문구만 뜬다.
  `fe/src/app/types.ts` 의 `CommonErrorCode` 에도 넣지 않는다(도메인 코드다,
  `api_convention` §9-1).
- **`AiPort` 를 좁히지 않는다** (§3-2).
- **이웃 세 경로의 404 를 409 로 맞추지 않는다.** 그쪽은 GET 이고 지금 계약이 맞다.
  FE·목업이 그 코드를 이미 물고 있어 범위가 통째로 달라진다.
- **AI 서버(`ai/`)를 건드리지 않는다.** `/qna` 의 경기 없는 응답 능력은 그대로 둔다 —
  이 티켓은 *"우리가 안 부른다"* 이지 *"AI 가 못 하게 한다"* 가 아니다.
- **e2e 스펙을 새로 만들지 않는다.** 이 경로의 e2e(`auth-guard.e2e-spec.ts`)는 401 만 본다.
  거절 조건은 서비스 한 겹이라 유닛으로 충분하고, 스펙 하나를 더 띄우는 비용이 크다.
- 챗봇 도크·고정 질문 API(`chatbot.controller.ts`)는 이 경로와 무관하다.

## 6. 열린 질문

**없다.** 상태코드·코드 이름은 §3-0 에서 정했다 — 뒤집을 거면 구현 전에 말해 주면 된다.
