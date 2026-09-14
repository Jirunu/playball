# S15P21A503-446 결과 — 인출 논스 UNIQUE 제약과 중복 접수 409 응답

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-446](https://ssafy.atlassian.net/browse/S15P21A503-446) |
| 브랜치 | `bugfix/S15P21A503-446-withdrawal-nonce-unique` (base `develop` = `0511d17`) |
| 계획서 | [`docs/plan/backend/S15P21A503-446-withdrawal-nonce-unique.md`](../../plan/backend/S15P21A503-446-withdrawal-nonce-unique.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `WD-01` · `DB-04` · `HND-06` 🔴 |

**한 줄 결과**
> **인출 버튼 더블클릭으로 전체 인덱싱을 멈출 수 있던** 구멍을 닫았다. DB 제약 하나와 그것을 409 로 옮기는 변환 하나다.

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **인덱서 커서** | 체인의 어느 블록까지 읽었는지 기록하는 값. 틱이 롤백되면 커서도 안 올라가 **같은 지점을 영원히 재시도**한다. |
| **논스(nonce)** | 인출 서명에 담기는 임의 uint256. 컨트랙트가 비트맵으로 사용 여부만 본다 — **서명 재사용을 막는 유일한 장치**다. |
| **P2002** | Prisma 의 UNIQUE 제약 위반 오류 코드. |
| **예약(reserved)** | 인출 접수가 Hard 잔액을 **잠그는** 것. 실제 차감은 온체인 소각 확정 때 일어난다. |

---

## 1. 무엇이 문제였나 — 걸리는 UNIQUE 가 논스 쪽이 아니었다

티켓은 *"`updateMany` 가 P2002 로 떨어진다"* 고만 적혀 있었다. 그런데 **`updateMany` 자체는 중복을 만들지 않으므로** 그것만으로는 P2002 가 설명되지 않는다. 코드를 따라가 실제 사슬을 확인했다.

```text
① 사용자가 인출 버튼을 두 번 누른다
     └─ 서명된 페이로드가 그대로 재전송된다 → 논스도 같다
          └─ 서명은 유효하므로 앞단 검증이 두 번 다 통과한다
               └─ REQUESTED 줄이 **두 개** 생긴다 (둘 다 201)

② 소각 로그 하나가 도착한다
     └─ withdraw.ts 의 updateMany where = (userId, WITHDRAW, nonce, REQUESTED)
          └─ **두 줄이 모두 매칭**된다
               └─ 두 줄에 **같은** chainId·txHash·logIndex 를 쓴다
                    └─ 🔴 @@unique([chainId, txHash, logIndex]) 위반 → P2002
                         └─ 인덱서 틱 전체 롤백 → **커서 영구 정지**
```

**걸리는 UNIQUE 는 논스 쪽이 아니라 좌표 쪽이다** (`schema.prisma:577`). 티켓 설명보다 한 단계 더 들어간 사실이고, 고칠 자리를 정하는 데 필요했다 — 좌표 UNIQUE 를 손대는 것이 아니라 **애초에 두 줄이 생기지 않게** 해야 한다.

### 1-1. 왜 🔴 이고 왜 오늘 올렸나

`deductAndInsert` 는 논스 중복을 **어디서도 검사하지 않았다.** 도달 조건이 *"버튼을 두 번 누른다"* 이고 악의가 필요 없다. **MVP 시연 중 일어날 법한 수준**이라 오늘 우선순위를 Medium → High 로 올렸다.

그리고 **멈추는 것은 인출만이 아니다.** 커서가 서면 충전 확정·베팅 확정·정산·수령이 전부 멈춘다.

> 온체인에서는 두 번째가 `_tryUseNonce` → `NonceAlreadyUsed` 로 막힌다. **그러나 그것은 DB 에 이미 두 줄이 생긴 뒤다.** 첫 번째가 성사되면 그 로그 하나가 두 줄을 동시에 물어 위 사슬을 발화시킨다. 온체인 방어로는 늦다.

---

## 2. 구조 — 무엇이 어디에 생겼나

```text
be/prisma/
├── schema.prisma                                  ← @@unique([userId, nonce])
└── migrations/20260911030000_withdrawal_nonce_unique/
      migration.sql                                ← ① DO 블록 선행 검사 ② CREATE UNIQUE INDEX

be/src/
├── common/errors/codes.ts                         ← WITHDRAW_NONCE_DUPLICATED (409)
├── modules/point-transactions/
│   ├── withdrawals.service.ts                     ← toInsertError: P2002 → 409
│   └── withdrawals.service.spec.ts                ← 단위 3건
└── indexer/handlers/withdraw.spec.ts              ← 왜 updateMany 를 유지하는지 + 단정 1건

be/test/withdrawal.e2e-spec.ts                     ← e2e 2건
```

**방어선은 DB 제약 하나다.** 서비스의 변환은 그 제약이 낸 오류를 **사용자가 이해할 응답으로 옮기는 것**뿐이고, 방어 자체가 아니다. 이 구분이 §3-2 의 설계 근거다.

---

## 3. 코드

### 3-1. 마이그레이션 — 자동 정리하지 않고 멈춘다

```sql
DO $$
DECLARE dup BIGINT;
BEGIN
  SELECT COUNT(*) INTO dup FROM (
    SELECT "userId", "nonce" FROM "point_transactions"
     WHERE "nonce" IS NOT NULL
     GROUP BY "userId", "nonce" HAVING COUNT(*) > 1
  ) d;
  IF dup > 0 THEN
    RAISE EXCEPTION '마이그레이션 중단: (userId, nonce) 중복 %건 발견. 확인 질의: SELECT …', dup;
  END IF;
END $$;

CREATE UNIQUE INDEX "point_transactions_userId_nonce_key"
    ON "point_transactions"("userId", "nonce");
```

중복 두 줄 중 어느 것이 살아야 하는지는 **예약·체인 좌표·상태를 함께 봐야** 정해진다. 마이그레이션이 임의로 고르면 사용자 돈이 걸린 판단을 조용히 내리는 것이 된다. `20260908070142_soft_hard_balance` 의 롤백 파일이 같은 이유로 `RAISE EXCEPTION` 한다.

**예외 메시지에 조사용 질의를 그대로 실었다** — 실패한 사람이 로그에서 복사해 psql 에 바로 붙여 넣을 수 있어야 한다.

**CHARGE 줄은 자동으로 빠진다.** `nonce` 가 nullable 이고 PostgreSQL 은 NULL 을 서로 다른 값으로 취급한다. `paymentId` UNIQUE 가 인출 줄을 비껴가는 것과 정확히 같은 원리이고, 그 설명이 이미 스키마에 있어 새로 쓰지 않고 가리켰다.

`rollback.sql` 은 두지 않았다 — `DROP INDEX` 한 줄이고 전제조건이 없다.

### 3-2. `withdrawals.service.ts` — 어느 제약인지 되묻지 않는다

`bets.service.ts` 의 `toInsertError` 는 P2002 를 받으면 **DB 에 다시 물어** 어느 UNIQUE 였는지 가린다(중복 참가 vs 논스 중복). 인출은 그럴 필요가 없다.

| UNIQUE | 인출 접수 시점의 값 | 걸리나 |
|---|---|---|
| `paymentId` | NULL (충전 전용) | ✗ NULL 은 서로 다르다 |
| `(chainId, txHash, logIndex)` | 전부 NULL — `deductAndInsert` 가 "끝까지 비워 둔다" | ✗ |
| `(userId, nonce)` | 둘 다 채워진다 | **✓ 이것뿐** |

이 표를 **코드 주석에 그대로 남겼다.** UNIQUE 가 늘면 단정이 틀려지는데, 근거가 없으면 다음 사람이 그 사실을 모른다.

```ts
private toInsertError(cause: unknown): unknown {
  if (!(cause instanceof Prisma.PrismaClientKnownRequestError) ||
      cause.code !== 'P2002') {
    return cause;                       // ← P2002 만 옮긴다
  }
  return new AppException(
    ERROR_CODES.WITHDRAW_NONCE_DUPLICATED,
    HttpStatus.CONFLICT,
    '이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요.',
  );
}
```

**P2002 만 옮긴다.** 연결 끊김 같은 다른 DB 오류를 409 로 바꾸면 *"재시도하면 되는 상황"* 을 *"다시 서명하라"* 로 안내하게 되고, 그 사용자는 영영 인출하지 못한다. 단위 테스트가 이것을 잠근다.

**부수 효과 둘** (둘 다 `create` 가 `reserveForWithdraw` 보다 먼저 실행되기 때문이다):
- 예약이 두 번 잠기지 않는다 — P2002 시 `reserveForWithdraw` 는 불리지도 않고 트랜잭션이 롤백된다
- 릴레이어 가스를 태우지 않는다 — 체인에 닿기 전에 409 로 끝난다

### 3-3. `codes.ts` — `BET_NONCE_DUPLICATED` 를 재사용하지 않았다

뜻은 같지만 **문구가 갈라져야 한다.** 인출하다 막힌 사용자에게 베팅 관련 안내가 나가면 안 된다. `WITHDRAW_INSUFFICIENT_BALANCE` 가 `BET_*` 를 재사용하지 않은 것과 같은 판단이고, 그 근거가 이미 `codes.ts` 에 적혀 있어 그것을 따랐다.

### 3-4. 🔴 `withdraw.ts` 의 `updateMany` 는 **바꾸지 않았다** — 완료 기준과 다르다

티켓 완료 기준은 *"`updateMany` 를 단일 행 지정으로 바꾼다"* 였다. **바꾸지 않기로 하고 계획서 Q1 에서 승인받았다.**

- UNIQUE 가 생기면 `(userId, nonce)` 는 **최대 1행**이다. P2002 위험은 제약 하나로 이미 사라졌다. `update` 로 바꿔서 더 막히는 것이 없다.
- 반대로 `update` 는 일치 행이 없을 때 **P2025 를 던진다.** 그 자리는 정상 경로다 — 재시작·리플레이·이미 확정된 줄이 매 틱 `count === 0` 으로 내려와 warn 만 남기고 지나간다. **인덱서 핸들러에서 예외가 새면 그것이 곧 커서 정지**이므로, 없애려는 위험을 다른 모양으로 되들이게 된다.

대신 **그 선택을 테스트와 주석으로 잠갔다** — `withdraw.spec.ts` 에 *"🔴 갱신 0건이어도 던지지 않는다"* 를 넣고, 조회 모양 단정 위에 왜 `updateMany` 인지를 적었다.

---

## 4. 검증 결과

### 4-1. 결함을 먼저 재현했다

제약을 넣기 전에 e2e 를 붙여 **두 번째 접수가 409 가 아니라 201** 임을 확인했다.

```
● 🔴 같은 논스로 두 번 접수하면 두 번째가 409 다 (S15P21A503-446)
    expected 409 "Conflict", got 201 "Created"
Tests: 2 failed
```

### 4-2. 🔴 DO 블록이 실제로 막는지 실측했다 (계획서 §4-3)

문서상 확인이 아니라 **테스트 DB 에 중복을 심고 마이그레이션 SQL 을 그대로 돌렸다.**

| 단계 | 결과 |
|---|---|
| 인덱스 DROP → 같은 `(userId, nonce)` 2줄 INSERT | 준비 완료 |
| 마이그레이션 SQL 실행 | **`ERROR: 마이그레이션 중단: (userId, nonce) 중복 1건 발견. 확인 질의: SELECT …`** |
| 인덱스가 생겼나 | **0개** — `RAISE` 가 `CREATE INDEX` 전에 끊었다 |
| 탐침 데이터 정리 후 재실행 | `DO` → `CREATE INDEX`, 인덱스 **1개** 복구 |

예외 메시지에 실린 조사 질의가 **그대로 복사 가능한 형태**로 출력되는 것도 확인했다.

### 4-3. 변이 실측 — P2002 변환 제거

| 되돌린 것 | 결과 |
|---|---|
| `toInsertError` 호출 제거 (`throw cause` 로 대체) | 단위 **1 failed / 31** · e2e **2 failed / 34** |

죽은 것은 의도한 셋뿐이다. **`🔴 중복 접수는 릴레이어를 부르지 않는다` 는 살아남았는데 그것이 맞다** — 매핑이 없어도 예외 자체가 전송을 막으므로, 그 테스트는 **다른 성질**(체인에 닿기 전에 끝난다)을 잠근다. 원복 후 전체 통과 확인.

> 제약 자체를 없애는 변이는 §4-1 의 재현이 같은 역할을 한다 — 제약 없이 돌렸을 때 e2e 2건이 정확히 실패했다.

### 4-4. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **1049 passed** (54 suites) — +4 |
| `be` e2e·통합 | **750 passed** · 29 skipped · 6 todo — +2 |

신규 6건:

| 어디 | 무엇 |
|---|---|
| 단위 — 논스 중복 3건 | 409 코드 · 릴레이어 미호출 · **P2002 아닌 오류는 그대로 통과** |
| e2e — 2건 | 2회 접수 시 두 번째 409 + 줄 1건 + `hardReserved` 1회분 / 그 뒤 소각 로그가 P2002 없이 확정 |
| 인덱서 — 1건 | 🔴 갱신 0건이어도 던지지 않는다 (§3-4 의 선택을 잠근다) |

**역방향 잠금은 없었다.**

### 4-5. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **0** |
| `pnpm typecheck` | **0** (shared · contracts · be · fe) |
| `pnpm depcruise` | **violations 0** (304 modules / 1,255 deps) |

> ⚠️ **계획서는 `depcruise` 를 생략한다고 했는데 실행했다.** 서비스에 `Prisma` **값 import** 를 새로 넣어 모듈 경계를 건드렸기 때문이다. 계획을 쓸 때는 타입만 쓸 줄 알았고, 실제로는 `PrismaClientKnownRequestError` 를 `instanceof` 로 봐야 해서 값 import 가 필요했다.

`pnpm migrate` → `pnpm generate` 순서를 지켰다. 다만 `migrate` 는 비대화형 환경에서 실패해 `prisma migrate deploy` 를 썼다(§5-2).

---

## 5. 도중에 겪은 것

### 5-1. 개발 DB 에 기존 중복은 **없었다**

개발 DB(`localhost:5442`)와 테스트 DB(`5443`) 모두 선행 검사를 통과해 마이그레이션이 적용됐다. **즉 지금까지 이 결함이 실제로 발화한 적은 없다.** 운영 배포 시에도 같은 검사가 먼저 돈다.

### 5-2. `pnpm migrate` 는 비대화형에서 못 쓴다

```
Error: Prisma Migrate has detected that the environment is non-interactive
```

`prisma migrate dev` 는 대화형 명령이다. **SQL 을 손으로 쓴 마이그레이션**이라 새로 만들 필요가 없어 `prisma migrate deploy` 로 적용했다. 두 DB 에 각각 돌렸다.

### 5-3. 🔴 마이그레이션 디렉터리를 엉뚱한 곳에 만들었다

셸의 작업 디렉터리가 `be/` 로 바뀌어 있는 것을 모르고 `be/prisma/...` 상대 경로로 만들어 **`be/be/prisma/migrations/...`** 가 생겼다. `prisma migrate deploy` 가 *"17 migrations found"* 로 답해(18이어야 한다) 알아챘다.

`Move-Item` 으로 옮기고 `be/be` 를 지웠다. **커밋에는 들어가지 않았다.**

> 배운 것: **경로를 쓰기 전에 작업 디렉터리를 확인한다.** 브랜치를 확인하는 것과 같은 종류의 습관이다. 개수가 안 맞는다는 신호(`17 vs 18`)가 없었으면 한참 헤맸을 것이다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🟡 FE 가 새 409 코드를 모른다

`WITHDRAW_NONCE_DUPLICATED` 를 FE 가 처리하지 않으면 기본 오류 문구가 나간다. 계획서 Q2 에서 **이 티켓은 코드만 추가하고 공유는 문서로 알리기로** 했다(514·516 처럼 FE 요청 문서를 만드는 것은 범위 초과, 오늘 릴리즈 중이라 FE 를 붙잡기 어려움).

**FE 담당자에게 전할 것**: `POST /point-transactions/withdrawals` 가 `409 WITHDRAW_NONCE_DUPLICATED` 를 낼 수 있다. 문구는 *"이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요."* 이고, 화면이 할 일은 **인출 서명 발급부터 다시** 하는 것이다(재시도 버튼이 같은 페이로드를 재전송하면 계속 409 다).

### 6-2. 🟡 더블클릭 자체는 FE 영역이다

서버가 스스로를 지키는 것이 이 티켓이었고, 그 목적은 달성했다. 다만 **사용자 경험으로는 여전히 두 번째 클릭이 409 를 본다.** 버튼 비활성화는 FE 몫이라 손대지 않았다(CLAUDE.md 3번, 다른 파트 영역).

### 6-3. 🔵 `bets` 와 키가 다르다

인출은 `(userId, nonce)`, 베팅은 `(walletAddress, nonce)` 다. 둘 다 같은 온체인 계정을 가리키므로 판정 결과는 같지만 **키가 다르다.** `point_transactions` 에 지갑 컬럼이 없어서(가입 때 바인딩되고 변경 API 가 없다) 이렇게 됐다. 문제는 아니지만 두 도메인을 함께 볼 때 헷갈릴 수 있어 적어 둔다.

### 6-4. 🔵 같은 종류의 정지 요인이 더 남아 있다

이 티켓은 **커서 정지 요인 하나**를 없앴다. 오늘 정리한 우선순위에서 같은 계열이 셋 더 있다.

```
446 ✅  인출 논스 중복 → P2002              ← 여기
457     정지를 관측할 수단이 없다 (High)
456     getLogs 상한 거절 → 영원히 재시도 (Medium)
455     타임아웃 없음 → 틱이 5분 점유 (Medium)
```

**457 이 특히 짝이다** — 이번 결함이 실제로 터졌다면 아무도 몰랐을 것이다.
