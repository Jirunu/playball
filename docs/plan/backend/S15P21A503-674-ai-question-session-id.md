# [S15P21A503-674] 챗봇 질의응답 sessionId 서버 발급 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-674](https://ssafy.atlassian.net/browse/S15P21A503-674) `[BE] 챗봇 질의응답 세션 키를 서버가 만든다` |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 브랜치 | `feature/S15P21A503-674-ai-question-session-id` (develop 기준) |
| 담당 | 조은진 (BE) |
| 관련 | [S15P21A503-182](https://ssafy.atlassian.net/browse/S15P21A503-182) (이 API 를 만든 티켓) · [S15P21A503-682](https://ssafy.atlassian.net/browse/S15P21A503-682) `[FE] 챗봇 대화를 경기 상세 단위로 끊는다` (**같이 머지해야 한다** — §5) · [S15P21A503-616](https://ssafy.atlassian.net/browse/S15P21A503-616) (AI 쪽 세션 TTL) |

> 🔄 **2026-09-17 설계 변경.** 원안은 `sessionId` 를 **선택 필드로 남기고** 없을 때만 서버가 UUID 를 발급해 **응답에 실어 보내는** 것이었다. 논의 끝에 **요청 본문에서 완전히 제거하고, 세션 키를 `userId` + `eventId` 로 서버가 만들며, 응답에도 싣지 않는** 쪽으로 바꿨다. 근거는 §3-0 에 있다.
>
> 이 변경으로 티켓 완료 기준 세 줄 중 둘이 맞지 않게 되어 **같은 날 674 · 682 의 제목과 본문을 고쳤다** (§7). 아래 완료 기준은 갱신된 것이다.

**완료 기준** (2026-09-17 갱신)

- 요청 본문이 `question` 하나이고, 그것만 보낸 요청이 200 이다
- `sessionId` 를 실어 보내면 400 `VALIDATION_FAILED` 다
- 같은 사용자 · 같은 경기의 연속 질문이 AI 에 **같은 세션 키**(`userId:eventId`)로 간다
- Swagger 에 `sessionId` 가 없고 맥락 규칙 설명이 새 동작과 일치한다

---

## 1. 왜 이 작업이 필요한가

지금 `sessionId` 는 **아무도 발급하지 않는 값**이다. 프론트가 `crypto.randomUUID()` 로 지어내 보내고, BE 는 그 문자열 앞에 사용자 번호만 붙여 AI 로 넘긴다. 그래서 규칙이 **BE 코드가 아니라 Swagger 설명 안에만** 있다 — *"아무 문자열이나 넣으면 된다"*.

이 구조의 문제가 셋이다.

1. **맥락의 주인이 클라이언트다.** 클라이언트가 매 요청 새 값을 지어내면 맥락이 매번 끊기고, 서버는 그 사실을 알 수도 막을 수도 없다. 반대로 한 값을 계속 쓰면 대화가 얼마나 길어지든 서버는 모른다.
2. **클라이언트가 지킬 규칙이 문서에만 있다.** 지금은 웹 하나뿐이라 티가 안 날 뿐이고, 어긋나도 아무도 안 잡는다.
3. **클라이언트가 만든 문자열이 AI 의 세션 저장소 키가 된다.** BE 가 `userId` 접두로 남의 맥락 열람만 겨우 막고 있다 — 접두를 빼먹는 순간 사고가 되는 구조다.

**서버가 `userId` 와 `eventId` 로 키를 만들면 셋이 한꺼번에 사라진다.** 클라이언트는 `question` 하나만 보내고, 맥락 규칙은 전부 BE 코드 안에 있다.

---

## 2. 현재 상태

### 2-1. 값이 흐르는 경로

```text
FE  { question, sessionId }                      ← FE 가 지어낸 UUID (필수)
 ↓  POST /api/v1/betting-events/{id}/ai-questions
BE  AiQuestionRequestDto  sessionId: string      ← @Length(1, 100) 필수
 ↓  BettingEventAiService.askQuestion()
BE  `${userId}:${body.sessionId}`                ← 남의 맥락 열람 차단용 접두
 ↓  AiPort.askQuestion()
AI  POST /qna  { question, session_id }          ← 이 키 문자열로 최근 6턴을 꺼낸다
 ↑  { answer, guardrail_triggered }
BE  AiAnswerDto { answer, isGuardrailTriggered }
```

### 2-2. 지금 코드의 자리

| 파일 | 지금 |
|---|---|
| [`dto/ai-question.request.dto.ts`](../../../be/src/modules/betting-events/dto/ai-question.request.dto.ts) | `sessionId!: string` 필수. Swagger 설명이 *"어디서 발급받는 값이 아니라 클라이언트가 직접 지어내는 값"* 이라고 적혀 있다 |
| [`betting-event-ai.service.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.ts) `askQuestion` | 접두를 붙여 AI 로 넘기고 응답을 그대로 옮긴다. **DB 에 아무것도 쓰지 않는다** |
| [`betting-event-ai.controller.ts`](../../../be/src/modules/betting-events/betting-event-ai.controller.ts) | `@ApiOperation` 에 *"그 키를 프론트가 발급한다"* 라고 적혀 있다 |
| [`dto/ai-answer.response.dto.ts`](../../../be/src/modules/betting-events/dto/ai-answer.response.dto.ts) | `answer` · `isGuardrailTriggered` 둘뿐 — **이 파일은 안 건드린다** (§3-0) |

### 2-3. 🔴 `forbidNonWhitelisted` 가 있어 제거가 곧 거절이다

전역 `ValidationPipe` 가 **정의되지 않은 필드를 400 `VALIDATION_FAILED` 로 막는다.** DTO 에서 `sessionId` 를 지우면 *"무시된다"* 가 아니라 **그 필드를 보내는 요청이 거절된다.** 지금 FE([`aiQuestionApi.ts:61`](../../../fe/src/features/game-info/api/aiQuestionApi.ts#L61))는 `sessionId` 를 싣고 있다 → §5 의 머지 순서가 필요한 이유다.

### 2-4. 문서 두 곳이 "프론트가 발급한다"로 적혀 있다

| 문서 | 줄 |
|---|---|
| [`docs/ai_api_contract.md`](../../../docs/ai_api_contract.md) §2-2 | 요청 예시 · 필드표의 *"**프론트가 발급한다.**"* |
| [`docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md) 엔드포인트 표 | *"맥락은 프론트가 발급한 `sessionId` 로 이어지고"* |

**FE 가 읽고 구현하는 계약 문서라 이번에는 선택이 아니다.** 요청 본문의 모양이 바뀌므로 반드시 같이 고친다.

---

## 3. 무엇을 할 것인가

### 3-0. 설계 — 키는 `${userId}:${eventId}`, 클라이언트는 아무것도 안 보낸다

```text
FE  { question }                                 ← 이게 전부다
 ↓  POST /api/v1/betting-events/{id}/ai-questions
BE  `${userId}:${eventId}`                       ← 서버가 만든다. 요청 본문에 없다
 ↓
AI  POST /qna  { question, session_id }
```

| 판단 | 이유 |
|---|---|
| **요청 DTO 에서 `sessionId` 를 완전히 제거** | 선택 필드로 남기면 "클라이언트가 보낼 수도 있는 값" 이 계약에 남아 규칙이 다시 두 곳으로 갈린다 |
| **응답에도 싣지 않는다** | 클라이언트가 쓸 일이 없다. 키가 `userId`+`eventId` 로 매번 같게 나오므로, 접두를 뗀 값은 `eventId` 뿐이고 그건 이미 URL 에 있다. 접두째 내보내면 사용자 번호가 응답에 샌다 |
| **접두 형식(`:` 구분)은 그대로** | AI 는 키 문자열만 본다. 형식을 바꿀 이유가 없고, 바꾸면 기존 대화 맥락만 한 번 끊긴다 |
| **`eventId` 는 정규화된 값을 쓴다** | 경로 문자열(`rawId`)이 아니라 `toEventId()` 를 거친 `bigint` 의 문자열. `getResultSummary` 가 이미 같은 모양이다 |

⚠️ **동작이 둘 바뀐다. 의도한 결과다.**

1. **새로고침이 더는 맥락 초기화가 아니다.** 같은 사람이 같은 경기 화면에서 하는 질문은 창을 닫았다 열어도 이어진다. 초기화 수단은 **AI 의 유휴 TTL**([-616](https://ssafy.atlassian.net/browse/S15P21A503-616)) 하나뿐이고 **BE 에는 없다.**
2. **같은 사용자의 탭 두 개가 한 대화를 공유한다.** 경기가 같으면 같은 키다.

### 3-1. `dto/ai-question.request.dto.ts` — 필드를 지운다

`question` 하나만 남는다. 클래스 주석의 *"AI 의 검증 규칙을 여기에 복제하지 않는다"* 절은 그대로 두고, `sessionId` 프로퍼티와 그 설명을 통째로 지운다.

`forbidNonWhitelisted` 설명 주석은 **더 중요해졌으니 남긴다** — 이제 `sessionId` 를 보내는 요청도 그 규칙에 걸린다는 뜻이라, 그 사실을 한 줄 덧붙인다.

### 3-2. `betting-event-ai.service.ts` — 키를 만든다

```ts
const eventId = this.toEventId(rawId);

const event = await this.prisma.bettingEvent.findUnique({
  where: { id: eventId },
  select: { id: true },
});
if (event === null) throw this.eventNotFound();

const answer = await this.ai.askQuestion({
  question: body.question,
  sessionId: `${userId}:${eventId}`,
});
```

- 지금 `askQuestion` 은 `this.toEventId(rawId)` 를 조회 인자 자리에서 바로 쓴다. 키에도 같은 값이 필요하니 `getResultSummary` 처럼 **위에서 한 번 꺼내 변수로 둔다.**
- 접두 주석을 **새 근거로 다시 쓴다.** 지금 주석은 *"프론트가 준 값을 그대로 넘기면 남의 키를 찍을 수 있다"* 인데, 이제 클라이언트가 키에 손을 댈 수 없다. 그래도 `userId` 를 넣는 이유는 **키 공간을 사용자별로 가르기 위해서**다 — `eventId` 만 쓰면 그 경기를 보는 전원이 한 대화를 공유한다.
- 여전히 **DB 에 아무것도 쓰지 않는다.**

### 3-3. `betting-event-ai.controller.ts` — Swagger 설명

`@ApiOperation` 본문에서 *"맥락은 `sessionId` 로 이어지는데, 그 키를 프론트가 발급한다"* 문단을 바꾼다. 새 내용:

- **요청 본문은 `question` 하나다.** `sessionId` 를 보내면 400 이다(정의되지 않은 필드).
- 맥락은 **로그인한 사용자 · 그 경기** 단위로 서버가 잇는다. 새로고침해도 이어지고, 초기화 수단은 AI 의 유휴 TTL 뿐이다.
- 400 설명에서 `sessionId` 언급을 뺀다.

### 3-4. 단위 스펙 — `betting-event-ai.service.spec.ts`

`describe('질의응답')` 의 `body` 상수에서 `sessionId` 를 빼고(= 새 DTO 모양), 케이스를 손본다.

| 케이스 | 보는 것 |
|---|---|
| 세션 키를 `userId:eventId` 로 만들어 넘긴다 (기존 케이스 대체) | `askQuestion` 인자의 `sessionId === '42:12'` |
| 같은 사용자·같은 경기의 두 질문이 같은 키를 쓴다 | 두 번 호출해 두 인자가 같다 |
| 사용자가 다르면 키가 다르다 | `'42:12'` vs `'43:12'` |
| 응답을 그대로 옮긴다 (가드레일 포함) | 기존 케이스 유지 — 응답 모양은 안 바뀐다 |

### 3-5. 문서 두 곳 (§2-4)

`docs/ai_api_contract.md` §2-2 의 요청 예시 · 필드표, `docs/ARCHITECTURE.md` 엔드포인트 표 한 줄. 요청에서 `sessionId` 가 사라졌다는 것과 맥락이 사용자·경기 단위라는 것을 적는다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 단위 스펙 | `pnpm --filter be test -- betting-event-ai` — §3-4 네 케이스 통과 |
| 2. `question` 만 보낸 요청이 200 인가 | 로컬 서버(`pnpm dev`, `AI_ADAPTER=fallback`)에 로그인 토큰으로 `{"question":"두산 선발 누구야?"}` POST → 200. 명령과 응답을 결과 문서에 적는다 |
| 3. `sessionId` 를 보내면 400 인가 | 같은 요청에 `"sessionId":"abc"` 를 더해 POST → 400 `VALIDATION_FAILED`. **FE 가 고쳐지지 않으면 이 응답을 받는다**(§5) |
| 4. 응답 모양이 안 바뀌었는가 | `data` 에 `answer` · `isGuardrailTriggered` 둘뿐 |
| 5. Swagger | `/api/docs` 요청 스키마에 `sessionId` 가 없고, 설명이 새 동작과 일치 (완료 기준 3) |
| 6. MR 직전 | `pnpm lint` · `pnpm typecheck` 각각 한 번 |

> **키가 실제로 맥락을 잇는지는 로컬에서 확인할 수 없다.** 폴백 어댑터는 `session_id` 를 보지 않고 고정 문구를 준다. AI 컨테이너를 띄워야 하는 확인이라, 재현하지 못한 사실을 결과 문서에 적는다. 단위 스펙이 보는 것은 **"BE 가 AI 로 무엇을 넘기는가"** 까지다.

---

## 5. 🔴 머지 순서 — FE 682 와 같이 간다

`forbidNonWhitelisted` 때문에 **BE 만 먼저 배포되면 지금 FE 의 챗봇이 400 으로 죽는다**(§2-3).

```text
BE(이 티켓) 만 머지  →  FE 가 sessionId 를 보냄  →  400   ✗
FE(-682) 만 머지     →  BE 가 sessionId 를 요구   →  400   ✗
둘이 같이 develop 에  →  { question } 만 오간다           ✓
```

- [S15P21A503-682](https://ssafy.atlassian.net/browse/S15P21A503-682) 는 제목이 *"sessionId 를 응답에서 받고 경기 상세를 벗어나면 버린다"* 인데, 이 설계에서는 **받을 값이 없다.** 할 일은 *"`sessionId` 를 아예 만들지도 보내지도 않는다"* 로 바뀐다 — `useChatSession.ts` 의 `sessionIdRef`, `aiQuestionApi.ts` 의 본문 필드, `types.ts` 의 `AskQuestionParams.sessionId` 를 지우는 일이다. **티켓 본문을 그 내용으로 고쳐야 한다.**
- 두 MR 사이에 `develop` 이 배포되면 그 구간에서만 챗봇이 400 이다. 시연 일정과 겹치지 않게 붙여서 머지한다.

---

## 6. 하지 않을 것

- **FE 를 건드리지 않는다.** [-682](https://ssafy.atlassian.net/browse/S15P21A503-682) 담당자의 영역이다 (CLAUDE.md §3).
- **AI(`ai/`) 를 건드리지 않는다.** `/qna` 계약은 그대로다.
- **응답 DTO(`ai-answer.response.dto.ts`)를 건드리지 않는다.** 응답 모양은 안 바뀐다.
- **`sessionId` 를 저장하지 않는다.** 이 API 가 DB 에 아무것도 쓰지 않는 성질을 유지한다.
- **대화 초기화 API 를 만들지 않는다.** 요청받지 않았다. 지금은 AI 의 유휴 TTL 이 유일한 만료이고, 필요해지면 그때 티켓을 낸다 (§3-0 · §8).
- **이벤트에 묶이지 않은 `/api/v1/ai-questions` 경로를 만들지 않는다.** 별건이다 — 다만 그 경로가 생기면 `eventId` 가 없어 **키 규칙을 다시 정해야 한다**(§8).

---

## 7. 티켓 갱신 (2026-09-17 · 완료)

설계 변경으로 두 티켓의 제목·본문을 고쳤다. **코드 작업 전에 끝냈다.**

| 티켓 | 전 | 후 |
|---|---|---|
| [-674](https://ssafy.atlassian.net/browse/S15P21A503-674) | `[BE] 챗봇 질의응답 sessionId를 서버에서 발급한다` | `[BE] 챗봇 질의응답 세션 키를 서버가 만든다` |
| [-682](https://ssafy.atlassian.net/browse/S15P21A503-682) | `[FE] 챗봇 sessionId를 응답에서 받고 경기 상세를 벗어나면 버린다` | `[FE] 챗봇 대화를 경기 상세 단위로 끊는다` |

-682 는 **할 일이 줄었다.** 원래는 *"응답에서 받아 다음 질문부터 싣는다"* 가 본체였는데 받을 값이 없어졌고, *"경기 A → B 로 가면 맥락이 안 이어진다"* 는 **이 티켓의 키 규칙이 서버에서 보장한다.** 남은 것은 `sessionId` 를 만들지도 보내지도 않는 것과, `ChatbotDock` 이 상시 마운트라 화면에 남는 **이전 대화 내역을 이탈할 때 버리는 것**이다.

> 스토리 포인트(3)는 건드리지 않았다. 범위가 줄었으니 2 가 맞을 수 있지만 번다운에 영향이 가는 값이라 담당자 판단으로 둔다.

---

## 8. 남은 위험

| 위험 | 내용 |
|---|---|
| **초기화 수단이 없다** | 사용자가 "대화 지우기" 를 원해도 줄 방법이 없다. AI 유휴 TTL 만료를 기다려야 한다 |
| **탭 공유** | 같은 사용자의 두 탭이 한 맥락을 쓴다. 사용자가 보기에 "저쪽 창에서 한 질문을 기억한다" 가 된다 |
| **전역 질의 경로가 생기면 키 규칙이 다시 필요하다** | `eventId` 가 없는 경로에서는 `userId` 뿐인데, 그러면 경기별 대화가 한 덩어리로 섞인다 |
