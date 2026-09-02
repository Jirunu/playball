# [S15P21A503-172] 내 정보 조회 API 구현 — 작업 계획

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-172](https://ssafy.atlassian.net/browse/S15P21A503-172) [BE] 내 정보 조회 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-172-my-profile` (`develop` 기준, `1fe86b3`) |
| 담당 | 조은진 (BE) |
| 완료 기준 | Slice 0.1.8. 회원정보와 고정 지갑, 잔액 2종을 반환한다. **지갑 주소는 소문자로 내려주고 잔액과 금액은 문자열로 직렬화한다.** |
| **원본 스토리** | [S15P21A503-112](https://ssafy.atlassian.net/browse/S15P21A503-112) Slice 0.1.8 회원정보와 고정 지갑을 조회한다 — **완료 조건 3개가 여기 있다**(§1-4) |
| 선행 | **171(전역 인증 가드) 머지 완료** · 170 · 169 · 249(API 컨벤션) |
| 따라야 할 컨벤션 | [`docs/api_convention.md`](../../api_convention.md) §1(URL) · §3(봉투) · §5(필드 타입) |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 세션 조회가 주는 4필드로는 마이페이지를 그릴 수 없다

171 이 만든 `GET /auth/session` 은 **"내 토큰이 아직 유효한가"** 에 답하는 엔드포인트다.
그래서 돌려주는 것이 `userId · nickname · walletAddress · role` 넷뿐이다 — 전역 인증 상태를
만드는 데 필요한 최소한이고, 앱을 켤 때마다 호출되므로 그 이상을 실을 이유가 없었다.

마이페이지 화면이 필요로 하는 것은 다르다.

| 화면이 보여줄 것 | `session` 에 있나 |
|---|---|
| 닉네임 · 역할 | ⭕ |
| 바인딩된 지갑 주소 | ⭕ |
| **주소 · 이메일 · 전화번호** | ❌ |
| **포인트 잔액 · 마일리지 잔액** | ❌ |

171 의 `auth.controller.ts` 주석이 이 분리를 미리 못 박아 두었다 —
*"`/me` 는 잔액·연락처를 주는 Slice 0.1.8 의 것이다 — 성격이 다르다."*
**이 티켓이 그 자리를 채운다.**

### 1-2. 프론트는 이미 다 만들어 놓고 기다린다 — 스키마까지 확정돼 있다

`fe/src/features/auth/api/authApi.ts` 에 호출부와 **응답 파서가 이미 머지돼 있다.**

```ts
const ME = '/api/v1/me'

export async function getMyProfile(signal?: AbortSignal): Promise<MyProfile> {
  const response = await apiRequest<unknown>(ME, { signal })
  return parseMyProfile(response)
}
```

그리고 `parseMyProfile` 이 **9개 필드의 타입을 하나씩 검사하고, 하나라도 어긋나면
`TypeError` 로 던진다.** 즉 이 티켓의 응답 스키마는 협의 대상이 아니라 **이미 고정된 계약**이다.

```ts
// parseAuthUser 가 검사하는 넷
userId: string   nickname: string   walletAddress: string   role: 'USER' | 'ADMIN'
// parseMyProfile 이 추가로 검사하는 다섯
address: string  email: string  phone: string
pointBalance: string   mileageBalance: string
```

**잔액 둘이 `typeof value === 'string'` 으로 검사된다.** number 로 내려보내면 프론트가
화면을 못 그리고 예외로 죽는다 — 완료 기준의 *"문자열로 직렬화"* 가 여기서 강제된다.

> 어댑터 목업(`mockAuthAdapter.getMyProfile`)도 **같은 파서를 통과한다.** 목업이 만든
> 가짜 응답이 이 계약을 이미 만족하고 있으므로, 백엔드가 같은 모양을 내면
> `VITE_AUTH_ADAPTER=http` 한 줄로 갈아 끼워진다. **FE 코드는 건드릴 것이 없다.**

> ⚠️ **준비된 것은 데이터 계층뿐이고 화면은 아직 없다.**
> [S15P21A503-130](https://ssafy.atlassian.net/browse/S15P21A503-130) *[FE] 내 정보 조회 화면 구현* 은
> `해야 할 일` 상태다. 이 API 를 머지해도 **눈으로 볼 화면이 없으므로**, 검증은
> Swagger(`/api/v1/docs`)와 e2e 로만 한다.

### 1-3. `/me` 는 앞으로 늘어난다 — 첫 번째가 자리를 정한다

API 컨벤션 §1 이 *"내 것 조회는 `/me` 하위로 통일"* 이라고 하고, 그 표에
`GET /me` · `GET /me/bets` · `GET /me/entries` 셋이 이미 적혀 있다.
이 티켓이 그중 첫 번째다 — **뒤의 둘이 어디에 붙을지가 여기서 정해진다.**

### 1-4. 원본 스토리의 완료 조건 셋 — 이것이 진짜 합격선이다

172 의 티켓 설명은 요약본이다. **판정 기준은 원본 스토리
[S15P21A503-112](https://ssafy.atlassian.net/browse/S15P21A503-112) 에 있다.**

| 원본 완료 조건 | 이 티켓에서 어떻게 채우나 |
|---|---|
| **본인의 정보만 조회할 수 있다** | 경로에 `id` 가 없다. 대상은 토큰에서만 나온다 — **남의 것을 요청할 문법이 존재하지 않는다.** e2e 로 못 박는다(§4-7) |
| **지갑 주소는 읽기 전용이다** | 조회 API 라 자동이다. 애초에 교체 경로를 만들지 않는 것으로 169 가 지키고 있다 |
| **신규 회원의 포인트와 마일리지는 모두 `0` 으로 표시된다** | e2e 로 증명한다(§4-6). **현상이 아니라 완료 조건이다** |

셋째를 특히 놓치기 쉽다. 지금 잔액이 0 인 것은 "아직 충전 기능이 없어서" 이기도 하지만,
**원본은 그것을 요구 사항으로 적어 두었다.** 그래서 서술로 남기지 않고 테스트로 만든다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 무엇 | 어디 | 이 티켓에서의 쓰임 |
|---|---|---|
| 전역 인증 가드 | `modules/auth/guards/jwt-auth.guard.ts` | `@Public()` 을 안 붙이면 **자동으로 인증이 걸린다** |
| 인증 컨텍스트 | `common/auth/authenticated-user.ts` | `userId` 를 여기서 얻는다 |
| `@CurrentUser()` | `common/auth/current-user.decorator.ts` | 컨트롤러 인자로 받는다 |
| 응답 봉투 · bigint 직렬화 | `common/interceptors/response.interceptor.ts` | `{ success, data }` 와 bigint→string |
| Swagger 봉투 데코레이터 | `common/swagger/envelope.ts` | `@ApiEnvelope` · `@ApiErrorEnvelope` |
| `users` 테이블의 9필드 | `be/prisma/schema.prisma` | 응답 전체가 이 한 행에서 나온다 |

**`users` 행 하나에 필요한 것이 전부 있다.** 조인도, 체인 조회도 없다.

```prisma
model User {
  id             BigInt   // → userId (문자열로)
  nickname       String
  walletAddress  String   // 가입 때 소문자로 정규화해 저장 (169)
  role           String
  pointBalance   BigInt   // 표시용 선반영 잔액 — 원본은 체인 balanceOf
  mileageBalance BigInt
  address        String
  email          String
  phone          String
}
```

### 2-2. 없는 것

- **`GET /me` 엔드포인트.** 지금 호출하면 404 다.
- **`modules/` 아래에 `auth` 말고 다른 모듈이 없다.** 이 티켓이 두 번째 모듈을 만든다.

### 2-3. 알아 둘 것 — 지금 잔액은 대개 0 이다

| 필드 | 지금 누가 올리나 | 상태 |
|---|---|---|
| `pointBalance` | 인덱서 `handleTransfer` (S15P21A503-175) | **머지됨** — 충전 민팅이 확정되면 오른다 |
| `mileageBalance` | 아직 아무도 안 올린다 | 마일리지 지급 티켓이 아직 없다 |

**이 티켓은 잔액을 만들지 않는다. 읽어서 내려줄 뿐이다.** 갓 가입한 계정은 둘 다 `"0"` 이
나오는 것이 정상이고, 그것이 버그로 오해되지 않도록 결과 문서에 적는다.

---

## 3. 무엇을 할 것인가

### 3-1. 파일

```
be/src/modules/users/
├── users.module.ts              (신규)
├── users.controller.ts          (신규)  @Controller('me')
├── users.service.ts             (신규)
├── users.service.spec.ts        (신규)  유닛
└── dto/
    └── my-profile.response.dto.ts  (신규)

be/src/app.module.ts             (수정)  UsersModule 등록 1줄
be/test/my-profile.e2e-spec.ts   (신규)  e2e
docs/ARCHITECTURE.md             (수정)  엔드포인트 표에 1줄
```

### 3-2. 응답 DTO — 계약을 코드로 옮긴다

`MyProfileResponseDto` 는 **`AuthUserDto` 를 상속하지 않는다.**
`AuthUserDto` 는 `modules/auth/dto/` 에 있고, `modules/users/` 가 그것을 import 하면
**`no-cross-module-import` 규칙에 걸린다**(`be/.dependency-cruiser.cjs`).

필드 넷이 겹치는데도 두 벌이 되는 것이 이 규칙의 값이다. 겹침을 없애려면 공통 DTO 를
`common/` 으로 내려야 하는데, **그건 이 티켓의 범위가 아니다** — 지금 겹치는 곳이 두 곳뿐이고,
셋째가 생길 때 옮기는 편이 낫다. 이 판단을 DTO 파일 주석에 남긴다.

```ts
export class MyProfileResponseDto {
  userId!: string;          // BIGINT → 문자열
  nickname!: string;
  walletAddress!: string;   // 항상 소문자
  role!: string;
  address!: string;
  email!: string;
  phone!: string;
  pointBalance!: string;    // BIGINT → 문자열
  mileageBalance!: string;  // BIGINT → 문자열
}
```

### 3-3. 서비스 — DB 를 한 번 더 읽는다

가드가 이미 `users` 행을 읽었지만 `select` 에 주소·연락처·잔액이 없다. 두 갈래가 있었다.

| | 방법 | 대가 |
|---|---|---|
| A | **`/me` 에서 다시 조회한다** | `/me` 요청 하나에 DB 2회 |
| B | 가드의 `select` 를 넓혀 컨텍스트에 다 싣는다 | **모든 요청**이 필요 없는 9필드를 읽는다 |

**A 를 고른다.** B 는 이벤트 목록 조회 한 번에도 이메일·잔액을 읽게 만든다 —
인증 컨텍스트가 특정 화면의 응답 DTO 를 따라가기 시작하면, 화면이 늘 때마다 컨텍스트가
부푼다. `authenticated-user.ts` 주석이 컨텍스트를 *"인증에 필요한 것"* 으로 못 박아 두었다.

`select` 로 9필드만 꺼낸다 — `passwordHash` 가 섞이지 않도록 하는 것이 요점이다.
`bigint` 셋은 **서비스에서 `.toString()` 으로 명시 변환한다.** 인터셉터가 어차피 bigint 를
문자열로 바꾸지만, 그것에 기대면 **Swagger 문서와 실제 응답이 갈라진다** — 문서는
DTO 의 타입 선언을 보기 때문이다. 가입·로그인 응답의 `userId` 도 같은 이유로 명시 변환한다.

### 3-4. 컨트롤러

```ts
@ApiTags('users')
@Controller('me')          // 전역 프리픽스와 합쳐져 GET /api/v1/me
export class UsersController {
  @Get()
  @ApiBearerAuth()
  getMyProfile(@CurrentUser() user: AuthenticatedUser): Promise<MyProfileResponseDto>
}
```

**`@Public()` 을 붙이지 않는다.** 그것만으로 인증이 걸린다 — 171 이 방향을 뒤집어 놓았다.

### 3-5. 유저가 사라진 경우

가드를 통과했다는 것은 그 시점에 행이 있었다는 뜻이지만, `findUnique` 의 반환 타입은
`null` 을 포함한다. 같은 요청 안에서 관리자가 계정을 지우는 극히 좁은 창이다.

`404 NOT_FOUND` 가 아니라 **`401 UNAUTHORIZED`** 를 던진다. 남의 리소스를 못 찾은 것이
아니라 **내 토큰이 가리키는 계정이 없어진 것**이고, `auth.service.authenticate` 가 같은
상황에서 내리는 판단과 같아야 한다(그쪽도 401 이다). 프론트는 401 을 받으면 토큰을 지운다.

### 3-6. 모듈 이름을 `users` 로, 경로를 `me` 로

경로(`me`)와 폴더명(`users`)이 다르다. 일부러다.

- **데이터 원본이 `users` 테이블**이고 앞으로 여기에 프로필 수정 등이 붙는다.
- `/me/bets` · `/me/entries` 는 **베팅·응모 모듈의 것**이다. 그 모듈이 각자
  `@Controller('me/bets')` 로 붙이면 되고, `modules/me/` 라는 폴더를 만들면 오히려
  서로 다른 도메인이 한 폴더로 끌려온다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 서비스가 9필드를 정확히 꺼낸다 | `users.service.spec.ts` — Prisma 목으로 `select` 인자와 반환 매핑을 단언 |
| 2. **bigint 셋이 문자열이다** | 같은 스펙에서 `typeof pointBalance === 'string'` 단언 |
| 3. **`passwordHash` 가 응답에 없다** | 같은 스펙에서 `not.toHaveProperty('passwordHash')` (auth 스펙과 같은 방식) |
| 4. 유저가 없으면 401 | 같은 스펙 — `findUnique` 가 `null` 일 때 `AppException` 401 |
| 5. **토큰 없이 부르면 401** | `my-profile.e2e-spec.ts` — 가드가 실제로 이 라우트를 막는지 |
| 6. **신규 계정의 잔액 둘이 `"0"` 이다** | 같은 e2e — **원본 완료 조건**(§1-4). 갓 만든 유저로 호출해 `pointBalance === '0'` · `mileageBalance === '0'` 단언 |
| 7. **본인 데이터만 온다** | 같은 e2e — **원본 완료 조건**(§1-4). 유저 둘을 시드하고 A 의 토큰으로 불러 A 의 `userId`·이메일이 오는지 확인. B 를 요청할 수단이 없다는 것도 함께 드러난다 |
| 8. 토큰으로 부르면 9필드가 온다 | 같은 e2e — 필드 존재와 타입 단언(프론트 `parseMyProfile` 과 같은 항목) |
| 9. 지갑 주소가 소문자다 | 같은 e2e — 대문자 섞인 주소로 가입한 계정으로 확인 |
| 10. 로그아웃한 토큰으로 부르면 401 | 같은 e2e — `TOKEN_EXPIRED` |
| 11. 모듈 경계 | `pnpm depcruise` |
| 12. 린트·타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |

> ⚠️ e2e 는 실 DB(`db-test`, 5443)가 필요하다. 없으면 그 사실을 결과 문서에 적는다.

---

## 5. 하지 않을 것

- **프로필 수정 API.** 이 티켓은 조회다. `PATCH /me` 는 별도 티켓이다.
- **지갑 주소 변경.** ERD 가 교체를 금지하고, 169 가 "UPDATE 경로를 만들지 않는 것"으로
  그것을 지키고 있다. 여기서 뚫지 않는다.
- **체인에서 실시간 잔액 조회.** `users.pointBalance` 는 인덱서가 채우는 표시용 선반영
  잔액이고 원본은 체인이다. `/me` 가 RPC 를 때리면 마이페이지 진입이 체인 지연에 묶인다.
- **마일리지 지급 로직.** `mileageBalance` 를 올리는 것은 다른 티켓이다.
- **`/me/bets` · `/me/entries`.** 각 도메인 티켓의 몫이다.
- **`AuthUserDto` 와의 중복 제거 리팩터링.** §3-2 에 이유를 적었다.
- **FE 변경.** 파서·어댑터·타입이 이미 있다. `VITE_AUTH_ADAPTER` 전환도 FE 담당의 몫이다.
- **잔액 관련 에러 코드 추가.** 이 엔드포인트가 낼 수 있는 실패는 401 뿐이다.
  API 컨벤션 §4 — *"아무도 던지지 않는 코드를 미리 넣지 않는다."*

---

## 6. 결정된 것 (2026-09-02)

세 가지를 물었고 답을 받았다. 결론과 근거를 남긴다.

### D1. 완료 기준의 **"금액"** 은 이 응답에 없다 — 잔액 2종이 전부다

172 의 문장은 *"잔액과 금액은 문자열로 직렬화한다"* 지만, **원본 스토리
[S15P21A503-112](https://ssafy.atlassian.net/browse/S15P21A503-112) 에는 "금액" 이라는 말이 아예 없다.**
요구하는 재화는 포인트·마일리지 둘뿐이다.

프로젝트 전체에서 "금액" 이 나오는 티켓은 전부 다른 에픽의 것이다.

| 티켓 | "금액" 의 정체 | 에픽 |
|---|---|---|
| [-6](https://ssafy.atlassian.net/browse/S15P21A503-6) · [-38](https://ssafy.atlassian.net/browse/S15P21A503-38) · [-39](https://ssafy.atlassian.net/browse/S15P21A503-39) | 기본·최소·최대 **베팅 금액** | 1.1 이벤트 생성 |
| [-132](https://ssafy.atlassian.net/browse/S15P21A503-132) | **충전 금액** | 1.0 포인트 충전 |
| [-185](https://ssafy.atlassian.net/browse/S15P21A503-185) | 베팅 **금액 범위** | 1.4 베팅 |

**ERD 가 결정적이다.** `amount`·`payoutAmount` 는 `bets` · `point_transactions` ·
`mileage_grants` · `raffle_*` 에만 있고 **`users` 에는 없다.** `/me` 는 `users` 한 행을
읽으므로 금액 필드가 나올 자리가 없다.

→ **"잔액 = `pointBalance`·`mileageBalance`, 금액 = 이 응답에는 없음"** 으로 확정.
API 컨벤션 §5 의 *"금액·수량은 항상 문자열"* 을 응답 전체에 적용하는 것으로 충족한다.

### D2. e2e 는 `my-profile.e2e-spec.ts` 로 분리한다

`auth-guard.e2e-spec.ts` 에 덧붙이면 부트스트랩·유저 시드·`issueToken` 약 60줄을
복제하지 않고 앱 부트도 1회로 끝난다. **그 이점을 포기한다** — 팀이 e2e 실행 시간을
따로 관리하지 않는다는 것을 확인했고, 그렇다면 남는 기준은 읽는 사람 쪽이다.

그 파일은 이름 그대로 **가드 자체**를 검증하는 자리이고 172 는 users 도메인이다.
`/me/bets` · `/me/entries` 가 붙을 곳도 필요하다.

### D3. `role` 은 뺄 수 없다

프론트 `parseMyProfile` 이 `parseAuthUser` 를 먼저 호출하고, 그 안에서 `role` 이
`USER`·`ADMIN` 중 하나인지 검사한다. 빼면 `TypeError` 로 화면이 죽는다. 그대로 싣는다.

---

## 6-1. 아직 열려 있는 것

없다. 구현을 막는 질문은 남아 있지 않다.

---

## 7. 커밋 계획 (예정)

| # | 메시지 | 대상 |
|---|---|---|
| 1 | `docs: [S15P21A503-172] 내 정보 조회 API 작업 계획 추가` | 이 문서 |
| 2 | `feat: [S15P21A503-172] 내 정보 조회 API 추가` | `modules/users/*` · `app.module.ts` |
| 3 | `test: [S15P21A503-172] 내 정보 조회 e2e 테스트 추가` | `be/test/my-profile.e2e-spec.ts` |
| 4 | `docs: [S15P21A503-172] 엔드포인트 표 갱신 · 결과 문서 추가` | `ARCHITECTURE.md` · 결과 문서 |

**커밋은 매번 메시지와 `git add` 목록을 제시하고 허락을 받은 뒤에 한다.**
