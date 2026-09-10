# [S15P21A503-431] 블록 단위 재조직 감지를 도메인 공용으로 승격 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-431](https://ssafy.atlassian.net/browse/S15P21A503-431) — `[BE] 블록 단위 재조직 감지를 도메인 공용으로 승격` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-431-cross-domain-reorg-recovery` |
| **담당** | 이정태 (BE) · 우선순위 Medium |
| **선행 티켓** | [359](../../result/backend/S15P21A503-359-charge-failure-recovery.md) 충전 장애 복구 · [430](../../result/backend/S15P21A503-430-finalized-block-tag.md) `finalized` 전환 — **둘 다 `develop` 에 머지됨** |

**완료 기준 (티켓 본문 그대로)**

> 뒤집힌 블록 하나를 감지하면 그 블록의 모든 도메인 영향을 한 번에 집어낸다. 각 도메인이 자동 되돌림 또는 보류·경고 중 무엇을 하는지 명시적으로 정해져 있고, 잔액이 음수가 되는 경우에는 되돌리지 않는다.

**확정한 결정**

| # | 질문 | 결정 |
|---|---|---|
| D1 | 공용 코드의 위치 | **`be/src/reorg/` 신규 최상위** + 359 의 충전 처방도 그리로 이관 |
| D2 | 도메인별 처방 | **충전만 자동 처방(359 그대로), 나머지 전 도메인은 보류·경고** — §1-3 |
| D3 | 음수 잔액 규칙 | 359 의 가드를 그대로 두고 사유 접두사만 공용화 |
| D4 | 정산 보류 사유를 남길 칸 | **만들지 않는다.** 로그·경보만 (§3-5) |
| D5 | 스케줄러 주기 | `REORG_RECOVERY_POLL_MS` 신규 추가 (§3-7) |

> ⚠️ **D2 는 조사 후 축소된 결정이다.** 처음에는 베팅 확정·상금 수령까지 자동 되돌림으로 잡았다가, §1-3 의 확인 결과로 되돌렸다.

---

## 1. 왜 이 작업이 필요한가 — 그리고 왜 이 크기인가

### 1-1. 재조직은 블록 사건인데 감지가 한 도메인에만 있다

359 가 만든 감지부는 정확하다. 문제는 **적용 범위**다.

```text
블록 #1234 가 뒤집혔다
  ├─ Transfer(mint)   충전 3건   → 359 가 처리한다  ✅
  ├─ BetPlaced        베팅 5건   → 아무도 안 본다   ❌
  ├─ Withdrawn        인출 1건   → 아무도 안 본다   ❌
  ├─ Claimed          수령 2건   → 아무도 안 본다   ❌
  └─ EventSettled     정산 1건   → 아무도 안 본다   ❌
```

같은 블록이 뒤집혔는데 **네 도메인은 그런 일이 있었다는 사실조차 로그에 남지 않는다.**

### 1-2. 지금 위치로는 다른 도메인이 부를 수 없다

359 의 감지부는 [`modules/point-transactions/charge-recovery.service.ts`](../../../be/src/modules/point-transactions/charge-recovery.service.ts) 안에 `private` 로 있다. [`.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs) 가 두 방향을 막는다.

| 규칙 | 막는 것 |
|---|---|
| `no-cross-module-import` | `modules/bets` → `modules/point-transactions` |
| `modules-cannot-touch-indexer` | `modules/*` → `indexer/*` |

**위치를 옮기지 않으면 이 티켓은 성립하지 않는다.** 리팩터링 취향이 아니라 전제 조건이다.

### 1-3. 🔴 그런데 자동 되돌림은 필요 없다 — 이미 3중으로 막혀 있다

이 절이 이 티켓의 크기를 정한다.

| 방어층 | 하는 일 | 근거 |
|---|---|---|
| 인덱서 안전 헤드 | `safeHead = latest − CHAIN_CONFIRMATIONS`. **프로젝션 자체가 확인 수 아래에서만 일어난다** | [`indexer.service.ts:93`](../../../be/src/indexer/indexer.service.ts) |
| 358 확정 전환 | 충전 Hard 전환은 `FINAL` 판정에서만 | `mint-finality.service.ts` |
| 430 감시 하한 | `finalized` 아래는 **결정적으로** 뒤집히지 않는다 | `rpc-finality.adapter.ts` |

숫자를 맞춰 보면 이렇게 된다.

```text
chain_events 에 적재된 최신 블록 = latest − 64      (Amoy CHAIN_CONFIRMATIONS=64)
재조직 감시 하한                 = finalized        (430 기준 2~5초 = 몇 블록)

latest − 64  ≪  finalized   →  적재된 모든 블록이 이미 finalized
                            →  뒤집힐 수 있는 줄이 하나도 없다
```

즉 **현재 Amoy 설정에서 재조직이 프로젝션을 훼손하는 상황은 구조적으로 일어나지 않는다.** 64블록 마진이 실제 최종성(수초)을 이미 크게 넘어선다. 실제 노출이 남는 경우는 둘뿐이다.

1. 노드가 `finalized` 태그를 지원하지 않아 **폴백**(확률적 확인 수 규칙)을 탈 때 — 그때는 64블록도 뒤집힐 수 있다
2. `CHAIN_CONFIRMATIONS` 를 최종성보다 얕게 둘 때 — 로컬은 `0` 이지만 Hardhat 에는 경쟁 채굴자가 없어 재조직 자체가 없다

**그래서 도메인별 자동 되돌림은 "실행되지 않을 코드"다.** 루트 `CLAUDE.md` §2-2 가 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"* · *"예상에 근거한 것은 넣지 않는다"* 로 금지한 것이 정확히 이것이다.

그럼에도 **감지와 경보는 만든다.** 위 1번(폴백 노드)이 실재하고, 그때 지금은 네 도메인이 조용히 틀어진다. 경보는 판단 로직이 없어 틀릴 여지도 없다.

> 📌 위 *"적재된 모든 블록이 이미 finalized"* 는 감지기가 **지원 노드에서 빈 집합을 훑는다**는 뜻이기도 하다. 착수 시점에는 이것을 별도 티켓감으로 봤으나, **구현 중 폴백 노드 경로를 함께 따져 철회했다** — 폴백에서는 하한이 `latest − REORG_WATCH_BLOCKS(500)` 라 후보가 존재하고, 재조직이 일어날 수 있는 쪽에서만 감지기가 도는 일관된 동작이다. 근거와 *"`CHAIN_CONFIRMATIONS` 를 낮추면 안 되는 이유"* 는 결과 문서 §5-1 에 있다.

---

## 2. 지금 무엇이 있는가

### 2-1. 359 가 만들어 둔 것

| 멤버 | 하는 일 | 이 티켓에서 |
|---|---|---|
| `findReorgedBlocks()` | 감시 하한 위의 관측 블록을 `DISTINCT` 로 접고 블록마다 `FinalityPort.check()` 1회. **처방을 모르는 순수 감지** | **그대로 이관** |
| `resolveReorged()` | 감지 결과로 충전 줄을 조인해 처방 분기 | 이관 + `eventName` 분기 추가 |
| `relinkPending()` | 미확정 충전의 좌표 재연결 / 비우기 | **그대로 이관** |
| `revertConfirmed()` | 확정 충전 되돌림 + 음수 가드 | **그대로 이관** |
| `warnIfOverReserved()` · `UnrecoverableReorg` | 되돌림 보조 | 그대로 이관 |

**충전 처방의 동작은 한 줄도 바꾸지 않는다.** 위치만 옮긴다.

### 2-2. `chain_events` 가 유일한 공통 조인 축이다

도메인 테이블이 블록 좌표를 들고 있는지 확인한 결과가 갈린다.

| 도메인 | 블록 좌표 | 블록 번호로 직접 조인 |
|---|---|---|
| 충전 · 인출 `point_transactions` | `chainId`·`txHash`·`logIndex`·`blockNumber` | 가능 |
| 베팅 확정 `bets` | 같음 (`CONFIRMED` 시 인덱서가 채운다) | 가능 |
| 상금 수령 `bets` | `claimedAt`·`claimTxHash` 뿐 — **블록 번호가 없다** | **불가능** |
| 정산 `betting_events` | 좌표는 있으나 **`EventCreated` 것**이다 | **불가능** |

도메인 테이블만 훑으면 수령·정산은 영영 못 집는다. **뒤집힌 블록의 `chain_events` 줄이 그 블록이 주장했던 온체인 사실의 완전한 목록**이므로, 거기서 `eventName` 으로 갈라 내려가는 것이 유일하게 빠짐없는 방법이고 완료 기준의 *"한 번에 집어낸다"* 를 만족시키는 방법이다.

### 2-3. 사유를 남길 칸이 있는 테이블 / 없는 테이블

| 테이블 | 사유 칸 |
|---|---|
| `point_transactions.failReason` | ✅ `VarChar(255)` |
| `bets.failReason` | ✅ `VarChar(255)` |
| `betting_events` | ❌ **없다** |
| `event_finalization_requests` | ❌ 없다. *"덮어쓰지 않으므로 `updatedAt` 이 없다"* 는 **추가 전용 요청 기록**이라 사후 상태를 적을 자리가 아니다 |
| `tx_batches.failReason` | 있지만 **운송 계층** 사유다. 정산은 `admin-tx` 경로라 배치를 타지 않는다 |

---

## 3. 무엇을 할 것인가

### 3-1. 파일 단위

```text
be/src/reorg/                          ← 신규
  reorg.module.ts                      DI 배선
  reorg.scheduler.ts                   주기 폴링 (charge-recovery.scheduler.ts 골격 그대로)
  reorg.service.ts                     감지 + eventName 분기
  reorg-reason.ts                      REORG_* 사유 접두사 정본 (공용)
  reorg.service.spec.ts                단위 테스트

be/src/modules/point-transactions/
  charge-recovery.service.ts           ← ② 재조직 절 제거 (약 250~280줄)
  charge-recovery.service.spec.ts      ← 재조직 케이스 이동
  charge-fail-reason.ts                ← REORG_* 2개를 reorg-reason.ts 재수출로 전환

be/src/common/config/env.schema.ts     ← REORG_RECOVERY_POLL_MS 추가
be/.env.example                        ← 같은 항목 주석
be/src/app.module.ts                   ← ReorgModule 등록
```

`src/reorg/` 는 `src/balance/` 와 같은 결의 횡단 관심사다. **아무 도메인 모듈도 이것을 import 하지 않는다** — 자체 스케줄러로 혼자 돈다. 그래서 `no-cross-module-import` 도 `modules-cannot-touch-indexer` 도 건드리지 않고, depcruise 규칙을 새로 만들 필요가 없다.

### 3-2. 감지 → 분기 구조

```text
runOnce()
  floor = FinalityPort.getReorgWatchFloor()      ← null 이면 이번 틱 건너뜀 (359 그대로)
  blocks = chain_events DISTINCT blockNumber > floor
  블록마다 FinalityPort.check() 1회
    REORGED 인 블록만
      └─ 그 블록의 chain_events 전 줄을 읽어 eventName 으로 분기
```

RPC 호출량은 359 와 같다 — 블록당 1회. 도메인이 늘어도 늘지 않는다.

### 3-3. 처방표 — 완료 기준의 *"명시적으로 정해져 있다"*

| `eventName` | 도메인 | 처방 |
|---|---|---|
| `Transfer` (mint) | 충전 | **359 그대로.** 미확정=좌표 재연결·비우기 / 확정=되돌림(음수면 보류) |
| `BetPlaced` · `BetRejected` | 베팅 | **보류·경고** + `bets.failReason` |
| `Withdrawn` | 인출 소각 | **보류·경고** + `point_transactions.failReason` |
| `Claimed` · `Refunded` | 상금 수령 | **보류·경고** + `bets.failReason` |
| `EventSettled` · `EventCancelled` | 정산 | **보류·경고** (사유 칸 없음 — 로그·경보만) |
| `EventCreated` | 이벤트 생성 | **보류·경고** (사유 칸 없음 — 로그·경보만) |

`Transfer` (burn) 은 별도 분기를 두지 않는다 — 인출 소각의 원장 반영은 `Withdrawn` 핸들러가 하고 [`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) 의 burn 갈래는 그 뒤를 따를 뿐이라, 두 곳에서 같은 줄을 집으면 경보가 두 번 뜬다.

**등록되지 않은 `eventName` 도 경보를 낸다.** 나중에 핸들러가 추가됐는데 여기 분기를 빠뜨리면 조용히 새는데, 기본 갈래를 두면 최소한 로그에는 남는다.

### 3-4. 왜 베팅·수령까지 자동으로 되돌리지 않는가

§1-3 이 근본 이유(실행되지 않을 코드)이고, 설령 만들었더라도 안전하지 않았다는 것을 확인해 둔다.

**베팅** — `CONFIRMED → QUEUED` 로 되돌리면 릴레이어의 기존 기계가 붙는다.

```text
recoverStuckBatches: 배치는 성공해도 SUBMITTED 에 머물러 계속 폴링된다
  재조직으로 영수증이 사라짐 → failBatchAndRestoreBets
    └─ batchId = null → 같은 서명·같은 논스가 새 트랜잭션으로 다시 나간다
```

[477 주석](../../../be/src/relayer/relayer.service.ts)이 그 재전송의 조건을 *"첫 전송이 체인에 닿지 않았음이 확실할 때"* 로 못 박았는데, 재조직은 그 조건을 만족하지 않는다(되돌려진 tx 는 멤풀로 돌아가 재채굴될 수 있다). 겹치면 원본 재채굴이 논스를 소비하고 재전송이 `NONCE_ALREADY_USED → BetRejected → releaseReservation` 을 타서 **확정된 베팅의 예약이 풀린다.**

**인출** — 되돌림은 잔액을 늘리는 방향이라 음수는 안 나지만, `COMPLETED` 는 오프체인 현금이 이미 나갔다는 뜻이다. **코드는 현금이 나갔는지 모른다.**

**수령** — `hardBalance` 를 줄이는 방향이라 359 와 같은 음수 위험이 있다. 가드를 또 만드는 대신 사람을 부른다.

### 3-5. 보류·경고가 실제로 하는 일

*"아무것도 안 한다"* 가 아니다.

1. `logger.error` 로 **블록 번호 · 블록 해시 · 이벤트 이름 · 영향받은 행 식별자**를 한 줄에 남긴다. 완료 기준의 *"한 번에 집어낸다"* 를 만족시키는 것이 이 로그다 — 블록 번호 하나로 전 도메인 영향을 되짚을 수 있다
2. `alerts` 카운터를 올려 스케줄러 집계 로그에 실린다
3. 사유 칸이 있는 테이블에는 `REORG_MANUAL_REVIEW:` 를 남긴다 (§2-3)

정산·이벤트 생성은 사유 칸이 없어 1·2 만 한다. 컬럼을 새로 파면 마이그레이션·롤백 SQL·358 선례의 자기검증까지 딸려 와 이 티켓의 범위가 스키마로 넓어지고, **정산 재조직은 그 줄 하나의 문제가 아니라 블록 전체가 뒤집힌 사건이라 운영이 봐야 하는 단위도 블록**이다.

### 3-6. 사유 접두사 공용화 (D3)

`reorg-reason.ts` 를 정본으로 만들고 셋을 둔다.

| 접두사 | 뜻 | 사람 개입 |
|---|---|---|
| `REORG_RESTORED:` | 되돌렸다. 재채굴되면 정상 재확정된다 | 불필요 |
| `REORG_UNRECOVERABLE:` | 되돌리면 잔액이 음수가 된다. 되돌리지 않았다 | 🔴 긴급 |
| `REORG_MANUAL_REVIEW:` | 자동 처방을 두지 않은 도메인이다 | 필요 |

`charge-fail-reason.ts` 의 앞 두 개는 **문자열 값을 바꾸지 않고** `reorg-reason.ts` 를 재수출하게 바꾼다 — 이미 DB 에 쌓인 줄과 운영 질의가 그대로 살아 있어야 한다. `MANUAL_ACTION_REQUIRED` 에 `REORG_MANUAL_REVIEW` 를 추가한다(그 파일의 spec 이 *"어느 분류에도 안 넣으면 실패"* 를 이미 강제한다).

### 3-7. `REORG_RECOVERY_POLL_MS` 신규 (D5)

이 티켓 뒤에도 **충전 복구 루프는 그대로 살아 있고**(① 판별 · ③ 대사) 공용 재조직 루프가 따로 돈다. 두 루프가 `CHARGE_RECOVERY_POLL_MS` 하나를 읽으면 한쪽 주기를 조정할 때 다른 쪽이 함께 움직인다. `CHARGE_RECOVERY_POLL_MS` · `WITHDRAW_RECOVERY_POLL_MS` 선례를 따라 기본값 `60000` · `min(1000)` 으로 추가한다.

### 3-8. 359 에서 덜어내는 것

`ChargeRecoveryResult` 에서 `reorgedBlocks` · `reorgHandled` 두 칸이 빠지고 `charge-recovery.scheduler.ts` 의 집계 로그가 그만큼 짧아진다. 충전 복구는 **① 낙오 줄 판별과 ③ 대사만** 남는다. `FINALITY_PORT` 주입도 함께 빠진다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 공용 감지가 359 와 같은 블록을 집는다 | `reorg.service.spec.ts` — 359 spec 의 재조직 케이스를 옮겨 와 그대로 통과시킨다 |
| 2 | 한 블록에서 여러 도메인을 한 번에 집는다 | 같은 `blockNumber` 에 `Transfer`·`BetPlaced`·`Claimed`·`EventSettled` 를 심고 `check()` 가 **1회만** 불리는지, 네 도메인이 모두 분기되는지 |
| 3 | **충전 동작 무변경** | 이관한 케이스(재연결 · 좌표 비움 · 되돌림 · 음수 가드)가 359 와 같은 기대값으로 통과한다 |
| 4 | 보류 도메인이 잔액을 안 건드린다 | 베팅·인출·수령·정산 케이스에서 `users` 네 칸과 `bets.status`·`batchId` 가 전부 불변 |
| 5 | 사유가 남는다 | `bets.failReason` · `point_transactions.failReason` 에 `REORG_MANUAL_REVIEW:` 접두사 |
| 6 | 미등록 `eventName` 도 샌 것으로 처리 | 기본 갈래가 경보를 낸다 |
| 7 | 판정 불가(`UNKNOWN`)에 아무것도 안 한다 | 359 규칙 유지 — `REORGED` 가 아닌 판정은 목록에 안 들어간다 |
| 8 | 359 회귀 | `charge-recovery.service.spec.ts` 의 남은 케이스 전부 통과 |
| 9 | 모듈 경계 | `pnpm depcruise` |
| 10 | 정적 검사 | `pnpm lint` · `pnpm typecheck` **MR 직전 각 1회** |

`pnpm test` 는 충전 처방을 옮기므로 실행 대상이다.

---

## 5. 하지 않을 것

- **베팅·수령·인출·정산의 자동 되돌림.** §1-3(실행되지 않을 코드) · §3-4(설령 만들어도 안전하지 않다).
- ~~**`CHAIN_CONFIRMATIONS` 조정.**~~ → **범위에 넣었다.** 리뷰에서 *"64블록(약 64초) 인덱싱은 너무 느리다"* 는 지적을 받았고 타당해서 `.env.example` 의 Amoy 권장값을 **64 → 5** 로 내렸다. 430 이 확정 판정을 `finalized` 태그로 옮긴 뒤 이 값의 남은 역할은 인덱서 `safeHead` 하나뿐이라 64 일 이유가 없다. 전제 조건(태그 미지원 노드면 되돌린다)과 새로 생기는 노출은 결과 문서 §3-6 에 적었다.
- **스키마 변경.** 마이그레이션을 만들지 않는다. `betting_events` 에 사유 칸을 새로 파지 않는다.
- **충전 처방의 동작 변경.** 위치만 옮긴다.
- **후속 베팅·인출을 자동으로 죽이는 것.** 정책 §5-1 ⑤ 가 *"자동으로 죽이지 않는다"* 로 이미 닫았다. 359 의 `warnIfOverReserved` 를 그대로 쓴다.
- **`FinalityPort` · 어댑터 수정.** 430 이 끝낸 영역이다.
- **재조직 시나리오의 e2e·통합 테스트.** [363](https://ssafy.atlassian.net/browse/S15P21A503-363) 이 교차 검증을 맡는다.
- **다른 파트(FE·AI·컨트랙트) 파일.**

---

## 6. 커밋 계획 (예정)

| # | 메시지 | 범위 |
|---|---|---|
| 1 | `refactor: [S15P21A503-431] 블록 단위 재조직 감지를 src/reorg 로 승격` | 이관 + 359 정리. **동작 변화 없음** |
| 2 | `feat: [S15P21A503-431] 재조직 블록의 전 도메인 영향 감지 및 경보` | `eventName` 분기 + 사유 접두사 공용화 + 환경변수 |
| 3 | `docs: [S15P21A503-431] 재조직 도메인 공용 승격 결과 문서` | 결과 문서 |

순수 이관과 기능 추가를 나눠야 리뷰어가 *"359 동작이 그대로인가"* 를 1번 커밋만 보고 판단할 수 있다.

---

## 7. 남은 위험

- **이관 리팩터링이 이 티켓의 유일한 실질 위험이다.** 359 는 머지되어 돌고 있는 코드이고, 약 250~280줄을 떼어낸다. 커밋 1번을 순수 이동으로 유지하고 spec 을 함께 옮겨 회귀를 잡는다.
- **`charge-recovery.service.ts` 는 359 담당자(이정태)의 파일이다.** 진행 중인 작업이 있으면 충돌한다.
- **경보가 실제로 울리는지는 이 티켓에서 검증할 수 없다.** §1-3 대로 현재 설정에서는 재조직이 감지되지 않는다. 단위 테스트로만 확인하고, 실체 검증은 363 에 넘긴다.
