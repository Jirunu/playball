# [S15P21A503-893] NFT 이미지 생성 실패 알림 적재 경로 연결 — 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-893](https://ssafy.atlassian.net/browse/S15P21A503-893) — [BE] NFT 이미지 생성 실패 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 선행(blocked by) | [S15P21A503-870](https://ssafy.atlassian.net/browse/S15P21A503-870) — 알림 테이블·적재 서비스 (완료) |
| 브랜치 | `feature/S15P21A503-893-nft-generation-failed-notification` |
| 담당 | Jira 담당자는 이정태. 이번 작업은 사용자 요청으로 이 세션에서 진행한다 |

**완료 기준 (티켓 원문)**

> NFT 이미지 생성이 `FAILED` 로 확정되면 해당 사용자 앞으로 알림 한 줄이 남고, 성공하거나
> 이미 처리된 건에는 중복 알림이 남지 않는다.

---

## 1. 왜 이 작업이 필요한가

NFT 카드 생성은 **사용자가 결과를 기다리는 비동기 작업**이다. 사진을 올리면 그 요청은
`GENERATING` 행 하나만 남기고 즉시 끝나고(GPU 는 202 를 준다), 실제 결과는
`NftGenerationWorker` 가 주기적으로 폴링해 가져온다. 화면은 그 사이 *"만드는 중"* 을 보여준다.

**그런데 실패하면 아무 말도 가지 않는다.** 워커가 행을 `FAILED` 로 닫아도 그 사실이 사용자에게
전달되는 통로가 없다. 사용자는 상태 조회 화면을 **직접 다시 열기 전까지** 자기 카드가 만들어지지
않았다는 것을 모른다. 사진을 올리고 다른 화면으로 넘어간 사람은 영영 모른 채로 남는다.

게다가 이 실패는 **사용자가 행동해야 풀린다.** 우리는 원본 사진을 DB 에 두지 않아
([-759](https://ssafy.atlassian.net/browse/S15P21A503-759)) **재시도를 서버가 대신 할 수
없다** — 다시 올리는 것은 사용자만 할 수 있다. 알릴 이유가 그만큼 크다.

[-870](https://ssafy.atlassian.net/browse/S15P21A503-870)이 `notifications` 표와
`appendNotification()` 을 만들며 `NFT_GENERATION_FAILED` 종류를 미리 선언하고
*"부르는 사람은 각 티켓이 붙인다"* 고 경계를 그었다. 이 티켓이 그 호출자를 붙인다 —
[-871](https://ssafy.atlassian.net/browse/S15P21A503-871)(베팅 거절)·
[-872](https://ssafy.atlassian.net/browse/S15P21A503-872)(충전 실패)·
[-892](https://ssafy.atlassian.net/browse/S15P21A503-892)(인출 실패)·
[-874](https://ssafy.atlassian.net/browse/S15P21A503-874)(이벤트 취소)에 이은 **다섯 번째이자
마지막 적재 지점**이다.

## 2. 현재 상태 — 무엇이 있고 무엇이 없는가

### 2-1. 있는 것

| 것 | 위치 |
|---|---|
| `notifications` 표 · `NFT_GENERATION_FAILED` 종류 | [`packages/shared/src/notifications.ts`](../../../packages/shared/src/notifications.ts), `be/prisma/schema.prisma` |
| `appendNotification(tx, { userId, type, targetId })` | [`be/src/notifications/notification-log.ts`](../../../be/src/notifications/notification-log.ts) |
| 생성 워커 (이 티켓의 유일한 수정 대상) | [`be/src/modules/nft/nft-generation.worker.ts`](../../../be/src/modules/nft/nft-generation.worker.ts) |
| 단위 스펙 · 실 DB 스펙 | `be/src/modules/nft/nft-generation.worker.spec.ts`, `be/test/nft-generation.integration-spec.ts` |

`notifications/` 는 leaf 라 `modules/nft/` 에서 부르는 방향은 `.dependency-cruiser.cjs` 가
허용한다 (`notifications-must-stay-leaf` 는 반대 방향만 막는다). -872·-892 가 같은 층
(`modules/point-transactions/`)에서 이미 확인했다.

### 2-2. 🔴 `FAILED` 로 확정되는 지점은 워커 안에 **네 갈래**다

티켓이 열거한 네 가지가 코드에서는 **메서드 두 개**로 갈린다. 이 구분이 이 티켓의 구현 모양을
결정한다.

| # | 갈래 | 코드 위치 | 전이 문장 |
|---|---|---|---|
| ① | GPU 가 `FAILED` 를 줬다 | `collectResults` → `fail()` | `updateMany({ where: { id, status: GENERATING } })` |
| ② | 결과가 data URI 형식이 아니다 | `collectResults` → `fail()` | 〃 |
| ③ | 상한(기본 180초) 초과 — PENDING 또는 GPU 무응답 | `collectResults` → `fail()` | 〃 |
| ④ | 고아 행(`gpuJobId = NULL`) 정리 | `failOrphans()` | `updateMany` **한 문장, 여러 행** |

①②③ 은 `fail(id, reason)` 한 곳으로 모이므로 **알림 호출도 그 한 곳에 붙는다.**
④ 만 모양이 다르다 — 행을 하나씩 돌지 않고 조건에 맞는 행을 한 문장으로 닫는다.

### 2-3. 🔴 없는 것 ① — `userId` 를 들고 있지 않다

```ts
const POLL_SELECT = { id: true, gpuJobId: true, createdAt: true } as const;
```

조회 패스는 `userId` 를 읽지 않는다. 알림은 *"누구에게"* 가 필수라 이 칸이 필요하다.
`BigInt` 한 칸이고 이미 그 행을 읽고 있으므로 **쿼리는 늘지 않는다** (🔴 `Bytes` 는 여전히
넣지 않는다 — 스펙이 그것을 회귀로 잡고 있다).

고아 정리(④)는 더하다. `updateMany` 는 **갱신한 행을 돌려주지 않아** 누구를 닫았는지조차 모른다.

### 2-4. 🔴 없는 것 ② — 전이와 알림을 묶을 트랜잭션

지금 워커에는 `$transaction` 이 한 번도 나오지 않는다. 전이 문장 하나가 곧 원자 단위였기
때문이다. 알림이 붙으면 **전이와 알림이 한 덩어리로 성공하거나 한 덩어리로 실패해야 한다** —
`notification-log.ts` 가 *"자기 트랜잭션을 열지 않는다"* 고 적은 이유이고, -872·-892·-874 가
전부 `$transaction` 안에서 부른다.

### 2-5. 중복 방지 장치는 **이미 있다**

-874 는 가드를 새로 만들어야 했지만 이 티켓은 다르다. 네 갈래 모두 **조건부 전이**다.

```ts
// fail() — ①②③
const moved = await tx.nftMint.updateMany({ where: { id, status: GENERATING }, ... });
if (moved.count > 0) { /* 실제로 바꾼 건에만 */ }
```

`status: GENERATING` 조건이 *"이미 누가 닫았으면 0 건"* 을 보장한다. 워커는 몇 초마다 다시
도는데, 한 번 `FAILED` 가 된 행은 **다음 틱의 후보 조회(`where: { status: GENERATING }`)에
아예 들어오지 않는다.** 성공(`DECIDING`)한 행도 마찬가지다.

→ **알림을 `count > 0` 안쪽에 넣기만 하면 완료 기준 후반부가 그대로 채워진다.**
`appendNotification` 은 중복을 막지 않으므로(-870 경고) **바깥에 놓는 순간 폴링 주기마다
줄이 늘어난다.** 이것이 이 티켓에서 가장 조심할 한 곳이다.

### 2-6. 사용자당 중복도 구조적으로 없다

`nft_mints_user_active_unique`(`WHERE status IN ('GENERATING','DECIDING')`)가 **사용자당 진행
중인 발행을 하나로** 묶는다. 한 틱에 같은 사용자의 행이 둘 잡힐 수 없다.

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `be/src/modules/nft/nft-generation.worker.ts` (프로덕션, 유일)

**(a) `POLL_SELECT` 에 `userId` 를 더한다**

```ts
const POLL_SELECT = { id: true, userId: true, gpuJobId: true, createdAt: true } as const;
```

**(b) `fail()` 이 `userId` 를 받아 트랜잭션 안에서 알림까지 남긴다 — ①②③**

```ts
private async fail(id: bigint, userId: bigint, reason: string): Promise<boolean> {
  return this.prisma.$transaction(async (tx) => {
    const moved = await tx.nftMint.updateMany({
      where: { id, status: GENERATING },
      data: { status: FAILED, generationFailReason: reason.slice(0, FAIL_REASON_MAX) },
    });
    if (moved.count === 0) return false;          // ← 🔴 알림의 유일한 중복 방지 장치

    await appendNotification(tx, {
      userId,
      type: 'NFT_GENERATION_FAILED',
      targetId: id,                                // nft_mints.id (-870 의 표)
    });
    this.logger.log(...);
    return true;
  });
}
```

호출부 세 곳은 `row.userId` 를 넘기는 것만 바뀐다.

**(c) `failOrphans()` 를 `updateManyAndReturn` 으로 바꾼다 — ④**

```ts
const closed = await tx.nftMint.updateManyAndReturn({
  where: { status: GENERATING, gpuJobId: null, createdAt: { lt: threshold } },
  data: { status: FAILED, generationFailReason: '생성 요청이 접수되지 못했다 (job_id 없음)' },
  select: { id: true, userId: true },           // ← 실제로 닫은 행만 돌아온다
});

if (closed.length > 0) {
  await tx.notification.createMany({
    data: closed.map((row) => ({
      userId: row.userId, type: 'NFT_GENERATION_FAILED', targetId: row.id,
    })),
  });
}
```

`updateManyAndReturn` 은 **갱신한 행을 그대로 돌려준다.** 조건부 전이라는 성질을 유지한 채
(= 다른 틱이 먼저 닫은 행은 애초에 목록에 없다) 대상자를 얻는 유일한 방법이고,
`bets.service.ts` 가 이미 같은 이유로 쓰고 있다(Prisma 7, PostgreSQL 에서 지원).

**대안을 버린 이유** — *"조회 → 행별 전이"* 로 바꾸면 한 문장이던 정리가 N+1 이 되고,
읽고-나서-쓰는 창이 새로 생긴다.

**(d) 복수 적재는 `createMany` 를 직접 쓴다**

-874 가 같은 판단을 했다(확정 베팅자 전원). 고아가 여럿일 때 `appendNotification` 을 루프로
부르면 `INSERT` 가 사람 수만큼 왕복한다. -870 문서가 `appendNotification` 을 *"유일한 함수"*
라고 적은 문장은 -874 에서 이미 깨졌고, **여기서 다시 되돌리는 것이 오히려 일관성을 해친다.**

### 3-2. `be/src/modules/nft/nft-generation.worker.spec.ts` (단위, 목)

목 `prisma` 에 `$transaction`·`updateManyAndReturn`·`notification.createMany` 를 더하고
`Step` 유니온에 알림 걸음을 추가한다. 폴 행에는 `userId` 를 싣는다.

| 추가할 검사 | 보는 것 |
|---|---|
| GPU `FAILED` 로 닫으면 그 사용자에게 한 줄 남는다 | `{ userId, type, targetId }` 세 칸 |
| data URI 위반·상한 초과에서도 남는다 | ②③ 경로 |
| 🔴 `DECIDING` 으로 성공한 건에는 남기지 않는다 | **완료 기준 전반부의 반대쪽** |
| 🔴 전이가 0건이면(`updateCount = 0`) 알림도 0건 | **중복 방지 장치 그 자체** |
| 고아 정리가 닫은 행 수만큼 남는다 | `createMany` 인자 |
| 🔴 고아 정리가 0건이면 빈 `createMany` 를 쏘지 않는다 | |

### 3-3. `be/test/nft-generation.integration-spec.ts` (실 DB)

기존 케이스에 단언을 붙인다. **새 픽스처를 만들지 않는다.**

- `'🔴 상한을 넘긴 고아 행을 FAILED 로 닫는다'` → `notifications` 에 1줄
  (`type = NFT_GENERATION_FAILED`, `targetId = mintId`, `readAt = null`)
- `'🔴 두 번째 틱은 아무것도 하지 않는다 — 멱등'` → 성공 건에는 **0줄**
- 신규 1건: 고아를 닫은 뒤 **틱을 한 번 더 돌려도 1줄 그대로** ← 완료 기준 후반부

### 3-4. 바꾸지 않는 것

마이그레이션 없음(`NFT_GENERATION_FAILED` 는 -870 이 이미 선언했다). `packages/shared` 변경
없음. 새 파일·새 의존성 없음. `appendNotification` 시그니처 변경 없음.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 실패 확정 시 해당 사용자에게 한 줄 남는다 | `pnpm --filter be test:e2e "nft-generation.integration"` — 실 DB |
| 2 | 성공·이미 처리된 건에는 남지 않는다 | 같은 스펙 (멱등 케이스 + 두 번째 틱) |
| 3 | 네 갈래 전부와 가드 안쪽 여부 | `pnpm --filter be test "nft-generation.worker"` — 목 검사 6건 |
| 4 | 모듈 경계 | `pnpm depcruise` — `notifications-must-stay-leaf` 위반 0 |
| 5 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |

## 5. 하지 않을 것

- **민팅(체인 전송) 실패에 알림을 붙이지 않는다.** `mintFailReason` 축은 생성 이후 구간이고
  티켓이 말한 *"이미지 생성"* 이 아니다. 종류도 따로 없다
- **만료 배치(-763)·환불 경로에 붙이지 않는다.** `DECIDING` 에서 30분 무결정으로 폐기되는 것은
  사용자 자신의 미결정이지 실패가 아니다
- **알림 조회 API·화면을 만들지 않는다** — [-876](https://ssafy.atlassian.net/browse/S15P21A503-876)·[-880](https://ssafy.atlassian.net/browse/S15P21A503-880)
- **실패 사유(`generationFailReason`)를 알림에 싣지 않는다.** -870 결정대로 `type` + `targetId`
  만 남긴다. 그 칸은 스키마가 *"사용자에게 그대로 보여주는 문구가 아니다"* 라고 못 박았다
- **재시도를 넣지 않는다.** 사진이 DB 에 없다 — 이 티켓이 바꿀 수 있는 사실이 아니다
- **`notifications` 에 유니크 제약을 만들지 않는다.** -870 의 결정을 뒤집지 않는다

## 6. 열린 질문 — 확인이 필요하다

> **결정됨 (사용자 확인, 2026-09-22)** — ① **A: 워커 밖(`handOffToGpu`)에는 붙이지 않는다** ·
> ② **A: `updateManyAndReturn` + `createMany`** · ③ **A: `$transaction` 으로 전이와 알림을
> 묶는다.** 아래는 그 판단의 근거를 남겨 둔 것이다.

### ① 🔴 업로드 요청이 그 자리에서 실패시키는 건에도 알림을 남길 것인가

워커 밖에 `GENERATING → FAILED` 가 한 곳 더 있다 —
[`nft-mints.service.ts`](../../../be/src/modules/nft/nft-mints.service.ts) 의 `handOffToGpu`.
**GPU 가 생성 요청 자체를 받지 못한 경우**다.

| 안 | 내용 |
|---|---|
| **A (권장)** | 붙이지 않는다. 티켓이 *"생성 워커가 ~ 확정하는 지점"* 이라고 범위를 그었다 |
| B | 붙인다. 사용자 입장에서는 똑같이 "카드가 안 만들어진 실패" 다 |

**A 를 권하는 이유** — 그 경로는 **사용자의 업로드 요청 안에서 동기적으로** 터지고
`502 NFT_GENERATION_UNAVAILABLE` + *"잠시 뒤 사진을 다시 올려 주세요"* 를 그 자리에서 돌려준다.
사용자는 화면에서 이미 실패를 봤다. 여기에 알림까지 남기면 **한 사건에 즉시 오류 + 알림 배지가
겹친다.** -874 에서 *"한 사람이 같은 사건으로 알림 두 개를 받는다"* 를 피한 것과 같은 판단이다.

**A 의 대가** — 응답을 받기 전에 브라우저를 닫은 사람은 그 실패를 모른다. (다만 그 사용자는
다시 올릴 수 있는 상태다 — 행이 `FAILED` 라 부분 유니크가 풀려 있다.)

### ② 고아 정리를 `updateManyAndReturn` 으로 바꾸는 것에 동의하는가

§3-1 (c) 다. 지금은 `updateMany` 한 문장이고 **누구를 닫았는지 모른다.**

| 안 | 내용 |
|---|---|
| **A (권장)** | `updateManyAndReturn` + `createMany`. 문장 수 그대로, 조건부 전이 성질 유지 |
| B | 후보를 먼저 `findMany` 하고 행마다 조건부 전이 + 알림 | 
| C | 고아에는 알림을 남기지 않는다 |

**A 를 권하는 이유** — B 는 한 문장이던 정리가 행 수만큼 늘고, 조회와 갱신 사이에 창이 생긴다
(워커 인스턴스가 둘이면 같은 행을 함께 집는다). C 는 티켓이 *"고아 작업"* 을 명시적으로
열거했으므로 완료 기준을 덜 채운다.

**A 의 대가** — 이 저장소에서 `updateManyAndReturn` 을 쓰는 두 번째 자리다.
`RETURNING` 이라 PostgreSQL 전용이지만 우리 DB 가 PostgreSQL 하나뿐이라 실질 제약은 아니다.

### ③ `fail()` 을 트랜잭션으로 감싸는 것에 동의하는가

§3-1 (b) 다. 지금은 `updateMany` 한 문장이라 트랜잭션이 없다.

| 안 | 내용 |
|---|---|
| **A (권장)** | `$transaction` 으로 전이 + 알림을 묶는다. 실패 건당 트랜잭션 1개 (한 틱 최대 20) |
| B | 트랜잭션 없이 전이 뒤 알림을 남긴다 |

**A 를 권하는 이유** — B 에서 알림 `INSERT` 가 실패하면 **행은 `FAILED` 인데 알림은 없는**
상태가 되고, 그 행은 다음 틱의 후보가 아니라 **영영 복구되지 않는다.** -872·-892·-874 가 모두
A 를 택했다.

**A 의 대가** — 한 틱에 실패가 20건이면 트랜잭션 20개다. 지금은 `updateMany` 20개였으므로
왕복 수 자체는 늘지만(BEGIN/COMMIT), 실패가 드문 경로라 실질 비용은 작다.
