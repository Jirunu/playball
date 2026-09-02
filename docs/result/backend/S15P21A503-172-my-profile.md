# [S15P21A503-172] 내 정보 조회 API 구현 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-172](https://ssafy.atlassian.net/browse/S15P21A503-172) [BE] 내 정보 조회 API 구현 |
| 원본 스토리 | [S15P21A503-112](https://ssafy.atlassian.net/browse/S15P21A503-112) Slice 0.1.8 회원정보와 고정 지갑을 조회한다 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-172-my-profile` (`develop` `1fe86b3` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-172-my-profile.md`](../../plan/backend/S15P21A503-172-my-profile.md) |
| 결과 | **`GET /api/v1/me` 를 열었다.** 로그인한 사용자의 아홉 필드를 돌려주고, 잔액은 문자열·지갑 주소는 소문자다. 유닛 8 · e2e 9 통과 |

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말들이다. 저장소를 처음 보는 사람을 위해 여기서 한 번 정리한다.

| 용어 | 뜻 |
|---|---|
| **봉투(envelope)** | 모든 응답이 `{ success: true, data: ... }` 로 감싸여 나간다. `ResponseInterceptor` 가 전역으로 씌운다 |
| **전역 인증 가드** | `JwtAuthGuard` 가 모든 라우트 앞에 선다. **`@Public()` 을 붙이지 않으면 인증이 필요하다** (S15P21A503-171) |
| **인증 컨텍스트** | 가드가 토큰을 검증한 뒤 요청에 실어 두는 사용자 정보. 컨트롤러가 `@CurrentUser()` 로 받는다 |
| **`bigint`** | JS 의 큰 정수 타입. `users.id` 와 잔액이 DB 에서 BIGINT 라 이 타입으로 온다. JSON 으로 그냥 못 내보낸다 |
| **Slice** | 기획의 최소 기능 단위. `0.1.8` 은 "0.1 회원가입" 에픽의 여덟 번째 조각이다 |

### 이 티켓이 답하는 질문

> **마이페이지를 그리려면 서버에서 무엇을 받아야 하는가.**

이미 있던 `GET /auth/session` 은 **"내 토큰이 아직 유효한가"** 에 답하는 엔드포인트라
`userId · nickname · walletAddress · role` 넷만 준다. 앱을 켤 때마다 불리므로 그 이상을
실을 이유가 없었다. 마이페이지에는 주소·연락처·잔액이 더 필요하고, 그것이 `GET /me` 다.

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```
be/src/modules/users/                     ← 새 모듈 (auth 에 이어 두 번째)
├── users.module.ts                       모듈 배선
├── users.controller.ts                   @Controller('me') → GET /api/v1/me
├── users.service.ts                      users 한 행을 읽어 아홉 필드로 옮긴다
├── users.service.spec.ts                 유닛 8개
└── dto/
    └── my-profile.response.dto.ts        응답 아홉 필드 + Swagger 문서

be/src/app.module.ts                      UsersModule 등록 (2줄)
be/test/my-profile.e2e-spec.ts            e2e 9개
docs/ARCHITECTURE.md                      엔드포인트 표에 1줄
```

**새로 만든 의존성은 없다.** 마이그레이션도 없다 — `users` 테이블에 필요한 아홉 컬럼이
이미 다 있었다.

### 1-2. 요청이 지나가는 길

```
GET /api/v1/me
  Authorization: Bearer <accessToken>
        │
        ▼
  ┌───────────────────────────────────────────────┐
  │ JwtAuthGuard          (이미 있던 것, 171)       │
  │  · @Public() 인가? → 아니다. 그러니 검사한다      │
  │  · 토큰 서명·만료 확인                          │
  │  · users 행 조회 → tokenVersion 대조   ← DB 1회 │
  │  · request.user 에 인증 컨텍스트를 넣는다        │
  └───────────────────────────────────────────────┘
        │  request.user = { userId, nickname, walletAddress, role, tokenVersion }
        ▼
  ┌───────────────────────────────────────────────┐
  │ UsersController.getMyProfile   (이 티켓)        │
  │  · @CurrentUser() 로 위 값을 받는다              │
  │  · userId 만 서비스에 넘긴다                     │
  └───────────────────────────────────────────────┘
        │
        ▼
  ┌───────────────────────────────────────────────┐
  │ UsersService.getMyProfile      (이 티켓)        │
  │  · users 를 다시 읽는다 (아홉 컬럼)      ← DB 1회│
  │  · bigint 셋을 .toString() 으로 바꾼다           │
  └───────────────────────────────────────────────┘
        │
        ▼
  ResponseInterceptor 가 { success: true, data } 로 감싼다
```

**요청 하나에 DB 를 두 번 읽는다.** 그 이유는 §2-2 에 있다.

### 1-3. 응답

```jsonc
{
  "success": true,
  "data": {
    "userId": "7",                    // BIGINT → 문자열
    "nickname": "유저06",
    "walletAddress": "0xf39fd…92266", // 항상 소문자
    "role": "USER",
    "address": "서울특별시 강남구 테헤란로 212",
    "email": "user06@example.com",
    "phone": "010-1234-5678",
    "pointBalance": "0",              // BIGINT → 문자열. 신규 회원은 "0"
    "mileageBalance": "0"
  }
}
```

**이 아홉 필드는 이 티켓이 정한 것이 아니다.** 프론트가 먼저 확정해 머지했고
(`fe/src/features/auth/api/authApi.ts` 의 `parseMyProfile`), 백엔드가 거기에 맞췄다.
그 파서는 아홉 개를 하나씩 타입 검사하며 **하나라도 어긋나면 `TypeError` 를 던져
마이페이지가 통째로 뜨지 않는다.**

### 1-4. 왜 폴더는 `users` 인데 경로는 `me` 인가

| | 이유 |
|---|---|
| 경로가 `me` | API 컨벤션 §1 — *"내 것 조회는 `/me` 하위로 통일"*. `/users/{id}` 로 두면 요청마다 "남의 자원인가" 를 검사해야 한다 |
| 폴더가 `users` | 데이터 원본이 `users` 테이블이다. 컨벤션이 예고한 `/me/bets` · `/me/entries` 는 **베팅·응모 모듈의 것**이라 각자 `@Controller('me/bets')` 로 붙는다 — `modules/me/` 를 만들면 서로 다른 도메인이 한 폴더로 끌려온다 |

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `users.controller.ts` — 인증은 "아무것도 안 하는 것" 으로 걸린다

```ts
@ApiTags('users')
@Controller('me')
export class UsersController {
  @Get()
  @ApiBearerAuth()
  getMyProfile(@CurrentUser() user: AuthenticatedUser): Promise<MyProfileResponseDto> {
    return this.usersService.getMyProfile(user.userId);
  }
}
```

**`@UseGuards` 도 `@Public()` 도 없다.** 171 이 가드를 `APP_GUARD` 로 등록해 방향을
뒤집어 놓았기 때문에, 아무것도 안 하면 잠긴다. 컨트롤러마다 가드를 붙이는 방식이었다면
붙이는 것을 잊은 엔드포인트가 조용히 열렸을 것이다.

**경로에도 쿼리에도 `id` 가 없다.** 원본 스토리의 완료 조건 *"본인의 정보만 조회할 수
있다"* 를 검사가 아니라 **구조로** 지킨다 — 검사는 빠뜨릴 수 있지만 없는 인자는
빠뜨릴 수 없다.

### 2-2. `users.service.ts` — 가드가 읽은 행을 왜 다시 읽나

가드도 `users` 를 읽는다(`tokenVersion` 대조 때문에). 그런데 그때 꺼내는 것은 인증에
필요한 다섯 컬럼뿐이라 주소·연락처·잔액이 없다. 두 갈래가 있었다.

| | 방법 | 대가 |
|---|---|---|
| A ✅ | **`/me` 에서 다시 조회한다** | `/me` 요청 하나에 DB 2회 |
| B | 가드의 `select` 를 넓혀 컨텍스트에 다 싣는다 | **모든 요청**이 필요 없는 아홉 컬럼을 읽는다 |

**A 를 골랐다.** B 는 비로그인도 볼 수 있는 이벤트 목록 조회 한 번에도 이메일·잔액을
읽게 만든다. 그리고 인증 컨텍스트가 특정 화면의 응답 모양을 따라가기 시작하면
화면이 늘 때마다 컨텍스트가 부푼다 — `authenticated-user.ts` 주석이 그 타입을
*"인증에 필요한 것"* 으로 못 박아 두었다.

```ts
const user = await this.prisma.user.findUnique({
  where: { id: BigInt(userId) },
  select: { id: true, nickname: true, walletAddress: true, role: true,
            address: true, email: true, phone: true,
            pointBalance: true, mileageBalance: true },
});
```

**`select` 로 아홉 개만 꺼내는 것이 요점이다.** 모델 전체를 가져와 응답에서 골라 담는
방식이면, 담는 쪽을 한 번 잘못 고쳤을 때 `passwordHash` 가 그대로 나간다.

#### `bigint` 를 왜 손으로 문자열로 바꾸나

```ts
pointBalance: user.pointBalance.toString(),
```

`ResponseInterceptor` 가 어차피 bigint 를 문자열로 직렬화한다. 그런데 거기 기대면
**Swagger 문서와 실제 응답이 갈라진다** — 문서는 DTO 의 타입 선언(`string`)을 보고
만들어지기 때문이다. 가입·로그인 응답의 `userId` 도 같은 이유로 명시 변환한다.

#### 유저가 사라졌으면 404 가 아니라 401

가드를 통과했다는 것은 방금 전까지 행이 있었다는 뜻이지만, 같은 요청 안에서 관리자가
계정을 지우는 좁은 창이 있다. 그때 **404 가 아니라 401** 을 던진다.

남의 리소스를 못 찾은 것이 아니라 **내 토큰이 가리키는 계정이 없어진 것**이고,
`auth.service.authenticate` 도 같은 상황을 401 로 답한다. 프론트는 401 을 받으면
저장된 토큰을 지운다.

### 2-3. `my-profile.response.dto.ts` — 중복을 알면서 남겼다

앞의 네 필드가 `modules/auth/dto/auth-user.dto.ts` 의 `AuthUserDto` 와 같다.
상속하면 없앨 수 있지만 **그러면 `modules/users/` 가 `modules/auth/` 를 import 하게 되고
`no-cross-module-import` 규칙에 걸린다**(`be/.dependency-cruiser.cjs`).

공통 DTO 를 `common/` 으로 내리는 방법도 있으나 하지 않았다 — 쓰는 곳이 둘뿐이라,
셋째가 생길 때 옮기는 편이 근거가 분명하다. **그때까지는 두 벌을 함께 고쳐야 한다**는
사실을 DTO 파일 주석에 남겼다.

### 2-4. `app.module.ts` — 2줄

```ts
import { UsersModule } from './modules/users/users.module';
// imports: [AuthModule, UsersModule, IndexerModule, PrismaModule, ConfigModule...]
```

`UsersModule` 은 **`AuthModule` 을 import 하지 않는다.** 인증은 전역 가드가 이미 끝냈고,
쓰는 것(`AuthenticatedUser` · `@CurrentUser()`)은 `common/auth/` 에 있다 — 171 이 모듈 간
직접 import 를 피하려고 거기 둔 것이다.

---

## 3. 검증 결과

### 3-1. 유닛 — `be/src/modules/users/users.service.spec.ts` (8개)

Prisma 를 목으로 세운다. **무엇을 조회하고 무엇을 돌려주는가**는 DB 없이 확인된다.

| 무엇을 보나 | 왜 |
|---|---|
| 아홉 필드를 정확히 돌려준다 | 프론트 파서와 같은 목록 |
| **아홉 컬럼만 `select` 한다** | `passwordHash`·`tokenVersion` 을 꺼내지도 않는다 |
| 응답에 `id`·`passwordHash` 가 없다 | `...user` 로 펼치면 `id` 가 새는데, BigInt 라 인터셉터가 문자열로 바꿔 **조용히 통과한다** |
| 잔액 둘과 `userId` 가 문자열이다 | 티켓 완료 기준 |
| **안전 정수를 넘는 잔액도 정확하다** | `9007199254740993` → number 를 거치면 `…992` 로 내려앉는다. 문자열 직렬화가 취향이 아니라는 증거 |
| 잔액 0 이 문자열 `"0"` 이다 | 원본 스토리 완료 조건 |
| `userId` 를 BigInt 로 변환해 조회한다 | number 를 거치면 큰 ID 가 **다른 사람을 가리킬 수 있다** |
| 유저가 없으면 401 | 404 가 아니라는 판단 |

### 3-2. e2e — `be/test/my-profile.e2e-spec.ts` (9개)

유닛이 못 보는 셋을 본다 — ① 가드가 실제로 이 라우트를 막는가 ② 응답이 봉투에 담겨
나가는가 ③ 가입이 지갑 주소를 소문자로 저장하는가.

**유저 둘을 서로 다르게 만든 것이 이 파일의 설계다.**

| | 만드는 법 | 무엇을 보려고 |
|---|---|---|
| **A** | `POST /auth/sign-up` 을 **실제로 태운다** (논스 발급 → 서명 → 가입) | 신규 회원의 잔액이 `"0"`, **대문자 섞인 체크섬 주소가 소문자로 저장되는지** |
| **B** | Prisma 로 직접 시드 (`pointBalance = 9007199254740993`) | 잔액이 0 이 아닐 때의 직렬화 |

A 를 시드로 넣었다면 *"소문자로 저장한 값을 소문자로 돌려준다"* 를 확인하는 셈이라
아무것도 증명하지 못한다. 그래서 `ethers` 로 지갑을 새로 뽑아 **가입 API 를 통째로
태웠다** — 체크섬 표기(`0xAbC…`)로 가입해 소문자로 나오는지가 완료 기준의 절반이다.

검증한 것: 토큰 없음 → 401 `UNAUTHORIZED` / 위조 토큰 → 401 / **로그아웃한 토큰 →
401 `TOKEN_EXPIRED`** / 신규 계정 잔액 `"0"` 둘 / 지갑 소문자 / 아홉 필드가 모두 문자열 /
`passwordHash`·`tokenVersion`·`id` 미노출 / 큰 잔액 정확 / **토큰 주인의 정보만 나온다**.

### 3-3. 실제로 돌린 명령과 결과

저장소 루트에서 CI 와 같은 스크립트로, **`.nvmrc` 가 고정한 Node 22.23.2 · pnpm 10.34.5**
환경에서 돌렸다 (CI 도 `node:22` 이미지를 쓴다).

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ 통과 — `be` · `packages/shared` (prettier 지적 5건은 `--fix` 로 정리) |
| `pnpm typecheck` | ✅ 통과 — `be` · `fe` · `contracts` · `packages/shared` 4개 프로젝트 |
| `pnpm test` | ✅ **통과** — shared 4 suites/50 · **be 유닛 16 suites/286** · **be e2e 10 suites/149 + 6 todo** |
| `pnpm depcruise` | ✅ **위반 없음** (125 modules, 371 dependencies) |

e2e 는 실 DB 로 돌렸다 — `infra-db-test-1` 컨테이너(5443)가 떠 있는 상태였다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 화면이 없다 — 눈으로 본 사람은 아직 없다

[S15P21A503-130](https://ssafy.atlassian.net/browse/S15P21A503-130) *[FE] 내 정보 조회 화면 구현* 이
`해야 할 일` 상태다. 이 API 는 **Swagger 와 e2e 로만 검증됐고**, 실제 브라우저에서
마이페이지가 그려지는 것은 아무도 보지 못했다.

프론트가 붙을 때 필요한 것은 `fe/.env` 의 `VITE_AUTH_ADAPTER` 를 `http` 로 바꾸는 것뿐이다
— 호출부(`getMyProfile`)와 파서(`parseMyProfile`)가 이미 머지돼 있다.

### 4-2. `mileageBalance` 를 올리는 코드가 아직 없다

| 필드 | 채우는 주체 | 상태 |
|---|---|---|
| `pointBalance` | 인덱서 `handleTransfer` (S15P21A503-175) | 머지됨 — 충전 민팅이 확정되면 오른다 |
| `mileageBalance` | — | **아직 아무도 안 올린다.** 마일리지 지급 티켓이 없다 |

그래서 지금 이 API 를 아무 계정으로 불러도 `mileageBalance` 는 `"0"` 이다.
**버그가 아니다.** 다만 마일리지 화면을 만드는 사람이 "API 가 고장났다" 로 오해할 수 있다.

### 4-3. 표시 잔액은 체인의 원본이 아니다

`users.pointBalance` 는 **표시용 선반영 값**이고 원본은 체인의 `balanceOf` 다
(`schema.prisma` 주석). 인덱서가 아직 처리하지 못한 이벤트가 있으면 이 값이 체인보다
뒤처진다. 실시간 조회를 하지 않는 것은 의도적이다 — `/me` 가 RPC 를 때리면
마이페이지 진입이 체인 지연에 묶인다.

### 4-4. DTO 네 필드가 `AuthUserDto` 와 중복이다

§2-3 의 판단이다. **한쪽만 고치면 프론트의 `parseAuthUser`·`parseMyProfile` 중 하나가
깨지고, 그 사실은 그 화면을 열어 봐야 안다.** 세 번째 사용처가 생기면 `common/` 으로
옮기는 것이 정리 시점이다.

### 4-5. 실행하지 못한 검증

- **`pnpm fe:build` 는 돌리지 않았다.** 이 티켓이 FE 파일을 건드리지 않았고,
  `pnpm typecheck` 에는 `fe` 가 포함돼 통과했다.
- 부하·동시성 검증은 하지 않았다. 조회 전용 엔드포인트이고 쓰기가 없다.
- **화면에서 확인하지 못했다** — §4-1 의 이유다.
