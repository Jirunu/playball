# [S15P21A503-360] 베팅 예약 전이 경로 검증 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-360](https://ssafy.atlassian.net/browse/S15P21A503-360) — `[BE] 베팅 예약 전이 경로 검증` |
| **브랜치** | `feature/S15P21A503-360-bet-reservation-coverage` |
| **담당** | 이예준 (BE) · SP 3 (원래 5 — 구현이 355 로 먼저 들어와 조정) |
| **상위 에픽** | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) — `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다.` |
| **정책 정본** | [`S15P21A503-354`](../../result/backend/S15P21A503-354-soft-hard-balance-policy.md) — 읽을 절은 **§1-3(b) · §3-1 · §3-2 · §8-2** |

### 완료 기준

1. 접수 → 전송 대기 → 확정/거절/만료 각 경로에서 **베팅의 예약 두 칸과 사용자 집계가 일치**하는 것을 스펙이 잡는다
2. 변이를 주입해 **그 스펙이 실제로 실패하는지** 확인한다

---

## 1. 왜 이 작업이 필요한가

### 구현은 이미 develop 에 있다

355 병합으로 네 지점이 모두 들어왔다. 코드로 확인했다.

| 지점 | 위치 |
|---|---|
| 접수 시 Hard 우선·부족분 Soft 예약 | `bets.service.ts:464` `reserveForBet` |
| 릴레이어 대기열 `reservedSoft: 0` | `relayer.service.ts:405`(마감 강제 제출) · `:471`(평시) |
| 온체인 확정 → 소비 | `indexer/handlers/bet.ts:180` `consumeReservation` |
| 온체인 거절 → 해제 | `indexer/handlers/bet.ts:245` `releaseReservation` |
| 만료 → 해제 | `relayer.service.ts:320` |
| 해제가 재배정을 부름 | `ledger.ts` `releaseReservation` 마지막 줄 |
| 재활용이 예약 두 칸을 0 으로 덮음 | `bets.service.ts:579` |

### 그런데 그것을 지키는 스펙이 없다

`reservedSoft|reservedHard` 가 스펙에 등장하는 횟수를 세면 이렇다.

| 스펙 | 횟수 | 성격 |
|---|---|---|
| `relayer.integration-spec.ts` | 1 | **셋업** (만료 테스트의 픽스처) |
| `bet-confirm-reject.integration-spec.ts` | 1 | **셋업** (헬퍼) |
| `bet-placement.e2e-spec.ts` | **0** | 재활용 테스트가 있는데 예약 단언 없음 |
| `relayer.service.spec.ts` | 1 | 재활용 시 0 덮기 — **유일한 진짜 단언** |

🔴 **즉 위 표의 조건을 지워도 깨지는 스펙이 사실상 없다.** 355 의 `balance-ledger.integration-spec.ts` 가 원장 함수는 잘 덮지만, **호출 경로를 모른다** — 358 에서 재조직 게이트를 뚫었을 때 그 스펙이 12건 전부 통과한 것과 같은 구조다.

### 무엇이 조용히 깨질 수 있나

| 지워지면 | 결과 |
|---|---|
| 릴레이어 대기열의 `reservedSoft: 0` | **체인에 없는 토큰으로 전송을 시도한다.** 컨트랙트가 항목별로 거절하므로 배치는 죽지 않지만 가스를 버리고, DB 는 전송했다고 믿는다 |
| 해제 뒤의 `rebalance` | 살릴 수 있는 대기 베팅이 **그대로 만료된다.** 정책 §3-2 가 *"가장 놓치기 쉽다"* 고 지목한 경로다 |
| 배치 실패 시 예약 유지 | 온체인에 나갔을지 모르는 베팅의 잔액이 풀려 **이중 사용**이 된다 |
| 재활용의 예약 0 덮기 | 해제와 경쟁하면 예약이 남은 행을 덮어써 잔액이 묶인다 |

---

## 2. 무엇을 할 것인가

**새 스펙 파일을 만들지 않는다.** 세 스펙 모두 이미 그 시나리오를 실 DB 로 돌리고 있고, 빠진 것은 **예약 단언**뿐이다. 맥락이 있는 자리에 붙인다.

### 2-1. `be/test/relayer.integration-spec.ts` — 릴레이어 3건

| # | 무엇 | 기존 테스트 | 하는 일 |
|---|---|---|---|
| ① | **`reservedSoft > 0` 인 베팅은 배치에 실리지 않는다** | 없음 | **신규.** Soft 에 걸친 베팅 + Hard 로 덮인 베팅을 함께 두고 틱을 돌려, 후자만 `SUBMITTED` 가 되는지 본다 |
| ② | **만료 해제가 재배정까지 한다** | `만료 임박(10초 이내) …` (line 174) | 기존 테스트에 **대기 베팅 하나를 추가**하고, 만료된 베팅이 놓은 Hard 로 그 베팅의 `reservedSoft` 가 0 이 되는지 단언 (정책 §8-2 시나리오) |
| ③ | **전송 실패에도 예약이 유지된다** | `전송 실패 시 TxBatch 를 FAILED …` (line 316) | 기존 테스트에 **예약 단언을 더한다.** `batchId` 만 풀리고 `reservedHard` 는 그대로여야 한다 |

②가 이 티켓에서 가장 값어치 있는 항목이다 — **`hard` 는 한 번도 변하지 않는데 전환이 일어나는** 경로라 눈으로 보면 놓친다.

### 2-2. `be/test/bet-confirm-reject.integration-spec.ts` — 인덱서 2건

| # | 무엇 | 하는 일 |
|---|---|---|
| ④ | 온체인 확정 → **소비** | `hard` 와 `hardReserved` 가 **같은 값만큼 함께** 준다 (가용 Hard 불변) |
| ⑤ | 온체인 거절 → **해제 + 재배정** | 예약이 풀리고, 대기 중이던 다른 베팅이 그 Hard 로 전송 가능해진다 |

### 2-3. `be/test/bet-placement.e2e-spec.ts` — 접수·재활용 2건

| # | 무엇 | 하는 일 |
|---|---|---|
| ⑥ | 접수 시 **Hard 우선·부족분 Soft** | API 로 접수한 뒤 `reservedHard = min(amount, 가용 Hard)` · `reservedSoft = 나머지` 인지 |
| ⑦ | **재활용된 행이 새 예약을 받는다** | 기존 재활용 테스트에 단언 추가 — 옛 예약이 남지 않고 새 값으로 채워진다 |

### 2-4. 건드리지 않는 것

**서비스 코드는 한 줄도 바꾸지 않는다.** 이 티켓은 검증이다. 검증 중에 결함이 나오면 그때 계획서를 고치고 알린다.

---

## 3. 검증 — 변이 실측 계획

각 항목이 **무엇을 잡는지** 미리 정해 둔다. 358 에서 이 방식이 실제 결함 두 건을 잡았다.

| 주입할 결함 | 깨져야 하는 것 | 지금 깨지는 것 |
|---|---|---|
| `relayer.service.ts` 대기열에서 `reservedSoft: 0` 제거 | ① | **없음** |
| `ledger.ts` `releaseReservation` 끝의 `rebalance` 제거 | ②⑤ | `balance-ledger` 2건 (원장 층에서만) |
| 전송 실패 경로에서 `releaseReservation` 을 부르도록 변경 | ③ | **없음** |
| `handlers/bet.ts` 확정에서 `consumeReservation` 제거 | ④ | **없음** |
| `bets.service.ts` 재활용의 `reservedSoft: 0, reservedHard: 0` 제거 | ⑦ | `relayer.service.spec` 1건 (목 수준) |

**"지금 깨지는 것" 열이 이 티켓의 존재 이유다.** 다섯 중 셋은 아무 스펙도 잡지 못하고, 둘은 실제 경로가 아닌 층에서만 잡힌다.

### ⚠️ 실측 후 정정 — 다섯 번째 변이는 **잡히지 않는다**

`bets.service.ts` 재활용의 `reservedSoft: 0, reservedHard: 0` 을 지워도 **⑦ 을 포함해 55건 전부 통과했다.** 예측이 틀렸고, 이유는 코드 쪽에 있다.

```sql
-- ledger.ts reserveForBet — 베팅 행의 두 칸을 **SET 으로 덮어쓴다**
UPDATE "bets" b SET "reservedHard" = m.h, "reservedSoft" = m.s WHERE b."id" = ...
```

그리고 `bets.service.ts` 는 **같은 트랜잭션에서** 재활용 직후 `reserveForBet` 을 부른다. 즉 재활용이 0 으로 덮든 말든 그 다음 문장이 두 칸을 새 값으로 다시 쓴다 — **그 줄은 지금 지탱하는 것이 없다.**

이 티켓에서 **지우지 않는다.** 355 가 race 를 근거로 넣은 줄이고, 지우려면 그 race 가 정말 불가능한지 두 담당자가 확인해야 한다. 결과 문서에 보고한다.

⑦ 은 그대로 둔다 — *"재활용된 행이 옛 예약이 아니라 새 예약을 갖는다"* 는 성질 자체는 다른 어떤 스펙도 보고 있지 않다.

### 실행 순서

1. 각 항목을 추가하고 **통과**시킨다
2. 위 표대로 변이를 하나씩 주입해 **의도한 항목만** 깨지는지 확인한다
3. 되돌린다 (`git diff` 로 서비스 코드가 원상인지 확인)
4. MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 · `pnpm test`

---

## 4. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| 새 통합 스펙 파일 | 세 스펙이 이미 같은 시나리오를 실 DB 로 돌린다. 새 파일을 만들면 셋업이 네 벌이 된다 |
| 서비스 코드 수정 | 검증 티켓이다 |
| 인출 경로 | [361](https://ssafy.atlassian.net/browse/S15P21A503-361) |
| Soft 회수(`clawbackSoft`) 경로 | [359](https://ssafy.atlassian.net/browse/S15P21A503-359) — 아직 호출자가 없다 |
| 원장 함수 자체의 재검증 | `balance-ledger.integration-spec.ts`(355)가 덮는다. **겹치는 부분은 결과 문서에 명시한다** |
| 릴레이어 배치 편성 로직 변경 | 정책 §1-3(b) — 조회 조건 한 줄 말고 아무것도 바꾸지 않는다 |

---

## 5. 열린 질문

없다. 검증 대상 네 가지는 정책 §9-4 와 티켓 설명에 이미 확정돼 있고, 배치 방식(기존 스펙 확장)도 합의됐다.
