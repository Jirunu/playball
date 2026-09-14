# [S15P21A503-570] 이벤트 상세에 미정산 베팅의 예상 수령액 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-570](https://ssafy.atlassian.net/browse/S15P21A503-570) `[BE] 이벤트 상세에 미정산 베팅의 예상 수령액 추가` |
| 브랜치 | `feature/S15P21A503-570-my-bet-estimated-payout` (develop 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-570-my-bet-estimated-payout.md`](../../plan/backend/S15P21A503-570-my-bet-estimated-payout.md) |
| 선행 | [S15P21A503-554](https://ssafy.atlassian.net/browse/S15P21A503-554) — 머지 완료(`cc7e72e`) |

**한 줄 결과** — 이벤트 상세 응답에 `myBet` 한 칸이 실린다. 그 칸을 만들면서 **배당 산식 파일이 `@app/shared` 로 옮겨졌고**, 상세 조회가 체인에서 받은 분자·분모를 표시용 문자열로 누르지 않고 **그대로 들고 다니게** 바뀌었다.

> ⚠️ **이 티켓이 끝나도 화면은 바뀌지 않는다.** 이 칸을 읽는 FE 티켓이 아직 없다. §6-1 을 보라.

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **접수 (`QUEUED`)** | 사용자가 걸었고 포인트도 예약됐지만 **아직 체인에 안 올라간** 상태 |
| **확정 (`CONFIRMED`)** | 온체인 로그를 인덱서가 반영한 상태. **풀에 세는 것은 이쪽뿐**이다 |
| **전체 풀 (`totalPool`)** | 그 이벤트에 걸린 확정 베팅의 합 |
| **선택지 풀 (`optionPool`)** | 한 선택지에 걸린 확정 베팅의 합. 배당률의 **분모** |
| **순풀 (`netPool`)** | 전체 풀에서 수수료(5%)를 뺀 값. 배당률의 **분자** |
| **수수료 (`rake`)** | `totalPool − floor(totalPool × 95 ÷ 100)`. **뺄셈으로만 만든다** (§2-3) |

한 문장으로: **적중자는 자기가 건 비율만큼 순풀을 나눠 갖는다.**

```
수령액 = 내 금액 × 순풀 ÷ 내 선택지 풀
```

---

## 1. 왜 이 칸이 필요했나

*"내 베팅이 지금 얼마짜리인가"* 를 답하는 경로가 **건 뒤 · 정산 전** 구간에만 없었다.

| 시점 | 답하는 API |
|---|---|
| 걸기 전 | `GET /bets/quotes` (S15P21A503-319) |
| **건 뒤 · 정산 전** | **없었다** ← 이 티켓 |
| 정산 후 | `GET /users/{userId}/claims` 의 `payoutAmount` (S15P21A503-408) |

기존 둘로 대신할 수 없었던 이유가 이 설계의 출발점이다.

- **`bets/quotes` 는 "걸기 전" 전용이다.** 입력 금액을 풀에 **더하는** 전제라, 이미 확정된 내 금액을 넣으면 **두 번 세어진다.** `OPEN` 이 아니면 409 로 견적 자체를 거절하기도 한다
- **`claims` 는 "정산 후" 전용이다.** 정산 근거 네 칸이 정산 전에는 전부 `null` 이다

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 바뀐 파일

```
packages/shared/
├── src/payout-quote.ts          ← be/src/modules/bets/ 에서 이동 (주석만 갱신)
├── src/payout-quote.spec.ts     ← 이동. 내용 그대로
├── src/index.ts                 ← quotePayout · overpromisesAgainstChain 공개
└── README.md                    ← "들어 있는 것" 표에 한 줄

be/src/modules/bets/
└── bets.service.ts              ← import 경로만 './payout-quote' → '@app/shared'

be/src/modules/betting-events/
├── betting-events.controller.ts ← getEvent 에 @MaybeCurrentUser() 주입 + Swagger
├── betting-events.service.ts    ← OddsSnapshot 이 PreviewOdds 를 보관하도록 전환
│                                   fetchMyBet · toMyBet · estimatePayout 신설
├── betting-events.service.spec.ts  ← 호출부 11곳 + 새 케이스 11건
└── dto/betting-event-detail.response.dto.ts  ← MyBetDto + myBet 칸

be/test/
└── betting-event-detail.e2e-spec.ts  ← myBet 케이스 5건
```

### 2-2. 응답에 생긴 칸

```jsonc
{
  "id": "12",
  "options": [ /* … oddsBp 등 기존 그대로 */ ],
  "oddsBlockNumber": "1042",
  "myBet": {                    // 비로그인 · 안 건 경기는 null
    "optionIndex": 0,
    "amount": "5000",           // DB 값이라 항상 있다
    "estimatedPayout": "7125"   // null 일 수 있다
  }
}
```

**`oddsBp` 와 `oddsBlockNumber` 를 안에 복제하지 않았다.** 같은 응답의 `options[]` 와 최상위가 정본이다 — 같은 숫자를 두 군데 두면 한쪽만 고쳐질 자리가 생긴다.

### 2-3. 요청 하나가 도는 길

```
GET /api/v1/betting-events/12
  │
  ├─ JwtAuthGuard            클래스 @OptionalAuth() — 554 가 이미 깔아 둔 것
  │                          토큰 없음 → 익명 통과 / 만료·위조 → 401
  ├─ @MaybeCurrentUser()     request.user 또는 null          ← 이 티켓이 추가
  │
  └─ getEvent(id, user)
       ├─ bettingEvent.findUnique   이벤트 · 선택지 · kboGame
       ├─ bet.groupBy               선택지별 확정 합 → pool · totalPool
       ├─ fetchOdds([row])          getLatestBlockNumber → 선택지마다 previewOdds
       ├─ fetchMyBet(id, user)      내 베팅 1행 (비로그인이면 쿼리 없음)  ← 추가
       └─ toMyBet → estimatePayout  위에서 받은 값만 쓴다 (체인 재조회 없음)  ← 추가
```

**늘어난 왕복은 DB 한 번뿐이다.** 체인 호출은 그대로 `선택지 수 + 1` 이고, 비로그인이면 DB 한 번도 늘지 않는다.

### 2-4. 🔴 `OddsSnapshot` 이 들고 다니는 것이 바뀌었다

이 티켓에서 **범위 밖처럼 보이지만 반드시 필요했던** 변경이다.

```diff
  interface OddsSnapshot {
    blockNumber: string | null;
-   byOption: ReadonlyMap<string, string>;        // 기준점 정수 문자열
+   byOption: ReadonlyMap<string, PreviewOdds>;   // 분자·분모 그대로
  }
```

`previewOdds` 는 `{ available, netPool, optionPool }` 셋을 돌려주는데, 기존 `fetchOdds` 는 받자마자 `toOddsBp()` 로 **문자열 하나로 눌러** 담았다. 예상 수령액은 `amount × netPool ÷ optionPool` 이라 **그 두 숫자가 있어야** 나온다 — 눌러 버린 `oddsBp` 로 곱하면 내림이 두 번 들어가 체인 정산액과 어긋난다.

`ChainPort` 의 `PreviewOdds` 주석이 미리 적어 둔 바로 그 손실이다 — *"나눗셈을 조회 계층에서 끝내면 표시용 내림이 섞여 원래 분수를 되살릴 수 없다"*.

**나눗셈은 응답을 조립하는 `toOddsBp` 한 곳으로 내려갔다.** 목록(`toItem`)도 같은 함수를 거치므로 `oddsBp` 값은 전과 완전히 같다 — 기존 스펙이 한 줄도 안 바뀌고 통과하는 것이 그 증거다.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `packages/shared/src/payout-quote.ts` — 이동

`betting-events` 가 `bets` 모듈의 파일을 import 하면 **`pnpm depcruise` 의 `no-cross-module-import` 가 error 로 막는다.**

```
from: ^src/modules/([^/]+)/   →   to: ^src/modules/(?!$1)[^/]+/     severity: error
```

셋 중에서 골랐다.

| 안 | 왜 안 골랐나 |
|---|---|
| `be/src/payout/` 신설 | 파일 하나 때문에 **새 층**이 생긴다 |
| `betting-events` 에 복제 | 컨트랙트 `_rake` 를 재현한 코드의 **정본이 둘**이 된다 |
| **`@app/shared` 로 이동** ✅ | — |

`@app/shared` 를 고른 근거는 그 패키지 README 의 기준 그대로다 — *"한쪽만 바꿨을 때 조용히 틀어지는 값인가"*. 이 산식은 컨트랙트 `_rake` · `claimFor` 와 **글자 그대로 같아야** 하고, 달라져도 컴파일은 통과한다. `metadata-hash.ts` 가 들어가 있는 것과 같은 이유다. (`be/src/common/` 은 README 가 *"도메인 지식이 들어오면 안 되는 자리"* 라고 못 박아 두어 제외됐다.)

**함수 본문은 한 글자도 안 바꿨다.** 파일 헤더와 `BASIS_POINT_SCALE` 주석만 현재 위치에 맞게 고쳤다.

### 3-2. `betting-events.service.ts` — `estimatePayout`

내 베팅 상태에 따라 산식이 갈린다. **여기가 이 티켓의 전부**다.

| 내 베팅 | 내 돈의 위치 | 식 |
|---|---|---|
| `CONFIRMED` | **이미 온체인 풀 안** | `amount × netPool ÷ optionPool` |
| `QUEUED` | 아직 체인에 없다 | `quotePayout(totalPool, optionPool, amount)` |

#### 확정 베팅에 금액을 더하지 않는 이유

확정된 돈은 **이미 두 풀 안에 들어가 있다.** `quotePayout` 을 그대로 쓰면 분모와 분자에 같은 금액이 한 번 더 들어가 **두 번 세어진다.**

```
전체 30000 · 선택지0 20000 (내 5000 포함) · 체인 netPool 28500

  올바른 값   5000 × 28500 ÷ 20000 = 7125
  이중 계산   5000 × 33250 ÷ 25000 = 6650   ← quotePayout 을 그대로 쓰면 이것
```

단위 스펙이 **두 값을 모두 단언한다** — 7125 가 맞고 6650 이 아니라는 것을.

#### 확정 베팅에는 `overpromisesAgainstChain` 대조가 없다

⚠️ **티켓 본문과 다른 선택이다.** 티켓은 *"`totalPool` 은 DB 확정 합계에서 읽는다"* + 대조를 지시했다. 구현하면서 컨트랙트를 읽어 보니 그 단계가 불필요하다는 것이 드러났다.

```solidity
// previewOdds
uint256 net = total - _rake(total, pool);
return (true, net, pool);

// claimFor
uint256 payout = (staked * (totalPool - _rake(totalPool, winnerPool))) / winnerPool;
```

**두 줄을 합치면 `payout = staked × netPool ÷ optionPool` 이다.** 즉 분자와 분모가 **둘 다 컨트랙트가 답한 값**이라 서버가 수수료를 계산하는 자리가 없고, 체인보다 후해질 방법이 구조적으로 없다. DB `totalPool` 로 순풀을 다시 만들면 오히려 인덱서가 밀린 구간에서 **실제보다 작은 값**이 나오고, 같은 응답의 `options[].oddsBp` 와도 어긋난다.

대조가 필요한 쪽은 DB 집계를 쓰는 **접수 갈래뿐**이고, 거기에는 그대로 남겼다.

> ✅ **티켓 설명을 이 결과대로 고쳤다** (2026-09-14). §산식에 정정 이력을 남겼다.

#### 접수 베팅 값이 확정된 뒤에도 같다

```
접수   5000 × (30000+5000 − rake) ÷ (20000+5000) = 6650
확정   5000 ×  33250              ÷  25000       = 6650
```

접수 때 가정한 판이 그대로 확정되므로 두 산식이 같은 값을 낸다. **값이 튀면 사용자는 서버가 말을 바꿨다고 읽는다** — 그것을 막는 것이 이 갈래를 나눈 이유이고, 단위 스펙이 두 값의 동일성을 직접 단언한다.

#### 값을 내지 않는 경우

| 조건 | 결과 | 로그 |
|---|---|---|
| 체인 조회 실패 · 온체인 이벤트 아님 | `null` | `fetchOdds` 가 이미 남긴다 |
| 확정인데 컨트랙트가 산정 거부 — 이벤트가 `OPEN`·`CLOSED` | `null` | `warn` — **성립할 수 없는 조합**이다. 내 확정 베팅이 DB 에 있으면 그 선택지 풀이 0 일 수 없다 (로컬 `CHAIN_ADAPTER=mock` 이 여기 걸린다) |
| 확정인데 산정 거부 — 이벤트가 `SETTLED`·`CANCELLED` | `null` | 없음 — 컨트랙트가 **정상적으로** 거부하는 경우다 |
| 접수인데 이벤트가 `SETTLED`·`CANCELLED` | `null` | 없음 — 그 베팅은 확정될 수 없는데 "확정된다면" 을 전제한 값이다 |
| 접수 + `overpromisesAgainstChain` 참 | `null` | `error` |
| 접수 + 체인은 0 인데 DB 에 확정 베팅 있음 | `null` | `warn` |

**`amount` 와 `optionIndex` 는 위 어느 경우에도 나온다.** DB 값이기 때문이다. `myBet` 통째로 `null` 이 되는 것은 비로그인과 안 건 경기뿐이고, 둘은 구분되지 않는다.

### 3-3. `fetchMyBet` — 행이 하나인 것은 스키마가 보장한다

`bets` 의 `@@unique([eventId, walletAddress])` 와 `users.walletAddress` 의 unique 가 겹쳐 **1인 1이벤트 1회**다. 그래서 응답이 배열이 아니라 객체 하나다.

상태 기준은 목록의 `myBetPlaced` 와 같은 `[QUEUED, CONFIRMED]` 다. **거절(`REJECTED`)은 뺀다** — 그 행은 다시 걸 때 제자리에서 재활용되므로(S15P21A503-315) 걸지 않은 것과 같은 상태다. `베팅 완료` 로 칠하면 걸 수 있는 경기를 못 걸게 막는다.

**비로그인이면 쿼리를 아예 던지지 않는다.** 답이 `null` 로 정해져 있어 물어볼 것이 없다.

### 3-4. `betting-events.controller.ts` — 두 줄

```diff
  getEvent(
+   @MaybeCurrentUser() user: AuthenticatedUser | null,
    @Param() params: BettingEventIdParamDto,
  ): Promise<BettingEventDetailDto> {
-   return this.bettingEventsService.getEvent(params.id);
+   return this.bettingEventsService.getEvent(params.id, user);
  }
```

**인증 모드는 건드리지 않았다.** 클래스 단위 `@OptionalAuth()` 는 554 가 이미 깔아 두었고 `@Public()` 은 없다 — 554 가 *"메서드에 `@Public()` 을 남겼다가 -570 에서 다시 지우는 왕복이 된다"* 며 한 번에 바꿔 둔 그 전제가 여기서 회수됐다. 상태 코드 표는 바뀌지 않는다.

Swagger 에는 세 가지를 적었다 — **추정값이라는 것**, **비로그인 동작**, **접수 구간의 `oddsBp` 불일치**.

---

## 4. 검증 결과

### 4-1. 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm depcruise` | ✅ `no dependency violations found (332 modules, 1388 dependencies)` |
| `pnpm typecheck` | ✅ shared · contracts · be · fe 전부 |
| `pnpm lint` | ✅ (prettier 2건 지적 → 고치고 재실행) |
| `pnpm test` | ✅ shared 69 · contracts 196 · be 단위 1247 · be e2e 812 (29 skip · 6 todo) |

**`develop` 을 머지한 뒤의 수치다.** 작업 중간에 한 번 돌렸으나 그 뒤 `develop`(`bbed928`)을 fast-forward 로 당겼고, 그 머지가 `be/src/indexer/handlers/settle.ts` 를 건드려 합쳐진 상태에서 다시 돌렸다. 작업 중에는 `npx tsc --noEmit` 과 개별 스펙만 썼다.

### 4-2. 완료 기준 대조

| 티켓의 완료 기준 | 결과 | 어디서 보나 |
|---|---|---|
| `myBet` 이 실린다. 비로그인·안 건 경기는 `null` | ✅ | 단위 2건 · e2e 2건 |
| 확정 베팅에서 내 금액이 이중 계산되지 않는다 | ✅ | `확정 베팅은 내 금액을 더하지 않는다` — 7125 를 단언하고 6650 이 **아님**도 단언 |
| 접수는 금액을 더한 가정, 확정 전후 값이 같다 | ✅ | `접수 때 낸 값과 확정된 뒤의 값이 같다` |
| `CLOSED` 이벤트에서도 값이 나온다 | ✅ | `마감된(CLOSED) 이벤트에서도 값이 나온다` |
| 체인 조회가 실패해도 200 이고 이 칸만 `null` | ✅ | `체인 조회가 실패해도 금액은 남고 예상 수령액만 null 이다` |
| Swagger 에 추정값·비로그인·`oddsBp` 불일치 | ✅ | 컨트롤러 `@ApiOperation` + `MyBetDto` |

### 4-3. 새로 넣은 테스트

**단위 11건** (`betting-events.service.spec.ts`) — 비로그인 `null` + 쿼리 안 던짐 / 안 건 경기 `null` / 상태 필터가 `[QUEUED, CONFIRMED]` / 확정 이중계산 없음 / 접수 가정 / 접수↔확정 연속성 / `CLOSED` / 체인 실패 / 체인이 모르는 확정 / 취소 이벤트 / 정산 이벤트의 접수 / **체인 왕복이 안 늘어남**

**e2e 5건** (`betting-event-detail.e2e-spec.ts`) — 토큰 없으면 `null` / 안 건 경기 `null` / 확정 + 예상 수령액 / 접수 가정 / 거절만 있으면 `null`

e2e 가 따로 보는 것은 목이 보여 주지 못하는 둘이다 — **전역 가드가 실제로 토큰을 읽어 조회자를 넘기는가**, **상태 필터가 진짜 스키마에서 도는가**.

### 4-4. 수동 검증 — 실제 서버에 붙여서

로컬 백엔드(`CHAIN_ADAPTER=mock`)에 접수(`QUEUED`) 베팅 한 건을 DB 에 임시로 넣고 HTTP 로 직접 확인했다. **넣은 행은 확인 후 삭제했고 `.env` 도 `rpc` 로 되돌렸다.**

`GET /api/v1/betting-events/{id}`

| 케이스 | 응답 | |
|---|---|---|
| 접수 + 로그인 (event 21, `CLOSED`, 풀 0) | `optionIndex=0 amount=5000 estimatedPayout=4750` | ✅ |
| 접수 + **비로그인** (같은 이벤트) | `myBet: null` | ✅ |
| 확정 + 로그인 (event 18, `SETTLED`) | `amount=10000 estimatedPayout=null` | ✅ §7-3 표대로 |
| 안 건 경기 (event 20) | `myBet: null` | ✅ |

`4750` 검산 — 풀이 비어 있어 내 5000 만 들어간 판이 된다.

```
newTotal = 0 + 5000 = 5000    newOption = 0 + 5000 = 5000
rake     = 5000 − floor(5000 × 95 ÷ 100) = 250
payout   = 5000 × 4750 ÷ 5000 = 4750
```

**`CLOSED` 이벤트에서 나온 값이라는 점이 중요하다** — `bets/quotes` 였다면 409 로 거절됐을 자리다. event 18 이 `null` 인 것도 정상이다(정산된 이벤트 + mock 은 풀을 모른다). 그때도 `amount` 는 DB 값이라 그대로 나왔다.

`GET /api/v1/betting-events` (S15P21A503-554 회귀 확인)

```
로그인    id=21:True  id=18:True  나머지 False
비로그인  전부 null
깨진 토큰 HTTP 401
```

id=21 이 `True` 인 것이 두 기준의 차이를 보여준다 — 접수 베팅이라 풀에는 안 잡히는데(`totalPool=0`) 참여 여부에는 잡힌다.

### 4-5. 실행하지 못한 검증

- **실제 체인에 붙인 확정(`CONFIRMED`) 갈래를 보지 못했다.** 위 수동 검증은 `CHAIN_ADAPTER=mock` 이라 확정 베팅이 §3-2 표의 둘째 줄에 걸린다. 체인이 답하는 `netPool ÷ optionPool` 로 숫자가 나오는 것은 **단위·e2e 스펙으로만** 확인됐다. 실물로 보려면 `pnpm chain:node` + `chain:deploy:local` 이 필요하고, 체인을 새로 띄우면 기존 `chainEventId` 가 무효가 되어 DB 재구성이 따라온다
- **브라우저에서 눈으로 확인한 것이 없다** — 이 칸을 읽는 화면이 아직 없다 (§6-1)

---

## 5. 하지 않은 것

- `bets/quotes` 를 고치지 않았다 — 한 API 에 "걸기 전" 과 "건 뒤" 두 뜻을 넣지 않는다
- **목록 응답에 넣지 않았다** — 페이지 20건에 체인 조회를 늘리는 일이다
- **개인 API(`users/{userId}/claims`)에도 넣지 않았다** — FE 와 합의했다. 이유 셋은 계획서 §7-4 에 있다 (목록은 위와 같은 비용 · 단건은 `CONFIRMED` 만 받아 접수 갈래가 도달 불가 · 단건은 "확정 폴링용" 이라 뜻이 다르다)
- `BASIS_POINT_SCALE` 중복 선언을 정리하지 않았다 — 이제 합칠 수 있게 됐지만 남의 모듈을 고치는 일이라 범위 밖이다
- FE 화면을 건드리지 않았다

---

## 6. 남은 위험

### 6-1. 🔴 이 칸을 읽는 FE 티켓이 없다

**`myBet` 은 지금 아무도 읽지 않는다.** 확인해 보니 **바로 앞 티켓의 `myBetPlaced`(S15P21A503-554)도 마찬가지**다 — `fe/` 전수 검색 0건이고, 소비자로 알려졌던 [S15P21A503-528](https://ssafy.atlassian.net/browse/S15P21A503-528) 의 완료 기준에 그 필드가 없다(카드 줄 정리 + 남은 시간 뱃지가 전부).

즉 **BE 에 안 읽히는 개인 칸이 둘 쌓였다.** FE 티켓은 둘을 **묶어서** 만드는 것이 맞다 — 같은 사람의 같은 관심사이고 같은 화면 짝(목록 카드 + 상세)이라 따로 하면 카드 컴포넌트를 두 번 건드린다.

그 FE 티켓이 놓치면 안 되는 것 하나 — **개인 필드는 인증 분기 안에서만 렌더한다.** `AuthProvider` 가 401 을 받으면 `dropSession()` 을 거는데, 그때 `PublicEventDetail` 의 `state.event` 에는 직전 `myBet` 이 남아 있다. `OddsPanel`(세 분기 전부 렌더)에 그리면 **로그아웃된 화면에 개인 숫자가 남는다.**

> 로그인 직후 재조회는 걱정하지 않아도 된다. 상세의 로그인 경로가 `<Link to={ROUTE_PATHS.login}>` 라우트 이동이라 돌아올 때 컴포넌트가 다시 마운트된다.

### 6-1-1. 🔴 베팅 이벤트에 `anonymousFallback` 이 빠져 있다 — 554 가 만든 사각지대

수동 검증 중에 발견했다. **이 티켓의 변경 때문은 아니지만 같은 라우트의 문제**라 여기 남긴다.

[S15P21A503-561](https://ssafy.atlassian.net/browse/S15P21A503-561) 이 *"만료 토큰으로 401 을 받으면 토큰을 떼고 한 번 더 조회한다"* 를 FE 에 넣었는데, **응모(raffle) API 3곳에만 켜져 있다.** `fe/` 전수 검색에서 `anonymousFallback` 은 `client.ts` 의 정의와 `raffleEventsApi.ts` 3곳이 전부다.

시각을 보면 이유가 드러난다.

```
13:51  554 커밋   betting-events 를 @Public() → @OptionalAuth()
14:30  554 머지
14:41  561 커밋   FE 익명 재시도 — 응모 3곳만
14:43  561 머지
```

561 의 결과 문서 §0 은 아직 `betting-events.controller.ts` 를 `@Public()` 으로 인용하며 *"베팅 이벤트 목록은 멀쩡했다"* 고 적고, §4-4 는 *"그런 경로가 응모 셋뿐이라 확인할 것이 없었다"* 고 한다. **554 가 머지되기 전에 딴 브랜치에서 작업했기 때문이고, 누가 빠뜨린 것이 아니라 두 티켓이 11분 차이로 엇갈렸다.**

결과적으로 지금 `develop` 은 만료 토큰으로 베팅 목록·상세를 열면 **561 이전의 응모와 같은 증상**(오류 화면)이 된다. 고치는 것은 `publicBettingEventsApi.ts` 의 GET 2곳에 `anonymousFallback: true` 를 켜는 **두 줄**이고, 561 결과 문서 §0·§4-4 정정이 함께 필요하다.

성격이 **버그 수정**이라 §6-1 의 기능 티켓과 나누는 편이 맞다.

### 6-2. `estimatedPayout` 은 확정값이 아니다

뒤에 들어오는 남의 베팅이 풀을 다시 바꾼다. 실제 지급액은 **마감 시점 풀**로 정해진다. 이 값이 답하는 것은 *"지금 이 판이 그대로 굳는다면"* 이고, DTO 설명에 그렇게 적었다. 화면이 확정 표기와 섞어 쓰면 안 된다(S15P21A503-346 이 세운 구분).

### 6-3. 접수 구간에는 같은 응답의 `oddsBp` 와 어긋난다

`options[].oddsBp` 에는 아직 체인에 없는 내 돈이 반영돼 있지 않아, 사용자가 `amount × oddsBp ÷ 10000` 을 손으로 곱해 보면 **이 값보다 후한 숫자**가 나온다. **온체인 확정이 되면 둘이 일치한다.** DTO 설명에 적었다.

### 6-4. 로컬 mock 에서는 대부분 `null` 이다

`CHAIN_ADAPTER=mock` 은 §3-2 표의 둘째 줄에 걸린다(체인은 0 인데 DB 에 확정 베팅이 있다). 의도된 방어지만, **로컬에서 화면을 확인하려는 사람이 "구현이 안 됐다" 로 오해할 수 있다.** 실제 체인(`pnpm chain:node`)에서 봐야 한다.

### 6-5. ✅ 티켓 설명을 갱신했다 (2026-09-14)

§3-2 에서 확인한 대로, 확정 베팅에 DB `totalPool` + `overpromisesAgainstChain` 대조를 쓰라는 줄은 불필요했다. 구현은 체인 `netPool` 을 그대로 쓴다. **티켓 본문의 §산식·§방어를 이 결과대로 고쳤고, 무엇이 왜 바뀌었는지 정정 이력을 본문 머리에 남겼다.** 남은 위험이 아니라 처리된 항목이다.

### 6-6. 곁다리 — 보고만 하는 것

[`be/src/modules/claims/claims.service.ts:255`](../../../be/src/modules/claims/claims.service.ts) 주석이 *"범위는 내 `CONFIRMED` 베팅 전부다"* 인데, 바로 아래 코드는 세 상태를 다 준다. S15P21A503-205 가 상태 필터를 연 뒤 주석만 안 고쳐진 것으로 보인다. **이 티켓 범위 밖이라 고치지 않았다.**
