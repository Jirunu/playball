# [BE] 프로필 사진(카드 CID) 저장 칸과 설정 API — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-832](https://ssafy.atlassian.net/browse/S15P21A503-832) |
| 제목 | [BE] 프로필 사진(카드 CID) 저장 칸과 설정 API |
| 브랜치 | `feature/S15P21A503-832-profile-image-cid` (from `develop`) |
| 담당 | 이정태 (BE) |
| 계약 초안 | [`fe/docs/api/user-profile-image.md`](../../../fe/docs/api/user-profile-image.md) |
| 선행 | -830(`/card` 토글) · -831(헤더 아바타) — **둘 다 머지됐고 목업으로 돌고 있다** |

**완료 기준 (티켓 원문 요약)**

1. 🔴 URL 이 아니라 CID 를 저장한다 — `User.profileImageCid String? @db.VarChar(100)`
2. 본인 조회(`GET /users/{userId}`) 응답에 싣는다. **새 조회 엔드포인트를 만들지 않는다.** `PATCH /users/{userId}` 응답도 같은 모양
3. 설정·해제 — 요청 `{ imageCid }`, 응답은 갱신된 프로필
4. 🔴 남의 CID 를 막는다 — 그 사용자의 `nft_mints` 행에 있는 값인지 확인, 아니면 400/422
5. ⚠️ 환불(-762)로 `imageCid` 가 비워질 때 `profileImageCid` 를 어떻게 할지 **BE 가 정한다**

---

## 0. 결정 기록 (2026-09-21 사용자 확인)

이 계획서 초안의 열린 질문 다섯 개에 대한 답이다. 아래 본문은 이 결정을 반영한 것이다.

| # | 결정 | 근거 |
|---|---|---|
| ① | **경로를 `PATCH /users/{userId}` 에 한 칸으로 합친다** (티켓 ⚠️ 의 대안 쪽) | 엔드포인트를 늘리지 않는다. 티켓이 명시적으로 허용한 안이다 |
| ② | **FE 어댑터 한 줄을 이 MR 에서 같이 고친다** | 합치면 FE 가 부르는 `/profile-image` 가 없어져 토글이 404 로 깨진다. 계약과 FE 가 **같이 떨어져야** 한다 |
| ③ | **새 에러 코드 `PROFILE_IMAGE_NOT_OWNED` (422)** | 모양 위반(400)과 뜻 위반(422)을 가르는 저장소 기존 갈래 |
| ④ | **환불은 같은 트랜잭션에서 `profileImageCid` 를 함께 비운다** | §3-6 |
| ⑤ | **동시성은 "쓰기 후 확인" 으로 닫는다** | §3-7 |
| ⑥ | `pnpm infra:up` 으로 로컬 DB 를 띄워 마이그레이션을 생성·적용한다 | — |

---

## 1. 왜 이 작업이 필요한가

발행한 NFT 카드를 프로필 사진으로 쓰는 기능에서 **FE 는 이미 끝났다.** `-830` 이
`/card` 화면의 토글과 발행 직후 질문을, `-831` 이 헤더 아바타를 만들어 머지했다.
그런데 그 선택을 **저장할 자리가 서버에 없다.**

지금 `VITE_AUTH_ADAPTER=http` 로 띄우면 이렇게 된다.

- `PATCH /users/{userId}/profile-image` → **404.** 토글이 항상 실패한다
- `GET /users/{userId}` 응답에 `profileImageCid` 가 없다 → FE 파서가 `null` 로 두어
  화면이 죽지는 않지만 **아바타가 영원히 빈 동그라미**다

배포 환경에서 이 기능은 **한 번도 동작한 적이 없다.** 이 티켓이 그 구멍 하나를 메운다.

**새로 보관할 이미지는 없다.** 카드 이미지는 이미 Pinata 에 있고 CID 가
`nft_mints.imageCid` 에 있다. 부분 유니크 인덱스
`nft_mints_user_pinned_unique ON ("userId") WHERE "imageCid" IS NOT NULL` 이
사용자당 최대 1개를 보장하므로 **"내 카드의 CID" 는 언제나 0개 아니면 1개**다.
업로드도, 파일 저장소도, 새 의존성도 필요 없다 — `users` 에 칸 하나다.

---

## 2. 현재 상태

### 있는 것

| 무엇 | 어디 |
|---|---|
| 카드 CID | `nft_mints.imageCid` (`VarChar(100)`, `ipfs://` 접두사 없음) |
| 사용자당 1개 보장 | 부분 유니크 `nft_mints_user_pinned_unique` (마이그레이션 `20260917074339_add_nft_mints`) |
| 본인 프로필 조회 | `GET /users/{userId}` → `UsersService.getMyProfile` → `PROFILE_SELECT` → `toProfileResponse` |
| 본인 프로필 수정 | `PATCH /users/{userId}` → `updateMyProfile`. 연락처·구단 다섯 칸 |
| 인가 | `SelfOnlyGuard` (전역 `APP_GUARD`). 컨트롤러에 데코레이터가 붙지 않는다 |
| 조회·수정 응답 일치 | `PROFILE_SELECT` 와 `toProfileResponse` 를 두 경로가 **같이 쓴다** |
| 환불 | `NftMintsService.revert` 가 `$transaction` 안에서 `imageCid`·`pinataFileId`·`generatedImage` 를 비우고 마일리지를 돌려준다. 호출부는 `NftRefundService` |
| 열람 URL 조립 | FE `fe/src/features/nft-cards/lib/ipfsGateway.ts` |

### 없는 것

- `users.profileImageCid` 컬럼
- 프로필 응답의 `profileImageCid` 필드
- 프로필 사진을 설정·해제하는 경로
- 소유권 검사(요청 CID 가 그 사용자 카드인지)
- 환불 시 `profileImageCid` 정리

### FE 가 지금 기대하는 모양

- `fe/src/features/auth/api/authApi.ts:252` — `PATCH {usersBase}/profile-image`,
  바디 `{ imageCid }`. 🔴 **결정 ① 로 경로가 바뀌므로 이 함수를 고친다**(§3-8)
- `fe/src/features/auth/api/authApi.ts:87` — `profileImageCid: optionalString(...)`.
  없으면 `null`. **응답 모양은 안 바뀌므로 그대로 둔다**
- `fe/src/features/nft-cards/hooks/useProfileImage.ts` — 실패는 `toErrorView` 로 일반 문구.
  **특정 에러 코드를 분기하지 않는다** → 결정 ③ 이 FE 를 깨지 않는다

---

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. 스키마 · 마이그레이션

**`be/prisma/schema.prisma`** — `model User` 에 한 칸.

```prisma
/// 프로필 사진으로 쓰기로 한 **카드 이미지의 CID** (S15P21A503-832).
/// 🔴 URL 이 아니다. 게이트웨이가 바뀌면 저장된 모든 행을 고쳐야 한다.
/// NULL = 안 씀. `nft_mints.imageCid` 의 사본이며 FK 가 아니다.
profileImageCid String? @db.VarChar(100)
```

- **FK 를 걸지 않는다.** `nft_mints.imageCid` 는 유니크 키가 아니다(부분 유니크는 `userId`
  축이다). 참조 무결성은 쓰기 시점 검사(3-4)와 환불 시 정리(3-6)가 대신한다
- 기본값·백필 없음. 기존 회원은 전부 `NULL` 이고 그것이 "안 씀" 이다

**`be/prisma/migrations/<타임스탬프>_user_profile_image_cid/migration.sql`** —
`pnpm infra:up` 으로 로컬 DB 를 띄운 뒤 `pnpm migrate`(= `prisma migrate dev`)가 생성한다.
`ADD COLUMN` 한 줄이라 기존 행에 잠금 부담이 없다. 이어서 `pnpm generate`.

### 3-2. 응답 DTO

**`be/src/modules/users/dto/my-profile.response.dto.ts`** — 필드 하나 추가.

```ts
@ApiProperty({ description: '…', nullable: true, example: 'bafkrei…' })
profileImageCid!: string | null;
```

조회·수정이 **같은 DTO 를 쓴다** — 완료 기준 2 가 요구하는 "같은 모양" 이 구조로 강제된다.

### 3-3. 조회에 싣기

**`be/src/modules/users/users.service.ts`**

- `PROFILE_SELECT` 에 `profileImageCid: true`
- `ProfileRow` 타입에 `profileImageCid: string | null`
- `toProfileResponse` 에 한 줄

이 셋이 한 곳이라 `GET` 과 `PATCH` 두 경로가 자동으로 같아진다.
**완료 기준 2 는 여기까지로 끝난다** — 새 조회 엔드포인트가 없다.

### 3-4. 설정·해제 — `PATCH /users/{userId}` 에 칸 하나 (결정 ①)

**`be/src/modules/users/dto/update-my-profile.request.dto.ts`** — 여섯 번째 칸.

```ts
@ApiPropertyOptional({
  description: '프로필 사진으로 쓸 카드 이미지의 CID. 보내지 않으면 그대로 두고, `null` 이면 해제한다',
  nullable: true,
})
@IsOptional()
@IsString()
@Length(1, 100)   // `VarChar(100)`. nft_mints.imageCid 와 같은 폭
profileImageCid?: string | null;
```

`supportedTeam` 과 **같은 규칙**이다 — `@IsOptional()` 이 `undefined`(안 바꿈)와
`null`(해제)을 둘 다 통과시키고, 가르는 일은 Prisma 가 한다. 부분 수정 엔드포인트라
이 의미가 이미 서 있는 자리이고, 그 점이 경로를 합칠 때의 이득이다.

**컨트롤러는 한 줄도 바뀌지 않는다.** 새 라우트가 없다.

**`be/src/modules/users/users.service.ts`** `updateMyProfile`

```
빈 바디 검사 (그대로)
profileImageCid 가 문자열이면 → 소유권이 필요한 경로 (§3-7)
그 외(undefined · null)       → 지금과 같은 단일 update
```

- 해제(`null`)에는 소유권 검사가 없다. 지우는 데 확인할 것이 없다
- 발행 상태(`MINTING` / `MINTED`)를 구분하지 않는다. `imageCid` 가 채워졌다는 것 자체가
  "핀이 올라갔고 이 사용자 것" 이라는 뜻이고, `-830` 이 **발행 직후**(체인 확정 전) 묻는
  화면이라 `MINTED` 를 요구하면 그 화면이 동작하지 않는다
- 사용자 행이 없으면 기존 `sessionGone()`(401)과 같은 판단. `P2025` 를 그렇게 다룬다

### 3-5. 남의 CID 거절 (완료 기준 4, 결정 ③)

**`be/src/common/errors/codes.ts`** — 새 코드 하나.

```
PROFILE_IMAGE_NOT_OWNED  (422)
```

`VALIDATION_FAILED`(400)를 재사용하지 않는 이유는 저장소의 기존 갈래와 같다 —
그 코드는 **모양** 위반(전역 `ValidationPipe` 가 내는 것)이고, 이것은 모양은 멀쩡한데
**뜻이 틀린** 거절이다. `NFT_MINT_TEAM_REQUIRED`(422) ·
`NFT_MINT_INSUFFICIENT_MILEAGE`(422)가 같은 성격이다.

### 3-6. 환불 시 정리 (완료 기준 5, 결정 ④)

**`be/src/modules/nft/nft-mints.service.ts`** `revert()`

- 선행 `findUnique` 의 `select` 에 `imageCid: true` 를 더한다 (트랜잭션이 비우기 전에
  읽어 둔다 — `pinataFileId` 를 미리 읽는 것과 **같은 이유**다)
- `moved.count > 0` 이후, 마일리지 환급 **다음에** 한 문장:

```ts
await tx.user.updateMany({
  where: { id: row.userId, profileImageCid: row.imageCid },
  data: { profileImageCid: null },
});
```

**왜 이렇게 정했나**

- 티켓의 우려는 *"-762 의 **확실한 실패** 판정을 건드리는 일"* 인데, 이 변경은 그 판정에
  **아무것도 더하지 않는다.** `updateMany` 의 `where`(= 낙관적 잠금이자 이중 환불 방어)는
  한 글자도 바뀌지 않고, 새 문장은 **되돌리기로 이미 결정된 뒤**에만 실행된다
- 같은 트랜잭션이어야 하는 이유: 밖에 두면 그 호출이 실패했을 때 되돌릴 사람이 없다.
  `imageCid` 는 이미 비워졌으므로 다음 틱이 그 행을 다시 집지 않는다 — **영구히 거짓인
  값이 남는다.** `pinataFileId` 를 트랜잭션 밖 best-effort 로 둔 것과 다른 판단인데,
  저쪽은 실패해도 Pinata 한도 관리 문제일 뿐이고 이쪽은 **사용자에게 보이는 값**이다
- `where` 에 `profileImageCid: row.imageCid` 를 싣는다. **다른 카드를 걸어 둔 사용자의
  프로필을 지우지 않게** 하는 조건이다. 지금 구조상 CID 는 하나뿐이지만, 조건이 없으면
  이 코드가 *"환불이 일어나면 프로필을 무조건 지운다"* 가 된다
- `updateMany` 인 것은 0행을 정상으로 받기 위해서다. `update` 는 `P2025` 를 던져
  **프로필을 안 걸어 둔 사용자의 환불이 실패한다**

### 3-7. 🔴 설정과 환불이 동시에 돌 때 (결정 ⑤)

§3-6 만으로는 안 닫히는 창이 있다. 설정 경로가 `nft_mints` 를 **읽고** `users` 를 **쓰는**
동안, 환불이 그 사이를 지나갈 수 있다.

```
시각   설정 요청 (T1)                       환불 배치 (T2)
─────────────────────────────────────────────────────────────────
t1    ① CID A 가 내 카드인가? → 있다
t2                                         트랜잭션 시작
t3                                         nft_mints.imageCid = NULL
t4                                         마일리지 환급
t5                                         profileImageCid 가 A 면 지운다 → 0행 (아직 비어 있다)
t6                                         커밋
t7    ② profileImageCid = A 저장           ← 없어진 카드를 가리킨다 ❌
```

Postgres 는 **두 트랜잭션이 같은 행을 쓸 때만** 순서를 강제한다(행 잠금). 여기서는
T1 이 `nft_mints` 를 읽기만 하므로 겹치는 쓰기가 없어 아무도 막지 않는다.

**닫는 방법 — 쓰기를 먼저 하고 확인을 나중에 한다.**

`revert` 는 마일리지 환급 때문에 **이미 `users` 행을 쓴다.** 설정 경로도 `users` 행을
**확인보다 먼저** 쓰면 둘이 그 행 잠금에서 만나 줄을 선다.

```ts
private async updateWithOwnedImage(id, request, imageCid) {
  return this.prisma.$transaction(async (tx) => {
    // ① 먼저 쓴다 — 이 행 잠금이 환불 트랜잭션과 우리를 줄 세운다.
    const user = await tx.user.update({ where: { id }, data: request, select: PROFILE_SELECT });

    // ② 쓴 뒤에 확인한다. 환불이 먼저 커밋됐다면 여기서 사라진 것이 보이고 ① 도 되감긴다.
    const owned = await tx.nftMint.findFirst({ where: { userId: id, imageCid }, select: { id: true } });
    if (owned === null) throw notOwned();   // → 422

    return this.toProfileResponse(user);
  });
}
```

**확인이 먼저면 안 되는 이유**가 이것이다. 확인은 잠금을 쥐지 않는다. 쓰기가 잠금을
쥐므로, 쓰기가 먼저여야 그 뒤로 환불이 끼어들 수 없다.

| 순서 | 무슨 일이 일어나나 | 최종 |
|---|---|---|
| 설정이 먼저 잠금 | 환불이 자기 환급(`tx.user.update`)에서 **블록** → 설정은 확인을 통과해 커밋 → 환불이 풀려 `profileImageCid = A` 를 **지운다** | `null` ✅ |
| 환불이 먼저 잠금 | 설정의 `update` 가 **블록** → 환불 커밋 → 설정이 풀려 쓴 뒤 확인 → `imageCid` 가 없다 → **롤백 · 422** | `null` ✅ |

⚠️ **이 안전성은 "`revert` 가 같은 `users` 행을 쓴다" 는 사실에 기대고 있다.** 환불이
마일리지를 안 건드리게 바뀌면 조용히 뚫린다 — **양쪽 코드에 서로를 가리키는 주석을
남긴다.**

> 대안으로 `$executeRaw` 한 문장(`UPDATE … WHERE EXISTS …`)과 `Serializable` 격리
> 수준을 검토했다. 전자는 `@updatedAt` 과 Prisma 타입을 잃고, 후자는 `40001` 재시도
> 처리가 필요한데 저장소에 선례가 없다.

### 3-8. FE 어댑터 한 줄 (결정 ②)

경로를 합쳤으므로 FE 가 부르는 `/profile-image` 가 없어진다. **고치지 않으면 토글이
404 로 깨진다** — 지금과 같은 상태가 된다.

**`fe/src/features/auth/api/authApi.ts`** `setProfileImage` — 경로와 바디 키만 바꾼다.

```ts
const response = await apiRequest<unknown>(usersBase(userId), {
  method: 'PATCH',
  body: { profileImageCid: imageCid },
})
```

- `mockAuthAdapter` · `httpAuthAdapter` · `useProfileImage` · `AppHeader` 는 **안 바뀐다.**
  목업은 HTTP 를 타지 않고, 나머지는 어댑터 뒤에 있다
- 응답 파서(`parseMyProfile`)도 안 바뀐다 — 응답 모양이 그대로다

**`fe/docs/api/user-profile-image.md`** — 계약 정본이므로 채택된 모양으로 고친다
(상태표, §2-3 경로, §3 의 "BE 에 아직 없다" 경고).

### 3-9. 문서

`be/src/modules/README.md` 는 **고치지 않는다.** §4 `users` 는 `GET` 셋만 적고 있고
`PATCH /users/:userId` 는 원래 목록에 없다. 라우트가 늘지 않았으므로 적을 것이 없다.
(`readme-routes.spec.ts` 는 *문서 → 실재* 한 방향만 본다.)

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 컬럼 추가 | `pnpm infra:up` → `pnpm migrate` → `pnpm generate`. `User` 타입에 `profileImageCid` |
| 2 | 조회에 실린다 | `users.service.spec.ts` — `getMyProfile` 이 `profileImageCid` 를 돌려준다 (값 있음 / `null` 둘 다) |
| 3 | 수정 응답도 같다 | `users.service.spec.ts` — `updateMyProfile` 응답에 같은 칸 |
| 4 | 설정 | `users.service.spec.ts` — 내 카드 CID → 트랜잭션 경로로 가고 `user.update` 가 그 값으로 불린다 |
| 5 | 해제 | `users.service.spec.ts` — `null` → **소유권 조회를 하지 않고** 단일 `update` 로 간다 |
| 6 | 🔴 남의 CID | `users.service.spec.ts` — `nftMint.findFirst` 가 `null` → `PROFILE_IMAGE_NOT_OWNED` 422 |
| 7 | 🔴 쓰기가 확인보다 **먼저** | `users.service.spec.ts` — 호출 순서를 기록해 `user.update` → `nftMint.findFirst` 순인지 본다. 뒤집히면 §3-7 이 무효다 |
| 8 | 다른 칸과 함께 보내도 된다 | `users.service.spec.ts` — `{ nickname, profileImageCid }` 가 한 `update` 에 실린다 |
| 9 | 남의 userId | e2e — 다른 사용자 id 로 `PATCH` → 403 (`SelfOnlyGuard`) |
| 10 | 전체 왕복 | e2e — 발행 행을 심고 설정 → `GET` 에 실림 → 해제 → `null` |
| 11 | e2e 남의 CID | e2e — 남의 카드 CID → 422, DB 값이 안 바뀐다 |
| 12 | 🔴 환불이 비운다 | `nft-mints.service.spec.ts` — `revert` 후 `tx.user.updateMany` 가 `{ id, profileImageCid: cid }` 조건으로 불린다 |
| 13 | 환불이 다른 프로필을 안 지운다 | 같은 spec — `where` 에 `profileImageCid` 조건이 실려 있는지 |
| 14 | 🔴 동시 실행 — 환불이 먼저 | integration — 환불을 커밋한 **뒤** 설정 → 422 이고 `profileImageCid` 는 `null` |
| 15 | 🔴 동시 실행 — 설정이 먼저 | integration — 설정을 커밋한 **뒤** 환불 → `profileImageCid` 가 `null` 로 정리된다 |
| 16 | 🔴 진짜 동시 실행 | integration — 둘을 `Promise.all` 로 던진다. **어느 쪽이 이기든** 최종 `profileImageCid` 가 `null` |
| 17 | 환불 판정 불변 | 기존 `nft-mints.service.spec.ts` · `nft-refund.service.spec.ts` · `nft-mint-refund.integration-spec.ts` 가 **수정 없이** 통과 |
| 18 | FE 빌드 | `pnpm fe:build` (FE 파일을 건드렸으므로) |
| 19 | 린트·타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |
| 20 | 모듈 경계 | `pnpm depcruise` — `users` 가 `modules/nft` 를 import 하지 않는다(Prisma 로만 읽는다) |

테스트 파일 배치: 단위는 기존 `users.service.spec.ts` · `nft-mints.service.spec.ts` 에
절을 더한다. 통합은 **새 파일 `be/test/profile-image.integration-spec.ts`** — 14~16 은
실제 DB 의 행 잠금을 봐야 하므로 mock 으로 재현할 수 없다.

---

## 5. 하지 않을 것

- ❌ **새 조회 엔드포인트** — 완료 기준 2 가 🔴 로 금지했다
- ❌ **새 쓰기 엔드포인트** — 결정 ① 로 기존 `PATCH` 에 합친다
- ❌ **남의 프로필 사진**(댓글 작성자 등) — 티켓 범위 밖. 댓글 응답 변경이 필요한 별도 작업
- ❌ **프로필 사진 직접 업로드** · 파일 저장소 · 새 의존성
- ❌ **마이페이지 프로필 사진 UI**
- ❌ **§3-8 에 적은 것 외의 모든 FE 변경.** 어댑터 함수 하나와 계약 문서뿐이다
- ❌ `nft_mints.imageCid` 에 유니크 제약 추가 / FK 도입
- ❌ `NftRefundService` · `NftExpiryService` 의 **판정 조건 변경.** `revert` 안에 한 문장을
  더할 뿐이다. (`NftExpiryService` 는 `imageCid: null` 인 행만 건드리므로 애초에 무관하다)
- ❌ 주변 코드 리팩터링 · 포맷 정리
