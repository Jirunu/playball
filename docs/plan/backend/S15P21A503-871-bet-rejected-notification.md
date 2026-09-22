# [S15P21A503-871] 베팅 거절 알림 적재 경로 연결 — 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-871](https://ssafy.atlassian.net/browse/S15P21A503-871) |
| 제목 | [BE] 베팅 거절 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-871-bet-rejected-notification` (from `develop`) |
| 담당 | 이정태 |
| 선행 티켓 | [S15P21A503-870](https://ssafy.atlassian.net/browse/S15P21A503-870) — 알림 테이블·적재 서비스 (완료, `develop` 머지됨) |

**완료 기준 (티켓 원문)**

> 두 경로 각각에서 거절이 발생하면 베팅한 사용자 앞으로 알림 한 줄이 남고, 같은 로그를 재처리해도 중복되지 않는다.

---

## 1. 왜 이 작업이 필요한가

870이 `notifications` 표와 `appendNotification()` 함수까지 만들어 놓고 **부르는 사람을 남겨 뒀다.** 지금 저장소에서 `appendNotification` 을 부르는 프로덕션 코드는 **하나도 없다** — 통합 스펙만 부른다. 즉 표는 영원히 비어 있다.

베팅 거절은 사용자가 가장 먼저 알아야 하는 사건이다. 지갑 서명까지 마치고 접수(`201`)를 받은 베팅이 **화면을 다시 열기 전까지 조용히 사라진다.** 잔액·예약은 정확히 복구되지만(`releaseReservation`), 사용자에게는 "내가 건 베팅이 어디 갔는가" 만 남는다.

에픽이 못 박은 대로 **이 티켓은 새 판정 로직을 만들지 않는다.** 이미 존재하는 `bets.REJECTED` 전이를 꺼내 보이는 한 줄을 그 전이 옆에 붙이는 것이 전부다.

## 2. 현재 상태

### 있는 것

| 위치 | 무엇 |
|---|---|
| `be/src/notifications/notification-log.ts` | `appendNotification(tx, { userId, type, targetId })` — 트랜잭션을 열지 않고 호출자 것을 쓴다 |
| `packages/shared/src/notifications.ts` | `BET_REJECTED` 종류가 **이미 선언돼 있고** `targetId` = `bets.id` 로 문서화돼 있다 |
| `be/prisma/schema.prisma` `model Notification` | 마이그레이션 적용 완료 (`20260922064322_add_notifications`) |
| `be/.dependency-cruiser.cjs` | `notifications-must-stay-leaf` — `relayer/` · `indexer/` → `notifications/` 방향 import 는 **허용된다** (반대만 막는다) |

### 없는 것

- **프로덕션 호출자.** 두 거절 지점 어디에도 `appendNotification` 이 없다.

### 붙일 두 지점

| # | 파일 | 함수 | 전이 | 멱등 가드 |
|---|---|---|---|---|
| A | [`be/src/relayer/relayer.service.ts:840-860`](../../../be/src/relayer/relayer.service.ts) | `expireStaleBets` | `QUEUED` → `REJECTED` (`failReason='DEADLINE_EXPIRED'`) | `updateMany` 의 `res.count > 0` — 조건부 갱신이라 두 번째 틱은 `count=0` |
| B | [`be/src/indexer/handlers/bet.ts:217-272`](../../../be/src/indexer/handlers/bet.ts) | `handleBetRejected` | `QUEUED` → `REJECTED` (`failReason` = 체인 사유 코드) | `if (bet.status === REJECTED) return;` — 재처리 로그는 여기서 끝난다 |

**두 지점 모두 이미 트랜잭션 안이고, 이미 멱등 가드 안쪽이다.** 870 주석이 요구한 조건(*"호출 지점의 실제 상태 전이 가드로 중복을 막아야 한다"*)이 그대로 충족돼 있어 **새 가드를 만들 필요가 없다.** 가드 안에 한 줄을 넣기만 하면 된다.

`userId` 도 둘 다 이미 손에 있다 — A는 `select: { userId: true }`, B는 `findBet` 의 `BetRow.userId`. **조회를 늘리지 않는다.**

## 3. 무엇을 할 것인가

### 3-1. 프로덕션 코드 — 두 파일, 각 1줄 + 주석

**`be/src/relayer/relayer.service.ts`** — `expireStaleBets` 의 `if (res.count > 0)` 블록 안, `releaseReservation` 뒤

```ts
await appendNotification(tx, {
  userId: bet.userId,
  type: 'BET_REJECTED',
  targetId: bet.id,
});
```

**`be/src/indexer/handlers/bet.ts`** — `handleBetRejected` 의 `releaseReservation` 뒤 (두 상태 가드 아래)

```ts
await appendNotification(tx, {
  userId: bet.userId,
  type: 'BET_REJECTED',
  targetId: bet.id,
});
```

각 지점에 **왜 이 자리인가**(= 어느 가드가 중복을 막는가)를 주석으로 남긴다. 870 주석이 후속 티켓에 명시적으로 요구한 사항이다.

### 3-2. 단위 스펙 — 목에 `notification.create` 를 세우고 호출을 확인한다

| 파일 | 추가할 것 |
|---|---|
| `be/src/indexer/handlers/bet.spec.ts` | `setUp()` 의 `tx` 목에 `notification: { create }` 추가 → ① 거절 시 알림 인자 확인 ② **이미 `REJECTED` 인 건에는 부르지 않는다** ③ `CONFIRMED` 인 건에도 부르지 않는다 |
| `be/src/relayer/relayer.service.spec.ts` | `FakePrisma` 에 `notification: { create }` 추가 → ① 만료 거절 시 호출 ② **`updateMany` 가 `count: 0` 이면 부르지 않는다** (= 재활용 가드에 걸린 건) |

`count: 0` 케이스가 이 스펙의 핵심이다 — 목이 아니면 *"안 불렀다"* 를 증명할 수 없다. `bet.spec.ts` 머리말이 같은 이유를 이미 적어 뒀다.

### 3-3. 통합 스펙 — 실 DB 로 "한 줄이 남는다 / 두 번 돌려도 한 줄이다"

| 파일 | 추가할 것 |
|---|---|
| `be/test/bet-confirm-reject.integration-spec.ts` | 기존 `describe('거절')` 에 *"알림 한 줄이 남는다"*, 기존 `describe('거절을 두 번 처리해도 잔액이 한 번만 는다')` 에 *"replay 를 돌려도 알림이 한 줄이다"* |
| `be/test/relayer.integration-spec.ts` | 기존 만료 테스트(`:276`)에 *"만료 거절에도 알림 한 줄이 남는다"* |

**완료 기준의 두 문장이 정확히 여기서 증명된다.** 기존 describe 안에 붙여 새 픽스처를 만들지 않는다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 인덱서 경로 적재 | `pnpm --filter be test -- bet.spec` — 거절 시 호출, 재처리·확정건엔 미호출 |
| 2 | 릴레이어 경로 적재 | `pnpm --filter be test -- relayer.service.spec` — 만료 시 호출, `count:0` 이면 미호출 |
| 3 | 실 DB · 중복 없음 | `pnpm --filter be test:e2e -- bet-confirm-reject` — replay 후에도 `notification.count() === 1` |
| 4 | 실 DB · 만료 경로 | `pnpm --filter be test:e2e -- relayer.integration` |
| 5 | 모듈 경계 | `pnpm depcruise` — `notifications-must-stay-leaf` 위반 없음 |
| 6 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

⚠️ 3·4는 `db-test`(5443 포트) 컨테이너가 떠 있어야 한다. 못 돌리면 **결과 문서에 "실행하지 못함" 으로 명시**한다.

## 5. 하지 않을 것

- **`notifications` 스키마를 바꾸지 않는다.** 마이그레이션이 없다 (아래 결정 1 참고).
- **알림 문구를 만들지 않는다.** 870이 *"문구는 화면 몫"* 으로 정했고 FE 티켓(-880·-881)의 몫이다.
- **읽기 API를 만들지 않는다.** -876의 몫이다.
- **`CHARGE_FAILED`(-872) · `EVENT_CANCELLED`(-874) 를 붙이지 않는다.** 별도 티켓이다.
- **`handleBetPlaced` 를 건드리지 않는다.** 확정은 알림 대상이 아니다.
- **거절 판정 로직·잔액 처리·예약 해제를 손대지 않는다.** 한 줄을 옆에 붙일 뿐이다.
- 주변 코드·주석·포맷을 개선하지 않는다.

## 6. 결정된 사항 (2026-09-22 사용자 확인)

### 결정 1 — **A안 채택.** 티켓의 *"사유 구분이 필요하면 `failReason` 을 함께 싣는다"* 를 어떻게 읽을까요?

`notifications` 표에는 **`failReason` 칸이 없습니다.** `userId` · `type` · `targetId` · `readAt` 뿐입니다. 그래서 두 갈래입니다.

| 안 | 내용 | 비용 |
|---|---|---|
| **A (추천)** | **칸을 만들지 않는다.** `targetId` 가 `bets.id` 를 가리키고 `bets.failReason` 에 사유가 **이미 저장돼 있으므로**, 읽는 쪽(-876)이 조인해서 꺼낸다 | 0 — 코드 변경 없음 |
| B | `notifications` 에 `failReason` 컬럼 추가 | 마이그레이션 1개 + 870 문서 갱신 + 중복 저장 |

**A를 추천하는 이유** — 870이 알림 행을 *"완성된 문장을 저장하지 않는다"* 로 설계했고, -876이 종류별로 대상 표를 조인하는 것을 전제로 `targetId` 를 뒀습니다. B는 같은 값을 두 표에 두는 것이라 어긋날 수 있고, 티켓 문구도 *"필요하면"* 이라는 조건부입니다. 무엇보다 **지금 그 사유를 읽을 화면이 아직 없습니다** (-880/-881 미착수).

> A로 가면 이 티켓의 코드 변경은 **두 파일에 4줄씩**입니다. B면 마이그레이션이 붙어 870 영역까지 다시 건드립니다.

### 결정 2 — **묶는다.** 릴레이어 만료 거절도 `BET_REJECTED` 한 종류로 묶어도 될까요?

두 경로의 성격이 다릅니다 — A는 *"제출 못 하고 시간이 지났다"*, B는 *"체인이 거절했다"*. `NOTIFICATION_TYPES` 를 쪼개면(`BET_EXPIRED` 신설) 화면이 다른 문구를 낼 수 있습니다.

**묶는 쪽(현행 유지)을 추천합니다.** 티켓이 *"두 지점에서 알림을 적재한다"* 라고 한 종류로 말하고 있고, 사용자 입장에서는 둘 다 *"내 베팅이 성사되지 않았다"* 로 같습니다. 구분이 필요해지면 결정 1의 `bets.failReason`(`DEADLINE_EXPIRED` vs 체인 사유 코드)으로 화면이 갈라낼 수 있습니다 — **A안이 이 확장성까지 덮습니다.**

---

> ✅ 두 결정 모두 추천안대로 확정됐다. **마이그레이션 없음 · `packages/shared` 변경 없음** — 이 티켓의 프로덕션 변경은 `relayer.service.ts` 와 `indexer/handlers/bet.ts` 두 파일뿐이다.
