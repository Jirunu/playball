# [S15P21A503-892] 인출 실패 알림 적재 경로 연결 — 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-892](https://ssafy.atlassian.net/browse/S15P21A503-892) |
| 제목 | [BE] 인출 실패 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-892-withdrawal-failed-notification` (from `develop`) |
| 담당 | 이정태 |
| 선행 티켓 | [S15P21A503-870](https://ssafy.atlassian.net/browse/S15P21A503-870) — 알림 표·적재 함수 (완료) · [S15P21A503-872](https://ssafy.atlassian.net/browse/S15P21A503-872) — 충전 실패 적재 (완료, `develop` 머지됨) |

**티켓 원문**

> 접수된 인출이 체인 거절·가스 부족·미전송 복구로 `FAILED` 전이되는 지점에서 해당 사용자에게 알림을 적재한다. 입력 검증 실패나 전송 성패가 불명인 `REQUESTED` 상태는 대상에서 제외한다.
>
> **완료 기준**: 인출 원장이 `FAILED`로 확정되면 해당 사용자 앞으로 알림 한 줄이 남고, 성공하거나 `REQUESTED`로 남은 건에는 알림이 남지 않는다.

---

## 1. 왜 이 작업이 필요한가

**인출 실패는 전부 사용자가 자리를 뜬 뒤에 일어난다.**

609 이후 `createWithdrawal` 은 **보내지 않는다.** 접수만 하고 `REQUESTED` + `txHash: null` 로 201 을 돌려준다([`withdrawals.service.ts:297`](../../../be/src/modules/point-transactions/withdrawals.service.ts)). 실제 전송은 배출 스케줄러가, 그 뒤처리는 복구 스케줄러가 한다. 즉 **인출이 `FAILED` 가 되는 순간에 사용자는 응답을 받을 수 있는 자리에 없다.** 충전(-872)의 A·B 와 같은 상황이고, 여기서는 그런 지점이 **전부**다.

그리고 실패의 결과가 사용자 눈에 띄지 않는다. 인출 실패는 **예약 해제**다 — 잠겨 있던 가용 인출액이 조용히 제자리로 돌아온다. 잔액은 처음과 같아지므로 *"아무 일도 없었던 것"* 처럼 보이고, 실제로 일어난 일(**인출이 죽었고 다시 신청해야 한다**)은 인출 내역을 직접 열어 `FAILED` 를 봐야만 알 수 있다. 화면은 접수 직후 단건 폴링을 하지만([`my-withdrawals.controller.ts`](../../../be/src/modules/point-transactions/my-withdrawals.controller.ts)의 `@Get(':id')`), 복구 루틴은 기본 **30분** 뒤에 도는 것이라 그 폴링은 이미 끝나 있다.

870 이 `notifications` 표와 `appendNotification()` 을 만들고 `WITHDRAWAL_FAILED` 까지 **선언해 뒀다**([`packages/shared/src/notifications.ts:18`](../../../packages/shared/src/notifications.ts)). 871 이 베팅, 872 가 충전을 붙였고 이 티켓이 인출을 붙인다. **새 판정 로직을 만들지 않는다** — 이미 존재하는 `FAILED` 전이 옆에 한 줄을 붙이는 것이 전부다.

## 2. 현재 상태

### 있는 것

| 위치 | 무엇 |
|---|---|
| [`be/src/notifications/notification-log.ts`](../../../be/src/notifications/notification-log.ts) | `appendNotification(tx, { userId, type, targetId })` — 호출자의 트랜잭션을 그대로 쓴다. 머리말이 인출(`-892`)을 호출자로 **미리 적어 두었다** |
| [`packages/shared/src/notifications.ts`](../../../packages/shared/src/notifications.ts) | `WITHDRAWAL_FAILED` 가 **이미 선언돼 있고** `targetId` = `point_transactions.id` 로 문서화돼 있다 |
| `be/.dependency-cruiser.cjs` | `notifications-must-stay-leaf` 는 `notifications/` → `modules/` 방향만 막는다. `modules/point-transactions/` → `notifications/` 는 허용된다 — 872 가 같은 디렉터리에서 이미 통과시켰다 |

### 없는 것

- **인출 경로의 호출자.** `withdrawals.service.ts` 어디에도 `appendNotification` 이 없다.

### 🔴 인출이 `FAILED` 가 되는 곳은 **한 군데다**

`direction = WITHDRAW` 인 줄을 `FAILED` 로 바꾸는 문장은 저장소 전체에 하나뿐이다 — [`withdrawals.service.ts:845`](../../../be/src/modules/point-transactions/withdrawals.service.ts)의 `private restore()` 안이다. (인덱서 `handlers/withdraw.ts` 는 `COMPLETED` 만 만든다.)

충전(-872)이 네 지점에 흩어져 있던 것과 다르다. **이 티켓은 지점을 고르는 문제가 아니라 `restore()` 하나에 붙이는 문제다.** 나뉘는 것은 *"누가 `restore()` 를 부르는가"* 뿐이다.

| # | 호출자 | 사유 | 티켓이 명시했나 | 사용자가 즉시 아는가 |
|---|---|---|---|---|
| **A** | [`sendQueued`](../../../be/src/modules/point-transactions/withdrawals.service.ts) (`:518`) — 배출 스케줄러 | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` (`RESTORE_ON`) | ⭕ *"체인 거절·가스 부족"* | ❌ 백그라운드 |
| **B** | [`recoverStrandedWithdrawals`](../../../be/src/modules/point-transactions/withdrawals.service.ts) (`:622`) — 복구 스케줄러 | 논스 미소비 확인 → `'전송되지 않아 인출을 취소했습니다.'` | ⭕ *"미전송 복구"* | ❌ 백그라운드 (기본 30분 뒤) |
| **C** | [`drainQueuedWithdrawals`](../../../be/src/modules/point-transactions/withdrawals.service.ts) (`:466`) — 배출 스케줄러 | 서명 마감 경과 → `'서명 마감이 지나 전송하지 못했습니다. 다시 요청해 주세요.'` | ❌ **티켓 설명에 없다** | ❌ 백그라운드 |
| **D** | `toSendError` (`:795`) | `RESTORE_ON` 을 요청 응답으로 옮기며 해제 | — | — **죽은 코드다 (§6)** |

**A·B 는 논쟁의 여지가 없다.** 티켓이 이름으로 지목했다.
**C 는 갈린다.** → §7 열린 질문.

`userId` 는 이미 손에 있다. `restore()` 의 `update` 가 **지금도 `select: { userId: true }` 를 달고 있는데 그 결과를 쓰지 않는다**([`:848`](../../../be/src/modules/point-transactions/withdrawals.service.ts)). 반환값을 받기만 하면 되고 **조회를 늘리지 않는다.**

### 대상에서 빠지는 것 — 티켓이 명시한 두 가지

| 제외 대상 | 왜 자동으로 빠지는가 |
|---|---|
| **입력 검증 실패** (`VALIDATION_FAILED` · `SIGNATURE_INVALID` · `WITHDRAW_AMOUNT_INVALID` · `WITHDRAW_INSUFFICIENT_BALANCE` · 논스 중복 409) | 전부 `reserveAndInsert` **전에**, 또는 그 트랜잭션이 되감기며 던진다. **원장 줄 자체가 없다.** `restore()` 를 지나가지 않는다 |
| **전송 성패 불명** (`NONCE_CONFLICT` · `CHAIN_UNREACHABLE` · `UNKNOWN`) | `RESTORE_ON` 에 없어 `restore()` 를 부르지 않는다. 줄은 `REQUESTED` 로 남는다 |

**`restore()` 안쪽에 붙이면 이 두 제외가 코드가 아니라 구조로 지켜진다.**

## 3. 무엇을 할 것인가

> §7 의 결정에 따라 붙이는 **위치가 달라진다.** 아래는 추천안(①: `restore()` 안쪽 — A·B·C 전부)을 기준으로 쓴다.

### 3-1. 프로덕션 코드 — 한 파일, 한 지점

**[`be/src/modules/point-transactions/withdrawals.service.ts`](../../../be/src/modules/point-transactions/withdrawals.service.ts)** — `restore()` 의 `$transaction` 안, `releaseReservation` 뒤

```ts
const { userId } = await tx.pointTransaction.update({
  where: { id },
  data: { status: FAILED, failReason: truncate(detail) },
  select: { userId: true },      // ← 이미 있다. 쓰지 않고 있었을 뿐이다
});

await releaseReservation(tx, 'WITHDRAW', id);

await appendNotification(tx, {
  userId,
  type: 'WITHDRAWAL_FAILED',
  targetId: id,
});
```

**`releaseReservation` 과 같은 트랜잭션이다.** 갈라지면 *"예약은 풀렸는데 알림이 없는"* 줄이 남는다 — `restore()` 머리말이 예약 해제와 상태 전이를 묶은 것과 같은 이유다.

870 주석이 후속 티켓에 요구한 *"호출 지점의 실제 상태 전이 가드로 중복을 막아라"* 는 **후보 질의가 `status: REQUESTED` 만 집는다**는 사실로 충족된다. 배출·복구 둘 다 `where: { status: REQUESTED, txHash: null }` 이라 `FAILED` 가 된 줄은 다음 틱의 후보가 아니다.

> ⚠️ **가드가 872 의 A 와 같은 등급이다.** 이 `update` 는 `where: { id }` 무조건이라 복구 서비스의 `updateMany` + `count` 보다 약하다. 그래서 **두 스케줄러가 같은 줄을 동시에 집으면** 줄이 둘 남을 수 있다 — 배출기(마감 경과)와 복구기(30분 경과)의 후보 조건이 `REQUESTED` + `txHash NULL` 로 같고, 시간 창이 어긋난 줄(마감은 지났는데 30분도 지난 줄)은 **양쪽 후보에 동시에 든다.** 각 스케줄러의 `isRunning` 은 자기 자신의 틱 겹침만 막는다.
>
> 🔴 **이것은 이 티켓이 만든 위험이 아니다.** 같은 자리의 `releaseReservation` 이 이미 같은 조건에서 두 번 돈다(멱등이라 잔액은 안전하다). **알림은 그 기존 경합을 그대로 물려받되, 멱등이 아니라서 줄이 는다.** 가드를 `updateMany` 로 바꾸는 것은 예약 해제 경로의 변경이라 이 티켓 범위 밖이고, 결과 문서에 **남은 위험**으로 적는다.

### 3-2. 단위 스펙 — 목에 `notification.create` 를 세우고 호출/미호출을 확인한다

[`withdrawals.service.spec.ts`](../../../be/src/modules/point-transactions/withdrawals.service.spec.ts) 의 `makePrisma` 에 `notification: { create }` 를 추가하고 반환한다. 기존 `ptUpdate` 가 **이미 `{ userId: USER_ID }` 를 돌려주고 있어** 픽스처 변경은 이 한 줄뿐이다.

| 붙일 자리 | 확인할 것 |
|---|---|
| `drainQueuedWithdrawals` (`:695` `it.each`) | `REVERTED` · `INSUFFICIENT_GAS_FUNDS` 에 `WITHDRAWAL_FAILED` 인자 확인 (**A**) |
| `drainQueuedWithdrawals` (`:722` `it.each`) | 🔴 `NONCE_CONFLICT` · `CHAIN_UNREACHABLE` · `UNKNOWN` 에 **부르지 않는다** |
| `drainQueuedWithdrawals` (`:653`) | 마감 경과에 호출 (**C** — §7 ②안이면 여기는 **미호출** 단정으로 뒤집힌다) |
| `drainQueuedWithdrawals` (`:629`) | 정상 전송에 **부르지 않는다** |
| `recoverStrandedWithdrawals` (`:914`) | 논스 미소비 확인에 호출 (**B**) |
| `recoverStrandedWithdrawals` (`:932`·`:964`·`:980`) | 🔴 멤풀 잔류 · 논스 소비됨 · 조회 실패에 **부르지 않는다** |

**미호출 단정이 이 스펙들의 핵심이다.** *"안 불렀다"* 는 목이 아니면 증명할 수 없고, 티켓이 명시적으로 제외한 *"전송 성패 불명"* 이 정확히 그 경로다. **여기에 알림이 새면 나중에 `COMPLETED` 로 갈 인출에 실패 알림이 간다.**

### 3-3. e2e — 실 DB 로 "한 줄이 남는다 / 성공엔 없다"

[`be/test/withdrawal.e2e-spec.ts`](../../../be/test/withdrawal.e2e-spec.ts) 에만 붙인다. 기존 `describe` 안에 넣고 새 픽스처를 만들지 않는다.

| 붙일 자리 | 추가할 것 |
|---|---|
| `:752` 논스가 안 쓰인 건은 … `FAILED` 로 확정한다 | 알림 한 줄(`WITHDRAWAL_FAILED` · `targetId` = 원장 id · `readAt` NULL)이 남는다. **틱을 한 번 더 돌려도 한 줄이다** (**B**) |
| `:412` 마감이 지난 접수는 보내지 않고 예약을 푼다 | 알림 한 줄이 남는다 (**C** — ②안이면 `0` 단정으로 뒤집힌다) |
| `:764`·`:778` 논스가 쓰인 / `txHash` 있는 줄 | 🔴 알림이 **없다** — `REQUESTED` 로 남은 건 |
| `:616` `COMPLETED` 로 넘기고 온체인 좌표를 적는다 | 🔴 **성공한 인출에는 알림이 없다** — 완료 기준 후반부 |

**완료 기준의 두 문장이 정확히 여기서 증명된다.**

> `be/test/rpc-withdrawal.integration-spec.ts` 는 컨트랙트와 어댑터를 보는 스펙이고 `notifications` 표를 지나가지 않는다. 손대지 않는다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 배출·복구 경로 적재/미적재 | `pnpm --filter be test -- withdrawals.service.spec` |
| 2 | 🔴 실 DB · 실패에 한 줄 · 두 틱에도 한 줄 · 성공엔 0 | `pnpm --filter be test:e2e -- withdrawal.e2e` |
| 3 | 모듈 경계 | `pnpm depcruise` — `notifications-must-stay-leaf` · `no-cross-module-import` 위반 없음 |
| 4 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

⚠️ 2번은 `db-test`(5443 포트) 컨테이너가 떠 있어야 한다. 못 돌리면 **결과 문서에 "실행하지 못함"으로 명시**한다.

## 5. 하지 않을 것

- **`notifications` 스키마를 바꾸지 않는다.** 마이그레이션 없음.
- **`packages/shared` 를 바꾸지 않는다.** `WITHDRAWAL_FAILED` 가 이미 선언돼 있다.
- **알림 문구를 만들지 않는다.** 870 이 *"문구는 화면 몫"* 으로 정했고 FE 티켓(-880·-881)의 몫이다.
- **읽기 API 를 만들지 않는다.** -876 의 몫이다.
- **NFT 생성(-893) · 이벤트 취소(-874) 를 붙이지 않는다.** 별도 티켓이다.
- **`restore()` 의 `update` 를 조건부(`updateMany` + `count`)로 바꾸지 않는다.** §3-1 경고 참고 — 예약 해제 경로의 변경이고 이 티켓의 요청이 아니다. 보고만 한다.
- **죽은 `toSendError` 를 지우지 않는다.** §6 — 보고만 한다 (CLAUDE.md §2-3).
- **실패 판정표(`RESTORE_ON`) · 예약 해제 · 스케줄러 주기를 손대지 않는다.** 한 줄을 옆에 붙일 뿐이다.
- 주변 코드·주석·포맷을 개선하지 않는다.

## 6. 발견해서 보고만 하는 것

- **[`withdrawals.service.ts:778`](../../../be/src/modules/point-transactions/withdrawals.service.ts) `toSendError` 는 죽은 코드다.** 609 가 전송을 워커로 옮기면서 호출자가 사라졌는데 메서드는 남았다(같은 이름이 `betting-events.service.ts` 에도 있지만 그건 별개다). 지우지 않는다 — 이 티켓이 만든 것이 아니고 요청 범위 밖이다. `restore()` 안쪽에 붙이는 ①안은 이 메서드가 되살아나도 자동으로 알림이 따라간다.
- `restore()` 의 `update({ where: { id } })` 는 조건부 전이가 아니다. 배출기·복구기의 후보 조건이 겹치는 창이 있어 이론상 두 번 돌 수 있다. 같은 자리의 `releaseReservation` 이 이미 그 약한 가드에 의존한다(멱등이라 잔액은 안전). 다중 인스턴스 운영을 시작하면 별도 티켓이 필요하다.

## 7. 결정된 사항 (2026-09-22 사용자 확인)

### 결정 — **①안 채택 (`restore()` 안쪽 · A·B·C 전부).** 서명 마감 경과(C)에도 알림을 남길까요?

티켓 설명은 대상을 *"체인 거절·가스 부족·미전송 복구"* 셋으로 적었고 **마감 경과는 그 목록에 없습니다.** 반면 완료 기준 문장은 *"인출 원장이 `FAILED` 로 확정되면"* 이라 **넷 전부**를 가리킵니다. 872 에서 완료 기준과 설명이 갈렸을 때 설명을 따랐던 전례가 있어 조용히 고르지 않고 여쭙습니다.

| 안 | 붙이는 곳 | 알림이 가는 실패 |
|---|---|---|
| **① `restore()` 안쪽 (추천)** | 한 지점 | A·B·C 전부 |
| ② 호출자 두 곳 (`sendQueued` · `recoverStranded…`) | 두 지점 | A·B 만. 마감 경과는 조용히 죽는다 |

**①을 추천하는 이유**

1. **마감 경과도 사용자가 알 수 없는 백그라운드 실패입니다.** 접수 때 받은 것은 `REQUESTED` 뿐이고, 그 뒤 배출기가 못 보내고 접는 것을 알 방법이 없습니다. A·B 와 성질이 같습니다.
2. **그 사유가 유일하게 "사용자가 할 일"을 담고 있습니다** — `'서명 마감이 지나 전송하지 못했습니다. **다시 요청해 주세요.**'` 알림의 가치가 가장 큰 건입니다.
3. **완료 기준을 글자 그대로 만족합니다.** ②를 고르면 *"`FAILED` 인데 알림이 없는 인출"* 이 남아, -876 읽기 API 와 FE 알림함이 그 예외를 따로 알아야 합니다.
4. **`FAILED` 전이가 구조적으로 한 곳이라 새는 경로가 생기지 않습니다.** ②는 나중에 `restore()` 호출자가 하나 늘면 알림이 조용히 빠집니다.

②를 고르시면 §3-1 의 삽입 위치가 호출자 두 곳으로 갈라지고, §3-2 의 `:653`(마감 경과)과 §3-3 의 `:412` 단정이 **미적재**로 뒤집힙니다. 프로덕션 변경 줄 수는 늘지만 구조는 872 와 같아집니다.

---

> ✅ 추천안(①)대로 확정됐다. **마이그레이션 없음 · `packages/shared` 변경 없음** — 이 티켓의
> 프로덕션 변경은 `withdrawals.service.ts` 의 `restore()` 한 지점뿐이고, 서명 마감 경과(C)에도
> 알림이 남는다. §3-2 · §3-3 의 뒤집기 단서(②안)는 적용하지 않는다.

## 8. 범위 추가 (2026-09-22 구현 중 사용자 확인)

### 🔴 `restore()` 의 전이를 **조건부로** 바꾼다

§3-1 의 경고를 사용자와 다시 검토하다 **두 가지가 드러났다.**

**① 그 위험은 다중 인스턴스 전용이 아니다.** 배출기(3초 주기)와 복구기(60초 주기)는 **서로 다른 두 스케줄러**이고, 각자의 `isRunning` 은 자기 틱끼리의 겹침만 막는다. 한 줄이 `REQUESTED` + `txHash` NULL + 마감(10분) 경과 + `updatedAt` 30분 경과를 **동시에** 만족하면 양쪽 후보에 함께 든다. 정상 운영에선 배출기가 10분 언저리에 만료 처리해 30분까지 못 가지만, **30분 넘게 죽어 있다가 재기동하면** 두 스케줄러의 부팅 틱이 같은 줄을 집는다.

**② 더 중요한 것 — 파일 자신의 주석이 코드와 어긋나고, 그 틈에 기존 구멍이 있다.**

`drainQueuedWithdrawals` 의 docblock(`:424`)이 *"그리고 **양쪽 다 조건부 갱신**이라 창이 어긋나도 한쪽만 성공한다"* 고 적어 두었는데, **`restore()` 는 조건부가 아니다**(`update({ where: { id } })`). 그 자물쇠는 존재하지 않는다.

그래서 이 창이 열려 있다 — 복구기가 `isNonceUsed` 에 `false` 를 받은 뒤 `restore()` 에 닿기 전에 인덱서가 그 줄을 `COMPLETED` 로 확정하면, **`restore()` 가 `COMPLETED` 를 `FAILED` 로 뒤집는다.** 인덱서 쪽은 `updateMany({ status: REQUESTED })` 로 자물쇠를 걸어 뒀지만(`handlers/withdraw.ts:86`) 반대 방향엔 없다. `withdrawals.service.ts:605` 가 *"공개 RPC 로드밸런싱 때문에 그 tx 를 못 본 노드에 걸리면 여전히 `false`"* 라고 경고한 바로 그 창이다. 잔액은 안 깨진다(`consumeReservation` 이 `reservedHard` 를 0 으로 만들어 둬 해제가 무효가 된다) — **깨지는 것은 상태다.** 소각은 실제로 났는데 원장은 `FAILED` 가 된다.

**바꾸는 것**

```ts
const { count } = await tx.pointTransaction.updateMany({
  where: { id, status: REQUESTED },
  data: { status: FAILED, failReason: truncate(detail) },
});
if (count === 0) return;
```

`updateMany` 는 갱신된 행을 돌려주지 않으므로 `userId` 는 `releaseReservation` 이 어차피 읽는 그 줄에서 따로 읽는다(같은 트랜잭션·같은 행).

**동작 차이는 이것뿐이다**

| 줄의 현재 상태 | 지금 | 가드 후 |
|---|---|---|
| `REQUESTED` | 접고 해제하고 알린다 | **같다** |
| 이미 `FAILED` | 한 번 더 쓰고, 무효한 해제를 돌리고, 알림을 또 남긴다 | 건너뛴다 |
| `COMPLETED` | **`FAILED` 로 뒤집는다** | 건너뛴다 |

*"예약 해제 경로의 동작 변경"* 이라기보다 **`:424` 주석이 이미 있다고 주장하는 자물쇠를 실제로 다는 것**이다. `charge-recovery.service.ts` 의 `confirmFailure` 가 충전 쪽에서 쓰는 바로 그 방식이고, 870 주석이 후속 적재 티켓에 요구한 *"호출 지점의 실제 상태 전이 가드"* 도 이것으로 충족된다.

**함께 할 것**

- 단위 스펙에 두 건 추가 — 이미 `FAILED` 인 줄 · `COMPLETED` 인 줄에 **아무것도 하지 않는다**(해제도 알림도 없다)
- `:424` 주석은 **고치지 않는다.** 이 변경으로 그 문장이 비로소 사실이 된다
