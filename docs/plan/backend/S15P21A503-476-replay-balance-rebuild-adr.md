# S15P21A503-476 계획 — replay 의 잔액 재구축 불가 해소

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-476](https://ssafy.atlassian.net/browse/S15P21A503-476) |
| 제목 | [BE] replay 의 잔액 재구축 불가 해소 |
| 브랜치 | `feature/S15P21A503-476-replay-balance-rebuild-adr` (base `develop` = `84f9b0d`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 5 · **High** |
| 해소 | `IDX-01` (감사 §3-3, 🔴) |

**완료 기준 (티켓 원문)**
> 방향을 ADR 로 결정해 근거를 남기고, 택한 방향대로 구현하거나 문서를 정정한다. 1번을 택하면 replay 후 `expectInvariants()` 가 통과해야 한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 문서가 약속한 복구 수단이 잔액에는 없다

ADR-0002 는 이렇게 적었다 (`:41`).

> **프로젝션은 언제든 버릴 수 있다.** 지우고 원장에서 다시 만들면 된다(`pnpm replay`).

그런데 [`resetProjections`](../../../be/src/indexer/handlers/index.ts#L52) 가 비우는 것은 `betting_options` 와 참여·AI 없는 `betting_events` 뿐이다. **잔액 4칸(`softBalance`·`hardBalance`·`softReserved`·`hardReserved`)과 예약 2칸(`bets.reservedSoft`·`reservedHard`)은 하나도 비우지 않는다.**

문제는 **그 사실이 어디에도 드러나지 않는다**는 점이다. `ReplayResult` 는 `total`·`applied`·`skipped`·`kept` 넷뿐이고 넷 다 잔액과 무관하다. 운영 사고 때 *"프로젝션 망가졌으니 replay 돌리자"* 는 판단이 문서(ADR-0002 · `ARCHITECTURE.md` · `replay/README.md`)에 근거해 내려질 수 있고, 실제로는 **잔액이 하나도 복구되지 않은 채 "다 고쳤다" 로 보인다.**

### 1-2. 지금 안전한 이유가 우연이다 — 그리고 그 우연은 깨지기 쉽다

replay 를 두 번 돌려도 잔액이 두 배가 되지 않는다. 이유는 **잔액을 지키는 게이트가 전부 replay 가 손대지 않는 테이블에 있기 때문**이다.

| 핸들러 | 잔액 변경 | 멱등 게이트 | 게이트가 있는 테이블 | reset 대상 |
|---|---|---|---|---|
| `claim.ts:145` | `creditHard` (hard↑) | `claimedAt: null` 인 행만 갱신 | `bets` | ❌ |
| `bet.ts:200` | `consumeReservation` | `status === CONFIRMED && 같은 로그 → return` | `bets` | ❌ |
| `bet.ts:265` | `releaseReservation` | `status === REJECTED → return` | `bets` | ❌ |
| `withdraw.ts:126` | `consumeReservation` | `status = REQUESTED` 인 줄만 | `point_transactions` | ❌ |
| `mileage.ts` | `mileageBalance↑` | 기존 `mileage_grants` 행 | `mileage_grants` | ❌ |

잔액도 안 지우고 게이트도 안 지우니 균형이 맞는다. **하지만 이 균형은 `resetProjections` 어디에도 적혀 있지 않다.** 누군가 *"bets 도 제대로 재구축하자"* 며 목록을 넓히는 순간 **모든 `Claimed`·`Refunded` 의 `hardBalance` 증액이 두 번 반영된다.** 예외도 오류도 나지 않는다 — 돈만 늘어난다.

> 이것이 이 티켓을 High 로 만드는 지점이다. 결함 자체보다 **다음 사람이 선의로 밟을 지뢰**가 남아 있다는 것이 위험하다.

---

### 1-3. 🔴 착수 후 정정 — 감사가 지목한 지뢰의 **위치가 틀렸다** (실측)

계획 §1-2 는 감사 IDX-01 을 그대로 옮겨 *"`bets` 를 reset 목록에 넣으면 `Claimed` 증액이 두 번 반영된다"* 라고 적었다. **구현 전 재현 단계에서 실제로 넣어 보니 그렇게 되지 않았다.**

```text
resetProjections 에 tx.bet.deleteMany({}) 추가 후 replay
  기대(감사): hardBalance 2000n (두 배)
  실제:       hardBalance 1000n (증액이 아예 없음)
```

이유는 [`handleBetPlaced`](../../../be/src/indexer/handlers/bet.ts#L104) 가 **행을 찾아서 갱신만 하기 때문**이다 — `findBet` → `tx.bet.update`. 행을 **만들지 않는다**(접수 서명·논스는 API 가 쓰는 사용자 데이터다). 그래서 `bets` 를 지우면 게이트가 다시 무장되는 것이 아니라 **행이 영구히 사라지고**, `Claimed` 는 대상 0건으로 조기 반환한다. 두 배가 아니라 **증액 없음 + 복구 불가한 데이터 손실**이다.
(운영에서는 `mileage_grants.betId` FK 때문에 삭제 자체가 실패할 가능성이 높다.)

**그런데 이중 증액 경로는 실재한다 — 다른 테이블이다.**

[`mileage.ts`](../../../be/src/indexer/handlers/mileage.ts) 는 자기 게이트인 `mileage_grants` 를 **스스로 만든다**(`createMany`) 그리고 `mileageBalance` 를 `increment` 한다. 그래서 그 테이블을 reset 목록에 넣으면 게이트가 다시 무장되고 적립이 반복된다. 실측:

```text
resetProjections 에 tx.mileageGrant.deleteMany({}) 추가 후 settle.integration-spec
  ● 마일리지 100n 기대 → 실제 300n   (replay 2회 = 3배)
  ● 마일리지 200n 기대 → 실제 400n
```

**`mileage_grants` 쪽이 훨씬 밟기 쉽다.** `EventSettled` 로그에서 순수하게 파생되는 것처럼 보여 *"이건 당연히 프로젝션이지"* 라고 판단하기 좋기 때문이다. 반면 `bets` 는 사용자 서명이 들어 있어 지우자는 판단이 나오기 어렵다.

> 감사 문구를 그대로 옮겼다면 **틀린 경고를 코드에 박아 넣을 뻔했다.** 아래 산출물은 실측한 두 경로를 구분해서 적는다.

| 목록에 넣으면 | 무슨 일이 나나 | 이미 잡는 테스트 |
|---|---|---|
| `bets` | 증액 없음 + **사용자 데이터 영구 손실** | 이번에 추가하는 `replay.integration-spec.ts` |
| `mileage_grants` | **이중·삼중 적립** | 기존 `settle.integration-spec.ts` (실측 확인) |


---

## 2. 조사한 것 — 방향을 정하기 위한 근거

### 2-1. 🔴 잔액을 바꾸는 호출자 11곳 중 **replay 가 재생할 수 있는 것은 3곳뿐**이다

`src/balance/ledger.ts` 의 잔액 변경 함수 전수와 그 호출자를 실측했다(grep, 테스트 제외).

| 원장 함수 | 호출자 | 호출자 종류 | replay 가 재생하나 |
|---|---|---|---|
| `grantSoft` | `point-transactions.service.ts` | **API** (결제 검증) | ❌ 체인 로그에 대응물이 없다 |
| `confirmToHard` | `indexer/mint-finality.service.ts` | **스케줄러** | ❌ `HANDLERS` 에 없다 |
| `creditHard` | `indexer/handlers/claim.ts` | 핸들러 | ✅ |
| `reserveForBet` | `bets.service.ts` | **API** | ❌ |
| `reserveForWithdraw` | `withdrawals.service.ts` | **API** | ❌ |
| `consumeReservation` | `handlers/bet.ts` · `handlers/withdraw.ts` | 핸들러 | ✅ |
| | `relayer/relayer.service.ts` | **스케줄러** | ❌ |
| `releaseReservation` | `handlers/bet.ts` | 핸들러 | ✅ |
| | `withdrawals.service.ts` · `relayer.service.ts` | **API·스케줄러** | ❌ |
| `clawbackSoft` | `charge-mint.worker.ts` · `charge-recovery.service.ts` | **워커** | ❌ |
| `revertToSoft` | `reorg/reorg.service.ts` | **리오그 서비스** | ❌ |

**`indexer/` 안에 있다고 replay 가 부르는 것이 아니다.** `confirmToHard` 는 `indexer/mint-finality.service.ts` 에 있지만 `ProjectionHandler` 가 아니라 스케줄러라 `HANDLERS` 에 없다 — 민팅 확정으로 오른 Hard 조차 재생되지 않는다. 이것이 이 조사에서 가장 반직관적인 사실이다.

### 2-2. 그래서 방향 1 은 *"replay"* 가 아니라 다른 물건이 된다

티켓의 방향 1(*"replay 가 잔액까지 재구축하도록 만든다"*)을 실제로 하려면 무엇이 필요한지 적어 본다.

| 복원 대상 | 어디서 가져와야 하나 | 원장인가 |
|---|---|---|
| `softBalance` | `point_transactions` 의 `CHARGE.softGranted` 합 (불변식 I3) | ❌ API 가 쓰는 테이블 |
| `hardBalance` | 체인 `balanceOf(지갑)` (불변식 I7) | ❌ **RPC 조회** |
| `softReserved`·`hardReserved` | 미결 `bets`·`point_transactions` 의 행별 예약 합 (I4·I5) | ❌ API 가 쓰는 테이블 |
| `bets.reservedSoft`·`reservedHard` | 복원 불가 — **접수 시점의 Hard 우선 배정 결과**다 | ❌ 어디에도 없다 |

즉 **원장(`chain_events`)만으로는 넷 중 하나도 복원할 수 없다.** 여러 출처를 대조해 맞추는 일이고, 그것의 이름은 replay 가 아니라 **대사(reconciliation)** 다. 이름을 replay 로 두면 ADR-0002 의 핵심 주장(*"원장만으로 재구축"*)이 오히려 더 깊이 거짓이 된다.

마지막 줄이 특히 결정적이다. `reservedHard = min(amount, hardBalance − hardReserved)` 는 **접수 그 순간의 잔액**에 의존한다(ADR-0009). 지나간 순간의 잔액은 어디에도 저장돼 있지 않으므로 **원리적으로 복원할 수 없다.**

### 2-3. 방향 2 를 택해도 *"문서만 고친다"* 로 끝내면 안 된다

감사의 수정 방향은 문서 명시 + `ReplayResult` 신호 둘이다. 그런데 §1-2 의 지뢰 — *"reset 목록을 넓히면 Claimed 가 두 번 반영된다"* — 는 **주석으로 막히지 않는다.** 주석은 읽는 사람에게만 작동하고, 이 결함은 정확히 *"선의로 목록을 넓히는 사람"* 이 밟는다.

그래서 **테스트로 잠근다.** 지금 우연히 성립하는 성질을 단정으로 바꾸면, 목록을 넓히는 변경이 CI 에서 빨간불이 된다.

### 2-4. 잠글 자리가 이미 비어 있다

[`test/replay.integration-spec.ts`](../../../be/test/replay.integration-spec.ts) 는 **전부 `it.todo`** 다(6건). 워킹 스켈레톤이 제거되며 검증 대상을 잃고 인계 대기 중이라고 적혀 있다.

```ts
it.todo('replay 를 두 번 돌려도 결과가 같다');
```

이 항목이 정확히 필요한 단정이다. **파일을 새로 만들 필요가 없다** — 비워 둔 자리를 잔액 관점으로 채운다.

### 2-5. 완료 기준의 `expectInvariants()` 조건은 방향 2 에는 걸리지 않는다

티켓은 *"1번을 택하면 replay 후 `expectInvariants()` 가 통과해야 한다"* 라고 조건부로 적었다. 방향 2 에는 의무가 아니다.

**그래도 넣는다.** replay 가 잔액을 *망가뜨리지는 않는다*는 것은 방향 2 에서도 반드시 참이어야 하고, 461 이 만든 `expectInvariantsForAllUsers` 를 부르면 한 줄이다.

### 2-6. 참고 — 이미 replay 를 부르는 스펙이 하나 있다

`settle.integration-spec.ts` 가 `replay.run()` 을 두 번 부르고 마일리지 이중 적립이 없음을 단정한다. **잔액(Hard)에 대한 같은 단정은 없다** — `Claimed` 로그가 그 시나리오에 없기 때문이다. 이번에 채울 빈칸이 그것이다.

---

## 3. 무엇을 할 것인가

### 3-1. 결정 — **방향 2** (약속 범위를 좁히고, 잔액 복구 수단을 따로 명시한다)

§2-1·§2-2 가 근거다. 방향 1 은 *"할 수 있는데 안 한 것"* 이 아니라 **원리적으로 replay 로는 할 수 없는 것**이다(§2-2 마지막 줄).

### 3-2. `docs/adr/0011-replay-scope-excludes-balance.md` (신규)

ADR-0002 를 고쳐 쓰지 않고 **새 ADR** 을 만든다 — 0002 는 *"단일 기록자"* 를 정한 문서이고, 이번 결정은 *"재구축 범위"* 라는 다른 질문이다. 0010 이 0009 를 보완한 방식과 같다.

담을 것:

- **맥락** — §1-1·§1-2
- **결정** — replay 는 잔액·예약을 재구축하지 않는다. 범위 밖임을 명시하고, 복구는 대사(reconciliation)의 몫으로 남긴다
- **근거** — §2-1 의 호출자 11곳 표, §2-2 의 복원 출처 표
- **기각한 대안** — 방향 1(왜 replay 로는 불가능한가), `resetProjections` 확장(왜 위험한가)
- **결과** — 잔액이 어긋나면 replay 로는 못 고친다. 그때 필요한 것은 대사이고, 기준은 **이미 있다**(I3·I4·I5·I7)
- **제약** — `resetProjections` 의 목록을 넓히려면 이 ADR 을 먼저 갱신해야 한다

### 3-3. `docs/adr/0002-indexer-single-writer.md` — 제약 한 줄 추가

머리말 §제약 아래에 **두 번째 제약**을 단다 (263 이 첫 번째를 단 것과 같은 방식).

> **제약 — 잔액은 재구축 범위 밖이다** (S15P21A503-476). → ADR-0011

### 3-4. 코드 — 사실을 드러낸다

| 파일 | 변경 |
|---|---|
| `handlers/index.ts` `resetProjections` | JSDoc 에 *"잔액 4칸·예약 2칸은 지우지도 만들지도 않는다"* + **목록을 넓히면 `Claimed` 증액이 이중 반영된다**는 경고 |
| `replay/replay.service.ts` | `ReplayResult` 에 잔액 비대상 신호를 넣고 `run()` 종료 로그에 한 줄 |
| `replay/README.md` | 같은 사실 한 문단 |

`ReplayResult` 는 **`balancesRebuilt: false` 같은 상수 필드를 넣지 않는다** — 항상 같은 값인 필드는 정보가 아니다. 대신 종료 로그에 명시하고 타입에는 JSDoc 으로 적는다 (§6 Q2).

### 3-5. 🔴 테스트로 잠근다 — 이번 티켓의 실질

[`test/replay.integration-spec.ts`](../../../be/test/replay.integration-spec.ts) 의 `it.todo` 를 잔액 관점의 실행 가능한 실제 통합 테스트로 채운다. 실 DB (`db-test`: 5443) 환경에서 실행된다.

**테스트 시나리오 및 단정 4종:**

1. **`Claimed` 가 있는 원장에서 replay 를 두 번 돌려도 `hardBalance` 가 그대로다 (멱등성 & 이중 증액 방지)**
   - 픽스처: 사용자 1명(`hardBalance = 1000n`, `softBalance = 500n`), 이벤트 1개, 해당 이벤트의 확정 베팅 1건(`claimedAt = null`).
   - `chain_events` 에 500n 상당의 `Claimed` 로그 1건 삽입.
   - 1차 `replay.run()` 실행 → `handleClaimed` 실행 → `bet.claimedAt` 기록 및 `creditHard` 호출 → `hardBalance` 가 1500n 으로 증액됨 확인.
   - **2차 `replay.run()` 재실행** → `resetProjections` 가 `bets` 를 삭제하지 않고 보존 → `handleClaimed` 가 `claimedAt !== null` 게이트에 걸려 조기 반환(`creditHard` 미호출) → **`hardBalance` 가 1500n 으로 그대로 유지됨을 단정** (`expect(user.hardBalance).toBe(1500n)`).
2. **replay 후 `expectInvariantsForAllUsers` 통과**
   - 2회 replay 실행 후 사용자 회계 불변식 I1~I9 전수 검사가 깨짐 없이 완벽히 통과함을 검증 (§2-5).
3. **replay 가 `softBalance`·예약 4칸을 바꾸지 않는다**
   - replay 실행 전후로 `softBalance`, `softReserved`, `hardReserved` 가 초깃값 그대로 유지됨을 단정 (원장 기반 replay 가 API 영역인 Soft/예약을 오염시키지 않음 입증).
4. **커서를 건드리지 않는다**
   - `indexerCursor` 에 기록된 기존 블록 번호가 replay 전후로 변경되지 않음을 단정.

> 나머지 `it.todo` 두 건(정렬·핸들러 없는 이벤트)은 **이번 범위 밖**이다. 잔액과 무관하고, 인계 대상이 따로 적혀 있다.

### 3-6. 재현 → 수정 → 변이

1. **재현** — `resetProjections` 에 `await tx.bet.deleteMany({})` 를 **일부러 추가**하고 새 테스트를 돌려 `hardBalance` 가 2000n 으로 2배 증액되는 실패를 확인한다. 이것이 §1-2 의 지뢰를 실물로 보는 단계다.
2. **되돌리고** 문서·로그 변경을 넣은 후 테스트가 정상 통과(1500n 유지)함을 확인한다.
3. **변이 A** — 새 테스트에서 두 번째 `replay.run()` 을 지운다. *"두 번 돌려도"* 단정이 무의미해지는지(= 통과해 버리는지) 본다. 통과하면 그 단정은 replay 를 한 번 도는 것만 검증한 셈이다.
4. **변이 B** — `resetProjections` 목록에 `bets` 삭제를 다시 넣는다. 1번과 같은 실패가 재현돼야 한다 — **이것이 지뢰를 막는 테스트가 실제로 작동하는지의 증거**다.

> 이번 티켓의 산출물 대부분이 문서라, **테스트가 실제로 무엇을 막는지 확인하지 않으면 아무것도 한 게 없다.** 469 에서 경계 테스트 하나가 무의미했던 일이 바로 이 이유다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 재현 | `bets` 삭제를 넣고 새 테스트 → **hardBalance 이중 증액 (2000n)** 확인 |
| 2 | 구현 | 문서·로그·테스트 반영 후 정상 통과 (1500n 유지) |
| 3 | 변이 A·B | 실패 건수를 **센다.** 0건이면 테스트를 고친다 |
| 4 | 무회귀 | `pnpm test` (루트) 1회 |
| 5 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

---

## 5. 하지 않을 것

- **잔액 재구축을 구현하지 않는다** (방향 1 기각, §2-2).
- **대사(reconciliation) 스크립트를 만들지 않는다** — 별도 티켓이다(§7).
- **`resetProjections` 의 삭제 목록을 넓히지 않는다.** 정반대로, 넓히지 못하게 잠근다.
- **`replay.integration-spec.ts` 의 나머지 `it.todo` 두 건**(정렬·미등록 이벤트)은 채우지 않는다.
- **ADR-0002 본문을 고쳐 쓰지 않는다** — 머리말에 제약 한 줄만 단다.
- **`ReplayResult` 에 항상 같은 값인 필드를 넣지 않는다** (§3-4).

---

## 6. 결정 사항 (열린 질문 검토 결과)

### Q1. 새 ADR 인가, ADR-0002 개정인가
- **결정: 새 ADR(0011) 발행 + ADR-0002 머리말에 제약 2 추가 확정.**
  - ADR-0002 는 *"누가 쓰는가(단일 기록자)"* 를 결정한 불변의 헌법이고, 이번 결정은 *"replay 로 무엇까지 되돌릴 수 있는가(재구축 범위)"* 라는 독립된 질문이다.
  - 0010 이 0009 를 보완한 선례를 따르며, ADR 은 결정 시점의 역사적 기록이므로 본문을 사후 개정하지 않고 별도 ADR(0011)로 명확히 분리한다.

### Q2. `ReplayResult` 에 필드를 넣을까
- **결정: 로그 한 줄 + 타입 JSDoc 명시 확정.**
  - `balancesRebuilt: false` 같은 상수는 항상 false 라 호출자가 실질적으로 분기할 수 없으며, 필드로 노출 시 *"추후 true 로 구현될 수 있다"* 는 잘못된 기대를 유발한다.
  - 대신 실행 완료 로그(`this.logger.log`)와 반환 타입 인터페이스의 JSDoc 에 "잔액·예약은 재구축 대상에서 제외됨"을 명확히 고지한다.

### Q3. 잔액 대사(reconciliation)를 이번에 만들까
- **결정: 이번 티켓 범위에서 제외하고 별도 후속 과제로 분리 확정.**
  - 이번 티켓의 완료 기준은 ADR 발행과 문서 정정, 그리고 회계 불변식 검증 잠금이다.
  - 단, ADR-0011 에 **"현재 별도의 자동 잔액 대사 도구는 부재함"**을 투명하게 명시하여, 있지도 않은 수단을 가리키는 문서상 오류를 방지한다 (대사 기준 자체는 I3·I4·I5·I7 로 이미 정립되어 있음).

---

## 7. 변경 대상 파일

| 구분 | 파일 | 변경 내용 |
|---|---|---|
| `NEW` | `docs/adr/0011-replay-scope-excludes-balance.md` | 결정과 근거 (새 ADR) |
| `MODIFY` | `docs/adr/0002-indexer-single-writer.md` | 머리말에 제약 2 (잔액·예약은 재구축 제외) 추가 |
| `MODIFY` | `be/src/indexer/handlers/index.ts` | `resetProjections` JSDoc + 삭제 목록 확장 금지 경고 |
| `MODIFY` | `be/src/indexer/replay/replay.service.ts` | 완료 로그에 잔액 제외 사실 명시 · `ReplayResult` JSDoc 보강 |
| `MODIFY` | `be/src/indexer/replay/README.md` | 리플레이 범위 한계 및 잔액 제외 명시 |
| `MODIFY` | `be/test/replay.integration-spec.ts` | `it.todo` 제거 및 잔액 불변·이중 증액 방지 통합 테스트 4종 구현 |
| `MODIFY` | `docs/ARCHITECTURE.md` | `:447` 의 replay 스펙 설명 갱신 (테스트 활성화 반영) |
| `MODIFY` | `docs/plan/backend/S15P21A503-476-replay-balance-rebuild-adr.md` | 이 계획 문서 |
| `NEW` | `docs/result/backend/S15P21A503-476-replay-balance-rebuild-adr.md` | 결과 문서 (구현 완료 후 작성) |

**후속으로 남길 것** — 잔액 대사 스크립트(Q3). I7 이 Hard 의 체인 기준을, I3·I4·I5 가 Soft·예약의 DB 기준을 이미 정의해 두었다.

---

## 8. 커밋 계획

| 항목 | 내용 |
|---|---|
| 브랜치 | `feature/S15P21A503-476-replay-balance-rebuild-adr` |
| 커밋 메시지 | `feat: [S15P21A503-476] replay 재구축 범위에서 잔액을 제외하고 불변식 검증을 잠근다 (ADR-0011)` |

`git add` 대상 파일 목록:
```bash
git add docs/adr/0011-replay-scope-excludes-balance.md
git add docs/adr/0002-indexer-single-writer.md
git add be/src/indexer/handlers/index.ts
git add be/src/indexer/replay/replay.service.ts
git add be/src/indexer/replay/README.md
git add be/test/replay.integration-spec.ts
git add docs/ARCHITECTURE.md
git add docs/plan/backend/S15P21A503-476-replay-balance-rebuild-adr.md
git add docs/result/backend/S15P21A503-476-replay-balance-rebuild-adr.md
```
