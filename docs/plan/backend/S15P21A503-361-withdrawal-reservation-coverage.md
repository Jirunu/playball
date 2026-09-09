# [S15P21A503-361] 인출 예약 전이 경로 검증 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-361](https://ssafy.atlassian.net/browse/S15P21A503-361) — `[BE] 인출 예약 전이 경로 검증` |
| **브랜치** | `feature/S15P21A503-361-withdrawal-reservation-coverage` |
| **담당** | 이예준 (BE) · SP 1 (원래 3 → 355 가 구현을 가져가 2 → 조사 후 1) |
| **정책 정본** | [`S15P21A503-354`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) — §1-3(c) · §3-1 |
| **선행 참고** | [360](https://ssafy.atlassian.net/browse/S15P21A503-360) — 같은 검증 틀을 쓴다 |

### 완료 기준

1. Soft 만 가진 사용자의 인출이 **거절**되고, Soft+Hard 섞인 사용자는 **Hard 범위까지만** 접수된다
2. 소각 확정이 `hardBalance` 와 `hardReserved` 를 **같은 값만큼 함께** 줄인다
3. 변이를 주입해 그 스펙이 실제로 실패하는지 확인한다

---

## 1. 조사 결과 — 360 보다 빈 곳이 훨씬 적다

355 가 인출 쪽은 **단위 스펙까지** 채워 두었다.

| 항목 | 어디서 | 수준 |
|---|---|---|
| 접수가 예약을 잡고 그 줄에 적는다 | `withdrawals.service.spec.ts` | 단위 (호출 단언) |
| 소각 확정 = 소비 | `withdraw.spec.ts` — *"🔴 예약을 소비한다"* | 단위 (호출 단언) |
| 접수 → 확정 → 실패 복구의 **가용액** | `withdrawal.e2e-spec.ts` (`availableForWithdraw`) | 실 DB |
| Soft 로는 인출 불가 | `balance-ledger.integration-spec.ts` | 원장 함수 |
| 베팅·인출이 같은 Hard 두 번 못 씀 | `balance-ledger.integration-spec.ts` | 원장 함수 |

360 에서 *"아무것도 안 깨진다"* 였던 것들이 여기서는 대부분 잡힌다. **그래서 SP 를 1 로 내렸다.**

### 그럼에도 남은 구멍 둘

🔴 **① API 경로에서 Soft 배제가 한 번도 검증되지 않는다.**

`withdrawal.e2e-spec.ts` 의 `beforeEach` 가 사용자의 네 칸을 되돌리는데 **`softBalance: 0n`** 이다. 즉 그 스펙의 모든 테스트가 Soft 0 인 사용자로 돈다. `withdrawals.service.ts` 가 `availableForWithdraw` 대신 `availableForBet` 을 쓰거나 Soft 를 더해도 **e2e 가 전부 초록이다.**

Soft/Hard 분리의 존재 이유가 *"인출은 체인에 실재하는 토큰만"* 인데, 그 규칙이 API 층에서 비어 있다.

🔴 **② 소각 확정의 두 칸 동시 감소를 실 DB 에서 보는 곳이 없다.**

e2e 의 *"잔액을 두 번 깎지 않는다"* 는 **가용액**(`hard − hardReserved`)만 본다. 소비를 통째로 빠뜨려도 두 칸이 그대로라 가용액이 맞아 **통과한다.** 단위 스펙이 호출은 잡지만 실제 컬럼 변화는 아무도 보지 않는다.

---

## 2. 무엇을 할 것인가

`be/test/withdrawal.e2e-spec.ts` 한 파일. **서비스 코드는 건드리지 않는다.**

| # | 무엇 | 어디에 |
|---|---|---|
| ① | Soft 만 있으면 인출할 수 없다 (422) | 접수 describe |
| ②' | Soft+Hard 섞이면 **Hard 범위까지만** 받는다 (3001 → 422, 3000 → 200) | 접수 describe |
| ③ | 소각 확정 시 `hardBalance`·`hardReserved` 가 같은 값만큼 함께 준다 | `Withdrawn 로그 반영` describe |

②' 를 경계 두 번(넘치면 거절, 딱 맞으면 통과)으로 두는 이유는, 한쪽만 보면 *"항상 거절"* 하는 구현도 통과하기 때문이다.

---

## 3. 검증 — 변이 실측 계획

| 주입할 결함 | 깨져야 하는 것 |
|---|---|
| `withdrawals.service.ts` 의 `availableForWithdraw` → `availableForBet` | ① ②' |
| `handlers/withdraw.ts` 의 `consumeReservation` 제거 | ③ |

둘 다 **지금은 아무 스펙도 잡지 못한다**(원장 함수 층은 서비스가 무엇을 부르는지 모른다).

---

## 4. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| API 두 개(베팅·인출)를 **동시에** 때리는 검증 | 363 통합 검증. 원장 함수 층은 `balance-ledger` 가 이미 덮는다 |
| 인출 실패 복구(`recoverStrandedWithdrawals`) 재검증 | e2e 에 이미 네 건 있고 가용액으로 정확히 본다 |
| 단위 스펙 보강 | 355 가 채웠다 |
| 서비스 코드 수정 | 검증 티켓이다 |

---

## 5. 열린 질문

없다.
