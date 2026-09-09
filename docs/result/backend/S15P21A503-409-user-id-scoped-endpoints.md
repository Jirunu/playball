# S15P21A503-409 — 본인 조회 API 를 사용자 ID 기반 경로로 전환 결과

- 티켓: [S15P21A503-409](https://ssafy.atlassian.net/browse/S15P21A503-409) — **[BE] 본인 조회 API를 사용자 ID 기반 경로로 전환**
- 브랜치: `feature/S15P21A503-409-user-id-scoped-endpoints` ← `develop` (`9c9bc9e`, 408 머지 직후)
- 계획서: [`docs/plan/backend/S15P21A503-409-user-id-scoped-endpoints.md`](../../plan/backend/S15P21A503-409-user-id-scoped-endpoints.md)
- 상위 에픽: [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) · 구현 스토리: [S15P21A503-149](https://ssafy.atlassian.net/browse/S15P21A503-149)

**한 줄 결과** — `/api/v1/me` 하위 본인 조회 9개 경로를 `/api/v1/users/{userId}` 하위로 옮기고,
경로 `userId` 와 로그인 세션을 대조하는 **공통 가드 한 개**를 세웠다. **응답 본문은 한 바이트도 안 바뀌었다.**

> 🔴 **이 MR 은 단독으로 머지하면 안 된다.** 호환 경로를 남기지 않아서, BE 만 머지되면
> 프론트의 마이페이지 계열 화면 다섯 개가 즉시 404 가 된다. FE 전환과 함께 나가야 한다.
> 자세한 것은 §6.

---

## 0. 먼저 알아야 할 것 — 이 문서에 계속 나오는 세 가지

**① 본인 조회 API**
로그인한 사람이 *자기* 정보를 보는 조회들이다. 프로필·마일리지 적립 내역·수령 현황·포인트 원장·
인출 내역·응모 이력·잔액 일곱 종류이고, 목록과 단건을 합쳐 **경로 9개**다.

**② `SelfOnlyGuard`**
이번에 새로 만든 파일 하나. NestJS 의 **가드**는 컨트롤러 핸들러가 실행되기 **전에** 요청을
통과시킬지 정하는 층이다. 이 가드는 URL 에 박힌 `userId` 가 로그인한 본인인지만 본다.

**③ 인가(authorization) vs 인증(authentication)**
- **인증** = "너 누구냐" → 토큰 검사. 이미 있던 `JwtAuthGuard` 가 전역으로 한다. 실패하면 **401**
- **인가** = "네가 이걸 봐도 되냐" → 이번에 필요해진 것. 실패하면 **403**

`/me` 였을 때는 **인가가 필요 없었다.** URL 에 대상이 없으니 세션이 곧 대상이었고,
남의 것을 요청할 방법 자체가 없었다. `/users/{userId}` 로 바뀌면서 그 안전이 사라졌고,
**이 티켓의 실질은 그것을 가드로 되사는 일**이다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 요청이 지나가는 층

```
GET /api/v1/users/42/claims?page=1
        │
        ├─ ① JwtAuthGuard (전역, 기존)      토큰 검사 → 실패 시 401
        │
        ├─ ② SelfOnlyGuard (신규)          경로 '42' 형식 검사 → 실패 시 400
        │                                   경로 '42' vs 세션 userId → 다르면 403
        │
        ├─ ③ ValidationPipe (전역, 기존)    page·size 등 쿼리 검사 → 실패 시 400
        │
        └─ ④ 컨트롤러 → 서비스              세션 userId 로 조회 (경로 값은 안 쓴다)
```

**②가 ③보다 먼저 도는 것이 이 설계의 전부**라고 해도 된다. 자세한 이유는 §2-1.

### 경로 대응표 — 9개 전부

| 옛 경로 (삭제됨) | 새 경로 |
|---|---|
| `GET /api/v1/me` | `GET /api/v1/users/{userId}` |
| `GET /api/v1/me/balance` | `GET /api/v1/users/{userId}/balance` |
| `GET /api/v1/me/mileage-grants` | `GET /api/v1/users/{userId}/mileage-grants` |
| `GET /api/v1/me/claims` | `GET /api/v1/users/{userId}/claims` |
| `GET /api/v1/me/claims/{eventId}` | `GET /api/v1/users/{userId}/claims/{eventId}` |
| `GET /api/v1/me/point-transactions` | `GET /api/v1/users/{userId}/point-transactions` |
| `GET /api/v1/me/withdrawals` | `GET /api/v1/users/{userId}/withdrawals` |
| `GET /api/v1/me/withdrawals/{id}` | `GET /api/v1/users/{userId}/withdrawals/{id}` |
| `GET /api/v1/me/entries` | `GET /api/v1/users/{userId}/entries` |

**옛 경로는 하나도 남기지 않았다.** 지금 `/api/v1/me` 를 부르면 404 다.

### 파일 트리

```
be/src/common/auth/
├── self-only.guard.ts          ★ 신규 — 공통 인가 가드
├── self-only.guard.spec.ts     ★ 신규 — 단위 테스트 16개
└── admin.guard.ts                (기존, 형식의 본보기)

be/src/modules/                  컨트롤러 5개: @Controller 경로 + @UseGuards + Swagger
├── users/users.controller.ts
├── claims/my-claims.controller.ts
├── point-transactions/my-point-transactions.controller.ts
├── point-transactions/my-withdrawals.controller.ts
└── raffle-events/my-raffle-entries.controller.ts

be/src/modules/*/dto/            단건 파라미터 DTO 2개: userId 칸 추가 (§2-3)
├── claims/dto/claim-event-id.param.dto.ts
└── point-transactions/dto/withdrawal-id.param.dto.ts

be/test/
├── user-scoped-paths.e2e-spec.ts   ★ 신규 — 인가 매트릭스 65개
└── (기존 5개)                        경로 문자열만 교체

docs/
├── api_convention.md            §1 규칙 역전 + ⟲ 정정 블록, §2 403 사용처
└── ARCHITECTURE.md              엔드포인트 표 한 줄
```

### 응답 계약

| 상황 | 코드 | 에러 코드 | 누가 판정하는가 |
|---|---|---|---|
| 토큰 없음/만료 | 401 | `UNAUTHORIZED` / `TOKEN_EXPIRED` | `JwtAuthGuard` (기존) |
| `userId` 가 `abc`·`0`·`007` | **400** | `VALIDATION_FAILED` | `SelfOnlyGuard` |
| `userId` 가 존재하는 타인 | **403** | `FORBIDDEN` | `SelfOnlyGuard` |
| `userId` 가 존재하지 않는 정수 | **403** | `FORBIDDEN` | `SelfOnlyGuard` — 404 가 아니다 |
| 관리자가 타인 `userId` | **403** | `FORBIDDEN` | `SelfOnlyGuard` — 역할을 보지 않는다 |
| 본인 `userId` + 남의 `eventId`/`id` | **404** | `NOT_FOUND` | 서비스 (기존 판정 그대로) |
| 본인 `userId` + 내 자원 | 200 | — | 서비스. **전환 전과 같은 본문** |
| 옛 `/api/v1/me*` | **404** | — | 라우터 |

**존재하지 않는 ID 에 403 을 주는 것이 404 보다 낫다.** 404 를 주면 *"이 번호의 계정은 없다"* 가
확인돼, 연속된 정수 ID 를 훑는 것만으로 가입자 수를 셀 수 있다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. `SelfOnlyGuard` 가 형식 검사(400)까지 하는 이유

`be/src/common/auth/self-only.guard.ts`

```ts
const pathUserId = request.params?.userId;

if (pathUserId === undefined) throw new Error('…:userId 가 있는 라우트에서만…');

// ① 형식 먼저
if (!USER_ID_PATTERN.test(pathUserId)) throw new AppException(VALIDATION_FAILED, 400, …);

// ② 그다음 소유권
if (request.user?.userId !== pathUserId) throw new AppException(FORBIDDEN, 403, …);
```

형식 검사는 보통 `ValidationPipe` 의 일이다. 그런데 **NestJS 는 가드를 파이프보다 먼저 돌린다.**

```
GET /api/v1/users/abc/claims       (내 userId 는 '42')

  파이프에 맡겼다면:
    SelfOnlyGuard  → 'abc' !== '42' → 403 ❌   (형식 오류인데 권한 오류가 나간다)
    ValidationPipe → 도달조차 못 함
```

완료 기준이 *"잘못된 ID 형식 400"* 을 요구하므로 이대로면 깨진다. 파이프를 먼저 돌리는 설정은
없다. 그래서 **가드가 순서를 직접 잡는다.**

**`params.userId` 가 없으면 `AppException` 이 아니라 `Error` 를 던진다.** 사용자 입력 문제가 아니라
*가드를 `:userId` 없는 경로에 붙였다* 는 배선 실수이기 때문이다. 통과시키면 인가가 없는 입구가
조용히 생긴다. `@CurrentUser()` 가 인증 컨텍스트 부재를 다루는 방식과 같다.

**역할을 보지 않는다.** 완료 기준이 *"관리자도 별도 권한 정책 없이 타인 조회를 허용하지 않는다"* 다.
바로 옆에 `AdminGuard` 가 있지만 조합하지 않았다.

### 2-2. 🔴 경로의 `userId` 는 인가에만 쓴다 — 조회는 세션이 정한다

컨트롤러 핸들러는 **한 줄도 안 바뀌었다.**

```ts
// 경로는 /users/:userId/claims 로 바뀌었지만
listMyClaims(@CurrentUser() user: AuthenticatedUser, @Query() query) {
  return this.claimsService.listMyClaims(user, query);   // ← 여전히 세션 값
}
```

경로 값을 서비스에 넘기지 않은 것은 게으름이 아니라 **안전 장치**다.

- 지금 구조: 가드에 구멍이 나도 서비스는 **여전히 내 데이터**를 준다 → 접근 거부에 실패했을 뿐
- 경로 값을 넘겼다면: 가드에 구멍이 나는 순간 그것이 **남의 데이터 유출**

덤으로 서비스·DTO·쿼리가 전혀 바뀌지 않아, 407·408 이 더한 응답 필드
(`mileageAmount` · `totalPool` · `winnerPool` · `rake`)와 겹치는 파일이 없다.

### 2-3. ⚠️ 계획에서 갈린 곳 — 단건 DTO 에 `userId` 칸을 넣어야 했다

계획서는 *"`userId` 파라미터 DTO 를 만들지 않는다"* 였는데, **단건 두 경로에서는 넣어야 했다.**

`GET /users/{userId}/claims/{eventId}` 와 `.../withdrawals/{id}` 는 `@Param() params: XxxParamDto`
로 **params 객체 전체**를 받는다. 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라
(`be/src/bootstrap.ts:36`), DTO 에 없는 `userId` 가 params 에 섞이는 순간
*"허용되지 않은 속성"* 으로 **정상 요청이 400 이 된다.** 넣지 않으면 두 경로가 통째로 죽는다.

규칙이 두 벌이 되는 것은 막았다 — 가드가 정규식을 `export` 하고 DTO 가 그것을 가져다 쓴다.

```ts
// self-only.guard.ts
export const USER_ID_PATTERN = /^[1-9]\d*$/;

// claim-event-id.param.dto.ts
@Matches(USER_ID_PATTERN, { … })
userId!: string;
```

**DTO 의 이 검증은 실제로는 절대 실행되지 않는다** — 가드가 먼저 걸러내기 때문이다.
칸의 목적은 화이트리스트 통과이고, 그 사실을 두 DTO 주석에 적어 뒀다.
목록 네 경로는 `@Query()` 만 쓰므로 영향이 없다.

### 2-4. 컨트롤러 — 바뀐 것은 데코레이터와 주석

```ts
@Controller('users/:userId/claims')     // 'me/claims' 였다
@UseGuards(SelfOnlyGuard)               // 신규
@ApiParam({ name: 'userId', … })        // Swagger 표기
```

각 라우트에 `@ApiErrorEnvelope(400, …)` · `@ApiErrorEnvelope(403, …)` 을 더했다.

**클래스·파일 이름은 바꾸지 않았다** (`MyClaimsController` 그대로). 가드가 본인만 통과시키므로
"내 것 조회" 라는 의미가 여전히 맞고, 이름을 바꾸면 diff 가 파일 이동으로 번져 실제 변경이 안 보인다.

**주석은 바꿔야 했다.** 컨트롤러 넷이 *"`/users/{id}/…` 처럼 만들면 남의 자원 접근 검증이 매번
필요해진다"* 를 자기 배치의 근거로 인용하고 있었다. 그대로 두면 **코드가 자기 배치를 부정하는
주석을 달고 있게 된다.** 뒤집힌 사실과, 그 검증을 어디서 하는지(가드)로 고쳐 썼다.

### 2-5. 옛 경로를 가리키던 문장 정리

`GET /me` 를 가리키던 주석·Swagger 설명이 저장소 곳곳에 있었다 (*"잔액의 정본은 `GET /api/v1/me`"*
같은 것). **내 변경 때문에 틀린 문장이 된 것들**이라 새 경로로 고쳤다 — Swagger 설명은 그대로
API 문서라, 두면 존재하지 않는 경로를 부르라고 안내하게 된다. 파일 수가 많아 보이는 이유가 이것이고,
**대부분은 문자열 한 줄 교체**다.

### 2-6. 문서 — 이 작업의 절반

`docs/api_convention.md` §1 의 *"내 것 조회는 `/me` 하위로 통일"* 을 뒤집고, 문서가 이미 쓰고 있는
`⟲ 원문 정정` 블록에 근거를 남겼다. **`/me` 가 나쁜 관행이라서가 아니다** — 널리 쓰이는 패턴이고
원문의 논거(경로마다 소유권 검사가 필요해지고, 그것을 빠뜨리는 것이 가장 흔한 API 취약점이다)도
옳았다. 뒤집은 이유는 **타인·관리자 열람의 기반**이고 그 확장은 `/me` 로 표현할 수 없다는 것 하나다.
잃은 안전을 `SelfOnlyGuard` 가 갚는다는 것과, 치른 대가(사용자 ID 가 URL·로그에 남는다)도 함께 적었다.

근거를 안 적으면 다음 사람이 옛 문장을 읽고 되돌린다 — 그래서 이 블록이 코드만큼 중요하다.

---

## 3. 검증 결과

전부 실제로 돌렸다. 명령은 `fnm env` 적용 후 저장소 루트에서 실행했다 (Node 22.23.2).

| 대상 | 명령 | 결과 |
|---|---|---|
| 가드 단위 | `pnpm --filter be test -- self-only.guard.spec.ts` | **16 passed** |
| BE 단위 전체 | `pnpm --filter be test -- --runInBand` | **40 suites / 784 passed** |
| 인가 매트릭스 e2e | `pnpm --filter be test:e2e -- --runInBand user-scoped-paths.e2e-spec.ts` | **65 passed** |
| e2e 전체 | `pnpm --filter be test:e2e -- --runInBand` | **34 suites / 678 passed** (3 skipped, 6 todo) |
| 린트 | `pnpm lint` | 통과 (MR 직전 1회) |
| 타입체크 | `pnpm typecheck` | 통과 (MR 직전 1회) |
| 모듈 경계 | `pnpm depcruise` | 위반 0 (262 modules) |

### 인가 매트릭스가 무엇을 잠갔는가

경로 9개 × 케이스 6개를 **표 구동**으로 돌린다. 손으로 쓰면 블록이 54개가 되고,
**그중 하나를 빠뜨린 것이 곧 취약점**이라 목록 하나로 강제했다.

| 케이스 | 기대 |
|---|---|
| 토큰 없음 | 401 |
| 본인 ID | 200 (단건 둘은 자원이 없어 404 — 가드를 지났다는 뜻) |
| 존재하는 타인 ID | 403 |
| 존재하지 않는 ID | 403 (404 아님) |
| `userId = 'abc'` | **400** ← 가드가 파이프보다 먼저 돈다는 것을 잠근다 |
| 관리자 토큰 + 타인 ID | 403 |

여기에 옛 `/me` 경로 6개가 404 인지, 단건 소유권 404 가 살아 있는지, 필터·페이지 400/200 이
그대로인지를 더해 65개다.

### 응답 회귀는 기존 e2e 가 증명한다

기존 e2e 5개의 **경로 문자열만** 바꾸고 단언·픽스처·쿼리 조합은 손대지 않았다.
그대로 통과했다 = 응답·필터·페이지네이션이 안 바뀌었다.

> ⚠️ **예외 한 건.** `withdrawal.e2e-spec.ts` 의 *"남의 줄은 403 이 아니라 404 다"* 는
> `/me/withdrawals/{id}` 를 **남의 토큰으로** 불러 그 상황을 만들고 있었다. 새 경로에서는 그것이
> *"남의 경로로 부른 것"* 이라 가드가 403 을 낸다 — **응답 회귀가 아니라 같은 상황을 표현하는
> 방법이 달라진 것**이다. 보려던 불변식(*"자기 경로에서 남의 줄 번호를 가리켜도 존재가 새지
> 않는다"*)을 새 URL 로 다시 쓰고, 짝이 되는 403 검사를 하나 더했다.

---

### `develop` 병합 — 작업 중 `GET /me/balance` 가 생겼다

구현을 마친 뒤 [S15P21A503-356](https://ssafy.atlassian.net/browse/S15P21A503-356)(충전 선지급)이
`develop` 에 머지되면서 **`GET /me/balance` 엔드포인트가 새로 생겼다.** 409 티켓이
*"착수 시 추가된 balance 등 경로도 전수 확인한다"* 라고 대비해 둔 바로 그 경로다.

`develop` 을 병합하며 함께 옮겨 **경로가 9개**가 됐다. 새 라우트는 이미
`@Controller('users/:userId')` + `@UseGuards(SelfOnlyGuard)` 안으로 들어와 자동으로 보호되고,
`@ApiParam`·400·403 문서화와 인가 매트릭스 `TARGETS` 줄을 더했다.

충돌 4건은 전부 **356 이 다시 쓴 문단 안에 내 경로 표기가 들어 있던** 형태였다.
`develop` 쪽 서술을 취하고 경로 표기만 새 경로로 다시 적용해 해소했다 — 356 의 내용은 그대로 산다.

⚠️ 356 이 새로 넣은 e2e(`charge-soft-grant.e2e-spec.ts`)는 `/api/v1/me/balance` 를 **실제 요청
경로 상수로** 갖고 있었다. 다른 파일들처럼 문자열만 바꾸면 리터럴 `{userId}` 가 URL 에 들어가
깨지므로, 사용자 id 로 조립하도록 고쳤다 (기존 e2e 5개와 같은 방식).

---

## 4. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| 로그인 사용자 ID 와 경로 userId 를 **공통** 권한 검사로 대조 | ✅ `SelfOnlyGuard` 한 파일. 경로마다 흩어놓지 않았다 |
| 비로그인 401 | ✅ 기존 전역 가드. 9경로 전부 e2e |
| 유효한 타인 ID 403 (존재하지 않는 ID 포함) | ✅ 9경로 전부 e2e |
| 잘못된 ID 형식 400 | ✅ 9경로 전부 e2e. 가드가 순서를 잡는다 (§2-1) |
| 관리자도 타인 조회 불가 | ✅ 가드가 역할을 보지 않는다. 9경로 전부 e2e |
| 단건 하위 자원 소유권 검사 유지 | ✅ 404 그대로. 서비스 판정을 안 건드렸다 |
| 기존 응답·필터·페이지네이션 유지 | ✅ 서비스·DTO 무변경 + 기존 e2e 5개 통과 |
| 모든 대상 경로에서 회귀 테스트 | ✅ 9경로 × 6케이스 표 구동 |
| `api_convention.md` 규칙 갱신 | ✅ §1 역전 + ⟲ 정정 블록, §2 403 사용처 |
| Swagger/API 문서 갱신 | ✅ `@ApiParam`·400·403 추가, `ARCHITECTURE.md` |

---

## 5. 하지 않은 것

- **FE 코드** — 티켓이 *"별도 담당 작업으로 분리"* 로 못박았다 (§6)
- **호환 경로·리다이렉트** — 두면 가드에 *"userId 가 없으면 통과"* 라는 예외 분기가 생기는데,
  그 분기가 곧 인가를 건너뛰는 길이다
- **서비스 시그니처 변경** — `AuthenticatedUser` 를 받는 여섯 개를 `targetUserId` 로 여는 것은
  타인 조회가 실제로 필요해질 때 한다 (§7)
- **`GET /users` (사용자 목록)·타인 조회·관리자 열람 정책** — 요청받지 않았고, 완료 기준이 오히려
  관리자 예외를 금지한다
- **`users.id` 를 UUID 로 바꾸기** — §6 의 ID 노출을 없애는 방법이지만 스키마·FK·인덱서 전체를
  건드리는 별개 결정이다
- **속도 제한·ID 열거 방어** — 403 이 존재 여부를 흘리지 않으므로 필요하지 않다

---

## 6. 🔴 남은 위험 · 아직 안 끝난 것

### ① 단독 머지 금지 — 이 MR 의 가장 큰 위험

**호환 경로를 남기지 않아서, BE 만 머지되면 프론트 화면 다섯 개가 즉시 404 가 된다.**
FE 는 아직 옛 경로를 부른다.

```
fe/src/features/auth/api/authApi.ts:18                   '/api/v1/me'
fe/src/features/claims/api/claimsApi.ts:17               '/api/v1/me/claims'
fe/src/features/bets/api/betsApi.ts:189                  '/api/v1/me/claims'
fe/src/features/mileage/api/mileageApi.ts:10             '/api/v1/me/mileage-grants'
fe/src/features/point-charge/api/chargeApi.ts:111        '/api/v1/me/point-transactions'
fe/src/features/point-withdrawal/api/withdrawalApi.ts:16 '/api/v1/me/withdrawals'
```

**보류 중에 생기는 것**: 이 브랜치를 체크아웃한 채 `pnpm dev` + `pnpm fe:dev` 를 띄우면
마이페이지 계열이 전부 404 로 깨진다. **버그가 아니라 예정된 상태다.**

### ② FE 전환은 "경로 상수 6줄" 이 아니다

계획서 초안이 그렇게 적었다가 정정한 부분이다. FE 의 API 모듈은 React 밖의 함수라 훅을 못 부르고,
**`userId` 는 `AuthContext`(React Context) 안에만 있다.** 토큰은 `fe/src/app/api/authToken.ts`
(localStorage)가 해결해 두었지만 `userId` 에는 그런 자리가 없다. 그래서 FE 는 먼저 방식을 골라야 한다.

| | (가) `authToken.ts` 옆에 userId 보관소 | (나) API 함수 시그니처에 userId 추가 |
|---|---|---|
| 바뀌는 곳 | 새 모듈 + `AuthProvider` + api 6개 | api 6개 + 어댑터 포트 + 목 어댑터 + 호출부 |
| 대가 | 세션 상태가 두 곳에 산다 | 시그니처가 호출부까지 타고 올라간다 |
| 대략 | SP 2 | SP 3 |

**둘 다 FE 아키텍처 결정이라 BE 가 정하지 않았다.** `fe/AGENTS.md` 가 관장하는 자리다.

⚠️ `fe/src/app/routePaths.ts` 의 `me: '/me'` · `myBets: '/me/bets'` 는 **브라우저 라우트**지
API 경로가 아니다. **바꾸면 안 된다.**

### ③ 검증하지 못한 것 — FE 연동

FE 전환이 이 티켓 밖이라 **실제 화면으로 확인하는 검증을 하지 못했다.**

| 못 한 것 | 대신 무엇으로 덮었나 |
|---|---|
| 브라우저에서 마이페이지·내 베팅·지갑이 새 경로로 도는지 | **없음.** FE 티켓의 검증 항목이다 |
| FE 가 세션에서 `userId` 를 꺼내 붙이는지 | **없음.** 〃 |
| 새 경로 응답을 FE 파서가 그대로 통과시키는지 | e2e 가 **응답 본문 무변경**을 보장한다. 근거는 되지만 실물 확인은 아니다 |
| 로그인·세션 만료 흐름 | e2e 의 401 케이스. 화면 동작은 아니다 |

**"응답이 안 바뀌었다"(증명함) 와 "화면이 돈다"(증명 못 함) 는 다른 말이다.**
티켓 완료 기준은 §4 대로 전부 채워졌지만, 통합 확인은 남아 있다.

### ④ 사용자 ID 가 URL 에 노출된다 — 알고 치른 대가

`users.id` 는 `BigInt @default(autoincrement())` — 연속된 정수다. 이제 **모든 요청 URL·액세스
로그·브라우저 히스토리**에 남는다. 존재하지 않는 ID 에도 403 을 주므로 **계정 존재 여부는 새지
않지만**, 자기 ID 가 `847` 이라는 것으로 가입자 수 규모는 짐작된다.

접근 권한을 주지는 않으므로 이 티켓에서 막는 장치를 만들지 않았다.
없애려면 UUID·해시 ID 로 바꿔야 하고, 그건 스키마·FK·인덱서를 건드리는 별개 결정이다.

### ⑤ 인가가 이제 **가드 한 파일에 걸려 있다**

`/me` 였을 때는 남의 것을 요청할 방법 자체가 없었다. 지금은 `SelfOnlyGuard` 가 유일한 방어선이고,
**새 본인 조회 경로를 추가할 때 `@UseGuards(SelfOnlyGuard)` 를 빠뜨리면 그 경로는 조용히 남의 것을
내준다.** 가드가 `:userId` 없는 경로에서 `Error` 를 던지게 한 것과, e2e 를 표 구동으로 만든 것이
그 실수를 잡으려는 장치다 — **경로를 늘릴 때 `user-scoped-paths.e2e-spec.ts` 의 `TARGETS` 에도
줄을 더해야 한다.**

---

## 7. 나중에 타인·관리자 열람을 붙일 때

이 전환의 근거가 *"확장의 기반"* 이었으므로, 그 확장이 실제로 요구하는 것을 남긴다.
**이번에는 하나도 만들지 않았다.**

**① 인가 정책 — 가장 싸다.** `SelfOnlyGuard` 의 조건 하나가 `본인만` → `본인 또는 ADMIN` 이 되고
9개 경로에 한 번에 적용된다. 경로마다 흩어놓지 않은 이유가 여기서 값을 한다.

**② 서비스 시그니처 — 기계적이지만 파일이 여럿이다.** `AuthenticatedUser` 를 받는 여섯 개를
`targetUserId: string` 을 받도록 바꾸고, 안의 `BigInt(user.userId)` 를 `BigInt(targetUserId)` 로
고친다. `usersService` 의 둘(`getMyProfile` · `listMyMileageGrants`)은 **이미 그 모양이라 변경이 없다.**

> 그때 지킬 것: **컨트롤러가 `@Param('userId')` 를 직접 읽어 서비스에 넘기지 않는다.**
> 인가를 통과한 대상 ID 를 한 군데서 만들어 넘겨야 *"가드가 본 값"* 과 *"서비스가 쓴 값"* 이
> 같다는 것이 보장된다.

**③ 응답 DTO — 여기가 진짜 일이다.** `MyProfileResponseDto` 는 `address` · `email` · `phone` 을
담는다. 본인이 보는 화면이라 넣은 값이고, **같은 DTO 를 관리자 열람에 그대로 쓰면 개인정보
노출이 된다.** 확장 시점에 별도 DTO 가 필요하다.

**④ 감사 로그** — 누가 누구 것을 언제 봤는지. 지금은 남길 자리가 없다.
