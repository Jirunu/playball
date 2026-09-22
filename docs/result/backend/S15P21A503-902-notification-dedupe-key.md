# S15P21A503-902 결과 — 알림 중복 방지 유니크 키 강화

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-902](https://ssafy.atlassian.net/browse/S15P21A503-902) · [BE] 알림 중복 방지 유니크 키 강화 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다. |
| 브랜치 | `feature/S15P21A503-902-notification-dedupe-key` |
| 계획서 | [`docs/plan/backend/S15P21A503-902-notification-dedupe-key.md`](../../plan/backend/S15P21A503-902-notification-dedupe-key.md) |

**한 줄 결과** — `notifications` 에 컬럼 `dedupeKey` 와 4열 유니크 제약을 넣고, 적재를 전부 `ON CONFLICT DO NOTHING` 으로 바꿨다. 다섯 알림 유형이 모두 replay·동시 실행에서 중복되지 않으면서, 베팅 재활용으로 **정상적으로 두 번 생기는 알림은 그대로 남는다.**

---

## §0 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **알림 적재** | `notifications` 표에 줄 하나를 넣는 것. 문구는 담지 않고 `type`·`targetId` 만 남긴다 — 화면이 그걸로 문장을 만든다 |
| **적재 지점** | 알림을 넣는 코드 자리. 인덱서·릴레이어·워커 등 **7곳**에 흩어져 있다 |
| **상태 전이 가드** | *"실제로 상태가 바뀐 경우에만 알림을 넣는다"* 는 if 문. 지금까지 중복을 막던 **유일한** 장치였다 |
| **replay** | 체인 로그를 처음부터 다시 훑어 DB 를 재구축하는 것. 같은 로그가 핸들러에 **두 번** 들어온다 |
| **자연키** | 그 조합이 같으면 반드시 같은 사건이라는 뜻의 컬럼 묶음 |
| **베팅 재활용** | 거절된 베팅에 다시 걸 때, 새 행을 만들지 않고 **그 행을 제자리에서 되살리는** 것 (S15P21A503-315) |
| **P2002** | Prisma 가 유니크 제약 위반에 던지는 오류 코드 |

---

## §1 왜 했나

알림 표에는 중복을 막는 제약이 **하나도 없었다.** `-870` 이 일부러 그렇게 두고, 중복 방지를 적재 지점의 상태 전이 가드에 맡겼다. 적재 경로 5종이 모두 붙은 지금 그 가드들을 전부 훑어보니:

- 가드 자체는 맞게 짜여 있지만 **전부 애플리케이션 계층**에 있다
- 그중 **3곳은 조건부가 아니다**(읽고-나서-쓰기) — 동시 실행에서 샌다
- 앞으로 추가될 적재 지점이 가드를 빠뜨려도 **아무도 알려 주지 않는다**

사용자에게 중복 알림은 고장 신호다. 베팅 거절 알림이 두 번 오면 **베팅이 두 건 거절된 줄 안다.** 마지막 방어선을 DB 로 내렸다.

---

## §2 구조 — 무엇이 어디에 생겼나

### 2-1 바뀐 것 한눈에

```
be/
├── prisma/
│   ├── schema.prisma                      ← dedupeKey 컬럼 + 4열 @@unique
│   └── migrations/
│       └── 20260922113000_notification_dedupe_key/
│           └── migration.sql              ← 신규. 컬럼 → 백필 → 중복정리 → 인덱스
│
├── src/
│   ├── notifications/notification-log.ts  ← 🔴 create → createMany({skipDuplicates})
│   │
│   ├── indexer/handlers/
│   │   ├── bet.ts                         ← BET_REJECTED 에 dedupeKey 전달
│   │   └── settle.ts                      ← 일괄 적재에 skipDuplicates
│   │
│   ├── relayer/relayer.service.ts         ← BET_REJECTED 에 dedupeKey 전달
│   └── modules/nft/nft-generation.worker.ts ← 고아 정리 일괄 적재에 skipDuplicates
│
└── test/
    ├── notification-log.integration-spec.ts   ← 중복 방지 5개 추가
    └── bet-confirm-reject.integration-spec.ts ← 재활용 회귀 1개 추가
```

단위 스펙 6개는 목 형태(`create` → `createMany`)를 따라간 것뿐이다.

### 2-2 🔴 알림 유형 5종의 키 의미 — 검증 결과

이 티켓의 완료 기준 중 *"전체 알림 유형의 키 의미를 검증하고"* 에 해당한다. 티켓이 제안한 `(userId, type, targetId)` 가 **5종 중 4종에만** 자연키였다.

| type | `targetId` 가 가리키는 표 | 같은 3튜플이 **정상적으로** 두 번? | 판정 |
|---|---|---|---|
| `EVENT_CANCELLED` | `betting_events` | 이벤트는 한 번만 취소. `bets` 의 `@@unique([eventId, walletAddress])` 로 사용자당 1건 | ✅ 자연키 |
| `CHARGE_FAILED` | `point_transactions` | `FAILED` 는 종결 상태. 재충전은 새 줄 | ✅ 자연키 |
| `WITHDRAWAL_FAILED` | `point_transactions` | 위와 같다 | ✅ 자연키 |
| `NFT_GENERATION_FAILED` | `nft_mints` | 재업로드는 `nftMint.create` 로 **새 행** | ✅ 자연키 |
| `BET_REJECTED` | `bets` | **그렇다 — 재활용이 같은 행을 되살린다** | ❌ **자연키 아님** |

#### `BET_REJECTED` 가 깨지는 이유

`bets` 에 `@@unique([eventId, walletAddress])` 가 걸려 있어, 거절된 사용자가 같은 경기에 다시 걸면 `bets.service.ts` 의 `insertOrRecycleBet` 이 **그 행을 제자리에서 재활용**한다. `bets.id` 가 그대로다.

```
bets.id=42  REJECTED  → 알림 (userId=7, BET_REJECTED, 42)   ← 첫 거절
            ↓ 같은 경기에 재베팅 (재활용 · id 그대로 · 논스만 새 값)
bets.id=42  QUEUED
            ↓ 다시 거절
bets.id=42  REJECTED  → 알림 (userId=7, BET_REJECTED, 42)   ← 중복이 아니다
```

3튜플에 유니크를 걸면 **두 번째 알림이 조용히 사라지고**, 사용자는 새로 건 베팅이 말없이 없어진 것을 본다 — `-871` 이 막으려던 증상 그대로다.

**가르는 값은 `nonce` 다.** 재활용은 논스를 반드시 새 값으로 덮는다(같은 논스를 두 번 서명할 수 없다). 그래서 논스가 *"몇 번째 시도인가"* 를 가리킨다.

> 📌 계획서 단계에서 이 사실을 보고하고 **A안(컬럼 추가)** 승인을 받은 뒤 구현했다.

### 2-3 적재 지점 7곳과 가드 — 지금 상태

**가드는 하나도 지우지 않았다.** 불필요한 INSERT 자체를 줄이는 값이 있고, DB 제약은 대체재가 아니라 마지막 방어선이다.

| # | 위치 | type | 가드가 조건부인가 | 제약이 덮는가 |
|---|---|---|---|---|
| 1 | `indexer/handlers/bet.ts` | `BET_REJECTED` | ❌ 읽고-나서-쓰기 | ✅ |
| 2 | `relayer/relayer.service.ts` | `BET_REJECTED` | ✅ | ✅ |
| 3 | `indexer/handlers/settle.ts` | `EVENT_CANCELLED` | ❌ 읽고-나서-쓰기 | ✅ |
| 4 | `charge-mint.worker.ts` | `CHARGE_FAILED` | ❌ 조건 없음 | ✅ |
| 5 | `charge-recovery.service.ts` | `CHARGE_FAILED` | ✅ | ✅ |
| 6 | `withdrawals.service.ts` | `WITHDRAWAL_FAILED` | ✅ | ✅ |
| 7 | `nft-generation.worker.ts` | `NFT_GENERATION_FAILED` | ✅ (+고아 정리 일괄) | ✅ |

조건부가 아닌 3곳(1·3·4)은 **세 파일의 기존 주석이 이미 그 사실을 인정하고 있었다.** 이제 그 셋이 새어도 DB 가 받는다.

### 2-4 적재가 지나는 길

```
                      ┌─ 단건 ─→ appendNotification()  ─┐
적재 지점 7곳 ────────┤                                  ├─→ notification.createMany
                      └─ 일괄 ─→ (settle.ts · nft 고아)  ┘      { skipDuplicates: true }
                                                                        │
                                                          ON CONFLICT DO NOTHING
                                                                        ↓
                                    @@unique([userId, type, targetId, dedupeKey])
```

일괄 경로 2곳은 사람 수만큼 왕복하지 않으려고 `appendNotification` 을 우회한다. 그래서 `skipDuplicates` 를 **각자 직접** 붙였다.

---

## §3 코드 — 파일별로 무엇을 왜

### 3-1 `be/prisma/schema.prisma`

```prisma
dedupeKey String @default("") @db.VarChar(78)

@@unique([userId, type, targetId, dedupeKey])
```

- **`''` 기본값이지 nullable 이 아니다.** PostgreSQL 은 유니크 인덱스에서 NULL 을 서로 다르게 보므로, nullable 로 두면 그 줄들에 제약이 **아무것도 걸리지 않는다.** 빈 문자열이 *"3튜플이 곧 자연키"* 를 뜻한다.
- 폭 `VarChar(78)` 은 `bets.nonce` 와 같다.
- 컬럼 주석에 재활용 시나리오를 그대로 적어 뒀다 — 다음 사람이 *"왜 4열이지"* 에서 멈추지 않도록.

### 3-2 `be/prisma/migrations/20260922113000_notification_dedupe_key/migration.sql`

**순서가 전부다.** 유니크 인덱스는 기존 중복이 남아 있으면 실패한다.

```sql
BEGIN;
-- 1) 컬럼 추가 (기존 행은 전부 '')
ALTER TABLE "notifications" ADD COLUMN "dedupeKey" VARCHAR(78) NOT NULL DEFAULT '';

-- 2) 기존 BET_REJECTED 는 id 를 키로 → 서로 충돌하지 않게
UPDATE "notifications" SET "dedupeKey" = "id"::text WHERE "type" = 'BET_REJECTED';

-- 3) 나머지 네 종류의 실제 중복 제거 (가장 오래된 줄만 남긴다)
DELETE FROM "notifications" a USING "notifications" b
WHERE a."id" > b."id" AND a."userId" = b."userId" AND a."type" = b."type"
  AND a."targetId" = b."targetId" AND a."dedupeKey" = b."dedupeKey";

-- 4) 제약
CREATE UNIQUE INDEX "notifications_userId_type_targetId_dedupeKey_key" ...
COMMIT;
```

#### 🔴 `BEGIN`/`COMMIT` 이 반드시 필요하다 — Prisma 는 마이그레이션을 트랜잭션으로 감싸지 않는다

실험으로 확인했다(§4-2). 앞 문장이 성공하고 뒤 문장이 실패하면 **앞 문장은 커밋된 채 남는다.** 감싸지 않으면 둘이 터진다.

| 상황 | 감싸지 않으면 | 감싸면 |
| --- | --- | --- |
| **4)가 실패할 때** | 1~3)만 적용된 반쪽 상태. 제약은 없는데 **3)의 DELETE 는 이미 실행됐다** — 되돌릴 수 없는 삭제만 하고 얻은 것이 없다. `_prisma_migrations` 에 실패 기록이 남아 이후 배포가 전부 막힌다 | 전부 롤백. DB 는 손대기 전 그대로 |
| **동시 INSERT** | 1)의 `ACCESS EXCLUSIVE` 락이 그 문장에서 바로 풀려, 3)과 4) 사이에 **아직 교체되지 않은 구버전 백엔드**가 중복을 넣으면 4)가 실패한다 | 락이 4)까지 유지돼 **그 창 자체가 사라진다** |

두 번째가 실제로 열리는 창인 이유는 배포 순서다 — `infra/deploy/deploy-compose.sh` 는 마이그레이션 컨테이너를 **먼저** 돌리고 백엔드 컨테이너를 **나중에** 교체한다.

PostgreSQL 은 DDL 도 트랜잭션 안에서 롤백되므로 이 방법이 통한다.

**2가 필요한 이유** — 기존 `BET_REJECTED` 알림이 어느 시도(논스)의 것이었는지는 재활용이 `bets.nonce` 를 이미 덮어써서 **되짚을 수 없다.** `''` 로 두면 3)이 재활용으로 정상 생긴 알림을 지운다. `id::text` 로 채우면 전부 고유해져 한 줄도 잃지 않고, 앞으로 들어오는 줄은 논스를 쓰므로 겹치지 않는다.

**3이 오래된 줄을 남기는 이유** — `id` 오름차순이 곧 시간순(BIGSERIAL)이라 목록 커서(`-876`)의 순서가 흔들리지 않는다. 한쪽만 읽은 상태였다면 읽은 쪽(먼저 온 줄)이 남아 안 읽음 개수도 늘지 않는다.

### 3-3 `be/src/notifications/notification-log.ts` — 🔴 이 티켓의 중심

```ts
await tx.notification.createMany({
  data: [{ ...input, dedupeKey: input.dedupeKey ?? '' }],
  skipDuplicates: true,
});
```

**`create` 를 그대로 두고 제약만 걸면 안 된다.** 중복에서 P2002 가 나면 PostgreSQL 은 **에러가 난 트랜잭션 전체를 abort** 시킨다. 이 함수는 호출자의 트랜잭션 안에서 도므로, 알림만 막히는 게 아니라 **그것을 감싼 상태 전이까지 롤백된다** — 베팅이 `REJECTED` 로 못 가고 잔액 해제도 되돌아간다. **제약을 거는 것보다 나쁜 상태다.**

`createMany` 는 `ON CONFLICT DO NOTHING` 을 내보내 에러 없이 0건으로 끝난다. 그래서 제약과 이 호출 형태는 **반드시 같이 간다.** 한 건짜리 `data` 배열이 어색해 보여도 되돌리면 안 되고, `notification-log.integration-spec.ts` 가 그 회귀를 잡는다.

`dedupeKey` 는 **선택 인자**라 호출자 7곳 중 5곳은 한 글자도 바뀌지 않았다.

### 3-4 `bet.ts` · `relayer.service.ts` — `BET_REJECTED` 두 곳

둘 다 `dedupeKey` 에 그 시도의 논스를 넘긴다. **조회가 늘지 않는다** — 릴레이어는 바로 위 `isNonceUsed` 가 이미 그 값을 쓰고, 인덱서는 논스로 행을 찾았다.

인덱서에서 `bet.nonce` 가 아니라 `args.nonce` 를 쓴 것은 의도다. `findBet` 이 `where: { nonce }` 로 그 값을 써서 행을 찾았으므로 **저장값과 같음이 보장되고**, 공용 `BetRow` 에 칸을 늘리지 않아도 된다(확정 핸들러도 같은 타입을 쓴다).

### 3-5 `settle.ts` · `nft-generation.worker.ts` — 일괄 경로 2곳

둘 다 참가자/고아가 여럿일 때 왕복을 줄이려고 `createMany` 를 직접 쓴다. 각각 `skipDuplicates: true` 를 붙였다. **없으면 replay 때 P2002 가 인덱서 트랜잭션 또는 고아 정리 전체를 죽인다** — 터질 때 죽는 것이 알림이 아니라 그 처리 전부다.

### 3-6 테스트

| 파일 | 추가한 것 |
|---|---|
| `test/notification-log.integration-spec.ts` | 같은 키 2회 → 1건 · 사람이 다르면 각자 · `dedupeKey` 다르면 2건 · 같으면 1건 · **중복 적재가 트랜잭션을 죽이지 않는다** |
| `test/bet-confirm-reject.integration-spec.ts` | **재활용 후 재거절 → 알림 2건** (이 티켓의 회귀 방지선) |

마지막 둘이 핵심이다. `create` 로 되돌리면 트랜잭션 스펙만 깨지고, 3튜플 유니크로 되돌리면 재활용 스펙만 깨진다.

> ⚠️ 재활용 스펙을 쓰다 알게 된 것 — 픽스처 `betRejected()` 의 `txHash` 기본값이 **이벤트명 해시로 고정**이라, 같은 종류의 로그를 두 번 emit 하면 `chain_events` 의 `@@unique([chainId, txHash, logIndex])` 가 **핸들러에 닿기 전에** 두 번째를 삼킨다. 실제로는 재베팅이 별도 트랜잭션이므로 스펙에서 `txHash` 를 갈라 줬다.

`nft-generation.worker.spec.ts` 의 목에서 `notification.create` 를 **지웠다.** 내 변경으로 죽은 코드이고, 남겨 두면 `create` 로의 회귀가 조용히 통과한다.

---

## §4 검증 결과 — 실제로 돌린 것

### 4-1 코드·스키마

| 명령 | 결과 |
|---|---|
| 중복 점검 쿼리 (`app` DB) | **0건** — 정리할 기존 중복이 없었다 (아래 참고) |
| `pnpm migrate` | `20260922113000_notification_dedupe_key` 적용 성공 |
| `pnpm generate` | Prisma Client 7.9.1 생성 |
| `psql \d notifications` | 컬럼 `dedupeKey varchar(78) NOT NULL DEFAULT ''` · 인덱스 `notifications_userId_type_targetId_dedupeKey_key UNIQUE` 확인 |
| `pnpm --filter be exec jest` | **92 suites / 2148 tests 전부 통과** |
| `pnpm --filter be test:e2e` | **62 suites / 1231 tests 통과** (44 skipped · 1 todo) |
| `pnpm lint` | 통과 |
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |

**기존 중복 점검** — 로컬 `app` DB 의 `notifications` 는 0행이었다.

```
SELECT "type", COUNT(*) AS total,
       COUNT(*) - COUNT(DISTINCT ("userId","targetId")) AS dup
FROM notifications GROUP BY "type";
→ (0 rows)
```

마이그레이션의 2·3단계는 여기서 no-op 이었다. 그래서 아래 4-3 을 따로 했다.

### 4-2 Prisma 는 마이그레이션을 트랜잭션으로 감싸는가 — 실험

임시 DB(`mig_tx_probe`)에 *"성공 DDL → 성공 DML → 실패 DML"* 3문장짜리 마이그레이션을 만들어 `prisma migrate deploy` 로 적용했다.

| 마이그레이션 형태 | 실패 후 1단계 표가 남았나 | 결론 |
|---|---|---|
| 그냥 3문장 | **남았다** (`probe_step_one` 존재) | 🔴 **감싸지 않는다.** 문장별로 커밋된다 |
| `BEGIN;` … `COMMIT;` 로 감쌈 | 사라졌다 (`to_regclass` → NULL) | ✅ 명시적 트랜잭션이 원자성을 준다 |

실패 시 `_prisma_migrations` 에는 `finished_at = NULL` 인 줄이 남아 **이후 모든 마이그레이션이 막힌다**(`prisma migrate resolve` 로 사람이 풀어야 한다). 이 결과로 §3-2 에 `BEGIN`/`COMMIT` 을 넣었다.

### 4-3 🔴 데이터가 있는 DB 에서의 마이그레이션 — 실험

임시 DB(`mig_data_probe`)에 **이전 마이그레이션까지만** 적용하고, 실제 중복을 닮은 11줄을 심은 뒤 이 티켓의 마이그레이션을 `migrate deploy` 로 올렸다.

**적용 전**

| type | 총 | 중복 |
|---|---|---|
| `BET_REJECTED` | 3 | 1 ← **재활용으로 정상 생긴 쌍** |
| `CHARGE_FAILED` | 3 | 2 |
| `EVENT_CANCELLED` | 2 | 1 |
| `NFT_GENERATION_FAILED` | 1 | 0 |
| `WITHDRAWAL_FAILED` | 2 | 1 |

**적용 후** — 마이그레이션 성공, 11줄 → 7줄

```
 id | userId |         type          | targetId | dedupeKey
----+--------+-----------------------+----------+-----------
 12 |      4 | CHARGE_FAILED         |       10 |            ← {12,13,14} 중 가장 오래된 것만
 15 |      4 | EVENT_CANCELLED       |       20 |            ← {15,16} 중 가장 오래된 것만
 17 |      5 | WITHDRAWAL_FAILED     |       30 |            ← {17,18} 중 가장 오래된 것만
 19 |      5 | NFT_GENERATION_FAILED |       40 |
 20 |      4 | BET_REJECTED          |       50 | 20         ← 🔴 둘 다 살아남았다
 21 |      4 | BET_REJECTED          |       50 | 21         ← 🔴 (재활용 쌍 보존)
 22 |      5 | BET_REJECTED          |       60 | 22
```

이어서 제약이 실제로 도는지 3가지를 확인했다.

| 확인 | 결과 |
|---|---|
| 중복 `INSERT` | `ERROR: duplicate key value violates unique constraint …` — 막힌다 |
| `INSERT … ON CONFLICT DO NOTHING` | `INSERT 0 0` — 에러 없이 통과한다 |
| 백필된 행과 같은 대상에 **새 논스**로 재거절 | `INSERT 0 1` — 들어간다. `id::text` 백필값(`'20'`·`'21'`)과 충돌하지 않는다 |

마지막 줄이 중요하다. 백필이 앞으로 들어올 논스를 **막지 않는다**는 것을 확인한 자리다.

> 실험용 DB 둘은 확인 뒤 `DROP DATABASE` 로 지웠다.

### 4-4 로컬 DB 체크섬

`BEGIN`/`COMMIT` 을 나중에 넣어 이미 적용된 마이그레이션 파일이 바뀌었지만, `prisma migrate status` 가 두 로컬 DB(`app`·`app_test`) 모두 *"Database schema is up to date"* 로 답했고 `migrate deploy` 도 문제 삼지 않았다. 적용 결과가 같아 DB 손질이 필요 없었다. CI 와 dev 서버는 새 파일로 **처음부터** 적용하므로 해당 없다.

---

## §5 아직 안 끝난 것 · 남은 위험

### 5-1 검증하지 못한 것

- **dev 서버 DB 자체에는 접근하지 못했다.** 대신 §4-3 에서 **중복이 있는 DB 를 만들어** 마이그레이션을 끝까지 돌려 봤다. 스키마가 같은 경로(`migrate deploy`)로 적용되므로 동작은 같지만, dev 서버의 **실제 행 수와 실제 중복 분포**는 모른다.
- **CHAIN_E2E 스펙 5개는 환경변수가 없어 건너뛰었다.** 이 티켓과 무관한 상시 스킵이다.
- **동시 실행을 실제로 재현하지 않았다.** 제약이 동시 INSERT 를 막는다는 것은 PostgreSQL 의 성질에 의존하고, 스펙은 순차 호출로만 확인했다.

### 5-2 🔴 배포할 때 주의할 것

배포 순서가 `infra/deploy/deploy-compose.sh` 에 이렇게 박혀 있다.

```text
compose up -d postgres
  → docker run <migration_image>        ← 마이그레이션은 여기서 끝난다
  → compose up -d --no-deps backend     ← 백엔드 교체는 그 다음
```

**그래서 마이그레이션이 커밋된 순간부터 백엔드 컨테이너가 바뀔 때까지, 제약은 있는데 구버전 코드가 도는 창이 있다.** 그 사이 구버전이 중복을 만나면 `create` 가 P2002 를 던지고 **그것을 감싼 트랜잭션이 통째로 롤백된다.**

| 항목 | 내용 |
| --- | --- |
| 창의 길이 | 마이그레이션 완료 ~ 백엔드 헬스체크 통과 (수 초~수십 초) |
| 터질 조건 | 그 창 안에서 중복 알림이 실제로 발생 — 지금까지 중복이 드물었던 만큼 확률이 낮다 |
| 터졌을 때 | 그 상태 전이(베팅 거절·충전 실패 확정 등)가 롤백된다. **대부분 자가 복구된다** — 행이 이전 상태로 남아 다음 틱이 다시 집는다. 인덱서는 커서가 전진하지 않아 그 블록을 다시 처리한다 |
| 줄이려면 | 트래픽이 적은 시간에 배포하거나, 배포 직전 §4-1 의 점검 쿼리로 중복이 0인지 확인한다 |

되돌려야 할 때는 **백엔드 이미지만 롤백해도 안전하다.** 새 컬럼은 기본값이 있고 구버전 클라이언트는 그 칸을 모른 채 INSERT 하므로 그대로 동작한다(그 창의 P2002 위험만 남는다). 마이그레이션 자체를 되돌릴 필요는 없다.

### 5-3 남은 위험

- 🔴 **과거 `BET_REJECTED` 중복은 소급 정리하지 못한다.** 마이그레이션 2단계가 기존 행을 전부 고유하게 만들기 때문에, replay 로 이미 생겼던 중복이 있다면 **그대로 남는다.** 정상(재활용 후 재거절)과 중복을 가를 근거가 DB 에 없어서 내린 선택이다 — 지우는 쪽이 정상 알림을 잃을 위험이 더 크다고 봤다.
- **`dedupeKey` 를 빠뜨린 새 `BET_REJECTED` 적재 지점이 생기면** 재거절 알림이 조용히 사라진다. 지금 두 곳은 주석으로 못 박아 뒀고 `bet-confirm-reject` 스펙이 회귀를 잡지만, **세 번째 지점을 막는 장치는 없다.**
- **조건부가 아닌 가드 3곳(`bet.ts` · `settle.ts` · `charge-mint.worker.ts`)은 그대로 뒀다.** 알림은 이제 제약이 막지만, 그 가드들이 지키던 **다른 것**(예: `charge-mint.worker.ts` 의 이중 `clawbackSoft`)은 여전히 동시 실행에서 샌다. 이 티켓 범위 밖이라 손대지 않았고, 별도 티켓이 필요하다.
- **`notifications` 에 인덱스가 하나 늘었다.** 알림 INSERT 마다 유니크 인덱스 갱신 비용이 붙는다. 사람당 행 수가 작아 지금은 문제가 아니다.

### 5-4 범위 밖으로 두고 보고만 하는 것

- 픽스처 `betRejected()` 의 `txHash` 고정값(§3-6) — 같은 종류 로그를 두 번 emit 하는 스펙을 쓸 때마다 걸린다. 픽스처가 호출마다 다른 해시를 만들게 하는 편이 낫지만, 다른 스펙들이 그 결정성에 기대고 있을 수 있어 건드리지 않았다.

---

## §6 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| 전체 알림 유형의 키 의미를 검증 | ✅ §2-2 — 5종 검증, `BET_REJECTED` 가 자연키가 아님을 찾아 키를 4열로 바꿈 |
| 마이그레이션 적용 | ✅ §3-2 · §4 |
| 기존 중복 데이터 점검 | ✅ §4-1 로컬 0건 · §4-3 에서 **중복이 있는 DB 를 만들어** 정리 SQL 을 실제로 검증 |
| 충돌 안전 저장 방식 | ✅ §3-3 · §3-5 — 단건·일괄 모두 `ON CONFLICT DO NOTHING` |
| 반복 처리·replay·동시 실행에서 중복 없음 | ✅ 5종 전부 DB 제약이 덮는다. 단 §5-1 의 동시 실행 미재현 참고 |
