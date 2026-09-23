# S15P21A503-860 · 질의응답 질문 길이 상한을 낮춘다

| | |
|---|---|
| 티켓 | [S15P21A503-860](https://ssafy.atlassian.net/browse/S15P21A503-860) · 작업 · `BE` · Medium |
| 제목 | [BE] 질의응답 질문 길이 상한을 50자로 낮춘다 |
| 브랜치 | `bugfix/S15P21A503-860-question-length-limit` — `develop` @ `a001b82b` 에서 2026-09-22 생성 |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 관련 | [-859](https://ssafy.atlassian.net/browse/S15P21A503-859) (FE 짝 티켓 · `QUESTION_MAX_LENGTH` · `해야 할 일`) · [-835](https://ssafy.atlassian.net/browse/S15P21A503-835) (AI 가드레일 300 → 30 · `완료`) · [-182](https://ssafy.atlassian.net/browse/S15P21A503-182) (지금의 1000자를 정한 티켓) |

**완료 기준 (티켓 원문)**

1. 51자 질문이 400 `VALIDATION_FAILED` 로 거절된다
2. 저장소에 "300자" 서술이 남아 있지 않다

---

## 1. 왜 이 작업이 필요한가

질문 길이를 보는 자리가 **BE 와 AI 둘**인데, 둘이 하는 일이 다르다.

- **AI**(`guardrails/input_filter.py`)는 상한을 넘으면 **200 + 안내 문구 + `isGuardrailTriggered: true`** 로 답한다. LLM 을 부르기 전에 걸러서 화면에 말풍선으로 사유를 띄우는 경로다.
- **BE**(`AiQuestionRequestDto`)는 상한을 넘으면 **400 `VALIDATION_FAILED`** 다. 에러 화면 경로다.

[-182](https://ssafy.atlassian.net/browse/S15P21A503-182) 은 이 둘을 **일부러 어긋나게** 뒀다. BE 의 1000자는 "사양이 아니라 남용 방어"고, 그 사이 구간은 AI 가 친절한 안내로 답하게 둔다 — DTO 머리말에 `## AI 의 검증 규칙을 여기에 복제하지 않는다` 라는 제목으로 근거까지 적혀 있다. [-835](https://ssafy.atlassian.net/browse/S15P21A503-835) 가 AI 값을 300 → 30 으로 낮출 때도 이 구조를 근거로 BE·FE 를 건드리지 않았다.

**이 티켓은 그 결정을 뒤집는다.** 사이 구간을 없애고 BE 가 먼저 400 으로 끊는다. 뒤집는 것 자체가 나쁘지는 않다 — [-859](https://ssafy.atlassian.net/browse/S15P21A503-859) 가 FE 입력칸을 같은 값으로 막으면 "길게 다 쓰고 보낸 뒤에야 거부당하는" 경험이 사라지고, 그때 BE 400 은 화면이 이미 막은 것을 뚫고 온 요청에만 닿는다. 다만 **머리말에 근거가 적힌 결정을 뒤집는 것이므로, 주석을 같이 고치지 않으면 코드와 주석이 정면으로 어긋난다.**

## 2. 현재 상태

### 2-1. 지금 저장소에 박혀 있는 값 (실측)

| 자리 | 파일 | 값 | 초과하면 |
|---|---|---|---|
| AI 가드레일 | `ai/server/src/kbo_ai_server/guardrails/input_filter.py:12` | **30** → **50** (AI 담당이 맞춰 준다) | 200 + `"질문이 너무 깁니다. N자 이내로…"` |
| BE 검증 | `be/src/modules/betting-events/dto/ai-question.request.dto.ts:39` | **1000** (`@Length(1, 1000)`) | 400 `VALIDATION_FAILED` |
| FE 입력칸 | `fe/src/features/game-info/model/types.ts:241` | **1000** (`QUESTION_MAX_LENGTH`) | 입력이 막힘 (`maxLength`) |
| 서술 | DTO 머리말 · 컨트롤러 Swagger · `docs/ARCHITECTURE.md` | **300** | — (문서만) |

### 2-2. 50 자로 모으면 사용자가 받는 것

| 질문 길이 | 결과 |
|---|---|
| ~50자 | AI 로 간다 (AI 도 50 이므로 통과) |
| 51자 이상 | 400 `VALIDATION_FAILED` — AI 를 부르지 않는다 |

**BE 가 먼저 간다.** AI 가 아직 30 인 동안에는 31~50자가 AI 까지 갔다가 200 + 안내 말풍선으로 돌아오지만, AI 쪽이 50 으로 맞춰지면 그 구간이 사라지고 길이 판정이 한 값으로 모인다.

## 3. 무엇을 할 것인가

**상한은 `50` 이다** — AI 가드레일과 같은 값이다. 아래 네 곳을 맞춘다.

### 3-1. `be/src/modules/betting-events/dto/ai-question.request.dto.ts`

| 줄 | 지금 | 바꿀 것 |
|---|---|---|
| 12–20 | `## AI 의 검증 규칙을 여기에 복제하지 않는다` 절 (1000자는 "남용 방어", 300~1000 구간은 AI 담당) | 절 제목과 본문을 **뒤집힌 결정으로** 다시 쓴다 — 이제 50자는 **사양**이고 BE 가 AI 가드레일과 같은 값으로 먼저 400 으로 끊는다는 것, 그래서 두 값이 **같이 움직여야 한다**는 것을 적는다 |
| 36 | `maxLength: 1000` | `maxLength: 50` |
| 39 | `@Length(1, 1000, { message: 'question 은 1~1000자여야 합니다.' })` | `@Length(1, 50, { message: 'question 은 1~50자여야 합니다.' })` |

25–29 줄의 `sessionId` 절([-674](https://ssafy.atlassian.net/browse/S15P21A503-674))은 길이와 무관하므로 건드리지 않는다.

### 3-2. `be/src/modules/betting-events/betting-event-ai.controller.ts`

| 줄 | 지금 | 바꿀 것 |
|---|---|---|
| 219–220 | `질문이 300자를 넘거나 부적절한 표현을 담으면 400 이 아니라 200 + 안내 문구가 나간다 … 400 은 빈 질문·1000자 초과 같은 형식 오류다.` | 길이를 **400 절로 옮긴다** — 51자 이상은 400 이다. 200 + 안내 문구로 남는 것은 욕설·유도성 질문뿐 |
| 227 | `` `question` 이 길이 규칙(1~1000자)을 벗어났다 `` | `1~50자` |

### 3-3. `docs/ARCHITECTURE.md:204`

`유도성 질문·욕설·300자 초과는 400 이 아니라 200 + 정형 문구` → 길이를 이 목록에서 빼고 400 쪽 서술로 옮긴다 (50자 초과 → 400). 같은 줄의 나머지(세션 키·타임아웃·502)는 건드리지 않는다.

### 3-4. `be/src/modules/betting-events/dto/ai-question.request.dto.spec.ts` (신설)

완료 기준 1("51자 질문이 400 으로 거절된다")을 **자동으로 확인할 수단이 지금 없다.** `ai-questions` 경로에는 e2e 스펙이 없고(`be/test/` 에 해당 파일 없음), 전 구간 e2e 를 새로 세우는 것은 상한 숫자 하나를 확인하자고 하기엔 과하다.

그래서 `plainToInstance` + `validate` 로 DTO 만 직접 때리는 스펙을 둔다 — 50자 통과 · 51자 거부 · 빈 문자열 거부, 세 케이스.

**컨벤션에 맞는 자리다.** [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) 의 "테스트 3층" 표가 단위 테스트를 `be/src/**/*.spec.ts` · DB 안 씀 · "로직 하나의 동작"으로 규정하고, `be` 의 jest 는 `rootDir: "src"` + `testRegex: ".*\.spec\.ts$"` 라 파일을 놓기만 하면 `pnpm --filter be test` 가 집는다. `be/src` 의 단위 스펙 87개가 전부 소스 옆에 붙어 있고, `common/config/env.schema.spec.ts` 는 **스키마의 검증 규칙을 직접 때리는** 같은 성격의 스펙이다. `dto/` 폴더 안에 spec 이 아직 없을 뿐이다.

## 4. 검증

### 4-1. 자동

| 단계 | 확인 방법 |
|---|---|
| DTO 경계값 | `pnpm --filter be test -- ai-question.request.dto` → 50자 통과, 51자 거부, `''` 거부 |
| 린트·타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |
| "300자" 잔존 | `grep -rn "300자" be/src fe/src docs be/src/modules/README.md` → 지난 계획서·결과 문서(§5) 외에 결과 없음 (완료 기준 2) |

### 4-2. 수동

| 단계 | 확인 방법 |
|---|---|
| Swagger 서술 | `pnpm dev` → `/api/v1/docs` 의 `POST /betting-events/{id}/ai-questions` 설명에서 길이가 **400 절**에 있고 200 절에 없는지 본다 |
| 실제 400 | 로그인 토큰으로 51자 질문을 `POST` → `400 VALIDATION_FAILED`, 응답 메시지가 `1~50자` |

## 5. 하지 않을 것

- **`ai/` 를 건드리지 않는다.** `MAX_QUESTION_LENGTH` 를 50 으로 맞추는 것은 AI 담당이 따로 한다. 이 티켓은 `BE` 라벨이다.
- **`fe/` 를 건드리지 않는다.** `QUESTION_MAX_LENGTH` 와 주석 두 곳은 [-859](https://ssafy.atlassian.net/browse/S15P21A503-859) 의 범위다.
- **BE·AI 가 값을 공유하는 층을 새로 만들지 않는다.** TypeScript 와 Python 사이에 상수를 나르는 자리가 지금 없고, 숫자 하나 때문에 만들 것이 아니다. 대신 양쪽 주석이 서로를 가리키게 둔다.
- **지난 계획서·결과 문서의 "300자" 서술을 고치지 않는다** (`docs/plan|result/backend/S15P21A503-182-…`, `docs/plan|result/ai/S15P21A503-835-…`). 그 문서들은 *그때 그렇게 정했다* 는 기록이다. 완료 기준 2 의 "저장소에 300자 서술이 남아 있지 않다"를 **살아 있는 서술 세 곳**(DTO · 컨트롤러 · `ARCHITECTURE.md`)으로 한정해서 읽었다.
- 욕설 필터·세션 키·타임아웃 등 같은 문단에 있는 다른 서술은 건드리지 않는다.

## 6. 남은 위험

1. **AI 반영 전에는 31~50자가 AI 왕복을 한 번 더 돈다.** AI 담당이 50 으로 맞춰 주기로 했으므로 그 사이의 과도기다.
2. **[-859](https://ssafy.atlassian.net/browse/S15P21A503-859) 가 머지돼야 사용자 눈에 달라지는 것이 생긴다.** FE 입력칸이 1000 인 동안에는 51자를 친 사용자가 받는 것이 안내 말풍선에서 400 에러로 바뀔 뿐이다 — 짝 티켓의 채택이 전제다.
