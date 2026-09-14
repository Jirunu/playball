# [S15P21A503-352] Prisma 데이터 계층 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `DB-01~15` |
| **감사 대상** | `be/prisma/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

데이터 계층 감사를 마쳤다. 아래가 전체 결과다.

---

# A. 발견 사항

## 🔴 DB-01 — 잔액 4칸·예약 4칸에 CHECK 제약이 하나도 없다. 불변식은 앱만 지킨다

**위치** `be/prisma/migrations/20260908070142_soft_hard_balance/migration.sql:38-51` · `be/prisma/schema.prisma:95-101,342-343,442-445`

**문제** ADR-0009 의 핵심 불변식 I1·I2(`0 ≤ softReserved ≤ softBalance`, `0 ≤ hardReserved ≤ hardBalance`)를 **DB 가 전혀 강제하지 않는다.** 컬럼 정의는 이것뿐이다.

```sql
ALTER TABLE "users"
  ADD COLUMN "softBalance"  BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "hardBalance"  BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "softReserved" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "hardReserved" BIGINT NOT NULL DEFAULT 0;
```

`grep -rn "CHECK\|ADD CONSTRAINT" be/prisma/migrations` 결과 11개 SQL 전체에 CHECK 가 **0건**이다 (`_pkey`·`_fkey` 만 나온다).

마이그레이션 자신은 ③ 자기검증 블록에서 I1·I2·I4·I5 를 **이관 시점 1회만** 검사하고(`migration.sql:111-144`), 그 뒤로는 아무도 보지 않는다. 반면 갱신은 전부 타입 검사 밖의 `$executeRaw` 다.

```ts
// be/src/balance/ledger.ts:489-494 — 조건 없는 무조건 감산
UPDATE "users" u
   SET "hardReserved" = u."hardReserved" - b."reservedHard",
       "softReserved" = u."softReserved" - b."reservedSoft"
  FROM "bets" b
 WHERE b."id" = ${id} AND u."id" = b."userId"
```

`consumeReservation`(`ledger.ts:434-452`)·`releaseReservation`(`489-510`)·`clawbackSoft`(`262-266`) 은 **감산에 하한 조건이 없다.** 예약 두 칸이 어긋나면 `hardReserved` 나 `hardBalance` 가 조용히 음수가 된다. `reserveForBet` 은 그 음수를 그대로 먹는다 — `LEAST(amount, "hardBalance" − "hardReserved")` 가 음수 `h` 를 내고 `s = amount − h > amount` 가 되어, Soft 를 실제보다 많이 잠근다.

**영향 범위** `users` 4칸 · `bets.reservedSoft/Hard` · `point_transactions.softGranted/reservedHard`. 위반은 예외를 던지지 않아 **회계가 갈라진 뒤에도 조용하다** — ADR-0009 "결과" 절이 스스로 인정한 성질이다.

**수정 방향** **마이그레이션 필요.** 최소한 아래 4개는 비용이 사실상 0 이고 위 시나리오 전부를 즉시 잡는다.

```sql
ALTER TABLE "users"
  ADD CONSTRAINT users_soft_reserve_ck CHECK ("softReserved" >= 0 AND "softReserved" <= "softBalance"),
  ADD CONSTRAINT users_hard_reserve_ck CHECK ("hardReserved" >= 0 AND "hardReserved" <= "hardBalance");
ALTER TABLE "bets"
  ADD CONSTRAINT bets_reserve_nonneg_ck CHECK ("reservedSoft" >= 0 AND "reservedHard" >= 0);
ALTER TABLE "point_transactions"
  ADD CONSTRAINT ptx_reserve_nonneg_ck CHECK ("softGranted" >= 0 AND "reservedHard" >= 0);
```

⚠️ **트레이드오프를 밝힌다.** 정책 문서 §3-1(354, 680-689행)이 *"①②③ 사이의 중간 상태는 I1·I9 가 깨져 있는 것이 정상이다 — 같은 트랜잭션 안에서 회복된다"* 라고 적었다. 일반 CHECK 는 **문장 단위**로 즉시 평가되므로 그 중간 상태에서 걸린다. 따라서 위 제약은 `DEFERRABLE INITIALLY DEFERRED` 로 넣거나(PostgreSQL 은 CHECK 의 DEFERRABLE 을 지원하지 않으므로 실제로는 `CONSTRAINT TRIGGER` 가 필요), 아니면 **`>= 0` 부분만** 즉시 CHECK 로 넣고 상한(`<= balance`)은 커밋 시점 검사로 미뤄야 한다. `>= 0` 만으로도 위 음수 시나리오는 전부 막힌다. 이 선택은 담당자가 정할 사항이다.

**근거 문서 부재도 함께 보고한다.** ADR-0009·354 정책·355 결과 어디에도 *"CHECK 를 넣지 않은 이유"* 가 없다. 결정이 아니라 누락으로 보인다(추정).

**확인 수준** 파일로 확인(제약 부재·raw SQL 무조건 감산). 음수 전파 경로는 코드 독해에 의한 추정 — 실행으로 재현하지 않았다.

---

## 🟠 DB-02 — 릴레이어 대기열 조회에 쓸 수 있는 인덱스가 없다. 매 틱 `bets` 전체 스캔이다

**위치** `be/src/relayer/relayer.service.ts:457-484` · `399-419` · `be/prisma/schema.prisma:393`

**문제** 릴레이어의 편성 질의는 이것이다.

```ts
// relayer.service.ts:457
where: { status: 'QUEUED', batchId: null, reservedSoft: 0, event: { status: 'OPEN' } },
orderBy: { createdAt: 'asc' }, take: this.batchSize,
```

`bets` 가 가진 인덱스는 셋뿐이다.

```prisma
@@index([eventId, status, batchId])   // schema.prisma:393
@@index([userId, createdAt])          // :394
@@index([batchId])                    // :395
```

**선두 컬럼이 `eventId` 인데 질의는 `eventId` 를 주지 않는다.** 따라서 `bets_eventId_status_batchId_idx` 를 쓸 수 없다. 스키마 주석(`:392`)은 *"대기열 조회: eventId + status=QUEUED + batchId IS NULL"* 이라 적었지만 **실제 대기열 조회는 `eventId` 로 좁히지 않는다.** 주석이 코드보다 낡았다.

`bets_batchId_idx` 로 `batchId IS NULL` 을 잡을 수는 있으나, 확정된 베팅도 `batchId` 를 유지하므로(`indexer/handlers/bet.ts` 가 비우지 않는다) NULL 비율이 낮아지면 그마저 쓸모없다. 결과는 `bets` 순차 스캔 + 정렬이고, 이것이 **릴레이어 틱마다** 돈다. `drainClosedEventsBatches`(`:399`)도 같은 형태다.

**영향 범위** 릴레이어 전체 처리량. 베팅이 쌓일수록 선형으로 느려지고, 마감 직전 drain 루프(최대 50회 반복, `:393-396`)에서 그 비용이 50배가 된다.

**수정 방향** **마이그레이션 필요.** 부분 인덱스가 정확히 이 형태에 맞는다.

```sql
CREATE INDEX bets_relayer_queue_idx ON "bets" ("createdAt")
  WHERE "status" = 'QUEUED' AND "batchId" IS NULL AND "reservedSoft" = 0;
```

⚠️ **다만 Prisma 스키마 언어는 부분 인덱스를 표현하지 못한다.** raw SQL 로 넣으면 CI 의 `prisma migrate diff --exit-code`(`infra/jenkins/Jenkinsfile.be.ci:127-130`)가 드리프트로 잡아 파이프라인이 깨진다 — `ai_contents` 주석(`schema.prisma:130-136`)이 같은 이유로 부분 유니크를 포기했다. 그래서 현실적 선택지는 둘이다.

| 안 | 내용 | 대가 |
|---|---|---|
| A | `@@index([status, batchId, createdAt])` 로 평범한 복합 인덱스 | 부분 인덱스보다 크지만 CI 와 싸우지 않는다. **권장** |
| B | raw SQL 부분 인덱스 + CI drift 예외 | 인덱스는 최적이지만 드리프트 검사에 구멍을 낸다 |

**확인 수준** 파일로 확인.

---

## 🟠 DB-03 — 만료 판정이 `take` 없이 대기 베팅 **전량**을 로드한다

**위치** `be/src/relayer/relayer.service.ts:289-295`

```ts
const staleBets = await this.prisma.bet.findMany({
  where: { status: 'QUEUED', batchId: null, deadline: { lte: expiryThreshold } },
});
```

**문제** `take` 도 `select` 도 없다. 조건에 맞는 **모든 행의 모든 컬럼**(`signature` TEXT 포함)을 메모리로 올린 뒤 건별로 트랜잭션을 연다. 인덱스도 없다(위 DB-02 와 같은 이유 + `deadline` 무인덱스).

체인이 몇 시간 멈춰 대기 건이 쌓인 상태에서 이 함수가 도는 것이 정확히 최악의 경우다 — 장애 중에 릴레이어가 OOM 으로 죽을 수 있다.

**영향 범위** 릴레이어 프로세스 안정성. 같은 파일의 다른 스캔들(`:186` `take: 20`, `:457` `take: batchSize`)은 전부 상한이 있는데 여기만 없다.

**수정 방향** 코드 변경(`take` + `select` 추가)으로 충분하다. **마이그레이션 불필요** — 다만 DB-02 의 인덱스가 들어오면 `deadline` 을 그 인덱스에 포함시키는 것을 함께 검토한다.

**확인 수준** 파일로 확인.

---

## 🟠 DB-04 — `point_transactions` 논스 UNIQUE 부재의 실제 위험: 확정 핸들러가 **두 줄을 동시에** 확정한다

**위치** `be/prisma/schema.prisma:424,462-463` · `be/src/modules/point-transactions/withdrawals.service.ts:253-263` · `be/src/indexer/handlers/withdraw.ts:86-105,118-121`

**문제** 인출 접수는 논스를 정규화만 하고 **중복을 아무도 보지 않는다.**

```ts
// withdrawals.service.ts:253-263 — 사전 조회도, DB UNIQUE 도 없다
const row = await tx.pointTransaction.create({
  data: { userId, direction: WITHDRAW, amount, status: REQUESTED,
          signature: request.signature,
          nonce: BigInt(request.nonce).toString(), ... },
});
```

`point_transactions` 의 인덱스는 `@@unique([chainId, txHash, logIndex])`(전부 NULL 이라 무력) · `paymentId` UNIQUE(CHARGE 전용) · `@@index([userId, createdAt])` 뿐이다. `bets` 에는 `@@unique([walletAddress, nonce])`(`schema.prisma:390`)가 있는데 인출 쪽에는 대응물이 없다.

같은 논스로 두 번 접수하면 `REQUESTED` 두 줄이 남고, 각각 `reserveForWithdraw` 가 Hard 를 잠근다. 온체인 소각은 비트맵 논스 때문에 한 번만 성공한다. 그런데 확정 핸들러가 `updateMany` 다.

```ts
// indexer/handlers/withdraw.ts:86-92
const marked = await tx.pointTransaction.updateMany({
  where: { userId: user.id, direction: WITHDRAW, nonce: args.nonce, status: REQUESTED },
  data: { status: COMPLETED, chainId, txHash, logIndex, blockNumber },
});
```

**두 줄 모두 `COMPLETED` 가 된다.** 그 직후 `findFirst`(`:118`)는 **한 줄만** 집어 `consumeReservation` 을 부른다(`:127`). 나머지 한 줄의 `reservedHard` 는 영원히 풀리지 않는다 — 상태가 `COMPLETED` 라 `recoverStrandedWithdrawals`(`REQUESTED` + `txHash IS NULL` 만 본다, `withdrawals.service.ts:396-402`)의 후보도 아니다. **사용자 Hard 잔액이 그 금액만큼 영구히 묶인다.** 게다가 `updateMany` 는 두 줄에 **같은 `chainId/txHash/logIndex`** 를 쓰려 하므로 `@@unique([chainId, txHash, logIndex])` 에 걸려 P2002 로 인덱서 트랜잭션이 통째로 깨진다 — 이쪽이 먼저 터진다.

**마이그레이션 필요 여부 판정: 필요하다.** 결과 문서가 인정한 "마이그레이션 회피" 는 지금 손익이 뒤집혔다 — 회피로 아낀 것은 마이그레이션 1건, 잃는 것은 인덱서 정지 + 잔액 영구 잠금이다.

⚠️ **단순 `@@unique([userId, nonce])` 로는 안 된다.** `nonce` 는 nullable 이고 CHARGE 줄은 전부 NULL 이다 — PostgreSQL 이 NULL 을 서로 다르게 보므로 CHARGE 는 자동으로 빠진다. 즉 `@@unique([userId, nonce])` 가 **그대로 동작한다.** `paymentId` UNIQUE 가 이미 같은 원리를 쓰고 있다(`schema.prisma:420-422` 주석). 이 경우만은 부분 인덱스가 필요 없다.

```prisma
@@unique([userId, nonce])   // CHARGE 줄은 nonce NULL 이라 걸리지 않는다
```

기존 데이터에 중복이 있으면 마이그레이션이 실패하므로, `soft_hard_balance` 와 같은 방식으로 선행 검사 `DO $$` 블록을 붙인다.

**확인 수준** 파일로 확인(제약 부재·`updateMany` 다중 갱신·복구 루틴 조건). 실행 재현은 하지 않았다.

---

## 🟠 DB-05 — 인덱서가 uint256 금액을 int64 컬럼에 범위 검사 없이 넣는다

**위치** `be/src/indexer/handlers/args.ts:27-36` · `be/prisma/schema.prisma:312,248,442`

```ts
// args.ts:27-36 — 상한이 없다
function decimal(args, key): bigint {
  const value = pick(args, key);
  if (typeof value !== 'string') throw new ArgsError(...);
  if (!/^\d+$/.test(value)) throw new ArgsError(...);
  return BigInt(value);          // ← int64 상한 검사 없음
}
```

`smallInt`(`:39-49`)는 `max` 를 받아 검사하는데 `decimal` 은 하지 않는다. `decimal` 이 만드는 값은 `bets.amount`·`betting_events.minBet/maxBet`·`Transfer.value`·`totalPool`·`winnerPool`·`rake` 로 전부 `BIGINT`(int64) 컬럼이거나 그 값과 비교된다. 체인은 uint256 이다.

API 경계는 이미 이 문제를 처리했다 — `docs/result/backend/S15P21A503-306-amount-bigint-range.md` 가 `MAX_BIGINT` 가드를 넣었고, §"남은 것"(`:184-198`)에서 *"정규식으로 형식만 보고 BigInt 로 바꿔 BIGINT 컬럼에 넣는 경로가 이 저장소에 더 있는지"* 를 열어 뒀다. **인덱서가 정확히 그 경로다.**

**영향 범위** 값이 `9223372036854775807` 을 넘으면 Prisma/Postgres 가 던지고, 그 예외는 `attempt`(`args.ts:92-101`)가 `ArgsError` 만 잡으므로 통과해 나가 **인덱서 커서가 그 블록에서 멈춘다.** 그 뒤 모든 정상 로그가 처리되지 않는다. 우리 컨트랙트만 쓰는 한 도달 불가하지만, `Transfer` 는 `PointToken` 의 **표준 ERC-20 이벤트**라 우리가 만들지 않은 로그도 관측 대상이다.

**수정 방향** `decimal` 에 int64 상한을 넣고 초과 시 `ArgsError` 로 떨궈 **그 로그만 건너뛰게** 한다(파서 계약이 이미 그 모양이다). **마이그레이션 불필요** — 컬럼을 `NUMERIC(78,0)` 으로 바꾸는 것은 스키마 헤더 주석(`schema.prisma:6-9`)이 명시적으로 기각한 방향이라 건드리지 않는다.

**확인 수준** 파일로 확인(검사 부재). 예외가 커서를 멈추는지는 `indexer.service.ts` 의 예외 전파 경로를 끝까지 따라가지 않았다 — 추정.

---

## 🟡 DB-06 — 복구·확정 스캔 3종에 인덱스가 하나도 없다

**위치** `be/src/modules/point-transactions/point-transactions.service.ts:513-521` · `be/src/modules/point-transactions/withdrawals.service.ts:396-405` · `be/src/indexer/mint-finality.service.ts:85-99`

세 스캔 모두 `point_transactions` 를 훑는데, 이 테이블의 비유니크 인덱스는 `@@index([userId, createdAt])` 하나뿐이고 **셋 다 `userId` 를 주지 않는다.**

| 파일:줄 | where | orderBy |
|---|---|---|
| `point-transactions.service.ts:513` | `direction=CHARGE, status=PAID, txHash IS NULL, updatedAt <= t` | `updatedAt asc` |
| `withdrawals.service.ts:396` | `direction=WITHDRAW, status=REQUESTED, txHash IS NULL, updatedAt <= t` | `updatedAt asc` |
| `mint-finality.service.ts:85` | `direction=CHARGE, status=PAID, chainId=N, txHash NOT NULL, logIndex NOT NULL` | `createdAt asc` |

셋 다 스케줄러가 주기적으로 돈다. 원장은 **append-only** 라 다른 표보다 빨리 커지고, 후보 행은 전체의 극소수다 — 인덱스 효율이 가장 좋은 형태인데 하나도 없다.

**수정 방향** **마이그레이션 필요.** Prisma 로 표현 가능한 평범한 복합 인덱스 둘이면 셋 다 덮인다.

```prisma
@@index([direction, status, updatedAt])   // 복구 스캔 2종
@@index([direction, status, createdAt])   // 최종 확정 스캔
```

**확인 수준** 파일로 확인.

---

## 🟡 DB-07 — 시드가 `event_finalization_requests` 를 지우지 않는다. 유령 배너가 남는다

**위치** `be/prisma/seed.ts:214-219` · `be/prisma/migrations/20260908081638_event_finalization_request/migration.sql:2-13` · `be/src/modules/betting-events/betting-events.service.ts:815-819`

```ts
// seed.ts:214-219
TRUNCATE TABLE
  users, betting_events, betting_options,
  raffle_events, raffle_prizes, raffle_entries, raffle_winners
RESTART IDENTITY CASCADE
```

`event_finalization_requests` 는 **FK 를 하나도 갖지 않는다**(`-325` 가 replay 충돌을 피하려고 의도적으로 뺐다). 그래서 `CASCADE` 가 닿지 않고, 시드를 몇 번 돌려도 이 표는 남는다.

`betting_events` 는 `RESTART IDENTITY` 로 ID 가 1부터 다시 매겨지고, 인덱서가 만드는 `chainEventId` 도 온체인 `++_eventCount` 라 로컬 체인을 재시작하면 `"1"`, `"2"` … 로 되돌아온다. 그러면 **옛 요청 행이 새 이벤트에 붙는다** — 관리자 목록이 아직 나가지도 않은 확정 요청의 해시·논스를 표시한다.

```ts
// betting-events.service.ts:815-818 — SETTLED/CANCELLED 가 되기 전까지 계속 보인다
const reflected = row.status === SETTLED || row.status === CANCELLED;
pendingFinalization: reflected ? null : (pending.get(row.chainEventId) ?? null),
```

같은 이유로 `chain_events`·`indexer_cursors` 도 남지만 그쪽은 주석(`seed.ts:213`)이 *"인덱서의 소유라 건드리지 않는다"* 로 의도를 밝혔다. 이 표는 언급조차 없다.

**수정 방향** 시드의 TRUNCATE 목록에 추가하거나(코드 변경만, **마이그레이션 불필요**), 최소한 주석으로 의도를 밝힌다. 시드 안내 문구(`seed.ts:203-210`)도 실제 CASCADE 대상(`ai_contents`·`pending_event_metadata` 가 빠져 있다)과 어긋난다.

**확인 수준** 파일로 확인.

---

## 🟡 DB-08 — 시드에 운영 DB 가드가 없다

**위치** `be/prisma/seed.ts:196-219`

`main()` 은 비밀번호 해시 왕복만 확인하고 곧장 7개 표를 `TRUNCATE ... CASCADE` 한다. `DATABASE_URL` 이 어디를 가리키는지, `NODE_ENV` 가 무엇인지 **아무것도 보지 않는다.** `import 'dotenv/config'`(`:16`)는 `be/.env` 를 읽지만, 셸에 운영 `DATABASE_URL` 이 떠 있으면 dotenv 는 그것을 덮지 않으므로 그대로 운영에 붙는다.

`prisma.config.ts` 에 `migrations.seed` 를 등록하지 않아 자동 실행 경로가 없는 것은 좋은 판단이다(`seed.ts:5-7`). 그래도 사람이 손으로 치는 사고는 막지 못한다.

**수정 방향** 실행 전 호스트/DB 이름 확인 한 줄. **마이그레이션 불필요.**

```ts
const url = new URL(process.env.DATABASE_URL!);
if (!['localhost', '127.0.0.1'].includes(url.hostname)) {
  throw new Error(`로컬 DB 가 아니다: ${url.hostname} — 시드를 중단한다`);
}
```

**확인 수준** 파일로 확인.

---

## 🟡 DB-09 — `event_finalization_requests` 의 UNIQUE 가 `chainEventId` 단독이라 SETTLE 뒤 CANCEL 을 기록하지 못한다

**위치** `be/prisma/migrations/20260908081638_event_finalization_request/migration.sql:15-16` · `be/prisma/schema.prisma:648` · `be/src/modules/betting-events/betting-events.service.ts:666-689`

```sql
CREATE UNIQUE INDEX "event_finalization_requests_chainEventId_key"
  ON "event_finalization_requests"("chainEventId");
```

`kind`('SETTLE'|'CANCEL')가 UNIQUE 에 없다. 그런데 기록 경로는 P2002 를 **정상 경로로 삼켜 버린다.**

```ts
// betting-events.service.ts:676-688
.catch((error: unknown) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return;                      // ← 조용히 넘긴다
  }
  ...
});
```

스키마 주석(`:643-647`)의 논거는 *"같은 계정 논스는 순서대로만 실행되므로 결과를 정하는 것은 언제나 첫 트랜잭션"* 인데, 그 논거는 **같은 종류의 요청**에만 성립한다. SETTLE 이 revert 된 뒤 관리자가 CANCEL 을 보내면 CANCEL 트랜잭션은 실제로 나가고 반영되지만, 화면은 계속 옛 SETTLE 해시를 보여준다 — 이 표가 존재하는 목적(*"관리자가 자기가 요청을 보냈는지 알게 한다"*)이 그 순간 뒤집힌다.

**수정 방향** 판단이 갈리는 지점이라 두 안을 다 적는다.

| 안 | 내용 | 대가 |
|---|---|---|
| A | UNIQUE 를 `[chainEventId, kind]` 로 확장 (**마이그레이션 필요**) | 종류별 첫 요청이 각각 남는다. 원 주석의 의도("첫 것만 남긴다")는 종류 안에서 유지 |
| B | 그대로 두고, P2002 를 삼킬 때 **기존 행의 `kind` 가 다르면 warn** 을 남긴다 (마이그레이션 불필요) | 값싸지만 화면은 여전히 틀린 것을 보여준다 |

**확인 수준** 파일로 확인. SETTLE revert 후 CANCEL 시나리오의 실제 발생 빈도는 판단하지 않았다(추정).

---

## 🟡 DB-10 — `raffle_entries` 를 `userId` 단독으로 조회하는데 그 인덱스가 없다

**위치** `be/prisma/schema.prisma:596` · `be/src/modules/raffle-events/raffle-entries.service.ts:81-106`

`RaffleEntry` 의 인덱스는 `requestId` UNIQUE 와 `@@index([raffleEventId, userId])` 뿐이다. `-205` 의 "내 응모 내역" 은 `where: { userId }` 로만 조회하고 페이지네이션 `count + findMany` 를 함께 돈다 — **선두 컬럼이 `raffleEventId` 라 복합 인덱스를 쓸 수 없어** 두 질의 모두 전체 스캔이다. `raffle_entries` 는 "같은 이벤트 복수 투입 허용"(`schema.prisma:579`)이라 표 중에서 가장 빨리 커지는 축이다.

**수정 방향** **마이그레이션 필요.** `@@index([userId, createdAt])` — 다른 "내 …" 목록들(`bets`·`point_transactions`·`mileage_grants`)이 전부 이 모양을 쓰고 있어 일관적이기도 하다.

**확인 수준** 파일로 확인.

---

## 🟡 DB-11 — replay 가 `chain_events` 를 OFFSET 페이지네이션으로 훑는다 (O(n²))

**위치** `be/src/indexer/replay/replay.service.ts:64,82-89`

```ts
const total = await this.prisma.chainEvent.count();
for (let offset = 0; offset < total; offset += batchSize) {
  const batch = await tx.chainEvent.findMany({
    orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
    skip: offset, take: batchSize,
  });
```

`@@index([blockNumber, logIndex])` 가 정렬은 받쳐 주지만(주석 `:85` 가 그렇게 적었고 맞다), `skip` 은 **건너뛴 행을 실제로 읽고 버린다.** 원장 100만 건이면 마지막 배치가 100만 행을 읽는다. 전체 비용이 건수의 제곱이다.

**수정 방향** 커서 페이지네이션(`cursor` + `skip: 1`, 또는 마지막 `(blockNumber, logIndex)` 를 `where` 로). 인덱스가 이미 정확히 맞아서 **마이그레이션 불필요** — 코드 변경만으로 O(n) 이 된다.

**확인 수준** 파일로 확인.

---

## 🔵 DB-12 — 장기 잔류 조회가 `take` 없이 전량을 훑고 인덱스도 없다

**위치** `be/src/modules/betting-events/betting-events.service.ts:836-853`

```ts
const pendings = await this.prisma.pendingEventMetadata.findMany({
  where: { createdAt: { lt: threshold } },     // pending_event_metadata 에 createdAt 인덱스 없음
  orderBy: { createdAt: 'asc' },               // take 없음
  ...
});
const joined = await this.prisma.bettingEvent.findMany({
  where: { metadataHash: { in: pendings.map(...) } },   // betting_events.metadataHash 인덱스 없음
```

`pending_event_metadata` 는 *"결합 후에도 이 줄은 남는다"*(`schema.prisma:166`) 가 설계라 **단조 증가**한다. 임계 시간을 넘긴 줄은 곧 사실상 전체가 되고, 그 전부를 로드해 `metadataHash` 를 `IN` 절에 넣는다. `betting_events.metadataHash` 에도 인덱스가 없다(UNIQUE 는 `pending` 쪽에만 있다, `schema.prisma:185` vs `:234`).

관리자 전용 화면이라 지금은 아프지 않다. 프로토타입 규모에서 넘길 수 있다면 넘겨도 된다 — 다만 데이터가 단조 증가한다는 점은 기록해 둔다.

**수정 방향** `take` 추가(코드) + 필요 시 `@@index([createdAt])`·`@@index([metadataHash])`(**마이그레이션 필요**). 지금 당장은 `take` 만으로 충분해 보인다.

**확인 수준** 파일로 확인.

---

## 🔵 DB-13 — `users.walletAddress` UNIQUE 는 대소문자를 구분한다. 소문자 정규화는 앱에만 있다

**위치** `be/prisma/schema.prisma:75` · `be/src/modules/auth/auth.service.ts:161`

`walletAddress VARCHAR(42)` 에 평범한 UNIQUE 다. `0xAbC…` 와 `0xabc…` 는 DB 에게 다른 값이다. 지금은 가입 경로가 하나뿐이고 거기서 `.toLowerCase()` 하므로(`auth.service.ts:161`) 실제 위험은 없다. 인덱서(`args.ts:52-62`)와 시드(`seed.ts:68-75`)도 소문자로 맞춘다.

**남는 위험**: 새 쓰기 경로가 생기면서 정규화를 빠뜨리면 같은 지갑의 사용자 두 명이 만들어지고, `bets.walletAddress` 로 대조하는 인덱서 조회가 전부 어긋난다. `bets.@@unique([walletAddress, nonce])`(`schema.prisma:390`)도 같은 성질이다.

**수정 방향** 지금 고칠 필요는 없다고 본다. 고친다면 `CHECK ("walletAddress" = lower("walletAddress"))` 가 가장 값싸다(**마이그레이션 필요**). DB-01 의 CHECK 작업을 할 때 함께 넣는 것을 제안한다.

**확인 수준** 파일로 확인.

---

## 🔵 DB-14 — 355 결과 문서가 이미 제거된 `blockHash` 컬럼을 후속 티켓에 넘기고 있다

**위치** `docs/result/backend/S15P21A503-355-soft-hard-balance-ledger.md` §4-4 · `be/prisma/migrations/20260909020000_drop_unused_charge_block_hash/migration.sql:41`

> **357** 비동기 전송 | `point_transactions.blockHash` 컬럼이 준비돼 있다. 전송 전에 채운다

그 컬럼은 하루 뒤 `drop_unused_charge_block_hash` 가 지웠다. `-357` 결과 문서는 아직 없어서(`docs/result/backend/` 에 파일 없음) 그 티켓 담당자가 이 문장을 그대로 읽을 가능성이 있다. `CLAUDE.md` §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고 차이를 보고한다"* 에 해당한다.

**수정 방향** 355 결과 문서 §4-4 에 358 이 제거했음을 한 줄 덧붙인다. **마이그레이션 불필요.**

**확인 수준** 파일로 확인.

---

## 🔵 DB-15 — 스키마 헤더 주석이 "13테이블" 이라 적혀 있는데 14개다

**위치** `be/prisma/schema.prisma:1` vs `:623-639`

`// ERD v4.3 — 13테이블 + 기구축 원장 2테이블` 인데 `event_finalization_requests` 가 14번으로 추가됐다(본문 섹션 번호도 `// 14.` 로 적혀 있다). 사소하지만 이 주석이 SSOT 를 자처하고 있어(`:3-4`) 적어 둔다.

같은 종류로 `.gitignore:13` 의 `# Prisma Client (be/generated/prisma)` 도 실제 경로(`be/src/generated/prisma`)와 다르다. 패턴 `generated/` 자체는 하위 경로 어디든 걸리므로 **동작에는 문제가 없다.**

**수정 방향** 주석 정정. **마이그레이션 불필요.**

**확인 수준** 파일로 확인.

---

# B. 확인했으나 문제 없음

**스키마 ↔ 마이그레이션 드리프트 — 11개 SQL 을 누적 재구성해 대조했다. 드리프트 0건이다.**

- `users`: `pointBalance` 제거 + 4칸 추가 + `tokenVersion` 까지 스키마와 컬럼 집합·타입·NULL·기본값이 전부 일치
- `bets`·`point_transactions`: 예약/원장 칸, `paymentId` UNIQUE, `blockHash` 제거 모두 일치
- `pending_event_metadata`: `chainEventId` 제거 → `metadataHash` UNIQUE 전환, `chainId`/`txHash` nullable 일치
- `event_finalization_requests`: 컬럼 7개·`requestedAt DEFAULT CURRENT_TIMESTAMP`·`chainEventId` UNIQUE 일치. `updatedAt` 이 없는 것도 스키마와 일치
- 시각 컬럼: 도메인 표는 전부 `TIMESTAMPTZ(3)`, 기구축 원장(`chain_events.observedAt`·`indexer_cursors.updatedAt`)만 `TIMESTAMP(3)` — 스키마에 `@db.Timestamptz` 가 없는 것과 정확히 대응한다
- `migration_lock.toml` = `postgresql`, 손댄 흔적 없음
- CI 가 `prisma migrate diff --from-migrations --to-schema --exit-code` 로 이것을 검사한다(`infra/jenkins/Jenkinsfile.be.ci:127-130`) — 내 수동 대조와 결론이 같다

**`ledger.ts` 의 raw SQL 컬럼명 — 파일 주석의 주장이 사실이다.**
`grep '@map(' schema.prisma | grep -v '@@map'` 이 **0건**이다. 필드 단위 `@map` 이 하나도 없고, 마이그레이션 DDL 의 컬럼도 전부 따옴표 camelCase 다. raw SQL 12개 문장의 컬럼명 21종을 전수 대조했다 — 전부 일치(부록 F).

**`drop_unused_charge_block_hash` — 데이터 손실 없고, 읽던 코드도 없다.**
`grep -rn "blockHash" be/src be/test be/prisma` 결과 `point_transactions.blockHash` 를 읽거나 쓰는 코드가 **한 곳도 없다.** 최종 확정 판정은 `chain_events` 에서 읽는다(`mint-finality.service.ts:159-168`). 마이그레이션이 `IS NOT NULL` 건수를 세어 0이 아니면 중단하는 자기검증(`:23-35`)까지 갖췄다. 되돌리기 파일도 있다.

**`soft_hard_balance` 백필 — 순서와 자기검증이 옳다.**
① 추가 → ② 백필 → ③ 4종 검증(가용액 불변·I1/I2·I4·I5) → ④ `pointBalance` 제거. `RAISE EXCEPTION` 이 마이그레이션 트랜잭션을 되감는다. 백필의 `hardBalance = pointBalance + 미결예약` 논리도 옛 모델(접수가 즉시 차감)과 정합한다. `rollback.sql` 은 전제조건 검사(`softBalance <> 0` 이면 중단)와 `_prisma_migrations` 정리까지 들어 있다.

**FK `onDelete` 전수 — 17개 전부 확인. replay 와 충돌하는 것은 남아 있지 않다.**
RESTRICT 14개 · SET NULL 3개(부록 D). `resetProjections`(`indexer/handlers/index.ts:53-70`)는 자식(`betting_options`) 먼저 삭제하고, `bets`·`ai_contents` 가 붙은 이벤트는 **제외**한다. `event_finalization_requests` 는 FK 를 아예 두지 않아(`schema.prisma:636-638`) replay 를 막지 않는다 — `-263` 이 다룬 문제의 재발을 설계로 차단했다.

**`.gitignore` 정합 — 전부 통과.**
`git ls-files be/src/generated` = **0건**(생성물 미커밋). `*.tsbuildinfo` 추적 0건. `.env` 추적 0건. `.dockerignore` 에 `**/.env`·`**/generated/`·`**/*.tsbuildinfo` 가 들어 있어 이미지에도 굽히지 않는다.

**Dockerfile · 배포 — 구조가 옳다.**
`prisma generate` 는 빌드 스테이지에서 플레이스홀더 URL 로 돈다(연결하지 않는다, `Dockerfile:23-27`). **런타임 이미지에는 마이그레이션 폴더도 Prisma CLI 도 없다** — `migrate deploy` 는 별도 `migration` 타깃의 일회성 컨테이너다(`Dockerfile:31-36`, `infra/deploy/deploy-compose.sh:32-35`). 인스턴스가 여러 개여도 앱 컨테이너가 마이그레이션을 돌리지 않으므로 경합이 없고, 환경별 `deploy-locks` 로 CD 자체가 직렬화된다(`infra/CI-CD.md:396-397`). 런타임은 `USER node`.

**`db-sync.mts` · `prisma.config.ts` — 실패 모드가 명확하다.**
포트 프로브 → `migrate deploy` → `generate` 순서. `dotenv` 가 기존 env 를 덮지 않아 CI 주입값이 이긴다(`db-sync.mts:95-97`). `migrate dev` 가 아니라 `deploy` 라 남의 로컬 데이터를 리셋하지 않는다. 셰도우 DB 는 `prisma.config.ts:13` 이 읽고 `docs/SETUP.md:135-149` 가 수동 생성 절차와 오류 메시지까지 적어 뒀다. 동시 실행은 Prisma 의 어드바이저리 락이 막는다.

**`seed.ts` — 잔액 4칸을 옳게 쓴다.**
`hardBalance` 로 넣는다(`:228,261`) — 옛 `pointBalance` 를 쓰지 않는다. 이유도 적혀 있다(`:238-239`: *"시드 잔액은 체인에 이미 있다고 가정하는 값이라 베팅·인출 양쪽에 쓸 수 있어야 하고, Soft 로 넣으면 인출이 막힌다"*). 비밀번호는 `../src/modules/auth/password` 의 `hashPassword`/`verifyPassword` 를 **그대로 import** 해서 쓰고, DB 를 건드리기 전에 왕복 검증까지 한다(`:199-201`) — 복사본 어긋남이 구조적으로 불가능하다. `TRUNCATE … RESTART IDENTITY` 로 멱등하다. `chainEventId` 는 `seed-N` 접두사로 온체인 숫자와 충돌을 피한다.

**Prisma 7 규칙 준수.**
`generator client { provider = "prisma-client" }`(v7 형식), `datasource` 에 `url` 없음(`prisma.config.ts` 가 공급), `PrismaService`·`seed.ts` 모두 `PrismaPg` 드라이버 어댑터 사용. `be/.claude/skills/prisma-upgrade-v7` 의 요구를 모두 만족한다.

**`bets` 의 `(walletAddress, nonce)` UNIQUE 는 인덱서 조회를 정확히 받쳐 준다.**
`indexer/handlers/bet.ts:50-52` 의 `findBet(walletAddress, nonce)` 가 유니크 인덱스를 그대로 탄다. `take: 2` 로 모호성까지 탐지한다.

---

# C. 다른 영역에 넘길 의심점

1. **`confirmToHard`·`clawbackSoft` 가 `chargeId` 의 소유자를 검증하지 않는다** (→ 잔액/원장 담당)
   `ledger.ts:215-221,262-266` 의 `WHERE c."id" = ${chargeId} AND u."id" = ${userId}` 에 `c."userId" = ${userId}` 조건이 없다. 호출자가 잘못된 짝을 넘기면 **다른 사용자의 `softGranted` 만큼** 이 사용자의 Soft 가 깎인다. 지금은 호출자가 인덱서 하나뿐이고 거기서 짝이 맞지만, 355 결과 문서 §4-3 이 *"356·359 가 붙일 때 계약이 어긋나면 그때 드러난다"* 로 열어 둔 자리다.

2. **`releaseReservation`/`consumeReservation` 의 두 문장 사이 경합** (→ 동시성 담당)
   `UPDATE users … FROM bets b`(`ledger.ts:489-494`) 와 `tx.bet.update({ reservedSoft: 0, reservedHard: 0 })`(`:495-498`)가 별개 문장이다. 동시 트랜잭션 둘이 같은 베팅에 해제를 걸면, PostgreSQL 의 EvalPlanQual 재평가가 `users` 대상 행은 최신으로 갱신하지만 조인된 `bets` 행은 원래 스냅샷에서 읽을 수 있다 — 같은 `reservedHard` 를 **두 번 빼는** 경로로 보인다(추정, 실측하지 않았다). 함수 주석은 *"멱등하다"* 로 단언한다. DB-01 의 CHECK 가 있으면 이것이 조용히 지나가지 않고 즉시 터진다.

3. **`tx_batches` 의 `CONFIRMED` 전이 부재 → 인덱스 선택도가 함께 나빠진다** (→ 릴레이어 담당, 이미 확정된 사실 #4)
   `@@index([status, createdAt])` 는 `status` 값 분포가 고르다는 전제 위에 있다. `SUBMITTED` 가 무한히 쌓이면 그 값의 선택도가 1에 수렴해 인덱스가 사실상 무력해진다. 데이터 계층에서 할 일은 없고, 상태 전이가 붙으면 자연히 해소된다.

4. **`recordSentTx` 가 `updatedAt` 을 밀어 복구 판정을 늦춘다** (→ 충전/인출 담당)
   `recoverStrandedWithdrawals`·`recoverUnsentCharges` 가 `updatedAt <=` 로 후보를 고르는데(DB-06 참조), `releaseReservation` 이 `REQUESTED` 줄의 `reservedHard` 를 0 으로 쓰면 `@updatedAt` 이 갱신돼 임계 시간이 다시 시작된다. 문서(`withdrawals.service.ts:380-382`)는 *"고정값이면 한 번 임계를 넘긴 줄이 매 틱 영원히 후보가 된다"* 를 이유로 `updatedAt` 을 택했다 — 의도된 백오프이므로 버그는 아니지만, **의도하지 않은 갱신도 같은 효과를 낸다**는 점은 그 담당자가 판단할 사항이다.

5. **`ai_contents` 의 `eventKey`/`ownerKey` 파생 컬럼을 애플리케이션이 채운다** (→ AI 연동 담당)
   `schema.prisma:144-146` 이 *"INSERT 시 애플리케이션이 채운다"* 라고 적었지만 DB 기본값은 `0` 이고 트리거도 없다. 채우기를 빠뜨리면 UNIQUE 가 **모든 행을 같은 키로** 보아 두 번째 INSERT 부터 실패한다. 실패가 시끄러운 쪽이라 조용한 사고는 아니다.

---

# D. 부록 1 — 테이블별 FK `onDelete` 표와 replay 삭제 가능 여부

전부 `20260826080647_init_ledger`·`20260831060349_erd_v43` 에서 확인했다. 이후 마이그레이션에서 FK 추가·변경은 **없다**.

| 자식 표 | 컬럼 | 부모 | ON DELETE | ON UPDATE | replay `resetProjections` 영향 |
|---|---|---|---|---|---|
| `ai_contents` | `eventId` | `betting_events` | **SET NULL** | CASCADE | 지웠다면 `eventId` 가 조용히 NULL 이 된다 → **그래서 `aiContents: { none: {} }` 로 제외한다** |
| `ai_contents` | `userId` | `users` | **SET NULL** | CASCADE | 해당 없음 (users 는 지우지 않는다) |
| `pending_event_metadata` | `createdBy` | `users` | RESTRICT | CASCADE | 해당 없음 |
| `betting_events` | `createdBy` | `users` | RESTRICT | CASCADE | 부모가 users 라 이벤트 삭제를 막지 않는다 |
| `betting_options` | `eventId` | `betting_events` | RESTRICT | CASCADE | 🔴 **막는다** → `deleteMany({})` 로 **먼저 지운다**(`index.ts:55`) |
| `bets` | `eventId` | `betting_events` | RESTRICT | CASCADE | 🔴 **막는다** → `bets: { none: {} }` 로 제외(`-263` 이 해결한 것) |
| `bets` | `userId` | `users` | RESTRICT | CASCADE | 해당 없음 |
| `bets` | `batchId` | `tx_batches` | **SET NULL** | CASCADE | 해당 없음. 배치 삭제 시 대기열로 자동 복귀 |
| `point_transactions` | `userId` | `users` | RESTRICT | CASCADE | 해당 없음 |
| `mileage_grants` | `betId` | `bets` | RESTRICT | CASCADE | bets 를 지우지 않으므로 무관 |
| `mileage_grants` | `userId` | `users` | RESTRICT | CASCADE | 해당 없음 |
| `raffle_events` | `createdBy` | `users` | RESTRICT | CASCADE | 오프체인, replay 무관 |
| `raffle_prizes` | `raffleEventId` | `raffle_events` | RESTRICT | CASCADE | 오프체인 |
| `raffle_entries` | `raffleEventId` | `raffle_events` | RESTRICT | CASCADE | 오프체인 |
| `raffle_entries` | `userId` | `users` | RESTRICT | CASCADE | 오프체인 |
| `raffle_winners` | `raffleEventId` | `raffle_events` | RESTRICT | CASCADE | 오프체인 |
| `raffle_winners` | `userId` | `users` | RESTRICT | CASCADE | 오프체인 |
| **`event_finalization_requests`** | — | — | **FK 없음** | — | 🟢 **의도적 부재.** RESTRICT 면 replay 를 다시 멈추고 CASCADE 면 DB 소유 데이터가 날아간다 (`schema.prisma:636-638`). 대신 DB-07 의 부작용이 생긴다 |

**결론**: `-263` 이 다룬 `bets` FK 외에 replay 를 막는 FK 는 **남아 있지 않다.** 남은 위험은 FK 가 아니라 `ai_contents` 의 SET NULL 인데, 그 표에 행이 있는 이벤트를 아예 삭제 대상에서 빼는 것으로 이미 봉쇄돼 있다.

---

# E. 부록 2 — 쿼리 패턴 ↔ 인덱스 대조표

`✅` 인덱스가 받친다 · `⚠️` 접두사만 걸린다(부분 활용) · `❌` 인덱스 없음

| 파일:줄 | where / orderBy | 사용 가능한 인덱스 | 판정 |
|---|---|---|---|
| **`relayer.service.ts:457`** | `status=QUEUED, batchId IS NULL, reservedSoft=0, event.status=OPEN` / `createdAt asc` `take` | 없음 (`[eventId,status,batchId]` 는 선두 불일치) | ❌ **DB-02** |
| **`relayer.service.ts:399`** | 위와 같음 + `event.status=CLOSED` / `createdAt asc` `take` | 없음 | ❌ **DB-02** |
| **`relayer.service.ts:289`** | `status=QUEUED, batchId IS NULL, deadline<=t` / **`take` 없음** | 없음 | ❌ **DB-03** |
| `relayer.service.ts:186` | `status=SUBMITTED, submittedAt<=t` / orderBy 없음 `take:20` | `tx_batches[status, createdAt]` 접두사 | ⚠️ orderBy 부재는 릴레이어 담당(확정 사실 #4) |
| `relayer.service.ts:130` | `status=BUILDING` | `tx_batches[status, createdAt]` 접두사 | ✅ |
| `relayer.service.ts:155,266` | `batchId IN (…), status=QUEUED` | `bets[batchId]` | ✅ |
| `relayer.service.ts:343` | `status=OPEN, closesAt<=t` | `betting_events[status, closesAt]` | ✅ |
| **`point-transactions.service.ts:513`** | `direction=CHARGE, status=PAID, txHash IS NULL, updatedAt<=t` / `updatedAt asc` | 없음 | ❌ **DB-06** |
| **`withdrawals.service.ts:396`** | `direction=WITHDRAW, status=REQUESTED, txHash IS NULL, updatedAt<=t` / `updatedAt asc` | 없음 | ❌ **DB-06** |
| **`mint-finality.service.ts:85`** | `direction=CHARGE, status=PAID, chainId=N, txHash NOT NULL, logIndex NOT NULL` / `createdAt asc` | 없음 | ❌ **DB-06** |
| `point-transactions.service.ts:639` (-205) | `userId, direction?, status?, q?` / `createdAt desc` + `count` | `point_transactions[userId, createdAt]` | ✅ |
| `withdrawals.service.ts:301` (-205) | `userId, direction=WITHDRAW` / `createdAt desc` + `count` | 위와 같음 | ⚠️ `direction` 은 인덱스 밖 필터. 실용상 문제 없음 |
| `point-transactions.service.ts:306` · `withdrawals.service.ts:350` | `id, userId, direction` | PK | ✅ |
| `transfer.ts:164` | `userId, direction, status, chainId, txHash, logIndex IS NULL` | `[userId, createdAt]` 접두사 | ⚠️ 한 사용자 범위라 충분 |
| `transfer.ts:191` | `userId, direction, status, amount, logIndex IS NULL` / `createdAt asc` | `[userId, createdAt]` | ✅ |
| `withdraw.ts:86,118` | `userId, direction, nonce, status` | `[userId, createdAt]` 접두사 | ⚠️ 인덱스보다 **UNIQUE 부재가 문제** → **DB-04** |
| `bet.ts:50` | `walletAddress, nonce` `take:2` | `bets @@unique([walletAddress, nonce])` | ✅ |
| `bets.service.ts:529` | `eventId, walletAddress` | `bets @@unique([eventId, walletAddress])` | ✅ |
| `bets.service.ts:264` · `betting-events.service.ts:402` | `eventId, status(IN)` groupBy `optionIndex` | `bets[eventId, status, batchId]` | ✅ |
| `claims.service.ts:268,275` (-205) | `userId, status?` / `createdAt desc` + `count` | `bets[userId, createdAt]` | ✅ |
| `claims.service.ts:315` | `userId, status=CONFIRMED, event.status=SETTLED` | `bets[userId, createdAt]` 접두사 | ⚠️ 주석이 이미 규모 한계를 인정(`:305-307`) |
| `ledger.ts:286,565` | `userId, status=QUEUED, reservedSoft>0` / `createdAt desc` · `deadline asc` | `bets[userId, createdAt]` 접두사 | ⚠️ 355 문서 §4-3 #4 가 *"실측 전이라 인덱스를 넣지 않았다"* 로 명시 |
| `betting-events.service.ts:320,321` | `status/closesAt 필터` / `createdAt desc` + `count` | `[status, closesAt]` 또는 `[createdAt]` (택1) | ⚠️ 플래너가 하나만 쓴다. 규모상 허용 |
| **`betting-events.service.ts:836`** | `createdAt < t` / `createdAt asc`, **`take` 없음** | 없음 | ❌ **DB-12** |
| **`betting-events.service.ts:850`** | `metadataHash IN (…)` | 없음 | ❌ **DB-12** |
| `betting-events.service.ts:707` | `chainEventId IN (…)` | `event_finalization_requests` UNIQUE | ✅ |
| **`raffle-entries.service.ts:82,105`** (-205) | `userId` / `createdAt desc` + `count` | 없음 (`[raffleEventId, userId]` 선두 불일치) | ❌ **DB-10** |
| `raffle-events.service.ts:237,243` · `raffle-draw.service.ts:150` | `raffleEventId (, userId)` aggregate/groupBy | `raffle_entries[raffleEventId, userId]` | ✅ |
| `raffle-events.service.ts:228` | `raffleEventId` / `id asc` | ⚠️ `raffle_winners` 는 `@@unique([raffleEventId, userId])` 만 — 접두사로 걸린다 | ⚠️ |
| `raffle-events.service.ts:119,120` | `status/closesAt` / `createdAt desc` + `count` | `raffle_events[status, closesAt]` | ⚠️ 정렬은 못 받친다. 규모상 허용 |
| `users.service.ts:105,119` (-205) | `userId` / `createdAt desc` + `count` | `mileage_grants[userId, createdAt]` | ✅ |
| **`replay.service.ts:83`** | — / `blockNumber asc, logIndex asc` **`skip: offset`** | `chain_events[blockNumber, logIndex]` (정렬만) | ⚠️ 인덱스는 맞으나 OFFSET 이 O(n²) → **DB-11** |
| `mint-finality.service.ts:159` | `chainId_txHash_logIndex` | `chain_events` UNIQUE | ✅ |
| `indexer.service.ts:180` | `createMany skipDuplicates` | `chain_events` UNIQUE | ✅ |
| `indexer/handlers/index.ts:58` | `bets none, aiContents none` (replay 1회) | 없음 | 🟢 replay 전용 1회라 무관 |

**페이지네이션 비용 총평**: `-205` 계열 API 5종은 전부 `count + findMany` 를 병렬로 돈다. `count` 는 인덱스가 있어도 매칭 행 전체를 세므로 페이지 수가 커질수록 비용이 커지지만, 사용자 스코프(`userId`)로 좁혀지는 4종은 규모가 작아 문제가 아니다. **인덱스가 없는 `raffle_entries`(DB-10) 하나만 실제 위험이다.**

---

# F. 부록 3 — `ledger.ts` 의 raw SQL 컬럼명 ↔ 실제 DDL 대조표

`ledger.ts` 헤더 주석(`:47-48`)의 주장 — *"이 스키마에는 `@map` 이 없어서 DB 컬럼도 `"hardReserved"` 다"* — 을 검증했다. **`grep '@map(' be/prisma/schema.prisma | grep -v '@@map'` = 0건.** 필드 단위 `@map` 이 하나도 없다. 아래는 12개 raw 문장에 등장하는 식별자 전수다.

| # | `ledger.ts` 위치 | 함수 | 사용 식별자 | 실제 DDL 정의 위치 | 일치 |
|---|---|---|---|---|---|
| 1 | `:150-157` | `grantSoft` | `"users"` | `erd_v43:11` `CREATE TABLE "users"` | ✅ |
| 2 | | | `"softBalance"` | `soft_hard_balance:39` `"softBalance" BIGINT NOT NULL DEFAULT 0` | ✅ |
| 3 | | | `"id"` | `erd_v43:12` `"id" BIGSERIAL` | ✅ |
| 4 | | | `"point_transactions"` | `erd_v43:130` | ✅ |
| 5 | | | `"userId"` | `erd_v43:132` `"userId" BIGINT NOT NULL` | ✅ |
| 6 | | | `"direction"` | `erd_v43:133` `VARCHAR(20)` | ✅ |
| 7 | | | `"status"` | `erd_v43:135` `VARCHAR(30)` | ✅ |
| 8 | `:216-220` | `confirmToHard` | `"softGranted"` | `soft_hard_balance:49` `"softGranted" BIGINT NOT NULL DEFAULT 0` | ✅ |
| 9 | | | `"hardBalance"` | `soft_hard_balance:40` | ✅ |
| 10 | `:262-266` | `clawbackSoft` | `"softBalance"`·`"softGranted"` | 위와 같음 | ✅ |
| 11 | `:347-370` | `reserveForBet` | `"hardReserved"` | `soft_hard_balance:42` `"hardReserved" BIGINT NOT NULL DEFAULT 0` | ✅ |
| 12 | | | `"softReserved"` | `soft_hard_balance:41` | ✅ |
| 13 | | | `"bets"` | `erd_v43:103` | ✅ |
| 14 | | | `"reservedHard"` (bets) | `soft_hard_balance:46` `"reservedHard" BIGINT NOT NULL DEFAULT 0` | ✅ |
| 15 | | | `"reservedSoft"` (bets) | `soft_hard_balance:45` | ✅ |
| 16 | `:399-402` | `reserveForWithdraw` | `"hardReserved"`·`"hardBalance"` | 위와 같음 | ✅ |
| 17 | `:434-438` | `consumeReservation` (BET) | `"hardBalance"`·`"hardReserved"`·`b."reservedHard"`·`b."userId"` | `erd_v43:107`·`soft_hard_balance:46` | ✅ |
| 18 | `:448-452` | `consumeReservation` (WITHDRAW) | `p."reservedHard"` | `soft_hard_balance:50` `point_transactions."reservedHard"` | ✅ |
| 19 | `:489-493` | `releaseReservation` (BET) | `"hardReserved"`·`"softReserved"`·`b."reservedHard"`·`b."reservedSoft"` | 위와 같음 | ✅ |
| 20 | `:507-510` | `releaseReservation` (WITHDRAW) | `p."reservedHard"`·`p."userId"` | 위와 같음 | ✅ |
| 21 | 전체 | — | `"blockHash"` 사용 | **사용하지 않음** — `drop_unused_charge_block_hash` 와 충돌 없음 | ✅ |

**결론: 21종 전부 일치. 런타임에 컬럼을 못 찾는 문장은 없다.**

⚠️ 다만 355 결과 문서 §4-5 가 *"정책 문서는 `hard_reserved`(snake_case) 라 적었는데 실제는 `"hardReserved"`"* 라고 기록했다 — **354 정책 문서 쪽이 아직 안 고쳐졌을 수 있다.** 그 문서를 보고 새 raw SQL 을 쓰는 사람이 나오면 정확히 이 주석이 경고한 런타임 실패가 난다. 문서 정정 여부는 354·355 담당자가 확인할 사항이다.

⚠️ 그리고 이 표가 유효한 것은 **`@map` 이 없는 동안뿐이다.** 누군가 `@map("hard_reserved")` 를 추가하면 `pnpm typecheck` 도 `pnpm lint` 도 통과하고 21개 문장이 전부 런타임에 깨진다. 이것이 DB-01 에서 CHECK 를 제안한 것과 같은 종류의 위험이고, 355 문서 §4-3 #1 이 잔여 위험으로 남긴 항목이다.

---

## 실행하지 못한 검증

읽기 전용 제약에 따라 아래는 **수행하지 않았다.**

- `prisma migrate diff` / `prisma validate` — 드리프트는 11개 SQL 을 손으로 누적 재구성해 대조했다. CI 가 같은 검사를 하고 있으므로(`Jenkinsfile.be.ci:127-130`) 실제 결과와 어긋날 가능성은 낮다고 본다
- `EXPLAIN ANALYZE` — 부록 E 의 인덱스 판정은 인덱스 정의와 질의 형태의 정적 대조다. 실제 플래너 선택은 통계에 따라 다를 수 있다
- 마이그레이션 실행 · 시드 실행 · 테스트 실행
- DB-01 의 음수 잔액 전파, DB-04 의 이중 확정, DB-05 의 인덱서 정지, C-2 의 EvalPlanQual 경합 — 전부 **코드 독해에 의한 추정**이며 재현하지 않았다

## 우선순위 제안

**마이그레이션이 필요한 것** (묶어서 한 티켓으로 처리 가능): DB-01(CHECK) · DB-04(인출 논스 UNIQUE) · DB-02(릴레이어 인덱스) · DB-06(복구 스캔 인덱스) · DB-10(응모 인덱스) · DB-09-A(선택 시)

**코드만 고치면 되는 것**: DB-03(`take` 추가) · DB-05(int64 상한) · DB-07·DB-08(시드) · DB-11(커서 페이지네이션) · DB-12(`take`)

**문서만**: DB-14 · DB-15 · 부록 F 의 354 정책 문서 정정
