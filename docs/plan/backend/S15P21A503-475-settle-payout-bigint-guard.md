# S15P21A503-475 계획 — 정산 배당액 산출에 BIGINT 상한 가드 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-475](https://ssafy.atlassian.net/browse/S15P21A503-475) |
| 제목 | [BE] 정산 배당액 산출에 BIGINT 상한 가드 추가 |
| 브랜치 | `bugfix/S15P21A503-475-settle-payout-bigint-guard` (base `develop` = `f7d9d4a`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| SP · 우선순위 | 2 · Medium |
| 해소 | `HND-07` (감사 §3-3, 근본 원인 E) |

**완료 기준 (티켓 원문)**
> `payoutAmount` 가 int64 범위를 넘으면 틱을 롤백시키지 않고 그 건만 분리해 사람이 볼 수 있게 남긴다. 경계값(MAX_BIGINT 근처)으로 인덱서가 계속 도는지 통합 테스트로 확인한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 한 건의 배당액이 인덱싱 전체를 영구 정지시킨다

[`settle.ts:148-154`](../../../be/src/indexer/handlers/settle.ts#L148-L154) 는 승자마다 배당액을 계산해 그대로 쓴다.

```ts
for (const bet of winnerBets) {
  const payoutAmount = (bet.amount * netPool) / winnerPool;
  await tx.bet.update({ where: { id: bet.id }, data: { payoutAmount } });
}
```

`netPool` 과 `winnerPool` 은 **온체인 로그가 실어 온 `uint256`** 이고 `bets.payoutAmount` 는 **`BIGINT` 컬럼**이다. 계산값이 `MAX_BIGINT`(9 223 372 036 854 775 807)를 넘으면 이 `update` 가 던진다.

그 던짐이 어디까지 번지는가가 문제다. [`indexer.service.ts:167-183`](../../../be/src/indexer/indexer.service.ts#L167-L183) 은 **원장 적재 · 핸들러 실행 · 커서 갱신을 한 `$transaction`** 으로 묶는다.

```text
tick N   : fetch(from = cursor+1 … to) → 핸들러 throw → 트랜잭션 전체 롤백
                                          → 커서 upsert 도 함께 롤백
tick N+1 : cursor 가 그대로라 같은 블록 범위를 다시 읽는다 → 같은 로그 → 같은 throw
tick N+2 : …
```

**커서가 영원히 전진하지 못한다.** 그 뒤에 오는 모든 로그(다른 경기의 정산, 베팅 확정, 충전 민팅, 인출 소각)가 전부 멈춘다. 한 경기의 배당액 하나가 시스템 전체의 인덱싱을 세운다.

### 1-2. 같은 파일이 풀 금액에는 이미 이 방어를 하고 있다

바로 위 [`settle.ts:84-92`](../../../be/src/indexer/handlers/settle.ts#L84-L92) 에는 `poolsFitColumn` 가드가 있다.

```ts
const poolsFitColumn =
  totalPool <= MAX_BIGINT && winnerPool <= MAX_BIGINT && rake <= MAX_BIGINT;
// 넘으면 세 컬럼 저장을 건너뛰고 ERROR 로그를 남긴 뒤 정산은 계속한다
```

주석까지 *"표시용 값 때문에 원장 처리를 세우지 않는다"* 라고 판단을 적어 두었다. **같은 판단이 40줄 아래 배당액에는 적용되지 않았다.** 이 티켓은 그 비대칭을 없애는 일이다.

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 티켓이 지적한 방향 충돌 — 입구인가 출구인가

티켓 본문(2026-09-11 도달가능성 조사)이 착수 전 결정을 요구한다.

> 이 티켓은 출구(`payoutAmount`)를 막으라고 하는데, `schema.prisma:318-320` 주석은 *"막는다면 자리는 `maxBet` 입구(이벤트 생성 검증)다"* 라고 반대를 지목한다. … 착수 전에 입구 / 출구 / 둘 다 중 하나를 정한다.

**조사 결과: 입구는 이미 있고, 그것만으로는 막을 수 없다.**

**(1) 입구 가드는 이미 존재한다.** [`betting-events.service.ts:1341-1348`](../../../be/src/modules/betting-events/betting-events.service.ts#L1341-L1348) 이 이벤트 생성 시 `minBet`·`maxBet` 을 각각 `MAX_BIGINT` 와 비교해 400 으로 막는다 (S15P21A503-311). `schema.prisma` 주석이 *"막는다면 자리는 maxBet 입구"* 라고 한 그 방어는 **이미 구현돼 있다.**

**(2) 그런데 그 입구는 이 결함을 막지 못한다.** `maxBet` 은 **한 베팅의 상한**이고, 터지는 것은 **풀의 합**이기 때문이다.

```text
maxBet   ≤ MAX_BIGINT            ← 입구가 보장하는 것 (베팅 1건)
totalPool = Σ(참가자별 베팅)      ← 실제로 넘칠 수 있는 것
```

참가 인원에 상한이 없다(1인 1이벤트 규칙은 *중복* 참여만 막는다). 그래서 `maxBet` 을 어떤 값으로 조여도 참가자 수가 늘면 `totalPool` 은 그 배수로 커진다. `maxBet ≤ MAX_BIGINT / N` 을 걸려면 **이벤트 생성 시점에 최종 참가자 수 N 을 알아야 하는데 알 수 없다.**

> ⚠️ **`schema.prisma:318-320` 주석의 판단이 틀렸다.** *"막는다면 자리는 여기가 아니라 maxBet 입구다"* 는 성립하지 않는다. 입구만으로는 합을 묶을 수 없다. (§6 Q2)

**(3) 결론: 출구 가드가 필요하다.** 입구를 더 조이는 것은 (a) 불가능하고 (b) 이미 있는 것을 중복으로 만들 뿐이다. 티켓 원문의 방향(출구)이 맞다. 티켓을 쪼갤 필요도 없다 — 입구 쪽에 추가할 일이 없기 때문이다.

### 2-2. 🔴 출구를 막으면 그 사용자의 수령이 조용히 막힌다 — 트레이드오프를 드러낸다

티켓이 지적한 대로다. 쓰기를 건너뛰면 `payoutAmount` 가 `NULL` 로 남고, `NULL` 의 뜻은 이미 정해져 있다.

| 자리 | 코드 | `payoutAmount === null` 일 때 |
|---|---|---|
| 목록·단건 조회 | [`claim-status.ts:55`](../../../be/src/modules/claims/claim-status.ts#L55) | `PENDING_SETTLEMENT` — 화면에 *"정산 대기"* |
| 수령 접수 | [`claims.service.ts:448`](../../../be/src/modules/claims/claims.service.ts#L448) | 409 `CLAIM_NOT_SETTLED` — **수령 불가** |

**체인에는 받을 돈이 있는데 화면은 "아직 정산 안 됨" 이라고 말한다.** 이것은 실제 손해다.

그래도 출구 가드를 넣는 이유는 **비교 대상이 더 나쁘기 때문**이다.

| | 가드 없음 (현재) | 가드 있음 (이 티켓) |
|---|---|---|
| 그 사용자 | 수령 불가 | 수령 불가 (동일) |
| **다른 모든 사용자** | **수령·베팅·충전·인출 전부 정지** | 정상 |
| 인덱서 | **영구 정지** | 계속 돈다 |
| 운영자 | 원인 불명, 로그 없음 | ERROR 로그에 베팅 ID·금액이 남는다 |

가드가 있어도 그 사용자의 상태는 나빠지지 않는다. **나머지 전부가 살아난다.** 이 비교를 코드 주석과 결과 문서에 남긴다.

### 2-3. 🔴 값을 잘라 넣으면(clamp) 안 된다

`payoutAmount = min(계산값, MAX_BIGINT)` 로 저장하면 `NULL` 문제가 사라진다. **하지만 하면 안 된다.**

- 원장에 **거짓 금액**이 남는다. `payoutAmount` 는 표시용이 아니라 수령 판정의 근거다(위 표).
- [`claim.ts:174-186`](../../../be/src/indexer/handlers/claim.ts#L174-L186) 이 수령 확정 때 우리 `payoutAmount` 와 체인이 실제로 지급한 금액을 대조해 불일치를 경고한다. clamp 는 **그 대조를 반드시 실패시키는 값**을 심는 것이다.
- 사용자는 잘린 금액으로 수령을 시도하고, 컨트랙트는 자기 계산으로 지급한다 — 두 숫자가 갈라진 채 기록만 남는다.

**모르는 것은 `NULL` 로 두는 편이 틀린 값을 쓰는 것보다 낫다.** 기존 `poolsFitColumn` 이 세 컬럼을 통째로 비우는 것과 같은 판단이다.

### 2-4. `handleEventCancelled` 에는 가드가 필요 없다

[`settle.ts:220-225`](../../../be/src/indexer/handlers/settle.ts#L220-L225) 의 환불은 `payoutAmount = bet.amount` 다. `bet.amount` 는 **`BIGINT` 컬럼에서 읽어 온 값**이라 정의상 `MAX_BIGINT` 이하다. 계산도 곱셈도 없다. **여기에 가드를 넣는 것은 일어날 수 없는 상황에 예외 처리를 넣는 것**이라 넣지 않는다(루트 `CLAUDE.md` §2-2).

### 2-5. 적중자 0명·미적중 일괄 갱신도 안전하다

`payoutAmount: 0n` 상수를 쓰는 두 `updateMany`([`:109`](../../../be/src/indexer/handlers/settle.ts#L109), [`:125`](../../../be/src/indexer/handlers/settle.ts#L125))는 범위 문제가 없다. 손대지 않는다.

### 2-6. 부등식 확인 — 이 결함은 `poolsFitColumn` 이 false 일 때만 발화하는가

티켓 본문의 주장을 검산했다.

```text
payoutAmount = floor(amount × netPool / winnerPool)
winnerPool = Σ(승리 옵션 베팅)  ≥  amount        (그 베팅도 승리 옵션에 포함되므로)
⇒ amount / winnerPool ≤ 1
⇒ payoutAmount ≤ netPool = totalPool − rake ≤ totalPool
```

이론적으로 정상적인 수치 관계에서는 `payoutAmount > MAX_BIGINT` 이려면 `totalPool > MAX_BIGINT` 여야 하고, 그때는 `poolsFitColumn` 도 false 가 된다.

하지만 **두 가드를 `poolsFitColumn` 하나로 결합해서는 안 된다.**
1. **외부 체인 인자 비신뢰**: 온체인 이벤트 로그 인자(`winnerPool`, `netPool`)가 비정상적이거나(컨트랙트 결함, 체인 재구성, 인자 누락 등) DB 의 베팅 데이터와 일치하지 않는 경우 `winnerPool < amount` 가 되어 `totalPool <= MAX_BIGINT` 임에도 특정 베팅의 `payoutAmount > MAX_BIGINT` 가 발생할 수 있다.
2. **독립적 방어선**: `poolsFitColumn` 은 `bettingEvent` 행의 표시용 컬럼 저장 여부를 결정하는 가드이고, `payoutAmount > MAX_BIGINT` 가드는 `bet` 테이블의 수령 원장 컬럼을 지키는 가드다.
따라서 `poolsFitColumn` 에 얹지 않고 **각 승자 베팅의 최종 계산값(`payoutAmount`) 자체를 직접 검사**한다.

### 2-7. 도달 가능성 — 지금 터지지 않는다는 사실을 축소 근거로 쓰지 않는다

티켓이 조사한 대로 시드 `maxBet` 은 100 000 이라 현재 규모로는 도달 불가다. 그래서 우선순위가 High → Medium 으로 내려갔고, 이 계획도 **배포 차단이 아니라고 본다.**

다만 넣는 이유는 남는다 — 발화 조건이 *"관리자가 큰 `maxBet` 을 넣는다"* 하나뿐이고, 대가가 **인덱서 영구 정지**다. 조건이 희박한 대신 결과가 회복 불가에 가깝다.

---

## 3. 무엇을 할 것인가

### 3-1. `be/src/indexer/handlers/settle.ts` — 승자 루프에 상한 가드

```diff
 for (const bet of winnerBets) {
   const payoutAmount = (bet.amount * netPool) / winnerPool;
+
+  // 🔴 계산값이 컬럼을 넘으면 이 건만 건너뛴다 (S15P21A503-475, 감사 HND-07).
+  //
+  // 그대로 쓰면 update 가 던지고, 인덱서는 적재·핸들러·커서 갱신이 한 트랜잭션이라
+  // **커서가 전진하지 못하고 조용히 멈춘다** — 위 poolsFitColumn 과 같은 사고다.
+  //
+  // 건너뛰면 payoutAmount 가 NULL 로 남아 이 사용자는 수령할 수 없다
+  // (claims.service.ts 가 409 CLAIM_NOT_SETTLED 로 막는다). 그것을 알고도 이렇게 두는
+  // 이유는 **대안이 더 나쁘기 때문**이다 — 막지 않으면 그 사용자도 여전히 못 받고,
+  // 거기에 더해 다른 모든 사용자의 정산·수령·충전·인출까지 전부 멈춘다.
+  //
+  // 자르지 않는다(clamp). payoutAmount 는 표시용이 아니라 수령 판정의 근거이고,
+  // claim.ts 가 체인 지급액과 대조한다 — 거짓 금액을 심으면 그 대조가 무의미해진다.
+  if (payoutAmount > MAX_BIGINT) {
+    logger.error(
+      `🔴 PAYOUT_OVERFLOW 배당액이 BIGINT 범위를 넘어 기록하지 않는다 (정산은 계속) — ` +
+        `betId=${bet.id}, eventId=${eventRow.id}, amount=${bet.amount}, ` +
+        `netPool=${netPool}, winnerPool=${winnerPool}, payoutAmount=${payoutAmount}`,
+    );
+    continue;
+  }
+
   await tx.bet.update({ where: { id: bet.id }, data: { payoutAmount } });
 }
```

판단 셋을 미리 적어 둔다.

1. **`poolsFitColumn` 에 얹지 않고 계산값을 직접 본다.** §2-6 의 부등식이 체인 로그의 정합성에 의존하기 때문이다. 값 자체를 보면 그 가정이 깨져도 막힌다.
2. **`continue` 로 그 건만 건너뛴다.** `return` 하면 뒤의 승자들과 마일리지 적립까지 날아간다.
3. **로그 접두사를 `🔴 PAYOUT_OVERFLOW` 로 고정한다.** S15P21A503-460 의 `RECONCILIATION_WARNING` 과 같은 방식이다 — 운영자가 문자열로 잡아낼 수 있어야 *"사람이 볼 수 있게 남긴다"* 가 성립한다.

`MAX_BIGINT` 는 [`settle.ts:8`](../../../be/src/indexer/handlers/settle.ts#L8) 에서 **이미 import 하고 있다.** 새 의존성이 없다.

### 3-2. `be/prisma/schema.prisma` — 틀린 주석 정정 (§6 Q2)

`318-320` 의 *"막는다면 자리는 여기가 아니라 **maxBet 입구**(이벤트 생성 검증)다"* 주석을 고친다.
입구 가드는 이미 존재하고(-311), 참가자 누적에 따른 풀의 합을 묶을 수 없으므로 출구 핸들러에서 개별 건을 가드해야 인덱서 영구 정지를 막을 수 있다는 사실을 명시한다. (주석 변경이므로 DB 마이그레이션 변경 없음).

### 3-3. 테스트

| 파일 | 추가할 것 |
|---|---|
| [`be/src/indexer/handlers/settle.spec.ts`](../../../be/src/indexer/handlers/settle.spec.ts) | 단위 — `logger.error` 스파이로 `🔴 PAYOUT_OVERFLOW` 로그 검증, 초과 건은 `update` 미호출, **같은 이벤트의 다른 승자는 정상 update**, 마일리지 적립 완료 검증 |
| [`be/test/settle.integration-spec.ts`](../../../be/test/settle.integration-spec.ts) | 통합 — 완료 기준의 *"인덱서가 계속 도는지"*, 실 DB + Mock 체인 어댑터를 통한 커서 전진 및 후속 블록 로그 처리 검증 |

**통합 테스트 픽스처 수치 설계 (초과 건 격리 및 정상 건 처리 검증):**
`winnerPool`·`netPool` 은 DB 가 아니라 **체인 로그가 실어 오는 값**이므로, 별도의 거대 잔액 계정 없이도 다음 수치 벡터로 한 이벤트 안에서 초과 건과 정상 건을 동시에 검증할 수 있다.

- `MAX_BIGINT` = `9_223_372_036_854_775_807n` (약 9.223 × 10^18)
- 승리 옵션(0번) 참가자 2명 + 패배 옵션(1번) 참가자 1명:
  - 승자 1 (`bet1`): `amount = 1000n`, `optionIndex = 0`
  - 승자 2 (`bet2`): `amount = 1n`, `optionIndex = 0`
  - 패자 3 (`bet3`): `amount = 6000n`, `optionIndex = 1`
- `eventSettled` 로그 인자:
  - `winningOptionIndex = 0`
  - `winnerPool = 1001n` (`bet1` + `bet2`의 합)
  - `totalPool = 10_000_000_000_000_000_000n` (10^19, `> MAX_BIGINT`)
  - `rake = 0n` ⇒ `netPool = 10_000_000_000_000_000_000n`
- **산출 결과:**
  - `bet1.payoutAmount` = `(1000 * 10^19) / 1001` = `9_990_009_990_009_990_009n > MAX_BIGINT` ⇒ **가드 발동, update 생략, NULL 유지, ERROR 로그**
  - `bet2.payoutAmount` = `(1 * 10^19) / 1001` = `9_990_009_990_009n <= MAX_BIGINT` ⇒ **정상 update 성공**
  - `bet3.payoutAmount` = `0n` (패배 일괄 updateMany)

**확인할 것:**

1. 틱이 **던지지 않는다** — `indexer.tick()` 이 예외 없이 정상 반환한다
2. **커서가 전진한다** — `indexerCursor.lastProcessedBlock` 이 해당 이벤트 블록으로 정상 갱신된다
3. 초과 승자(`bet1`)의 `payoutAmount` 는 `null` 이다 (clamp 되지 않고 원형 유지)
4. **같은 이벤트의 다른 승자(`bet2`)**는 정상 배당금(`9_990_009_990_009n`)이 기록됐다 (`continue` 가 정상 동작함을 입증)
5. 패자(`bet3`)의 `payoutAmount` 는 `0n` 이다
6. 이벤트 상태는 `SETTLED` 로 전이됐고, `poolsFitColumn = false` 로 인해 `totalPool/winnerPool/rake` 는 `null` 로 안전하게 저장됐다
7. 참여자 3명 전원에 대해 마일리지 적립이 완료됐다 (배당액 초과와 무관하게 참여 보상 보장)
8. **후속 블록의 다음 이벤트가 정상 처리된다** — 커서가 멈추지 않고 시스템 전체가 계속 돈다는 직접 증거

### 3-4. 재현 → 수정 → 변이 순서

루트 `AGENTS.md` §2-4 대로 검증 가능한 목표로 바꾼다.

1. **재현** — 가드 없이 통합 테스트를 먼저 돌려 **실패를 확인한다.** 예상 실패 모양: `tx.bet.update` 가 bigint out of range 에러를 던져 틱 트랜잭션이 롤백되고 커서가 갱신되지 않음.
2. **수정** — §3-1 가드 적용 후 통합·단위 테스트 통과.
3. **변이 A** — `payoutAmount > MAX_BIGINT` → `payoutAmount > MAX_BIGINT * 2n` 로 바꾼다. 통합 테스트가 다시 실패해야 한다(경계가 실제로 검사되는지).
4. **변이 B** — `continue` → `break` 로 바꾼다. `bet2`에 대한 *"다른 승자는 정상 기록"* 단언이 실패해야 한다(특정 건만 건너뛰고 루프가 유지되는지).

> 변이가 **0건**을 잡으면 그 테스트는 아무것도 검증하지 못한 것이다. S15P21A503-479·460 에서 확인된 교훈이므로 이번에도 변이 테스트를 직접 실행해 단언 유효성을 검증한다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 재현 | 가드 없이 통합 스펙 실행 → **실패**. 실패 메시지를 결과 문서에 그대로 적는다 |
| 2 | 수정 | 가드 적용 → 통합·단위 통과 |
| 3 | 변이 A·B | §3-4 대로 각각 적용해 **실패 건수를 센다.** 0건이면 테스트를 고친다 |
| 4 | 무회귀 | `pnpm test` (루트) 1회 |
| 5 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

---

## 5. 하지 않을 것

- **입구(`maxBet`) 검증을 손대지 않는다.** 이미 있고(-311), 합을 묶을 수 없어 더 조여도 효과가 없다(§2-1).
- **clamp 하지 않는다** (§2-3).
- **`handleEventCancelled` 에 가드를 넣지 않는다** (§2-4).
- **새 컬럼·새 상태값·운영 알림 채널을 만들지 않는다.** 완료 기준은 *"사람이 볼 수 있게 남긴다"* 이고 ERROR 로그가 그것을 충족한다. 화면에 *"정산 오류"* 상태를 새로 만드는 것은 도달 불가에 가까운 경우를 위해 계약을 넓히는 일이라 과하다.
- **`poolsFitColumn` 기존 동작을 바꾸지 않는다.**
- **claim 쪽(`claim-status.ts`·`claims.service.ts`)을 바꾸지 않는다.** `NULL = 정산 전` 계약은 그대로 둔다.

---

## 6. 결정 사항 (열린 질문 검토 결과)

### Q1. 초과 건 처리 및 기록 방식
- **결정: 안 A 확정 (`payoutAmount = null` 유지 + `🔴 PAYOUT_OVERFLOW` ERROR 로그).**
  - 기존 `poolsFitColumn` 과 동일한 원칙("모르는 것은 NULL 로 두는 편이 거짓 값을 쓰는 것보다 낫다")을 일관되게 유지한다.
  - 별도 알림 인프라나 화면 상태값 추가는 현재 스펙 대비 과하므로, 완료 기준에 부합하도록 명확한 로그 문자열로 남긴다.

### Q2. `schema.prisma:318-320` 주석 정정
- **결정: 정정 확정.**
  - `schema.prisma` 에 남아있는 잘못된 주석("막는다면 자리는 maxBet 입구다")은 참가자 수 누적에 따른 풀 오버플로를 막을 수 없다는 본 분석 결과와 정면 배치된다.
  - 주석 수정은 Prisma 마이그레이션 SQL 생성에 전혀 영향을 주지 않으므로, 아키텍처 문서와 코드의 정합성을 위해 이번 티켓에서 함께 정정한다.

### Q3. 통합 테스트 배치 위치
- **결정: 기존 `be/test/settle.integration-spec.ts` 내 신규 `it` 추가 확정.**
  - 사용자 생성, 이벤트/베팅 준비, Mock 체인 연동 코드가 이미 구축되어 있어 중복 코드를 방지할 수 있다.
  - 후속 블록 처리 검증까지 하나의 시나리오에서 일관되게 확인한다.

---

## 7. 변경 대상 파일

| 구분 | 파일 | 변경 내용 |
|---|---|---|
| `MODIFY` | `be/src/indexer/handlers/settle.ts` | 승자 루프에 `payoutAmount > MAX_BIGINT` 가드 + `continue` + ERROR 로그 |
| `MODIFY` | `be/src/indexer/handlers/settle.spec.ts` | 단위 테스트 추가 (초과 건 update 미호출, 정상 건 정상 update, 마일리지 적립, 에러 로그 스파이) |
| `MODIFY` | `be/test/settle.integration-spec.ts` | 통합 테스트 추가 (실제 DB 트랜잭션, 틱 성공, 커서 전진, 후속 이벤트 연속 처리) |
| `MODIFY` | `be/prisma/schema.prisma` | lines 318-320 잘못된 설계 주석 정정 |
| `MODIFY` | `docs/plan/backend/S15P21A503-475-settle-payout-bigint-guard.md` | 이 계획 문서 |
| `NEW` | `docs/result/backend/S15P21A503-475-settle-payout-bigint-guard.md` | 결과 문서 (구현 완료 후 작성) |

---

## 8. 커밋 계획

| 항목 | 내용 |
|---|---|
| 브랜치 | `bugfix/S15P21A503-475-settle-payout-bigint-guard` |
| 커밋 메시지 | `fix: [S15P21A503-475] 정산 배당액이 BIGINT를 넘어도 인덱서를 멈추지 않는다` |

`git add` 대상 파일 목록:
```bash
git add be/src/indexer/handlers/settle.ts
git add be/src/indexer/handlers/settle.spec.ts
git add be/test/settle.integration-spec.ts
git add be/prisma/schema.prisma
git add docs/plan/backend/S15P21A503-475-settle-payout-bigint-guard.md
git add docs/result/backend/S15P21A503-475-settle-payout-bigint-guard.md
```
