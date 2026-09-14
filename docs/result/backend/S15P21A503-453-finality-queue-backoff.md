# S15P21A503-453 결과 — 최종 확정 큐의 전역 블로킹 해소

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-453](https://ssafy.atlassian.net/browse/S15P21A503-453) `[BE] 최종 확정 큐의 전역 블로킹 해소` |
| 브랜치 | `bugfix/S15P21A503-453-finality-queue-backoff` (base `develop` = `7c67ac6`) |
| 계획서 | [S15P21A503-453-finality-queue-backoff.md](../../plan/backend/S15P21A503-453-finality-queue-backoff.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 해소 | `FIN-02` 🔴 · `FIN-01` 🔴(3자 연계의 ③) |

**한 줄 결과**
> 판정 불가 줄이 큐 선두를 영구히 막던 것을 **`updatedAt` 백오프**로 풀었다. 상태값도 컬럼도 늘리지 않았고 마이그레이션도 없다 — **바뀐 것은 정렬 한 줄과 판정 불가 3갈래의 조건부 쓰기다.**

---

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| **최종 확정(finality)** | 민팅이 실린 블록이 되돌려지지 않을 만큼 깊이 묻혔는지. `CHAIN_CONFIRMATIONS` 기본 5 |
| **확정 큐** | `MintFinalityService.tick()` 이 매 폴링마다 훑는 후보들. `PAID` + 좌표 3칸이 다 찬 충전 줄 |
| **판정 불가** | `REORGED` · `UNKNOWN` · 관측 원장 줄 없음. 셋 다 *"아직 모른다"* 이고 실패가 아니다 |
| **Soft → Hard 전환** | 확정된 충전의 잔액을 옮기는 것(`confirmToHard`). **확정 큐가 멈추면 이것이 멈춘다** |

---

## 1. 무엇이 문제였나

### 1-1. 판정 불가 줄 하나가 **모든 사용자의 충전 확정을 멈춘다**

```ts
orderBy: { createdAt: 'asc' },   // ← 고정 FIFO
take: SCAN_BATCH_SIZE,           // ← 20
...
case 'REORGED': { ...warn만...; return; }   // PAID 그대로, 아무것도 안 씀
case 'UNKNOWN': { result.unknown += 1; return; }
```

`observed === null`(관측 원장 줄 없음)도 같다.

**`status` 도 좌표도 `createdAt` 도 안 바뀌므로 그 줄은 다음 틱에도 정확히 같은 자리에 선다.** 20개가 쌓이면 `take: 20` 이 그것만 집어 오고 **뒤에 선 정상 충전은 영원히 확정되지 않는다.**

### 1-2. 코드 자신이 이 메커니즘을 이미 설명해 두었다

같은 조회의 주석이다.

> 후보를 오래된 것부터 상한만큼 집으므로, 그런 줄을 후보에 넣으면 **대기열 선두를 영구히 막아 이후의 정상 충전이 하나도 확정되지 않는다.**

**정확히 같은 위험을 알고 `chainId` 필터로 한 갈래만 막았다.** `REORGED` 와 그 밖의 `UNKNOWN` 에는 같은 방어가 없었다.

### 1-3. 확정이 멈추면 무엇이 멈추나

`complete()` 가 `confirmToHard` 를 부른다 — Soft → Hard 전환이다.

- 사용자는 충전했는데 `hardBalance` 가 안 는다 → **온체인 전송·인출 불가**
- Soft 가 늘어난 채 남아 `SOFT_LIMIT_EXCEEDED` 로 **추가 충전까지 막힌다**
- 릴레이어는 `reservedSoft > 0` 인 베팅을 안 싣는다 → **그 사용자의 베팅이 전송되지 않는다**

**한 사람의 판정 불가 줄이 전체 사용자를 멈춘다.** Amoy 는 리오그가 실재하는 체인이라 로컬 리허설로는 안 드러난다.

---

## 2. 구조

```
MintFinalityService.tick()
 ├── 후보 조회   PAID · chainId · txHash≠null · logIndex≠null
 │               orderBy: updatedAt asc   ⬅ 고정 FIFO 에서 바뀜
 │               take: 20                 (그대로)
 └── judge() 갈래
      ├─ FINAL     → complete() — Soft→Hard        (그대로)
      ├─ PENDING   → 아무것도 안 함                  ⬅ **일부러 안 민다**
      ├─ observed 없음 ─┐
      ├─ UNKNOWN      ─┼→ deferFinality()          ⬅ 신규. failReason 을 써 updatedAt 을 민다
      └─ REORGED      ─┘
```

| 파일 | 변경 |
|---|---|
| `be/src/modules/point-transactions/charge-fail-reason.ts` | `MINT_FINALITY_UNRESOLVED` 접두사 |
| `be/src/indexer/mint-finality.service.ts` | `orderBy` · `deferFinality` · 3갈래 호출 |
| `be/src/indexer/mint-finality.service.spec.ts` | 역방향 잠금 2건 확장 · 신규 3건 |
| `be/src/modules/point-transactions/charge-fail-reason.spec.ts` | `AUTO_RESOLVING` 분류 |
| `be/test/mint-confirm.integration-spec.ts` | 신규 3건 (완료 기준) |

**DB 변경 없음. 마이그레이션 없음. API 변경 없음.**

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 정렬 한 줄이 핵심이다

```ts
// 🔴 **고정 FIFO 가 아니라 백오프 순서다** (S15P21A503-453, 감사 FIN-02).
// … 이제 판정 불가일 때 deferFinality 가 사유를 적어 `@updatedAt` 을 밀므로,
// 그 줄은 뒤로 가고 다음 틱에 다른 후보가 선두에 온다.
orderBy: { updatedAt: 'asc' },
```

`take` 를 키우지 않았다. **상한을 늘려도 막는 줄이 그만큼 늘면 같은 일이 난다 — 순서가 근본이다.**

### 3-2. 상태값을 늘리지 않았다 — 접두사로 표현한다

정책 §7-2 가 원장 상태를 `PAID`·`COMPLETED`·`FAILED` 셋으로 고정했고, `charge-fail-reason.ts` 가 *"같은 `PAID` 인데 조치가 다른"* 상황을 접두사로 구분하는 구조를 이미 갖고 있다. 거기에 하나를 더했다.

```ts
/**
 * `PAID` — **최종 확정을 판정하지 못했다** (S15P21A503-453).
 * …
 * ## 🔴 이 값을 쓰는 진짜 목적은 `updatedAt` 을 미는 것이다
 * …
 * 그래서 이 접두사는 **사람을 부르는 표식이 아니라 백오프의 부산물**이다.
 */
MINT_FINALITY_UNRESOLVED: 'MINT_FINALITY_UNRESOLVED:',
```

**`MANUAL_ACTION_REQUIRED` 에 넣지 않았다.** 자동으로 수렴하는 사유이고, 그 파일이 이미 규칙을 적어 두었다(*"넣으면 운영이 볼 필요 없는 줄까지 매일 쌓인다"*). 스펙의 `AUTO_RESOLVING` 에 넣어 **분류 누락 가드**를 통과시켰다.

### 3-3. 🔴 조건부 갱신이다

```ts
private async deferFinality(row: PendingMint, reason: string): Promise<void> {
  await this.prisma.pointTransaction.updateMany({
    where: { id: row.id, status: PAID },
    data: { failReason: truncate(reason) },
  });
}
```

`update` 가 아니라 `updateMany` + `status: PAID` 가드다. **판정하는 동안 다른 경로가 그 줄을 종결시켰을 수 있다** — 재조직 되돌림·환불·복구가 전부 같은 줄을 만진다. 그때 덮어쓰면 종결된 줄에 진행 중 표식이 다시 붙는다. 안 맞으면 `count: 0` 이고 아무 일도 없다.

**잔액도 상태도 안 건드린다.** *"모른다"* 는 실패가 아니다 — 여기서 회수하면 늦게 확정된 민팅이 잔액 없이 확정된다(`MINT_DELAY_MANUAL_REVIEW` 가 같은 판단을 적어 두었다).

### 3-4. `PENDING` 은 일부러 밀지 않는다

확인 수 미달은 **정상 경로**다. 곧 확정될 줄이라 선두에 있는 것이 맞고, 밀면 매 틱 전 후보에 쓰기가 생기며 `failReason` 이 오염된다. **테스트로 못 박았다.**

### 3-5. 사유가 세 갈래를 구분한다

접두사 하나로 운영 질의를 단순하게 두고 원인은 뒤에 붙인다.

```
MINT_FINALITY_UNRESOLVED: 관측 원장 줄이 없습니다. txHash=…
MINT_FINALITY_UNRESOLVED: 재조직이 감지되어 확정을 보류했습니다. blockNumber=…
MINT_FINALITY_UNRESOLVED: 체인이 블록을 판정하지 못했습니다. blockNumber=…
```

### 3-6. ⚠️ `indexer → modules` 는 저장소 **첫 사례**다

`be/.dependency-cruiser.cjs` 의 네 규칙 중 이 방향을 막는 것은 없다 — 두 번째 규칙(`modules-cannot-touch-indexer`)이 **반대 방향**이고, 그 이유(*"온체인 유래 데이터의 쓰기 주체는 인덱서뿐"*)도 역방향에는 해당하지 않는다. `pnpm depcruise` 통과를 확인했다.

그래도 선례가 없어 import 자리에 근거를 적었다.

```ts
// 🔴 `indexer/` 가 `modules/` 를 부르는 **첫 사례**다 (S15P21A503-453).
// … 이 접두사는 **충전 전용**이고 이 서비스는 이미 충전 원장을 쓰는 코드라,
// 접두사 정본이 있는 곳을 그대로 참조한다.
```

`REORG_RESTORED` 가 `reorg/` 로 나간 것은 **같은 접두사가 `bets` 에도 붙게 됐기** 때문인데, 여기는 그 조건이 아니다(`point_transactions` 전용).

---

## 4. 검증 결과

### 4-1. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** |
| `be` 단위 | **978 passed** — +3 |
| `be` e2e·통합 | **723 passed** · 29 skipped · 6 todo — +3 |

신규 6건:

| 테스트 | 잠그는 것 |
|---|---|
| 🔴 `UNKNOWN`·`REORGED` 면 사유를 적어 큐 뒤로 민다 (단위 ×2) | `updateMany` 인자 통째 — `status: PAID` 가드 포함 |
| 🔴 `PENDING` 은 큐에서 밀지 않는다 (단위) | `updateMany` 미호출 |
| 🔴 **상한만큼(20건) 막혀 있어도 신규 `FINAL` 이 확정된다** (통합) | 틱1 `confirmed 0`·`unknown 20` → 틱2 `confirmed 1` · 잔액 반영 |
| 🔴 막힌 줄은 잔액·상태를 유지한 채 사유만 받는다 (통합) | `PAID` 유지 · 접두사 · 잔액 0 |
| 🔴 재조직 뒤 좌표가 갱신되면 확정에 도달한다 (통합) | `REORGED` 보류 → 좌표 갱신 → `COMPLETED` + 잔액 |

통합 1번이 **티켓의 완료 기준 그 자체**다. 막힌 20건은 좌표만 박고 `chain_events` 를 안 넣어 만들었다 — 목 어댑터를 건드리지 않아 다른 테스트와 간섭하지 않는다.

### 4-2. 변이 실측 2건

| 되돌린 것 | 결과 |
|---|---|
| `orderBy` 를 `createdAt asc` 로 | 단위 **1 failed / 13** · **통합 1 failed / 37** |
| `deferFinality` 의 쓰기 제거 | 단위 **2 failed / 12** · **통합 3 failed / 35** |

둘 다 원복 후 전체 통과 확인. **두 변경이 각각 독립적으로 필요하다는 것이 확인됐다** — 정렬만 바꾸거나 쓰기만 넣어서는 큐가 안 흐른다.

### 4-3. 역방향 잠금 2건 — 확장했다

```ts
// 전 — 판정 불가 3종에 "원장도 안 건드린다" 를 함께 묶어 단정
it.each([...])('%s 이면 원장도 잔액도 건드리지 않는다', ...
  expect(ptUpdateMany).not.toHaveBeenCalled();
  expect(userUpdate).not.toHaveBeenCalled();
```

**둘을 분리했다** — *"잔액을 건드리지 않는다"* 는 세 판정 모두에 그대로 유지하고(그것이 진짜 불변식이다), *"원장에 아무것도 안 쓴다"* 는 `PENDING` 에만 남겼다. `UNKNOWN`·`REORGED` 는 **쓰는 것이 정답이 됐으므로** 무엇을 쓰는지 단정하는 테스트로 바꿨다.

정렬 단정도 `createdAt` → `updatedAt` 으로 바꾸고 **왜 바뀌었는지**를 주석으로 남겼다.

### 4-4. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | 0 (shared · be) |
| `pnpm typecheck` | 0 (shared · contracts · be · fe) |
| `pnpm depcruise` | violations 0 (281 modules / 1,173 deps) — **`indexer → modules` 새 방향 포함** |

---

## 5. 계획서에서 달라진 것

**없다.** Q1(백오프) · Q2(FIN-01 3자 연계) · Q3(`charge-fail-reason.ts`) 결정 그대로다.

---

## 6. `FIN-01` 은 누가 해결했나 — 3자 연계

티켓 완료 기준의 *"재포함된 tx 가 결국 확정에 도달하는 경로를 만든다"* 는 **한 컴포넌트가 혼자 만드는 것이 아니다.**

```text
① [431] ReorgService.relinkPending
   ├─ 새 블록 관측이 이미 있음 → 좌표 즉시 갱신
   └─ 아직 관측 안 됨          → 좌표 비움 (logIndex: null)
        ▼
② indexer/handlers/transfer.ts
   └─ 재채굴 로그를 `logIndex: null` 인 기존 줄에 다시 붙인다
        ▼
③ [453] MintFinalityService  ← 이 티켓
   └─ 갱신된 좌표로 최종 확정을 짓고 Hard 전환을 종결한다
```

**이 티켓은 ③ 만 구현했고, ①·② 를 다시 만들지 않았다.** 대신 §4-1 의 통합 테스트가 *"좌표가 새 블록으로 갱신된 줄이 실제로 `COMPLETED` 에 도달하는가"* 를 잠근다.

> 🔴 ①·② 를 **실제 컴포넌트로 이어 붙인 종단 테스트는 없다.** 그 테스트는 `reorg.integration-spec.ts` 와 `transfer.spec.ts` 가 각자의 절반을 덮고, 이 파일이 ③ 을 덮는다. **셋을 한 줄로 꿰는 시나리오 테스트는 남은 일이다**(§7-2).

부수 효과 하나: ①이 좌표를 **비우면** 그 줄은 `logIndex: {not: null}` 조건에서 빠져 **확정 큐에서도 사라진다.** 431 이 FIN-02 의 REORGED 갈래를 일부 덜어 주고 있다.

---

## 7. 아직 안 끝난 것 / 남은 위험

### 7-1. 🟡 신규 줄은 큐의 **맨 뒤**에 선다

`updatedAt asc` 라 방금 만들어진 줄이 가장 뒤다. 앞에 `PENDING` 20건이 있으면 기다린다.

**의도한 동작이다** — `PENDING` 은 곧 확정되어 큐를 빠져나간다. 막는 것은 *"영원히 판정 불가한 줄"* 뿐이었고 그것을 이 티켓이 민다. 다만 **정상 부하에서 확정 지연이 폴링 몇 주기만큼 늘 수 있다**(`MINT_FINALITY_POLL_MS` 기본 3초).

### 7-2. 🟡 3자 연계의 **종단 테스트가 없다**

§6 에 적었다. 각 구간은 덮여 있지만 ①→②→③ 을 실제 컴포넌트로 꿴 시나리오는 없다. 리오그를 실제로 만들어야 해서 통합 환경이 필요하다 — **[369]**(Amoy 검증)에서 실체인으로 확인하는 것이 자연스럽다.

### 7-3. 🟡 판정 불가가 **영원히 반복돼도 아무도 안 부른다**

이 티켓은 *"막지 않게"* 까지다. 같은 줄이 100번 판정 불가여도 계속 뒤로 밀릴 뿐 사람을 부르지 않는다.

`mintAttempts` 같은 카운터를 쓰거나 `MINT_DELAY_MANUAL_REVIEW` 로 승격하는 것이 다음 단계이고, **[457]**(health 에 지표 노출)이 그 자리다. **지금은 로그(`warn`)와 `MintFinalityResult.unknown`·`reorged` 카운터가 유일한 신호다.**

### 7-4. 🔵 매 틱 쓰기

판정 불가 줄 20개면 틱당 최대 20 UPDATE, 3초 주기로 초당 약 7건. 무시할 수준이고 **정상 상태에서는 판정 불가 줄이 0 이라 쓰기도 0** 이다.

### 7-5. ✅ 다른 잡을 굶기지 않는다 — 확인함

`point_transactions.updatedAt` 을 후보 조건으로 쓰는 곳 전부와 겹치지 않는다.

| 곳 | 조건 | 겹치나 |
|---|---|---|
| `charge-mint.worker` | `txHash IS NULL` | ❌ |
| `charge-recovery` (재전송 판별) | `txHash NOT NULL` · **`logIndex IS NULL`** | ❌ |
| `charge-recovery` (대사) | `users.reconciledAt < users.updatedAt` | ❌ 다른 테이블 |

세 단계가 **좌표 완성도**로 분리돼 있고 확정 큐만 `logIndex NOT NULL` 이다.

---

## 8. 이 티켓이 남기는 것

```
431 ✅  재조직 좌표 재연결 — 3자 연계의 ①
453 ✅  판정 불가 줄을 큐 뒤로 밀어 전역 블로킹 해소 (FIN-02) + 연계의 ③  ← 여기
369     Amoy Hard 전환 검증 — 이 티켓이 선행이었다. 3자 연계 종단 확인도 거기서
457     확정이 오래 막히는 것을 지표로 노출 (§7-3)
```
