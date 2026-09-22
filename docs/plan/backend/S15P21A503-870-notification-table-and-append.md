# [S15P21A503-870] 알림 테이블과 적재 서비스 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-870](https://ssafy.atlassian.net/browse/S15P21A503-870) |
| 제목 | [BE] 알림 테이블과 적재 서비스 구현 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-870-notification-table-and-append` (`develop` 기준) |
| 티켓 담당 | 이정태 |
| 이 티켓이 막고 있는 것 | [`-871`](https://ssafy.atlassian.net/browse/S15P21A503-871) 베팅 거절 적재 · [`-872`](https://ssafy.atlassian.net/browse/S15P21A503-872) 충전 실패 적재 · [`-874`](https://ssafy.atlassian.net/browse/S15P21A503-874) 이벤트 취소 적재 · [`-876`](https://ssafy.atlassian.net/browse/S15P21A503-876) 목록 조회 API · [`-877`](https://ssafy.atlassian.net/browse/S15P21A503-877) 읽음 처리 API · [`-892`](https://ssafy.atlassian.net/browse/S15P21A503-892) 인출 실패 적재 · [`-893`](https://ssafy.atlassian.net/browse/S15P21A503-893) NFT 이미지 생성 실패 적재 |

**완료 기준(티켓 원문)**

> 마이그레이션이 적용되고, 적재 서비스를 호출하면 해당 사용자 앞으로 알림 한 줄이 남는다.

**범위 선언(티켓 원문)**

> 적재 지점을 붙이는 일은 별도 티켓이다 — 여기서는 **저장할 자리와 부를 함수까지만** 만든다.

---

## 1. 왜 이 작업이 필요한가

**이 저장소에 알림 인프라가 하나도 없다.** `be`·`fe`·`docs` 전체에서 `notification` 을
검색하면 0건이다. 그래서 지금은 사용자가 자기에게 일어난 일을 **화면을 다시 열어 봐야만**
안다. 기존 계획서들이 같은 지점을 반복해서 적어 두었다.

| 문서 | 적어 둔 내용 |
|---|---|
| `S15P21A503-196-settlement-claim-api.md` | *"정산 확정 알림이 없다 — 사용자가 알 방법은 목록을 다시 여는 것뿐이다"* |
| `S15P21A503-760-nft-mint-api.md` | *"🔴 알림 인프라가 없다 — `NOTI_ADAPTER` 가 `env.schema.ts` 에 **값으로만** 있고 포트·어댑터·모듈이 하나도 없다"* |
| `S15P21A503-804-chatbot-my-raffles-answer.md` | *"그 사이 사용자에게 알림이 가지 않는다"* |

에픽 `-869` 가 그 구멍을 메우는 묶음이고, **이 티켓이 그 묶음의 바닥돌**이다.
아래 일곱 티켓이 전부 이 티켓의 테이블과 함수를 전제로 쓰여 있다.

```text
                     ┌──────────────────────────────────────────────┐
  -870 (이 티켓)      │  notifications 표 + appendNotification()      │
                     └───────┬───────────────────────┬──────────────┘
                   쓰는 쪽    │                        │   읽는 쪽
        ┌───────────┬────────┬────────┬────────┐        │
      -871         -872     -892     -874     -893   -876 / -877
   베팅 거절      충전 실패  인출 실패  이벤트 취소  NFT 생성 실패  목록 / 읽음
  (릴레이어·      (충전 워커) (인출 서비스) (인덱서)  (NFT 워커)       │
   인덱서)                                                          ▼
                                                           -879·-880·-881 (FE)
```

**지금 정하지 않으면 나중에 고칠 수 없는 것**이 하나 있다 — 적재 함수를 **어디에 두느냐**다.
아래 §4-2 가 그 이유다. 컬럼은 마이그레이션으로 고칠 수 있지만, 위치를 잘못 잡으면
`-872` 가 **컴파일조차 되지 않는다.**

## 2. 현재 상태

### 있는 것 — 그대로 베낄 선례가 둘 있다

**① `src/balance/ledger.ts` — "여러 층에서 부르는 DB 쓰기"의 선례**

이 파일의 머리말이 이 티켓이 필요로 하는 성질을 그대로 적어 두었다.

> 이 모듈은 leaf 다. `modules/` · `indexer/` · `relayer/` 가 모두 이것을 부르므로, 반대로 이
> 모듈은 그 어느 것도 import 하지 않는다. (…) Nest provider 가 아닌 **평범한 함수**인 이유도
> 같다 — 인덱서 핸들러에서도 불려야 한다. 모든 함수가 호출자의 `tx` 를 받아 **그 트랜잭션
> 안에서** 실행된다. 자기 트랜잭션을 열지 않는다.

실제 import 하는 곳이 14군데이고, 세 층에 고루 퍼져 있다.

| 층 | 파일 |
|---|---|
| `modules/` | `bets.service.ts` · `point-transactions.service.ts` · `charge-mint.worker.ts` · `charge-recovery.service.ts` · `withdrawals.service.ts` · `users.service.ts` |
| `indexer/` | `handlers/bet.ts` · `handlers/claim.ts` · `handlers/withdraw.ts` · `mint-finality.service.ts` |
| `relayer/` · `reorg/` · `reconcile/` | 각 1 |

**② `event_comments` — 가장 최근에 추가된 사용자 소유 오프체인 표**

`schema.prisma` 의 `EventComment` 와 `20260917043327_event_comments/migration.sql` 이
컬럼 타입·인덱스·FK 정책의 모양을 그대로 보여 준다. 이 티켓의 표는 그것과 거의 같은 꼴이다.

### 없는 것

- `notifications` 표 · Prisma 모델 · 마이그레이션
- 적재 함수, 알림 종류 상수
- 알림 조회 API, FE 어댑터 (전부 `-876` 이후)

### ⚠️ `NOTI_ADAPTER` 는 이 티켓과 무관하다

`common/config/env.schema.ts` 에 `NOTI_ADAPTER` 값이 있지만 **포트도 어댑터도 없는 빈
껍데기**다(`-760` 계획서가 확인). 그것은 *"바깥으로 밀어 보내는 알림"*(메일·푸시)의 자리이고,
이 에픽은 *"DB 에 쌓고 화면이 끌어가는 알림"* 이다. **건드리지 않는다.**

## 3. 판단이 갈리는 지점 — 결정과 근거

### 3-1. 적재 함수를 `src/modules/notifications/` 에 두면 안 된다 🔴

`.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 `src/modules/A` → `src/modules/B`
import 를 **error 로 막는다**(CI 의 `pnpm depcruise`).

`-872` 의 호출 지점은 `src/modules/point-transactions/charge-mint.worker.ts` 다. 알림 함수가
`src/modules/notifications/` 에 있으면 그 import 가 **규칙 위반**이 되어 `-872` 는 시작부터
막힌다. 표를 만든 뒤에 알게 되면 파일을 통째로 옮기고 마이그레이션 이력만 남는다.

→ **`src/notifications/notification-log.ts` 에 평범한 함수로 둔다.** `src/balance/` 와 같은
층위다. 나중에 `-876`·`-877` 이 만들 컨트롤러는 `src/modules/notifications/` 에 두면 되고,
`modules/` → `notifications/` 방향은 규칙에 걸리지 않는다(`balance` 와 같다).

함께 `.dependency-cruiser.cjs` 에 `notifications-must-stay-leaf` 규칙을 추가한다 —
`balance-must-stay-leaf` 와 같은 모양이고, 이 결정을 **CI 가 지키게** 한다. 6줄이다.

### 3-2. 읽음 여부는 `boolean` 이 아니라 `readAt DateTime?` 이다

`isRead` 로 두면 *"언제 읽었나"* 가 사라진다. `readAt` 은 두 질문에 다 답하고,
`IS NULL` 이 곧 안 읽음이라 `-876` 의 안 읽음 개수 집계가 그대로 나온다.
`event_comments.deletedAt` 과 같은 방식이다.

### 3-3. `targetId` 는 NOT NULL 로 둔다

현재 확정된 종류 다섯이 전부 대상을 갖는다 — 베팅 id · 충전/인출 원장 id · 이벤트 id ·
NFT 발행 id.
나중에 대상 없는 종류(공지 등)가 생기면 `DROP NOT NULL` 한 줄이면 되지만,
반대로 나중에 NOT NULL 을 **붙이려면 백필이 먼저**다. 싼 쪽이 NOT NULL 이다.

### 3-4. 중복 방지 유니크 키를 **만들지 않는다**

`-871`·`-874` 는 같은 로그의 재처리를, `-892`·`-893` 은 반복 복구·폴링을 견뎌야 한다.
그래서 `dedupeKey @unique` 를 지금 넣고 싶어지지만, **이 저장소는 그 성질을 유니크 키가
아니라 실제 상태 전이 가드로 얻는다.**

```ts
// src/indexer/handlers/bet.ts
if (bet.status === REJECTED) { /* 이미 처리됨 — 여기서 끝낸다 */ }
```

알림 적재는 그 가드를 **통과한 안쪽**에 놓이므로 재처리해도 두 번 실행되지 않는다.
`handler.type.ts` 의 불변식 2가 모든 핸들러에 그것을 요구하고 있다.

지금 넣으면 **쓰는 코드 없이 선언만 있는 컬럼**이 된다 — `TX_BATCH_STATUSES` 주석이
*"선언만 늘리면 다음 사람이 또 도달 불가능한 상태를 기다린다"* 고 경고한 그 상황이다.
→ **넣지 않는다.** 후속 적재 티켓이 상태 가드로 부족하다고 판단하면 그때 추가한다
(아래 §7 열린 질문 ①).

### 3-5. 사유 문자열(`failReason`) 칸을 만들지 않는다

`-871` 의 원문이 *"사유 구분이 **필요하면** `failReason` 을 함께 싣는다"* — 조건부다.
필요 여부를 판단하는 것은 `-871` 이고, 그 판단 전에 칸을 파면 §3-4 와 같은 일이 된다.

## 4. 무엇을 할 것인가 — 파일 단위

### 4-1. `packages/shared/src/notifications.ts` (신규)

```ts
export const NOTIFICATION_TYPES = [
  'BET_REJECTED',      // -871
  'CHARGE_FAILED',     // -872
  'WITHDRAWAL_FAILED', // -892
  'EVENT_CANCELLED',   // -874
  'NFT_GENERATION_FAILED', // -893
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
```

`packages/shared/src/index.ts` 에 재수출을 추가한다.

**왜 `be` 가 아니라 `shared` 인가** — FE 티켓 `-880`(알림함 UI)·`-881`(토스트)이 종류별로
다른 문구·아이콘을 그려야 하므로 값을 양쪽이 함께 쓴다. `NFT_MINT_STATUSES` 가
*"FE 가 화면에 보여줘야 하면 공용"* 기준으로 여기 있는 것과 같다.

**왜 다섯 값인가** — 에픽의 적재 티켓이 다섯 개로 확정됐다. 기존 세 경로에 사용자 요구로
인출 실패(`-892`)와 NFT 이미지 생성 실패(`-893`)가 추가됐다. 그 밖의 값은 미리 넣지 않는다.

### 4-2. `be/src/notifications/notification-log.ts` (신규)

```ts
export async function appendNotification(
  tx: Prisma.TransactionClient,
  input: { userId: bigint; type: NotificationType; targetId: bigint },
): Promise<void>
```

- Nest provider 가 아닌 **평범한 함수**다 — 인덱서 핸들러에서도 불려야 한다.
- **자기 트랜잭션을 열지 않는다.** 호출자의 `tx` 안에서 실행된다. 그래야 *"베팅을 REJECTED 로
  바꾸는 것"* 과 *"알림을 남기는 것"* 이 한 덩어리로 성공하거나 한 덩어리로 실패한다.
- `PrismaService` 는 `Prisma.TransactionClient` 에 구조적으로 대입되므로, 트랜잭션 밖
  호출자는 `prisma` 를 그대로 넘기면 된다.

### 4-3. `be/prisma/schema.prisma` — `Notification` 모델 추가

```prisma
model Notification {
  id       BigInt @id @default(autoincrement())
  userId   BigInt
  type     String @db.VarChar(40)
  targetId BigInt

  readAt    DateTime? @db.Timestamptz(3)
  createdAt DateTime  @default(now()) @db.Timestamptz(3)

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, id(sort: Desc)])
  @@map("notifications")
}
```

`User` 모델에 `notifications Notification[]` 관계 필드를 추가한다.

| 결정 | 근거 |
|---|---|
| `onDelete: Cascade` | e2e 42개 파일이 `prisma.user.deleteMany` 로 사용자를 직접 지운다. 기본값(`Restrict`)이면 알림을 만든 스펙이 전부 FK 위반으로 깨진다 — `EventComment.user` 주석이 예고한 함정 |
| `@@index([userId, id(sort: Desc)])` | `-876` 의 *"내 알림 최신순"* 과 안 읽음 개수(`userId` 접두)를 한 인덱스가 덮는다. `id` 가 BIGSERIAL 이라 `id DESC` 가 곧 최신순이다 (`event_comments` 와 동일) |
| `type` 이 `VarChar` | ERD v4.3 의 규칙 — 이 스키마는 Prisma enum 도 CHECK 도 쓰지 않는다. **오타를 막는 곳은 §4-1 의 상수 파일뿐이다** |
| 모든 시각 `Timestamptz(3)` | 스키마 머리말 규칙 |

### 4-4. `be/prisma/migrations/<타임스탬프>_add_notifications/migration.sql` (생성물)

`pnpm migrate` 가 만든다. 손으로 쓰지 않는다.

### 4-5. `be/.dependency-cruiser.cjs` — leaf 규칙 1개 추가

`balance-must-stay-leaf` 바로 아래에 같은 모양으로 `notifications-must-stay-leaf` 를 넣는다.
§3-1 의 결정을 CI 가 지키게 하는 것이 목적이다.

### 4-6. `be/test/notification-log.integration-spec.ts` (신규)

완료 기준을 **글자 그대로** 확인하는 스펙이다. `balance-ledger.integration-spec.ts` 와 같이
실 DB(`db-test`, 5443)에 붙는다 — 목으로는 *"한 줄이 남았다"* 를 볼 수 없다.

| 확인 | 방법 |
|---|---|
| 한 줄이 남는다 | 호출 후 `notification.findMany({ where: { userId } })` 가 1건 |
| 그 사용자 앞으로 남는다 | 다른 사용자로 조회하면 0건 |
| 기본값이 안 읽음이다 | `readAt === null` |
| 새 종류도 공통 함수로 적재된다 | `WITHDRAWAL_FAILED`·`NFT_GENERATION_FAILED` 가 타입 검사와 실 DB 적재를 통과 |
| 호출자 트랜잭션에 묶인다 | 롤백하는 `$transaction` 안에서 부르면 0건 |

### 4-7. `be/src/modules/README.md` — 손대지 않는다

이 티켓은 `modules/` 에 아무것도 만들지 않는다. 문서 갱신은 컨트롤러가 생기는
`-876` 의 몫이다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. shared 상수 추가 | `pnpm build`(= `@app/shared` 빌드)가 통과 |
| 2. 스키마 + 마이그레이션 | `pnpm migrate` 실행 → `migrations/` 에 SQL 1개 생성, 개발 DB(5442)에 적용 |
| 3. Prisma Client 재생성 | `pnpm generate` → `tx.notification` 이 타입에 나타난다 |
| 4. 적재 함수 | `pnpm --filter be test:e2e -- notification-log` → §4-6 다섯 항목 통과 (테스트 DB 5443 에는 `db-sync.mts` 가 마이그레이션을 자동 적용) |
| 5. 모듈 경계 | `pnpm depcruise` → 0 error (새 leaf 규칙 포함) |
| 6. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

> 순서를 지킨다 — **`pnpm migrate` → `pnpm generate`** (CLAUDE.md §7).

## 6. 하지 않을 것

- **적재 지점을 붙이지 않는다.** `relayer.service.ts` · `indexer/handlers/bet.ts` ·
  `charge-mint.worker.ts` · `withdrawals.service.ts` · `nft-generation.worker.ts` 는 **한 줄도
  바뀌지 않는다.** 티켓 원문이 명시한 경계다(`-871`·`-872`·`-874`·`-892`·`-893`).
- **조회·읽음 처리 API 를 만들지 않는다.** 컨트롤러·DTO·모듈 등록 전부 `-876`·`-877` 이다.
- **중복 방지 유니크 키를 만들지 않는다** (§3-4).
- **사유·본문 문자열 칸을 만들지 않는다** (§3-5). 문구는 종류로부터 FE 가 만든다.
- **여러 건 한꺼번에 넣는 함수를 만들지 않는다.** `-874` 가 N명에게 넣어야 하지만, 필요한
  모양(`createMany` 인지 루프인지)은 그 티켓이 정한다. 지금 만들면 호출자 없는 함수가 된다.
- **`NOTI_ADAPTER` · 포트 · 어댑터를 만들지 않는다** (§2 ⚠️).
- **읽지 않은 알림의 부분 인덱스를 만들지 않는다.** `[userId, id DESC]` 가 이미 `userId` 로
  좁힌다. 실제 쿼리 모양은 `-876` 이 정한다.
- **시드(`prisma/seed.ts`)에 알림을 넣지 않는다.** 화면이 없어서 확인할 곳이 없다.

## 7. 열린 질문 — 착수 전 확인 완료 (2026-09-22)

**① 중복 방지 유니크 키 — 지금 넣을까, 후속 적재 티켓에 넘길까**

§3-4 의 결론은 *"넘긴다"* 였다. 근거는 인덱서 핸들러의 기존 멱등성 장치(상태 가드)가 이미
그 성질을 준다는 것이고, 대가는 **후속 적재 티켓이 판단을 뒤집으면 마이그레이션이 하나 더
생긴다**는 것이다. 지금은 표가 비어 있어 그 추가 마이그레이션은 안전하다(백필 없음).

→ ✅ **결정: 넣지 않는다.** §3-4 대로 진행한다.

**② 알림 종류 상수를 `@app/shared` 에 두는 것이 맞나**

`be` 안에만 둘 수도 있었다. 공용으로 올린 근거는 FE `-880`·`-881` 이 종류별로 다른 문구를
그려야 한다는 것인데, **FE 티켓 본문이 그것을 명시하지는 않았다.**

→ ✅ **결정: `@app/shared` 에 둔다.** §4-1 대로 진행한다.
즉 **문구 조립은 FE 몫**이고, `-876` 은 종류·대상 id 만 내려 준다.

**③ 티켓 담당자가 이정태 님이다**

→ ✅ **결정: 그대로 진행한다.** 상태는 `진행 중` 으로 옮겨 두었다.

**④ 인출 실패와 NFT 이미지 생성 실패도 알림 종류에 포함할까 (2026-09-22 추가)**

두 실패 모두 사용자가 비동기 처리 결과를 화면을 다시 열지 않고 알아야 한다. 실제 적재 경로는
서로 다른 코드와 완료 기준을 가지므로 `-892`·`-893` 별도 티켓으로 분리했고, `-870` 은 두
티켓이 사용할 공통 타입만 먼저 제공한다.

→ ✅ **결정: `WITHDRAWAL_FAILED`·`NFT_GENERATION_FAILED` 를 공통 목록에 추가한다.**
