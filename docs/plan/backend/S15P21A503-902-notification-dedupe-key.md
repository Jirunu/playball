# S15P21A503-902 — 알림 중복 방지 유니크 키 강화

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-902](https://ssafy.atlassian.net/browse/S15P21A503-902) |
| 제목 | [BE] 알림 중복 방지 유니크 키 강화 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다. |
| 브랜치 | `feature/S15P21A503-902-notification-dedupe-key` |
| 담당 | 이정태 |
| 파트 | BE |

**완료 기준 (티켓 원문)**

> 알림 적재 경로가 모두 연결된 뒤 `(userId, type, targetId)` 기준의 유니크 제약을 검토·도입하고, 기존 중복 데이터를 점검한다.
> 전체 알림 유형의 키 의미를 검증하고, 마이그레이션과 충돌 안전 저장 방식을 적용해 반복 처리·replay·동시 실행에서도 중복 알림이 생성되지 않는다.

---

## 1. 왜 이 작업이 필요한가

알림 표(`notifications`)에는 **중복을 막는 제약이 하나도 없다.** `-870`이 표를 만들 때 의도적으로 그렇게 두고, 중복 방지를 **호출 지점의 상태 전이 가드**에 맡겼다. `notification-log.ts`가 그 사실을 경고로 적어 뒀다.

> ⚠️ **가드 밖에서 부르면 재처리 때 줄이 늘어나고, 그것을 막는 장치는 DB 에 없다.**

적재 경로 5종(`-871` · `-872` · `-874` · `-892` · `-893`)이 모두 붙은 지금, 그 가드들이 실제로 무엇을 막고 무엇을 못 막는지 확인할 수 있게 됐다. **가드 하나하나는 맞게 짜여 있지만, 전부 애플리케이션 계층에 있다.** 즉:

- 가드가 하나라도 조건부가 아니면(읽고-나서-쓰기) 동시 실행에서 새어 나간다
- 앞으로 추가될 여섯 번째 적재 지점이 가드를 빠뜨려도 **아무도 알려 주지 않는다**
- DB를 직접 조작하거나 스크립트로 replay 하면 그대로 중복된다

사용자에게 중복 알림은 "시스템이 고장 났다"는 신호다. 베팅 거절 알림이 두 번 오면 **베팅이 두 건 거절된 줄 안다.** 마지막 방어선을 DB로 내리는 것이 이 티켓이다.

---

## 2. 현재 상태

### 2-1. 표와 제약

```sql
-- 20260922064322_add_notifications
CREATE TABLE "notifications" (
    "id" BIGSERIAL PRIMARY KEY,
    "userId" BIGINT NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "targetId" BIGINT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "notifications_userId_id_idx" ON "notifications"("userId", "id" DESC);
```

**유니크 제약 없음.** `id` PK 하나뿐이다.

### 2-2. 적재 지점 6곳과 각각의 가드

| # | 파일 | 종류 | 가드 | 조건부인가 |
|---|---|---|---|---|
| 1 | `indexer/handlers/bet.ts:281` | `BET_REJECTED` | `if (bet.status === REJECTED) return` → `bet.update({where:{id}})` | ❌ **읽고-나서-쓰기** |
| 2 | `relayer/relayer.service.ts:866` | `BET_REJECTED` | `updateMany({where:{status:QUEUED,...}})` → `res.count > 0` | ✅ |
| 3 | `indexer/handlers/settle.ts:318` | `EVENT_CANCELLED` | `alreadyCancelled = eventRow.status === CANCELLED` 플래그 | ❌ **읽고-나서-쓰기** |
| 4 | `modules/point-transactions/charge-mint.worker.ts:473` | `CHARGE_FAILED` | `pointTransaction.update({where:{id}})` (무조건) | ❌ **조건 없음** |
| 5 | `modules/point-transactions/charge-recovery.service.ts:380` | `CHARGE_FAILED` | `updateMany({where:{id,status:PAID}})` → `count === 0` return | ✅ |
| 6 | `modules/point-transactions/withdrawals.service.ts:898` | `WITHDRAWAL_FAILED` | `updateMany({where:{id,status:REQUESTED}})` → `count === 0` return | ✅ |
| 7 | `modules/nft/nft-generation.worker.ts:315` | `NFT_GENERATION_FAILED` | `updateMany({where:{id,status:GENERATING}})` → `count === 0` return | ✅ |

**세 곳(1 · 3 · 4)이 조건부가 아니다.** 셋 다 코드 주석이 그 사실을 이미 인정하고 있다 —
`charge-mint.worker.ts`는 *"다중 인스턴스에서 두 틱이 같은 줄을 집으면 줄이 둘 남는다"*,
`settle.ts`는 *"읽고-나서-쓰는 모양이라 같은 로그를 동시에 처리하면 중복될 수 있다"*.
현재는 인덱서 틱이 로그를 직렬로 처리하고 워커 인스턴스가 하나라 드러나지 않을 뿐이다.

### 2-3. 🔴 `(userId, type, targetId)`가 자연키인지 — 종류별 검증

이 티켓의 핵심이다. 티켓이 제안한 키가 **다섯 종류 중 넷에만 맞는다.**

| type | `targetId` | 같은 3튜플이 **정상적으로** 두 번 생길 수 있나 | 판정 |
|---|---|---|---|
| `EVENT_CANCELLED` | `betting_events.id` | 이벤트는 한 번만 취소된다. `@@unique([eventId, walletAddress])` 때문에 한 경기·한 사용자 베팅은 1건 → 사용자당 1건 | ✅ 자연키 |
| `CHARGE_FAILED` | `point_transactions.id` | 한 줄은 `FAILED`로 한 번만 간다(종결 상태). 재충전은 새 줄 | ✅ 자연키 |
| `WITHDRAWAL_FAILED` | `point_transactions.id` | 위와 같다 | ✅ 자연키 |
| `NFT_GENERATION_FAILED` | `nft_mints.id` | 재업로드는 `nftMint.create`로 **새 행**이다(`nft-mints.service.ts:551`) | ✅ 자연키 |
| `BET_REJECTED` | `bets.id` | **아니다 — 아래 참조** | ❌ **자연키가 아니다** |

#### `BET_REJECTED`가 깨지는 이유 — 거절 건 재활용 (S15P21A503-315)

`bets`에는 `@@unique([eventId, walletAddress])`가 걸려 있어, 거절된 사용자가 같은 경기에 다시 걸려면 **기존 행을 그 자리에서 재활용**한다 (`bets.service.ts`의 `insertOrRecycleBet`).

```ts
// bets.service.ts — 거절된 행을 QUEUED 로 되살린다. id 는 그대로다.
const [recycled] = await tx.bet.updateManyAndReturn({
  where: { id: existing.id, status: REJECTED },
  data: { status: QUEUED, nonce, deadline, failReason: null, createdAt: new Date(), ... },
});
```

따라서 이런 흐름이 **정상 경로**다:

```
bets.id = 42  REJECTED  → 알림 (userId=7, BET_REJECTED, 42)   ← 첫 거절
            ↓ 사용자가 같은 경기에 다시 베팅 (재활용, id 그대로 42)
bets.id = 42  QUEUED
            ↓ 다시 거절
bets.id = 42  REJECTED  → 알림 (userId=7, BET_REJECTED, 42)   ← 두 번째 거절. 중복이 아니다
```

`(userId, type, targetId)`에 유니크를 걸면 **두 번째 알림이 조용히 사라진다.** 사용자는 새로 건 베팅이 말없이 없어진 것을 보게 된다 — `-871`이 막으려던 바로 그 증상이다.

> 🔴 **이것이 이 티켓이 "검토·도입"이라고 쓴 이유다.** 티켓이 제안한 키를 그대로 걸면 버그가 된다.

재활용 때 **`nonce`는 반드시 새 값으로 덮인다**(같은 논스를 두 번 서명할 수 없다). `bets.service.ts`가 그 교체를 로그로 남긴다 — *"옛 논스=… → 새 논스=…"*. 그래서 **`nonce`가 "몇 번째 시도인가"를 가리키는 값**이고, 두 `BET_REJECTED` 적재 지점 모두 그 값을 이미 손에 들고 있다(`bet.nonce`).

### 2-4. 제약을 걸면 터지는 자리 — `create`는 트랜잭션을 죽인다

지금 `appendNotification`은 `tx.notification.create(...)`를 쓴다. 유니크 제약이 생긴 뒤 중복이 들어오면 **P2002가 던져지고, PostgreSQL은 트랜잭션 전체를 abort 시킨다.**

그러면 알림만 막히는 게 아니라 **그 알림을 감싼 상태 전이가 통째로 롤백된다** — 베팅이 `REJECTED`로 못 가고, 잔액 해제도 되돌아간다. 제약을 거는 것보다 **훨씬 나쁜 상태**다.

그래서 제약과 `ON CONFLICT DO NOTHING`은 **반드시 같이 들어가야 한다.** 티켓이 말한 *"충돌 안전 저장 방식"*이 이것이다.

---

## 3. 무엇을 할 것인가

### 3-1. 스키마 — `dedupeKey` 한 칸 추가

`be/prisma/schema.prisma`의 `Notification`에:

```prisma
/// 같은 (userId, type, targetId) 가 **정상적으로** 두 번 생기는 종류를 가르는 칸.
/// `BET_REJECTED` 는 베팅 재활용(-315)으로 같은 `bets.id` 가 다시 거절될 수 있어
/// 그 시도의 `nonce` 를 넣는다. 나머지 넷은 3튜플이 곧 자연키라 빈 문자열이다.
/// 🔴 NULL 이 아니라 '' 다 — PostgreSQL 은 유니크 인덱스에서 NULL 을 서로 다르게 봐서
/// nullable 로 두면 제약이 아무것도 막지 못한다.
dedupeKey String @default("") @db.VarChar(78)

@@unique([userId, type, targetId, dedupeKey])
```

`VarChar(78)`은 `bets.nonce`와 같은 폭이다.

### 3-2. 마이그레이션 — `be/prisma/migrations/<타임스탬프>_notification_dedupe_key/migration.sql`

순서가 중요하다. 제약을 걸기 **전에** 기존 중복을 정리해야 한다.

```sql
-- 1) 칸 추가 (기존 행은 전부 '')
ALTER TABLE "notifications" ADD COLUMN "dedupeKey" VARCHAR(78) NOT NULL DEFAULT '';

-- 2) 🔴 기존 BET_REJECTED 는 id 를 키로 채워 **서로 충돌하지 않게** 만든다.
--    옛 알림이 어느 시도(nonce)의 것이었는지는 재활용이 이미 덮어써서 되짚을 수 없다.
--    ''로 두면 재활용으로 정상 생긴 두 알림이 중복으로 몰려 3)에서 지워진다.
UPDATE "notifications" SET "dedupeKey" = "id"::text WHERE "type" = 'BET_REJECTED';

-- 3) 나머지 네 종류의 실제 중복 제거 — 가장 오래된 줄만 남긴다.
--    id 오름차순이 곧 시간순이라(BIGSERIAL) 목록 커서 순서가 흔들리지 않는다.
DELETE FROM "notifications" a
USING "notifications" b
WHERE a."id" > b."id"
  AND a."userId" = b."userId"
  AND a."type" = b."type"
  AND a."targetId" = b."targetId"
  AND a."dedupeKey" = b."dedupeKey";

-- 4) 제약
CREATE UNIQUE INDEX "notifications_userId_type_targetId_dedupeKey_key"
  ON "notifications"("userId", "type", "targetId", "dedupeKey");
```

적용 전 **점검 쿼리**를 먼저 돌려 실제 중복 건수를 기록한다(결과 문서에 남긴다):

```sql
SELECT "type", COUNT(*) - COUNT(DISTINCT ("userId", "targetId")) AS dup
FROM "notifications" GROUP BY "type";
```

### 3-3. `be/src/notifications/notification-log.ts` — 충돌 안전 저장

```ts
export interface NotificationInput {
  userId: bigint;
  type: NotificationType;
  targetId: bigint;
  /** 같은 대상에 정상적으로 다시 생기는 알림을 가르는 값. `BET_REJECTED` 만 쓴다. */
  dedupeKey?: string;
}

export async function appendNotification(tx, input): Promise<void> {
  await tx.notification.createMany({
    data: [{ ...input, dedupeKey: input.dedupeKey ?? '' }],
    skipDuplicates: true,   // → ON CONFLICT DO NOTHING
  });
}
```

`create` → `createMany({ skipDuplicates: true })`로 바꾸는 것이 전부다. 반환 타입은 그대로 `void`라 **호출자 6곳 중 5곳은 한 글자도 바뀌지 않는다.**

### 3-4. `BET_REJECTED` 두 곳에 `dedupeKey` 전달

| 파일 | 넘길 값 | 이미 손에 있나 |
|---|---|---|
| `be/src/indexer/handlers/bet.ts` | `bet.nonce` | ✅ 논스로 행을 찾았다 |
| `be/src/relayer/relayer.service.ts` | `bet.nonce` | ✅ `isNonceUsed` 에 이미 쓴다 |

### 3-5. `be/src/indexer/handlers/settle.ts` — `createMany`에 `skipDuplicates`

`EVENT_CANCELLED`만 `appendNotification`을 거치지 않고 `createMany`를 직접 쓴다(참가자 수백 명 일괄 INSERT). 여기에도 `skipDuplicates: true`를 붙인다. 붙이지 않으면 replay 때 P2002로 **인덱서 트랜잭션이 죽는다.**

### 3-6. 테스트

| 파일 | 추가할 것 |
|---|---|
| `be/test/notification-log.integration-spec.ts` | ① 같은 입력 2회 → 1건 ② `dedupeKey` 다르면 2건 ③ 중복 적재가 **바깥 트랜잭션을 죽이지 않는다** |
| `be/test/bet-confirm-reject.integration-spec.ts` | 재활용 후 재거절 → 알림 **2건** (이 티켓의 회귀 방지선) |

③이 가장 중요하다. 3-3을 `create`로 되돌리면 이 테스트만 깨진다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 점검 쿼리 | 기존 중복 건수를 종류별로 세어 결과 문서에 기록 |
| 2. 마이그레이션 | `pnpm migrate` → `pnpm generate`. 인덱스 생성 확인 |
| 3. 중복 차단 | `notification-log.integration-spec.ts` 통과 — 2회 적재 → 1건 |
| 4. 트랜잭션 생존 | 중복 적재 후 같은 트랜잭션의 다른 쓰기가 커밋됨 |
| 5. 재활용 회귀 | 재거절 알림 2건 — 유니크가 정상 알림을 먹지 않음 |
| 6. 기존 경로 무손상 | `pnpm test` (알림 적재가 걸린 5개 스펙 전부) |
| 7. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

---

## 5. 하지 않을 것

- **적재 지점의 기존 상태 전이 가드를 지우지 않는다.** DB 제약은 마지막 방어선이지 대체재가 아니다. 가드는 불필요한 INSERT 자체를 줄인다.
- **§2-2의 조건부가 아닌 가드 3곳(`bet.ts` · `settle.ts` · `charge-mint.worker.ts`)을 조건부로 고치지 않는다.** 이 티켓이 요청받은 것은 DB 제약이고, 그 셋은 제약이 생기면 결과적으로 막힌다. 가드 자체의 리팩터링은 범위 밖이다 — 필요하면 별도 티켓.
- **알림 조회·읽음 처리(`modules/notifications/`)를 건드리지 않는다.** 응답 모양이 바뀌지 않으므로 FE 영향이 없다.
- `dedupeKey`를 **API 응답에 노출하지 않는다.** 내부 중복 방지용이고 화면이 쓸 일이 없다.
- 과거 `BET_REJECTED` 중복을 **소급 정리하지 않는다** (§3-2의 2 참조 — 정상과 중복을 구분할 근거가 남아 있지 않다).

---

## 6. 열린 질문 — 결정이 필요합니다

### Q1. 🔴 `BET_REJECTED` 를 어떻게 다룰지 (반드시 선택 필요)

§2-3에서 확인한 대로 티켓이 제안한 `(userId, type, targetId)` 를 **그대로 걸면 정상 알림이 사라집니다.** 세 갈래가 있습니다.

| | 방식 | 장점 | 단점 |
|---|---|---|---|
| **A (권장)** | `dedupeKey` 칸 추가, 4열 유니크. `BET_REJECTED` 만 `nonce` 를 넣는다 | 다섯 종류 **전부** 보호. 완료 기준의 *"전체 알림 유형"* 을 충족 | 컬럼 1개 + 호출부 2곳 수정 |
| B | `(userId, type, targetId)` 3열 그대로 | 가장 단순. 티켓 문구 그대로 | **재활용 후 재거절 알림이 조용히 사라진다.** 알려진 버그를 넣는 것 |
| C | 부분 유니크 인덱스 — `WHERE type <> 'BET_REJECTED'` | 컬럼 추가 없음. `nft_mints_user_active_unique` 선례 있음 | **가장 replay 위험이 큰 종류(인덱서 경로)가 무방비.** 완료 기준 미충족 |

**A를 권장합니다.** B는 알면서 버그를 넣는 것이고, C는 정작 막아야 할 인덱서 경로를 비워 둡니다. A의 추가 비용은 컬럼 하나와 호출부 두 줄입니다.

### Q2. 기존 중복 데이터를 지울지 (§3-2의 3)

네 종류에 실제 중복이 남아 있다면 **오래된 줄만 남기고 지우는** 것이 §3-2 계획입니다. 지우지 않고 유니크 인덱스만 걸면 마이그레이션이 실패합니다.

점검 쿼리를 먼저 돌려 **건수를 보고드린 뒤 진행**할까요, 아니면 바로 정리까지 포함해 진행할까요? (개발 DB 기준이면 바로 진행해도 무방합니다.)

### Q3. `dedupeKey` 의 이름

`dedupeKey` 대신 `attemptKey` · `sourceKey` 등 팀 용어가 있으면 알려 주세요. 없으면 `dedupeKey` 로 갑니다.

---

> ⛔ **Q1 결정 전에는 코드를 건드리지 않습니다.**
