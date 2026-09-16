# S15P21A503-621 · 내 정보 수정 API 신설

| | |
|---|---|
| **티켓** | [S15P21A503-621](https://ssafy.atlassian.net/browse/S15P21A503-621) |
| **브랜치** | `feature/S15P21A503-621-profile-update` (base `develop`) |
| **담당** | 이예준 · SP 3 · Medium · `BE` · 에픽 [104](https://ssafy.atlassian.net/browse/S15P21A503-104) `[DEV] 3.1 사용자는 자신의 정보를 확인할 수 있다.` |
| **완료 기준** | 부분 수정이 반영되고, 중복 닉네임 · 타인 ID(403)가 스펙으로 막힌다 |
| **범위 조정** | 티켓 원문의 **응원 구단을 뺐다.** 아래 §1-2 참조. 티켓에 코멘트로 기록했다 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 지금은 가입 때 넣은 값을 영원히 못 바꾼다

`users` 테이블에는 연락처 성격의 칸이 셋 있는데(`address` · `email` · `phone`),
**이 값을 바꾸는 경로가 저장소에 하나도 없다.**

전수 검색 근거:

| 확인한 것 | 결과 |
|---|---|
| `be/src` 전체의 `@Patch` · `@Put` | **0건** |
| `users.service.ts` 의 `prisma.user.update` | 0건 (조회 세 개뿐) |
| `fe/src/features/` 의 프로필 화면 | 없음 (feature 폴더 자체가 없다) |

이게 실제로 문제가 되는 지점은 **경품 배송**이다. `raffle_winners` 가 뽑히면 상품을
보내야 하는데 주소가 가입 시점 값에 묶여 있다. 이사한 사용자는 고칠 방법이 없다.

이 티켓이 새로 발견한 일이 아니다. [`S15P21A503-172` 계획서](./S15P21A503-172-my-profile.md)가
조회 API 를 만들면서 이미 *"프로필 수정 API. 이 티켓은 조회다. `PATCH /me` 는 별도 티켓이다"*
라고 미뤄 둔 몫이다. 그 뒤 경로가 `/me` 에서 `/users/{userId}` 로 옮겨졌다(S15P21A503-409).

### 1-2. 응원 구단을 이 티켓에서 뺀 이유

티켓 원문은 수정 대상을 **닉네임 · 응원 구단 · 주소 · 이메일 · 전화** 다섯으로 적었다.
그런데 **응원 구단에 해당하는 것이 저장소에 없다.**

| 찾은 곳 | 결과 |
|---|---|
| `be/prisma/schema.prisma` 의 `model User` | `favoriteTeam` 류 컬럼 없음 |
| `packages/shared/src/statuses.ts` | 구단 상수 없음 (`USER_ROLES`·`BET_STATUSES` 등 11종뿐) |
| `be` · `fe` · `packages` 전체 `favoriteTeam`/`supportTeam`/`응원` | 0건 |

즉 **이 티켓만으로는 구현이 불가능하고**, 스키마 마이그레이션과 공유 상수를 만드는
[S15P21A503-617](https://ssafy.atlassian.net/browse/S15P21A503-617) 이 끝나야 한다.
Jira 의 `blocks` 링크가 그 사실을 옳게 적고 있다.

문제는 **617 을 기다리면 주소·이메일·전화 수정까지 함께 멈춘다**는 것이다. 그 넷은
617 과 아무 관계가 없다. 그래서 갈랐다 — 이 티켓이 `PATCH /users/{userId}` 라우트를
먼저 열고, 617 이 끝난 뒤에는 DTO 에 칸 하나와 검증 한 줄만 추가하면 된다.

> ⚠️ **617 → 621 의 `blocks` 링크는 이 조정 이후 맞지 않는다.** 보드에서 이 티켓이
> 막힌 것으로 보인다. 링크 정리는 원 작성자(조은진) 판단에 맡기고 티켓 코멘트로 알렸다.

### 1-3. 비밀번호는 별도 티켓이다

[S15P21A503-650](https://ssafy.atlassian.net/browse/S15P21A503-650) `[BE] 비밀번호 변경 API 신설`
을 새로 만들고 `relates to` 로 이었다. 같은 "회원 정보 수정"으로 보이지만 하는 일이 다르다 —
비밀번호 변경은 `tokenVersion` 을 올려 **모든 기기를 로그아웃시키고**, scrypt 해싱(요청당
약 33ms)을 태워 `@Throttle(AUTH_THROTTLE)` 이 필요하다. 연락처 네 칸 수정에 그 비용과
그 부작용을 묶으면 두 정책이 하나로 섞인다.

---

## 2. 현재 상태

### 2-1. 이미 있는 것 — 그대로 올라탄다

| 있는 것 | 위치 | 이 작업에서 |
|---|---|---|
| `UsersController` (`@Controller('users/:userId')`) | [users.controller.ts](../../../be/src/modules/users/users.controller.ts) | 메서드 하나 추가 |
| `UsersService` · `UsersModule` | [users.service.ts](../../../be/src/modules/users/users.service.ts) | 메서드 하나 추가. 모듈 변경 없음 |
| 전역 `JwtAuthGuard` → 401 | `app.module.ts` | 아무것도 안 붙여도 잠긴다 |
| 전역 `SelfOnlyGuard` → 403·400 | [self-only.guard.ts](../../../be/src/common/auth/self-only.guard.ts) | 경로에 `:userId` 가 있으므로 자동 적용 |
| 전역 `ValidationPipe` (`whitelist` + `forbidNonWhitelisted`) | [bootstrap.ts:49](../../../be/src/bootstrap.ts#L49) | DTO 에 없는 키는 **400 으로 자동 거절** |
| `ResponseInterceptor` → `{ success, data }` | `common/interceptors/` | 반환값을 감싼다 |
| `MyProfileResponseDto` (9필드) | [my-profile.response.dto.ts](../../../be/src/modules/users/dto/my-profile.response.dto.ts) | 응답으로 재사용 |

**`SelfOnlyGuard` 가 전역이라는 점이 이 작업의 안전판이다.** 컨트롤러에 가드를 붙이는
것을 잊어도 타인 ID 는 403 이다 (S15P21A503-480 이 그 사고를 없애려고 기본 적용으로 바꿨다).

### 2-2. 없는 것

- **저장소 첫 `PATCH` 다.** `be/src` 에 `@Patch`·`@Put` 이 하나도 없다. 인터셉터와
  예외 필터는 메서드를 가리지 않으므로 특별히 할 일은 없지만, *"봉투가 PATCH 에도
  똑같이 씌워지는가"* 는 e2e 로 한 번 확인해야 한다.
- `api_convention.md` §2 의 상태 코드 표에 PATCH 행이 없다. 200(`상태 변경 성공`)에 해당한다.

---

## 3. 무엇을 할 것인가

### 3-1. API 계약

```
PATCH /api/v1/users/{userId}
```

| | |
|---|---|
| **요청 바디** | `nickname?` · `address?` · `email?` · `phone?` — **전부 선택, 보낸 것만 바뀐다** |
| **성공** | `200` + `{ success: true, data: <MyProfileResponseDto> }` |
| **400** | DTO 위반, 경로 `userId` 형식 오류, **빈 바디**, DTO 에 없는 키 → `VALIDATION_FAILED` |
| **401** | 토큰 없음·위조·만료 → `UNAUTHORIZED` / `TOKEN_EXPIRED` |
| **403** | 경로 `userId` 가 본인이 아님 → `FORBIDDEN` (존재하지 않는 ID 도 같은 403) |
| **409** | 닉네임이 다른 사람 것 → `USER_NICKNAME_DUPLICATED` |

**응답으로 수정된 프로필 전체를 돌려준다.** 204 를 쓰지 않는 이유는 `ResponseInterceptor`
가 모든 응답에 봉투를 씌우는 구조라 본문 없는 응답이 계약과 어긋나기 때문이고, 화면이
수정 직후 `GET` 을 한 번 더 부르지 않아도 되기 때문이다.

**빈 바디를 400 으로 거절한다.** 모든 칸이 `@IsOptional` 이라 `{}` 는 검증을 통과한다.
그대로 두면 아무것도 안 바꾸는 `UPDATE` 가 나가고 `updatedAt` 만 밀린다(§4-3 참조).
서비스 진입부 가드 한 줄로 막는다.

### 3-2. 파일별 작업

#### ① `be/src/modules/users/dto/update-my-profile.request.dto.ts` — 신규

네 칸 전부 `@IsOptional()` + [`SignUpRequestDto`](../../../be/src/modules/auth/dto/sign-up.request.dto.ts) 와 **같은 규칙**.

| 필드 | 검증 | 근거 |
|---|---|---|
| `nickname` | `@IsString() @Length(1, 50)` | `VarChar(50)` · UNIQUE |
| `address` | `@IsString() @Length(1, 255)` | `VarChar(255)` |
| `email` | `@IsEmail() @MaxLength(100)` | `VarChar(100)` · UNIQUE 아님 |
| `phone` | `@IsString() @Length(1, 20)` | `VarChar(20)` |

> 🔴 규칙이 가입 DTO 와 **두 벌이 된다.** 상수로 뽑지 않는 이유는 숫자 네 개를 위해
> 모듈을 만드는 것이 `CLAUDE.md` §2-2 에 어긋나서다. 대신 **양쪽 DTO 에 서로를 가리키는
> 주석을 남긴다** — `VarChar` 길이가 바뀌면 스키마·가입·수정 셋을 함께 고쳐야 한다.

#### ② `be/src/modules/users/users.service.ts` — 메서드 추가 + 매핑 한 곳으로

```ts
async updateMyProfile(userId: string, dto: UpdateMyProfileRequestDto): Promise<MyProfileResponseDto>
```

1. 빈 바디면 `VALIDATION_FAILED`(400)
2. `prisma.user.update({ where: { id }, data: dto, select: <getMyProfile 과 같은 select> })`
3. `P2002` 를 잡아 `USER_NICKNAME_DUPLICATED`(409)
4. 없는 사용자(`P2025`)는 `UNAUTHORIZED`(401) — `getMyProfile` 과 같은 판단

**`getMyProfile` 의 응답 조립 블록을 `private toProfileResponse(user)` 로 뽑아 둘이 같이 쓴다.**
두 벌로 두면 필드가 하나 늘 때 한쪽만 고쳐져 화면이 메서드에 따라 다른 모양을 받는다.
이 리팩터링은 같은 파일 안이고 이 작업 때문에 생긴 중복을 없애는 것이라 §2-3 최소 변경에 부합한다.

#### ③ `be/src/modules/users/users.controller.ts` — 메서드 추가

`@Patch()` + `@ApiBearerAuth()` + `@ApiOperation` + `@ApiEnvelope(MyProfileResponseDto)` +
`@ApiErrorEnvelope` 400·401·403·409.

🔴 **경로의 `userId` 를 서비스에 넘기지 않는다.** 조회 세 개와 똑같이 `@CurrentUser()`
의 세션 값을 쓴다. 파일 머리말이 *"가드에 구멍이 나는 순간 그것이 남의 데이터 유출이
된다"* 라고 못 박은 규칙이다.

#### ④ `be/test/profile-update.e2e-spec.ts` — 신규

[`my-profile.e2e-spec.ts`](../../../be/test/my-profile.e2e-spec.ts) 의 2계정(A=가입 API, B=시드) 구성을 따른다.

#### ⑤ 문서 — 두 곳의 숫자가 바뀐다

| 파일 | 고칠 것 |
|---|---|
| [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) | §현재 열려 있는 엔드포인트 표에 `PATCH` 행 추가. **`/users/{userId}` 하위 "9 개" → "10 개"** (L219) |
| [`docs/api_convention.md`](../../api_convention.md) | §1 의 *"`users/{userId}` 하위는 실제로 9 개"* (L58) → 10 개. §2 상태 표에 PATCH 가 200 임을 한 줄 |

### 3-3. 손대지 않는 것

`users.module.ts`(이미 등록됨) · `my-profile.response.dto.ts`(모양 그대로) ·
`auth` 모듈 · 마이그레이션(컬럼이 이미 다 있다) · FE.

---

## 4. 함정과 대응

### 4-1. 🔴 닉네임 중복 판정을 `auth` 에서 가져올 수 없다

`P2002` 에서 어느 UNIQUE 가 터졌는지 가려내는 `duplicatedField()` 와 `DUPLICATE_ERRORS`
는 [`auth.service.ts:38`](../../../be/src/modules/auth/auth.service.ts#L38) 의 **모듈 사설 함수**다.
`users` 에서 import 하면 [`be/.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs#L4)
의 `no-cross-module-import` (severity `error`)에 걸려 `pnpm depcruise` 가 실패한다.

**대응: 가려낼 필요가 없다.** 이 PATCH 가 건드리는 네 칸 중 UNIQUE 는 `nickname`
하나뿐이다(`email` 은 스키마 주석대로 *"연락처 성격이라 인증·UNIQUE 없음"*). 그래서
`P2002` 면 곧 닉네임 중복이다. `users.service.ts` 안에서 바로 `USER_NICKNAME_DUPLICATED`
를 던지고, **왜 필드 식별이 필요 없는지 주석으로 남긴다** — 나중에 UNIQUE 칸이 하나
더 늘면 그때 이 가정이 깨지기 때문이다.

> 미리 `findUnique` 로 중복을 확인하지 않는다. 확인과 `UPDATE` 사이에 남이 그 닉네임을
> 가져갈 수 있어 어차피 `P2002` 를 잡아야 한다. 두 번 물어보면 경합만 늘고 판정은 DB 가 한다.

### 4-2. 자기 닉네임을 그대로 보내면 409 가 나는가

**나지 않는다.** UNIQUE 위반은 *다른 행*과 충돌할 때만이고, 같은 행을 같은 값으로
갱신하는 것은 충돌이 아니다. 화면이 폼 전체를 보낼 때 흔한 경우라 e2e 에 넣는다.

### 4-3. ⚠️ `updatedAt` 이 밀린다 — 지금은 무해하지만 기록해 둔다

`schema.prisma` 의 `reconciledAt` 주석은 대사 후보 조건을 `reconciledAt < updatedAt`,
곧 *"마지막 대사 이후 **잔액이** 바뀐 사람"* 으로 설명한다. 실제로는 `@updatedAt` 이
**행이 바뀌면 무엇이 바뀌었든** 밀리므로, 주소만 고친 사용자도 그 조건에 걸린다.

**현재는 문제가 되지 않는다.** [`reconcile.service.ts:93`](../../../be/src/reconcile/reconcile.service.ts#L93)
의 후보 질의는 `where: options.userId === undefined ? {} : { id: options.userId }` 로
그 조건을 쓰지 않는다 — 주석이 앞서 있는 상태다.

그러니 이 티켓에서 고칠 것은 없다. 다만 **그 조건을 실제로 도입하는 날, 프로필 수정이
헛 대사(RPC 낭비)를 유발한다**는 것을 여기 남긴다. `markReconciled` 가 `$executeRaw`
를 쓰는 것과 같은 종류의 함정이다.

### 4-4. 저장소 첫 PATCH

`ResponseInterceptor`·`AllExceptionsFilter`·`ValidationPipe` 는 전부 메서드를 가리지
않으므로 추가 설정이 필요 없다. 다만 **가정에 기대지 않고 e2e 로 봉투를 확인한다** —
이 저장소에서 PATCH 가 봉투에 담겨 나간 적이 한 번도 없다.

### 4-5. `forbidNonWhitelisted` 가 지갑 주소를 대신 막는다

`walletAddress` · `loginId` · `role` · 잔액 네 칸을 요청 바디에 실어 보내면
`ValidationPipe` 가 **DTO 에 없는 키라는 이유로 400** 을 낸다. 서비스에 별도 방어 코드를
넣지 않는다 — `CLAUDE.md` §2-2 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"*.
대신 **그 400 이 실제로 나오는지를 e2e 로 고정한다.** 이 방어가 전역 설정 한 줄에
의존하므로, 설정이 바뀌면 조용히 뚫린다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. DTO·서비스·컨트롤러 구현 | `pnpm typecheck` 통과 (MR 직전 1회) |
| 2. 부분 수정이 반영된다 | e2e: `phone` 만 PATCH → 200, 응답의 `phone` 이 바뀌고 `nickname`·`address`·`email` 은 그대로 |
| 3. 중복 닉네임이 막힌다 | e2e: B 의 닉네임으로 A 가 PATCH → 409 `USER_NICKNAME_DUPLICATED` |
| 4. 자기 닉네임 재전송은 통과 | e2e: A 가 자기 `nickname` 을 그대로 → 200 |
| 5. 타인 ID 가 막힌다 | e2e: A 의 토큰으로 `PATCH /users/{B.id}` → 403 `FORBIDDEN` |
| 6. 수정 불가 필드가 막힌다 | e2e: 바디에 `walletAddress` → 400 `VALIDATION_FAILED`, DB 의 지갑 주소 불변 |
| 7. 빈 바디가 막힌다 | e2e: `{}` → 400 |
| 8. 검증 규칙이 산다 | e2e: `email: 'not-an-email'` → 400 |
| 9. 봉투가 PATCH 에도 씌워진다 | e2e: 성공 응답이 `{ success: true, data: {...} }` |
| 10. 모듈 경계 | `pnpm depcruise` 통과 (`auth` import 없음) |
| 11. 문서 숫자 | `ARCHITECTURE.md`·`api_convention.md` 의 "9 개" 가 남아 있지 않다 |

**실행**: `pnpm typecheck` · `pnpm lint` · `pnpm depcruise` 는 MR 직전 한 번.
e2e 는 실 DB(`db-test`, 5443)가 필요하다 — `my-profile.e2e-spec.ts` 머리말의 절차를 따른다.

---

## 6. 하지 않을 것

- **응원 구단** — §1-2. 617 이 끝난 뒤 별도로 얹는다
- **비밀번호 변경** — [650](https://ssafy.atlassian.net/browse/S15P21A503-650) 으로 분리
- **지갑 주소 변경** — 가입 시 바인딩 후 불변이 설계다 (`schema.prisma` 의 `UPDATE 금지`)
- **로그인 아이디 · 권한 · 잔액 변경** — 잔액은 `src/balance/ledger.ts` 만 쓴다
- **이메일 인증 · 전화번호 인증** — 스키마가 *"연락처 성격이라 인증·UNIQUE 없음"* 으로 정한 범위
- **FE 화면** — 다른 파트. 이 티켓은 BE 계약만 연다
- **`617` 의 스키마 마이그레이션** — 그 티켓 몫
- **`GET /users/{userId}` 응답 모양 변경** — 필드 추가·삭제 없음
- **`auth` 모듈의 중복 판정 헬퍼를 `common` 으로 옮기는 리팩터링** — §4-1 대로 필요가 없다. 망가지지 않은 것을 건드리지 않는다

---

## 7. 열린 질문

1. **`617` → `621` 의 `blocks` 링크를 지울까?** §1-2 대로 더 이상 맞지 않는다. 남의
   티켓 그래프라 임의로 건드리지 않고 코멘트로만 알렸다. 조은진 님 확인이 필요하다.
2. **Fix versions 를 지정할까?** 배포에 포함되는 개발 태스크라 컨벤션 §5 기준으로는
   지정 대상인데, **621 을 포함해 최근 BE 티켓들이 전부 비어 있다.** 팀 운영이 바뀐
   것인지 확인이 필요해 이 티켓만 다르게 하지 않고 비워 두었다.
3. **`phone` 형식 검증을 넣을까?** 가입은 `@Length(1, 20)` 만 본다. 수정에서만 정규식을
   걸면 **가입은 통과하는데 수정은 막히는 값**이 생긴다. 같게 두었다. 형식을 강제하려면
   가입과 함께 바꾸는 별도 티켓이 맞다.
