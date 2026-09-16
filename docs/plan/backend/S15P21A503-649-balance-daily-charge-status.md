# S15P21A503-649 · 잔액 조회 API 에 일일 충전 한도 현황 추가

| | |
|---|---|
| **티켓** | [S15P21A503-649](https://ssafy.atlassian.net/browse/S15P21A503-649) |
| **제목** | [BE] 잔액 조회 API 에 일일 충전 한도 현황 추가 |
| **브랜치** | `feature/S15P21A503-649-balance-daily-charge-status` (base `develop` = `db11063`) |
| **담당** | 이예준 · SP 2 · Medium · 레이블 `BE` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) [DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG) |
| **완료 기준** | ① 네 필드가 원장 집계와 일치하고 Swagger 에 문서화된다 ② 금액은 문자열·건수는 숫자·시각은 ISO 8601 ③ 기존 열 필드의 이름·의미가 안 바뀐다 |
| **선행** | [S15P21A503-648](https://ssafy.atlassian.net/browse/S15P21A503-648) **머지 완료** (`db11063`) — 이 티켓을 blocks 하던 것이 풀렸다 |

---

## 1. 왜 이 작업이 필요한가

648 이 만든 것은 **2차 방어**(서버가 거절)뿐이다. 그런데 충전 API 는 **결제가 승인된 뒤에**
호출되므로, 거절의 결과가 *"결제는 됐는데 포인트를 못 준"* 상태 = `REFUND_REQUIRED:` 이고
모킹 PG 에는 환불을 요청할 상대조차 없다. **한도가 걸릴 때마다 운영 업무가 생긴다.**

그걸 줄이는 것이 **1차 방어** — 화면이 결제를 아예 시작하지 않는 것이다. 그러려면 화면이
*"오늘 얼마나 더 넣을 수 있는가"* 를 알아야 한다. 이 티켓이 그 값을 내려준다.

같은 논리가 이미 코드에 적혀 있다 ([`users.service.ts:230`](../../../be/src/modules/users/users.service.ts)).

```text
화면이 충전 화면 진입 시 한도를 미리 알면 결제 자체를 시작하지 않을 수 있다 —
그것이 1차 방어이고 서버 검사가 2차 방어다.
```

기존 한도 3종(`softLimit` 등)이 그 문장 때문에 이 응답에 실려 있다. **새 한도만 빠져 있는
상태가 지금이다.**

---

## 2. 현재 상태

### 2-1. 엔드포인트가 이미 "폴링 대상 + 한도 운반책" 이다

`GET /api/v1/users/{userId}/balance` 는 지금 열 필드를 준다.

| 묶음 | 필드 |
|---|---|
| 잔액 원본 4 | `softBalance` · `hardBalance` · `softReserved` · `hardReserved` |
| 파생 3 | `pointBalance`(= `availableForBet` 호환명) · `availableForBet` · `availableForWithdraw` |
| **한도 3** | `softLimit` · `softPendingCount` · `softPendingLimit` |

**새로 만들 자원이 없다.** 네 필드를 이 묶음에 더하면 끝이고, 화면은 호출을 늘리지 않는다.

### 2-2. `getMyBalance` 는 이미 병렬 2쿼리다

```ts
const [user, softPendingCount] = await Promise.all([
  this.prisma.user.findUnique({ where: { id }, select: BALANCE_SELECT }),
  this.prisma.pointTransaction.count({ where: { userId: id, direction: CHARGE, status: PAID } }),
]);
```

세 번째로 **오늘 사용액 합계**가 붙는다. 모양이 이미 그렇게 생겨 있어 끼워 넣기만 하면 된다.

### 2-3. `kstNextDayStart` 는 648 이 만들었지만 **호출자가 없다**

`be/src/common/kst-day.ts` 에 있고 스펙만 부르고 있다. **이 티켓이 첫 사용처다** —
화면이 보여줄 "언제 풀리나"가 정확히 그 값이다.

### 2-4. 🔴 같은 술어가 이미 두 벌 있다 — 이 티켓이 세 벌째를 만든다

"오늘 지급된 충전의 합" 을 구하는 조건이 648 에서 두 곳에 적혔다.

| 위치 | 형태 |
|---|---|
| `ledger.ts` · `grantSoft` 의 `UPDATE ... WHERE` | 원시 SQL |
| `ledger.ts` · `diagnoseGrantFailure` | Prisma `aggregate` |

648 의 주석이 이미 *"조건은 위 UPDATE 의 세 번째 절과 **같아야 한다.** 한쪽만 고치면 판정과
설명이 갈린다"* 로 그 위험을 적어 두었다. **여기에 세 번째(조회)가 붙으면 갈릴 자리가
하나 더 는다** — 그리고 그 갈림은 *"화면이 1,000 남았다고 했는데 서버가 거절"* 로 나타난다.

### 2-5. 프론트는 아직 이 응답의 한도를 안 읽는다

`parseMyBalance` 는 `availableForBet`·`availableForWithdraw` **둘만 뽑고 나머지를 버린다**
([`authApi.ts:84`](../../../fe/src/features/auth/api/authApi.ts)). `softLimit` 3종도 이미
그렇게 버려지고 있다. 즉 **이 티켓만으로는 화면이 아무것도 안 바뀐다**(§6).

---

## 3. 무엇을 할 것인가 — 파일 단위

```text
be/src/
├── balance/ledger.ts                       (수정) 오늘 사용액 질의를 export 로 빼낸다
├── modules/users/
│   ├── users.service.ts                    (수정) 3번째 쿼리 · 응답 4필드
│   ├── users.controller.ts                 (수정) Swagger 설명
│   ├── users.service.spec.ts               (수정) 설정 목 · 새 필드 스펙
│   └── dto/my-balance.response.dto.ts      (수정) @ApiProperty 4개
└── test/my-profile.e2e-spec.ts (또는 해당 스펙) (수정) 응답에 네 필드가 실리는지
```

### 3-1. 🔴 술어를 `ledger.ts` 로 올린다 — 이 티켓의 핵심

```ts
// balance/ledger.ts
/**
 * 그 사용자가 `since` 이후 **실제로 지급받은** 충전 금액의 합.
 *
 * 🔴 판정(`grantSoft`)과 조회(S15P21A503-649)가 **반드시 같은 답**을 내야 한다.
 * 갈리면 화면이 "남았다"고 한 금액이 서버에서 거절되고, 그 결과는 환불이 필요한 실패다.
 */
export function chargedAmountSince(
  client: Prisma.TransactionClient | PrismaClient,
  userId: bigint,
  since: Date,
): Promise<bigint>;
```

- `diagnoseGrantFailure` 가 이것을 쓰도록 바꾼다 (**술어 2벌 → 1벌**)
- `users.service.ts` 가 같은 것을 쓴다 (3벌이 되지 않는다)
- `grantSoft` 의 `UPDATE` 안 서브쿼리는 **그대로 둔다.** 그건 판정과 갱신이 한 문장이어야
  하는 자리라 함수로 뺄 수 없다 — 남는 중복은 그 하나뿐이고, 648 주석이 이미 그것을 지목한다

**모듈 경계**: `ledger.ts` 는 leaf 이고 `modules/` 가 부르는 쪽이다. `users` 가 이것을
import 하는 것은 기존 방향과 같다 — `pnpm depcruise` 로 확인한다.

**CLAUDE.md §2-2 대조**: 한 번 쓰는 코드에 추상화를 만들지 않는다 → **호출자가 둘**이고,
둘이 어긋나면 조용히 틀린다. 추상화의 근거가 있다.

### 3-2. `users.service.ts` — 3번째 쿼리와 네 필드

```ts
const now = new Date();
const dayStart = kstDayStart(now);

const [user, softPendingCount, dailyCharged] = await Promise.all([
  ... , ... ,
  chargedAmountSince(this.prisma, id, dayStart),
]);
```

응답에 더할 값.

| 필드 | 타입 | 값 |
|---|---|---|
| `dailyChargeLimit` | string | `DAILY_CHARGE_MAX_PER_USER` |
| `dailyCharged` | string | 오늘 지급된 충전 합계 |
| `dailyChargeRemaining` | string | `max(limit − charged, 0)` |
| `dailyChargeResetAt` | string | `kstNextDayStart(now).toISOString()` |

⚠️ **`remaining` 을 0 에서 자른다.** 운영이 한도를 내리면 이미 쓴 금액이 한도를 넘을 수
있고, 그대로 두면 **음수 금액 문자열**이 화면에 간다.

⚠️ **`now` 를 한 번만 잡는다.** `dayStart` 와 `resetAt` 이 서로 다른 시각에서 계산되면
자정 근처에서 *"오늘 사용액은 0 인데 리셋은 이미 지났다"* 같은 조합이 나온다 — 648 이
`softGrantLimits()` 에서 같은 이유로 같은 처리를 했다.

### 3-3. DTO · Swagger

금액은 **문자열**, 시각은 **ISO 8601** (api_convention §5). 기존 열 필드는 건드리지 않는다.
설명에 *"`softLimit` 과 세는 대상이 다르다 — 저쪽은 확정되면 풀리고 이쪽은 자정까지
남는다"* 를 넣는다. 값이 같아서 헷갈리는 지점이다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 판정과 조회가 같은 답을 낸다 | **통합 스펙(실 DB)** — 같은 사용자·같은 시각에 `chargedAmountSince` 와 `grantSoft` 의 통과/거절 경계가 일치하는지 |
| 2 | 오늘 사용액이 맞다 | `PAID` + `COMPLETED` 만 합산, `FAILED` 제외 (648 과 같은 집합) |
| 3 | 어제 충전이 안 섞인다 | `createdAt` 을 전날 KST 23:59 로 심은 줄이 0 으로 나오는지 |
| 4 | 잔여가 음수가 되지 않는다 | 한도보다 많이 쓴 상태를 만들고 `dailyChargeRemaining === '0'` |
| 5 | 리셋 시각이 다음 KST 자정이다 | `dailyChargeResetAt` 이 `kstNextDayStart` 와 일치 |
| 6 | 기존 열 필드가 그대로다 | `users.service.spec.ts` 의 기존 기대를 **고치지 않고** 통과 (완료 기준 ③) |
| 7 | HTTP 봉투에 네 필드가 실린다 | e2e — 금액 셋은 문자열, `resetAt` 은 파싱 가능한 ISO |
| 8 | 모듈 경계 | `pnpm depcruise` — `users` → `balance` 방향이 허용 규칙 안인지 |
| 9 | 경계 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm test` **각각 1회** |

---

## 5. 함정과 대응

### 5-1. 🟡 폴링 엔드포인트에 쿼리가 하나 는다

이 엔드포인트는 **충전 확정을 기다리는 동안 몇 초마다 호출된다.** 2쿼리 → 3쿼리가 된다.
`Promise.all` 로 묶여 왕복은 늘지 않고, 집계는 기존 `@@index([userId, createdAt])` 를
쓰며 한 사용자의 하루치 줄은 소수다. **수용한다** — 캐시를 두면 정본이 또 하나 늘고,
그것이 §2-4 가 막으려는 바로 그 문제다.

### 5-2. 🟡 값이 "지금 이 순간"의 스냅샷이다

응답을 만든 직후 다른 탭에서 충전이 들어오면 화면의 잔여는 낡는다. **1차 방어는 원래
그런 것이고** 정확성은 2차 방어(648)가 담보한다. DTO 설명에 *"이 값으로 막는 것은 안내이고
최종 판정은 충전 요청이 한다"* 를 적는다.

### 5-3. 🟢 응답 필드 추가는 프론트를 깨지 않는다

§2-5 대로 `parseMyBalance` 가 모르는 필드를 무시한다. 순수 가산이다.

---

## 6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **프론트 소비** (화면 표시·결제 차단) | 다른 파트 영역이다(CLAUDE.md §3). 이 티켓이 값을 내려주면 FE 티켓을 별도로 뗀다 — **아직 만들지 않았다**(§7 Q2) |
| `grantSoft` 의 `UPDATE` 서브쿼리를 함수로 빼기 | 판정과 갱신이 한 문장이어야 한다. 빼면 그 보장이 깨진다 |
| 전용 엔드포인트 신설 | 화면이 잔액과 한도를 같이 쓴다. 나누면 호출 2개가 되고 두 응답의 시점이 어긋난다 |
| 한도 캐시 컬럼 | §5-1 |
| 건당 한도 관련 작업 | [S15P21A503-660](https://ssafy.atlassian.net/browse/S15P21A503-660) 이 따로 있다 |

---

## 7. 열린 질문

### Q1. 필드 이름을 이대로 갈까

`dailyChargeLimit` · `dailyCharged` · `dailyChargeRemaining` · `dailyChargeResetAt` 을 제안한다.
기존 이름(`softLimit`·`softPendingCount`·`softPendingLimit`)과 결이 맞고 접두사가 묶인다.

**지금이 바꾸기 쉬운 마지막 시점이다** — FE 가 읽기 시작하면 이름 변경이 깨는 변경이 된다.

### Q2. FE 소비 티켓을 지금 만들까

이 티켓만 끝나면 **화면은 여전히 아무것도 안 바뀐다**(§2-5). 1차 방어가 실제로 서려면
FE 티켓이 필요한데 아직 없다. 지금 만들어 둘지, 649 머지 후에 만들지 정해야 한다.
