# S15P21A503-675 — 챗봇 고정 질문 API (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-675](https://ssafy.atlassian.net/browse/S15P21A503-675) `[BE] 챗봇 고정 질문 API를 추가한다` |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 브랜치 | `feature/S15P21A503-675-chatbot-questions-api` (`origin/develop` `fff4024f` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-675-chatbot-questions-api.md`](../../plan/backend/S15P21A503-675-chatbot-questions-api.md) |
| 근거 문서 | [`fe/docs/chatbot-screen-modes.md`](../../../fe/docs/chatbot-screen-modes.md) §4-2 |
| 결과 | `chatbot` 모듈이 생겼고 **GET 두 경로**가 열렸다. 질문은 **안내형 둘**이고 DB·AI 를 전혀 부르지 않는다. |

---

## 0. 먼저 — 이 프로젝트의 "챗봇" 은 **두 가지**다

이 문서 내내 나오는 구분이라 여기서 잡고 간다. 화면 오른쪽 아래에 떠 있는 캐릭터(마이볼)는
하나인데, **누르면 열리는 것이 화면마다 다르다.**

| | 경기 상세 (`/events/:id`) | 그 밖의 모든 화면 |
|---|---|---|
| 무엇을 하나 | 자유롭게 타이핑해 묻는다 | **버튼으로 된 고정 질문**만 누른다 |
| 답하는 주체 | **AI 서버**(RAG + LLM) | **백엔드** — 상수와 DB |
| 경로 | `POST /betting-events/{id}/ai-questions` | **`GET /chatbot/questions*` ← 이 티켓** |
| 담당 모듈 | `modules/betting-events` | **`modules/chatbot`** |

🔴 **그래서 이 티켓이 만든 `chatbot` 모듈은 이름과 달리 AI 를 부르지 않는다.** LLM 도
RAG 도 관여하지 않는다.

### 왜 이렇게 갈랐나

AI 의 RAG 에는 **KBO 경기 기록만** 들어 있다. *"포인트 어떻게 충전해?"* 같은 서비스 이용
안내는 근거가 없어 *"모르겠다"* 는 폴백 한 줄이 나간다. 그런데 경기 상세의 예시 질문 5개
중 2개가 정확히 그런 질문이었다 — **화면이 물어보라고 해 놓고 못 답하는 상태**였다.

`-680` 이 그 둘을 예시에서 빼냈고, **빠진 둘이 갈 곳이 이 티켓**이다.

경기 상세 밖에서 AI 를 부를 수 있는 전역 경로(`POST /api/v1/ai-questions`)는 **열지 않기로
정리됐다**(`-683`). 그래서 상세 밖 화면에는 지금 챗봇이 할 수 있는 일이 하나도 없었고, 이
티켓이 그 자리를 채운다.

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```
be/src/modules/chatbot/            ← 전부 신규
├── chatbot.module.ts              imports 가 비어 있다 (Prisma 도 AI 도 안 받는다)
├── chatbot.controller.ts          라우트 둘
├── chatbot.service.ts             상수를 읽어 돌려준다
├── chatbot.questions.ts           🔴 질문·답변·링크가 전부 여기 있다
├── chatbot.service.spec.ts        8 케이스
└── dto/
    ├── chatbot-questions.response.dto.ts   { questions: [{ id, label }] }
    ├── chatbot-answer.response.dto.ts      { answer, link? }
    └── question-id.param.dto.ts            @IsIn 검증

be/src/app.module.ts               ChatbotModule 등록 (+2줄)
be/src/modules/README.md           5번 절 추가
```

### 1-2. 요청이 지나가는 길

```text
GET /api/v1/chatbot/questions/charge-howto
   │
   ├─ JwtAuthGuard (전역)          로그인 안 했으면 여기서 401  ← @Public() 을 안 붙인 결과
   │
   ├─ ValidationPipe (전역)        QuestionIdParamDto 의 @IsIn
   │                               목록 밖의 id 면 여기서 400 VALIDATION_FAILED
   │
   ├─ ChatbotController.getAnswer  @Header('Cache-Control', 'private, no-store')
   │     └─ ChatbotService         CHATBOT_QUESTIONS 에서 find
   │
   └─ ResponseInterceptor (전역)   { success: true, data: { answer, link? } }
```

⚠️ **가드가 파이프보다 앞이다.** 그래서 *"모르는 id 는 400"* 은 **로그인한 사용자만 볼 수
있다** — 비로그인은 id 가 무엇이든 401 이다. 계획서 §4 의 검증 3번이 이 순서를 고려하지
않고 쓰였다(§4-5 참고).

### 1-3. 열린 경로 둘

| 경로 | 주는 것 | 특징 |
|---|---|---|
| `GET /api/v1/chatbot/questions` | `{ questions: [{ id, label }] }` | **라벨만.** 배열 순서 = 화면 표시 순서 |
| `GET /api/v1/chatbot/questions/{id}` | `{ answer, link? }` | 완성된 문장. `Cache-Control: private, no-store` |

**둘 다 `GET` 이다.** 부수효과가 없고 멱등이라 재시도가 안전하다. 같은 화면의 자유
질의응답이 `POST` 인 것은 자유 문자열 본문에 **요금이 붙는 LLM 호출**이 딸려서인데, 고정
질문은 둘 다 아니다.

### 1-4. 지금 서빙되는 질문 둘

| id | 라벨 (반말 — 사용자가 묻는 말) | 답변 (존댓말 — 마이볼이 답하는 말) | 버튼 |
|---|---|---|---|
| `charge-howto` | 포인트 어떻게 충전해? | 포인트는 충전 화면에서 채울 수 있어요. 충전한 포인트로 경기 예측에 참여할 수 있어요. | 충전하러 가기 → `/charge` |
| `mileage-usage` | 마일리지 어디에 써? | 마일리지는 응모 이벤트 참여에 쓸 수 있어요. 포인트와 달리 인출은 되지 않아요. | 응모 이벤트 보러 가기 → `/raffles` |

🔴 **실데이터 질문 셋은 일부러 넣지 않았다.** *"내가 건 베팅 어떻게 됐어?"* · *"지금 열린
경기 뭐 있어?"* · *"응모할 수 있는 거 있어?"* 는 `-676` 이 답을 붙이면서 **목록에도 함께**
들어온다. 다섯을 먼저 다 내면 그 사이에 **누르면 답이 없는 질문 셋**이 뜨는데, 그건
사용자에게 고장으로 보인다.

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `chatbot.questions.ts` — 이 모듈의 전부

질문·답변·링크가 **한 파일에** 있다. 표(테이블)를 만들지 않았다 — 질문이 다섯 줄이고
운영자가 화면에서 고칠 일이 없는데, 표를 만들면 마이그레이션·시드·관리 화면이 딸려 온다.

```ts
export const CHATBOT_QUESTIONS: readonly ChatbotQuestion[] = [
  { id: 'charge-howto',  label: '포인트 어떻게 충전해?', answer: '...', link: {...} },
  { id: 'mileage-usage', label: '마일리지 어디에 써?',   answer: '...', link: {...} },
];

export const CHATBOT_QUESTION_IDS = CHATBOT_QUESTIONS.map((q) => q.id);
```

**허용 id 목록을 손으로 적지 않고 파생시켰다.** 따로 적으면 질문을 더할 때 한쪽만 고쳐
*"목록에는 뜨는데 누르면 400"* 인 질문이 생기고, 그 원인을 화면에서 찾을 수 없다.

#### 🔴 `link.to` 는 프론트 경로 문자열이다 — 알고 받은 부채

```ts
link: { label: '충전하러 가기', to: '/charge' }
```

정본은 `fe/src/app/routePaths.ts` 이고 **이 파일은 그것을 베껴 둔 것**이다. 프론트가 경로를
바꾸면 백엔드는 알 방법이 없고, **실패가 조용하다** — 챗봇 답변의 버튼을 눌러야 알 수 있다.

이 모양은 근거 문서 §4-2 가 응답 예시까지 적어 확정했고 `-681` 이 그것을 보고 쓰였다.
그래서 그대로 갔고, 완화는 **경로를 이 파일 한 곳에만 두는 것**이 전부다.

⚠️ **가상의 위험이 아니다.** 이 티켓을 준비하던 날 `-729` 가 `/me` 를 **`/account`** 로
바꿨다(`myBets` 가 `/me/bets` → `/account/bets`).

**이번에 쓴 두 경로는 그 변경 직후에 확인했다.**

| 경로 | 쓰는 질문 | 확인 |
|---|---|---|
| `/charge` | `charge-howto` (675) | ✅ `routePaths.ts` 대조 — 그대로 |
| `/raffles` | `mileage-usage` (675) | ✅ 같음 |
| `/account/bets` | `my-bets` (**676**) | — **아직 코드에 없다** |

🔴 **`-676` 은 착수 시점에 `routePaths.ts` 를 다시 읽는다.** 여기에 `/account/bets` 를 미리
적어 둘 수도 있지만 그것은 **확인이 아니라 예약**이다 — 쓰지도 않는 상수를 먼저 넣지 않는
것은 `PrismaModule` 을 미리 import 하지 않은 것과 같은 이유다(§2-5). 게다가 그 값은
**하루 만에 한 번 움직였다.** 지금 적어 두면 `-676` 담당자가 그것을 이미 검증된 값으로 믿게
된다 — **`-676` 시점의 값만이 `-676` 에게 맞는 값이다.**

#### 답변 문구를 정한 기준 셋

1. **반말 질문 / 존댓말 답변** — `fe/src/features/chatbot/lib/copy.ts` 가 이미 그렇게 갈려
   있다(`오늘 선발투수는 누구야?` vs `~물어볼 수 있어요`)
2. 근거 문서 §4-2 의 예시 `"마이페이지에서 충전할 수 있어요"` 를 **쓰지 않았다.** 실제 충전은
   `/charge` **전용 화면**이고 마이페이지가 아니다 — 예시 문장이지 계약이 아니라 고쳐 썼다
3. 마일리지 둘째 문장을 **"인출은 되지 않아요"** 로 잡았다. 적립 조건을 넣을까 했는데 질문이
   *"어디에 써"* 라 답이 아니다. 대신 포인트와 가장 헷갈리는 지점을 짚었다
   (`fe/docs/api/signup-mileage-grant.md` §2 가 근거)

추천 표현(*"지금 충전해 보세요"*)은 넣지 않았다. 사실 서술만 한다.

### 2-2. `dto/question-id.param.dto.ts` — 목록 밖의 id 는 **404 가 아니라 400**

```ts
@IsIn(CHATBOT_QUESTION_IDS)
id!: string;
```

404 는 *"있다가 없어졌다"* 로 읽히는데 **질문은 소스 상수라 그런 상태가 없다.** 목록에 없는
값은 애초에 형식이 틀린 것이라 400 `VALIDATION_FAILED` 로 보낸다.

기존 `BettingEventIdParamDto`(양의 정수 검증)를 재사용할 수 없어 새로 만들었다 — 이쪽 id 는
`charge-howto` 같은 kebab-case 슬러그다.

### 2-3. `chatbot.service.ts` — 목록은 라벨만, 답변은 문장 통째로

```ts
listQuestions() {
  return { questions: CHATBOT_QUESTIONS.map(({ id, label }) => ({ id, label })) };
}
```

**목록에 답변을 싣지 않는다.** 화면은 누른 질문의 답만 받아 가면 되고, `-676` 의 답변은
사용자·시각에 따라 달라져 목록에 미리 담을 수 없다.

#### 절대 실행되지 않는 `throw` 가 하나 있다 — **컴파일러가 요구한 것**이다

```ts
const question = CHATBOT_QUESTIONS.find((item) => item.id === id);
if (question === undefined) { throw new AppException(...); }
return { answer: question.answer, link: question.link };
```

처음 보면 **죽은 코드**다. 목록 밖의 id 는 `@IsIn` 이 이미 400 으로 돌려보내서 이 `throw`
까지 오는 요청이 없다. 그런데도 있는 이유를 적어 둔다.

**`find` 는 못 찾으면 `undefined` 를 준다.** 그래서 반환 타입이 `ChatbotQuestion | undefined`
이고, `strict` 모드에서는 그 값의 속성을 그냥 읽을 수 없다.

```ts
return { answer: question.answer };   // ❌ 'question' is possibly 'undefined'. ts(18048)
```

사람은 *"`@IsIn` 이 걸렀으니 무조건 있다"* 를 알지만 **타입 시스템은 그것을 모른다** —
`@IsIn` 은 다른 파일(DTO)에 있고, 그것이 실행됐다는 사실은 타입으로 표현되지 않는다.
**이 분기를 지우면 빌드가 깨진다.**

선택지는 셋이었다.

| | 코드 | 왜 안 골랐나 |
|---|---|---|
| A | `question!.answer` | `!` 는 *"믿어"* 라고만 말하고 **왜 안전한지 기록이 없다.** 전제가 깨지면 런타임에 `Cannot read 'answer' of undefined` 로 터진다 |
| **B** | **`if (undefined) throw`** | **채택.** 세 줄 늘지만 주석이 이유를 들고 있을 자리가 생긴다 |
| C | 배열 대신 `Record<id, 질문>` | 조회는 같은 문제가 남고(`noUncheckedIndexedAccess`), 목록 순서(=화면 표시 순서)를 따로 관리해야 한다 |

⚠️ **A 도 lint 는 통과한다** (확인함 — 이 저장소 eslint 는 `recommendedTypeChecked` 라
`no-non-null-assertion` 이 꺼져 있다). 못 써서 B 로 간 것이 아니라 **골라서** B 로 갔다.

#### 루트 `CLAUDE.md` §2-2 와의 관계

> 일어날 수 없는 상황에 예외 처리를 넣지 않는다.

이 코드는 정확히 그 모양이라 **규칙 위반처럼 보인다.** 차이는 **누가 그 줄을 요구했는가** 다.

| | 규칙이 금지하는 것 | 이 코드 |
|---|---|---|
| 누가 요구했나 | **내가** — "혹시 모르니까" | **컴파일러가** — 없으면 거부한다 |
| 빼면 | 잘 돌아간다 | **빌드가 깨진다** |
| 성격 | 판단 | 문법 |

같은 모양이 `-683` 의 `useChatSession.ts` 에도 들어가 있다(`if (eventId === undefined) return`).
같은 이유였다.

**실제로 막는 것은 파이프다.** 서비스의 `throw` 는 그 뒤에 서 있는 죽은 문이다.

```text
요청 → JwtAuthGuard → ValidationPipe(@IsIn) → 컨트롤러 → 서비스
                            ↑
                  목록 밖 id 는 여기서 400. 서비스까지 오지 않는다.
```

### 2-4. `chatbot.controller.ts`

세 가지가 **의도적으로 없다.**

| 없는 것 | 왜 |
|---|---|
| `@Public()` | **붙이지 않는 것이 구현이다.** 전역 `JwtAuthGuard` 가 기본으로 막는다 |
| `@Throttle` | 전역 기본(120회/분)을 그대로 쓴다. 자유 질의응답이 5회/분인 것은 **LLM 요금** 때문인데 이 경로는 상수 읽기다. 5회/분을 가져오면 질문 다섯 개짜리 패널에서 한 바퀴 돌면 429 다 |
| 컨트롤러 분리 | `betting-events` 가 AI 라우트를 별도 클래스로 뺀 것은 그쪽이 **클래스 단위 `@Public()`** 이고 해제 수단이 없어서다. 이 모듈엔 공개 라우트가 없다 |

#### 하나 있는 것 — `@Header('Cache-Control', 'private, no-store')`

답변 경로에만 붙였다. 같은 URL 이 사용자마다 다른 답을 주는데 구분되는 것은 `Authorization`
헤더뿐이라, 캐시가 URL 만 보고 저장하면 **남의 답이 나갈 수 있는 모양**이다.

⚠️ **오늘 실제로 새는 경로는 없다 — 보험이다.** `infra/nginx/pred-block-prod.conf` 가
`/api/v1/` 을 백엔드로 프록시하지만 **`proxy_cache` 가 없고**(nginx 는 명시하지 않으면
프록시 응답을 캐시하지 않는다) 백엔드 앞에 CDN 도 없다. 값어치는 **앞단이 생기는
날**(CDN 도입·`proxy_cache` 활성화) **아무도 이 사실을 기억하지 않아도 된다는 데** 있다.

🔴 `be/src` 전체에서 **`@Header()` 와 `Cache-Control` 의 첫 사용**이다. `ResponseInterceptor`
는 본문만 감싸고 헤더를 건드리지 않아 충돌하지 않는다.

**개인 데이터가 아직 없는 675 에서 붙인 이유** — `-676` 이 *"아 헤더 붙여야지"* 를 기억해야
하는 구조를 만들지 않는다.

### 2-5. `chatbot.module.ts` — `imports` 가 비어 있다

```ts
@Module({ controllers: [ChatbotController], providers: [ChatbotService] })
```

`PrismaModule` 조차 받지 않는다. **675 는 DB 를 보지 않기 때문**이고, 미리 넣으면 *"이 모듈은
DB 를 본다"* 는 잘못된 신호가 된다. `-676` 이 필요해질 때 추가한다.

`exports` 도 없다 — 다른 모듈이 이 서비스를 부를 일이 없다. `-676` 이 실데이터를 읽을 때도
다른 모듈의 서비스를 거치지 않고 **Prisma 로 직접** 조회한다
(`no-cross-module-import` 규칙, `be/.dependency-cruiser.cjs`).

### 2-6. `be/src/modules/README.md`

5번 절로 `chatbot` 을 추가했다. 이 파일에는 [`readme-routes.spec.ts`](../../../be/src/modules/readme-routes.spec.ts)
가 붙어 있어 **문서에 적힌 경로가 실제 라우트에 없으면 CI 가 깨진다.** 한 방향만 보므로
안 적어도 통과하지만, 새 모듈이 어디에도 안 적히면 다음 사람이 `grep` 으로만 찾게 된다.

---

## 3. 완료 기준 대조

| 티켓 완료 기준 | 결과 |
|---|---|
| ① `GET /api/v1/chatbot/questions` 가 질문 목록을 준다 | ✅ 실응답 확인 (§4-3) |
| ② 안내형 질문이 답변과 링크를 함께 준다 (`{ answer, link? }`) | ✅ 실응답 확인 (§4-3) |
| ③ `pnpm depcruise` 가 통과한다 | ✅ — **단, 아래 단서** |

⚠️ **③ 은 이 티켓에서 자동으로 만족된다.** 675 는 다른 모듈을 import 할 일이 아예 없고
상수만 읽는다. 이 기준이 실제로 일하는 것은 **Prisma 를 직접 잡는 `-676`** 이다. 통과했다는
사실을 *"경계 설계를 검증했다"* 로 읽지 않는다.

---

## 4. 검증 결과

### 4-1. 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test -- chatbot` | ✅ **8 passed** (1 suite) |
| `pnpm --filter be test -- readme-routes` | ✅ **2 passed** — README 의 두 경로가 실재 |
| `pnpm depcruise` | ✅ `no dependency violations found (364 modules, 1542 dependencies)` |
| `pnpm lint` | ✅ (prettier 1건 수정 후 재실행 — §4-6) |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 |

단위 테스트 8 케이스가 보는 것:

| 대상 | 무엇을 막나 |
|---|---|
| 목록이 `id`·`label` 만 준다 | 답변이 목록에 섞이면 `-676` 의 개인 데이터가 목록 응답으로 샌다 |
| 목록 순서 = 상수 순서 | 표시 순서를 서버가 정한다는 계약 |
| 목록이 안내형 둘뿐이다 | **되돌아오기 쉬운 결정**이라 회귀 테스트로 못 박았다 |
| 답변이 문장 + 링크를 준다 / 빈 답변이 없다 | 완료 기준 ② |
| `@IsIn` 이 목록 밖 id 를 막는다 (`nope` · `my-bets`) | 400 의 실제 근원 |
| `CHATBOT_QUESTION_IDS` 가 테이블에서 파생된다 | 둘이 갈라지면 *"보이는데 눌리지 않는"* 질문이 생긴다 |

### 4-2. 실서버 확인 (이미 떠 있던 dev 서버가 watch 로 잡았다)

```text
GET /api/v1/chatbot/questions              → 401
GET /api/v1/chatbot/questions/charge-howto → 401
GET /api/v1/chatbot/nonexistent            → 404   (대조군)
```

**두 경로가 라우팅에 실제로 올라갔고 로그인이 필요하다**는 것이 확인됐다. 없는 경로가 404 로
갈리므로 401 이 *"가드가 막은 것"* 이지 *"경로가 없는 것"* 이 아님도 같이 확인된다.

### 4-3. Swagger 수동 테스트 — 로그인 상태의 200 응답 (2026-09-17 · 담당자)

토큰이 필요한 부분은 **담당자가 Swagger 에서 직접 확인했다.** 받은 응답 그대로 옮긴다.

```jsonc
// GET /api/v1/chatbot/questions
{ "success": true, "data": { "questions": [
  { "id": "charge-howto",  "label": "포인트 어떻게 충전해?" },
  { "id": "mileage-usage", "label": "마일리지 어디에 써?" }
] } }

// GET /api/v1/chatbot/questions/charge-howto
{ "success": true, "data": {
  "answer": "포인트는 충전 화면에서 채울 수 있어요. 충전한 포인트로 경기 예측에 참여할 수 있어요.",
  "link": { "label": "충전하러 가기", "to": "/charge" } } }

// GET /api/v1/chatbot/questions/mileage-usage
{ "success": true, "data": {
  "answer": "마일리지는 응모 이벤트 참여에 쓸 수 있어요. 포인트와 달리 인출은 되지 않아요.",
  "link": { "label": "응모 이벤트 보러 가기", "to": "/raffles" } } }
```

이것으로 확인된 것 넷.

| | |
|---|---|
| 완료 기준 ① | 목록이 **안내형 둘만** 준다 — `-676` 의 질문 셋이 섞이지 않았다 |
| 완료 기준 ② | 두 답변 모두 `answer` + `link` 를 함께 준다 |
| 봉투 | `ResponseInterceptor` 가 `{ success, data }` 로 감싼다 |
| 목록이 라벨만 준다 | 응답에 `answer`·`link` 가 없다 — 단위 테스트가 보던 것과 일치 |

### 4-4. 응답 헤더 확인 (같은 Swagger 호출)

```text
cache-control: private,no-store          ← 의도대로 나간다
x-ratelimit-limit: 120                   ← 기본 묶음. @Throttle 을 안 붙인 결과가 그대로 보인다
x-ratelimit-remaining: 117
content-type: application/json; charset=utf-8
access-control-allow-origin: http://localhost:5173
etag: W/"d2-lEJPbmaza/2swsaVK6X/9lK20kI"
```

확인된 것 둘.

| | |
|---|---|
| `Cache-Control` | `private,no-store` — `@Header()` 가 `ResponseInterceptor` 와 충돌 없이 나간다 (§2-4) |
| 레이트리밋 | **120회/분**. 자유 질의응답의 5회/분이 아니라 **전역 기본 묶음**을 쓴다는 설계가 실제로 그렇게 동작한다 (§2-4) |

> ℹ️ `etag` 는 Express 가 JSON 응답에 기본으로 붙이는 것이다. `no-store` 와 **충돌하지
> 않는다** — 저장을 막는 것과 재검증 수단을 주는 것은 다른 층이고, 저장하지 않으면 ETag 를
> 쓸 일이 없을 뿐이다. 이 티켓이 만든 것이 아니라 모든 응답에 이미 붙어 있다.

### 4-5. 🔴 실행하지 못한 검증 하나

| 못 본 것 | 왜 안 봤나 | 대신 무엇이 덮고 있나 |
|---|---|---|
| 모르는 id → 400 | Swagger 가 `id` 를 **드롭다운**으로 그려서(§2-2 의 `enum`) 목록 밖의 값을 넣을 수 없다 | DTO 단위 테스트 3케이스 (`nope` · `my-bets` 거부) |

⚠️ **계획서 §4 검증 3번을 정정한다.** 거기서는 *"모르는 id → 400"* 을 서버에서 쉽게 볼 수
있는 것처럼 적었는데 두 겹으로 막혀 있다 — ① 가드가 `ValidationPipe` 보다 앞이라 **로그인한
사용자만** 그 400 을 본다 ② Swagger UI 는 `enum` 을 드롭다운으로 만들어 잘못된 값을 아예
보낼 수 없다. **직접 URL 을 치거나 curl 을 써야 한다.**

> 두 항목 모두 curl 한 줄이면 끝난다.
> `curl -i -H "Authorization: Bearer <토큰>" http://localhost:3000/api/v1/chatbot/questions/nope`
> — `-i` 가 헤더를 같이 보여주므로 `Cache-Control` 은 정상 id 로 한 번 더 부르면 된다.

### 4-6. lint 에서 한 번 걸린 것

`chatbot.service.spec.ts` 의 import 줄바꿈이 prettier 규칙에 걸려(`prettier/prettier`) 한 줄로
합치고 재실행했다. 기능과 무관하다.

---

## 5. 남은 위험과 다음 티켓

### 5-1. 남은 위험

| | 내용 |
|---|---|
| 🟠 | **`link.to` 가 프론트 경로 사본이다**(§2-1). **이번에 쓴 `/charge`·`/raffles` 는 확인했다** — 위험은 *앞으로* 프론트가 라우트를 바꿔도 백엔드가 모른다는 쪽이다. 지키는 수단이 사람의 기억뿐이라 🟠 다. 👉 [S15P21A503-733](https://ssafy.atlassian.net/browse/S15P21A503-733) 으로 냈다 |
| 🟡 | **스토리 포인트 미배정.** `-675`·`-676` 둘 다 비어 있다. `jira_convention` 은 필수로 본다 — 머지 전까지 채운다 |

### 5-2. 이 티켓이 넘기는 것

| 티켓 | 무엇 | 이 티켓이 준 것 |
|---|---|---|
| `-676` | 실데이터 답변 셋 | 모듈·경로·DTO. `CHATBOT_QUESTIONS` 를 `{ id, label }` + 답변 만드는 법으로 가르고, `PrismaModule` 을 그때 import 한다 |
| `-681` | 고정 질문 패널 (FE) | 확정된 응답 계약. 챗봇 자체 api·어댑터 위치와 목업 env 키는 그 티켓이 정한다 |
| `-733` | `link.to` 가 프론트 라우트에 실재하는지 검사 | 이 티켓이 만든 부채(§2-1). `readme-routes.spec.ts` 방식을 쓸지, 경로 상수를 `packages/shared` 로 올릴지는 그 티켓이 정한다 — **be 테스트가 fe 소스를 읽는 첫 사례**가 되기 때문이다 |

`docs/ARCHITECTURE.md` 의 엔드포인트 전수 표는 **`-676` 이 끝난 뒤 한 번에** 갱신한다 —
두 번 건드릴 이유가 없다.
