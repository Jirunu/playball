# S15P21A503-649 · 잔액 조회 API 에 일일 충전 한도 현황 추가 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-649](https://ssafy.atlassian.net/browse/S15P21A503-649) |
| **브랜치** | `feature/S15P21A503-649-balance-daily-charge-status` (base `develop` = `db11063`) |
| **계획서** | [`docs/plan/backend/S15P21A503-649-balance-daily-charge-status.md`](../../plan/backend/S15P21A503-649-balance-daily-charge-status.md) |
| **결과** | 잔액 응답에 일일 한도 현황 네 필드를 더했다. 그보다 중요한 것은 **같은 술어가 세 벌이 될 뻔한 것을 한 벌로 줄인 것**이다 |

---

## 0. 먼저 알아야 할 것

### 0-1. 한도가 걸리는 시점이 문제다

이 서비스의 충전은 **결제가 승인된 뒤에** 서버 API 를 부른다. 그래서 서버가 한도로 거절하면
결과가 *"돈은 받았는데 포인트를 못 준"* 상태가 되고, 원장에 `REFUND_REQUIRED:` 표식이 남아
**사람이 환불을 처리해야 한다**(모킹 PG 라 자동 환불 상대도 없다).

```text
① 화면이 막는다   ← 1차 방어. 결제가 아예 시작되지 않는다      ← 649 가 근거를 준다
② 서버가 거절한다 ← 2차 방어. 정확하지만 환불 업무가 생긴다     ← 648 이 만들었다
```

**649 는 ①의 근거를 내려주는 일**이고, ①을 실제로 구현하는 것은 FE 티켓
[S15P21A503-666](https://ssafy.atlassian.net/browse/S15P21A503-666) 이다(§4-1).

### 0-2. 한도가 셋이고 풀리는 시점이 다르다

| 한도 | 세는 것 | 언제 풀리나 |
|---|---|---|
| `softLimit` | 지금 미확정인 Soft 총액 | 체인 확정되면 |
| `softPendingLimit` | 지금 미확정인 충전 건수 | 체인 확정되면 |
| **`dailyChargeLimit`** | **오늘 지급된 충전 총액** | **자정(KST)** |

🔴 **셋 다 기본값이 `100,000` 이라 값만 보면 같아 보인다.** 그래서 응답에 `dailyChargeResetAt`
을 함께 실었다 — 화면이 *"언제 다시 되나"* 를 말할 수 있어야 한다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

```text
be/src/
├── balance/ledger.ts                        ✏️ chargedAmountSince() 를 export 로 빼냄
├── modules/users/
│   ├── users.service.ts                     ✏️ 3번째 쿼리 · 응답 4필드
│   ├── users.controller.ts                  ✏️ Swagger
│   ├── users.service.spec.ts                ✏️ 설정 목 · 새 스펙 4개
│   └── dto/my-balance.response.dto.ts       ✏️ @ApiProperty 4개
└── test/
    ├── balance-ledger.integration-spec.ts   ✏️ chargedAmountSince 스펙 4개
    └── charge-soft-grant.e2e-spec.ts        ✏️ 응답 14필드 · 리셋 시각 · 누적
```

**DB 변경 없음.** 새 표·컬럼·마이그레이션이 없고, 집계는 기존 `@@index([userId, createdAt])`
를 쓴다.

### 1-1. 🔴 이 티켓의 핵심은 필드가 아니라 술어 통합이다

"오늘 지급된 충전의 합" 을 구하는 조건이 648 이후 **두 곳**에 있었다.

```text
before                                   after
────────────────────────────────         ────────────────────────────────
grantSoft  · UPDATE 안 서브쿼리          grantSoft  · UPDATE 안 서브쿼리   ← 그대로 (아래 이유)
diagnose   · Prisma aggregate            ┐
                                          ├─→ chargedAmountSince()  ← 한 벌
잔액 조회  · (649 가 추가할 뻔한 3벌째)   ┘
```

**그냥 추가했다면 세 벌이 됐다.** 갈리는 순간 나타나는 증상이 *"화면은 1,000 남았다는데
서버는 거절"* 이고, 그 거절이 곧 §0-1 의 환불 업무다.

`grantSoft` 의 서브쿼리만 남긴 이유: **판정과 갱신이 한 문장이어야** 동시 요청 둘이 함께
통과하지 못한다. 함수로 빼면 그 보장이 깨진다.

### 1-2. 값이 흐르는 경로

```text
요청 → getMyBalance
        │  now = new Date()          ← 🔴 한 번만 잡는다
        │  dayStart = kstDayStart(now)
        ├─ user.findUnique          (잔액 네 칸)
        ├─ pointTransaction.count   (미확정 건수)
        └─ chargedAmountSince(...)  (오늘 사용액)   ← 판정과 같은 함수
                │
                ▼
        toBalanceResponse(..., dailyCharged, now)
                │  remaining = max(limit − charged, 0)
                │  resetAt   = kstNextDayStart(now)
                ▼
            14 필드
```

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `balance/ledger.ts` — `chargedAmountSince`

```ts
export async function chargedAmountSince(
  client: Prisma.TransactionClient,
  userId: bigint,
  since: Date,
  excludeChargeId?: bigint,
): Promise<bigint>
```

네 번째 인자가 **이 함수의 유일한 분기**다.

| 부르는 곳 | 제외 | 왜 |
|---|---|---|
| `grantSoft` 의 실패 진단 | **자기 줄** | 충전 줄이 `PAID` 로 먼저 INSERT 되므로, 안 빼면 금액이 두 번 세어진다 |
| 잔액 조회 (이 티켓) | 없음 | 제외할 줄이 없다 — 지금까지 지급된 전부가 답이다 |

세는 집합은 `PAID` · `COMPLETED` 뿐이고 합산 대상은 `amount` 다. `softGranted` 를 세면
확정된 줄이 통째로 빠진다(그 칸은 확정 때 0 으로 비워진다).

`result._sum.amount ?? 0n` 을 **함수 안에서** 처리한다. 호출자마다 `?? 0n` 을 들면 한 곳만
빠뜨렸을 때 조용히 틀린다.

### 2-2. `users.service.ts` — 시각을 한 번만 잡는다

```ts
const now = new Date();
const dayStart = kstDayStart(now);
```

🔴 **`dayStart` 와 `resetAt` 을 각각 계산하면 안 된다.** 자정 직전 요청에서 둘이 다른 날을
가리키면 *"오늘 사용액은 0 인데 리셋은 이미 지났다"* 같은 조합이 화면에 나간다. 충전 쪽
`softGrantLimits()` 도 같은 이유로 같은 처리를 한다.

```ts
const remaining = dailyLimit > dailyCharged ? dailyLimit - dailyCharged : 0n;
```

⚠️ **0 에서 자른다.** 운영이 한도를 내리면 이미 쓴 금액이 한도를 넘을 수 있고, 그대로
빼면 **음수 금액 문자열**이 화면으로 간다.

### 2-3. 응답 네 필드

| 필드 | 타입 | 값 |
|---|---|---|
| `dailyChargeLimit` | string | `DAILY_CHARGE_MAX_PER_USER` |
| `dailyCharged` | string | 오늘(KST) 지급된 충전의 합 |
| `dailyChargeRemaining` | string | `max(limit − charged, 0)` |
| `dailyChargeResetAt` | string | 다음 KST 자정 (ISO 8601) |

금액은 전부 문자열이다 — `BIGINT` 를 JSON number 로 내보내면 정밀도를 잃는다
(`api_convention.md` §5). **기존 열 필드는 이름도 의미도 건드리지 않았다**(완료 기준 ③).

Swagger 설명에 *"이 값으로 막는 것은 안내이고 최종 판정은 충전 요청이 한다"* 를 적었다 —
조회 직후 다른 탭에서 충전이 들어오면 이 값은 낡는다.

---

## 3. 검증 결과

Node 는 저장소가 고정한 **22.23.2** 로 맞춰 돌렸다(기본 `node` 가 v26 이라 `pnpm` 이 엔진
검사에 걸린다 — 648 결과 문서 §5-1 과 같은 사정).

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` (단위 전체) | **66 suites · 1348 passed** |
| `jest` — 이 변경이 닿는 6스위트 (실 DB) | **158 passed** |
| `pnpm lint` | 통과 |
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |
| `pnpm depcruise` | `no dependency violations found (347 modules, 1471 dependencies)` |

6스위트: `balance-ledger` · `charge-soft-grant` · `point-charge` · `my-profile` ·
`user-scoped-paths` · `charge-consistency`.

### 3-1. 테스트가 실제로 실패할 수 있는지 확인했다

새 스펙이 곧바로 통과하면 *"무엇이든 통과하는 스펙"* 일 수 있다. 가장 중요한 것 하나를
**일부러 깨서** 확인했다.

```ts
// chargedAmountSince 에서 제외 조건을 제거
...(excludeChargeId === undefined ? {} : {}),
```

→ `chargedAmountSince › 제외 줄을 주면 그 줄만 빠진다` **1개만 실패**. 되돌린 뒤 24/24 통과.
제외 의미론은 648 에서 `SOFT_PENDING_MAX_COUNT` 가 실제로 4건만 허용했던 **off-by-one 버그가
살던 자리**라 특히 확인할 값어치가 있었다.

### 3-2. 완료 기준 대조

| 완료 기준 | 상태 | 근거 |
|---|---|---|
| ① 네 필드가 원장 집계와 일치하고 Swagger 에 문서화된다 | ✅ | 서비스 스펙 4 + e2e 3 + `@ApiProperty` 4 |
| ② 금액 문자열 · 건수 숫자 · 시각 ISO 8601 | ✅ | e2e 가 14필드를 정확히 일치로 본다. 리셋 시각은 `/T15:00:00\.000Z$/` |
| ③ 기존 열 필드의 이름·의미가 안 바뀐다 | ✅ | 기존 스펙 13개를 **고치지 않고** 통과 |

---

## 4. 아직 안 끝난 것

### 4-1. 🔴 화면은 여전히 아무것도 안 바뀐다

프론트의 `parseMyBalance` 는 `availableForBet`·`availableForWithdraw` **둘만 뽑고 나머지를
버린다**(`softLimit` 3종도 이미 그렇게 버려지는 중이다). 즉 **1차 방어는 아직 서지 않았다.**

그 일은 [S15P21A503-666](https://ssafy.atlassian.net/browse/S15P21A503-666) (FE · 이현우)
이 한다. 649 와 `relates to` 로 이어 두었다 — `blocks` 가 아닌 이유는 FE 가 목데이터로
먼저 시작할 수 있기 때문이다.

---

## 5. 남은 위험

### 5-1. 🔴 전체 e2e 스위트가 **원래부터** 불안정하다 — 이 변경과 무관하다

`pnpm --filter be test:e2e` (51스위트)를 돌리면 **매번 다른 스위트가 실패한다.**

| 실행 | 결과 |
|---|---|
| 이 변경 포함 | 2 suites 실패 (`bet-placement`, `mint-confirm`) |
| 이 변경 포함 (재실행) | 4 suites 실패 (`claim`, `admin-create-event`, `event-created`, `charge-consistency`) |
| **변경을 stash 하고 base 에서** | **2 suites 실패** (`bet-placement`, `betting-events-list`) · 36 tests |

**base 에서도 실패하므로 이 티켓이 만든 문제가 아니다.** 실패한 스위트를 따로 돌리면 전부
통과한다 (`mint-confirm` 38/38, 위 4스위트 묶음 99/99).

원인을 특정하지는 못했다. 확인한 것은 이만큼이다.

- `maxWorkers: 1` 이라 **병렬 간섭은 아니다** (`test/jest-e2e.json`)
- 테스트 DB 에 상주 연결이 없다 (`pg_stat_activity` 확인)
- 데이터를 전부 TRUNCATE 한 뒤 돌려도 여전히 실패한다
- 스위트 **순서·잔여 상태 의존**으로 보인다 — 각 스펙이 자기 행만 지우고, 지우는 범위가
  스펙마다 달라 서로의 전제를 밟는 것으로 추정된다

⚠️ **별도 티켓이 필요하다.** 지금 상태로는 e2e 초록불이 회귀를 보증하지 못하고, CI 가
같은 명령을 쓰므로 언제든 무관한 실패로 MR 이 막힐 수 있다.

### 5-2. 값이 "지금 이 순간"의 스냅샷이다

응답을 만든 직후 다른 탭에서 충전이 들어오면 화면의 잔여는 낡는다. 1차 방어는 원래 그런
것이고 정확성은 2차 방어(648)가 담보한다. Swagger 설명에 그 성질을 적었다.

### 5-3. 폴링 엔드포인트에 쿼리가 하나 늘었다 (2 → 3)

이 엔드포인트는 충전 확정을 기다리는 동안 몇 초마다 호출된다. `Promise.all` 로 묶여 왕복은
늘지 않고 기존 인덱스를 쓰며 한 사용자의 하루치 줄은 소수다. **캐시를 두지 않았다** —
정본이 또 하나 늘면 그것이 §1-1 이 막으려는 바로 그 문제가 된다.

### 5-4. `grantSoft` 의 서브쿼리는 여전히 별개다

§1-1 대로 판정 문장은 함수로 빼지 못한다. 집계 조건을 고칠 때 **`chargedAmountSince` 와
그 서브쿼리를 함께** 고쳐야 한다. 두 곳 모두 주석으로 서로를 가리켜 두었다.
