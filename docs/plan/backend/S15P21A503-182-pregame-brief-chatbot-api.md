# S15P21A503-182 — 경기 사전 정보와 챗봇 API 구현 계획

> ## 이 문서는 2026-09-11 에 다시 썼다
>
> 처음 쓴 계획서(2026-09-10)는 *"첫 조회자가 AI 를 불러 사전 정보를 만들어 캐시한다"* 전제로
> 쓰였고, 그 뒤 두 번의 정정 블록을 머리에 붙인 채였다. 그 사이에 **전제가 세 번 더 바뀌었다** —
> 수집 잡([`-504`](https://ssafy.atlassian.net/browse/S15P21A503-504))이 머지됐고, 계약 문서
> ([`-515`](https://ssafy.atlassian.net/browse/S15P21A503-515))가 응답·에러의 정본이 됐고,
> 중계([`-496`](https://ssafy.atlassian.net/browse/S15P21A503-496))가 **같은 모양의 선례**를 남겼다.
>
> 정정 블록을 하나 더 얹으면 본문 대부분이 틀린 문서가 된다. 그래서 갈아엎고, **아직 유효한
> 결정(대화 맥락 B 안 · 세션 키 사용자 바인딩)은 §7-1 에 그대로 옮겼다.**
>
> | 옛 계획서 | 지금 | 근거 |
> |---|---|---|
> | 새 모듈 `modules/ai-briefs/` | **`modules/betting-events/` 에 얹는다** | `-496` 이 중계를 그렇게 넣었다 (§4-2) |
> | 에러 코드 4종 (`AI_BRIEF_*`) | **2종** `PREGAME_BRIEF_NOT_READY`(404) · `AI_UNAVAILABLE`(502) | 계약 §3 |
> | AI 실패를 503 + `failure` 분류로 | **502 하나.** 분류하지 않는다 | 계약 §2-2 · `ai.port.ts` 의 `AiError` 주석 |
> | 포트에 `askQuestion` 만 연다 | 포트에 **`fetchPregameBrief` 가 이미 있다.** 이 티켓은 `askQuestion` 을 더한다 | `-504` 가 먼저 열었다 |
> | 응답에 `notable_facts` · `key_absence` | **둘 다 없다.** `newsSummary` 문장에 녹아 있다 | [`-474`](https://ssafy.atlassian.net/browse/S15P21A503-474) |
> | 응답 필드표를 계획서가 들고 있음 | **계약 §2-1 · §2-2 · §4-1 이 정본.** 여기서 옮기지 않는다 | `-515` |

## 1. 티켓

- 링크: [S15P21A503-182](https://ssafy.atlassian.net/browse/S15P21A503-182)
- 제목: **[BE] 경기 사전 정보와 챗봇 API 구현**
- 브랜치: `feature/S15P21A503-182-pregame-brief-chatbot-api` ← `develop`
  **아직 만들지 않았다** — [`-522`](https://ssafy.atlassian.net/browse/S15P21A503-522) 가 머지된 뒤 그 시점의 `develop` 에서 딴다
- 담당: 조은진 · 보고자 이예준
- 상위 에픽: [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) — [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.
- 우선순위 Low · 레이블 `AI` · 스토리 포인트 미지정

**완료 기준 (티켓 원문)**

> 로그인 사용자가 사전 정보를 조회할 수 있고 챗봇이 단발 응답을 준다. 실패 시 재시도 가능한
> 오류를 반환한다.

**이 티켓의 성격** — **연동이다.** AI 챗봇·사전정보 생성기는 이미 구현돼 있고, 새 AI 로직을
만들지 않는다. 티켓 원문도 *"AI 서버가 이미 만들어 둔 엔드포인트를 백엔드에서 잇는 작업"* 이라고
못 박아 두었다.

**관련 티켓**

| 티켓 | 제목 | 상태 | 관계 |
|---|---|---|---|
| [-515](https://ssafy.atlassian.net/browse/S15P21A503-515) | [BE] AI 경기 정보 API 계약 문서화 | 완료 | **이 티켓이 구현할 사양의 정본.** `docs/ai_api_contract.md` §2-1 · §2-2 · §3 · §4-1 · §4-2 |
| [-504](https://ssafy.atlassian.net/browse/S15P21A503-504) | [BE] 사전 정보 정오 수집 잡 | 완료 | 이 티켓이 **읽을** `ai_contents` 줄을 채운다. `AiPort` 와 어댑터 2종도 이 티켓이 열었다 |
| [-496](https://ssafy.atlassian.net/browse/S15P21A503-496) | [BE] 실시간 중계 API | 완료 | **모양의 선례.** 이벤트 하위 · 로그인 필요 · 별도 컨트롤러 |
| [-486](https://ssafy.atlassian.net/browse/S15P21A503-486) | [BE] ai_contents 키 구조 정리 | 완료 | `PRE_INFO` 가 `gameId` 로 매달리게 한 작업 |
| [-474](https://ssafy.atlassian.net/browse/S15P21A503-474) | [AI] 뉴스 팀 귀속 | 완료 | 부상자·특이사항 필드를 없애고 `news_summary` 에 녹였다 |
| [-518](https://ssafy.atlassian.net/browse/S15P21A503-518) · [-522](https://ssafy.atlassian.net/browse/S15P21A503-522) | 전적 `null` 응답 | 완료 / 머지 대기 | `recentForm` · `headToHead` 가 `null` 로 오는 근거 |
| [-323](https://ssafy.atlassian.net/browse/S15P21A503-323) | [FE] 경기 사전 정보 영역 표시 | 해야 할 일 | 이 티켓의 `GET` 을 소비한다 |
| [-324](https://ssafy.atlassian.net/browse/S15P21A503-324) | [FE] 경기 정보 챗봇 질의응답 화면 | 해야 할 일 | 이 티켓의 `POST` 를 소비한다 |
| [-492](https://ssafy.atlassian.net/browse/S15P21A503-492) | 상세 응답의 `game` 칸 · 사후 요약 | 미착수 | **이 티켓의 선행이 아니다.** §7-3 참고 |

---

## 2. 왜 이 작업이 필요한가

**만들어 둔 것을 꺼내 줄 창구가 없다.**

```text
AI 서버 (-259 · -260 · -474)  ──→  수집 잡 (-504)  ──→  ai_contents (PRE_INFO)
        생성기는 완성          정오마다 채운다           ↑ 여기까지 왔는데
                                                        읽는 코드가 0줄이다
FE (-323 · -324)  ←─ ???
```

- `ai_contents` 는 **쓰기만 있고 읽기가 없다.** `-504` 가 매일 정오에 채워 넣지만 아무도 안 본다.
- 챗봇은 **BE 경로 자체가 없다.** AI 의 `POST /qna` 는 완성돼 있는데 프론트가 닿을 길이 없다.
- 프론트가 AI 서버를 직접 부르는 선택지는 막혀 있다 — AI 서버는 `allow_origins=["*"]` 에 인증이
  없어, 직접 부르는 구조를 굳히면 **LLM 호출 비용이 외부에 열린 채로 굳는다.**

env 자리도 이미 준비돼 있다. `AI_TIMEOUT_MS`(기본 3000)는 `-504` 가 **챗봇 몫으로 남겨 둔 값**이고
지금 읽는 코드가 없다 — 이 티켓이 처음 쓰고, **그래서 기본값도 여기서 맞춘다** (§7-2 에서 15000 으로).

---

## 3. 현재 상태

### 3-1. AI 서버 — 있다 (건드리지 않는다)

| 메서드 · 경로 | 요청 | 응답 |
|---|---|---|
| `GET /api/pregame` | 쿼리 `team_a`, `team_b` | 순위 2벌 + `news_summary_*` · `recent_form_*` · `head_to_head_*` |
| `POST /qna` | `{ question, session_id, game_id? }` | `{ answer, guardrail_triggered }` |

**`/qna` 에 대해 확인한 사실** (`services/qna_service.py` · `guardrails/input_filter.py`)

- **200 이 아닌 응답이 없다.** 유도성 질문·욕설·300자 초과·LLM 실패 **전부 200 + 고정 문구**다.
  BE 가 상태 코드로 갈 일은 **연결 실패·타임아웃·5xx 뿐**이고, 그래서 계약 §2-2 의 실패가 하나다.
- 맥락은 `session_store.py` 가 **AI 프로세스 메모리에** 세션당 최근 6턴을 들고 있다.
  `session_id` 문자열만 보고 꺼내 주며 **누구 것인지 따지지 않는다** (§7-1 이 여기서 나온다).
- `game_id` 는 **선언만 돼 있고 `answer_question` 이 읽지 않는다.** 계약 §4-2 대로 보내지 않는다.
- 응답이 **오래 걸린다** — RAG 검색 + LLM 호출, 부족하면 웹 검색 + LLM 재호출까지 간다 (§7-2).

### 3-2. 백엔드 — 절반이 있다

| | 상태 |
|---|---|
| `clients/ai/ai.port.ts` | **있다.** `fetchPregameBrief` 하나. `AiError` 는 분류 없는 단일 예외 |
| `clients/ai/adapters/{http,fallback}-ai.adapter.ts` | **있다.** `http` 는 zod 검증 + snake_case→camelCase 정규화, `fallback` 은 고정 안전 응답 |
| `clients/ai/ai.module.ts` | **있다.** `AI_ADAPTER` 로 어댑터 선택, `HttpAiAdapter(baseUrl, AI_PREGAME_TIMEOUT_MS)` |
| `ai_contents` 의 `PRE_INFO` 줄 | **쓰는 코드만 있다** — `PregameCollectWorker` 가 `content = JSON.stringify({ away, home })` 로 넣는다. **읽는 코드 0줄** |
| `AI_TIMEOUT_MS` (기본 3000) | 스키마 검증만 받고 **읽는 코드 0줄.** 챗봇용으로 남겨 둔 자리 |
| `PRE_INFO_TYPE` 상수 | `modules/kbo-games/kbo-games.constants.ts` — **`modules/betting-events` 에서 import 할 수 없다** (depcruise `no-cross-module-import`). §4-6 |
| `BettingEventsController` | 클래스 단위 `@Public()`. **여기에 라우트를 더하면 공개가 된다** — `@Public(false)` 같은 해제 수단이 없다 |
| `BettingEventRelayController` · `...Service` | 로그인 필요 라우트를 **별도 클래스**로 낸 선례 |
| `ERROR_CODES` | `RELAY_NOT_AVAILABLE` · `RELAY_UPSTREAM_FAILED` 는 있고, `PREGAME_BRIEF_NOT_READY` · `AI_UNAVAILABLE` 은 **없다** |

### 3-3. 프론트 — 없다

`fe/src` 전체에 `pregame` · `chatbot` · `ai-questions` 문자열이 **하나도 없다.** `-323`·`-324` 미착수.

---

## 4. 무엇을 할 것인가

**사양의 정본은 [`docs/ai_api_contract.md`](../../ai_api_contract.md) §2-1 · §2-2 · §3 · §4-1 · §4-2 다.**
필드 표를 여기 옮기지 않는다 — 두 문서가 같은 목록을 들면 반드시 어긋난다. 이 절은 **계약을
코드로 옮길 때의 판단**만 적는다.

### 4-1. 엔드포인트 2개

| 메서드 · 경로 | 인증 | 하는 일 |
|---|---|---|
| `GET /api/v1/betting-events/{id}/pregame-brief` | **로그인** | `ai_contents` 의 `PRE_INFO` 줄을 읽어 준다. **AI 를 부르지 않는다** |
| `POST /api/v1/betting-events/{id}/ai-questions` | **로그인** | AI `/qna` 단발 호출. **DB 에 아무것도 쓰지 않는다** |

인증을 로그인으로 정한 근거는 **계약 §2 「인증 — 새로 내는 넷은 전부 로그인이다」**에 있다.
여기서 되풀이하지 않는다. **구현은 아무것도 안 하면 된다** — 전역 `JwtAuthGuard` 가 기본으로
막으므로 두 라우트에 `@Public()` 을 붙이지 않는다.

### 4-2. 파일 — 새 모듈을 만들지 않는다

`-496` 이 중계를 `modules/betting-events/` 안에 **컨트롤러 한 장 + 서비스 한 장**으로 넣었다.
같은 이벤트 하위 경로이고 같은 인가 범위라 **같은 자리에 얹는다.** 새 모듈은 만들지 않는다.

```text
be/src/clients/ai/
├── ai.port.ts                          수정 — askQuestion + AskQuestionParams·AiAnswer 추가
├── ai.module.ts                        수정 — HttpAiAdapter 에 챗봇 타임아웃도 넘긴다
├── ai.module.spec.ts                   수정 — 타임아웃 2개 주입 확인
└── adapters/
    ├── http-ai.adapter.ts              수정 — POST /qna 호출 + zod 검증
    ├── http-ai.adapter.spec.ts         수정
    ├── fallback-ai.adapter.ts          수정 — 고정 안전 답변
    └── fallback-ai.adapter.spec.ts     수정

be/src/modules/betting-events/
├── betting-event-ai.controller.ts      신규 — 두 라우트 (로그인 필요, @Public() 없음)
├── betting-event-ai.service.ts         신규 — ai_contents 읽기 · 포트 호출
├── betting-event-ai.service.spec.ts    신규
├── betting-events.module.ts            수정 — AiModule import · 컨트롤러·서비스 등록
└── dto/
    ├── pregame-brief.response.dto.ts       신규
    ├── ai-question.request.dto.ts          신규
    └── ai-answer.response.dto.ts           신규

be/src/common/ai-content-types.ts       신규 — PRE_INFO_TYPE 이 옮겨 온다 (§4-6)
be/src/modules/kbo-games/kbo-games.constants.ts                 수정 — 그 상수를 덜어낸다
be/src/modules/kbo-games/pregame-collect.worker.ts + .spec.ts   수정 — import 경로만

be/src/common/errors/codes.ts           수정 — PREGAME_BRIEF_NOT_READY · AI_UNAVAILABLE
be/test/auth-guard.e2e-spec.ts          수정 — 두 라우트가 401 인지
be/src/clients/README.md                수정 — ai 절에 챗봇 계약·실패표 추가
be/src/common/config/env.schema.ts      수정 — AI_TIMEOUT_MS 기본값 3000 → 15000 (§7-2)
be/.env.example                         수정 — 같은 값의 주석
docs/ARCHITECTURE.md                    수정 — 엔드포인트 표 2줄
```

### 4-3. 요청 하나가 지나가는 길

```text
GET /api/v1/betting-events/12/pregame-brief
  │ ① 전역 JwtAuthGuard — 토큰 없으면 401
  ▼
BettingEventAiController → BettingEventAiService
  │ ② betting_events → kboGame 조회
  │      이벤트가 없다              → 404 NOT_FOUND
  │      경기가 안 붙어 있다        → 404 PREGAME_BRIEF_NOT_READY
  │ ③ ai_contents 에서 (gameId, type='PRE_INFO') 줄 조회
  │      없다                       → 404 PREGAME_BRIEF_NOT_READY
  │ ④ content JSON 파싱 → gameId · generatedAt(createdAt) 을 얹어 DTO
  ▼
200                                           ← AI 서버를 부르지 않는다

POST /api/v1/betting-events/12/ai-questions
  │ ① 401 · DTO 검증 (400)
  ▼
BettingEventAiService
  │ ② 이벤트 존재만 확인            → 없으면 404 NOT_FOUND
  │ ③ sessionId 앞에 사용자 id 를 붙인다 (§7-1)
  ▼
AiPort.askQuestion  →  HttpAiAdapter  →  AI POST /qna
  │ AiError(연결·타임아웃·5xx)        → 502 AI_UNAVAILABLE
  ▼
200 { answer, isGuardrailTriggered }          ← DB 쓰기 0건
```

**②~③ 의 404 두 가지를 한 코드로 합치는 것은 계약 §2-1 의 결정이다** — 화면 처리가 같고,
상세 응답의 `game` 이 이미 구분을 준다.

### 4-4. 포트에 더하는 것

```ts
export interface AskQuestionParams {
  question: string;
  /** AI 세션 키. 서비스가 사용자 id 를 붙인 값이 넘어온다 (§7-1) */
  sessionId: string;
}

export interface AiAnswer {
  answer: string;
  isGuardrailTriggered: boolean;
}

export interface AiPort {
  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief>;
  askQuestion(params: AskQuestionParams): Promise<AiAnswer>; // ← 이 티켓
}
```

**`AiError` 에 `failure` 분류를 더하지 않는다.** `ai.port.ts` 주석이 *"실패를 HTTP 응답 코드로
바꿔야 하는 -182(챗봇)가 분류를 더할 자리다"* 라고 예고해 두었지만, 계약 §2-2 가 실패를
**502 하나**로 확정했다. 분기하지 않는 값으로 분류를 만들지 않는다 (CLAUDE.md 2-2).
주석의 그 문장은 이 티켓이 **"분류가 필요 없었다"** 로 고친다.

`HttpAiAdapter` 생성자는 타임아웃을 둘 받는다 — `(baseUrl, pregameTimeoutMs, qnaTimeoutMs)`.
두 호출의 성격이 다르다는 `-504` 의 판단을 그대로 잇는다.

### 4-5. 저장된 JSON 을 읽을 때

`ai_contents.content` 는 `-504` 가 넣은 `JSON.stringify({ away, home })` 다. **이미 camelCase 이고
어댑터의 zod 검증을 통과한 값**이라 재정규화가 필요 없다.

그래도 **읽을 때 zod 로 한 번 더 본다.** 이유가 둘이다.

**① `content` 는 JSON 칸이 아니라 그냥 문자열 칸이다.** 스키마가 `content String` 이라 Prisma 가
주는 타입은 `string` 이고, `JSON.parse` 의 반환 타입은 **`any`** 다.

```ts
const brief = JSON.parse(row.content) as PregameBrief;  // ← 확인이 아니라 선언이다
brief.away.newsSummary   // 타입상 string. 실제로는 undefined 일 수 있다
```

`as` 로 눌러 담으면 값이 어긋나도 아무도 안 막고, `undefined` 가 그대로 응답에 실려 FE 까지
간다. **`any` 를 타입으로 바꾸는 정직한 방법이 런타임 검증뿐이다** — 저장소가 zod 를 쓰는 다른
세 자리(`env.schema.ts` · 네이버 어댑터 · AI 어댑터)와 같은 이유다.

**② 그 줄은 "우리가 방금 만든 값" 이 아니라 과거 배포가 넣어 둔 값이다.**
`UNIQUE(type, eventKey, gameKey)` 와 워커의 "이미 있으면 건너뛴다" 때문에 **경기당 한 줄이 한 번
쓰이고 끝난다** — 덮어쓰기도 마이그레이션도 없다. 코드는 배포하면 새 버전이 되지만 DB 에 든
JSON 은 넣던 날의 모양 그대로 남는다.

| 앞으로 응답 모양이 바뀌면 | 옛 줄 | zod 가 하는 일 |
|---|---|---|
| 필드가 **없어진다** (`-474` 가 한 일) | 쓰이지 않는 키가 남는다 | 조용히 버린다. 문제 없음 |
| 필드가 **생긴다** | 그 키가 없다 | **던진다** ← 실제로 깨지는 쪽 |

| 파싱 실패했을 때 | 선택 |
|---|---|
| 404 `PREGAME_BRIEF_NOT_READY` 로 감춘다 | ❌ 우리 버그가 "아직 준비 안 됨"으로 위장된다 |
| **던진다 → 전역 필터가 500 `INTERNAL_ERROR`** | ✅ 로그에 남고 조용히 묻히지 않는다 |

### 4-6. `PRE_INFO_TYPE` 을 옮긴다

지금 `modules/kbo-games/kbo-games.constants.ts` 에 있는데, depcruise `no-cross-module-import` 가
`modules/betting-events` → `modules/kbo-games` import 를 **error 로 막는다.**

- 문자열 `'PRE_INFO'` 를 양쪽에 적는다 → 두 곳이 어긋날 자리를 만든다
- **`be/src/common/ai-content-types.ts` 로 옮긴다** ✅ — `common/bigint-range.ts` 와 같은 자리이고,
  `-492`·`-494` 의 `RESULT_SUMMARY` 도 같은 파일로 들어올 값이다

`@app/shared` 로 올리지 않는다 — `ai_contents.type` 은 BE 내부 값이고 FE·컨트랙트가 쓰지 않는다.

### 4-7. 요청 DTO 검증 — AI 의 규칙을 복제하지 않는다

| 필드 | BE 검증 | 왜 |
|---|---|---|
| `question` | 필수 · 비어 있지 않음 · **최대 1000자** | 빈 문자열은 부를 이유가 없어 400. 1000자는 **남용 방어**지 사양이 아니다 |
| `sessionId` | 필수 · 비어 있지 않음 · 최대 100자 | FE 가 발급한 UUID |

**AI 의 300자 제한(`MAX_QUESTION_LENGTH`)을 BE 에 복제하지 않는다.** 복제하면 ① 두 곳이
어긋나고 ② 사용자가 받는 것이 AI 의 친절한 한국어 안내(`"질문이 너무 깁니다…"` +
`guardrail_triggered`) 대신 `VALIDATION_FAILED` 가 된다. 300~1000자 구간은 **AI 가 가드레일
응답으로 답하게 둔다.**

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 챗봇 어댑터 | `http-ai.adapter.spec.ts` — `/qna` 로 POST 하는가 · `guardrail_triggered`→`isGuardrailTriggered` · **`game_id` 를 안 보내는가** · 타임아웃/연결실패/5xx → `AiError` · 응답 형식 불일치 → `AiError` |
| 2. 폴백 어댑터 | `fallback-ai.adapter.spec.ts` — 던지지 않고 고정 문구를 준다 |
| 3. 어댑터 선택 | `ai.module.spec.ts` — `http` 에 **타임아웃 2개**가 각각 맞게 주입되는가 |
| 4. 사전 정보 서비스 | `betting-event-ai.service.spec.ts` — ① 줄이 있으면 그대로 준다 ② **AI 포트를 부르지 않는다** ③ 줄이 없으면 404 ④ 경기 연결 없으면 404 (같은 코드) ⑤ 이벤트 없으면 `NOT_FOUND` ⑥ `BIGINT` 범위 초과 id ⑦ **content 파싱 실패는 던진다** |
| 5. 챗봇 서비스 | 같은 spec — ① 세션 키에 사용자 id 가 붙는가 ② `AiError` → 502 `AI_UNAVAILABLE` ③ **DB 쓰기 0건** (prisma 목의 create 호출 없음) |
| 6. 인증 | `be/test/auth-guard.e2e-spec.ts` — 두 라우트가 **401**, 기존 공개 라우트는 그대로 200 |
| 7. 모듈 경계 | `pnpm depcruise` — `no-cross-module-import` · `ports-only-no-adapter-import` |
| 8. 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm test` **각각 1회** |

`pnpm migrate` 는 실행 대상이 **아니다** — 스키마를 바꾸지 않는다.

**e2e spec 파일을 새로 만들지 않는다.** `-496` 이 같은 판단을 했다 — 두 경로 모두 바깥 의존
(AI 서버 · 정오 잡이 채운 줄)이 있어 e2e 로 의미 있게 세우기 어렵고, 인증만 `auth-guard`
e2e 에 한 줄씩 더한다. 나머지는 서비스 단위 테스트가 덮는다.

**수동 확인(선택):** `AI_ADAPTER=http` + `ai/dev-all.sh` 로 AI 서버를 띄우고 실제 경기 하나로
두 경로를 호출한다. GMS API 키·네이버 뉴스 키가 있어야 가능하므로, **못 하면 결과 문서에
"실행하지 못한 검증"으로 적는다.**

---

## 6. 하지 않을 것

- **AI 서버(`ai/`) 수정.** 다른 파트 영역이고 이 티켓은 연동이다.
- **프론트(`fe/`) 구현.** `-323`·`-324` 의 몫이다.
- **사전 정보 생성·재생성.** `-504`(정오 잡)와 `-491`(이벤트 생성 워커)이 맡는다. 이 티켓은 **읽기만** 한다.
- **캐시 무효화 · 관리자 강제 재수집 API.** 요청받지 않았다.
- **상세 응답의 `game` 칸 추가 · 사후 요약.** `-492` 다 (§7-3).
- **대화 이력 저장.** 완료 기준이 금지한다. BE 는 DB 에 한 줄도 쓰지 않는다.
- **경기 밖 일반 챗봇 경로.** AI `/qna` 는 받지만 부를 화면이 없다 (계약 §5).
- **레이트리밋 도입.** `@nestjs/throttler` 가 없고, 넣는 것은 별도 결정이다.
- **스키마 변경 · 마이그레이션.**

---

## 7. 열린 질문 · 결정

### 7-1. ✅ 대화 맥락 — B 안 (2026-09-10 확정, 그대로 유효)

완료 기준의 옛 문장은 *"대화 이력을 …요청에 함께 받는다"* 였는데 **AI 의 `/qna` 는 반대로
만들어져 있다** — `session_id` 만 받고 맥락은 AI 프로세스 메모리에 있다.

| | 방식 | 타 파트 변경 | 맥락 품질 |
|---|---|---|---|
| A | AI 에 `history` 파라미터 추가 요청 | **필요** | 유지 |
| **B** | **FE 가 만든 `sessionId` 를 BE 가 통과만 시킨다. BE 는 아무것도 저장 안 한다** | **없음** | 유지 |
| C | FE 가 이력을 보내고 BE 가 질문 앞에 붙여 전달 | 없음 | **저하 + 프롬프트 주입 표면** |

**→ B.** C 는 사용자 문자열을 프롬프트에 이어 붙여 가드레일 우회 표면을 새로 만든다 —
**예측 금지가 이 프로젝트에서 제일 무거운 규칙인데**(CLAUDE.md §7) 얻는 것보다 잃는 것이 크다.
A 는 옳지만 이미 완료된 다른 파트의 코드를 고치는 일이라 이 티켓 안에서 안 끝난다.
지금 티켓 원문도 *"대화 이력을 서버에 저장하지 않는다"* 로 바뀌어 있어 B 와 어긋나지 않는다.

**딸려 나오는 것 — 세션 키에 사용자 번호를 붙인다.**

AI 의 `session_store.py` 는 `session_id` 문자열만 보고 맥락을 꺼내 주며 **누구 것인지 따지지
않는다.** 남의 `sessionId` 를 찍으면 **그 사람의 대화 맥락이 내 답변에 섞여 나온다.**

```text
FE 가 준 값          "abc123"
BE 가 AI 로 넘길 값   "42:abc123"     ← 42 = 로그인한 사용자 id
```

AI 입장에서는 여전히 **불투명한 문자열 키 하나**라 계약이 달라지지 않는다. 챗봇이 로그인
필수이므로 사용자 id 는 항상 있다.

**남는 한계 (알고 넘어간다)** — 셋이다.

1. **AI 서버를 재시작하면** 진행 중이던 맥락이 사라진다. 사용자에게는 "갑자기 앞을 못 알아듣는"
   것으로 보인다. 컨테이너가 1대인 지금은 드물다.
2. **AI 서버를 2대 이상으로 늘리면 깨진다** — 요청이 다른 대에 붙으면 맥락이 없다.
   그때는 A 로 가야 하고, 이 절이 그 근거가 된다.
3. **세션 키가 영원히 안 지워진다.** `_sessions` 는 `defaultdict` 라 `get_history()` 로 **읽기만
   해도 키가 생기고**, 만료 처리도 정리 코드도 없다. 세션당 6턴이 상한이라 한 세션이 무한히
   커지진 않지만 **세션 수 자체가 재시작 때까지 단조 증가한다.** 발표 규모에서 터질 양은
   아니지만 구조상 새는 것은 맞다. AI 파트 영역이라 이 티켓에서 손대지 않는다 — §7-5 참고.

### 7-2. ✅ `AI_TIMEOUT_MS` = **15000** (2026-09-11 확정)

`-504` 가 타임아웃을 둘로 나누면서 `AI_TIMEOUT_MS`(3초)를 **챗봇 몫으로 남겼다.** 그 값을 이
티켓이 처음 읽으므로 여기서 맞춘다.

**AI 담당자 확인 (2026-09-11): 일반적인 응답은 5초. 단 모델을 바꿀 수도 있다.**

**5초는 타임아웃 값이 아니라 타임아웃을 정하는 입력값이다** — typical 에 맞춰 자르면 정상 응답의
절반이 502 가 된다. 실제 경로는 이렇게 갈린다:

| 경로 | 하는 일 | 시간 |
|---|---|---|
| 정상 | RAG 1회 → LLM 1회 | **~5초** (담당자 기준) |
| 후속 질문 | RAG **2회** → LLM 1회 | 더 김 |
| 근거 부족 폴백 | RAG → LLM → 네이버 뉴스 → LLM 재호출 | 훨씬 김 |

> **RAG 가 조건부로 2번 돈다.** `_retrieve_with_context` 는 이전 대화가 있으면 단독 질문 검색과
> 맥락 포함 검색을 **둘 다** 돌리고, `rag_client.py` 의 httpx 타임아웃이 각 10초다.

> ⚠️ **AI 쪽에는 상한이 사실상 없다.** `_build_client()` 가 `OpenAI(api_key=…, base_url=…)` 로
> 끝나고 **`timeout` 인자를 주지 않는다** — openai SDK 기본값은 600초 + 재시도 2회다.
> 즉 **이 값이 `/qna` 호출 경로의 유일한 상한이다.** 모델을 바꿀 예정이라면 더 그렇다.

| 안 | 대가 |
|---|---|
| 3000 (현행) · 5000 | 정상 응답이 절반 넘게 502 로 바뀐다 |
| **15000** ✅ | 정상의 3배 여유. 모델 교체·순간 지연을 흡수하고 채팅 UI 가 기다릴 만하다 |
| 30000 | 폴백 경로까지 덮지만, 30초 스피너 끝에 오는 것이 고정 문구(`"확인이 어렵습니다"`)일 확률이 높다 |

**→ 15000.** 이름은 그대로 두므로 `env.schema.ts` · `.env.example` 의 기본값과 주석 한 줄씩만
고친다. env 값이라 실측 후 조정할 수 있고, `AI_QNA_TIMEOUT_MS` 를 새로 만들지 않는다 — 그러면
`AI_TIMEOUT_MS` 가 계속 아무도 안 읽는 값으로 남는다.

### 7-3. ✅ `-492`(상세 응답의 `game` 칸)를 기다리지 않는다

계약 §2-5 는 *"`game` 이 이 화면의 스위치다 — `null` 이면 네 API 를 아예 부르지 않는다"* 로
정했고, 그 칸은 `-492` 가 넣는다. **이 티켓은 그것을 기다리지 않는다.**

- 두 API 는 `game` 칸 없이도 **혼자 옳게 동작한다** — 경기 연결이 없으면 404
  `PREGAME_BRIEF_NOT_READY` 다 (§4-3). 스위치는 화면이 헛걸음을 줄이려는 최적화지 정합성
  조건이 아니다.
- 순서를 묶으면 BE 두 티켓이 직렬이 되고, `-323`·`-324` 가 더 늦어진다.

### 7-4. ✅ 컨트롤러는 `BettingEventAiController` 하나

두 라우트를 한 클래스에 둔다. 하는 일(DB 읽기 / AI 호출)은 다르지만 **인가 범위가 같고 둘 다
경기 상세 화면의 AI 영역**이다. `-496` 이 라우트 하나에 클래스 하나를 쓴 것은 중계가 하나였기
때문이지 규칙이 아니다.

### 7-5. ⏸ 대화 맥락을 BE DB 로 옮기는 건 — **이 티켓 밖. 다음 주 AI 담당자와 논의**

§7-1 의 한계 셋(재시작 소멸 · 다중 인스턴스 · 세션 키 누적)을 근본적으로 없애려면 맥락을
**BE Postgres 로 옮기고 AI 에 `history` 를 실어 보내는** 구조가 된다(= A 안). 논의를 다시 열 때
잃어버리지 않도록 여기 적어 둔다. **182 는 현행 B 안으로 간다.**

**먼저 걸리는 것** — 티켓 원문과 계약 §2-2 가 둘 다 *"대화 이력을 서버에 저장하지 않는다"* 로
명시돼 있다. 옮기려면 **완료 기준과 계약 문서를 먼저 고쳐야 한다.**

**옮긴다는 게 뜻하는 것** — 저장소만 바꾸는 일이 아니다. AI 가 BE 의 DB 를 직접 읽는 길은 없다
(파트 경계이기도 하고, `ai/server` 의존성이 fastapi·httpx·openai·pydantic-settings·uvicorn
**다섯 개뿐이라 DB 드라이버가 없다** — RAG 조차 `kbo-chatbot`(8010) 에 HTTP 로 위임한다).
그래서 `/qna` 가 `history` 를 받도록 **완료된 AI 코드를 고치는 일**이 반드시 딸려 온다.

| | |
|---|---|
| **얻는 것** | 재시작·다중 인스턴스에 안 깨진다 (스케일아웃이 열린다) · 세션 누수 소멸 · 소유권 검증이 정직해진다 (§7-1 의 `"42:abc123"` 프리픽스 꼼수가 `where { sessionId, userId }` 로 대체된다) · 질문·가드레일 집계 가능 |
| **치르는 것** | **개인정보 보존 정책이 새 숙제가 된다** (보존 기간·삭제·탈퇴 시 처리 — 지금은 "안 남는다" 가 곧 정책이다) · 완료된 타 파트 코드 수정 · `sessionId` 발급 주체가 BE 로 옮겨 가면 계약 §2-2 와 FE `-324` 도 따라 움직인다 · 테이블 + 마이그레이션 + 정리 잡 |

> 레이턴시는 단점이 아니다. DB 조회 한 번은 LLM 왕복(§7-2) 옆에서 무시할 수준이다.

**선택지는 둘이 아니라 넷이다**

| | 무엇 | 고치는 곳 | 해결되는 한계 |
|---|---|---|---|
| **현행 (B 안)** | AI 프로세스 메모리 | — | 없음 |
| 최소 보수 | AI 가 세션에 TTL·상한만 건다 | AI 파일 1개 | §7-1 의 3 |
| AI 쪽 외부화 | 세션 저장소를 Redis 등으로 | AI + 인프라 (**저장소에 Redis 가 아예 없다**) | 1 · 2 · 3 |
| BE DB 이전 (A 안) | BE 가 소유, AI 에 history 전달 | BE + AI + 계약 + FE | 전부 |

**논의 때 꺼낼 판단** — 옮겨서 갚는 제일 큰 값은 **스케일아웃**인데 AI 서버를 늘릴 계획이 지금
없다. 반대로 **DB 에 넣는 순간 지는 빚(보존 정책)은 즉시 발생한다.** 실제로 지금 새고 있는 것은
§7-1 의 3 하나이고 그건 "최소 보수" 로 끝난다. **그것만 AI 파트 티켓으로 내는 것을 제안한다.**
