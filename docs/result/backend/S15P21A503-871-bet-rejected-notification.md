# [S15P21A503-871] 베팅 거절 알림 적재 경로 연결 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-871](https://ssafy.atlassian.net/browse/S15P21A503-871) — [BE] 베팅 거절 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-871-bet-rejected-notification` |
| 계획서 | [`docs/plan/backend/S15P21A503-871-bet-rejected-notification.md`](../../plan/backend/S15P21A503-871-bet-rejected-notification.md) |

**한 줄 결과** — 베팅이 `REJECTED` 로 바뀌는 두 지점(릴레이어 만료 · 인덱서 체인 거절)에 알림 적재 호출을 각각 붙였다. **마이그레이션 없음, 새 알림 종류 없음** — 두 프로덕션 파일에 호출 한 개씩이 전부다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 말

처음 보는 사람을 위해 네 가지만 먼저 잡는다.

| 말 | 뜻 |
|---|---|
| **베팅 접수** | 사용자가 지갑으로 서명한 베팅을 서버가 `bets` 표에 `QUEUED` 로 받아 두는 것. **아직 체인에 가지 않았다.** |
| **릴레이어** (`be/src/relayer/`) | `QUEUED` 베팅을 모아 체인에 대신 보내 주는 배경 작업. 주기적으로 "틱" 을 돈다. |
| **인덱서** (`be/src/indexer/`) | 체인이 뱉은 로그를 읽어 DB 에 반영하는 배경 작업. |
| **예약(reservation)** | 접수 시점에 잔액을 **깎지 않고 잠그는** 것. 거절되면 잠금만 풀린다(`releaseReservation`) — 돈이 나간 적이 없어 돌려줄 것이 없다. |

**베팅이 거절되는 길은 정확히 둘이다.**

```text
① 릴레이어 만료        접수 → QUEUED → (서명 유효기간이 지나도록 못 보냄) → REJECTED
                                                    failReason = 'DEADLINE_EXPIRED'

② 체인 거절            접수 → QUEUED → 체인 전송 → 컨트랙트가 거절 → BetRejected 로그
                                                 → 인덱서가 읽음 → REJECTED
                                                    failReason = 'INSUFFICIENT_BALANCE' 등
```

둘 다 **잔액·예약은 정확히 복구되지만 사용자에게는 아무 말도 가지 않았다.** 이 티켓이 그 자리에 알림 한 줄을 남긴다.

**선행 티켓([-870](https://ssafy.atlassian.net/browse/S15P21A503-870))이 이미 만든 것** — `notifications` 표와 `appendNotification()` 함수. 이 티켓 전까지 그 함수를 부르는 **프로덕션 코드는 하나도 없었다.** 표는 비어 있었다.

## §1 구조 — 무엇이 어디에 생겼나

### 1-1. 전체 그림

```text
┌─ 거절이 일어나는 두 곳 ────────────────────────────────────────┐
│                                                               │
│  be/src/relayer/relayer.service.ts                            │
│    expireStaleBets()                                          │
│      └ $transaction ─┬ bet.updateMany → REJECTED              │
│                      ├ releaseReservation()                   │
│                      └ appendNotification()  ← 신규           │
│                                                               │
│  be/src/indexer/handlers/bet.ts                               │
│    handleBetRejected()                                        │
│      └ (호출자 트랜잭션) ─┬ bet.update → REJECTED             │
│                          ├ releaseReservation()               │
│                          └ appendNotification()  ← 신규       │
│                                                               │
└───────────────────────────┬───────────────────────────────────┘
                            │ 둘 다 같은 함수를 부른다
                            ▼
              be/src/notifications/notification-log.ts
                appendNotification(tx, { userId, type, targetId })
                            │
                            ▼
                    notifications 표 (한 줄 추가)
```

### 1-2. 바뀐 파일 6개

| 파일 | 성격 | 무엇 |
|---|---|---|
| [`be/src/relayer/relayer.service.ts`](../../../be/src/relayer/relayer.service.ts) | **프로덕션** | 만료 거절 지점에 적재 호출 (+12줄) |
| [`be/src/indexer/handlers/bet.ts`](../../../be/src/indexer/handlers/bet.ts) | **프로덕션** | 체인 거절 지점에 적재 호출 (+15줄) |
| [`be/src/relayer/relayer.service.spec.ts`](../../../be/src/relayer/relayer.service.spec.ts) | 단위 | 목에 `notification.create` 추가 + 검사 2개 |
| [`be/src/indexer/handlers/bet.spec.ts`](../../../be/src/indexer/handlers/bet.spec.ts) | 단위 | 목에 `notification.create` 추가 + 검사 3개 |
| [`be/test/relayer.integration-spec.ts`](../../../be/test/relayer.integration-spec.ts) | 통합(실 DB) | 만료 경로 적재 검증 + `beforeEach` 정리 |
| [`be/test/bet-confirm-reject.integration-spec.ts`](../../../be/test/bet-confirm-reject.integration-spec.ts) | 통합(실 DB) | 체인 거절 경로 적재·중복 검증 3개 |

**없는 것** — 마이그레이션, `packages/shared` 변경, 새 의존성, 새 파일. 스키마는 한 글자도 바뀌지 않았다.

### 1-3. 두 결정 (계획 단계에서 사용자 확인)

| # | 물음 | 결정 | 근거 |
|---|---|---|---|
| 1 | 티켓의 *"필요하면 `failReason` 을 함께 싣는다"* | **`notifications` 에 칸을 만들지 않는다** | `targetId` 가 `bets.id` 를 가리키고 **`bets.failReason` 에 사유가 이미 저장돼 있다.** 읽는 쪽([-876](https://ssafy.atlassian.net/browse/S15P21A503-876))이 조인해서 꺼낸다. 두 표에 같은 값을 두면 어긋날 수 있고, 지금 그 사유를 읽을 화면도 아직 없다 |
| 2 | 만료 거절과 체인 거절을 나눌까 | **`BET_REJECTED` 하나로 묶는다** | 사용자에게는 둘 다 *"내 베팅이 성사되지 않았다"* 로 같다. 구분이 필요해지면 결정 1의 `bets.failReason` 으로 화면이 갈라낼 수 있다 |

> 결정 1이 결정 2의 확장성까지 덮는다 — 종류를 쪼개지 않아도 `DEADLINE_EXPIRED` 와 체인 사유 코드가 구분된다.

## §2 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. 핵심: **새 중복 방지 장치를 만들지 않았다**

이 티켓의 실제 작업 대부분은 *"어디에 넣을 것인가"* 였다. -870이 남긴 경고가 이유다.

> 🔴 **중복 방지는 이 함수가 하지 않는다.** 부르면 부르는 만큼 줄이 늘어난다. 후속 적재 티켓은 **호출 지점의 실제 상태 전이 가드**로 중복을 막아야 한다.
> — [`notification-log.ts`](../../../be/src/notifications/notification-log.ts)

`notifications` 표에는 유니크 제약이 없다. **DB 가 중복을 막아 주지 않는다.** 그래서 붙이는 자리가 곧 멱등성이다.

두 지점을 읽어 보니 **막을 가드가 이미 양쪽에 다 있었다.**

| 경로 | 이미 있던 가드 | 왜 충분한가 |
|---|---|---|
| 릴레이어 | `updateMany` 의 결과 `res.count > 0` | `updateMany` 가 `status: QUEUED` · `deadline` 조건부다. 이미 거절됐거나 [재활용(-315)](https://ssafy.atlassian.net/browse/S15P21A503-315)으로 되살아난 건은 `count = 0` 이 돌아와 블록에 들어오지 못한다 |
| 인덱서 | `if (bet.status === REJECTED) return;` | 리오그·replay 로 같은 로그가 다시 와도 여기서 함수가 끝난다. 이 저장소 인덱서 핸들러 전체가 쓰는 멱등성 방식이다 |

**그래서 새 가드를 하나도 만들지 않았다.** 이미 잔액을 지키고 있던 그 가드 **안쪽**에 호출을 넣기만 했다.

`userId` 도 양쪽 다 이미 손에 있었다 — 릴레이어는 `select: { userId: true }`, 인덱서는 `findBet` 이 반환하는 `BetRow.userId`. **DB 조회를 하나도 늘리지 않았다.**

### 2-2. `relayer.service.ts` — 만료 거절

`expireStaleBets()` 안, `releaseReservation` 바로 뒤.

```ts
if (res.count > 0) {
  await releaseReservation(tx, 'BET', bet.id);

  // 🔴 **`res.count > 0` 안쪽이어야 한다** (S15P21A503-871). 위 `updateMany` 는
  // 조건부라 이미 거절된 건·재활용된 건에는 `count = 0` 이 돌아온다. 이 블록 밖으로
  // 나가면 그런 건에도 줄이 남는다 — `appendNotification` 은 중복을 막지 않고
  // 부르는 만큼 늘린다(`notification-log.ts` 의 경고).
  await appendNotification(tx, {
    userId: bet.userId,
    type: 'BET_REJECTED',
    targetId: bet.id,
  });

  expiredCount++;
  // ...
}
```

`tx` 는 `this.prisma.$transaction` 이 준 클라이언트다. **상태 전이·예약 해제·알림이 한 덩어리로 성공하거나 한 덩어리로 실패한다** — 따로 돌면 "거절됐는데 알림이 없는" 줄이 생긴다.

> ⚠️ 이 블록 밖으로 한 줄만 나가면 멀쩡한(재활용된) 베팅에 "거절됨" 알림이 뜬다. 주석이 그것을 명시하는 이유다.

### 2-3. `indexer/handlers/bet.ts` — 체인 거절

`handleBetRejected()` 끝, `releaseReservation` 뒤. 위쪽 두 상태 게이트(`REJECTED` 면 return, `QUEUED` 가 아니면 return)를 통과한 자리다.

```ts
await releaseReservation(tx, 'BET', bet.id);

// 🔴 **위 두 상태 게이트 안쪽이어야 한다** (S15P21A503-871). 리오그·재처리로 같은
// `BetRejected` 로그가 다시 오면 `bet.status === REJECTED` 에서 되돌아가 여기까지
// 오지 못한다 — 그것이 이 알림의 유일한 중복 방지 장치다. ...
await appendNotification(tx, {
  userId: bet.userId,
  type: 'BET_REJECTED',
  targetId: bet.id,
});
```

이 핸들러는 **Nest DI 밖에서 도는 순수 함수**다. `tx` 를 인자로 받아 호출자(인덱서 틱)의 트랜잭션 안에서 실행된다. `appendNotification` 이 Nest provider 가 아니라 평범한 함수인 이유가 정확히 이것이다 — 여기서 부를 수 있어야 했다.

**모듈 경계** — `relayer/` · `indexer/` → `notifications/` 방향 import 는 `.dependency-cruiser.cjs` 의 `notifications-must-stay-leaf` 가 허용한다(반대 방향만 막는다). -870이 이 티켓을 내다보고 `notifications/` 를 `modules/` 밖 leaf 에 둔 덕이다. `pnpm depcruise` 로 확인했다.

### 2-4. 단위 스펙 — *"안 불렀다"* 는 목으로만 증명된다

실 DB 로는 *"값이 안 바뀌었다"* 까지만 보인다 — 호출을 시도했는데 조건에 안 걸린 것과 구분되지 않는다. 이 알림에서 위험한 쪽은 **쓰면 안 될 때 쓰는 것**이라 목이 필요하다.

`bet.spec.ts` (3개)

| 검사 | 보는 것 |
|---|---|
| 거절한 사용자 앞으로 `BET_REJECTED` 를 남긴다 | `{ userId, type, targetId }` 세 칸이 맞게 들어가는가 |
| 🔴 이미 거절된 건을 재처리해도 줄이 늘지 않는다 | `REJECTED` 게이트가 알림도 막는가 |
| 🔴 확정된 건에 거절 로그가 와도 남기지 않는다 | `CONFIRMED` 게이트도 같은가 |

`relayer.service.spec.ts` (2개)

| 검사 | 보는 것 |
|---|---|
| 만료 거절한 사용자 앞으로 `BET_REJECTED` 를 남긴다 | 정상 경로 |
| 🔴 갱신이 0건이면(재활용·중복 처리) 알림을 남기지 않는다 | `mockBetUpdateMany` 가 `{ count: 0 }` 일 때 **호출이 없어야 한다** |

마지막 하나가 이 스펙의 핵심이다. 재활용된 베팅은 **후보 조회에는 걸리지만** 조건부 `updateMany` 에서 튕긴다 — 실 DB 로는 재현이 까다롭고, 목이면 한 줄이다.

### 2-5. 통합 스펙 — 완료 기준을 실 DB 로 증명한다

기존 `describe` 안에 붙였다. 새 픽스처를 만들지 않았다.

`bet-confirm-reject.integration-spec.ts` (3개)

- `describe('거절')` → **"베팅한 사용자 앞으로 알림 한 줄이 남는다"** — 개수 1, `type = BET_REJECTED`, `targetId = bets.id`, `readAt = null`
- `describe('거절을 두 번 처리해도...')` → **"replay 를 두 번 돌려도 알림은 한 줄이다"**
- 같은 곳 → **"핸들러를 직접 다시 불러도 알림이 늘지 않는다 — 게이트 단독"** (replay 는 원장 순서·트랜잭션을 함께 통과해 어디서 막혔는지 좁혀 주지 않는다)

`relayer.integration-spec.ts` (기존 만료 테스트 안)

- 만료 거절 뒤 알림 1줄 확인 → **틱을 한 번 더 돌려도 1줄**

> 🔴 여기서 `beforeEach` 정리에 `notification.deleteMany` 를 한 줄 더했다. 이 파일은 **사용자를 `afterAll` 까지 살려 두므로** `onDelete: Cascade` 가 테스트 사이를 치워 주지 않는다. 여러 테스트가 베팅을 만료시키기 때문에, 없으면 *"이 테스트가 남긴 한 줄"* 을 셀 수 없다.
> (`bet-confirm-reject` 쪽은 `cleanUp` 이 사용자를 지워 Cascade 가 함께 치운다 — 손대지 않았다.)

## §3 검증 결과 — 실제로 돌린 것

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be test "bet.spec" "relayer.service.spec"` | ✅ **82 passed** (2 suites) |
| 2 | `pnpm --filter be test:e2e "bet-confirm-reject" "relayer.integration"` | ✅ **55 passed** (2 suites, 실 DB `db-test`:5443) |
| 3 | `pnpm depcruise` | ✅ 위반 0 (445 modules, 1903 deps) — `notifications-must-stay-leaf` 통과 |
| 4 | `pnpm lint` | ✅ be · fe · packages/shared 전부 통과 |
| 5 | `pnpm typecheck` | ✅ be · fe · contracts · packages/shared 전부 통과 |

4·5는 **MR 직전 각각 한 번만** 실행했다.

### 완료 기준 대조

| 티켓 완료 기준 | 증명한 곳 | 상태 |
|---|---|---|
| 릴레이어 경로에서 거절 시 알림 한 줄 | `relayer.integration-spec.ts` (실 DB) | ✅ |
| 인덱서 경로에서 거절 시 알림 한 줄 | `bet-confirm-reject.integration-spec.ts` (실 DB) | ✅ |
| 같은 로그를 재처리해도 중복되지 않음 | 위 두 파일 + 단위 스펙 4개 | ✅ |

## §4 아직 안 끝난 것 · 남은 위험

### 실행하지 못한 검증

- **`pnpm test` 전체를 돌리지 않았다.** 변경 범위(인덱서 거절 핸들러 · 릴레이어 만료)에 직접 걸리는 4개 스펙 파일만 돌렸다. 스키마 변경이 없고 기존 함수 시그니처를 건드리지 않아 다른 스펙에 파급이 없다고 판단했지만, **CI 전체 통과는 확인되지 않았다.**
- 체인 실어댑터 검증(`CHAIN_E2E_*`)은 환경변수 미설정으로 건너뛰어졌다. 이 티켓과 무관한 기존 상태다.

### 남은 위험

| 위험 | 내용 |
|---|---|
| 🔴 **중복 방지가 코드 규율에만 걸려 있다** | `notifications` 에 유니크 제약이 없다. 나중에 누군가 이 호출을 가드 밖으로 옮기거나 리팩터링하면 **DB 는 막지 않고, 테스트만 깨진다.** 양쪽 호출부 주석과 위 단위 스펙 4개가 방어선의 전부다 |
| **`targetId` 짝을 DB 가 지키지 않는다** | 종류마다 가리키는 표가 달라 FK 가 없다. `BET_REJECTED` ↔ `bets.id` 대응이 깨져도 DB 는 조용하다 — -870이 남긴 구조적 제약이고 이 티켓이 바꾸지 않았다 |
| **알림이 아직 보이지 않는다** | 읽기 API([-876](https://ssafy.atlassian.net/browse/S15P21A503-876))와 화면([-880](https://ssafy.atlassian.net/browse/S15P21A503-880)·[-881](https://ssafy.atlassian.net/browse/S15P21A503-881))이 미착수다. 이 티켓 이후 표에는 줄이 쌓이지만 사용자는 볼 수 없다 |
| **사유 문구가 화면 몫으로 남았다** | 결정 1에 따라 `failReason` 을 알림에 싣지 않았다. -876이 `targetId` 로 `bets` 를 조인해 꺼내야 한다 — **그 조인을 빠뜨리면 만료와 체인 거절이 화면에서 구분되지 않는다.** 읽기 티켓에 전달이 필요하다 |

### 이 티켓이 하지 않은 것 (별도 티켓)

`CHARGE_FAILED`([-872](https://ssafy.atlassian.net/browse/S15P21A503-872)) · `EVENT_CANCELLED`([-874](https://ssafy.atlassian.net/browse/S15P21A503-874)) · `WITHDRAWAL_FAILED`([-892](https://ssafy.atlassian.net/browse/S15P21A503-892)) · `NFT_GENERATION_FAILED`([-893](https://ssafy.atlassian.net/browse/S15P21A503-893)) 적재 — 종류는 -870이 선언했으나 **부르는 사람은 각 티켓이 붙인다.** 이 티켓이 그중 첫 번째다.
