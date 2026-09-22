# [S15P21A503-893] NFT 이미지 생성 실패 알림 적재 경로 연결 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-893](https://ssafy.atlassian.net/browse/S15P21A503-893) — [BE] NFT 이미지 생성 실패 알림 적재 경로 연결 |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) — [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-893-nft-generation-failed-notification` |
| 계획서 | [`S15P21A503-893-nft-generation-failed-notification.md`](../../plan/backend/S15P21A503-893-nft-generation-failed-notification.md) |

**한 줄 결과** — NFT 이미지 생성 워커가 행을 `FAILED` 로 **실제로 닫은 그 자리에서** 해당
사용자에게 `NFT_GENERATION_FAILED` 알림 한 줄을 남긴다. **마이그레이션 없음 · 새 알림 종류
없음 · 새 파일 없음** — 프로덕션 파일 하나(`nft-generation.worker.ts`)만 바뀌었고, 전이와
알림은 한 트랜잭션으로 묶였다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **적재** | 알림 한 줄을 `notifications` 표에 남기는 것. 메일·푸시로 **내보내는 것이 아니다** |
| **워커** (`NftGenerationWorker`) | 몇 초마다 한 번씩 도는 배경 작업. 한 번 도는 것을 *"틱"* 이라 부른다 |
| **`GENERATING`** | 카드 이미지를 만드는 중인 `nft_mints` 행의 상태 |
| **`DECIDING`** | 이미지가 만들어져 사용자가 *"이걸로 민팅할지"* 를 정하는 단계 |
| **`FAILED`** | 생성이 확정 실패로 끝난 상태. 🔴 **재시도는 사용자만 할 수 있다** (아래) |
| **고아 행** | 업로드 요청이 행을 넣고 GPU 작업번호(`gpuJobId`)를 적기 전에 프로세스가 죽어 `gpuJobId` 가 `NULL` 로 남은 행 |
| **전이 가드** | *"조건에 맞는 행만 바꾼다"* 는 `where` + *"실제로 바뀐 건수가 0 이면 아무것도 하지 않는다"* 는 `if`. 이 저장소가 멱등성을 얻는 방식이다 |

**NFT 카드 생성은 이렇게 흐른다.**

```text
 사용자   사진 업로드
             │
             ▼
 BE       nft_mints 행 INSERT (GENERATING) → 같은 요청 안에서 GPU 에 생성 시작 → job_id 기록
             │                                 (EC2 인바운드가 막혀 콜백을 못 받는다 — ADR-0014)
             ▼
 워커     몇 초마다 job_id 로 결과를 묻는다
             ├ DONE      → 이미지 저장 · DECIDING 으로
             ├ FAILED    ┐
             ├ 형식 위반  ├→ FAILED 로 닫고  →  notifications 한 줄     ← ★ 이 티켓
             ├ 상한 초과  ┘                     (NFT_GENERATION_FAILED)
             └ 고아 행 정리 ────────────────→  notifications 한 줄     ← ★ 이 티켓
```

**이 티켓 전까지 오른쪽 두 줄이 없었다.** 행은 조용히 `FAILED` 가 되고, 사용자는 상태 화면을
직접 다시 열기 전까지 그 사실을 몰랐다.

🔴 **이 실패는 사용자가 움직여야 풀린다.** 우리는 원본 사진을 DB 에 두지 않으므로
([-759](https://ssafy.atlassian.net/browse/S15P21A503-759)) **서버가 대신 재시도할 수단이
없다** — 다시 올리는 것은 사용자만 할 수 있다. 알려야 하는 이유가 그것이다.

[-870](https://ssafy.atlassian.net/browse/S15P21A503-870)이 `notifications` 표와
`NFT_GENERATION_FAILED` 종류를 미리 선언해 두고 *"부르는 사람은 각 티켓이 붙인다"* 고 경계를
그었다. 이 티켓이 **다섯 번째이자 마지막 호출자**다
([-871](https://ssafy.atlassian.net/browse/S15P21A503-871) 베팅 거절 ·
[-872](https://ssafy.atlassian.net/browse/S15P21A503-872) 충전 실패 ·
[-892](https://ssafy.atlassian.net/browse/S15P21A503-892) 인출 실패 ·
[-874](https://ssafy.atlassian.net/browse/S15P21A503-874) 이벤트 취소에 이어).

## §1 구조 — 무엇이 어디에 생겼나

### 1-1. 바뀐 파일은 셋, 프로덕션은 하나

```text
be/
├── src/modules/nft/
│   ├── nft-generation.worker.ts        ★ 프로덕션 — 유일하게 동작이 바뀐 파일
│   └── nft-generation.worker.spec.ts   ★ 단위 스펙 (목)  — 검사 7건 추가
└── test/
    └── nft-generation.integration-spec.ts  ★ 실 DB 스펙 — 단언 2건 + 검사 1건 추가
```

마이그레이션·`packages/shared`·`schema.prisma` 변경은 **없다.** `NFT_GENERATION_FAILED`
종류도 `notifications` 표도 -870 이 이미 만들어 두었다.

### 1-2. 워커 안에서 `FAILED` 가 확정되는 네 갈래

티켓이 열거한 네 가지는 코드에서 **메서드 두 개**로 갈린다. 이 구분이 구현 모양을 결정했다.

| # | 갈래 | 어디서 | 모양 |
|---|---|---|---|
| ① | GPU 가 `FAILED` 를 줬다 | `collectResults` → `fail()` | 행 하나씩 |
| ② | 결과가 data URI 형식이 아니다 | `collectResults` → `fail()` | 행 하나씩 |
| ③ | 상한(기본 180초) 초과 — `PENDING` 이거나 GPU 무응답 | `collectResults` → `fail()` | 행 하나씩 |
| ④ | 고아 행 정리 | `failOrphans()` | **한 문장, 여러 행** |

①②③ 은 `fail()` 한 곳으로 모이므로 **알림도 그 한 곳에만 붙였다.** ④ 만 따로 붙었다.

### 1-3. 알림이 남는 위치 — 전이 가드 **안쪽**

```text
fail(row, reason)                              failOrphans(now, result)
  $transaction {                                 $transaction {
    updateMany                                     updateManyAndReturn
      where: { id, status: GENERATING }              where: { status: GENERATING,
                                                              gpuJobId: null,
                                                              createdAt < 상한 }
      ↓ count                                        ↓ 실제로 바꾼 행들 [{id, userId}]
    if (count === 0) return false  ← 🔴 가드       if (length === 0) return   ← 🔴 가드
    appendNotification(tx, …)                      notification.createMany(…)
  }                                              }
```

🔴 **이 위치가 이 티켓의 전부다.** `appendNotification` 은 중복을 막지 않고 부르는 만큼 줄을
늘리며 DB 에도 막을 제약이 없다(`notification-log.ts` 의 경고). 워커는 몇 초마다 다시 도므로
**알림이 가드 밖으로 새면 같은 사람에게 폴링 주기마다 줄이 쌓인다.**

### 1-4. 왜 새 가드를 만들지 않았나

[-874](https://ssafy.atlassian.net/browse/S15P21A503-874)는 재처리 게이트를 **새로** 만들어야
했지만 이 티켓은 그럴 필요가 없었다. 네 갈래 모두 원래부터 조건부 전이였다.

| 보장 | 근거 |
|---|---|
| 한 번 `FAILED` 가 된 행은 **다음 틱의 후보가 아니다** | 후보 조회가 `where: { status: GENERATING }` 이다 |
| 성공(`DECIDING`)한 행도 마찬가지다 | 〃 |
| 다른 틱·다른 인스턴스가 먼저 닫았으면 **내 `count` 가 0** 이다 | `where` 의 `status: GENERATING` |
| 한 사용자의 행이 한 틱에 둘 잡힐 수 없다 | `nft_mints_user_active_unique` (사용자당 진행 중 발행 1건) |

→ **알림을 `count > 0` 안쪽에 넣는 것만으로** 완료 기준 후반부가 채워졌다.

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `nft-generation.worker.ts` — `POLL_SELECT` 에 `userId` 한 칸

```ts
const POLL_SELECT = {
  id: true,
  userId: true,   // ★ 신규
  gpuJobId: true,
  createdAt: true,
} as const;
```

알림은 *"누구에게"* 가 필수인데 조회 패스가 그 칸을 읽지 않고 있었다. **이미 읽는 행에 칸
하나를 더하는 것이라 쿼리는 늘지 않는다.** 🔴 `Bytes`(`generatedImage`)를 넣지 않는다는
기존 규칙은 그대로다 — 들어가면 틱마다 이미지 수 MB × 20행이 메모리에 올라오고, 스펙이
그것을 회귀로 잡는다.

### 2-2. `fail()` — `id` 대신 행을 받고, 트랜잭션으로 묶는다

```ts
private async fail(
  row: { id: bigint; userId: bigint },   // ★ 이전에는 id: bigint 였다
  reason: string,
): Promise<boolean> {
  const closed = await this.prisma.$transaction(async (tx) => {
    const moved = await tx.nftMint.updateMany({
      where: { id: row.id, status: GENERATING },
      data: { status: FAILED, generationFailReason: reason.slice(0, FAIL_REASON_MAX) },
    });

    if (moved.count === 0) return false;   // 🔴 중복 방지의 전부

    await appendNotification(tx, {
      userId: row.userId,
      type: 'NFT_GENERATION_FAILED',
      targetId: row.id,
    });
    return true;
  });

  if (closed) this.logger.log(`생성 실패로 끝냄 — mint=${row.id.toString()} ${reason}`);
  return closed;
}
```

**세 가지 판단을 적어 둔다.**

| 판단 | 이유 |
|---|---|
| **인자를 `id` 에서 행으로** | `fail(row.id, row.userId, reason)` 로 늘리면 같은 타입(`bigint`) 둘이 나란히 서서 순서를 바꿔 넣어도 컴파일된다. 호출 지점이 넷이라 행을 통째로 넘기는 쪽이 안전하다 |
| **`$transaction` 으로 묶는다** | 갈라지면 **행은 `FAILED` 인데 알림은 없는** 줄이 남고, 그 행은 다음 틱의 후보가 아니라 **영영 복구되지 않는다.** -872·-892·-874 가 모두 같은 선택을 했다 |
| **로그는 트랜잭션 **밖**으로** | 안에 두면 커밋 전에 찍힌다. 롤백되면 *"끝냈다"* 고 기록만 남는다 |

`targetId` 는 **`nft_mints.id`** 다. 종류가 대상 표를 정한다는 -870 의 규칙을 따른다 —
표를 가로지르는 FK 를 걸 수 없어 DB 가 지켜 주지 못하는 짝이다.

### 2-3. `failOrphans()` — `updateMany` → `updateManyAndReturn`

```ts
await this.prisma.$transaction(async (tx) => {
  const closed = await tx.nftMint.updateManyAndReturn({
    where: { status: GENERATING, gpuJobId: null, createdAt: { lt: threshold } },
    data: { status: FAILED, generationFailReason: '생성 요청이 접수되지 못했다 (job_id 없음)' },
    select: { id: true, userId: true },        // ★ 닫은 행만 돌아온다
  });

  if (closed.length === 0) return;

  await tx.notification.createMany({
    data: closed.map((row) => ({
      userId: row.userId, type: 'NFT_GENERATION_FAILED', targetId: row.id,
    })),
  });

  this.logger.warn(`접수되지 못한 발행 ${closed.length.toString()}건 정리`);
  result.failed += closed.length;
});
```

**문제** — `updateMany` 는 **몇 건인지만** 돌려준다. 누구를 닫았는지 모르면 알릴 수 없다.

**버린 대안** — 후보를 먼저 `findMany` 하고 행마다 전이하는 방식. 한 문장이던 정리가 행
수만큼 늘고, **읽고-나서-쓰는 창이 새로 생긴다** — 워커 인스턴스가 둘이면 같은 행을 함께
집는다.

**고른 것** — `RETURNING`(PostgreSQL)은 **실제로 바꾼 행만** 돌려주므로 조건부 전이라는
성질이 그대로 남는다. 다른 틱이 먼저 닫은 행은 애초에 목록에 없고, 그것이 여기서 중복
알림을 막는 전부다. `bets.service.ts` 가 이미 같은 이유로 쓰고 있다.

**복수 적재는 `createMany` 를 직접 쓴다.** 고아가 여럿일 때 `appendNotification` 을 루프로
부르면 `INSERT` 가 사람 수만큼 왕복한다 — -874 가 확정 베팅자 전원에게 남길 때 내린 것과
같은 판단이다.

⚠️ **집계 위치가 바뀌었다.** `result.failed += …` 가 트랜잭션 **안**으로 들어갔다.
롤백되면 숫자도 올라가지 않는다 — 이전에는 `updateMany` 가 곧 커밋이라 구분이 없었다.

### 2-4. `nft-generation.worker.spec.ts` — 목이 트랜잭션을 흉내 낸다

목 `prisma` 에 셋을 더했다.

| 더한 것 | 왜 |
|---|---|
| `$transaction(fn)` → `fn(client)` | 같은 클라이언트를 그대로 넘긴다. 목에는 롤백이 없다 |
| `nftMint.updateManyAndReturn` | 고아 정리가 쓰는 문장. `orphans` 옵션이 준 행을 돌려준다 (기본 빈 배열) |
| `notification.create` · `createMany` | 단건(`appendNotification`)·일괄 두 경로를 **하나의 `notify` 걸음**으로 기록한다 |

폴 픽스처에는 `userId` 를 **선택 칸**으로 두고 기본값(`OWNER = 42n`)을 채운다. 기존 검사
열두 개가 알림과 무관하므로 고치지 않기 위해서다.

🔴 **고아 정리의 `updateManyAndReturn` 도 `update` 걸음으로 기록한다.** 기존 검사가
`h.updates().find((u) => u.where.id === undefined)` 로 고아 문장을 집고 있어, 걸음 종류를
나누면 그 검사들이 말없이 통과만 하는 껍데기가 된다.

**추가한 검사 7건**

| 검사 | 보는 것 |
|---|---|
| GPU `FAILED` → 그 사용자에게 한 줄 | `{ userId, type, targetId }` 세 칸 |
| 형식 위반 / 상한 초과에도 남긴다 | ②③ 경로 |
| 🔴 `DECIDING` 으로 성공한 건에는 남기지 않는다 | 완료 기준 전반부의 반대쪽 |
| 🔴 이미 남이 닫은 행(`count 0`)에는 남기지 않는다 | **중복 방지 장치 그 자체** |
| 고아 정리는 실제로 닫은 행 수만큼 남긴다 | `createMany` 인자 |
| 🔴 고아가 없으면 빈 적재를 쏘지 않는다 | `notify` 걸음이 아예 없다 |

### 2-5. `nft-generation.integration-spec.ts` — 실 DB 가 판정하는 것

**새 픽스처를 만들지 않았다.** 기존 케이스에 단언을 붙이고 한 건만 더했다.

| 위치 | 단언 |
|---|---|
| `'두 번째 틱은 아무것도 하지 않는다 — 멱등'` (기존) | 🔴 성공한 건에는 알림 **0줄** |
| `'상한을 넘긴 고아 행을 FAILED 로 닫는다'` (기존) | 알림 1줄 — `userId = ownerId`, `readAt = null` |
| `'틱을 더 돌려도 알림은 한 줄 그대로다'` (**신규**) | 🔴 완료 기준 후반부 |

알림은 `targetId`(= 발행 건 id)로 좁혀 센다. `reset()` 이 `nft_mints` 만 지우고
`notifications` 는 남기므로, 사용자로 세면 앞선 검사가 남긴 줄이 섞인다.
(정리는 `afterAll` 의 `user.deleteMany` 가 한다 — `Notification.user` 가 `onDelete: Cascade` 다.)

## §3 검증 결과 — 실제로 돌린 것

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be test -- nft-generation.worker` | ✅ **21건 통과** (기존 14 + 신규 7) |
| 2 | `pnpm --filter be test:e2e -- nft-generation.integration` | ✅ **13건 통과** (실 DB, 기존 12 + 신규 1) |
| 3 | `pnpm depcruise` | ✅ 위반 0 (453 modules) — `notifications-must-stay-leaf` 포함 |
| 4 | `pnpm lint` | ✅ 통과 (MR 직전 1회) |
| 5 | `pnpm typecheck` | ✅ 통과 (be · fe · shared · contracts, MR 직전 1회) |

**완료 기준 대조**

| 기준 | 어디서 증명되나 |
|---|---|
| 실패로 확정되면 해당 사용자 앞으로 알림 한 줄 | 검증 ①(네 갈래 전부) · ②(실 DB, 고아 경로) |
| 성공한 건에는 중복 알림이 없다 | 검증 ①(`DECIDING` 검사) · ②(멱등 검사) |
| 이미 처리된 건에는 중복 알림이 없다 | 검증 ①(`count 0` 검사) · ②(틱 반복 검사) |

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. 워커 밖의 `GENERATING → FAILED` 한 곳은 알림이 없다 (의도된 제외)

`nft-mints.service.ts` 의 `handOffToGpu` — **GPU 가 생성 요청 자체를 받지 못한 경우**다.
사용자 확인을 거쳐 **범위에서 제외**했다(계획서 §6 ①).

그 경로는 업로드 요청 안에서 **동기적으로** 터지고 `502 NFT_GENERATION_UNAVAILABLE` +
*"잠시 뒤 사진을 다시 올려 주세요"* 를 그 자리에서 돌려준다. 사용자는 화면에서 이미 실패를
봤고, 알림까지 남기면 한 사건에 오류 화면 + 알림 배지가 겹친다.

⚠️ **대가** — 응답을 받기 전에 브라우저를 닫은 사람은 그 실패를 모른다. 다만 행이 `FAILED`
라 부분 유니크가 풀려 있어 **다시 올리는 것은 막히지 않는다.**

### 4-2. 실 DB 로 확인한 실패 경로는 고아 정리 하나뿐이다

통합 스펙의 기본 GPU 어댑터(`MockGpuAdapter`)는 **조회에 바로 `DONE` 을 준다.** ①②③ 은
목을 갈아끼워야 실 DB 에서 재현되므로, 그 세 갈래는 **단위 스펙(검증 ①)까지만** 확인됐다.

전이 문장과 알림 호출이 넷 다 `fail()` 한 곳을 지나므로 갈래마다 달라지는 것은
`reason` 문자열뿐이다. 그래도 *"실 DB 에서 ①②③ 을 확인했다"* 고 말할 수는 없다.

### 4-3. 트랜잭션이 틱당 최대 21개로 늘었다

이전에는 전이가 곧 `updateMany` 한 문장이었다. 이제 실패 건마다 `BEGIN`/`COMMIT` 이 붙는다
(조회 패스 배치 상한 20 + 고아 정리 1). 실패는 드문 경로이고 한 틱의 상한이 정해져 있어
실질 비용은 작지만, **정상 경로(`finish` → `DECIDING`)는 트랜잭션 없이 그대로 두었다** —
그쪽은 알림이 없어 묶을 것이 없다.

### 4-4. 알림은 적재만 된다 — 보여 주는 것은 다른 티켓이다

`notifications` 에 줄이 남을 뿐 화면·API 는 이 티켓 밖이다
([-876](https://ssafy.atlassian.net/browse/S15P21A503-876) 조회 API ·
[-880](https://ssafy.atlassian.net/browse/S15P21A503-880) 헤더 알림함). 문구도 담지 않는다 —
`type` + `targetId` 만 남기고 문장은 FE 가 만든다(-870 결정).

⚠️ 실패 사유(`generationFailReason`)는 **알림에 싣지 않았다.** 스키마가 *"사용자에게 그대로
보여주는 문구가 아니다"* 라고 못 박은 진단용 원문이다.
