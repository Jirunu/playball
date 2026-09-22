# [S15P21A503-870] 알림 테이블과 적재 서비스 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-870](https://ssafy.atlassian.net/browse/S15P21A503-870) [BE] 알림 테이블과 적재 서비스 구현 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-870-notification-table-and-append` |
| 계획서 | [`S15P21A503-870-notification-table-and-append.md`](../../plan/backend/S15P21A503-870-notification-table-and-append.md) |
| 결과 | `notifications` 표와 `appendNotification()` 하나를 만들었다. **적재 지점은 붙이지 않았다** — 티켓이 명시한 경계다 |

---

## 0. 먼저 — 이 문서에 계속 나오는 말

이 저장소를 처음 보는 사람을 위해 네 단어만 먼저 잡는다.

| 말 | 뜻 |
|---|---|
| **적재** | 알림 한 줄을 DB 에 남기는 행위. 메일·푸시로 **내보내는 것이 아니다** |
| **leaf** | `modules/`·`indexer/`·`relayer/` 어느 쪽도 import 하지 않는 최하층 파일. 그래서 **어디서든 부를 수 있다** |
| **`tx`** | 호출자가 열어 둔 Prisma 트랜잭션 클라이언트. 이 함수는 그 안에서 실행되고 **자기 트랜잭션을 열지 않는다** |
| **상태 가드** | *"이미 처리된 건이면 일찍 끝낸다"* 는 `if` 문. 이 저장소 인덱서가 중복 처리를 막는 방식이다 |

그리고 이 에픽에서 **알림 = DB 에 쌓고 화면이 끌어가는 것**이다.
`env.schema.ts` 의 `NOTI_ADAPTER`(메일·푸시 자리)와는 **무관하며 건드리지 않았다.**

## 1. 무엇이 어디에 생겼나

### 1-1. 파일

```text
packages/shared/src/
  notifications.ts                          ★ 신규  알림 종류 5종 (fe·be 공용)
  index.ts                                    수정   재수출 1줄

be/prisma/
  schema.prisma                               수정   Notification 모델 + User 관계 1줄
  migrations/20260922064322_add_notifications/
    migration.sql                           ★ 신규  (prisma 가 생성)

be/src/notifications/
  notification-log.ts                       ★ 신규  appendNotification() — leaf

be/test/
  notification-log.integration-spec.ts      ★ 신규  실 DB 스펙 4건

be/.dependency-cruiser.cjs                    수정   notifications-must-stay-leaf 규칙
```

**바뀌지 않은 것** — `relayer.service.ts` · `indexer/handlers/*` · `charge-mint.worker.ts` ·
`app.module.ts` · `src/modules/` 전체. 이 티켓은 **부를 것을 만들었을 뿐 부르지 않았다.**

### 1-2. 층 — 왜 `src/modules/` 가 아니라 `src/notifications/` 인가

이 티켓에서 **되돌리기 가장 어려웠을 결정**이다.

알림을 남겨야 하는 지점이 세 층에 흩어져 있다.

```text
  relayer/                indexer/handlers/        modules/
  마감 경과 거절           BetRejected              point-transactions (-872·-892)
  (-871)                  EventCancelled           nft (-893)
     │                    (-871 · -874)                 │
     └───────────────┬─────────┴───────────────────────┘
                     ▼
        src/notifications/notification-log.ts   ← leaf. 아무것도 import 하지 않는다
                     ▼
                notifications 표
```

🔴 `.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 **모듈 간 import 를 CI 에서
error 로 막는다.** 그래서 이 함수가 `src/modules/notifications/` 에 있었다면,
`-872` 의 적재 지점인 `modules/point-transactions/charge-mint.worker.ts` 가 그것을 부르는
순간 `pnpm depcruise` 가 깨진다 — **`-872` 는 시작조차 못 한다.**

`src/balance/ledger.ts` 가 똑같은 처지이고(14곳에서, 세 층에서 불린다) 똑같은 해법을
썼다. 그 파일 머리말이 근거를 이미 적어 두었다.

> 이 모듈은 leaf 다. (…) Nest provider 가 아닌 **평범한 함수**인 이유도 같다 — 인덱서
> 핸들러에서도 불려야 한다.

나중에 `-876`·`-877` 이 만들 **조회 API 컨트롤러는 `src/modules/notifications/` 에 두면
된다.** `modules/` → `notifications/` 방향은 규칙에 걸리지 않는다(`balance` 와 같다).
이름이 같은 폴더가 둘이 되지만, 역할이 다르다 — **쓰는 쪽은 leaf, 읽는 쪽은 모듈**이다.

### 1-3. 표

| 컬럼 | 타입 | 뜻 |
|---|---|---|
| `id` | `BIGSERIAL` | BIGSERIAL 이라 **`id DESC` 가 곧 최신순**이다 |
| `userId` | `BIGINT` | FK → `users.id`, `ON DELETE CASCADE` |
| `type` | `VARCHAR(40)` | `@app/shared` 의 `NOTIFICATION_TYPES` |
| `targetId` | `BIGINT` | 가리키는 대상. **FK 가 없다** (§1-4) |
| `readAt` | `TIMESTAMPTZ(3)` | `NULL` 이 곧 **안 읽음** |
| `createdAt` | `TIMESTAMPTZ(3)` | 기본값 `CURRENT_TIMESTAMP` |

인덱스 하나 — `("userId", "id" DESC)`.

### 1-4. 🔴 `targetId` 가 어느 표의 id 인지는 `type` 이 결정한다

이 표에서 **처음 보는 사람이 가장 헷갈릴 지점**이다.

| `type` | `targetId` 가 가리키는 표 | 붙이는 티켓 |
|---|---|---|
| `BET_REJECTED` | `bets.id` | [-871](https://ssafy.atlassian.net/browse/S15P21A503-871) |
| `CHARGE_FAILED` | `point_transactions.id` | [-872](https://ssafy.atlassian.net/browse/S15P21A503-872) |
| `WITHDRAWAL_FAILED` | `point_transactions.id` | [-892](https://ssafy.atlassian.net/browse/S15P21A503-892) |
| `EVENT_CANCELLED` | `betting_events.id` | [-874](https://ssafy.atlassian.net/browse/S15P21A503-874) |
| `NFT_GENERATION_FAILED` | `nft_mints.id` | [-893](https://ssafy.atlassian.net/browse/S15P21A503-893) |

대상 표가 종류마다 갈리므로 **FK 를 걸 수 없다.** 결과는 둘이다.

- DB 는 `type` 과 `targetId` 의 짝이 맞는지 **지켜 주지 못한다**
- 가리키는 행이 지워져도 **알림은 남는다** (고아 참조)

읽는 쪽(`-876`)이 종류로 분기해 조인할 표를 고른다. 대안은 표를 셋으로 쪼개거나
(`bet_notifications`·`charge_notifications`…) 다형 FK 를 흉내 내는 것인데, 둘 다
*"헤더 배지 하나에 안 읽음 개수를 센다"* 는 요구에 비해 과하다.

## 2. 코드 — 파일별로

### 2-1. `packages/shared/src/notifications.ts` — 종류 5종

```ts
export const NOTIFICATION_TYPES = [
  'BET_REJECTED',
  'CHARGE_FAILED',
  'WITHDRAWAL_FAILED',
  'EVENT_CANCELLED',
  'NFT_GENERATION_FAILED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
```

**왜 `be` 가 아니라 공유 패키지인가** — 이 표는 *완성된 문장을 담지 않는다.* `type` 과
`targetId` 만 남기고 **문구는 화면이 만든다.** FE 티켓 둘(`-880` 알림함 · `-881` 토스트)이
종류별로 다른 문구·아이콘을 그리므로 값을 양쪽이 함께 쓴다. `NFT_MINT_STATUSES` 가
*"FE 가 화면에 보여줘야 하면 공용"* 기준으로 여기 있는 것과 같은 판단이다.
(계획서 §7 ②에서 확인받은 사항이다. 즉 **`-876` 은 문장을 조립하지 않는다.**)

**왜 `as const` 배열인가** — `fe` 가 `erasableSyntaxOnly` 를 켜 두어 TS `enum` 을 쓸 수
없다. `statuses.ts` 전체가 같은 방식이다.

⚠️ **DB 는 이 목록을 강제하지 않는다.** `type` 이 `VarChar(40)` 이고 FK 도 CHECK 도 없다
(`nft_mints.status` 와 같다). **오타를 막는 곳은 이 파일뿐이다.**

### 2-2. `be/src/notifications/notification-log.ts` — 적재 함수

함수 본문은 짧다. 판단은 전부 **시그니처**에 들어 있다.

```ts
export async function appendNotification(
  tx: Prisma.TransactionClient,
  input: { userId: bigint; type: NotificationType; targetId: bigint },
): Promise<void> {
  await tx.notification.create({ data: { ... } });
}
```

| 선택 | 이유 |
|---|---|
| Nest provider 가 아닌 **평범한 함수** | 인덱서 핸들러는 DI 컨테이너 밖에서 `tx` 만 들고 도는 순수 함수다 (`handler.type.ts` 불변식 3) |
| 첫 인자가 `tx` | 자기 트랜잭션을 열지 않는다. **§2-3 이 그 이유다** |
| `Prisma.TransactionClient` | `PrismaClient` 가 이 타입에 구조적으로 대입된다 — 트랜잭션 밖 호출자는 `prisma` 를 그대로 넘기면 된다 |
| `Promise<void>` | 남은 줄의 id 를 쓸 곳이 없다. `ledger.ts` 의 함수들과 같다 |

### 2-3. 🔴 왜 자기 트랜잭션을 열지 않는가

열었다면 이런 일이 생긴다.

```text
  트랜잭션 A: 베팅을 REJECTED 로 바꾼다 ─────────── 롤백 ✗
     └ 트랜잭션 B: 알림을 남긴다 ──────── 커밋 ✓   ← 살아남는다
```

**거절되지 않았는데 거절 알림을 받은 사용자**가 생긴다. 호출자의 `tx` 를 받으면 둘이
한 덩어리로 성공하거나 한 덩어리로 실패한다. 스펙 4번째 케이스가 이것을 고정한다.

### 2-4. 🔴 중복 방지 키를 만들지 않았다 — 일부러다

후속 적재 티켓은 같은 로그의 재처리와 반복 복구·폴링을 견뎌야 한다. 그래서
`dedupeKey @unique` 를 넣고 싶어지지만, **이 저장소는 그 성질을 유니크 키가 아니라 실제
상태 전이 가드로 얻는다.**

```ts
// src/indexer/handlers/bet.ts
if (bet.status === REJECTED) return;   // ← 재처리는 여기서 끝난다
// ...전이...
await appendNotification(tx, { ... }); // ← 가드 안쪽. 두 번 실행되지 않는다
```

`handler.type.ts` 의 불변식 2가 **모든 핸들러**에 그것을 요구한다. 지금 컬럼을 파면
*쓰는 코드 없이 선언만 있는 컬럼*이 되는데, `TX_BATCH_STATUSES` 주석이 이미
*"선언만 늘리면 다음 사람이 또 도달 불가능한 상태를 기다린다"* 고 경고한 상황이다.

⚠️ **대가**: 가드 **밖에서** 부르면 재처리 때 줄이 늘어나고, 그것을 막는 장치는 DB 에 없다.
모든 후속 적재 티켓이 지켜야 할 규칙이고, 두 파일(함수 머리말 · 스키마 주석)에 적어 두었다.
(계획서 §7 ①에서 확인받은 사항이다.)

### 2-5. `be/.dependency-cruiser.cjs` — 규칙 1개

§1-2 의 결정을 **사람의 기억이 아니라 CI 가** 지키게 한다.

```js
{
    name: 'notifications-must-stay-leaf',
    severity: 'error',
    from: { path: '^src/notifications/' },
    to: { path: '^src/(modules|indexer|relayer|clients)/' },
}
```

`balance-must-stay-leaf` 를 그대로 베낀 모양이다.

### 2-6. `be/test/notification-log.integration-spec.ts` — 실 DB 스펙

**목을 쓰지 않은 이유**: 완료 기준이 *"알림 **한 줄이 남는다**"* 다. 목은 `create` 가
불렸다는 것만 말해 주고, 표가 실제로 있는지·컬럼 이름이 맞는지·`readAt` 기본값이
무엇인지는 아무것도 확인하지 못한다. `balance-ledger.integration-spec.ts` 와 같은 판단이다.

| 케이스 | 무엇을 고정하나 |
|---|---|
| 호출하면 그 사용자 앞으로 한 줄이 남는다 | **완료 기준 본문** |
| 남의 앞으로는 남지 않는다 | `userId` 가 실제로 갈린다 |
| 새 NFT 실패 줄은 안 읽음이다 | `NFT_GENERATION_FAILED` 타입과 `readAt` 기본값 `NULL`, `createdAt` 자동 채움 |
| 인출 실패도 같은 함수로 적재된다 | `WITHDRAWAL_FAILED` 타입이 공통 함수와 실 DB 적재를 통과 |
| 호출자가 롤백하면 함께 사라진다 | **§2-3 의 계약** |

## 3. 검증 결과 — 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm migrate --name add_notifications` | ✅ `20260922064322_add_notifications` 생성·적용 (개발 DB 5442). 함께 밀려 있던 `20260921120000_betting_event_settled_at_index` 도 적용됨 |
| `pnpm generate` | ✅ Prisma Client 7.9.1 — `tx.notification` 이 타입에 나타남 |
| `pnpm build` (`@app/shared`) | ✅ 최초 및 알림 종류 5종 반영 후 cjs · esm |
| `pnpm --filter be test:e2e -- notification-log` | ✅ 최초 **4 passed / 4 total** (1.128s, 테스트 DB 5443) |
| `pnpm depcruise` | ✅ no violations (444 modules, 1896 dependencies) — 새 leaf 규칙 포함 |
| `pnpm lint` | ✅ shared · be · fe |
| `pnpm typecheck` | ✅ shared · contracts · be · fe |

생성 마이그레이션 SQL (전문):

```sql
CREATE TABLE "notifications" (
    "id" BIGSERIAL NOT NULL,
    "userId" BIGINT NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "targetId" BIGINT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "notifications_userId_id_idx" ON "notifications"("userId", "id" DESC);
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

### 실행하지 못한 검증

- **알림 종류 5종 반영 후 통합 스펙 5건은 재실행하지 못했다.** 현재 셸이 저장소 고정 버전
  Node 22가 아니라 Node 24.18.0이고, 중첩 `pnpm` 이 `ERR_PNPM_UNSUPPORTED_ENGINE` 으로
  테스트 시작 전에 차단했다. 새 타입의 cjs·esm 빌드는 통과했지만, Node 22 환경에서
  `pnpm --filter be test:e2e -- notification-log` 재확인이 필요하다.
- **전체 스위트(`pnpm test`)를 돌리지 않았다.** 최초 구현은 `depcruise`·`typecheck`·신규
  스펙으로 검증했고, 추가 요구사항은 공통 문자열 유니온과 문서·스펙 입력값만 바꿨다.
  Node 버전을 바로잡은 뒤 위 알림 통합 스펙을 우선 재확인한다.
- **체인 경계 스펙(`CHAIN_E2E_*`)은 환경변수 미설정으로 건너뛰었다.** 이 티켓과 무관한
  상시 스킵이다.

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 완료 기준은 전부 채웠다

> 마이그레이션이 적용되고, 적재 서비스를 호출하면 해당 사용자 앞으로 알림 한 줄이 남는다.

| 조각 | 상태 |
|---|---|
| 마이그레이션이 적용되고 | ✅ 개발 DB(5442) · 테스트 DB(5443) 모두 적용 |
| 적재 서비스를 호출하면 | ✅ `appendNotification()` |
| 해당 사용자 앞으로 한 줄이 남는다 | ✅ 스펙 1·2번 |

### 4-2. 🔴 이 표는 지금 **아무도 쓰지 않는다**

프로덕션 호출자가 0개다. `-871`·`-872`·`-874`·`-892`·`-893` 이 붙기 전까지 이 표는
**영원히 비어 있고**, `-876`·`-877` 이 붙기 전까지 **읽을 길도 없다.**

의도한 상태이고(티켓이 경계를 명시했다) `balance/ledger.ts` 의 `grantSoft`·`clawbackSoft`
가 한동안 겪은 것과 같다 — 그 함수들도 *"이 스펙이 유일한 호출자"* 인 구간이 있었다.

⚠️ 다만 **그 구간이 길어지면 위험이 생긴다.** 실사용 경로 없이 계약만 굳으면, 막상 붙일 때
모양이 안 맞는 것이 그제야 드러난다. `-871`·`-872`·`-874`·`-892`·`-893` 을 이어서
붙이는 것이 좋다.

### 4-3. 다음 티켓이 받게 될 제약

| 티켓 | 이 티켓이 넘긴 것 |
|---|---|
| `-871`·`-874` | **상태 가드 안쪽에서 불러야 한다.** 중복을 막는 장치가 DB 에 없다 (§2-4) |
| `-892` | 인출 원장이 실제 `FAILED` 로 확정되는 `restore()` 안에서 적재한다. 성패 불명인 `REQUESTED` 에는 남기지 않는다 |
| `-893` | `GENERATING → FAILED` 실제 전이에만 적재한다. 반복 폴링과 고아 정리에서도 중복되지 않아야 한다 |
| `-874` | 베팅자 N명에게 넣는 모양(`createMany` vs 루프)은 **그 티켓이 정한다.** 지금은 단건 함수뿐이다 |
| `-876` | `targetId` 를 **`type` 으로 분기해** 조인할 표를 골라야 한다 (§1-4) |
| `-876` | 안 읽음 개수는 `readAt IS NULL` 집계다. ⚠️ **`readAt` 은 인덱스에 없다** — 사용자당 행 수가 작아 지금은 문제가 아니지만, 실제 쿼리 모양을 보고 부분 인덱스가 필요한지 판단해야 한다 |
| `-876`·`-877` | 컨트롤러는 **`src/modules/notifications/` 에 둔다.** leaf 폴더에 넣지 않는다 (§1-2) |
| `-880`·`-881` | **문구는 FE 가 만든다.** 응답에 완성된 문장이 오지 않는다 (§2-1) |

### 4-4. 보고만 하고 고치지 않은 것

`pnpm migrate` 실행 시 **이전 티켓의 마이그레이션 하나가 개발 DB 에 밀려 있었다** —
`20260921120000_betting_event_settled_at_index`. 이 티켓의 마이그레이션보다 먼저
적용됐다. 정상 동작이고(`migrate dev` 가 밀린 것부터 순서대로 적용한다) 이 티켓이
만든 상황이 아니라 **기록만 남긴다.**
