# [S15P21A503-359] 미확정 충전의 장애 복구 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-359](https://ssafy.atlassian.net/browse/S15P21A503-359) — `[BE] 미확정 충전의 장애 복구 구현` |
| **상위 에픽** | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) — `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| **브랜치** | `feature/S15P21A503-359-charge-failure-recovery` |
| **담당** | 이정태 (BE) · SP 5 |
| **계획서** | [`docs/plan/backend/S15P21A503-359-charge-failure-recovery.md`](../../plan/backend/S15P21A503-359-charge-failure-recovery.md) |
| **정책 정본** | [`S15P21A503-354`](S15P21A503-354-soft-hard-balance-policy.md) §3-3 · §5 · §7-1 · §9-4 · §10-4 |
| **직전 티켓** | [356](S15P21A503-356-charge-soft-grant.md) 선지급 · [357](S15P21A503-357-charge-mint-worker.md) 비동기 전송 · [358](S15P21A503-358-mint-finality-hard-balance.md) 확정 전환 |
| **파생 티켓** | [430](https://ssafy.atlassian.net/browse/S15P21A503-430) `finalized` 전환 · [431](https://ssafy.atlassian.net/browse/S15P21A503-431) 재조직 감지 공용화 — 둘 다 이예준 |
| **결과** | **충전 원장에 "아무도 집지 않는 줄"이 없어졌다.** 356·357·358 이 각자 *"내 범위가 아니다"* 라고 적고 넘긴 여섯 모양을, 체인에 **직접 물어서** 다섯 분류로 가른다. 이 서비스는 **체인에 아무것도 보내지 않는다** — 읽고 판정하고 원장만 고친다. |

---

## 완료 기준 대조

| # | 티켓이 요구한 것 | 상태 | 어디서 |
|---|---|---|---|
| 1 | 일시 실패 · **확정 실패** · **결과 불명** · **장기 지연** · **재조직**을 구분한다 | ✅ | [§3-1](#3-1-reclassifystranded--체인에-직접-물어본다) · [§3-4](#3-4-resolvereorged--줄이-아니라-블록을-판정한다) · 검증 1~10 |
| 2 | **결과 불명은 Soft · 예약을 보류**하고 체인 추적 후 판단 | ✅ | [§3-2](#3-2-null-에서-아무-결론도-내리지-않는다) · 검증 1 |
| 3 | 확정 실패는 **의존 베팅 예약 해제 · Soft 회수** | ✅ | [§3-3](#3-3-확정-실패는-한-트랜잭션에서-접고-걷는다) · 검증 2·3·4 |
| 4 | 결제 재시도/환불 상태를 **일관되게 기록** | ✅ | [§3-7](#3-7-charge-fail-reasonts--사유가-2차-상태-머신이다) · 검증 F1 |
| 5 | **원장 · 체인 대사로 누락을 탐지** | ✅ | [§3-5](#3-5-reconcilebalances--정지-상태에서만-묻는다) · 검증 18~21 |
| 6 | **중복 민팅 · 잔액 유실 방지** | ✅ | [§3-6](#3-6-이-서비스는-체인에-아무것도-보내지-않는다) · 검증 22~25 |
| 7 | 전송된 베팅의 결과가 불명하면 **예약을 반환하지 않는다** | ✅ | [§3-3](#3-3-확정-실패는-한-트랜잭션에서-접고-걷는다) `reservedSoft > 0` 한정 · 검증 4 |
| 8 | 재조직 시 **후속 베팅 · 인출까지 확인해 보류 · 복구** | ⚠️ 부분 | [§3-4](#3-4-resolvereorged--줄이-아니라-블록을-판정한다) — 충전만. 베팅·인출 자체의 재조직 복구는 [431](https://ssafy.atlassian.net/browse/S15P21A503-431)·363 |
| — | **멱등적 예약 해제 경로 사용** (360 담당과 합의) | ✅ | `clawbackSoft` → `releaseReservation` 만 쓴다. `bets`/`relayer`/인출 파일 **0줄 수정** |
| — | 356/357 흐름에 **순차 통합** | ✅ | [§2-2](#2-2-흐름--복구가-어디에-끼어드나) — 별도 스케줄러, 워커와 후보가 수렴한다 |

🔴 **8번만 부분 충족이다.** 충전의 재조직은 감지·복원까지 하지만, 그 결과로 `hardReserved > hardBalance` 가 된 **후속 베팅·인출은 "보류 표시 + 경고"까지만** 한다 — 자동으로 죽이지 않는다. 이유는 [§3-4](#3-4-resolvereorged--줄이-아니라-블록을-판정한다), 남은 몫은 [§7-3](#7-3-남은-위험) 위험 3.

---

## §0 개념 정리 — 다섯 단어

| 용어 | 뜻 |
|---|---|
| **낙오 줄 (stranded row)** | 세 정상 루틴(357 워커 1차·2차, 358 판정) 중 **어느 것도 후보로 집지 않는** 충전 원장 줄. 이 티켓이 존재하는 이유다 |
| **영수증 (receipt)** | `eth_getTransactionReceipt` 의 결과. **`status`(0=되돌려짐 / 1=성공)와 로그**를 담는다. 없으면 `null` |
| **정지 상태 (quiescent)** | 그 사용자에게 **진행 중인 흐름이 하나도 없는** 상태. 이때만 `hardBalance = balanceOf(지갑)`(불변식 I7)이 성립한다 |
| **재조직 (reorg)** | 이미 관측한 블록이 체인에서 빠지고 다른 블록이 그 높이를 차지하는 일. **같은 높이인데 `blockHash` 가 다르다** |
| **좌표** | `chainId` · `blockNumber` · `logIndex` 세 칸. 원장 줄이 체인의 어느 로그에 대응하는지 |

🔴 **`logIndex` 는 블록 단위 색인이다.** 재조직으로 같은 트랜잭션이 다른 블록에 다시 실리면 **값이 달라진다.** 이 사실 하나가 [§1-2](#1-2--재조직된-줄은-스스로-회복하지-못한다) 전체의 원인이다.

---

## §1 왜 이 작업이 필요했나

### 1-1. 아무도 집지 않는 줄이 여섯 모양 있었다

세 루틴이 `direction = CHARGE` 원장 줄을 나눠 집는다.

| 줄의 모양 | 집는 곳 |
|---|---|
| `PAID` · `mintRawTx` NULL · `txHash` NULL | 357 워커 2차 — 서명 → 영속화 → 브로드캐스트 |
| `PAID` · `mintRawTx` 있음 · 임계 경과 | 357 워커 1차 — **같은 바이트** 재브로드캐스트 |
| `PAID` · 좌표 3칸 · 현재 체인 | 358 확정 판정 — `FINAL` → `COMPLETED` |

**나머지가 전부 낙오였다.**

| # | 낙오한 줄 | 어떻게 생기나 | 359 이전의 결말 |
|---|---|---|---|
| **L1** | `PAID` · `txHash` 있음 · `logIndex` NULL · 오래됨 | 민팅이 revert 됐다. **되돌려진 트랜잭션은 로그를 남기지 않는다** | 357 워커가 **영원히 재브로드캐스트**. 사용자 돈이 무기한 묶인다 |
| **L2** | 같은 모양 (지갑·금액 불일치) | `transfer.ts` 가 **연결을 거부**한다 | 경고 로그뿐. 어느 루틴도 안 집는다 |
| **L3** | `PAID` · 좌표 3칸 · 판정이 `REORGED` | 그 높이에 다른 블록이 들어왔다 | 358 이 **경고만** 남긴다. 다시 확정될 수 없어 **판정 대기열 선두를 영구히 막는다** |
| **L4** | `PAID` · `txHash` 있음 · `mintRawTx` NULL | 356 이 만든 이관 이전 줄 | 357 이 **의도적으로** 두 통과 모두에서 제외했다 |
| **L5** | `PAID` 가 오래 지속 · 재브로드캐스트 반복 | 체인이 오래 죽어 있다 | 시도 상한이 **없었다** |
| **L6** | `COMPLETED` 인데 그 블록이 사후 재조직됨 | 확정 후 재조직 | **감지 자체가 없다** |

L1·L2·L4 는 모양이 같다 — 원장만 봐서는 구분되지 않는다. 그래서 **체인에 물어봐야 했다.**

### 1-2. 🔴 재조직된 줄은 스스로 회복하지 못한다

계획 단계에서 *"인덱서가 다시 읽으면 알아서 붙지 않나"* 를 확인했다. **붙지 않는다.** 코드를 읽어 확인한 사실이다.

```text
① 재조직 → 블록 X 가 사라진다. 민팅 트랜잭션은 멤풀로 돌아간다
② 다른 블록 Y 에 다시 채굴된다
③ 인덱서가 Y 를 읽는다 → chain_events 에 새 줄이 들어간다
     logIndex 는 블록 단위 색인이라(ethers v6 `log.index`,
     rpc-chain.adapter.ts:252) 값이 달라 유니크 키가 겹치지 않는다 → 삽입된다
④ transfer.ts 의 findCharge 가 짝을 찾는다
     → 두 조회 모두 `logIndex: null` 을 요구한다 (transfer.ts:165 · 195)
     → 그 충전 줄은 ①의 낡은 좌표를 들고 있으므로 짝이 없다
⑤ 이벤트는 소비됐고 커서는 전진했다. 같은 이벤트는 두 번 오지 않는다
⑥ 358 의 판정은 낡은 좌표로 조인 → 낡은 blockHash → 영원히 REORGED
```

**359 가 개입하지 않으면 그 줄은 영구히 대기열 선두에 남고, 체인에는 토큰이 실재하므로 불변식 I7(`hardBalance = balanceOf`)도 깨진 채로 있다.**

### 1-3. 🔴 336 이 "영수증 판별"을 기각했었다 — 왜 지금은 되는가

[336 결과 문서](S15P21A503-336-tx-failure-classification.md) §2 의 제목이 **"원래 해법을 채택하지 않은 이유 — 보존용"** 이고, 거기서 기각한 해법이 *"`txHash` 를 확보해 조회로 판정한다"* — **359 가 하는 그것이다.** 리뷰에서 반드시 나올 지점이라 정면으로 적는다.

| 336 의 기각 사유 | 359 에서 |
|---|---|
| 1 서명 전에 터지면 `txHash` 가 없다 | ✅ 여전히 맞다. **그 줄들은 영수증을 안 물어본다** — 이미 확실 실패로 분류돼 있다 |
| 2 `NONCE_CONFLICT` 은 조회가 무의미 | ✅ 맞다. 359 는 그 줄을 안 집는다 |
| **3 `null` 이 "안 보냈다"와 "pending"을 구분 못 한다** | 🔴 여전히 맞다. **그런데 359 는 `null` 에서 아무 결론도 내리지 않는다** — *"결과 불명 → 보류"* 다. 구분할 필요 자체가 없다 |
| **4 공개 RPC 의 `null` 은 거짓일 수 있다** (로드밸런싱) | 🔴 여전히 맞다. **그리고 무해하다** — 거짓 `null` 도 보류로 떨어진다 |
| 5 `send()` 를 분해해야 하고 비용이 크다 | ❌ **무효화됐다.** 357 이 이미 `signMint` / `broadcast` 로 분해했다 |

```text
336 이 기각한 것    null → "안 갔다" → 신규 논스 재민팅 → 🔴 이중 민팅
359 가 하는 것      null → "모른다"  → 보류 · 같은 바이트 재전송 → 안전
                    status = 0 → 확정 실패          ← 336 이 다루지 못했다
                    status = 1 + 로그 대조 → 판별   ← 336 이 다루지 못했다
```

🔴 **핵심은 이것이다.** 336 이 두려워한 것은 `null` → *"안 갔다"* → **신규 논스 재민팅**인데, 357 이후 재전송은 **같은 바이트**라 이중 민팅이 원리적으로 불가능하다. 위험의 근원이 사라졌으므로 판별 수단을 다시 쓸 수 있다.

그리고 **`null` 이 아닌 응답은 로드밸런싱과 무관하게 신뢰할 수 있다.** 노드가 영수증을 돌려줬다는 것은 그 노드가 그 블록을 갖고 있다는 뜻이고, 노드는 영수증을 지어내지 않는다. 그 블록이 나중에 뒤집히는 위험은 `blockHash` + 확정 판정이 따로 잡는다.

> ⚠️ **336 결과 문서의 §2 는 정정이 필요하다** — 기각 사유 1·5 가 357 이후 무효다. 그 문서는 이 티켓 범위가 아니라 손대지 않았다([§7-4](#7-4-다른-파트--후속에-알릴-것)).

---

## §2 구조 — 무엇이 어디에 생겼는가

### 2-1. 파일 트리

```text
be/
├── prisma/
│   ├── schema.prisma                                (수정) mintAttempts · users.reconciledAt
│   └── migrations/20260910010847_charge_recovery/   (신규) ADD COLUMN 둘
├── src/
│   ├── balance/
│   │   └── ledger.ts                                (수정) ★ revertToSoft · isQuiescent · markReconciled
│   ├── clients/chain/
│   │   ├── admin-tx.port.ts                         (수정) ★ MintReceipt · getMintReceipt
│   │   ├── chain.port.ts                            (수정) ★ balanceOf        ← 공용 포트 · 통보 대상
│   │   └── adapters/
│   │       ├── rpc-admin-tx.adapter.ts              (수정) 영수증 조회 + Transfer 로그 파싱
│   │       ├── mock-admin-tx.adapter.ts             (수정) 영수증 주입
│   │       ├── rpc-chain.adapter.ts                 (수정) balanceOf
│   │       └── mock-chain.adapter.ts                (수정) balanceOf (미주입이면 reject)
│   ├── common/config/env.schema.ts                  (수정) 환경변수 3개
│   └── modules/point-transactions/
│       ├── charge-recovery.service.ts               (신규) ★★ 764줄 — 판별 · 재조직 · 대사
│       ├── charge-recovery.service.spec.ts          (신규) 27건
│       ├── charge-recovery.scheduler.ts             (신규) 96줄
│       ├── charge-fail-reason.ts                    (수정) ★ 사유 정본 9개 + 운영 목록
│       ├── charge-fail-reason.spec.ts               (신규) 분류 누락 가드 4건
│       ├── charge-mint.worker.ts                    (수정) 시도 카운트 · 상한 제외
│       ├── point-transactions.service.ts            (수정) 접두사 상수화 2곳
│       └── point-transactions.module.ts             (수정) 등록 + FinalityModule
├── test/charge-recovery.integration-spec.ts         (신규) 19건 · 실 DB
└── .env.example                                     (수정) 변수 3개 + Amoy 확정 마진
```

**신규 5 · 수정 19 · 순증 약 3,020줄**(코드 860 · 테스트 1,265 · 문서·주석 나머지).

### 2-2. 흐름 — 복구가 어디에 끼어드나

```text
                      ┌─ 3초 루프 ─────────────────────────┐
결제 검증 ─→ Soft 선지급 (356)                              │
                      │  ChargeMintWorker (357)             │
                      │   1차: 같은 바이트 재전송  ─┐        │
                      │   2차: 서명 → 영속화 → 전송 ─┴→ 체인 │
                      └────────────────────────────────────┘
                      ┌─ 3초 루프 ─────────────────────────┐
인덱서 → chain_events → transfer.ts → 좌표 연결              │
                      │  MintFinalityService (358)          │
                      │   FINAL → COMPLETED · Hard 전환      │
                      └────────────────────────────────────┘
                      ┌─ 60초 루프 ── 359 가 만든 것 ───────┐
                      │  ChargeRecoveryService              │
                      │   ① reclassifyStranded  → L1·L2·L4·L5│
                      │   ② resolveReorged      → L3·L6      │
                      │   ③ reconcileBalances   → 누락 탐지   │
                      └────────────────────────────────────┘
```

**왜 357 워커에 합치지 않고 별도 루프인가.** 전송은 사용자가 기다리는 지연이라 3초여야 하고, 복구는 분 단위 임계를 넘긴 줄만 집으면서 매 틱 체인에 여러 번 묻는다(영수증 · 블록 판정 · 잔액). 한 루프에 합치면 둘 중 하나가 잘못된 주기로 돈다.

> ⚠️ 357 이 옛 `CHARGE_RECOVERY_POLL_MS` 를 `CHARGE_MINT_POLL_MS` 로 바꿔 없앴는데, **이 티켓이 같은 이름을 다시 만들었다.** 그때는 전송과 복구가 한 루프였고 지금은 둘이다 — `.env.example` 에 그 사실을 적어 뒀다.

### 2-3. 후보가 357 워커와 다투지 않는다

357 의 결정 #3 이 *"두 루틴이 같은 후보 집합을 다투면 이중 민팅이 우리 코드 두 개 사이에서 난다"* 를 경고했다. 359 의 판별 후보(`txHash` 있음 · `logIndex` NULL)는 **워커 1차와 겹친다.** 그런데 사고가 되지 않는다.

| | 워커 1차가 하는 일 | 359 가 하는 일 |
|---|---|---|
| 체인에 쓰기 | 같은 바이트 재브로드캐스트 — **몇 번 불려도 트랜잭션이 하나** | **없다** (`signMint`·`broadcast` 호출 경로가 0개) |
| 원장 쓰기 | `mintAttempts` 증가 | 상태·`failReason` |
| 수렴 | 359 가 `FAILED` 로 접으면 → 워커의 `status: PAID` 조건에서 빠진다 | 워커가 채굴에 성공하면 → `logIndex` 가 차서 359 후보에서 빠진다 |

**경쟁의 결과가 언제나 수렴한다.** 이것을 회귀 테스트로 고정했다(검증 24·25).

---

## §3 코드 — 무엇을 왜 그렇게 썼는가

### 3-1. `reclassifyStranded` — 체인에 직접 물어본다

**후보**: `PAID` · `chainId` 일치 · `txHash != null` · `logIndex == null` · `updatedAt <= now − CHARGE_REMINT_AFTER_MINUTES`

원장만 봐서는 셋이 구분되지 않는다.

```text
PAID · txHash 있음 · logIndex NULL
  ├─ 민팅이 거절당했다        → 접고 환불해야 한다
  ├─ 금액이 다르게 나갔다     → 접고 환불 + 긴급 경고
  └─ 인덱서가 아직 못 읽었다  → 아무것도 하면 안 된다   ← 여기서 접으면 사고
```

**그래서 영수증을 묻는다. 그것이 이 단계 전부다.**

```text
getMintReceipt(txHash)
  ├─ null                     → 결과 불명. 보류
  │                             시도 상한 초과면 MINT_DELAY_MANUAL_REVIEW + 사람 호출
  ├─ status = 0               → 확정 실패 → FAILED + REFUND_REQUIRED + clawbackSoft
  └─ status = 1
       ├─ mint === null       → 있을 수 없다. 경고만 (상태 안 바꿈)
       ├─ mint.to ≠ 지갑      → 확정 실패 + 🔴 긴급 경고 (관리자 키 오사용 의심)
       ├─ mint.value ≠ amount → 확정 실패 + 🔴 긴급 경고
       └─ 일치
            ├─ 그 좌표를 다른 줄이 갖고 있다 → RECONCILE_MISATTRIBUTED (자동 교정 없음)
            └─ 아무도 안 갖고 있다           → RECONCILE_INDEXER_LAG
```

**새 임계 변수를 만들지 않았다.** `CHARGE_REMINT_AFTER_MINUTES` 의 뜻이 *"이만큼 지나도 확정 안 되면 정상이 아니다"* 이고, 판별 임계도 정확히 같은 질문이다.

### 3-2. `null` 에서 아무 결론도 내리지 않는다

완료 기준 2(*"결과 불명은 Soft·예약을 보류"*)를 지키는 지점이다.

```ts
if (receipt === null) {
  if (row.mintAttempts >= this.maxAttempts) {
    // 🔴 Soft 를 회수하지 않는다. 지연은 실패의 증거가 아니고, 걷으면 늦게 채굴된
    // 민팅이 잔액 없이 확정된다. 자동 재시도만 멈추고 사람을 부른다 (정책 §5-3).
    await this.markReason(row.id, `${MINT_DELAY_MANUAL_REVIEW} ...`);
    result.delayed += 1; result.alerts += 1;
    return;
  }
  await this.markReason(row.id, `${MINT_UNCONFIRMED} ...`);
  result.unconfirmed += 1;
  return;
}
```

🔴 **장기 지연에서도 Soft 를 회수하지 않는다.** 계획 단계에서 가장 반직관적이었던 결정이다 — 상한을 넘었으면 실패로 접고 싶어진다. 그런데 걷으면 **늦게 채굴된 민팅이 잔액 없이 확정된다.** 상한의 역할은 *"노드를 무의미하게 두드리는 것을 멈추고 사람을 부르는 것"* 이지 잔액 판단이 아니다.

### 3-3. 확정 실패는 한 트랜잭션에서 접고 걷는다

```ts
await this.prisma.$transaction(async (tx) => {
  await tx.pointTransaction.update({
    where: { id: row.id },
    data: { status: 'FAILED', failReason: truncate(reason), softGranted: 0n },
  });
  await clawbackSoft(tx, row.userId);
});
```

**갈라지면 `FAILED` 인데 Soft 가 남아 불변식 I3 이 깨진다** — 사용자는 결제도 실패했는데 베팅 가능액이 부풀어 있다.

🔴 **`bets` 를 직접 갱신하지 않는다.** 티켓 제약이다. `clawbackSoft` 하나가 회수와 LIFO 예약 해제를 함께 하고, 그 함수가 `releaseReservation` 을 경유한다 — 360 담당과 합의된 멱등 경로다. 이 티켓의 diff 에 `bets/` · `relayer/` · 인출 파일은 **한 줄도 없다**(스펙 파일의 포트 구현 추가는 제외).

**354 확정 사항도 그대로 지킨다** — 회수 후보는 `reservedSoft > 0` 인 베팅만, 부분 해제 없이 베팅 단위로 통째, 최근 건부터(LIFO). 전송됐지만 인덱싱 전인 베팅은 `reservedSoft = 0` 이 아니라 **예약을 그대로 들고 있으므로** 후보에서 자연히 빠진다(완료 기준 7).

### 3-4. `resolveReorged` — 줄이 아니라 블록을 판정한다

계획 초안은 줄마다 `FinalityPort.check` 를 불렀다. **블록 단위로 바꿨다.**

```text
경계  = getLatestBlockNumber() − REORG_WATCH_BLOCKS
후보  = SELECT DISTINCT blockNumber FROM chain_events
        WHERE chainId = 현재 체인 AND blockNumber > 경계

블록마다 FinalityPort.check() 를 한 번 부른다
  REORGED 인 블록 → 그 좌표로 충전 줄을 조인해 한 번에 집는다
     ├─ status = PAID      → relinkPending()
     └─ status = COMPLETED → revertConfirmed()
```

**같은 블록에 충전 10건이 들어 있으면 RPC 10회가 1회가 된다.** 재조직은 블록의 속성이지 줄의 속성이 아니므로, 줄마다 묻는 것은 같은 질문을 반복하는 것이었다.

**`relinkPending` (`PAID`)** — 같은 `txHash` 의 더 새로운 `chain_events` 줄이 있으면 좌표를 갱신한다(§1-2 의 ③이 만들어 둔 줄이다). 없으면 좌표를 지워 판별 단계로 되돌린다. **어느 쪽이든 대기열 선두가 뚫린다** — 358 위험 4-A 가 닫히는 지점이다.

**`revertConfirmed` (`COMPLETED`)** — `revertToSoft` 로 되돌리고 `COMPLETED → PAID` 로 낮춘다. 되돌림이 실패하면(음수) 트랜잭션 안에서 `UnrecoverableReorg` 를 던져 **롤백시킨다** — 상태만 바뀌고 잔액은 안 바뀌는 반쪽 상태를 만들지 않기 위해서다.

**후속 베팅·인출은 보류 표시까지만 한다.** 되돌림으로 `hardReserved > hardBalance` 가 되면 경고를 남기고 끝낸다.

> 정책 §5-1 ⑤ 가 *"재조직은 드물고 잘못 죽이면 되살릴 수 없다"* 고 적어 뒀다. 자동으로 베팅을 죽이면 되돌릴 방법이 없고, 그 베팅은 이미 체인에 나가 있을 수도 있다. **완료 기준 8 이 부분 충족인 이유가 이것이다** — 의도한 선택이고, 나머지는 [431](https://ssafy.atlassian.net/browse/S15P21A503-431)·363 의 몫이다.

### 3-5. `reconcileBalances` — 정지 상태에서만 묻는다

`hardBalance = balanceOf(지갑)`(불변식 I7)은 **진행 중인 흐름이 하나도 없을 때만** 성립한다. 그러지 않고 비교하면 정상 운영 중에도 매번 어긋나고, **돈을 다루는 시스템에서 오경보는 무경보만큼 나쁘다.**

```text
정지 상태 = ⓐ PAID 충전이 없다        (채굴됐는데 확정 전인 민팅이 없다)
            ⓑ hardReserved = 0        (전송됐는데 인덱싱 전인 베팅·인출이 없다)
            ⓒ softReserved = 0        (대기 중인 베팅이 없다)
            ⓓ 수령 대기 상금이 없다   (bets.claimTxHash 있고 claimedAt NULL — 읽기만)
```

🔴 **ⓑ 가 이 판정의 핵심이다.** `consumeReservation` 은 **인덱서가 온체인 확정을 볼 때** 호출된다. 그래서 전송했지만 아직 인덱싱되지 않은 베팅·인출은 예약을 그대로 들고 있다 — **예약 두 칸이 곧 "진행 중" 표식이다.** 다른 파트의 테이블을 들여다보지 않고도 오경보 없는 판정이 나온다.

후보는 `reconciledAt IS NULL OR reconciledAt < users.updatedAt` 으로 좁히고 틱당 20명으로 제한한다 — **같은 사람을 매 틱 다시 묻지 않는다**(검증 21).

🔴 **불일치를 자동 교정하지 않는다.** 원인을 모르는 채로 잔액을 체인에 맞추면, 인덱서가 놓친 이벤트가 나중에 도착해 **두 번 반영된다.** 표시만 하고 그 사용자의 신규 선지급을 막는다.

### 3-6. 이 서비스는 체인에 아무것도 보내지 않는다

완료 기준 6(*"중복 민팅 방지"*)을 증명하는 방식이다. 논증이 아니라 **테스트로 고정했다** — 359 의 모든 경로를 돌린 뒤 목의 `signMint` · `broadcast` 호출이 **0회**인지 단정한다(검증 24). 나중에 누가 *"여기서 그냥 다시 보내면 되겠다"* 를 넣으면 그 테스트가 깨진다.

### 3-7. `charge-fail-reason.ts` — 사유가 2차 상태 머신이다

정책 §7-2 가 상태값을 `PAID`/`COMPLETED`/`FAILED` 로 동결했다. 그래서 **`failReason` 접두사가 사실상 2차 상태 머신**이다. 359 이전에는 상수가 `REFUND_REQUIRED` 하나뿐이고 나머지는 인라인 문자열이었다 — 357 이 경고한 상황이 이미 재발해 있었다.

| 접두사 | 상태 | 뜻 | 조치 |
|---|---|---|---|
| `REFUND_REQUIRED:` | `FAILED` | 결제는 받고 포인트는 못 줬다 | **환불** |
| `MINT_SEND_UNKNOWN:` | `PAID` | 노드가 전송을 거절. 재시도 중 | 없음 |
| `MINT_UNCONFIRMED:` | `PAID` | 전송됨. 채굴 추적 중 | 없음 |
| `MINT_DELAY_MANUAL_REVIEW:` | `PAID` | 시도 상한 초과 | **사람** |
| `RECONCILE_INDEXER_LAG:` | `PAID` | 체인은 성공인데 연결 안 됨 | 인덱서 점검 |
| `RECONCILE_MISATTRIBUTED:` | `PAID` | 크레딧을 다른 줄이 가져갔다 | **사람** ([§7-2](#7-2-운영-절차--reconcile_misattributed-교정)) |
| `RECONCILE_BALANCE_MISMATCH:` | `PAID` | `balanceOf` 와 어긋남 | **사람** |
| `REORG_RESTORED:` | `PAID` | 확정이 뒤집혀 되돌림 | 확인 |
| `REORG_UNRECOVERABLE:` | `COMPLETED` | 뒤집혔는데 되돌리면 음수 | 🔴 **긴급** |

`MANUAL_ACTION_REQUIRED` 배열을 함께 두고 **운영 질의를 그 배열에서 파생시킨다.** 자동으로 수렴하는 사유는 넣지 않았다 — 넣으면 운영이 볼 필요 없는 줄까지 매일 쌓인다.

🔴 **목록이 틀리면 조용히 사람을 안 부른다** — 실패한 충전이 아무도 모르는 채로 쌓인다. 그래서 `charge-fail-reason.spec.ts` 가 **모든 접두사가 두 분류(사람 / 자동 수렴) 중 정확히 하나에 드는지** 확인한다. 접두사를 추가하고 어느 쪽에도 안 넣으면 거기서 걸린다(검증 F1).

⚠️ **`MINT_SEND_UNKNOWN` 과 `MINT_UNCONFIRMED` 는 의미가 가깝지만 둘로 뒀다** — 전자는 노드가 **받지 않았고**, 후자는 **받았는데 결과를 모른다**. 조치 판단이 갈린다.

> `SOFT_LIMIT_EXCEEDED` 는 접두사가 **아니다.** `ledger.ts` 가 돌려주는 사유 문자열이고 `REFUND_REQUIRED:` **뒤에 붙는다.** 구현 중에 접두사로 잘못 넣었다가 되돌렸다.

### 3-8. `revertToSoft` — `confirmToHard` 의 역연산

```ts
const updated = await tx.$executeRaw`
  UPDATE "users"
     SET "hardBalance" = "hardBalance" - ${amount},
         "softBalance" = "softBalance" + ${amount}
   WHERE "id" = ${userId} AND "hardBalance" >= ${amount}`;
if (updated === 0) return false;   // 🔴 정책 §10-4 의 구멍을 여기서 닫는다
```

**판정과 갱신이 한 문장이다.** 읽고 나서 쓰면 동시 되돌림 둘이 같은 잔액을 보고 둘 다 통과해 음수가 된다 — 이 함수가 막으려는 바로 그 상태다.

**`WHERE hardBalance >= amount` 가 이 함수의 핵심이다.**

```text
민팅 1000 확정          hard = 1000
베팅 1000 온체인 확정    hard =    0   ← 나갔다. 코드가 못 돌린다
민팅 블록 재조직         hard −= 1000 → −1000
```

정책 §10-4 는 이 경우의 처방을 적어 두지 않았다 — *"후속 예약을 보류 대상으로 표시"* 는 음수를 되돌리지 못한다. **되돌리지 않고 사람을 부르는 쪽**을 골랐다. 나간 토큰은 어차피 코드가 회수할 수 없고, 오염된 잔액은 그 위의 모든 판정을 조용히 틀리게 만든다.

`ledger.ts` 는 depcruise 로 강제되는 leaf(`balance-must-stay-leaf`)다. 세 함수 모두 그 규칙 안에 들어간다 — 잔액 4칸을 쓰는 코드는 여전히 이 파일 하나뿐이다.

---

## §4 스키마 · 설정

### 4-1. `schema.prisma` — 컬럼 둘

```prisma
// PointTransaction
/** [CHARGE 전용] 이 민팅의 브로드캐스트 시도 횟수. CHARGE_REMINT_MAX_ATTEMPTS 와 비교한다 */
mintAttempts Int @default(0)

// User
/** 마지막으로 온체인 잔액과 대사한 시각. 같은 사람을 매 틱 다시 묻지 않기 위한 것 */
reconciledAt DateTime? @db.Timestamptz(3)
```

**둘 다 `ADD COLUMN` 이고 기본값이 있다.** 마이그레이션 `20260910010847_charge_recovery` 는 데이터 이관·수동 정리가 필요 없고 롤백은 `DROP COLUMN` 둘이다.

### 4-2. 시도 횟수는 **워커가** 센다

```text
워커 1차: 재브로드캐스트 직전 +1 (성공·실패 무관)
워커 2차: 최초 전송 시 1  — 식별 정보 UPDATE 에 함께 넣어 문장을 늘리지 않는다
워커 1차 후보 조회: mintAttempts: { lt: max } 추가   ← 없으면 상한이 아무 일도 안 한다
```

브로드캐스트를 실제로 부르는 곳이 357 워커뿐이다. **복구 서비스가 세면 *"몇 번 보냈나"* 가 아니라 *"몇 번 들여다봤나"* 가 된다.** 357 파일에서 바꾼 것은 이 셋뿐이고 전송 논리는 손대지 않았다.

`markReconciled` 는 raw UPDATE 를 쓴다 — Prisma 의 `@updatedAt` 이 함께 밀리면 다음 틱의 후보 조건(`reconciledAt < updatedAt`)이 항상 참이 되어 무한 재대사가 된다.

### 4-3. 환경변수 3개

| 변수 | 기본값 | 왜 |
|---|---|---|
| `CHARGE_REMINT_MAX_ATTEMPTS` | **3** (정책 §5-3) | 틀려도 조용한 오작동이 아니다 — 짧으면 수동 확인 표시가 일찍 붙고(`PAID` 유지라 유실 없음), 길면 노드를 더 두드린다 |
| `CHARGE_RECOVERY_POLL_MS` | **60000** | 분 단위 임계를 보는 루틴이다. 인출 복구와 같은 값 |
| `REORG_WATCH_BLOCKS` | **500** | ⚠️ **임의의 값이다.** Amoy 1초 블록 ≈ 8분. [430](https://ssafy.atlassian.net/browse/S15P21A503-430) 이 들어오면 `finalized` 경계로 대체되어 정확해지고 **이 변수는 사라진다** |

> 🔴 **계획 단계에서 Amoy 를 2초 블록으로 알고 있었는데 1초다.** [370](S15P21A503-370-amoy-bet-send-margin.md) §2-2 가 최근 20구간을 실측해 정정했고(전부 정확히 1s), develop 머지 과정에서 반영했다. **값 자체는 바꾸지 않았다** — `REORG_WATCH_BLOCKS` 의 의미 있는 기준은 벽시계가 아니라 **확정 깊이 대비 비율**(500 ÷ 64 ≈ 7.8배)이고 그 비율은 블록 타임과 무관하다. 바뀐 것은 문서에 적힌 환산값뿐이다(17분 → 8분).

### 4-4. Amoy 확정 마진을 5 → 64 로 올렸다

`.env.example` 의 주석 값이다. 5블록은 약 10초의 **확률적** 최종성이고, Polygon PoS 는 체크포인트 전까지 확률적이다 — 메인넷에 **157블록 재조직 전례**가 있고 Amoy 는 검증자가 더 적다. 이 판정으로 올린 Hard Balance 는 **인출의 유일한 근거**라, 뒤집힐 블록을 확정으로 읽으면 그 인출이 온체인에서 거절된다.

**64 로 올려도 사용자는 거의 못 느낀다** — 1초 블록이라 **약 64초** 늘 뿐이고, Soft/Hard 정책 덕분에 그 사이에도 이미 베팅 중이다. 늦어지는 것은 인출뿐이다. *확정 지연이 UX 제약이 아니게 된 것*이 그 정책의 효과다.

⚠️ **370 의 경고와 충돌하지 않는다.** 370 이 `.env.example` 에 *"반영이 느리다고 이 값을 건드리지 마라"* 를 적어 뒀는데, 그것은 **지연**에 관한 것이고(반영 10~15초의 주된 성분은 `INDEXER_POLL_MS` 다) 이 상향의 이유는 **재조직 안전성**이다. 축이 다르다 — 머지 시 두 서술을 모두 남겼다.

🔴 **이것은 스톱갭이다.** [430](https://ssafy.atlassian.net/browse/S15P21A503-430) 이 판정을 Polygon 의 `finalized` 블록 태그로 바꾸면 **milestone 기반 결정적 최종성(2~5초)** 이 되어 지금보다 빠르고 강해진다. 그때 이 값의 역할은 미지원 노드용 폴백으로 좁아진다.

⚠️ **`.env.example` 은 예시일 뿐이다** — 실제 Amoy 배포 환경변수도 함께 올려야 한다([§7-4](#7-4-다른-파트--후속에-알릴-것)).

---

## §5 계약 · 인접 티켓

### 5-1. 포트 둘이 늘었다

```ts
// AdminTxPort — 우리가 보낸 트랜잭션의 결과라 전송 포트가 맞다
export interface MintReceipt {
  blockNumber: bigint;
  blockHash: string;
  status: number;                                // 0 = 되돌려짐, 1 = 성공
  mint: { to: string; value: bigint } | null;    // Transfer(0x0 → to) 로그
}
getMintReceipt(txHash: string): Promise<MintReceipt | null>;

// ChainPort — 아무 계정의 잔액이라 조회 포트가 맞다
balanceOf(pointTokenAddress: string, account: string): Promise<bigint>;
```

**둘을 다른 포트에 둔 이유**는 소유 관계다. 영수증은 *"내가 보낸 그 트랜잭션"* 의 결과라 전송 포트의 것이고, `balanceOf` 는 *"아무 계정의 현재 잔액"* 이라 조회 포트의 것이다. 섞으면 관리자 지갑을 안 쓰는 코드가 `AdminTxPort` 를 주입받게 된다.

**어댑터에서 오류를 다루는 방식이 반대다.**

| | 실패 시 | 왜 |
|---|---|---|
| `getMintReceipt` | 삼키고 `null` | `null` = *"모른다"* 이고 359 는 거기서 결론을 안 낸다. 조회 실패도 모르는 것이라 같다 |
| `balanceOf` | **던진다** | 삼켜서 0 을 돌려주면 **모든 사용자가 불일치로 보인다** — 오경보를 만든다 |
| 목 `balanceOf` | 미주입이면 **reject** | 0 을 기본값으로 두면 테스트가 조용히 통과한다 |

### 5-2. 파생 티켓 2건 (이예준)

| 티켓 | 제목 | 우선순위 · SP | 관계 |
|---|---|---|---|
| [430](https://ssafy.atlassian.net/browse/S15P21A503-430) | `[BE] 최종 확정 판정을 finalized 블록 태그 기반으로 전환` | High · 2 | `relates to` — **병렬 가능.** `FinalityPort` 인터페이스가 안 바뀌어 359 코드에 영향이 없다. 들어오면 `REORG_WATCH_BLOCKS` 와 `CHAIN_CONFIRMATIONS=64` 가 둘 다 필요 없어진다 |
| [431](https://ssafy.atlassian.net/browse/S15P21A503-431) | `[BE] 블록 단위 재조직 감지를 도메인 공용으로 승격` | Medium · 3 | 359 `blocks` 431 — **359 머지 후 착수.** 431 이 들어 올릴 대상을 359 가 만들었다 |

**359 는 ②의 감지부(`findReorgedBlocks`)를 처방과 분리해서 짰다** — 431 이 그대로 들어 올릴 수 있다. 감지는 블록 목록만 돌려주고, 그 블록으로 무엇을 할지는 호출자가 정한다.

### 5-3. 358 의 코드는 한 줄도 안 바꿨다

358 이 `REORGED` 를 *"경고만"* 으로 둔 결정을 그대로 두고 359 가 자기 스캔으로 집는다. **처방이 갈라지지 않는다** — 확정은 358 만, 회수·되돌림은 359 만. 둘이 같은 판정을 각자 내리지만 판정은 싸고 처방이 다르다.

---

## §6 검증 결과

### 6-1. 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위) | ✅ **43 suite · 820건 전부 통과** |
| `pnpm --filter be exec jest --config test/jest-e2e.json` | ✅ **35 suite · 704건 통과** (3 suite · 29건 조건부 skip, 6 todo) |
| `charge-recovery.service.spec.ts` | ✅ **27건** |
| `test/charge-recovery.integration-spec.ts` (실 DB 5443) | ✅ **19건** |
| `charge-mint.worker.spec.ts` | ✅ **23건** (18 → 23, 시도 횟수 5건 추가) |
| `charge-fail-reason.spec.ts` | ✅ **4건** (분류 누락 가드) |
| `pnpm lint` | ✅ 통과 — 첫 실행에서 prettier 다수 + `no-unsafe-member-access` 3건이 걸려 정리했다 |
| `pnpm --filter be --filter @app/shared --filter fe typecheck` | ✅ 셋 다 통과 |
| `pnpm depcruise` | ✅ **위반 0** (270 모듈 · 1126 의존) — `balance-must-stay-leaf` 유지 |
| `prisma migrate dev` (5442) · `prisma migrate deploy` (5443) | ✅ `20260910010847_charge_recovery` |

⚠️ 루트 `pnpm typecheck` 는 `contracts` 의 `dotenv` 타입 해석 실패로 멈춘다. **357 §7-1 이 보고한 기존 환경 문제**이고 `contracts` 는 한 줄도 건드리지 않았다.

### 6-2. 완료 기준별로 무엇이 그것을 지키는가

**다섯 분류 (완료 기준 1)**

| # | 검증 | 어떻게 |
|---|---|---|
| 1 | 결과 불명 → 보류 | 영수증 `null` → `PAID` 유지 · `softBalance` **불변** · `reservedSoft` **불변** · 회수 raw 문장 **미호출** |
| 2 | 확정 실패(revert) → 회수 | `status = 0` → `FAILED` · `REFUND_REQUIRED:` 로 시작 · `softGranted = 0` · Soft 감소 |
| 3 | 확정 실패 → **의존 베팅 예약 해제** | 그 Soft 로 접수한 베팅 → `REJECTED` · `reservedSoft = 0` (실 DB) |
| 4 | **`reservedSoft = 0` 인 베팅은 안 건드린다** (354) | 전송 중 베팅을 함께 심고 회수 → `QUEUED` **불변** |
| 5 | 지갑 불일치 → 확정 실패 | `mint.to ≠ 지갑` → `FAILED` + 긴급 로그 |
| 6 | 금액 불일치 → 확정 실패 | `mint.value ≠ amount` → 같음 |
| 7 | 장기 지연 → 수동 확인 | 상한 초과 → `PAID` 유지 · Soft 유지 · `MANUAL_REVIEW` · **워커 1차가 그 줄을 안 집는다** |
| 8 | 일시 실패는 안 건드린다 | `mintRawTx` 있고 임계 미경과 → 359 가 **아무것도 하지 않는다** |
| 9 | 인덱서 지연 → 대사 경고 | `status = 1` · 일치 · 좌표 미소유 → `RECONCILE_INDEXER_LAG` · 상태 불변 |
| 10 | 오귀속 탐지 | `status = 1` · 일치 · **다른 줄이 좌표 소유** → `RECONCILE_MISATTRIBUTED` · 상태 불변 |

**재조직 (완료 기준 8)**

| # | 검증 | 어떻게 |
|---|---|---|
| 11 | **블록 단위 판정** | 한 블록에 충전 여러 건 → `FinalityPort.check` 호출이 **1회** |
| 12 | `PAID` 재조직 줄이 대기열을 막지 않는다 | 359 틱 후 좌표가 갱신·해제되어 358 이 다시 판정할 수 있다 |
| 13 | 좌표 재연결 | 같은 `txHash` 의 새 `chain_events` 줄을 심고 359 → `logIndex`·`blockNumber` 갱신 |
| 14 | 재연결 대상 없으면 좌표를 지운다 | 판별 단계로 되돌아간다 |
| 15 | `COMPLETED` 재조직 되돌림 | `blockHash` 를 바꿔 심고 틱 → `PAID` · `hard −= V` · `soft += V` · `softGranted = V` |
| 16 | 후속 베팅·인출 보류 | 15 뒤 `hardReserved > hardBalance` → **자동으로 베팅을 죽이지 않고** 경고 |
| 17 | **음수면 안 되돌린다** (§10-4) | Hard 를 소비한 뒤 재조직 → 잔액 **불변** · `REORG_UNRECOVERABLE:` · 긴급 로그 · 트랜잭션 롤백 |

**대사 (완료 기준 5)**

| # | 검증 | 어떻게 |
|---|---|---|
| 18 | 정지 상태가 아니면 **대사하지 않는다** | `PAID` 충전 / `hardReserved > 0` / `softReserved > 0` / 수령 대기 — 각각에 `balanceOf` **미호출** |
| 19 | 정지 상태 + 일치 → 조용하다 | 경고 0 · `reconciledAt` 갱신 |
| 20 | 정지 상태 + 불일치 → 경고 | `RECONCILE_BALANCE_MISMATCH:` + 차이 금액 · **잔액 불변** |
| 21 | 같은 사람을 반복해서 안 묻는다 | 두 번째 틱에서 `balanceOf` 호출 0 |

**멱등 · 중복 (완료 기준 6)**

| # | 검증 | 어떻게 |
|---|---|---|
| 22 | 같은 틱 두 번 | 잔액이 **한 번만** 움직인다 |
| 23 | 스케줄러 중복 진입 | `isRunning` 이 겹친 틱을 버린다 · `onModuleDestroy` 가 `inFlight` 를 기다린다 |
| 24 | **복구가 재민팅하지 않는다** | 359 의 전 경로에서 `signMint` · `broadcast` 호출 **0회** |
| 25 | 워커와 후보가 수렴한다 | 359 가 접은 줄이 워커의 두 통과 후보에서 빠진다 |
| **F1** | **사유 접두사의 분류가 빠지지 않는다** | 모든 접두사가 `MANUAL_ACTION_REQUIRED` / 자동 수렴 두 분류 중 **정확히 하나**에 드는지 · 운영 목록이 정본 밖 문자열을 안 드는지 · 접두사가 `:` 로 끝나는지(LIKE 질의가 기댄다) |

### 6-3. 음성 시험 — 가드가 실제로 잡는지 확인했다

설계를 되돌리는 버그를 주입해 **스펙이 실패하는지** 확인했다.

| 주입한 버그 | 결과 |
|---|---|
| 영수증 `null` 을 확정 실패로 읽는다 | ✅ 잡음 |
| 재전송 상한 제외(`mintAttempts: { lt: max }`)를 지운다 | ✅ 잡음 |
| 되돌림의 음수 가드(`WHERE hardBalance >= amount`)를 지운다 | ✅ 잡음 |
| 분류하지 않은 접두사를 하나 추가한다 | ✅ 잡음 (F1 — 1건 실패) |
| **회수 후보를 `{ userId, status: QUEUED }` 로 넓힌다** (`reservedSoft > 0` 제거) | 🔴 **처음에는 못 잡았다** — 아래 참고 |

🔴 **네 번째에서 테스트가 공허했다는 것이 드러났다.** 원래 설정은 회수 후 `softReserved(0) <= softBalance(0)` 이라 **LIFO 루프에 아예 들어가지 않았다** — 조건을 넓혀도 실행되는 코드가 없으니 통과했다. 세 조건을 모두 만족하도록 다시 짰다.

```text
① 회수 후에도 초과분이 남는다        → LIFO 루프에 진입한다
② reservedSoft > 0 인 베팅이 있다    → 정상 해제 대상이 존재한다
③ reservedSoft = 0 인 베팅이 더 최근  → LIFO 가 그것에 먼저 닿는다
```

셋을 갖춘 뒤 같은 버그를 다시 주입하니 **잡혔다.** 그 이유를 테스트의 JSDoc 에 적어 뒀다 — 나중에 설정을 단순화하려는 사람이 다시 공허하게 만들지 않도록.

주입 후 원본을 복원하고(scratchpad 사본과 `diff -q` 로 동일함 확인) 단위·e2e 를 다시 돌려 전부 통과함을 확인했다.

---

## §7 아직 안 끝난 것 · 남은 위험

### 7-1. 실행하지 못한 검증

| 항목 | 왜 |
|---|---|
| **실제 재조직** | Hardhat 에 갈래가 없다. `chain_events` 를 직접 심어 모사했다 — **실체인 동작은 미검증**이다 |
| **`getMintReceipt` · `balanceOf` 의 실 노드 동작** | `rpc-admin-tx.adapter.ts` 의 `Transfer` 로그 파싱과 `rpc-chain.adapter.ts` 의 `balanceOf` 는 **목으로만 덮인다.** 357 위험 5 와 같은 성질 |
| **RPC 체인 통합 스펙 3개** (29건) | 로컬 Hardhat 에 컨트랙트가 배포돼 있지 않아 `describe.skip` (기존 규약) |
| `pnpm typecheck` (루트) | `contracts` 의 `dotenv` 미설치 — 기존 환경 문제 |

⚠️ 실행 환경의 Node 가 **v24.18.0** 이라 `engines`(`>=22 <23`)와 어긋나 pnpm 이 매번 경고한다. 기존 상태다.

### 7-2. 운영 절차 — `RECONCILE_MISATTRIBUTED` 교정

자동 교정을 넣지 않기로 했으므로([§3-1](#3-1-reclassifystranded--체인에-직접-물어본다)) 사람이 한다. 357 이후 `txHash` 조회가 항상 먼저 맞으므로 **이관 이전 줄에서만** 생긴다.

**① 대상을 찾는다.** `failReason` 에 크레딧을 가져간 줄의 id 가 들어 있다.

```sql
SELECT id, "userId", amount, status, "txHash", "failReason", "updatedAt"
  FROM point_transactions
 WHERE direction = 'CHARGE'
   AND "failReason" LIKE 'RECONCILE_MISATTRIBUTED:%'
 ORDER BY "updatedAt";
-- failReason 예: "RECONCILE_MISATTRIBUTED: 이 민팅의 좌표를 pointTransactionId=41 가 갖고 있습니다. txHash=0x…"
```

**② 두 줄이 정말 다른 민팅인지 확인한다.** 여기서 판단이 갈린다.

```sql
SELECT id, "userId", amount, status, "chainId", "txHash", "blockNumber", "logIndex"
  FROM point_transactions
 WHERE id IN (<신고한 줄>, <좌표를 가져간 줄>);
```

- **두 줄의 `txHash` 가 같다** → 같은 민팅을 두 줄이 다툰 것이다. ③으로 간다
- **`txHash` 가 다르다** → 둘 다 각자의 민팅이 있다. **저절로 수렴한다** — 나중 로그가 신고한 줄에 붙는다. `failReason` 만 지우고 관찰한다

**③ 좌표를 옮긴다.** 한 트랜잭션에서 한다.

```sql
BEGIN;
  -- 크레딧을 잘못 가져간 줄에서 좌표를 뗀다 (그 줄은 다시 판별 대상이 된다)
  UPDATE point_transactions
     SET "blockNumber" = NULL, "logIndex" = NULL, status = 'PAID',
         "failReason" = 'RECONCILE_MISATTRIBUTED: 좌표를 원 소유 줄로 이관했습니다 (수동)'
   WHERE id = <좌표를 가져간 줄>;

  -- 원 소유 줄에 좌표를 붙인다. 값은 ②의 조회 결과 그대로
  UPDATE point_transactions
     SET "blockNumber" = <옮길 blockNumber>, "logIndex" = <옮길 logIndex>,
         "failReason" = NULL
   WHERE id = <신고한 줄>;
COMMIT;
```

**④ 잔액은 건드리지 않는다.** 두 줄이 같은 사용자이고 금액도 같으므로 **총액이 이미 맞다** — 좌표만 어긋난 것이다. 다음 358 틱이 신고한 줄을 정상 확정한다.

🔴 **사용자가 다르면 위 절차를 쓰지 않는다.** 그것은 좌표 문제가 아니라 잔액이 실제로 잘못 들어간 것이고, 판단이 틀리면 없던 손실을 만든다. 그 경우는 [§7-3](#7-3-남은-위험) 위험 4 로 다룬다.

### 7-3. 남은 위험

| # | 위험 | 완화 | 잔여 |
|---|---|---|---|
| 1 | **재조직 감시 창이 임의의 값이다** | `REORG_WATCH_BLOCKS=500` ≈ Amoy 8분, 확정 깊이(64)의 **약 7.8배**. `CHAIN_CONFIRMATIONS=64` 로 확정 자체를 늦춰 창 안에 들어오게 했다 | 🔴 **그보다 깊은 재조직은 못 잡는다.** [430](https://ssafy.atlassian.net/browse/S15P21A503-430) 이 들어오면 경계가 체인이 알려주는 정확한 값이 된다 |
| 2 | **로컬에서 실제 재조직을 검증할 수 없다** | `chain_events` 를 직접 심어 판정·처방 경로를 전부 덮었다 | 실체인의 재조직 타이밍·인덱서 상호작용은 미검증. **363 이 교차 검증한다** |
| 3 | **다른 도메인(베팅·인출·수령)의 재조직 복구가 없다** | 충전 되돌림으로 `hardReserved > hardBalance` 가 되면 **경고까지는 남긴다** | 🔴 **완료 기준 8 의 부분 미충족.** [431](https://ssafy.atlassian.net/browse/S15P21A503-431) · 363 |
| 4 | **대사가 원장에 줄이 없는 불일치는 못 잡는다** | 정지 상태 대사가 총액 차이는 잡는다 | 관리자 키를 시스템 밖에서 쓰거나 DB 복구로 줄이 사라진 경우. **코드가 고칠 수 있는 것이 아니다** |
| 5 | **`RECONCILE_MISATTRIBUTED` 에 자동 교정이 없다** | 357 이후 도달 불가능한 레거시 경로다 | [§7-2](#7-2-운영-절차--reconcile_misattributed-교정) 의 수동 절차 |
| 6 | **`Transfer` 로그 파싱이 실 노드에서 미검증** | 토큰 주소 · `from == 0x0` 로 좁혀 파싱한다 | 파싱이 틀리면 정상 민팅이 `MINT_MISMATCH` 로 접히고 **Soft 가 회수된다.** 목 검증은 통과하지만 실 노드 확인이 필요하다 |
| 7 | **스케줄러가 다섯이 됐다** | indexer · mint-finality · charge-mint · withdrawal-recovery · **charge-recovery**. 부하는 작다 | 359 와 358 이 같은 `REORGED` 판정을 각자 낸다 — 판정은 싸고 처방이 다르므로 그대로 뒀다. 431 이 감지를 공용화하면 하나로 합쳐진다 |
| 8 | **`reconcileBalances` 가 틱당 20명이다** | 사용자가 늘면 한 바퀴가 길어진다 | 대사는 배경 점검이라 지연이 사고가 아니다. 급하면 `reconciledAt` 을 NULL 로 밀어 우선 처리할 수 있다 |

### 7-4. 다른 파트 · 후속에 알릴 것

| 받는 쪽 | 무엇 |
|---|---|
| **이예준 (공용 포트)** | `ChainPort.balanceOf` 를 추가했다. **순수 추가라 기존 호출자 영향 0** 이고 `mock-chain.adapter.ts` 에도 구현을 넣었다. 목은 **미주입 시 reject** 한다 — 새 스펙에서 이 포트를 쓰면 `setBalance()` 로 심어야 한다 |
| **이예준 (430)** | `finalized` 전환이 들어오면 `REORG_WATCH_BLOCKS` 와 `CHAIN_CONFIRMATIONS=64` 가 **둘 다 필요 없어진다.** 그 티켓에서 함께 걷어내면 된다 |
| **이예준 (431)** | 359 의 `findReorgedBlocks` 를 처방과 분리해 뒀다. 블록 목록만 돌려주므로 그대로 들어 올릴 수 있다 |
| **이예준 (362 FE)** | **`PAID` 인데 `failReason` 이 있는 줄이 늘어난다.** 사용자에게 내부 문자열을 노출하지 말고 분류로 보여야 한다 — [§3-7](#3-7-charge-fail-reasonts--사유가-2차-상태-머신이다) 표의 *조치* 열이 그 분류다 |
| **인프라** | 🔴 **Amoy 배포 환경의 `CHAIN_CONFIRMATIONS` 를 5 → 64 로 올려야 한다.** `.env.example` 만 바꿔서는 반영되지 않는다. 새 변수 셋은 전부 기본값이 있어 미설정이어도 동작한다 |
| **363 (재조직 교차 검증)** | 충전의 감지·복원은 359 가 한다. **베팅·인출·수령은 없다** — 위험 3 |
| **336 문서** | §2 의 기각 사유 1·5 가 357 이후 무효다. 정정이 필요하다 — [§1-3](#1-3--336-이-영수증-판별을-기각했었다--왜-지금은-되는가). 이 티켓 범위가 아니라 손대지 않았다 |

### 7-5. 보고만 하고 지우지 않은 것

CLAUDE.md 2-3(*"관련 없는 dead code 는 보고만 하고 지우지 않는다"*)에 따라 남겼다.

| 무엇 | 어디 |
|---|---|
| `truncate` 가 두 곳에 중복돼 있다 | [`withdrawals.service.ts:760`](../../../be/src/modules/point-transactions/withdrawals.service.ts) 에 사본이 있다. 충전 쪽은 `charge-fail-reason.ts` 로 모았지만 인출 경로는 이 티켓 범위가 아니다. **357 이 이미 보고한 것이고 그대로다** |
