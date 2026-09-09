# [S15P21A503-355] Soft/Hard Balance 원장 모델 도입 — 계획

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-355](https://ssafy.atlassian.net/browse/S15P21A503-355) — `[BE] Soft/Hard Balance 원장 모델 도입` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-355-soft-hard-balance-ledger` (from `develop`) |
| **담당** | 이정태 |
| **선행** | [S15P21A503-354](https://ssafy.atlassian.net/browse/S15P21A503-354) 완료 — 정책 정본 [`docs/result/backend/S15P21A503-354-soft-hard-balance-policy.md`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) · [`ADR-0009`](../../adr/0009-soft-hard-balance.md) |

**티켓의 완료 기준 (원문)**

1. 가용 베팅액 `=(Soft−Soft예약)+(Hard−Hard예약)`, 가용 인출액 `=Hard−Hard예약` 을 **원자적으로 검증**하고 **예약 ≤ 해당 잔액**을 보장한다
2. 기존 잔액·진행 중 충전·베팅·인출을 **중복 계산 없이 이관**하고 **롤백을 검증**한다
3. Hard 는 체인 잔액의 DB 투영이며 **제출·확정·재조직 시 대사 기준을 정의**한다
4. (분담) 이정태가 `schema.prisma`·마이그레이션·**공용 예약 갱신 계약**을 소유한다

> **범위 결정 (2026-09-08, 사용자 확정)** — **B안**: 이 티켓이 `pointBalance` 호출부 전환과
> 컬럼 제거까지 한다. 354 §7-4 의 파일 경계상 이예준 소유인 파일들을 건드리므로
> **사용자가 팀에 별도로 공유하기로 했다.** 그 결과 Q2(백필 시점)는 자동으로 해소된다 —
> 컬럼 제거와 백필이 같은 MR 안에 있어 낡을 구간이 없다.

---

## 1. 왜 이 작업이 필요한가

354 가 정책을 확정했지만 **코드·스키마는 한 줄도 바뀌지 않았다.** 지금 DB 에는 잔액 칸이
`users.pointBalance` 하나뿐이라, *"확정된 1000 중 300 이 묶였다"* 와 *"미확정 1000 이 있다"* 가
같은 숫자로 보인다.

후속 356~363 아홉 개 티켓이 전부 이 구분 위에 서 있다. 그중 여섯 개(356·358·359·360·361)는
354 §7-1 이 정의한 **공용 잔액 함수 8개를 호출하는 것**이 작업 내용이다. 그 함수가 없으면
아무도 착수할 수 없다. **이 티켓은 그 여섯 개의 공통 선행 조건이다.**

---

## 2. 현재 상태

### 2-1. 스키마 — 잔액 칸이 하나뿐이다

[`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma)

| 모델 | 지금 있는 것 | 없는 것 |
|---|---|---|
| `User` (62행) | `pointBalance BigInt @default(0)` — *"표시용 선반영 잔액 — 원본은 체인 balanceOf"* | `softBalance` · `hardBalance` · `softReserved` · `hardReserved` |
| `Bet` (279행) | `amount` — 주석에 *"접수 즉시 pointBalance 차감"* | `reservedSoft` · `reservedHard` |
| `PointTransaction` (363행) | `chainId` · `txHash` · `logIndex` · `blockNumber` | `softGranted` · `reservedHard` · `blockHash` |

🔴 **컬럼명은 camelCase 그대로다.** [`20260831060349_erd_v43/migration.sql:18`](../../../be/prisma/migrations/20260831060349_erd_v43/migration.sql)
이 `"pointBalance" BIGINT NOT NULL DEFAULT 0` 로 만들었다 — Prisma 필드에 `@map` 이 없어서
DB 컬럼도 따옴표 붙은 camelCase다. **354 §1-4 표 A 의 예시 SQL(`hard_reserved + $1 <= hard_balance`)은
이 저장소에서 그대로 쓰면 컬럼을 못 찾는다.** 실제 문장은 `"hardReserved" + $1 <= "hardBalance"` 여야 한다.
(CLAUDE.md §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿는다"* — 결과 문서에 보고한다.)

### 2-2. `pointBalance` 를 쓰는 지점 — 전수 조사 결과

`be` 전체 **38개 파일 116곳**. 프로덕션 **7개 파일 · 11곳**, 나머지는 테스트 20개 · DTO 주석 · 시드다.

| # | 파일 | 지금 하는 일 | 바뀐 뒤 |
|---|---|---|---|
| 1 | [`indexer/handlers/transfer.ts:132`](../../../be/src/indexer/handlers/transfer.ts) | 민팅 확정 `+= value` | `confirmToHard` |
| 2 | [`indexer/handlers/claim.ts:142`](../../../be/src/indexer/handlers/claim.ts) | 상금 수령 `+= amount` | `hard +=` + `rebalance` |
| 3 | [`indexer/handlers/bet.ts:230`](../../../be/src/indexer/handlers/bet.ts) | 온체인 거절 환불 `+= amount` | `releaseReservation` |
| 4 | [`relayer/relayer.service.ts:317`](../../../be/src/relayer/relayer.service.ts) | 만료 환불 `+= amount` | `releaseReservation` |
| 5 | [`withdrawals.service.ts:476`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | 인출 접수 조건부 차감 | `reserveForWithdraw` |
| 6 | [`withdrawals.service.ts:619`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | 인출 실패 복구 `+= amount` | `releaseReservation` |
| 7 | [`withdrawals.service.ts:669`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | `assertBalance` 선조회 | 가용 인출액 파생 |
| 8 | [`bets.service.ts:442`](../../../be/src/modules/bets/bets.service.ts) | 베팅 접수 조건부 차감 | `reserveForBet` |
| 9 | [`bets.service.ts:468`](../../../be/src/modules/bets/bets.service.ts) | 접수 응답용 재조회 | 가용 베팅액 파생 |
| 10 | [`bets.service.ts:781`](../../../be/src/modules/bets/bets.service.ts) | `assertBalance` 선조회 | 가용 베팅액 파생 |
| 11 | [`users.service.ts:39,60`](../../../be/src/modules/users/users.service.ts) | `GET /me` 응답 | 가용 베팅액 파생 |

**여기에 354 §2-2 가 경고한 "검색에 안 잡히는 신규 2곳"이 더해진다.**

| # | 파일 | 지금 | 바뀐 뒤 |
|---|---|---|---|
| 12 | [`indexer/handlers/bet.ts`](../../../be/src/indexer/handlers/bet.ts) 온체인 **확정** | **아무것도 안 한다** (접수가 이미 차감) | `consumeReservation` |
| 13 | [`indexer/handlers/withdraw.ts`](../../../be/src/indexer/handlers/withdraw.ts) 소각 **확정** | **아무것도 안 한다** | `consumeReservation` |

🔴 **12·13 을 빠뜨리면 예약이 영원히 안 풀리고 사용자가 같은 돈을 두 번 쓴다.**

### 2-3. 🟢 지금 시점에 전환하면 **외부 동작이 하나도 안 바뀐다**

B안의 위험이 낮은 결정적 이유다. 선지급(`grantSoft`)은 356 이므로 **이 MR 이후에도 `softBalance` 는 항상 0** 이다.
그러면 두 파생값이 같은 수로 붕괴한다.

```text
가용 베팅액 = (0 − 0) + (hard − hardReserved) = hard − hardReserved
가용 인출액 =            hard − hardReserved   ← 같다
```

그리고 이관 공식(354 §6-3)이 그 값을 이관 전 `pointBalance` 와 일치시킨다. 경로별로 확인하면:

| 경로 | 지금 | 바뀐 뒤 | 가용액 변화 |
|---|---|---|---|
| 베팅 접수 | `pointBalance −= amount` | `hardReserved += amount` | 같다 |
| 베팅 온체인 확정 | 없음 | `hard −= a` · `hardReserved −= a` | 같다 |
| 베팅 거절·만료 | `pointBalance += amount` | `hardReserved −= amount` | 같다 |
| 인출 접수·확정·실패 | 위와 같은 꼴 | 위와 같은 꼴 | 같다 |
| 민팅 확정 | `pointBalance += value` | `soft(0) −= 0` · `hard += value` | 같다 |
| 상금 수령 | `pointBalance += amount` | `hard += amount` | 같다 |

**즉 이 티켓은 현재 시점에서 순수한 내부 표현 교체다.** API 응답의 `pointBalance` 필드는 이름도
값도 그대로다(354 §1-2). 356 이 `grantSoft` 를 부르기 시작하는 순간부터 두 값이 갈라진다.

### 2-4. 모듈 경계 — 공용 모듈은 `src/balance/` (최상위 peer)

공용 잔액 모듈은 `modules/bets` · `modules/point-transactions` · `indexer/handlers/*` · `relayer/`
**네 곳이 함께 부른다.** 그래서 `src/modules/` 안에는 둘 수 없다 —
[`be/.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs) 의 `no-cross-module-import` 가
`src/modules/A/` → `src/modules/B/` 를 금지한다.

`src/common/` 도 아니다. 지금 거기 있는 것은 auth 가드 · config 스키마 · error 코드 ·
`PrismaService` · filters · interceptors · swagger · health — **전부 인프라 횡단**이다
([`common/bigint-range.ts`](../../../be/src/common/bigint-range.ts) 하나가 애매하지만 그건 검증
상수라 오히려 인프라 쪽이다). 잔액 원장은 도메인 로직이다.

**저장소의 최상위는 계층이 아니라 "시스템에서의 역할"로 나뉘어 있다.**

```text
be/src/
  clients/    외부 어댑터 (chain port)
  common/     인프라 횡단
  indexer/    온체인 로그 → DB 프로젝션      ← 도메인 무거움, 최상위
  modules/    HTTP API 도메인 모듈
  relayer/    배치 전송 워커                 ← 도메인 무거움, 최상위
  balance/    잔액·예약 원장                 ← 신규
```

`indexer/` 와 `relayer/` 가 선례다 — 둘 다 도메인 덩어리인데 `common/` 밑이 아니라 최상위에 있고,
**둘 다 지금 잔액을 직접 쓴다.** 그 둘을 포함해 네 곳이 부르는 모듈이라면 같은 높이가 맞다.

이름을 `balance` 로 하는 것은 354 의 어휘를 그대로 쓰는 것이다 — §7-1 제목이 *"공용 **잔액** 모듈"*,
§7-4 파일 경계 표도 *"스키마 · 마이그레이션 · 공용 **잔액** 모듈"* 이다.

| 뺀 후보 | 이유 |
|---|---|
| `src/ledger/` | 스키마 주석이 `point_transactions` 를 *"도메인 원장"*, `chain_events` 를 *"기구축 — 원장"* 이라 부른다. 이미 쓰이는 말이라 헷갈린다 |
| `src/modules/balance/` | `no-cross-module-import` 에 걸린다. 예외를 뚫으면 실재하는 가드가 약해진다 |
| `src/domain/balance/` | 저장소에 없는 계층 개념을 새로 만든다 |
| `src/common/balance/` | 위 |

### 2-5. 기존 관용구 — 새로 만들 것이 없다

- **조건부 갱신 한 문장**: `updateMany` + `gte` ([`bets.service.ts:441`](../../../be/src/modules/bets/bets.service.ts) · [`withdrawals.service.ts:475`](../../../be/src/modules/point-transactions/withdrawals.service.ts))
- **`Prisma.TransactionClient` 를 받는 평범한 함수**: 인덱서 핸들러 전부가 이 모양이다
- **`$executeRaw` 는 아직 한 번도 안 쓴다** → 이 티켓이 첫 도입 (354 §9-3 위험 5번)
- **마이그레이션 적용**: [`db-sync.mts`](../../../be/prisma/db-sync.mts) 가 `pnpm dev`·`test:e2e` 앞에서 `migrate deploy` 를 돌린다

---

## 3. 무엇을 할 것인가

### 3-1. 스키마 — 컬럼 9개 추가 · `pointBalance` 제거

```prisma
model User {
  // pointBalance 삭제 — 정본을 하나로 (354 §1-2)
  softBalance    BigInt @default(0)
  hardBalance    BigInt @default(0)
  softReserved   BigInt @default(0)
  hardReserved   BigInt @default(0)
}

model Bet {
  reservedSoft   BigInt @default(0)
  reservedHard   BigInt @default(0)
}

model PointTransaction {
  softGranted    BigInt  @default(0)          // CHARGE 전용
  reservedHard   BigInt  @default(0)          // WITHDRAW 전용
  blockHash      String? @db.VarChar(66)      // 최종 확정 판정 기준 (354 §4-2) — 쓰는 것은 357·358
}
```

각 컬럼에 **무엇인지 · 누가 쓰는지 · 반대 방향 줄에서는 왜 0 인지**를 주석으로 남긴다
(기존 `paymentId` 주석과 같은 밀도). `Bet.amount` 와 `User` 의 옛 주석 중 *"접수 즉시 pointBalance 차감"* 도 함께 고친다.

인덱스는 넣지 않는다 — 재배정이 훑는 대기 베팅은 `userId` 로 좁혀지고 `@@index([userId, createdAt])` 가 이미 있다.

### 3-2. 마이그레이션 — 추가 → 이관 → 자기검증 → 제거

`be/prisma/migrations/<타임스탬프>_soft_hard_balance/migration.sql` **한 개**. 순서가 중요하다 —
`pointBalance` 를 읽어서 백필한 뒤에 지워야 한다.

```sql
-- ① 컬럼 추가 (전부 NOT NULL DEFAULT 0)
ALTER TABLE "users" ADD COLUMN "softBalance" BIGINT NOT NULL DEFAULT 0, ... ;
ALTER TABLE "bets" ADD COLUMN "reservedSoft" BIGINT NOT NULL DEFAULT 0, ... ;
ALTER TABLE "point_transactions" ADD COLUMN "softGranted" BIGINT NOT NULL DEFAULT 0, ... ;

-- ② 백필 — 예약분을 도로 더해 총액을 복원하고 같은 값을 잠근다 (354 §6-2)
WITH pending AS (
  SELECT u.id AS user_id, COALESCE(b.sum,0) + COALESCE(w.sum,0) AS reserved
  FROM users u
  LEFT JOIN (SELECT "userId", SUM(amount) sum FROM bets
             WHERE status = 'QUEUED' GROUP BY "userId") b ON b."userId" = u.id
  LEFT JOIN (SELECT "userId", SUM(amount) sum FROM point_transactions
             WHERE direction = 'WITHDRAW' AND status IN ('REQUESTED','BURNED')
             GROUP BY "userId") w ON w."userId" = u.id
)
UPDATE users u SET "hardBalance"  = u."pointBalance" + p.reserved,
                   "hardReserved" = p.reserved
FROM pending p WHERE p.user_id = u.id;

UPDATE bets SET "reservedHard" = amount WHERE status = 'QUEUED';
UPDATE point_transactions SET "reservedHard" = amount
  WHERE direction = 'WITHDRAW' AND status IN ('REQUESTED','BURNED');
-- softBalance · softReserved · softGranted 는 기본값 0 그대로 (354 §6-1 · §6-4)

-- ③ 자기검증 — 하나라도 어긋나면 RAISE EXCEPTION 으로 마이그레이션을 실패시킨다
DO $$ ... $$;

-- ④ pointBalance 제거 — ②③이 끝난 뒤에만
ALTER TABLE "users" DROP COLUMN "pointBalance";
```

③이 검사하는 것 (완료 기준 2):

| 검사 | 식 |
|---|---|
| **가용액 불변** | `("softBalance"−"softReserved") + ("hardBalance"−"hardReserved") = "pointBalance"` |
| I1 · I2 | `0 ≤ softReserved ≤ softBalance` · `0 ≤ hardReserved ≤ hardBalance` |
| I4 | `softReserved = Σ(미결 bets.reservedSoft)` |
| I5 | `hardReserved = Σ(미결 bets.reservedHard) + Σ(미결 WITHDRAW reservedHard)` |

**롤백**은 같은 폴더에 `rollback.sql` 로 둔다. Prisma 는 down 마이그레이션을 실행하지 않으므로
**운영이 손으로 돌리는 파일**이고, 첫머리에 354 §6-5 의 전제조건(`softBalance = 0` 인 사용자만 안전 ·
충전 API 차단 → 대기 → 실행)을 적는다.

```sql
ALTER TABLE "users" ADD COLUMN "pointBalance" BIGINT NOT NULL DEFAULT 0;
UPDATE users SET "pointBalance" =
  ("softBalance" - "softReserved") + ("hardBalance" - "hardReserved");
-- softBalance > 0 인 사용자가 있으면 먼저 RAISE EXCEPTION 으로 막는다
```

### 3-3. 공용 잔액 모듈 — 354 §7-1 의 함수 8개

**`be/src/balance/`** (새 최상위 폴더, §2-4). 파일은 둘이다.

```text
be/src/balance/
  ledger.ts        함수 8개 + 결과 타입
  ledger.spec.ts   순수 계산부(배정량·재배정 대상 선정) 단위 테스트
```

import 는 `@app/shared`(상태 상수)와 `generated/prisma/client`(`Prisma` 타입) **둘뿐인 leaf** 로
유지한다. 아래를 쓰지 않는다.

| 안 쓰는 것 | 이유 |
|---|---|
| `@nestjs/*` · `ConfigService` | Nest provider 가 아니라 평범한 함수다. 인덱서 핸들러에서도 불려야 한다 |
| `common/prisma/prisma.service` | 자기 트랜잭션을 열지 않는다. **호출자의 `tx` 를 받는다** |
| `modules/**` · `indexer/**` · `relayer/**` · `clients/**` | leaf 유지. 여기를 import 하면 `modules → balance → indexer` 경로가 생겨 `modules-cannot-touch-indexer` 의 취지가 무너진다 |
| `common/errors/app.exception` | HTTP 상태 매핑은 호출 모듈의 몫. 모듈은 결과 타입만 돌려준다 |

**이 leaf 성질을 depcruise 규칙으로 못 박는다.** 컬럼 사용은 grep 으로만 확인되지만(354 §3-4)
import 방향은 기계가 지킬 수 있다 — [`be/.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs) 에 한 항목을 더한다.

```js
{
  name: 'balance-must-stay-leaf',
  comment: '잔액 모듈은 도메인 코드를 import 하지 않는다 — modules·indexer·relayer 가 모두 부른다',
  severity: 'error',
  from: { path: '^src/balance/' },
  to: { path: '^src/(modules|indexer|relayer|clients)/' },
}
```

| 함수 | 하는 일 | 원자성 | 이 MR 의 호출자 |
|---|---|---|---|
| `grantSoft(tx, userId, chargeId, amount, limits)` | `soft +=` · `softGranted =` · 한도 검사 | 조건부 `$executeRaw` 1문장 | **없음** (356) |
| `confirmToHard(tx, userId, chargeId, amount)` | `soft −=` · `hard +=` · `softGranted = 0` · `rebalance` | 1문장 + 재배정 | `transfer.ts` |
| `clawbackSoft(tx, userId, chargeId)` | Soft 회수 + LIFO 통째 해제 (354 §3-3) | 루프 | **없음** (359) |
| `reserveForBet(tx, userId, betId, amount)` | Hard 우선 예약 → `{reservedSoft, reservedHard}` | 조건부 `$executeRaw` 1문장 | `bets.service.ts` |
| `reserveForWithdraw(tx, userId, ptxId, amount)` | Hard 만 예약 | 조건부 `$executeRaw` 1문장 | `withdrawals.service.ts` |
| `consumeReservation(tx, kind, id)` | 온체인 확정 — 잔액·예약 동시 감소 | 1문장 | `bet.ts` · `withdraw.ts` |
| `releaseReservation(tx, kind, id)` | 해제 + 끝에 `rebalance`. **멱등** | 1문장 + 재배정 | `bet.ts` · `relayer` · `withdrawals` |
| `rebalanceReservations(tx, userId)` | 354 §3-2. `deadline` 오름차순. **멱등** | 루프 | `claim.ts` 외 위 경로들 |

핵심 문장 (컬럼명은 §2-1 대로 camelCase):

```sql
UPDATE users
   SET "hardReserved" = "hardReserved" + $2,
       "softReserved" = "softReserved" + $3
 WHERE id = $1
   AND "hardReserved" + $2 <= "hardBalance"
   AND "softReserved" + $3 <= "softBalance";
```

영향 행이 0이면 부족 — 읽고 비교하지 않으므로 동시 요청 둘이 함께 통과할 수 없다(354 §1-4).

⚠️ **`grantSoft` 와 `clawbackSoft` 는 이 MR 에서 호출자가 없다.** 356·359 가 쓴다. 계약을
이 티켓이 소유하므로(완료 기준 4) 함께 만들고, **단위·통합 테스트가 유일한 호출자**가 된다.

**한도값은 인자로 받는다.** 이 함수들은 `ConfigService` 를 주입받지 못한다(인덱서 핸들러와 같은 제약).
판정은 모듈이 갖고 값은 호출자가 넘긴다 → 환경변수 3종(354 §5-3)은 실제로 읽는 **356 이 추가**한다.

### 3-4. 호출부 전환 — §2-2 의 13곳

**전환 원칙: 조건부 갱신 한 문장이라는 성질을 유지한다.** 기존 `updateMany` + `gte` 를
모듈 함수 호출로 바꾸는 것이지, 읽고-비교-쓰기로 되돌리지 않는다.

| 파일 | 바꾸는 것 |
|---|---|
| [`bets.service.ts`](../../../be/src/modules/bets/bets.service.ts) | `placeBet` 의 차감 → `insertOrRecycleBet` 뒤에 `reserveForBet`. 응답 잔액·`assertBalance` → 가용 베팅액 파생. `insertOrRecycleBet` 재활용 시 `reservedSoft`·`reservedHard` 를 **0 으로 덮는다** (354 §9-3 6번) |
| [`withdrawals.service.ts`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | 접수 → `reserveForWithdraw`, 실패 복구 → `releaseReservation`, `assertBalance` → 가용 **인출**액 파생 |
| [`users.service.ts`](../../../be/src/modules/users/users.service.ts) | `pointBalance` 대신 네 칸을 select 해 가용 베팅액을 파생. **응답 필드명은 그대로** |
| [`indexer/handlers/transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) | 확정 증액 → `confirmToHard`. **최종 확정 게이트는 넣지 않는다** — 358 의 몫이고, 지금도 확정 검사가 없으므로 동작이 후퇴하지 않는다 |
| [`indexer/handlers/bet.ts`](../../../be/src/indexer/handlers/bet.ts) | 거절 → `releaseReservation` · **확정 → `consumeReservation` 추가** |
| [`indexer/handlers/withdraw.ts`](../../../be/src/indexer/handlers/withdraw.ts) | **확정 → `consumeReservation` 추가** |
| [`indexer/handlers/claim.ts`](../../../be/src/indexer/handlers/claim.ts) | 증액 → `hard +=` + `rebalance` |
| [`relayer/relayer.service.ts`](../../../be/src/relayer/relayer.service.ts) | 만료 환불 → `releaseReservation`. 대기열 조회에 **`reservedSoft: 0` 한 줄 추가** (354 §1-3(b)) |

**확인된 동작 차이 1건**: `placeBet` 에서 예약이 삽입 뒤로 가면, 잔액 부족(422)과 중복 접수(409)가
동시에 성립할 때 응답 코드가 422 → 409 로 바뀐다. 조사 결과 **기존 테스트가 이 조합을 덮지 않는다** —
[`bet-placement.e2e-spec.ts:847`](../../../be/test/bet-placement.e2e-spec.ts) 의 동시성 케이스는
*서로 다른 경기*를 쓰고(주석이 그 이유를 명시), 같은 경기 중복은 발급 단계(409)에서 먼저 걸린다.
그래서 **그대로 진행하고 결과 문서에 기록한다.**

### 3-5. 테스트·시드 갱신 — 20개 파일

`pointBalance` 를 **DB 컬럼으로** 읽거나 쓰는 곳을 네 칸으로 바꾼다. **API 응답 필드로** 읽는
단언은 이름도 값도 그대로이므로 손대지 않는다(§2-3).

| 종류 | 파일 |
|---|---|
| 단위 스펙 (8) | `bets`·`withdrawals`·`users`·`claims`·`auth` 서비스 스펙 · `transfer`·`bet`·`claim` 핸들러 스펙 · `relayer.service.spec` |
| 통합·e2e (11) | `bet-placement` · `bet-confirm-reject` · `point-charge` · `withdrawal` · `relayer` · `my-profile` · `settle` · `mint-confirm` · `rpc-chain` · `claim` · `charge-recovery` |
| 시드 (1) | [`be/prisma/seed.ts`](../../../be/prisma/seed.ts) — 초기 잔액을 `hardBalance` 로 |

### 3-6. 통합 검증 스펙 (신규)

`be/test/balance-ledger.integration-spec.ts` (실 DB `db-test` 5443 필요)

- 354 §8-1 대표 시나리오 4단계 — 매 단계 후 **I1~I9 전수 검사**
- 354 §8-2 보조 시나리오 — **예약 해제가 다른 베팅을 전송 가능하게 만든다** (`hard` 는 안 변하는데 전환이 일어나는 경로)
- 경계: 동시 베팅 2건(합이 초과) → 하나만 통과 · 동시 베팅+인출 → 이중 사용 없음 · `releaseReservation` 2회 → 멱등
- `grantSoft` → `reserveForBet`(Soft 걸침) → `confirmToHard` → 전송 가능 전환 (호출자가 아직 없는 함수를 여기서 덮는다)

불변식 헬퍼는 [`indexer-invariants.integration-spec.ts`](../../../be/test/indexer-invariants.integration-spec.ts) 의 틀을 따른다 (354 §8-4).

### 3-7. 대사 기준 문서화 (완료 기준 3)

I7(`hardBalance = balanceOf(지갑)`)이 **언제 성립하고 언제 어긋나는 것이 정상인지**를
`be/src/balance/ledger.ts` 상단 주석과 결과 문서에 적는다. 코드는 만들지 않는다 — 실제 대사 실행은 358·363 이다.

| 시점 | 기대 |
|---|---|
| 제출(민팅 전송) 직후 | `hardBalance < balanceOf` 가능 — 차이 = 전송했으나 미인덱싱 금액 |
| 확정 후 · 정지 상태 | **정확히 같다** (354 §2-1 의 "정지 상태" 정의) |
| 재조직 | `hardBalance > balanceOf` — 되돌림 대상 (354 §5-1 ⑤) |

---

## 4. 파일 목록

| 파일 | 신규/수정 |
|---|---|
| `be/prisma/schema.prisma` | 수정 |
| `be/prisma/migrations/<ts>_soft_hard_balance/migration.sql` · `rollback.sql` | 신규 |
| `be/src/balance/ledger.ts` · `be/src/balance/ledger.spec.ts` | 신규 |
| `be/.dependency-cruiser.cjs` | 수정 — `balance-must-stay-leaf` 규칙 추가 |
| `be/src/modules/bets/bets.service.ts` · `be/src/modules/point-transactions/withdrawals.service.ts` · `be/src/modules/users/users.service.ts` | 수정 |
| `be/src/indexer/handlers/{transfer,bet,withdraw,claim}.ts` | 수정 |
| `be/src/relayer/relayer.service.ts` | 수정 |
| `be/test/balance-ledger.integration-spec.ts` | 신규 |
| 단위 스펙 8 · 통합/e2e 스펙 11 · `be/prisma/seed.ts` | 수정 |
| `docs/plan/backend/...` · `docs/result/backend/...` | 신규 |

**대략 40개 파일.** DTO 주석 중 *"정본은 `users.pointBalance`"* 라고 적은 곳(`create-charge` ·
`charge-detail` · `my-claims` · `create-bet` 응답 DTO)의 **문구만** 고친다 — 필드는 안 바꾼다.

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 스키마 유효성 | `pnpm --filter be exec prisma validate` |
| 2 | 마이그레이션 적용 | `pnpm infra:up` → `pnpm migrate` → 성공, 드리프트 없음 |
| 3 | **이관이 가용액을 안 바꾼다** | 시드 + 베팅·인출 미결 상태를 만든 뒤 마이그레이션 → 자기검증 블록이 예외를 안 던진다. **등식을 일부러 깨서 예외가 나는 것도 확인** |
| 4 | 롤백 | `rollback.sql` 실행 → `pointBalance` 가 이관 전 값과 일치. `softBalance > 0` 이면 거부되는 것도 확인 |
| 5 | 예약 원자성 | 통합 스펙 — 동시 2건이 합쳐서 잔액 초과 시 **하나만** 통과 |
| 6 | 예약 ≤ 잔액 | 통합 스펙 — 모든 시나리오 종료 시 I1~I9 전수 통과 |
| 7 | 재배정 트리거 누락 없음 | 통합 스펙 §8-2 — 해제만으로 대기 베팅이 전송 가능해진다 |
| 8 | 멱등 | `releaseReservation`·`rebalanceReservations` 2회 → 두 번째는 무변화 |
| 9 | **기존 동작 무변화** | `pnpm test` (단위 + e2e) 전부 통과. §2-3 의 주장이 여기서 증명된다 |
| 10 | 모듈 경계 | `pnpm depcruise` → 위반 0 |
| 11 | 잔여 참조 없음 | `grep -r pointBalance be/src be/prisma` → API 필드명·DTO 주석만 남는다 |
| 12 | 린트·타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회** |

⚠️ 2~9 는 **Docker 로 띄운 로컬 DB(5442·5443)가 필요하다.** 환경이 안 되면 실행하지 못한 검증으로
결과 문서에 그대로 적는다 — 추측으로 "통과"라고 쓰지 않는다.

---

## 6. 하지 않을 것

| 항목 | 어디서 |
|---|---|
| 충전 **선지급** (`grantSoft` 호출) · 한도 환경변수 3종 | 356 |
| `GET /api/v1/me/balance` 전용 엔드포인트 | 356 (354 §9-4) |
| 비동기 민팅 전송 · 전송 식별정보 영속화 | 357 |
| `FinalityPort` · 최종 확정 게이트 · 로컬 확정/재조직 모사 | 358 |
| 충전 실패 복구 (`clawbackSoft` 호출) · `REFUND_REQUIRED` 운영 경로 | 359 |
| 실제 대사 실행 · 재조직 되돌림 코드 | 358 · 363 |
| FE 화면 | 362 |
| 인덱스 추가 · 성능 튜닝 | 실측 후 별도 판단 |
| **Soft 우선 배정으로의 변경** | 354 §3-1 확정 사항 유지 (Hard 우선) |

---

## 7. 확정된 결정 · 남은 것

네 질문 모두 사용자 확인을 받았다 (2026-09-08).

| # | 질문 | 결정 |
|---|---|---|
| Q1 | `pointBalance` 를 언제 지우는가 | **B안** — 이 티켓이 호출부 전환과 컬럼 제거까지 한다. 파일 경계 관련 공유는 사용자가 팀에 직접 한다 |
| Q2 | 백필 시점 | Q1 에 따라 자동 해소 — 백필과 컬럼 제거가 같은 마이그레이션 안에 있어 낡을 구간이 없다 |
| Q3 | 한도 환경변수를 지금 넣을까 | **넣지 않는다.** `grantSoft` 는 값을 인자로 받고, 환경변수 3종은 실제로 읽는 356 이 추가한다 |
| Q4 | 공용 모듈 위치 | **`be/src/balance/`** — 최상위 peer (§2-4). `common/` 은 인프라 횡단 전용이라 도메인 원장을 두지 않는다 |

### 별건 — ADR-0009 기각 사유 보강 (이 티켓 범위 밖, 아직 미결)

Soft 우선 배정을 검토한 결과, ADR 이 적은 기각 사유(*"전송 지연"*) 외에 두 가지가 더 있다.

- Soft 우선은 충전 실패 시 **가용 Hard 가 남아 있는데도 베팅이 죽는다.** 354 §3-3 이 *"I9 에 의해 존재할 수 없다"* 며 뺀 구제 단계를 되살려야 한다
- I9 의 쌍대 명제가 성립하지 않아 **검증 장치 하나를 순수 손실한다**

354·ADR 은 이미 머지됐으므로 별도 커밋이 필요하다. **필요하면 말해 달라 — 이 티켓에 섞지 않는다.**


## MR 충돌 해결 후속 범위 (2026-09-08)

사용자의 충돌 해결 요청에 따라 최신 develop(a376ed5)을 병합한다. Transfer 핸들러의 민팅 연결 동작을 유지하고, MintFinalityService의 최종 확정 뒤에 confirmToHard를 연결한다. 검증은 확정 전 잔액 불변·확정 후 Soft 전환·재실행 중복 방지 단위/통합 테스트와 백엔드 타입·의존성 검사로 한다.
