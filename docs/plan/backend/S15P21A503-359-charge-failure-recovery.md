# [S15P21A503-359] 미확정 충전의 장애 복구 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-359](https://ssafy.atlassian.net/browse/S15P21A503-359) — `[BE] 미확정 충전의 장애 복구 구현` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-359-charge-failure-recovery` |
| **담당** | 이정태 (BE) · SP 5 |
| **정책 정본** | [`S15P21A503-354`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) §3-3 · §5 · §7-1 · §9-4 · §10-4 |
| **직전 티켓** | [356](../../result/backend/S15P21A503-356-charge-soft-grant.md) 선지급 · [357](../../result/backend/S15P21A503-357-charge-mint-worker.md) 비동기 전송 · [358](../../result/backend/S15P21A503-358-mint-finality-hard-balance.md) 확정 전환 — 셋 다 머지됨 |
| **파생 티켓** | P1 · P3 (§7) — 이예준에게 넘기는 두 건 |

**완료 기준 (티켓 본문 그대로)**

> 민팅의 일시 실패·확정 실패·결과 불명·장기 지연·재조직을 **구분**한다. 결과 불명은 Soft·예약을 보류하고 체인 추적 후 판단하며, 확정 실패는 의존 베팅 예약 해제·Soft 회수와 결제 재시도/환불 상태를 일관되게 기록한다.
>
> 원장·체인 대사로 **누락을 탐지**하고 중복 민팅·잔액 유실을 방지한다. 전송된 베팅의 결과가 불명하면 예약을 반환하지 않으며, 재조직 시 후속 베팅·인출까지 확인해 보류·복구한다.

**담당 제약 (티켓 본문)**

> 충전 복구 서비스·스케줄러를 소유하고 356/357의 충전 전송 흐름에 순차 통합한다. 충전 실패는 360 담당과 합의한 **멱등적 예약 해제 경로**를 사용하며 `bets`/`relayer`/인출 **파일을 직접 동시 수정하지 않는다**. 전체 재조직 복구는 363에서 교차 검증한다.

> 📌 *"파일을 수정하지 않는다"* 이지 *"테이블을 읽지 않는다"* 가 아니다. `clawbackSoft` 가 이미 `bets` 를 읽고 쓴다(`ledger.ts`, 이정태 소유). 이 티켓도 예약 갱신은 **`releaseReservation` 경유로만** 하고, 정지 상태 판정에 필요한 조회는 직접 한다.

---

## 1. 왜 이 작업이 필요한가

356·357·358 이 **정상 경로**를 완성했다. 359 는 그 셋이 각자 *"내 범위가 아니다"* 라고 적어 두고 넘긴 **낙오된 줄**을 처리한다.

### 1-1. 지금 아무도 집지 않는 줄이 여섯 모양 있다

세 루틴이 `direction = CHARGE` 인 원장 줄을 나눠 집는다.

| 줄의 모양 | 집는 곳 | 하는 일 |
|---|---|---|
| `PAID` · `mintRawTx` NULL · `txHash` NULL | 357 워커 2차 | 서명 → 영속화 → 브로드캐스트 |
| `PAID` · `mintRawTx` 있음 · 임계 경과 | 357 워커 1차 | **같은 바이트** 재브로드캐스트 |
| `PAID` · 좌표 3칸 · 현재 체인 | 358 확정 판정 | `FINAL` → `COMPLETED` · 나머지 보류 |

**나머지가 전부 낙오다.**

| # | 낙오한 줄 | 어떻게 생기나 | 지금 결말 | 근거 |
|---|---|---|---|---|
| **L1** | `PAID` · `txHash` 있음 · `logIndex` NULL · 오래됨 | 민팅이 revert 됐다. **되돌려진 트랜잭션은 로그를 남기지 않는다** | 357 워커가 **영원히 재브로드캐스트**한다 | 358 §7-4 · 정책 §5-1 ④ |
| **L2** | 같은 모양 (금액·지갑 불일치) | `transfer.ts` 가 **연결을 거부**한다 | 경고 로그뿐. 어느 루틴도 안 집는다 | 358 위험 4-B |
| **L3** | `PAID` · 좌표 3칸 · 판정이 `REORGED` | 그 높이에 다른 블록이 들어왔다 | 358 이 **경고만** 남긴다. 다시 확정될 수 없어 **판정 대기열 선두를 영구히 막는다** | 358 위험 4-A |
| **L4** | `PAID` · `txHash` 있음 · `mintRawTx` NULL | 356 이 만든 줄 | 357 이 **의도적으로** 두 통과 모두에서 제외했다 | 357 §3-1 |
| **L5** | `PAID` 가 오래 지속 · 재브로드캐스트 반복 | 체인이 오래 죽어 있다 | 시도 상한이 **없다** | 정책 §5-3 · 357 §5-3 |
| **L6** | `COMPLETED` 인데 그 블록이 사후 재조직됨 | 확정 후 재조직 | **감지 자체가 없다** | 정책 §5-1 ⑤ · §10-4 |

### 1-2. 티켓의 다섯 분류가 정확히 이것들이다

| 티켓의 분류 | 정책 §5-1 | 지금 | 359 가 할 일 |
|---|---|---|---|
| **일시 실패** | ② 미전송 | ✅ 357 이 재브로드캐스트로 처리 | **손대지 않는다** |
| **결과 불명** | ③ | ⚠️ 전송 실패 시점만. 채굴을 안 물어본다 | 영수증 추적 · Soft·예약 **유지** |
| **확정 실패** | ④ | ❌ 없다 | 영수증 `status = 0` · 금액·지갑 불일치 → `FAILED` + `clawbackSoft` |
| **장기 지연** | §5-3 · §5-4 | ❌ 시도 상한 없음 | 상한 초과 시 수동 확인 표시 |
| **재조직** | ⑤ | ⚠️ `PAID` 감지만. `COMPLETED` 는 감지 없음 | L3 정리 + L6 감지·복원 |

### 1-3. 두 가지가 실제로 고장나 있다

1. **L1 이 사용자 돈을 먹는다.** 결제는 승인됐고 Soft 는 지급됐는데 민팅이 revert 됐으면, 그 사용자는 영원히 확정되지 않는 Soft 를 들고 있고 환불 질의(`fail_reason LIKE 'REFUND_REQUIRED:%'`)에 **잡히지 않는다.**
2. **L3 가 확정 전체를 멈춘다.** 358 의 후보는 `createdAt` 오름차순 20건이다. 재조직된 줄 20개가 쌓이면 **그 뒤 모든 사람의 충전이 확정되지 않는다.**

---

## 2. 현재 상태

### 2-1. 있는 것 (그대로 쓴다)

| 자산 | 어디 | 쓰는 방식 |
|---|---|---|
| `clawbackSoft(tx, userId, chargeId)` | [`ledger.ts:264`](../../../be/src/balance/ledger.ts) | Soft 회수 + LIFO 예약 해제. **이미 `reservedSoft > 0` 로 좁히고 LIFO 로 걷는다** — 티켓의 *"354 확정 사항"* 이 함수 안에 이미 있다 |
| `releaseReservation` (멱등) | 같은 파일 `:482` | `clawbackSoft` 가 내부 호출. **359 는 `bets` 를 직접 갱신하지 않는다** |
| `confirmToHard` | 같은 파일 `:217` | L6 되돌림이 이것의 역연산이다 |
| `FinalityPort.check()` | [`finality.port.ts`](../../../be/src/clients/chain/finality.port.ts) | 재조직·확정 판정. **인터페이스를 안 바꾼다** (P1 과 병렬 가능한 이유) |
| `ChainPort.getLatestBlockNumber()` | [`chain.port.ts`](../../../be/src/clients/chain/chain.port.ts) | 재조직 감시 창의 기준점 |
| `REFUND_REQUIRED` · `truncate` | [`charge-fail-reason.ts`](../../../be/src/modules/point-transactions/charge-fail-reason.ts) | 359 가 이 파일을 **사유 정본으로 확장**한다 |
| 357 워커 1차 통과 | [`charge-mint.worker.ts:183`](../../../be/src/modules/point-transactions/charge-mint.worker.ts) | 재전송 수단. **같은 바이트라 불러도 이중 민팅이 아니다** |
| 인출 복구의 판별 골격 | [`withdrawals.service.ts:389`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | *"체인에 직접 물어 판정한다"* 는 같은 구조. 그쪽은 `isNonceUsed`, 충전은 영수증 |

### 2-2. 없는 것 (359 가 만든다)

| # | 없는 것 | 근거 |
|---|---|---|
| N1 | **영수증 조회** — `getTransactionReceipt` 는 `RelayerTxPort` 에만 있다 | 358 §7-4 |
| N2 | **재전송 시도 횟수 · `CHARGE_REMINT_MAX_ATTEMPTS`** | 357 §5-3 — *"읽는 코드가 359 에 있다"* |
| N3 | **`COMPLETED` → `PAID` 되돌림 함수** | 정책 §7-1 함수 표에 없다 |
| N4 | **지갑 잔액 조회** — `ChainPort` 에 `balanceOf` 가 없다 | 대사의 전제 |
| N5 | **복구 서비스·스케줄러** | 티켓이 명시한 산출물 |
| N6 | **대사(누락 탐지)** | `ledger.ts:62` — *"실제 대사 실행은 358·363 이 붙인다"* → 358 이 붙이지 않았다 |

### 2-3. 🔴 재조직된 줄은 스스로 회복하지 못한다 — 코드로 확인한 사실

```text
① 재조직 → 블록 X 가 사라진다. 민팅 트랜잭션은 멤풀로 돌아간다
② 다른 블록 Y 에 다시 채굴된다
③ 인덱서가 Y 를 읽는다 → chain_events 에 새 줄이 들어간다
     logIndex 는 **블록 단위 색인**이라(ethers v6 `log.index`,
     rpc-chain.adapter.ts:252) 값이 달라 유니크 키가 겹치지 않는다 → 삽입된다
④ transfer.ts 의 findCharge 가 짝을 찾는다
     → 두 조회 **모두 `logIndex: null` 을 요구한다** (transfer.ts:165 · 195)
     → 그 충전 줄은 ①의 낡은 좌표를 들고 있으므로 **짝이 없다**
⑤ 이벤트는 소비됐고 커서는 전진했다. 같은 이벤트는 두 번 오지 않는다
⑥ 358 의 판정은 낡은 좌표로 조인 → 낡은 blockHash → **영원히 REORGED**
```

**359 가 개입하지 않으면 그 줄은 영구히 대기열 선두에 남고, 체인에는 토큰이 실재하므로 불변식 I7(`hardBalance = balanceOf`)도 깨진 채로 있다.**

### 2-4. 🔴 336 이 "영수증 판별"을 기각했다 — 왜 359 에는 적용되지 않는가

[336 결과 문서](../../result/backend/S15P21A503-336-tx-failure-classification.md) §2 의 제목이 **"원래 해법을 채택하지 않은 이유 — 보존용"** 이고, 기각한 해법이 *"`txHash` 를 확보해 조회로 판정한다"* — **359 가 하려는 그것이다.** 리뷰에서 반드시 나올 지점이므로 여기서 정면으로 다룬다.

| 336 의 기각 사유 | 359 에서 |
|---|---|
| 1 서명 전에 터지면 `txHash` 가 없다 | ✅ 여전히 맞다. **그 둘은 영수증을 안 물어본다** — 이미 확실 실패로 분류돼 있다 (`FAIL_LEDGER_ON`) |
| 2 `NONCE_CONFLICT` 은 조회가 무의미 | ✅ 맞다. 359 는 그 줄을 안 집는다 |
| **3 `null` 이 "안 보냈다"와 "pending"을 구분 못 한다** | 🔴 여전히 맞다. **그런데 359 는 `null` 에서 아무 결론도 내리지 않는다** — *"결과 불명 → 보류"* 다. 구분할 필요 자체가 없다 |
| **4 공개 RPC 의 `null` 은 거짓일 수 있다** (로드밸런싱) | 🔴 여전히 맞다. **그리고 무해하다** — 거짓 `null` 도 보류로 떨어진다. 336 이 두려워한 것은 `null` → *"안 갔다"* → **신규 논스 재민팅**인데, 357 이후 재전송은 **같은 바이트**라 이중 민팅이 원리적으로 불가능하다 |
| 5 `send()` 를 분해해야 하고 비용이 크다 | ❌ **무효화됐다.** 357 이 이미 `signMint`/`broadcast` 로 분해했다 |

```text
336 이 기각한 것    null → "안 갔다" → 신규 논스 재민팅 → 🔴 이중 민팅
359 가 하는 것      null → "모른다"  → 보류 · 같은 바이트 재전송 → 안전
                    status = 0 → 확정 실패        ← 336 이 다루지 않았다
                    status = 1 + 로그 대조 → 판별  ← 336 이 다루지 않았다
```

🔴 **`null` 이 아닌 응답은 로드밸런싱과 무관하게 신뢰할 수 있다.** 노드가 영수증을 돌려줬다는 것은 그 노드가 그 블록을 갖고 있다는 뜻이고, 영수증을 지어내지 않는다. 그 블록이 나중에 뒤집히는 위험은 `blockHash` + 확정 판정이 따로 잡는다.

**359 가 얻는 것은 336 이 못 얻은 둘이다** — `status = 0`(확정 실패)과 로그의 `to`·`value`(지갑·금액 대조). 둘 다 정책 §5-1 ④가 요구했고 336 시점에는 불가능했다.

> ⚠️ `be/.env.example` 의 Amoy 절이 이 주의사항을 이미 적어 뒀다(367 이 추가). **그 경고와 359 의 설계는 충돌하지 않는다** — 경고는 *"`null` 을 안 갔다로 읽지 말라"* 이고 359 는 그렇게 읽지 않는다.

---

## 3. 확정된 설계 결정 — 15개

착수 전 논의에서 확정한 것이다. 각 항목의 반대 선택지와 근거는 결과 문서에 옮긴다.

| # | 항목 | 결정 |
|---|---|---|
| **Q1** | `REORGED` 인 `PAID` 줄 | **좌표 재연결 + 영수증 판별.** 같은 `txHash` 의 더 새로운 `chain_events` 줄이 있으면 좌표를 갱신하고, 없으면 영수증으로 판별한다 |
| **Q2** | `COMPLETED` 사후 재조직 | **되돌린다. 단 잔액이 음수가 되면 되돌리지 않고 보류 + 경고** (정책 §10-4 의 구멍을 명시적으로 닫는다) |
| **Q3** | 대사 범위 | **`balanceOf` 대조까지 한다.** 정지 상태 판정 기반. **자동 교정은 하지 않는다** |
| **Q4** | 영수증 포트 | **`AdminTxPort.getMintReceipt`** — 우리가 보낸 트랜잭션의 결과라 전송 포트가 맞다 |
| **Q5** | 규모 | **한 티켓·한 MR** |
| **D1** | 영수증 내용 | **`{blockNumber, blockHash, status, mint}`** — `mint` 는 `{to, value}` 또는 `null`. 어댑터가 `Transfer` 로그를 파싱해서 준다 |
| **D2** | 재조직 감시 | **줄 단위 → 블록 단위.** 블록마다 한 번만 판정하고 영향받은 줄을 조인으로 집는다 |
| **D3** | FIFO 오귀속 | **탐지 + 표식 + 운영 절차 문서화.** 자동 교정 없음 |
| **D4** | `finalized` 태그 | 지원 확인됨(milestone, 2~5초, 결정적). **P1 티켓으로 분리.** 359 는 임시로 `REORG_WATCH_BLOCKS` 를 쓴다 |
| **D5** | `failReason` 접두사 | `charge-fail-reason.ts` 를 **사유 정본**으로 확장하고 운영 질의를 코드에서 파생시킨다 |
| **D6** | 중복 민팅 탐지 | 우리 코드 경로의 불가능성은 **회귀 테스트로 증명**하고, 실측 탐지는 Q3 대사가 맡는다 |
| **C1** | `ChainPort.balanceOf` | **359 에서 직접 추가하고 이예준에게 통보한다.** 순수 추가라 기존 호출자 영향 0 |
| **C2** | Amoy `CHAIN_CONFIRMATIONS` | **5 → 64** (`.env.example` 주석). P1 이 들어올 때까지의 스톱갭 |
| **P1** | `finalized` 전환 | **이예준 티켓.** 359 와 병렬 가능 |
| **P3** | 공용 재조직 감지 | **이예준 티켓.** 359 머지 후 착수 (`blocks` 링크) |

### 3-1. Q4 와 C1 이 왜 다른 포트인가

`getMintReceipt` 와 `balanceOf` 를 같이 두는 것이 일관돼 보이지만 **성격이 다르다.**

| | `getMintReceipt` | `balanceOf` |
|---|---|---|
| 무엇을 묻나 | **내가 보낸** 트랜잭션의 결과 | 아무 지갑의 현재 상태 |
| 쓸 사람 | 충전 복구뿐 | 359 · **363 통합 검증** · 앞으로의 모든 대사 |
| 포트 | `AdminTxPort` (충전 소유) | `ChainPort` (공용 조회) |

`balanceOf` 를 `AdminTxPort` 에 두면 **363 이 잔액 하나 읽으려고 관리자 전송 포트를 주입받게 된다.**

---

## 4. 무엇을 할 것인가

### 4-1. 파일 트리

```text
be/
├── prisma/
│   ├── schema.prisma                                 (수정) mintAttempts · users.reconciledAt
│   └── migrations/<ts>_charge_recovery/              (신규) ADD COLUMN 둘
├── src/
│   ├── balance/
│   │   └── ledger.ts                                 (수정) ★ revertToSoft · 정지 상태 조회
│   ├── clients/chain/
│   │   ├── admin-tx.port.ts                          (수정) ★ MintReceipt · getMintReceipt
│   │   ├── chain.port.ts                             (수정) ★ balanceOf   ← C1 · 통보 대상
│   │   └── adapters/
│   │       ├── rpc-admin-tx.adapter.ts               (수정) 영수증 조회 + Transfer 로그 파싱
│   │       ├── mock-admin-tx.adapter.ts              (수정) 영수증 주입
│   │       ├── mock-admin-tx.adapter.spec.ts         (수정)
│   │       ├── rpc-chain.adapter.ts                  (수정) balanceOf
│   │       └── mock-chain.adapter.ts                 (수정) balanceOf
│   ├── common/config/
│   │   ├── env.schema.ts                             (수정) 환경변수 3개
│   │   └── env.schema.spec.ts                        (수정)
│   └── modules/point-transactions/
│       ├── charge-recovery.service.ts                (신규) ★★ 본체 — 판별 · 재조직 · 대사
│       ├── charge-recovery.service.spec.ts           (신규)
│       ├── charge-recovery.scheduler.ts              (신규)
│       ├── charge-fail-reason.ts                     (수정) ★ 사유 정본 9개
│       ├── charge-mint.worker.ts                     (수정) 시도 카운트 · 상한 제외
│       ├── charge-mint.worker.spec.ts                (수정)
│       ├── point-transactions.service.ts             (수정) 접두사 상수화
│       └── point-transactions.module.ts              (수정) 등록
├── test/
│   ├── charge-recovery.integration-spec.ts           (신규) 실 DB 통합
│   └── charge-mint.integration-spec.ts               (수정) 상한 초과 제외 회귀
└── .env.example                                       (수정) 변수 3개 + C2
```

**신규 4 · 수정 16.** 테스트 포함 1,200~1,400줄로 본다.

### 4-2. `ChargeRecoveryService` — 네 단계

```text
runOnce()
 ├─ ① reclassifyStranded()      → L1 · L2 · L4 · L5
 ├─ ② resolveReorged()          → L3 · L6      (블록 단위)
 ├─ ③ reconcileBalances()       → 대사          (정지 상태만)
 └─ ④ 집계 로그
```

#### ① `reclassifyStranded` — 판별

**후보**: `PAID` · `txHash` 있음 · `logIndex` NULL · `updatedAt` 이 `CHARGE_REMINT_AFTER_MINUTES` 경과

```text
getMintReceipt(txHash)
  ├─ null                            → 결과 불명. 보류
  │                                    시도 상한 초과면 MINT_DELAY_MANUAL_REVIEW
  ├─ status = 0                      → 확정 실패 → FAILED + REFUND_REQUIRED + clawbackSoft
  └─ status = 1
       ├─ mint === null              → 🔴 mint 아닌 트랜잭션. 경고 (있을 수 없다)
       ├─ mint.to ≠ 지갑             → 확정 실패 + 🔴 긴급 경고 (관리자 키 오사용 의심)
       ├─ mint.value ≠ amount        → 확정 실패 + 🔴 긴급 경고
       └─ 일치
            ├─ 그 (chainId, txHash) 좌표를 다른 줄이 갖고 있다 → RECONCILE_MISATTRIBUTED
            └─ 아무도 안 갖고 있다                              → RECONCILE_INDEXER_LAG
```

#### ② `resolveReorged` — 블록 단위

```text
경계  = getLatestBlockNumber() − REORG_WATCH_BLOCKS
후보  = SELECT DISTINCT blockNumber, blockHash FROM chain_events
        WHERE chainId = 현재 체인 AND blockNumber > 경계

블록마다 FinalityPort.check() 를 **한 번** 부른다
  REORGED 인 블록 → 그 블록의 chain_events 좌표로 충전 줄을 조인해 한 번에 집는다
     ├─ status = PAID       → Q1 처방 (좌표 재연결 → 없으면 영수증 판별)
     └─ status = COMPLETED  → Q2 처방 (revertToSoft, 음수면 보류 + 경고)
```

**같은 블록에 충전 10건이 들어 있으면 RPC 10회가 1회가 된다.**

#### ③ `reconcileBalances` — 정지 상태에서만

```text
정지 상태 = ⓐ PAID 충전이 없다        (point_transactions)
            ⓑ hardReserved = 0        (users — 미인덱싱 베팅·인출은 예약을 들고 있다)
            ⓒ softReserved = 0
            ⓓ 수령 대기 상금이 없다   (bets.claimTxHash 있고 claimedAt NULL — 읽기만)

후보 = 정지 상태 AND (reconciledAt IS NULL OR reconciledAt < users.updatedAt)
       상한 20명/틱

balanceOf(지갑) ≠ hardBalance  →  RECONCILE_BALANCE_MISMATCH + 신규 선지급 차단
```

🔴 **정지 상태에서는 오경보가 원리적으로 0이다.** 그래서 이 판정이 이 기능의 전부다. `ⓑ` 가 성립하는 이유는 `consumeReservation` 이 **인덱서가 확정을 볼 때** 호출되기 때문이다 — 전송했지만 미인덱싱된 건은 예약을 그대로 들고 있다.

🔴 **불일치를 자동 교정하지 않는다.** 원인을 모르는 채로 잔액을 체인에 맞추면, 인덱서가 놓친 이벤트가 나중에 도착해 **두 번 반영된다.**

### 4-3. 다섯 분류의 처방 표 — 코드가 이 표를 그대로 구현한다

| 분류 | 판별 | Soft | 예약 | 상태 | `failReason` |
|---|---|---|---|---|---|
| **일시 실패** ② | 357 이 처리 | 유지 | 유지 | `PAID` | `MINT_SEND_UNKNOWN:` |
| **결과 불명** ③ | 영수증 `null` | **유지** | **유지** | `PAID` | `MINT_UNCONFIRMED:` |
| **확정 실패** ④ | 영수증 `status = 0` | **회수** | LIFO 해제 | `FAILED` | `REFUND_REQUIRED: MINT_REVERTED` |
| **확정 실패** ④ | 지갑·금액 불일치 | **회수** | LIFO 해제 | `FAILED` | `REFUND_REQUIRED: MINT_MISMATCH` |
| **장기 지연** | 시도 상한 초과 | **유지** | **유지** | `PAID` | `MINT_DELAY_MANUAL_REVIEW:` |
| **재조직** ⑤ `PAID` | 블록 해시 불일치 | 유지 | 유지 | `PAID` | 좌표 재연결 · 실패 시 `REORG_RESTORED:` |
| **재조직** ⑤ `COMPLETED` | 같음 | **복원** | 되돌림 | `COMPLETED` → `PAID` | `REORG_RESTORED:` |
| **재조직** ⑤ (음수) | 같음 + `hard − V < 0` | **안 건드림** | 안 건드림 | `COMPLETED` 유지 | `REORG_UNRECOVERABLE:` |

🔴 **장기 지연에서 Soft 를 회수하지 않는다.** 회수하면 **늦게 채굴된 민팅이 잔액 없이 확정된다.** 상한의 역할은 *"노드를 무의미하게 두드리는 것을 멈추고 사람을 부르는 것"* 이지 잔액 판단이 아니다.

### 4-4. `mintAttempts` — 시도 횟수는 워커가 센다

```prisma
/** [CHARGE 전용] 이 민팅의 브로드캐스트 시도 횟수. CHARGE_REMINT_MAX_ATTEMPTS 와 비교한다 */
mintAttempts Int @default(0)
```

브로드캐스트를 실제로 부르는 곳이 357 워커뿐이다. 복구 서비스가 세면 *"몇 번 보냈나"* 가 아니라 *"몇 번 들여다봤나"* 가 된다.

- 워커 1차: 재브로드캐스트 성공·실패 모두 `+1`
- 워커 2차: 최초 전송 시 `1` — 식별 정보 UPDATE 에 **함께 넣어 문장을 늘리지 않는다**
- 워커 1차 후보 조회에 **`mintAttempts: { lt: max }` 를 추가한다** — 없으면 상한이 아무 일도 하지 않는다

### 4-5. `revertToSoft` — `confirmToHard` 의 역연산

```
revertToSoft(tx, userId, chargeId, amount):
  ① hardBalance − amount < 0 이면  →  아무것도 하지 않고 false 를 돌려준다
  ② hard −= amount ; soft += amount ; softGranted = amount ; status = PAID
  ③ hardReserved > hardBalance 면 보류 표시 + 대사 경고 (베팅을 자동으로 죽이지 않는다)
```

**①이 정책 §10-4 의 구멍을 닫는다** — 나간 토큰은 코드가 되돌릴 수 없으므로, 음수를 만들어 이후 모든 계산을 오염시키는 대신 **되돌리지 않고 사람을 부른다.**

### 4-6. `charge-fail-reason.ts` — 사유 정본

상태값을 늘리지 않기로 했으므로(정책 §7-2) `failReason` 이 사실상 2차 상태 머신이다. 지금 상수는 `REFUND_REQUIRED` **하나뿐**이고 `MINT_SEND_UNKNOWN`(357) · `SOFT_LIMIT_EXCEEDED`(356)는 인라인 문자열이다 — 357 이 경고한 상황이 이미 재발해 있다.

| 접두사 | 상태 | 뜻 | 조치 |
|---|---|---|---|
| `REFUND_REQUIRED:` | `FAILED` | 결제는 받고 포인트는 못 줬다 | **환불** |
| `SOFT_LIMIT_EXCEEDED:` | `FAILED` | 선지급 한도 초과 | 환불 (위와 함께 붙는다) |
| `MINT_SEND_UNKNOWN:` | `PAID` | 노드가 전송을 거절. 재시도 중 | 없음 |
| `MINT_UNCONFIRMED:` | `PAID` | 전송됨. 채굴 추적 중 | 없음 |
| `MINT_DELAY_MANUAL_REVIEW:` | `PAID` | 시도 상한 초과 | **사람** |
| `RECONCILE_INDEXER_LAG:` | `PAID` | 체인은 성공인데 연결 안 됨 | 인덱서 점검 |
| `RECONCILE_MISATTRIBUTED:` | `PAID` | 크레딧을 다른 줄이 가져갔다 | **사람** |
| `RECONCILE_BALANCE_MISMATCH:` | `PAID` | `balanceOf` 와 어긋남 | **사람** |
| `REORG_RESTORED:` | `PAID` | 확정이 뒤집혀 되돌림 | 확인 |
| `REORG_UNRECOVERABLE:` | `COMPLETED` | 뒤집혔는데 되돌리면 음수 | 🔴 **긴급** |

`MANUAL_ACTION_REQUIRED` 배열을 함께 두고 **운영 질의를 그 배열에서 파생시킨다.** 접두사를 추가하고 배열에 안 넣으면 통합 테스트가 잡는다.

⚠️ `MINT_SEND_UNKNOWN`(전송 거절)과 `MINT_UNCONFIRMED`(채굴 추적)는 **의미가 가깝지만 둘로 둔다** — 전자는 노드가 받지 않았고 후자는 받았다. 조치 판단이 갈린다.

### 4-7. 환경변수 3개

| 변수 | 기본값 | 왜 |
|---|---|---|
| `CHARGE_REMINT_MAX_ATTEMPTS` | **3** (정책 §5-3) | 기본값을 둔다. 틀려도 조용한 오작동이 아니다 — 짧으면 수동 확인 표시가 일찍 붙고(`PAID` 유지라 유실 없음), 길면 노드를 더 두드린다 |
| `CHARGE_RECOVERY_POLL_MS` | **60000** | 분 단위 임계를 보는 루틴이다. 인출 복구와 같은 값 |
| `REORG_WATCH_BLOCKS` | **500** | ⚠️ **임의의 값이다.** Amoy 2초 블록 ≈ 17분.[^blocktime] **P1 이 들어오면 `finalized` 경계로 대체되어 정확해지고 이 변수는 사라진다** |

[^blocktime]: 🔴 **사후 정정** — Amoy 블록 타임은 2초가 아니라 **1초**다([370](../../result/backend/S15P21A503-370-amoy-bet-send-margin.md) §2-2 실측). 따라서 500블록은 약 **8분**이다. 값은 바꾸지 않았다 — 기준이 벽시계가 아니라 확정 깊이 대비 비율이기 때문이다. 결과 문서 §4-3 참고.

**①의 *"오래됨"* 판정에는 새 변수를 만들지 않고 `CHARGE_REMINT_AFTER_MINUTES` 를 재사용한다** — 그 값의 뜻이 *"이만큼 지나도 확정 안 되면 정상이 아니다"* 이고 판별 임계도 같은 질문이다.

### 4-8. C2 — `.env.example` 한 줄

```diff
- # CHAIN_CONFIRMATIONS=5
+ # CHAIN_CONFIRMATIONS=64
```

지금 Amoy 설정 5블록은 약 10초의 **확률적** 최종성이다. Polygon 메인넷에 157블록 재조직 전례가 있고 Amoy 는 검증자가 더 적다. 64블록(약 2분)으로 올려도 **사용자는 못 느낀다** — Soft 로 이미 베팅 중이고 인출만 2분 늦어진다(정책이 대기 시간 제약을 없앤 결과다).

⚠️ **`.env.example` 은 예시일 뿐이다.** 실제 배포 환경 변수는 인프라 담당이 바꿔야 한다 — 결과 문서에 통보 항목으로 적는다.

---

## 5. 하지 않을 것

| 항목 | 왜 |
|---|---|
| **357 워커의 전송 논리 변경** | 손대는 것은 시도 카운트와 후보 조회 한 줄뿐. 그 이상은 357 의 완료 기준을 되돌릴 위험이다 |
| **`bets` 테이블 직접 갱신** | 티켓 제약. `clawbackSoft` → `releaseReservation` 경로만 쓴다. 정지 상태 판정의 `claimTxHash` 조회는 **읽기 전용** |
| **`relayer/` · 인출 파일 수정** | 같은 제약 |
| **`transfer.ts` 수정** | 358 소유. 금액 불일치 때 *"연결하지 않는다"* 는 판단을 바꾸지 않는다 — 359 는 그 결과로 남은 줄을 접는다 |
| **`mint-finality.service.ts` 수정** | 358 소유. `REORGED` 를 *"경고만"* 으로 둔 결정을 그대로 두고 359 가 자기 스캔으로 집는다. **처방이 갈라지지 않는다** — 확정은 358 만, 회수·되돌림은 359 만 |
| **`finality.decision.ts` · `rpc-finality.adapter.ts` 수정** | **P1 티켓.** 확정 규칙 변경은 359 의 완료 기준과 무관하고 358 의 스펙 7건이 내 diff 에 섞인다 |
| **베팅·인출·수령의 재조직 복구** | **P3 티켓.** 다른 파트의 처방을 모르는 채로 뼈대를 짜면 나중에 안 맞는다 |
| **`RECONCILE_MISATTRIBUTED` 자동 교정** | 357 이후 **도달 불가능한 레거시 경로**다(`txHash` 조회가 항상 먼저 맞는다). 자동으로 잔액을 줄 사이에서 옮기는 것은 위험 대비 이득이 없다. **운영 교정 절차를 결과 문서에 SQL 로 적는다** |
| **대사 불일치 자동 교정** | §4-2 ③ 의 이유 |
| **실제 결제 환불 실행** | 정책 §5-2 — 모킹 PG 라 상대가 없다 |
| **`CHARGE_REMINT_AFTER_MINUTES` 에 기본값 부여** | 357 의 결정을 뒤집지 않는다 |
| **가스 재가격(같은 논스 재서명)** | 357 위험 2 가 후속 체인 전환 작업에 배정했다 |
| **관련 없는 dead code 제거** | `withdrawals.service.ts:760` 의 `truncate` 중복은 357 이 보고만 했다 |

---

## 6. 검증 — 단계 → 확인 방법

### 6-1. 다섯 분류 (완료 기준 *"구분한다"*)

| # | 단계 | 확인 |
|---|---|---|
| 1 | 결과 불명 → 보류 | 영수증 `null` → `PAID` 유지 · `softBalance` **불변** · `reservedSoft` **불변** · `clawbackSoft` 의 raw 문장 **미호출** |
| 2 | 확정 실패(revert) → 회수 | `status = 0` → `FAILED` · `REFUND_REQUIRED:` 로 시작 · `softGranted = 0` · Soft 감소 |
| 3 | 확정 실패 → **의존 베팅 예약 해제** | 그 Soft 로 접수한 베팅 → `REJECTED` · `reservedSoft = 0` (실 DB) |
| 4 | **`reservedSoft = 0` 인 베팅은 안 건드린다** (354 확정 사항) | 전송 중 베팅을 함께 심고 회수 → `QUEUED` **불변** |
| 5 | 지갑 불일치 → 확정 실패 | `mint.to ≠ 지갑` → `FAILED` + 긴급 경고 |
| 6 | 금액 불일치 → 확정 실패 | `mint.value ≠ amount` → 같음 |
| 7 | 장기 지연 → 수동 확인 | 상한 초과 → `PAID` 유지 · Soft 유지 · `MANUAL_REVIEW` · **워커 1차가 그 줄을 안 집는다** |
| 8 | 일시 실패는 안 건드린다 | `mintRawTx` 있고 임계 미경과 → 359 가 **아무것도 하지 않는다** |
| 9 | 인덱서 지연 → 대사 경고 | `status = 1` · 일치 · 좌표 미소유 → `RECONCILE_INDEXER_LAG` · 상태 불변 |
| 10 | 오귀속 탐지 | `status = 1` · 일치 · **다른 줄이 좌표 소유** → `RECONCILE_MISATTRIBUTED` · 상태 불변 |

### 6-2. 재조직 (완료 기준 *"후속 베팅·인출까지 확인해 보류·복구"*)

| # | 단계 | 확인 |
|---|---|---|
| 11 | **블록 단위 판정** | 한 블록에 충전 5건 → `FinalityPort.check` 호출이 **1회** |
| 12 | `PAID` 재조직 줄이 대기열을 막지 않는다 | 재조직 20건 + 정상 1건 → 359 → 358 틱 → **정상 줄이 확정된다** (358 위험 4-A 가 닫혔음의 증거) |
| 13 | 좌표 재연결 | 같은 `txHash` 의 새 `chain_events` 줄을 심고 359 → 충전 줄의 `logIndex`·`blockNumber` 가 갱신되고 358 이 확정한다 |
| 14 | 재연결 대상이 없으면 영수증 판별 | 새 줄 없음 + `status = 0` → 확정 실패 |
| 15 | `COMPLETED` 재조직 되돌림 | `blockHash` 를 바꿔 심고 틱 → `PAID` · `hard −= V` · `soft += V` · `softGranted = V` |
| 16 | 후속 베팅·인출 보류 | 15 뒤 `hardReserved > hardBalance` → **자동으로 베팅을 죽이지 않고** 보류 표시 + 경고 |
| 17 | **음수면 안 되돌린다** (§10-4) | Hard 를 소비한 뒤 재조직 → 잔액 **불변** · `REORG_UNRECOVERABLE:` · 긴급 로그 |

### 6-3. 대사 (완료 기준 *"누락을 탐지"*)

| # | 단계 | 확인 |
|---|---|---|
| 18 | 정지 상태가 아니면 **대사하지 않는다** | `PAID` 충전 있음 / `hardReserved > 0` / `softReserved > 0` / 수령 대기 — 각각에 `balanceOf` **미호출** |
| 19 | 정지 상태 + 일치 → 조용하다 | 경고 0 · `reconciledAt` 갱신 |
| 20 | 정지 상태 + 불일치 → 경고 | `RECONCILE_BALANCE_MISMATCH:` + 차이 금액 · **잔액 불변** |
| 21 | 같은 사람을 반복해서 안 묻는다 | 두 번째 틱에서 `balanceOf` 호출 0 |

### 6-4. 멱등·중복 (완료 기준 *"중복 민팅·잔액 유실 방지"*)

| # | 단계 | 확인 |
|---|---|---|
| 22 | 같은 틱 두 번 | 잔액이 **한 번만** 움직인다 |
| 23 | 스케줄러 중복 진입 | `isRunning` 이 겹친 틱을 버린다 |
| 24 | **복구가 재민팅하지 않는다** | 359 의 전 경로에서 `signMint` · `broadcast` 호출 **0회** |
| 25 | 워커와 후보가 수렴한다 | 359 가 접은 줄이 워커의 두 통과 후보에서 빠진다 |

### 6-5. 음성 시험 — 가드가 실제로 잡는지

| 주입할 버그 | 실패해야 하는 검증 |
|---|---|
| 회수 조건을 `status = QUEUED` 로 넓힌다 | 4 |
| 상한 초과 제외를 지운다 | 7 |
| 영수증 `null` 을 실패로 읽는다 | 1 |
| 되돌림에서 `softGranted` 복원을 지운다 | 15 |
| 음수 가드를 지운다 | 17 |
| 정지 상태 판정에서 `hardReserved = 0` 을 뺀다 | 18 |

### 6-6. 정적 검사 (MR 직전 각 1회)

`pnpm lint` · `pnpm typecheck` · `pnpm depcruise`(`balance-must-stay-leaf` 유지 확인) · `pnpm --filter be exec jest` · e2e.

⚠️ 루트 `pnpm typecheck` 는 `contracts` 의 `dotenv` 미설치로 실패하는 **기존 환경 문제**가 있다(357 §7-1). `be`·`@app/shared`·`fe` 를 필터로 돌려 확인하고 결과 문서에 적는다.

---

## 7. 파생 티켓 · 통보

### 7-1. 이예준 티켓 2건

| | 제목 | 우선순위 · SP | 359 와의 관계 |
|---|---|---|---|
| **P1** | `[BE] 최종 확정 판정을 finalized 블록 태그 기반으로 전환` | High · 2 | **병렬 가능.** `FinalityPort` 인터페이스가 안 바뀌어 359 코드에 영향이 없다. 먼저 머지되면 359 가 `REORG_WATCH_BLOCKS` 를 **안 만든다** |
| **P3** | `[BE] 블록 단위 재조직 감지를 도메인 공용으로 승격` | Medium · 3 | **359 머지 후 착수** (`blocks` 링크). P3 가 들어 올릴 대상을 359 가 만든다 |

**359 는 ②의 감지부를 처방과 분리해서 짠다** — P3 가 그대로 들어 올릴 수 있게 한다.

### 7-2. 통보할 것

| 받는 쪽 | 무엇 |
|---|---|
| **이예준** | `ChainPort.balanceOf` 를 359 에서 추가했다(C1). 순수 추가라 기존 호출자 영향 0이고 `mock-chain.adapter.ts` 에도 구현을 넣는다 |
| **이예준 (362 FE)** | `PAID` 인데 `failReason` 이 있는 줄이 늘어난다. **사용자에게 내부 문자열을 노출하지 말고 분류로 보여야 한다** — §4-6 표의 *조치* 열이 그 분류다 |
| **인프라** | Amoy 배포 환경의 `CHAIN_CONFIRMATIONS` 를 5 → 64 로 올려야 한다. `.env.example` 만 바꿔서는 배포에 반영되지 않는다 |
| **336 문서** | §2 의 기각 사유 1·5 가 357 이후 무효화됐다. 정정 필요 — §2-4 참고 |

---

## 8. 남은 위험 · 못 채울 기준

| # | 항목 | 왜 |
|---|---|---|
| 1 | **로컬에서 실제 재조직을 검증할 수 없다** | Hardhat 에 갈래가 없다. `chain_events` 를 직접 심어 모사한다 — 실체인 동작은 미검증으로 남는다 |
| 2 | **재조직 감시 창이 임의의 값이다** | `REORG_WATCH_BLOCKS=500` 보다 깊은 재조직은 못 잡는다. **P1 이 들어오면 정확해진다** |
| 3 | **다른 도메인(베팅·인출·수령)의 재조직 복구가 없다** | P3 · 363 |
| 4 | **대사가 원장에 줄이 없는 불일치는 못 잡는다** | 관리자 키를 시스템 밖에서 쓰거나 DB 를 복구해 줄이 사라진 경우. 코드가 고칠 수 있는 것이 아니다 |
| 5 | **`RECONCILE_MISATTRIBUTED` 에 자동 교정이 없다** | 도달 불가능한 레거시 경로. 운영 절차로 남긴다 |
| 6 | **`mint` 로그 파싱이 실 노드에서 미검증** | `rpc-admin-tx.adapter.ts` 의 새 경로는 목으로만 덮인다. 357 위험 5 와 같은 성질 |
| 7 | **스케줄러가 다섯이 된다** | indexer · mint-finality · charge-mint · withdrawal-recovery · **charge-recovery**. 부하는 작지만 359 와 358 이 같은 `REORGED` 판정을 각자 내린다 — 판정은 싸고 처방이 다르므로 그대로 둔다 |

---

> 사용자 확인을 받았고(2026-09-10) 구현에 들어간다. 위 15개 결정에서 벗어나는 변경이 필요해지면 이 문서를 먼저 고치고 알린다.
