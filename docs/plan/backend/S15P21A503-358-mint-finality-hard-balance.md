# [S15P21A503-358] 민팅 확정 시 Hard Balance 전환 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-358](https://ssafy.atlassian.net/browse/S15P21A503-358) — `[BE] 민팅 확정 시 Hard Balance 전환 구현` |
| **브랜치** | `feature/S15P21A503-358-mint-finality-hard-balance` |
| **담당** | 이예준 (BE) · SP 3 |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **정책 정본** | [`docs/result/backend/S15P21A503-354-soft-hard-balance-policy.md`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) — 이 티켓이 읽어야 할 절은 **§3-2 · §4 · §7-3** |

### 티켓의 완료 기준

1. 민팅 성공·지갑·금액·블록의 **체인 최종 확정**을 확인한 민팅을 충전별 원장에 연결한다
2. **Soft 감소 · Hard 증가 · 해당 Soft 예약의 Hard 예약 전환**을 원자적으로 수행한다
3. 총 지급액을 다시 증가시키지 않는다 (정책 I6)
4. 동일 금액의 복수 충전 · 중복 · 역순 이벤트 · 재처리에도 **예약과 잔액이 일치**한다
5. **Hard 가 확보된 대기 베팅만** 전송 가능 상태로 전환한다
6. 로컬에서 **확정 대기 · 확정 · 확정 조회 실패 · 재조직**을 모사해 검증하면 완료다
7. 최종 확정 확인 불가 시 Hard 전환을 **보류**하며 일정 블록 수로 임의 대체하지 않는다

> ⛔ **2 · 4 · 5 는 355 가 병합되지 않으면 이 티켓만으로 채울 수 없다.** 근거와 선택지는 [§3](#3-가장-큰-제약--355-가-develop-에-없다)과 [Q1](#q1-355-미병합-상태에서-어떻게-진행할까--가장-중요)에 있다. **이 계획서의 승인 대상 1순위가 그 결정이다.**

---

## 1. 왜 이 작업이 필요한가

### 지금은 "로그를 봤다" 를 "확정됐다" 로 취급한다

[`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) 의 `confirmMint` 은 `Transfer` 로그를 읽은 **그 자리에서** 충전 줄을 `COMPLETED` 로 바꾸고 잔액을 올린다. 그 블록이 재조직으로 사라져도 되돌리는 경로가 없다.

로컬 Hardhat 에는 재조직이 없어서 지금까지 문제가 되지 않았다. 그러나 Soft/Hard 모델에서 **Hard 는 "체인에 실제로 있는 토큰" 을 뜻하고 인출의 유일한 근거**가 된다(정책 §0). 뒤집힐 수 있는 블록을 근거로 Hard 를 올리면, 사용자가 체인에 없는 토큰의 인출을 요청하고 **온체인에서 거절된다.**

### 그래서 확정 판정이 Soft→Hard 전환의 **유일한 조건**이어야 한다

정책 §4-2 가 판정을 네 값으로 못 박았다 — `FINAL` · `PENDING` · `REORGED` · `UNKNOWN`. 그중 `UNKNOWN`(조회 실패)에서 전환하지 않는 것이 티켓 완료 기준 7이다. **조회 실패는 "확정됐다" 가 아니라 "모른다" 다.**

### 이 티켓이 다른 티켓에 주는 것

| 받는 쪽 | 무엇을 |
|---|---|
| 359 (이정태) | 확정 실패·재조직으로 판정된 줄. 회수·환불 표시는 359 가 한다 |
| 360 (이예준, 다음 내 티켓) | `rebalanceReservations` 가 실제로 호출되는 지점. 대기 베팅이 전송 가능해지는 시점의 정본 |

---

## 2. 현재 상태 — 코드로 확인한 것

### 2-1. 있는 것

| 있는 것 | 위치 | 이 티켓에서의 의미 |
|---|---|---|
| 민팅 확정 핸들러 | [`transfer.ts`](../../../be/src/indexer/handlers/transfer.ts) `confirmMint` | **고칠 대상.** FIFO 금액 매칭 + 즉시 확정 + `pointBalance += value` |
| `CHAIN_CONFIRMATIONS` (기본 5) | [`env.schema.ts`](../../../be/src/common/config/env.schema.ts) | 확정 판정의 확인 수. 새로 만들 필요 없다 |
| 인덱서의 안전 블록 마진 | [`indexer.service.ts`](../../../be/src/indexer/indexer.service.ts) `safeHead = latest - confirmations` | **중요** — 확인 수 조건은 판정 시점에 이미 충족돼 있다. [§4-4](#4-4-그래서-이-티켓이-실제로-더하는-것) 참조 |
| `ChainEvent.blockHash` | [`schema.prisma`](../../../be/prisma/schema.prisma) `model ChainEvent`, `@@unique([chainId, txHash, logIndex])` | **재조직 판정 기준선.** 충전 줄이 가진 좌표로 그대로 조인된다 |
| `recordSentTx` | [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) | `PAID` 줄에 `chainId` + `txHash` 를 이미 기록한다 → **§7-3 의 txHash 매칭 재료가 develop 에 이미 있다. 357 을 기다릴 필요가 없다** |
| `point_transactions` 온체인 좌표 4칸 | `chainId` · `txHash` · `logIndex` · `blockNumber` | 좌표 유니크가 멱등성 자물쇠 |
| 복구 스케줄러 관용구 | [`charge-recovery.scheduler.ts`](../../../be/src/modules/point-transactions/charge-recovery.scheduler.ts) | 새 스케줄러가 그대로 따를 형태 (`isRunning` 중복 진입 차단 · 부팅 1회 실행 · 예외 삼킴) |
| Mock 체인 어댑터 | [`mock-chain.adapter.ts`](../../../be/src/clients/chain/adapters/mock-chain.adapter.ts) | 높이 전진(`advanceBlocks`) · 이벤트 주입(`emit`) 이 있다. **블록 해시 조회는 없다** |
| 민팅 확정 통합 스펙 | [`be/test/mint-confirm.integration-spec.ts`](../../../be/test/mint-confirm.integration-spec.ts) (397줄) | *"인덱서 틱 → 즉시 `COMPLETED` + 잔액 증가"* 를 단정한다 → **이 티켓이 고쳐야 한다** |

### 2-2. 없는 것

| 없는 것 | 확인 방법 | 결과 |
|---|---|---|
| `FinalityPort` · 확정 판정 | `grep -rn "FinalityPort" be/src` | **0건** |
| Soft/Hard 네 칸 · `softGranted` | `grep -rn "softBalance\|hardBalance\|softReserved\|hardReserved\|softGranted" be/src be/prisma` | **0건** — 355 미병합 |
| `confirmToHard` · `rebalanceReservations` | `grep -rn "confirmToHard\|rebalanceReservations" be/src` | **0건** — 355 미병합 |
| `point_transactions.blockHash` | `model PointTransaction` | 컬럼 없음 (355 가 추가할 예정, 정책 §1-1) |
| 355 브랜치 | `git branch -a` | **원격에 없다.** 이정태가 아직 push 하지 않았다 |

### 2-3. 잔액을 건드리는 지점 (전수 검색)

`grep -rn "pointBalance" be/src --include=*.ts` 에서 생성물·스펙을 뺀 결과가 정책 §2-2 의 표와 일치한다. 이 티켓이 건드리는 것은 **`transfer.ts` 의 증액 한 줄뿐**이고, 나머지는 360 · 361 이 가져간다.

---

## 3. 가장 큰 제약 — 355 가 develop 에 없다

티켓 완료 기준 2 · 4 · 5 는 전부 355 의 산출물을 부른다.

| 필요한 것 | 소유자 | 상태 |
|---|---|---|
| `users.softBalance` · `hardBalance` · `softReserved` · `hardReserved` | 이정태 (355) | 진행 중, 미병합 |
| `point_transactions.softGranted` | 이정태 (355) | 진행 중, 미병합 |
| `confirmToHard(tx, userId, chargeId, amount)` | 이정태 (355) | 진행 중, 미병합 |
| `rebalanceReservations(tx, userId)` | 이정태 (355) | 진행 중, 미병합 |
| `bets.reservedSoft` · `reservedHard` | 이정태 (355) | 진행 중, 미병합 |
| 릴레이어 대기열의 `reservedSoft = 0` 조건 | 이예준 (**360**) | 해야 할 일 |

**완료 기준 5("Hard 가 확보된 대기 베팅만 전송 가능")는 355 와 360 이 둘 다 들어와야 성립한다.** `reservedSoft` 컬럼이 없으면 "대기 베팅" 이라는 집합 자체가 표현되지 않고, 릴레이어 조회 조건은 360 의 소유다.

**반면 완료 기준 1 · 3 · 6 · 7 은 지금 그대로 구현할 수 있다.** 확정 판정, 충전 줄 연결, 총액 불변, 로컬 4종 모사는 모두 355 와 무관하다.

→ 그래서 [Q1](#q1-355-미병합-상태에서-어떻게-진행할까--가장-중요)이 이 계획서의 핵심 결정이다.

---

## 4. 무엇을 할 것인가

### 4-1. 구조 — 판정을 **핸들러 밖으로** 낸다

```text
① 인덱서 틱 (기존)                    ② 확정 판정 틱 (신규)

   Transfer 로그                         PAID + 좌표 기록된 충전 줄 스캔
      │                                     │
      ▼                                     ▼
   transfer.ts                           chain_events 조인 → blockNumber · blockHash
   · txHash 로 충전 줄 매칭                  │
     (없으면 기존 FIFO 폴백)                 ▼
   · 좌표 · blockNumber 기록              FinalityPort.check(chainId, blockNumber, blockHash)
   · status 는 PAID 유지                     │
   · 잔액 건드리지 않음                      ├─ FINAL   → 한 트랜잭션: COMPLETED + Soft→Hard 전환
                                            ├─ PENDING → 아무것도 안 한다 (다음 틱)
                                            ├─ UNKNOWN → 아무것도 안 한다 (다음 틱)
                                            └─ REORGED → 경고만 남긴다 (회수는 359)
```

**왜 두 단계로 쪼개는가 — 근거 두 개.**

1. 🔴 [`handler.type.ts`](../../../be/src/indexer/handlers/handler.type.ts) 의 불변식 1: *"트랜잭션 클라이언트와 이벤트 객체만 입력받는 순수 DB 프로젝션 함수여야 합니다 (**외부 네트워크 호출 금지**)"*. 확정 판정은 RPC 조회다.
2. 🔴 인덱서는 **한 틱의 모든 이벤트를 하나의 DB 트랜잭션**에서 처리한다(`$transaction`, timeout 60s). 핸들러 안에서 RPC 를 부르면 그 트랜잭션이 네트워크 왕복 동안 열린 채로 있고, 이벤트가 많을수록 곱해진다.

**그리고 이것 없이는 "보류" 가 성립하지 않는다.** 인덱서는 같은 이벤트를 두 번 주지 않는다 — `insertIfAbsent` 가 `skipDuplicates` 로 걸러내고 커서는 이미 전진했다. 핸들러 안에서 `PENDING` 이라 아무것도 하지 않으면 **그 충전은 영원히 다시 검사되지 않는다.** 정책 §4-2 의 *"다음 틱에 다시 본다"* 를 만족하려면 재검사 대상이 **충전 줄의 상태로 남아 있어야** 하고, 그것이 `PAID` + 좌표 기록 상태다.

### 4-2. 파일 목록

| # | 파일 | 신규/수정 | 내용 |
|---|---|---|---|
| 1 | `be/src/clients/chain/finality.port.ts` | 신규 | `Finality` 유니온 · `FinalityPort.check()` · `FINALITY_PORT` 토큰. **정책 §4-2 의 시그니처 그대로** |
| 2 | `be/src/clients/chain/finality.decision.ts` | 신규 | 순수 판정 함수 — 확인 수 + 해시 비교 → `FINAL`/`PENDING`/`REORGED` |
| 3 | `be/src/clients/chain/adapters/rpc-finality.adapter.ts` | 신규 | `getBlockNumber()` + `getBlock(n).hash` → 2번에 넘긴다. 조회 실패는 `UNKNOWN` |
| 4 | `be/src/clients/chain/adapters/mock-finality.adapter.ts` | 신규 | 테스트가 판정을 심는다(`setVerdict`). **기본값 `FINAL`** — 근거는 [§4-5](#4-5-mock-어댑터의-기본-판정값은-final-이다) |
| 5 | `be/src/clients/chain/finality.module.ts` | 신규 | `CHAIN_ADAPTER` 로 3/4 중 하나를 바인딩 |
| 6 | `be/src/indexer/mint-finality.service.ts` | 신규 | 스캔 → 판정 → 전환. 이 티켓의 본체 |
| 7 | `be/src/indexer/mint-finality.scheduler.ts` | 신규 | `charge-recovery.scheduler.ts` 와 같은 형태의 폴링 |
| 8 | `be/src/indexer/indexer.module.ts` | 수정 | 6·7 등록 + `FinalityModule` import |
| 9 | `be/src/indexer/handlers/transfer.ts` | 수정 | txHash 우선 매칭 · 좌표 기록까지만 · **확정과 증액을 뺀다** |
| 10 | `be/src/common/config/env.schema.ts` | 수정 | `MINT_FINALITY_POLL_MS` 하나만 추가 (기본 3000) |
| 11 | `be/src/indexer/handlers/transfer.spec.ts` | 수정 | 바뀐 분기 반영 (증액하지 않음 · txHash 매칭) |
| 12 | `be/src/indexer/mint-finality.service.spec.ts` | 신규 | 판정 4종별 동작 |
| 13 | `be/src/clients/chain/finality.decision.spec.ts` | 신규 | 판정 규칙 단위 테스트 |
| 14 | `be/test/mint-confirm.integration-spec.ts` | 수정 | 확정 판정 단계를 넣고 기존 단정을 그 뒤로 옮긴다 |
| 15 | `.env.example` 등 env 예시 | 수정 | 10번 변수 추가 (실재하는 파일만) |

**건드리지 않는 파일**: `be/prisma/**` · `clients/chain/chain.port.ts` · `point-transactions.service.ts` · `point-transactions.module.ts` · `bets/**` · `relayer/**`. 정책 §7-4 가 이정태 소유로 지정했거나 상호 조율 대상인 파일이 여기 다 들어 있다. **새 포트를 `chain.port.ts` 에 메서드로 얹지 않고 별도 파일로 만드는 이유가 그것이다.**

### 4-3. `transfer.ts` 가 어떻게 바뀌나

| | 지금 | 바뀐 뒤 |
|---|---|---|
| 충전 줄 매칭 | `(userId, CHARGE, PAID, amount)` FIFO | **`txHash` 우선**, 없으면 기존 FIFO 폴백 (정책 §7-3) |
| 상태 | `COMPLETED` | `PAID` 유지 |
| 좌표 | 기록 | 기록 (동일) + `blockNumber` |
| 잔액 | `pointBalance += value` | **하지 않는다** |
| 멱등성 | 좌표 유니크 | 좌표 유니크 (동일) |

**`txHash` 우선 매칭이 완료 기준 4 의 "동일 금액 복수 충전" 을 해결한다.** FIFO 는 같은 금액 두 건이 떠 있으면 어느 줄인지 못 가린다. 폴백을 남기는 것은 정책 §7-3 이 명시한 요구다 — `recordSentTx` 가 해시 기록에 실패한 줄과 이관 이전 줄에는 `txHash` 가 없다.

### 4-4. 그래서 이 티켓이 실제로 더하는 것

정직하게 적어 둔다. 인덱서가 이미 `safeHead = latest − CHAIN_CONFIRMATIONS` 를 지키므로, **판정 시점에 확인 수 조건은 대개 이미 충족돼 있다** — 판정은 인덱싱보다 나중이고 `latest` 는 그사이 더 오르기 때문이다. 예외는 재조직으로 `latest` 가 내려가는 경우다. 로컬에서 실제로 값이 갈리는 것은 나머지 셋이다.

| 판정 | 로컬에서 언제 나오나 | 이 티켓이 더하는 것 |
|---|---|---|
| `FINAL` | 평시 | (지금과 결과가 같다) |
| `REORGED` | `evm_snapshot`/`evm_revert` 모사 · Amoy 실체인 | **재조직 감지 — 지금은 없다** |
| `UNKNOWN` | RPC 조회 실패 | **보류 — 지금은 없다** |
| `PENDING` | 확정 기준이 인덱서 마진보다 클 때 (Amoy 전환 이후) | 재검사 경로 |

**확인 수 조건을 판정에서 빼지 않는다.** 정책 §4-2 가 두 조건을 모두 요구하고, Amoy 로 넘어가면 인덱서 마진과 확정 기준이 갈라질 수 있다. 비용은 `latest` 조회 한 번이다.

### 4-5. mock 어댑터의 기본 판정값은 `FINAL` 이다

mock 체인에는 재조직이 없다. 기본을 `PENDING` 으로 두면 로컬 개발과 기존 e2e 에서 **충전이 영원히 확정되지 않는다.** [`mock-chain.adapter.ts`](../../../be/src/clients/chain/adapters/mock-chain.adapter.ts) 의 `isNonceUsed` 가 *"실제 체인이 없으므로 소각이 일어났을 수 없다"* 를 근거로 기본 `false` 를 고른 것과 같은 판단이다.

**판정 규칙을 mock 이 재현하지 않는다.** 테스트가 돌려줄 값을 그대로 심는다(`setPreviewOdds` 와 같은 방식). 같은 파일이 *"목이 자기 산식을 가지면 컨트랙트가 바뀌어도 목 위의 테스트는 계속 통과한다"* 고 경고한다. 규칙은 `finality.decision.ts` 한 곳에만 둔다.

### 4-6. Soft→Hard 전환 — 355 병합 여부에 달렸다

`FINAL` 판정 후 한 트랜잭션에서:

```text
① point_transactions: status = COMPLETED  (좌표는 이미 기록돼 있다)
② 잔액 전환:
   355 병합 후 → confirmToHard(tx, userId, chargeId, amount)
                 = soft −= softGranted · hard += amount · softGranted = 0 · rebalance
   355 미병합   → pointBalance += amount   (현재 동작을 그 자리로 옮긴 것)
```

②의 한 줄이 [Q1](#q1-355-미병합-상태에서-어떻게-진행할까--가장-중요)의 대상이다. **그 외 모든 코드는 두 경우에 동일하다.**

---

## 5. 함정과 대응

| # | 함정 | 근거 | 대응 |
|---|---|---|---|
| 1 | 🔴 **같은 이벤트는 두 번 오지 않는다.** 핸들러에서 보류하면 영구 미확정 | `insertIfAbsent` 의 `skipDuplicates` + 커서 전진 (`indexer.service.ts`) | 재검사 대상을 **충전 줄 상태**(`PAID` + 좌표)로 남긴다. 스케줄러가 그것을 집는다 |
| 2 | 🔴 **`PAID` 로 남긴 줄을 재민팅 복구가 다시 민팅하지 않는가** | `recoverUnsentCharges` 후보 조건은 `PAID` + **`txHash: null`** ([`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts)) | 내 대상은 `txHash` 가 **있는** 줄이라 배타적이다. **이 배타성이 이중 민팅을 막는 유일한 근거이므로 회귀 테스트로 못 박는다** |
| 3 | 핸들러에서 RPC 를 부르면 인덱서 트랜잭션이 네트워크를 물고 열려 있다 | `handler.type.ts` 불변식 1 · `$transaction({timeout: 60s})` | 판정을 스케줄러로 분리 (§4-1) |
| 4 | 확정이 **인덱서 틱 + 판정 틱** 두 번을 기다리게 된다 | 신규 구조 | `MINT_FINALITY_POLL_MS` 기본 3000 (복구 스케줄러의 60000 이 아니다). **감수 사항** — 충전 API 응답 시간은 변하지 않는다(정책 §8-5) |
| 5 | 기존 통합 스펙이 *"틱 한 번 → `COMPLETED`"* 를 단정한다 | `mint-confirm.integration-spec.ts` 의 `정상 확정` 블록 | 그 스펙에 판정 단계를 넣는다. **단정을 지우지 않고 뒤로 옮긴다** |
| 6 | 재조직인데 이미 `COMPLETED` 인 줄 | 정책 §5-1 ⑤ | **이 티켓은 되돌리지 않는다.** 경고만 남기고 359 가 회수·복원한다. 범위 경계를 결과 문서에 적는다 |
| 7 | 판정 스케줄러 틱이 겹쳐 같은 줄을 두 번 전환 | 폴링 주기보다 RPC 가 느릴 수 있다 | `isRunning` 중복 진입 차단 + 전환은 `status = PAID` 조건부 `updateMany` 로 판정한다 (기존 관용구, 정책 §1-4) |
| 8 | `blockHash` 컬럼이 `point_transactions` 에 없다 | `model PointTransaction` | `chain_events` 를 좌표로 조인한다. **정책 §1-1 과 다른 구현이므로 [Q2](#q2-재조직-판정-기준선을-어디서-읽을까) 대상** |
| 9 | `logIndex` 가 NULL 인 줄(`recordSentTx` 가 쓴 상태)과 좌표 유니크 | `recordSentTx` 는 `chainId` + `txHash` 만 쓴다. PostgreSQL 은 NULL 을 서로 다른 값으로 본다 | 핸들러가 `logIndex` 를 채운 뒤부터 좌표 유니크가 자물쇠로 작동한다. 판정 스캔 조건에 `logIndex` 가 채워진 줄만 넣어 **아직 로그를 못 본 줄을 집지 않는다** |
| 10 | 역순 이벤트 (소각이 민팅보다 먼저) | 기존 스펙의 `결합할 수 없는 상황` 블록 | 소각은 `Withdrawn` 이 처리하므로 이 핸들러가 관여하지 않는다. 기존 성질 유지 확인만 한다 |
| 11 | `replay` CLI 가 판정 없이 확정을 되살릴 수 있다 | `replay.service.ts` 가 저장된 `ChainEvent` 로 핸들러를 다시 흘린다 | 핸들러가 더는 확정하지 않으므로 **replay 는 좌표만 다시 쓴다.** 확정은 판정 스케줄러만 한다 — 오히려 안전해진다. 기존 replay 스펙으로 확인 |

---

## 6. 검증

`단계 → 확인 방법` 으로 적는다. 6~9 가 티켓 완료 기준 6(로컬 4종 모사)이다.

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 판정 규칙 | `finality.decision.spec.ts` — 확인 수 미달 → `PENDING` / 해시 불일치 → `REORGED` / 둘 다 충족 → `FINAL` |
| 2 | 조회 실패 | `rpc-finality.adapter` 가 예외를 삼켜 `UNKNOWN` 을 돌려주는지 (단위) |
| 3 | 핸들러가 확정하지 않는다 | `transfer.spec.ts` — `user.update` 가 **호출되지 않음**, 충전 줄 상태가 `PAID` 로 남음 |
| 4 | txHash 우선 매칭 | `transfer.spec.ts` — 같은 금액 두 줄 중 `txHash` 가 일치하는 줄만 잡힌다 |
| 5 | FIFO 폴백 | `transfer.spec.ts` — `txHash` 없는 줄만 있으면 기존 동작 |
| 6 | **확정** | `mint-confirm.integration-spec.ts` — 판정 `FINAL` → `COMPLETED` + 잔액 증가. 총액이 두 번 늘지 않는다 (완료 기준 3) |
| 7 | **확정 대기** | 판정 `PENDING` → 틱을 돌려도 `PAID` 유지 · 잔액 0. 그 뒤 `FINAL` 로 바꾸면 확정된다 |
| 8 | **확정 조회 실패** | 판정 `UNKNOWN` → 아무 변화 없음. **확인 수를 임의 값으로 대체하지 않는다** (완료 기준 7) |
| 9 | **재조직** | 판정 `REORGED` → 전환하지 않고 경고. 잔액 불변 |
| 10 | 재처리 멱등 | 판정 틱을 두 번·세 번 돌려도 잔액이 한 번만 늘어난다 |
| 11 | 동일 금액 복수 충전 | 두 건이 각각 자기 `txHash` 로 확정되고 총액이 맞는다 (완료 기준 4의 잔액 부분) |
| 12 | 재민팅 복구와의 배타성 | `charge-recovery.integration-spec.ts` — 좌표가 기록된 `PAID` 줄을 복구가 **집지 않는다** (함정 2) |
| 13 | replay | `replay.integration-spec.ts` — replay 가 잔액을 늘리지 않는다 (기존 단정 유지) |
| 14 | 모듈 경계 | `pnpm depcruise` — 핸들러·인덱서가 어댑터를 직접 import 하지 않는다 |
| 15 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번**. 변경 범위가 be 이므로 `pnpm test` 도 돌린다 |

> ⚠️ 6~13 은 DB 가 필요한 통합 스펙이라 `pnpm --filter be test:e2e` 경로다. 로컬 DB 기동이 안 되면 **돌리지 못한 검증으로 결과 문서에 적는다.** 통과했다고 쓰지 않는다.

---

## 7. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| `be/prisma/**` 스키마·마이그레이션 변경 | 355(이정태) 소유. 이 티켓은 스키마를 **한 줄도 바꾸지 않는다** |
| `confirmToHard` · `rebalanceReservations` **구현** | 355 소유. 나는 **부르는 쪽**이다 |
| 베팅 예약 생성·소비·반환 · 릴레이어 대기열 조건 | 360 (다음 내 티켓) |
| 인출 예약 | 361 |
| Soft 회수 · 환불 표시 · 확정 실패 원장 기록 | 359 (이정태) |
| 재조직으로 `COMPLETED` 를 **되돌리는** 것 | 정책 §5-1 ⑤ → 359 · 363. 이 티켓은 감지·경고까지 |
| Amoy RPC 최종 확정 조회 연동·실측 | 티켓 본문이 후속 체인 전환 작업으로 분리했다 |
| `chain.port.ts` 에 메서드 추가 | 상호 조율 대상 파일 (정책 §7-4). 새 포트를 별도 파일로 만든다 |
| `GET /me/balance` 엔드포인트 | 356 (이정태) |
| 확정 지연을 줄이는 최적화 (이벤트 기반 트리거 등) | 요청받지 않았다. 폴링으로 충분하다 |

---

## 8. 열린 질문 — **모두 확정됨 (2026-09-08)**

| 질문 | 결정 |
|---|---|
| Q1 355 미병합 처리 | **A — 2단계로 나눈다.** 1단계는 확정 판정 경로 전체 + 기존 `pointBalance` 증액을 판정 시점으로 이동. 355 병합 후 2단계에서 그 한 줄을 `confirmToHard` 로 교체하고 티켓 완료. **1단계 커밋만으로 티켓을 `완료` 로 옮기지 않는다** |
| Q2 재조직 판정 기준선 | **A — `chain_events` 조인.** 스키마를 건드리지 않는다. 정책 §1-1 의 `point_transactions.blockHash` 컬럼은 **355 에서 빼도 된다** — 이정태에게 알려야 하는 사항 |
| Q3 `confirmToHard` 시그니처 | **A — 2단계 착수 시 실물 확인.** 1단계는 이 함수를 부르지 않아 영향이 없다 |

### Q1. 355 미병합 상태에서 어떻게 진행할까 — **가장 중요**

355(이정태)는 `진행 중` 이고 **원격에 브랜치가 없다.** 그 위에서 작업할 대상이 없다.

| 안 | 내용 | 얻는 것 | 잃는 것 |
|---|---|---|---|
| **A (권고)** | **2단계로 나눈다.** 지금 확정 판정 경로 전체를 구현하고 잔액 전환은 **기존 `pointBalance` 증액을 그 자리로 옮긴다.** 355 병합 후 그 **한 줄을 `confirmToHard` 로 교체**하고 티켓을 완료한다 | develop 이 계속 동작한다. 확정 판정·재조직 감지·txHash 매칭이 지금 들어간다. 355 를 기다리는 시간에 360 을 준비할 수 있다 | 이 티켓에 커밋이 두 번 필요하다. 완료 기준 2·4·5 는 2단계에서 채워진다 |
| B | **355 병합까지 대기.** 티켓을 멈추고 이정태에게 일정을 확인한다 | 완료 기준을 한 번에 채운다. 커밋 이력이 단순하다 | 언제 끝나는지 내가 통제할 수 없다. 358·360·361 이 **모두** 355 의존이라 그동안 진행할 BE 작업이 없다 |
| C | 355 의 컬럼·함수를 내가 임시로 만들고 병합 때 지운다 | 지금 완료 기준을 다 채운다 | 🔴 정책 §7-4 의 소유권 위반 · `schema.prisma` 충돌 · 임시 코드 (CLAUDE.md §3 금지). **권하지 않는다** |

**A 를 권한다.** 이유는 A 의 1단계가 **그 자체로 의미 있는 변경**이라는 것이다 — 지금 코드는 재조직을 감지하지 못하고 조회 실패에도 확정해 버리는데, 1단계만으로 그 두 결함이 사라진다. 잔액을 올리는 문장 하나가 `pointBalance += amount` 에서 `confirmToHard(...)` 로 바뀌는 것이 2단계의 전부다.

⚠️ **A 를 고르면 티켓 상태는 2단계가 끝날 때까지 `진행 중` 으로 둔다.** 1단계 커밋만으로 `완료` 로 옮기지 않는다.

### Q2. 재조직 판정 기준선을 어디서 읽을까

정책 §1-1 은 `point_transactions.blockHash` 컬럼을 355 에 배정했다. 그런데 **`chain_events` 에 이미 `blockHash` 가 있고 `(chainId, txHash, logIndex)` 유니크라, 충전 줄의 좌표로 그대로 조인된다.**

| 안 | 내용 | 트레이드오프 |
|---|---|---|
| **A (권고)** | `chain_events` 조인 | 스키마 변경 0. 355 를 기다리지 않는다. 조인 한 번이 든다. **원본이 하나라 갈라질 수 없다** |
| B | 355 의 `point_transactions.blockHash` 를 쓴다 | 조인이 없다. 355 병합까지 못 만든다. 같은 값이 두 곳에 있어 어긋날 수 있다 |

**A 를 권하되, 정책 문서가 정본이므로 이정태와 합의가 필요하다.** 정책 문서 머리말이 *"후속 티켓이 이 문서와 다르게 구현해야 할 이유를 찾으면, 구현을 바꾸기 전에 이 문서를 고치고 두 담당자가 합의한다"* 고 못 박았다. A 로 가면 **355 에서 그 컬럼을 빼도 된다**는 뜻이므로 이정태에게 알려야 한다.

### Q3. `confirmToHard` 시그니처를 정책 §7-1 그대로 가정해도 되는가

Q1-A 의 2단계는 `confirmToHard(tx, userId, chargeId, amount)` 가 정책 §7-1 대로 나오는 것을 전제한다. 355 가 구현 중이라 시그니처가 달라질 수 있다.

- 지금 이정태에게 확인하고 진행할까
- 아니면 정책 문서를 신뢰하고 1단계를 진행한 뒤, 2단계 착수 시점에 실물을 보고 맞출까 (**권고** — 1단계는 이 함수를 부르지 않으므로 영향이 없다)

---

## 8-B. 2단계 착수 시점의 사실관계 (2026-09-09) — **범위가 바뀌었다**

355 가 병합되면서 상황이 계획과 달라졌다. **코드 변경은 이미 끝나 있고, 남은 것은 검증이다.**

| 계획했던 것 | 실제 |
|---|---|
| `complete()` 의 `pointBalance += amount` 를 `confirmToHard(...)` 로 교체 | **이정태가 355 병합 과정에서 이미 교체했다** (`4129625 fix: [S15P21A503-355] develop 병합과 민팅 최종 확정 원장 연결`). 조건부 상태 전이 가드는 그대로 유지됐다 |
| 355 의 `confirmToHard` 시그니처 확인 | 정책 §7-1 **그대로**다 — `(tx, userId, chargeId, amount)` |
| 완료 기준 5 의 선행(360 릴레이어 조건) | **355 가 함께 넣었다** — `relayer.service.ts` 에 `reservedSoft: 0`, `bets.service.ts` 에 `reserveForBet`, `withdrawals.service.ts` 에 `reserveForWithdraw` |

### 그래서 2단계에 남은 것은 하나다 — **확정 경로의 종단 검증**

355 의 [`balance-ledger.integration-spec.ts`](../../../be/test/balance-ledger.integration-spec.ts) 는 §8-1 시나리오를 **원장 함수를 직접 불러** 검증한다(`confirmToHard(tx, …)`). 그것으로 원장은 증명되지만, **358 이 소유한 경로는 증명되지 않는다.**

```text
증명된 것 (355)      confirmToHard(tx, …) 직접 호출 → 예약이 Hard 로 전환된다
증명 안 된 것 (358)  민팅 로그 → 인덱서 연결 → 확정 판정 → confirmToHard → 재배정
                     ↑ 이 사슬 어디가 끊겨도 지금은 깨지는 스펙이 없다
```

[`mint-confirm.integration-spec.ts`](../../../be/test/mint-confirm.integration-spec.ts) 에 예약 관련 단언이 **0건**이다. 즉 *"**확정 판정을 통과했을 때만** 대기 베팅이 전송 가능해진다"* 가 **티켓 완료 기준 5 인데 테스트로 묶여 있지 않다.** 누가 판정 게이트를 우회해도 아무 스펙도 실패하지 않는다.

### 할 일 — 파일 하나

`be/test/mint-confirm.integration-spec.ts` 에 다음을 더한다. **서비스 코드는 건드리지 않는다.**

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 선지급(Soft) → 베팅 접수 → 민팅 로그 연결까지만 | 베팅의 `reservedSoft > 0` 유지 · 잔액 이동 없음 · `PAID` 유지 |
| 2 | 확정 판정 `FINAL` 통과 | `reservedSoft = 0` · `reservedHard = amount` 로 전환 · `soft + hard` 총액 불변(I6) |
| 3 | 판정이 `PENDING` · `UNKNOWN` · `REORGED` | **전환되지 않는다** — Hard 미확보 베팅은 전송 대상이 아니다 (완료 기준 5의 *"~만"*) |
| 4 | 판정 틱 재실행 | 예약·잔액이 한 번만 움직인다 (완료 기준 4) |

**릴레이어를 이 스펙에 끌어들이지 않는다.** 대기열 조회 조건(`reservedSoft: 0`)은 360·릴레이어 스펙의 소유이고, 여기서 그 쿼리를 복제하면 조건이 바뀔 때 두 곳이 갈라진다. 정책 §1-3(b) 가 *"`reservedSoft > 0` 인 베팅은 릴레이어가 절대 집지 않는다"* 로 못 박았으므로 **`reservedSoft` 값 자체가 계약**이다.

### 하지 않을 것 (2단계)

| | 왜 |
|---|---|
| `confirmToHard` · `rebalanceReservations` 구현 손대기 | 355 소유. 이미 병합됐고 동작한다 |
| `bets.service.ts` · `relayer.service.ts` · `withdrawals.service.ts` | 355 가 이미 넣었다. 재구현하지 않는다 — 360·361 티켓의 남은 범위를 다시 정하는 것은 별도 판단이다 |
| 355 가 넣은 릴레이어 조건의 재검증 | 그쪽 스펙의 몫 |

---

## 8-A. 재검토에서 보강한 것 (구현 후)

계획서를 다시 검토해 아래를 추가했다. 결과 문서 §7 에 근거가 있다.

| # | 보강 | 왜 |
|---|---|---|
| 1 | 판정 후보 조회에 **`chainId = CHAIN_ID`** 조건 추가 | 다른 체인의 줄은 영원히 판정 불가라, 오래된 것부터 상한(20)만큼 집는 조회의 **선두를 영구히 막는다.** 그러면 이후 정상 충전이 하나도 확정되지 않는다. 회귀 스펙으로 못 박았다 |
| 2 | FIFO 폴백을 `txHash`·`chainId` 로 **좁히지 않는다**는 근거를 코드에 명시 | 좁히면 해시가 어긋난 민팅이 영구 미연결이 되어 체인에 있는 토큰이 원장에 반영되지 않는다 (정책 I7 위반) |
| 3 | §4-4 의 *"확인 수 조건은 항상 충족"* → *"대개 충족"* | 재조직으로 `latest` 가 내려갈 수 있다 |

---

## 9. 승인받아야 하는 것

1. **Q1 의 선택** (A / B / C) — 이것이 없으면 코드 작업을 시작할 수 없다
2. **Q2 의 선택** (A / B) — 이정태 합의가 필요한 사항인지 포함
3. §4-2 의 파일 목록과 §7 의 범위 경계
