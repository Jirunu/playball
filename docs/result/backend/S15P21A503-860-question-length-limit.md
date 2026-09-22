# S15P21A503-860 — 질의응답 질문 길이 상한을 50자로 낮춘다 (결과)

- **티켓**: [S15P21A503-860](https://ssafy.atlassian.net/browse/S15P21A503-860) · 작업 · `BE`
- **브랜치**: `bugfix/S15P21A503-860-question-length-limit`
- **계획 문서**: [plan/backend/S15P21A503-860-question-length-limit.md](../../plan/backend/S15P21A503-860-question-length-limit.md)
- **결과**: 질의응답 요청 DTO 의 길이 상한을 `1000` → `50` 으로 낮췄다. 51자 이상은 AI 를 부르지 않고 400 `VALIDATION_FAILED` 로 끊는다. 그 값을 "300자"로 서술하던 세 곳을 같이 고치고, 경계값을 지키는 단위 스펙을 하나 추가했다.

## 0. 개념 정리 — 질문 길이를 보는 자리가 둘이다

챗봇에 질문을 넣으면 **BE 를 거쳐 AI 서버로 간다.** 길이를 보는 자리가 그 둘에 하나씩 있고, **하는 일이 다르다.**

| 자리 | 파일 | 초과하면 | 성격 |
|---|---|---|---|
| **BE 검증** | `be/src/modules/betting-events/dto/ai-question.request.dto.ts` | **400 `VALIDATION_FAILED`** — AI 를 부르지 않는다 | 요청 형식 계약 |
| **AI 가드레일** | `ai/server/src/kbo_ai_server/guardrails/input_filter.py` 의 `MAX_QUESTION_LENGTH` | **200 + 안내 문구 + `isGuardrailTriggered: true`** | 답변 정책 |

AI 쪽이 400 이 아니라 200 인 것이 헷갈리기 쉬운데, 의도된 것이다 — 화면이 그 응답을 **에러가 아니라 말풍선**으로 띄운다. `isGuardrailTriggered` 는 화면이 *"답을 못 한 것"* 과 *"답하지 않기로 한 것"* 을 가르는 값이다.

세 번째 자리가 하나 더 있다: **화면의 입력칸**(`fe` 의 `QUESTION_MAX_LENGTH`). 여기서 막히면 애초에 요청이 안 나간다.

## 1. 구조 — 무엇이 어디서 바뀌었나

```
be/src/modules/betting-events/
├── dto/
│   ├── ai-question.request.dto.ts         ← 상한 1000 → 50, 머리말 재작성
│   └── ai-question.request.dto.spec.ts    ← 신설: 경계값 3케이스
└── betting-event-ai.controller.ts         ← Swagger 설명 2곳

docs/ARCHITECTURE.md                       ← 엔드포인트 표의 길이 서술 1곳
```

**바뀐 판정**

| 질문 길이 | 전 | 후 |
|---|---|---|
| ~30자 | AI 로 감 → 정상 답변 | 그대로 |
| 31~50자 | AI 로 감 → 가드레일 200 | 그대로 (AI 가 50 으로 맞춰지면 정상 답변) |
| 51~1000자 | AI 로 감 → 가드레일 200 | **400 `VALIDATION_FAILED`** |
| 1000자 초과 | 400 | 그대로 |

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `dto/ai-question.request.dto.ts` — 값 둘과 머리말

```ts
maxLength: 50,            // Swagger 표시용
@Length(1, 50, { message: 'question 은 1~50자여야 합니다.' })
```

숫자보다 **머리말이 더 큰 변경**이다. 원래 이 파일에는 `## AI 의 검증 규칙을 여기에 복제하지 않는다` 라는 제목의 절이 근거까지 붙어 있었다 — *"1000자는 사양이 아니라 남용 방어고, 그 사이 구간은 AI 가 친절한 안내로 답하게 둔다"*([S15P21A503-182](https://ssafy.atlassian.net/browse/S15P21A503-182)). **이 티켓이 그 결정을 뒤집는다.** 값만 고치고 주석을 두면 코드와 주석이 정면으로 어긋나므로 절 전체를 다시 썼다.

새 머리말이 드는 것은 **"50자는 사양이고, 혼자 움직이지 않는다"** 다. 같은 값을 드는 자리가 셋(여기 · AI · 화면)이고 하나만 움직이면 사이 구간이 생긴다는 것을 방향까지 적었다 — 여기가 더 크면 AI 까지 갔다가 200 으로 돌아오고, 여기가 더 작으면 AI 가 답할 수 있는 질문을 400 으로 끊는다.

⚠️ **AI 의 현재 값을 주석에 숫자로 박지 않았다.** 지금 30 이고 50 으로 맞춰지는 중이라, 숫자를 적으면 곧 낡은 주석이 된다. 대신 *"셋이 같은 값이어야 한다"* 는 불변식만 적었다.

### 2-2. `betting-event-ai.controller.ts` — Swagger 두 곳

길이 서술이 **200 절에서 400 절로 넘어갔다.** 전에는 "300자 초과·부적절한 표현 → 200 + 안내 문구" 로 길이와 욕설이 한 문장에 묶여 있었는데, 이제 둘이 갈라진다.

```
길이  → 400 (AI 를 부르지 않는다)
욕설·유도성 질문 → 200 + 안내 문구
```

400 에러 절의 `길이 규칙(1~1000자)` 도 `1~50자` 로 맞췄다. **Swagger 가 이 API 의 유일한 외부 문서**라 여기 숫자가 틀리면 프론트가 틀린 값을 보고 만든다.

### 2-3. `docs/ARCHITECTURE.md`

엔드포인트 표에서 같은 문장이 반복되고 있었다. 길이를 가드레일 목록에서 빼고 400 쪽으로 옮겼다.

### 2-4. `dto/ai-question.request.dto.spec.ts` (신설)

완료 기준이 *"51자 질문이 400 으로 거절된다"* 인데, **그걸 확인해 주는 자동 수단이 없었다.** 이 경로는 e2e 스펙이 없고, 400 에 닿으려면 로그인 · 이벤트 존재 · 경기 연결이 다 갖춰져야 한다(아니면 401 · 404 · 409 로 먼저 떨어진다). 상한 숫자 하나를 지키자고 그 준비를 세우는 것은 과하다.

그래서 **DTO 만 직접 때린다.** 400 을 만드는 것은 결국 `@Length` 하나고, 전역 `ValidationPipe`([`bootstrap.ts`](../../../be/src/bootstrap.ts))가 하는 일이 `plainToInstance` → `validate` 다. 그 둘을 직접 부르면 HTTP 없이 같은 판정을 본다.

```ts
const validateQuestion = (question: unknown) =>
  validate(plainToInstance(AiQuestionRequestDto, { question }));
```

세 케이스다 — 50자 통과 · 51자 거부(메시지까지 확인) · 빈 문자열 거부.

`be/src` 에 단위 스펙이 87개 있고 전부 소스 옆에 붙어 있다. [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) 의 "테스트 3층" 표가 `be/src/**/*.spec.ts` 를 "DB 안 씀 · 로직 하나의 동작" 으로 규정하고 jest 가 `rootDir: "src"` 로 자동으로 집으므로 설정 변경은 없다. **`dto/` 폴더 안에 spec 이 생긴 것은 이번이 처음이다.**

## 3. 검증 결과

| 검증 | 명령 | 결과 |
|---|---|---|
| 경계값 | `pnpm --filter be test -- ai-question.request.dto` | ✅ 3 passed (50자 통과 · 51자 거부 · `''` 거부) |
| 린트 | `pnpm lint` | ✅ be · fe · packages/shared 전부 통과 |
| 타입 | `pnpm typecheck` | ✅ be · fe · contracts · packages/shared 전부 통과 |
| "300자" 잔존 | `grep -rn "300자" be/src fe/src docs/ARCHITECTURE.md docs/ai_api_contract.md docs/api_convention.md be/src/modules/README.md` | ✅ 결과 없음 |
| **실제 HTTP** | `pnpm dev` 로 뜬 BE(3000)에 `user01` 토큰으로 직접 호출 | ✅ 아래 표 |

Node 22.23.2 (`fnm`) 에서 실행했다.

**실제 HTTP 경계 확인** — `POST /api/v1/betting-events/9/ai-questions`

| 질문 길이 | 응답 | 뜻 |
|---|---|---|
| 49자 · 50자 | `409 AI_QUESTION_NOT_AVAILABLE` | **검증을 통과**했다. 그 이벤트에 경기가 없어 핸들러가 거절한 것이고, 길이 때문이 아니다 |
| 51자 · 1000자 | `400 VALIDATION_FAILED` · `details[0].reasons = ["question 은 1~50자여야 합니다."]` | 검증에서 끊겼다 — AI 를 부르지 않는다 |
| 빈 문자열 | `400 VALIDATION_FAILED` | 같음 |

`ValidationPipe` 가 핸들러보다 먼저 돌기 때문에 **경기가 연결되지 않은 이벤트로도 경계를 확인할 수 있었다** (409 보다 400 이 앞선다).

**AI 서버 쪽도 같이 확인했다** (`uv run uvicorn kbo_ai_server.main:app`, 8000): 정상 질문(`두산 선발 누구야?`)에 7.1초 만에 실제 답변이 왔고, 31자부터 `guardrail_triggered: true` + `"질문이 너무 깁니다. 30자 이내로 다시 입력해주세요."` 가 돌아왔다. **AI 는 아직 30 이다**(§4-1).

**완료 기준 대조**

1. ✅ 51자 질문이 400 `VALIDATION_FAILED` 로 거절된다 — 스펙으로 확인
2. ✅ 저장소에 "300자" 서술이 남아 있지 않다 — 단, 아래 범위 해석 참고

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. AI 의 `MAX_QUESTION_LENGTH` 가 아직 30 이다

AI 담당이 50 으로 맞춰 주기로 했고(2026-09-22 확인), **이 티켓은 `ai/` 를 건드리지 않았다.** 반영 전까지는 31~50자 질문이 AI 까지 갔다가 200 + 안내 말풍선으로 돌아온다 — 지금과 같은 동작이라 새로 깨지는 것은 없지만, DTO 머리말이 드는 *"셋이 같은 값"* 불변식은 그때 성립한다.

### 4-2. FE 짝 티켓이 머지돼야 사용자 눈에 달라진다

[S15P21A503-859](https://ssafy.atlassian.net/browse/S15P21A503-859) 가 화면 입력칸을 50 으로 막는다. **그 전까지 BE 만 머지되면 51자를 친 사용자가 받는 것이 AI 의 안내 말풍선에서 400 에러로 바뀌기만 한다.**

⚠️ **그때 화면에 뜨는 문구가 상한을 알려주지 않는다.** 400 봉투의 `message` 는 `입력값이 올바르지 않습니다.` 이고, 상한을 말해 주는 `question 은 1~50자여야 합니다.` 는 `error.details[].reasons` 안에 있다. 챗봇 화면은 `ApiError.message` 만 읽으므로(`fe/src/app/api/client.ts` · `errorView.ts`) 사용자는 **왜 거부됐는지 모른 채 일반 오류 문구만** 본다. 반면 지금(AI 가드레일)은 *"질문이 너무 깁니다. 30자 이내로 다시 입력해주세요."* 라고 이유를 말해 준다.

**그래서 머지 순서를 859 와 맞추거나 뒤에 두는 것을 권한다.** 859 가 입력칸을 막고 글자수를 표시하면 이 400 은 화면을 거치지 않은 요청에만 닿아 문구 문제가 사라진다.

### 4-3. 지난 계획서·결과 문서의 "300자" 는 고치지 않았다

`docs/plan|result/backend/S15P21A503-182-…` · `docs/plan|result/ai/S15P21A503-835-…` 에 "300자" 서술이 남아 있다. **그 문서들은 *그때 그렇게 정했다* 는 기록**이라 고치면 결정 이력이 사라진다. 완료 기준 2 의 "저장소에 300자 서술이 남아 있지 않다" 를 **살아 있는 서술**(DTO · 컨트롤러 · `ARCHITECTURE.md`)로 한정해 읽었다.

### 4-4. 실행하지 못한 검증

**경기가 연결된 이벤트로는 확인하지 못했다.** 로컬 시드의 이벤트 11건이 전부 `hasGame: false` 라, 50자 이하 질문이 검증을 통과한 뒤 **실제로 AI 까지 가서 답변이 돌아오는 것**은 BE 경로로 보지 못했다(409 로 떨어진다). AI 서버를 직접 호출해 답변이 오는 것은 확인했으므로, 확인 못 한 구간은 BE → AI 호출 한 칸이다. 그 구간은 이 티켓이 건드리지 않았다.

**Swagger 표시를 눈으로 확인하지 않았다.** 문자열 상수만 바뀌었고 `pnpm typecheck` 가 통과했다.
