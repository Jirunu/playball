# [S15P21A503-892] 인출 실패 알림 적재 경로 연결 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-892](https://ssafy.atlassian.net/browse/S15P21A503-892) — [BE] 인출 실패 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-892-withdrawal-failed-notification` |
| 계획서 | [`docs/plan/backend/S15P21A503-892-withdrawal-failed-notification.md`](../../plan/backend/S15P21A503-892-withdrawal-failed-notification.md) |

> **한 줄 결과** — 인출 원장이 `FAILED` 로 확정되는 **단 한 곳**(`WithdrawalsService.restore()`)의 트랜잭션 안에 `WITHDRAWAL_FAILED` 알림 한 줄을 적재하고, **그 전이를 조건부로 바꿨다.** 프로덕션 변경은 그 한 지점이고 마이그레이션은 없다.

---

## §0 개념 정리

처음 보는 사람을 위해 이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **원장 줄** | `point_transactions` 테이블의 한 행. 충전(`direction = CHARGE`)과 인출(`WITHDRAW`)이 **같은 표**를 쓰고 방향으로 갈린다 |
| **인출의 상태** | `REQUESTED`(접수됨, 아직 체인에 안 갔거나 결과 모름) → `COMPLETED`(소각 확정) 또는 `FAILED`(죽음) |
| **예약(reservation)** | 인출 접수는 잔액을 **깎지 않는다.** `hardReserved` 에 그 금액을 잠가 두고, 실제 차감은 체인에서 소각이 확정될 때 일어난다. 인출이 실패하면 **잠금만 푼다**(= 예약 해제) |
| **배출기 (drain)** | `withdrawal-send.scheduler.ts`. `REQUESTED` + `txHash` NULL 인 줄을 주기적으로 집어 릴레이어로 보낸다 |
| **복구기 (recovery)** | `withdrawal-recovery.scheduler.ts`. 오래(기본 **30분**) `REQUESTED` 로 남은 줄을 컨트랙트에 직접 물어 판별하고, 안 나갔으면 접는다 |
| **`RESTORE_ON`** | *"체인에 확실히 안 갔다"* 가 보장되는 실패 사유 집합 = `{ REVERTED, INSUFFICIENT_GAS_FUNDS }`. **이때만** 예약을 푼다 |
| **알림 한 줄** | `notifications` 표의 한 행. `{ userId, type, targetId, readAt }` 뿐이고 **문장은 담지 않는다** — 문구는 화면이 `type` 으로 만든다(870 의 결정) |

---

## 1. 왜 이 작업이 필요했나

**인출 실패는 전부 사용자가 자리를 뜬 뒤에 일어난다.**

S15P21A503-609 이후 `POST /point-transactions/withdrawals` 는 **보내지 않는다.** 접수만 하고 `REQUESTED` + `txHash: null` 로 201 을 돌려준다. 실제 전송은 배출기가, 뒤처리는 복구기가 한다. 즉 인출이 `FAILED` 가 되는 순간에 **사용자는 응답을 받을 수 있는 자리에 없다.**

게다가 실패의 결과가 눈에 띄지 않는다. 인출 실패는 **예약 해제**라 잠겨 있던 가용 인출액이 조용히 제자리로 돌아온다. 잔액은 처음과 같아지므로 *"아무 일도 없었던 것"* 처럼 보이고, 실제로 일어난 일(**인출이 죽었고 다시 신청해야 한다**)은 인출 내역을 직접 열어 `FAILED` 를 봐야만 알 수 있다. 화면은 접수 직후 단건 폴링을 하지만, 복구기는 기본 30분 뒤에 도는 것이라 그 폴링은 이미 끝나 있다.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 🔴 이 티켓의 핵심 사실: `FAILED` 전이가 한 곳이다

충전(-872)은 `FAILED` 전이가 네 곳에 흩어져 있어 *"어디에 붙일까"* 가 문제였다. **인출은 다르다.** `direction = WITHDRAW` 인 줄을 `FAILED` 로 바꾸는 문장은 저장소 전체에 **하나뿐**이다 — `WithdrawalsService` 의 `private restore()`.

```
┌─ 배출기 (withdrawal-send.scheduler)
│    drainQueuedWithdrawals()
│      ├── 서명 마감 경과 ──────────────────┐
│      └── sendQueued() → RESTORE_ON ─────┤
│            (REVERTED · 가스 부족)         │
│                                         ├──▶  restore(id, amount, detail)
└─ 복구기 (withdrawal-recovery.scheduler)   │      ├─ 원장 줄 → FAILED
     recoverStrandedWithdrawals()          │      ├─ releaseReservation()   (예약 해제)
       └── 논스 미소비 확인 ────────────────┘      └─ appendNotification()   ◀── 이 티켓
                                                        WITHDRAWAL_FAILED
                                                   ↑ 셋이 한 트랜잭션
```

**그래서 호출자마다 붙이지 않고 `restore()` 안쪽 한 곳에 붙였다.** 계획서 §7 에서 사용자 확인을 받은 ①안이다.

### 2-2. 티켓이 제외하라고 한 둘은 **이 위치가 구조로 막는다**

> 티켓 원문: *"입력 검증 실패나 전송 성패가 불명인 `REQUESTED` 상태는 대상에서 제외한다."*

| 제외 대상 | 왜 코드 분기 없이 빠지는가 |
|---|---|
| **입력 검증 실패** (`VALIDATION_FAILED` · `SIGNATURE_INVALID` · `WITHDRAW_AMOUNT_INVALID` · `WITHDRAW_INSUFFICIENT_BALANCE` · 논스 중복 409) | 전부 `reserveAndInsert` **전에**, 또는 그 트랜잭션이 되감기며 던진다. **원장 줄 자체가 없다.** `restore()` 를 지나가지 않는다 |
| **전송 성패 불명** (`NONCE_CONFLICT` · `CHAIN_UNREACHABLE` · `UNKNOWN`) | `RESTORE_ON` 에 없어 `restore()` 를 **부르지 않는다.** 줄은 `REQUESTED` 로 남아 다음 틱·복구기·인덱서가 판정한다 |

두 번째가 특히 중요하다. 그쪽 줄은 **뒤늦게 `COMPLETED` 가 될 수 있다.** 여기에 알림이 새면 *"성공할 인출에 실패 알림"* 이 간다.

### 2-3. 손댄 파일

| 파일 | 무엇을 |
|---|---|
| [`be/src/modules/point-transactions/withdrawals.service.ts`](../../../be/src/modules/point-transactions/withdrawals.service.ts) | `restore()` 의 전이를 조건부로 + 같은 트랜잭션에 `appendNotification` 한 번. import 1줄 |
| [`be/src/modules/point-transactions/withdrawals.service.spec.ts`](../../../be/src/modules/point-transactions/withdrawals.service.spec.ts) | Prisma 목에 `notification.create` · `pointTransaction.updateMany` 추가 · 적재/미적재 단정 · 가드 스펙 2건 |
| [`be/test/withdrawal.e2e-spec.ts`](../../../be/test/withdrawal.e2e-spec.ts) | 실 DB 로 완료 기준 두 문장 검증 · `beforeEach` 에 알림 정리 |

**만들지 않은 것** — 마이그레이션 없음, `packages/shared` 변경 없음(`WITHDRAWAL_FAILED` 가 870 에 이미 선언돼 있다), 새 파일 없음, 새 의존성 없음.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `withdrawals.service.ts` — 한 지점, 두 가지 변경

```ts
await this.prisma.$transaction(async (tx) => {
  // ① 전이를 조건부로 바꿨다
  const { count } = await tx.pointTransaction.updateMany({
    where: { id, status: REQUESTED },
    data: { status: FAILED, failReason: truncate(detail) },
  });
  if (count === 0) return;

  await releaseReservation(tx, 'WITHDRAW', id);

  // ② 알림 한 줄
  const { userId } = await tx.pointTransaction.findUniqueOrThrow({
    where: { id },
    select: { userId: true },
  });
  await appendNotification(tx, {
    userId,
    type: 'WITHDRAWAL_FAILED',
    targetId: id,
  });
});
```

#### ① 조건부 전이 — 계획서 §8 (구현 중 범위 추가)

원래는 `update({ where: { id } })` 무조건이었다. 계획서 §3-1 에 *"남은 위험"* 으로 적어 두고 넘어가려 했는데, 검토 중 **두 가지가 드러나 이번 티켓에서 함께 고쳤다.**

**ⓐ 그 위험은 다중 인스턴스 전용이 아니었다.** 배출기(3초)와 복구기(60초)는 **서로 다른 두 스케줄러**이고, 각자의 `isRunning` 은 자기 틱끼리의 겹침만 막는다. `REQUESTED` + `txHash` NULL + 마감(10분) 경과 + `updatedAt` 30분 경과를 동시에 만족하는 줄은 **양쪽 후보에 함께 든다.** 정상 운영에선 배출기가 10분 언저리에 접어 30분까지 못 가지만, **30분 넘게 죽어 있다가 재기동하면** 두 스케줄러의 부팅 틱이 같은 줄을 집는다.

**ⓑ 🔴 파일 자신의 주석이 코드와 어긋났고, 그 틈에 기존 구멍이 있었다.**

`drainQueuedWithdrawals` 의 docblock 이 *"그리고 **양쪽 다 조건부 갱신**이라 창이 어긋나도 한쪽만 성공한다"* 고 적어 두었는데, `restore()` 는 조건부가 아니었다. **그 자물쇠는 존재하지 않았다.**

그래서 이 창이 열려 있었다 — 복구기가 `isNonceUsed` 에 `false` 를 받은 뒤 `restore()` 에 닿기 전에 인덱서가 그 줄을 `COMPLETED` 로 확정하면, **`restore()` 가 `COMPLETED` 를 `FAILED` 로 뒤집었다.** 인덱서 쪽은 `updateMany({ status: REQUESTED })` 로 자물쇠를 걸어 뒀지만(`handlers/withdraw.ts`) 반대 방향엔 없었다. `recoverStrandedWithdrawals` 자신이 *"공개 RPC 로드밸런싱 때문에 그 tx 를 못 본 노드에 걸리면 여전히 `false`"* 라고 경고해 둔 바로 그 창이다.

잔액은 깨지지 않았다 — `consumeReservation` 이 `reservedHard` 를 0 으로 만들어 둬 뒤이은 해제가 무효가 된다. **깨지는 것은 상태였다.** 소각은 실제로 났는데 원장은 `FAILED`.

**동작 차이는 이것뿐이다.**

| 줄의 현재 상태 | 전 | 후 |
|---|---|---|
| `REQUESTED` | 접고 해제하고 알린다 | **같다** |
| 이미 `FAILED` | 한 번 더 쓰고, 무효한 해제를 돌리고, 알림을 또 남긴다 | 건너뛴다 |
| `COMPLETED` | **`FAILED` 로 뒤집는다** | 건너뛴다 |

*"예약 해제 경로의 동작 변경"* 이라기보다 **주석이 이미 있다고 주장하던 자물쇠를 실제로 단 것**이다. `charge-recovery.service.ts` 의 `confirmFailure` 가 충전 쪽에서 쓰는 바로 그 방식이고, 870 주석이 후속 적재 티켓에 요구한 *"호출 지점의 실제 상태 전이 가드"* 도 이것으로 충족된다. **그 docblock 문장은 고치지 않았다 — 이 변경으로 비로소 사실이 됐다.**

#### ② 알림 적재

**같은 트랜잭션에 넣은 이유.** 갈라지면 *"예약은 풀렸는데 알림이 없는 줄"* 이나 그 반대가 남는다. `restore()` 가 원래 상태 전이와 예약 해제를 묶어 둔 것과 같은 이유이고, `appendNotification` 이 자기 트랜잭션을 열지 않고 호출자 것을 받는 설계(870)가 이것을 위한 것이다.

**`count === 0` 가드 안쪽이다.** `appendNotification` 은 중복을 막지 않고 부르는 만큼 늘리며 DB 에도 막을 제약이 없다(870 머리말의 경고). ①이 그 가드가 됐다.

**`userId` 를 한 번 더 읽는다.** `updateMany` 는 갱신된 행을 돌려주지 않는다. (①전에는 `update` 가 **원래부터** 달고 있던 `select: { userId: true }` 의 결과를 받기만 하면 됐다.) 바로 위 `releaseReservation` 이 어차피 읽는 그 줄이고 같은 트랜잭션이라 값이 어긋나지 않는다 — 조건부 전이를 얻는 값으로 조회 한 번은 싸다고 봤다.

메서드 docblock 도 *"셋이 한 트랜잭션"* · *"전이는 조건부다"* 로 갱신했다.

### 3-2. `withdrawals.service.spec.ts` — 목이 아니면 "안 불렀다" 를 증명할 수 없다

`makePrisma` 의 목 클라이언트에 둘을 더했다.

- `notification: { create }` — 적재/미적재를 본다
- `pointTransaction.updateMany` — 조건부 전이. **`update`(예약 해제)와 갈라 둬야** *"전이는 안 했는데 해제는 했다"* 를 구분해 볼 수 있다. 바꾼 행 수는 `failedCount` 옵션(기본 1)으로 주입한다

반복되는 단정은 헬퍼로 묶었다.

```ts
function expectWithdrawalFailedNotice(create: jest.Mock, id: bigint): void {
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith({
    data: { userId: USER_ID, type: 'WITHDRAWAL_FAILED', targetId: id },
  });
}
```

| 테스트 | 단정 |
|---|---|
| `REVERTED` · `INSUFFICIENT_GAS_FUNDS` — 예약을 푼다 | **적재** (티켓의 *"체인 거절·가스 부족"*) |
| 마감이 지난 줄은 보내지 않고 예약을 푼다 | **적재** (결정 ①) |
| 논스가 안 쓰였으면 예약을 풀고 `FAILED` 로 확정한다 | **적재** (티켓의 *"미전송 복구"*) |
| 🔴 `NONCE_CONFLICT` · `CHAIN_UNREACHABLE` · `UNKNOWN` — 손대지 않는다 | **미적재** |
| 🔴 멤풀에만 있는 소각은 되돌리지 않는다 | **미적재** |
| 🔴 논스가 이미 쓰였으면 손대지 않는다 | **미적재** |
| 마감 안에 있는 줄을 릴레이어로 보낸다 (성공) | **미적재** |
| 🔴 **이미 접혔거나 확정된 줄은 해제도 알림도 하지 않는다** (신규) | `count: 0` 주입 → 해제·알림 **둘 다 미실행** |
| 🔴 **조회 사이에 확정된 줄은 되돌리지 않는다** (신규) | 복구기 경로에서 같은 것. `executeRaw` 도 안 돈다 |

**미적재 단정이 이 스펙의 핵심이다.** *"안 불렀다"* 는 목이 아니면 증명할 수 없고, 그 경로가 정확히 티켓이 제외하라고 한 *"전송 성패 불명"* 이다. 신규 2건은 §3-1 ①의 가드가 실제로 서는지를 본다.

### 3-3. `withdrawal.e2e-spec.ts` — 실 DB 로 완료 기준 두 문장

🔴 **`beforeEach` 에 알림 정리를 넣어야 했다.**

```ts
await prisma.notification.deleteMany({
  where: { userId: { in: [userId, otherUserId] } },
});
```

이 스펙은 사용자를 `beforeAll` 에 한 번 만들고 모든 테스트가 **공유**한다(`beforeEach` 는 원장 줄과 잔액만 되돌린다). 알림은 사용자에 딸려 있으므로 안 지우면 앞 테스트가 남긴 실패 알림이 **다음 테스트의 개수 단정에 섞인다.** 872 가 손댄 통합 스펙은 사용자를 매번 새로 만들어서 이 문제가 없었다 — 같은 패턴을 그대로 옮겨 쓰면 안 되는 자리였다.

(`cleanUp` 은 그대로 뒀다. 거기서는 사용자를 지우고 `notifications.userId` 가 `onDelete: Cascade` 라 함께 사라진다.)

| 붙인 테스트 | 검증 |
|---|---|
| 논스가 안 쓰인 건은 차감을 되돌리고 `FAILED` 로 확정한다 | 알림 한 줄 · `type` · `targetId` = 원장 id · `readAt` NULL. **틱을 한 번 더 돌려도 한 줄** |
| 🔴 마감이 지난 접수는 보내지 않고 예약을 푼다 | 알림 한 줄 (결정 ①) |
| 🔴 논스가 이미 쓰인 건은 손대지 않는다 | 알림 **0** (`REQUESTED` 로 남은 건) |
| `COMPLETED` 로 넘기고 온체인 좌표를 적는다 | 알림 **0** (성공한 건) |

두 번째 틱을 돌리는 것이 요점이다. 중복을 막는 것은 후보 질의의 `REQUESTED` 조건뿐이고, **그 가드가 실제로 서는지는 두 번째 틱에서만 보인다.**

---

## 4. 검증 결과

전부 실제로 돌렸다. (Node 22.23.2 — 저장소가 `engines` 로 고정한 버전)

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be test -- withdrawals.service.spec` | ✅ **38 passed** |
| 2 | `pnpm --filter be test:e2e -- withdrawal.e2e` | ✅ **31 passed** (`db-test` 5443 컨테이너 사용) |
| 3 | `pnpm test` (백엔드 전체) | ✅ **1152 passed** · 44 skipped · 1 todo (59/64 suites) |
| 4 | `pnpm depcruise` | ✅ no violations (445 modules, 1906 dependencies) |
| 5 | `pnpm lint` | ✅ be · @app/shared · fe 전부 통과 |
| 6 | `pnpm typecheck` | ✅ be · @app/shared · fe · contracts 전부 통과 |

3 번을 돌린 이유는 §3-1 ①이 **돈이 걸린 경로**를 건드렸기 때문이다 — `restore()` 에 기대는 다른 스펙이 없는지 전체로 확인했다.

5·6 은 **MR 직전 각각 한 번씩만** 실행했다. (`restore()` 를 조건부로 바꾸면서 다시 한 번 돌렸고, 그때 prettier 포맷 오류 1건이 나와 고친 뒤 재실행했다.)

### 완료 기준 대조

> *"인출 원장이 `FAILED`로 확정되면 해당 사용자 앞으로 알림 한 줄이 남고, 성공하거나 `REQUESTED`로 남은 건에는 알림이 남지 않는다."*

| 문장 | 어디서 증명됐나 | 상태 |
|---|---|---|
| `FAILED` → 알림 한 줄 | e2e *"논스가 안 쓰인 건…"* · *"마감이 지난 접수…"* | ✅ |
| 성공(`COMPLETED`) → 알림 없음 | e2e *"`COMPLETED` 로 넘기고 온체인 좌표를 적는다"* | ✅ |
| `REQUESTED` 잔류 → 알림 없음 | e2e *"논스가 이미 쓰인 건…"* + 단위 스펙 미적재 4건 | ✅ |

### 실행하지 못한 검증

- **`rpc-withdrawal.integration-spec.ts`** — `CHAIN_E2E_*` 환경변수가 없어 건너뛰었다(러너가 배너로 명시한다). 다만 이 스펙은 컨트랙트·어댑터 경계를 보는 것이라 `notifications` 표를 지나가지 않는다. **이 티켓의 변경과 무관하다.**
- **다중 인스턴스 동시 실행** — 아래 남은 위험 참고. 단일 프로세스에서는 재현되지 않는다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 닫은 것 — §3-1 ①이 처리했다

계획서 §3-1 은 *"전이 가드가 약하다"* 를 **남은 위험으로 넘기려 했다.** 구현 중 검토에서 그것이 다중 인스턴스 전용이 아니고 `COMPLETED` 뒤집기까지 열어 둔다는 것이 드러나 **이번 티켓에서 닫았다.** 계획서 §8 에 그 경위를 적었다.

### 🔴 아직 열려 있는 것 — 전이는 조건부가 됐지만 `restore()` 는 여전히 두 스케줄러가 부른다

가드는 *"두 번 접히지 않는다"* 를 보장한다. **막지 못하는 것은 서로 다른 트랜잭션의 `SELECT → UPDATE` 사이 경합이 아니라, 배출기와 복구기가 같은 줄을 동시에 다루는 상황 자체다.**

구체적으로 남은 것: 복구기가 *"안 나갔다"* 로 판정해 접는 사이 **배출기가 그 줄을 릴레이어로 보내는** 경우. `drainQueuedWithdrawals` 의 docblock 이 원래 걱정한 바로 그것이고, 이제 *"양쪽 다 조건부 갱신"* 이 사실이 됐으므로 **원장 줄은 한쪽만 이긴다.** 다만 이긴 쪽이 `restore()` 여도 **이미 나간 전송 자체는 취소되지 않는다** — 그 뒤는 인덱서가 소각 로그로 닫는다(줄이 `FAILED` 라 `updateMany` 가 0건이 되어 `COMPLETED` 로 못 넘어간다).

이것은 **이 티켓 전부터 있던 설계상의 창**이고, 두 스케줄러의 시간 창이 어긋나야 열린다(30분 이상 다운 뒤 재기동). 잔액은 예약 기반이라 안전하지만 *"체인에는 소각, 원장에는 `FAILED`"* 가 될 수 있다. 완전히 닫으려면 두 스케줄러가 후보를 **서로 배타적으로** 집어야 한다(예: 배출기가 `deadline` 범위를 조건에 넣기). 이 티켓의 요청 범위 밖이라 **보고만 한다.**

### 발견해서 보고만 한 것 (지우지 않았다 — CLAUDE.md §2-3)

- **`withdrawals.service.ts` 의 `toSendError` 는 죽은 코드다.** S15P21A503-609 가 전송을 요청 경로에서 배출기로 옮기면서 호출자가 사라졌는데 메서드는 남았다. (같은 이름이 `betting-events.service.ts` 에도 있지만 그건 살아 있는 별개 메서드다.) 이 티켓이 만든 것이 아니라 손대지 않았다. 알림을 `restore()` 안쪽에 넣은 덕분에 **이 메서드가 되살아나도 알림이 자동으로 따라간다.**

### 이 티켓 밖 — 후속

- **알림 문구는 없다.** 870 이 *"문구는 화면 몫"* 으로 정했다. FE 티켓 -880(알림함) · -881(토스트)이 `WITHDRAWAL_FAILED` 에 맞는 문구·아이콘을 그린다.
- **읽기 API 는 -876 의 몫이다.** 지금은 줄만 쌓이고 사용자가 볼 경로가 없다.
- **남은 적재 경로** — -874(이벤트 취소) · -893(NFT 생성 실패).
