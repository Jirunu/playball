# S15P21A503-453 — 최종 확정 큐의 전역 블로킹 해소

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-453](https://ssafy.atlassian.net/browse/S15P21A503-453) |
| 제목 | `[BE] 최종 확정 큐의 전역 블로킹 해소` |
| 브랜치 | `bugfix/S15P21A503-453-finality-queue-backoff` (base `develop` = `7c67ac6`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP | 5 · 우선순위 High |
| 해소 대상 | `FIN-02` 🔴 (전역 블로킹) · `FIN-01` 🔴 → **431·핸들러 연계 및 통합 검증** (§2-2) |
| 후속 | **[369]** `Amoy Hard 전환 검증` 의 선행 |

**완료 기준 (티켓 원문)**

> `REORGED` 및 반복 `UNKNOWN` 줄이 FIFO 슬롯을 점유하지 않는다(**상태 분리 또는 `updatedAt` 백오프**). 그런 줄이 20건 차 있어도 신규 `FINAL` 줄이 정상 확정되는지 테스트로 확인한다. 재포함된 tx 가 결국 확정에 도달하는 경로를 만든다.

> 🔴 **오늘 MVP 릴리즈 대상이다.** 배포 전 반드시 고쳐야 하는 둘 중 하나로 분류했다(다른 하나는 [481]).

---

## 1. 왜 이 작업이 필요한가

### 1-1. 판정 불가 줄 하나가 **모든 사용자의 충전 확정을 멈춘다**

`be/src/indexer/mint-finality.service.ts` `tick()`

```ts
const rows = await this.prisma.pointTransaction.findMany({
  where: { direction: CHARGE, status: PAID, chainId, txHash: {not:null}, logIndex: {not:null} },
  orderBy: { createdAt: 'asc' },     // ← 고정 FIFO
  take: SCAN_BATCH_SIZE,             // ← 20
});
```

그리고 `judge()` 의 두 분기가 **아무것도 쓰지 않는다.**

```ts
case 'REORGED': { ...warn만...; result.reorged += 1; return; }   // PAID 그대로
case 'UNKNOWN': { result.unknown += 1; return; }                  // PAID 그대로
```

`observed === null`(관측 원장 줄 없음)도 같다 — `warn` 후 `unknown += 1`.

**`status` 도 좌표도 `createdAt` 도 안 바뀌므로 그 줄은 다음 틱에도 정확히 같은 자리에 있다.** 그런 줄이 20개 쌓이면 `take: 20` 이 그것만 집어 오고 **뒤에 선 정상 충전은 영원히 확정되지 않는다.**

### 1-2. 코드 자신이 이 메커니즘을 이미 설명해 두었다

같은 조회의 주석이다.

> 🔴 **지금 붙어 있는 체인의 줄만 본다.** 다른 체인에서 관측된 줄은 이 체인에 존재할 이유가 없어 언제나 판정 불가(`UNKNOWN`)로 남는다. 후보를 오래된 것부터 상한만큼 집으므로, 그런 줄을 후보에 넣으면 **대기열 선두를 영구히 막아 이후의 정상 충전이 하나도 확정되지 않는다.**

**정확히 같은 위험을 알고 `chainId` 필터로 한 갈래만 막았다.** `REORGED` 와 그 밖의 `UNKNOWN` 에는 같은 방어가 없다.

### 1-3. 확정이 멈추면 무엇이 멈추나

`complete()` 가 `confirmToHard` 를 부른다 — **Soft → Hard 전환**이다. 그것이 멈추면

- 사용자는 충전했는데 `hardBalance` 가 안 는다 → **온체인 전송·인출을 못 한다**
- Soft 는 늘어난 채 남아 `SOFT_LIMIT_EXCEEDED` 로 **추가 충전까지 막힌다**
- 릴레이어는 `reservedSoft > 0` 인 베팅을 안 싣는다 → **그 사용자의 베팅이 전송되지 않는다**

**한 사람의 판정 불가 줄이 전체 사용자의 충전을 멈춘다.**

### 1-4. Amoy 는 리오그가 실재하는 체인이다

티켓이 못 박았다. 로컬 하드햇에서는 `REORGED` 가 안 나와 시연 리허설로는 드러나지 않는다.

---

## 2. 현재 상태

### 2-1. 세 단계가 **좌표 완성도**로 나뉜다 — 이것이 이 티켓의 안전 근거다

| 단계 | 후보 조건 | 후보 정렬 |
|---|---|---|
| `charge-mint.worker` | `txHash IS NULL` | `updatedAt` 임계 |
| `charge-recovery` | `txHash NOT NULL` · **`logIndex IS NULL`** | `updatedAt` 임계 |
| **`MintFinalityService`** | `txHash NOT NULL` · **`logIndex NOT NULL`** | `createdAt asc` |

**셋의 후보 집합이 서로 겹치지 않는다.** 그래서 이 티켓이 `updatedAt` 을 밀어도 앞의 두 단계에 영향이 없다 — 전수 확인했다(§6-함정1).

### 2-2. 🔴 `FIN-01`(재포함)은 **3자 연계로 완결된다** (431 단독이 아니다)

티켓 완료 기준이 *"재포함된 tx 가 결국 확정에 도달하는 경로를 만든다"* 를 요구했다.
감사 `FIN-01` 은 *"재조직으로 tx 가 다른 블록에 재포함되면 그 충전이 영구히 확정되지 않는다"* 로 잡은 결함이다.

이 경로는 한 컴포넌트가 혼자 만드는 것이 아니라, **저장소의 세 컴포넌트가 이어받아 완결한다.**

```text
① [431] ReorgService.relinkPending
   ├─ 새 블록 관측이 이미 있음  → 좌표 즉시 갱신 (blockNumber, logIndex)
   └─ 아직 관측 안 됨 (일반적)  → 좌표 비움 (logIndex: null, blockNumber: null)
          │
          ▼ (새 블록에서 tx 가 채굴되고 인덱서가 Transfer 이벤트를 수신)
② indexer/handlers/transfer.ts findCharge
   └─ `logIndex: null` 인 기존 충전 줄을 txHash 로 짚어 새 좌표 연결!
          │
          ▼ (좌표가 채워져 다시 logIndex: { not: null } 후보다 됨)
③ [453] MintFinalityService (이 티켓)
   └─ 새 블록의 최종성을 확인하고, 최종 확정(FINAL) 시 `complete()` 로 Hard 전환 종결!
```

- **431 의 역할**: 뒤집힌 줄의 구 좌표를 끊어 주거나 새 좌표로 짚는다. 좌표가 비면 확정 대기열(`logIndex: {not: null}`)에서 자연스럽게 빠진다.
- **transfer 핸들러의 역할**: 재채굴된 민팅 로그를 `logIndex: null` 인 기존 줄에 다시 붙여 새 좌표를 완성한다.
- **453(이 티켓)의 역할**: 갱신된 좌표를 받아 최종 확정을 짓고 Hard 잔액으로 전환한다.

> 🔴 **따라서 453 이 FIN-01 을 위한 별도 로직을 중복 구현할 필요는 없다.**
> 다만 티켓 완료 기준을 온전히 충족하려면, **이 3자 연계 경로를 거친 재포함 건이 실제로 최종 확정(COMPLETED)에 도달하는지 통합 테스트로 검증하고 잠가야 한다**(§4-2).

### 2-3. 그래도 남는 것 — `REORGED` 의 시간 창과 영구 `UNKNOWN`

| 남는 경로 | 왜 |
|---|---|
| `REORGED` — reorg 스케줄러가 그 블록을 처리하기 **전까지** | 그 사이 매 틱 큐 선두를 막는다 |
| `REORGED` — reorg 의 탐색 범위(`blockNumber > floor`) **밖** | 영구히 남는다 |
| `UNKNOWN` — `observed === null` | reorg 는 `chain_events` 에 있는 블록만 본다. **관측 줄이 없으면 reorg 대상도 아니다** |
| `UNKNOWN` — `finality.check` 가 판정 불가 | RPC 가 그 블록을 모른다. 일시적일 수도, 영구적일 수도 |

**`FIN-02` 의 핵심이 그대로 살아 있다.**

---

## 3. 무엇을 할 것인가

### 3-1. 판정 불가 줄을 **큐 뒤로 민다** (티켓이 제안한 `updatedAt` 백오프)

두 부분이다.

```ts
// ① 후보 정렬을 고정 FIFO 에서 백오프 순서로
orderBy: { updatedAt: 'asc' },

// ② 판정 불가일 때 그 사실을 원장에 조건부로 적는다 → @updatedAt 이 밀린다 → 줄이 뒤로 간다
// 🔴 `update` 가 아니라 `updateMany({ where: { id: row.id, status: PAID } })` 로 안전하게 쓴다.
// 판정 도중 타 서비스(환불·취소·431 좌표비움 등)에 의해 이미 상태가 바뀌었으면 덮어쓰지 않는다.
private async deferFinality(row: PendingMint, reason: string): Promise<void> {
  await this.prisma.pointTransaction.updateMany({
    where: { id: row.id, status: PAID },
    data: { failReason: truncate(reason) },
  });
}
```

**왜 이것으로 충분한가**: 판정 불가 줄은 검사될 때마다 맨 뒤로 간다. 20건이 차 있어도 **한 틱이면 전부 뒤로 밀리고 다음 틱에 신규 줄이 선두에 온다.** 상한을 늘리지 않고, 상태값도 늘리지 않는다.

**왜 `PENDING` 은 밀지 않는가**: `PENDING`(확인 수 미달)은 **정상 경로**다. 블록 확인 수가 차면 `FINAL` 로 전이되어 완료(`COMPLETED`)되면서 큐를 빠져나간다. 밀면 매 틱 전 후보에 불필요한 쓰기가 생기고 `failReason` 이 오염된다.

### 3-2. 상태값을 늘리지 않는다 — 접두사로 표현한다

`charge-fail-reason.ts` 가 이미 그 구조다.

> 정책 §7-2 가 원장 상태를 `PAID`·`COMPLETED`·`FAILED` 셋으로 고정했다. … 그 결과 *"같은 `PAID` 인데 조치가 다른"* 상황을 `failReason` 이 구분하게 됐다.

새 접두사 하나를 **그 카탈로그에** 추가한다.

```ts
/**
 * `PAID` — **최종 확정을 판정하지 못했다** (S15P21A503-453).
 *
 * 재조직이 감지됐거나, 관측 원장 줄이 없거나, 체인이 그 블록을 모른다. 셋 다 *"아직
 * 모른다"* 이고 **자동으로 다시 본다** — 잔액도 상태도 건드리지 않는다.
 *
 * 🔴 이 값을 쓰는 진짜 목적은 **`updatedAt` 을 미는 것**이다. 확정 큐가 `updatedAt asc`
 * 로 후보를 집으므로, 판정 불가 줄이 매 틱 뒤로 밀려 **선두를 영구히 막지 않는다**
 * (감사 FIN-02).
 */
MINT_FINALITY_UNRESOLVED: 'MINT_FINALITY_UNRESOLVED:',
```

**`MANUAL_ACTION_REQUIRED` 에는 넣지 않는다** — 자동으로 수렴하는 사유다. 그 파일의 주석이 이미 규칙을 적어 두었다(*"자동으로 수렴하는 사유는 넣지 않는다 — 넣으면 운영이 볼 필요 없는 줄까지 매일 쌓인다"*).

### 3-3. 사유 문구가 세 갈래를 구분한다 (헬퍼 `deferFinality` 호출)

```ts
// 1) 관측 원장 줄 없음
await this.deferFinality(
  row,
  `${CHARGE_FAIL_REASON.MINT_FINALITY_UNRESOLVED} 관측 원장 줄이 없습니다. txHash=${row.txHash}`,
);

// 2) REORGED 감지
await this.deferFinality(
  row,
  `${CHARGE_FAIL_REASON.MINT_FINALITY_UNRESOLVED} 재조직이 감지되어 확정을 보류했습니다. blockNumber=${observed.blockNumber.toString()}`,
);

// 3) UNKNOWN 판정
await this.deferFinality(
  row,
  `${CHARGE_FAIL_REASON.MINT_FINALITY_UNRESOLVED} 체인이 블록을 판정하지 못했습니다. blockNumber=${observed.blockNumber.toString()}`,
);
```

접두사 하나로 운영 질의를 단순하게 두고, 원인은 뒤에 붙인다. 공통 헬퍼로 묶어 중복을 제거한다.

### 3-4. `MintFinalityResult` 에 카운터를 더하지 않는다

`reorged` · `unknown` 이 이미 있다. **늘릴 필요가 없다.**

### 3-5. 파일 목록

| 파일 | 구분 | 변경 |
|---|---|---|
| `be/src/modules/point-transactions/charge-fail-reason.ts` | MODIFY | `MINT_FINALITY_UNRESOLVED` 접두사 추가 |
| `be/src/indexer/mint-finality.service.ts` | MODIFY | `orderBy: updatedAt asc` · `deferFinality` 조건부 백오프 쓰기 |
| `be/src/indexer/mint-finality.service.spec.ts` | MODIFY | 판정 불가 3갈래 백오프 쓰기 및 `PENDING` 쓰기 미발생 테스트 |
| `be/src/modules/point-transactions/charge-fail-reason.spec.ts` | MODIFY | `AUTO_RESOLVING` 배열에 접두사 추가 (분류 누락 가드 통과) |
| `be/test/mint-confirm.integration-spec.ts` | MODIFY | **20건 막힌 상태에서 신규 확정** + **재포함 tx 최종 확정 도달** (완료 기준) |
| `docs/plan\|result/backend/S15P21A503-453-*.md` | NEW | 계획서 · 결과 문서 |

**DB 변경 없음. 마이그레이션 없음. API 변경 없음.**

⚠️ **`indexer/` 가 `modules/point-transactions/` 를 import 해도 되는가** — §6-함정2 에서 확인한다. 안 되면 접두사를 다른 곳에 둔다.

**커밋 메시지**

```text
fix: [S15P21A503-453] 확정 큐에 updatedAt 백오프를 넣어 전역 블로킹 해소
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 🔴 **20건이 막고 있어도 신규 `FINAL` 이 확정된다** | **통합(실 DB)**: 판정 불가 20건 + `FINAL` 1건 → 틱 2회 안에 그 1건이 `COMPLETED` (완료 기준) |
| 2 | 🔴 **재포함된 tx 가 결국 확정에 도달한다** | **통합(실 DB)**: 리오그 후 좌표 재연결된 충전 줄 → `MintFinalityService` 틱에서 `FINAL` 판정 시 `COMPLETED` 로 확정 및 Hard 잔액 증가 (완료 기준) |
| 3 | 판정 불가 줄이 뒤로 밀린다 | 통합: 틱 1회 뒤 그 20건의 `updatedAt` 이 전부 밀렸다 |
| 4 | `REORGED` 가 백오프 표식을 쓴다 | 단위: `pointTransaction.updateMany` 가 `status: PAID` 조건으로 `MINT_FINALITY_UNRESOLVED:` 1회 호출 |
| 5 | `observed === null` 도 같다 | 단위: `updateMany` 1회 호출 |
| 6 | `UNKNOWN` 판정도 같다 | 단위: `updateMany` 1회 호출 |
| 7 | 🔴 **`PENDING` 은 안 민다** | 단위: `updateMany` 미호출 — 정상 경로에 불필요한 쓰기를 만들지 않는다 |
| 8 | 🔴 **이미 종료된 줄은 덮어쓰지 않는다** | 단위: `status !== PAID`(취소·환불·완료)인 줄은 `deferFinality` 쓰기 가드(`where: status: PAID`)로 무시 |
| 9 | 🔴 **잔액·상태를 안 건드린다** | 단위: 판정 불가 시 `$executeRaw` 미호출 · `status` 가 `PAID` 그대로 |
| 10 | 후보 정렬 | 단위: `findMany` 인자가 `orderBy: { updatedAt: 'asc' }` |
| 11 | 접두사 분류 | 단위: `charge-fail-reason.spec.ts` 에서 `AUTO_RESOLVING` 에 속해 단정 통과 |
| 12 | **변이 1** | `orderBy` 를 `createdAt` 으로 되돌리기 → 1·10 이 깨지는가 |
| 13 | **변이 2** | 백오프 쓰기 제거 → 1·3·4 가 깨지는가 |
| 14 | 회귀 | `pnpm test` |
| 15 | 정적 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

**역방향 잠금 예상**: `mint-finality.service.spec.ts` 가 *"`REORGED` 면 아무것도 쓰지 않는다"* 를 단정하고 있으면 깨진다. **뒤집는 것이 이 티켓의 목적**이다 — 단, *"잔액·상태를 안 건드린다"* 는 유지되므로 그 부분 단정은 그대로 둔다.

---

## 5. 하지 않을 것

- ❌ **`FIN-01` 별도 중복 로직 구현** — 431 + transfer 핸들러 + 453 의 3자 연계 경로로 완결된다(§2-2). 별도 로직을 더 만들지 않고, 그 경로가 확정에 도달함을 통합 테스트(§4-2)로 잠근다
- ❌ **상태값 추가** — 정책 §7-2 가 원장 상태를 셋으로 고정했다. 접두사로 표현한다
- ❌ **`SCAN_BATCH_SIZE` 를 늘리기** — 상한을 키워도 막는 줄이 그만큼 늘면 같은 일이 난다. **순서를 고치는 것이 근본이다**
- ❌ **판정 불가 줄을 `FAILED` 로** — *"모른다"* 는 실패가 아니다. Soft 를 회수하면 늦게 확정된 민팅이 잔액 없이 확정된다(`MINT_DELAY_MANUAL_REVIEW` 가 같은 판단을 적어 두었다)
- ❌ **재시도 상한 / 사람 부르기** — 무한 재시도를 끊는 것은 **[457]**(health 노출)·별도 판단. 이 티켓은 *"막지 않게"* 까지다
- ❌ **`reorg.service` 손대기** — 431 담당자의 영역이고 지금 필요 없다

---

## 6. 함정과 대응

### 함정 1 — 🔴 `updatedAt` 을 미는 것이 다른 잡을 굶기지 않는가

`point_transactions.updatedAt` 을 후보 조건으로 쓰는 곳을 전수 확인했다.

| 곳 | 조건 | 이 티켓 후보와 겹치나 |
|---|---|---|
| `charge-mint.worker.ts:204` | `txHash IS NULL` + `updatedAt <= t` | ❌ (좌표 없음) |
| `charge-recovery.service.ts:174` | `txHash NOT NULL` · **`logIndex IS NULL`** + `updatedAt <= t` | ❌ (`logIndex` 없음) |
| `charge-recovery.service.ts:424` | `users.reconciledAt < users.updatedAt` | ❌ (다른 테이블) |

**확정 큐 후보는 `logIndex NOT NULL` 이라 셋 어디에도 안 걸린다.** 세 단계가 좌표 완성도로 분리돼 있는 덕이다(§2-1).

⚠️ 그래도 구현 후 다시 `grep` 한다 — develop 이 오늘 하루에도 여러 번 움직였다.

### 함정 2 — 🟠 `indexer/` 가 `modules/` 를 import 할 수 있는가

`MINT_FINALITY_UNRESOLVED` 를 `charge-fail-reason.ts`(`modules/point-transactions/`)에 두면 `indexer/mint-finality.service.ts` 가 그것을 import 한다.

**`be/.dependency-cruiser.cjs` 를 읽어 확인했다 — 네 규칙 중 이 방향을 막는 것은 없다.**

| 규칙 | 막는 방향 |
|---|---|
| `no-cross-module-import` | `modules/X` → `modules/Y` |
| `modules-cannot-touch-indexer` | **`modules/` → `indexer/`** |
| `balance-must-stay-leaf` | `balance/` → `modules`·`indexer`·`relayer`·`clients` |
| `ports-only-no-adapter-import` | `modules`·`indexer` → `clients/*/adapters` |

두 번째가 **반대 방향**이다. 그 규칙의 이유(*"온체인 유래 데이터의 쓰기 주체는 인덱서뿐"*)도 `modules` 가 인덱서를 부르지 못하게 하는 것이지 그 역이 아니다.

⚠️ **다만 `indexer → modules` import 는 저장소에 선례가 없다** — 이 티켓이 첫 사례가 된다(전수 확인). 그래도 1번으로 간다.

- `MINT_FINALITY_UNRESOLVED` 는 **충전 전용**이다(`point_transactions` 에만 붙는다). `reorg-reason.ts` 가 `reorg/` 로 나간 이유는 *"같은 접두사가 `bets` 에도 붙게 돼 충전 전용 파일이 정본일 수 없다"* 였는데, **여기는 그 조건이 아니다**
- `mint-finality.service.ts` 는 이미 **충전 원장을 쓰는 인덱서 코드**다. 충전 접두사 정본을 참조하는 것이 자연스럽다
- 상수 하나에 새 파일을 만드는 것은 과하다 (CLAUDE §2-2)

**새 방향이라는 사실은 결과 문서와 MR 에 근거와 함께 남긴다.** `pnpm depcruise` 로 최종 확인한다.

### 함정 3 — 🟠 백오프 쓰기가 `REORG_RESTORED:` 를 덮는가

431 의 `relinkPending` 이 `failReason` 에 `REORG_RESTORED:` 를 쓴다. 그 뒤 확정 큐가 그 줄을 다시 보고 또 `REORGED` 를 받으면 표식을 덮어쓴다.

**괜찮다** — 덮어써도 둘 다 *"자동 재시도 중"* 버킷이고 `MANUAL_ACTION_REQUIRED` 가 아니다. 그리고 431 이 좌표를 갱신했다면 다음 판정은 `FINAL`/`PENDING` 이라 애초에 안 덮는다.

⚠️ 반대 순서(우리가 쓴 뒤 431 이 덮음)도 무해하다. **둘 다 종결 상태가 아니다.**

### 함정 4 — 매 틱 쓰기가 부담인가

판정 불가 줄 20개면 틱당 최대 20 UPDATE 다. `MINT_FINALITY_POLL_MS` 기본 3초 → **초당 7건**. 무시할 수준이고, **정상 상태에서는 판정 불가 줄이 0 이라 쓰기도 0** 이다.

### 함정 5 — `updatedAt asc` 가 신규 줄을 뒤로 보내지 않는가

신규 줄은 `updatedAt` 이 가장 최신이라 **맨 뒤**에 선다. 앞에 `PENDING` 20건이 있으면 기다린다.

**그것이 옳다** — `PENDING` 은 곧 확정될 줄이고, 확정되면 `COMPLETED` 가 되어 후보에서 빠진다. **큐가 실제로 흐른다.** 막는 것은 *"영원히 판정 불가한 줄"* 뿐이었고 그것을 이 티켓이 뒤로 민다.

### 함정 6 — 통합 테스트에서 20건을 어떻게 막히게 만드는가

`MockFinalityAdapter` 가 판정을 심을 수 있어야 한다. `finality.check` 가 `UNKNOWN` 을 주도록 심거나, **관측 원장 줄 없이** 좌표만 박아 `observed === null` 을 만드는 쪽이 더 쉽다.

후자는 목 어댑터 없이 DB 만으로 만들 수 있다 — `point_transactions` 에 좌표를 넣고 `chain_events` 에는 안 넣는다.

⚠️ **통합 테스트 타임스탬프 시딩 주의**: 판정 불가 20건이 틱 1 에서 먼저 집히고 뒤로 밀린 뒤 틱 2 에서 신규 1건이 선두로 올라오려면, **20건의 `updatedAt` 이 신규 1건보다 과거**여야 한다. 시드 데이터 생성 순서(`for` 문 생성 시 20건 먼저 생성 후 신규 1건 생성)로 이 시간차를 자연스럽게 확보한다.

### 함정 7 — 오늘 develop 이 계속 움직인다

이 세션 중에만 458·488·514·431 이 들어왔다. **MR 직전에 `origin/develop` 기준으로 다시 확인**하고, `pnpm --filter @app/shared build` 와 `pnpm generate` 를 함께 돌린다.

### 함정 8 — 🔴 `update` 대신 `updateMany` 조건부 쓰기를 해야 하는 이유

`pointTransaction.update({ where: { id: row.id } })` 로 무조건 쓰면, 판정 대기 중 타 서비스(충전 복구·환불·취소·431 좌표 비움 등)가 개입하여 줄의 상태나 사유를 바꿨을 때 **그 종결 상태를 덮어쓸 위험**이 있다.

- `complete(row)` 와 동일하게 **`updateMany({ where: { id: row.id, status: PAID } })`** 로 조건부 갱신한다. 상태가 이미 바뀐 줄은 0건 영향으로 안전하게 무시된다.
- 단위 테스트(`mint-finality.service.spec.ts`)의 `FakePrisma` 목 객체에도 `updateMany` 가 이미 정의되어 있어 mock 충돌 없이 깔끔하게 통과한다.

### 함정 9 — 🔴 `charge-fail-reason.spec.ts` 의 분류 가드가 즉시 깨진다

`charge-fail-reason.spec.ts` 는 *"모든 접두사가 두 분류 중 정확히 하나에 든다"* 를 검사한다.
`CHARGE_FAIL_REASON` 에 `MINT_FINALITY_UNRESOLVED` 를 추가하고 그 파일의 `AUTO_RESOLVING` 목록에 넣지 않으면 **단위 테스트가 즉시 깨진다.** 접두사 추가와 동시에 `AUTO_RESOLVING` 에 반드시 등록한다(§3-5).

---

## 7. 열린 질문

### Q1 🔴 백오프 방식(`updatedAt` 밀기)으로 가는 것에 동의하시는지

티켓이 *"상태 분리 또는 `updatedAt` 백오프"* 둘을 제시했다.

| 안 | 장점 | 단점 |
|---|---|---|
| **A. `updatedAt` 백오프 (권고)** | 상태값·컬럼을 안 늘린다. 마이그레이션 없음. **두 줄** | 판정 불가 줄에 매 틱 쓰기 |
| B. 상태 분리 | 후보 조회에서 아예 빠진다 | **원장 상태를 늘린다** — 정책 §7-2 위반. FE·인덱서·테스트가 아는 유니온이 넓어진다 |
| C. 별도 컬럼(`finalityCheckedAt`) | 의미가 명확 | **마이그레이션** — 릴리즈 당일에 스키마를 건드린다 |

> **권고: A.** 릴리즈 당일이라 마이그레이션과 공용 유니온 변경을 피한다. 그리고 저장소가 이미 `updatedAt` 백오프 관용구를 세 곳에서 쓰고 있다.

### Q2 🟡 `FIN-01` 을 431 이 해소했다고 보고 다시 구현하지 않는 것에 동의하시는지

§2-2 의 근거는 `relinkPending` 의 구현과 JSDoc, 그리고 transfer 핸들러의 재연결 로직이다. 완료 기준의 *"재포함된 tx 가 결국 확정에 도달하는 경로"* 는 3자 연계로 이미 열려 있다.

> **권고: 별도 중복 로직은 구현하지 않는다.** 대신 **431 + transfer 핸들러 + 453 연계 경로가 실제로 확정에 도달하는지 통합 테스트로 검증하고(§4-2)**, 결과 문서에 그 결과를 남긴다. 그것이 티켓 요구를 충족하면서 불필요한 중복 코드를 만들지 않는 정석이다.

### Q3 🔵 접두사를 `charge-fail-reason.ts` 에 두는 것

§6-함정2 의 의존성 확인에 달렸다.

> **권고: 허용되면 거기.** 접두사 정본이 그 파일이고, 운영 질의(`MANUAL_ACTION_REQUIRED`)도 거기서 파생된다.

---

## 8. 이 티켓이 남기는 것

```
431 ✅  재조직 좌표 재연결 — FIN-01 을 이미 해소
453 ⬅   판정 불가 줄을 큐 뒤로 밀어 전역 블로킹 해소 (FIN-02)
369     Amoy Hard 전환 검증 — 이 티켓이 선행이다
457     확정이 오래 막히는 것을 health 로 노출
```
