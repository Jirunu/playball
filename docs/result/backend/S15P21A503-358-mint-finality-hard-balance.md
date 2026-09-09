# [S15P21A503-358] 민팅 확정 시 Hard Balance 전환 — 결과 (1단계)

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-358](https://ssafy.atlassian.net/browse/S15P21A503-358) — `[BE] 민팅 확정 시 Hard Balance 전환 구현` |
| **계획서** | [`docs/plan/backend/S15P21A503-358-mint-finality-hard-balance.md`](../../plan/backend/S15P21A503-358-mint-finality-hard-balance.md) |
| **정책 정본** | [`docs/result/backend/S15P21A503-354-soft-hard-balance-policy.md`](./S15P21A503-354-soft-hard-balance-policy.md) — 이 티켓이 구현한 절은 **§3-2 · §4 · §7-3** |
| **브랜치** | `feature/S15P21A503-358-mint-finality-hard-balance` |
| **담당** | 이예준 (BE) · SP 3 |
| **결과** | 민팅 확정을 **최종 확정 판정 뒤로 옮겼다.** 인덱서는 민팅 로그를 충전 줄에 연결만 하고, 새 확정 판정 스케줄러가 확인 수와 블록 해시를 대조해 통과한 건만 완료 처리한다. 재조직 감지와 조회 실패 보류가 생겼다. |

> ⛔ **이 문서는 1단계 결과다. 티켓은 아직 `완료` 가 아니다.**
> Soft→Hard 전환 자체는 [355](https://ssafy.atlassian.net/browse/S15P21A503-355)(원장 모델)가 병합되어야 쓸 수 있다. 남은 것은 **잔액을 올리는 문장 하나**이고, 그것이 2단계다 — [§6](#6-아직-안-끝난-것--남은-위험) 참조.

---

## 완료 기준 대조

| # | 티켓이 요구한 것 | 상태 | 어디서 |
|---|---|---|---|
| 1 | 민팅 성공·지갑·금액·블록의 **최종 확정**을 확인해 충전 줄에 연결 | ✅ | [§3-2](#3-2-transferts--연결까지만-한다) · [§3-3](#3-3-mint-finalityservicets--판정과-완료-처리) |
| 2 | **Soft 감소 · Hard 증가 · Soft 예약 → Hard 예약** 전환을 원자적으로 | ⚠️ **2단계** | 자리는 [§3-3](#3-3-mint-finalityservicets--판정과-완료-처리)에 있다. `confirmToHard` 가 355 산출물이다 |
| 3 | 총 지급액을 다시 증가시키지 않는다 | ✅ | 확정 전이가 `status = PAID` 조건부 갱신 한 문장이다 |
| 4 | 동일 금액 복수 충전 · 중복 · 역순 · 재처리에 **잔액이 일치** | ✅ (잔액) / ⚠️ (예약) | [§4](#4-검증-결과) 6~11번. **예약**은 355·360 이 있어야 존재한다 |
| 5 | **Hard 가 확보된 대기 베팅만** 전송 가능 상태로 전환 | ❌ **범위 밖** | `bets.reservedSoft`(355) + 릴레이어 조건(360)이 선행이다 |
| 6 | 로컬에서 **확정 대기 · 확정 · 조회 실패 · 재조직** 모사 | ✅ | [§4](#4-검증-결과) 6~9번 |
| 7 | 확정 확인 불가 시 **보류**하고 블록 수를 임의 대체하지 않는다 | ✅ | [§3-1](#3-1-판정은-네-값이다) · [§4](#4-검증-결과) 8번 |

**2 · 4(예약) · 5 를 못 채운 이유는 하나다 — 355 가 develop 에 없다.** 착수 시점에 원격 브랜치조차 없었고, 그 모델을 내가 만들면 정책 §7-4 의 소유권과 `schema.prisma` 가 충돌한다. 계획서 Q1 에서 **2단계 분할**로 합의했다.

---

## §0 개념 정리

이 문서에 계속 나오는 다섯 단어를 먼저 고정한다.

| 용어 | 뜻 |
|---|---|
| **최종 확정 (finality)** | 그 블록이 더는 뒤집히지 않는다고 볼 수 있는 상태. **확인 수와 블록 해시 두 조건을 모두** 본다 |
| **재조직 (reorg)** | 체인이 다른 갈래로 갈아타면서 그 높이에 **다른 블록**이 들어온 것. 원래 블록의 트랜잭션은 사라진다 |
| **연결 (link)** | 관측한 민팅 로그를 어느 충전 줄의 것인지 짚어 **온체인 좌표를 그 줄에 적는 일.** 확정이 아니다 |
| **확정 (confirm)** | 최종 확정을 확인한 뒤 충전 줄을 `COMPLETED` 로 바꾸고 **잔액에 반영**하는 일 |
| **좌표** | `(chainId, txHash, logIndex)`. `point_transactions` 와 `chain_events` 양쪽에서 같은 유니크 키다 |

**가장 중요한 구분은 연결과 확정이다.** 이 티켓이 한 일은 그 둘을 **떼어 놓은 것**이다.

### 왜 떼어 놓아야 했는가

바꾸기 전에는 `Transfer` 로그를 읽은 그 자리에서 완료 처리하고 잔액을 올렸다. 그 블록이 재조직으로 사라져도 되돌리는 경로가 없었다. 로컬 Hardhat 에는 재조직이 없어 문제가 되지 않았지만, Soft/Hard 모델에서 **Hard 는 인출의 유일한 근거**가 된다 — 뒤집힐 블록을 근거로 올린 Hard 는 인출 시점에 온체인에서 거절된다.

---

## §1 구조

### 1-1. 두 개의 틱

```text
① 인덱서 틱 (기존)                      ② 확정 판정 틱 (신규)
   INDEXER_POLL_MS                         MINT_FINALITY_POLL_MS

   Transfer 로그                            PAID + 좌표 3칸이 채워진 충전 줄
      │                                        │
      ▼                                        ▼
   chain_events 적재 (blockHash 포함)       chain_events 조인 → blockNumber · blockHash
      │                                        │
      ▼                                        ▼
   transfer.ts — 연결                       FinalityPort.check(chainId, blockNumber, blockHash)
   · txHash 우선 매칭 (FIFO 폴백)              │
   · 좌표 · blockNumber 기록                   ├─ FINAL   → COMPLETED + 잔액 반영 (한 트랜잭션)
   · status 는 PAID 유지                       ├─ PENDING → 아무것도 안 한다 (다음 틱)
   · 잔액을 건드리지 않는다                     ├─ UNKNOWN → 아무것도 안 한다 (다음 틱)
                                              └─ REORGED → 경고만 (회수는 359)
```

🔴 **판정을 ①에 넣을 수 없는 이유가 둘이다.**

1. [`handler.type.ts`](../../../be/src/indexer/handlers/handler.type.ts) 의 불변식 1 — 핸들러는 **외부 네트워크 호출이 금지된** 순수 프로젝션 함수다. 인덱서는 한 틱의 모든 이벤트를 **하나의 DB 트랜잭션**(`timeout 60s`)에서 처리하므로, 그 안에서 RPC 를 부르면 트랜잭션이 네트워크 왕복 동안 열린 채로 남고 이벤트 수만큼 곱해진다.
2. **같은 이벤트는 두 번 오지 않는다.** `insertIfAbsent` 가 `skipDuplicates` 로 걸러내고 커서는 이미 전진했다. 핸들러 안에서 *"아직 확정 안 됐으니 나중에"* 를 고르면 **그 충전은 영원히 다시 검사되지 않는다.**

②가 존재하는 진짜 이유는 2번이다. 재검사가 성립하려면 대기 상태가 **DB 에 남아 있어야** 하고, 그것이 *"`PAID` + 좌표가 채워진 줄"* 이다.

### 1-2. 파일

```text
be/src/clients/chain/
├── finality.port.ts              [신규] Finality 유니온 · FinalityPort.check() · FINALITY_PORT
├── finality.decision.ts          [신규] 판정 규칙 (순수 함수) — 규칙의 유일한 정의 위치
├── finality.decision.spec.ts     [신규] 규칙 경계 7건
├── finality.module.ts            [신규] CHAIN_ADAPTER 로 어댑터 바인딩
├── adapters/
│   ├── rpc-finality.adapter.ts   [신규] 실체인 조회 → 판정
│   └── mock-finality.adapter.ts  [신규] 테스트가 판정값을 심는다 (기본 FINAL)
└── README.md                     [수정] 포트 표에 finality 한 줄

be/src/indexer/
├── mint-finality.service.ts      [신규] 스캔 → 판정 → 완료 처리. 이 티켓의 본체
├── mint-finality.service.spec.ts [신규] 판정 4종별 동작 11건
├── mint-finality.scheduler.ts    [신규] 폴링 (charge-recovery 와 같은 형태)
├── indexer.module.ts             [수정] 위 둘 등록 + FinalityModule import
└── handlers/
    ├── transfer.ts               [수정] 연결까지만 · txHash 우선 매칭
    └── transfer.spec.ts          [수정] 25건

be/src/common/config/env.schema.ts  [수정] MINT_FINALITY_POLL_MS 하나
be/.env.example                     [수정] 같은 변수 안내

be/test/
├── mint-confirm.integration-spec.ts    [수정] 16 → 28건 (판정 4종 · 해시 매칭 · 역순 · 선두 막힘)
├── point-charge.e2e-spec.ts            [수정] 두 단계로 분리
└── charge-recovery.integration-spec.ts [수정] 배타성 회귀 1건
```

**스키마는 한 줄도 바꾸지 않았다.** `be/prisma/**` 는 355(이정태) 소유다.

### 1-3. 건드리지 않은 파일 — 의도적이다

| 파일 | 왜 |
|---|---|
| `be/prisma/**` | 355 소유. 재조직 기준선을 `chain_events` 조인으로 읽어 스키마 변경을 없앴다 ([§2](#2-왜-chain_events-를-조인하는가)) |
| `clients/chain/chain.port.ts` | 정책 §7-4 의 상호 조율 대상. **새 포트를 별도 파일로 만들었다** |
| `point-transactions.service.ts` · `point-transactions.module.ts` | 충전 경로는 이정태 소유. 새 스케줄러를 `indexer/` 에 두어 등록 변경도 피했다 |
| `bets/**` · `relayer/**` | 360 · 361 |

---

## §2 왜 `chain_events` 를 조인하는가

정책 §1-1 은 재조직 판정 기준선으로 `point_transactions.blockHash` 컬럼을 355 에 배정했다. **그 컬럼 없이 끝냈다.**

```text
point_transactions                    chain_events
  chainId  ─────────────────────────▶  chainId
  txHash   ─────────────────────────▶  txHash
  logIndex ─────────────────────────▶  logIndex
                                       blockHash    ← 판정 기준선
                                       blockNumber
  @@unique([chainId, txHash, logIndex])  ← 양쪽 동일
```

| | `chain_events` 조인 (채택) | `point_transactions.blockHash` |
|---|---|---|
| 스키마 변경 | **없다** | 355 병합까지 대기 |
| 값의 출처 | **하나** | 같은 값이 두 곳 → 어긋날 수 있다 |
| 비용 | 판정 대상마다 조인 1회 (한 틱 최대 20건) | 없다 |

**핸들러가 좌표를 적는 시점에 그 `chain_events` 줄은 반드시 존재한다** — 인덱서가 같은 트랜잭션에서 원장을 먼저 적재하고 핸들러를 부르기 때문이다(`IndexerService.tick`). 조인이 빈손으로 돌아오는 경우는 원장이 지워진 이상 상황뿐이고, 그때는 `UNKNOWN` 으로 보류한다.

🔴 **이정태에게 알려야 하는 사항: 355 에서 `point_transactions.blockHash` 컬럼을 빼도 된다.** 이 티켓이 그 컬럼의 유일한 소비자였다. 정책 문서 §1-1 도 함께 고쳐야 한다 (문서 머리말이 *"다르게 구현할 이유를 찾으면 문서를 고치고 두 담당자가 합의한다"* 고 정했다).

---

## §3 코드

### 3-1. 판정은 네 값이다

[`finality.port.ts`](../../../be/src/clients/chain/finality.port.ts) · [`finality.decision.ts`](../../../be/src/clients/chain/finality.decision.ts)

```ts
export type Finality = 'FINAL' | 'PENDING' | 'REORGED' | 'UNKNOWN';

export interface FinalityPort {
  check(chainId: number, blockNumber: bigint, blockHash: string): Promise<Finality>;
}
```

판정 규칙은 **두 단계이고 순서가 중요하다.**

```ts
if (recordedHash.toLowerCase() !== currentHash.toLowerCase()) return 'REORGED';
return latestBlockNumber - blockNumber >= BigInt(confirmations) ? 'FINAL' : 'PENDING';
```

🔴 **해시를 먼저 본다.** 깊이를 먼저 보면 *"해시가 다른데 아직 얕은"* 블록이 `PENDING` 이 되고, 그 블록은 다시 쌓이지 않으므로 **그 충전이 영원히 판정을 기다린다.** 정책 §4-2 의 표도 `PENDING` 을 *"확인 수 미달, **해시는 일치**"* 로 정의한다. 이 우선순위를 스펙 한 건이 직접 못 박는다(*"깊이가 모자랄 때도 PENDING 이 아니라 REORGED"*).

**`UNKNOWN` 은 판정 함수가 돌려주지 않는다.** 그것은 *"사실을 얻지 못했다"* 는 뜻이라 판정이 아니라 조회의 결과이고, 어댑터가 인자를 채우지 못한 시점에 결정된다. 세 경우다 — 다른 체인의 관측값, 그 높이의 블록이 없음, 조회 실패.

**대소문자를 무시해 비교한다.** 노드와 기록 시점의 표기가 다를 수 있고, 그 차이를 재조직으로 오판하면 정상 충전이 영구 보류된다.

### 3-2. `transfer.ts` — 연결까지만 한다

| | 이전 | 이후 |
|---|---|---|
| 충전 줄 매칭 | `(userId, CHARGE, PAID, amount)` FIFO | **`txHash` 우선**, 없으면 FIFO 폴백 |
| 상태 | `COMPLETED` | **`PAID` 유지** |
| 좌표 | 기록 | 기록 (동일) |
| 잔액 | `pointBalance += value` | **하지 않는다** |

`confirmMint` → `linkMint` 로 이름을 바꿨다. 더는 확정하지 않으므로 이름이 거짓이 된다.

**`txHash` 우선 매칭이 "동일 금액 복수 충전" 을 해결한다.** 전송 직후 `recordSentTx` 가 충전 줄에 `chainId` 와 `txHash` 를 적어 두므로(develop 에 이미 있다 — 357 을 기다릴 필요가 없었다), 해시로 짚으면 줄 하나가 정확히 특정된다.

해시로 찾은 줄의 **금액이 로그와 다르면 연결하지 않는다.** 금액 대조는 민팅이 신청대로 나갔음을 확인하는 유일한 지점이고, 여기서 FIFO 로 물러서면 값이 어긋난 민팅을 엉뚱한 줄에 붙인다.

#### 🔴 여기서 함정 하나를 만들었고, 같은 커밋에서 막았다

확정이 판정 뒤로 밀리면서 **연결된 줄도 한동안 `PAID` 로 남는다.** 이전에는 즉시 `COMPLETED` 가 되어 FIFO 후보에서 빠졌다. 그 성질에 기대고 있던 것이 FIFO 폴백이다.

```text
충전 A (해시 T_A 기록) · 충전 B (해시 기록 실패로 없음)   — 둘 다 1000

T_A 로그 → 해시 매칭 → A 에 연결 (A 는 여전히 PAID)
T_B 로그 → 해시 매칭 실패 → FIFO 폴백
             폴백에 미연결 조건이 없으면 → 가장 오래된 PAID 줄 = A 를 다시 집는다
             → A 의 좌표를 T_B 가 덮어쓴다
             → T_A 민팅은 원장에서 떨어지고, B 는 영원히 연결되지 않는다
```

그래서 폴백 조회에도 `logIndex: null` 을 넣었다. 이 조건을 지우면 통합 스펙 2건이 깨진다 — [§4](#4-검증-결과) 의 변이 실측이 그것이다.

### 3-3. `mint-finality.service.ts` — 판정과 완료 처리

후보 조회는 **지금 체인의, 좌표 세 칸이 모두 채워진 `PAID` 충전 줄**이다.

```ts
where: {
  direction: CHARGE,
  status: PAID,
  chainId: this.chainId,     // ← 대기열 선두 막힘 방지 (§7-5)
  txHash: { not: null },
  logIndex: { not: null },   // ← 이 조건이 재민팅 복구와의 경계다
}
```

🔴 **`logIndex` 조건이 두 루틴의 경계를 만든다.** `chainId` + `txHash` 만 있는 줄은 *"전송은 됐지만 민팅 로그를 아직 못 본"* 상태이고, 그 줄의 재전송 판단은 충전 복구(`recoverUnsentCharges`)가 갖는다. 반대로 그 복구는 후보를 `txHash: null` 로 고르므로 내 대상과 **배타적이다.**

이 배타성이 이중 민팅을 막는 **유일한 근거**다. 조건을 상태 기준으로 넓히면 이미 체인에 나간 민팅이 다시 나간다. 그래서 회귀 스펙으로 못 박았다([§4](#4-검증-결과) 12번).

완료 처리는 조건부 갱신 한 문장으로 판정한다.

```ts
const { count } = await tx.pointTransaction.updateMany({
  where: { id: row.id, status: PAID },
  data: { status: COMPLETED },
});
if (count === 0) return false;      // 다른 틱이 먼저 확정했다

await tx.user.update({              // ← 2단계에서 confirmToHard(...) 로 바뀌는 한 줄
  where: { id: row.userId },
  data: { pointBalance: { increment: row.amount } },
});
```

**읽고 비교한 뒤 쓰면 틱이 겹칠 때 둘 다 통과한다.** 정책 §1-4 가 지적한 것과 같은 성질이고, 기존 코드가 이미 쓰는 관용구다. 스케줄러의 `isRunning` 은 그 위에 얹은 낭비 방지일 뿐, 정합성의 근거는 이 `where` 절이다.

`REORGED` 에서 **되돌리지 않는다.** 이 줄은 아직 확정되지 않았으므로 잔액에 반영된 것이 없다. Soft 회수·환불 표시는 359(이정태)가 원장 상태 전이 규칙 하나로 처리한다. 이미 `COMPLETED` 인 줄의 재조직 복원은 정책 §5-1 ⑤ → 359 · 363 이다.

### 3-4. mock 어댑터의 기본 판정값은 `FINAL` 이다

목 체인에는 재조직도 조회 실패도 없다. 기본을 `PENDING` 으로 두면 로컬 개발과 기존 e2e 에서 **충전이 영원히 확정되지 않는다.** [`mock-chain.adapter.ts`](../../../be/src/clients/chain/adapters/mock-chain.adapter.ts) 의 `isNonceUsed` 가 *"실제 체인이 없으므로 소각이 일어났을 수 없다"* 를 근거로 기본 `false` 를 고른 것과 같은 판단이다.

**판정 규칙을 목이 재현하지 않는다.** 돌려줄 값을 그대로 받는다(`setPreviewOdds` 와 같은 방식). 같은 파일이 *"목이 자기 산식을 가지면 컨트랙트가 바뀌어도 목 위의 테스트는 계속 통과한다"* 고 경고한다. 규칙은 `finality.decision.ts` 한 곳에만 있다.

`check()` 는 **인자를 선언하지 않는다.** 셋 다 보지 않으므로 이름만 남기면 *"판정에 쓰이는 값"* 처럼 읽힌다. 인자 없는 시그니처가 포트를 그대로 만족한다.

### 3-5. 확정 판정이 실제로 더한 것

정직하게 적는다. 인덱서가 이미 `safeHead = latest − CHAIN_CONFIRMATIONS` 를 지키므로, **판정 시점에 확인 수 조건은 대개 이미 충족돼 있다.**

| 판정 | 로컬에서 언제 나오나 | 이 티켓이 더한 것 |
|---|---|---|
| `FINAL` | 평시 | (결과가 이전과 같다) |
| `REORGED` | 재조직 모사 · Amoy 실체인 | **재조직 감지 — 이전에는 없었다** |
| `UNKNOWN` | RPC 조회 실패 · 다른 체인의 관측값 | **보류 — 이전에는 없었다** |
| `PENDING` | 확정 기준이 인덱서 마진보다 클 때 (Amoy 이후) | 재검사 경로 |

확인 수 조건을 판정에서 빼지 않았다 — 정책 §4-2 가 두 조건을 모두 요구하고, Amoy 로 넘어가면 인덱서 마진과 확정 기준이 갈라질 수 있다. 비용은 `latest` 조회 한 번이다.

---

## §4 검증 결과

### 4-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **통과** (`be` · `@app/shared`) |
| `pnpm typecheck` | **통과** (`be` · `fe` · `contracts` · `@app/shared`) |
| `pnpm depcruise` | **통과** — 248 모듈 · 982 의존, 위반 0 |
| `pnpm test` | **통과** — shared 50 · contracts 196 · be 단위 **726** · be 통합·e2e **509 통과 / 29 skipped / 6 todo** |

⚠️ **skipped 29건은 이 변경과 무관하다.** 실 노드가 필요한 `rpc-*` 스펙 3개 파일이고, 이 저장소에서 원래 조건부로 건너뛴다.

`pnpm depcruise` 는 **실제로 위반을 한 번 잡았다** — 단위 스펙이 `MockFinalityAdapter` 를 import 해 `ports-only-no-adapter-import` 를 위반했다. 스펙 안에 포트만 구현하는 `StubFinality` 를 두어 해소했다.

### 4-2. 계획서 검증 항목 대조

| # | 단계 | 결과 |
|---|---|---|
| 1 | 판정 규칙 (확인 수 · 해시 · 우선순위) | ✅ `finality.decision.spec.ts` 7건 |
| 2 | 조회 실패 → `UNKNOWN` | ✅ 어댑터가 예외를 삼키고 `UNKNOWN` (블록 없음·다른 체인 포함) |
| 3 | 핸들러가 확정하지 않는다 | ✅ `transfer.spec.ts` — `user.update` 미호출 |
| 4 | txHash 우선 매칭 | ✅ 해시가 있으면 FIFO 조회를 아예 하지 않는다 |
| 5 | FIFO 폴백 | ✅ 미연결 조건 포함 |
| 6 | **확정** | ✅ 통합 — `COMPLETED` + 잔액 증가 |
| 7 | **확정 대기** | ✅ `PENDING` → 좌표만 채워지고 `PAID` 유지 · 잔액 0 → 이후 `FINAL` 로 확정 |
| 8 | **확정 조회 실패** | ✅ `UNKNOWN` → 틱을 세 번 돌려도 변화 없음 |
| 9 | **재조직** | ✅ `REORGED` → 전환 안 함 · 경고만 |
| 10 | 재처리 멱등 | ✅ 판정 틱 3회 → 잔액 1회 · `COMPLETED` 1줄 |
| 11 | 동일 금액 복수 충전 · **역순** | ✅ 해시로 각자의 줄에 붙는다 (`logIndex` 까지 확인) |
| 12 | 재민팅 복구와의 배타성 | ✅ 좌표 기록된 `PAID` 줄을 복구가 집지 않는다 |
| 13 | replay | ✅ 기존 단정 유지 — replay 는 좌표만 다시 쓴다 |
| 14 | 모듈 경계 | ✅ `pnpm depcruise` |
| 15 | MR 직전 lint · typecheck | ✅ 각각 한 번 |

### 4-3. 변이 실측 — 테스트가 무엇을 잡는지 확인했다

§3-2 에서 만들었다 막은 함정이 실제로 스펙에 걸리는지 확인했다. 폴백 조회에서 `logIndex: null` 을 지우고 통합 스펙을 돌렸다.

```text
● 민팅 확정 (통합) › 같은 금액 두 건 › 한쪽만 해시가 있어도 두 줄이 각각 확정된다
Tests: 2 failed, 25 passed, 27 total
```

**의도한 케이스가 깨진다.** 확인 후 되돌렸고, 최종 상태는 28건 전부 통과다.

### 4-4. 통합 테스트가 실제 결함 하나를 잡았다

`point-charge.e2e-spec.ts` 는 인덱서를 우회해 `handleTransfer` 를 직접 부른다. 그래서 `chain_events` 줄이 없고, 판정이 기준선을 찾지 못해 `UNKNOWN` 으로 보류했다 — 확정이 되지 않아 2건이 실패했다.

실제 인덱서는 원장 적재와 핸들러 실행을 **언제나 같은 트랜잭션에서** 하므로 운영 경로의 결함은 아니다. 스펙이 그 사실을 반영하지 않은 것이 원인이라, 인덱서 틱 한 번을 흉내내는 `indexMint` 헬퍼(원장 적재 + 핸들러)를 두어 같은 상황으로 맞췄다.

---

## §5 다른 담당자와 맞물리는 지점

| 상대 | 내용 |
|---|---|
| **이정태 (355)** | 🔴 **`point_transactions.blockHash` 컬럼을 빼도 된다** ([§2](#2-왜-chain_events-를-조인하는가)). 정책 §1-1 수정 필요 |
| **이정태 (355)** | 2단계에서 `confirmToHard(tx, userId, chargeId, amount)` 를 부른다. 시그니처가 정책 §7-1 과 다르면 알려 주기를 |
| **이정태 (359)** | `REORGED` 와 확정 실패의 회수·환불 표시는 359 다. 이 티켓은 감지·경고까지 하고 원장을 `PAID` 로 남긴다 |
| **이정태 (359)** | 🔴 **되돌려진 민팅(`영수증 status = 0`)은 로그를 남기지 않아 이 티켓의 경로로 감지되지 않는다.** 그 감지에는 `AdminTxPort`(또는 `ChainPort`)에 **영수증 조회가 추가되어야 한다** — 현재 `getTransactionReceipt` 는 `RelayerTxPort` 에만 있다. 303 의 경고대로 `null` 을 *"실패"* 로 읽으면 안 된다 ([§7-1](#7-1--정책-7-3-의-영수증을-조회해-판정한다-는-이미-머지된-결정과-충돌한다)) |
| **이정태 (359)** | `REORGED` 줄을 걷어 가지 않으면 판정 대기열 선두가 막힌다 ([§6-2](#6-2-남은-위험) 4-A) |
| **이정태 (356/357/359)** | 충전 줄이 **`PAID` 로 더 오래 남는다.** 그 상태를 *"미전송"* 으로 해석하는 조회를 만들면 이중 민팅이 난다 — 판단 기준은 `txHash`·`logIndex` 의 유무다 |
| **이예준 (360)** | 예약 재배정(`rebalanceReservations`)이 불릴 첫 지점이 여기다 |

### 남의 영역 파일을 건드린 것 두 개 — 이유를 적는다

| 파일 | 왜 |
|---|---|
| `be/test/point-charge.e2e-spec.ts` | 핸들러 동작을 단정하던 테스트다. 고치지 않으면 develop 이 빨개진다 |
| `be/test/charge-recovery.integration-spec.ts` | `PAID` 잔류가 길어지면서 배타성이 더 중요해졌다. 회귀 1건 추가 + 헬퍼에 `logIndex` 옵션 |

둘 다 **테스트만**이고 서비스 코드는 건드리지 않았다.

---

## §6 아직 안 끝난 것 · 남은 위험

### 6-1. 2단계 — 355 병합 후 (티켓 완료 조건)

바꿀 곳은 [`mint-finality.service.ts`](../../../be/src/indexer/mint-finality.service.ts) 의 `complete()` **한 문장**이다.

```ts
// 지금
await tx.user.update({ where: { id: row.userId }, data: { pointBalance: { increment: row.amount } } });

// 2단계
await confirmToHard(tx, row.userId, row.id, row.amount);
//   = soft −= softGranted · hard += amount · softGranted = 0 · rebalanceReservations
```

그 뒤 확인할 것: 완료 기준 2(원자적 전환) · 4(예약 일치) · 5(Hard 확보된 대기 베팅만 전송). **5 는 360 의 릴레이어 조건까지 있어야 성립한다.**

### 6-2. 남은 위험

| # | 위험 | 완화 | 잔여 |
|---|---|---|---|
| 1 | **확정이 두 틱을 기다린다.** 인덱서 틱 + 판정 틱 | `MINT_FINALITY_POLL_MS` 기본 3000 (복구 루틴의 60000 이 아니다) | 최대 한 주기만큼 완료가 늦다. **충전 API 응답 시간은 변하지 않는다**(정책 §8-5) |
| 2 | `UNKNOWN` 이 이어지면 그 충전이 **영구 보류**될 수 있다 | 정책이 요구한 동작 그대로다 — 모르는 상태에서 확정하지 않는다 | 체인이 오래 죽으면 그 줄이 계속 `PAID` 다. 정리는 359 의 몫이고, `SOFT_PENDING_MAX_COUNT`(356)가 확산을 막는다 |
| 3 | 재조직이 우리 블록보다 **깊게** 일어나면 그 높이의 블록을 못 얻어 `UNKNOWN` 이 된다 | 보류 + 경고 | `REORGED` 로 분류되지 않아 359 의 회수 트리거가 늦어질 수 있다. 363 에서 교차 검증할 항목 |
| 4 | 판정 스케줄러가 한 틱에 20건만 훑는다 | 오래된 것부터(`createdAt asc`) | 미확정이 20건을 넘게 쌓이면 뒤쪽이 밀린다. 사용자별 상한(356)이 총량을 잡는다 |
| 4-A | 🔴 **`REORGED` 줄이 대기열 선두를 막는다.** 재조직된 블록은 다시 확정되지 않으므로 그 줄은 영구히 후보로 남는다 | 다른 체인 줄은 조회 조건으로 걸러 냈다([§7-5](#7-5--고쳤다--판정-대기열의-선두-막힘)) | **359 가 그 줄을 `FAILED` 로 걷어 가야 창이 비워진다.** 359 미구현 동안 재조직 20건이 쌓이면 이후 확정이 멈춘다 — 로컬에서는 재조직 모사 없이 발생하지 않는다 |
| 4-B | **금액이 어긋난 민팅은 원장에 신호를 남기지 않는다.** 경고 로그뿐이고, 그 줄은 `PAID` + `txHash` 상태로 어느 루틴도 집지 않는다 | 이 상태는 이 티켓 이전에도 같았다(정책 §5-1 ④ 는 359 소유) | **359 가 그 신호를 어디서 얻을지 정해야 한다** — 지금은 `logIndex` 가 비고 `txHash` 만 있는 오래된 `PAID` 줄이 유일한 단서다 |
| 5 | Amoy 의 최종 확정 개념은 다르다 (체크포인트 · `finalized` 태그) | `FinalityPort` 를 인터페이스로 두었다 — **어댑터만 갈아 끼우면 되고 판정을 쓰는 쪽은 안 바뀐다** | 실측·연동은 후속 체인 전환 작업 |
| 6 | 사용자가 컨트랙트를 직접 불러 DB 를 우회하는 것은 여전히 막지 못한다 | 정책 §9-3 1번과 동일 — 새로 생긴 위험이 아니다 | 근본 차단은 컨트랙트 권한 제어 |

### 6-3. 실행하지 못한 검증

없다. `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` · `pnpm test`(단위 + 통합 + e2e)를 모두 로컬에서 돌렸다. 통합·e2e 는 `db-test`(5443) 컨테이너로 실행했다.

**다만 실체인 판정은 확인하지 못했다.** `RpcFinalityAdapter` 는 단위 수준에서만 검증되고, 실 노드에 걸어 보는 것은 `rpc-*` 스펙과 같은 조건부 경로이며 이 티켓의 범위(로컬 모사)가 아니다.

---

### 6-4. 문서와 실제가 다른 점 — 보고

[`docs/comment_convention.md`](../../comment_convention.md) §1-3 은 *"티켓 번호를 소스 코드에 적지 않는다"* 고 하지만, **실제 `be/src` 코드는 티켓 번호를 광범위하게 쓴다**(`transfer.ts` · `chain.port.ts` · `withdrawals.service.ts` 등). 주변 코드 스타일을 따라 교차 참조가 필요한 곳에만 남겼다. 컨벤션 문서와 코드 중 하나를 정리할 필요가 있다 — **이 티켓에서 판단하지 않았다.**


---

## §7 정책 문서 재검토 — 찾은 문제와 처리

구현을 끝낸 뒤 정책 문서(354)와 이 티켓의 계획서를 다시 대조했다. **여섯 개를 찾았고, 셋은 이 티켓에서 고쳤고 셋은 정책 문서 수정과 합의가 필요하다.**

### 7-1. 🔴 정책 §7-3 의 *"영수증을 조회해 판정한다"* 는 **이미 머지된 결정과 충돌한다**

정책 §7-3 은 358 의 계약을 이렇게 정했다.

> 358 은 `(chainId, txHash)` 로 **영수증을 조회해 판정한다.** … 금액·지갑 대조는 358 이 **영수증 로그로** 직접 한다.

그런데 [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `FAIL_LEDGER_ON` 주석(S15P21A503-303, **develop 에 머지됨**)이 그 방법을 명시적으로 배제한다.

> `txHash` 를 미리 확보해 **조회로 판정하는 방법은 쓰지 않는다** — `getTransactionReceipt` 는 *"안 보냈다"* 와 *"보냈는데 pending"* 에 똑같이 `null` 을 주고, `eth_getTransactionByHash` 는 로드밸런싱된 공개 RPC 에서 그 트랜잭션을 본 적 없는 노드로 갈 수 있다.

**게다가 `AdminTxPort` 에는 영수증 조회 메서드가 없다.** `getTransactionReceipt` 는 `RelayerTxPort` 에만 있고, 민팅은 `AdminTxPort.mint` 로 나간다.

| | 정책 §7-3 | 이 티켓의 구현 |
|---|---|---|
| 판정 입력 | 영수증(`getTransactionReceipt`) | **인덱싱된 `Transfer` 로그 + `chain_events.blockHash`** |
| 금액·지갑 대조 | 영수증 로그 | **같은 `Transfer` 로그** (`to` → 사용자, `value` ↔ 충전 금액) |
| 필요한 포트 | `AdminTxPort` 에 없는 메서드 | 이미 있는 것으로 끝난다 |

**코드와 설정을 먼저 믿는다**(CLAUDE.md §3). 로그 기반이 같은 사실을 주면서 303 의 함정을 피하고 포트 추가도 필요 없다. **정책 §7-3 을 로그 기반으로 고쳐야 한다.**

⚠️ **여기서 잃는 것이 하나 있다 — 되돌려진(`status = 0`) 민팅은 로그를 남기지 않으므로 이 경로로 감지되지 않는다.** 정책 §5-1 ④(*"영수증 `status = 0`"*)가 그 감지를 **359** 에 배정했으므로 이 티켓의 누락은 아니지만, **359 는 `AdminTxPort`(또는 `ChainPort`)에 영수증 조회를 추가해야 한다.** 그리고 303 의 경고대로 `null` 응답을 *"실패"* 로 읽으면 안 된다.

### 7-2. 🔴 정책 §2-2 는 전환 지점을 `transfer.ts` 로 지목하지만 **거기서는 불가능하다**

정책 §2-2 첫 행이 *"`transfer.ts:132` 민팅 확정 → **최종 확정 확인 후** `soft −= softGranted` · `hard += value` …"* 로 적었다. 그러나 [`handler.type.ts`](../../../be/src/indexer/handlers/handler.type.ts) 의 불변식 1 이 핸들러의 **외부 네트워크 호출을 금지**하고, 인덱서는 한 틱을 하나의 DB 트랜잭션으로 처리한다. *"최종 확정 확인"* 자체가 그 자리에서 불가능하다.

**그리고 더 큰 문제**: 핸들러 안에서 보류를 고르면 같은 이벤트가 다시 오지 않으므로 그 충전은 **영원히 재검사되지 않는다**(§1-1). 정책 §4-2 의 *"다음 틱에 다시 본다"* 가 성립하려면 대기 상태가 DB 에 남아야 한다.

→ 전환 지점을 **별도 스케줄러**로 옮겼다. 정책 §7-4 가 이예준에게 *"확정 인덱서·확정 모사"* 를 배정했으므로 소유 범위 안이지만, **정책 §2-2 의 그 행은 수정이 필요하다.**

### 7-3. ⚠️ 정책 §1-2 와 §7-2 가 서로 모순된다 — `pointBalance` 의 의미

§1-2 는 이렇게 적었다.

> **API 필드명 `pointBalance` 는 유지한다.** … 그 값의 정의를 *"가용 베팅액"* 으로 못 박는다 — 지금도 그 필드는 베팅 접수에서 차감된 뒤의 값이라 **의미가 바뀌지 않는다.**

그런데 §7-2 는 같은 변화를 **의미가 바뀌는 것으로** 설명한다.

> 지금은 `pointBalance` 하나뿐이라 *"1700 있는데 왜 1000 밖에 인출이 안 되지"* 를 화면이 설명할 수 없다.

**§7-2 가 맞다.** 지금의 `pointBalance` 는 민팅 확정에서만 늘어나므로 **미확정 충전(Soft)을 절대 포함하지 않는다.** 새 정의는 Soft 를 포함하므로, 사용자가 보는 숫자에 **인출할 수 없는 금액이 섞인다.** 예약 차감 여부만 놓고 *"의미가 바뀌지 않는다"* 고 한 것은 부분만 본 것이다.

이 문장이 위험한 이유: 356(잔액 API)과 362(화면)가 §1-2 만 읽으면 *"기존 표시를 그대로 두어도 된다"* 고 판단한다. 실제로는 **인출 가능액을 함께 보여 주지 않으면 그 화면은 사용자를 오해시킨다** — §7-2 가 전용 엔드포인트를 만든 이유가 그것이다.

### 7-4. ⚠️ 정책 §5-1 ⑤ 는 `hardBalance` 가 **음수**가 되는 경우를 다루지 않는다

⑤ 재조직 되돌림의 처방은 `hard −= V · soft += V · softGranted = V 복원 · status = PAID` 이고, 이상 상태의 판별로 `hardReserved > hardBalance` 를 든다.

그런데 그 Hard 를 **이미 소비한** 경우(베팅이 온체인 확정되어 `hard −= amount` · `hardReserved −= amount` 가 끝난 뒤)를 넣어 보면:

```text
민팅 1000 확정        → hard 1000 · hardReserved 0
베팅 1000 온체인 확정 → hard    0 · hardReserved 0
민팅 블록 재조직      → hard −= 1000 → hard = −1000   ← I2 · I7 · I8 동시 위반
```

`hardReserved(0) > hardBalance(−1000)` 이므로 판별식에는 걸린다. 그러나 처방인 *"후속 예약을 보류 대상으로 표시"* 는 **음수 잔액을 되돌리지 못한다.** 나간 토큰은 이미 마켓에 있다.

깊은 재조직에서만 생기고(베팅 블록도 함께 뒤집혔을 것이므로 DB 와 체인이 엇갈린 상태다) 359·363 의 영역이지만, **정책이 처방을 갖고 있지 않다는 사실은 지금 적어 두어야 한다.**

### 7-5. 🔴 고쳤다 — 판정 대기열의 **선두 막힘**

내 구현 결함이었다. 후보 조회가 `createdAt` 오름차순 + 상한 20 인데, **다른 체인에서 관측된 줄은 영원히 판정 불가(`UNKNOWN`)** 다. 그런 줄 20개가 앞에 서면 **이후의 정상 충전이 하나도 확정되지 않는다.**

체인 전환([365](https://ssafy.atlassian.net/browse/S15P21A503-365))이 예정돼 있어 가상의 상황이 아니다. 후보 조회에 `chainId = CHAIN_ID` 를 넣어 막았고, 20건을 심어 상한을 채우는 통합 회귀 스펙을 추가했다. **그 조건을 지우면 그 스펙만 깨진다**(실측).

| 남은 선두 막힘 요인 | 처리 |
|---|---|
| `REORGED` (영구히 확정되지 않는다) | **359 가 `FAILED` 로 걷어 가야 창이 비워진다.** 359 미구현 상태에서는 재조직 한 건이 창을 차지한다 — [§6-2](#6-2-남은-위험) 위험 표에 넣었다 |
| RPC 장애로 전건 `UNKNOWN` | 전역 정지이므로 선두 막힘이 아니다. 복구되면 그대로 진행된다 |

### 7-6. 🔴 고쳤다 — FIFO 폴백을 좁히지 **않는** 근거를 명시

폴백을 *"`txHash` 가 없는 줄만"* 으로 좁히는 것이 더 정확해 보이고 정책 §7-3 의 문장도 그렇게 읽힌다. 그런데 그러면 이런 경우에 **체인의 토큰이 원장에 영구히 반영되지 않는다.**

```text
첫 전송 → 해시 기록 실패 (txHash NULL)
복구가 재전송 → 새 해시 T2 기록
그 사이 첫 민팅이 채굴됨 → 로그의 해시는 T1

해시 매칭 실패(T1 ≠ T2) → 폴백이 "txHash NULL" 만 본다면 → 이 줄은 후보가 아니다
→ 아무 줄에도 연결되지 않는다 → hardBalance ≠ balanceOf(지갑)  (정책 I7 영구 위반)
```

금액이 같은 미연결 줄에 붙이는 쪽이 낫다 — **온체인 민팅 한 건이 원장 한 줄에 정확히 한 번 반영되는 성질은 좌표 유니크와 미연결 조건이 유지한다.** 어느 줄에 붙었는지만 달라진다. 이 판단을 `findCharge` 주석에 근거와 함께 남겼다.

### 7-7. 검증된 것 — 문제가 없었던 항목

의심해서 코드로 확인했지만 **문제가 아니었던** 것들도 적어 둔다. 다시 의심하지 않기 위해서다.

| 확인한 것 | 결과 |
|---|---|
| 정책 §6-2 이관 공식의 미결 베팅 집합이 `QUEUED` 뿐인 것 | **맞다.** `BET_STATUSES` 는 `['QUEUED','CONFIRMED','REJECTED']` 3개뿐이고, 배치 전송 중인 베팅도 `QUEUED` 로 남는다(`batchId` 만 채워진다) |
| 정책 §8-1 · §8-2 시나리오 표의 숫자 | 단계마다 직접 계산해 **전부 일치**. I4·I5 검산도 맞는다 |
| 정책 I9 (`softReserved > 0 → hardReserved = hardBalance`)의 귀납 | 성립한다. `rebalance` 후 `X = min(softReserved, 가용Hard)` 라 두 값 중 하나가 0 이 된다 |
| 정책 §3-2 의 *"전환이 항상 가능함"* 증명 | 성립한다. 필요량 `≤ V ≤ 가용 Hard` |
| 정책 §3-1 접수 조건이 `amount ≤ 가용 베팅액` 과 동등한지 | 동등하다 |
| 재민팅 복구와 확정 판정의 배타성 | `txHash: null` ↔ `txHash: not null` + `logIndex: not null` 로 배타적. 회귀 스펙 추가 |

### 7-8. 보고만 하고 손대지 않은 것

| 대상 | 내용 |
|---|---|
| [`point-transactions.service.ts`](../../../be/src/modules/point-transactions/point-transactions.service.ts) `FAIL_LEDGER_ON` 주석의 표 | *"나갔다 → **인덱서가** `(userId, CHARGE, PAID, amount)` 로 짝을 찾아 **`COMPLETED`**"* 행이 이 변경으로 낡았다. 이제 인덱서는 연결까지만 하고 `COMPLETED` 는 확정 판정이 한다. 자가 복구 자체는 그대로 동작한다. **이정태 파일이고 355~359 가 동시에 편집 중이라 충돌을 만들지 않기 위해 손대지 않았다** — 356/357 작업 때 함께 고쳐 주기를 |
| `RpcChainAdapter.close()` | **아무도 부르지 않는다.** 원래부터 죽어 있던 코드라 지우지 않았다(CLAUDE.md §2-3). 같은 이유로 내가 만들던 `RpcFinalityAdapter.close()` 는 **삭제했다** — 내가 만든 dead code 는 내가 치운다 |

### 7-9. 정책 문서에 정정 절을 덧붙였다 — **본문은 고치지 않았다**

354 는 이정태의 완료된 정본이고, 문서 머리말이 *"다르게 구현해야 할 이유를 찾으면 구현을 바꾸기 전에 이 문서를 고치고 두 담당자가 합의한다"* 고 정했다. **그래서 본문을 고치지 않고 [`354` 문서 맨 뒤에 §10 정정 사항 절](./S15P21A503-354-soft-hard-balance-policy.md#10-정정-사항--358-구현-후-확인됨)을 덧붙였다.** 머리말에 그 절을 가리키는 한 줄도 함께 넣었다 — 덧붙이기만 하면 §7-3 이나 §1-2 를 읽는 사람이 정정을 못 보고 지나친다.

**이정태 확인 대기 중이다.** 본문에 반영하는 것은 그의 판단이다.

| 절 | 제안 (354 §10 에 근거를 적었다) |
|---|---|
| §7-3 | 영수증 조회 → **인덱싱된 `Transfer` 로그 + `chain_events.blockHash`** 로 교체. 되돌려진 민팅 감지는 359 가 영수증 조회를 추가해 맡는다고 명시 ([7-1](#7-1--정책-7-3-의-영수증을-조회해-판정한다-는-이미-머지된-결정과-충돌한다)) |
| §2-2 첫 행 | 전환 지점을 `transfer.ts` → **확정 판정 스케줄러**로 정정 ([7-2](#7-2--정책-2-2-는-전환-지점을-transferts-로-지목하지만-거기서는-불가능하다)) |
| §1-2 | *"의미가 바뀌지 않는다"* → **"예약 차감 성질은 같지만 Soft 가 포함되어 인출 불가액이 섞인다"** 로 정정 ([7-3](#7-3--정책-1-2-와-7-2-가-서로-모순된다--pointbalance-의-의미)) |
| §1-1 | `point_transactions.blockHash` 컬럼 **삭제** — `chain_events` 조인으로 대체됐고 소비자가 없다 ([§2](#2-왜-chain_events-를-조인하는가)) |
| §5-1 ⑤ | `hardBalance` 음수 가능성과 처방 부재를 명시 ([7-4](#7-4--정책-5-1--는-hardbalance-가-음수가-되는-경우를-다루지-않는다)) |
| §7-3 (폴백) | FIFO 폴백을 *"`txHash` 가 없는 줄"* 로 좁히면 **안 된다**는 것과, 폴백에 **미연결(`logIndex IS NULL`) 조건이 필수**라는 것을 명시 ([7-6](#7-6--고쳤다--fifo-폴백을-좁히지-않는-근거를-명시)) |

---
