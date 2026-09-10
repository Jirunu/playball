# [S15P21A503-352] 베팅 접수 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `BET-01~18` |
| **감사 대상** | `be/src/modules/bets/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

베팅 접수 모듈 감사를 마쳤다. 읽기만 했고 파일은 건드리지 않았다.

**먼저 알려야 할 것**: 작업 트리가 깨끗하지 않다. `be/test/bet-placement.e2e-spec.ts` · `bet-confirm-reject.integration-spec.ts` · `relayer.integration-spec.ts` 에 **커밋되지 않은 -360 테스트 추가분**(+429줄)과 `docs/plan/backend/S15P21A503-360-bet-reservation-coverage.md`(untracked)가 있다. 아래 감사는 **커밋된 `develop`(6b17096)** 기준이고, -360 작업분이 이미 닫고 있는 항목은 그렇게 표시했다.

---

# A. 발견 사항

### [BET-01] 릴레이어가 **읽은 스냅샷**으로 체인 요청을 만든다 — -315 가 깨뜨린 "행은 불변" 전제
**심각도 🟠** / 위치 `be/src/relayer/relayer.service.ts:457-485`, `:530-580` / 원인 `be/src/modules/bets/bets.service.ts:563-589`

**문제(시나리오)**
`buildAndSubmitBatch` 는 `findMany` 로 읽은 **메모리 사본**으로 체인 요청을 만들고, `batchId` 바인딩은 그 뒤에 조건부 `updateMany` 로 따로 한다. 둘 사이에 행이 바뀌면 **DB 가 말하는 것과 체인에 나가는 것이 달라진다.**

```
① findMany → bets = [ X(QUEUED, nonce N1, amount A, option 0) ]
② (틈) 인덱서가 X 를 REJECTED 로 (앞선 오판 배치의 로그) → 사용자가 곧바로 재참여
     → insertOrRecycleBet 이 X 를 제자리에서 QUEUED · nonce N2 · amount B 로 덮는다
③ txBatch.create + updateMany where {id:X, status:QUEUED, batchId:null}
     → 재활용된 X 가 조건에 **그대로 걸려** 새 배치에 묶인다
④ placeBetBatch 에 나가는 것은 ①의 스냅샷 = nonce N1, amount A, 옛 서명
```

**-315 이전에는 이 코드가 안전했다.** 접수 행은 INSERT 이후 `status`·`batchId` 말고는 바뀌지 않아서 스냅샷이 항상 사실이었다. 재활용이 `nonce`·`signature`·`amount`·`optionIndex`·`deadline` 을 제자리에서 갈아끼우면서 그 전제가 사라졌는데, 릴레이어 쪽은 그대로다.

**근거**
```ts
// relayer.service.ts:546  ← ①에서 읽은 bets 를 그대로 쓴다
const betIds = bets.map((b) => b.id);
const batch = await this.prisma.$transaction(async (tx) => { … tx.bet.updateMany({
  where: { id: { in: betIds }, status: 'QUEUED', batchId: null },   // :558-567
  data: { batchId: createdBatch.id } }); … });

const requests: PlaceBetParam[] = bets.map((b) => ({   // :572-580  ← 다시 읽지 않는다
  eventId: BigInt(b.event.chainEventId), bettor: b.walletAddress,
  optionIndex: b.optionIndex, amount: b.amount,
  nonce: b.nonce, deadline: b.deadline, signature: b.signature,
}));
```
```ts
// bets.service.ts:563-589  ← 같은 행의 값을 통째로 갈아끼운다
const [recycled] = await tx.bet.updateManyAndReturn({
  where: { id: existing.id, status: REJECTED },
  data: { optionIndex: …, amount, status: QUEUED, signature: …, nonce, deadline,
          failReason: null, reservedSoft: 0, reservedHard: 0, batchId: null, createdAt: new Date() },
});
```

**영향 범위**
- N1 이 체인에서 아직 미소비면 → **BetPlaced(N1) 성사.** 사용자 지갑에서 A 만큼 실제로 나간다. 인덱서 `findBet(wallet, N1)` 은 `'none'`(그 논스는 재활용으로 사라졌다) → *"접수 건을 찾을 수 없어 건너뜀"* 경고 한 줄. **DB `hardBalance` 는 줄지 않고, 그 베팅은 어느 행에도 기록되지 않는다.** 정산 때 사용자는 우리 API 로 수령할 수 없다.
- N1 이 이미 소비됐으면 → `NONCE_ALREADY_USED` 거절 로그 → `findBet` 'none' → 스킵. 그런데 X 는 ③에서 **배치에 묶였고** `expireStaleBets` 는 `batchId: null` 만 거두므로 **X 는 QUEUED 로 영원히 남고 예약도 영원히 안 풀린다.**
- 전제 조건: ② 의 "QUEUED → REJECTED → 재활용" 이 ①~③ 왕복 사이에 들어와야 한다. 창은 좁다. `clawbackSoft`(`ledger.ts:256`)는 아직 호출자가 없어 오늘의 유일한 경로는 인덱서의 늦은 `BetRejected` 다.

**수정 방향**
`be/src/relayer/relayer.service.ts` — `updateMany` 대신 `updateManyAndReturn` 으로 **실제로 바인딩된 행**을 돌려받고 그 결과로 `requests` 를 만든다. `bets` 스냅샷은 후보 목록으로만 쓴다. (베팅 모듈은 손댈 필요 없다.)

**확인 수준** 파일로 확인(코드 경로 전부 인용). 실행 재현은 하지 않음.

---

### [BET-02] 늦게 채굴된 옛 논스의 결과가 **-355 이후로는 "환불" 이 아니라 잔액 불일치**다 — -315 문서 §5 위험 1 이 낡았다
**심각도 🟠** / 위치 `docs/result/backend/S15P21A503-315-rejected-bet-retry.md:216-238`, `be/prisma/schema.prisma:386-389`, `be/src/indexer/handlers/bet.ts:45-70`

**문제(시나리오)**
`recoverStaleSubmittedBatches`(`relayer.service.ts:180-245`)가 `receipt === null` 을 "멤풀 유실" 로 오판 → `batchId` 비움 → `expireStaleBets` 가 `REJECTED` → 사용자 재참여로 **옛 논스 N1 이 DB 에서 풀린다** → 그 트랜잭션이 `deadline` **직전에** 채굴 → `BetPlaced(U, E, N1)` 성사.

-315 문서는 이 결말을 *"온체인엔 성사 · DB 엔 환불"* 로 적었다. **그 서술은 -355 이전 모델이다.** 지금은 환불이라는 동작 자체가 없고, 실제로 남는 상태는:

| | 체인 | DB |
|---|---|---|
| 토큰 | `balanceOf` 가 A 만큼 줄었다 | `hardBalance` 는 그대로 |
| 참가 | `_bets[E][U].amount = A` (참가함) | 그 베팅을 담은 행이 **없다** |
| 재활용 행 | 다음 배치에서 `ALREADY_PARTICIPATED` 거절 | `REJECTED` |

즉 **`hardBalance > balanceOf` 인 상태가 남는다** — `ledger.ts:50-62` 의 대사 표가 "재조직" 으로만 분류해 둔 방향이다. 그리고 사용자는 온체인에 실재하는 포지션을 우리 화면·수령 API 로 볼 수도 받을 수도 없다.

**근거**
```
// schema.prisma:386-389  ← 스키마가 이 사실을 인정하고 있다
// ⚠️ 거절 건 재활용(-315)은 이 쌍을 덮어써서 **옛 논스를 풀어 준다.** …
// 만료 거절은 논스를 소비하지 않으므로 … 풀린 값이 체인에서 이미 소비된 경우는
// 온체인 레이스에서만 생긴다.
```
```ts
// indexer/handlers/bet.ts:50-67  ← 되짚을 열쇠가 (walletAddress, nonce) 하나뿐이다
const rows = await tx.bet.findMany({ where: { walletAddress, nonce }, take: 2, … });
const [first] = rows;
if (first === undefined) return 'none';        // → logLookupFailure 경고만 남는다
```
컨트랙트 쪽은 정상이다 — `_checkBet` 의 `_bets[eventId][bettor].amount != 0`(`PredictionMarket.sol:1305`)이 **같은 사용자·같은 이벤트 두 건이 체인에 오르는 것을 확실히 막는다.** 깨지는 것은 DB 쪽 기록뿐이다.

**영향 범위** 갈래 B 의 창은 `RELAYER_EXPIRY_MARGIN_SECONDS`(기본 10초, `env.schema.ts:58`) 만큼. 로컬 하드햇은 즉시 채굴이라 구조적으로 발생하지 않고, Amoy/Sepolia 에서만 열린다.

**수정 방향** 코드 변경이 아니라 **문서와 경보**다.
- `docs/result/backend/S15P21A503-315-rejected-bet-retry.md` §5 위험 1 의 표를 -355 모델로 갱신(“DB 엔 환불” → “DB `hardBalance` 가 체인보다 큼 + 재활용 행은 `ALREADY_PARTICIPATED`”).
- `be/src/indexer/handlers/bet.ts` 의 `logLookupFailure` 는 지금 `warn` 이다. `BetPlaced` 의 `'none'` 은 **돈이 나간 뒤 기록을 못 찾은 것**이라 `BetRejected` 의 `'none'` 과 무게가 다르다 — 이벤트명으로 갈라 `error` 로 올리는 편이 대사(358) 때 잡힌다.

**확인 수준** 파일로 확인. 갈래 B 자체는 -315 문서 §7 이 "실행하지 못한 검증" 으로 이미 적어 둔 항목이고, 나는 **결과 서술이 -355 와 어긋난다**는 점만 새로 지적한다.

---

### [BET-03] `insertOrRecycleBet` 이 `ledger.ts` 밖에서 예약 칸을 쓴다 — 주석이 주장하는 "수렴" 은 행 한 줄뿐이다
**심각도 🟡** / 위치 `be/src/modules/bets/bets.service.ts:574-580`

**문제**
ADR-0009 는 잔액·예약 칸을 건드리는 코드를 `balance/ledger.ts` 하나로 못 박았고(`.dependency-cruiser.cjs:20-23` 이 *"컬럼 사용 자체는 import 가 아니라서 여기서 못 본다. 전수 검색으로 확인한다"* 고 적어 둔 자리다), 저장소 전체에서 그 규칙을 벗어나 예약 칸을 쓰는 곳은 **여기 한 곳뿐이다**(`be/src/modules/bets/**` 전수 grep: `softBalance|hardBalance|softReserved|hardReserved|$executeRaw` 0건, `bets.reservedSoft/Hard` 만 1건).

주석의 논리에 구멍이 있다.

**근거**
```ts
// bets.service.ts:574-580
// 🔴 예약 두 칸도 반드시 0 으로 덮는다 (S15P21A503-355).
//
// 거절 시 `releaseReservation` 이 0 으로 만들지만, 해제와 재활용이 경쟁하면
// 예약이 남은 행을 덮어쓸 수 있다. 여기서 명시적으로 0 을 쓰면 순서와 무관하게
// 수렴한다 — 아래 `reserveForBet` 이 곧바로 새 값을 채운다.
reservedSoft: 0,
reservedHard: 0,
```
수렴하는 것은 **`bets` 행뿐이다.** `users.softReserved`·`hardReserved` 집계는 이 문장이 건드리지 않는다. 행의 값이 0 이 아닌 채로 여기 들어오면 그 금액은 집계에 **영구히 남아** 사용자의 가용 베팅액을 그만큼 영영 깎는다(`releaseReservation` 은 행에서 뺄 값을 읽으므로 이후 어떤 해제도 0 을 뺀다).

**오늘은 도달 불가**다. `REJECTED` 로 가는 세 경로가 전부 같은 트랜잭션 안에서 해제까지 한다 — `indexer/handlers/bet.ts:231-245`, `relayer/relayer.service.ts:302-320`, `balance/ledger.ts:295-299`. 그리고 재활용의 조건부 UPDATE 는 행 락에서 그 트랜잭션의 커밋을 기다린다. **주석이 말하는 "경쟁" 은 실재하지 않는다.**

**영향 범위** 지금 손실 0. 위험은 앞으로 — 이 주석이 *"여기서 0 으로 덮으니 안전하다"* 를 근거로 남아 있으면, 해제 없이 `REJECTED` 로 보내는 새 경로(관리자 정정, 새 인덱서 핸들러)가 조용히 예약을 고아로 만든다.

**수정 방향** `be/src/modules/bets/bets.service.ts` — 두 줄을 지우고 (해제가 이미 보장하므로) `existing` select 에 `reservedSoft`·`reservedHard` 를 더해 **0 이 아니면 예외로 멈추게** 하거나, 주석을 *"집계는 따라오지 않는다 — 해제가 같은 트랜잭션에서 이미 0 으로 만든다는 전제 위에 있다"* 로 정정한다.

**확인 수준** 파일로 확인(REJECTED 쓰기 지점 전수 grep: 3곳, 전부 원자적 해제 동반).

---

### [BET-04] `expireStaleBets` 의 조건부 UPDATE 에 `deadline` 이 빠져 있다 — 갓 재활용된 베팅을 만료로 죽인다
**심각도 🟡** / 위치 `be/src/relayer/relayer.service.ts:289-312`

**문제(시나리오)**
`findMany` 로 만료 대상을 한꺼번에 뽑아 두고 루프에서 건별 트랜잭션을 돈다. 건별 가드는 `{id, status:QUEUED, batchId:null}` 뿐이고 **`deadline` 을 다시 보지 않는다.**

```
① findMany → staleBets = [ …, X(QUEUED, deadline 임박), … ]
② (루프 도중) 인덱서가 X 를 REJECTED 로 → 사용자가 재참여
     → 재활용으로 X 는 QUEUED · deadline 은 **한 시간 뒤**
③ 루프가 X 차례에 도달 → where {id:X, status:QUEUED, batchId:null} 이 그대로 맞는다
     → X 를 REJECTED('DEADLINE_EXPIRED') + 예약 해제
```
사용자는 201 을 받은 직후 베팅이 `DEADLINE_EXPIRED` 로 죽는 것을 본다. -315 이전에는 `deadline` 이 행 생성 후 바뀌지 않아 이 가드로 충분했다.

**근거**
```ts
// relayer.service.ts:289-295
const staleBets = await this.prisma.bet.findMany({
  where: { status: 'QUEUED', batchId: null, deadline: { lte: expiryThreshold } },
});
…
// relayer.service.ts:302-312  ← deadline 조건이 없다
const res = await tx.bet.updateMany({
  where: { id: bet.id, status: 'QUEUED', batchId: null },
  data: { status: 'REJECTED', failReason: 'DEADLINE_EXPIRED' },
});
```

**영향 범위** 금전 손실 없음(예약은 정상 해제된다). 사용자가 방금 접수한 베팅이 사라진다. `staleBets` 가 많을수록 루프가 길어져 창이 넓어진다.

**수정 방향** `be/src/relayer/relayer.service.ts` — `where` 에 `deadline: { lte: expiryThreshold }` 를 한 줄 추가한다. 같은 이유로 `drainClosedEventsBatches`·`planAndSubmitBatch` 도 BET-01 의 수정과 함께 봐야 한다.

**확인 수준** 파일로 확인.

---

### [BET-05] Swagger·모듈·서비스 헤더 문서가 -355/-315 이전 서술 그대로다
**심각도 🟡** / 위치 `be/src/modules/bets/bets.controller.ts:157-165`, `:184`, `bets.module.ts:16`, `bets.service.ts:3-4`, `dto/create-bet.response.dto.ts:79-80`

**문제**
Swagger 는 FE 와의 계약 문서다. 지금 세 군데가 틀린 말을 한다.

**근거**
```ts
// bets.controller.ts:158  — 차감하지 않는다. 예약한다.
'서명을 저장하고 대기열에 넣으면서 **포인트를 즉시 차감한다.** …'

// bets.controller.ts:164-165  — -315 가 정확히 이것을 뒤집었다.
'**한 경기에 한 번만 참여할 수 있다.** 거절된 뒤에도 같은 경기에는 다시 걸 수 없다 — '
'온체인 규칙보다 엄격하며, 재참여 허용은 후속 과제다.'

// bets.controller.ts:184  — 예약이므로 "차감" 이 아니다
'**어느 쪽이든 차감은 일어나지 않는다**'

// bets.module.ts:16   '… 서명을 저장하고 잔액을 깎아 대기열에 넣는다.'
// bets.service.ts:3   '… 서명된 요청을 받아 포인트를 선반영 차감하며 대기열에 넣는다.'
// create-bet.response.dto.ts:79-80  '차감 직후 포인트 잔액 … 거절되면 환불로 다시 늘어난다.'
```
`create-bet.response.dto.ts` 는 클래스 수준 주석(:15-16)에서는 *"예약이므로 총액은 그대로"* 로 제대로 적어 놓고, 필드 `@ApiProperty` 에서는 "차감/환불" 로 되돌아간다 — **화면에 실제로 뜨는 것은 필드 쪽이다.**

**영향 범위** FE 가 "거절되면 다시 못 건다" 를 믿고 재참여 UI 를 막고 있으면 -315 가 무효가 된다. 실제 코드는 정상.

**수정 방향** 위 여섯 자리 문구만. 코드 변경 없음.

**확인 수준** 파일로 확인.

---

### [BET-06] 락 순서 역전(ABBA) — 접수는 `bets → users`, 해제는 `users → bets`
**심각도 🟡** / 위치 `be/src/modules/bets/bets.service.ts:443-483` ↔ `be/src/balance/ledger.ts:488-518`

**근거**
```ts
// 접수: 먼저 bets 행을 잠그고(insertOrRecycleBet 의 UPDATE), 그 다음 users 를 잠근다
const bet = await this.insertOrRecycleBet(tx, …);            // bets 행 락
const reserved = await reserveForBet(tx, userId, bet.id, amount);
//   ledger.ts:346-354   SELECT … FROM "users" WHERE "id" = … FOR UPDATE   ← users 락
```
```ts
// 해제: 먼저 users 를 잠그고, 그 다음 bets 를 잠근다
await tx.$executeRaw`UPDATE "users" u SET … FROM "bets" b WHERE b."id" = … `;  // users 락
await tx.bet.update({ where: { id }, data: { reservedSoft: 0n, reservedHard: 0n } }); // bets 락
await rebalanceReservations(tx, userId);   // ledger.ts:578-597  bets 갱신 → users 갱신
```
같은 사용자의 접수 트랜잭션과 해제(인덱서 거절 / 릴레이어 만료 / 수령 재배정) 트랜잭션이 겹치면 PostgreSQL 이 교착을 감지해 한쪽을 `40P01` 로 중단시킨다. 접수 쪽이 지면 사용자에게 **500** 이 나간다(`AppException` 이 아니라 드라이버 예외라 `INTERNAL_ERROR` 로 뭉개진다).

**영향 범위** 낮은 확률(둘 다 짧은 트랜잭션, 한 사용자 범위). 발생하면 500 하나. 데이터는 안전하다(롤백).

**수정 방향** 이 모듈 밖의 판단이 필요하다 — `balance/ledger.ts` 의 `releaseReservation` 이 먼저 `SELECT … FROM "bets" WHERE id = ? FOR UPDATE` 로 순서를 맞추면 없어진다. 접수 쪽을 바꾸면 `reserveForBet` 이 `betId` 를 필요로 하는 구조와 부딪힌다.

**확인 수준** 파일로 확인(락 획득 순서를 SQL 로 확인). 실측 재현 없음.

---

### [BET-07] `assertDeadline` 상한이 `closesAt` 이라 `SIGNATURE_TTL_SECONDS` 가 강제되지 않는다
**심각도 🟡** / 위치 `be/src/modules/bets/bets.service.ts:55-67`, `:822-827`, `:844-864`

**문제**
`SIGNATURE_TTL_SECONDS = 600` 의 주석은 그 상수의 존재 이유를 *"만료가 멀수록 깎인 포인트가 오래 묶인다"* 로 적어 두었다. 그런데 그 보장은 **발급(`resolveDeadline`)에만** 있고 접수(`assertDeadline`)는 `closesAt` 까지 받는다. `POST /bets/intents` 는 상태를 남기지 않으므로(설계상 의도된 것) 클라이언트가 `deadline = closesAt` 으로 직접 서명해 보내면 그대로 통과한다.

**근거**
```ts
private resolveDeadline(closesAt: Date, now: Date): number {          // :822
  return Math.min(ttlSeconds, closesAtSeconds);                       // min(now+600, closesAt)
}
private assertDeadline(deadline: number, closesAt: Date, now: Date): void {   // :844
  const tooSoon = deadline <= nowSeconds + this.expiryMarginSeconds;
  if (tooSoon || deadline > closesAtSeconds) { … }                    // 상한이 closesAt 이다
}
```

**영향 범위** 자기 잔액만 오래 묶는다(경기 마감까지, 최대 며칠). 타 사용자 영향 없음 — `rebalanceReservations` 의 `deadline` 오름차순 정렬은 `where: { userId }` 로 사용자 안에서만 돈다(`ledger.ts:565-569`). 다만 **상수의 주석이 실제로는 없는 보장을 근거로 들고 있다.**

**수정 방향** 둘 중 하나. ① `bets.service.ts` — `assertDeadline` 의 상한을 `Math.min(closesAtSeconds, nowSeconds + SIGNATURE_TTL_SECONDS + 여유)` 로 바꾼다. ② 상수 주석을 *"발급 정책일 뿐 접수에서 강제되지 않는다"* 로 정정한다. **②를 권한다** — ①은 시계 오차·왕복 지연으로 정상 요청을 400 으로 떨어뜨릴 위험이 있고, 실제 피해가 자기 잔액뿐이다.

**확인 수준** 파일로 확인.

---

### [BET-08] 견적: `totalPool`(DB) < `optionPool`(체인) 조합에 가드가 없다 — 물리적으로 불가능한 배당률이 나갈 수 있다
**심각도 🟡** / 위치 `be/src/modules/bets/bets.service.ts:198-234`, `be/src/modules/bets/payout-quote.ts:71-87`, `:111-115`

**문제**
견적은 **선택지 풀은 체인**, **전체 풀은 DB `CONFIRMED` 합**에서 가져온다(설계상 의도). 인덱서가 뒤처지면 DB 전체 풀이 체인 선택지 풀보다 **작아질 수 있다.**

```
체인: total 30000, option0 20000    DB(인덱서 지연): total 10000
→ quotePayout(10000, 20000, 5000)
     newTotal 15000 / newOption 25000 → netPool 14250 → oddsBp 5700, payout 2850
```
`oddsBp = 5700` 은 어떤 판에서도 나올 수 없는 값이다 — 하한은 참가자가 나뿐일 때의 **9500** 이고, `payout-quote.response.dto.ts:70-71` 이 그렇게 문서화하고 있다.

`overpromisesAgainstChain` 은 **한 방향만** 본다.
```ts
// payout-quote.ts:115
return totalPool - rake(totalPool, totalPool) > chainNetPool;   // 후한 쪽만 잡는다
```
과소는 "인덱서 지연" 으로 설명되어 의도적으로 통과시킨다(`:104-105` 가 그 비대칭을 명시). 다만 **`newTotalPool < newOptionPool` 은 지연이 아니라 산식이 성립하지 않는 상태**라, 이 비대칭 정책과는 다른 범주다.

**영향 범위** 과소 방향이라 "지갑보다 큰 숫자를 약속" 하지는 않는다. 화면에 원금의 절반 같은 값이 떠서 사용자가 베팅을 포기한다. 인덱서가 몇 블록만 밀려도 재현된다.

**수정 방향** `be/src/modules/bets/bets.service.ts` — `quotePayout` 호출 직전에 `if (totalPool < optionPool) return unavailableQuote(echo)` 한 줄. 이미 있는 `pools.option !== 0n` 경고(`:209-219`)와 같은 성질의 정합성 검사다.

**확인 수준** 파일로 확인 + 산식 손계산. 실측 재현 없음.

---

### [BET-09] 견적 벡터 전수 순회가 없다 — `preview.json` 을 BE 테스트가 읽지 않는다
**심각도 🟡** / 위치 `be/src/modules/bets/payout-quote.spec.ts:10-40`, `packages/test-vectors/payout/preview.json:3`

**문제**
벡터 파일 자신이 *"현재 소비자는 컨트랙트 테스트이며 **서버 연동 시 같은 파일을 사용한다**"* 로 적혀 있는데, BE 스펙은 파일을 읽지 않고 **스냅샷 A 두 줄만 손으로 옮겼다.**

```ts
// payout-quote.spec.ts:12-16
// 벡터 파일을 직접 읽지 않는 이유: 그 파일은 `amount` 없는 `previewOdds` 의 정답표이고
// 여기서 필요한 것은 **금액을 더한 뒤**의 값이라 대응하는 열이 없다. …
```
이유 자체는 타당하다. 다만 결과적으로 **스냅샷 B(rake=501) · C(순풀 0) · D(순풀 1 / 풀 2)** 가 BE 산식에 닿지 않는다. B 는 `quotePayout(10001, 5000, 1)` 이라는 **손으로 만든 유사 케이스**(`:42-51`)로 대체돼 있고, C·D 는 아무 대응이 없다.

한편 `bet-placement.e2e-spec.ts:114-124` 는 `betting/acceptance.json` 을 **실제로 읽어서** `it.each` 로 순회한다 — 같은 저장소 안에 더 나은 관용구가 이미 있다.

**근거** 대조 결과 산식 자체는 컨트랙트와 **비트 단위로 같다.**
```solidity
// PredictionMarket.sol:1345-1347
function _rake(uint256 totalPool, uint256 winnerPool) private pure returns (uint256) {
    return winnerPool == 0 ? totalPool : totalPool - ((totalPool * 95) / 100);
}
// :897  payout = (staked * (totalPool - _rake(totalPool, winnerPool))) / winnerPool;
```
```ts
// payout-quote.ts:42-46, :84-85
function rake(totalPool, winnerPool) {
  return winnerPool === 0n ? totalPool : totalPool - (totalPool * 95n) / 100n; }
expectedPayout: (amount * netPool) / newOptionPool,
oddsBp: (netPool * BASIS_POINT_SCALE) / newOptionPool,
```
`amount ≥ 1`(DTO 정규식 `^[1-9]\d*$`)이라 `newOptionPool ≥ 1` 이 보장되어 0 나눗셈·`winnerPool == 0` 분기는 도달하지 않는다. 5% 수수료·BigInt 내림·뺄셈 순서 전부 일치. **산식은 문제없고, 잠금이 약하다.**

**수정 방향** `be/src/modules/bets/payout-quote.spec.ts` — `preview.json` 의 `snapshots[].options[]` 를 읽어 `quotePayout(totalPool, optionPool, 0n)` 이 아니라 **`amount` 를 더하기 전 값이 벡터의 `netPool`·`expectedOddsBp` 와 맞는지**를 먼저 순회하고(`rake` 를 직접 노출하면 된다), 그 위에 금액을 얹은 표를 둔다. 벡터에 열을 추가하는 것은 컨트랙트 담당과 합의가 필요하다.

**확인 수준** 파일로 확인(컨트랙트·BE·벡터 3자 대조).

---

### [BET-10] 동시 재활용 방어가 테스트로 잠기지 않았다 — 서비스 주석이 명시적으로 주장하는 지점이다
**심각도 🟡** / 위치 `be/src/modules/bets/bets.service.ts:495-505`, `be/test/bet-placement.e2e-spec.ts:970-1213`

**문제**
```
// bets.service.ts:497-501
// 선조회(`existing`)는 **분기를 고르는 데만** 쓴다. `SELECT` 는 락을 잡지 않아, 동시 요청
// 둘이 같은 거절 행을 보고 둘 다 덮으면 **예약은 두 번, 남는 행은 하나**가 된다.
// 그래서 실제 쓰기는 `status: REJECTED` 를 조건으로 달아 DB 가 직렬화하게 한다 …
// 진 쪽은 0건을 받고 409 가 된다.
```
코드를 읽어 보면 이 방어는 **실제로 성립한다** — READ COMMITTED 에서 두 번째 `updateManyAndReturn` 이 행 락을 기다렸다가 커밋된 `QUEUED` 를 재평가해 0건을 받고 `alreadyPlaced()` 를 던진다(`:591-594`). 그런데 e2e 의 `동시 요청` describe(`:857-886`)는 **서로 다른 이벤트에 대한 잔액 경합**만 본다. 거절 행 하나에 재참여 2건을 동시에 던지는 테스트가 없다.

`bets.service.spec.ts`(382줄, 신규)는 **`getPayoutQuote` 만** 다룬다 — 재활용·동시성·서명·예약이 전혀 없다. 파일명이 서비스 전체를 가리키는데 내용은 견적 하나라, 다음 사람이 "서비스 유닛 스펙이 있다" 고 오해하기 쉽다.

**영향 범위** 회귀 위험만. 지금 코드는 옳다.

**수정 방향** `be/test/bet-placement.e2e-spec.ts` — `placeAndReject()` 뒤에 `Promise.all([post, post])` 로 201/409 한 쌍과 `user.hardReserved === AMOUNT`(두 배가 아님)를 단언한다. `bets.service.spec.ts` 는 `payout-quote` 전용임이 드러나게 파일 상단 주석을 조정하거나 `describe` 를 그대로 두되 이름을 분명히 한다.

**확인 수준** 파일로 확인. (커밋되지 않은 -360 작업분이 `user.hardReserved` 단언은 이미 추가했다 — **동시 재활용은 아직 없다.**)

---

### [BET-11] 재활용이 체인 컬럼 4종을 비우지 않는다 — 신규 INSERT 분기와 비대칭
**심각도 🔵** / 위치 `be/src/modules/bets/bets.service.ts:537-539` ↔ `:565-588`

**근거**
```ts
// 신규 분기(:537-539) 는 이유를 적어 두었다
// 체인 컬럼 4종과 failReason 은 **비워 둔다** — 인덱서가 소유한다. 미리 채우면
// 확정 핸들러의 좌표 유니크와 다툰다(-189 담당자 확인 사항).
```
재활용 분기는 `failReason: null` 만 지우고 `chainId`·`txHash`·`logIndex`·`blockNumber`·`payoutAmount`·`claimedAt`·`claimTxHash` 는 그대로 둔다.

**오늘은 무해하다** — `REJECTED` 행에 체인 좌표가 붙는 경로가 없다. `handleBetRejected`(`bet.ts:231-237`)는 `status`·`failReason` 만 쓰고, `CONFIRMED → REJECTED` 전이는 세 거절 경로 모두 `status: QUEUED` 를 요구해 불가능하다. 하지만 두 분기가 같은 규칙을 다르게 표현하고 있어서, 좌표가 붙는 경로가 하나라도 생기면 재활용된 행이 `@@unique([chainId, txHash, logIndex])` 로 다음 확정을 막는다.

**수정 방향** `bets.service.ts` — 재활용 `data` 에 체인 4종 `null` 을 추가하거나, 최소한 신규 분기의 주석을 재활용 분기에도 붙여 "여기서 비울 필요가 없는 이유" 를 남긴다.

---

### [BET-12] `deadline > closesAt` 상한이 e2e 로 검증되지 않는다
**심각도 🔵** / 위치 `be/src/modules/bets/bets.service.ts:849`, `be/test/bet-placement.e2e-spec.ts:829-839`

하한(`tooSoon`)만 *"만료가 임박하면 400 이다"* 로 잠겨 있다. 상한(`deadline > closesAtSeconds`)은 테스트가 없다. `resolveDeadline` 이 이미 `min` 을 걸어 정상 클라이언트는 도달하지 않지만, **이 상한은 손으로 서명한 요청을 막는 자리**라 자동 경로로는 영영 검증되지 않는다.

---

### [BET-13] `CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS` 라는 암묵 불변식에 검사가 없다
**심각도 🔵** / 위치 `be/src/common/config/env.schema.ts:58`, `:94-98`, `be/src/modules/bets/bets.service.ts:751`, `:847`

`assertOpen` 이 `now < closesAt − CLOSE_MARGIN` 을 보장하므로 `resolveDeadline` 의 결과는 항상 `now + CLOSE_MARGIN` 보다 크고, `assertDeadline` 의 하한 `now + EXPIRY_MARGIN` 을 넘는다 — **`CLOSE_MARGIN > EXPIRY_MARGIN` 인 동안만.** 현재 값(로컬 15 / Sepolia 60 vs 기본 10)은 안전하다. 뒤집히면 *"발급은 200 인데 그 값 그대로 접수하면 400"* 이 되고, 서비스가 `:661-662` 에서 *"갈라지면 발급은 통과하는데 접수가 막히는 조합이 생긴다"* 며 피하려 한 바로 그 상태다. `env.schema.ts` 의 `superRefine` 한 줄이면 부팅 시 잡힌다.

---

### [BET-14] 견적은 키 입력마다 RPC 2회 + `groupBy` 1회를 돈다
**심각도 🔵** / 위치 `be/src/modules/bets/bets.service.ts:190-198`

```ts
const blockNumber = await this.chain.getLatestBlockNumber();   // RPC ①
const preview = await this.chain.previewOdds(…, blockNumber);  // RPC ②
const pools = await this.sumConfirmedPools(event.id, …);       // DB groupBy
```
스펙은 *"요청당 한 번만 묻는다"*(`bets.service.spec.ts:180-199`)를 `previewOdds` 호출 수로만 잠근다. 컨트롤러 설명(`:56-57`)이 *"금액이 바뀔 때마다 부르는 용도라 응답이 가볍다"* 고 약속하는데, 실제로는 왕복 3회다. 서버 측 캐시·레이트리밋 없음. 인증 필수라 외부 공격면은 아니다. `groupBy` 는 `@@index([eventId, status, batchId])` 가 덮는다.

---

### [BET-15] `placeBet` 이 Prisma 기본 트랜잭션 옵션을 쓴다
**심각도 🔵** / 위치 `be/src/modules/bets/bets.service.ts:443`

`this.prisma.$transaction(async (tx) => …)` 에 옵션이 없다 → `maxWait` 2초 / `timeout` 5초. 한 사용자가 접수를 연타하면 `reserveForBet` 의 `FOR UPDATE` 대기열이 그 한도를 넘어 `P2028` → **500**(422 가 아니라)으로 나갈 수 있다. 저장소의 다른 긴 트랜잭션은 명시적으로 올려 두었다(`indexer.service.ts:127`, `replay.service.ts:104`). 접수는 짧아서 기본값이 맞는 판단이지만, 근거가 코드에 없다.

---

### [BET-16] 온체인 번호가 아닌 경기는 `intents` 가 **서명할 수 없는 문서**를 내려준다
**심각도 🔵** / 위치 `be/src/modules/bets/bets.service.ts:317-328` ↔ `:187`

견적은 `DECIMAL.test(event.chainEventId)` 로 시드 데이터를 걸러 `available: false` 로 답한다(`:185-187`). `createIntent` 에는 같은 가드가 없어서 `message.eventId = 'seed-1'` 인 문서를 200 으로 내려준다. 지갑이 `uint256` 인코딩에서 던지므로 실패는 **클라이언트 쪽에서** 난다. 접수까지 갔다면 `recoverBetSigner` 가 `null` 을 돌려줘 400 `SIGNATURE_INVALID` — 원인과 동떨어진 문구다. 시드는 개발 전용이라 실사용 영향은 없다.

---

### [BET-17] 응답에 "이 베팅은 Soft 에 걸쳐 있다" 는 신호가 없다
**심각도 🔵** / 위치 `be/src/modules/bets/bets.service.ts:413-423`, `be/prisma/schema.prisma:337-339`

스키마가 *"🔴 `reservedSoft > 0` 인 베팅은 릴레이어가 집지 않는다"* 로 못 박았고 릴레이어가 실제로 그렇게 한다(`relayer.service.ts:471`, `:405`). 접수 응답은 그 상태를 만들 수 있는데 `reservedSoft`/`reservedHard` 를 싣지 않아, 사용자에게는 **즉시 전송될 베팅과 충전 확정을 기다리는 베팅이 똑같이 `QUEUED`** 로 보인다.

**만료까지 Soft 가 Hard 로 안 바뀌면** 그 베팅은 `expireStaleBets`(`reservedSoft` 를 필터하지 않는다)가 거두어 `REJECTED` / `failReason: 'DEADLINE_EXPIRED'` 가 되고 예약은 풀린다 — 경로 자체는 닫혀 있다. 다만 사용자가 보는 사유는 "만료" 이고, 실제 원인은 "충전이 체인에서 확정되지 않았다" 다.

**오늘은 도달 불가**다. `grantSoft` 에 프로덕션 호출자가 없어(`ledger.ts:133` 이 명시, 전수 grep 결과 통합 스펙뿐) `softBalance` 는 항상 0 이고 따라서 `reservedSoft` 도 항상 0 이다. **선지급(-356)이 들어오는 순간 열린다.**

---

### [BET-18] `eventId`·`amount` 정규식에 길이 상한이 없다
**심각도 🔵** / 위치 `dto/create-bet.request.dto.ts:27`, `:46`, `dto/create-bet-intent.request.dto.ts:31`, `:56`, `dto/payout-quote.query.dto.ts:25`, `:50`

`nonce` 만 `^[1-9]\d{0,77}$` 로 폭이 잡혀 있고 나머지는 `^[1-9]\d*$` 다. `BigInt(...)` 변환 비용이 자릿수 제곱에 가깝게 늘어난다. 본문·쿼리 크기 제한이 실질적 상한이라 저장소 전체의 기존 패턴과 같고, 실제 위험은 낮다. 접수 경로의 정확성은 `MAX_BIGINT`·`maxBet` 가드가 이미 지킨다(§B 참조).

---

# B. 확인했으나 문제 없음

| 관점 | 확인한 것 |
|---|---|
| **접수 = 예약 · 단일 트랜잭션** | `placeBet`(`bets.service.ts:443-483`)이 `insertOrRecycleBet` → `reserveForBet` → 잔액 재조회를 한 `$transaction` 안에서 끝낸다. 예약이 실패하면 방금 만든 행도 함께 사라진다 |
| **잔액 4칸 직접 조작 없음** | `be/src/modules/bets/**` 전수 grep: `softBalance`·`hardBalance`·`softReserved`·`hardReserved`·`$executeRaw`·`$queryRaw`·`user.update` **0건**. ADR-0009 의 "ledger.ts 만" 은 지켜진다(단, `bets.reserved*` 는 BET-03) |
| **가용 베팅액 판정식** | `reserveForBet` 의 SQL 조건 `s ≤ avail_soft` 는 `amount ≤ (soft−sr)+(hard−hr)` 와 **정확히 동치**다. `amount ≤ H` 면 `s=0` 으로 항상 통과, `amount > H` 면 `amount−H ≤ S ⟺ amount ≤ H+S` |
| **동시 요청 이중 통과** | `reserveForBet`(`ledger.ts:346-371`)이 `FOR UPDATE` + 조건부 한 문장. 같은 이벤트는 `@@unique([eventId, walletAddress])` 가, 다른 이벤트는 users 행 락이 직렬화한다. e2e `:858` 이 실 DB 로 잠근다 |
| **Hard 우선 배정의 스냅샷 일관성** | `locked` CTE 가 `FOR UPDATE` 로 읽은 **같은 행**에서 `h = LEAST(amount, hard−hr)`·`s = amount−h` 를 만들고, `moved` 가 그 `l.h`·`l.s` 를 그대로 쓴다. 읽기와 쓰기가 갈라지지 않는다 |
| **재활용 시 예약 정합** | `REJECTED` 를 쓰는 세 지점(`indexer/handlers/bet.ts:231`, `relayer.service.ts:302`, `ledger.ts:295`)이 전부 같은 트랜잭션에서 `releaseReservation` 을 부른다. 재활용의 조건부 UPDATE 는 행 락으로 그 커밋을 기다린다 → **이중 예약도 무료 베팅도 만들어지지 않는다.** `users.*Reserved` 도 함께 맞는다 |
| **재활용 동시성** | `updateManyAndReturn({where:{id, status: REJECTED}})` 가 READ COMMITTED 재평가로 진 쪽에 0건을 준다 → 409 `BET_ALREADY_PLACED`. 선조회는 분기 선택에만 쓰인다 |
| **재활용 + `batchId`** | 온체인 거절은 `batchId` 를 비우지 않는데 재활용이 `batchId: null` 로 덮는다(`:584`). 안 그러면 대기열 조회에 영영 안 걸린다. e2e `:1052` 가 잠갔다 |
| **같은 사용자·같은 이벤트 두 건이 체인에** | **불가능하다.** `_checkBet` 의 `_bets[eventId][bettor].amount != 0`(`PredictionMarket.sol:1305`)이 두 번째를 `ALREADY_PARTICIPATED` 로 거절한다. 깨지는 것은 DB 기록뿐(BET-02) |
| **비트맵 논스** | `_tryUseNonce`(`:1106-1119`)가 `bits \| bit` 로 얹는다. 만료·서명무효는 논스 검사(③) **앞**이라 소비하지 않는다 — 재활용의 주 시나리오(만료 거절)는 옛 논스가 체인에서 살아 있지 않다 |
| **견적 산식 vs 컨트랙트** | `_rake`·`claimFor` 와 비트 단위로 일치. 5% 수수료를 **뺄셈으로** 만들고, 곱셈 뒤 나눗셈 한 번, `winnerPool == 0` 분기까지 같은 모양으로 남겼다. `10001 → rake 501` 케이스 검증됨 |
| **ADR-0001 규칙 1** | `docs/result/backend/S15P21A503-319-payout-quote-api.md:262`·`:307` 이 감수 사유(금액을 더한 뒤의 순풀을 물어볼 컨트랙트 함수가 없다)와 해소 조건(`previewPayout` 추가 시 서버 산식 삭제)을 명시했다. **문서가 있다** |
| **금액 범위 · BIGINT** | `MAX_BIGINT` 중복 없음(`common/bigint-range.ts` 단일 정의, -311 이 `minBet`/`maxBet` 입구를 막아 `maxBet ≤ MAX_BIGINT` 전제를 보장). 20자리 금액은 `amount > event.maxBet` 에서 **422 `BET_AMOUNT_OUT_OF_RANGE`** 로 끊긴다. e2e `:558` 이 그 순서를 고정 |
| **서명 검증** | 도메인은 `CHAIN_ID`+`CHAIN_MARKET_ADDRESS` 에서 기동 시 1회(`:126-129`), `rpc` 모드에서 주소 누락은 `env.schema` refine 이 부팅을 막는다. `bettor` 는 세션 지갑 강제(요청 본문에 주소 필드 없음 + `forbidNonWhitelisted`). `recoverBetSigner` 가 `toLowerCase()` 하고 `user.walletAddress` 도 소문자 정규형. `nonce`·`amount` 는 정규식이 앞자리 0 을 막아 `BigInt` 왕복이 항등이라 **서명한 값과 저장·전송 값이 같다** |
| **임의 nonce/deadline 의 안전성** | 남의 논스를 골라도 `@@unique([walletAddress, nonce])` 와 계정별 비트맵이 타인에게 영향을 주지 않는다. 자기 손해뿐 |
| **검사 순서 · 상태 코드** | ① eventId 가드(404) → ② 조회(404) → ③ 상태·화면 마감(409) → ④ 선택지(400) → ⑤ 금액(422) → ⑥ deadline(400) → ⑦ 서명(400) → ⑧ 트랜잭션. 발급·견적·접수가 `loadBettableEvent` 를 공유해 갈라지지 않는다 |
| **`P2002` 번역** | `toInsertError`(`:632-656`)가 **롤백된 트랜잭션 밖에서** DB 에 되물어 제약을 가른다(`meta.target` 을 믿지 않는다). `REJECTED` 를 중복 참가에서 빼는 것이 -315 의 요구와 맞다 |
| **응답** | 201, `id`·`amount`·`nonce`·`pointBalance` 문자열, `deadlineAt` ISO. `pointBalance` 는 `availableForBet` = **가용 베팅액**이고 `GET /api/v1/me`(`users.service.ts:70`)와 같은 함수를 쓴다 — 두 화면이 같은 숫자를 말한다 |
| **모듈 경계** | `bets.module.ts` 는 `PrismaModule`·`ChainModule` 만 import 한다. `RelayerTxModule` 없음 = **쓰기 포트 없음.** `ChainPort` 는 `getEvents`·`previewOdds`·`getLatestBlockNumber`·`isNonceUsed` 로 조회 전용. `.dependency-cruiser.cjs` 상 `balance/` import 는 허용(금지 방향은 `balance/ → modules/` 뿐), 어댑터 직접 import 없음 |
| **견적 입력 검증** | 금액 0·음수는 DTO 정규식이 400, 범위 밖은 422 + `minBet`/`maxBet` 동봉, 마감·비 OPEN 은 409, 없는 선택지는 400, 없는 경기는 404. `optionIndex` 는 쿼리스트링이라 `@Type(() => Number)` 가 붙어 있고 전역 `transform: true` 와 맞는다 |

---

# C. 다른 영역에 넘길 의심점

| # | 대상 | 내용 |
|---|---|---|
| C-1 | **릴레이어** (`relayer.service.ts:530-580`) | BET-01 의 수정 주체. 베팅 모듈은 계약(`(walletAddress, nonce)` 단건 · `batchId IS NULL`)을 지켰고, 깨진 것은 릴레이어가 기대던 **"행은 INSERT 후 불변"** 이라는 적히지 않은 전제다 |
| C-2 | **릴레이어** (`relayer.service.ts:302-312`) | BET-04. `deadline` 가드 한 줄 |
| C-3 | **릴레이어** — 배치에 묶인 채 로그가 오지 않는 베팅 | `expireStaleBets` 는 `batchId: null` 만 본다. `SUBMITTED` 배치에 실렸는데 대응 로그가 영영 안 오는 건(BET-01 ④ 경로, `NONCE_ALREADY_USED` 후)은 **QUEUED + 예약 잠김으로 영구 체류**한다. `recoverStaleSubmittedBatches` 는 `receipt.status === 1` 이면 손대지 않는다 |
| C-4 | **인덱서** (`bet.ts:73-85`) | `BetPlaced` 의 `'none'` 과 `BetRejected` 의 `'none'` 을 같은 `warn` 으로 낸다. 전자는 **돈이 나간 뒤 기록을 못 찾은 것**이라 무게가 다르다. 대사(-358) 경보의 입력이 될 자리 |
| C-5 | **원장** (`ledger.ts:474-519`) | BET-06 의 락 순서. `releaseReservation` 이 `bets` 를 먼저 잠그면 ABBA 가 사라진다. 원장 감사 담당이 판단할 것 |
| C-6 | **원장** (`ledger.ts:349-350`) | `LEAST(amount, "hardBalance" - "hardReserved")` 는 `hardBalance < hardReserved` 인 상태에서 **음수 배정**을 만든다(`hardReserved` 를 깎고 `s` 를 부풀린다). 불변식상 생길 수 없는 값이지만 SQL 자체에는 방어가 없다 |
| C-7 | **문서** (`docs/api_convention.md:113`) | "존재하지 않는 선택지"·"임박한 deadline" 을 400 `VALIDATION_FAILED` 로 답한다. §2 기준 *"형식은 맞지만 비즈니스 규칙 위반 = 422"* 에 가까운 값들이다. 세 엔드포인트가 **일관되게** 400 을 쓰므로 코드가 아니라 규약 문서에 판정을 적을 문제 |
| C-8 | **`create-bet.response.dto.ts:18-20`** | `api_convention` §6-4 가 아직 *"베팅 접수 즉시 차감"* 이라고 적혀 있다는 것을 DTO 주석이 스스로 인정하고 **갱신을 -356 에 넘겼다.** -356 이 실제로 그 문단을 고치는지 추적 필요 |

---

# D. 부록 1 — 엔드포인트별 계약

| | `GET /api/v1/bets/quotes` | `POST /api/v1/bets/intents` | `POST /api/v1/bets` |
|---|---|---|---|
| **인증** | 필수(전역 가드) | 필수 | 필수 |
| **요청** | `PayoutQuoteQueryDto` — `eventId` `^[1-9]\d*$` · `optionIndex` int 0–255 (`@Type(()=>Number)`) · `amount` `^[1-9]\d*$` | `CreateBetIntentRequestDto` — 위 3개 동일 (본문) | `CreateBetRequestDto` — 위 3개 + `nonce` `^[1-9]\d{0,77}$` · `deadline` int 1–`MAX_SAFE_INTEGER` · `signature` `^0x[0-9a-fA-F]{130}$` |
| **지갑 주소** | 받지 않음 | 받지 않음 (`forbidNonWhitelisted`) | 받지 않음 |
| **성공** | **200** `PayoutQuoteDto` — `eventId` `optionIndex` `amount`(되울림) · `available` · `expectedPayout`\|null · `oddsBp`\|null · `oddsBlockNumber`\|null | **200** `CreateBetIntentResponseDto` — `primaryType`='Bet' · `domain{name,version,chainId,verifyingContract}` · `types`(EIP712Domain 포함) · `message{eventId(체인번호),bettor,optionIndex,amount,nonce,deadline}` | **201** `CreateBetResponseDto` — `id` · `status`='QUEUED' · `eventId`(DB PK) · `optionIndex` · `amount` · `nonce` · `deadlineAt`(ISO) · `pointBalance`(=가용 베팅액) |
| **DB 쓰기** | 없음 | **없음** | `bets` INSERT 또는 거절 행 재활용 + `users.*Reserved` 예약 (1 트랜잭션) |
| **체인 호출** | `getLatestBlockNumber` + `previewOdds` (조회) | 없음 | 없음 |
| **400** | `VALIDATION_FAILED` — 형식 · 없는 선택지 | 동일 | 동일 + `deadline` 임박/초과 · **`SIGNATURE_INVALID`** |
| **401** | 토큰 없음/만료 | 동일 | 동일 |
| **404** | `NOT_FOUND` — 없는 경기 · `eventId > MAX_BIGINT` | 동일 | 동일 |
| **409** | `BET_EVENT_CLOSED` | `BET_EVENT_CLOSED` · `BET_ALREADY_PLACED` | `BET_EVENT_CLOSED` · `BET_ALREADY_PLACED` · `BET_NONCE_DUPLICATED` |
| **422** | `BET_AMOUNT_OUT_OF_RANGE` | `BET_AMOUNT_OUT_OF_RANGE` · `BET_INSUFFICIENT_BALANCE` | 동일 (`BET_INSUFFICIENT_BALANCE` 는 조건부 갱신이 판정) |
| **200 인데 값이 빈 경우** | `available:false` — RPC 실패 · 비-10진 `chainEventId` · 서버 산식이 체인보다 후함 · 체인이 모르는 풀이 DB 에 있음 | — | — |

---

# E. 부록 2 — 베팅 한 건의 생애와 예약 6칸

표기: `U.sb` `U.hb` `U.sr` `U.hr` = `users.softBalance/hardBalance/softReserved/hardReserved`, `B.rs` `B.rh` = `bets.reservedSoft/reservedHard`. 예시는 Hard 1000 · Soft 0 인 사용자가 300 을 거는 경우.

```
[0] 접수 전                       U.sb 0  U.hb 1000  U.sr 0  U.hr 0     행 없음
      가용 베팅액 = (0−0)+(1000−0) = 1000
```

**① 접수 — `POST /bets`, 한 트랜잭션** (`bets.service.ts:443-483`)
```
  insertOrRecycleBet → bets INSERT (QUEUED, nonce, signature, deadline, batchId NULL)
  reserveForBet      → h = LEAST(300, 1000−0) = 300 ; s = 0
                       조건 s ≤ softBalance−softReserved  (0 ≤ 0) ✓

[1] 접수 후                       U.sb 0  U.hb 1000  U.sr 0  U.hr 300
                                                     B.rs 0   B.rh 300
      총액은 안 움직였다. 응답 pointBalance = 700
```
Soft 가 섞이는 경우(예: Hard 100 · Soft 500 에 300 을 걸면) → `B.rh 100 / B.rs 200`, `U.hr 100 / U.sr 200`. **`B.rs > 0` 이면 릴레이어가 집지 않는다**(`relayer.service.ts:471`).

**②(선택) 재배정 — 충전 확정·예약 해제·수령이 가용 Hard 를 늘렸을 때** (`ledger.ts:551-601`)
```
  X = min(U.sr, U.hb − U.hr) 만큼을 deadline 오름차순으로 옮긴다
  B.rs −= δ ; B.rh += δ ; U.sr −= δ ; U.hr += δ      (총합 불변, 멱등)
  → 여기서 B.rs 가 0 이 되어야 비로소 릴레이어 대기열에 들어온다
```

**③ 전송** (`relayer.service.ts:457-580`) — 6칸 **변화 없음.** `bets.batchId` 만 채워진다.
```
[3]                               U.hr 300 그대로     B.rh 300 그대로   batchId = N
```

**④-a 확정 `BetPlaced`** (`bet.ts:163-180` → `consumeReservation`)
```
  U.hb −= B.rh ; U.hr −= B.rh ;  B.rs = B.rh = 0 ;  status = CONFIRMED + 체인 좌표 4종

[4a]                              U.sb 0  U.hb 700  U.sr 0  U.hr 0     B.rs 0  B.rh 0
      🔴 잔액이 실제로 주는 유일한 지점. 가용 Hard 는 그대로라 재배정을 부르지 않는다
```

**④-b 온체인 거절 `BetRejected`** (`bet.ts:231-245` → `releaseReservation`)
```
  U.hr −= B.rh ; U.sr −= B.rs ;  B.rs = B.rh = 0 ;  status = REJECTED, failReason = 사유
  → 끝에서 rebalanceReservations (해제로 가용 Hard 가 늘었으므로)
  ⚠️ batchId 는 비우지 않는다 — 재활용이 대신 비운다

[4b]                              U.sb 0  U.hb 1000  U.sr 0  U.hr 0     batchId = N (남음)
      총액 불변. "환불" 이 아니라 잠금 해제다. 멱등 — 두 번 불러도 0 을 뺀다
```

**④-c 만료** (`relayer.service.ts:284-330`) — `deadline ≤ now + EXPIRY_MARGIN` 이고 `batchId IS NULL` 인 건
```
  status = REJECTED, failReason = 'DEADLINE_EXPIRED'  →  releaseReservation (④-b 와 동일)
  ← Soft 에 걸린 채 충전 확정을 못 받은 베팅이 결국 여기로 온다 (BET-17)
```

**④-d Soft 회수** (`ledger.ts:256-304`, 호출자 미도착) — `softReserved > softBalance` 가 될 때까지 **최근(createdAt desc)부터 통째로** `REJECTED('SOFT_CLAWBACK')` + 해제.

**⑤ 재활용 — `REJECTED` 행에 다시 걸 때** (`bets.service.ts:563-589`)
```
  같은 id 에 덮어쓴다: optionIndex, amount, signature, nonce(N1→N2), deadline,
                      status=QUEUED, failReason=NULL, batchId=NULL, createdAt=now,
                      B.rs = B.rh = 0        ← ④에서 이미 0 이라 사실상 no-op (BET-03)
  → 곧바로 reserveForBet 이 [1] 과 같은 상태를 다시 만든다

  ⚠️ 옛 논스 N1 이 (walletAddress, nonce) 에서 사라진다.
     늦게 도착한 N1 의 로그 → findBet 'none' → 경고 한 줄, 어느 행도 안 바뀐다 (BET-02)
```

**⑥ 정산 후 수령** — `payoutAmount`·`claimedAt`·`claimTxHash` 가 채워진다. 예약 6칸은 ④-a 에서 이미 0 이라 움직이지 않고, 수령 증액이 부르는 `rebalanceReservations`(`claim.ts:149`)만 다른 대기 베팅에 영향을 준다.
