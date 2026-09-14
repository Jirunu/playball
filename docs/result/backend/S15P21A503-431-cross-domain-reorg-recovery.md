# [S15P21A503-431] 블록 단위 재조직 감지를 도메인 공용으로 승격 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-431](https://ssafy.atlassian.net/browse/S15P21A503-431) — `[BE] 블록 단위 재조직 감지를 도메인 공용으로 승격` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-431-cross-domain-reorg-recovery` |
| **계획서** | [`docs/plan/backend/S15P21A503-431-cross-domain-reorg-recovery.md`](../../plan/backend/S15P21A503-431-cross-domain-reorg-recovery.md) |
| **선행 티켓** | [359](./S15P21A503-359-charge-failure-recovery.md) · [430](./S15P21A503-430-finalized-block-tag.md) — 둘 다 머지됨 |

**한 줄 결과**

재조직 감지를 `be/src/reorg/` 로 올려 **한 블록이 뒤집히면 여섯 종류의 온체인 사실을 한 번에 집어낸다.** 충전은 359 의 자동 처방을 동작 변경 없이 그대로 옮겼고, 나머지 도메인은 잔액을 한 칸도 건드리지 않고 경보와 `failReason` 표식만 남긴다.

---

## §0 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **재조직(reorg)** | 이미 채굴된 블록이 체인에서 빠지고 다른 블록이 그 높이를 차지하는 것. 그 블록에 들어 있던 트랜잭션은 **없던 일이 된다** (대개 멤풀로 돌아가 다시 채굴된다) |
| **`chain_events`** | 인덱서가 읽은 온체인 로그를 그대로 적재하는 원장 테이블. `(chainId, txHash, logIndex)` 가 유니크이고 `blockNumber`·`blockHash`·`eventName`·`args` 를 갖는다 |
| **프로젝션** | `chain_events` 한 줄을 도메인 테이블(`bets` · `point_transactions` · `betting_events`)에 반영한 결과 |
| **`finalized`** | 체인이 *"이 번호 이하는 절대 뒤집히지 않는다"* 고 보증하는 블록 번호. 430 이 이것을 감시 하한으로 쓰게 만들었다 |
| **감시 하한** | 재조직 여부를 다시 확인할 블록의 바닥. 이 번호 **위쪽만** 검사한다 |
| **safeHead** | 인덱서가 읽어도 된다고 보는 최신 블록. `latest − CHAIN_CONFIRMATIONS` |
| **Soft / Hard** | 선반영 잔액 / 온체인으로 확정된 잔액. 정책은 [354](./S15P21A503-354-soft-hard-balance-policy.md) |
| **보류·경고** | 자동으로 되돌리지 않고 로그·경보·`failReason` 만 남겨 사람에게 넘기는 것 |

---

## §1 왜 이 모양이 됐는가 — 범위가 착수 후 줄었다

계획 단계에서 도메인별 **자동 되돌림**까지 만들려다 조사 후 접었다. 결과 문서의 독자가 *"왜 경보만 있나"* 를 먼저 묻게 되므로 여기 먼저 적는다.

### 1-1. 재조직 피해는 이미 3중으로 막혀 있다

| 방어층 | 하는 일 |
|---|---|
| 인덱서 `safeHead = latest − CHAIN_CONFIRMATIONS` | **프로젝션 자체가 확인 수 아래에서만 일어난다** ([`indexer.service.ts`](../../../be/src/indexer/indexer.service.ts)) |
| 358 확정 전환 | 충전 Hard 전환은 `FINAL` 판정에서만 |
| 430 감시 하한 | `finalized` 아래는 **결정적으로** 뒤집히지 않는다 |

숫자를 맞춰 보면 이렇게 된다. **착수 시점 Amoy 설정은 `CHAIN_CONFIRMATIONS=64` 였다.**

```text
chain_events 에 적재된 최신 블록 = latest − 64      (착수 시점 Amoy 설정)
재조직 감시 하한                 = finalized        (430 기준 2~5초 = 몇 블록)

latest − 64  ≪  finalized   →  적재된 모든 블록이 이미 finalized
                            →  뒤집힐 수 있는 줄이 하나도 없다
```

즉 그 설정에서 재조직이 프로젝션을 훼손하는 상황은 구조적으로 일어나지 않았다. 노출은 노드가 `finalized` 태그를 못 줘 확률적 폴백을 탈 때만 남았다.

그 상태에서 도메인별 되돌림은 **실행되지 않을 코드**이고, 루트 `CLAUDE.md` §2-2 가 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"* 로 금지한 것이 정확히 그것이다.

> ⚠️ **이 티켓에서 그 설정을 `5` 로 내렸다** (§3-6). 그러면 `safeHead` 가 `finalized` 근처로 올라와 노출이 **가늘게 생긴다** — 그리고 그때 이 티켓의 감지기가 실제로 일한다. 그래도 자동 되돌림을 만들지 않은 판단은 유지한다: 노출 구간이 finality 지연 순간에 한정되고, 되돌림 쪽 위험(§1-3)이 그대로이기 때문이다.

### 1-2. 그래도 감지와 경보는 필요하다

폴백 경로가 실재하고, 지금은 그때 **충전 외 네 도메인이 조용히 틀어진다.** 경보는 판단 로직이 없어 틀릴 여지도 없다. 그래서 *"감지는 전 도메인, 처방은 충전만"* 이 됐다.

### 1-3. 만들었더라도 안전하지 않았다 — 베팅의 경우

`CONFIRMED → QUEUED` 로 되돌리면 릴레이어의 기존 기계가 붙는다.

```text
recoverStuckBatches: 배치는 성공해도 SUBMITTED 에 머물러 계속 폴링된다
  재조직으로 영수증이 사라짐 → failBatchAndRestoreBets
    └─ batchId = null → 같은 서명·같은 논스가 새 트랜잭션으로 다시 나간다
```

[477 주석](../../../be/src/relayer/relayer.service.ts)이 그 재전송의 조건을 *"첫 전송이 체인에 닿지 않았음이 확실할 때"* 로 못 박았는데, **재조직은 그 조건을 만족하지 않는다** — 되돌려진 tx 는 멤풀로 돌아가 재채굴될 수 있다. 겹치면 원본 재채굴이 논스를 소비하고 재전송이 `NONCE_ALREADY_USED → BetRejected → releaseReservation` 을 타서 **확정된 베팅의 예약이 풀린다.**

`test/reorg.integration-spec.ts` 의 *"베팅 확정이 뒤집혀도 상태·batchId·잔액이 전부 그대로다"* 가 이 회귀를 막는 자리다.

---

## §2 구조 — 무엇이 어디에 생겼는가

### 2-1. 파일

```text
be/src/reorg/                          ← 신규 (최상위 횡단 관심사)
  reorg-reason.ts                      REORG_* 사유 접두사 정본
  reorg-reason.spec.ts                 분류 누락 가드 + 359 값 보존 가드
  reorg.service.ts                     감지 + eventName 분기 + 충전 처방
  reorg.service.spec.ts                목 기반 분기 스펙 (16건)
  reorg.scheduler.ts                   REORG_RECOVERY_POLL_MS 주기 폴링
  reorg.module.ts                      DI 배선
be/test/
  reorg.integration-spec.ts            실 DB 스펙 (10건)

be/src/modules/point-transactions/     ← 덜어냄
  charge-recovery.service.ts           −350줄 (② 재조직 절 전체)
  charge-recovery.service.spec.ts      −152줄
  charge-fail-reason.ts                REORG_* 2개를 재수출로 전환
  charge-recovery.scheduler.ts         집계 로그에서 재조직 칸 제거
  point-transactions.module.ts         FinalityModule import 제거
be/test/charge-recovery.integration-spec.ts   −197줄

be/src/app.module.ts                   ReorgModule 등록
be/src/common/config/env.schema.ts     REORG_RECOVERY_POLL_MS 추가
be/.env.example                        같은 항목 주석
```

### 2-2. 왜 `src/reorg/` 인가 — 다른 자리가 없었다

359 의 감지부는 `modules/point-transactions/charge-recovery.service.ts` 안에 `private` 로 있었다. [`.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs) 가 두 방향을 막는다.

| 규칙 | 막는 것 |
|---|---|
| `no-cross-module-import` | `modules/bets` → `modules/point-transactions` |
| `modules-cannot-touch-indexer` | `modules/*` → `indexer/*` |

**위치를 옮기지 않으면 이 티켓이 성립하지 않았다.** `src/balance/` 와 같은 결의 최상위로 올렸고, 핵심은 **아무 도메인 모듈도 이 모듈을 import 하지 않는다**는 것이다 — `ReorgModule` 은 `exports` 가 비어 있고 스케줄러가 혼자 돈다. 그래서 depcruise 규칙을 새로 만들 필요가 없었다(`pnpm depcruise` 통과, 위반 0).

### 2-3. 실행 흐름

```text
ReorgScheduler (REORG_RECOVERY_POLL_MS, 기본 60초)
  └─ ReorgService.runOnce()
       ① floor = FinalityPort.getReorgWatchFloor()      null 이면 이번 틱 건너뜀
       ② blocks = chain_events DISTINCT blockNumber > floor
       ③ 블록마다 FinalityPort.check() 1회
            REORGED 인 블록만
              ├─ resolveCharge()      좌표로 직접 조인 → 359 처방
              └─ flagOtherDomains()   chain_events 의 eventName 으로 분기 → 경보·표식
```

RPC 비용은 **블록당 1회**로 359 와 같다. 도메인이 늘어도 늘지 않는다 — 분기는 이미 뽑아 둔 블록 안에서 일어난다.

### 2-4. 처방표 — 완료 기준의 *"명시적으로 정해져 있다"*

| `eventName` | 도메인 | 처방 | 잔액 |
|---|---|---|---|
| `Transfer` (mint) | 충전 | **359 그대로.** 미확정=좌표 재연결·비우기 / 확정=되돌림 | 음수면 보류 |
| `BetPlaced` · `BetRejected` | 베팅 | 보류·경고 + `bets.failReason` | 불변 |
| `Claimed` · `Refunded` | 상금 수령 | 보류·경고 + `bets.failReason` | 불변 |
| `Withdrawn` | 인출 소각 | 보류·경고 + `point_transactions.failReason` | 불변 |
| `EventSettled` · `EventCancelled` | 정산 | 보류·경고 (사유 칸 없음 — 로그·경보만) | 불변 |
| `EventCreated` | 이벤트 생성 | 보류·경고 (사유 칸 없음) | 불변 |
| **그 외 전부** | — | **기본 갈래가 경보를 낸다** | 불변 |

마지막 줄이 중요하다. `indexer/handlers/index.ts` 에 핸들러를 추가하고 여기 분기를 빠뜨려도 **조용히 새지 않는다.**

### 2-5. 🔴 `chain_events` 가 유일한 공통 조인 축이다

도메인 테이블만 훑으면 수령·정산을 영영 못 집는다.

| 도메인 | 블록 좌표 | 블록 번호로 직접 조인 |
|---|---|---|
| 충전 · 인출 `point_transactions` | `chainId`·`txHash`·`logIndex`·`blockNumber` | 가능 |
| 베팅 확정 `bets` | 같음 (`CONFIRMED` 시 인덱서가 채운다) | 가능 |
| 상금 수령 `bets` | `claimedAt`·`claimTxHash` 뿐 — **블록 번호가 없다** | **불가능** |
| 정산 `betting_events` | 좌표는 있으나 **`EventCreated` 것**이다 | **불가능** |

뒤집힌 블록의 `chain_events` 줄이 **그 블록이 주장했던 온체인 사실의 완전한 목록**이다. 거기서 `eventName` 으로 갈라 내려가는 것이 완료 기준의 *"한 번에 집어낸다"* 를 만족시키는 유일한 방법이다.

---

## §3 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `reorg-reason.ts` — 값은 그대로, 정본만 이동

359 는 재조직 사유를 `charge-fail-reason.ts` 에 뒀다. 431 이후 같은 접두사가 **`bets` 에도** 붙으므로 충전 전용 파일이 정본일 수 없다.

| 접두사 | 뜻 | 사람 개입 |
|---|---|---|
| `REORG_RESTORED:` | 되돌렸다. 재채굴되면 정상 재확정된다 | 불필요 |
| `REORG_UNRECOVERABLE:` | 되돌리면 잔액이 음수가 된다. 되돌리지 않았다 | 🔴 긴급 |
| `REORG_MANUAL_REVIEW:` | 자동 처방을 두지 않은 도메인이다 | 필요 |

🔴 **문자열 값을 바꾸지 않았다.** `charge-fail-reason.ts` 가 앞 두 개를 재수출하므로 이미 DB 에 쌓인 줄과 기존 운영 질의가 그대로 산다. `reorg-reason.spec.ts` 가 그 값을 리터럴로 다시 단정해 회귀를 막는다.

의존 방향은 `charge-fail-reason.ts` → `reorg-reason.ts` **한쪽뿐**이다. 그래서 `truncate` 를 가져다 쓰지 않고 `truncateReason` 을 따로 뒀다 — 반대로 참조하면 순환 import 가 된다.

운영 질의는 **두 테이블을 각각** 봐야 한다. `REORG_MANUAL_ACTION_REQUIRED` 가 그 정의이고, 충전 쪽 `MANUAL_ACTION_REQUIRED` 주석에도 그 사실을 적어 두었다.

### 3-2. `reorg.service.ts` — 감지는 359 원문, 분기는 신규

**감지부(`findReorgedBlocks`)와 충전 처방(`relinkPending` · `revertConfirmed` · `warnIfOverReserved` · `UnrecoverableReorg`)은 359 코드를 그대로 옮겼다.** 로직을 손대지 않았다.

새로 쓴 것은 `flagOtherDomains` 하나다. 설계에서 신경 쓴 두 가지:

**① 인수(`args`)를 파싱하지 않는다.** 핸들러가 남겨 둔 좌표로 바로 조인된다.

```text
BetPlaced · BetRejected → bets.findUnique({ chainId_txHash_logIndex })
Claimed   · Refunded    → bets.findMany({ claimTxHash })    ← 좌표가 없어 이것뿐
Withdrawn               → pointTransaction.findUnique({ chainId_txHash_logIndex })
```

ABI 해석을 인덱서에서 복제할 이유가 없고, 복제하면 두 곳이 어긋난다.

**② 반영된 줄이 없으면 경보를 내지 않는다.** 인덱서가 그 이벤트를 아직 안 읽었다는 뜻이라 되돌릴 것도 없다. 여기서 경보를 내면 정상 상황에서 매 틱 울린다.

`Transfer` 는 분기에서 건너뛴다 — 충전 처방(①)이 좌표로 직접 집으므로 두 번 세면 경보가 중복된다.

### 3-3. `charge-recovery.service.ts` — 350줄이 빠졌다

| 빠진 것 | |
|---|---|
| `resolveReorged` · `findReorgedBlocks` · `relinkPending` · `revertConfirmed` · `warnIfOverReserved` | `ReorgService` 로 이동 |
| `ObservedBlock` · `UnrecoverableReorg` | 같이 이동 |
| `ChargeRecoveryResult.reorgedBlocks` · `.reorgHandled` | 삭제 |
| `FINALITY_PORT` 주입 · `revertToSoft` · `COMPLETED` import | 쓰지 않게 되어 삭제 |

남은 충전 복구는 **① 낙오 줄 판별과 ③ 원장·체인 대사** 둘이다. `point-transactions.module.ts` 에서 `FinalityModule` import 도 함께 빠졌다.

### 3-4. `REORG_RECOVERY_POLL_MS` — 왜 변수를 새로 만들었나

`CHARGE_RECOVERY_POLL_MS` 재사용은 변수 하나를 아끼는 대신 실제 문제를 만든다. **이 티켓 뒤에도 충전 복구 루프는 그대로 살아 있고** 재조직 루프가 따로 돈다. 두 루프가 한 변수를 읽으면 한쪽 주기를 조정할 때 다른 쪽이 함께 움직인다. `CHARGE_RECOVERY_POLL_MS` · `WITHDRAW_RECOVERY_POLL_MS` 선례를 따라 기본값 `60000` · `min(1000)` 으로 넣었다.

### 3-5. 스케줄러 — 조용한 틱은 로그를 남기지 않는다

정상 운영에서는 **아무것도 감지되지 않는 것이 기대값**이다(§1-1). 60초마다 "재조직 0건" 이 쌓이면 진짜 경보가 묻히므로 `reorgedBlocks > 0` 일 때만 찍는다. 찍을 때는 `logger.error` 다 — 재조직은 `log` 레벨로 흘려보낼 사건이 아니다.

### 3-6. Amoy `CHAIN_CONFIRMATIONS` 를 64 → 5 로 내렸다 (`.env.example`)

계획에 없던 변경이다. 리뷰 중 *"64블록(약 64초)은 인덱싱이 너무 느리다"* 는 지적을 받아 근거를 다시 따졌고, **타당해서 반영했다.**

64 의 원래 목적은 재조직 안전성이었다 — 확인 수 규칙이 확률적이라 5블록으로 Hard 를 올리면 뒤집힐 수 있고, 그 Hard 가 인출의 유일한 근거다. **그런데 그 목적을 430 이 이미 가져갔다.** 확정 판정이 `finalized` 태그(결정적, 2~5초)를 쓰므로 지원 노드에서 이 값은 확정에 관여하지 않는다.

남은 역할은 **인덱서 `safeHead` 하나**뿐인데, 그쪽이 64 일 이유가 없다. 64 는 베팅 확정 표시·상금 수령 반영·정산을 통째로 약 64초 늦추고, 충전 Hard 확정도 `safeHead → finalized` 순서라 함께 느려진다(`mint-finality.service.ts` 의 후보 조건이 `logIndex: { not: null }` 이라 인덱서가 좌표를 찍어야 판정이 시작된다). 확정 판정이 태그로 넘어간 뒤에는 그 지연이 아무것도 사서 오지 못한다.

**전제 조건을 주석에 못 박았다.** 기동 로그에 `finalized 블록 태그를 지원하지 않는 노드입니다` warn 이 뜨면 그 노드는 폴백 경로이고, 그때는 이 값이 **확정 경계 그 자체**라 5 가 위험하다 — 64 로 되돌려야 한다. 한 변수가 두 역할을 겸하는 구조라 그렇고, 갈라야 한다면 변수를 나누는 것이 맞다.

**새로 생기는 노출과 그 대비**

| | |
|---|---|
| 노출 | 베팅·수령·정산 프로젝션이 5블록 깊이에서 일어나 재조직 가능 구간에 들어온다 |
| 대비 ① | 이 티켓의 감지기가 그 블록을 잡아 경보·표식을 남긴다 (자동 되돌림은 충전만) |
| 대비 ② | 재채굴 시 핸들러가 **멱등**이라 이중 차감이 없다 — `handleBetPlaced` 는 이미 `CONFIRMED` 면 즉시 return 하고, `consumeReservation` 은 예약이 0 이면 0 을 뺀다 |

⚠️ **`.env.example` 만 고쳤다.** 실제 Amoy 배포 환경변수는 이 저장소 밖이라 배포 담당이 함께 내려야 한다 — 파일에도 그렇게 적어 두었다.
---

## §4 검증 결과

전부 실제로 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | ✅ **48 suites / 949 tests 통과** |
| `pnpm --filter be test:e2e` | ✅ **36 suites / 710 통과**, 29 skipped · 6 todo (기존과 동일) |
| `pnpm --filter be exec jest --config ./test/jest-e2e.json reorg.integration` | ✅ **10/10 통과** (실 DB `db-test`:5443) |
| `pnpm depcruise` | ✅ **위반 0** (280 modules · 1164 dependencies) |
| `pnpm --filter be lint` | ✅ 통과 |
| `pnpm --filter be typecheck` | ✅ 통과 |

### 4-1. 새 스펙이 지키는 것

| # | 무엇 | 어디 |
|---|---|---|
| 1 | 한 블록에 이벤트가 여럿이어도 `check()` 는 **1회** | 유닛 |
| 2 | 감시 하한을 못 얻으면 **아무것도 조회하지 않는다** | 유닛 |
| 3 | `FINAL` · `UNKNOWN` 은 재조직이 아니다 | 유닛 |
| 4 | 충전 좌표 재연결 · 좌표 비움 · `COMPLETED → PAID` | 유닛 + 통합 |
| 5 | 🔴 **되돌리면 음수가 되면 상태·잔액이 전부 롤백된다** | 유닛 + 통합 |
| 6 | 🔴 **베팅이 `CONFIRMED` · `batchId` 그대로 남는다** (477 회귀 가드) | 통합 |
| 7 | 수령·인출이 뒤집혀도 `claimedAt`·상태·잔액 불변 | 통합 |
| 8 | 정산은 사유 칸이 없어 경보만 | 유닛 + 통합 |
| 9 | 미매핑 `eventName` 도 경보를 낸다 | 유닛 |
| 10 | 한 블록에서 충전 처방과 타 도메인 표식이 **함께** 일어난다 | 통합 |

10번이 완료 기준 *"블록 하나 → 모든 도메인 영향을 한 번에"* 의 직접 증거다.

### 4-2. 완료 기준 대조

| 완료 기준 | 결과 |
|---|---|
| 뒤집힌 블록 하나를 감지하면 그 블록의 모든 도메인 영향을 한 번에 집어낸다 | ✅ `chain_events` 경유 + 미매핑 기본 갈래 |
| 각 도메인이 자동 되돌림 / 보류·경고 중 무엇을 하는지 명시적으로 정해져 있다 | ✅ §2-4 처방표 |
| 잔액이 음수가 되는 경우에는 되돌리지 않는다 | ✅ 359 가드 유지, 나머지는 아예 되돌리지 않음 |

### 4-3. 실행하지 못한 검증

- **`pnpm typecheck`(루트 전체)는 통과시키지 못했다.** `contracts` 가 `hardhat.config.ts(2,25): Cannot find module 'dotenv'` 로 실패한다. `dotenv` 가 `contracts/package.json` 에 선언되어 있으나 `node_modules` 에 설치되어 있지 않다 — **이 티켓의 변경(전부 `be/` 와 문서)과 무관한 선행 환경 문제**이고, 워크스페이스 설치를 건드리지 않기 위해 고치지 않았다. `pnpm --filter be typecheck` 로 대체 검증했다.
- **Node 버전이 `.nvmrc`·`engines`(22.x)와 다르다.** 실행 환경이 v24.18.0 이라 모든 pnpm 명령이 `Unsupported engine` 경고를 낸다. 테스트·린트·타입체크는 정상 동작했다.
- **실체인 재조직 검증은 못 했다.** 로컬 Hardhat 에는 경쟁 채굴자가 없어 재조직이 발생하지 않는다. `FinalityPort` 판정값을 주입해 *"`REORGED` 를 받으면 무엇을 하는가"* 만 봤다.

---

## §5 아직 안 끝난 것 · 남은 위험

### 5-1. 감지 후보가 노드 종류에 따라 갈린다 — 설계대로다

§1-1 의 계산에는 이어지는 사실이 있다. **감지기가 훑는 후보 집합이 노드에 따라 완전히 갈린다.**

| 노드 | 감시 하한 | `chain_events` 최대 블록 | 후보 |
|---|---|---|---|
| `finalized` 지원 | `finalized` (≈ latest − 2~5) | latest − 64 | **없음** |
| 폴백 (미지원) | latest − `REORG_WATCH_BLOCKS`(500) | latest − 64 | **있음** (latest−500 ~ latest−64) |

지원 노드에서 후보가 비는 것은 **적재된 블록이 전부 이미 finalized 라 뒤집힐 수 없기 때문**이고, 폴백 노드에서는 확률적 확인 수 규칙이라 64블록 아래도 뒤집힐 수 있어 감지기가 실제로 일한다.

**즉 재조직이 일어날 수 있는 노드에서만 감지기가 돌고, 일어날 수 없는 노드에서는 빈 집합이다.** 자기모순이 아니라 일관된 동작이므로 **별도 티켓을 내지 않는다.**

> 확인 방법: 기동 로그의 `finalized 블록 태그를 지원하지 않는 노드입니다` warn 유무로 어느 경로인지 갈린다.

#### 🔴 `CHAIN_CONFIRMATIONS` 를 낮춰 후보를 만들려 하면 안 된다

*"지원 노드에서도 감지기가 돌게 5블록으로 낮추자"* 는 생각이 자연스럽게 나오는데, [`.env.example`](../../../be/.env.example) 이 그것을 미리 막아 두었다.

> 🔴 *"이제 폴백이니 낮춰도 된다" 가 아니다. 낮추면 ②는 그대로여도 ①이 확정 전 블록을 읽기 시작한다. 두 역할이 갈라질 때 변수를 나누는 것이 맞지만, 지금은 나누지 않았다.*

한 변수가 두 일을 한다 — ① 인덱서 safeHead, ② 폴백 확정 경계. 5로 낮추면:

- **②** 폴백 노드에서 약 5초짜리 **확률적** 확정으로 Hard Balance 를 올린다. Polygon PoS 는 체크포인트 전까지 확률적이고 **메인넷 157블록 재조직 전례**가 있다. 그 Hard 는 인출의 유일한 근거라 뒤집히면 인출이 온체인에서 거절된다
- **①** 프로젝션이 재조직 가능 구간으로 들어온다. 그런데 이 티켓은 베팅·수령·정산에 **경보만** 뒀다 — 노출을 만들고 자동 복구는 없는 상태가 된다

정말 인덱싱 지연을 줄여야 한다면 **변수를 나누는 것**(`INDEXER_SAFE_BLOCKS` 신설)이지 낮추는 것이 아니고, 그때는 위 ① 때문에 베팅·수령의 자동 복구 여부를 먼저 다시 결정해야 한다. 지금 얻는 것(인출 확정 약 1분 단축)보다 잃는 것이 커서 하지 않았다 — Soft/Hard 정책 덕분에 확정 지연이 이미 UX 제약이 아니다.

### 5-2. 자동 복구 범위가 충전 하나다

베팅·수령·인출·정산은 깊은 재조직이 실제로 일어나면 **사람이 수동 복구해야 한다.** 의도한 선택이고(§1), 지금까지 그 네 도메인은 감지조차 되지 않았으므로 순증이다. 자동 되돌림이 필요해지면 §1-3 의 477 제약을 먼저 풀어야 한다.

### 5-3. 정산·이벤트 생성은 사유를 남길 칸이 없다

`betting_events` 에 `failReason` 이 없고, `event_finalization_requests` 는 덮어쓰지 않는 추가 전용 기록이며, `tx_batches.failReason` 은 운송 계층이다(정산은 `admin-tx` 라 배치를 타지도 않는다). 로그와 경보만 남는다 — 로그가 블록 번호·해시·이벤트 이름·`logIndex` 를 실으므로 되짚을 수는 있다.

### 5-4. 이관 리팩터링이 남긴 위험

359 는 머지되어 돌던 코드이고 약 350줄을 떼어냈다. 순수 이동임을 커밋 1번으로 분리했고 spec 을 함께 옮겨 회귀를 잡았지만, **`charge-recovery.service.ts` 는 359 담당자(이정태)의 파일**이라 병행 작업이 있으면 충돌한다.

### 5-5. 교차 검증은 363 의 몫

[363](https://ssafy.atlassian.net/browse/S15P21A503-363) *"선반영 충전 정합성 통합 검증"* 이 이 경로를 교차 검증한다고 티켓에 적혀 있다. 아직 `해야 할 일` 상태다.
