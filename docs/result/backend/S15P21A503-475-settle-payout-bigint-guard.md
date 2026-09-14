# S15P21A503-475 결과 — 정산 배당액 산출에 BIGINT 상한 가드 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-475](https://ssafy.atlassian.net/browse/S15P21A503-475) |
| 제목 | [BE] 정산 배당액 산출에 BIGINT 상한 가드 추가 |
| 브랜치 | `bugfix/S15P21A503-475-settle-payout-bigint-guard` (base `develop` = `f7d9d4a`) |
| 계획서 | [`docs/plan/backend/S15P21A503-475-settle-payout-bigint-guard.md`](../../plan/backend/S15P21A503-475-settle-payout-bigint-guard.md) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 2 · Medium |
| 해소 | `HND-07` |

**한 줄 결과** — 배당액 한 건이 `BIGINT` 를 넘으면 **인덱서 전체가 영구 정지**하던 것을, 그 건만 건너뛰고 계속 돌도록 고쳤다. 실제 DB 로 정지를 재현한 뒤 고쳤고, 변이 2종으로 테스트가 무엇을 잡는지 확인했다.

---

## §0 개념 정리 — 인덱서의 "한 틱" 이 무엇인가

이 문서를 읽는 데 필요한 사실은 하나다.

[`indexer.service.ts:167-183`](../../../be/src/indexer/indexer.service.ts#L167-L183) 은 **원장 적재 · 도메인 핸들러 실행 · 커서 갱신을 한 `$transaction`** 에 묶는다.

```text
tick = BEGIN
         chain_events INSERT   (읽은 로그 적재)
         handler(...)          (도메인 반영 — settle.ts 가 여기 있다)
         indexer_cursor UPDATE (여기까지 처리했다)
       COMMIT
```

**커서가 트랜잭션 안에 있다.** 그래서 핸들러가 던지면 커서 갱신까지 함께 되감긴다. 다음 틱은 `cursor + 1` 부터 읽으므로 **같은 블록 범위를 다시 읽고, 같은 로그에서 다시 던진다.** 재시도해도 상태가 달라지지 않으므로 이 정지는 **영구적**이다.

이 성질이 이 티켓의 전부다 — 배당액 하나가 던지는 것이 왜 시스템 전체를 세우는지가 여기서 나온다.

---

## 1. 무엇이 문제였나

### 1-1. 배당액이 컬럼을 넘으면 인덱싱이 멈춘다

```ts
for (const bet of winnerBets) {
  const payoutAmount = (bet.amount * netPool) / winnerPool;
  await tx.bet.update({ where: { id: bet.id }, data: { payoutAmount } });  // ← 여기
}
```

`netPool` 과 `winnerPool` 은 **온체인 로그가 실어 온 `uint256`** 이고 `bets.payoutAmount` 는 **`BIGINT`** 다. 곱셈 결과가 `MAX_BIGINT`(9 223 372 036 854 775 807)를 넘으면 드라이버가 던진다. §0 에 따라 그 던짐은 커서까지 되감고, 그 뒤의 모든 로그 — **다른 경기의 정산, 베팅 확정, 충전 민팅, 인출 소각** — 가 함께 멈춘다.

### 1-2. 같은 파일이 풀 금액에는 이미 이 방어를 하고 있었다

40줄 위 [`settle.ts:84-92`](../../../be/src/indexer/handlers/settle.ts#L84-L92) 의 `poolsFitColumn` 이 정확히 같은 판단을 한다 — 범위를 넘으면 세 칸을 비우고 ERROR 를 남긴 뒤 정산은 계속한다. 주석에도 *"표시용 값 때문에 원장 처리를 세우지 않는다"* 라고 적혀 있다.

**그 판단이 배당액에는 적용되지 않았다.** 이 티켓은 그 비대칭을 없앤 것이다.

---

## 2. 착수 전 결정 — 입구인가 출구인가

티켓 본문이 착수 전에 **입구(`maxBet`) / 출구(`payoutAmount`) / 둘 다** 중 하나를 정하라고 요구했다. 근거는 `schema.prisma` 주석이 티켓과 반대를 지목한다는 것이었다.

> 막는다면 자리는 여기가 아니라 **maxBet 입구**(이벤트 생성 검증)다.

**조사 결과: 입구는 이미 있고, 그것만으로는 원리적으로 막을 수 없다.**

### 2-1. 입구 가드는 이미 구현돼 있다

[`betting-events.service.ts:1341-1348`](../../../be/src/modules/betting-events/betting-events.service.ts#L1341-L1348) 이 이벤트 생성 시 `minBet`·`maxBet` 을 각각 `MAX_BIGINT` 와 비교해 400 으로 막는다 (S15P21A503-311). 주석이 *"막는다면"* 이라고 가정법으로 쓴 그 방어는 이미 존재한다.

### 2-2. 그 입구가 이 결함을 막지 못하는 이유

```text
maxBet    ≤ MAX_BIGINT       ← 입구가 보장하는 것 (베팅 "1건" 의 상한)
totalPool = Σ(참가자별 베팅)  ← 실제로 넘치는 것 (참가자 "전체" 의 합)
```

참가 인원에 상한이 없다 — 1인 1이벤트 규칙은 *중복* 참여만 막는다. `maxBet` 을 어떻게 조여도 참가자 수가 늘면 `totalPool` 은 그 배수로 커진다. 입구에서 `maxBet ≤ MAX_BIGINT / N` 을 걸려면 **이벤트 생성 시점에 최종 참가자 수 N 을 알아야 하는데 알 수 없다.**

> 🔴 **`schema.prisma` 주석의 판단이 틀렸다.** 그래서 코드만 고치지 않고 그 주석도 함께 고쳤다(§3-3).

### 2-3. 결론

출구 가드가 필요하다. 입구에 추가할 일이 없으므로 **티켓을 쪼개지 않았다.**

---

## 3. 구조 — 무엇이 어디에 생겼나

```text
be/src/indexer/handlers/settle.ts        승자 루프에 상한 가드 (+29줄, 로직 3줄 + 주석)
be/src/indexer/handlers/settle.spec.ts   단위 5건 — 경계·건너뛰기 범위·로그
be/test/settle.integration-spec.ts       통합 1건 — 실 DB 로 "멈추지 않는다" 를 증명
be/prisma/schema.prisma                  틀린 주석 정정
```

### 3-1. 가드 본체

```ts
if (payoutAmount > MAX_BIGINT) {
  logger.error(
    `🔴 PAYOUT_OVERFLOW 배당액이 BIGINT 범위를 넘어 기록하지 않는다 (정산은 계속) — ` +
      `betId=${bet.id}, eventId=${eventRow.id}, amount=${bet.amount}, ` +
      `netPool=${netPool}, winnerPool=${winnerPool}, payoutAmount=${payoutAmount}`,
  );
  continue;
}
```

`MAX_BIGINT` 는 [`settle.ts:8`](../../../be/src/indexer/handlers/settle.ts#L8) 에서 **이미 import 하고 있었다.** 새 의존성도 새 상수도 만들지 않았다.

### 3-2. 왜 이렇게 썼나 — 판단 넷

**① `continue` 다. `return` 이 아니다.**
`return` 하면 뒤의 승자들도, 루프 뒤의 마일리지 적립도 날아간다. 한 건의 문제가 같은 경기의 나머지를 끌고 가면 안 된다. 이 선택은 변이 B 로 고정했다(§4-3).

**② 자르지 않는다(clamp).**
`payoutAmount = min(계산값, MAX_BIGINT)` 로 저장하면 `NULL` 문제가 사라진다. 그래도 하지 않았다.

- `payoutAmount` 는 표시용이 아니라 **수령 판정의 근거**다 (아래 표).
- [`claim.ts:174-186`](../../../be/src/indexer/handlers/claim.ts#L174-L186) 이 수령 확정 때 우리 `payoutAmount` 와 **체인이 실제로 지급한 금액**을 대조해 불일치를 경고한다. clamp 는 그 대조를 반드시 실패시키는 값을 심는 일이다.
- 원장에 체인과 다른 숫자가 **사실처럼** 남는다.

모르는 것은 `NULL` 로 두는 편이 낫다 — 기존 `poolsFitColumn` 이 세 칸을 통째로 비우는 것과 같은 판단이다.

**③ `poolsFitColumn` 에 얹지 않고 계산값 자체를 본다.**
부등식 `payout ≤ netPool ≤ totalPool` 이 성립하므로 이론상 두 가드는 같은 조건에서 발동한다. 그런데 그 부등식은 **체인 로그의 정합성에 기댄다** — `winnerPool` 이 실제 승자 합과 어긋나면 풀이 범위 안이어도 배당액만 넘칠 수 있다. 값 자체를 보면 그 가정이 깨져도 막힌다. 지키는 대상도 다르다(이벤트 행의 표시용 칸 vs 베팅의 수령 원장).

**④ 로그 접두사를 `🔴 PAYOUT_OVERFLOW` 로 고정한다.**
완료 기준의 *"사람이 볼 수 있게 남긴다"* 는 운영자가 **문자열로 걸러 낼 수 있어야** 성립한다. S15P21A503-460 의 `RECONCILIATION_WARNING` 과 같은 방식이다.

### 3-3. 드러내야 할 대가 — 그 사용자의 수령이 막힌다

건너뛰면 `payoutAmount` 가 `NULL` 로 남고, `NULL` 의 뜻은 이미 정해져 있다.

| 자리 | 코드 | `payoutAmount === null` |
|---|---|---|
| 목록·단건 조회 | [`claim-status.ts:55`](../../../be/src/modules/claims/claim-status.ts#L55) | `PENDING_SETTLEMENT` — 화면에 *"정산 대기"* |
| 수령 접수 | [`claims.service.ts:448`](../../../be/src/modules/claims/claims.service.ts#L448) | 409 `CLAIM_NOT_SETTLED` — **수령 불가** |

**체인에는 받을 돈이 있는데 화면은 "아직 정산 안 됨" 이라고 말한다.** 실제 손해이고, 감추지 않는다.

그래도 넣은 이유는 비교 대상이 더 나쁘기 때문이다.

| | 가드 없음 (수정 전) | 가드 있음 (수정 후) |
|---|---|---|
| 그 사용자 | 수령 불가 | 수령 불가 **(똑같다)** |
| **다른 모든 사용자** | 수령·베팅·충전·인출 **전부 정지** | 정상 |
| 인덱서 | **영구 정지** | 계속 돈다 |
| 운영자 | 원인 불명 | ERROR 로그에 베팅 ID·금액 |

가드가 그 사용자의 처지를 나쁘게 만들지 않는다. 없을 때도 이벤트가 `SETTLED` 로 전이되지 못해 어차피 `CLAIM_NOT_SETTLED` 다. **바뀌는 것은 나머지 전부가 살아난다는 점뿐이다.**

### 3-4. 스키마 주석 정정

`prisma/schema.prisma` 의 정산 근거 3종 주석에서 *"막는다면 자리는 maxBet 입구다"* 를 지우고, 왜 그것이 틀렸는지(§2-2)를 남겼다. **주석만 바꿨다** — `migrate diff` 에 잡히지 않고 DB 스키마는 그대로다.

---

## 4. 검증 결과

### 4-1. 재현 — 고치기 전에 정지를 실제로 만들었다

통합 테스트를 **가드보다 먼저** 쓰고 돌렸다.

```text
● 승자 한 명의 배당액이 BIGINT 를 넘어도 틱이 롤백되지 않고 커서가 전진하며 뒤 블록도 처리된다

  expect(received).resolves.not.toThrow()
  Received promise rejected instead of resolved
  Rejected to value: [PrismaClientKnownRequestError:
  Invalid `tx.bet.update()` invocation in
  C:\...\be\src\indexer\handlers\settle.ts:150:18
    → 150   await tx.bet.update(
  Value out of range for the type: value "118059162071741130342" is out of range for type bigint]
```

같은 실행에서 **기존 `poolsFitColumn` ERROR 가 먼저 찍혔다.**

```text
ERROR [SettleHandler] EventSettled 정산 근거가 BIGINT 범위를 넘어 저장하지 않는다 (정산은 계속):
  id=38889, totalPool=1180591620717411303424, winnerPool=1000000000, rake=0
```

**기존 가드가 발동했는데도 틱이 죽었다** — 그 가드가 배당액까지 지키지 못한다는 직접 증거다.

### 4-2. 고래 잔액 없이 재현한 방법

넘치는 값은 DB 가 아니라 **로그가 정한다.** `winnerPool` 을 작게, `netPool` 을 크게 주면 평범한 `amount` 로도 배당액만 커진다.

```text
totalPool = 2^70, rake = 0  →  netPool = 2^70 (≈ 1.18e21)
winnerPool = 1e9

bet1.amount = 1e8 → payout = 2^70 / 10   ≈ 1.18e20  > MAX_BIGINT  (건너뛴다)
bet2.amount = 1e6 → payout = 2^70 / 1000 ≈ 1.18e18  ≤ MAX_BIGINT  (기록한다)
```

통합 테스트가 확인하는 것 여섯:

1. 틱이 던지지 않는다
2. **커서가 전진한다**
3. 넘친 건은 `payoutAmount === null` (clamp 되지 않았다)
4. 같은 이벤트의 다른 승자는 정상 금액을 받았다
5. 이벤트가 `SETTLED` 로 전이되고 마일리지가 적립됐다
6. **뒤 블록의 다른 경기 정산이 처리된다**

> 6번을 넣은 이유: 1·2번은 *"이번 틱이 성공했다"* 까지만 말한다. 원래 증상이 *"다음 틱이 같은 자리에서 다시 막힌다"* 였으므로 후속 로그가 흐르는 것까지 봐야 한다.

### 4-3. 🔴 변이 검증 — 테스트가 실제로 무엇을 잡는가

초록만 보고 넘어가지 않기 위해 가드를 일부러 망가뜨려 봤다.

| 변이 | 내용 | 단위 | 통합 | 잡힌 것 |
|---|---|---|---|---|
| **A** | `> MAX_BIGINT` → `> MAX_BIGINT * 2n` | **1 실패** | 0 | *"상한 + 1 은 기록하지 않는다"* — 경계가 실제로 검사된다 |
| **B** | `continue` → `break` | **1 실패** | **1 실패** | *"다른 승자는 정상 기록"* · 통합의 후속 승자 단정 |
| (가드 제거) | §4-1 재현 그 자체 | — | **1 실패** | 정지 재현 |

**변이 A 에서 통합이 0건인 것은 의도된 결과다.** 통합의 배당액(1.18e20)은 `MAX_BIGINT × 2`(1.84e19)도 넘어 여전히 건너뛰어진다. 경계를 미세하게 옮기는 변이는 경계 전용 단위 테스트가 잡는 것이 맞고, 통합이 지키는 것은 *"틱이 살아 있다"* 라는 다른 성질이다. 그 성질은 가드 제거(§4-1)로 잡힘을 확인했다.

### 4-4. 테스트를 쓰다 밟은 함정 둘 (테스트 자체의 결함)

둘 다 **가드와 무관한 이유로** 두 번째 정산이 처리되지 않아, 정지와 구분되지 않는 실패를 만들었다. 원인을 확인하고 테스트에 주석으로 못박았다.

| 증상 | 원인 |
|---|---|
| 두 번째 경기가 `OPEN` 인 채로 남음 | `emit()` 이 **현재 높이**를 찍는데 앞 틱이 이미 그 높이까지 커서를 올려 두어, 다음 조회 범위(`cursor + 1` 부터) 아래에 깔렸다 → **먼저 블록을 올리고 emit** |
| 블록을 올려도 여전히 `OPEN` | 픽스처의 `txHash` 가 **이벤트 이름으로 생성**되어 `EventSettled` 두 건이 같은 값을 쓴다. 원장 중복 판정 키가 `(chainId, txHash, logIndex)` 라 `insertIfAbsent` 가 걸러 버렸다 → **`logIndex` 를 달리 준다** |

> 초록을 근거로 쓰기 전에 **그 초록이 무엇을 검사한 것인지** 확인해야 한다. 두 번 모두, 고치지 않았다면 "통과하지만 아무것도 증명하지 않는 테스트" 가 될 뻔했다.

### 4-5. 실행한 명령과 결과

| 명령 | 결과 |
|---|---|
| `pnpm test` (루트 = shared + contracts + be 단위 + be e2e) | ✅ exit 0 |
| ├ be 단위 | `Test Suites: 62 passed / 62`, `Tests: 1240 passed / 1240` (직전 1235 → **+5**) |
| └ be e2e·통합 | `Test Suites: 3 skipped, 43 passed / 46`, `Tests: 29 skipped, 6 todo, 802 passed / 837` (직전 801 → **+1**) |
| `pnpm lint` | ✅ `packages/shared` · `be` · `fe` |
| `pnpm typecheck` | ✅ `packages/shared` · `contracts` · `be` · `fe` |
| `pnpm depcruise` | ✅ `no dependency violations found (333 modules, 1385 dependencies cruised)` |

스킵된 3개 스펙·29건은 이 변경과 무관하게 원래 스킵 상태다.

> ⚠️ **lint 를 한 번에 통과하지 못했다.** 첫 실행에서 prettier 가 두 곳을 지적했다 —
> `toBe((2n ** 70n) / 1000n)` 의 괄호가 불필요하다는 것이다(`**` 가 `/` 보다 먼저 묶인다).
> 괄호만 지우고 두 스펙을 다시 돌려 통과를 확인했다. `--fix` 를 저장소 전체에 돌리지
> 않았다 — 이 변경과 무관한 파일까지 바뀔 수 있다.

---

## 5. 하지 않은 것

- **입구(`maxBet`) 검증을 손대지 않았다** — 이미 있고, 합을 묶을 수 없다(§2).
- **clamp 하지 않았다**(§3-2 ②).
- **`handleEventCancelled` 에 가드를 넣지 않았다.** 거기는 `payoutAmount = bet.amount` 이고 `bet.amount` 는 `BIGINT` 컬럼에서 읽은 값이라 정의상 범위 안이다. 곱셈도 없다 — 일어날 수 없는 상황에 예외 처리를 넣지 않는다.
- **적중자 0명·미적중의 `payoutAmount: 0n` 일괄 갱신도 그대로** 두었다. 상수라 범위 문제가 없다.
- **새 컬럼·새 수령 상태·운영 알림 채널을 만들지 않았다.** 완료 기준은 *"사람이 볼 수 있게 남긴다"* 이고 ERROR 로그가 그것을 충족한다.
- **claim 쪽 계약(`NULL` = 정산 전)을 바꾸지 않았다.**

---

## 6. 남은 위험

### 6-1. 넘친 건은 여전히 수동 처리가 필요하다

가드는 **정지를 막을 뿐 그 사용자를 구제하지 않는다**(§3-3). 실제로 발생하면 운영자가 `PAYOUT_OVERFLOW` 로그를 보고 판단해야 한다. 자동 구제(새 상태값·별도 원장)를 지금 만들지 않은 이유는 도달 가능성이 낮은 경우를 위해 계약을 넓히는 일이기 때문이고, **그 판단이 필요해지는 시점에 이 로그가 근거가 된다.**

### 6-2. 도달 가능성은 여전히 낮다 — 그것을 축소 근거로 쓰지 않았다

시드 `maxBet` 은 100 000 이라 현재 규모로는 발화하지 않는다. 이 티켓이 High → Medium 으로 내려간 이유이기도 하다. 다만 발화 조건이 *"관리자가 큰 `maxBet` 을 넣는다"* 하나뿐이고 대가가 **인덱서 영구 정지**라, 조건이 희박한 대신 결과가 회복 불가에 가깝다.

### 6-3. 같은 모양의 다른 자리를 전수 조사하지는 않았다

이 티켓은 `settle.ts` 의 배당액 하나를 다뤘다. *"체인의 `uint256` 을 `BIGINT` 컬럼에 그대로 쓰는"* 자리가 인덱서 전체에 또 있는지는 이번 범위에서 확인하지 않았다. 감사(S15P21A503-352)가 짚은 것은 HND-07 하나였으나, **감사가 전수였다는 보장을 내가 검증하지는 않았다.**
