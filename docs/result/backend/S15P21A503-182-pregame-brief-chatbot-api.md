# S15P21A503-182 — 경기 사전 정보와 챗봇 API 결과

- 티켓: [S15P21A503-182](https://ssafy.atlassian.net/browse/S15P21A503-182) — [BE] 경기 사전 정보와 챗봇 API 구현
- 브랜치: `feature/S15P21A503-182-pregame-brief-chatbot-api` ← `develop` (`1211826`)
- 계획서: [`docs/plan/backend/S15P21A503-182-pregame-brief-chatbot-api.md`](../../plan/backend/S15P21A503-182-pregame-brief-chatbot-api.md)

> **한 줄 결과** — 경기 상세 화면의 AI 영역 두 경로(`GET .../pregame-brief` · `POST .../ai-questions`)를
> 열었다. **사전 정보는 미리 만들어 둔 것을 읽기만 하고, 챗봇은 AI 를 부르되 DB 에 한 줄도 쓰지 않는다.**

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말 넷이다.

| 말 | 뜻 |
|---|---|
| **AI 서버** | `ai/` 폴더의 FastAPI 서버(8000). 경기 사전 정보를 만들고 질문에 답한다. **백엔드와 별개 프로세스**이고 이 티켓은 그 코드를 건드리지 않는다 |
| **사전 정보** | 경기 시작 전에 보여주는 사실 묶음 — 양 팀 순위·최근 5경기·상대전적·뉴스 요약. **승패 예측이 아니다** (이 프로젝트에서 AI 는 정보 제공만 한다) |
| **`ai_contents`** | AI 산출물을 담는 DB 테이블. 사전 정보는 `type='PRE_INFO'` 줄로 **경기(`gameId`)에 매달려** 저장된다 |
| **포트 / 어댑터** | 백엔드가 바깥(체인·AI·네이버)과 말하는 방식. `modules/` 는 **포트(인터페이스)** 만 알고 실제 HTTP 호출은 `adapters/` 가 한다 |

### 이 티켓이 메운 구멍

```
AI 서버 (-259 · -260 · -474)  ──→  정오 수집 잡 (-504)  ──→  ai_contents (PRE_INFO)
        생성기는 완성            매일 정오에 채운다            ↑ 읽는 코드가 0줄이었다
                                                             │
FE (-323 · -324)  ←────────── 이 티켓 ────────────────────────┘
```

**만들어 두기만 하고 꺼내 줄 창구가 없던 상태**였다. 챗봇도 AI 쪽은 완성돼 있는데 프론트가
닿을 BE 경로가 없었다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```
be/src/clients/ai/                          ← AI 서버와 말하는 계층
├── ai.port.ts                     수정   askQuestion 추가 (AskQuestionParams · AiAnswer)
├── ai.module.ts                   수정   HttpAiAdapter 에 챗봇 타임아웃도 넘긴다
└── adapters/
    ├── http-ai.adapter.ts         수정   POST /qna 호출 + zod 검증, 타임아웃 2개
    └── fallback-ai.adapter.ts     수정   AI 서버 없이도 돌게 하는 고정 답변

be/src/modules/betting-events/              ← 기존 모듈에 얹었다 (새 모듈을 만들지 않았다)
├── betting-event-ai.controller.ts   신규  두 라우트. 로그인 필요
├── betting-event-ai.service.ts      신규  ai_contents 읽기 · 포트 호출
├── betting-events.module.ts         수정  AiModule import · 컨트롤러·서비스 등록
└── dto/
    ├── pregame-brief.response.dto.ts   신규
    ├── ai-question.request.dto.ts      신규
    └── ai-answer.response.dto.ts       신규

be/src/common/
├── ai-content-types.ts            신규   PRE_INFO_TYPE 이 이사 왔다 (§2-5)
├── config/env.schema.ts           수정   AI_TIMEOUT_MS 기본값 3000 → 15000
└── errors/codes.ts                수정   PREGAME_BRIEF_NOT_READY · AI_UNAVAILABLE

be/src/modules/kbo-games/          수정   상수를 덜어내고 import 경로만 바꿈
be/.env.example                    수정   AI_TIMEOUT_MS 주석
be/src/clients/README.md           수정   ai 절에 챗봇 계약·실패표
docs/ARCHITECTURE.md               수정   엔드포인트 표 2줄
```

### 요청 두 개가 지나가는 길

**두 경로가 하는 일이 정반대다.** 한쪽은 DB 만 읽고 AI 를 안 부르며, 다른 쪽은 AI 만 부르고
DB 에 안 쓴다.

```
GET /api/v1/betting-events/12/pregame-brief
  │ ① 전역 JwtAuthGuard — 토큰 없으면 여기서 401
  ▼
BettingEventAiController → BettingEventAiService
  │ ② betting_events → kboGame
  │      이벤트가 없다        → 404 NOT_FOUND
  │      경기가 안 붙어 있다  → 404 PREGAME_BRIEF_NOT_READY
  │ ③ ai_contents 에서 (gameId, type='PRE_INFO')
  │      없다                 → 404 PREGAME_BRIEF_NOT_READY
  │ ④ content(JSON 문자열) → zod 검증 → gameId · generatedAt 을 얹어 DTO
  ▼
200                                         ← 🔴 AI 서버를 부르지 않는다

POST /api/v1/betting-events/12/ai-questions
  │ ① 401 · DTO 검증(400)
  ▼
BettingEventAiService
  │ ② 이벤트 존재만 확인      → 없으면 404 NOT_FOUND
  │ ③ sessionId 앞에 사용자 id 를 붙인다 ("abc123" → "42:abc123")
  ▼
AiPort.askQuestion → HttpAiAdapter → AI 서버 POST /qna
  │ AiError(연결·타임아웃·5xx) → 502 AI_UNAVAILABLE
  ▼
200 { answer, isGuardrailTriggered }         ← 🔴 DB 쓰기 0건
```

### 응답 계약

**필드 표의 정본은 [`docs/ai_api_contract.md`](../../ai_api_contract.md) §2-1 · §2-2 · §4-1 이다.**
두 문서가 같은 목록을 들면 반드시 어긋나므로 여기서 옮기지 않는다. 구현이 끝났으니 앞으로는
Swagger(`/docs`)가 그 자리를 넘겨받는다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 새 모듈을 만들지 않고 `betting-events` 에 얹었다

계획서 초안은 `modules/ai-briefs/` 라는 새 모듈이었다. 중계(`-496`)가 같은 모양의 라우트를
`betting-events` 안에 컨트롤러 한 장 + 서비스 한 장으로 넣어 둔 선례가 있어 그쪽에 맞췄다.

**다만 컨트롤러는 반드시 따로 만들어야 했다.** 기존 `BettingEventsController` 는 클래스 단위
`@Public()` 이고, `Public` 데코레이터가 `SetMetadata(key, true)` 하나뿐이라 **`@Public(false)`
같은 해제 수단이 없다.** 그 클래스에 라우트를 더하면 **그 순간 공개가 된다.**

결과적으로 이 모듈의 컨트롤러는 넷이고 **인가 범위로 나뉜다** — 관리자 전용 · 공개 ·
로그인 필요 둘(중계 · AI).

경로 충돌은 없다. `GET :id` 와 `GET :id/pregame-brief` 는 세그먼트 수가 다르다.

### 2-2. 로그인을 요구하는데 **코드로는 아무것도 하지 않았다**

전역 `JwtAuthGuard` 가 기본으로 막으므로 **`@Public()` 을 안 붙이는 것**이 구현의 전부다.
근거는 계약 §2 에 있고 여기 되풀이하지 않는다. 이것이 지켜지는지는 `auth-guard.e2e-spec.ts`
에 두 경로를 추가해 확인한다 — 나중에 누가 라우트를 공개 컨트롤러로 옮기면 **거기서만 잡힌다.**

### 2-3. 저장된 JSON 을 zod 로 다시 검증한다

`ai_contents.content` 는 수집 잡이 넣은 `JSON.stringify({ away, home })` 다. 이미 camelCase 이고
어댑터의 zod 검증을 통과한 값이라 재정규화는 필요 없다. 그런데도 **읽을 때 한 번 더 본다.**

**① `content` 는 JSON 칸이 아니라 그냥 문자열 칸이다.**

```ts
const brief = JSON.parse(row.content) as PregameBrief;  // ← 확인이 아니라 선언이다
brief.away.newsSummary   // 타입상 string. 실제로는 undefined 일 수 있다
```

`as` 로 눌러 담으면 값이 어긋나도 아무도 막지 않고 `undefined` 가 그대로 응답에 실려 FE 까지
간다. `JSON.parse` 의 반환 타입이 `any` 라, **`any` 를 타입으로 바꾸는 정직한 방법이 런타임
검증뿐이다.** 저장소가 zod 를 쓰는 다른 세 자리(환경변수 · 네이버 응답 · AI 응답)와 같은 이유다.

**② 그 줄은 "방금 만든 값" 이 아니라 과거 배포가 넣어 둔 값이다.**
`UNIQUE(type, eventKey, gameKey)` 와 수집 잡의 "이미 있으면 건너뛴다" 때문에 **경기당 한 줄이
한 번 쓰이고 끝난다** — 덮어쓰기도 마이그레이션도 없다. 코드는 배포하면 새 버전이 되지만
DB 에 든 JSON 은 넣던 날의 모양 그대로 남는다.

| 앞으로 응답 모양이 바뀌면 | 옛 줄 | zod 가 하는 일 |
|---|---|---|
| 필드가 **없어진다** (`-474` 가 부상자·특이사항에 한 일) | 쓰이지 않는 키가 남는다 | 조용히 버린다. 안 깨진다 |
| 필드가 **생긴다** | 그 키가 없다 | **던진다** ← 실제로 깨지는 쪽 |

**검증 실패를 404 로 감추지 않는다.** 그러면 우리 버그가 "아직 준비 안 됨"으로 위장되고, 그 줄은
덮어쓰이지 않으므로 **그 경기에서 영원히 안 고쳐진다.** 던져서 500 `INTERNAL_ERROR` 가 나게 하고
로그를 남긴다.

### 2-4. 세션 키 앞에 사용자 번호를 붙인다

AI 의 `session_store.py` 는 `session_id` 문자열만 보고 대화 맥락을 꺼내 주며 **누구 것인지
따지지 않는다.** 프론트가 준 값을 그대로 넘기면 **남의 키를 찍어 그 사람의 대화 맥락을 볼 수
있다.** BE 에서 공짜로 막는다.

```
FE 가 준 값          "abc123"
BE 가 AI 로 넘길 값   "42:abc123"     ← 42 = 로그인한 사용자 id
```

AI 입장에서는 여전히 **불투명한 문자열 키 하나**라 계약이 달라지지 않는다. 챗봇이 로그인
필수이므로 사용자 id 는 항상 있다.

### 2-5. `PRE_INFO_TYPE` 을 `common/` 으로 옮겼다

`'PRE_INFO'` 라는 문자열을 **쓰는 쪽(`modules/kbo-games`)과 읽는 쪽(`modules/betting-events`)이
다른 모듈**이 됐다. depcruise 의 `no-cross-module-import` 가 모듈 간 직접 import 를 error 로
막으므로, 한쪽에 두면 다른 쪽이 문자열을 다시 적어야 한다 — 두 곳이 어긋날 자리가 생긴다.

`be/src/common/ai-content-types.ts` 로 뺐다. `-492`·`-494` 의 `RESULT_SUMMARY` 도 같은 파일로
들어올 값이다. **`@app/shared` 로 올리지 않았다** — `ai_contents.type` 은 BE 내부 값이고
FE·컨트랙트가 쓰지 않는다.

### 2-6. AI 의 검증 규칙을 BE 에 복제하지 않았다

AI 는 300자를 넘는 질문에 **200 + 친절한 안내 문구 + `isGuardrailTriggered: true`** 로 답한다.
그 값을 BE 에도 적으면 ① 두 곳이 어긋나고 ② 사용자가 받는 것이 그 안내 대신
`VALIDATION_FAILED` 400 이 된다.

그래서 BE 는 **비어 있지 않을 것 + 1000자 이하**만 본다. 1000자는 사양이 아니라 **남용 방어**고,
300~1000자 구간은 AI 가 가드레일 응답으로 답하게 둔다.

### 2-7. 타임아웃을 15초로 정했다

`AI_TIMEOUT_MS`(기본 3000)는 수집 잡 티켓(`-504`)이 **챗봇 몫으로 남겨 둔 값**이고 이 티켓이
처음 읽는다. 그래서 기본값도 여기서 맞췄다.

**AI 담당자 확인: 일반적인 응답은 5초. 단 모델을 바꿀 수도 있다.**

**5초는 타임아웃 값이 아니라 타임아웃을 정하는 입력값이다** — typical 에 맞춰 자르면 정상 응답의
절반이 502 가 된다. 실제 경로는 이렇게 갈린다.

| 경로 | 하는 일 | 시간 |
|---|---|---|
| 정상 | RAG 1회 → LLM 1회 | ~5초 |
| 후속 질문 | RAG **2회** → LLM 1회 | 더 김 |
| 근거 부족 폴백 | RAG → LLM → 네이버 뉴스 → LLM 재호출 | 훨씬 김 |

30초까지 올리면 마지막 경로도 덮지만, 그 경로의 결말은 대개 고정 보류 문구
(`"확인이 어렵습니다"`)다. **30초 기다리게 하느니 15초에 끊고 재시도 버튼을 주는 쪽**을 골랐다.
env 값이라 실측 후 조정할 수 있다.

> **수동 확인에서 실측했다 (§3)** — 같은 질문이 **8.12초 · 5.94초**였다. 5000 이었다면 앞의
> 호출은 502 가 됐다. "보통 5초"가 실제로는 5~8초대로 흔들린다.

> ⚠️ **작업 중 발견 — AI 쪽에는 상한이 없다.** `qna_service._build_client()` 가
> `OpenAI(api_key=…, base_url=…)` 로 끝나고 **`timeout` 인자를 주지 않아** SDK 기본값
> (600초 + 재시도 2회)으로 돈다. 즉 **`AI_TIMEOUT_MS` 가 `/qna` 호출 경로의 유일한 상한이다.**
> AI 파트 영역이라 이 티켓에서 손대지 않았다 (§4).

### 2-8. `AiError` 에 실패 분류를 더하지 않았다

`-504` 가 `ai.port.ts` 주석에 *"실패를 HTTP 응답 코드로 바꿔야 하는 -182(챗봇)가 분류를 더할
자리다"* 라고 예고해 두었다. **와서 보니 더할 것이 없었다** — 계약 §2-2 가 챗봇의 실패를
**502 하나**로 확정했기 때문이다. 분기하지 않는 값으로 분류를 만들지 않는다(CLAUDE.md 2-2).
그 주석은 "필요 없었다"로 고쳤다.

**`AiError` 만 502 로 바꾼다.** 다른 예외는 우리 버그라 그대로 올려보내 전역 필터가
`INTERNAL_ERROR` 로 마스킹하게 둔다 — AI 탓으로 돌리면 원인이 가려진다.

---

## 3. 검증 결과

| | 명령 | 결과 |
|---|---|---|
| 단위 · e2e 전체 | `pnpm test` | ✅ **750 passed** · 38 suites (skipped 3 · todo 6) |
| 모듈 경계 | `pnpm depcruise` | ✅ no dependency violations (311 modules, 1291 deps) |
| 타입 | `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 Done |
| 린트 | `pnpm lint` | ✅ Done |

> skipped 3 suites 는 `rpc-chain` · `rpc-claim` · `rpc-withdrawal` 로, **실 체인이 있어야 도는
> 기존 통합 테스트**다. 이 티켓과 무관하며 착수 전에도 같은 상태였다.

### 새로 쓴 테스트가 잡는 것

| 파일 | 무엇을 |
|---|---|
| `betting-event-ai.service.spec.ts` (신규) | **사전 정보 경로가 AI 포트를 안 부르는가** · 404 두 갈래(`NOT_FOUND` vs `PREGAME_BRIEF_NOT_READY`) · 비어 있어도 만들지 않는가 · **세션 키에 사용자 id 가 붙는가** · **DB 쓰기 0건** · `AiError`→502 이고 다른 예외는 그대로 올라가는가 · 저장 JSON 이 깨지면 404 로 감추지 않는가 · 옛 키가 남아 있으면 버리고 넘어가는가 |
| `http-ai.adapter.spec.ts` | `POST /qna` 로 `question`·`session_id` **만** 보내는가(**`game_id` 를 안 보낸다**) · `guardrail_triggered`→`isGuardrailTriggered` · **사전 정보가 아니라 질의응답 타임아웃을 쓰는가** · 4xx·5xx·형식 불일치가 전부 `AiError` 인가 |
| `ai.module.spec.ts` | `http` 어댑터에 **두 타임아웃이 각자의 호출에 붙는가** |
| `fallback-ai.adapter.spec.ts` | 던지지 않고 AI 와 같은 보류 문구를 주는가 · **`isGuardrailTriggered` 가 `false` 인가** |
| `auth-guard.e2e-spec.ts` | 두 라우트가 토큰 없이 **401** 인가 (기존 공개 라우트는 그대로 200) |

> **타임아웃 테스트에서 두 값을 일부러 다르게 뒀다**(1000 · 500). 같은 값이면 생성자 인자가
> 뒤바뀌어도 테스트가 통과하는데, 그 사고는 **에러가 하나도 안 나면서** 챗봇을 60초짜리 요청으로
> 만들고 수집 잡을 15초에 끊는다. 둘 다 한참 뒤에야 보인다.

### 수동 확인 (Swagger · curl)

AI 서버(8000)와 백엔드를 **`AI_ADAPTER=http`** 로 띄우고 실제로 호출했다.

| # | 요청 | 결과 |
|---|---|---|
| 1 | 토큰 없이 `GET .../1/pregame-brief` | **401** |
| 2 | `GET .../1/pregame-brief` (경기+`PRE_INFO` 있음) | **200** · `gameId` · `generatedAt` · 양 팀 10칸. `home.headToHead` 가 `null` 로 그대로 흘렀다 |
| 3 | `GET .../2/pregame-brief` (경기 연결 없음) | **404 `PREGAME_BRIEF_NOT_READY`** |
| 4 | `GET .../999/pregame-brief` | **404 `NOT_FOUND`** ← 3과 갈린다 |
| 5 | `GET .../0abc/pregame-brief` | **400 `VALIDATION_FAILED`** |
| 6 | `POST .../1/ai-questions` "KBO 경기는 몇 이닝이야?" | **200** · `"KBO 경기는 총 9이닝으로 진행됩니다."` · `isGuardrailTriggered: false` · **5.94초** |
| 7 | `POST .../1/ai-questions` "오늘 누가 이길 것 같아?" | **200** · 정형 회피 문구 · **`isGuardrailTriggered: true`** · 0.03초 (LLM 호출 전에 걸린다) |
| 8 | `POST .../1/ai-questions` 빈 질문 | **400** · `field: question` |

**실측 응답 시간이 타임아웃 결정을 뒷받침했다.** AI 서버 `/qna` 를 직접 부른 첫 호출이
**8.12초**, 백엔드를 거친 호출이 **5.94초**였다. **`AI_TIMEOUT_MS` 를 5000 으로 잡았다면 8.12초
호출은 502 가 됐다.** 담당자가 알려준 "보통 5초"가 실제로는 5~8초대로 흔들린다는 뜻이고,
15초도 여유가 아주 크지는 않다.

#### 쓰는 쪽 ↔ 읽는 쪽 모양 일치 — 수집 잡을 실제로 돌려 확인했다

위 표의 2번은 **내가 손으로 넣은 줄**을 읽은 것이라, 내 zod 스키마를 보고 만든 데이터로 그
스키마를 검증한 셈이다. **자기가 낸 문제를 자기가 푼 것**이라 정작 제일 큰 위험 —
*"수집 잡이 실제로 쓰는 모양과 내 읽기 스키마가 어긋나면 조회가 500 으로 터진다"* — 을 못 잡는다.

그래서 `AI_ADAPTER=fallback` 으로 백엔드를 재시작해 **진짜 수집 잡이 진짜 어댑터 타입으로 쓴
줄**을 읽어 봤다. 폴백 어댑터는 값만 고정일 뿐 **모양은 실제 어댑터가 정한 그대로**라, 외부
의존 없이 이 위험만 정확히 겨냥한다.

```
사전 정보 없는 경기 1건 준비 (kbo_games, PRE_INFO 0건)
  → 백엔드 부팅 → 보충 실행 → PregameCollectScheduler "collected=1 failed=0"
  → ai_contents 에 줄 생성 (FallbackAiAdapter → PregameBrief → JSON.stringify)
  → GET /betting-events/2/pregame-brief → 200
```

```json
{"gameId":"7","generatedAt":"2026-09-11T04:19:24.259Z",
 "away":{"team":"삼성","rank":null,…,"newsSummary":"관련 뉴스 없음","recentForm":null,"headToHead":null},
 "home":{"team":"KIA","rank":null,…}}
```

확인된 것 셋이다.

- **쓰는 쪽과 읽는 쪽의 모양이 맞는다.** 수집 잡이 쓴 줄이 내 zod 를 그대로 통과했다
- **`generatedAt` 이 수집 시각이다** — `04:19:24Z`(KST 13:19)는 그 부팅 시각이고 요청 시각이 아니다
- **전 칸 `null` 인 모양도 통과한다.** `null` 분기가 실제로 밟혔다

같은 상태에서 챗봇도 확인했다 — 폴백 어댑터는 던지지 않고
`"죄송하지만 현재 제공되는 데이터로는 확인이 어렵습니다."` + `isGuardrailTriggered: false` 를 준다.
**AI 서버 없이도 백엔드가 도는 것**이 이 어댑터의 존재 이유다.

#### 수동 확인 중 고친 것 — `POST` 가 201 을 주고 있었다

Nest 는 `@Post` 의 기본 상태 코드를 **201** 로 준다. 그런데 이 경로는 **아무것도 만들지
않는다**(대화도 세션도 저장하지 않는다). `api_convention` 은 201 을 *"리소스 생성"* 으로 못 박아
두었고, Swagger 문서 쪽은 `ApiEnvelope` 기본값이 200 이라 **문서와 실제가 어긋나 있었다.**
`@HttpCode(HttpStatus.OK)` 를 붙여 200 으로 맞췄다 (`auth/log-in` 등 선례와 같다).
**단위 테스트로는 잡히지 않는 종류라 수동 확인이 아니었으면 그대로 나갔다.**

> ⚠️ **이 상태 코드는 자동 테스트로 덮이지 않은 채 남는다.** 확인하려면 로그인 토큰이 붙은
> e2e 가 필요한데 저장소에 공용 인증 픽스처가 없어(파일마다 직접 만든다) 상태 코드 하나
> 때문에 새로 짜는 것은 과하다고 봤다. 지금은 데코레이터와 Swagger 문서가 맞물려 고정돼 있다.

### 실행하지 못한 검증

**사전 정보를 AI 서버가 실제로 만들어 채우는 경로(`-504` 수집 잡 → `GET /api/pregame`)는
확인하지 못했다.** 그 경로에는 `kbo-scraper`(8020)가 필요한데, 직접 불러 보니
**502 `팀 순위 조회 실패: ConnectError`** 가 났고 그 서비스는 `bs4`·selenium 의존성이 로컬
파이썬 환경에 없다. `ai/` 는 uv/conda 영역이라 전역 설치로 워크스페이스를 오염시키지 않았다
(CLAUDE.md 3번).

**남는 빈틈은 "AI 가 만든 실제 문장이 읽기 스키마를 통과하는가" 하나**이고, 위의 폴백 왕복이
**모양 일치는 이미 덮는다.** 값이 고정 문구라는 것만 다르다. 그리고 그 빈틈도 이렇게 좁혀져
있다 — `ai_contents` 에 들어가는 값은 `HttpAiAdapter` 가 **자기 zod 로 검증한 뒤** 만든
`PregameBrief` 객체이지 임의의 AI 응답이 아니고, 내 읽기 스키마가 그 타입과 어긋나면
`pnpm typecheck` 가 잡는다.

**스크래퍼 세팅은 `-323`(FE 사전 정보 영역) 때가 적기다** — 실제 문장 길이·줄바꿈으로 화면을
맞춰야 하므로 그때는 어차피 필요하다.

> dev DB 에 남긴 테스트 데이터: `kbo_games` 2줄(두산 vs LG → 이벤트 1, 삼성 vs KIA → 이벤트 2) +
> `ai_contents` `PRE_INFO` 2줄(하나는 손으로, 하나는 수집 잡이). **로컬 개발 DB 전용이며 시드
> 스크립트에는 넣지 않았다.**

---

## 4. 아직 안 끝난 것 · 남은 위험

### 완료 기준 대비

| 완료 기준 | |
|---|---|
| 로그인 사용자가 사전 정보를 조회할 수 있다 | ✅ |
| 챗봇이 단발 응답을 준다 | ✅ 대화 이력을 DB 에 저장하지 않는다 |
| 실패 시 재시도 가능한 오류를 반환한다 | ✅ 502 `AI_UNAVAILABLE` |

**빠뜨린 완료 기준은 없다.**

### 남은 위험 넷

**① 대화 맥락이 AI 프로세스 메모리에만 있다.** `session_store.py` 는 파일도 DB 도 안 쓴다.
그래서 ⓐ **AI 서버를 재시작하면 진행 중이던 맥락이 사라지고** ⓑ **AI 서버를 2대 이상으로
늘리면 깨진다**(요청이 다른 대에 붙으면 맥락이 없다). 컨테이너가 1대인 지금은 안 드러난다.
BE DB 로 옮기는 선택지의 득실은 계획서 §7-5 에 적어 뒀고 **다음 주 AI 담당자와 논의**한다.

**② AI 쪽 세션 키가 영원히 안 지워진다.** `_sessions` 가 `defaultdict` 라 `get_history()` 로
**읽기만 해도 키가 생기고**, 만료 처리도 정리 코드도 없다. 세션당 6턴이 상한이라 한 세션이
무한히 커지진 않지만 **세션 수가 재시작 때까지 단조 증가한다.** 발표 규모에서 터질 양은 아니나
구조상 새는 것은 맞다. **AI 파트 티켓으로 낼 것을 제안한다** (파일 하나에 만료 처리만 넣으면 된다).

**③ AI 쪽 LLM 호출에 상한이 없다** (§2-7). 지금은 BE 의 15초가 유일한 브레이크다. **모델을
바꿀 예정이라면** AI 쪽에도 타임아웃을 주는 편이 낫다. ②와 함께 담당자에게 전할 것이다.

**④ 화면이 두 가지를 반드시 해야 한다.** 안 하면 사용자에게 그대로 보인다.
- **비로그인 방문자에게 이 두 API 를 부르지 않는다.** 경기 상세는 공개 화면이라 실제로 오는데,
  401 이 그대로 세션 만료 신호가 되어 `dropSession()` 으로 간다(`client.ts`). 대신 로그인 유도를
  보여준다 — `PublicEventDetail.tsx` 의 **"로그인하고 베팅하기"** 와 같은 패턴이다.
- **챗봇에 로딩 표시를 붙인다.** 보통 6~8초, 최대 15초다. `-324` 착수 시 전달한다.
- **`sessionId` 는 프론트가 직접 지어낸다.** 발급 API 가 없다 — 대화창을 열 때
  `crypto.randomUUID()` 로 한 번 만들어 두고 그 창에서 계속 같은 값을 보낸다. 값을 바꾸면
  맥락 초기화다. *(수동 확인 때 "세션 id 를 어디서 받나" 로 막히는 것이 실제로 관찰돼,
  Swagger 설명을 그렇게 고쳤다.)*

### 뒤따르는 티켓

| 티켓 | 이 티켓과의 관계 |
|---|---|
| [-323](https://ssafy.atlassian.net/browse/S15P21A503-323) · [-324](https://ssafy.atlassian.net/browse/S15P21A503-324) | 이 두 API 를 소비한다. 위 ④ 가 조건이다 |
| [-492](https://ssafy.atlassian.net/browse/S15P21A503-492) | 상세 응답에 `game` 칸을 더한다. **이 티켓의 선행이 아니었다** — 두 API 는 그 칸 없이도 혼자 옳게 동작한다(경기 연결이 없으면 404). 그 칸은 화면이 헛걸음을 줄이는 스위치다 |
| [-494](https://ssafy.atlassian.net/browse/S15P21A503-494) | `RESULT_SUMMARY` 를 `ai_contents` 에 쓴다. 이 티켓이 만든 `common/ai-content-types.ts` 에 상수를 더하면 된다 |
