# S15P21A503-804 · 챗봇 고정 질문에 내 응모 내역 답변 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-804](https://ssafy.atlassian.net/browse/S15P21A503-804) · 작업 · `BE` · Medium |
| 브랜치 | `feature/S15P21A503-804-chatbot-my-raffles-answer` — `develop` @ `df17196d` 에서 분기 |
| 계획서 | [`docs/plan/backend/S15P21A503-804-chatbot-my-raffles-answer.md`](../../plan/backend/S15P21A503-804-chatbot-my-raffles-answer.md) |
| 결과 | 고정 질문이 **셋에서 넷으로** 늘었다. `GET /chatbot/questions/my-raffles` 가 *"응모한 이벤트 8개 중 결과가 나온 건 1개예요."* 를 돌려주고 응모 목록 버튼 하나를 붙인다. **FE 변경 0줄.** |

---

## 0. 먼저 알아야 하는 것 셋

이 문서에 계속 나오는 말이다.

**① 고정 질문 (fixed question)** — 경기 상세 **밖** 화면의 챗봇은 자유 입력을 받지 않는다.
서버가 정해 준 질문 목록을 버튼으로 그리고, 누르면 그 질문의 답만 받아 온다.
**AI(LLM)가 관여하지 않는다** — 이름이 챗봇이지만 답은 전부 DB 조회로 만든 문장이다.

```
GET /chatbot/questions          → [{ id, label }, …]   질문 목록 (표시 순서 = 배열 순서)
GET /chatbot/questions/{id}     → { answer, links }    그 질문의 답변 (로그인 필요)
```

**② 응모(래플)** — 마일리지를 넣어 응모권을 쌓고, 관리자가 마감 후 추첨을 돌려 당첨자를
정한다. 이벤트 상태는 `OPEN` · `CLOSED` · `DRAWN` 셋이지만 **`CLOSED` 는 DB 에 저장되지
않는다** — 마감 잡이 없어 `OPEN` 에서 곧장 `DRAWN` 으로 간다. 그래서 이 티켓에서
*"결과가 나왔다"* = `status === 'DRAWN'` 이다.

**③ 응모 줄 ≠ 이벤트** — `raffle_entries` 에는 `UNIQUE(raffleEventId, userId)` 가 **의도적으로
없다.** 같은 이벤트에 여러 번 나눠 넣을 수 있고, 실제 시드 데이터에서 한 사용자의
**응모 줄 16개가 이벤트로는 8개**다. 이 티켓이 세는 단위는 **이벤트**다.

## 1. 구조 — 무엇이 어디에 생겼나

건드린 것은 챗봇 모듈 하나와 근거 문서 한 곳이다. **새 파일·새 의존성·마이그레이션이 없다.**

```
be/src/modules/chatbot/
├── chatbot.questions.ts          질문 목록 + 버튼 상수   ← 질문 1줄, 버튼 라벨 1줄 추가
├── chatbot.service.ts            답변 생성기             ← answerMyRaffles() 신설
├── chatbot.service.spec.ts       단위 스펙               ← my-raffles 갈래 6개 추가
├── chatbot.controller.ts         라우트 + Swagger        ← 서술만 갱신 ("셋" → "넷")
└── dto/
    ├── chatbot-questions.response.dto.ts                ← 서술만 갱신
    └── chatbot-answer.response.dto.ts                   ← 서술만 갱신

fe/docs/chatbot-screen-modes.md   챗봇 근거 문서          ← 표 1줄 + 설명 블록
```

### 1-1. 질문이 하나 늘 때 무엇이 따라 움직이나

이 모듈은 **질문 목록 상수 하나에서 나머지가 파생되도록** 짜여 있다. 그래서 한 줄을 더하면
나머지는 컴파일러가 강제한다.

```
CHATBOT_QUESTIONS (상수)
   ├──→ listQuestions() 응답           목록 API 가 그대로 map 한다
   ├──→ CHATBOT_QUESTION_IDS           경로 파라미터 허용 목록 (@IsIn)
   └──→ DataQuestionId (유니온 타입)
            └──→ answerers: Record<DataQuestionId, …>   ← 생성기를 빠뜨리면 컴파일 실패
```

🔴 **`Record` 인 것이 장치다.** `switch` 였다면 `case` 를 빠뜨려도 통과해 *"목록에는 뜨는데
누르면 터지는"* 질문이 생긴다. 이번에 실제로 이 순서로 작업했다 — id 를 유니온에 더하자
컴파일이 깨졌고, 생성기를 채우자 통과했다.

### 1-2. 답변 세 갈래

| 상황 | 문장 | 버튼 |
|---|---|---|
| 응모 이력 0건 | `아직 응모한 이벤트가 없어요.` | `응모 이벤트 보러 가기` |
| 결과 0개 | `응모한 이벤트가 3개 있어요. 아직 결과가 나온 건 없어요.` | `내 응모 보러 가기` |
| 그 외 | `응모한 이벤트 8개 중 결과가 나온 건 1개예요.` | `내 응모 보러 가기` |

**버튼은 세 갈래 모두 하나다.** 두 목록형 질문(*"지금 열린 경기"* · *"응모할 수 있는 거"*)이
항목마다 버튼을 붙여 최대 6개까지 내는 것과 갈린다 — 이유는 §2-3.

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `chatbot.questions.ts` — 두 줄

```ts
export const LIST_LINKS = {
  // …
  myRaffles: { label: '내 응모 보러 가기', kind: 'raffles' },   // ← 추가
  myBets: { label: '내 참가 내역 보기', kind: 'myBets' },
} as const satisfies Record<string, ChatbotLink>;

export const CHATBOT_QUESTIONS: readonly ChatbotQuestion[] = [
  { id: 'my-bets', label: '내가 건 베팅 어떻게 됐어?' },
  { id: 'open-events', label: '지금 열린 경기 뭐 있어?' },
  { id: 'open-raffles', label: '응모할 수 있는 거 있어?' },
  { id: 'my-raffles', label: '내가 응모한 거 어떻게 됐어?' },   // ← 추가, 맨 뒤
];
```

**왜 맨 뒤인가** — 짝이 되는 `my-bets` 옆에 두면 읽기는 좋지만, 그러려고 앞의 셋을 밀면
**화면에 이미 익은 자리가 셋 다 바뀐다.** `-740` 이 질문을 지울 때도 남은 셋의 상대 순서는
흔들지 않았다.

**왜 라벨을 둘로 나눴나** — `myRaffles` 와 기존 `raffles` 는 **행선지가 같다**(`kind: 'raffles'`).
다른 것은 사용자에게 하는 말이다. 응모가 0건인 사람에게 *"내 응모 보러 가기"* 는 **빈 화면을
약속하는 말**이 된다. 한 `kind` 에 라벨이 둘인 것은 이미 있던 모양이다 (`events` / `allEvents`).

### 2-2. `chatbot.service.ts` — `answerMyRaffles()`

```ts
private async answerMyRaffles(userId: bigint): Promise<ChatbotAnswerDto> {
  const mine = { entries: { some: { userId } } };

  const [entered, drawn] = await this.prisma.$transaction([
    this.prisma.raffleEvent.count({ where: mine }),
    this.prisma.raffleEvent.count({ where: { ...mine, status: RAFFLE_DRAWN } }),
  ]);

  if (entered === 0) {
    return { answer: '아직 응모한 이벤트가 없어요.', links: [LIST_LINKS.raffles] };
  }

  const answer =
    drawn === 0
      ? `응모한 이벤트가 ${entered}개 있어요. 아직 결과가 나온 건 없어요.`
      : `응모한 이벤트 ${entered}개 중 결과가 나온 건 ${drawn}개예요.`;

  return { answer, links: [LIST_LINKS.myRaffles] };
}
```

**① 응모 줄이 아니라 이벤트를 센다.** `raffleEntry` 가 아니라 `raffleEvent` 를 세고, 조건이
*"내 응모가 하나라도 있는 이벤트"*(`entries: { some }`)다. SQL 로는 `EXISTS` 라 **줄이 몇 개든
이벤트당 한 번만 센다** — 중복 제거를 코드가 아니라 **쿼리 모양이** 한다. `groupBy` 로 모아
세는 방법도 있었지만, 이벤트 단위 집계를 이벤트 테이블에서 하는 편이 읽는 사람에게 짧다.
인덱스는 `@@index([raffleEventId, userId])` 가 그대로 받는다.

**② `mine` 을 한 곳에 둔다.** 두 조회가 같은 조건을 각자 적으면 한쪽만 고쳐져 갈라진다.
호출자 id 로 좁히는 것(*"남의 응모를 세지 않는다"*)도 이 한 줄이 두 조회에 함께 들어간다.

**③ 두 `count` 를 `$transaction` 으로 묶는다.** 같은 모듈의 `my-bets` 는 두 `count` 를
**안 묶는데**, 그쪽 두 집합(진행 중 · 미수령)은 **서로 배타적**이라 다른 스냅샷에서 나와도
문장이 모순되지 않는다. 여기는 **결과가 나온 쪽이 응모한 쪽의 부분집합**이라, 두 조회 사이에
추첨이 돌면 *"4개 중 5개"* 라는 문장이 나갈 수 있다.

**④ `결과가 나온 건 0개예요` 로 끝내지 않는다.** 숫자로는 맞지만 읽는 사람에게는 *"다
떨어졌다"* 로 읽힌다. **추첨 전과 낙첨은 다른 말**이고, 이 답변은 애초에 당락을 알지 못한다.

**⑤ 당락을 말하지 않는다.** `raffle_winners` 를 조인하면 *"n개 당첨됐어요"* 까지 갈 수 있지만
조인이 하나 늘고, 근거 문서 §4-2 가 기각한 **목록형 응답** 쪽으로 한 걸음 간다.

### 2-3. 이 질문만 항목 버튼이 없다 — 티켓을 고쳤다

**티켓 원문은 *"이벤트마다 응모 상세로 가는 버튼 (5개 + 전체 보기)"* 였다.** 담당자 결정으로
**응모 목록 버튼 하나**가 됐고, [티켓 본문과 완료 기준 ②를 그에 맞춰 수정했다](https://ssafy.atlassian.net/browse/S15P21A503-804)
(2026-09-21).

근거는 **응모 목록 화면이 이미 "내 응모 상황" 화면 노릇을 한다**는 것이다.

| 응모 목록(`/raffles`)이 이미 보여주는 것 | 근거 |
|---|---|
| 마감·추첨 완료 이벤트도 함께 나온다 | `RaffleListPage.tsx` — *"목록에는 마감·추첨 완료도 함께 오므로"* |
| 카드마다 **내 응모권 N장이 들어있어요** | `RaffleCard.tsx` 의 `panelLine` |
| 추첨이 끝난 카드는 **상세를 건너뛰고 결과 페이지로** | [-718](https://ssafy.atlassian.net/browse/S15P21A503-718) |

상세로 흩어 보내면 결과까지 두 번 눌러야 하고, 5개를 넘는 순간 **6개째 버튼만 목록으로 새는**
비대칭도 생긴다.

> **잃은 것** — 어느 이벤트인지를 챗봇이 말하지 않는다. `-676` 이 항목 버튼을 넣은 이유
> (*"개수만 주는 답은 묻기 전과 정보량이 같다"*)가 여기서는 약하다: 그때는 **열린 경기**라
> *"이름을 보고 바로 들어가는 것"* 이 목적이었지만, 이 질문의 답은 *"결과가 나왔는가"* 이고
> 그 확인은 결국 목록에서 한다.

### 2-4. FE 변경이 0줄인 이유

| FE 가 이미 갖춘 것 | 확인한 파일 |
|---|---|
| 질문 개수를 가정하지 않는다 | `chatbotApi.ts` 의 `parseFixedQuestions` — 받은 배열을 그대로 map |
| `links` 개수를 가정하지 않는다 | 같은 파일 `parseChatbotAnswer` — 빈 배열도 허용 |
| `raffles` kind 를 받는다 | `lib/linkPath.ts` 의 exhaustive switch |

`@app/shared` 의 `CHATBOT_LINK_KINDS` 를 늘리지 않았기 때문에 FE 의 switch 도 그대로다.

⚠️ **다만 `fe/.../mockChatbotAdapter.ts` 의 질문 목록은 아직 셋이다.** FE 영역이라 건드리지
않았고, 로컬이 `http` 어댑터로 도는 중이라 지금 막히는 사람은 없다(§4).

## 3. 검증 결과

### 3-1. 단위 스펙 — `my-raffles` 갈래 6개 추가

```
pnpm --filter be exec jest src/modules/chatbot
Test Suites: 1 passed, 1 total
Tests:       33 passed, 33 total
```

| 스펙 | 무엇을 막는가 |
|---|---|
| 데이터형 **넷**만 순서대로 나온다 | 새 질문이 맨 뒤라는 계약. id 를 손으로 적어 조용한 순서 변경을 잡는다 |
| 두 숫자를 한 문장에 담고 응모 목록으로 보낸다 | 문장·라벨 회귀 |
| 결과가 하나도 없으면 문장을 나눠 쓴다 | `0개예요` 가 다시 새어 나오는 것 |
| 이력이 0건이면 개수를 말하지 않는다 | *"0개 중 0개"* 와 빈 화면을 약속하는 라벨 |
| 나눠 넣어도 1개로 세고, 남의 응모를 세지 않는다 | 두 조회 모두 `entries: { some: { userId } }` 인지 |
| 결과 쪽 조회만 `DRAWN` 으로 좁힌다 | 두 숫자가 같은 조건을 보게 되는 것 |
| 개수 둘을 한 트랜잭션에서 읽는다 | *"4개 중 5개"* |
| 이벤트별 버튼을 붙이지 않는다 — 버튼은 항상 하나다 | §2-3 의 결정이 조용히 뒤집히는 것 |

### 3-2. 전체 회귀

```
pnpm test        Tests: 1045 passed, 44 skipped, 1 todo  (53/58 suites)
pnpm typecheck   be · fe · contracts · packages/shared 모두 Done
pnpm lint        be · fe · packages/shared 모두 Done
```

> 44 skipped 는 `CHAIN_E2E_*` 미설정으로 건너뛴 체인 경계 스펙이다 — **이 티켓과 무관하고
> 이전부터 같은 상태**다. lint 는 처음에 prettier 규칙 2건이 걸려 해당 두 파일만
> `prettier --write` 로 고친 뒤 다시 통과시켰다.

### 3-3. 실서버 호출 (로컬 `localhost:3000`, `user01`)

스펙은 DB 를 목으로 두므로 *"조건식이 실제로 맞는 행을 고르는가"* 는 여기서만 실증된다.

```jsonc
// GET /api/v1/chatbot/questions
{ "questions": [
    { "id": "my-bets",      "label": "내가 건 베팅 어떻게 됐어?" },
    { "id": "open-events",  "label": "지금 열린 경기 뭐 있어?" },
    { "id": "open-raffles", "label": "응모할 수 있는 거 있어?" },
    { "id": "my-raffles",   "label": "내가 응모한 거 어떻게 됐어?" }   // ← 넷째, 맨 뒤
] }

// GET /api/v1/chatbot/questions/my-raffles
{ "answer": "응모한 이벤트 8개 중 결과가 나온 건 1개예요.",
  "links": [ { "label": "내 응모 보러 가기", "kind": "raffles" } ] }
```

🔴 **이벤트 단위 집계를 실데이터로 확인했다.** 같은 사용자의 응모 이력을
`GET /users/2/entries` 로 세어 대조했다.

| | 값 |
|---|---|
| 응모 줄 (`totalElements`) | **16** |
| 서로 다른 `raffleEventId` | **8** ← 답변의 `8개` 와 일치 |
| 그중 `raffleStatus === 'DRAWN'` | **1** ← 답변의 `1개` 와 일치 |

**줄을 셌다면 16이 나왔을 자리에서 8이 나왔다.** 완료 기준 ③이 실데이터로 확인된 지점이다.

**0건 갈래**도 시드 사용자로 확인했다 — 응모 이력이 없는 계정은 개수를 말하지 않고 라벨도
다르다.

```
user01 → 응모한 이벤트 8개 중 결과가 나온 건 1개예요. | 내 응모 보러 가기
user03 → 아직 응모한 이벤트가 없어요.                  | 응모 이벤트 보러 가기
user05 → 아직 응모한 이벤트가 없어요.                  | 응모 이벤트 보러 가기
```

### 3-4. 화면에서 확인 (담당자, 2026-09-21)

**로컬에 FE·BE 를 함께 띄워 고정 질문 패널에서 직접 눌러 봤다.** 새 질문이 목록에 뜨고,
**답변 문장과 버튼이 정상 동작**하는 것을 확인했다 — 버튼을 누르면 응모 목록으로 이동한다.

§2-4 가 *"FE 변경 0줄"* 이라고 말한 것이 화면에서 확인된 지점이다 — FE 코드를 한 줄도 고치지
않았는데 넷째 질문이 그려지고 눌린다.

> ⚠️ **여기서 본 것은 `(n, m)` 갈래 하나다.** 0건 갈래는 §3-3 의 시드 계정으로, 결과 0개
> 갈래는 스펙으로만 확인했다(§4).

### 3-5. 완료 기준 대조

| # | 완료 기준 | 결과 |
|---|---|---|
| 1 | 질문 넷을 순서대로 (새 질문이 맨 뒤) | ✅ 실서버 응답 §3-3 |
| 2 | 요약 문장과 **응모 목록 버튼 하나** | ✅ 실서버 응답 §3-3 + 화면 동작 §3-4 (티켓 수정분) |
| 3 | 나눠 넣어도 1개로 센다 | ✅ 실데이터 16줄 → 8개 |
| 4 | 결과 0개면 문장을 나눠 쓴다 | ⚠️ **스펙으로만 확인** — 아래 §4 |
| 5 | 이력 0건이면 개수를 말하지 않는다 | ✅ `user03` · `user05` |
| 6 | 남의 응모를 세지 않는다 | ✅ 스펙(두 조회의 `where`) + 사용자마다 다른 답 |

## 4. 아직 안 끝난 것 · 남은 위험

**① 완료 기준 ④(결과 0개 갈래)를 실서버에서 못 봤다.** 시드에 *"응모했는데 추첨이 하나도
안 끝난"* 계정이 없다 — 응모가 있는 계정은 전부 `DRAWN` 이벤트를 하나씩 갖고 있다.
**단위 스펙(`myRaffles: [3, 0]`)으로는 확인했다.** 실물로 보려면 새 응모 이벤트를 열어
투입한 뒤 추첨하지 않은 상태로 물어보면 된다.

**② FE 목업 어댑터의 질문 목록은 아직 셋이다.** `fe/src/features/chatbot/adapters/mockChatbotAdapter.ts`
가 질문 셋과 답변 셋을 손으로 들고 있다. **FE 영역이라 건드리지 않았다**(루트 `CLAUDE.md` §3).
지금 로컬이 `http` 어댑터라 막히는 사람은 없지만, `mock` 으로 내려 보는 사람은 새 질문을
못 본다. FE 담당이 필요할 때 한 줄 더하면 된다.

**③ 버튼이 *"내 응모 전용 화면"* 으로 가지 않는다.** `내 응모 보러 가기` 가 여는 것은 응모
이벤트 목록이다. 카드마다 내 응모권 수와 결과 진입점이 있어 지금은 그 자리를 대신하지만,
**내 것만 모아 보는 화면은 아니다.**

> **티켓 없는 후속 후보 — 내 응모 이력 화면(FE).** BE 경로(`GET /users/{userId}/entries`)는
> [-205](https://ssafy.atlassian.net/browse/S15P21A503-205) 가 만들었고
> [-594](https://ssafy.atlassian.net/browse/S15P21A503-594) 가 DTO 버그까지 고쳤지만
> **부르는 화면이 없다.** `fe/.../raffleEventsAdapterPort.ts` 가 *"별도 티켓으로 다룬다"* 고
> 적어 둔 그 티켓이 **끝내 만들어지지 않았다**(2026-09-21 Jira 전수 확인). 그 화면이 생기면
> `@app/shared` 의 `CHATBOT_LINK_KINDS` 에 `myRaffles` 를 더해 이 버튼의 행선지를 옮긴다.

**④ 이 티켓이 만들지 않은 것.** 결과가 나와도 사용자에게 알려 주는 알림·푸시는 없다.
이 질문은 *"다시 열어 봐야 하는"* 왕복을 줄일 뿐, 그 자체를 없애지는 않는다.
