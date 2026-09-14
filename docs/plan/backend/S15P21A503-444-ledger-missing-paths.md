# S15P21A503-444 계획 — 원장에 없는 잔액 변경 경로를 `ledger.ts` 로 모은다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-444](https://ssafy.atlassian.net/browse/S15P21A503-444) |
| 제목 | [BE] 원장에 없는 잔액 변경 경로 3종 추가 |
| 브랜치 | `feature/S15P21A503-444-ledger-missing-paths` (base `develop` = `fae90d2`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium (2026-09-11 에 High 에서 내렸다) |
| 해소 | `BAL-01` · `HND-01` · `HND-04` · `TST-01` · `TST-02` |

**완료 기준 (티켓 원문)**
> `creditHard` · `consumeReservation` 의 Soft 정산 · 예약 없는 확정 차감 셋을 `ledger.ts` 에 추가한다. balance-ledger 통합 스펙에 `reservedSoft > 0` 인 베팅을 `consumeReservation` 한 뒤 `expectInvariants()` 를 넣으면 지금은 I4 에서 실패해야 하고, 고친 뒤 통과해야 한다.

---

## 0. 착수 전 재확인 — 3일 전 결론이 아직 맞는가

2026-09-11 에 이 티켓의 도달가능성을 조사해 우선순위를 High → Medium 으로 내렸다. 그 판단은 develop `1a500db` 기준이었고 그 뒤 520·461·445 를 포함해 여러 건이 머지됐다. **오늘 `fae90d2` 에서 전부 다시 확인했다.**

| 그때 근거 | 오늘 |
|---|---|
| 릴레이어가 `reservedSoft: 0` 인 베팅만 싣는다 (`:937` · `:1017`) | ✅ 유효. 두 번째가 **`:1033`** 으로 이동했을 뿐 |
| `placeBetBatch` 는 릴레이어만 부른다 (`PredictionMarket.sol:700`) | ✅ 유효 |
| `claim.ts` 는 `user.update` 하나 · `hardBalance` 한 칸 (`:142-145`) | ✅ 유효 |
| 그 필터에 테스트가 없다 | ⚠️ **바뀌었다** — 520 이 잠갔다 (`relayer.integration-spec.ts:1127`) |

그리고 하나 더 좁혀졌다. **`ledger.ts` 밖에서 잔액 네 칸을 쓰는 코드는 `claim.ts:142` 하나뿐이다** — 전수 검색으로 확인했다(나머지 15개 파일은 전부 읽기만 한다). 감사 HND-04 의 표와 일치한다.

---

## 1. 세 항목의 오늘 상태가 서로 다르다

완료 기준이 셋을 나열하는데 **오늘 기준으로 성격이 완전히 갈린다.** 이것이 이 계획의 핵심이다.

### 1-1. `creditHard` (HND-04) — 규약 위반이 실재한다 ✅ 그대로 한다

```ts
// be/src/indexer/handlers/claim.ts:142-149 (현재)
await tx.user.update({
  where: { id: user.id },
  data: { hardBalance: { increment: args.amount } },
});
await rebalanceReservations(tx, user.id);
```

`schema.prisma` 가 그 컬럼 옆에 **직접** 적어 두었다 — *"🔴 이 네 칸을 직접 쓰는 코드는 `src/balance/ledger.ts` 하나뿐이어야 한다. depcruise 는 import 방향만 지키므로 컬럼 사용은 전수 검색으로 확인한다."* 정책 354 §3-4 의 확인 방법도 그 전수 검색이고, **지금 그 검색은 실패한다.**

기계가 잡아 주지 않는 규약이라 사람이 고쳐야 한다. 이 한 곳만 `ledger.ts` 의 `creditHard` 로 옮기면 전수 검색이 다시 참이 된다.

### 1-2. `consumeReservation` 의 Soft 정산 (BAL-01) — 결함은 실재, 도달은 불가 ✅ 그대로 한다

```sql
-- be/src/balance/ledger.ts:590-596 (현재)
UPDATE "users" u
   SET "hardBalance"  = u."hardBalance"  - b."reservedHard",
       "hardReserved" = u."hardReserved" - b."reservedHard"   -- 🔴 softReserved 가 없다!
  FROM "bets" b WHERE b."id" = ${id} AND u."id" = b."userId"
```
```ts
// be/src/balance/ledger.ts:597-600
await tx.bet.update({ where: { id }, data: { reservedSoft: 0n, reservedHard: 0n } });
```

행은 0 이 되는데 집계(`user.softReserved`)는 그대로 남는다 → **I4 불변식(`user.softReserved === sum(bets.reservedSoft)`) 영구 붕괴.** 도달 불가는 위 0장 표대로 유지되고, 이제 그 방어선에 테스트도 붙었다(520).

**그래도 고친다.** 도달 불가는 *"오늘 터지지 않는다"* 이지 *"옳다"* 가 아니고, 방어선이 릴레이어 쿼리 두 줄이라는 사실은 변하지 않는다.

### 1-3. 🔴 "예약 없는 확정 차감" (HND-01) — **전제가 바뀌었다**

감사가 적은 시나리오는 이것이다.

```text
① 접수 → reserveForBet (hardReserved += amount, hardBalance 불변)
② 배치 전송 실패 → 베팅이 대기열 복귀
③ expireStaleBets 가 REJECTED + releaseReservation
④ 원래 tx 가 deadline 안에 채굴 → 토큰이 실제로 나간다
⑤ 인덱서: bet.status !== QUEUED → early return → consumeReservation 에 도달 못 함
   ⇒ 체인 balanceOf 는 줄고 hardBalance 는 그대로. I7 붕괴
```

⑤는 **오늘도 그대로다** (`bet.ts:135-141`). 그런데 **②③이 그 뒤에 막혔다.**

| 티켓 | 무엇을 막았나 |
|---|---|
| **451** | 만료 전에 `isNonceUsed('pending')` 로 체인에 묻는다. 논스가 닿았으면 **만료를 보류**하고 `QUEUED` 로 둔다 |
| **450** | 멈춘 배치를 회수할 때도 같은 질문을 한다. 닿았으면 편성을 풀지 않고 `STRANDED_MANUAL_REVIEW:` 표식만 붙인다 |

그리고 **451 의 docstring 이 HND-01 을 그대로 인용한다.**

> 그것이 `deadline` **이전에** 채굴되면 토큰은 실제로 나가는데, 인덱서가 받은 `BetPlaced` 는 이미 `REJECTED` 인 행을 만나 `consumeReservation` 없이 버려진다 (`indexer/handlers/bet.ts:134-140`) — 체인 `balanceOf` 는 줄고 `hardBalance` 는 그대로다. **불변식 I7 이 깨지고 사용자가 같은 금액을 한 번 더 쓴다.**

즉 **HND-01 의 방어는 이미 상류로 옮겨졌다.** 남은 창은 451 자신이 적어 둔 잔여 위험 하나뿐이다.

> ⚠️ `'pending'` 도 확정은 아니다. 공개 RPC 로드밸런싱 때문에 그 tx 를 못 본 노드에 걸리면 여전히 `false` 다. **창이 좁아질 뿐이다.**

→ **이 항목은 임의로 인덱서 비즈니스 로직을 변경하지 않고, 상류 방어 인용 주석으로 닫는다.** (아래 2-1 및 6장 Q1 확정안 참조)

---

## 2. 함정과 대응

### 2-1. 🔴 REJECTED 인 베팅을 되살릴 것인가는 **제품 결정**이다

1-3 의 잔여 창이 실제로 열렸다고 하자. 체인에는 베팅이 있고 DB 에는 `REJECTED` 가 있다. 무엇이 옳은가?

| 선택 | 문제 |
|---|---|
| `CONFIRMED` 로 되살린다 | 사용자에게 이미 *"거절됐다"* 고 보여 준 건을 뒤집는다. 화면·알림 계약이 걸린다 |
| 잔액만 깎고 상태는 `REJECTED` 로 둔다 | 회계는 맞는데 **사용자는 참여하지 않은 베팅에 돈을 냈다**고 보게 된다 |
| 아무것도 안 하고 사람을 부른다 | 지금 동작(로그 한 줄). 회계는 계속 어긋난 채다 |

**셋 다 트레이드오프가 있고 코드가 정할 일이 아니다.** 450 이 만든 `STRANDED_MANUAL_REVIEW:` 관용구가 이미 *"사람이 판단한다"* 를 표현하고 있다. 따라서 이번 티켓에서는 코드를 섣불리 바꾸지 않고 방어 근거 주석을 명시한다.

### 2-2. Soft 정산을 넣으면 445 의 CHECK 와 만난다

`consumeReservation` 에 `softReserved -= b.reservedSoft` 를 넣으면, 집계가 이미 어긋나 있던 경우 **음수가 되어 DB 가 거부한다** (티켓 445에서 추가된 `users_softReserved_nonneg` CHECK 제약).

**그것이 맞는 동작이다.** 조용히 음수가 되던 것이 이제 트랜잭션을 되감는다. 다만 **재현 단계에서 실패 모습이 I4 단정(`expectInvariants`)이 아니라 DB 에러 `23514 check_violation` 으로 나올 수 있다** — 완료 기준이 *"지금은 I4 에서 실패해야 한다"* 라고 적고 있으므로, 무엇으로 실패하는지 있는 그대로 관측하고 기록한다.

### 2-3. `creditHard` 를 옮길 때 재배정 호출을 같이 가져간다

`claim.ts` 는 증액 직후 `rebalanceReservations` 를 부른다(`:149`). 가용 Hard 가 늘었기 때문이고, §3-2 트리거 표가 요구하는 것이다. **`creditHard` 안에 넣어야** 다음 호출자가 빠뜨리지 않는다 — `confirmToHard` · `releaseReservation` 이 이미 그 모양이다.

### 2-4. 461 의 그물이 이번 변경의 안전망이다

`claim` 경로는 e2e 에서 도는데, 461 은 통합 스펙 5개에만 그물을 쳤다(claim e2e 는 범위 밖이었다). **이번 변경의 회귀는 전체 스위트(`pnpm test`)로 본다.**

---

## 3. 무엇을 할 것인가

### 3-1. `ledger.ts` — `creditHard` 추가

`creditHard` 는 단순 가산이므로 Prisma 의 원자적 `increment` 문을 써도 안전하다(조건부 컬럼 간 비교가 없기 때문).

```ts
/**
 * 체인에서 들어온 Hard 를 더하고 재배정한다 (상금 수령 · 환급 등).
 * 증액은 가용 Hard 를 늘리므로 정책 §3-2 트리거 표대로 재배정이 반드시 따라붙는다.
 */
export async function creditHard(
  tx: Prisma.TransactionClient,
  userId: bigint,
  amount: bigint,
): Promise<void> {
  await tx.user.update({
    where: { id: userId },
    data: { hardBalance: { increment: amount } },
  });
  await rebalanceReservations(tx, userId);
}
```

#### `claim.ts:142-149` 변경 (Before / After)

```ts
// [Before] be/src/indexer/handlers/claim.ts
await tx.user.update({
  where: { id: user.id },
  data: { hardBalance: { increment: args.amount } },
});
await rebalanceReservations(tx, user.id);

// [After] be/src/indexer/handlers/claim.ts
await creditHard(tx, user.id, args.amount);
```

### 3-2. `ledger.ts` — `consumeReservation('BET')` 이 Soft 도 정산한다

```sql
UPDATE "users" u
   SET "hardBalance"  = u."hardBalance"  - b."reservedHard",
       "hardReserved" = u."hardReserved" - b."reservedHard",
       "softReserved" = u."softReserved" - b."reservedSoft"   -- ← 추가
  FROM "bets" b WHERE b."id" = ${id} AND u."id" = b."userId"
```

🔴 **`softBalance` 는 건드리지 않는다.** Soft 예약이 걸린 베팅이 확정됐다는 것은 체인에 없는 토큰으로 전송이 일어났다는 뜻이라 **원래 있어서는 안 되는 상황**이다. 집계(`softReserved`)만 행과 맞추고, 그 이상은 추측하지 않는다.

### 3-3. 완료 기준이 지정한 테스트를 `balance-ledger` 통합 스펙에 넣는다

`be/test/balance-ledger.integration-spec.ts` 에 완료 기준을 충족하는 테스트를 추가한다.

```ts
// be/test/balance-ledger.integration-spec.ts 에 추가할 테스트 스케치

describe('소비 — consumeReservation', () => {
  it('reservedSoft > 0 인 베팅을 소비해도 I4 불변식이 유지된다', async () => {
    // 1. Soft 충전 500 생성 및 선지급
    const charge = await putCharge(500n);
    await prisma.$transaction((tx) =>
      grantSoft(tx, userId, charge, 500n, WIDE_LIMITS),
    );

    // 2. Soft 로 전액 예약된 베팅 생성 (reservedSoft: 300, reservedHard: 0)
    const betId = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
    const reserved = await prisma.$transaction((tx) =>
      reserveForBet(tx, userId, betId, 300n),
    );
    expect(reserved.ok).toBe(true);
    if (reserved.ok) {
      expect(reserved.split.reservedSoft).toBe(300n);
      expect(reserved.split.reservedHard).toBe(0n);
    }

    // 3. 소비 실행 — 수정 전에는 softReserved 가 안 빠져 I4 (또는 CHECK 제약) 위반
    await prisma.$transaction((tx) =>
      consumeReservation(tx, 'BET', betId),
    );

    // 4. 단정: 베팅 행의 예약은 0이 되고, 유저의 softReserved 도 0이어야 함
    const bet = await readBet(betId);
    expect(bet.reservedSoft).toBe(0n);
    expect(bet.reservedHard).toBe(0n);

    const user = await readUser();
    expect(user.softReserved).toBe(0n);

    await expectInvariants();
  });
});

describe('증액 — creditHard', () => {
  it('체인 수령액을 가산하고 대기 중인 Soft 예약을 Hard 로 재배정한다', async () => {
    // 1. Soft 로 베팅 300 예약 (hardBalance: 0, softBalance: 500, softReserved: 300)
    const charge = await putCharge(500n);
    await prisma.$transaction((tx) =>
      grantSoft(tx, userId, charge, 500n, WIDE_LIMITS),
    );
    const betId = await putBet(0, 300n, new Date('2026-09-10T11:00:00.000Z'));
    await prisma.$transaction((tx) =>
      reserveForBet(tx, userId, betId, 300n),
    );

    // 2. 체인 상금 수령 500 creditHard 호출
    await prisma.$transaction((tx) =>
      creditHard(tx, userId, 500n),
    );

    // 3. 단정: hardBalance = 500, 재배정으로 인해 베팅 예약이 Hard 로 승격
    const user = await readUser();
    expect(user.hardBalance).toBe(500n);
    expect(user.softReserved).toBe(0n);
    expect(user.hardReserved).toBe(300n);

    const bet = await readBet(betId);
    expect(bet.reservedSoft).toBe(0n);
    expect(bet.reservedHard).toBe(300n);

    await expectInvariants();
  });
});
```

### 3-4. HND-01 은 **문서와 코드 주석으로 닫는다**

`be/src/indexer/handlers/bet.ts` 의 조기 반환(`status !== QUEUED`) 자리에 다음 근거 주석을 추가한다.

```ts
// HND-01 대응: 릴레이어가 멤풀에 전송한 베팅은 S15P21A503-451(expireStaleBets 의 isNonceUsed('pending'))과
// S15P21A503-450(배치 회수 방어)에 의해 온체인 채굴 전 REJECTED 로 만료되지 않도록 상류에서 보호된다.
// 따라서 최종 상태(REJECTED/CANCELLED)인 베팅에 대한 이벤트 수신 시 임의 상태 번복 없이 안전하게 조기 반환한다.
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **재현 (Red)** | 3-3 의 소비 테스트를 **고치기 전에** 넣고 실행 → 실패 관측 (I4 단정 또는 DB `23514` 오류 기록) |
| 2 | **수정 (Green)** | 3-1 (`creditHard`) · 3-2 (`consumeReservation`) 적용 후 테스트 통과 확인 |
| 3 | **전수 검색이 참이 되는가** | 🔴 단순 grep 은 `select: { hardBalance: true }` 같은 **읽기**까지 잡아 15개 파일이 나온다 — 정책 §3-4 가 묻는 것은 **쓰기**다. `user.update` · `user.updateMany` · `UPDATE "users"` 로 그 네 칸을 **쓰는** 곳이 `ledger.ts` 뿐인지 확인한다 (HND-04 해소 검증) |
| 4 | **변이 A** | 3-2 의 `softReserved` 정산을 다시 지운다 → 3-3 테스트가 즉시 실패하는지 확인 |
| 5 | **변이 B** | `creditHard` 안의 `rebalanceReservations` 를 지운다 → 3-3 의 재배정 테스트가 즉시 실패하는지 확인 |
| 6 | 전체 스위트 | `pnpm test` (특히 `be/test/claim.e2e-spec.ts`, `be/test/relayer.integration-spec.ts` 회귀 확인) |
| 7 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각 1회** 실행 |

---

## 5. 하지 않을 것

- **`bet.ts` 의 조기 반환 로직 자체를 걷어내지 않는다.** 그것을 바꾸는 것은 화면/알림 계약에 영향을 주는 제품 결정이다 (2-1).
- **`softBalance` 를 `consumeReservation` 에서 건드리지 않는다** (3-2 근거: 온체인 확정 시 가상 소프트 잔액을 임의 조작하지 않음).
- **릴레이어 필터를 손대지 않는다.** 520 이 잠갔고 이 티켓의 범위가 아니다.
- **451·450 의 상류 방어 판단을 뒤집지 않는다.**
- **`claim.ts` 의 다른 로직을 불필요하게 리팩터링하지 않는다.** 단 1원칙: 잔액 증액 + 재배정을 `creditHard` 1줄로 치환하는 최소 변경만 수행한다.

---

## 6. 열린 질문 및 확정 사항

### Q1. HND-01("예약 없는 확정 차감")을 구현할까, 문서로 닫을까
- **결정: 안 A (문서 및 주석으로 닫음) 채택.**
- **근거**: 451과 450이 이미 상류(`isNonceUsed('pending')`)에서 트랜잭션이 살아있는 동안의 만료를 완벽히 차단함. 인덱서에서 조용히 잔액을 깎거나 상태를 강제로 되살리는 것은 제품 상태 불일치를 유발함.

### Q2. `creditHard` 라는 이름을 쓸까
- **결정: 채택.**
- **근거**: 티켓의 명시적 요구이며, 기존 `grantSoft`, `confirmToHard` 등과 일관된 도메인 표현임.

### Q3. `consumeReservation` 수정이 `withdraw` 분기에도 필요한가
- **결정: BET 분기만 수정.**
- **근거**: 인출(`WITHDRAW`)은 체인 토큰 소각이므로 `softReserved`를 절대 사용하지 않음 (스키마 및 도메인 불변식).

---

## 7. 변경 대상 파일

| 구분 | 파일 경로 | 변경 내용 |
|---|---|---|
| `MODIFY` | [`be/src/balance/ledger.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/balance/ledger.ts) | `creditHard` 함수 추가, `consumeReservation('BET')` SQL에 `softReserved` 차감 추가 |
| `MODIFY` | [`be/src/indexer/handlers/claim.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/claim.ts) | 직접 `user.update` + `rebalanceReservations` 제거 → `creditHard` 1줄 호출로 교체 |
| `MODIFY` | [`be/src/indexer/handlers/bet.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/bet.ts) | `status !== QUEUED` 조기 반환부에 HND-01 상류 방어 근거 주석 추가 |
| `MODIFY` | [`be/test/balance-ledger.integration-spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/test/balance-ledger.integration-spec.ts) | `consumeReservation` Soft 정산 I4 검증 및 `creditHard` 재배정 통합 테스트 추가 |
| `NEW` | [`docs/result/backend/S15P21A503-444-ledger-missing-paths.md`](file:///c:/Users/SSAFY/ssafy/S15P21A503/docs/result/backend/S15P21A503-444-ledger-missing-paths.md) | 결과 문서 작성 (구현 완료 후) |

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 구현 완료 및 검증 통과 후 사용자 허락을 받고 아래와 같이 커밋한다.

- **커밋 메시지**: `feat: [S15P21A503-444] 원장에 없는 잔액 변경 경로 3종 처리`
- **스테이징 파일 목록**:
  ```bash
  git add be/src/balance/ledger.ts
  git add be/src/indexer/handlers/claim.ts
  git add be/src/indexer/handlers/bet.ts
  git add be/test/balance-ledger.integration-spec.ts
  git add docs/plan/backend/S15P21A503-444-ledger-missing-paths.md
  git add docs/result/backend/S15P21A503-444-ledger-missing-paths.md
  ```

