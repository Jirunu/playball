# S15P21A503-446 계획 — 인출 논스 UNIQUE 제약과 중복 접수 409 응답

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-446](https://ssafy.atlassian.net/browse/S15P21A503-446) |
| 제목 | [BE] 인출 논스 UNIQUE 제약과 중복 접수 409 응답 |
| 브랜치 | `bugfix/S15P21A503-446-withdrawal-nonce-unique` (base `develop` = `0511d17`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| SP · 우선순위 | 3 · **High** (오늘 Medium 에서 올렸다) |
| 해소 | `WD-01` · `DB-04` · `HND-06` 🔴 |

**완료 기준 (티켓 원문)**
> `(userId, nonce)` UNIQUE 마이그레이션이 적용되고(nonce 가 nullable 이라 CHARGE 줄은 자동 제외), 같은 논스로 인출을 2회 접수하면 두 번째가 409 다(지금은 201). `withdraw.ts` 의 `updateMany` 를 단일 행 지정으로 바꾼다. 기존 중복 데이터를 DO 블록으로 선행 검사한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 정지 사슬을 코드로 확인했다

티켓은 *"`updateMany` 가 P2002 로 떨어진다"* 고만 적혀 있어, **어떤 UNIQUE 에 걸리는지**를 먼저 확인했다. `updateMany` 자체는 중복을 만들지 않으므로 그것만으로는 P2002 가 설명되지 않는다.

```text
① 사용자가 인출 버튼을 두 번 누른다 (서명된 페이로드 그대로 재전송 → 같은 논스)
     └─ point_transactions 에 (userId, nonce) UNIQUE 가 없다
          └─ REQUESTED 줄이 **두 개** 생긴다 (둘 다 201)
② 소각 로그 하나가 도착한다
     └─ withdraw.ts:86 updateMany 의 where 가 (userId, WITHDRAW, nonce, REQUESTED)
          └─ **두 줄이 모두 매칭**된다
               └─ 두 줄에 **같은** chainId·txHash·logIndex 를 쓴다
                    └─ @@unique([chainId, txHash, logIndex]) 위반 → P2002
                         └─ 인덱서 틱 전체 롤백 → **커서 영구 정지**
```

걸리는 UNIQUE 는 논스 쪽이 아니라 **좌표 쪽**이다 ([schema.prisma:577](../../../be/prisma/schema.prisma#L577)). 티켓 설명보다 한 단계 더 들어간 사실이고, 결과 문서에 남긴다.

**멈추는 것은 인출만이 아니다.** 인덱서 커서가 서면 충전 확정·베팅 확정·정산·수령이 전부 멈춘다.

### 1-2. 도달 난이도가 이 티켓을 High 로 만든다

`deductAndInsert` 는 논스 중복을 **어디서도 검사하지 않는다** ([withdrawals.service.ts:484-524](../../../be/src/modules/point-transactions/withdrawals.service.ts#L484-L524)). 앞단의 서명 검증도 같은 서명을 두 번 보내면 두 번 다 통과한다 — 서명은 유효하기 때문이다.

즉 **인출 버튼 더블클릭**으로 재현된다. 악의가 필요 없다. MVP 시연 중 일어날 법한 수준이다.

> 온체인에서는 막힌다 — `_tryUseNonce` 가 두 번째를 `NonceAlreadyUsed` 로 되돌린다. **그러나 그것은 DB 에 이미 두 줄이 생긴 뒤다.** 첫 번째가 성사되면 그 로그 하나가 두 줄을 동시에 물어 위 사슬을 발화시킨다.

## 2. 현재 상태

**있는 것**

| 자산 | 위치 | 이 티켓이 쓰는 방식 |
|---|---|---|
| 같은 종류의 UNIQUE 선례 | `20260904230946_bet_wallet_nonce_unique` — `bets(walletAddress, nonce)` | 인출판을 만든다 |
| DO 블록 선행 검사 선례 | `20260908070142_soft_hard_balance` 와 그 `rollback.sql` | 그 형식을 따른다 |
| P2002 → 409 변환 관용구 | `bets.service.ts:632` `toInsertError` | 인출판을 만든다 |
| 409 논스 중복 코드 선례 | `ERROR_CODES.BET_NONCE_DUPLICATED` ([codes.ts:127](../../../be/src/common/errors/codes.ts#L127)) | `WITHDRAW_*` 를 새로 만든다 |
| NULL 은 서로 다르다는 판단 | `paymentId` 주석 ([schema.prisma:487-488](../../../be/prisma/schema.prisma#L487-L488)) | 같은 근거로 CHARGE 줄이 자동 제외된다 |

**없는 것**

- `point_transactions` 의 `(userId, nonce)` UNIQUE
- 접수 경로의 논스 중복 판정 — `deductAndInsert` 에 try/catch 가 없어 지금 P2002 가 나면 **500** 이다
- `WITHDRAW_NONCE_DUPLICATED` 오류 코드

## 3. 무엇을 할 것인가

### 3-1. `be/prisma/migrations/<timestamp>_withdrawal_nonce_unique/migration.sql` — 신규

```sql
-- ① 선행 검사 — 기존 중복이 있으면 아무것도 하지 않는다
DO $$
DECLARE dup BIGINT;
BEGIN
  SELECT COUNT(*) INTO dup FROM (
    SELECT "userId", "nonce" FROM "point_transactions"
     WHERE "nonce" IS NOT NULL
     GROUP BY "userId", "nonce" HAVING COUNT(*) > 1
  ) d;
  IF dup > 0 THEN
    RAISE EXCEPTION '마이그레이션 중단: (userId, nonce) 중복 %건 발견. 확인 질의: SELECT "userId", "nonce", COUNT(*), array_agg(id ORDER BY id) FROM "point_transactions" WHERE "nonce" IS NOT NULL GROUP BY "userId", "nonce" HAVING COUNT(*) > 1;', dup;
  END IF;
END $$;

-- ② 제약 추가
-- PostgreSQL 표준에 따라 NULL 값은 서로 다른 것으로 취급되므로,
-- nonce 가 NULL 인 충전(CHARGE) 행들은 다수 존재해도 제약에 걸리지 않는다.
CREATE UNIQUE INDEX "point_transactions_userId_nonce_key"
    ON "point_transactions"("userId", "nonce");
```

**자동 정리하지 않고 멈춘다.** 중복 두 줄 중 어느 것이 살아야 하는지는 예약·체인 좌표·상태를 봐야 정해지고, 마이그레이션이 임의로 고르면 **사용자 돈이 걸린 판단을 조용히 내리는 것**이 된다. `soft_hard_balance` 의 롤백 파일이 같은 이유로 `RAISE EXCEPTION` 한다.

> 예외 메시지에 **조사용 SELECT 를 그대로 넣었다.** 실패한 사람이 로그에서 바로 복사해 psql 에 붙여 넣을 수 있다.

`rollback.sql` 은 두지 않는다 — `DROP INDEX` 한 줄이고 전제조건이 없다. 선례(`soft_hard_balance`)가 롤백 파일을 둔 것은 데이터 이관이 있었기 때문이다.

### 3-2. `be/prisma/schema.prisma` — `@@unique([userId, nonce])` 추가

`@@unique([chainId, txHash, logIndex])` 옆에 붙인다. **왜 CHARGE 줄이 안 걸리는지**를 주석으로 남긴다 — `paymentId` 가 이미 같은 설명을 하고 있으므로 그것을 가리킨다.

### 3-3. `be/src/common/errors/codes.ts` — `WITHDRAW_NONCE_DUPLICATED` 추가

`BET_NONCE_DUPLICATED` 와 같은 뜻이지만 **문구가 갈라져야 한다** — 인출하다 막힌 사용자에게 베팅 안내가 나가면 안 된다. `WITHDRAW_INSUFFICIENT_BALANCE` 가 `BET_*` 를 재사용하지 않은 것과 같은 판단이고, 그 근거가 이미 [codes.ts:181-183](../../../be/src/common/errors/codes.ts#L181-L183) 에 적혀 있다.

### 3-4. `be/src/modules/point-transactions/withdrawals.service.ts` — P2002 → 409

`createWithdrawal` 의 `deductAndInsert` 호출부를 try/catch 로 감싼다.

```ts
import { Prisma } from '../../generated/prisma/client';

// ... createWithdrawal 내부
let withdrawal: { id: bigint; status: string };
try {
  withdrawal = await this.deductAndInsert(
    BigInt(user.userId),
    amount,
    request,
  );
} catch (cause) {
  // 🔴 어느 제약인지 되물을 필요가 없다 (S15P21A503-446).
  // 인출 INSERT 에서 걸릴 수 있는 UNIQUE 는 `(userId, nonce)` 하나뿐이다 —
  // `paymentId` 는 NULL 이고, 체인 좌표 셋은 접수 시점에 비워 둔다.
  if (
    cause instanceof Prisma.PrismaClientKnownRequestError &&
    cause.code === 'P2002'
  ) {
    throw new AppException(
      ERROR_CODES.WITHDRAW_NONCE_DUPLICATED,
      HttpStatus.CONFLICT,
      '이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요.',
    );
  }
  throw cause;
}
```

`bets.service.ts` 의 `toInsertError` 와 달리 **어느 제약인지 SELECT 로 되물을 필요가 없다** — 이 INSERT 가 걸릴 수 있는 UNIQUE 는 `(userId, nonce)` 하나뿐이다. 그 근거를 코드 주석으로 남긴다.

**부수 효과와 안전성 이점:**
- **잔액 예약 안전성**: `deductAndInsert` 내부에서 `pointTransaction.create` 가 먼저 실행되고 `reserveForWithdraw` 가 뒤따른다. 즉 P2002 발생 시 `reserveForWithdraw` 는 호출조차 되지 않고 트랜잭션이 롤백되므로 `hardReserved` 오염이 원천 차단된다.
- **릴레이어 가스 낭비 방지**: 2번째 중복 요청은 DB 레벨에서 즉시 409 로 차단되어 `relayerTx.withdrawFor` 를 호출하지 않는다. 온체인에서 `NonceAlreadyUsed` revert 를 맞으며 릴레이어 가스를 낭비하는 문제를 사전에 방어한다.

### 3-5. 테스트

| 어디 | 무엇 | 세부 검증 내용 |
|---|---|---|
| `withdrawals.service.spec.ts` | P2002 변환 단위 테스트 | • `ptCreate` 에 P2002 모킹 시 **409 · `WITHDRAW_NONCE_DUPLICATED`** 단정<br>• 409 발생 시 `relayerTx.withdrawFor` 가 절대 호출되지 않음 단정<br>• P2002 가 아닌 일반 DB 오류는 409 로 변환되지 않고 그대로 throw 됨을 단정 |
| `withdrawal.e2e-spec.ts` | 실 DB 2회 접수 E2E | 🔴 **동일 서명으로 2회 접수 → 1회차 201, 2회차 409**<br>• DB 상 `(userId, nonce)` 행이 정확히 1건만 생성됨을 단정<br>• `user.hardReserved` 가 1회분(`AMOUNT`)만 잠겨 있음을 단정(중복 잠금 방지)<br>• 이후 소각 로그 도착 시(`deliverWithdrawnLog`) P2002 없이 정상 확정(COMPLETED)됨을 단정 |
| `withdraw.spec.ts`(인덱서) | 멱등 핸들러 단정 보강 | 🔴 **UNIQUE 가 보장하는 것을 명시** — 후보가 최대 1건이라는 사실을 조회 모양과 주석으로 잠그고, 기존 `updateMany` 멱등성(count=0 시 경고 후 정상 통과)을 유지 |

### 3-6. 파일 목록 및 커밋 계획

| 파일 | 구분 | 변경 |
|---|---|---|
| `be/prisma/schema.prisma` | MODIFY | `PointTransaction` 모델에 `@@unique([userId, nonce])` 추가 |
| `be/prisma/migrations/<ts>_withdrawal_nonce_unique/migration.sql` | NEW | 선행 검사 DO 블록 + `CREATE UNIQUE INDEX` |
| `be/src/common/errors/codes.ts` | MODIFY | `WITHDRAW_NONCE_DUPLICATED` 에러 코드 추가 |
| `be/src/modules/point-transactions/withdrawals.service.ts` | MODIFY | `deductAndInsert` 호출부 P2002 → 409 예외 변환 |
| `be/src/modules/point-transactions/withdrawals.service.spec.ts` | MODIFY | P2002 발생 시 409 변환 단위 테스트 추가 |
| `be/test/withdrawal.e2e-spec.ts` | MODIFY | 같은 논스로 2회 접수 시 2번째 409 응답 E2E 테스트 추가 |
| `be/src/indexer/handlers/withdraw.spec.ts` | MODIFY | UNIQUE 기반 최대 1행 갱신 주석 및 단정 보강 |
| `docs/plan\|result/backend/S15P21A503-446-*.md` | NEW | 계획서 및 결과 문서 |

**커밋 메시지**

```text
fix: [S15P21A503-446] 인출 논스 UNIQUE 제약 추가 및 중복 접수 409 응답 매핑
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 결함을 먼저 재현한다 | 제약 없이 e2e 를 돌려 **두 번째가 201** 임을 확인(실패하는 테스트) |
| 2 | 마이그레이션 적용 | `pnpm migrate` → `pnpm generate` (순서 고정, CLAUDE.md 7번) |
| 3 | 선행 검사가 실제로 막는가 | 중복 2줄을 심고 마이그레이션을 돌려 `RAISE EXCEPTION` 확인 → **되돌리고 정상 적용** |
| 4 | 409 가 나오는가 | 1번 테스트가 통과로 뒤집힌다 |
| 5 | 변이 | 서비스의 P2002 catch 제거 → 그 테스트만 실패(500 이 됨) |
| 6 | 회귀 | `pnpm test` 전체 |
| 7 | 정적 검사 | `pnpm lint` · `pnpm typecheck` 각 1회 (MR 직전) |

`pnpm depcruise` 는 실행 대상이 아니다 — 모듈 경계를 바꾸지 않는다.

> ⚠️ **3번은 test DB 에서만 한다.** 개발 DB 에 중복이 실제로 있으면 그것부터 보고한다.

---

## 5. 하지 않을 것

- **기존 중복 데이터를 자동 정리하지 않는다.** §3-1 의 이유.
- **`bets` 쪽 논스 처리를 건드리지 않는다.** 이미 UNIQUE 가 있다.
- **인출 접수에 멱등키(`Idempotency-Key`)를 도입하지 않는다.** `api_convention` §8 이 도입하지 않기로 했고, 논스가 그 역할을 한다.
- **더블클릭을 FE 에서 막는 작업을 하지 않는다.** 다른 파트의 영역이고, 서버가 스스로를 지키는 것이 이 티켓이다. (FE 에 알릴 가치는 있다 — 결과 문서에 남긴다.)

---

## 6. 열린 질문

**Q1. `withdraw.ts` 의 `updateMany` 를 정말 단일 행 지정으로 바꿔야 하나?** — 🔴 **티켓과 다른 결론이다**

완료 기준은 바꾸라고 하는데, 코드를 정밀 확인하고 나니 **`updateMany` 를 유지하는 쪽이 안전하다**고 판단했다.

1. **DB 레벨의 물리적 보장**: `point_transactions_userId_nonce_key` UNIQUE 가 걸리면 `(userId, nonce)` 매칭 행은 DB 수준에서 **최대 1행(0 또는 1)**임이 보장된다. 따라서 `updateMany` 를 써도 두 줄이 동시에 갱신되어 좌표 UNIQUE(P2002)가 터지는 시나리오가 원천 차단된다.
2. **`update` 로 변경 시의 치명적 위험**: Prisma 의 `update` 는 매칭되는 행이 없으면 **`P2025 (Record to update not found)` 예외를 던진다.** 현재 인덱서는 재시작·리플레이·이미 확정된 로그가 도착했을 때 `count === 0` 으로 경고만 남기고 통과하는 **정상적인 멱등 경로**를 갖고 있다([:107-115](../../../be/src/indexer/handlers/withdraw.ts#L107-L115)). `update` 로 바꾸면 이 정상 경로마다 P2025 예외가 터져, 핸들러에서 예외가 새어나가 **인덱서 커서가 영구 정지**된다.
3. 이 예외를 막으려면 `update` 주변에 P2025 catch 블록을 덧대어야 하는데, 굳이 잘 돌고 있는 멱등 가드를 부수고 예외 기반 흐름 제어로 바꿀 이유가 없다.

→ **권고: `updateMany` 를 유지하고, UNIQUE 가 최대 1행 갱신을 보장한다는 사실을 코드 주석과 테스트로 못 박는다.** 완료 기준의 의도(*"복수 행이 동시에 갱신되는 위험을 없애라"*)는 DB 제약으로 완벽히 달성된다.

**Q2. FE 에 새 409 코드를 알려야 하는데, 언제 하나?**

`WITHDRAW_NONCE_DUPLICATED` 를 FE 가 모르면 기본 오류 문구가 나간다. 514(오류 코드 분리)·516(응모 충돌 코드)이 FE 요청 문서를 두고 맞춘 선례가 있다.

→ **권고: 이 티켓에서는 코드만 추가하고, FE 공유는 결과 문서에 적어 알린다.** 문서를 새로 만드는 것은 범위를 넘고, 오늘 릴리즈 중이라 FE 를 붙잡기 어렵다. 화면 문구가 급하면 별도 티켓이 맞다.

**Q3. 마이그레이션 이름**

`withdrawal_nonce_unique` 로 하려 한다. 실제 컬럼은 `point_transactions` 이지만 **적용 대상이 인출 줄뿐**이라 도메인 이름이 읽기 쉽다고 봤다. `point_transaction_nonce_unique` 가 낫다고 보시면 그렇게 한다.

---

> ⛔ 여기서 멈춘다. 확인해 주시면 §3 부터 진행한다.
