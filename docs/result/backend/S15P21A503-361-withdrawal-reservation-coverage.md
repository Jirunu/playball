# [S15P21A503-361] 인출 예약 전이 경로 검증 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-361](https://ssafy.atlassian.net/browse/S15P21A503-361) — `[BE] 인출 예약 전이 경로 검증` |
| **계획서** | [`docs/plan/backend/S15P21A503-361-withdrawal-reservation-coverage.md`](../../plan/backend/S15P21A503-361-withdrawal-reservation-coverage.md) |
| **정책 정본** | [`S15P21A503-354`](./S15P21A503-354-soft-hard-balance-policy.md) — §1-3(c) · §3-1 |
| **브랜치** | `feature/S15P21A503-361-withdrawal-reservation-coverage` |
| **담당** | 이예준 (BE) · SP 1 |
| **결과** | `withdrawal.e2e-spec.ts` 에 단언 **3건**. **API 경로에서 한 번도 검증되지 않던 "Soft 는 인출할 수 없다"** 를 고정했다. 서비스 코드는 한 줄도 바꾸지 않았다. |

---

## §1 조사 — 왜 SP 를 1 까지 내렸나

착수 전 조사에서 355 가 인출 쪽은 **단위 스펙까지** 채워 둔 것을 확인했다. 360 에서 *"아무것도 안 깨진다"* 였던 항목들이 여기서는 대부분 잡힌다.

| 항목 | 이미 있던 곳 | 수준 |
|---|---|---|
| 접수가 예약을 잡고 그 줄에 적는다 | `withdrawals.service.spec.ts` | 단위 |
| 소각 확정 = 소비 | `withdraw.spec.ts` | 단위 |
| 접수 → 확정 → 실패 복구의 **가용액** | `withdrawal.e2e-spec.ts` | 실 DB |
| Soft 로는 인출 불가 · 베팅·인출이 Hard 를 나눠 씀 | `balance-ledger.integration-spec.ts` | 원장 함수 |

그래서 티켓 범위를 **남은 구멍 둘**로 좁히고 SP 를 3 → 2 → **1** 로 내렸다.

---

## §2 구멍 둘

### 2-1. 🔴 API 경로에서 Soft 배제가 검증되지 않았다

`withdrawal.e2e-spec.ts` 의 `beforeEach` 가 사용자의 네 칸을 되돌리는데 **`softBalance: 0n`** 이다. 그 스펙의 모든 테스트가 **Soft 가 0 인 사용자**로 돈다.

```ts
data: { softBalance: 0n, hardBalance: BALANCE, softReserved: 0n, hardReserved: 0n }
```

Soft/Hard 를 나눈 이유가 *"인출은 체인에 실재하는 토큰만 소각할 수 있다"* 인데, **그 규칙이 API 층에서 한 번도 실행되지 않았다.** 서비스가 `availableForWithdraw` 대신 `availableForBet` 을 써도 25건 전부 초록이었다.

### 2-2. 소각 확정의 두 칸 동시 감소를 실 DB 에서 보는 곳이 없었다

기존 *"🔴 잔액을 두 번 깎지 않는다"* 는 **가용액**(`hard − hardReserved`)만 본다. 소비를 통째로 빠뜨려도 두 칸이 나란히 그대로라 **가용액이 맞아 통과한다.** 그러면 예약이 영원히 풀리지 않고 사용자가 같은 Hard 를 다시 쓸 수 있다.

---

## §3 추가한 것 — `withdrawal.e2e-spec.ts` 3건

| # | 단언 | 무엇을 고정하나 |
|---|---|---|
| ① | Soft 만 있으면 인출 접수가 **422** | 정책 §1-3(c) — 인출은 Soft 를 절대 쓰지 않는다 |
| ②' | Soft 7000 + Hard 3000 일 때 **3001 → 422 · 3000 → 200** | 경계. 한쪽만 보면 *"항상 거절"* 하는 구현도 통과한다 |
| ③ | 소각 확정 시 `hardBalance` −AMOUNT · `hardReserved` → 0 · 원장 줄 `reservedHard` → 0 | 소비가 실제로 두 칸을 함께 줄인다 |

②' 를 경계 **양쪽**으로 둔 것이 요점이다. 가용 인출액이 3000 인 상태에서 3001 이 거절되는 것만 보면, 인출을 전부 막는 구현도 통과한다.

---

## §4 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm lint` · `pnpm typecheck` | 통과 |
| `pnpm depcruise` | 통과 — 260 모듈 |
| `pnpm test` | shared 50 · contracts 196 · be 단위 **739** · 통합·e2e **588 통과 / 29 skipped / 6 todo** (585 → 588) |
| `git diff -- be/src` | **비어 있다** — 서비스 코드 무변경 |

### 4-1. 변이 실측 — 둘 다 예측대로

| 주입한 결함 | 결과 | 착수 전이었다면 |
|---|---|---|
| `withdrawals.service.ts` 의 `availableForWithdraw` → `availableForBet` | ① ②' **2건 실패** | **아무것도 안 깨졌다** |
| `handlers/withdraw.ts` 의 `consumeReservation` 제거 | ③ **1건 실패** | **아무것도 안 깨졌다** |

360 과 달리 이번에는 **예측이 둘 다 맞았다.** 매번 `git checkout` 으로 되돌려 최종 상태가 무변경임을 확인했다.

### 4-2. 작업 중 만난 것

`readLedger` 헬퍼의 `select` 에 `reservedHard` 가 없어 `undefined` 가 나왔다. **공용 헬퍼를 넓히지 않고** 그 테스트에서만 직접 조회했다 — 헬퍼는 다른 24건이 쓰는 모양이고, 한 테스트 때문에 넓히면 그 24건이 무엇을 보는지가 흐려진다.

---

## §5 아직 안 끝난 것 · 남은 위험

| # | 항목 | 어디서 |
|---|---|---|
| 1 | **API 두 개(베팅·인출)를 동시에** 때리는 이중 사용 검증 | 363 통합 검증. 원장 함수 층은 `balance-ledger` 가 덮는다 |
| 2 | 인출 결과 불명(`CHAIN_UNREACHABLE`) 시 예약 유지 | e2e 의 `recoverStrandedWithdrawals` 네 건이 **가용액으로** 덮는다. 컬럼 단위 단언은 없지만, 인출은 베팅과 달리 재전송 경로가 논스 조회로 판정되므로 우선순위가 낮다 |
| 3 | Soft 회수가 인출 예약에 미치는 영향 | 359 — Soft 는 인출 예약과 무관하므로 영향 없음이 정책상 자명하다 |

### 5-1. 실행하지 못한 검증

없다. 위 검증과 변이 두 건을 모두 로컬에서 돌렸다.
