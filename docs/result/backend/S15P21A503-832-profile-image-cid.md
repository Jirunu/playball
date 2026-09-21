# [BE] 프로필 사진(카드 CID) 저장 칸과 설정 API — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-832](https://ssafy.atlassian.net/browse/S15P21A503-832) |
| 브랜치 | `feature/S15P21A503-832-profile-image-cid` (from `develop`) |
| 계획서 | [`docs/plan/backend/S15P21A503-832-profile-image-cid.md`](../../plan/backend/S15P21A503-832-profile-image-cid.md) |
| 계약 문서 | [`fe/docs/api/user-profile-image.md`](../../../fe/docs/api/user-profile-image.md) (채택된 모양으로 갱신함) |

**한 줄 결과** — `users` 에 카드 CID 를 담는 칸 하나를 열고, `PATCH /users/{userId}` 로
설정·해제하게 했다. 남의 카드는 422 로 막고, 발행이 환불되면 프로필 사진도 함께 내린다.

---

## §0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **CID** | IPFS 에 올린 파일의 주소. `bafkrei…` 꼴 문자열이고 **`https://…` 가 아니다.** 열람 URL 은 "게이트웨이 주소 + CID" 로 화면이 조립한다 |
| **카드** | 사용자가 발행한 NFT. 그 이미지의 CID 가 `nft_mints.imageCid` 에 있다 |
| **관문** | `nft_mints.imageCid` 가 채워지는 순간. 그때 마일리지가 빠지고 재발행이 잠긴다 |
| **부분 유니크** | `nft_mints_user_pinned_unique ON ("userId") WHERE "imageCid" IS NOT NULL`. **사용자당 CID 가 최대 하나**라는 뜻이다 |
| **환불(-762)** | 발행이 실패했을 때 되돌리는 배치. `imageCid` 를 `NULL` 로 비우고 마일리지를 돌려준다 |
| **행 잠금** | 한 트랜잭션이 어떤 행을 쓰면, 같은 행을 쓰려는 다른 트랜잭션은 앞엣것이 끝날 때까지 멈춘다. 이 문서 §4 의 핵심 장치다 |

**왜 CID 를 저장하고 URL 을 저장하지 않나.** URL 을 넣으면 게이트웨이를 바꿀 때 **저장된 모든
행을 마이그레이션**해야 한다. `docs/pinata_integration.md` §6 이 컨트랙트에 대해 경고한 것과
같은 함정이다.

---

## §1. 무엇이 어디에 생겼나

```
be/
├─ prisma/
│  ├─ schema.prisma                                  ← users 에 칸 하나
│  └─ migrations/20260921063215_user_profile_image_cid/
│     └─ migration.sql                               ← ADD COLUMN 한 줄 (신규)
├─ src/
│  ├─ common/errors/codes.ts                         ← PROFILE_IMAGE_NOT_OWNED 추가
│  └─ modules/
│     ├─ users/
│     │  ├─ dto/my-profile.response.dto.ts           ← 응답에 profileImageCid
│     │  ├─ dto/update-my-profile.request.dto.ts     ← 요청에 profileImageCid
│     │  ├─ users.controller.ts                      ← 문서만. 라우트는 안 늘었다
│     │  ├─ users.service.ts                         ← 🔴 소유권 검사 + 경합 방어
│     │  └─ users.service.spec.ts                    ← 호출 순서를 못 박는다
│     └─ nft/
│        ├─ nft-mints.service.ts                     ← 🔴 revert 가 프로필도 내린다
│        └─ nft-mints.service.spec.ts
└─ test/
   ├─ profile-image.integration-spec.ts              ← 신규. 실 DB 14검사
   └─ profile-update.e2e-spec.ts                     ← 응답 필드 목록 갱신

fe/
├─ docs/api/user-profile-image.md                    ← 계약 정본을 채택본으로
└─ src/features/auth/
   ├─ api/authApi.ts                                 ← 경로·바디 키 두 줄
   ├─ adapters/authAdapterPort.ts                    ← 주석만
   └─ model/types.ts                                 ← 주석만
```

**새로 만든 엔드포인트가 없다.** 기존 `PATCH /api/v1/users/{userId}` 에 칸 하나를 더했다.

### 데이터가 흐르는 모양

```
[화면] /card 토글
   │
   ▼  PATCH /api/v1/users/{userId}   { "profileImageCid": "bafkrei…" }
[SelfOnlyGuard]  경로 userId 와 세션이 같은가 ─── 아니면 403
   │
   ▼
[ValidationPipe]  문자열인가 · 1~100자인가 ───── 아니면 400
   │
   ▼
[UsersService.updateMyProfile]
   │   profileImageCid 가 문자열인가?
   │      아니오(undefined·null) ──▶ 지금까지와 같은 단일 UPDATE
   │      예 ──▶ ┌─ 트랜잭션 ────────────────────────────┐
   │             │ ① users 행을 쓴다  ← 여기서 행 잠금   │
   │             │ ② nft_mints 에 그 CID 가 내 것인가?   │
   │             │    없으면 throw → ① 도 되감긴다 → 422 │
   │             └───────────────────────────────────────┘
   ▼
갱신된 프로필 열한 칸
```

### 저장 자리

| 무엇 | 어디 | 비고 |
|---|---|---|
| 카드 이미지 CID(원본) | `nft_mints.imageCid` | 부분 유니크로 사용자당 1개 |
| 프로필로 쓰기로 한 CID | **`users.profileImageCid`** (신규) | `VARCHAR(100)`, NULL = 안 씀 |
| 실제 이미지 바이트 | Pinata (IPFS) | DB 에 없다 |

🔴 **`users.profileImageCid` 는 `nft_mints.imageCid` 의 사본이고 FK 가 아니다.**
`nft_mints.imageCid` 가 유니크 키가 아니라(부분 유니크는 `userId` 축이다) DB 가 지켜 줄 수
없다. **대신 두 곳이 지킨다** — 쓸 때의 소유권 검사(§3)와 환불 시 정리(§4). **둘 중 하나가
빠지면 가리키는 대상이 없는 CID 가 남는다.**

---

## §2. 코드 — 조회에 싣기 (완료 기준 1·2)

컬럼 하나와 응답 필드 하나다. 요점은 **고친 자리가 세 군데뿐**이라는 것이다.

`be/src/modules/users/users.service.ts` 는 조회와 수정이 `PROFILE_SELECT` ·
`toProfileResponse` 를 **같이 쓴다.** 그래서 칸을 하나 더하면 두 경로가 **자동으로** 같아진다.

```ts
const PROFILE_SELECT = { …, profileImageCid: true, … } as const;   // ①
type ProfileRow = { …; profileImageCid: string | null; … };        // ②
// toProfileResponse 안
profileImageCid: user.profileImageCid,                             // ③
```

**새 조회 엔드포인트를 만들지 않았다** (완료 기준 2 의 🔴). 헤더 아바타가 이미
`GET /users/{userId}` 를 읽고 있어 여기 실리면 추가 요청이 0 이다.

> `be/test/profile-update.e2e-spec.ts` 의 *"응답이 GET 과 같은 열한 필드다"* 가 목록을
> 통째로 고정한다. **이 검사가 먼저 깨져서** 수정 응답에도 칸이 실렸음을 확인했다 — 목록을
> 손으로 맞추는 대신 검사가 요구하게 두는 구조다.

---

## §3. 코드 — 설정·해제와 소유권 (완료 기준 3·4)

### 3-1. 경로를 합쳤다

티켓의 초안은 전용 경로(`PATCH /users/{userId}/profile-image`)였고, 티켓 자신이
*"한 칸으로 합치는 안도 된다"* 를 열어 두었다. **합치는 쪽을 골랐다.**

그 엔드포인트가 **이미 필요한 규칙을 갖고 있다** — `undefined` 는 "안 바꿈",
`null` 은 "지움"(`supportedTeam` 이 그렇다). 전용 경로를 파면 같은 규칙을 한 벌 더 쓴다.

```ts
// update-my-profile.request.dto.ts — supportedTeam 과 같은 규칙이다
@IsOptional()
@IsString()
@Length(1, 100)   // `VarChar(100)`. nft_mints.imageCid 와 같은 폭
profileImageCid?: string | null;
```

**대가**: FE 가 부르던 `/profile-image` 가 없어진다. `authApi.setProfileImage` 의 요청
두 줄을 이 MR 에서 함께 고쳤다(§6).

### 3-2. 🔴 남의 CID 를 막는다

```ts
const owned = await tx.nftMint.findFirst({
  where: { userId: id, imageCid },
  select: { id: true },
});
if (owned === null) throw new AppException(ERROR_CODES.PROFILE_IMAGE_NOT_OWNED, 422, …);
```

- **`findFirst` 로 충분하다.** 부분 유니크가 사용자당 1행을 보장하므로 결과는 0 또는 1
- **발행 상태를 보지 않는다.** `imageCid` 가 채워졌다는 것 자체가 *"핀이 올라갔고 이 사용자
  것"* 이다. `MINTED` 를 요구하면 **체인 확정 전에 묻는 `-830` 화면이 동작하지 않는다**
- **422 이고 400 이 아니다.** 400(`VALIDATION_FAILED`)은 전역 `ValidationPipe` 가 내는
  **모양** 위반이고 이것은 모양은 멀쩡한데 **뜻이 틀린** 거절이다.
  `NFT_MINT_TEAM_REQUIRED` · `NFT_MINT_INSUFFICIENT_MILEAGE` 와 같은 성격이다

**이 검사가 없으면 남의 카드를 자기 프로필로 걸 수 있다.** CID 는 공개망 주소라 남의 것을
알아내는 데 아무 권한도 필요 없다 — 카드 화면에 그대로 보인다.

---

## §4. 🔴 코드 — 환불과의 경합 (완료 기준 5)

### 4-1. 환불이 프로필 사진도 내린다

`nft-mints.service.ts` 의 `revert()` 트랜잭션 안, 마일리지 환급 **다음에** 한 문장을 더했다.

```ts
await tx.user.updateMany({
  where: { id: row.userId, profileImageCid: row.imageCid },
  data: { profileImageCid: null },
});
```

| 선택 | 왜 |
|---|---|
| **같은 트랜잭션** | 밖에 두면 실패했을 때 되돌릴 사람이 없다. `imageCid` 는 이미 비워져 **다음 틱이 그 행을 다시 집지 않으므로** 거짓 값이 영구히 남는다. `unpin` 을 밖에 둔 것과 다른 판단인데, 저쪽은 실패해도 Pinata 한도 문제일 뿐이고 이쪽은 **사용자에게 보이는 값**이다 |
| `where` 에 `profileImageCid` | 빠지면 이 코드가 *"환불이면 프로필을 무조건 지운다"* 가 된다 |
| `update` 가 아니라 `updateMany` | **0행이 정상이다.** 프로필로 안 걸어 둔 사용자가 대부분이고, `update` 는 그때 `P2025` 로 **환불을 통째로 깬다** |
| `imageCid` 를 미리 읽어 둔다 | 트랜잭션 안에서는 이미 `NULL` 이라 무엇을 지울지 모른다. `pinataFileId` 를 미리 읽는 것과 같은 이유다 |

🔴 **-762 의 "확실한 실패" 판정은 한 글자도 바뀌지 않았다.** `updateMany` 의 `where`(낙관적
잠금이자 이중 환불 방어)는 그대로이고, 새 문장은 *"되돌리기로 이미 결정된 뒤"* 에만 돈다.

### 4-2. 그것만으로는 안 닫히는 창이 있었다

리뷰에서 지적된 문제다. 설정은 `nft_mints` 를 **읽고** `users` 를 **쓴다.** 그 사이에 환불이
지나갈 수 있다.

```
시각   설정 요청 (T1)                       환불 배치 (T2)
─────────────────────────────────────────────────────────────────
t1    ① CID A 가 내 카드인가? → 있다
t2                                         트랜잭션 시작
t3                                         nft_mints.imageCid = NULL
t4                                         마일리지 환급
t5                                         profileImageCid 가 A 면 지움 → 0행 (아직 비어 있다)
t6                                         커밋
t7    ② profileImageCid = A 저장           ← 없어진 카드를 가리킨다 ❌
```

**Postgres 는 두 트랜잭션이 같은 행을 쓸 때만 순서를 강제한다**(행 잠금). 위에서는 T1 이
`nft_mints` 를 읽기만 하므로 겹치는 쓰기가 없어 아무도 막지 않는다.

### 4-3. 닫은 방법 — **쓰기를 먼저, 확인을 나중에**

`revert` 는 마일리지 환급 때문에 **이미 `users` 행을 쓴다.** 설정도 `users` 행을
**확인보다 먼저** 쓰면 둘이 그 잠금에서 줄을 선다.

```ts
private async updateWithOwnedImage(id, request, imageCid): Promise<ProfileRow> {
  return this.prisma.$transaction(async (tx) => {
    // ① 먼저 쓴다 — 이 행 잠금이 환불 트랜잭션과 우리를 줄 세운다.
    const user = await tx.user.update({ where: { id }, data: request, select: PROFILE_SELECT });

    // ② 쓴 뒤에 확인한다. 환불이 먼저 커밋됐다면 여기서 사라진 것이 보이고 ① 도 되감긴다.
    const owned = await tx.nftMint.findFirst({ where: { userId: id, imageCid }, select: { id: true } });
    if (owned === null) throw …PROFILE_IMAGE_NOT_OWNED…;

    return user;
  });
}
```

**확인이 먼저면 안 되는 이유**가 이것이다. 확인은 잠금을 쥐지 않는다. 쓰기가 잠금을 쥐므로,
쓰기가 먼저여야 그 뒤로 환불이 끼어들 수 없다.

| 먼저 잠근 쪽 | 무슨 일이 일어나나 | 최종 |
|---|---|---|
| 설정 | 환불이 자기 환급에서 **블록** → 설정이 통과·커밋 → 환불이 풀려 우리 값을 지운다 | `null` ✅ |
| 환불 | 설정의 `update` 가 **블록** → 환불 커밋 → 설정이 쓴 뒤 확인에서 걸려 **롤백 · 422** | `null` ✅ |

**검토했다가 안 쓴 것**

| 안 | 왜 안 썼나 |
|---|---|
| `$executeRaw` 한 문장 (`UPDATE … WHERE EXISTS …`) | 원시 SQL 이라 `@updatedAt` 과 Prisma 타입을 잃고, 0행일 때 "사용자 없음" 과 "내 카드 아님" 을 가르려면 조회가 한 번 더 필요하다 |
| `Serializable` 격리 수준 | `40001` 재시도 처리가 필요한데 저장소에 선례가 없다 |

### 4-4. ⚠️ 이 방어가 기대고 있는 것

**`NftMintsService.revert` 가 `users` 행을 쓴다**(마일리지 환급)는 사실 하나다. 환급을 다른
방식으로 바꾸면(예: 원장 테이블로 분리) **이 방어가 조용히 사라진다.**

그래서 **양쪽 파일에 서로를 가리키는 주석**을 남겼다 — `users.service.ts` 의
`updateWithOwnedImage` 머리말과 `nft-mints.service.ts` 의 환급 `update` 위.

---

## §5. 검증 — 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm migrate --name user_profile_image_cid` | ✅ `ALTER TABLE "users" ADD COLUMN "profileImageCid" VARCHAR(100);` 생성·적용 |
| `pnpm generate` | ✅ Prisma Client 7.9.1 |
| `pnpm --filter be test` | ✅ **82 suites / 1873 tests** |
| `jest --config ./test/jest-e2e.json profile-image` | ✅ **14 / 14** (신규) |
| `… my-profile profile-update nft-mint-refund` | ✅ 47 / 47 |
| `pnpm --filter be test:e2e` (전체) | ✅ **55 suites / 1077 tests**, 97s. 5 suites skipped ⚠️ |
| `pnpm lint` | ✅ (be · shared · fe) |
| `pnpm typecheck` | ✅ (be · fe · shared · contracts) |
| `pnpm depcruise` | ✅ 위반 없음 (423 modules) |
| `pnpm fe:build` | ✅ 490 modules, 2.69s |

### 5-1. 🔴 검사가 실제로 무엇을 잡는지 확인했다

**초록불을 믿지 않고 두 번 실험했다.**

**실험 ①** — `updateWithOwnedImage` 의 순서를 **일부러 뒤집어**(확인 → 저장) 돌렸다.

| 검사 | 뒤집었을 때 |
|---|---|
| `users.service.spec.ts` — *"소유권 확인보다 저장이 먼저다"* | ❌ **실패한다** (제대로 잡는다) |
| `profile-image.integration-spec.ts` — 동시 실행 | ⚠️ **3회 모두 통과한다** |

동시 실행 검사가 **아무것도 증명하지 못한다**는 뜻이다. HTTP 요청이 가드·인증 조회를 거치는
동안 `revert` 는 이미 서비스 직접 호출이라, **위험한 끼어들기 구간이 자연히 재현되지 않는다.**
그대로 뒀으면 "동시성을 검사한다" 고 믿는 장식용 검사가 남을 뻔했다.

**그래서 결정적인 검사를 따로 만들었다** — *"환불이 `users` 행 잠금에서 기다린다 — 방어의
전제"*. 설정 경로가 하는 일을 손으로 재현한다.

```ts
await prisma.$transaction(async (tx) => {
  await tx.user.update({ where: { id: idA }, data: { profileImageCid: CID_A } });
  pending = mints.revert(mintId).then(() => { settled = true; … });
  await sleep(300);
  expect(settled).toBe(false);   // ← 잠금이 안 걸리면 여기서 깨진다
});
await expect(pending).resolves.toBe(true);
expect(await storedCid()).toBeNull();
```

§4-4 의 전제(*"환불도 같은 행을 쓴다"*)가 **사실인지를 DB 에 직접 묻는다.** 동시 실행 검사는
**연기 검사**로 이름과 주석을 고쳐, 무엇을 증명하고 무엇을 증명하지 않는지 적어 두었다.

**실험 ②** — 실험 ① 뒤 원본과 `diff` 로 **바이트 단위 원상 복구**를 확인했다.

### 5-2. 신규 통합 검사가 고정하는 것

| 무리 | 검사 |
|---|---|
| 설정·해제 | 내 카드 CID 저장 · **본인 조회 응답에도 실림** · `null` 해제 · 칸을 빼면 안 바뀜 · 다른 칸과 함께 |
| 🔴 남의 CID | 남의 카드 422 · 아무도 안 가진 CID 422 · **거절되면 같은 요청의 다른 칸도 안 바뀜** · 남의 `userId` 403 |
| 🔴 환불 | 환불이 프로필을 내림 · 프로필 미설정이어도 환불 성공 · 환불이 먼저면 422 · **행 잠금 전제** · 동시 실행(연기) |

> **검사가 내 fixture 의 버그를 먼저 잡았다.** `reset()` 이 `phone` 을 안 되돌려, 앞 검사가
> 바꾼 값이 *"거절되면 다른 칸도 안 바뀐다"* 의 기준선을 오염시켰다. `profile-update.e2e-spec.ts`
> 가 같은 함정을 주석으로 경고하고 있던 자리다.

---

## §6. FE 변경 — 두 줄과 문서

경로를 합쳤으므로 FE 가 부르던 `/profile-image` 가 없어진다. **고치지 않으면 토글이 404 로
깨진 채 남는다.** 티켓이 *"어댑터 한 줄"* 로 예상한 부분이고, 사용자 확인을 받고 고쳤다.

```ts
// fe/src/features/auth/api/authApi.ts — setProfileImage
const response = await apiRequest<unknown>(usersBase(userId), {   // ← /profile-image 제거
  method: 'PATCH',
  body: { profileImageCid: imageCid },                            // ← 키 이름
})
```

**안 바뀐 것**: `mockAuthAdapter`(HTTP 를 타지 않는다) · `httpAuthAdapter` ·
`useProfileImage` · `AppHeader` · `parseMyProfile`. 전부 어댑터 뒤에 있다.

그 밖에 **주석 두 곳**이 *"BE 에 아직 없다"* 라고 적혀 있어 머지 순간 거짓이 된다 —
`authAdapterPort.ts` 와 `model/types.ts` 를 현재 사실로 고쳤다.

계약 정본 `fe/docs/api/user-profile-image.md` 는 **초안 → 채택본**으로 갱신했다. 초안과
달라진 절(§2-3 경로 · §2-5 환불)에 🔄 를 붙여 어디가 바뀌었는지 보이게 했다.

**FE 문구 사전(`fe/src/app/api/client.ts`)은 건드리지 않았다.** 서버가 실어 보내는 message
(`"이 카드의 이미지가 아닙니다."`)가 그대로 쓰이므로 필요 없다.

---

## §7. 아직 안 끝난 것 · 남은 위험

### 7-1. 완료 기준 대비

| # | 기준 | 상태 |
|---|---|---|
| 1 | URL 이 아니라 CID 를 저장 | ✅ `VARCHAR(100)`, nullable, FK 없음 |
| 2 | 본인 조회 응답에 싣기 (새 엔드포인트 금지) | ✅ 라우트가 늘지 않았다 |
| 3 | 설정·해제 | ✅ **단 경로는 `PATCH /users/{userId}` 로 합쳤다** (티켓이 허용한 대안) |
| 4 | 남의 CID 차단 | ✅ 422 `PROFILE_IMAGE_NOT_OWNED` |
| 5 | 환불 시 처리 결정 | ✅ 같은 트랜잭션에서 함께 비운다 + 경합 방어 |

**못 채운 기준은 없다.** 3 번은 모양이 초안과 다르므로 계약 문서와 FE 를 함께 맞췄다.

### 7-2. 남은 위험

1. 🔴 **§4-4 의 의존.** 경합 방어가 *"환불이 `users` 행을 쓴다"* 에 기대고 있다. 환급 방식을
   바꾸는 사람이 주석을 못 보면 조용히 뚫린다. **코드로 강제할 수단이 없어 주석 두 개가
   유일한 방어다.**
2. ⚠️ **동시 실행 검사는 연기 검사다.** §5-1 대로 순서를 뒤집어도 통과한다. 실제 회귀를
   잡는 것은 단위 검사(호출 순서)와 잠금 전제 검사 **둘이고, 그 둘이 빠지면 방어가 검사
   없이 남는다.**
3. ⚠️ **`users.profileImageCid` 에 참조 무결성이 없다.** 환불 말고 `nft_mints.imageCid` 를
   비우는 경로가 나중에 생기면 **그쪽도 프로필을 내려야 한다.** 현재 비우는 곳은
   `revert` 하나뿐이고(`NftExpiryService` 는 `imageCid IS NULL` 인 행만 건드린다) 그것을
   확인했다.
4. ⚠️ **다른 사람의 프로필 사진은 여전히 볼 수 없다.** 티켓 범위 밖이다. 조사해 본 결과는
   아래와 같고, **후속 티켓은 팀에서 따로 끊기로 했다**(2026-09-21).

   - `GET /users/{userId}` 는 `SelfOnlyGuard` 라 남의 것을 못 읽는다. 그래서 **남이
     등장하는 응답에 CID 를 함께 실어야 한다** — 따로 조회를 파면 댓글 20개에 요청이 20번이다
   - 대상은 **댓글**(`CommentAuthorDto`)이다. `comments.service.ts` 의 `rowSelect` 가 이미
     `user` 를 조인하고 있어 `profileImageCid: true` 한 칸이면 **추가 쿼리가 0** 이고,
     묘비는 `author` 자체를 안 만들어 CID 도 자동으로 안 나간다
   - 추첨 당첨자(`RaffleWinnerDto`)는 `userId` 조차 없어 FE 가 **닉네임 문자열로 본인을
     판별**한다. 아바타를 붙이려면 그 판별부터 고쳐야 해서 성격이 다른 작업이다
   - 🔴 **공개 범위가 달라진다.** 댓글 목록은 비로그인도 읽는다(`CommentAuthorDto` 가
     `walletAddress` 를 막아 둔 이유). 카드 이미지는 얼굴 사진에서 생성된 것이라,
     싣는 순간 누구나 보게 된다. 기본값이 `null` 인 **옵트인**이라 문제없다고 보지만
     조용히 정할 일이 아니다
   - FE 는 **어댑터 한 줄이 아니다.** 아바타 로직(`HeaderAvatar`)이 `AppHeader.tsx` 안의
     로컬 함수라 공용으로 올려야 하고, 파서·`LiveComment` 유니온 타입·목업·말풍선
     레이아웃이 붙는다

### 7-3. 실행하지 못한 검증

- ⚠️ **전체 e2e 60개 중 5개가 건너뛰어졌다.** 초록불이지만 **그 5개는 검증되지 않았다.**
  체인 실어댑터 스펙 셋(`rpc-chain` · `rpc-claim` · `rpc-withdrawal`)이 `CHAIN_E2E_*`
  환경변수 미설정으로 스킵된다 — 이 저장소의 상시 조건이고 이 티켓과 무관하다
  (`mapEthersError` 실분류 · `isNonceUsed` · 실제 revert 동작이 확인되지 않는다).
- **실제 화면에서 눌러 보지 않았다.** FE 어댑터 변경은 `pnpm fe:build` 까지만 확인했다.
  화면 왕복(`/card` 토글 → 헤더 아바타 갱신)은 사람이 한 번 봐야 한다.

### 7-4. 보고만 하고 고치지 않은 것

`users.service.spec.ts` 의 *"열 컬럼만 select 한다"* 라는 검사 이름이 실제 컬럼 수(13)와
맞지 않는다. **이 티켓 전부터 그랬고**(원래 12개였다) 이름뿐이라 건드리지 않았다.
