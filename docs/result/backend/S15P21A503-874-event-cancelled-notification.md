# [S15P21A503-874] 이벤트 취소 알림 적재 경로 연결 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-874](https://ssafy.atlassian.net/browse/S15P21A503-874) — [BE] 이벤트 취소 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-874-event-cancelled-notification` |
| 계획서 | [`S15P21A503-874-event-cancelled-notification.md`](../../plan/backend/S15P21A503-874-event-cancelled-notification.md) |

**한 줄 결과** — 인덱서가 `EventCancelled` 를 처리할 때 확정 베팅자 전원에게 `EVENT_CANCELLED`
알림을 `createMany` 한 번으로 적재한다. **마이그레이션 없음 · 새 알림 종류 없음 · 새 파일
없음** — 프로덕션 파일 하나(`settle.ts`)에 조회 칸 하나와 insert 하나가 늘었다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **적재** | 알림 한 줄을 `notifications` 표에 남기는 것. 메일·푸시로 **내보내는 것이 아니다** |
| **인덱서** (`be/src/indexer/`) | 체인이 뱉은 로그를 읽어 DB 에 반영하는 배경 작업. 적재·핸들러·커서 갱신이 **한 트랜잭션**이다 |
| **replay** (`ReplayService`) | 저장해 둔 원장(`chain_events`)의 로그를 처음부터 다시 핸들러에 흘려 DB 상태를 재구축하는 것 |
| **재처리 게이트** | *"이미 처리된 건이면 하지 않는다"* 는 `if`. 이 저장소 인덱서가 멱등성을 얻는 유일한 방식이다 (`handler.type.ts` 불변식 2) |
| **확정 베팅** | `bets.status = 'CONFIRMED'`. 체인까지 가서 성사된 베팅이다 |

**경기 취소는 이렇게 흐른다.**

```text
 관리자  POST /admin/betting-events/{id}/cancellation
            │
            ▼
 체인    컨트랙트가 취소를 기록 → EventCancelled 로그
            │
            ▼
 인덱서  handleEventCancelled()
            ├ betting_events.status → CANCELLED, cancelledAt 기록
            ├ 확정 베팅 전원의 payoutAmount ← 원금 (환불액)
            └ notifications 에 베팅자 수만큼 한 줄씩        ← ★ 이 티켓
```

**이 티켓 전까지 마지막 줄이 없었다.** 사용자는 자기가 건 경기가 없던 일이 됐다는 것을
마이페이지를 직접 열어 보기 전까지 알 수 없었다.

[-870](https://ssafy.atlassian.net/browse/S15P21A503-870)이 `notifications` 표와
`EVENT_CANCELLED` 종류를 미리 선언해 두고 *"부르는 사람은 각 티켓이 붙인다"* 고 경계를
그었다. 이 티켓이 네 번째 호출자다
([-871](https://ssafy.atlassian.net/browse/S15P21A503-871) 베팅 거절 ·
[-872](https://ssafy.atlassian.net/browse/S15P21A503-872) 충전 실패 ·
[-892](https://ssafy.atlassian.net/browse/S15P21A503-892) 인출 실패에 이어).

## §1 구조 — 무엇이 어디에 생겼나

### 1-1. 전체 그림

```text
be/src/indexer/handlers/settle.ts
  handleEventCancelled(tx, event)
    │
    ├ ① SETTLED 가드            (기존)  이미 정산된 이벤트면 여기서 끝
    ├ ② alreadyCancelled 플래그  ★신규   이미 취소된 이벤트인가?  ← 알림의 유일한 중복 방지
    ├ ③ 상태 전이               (기존)  CANCELLED · cancelledAt
    ├ ④ 확정 베팅 조회           수정    select 에 userId 추가 (쿼리 수는 그대로)
    ├ ⑤ 환불액 기록             (기존)  payoutAmount ← amount
    └ ⑥ 알림 적재               ★신규   !alreadyCancelled 일 때만, createMany 1회
                                          │
                                          ▼
                                    notifications 표
                                    { userId, 'EVENT_CANCELLED', targetId = betting_events.id }
```

### 1-2. 바뀐 파일 3개

| 파일 | 성격 | 무엇 |
|---|---|---|
| [`be/src/indexer/handlers/settle.ts`](../../../be/src/indexer/handlers/settle.ts) | **프로덕션** | 재처리 플래그 + `userId` 조회 + `createMany` 적재 |
| [`be/src/indexer/handlers/settle.spec.ts`](../../../be/src/indexer/handlers/settle.spec.ts) | 단위(목) | 적재 검사 5건 + 기존 취소 테스트 2건 목 보강 |
| [`be/test/settle.integration-spec.ts`](../../../be/test/settle.integration-spec.ts) | 통합(실 DB) | 기존 취소 케이스 안에 적재·재처리 단언 추가 |

**없는 것** — 마이그레이션 · `packages/shared` 변경 · 새 의존성 · 새 파일 · 스키마 변경.

### 1-3. 계획 단계에서 사용자가 정한 것 둘

| # | 물음 | 결정 | 근거 |
|---|---|---|---|
| ① | 티켓의 *"베팅한 사용자 전원"* 에 `QUEUED` 도 포함하나 | **`CONFIRMED` 만** | §2-3 |
| ② | N명에게 넣는 모양 (-870이 이 티켓에 넘긴 결정) | **`createMany` 직접 호출** | §2-4 |

### 1-4. 🔴 구현 중 계획을 한 번 뒤집었다

**계획서는 조기 반환 가드(`if (status === CANCELLED) return;`)를 쓰겠다고 적었고, 그것이
기존 동작을 바꾸지 않는다고 판단했다. 틀렸다.** §2-2 가 그 전말이다. 플래그로 바꿨고
계획서 §7 ③ 도 함께 고쳤다.

## §2 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. 이 티켓의 실제 작업은 "가드를 만드는 것" 이었다

-870이 남긴 경고가 출발점이다.

> 🔴 **중복 방지는 이 함수가 하지 않는다.** 부르면 부르는 만큼 줄이 늘어난다. 후속 적재
> 티켓은 **호출 지점의 실제 상태 전이 가드**로 중복을 막아야 한다.
> — [`notification-log.ts`](../../../be/src/notifications/notification-log.ts)

`notifications` 에는 유니크 제약이 없다. **DB 는 중복을 막아 주지 않는다.**

-871(베팅 거절)은 두 호출 지점 모두 **가드가 이미 있어서** 호출을 그 안쪽에 넣기만 하면
됐다. **이 티켓은 달랐다.**

```ts
// settle.ts — 이 티켓 전
if (eventRow.status === SETTLED) { ... return; }   // 정산된 건만 막는다
// 이미 CANCELLED 여도 여기를 그대로 통과한다
```

지금까지 문제가 되지 않은 이유는 재처리해도 **같은 값을 다시 쓸 뿐이라 결과가 같았기**
때문이다. 알림은 다르다 — 재처리마다 베팅자 전원이 취소 알림을 한 번 더 받는다.

> **완료 기준 후반부("같은 로그를 재처리해도 중복되지 않는다")를 채우려면 없던 가드를
> 새로 만들어야 했다.** 이 티켓의 diff 에서 판단이 가장 많이 들어간 곳이다.

### 2-2. 🔴 조기 반환이 아니라 플래그인 이유 — replay 가 이유다

처음엔 `handleBetRejected` 와 같은 모양으로 조기 반환을 넣었다.

```ts
if (eventRow.status === CANCELLED) return;   // ← 이렇게 하면 안 된다
```

**`replay.run()` 을 읽어 보고 뒤집었다.** replay 는 `resetProjections()` 로 프로젝션을
비운 뒤 원장을 다시 흘리는데, **베팅이 붙은 이벤트 행은 지우지 않고 `status` 도 되돌리지
않는다.**

```ts
// handlers/index.ts — resetProjections
await tx.bettingEvent.deleteMany({
  where: { bets: { none: {} }, aiContents: { none: {} }, comments: { none: {} } },
});
```

그래서 조기 반환을 넣으면 이런 일이 생긴다.

```text
 취소된 이벤트  →  replay  →  status 가 CANCELLED 그대로  →  조기 반환
                                                              └ payoutAmount 재구축 안 됨
```

**취소된 이벤트만 replay 로 재구축되지 않는 이벤트가 된다.**
[-408](https://ssafy.atlassian.net/browse/S15P21A503-408)이 정산 근거 3종을 별도 백필
스크립트 없이 replay 로 채우기로 한 바로 그 경로가 취소 쪽에서만 끊긴다
(`settle.integration-spec.ts` 의 *"기존 데이터 보충 경로"* 케이스가 정산 쪽에서 그것을
못박고 있다).

**이 티켓이 요청받은 것은 알림이지 취소 처리의 멱등성이 아니다.** 그래서 막는 범위를
새로 만든 것 한 곳으로 좁혔다.

```ts
const alreadyCancelled = eventRow.status === CANCELLED;   // return 하지 않는다
if (alreadyCancelled) logger.warn(`... (알림은 남기지 않는다): id=${eventRow.id}`);

// ③ 상태 전이 · ⑤ 환불액 기록은 그대로 다시 실행된다

if (!alreadyCancelled && confirmedBets.length > 0) {  // ⑥ 알림만 막힌다
```

**기존 동작은 한 줄도 바뀌지 않는다.** 단위 스펙 *"재처리를 막는 것은 알림뿐이다 — 환불액
기록은 그대로 다시 쓴다"* 가 이 성질을 고정한다.

⚠️ **대가** — 읽고-나서-쓰는 모양이라 같은 로그를 동시에 처리하면 이론적으로 중복될 수
있다. 위 `SETTLED` 가드와 `handleBetRejected` 의 상태 게이트가 이미 같은 모양이고 인덱서
틱이 로그를 직렬로 처리하므로, 이 저장소가 이미 택한 수준의 보장을 따른다.

### 2-3. 🔴 `QUEUED` 베팅자는 대상이 아니다 (결정 ①)

티켓 원문은 *"그 이벤트에 베팅한 사용자 전원"* 이다. 취소 시점에 아직 체인에 못 간
`QUEUED` 베팅자를 포함할지가 갈렸다. **조사해 보니 그들은 이미 다른 알림을 받는다.**

```text
 이벤트 CANCELLED
    │
    ├ 릴레이어 후보 조회가 event.status 를 OPEN·CLOSED 로 거른다
    │    → 그 QUEUED 베팅은 다시는 체인에 가지 않는다
    │
    └ 서명 만료(600초) → expireStaleBets()
         → REJECTED / DEADLINE_EXPIRED + 예약 해제
         → BET_REJECTED 알림 적재  ← -871 이 이미 붙여 둔 호출
```

포함했다면 **한 사람이 같은 사건으로 알림 두 개**를 받고 헤더 배지에 2가 찍힌다. 게다가
취소 직전에 체인으로 날아간 건은 `CONFIRMED` 로 넘어올 수 있어 **어느 알림을 받을지가
시점에 따라 흔들린다.**

⚠️ **대가** — `QUEUED` 였던 사용자는 *"베팅이 성사되지 않았습니다"* 만 받고 **경기가
취소됐다는 말은 듣지 못한다.** 그것도 최대 10분 뒤다(배치에 묶여 있었다면 더 길다).

### 2-4. 사용자 중복 제거를 하지 않았다 — 스키마가 이미 막는다

`confirmedBets` 를 그대로 `map` 해 넣는다. `distinct` 도 `Map` dedupe 도 없다.

| 제약 | 뜻 |
|---|---|
| `users.walletAddress @unique` | 지갑 ↔ 사용자 1:1 |
| `bets @@unique([eventId, walletAddress])` | **한 경기에 한 사용자 베팅 1건** |

→ **확정 베팅 목록이 곧 사용자 목록이다.** (`grantMileageForSettledEvent` 가 `Map` 으로
합산하는 것은 금액을 더하기 위함이지 사용자 중복 때문이 아니다.)

### 2-5. `createMany` 를 직접 쓴다 (결정 ②)

```ts
if (!alreadyCancelled && confirmedBets.length > 0) {
  await tx.notification.createMany({
    data: confirmedBets.map((bet) => ({
      userId: bet.userId,
      type: EVENT_CANCELLED_NOTIFICATION,
      targetId: eventRow.id,
    })),
  });
}
```

| 선택 | 이유 |
|---|---|
| `appendNotification` 루프가 아닌 `createMany` | 참가자가 수백 명인 경기에서 단건 INSERT 를 그 수만큼 왕복시키지 않는다. 인덱서 틱 하나가 열어 둔 트랜잭션 안이라 **길이가 그대로 잠금 시간**이 된다 |
| `appendNotifications()` 복수형을 만들지 않음 | 복수 적재가 필요한 곳은 지금 여기 하나뿐이다. CLAUDE.md §2-2(한 번 쓰는 코드에 추상화 금지) |
| `length > 0` 검사 | 참가자 0명인 경기의 취소에 빈 `createMany` 를 쏘지 않는다 |
| `targetId: eventRow.id` | 🔴 체인의 `eventId` 가 아니라 **DB 내부 id**. -870의 표가 그렇게 정의했다 |

**조회를 늘리지 않았다.** 이미 환불액 기록을 위해 읽던 `confirmedBets` 의 `select` 에
`userId` 한 칸만 더했다.

### 2-6. 종류 문자열을 상수로 거친 이유

```ts
const EVENT_CANCELLED_NOTIFICATION = NOTIFICATION_TYPES[3]; // 'EVENT_CANCELLED'
```

-871은 `appendNotification(tx, { type: 'BET_REJECTED' })` 처럼 리터럴을 그대로 썼다.
그 함수의 인자가 `NotificationType` 이라 **컴파일러가 오타를 잡아 주기** 때문이다.

이 티켓은 `createMany` 로 Prisma 의 `String` 칸에 바로 넣으므로 **그 검사가 없다.**
공유 상수를 거쳐 되돌려 놓았다. `notifications.type` 은 `VarChar(40)` 이고 CHECK 도 FK 도
없어 **오타를 막는 곳은 `packages/shared` 의 목록뿐**이다.

### 2-7. 단위 스펙 — *"안 남겼다"* 는 목으로만 증명된다

실 DB 로는 *"줄이 안 늘었다"* 까지만 보인다 — 호출을 시도했는데 조건에 안 걸린 것과
구분되지 않는다. -871이 같은 이유로 목을 썼다.

`describe('취소 알림 적재')` — 신규 4건

| 검사 | 보는 것 |
|---|---|
| 확정 베팅자 전원에게 `EVENT_CANCELLED` 를 한 줄씩 남긴다 | `{ userId, type, targetId }` 세 칸 · 호출 1회 |
| 🔴 이미 `CANCELLED` 면 남기지 않는다 | **새 재처리 게이트** |
| 🔴 재처리를 막는 것은 알림뿐이다 — 환불액 기록은 그대로 | **§2-2 의 계약** |
| 확정 베팅이 0건이면 호출하지 않는다 | 빈 `createMany` 를 쏘지 않는다 |
| `targetId` 는 체인 `eventId` 가 아니라 `betting_events.id` | -870의 대응 규칙 |

기존 취소 테스트 2건도 함께 손댔다 — 목에 `notification.createMany` 를 더하고(없으면
`tx.notification` 이 `undefined` 라 던진다), `SETTLED` 가드 테스트에 *"정산 가드도 알림을
막는다"* 단언을 추가했다.

### 2-8. 통합 스펙 — 완료 기준을 실 DB 로 증명한다

기존 `'EventCancelled 로그를 처리하여...'` 케이스가 이미 사용자 2명 · 확정 베팅 2건을
만든다. **새 픽스처를 만들지 않고 그 안에 단언을 붙였다.**

- 취소 후 `notifications` 2줄 — `type = EVENT_CANCELLED` · `targetId = eventRowId` ·
  `readAt = null` · 사용자당 정확히 1줄
- **`replay.run()` 을 돌린 뒤에도 2줄** ← 완료 기준 후반부

> `beforeEach` 정리를 건드리지 않았다. 이 파일의 `cleanUp()` 은 사용자를 지우고
> `notifications.userId` 에 `ON DELETE CASCADE` 가 걸려 있어 알림이 함께 치워진다.
> (-871이 `relayer.integration-spec.ts` 에 `notification.deleteMany` 를 넣어야 했던 것은
> 그쪽이 사용자를 `afterAll` 까지 살려 두기 때문이다.)

## §3 검증 결과 — 실제로 돌린 명령

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be test "settle.spec"` | ✅ **27 passed** (1 suite) |
| 2 | `pnpm --filter be test:e2e "settle.integration"` | ✅ **4 passed** (1 suite, 실 DB `app_test`:5443) |
| 3 | `pnpm depcruise` | ✅ 위반 0 (453 modules, 1944 dependencies) |
| 4 | `pnpm lint` | ✅ `packages/shared` · `be` · `fe` |
| 5 | `pnpm typecheck` | ✅ `packages/shared` · `contracts` · `be` · `fe` |

4·5는 **MR 직전 각각 한 번만** 실행했다. (4는 첫 실행에서 prettier 줄바꿈 1건이 걸려
고친 뒤 재실행했다.)

> 셸이 Node 24.18.0 이라 `fnm use 22` 로 저장소 고정 버전(22.23.2)에 맞춘 뒤 실행했다.
> -870 결과 문서가 *"Node 버전 때문에 테스트가 차단됐다"* 고 남긴 것과 같은 문제이고,
> 이번에는 그 방법으로 통과했다.

### 완료 기준 대조

| 티켓 완료 기준 | 증명한 곳 | 상태 |
|---|---|---|
| 이벤트가 취소되면 베팅자 수만큼 알림이 남는다 | `settle.integration-spec.ts` (실 DB, 2명 → 2줄) + 단위 스펙 1건 | ✅ |
| 같은 로그를 재처리해도 중복되지 않는다 | 같은 통합 스펙의 `replay.run()` 이후 재확인 + 단위 스펙 1건 | ✅ |

## §4 아직 안 끝난 것 · 남은 위험

### 실행하지 못한 검증

- **`pnpm test` 전체를 돌리지 않았다.** 변경 범위에 직접 걸리는 2개 스펙 파일만 돌렸다.
  스키마 변경이 없고 공개된 함수 시그니처를 바꾸지 않아 파급이 없다고 판단했지만,
  **CI 전체 통과는 확인되지 않았다.**
- **체인 실어댑터 검증(`CHAIN_E2E_*`)은 환경변수 미설정으로 건너뛰어졌다.** 이 티켓과
  무관한 상시 스킵이다.

### 남은 위험

| 위험 | 내용 |
|---|---|
| 🔴 **중복 방지가 코드 규율에만 걸려 있다** | `notifications` 에 유니크 제약이 없다. 나중에 누군가 `alreadyCancelled` 조건을 떼거나 적재를 다른 자리로 옮기면 **DB 는 막지 않고 테스트만 깨진다.** 호출부 주석과 단위 스펙 2건이 방어선의 전부다 |
| **읽고-나서-쓰는 게이트다** | 같은 `EventCancelled` 로그를 동시에 처리하면 이론적으로 중복된다. 인덱서 틱이 직렬이고 기존 가드들이 같은 모양이라 새로 생긴 위험은 아니다 (§2-2) |
| 🔴 **`QUEUED` 였던 베팅자는 취소 사실을 듣지 못한다** | 결정 ①의 대가. 최대 10분 뒤 `BET_REJECTED`(*"성사되지 않았습니다"*)만 받는다. 화면이 그 둘을 다르게 그린다면 사용자는 경기 취소를 알 길이 없다 — **-880 알림함 설계에 전달이 필요하다** |
| **`targetId` 짝을 DB 가 지키지 않는다** | 종류마다 가리키는 표가 달라 FK 가 없다. `EVENT_CANCELLED` ↔ `betting_events.id` 대응이 깨져도 DB 는 조용하다. -870이 남긴 구조적 제약이고 이 티켓이 바꾸지 않았다 |
| **알림이 아직 보이지 않는다** | 조회 API([-876](https://ssafy.atlassian.net/browse/S15P21A503-876))와 화면([-880](https://ssafy.atlassian.net/browse/S15P21A503-880))이 미착수다. 이 티켓 이후 표에는 줄이 쌓이지만 사용자는 볼 수 없다 |

### 🔴 보고만 하고 고치지 않은 것 — 관리자 취소 API 주석이 실제와 다르다

`be/src/modules/betting-events/betting-events.service.ts` 의 취소 API 주석(1223~1226줄).

> 아직 체인에 못 간 `QUEUED` 베팅은 릴레이어가 그대로 보내고 컨트랙트가 `EVENT_NOT_OPEN`
> 으로 거절하며, 그 `BetRejected` 로그를 받은 인덱서가 예약을 푼다.

**인덱서가 `CANCELLED` 를 반영한 뒤에는 그 경로가 성립하지 않는다.** 릴레이어의 후보
조회 둘(`planAndSubmitBatch` → `event.status = OPEN`, `drainClosedEventsBatches` →
`CLOSED`)이 취소된 이벤트를 걸러내므로 그 베팅은 전송되지 않는다. 실제로는 `deadline`
만료(서명 TTL 600초, 배치에 묶여 있었다면 `recoverStrandedBets` 를 거쳐 더 길게)를
기다렸다가 `DEADLINE_EXPIRED` 로 거절된다. 취소 직전에 이미 체인으로 날아간 건만 주석대로
동작한다.

**예약은 결국 풀리므로 돈이 새지는 않는다.** 다만 주석이 실제와 다르고 잠금이 최대 10분
이상 더 유지된다. 이 티켓의 범위(알림 적재)가 아니므로 **고치지 않고 기록만 남긴다.**
별도 티켓 후보이고, 고친다면 *"취소 시 그 이벤트의 `QUEUED` 베팅을 즉시 거절하고 예약을
푼다"* 가 자연스러운 모양이다 — 그렇게 되면 §2-3 의 결정 ①도 다시 볼 값이 있다.

### 이 티켓이 하지 않은 것 (별도 티켓)

- **우천 취소 자동 감지** — 티켓이 명시적으로 범위 밖이라고 적었다. 관리자가
  `POST /admin/betting-events/{id}/cancellation` 으로 실행하는 기존 경로를 탄다
- `NFT_GENERATION_FAILED` 적재 — [-893](https://ssafy.atlassian.net/browse/S15P21A503-893).
  -870이 선언한 5종 중 **마지막 남은 하나**다
- 알림 조회 API·화면 — -876 · -880 · -881
