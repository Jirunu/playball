# [S15P21A503-874] 이벤트 취소 알림 적재 경로 연결 — 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-874](https://ssafy.atlassian.net/browse/S15P21A503-874) — [BE] 이벤트 취소 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 선행(blocked by) | [S15P21A503-870](https://ssafy.atlassian.net/browse/S15P21A503-870) — 알림 테이블·적재 서비스 (완료) |
| 브랜치 | `feature/S15P21A503-874-event-cancelled-notification` |
| 담당 | Jira 담당자는 이정태. 이번 작업은 사용자 요청으로 이 세션에서 진행한다 |

**완료 기준 (티켓 원문)**

> 이벤트가 취소되면 베팅자 수만큼 알림이 남고, 같은 로그를 재처리해도 중복되지 않는다.

---

## 1. 왜 이 작업이 필요한가

경기가 우천 취소되면 관리자가 `POST /admin/betting-events/{id}/cancellation` 으로 온체인
취소를 실행하고, 인덱서가 `EventCancelled` 로그를 받아 이벤트를 `CANCELLED` 로 전이시키며
확정 베팅 전원의 `payoutAmount` 에 원금을 적어 넣는다.

**여기까지는 이미 동작한다. 그런데 사용자에게는 아무 말도 가지 않는다.**

사용자 입장에서 이것은 돈이 걸린 사건이다 — 자기가 건 경기가 없던 일이 되고, 수령 가능한
금액이 배당금이 아니라 원금으로 바뀐다. 알림 없이는 **사용자가 마이페이지를 직접 열어
보기 전까지 그 사실을 알 수 없다.**

[-870](https://ssafy.atlassian.net/browse/S15P21A503-870)이 `notifications` 표와
`appendNotification()` 을 만들면서 `EVENT_CANCELLED` 종류를 미리 선언해 두었고,
*"부르는 사람은 각 티켓이 붙인다"* 고 경계를 그었다. 이 티켓이 그 호출자를 붙인다.
[-871](https://ssafy.atlassian.net/browse/S15P21A503-871)(베팅 거절)·
[-872](https://ssafy.atlassian.net/browse/S15P21A503-872)(충전 실패)·
[-892](https://ssafy.atlassian.net/browse/S15P21A503-892)(인출 실패)에 이은 네 번째 적재
지점이다.

## 2. 현재 상태 — 무엇이 있고 무엇이 없는가

### 2-1. 있는 것

| 것 | 위치 |
|---|---|
| `notifications` 표 · `EVENT_CANCELLED` 종류 | `packages/shared/src/notifications.ts`, `be/prisma/schema.prisma` |
| `appendNotification(tx, { userId, type, targetId })` | [`be/src/notifications/notification-log.ts`](../../../be/src/notifications/notification-log.ts) |
| 취소 처리 핸들러 | [`be/src/indexer/handlers/settle.ts`](../../../be/src/indexer/handlers/settle.ts) `handleEventCancelled` |
| 단위 스펙 · 실 DB 스펙 | `be/src/indexer/handlers/settle.spec.ts`, `be/test/settle.integration-spec.ts` |

`notifications/` 는 leaf 라 `indexer/` 에서 부르는 방향은 `.dependency-cruiser.cjs` 가
허용한다 (`notifications-must-stay-leaf` 는 반대 방향만 막는다). -871이 같은 층에서 이미
확인했다.

### 2-2. 🔴 없는 것 — 이 티켓의 진짜 작업

**`handleEventCancelled` 에는 "이미 취소된 이벤트면 일찍 끝낸다" 가드가 없다.**

```ts
// settle.ts — 현재
if (eventRow.status === SETTLED) {   // ← 정산된 건만 막는다
  logger.warn(...);
  return;
}
// 이미 CANCELLED 여도 여기를 그대로 통과한다
await tx.bettingEvent.update({ data: { status: CANCELLED, cancelledAt: new Date() } });
for (const bet of confirmedBets) { ... payoutAmount: bet.amount ... }
```

지금까지 문제가 되지 않은 이유는 **재처리해도 같은 값을 다시 쓸 뿐이라 결과가 같았기**
때문이다(`cancelledAt` 만 갱신된다). 알림은 다르다 — `appendNotification` 은 중복을 막지
않고 **부르는 만큼 줄을 늘린다.** -870이 남긴 경고가 이것이다.

> 🔴 **중복 방지는 이 함수가 하지 않는다.** 후속 적재 티켓은 **호출 지점의 실제 상태
> 전이 가드**로 중복을 막아야 한다.

-871은 두 호출 지점 모두 가드가 **이미 있어서** 호출만 안쪽에 넣었다. 이 티켓은 다르다 —
**가드를 새로 만들어야 완료 기준 후반부("재처리해도 중복되지 않는다")를 채울 수 있다.**

### 2-3. 사용자 중복은 구조적으로 불가능하다

한 사용자가 같은 경기에 여러 번 베팅했다면 알림도 여러 줄이 될 텐데, 스키마가 그것을 막는다.

| 제약 | 위치 | 뜻 |
|---|---|---|
| `users.walletAddress @unique` | `schema.prisma` | 지갑 ↔ 사용자 1:1 |
| `@@unique([eventId, walletAddress])` | `Bet` 모델 | **한 경기에 한 사용자 베팅 1건** |

→ `distinct` 나 메모리 dedupe 가 필요 없다. 확정 베팅 목록이 곧 사용자 목록이다.
(`grantMileageForSettledEvent` 가 `Map` 으로 합산하는 것은 금액을 더하기 위함이지 중복
사용자 때문이 아니다.)

### 2-4. 취소 시점에 `QUEUED` 로 남아 있던 베팅

취소 후에는 릴레이어의 두 후보 조회가 모두 `event.status` 를 `OPEN` / `CLOSED` 로 거르므로
**그 베팅들은 다시는 체인에 가지 않는다.** 서명 유효기간(600초)이 지나면
`expireStaleBets` 가 `REJECTED` / `DEADLINE_EXPIRED` 로 바꾸고 예약을 풀며,
그 자리에서 **`BET_REJECTED` 알림을 이미 남긴다**(-871이 붙인 호출).

→ 이 티켓이 `QUEUED` 를 포함하면 **한 사람이 같은 사건으로 알림 두 개를 받는다.** §7 ①.

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `be/src/indexer/handlers/settle.ts` (프로덕션, 유일)

```ts
export async function handleEventCancelled(tx, event) {
  // ...파싱·조회 그대로...

  if (eventRow.status === SETTLED) { ... return; }          // 기존

  // ★ 신규 — 재처리 게이트. 이것이 알림의 유일한 중복 방지 장치다.
  //    조기 반환이 아니라 플래그다 — 이유는 §7 ③
  const alreadyCancelled = eventRow.status === CANCELLED;

  await tx.bettingEvent.update({ ... });                     // 기존

  const confirmedBets = await tx.bet.findMany({
    where: { eventId: eventRow.id, status: CONFIRMED },
    select: { id: true, amount: true, userId: true },        // ★ userId 추가
  });

  for (const bet of confirmedBets) { ... }                   // 기존

  // ★ 신규 — 확정 베팅자 전원에게 한 줄씩. 쿼리 1회
  if (!alreadyCancelled && confirmedBets.length > 0) {
    await tx.notification.createMany({ data: confirmedBets.map(...) });
  }
}
```

세 가지 판단을 미리 적어 둔다.

| 판단 | 내용 |
|---|---|
| **`createMany` 를 쓴다** | -870이 *"N명에게 넣는 모양은 -874가 정한다"* 고 넘겼다. 사용자 수만큼 `INSERT` 를 왕복시킬 이유가 없다. 다만 `appendNotification` 은 단건 함수라 그것을 루프로 부르는 대신 **`tx.notification.createMany` 를 직접 쓴다** — §7 ② |
| **쿼리를 늘리지 않는다** | 이미 읽고 있는 `confirmedBets` 에 `userId` 만 더한다. 조회 추가 0건 |
| **`targetId` 는 `betting_events.id`** | 체인의 `chainEventId` 가 아니라 **DB 내부 id**. -870의 표가 그렇게 정의했다 |

### 3-2. `be/src/indexer/handlers/settle.spec.ts` (단위, 목)

*"쓰면 안 될 때 안 썼다"* 는 실 DB 로 증명되지 않는다. -871이 같은 이유로 목 스펙을 썼다.

| 추가할 검사 | 보는 것 |
|---|---|
| 취소 시 확정 베팅자 전원에게 `EVENT_CANCELLED` 를 남긴다 | `{ userId, type, targetId }` 세 칸 |
| 🔴 이미 `CANCELLED` 인 이벤트면 한 줄도 남기지 않는다 | **신규 가드** |
| 🔴 이미 `SETTLED` 인 이벤트에 취소 로그가 와도 남기지 않는다 | 기존 가드도 알림을 막는가 |
| 확정 베팅이 0건이면 호출하지 않는다 | 빈 `createMany` 를 쏘지 않는다 |

기존 `handleEventCancelled` 목(`prismaMock`)에 `notification.createMany` 를 추가해야 한다.

### 3-3. `be/test/settle.integration-spec.ts` (실 DB)

기존 `'EventCancelled 로그를 처리하여...'` 케이스가 이미 사용자 2명·확정 베팅 2건을
만든다. **새 픽스처를 만들지 않고 그 안에 단언을 붙인다.**

- 취소 후 `notifications` 에 2줄 (`type = EVENT_CANCELLED`, `targetId = eventRowId`, `readAt = null`)
- 사용자별로 정확히 1줄씩
- **같은 로그를 다시 흘려도 2줄 그대로** ← 완료 기준 후반부

### 3-4. 바꾸지 않는 것

마이그레이션 없음. `packages/shared` 변경 없음. 새 의존성·새 파일 없음.
`appendNotification` 시그니처 변경 없음.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 취소 시 확정 베팅자 수만큼 알림이 남는다 | `pnpm --filter be test:e2e "settle.integration"` — 실 DB 에서 2줄 |
| 2 | 같은 로그를 재처리해도 중복되지 않는다 | 같은 스펙 — 두 번째 emit 후에도 2줄 |
| 3 | 가드 밖 경로에서는 남기지 않는다 | `pnpm --filter be test "settle.spec"` — 목 검사 3건 |
| 4 | 모듈 경계 | `pnpm depcruise` — `notifications-must-stay-leaf` 위반 0 |
| 5 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |

## 5. 하지 않을 것

- **일정에서 우천 취소를 자동 감지하지 않는다.** 티켓이 명시적으로 범위 밖이라고 적었다
- **알림 조회 API·화면을 만들지 않는다** — [-876](https://ssafy.atlassian.net/browse/S15P21A503-876)·[-880](https://ssafy.atlassian.net/browse/S15P21A503-880)
- **문구를 담지 않는다.** -870 결정에 따라 `type` + `targetId` 만 남기고 문장은 FE 가 만든다
- **`QUEUED` 베팅의 예약을 취소 시점에 앞당겨 풀지 않는다.** §2-4 에서 드러난 별개 사안이고
  이 티켓의 완료 기준과 무관하다 (§6 에 보고만 한다)
- **`notifications` 에 유니크 제약을 만들지 않는다.** -870의 결정을 뒤집지 않는다
- **취소 사유를 싣지 않는다.** 지금 DB 에 저장되는 취소 사유 컬럼이 없다

## 6. 보고만 하고 고치지 않는 것

`betting-events.service.ts` 의 관리자 취소 API 주석(1223~1226줄)이 이렇게 적혀 있다.

> 아직 체인에 못 간 `QUEUED` 베팅은 릴레이어가 그대로 보내고 컨트랙트가 `EVENT_NOT_OPEN`
> 으로 거절하며, 그 `BetRejected` 로그를 받은 인덱서가 예약을 푼다.

**인덱서가 `CANCELLED` 를 반영한 뒤에는 그 경로가 성립하지 않는다.** 릴레이어의 후보
조회가 `event.status` 를 `OPEN` / `CLOSED` 로 거르므로 그 베팅은 전송되지 않고, 실제로는
`deadline` 만료(최대 약 10분, 배치에 묶여 있었다면 그 이상)를 기다렸다가
`DEADLINE_EXPIRED` 로 거절된다. 취소 직전에 이미 체인으로 날아간 건만 주석대로 동작한다.

예약은 결국 풀리므로 **돈이 새지는 않는다.** 다만 주석이 실제와 다르고 잠금이 최대 10분
더 유지된다. 이 티켓의 범위(알림 적재)가 아니므로 **고치지 않고 기록만 남긴다.** 별도
티켓 후보다.

## 7. 열린 질문 — 확인이 필요하다

> **결정됨 (사용자 확인, 2026-09-22)** — ① **A: `CONFIRMED` 베팅자만** · ② **A: `createMany`
> 직접 호출** · ③ `CANCELLED` 가드 추가 확인. 아래는 그 판단의 근거를 남겨 둔 것이다.

### ① 🔴 `QUEUED` 베팅자에게도 `EVENT_CANCELLED` 를 보낼 것인가

티켓은 *"그 이벤트에 베팅한 사용자 전원"* 이라고 적었다. 두 해석이 갈린다.

| 안 | 대상 | 결과 |
|---|---|---|
| **A (권장)** | `CONFIRMED` 베팅자만 | 환불이 실제로 산출된 사람 = 알림을 받는 사람. 경계가 한 줄로 설명된다 |
| **B** | `CONFIRMED` + `QUEUED` | 취소 사실을 즉시 알린다 |

**A를 권하는 이유** — §2-4 대로 `QUEUED` 베팅자는 만료 시 `BET_REJECTED` 알림을 이미
따로 받는다. B를 고르면 **한 사람이 같은 사건으로 알림 두 개**를 받고, 헤더 배지에 2가
찍힌다. 또 취소 직전에 체인에 들어간 건이 `CONFIRMED` 로 넘어올 수 있어 **A와 B의 경계가
시점에 따라 흔들린다** — 최악의 경우 B에서는 `EVENT_CANCELLED` + `EVENT_CANCELLED`
(확정된 뒤) 가 아니라 `EVENT_CANCELLED` + `BET_REJECTED` 가 뒤섞여 나간다.

**A의 대가** — `QUEUED` 상태였던 사용자는 취소 사실을 최대 10분 뒤 *"베팅이 성사되지
않았습니다"* 로만 전달받는다. 경기가 취소됐다는 말은 듣지 못한다.

### ② `appendNotification` 을 루프로 부를 것인가, `createMany` 를 직접 쓸 것인가

| 안 | 내용 |
|---|---|
| **A (권장)** | `tx.notification.createMany` 를 `settle.ts` 에서 직접 부른다. 쿼리 1회 |
| B | `for (const bet of confirmedBets) await appendNotification(tx, ...)` — 사용자 수만큼 INSERT |
| C | `notification-log.ts` 에 `appendNotifications()`(복수형)를 새로 만든다 |

**A를 권하는 이유** — B는 참가자가 수백 명인 경기에서 인덱서 틱 하나의 트랜잭션이 길어진다.
C는 *"한 번 쓰는 코드에 추상화를 만들지 않는다"*(CLAUDE.md §2-2)에 걸린다 — 복수 적재가
필요한 곳은 지금 여기 하나뿐이다.

**A의 대가** — -870 문서가 `appendNotification` 을 *"`notifications` 표에 줄을 남기는
**유일한** 함수"* 라고 적어 두었는데, 이 티켓이 그 문장을 깬다. 나중에 알림 적재에 공통
로직(예: 종류별 억제)이 생기면 한 곳을 빠뜨릴 위험이 생긴다.

→ **그 위험이 신경 쓰이면 C**다. 어느 쪽인지 정해 달라. 셋 중 무엇이든 관측되는 결과는
같다.

### ③ 재처리 게이트 — 🔴 구현 중 판단을 바꿨다

**계획 당시** — `if (eventRow.status === CANCELLED) return;` 조기 반환을 넣고, *"같은 값을
다시 쓰던 동작이라 관측되는 차이는 없다"* 고 적었다.

**구현 중 확인한 것** — 그 판단이 틀렸다. `replay.run()` 은 `resetProjections` 로
**이벤트 상태를 되돌리지 않는다**(베팅이 붙은 이벤트는 삭제 대상에서 제외되고 `status` 도
그대로다). 조기 반환을 넣으면 취소된 이벤트는 **replay 로 `payoutAmount` 를 재구축하지
못하는 이벤트**가 된다 — [-408](https://ssafy.atlassian.net/browse/S15P21A503-408)이 정산
근거 3종을 별도 백필 스크립트 없이 replay 로 채우기로 한 바로 그 경로가 취소 쪽에서만
끊긴다(`settle.integration-spec.ts` 의 "기존 데이터 보충 경로" 케이스가 정산 쪽에서 그것을
못박고 있다).

**바꾼 것** — 조기 반환 대신 **플래그**를 쓴다.

```ts
const alreadyCancelled = eventRow.status === CANCELLED;   // return 하지 않는다
// ...상태 전이·환불액 기록은 그대로 다시 실행된다...
if (!alreadyCancelled && confirmedBets.length > 0) { /* 알림 적재 */ }
```

**막는 범위를 이 티켓이 새로 만든 것(알림) 한 곳으로 좁힌다.** 기존 동작은 한 줄도 바뀌지
않는다 — CLAUDE.md §2-3 최소 변경에 맞고, 계획 당시 내가 "범위를 넘을 여지"라고 적었던
부분이 실제로 사라진다.

⚠️ **대가** — 읽고-나서-쓰는 모양이라 같은 로그를 동시에 처리하면 이론적으로 중복될 수
있다. 위 `SETTLED` 가드와 `handleBetRejected` 의 상태 게이트가 이미 같은 모양이고
(`handler.type.ts` 불변식 2) 인덱서 틱이 로그를 직렬로 처리하므로, 이 저장소가 이미 택한
수준의 보장을 따른다. `notifications` 에 유니크 제약을 파는 대안은 -870이 명시적으로
배제했다.
