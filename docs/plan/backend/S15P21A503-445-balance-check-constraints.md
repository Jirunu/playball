# S15P21A503-445 계획 — 잔액·예약 칸에 음수 금지 CHECK 제약 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-445](https://ssafy.atlassian.net/browse/S15P21A503-445) |
| 제목 | [BE] 잔액·예약 칸에 음수 금지 CHECK 제약 추가 |
| 브랜치 | `feature/S15P21A503-445-balance-check-constraints` (base `develop` = `f8796d7`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · **High** |
| 해소 | `DB-01` |
| 막고 있는 것 | [444](https://ssafy.atlassian.net/browse/S15P21A503-444) |

**완료 기준 (티켓 원문)**
> 잔액 4칸·예약 2칸에 `>= 0` CHECK 마이그레이션이 적용되고, 음수 UPDATE 가 DB 에서 거부된다. 기존 데이터 위반 여부를 `soft_hard_balance` 와 같은 방식의 DO 블록으로 선행 검사한다. 정책 S15P21A503-354 §3-1 의 중간 상태 허용과 충돌하므로 상한까지 넣을지는 ADR 로 남긴다.

---

## 0. 티켓 문구 세 곳이 실제와 다르다

먼저 적어 둔다. 셋 다 작업 내용을 바꾼다.

| 티켓 | 실제 | 영향 |
|---|---|---|
| *"마이그레이션 11개"* | **18개** | CHECK 0건인 것은 그대로다 |
| *"예약 **2**칸"* | 감사 원문은 **"예약 4칸"** | 대상 컬럼이 6개가 아니라 **8개**다 |
| *"§3-1 의 중간 상태 허용"* | 중간 상태 문장은 **§8-2** (line 691) | §3-1 은 접수 배정 규칙이다 |

감사 원문([DB-prisma-data-layer.md](../../result/backend/raw/DB-prisma-data-layer.md))의 제목이 *"잔액 4칸·**예약 4칸**"* 이고 영향 범위를 이렇게 적었다.

> `users` 4칸 · `bets.reservedSoft/Hard` · `point_transactions.softGranted/reservedHard`

**8칸 전부 대상으로 잡는다.** 티켓 쪽 숫자를 따르면 `point_transactions` 두 칸이 빠지는데, 그 두 칸이야말로 충전 실패 복구(`clawbackSoft`)가 감산하는 자리다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 불변식을 지키는 층이 앱 하나뿐이다

ADR-0009 의 I1·I2 를 **DB 가 전혀 강제하지 않는다.** 컬럼 정의는 `BIGINT NOT NULL DEFAULT 0` 이 전부다.

```
$ grep -rn "CHECK" be/prisma/migrations   →  0건 (18개 마이그레이션 전체)
```

`soft_hard_balance` 마이그레이션이 ③ 자기검증 블록에서 I1·I2·I4·I5 를 보긴 하지만 **이관 시점 1회뿐**이고, 그 뒤로는 아무도 보지 않는다.

### 1-2. 반면 감산에는 하한 조건이 없다

갱신은 전부 타입 검사 밖의 `$executeRaw` 이고, 감산 세 곳(`consumeReservation` · `releaseReservation` · `clawbackSoft`)에 **하한 조건이 없다.**

```sql
-- ledger.ts, releaseReservation — 조건 없는 무조건 감산
UPDATE "users" u
   SET "hardReserved" = u."hardReserved" - b."reservedHard",
       "softReserved" = u."softReserved" - b."reservedSoft"
  FROM "bets" b
 WHERE b."id" = ${id} AND u."id" = b."userId"
```

한 번 어긋나면 `hardReserved` 나 `hardBalance` 가 **조용히 음수**가 된다. 그리고 `reserveForBet` 이 그 음수를 그대로 먹는다 — `LEAST(amount, hardBalance − hardReserved)` 가 음수 `h` 를 내고 `s = amount − h > amount` 가 되어 **Soft 를 실제보다 많이 잠근다.** 오류는 나지 않는다.

### 1-3. 461 이 친 그물과 층이 다르다

방금 끝낸 [461](./S15P21A503-461-invariants-fixture.md) 은 **테스트 시간**의 그물이다. 이 티켓은 **운영 시간**의 그물이다. 461 은 CI 에서 잡고, 445 는 운영에서 트랜잭션을 되감는다. 둘 다 있어야 한다 — 461 은 프로덕션 데이터를 못 지키고, 445 는 *"왜 그렇게 됐는지"* 를 못 알려 준다.

### 1-4. 444 가 이것을 기다리고 있다

444(원장에 없는 잔액 변경 경로 3종)는 **잔액 쓰기 경로를 늘리는** 티켓이다. 늘리기 전에 DB 가 스스로를 지키게 해 두는 것이 순서다.

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 최대 위험이었던 CI 드리프트 — **실측으로 해소했다**

CI 는 스키마와 마이그레이션이 어긋나면 파이프라인을 깬다 ([Jenkinsfile.be.ci](../../../infra/jenkins/Jenkinsfile.be.ci)).

```
pnpm --filter be exec prisma migrate diff \
  --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code
```

**Prisma 스키마 언어는 CHECK 제약을 표현하지 못한다.** 감사 자신이 부분 인덱스(DB-02)에서 이 함정을 지적했고, `ai_contents` 는 같은 이유로 부분 유니크를 포기했다. 그러면 CHECK 도 드리프트로 잡히는가?

**추측하지 않고 돌렸다.** 저장소를 건드리지 않으려고 마이그레이션 폴더를 스크래치에 복사해 CHECK 하나를 추가하고 같은 명령을 걸었다.

| 대상 | 결과 |
|---|---|
| 현재 마이그레이션 (CHECK 0건) | `No difference detected.` · exit **0** |
| + `CHECK ("softBalance" >= 0)` | `No difference detected.` · exit **0** |

→ **Prisma diff 엔진은 CHECK 를 아예 보지 않는다. CI 는 깨지지 않는다.**

### 2-2. 테스트 DB 에도 실제로 걸린다 — e2e 로 검증할 수 있다

`pnpm --filter be test:e2e` 는 앞에 `node prisma/db-sync.mts .env.test` 를 돌리고, 그 스크립트는 **`prisma migrate deploy`** 를 쓴다(`db push` 가 아니다). 즉 raw SQL 로 넣은 CHECK 가 테스트 DB 에 그대로 적용된다.

> 만약 `db push` 였다면 테스트 DB 는 `schema.prisma` 로만 만들어져 CHECK 가 **없었을 것**이고, *"음수 UPDATE 가 거부된다"* 를 검증할 방법이 사라졌다. 확인하고 넘어간 지점이다.

### 2-3. 🔴 상한을 함께 넣으면 안 되는 이유 — CHECK 는 **지연할 수 없다**

PostgreSQL 의 `CHECK` 는 `DEFERRABLE` 이 될 수 없다. **문장이 끝나는 즉시** 평가된다.

그런데 정책 354 §8-2 가 이렇게 정해 두었다.

> ⚠️ ①②③ 사이의 중간 상태(잔액만 옮기고 `rebalance` 전)는 I1·I9 가 깨져 있는 것이 정상이다. **같은 트랜잭션 안에서 회복되므로 커밋 시점에는 언제나 성립한다.**

`confirmToHard` 가 정확히 그 모양이다 — `softBalance -= softGranted` 를 먼저 하고 `rebalanceReservations` 는 **그 뒤**에 부른다. 그 사이에 `softReserved > softBalance` 인 순간이 있다. 상한 CHECK 를 넣으면 **정상 동작이 DB 에서 거부된다.**

**하한(`>= 0`)은 그 문제가 없다.** 중간 상태는 *"예약이 잔액을 넘는다"* 이지 *"음수"* 가 아니다.

→ 이 티켓은 **하한만** 넣고, 상한은 **ADR 로 남긴다** (티켓 지시 그대로).

### 2-4. 기존 데이터는 깨끗하다

```
dev DB(5442/app) — users 음수 0 · bets 음수 0 · point_transactions 음수 0
                   (참고) 상한 위반도 0
```

그래도 **DO 블록 선행 검사는 넣는다.** 내 로컬이 깨끗한 것과 남의 DB·배포 대상이 깨끗한 것은 다른 말이다.

### 2-5. 선례가 있다 — 446 마이그레이션

[`20260911030000_withdrawal_nonce_unique`](../../../be/prisma/migrations/20260911030000_withdrawal_nonce_unique/migration.sql) 가 같은 모양이다: **① DO 선행 검사(예외 메시지에 조사 질의를 그대로 실어 둔다) → ② 제약 추가.** 그 파일이 `rollback.sql` 을 두지 않은 이유도 적어 두었다 — 되돌리기가 전제조건 없는 한 줄이면 따로 파일을 두지 않는다. **이번도 같다** (`DROP CONSTRAINT` 8줄).

### 2-6. 남은 미지수 — 정상 경로가 순간적으로 음수를 만드는가

읽어서는 없어 보인다. 세 감산 모두 *"불변식이 성립하면"* 음수가 되지 않는다. 그러나 **테스트 픽스처가 일부러 만드는 깨진 출발 상태**가 걸릴 수 있다.

- `charge-recovery:368-374` — `soft: 2×AMOUNT` 에 `softGranted: 2×AMOUNT` 를 심는다. 회수는 `soft -= 2×AMOUNT` → **0**. 음수 아님 ✅
- `reorg:407` — `hardReserved(AMOUNT) > hardBalance(0)`. **상한** 위반이지 음수 아님 ✅

읽은 두 곳은 통과한다. 나머지는 **돌려서 확인한다** — 4장 2단계가 그것이다.

### 2-7. 🔴 Q1 결정 후 실측 — 지연 트리거는 **재조회해야만** 쓸 수 있다

사용자가 상한을 이번에 넣기로 정했다(6장 Q1). 그래서 `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED` 를 실제로 돌려 봤다. **순진하게 짜면 목적을 정확히 배신한다.**

일회용 DB 에 `b <= a` 규칙을 트리거로 걸고, *"중간에 깨졌다가 커밋 시점에는 정상"* 인 트랜잭션을 던졌다.

```sql
BEGIN;
UPDATE t SET a = 0;    -- 중간: a=0, b=0
UPDATE t SET b = 5;    -- 중간: a=0, b=5  ← 위반
UPDATE t SET a = 10;   -- 최종: a=10, b=5 ← 정상
COMMIT;
```

| 트리거 본문 | 결과 |
|---|---|
| `IF NEW.b > NEW.a` (NEW 사용) | 🔴 `ERROR: b(5) > a(0)` — **중간 이미지로 터지고 롤백** |
| 발화 시점에 `SELECT ... FROM t WHERE id = NEW.id` 로 **현재 행 재조회** | ✅ 커밋 성공 (a=10, b=5) |
| 재조회 방식 + 커밋 시점에도 위반 | ✅ `ERROR` + 롤백 — 잡아야 할 것은 잡는다 |

**이유**: 지연된 AFTER ROW 트리거는 커밋 때 **큐에 쌓인 이벤트를 하나씩** 발화하고, 각 이벤트는 그 문장 시점의 튜플을 들고 온다. 그래서 `NEW` 를 믿으면 §8-2 가 정상이라고 정의한 중간 상태를 그대로 거부한다.

→ **트리거 함수는 `NEW.id` 만 쓰고 값은 반드시 다시 읽는다.** 이것이 이 티켓에서 가장 틀리기 쉬운 한 줄이다.

---

## 3. 무엇을 할 것인가

### 3-1. 마이그레이션 하나 — `20260914xxxxxx_balance_nonneg_checks`

```sql
-- ① 선행 검사: 위반이 있으면 아무것도 하지 않고 조사 질의를 던진다 (446 과 같은 방식)
DO $$
DECLARE
  neg_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO neg_count FROM (
    SELECT id FROM "users"
     WHERE "softBalance" < 0 OR "hardBalance" < 0 OR "softReserved" < 0 OR "hardReserved" < 0
    UNION ALL
    SELECT id FROM "bets"
     WHERE "reservedSoft" < 0 OR "reservedHard" < 0
    UNION ALL
    SELECT id FROM "point_transactions"
     WHERE "softGranted" < 0 OR "reservedHard" < 0
  ) t;

  IF neg_count > 0 THEN
    RAISE EXCEPTION
      '마이그레이션 중단: 음수 잔액/예약 %건 발견. 확인 질의: SELECT id, "softBalance", "hardBalance", "softReserved", "hardReserved" FROM "users" WHERE "softBalance" < 0 OR "hardBalance" < 0 OR "softReserved" < 0 OR "hardReserved" < 0;', neg_count;
  END IF;
END $$;

-- ② 제약 8개
ALTER TABLE "users"
  ADD CONSTRAINT "users_softBalance_nonneg"  CHECK ("softBalance"  >= 0),
  ADD CONSTRAINT "users_hardBalance_nonneg"  CHECK ("hardBalance"  >= 0),
  ADD CONSTRAINT "users_softReserved_nonneg" CHECK ("softReserved" >= 0),
  ADD CONSTRAINT "users_hardReserved_nonneg" CHECK ("hardReserved" >= 0);
ALTER TABLE "bets"
  ADD CONSTRAINT "bets_reservedSoft_nonneg"  CHECK ("reservedSoft" >= 0),
  ADD CONSTRAINT "bets_reservedHard_nonneg"  CHECK ("reservedHard" >= 0);
ALTER TABLE "point_transactions"
  ADD CONSTRAINT "point_transactions_softGranted_nonneg"  CHECK ("softGranted"  >= 0),
  ADD CONSTRAINT "point_transactions_reservedHard_nonneg" CHECK ("reservedHard" >= 0);
```

주석에 담을 것: 왜 하한만인가(2-3) · CI 가 왜 안 깨지는가(2-1, 실측 결과 포함) · 되돌리기 한 줄(2-5).

### 3-2. `schema.prisma` 에 주석 — 없으면 아무도 모른다

Prisma 가 CHECK 를 표현하지 못한다는 것은 **스키마 파일만 읽는 사람에게는 제약이 존재하지 않는다**는 뜻이다. 해당 8개 컬럼 옆에 *"DB 에 `>= 0` CHECK 가 걸려 있다(445). 스키마에는 표현할 수 없으니 지우려면 마이그레이션을 봐라"* 를 남긴다. **동작은 바뀌지 않는다.**

### 3-3. 상한 — 지연 제약 트리거 (Q1 결정: **넣는다**)

같은 마이그레이션에 이어서 넣는다. 2-7 대로 **`NEW` 를 믿지 않고 현재 행을 다시 읽는다.**

```sql
CREATE FUNCTION "check_user_balance_bounds"() RETURNS trigger AS $$
DECLARE u RECORD;
BEGIN
  -- 🔴 NEW 가 아니라 지금의 행을 읽는다 (2-7 실측). NEW 는 이 이벤트를 큐에 넣은
  --    문장 시점의 이미지라, §8-2 가 정상이라고 정의한 중간 상태에서 터진다.
  SELECT "softBalance", "hardBalance", "softReserved", "hardReserved"
    INTO u FROM "users" WHERE "id" = NEW."id";
  IF NOT FOUND THEN RETURN NULL; END IF;   -- 같은 트랜잭션에서 지워졌다

  IF u."softReserved" > u."softBalance" THEN RAISE EXCEPTION ... END IF;   -- I1
  IF u."hardReserved" > u."hardBalance" THEN RAISE EXCEPTION ... END IF;   -- I2
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "users_reservation_bounds"
  AFTER INSERT OR UPDATE ON "users"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "check_user_balance_bounds"();
```

- **`users` 만** 건다. I1·I2 는 사용자 한 행 안에서 닫히는 규칙이다. I4·I5(집계 = 행 합)는 여러 테이블을 가로질러 성격이 다르고 티켓 범위도 아니다.
- 선행 검사(3-1 의 DO 블록)에 **상한 위반도 함께** 센다 — 트리거는 기존 행을 검사하지 않으므로, 이미 깨진 데이터가 있으면 그 사용자는 다음 갱신 때 갑자기 막힌다.

### 3-4. `walletAddress` 소문자 CHECK (Q2 결정: **넣는다**)

```sql
ALTER TABLE "users"
  ADD CONSTRAINT "users_walletAddress_lowercase"
  CHECK ("walletAddress" = lower("walletAddress"));
```

`NULL` 은 CHECK 를 통과하므로 지갑 미연결 사용자는 영향이 없다. **선행 조사 결과**: dev DB 0건 · 테스트 DB 0건 위반, 스펙이 쓰는 지갑 상수도 전부 소문자다. 그래도 DO 선행 검사에 함께 센다.

### 3-5. ADR-0010 — 잔액 무결성을 DB 층에서 어디까지 강제하는가

`docs/adr/0010-balance-check-constraints.md` + README 표에 한 줄. Q1 결정으로 내용이 바뀌었다 — *"상한을 뺀다"* 가 아니라 **"세 층위로 나눠 넣는다"** 를 기록한다.

- **맥락** — I1·I2 를 DB 가 전혀 강제하지 않는다(DB-01). 그런데 §8-2 는 중간 상태를 정상으로 정의한다. 즉시 검사와 지연 검사가 필요한 규칙이 섞여 있다.
- **결정** — 음수 금지는 **즉시 CHECK**, 예약 상한은 **커밋 시점 지연 제약 트리거**로 강제한다.
- **근거** — ① 음수는 어느 시점에도 정당하지 않으므로 즉시 잡는 편이 원인 지점에 가깝다 ② 상한은 §8-2 가 중간 위반을 허용하므로 커밋 시점이어야 한다 ③ 트리거 함수가 현재 행을 재조회하면 중간 이미지 문제가 사라진다(2-7 실측)
- **기각한 대안** — ① 상한도 즉시 CHECK: `confirmToHard` 의 정상 동작이 거부된다 ② `DEFERRABLE` CHECK: 문법상 불가 ③ `NEW` 를 쓰는 트리거: 2-7 실측대로 중간 상태에서 터진다 ④ 앱 코드 감산에 하한 조건 추가: DB 층 보강이 아니라 같은 층 안의 이동
- **결과** — 무엇이 쉬워지나: 회계 붕괴가 조용히 번지지 않는다. 무엇이 어려워지나: **제약이 `schema.prisma` 에 전혀 나타나지 않는다.** 트리거는 CHECK 보다 더 숨는다. 그리고 잔액을 만지는 모든 트랜잭션이 커밋 때 사용자당 SELECT 한 번을 더 낸다.

### 3-4. 테스트 스케치 — `be/test/db-constraints.integration-spec.ts` (신규)

완료 기준 ② *"음수 UPDATE 가 DB 에서 거부된다"* 를 검증하고, 트랜잭션 롤백까지 확인한다.

```ts
import { PrismaService } from '../src/common/prisma/prisma.service';

describe('DB CHECK 제약 검증 (S15P21A503-445)', () => {
  let prisma: PrismaService;
  let testUserId: bigint;

  beforeAll(async () => {
    prisma = new PrismaService();
    const user = await prisma.user.create({
      data: {
        loginId: 'check_constraint_tester',
        passwordHash: 'dummy',
        nickname: '제약테스터',
        role: 'USER',
        walletAddress: '0x000000000000000000000000000000000000445a',
        hardBalance: 1000n,
      },
    });
    testUserId = user.id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: testUserId } });
    await prisma.$disconnect();
  });

  it('users.hardBalance 에 음수 UPDATE 시 CHECK 제약 위반(23514)으로 거절된다', async () => {
    await expect(
      prisma.$executeRaw`
        UPDATE "users"
           SET "hardBalance" = -1
         WHERE "id" = ${testUserId}
      `,
    ).rejects.toThrow(/check constraint|23514|users_hardBalance_nonneg/i);
  });

  it('트랜잭션 안에서 음수 갱신 시 전체 트랜잭션이 롤백된다', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        // 정상 변경
        await tx.user.update({
          where: { id: testUserId },
          data: { nickname: '변경된닉네임' },
        });
        // 음수 제약 위반 발생
        await tx.$executeRaw`
          UPDATE "users" SET "softReserved" = -100 WHERE "id" = ${testUserId}
        `;
      }),
    ).rejects.toThrow();

    // 롤백 확인: 닉네임이 이전 상태로 보존되어야 함
    const row = await prisma.user.findUniqueOrThrow({ where: { id: testUserId } });
    expect(row.nickname).toBe('제약테스터');
  });
});
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **재현** | 마이그레이션 전에 `UPDATE users SET "hardReserved" = -1` 을 걸어 본다 → **성공하면** 재현 성립 |
| 2 | 적용 | `prisma migrate deploy` 후 같은 UPDATE 가 `23514 check_violation` (또는 P2004)으로 거부 |
| 3 | **회귀 — 정상 경로가 걸리지 않는가** | 🔴 **이 티켓의 진짜 위험이다.** 전체 e2e·통합을 돌려 2-6 의 미지수를 확인 |
| 3-b | 🔴 **중간 상태가 통과하는가** | `confirmToHard` 처럼 상한을 중간에 깨고 커밋 때 회복하는 트랜잭션이 **성공**해야 한다. 실패하면 3-3 설계가 틀린 것이다 |
| 3-c | **커밋 시점 상한 위반은 거부되는가** | 한 트랜잭션 안에서 `hardReserved > hardBalance` 로 끝내면 커밋이 거부 |
| 4 | **변이 A** | `consumeReservation` 의 `hardReserved` 감산을 두 배로 → 음수가 나고 DB 가 거부하는지 |
| 4-b | **변이 C — 트리거가 `NEW` 를 보게 바꾼다** | 2-7 의 함정을 실제 코드로 재현: 정상 경로가 깨지는지 확인하고 되돌린다 |
| 5 | **변이 B** | DO 선행 검사가 실제로 막는가 — 음수 행을 심고 마이그레이션을 되돌린 DB 에 다시 적용 → `RAISE EXCEPTION` |
| 6 | **CI 드리프트 재확인** | 실제 마이그레이션으로 `prisma migrate diff --exit-code` → exit 0 (2-1 을 사본이 아니라 진짜로) |
| 7 | 전체 스위트 | `pnpm test` |
| 8 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

---

## 5. 하지 않을 것

- **상한을 즉시 CHECK 로 넣지 않는다.** 2-3 근거. 지연 트리거로 넣는다(3-3).
- **I4·I5(집계 = 행 합)를 DB 로 강제하지 않는다.** 여러 테이블을 가로지르는 규칙이라 트리거가 훨씬 무거워지고, 461 의 테스트 그물이 이미 본다.
- **`users.mileageBalance` 는 건드리지 않는다.** 응모 마일리지는 ADR-0008 이 별도 원장 없이 처리하기로 정한 다른 계통이고, 감사 DB-01 의 영향 범위에도 없다. 필요하면 별건.
- **앱 코드의 감산에 하한 조건을 추가하지 않는다.** 이 티켓은 **DB 층**을 세우는 일이다. 앱 층은 444·445 이후 별도로 본다.
- **기존 데이터를 자동으로 고치지 않는다.** 446 과 같다 — 사용자 돈이 걸린 판단을 마이그레이션이 조용히 내리지 않는다.

---

## 6. 열린 질문 — **셋 다 결정됐다**

> 사용자 결정: **Q1 넣는다 · Q2 넣는다 · Q3 지금 완전 검증으로 넣는다.**
> 아래는 물어볼 때 적은 내용이고, 셋 다 내 권고와 다르게(또는 같게) 정해진 근거를 남겨 둔다.
> Q1 은 결정 직후 2-7 에서 실측했고 그 결과가 3-3 의 설계를 바꿨다.

### Q1. 상한을 정말 빼는가 — `CONSTRAINT TRIGGER` 라는 길이 있다

CHECK 는 지연 불가지만 `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED` 는 **커밋 시점**에 돈다. 그러면 §8-2 의 중간 상태를 허용하면서 I1·I2 를 DB 가 강제할 수 있다.

**내 권고: 이번엔 넣지 않는다.** ① 트리거는 `schema.prisma` 에도 Prisma 도구에도 전혀 나타나지 않아 은닉성이 CHECK 보다 훨씬 크다 ② 커밋 시점 불변식 검사는 461 이 테스트 층에서 이미 하고 있고, 운영 층은 462(대사 잡)가 맡는다 ③ 시연을 앞두고 모든 잔액 트랜잭션에 트리거를 다는 것은 되돌리기 어려운 성능·디버깅 부담이다. **ADR-0010 의 "기각한 대안" 에 이 선택지를 근거와 함께 남긴다** — 나중에 다시 열릴 논의다.

### Q2. `walletAddress` 소문자 CHECK 를 끼워 넣을까

감사가 *"가장 값싸다, DB-01 작업 때 함께 넣는 것을 제안한다"* 고 적었다. 마이그레이션 파일 하나에 한 줄 더 넣으면 끝이다.

**내 권고: 넣지 않는다.** 지라 컨벤션이 *"제목에 서로 다른 두 일이 묶여 있으면 쪼갠다"* 이고, 이 티켓 제목은 *"잔액·예약 칸에 음수 금지"* 다. 무엇보다 **소문자 위반이 기존 데이터에 있으면 마이그레이션이 멈추는데**, 그 조사는 이 티켓의 검증 범위가 아니다. 별도 티켓으로 등록하는 것을 권고한다(등록할지 알려 주면 만든다).

### Q3. 마이그레이션을 `NOT VALID` 로 넣고 나중에 `VALIDATE` 할까

대용량 테이블이면 `ADD CONSTRAINT ... NOT VALID` → `VALIDATE CONSTRAINT` 로 잠금 시간을 줄인다.

**내 권고: 그냥 넣는다.** 프로토타입 규모라 전체 스캔이 순식간이고, `NOT VALID` 는 *"기존 위반은 눈감는다"* 는 뜻이라 **DO 선행 검사와 목적이 어긋난다.**

---

## 7. 변경 대상 파일 목록

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `NEW` | `be/prisma/migrations/20260914000000_balance_integrity_constraints/migration.sql` | DO 선행 검사 + `>= 0` CHECK 8개 + 지연 상한 트리거 + `walletAddress` 소문자 CHECK |
| `MODIFY` | `be/prisma/schema.prisma` | 해당 컬럼에 DB 제약 존재 주석 추가 |
| `NEW` | `be/test/db-constraints.integration-spec.ts` | 음수 거부 · 롤백 · **중간 상태 허용** · 커밋 시점 상한 거부 · 소문자 거부 |
| `NEW` | `docs/adr/0010-balance-check-constraints.md` | 즉시 CHECK 와 지연 트리거로 나눠 강제하는 결정 (ADR) |
| `MODIFY` | `docs/adr/README.md` | ADR 목록에 0010 등록 |
| `NEW` | `docs/result/backend/S15P21A503-445-balance-check-constraints.md` | 결과 문서 |

> `be/src/` (프로덕션 소스 코드)는 **전혀 건드리지 않는다.**

---

## 8. 커밋 계획

```bash
git add \
  be/prisma/migrations/20260914000000_balance_nonneg_checks/migration.sql \
  be/prisma/schema.prisma \
  be/test/db-constraints.integration-spec.ts \
  docs/adr/0010-balance-check-constraints.md \
  docs/adr/README.md \
  docs/plan/backend/S15P21A503-445-balance-check-constraints.md \
  docs/result/backend/S15P21A503-445-balance-check-constraints.md

git commit -m "feat: [S15P21A503-445] 잔액·예약 컬럼에 음수 방지 CHECK 제약 추가"
```

