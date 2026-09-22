# [S15P21A503-852] NFT 생성 결과 폐기 API — 결과 문서

> 이 문서는 **이 프로젝트를 처음 보는 사람**이 읽을 수 있게 썼습니다.
> §0에서 용어를 잡고 → §1에서 무엇이 어디에 생겼는지 보고 → §2부터 코드를 봅니다.

- **티켓**: [S15P21A503-852](https://ssafy.atlassian.net/browse/S15P21A503-852) — `[BE] NFT 생성 결과 폐기 API 구현`
- **상위 에픽**: [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행`
- **브랜치**: `feature/S15P21A503-852-nft-mint-discard-api` (`develop` 기준)
- **계획 문서**: [plan/backend/S15P21A503-852-nft-mint-discard-api.md](../../plan/backend/S15P21A503-852-nft-mint-discard-api.md)
- **결과**: `DELETE /api/v1/users/{userId}/nft-mints/{mintId}` 1개 추가. **마이그레이션 없음.**
  코드 3파일 수정 · 테스트 1파일 신규 · FE 계약 문서 1건 갱신
- **검증**: 유닛 131개 · e2e 10개 **전부 통과**. `pnpm lint` · `pnpm typecheck` 통과

> ✅ **티켓 완료 기준 4개를 모두 채웠습니다.** 못 채운 것은 없습니다. 다만 이 API 와 **무관한**
> 검증 하나(`CHAIN_E2E`)가 환경변수 미설정으로 원래부터 건너뛰어집니다 — [§5](#5-아직-안-끝난-것--남은-위험) 참고.

---

## §0. 먼저 알아야 할 개념 5개

### 0-1. NFT 카드 발행이 지나가는 6개 상태

사용자가 사진을 올리면 AI 가 구단 유니폼을 입힌 카드 이미지를 만들어 주고, 사용자가 그것을
마음에 들어 하면 **NFT** 로 발행합니다. 그 과정에 상태가 여섯 개 있습니다.

```text
GENERATING → DECIDING → MINTING → MINTED
    │            │
    ↓            ↓
  FAILED      EXPIRED
```

| 상태 | 뜻 |
|---|---|
| `GENERATING` | 사진을 넘겼고 AI 가 만드는 중 |
| `DECIDING` | **결과가 나왔고 사용자가 결정하기를 기다린다** ← 이 티켓의 무대 |
| `MINTING` | 사용자가 발행을 눌렀다. **마일리지가 빠졌고 이미지가 IPFS 에 올라갔다** |
| `MINTED` | 체인에 기록이 끝났다 |
| `FAILED` | 생성이 실패했다 |
| `EXPIRED` | **폐기됐다** — 30분이 지났거나, 이번 티켓으로 사용자가 직접 버렸거나 |

정본은 `packages/shared/src/nft-mint.ts` 의 `NFT_MINT_STATUSES` 한 곳입니다. 서버 코드는
`'DECIDING'` 같은 문자열을 직접 쓰지 않고 이 배열에서 꺼내 씁니다.

### 0-2. 🔴 `DECIDING` 과 `MINTING` 사이가 "되돌릴 수 없는 선"

`MINTING` 으로 넘어가는 순간 두 가지가 **동시에** 일어납니다.

1. 사용자의 마일리지가 빠진다 (돈이 나간다)
2. 이미지가 IPFS 에 영구히 올라간다

그래서 `MINTING` 이후의 행을 지우면 **사용자는 비용은 냈는데 NFT 도 없고, 되돌릴 근거
(어떤 이미지였는지)도 사라집니다.** 이 티켓의 코드가 `DECIDING` 밖으로 절대 손을 뻗지 않는
이유가 이것 하나입니다.

### 0-3. 부분 유니크 인덱스 — "다시 만들기" 를 막고 있던 것

PostgreSQL 은 **조건이 붙은 유니크 제약**을 걸 수 있습니다. 이 프로젝트는 그것으로
*"한 사용자가 동시에 진행할 수 있는 발행은 하나"* 를 강제합니다.

```sql
-- be/prisma/migrations/20260920090000_nft_mint_active_unique/migration.sql
CREATE UNIQUE INDEX "nft_mints_user_active_unique"
    ON "nft_mints" ("userId")
    WHERE "status" IN ('GENERATING', 'DECIDING');
```

핵심은 **`EXPIRED` 가 저 조건 안에 없다**는 것입니다. 그래서 행을 `EXPIRED` 로 내리면
인덱스가 그 사용자를 놓아주고 새 사진을 올릴 수 있게 됩니다.

### 0-4. 만료 배치 (`-763`)

30분이 지난 `DECIDING` 행을 주기적으로 찾아 이미지를 비우고 `EXPIRED` 로 내리는 배치가
이미 있습니다 (`be/src/modules/nft/nft-expiry.service.ts`).

**이번 티켓은 그 배치가 30분 뒤 하는 일을 사용자가 지금 당겨서 하게 하는 것**입니다.
결과가 똑같기 때문에 새 상태값(`DISCARDED` 같은)을 만들지 않았습니다.

### 0-5. 204 No Content

HTTP 응답 코드 중 *"성공했고, 돌려줄 내용은 없다"* 를 뜻합니다. 본문이 **비어 있는 것이
정상**입니다. 삭제처럼 돌려줄 리소스가 없는 요청에 씁니다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 바뀐 파일 4개, 새로 생긴 파일 1개

```text
be/
├── src/modules/nft/
│   ├── nft-mints.controller.ts       [수정] @Delete(':mintId') 라우트 +58줄
│   ├── nft-mints.service.ts          [수정] discard() · notDecidable() +77줄
│   └── nft-mints.service.spec.ts     [수정] describe('discard') 11개 +135줄
└── test/
    └── nft-mint-discard.e2e-spec.ts  [신규] e2e 10개

fe/docs/api/
└── nft-mints-discard.md              [수정] 상태 줄 · §3 (문서만, FE 코드 아님)
```

**마이그레이션도 스키마 변경도 없습니다.** `EXPIRED` 는 이미 있던 값이고 인덱스도 그대로
씁니다. 이것이 계약 초안이 *"새 상태값을 만들지 말자"* 고 한 이유입니다.

### 1-2. 이 API 가 NFT 엔드포인트 사이에서 어디에 있나

| 메서드 | 경로 | 언제 | 이번에 추가 |
|---|---|---|---|
| `POST` | `/users/{userId}/nft-mints` | 사진 올리기 | |
| `GET` | `/users/{userId}/nft-mints/status` | 현재 상태 폴링 | |
| `GET` | `…/{mintId}/generated-image` | 생성 결과 보기 | |
| **`DELETE`** | **`…/{mintId}`** | **생성 결과 버리기** | **✅** |
| `POST` | `…/{mintId}/mint` | 발행 (되돌릴 수 없음) | |
| `POST` | `…/{mintId}/signature` | 서명 제출 | |

### 1-3. 🔴 엔드포인트 하나로 화면의 버튼 둘이 살아난다

결정 화면에는 버튼이 셋 있습니다 — **민팅 · 폐기 · 다시 만들기.** 이번 티켓 전에는 첫
번째만 동작했습니다.

```text
[폐기]        → DELETE → EXPIRED → 끝
[다시 만들기] → DELETE → EXPIRED → 인덱스가 풀린다 → POST /nft-mints (사진 재업로드)
```

*"다시 만들기"* 에 별도 엔드포인트가 필요 없는 이유는, 그것이 곧 **"버리고 다시 올리기"**
이기 때문입니다. 서버가 원본 사진을 보관하지 않으므로 서버 혼자 다시 만들 수도 없습니다.

### 1-4. 요청이 흐르는 순서

```text
DELETE /api/v1/users/42/nft-mints/7
   │
   ├─ ① SelfOnlyGuard        경로의 42 가 로그인한 본인인가       → 아니면 403
   ├─ ② ValidationPipe       "7" 이 앞자리 0 없는 양의 정수인가   → 아니면 400
   ├─ ③ toNftMintId()        BIGINT 범위를 넘지 않는가            → 넘으면 404
   │
   └─ ④ NftMintsService.discard(userId=세션값, mintId=7n)
          ├─ 선검사   행이 없다 · 남의 행이다        → 404 NOT_FOUND
          │           DECIDING 이 아니다             → 409 NFT_MINT_NOT_READY
          └─ 갱신     updateMany(조건 4개) 0행이면   → 409 NFT_MINT_NOT_READY
                      성공하면 → 204 (본문 없음)
```

🔴 **경로의 `userId` 는 ① 인가에만 씁니다.** 실제 조회·갱신은 세션에서 꺼낸 값으로 합니다 —
기존 NFT 라우트 전부가 같은 규약입니다.

---

## §2. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `nft-mints.service.ts` — `discard()`

핵심은 **선검사와 갱신 조건을 둘 다 두는 것**입니다.

```ts
async discard(userId: bigint, mintId: bigint): Promise<void> {
  const row = await this.prisma.nftMint.findUnique({
    where: { id: mintId },
    select: { userId: true, status: true },   // generatedImage 를 읽지 않는다
  });

  if (row === null || row.userId !== userId) {
    throw new AppException(ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND,
      '볼 수 있는 생성 결과가 없습니다.');
  }

  if (row.status !== DECIDING) throw this.notDecidable();

  const discarded = await this.prisma.nftMint.updateMany({
    where: { id: mintId, userId, status: DECIDING, imageCid: null },
    data: { generatedImage: null, status: EXPIRED },
  });

  if (discarded.count === 0) throw this.notDecidable();
}
```

**왜 검사를 두 번 하나** — 둘 중 하나만으로는 안 됩니다.

| 선검사만 | `findUnique` 와 `updateMany` 사이에 만료 배치나 중복 요청이 끼어들 수 있다 |
| 갱신 조건만 | 0행이 나왔을 때 *"행이 없어서"* 인지 *"상태가 달라서"* 인지 구분할 수 없다 (404 vs 409) |

`submitSignature()` 가 이미 같은 짝을 쓰고 있어서 모양을 그대로 맞췄습니다.

**`where` 에 조건이 4개인 이유**

- `id` · `userId` — 대상 특정 + 남의 행 방어
- `status: DECIDING` — 🔴 되돌릴 수 없는 구간 차단
- `imageCid: null` — 🔴 **같은 방어를 한 겹 더.** 상태로도 걸러지지만, 두 값이 어긋난 행이
  어떤 이유로든 생기더라도 **핀(IPFS 업로드)된 것은 절대 건드리지 않습니다.**
  `nft-expiry.service.ts` 가 같은 조건을 같은 이유로 씁니다

**`select` 에 `generatedImage` 를 넣지 않은 이유** — 그 칸은 수 MB 짜리 이미지입니다.
비우기만 하면 되는데 서버 메모리로 끌어올 이유가 없습니다. Prisma 는 `select` 를 주지
않으면 **모든 컬럼**을 가져오므로 이것은 빼먹으면 안 되는 종류의 명시입니다.

**404 메시지를 `toNftMintId` 와 같은 문자열로 맞춘 이유** — `nft-mint-id.param.dto.ts` 가
정해 둔 규칙입니다. `BIGINT` 범위 초과로 나는 404 와 행이 없어서 나는 404 의 문구가 다르면,
**그 차이만으로 "그 ID 대는 존재한다" 가 새어 나갑니다.**

### 2-2. `nft-mints.service.ts` — `notDecidable()`

409 를 두 자리에서 던지는데, 두 경우의 **응답이 반드시 같아야** 합니다(선검사에서 걸리든
경합으로 걸리든 사용자가 알 것은 같습니다). 문구가 갈리지 않게 한곳에 뒀습니다.

```ts
private notDecidable(): AppException {
  return new AppException(ERROR_CODES.NFT_MINT_NOT_READY, HttpStatus.CONFLICT,
    '지금은 폐기할 수 있는 상태가 아닙니다.');
}
```

### 2-3. `nft-mints.controller.ts` — `@Delete(':mintId')`

```ts
@Delete(':mintId')
@HttpCode(HttpStatus.NO_CONTENT)
@ApiParam({ name: 'mintId', description: '발행 행 ID', example: '7' })
@ApiOperation({ summary: '생성 결과 폐기 (결정 대기 구간 전용)', description: '…' })
@ApiErrorEnvelope(400, …) @ApiErrorEnvelope(401, …) @ApiErrorEnvelope(403, …)
@ApiErrorEnvelope(404, …) @ApiErrorEnvelope(409, …)
async discard(
  @CurrentUser() user: AuthenticatedUser,
  @Param() params: NftMintIdParamDto,
): Promise<void> {
  await this.nftMintsService.discard(
    BigInt(user.userId),
    toNftMintId(params.mintId),
  );
}
```

#### 🔴 왜 204 인가 — 문서와 코드가 어긋나 있었다

[`docs/api_convention.md`](../../api_convention.md) §2 에 *"**204 를 쓰지 않는다**"* 라는
문장이 있습니다. 그런데 **저장소의 기존 `DELETE` 는 이미 204 를 씁니다**
(`be/src/modules/comments/comments.controller.ts`, 댓글 삭제).

읽어 보면 모순이 아닙니다. 그 문장은 **`PATCH` 문단 안**에 있고 근거도 *"수정된 리소스를
그대로 돌려준다"* 입니다. 삭제에는 돌려줄 리소스가 없습니다.

FE 쪽도 이미 204 를 전제로 돌아가고 있었습니다.

```ts
// fe/src/app/api/client.ts:273
if (response.status === 204) return undefined as T
```

`CLAUDE.md` §3 의 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고, 차이와 문서 갱신
필요성을 보고한다"* 에 따라 **코드(204)를 따르고 문서는 고치지 않았습니다.** 문서 정리
제안은 [§5-2](#5-2-보고만-하고-고치지-않은-것) 에 있습니다.

> **봉투는 어떻게 되나?** 이 프로젝트는 모든 응답을 `{ success: true, data }` 로 감싸는
> 전역 인터셉터가 있습니다. 204 에서도 인터셉터는 봉투를 만들지만 **Express 가 204 응답의
> 본문을 버립니다.** 댓글 삭제가 이미 그렇게 돌고 있고, e2e 가 본문이 실제로 비는지
> 확인합니다(§3-2).

#### 함께 고친 주석 한 줄

`findStatus` 위에 *"지금은 `:mintId` 라우트가 `POST` 뿐이라 충돌이 없다"* 는 주석이
있었는데, 이번에 `DELETE` 가 생겨 사실이 아니게 됐습니다. **주장의 요지(리터럴 경로를 먼저
선언하라)는 그대로 두고** 사실만 고쳤습니다 — `:mintId` 계열에 `GET` 이 없어 충돌이 없다.

### 2-4. `nft-mints.service.spec.ts` — 유닛 11개

Prisma 를 목으로 세우고 **판정만** 봅니다. 가장 중요한 것은 아래 둘입니다.

```ts
it.each([
  ['🔴 MINTING', 'MINTING'],
  ['🔴 MINTED', 'MINTED'],
  ['이미 폐기됐다', 'EXPIRED'],
  ['생성 중이다', 'GENERATING'],
  ['실패했다', 'FAILED'],
])('%s — 409 이고 갱신을 시도조차 하지 않는다', async (_label, status) => {
  …
  expect(updateMany).not.toHaveBeenCalled();   // ← 거절했다로 끝내지 않는다
});
```

*"409 를 던졌다"* 만 보면 부족합니다. **`updateMany` 가 아예 불리지 않았는지**까지 봐야
되돌릴 수 없는 구간에 손이 닿지 않았음이 보장됩니다.

```ts
it('🔴 갱신 조건에 status 와 imageCid 를 모두 싣는다', …)
```

이중 방어(§2-1)가 나중에 리팩터링으로 조용히 사라지는 것을 막습니다.

### 2-5. `be/test/nft-mint-discard.e2e-spec.ts` — e2e 10개

**유닛으로는 볼 수 없는 것이 넷** 있어서 실 DB(`db-test`, 5443)로 따로 봅니다.

| # | 유닛이 못 보는 것 | 왜 |
|---|---|---|
| 1 | 🔴 **폐기 뒤 재업로드가 열리는가** | 막는 것이 서비스가 아니라 **인덱스**인데 목은 인덱스를 모른다 |
| 2 | 204 의 본문이 실제로 비는가 | 인터셉터도 Express 도 목 밖에 있다 |
| 3 | `DELETE :mintId` 가 라우트로 잡히는가 | 등록 순서는 런타임 동작이다 |
| 4 | 전역 가드가 이 라우트를 막는가 | `@Public()` 을 안 붙였다는 사실만으로 잠긴다 |

1번이 이 파일의 존재 이유이고 **티켓 완료 기준 4** 그 자체입니다.

```ts
it('🔴 폐기 직후 같은 사용자가 사진을 다시 올릴 수 있다', async () => {
  const mintId = await seedMint({ status: 'DECIDING' });

  // ① 폐기 전에는 인덱스가 막는다 — 이것이 확인돼야 ③ 의 성공이 의미를 가진다
  const blocked = await upload().expect(409);
  expect(blocked.error.code).toBe(ERROR_CODES.NFT_MINT_IN_PROGRESS);

  await discard(token, ownerId, mintId).expect(204);   // ②

  await upload().expect(201);                          // ③ 열렸다
});
```

①을 함께 둔 것이 중요합니다. 그게 없으면 ③의 성공이 *"인덱스가 풀려서"* 인지
*"원래부터 안 막혔어서"* 인지 알 수 없습니다.

`MINTING` 행 케이스도 **409 를 받은 뒤 행이 그대로인지**까지 확인합니다.

```ts
expect(saved.status).toBe('MINTING');
expect(saved.imageCid).toBe('bafy-e2e-discard-pinned');
expect(saved.generatedImage).not.toBeNull();
```

> ⚠️ 이 파일의 `resetMints()` 는 **부분 유니크 인덱스 때문에 반드시 필요합니다.** 앞 검사가
> 남긴 `DECIDING` 행이 있으면 다음 `seedMint` 가 인덱스에 걸려 터집니다.

### 2-6. `fe/docs/api/nft-mints-discard.md` — 문서만

FE 가 쓴 계약 초안입니다. 상태가 *"🔴 BE 에 아직 없다"* 로 되어 있어 이번 구현과 정면으로
어긋났습니다. 상태 줄과, 같은 사실을 반복하는 §3 항목을 갱신했습니다.

🔴 **FE 코드는 한 줄도 바꾸지 않았습니다.** 초안이 예고한 대로 *"BE 가 이 계약을 채택하는
날 코드 변경 없이 살아난다"* 가 그대로 이뤄졌습니다.

> **계획서에서 한 가지 벗어났습니다.** 계획서는 *"상태 한 줄만 고치고 그 외에는 건드리지
> 않는다"* 였는데, §3 의 *"배포 환경에서는 404 가 돌아온다"* 한 항목도 함께 고쳤습니다 —
> 제가 헤더를 ✅ 로 바꾼 탓에 같은 문서 안에서 앞뒤가 맞지 않게 됐기 때문입니다.

---

## §3. 검증 결과 — 실제로 돌린 명령

### 3-1. 유닛 테스트

```powershell
pnpm --filter be exec jest src/modules/nft
```

```text
Test Suites: 5 passed, 5 total
Tests:       131 passed, 131 total
```

이 중 `NftMintsService.discard` 블록이 11개입니다.

### 3-2. e2e (실 DB 필요)

Docker Desktop 이 꺼져 있어 컨테이너부터 띄웠습니다.

```powershell
pnpm infra:up                              # infra-db-1 · infra-db-test-1
pnpm --filter be test:e2e -- nft-mint-discard
```

```text
Applying migration `20260921120000_betting_event_settled_at_index`
Test Suites: 1 passed, 1 total
Tests:       10 passed, 10 total
```

> 위 마이그레이션 적용은 이 티켓과 무관합니다 — 테스트 DB 가 최신 스키마보다 뒤처져 있어
> `test:e2e` 가 자동으로 맞춘 것입니다.

### 3-3. 주변 라우트 회귀 (라우트 충돌 확인)

`DELETE :mintId` 가 생기면서 기존 라우트가 가려지지 않았는지 봅니다.

```powershell
pnpm --filter be exec jest --config ./test/jest-e2e.json `
  nft-mint-status nft-image-upload nft-mint-signature
```

```text
Test Suites: 3 passed, 3 total
Tests:       36 passed, 36 total
```

특히 `GET /nft-mints/status` 가 여전히 `status` 로 잡힙니다.

### 3-4. 린트 · 타입체크

```powershell
pnpm typecheck    # be · fe · contracts · packages/shared → 전부 Done
pnpm lint         # 통과
```

`pnpm lint` 첫 실행에서 신규 e2e 파일에 prettier 포맷 오류 2건이 났고, 해당 부분을 고친 뒤
바뀐 파일만 다시 검사해 통과를 확인했습니다.

### 3-5. 완료 기준 대조

| # | 완료 기준 | 상태 | 근거 |
|---|---|---|---|
| 1 | `DELETE /api/v1/users/{userId}/nft-mints/{mintId}` 추가 | ✅ | §2-3, e2e 10개 전부 |
| 2 | `DECIDING` 행만 `generatedImage=NULL`, `status=EXPIRED` | ✅ | 유닛 `갱신 조건…`, e2e `행이 EXPIRED 로…` |
| 3 | 없는 행·남의 행 404, `DECIDING` 아니면 409 | ✅ | 유닛 7개, e2e `거절` 블록 |
| 4 | 폐기 직후 재업로드 가능 | ✅ | e2e `🔴 폐기 직후 같은 사용자가…` |

---

## §4. 판단이 갈렸던 지점

### 4-1. 만료 배치와 겹치는 그 순간 — 409 로 뒀습니다

30분 경계에서 배치가 먼저 행을 `EXPIRED` 로 내린 **직후** 사용자가 폐기를 누르면 409 가
나갑니다. 화면은 *"폐기하지 못했어요"* 를 띄우지만 **실제로는 폐기돼 있습니다.**

| 후보 | 판단 |
|---|---|
| **409** (채택) | 티켓 완료 기준 3 *"`DECIDING` 이 아니면 409"* 를 그대로 따른다 |
| 멱등 — 이미 `EXPIRED` 면 204 | 완료 기준 3과 어긋나서 쓰지 않았다 |

사용자가 갇히지는 않습니다 — 새로고침하면 `EXPIRED` 가 보이고 재업로드도 열려 있습니다.
바꾸려면 `discard()` 의 분기 한 줄입니다.

### 4-2. 만료 배치와 코드를 공통화하지 않았습니다

`discard()` 와 `NftExpiryService.runOnce()` 는 `data` 가 똑같습니다. 그래도 합치지
않았습니다 — 한쪽은 **단건·사용자 요청**이고 다른 쪽은 **일괄·시간 기준**이라 `where` 가
다릅니다. 두 줄을 아끼려고 결합하면 🔴 조건을 한곳에서 잘못 고칠 때 **양쪽이 동시에**
무너집니다.

---

## §5. 아직 안 끝난 것 · 남은 위험

### 5-1. 티켓 완료 기준 중 못 채운 것 — **없습니다**

§3-5 표 4개 항목 모두 테스트로 확인했습니다.

### 5-2. 보고만 하고 고치지 않은 것

**① `docs/api_convention.md` §2 의 204 문장** — *"204 를 쓰지 않는다"* 가 `PATCH` 문단에
있는데 `DELETE` 에도 걸리는 것처럼 읽힙니다. 실제 코드는 댓글 삭제와 이번 폐기 모두 204
입니다. **여러 파트가 함께 읽는 공통 문서라 이 티켓 범위에서 고치지 않았습니다.**
*"`DELETE` 는 204"* 한 줄을 추가하는 별도 티켓을 제안합니다.

**② FE 소스의 옛 주석 2곳** — FE 영역이라 건드리지 않았습니다. 동작에는 영향이 없고 주석만
사실과 다릅니다.

- `fe/src/features/nft-cards/api/nftMintsApi.ts` — *"BE 에 아직 이 엔드포인트가 없다
  (2026-09-20) … 배포 환경에서는 404 가 돌아온다"*
- `fe/src/features/nft-cards/adapters/nftMintsAdapterPort.ts` — *"⚠️ BE 에 아직 엔드포인트가
  없다"*

**③ 계약 초안 §4 의 `signed: boolean`** — 같은 문서에 있지만 **다른 요구**입니다.
`GET status` 응답으로는 *"서명을 아직 안 냈다(10분 뒤 환불)"* 와 *"서명은 냈고 전송을
기다린다(곧 발행)"* 를 구분할 수 없어, FE 가 지금 양쪽 모두에 맞는 한 문장으로 덮어 두고
있습니다. 이 티켓의 완료 기준이 아니고 응답 DTO 를 건드리므로 **별도 티켓을 제안합니다.**

### 5-3. 실행하지 못한 검증

**`CHAIN_E2E` 계열 3개 스펙**(`rpc-chain` · `rpc-claim` · `rpc-withdrawal`)이 환경변수
미설정으로 건너뛰어집니다. **이 티켓과 무관합니다** — 폐기 API 는 체인을 부르지 않고, 이
스킵은 원래부터 있던 환경 조건입니다. 다만 *"e2e 초록불"* 이 체인 경계까지 봤다는 뜻은
아니라는 점을 적어 둡니다.

**전체 테스트 스위트(`pnpm test`)는 돌리지 않았습니다.** 변경 범위(NFT 모듈)에 해당하는
유닛 5개 스펙과 e2e 4개 스펙만 돌렸습니다.

### 5-4. 남은 위험

**낮습니다.** 추가된 것이 라우트 하나뿐이고 기존 경로를 건드리지 않았습니다. 굳이 꼽으면
하나입니다.

> ⚠️ **상태 문자열이 마이그레이션 SQL 에 박혀 있습니다.** `nft_mints_user_active_unique` 의
> `WHERE status IN ('GENERATING','DECIDING')` 는 `@app/shared` 의 값을 복사한 것입니다.
> 나중에 누군가 상태값 이름을 바꾸면 **인덱스는 따라오지 않고, 그러면 폐기해도 재업로드가
> 열리지 않습니다.** 이번 티켓이 만든 문제는 아니고 마이그레이션 주석이 이미 경고하고
> 있지만, 이 API 의 동작이 그 인덱스에 매달려 있으므로 여기에도 적어 둡니다.
