# S15P21A503-520 결과 — 배치 편성의 `reservedSoft = 0` 필터를 테스트로 잠그기

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-520](https://ssafy.atlassian.net/browse/S15P21A503-520) |
| 브랜치 | `chore/S15P21A503-520-lock-batching-soft-filter` (base `develop` = `3d188a6`) |
| 계획서 | [`docs/plan/backend/S15P21A503-520-lock-batching-soft-filter.md`](../../plan/backend/S15P21A503-520-lock-batching-soft-filter.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| 관련 | [444](https://ssafy.atlassian.net/browse/S15P21A503-444) (`relates to`) |

**한 줄 결과**
> 코드는 **한 줄도 바꾸지 않았다.** 이미 옳게 동작하던 필터 두 개를 **지우면 실패하게** 만들었다.

---

## 0. 개념 정리 — 이 문서가 계속 쓰는 말

이 프로젝트를 처음 보는 사람을 위해 먼저 잡는다.

| 용어 | 뜻 |
|---|---|
| **Soft / Hard 잔액** | `soft` 는 *"결제는 확인됐지만 아직 체인에 없는 포인트"*, `hard` 는 *"체인에 실제로 있는 포인트"*. 충전은 Soft 로 들어와 민팅이 확정되면 Hard 가 된다. |
| **예약(`reserved`)** | 베팅을 접수하면 그 금액을 **잠근다.** 잔액에서 빼는 것이 아니라 총액 **안에서** 묶는다. 어느 칸에서 잠갔는지에 따라 `reservedSoft` · `reservedHard` 로 나뉜다. |
| **불변식 I4** | 사용자 합계 = 그 사용자의 개별 행 예약의 합. 예) `users.softReserved = Σ bets.reservedSoft`. |
| **릴레이어** | 사용자가 서명한 베팅을 모아 대신 체인에 제출하는 서버 컴포넌트. 사용자는 가스를 내지 않는다. |

**핵심 한 문장**: 베팅이 `reservedSoft > 0` 이라는 것은 *"체인에 아직 없는 돈으로 걸었다"* 는 뜻이다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
be/src/relayer/
├── relayer.service.ts        ← 주석 한 문단 보강 (동작 변경 없음)
│     :937   drainClosedEventsBatches  … where.reservedSoft = 0
│     :1017  planAndSubmitBatch        … where.reservedSoft = 0   ← 여기 주석
└── relayer.service.spec.ts   ← 테스트 2건 추가 (41 = 39 + 2)
      describe('마감 잔여 건 강제 제출 (drainClosedEventsBatches)')
        └─ 🔴 마감 이벤트 드레인은 Soft 에 걸친 베팅을 후보에서 뺀다
      describe('일반 배치 편성 (planAndSubmitBatch)')
        └─ 🔴 정상 편성은 Soft 에 걸친 베팅을 후보에서 뺀다
```

**프로덕션 로직은 변경이 없다.** `git diff` 에서 `relayer.service.ts` 에 바뀐 것은 주석뿐이다.

---

## 2. 왜 이 작업을 했나 — 444 도달가능성 조사의 부산물

오늘 첫 MVP 릴리즈를 앞두고 [444](https://ssafy.atlassian.net/browse/S15P21A503-444) 가 배포 차단인지 가렸다. 444 의 🔴 은 이렇게 말한다.

> `consumeReservation('BET')` 은 `users.softReserved` 를 정산하지 않으면서 `bets.reservedSoft` 를 0 으로 덮어 **불변식 I4 가 영구 붕괴한다.**

코드는 실제로 그렇다 (`balance/ledger.ts:589-601`). 그런데 **그 자리에 도달할 수 없다.**

```text
reservedSoft > 0 인 베팅
   └─ 릴레이어가 배치에 싣지 않는다          ← relayer.service.ts:937 · :1017
        └─ 체인에 베팅을 넣는 함수는 placeBetBatch 하나뿐
             └─ 그 함수는 릴레이어만 부를 수 있다    ← PredictionMarket.sol:700
                  └─ 따라서 BetPlaced 가 오지 않는다
                       └─ consumeReservation 이 그 행에 닿지 않는다
```

`reservedSoft` 를 0 초과로 **쓰는 곳도 `reserveForBet` 하나뿐**이고 재배정(`ledger.ts:738`)은 감소만 시킨다. 거절 건 재활용은 논스를 바꾸므로(`bets.service.ts:596-603`) 옛 논스의 뒤늦은 로그가 그 행에 붙지도 않는다.

**사슬의 네 고리 중 사람이 실수로 지울 수 있는 것은 첫 줄 하나뿐이다.** 나머지는 컨트랙트 권한이다.

### 2-1. 🔴 그런데 그 첫 줄을 잠그는 것이 아무것도 없었다

조사 시점에 확인한 사실 둘.

**① 테스트가 없었다.** `relayer.service.spec.ts` 에서 `reservedSoft` 가 나오는 곳은 두 군데인데 둘 다 다른 것을 본다 — 만료 처리가 예약을 해제하는지(`:473`), 만료 조회의 `select` 에 없는지(`:541`). **`where` 를 보는 곳은 없었다.** §3-1 의 변이 실측이 이것을 수치로 확인한다.

**② 두 주석이 이 필터의 목적을 다르게 말하고 있었다.**

```ts
// relayer.service.ts — "최적화다"
// **이 조건은 컨트랙트 방어를 대체하는 것이 아니라 가스를 아끼는 최적화다** —
// `hardBalance` 는 DB 투영이라 체인과 어긋날 수 있고, 그때도 최후 방어선은 여전히 컨트랙트다.
```

```ts
// balance/ledger.ts:268-270 (clawbackSoft) — "안전 보장이다"
// 🔴 **회수 대상은 `reservedSoft > 0` 인 베팅뿐이다.** 릴레이어가 집는 베팅은
// `reservedSoft = 0` 이라 두 집합이 겹치지 않는다 … 조건을 넓히면 그 보장이 깨진다.
```

**둘 중 틀린 쪽은 없다.** 앞은 *"Soft 를 실었을 때 온체인에서 어떻게 되는가"*, 뒤는 *"실리지 않는다는 사실에 무엇이 기대고 있는가"* 를 말한다. 문제는 **릴레이어 파일만 읽은 사람은 뒤를 모른다**는 것이다. "최적화" 로만 이해하면 조건을 넓히는 판단이 나오고, 그 순간 444 의 결함이 도달 가능해진다.

> **주석은 CI 에서 실패하지 않는다.** 이 티켓이 존재하는 이유다.

---

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `relayer.service.spec.ts` — 테스트 2건

각각 해당 쿼리를 담당하는 **기존 `describe` 안에** 넣었다. 새 `describe` 를 만들면 *"이 파일에서 이 쿼리를 다루는 곳"* 이 두 군데로 갈라진다.

```ts
expect(mockBetFindMany).toHaveBeenNthCalledWith(2, {
  where: {
    status: 'QUEUED',
    batchId: null,
    reservedSoft: 0,
    deadline: { gt: new Date('2026-09-03T12:00:10.000Z') },
    event: { status: 'CLOSED' },
  },
  include: { event: { select: { chainEventId: true } } },
  orderBy: { createdAt: 'asc' },
  take: 2,
});
```

**`where` 를 통째로 단정한다.** `reservedSoft` 한 줄만 뽑아 보지 않는 이유는 449 가 이미 같은 파일에 적어 두었다 — 조회 모양이 조용히 바뀌면 필터·마감 임계선·이벤트 상태가 함께 흔들린다. 한 파일 안에서 방식을 섞지 않았다.

**두 테스트를 분리한 이유**는 변이 1:1 대응이다. 한 `it` 에 두 단정을 묶으면 어느 필터가 사라졌는지 실패 메시지가 가리지 못한다.

각 테스트 위에 **왜 이 한 줄이 안전 장치인지**(§2 의 사슬)를 JSDoc 으로 적었다. 이름만 보고 *"가스 최적화 테스트"* 로 읽으면 다음 사람이 그냥 지운다.

> `2` · `4` 라는 호출 번호는 `processBatches` 안의 몇 번째 `bet.findMany` 인지다. 단계가 추가되면 번호가 밀려 **실패한다** — 조용히 통과하지 않는다. 목 체인에 `// 1. expireStaleBets` 식으로 근거를 남겨 그때 바로 맞출 수 있게 했다.

### 3-2. `relayer.service.ts` — 주석 한 문단

**코드는 건드리지 않았다.** 기존 "최적화다" 문단 **아래에** 덧붙였다 — 앞 문단을 고치지 않은 것은 그것도 사실이기 때문이다.

```ts
// ⚠️ **다만 이 줄에 기대고 있는 것이 하나 더 있다** (S15P21A503-520).
//
// 위 문단만 읽으면 *"최적화니 조금 넓혀도 되겠다"* 는 판단이 나오는데, 그러면
// `consumeReservation('BET')` 이 … 결함(S15P21A503-444)이 **도달 가능해진다.**
// … 사슬의 나머지 고리는 컨트랙트 권한이라 실수로 넓어지지 않지만,
// **이 고리는 사람이 지울 수 있다.**
//
// 같은 사실을 `balance/ledger.ts` 의 `clawbackSoft` 주석이 반대편에서 적고 있다 — …
//
// **넓히려면 444 를 먼저 처리해라.** 잠금: `relayer.service.spec.ts` 의
// *"🔴 정상 편성은 Soft 에 걸친 베팅을 후보에서 뺀다"*.
```

`drainClosedEventsBatches:935` 의 주석은 *"대기열 조회와 같은 이유로 제외한다"* 라 이 문단을 자동으로 상속한다. 건드리지 않았다.

**테스트 이름을 주석에 박아 둔 이유**: 필터를 넓히려는 사람이 테스트 실패를 만났을 때, *"이 테스트가 왜 있는지"* 를 찾아 헤매지 않고 바로 여기로 오게 하려는 것이다. 테스트와 주석이 서로를 가리켜야 잠금이 성립한다.

---

## 4. 검증 결과

### 4-1. 변이 실측 3건 — **이 티켓의 본체다**

테스트를 추가하는 티켓에서 *"테스트가 통과한다"* 는 아무것도 증명하지 않는다. **지웠을 때 실패하는지**가 전부다.

| # | 되돌린 것 | 결과 |
|---|---|---|
| 1 | `:1017` (정상 편성)의 `reservedSoft: 0` 삭제 | **1 failed / 40** — `정상 편성은 …` **하나만** |
| 2 | `:937` (마감 드레인)의 `reservedSoft: 0` 삭제 | **1 failed / 40** — `마감 이벤트 드레인은 …` **하나만** |
| 3 | 둘 다 삭제 | **2 failed / 39** — 새 테스트 둘 다, **기존 테스트는 전부 통과** |

변이 1의 실패 메시지가 원인을 정확히 지목한다.

```text
● RelayerService › 일반 배치 편성 (planAndSubmitBatch)
    › 🔴 정상 편성은 Soft 에 걸친 베팅을 후보에서 뺀다 (S15P21A503-520)
            -     "reservedSoft": 0,
```

**변이 3이 티켓의 전제를 확인해 준다.** 두 필터를 모두 지웠는데 죽은 것이 **새 테스트 둘뿐**이다 — 기존 39건은 전부 통과했다. 즉 §2-1 의 *"지금 지워도 테스트는 전부 통과한다"* 가 사실이었고, 이 두 테스트가 **없던 잠금을 새로 만든 것**이 맞다.

세 변이 모두 원복 후 `git diff` 로 프로덕션 파일이 원상태임을 확인했다.

### 4-2. 테스트

| 대상 | 결과 |
|---|---|
| `packages/shared` | **58 passed** (4 suites) |
| `be` 단위 | **1014 passed** (52 suites) — +2 |
| `be` e2e·통합 | **738 passed** · 29 skipped · 6 todo (37/40 suites, 3 skipped) |

**역방향 잠금은 없었다.** 기존 테스트 중 방향을 뒤집어야 했던 것이 하나도 없다 — 당연하다. 이 티켓은 **이미 옳게 동작하던 것**을 잠갔을 뿐 동작을 바꾸지 않았다.

### 4-3. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **0** (shared · be) |
| `pnpm typecheck` | **0** (shared · contracts · be · fe) |
| `pnpm depcruise` | **실행하지 않았다** — 모듈 경계를 바꾸지 않는다(테스트 + 주석). 계획서 §4 에 미리 적어 두었다 |

---

## 5. 도중에 겪은 것 — `@nestjs/schedule` 미설치

첫 `pnpm test` 에서 **e2e 스위트 전체가 `Test suite failed to run`** 이었다.

```text
Cannot find module '@nestjs/schedule' from '../src/modules/kbo-games/pregame-collect.scheduler.ts'
```

내 변경과 무관하다. 브랜치를 최신 `develop`(`3d188a6`)에 맞추면서 다른 사람의 새 스케줄러가 들어왔는데, 그 의존성이 내 워크스페이스에 설치돼 있지 않았다. 루트에서 `pnpm install`(4개 추가) 후 전부 통과했다.

> **`develop` 을 당겨온 뒤 테스트가 통째로 안 도는 것은 대개 이것이다.** 코드를 의심하기 전에 `pnpm install` 을 먼저 해 본다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🔴 근본 결함은 그대로다 — 444

이 티켓은 **결함을 고치지 않았다.** `consumeReservation('BET')` 은 여전히 `users.softReserved` 를 정산하지 않는다. 한 것은 *"그 결함에 도달하지 못하게 막는 울타리"* 에 자물쇠를 채운 것뿐이다.

```text
520 ✅  울타리를 잠갔다 (도달 불가를 테스트로 고정)   ← 여기
444     울타리 안의 결함 자체를 고친다 (릴리즈 이후, Medium)
```

**444 가 끝나면 이 두 테스트의 성격이 바뀐다.** 안전 장치가 아니라 원래 설명대로 가스 최적화 잠금이 된다. 그때 JSDoc 의 "I4 방어선" 서술을 함께 고쳐야 한다 — 안 고치면 이번엔 **반대 방향으로 틀린 주석**이 남는다.

### 6-2. 🟡 호출 번호(`Nth`)에 묶여 있다

`toHaveBeenNthCalledWith(2/4, …)` 는 `processBatches` 안의 `bet.findMany` 순서에 의존한다. 단계가 추가되면 번호가 밀려 실패한다 — **조용히 통과하지는 않으므로 안전 실패**지만, 실패 메시지가 *"조회 모양이 다르다"* 로 보여 원인이 한 번에 안 보인다.

계획서 Q2 에서 `event.status` 로 호출을 골라내는 대안을 검토했고, **449 가 세운 방식과 한 파일 안에서 섞지 않기로** 했다. 목 체인에 번호 근거 주석을 남긴 것이 그 선택의 대가를 줄이는 장치다.

### 6-3. 🔵 `recoverStrandedBets`(3번째 호출)는 잠그지 않았다

계획서 §5 에 적은 대로 범위 밖이다. 450·510 이 그 자리를 다뤘고 이 티켓의 사슬과 무관하다.

### 6-4. 🔵 `ledger.ts:268-270` 은 손대지 않았다

이미 옳고 충분하다. 이번에 보강한 릴레이어 쪽 주석이 그것을 가리키므로, 이제 **어느 쪽에서 읽어도 반대편을 찾을 수 있다.**
