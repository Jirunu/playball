# S15P21A503-648 · 포인트 일일 충전 한도 적용

| | |
|---|---|
| **티켓** | [S15P21A503-648](https://ssafy.atlassian.net/browse/S15P21A503-648) |
| **제목** | [BE] 포인트 일일 충전 한도 적용 |
| **브랜치** | `feature/S15P21A503-648-daily-charge-limit` (base `develop` = `4faa6da`) |
| **담당** | 이예준 · SP 3 · High · 레이블 `BE` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) [DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG) |
| **완료 기준** | ① 한도를 넘는 충전이 포인트를 지급받지 못하고 `FAILED` + `REFUND_REQUIRED:` 로 남는다 ② 기존 한도 2종의 동작·판정 순서가 바뀌지 않는다 ③ KST 자정을 넘기면 사용량이 0 으로 돌아간다 |
| **짝 티켓** | [S15P21A503-649](https://ssafy.atlassian.net/browse/S15P21A503-649) 잔액 조회 API 에 한도 현황 추가 — 이 티켓이 **blocks** 한다 |

---

## 0. 이 문서가 확정한 것 (질문 4개의 답)

설계가 갈리던 지점을 먼저 못 박는다. 아래가 이후 모든 절의 전제다.

| 질문 | 확정 | 이유 |
|---|---|---|
| 무엇을 세나 | **금액 총액만** | 건수 상한은 `SOFT_PENDING_MAX_COUNT` 가 이미 다른 목적으로 쓰고 있다. 하나 더 두면 사용자가 왜 막혔는지 구분하기 어려워진다 |
| 무엇을 집계하나 | **`PAID` + `COMPLETED`** (CHARGE 방향) | 포인트가 실제로 지급된 줄만. 카드 거절·한도 초과로 포인트를 못 받은 줄이 한도를 깎으면 사용자가 납득하지 못한다 |
| 하루의 경계 | **KST 달력일 · 매일 00:00 리셋** | 사용자가 "내일이면 된다"를 예측할 수 있다. 저장소가 이미 `Asia/Seoul` 로 스케줄러 3종을 돌린다 |
| 어떻게 보여주나 | **기존 `GET /users/{userId}/balance` 확장** (→ 649) | 그 엔드포인트가 이미 "폴링 대상"으로 선언돼 있고 한도 3종을 싣고 있다 |

### 확정된 값

| | 값 | 정하는 곳 |
|---|---|---|
| **일일 충전 한도** | `100,000` | `DAILY_CHARGE_MAX_PER_USER` 기본값 (이 티켓) |
| Soft 총액 상한 | `100,000` | `SOFT_BALANCE_MAX_PER_USER` — **기존값, 안 건드린다** |
| 1회 최대 | `100,000` | FE 상수 `CHARGE_AMOUNT_MAX` — **FE 가 `1,000,000` 에서 낮추기로 했다** (§6) |

**세 값이 전부 같다.** 그래서 "1회 최대로 충전하면 그날 한도를 다 쓴다"가 되고, 건당 검증을
통과한 금액이 서버에서 한도 초과로 떨어지던 모순(§6 보고 2번)이 사라진다.

🔴 **다만 Soft 한도가 사실상 가려진다.** 두 값이 같으므로 Soft 한도가 단독으로 걸리는
경우는 *"어제 충전분이 아직 미확정인 채 오늘 또 충전"* 뿐이다. 그 결과가 §3-3 의
**진단 순서**를 바꾼다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 지금의 한도 2종은 "일일 충전"을 막지 못한다

`grantSoft` 가 보는 것은 둘이다 ([`balance/ledger.ts:168`](../../../be/src/balance/ledger.ts)).

| 한도 | 세는 것 | 언제 풀리나 |
|---|---|---|
| `SOFT_BALANCE_MAX_PER_USER` | 지금 떠 있는 **Soft 총액** | 민팅이 확정돼 Hard 로 넘어가면 |
| `SOFT_PENDING_MAX_COUNT` | 지금 떠 있는 **미확정 건수** | 같음 |

둘 다 **"지금 미확정인 것"** 을 본다. 충전이 정상적으로 확정되면 Soft 가 0 으로 돌아가므로,
**확정만 빨리 되면 하루에 몇 번이든 얼마든 충전할 수 있다.** 두 한도의 목적이
[`env.schema.ts:329`](../../../be/src/common/config/env.schema.ts) 에 적혀 있다 —
*"상한은 장애 시 손실의 상한이다"*. 그건 체인 장애 대비이지 사용자 소비 한도가 아니다.

### 1-2. 한도 초과는 "환불이 필요한 실패"라서 사전 고지가 본체다

충전 API 는 **결제가 이미 승인된 뒤에** 호출된다. 그래서 서버가 한도로 거절하면 결과가
`FAILED` + `REFUND_REQUIRED:` 이고, 모킹 PG 에는 환불을 요청할 상대조차 없다
([`charge-fail-reason.ts:40`](../../../be/src/modules/point-transactions/charge-fail-reason.ts)).

> 결제는 승인됐는데 포인트를 못 줬다 → **사람이 환불을 처리해야 한다**

즉 한도를 *서버에서만* 구현하면 그 한도가 걸릴 때마다 운영 업무가 생긴다. 이미 있는
`softLimit` 이 같은 이유로 잔액 응답에 실려 있고, 그 의도가 주석에 명시돼 있다
([`users.service.ts:112`](../../../be/src/modules/users/users.service.ts)).

```text
화면이 충전 화면 진입 시 한도를 미리 알면 결제 자체를 시작하지 않을 수 있다 —
그것이 1차 방어이고 서버 검사가 2차 방어다.
```

**이 티켓이 2차 방어를, 649 가 1차 방어의 근거를 만든다.** 순서가 이쪽이 먼저인 이유는
649 가 내려줄 값(한도·사용량·리셋 시각)의 정의가 여기서 정해지기 때문이다.

---

## 2. 현재 상태

### 2-1. 판정은 조건부 UPDATE 한 방이다 — 여기에 조건을 하나 더 얹는다

```sql
-- balance/ledger.ts:168 grantSoft
UPDATE "users"
   SET "softBalance" = "softBalance" + $amount
 WHERE "id" = $userId
   AND "softBalance" + $amount <= $softMax
   AND (SELECT COUNT(*) FROM "point_transactions"
         WHERE "userId" = $userId AND "direction" = 'CHARGE' AND "status" = 'PAID'
           AND "id" <> $chargeId) < $pendingMax
```

`updated === 0` 이면 실패이고, **예외가 아니라 값으로** 돌아온다. 호출자가 같은 트랜잭션
안에서 줄을 `FAILED` 로 바꿀 수 있는 것이 이 구조 덕분이다
([`point-transactions.service.ts:237`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 주석이
*"한도 초과는 되감지 않는다"* 로 그 이유를 설명한다).

### 2-2. 한도값의 출처는 호출자다

`ledger.ts` 는 Nest provider 가 아니라 평범한 함수 모듈이라 `ConfigService` 를 주입받지
못한다(인덱서 핸들러도 부른다). 그래서 **판정은 ledger 가, 값은 서비스가** 준다 —
`softGrantLimits()` 가 그 자리다. **새 한도값과 날짜 경계도 같은 경로로 넘긴다.**

### 2-3. 실패 사유는 접두사 + 진단 이름의 조합이다

```ts
// point-transactions.service.ts:286
`${CHARGE_FAIL_REASON.REFUND_REQUIRED} ${granted.reason} 선지급 한도를 초과했습니다.`
```

`granted.reason` 은 지금 `'SOFT_LIMIT_EXCEEDED' | 'SOFT_PENDING_LIMIT_EXCEEDED'` 둘이고,
`diagnoseGrantFailure` 가 **실패 경로에서만** 되읽어 판정한다. 여기에 세 번째가 붙는다.

### 2-4. 인덱스는 이미 있다 — 마이그레이션이 필요 없다

집계 쿼리의 조건은 `userId` 동등 + `createdAt` 범위 + `direction`·`status` 필터다.
`schema.prisma` 의 `@@index([userId, createdAt])` 가 **접두사부터 정확히 그 모양**이다.
나머지 두 인덱스(`[direction, status, updatedAt]` · `[direction, status, createdAt]`)는
`userId` 를 담지 않아 사용자별 조회에는 선택도가 나쁘다 — 쓰이지 않는다.

> **새 인덱스·새 컬럼·마이그레이션 없음.** 한 사용자의 하루치 충전 줄은 소수라
> 기존 인덱스로 충분하다.

---

## 3. 무엇을 할 것인가 — 파일 단위

```text
be/
├── src/
│   ├── common/
│   │   ├── config/env.schema.ts             (수정) DAILY_CHARGE_MAX_PER_USER 추가
│   │   └── kst-day.ts                       (신규) KST 달력일 경계 계산 2함수
│   ├── balance/ledger.ts                    (수정) grantSoft 조건 +1 · diagnose 분기 +1
│   └── modules/point-transactions/
│       ├── point-transactions.service.ts    (수정) softGrantLimits() 가 값 2개를 더 넘긴다
│       └── point-transactions.controller.ts (수정) Swagger 설명에 한도 사유 추가
├── .env.example                             (수정) 선지급 한도 절에 새 키 주석
└── .env.test                                (수정) 테스트 고정값
```

### 3-1. `common/kst-day.ts` (신규) — 날짜 경계를 한 곳에서 정한다

```ts
/** KST 는 DST 가 없어 항상 UTC+09:00 이다. 라이브러리를 들이지 않는 근거다. */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** `now` 가 속한 KST 달력일의 00:00 (UTC 기준 Date) */
export function kstDayStart(now: Date): Date { ... }

/** 그 다음 KST 자정. 화면이 "언제 풀리나" 를 보여주는 값이다 (→ 649) */
export function kstNextDayStart(now: Date): Date { ... }
```

**왜 SQL 의 `date_trunc(... AT TIME ZONE 'Asia/Seoul')` 이 아닌가** — 이 경계를 쓰는 곳이
둘이다(이 티켓의 판정, 649 의 조회). SQL 안에 묻으면 양쪽이 각자 같은 식을 들게 되고,
한쪽만 고쳐질 때 *"막힌 이유"* 와 *"화면이 보여준 잔여"* 가 어긋난다. 순수 함수면
단위 테스트로 자정 경계를 직접 찍어볼 수 있다.

**왜 `common/` 인가** — `ledger.ts`(판정)와 `users.service.ts`(조회, 649)가 서로 다른
모듈이라 어느 한쪽에 두면 반대쪽이 모듈 경계를 넘는다. `pnpm depcruise` 대상이다.

### 3-2. `common/config/env.schema.ts` — 키 하나

```ts
/**
 * 사용자 한 명이 하루(KST 달력일)에 충전할 수 있는 총액 상한 (S15P21A503-648).
 *
 * 🔴 위 SOFT_BALANCE_MAX_PER_USER 와 **기본값이 같지만 세는 대상이 다르다.** 저쪽은
 * "지금 미확정인 Soft", 이쪽은 "오늘 지급된 총액"이다. 확정돼도 이 값은 줄지 않는다.
 * 값이 같다고 한쪽을 지우면 안 된다 — 확정이 빠른 날에는 저쪽이 0 으로 리셋된다.
 */
DAILY_CHARGE_MAX_PER_USER: z.coerce
  .number().int().min(1).max(Number.MAX_SAFE_INTEGER).default(100_000),
```

`.max(Number.MAX_SAFE_INTEGER)` 를 붙인다. 읽는 쪽이 `BigInt()` 로 바꿔 `BIGINT` 컬럼과
비교하는데, 2^53 을 넘는 값은 `Number` 단계에서 **조용히 반올림된 뒤** bigint 가 된다
(감사 **CMN-07**). 옆의 `SOFT_BALANCE_MAX_PER_USER` 가 그 방어가 없는데, **그건 이
티켓에서 고치지 않는다** — §6 참조.

### 3-3. `balance/ledger.ts` — 조건 하나, 분기 하나

```ts
export type SoftGrantLimits = {
  softMax: bigint;
  pendingMax: number;
  dailyMax: bigint;      // 추가
  dayStart: Date;        // 추가 — 호출자가 정한 KST 자정
};
```

`grantSoft` 의 `WHERE` 에 붙는 절:

```sql
AND $amount + COALESCE((
      SELECT SUM("amount") FROM "point_transactions"
       WHERE "userId" = $userId
         AND "direction" = 'CHARGE'
         AND "status" IN ('PAID', 'COMPLETED')
         AND "id" <> $chargeId
         AND "createdAt" >= $dayStart
    ), 0) <= $dailyMax
```

세 조각이 의도적이다.

| 조각 | 없으면 |
|---|---|
| `"id" <> $chargeId` | 자기 줄이 이미 `PAID` 로 INSERT 돼 있어 **금액이 두 번 세어진다.** 실제 허용치가 절반이 된다 |
| `COALESCE(..., 0)` | 그날 첫 충전에서 `SUM` 이 `NULL` → 전체 조건이 `NULL` → **판정이 조용히 실패**한다 |
| `SUM("amount")` (`softGranted` 아님) | `COMPLETED` 줄은 `softGranted` 가 0 이라 **확정된 충전이 통째로 안 세어진다** |

첫 줄은 가정이 아니다. `SOFT_PENDING_MAX_COUNT=5` 의 실제 허용치가 4건이었던 것이
정확히 이 실수이고, [`S15P21A503-354 결과 문서`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md)
§938 과 `raw/BAL-balance-ledger.md` 에 기록돼 있다. 같은 함수에서 같은 실수를 반복하지 않는다.

### 3-3-1. 🔴 진단 순서는 `일일 → Soft → 미확정 건수` 다

`WHERE` 는 AND 로 묶인 연언이라 절의 순서가 결과를 바꾸지 않는다. 순서가 실제로 보이는
곳은 `diagnoseGrantFailure` 하나 — **실패 사유를 사람에게 뭐라고 말할지**다.

일일 한도와 Soft 한도가 **같은 값 `100,000`** 이 되면서(§0), Soft 가 걸리는 상황에서는
일일도 거의 항상 함께 걸린다. 이때 순서를 원안대로 Soft 부터 두면 이렇게 된다.

| 답한 사유 | 사용자가 읽는 뜻 | 실제 |
|---|---|---|
| `SOFT_LIMIT_EXCEEDED` | "확정되면 다시 된다" (수 초~수 분) | ❌ **자정까지 안 된다** |
| `DAILY_CHARGE_LIMIT_EXCEEDED` | "오늘은 끝. 내일 된다" | ✅ 맞다 |

**둘 다 참일 때는 더 오래 막히는 쪽을 말해야 한다.** 그래서 일일을 맨 앞에 둔다.

완료 기준 ②(*"기존 한도 2종의 동작·판정 순서가 바뀌지 않는다"*)에는 저촉되지 않는다 —
**기존 둘의 상대 순서(Soft → 건수)는 그대로**이고 앞에 하나가 끼어드는 것뿐이다.
기존 2종만 걸리는 경우의 사유 문자열은 한 글자도 안 바뀐다.

### 3-4. `point-transactions.service.ts` — 값을 넘기는 자리만

```ts
private softGrantLimits(): SoftGrantLimits {
  const now = new Date();
  return {
    softMax: ..., pendingMax: ...,
    dailyMax: BigInt(this.config.get('DAILY_CHARGE_MAX_PER_USER', { infer: true })),
    dayStart: kstDayStart(now),
  };
}
```

**판정 로직은 여기 넣지 않는다.** §2-2 의 구조를 그대로 따른다.

`grantOnPaid` 의 실패 문구가 `"... 선지급 한도를 초과했습니다."` 로 고정돼 있는데 일일
한도에는 어색하다. `granted.reason` 별로 꼬리말을 고르게 바꾼다 — 접두사
(`REFUND_REQUIRED:`)는 건드리지 않는다. 그건 운영 질의의 키다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | KST 경계 계산 | `kst-day.spec.ts` — `2026-09-16T14:59:59Z`(KST 23:59)와 `15:00:00Z`(다음날 00:00)가 **다른 날**로 갈리는지. UTC 자정이 아니라 KST 자정에서 갈려야 한다 |
| 2 | 한도 초과가 포인트를 지급하지 않는다 | `balance-ledger` **통합 스펙(실 DB)** — 한도 직전까지 채운 뒤 더 충전 → `ok: false` · `reason: 'DAILY_CHARGE_LIMIT_EXCEEDED'` · `softBalance` 불변 |
| 3 | **자기 줄 이중 계산이 없다** | 한도 = 10000, 단일 충전 10000 → **통과해야 한다.** 자기 줄을 세면 20000 이 되어 막힌다 (§3-3 첫 행의 회귀 테스트) |
| 4 | 그날 첫 충전이 통과한다 | 충전 이력 0건 상태에서 정상 지급 (`COALESCE` 회귀) |
| 5 | 확정된 충전도 한도를 소모한다 | `COMPLETED` 줄(= `softGranted` 0)만 있는 상태에서 잔여가 줄어 있는지 (`SUM("amount")` 회귀) |
| 6 | 거절·한도초과 줄은 한도를 안 먹는다 | `FAILED` 줄을 쌓아도 잔여가 그대로인지 |
| 7 | 자정을 넘기면 0 으로 돌아간다 | `createdAt` 을 전날 KST 23:59 로 심은 줄은 오늘 합계에 안 들어간다 (완료 기준 ③) |
| 8 | **진단 순서 — 둘 다 걸리면 일일을 말한다** | Soft 와 일일이 동시에 초과된 상태에서 `reason` 이 `DAILY_CHARGE_LIMIT_EXCEEDED` 인지 (§3-3-1). 기본값이 같아 **이게 기본 상황이다** |
| 9 | 기존 한도 2종이 그대로다 | `be/test/charge-soft-grant.e2e-spec.ts` 를 고치지 않고 통과. **`.env.test` 의 일일 한도만 크게 잡는다**(예 `100000000`) — 프로덕션 기본값 `100,000` 을 그대로 쓰면 한 스펙이 하루치를 다 먹어 뒤 케이스가 줄줄이 깨진다 (완료 기준 ②) |
| 10 | 실패 문구가 다른 두 한도와 구별된다 | `point-transactions.service.spec.ts` — 일일 사유일 때 `failReason` 이 `REFUND_REQUIRED:` 로 시작하면서 `일일 충전 한도를 초과했습니다.` 를 담고 `선지급 한도` 는 **담지 않는다** |
| 11 | 경계 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm depcruise` **각각 1회** |

> **2~8 은 `balance-ledger.integration-spec.ts`(실 DB) 가 본다.** 단위 목으로는 안 된다 —
> 그쪽은 `$executeRaw` 를 통째로 가로채므로 **컬럼명을 틀려도 통과한다**. 기존 스펙이 그
> 한계를 이미 문서화해 두었고(`charge-soft-grant.e2e-spec.ts` 머리말), 한도 값은 인자로
> 받는 구조(§2-2)라 케이스마다 직접 주입할 수 있다.
>
> ⚠️ **HTTP 계층 e2e 로는 일일 한도에 닿지 못한다.** `.env.test` 의 일일 한도를 크게
> 잡았으므로(#9) 그 값에 닿기 전에 Soft 한도(10만)가 먼저 걸린다. 낮추면 #9 가 깨진다.
> 한도 초과의 **HTTP 응답 모양**(201 + `FAILED` + `REFUND_REQUIRED:`)은 세 한도가 같은
> `grantOnPaid` 분기를 쓰므로 기존 `charge-soft-grant.e2e-spec.ts` 가 이미 고정하고 있다.
> 일일 한도에만 새로 생긴 것은 **판정 조건(2~8)과 문구(10)** 이고 둘 다 덮였다.

---

## 5. 함정과 대응

### 5-1. 🔴 동시 충전 두 건이 같은 한도를 각자 통과할 수 있다

PostgreSQL 기본 격리는 READ COMMITTED 다. 두 트랜잭션이 같은 사용자 줄을 UPDATE 하면
뒤쪽이 앞쪽의 커밋을 기다렸다가 **갱신된 `users` 행으로 `WHERE` 를 다시 평가**한다.
그런데 다시 평가되는 것은 그 행의 값이고, **서브쿼리가 보는 `point_transactions` 스냅샷은
명령 시작 시점**이라 앞 트랜잭션이 방금 넣은 `PAID` 줄이 안 보일 수 있다.

| 검사 | 보호받나 | 왜 |
|---|---|---|
| `softBalance + amount <= softMax` | ✅ | 잠긴 `users` 행의 값을 다시 읽는다 |
| 미확정 건수 `< pendingMax` | ⚠️ | 서브쿼리 — 위와 같은 노출 |
| **일일 총액 (이번 작업)** | ⚠️ | 서브쿼리 — 위와 같은 노출 |

**대응: 받아들인다 — 2026-09-16 결정.** 근거 셋.

1. **새로 생기는 노출이 아니다.** 기존 `pendingMax` 검사가 글자 그대로 같은 모양이다.
2. **손실 상한이 이미 잡혀 있다.** `softBalance` 검사는 정확히 동작하므로 동시 통과가
   나도 Soft 총액은 `softMax` 를 못 넘는다.
3. **현실성이 낮다.** 한 사용자가 결제 승인 두 건을 동시에 성립시켜야 한다.

정확히 막으려면 `users` 에 사용량 캐시 칸 2개(`dailyChargedDate`·`dailyChargedAmount`)를
두고 같은 UPDATE 에서 갱신해야 한다. **그 길을 택하지 않는다** — `users.service.ts:126`
가 이미 같은 선택지를 검토해 *"`users` 에 캐시 칸을 두면 갱신 지점이 또 하나 늘어난다"*
로 원장 집계를 정본으로 못 박았다. 한 저장소 안에서 같은 질문에 다른 답을 내지 않는다.

### 5-2. 🟡 확정 실패로 `FAILED` 가 되면 그날 한도가 되살아난다

`clawbackSoft` 경로로 충전이 `FAILED` 가 되면 집계에서 빠져 잔여가 늘어난다.
**의도한 동작이다** — 포인트를 못 받았으니 한도를 소모하지 않는 것이 맞다.
다만 화면이 표시하던 잔여가 **늘어나는** 방향으로 바뀔 수 있다는 뜻이라, 649 의
문구가 "오늘 남은 충전 가능액"이지 "확정된 값"이 아님을 분명히 해야 한다.

### 5-3. 🟡 리셋 직전·직후 2배 충전이 가능하다

KST 23:59 와 00:01 에 각각 한도만큼 충전하면 2시간 안에 2배가 들어간다. 달력일 고정의
구조적 성질이고, 롤링 윈도우를 택하지 않은 대가다(§0). 프로토타입 범위에서 수용한다.

### 5-4. 🟢 649 의 응답 필드 추가는 프론트를 깨지 않는다

FE 의 `parseMyBalance` 는 `availableForBet`·`availableForWithdraw` **둘만 뽑아 쓰고
나머지 필드를 무시한다** ([`authApi.ts:84`](../../../fe/src/features/auth/api/authApi.ts)).
`softLimit` 3종도 이미 그렇게 버려지고 있다. 필드 추가는 순수 가산이라 안전하다.
**뒤집으면 — 649 만으로는 화면이 아무것도 바뀌지 않는다.** FE 소비는 별도 티켓이다(§6).

---

## 6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **프론트엔드 소비** (화면 표시·1차 방어) | 다른 파트 영역이다(CLAUDE.md §3). 649 가 값을 내려주면 FE 티켓을 별도로 뗀다 |
| **649 의 응답 필드 추가** | 이 티켓은 판정만. 조회는 짝 티켓이다 |
| `SOFT_BALANCE_MAX_PER_USER` 의 `.max()` 누락(CMN-07) 수정 | 원래부터 있던 결함이고 이 변경 때문에 생기지 않았다. **보고만 한다** |
| **건당 최소·최대 금액의 서버 검증** | 지금 FE 상수에만 있다. 별개 결함 — §7 ③ |
| **FE 의 `CHARGE_AMOUNT_MAX` 하향** | FE 파트가 `100,000` 으로 내리기로 했다. 다른 파트 영역이고, 이 티켓은 그걸 기다리지 않는다 — 순서가 어느 쪽이든 서버 판정은 같다 |
| `users` 에 사용량 캐시 컬럼 추가 | §5-1. 마이그레이션·갱신 지점이 늘고 기존 판단을 뒤집는다 |
| 새 인덱스·마이그레이션 | §2-4. 기존 `@@index([userId, createdAt])` 로 충분하다 |
| 관리자용 한도 조정 API·사용자별 개별 한도 | 요청받지 않은 유연성(CLAUDE.md §2-2) |

### 보고 — 이 작업 중 발견했고 고치지 않는 것

1. **CMN-07** `SOFT_BALANCE_MAX_PER_USER` 에 상한이 없어 2^53 초과 값이 조용히 반올림된다.
2. ✅ **건당 한도와 누적 한도의 모순 — 해소 예정.** FE 는 1회 최대 `1,000,000` 을 허용하는데
   서버 `SOFT_BALANCE_MAX_PER_USER` 기본값은 `100,000` 이라, **FE 검증을 통과한 최대 금액이
   서버에서 항상 한도 초과로 떨어지고 그때마다 `REFUND_REQUIRED:` 가 찍혔다.**
   FE 파트가 `CHARGE_AMOUNT_MAX` 를 `100,000` 으로 내리기로 했다(2026-09-16).
   **서버 쪽에서 할 일은 없다** — 일일 한도를 같은 `100,000` 으로 맞춘 것이 이 티켓의 몫이다.

---

## 7. 결정 기록 (2026-09-16)

계획 검토에서 답이 나온 것들. 원래 열린 질문이었다.

| 질문 | 답 | 반영된 곳 |
|---|---|---|
| ① `DAILY_CHARGE_MAX_PER_USER` 기본값 | **`100,000`** | §0 확정된 값 · §3-2. 세 한도가 같은 값이 되며 §6 의 모순이 닫힌다 |
| ② §5-1 동시성 노출 | **수용** | §5-1. `users` 캐시 컬럼은 만들지 않는다 |
| ③ 건당 금액 한도의 서버 이관 | **별도 티켓으로 뺐다** → [S15P21A503-660](https://ssafy.atlassian.net/browse/S15P21A503-660) | FE 하향으로 당장의 모순은 닫히지만 **서버는 여전히 `MAX_BIGINT` 만 본다** — API 를 직접 때리면 10억 포인트도 접수되고 일일 한도가 막은 뒤 `REFUND_REQUIRED:` 가 찍힌다. 648 과 `relates to` 로 이어 뒀다 |

**남은 미결 없음.** 세 질문이 모두 닫혔으므로 구현에 들어간다.
