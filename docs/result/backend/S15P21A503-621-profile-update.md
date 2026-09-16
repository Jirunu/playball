# S15P21A503-621 · 내 정보 수정 API 신설 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-621](https://ssafy.atlassian.net/browse/S15P21A503-621) |
| **브랜치** | `feature/S15P21A503-621-profile-update` (base `develop`) |
| **계획서** | [`docs/plan/backend/S15P21A503-621-profile-update.md`](../../plan/backend/S15P21A503-621-profile-update.md) |
| **결과** | `PATCH /api/v1/users/{userId}` 를 열어 **닉네임 · 주소 · 이메일 · 전화** 네 칸을 부분 수정한다. e2e 16건 통과 |

계획서에서 벗어난 것은 없다. 응원 구단은 계획대로 범위 밖이다(§6-1).

---

## 0. 먼저 알아 둘 것

이 문서에 계속 나오는 말 넷이다. 이것만 알면 나머지가 읽힌다.

| 말 | 뜻 |
|---|---|
| **부분 수정(PATCH)** | 바꿀 칸만 보내는 방식. `{ "phone": "..." }` 만 보내면 나머지 셋은 건드리지 않는다. 전체를 보내야 하는 `PUT` 과 다르다 |
| **봉투(envelope)** | 이 저장소의 모든 응답은 `{ success, data }` 또는 `{ success, error }` 로 한 번 감싸여 나간다. `ResponseInterceptor` 가 전역에서 씌운다 |
| **`SelfOnlyGuard`** | 경로의 `{userId}` 가 로그인한 본인인지 대조하는 **전역** 가드. 컨트롤러에 아무것도 안 붙여도 걸린다 |
| **`P2002`** | Prisma 가 UNIQUE 제약 위반에 붙이는 오류 코드. 여기서는 "닉네임이 이미 남의 것" 을 뜻한다 |

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```
be/
├── src/modules/users/
│   ├── dto/
│   │   └── update-my-profile.request.dto.ts   ← 신규 (81줄)  요청 형식
│   ├── users.controller.ts                     ← +55줄        라우트·Swagger
│   └── users.service.ts                        ← +152/-22줄   수정 로직 + 매핑 통합
└── test/
    └── profile-update.e2e-spec.ts              ← 신규 (444줄) 검증 16건

docs/
├── ARCHITECTURE.md                             ← +6/-2줄      엔드포인트 표
└── api_convention.md                           ← +15/-2줄     URL·상태 코드 규칙
```

**마이그레이션이 없다.** 네 칸 모두 `users` 테이블에 이미 있다. `users.module.ts` 도
그대로다 — 컨트롤러와 서비스가 이미 등록돼 있고 메서드만 늘었다.

### 1-2. 요청 하나가 지나가는 길

```
PATCH /api/v1/users/42   { "phone": "010-7777-7777" }
   │
   ├─[1] JwtAuthGuard        전역. 토큰이 없거나 위조·만료 → 401
   ├─[2] SelfOnlyGuard       전역. 42 가 본인이 아니거나 형식이 틀림 → 403 / 400
   ├─[3] ValidationPipe      전역. DTO 에 없는 키 · 형식 위반 → 400
   │                          ↑ 지갑 주소·권한·잔액을 막는 것이 바로 여기다
   ├─[4] UsersController     경로의 42 를 버리고 세션의 userId 를 서비스에 넘긴다
   ├─[5] UsersService        빈 바디면 400 → UPDATE → P2002 면 409
   └─[6] ResponseInterceptor { success: true, data: {...9필드} } 로 감싼다
```

**막는 일의 대부분을 이 기능이 하지 않는다.** [1]·[2]·[3] 은 전부 전역 설정이고,
이 티켓이 새로 쓴 코드는 [4]·[5] 뿐이다. 그래서 검증도 *"내가 쓴 코드가 맞는가"* 보다
*"전역 장치들이 이 새 라우트에도 실제로 걸리는가"* 에 무게를 뒀다(§3).

### 1-3. API 계약

| | |
|---|---|
| **요청** | `nickname?` · `address?` · `email?` · `phone?` — 전부 선택, **보낸 것만 바뀐다** |
| **200** | 수정 반영 후의 프로필 **9필드**. `GET /users/{userId}` 와 같은 모양이다 |
| **400** | 형식 위반 · **빈 바디** · 수정 불가 필드를 보냄 · `userId` 형식 오류 → `VALIDATION_FAILED` |
| **401** | 토큰 없음·위조·만료 → `UNAUTHORIZED` / `TOKEN_EXPIRED` |
| **403** | `userId` 가 본인 아님 → `FORBIDDEN`. **없는 ID 도 같은 403** |
| **409** | 닉네임이 남의 것 → `USER_NICKNAME_DUPLICATED` |

**응답으로 9필드를 그대로 돌려주는 이유**는 화면이 수정 직후 `GET` 을 한 번 더 부르지
않게 하려는 것이다. `204 No Content` 를 쓰지 않은 것은 취향이 아니라 구조 때문이다 —
`ResponseInterceptor` 가 모든 응답에 봉투를 씌우므로 본문 없는 응답은 계약과 어긋난다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `dto/update-my-profile.request.dto.ts` — **받지 않는 것이 방어다**

네 칸뿐이고 전부 `@IsOptional()` 이다. 핵심은 **여기 없는 것**이다.

`walletAddress` · `loginId` · `role` · 잔액 네 칸은 DTO 에 두지 않았다. 전역
`ValidationPipe` 가 `whitelist: true` + `forbidNonWhitelisted: true` 로 서 있어서
([`bootstrap.ts:49`](../../../be/src/bootstrap.ts#L49)), **DTO 에 없는 키가 오면 그
자체로 400** 이다. 서비스에 `if (dto.walletAddress) throw ...` 같은 코드를 쓰지 않았다 —
일어날 수 없는 상황에 방어를 겹치면 진짜 방어선이 어디인지 흐려진다.

> 🔴 **그래서 이 방어는 전역 설정 한 줄에 매달려 있다.** `forbidNonWhitelisted` 가 꺼지면
> 지갑 주소가 조용히 수정 가능해지고, **코드 어디를 봐도 티가 나지 않는다.** 그 한 줄을
> 지키는 것이 e2e 의 `지갑 주소를 실으면 400 이고 주소는 그대로다` 검사다.

길이 상한(`50`·`255`·`100`·`20`)은 `schema.prisma` 의 `VarChar` 에서 온 값이라
`SignUpRequestDto` 와 같아야 한다. **상수 모듈로 뽑지 않았다** — 숫자 네 개를 위해 모듈을
만드는 것은 과하다. 대신 양쪽 DTO 에 서로를 가리키는 주석을 달아, 컬럼 길이를 바꿀 때
스키마 · 가입 · 수정 셋을 함께 고쳐야 한다는 것을 남겼다.

`phone` 에 정규식을 걸지 않은 것도 같은 이유다. 가입이 길이만 보는데 수정에서만 형식을
강제하면 **가입은 통과하는데 수정은 막히는 값**이 생긴다.

### 2-2. `users.service.ts` — 응답 매핑을 한 곳으로 모았다

수정 메서드를 더하면서 **조회와 수정이 각자 응답을 조립하는 상태**가 될 뻔했다. 그러면
필드가 하나 늘 때 한쪽만 고쳐져 화면이 부르는 메서드에 따라 다른 모양을 받는다. 그래서
둘을 하나로 묶었다.

```ts
const PROFILE_SELECT = { id, nickname, walletAddress, role,
                         address, email, phone, ...BALANCE_SELECT, mileageBalance };

private toProfileResponse(user: ProfileRow): MyProfileResponseDto { ... }
```

`getMyProfile` 과 `updateMyProfile` 이 **같은 `select` 와 같은 매퍼**를 쓴다. 이 정리는
같은 파일 안이고 이번 변경이 만든 중복을 없애는 것이라, 범위를 넘지 않는다.

#### `P2002` 를 닉네임 중복으로 **단정한다**

```ts
if (cause.code === 'P2002') {
  return new AppException(ERROR_CODES.USER_NICKNAME_DUPLICATED, HttpStatus.CONFLICT, ...);
}
```

이 메서드가 건드리는 네 칸 중 UNIQUE 는 `nickname` 하나뿐이다 — `email` 은 스키마 주석
그대로 *"연락처 성격이라 인증·UNIQUE 없음"* 이다. 그래서 어느 컬럼이 터졌는지 가려낼
필요가 없다.

같은 일을 하는 `duplicatedField()` 가 `auth.service.ts` 에 이미 있지만 **가져올 수 없다.**
[`be/.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs#L4) 의
`no-cross-module-import` 규칙(severity `error`)이 모듈 간 직접 import 를 막기 때문이다.
가져왔다면 `pnpm depcruise` 가 실패한다.

> ⚠️ **이 단정은 UNIQUE 칸이 하나 더 늘면 깨진다.** 그때가 그 헬퍼를 `common/` 으로
> 올릴 시점이다. 코드에 주석으로 남겼다.

미리 `findUnique` 로 중복을 확인하지 않는다. 확인과 `UPDATE` 사이에 남이 그 닉네임을
가져갈 수 있어 어차피 `P2002` 를 잡아야 한다 — 판정은 DB 가 한다.

#### 빈 바디를 400 으로 거절한다

네 칸이 전부 `@IsOptional` 이라 `{}` 는 `ValidationPipe` 를 통과한다. 그대로 두면
아무것도 안 바꾸는 `UPDATE` 가 나가고 `updatedAt` 만 밀린다. 화면이 빈 폼을 보낸 것이므로
조용히 200 을 주는 것보다 알려 주는 편이 낫다. 서비스 진입부 한 줄이다.

### 2-3. `users.controller.ts` — 경로의 `userId` 를 서비스에 넘기지 않는다

```ts
updateMyProfile(@CurrentUser() user: AuthenticatedUser, @Body() request: ...) {
  return this.usersService.updateMyProfile(user.userId, request);
  //                                        ↑ 경로의 {userId} 가 아니라 세션 값
}
```

기존 조회 세 개가 지키던 규칙 그대로다. 경로 값은 **인가에만** 쓰고 대상은 세션이 정한다.
`SelfOnlyGuard` 에 구멍이 나는 순간 그것이 남의 데이터 유출이 되기 때문인데, **이번에는
쓰기라 유출이 아니라 변조다** — 그래서 더 중요해졌다.

---

## 3. 검증 결과

### 3-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | ✅ Done (be · fe · contracts · shared 전부) |
| `pnpm lint` | ⚠️ **아래 참조** — 내 파일은 clean, 남의 파일에 기존 오류 2건 |
| `pnpm depcruise` | ✅ `no dependency violations found (347 modules, 1468 dependencies)` |
| `jest test/profile-update.e2e-spec.ts` | ✅ **16 passed, 16 total** |
| `jest test/my-profile.e2e-spec.ts` | ✅ 9 passed — 매핑 통합이 조회를 깨지 않았다 |
| `jest src/modules/users` (유닛) | ✅ 14 passed |

### 3-2. ⚠️ `pnpm lint` 가 실패로 끝난다 — 내 변경 때문이 아니다

```
be/src/common/kst-day.ts
  1:29  error  '_now' is defined but never used  @typescript-eslint/no-unused-vars
  5:33  error  '_now' is defined but never used  @typescript-eslint/no-unused-vars
```

`be/src/common/kst-day.ts` 는 **작업 트리에 있는 untracked 파일이고 이 티켓과 무관하다**
(`git status` 기준 `kst-day.ts` · `kst-day.spec.ts`, 그리고 617·648·651·652 계획서가
함께 있다 — 다른 작업이 진행 중이다). `CLAUDE.md` §2-3 대로 **건드리지 않고 보고만 한다.**

내 파일만 따로 돌리면 통과한다:

```
pnpm --filter be exec eslint "src/modules/users" "test/profile-update.e2e-spec.ts"
→ (출력 없음, exit 0)
```

> 🔴 **그대로 두면 MR 의 CI 가 이 두 줄 때문에 빨간불이다.** 저 파일의 주인이 정리하거나
> 커밋에서 빠져야 한다. 내 커밋에는 담지 않는다.

### 3-3. e2e 16건이 무엇을 확인했나

| 묶음 | 검사 |
|---|---|
| **인증과 인가** (3) | 토큰 없으면 401 · 남의 `userId` 면 403 **이고 그 계정이 안 바뀐다** · 없는 ID 도 같은 403 |
| **보낸 필드만 바뀐다** (4) | `phone` 만 → 나머지 셋 그대로(응답 + **DB 직접 확인**) · 네 칸 동시 수정 · 응답이 9필드 · **봉투가 PATCH 에도 씌워진다** |
| **닉네임 UNIQUE** (2) | 남의 닉네임 → 409 **이고 내 닉네임이 안 바뀐다** · **자기 닉네임 재전송은 200** |
| **받지 않는 것** (7) | 지갑 주소 · 권한 · 잔액 → 각각 400 **이고 DB 값 불변** · 빈 바디 400 · 이메일 형식 400 · 닉네임 51자 400 · `userId` 가 `abc` 면 400 |

**응답만 보고 끝내지 않았다.** 거절돼야 하는 검사는 전부 `prisma` 로 DB 를 다시 읽어
값이 안 바뀐 것을 확인한다 — 400 을 돌려주면서 저장은 해 버리는 경우를 배제하려는 것이다.

두 가지를 특히 일부러 넣었다:

- **`자기 닉네임을 그대로 다시 보내는 것은 통과한다`** — 화면이 폼 전체를 보낼 때 늘
  일어나는 경우다. UNIQUE 위반은 *다른 행*과 충돌할 때만이라 통과하는 것이 맞는데,
  틀리면 사용자가 전화번호만 바꾸려다 409 를 맞는다.
- **`봉투가 PATCH 에도 씌워진다`** — 이것이 **저장소의 첫 `PATCH` 라서다.** 작업 전
  `be/src` 에 `@Patch`·`@Put` 이 하나도 없었다. 인터셉터가 메서드를 가리지 않는다는 것은
  가정이었고, 가정은 검사해야 가정이 아니게 된다.

---

## 4. 완료 기준 대조

티켓의 완료 기준은 *"부분 수정이 반영되고, 중복 닉네임 · 상수에 없는 구단 · 타인
ID(403)가 스펙으로 막힌다"* 였다.

| 기준 | 상태 |
|---|---|
| 부분 수정이 반영된다 | ✅ e2e 2건 |
| 중복 닉네임이 막힌다 | ✅ e2e 1건 (409) |
| 타인 ID 가 403 이다 | ✅ e2e 2건 |
| **상수에 없는 구단이 막힌다** | ❌ **범위 밖으로 뺐다** — §6-1 |

---

## 5. 문서 갱신

| 파일 | 고친 것 |
|---|---|
| [`ARCHITECTURE.md`](../../ARCHITECTURE.md) | 엔드포인트 표에 `PATCH` 행 추가. `/users/{userId}` 하위 **"9 개 → 10 개"**, 그리고 **그중 하나가 이제 쓰기라 인가 구멍의 대가가 열람이 아니라 변조**라는 한 문단 |
| [`api_convention.md`](../../api_convention.md) | §1 유저 플로우 표에 `PATCH /users/{userId}` · "9 개 → 10 개". §2 에 **`PATCH` 는 200 이고 204 를 쓰지 않는 이유**, 그리고 **부분 수정 DTO 는 "받지 않는 것" 이 방어**라는 규칙 |

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 응원 구단 수정이 없다 — 의도한 것이다

티켓 원문은 수정 대상을 다섯으로 적었지만 **응원 구단에 해당하는 것이 저장소에 없다**
(`users` 컬럼 · `@app/shared` 상수 · 코드 참조 전수 0건). 스키마를 만드는
[S15P21A503-617](https://ssafy.atlassian.net/browse/S15P21A503-617) 이 끝나야 한다.

617 을 기다리면 주소·이메일·전화 수정까지 함께 멈추므로 갈랐다. **라우트는 이 티켓이
열어 뒀으니, 617 이 끝난 뒤에는 DTO 에 칸 하나와 검증 한 줄만 추가하면 된다.** 티켓에
코멘트로 기록했다.

> ⚠️ **617 → 621 의 `blocks` 링크는 이제 맞지 않아 보드에서 이 티켓이 막힌 것으로 보인다.**
> 남의 티켓 그래프라 임의로 지우지 않았다. 원 작성자(조은진) 확인이 필요하다.

### 6-2. 비밀번호 변경은 별도 티켓이다

[S15P21A503-650](https://ssafy.atlassian.net/browse/S15P21A503-650) 으로 새로 만들고
`relates to` 로 이었다. 하는 일이 다르다 — `tokenVersion` 을 올려 모든 기기를
로그아웃시키고, scrypt 해싱(요청당 약 33ms) 때문에 레이트리밋이 필요하다.

### 6-3. `updatedAt` 이 밀린다 — 지금은 무해하지만 나중에 문제가 된다

`schema.prisma` 의 `reconciledAt` 주석은 체인 대사 후보를 `reconciledAt < updatedAt`,
곧 *"마지막 대사 이후 **잔액이** 바뀐 사람"* 으로 설명한다. 그런데 `@updatedAt` 은
**행이 바뀌면 무엇이 바뀌었든** 밀리므로, 주소만 고친 사용자도 그 조건에 걸린다.

**현재는 문제가 되지 않는다.** [`reconcile.service.ts:93`](../../../be/src/reconcile/reconcile.service.ts#L93)
의 후보 질의가 그 조건을 쓰지 않는다 — 주석이 구현보다 앞서 있는 상태다.

그러니 이 티켓에서 고칠 것은 없다. 다만 **그 조건을 실제로 도입하는 날, 프로필 수정이
헛 대사(RPC 낭비)를 유발한다.** `markReconciled` 가 `$executeRaw` 를 쓰는 것과 같은
종류의 함정이고, 그때 이 문서를 보면 된다.

### 6-4. FE 소비처가 없다

`fe/src/features/` 에 프로필·마이페이지 feature 자체가 없다. 이 티켓은 BE 계약만 연 것이라
**사용자가 실제로 정보를 고칠 수 있게 되지는 않았다.** FE 작업은 다른 파트 몫이다.

### 6-5. `pnpm lint` 가 저장소 전체로는 실패한다

§3-2 대로 `be/src/common/kst-day.ts`(남의 untracked 파일) 때문이다. **MR 을 올리면 CI 가
빨간불일 수 있다.**

### 6-6. 실행하지 못한 검증

- **`pnpm test` 전체**를 돌리지 않았다. 바꾼 범위(users 모듈)에 해당하는 유닛·e2e 와
  회귀가 우려되는 `my-profile.e2e-spec.ts` 만 돌렸다.
- **수동 확인(Swagger UI·실제 화면)을 하지 않았다.** 소비할 화면이 아직 없다(§6-4).
- **동시 요청 상황을 만들어 보지 않았다.** 두 사람이 같은 닉네임을 동시에 요청할 때
  DB UNIQUE 가 하나를 떨어뜨린다는 것은 설계상 그런 것이고, 실제로 경합을 재현하지는 않았다.
