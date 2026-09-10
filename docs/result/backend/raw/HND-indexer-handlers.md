# [S15P21A503-352] 인덱서 도메인 핸들러 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `HND-01~14` |
| **감사 대상** | `be/src/indexer/handlers/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

전수 감사를 마쳤다. 인덱서 도메인 핸들러 7개 + 레지스트리 + 스펙 + 통합 테스트를 읽고, ADR-0002/0005/0006/0008/0009 · 정책 -354/-355/-358/-315 · 스키마 · 컨트랙트 `PredictionMarket.sol`/`PointToken.sol` · `settlement.json` 과 대조했다.

---

# A. 발견 사항

## [HND-01] 🔴 RLY-02 시나리오는 예약 모델에서도 **여전히 샌다** — 게다가 이제는 고칠 코드 경로 자체가 없다

**위치** `be/src/indexer/handlers/bet.ts:135-141`, `bet.ts:180` · `be/src/balance/ledger.ts:427-457`(계약) · `be/src/relayer/relayer.service.ts:284-328`

**질문에 대한 판정: 구조적으로 막히지 않는다. 예전과 같은 금액이 새고, 사용자 손실이 하나 더 늘었다.**

**시나리오**
1. 접수 — `reserveForBet` 이 `users.hardReserved += amount`, `bets.reservedHard = amount`. **`hardBalance` 는 안 움직인다.**
2. 릴레이어 전송이 전송 실패로 분류돼 배치 `FAILED` + 베팅이 대기열 복귀(RLY-02).
3. `deadline − 10초` 창에서 `expireStaleBets` 가 `REJECTED` + `releaseReservation` → `hardReserved −= amount`, **`bets.reservedHard = 0`**.
4. 원래 tx 가 `deadline` 안에 채굴 → 컨트랙트가 받아들여 `BetPlaced` 방출(컨트랙트 ②는 `block.timestamp > deadline` 만 본다, `PredictionMarket.sol:731`). `transferFrom` 으로 **토큰이 실제로 나간다**.
5. 인덱서:

```ts
// bet.ts:135
if (bet.status !== QUEUED) {
  logger.warn(`대기 상태가 아닌 건에 확정 로그가 와서 건너뜀 — …`);
  return;          // ← consumeReservation 에 도달하지 않는다
}
```

**핵심**: 예약 해제가 멱등이라는 성질은 **해제 쪽만** 지켜 준다. 차감은 `consumeReservation` 하나뿐인데 그 함수는 `bets.reservedHard` 를 읽는다.

```sql
-- ledger.ts:435
SET "hardBalance" = u."hardBalance" - b."reservedHard", …
```

3단계가 이미 `reservedHard = 0` 으로 만들었으므로 **가사 이 게이트를 열어 확정시켜도 `0` 을 뺀다.** 즉 이 베팅의 `hardBalance` 를 줄일 수 있는 코드 경로가 저장소에 **존재하지 않는다.** 옛 모델은 "환불 + 체인 예치" 로 샜고, 새 모델은 "차감 누락" 으로 같은 금액이 샌다 — 이름만 바뀌었다.

**새로 생긴 2차 피해 (옛 모델에는 없던 것)**
- DB 행이 `REJECTED` 라 `settle.ts:98` 의 `status: CONFIRMED` 필터에서 빠진다 → `payoutAmount` 가 `null` 로 남고 마일리지도 없다.
- `claims.service.ts:429` 이 `if (bet === null || bet.status !== CONFIRMED) throw notFound();` 라 **사용자가 우리 API 로 배당을 수령할 수 없다.** 온체인에는 참가 기록과 예치금이 있는데 접근 경로가 막힌다.
- 반대편에서 `claim.ts:99` 의 `updateMany` 는 상태를 안 보므로(→ HND-07), 릴레이어가 직접 `claimFor` 를 부르면 `REJECTED` 행에 `claimedAt` 이 찍히고 `hardBalance` 가 는다.

**영향 범위** 사용자 1인당 `amount` 만큼 `hardBalance > balanceOf(지갑)` (정책 I7 위반). 그 유령 Hard 로 다음 인출을 시도하면 온체인 revert, 다음 베팅은 `INSUFFICIENT_BALANCE` 거절. 창은 `RELAYER_EXPIRY_MARGIN_SECONDS`(10초) + 실제 채굴 지연.

**수정 방향**
- `be/src/indexer/handlers/bet.ts` — `REJECTED` 행에 `BetPlaced` 가 오면 건너뛰지 말고 **차감 전용 경로**로 보낸다. 예약이 이미 풀렸으므로 "예약 소비" 가 아니라 "예약 없는 확정 차감" 이라는 별개 연산이 필요하다.
- `be/src/balance/ledger.ts` — `consumeReservation` 이 `reservedHard = 0` 일 때 아무것도 안 하는 것이 정답인 경우와, 로그가 말한 `amount` 를 그대로 빼야 하는 경우를 구분할 함수(가칭 `debitConfirmedWithoutReservation(tx, userId, amount)`)가 필요하다. **원장 담당자와의 계약 변경이라 단독으로 고칠 수 없다.**
- 근본 완화는 릴레이어 쪽(RLY-02) — 전송 실패를 종류별로 나눠 "갔는지 모름" 을 대기열 복귀 대상에서 빼는 것.

**확인 수준** 파일로 확인 (`bet.ts:135-141`, `ledger.ts:434-441`, `relayer.service.ts:305-320`, `PredictionMarket.sol:697-772`, `claims.service.ts:429`). 실행 재현은 하지 않음.

---

## [HND-02] 🟠 `bet.spec.ts` 가 HND-01 을 정답으로 고정하고, 그 근거 주석은 폐기된 모델을 인용한다

**위치** `be/src/indexer/handlers/bet.spec.ts:275-285`

```ts
describe('🔴 위험한 경로 — 쓰면 포인트가 생겨난다', () => {
  it('이미 거절된 건에 확정 로그가 오면 쓰지 않는다', async () => {
    const m = setUp([betRow({ status: REJECTED })]);
    await handleBetPlaced(m.tx, placedEvent());
    // 잔액은 이미 복구됐다. 여기서 확정하면 복구와 온체인 차감이 동시에 성립한다
    // (ADR-0006 §결과 3).
    expect(m.betUpdate).not.toHaveBeenCalled();
```

**문제** *"잔액은 이미 복구됐다"* 는 접수가 차감하던 옛 모델의 문장이다. ADR-0009 이후 **복구는 일어나지 않는다** — 잠금만 풀렸고 잔액은 처음부터 안 움직였다. 그러므로 *"확정하면 복구와 차감이 동시에 성립한다"* 는 위험은 이제 존재하지 않고, 반대로 **건너뛰는 것이 차감 누락**이다. 기대값이 결함을 잠그고 있다.

같은 계열의 낡은 문구:
- `be/test/bet-confirm-reject.integration-spec.ts:285` — `it('잔액이 그대로다 — 접수 때 이미 깎였다')`. 단언 자체는 새 모델에서도 참이지만 이유가 틀렸다(같은 파일 311행이 진짜 이유를 본다).
- `contracts/contracts/PredictionMarket.sol:729-733` — *"릴레이어가 이미 만료 처리해 잔액을 복구한 건에 온체인 차감이 겹쳐 포인트가 새로 생겨납니다"*.

**수정 방향** HND-01 의 결론이 정해진 뒤 `bet.spec.ts` 의 이 케이스와 주석을 함께 갱신. 지금 주석만 고치면 잘못된 기대가 그대로 남는다.

**확인 수준** 파일로 확인.

---

## [HND-03] 🟠 -315 재활용으로 사라진 옛 논스의 로그 — **엉뚱한 행에 쓰지는 않지만** 흔적 없이 사라진다

**위치** `be/src/indexer/handlers/bet.ts:45-70` · `be/src/modules/bets/bets.service.ts:562-608` · `be/prisma/schema.prisma:390-400`

**질문에 대한 판정: 못 찾고 건너뛴다. 엉뚱한 행에 쓰지 않는다.**

```ts
// bet.ts:50
const rows = await tx.bet.findMany({ where: { walletAddress, nonce }, take: 2, … });
const [first] = rows;
if (first === undefined) return 'none';
```

재활용(`insertOrRecycleBet`)이 `nonce` 를 새 값으로 덮으므로 옛 논스 행은 존재하지 않고, `@@unique([walletAddress, nonce])` 덕분에 다른 사용자의 행이 잡히지도 않는다. **`ambiguous` 로 오탐할 여지도 없다.** 이 부분은 안전하다.

**남는 문제 둘**
1. **금전적 결과는 HND-01 과 동일하다.** 옛 논스의 `BetPlaced` 가 채굴되면 체인은 예치를 받았는데 DB 는 `'접수 건을 찾을 수 없어 건너뜀'` 만 남긴다 — `consumeReservation` 은 물론 상태 전이조차 없다. HND-01 보다 **더 조용하다**(상태 불일치 경고조차 없다).
2. 그 뒤 재활용된 행(새 논스)이 전송되면 컨트랙트가 `ALREADY_PARTICIPATED`(reason 5, `PredictionMarket.sol:1306`)로 거절 → 그 행도 `REJECTED`. 결과적으로 **온체인에는 참가가 있고 DB 에는 참가가 없다.** 정산·마일리지·수령 모두에서 빠진다.

`bets.service.ts:597-605` 의 재활용 로그(`옛 논스=… → 새 논스=…`)가 유일한 되짚기 수단이라고 코드가 스스로 인정한다.

**수정 방향** HND-01 과 한 티켓으로 묶어야 한다. 최소 조치로 `bet.ts` 의 `'none'` 경고에 `eventId`·`amount` 를 실어 재활용 로그와 대조 가능하게 하는 것.

**확인 수준** 파일로 확인.

---

## [HND-04] 🟠 `claim.ts` 가 잔액 4칸을 **직접 쓴다** — ADR-0009 · 스키마 주석 · 정책 §3-4 의 명시적 위반

**위치** `be/src/indexer/handlers/claim.ts:142-145`

```ts
await tx.user.update({
  where: { id: user.id },
  data: { hardBalance: { increment: args.amount } },
});
```

**규약**
- `be/prisma/schema.prisma:89-91` — *"🔴 **이 네 칸을 직접 쓰는 코드는 `src/balance/ledger.ts` 하나뿐이어야 한다.** … depcruise 는 import 방향만 지키므로 컬럼 사용은 전수 검색으로 확인한다."*
- ADR-0009 §결과 — *"잔액 갱신 지점이 열한 곳으로 늘고 전부 공용 모듈을 경유해야 한다. 하나라도 직접 컬럼을 건드리면 불변식이 깨지고, 그 위반은 조용하다"*
- 정책 -354 §3-4 — 확인 방법이 *"`softBalance|hardBalance|softReserved|hardReserved` 전수 검색 결과가 **공용 모듈 + 마이그레이션 + 테스트뿐인가**"*. **지금 이 검색은 실패한다.**

전수 검색 결과(주석·문자열 제외, 실제 컬럼 접근):

| 파일:줄 | 연산 |
|---|---|
| `be/src/balance/ledger.ts` 전역 | 정본 |
| **`be/src/indexer/handlers/claim.ts:144`** | **`hardBalance: { increment }`** ← 유일한 위반 |

**정황** 정책 -354 §219 표는 `claim.ts:142` 를 *"`hard += amount` · 예약 재배정"* 으로 **적어 두었지만**, §7-1 함수 계약 표에는 그 일을 할 함수가 없다(`grantSoft`·`confirmToHard`·`clawbackSoft`·`reserveForBet`·`reserveForWithdraw`·`consumeReservation`·`releaseReservation`·`rebalanceReservations` 8개뿐). **계약에 구멍이 있어서 핸들러가 직접 쓴 것**이지 실수는 아니다. 다만 §3-4 의 자동 확인 장치가 지금 상태에서 무력하다.

**동작상 지금 당장 깨지는 것은 없다** — 증액은 예약과 무관하고, 바로 뒤 `rebalanceReservations`(claim.ts:149)도 부른다. 위험은 "다음 사람이 이 자리를 복사한다" 는 것과 "§3-4 grep 이 이제 신호를 못 준다" 는 것이다.

**수정 방향** `be/src/balance/ledger.ts` 에 `creditHard(tx, userId, amount)`(내부에서 `rebalanceReservations` 호출)를 추가하고 `claim.ts:142-149` 를 그 한 줄로 교체. 정책 §7-1 표에 행 추가. **원장 담당자와의 계약 변경이므로 협의 필요.**

**확인 수준** 파일로 확인 (grep 전수 실행).

---

## [HND-05] 🟠 `withdraw.ts` 가 확정 대상 행과 **다른 행**의 예약을 소비할 수 있다

**위치** `be/src/indexer/handlers/withdraw.ts:118-128`

```ts
const row = await tx.pointTransaction.findFirst({
  where: { userId: user.id, direction: WITHDRAW, nonce: args.nonce },
  select: { id: true, amount: true },
});                    // ← status 조건 없음, orderBy 없음
if (row !== null) {
  await consumeReservation(tx, 'WITHDRAW', row.id);
  warnOnAmountMismatch(user.id, row, args.amount);
}
```

**시나리오** `point_transactions` 에는 `(userId, nonce)` 유니크가 **없다**(`schema.prisma:407-470`). 그리고 `withdrawals.service.ts:475-514` 의 `deductAndInsert` 는 논스 중복을 검사하지 않고 그냥 `create` 한다 — 클라이언트가 같은 서명 페이로드를 두 번 POST 하면 같은 논스의 줄이 둘 생긴다(첫 건은 성사, 둘째는 온체인 `NonceAlreadyUsed` → `withdrawals.service.ts:621` 이 `FAILED` + `releaseReservation`).

`updateMany`(86행)는 `status: REQUESTED` 로 정확히 성사된 줄만 잡지만, 그 **뒤의 `findFirst` 는 상태를 안 본다.** PostgreSQL 은 `orderBy` 없는 `findFirst` 의 행 순서를 보장하지 않으므로 **`FAILED` 줄이 돌아올 수 있다.** 그 줄은 이미 `reservedHard = 0` 이라 `consumeReservation` 이 no-op → **방금 `COMPLETED` 로 넘긴 진짜 줄의 Hard 예약이 영원히 안 풀리고 `hardBalance` 도 안 준다.** 토큰은 이미 소각됐다.

부수적으로 `warnOnAmountMismatch` 도 엉뚱한 행의 금액과 비교한다.

**수정 방향** `be/src/indexer/handlers/withdraw.ts` — `updateMany` 를 `updateManyAndReturn` 으로 바꿔 방금 바꾼 행의 `id`·`amount` 를 그대로 받거나, 조회 조건에 방금 쓴 좌표를 쓴다(`findUnique({ chainId_txHash_logIndex: coordinates })` — `point_transactions` 에 그 유니크가 있다, `schema.prisma:465`).

**확인 수준** 파일로 확인 (`withdraw.ts:86-128`, `schema.prisma:407-470`, `withdrawals.service.ts:475-514`).

---

## [HND-06] 🟠 같은 논스의 `REQUESTED` 가 둘이면 `withdraw.ts` 가 P2002 를 던져 **인덱서가 영구 정지**한다

**위치** `be/src/indexer/handlers/withdraw.ts:86-105` · `be/src/indexer/indexer.service.ts:109-127`

```ts
const marked = await tx.pointTransaction.updateMany({
  where: { userId, direction: WITHDRAW, nonce: args.nonce, status: REQUESTED },
  data: { status: COMPLETED, chainId, txHash, logIndex, blockNumber },
});
```

`point_transactions` 에 `@@unique([chainId, txHash, logIndex])` 가 있다(`schema.prisma:465`). HND-05 의 중복 논스 두 줄이 **둘 다 아직 `REQUESTED` 인 순간**(두 번째 전송이 아직 revert 로 회수되기 전) 이 `updateMany` 는 2건에 같은 좌표를 쓰려다 P2002 를 던진다.

핸들러 예외는 틱 전체를 되감는다:

```ts
// indexer.service.ts:109
await this.prisma.$transaction(async (tx) => {
  for (const event of events) {
    const inserted = await this.insertIfAbsent(tx, event);
    if (!inserted) continue;
    const handler = HANDLERS[event.eventName];
    if (handler) await handler(tx, event);   // ← throw 하면 원장 적재·커서 전진까지 롤백
  }
  … 커서 upsert …
});
```

원장 적재도 커서 전진도 함께 롤백되므로 **같은 블록을 영원히 재시도한다.** 뒤따르는 모든 정상 로그가 막힌다. 다른 핸들러는 전부 "던지지 않고 건너뛴다" 규약을 지키는데(`bet.ts:99`, `claim.ts:91`, `settle.ts:49`, `event-created.ts:60`, `transfer.ts:36`, `withdraw.ts:77`) 이 경로만 규약 밖이다.

**수정 방향**
- 근본: `be/prisma/schema.prisma` 에 `@@unique([userId, direction, nonce])` (또는 인출 접수에서 중복 논스 거부) — **스키마·인출 모듈 담당 영역**.
- 핸들러 방어: `be/src/indexer/handlers/withdraw.ts` — HND-05 수정과 함께 "정확히 한 줄" 을 짚는 갱신으로 바꾸고, 2건 이상이면 `bet.ts` 의 `'ambiguous'` 처럼 경고 후 건너뛴다.

**확인 수준** 파일로 확인. 재현 실행은 하지 않음(중복 논스 동시 접수가 전제).

---

## [HND-07] 🟡 `claim.ts` 의 수령 표시가 `bets.status` 를 보지 않아 **살아 있는 베팅에 `claimedAt` 을 찍을 수 있다**

**위치** `be/src/indexer/handlers/claim.ts:99-111`

```ts
const marked = await tx.bet.updateMany({
  where: { eventId: eventRow.id, walletAddress: args.user, claimedAt: null },
  data: { claimedAt: new Date(), claimTxHash: event.txHash },
});
```

`@@unique([eventId, walletAddress])` 덕분에 대상은 항상 0 또는 1건이라 **중복 증액은 없다**(멱등 자물쇠 `claimedAt IS NULL` 은 올바르다). 문제는 그 1건이 **어떤 상태의 행이든 상관없다**는 것이다.

**깨지는 시나리오** HND-01/03 으로 온체인 참가가 성립한 사용자의 DB 행이 재활용돼 `QUEUED` 인 상태에서 `Claimed` 가 도착하면, 그 살아 있는 대기 베팅에 `claimedAt` 과 `claimTxHash` 가 찍힌다. 이후 그 베팅이 정상 확정·정산되어 **진짜 배당을 받아도 `claimedAt IS NULL` 이 아니라 잔액이 오르지 않는다.** 스키마의 상태 판정표(`schema.prisma:298-300`, *"양수+claimedAt=완료"*)와도 어긋난다.

**수정 방향** `be/src/indexer/handlers/claim.ts` — `where` 에 `status: CONFIRMED` 추가. 0건이 되면 지금의 경고 경로로 빠지므로 이상 상황이 드러난다.

**확인 수준** 파일로 확인. 도달 조건이 HND-01/03 에 의존하므로 단독으로는 발생하지 않음(추정).

---

## [HND-08] 🟡 `mileage.ts` 의 `'CONFIRMED'` 문자열 리터럴 — 여전히 남아 있다 (api_convention §6)

**위치** `be/src/indexer/handlers/mileage.ts:38-42`

```ts
const confirmedBets = await tx.bet.findMany({
  where: { eventId, status: 'CONFIRMED' },
```

**전 핸들러 grep 결과 — 인덱서에서 이 한 곳뿐이다.** 나머지는 전부 `@app/shared` 를 경유한다:

| 파일:줄 | 값 | 출처 |
|---|---|---|
| `bet.ts:15-17` | QUEUED/CONFIRMED/REJECTED | `BET_STATUSES[0..2]` ✅ |
| `settle.ts:15-17` | SETTLED/CANCELLED/CONFIRMED | `BETTING_EVENT_STATUSES`·`BET_STATUSES` ✅ |
| `transfer.ts:17-18` | CHARGE/PAID | `POINT_DIRECTIONS[0]`·`CHARGE_STATUSES[1]` ✅ |
| `withdraw.ts:16-18` | WITHDRAW/REQUESTED/COMPLETED | `POINT_DIRECTIONS[1]`·`WITHDRAW_STATUSES[0,2]` ✅ |
| **`mileage.ts:41`** | **`'CONFIRMED'`** | **리터럴** ❌ |
| `withdraw.ts:126` | `'WITHDRAW'` | `ReservationKind` 타입 리터럴 — 상태값이 아님, 정상 |

`statuses.ts:1-2` 가 *"`'CONFIRMD'` 같은 오타를 막는 곳은 이 파일뿐이다"* 라고 이 규칙의 이유를 적어 두었다. `settle.ts` 는 같은 값을 이미 `CONFIRMED` 상수로 갖고 있으므로 `mileage.ts` 도 같은 방식으로 맞추면 된다.

**수정 방향** `be/src/indexer/handlers/mileage.ts` — `import { BET_STATUSES } from '@app/shared'` + `const CONFIRMED = BET_STATUSES[1]`. 1줄 변경.

**확인 수준** 파일로 확인 (grep 전수).

---

## [HND-09] 🟡 금액이 어긋난 민팅은 **어느 복구도 집지 않는다** — `transfer.ts` 주석이 없는 경로를 가리킨다

**위치** `be/src/indexer/handlers/transfer.ts:132-135, 176-186` · `be/src/modules/point-transactions/point-transactions.service.ts:513-520`

```ts
// transfer.ts:176
if (byTxHash !== null) {
  if (byTxHash.amount !== args.value) {
    logger.warn(`민팅 금액이 충전 신청과 달라 연결하지 않음 — …`);
    return null;                     // ← 로그는 소비됐고 다시 오지 않는다
  }
```

주석(133-135행)은 *"그 판단은 충전 복구가 원장 상태로 처리한다"* 고 넘긴다. 그런데 복구 질의는 `txHash: null` 만 훑는다:

```ts
// point-transactions.service.ts:516
where: { direction: CHARGE, status: PAID, txHash: null, updatedAt: { lte: threshold } },
```

이 줄은 `txHash` 가 **채워져 있으므로** 복구 후보가 아니고, `logIndex` 는 `null` 이라 `MintFinalityService`(`mint-finality.service.ts:88-98`, `status: PAID, logIndex: { not: null }`) 도 집지 않는다. **`PAID` 로 영구 잔류**하며 체인의 토큰은 원장에 반영되지 않는다(I7 영구 위반). `softGranted` 가 있으면 Soft 도 회수되지 않는다.

전제(민팅액 ≠ 신청액)는 `adminTx.mint(wallet, row.amount)` 가 원장 금액을 그대로 쓰므로 정상 운영에서는 나오지 않는다 — 그래서 🟡 다. 다만 **코드가 존재하지 않는 복구 경로를 문서로 약속하고 있다.**

**수정 방향** 문서만 고치는 쪽(주석에 "복구 경로 없음 · 수동 개입" 명시)과 복구 질의를 넓히는 쪽(`point-transactions.service.ts` — 다른 파트) 중 택일. 핸들러 단독으로는 주석 정정이 최소 변경이다.

**확인 수준** 파일로 확인.

---

## [HND-10] 🟡 정책 §3-4 가 약속한 "Transfer 로그 기반 대사 경고" 가 구현되지 않았고, 스펙이 그 부재를 정답으로 고정한다

**위치** `be/src/indexer/handlers/transfer.ts:61` · `be/src/indexer/handlers/transfer.spec.ts:338-366`

정책 -354 §3-4 는 사용자 직접 컨트랙트 호출을 *"근본 차단은 불가"* 로 인정하면서 완화책을 적었다: **"인덱서가 `Transfer` 로그로 예상 밖의 잔액 변화를 감지하면 대사 경고를 남기고"**.

실제 코드는 사용자↔마켓 전송 분기에서 아무 일도 하지 않는다:

```ts
// transfer.ts:61
// 마켓 ↔ 사용자 간 정상 전송 트래픽은 개별 도메인 핸들러(BetPlaced, Claimed 등)에서 처리되므로 통과
```

**이중 반영은 없다 — 이 점은 올바르다.** 문제는 약속된 탐지 장치가 없다는 것이고, 스펙이 `it('경고를 남기지 않는다 — 이상 상황이 아니다')`(transfer.spec.ts:357)로 그 상태를 잠갔다. HND-01/03 의 유령 Hard 도 바로 이 대사가 잡아 줄 종류다.

**수정 방향** 별도 티켓. `transfer.ts` 의 else 분기에서 `from`/`to` 가 우리 사용자인데 짝이 되는 도메인 로그가 없는 경우를 표시해 두는 정도(핸들러 안에서 판정하려면 같은 tx 의 다른 로그를 봐야 해서 핸들러 계약을 넘는다 — 별도 대사 서비스가 맞다). **지금 고칠 것이 아니라 갭으로 기록.**

**확인 수준** 파일로 확인 (정책 문서 §3-4 vs 코드).

---

## [HND-11] 🔵 `settle.ts` 의 배당 기록이 N+1 이다

**위치** `be/src/indexer/handlers/settle.ts:118-124`, `190-195`

```ts
for (const bet of winnerBets) {
  const payoutAmount = (bet.amount * netPool) / winnerPool;
  await tx.bet.update({ where: { id: bet.id }, data: { payoutAmount } });
}
```

적중자가 많은 이벤트에서 UPDATE 가 건수만큼 나가고, **전부 인덱서 틱의 단일 트랜잭션 안**이다(`indexer.service.ts:109`, `timeout: 60초`). 취소 경로(190행)도 같다. 값이 행마다 다르므로 `updateMany` 로는 안 되고 `$executeRaw` 의 `VALUES` 조인이나 배치가 필요하다.

**당장 깨지지는 않는다** — 현재 규모에서 60초 타임아웃에 닿을 근거가 없다. 규모가 커지면 틱 전체가 되감기는 형태로 드러난다.

**수정 방향** 지금은 두는 쪽을 권한다(CLAUDE.md §2-2). 기록만.

**확인 수준** 파일로 확인.

---

## [HND-12] 🔵 `handleEventSettled` 가 이미 `SETTLED` 인 이벤트에 재실행되어 `settledAt` 을 갱신한다

**위치** `be/src/indexer/handlers/settle.ts:56-72`

`CANCELLED` 만 막고 `SETTLED` 는 통과시킨다(취소 핸들러는 대칭적으로 `SETTLED` 만 막는다, 165행). replay 시 `settledAt: new Date()` 가 **실제 정산 시각이 아니라 replay 시각**으로 덮인다. `cancelledAt` 도 같다(178행).

`payoutAmount` 는 같은 값으로 다시 계산되고 마일리지는 `UNIQUE(betId)` 로 걸러지므로 **금전적 영향은 없다.** 다만 `resetProjections`(`handlers/index.ts:52-69`)가 `bets` 를 비우지 않으므로 replay 는 반드시 이 경로를 지난다 — 즉 **항상 일어난다.**

**수정 방향** `be/src/indexer/handlers/settle.ts` — `settledAt`/`cancelledAt` 을 이미 값이 있으면 유지하도록 하거나, 이벤트 로그의 블록 타임스탬프를 쓴다. 후자는 `NormalizedChainEvent` 에 타임스탬프가 없어 인덱서 코어 변경이 필요하다(다른 에이전트 영역).

**확인 수준** 파일로 확인.

---

## [HND-13] 🔵 `HANDLERS` 레지스트리가 이벤트 **이름만** 보고 방출 주소를 보지 않는다

**위치** `be/src/indexer/handlers/index.ts:21-31` · `be/src/indexer/indexer.service.ts:115-116`

```ts
const handler = HANDLERS[event.eventName];
if (handler) await handler(tx, event);
```

`Transfer` 는 ERC-20 표준 이름이라 감시 주소가 늘면(다른 토큰·NFT) 그 민팅이 **포인트 충전 줄에 연결된다.** 현재 감시 대상은 `PredictionMarket` + `PointToken` 둘뿐이고 이름 충돌이 없어 실제로 깨지지 않는다. `NormalizedChainEvent.address` 는 이미 있으므로(`indexer.service.ts:191`) 필요해지면 키를 `주소:이름` 으로 바꾸면 된다.

**수정 방향** 지금은 두는 쪽을 권한다. 감시 주소 추가 시 재검토.

**확인 수준** 파일로 확인.

---

## [HND-14] 🔵 `resetProjections` 가 보존 이벤트의 선택지까지 무조건 비운다

**위치** `be/src/indexer/handlers/index.ts:55`

```ts
await tx.bettingOption.deleteMany({});   // 조건 없음
```

`bets`/`aiContents` 가 붙어 보존된 이벤트의 선택지도 함께 사라지고, 복구는 `EventCreated` 재실행에만 의존한다. 그런데 `handleEventCreated` 는 `pending_event_metadata` 줄이 없으면 **건너뛴다**(`event-created.ts:60-67`). 대기 줄은 결합 후에도 남기는 것이 규칙이라(ADR-0002 §제약, `schema.prisma:181-222`) 정상 운영에서는 문제가 없지만, 대기 줄이 유실됐거나 replay 범위 밖의 블록에서 생성된 이벤트는 **참여는 있는데 선택지가 0개인 행**으로 남는다. `keptEventIds` 는 그 상태를 구분해 주지 않는다.

ADR-0002 §제약(-263)이 정한 범위 자체는 코드와 일치한다 — 자식 먼저, `bets`/`aiContents` 없는 행만 삭제, 보존분 보고. **이 항목은 그 범위 안에서의 부작용이다.**

**수정 방향** `keptEventIds` 옆에 "선택지가 복구되지 않은 이벤트" 를 함께 보고하거나, `deleteMany` 를 삭제된 이벤트의 것으로 좁힌다. 후자가 최소 변경이다.

**확인 수준** 파일로 확인. 대기 줄 유실 전제라 정상 운영에서는 발생하지 않음(추정).

---

# B. 확인했으나 문제 없음

**정산 산식 — 컨트랙트와 비트 단위로 같다** ✅
`settle.ts:107,119` 의 `netPool = totalPool − rake` · `payout = (amount × netPool) / winnerPool` 이 `PredictionMarket.sol:897` 의 `(staked * (totalPool - _rake(totalPool, winnerPool))) / winnerPool` 과 정확히 같은 순서·같은 BigInt 내림이다. `_rake`(`sol:1345`)가 `winnerPool == 0 ? totalPool : totalPool - totalPool*95/100` 이고 그 값이 로그로 실려 오므로 인덱서가 재계산할 필요가 없다. `settlement.json` 6개 시나리오(나누어떨어짐 / dust 1 / 적중자 0 / 취소 / 독식 / 쏠림)를 `settle.spec.ts:168-487` 이 그대로 검증한다. `winnerPool === 0` 분기(75행)는 컨트랙트의 *"전원 미적중 줄에서 걸러진다"*(`sol:874`)와 같은 결론이고 0 나눗셈이 없다. 취소는 `payoutAmount = bet.amount`(193행) = 컨트랙트의 `staked`(`sol:858-864`). ✅

**`settle.ts:107` 의 `totalPool >= rake` 방어 분기** — 컨트랙트에서는 언더플로가 불가능하므로 도달하지 않는 죽은 가지지만, 로그 위조 방어로 남길 만하다. 지우라고 하지 않는다.

**정산 시점의 `QUEUED` 베팅 — 예약이 영원히 안 풀리는 경로는 없다** ✅
`settle.ts` 는 `QUEUED` 를 건드리지 않지만, `reservedSoft > 0` 인 베팅은 릴레이어가 집지 않아(`bets.reservedSoft` 스키마 주석) `batchId` 가 `null` 로 남고, `expireStaleBets`(`relayer.service.ts:284-300`, `status QUEUED AND batchId IS NULL AND deadline <= …`)가 `deadline` 에 반드시 거둔다 → `releaseReservation`. `batchId != null` 인 채 멈춘 베팅만 사각지대인데 그건 릴레이어 영역이다(→ C).

**멱등성 — replay 를 전 핸들러가 통과한다** ✅ (`resetProjections` 가 `bets`·`point_transactions`·`users` 를 비우지 않으므로 replay 는 항상 이미 갱신된 상태 위를 지난다)

| 핸들러 | 자물쇠 | 판정 |
|---|---|---|
| `event-created.ts:112,144` | `upsert` (`chainEventId`, `eventId_optionIndex`) | ✅ |
| `bet.ts:118-125` | `status === CONFIRMED` + 좌표 동일성 → 조용히 return (경고 없음, 정상 경로) | ✅ |
| `bet.ts:211` | `status === REJECTED` → 조용히 return | ✅ |
| `settle.ts` | `payoutAmount` 재계산이 같은 값, 마일리지는 `UNIQUE(betId)` | ✅ (`settledAt` 만 → HND-12) |
| `claim.ts:99` | `claimedAt: null` 조건부 `updateMany` + `count === 0` 조기 반환 | ✅ |
| `withdraw.ts:86` | `status: REQUESTED` 조건부 `updateMany` + `count === 0` 조기 반환 | ✅ |
| `transfer.ts:99` | 좌표 유니크 선조회 | ✅ |
| `mileage.ts:56-65` | 기존 `mileageGrant` 조회 후 차집합 | ✅ |

**`Claimed`/`Refunded` 증액이 Hard 인 것 — 맞다** ✅ 체인이 지갑으로 실제 전송한 토큰이므로(`sol:864`, `sol:910`) `hardBalance` 가 정답이다. Soft 를 거치면 인출 불가 토큰이 된다. 직후 `rebalanceReservations`(claim.ts:149)를 부르는 것도 정책 §7-1 트리거 표(*"가용 Hard 가 느는 모든 지점"*)와 일치한다. 컬럼을 직접 쓰는 방식만 문제다(→ HND-04).

**이벤트 `amount` ↔ DB `payoutAmount` 불일치 시 체인을 믿는다** ✅ `claim.ts:124,142` — 경고(`logger.error`)만 남기고 `args.amount` 로 반영. *"체인에서 이미 나간 돈이 잔액에 반영되지 않으므로"*(158-161행 주석)라는 판단이 맞다. `withdraw.ts:149-160` 도 같은 규약.

**`Transfer` 소각 분기를 비워 둔 것 — 맞다** ✅ `transfer.ts:46-59`. `withdrawFor` 한 번이 `Transfer(user→0x0)` 와 `Withdrawn(user, amount, nonce)` 를 함께 남기는데, 전자에는 요청 식별자가 없다. `Withdrawn` 의 `nonce` 로 원장 줄을 정확히 짚는 쪽이 옳고, 양쪽 처리 시의 이중 반영도 막힌다. `withdraw.spec.ts:231` 이 그것을 잠갔다.

**민팅을 즉시 확정하지 않는 것 — 맞다** ✅ `transfer.ts:117-121` 이 좌표만 채우고 `status` 를 `PAID` 로 남긴다. 잔액은 건드리지 않고 `MintFinalityService`(`mint-finality.service.ts:88-98`, `status: PAID AND logIndex IS NOT NULL`)가 이어받는다. 핸들러가 외부 네트워크 호출 금지라 최종 확정 판정을 할 수 없다는 근거가 정확하다. 매칭 키도 **`txHash` 우선 → 금액 FIFO 폴백**이고 양쪽 모두 `logIndex: null` 조건이 있어(164-201행) 앞선 민팅의 좌표를 뒤 로그가 덮는 오매칭이 막힌다. 폴백을 `txHash` 로 좁히지 않는 이유(140-149행)도 실제 시나리오에 근거한다.

**사용자↔마켓 전송을 무시하는 것 — 이중 반영 없음** ✅ `transfer.ts:61`. 예치는 `BetPlaced` 의 `consumeReservation`, 배당은 `Claimed` 의 증액이 각각 유일하게 처리한다.

**`(walletAddress, nonce)` 조회의 0건·2건 처리** ✅ `bet.ts:45-70` 이 `take: 2` 로 중복을 검출하고 `'ambiguous'` 는 **양쪽 다 건너뛴다**(첫 줄에 쓰지 않는다). `@@unique([walletAddress, nonce])`(schema.prisma:400)가 예방까지 걸어 두었다. `bet.spec.ts:344` 가 잠갔다.

**`failReason` 이 번호가 아니라 코드 문자열** ✅ `bet.ts:223,235`. `rejectReasonFromNumber`(`reject-reasons.ts:72`)가 모르는 번호에 `undefined` 를 돌려주고 핸들러가 `UNKNOWN_REASON_<n>` 으로 남긴다 — 던지지 않으므로 컨트랙트가 사유를 먼저 늘려도 인덱서가 안 멈춘다. 컨트랙트 `enum RejectReason`(`sol:152-161`)의 1~7 과 `REJECT_REASONS` 표가 값·순서까지 일치한다.

**`EventCreated` — 던지지 않는다** ✅ 대기 줄 없음(60행)·라벨 JSON 파싱 실패(70행)·해시 불일치(86행)·`optionCount` 불일치(96행) 전부 `logger.warn` + `return`. 해시 재계산이 `@app/shared` 의 `computeMetadataHash` 를 양쪽에서 쓰므로 바꿔치기 검출이 성립한다. `bettingEvent` 는 `metadataHash` 에 UNIQUE 가 없어(schema.prisma:234) 같은 메타의 이중 전송이 P2002 를 일으키지 않는다 — 인덱서 정지 경로가 아니다.

**주소 정규화** ✅ `args.ts:52-61` 의 `getAddress(value).toLowerCase()` 가 모든 주소 인자에 걸린다. `transfer.ts:15` 의 `ZERO_ADDRESS` 소문자 표기와 일치하고, DB 의 `walletAddress` 도 소문자 고정이다. `bet.spec.ts:206`·`transfer.spec.ts:153` 이 체크섬 입력을 잠갔다.

**논스 정규화** ✅ `args.ts:161` 의 `decimal(...).toString()` 과 접수 쪽 `BigInt(request.nonce).toString()`(`bets.service.ts:526`, `withdrawals.service.ts:492`)이 같은 정규형이다.

**핸들러가 전역 prisma 로 새지 않는다** ✅ 7개 파일 전부 `Prisma.TransactionClient` 만 받고 `PrismaService` 를 import 하지 않는다. 외부 네트워크 호출도 없다. `handler.type.ts:9-19` 의 불변식 3개를 전부 지킨다.

**레지스트리 완전성** ✅ `PredictionMarket` 의 8개 이벤트(`sol:198,210,228,237,247,251,256,261`)와 `PointToken` 의 `Transfer`(`PointToken.sol:85`) 전부 등록. `Approval` 만 미등록인데 프로젝션 대상이 아니다(원장에만 적재).

**마일리지** ✅ 10% 절사(`mileage.ts:73`, `amount × 10n / 100n`)·`UNIQUE(betId)` 멱등(56-65행)·같은 사용자 합산 1회 증액(94-102행)·적중자 0명에도 적립(`settle.ts:90`, -291)·취소에는 미적립(참여자가 원금을 돌려받아 소진이 없다). `REJECTED` 베팅에 적립되는 경로 없음(`status CONFIRMED` 필터). 재활용 베팅은 같은 `bet.id` 를 쓰지만 재활용 대상이 `REJECTED` 행뿐이라 이미 적립된 행(=`CONFIRMED`)은 재활용되지 않는다.

---

# C. 다른 영역에 넘길 의심점

1. **🔴 `consumeReservation('BET')` 이 Soft 를 처리하지 않는다** — 원장 담당
   `ledger.ts:434-441` 은 `hardBalance`/`hardReserved` 만 `reservedHard` 만큼 줄이고 `users.softReserved` 는 건드리지 않는데, 442행에서 `bets.reservedSoft = 0` 으로 덮는다. `reservedSoft > 0` 인 베팅이 확정되면 **`users.softReserved` 가 그 금액만큼 영구히 남는다**(불변식 I4 파손, 이후 그 사용자의 가용 베팅액이 영구 축소). 지금은 릴레이어가 `reservedSoft = 0` 인 건만 집어서 도달하지 않지만, HND-01/03 의 온체인 레이스나 사용자 직접 호출이 정확히 그 도달 경로다. **호출자가 인덱서 핸들러(`bet.ts:180`)라 여기 적는다.**

2. **🟠 `ledger.ts:297` 이 `bets.status`·`failReason` 을 쓴다** — 원장 담당
   `clawbackSoft` 가 `status: REJECTED, failReason: 'SOFT_CLAWBACK'` 을 직접 쓴다. 정책 §7-1 은 *"359 는 `releaseReservation` 만 부르고 `bets` 테이블 갱신 로직은 360 이 소유한다"* 고 경계를 그었는데 어긋난다. 또 `'SOFT_CLAWBACK'` 은 `REJECT_REASONS`(`reject-reasons.ts:13-39`)에 없는 코드라 FE 의 `REJECT_REASON_MESSAGES` 조회가 `undefined` 가 된다.

3. **🟠 릴레이어 RLY-02 의 근본 수정** — 릴레이어 담당
   HND-01/03 의 유일한 근본 차단은 "갔는지 모르는 전송" 을 대기열 복귀 대상에서 빼는 것이다. 핸들러 쪽 방어는 사후 수습일 뿐이다.

4. **🟡 `batchId != null` 로 멈춘 베팅은 만료 판정을 못 받는다** — 릴레이어 담당
   `expireStaleBets`(`relayer.service.ts:291`)가 `batchId: null` 만 훑는다. 배치가 `FAILED` 인데 `batchId` 리셋이 실패하면 그 베팅의 예약이 영원히 안 풀린다.

5. **🟡 `point_transactions` 에 `(userId, direction, nonce)` 유니크가 없다** — 스키마/인출 담당
   HND-05·HND-06 의 전제. `bets` 는 `@@unique([walletAddress, nonce])` 로 같은 문제를 이미 막았는데(그 주석이 *"인덱서의 유일한 조회 열쇠를 유일하게 유지한다"* 라고 이유까지 적었다) 인출 쪽만 빠져 있다.

6. **🟡 `confirmToHard` 가 로그 금액이 아니라 원장 금액을 쓴다** — 확정 담당
   `mint-finality.service.ts:229` 가 `confirmToHard(tx, row.userId, row.id, row.amount)` 인데 `ledger.ts:207` 의 `@param amount` 는 *"체인 로그가 말한 민팅액. 원장 줄의 `amount` 가 아니라 **실제 이동한 값**"* 이라고 적혀 있다. `transfer.ts` 가 금액 불일치를 연결에서 차단하므로(HND-09) 현재는 항상 같지만 계약 문서와 호출이 어긋난다.

7. **🔵 `point-transactions.service.ts:399` 의 낡은 주석** — 충전 담당
   *"그쪽은 `(userId, CHARGE, PAID, amount)` 로 짝을 찾지 해시로 찾지 않는다"* — `transfer.ts:164` 는 이제 `txHash` 를 **먼저** 본다. 동작은 여전히 맞다(해시 없는 줄은 FIFO 로 떨어진다).

8. **🔵 `NormalizedChainEvent` 에 블록 타임스탬프가 없다** — 인덱서 코어 담당
   HND-12 를 제대로 고치려면 필요하다.

---

# D. 부록 1 — 이벤트 → 핸들러 → 쓰는 테이블·컬럼 (레지스트리 전수)

`be/src/indexer/handlers/index.ts:21-31` 기준. 전부 호출자의 `tx` 만 사용.

| 이벤트 | 핸들러 | 조회 열쇠 | 쓰는 테이블 · 컬럼 | 잔액 접촉 | 건너뛰는 조건 |
|---|---|---|---|---|---|
| `EventCreated` | `event-created.ts:44` | `pending_event_metadata.metadataHash` | `betting_events` upsert(`chainEventId` 키): category·title·description·startsAt·metadataHash·minBet·maxBet·closesAt·status(create만)·createdBy(create만)·chainId·txHash·logIndex·blockNumber / `betting_options` upsert(`eventId_optionIndex`): label·좌표4 | 없음 | 대기 줄 없음 · labels 파싱 실패 · 해시 불일치 · optionCount 불일치 · args 파싱 실패 |
| `BetPlaced` | `bet.ts:93` | `bets(walletAddress, nonce)` | `bets`: status=`CONFIRMED`·chainId·txHash·logIndex·blockNumber / **`ledger.consumeReservation('BET')`** → `users.hardBalance −`·`users.hardReserved −`·`bets.reservedSoft=0`·`bets.reservedHard=0` | **Hard 차감 (경유 ✅)** | 0건·2건 · 이미 CONFIRMED(같은 좌표=조용히, 다른 좌표=경고) · `status !== QUEUED` **← HND-01** · eventId/optionIndex/amount 불일치 |
| `BetRejected` | `bet.ts:192` | `bets(walletAddress, nonce)` | `bets`: status=`REJECTED`·failReason / **`ledger.releaseReservation('BET')`** → `users.hardReserved −`·`users.softReserved −`·`bets.reserved*=0` + `rebalanceReservations` | 예약만 해제 (경유 ✅) | 0건·2건 · 이미 REJECTED · `status !== QUEUED` |
| `EventSettled` | `settle.ts:31` | `betting_events.chainEventId` | `betting_events`: status=`SETTLED`·winningOptionIndex·settledAt / `bets`(CONFIRMED만): payoutAmount / → `mileage.ts` | 없음 | 이벤트 없음 · 이미 CANCELLED (**이미 SETTLED 는 통과 → HND-12**) |
| `EventCancelled` | `settle.ts:140` | `betting_events.chainEventId` | `betting_events`: status=`CANCELLED`·cancelledAt / `bets`(CONFIRMED만): payoutAmount=amount | 없음 | 이벤트 없음 · 이미 SETTLED |
| (내부) | `mileage.ts:34` | `bets(eventId, status='CONFIRMED')` | `mileage_grants`: betId·userId·amount(createMany) / `users.mileageBalance +` | 마일리지(4칸 아님) | CONFIRMED 0건 · 이미 적립 · `grantAmount <= 0` |
| `Claimed` | `claim.ts:21` → `applyClaim` | `betting_events.chainEventId` + `bets(eventId, walletAddress, claimedAt IS NULL)` | `bets`: claimedAt·claimTxHash / **`users.hardBalance +` (직접 ❌ HND-04)** / `ledger.rebalanceReservations` | **Hard 증액 (직접)** | 이벤트 없음 · `count === 0` · user 없음(표시만 남김) |
| `Refunded` | `claim.ts:40` → `applyClaim` | 동일 | 동일 | 동일 | 동일 |
| `Withdrawn` | `withdraw.ts:59` | `users.walletAddress` + `point_transactions(userId, WITHDRAW, nonce, status=REQUESTED)` | `point_transactions`: status=`COMPLETED`·chainId·txHash·logIndex·blockNumber / **`ledger.consumeReservation('WITHDRAW')`** → `users.hardBalance −`·`users.hardReserved −`·`ptx.reservedHard=0` | **Hard 차감 (경유 ✅)** | user 없음 · `count === 0` (**2건이면 P2002 → HND-06**) |
| `Transfer` (`from=0x0`) | `transfer.ts:87` `linkMint` | 좌표 유니크 → `users.walletAddress` → `point_transactions` (txHash 우선 / 금액 FIFO 폴백, 둘 다 `logIndex IS NULL`) | `point_transactions`: chainId·txHash·logIndex·blockNumber **(`status` 는 `PAID` 유지)** | **없음 (의도적)** | 이미 연결 · user 없음 · 짝 없음 · 금액 불일치(**→ HND-09**) |
| `Transfer` (`to=0x0`) | `transfer.ts:46` | — | 없음 (`Withdrawn` 이 임자) | 없음 | 항상 |
| `Transfer` (기타) | `transfer.ts:61` | — | 없음 | 없음 | 항상 (**대사 경고 없음 → HND-10**) |
| `Approval` | 미등록 | — | `chain_events` 원장만 | — | — |

---

# E. 부록 2 — 잔액 6칸 · `bets.status` · `point_transactions.status` 를 쓰는 모든 코드 위치

## E-1. 잔액 6칸 (`softBalance`·`hardBalance`·`softReserved`·`hardReserved`·`bets.reserved*`·`ptx.reservedHard`)

주석·문자열 제외, 실제 컬럼 읽기/쓰기만.

| 파일:줄 | 조건 | 값 / 연산 | `ledger.ts` 경유 |
|---|---|---|---|
| `balance/ledger.ts:149-158` `grantSoft` | `softBalance+n <= softMax` AND `PAID 건수 < pendingMax` (한 문장) | `softBalance +=` · `ptx.softGranted = amount` | **정본** |
| `balance/ledger.ts:182-189` `diagnoseGrantFailure` | 실패 경로 | `softBalance` 읽기 | 정본 |
| `balance/ledger.ts:215-226` `confirmToHard` | `chargeId` 조인 | `softBalance −= softGranted` · `hardBalance += amount` · `softGranted = 0` | 정본 |
| `balance/ledger.ts:256~` `clawbackSoft` | `reservedSoft > 0` LIFO | `softBalance −= softGranted` · 베팅 통째 해제 | 정본 |
| `balance/ledger.ts:340~` `reserveForBet` | `hardReserved+x <= hardBalance` 등 (raw 한 문장) | `hardReserved +=` · `softReserved +=` · `bets.reserved* =` | 정본 |
| `balance/ledger.ts:392~` `reserveForWithdraw` | Hard 만 | `hardReserved +=` · `ptx.reservedHard =` | 정본 |
| `balance/ledger.ts:434-441` `consumeReservation('BET')` | `bets.id` 조인 | `hardBalance −= b.reservedHard` · `hardReserved −= b.reservedHard` | 정본 (**Soft 누락 → C-1**) |
| `balance/ledger.ts:442-445` | 동일 | `bets.reservedSoft=0` · `bets.reservedHard=0` | 정본 |
| `balance/ledger.ts:448-455` `consumeReservation('WITHDRAW')` | `ptx.id` 조인 | `hardBalance −= p.reservedHard` · `hardReserved −= p.reservedHard` · `ptx.reservedHard=0` | 정본 |
| `balance/ledger.ts:487-496` `releaseReservation('BET')` | `bets.id` 조인 | `hardReserved −= b.reservedHard` · `softReserved −= b.reservedSoft` · `bets.reserved*=0` | 정본 |
| `balance/ledger.ts:503-511` `releaseReservation('WITHDRAW')` | `ptx.id` 조인 | `hardReserved −= p.reservedHard` · `ptx.reservedHard=0` | 정본 |
| `balance/ledger.ts:555-598` `rebalanceReservations` | `QUEUED AND reservedSoft > 0`, `deadline asc` | `bets.reservedSoft −`/`reservedHard +` · `users.softReserved −`/`hardReserved +` | 정본 |
| `balance/ledger.ts:616-646` `BALANCE_SELECT`·`availableForBet`·`availableForWithdraw` | — | 읽기 파생 계산 | 정본 |
| **`indexer/handlers/claim.ts:142-145`** | `Claimed`/`Refunded` 반영 성공 시 | **`hardBalance: { increment: args.amount }`** | **❌ 직접 — HND-04** |
| `indexer/handlers/bet.ts:180` | `BetPlaced` 확정 | `consumeReservation(tx,'BET',betId)` | ✅ |
| `indexer/handlers/bet.ts:245` | `BetRejected` | `releaseReservation(tx,'BET',betId)` | ✅ |
| `indexer/handlers/claim.ts:149` | 증액 직후 | `rebalanceReservations(tx,userId)` | ✅ |
| `indexer/handlers/withdraw.ts:126` | `Withdrawn` 확정 | `consumeReservation(tx,'WITHDRAW',ptxId)` | ✅ (**대상 행 선택 결함 → HND-05**) |
| `indexer/mint-finality.service.ts:229` | `PAID→COMPLETED` 조건부 전이 성공 시 | `confirmToHard(tx,userId,chargeId,row.amount)` | ✅ (인자 출처 → C-6) |
| `modules/bets/bets.service.ts:464` | 접수 | `reserveForBet(tx,userId,betId,amount)` | ✅ |
| `modules/point-transactions/withdrawals.service.ts:505` | 인출 접수 | `reserveForWithdraw(tx,userId,ptxId,amount)` | ✅ |
| `modules/point-transactions/withdrawals.service.ts:629` | 전송 실패 복구 | `releaseReservation(tx,'WITHDRAW',id)` | ✅ |
| `relayer/relayer.service.ts:320` | `expireStaleBets` | `releaseReservation(tx,'BET',betId)` | ✅ |
| `common/errors/codes.ts:164` | — | 주석만 | — |

**§3-4 판정: 위반 1건 (`claim.ts:144`).**

## E-2. `bets.status`

| 파일:줄 | 조건 | 값 / 연산 | 소유 |
|---|---|---|---|
| `indexer/handlers/bet.ts:118,135` | 게이트 | 읽기 (`CONFIRMED`/`QUEUED` 판정) | 인덱서 |
| `indexer/handlers/bet.ts:166` | `QUEUED` 통과 시 | 쓰기 `CONFIRMED` | 인덱서 |
| `indexer/handlers/bet.ts:211,215` | 게이트 | 읽기 | 인덱서 |
| `indexer/handlers/bet.ts:234` | `QUEUED` 통과 시 | 쓰기 `REJECTED` + `failReason` | 인덱서 |
| `indexer/handlers/settle.ts:82,98,112,185` | 정산 대상 | 읽기 `CONFIRMED` 필터 | 인덱서 |
| **`indexer/handlers/mileage.ts:41`** | 적립 대상 | 읽기 **`'CONFIRMED'` 리터럴** | 인덱서 **HND-08** |
| **`indexer/handlers/claim.ts:100`** | 수령 표시 | **필터 없음 — 어떤 상태든 매칭** | 인덱서 **HND-07** |
| `balance/ledger.ts:287` `clawbackSoft` | `QUEUED AND reservedSoft>0` | 읽기 | 원장 |
| `balance/ledger.ts:297` | 회수 대상 | **쓰기 `REJECTED` + `'SOFT_CLAWBACK'`** | 원장 (**경계 위반 → C-2**) |
| `balance/ledger.ts:566` `rebalance` | `QUEUED AND reservedSoft>0` | 읽기 | 원장 |
| `modules/bets/bets.service.ts:266` | 오즈 집계 | 읽기 `CONFIRMED` | 접수 |
| `modules/bets/bets.service.ts:416,547` | 신규 접수 | 쓰기 `QUEUED` | 접수 |
| `modules/bets/bets.service.ts:564,568` | 재활용 | 조건 `REJECTED` → 쓰기 `QUEUED` (+`nonce`·`signature`·`reserved*=0`·`batchId=null` 덮기) | 접수 (-315) |
| `modules/claims/claims.service.ts:320,375,429` | 수령 자격 | 읽기 `CONFIRMED` 강제 | 수령 |
| `relayer/relayer.service.ts:158,269,291,401,459,561` | 대기열/만료 조회 | 읽기 `'QUEUED'` **(리터럴)** | 릴레이어 |
| `relayer/relayer.service.ts:305,309` | 만료 | 조건 `'QUEUED'` → 쓰기 `'REJECTED'` + `DEADLINE_EXPIRED` **(리터럴)** | 릴레이어 |

## E-3. `point_transactions.status`

| 파일:줄 | 조건 | 값 / 연산 | 소유 |
|---|---|---|---|
| `indexer/handlers/transfer.ts:168` | txHash 매칭 | 읽기 `PAID` (+ `logIndex: null`) | 인덱서 |
| `indexer/handlers/transfer.ts:195` | FIFO 폴백 | 읽기 `PAID` (+ `logIndex: null`) | 인덱서 |
| `indexer/handlers/transfer.ts:118-121` | 연결 | **`status` 를 안 쓴다** — `PAID` 유지 (의도) | 인덱서 |
| `indexer/handlers/withdraw.ts:91` | 멱등 자물쇠 | 조건 `REQUESTED` | 인덱서 |
| `indexer/handlers/withdraw.ts:97` | 확정 | 쓰기 `COMPLETED` (`BURNED` 건너뜀 — 모킹 지급) | 인덱서 |
| **`indexer/handlers/withdraw.ts:118-121`** | 예약 소비 대상 | **필터 없음** | 인덱서 **HND-05** |
| `indexer/mint-finality.service.ts:88` | 확정 후보 | 읽기 `PAID AND logIndex NOT NULL` | 확정 |
| `indexer/mint-finality.service.ts:223-224` | 멱등 자물쇠 | 조건 `PAID` → 쓰기 `COMPLETED` | 확정 |
| `balance/ledger.ts:154-157` | `grantSoft` 한도 | 읽기 `CHARGE AND PAID` 건수 | 원장 |
| `modules/point-transactions/point-transactions.service.ts:232,247` | 충전 접수 | 쓰기 `FAILED` / `PAID` | 충전 |
| `modules/point-transactions/point-transactions.service.ts:440,580` | 재민팅 실패 | 쓰기 `FAILED` (조건부) | 충전 |
| `modules/point-transactions/point-transactions.service.ts:516` | 복구 후보 | 읽기 `PAID AND txHash IS NULL` (**금액 불일치 고아 미포함 → HND-09**) | 충전 |
| `modules/point-transactions/withdrawals.service.ts:399,487` | 인출 접수 | 읽기/쓰기 `REQUESTED` | 인출 |
| `modules/point-transactions/withdrawals.service.ts:621` | 전송 실패 | 쓰기 `FAILED` | 인출 |

---

## 요약

- **🔴 1건** — HND-01: RLY-02 시나리오가 예약 모델에서도 그대로 샌다. 예약 해제의 멱등성은 해제 쪽만 지켜 주고, 차감을 수행할 코드 경로가 **존재하지 않는다**(`consumeReservation` 이 이미 0 이 된 `reservedHard` 를 읽으므로 게이트를 열어도 못 고친다). 원장 함수 계약 추가가 필요해 핸들러 단독으로 못 고친다.
- **🟠 5건** — 결함을 고정한 스펙(HND-02), 재활용 논스 로그의 조용한 소실(HND-03, 조회는 안전하나 결과는 동일), `claim.ts` 의 4칸 직접 쓰기(HND-04, ADR-0009 §3-4 grep 검사 실패), `withdraw.ts` 의 대상 행 오선택(HND-05)과 인덱서 영구 정지 경로(HND-06).
- **🟡 4건 / 🔵 4건**
- **정산 산식은 컨트랙트와 비트 단위로 일치**하고, **replay 멱등성은 7개 핸들러 전부 통과**하며, `Transfer` 의 민팅/소각/마켓전송 3분기 처리와 `Withdrawn` 이 소각을 소유하는 구조는 옳다.
- 검증 미실행: 지시대로 읽기 전용으로만 작업했다. `pnpm lint`·`typecheck`·`test` 를 돌리지 않았고, HND-01/05/06 의 재현 실행도 하지 않았다.
