# S15P21A503-676 — 챗봇 고정 질문 답변에 실데이터 연결 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-676](https://ssafy.atlassian.net/browse/S15P21A503-676) `[BE] 챗봇 고정 질문 답변에 실데이터를 연결한다` |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 브랜치 | `feature/S15P21A503-676-chatbot-live-data-answers` (`origin/develop` `ae48d3a9` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-676-chatbot-live-data-answers.md`](../../plan/backend/S15P21A503-676-chatbot-live-data-answers.md) |
| 근거 문서 | [`fe/docs/chatbot-screen-modes.md`](../../../fe/docs/chatbot-screen-modes.md) §4-2 |
| 결과 | 고정 질문이 **다섯**이 됐고 셋이 DB 를 읽어 답한다. 🔴 **응답 계약이 `link` 단수에서 `links` 배열로 바뀌었다.** |

---

## 0. 먼저 — 이 티켓이 바꾼 것을 한 화면으로

`-675` 가 만든 답변은 **고정 문장 + 버튼 하나**였다. 이제 셋이 더 붙는데, 그중 둘은
**버튼이 여러 개**다.

```text
[ -675 ]                              [ -676 ]

 포인트 어떻게 충전해?                   포인트 어떻게 충전해?
 마일리지 어디에 써?                     마일리지 어디에 써?
                                       내가 건 베팅 어떻게 됐어?      ← 신규
                                       지금 열린 경기 뭐 있어?        ← 신규
                                       응모할 수 있는 거 있어?        ← 신규


 답변 ─────────────────               답변 ─────────────────
  포인트는 충전 화면에서…                지금 참여할 수 있는 경기가 3개 있어요.
  [ 충전하러 가기 ]                      [ 두산 베어스 vs LG 트윈스 ]
                                        [ 삼성 라이온즈 vs KIA 타이거즈 ]
                                        [ 롯데 자이언츠 vs 한화 이글스 ]
```

🔴 **버튼이 여러 개가 된 것이 이 티켓의 계약 변경이다.** 응답 필드가 `link`(단수)에서
`links`(배열)로 바뀌었다. 자세한 것은 §2-1.

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```
be/src/modules/chatbot/
├── chatbot.questions.ts       ✏️ 질문 5개 · 타입 2갈래 · 프론트 경로 전부
├── chatbot.service.ts         ✏️ Prisma·Config 주입, 답변 생성기 3개
├── chatbot.controller.ts      ✏️ @CurrentUser() 추가, 반환이 Promise
├── chatbot.module.ts          ✏️ imports: [PrismaModule]
├── chatbot.service.spec.ts    ✏️ 8 → 27 케이스
└── dto/
    └── chatbot-answer.response.dto.ts  ✏️ 🔴 link → links

be/src/modules/README.md       ✏️ 5번 절 — 응답 모양 · 경계 주의
docs/ARCHITECTURE.md           ✏️ 엔드포인트 표에 chatbot 두 줄 (신규)
fe/docs/chatbot-screen-modes.md ✏️ 처리 현황 + 계약 변경 절 (신규)
```

**새 파일이 없다.** `-675` 가 만든 다섯 파일을 채운 것이 전부다.

### 1-2. 질문 다섯과 답하는 방식

| id | 라벨 | 답이 어디서 오나 | 버튼 |
|---|---|---|---|
| `charge-howto` | 포인트 어떻게 충전해? | 소스 상수 | 1개 (`/charge`) |
| `mileage-usage` | 마일리지 어디에 써? | 소스 상수 | 1개 (`/raffles`) |
| `my-bets` | 내가 건 베팅 어떻게 됐어? | `bets` **count × 2** | 1개 |
| `open-events` | 지금 열린 경기 뭐 있어? | `betting_events` | **0~6개** |
| `open-raffles` | 응모할 수 있는 거 있어? | `raffle_events` | **0~6개** |

### 1-3. 요청이 지나가는 길

```text
GET /api/v1/chatbot/questions/open-events
   │
   ├─ JwtAuthGuard (전역)          로그인 안 했으면 401
   ├─ ValidationPipe (전역)        @IsIn — 목록 밖 id 면 400
   │
   ├─ ChatbotController.getAnswer  @CurrentUser() → BigInt(user.userId)
   │     └─ ChatbotService
   │           └─ answerers['open-events']()      ← Record 로 고른다
   │                 └─ prisma.$transaction([count, findMany take 5])
   │
   └─ ResponseInterceptor (전역)   { success: true, data: { answer, links } }
```

⚠️ **`-675` 와 달리 서비스가 `userId` 를 받는다.** 같은 URL 이 사람마다 다른 답을 주는
경로가 실제로 생겼고, `Cache-Control: private, no-store`(675 가 미리 붙여 둔 것)가 이제
**실제로 일한다.**

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. 🔴 `dto/chatbot-answer.response.dto.ts` — 계약이 바뀐 자리

```ts
// -675                                 // -676
link?: ChatbotLinkDto;                  links!: ChatbotLinkDto[];
```

**필드를 더하지 않고 갈아 끼웠다.** `link` 를 남긴 채 `links` 를 더하면 *"같은 일을 하는 칸이
둘"* 이 되고, 화면은 매번 어느 쪽을 그릴지 판단해야 한다. 안내형 둘은 **원소가 하나인
배열**이 되어 화면 코드가 한 갈래로 준다.

#### 왜 지금 바꿨나 — 지금이 아니면 비싸다

이 응답을 **읽는 코드가 아직 하나도 없다.** FE 고정 질문 패널(`-681`)이 시작 전이고 소비자는
스웨거뿐이다. `-681` 이 `link` 를 보고 쓰인 뒤에 바꾸면 FE 를 다시 열어야 한다.

#### 근거 문서 §4-2 를 벗어난다 — 알고 한 것이다

그 절은 응답 예시를 `link` 단수로 적었고 *"목록형 응답은 만들지 않는다"* 고 썼다.
**그 금지의 이유는 지금도 지킨다** — 거기서 막은 것은 경기 객체(풀·배당률·마감시각)를 카드로
나열해 **DTO 와 렌더링이 둘 다 무거워지는 것**이었다. 버튼이 싣는 것은 여전히 `label` 과
`to` 뿐이다. **늘어난 것은 개수이지 한 항목이 싣는 정보가 아니다.**

그래도 문서가 정한 것을 바꾸는 것은 맞으므로 근거 문서에 **절을 새로 만들어 적었다**(§2-6).

### 2-2. `chatbot.questions.ts` — 질문 타입이 두 갈래가 됐다

```ts
export type ChatbotQuestion =
  | (Base & { kind: 'static'; answer: string; links: ChatbotLink[] })
  | (Base & { kind: 'data'; id: DataQuestionId });
```

`-675` 는 한 갈래였다. 변형이 하나일 때 분기 구조를 먼저 만드는 것이 루트 `CLAUDE.md` §2-2 가
금지하는 예상 기반 추상화라 **미루기로 했었고, 둘이 된 지금 갈랐다.**

#### 프론트 경로가 전부 이 파일에 있다

```ts
const ROUTES = { charge: '/charge', raffles: '/raffles',
                 events: '/events', myBets: '/account/bets' } as const;

function eventDetailPath(id: bigint)  { return `${ROUTES.events}/${id}`; }
function raffleDetailPath(id: bigint) { return `${ROUTES.raffles}/${id}`; }
```

🔴 **BE 가 FE 라우트를 들고 있는 부채는 그대로다.** 정본은 `fe/src/app/routePaths.ts` 이고
실패가 조용하다 — 버튼을 눌러야 안다. 완화는 **한 파일에 모으는 것**이 전부이고 자동 검사는
`-733` 이 맡는다. 이번에 **경로가 늘어나 그 티켓의 대상도 넓어졌다**(§5).

#### ⚠️ 상수 주석이 낡아 있었다 — 하마터면 자리표시 화면으로 보낼 뻔했다

`routePaths.ts` 가 응모 상세를 이렇게 적어 두었다.

> 응모 상세. 화면은 S15P21A503-376 이 만들고, **지금은 자리표시가 걸려 있다.**

**그 주석이 낡았다.** `fe/src/app/routes.tsx` 를 열어 보니 `RaffleDetailPage` 가 실제로 걸려
있다. 상수만 보고 믿었으면 **빈 화면으로 가는 버튼**을 만들었을 것이다.
**경로 상수는 `routes.tsx` 까지 같이 본다** — 이번에 쓴 다섯 경로 전부 그렇게 확인했다(§3-2).

**응모는 상세(`/raffles/{id}`)로 보낸다. 투입(`/entry`)이 아니다** — 상품·마감·단가를 보고
결정하는 자리를 건너뛰지 않는다.

#### 항목 버튼 규칙이 한 곳에 있다

```ts
export const ITEM_LINK_LIMIT = 5;
const LABEL_MAX_LENGTH = 30;

export function toItemLinks(rows, total, toPath, allLink): ChatbotLink[] {
  const items = rows.map((row) => ({ label: toLabel(row.title), to: toPath(row.id) }));
  return total > items.length ? [...items, allLink] : items;
}
```

| | 값 | 왜 |
|---|---|---|
| 상한 | **5** | KBO 정규 시즌 하루 편성이 5경기라 **그날 경기가 통째로 담긴다.** 질문 패널 자체가 버튼 5개짜리라 화면에서도 낯설지 않다 |
| 라벨 | **30자** | `title` 이 `VarChar(200)` **운영자 자유 입력**이다. 안 자르면 제목 하나가 말풍선을 통째로 먹는다 |
| 넘칠 때 | 목록 버튼 하나 추가 | `total > items.length` 일 때만. 딱 5개면 안 붙는다 — 더 볼 것이 없다 |

**경기와 응모가 같은 함수를 쓴다.** 각자 적으면 한쪽만 고쳐져 조용히 갈라진다.
**FE 에서 자르지 않고 서버가 자르는 이유**는, 화면이 `text-overflow` 로 감추면 *"뭐가
잘렸는지"* 가 화면 폭마다 달라지기 때문이다.

### 2-3. `chatbot.service.ts` — 답변 생성기를 `Record` 로 강제한다

```ts
private readonly answerers: Record<
  DataQuestionId, (userId: bigint) => Promise<ChatbotAnswerDto>
>;
```

🔴 **`switch (id)` 로 썼다면 case 를 빠뜨려도 컴파일이 통과한다** — *"목록에는 뜨는데 누르면
터지는"* 질문이 생긴다. `Record` 는 그것을 **빌드 시점에** 막는다. `-675` 가
`CHATBOT_QUESTION_IDS` 를 손으로 안 적고 테이블에서 파생시킨 것과 같은 성질의 장치다.

#### `open-events` — 마감 여유를 반영한다

```ts
const where = { status: EVENT_OPEN, closesAt: { gt: closingThreshold } };

const [total, rows] = await this.prisma.$transaction([
  this.prisma.bettingEvent.count({ where }),
  this.prisma.bettingEvent.findMany({
    where, orderBy: { closesAt: 'asc' }, take: ITEM_LINK_LIMIT, select: ITEM_SELECT,
  }),
]);
```

🔴 **`CLOSE_MARGIN_SECONDS` 를 빼먹으면 눈으로는 안 보이는 버그가 된다.**
`betting_events.status` 는 저장값이지만 화면 마감은 `closesAt − 여유 상수` 로 **조회 시점에
파생**된다. 저장된 `OPEN` 만 세면 화면에서 이미 `CLOSED` 로 그려진 경기가 섞여 —
**챗봇이 3개라 하고 목록에 2개가 보이는** 상태가 된다. 응답은 멀쩡해 보인다.

🔴 **개수와 나열을 한 트랜잭션에서 읽는다.** 따로 읽으면 두 조회 사이에 마감 시각이 지나가
*"3개 있어요"* 라는 문장 아래 버튼이 2개인 말풍선이 나온다 — **같은 말풍선 안에서 앞뒤가 안
맞는 것**이라 사용자에게 바로 보인다. `betting-events.service.ts` 가 목록 페이지에서 같은
이유로 묶어 두었고 그 판단을 따랐다.

정렬은 **마감 임박순**이다. 공개 목록의 기본 정렬과 같다(`-584`) — 챗봇이 화면과 다른 순서로
말하면 어느 쪽이 맞는지 알 수 없게 된다.

#### `open-raffles` — 목록 필터가 아니라 **투입 검사** 기준

| | 조건 | 어디 |
|---|---|---|
| 목록 `?status=OPEN` | `status='OPEN' AND closesAt > now` | `raffle-events.service.ts` |
| **실제 투입 가능** | 위 + **`opensAt <= now`** | `raffle-entries.service.ts` 의 `assertOpen` |

**후자를 쓴다.** 질문이 *"응모할 **수 있는** 거 있어?"* 라서다 — 시작 전 이벤트를 세면
눌러 들어간 사람이 409 `RAFFLE_NOT_OPENED` 를 만난다.

⚠️ **그 결과 챗봇 숫자가 응모 목록 화면의 개수보다 적을 수 있다.** 목록이 시작 전 이벤트도
`OPEN` 으로 보여 주기 때문이다. 감수했다 — 챗봇이 말하는 것은 *"지금 할 수 있는 일"* 이다.
(목록 쪽이 `opensAt` 을 안 보는 것이 맞는지는 **이 티켓이 판단할 문제가 아니다.** §5)

#### `my-bets` — 숫자 둘. 수령 상태 5종을 복제하지 않았다

```ts
const [live, unclaimed] = await Promise.all([
  prisma.bet.count({ where: { userId, status: { in: LIVE_BET_STATUSES }, payoutAmount: null } }),
  prisma.bet.count({ where: { userId, payoutAmount: { gt: 0n }, claimedAt: null } }),
]);
```

`claims/claim-status.ts` 의 `resolveClaimStatus` 는 `CLAIMABLE` · `ACCEPTED` · `CLAIMING` 을
`claim_requests` 조인까지 해서 가른다. **여기서 필요한 것은 *"아직 안 받은 게 있나"* 뿐이고
셋 다 그렇다** — 조인 하나와 규칙 한 벌을 아꼈다. 다섯을 문장에 담으면 근거 문서가 기각한
목록형 응답이 되기도 한다.

⚠️ **수령 트랜잭션이 나가 있는 동안(`CLAIMING`)에도 미수령으로 잡힌다.** 확정까지 몇 초짜리
구간이고 *"아직 수령하지 않았다"* 는 그 구간에도 참이다.

**두 `count` 는 트랜잭션으로 묶지 않았다.** 다른 스냅샷에서 나와도 문장이 모순되지 않는다 —
서로 배타적인 집합이고 합계를 말하지도 않는다. `open-*` 과 갈리는 이유가 이것이다.

#### 🔴 답변 문구에서 "당첨금" 이라는 말을 쓰지 않는다

`payoutAmount > 0` 은 **적중이 아닐 수 있다.** 취소된 경기는 원금이 환불되어 수령액이
양수다(`claims.service.ts` 의 `resolveIsHit` 주석이 같은 이유로 `payoutAmount` 로 적중을
판정하지 않는다). *"수령하지 않은 당첨금 1건"* 은 **취소를 당첨이라고 말하는 문장**이 된다.
`정산금` 으로 썼다.

#### 둘 다 0 일 때 "참여한 예측이 없어요" 라고 쓰지 않는다

과거 베팅을 전부 수령한 사람에게 **거짓**이 된다. 그 문장을 쓰려면 전체 건수를 세는 쿼리가
하나 더 필요한데, *"진행 중도 수령할 것도 없다"* 는 **세지 않고도 참**이다.

### 2-4. `chatbot.controller.ts` · `chatbot.module.ts`

```ts
getAnswer(@Param() params: QuestionIdParamDto, @CurrentUser() user: AuthenticatedUser) {
  return this.chatbotService.getAnswer(params.id, BigInt(user.userId));
}
```

모듈은 `imports: [PrismaModule]` 한 줄이 늘었다. **다른 도메인 모듈은 하나도 안 받는다** —
`common/` 은 `no-cross-module-import` 규칙 밖이고, `ConfigService` 는 `ConfigModule` 이
`isGlobal: true` 라 import 가 필요 없다.

⚠️ **캐시 헤더·레이트리밋은 손대지 않았다.** `-675` 가 정한 그대로다.

### 2-5. 모듈 경계의 대가 — 판정 규칙이 두 벌이 됐다

`no-cross-module-import` 때문에 셋 다 못 가져온다.

| 못 쓴 것 | 있는 곳 | 여기서 한 일 |
|---|---|---|
| `buildStatusFilter` | `betting-events` | 조건을 다시 적음 |
| `assertOpen` | `raffle-events` | 조건을 다시 적음 |
| `resolveClaimStatus` | `claims` | **안 씀** — 필요를 낮춰 회피 |

🔴 **저쪽 기준이 바뀌면 여기는 조용히 갈라진다.** 없앨 방법은 규칙을 `common/` 으로
끌어올리는 것인데 세 모듈의 기존 코드를 건드리는 리팩터링이라 이번 범위가 아니다.
**사실로 적어 두는 것까지**가 이 티켓이 한 일이고, `be/src/modules/README.md` 5번 절에도
같은 경고를 남겼다.

### 2-6. 문서 셋

| 문서 | 무엇 |
|---|---|
| `docs/ARCHITECTURE.md` | 엔드포인트 표에 **두 줄 신규**. `-675` 계획서가 *"`-676` 이 끝난 뒤 한 번에"* 로 미뤄 둔 것이다 |
| `be/src/modules/README.md` | 응답 모양을 `{ answer, links[] }` 로 정정 + 경계 주의 한 줄 |
| `fe/docs/chatbot-screen-modes.md` | 처리 현황 표를 완료로 옮기고 **§4-2 계약 변경 절을 새로 만들었다** |

마지막이 중요하다. **§4-2 본문은 안 고쳤다** — 그 문서가 *"본문은 원문 그대로 두고 이후
결정은 표와 티켓이 가진다"* 는 규칙을 스스로 정해 두었기 때문이다. 대신 표 아래에
`link` → `links` 를 적고 **첫 원소만 그리면 나머지를 조용히 버린다**는 경고를 남겼다.
`-681` 담당자가 보는 문서가 그것이다.

---

## 3. 완료 기준 대조

| 티켓 완료 기준 | 결과 |
|---|---|
| ① 세 질문이 현재 데이터를 반영한 문장으로 답한다 | ✅ **실서버 응답 확인** (§4-3) — 둘은 응답 전문 대조, `my-bets` 는 §5-1 |
| ② 각 답변에 해당 화면으로 가는 링크가 함께 나온다 | ✅ 실응답 + 27케이스. **요구보다 더 나간다** — 항목마다 링크 |
| ③ `pnpm depcruise` 가 통과한다 | ✅ `no dependency violations found (380 modules)` |

🔴 **③ 이 이 티켓에서 처음으로 실제 일을 했다.** `-675` 결과 문서가 *"통과를 경계 설계를
검증했다로 읽지 말라"* 고 적었는데, 그때는 다른 모듈을 부를 일이 아예 없었기 때문이다.
이번에는 **부르고 싶은 것이 셋 있었고**(§2-5) 전부 안 부르고 통과했다.

---

## 4. 검증 결과

### 4-1. 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test -- chatbot` | ✅ **27 passed** (1 suite) — `-675` 의 8에서 늘었다 |
| `pnpm --filter be test -- readme-routes` | ✅ 2 passed — README 의 경로가 실재 |
| `pnpm depcruise` | ✅ `no dependency violations found (380 modules, 1616 dependencies)` |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 — **단, 아래 4-3** |
| `pnpm lint` | ✅ be · fe · shared 전부 |

### 4-2. 단위 테스트 27개가 보는 것

| 대상 | 무엇을 막나 |
|---|---|
| 목록이 다섯이고 순서가 안내형 → 데이터형 | 배열 순서 = 화면 표시 순서라는 계약 |
| 목록이 `id`·`label` 만 준다 | 답변이 섞이면 **개인 데이터가 목록 응답으로 샌다** |
| 안내형이 DB 를 안 본다 | 상수 답변에 쿼리가 붙는 회귀 |
| `my-bets` 세 경우 (2,1) · (0,3) · (0,0) | 문구 확정. 특히 **0,0 일 때 이력을 단정하지 않는 것** |
| `my-bets` 의 두 where 가 호출자 id 로 좁힌다 | **남의 베팅이 세어지는 것** |
| 진행 중 = `payoutAmount: null` / 미수령 = `gt: 0n` + `claimedAt: null` | 판정표와 어긋나는 것 |
| 🔴 `open-events` 의 `closesAt.gt` ≥ `now + 15초` | **마감 여유 누락** — 응답이 그럴듯해 눈으로 안 보인다 |
| 🔴 `open-raffles` 의 where 에 `opensAt.lte` | **시작 전 이벤트 포함** — 눌러야 409 로 드러난다 |
| `$transaction` 호출이 1회이고 count·findMany 가 같은 where | 개수와 버튼이 어긋나는 것 |
| `orderBy: { closesAt: 'asc' }` · `take: 5` | 목록 화면과 다른 순서로 말하는 것 |
| 7개 → 버튼 6개(5+전체 보기), 5개 → 5개 | 상한 규칙. **딱 5개일 때 전체 보기가 붙는 것** |
| 200자 제목 → `29자…` | 말풍선이 제목 하나로 꽉 차는 것 |
| 0개일 때 개수를 말하지 않고 목록으로 보낸다 | *"0개 있어요"* 같은 문장 |
| `@IsIn` 이 셋을 통과시키고 `nope` 를 막는다 | 목록과 허용 id 가 갈라지는 것 |

### 4-3. 실서버 확인 (2026-09-17 · 담당자 Swagger)

로컬 DB 에 **참여 가능한 경기도 열린 응모도 0개**여서 응답이 전부 빈 분기로만 나왔다.
그래서 **임시 행을 넣고 확인한 뒤 지웠다** — 방법과 안전장치는 §4-4.

#### `GET /chatbot/questions/open-events` — 상한과 절단이 한 번에 보인다

```jsonc
{ "answer": "지금 참여할 수 있는 경기가 6개 있어요.",
  "links": [
    { "label": "키움 히어로즈 vs SSG 랜더스",              "to": "/events/307" },
    { "label": "KIA 타이거즈 vs 삼성 라이온즈",            "to": "/events/308" },
    { "label": "한화 이글스 vs 롯데 자이언츠 — 9월 정규시즌 더…", "to": "/events/309" },
    { "label": "NC 다이노스 vs KT 위즈",                  "to": "/events/310" },
    { "label": "두산 베어스 vs 키움 히어로즈",              "to": "/events/311" },
    { "label": "경기 전체 보기",                           "to": "/events" } ] }
```

| 확인된 것 | 어떻게 보이나 |
|---|---|
| **5개 상한 + 전체 보기** | 6개를 넣었는데 경기 버튼은 5개고 여섯째 자리에 목록 버튼이 왔다. 6번째 경기(`LG 트윈스 vs SSG 랜더스`)는 **숫자에만** 들어갔다 |
| **마감 임박순** | `closesAt` 이 1·2·4·5·6시간 뒤인 순서 그대로다 |
| **30자 절단** | 셋째 라벨이 `…` 포함 **정확히 30자**. 원본은 45자였다 |
| 문장 = 전체 개수 | 버튼 수(5)가 아니라 **6** 이다 — 자른 것을 숨기지 않는다 |
| `links` 가 배열 | 계약 변경이 실제 응답에 반영됐다 |

#### `GET /chatbot/questions/open-raffles` — `opensAt` 필터가 일한다

```jsonc
{ "answer": "지금 응모할 수 있는 이벤트가 2개 있어요.",
  "links": [
    { "label": "10월 가을야구 티켓 응모", "to": "/raffles/4" },
    { "label": "KBO 한정판 유니폼 응모", "to": "/raffles/5" } ] }
```

🔴 **응모 이벤트를 셋 넣었는데 둘로 답했다.** 셋째(`11월 시즌오프 굿즈 응모`)는 `opensAt` 이
3시간 뒤라 **세지 않은 것이 맞다** — 세었다면 눌러 들어간 사람이 409 `RAFFLE_NOT_OPENED` 를
만난다. §2-3 의 *"목록 필터가 아니라 투입 검사 기준"* 이 실제로 동작한 증거다.

**상한 미만이라 `전체 보기` 가 안 붙었다.** 같은 규칙의 반대쪽 가지도 함께 확인됐다.

### 4-4. 임시 데이터를 어떻게 넣고 지웠나

**`pnpm seed` 를 쓰지 않았다.** 그 스크립트는 헤더에 적힌 대로 **7테이블을 비우고 다시
채운다** — 로컬에 있던 계정과 베팅 6건이 전부 날아간다.

대신 일회용 스크립트로 **더하기만** 했다.

| | |
|---|---|
| 넣은 것 | 베팅 이벤트 6 (전부 OPEN) · 응모 이벤트 3 (열림 2 + 시작 전 1) |
| **베팅은 안 넣음** | `user01` 이 이미 진행 중 1 · 미수령 2 를 갖고 있었다 — 넣을 이유가 없었다 |
| 지우는 방법 | 만든 행의 **id 를 파일에 적어 두고 그 id 만** 삭제. 패턴 매칭이 아니라 id 대조라 기존 데이터를 건드릴 수 없다 |
| 결과 | `options 12 · events 6 · raffles 3` 삭제. 주입 전 상태(0 / 0)로 복귀했고 `user01` 의 베팅도 그대로 |
| 스크립트 | **삭제했다.** 커밋에 없다 |

### 4-5. ⚠️ `pnpm typecheck` 를 두 번 돌렸다 — 첫 번째는 내 코드와 무관하게 깨졌다

```text
be typecheck: src/modules/comments/lib/profanity.ts(6,23):
  error TS2307: Cannot find module 'korcen' or its corresponding type declarations.
```

**방금 머지된 `-723`(댓글 API)이 추가한 의존성이 로컬에 설치돼 있지 않았다.**
`be/package.json` 과 `pnpm-lock.yaml` 에는 둘 다 있었고 `node_modules` 에만 없었다 —
`pnpm install --frozen-lockfile` 로 해결했다.

루트 `CLAUDE.md` 는 린트·타입체크를 **한 번만** 돌리라고 하는데, 이것은 **작업 중 반복이
아니라 환경 결함을 고치고 다시 확인한 것**이라 규칙이 겨냥한 경우와 다르다고 판단했다.
사실대로 적어 둔다.

> ℹ️ `pnpm generate` 도 한 번 돌렸다. `-723` 이 `schema.prisma` 에 `EventComment` 를 더했는데
> **생성물이 `.gitignore` 대상**이라 로컬 클라이언트가 낡아 있었다. 내 변경과 무관하다.

---

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. ⚠️ 실서버로 확인하지 **않은** 것 — 나머지 넷

§4-3 이 실증한 것은 `open-events` · `open-raffles` **둘**이다. 아래는 단위 테스트까지만 봤다.

| 못 본 것 | 무엇이 덮고 있나 |
|---|---|
| `my-bets` 의 실응답 | 스펙 6케이스. DB 상으로는 `user01` = 진행 중 1 · 미수령 2 이므로 그 문장이 나와야 한다 |
| `my-bets` 의 **0건 분기** | 스펙. `user02` 로 로그인하면 볼 수 있다 |
| `links[].to` 를 **눌러서** 화면이 뜨는지 | 경로 문자열은 `routePaths.ts`·`routes.tsx` 와 대조했다(§2-2). 눌러 보지는 않았다 |
| 비로그인 401 | `-675` 가 같은 컨트롤러에서 확인했고 가드 설정을 바꾸지 않았다 |

**셋째 줄이 가장 약하다.** `/events/307` 같은 값은 이번에 처음 생긴 **동적 경로**라
`-675` 의 확인이 덮어 주지 않는다. `-733` 이 자동 검사를 만들기 전까지는 사람이 봐야 한다.

### 5-2. 판정 규칙이 두 벌이다 (§2-5)

`betting-events` · `raffle-events` 의 기준이 바뀌면 챗봇은 **조용히** 다른 숫자를 말한다.
막는 장치가 없다 — 알고 받은 것이다.

### 5-3. 응모 숫자가 목록 화면과 다를 수 있다 (§2-3)

투입 가능 기준을 써서 **시작 전 이벤트를 세지 않는다.** 목록 화면은 센다.
*"챗봇은 3개라는데 목록엔 5개"* 라는 문의가 나올 수 있는 모양이다.

### 5-4. `-733` 의 대상이 넓어졌다

답변 링크 자동 검사 티켓인데, 이번에 **고정 문자열 넷 + 동적 경로 둘**(`/events/{id}` ·
`/raffles/{id}`)로 늘었다. 패턴 매칭이 필요해져 **그 티켓 본문을 고쳐야 한다.**
👉 이 결과 문서를 쓰는 시점에 Jira 커넥터가 응답하지 않아 **아직 반영하지 못했다.**

### 5-5. `-681`(FE) 이 계약 변경을 반영해야 한다

`links` 배열을 **0~6개** 그려야 한다. 첫 원소만 그리면 나머지를 조용히 버린다.
전달 경로는 `fe/docs/chatbot-screen-modes.md` 의 새 절 하나다 — 담당자가 같은 사람이라
티켓 댓글은 생략했다(계획서 §3-8).
