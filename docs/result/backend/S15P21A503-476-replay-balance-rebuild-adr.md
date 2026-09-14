# S15P21A503-476 결과 — replay 의 잔액 재구축 불가 해소

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-476](https://ssafy.atlassian.net/browse/S15P21A503-476) |
| 제목 | [BE] replay 의 잔액 재구축 불가 해소 |
| 브랜치 | `feature/S15P21A503-476-replay-balance-rebuild-adr` (base `develop` = `84f9b0d`) |
| 계획서 | [`docs/plan/backend/S15P21A503-476-replay-balance-rebuild-adr.md`](../../plan/backend/S15P21A503-476-replay-balance-rebuild-adr.md) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 5 · **High** |
| 해소 | `IDX-01` |

**한 줄 결과** — *"프로젝션은 replay 로 되돌릴 수 있다"* 의 범위에서 잔액을 명시적으로 뺐다([ADR-0011](../../adr/0011-replay-scope-excludes-balance.md)). 그리고 **감사가 지목한 지뢰의 위치가 틀렸다는 것을 재현으로 확인해** 진짜 위치를 찾아 테스트로 잠갔다.

---

## §0 개념 정리 — replay 가 무엇을 하는 물건인가

`pnpm replay` 는 세 단계다.

```text
① resetProjections()  재생성 가능한 테이블을 비운다
② chain_events 를 (blockNumber, logIndex) 순으로 읽는다
③ 폴러와 **같은 HANDLERS** 로 다시 실행한다      ← 전체가 한 트랜잭션
```

핵심 전제는 *"프로젝션은 원장에서 다시 만들 수 있다"* 이고 ADR-0002 가 그것을 약속했다. **이 티켓은 그 약속에서 잔액을 빼는 일이다.**

용어 하나 — **게이트**. 같은 로그가 두 번 들어와도 잔액이 두 번 오르지 않게 막는 조건이다. 예: `handleClaimed` 는 `claimedAt IS NULL` 인 행만 갱신하고, 0건이면 잔액을 건드리지 않고 반환한다.

---

## 1. 무엇이 문제였나

### 1-1. 문서가 약속한 복구 수단이 잔액에는 없다

[`resetProjections`](../../../be/src/indexer/handlers/index.ts) 가 비우는 것은 `betting_options` 와 참여·AI 없는 `betting_events` 뿐이다. **잔액 4칸과 예약 2칸은 하나도 비우지 않는다.**

그런데 S15P21A503-355 가 예약 모델을 도입하며 `consumeReservation`·`releaseReservation` 을 핸들러에 놓았고, S15P21A503-444 가 `creditHard` 를 `claim.ts` 로 옮겼다. **이제 잔액은 "인덱서가 쓰는 값"** 이다. 그래서 *"프로젝션은 replay 로 되돌린다"* 를 읽은 사람은 잔액도 되돌아간다고 이해한다.

그 사실이 **어디에도 드러나지 않는다.** `ReplayResult` 는 `total`·`applied`·`skipped`·`kept` 넷뿐이고 넷 다 잔액과 무관하다. 사고 대응 중 replay 를 돌리면 잔액은 그대로인데 **"다 고쳤다" 로 보인다.**

### 1-2. 지금 안전한 이유가 우연이다

replay 를 두 번 돌려도 잔액이 어긋나지 않는다. **게이트가 전부 `resetProjections` 가 손대지 않는 테이블에 있기 때문**이다 — 잔액도 안 지우고 게이트도 안 지우니 균형이 맞는다. 이 성질은 코드 어디에도 적혀 있지 않았다.

---

## 2. 🔴 착수 후 정정 — 감사가 지목한 지뢰의 **위치가 틀렸다**

계획서는 감사 `IDX-01` 을 그대로 옮겨 이렇게 적었다.

> `bets` 를 reset 목록에 넣는 순간 모든 `Claimed` 의 `hardBalance` 증액이 **두 번 반영된다.**

**구현 전 재현 단계에서 실제로 넣어 보니 그렇지 않았다.**

```text
resetProjections 에 tx.bet.deleteMany({}) 추가 후 replay 2회
  기대(감사): hardBalance 2000n (두 배)
  실제:       hardBalance 1000n (증액이 아예 없음)
```

이유는 [`handleBetPlaced`](../../../be/src/indexer/handlers/bet.ts#L104) 가 행을 **찾아서 갱신만** 하기 때문이다 — `findBet` → `tx.bet.update`. **만들지 않는다.** 접수 서명·논스는 API 가 쓰는 사용자 데이터라 로그에서 복원할 수 없다.

그래서 `bets` 를 지우면 게이트가 다시 무장되는 것이 아니라 **행이 영구히 사라지고**, `Claimed` 는 대상 0건으로 조기 반환한다. 두 배가 아니라 **증액 없음 + 복구 불가한 데이터 손실**이다. (운영에서는 `mileage_grants.betId` FK 때문에 삭제 자체가 실패할 가능성이 높다.)

### 그런데 이중 증액 경로는 실재한다 — 다른 테이블이다

[`mileage.ts`](../../../be/src/indexer/handlers/mileage.ts) 는 자기 게이트인 `mileage_grants` 를 **스스로 만든다**(`createMany`) 그리고 `mileageBalance` 를 `increment` 한다. 지우면 게이트가 재무장되고 적립이 반복된다.

```text
resetProjections 에 tx.mileageGrant.deleteMany({}) 추가 후 settle.integration-spec
  마일리지 100n 기대 → 실제 300n   (replay 2회 = 3배)
  마일리지 200n 기대 → 실제 400n
```

🔴 **이쪽이 훨씬 밟기 쉽다.** `mileage_grants` 는 `EventSettled` 로그에서 순수하게 파생되는 것처럼 보여 *"이건 당연히 프로젝션이지"* 라는 판단이 나오기 좋다. 반면 `bets` 는 사용자 서명이 들어 있어 지우자는 판단이 나오기 어렵다.

| 목록에 넣으면 | 무슨 일이 나나 | 잡는 테스트 |
|---|---|---|
| `bets` | 증액 없음 + **사용자 데이터 영구 손실** | 이번에 채운 `replay.integration-spec.ts` |
| `mileage_grants` | **이중·삼중 적립** | 기존 `settle.integration-spec.ts` |

> 감사 문구를 그대로 옮겼다면 **틀린 경고를 코드에 박아 넣을 뻔했다.** 산출물은 실측한 두 경로를 구분해서 적었다.

---

## 3. 방향 결정 — 왜 2번인가

티켓은 착수 전 둘 중 하나를 고르라고 했다.

1. replay 가 잔액까지 재구축하도록 만든다
2. ADR-0002 의 약속 범위를 잔액 제외로 좁히고, 복구 수단을 따로 명시한다

**2번을 택했다.** 1번은 *"할 수 있는데 안 한 것"* 이 아니라 **원리적으로 replay 로는 할 수 없는 것**이기 때문이다.

### 3-1. 잔액을 바꾸는 호출자 11곳 중 replay 가 재생하는 것은 3곳뿐

`ledger.ts` 의 잔액 변경 함수와 호출자를 전수 확인했다(grep, 테스트 제외).

| 원장 함수 | 호출자 | 종류 | 재생되나 |
|---|---|---|---|
| `grantSoft` | `point-transactions.service.ts` | API | ❌ |
| `confirmToHard` | `indexer/mint-finality.service.ts` | **스케줄러** | ❌ |
| `creditHard` | `handlers/claim.ts` | 핸들러 | ✅ |
| `reserveForBet` | `bets.service.ts` | API | ❌ |
| `reserveForWithdraw` | `withdrawals.service.ts` | API | ❌ |
| `consumeReservation` | `handlers/bet.ts`·`handlers/withdraw.ts` | 핸들러 | ✅ |
| | `relayer/relayer.service.ts` | 스케줄러 | ❌ |
| `releaseReservation` | `handlers/bet.ts` | 핸들러 | ✅ |
| | `withdrawals.service.ts`·`relayer.service.ts` | API·스케줄러 | ❌ |
| `clawbackSoft` | `charge-mint.worker.ts`·`charge-recovery.service.ts` | 워커 | ❌ |
| `revertToSoft` | `reorg/reorg.service.ts` | 리오그 | ❌ |

🔴 **`indexer/` 안에 있다고 replay 가 부르는 것이 아니다.** `confirmToHard` 는 `indexer/mint-finality.service.ts` 에 있지만 `ProjectionHandler` 가 아니라 스케줄러라 `HANDLERS` 에 없다 — **민팅 확정으로 오른 Hard 조차 재생되지 않는다.** 이 조사에서 가장 반직관적인 사실이었다.

### 3-2. 원장만으로는 어느 칸도 만들 수 없다

| 복원 대상 | 출처 | 원장인가 |
|---|---|---|
| `softBalance` | `point_transactions.CHARGE.softGranted` 합 (I3) | ❌ API 테이블 |
| `hardBalance` | 체인 `balanceOf(지갑)` (I7) | ❌ **RPC** |
| `softReserved`·`hardReserved` | 미결 행별 예약 합 (I4·I5) | ❌ API 테이블 |
| `bets.reservedSoft`·`reservedHard` | **복원 불가** | ❌ 어디에도 없다 |

마지막 줄이 결정적이다. ADR-0009 의 배정 규칙 `reservedHard = min(amount, hardBalance − hardReserved)` 는 **접수 그 순간의 잔액**에 의존한다. 지나간 순간의 잔액은 저장돼 있지 않으므로 **원리적으로 복원할 수 없다.**

즉 잔액 재구축은 여러 출처를 대조하는 일이고 그 이름은 replay 가 아니라 **대사(reconciliation)** 다. 이름을 replay 로 두면 ADR-0002 의 핵심 주장이 오히려 더 깊이 거짓이 된다.

---

## 4. 구조 — 무엇이 어디에 생겼나

```text
docs/adr/0011-replay-scope-excludes-balance.md   신규 — 결정·근거·실측한 두 사고 경로
docs/adr/0002-indexer-single-writer.md           머리말에 "제약 2" 한 항목
docs/ARCHITECTURE.md                             replay 절에 경고 + 보류 테스트 표 갱신

be/src/indexer/handlers/index.ts                 resetProjections JSDoc — 넓히기 전 읽을 표
be/src/indexer/replay/replay.service.ts          종료 로그 한 줄 + 타입 JSDoc
be/src/indexer/replay/README.md                  범위 한 절

be/test/replay.integration-spec.ts               it.todo 6 → 실제 단정 4 + todo 3
```

### 4-1. `ReplayResult` 에 필드를 넣지 않은 이유

감사 권고는 *"`ReplayResult` 에 필드를 넣거나, 최소한 로그 한 줄"* 이었다. **로그를 택했다.**

`balancesRebuilt: false` 는 **항상 같은 값이라 정보가 아니다.** 호출자가 분기할 것이 없고(읽는 곳은 `replay.cli.ts` 하나뿐), 칸으로 두면 *"언젠가 true 가 될 수 있다"* 는 잘못된 기대를 만든다. 대신 종료 로그를 **두 줄로** 나눴다.

```text
replay 완료 — 원장 12건 중 12건 적용, 0건 건너뜀
replay 는 잔액을 재구축하지 않는다 — 잔액 4칸(soft/hard × 잔액/예약)과 bets 의
예약 2칸은 시작 시점 그대로다 (ADR-0011). 잔액이 어긋났다면 이 실행으로 고쳐지지 않았다.
```

첫 줄만 보면 *"다 고쳐졌다"* 로 읽힌다. 사고 대응 중에 그 차이를 모르면 복구가 끝났다고 판단하고 넘어간다 — 그래서 둘째 줄이 있다.

### 4-2. 테스트가 이 티켓의 실질이다

산출물 대부분이 문서인데, **주석은 읽는 사람에게만 작동한다.** 이 결함은 정확히 *"선의로 reset 목록을 넓히는 사람"* 이 밟는 것이라 문서로는 막히지 않는다.

[`replay.integration-spec.ts`](../../../be/test/replay.integration-spec.ts) 는 워킹 스켈레톤 제거 이후 **6줄이 전부 `it.todo`** 인 채 인계 대기 중이었다. 그중 *"replay 를 두 번 돌려도 결과가 같다"* 를 잔액 관점으로 채웠다.

| 단정 | 무엇을 막나 |
|---|---|
| `Claimed` 원장을 두 번 replay 해도 `hardBalance` 가 그대로다 | reset 목록 확장 |
| 두 번 replay 후 회계 불변식 성립 | replay 가 잔액을 망가뜨리지 않음 |
| Soft·예약 세 칸을 건드리지 않는다 | ADR-0011 의 *"범위 밖"* 이 실제로 그러한가 |
| 커서를 건드리지 않는다 | 기존 `it.todo` 하나 (같은 픽스처로 공짜) |

첫 단정에는 `second.applied === 1` 을 함께 본다 — **2차가 아무것도 안 돌아서 그대로인 경우**와 **돌았는데 게이트에 걸려서 그대로인 경우**를 구분해야 증명이 되기 때문이다.

---

## 5. 검증 결과

### 5-1. 재현 — 지뢰를 실물로 봤다 (그리고 위치가 틀렸음을 발견했다)

§2 가 그 내용이다. `bets` 를 넣어 보고 → 감사와 다른 결과, `mileage_grants` 를 넣어 보고 → 진짜 이중 증액.

### 5-2. 변이 검증

| 변이 | 내용 | 잡힌 수 |
|---|---|---|
| **A** | 새 테스트에서 2차 `replay.run()` 제거 | **0** |
| **B-1** | reset 목록에 `bets` 추가 | **1** |
| **B-2** | reset 목록에 `mileage_grants` 추가 | **2** (기존 `settle.integration-spec.ts`) |

> ⚠️ **변이 A 가 0건인 것은 테스트의 결함이 아니라 변이 설계의 한계다.** 2차 실행을 지우는 것은 *"검사 대상을 제거하는"* 일이라 무엇을 하든 통과한다 — 469 에서 겪은 *"통과해도 아무것도 증명 못 하는 단정"* 과는 성격이 다르다.
>
> 그래도 그대로 두지 않았다. 잔액 단정만 있으면 목록이 넓어졌을 때 *"금액이 왜 다르지"* 까지만 알고 원인을 못 짚으므로, **게이트가 사는 행이 살아 있는지**를 함께 단정해 원인이 바로 드러나게 했다.

### 5-3. 🔴 CI 가 한 번 깨졌다 — 원인은 이 변경이 아니었다

로컬이 전부 초록인데 `be-ci` 가 두 번 연속 실패했다. Jenkins 로그를 받아 보니 실패는 **한 건**이었다.

```text
PASS test/replay.integration-spec.ts          ← 이 티켓이 추가한 스펙
FAIL test/auth-concurrency.e2e-spec.ts        ← S15P21A503-482 가 만든 동시성 스펙
  ● 🔴 로그인 20건이 도는 동안에도 health 가 즉시 응답한다
    read ECONNRESET

Tests: 1 failed, 836 passed
```

그 파일은 e2e 에서 **가장 먼저** 실행된다 — 이 티켓이 추가한 파일이 영향을 줄 수 있는 자리가 아니고, 476 은 auth·HTTP 경로를 건드리지도 않았다.

**그 스펙에 잠재 결함이 있었다.** `beforeAll` 이 `app.init()` 만 하고 서버를 listen 시키지 않아서, `request(app.getHttpServer())` 를 부를 때 **supertest 가 스스로 `listen(0)`** 을 건다. 그렇게 서버를 만든 첫 요청은 **자기 응답이 끝나는 순간 그 서버를 `close()`** 한다 — 나머지 19건이 아직 날아가는 중인데.

동시 수를 300 으로 넓혀 재현했다.

| 조건 | 결과 |
|---|---|
| 현행 (`listen` 없음) | **`ECONNRESET`** + `ECONNREFUSED` — 2/2 실패 |
| `beforeAll` 에 `await app.listen(0)` | **`ECONNRESET` 사라짐.** `ECONNREFUSED` 1회(300건 백로그 포화 — 증폭이 만든 별개 현상) |

CI 가 낸 신호가 정확히 `ECONNRESET` 이고 그것이 이 한 줄로 사라진다. **다만 실제 값(20)에서는 로컬에서 재현되지 않았다**(부하를 걸어도 통과) — 그래서 *"원인일 가능성이 높다"* 까지만 말할 수 있고 **확정은 아니다.** 그 사실을 코드 주석과 MR 에 적었다.

다른 파트 파일이 아니라 같은 BE e2e 이고 한 줄이라, 그냥 두면 **다음 사람이 같은 자리에서 또 막히므로** 별도 커밋으로 함께 고쳤다.

### 5-4. 실행한 명령과 결과

| 명령 | 결과 |
|---|---|
| `pnpm test` (루트) | ✅ exit 0 — be 단위 **1250 / 1250**, e2e·통합 **837 passed** (+9) |
| `pnpm lint` | ✅ `packages/shared` · `be` · `fe` |
| `pnpm typecheck` | ✅ `packages/shared` · `contracts` · `be` · `fe` |
| `pnpm depcruise` | ✅ `no dependency violations found (334 modules, 1404 dependencies cruised)` |

`it.todo` 가 **6 → 3** 으로 줄었다.

> ⚠️ 작업 중 `@app/shared` 타입 오류 4건이 났는데 **이 변경과 무관**했다. develop 에 `payout-quote.ts` 를 `packages/shared` 로 옮긴 커밋이 들어와 빌드 산출물이 낡아 있었다 — `pnpm build` 로 해소했다(`pnpm test` 는 앞단에서 이미 빌드한다).

---

## 6. 하지 않은 것

- **잔액 재구축을 구현하지 않았다** (방향 1 기각, §3).
- **대사 스크립트를 만들지 않았다** — 후속(§7-1).
- **`resetProjections` 의 삭제 목록을 넓히지 않았다.** 정반대로 넓히지 못하게 잠갔다.
- **나머지 `it.todo` 3건**(폴러 결과 재현 · 망가진 프로젝션 복구 · 블록 순서 정렬)은 채우지 않았다. 잔액과 무관하고 인계 대상이 따로 적혀 있다.
- **ADR-0002 본문을 고쳐 쓰지 않았다** — 머리말에 제약 한 항목만 달았다.

---

## 7. 남은 위험

### 7-1. 🔴 *"대사가 한다"* 라고 적었는데 **그 대사가 없다**

ADR-0011 이 *"잔액 복구는 replay 가 아니라 대사의 몫"* 이라고 정했다. **그 도구는 존재하지 않는다** — 지금 잔액이 어긋나면 손으로 고쳐야 한다. ADR §결과와 §결정에 그 사실을 명시했지만, **문서에 적었다고 수단이 생기는 것은 아니다.**

다만 기준은 있어서 후속 티켓이 백지에서 시작하지 않는다 — `hardBalance = balanceOf`(I7, 체인) · `softBalance = Σ CHARGE.softGranted`(I3) · 예약 = 행별 합(I4·I5).

### 7-2. 잠근 것은 두 경로뿐이다

`bets` 와 `mileage_grants` 는 테스트가 막는다. 그러나 `point_transactions` 를 목록에 넣는 경우는 **단정이 없다** — `withdraw.ts` 의 게이트가 거기 있고, 지우면 소비가 반복될 수 있다. 다만 그 테이블은 충전·인출 원장이라 *"지우자"* 는 판단이 `bets` 만큼이나 나오기 어려워 후순위로 뒀다.

### 7-3. `resetProjections` 확장을 기계가 막지는 않는다

막는 것은 **테스트가 깨지는 것**이지, 목록 자체를 잠그는 장치가 아니다. 테스트를 함께 고치면 통과한다 — 그때 읽으라고 JSDoc 과 ADR 을 뒀지만, 최종 방어는 리뷰다.

### 7-4. 이 티켓은 결함을 고친 것이 아니다

replay 가 잔액을 복구하지 못하는 상태는 **그대로다.** 바뀐 것은 *"그 사실이 문서·로그·테스트에 드러난다"* 는 점이다. 완료 기준(*"방향을 ADR 로 결정해 근거를 남기고 택한 방향대로 문서를 정정한다"*)은 충족하지만, **운영 사고 시 잔액을 되돌릴 수단이 생긴 것은 아니다** — §7-1 이 그 후속이다.
