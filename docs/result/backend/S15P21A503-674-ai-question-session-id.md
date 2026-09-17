# [S15P21A503-674] 챗봇 질의응답 세션 키 서버 생성 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-674](https://ssafy.atlassian.net/browse/S15P21A503-674) `[BE] 챗봇 질의응답 세션 키를 서버가 만든다` |
| 브랜치 | `feature/S15P21A503-674-ai-question-session-id` (develop 기준) |
| 계획서 | [S15P21A503-674-ai-question-session-id.md](../../plan/backend/S15P21A503-674-ai-question-session-id.md) |
| 결과 | 요청 본문에서 `sessionId` 를 없애고, AI 세션 키를 **`사용자 번호:이벤트 번호`** 로 서버가 만든다. 응답 모양은 그대로다 |

> 🔴 **혼자 머지하면 안 된다.** 지금 FE 는 `sessionId` 를 보내고 있어 이 변경만 배포되면 챗봇이 400 이 된다. [S15P21A503-682](https://ssafy.atlassian.net/browse/S15P21A503-682) 와 붙여서 머지한다 (§5).

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것

| 말 | 뜻 |
|---|---|
| **세션 키** | AI 서버(`POST /qna`)가 *"이 질문이 어느 대화에 속하는가"* 를 판별하는 **문자열 하나**. AI 는 이 키로 그 대화의 **최근 6턴**을 꺼내 맥락으로 쓴다 |
| **가드레일** | 승패 예측·추천 같은 질문에 AI 가 정형 문구로 답하는 것. **200 으로 온다** — BE 입장에서 성공 응답과 같은 경로다 |
| **이벤트 / 경기** | `betting_events`(베팅 판)와 `kbo_games`(실제 KBO 경기)는 **다른 테이블**이다. 이 티켓이 키에 쓰는 것은 **이벤트** 쪽이다 (§2-2) |
| `forbidNonWhitelisted` | 전역 `ValidationPipe` 설정. **DTO 에 없는 필드를 보내면 400** 이다. "무시"가 아니라 "거절"이다 |

---

## 1. 무엇이 어떻게 달라졌나

### 1-1. 요청과 키

```text
[전]
FE  { question, sessionId }              ← FE 가 randomUUID() 로 지어낸 값
BE  `${userId}:${body.sessionId}`        ← 받은 문자열에 사용자 번호만 덧댐
AI  session_id = "42:a3f2c1e0-..."

[후]
FE  { question }                          ← 이게 전부다
BE  `${userId}:${eventId}`                ← 서버가 만든다. 요청 본문에 근거가 없다
AI  session_id = "42:12"
```

**응답은 바뀌지 않았다** — `{ answer, isGuardrailTriggered }` 그대로다.

### 1-2. 바뀐 파일

| 파일 | 무엇을 |
|---|---|
| [`dto/ai-question.request.dto.ts`](../../../be/src/modules/betting-events/dto/ai-question.request.dto.ts) | `sessionId` 프로퍼티 삭제. `question` 만 남았다 |
| [`betting-event-ai.service.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.ts) | `askQuestion` 이 세션 키를 만든다 |
| [`betting-event-ai.controller.ts`](../../../be/src/modules/betting-events/betting-event-ai.controller.ts) | Swagger 설명 (완료 기준 4번) |
| [`betting-event-ai.service.spec.ts`](../../../be/src/modules/betting-events/betting-event-ai.service.spec.ts) | 키 규칙 스펙 2건 |
| [`docs/ai_api_contract.md`](../../ai_api_contract.md) §2-2 | FE 가 읽는 계약 — 요청 본문 모양이 바뀌었다 |
| [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) | 엔드포인트 표 한 줄 |

**응답 DTO(`ai-answer.response.dto.ts`)와 `AiPort` 는 건드리지 않았다.** 포트는 여전히 `sessionId: string` 을 받는다 — 그 값을 **누가 정하는가**만 바뀌었다.

---

## 2. 코드

### 2-1. 요청 DTO — 필드가 사라졌다

```ts
export class AiQuestionRequestDto {
  @ApiProperty({ /* ... */ })
  @IsString()
  @Length(1, 1000, { message: 'question 은 1~1000자여야 합니다.' })
  question!: string;
}
```

필드를 지우는 것으로 끝나지 않는다. `forbidNonWhitelisted` 때문에 **`sessionId` 를 보내는 요청이 400 으로 거절된다.** 클래스 주석에 그 사실을 적어 두었다 — 나중에 400 을 보고 원인을 찾는 사람이 여기까지 오게 하려는 것이다.

### 2-2. 서비스 — 키를 만든다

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

**둘을 붙이는 이유가 각각 다르다.** 코드 주석에도 같은 내용이 있다.

| 조각 | 빼면 무슨 일이 나는가 |
|---|---|
| `userId` | 그 경기를 보는 **전원이 한 대화를 공유**한다. 남의 질문이 내 맥락에 섞인다 |
| `eventId` | 한 사람의 **모든 경기 질문이 한 대화로** 섞인다. 경기 A 얘기가 경기 B 답변에 딸려 온다 |

**`eventId` 이지 `kboGame.id` 가 아니다.** 경기가 연결되지 않은 이벤트(관리자가 손으로 만든 것)에는 `kboGame` 이 `null` 이라 키를 만들 수 없다. 이벤트 ID 는 **항상 있다.**

`this.toEventId(rawId)` 를 변수로 올린 것은 같은 값을 조회와 키 두 곳에서 쓰기 때문이다 — `getResultSummary` 가 이미 같은 모양이다.

### 2-3. 컨트롤러 — Swagger

`@ApiOperation` 에서 *"그 키를 프론트가 발급한다"* 문단을 지우고 세 가지를 적었다.

- 요청 본문은 `question` 하나이고 `sessionId` 를 보내면 **400** 이다
- 맥락은 **사용자 × 경기**로 서버가 잇는다. 다른 경기로 가면 이어지지 않는다
- ⚠️ **새로고침해도 이어진다** — 초기화 수단이 AI 의 유휴 TTL 뿐이다

400 응답 설명에서도 `sessionId` 를 *"길이 규칙을 벗어난 필드"* 에서 *"정의되지 않은 필드"* 쪽으로 옮겼다. 같은 400 이지만 원인이 다르다.

### 2-4. 스펙

`describe('질의응답')` 의 공용 `body` 가 `{ question }` 이 되었다(= 새 DTO 모양). 키 규칙 두 건을 본다.

| 스펙 | 보는 것 |
|---|---|
| 세션 키를 사용자 번호와 이벤트 번호로 만들어 넘긴다 | AI 로 넘긴 인자가 `{ question, sessionId: '42:12' }` |
| 사용자가 다르거나 경기가 다르면 키가 다르다 | `43:12` · `42:99` 로 갈린다 |

*"같은 화면에서 이어 물으면 같은 키"* 는 **따로 스펙을 두지 않았다.** 키가 `(userId, eventId)` 만의 함수라 첫 스펙이 이미 증명한다 — 호출을 두 번 해서 같은 값이 나오는지 보는 것은 같은 사실을 두 번 적는 것이다.

---

## 3. 검증

### 3-1. 단위 스펙 · 린트 · 타입체크

```text
pnpm --filter be test -- betting-event-ai   → Tests: 32 passed, 32 total
pnpm typecheck                              → be · fe · contracts · shared 전부 통과
pnpm lint                                   → be · fe · shared 전부 통과
```

린트·타입체크는 **각각 한 번**만 돌렸다(CLAUDE.md §5).

### 3-2. 실제 HTTP — 로컬 서버 + `AI_ADAPTER=fallback`

로컬 dev 서버(`pnpm dev`)에 시드 계정 `user01` 로 로그인해 두 번 호출했다.

```jsonc
// ① question 만 보낸 요청
POST /api/v1/betting-events/1/ai-questions
{ "question": "두산 선발 누구야?" }

HTTP 200
{"success":true,"data":{
  "answer":"죄송하지만 현재 제공되는 데이터로는 확인이 어렵습니다.",
  "isGuardrailTriggered":false}}
```

`answer` 는 폴백 어댑터의 고정 문구다 — AI 서버 없이 도는 로컬에서는 이 값이 정상이다.

```jsonc
// ② sessionId 를 실은 요청 (= 지금 FE 가 보내는 모양)
{ "question": "두산 선발 누구야?", "sessionId": "abc123" }

HTTP 400
{"success":false,"error":{"code":"VALIDATION_FAILED",
  "details":[{"field":"sessionId","reasons":["property sessionId should not exist"]}]}}
```

**②가 §5 의 위험을 그대로 보여준다.** FE 가 안 고쳐진 채 이것만 배포되면 챗봇이 이 응답을 받는다.

> ⚠️ 포트 3000 에 **이미 다른 dev 서버가 떠 있어서**(사용자 세션) 검증용 서버는 `PORT=3001` 로 따로 띄우고 끝난 뒤 껐다. 3000 의 서버는 건드리지 않았다 — 그 프로세스는 옛 코드를 들고 있으므로, 화면으로 확인하려면 **재시작이 필요하다.**

### 3-3. 확인하지 못한 것

| 항목 | 이유 |
|---|---|
| **키가 실제로 맥락을 잇는가** | 폴백 어댑터는 `session_id` 를 보지 않고 고정 문구를 준다. 실제 AI 컨테이너가 있어야 6턴 맥락을 볼 수 있다. 여기서 증명한 것은 **"BE 가 AI 로 무엇을 넘기는가"** 까지(단위 스펙)다 |
| **가드레일 응답** | 같은 이유로 폴백은 `isGuardrailTriggered: true` 를 내지 않는다. 다만 이 티켓은 응답 모양을 바꾸지 않아 영향이 없다 |
| **e2e 스펙** | 추가하지 않았다. 계획서 §6 에서 A안(단위 스펙 + 수동 확인)을 골랐다 — 코드 변경 20줄에 e2e 한 벌(사용자·이벤트 시딩 120줄)은 과하고, 직렬로 도는 e2e 묶음이 그만큼 길어진다 |

---

## 4. 완료 기준 대조

| 완료 기준 | 결과 |
|---|---|
| 요청 본문이 `question` 하나이고, 그것만 보낸 요청이 200 이다 | ✅ §3-2 ① |
| `sessionId` 를 실어 보내면 400 `VALIDATION_FAILED` 다 | ✅ §3-2 ② |
| 같은 사용자 · 같은 경기의 연속 질문이 AI 에 같은 세션 키로 간다 | ⚠️ **단위 스펙까지만** — BE 가 넘기는 키는 확인했고, AI 가 그 키로 맥락을 잇는지는 못 봤다 (§3-3) |
| Swagger 에 `sessionId` 가 없고 설명이 새 동작과 일치한다 | ✅ DTO 에서 필드를 지워 요청 스키마에서 사라졌고, `@ApiOperation` 을 새 동작으로 다시 썼다 |

---

## 5. 남은 위험

| 위험 | 내용 |
|---|---|
| 🔴 **단독 머지 불가** | 지금 FE 는 `sessionId` 를 보낸다. 이 변경만 배포되면 챗봇이 400 이다. [-682](https://ssafy.atlassian.net/browse/S15P21A503-682) 와 붙여서 머지한다 |
| **대화 초기화 수단이 없다** | 키가 고정이라 새로고침·재접속해도 맥락이 이어진다. 만료는 AI 의 유휴 세션 TTL([-616](https://ssafy.atlassian.net/browse/S15P21A503-616)) 하나뿐이고 BE 에는 없다 |
| **탭 공유** | 같은 사용자의 탭 두 개가 같은 경기를 보고 있으면 한 대화를 쓴다 |
| **전역 질의 경로가 생기면 키 규칙을 다시 정해야 한다** | `/api/v1/ai-questions`(이벤트에 안 묶인 경로)에는 `eventId` 가 없다. `userId` 만으로 키를 만들면 모든 경기 질문이 한 대화로 섞인다 |
| **후속 티켓과 같은 줄이 겹친다** | AI 파트가 요청한 `game_id`·`team_a`·`team_b` 전달(별도 BE 티켓)이 `askQuestion` 의 같은 블록을 고친다. 이 티켓이 머지된 뒤 브랜치를 따는 편이 낫다 |
