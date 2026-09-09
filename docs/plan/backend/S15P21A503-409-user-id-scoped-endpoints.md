# S15P21A503-409 — 본인 조회 API 를 사용자 ID 기반 경로로 전환 계획

> 이 문서는 **408번 작업 중에 사전 계획으로 먼저 썼고, 408 머지 후 착수하며 갱신했다.**
>
> **갱신 이력**
> - 초안: `/me` 를 한시 유지하는 겸용안(A)을 추천했다.
> - **1차 갱신: 사용자·요청자 협의 결과 `/me` 를 남기지 않고 일괄 전환하는 C안으로 확정.**
>   확장(타인·관리자 열람)은 추가 기능이 실제로 생길 때 다시 본다. §5·§7·§9 가 그에 맞춰 바뀌었다.
> - **2차 갱신: FE 전환 규모를 잘못 적었던 것을 정정하고, 그에 따라 진행 방식을 바꿨다.**
>   초안·1차는 FE 를 *"경로 상수 6줄"* 로 적었는데 **틀렸다** — API 모듈이 `userId` 를 얻을 자리가
>   FE 에 없다 (§3). 그래서 ① **BE MR 은 만들되 머지를 미룬다** ② **FE 티켓은 BE 구현을 끝낸 뒤에
>   만들고 방식도 그때 정한다** ③ **이 티켓에서 FE 연동 테스트는 하지 않는다** (§7-6).

## 1. 티켓

- 링크: [S15P21A503-409](https://ssafy.atlassian.net/browse/S15P21A503-409)
- 제목: **[BE] 본인 조회 API를 사용자 ID 기반 경로로 전환**
- 브랜치: `feature/S15P21A503-409-user-id-scoped-endpoints` ← `develop`
- 기준 커밋: `9c9bc9e` — 408번 머지 직후의 `develop`
- 담당: 조은진 (Jira 담당자 = 보고자)
- 상태: 착수하며 `해야 할 일` → **`진행 중`** 으로 바꿨다. 우선순위 Medium, 스토리 포인트 미지정, 스프린트 미지정 백로그
- 상위 에픽: [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) — [DEV] 3.1 사용자는 자신의 정보를 확인할 수 있다
- 구현 스토리: [S15P21A503-149](https://ssafy.atlassian.net/browse/S15P21A503-149) — Slice 3.1.1 내 잔액과 이력을 확인한다
- 관련: [S15P21A503-407](https://ssafy.atlassian.net/browse/S15P21A503-407) (완료) · [S15P21A503-408](https://ssafy.atlassian.net/browse/S15P21A503-408) (**완료**, `9c9bc9e` 로 머지)
  — 둘 다 응답 필드를 더한 작업이고, 이 티켓은 경로·인가만 바꾼다. **겹치는 파일이 없다.**

**티켓 원문 — 범위**

> 사용자 요청에 따라 `/api/v1/me` 하위 본인 조회 API 를 `/api/v1/users/{userId}` 하위로 전환한다.
> 대상은 프로필·mileage-grants·point-transactions·withdrawals·claims(목록/단건)·entries이며,
> 착수 시 추가된 balance 등 경로도 전수 확인한다. `/auth/session` 과 생성·서명·수령 제출 API 는
> 이번 변경 대상이 아니다. `docs/api_convention.md` 의 '/me 하위로 통일' 규칙과 Swagger/API 문서를
> 함께 갱신한다.

**티켓 원문 — 완료 기준**

> 서버가 검증한 로그인 사용자 ID와 경로 userId를 **공통 권한 검사**로 대조해 본인만 허용한다.
> 비로그인 401, 유효한 타인 ID(존재하지 않는 ID 포함) 403, 잘못된 ID 형식 400을 검증하고
> **관리자도 별도 권한 정책 없이 타인 조회를 허용하지 않는다.** 단건 하위 자원 소유권 검사와
> 기존 응답·필터·페이지네이션을 유지하며, 모든 대상 경로에서 본인 성공·타인 차단·권한 우회 방지
> 회귀 테스트를 수행한다.

**티켓 원문 — 전환 계획**

> FE 담당자와 세션의 본인 ID 사용·호출 경로 변경 및 배포 순서를 맞추고, 기존 `/me` 경로는
> 소비자 전환 확인 후 제거한다(필요 시 임시 호환 경로 유지). **FE 코드는 별도 담당 작업으로 분리한다.**
> 407·408의 응답 보강과 경로 변경이 충돌하지 않도록 계약을 맞춘다.

> **⚠️ 협의로 갈린 지점.** 티켓은 *"필요 시 임시 호환 경로 유지"* 를 열어 뒀지만,
> **호환 경로를 두지 않고 일괄 전환하기로 정했다** (§5). 그래서 **BE MR 은 만들되 머지를 미룬다** —
> FE 전환이 준비되기 전에 단독으로 머지하면 화면이 죽는다 (§5, §9-1).

---

## 2. 왜 이 작업이 필요한가

### 이 티켓은 저장소에 이미 적힌 결정을 뒤집는다

`docs/api_convention.md:99` 이 지금 이렇게 적혀 있다.

> **"내 것" 조회는 `/me` 하위로 통일.** `/users/{id}/bets` 처럼 만들면 남의 자원 접근 검증이
> 매번 필요해진다.

컨트롤러 넷이 그 문장을 **주석으로 인용하며** 자기 배치의 근거로 삼고 있다
(`my-claims.controller.ts:19`, `my-withdrawals.controller.ts:22`, `my-point-transactions.controller.ts:18`,
`my-raffle-entries.controller.ts:18`). 즉 이 티켓은 단순한 경로 변경이 아니라 **명시된 설계 결정의 역전**이다.

**그래서 이 작업의 절반은 코드가 아니라 근거 갱신이다.** 규칙을 바꾸면서 왜 바꿨는지를 남기지 않으면
다음 사람이 옛 문장을 읽고 다시 `/me` 로 되돌린다. `api_convention.md` 는 그 상황을 위해
`> **⟲ 원문 정정**` 블록 형식을 이미 갖고 있다 — 그 형식을 그대로 쓴다.

### 이건 습관 문제가 아니라 맞교환이다

`/me` 가 잘못된 관행이라서 고치는 것이 **아니다.** 널리 쓰이는 정착된 패턴이고 GitHub·Google·Spotify·
Stripe 가 다 갖고 있다. 그런 근거로 적으면 사실이 아니고, 다음 사람이 반박하면서 되돌린다.
**실제로는 양쪽 다 대가가 있는 선택이다.**

| | `/me` (현행) | `/users/{userId}` (전환 후) |
|---|---|---|
| URL 의 의미 | **부르는 사람에 따라 다른 것을 준다.** URL 이 대상을 가리키지 않아 캐시 키·로그·링크 공유가 성립하지 않는다 | URL 만으로 대상이 정해진다 |
| 인가 | **틀릴 자리가 없다.** 세션이 곧 대상이라 우회가 성립하지 않는다 | **경로마다 소유권 대조가 필요하다.** 한 곳이라도 빠지면 그게 취약점이다 |
| 확장(타인·관리자 열람) | 경로가 **두 벌**이 된다. 거의 같은 일을 하는 코드 경로가 둘이 되고 필터·페이지가 갈라진다 | 경로는 하나. **인가 규칙만 바뀐다** |
| 사용자 ID 노출 | URL 에 안 나온다 | 요청 URL·액세스 로그·브라우저 히스토리에 나온다 |

**`/me` 쪽 논거는 가볍지 않다.** `/users/{id}` 에서 소유권 검사를 빠뜨리는 것은 실무에서 가장 흔한
API 취약점이고(OWASP API Security Top 10 1위 — 남의 객체 ID 를 넣으면 그냥 나오는 것),
`/me` 는 그 종류의 버그를 **구조적으로 불가능하게** 만든다. 이 저장소가 원래 `/me` 를 고른 이유가 그것이다.

**그 대가를 알고도 전환한다.** 근거는 하나다 — **타인·관리자 열람이 필요해지는 시점의 기반이고,
그 확장은 `/me` 로는 표현할 수 없다.** 확장 자체는 이 티켓에서 만들지 않는다 (§8, §10).
대신 `/me` 가 공짜로 주던 안전을 **`SelfOnlyGuard` 한 파일이 대신 갚는다** (§6). 그것이 이 설계의 중심이다.

**ID 노출에 대해.** `users.id` 는 `BigInt @default(autoincrement())` — 연속된 정수다.
`/users/1/claims` 로 403 이 오고 `/users/999999/claims` 로도 403 이 오면(완료 기준이 그렇게 요구한다)
**존재 여부는 새지 않는다.** 자기 ID 가 `847` 이라는 것으로 가입자 수 규모만 드러난다.
접근 권한을 주지는 않으므로 **막는 장치를 이 티켓에서 만들지 않는다** (§8).

### FE 는 추가 호출 없이 전환할 수 있다

`GET /api/v1/auth/session` 이 이미 `userId` 를 돌려준다 (`auth.controller.ts:221`).
`GET /api/v1/me` 응답 DTO 에도 `userId` 가 있다 (`my-profile.response.dto.ts:19`).
**FE 가 본인 ID 를 얻으려고 새로 부를 API 가 없다** — 세션에 이미 있다.
**BE 가 추가로 내줄 것도 없다.**

> 다만 *"값이 있다"* 와 *"API 모듈이 그 값에 닿을 수 있다"* 는 다르다. FE 에서 `userId` 는
> React Context 안에만 있어서 경로를 만드는 자리까지 가져오는 일이 남아 있다 — §3 이 그 얘기다.

---

## 3. 현재 상태

### 전환 대상 경로 — 전수 9개

`@Controller` 프리픽스가 `me` 로 시작하는 것을 전수 조사했다. **`balance` 경로는 없다** —
티켓이 *"착수 시 추가된 balance 등 경로도 전수 확인"* 이라고 대비해 둔 것인데, 잔액은 별도 경로 없이
`GET /me` 응답의 `pointBalance` · `mileageBalance` 필드로만 나간다.
**착수 시(`9c9bc9e`) 재확인했을 때는 컨트롤러 5개 · 경로 8개였다.**
⚠️ **작업 중 `develop` 에 [S15P21A503-356](https://ssafy.atlassian.net/browse/S15P21A503-356) 이 머지되며
`GET /me/balance` 가 실제로 생겼다** — 티켓이 대비해 둔 그 경로다. 병합하며 함께 옮겨 **경로가 9개가 됐다.**

| # | 현재 | 전환 후 | 파일 |
|---|---|---|---|
| 1 | `GET /api/v1/me` | `GET /api/v1/users/{userId}` | `users.controller.ts:32` |
| 1-b | `GET /api/v1/me/balance` | `.../users/{userId}/balance` | `users.controller.ts` — **356 이 나중에 붙였다** |
| 2 | `GET /api/v1/me/mileage-grants` | `.../users/{userId}/mileage-grants` | `users.controller.ts:61` |
| 3 | `GET /api/v1/me/claims` | `.../users/{userId}/claims` | `my-claims.controller.ts:36` |
| 4 | `GET /api/v1/me/claims/{eventId}` | `.../users/{userId}/claims/{eventId}` | `my-claims.controller.ts:73` |
| 5 | `GET /api/v1/me/point-transactions` | `.../users/{userId}/point-transactions` | `my-point-transactions.controller.ts:44` |
| 6 | `GET /api/v1/me/withdrawals` | `.../users/{userId}/withdrawals` | `my-withdrawals.controller.ts:43` |
| 7 | `GET /api/v1/me/withdrawals/{id}` | `.../users/{userId}/withdrawals/{id}` | `my-withdrawals.controller.ts:74` |
| 8 | `GET /api/v1/me/entries` | `.../users/{userId}/entries` | `my-raffle-entries.controller.ts:39` |

**전환 후 `/api/v1/me*` 는 하나도 남지 않는다.** 라우터가 404 를 낸다.

**대상 밖 — 티켓이 명시적으로 제외했다**

- `GET /api/v1/auth/session` (세션 조회)
- 생성·서명·제출: `POST /bets/intents` · `POST /bets` · `POST /claims/intents` · `POST /claims` ·
  `POST /point-transactions/charges` · `POST /point-transactions/withdrawals` ·
  `POST /raffle-events/{id}/entries`
- 공개·관리자 경로 전부 (`/betting-events`, `/raffle-events`, `/admin/*`, `/health`)
- `GET /point-transactions/charges/{id}` — `/me` 하위가 아니라 충전 재조회 사정에서 나온 별도 배치(S15P21A503-277)

### 인증·인가 구조 — 이미 다 있다

- **전역 인증**: `app.module.ts:49` 이 `JwtAuthGuard` 를 `APP_GUARD` 로 건다. 대상 경로 전부 이미 401 을 낸다.
  **비로그인 401 은 새로 만들 것이 없다.**
- **인가 가드 선례**: `be/src/common/auth/admin.guard.ts` 가 `CanActivate` 구현 + `AppException(FORBIDDEN, 403)` 형태다.
  **새로 만들 가드가 그대로 따라갈 틀이 있다.**
- **사용자 컨텍스트**: `AuthenticatedUser.userId` 는 `string` 이다 (`users.id` BigInt 를 문자열로).
  경로 파라미터도 문자열이라 **캐스팅 없이 `===` 로 대조된다.**
- **에러 코드**: `ERROR_CODES.FORBIDDEN` · `VALIDATION_FAILED` 가 `codes.ts` 에 이미 있다. **추가 없음.**
- **경로 파라미터 검증 선례**: `ClaimEventIdParamDto` · `WithdrawalIdParamDto` 가 `@Matches(/^[1-9]\d*$/)` 로
  *"앞자리 0 없는 양의 정수 문자열"* 을 검사한다. **`userId` 도 같은 규칙이면 된다.**
- **개발 실수를 던지는 선례**: `current-user.decorator.ts:27` 이 인증 컨텍스트가 없으면
  *"개발 실수로 간주하여"* `Error` 를 던진다. 가드도 같은 판단 기준을 쓴다 (§6).

### 서비스 계층 — 손댈 것이 없다

여덟 개 핸들러가 전부 `@CurrentUser() user` 를 서비스에 넘긴다. 서비스는 세션의 `userId` 로 조회한다.
**경로에 `userId` 가 생겨도 서비스는 그것을 볼 이유가 없다** — §6 의 설계가 그 사실에 기댄다.

참고로 지금 서비스 시그니처는 두 모양이 섞여 있다. `usersService.getMyProfile(userId: string)` ·
`listMyMileageGrants(userId: string, …)` 는 **조회 대상을 파라미터로 받고**, 나머지 여섯은
`AuthenticatedUser` 를 받아 안에서 `BigInt(user.userId)` 를 꺼낸다. **이번 티켓에서 통일하지 않는다** —
타인 조회가 실제로 필요해질 때가 그 시그니처를 손볼 시점이다 (§10).

### 단건 소유권 검사 — 이미 있고, 그대로 둔다

- `GET /me/withdrawals/{id}` — 남의 줄은 **403 이 아니라 404** 다. `id` 가 연속 정수라
  403 을 주면 그 번호의 인출이 존재한다는 사실이 샌다 (`my-withdrawals.controller.ts:82`)
- `GET /me/claims/{eventId}` — 남의 건도 같은 404 (`my-claims.controller.ts:90`)

**이 두 개의 404 는 유지한다.** 완료 기준의 *"단건 하위 자원 소유권 검사 유지"* 가 그것이다.
경로 `userId` 가 본인일 때만 서비스에 도달하므로 기존 판정이 그대로 살아 있다.

### 🔴 소비자 — FE. **경로 상수 교체로 끝나지 않는다**

옛 경로를 쓰는 자리는 상수 6개다.

```
fe/src/features/auth/api/authApi.ts:18                   const ME                    = '/api/v1/me'
fe/src/features/claims/api/claimsApi.ts:17               const MY_CLAIMS             = '/api/v1/me/claims'
fe/src/features/bets/api/betsApi.ts:189                  const MY_BETS               = '/api/v1/me/claims'
fe/src/features/mileage/api/mileageApi.ts:10             const MY_MILEAGE_GRANTS     = '/api/v1/me/mileage-grants'
fe/src/features/point-charge/api/chargeApi.ts:111        const MY_POINT_TRANSACTIONS = '/api/v1/me/point-transactions'
fe/src/features/point-withdrawal/api/withdrawalApi.ts:16 const MY_WITHDRAWALS        = '/api/v1/me/withdrawals'
```

**그런데 이 상수를 `/api/v1/users/${userId}/claims` 로 바꿀 수가 없다.** API 모듈은 React 밖의
평범한 함수라 훅을 부를 수 없고, **FE 에서 `userId` 는 `AuthContext`(React Context)에만 있다.**

토큰은 그 문제가 이미 해결돼 있다 — `fe/src/app/api/authToken.ts` 가 localStorage 보관소를 두고
`client.ts:92` 가 헤더에 붙인다. **`userId` 에는 그런 자리가 없다.** 그래서 FE 작업은 자리를
만드는 것부터고, 방식이 갈린다.

| | (가) `authToken.ts` 옆에 userId 보관소를 둔다 | (나) API 함수 시그니처에 userId 를 넣는다 |
|---|---|---|
| 바뀌는 곳 | 새 모듈 1 + `AuthProvider`(로그인·세션복구·로그아웃) + api 6개 | api 6개 + **어댑터 포트 + 목 어댑터 + 호출 컴포넌트·훅** |
| 대가 | 세션 상태가 Context 와 localStorage 두 곳에 산다 | 시그니처 변경이 호출부까지 타고 올라간다 |
| 대략 | SP 2 | SP 3 |

**둘 다 FE 아키텍처 결정이다.** 이번 6개 API 만의 문제가 아니라 앞으로 생길 API 에도 그대로
적용되는 규칙이라 `fe/AGENTS.md` 가 관장하는 자리다. **BE 가 혼자 정하지 않는다** (§9-2).

`/me/entries`(응모 이력)는 **아직 FE 소비자가 없다.**

> ⚠️ `fe/src/app/routePaths.ts` 의 `me: '/me'` · `myBets: '/me/bets'` 는 **브라우저 라우트**지 API 경로가 아니다.
> 이름이 닮았지만 이 티켓과 무관하고 **바꾸면 안 된다.** 전환 통지에 이 구분을 반드시 적는다.

### e2e 경로 상수 5곳 — 이번에 함께 바꾼다

```
be/test/claim.e2e-spec.ts:49                 const MY_CLAIMS_PATH = '/api/v1/me/claims'
be/test/my-page-history.e2e-spec.ts:38-39    const GRANTS_PATH / ENTRIES_PATH
be/test/my-point-transactions.e2e-spec.ts:40 const PATH
be/test/withdrawal.e2e-spec.ts:51            const MY_WITHDRAWALS_PATH
be/test/my-profile.e2e-spec.ts:172           인라인 '/api/v1/me'
```

`/me` 가 사라지므로 **이 5개는 새 경로로 바꿔야 통과한다.** 경로만 바꾸고 **단언은 한 줄도 손대지 않는 것**이
이번 전환의 회귀 증명이다 (§7-3).

**컨트롤러 단위 테스트는 저장소에 없다.** 서비스 spec 과 e2e 만 있다. 가드 단위 테스트의 형식 기준은
`be/src/modules/auth/guards/jwt-auth.guard.spec.ts` 다.

### 문서 — 갱신 대상 2곳

- `docs/api_convention.md:52` (3.1 내 정보 표) · `:99` (`/me` 통일 규칙) · `:63~79` (⟲ 블록 안 경로 표기)
- `docs/ARCHITECTURE.md:184` — 엔드포인트 표에 `/api/v1/me` 한 줄

Swagger 는 코드에서 생성되므로 **별도 파일 갱신이 없다** — 컨트롤러 데코레이터를 고치면 따라온다.

---

## 4. 무엇을 할 것인가 — 파일별

| 파일 | 변경 내용 |
|---|---|
| `be/src/common/auth/self-only.guard.ts` **(신규)** | 공통 소유권 가드. 경로 `userId` 형식 검사(400) → 세션 대조(403). §6 이 상세 |
| `be/src/common/auth/self-only.guard.spec.ts` **(신규)** | 가드 단위 테스트. 통과·400·403·관리자 차단·개발 실수 |
| `be/src/modules/users/users.controller.ts` | `@Controller('users/:userId')` · `@UseGuards(SelfOnlyGuard)` · `@ApiParam(userId)` · `@ApiErrorEnvelope(400/403)`. **핸들러 본문·서비스 호출은 그대로** |
| `be/src/modules/claims/my-claims.controller.ts` | `@Controller('users/:userId/claims')` — 위와 동일 처리 |
| `be/src/modules/point-transactions/my-point-transactions.controller.ts` | `@Controller('users/:userId/point-transactions')` |
| `be/src/modules/point-transactions/my-withdrawals.controller.ts` | `@Controller('users/:userId/withdrawals')` |
| `be/src/modules/raffle-events/my-raffle-entries.controller.ts` | `@Controller('users/:userId/entries')` |
| 위 다섯 컨트롤러의 **클래스 주석** | 지금 *"`/me` 하위로 통일 — `/users/{id}/…` 는 접근 검증이 매번 필요"* 를 근거로 인용하고 있다. **그 근거가 뒤집혔다는 것과 대조를 어디서 하는지(가드)** 로 고쳐 쓴다. 안 고치면 코드가 자기 배치를 부정하는 주석을 달고 있게 된다 |
| 컨트롤러·파일 이름 (`MyClaimsController` 등) | **바꾸지 않는다.** 가드가 본인만 통과시키므로 "내 것 조회" 라는 의미가 여전히 맞다. 이름을 바꾸면 diff 가 파일 이동으로 번져 실제 변경이 안 보인다 |
| `be/test/user-scoped-paths.e2e-spec.ts` **(신규)** | 9개 경로 × 인가 6케이스를 **표 구동**으로 검증. §7-2 |
| `be/test/*.e2e-spec.ts` (기존 5개) | **경로 상수만** 새 경로로 교체. 단언·픽스처는 손대지 않는다 — 그대로 통과하는 것이 회귀 증명이다 (§7-3). ⚠️ 예외 하나는 §7-3 에 적었다 |
| `docs/api_convention.md` | §1 의 `/me` 통일 규칙을 `/users/{userId}` 로 고치고 **⟲ 원문 정정 블록**에 §2 의 맞교환과 확정 근거를 남긴다. §2 표의 403 사용처에 *"타인 자원 조회"* 추가. 3.1 내 정보 표(`:52`) 갱신 |
| `docs/ARCHITECTURE.md:184` | `/api/v1/me` 줄을 새 경로로 고친다 |
| `docs/result/backend/S15P21A503-409-user-id-scoped-endpoints.md` | 구현 후 구조 → 코드 → 검증 → 남은 위험 순으로 작성 |

### 응답 계약표 — 새 경로가 무엇을 돌려주는가

| 요청 | 결과 | 코드 | 판정 주체 |
|---|---|---|---|
| 토큰 없음/만료 | 401 | `UNAUTHORIZED` / `TOKEN_EXPIRED` | 전역 `JwtAuthGuard` (기존) |
| `userId` 가 `abc` · `0` · `007` · 빈 값 | **400** | `VALIDATION_FAILED` | `SelfOnlyGuard` |
| `userId` 가 **존재하는 타인** | **403** | `FORBIDDEN` | `SelfOnlyGuard` |
| `userId` 가 **존재하지 않는 정수** | **403** | `FORBIDDEN` | `SelfOnlyGuard` — 404 가 아니다. 존재 여부를 흘리지 않는다 |
| 관리자가 타인 `userId` | **403** | `FORBIDDEN` | `SelfOnlyGuard` — **역할을 보지 않는다** |
| 본인 `userId`, 남의 `withdrawalId`/`eventId` | **404** | `NOT_FOUND` | 서비스 (기존 판정 유지) |
| 본인 `userId`, 내 자원 | 200 | — | 서비스. **전환 전 `/me` 와 같은 본문** |
| 옛 경로 `/api/v1/me/*` | **404** | — | 라우터. **호환 경로를 두지 않는다** (§5) |

> **존재하지 않는 ID 에 403 을 주는 것이 404 보다 낫다.** 404 를 주면 *"이 번호의 계정은 없다"* 가
> 확인돼 연속 정수 ID 를 훑는 것만으로 가입자 수를 셀 수 있다. 완료 기준이 403 을 지정한 이유다.

---

## 5. 결정 ① — 호환 경로를 두지 않고 일괄 전환한다

티켓은 *"기존 `/me` 경로는 소비자 전환 확인 후 제거한다(**필요 시 임시 호환 경로 유지**)"* 로 여지를 뒀다.
세 안을 검토했고, **협의 결과 C안(즉시 일괄 전환)으로 확정했다.**

| | A — 배열 경로로 둘 다 유지 | B — 새 컨트롤러 + `/me` 는 deprecated 껍데기 | **채택: C — 즉시 일괄 전환** |
|---|---|---|---|
| 변경량 | `@Controller()` 5줄 + 가드 | 컨트롤러 5개 신규(Swagger 설명 약 400줄 이동) | `@Controller()` 5줄 + 가드 |
| FE 영향 | 없음 | 없음 | **머지 즉시 깨진다. FE 와 함께 나가야 한다** |
| 남는 표면 | 경로가 두 벌. 제거 티켓이 따로 필요 | 〃 | **하나. 후속 정리 작업이 없다** |
| Swagger | `/me` 문서에 경로에 없는 `userId` 칸이 뜨는 흠 | 정확 | **정확** |
| 가드 | `/me` 용 겸용 분기가 필요 | 〃 | **분기 없음. 모든 경로에 `userId` 가 있다** |

**C 를 고른 이유.** 겸용은 "잠깐" 이라고 시작해서 남는다. 두 경로가 살아 있는 동안은 Swagger 도 부정확하고
가드에도 *"userId 가 없으면 통과"* 라는 예외가 하나 붙는데, **그 예외가 곧 인가를 건너뛰는 분기**다.
일시적이라도 인가 코드에 예외 분기를 넣는 것보다 한 번에 넘기는 쪽이 낫다.

### 🔴 대가 — MR 을 만들고 **머지를 미룬다**

**BE 만 머지되면 프론트 화면 다섯 개가 404 로 죽는다.** 티켓이 *"FE 코드는 별도 담당 작업으로 분리한다"* 고
했으므로 이 저장소의 BE 브랜치만으로는 막을 수 없다.

1차 계획은 *"FE 는 상수 6줄이니 두 MR 을 붙여 내면 된다"* 로 적었는데, **그 전제가 틀렸다** (§3).
FE 는 세션 값을 둘 자리부터 정해야 하는 SP 2~3 짜리 작업이다. 그래서 진행 방식을 바꾼다.

> **BE 구현 → MR 생성까지 하고, 머지는 FE 전환이 준비될 때까지 보류한다.**

- MR 은 만든다. 리뷰는 받을 수 있고, CI 도 돈다
- **머지 버튼을 누르지 않는다.** MR 설명 첫 줄에 *"FE 전환(티켓 ???) 과 함께 머지. 단독 머지 금지"* 를 적는다
- FE 티켓은 **BE 구현이 끝난 뒤에** 만들고, 방식(가/나)도 그때 정한다 (§9-2)
- 배포 환경이 있다면 두 배포를 붙여서 낸다

**보류하는 동안 생기는 것.** 이 브랜치를 체크아웃한 상태로 `pnpm dev` + `pnpm fe:dev` 를 띄우면
마이페이지 계열 화면이 전부 404 로 깨진다. **버그가 아니라 예정된 상태다** — 결과 문서와 MR 설명에 적는다.

---

## 6. 결정 ② — 공통 권한 검사는 가드에 두고, **형식 검사까지 가드가 한다**

완료 기준이 *"**공통** 권한 검사"* 를 요구한다. 경로마다 손으로 대조하면 하나 빠뜨리는 순간 그것이
취약점이 되므로, 대조는 **한 파일**에 있어야 한다. NestJS 에서 그 자리는 가드이고
`AdminGuard` 라는 선례가 이미 있다. **`/me` 가 공짜로 주던 안전(§2)을 이 파일 하나가 대신 갚는다.**

### 왜 형식 검사(400)까지 가드가 하는가 — 실행 순서 때문이다

NestJS 의 요청 처리 순서는 **미들웨어 → 가드 → 인터셉터 → 파이프 → 핸들러**다.
**`ValidationPipe` 는 가드보다 늦게 돈다.** 그래서 `userId` 를 파라미터 DTO 로 검증하게 두면:

```
GET /api/v1/users/abc/claims        (내 userId 는 '42')

  1. JwtAuthGuard    → 토큰 OK, 통과
  2. SelfOnlyGuard   → 'abc' !== '42' → 403 ❌  (형식 오류인데 권한 오류가 나간다)
  3. ValidationPipe  → 도달 못 함. 400 을 만들 기회가 없다
```

완료 기준의 *"잘못된 ID 형식 400"* 이 **깨진다.** 파이프를 가드보다 먼저 돌리는 설정은 없다.
그래서 가드가 순서를 직접 잡는다.

```ts
// be/src/common/auth/self-only.guard.ts (예정 골자)
const USER_ID_PATTERN = /^[1-9]\d*$/;   // ClaimEventIdParamDto 와 같은 규칙

canActivate(context: ExecutionContext): boolean {
  const request = context.switchToHttp().getRequest<{
    user?: AuthenticatedUser;
    params?: Record<string, string | undefined>;
  }>();

  const pathUserId = request.params?.userId;

  // 이 가드는 `:userId` 가 있는 경로에만 붙인다. 없다는 것은 붙일 곳을 잘못 골랐다는 뜻이라
  // 조용히 통과시키지 않는다 — 통과시키면 인가 없는 경로가 생긴다.
  // `current-user.decorator.ts:27` 이 같은 판단으로 Error 를 던진다.
  if (pathUserId === undefined) throw new Error('SelfOnlyGuard 는 :userId 가 있는 경로에만 …');

  // ① 형식 먼저. 파이프는 가드보다 늦게 돌아 400 을 만들 기회가 없다.
  if (!USER_ID_PATTERN.test(pathUserId)) throw new AppException(VALIDATION_FAILED, 400, …);

  // ② 그다음 소유권. 역할을 보지 않는다 — 관리자도 남의 것은 못 본다.
  if (request.user?.userId !== pathUserId) throw new AppException(FORBIDDEN, 403, …);

  return true;
}
```

### ⚠️ 구현 중 갈린 지점 — 단건 DTO 에는 `userId` 칸을 넣어야 했다

계획은 *"`userId` 파라미터 DTO 를 만들지 않는다"* 였는데, **단건 두 경로에서는 넣어야 했다.**

`GET /users/{userId}/claims/{eventId}` 와 `.../withdrawals/{id}` 는 `@Param() params: XxxParamDto`
로 **params 객체 전체**를 받는다. 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라
(`bootstrap.ts:36`), DTO 에 없는 `userId` 가 params 에 섞이는 순간 *"허용되지 않은 속성"* 으로
**정상 요청이 400 이 된다.** 넣지 않으면 두 경로가 통째로 죽는다.

그래서 `ClaimEventIdParamDto` · `WithdrawalIdParamDto` 에 `userId` 칸을 더했다.
**규칙이 두 벌이 되는 것은 막았다** — 가드가 `USER_ID_PATTERN` 을 `export` 하고 두 DTO 가
그것을 가져다 쓴다. 정규식 정의는 여전히 한 곳이다.

목록 네 경로는 `@Query()` 만 쓰므로 영향이 없다.

### 이 설계가 지키는 것들

- **별도의 `UserIdParamDto` 를 만들지 않는다.** 규칙 정의는 가드 한 곳(`USER_ID_PATTERN`)이고,
  단건 DTO 의 칸은 화이트리스트 통과용이다. 실제 판정은 언제나 가드가 먼저 한다.
  Swagger 문서화는 `@ApiParam` 이 맡는다 — 문서용이라 검증과 무관하다.
- **`request.user` 가 없으면 여기까지 오지 않는다.** 전역 `JwtAuthGuard` 가 먼저 401 을 낸다.
  가드는 `?.` 로 방어만 하고 401 을 스스로 만들지 않는다 — 401 판정이 두 곳에 생기지 않게.
- **역할을 보지 않는다.** 완료 기준이 *"관리자도 별도 권한 정책 없이 타인 조회를 허용하지 않는다"* 다.
  `AdminGuard` 와 나란히 있지만 **조합하지 않는다.**
- **🔴 경로 `userId` 는 인가에만 쓴다. 데이터 조회는 계속 세션의 `user.userId` 로 한다.**
  서비스 시그니처가 한 줄도 안 바뀐다. 이유는 안전이다 — 서비스가 경로 값을 읽기 시작하면
  가드에 구멍이 나는 순간 그것이 **접근 거부 실패가 아니라 남의 데이터 유출**이 된다.
  지금 구조에서는 가드가 뚫려도 서비스는 여전히 내 데이터를 준다.
  **이 원칙을 결과 문서에도 적는다.** 확장 시 어떻게 여는지는 §10.

### 라우트 충돌은 없다

`users/:userId` 프리픽스 아래 `''` · `mileage-grants` 두 개가 같은 컨트롤러에 있는데,
Express 경로 매칭은 세그먼트 단위라 `/users/5/claims` 가 `users/:userId` 에 걸리지 않는다.
`GET /users` (사용자 목록)는 **만들지 않는다** (§8) — 만들 계획이 없으므로 `:userId` 가 삼킬 것도 없다.
착수 시 `pnpm dev` 로 띄워 라우트 매핑 로그를 눈으로 확인한다.

---

## 7. 검증 계획

1. **가드 단위 테스트** — `be/src/common/auth/self-only.guard.spec.ts`
   - `userId` 가 세션과 같음 → **통과**
   - `userId` 가 `'abc'` · `'0'` · `'007'` · `'-1'` · `''` → **400 `VALIDATION_FAILED`**
   - `userId` 가 세션과 다른 유효 정수 → **403 `FORBIDDEN`**
   - `userId` 가 존재하지 않을 법한 큰 정수 → **403** (DB 를 보지 않는다는 것도 함께 단언)
   - `role: 'ADMIN'` + 타인 `userId` → **403** (권한 우회 방지)
   - 형식이 틀린 **동시에** 타인인 값 → **400 이 먼저** (순서 고정)
   - `params.userId` 자체가 없음 → **`Error`** (개발 실수. 조용히 통과하지 않는다)
   - 실행: `pnpm --filter be test --runInBand self-only.guard.spec.ts`
   - 형식 기준: `be/src/modules/auth/guards/jwt-auth.guard.spec.ts`

2. **경로 인가 매트릭스 e2e** — `be/test/user-scoped-paths.e2e-spec.ts` (db-test 5443)

   9개 경로를 배열로 두고 표 구동으로 돈다. 경로마다 블록을 복사하면 54개가 되고,
   그중 하나를 빠뜨린 것이 곧 취약점이라 **목록 하나로 강제한다.**

   | 케이스 | 기대 |
   |---|---|
   | 토큰 없이 호출 | 401 |
   | 본인 `userId` | 200 |
   | 타인 `userId` (존재) | 403 `FORBIDDEN` |
   | 존재하지 않는 `userId` | 403 (404 아님) |
   | `userId = 'abc'` | 400 `VALIDATION_FAILED` |
   | 관리자 토큰 + 타인 `userId` | 403 |

   추가로 **옛 경로가 닫혔는지** 확인한다: `/api/v1/me` · `/api/v1/me/claims` → **404**.

   단건 소유권 회귀: 본인 `userId` + **남의** `eventId`/`withdrawalId` → **404 유지**.

   - 실행: `pnpm --filter be test:e2e --runInBand user-scoped-paths.e2e-spec.ts`

3. **기존 e2e 5개 — 경로 상수만 바꾸고 나머지는 그대로 통과해야 한다**

   이것이 완료 기준의 *"기존 응답·필터·페이지네이션 유지"* 를 증명하는 자리다.
   `claim` · `my-page-history` · `my-point-transactions` · `my-profile` · `withdrawal` e2e 의
   **경로 문자열만** 바꾸고 단언·픽스처·쿼리 조합을 **한 줄도 손대지 않는다.**
   손대야 통과한다면 그것은 응답이 바뀐 것이고, 그때는 원인을 찾아 되돌린다.

   > ⚠️ **예외가 하나 나왔다.** `withdrawal.e2e-spec.ts` 의 *"남의 줄은 403 이 아니라 404 다"* 는
   > `/me/withdrawals/{id}` 를 **남의 토큰으로** 불러 그 상황을 만들고 있었다. 새 경로에서는
   > 그것이 *"남의 경로로 부른 것"* 이 되어 `SelfOnlyGuard` 가 403 을 낸다 — **응답 회귀가 아니라
   > 같은 상황을 표현하는 방법이 달라진 것**이다. 보려던 불변식(*"자기 경로에서 남의 줄 번호를
   > 가리켜도 존재가 새지 않는다"*)을 새 URL 로 다시 쓰고, 짝이 되는 403 검사를 하나 더했다.
   > 응답 자체는 그대로다.
   - 실행: `pnpm --filter be test:e2e --runInBand`

4. **라우트 매핑 확인**
   - `pnpm dev` 기동 로그에서 9개 매핑이 전부 `users/:userId` 하위인지, `me` 로 시작하는 것이
     **하나도 없는지** 확인한다
   - `/api/v1/docs` 에서 9개 경로에 `userId` 파라미터와 400·403 응답이 문서화됐는지 확인

5. **MR 직전 — 정적 검사·diff 검토**
   - 루트에서 `pnpm lint`, `pnpm typecheck` 를 **각각 한 번**
   - `pnpm depcruise`: `common/auth` 에 파일이 하나 느는 것은 기존 방향(`modules` → `common`)과 같아
     **모듈 경계 변경이 아니다.** 기본 실행 대상은 아니지만 새 공용 파일이라 한 번 돌려 확인한다
   - FE 코드·번들 변경이 없으므로 `fe:build` 는 대상이 아니다
   - **저장소 전체에서 `api/v1/me` 문자열 잔존 검색** — BE 코드·테스트·`docs/` 에 남은 것이 없는지.
     `fe/` 는 남아 있는 것이 정상이다 (FE 담당 작업)
   - `git status` · staged diff 로 범위·임시 파일·비밀값·타인 변경 혼입 확인

6. **🔴 검증할 수 없는 것 — FE 연동. 결과 문서에 그대로 적는다**

   FE 전환이 이 티켓 밖이고 순서상 뒤이므로, **실제 화면으로 확인하는 검증을 이 티켓에서 할 수 없다.**

   | 못 하는 것 | 대신 무엇으로 덮는가 |
   |---|---|
   | 브라우저에서 마이페이지·내 베팅·지갑 화면이 새 경로로 도는지 | 없음. **FE 티켓의 검증 항목으로 넘긴다** |
   | FE 가 세션에서 `userId` 를 제대로 꺼내 붙이는지 | 없음. 〃 |
   | 새 경로로 붙였을 때 응답 파싱이 그대로 통과하는지 | e2e 가 **응답 본문이 안 바뀌었음**을 보장한다 (§7-3). 파서가 깨질 이유가 없다는 근거는 되지만 실물 확인은 아니다 |
   | 로그인·세션 만료 흐름이 새 경로에서도 같은지 | e2e 의 401 케이스 (§7-2). 화면 동작은 아니다 |

   **"응답이 안 바뀌었다"(BE 가 증명 가능) 와 "화면이 돈다"(증명 불가)를 결과 문서에서 섞어 쓰지 않는다.**
   완료 기준의 *"모든 대상 경로에서 본인 성공·타인 차단·권한 우회 방지 회귀 테스트"* 는 §7-1~3 으로
   채워지므로 **티켓 완료 기준 자체는 미달이 아니다.** 다만 통합 확인이 남았다는 사실은 명시한다.

---

## 8. 하지 않을 것

- **FE 코드 수정** — 티켓이 *"별도 담당 작업으로 분리"* 로 못박았다. FE 전환 전체(§3)가 FE 담당 몫이다.
  `fe/docs/api/*.md` 안의 `/me` 표기도 FE 영역이라 건드리지 않는다 (CLAUDE.md §3).
  **FE 전환 방식(§3 의 가/나)도 BE 가 정하지 않는다** — FE 담당과 맞춘다 (§9-2)
- **FE 연동 테스트** — 화면으로 확인하는 검증은 FE 티켓의 몫이다 (§7-6)
- **BE MR 머지** — MR 생성까지만 한다. 머지는 FE 전환이 준비된 뒤다 (§5)
- **호환 경로·리다이렉트·deprecated 별칭** — C안 확정. 두면 인가 코드에 예외 분기가 생긴다 (§5)
- **서비스 시그니처 변경** — `AuthenticatedUser` 를 받는 여섯 개를 `targetUserId` 로 여는 것은
  **타인 조회가 실제로 필요해질 때** 한다 (§10). 지금 열면 정책 없이 통로만 뚫는 것이다
- **서비스·DTO·쿼리·스키마 변경** — 응답 본문은 한 바이트도 안 바뀐다. 407·408 이 더한 필드
  (`mileageAmount` · `totalPool` · `winnerPool` · `rake`)를 그대로 통과시킨다
- **`GET /users` (사용자 목록)·타인 조회·관리자 열람 정책** — 요청받지 않았다.
  완료 기준이 오히려 관리자 예외를 **금지**한다
- **컨트롤러·파일 이름 변경** (`MyClaimsController` → `UserClaimsController` 등) — 가드가 본인만
  통과시키므로 의미가 여전히 맞고, 이름을 바꾸면 diff 가 파일 이동으로 번진다
- **`users.id` 를 UUID·해시로 바꾸기** — §2 의 ID 노출을 근본적으로 없애는 방법이지만
  스키마·FK·인덱서 전체를 건드리는 별개 결정이다. 노출 사실만 결과 문서에 남긴다
- **`/auth/session` 변경** — 티켓이 대상 밖으로 지정했고, `userId` 를 이미 준다
- **`POST` 계열(베팅·수령·충전·인출·응모 제출) 경로 변경** — 티켓 대상 밖
- **`GET /point-transactions/charges/{id}` 이동** — `/me` 하위가 아니다
- **속도 제한·ID 열거 방어 장치** — 403 이 존재 여부를 흘리지 않으므로 이 티켓에서 필요하지 않다.
  예상에 근거한 것은 넣지 않는다 (CLAUDE.md §2-2)
- 요청받지 않은 Jira 필드·스프린트·릴리스 지정, 브랜치 생성·커밋·push·MR

---

## 9. 착수 전 남은 항목

> **닫힌 것** — ~~`/me` 를 한시 유지할까~~ → **C안 즉시 전환으로 확정** (§5).
> ~~규칙 역전의 근거를 뭐라고 적을까~~ → **"타인·관리자 열람 확장의 기반이고 `/me` 로는 표현할 수 없다"**
> 로 확정. §2 의 맞교환 표와 함께 ⟲ 블록에 적는다.
> ~~`/me` 제거 티켓을 따로 만들까~~ → **불필요.** 이번에 같이 제거한다.

1. **착수는 막히지 않는다. 머지가 막힌다**
   BE 구현·MR 생성까지 그대로 진행한다. **머지만 FE 전환이 준비될 때까지 보류한다** (§5).
   MR 설명 첫 줄에 단독 머지 금지를 적는다.

2. **FE 전환 티켓 — BE 구현을 끝낸 뒤에 만든다**
   지금 만들지 않는다. 방식(§3 의 가/나)이 안 정해졌고, **그것을 BE 가 혼자 정하지 않기로 했다.**
   BE 구현이 끝나면 그때 FE 담당과 방식을 맞추고 티켓을 만든다.

   `jira-convention` 기준으로 **별도 Task** 여야 한다 — 제목 분할 규칙(서로 다른 두 일), 레이블이 `FE`,
   `git-convention` 의 *"이슈 1개당 MR 1개"* 와 *"담당 파트장 리뷰·승인"* 도 분리를 요구한다.
   **본인이 양쪽을 다 구현하더라도 티켓·브랜치·MR 은 따로 간다.**

   | | |
   |---|---|
   | 제목 | `[FE] 본인 조회 API 호출 경로를 사용자 ID 기반으로 전환` |
   | 레이블 · 에픽 | `FE` · [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) |
   | 우선순위 · SP | Medium · 2~3 (방식에 따라, §3) |
   | 링크 | 409 와 `relates to` — `blocks` 가 아니다. FE 는 BE 없이도 코드를 쓸 수 있다 |
   | 브랜치 | `feature/S15P21A503-???-user-id-scoped-api-calls` |

   FE 담당에게 전달할 것: ① 새 경로 9개(§3 표) ② `userId` 출처는 `GET /auth/session` 의 `userId`
   ③ **`fe/src/app/routePaths.ts` 는 화면 라우트라 무관 — 바꾸지 말 것**
   ④ **API 모듈이 `userId` 를 얻을 자리가 없다는 것과 가/나 두 방식**
   ⑤ **호환 경로 없음. BE 머지 시점에 옛 경로가 즉시 404**

3. **스토리 포인트 미지정**
   가드 1개 + 컨트롤러 5개 데코레이터 + e2e 신규 1개 + e2e 5개 경로 교체 + 문서 2개.
   응답·서비스·스키마 변경이 없어 408 보다 작고 407(2점)과 비슷하거나 조금 크다.
   착수 시 `jira-convention` 으로 산정한다.

4. ~~**착수 시 재확인**~~ — **끝났다.** `9c9bc9e` 에서 `/me` 컨트롤러 5개 · 경로 8개가 그대로였고
   `balance` 등 새 경로는 추가되지 않았다 (§3).

---

## 10. 나중에 타인·관리자 열람을 붙일 때 실제로 드는 일

§2 가 이 전환의 근거로 *"확장의 기반"* 을 들었으므로, 그 확장이 정확히 무엇을 요구하는지를 남긴다.
**이 티켓에서는 하나도 만들지 않는다** (§8). 그때 이 문단부터 읽으면 된다.

**① 인가 정책 — 가장 싸다.** `SelfOnlyGuard` 조건 하나가 `본인만` → `본인 또는 ADMIN` 이 되고,
그것이 9개 경로에 한 번에 적용된다. **경로마다 흩어놓지 않은 이유가 여기서 값을 한다.**

**② 서비스 시그니처 — 기계적이지만 파일이 여럿이다.** `AuthenticatedUser` 를 받는 여섯 개를
`targetUserId: string` 을 받도록 바꾼다. 함수 안의 `BigInt(user.userId)` 한 줄이 `BigInt(targetUserId)` 가
되고, 호출부와 spec 이 함께 움직인다. `usersService` 의 둘은 **이미 그 모양이라 변경이 없다** (§3).

> 그때 지킬 것: **컨트롤러가 `@Param('userId')` 를 직접 읽어 서비스에 넘기지 않는다.**
> 인가를 통과한 대상 ID 를 한 군데서 만들어 넘겨야 *"가드가 본 값"* 과 *"서비스가 쓴 값"* 이
> 같다는 것이 보장된다.

**③ 응답 DTO — 여기가 진짜 일이다.** `MyProfileResponseDto` 는 `address` · `email` · `phone` 을 담는다.
본인이 보는 화면이라 넣은 값이고, **같은 DTO 를 관리자 열람에 그대로 쓰면 개인정보 노출이 된다.**
GitHub 이 `/user` 와 `/users/{username}` 의 응답 모양을 다르게 두는 이유가 그것이다.
배선을 아무리 잘 깔아둬도 줄지 않는 일이라, 확장 시점에 **별도 DTO** 를 만들어야 한다.

**④ 감사 로그** — 누가 누구 것을 언제 봤는지. 지금은 남길 자리가 없다.

---

## 11. 계획 단계 결과

- 409 티켓 원문(범위·완료 기준·전환 계획)과 407·408·149·104 관계를 확인했다
- `/me` 하위 경로를 **전수 9개**로 확정했다. **`balance` 경로는 존재하지 않는다** (착수 시 재확인)
- **전환 방식은 협의로 C안(즉시 일괄 전환, 호환 경로 없음)으로 확정됐다.** 초안의 A안(겸용)에서 뒤집혔고,
  기각 논거와 남는 위험을 §5 에 남겼다
- 인가 배치(§6 가드, 형식 검사 포함)와 *"경로 `userId` 는 인가 전용"* 원칙을 근거와 함께 확정했다
- **규칙 역전의 근거를 확정했다** — "타인·관리자 열람 확장의 기반". §2 의 맞교환 표와 함께 남긴다.
  *"`/me` 가 나쁜 관행이라서"* 는 사실이 아니므로 근거로 쓰지 않는다
- 확장 시 실제로 드는 일을 §10 에 미리 적었다. **이번 티켓에서는 만들지 않는다**
- **FE 전환 규모를 잘못 적었던 것을 정정했다** — "상수 6줄" 이 아니라 세션 값을 둘 자리부터 정해야 하는
  SP 2~3 작업이다 (§3). 그 정정 때문에 §5 의 진행 방식이 *"동시 머지"* 에서 *"머지 보류"* 로 바뀌었다
- **착수를 막는 것은 없다.** 구현·MR 생성까지 진행하고 **머지만 보류한다** (§5, §9-1)
- **FE 연동 검증은 이 티켓에서 할 수 없다** (§7-6). 완료 기준 자체는 §7-1~3 으로 채워지지만,
  통합 확인이 남았다는 사실을 결과 문서에 명시한다
