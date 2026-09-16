# S15P21A503-648 · 포인트 일일 충전 한도 적용 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-648](https://ssafy.atlassian.net/browse/S15P21A503-648) |
| **브랜치** | `feature/S15P21A503-648-daily-charge-limit` (base `develop` = `4faa6da`) |
| **계획서** | [`docs/plan/backend/S15P21A503-648-daily-charge-limit.md`](../../plan/backend/S15P21A503-648-daily-charge-limit.md) |
| **결과** | 충전 선지급 판정에 **세 번째 한도**(하루 누적 충전 금액)를 얹었다. 새 표도, 새 컬럼도, 마이그레이션도 없다 |

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말부터 정리한다.

### 0-1. 충전은 두 단계로 지급된다 — Soft 와 Hard

이 서비스의 포인트는 **블록체인 토큰**이다. 그런데 체인에 토큰이 생기기까지는 시간이
걸리고, 그동안 사용자를 기다리게 하면 충전이 먹통처럼 보인다. 그래서 잔액을 둘로 나눴다.

| | 뜻 | 쓸 수 있는 곳 |
|---|---|---|
| **Soft** | 결제는 확인됐지만 **체인에는 아직 없는** 포인트 | 베팅 접수·예약만 |
| **Hard** | 체인에 실제로 존재하는 포인트 | 베팅 + **인출** |

충전은 `Soft 로 먼저 지급(선지급)` → `체인 확정되면 Hard 로 이동` 순서로 간다.
이 "선지급"을 하는 함수가 [`be/src/balance/ledger.ts`](../../../be/src/balance/ledger.ts) 의
**`grantSoft`** 이고, 이번 작업이 손댄 곳이 정확히 거기다.

### 0-2. 원장 줄의 상태 네 가지

충전 한 건은 `point_transactions` 표에 한 줄로 남고, 상태가 이렇게 움직인다.

```text
PAID ──────► COMPLETED     체인 확정 성공 (Soft → Hard)
  │
  └────────► FAILED        결제 거절 · 한도 초과 · 확정 실패
```

**`PAID` 와 `COMPLETED` 는 "포인트를 받은" 상태**이고 `FAILED` 는 못 받은 상태다.
이 구분이 아래 집계 조건의 전부다.

### 0-3. 한도가 이제 셋이다

| 한도 | 세는 것 | **언제 풀리나** |
|---|---|---|
| `SOFT_BALANCE_MAX_PER_USER` | 지금 미확정인 Soft **총액** | 체인 확정되면 |
| `SOFT_PENDING_MAX_COUNT` | 지금 미확정인 충전 **건수** | 체인 확정되면 |
| 🆕 `DAILY_CHARGE_MAX_PER_USER` | 오늘 지급된 충전 **총액** | **자정(KST)에** |

🔴 **앞의 둘과 세 번째는 목적이 다르다.** 앞의 둘은 *"체인이 죽었을 때 손실이 무한히
쌓이지 않게"* 하는 장애 대비이고, 세 번째는 *"하루에 이만큼까지만"* 이라는 소비 한도다.
그래서 **확정이 빨라도 세 번째는 풀리지 않는다** — 셋 다 기본값이 `100,000` 이라 값만
보면 헷갈리지만, 하나를 지우면 다른 하나가 대신해 주지 못한다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

```text
be/
├── src/
│   ├── common/
│   │   ├── kst-day.ts                        🆕 KST 달력일 경계 (순수 함수 2개)
│   │   ├── kst-day.spec.ts                   🆕 그 경계의 단위 스펙
│   │   └── config/env.schema.ts              ✏️ DAILY_CHARGE_MAX_PER_USER 추가
│   ├── balance/ledger.ts                     ✏️ grantSoft 조건 +1 · 진단 분기 +1
│   └── modules/point-transactions/
│       ├── point-transactions.service.ts     ✏️ 한도값·날짜 경계를 넘긴다 · 실패 문구 분기
│       ├── point-transactions.service.spec.ts ✏️ 설정 목 · 문구 스펙
│       └── point-transactions.controller.ts  ✏️ Swagger 설명
├── test/balance-ledger.integration-spec.ts   ✏️ 일일 한도 6케이스 (실 DB)
├── .env.example                              ✏️ 새 키 안내
└── .env.test                                 ✏️ 테스트 고정값
```

**DB 변경이 없다.** 새 표·새 컬럼·마이그레이션이 하나도 없고, 집계는 이미 있는
`point_transactions` 를 그때그때 센다.

### 1-1. 값이 흐르는 경로

판정하는 곳과 값을 아는 곳이 다르다. 그 이유는 §2-2 에 있다.

```text
.env / 스키마 기본값
   │  DAILY_CHARGE_MAX_PER_USER = 100000
   ▼
point-transactions.service.ts · softGrantLimits()
   │  { softMax, pendingMax, dailyMax, dayStart }      ← dayStart 는 kst-day.ts 가 만든다
   ▼
balance/ledger.ts · grantSoft(...)
   │  UPDATE users ... WHERE <조건 3개>                 ← 판정은 여기 한 문장
   ▼
0 줄 갱신이면 → diagnoseGrantFailure(...)               ← "어느 한도였나" 는 실패 때만 되읽는다
```

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `common/kst-day.ts` (신규) — 하루의 경계

"하루"를 정하는 함수 둘이다. `kstDayStart(now)` 는 그 시각이 속한 **KST 달력일의 00:00**,
`kstNextDayStart(now)` 는 그 다음 자정(= 한도가 풀리는 시각)을 준다.

```ts
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function kstDayStart(now: Date): Date {
  const shifted = now.getTime() + KST_OFFSET_MS;
  return new Date(Math.floor(shifted / DAY_MS) * DAY_MS - KST_OFFSET_MS);
}
```

**왜 별도 파일인가** — 같은 경계를 두 곳이 쓴다. 이번 티켓의 **판정**과, 짝 티켓
[S15P21A503-649](https://ssafy.atlassian.net/browse/S15P21A503-649) 가 화면에 내려줄
**사용량·리셋 시각**이다. SQL 안에 `date_trunc(... AT TIME ZONE 'Asia/Seoul')` 로 묻어
두면 양쪽이 같은 식을 각자 들게 되고, 한쪽만 고쳐질 때 *"막힌 이유"* 와 *"화면이 보여준
잔여"* 가 어긋난다.

🔴 **`getHours()`·`setHours()` 같은 로컬 시간 메서드를 쓰지 않았다.** 그것들은 서버의 TZ
환경변수를 따르므로, 배포 환경이 UTC 면 경계가 9시간 밀린다 — 예외가 나지 않고 **조용히**
틀리는 종류다. 계산을 전부 epoch 밀리초 산술로 했다.

라이브러리를 들이지 않은 근거는 **KST 에 서머타임이 없다**는 것이다. 언제나 UTC+09:00 이라
고정 오프셋이면 충분하다.

### 2-2. `balance/ledger.ts` — 판정 한 문장에 조건 하나

`grantSoft` 는 **한도를 보는 일과 잔액을 올리는 일을 한 SQL 문장에서** 한다. 미리 읽고
비교하면 동시 요청 둘이 같은 값을 보고 둘 다 통과하기 때문이다. 여기에 절을 하나 더 얹었다.

```sql
AND ${amount} + COALESCE((SELECT SUM("amount") FROM "point_transactions"
      WHERE "userId" = ${userId}
        AND "direction" = ${CHARGE}
        AND "status" IN (${PAID}, ${COMPLETED})
        AND "id" <> ${chargeId}
        AND "createdAt" >= ${limits.dayStart}), 0) <= ${limits.dailyMax}
```

**세 조각이 의도적이다.** 하나라도 빠지면 예외 없이 조용히 틀린다.

| 조각 | 없으면 |
|---|---|
| `"id" <> ${chargeId}` | 충전 줄은 `grantSoft` 보다 **먼저** `PAID` 로 INSERT 된다. 자기 자신을 세면 금액이 두 번 잡혀 **허용치가 절반**이 된다 |
| `COALESCE(..., 0)` | 그날 첫 충전에서 `SUM` 이 `NULL` → 조건 전체가 `NULL` → **판정이 조용히 실패**한다 |
| `SUM("amount")` | `softGranted` 를 세면 안 된다. 확정된 줄은 그 칸이 0 으로 비워지므로 **확정된 충전이 통째로 빠진다** |

첫 줄은 가정이 아니라 **재발 방지**다. `SOFT_PENDING_MAX_COUNT = 5` 의 실제 허용치가
4건이었던 것이 정확히 같은 실수였고, [S15P21A503-354 결과 문서](./S15P21A503-354-soft-hard-balance-policy.md)
§938 에 기록돼 있다.

상태 집합이 `PAID`·`COMPLETED` 뿐인 것은 **포인트를 실제로 받은 줄만 센다**는 뜻이다(§0-2).
카드 거절이나 한도 초과로 `FAILED` 가 된 줄은 한도를 깎지 않는다.

**한도값과 날짜 경계를 이 모듈이 계산하지 않는다.** `ledger.ts` 는 Nest provider 가 아니라
평범한 함수 모듈이라 `ConfigService` 를 주입받지 못한다(인덱서에서도 불려야 해서 그렇게
만들었다). 기존 두 한도가 이미 그 방식이었고 새 값도 같은 길로 받는다.

### 2-3. `diagnoseGrantFailure` — 🔴 순서가 곧 사용자에게 할 말이다

판정이 실패하면 *"어느 한도였나"* 를 되읽어 사유를 붙인다. **여기에 순서가 생겼다.**

셋 다 기본값이 `100,000` 이라 **Soft 한도가 걸리는 상황에서는 일일 한도도 거의 항상 함께
걸린다.** 이때 무엇을 답하느냐가 사용자에게 다른 뜻이 된다.

| 답한 사유 | 사용자가 읽는 뜻 | 실제 |
|---|---|---|
| `SOFT_LIMIT_EXCEEDED` | "확정되면 다시 된다" (수 초~수 분) | ❌ **자정까지 안 된다** |
| `DAILY_CHARGE_LIMIT_EXCEEDED` | "오늘은 끝. 내일 된다" | ✅ 맞다 |

**둘 다 참일 때는 더 오래 막히는 쪽을 말해야 한다.** 그래서 일일 한도를 맨 앞에서 본다.

기존 둘의 **상대 순서(Soft → 건수)는 그대로** 두었다. 앞에 하나가 끼어들 뿐이라 기존 두
한도만 걸리는 경우의 답은 한 글자도 바뀌지 않는다 — 완료 기준 ②가 요구한 것이 이것이다.

### 2-4. `point-transactions.service.ts` — 값 전달과 실패 문구

```ts
private softGrantLimits(): SoftGrantLimits {
  return {
    softMax: ..., pendingMax: ...,
    dailyMax: BigInt(this.config.get('DAILY_CHARGE_MAX_PER_USER', { infer: true })),
    dayStart: kstDayStart(new Date()),   // 요청당 한 번만 잡는다
  };
}
```

**경계를 요청 시점에 한 번 잡는다.** 판정과 진단이 같은 자정을 봐야 하는데, 자정 직전에
들어온 요청이 두 값을 각각 계산하다 날을 넘기면 둘이 갈린다.

실패 문구는 사유별로 갈랐다.

```ts
const GRANT_FAIL_MESSAGE = {
  SOFT_LIMIT_EXCEEDED: '선지급 한도를 초과했습니다.',
  SOFT_PENDING_LIMIT_EXCEEDED: '선지급 한도를 초과했습니다.',
  DAILY_CHARGE_LIMIT_EXCEEDED: '일일 충전 한도를 초과했습니다.',
} as const;
```

사유 코드(`DAILY_CHARGE_LIMIT_EXCEEDED`)는 운영용이고 사용자가 보는 것은 이 꼬리말이다.
셋을 같은 문구로 묶으면 *"조금 기다리면 된다"* 는 **틀린 기대**를 준다.

접두사 `REFUND_REQUIRED:` 는 그대로 둔다 — 운영이 환불 대상을 찾는 질의가
`LIKE 'REFUND_REQUIRED:%'` 라, 그 키를 건드리면 그 줄들이 영원히 발견되지 않는다.

### 2-5. `env.schema.ts` — 새 키 하나

```ts
DAILY_CHARGE_MAX_PER_USER: z.coerce
  .number().int().min(1).max(Number.MAX_SAFE_INTEGER).default(100_000),
```

`.max(Number.MAX_SAFE_INTEGER)` 가 붙어 있다. 이 값은 읽는 쪽에서 `BigInt()` 로 바뀌어
`BIGINT` 컬럼과 비교되는데, 2^53 을 넘는 값은 `Number` 단계에서 **조용히 반올림된 뒤**
bigint 가 되어 설정한 것과 다른 한도로 돈다(감사 **CMN-07**).
⚠️ **옆의 두 키에는 아직 이 방어가 없다** — §5 참조.

---

## 3. 검증 결과

전부 실제로 실행한 명령과 그 출력이다. Node 는 저장소가 고정한 **22.23.2** 로 맞춰 돌렸다
(§5-1).

| 명령 | 결과 |
|---|---|
| `jest src/common/kst-day.spec.ts` | **5 passed** |
| `jest --config ./test/jest-e2e.json balance-ledger` | **20 passed** (일일 한도 6케이스 포함) |
| `pnpm --filter be test` (단위) | **66 suites · 1322 passed** |
| `pnpm --filter be test:e2e` | **46 suites · 879 passed** · 5 suites skipped |
| `pnpm lint` | 통과 |
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |
| `pnpm depcruise` | `no dependency violations found (347 modules, 1469 dependencies)` |

### 3-1. 일일 한도 6케이스가 무엇을 잡는가

실 DB(`db-test`, 5443)에서 돈다. **목으로는 안 된다** — 목은 `$executeRaw` 를 통째로
가로채므로 컬럼명을 틀려도 통과한다.

| 케이스 | 잡는 실수 |
|---|---|
| 그날 첫 충전이 한도와 같은 금액이면 통과 | 자기 줄 이중 계산 (허용치 절반) |
| 오늘 누적이 한도를 넘으면 지급 안 함 | 조건이 아예 안 걸리는 경우 |
| 확정된 충전(`COMPLETED`)도 사용량에 든다 | `softGranted` 를 세는 실수 |
| 실패한 충전(`FAILED`)은 들지 않는다 | 상태 집합을 넓게 잡는 실수 |
| 어제 충전은 오늘 사용량에 들지 않는다 | 날짜 경계 (완료 기준 ③) |
| Soft 와 동시에 걸리면 일일을 답한다 | 진단 순서 (§2-3) |

`kst-day.spec.ts` 는 **UTC 자정이 아니라 KST 자정에서 갈리는지**를 따로 본다 —
오프셋을 빼먹은 구현도 "자정 직전/직후" 케이스 하나만으로는 통과할 수 있기 때문이다.

### 3-2. 완료 기준 대조

| 완료 기준 | 상태 | 근거 |
|---|---|---|
| ① 한도 초과가 `FAILED` + `REFUND_REQUIRED:` 로 남고 포인트가 안 나간다 | ✅ | 통합 스펙 2케이스 + 서비스 스펙 4케이스 |
| ② 기존 한도 2종의 동작·판정 순서가 안 바뀐다 | ✅ | 기존 2케이스를 **고치지 않고** 통과. 상대 순서 유지(§2-3) |
| ③ KST 자정을 넘기면 사용량이 0 으로 돌아간다 | ✅ | "어제 충전" 케이스 + `kst-day.spec.ts` |

---

## 4. 아직 안 끝난 것

### 4-1. 🔴 화면은 아직 이 한도를 모른다

이 티켓은 **2차 방어(서버 거절)만** 만들었다. 충전 API 는 **결제가 승인된 뒤에** 호출되므로,
한도로 거절하면 결과가 *"결제는 됐는데 포인트를 못 준"* 상태 = 사람이 환불해야 하는 실패다.
그것을 줄이는 **1차 방어(화면이 결제를 시작하지 않는 것)** 는 두 단계가 더 필요하다.

1. [S15P21A503-649](https://ssafy.atlassian.net/browse/S15P21A503-649) — 잔액 조회 API 가
   한도 현황 4필드를 내려준다 (이 티켓이 **blocks**)
2. 그 값을 화면이 쓰는 FE 티켓 — **아직 없다**

### 4-2. HTTP 계층 e2e 로는 일일 한도에 닿지 못한다

`.env.test` 의 일일 한도를 **일부러 크게**(1억) 잡았다. 이 한도는 같은 KST 날짜 안에서
누적되므로, 프로덕션 기본값(10만)을 그대로 넣으면 한 스펙의 충전이 하루치를 다 먹고
뒤따르는 케이스가 줄줄이 한도 초과로 떨어진다.

그 결과 **HTTP 로 일일 한도를 넘기려면 Soft 한도(10만)가 먼저 걸린다.** 다만 한도 초과의
HTTP 응답 모양(201 + `FAILED` + `REFUND_REQUIRED:`)은 세 한도가 같은 분기를 쓰므로 기존
`charge-soft-grant.e2e-spec.ts` 가 이미 고정하고 있고, 일일 한도에만 새로 생긴 것(판정
조건·문구)은 통합 스펙과 서비스 스펙이 덮었다.

---

## 5. 남은 위험 · 이 티켓에서 고치지 않은 것

### 5-1. ⚠️ 로컬 Node 버전이 저장소 고정값과 다르다

저장소는 `>=22 <23` 으로 고정돼 있는데(`.nvmrc` + `engines`) 이 개발 환경의 기본 `node` 는
**v26.4.0** 이다. 그래서 `pnpm test` 가 **코드와 무관하게** 실패한다 — 루트 스크립트가
중첩 `pnpm` 을 부르고 거기서 엔진 검사에 걸린다.

```text
ERR_PNPM_UNSUPPORTED_ENGINE  Expected version: >=22 <23 / Got: v26.4.0
```

검증은 fnm 에 설치돼 있는 **v22.23.2** 로 PATH 를 맞춰 다시 돌려 통과시켰다(§3).
**이 티켓이 만든 문제가 아니고 고치지도 않았다.** 다만 이 환경에서 `pnpm test` 를 그냥
치면 실패하므로 적어 둔다.

### 5-2. 동시 충전 두 건이 같은 한도를 각자 통과할 수 있다 — **수용하기로 결정**

판정 SQL 의 서브쿼리는 명령 시작 시점 스냅샷을 보므로, 두 요청이 동시에 오면 서로의
`PAID` 줄을 못 볼 수 있다.

| 검사 | 보호받나 |
|---|---|
| `softBalance + amount <= softMax` | ✅ 잠긴 `users` 행의 값을 다시 읽는다 |
| 미확정 건수 `< pendingMax` | ⚠️ 서브쿼리 |
| **일일 총액** | ⚠️ 서브쿼리 |

**새로 생긴 노출이 아니다** — 기존 `pendingMax` 검사가 글자 그대로 같은 모양이고,
`softBalance` 검사는 정확히 동작하므로 손실 상한은 잡힌다. 정확히 막으려면 `users` 에
사용량 캐시 칸 2개가 필요한데, 같은 파일이 이미 *"캐시 칸을 두면 갱신 지점이 또 하나
늘어난다"* 로 원장 집계를 정본으로 정해 둔 상태다. 2026-09-16 검토에서 **수용**으로 확정.

### 5-3. 리셋 직전·직후 2배 충전이 가능하다

KST 23:59 와 00:01 에 각각 한도만큼 충전하면 2시간 안에 2배가 들어간다. 달력일 고정의
구조적 성질이고 롤링 윈도우를 택하지 않은 대가다. 프로토타입 범위에서 수용한다.

### 5-4. 보고만 하고 고치지 않은 것

| | 내용 |
|---|---|
| **CMN-07** | `SOFT_BALANCE_MAX_PER_USER`·`SOFT_PENDING_MAX_COUNT` 에 `.max()` 가 없어 2^53 초과 값이 조용히 반올림된다. 원래부터 있던 결함이라 새 키에만 방어를 붙였다 |
| **건당 금액의 서버 검증 부재** | 1회 충전액의 상·하한이 FE 상수에만 있다. API 를 직접 때리면 서버는 `MAX_BIGINT` 만 본다 → 별도 티켓 [S15P21A503-660](https://ssafy.atlassian.net/browse/S15P21A503-660) 으로 뺐다 |
| **FE 건당 최대 하향** | FE 파트가 `CHARGE_AMOUNT_MAX` 를 `1,000,000` → `100,000` 으로 내리기로 했다. 이 티켓은 기다리지 않는다 — 서버 판정은 순서와 무관하다 |
