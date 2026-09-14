# S15P21A503-445 결과 — 잔액 무결성을 DB 층에서 강제

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-445](https://ssafy.atlassian.net/browse/S15P21A503-445) |
| 제목 | [BE] 잔액·예약 칸에 음수 금지 CHECK 제약 추가 |
| 브랜치 | `feature/S15P21A503-445-balance-check-constraints` (base `develop` = `f8796d7`) |
| 계획서 | [S15P21A503-445-balance-check-constraints.md](../../plan/backend/S15P21A503-445-balance-check-constraints.md) |
| ADR | [ADR-0010](../../adr/0010-balance-check-constraints.md) |
| 해소 | `DB-01` · `DB-11` |

**한 줄 결과** — 잔액·예약 8칸에 음수 금지 CHECK, 예약 상한(I1·I2)에 커밋 시점 지연 트리거, 지갑 주소에 소문자 CHECK 를 넣었다. 넣기 전에는 `hardBalance = -5` 도 `hardReserved > hardBalance` 도 대문자 지갑 주소도 **전부 그냥 통과**했다.

---

## 0. 개념 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **I1 · I2** | `0 ≤ softReserved ≤ softBalance` · `0 ≤ hardReserved ≤ hardBalance`. 정본은 [354 정책](./S15P21A503-354-soft-hard-balance-policy.md) §2-1 |
| **예약(reserved)** | 총액 **안에서** 잠긴 금액. 베팅·인출이 건다. 총액에서 빠지는 것이 아니라 쓸 수 없게 될 뿐이다 |
| **중간 상태** | 한 트랜잭션 안에서 잔액만 옮기고 재배정 전인 순간. §8-2 가 **정상으로 정의**한다 |
| **즉시 / 지연** | 문장이 끝날 때 검사하는가, 커밋할 때 검사하는가 |

---

## 1. 무엇이 문제였나

ADR-0009 가 세운 불변식을 **지키는 층이 앱 코드 하나뿐**이었다.

```
$ grep -rn "CHECK" be/prisma/migrations   →  0건 (18개 마이그레이션 전체)
```

그런데 잔액 갱신은 전부 타입 검사 밖의 `$executeRaw` 이고, 감산 세 곳(`consumeReservation` · `releaseReservation` · `clawbackSoft`)에는 **하한 조건이 없다.** 한 번 어긋나면 `hardReserved` 가 조용히 음수가 되고, `reserveForBet` 의 `LEAST(amount, hardBalance − hardReserved)` 가 음수를 내어 **Soft 를 실제보다 많이 잠근다.** 오류는 나지 않는다.

---

## 2. 구조 — 무엇이 어디에 생겼나

```
be/prisma/
├── migrations/20260914000000_balance_integrity_constraints/
│   └── migration.sql          ← ① DO 선행 검사 ② CHECK 8개 ③ 지갑 CHECK ④ 지연 트리거
└── schema.prisma              ← 제약 존재를 알리는 주석 (Prisma 가 표현 못 한다)

be/src/reorg/
├── reorg.service.ts           ← 되돌림 트랜잭션만 I2 면제
└── reorg.service.spec.ts      ← 그 면제가 걸리는지 단위로 잠금

be/test/
└── db-constraints.integration-spec.ts   ← 신규 11건

docs/adr/0010-balance-check-constraints.md
```

### 2-1. 규칙마다 검사 시점이 다르다

| 규칙 | 대상 | 수단 | 시점 |
|---|---|---|---|
| 음수 금지 | `users` 4칸 · `bets` 2칸 · `point_transactions` 2칸 | `CHECK` | 문장 즉시 |
| I1 · I2 | `users` | `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED` | **커밋** |
| 지갑 소문자 | `users.walletAddress` | `CHECK` | 문장 즉시 |

**상한만 지연인 이유**는 §8-2 다.

> ⚠️ 중간 상태(잔액만 옮기고 `rebalance` 전)는 I1·I9 가 깨져 있는 것이 정상이다. **같은 트랜잭션 안에서 회복되므로 커밋 시점에는 언제나 성립한다.**

`confirmToHard` 가 정확히 그 모양이다. 즉시 CHECK 를 걸면 **정상 동작이 거부된다.** 그리고 PostgreSQL 의 `CHECK` 는 `DEFERRABLE` 이 될 수 없어 트리거가 유일한 길이다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 🔴 지연 트리거는 `NEW` 를 쓰면 목적을 정확히 배신한다

이 티켓에서 가장 틀리기 쉬운 한 줄이다.

지연된 AFTER ROW 트리거는 커밋 때 **큐에 쌓인 이벤트를 하나씩** 발화하고, 각 이벤트는 **그것을 큐에 넣은 문장 시점의 튜플**을 들고 온다. 그래서 `NEW` 를 믿으면 §8-2 가 정상이라고 정의한 중간 상태에서 그대로 터진다.

일회용 DB 로 확인했다.

```sql
BEGIN;
  UPDATE t SET a = 0;    -- 중간: a=0, b=0
  UPDATE t SET b = 5;    -- 중간: a=0, b=5   ← 위반
  UPDATE t SET a = 10;   -- 최종: a=10, b=5  ← 정상
COMMIT;
```

| 트리거 본문 | 결과 |
|---|---|
| `IF NEW.b > NEW.a` | 🔴 `ERROR: b(5) > a(0)` — 중간 이미지로 터지고 롤백 |
| 발화 시점에 현재 행 **재조회** | ✅ 커밋 성공 |
| 재조회 + 커밋 시점에도 위반 | ✅ `ERROR` + 롤백 — 잡아야 할 것은 잡는다 |

그래서 함수는 `NEW` 에서 **`id` 만** 꺼내고 값은 다시 읽는다.

```sql
SELECT "softBalance", "hardBalance", "softReserved", "hardReserved"
  INTO u FROM "users" WHERE "id" = NEW."id";
IF NOT FOUND THEN RETURN NULL; END IF;   -- 같은 트랜잭션에서 지워졌다
```

**나중에 이 설계를 변이로 되돌려 확인했다** — §4-3 변이 C 가 실제 프로덕션 경로(`bet-placement`)까지 깨뜨린다.

### 3-2. 🔴 계획서에 없던 충돌 — 재조직 되돌림은 I2 의 예외다

트리거를 넣고 전체 e2e 를 돌렸더니 **815건 중 정확히 1건**이 깨졌다.

```
● 재조직 감지·처방 (통합) › 되돌림 뒤 예약이 잔액을 넘어도 베팅을 죽이지 않는다
```

그리고 이것은 테스트 픽스처 문제가 아니라 **이미 머지된 제품 결정**이었다 ([reorg.service.ts:369-372](../../../be/src/reorg/reorg.service.ts#L369-L372) · 정책 §5-1 ⑤).

> ⚠️ 후속 베팅·인출을 자동으로 죽이지 않는다. 되돌림이 가용 Hard 를 줄여 `hardReserved > hardBalance` 가 될 수 있는데, **재조직은 드물고 잘못 죽이면 되살릴 수 없다.** 경고만 남긴다.

체인이 되감기면 지갑의 토큰이 실제로 사라지는데 그 돈에 걸린 베팅은 살려 둔다. **그 순간 I2 는 진짜로 성립하지 않는다.** 면제 없이 트리거를 걸면 되돌림 트랜잭션이 커밋에서 거부되어 **충전이 `COMPLETED` 로 남는다** — 막으려던 것보다 나쁘다.

→ **그 한 경로만** 스스로를 면제한다.

```ts
// reorg.service.ts — revertConfirmed 의 트랜잭션 첫 줄
await tx.$executeRawUnsafe("SET LOCAL app.allow_over_reservation = 'on'");
```

`SET LOCAL` 이라 트랜잭션과 함께 사라진다. 세 가지를 실측했다.

| 상황 | 결과 |
|---|---|
| 플래그 없이 커밋 시점 위반 | 거부 ✅ |
| `SET LOCAL` + 위반 | 커밋 ✅ (설정이 커밋 시점 트리거에서 보인다) |
| 그 **다음** 트랜잭션에서 위반 | 거부 ✅ (새지 않는다) |

### 3-3. 선행 검사는 세 종류를 따로 센다

446 과 같은 방침이다 — **자동으로 고치지 않는다.** 음수 잔액을 0 으로 올릴지 다른 칸에서 뺄지는 사용자 돈이 걸린 판단이고, 마이그레이션이 조용히 정할 일이 아니다. 예외 메시지에 조사 질의를 그대로 실어 psql 에 바로 붙여 넣게 했다.

🔴 **상한 위반도 함께 센다.** 트리거는 기존 행을 검사하지 않으므로, 이미 깨진 사용자를 두고 지나가면 그 사람은 다음 갱신 때 영문 모르고 막힌다.

### 3-4. Prisma 는 이 제약들을 모른다 — 양날이다

**좋은 쪽**: CI 의 드리프트 검사가 깨지지 않는다.

```
prisma migrate diff --from-migrations ... --to-schema ... --exit-code
  →  No difference detected.  exit 0
```

**나쁜 쪽**: `schema.prisma` 만 읽는 사람에게는 제약이 **존재하지 않는다.** 그래서 해당 컬럼 옆에 무엇이 걸려 있고 정의가 어느 파일에 있는지 적었다. 동작은 바뀌지 않는다.

---

## 4. 검증 결과

### 4-1. 재현 — 제약이 없던 상태

```sql
UPDATE users SET "hardReserved" = -1, "hardBalance" = -5, "softReserved" = 999;
UPDATE users SET "walletAddress" = '0xAAAA...';
```

| 컬럼 | 값 |
|---|---|
| `hardBalance` | **-5** |
| `hardReserved` | **-1** |
| `softReserved` / `softBalance` | **999 / 0** |
| `walletAddress` | `0xAAAABBBB...` (대문자) |

전부 통과했다.

### 4-2. 적용 후 — 네 가지가 모두 막힌다

| # | 시도 | 결과 |
|---|---|---|
| 2 | 음수 UPDATE | `23514 users_hardBalance_nonneg` 거부 |
| 3-b | **중간에 상한을 깨고 커밋 시점에 회복** | ✅ **통과** (400 / 300) |
| 3-c | 커밋 시점에도 상한 위반 | `I2 위반: hardReserved(9999) > hardBalance(400)` 거부 + 롤백 |
| Q2 | 대문자 지갑 주소 | `users_walletAddress_lowercase` 거부 |

**3-b 가 이 설계의 핵심이다.** 이것이 실패하면 상한 검사가 정상 동작을 죽인다.

### 4-3. 변이 실측

| # | 변이 | 결과 |
|---|---|---|
| **A** | `consumeReservation` 의 `hardReserved` 감산을 두 배로 | `23514 users_hardReserved_nonneg` 로 **DB 가 거부** |
| **B** | 음수 행이 있는 DB 에 마이그레이션 적용 | `P0001 마이그레이션 중단: 음수 잔액·예약 1건` + 조사 질의 출력 |
| **C** | 트리거를 **`NEW` 기반**으로 교체 | **4 failed** — 🔴 `bet-placement` e2e 가 `I1 위반(NEW): softReserved(3000) > softBalance(0)` 로 깨진다. **실제 프로덕션 경로다** |
| **D** | 재조직 **면제 스위치 제거** | 단위 **1 failed** + 통합 **1 failed** |

> **변이 D 를 한 번 잘못 읽었다.** 처음 측정에서 통합이 10/10 통과했는데, 확인해 보니 앞선 변이 B 실험이 테스트 DB 의 제약을 지운 채였다 — 검사할 것이 없어서 통과한 것이었다. 제약을 다시 적용하고 재측정해 위 숫자를 얻었다. **초록색을 근거로 쓰기 전에 그 초록이 무엇을 검사한 것인지 확인해야 한다.**

### 4-4. 전체 스위트

```
shared            58 passed / 58
be 단위         1211 passed / 1211   (+23: 신규 11 · reorg 면제 1 · 나머지는 461 이후 기준선)
e2e · 통합       791 passed · 29 skipped · 6 todo / 826
```

### 4-5. 정적 검사

```
pnpm lint       0
pnpm typecheck  0
pnpm depcruise  0   (332 modules, 1383 dependencies)
prisma migrate diff --exit-code  →  0 (드리프트 없음)
```

---

## 5. 티켓 문구와 다른 점

| 티켓 | 실제 | 처리 |
|---|---|---|
| *"마이그레이션 11개"* | **18개** | CHECK 0건인 사실은 그대로 |
| *"예약 **2**칸"* | 감사 원문은 **4칸** | **8칸 전부** 대상으로 했다. `point_transactions` 두 칸은 `clawbackSoft` 가 감산하는 자리라 빼면 안 된다 |
| *"§3-1 의 중간 상태 허용"* | 중간 상태 문장은 **§8-2** | §3-1 은 접수 배정 규칙이다 |
| *"상한까지 넣을지는 ADR 로 남긴다"* | **넣기로 결정**하고 ADR 에 기록 | ADR-0010 |

---

## 6. 아직 안 끝난 것 · 남은 위험

### 🔴 면제 스위치는 구멍이다

`SET LOCAL app.allow_over_reservation` 을 다른 곳에서 켜면 그 트랜잭션은 I1·I2 무방비가 된다. 지금은 `reorg.service.ts` 한 곳뿐이고 **단위 스펙이 호출 횟수를 1 로 못 박아** 두었지만, 늘어나면 보증이 사라진다. 늘릴 때는 ADR-0010 을 함께 고쳐야 한다.

### 🔴 제약이 `schema.prisma` 에 나타나지 않는다

주석을 남겼지만 주석은 강제되지 않는다. 컬럼을 옮기거나 모델을 다시 만들면 조용히 사라질 수 있다.

### 🟡 I4 · I5 는 여전히 DB 가 보지 않는다

집계 = 행 합 규칙은 여러 테이블을 가로질러 트리거가 훨씬 무거워진다. [461](./S15P21A503-461-invariants-fixture.md) 의 테스트 그물과 462 의 대사 잡만 잡는다.

### 🟡 성능 — 커밋마다 사용자당 SELECT 한 번

잔액을 만지는 모든 트랜잭션에 붙는다. 프로토타입 규모에서는 측정되지 않았지만 **부하 시험을 한 적이 없다.**

### 🔵 `users.mileageBalance` 는 대상이 아니다

응모 마일리지는 ADR-0008 이 별도 원장 없이 처리하기로 정한 다른 계통이고 감사 DB-01 의 영향 범위에도 없다. 필요하면 별건.

### 🔵 보고만 — 감사의 `BAL-01` 은 그대로다

`consumeReservation('BET')` 이 `bets.reservedSoft` 를 0 으로 덮으면서 `users.softReserved` 는 안 뺀다. **이번 CHECK 로는 안 잡힌다** — 음수가 아니라 *"집계가 줄지 않는다"* 라서 I4 위반이고, I4 는 DB 가 보지 않는다. 도달 가능한지도 확인하지 않았다. **444 가 볼 자리**로 남긴다.
