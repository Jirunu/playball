# [S15P21A503-570] 이벤트 상세에 미정산 베팅의 예상 수령액 추가 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-570](https://ssafy.atlassian.net/browse/S15P21A503-570) `[BE] 이벤트 상세에 미정산 베팅의 예상 수령액 추가` |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.` |
| 브랜치 | `feature/S15P21A503-570-my-bet-estimated-payout` (develop 기준) |
| 담당 | 조은진 (BE) |
| 선행 | [S15P21A503-554](https://ssafy.atlassian.net/browse/S15P21A503-554) — **머지 완료**(`cc7e72e`). 컨트롤러는 이미 클래스 단위 `@OptionalAuth()` 다 |
| 관련 | [S15P21A503-319](https://ssafy.atlassian.net/browse/S15P21A503-319) (`payout-quote.ts` 산식 원본) · [S15P21A503-346](https://ssafy.atlassian.net/browse/S15P21A503-346) (FE 가 이 자리를 숫자 없이 메운 티켓) |

**완료 기준** (티켓 원문)

- 상세 응답에 `myBet` 이 실린다. 비로그인과 안 건 경기는 `null`
- 확정 베팅에서 내 금액이 이중 계산되지 않는다 — 1건으로 손계산과 대조한다
- 접수 베팅은 금액을 더한 가정으로 나오고, 확정 전후 값이 같다
- 마감된(`CLOSED`) 이벤트에서도 값이 나온다 (`bets/quotes` 와 다른 점이다)
- 체인 조회가 실패해도 상세가 200 이고 이 칸만 `null` 이다
- Swagger 에 추정값이라는 것 · 비로그인 동작 · 접수 구간의 `oddsBp` 불일치를 적었다

---

## 1. 왜 이 작업이 필요한가

*"내 베팅이 지금 얼마짜리인지"* 를 **건 뒤 · 정산 전**에 답하는 경로가 없다.

| 시점 | 있는 것 |
|---|---|
| 걸기 전 | `GET /bets/quotes` (S15P21A503-319) |
| **건 뒤 · 정산 전** | **없다** |
| 정산 후 | `me/claims` 의 `payoutAmount` (S15P21A503-408) |

`bets/quotes` 로 대신할 수 없다 — 입력 금액을 풀에 **더하는** 전제라 이미 확정된 내 금액을 넣으면 두 번 세어지고, `OPEN` 이 아니면 409 로 견적 자체를 거절한다. `me/claims` 도 아니다 — 정산 근거 넷이 정산 전에는 전부 `null` 이다.

FE 는 이 자리를 **숫자를 안 띄우는 것**으로 메워 두었다(S15P21A503-346, 완료). 이 티켓이 그 숫자를 만든다.

---

## 2. 현재 상태

### 2-1. 상세 조회가 이미 하는 일

`BettingEventsService.getEvent(rawId)` — [`be/src/modules/betting-events/betting-events.service.ts:535`](../../../be/src/modules/betting-events/betting-events.service.ts)

```
① bettingEvent.findUnique         이벤트 + 선택지 + kboGame
② bet.groupBy(optionIndex)        CONFIRMED 합 → 선택지별 pool · totalPool
③ fetchOdds([row])                getLatestBlockNumber → 선택지마다 previewOdds
④ DTO 조립
```

**조회자를 받지 않는다.** 컨트롤러도 `getEvent(params.id)` 만 넘긴다 — `@MaybeCurrentUser()` 는 목록에만 붙어 있다.

### 2-2. 🔴 `fetchOdds` 가 체인의 두 숫자를 버린다

`previewOdds` 는 `{ available, netPool, optionPool }` 셋을 돌려주는데, `fetchOdds` 는 그 자리에서 `toOddsBp()` 로 **문자열 하나로 눌러** 담는다.

```ts
interface OddsSnapshot {
  blockNumber: string | null;
  byOption: ReadonlyMap<string, string>;   // ← 기준점 정수 문자열만 남는다
}
```

`ChainPort` 의 `PreviewOdds` 주석이 *"나눗셈을 조회 계층에서 끝내면 표시용 내림이 섞여 원래 분수를 되살릴 수 없다"* 고 적어 둔 바로 그 손실이 여기서 일어난다. 예상 수령액은 그 분수가 필요하다.

### 2-3. 🔴 산식이 `bets` 모듈 안에 갇혀 있다

`quotePayout` · `overpromisesAgainstChain` 은 [`be/src/modules/bets/payout-quote.ts`](../../../be/src/modules/bets/payout-quote.ts) 에 있고, `betting-events` 가 그것을 import 하면 **`pnpm depcruise` 의 `no-cross-module-import` 가 error 로 막는다** ([`be/.dependency-cruiser.cjs:4`](../../../be/.dependency-cruiser.cjs)).

```
from: ^src/modules/([^/]+)/   →   to: ^src/modules/(?!$1)[^/]+/     severity: error
```

`payout-quote.ts` 자신이 주석으로 이 벽을 이미 언급한다 — `BASIS_POINT_SCALE` 을 `betting-events` 에서 가져오지 못해 다시 선언했고, *"상수를 공용 자리로 옮기는 것은 이 티켓의 범위 밖"* 이라고 적어 두었다. **이 티켓이 그 자리를 만나는 지점이다.** → §7-1

### 2-4. 컨트랙트가 쓰는 산식 (확인함)

`contracts/contracts/PredictionMarket.sol`

```solidity
// previewOdds
uint256 net = total - _rake(total, pool);
return (true, net, pool);

// claimFor
uint256 payout = (staked * (totalPool - _rake(totalPool, winnerPool))) / winnerPool;
```

**두 줄을 합치면 `payout = staked × netPool ÷ optionPool` 이다.** 즉 `previewOdds` 가 돌려주는 두 숫자만으로 확정 베팅의 수령액이 나온다 — 서버가 수수료를 다시 계산할 필요가 없다. → §7-2

---

## 3. 무엇을 할 것인가

### 3-1. 응답 — 칸 셋을 묶은 `myBet` 하나

```
myBet: {
  optionIndex: number,            // 어느 쪽에 걸었나
  amount: string,                 // 내가 건 포인트. DB 값이라 항상 있다
  estimatedPayout: string | null, // 그 선택지가 이기면 받을 포인트
} | null                          // 비로그인 · 안 건 경기
```

- `oddsBp` · `oddsBlockNumber` 를 **안에 복제하지 않는다.** 같은 응답의 `options[].oddsBp` 와 최상위 `oddsBlockNumber` 가 정본이다.
- `amount` 와 `estimatedPayout` 을 한 칸으로 묶지 않는다 — 금액은 항상 있고 수령액은 `null` 일 수 있다.
- "걸었다" 의 기준은 목록의 `myBetPlaced` 와 같은 `PLACED_BET_STATUSES = [QUEUED, CONFIRMED]` 다. 거절(`REJECTED`)은 제자리 재활용 대상이라(S15P21A503-315) 뺀다.
- `bets` 의 `@@unique([eventId, walletAddress])` 로 **한 사람의 행은 이벤트당 최대 하나**다. 배열이 아니라 객체 하나인 근거다.

### 3-2. 산식 — 내 베팅 상태에 따라 갈린다

| 내 베팅 | 근거 | 식 |
|---|---|---|
| **확정(`CONFIRMED`)** | 이미 온체인 풀에 들어 있다 | `amount × netPool ÷ optionPool` — **더하지 않는다** |
| **접수(`QUEUED`)** | 아직 체인에 없다 | `quotePayout(totalPool, optionPool, amount)` — 두 풀에 내 금액을 더한다 |

접수 구간 값이 **확정 후와 같다**는 것이 이 갈래를 쓰는 이유다.
`amount × (total+amount−rake) ÷ (option+amount)` 가 확정 뒤의 `amount × (total′−rake) ÷ option′` 과 같다.

정밀도 두 가지를 지킨다 — 둘 다 `payout-quote.ts` 에 이미 있다.

1. **곱셈 먼저, 나눗셈은 마지막 한 번.** `amount × oddsBp ÷ 10000` 은 내림이 두 번 들어가 체인 정산액과 어긋난다
2. **`rake` 는 뺄셈으로만 만든다.** `total × 5 ÷ 100` 은 배당분과 수수료의 합이 `total` 보다 작아지는 조합을 만들고, 그 차액은 어느 장부에도 없는 돈이 된다

### 3-3. 방어 — `bets/quotes` 가 쓰는 것을 그대로

| 조건 | 결과 |
|---|---|
| 체인 조회 자체가 실패 (`oddsBlockNumber === null`) | `estimatedPayout: null`, **상세는 200** |
| 온체인 번호가 아닌 이벤트 (시드 데이터) | `null` |
| `overpromisesAgainstChain(totalPool, netPool)` 이 참 | `null` + `logger.error` |
| `available === false` 인데 DB 에 그 선택지 확정 베팅이 있다 | `null` + `logger.warn` (로컬 `CHAIN_ADAPTER=mock` 이 여기 걸린다) |
| 이벤트가 `SETTLED` · `CANCELLED` 인데 내 베팅이 `QUEUED` | `null` — §7-3 |

`amount` · `optionIndex` 는 DB 값이라 **위 어느 경우에도 나온다.** `myBet` 통째로 `null` 이 되는 것은 비로그인과 안 건 경기뿐이다.

### 3-4. 파일별 변경

```
packages/shared/
├── src/payout-quote.ts                ← 이동 (be/src/modules/bets/ 에서). 내용 그대로
├── src/payout-quote.spec.ts           ← 이동. 내용 그대로
├── src/index.ts                       ← quotePayout · overpromisesAgainstChain 공개
└── README.md                          ← "들어 있는 것" 표에 한 줄

be/src/modules/bets/
├── bets.service.ts                    ← import 경로만 `@app/shared` 로
├── payout-quote.ts                    ← 삭제 (이동)
└── payout-quote.spec.ts               ← 삭제 (이동)

be/src/modules/betting-events/
├── betting-events.controller.ts       ← getEvent 에 @MaybeCurrentUser() 주입 + Swagger
├── betting-events.service.ts          ← OddsSnapshot 이 PreviewOdds 를 그대로 보관
│                                         getEvent(rawId, user) · fetchMyBet · buildMyBet
├── betting-events.service.spec.ts     ← getEvent 호출부 + 새 케이스
└── dto/betting-event-detail.response.dto.ts   ← MyBetDto + myBet 칸

be/test/
└── betting-event-detail.e2e-spec.ts   ← myBet 케이스
```

**체인 왕복을 늘리지 않는다.** `getEvent` 는 이미 선택지마다 `previewOdds` 를 부르므로, `OddsSnapshot.byOption` 이 문자열 대신 `PreviewOdds` 를 들고 있으면 내 선택지 값이 거기 있다. `toOddsBp` 는 DTO 를 조립하는 자리로 내려간다 — 목록(`toItem`)도 같은 한 줄이 바뀐다.

**DB 왕복도 한 번만 는다.** 선택지별 확정 합(`groupBy`)은 이미 돌고 있고, 내 베팅 한 행을 읽는 `findFirst` 하나가 더해진다. 비로그인이면 그것도 던지지 않는다 (`fetchMyBets` 와 같은 규칙).

### 3-5. 인증 모드는 건드리지 않는다

컨트롤러는 이미 클래스 단위 `@OptionalAuth()` 이고 `@Public()` 은 없다 (S15P21A503-554 가 끝냈다). 이 티켓은 `@MaybeCurrentUser()` 로 조회자를 **받기만** 한다. 상태 코드 표는 바뀌지 않는다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 비로그인 · 안 건 경기 | `myBet === null` (단위 + e2e) |
| 2 | 확정 베팅 1건 | 체인 `netPool=28500` · `optionPool=20000`, `amount=5000` → **`7125`**. 손계산과 대조 |
| 3 | 이중 계산 없음 | 같은 입력을 `quotePayout` 에 넣으면 `6650` 이다 — 그 값이 **아님**을 단언 |
| 4 | 접수 베팅 | 금액을 더한 가정으로 나온다 (`quotePayout` 과 일치) |
| 5 | 접수 ↔ 확정 연속성 | 같은 판에서 ④ 의 값과, 확정된 뒤 §3-2 확정 산식의 값이 **같다** |
| 6 | `CLOSED` 이벤트 | 값이 나온다 (`bets/quotes` 가 409 를 내는 자리) |
| 7 | 체인 조회 실패 | `getLatestBlockNumber` 가 던져도 **200**, `amount` 는 있고 `estimatedPayout === null` |
| 8 | 체인 0 · DB 확정 있음 | `null` + `logger.warn` |
| 9 | 공용 패키지 이동 | `pnpm --filter @app/shared test` 가 옮긴 스펙 그대로 통과 |
| 10 | 모듈 경계 | `pnpm depcruise` 통과 (cross-module import 없음) |
| 11 | 회귀 | `pnpm lint` · `pnpm typecheck` · `pnpm test` — **MR 직전 각 1회** |

---

## 5. 하지 않을 것

- `bets/quotes` 를 고치지 않는다. 한 API 에 "걸기 전" 과 "건 뒤" 두 뜻을 넣지 않는다
- **목록 응답에 넣지 않는다.** 페이지 20건에 체인 조회를 늘리는 일이다. 목록은 `myBetPlaced`(불리언) 그대로
- `oddsBp` · `oddsBlockNumber` 를 `myBet` 안에 복제하지 않는다
- 인증 모드를 건드리지 않는다 (`@OptionalAuth()` 유지, `@Public()` 은 이미 없다)
- **FE 화면은 범위가 아니다.** 응답 칸만 만든다 — FE 는 S15P21A503-346 상태 그대로다
- `BASIS_POINT_SCALE` 중복 선언 정리는 하지 않는다. §7-1 로 파일이 옮겨 가면 할 수 있게 되지만 이 티켓의 요청이 아니다
- 관리자 상세·목록은 손대지 않는다

---

## 6. 남은 위험

- **`estimatedPayout` 은 확정값이 아니다.** 뒤에 들어오는 남의 베팅이 풀을 바꾼다. 실제 지급액은 마감 시점 풀로 정해진다 — DTO 설명에 적는다
- **접수 구간에는 같은 응답의 `options[].oddsBp` 와 어긋난다.** 그 배당률에는 내 돈이 반영돼 있지 않아 손으로 곱하면 다른 숫자가 나온다. 확정되면 일치한다 — DTO 설명에 적는다
- **로컬 `CHAIN_ADAPTER=mock` 에서는 대부분 `null` 이다.** §3-3 넷째 줄에 걸린다. 화면 확인은 실제 로컬 체인(`pnpm chain:node`)에서 해야 한다

---

## 7. 갈림길 — 2026-09-14 확정

> 아래 셋 모두 **권장안으로 확정**했다(담당자 위임). 근거는 각 절에 그대로 둔다.

### 7-1. ✅ `payout-quote.ts` 를 `@app/shared` 로 옮긴다 (A 안)

§2-3 의 벽 때문에 **셋 중 하나를 골라야 한다.**

| 안 | 내용 | 대가 |
|---|---|---|
| **A (권장)** | `packages/shared/src/payout-quote.ts` 로 이동. 양쪽이 `@app/shared` 에서 import | 티켓 범위가 `bets` 모듈과 공용 패키지까지 넓어진다 (import 한 줄 + index 공개 + README 한 줄) |
| B | `be/src/payout/` 을 새로 만든다 (`be/src/balance/` 처럼) | **새 층이 생긴다.** 지금 필요한 것은 파일 하나다 |
| C | `betting-events` 안에 산식을 복제한다 | 컨트랙트 `_rake` 를 재현한 코드의 **정본이 둘**이 된다. 티켓이 명시적으로 금지한다 |

**A 를 권한다.** `@app/shared` README 의 기준이 *"한쪽만 바꿨을 때 조용히 틀어지는 값인가"* 이고, 이 산식은 컨트랙트 `_rake` · `claimFor` 와 **글자 그대로 같아야** 한다 — `metadata-hash.ts` 가 들어간 것과 같은 이유다. `be/src/common/` 은 README 가 *"도메인 지식이 들어오면 안 되는 자리"* 라고 못 박아 두었으니 제외된다.

(추가만 하므로 기존 코드가 깨지지는 않는다. `be` 의 `test` 스크립트가 이미 `@app/shared build` 를 먼저 돌린다 — S15P21A503-519.)

### 7-2. ✅ 확정 베팅은 체인 `netPool` 을 그대로 쓴다 (가 안)

티켓 본문은 *"`totalPool` 은 DB 확정 합계에서 읽는다"* + `overpromisesAgainstChain` 대조를 지시한다. 그런데 §2-4 에서 확인한 대로 **컨트랙트가 `netPool` 을 이미 돌려준다.**

| 안 | 확정 베팅의 식 | 성질 |
|---|---|---|
| **가 (권장)** | `amount × preview.netPool ÷ preview.optionPool` | 분자·분모가 **둘 다 체인 값**이다. 서버가 수수료를 계산하지 않으므로 체인보다 후해질 수 없다 — `overpromises` 대조가 구조적으로 불필요하다 |
| 나 (티켓 원문) | `netPool = totalPool(DB) − rake(totalPool)` 로 다시 만든 뒤 나눈다 | 인덱서가 밀린 구간에서 DB 가 체인보다 작아 **실제보다 작은 값**이 나온다. 그래서 `overpromises` 대조가 필요해진다 |

**가 를 권한다.** 같은 응답의 `options[].oddsBp` 가 이미 `netPool × 10000 ÷ optionPool` 이므로, **사용자가 손으로 곱해 본 값과 정확히 일치**한다는 이점이 덤으로 따라온다 (나 안에서는 어긋날 수 있다).

⚠️ **접수(`QUEUED`) 갈래는 어느 쪽을 골라도 DB `totalPool` + `quotePayout` + `overpromises` 가 그대로 필요하다** — 내 금액을 더한 새 판의 `rake` 는 체인이 답해 주지 않고, 내림 때문에 `netPool` 에서 `totalPool` 을 역산할 수도 없다. 즉 **§7-1 의 이동은 어느 쪽을 고르든 필요하다.**

티켓 본문과 다른 선택이므로 **티켓 설명의 해당 줄도 함께 고친다.**

### 7-3. ✅ 정산·취소된 이벤트의 `myBet` — 아래 표대로 간다

티켓 제목은 *"미정산 베팅"* 이지만 완료 기준에 `SETTLED` · `CANCELLED` 언급이 없다. 동작은 아래로 정한다.

| 이벤트 상태 | 내 베팅 | `estimatedPayout` |
|---|---|---|
| `OPEN` · `CLOSED` | 확정 / 접수 | 값이 나온다 |
| `SETTLED` · 적중 선택지 | 확정 | **값이 나온다.** §2-4 대로 `claimFor` 와 같은 식이라 실제 수령액과 정확히 같다 |
| `SETTLED` · 미적중 | 확정 | `null` (컨트랙트가 `available: false`) |
| `SETTLED` · `CANCELLED` | **접수** | `null` — 그 베팅은 확정될 수 없는데 "금액을 더한 가정" 은 확정을 전제한다 |
| `CANCELLED` | 확정 | `null` (컨트랙트가 `available: false`. 환불은 원금이고 배당이 아니다) |

정산 후의 정본은 `me/claims` 다. 이 칸은 화면이 그것을 부르기 전까지의 보조값이다.

### 7-4. ✅ 개인 API(`users/{userId}/claims`)에는 넣지 않는다 — FE 와 합의 (2026-09-14)

**이벤트 상세에만 싣는다.** 개인 API 에도 같이 넣을지 검토했고 세 가지 이유로 뺐다.

1. **§5 가 배제한 비용이 그대로 재현된다.** `claims` 목록은 페이지네이션이고 줄마다 이벤트가 다르다 — 20줄이면 `previewOdds` 20회다. 이벤트 목록에서 뺀 이유가 여기서 사라지지 않는다
2. **단건 조회는 접수(`QUEUED`)를 못 받는다.** [`claims.service.ts:384`](../../../be/src/modules/claims/claims.service.ts) 가 `status !== CONFIRMED` 면 404 다. §3-2 의 접수 갈래가 그 경로에서는 도달 불가다
3. **단건은 뜻이 다르다.** Swagger 설명이 *"확정 폴링용"* 이다. 수렴해서 멈추는 값을 폴링하는 자리에 매번 흔들리는 추정값을 실으면 폴링 종료 판단이 흐려진다

내 베팅 목록에서 줄마다 금액을 보여주는 것은 **별도 티켓**이다. 그 티켓의 본론은 "체인 조회 N회를 감당할까, 배치 조회를 만들까" 가 된다.

### 7-5. ⚠️ 이 칸을 읽는 FE 티켓이 아직 없다

확인 결과 **`myBetPlaced`(S15P21A503-554)도 FE 가 읽지 않는다** — `fe/` 전수 검색 0건이고, 소비자로 알려졌던 [S15P21A503-528](https://ssafy.atlassian.net/browse/S15P21A503-528) 의 완료 기준에 그 필드가 없다(카드 줄 정리 + 남은 시간 뱃지가 전부).

즉 이 티켓이 끝나도 **화면은 바뀌지 않는다.** FE 티켓은 570 이 끝난 뒤 `myBetPlaced` 와 묶어서 만든다 — 같은 사람의 같은 관심사이고 같은 화면 짝이라 따로 하면 카드 컴포넌트를 두 번 건드린다.

그 FE 티켓에 넣어야 할 항목 하나: **개인 필드는 인증 분기 안에서만 렌더한다.** [`AuthProvider.tsx:79`](../../../fe/src/features/auth/components/AuthProvider.tsx) 가 401 을 받으면 `dropSession()` 을 거는데, 그때 `PublicEventDetail` 의 `state.event` 에는 직전 `myBet` 이 남아 있다. `OddsPanel`(세 분기 전부 렌더)에 그리면 로그아웃된 화면에 개인 숫자가 남는다.

> 로그인 직후 재조회는 걱정하지 않아도 된다. 상세의 로그인 경로가 `<Link to={ROUTE_PATHS.login}>` 라우트 이동이라 돌아올 때 컴포넌트가 다시 마운트된다.

---

## 8. 작업 순서

1. ~~계획서 승인~~ — §7 다섯 갈래 전부 확정 (2026-09-14)
2. `payout-quote.ts` · 스펙 이동 → `index.ts` 공개 → `bets.service.ts` import 수정 → `pnpm --filter @app/shared test`
3. `OddsSnapshot` 이 `PreviewOdds` 를 보관하도록 바꾸고 `toOddsBp` 를 조립 자리로 내린다 → 기존 스펙이 그대로 통과하는지 본다
4. `MyBetDto` + `myBet` 칸 → `fetchMyBet` · `buildMyBet` → 컨트롤러 배선
5. 단위 스펙 · e2e 스펙
6. `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` · `pnpm test` — **각 1회**
7. 결과 문서 → 커밋 계획 제시 → 허락 후 커밋
