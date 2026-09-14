# [S15P21A503-171] 인증 가드와 세션 조회 API 구현 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-171](https://ssafy.atlassian.net/browse/S15P21A503-171) [BE] 인증 가드와 세션 조회 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-171-auth-guard-session` (`develop` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-171-auth-guard-session.md`](../../plan/backend/S15P21A503-171-auth-guard-session.md) |
| 결과 | **인증이 기본값이 됐고, 로그아웃한 토큰이 실제로 차단된다.** 유닛 224 · e2e 112 · **브라우저 실연동까지 확인** |

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **가드(Guard)** | 요청이 컨트롤러에 닿기 **전에** 서서 통과시킬지 정하는 Nest 장치. 공연장 입구의 검표원이다 |
| **전역 가드** | `APP_GUARD` 로 등록해 **모든 라우트**에 자동으로 걸리는 가드. 컨트롤러마다 붙이지 않아도 된다 |
| **`@Public()`** | "이 엔드포인트는 검표하지 말라" 는 표시. **이것이 없으면 인증이 필요하다** |
| **인증 컨텍스트** | 가드가 만들어 `request.user` 에 실어 두는 사용자 정보. 컨트롤러는 `@CurrentUser()` 로 받는다 |
| **`tokenVersion`** | 170 이 `users` 에 추가한 정수. 로그아웃이 1 올리고, **이 티켓의 가드가 토큰 값과 대조해 거부한다** |

---

## 1. 왜 필요했나

170 은 토큰을 **발급하고 무효화하는 것**까지 했다. 그런데 **그 토큰을 검사하는 곳이 없었다.**

```
로그아웃한다 → users.tokenVersion 이 1 이 된다 → 옛 토큰(0)은 …아무도 안 본다
```

170 결과 문서 §6-1 이 *"무효화가 아직 아무 데서도 판정되지 않는다"* 로 남긴 항목이고,
Slice 0.1.7 의 *"로그아웃 후 보호된 API 를 호출할 수 없다"* 는 이 티켓이 붙어야 성립했다.

그리고 **프론트는 이미 다 만들어 놓고 기다리고 있었다** — FE 127(세션 복원)·128(라우트 가드)·
125(로그인 화면)가 전부 머지된 상태였고, 목업 어댑터로만 돌고 있었다.

---

## 2. 구조

### 2-1. 요청이 흐르는 경로

```
요청
 │
 ├─ JwtAuthGuard (전역)
 │    │
 │    ├─ @Public() 이 붙어 있나? ── 예 ──→ 토큰을 보지도 않고 통과
 │    │
 │    └─ 아니오
 │         ├─ Authorization: Bearer 를 꺼낸다        없으면 → 401 UNAUTHORIZED
 │         └─ AuthService.authenticate(token)
 │              ├─ verifyAccessToken   서명·만료·모양   만료 → 401 TOKEN_EXPIRED
 │              ├─ users 조회 (id)                    없음 → 401 UNAUTHORIZED
 │              ├─ claims.tokenVersion ≠ DB 값?       다름 → 401 TOKEN_EXPIRED  ★
 │              └─ request.user = { userId, nickname, walletAddress, role, tokenVersion }
 │
 └─ 컨트롤러  @CurrentUser() 로 받는다
```

★ 이 한 줄이 이 티켓의 핵심이다. **170 이 만든 무효화가 여기서 처음으로 작동한다.**

### 2-2. 파일 — 왜 두 곳에 나눴는가

```
be/src/
├── common/auth/                      ← 모든 모듈이 import 한다
│   ├── authenticated-user.ts   +       인증 컨텍스트 타입
│   ├── public.decorator.ts     +       @Public()
│   └── current-user.decorator.ts +     @CurrentUser()
│
├── modules/auth/guards/              ← AuthService 를 주입받는다. 아무도 import 하지 않는다
│   ├── jwt-auth.guard.ts       +
│   └── jwt-auth.guard.spec.ts  +
│
├── app.module.ts               M       APP_GUARD 등록
├── common/errors/codes.ts      M       TOKEN_EXPIRED
├── common/health/health.controller.ts M  @Public()
└── modules/auth/
    ├── auth.service.ts         M       authenticate() · sessionExpired()
    ├── auth.service.spec.ts    M
    └── auth.controller.ts      M       @Public() ×4 · GET session · 로그아웃 이관

be/test/
├── auth-guard.e2e-spec.ts      +       15건
├── auth-login.e2e-spec.ts      M       170 의 단언 하나가 바뀐다(§4-3)
└── app.e2e-spec.ts             M       테스트 컨트롤러에 @Public() (§4-4)

docs/ARCHITECTURE.md            M       엔드포인트 표 + 인증 기본값 + TOKEN_EXPIRED
```

**데코레이터를 `common/` 에 둔 것은 취향이 아니라 규칙이다.** `@Public()` 을 `modules/auth/` 에
두면 나중에 이벤트 모듈이 그것을 쓸 때 모듈 경계 규칙을 어긴다.

```js
// be/.dependency-cruiser.cjs
{ name: 'no-cross-module-import',
  from: { path: '^src/modules/([^/]+)/' },
  to:   { path: '^src/modules/(?!$1)[^/]+/' } }   // betting-events → auth 가 error
```

가드는 반대로 `modules/auth/` 가 맞다 — `AuthService` 를 주입받고, **전역 등록이라 다른 모듈이
import 하지 않는다.** 등록만 `app.module.ts`(모듈 밖)에서 한다. `pnpm depcruise` 로 확인했다.

### 2-3. 엔드포인트 분류

| 메서드 | 경로 | 인증 | 왜 |
|---|---|---|---|
| `GET` | `/health` | 공개 | 모니터링이 토큰 없이 부른다 |
| `GET` | `/auth/availability` | 공개 | 가입 전에 부른다 |
| `POST` | `/auth/wallet-nonce` | 공개 | 가입 전에 부른다 |
| `POST` | `/auth/sign-up` | 공개 | 계정이 없는 사람이 부른다 |
| `POST` | `/auth/log-in` | 공개 | 토큰을 받으러 오는 요청이다 |
| `POST` | `/auth/log-out` | **필요** | 170 의 임시 헤더 파싱을 지우고 가드로 이관 |
| `GET` | `/auth/session` | **필요** | **이 티켓이 새로 만든 것** |

---

## 3. 코드 — 무엇을 왜

### 3-1. 기본이 잠금이다

```ts
// app.module.ts
{ provide: APP_GUARD, useClass: JwtAuthGuard },
```

컨트롤러마다 `@UseGuards` 를 붙이는 방식과의 차이는 **깜빡했을 때 어느 쪽으로 실패하느냐** 다.
붙이는 방식이면 인증을 빠뜨린 엔드포인트가 **조용히 열린 채** 배포된다. 전역이면 401 로 막혀서
바로 드러난다. 실제로 이 성질이 이번 작업 중에 한 번 작동했다(§4-4).

### 3-2. 공개 엔드포인트에서는 토큰을 **보지도 않는다**

```ts
if (isPublic === true) return true;   // 헤더를 읽기 전에 끝낸다
```

프론트 `client.ts` 는 토큰이 있으면 **모든 요청에** 자동으로 싣는다. 여기서 검사해 버리면
**만료된 토큰을 가진 사람이 이벤트 목록조차 못 본다** — S15P21A503-179 의 완료 기준
*"비로그인도 조회할 수 있다"* 가 깨진다. 유닛·e2e 양쪽에 이 성질을 잠그는 검사를 두었다.

> "로그인했으면 내 베팅도 함께 표시" 같은 **선택적 인증**이 필요해지면 그때 별도 데코레이터를
> 만든다. 지금 만들면 쓰는 곳이 없다.

### 3-3. 컨텍스트는 토큰이 아니라 **DB** 에서 만든다

완료 기준이 요구하는 넷(`userId`·`nickname`·`walletAddress`·`role`)을 매 요청 조회로 채운다.

토큰에 박아 둘 수도 있었지만 그러면 **닉네임을 바꿔도 만료(7일)까지 옛 값이 따라다닌다.**
어차피 `tokenVersion` 대조 때문에 유저 행을 읽으므로, **같은 조회에서 최신값을 꺼내면
비용이 같으면서 항상 정확하다.** 170 이 `access-token.ts` 에 미리 적어 둔 판단이다.

대가는 명확하다 — **인증된 요청마다 DB 를 한 번 읽는다.** 스테이트리스 JWT 의 이점을 포기하는
것이고, 무효화 수단을 두기로 한 시점(170 티켓 댓글)에 이미 받아들인 비용이다.

### 3-4. `TOKEN_EXPIRED` — 만료만 사유를 나눈다

| 경우 | 코드 | 근거 |
|---|---|---|
| `exp` 가 지났다 | `TOKEN_EXPIRED` | `exp` 는 토큰에 **평문으로** 들어 있다. 토큰을 가진 사람이 이미 읽을 수 있어 알려 줘도 새는 정보가 없다 |
| 로그아웃으로 어긋났다 | `TOKEN_EXPIRED` | 유저에게는 "세션이 끝났다" 로 같은 사건이다. 프론트 문구 *"로그인이 만료되었습니다"* 가 정확히 맞다 |
| 토큰 없음 · 위조 · 모양 불일치 | `UNAUTHORIZED` | 나누면 공격자에게 어디까지 맞았는지 알려주는 셈이다 |

**HTTP 상태는 셋 다 401 이다.** API 컨벤션 §2 가 *"401 = 미인증 / 토큰 만료"* 로 묶었고,
§4 가 *"상태에서 역산하지 않고 던지는 쪽이 코드를 명시한다"* 이다.

만료 판정은 `jsonwebtoken` 의 `TokenExpiredError` 를 **클래스가 아니라 이름으로** 본다.
`jsonwebtoken` 은 `@nestjs/jwt` 의 전이 의존성이라 `be` 가 직접 import 할 대상이 아니다.

### 3-5. 로그아웃에서 170 의 임시 코드를 걷어냈다

```ts
// 170                                        // 171
@Headers('authorization') authorization?      @CurrentUser() user: AuthenticatedUser
... Bearer 접두사 확인 · 401                  (가드가 했다)
... verifyAccessToken                         (가드가 했다)
await this.authService.logOut(claims)         await this.authService.logOut({ sub, tokenVersion })
```

170 이 *"171 이 지운다"* 고 주석에 적어 둔 블록이다. **`logOut` 의 조건부 UPDATE 는 남겼다** —
가드가 앞에서 대조하므로 기능적으로는 중복이지만, 비용이 같은 UPDATE 한 문장이고
**무효화의 정확성이 "가드가 붙어 있는지" 에 달려 있지 않게** 하려는 것이다.

### 3-6. 세션 조회는 DB 를 만지지 않는다

가드가 이미 유저 행을 읽어 컨텍스트를 채웠다. 컨트롤러는 그것을 옮겨 담기만 한다 —
여기서 다시 조회하면 **같은 요청에서 DB 를 두 번 읽는다.**

`tokenVersion` 은 응답에서 뺀다. 내부 값이고 프론트가 쓸 일이 없다(e2e 가 잠근다).

---

## 4. 검증 결과

### 4-1. 자동 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test` | 12 suites · **224 passed** (171 이 더한 것 21건) |
| `pnpm --filter be test:e2e` | 7 suites · **112 passed**, 7 todo (171 이 더한 것 15건) |
| `pnpm lint` | be · shared 통과 |
| `pnpm typecheck` | be · fe · shared · contracts 통과 |
| `pnpm depcruise` | `no dependency violations (116 modules, 330 dependencies)` |
| `nest build` | 성공 |

### 4-2. ✅ 브라우저 실연동 — 170 이 못 했던 검증

170 결과 문서가 *"FE 와 실제로 붙여 보지 못했다"* 를 남은 위험으로 적었다. **이번에 했다.**

`fe/.env` 의 `VITE_AUTH_ADAPTER=http` 로 목업을 끄고 실서버에 붙였다.

| 확인 | 결과 |
|---|---|
| 로그인 화면에서 시드 계정으로 로그인 | 성공. `localStorage` 에 토큰 저장 |
| **토큰만 있는 상태로 완전히 새 페이지 로드 → `/admin/events`** | **관리자 화면이 뜬다** |
| 그때 나간 요청 | `GET /api/v1/auth/session` → **200 OK** |
| CORS 프리플라이트 | 204, `Access-Control-Allow-Headers: authorization` |

두 번째 줄이 결정적이다. **메모리 상태가 하나도 없는 새 로드**에서 관리자 라우트 가드
(FE 128)가 통과시켰다는 것은, 이 티켓의 `GET /auth/session` 으로 전역 인증이 복원됐다는 뜻이다.

### 4-3. 170 의 e2e 단언 하나가 바뀌었다

```ts
// 같은 토큰으로 두 번 로그아웃
expect(asError(second).error.code).toBe(ERROR_CODES.UNAUTHORIZED);    // 170
expect(asError(second).error.code).toBe(ERROR_CODES.TOKEN_EXPIRED);   // 171
```

가드가 `tokenVersion` 대조에서 먼저 걸러 내고, **"이미 끝난 세션" 이므로 TOKEN_EXPIRED 가 맞다.**
동작이 나빠진 것이 아니라 사유가 더 정확해졌다.

### 4-4. ⚠️ 전역 가드가 기존 e2e 를 막았다 — 그리고 그것이 의도한 동작이다

`app.e2e-spec.ts` 는 응답 계약을 보려고 **테스트에서만** `/boom` 컨트롤러를 붙인다.
`@Public()` 이 없어 전부 401 이 됐고 **14건이 깨졌다.** `@Public()` 을 붙여 해결했다.

이것이 §3-1 의 성질이 실제로 작동한 사례다 — **인증을 안 붙인 곳이 조용히 열리는 대신
막혀서 즉시 드러났다.** 반대 방향이었다면 아무도 모른 채 지나갔을 것이다.

### 4-5. Swagger

`/api/v1/docs` 는 `SwaggerModule` 이 붙인 Express 미들웨어라 Nest 라우트가 아니고,
**가드를 거치지 않는다.** e2e 에 "401 로 막히지 않는다" 를 고정해 두었다.

---

## 5. 완료 기준 점검

| 완료 기준 | 확인 |
|---|---|
| **전역 가드로 인증을 기본 적용한다** | ✅ `APP_GUARD` 등록. e2e 가 실제 등록 여부를 본다 |
| **공개 엔드포인트만 예외로 연다** | ✅ `@Public()` 5개. 나머지는 자동으로 잠긴다 |
| **인증 컨텍스트에 식별자·닉네임·지갑 주소·역할이 실린다** | ✅ 넷 다. `GET /auth/session` 응답으로 확인 |
| 비로그인 접근은 이벤트 목록과 상세로만 제한된다 | ⚠️ **아래 §6-1** — 그 엔드포인트가 아직 없다 |

**부수적으로 170 의 미완 항목이 닫혔다** — Slice 0.1.7 의 *"로그아웃 후 보호된 API 를
호출할 수 없다"* 가 이제 성립한다(e2e 3건이 잠근다).

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. "이벤트 목록과 상세" 엔드포인트가 아직 없다

완료 기준의 그 문장은 **대상이 존재하지 않아** 지금 검증할 수 없다. 현재 컨트롤러는
`health` 와 `auth` 둘뿐이다.

이 티켓은 **구조를 만드는 것**까지 했다 — 기본이 잠금이고 `@Public()` 으로만 연다.
아래 세 티켓이 자기 엔드포인트에 그것을 붙이면 완료 기준이 만족된다.

| 티켓 | 무엇 | 완료 기준에 적힌 것 |
|---|---|---|
| [S15P21A503-179](https://ssafy.atlassian.net/browse/S15P21A503-179) | 이벤트 목록 조회 API | *"**비로그인도 조회할 수 있다**"* |
| [S15P21A503-181](https://ssafy.atlassian.net/browse/S15P21A503-181) | 이벤트 상세 조회 API | Slice 1.3.1 |
| [S15P21A503-201](https://ssafy.atlassian.net/browse/S15P21A503-201) | 응모 이벤트 목록·상세 | Slice 2.1.1 · 2.2.1 |

**잊었을 때의 증상이 찾기 어렵다** — *"내 코드엔 인증 관련이 한 줄도 없는데 401 이 난다."*
그래서 세 곳에 남겼다: 이 문서 · `docs/ARCHITECTURE.md` · `public.decorator.ts` 파일 주석.

### 6-2. ⚠️ 프론트 `/login` 화면이 복원된 세션을 반영하지 않는다 — **FE 이슈**

실연동 중에 발견했다. **로그인한 뒤 `/login` 에 머문 채 새로고침하면 로그인 폼이 다시 보인다.**

**세션은 살아 있다.** 같은 상태에서 `/admin/events` 로 가면 관리자 화면이 뜨고(§4-2),
`GET /auth/session` 도 200 을 준다. 즉 전역 인증 상태는 복원되는데 **그 화면만** 못 읽는다.

원인은 `fe/src/features/auth/components/LoginPage.tsx:19` 다.

```ts
const [authenticatedUser, setAuthenticatedUser] = useState<AuthUser | null>(null)
```

성공 화면을 **로컬 컴포넌트 상태**로 그린다. 새로고침하면 이 값이 초기화되고,
`useAuth()` 에서는 `logIn` 만 꺼내 쓰므로 전역 `status` 를 보지 않는다. 이미 인증된 사용자를
다른 곳으로 보내는 처리도 없다.

**백엔드 문제가 아니고 이 티켓 범위도 아니다.** 별도 FE 티켓이 필요하다.

### 6-3. 인증까지이고 인가는 아니다

컨텍스트에 `role` 을 싣기만 하고 **판정하지 않는다.** `ADMIN` 전용 가드는 관리자 기능 티켓의
몫이다. API 컨벤션 §1 이 *"관리자 API 는 `/admin` 세그먼트로 분리, 가드도 경로 단위로 걸린다"*
고 방향을 정해 두었다.

### 6-4. 요청당 DB 조회가 하나 늘었다

§3-3 의 대가다. 무효화 수단을 두는 이상 어떤 방식이든(폐기 목록 테이블도) 피할 수 없다.
지금은 인증 엔드포인트가 둘뿐이라 체감이 없지만, **목록 API 가 붙으면 부하를 다시 볼 항목이다.**

### 6-5. 레이트 리밋이 없다

167·168·169·170 이 남긴 것과 같은 항목. 운영 전환 시 함께 볼 항목이다.

### 6-6. 환경에서 관찰된 것

- **Node 24.18.0** 으로 돌렸다. `engines` 는 `>=22 <23` 이고 `.nvmrc` 도 22 다.
  검사는 전부 통과했지만 **CI 와 다른 런타임에서 돌린 결과**라는 점은 남는다.
- 로컬 `db-test`(5443)에 스키마가 필요하다. **CI 는 `.gitlab-ci.yml` 이 `migrate deploy` 로
  알아서 한다** — 로컬만 한 번 넣으면 된다.

---

## 7. 다음 티켓에 넘기는 것

| 넘기는 것 | 받는 곳 |
|---|---|
| **엔드포인트에 `@Public()` 붙이기** — 안 붙이면 401 로 막힌다 | **179 · 181 · 201** |
| `/login` 이 복원된 세션을 반영하도록 (§6-2) | **FE — 별도 티켓 필요** |
| `ADMIN` 전용 인가 가드 | 관리자 기능 티켓 |
| `GET /api/v1/me` (잔액·연락처 포함) | Slice 0.1.8 |
| `fe/.env` 의 `VITE_AUTH_ADAPTER=http` 전환 | FE — **이 티켓이 머지되면 환경변수 한 줄이다** |
