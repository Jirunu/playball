# [S15P21A503-872] 충전 실패 알림 적재 경로 연결 — 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-872](https://ssafy.atlassian.net/browse/S15P21A503-872) |
| 제목 | [BE] 충전 실패 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-872-charge-failed-notification` (from `develop`) |
| 담당 | 이정태 |
| 선행 티켓 | [S15P21A503-870](https://ssafy.atlassian.net/browse/S15P21A503-870) — 알림 표·적재 함수 (완료) · [S15P21A503-871](https://ssafy.atlassian.net/browse/S15P21A503-871) — 베팅 거절 적재 (완료, `develop` 머지됨) |

**티켓 원문**

> 충전 원장이 `FAILED`(`direction = CHARGE`)로 전이되는 지점에서 알림을 적재한다. 결제는 끝났는데 민팅이 실패해 포인트가 들어오지 않은 경우가 대상이라 사용자가 가장 먼저 알아야 하는 건이다.
>
> **완료 기준**: 충전이 FAILED 로 떨어지면 해당 사용자 앞으로 알림 한 줄이 남고, `COMPLETED` 로 끝난 건에는 남지 않는다.

---

## 1. 왜 이 작업이 필요한가

충전 실패는 **사용자가 알 길이 없는 유일한 실패**다. 베팅 거절(-871)은 목록에서 베팅이 사라진 것으로라도 눈에 띄지만, 충전은 **결제까지 끝난 뒤 백그라운드 워커가 뒤늦게 접는다.** 사용자는 결제창에서 "결제 완료"를 보고 나갔는데, 몇 분 뒤 체인이 민팅을 거절해 포인트가 영영 들어오지 않는다. 화면을 다시 열어 충전 내역을 직접 뒤지지 않으면 **그 사실 자체를 모른다.**

게다가 이 실패들은 `failReason` 이 `REFUND_REQUIRED:` 로 시작한다 — **돈은 나갔는데 포인트가 없는 상태**이고, 환불은 사람이 처리한다(정책 §5-2). 사용자가 먼저 알아채 문의해야 그 절차가 시작된다.

870이 `notifications` 표와 `appendNotification()` 을 만들고 `CHARGE_FAILED` 종류까지 **선언해 뒀다.** 871이 베팅 경로를 붙였고, 이 티켓은 충전 경로를 붙인다. **새 판정 로직을 만들지 않는다** — 이미 존재하는 `FAILED` 전이 옆에 한 줄을 붙이는 것이 전부다.

## 2. 현재 상태

### 있는 것

| 위치 | 무엇 |
|---|---|
| `be/src/notifications/notification-log.ts` | `appendNotification(tx, { userId, type, targetId })` — 호출자의 트랜잭션을 그대로 쓴다 |
| `packages/shared/src/notifications.ts` | `CHARGE_FAILED` 가 **이미 선언돼 있고** `targetId` = `point_transactions.id` 로 문서화돼 있다 |
| `be/.dependency-cruiser.cjs` | `notifications-must-stay-leaf` 는 `notifications/` → `modules/` 방향만 막는다. **`modules/point-transactions/` → `notifications/` 는 허용된다** — `notification-log.ts` 머리말이 *"`charge-mint.worker.ts` 가 부를 수 있도록"* 을 그 위치의 이유로 명시한다 |
| `be/src/modules/point-transactions/*` | 네 곳이 충전 줄을 `FAILED` 로 만든다 (아래) |

### 없는 것

- **충전 경로의 호출자.** 네 지점 어디에도 `appendNotification` 이 없다.

### 충전이 `FAILED` 가 되는 네 지점 — 전부 찾았다

`grep`으로 `status: FAILED` 를 훑은 결과 `direction = CHARGE` 인 곳은 정확히 넷이다.
(`withdrawals.service.ts:845` 는 `direction = WITHDRAW` 라 -892 의 것이고, `nft-*.ts` 는 -893 의 것이다.)

| # | 파일 · 함수 | 전이 | 언제 | 사용자가 즉시 아는가 | 멱등 가드 |
|---|---|---|---|---|---|
| **A** | [`charge-mint.worker.ts:410`](../../../be/src/modules/point-transactions/charge-mint.worker.ts) `recordSendFailure` | `PAID` → `FAILED` | 체인이 민팅 요청을 확실히 거절 (`FAIL_LEDGER_ON`) | ❌ **모른다** (백그라운드) | 후보 질의가 `status: PAID` 만 집는다 → `FAILED` 가 된 줄은 다음 틱 후보가 아니다 |
| **B** | [`charge-recovery.service.ts:352`](../../../be/src/modules/point-transactions/charge-recovery.service.ts) `confirmFailure` | `PAID` → `FAILED` | 영수증이 실패거나 지갑·금액이 어긋남 | ❌ **모른다** (백그라운드) | `updateMany({ where: { status: PAID } })` 의 `count === 0` 이면 `return` |
| **C** | [`point-transactions.service.ts:298`](../../../be/src/modules/point-transactions/point-transactions.service.ts) `grantOnPaid` | `PAID` → `FAILED` | 선지급 한도 초과 (`REFUND_REQUIRED:`) | ⭕ 201 응답 본문에 `FAILED` 가 담겨 나간다 | 요청 1건 = 트랜잭션 1회. 재요청은 `paymentId` 유니크로 409 |
| **D** | [`point-transactions.service.ts:260`](../../../be/src/modules/point-transactions/point-transactions.service.ts) `createCharge` 거절 분기 | **전이 아님** — 줄을 처음부터 `FAILED` 로 넣는다 | PG 가 결제를 거절 | ⭕ 201 응답 본문에 `FAILED` 가 담겨 나간다 | 위와 같다 |

**A·B 는 논쟁의 여지가 없다.** 티켓이 말한 *"결제는 끝났는데 민팅이 실패해 포인트가 들어오지 않은 경우"* 가 정확히 이 둘이고, 사용자가 알 방법이 없는 것도 이 둘뿐이다.

**C·D 는 갈린다.** → §7 열린 질문.

`userId` 는 네 곳 모두 이미 손에 있다 — A는 `update(...).select({ userId: true })` 의 `row.userId`, B는 `confirmFailure(row)` 의 `row.userId`, C·D는 `user.userId`(문자열 → `BigInt()` 필요). **조회를 늘리지 않는다.**

## 3. 무엇을 할 것인가

> §7 에서 **A·B 만**으로 확정됐다. C·D 는 범위 밖이다.

### 3-1. 프로덕션 코드 — 두 파일, 각 5줄 + 주석

**`be/src/modules/point-transactions/charge-mint.worker.ts`** — `recordSendFailure` 의 `$transaction` 안, `clawbackSoft` 뒤

```ts
await appendNotification(tx, {
  userId: row.userId,
  type: 'CHARGE_FAILED',
  targetId: id,
});
```

**`be/src/modules/point-transactions/charge-recovery.service.ts`** — `confirmFailure` 의 `if (count === 0) return;` 아래, `clawbackSoft` 뒤

```ts
await appendNotification(tx, {
  userId: row.userId,
  type: 'CHARGE_FAILED',
  targetId: row.id,
});
```

두 곳 모두 **`clawbackSoft` 와 같은 트랜잭션·같은 가드 안**이다. 870 주석이 후속 티켓에 요구한 *"호출 지점의 실제 상태 전이 가드로 중복을 막아라"* 가 그대로 충족된다 — 각 지점에 **어느 가드가 중복을 막는가**를 주석으로 남긴다(871과 같은 방식).

> ⚠️ **A의 가드는 B보다 약하다.** B는 `updateMany` + `count` 로 DB 가 판정하지만, A의 `update` 는 `where: { id }` 무조건이라 **"후보 질의가 `PAID` 만 집는다"** 는 사실에만 기댄다. 한 프로세스 안에서는 스케줄러의 `isRunning` 가드가 틱 겹침을 막지만, **다중 인스턴스에서는 같은 줄을 두 틱이 함께 집을 수 있다.** 이것은 이 티켓이 만든 위험이 아니다 — 같은 자리의 `clawbackSoft` 가 이미 같은 조건에서 이중 회수된다. **알림은 그 기존 위험을 그대로 물려받을 뿐 새로 만들지 않는다.** 가드를 `updateMany` 로 바꾸는 것은 잔액 정합성 변경이라 이 티켓 범위 밖이고, 결과 문서에 **남은 위험**으로 적는다.

### 3-2. 단위 스펙 — 목에 `notification.create` 를 세우고 호출/미호출을 확인한다

| 파일 | 추가할 것 |
|---|---|
| `charge-mint.worker.spec.ts` | 목 `prisma` 에 `notification: { create }` 추가 → ① 확실한 실패(`FAILED` 확정)에 `CHARGE_FAILED` 인자 확인 ② **결과 불명(`PAID` 잔류)에는 부르지 않는다** ③ 정상 전송에도 부르지 않는다 |
| `charge-recovery.service.spec.ts` | 목 `prisma` 에 `notification: { create }` 추가 → ① 확정 실패에 호출 ② **`updateMany` 가 `count: 0` 이면 부르지 않는다** ③ `markReason` 경로(상태 불변)에는 부르지 않는다 |

**②가 이 스펙들의 핵심이다.** *"안 불렀다"* 는 목이 아니면 증명할 수 없다. 특히 `charge-mint` 의 *"결과 불명"* 경로는 `PAID` 로 남는 정상 동작인데 여기에 알림이 새면 **성공할 충전에 실패 알림이 간다.**

### 3-3. 통합 스펙 — 실 DB 로 "한 줄이 남는다 / COMPLETED 엔 없다"

| 파일 | 추가할 것 | 붙일 자리 |
|---|---|---|
| `be/test/charge-mint.integration-spec.ts` | *"확실한 실패에 알림 한 줄이 남는다"* · *"결과 불명에는 알림이 없다"* | 기존 `describe('전송 실패')` (`:395`) |
| `be/test/charge-recovery.integration-spec.ts` | *"확정 실패에 알림 한 줄이 남는다"* · **두 틱을 돌려도 한 줄이다** | 기존 `describe('확정 실패 — 의존 베팅의 예약을 푼다')` (`:314`) |
| `be/test/point-charge.e2e-spec.ts` | 🔴 **`COMPLETED` 로 끝난 건에는 알림이 없다** — 완료 기준 후반부 | 기존 `it('충전 줄에 민팅이 연결되고, 확정 판정을 통과할 때 Soft 가 Hard 로 바뀐다')` (`:435`) |

**완료 기준의 두 문장이 정확히 여기서 증명된다.** 기존 `describe` 안에 붙여 새 픽스처를 만들지 않는다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 민팅 워커 경로 적재 | `pnpm --filter be test -- charge-mint.worker.spec` — 확정 실패에 호출, 결과 불명·정상에 미호출 |
| 2 | 복구 서비스 경로 적재 | `pnpm --filter be test -- charge-recovery.service.spec` — 확정 실패에 호출, `count:0`·`markReason` 에 미호출 |
| 3 | 실 DB · 민팅 실패 | `pnpm --filter be test:e2e -- charge-mint.integration` |
| 4 | 실 DB · 복구 실패 · 중복 없음 | `pnpm --filter be test:e2e -- charge-recovery.integration` — 두 틱 뒤에도 `notification.count() === 1` |
| 5 | 🔴 실 DB · **성공 건엔 없다** | `pnpm --filter be test:e2e -- point-charge` — `COMPLETED` 확정 후 `notification.count() === 0` |
| 6 | 모듈 경계 | `pnpm depcruise` — `notifications-must-stay-leaf` · `no-cross-module-import` 위반 없음 |
| 7 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

⚠️ 3·4·5 는 `db-test`(5443 포트) 컨테이너가 떠 있어야 한다. 못 돌리면 **결과 문서에 "실행하지 못함"으로 명시**한다.

## 5. 하지 않을 것

- **`notifications` 스키마를 바꾸지 않는다.** 마이그레이션 없음 — `targetId` 가 `point_transactions.id` 를 가리키고 `failReason` 은 그 표에 이미 있다 (871의 결정 1과 같은 판단).
- **`packages/shared` 를 바꾸지 않는다.** `CHARGE_FAILED` 가 이미 선언돼 있다.
- **알림 문구를 만들지 않는다.** 870이 *"문구는 화면 몫"* 으로 정했고 FE 티켓(-880·-881)의 몫이다.
- **읽기 API 를 만들지 않는다.** -876 의 몫이다.
- **인출(-892) · NFT 생성(-893) · 이벤트 취소(-874) 를 붙이지 않는다.** 별도 티켓이다.
- **`charge-mint.worker.ts` 의 `update` 를 `updateMany` 로 바꾸지 않는다.** §3-1 경고 참고 — 잔액 정합성 변경이고 이 티켓의 요청이 아니다. 보고만 한다.
- **실패 판정 로직 · Soft 회수 · 환불 절차를 손대지 않는다.** 한 줄을 옆에 붙일 뿐이다.
- 주변 코드·주석·포맷을 개선하지 않는다.

## 6. 발견해서 보고만 하는 것

- `charge-mint.worker.ts:446` 의 `update({ where: { id } })` 는 조건부 전이가 아니다. 같은 자리의 `clawbackSoft` 가 이미 그 약한 가드에 의존하므로 **기존 위험이고 이 티켓이 만든 것이 아니다.** 다중 인스턴스 운영을 시작하면 별도 티켓이 필요하다.

## 7. 결정된 사항 (2026-09-22 사용자 확인)

### 결정 1 — **①안 채택 (A·B 만).** 동기 응답으로 이미 알려 준 두 지점(C·D)에도 알림을 남길까요?

완료 기준 문장(*"충전이 FAILED 로 떨어지면 알림 한 줄이 남고"*)을 **글자 그대로** 읽으면 넷 전부입니다. 하지만 티켓 설명은 대상을 *"결제는 끝났는데 민팅이 실패해 포인트가 들어오지 않은 경우"* 로 좁히고, C·D 는 **사용자가 그 자리에서 201 응답으로 결과를 받습니다.**

| 안 | 붙이는 지점 | 결과 |
|---|---|---|
| **① A·B 만 (추천)** | 백그라운드 실패 둘 | 사용자가 모르는 실패에만 알림. 알림함이 *"내가 이미 본 실패"* 로 차지 않는다 |
| ② A·B·C | + 한도 초과 | C 는 `REFUND_REQUIRED:` 라 **환불 대상**이다. 응답을 놓쳤을 수 있으니 남길 근거가 있다 |
| ③ 넷 전부 | + PG 결제 거절 | 완료 기준 문장에 가장 충실. 다만 D 는 **전이가 아니라 처음부터 `FAILED` 인 줄**이고 돈도 안 나갔다 |

**①을 추천하는 이유** — 티켓 설명이 대상을 명시적으로 좁혔고, 알림의 가치는 *"모르고 있던 것을 알려 주는 것"* 입니다. D 는 돈이 나가지 않아 사용자가 할 일이 없고(다시 결제하면 됩니다), 그것까지 알림함에 쌓이면 정작 중요한 A·B 가 묻힙니다. C 는 애매합니다 — 돈은 나갔지만(②의 근거) 화면이 그 자리에서 `REFUND_REQUIRED` 를 보여 줍니다.

> ②를 고르시면 `point-transactions.service.ts` 한 파일이 추가되고 `point-transactions.service.spec.ts` · `charge-soft-grant.e2e-spec.ts` 에 스펙이 붙습니다. ③이면 같은 파일에 지점이 하나 더 늘 뿐 새 파일은 없습니다.

### 결정 2 — **묶는다.** 실패 종류를 `CHARGE_FAILED` 하나로 묶어도 될까요?

A(체인이 민팅 거절)와 B(영수증 판정 실패)는 사용자 입장에서 똑같이 *"충전이 안 됐다"* 입니다. 871에서 두 거절 경로를 `BET_REJECTED` 하나로 묶은 것과 같은 판단으로 **묶는 쪽(현행 유지)을 추천합니다.** 구분이 필요해지면 화면이 `targetId` 로 `point_transactions` 를 조인해 `failReason`(`REFUND_REQUIRED:` 접두사·`RECONCILE_*` 코드)을 읽으면 됩니다.

---

> ✅ 두 결정 모두 추천안대로 확정됐다. **마이그레이션 없음 · `packages/shared` 변경 없음** — 이 티켓의 프로덕션 변경은 `charge-mint.worker.ts` 와 `charge-recovery.service.ts` 두 파일뿐이다. C(`grantOnPaid` 한도 초과) · D(PG 결제 거절)는 붙이지 않는다.
