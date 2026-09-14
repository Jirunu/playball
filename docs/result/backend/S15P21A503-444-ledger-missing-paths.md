# S15P21A503-444 결과 — 원장 밖 잔액 변경 경로를 `ledger.ts` 로 모았다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-444](https://ssafy.atlassian.net/browse/S15P21A503-444) |
| 제목 | [BE] 원장에 없는 잔액 변경 경로 3종 추가 |
| 브랜치 | `feature/S15P21A503-444-ledger-missing-paths` (base `develop` = `fae90d2`) |
| 계획서 | [S15P21A503-444-ledger-missing-paths.md](../../plan/backend/S15P21A503-444-ledger-missing-paths.md) |
| 해소 | `BAL-01` · `HND-04` · `TST-01` · `TST-02` / **`HND-01` 은 문서로 닫았다** |

**한 줄 결과** — `creditHard` 를 원장에 만들어 수령 경로를 옮겼고, `consumeReservation('BET')` 이 Soft 예약도 정산하게 했다. 이제 **잔액 네 칸을 쓰는 코드는 `ledger.ts` 하나뿐**이다.

---

## 0. 개념

| 말 | 뜻 |
|---|---|
| **I4** | `users.softReserved` = 미결 베팅들의 `bets.reservedSoft` 합 |
| **I7** | `hardBalance` = 체인 `balanceOf` (정지 상태에서) |
| **재배정** | 가용 Hard 가 늘었을 때 Soft 예약을 Hard 로 옮기는 일. 안 하면 살릴 수 있는 베팅이 만료된다 |
| **도달 불가** | 결함이 코드에 있으나 그 자리에 닿는 실행 경로가 없는 상태 |

---

## 1. 착수 전에 3일 전 결론을 다시 확인했다

2026-09-11 에 이 티켓을 High → Medium 으로 내리면서 도달가능성 근거를 코멘트로 남겼다. 그 판단은 develop `1a500db` 기준이었고 그 뒤 520·461·445 가 머지됐다. **오늘 `fae90d2` 에서 전부 다시 확인했다.**

| 그때 근거 | 오늘 |
|---|---|
| 릴레이어가 `reservedSoft: 0` 인 베팅만 싣는다 | ✅ 유효 (두 번째 필터가 `:1017` → `:1033` 이동) |
| `placeBetBatch` 는 릴레이어만 부른다 | ✅ 유효 (`PredictionMarket.sol:700`) |
| `claim.ts` 는 `user.update` 하나 · `hardBalance` 한 칸 | ✅ 유효 |
| 그 필터에 테스트가 없다 | ⚠️ **바뀌었다** — 520 이 잠갔다 |

그리고 한 가지가 더 좁혀졌다. **`ledger.ts` 밖에서 잔액 네 칸을 쓰는 코드는 `claim.ts:142` 하나뿐**이었다(전수 검색). 나머지 15개 파일은 전부 읽기다.

---

## 2. 구조 — 무엇이 어디로 갔나

```
be/src/balance/ledger.ts
├── creditHard(tx, userId, amount)          ← 신설. 가산 + 재배정
└── consumeReservation(tx, 'BET', id)       ← softReserved 정산 추가

be/src/indexer/handlers/
├── claim.ts    ← user.update + rebalance 6줄  →  creditHard 1줄
└── bet.ts      ← 조기 반환에 HND-01 근거 주석 (동작 무변경)

be/test/balance-ledger.integration-spec.ts   ← 신규 2건
```

### 2-1. 세 항목의 오늘 상태가 서로 달랐다

완료 기준이 셋을 나열하는데 착수 시점 기준으로 성격이 갈렸다. **이것이 이 작업의 핵심 판단이다.**

| 항목 | 감사 ID | 오늘 상태 | 처리 |
|---|---|---|---|
| `creditHard` | `HND-04` | 규약 위반이 **실재** | 구현 |
| `consumeReservation` Soft 정산 | `BAL-01` | 결함 실재, **도달 불가** | 구현 |
| "예약 없는 확정 차감" | `HND-01` | **전제가 바뀜** | **문서로 닫음** |

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `creditHard` — 규약이 요구하던 자리

`schema.prisma` 가 그 컬럼 옆에 직접 적어 두었다.

> 🔴 이 네 칸을 직접 쓰는 코드는 `src/balance/ledger.ts` 하나뿐이어야 한다. depcruise 는 import 방향만 지키므로 **컬럼 사용은 전수 검색으로 확인한다.**

정책 354 §3-4 의 확인 방법이 그 전수 검색이고, 착수 전에는 그 검색이 실패했다. `claim.ts` 한 곳만 옮기니 다시 참이 됐다.

```ts
export async function creditHard(tx, userId, amount): Promise<void> {
  await tx.user.update({
    where: { id: userId },
    data: { hardBalance: { increment: amount } },
  });
  await rebalanceReservations(tx, userId);
}
```

**재배정을 함수 안에 넣은 것이 요점이다.** 증액은 가용 Hard 를 늘리므로 §3-2 트리거 표가 재배정을 요구하는데, 호출자에게 맡기면 다음 호출자가 빠뜨린다 — 빠뜨려도 **오류는 나지 않고** Soft 에 걸린 베팅이 살릴 Hard 를 눈앞에 두고 만료될 뿐이다. `confirmToHard` · `releaseReservation` 이 이미 같은 이유로 안쪽에 두고 있다.

`$executeRaw` 를 쓰지 않은 이유: 이 함수는 **컬럼끼리 비교하지 않는다.** 감산과 달리 하한을 볼 일이 없어 Prisma 의 원자적 `increment` 로 충분하다.

### 3-2. `consumeReservation('BET')` — 행만 0 이 되고 집계가 남던 자리

```sql
 SET "hardBalance"  = u."hardBalance"  - b."reservedHard",
     "hardReserved" = u."hardReserved" - b."reservedHard",
     "softReserved" = u."softReserved" - b."reservedSoft"   -- ← 추가
```

바로 아래에서 `bets.reservedSoft` 를 0 으로 덮으므로, 집계를 빼 주지 않으면 **행은 0 인데 `users.softReserved` 만 남아 I4 가 영구히 깨진다.** 그 붕괴는 조용하고, 이후 `reserveForBet` 의 가용액 계산이 전부 틀어진다.

🔴 **`softBalance` 는 건드리지 않았다.** Soft 예약이 걸린 베팅이 확정됐다는 것은 체인에 없는 토큰으로 전송이 일어났다는 뜻이라 **원래 있어서는 안 되는 상황**이다. 집계만 행과 맞추고 총액까지 추측해 고치면 진짜 원인이 덮인다.

### 3-3. 🔴 `HND-01` 은 구현하지 않고 닫았다 — 전제가 바뀌었기 때문이다

감사가 적은 시나리오는 이것이다.

```text
① 접수 → reserveForBet
② 배치 전송 실패 → 베팅이 대기열 복귀
③ expireStaleBets 가 REJECTED + releaseReservation
④ 원래 tx 가 deadline 안에 채굴 → 토큰이 실제로 나간다
⑤ 인덱서: bet.status !== QUEUED → early return → consumeReservation 미도달
   ⇒ 체인 balanceOf 는 줄고 hardBalance 는 그대로. I7 붕괴
```

⑤는 오늘도 그대로다. **그런데 ②③이 그 뒤에 막혔다.**

| 티켓 | 무엇을 막았나 |
|---|---|
| **451** | 만료 전에 `isNonceUsed('pending')` 로 묻는다. 논스가 닿았으면 **만료를 보류**하고 `QUEUED` 로 둔다 |
| **450** | 멈춘 배치를 회수할 때도 같은 질문. 닿았으면 편성을 풀지 않고 `STRANDED_MANUAL_REVIEW:` 만 붙인다 |

그리고 **451 의 docstring 이 `bet.ts:134-140` 을 직접 인용하며** 그 가드를 만든 이유를 적어 두었다 — *"I7 이 깨지고 사용자가 같은 금액을 한 번 더 쓴다"*.

즉 **방어는 이미 상류로 옮겨졌고, 이 티켓이 하려던 일을 451 이 다른 방식으로 먼저 했다.**

남은 것은 451 자신이 적어 둔 잔여 위험뿐이다 — `'pending'` 은 확정이 아니라, 공개 RPC 로드밸런싱으로 그 tx 를 못 본 노드에 걸리면 여전히 `false` 다.

**그 창에서 무엇을 할지는 코드가 정할 일이 아니다.** 체인에는 베팅이 있고 DB 에는 `REJECTED` 가 있다.

| 선택 | 문제 |
|---|---|
| `CONFIRMED` 로 되살린다 | 사용자에게 *"거절됐다"* 고 보여 준 건을 뒤집는다. 화면·알림 계약이 걸린다 |
| 잔액만 깎는다 | 회계는 맞지만 **참여하지 않은 베팅에 돈을 낸** 것으로 보인다 |
| 사람을 부른다 | 지금 동작. 회계는 어긋난 채다 |

→ **`bet.ts` 의 조기 반환 자리에 위 내용을 근거와 함께 적었다.** 동작은 한 줄도 바뀌지 않았다.

---

## 4. 검증 결과

### 4-1. 재현 — 고치기 전에 실패하는 것을 먼저 봤다

완료 기준이 지정한 그대로 `reservedSoft > 0` 인 베팅을 `consumeReservation` 했다.

```
● 🔴 reservedSoft > 0 인 베팅을 소비해도 집계가 행과 맞는다 (I4)
  Expected: 0n
  Received: 300n
```

> ⚠️ **계획서 2-2 의 예상은 빗나갔다.** 445 의 `users_softReserved_nonneg` CHECK 때문에 `23514` 로 실패할 것이라 적었는데, 실제로는 **정산 자체를 하지 않으니 음수가 될 일이 없어** 직접 단정에서 걸렸다. 완료 기준이 말한 *"I4 에서 실패"* 가 맞았다.

### 4-2. 🔴 전수 검색이 다시 참이 됐다 (HND-04 해소)

`user.update` · `updateMany` · `UPDATE "users"` 로 잔액 네 칸을 **쓰는** 곳:

| 파일 | 쓰는 칸 |
|---|---|
| `src/balance/ledger.ts` | 정본 |
| `src/indexer/handlers/mileage.ts` | `mileageBalance` — 대상 아님 |
| `src/modules/auth/auth.service.ts` | `tokenVersion` — 대상 아님 |
| `src/modules/raffle-events/raffle-entries.service.ts` | `mileageBalance` — 대상 아님 |

**잔액 네 칸을 쓰는 것은 `ledger.ts` 하나뿐이다.**

> 계획서의 검증 3번은 *"grep 결과가 `ledger.ts` 하나뿐"* 이라고 적혀 있었으나 그대로는 성립하지 않는다 — 단순 grep 은 `select: { hardBalance: true }` 같은 **읽기**까지 잡아 15개 파일이 나온다. 정책 §3-4 가 묻는 것은 **쓰기**이므로 위 기준으로 검사했다.

### 4-3. 변이 실측

| # | 변이 | 결과 |
|---|---|---|
| **A** | `consumeReservation` 의 `softReserved` 정산 제거 | **1 failed** — 신규 I4 테스트가 잡는다 |
| **B** | `creditHard` 안의 `rebalanceReservations` 제거 | **1 failed** (신규 테스트) · 🔴 **`claim` e2e 45건은 0 failed** |

#### 🔴 변이 B 가 드러낸 것 — 수령 후 재배정은 지금까지 **전혀 테스트되지 않았다**

`claim` e2e 51건(45 passed · 6 skipped)이 재배정을 지워도 **하나도 실패하지 않았다.** 즉 *"상금이 들어오면 Soft 에 걸린 베팅이 전송 가능해진다"* 는 동작을 **아무도 보고 있지 않았다.** 옮기는 김에 붙인 신규 테스트가 그 자리의 유일한 그물이다.

계획서 검증 5번이 *"못 잡으면 그물이 없다는 뜻이라 그 사실을 보고한다"* 로 미리 적어 둔 경우가 그대로 나왔다.

### 4-4. 전체 스위트

```
shared            58 passed / 58
be 단위         1211 passed / 1211
e2e · 통합       793 passed · 29 skipped · 6 todo / 828   (+2 신규)
```

### 4-5. 정적 검사

```
pnpm lint       0
pnpm typecheck  0
pnpm depcruise  0   (332 modules, 1383 dependencies)
```

---

## 5. 아직 안 끝난 것 · 남은 위험

### 🔴 `HND-01` 의 잔여 창은 열려 있다

451 이 좁혔을 뿐 닫지 못했다 — `'pending'` 오판이 나면 회계가 어긋난 채 남고 로그 한 줄만 나온다. **무엇으로 맞출지는 제품 결정**이라 이 티켓에서 정하지 않았다. 필요해지면 별도 티켓에서 정한다(선택지 셋은 3-3 표에 정리해 두었다).

### 🟡 `BAL-01` 의 도달 불가는 여전히 **원장 밖**이 지킨다

이제 원장은 스스로 정합하지만, *"`reservedSoft > 0` 인 베팅이 확정되는 일 자체가 없다"* 를 보장하는 것은 릴레이어 쿼리 두 줄이다(520 이 테스트로 잠갔다). 그 필터를 넓히면 이번에 고친 정산이 **실제로 도는** 코드가 된다 — 그때 `softBalance` 를 어떻게 할지가 3-2 의 미해결 질문으로 돌아온다.

### 🟡 `creditHard` 의 유일한 호출자는 `claim.ts` 다

한 곳에서만 쓰는 함수를 만든 셈이지만, 그것이 `schema.prisma` 와 ADR-0009 가 요구하는 구조다 — *"직접 쓰는 코드는 원장 하나뿐"*. 호출자가 하나라는 사실은 **규약이 지켜지고 있다는 증거**이지 과한 추상화의 증거가 아니다.

### 🔵 `mileageBalance` 는 여전히 원장 밖에서 쓰인다

`mileage.ts` · `raffle-entries.service.ts` 두 곳이 직접 쓴다. ADR-0008 이 별도 원장을 두지 않기로 정한 다른 계통이라 이 티켓의 대상이 아니다. 다만 *"잔액류를 원장으로 모은다"* 라는 방향에서 보면 남아 있는 예외다.
