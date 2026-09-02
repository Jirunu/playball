# [S15P21A503-171] 인증 가드와 세션 조회 API 구현 — 작업 계획

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-171](https://ssafy.atlassian.net/browse/S15P21A503-171) [BE] 인증 가드와 세션 조회 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-171-auth-guard-session` (`develop` 기준) |
| 담당 | 조은진 (BE) |
| 완료 기준 | Slice 0.1.6. 전역 가드로 인증을 기본 적용하고 공개 엔드포인트만 예외로 연다. **인증 컨텍스트에 사용자 식별자·닉네임·지갑 주소·역할이 실리고, 비로그인 접근은 이벤트 목록과 상세로만 제한된다.** |
| 선행 | 170(로그인·로그아웃) 머지 완료 · 169 · 230 · **232(requestId)** · **249(API 컨벤션 이관)** |
| 따라야 할 컨벤션 | [`docs/api_convention.md`](../../api_convention.md) — 249 가 저장소로 옮겼고 `CLAUDE.md` 문서 지도에 등재됐다 |

> **이 계획서는 `develop` 최신(`7a0504c`) 기준으로 갱신됐다.** 처음 쓴 뒤 61 커밋이 들어왔고,
> 그중 인증과 맞물리는 것이 넷이다 — 232(requestId) · 249(API 컨벤션) · 127(FE 세션 복원) ·
> 128(FE 라우트 가드). 바뀐 전제는 §2-5 에 모아 두었다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 170 이 만든 토큰을 아무도 검사하지 않는다

170 은 토큰을 **발급하고 무효화하는 것**까지 했다. 그런데 **그 토큰을 검사해서 요청을
통과시킬지 정하는 곳이 없다.** 지금 저장소의 라우트 6개 중 인증을 요구하는 것은
로그아웃 하나뿐이고, 그것도 컨트롤러가 헤더를 직접 읽는 임시 코드다.

그 결과 **170 이 만든 무효화가 아직 아무 데서도 작동하지 않는다.**

```
로그아웃한다 → users.tokenVersion 이 1 이 된다 → 옛 토큰(0)은 …아무도 안 본다
```

Slice 0.1.7 의 완료 조건 *"로그아웃 후 보호된 API 를 호출할 수 없다"* 는
**이 티켓이 붙어야 비로소 성립한다.** 170 결과 문서 §6-1 이 그렇게 적어 두었다.

### 1-2. 앞으로 만들 모든 엔드포인트가 이 결정을 기다린다

지금 인증이 필요한 엔드포인트를 만들려면 컨트롤러마다 헤더를 직접 읽어야 한다.
**그 방식이 하나라도 더 늘면 인증 로직이 흩어지고, 한 곳을 고쳐도 다른 곳이 남는다.**

전역 가드는 방향을 뒤집는다 — **기본이 "인증 필요" 이고, 공개는 명시적으로 연다.**
새 엔드포인트를 만든 사람이 인증을 깜빡해도 안전한 쪽으로 실패한다.

### 1-3. 프론트는 이미 다 만들어 놓고 기다린다 — 목업이 아니다

처음 계획을 쓸 때는 *"FE 127 이 나중에 붙는다"* 였는데, **그 사이에 머지됐다.**

| 티켓 | 상태 | 무엇이 준비돼 있나 |
|---|---|---|
| **FE 127** 세션 복원 | 머지됨 | `AuthProvider` 가 **앱 시작 시 `getSession()` 을 부른다.** 토큰은 `localStorage`(`playball:accessToken`) |
| **FE 128** 라우트 가드 | 머지됨 | 세션 상태로 관리자 라우트를 판정한다 |
| **FE 125** 로그인 화면 | 머지됨 | 아이디·비밀번호 화면이 있다 |

`authApi.getSession` 은 **401 을 오류가 아니라 "비로그인" 으로 해석한다.**

```ts
catch (cause) {
  if (cause instanceof ApiError && cause.status === 401) return null
  throw cause
}
```

그리고 `AuthProvider` 가 그 `null` 을 받으면 **저장된 토큰을 지우고** `anonymous` 로 간다.
즉 **이 티켓이 내는 401 이 프론트의 토큰 폐기 트리거다.**

> **지금 프론트는 `VITE_AUTH_ADAPTER=mock` 이 기본값이다**(`fe/.env.example`).
> 이 티켓이 머지되면 그 값을 `http` 로 바꾸는 것으로 실서버에 붙는다 —
> **FE 코드 수정이 아니라 환경변수 한 줄이다.**

---

## 2. 현재 상태

### 2-1. 있는 것 — 170 이 인계한 것들

| 무엇 | 어디 | 이 티켓에서 |
|---|---|---|
| `AuthService.verifyAccessToken` | `modules/auth/auth.service.ts` | 가드가 **그대로 부른다** |
| `AccessTokenClaims` · `parseAccessTokenClaims` | `modules/auth/access-token.ts` | 클레임 이름을 다시 적지 않는다 |
| `AuthService` 가 모듈 밖으로 export 돼 있음 | `modules/auth/auth.module.ts` | 가드가 주입받는다 |
| `users.tokenVersion` | `prisma/schema.prisma` | **가드가 클레임과 대조한다** |
| `AuthUserDto` (유저 4필드) | `modules/auth/dto/auth-user.dto.ts` | 세션 응답이 재사용한다 |
| 로그아웃의 헤더 파싱 임시 코드 | `modules/auth/auth.controller.ts` | **지운다** |

### 2-2. 현재 라우트 6개 — 전부 분류해야 한다

| 메서드 | 경로 | 지금 | 이 티켓 이후 |
|---|---|---|---|
| `GET` | `/health` | 열림 | **공개** — 모니터링이 토큰 없이 부른다 |
| `GET` | `/auth/availability` | 열림 | **공개** — 가입 전에 부른다 |
| `POST` | `/auth/wallet-nonce` | 열림 | **공개** — 가입 전에 부른다 |
| `POST` | `/auth/sign-up` | 열림 | **공개** — 계정이 없는 사람이 부른다 |
| `POST` | `/auth/log-in` | 열림 | **공개** — 토큰을 받으러 오는 요청이다 |
| `POST` | `/auth/log-out` | 컨트롤러가 헤더 직접 읽음 | **인증 필요** — 가드로 이관 |
| `GET` | `/auth/session` | **없음** | **인증 필요** — 이 티켓이 만든다 |

### 2-3. 없는 것

| 없는 것 | 결과 |
|---|---|
| 전역 가드 · `@Public()` | 인증이 컨트롤러마다 흩어진다 |
| 인증 컨텍스트 (`request.user`) | 컨트롤러가 "누가 부르는지" 를 알 수 없다 |
| `GET /auth/session` | FE 가 목업으로 돈다 |
| `TOKEN_EXPIRED` 코드 | **프론트는 이미 기다린다** — `fe/src/app/types.ts` 의 `AuthErrorCode` |
| `tokenVersion` 대조 | 170 의 무효화가 작동하지 않는다 |

### 2-4. ⚠️ "이벤트 목록과 상세" 엔드포인트가 **아직 없다**

완료 기준이 *"비로그인 접근은 이벤트 목록과 상세로만 제한된다"* 인데,
**저장소에 그 엔드포인트가 없다.** 현재 컨트롤러는 `health` 와 `auth` 둘뿐이다.

**그 엔드포인트를 만드는 티켓은 따로 있다.**

| 티켓 | 무엇 | 완료 기준에 적힌 것 |
|---|---|---|
| [S15P21A503-179](https://ssafy.atlassian.net/browse/S15P21A503-179) | 이벤트 목록 조회 API | *"**비로그인도 조회할 수 있다**"* |
| [S15P21A503-181](https://ssafy.atlassian.net/browse/S15P21A503-181) | 이벤트 상세 조회 API | Slice 1.3.1 |
| [S15P21A503-201](https://ssafy.atlassian.net/browse/S15P21A503-201) | 응모 이벤트 목록·상세 | Slice 2.1.1 · 2.2.1 |

**179 의 완료 기준이 이 티켓의 완료 기준과 짝을 이룬다.** 171 이 "기본은 잠금" 을 만들고,
179 가 자기 엔드포인트에 `@Public()` 을 붙여 "비로그인도 조회" 를 만족시킨다.

이 티켓이 할 수 있는 것은 **구조를 만드는 것**이다 — 기본을 인증 필요로 두고,
공개는 `@Public()` 로만 연다. 이벤트 API 를 만드는 티켓이 목록·상세에 `@Public()` 을 붙인다.
그때까지 "비로그인이 접근할 수 있는 것" 은 위 표의 공개 5개뿐이고, 이는 완료 기준을
**어기는 것이 아니라 아직 대상이 없는 것**이다. 결과 문서에 명시한다.

### 2-5. 처음 계획 이후 바뀐 전제 (`develop` +61 커밋)

| 무엇 | 티켓 | 이 티켓에 미치는 영향 |
|---|---|---|
| **`docs/api_convention.md` 가 저장소로 들어왔다** | 249 | `CLAUDE.md` 문서 지도에 등재됐다. **따라야 할 컨벤션이 하나 늘었다** — 아래 §2-6 |
| **모든 에러 응답에 `requestId` 가 실린다** | 232 | 가드가 던지는 401 에도 필터가 자동으로 넣는다. **추가 작업은 없고 검증 항목만 는다** |
| `ApiErrorBody` 에 `requestId` 필드 추가 | 232 | 세션·가드 401 문서에 자동 반영된다 |
| **FE 127·128·125 머지** | — | §1-3. 목업이 아니라 실제 대기 상태다 |
| **CI(GitLab)가 BE 파이프라인을 돈다** | 245·248 | `.gitlab-ci.yml` 이 `migrate deploy` → `lint` · `typecheck` · `depcruise` · `migrate diff --exit-code` · `test` 를 돌린다. **테스트 DB 마이그레이션을 CI 가 알아서 한다** — 170 때 수동으로 했던 그 작업이다 |
| 인덱서 `EventCreated` 핸들러 | 178 | 이 티켓과 겹치지 않는다 (`indexer/`) |

**e2e 작성 시 주의** — 232 가 *"supertest 가 공유 서버를 닫아 나던 ECONNRESET"* 을 고쳤다
(`b9db238`). 새 e2e 는 기존 파일들과 같은 방식(`app.getHttpServer()`)을 그대로 따른다.

### 2-6. 새 API 컨벤션이 이 티켓에 대해 정하는 것 / 정하지 않는 것

**정하는 것**

| 항목 | 컨벤션 | 이 티켓 |
|---|---|---|
| 401 의 뜻 | *"미인증 / 토큰 만료"* (§2) | **둘 다 401.** 구분은 상태가 아니라 `code` 로 한다 |
| 에러 코드 | *"던지는 쪽이 명시한다"* · *"아무도 던지지 않는 코드를 미리 넣지 않는다"* (§4) | `TOKEN_EXPIRED` 를 **이 티켓이 처음 던지므로** 지금 더한다 |
| 인증 도메인 코드의 원본 | *"`fe/.../types.ts` 의 `AUTH_ERROR_CODES` 가 원본. 백엔드가 거기에 맞춘다"* (§4) | `TOKEN_EXPIRED` 는 `fe/src/app/types.ts` 의 `AuthErrorCode` 에 이미 있다 |
| 요청 헤더 | `Authorization: Bearer {token}` (§8) | 가드가 이 헤더만 읽는다 |
| 관리자 API | `/admin` 세그먼트로 분리, *"가드도 경로 단위로 걸린다"* (§1) | **이 티켓은 인증까지이고 인가는 아니다** (§5) |

**정하지 않는 것 — 인증 엔드포인트 경로**

컨벤션이 *"내 것 조회는 `/me` 하위로 통일"* 이라고 하지만, 같은 문서가 **인증 엔드포인트는
공백이라고 명시**한다.

> *"실제로 열려 있는 `POST /auth/log-in` · `/auth/sign-up` · `/auth/log-out` ·
> `/auth/wallet-nonce` 는 위 '동사 URL 금지' 와 형태가 다르다. **원문에 인증 관련 조항이
> 아예 없어서**, 이것이 예외인지 위반인지 정할 근거가 없다."*

그래서 `GET /api/v1/auth/session` 은 **프론트가 이미 확정한 경로를 따른다**(§3-5).
`/me` 는 잔액·연락처를 주는 Slice 0.1.8 의 것이고, 세션 조회는 "내 자원" 이 아니라
"내 토큰이 아직 유효한가" 라 성격이 다르다.

---

## 3. 무엇을 할 것인가

### 3-1. ⚠️ 데코레이터는 `common/` 에 둔다 — depcruise 가 강제한다

가장 먼저 정해야 하는 것이 **파일 위치**다. `@Public()` 을 `modules/auth/` 에 두면
나중에 이벤트 모듈이 그것을 쓸 때 **모듈 경계 규칙을 어긴다.**

```js
// be/.dependency-cruiser.cjs
{ name: 'no-cross-module-import',
  from: { path: '^src/modules/([^/]+)/' },
  to:   { path: '^src/modules/(?!$1)[^/]+/' } }   // ← betting-events → auth 가 error
```

그래서 이렇게 나눈다.

| 무엇 | 어디 | 왜 |
|---|---|---|
| `@Public()` · `@CurrentUser()` · 컨텍스트 타입 | **`src/common/auth/`** | 모든 모듈이 import 한다. 의존성이 없는 순수 데코레이터라 `common/` 이 맞다 |
| `JwtAuthGuard` | **`src/modules/auth/guards/`** | `AuthService` 를 주입받는다. 전역 등록이라 **다른 모듈이 import 하지 않는다** |
| `APP_GUARD` 등록 | `src/app.module.ts` | `app.module.ts` 는 `modules/` 밖이라 규칙에 걸리지 않는다 |

`common/` 이 `modules/` 를 import 하는 역방향 의존을 만들지 않는 것이 요점이다.

### 3-2. 파일 단위 작업

| 파일 | 상태 | 무엇을 |
|---|---|---|
| `src/common/auth/authenticated-user.ts` | **신규** | 인증 컨텍스트 타입 (`userId`·`nickname`·`walletAddress`·`role`) |
| `src/common/auth/public.decorator.ts` | **신규** | `@Public()` + 메타데이터 키 |
| `src/common/auth/current-user.decorator.ts` | **신규** | `@CurrentUser()` 파라미터 데코레이터 |
| `src/modules/auth/guards/jwt-auth.guard.ts` | **신규** | 전역 가드 |
| `src/modules/auth/guards/jwt-auth.guard.spec.ts` | **신규** | 공개 통과 · 토큰 없음 · 만료 · 폐기 · 정상 |
| `src/app.module.ts` | 수정 | `APP_GUARD` 등록 |
| `src/common/errors/codes.ts` | 수정 | `TOKEN_EXPIRED` 추가 (**이 티켓이 던지는 첫 사용처**) |
| `src/modules/auth/auth.service.ts` | 수정 | `authenticate(token)` — 검증 + DB 조회 + `tokenVersion` 대조 |
| `src/modules/auth/auth.service.spec.ts` | 수정 | `authenticate` 테스트 |
| `src/modules/auth/auth.controller.ts` | 수정 | `@Public()` 4개 · `GET session` 추가 · **로그아웃 헤더 파싱 제거** |
| `src/common/health/health.controller.ts` | 수정 | `@Public()` |
| `test/auth-guard.e2e-spec.ts` | **신규** | 공개/비공개 · 로그아웃 후 차단 |
| `docs/ARCHITECTURE.md` | 수정 | 세션 엔드포인트 + 인증 기본값 |

### 3-3. 가드가 하는 일

```
1. @Public() 이 붙어 있나 → 예: 그냥 통과 (토큰을 보지도 않는다)
2. Authorization 헤더에서 Bearer 토큰을 꺼낸다 → 없으면 401 UNAUTHORIZED
3. AuthService.authenticate(token)
     ├─ verifyAccessToken   서명·만료·모양            (170 이 만든 것)
     ├─ users 조회 (id)                                ← 요청당 1회
     ├─ 없으면 401
     └─ claims.tokenVersion ≠ user.tokenVersion → 401  ← 170 의 무효화가 여기서 작동
4. request.user 에 4필드를 싣는다 → 컨트롤러가 @CurrentUser() 로 받는다
```

**DB 조회가 요청당 1회 늘어난다.** 스테이트리스 JWT 의 이점을 포기하는 대가이고,
무효화 수단을 두기로 한 시점(170 티켓 댓글)에 이미 받아들인 비용이다.
**같은 조회 하나로 `tokenVersion` 대조와 컨텍스트 4필드를 동시에 얻는다** —
그래서 토큰에 닉네임·지갑·역할을 담지 않았다(170 `access-token.ts`).

### 3-4. 인증 컨텍스트는 **토큰이 아니라 DB 에서** 만든다

완료 기준이 요구하는 넷(`userId`·`nickname`·`walletAddress`·`role`)을 매 요청 조회에서 채운다.
토큰에 박아 두면 **닉네임을 바꿔도 만료(7일)까지 옛 값이 따라다닌다.**
어차피 `tokenVersion` 때문에 행을 읽으므로 비용이 같다.

### 3-5. `GET /api/v1/auth/session`

`@CurrentUser()` 를 그대로 돌려준다. 가드가 이미 채웠으므로 **서비스 호출도 DB 조회도 없다.**

응답 DTO 는 `AuthUserDto` 를 재사용한다 — 가입·로그인 응답과 같은 넷이고
프론트도 같은 파서(`parseAuthUser`)로 읽는다.

**비로그인은 401 이다.** 프론트가 그것을 `null` 로 바꿔 "비로그인" 상태로 쓰고,
**저장된 토큰까지 지운다**(`AuthProvider`). 오류가 아니라 정상 흐름이므로
200 에 `null` 을 내려주지 않는다.

> 경로가 `/auth/session` 인 근거는 §2-6 에 있다 — API 컨벤션이 인증 엔드포인트를
> 다루지 않는다고 스스로 명시했고, 프론트가 이미 이 경로로 확정해 머지했다.

### 3-6. `TOKEN_EXPIRED` 를 추가한다 — 170 이 미뤄 둔 것

프론트 `fe/src/app/types.ts` 가 이미 기다리고 있고, 이유까지 적어 두었다.

> *"리프레시 토큰을 두지 않기로 확정되어 TOKEN_EXPIRED 도 결국 로그인 화면으로 간다.
> 그래도 코드를 남겨두는 이유는 '만료됐다'와 '애초에 권한이 없다'를 로그와 안내 문구에서
> 구분하기 위해서다."*

`codes.ts` 규칙이 *"실제로 던지는 티켓이 더한다"* 이고, **이 티켓이 그 첫 사용처다.**

170 은 실패 사유를 뭉뚱그렸는데(`wallet-challenge.ts` 와 같은 판단), **만료는 예외로 볼 수 있다** —
`exp` 는 토큰 페이로드에 평문으로 들어 있어 **토큰을 가진 사람이 이미 읽을 수 있는 값이다.**
알려 준다고 새로 새는 정보가 없다. 다만 어디까지 나눌지는 §7 열린 질문 ①.

### 3-7. 로그아웃에서 임시 코드를 걷어낸다

```ts
// 지금 (170)                              // 이 티켓 이후
@Headers('authorization') authorization?   @CurrentUser() user: AuthenticatedUser
... Bearer 접두사 확인 · 401               (가드가 이미 했다)
... verifyAccessToken                      (가드가 이미 했다)
await this.authService.logOut(claims)      await this.authService.logOut(user)
```

170 이 *"171 이 지운다"* 고 주석에 적어 둔 블록이다.

> `AuthService.logOut` 은 조건부 UPDATE 를 위해 `tokenVersion` 을 받는다. 인증 컨텍스트에
> 그 값을 실을지, 아니면 가드가 이미 대조했으니 조건을 뺄지는 §7 열린 질문 ③.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 공개 엔드포인트가 토큰 없이 열린다 | `health` · `availability` · `wallet-nonce` · `sign-up` · `log-in` 5개를 토큰 없이 호출 |
| **인증 필요 엔드포인트가 토큰 없이 401 이다** | `session` · `log-out` |
| 정상 토큰이면 통과하고 컨텍스트 4필드가 실린다 | `GET /auth/session` 응답이 `parseAuthUser` 요구와 일치 |
| **로그아웃 후 옛 토큰이 차단된다** | 로그아웃 → 같은 토큰으로 `GET /auth/session` → **401** ← 이 티켓의 핵심 |
| 다른 기기 시나리오 | 토큰 A·B 발급 → A 로 로그아웃 → **B 도 차단** (계정 전체 무효화) |
| 만료 토큰은 `TOKEN_EXPIRED` 다 | 음수 `expiresIn` 으로 서명한 토큰 |
| 위조·형식 오류는 `UNAUTHORIZED` 다 | 다른 시크릿 서명 · 문자열 쓰레기 |
| 유저가 삭제되면 401 | 토큰 발급 후 행 삭제 |
| **Swagger 문서가 계속 열린다** | `/api/v1/docs` · `/api/v1/docs-json` (가드가 막지 않는지 실제로 확인) |
| 세션 조회에 추가 DB 조회가 없다 | 가드가 채운 값을 그대로 반환하는지 코드로 확인 |
| **가드가 낸 401 에도 `requestId` 가 실린다** | 232 가 필터에 넣었으므로 자동이어야 한다. 실응답으로 확인 |
| 모듈 경계 | `pnpm depcruise` — §3-1 의 배치가 실제로 통과하는지 |
| MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm test` · `nest build` |
| CI | `.gitlab-ci.yml` 이 같은 명령을 돌린다. **테스트 DB 마이그레이션은 CI 가 한다**(`migrate deploy`) — 로컬만 §아래 절차가 필요하다 |

> 로컬 `db-test`(5443)에 스키마가 없으면 e2e 가 실패한다. 170 때와 같은 절차다.
> ```powershell
> $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
> pnpm --filter be exec prisma migrate deploy
> ```
> **이 티켓은 스키마를 바꾸지 않으므로** 170 을 받은 뒤 한 번 돌렸다면 다시 할 필요는 없다.

---

## 5. 하지 않을 것

| 안 하는 것 | 누구 몫인가 |
|---|---|
| `GET /api/v1/me` (내 정보 — 잔액·연락처 포함) | Slice 0.1.8 |
| **이벤트 목록·상세 엔드포인트** | 그것을 만드는 티켓이 `@Public()` 을 붙인다 (§2-4) |
| 역할 기반 권한(`ADMIN` 전용 가드) | 관리자 기능 티켓. 이 티켓은 **인증**까지이고 **인가**는 아니다 |
| 리프레시 토큰 · 토큰 갱신 | 두지 않기로 확정 |
| 만료 감지 후 로그인 화면 이동 | FE 128 |
| `authToken.ts` localStorage 전환 · 세션 복원 | FE 127 |
| 레이트 리밋 | 167·168·169·170 이 남긴 것과 같은 항목 |
| **FE 파일 수정** | 계약이 이미 맞다 |

---

## 6. 커밋 계획 (예정)

**커밋 전에 메시지와 `git add` 목록을 다시 제시하고 허락을 받는다.**

1. `docs: [S15P21A503-171] 인증 가드·세션 조회 작업 계획 추가`
2. `feat: [S15P21A503-171] 전역 인증 가드와 공개 엔드포인트 예외 추가`
3. `feat: [S15P21A503-171] 세션 조회 API 구현`
4. `refactor: [S15P21A503-171] 로그아웃 인증을 가드로 이관`
5. `docs: [S15P21A503-171] 엔드포인트 표 갱신 · 결과 문서 추가`

---

## 7. 결정된 것 (착수 전 확인 완료)

**① `TOKEN_EXPIRED` 의 범위 — 만료와 로그아웃 무효화까지**

세 경우가 있다.

**셋 다 HTTP 401 이다** — API 컨벤션 §2 가 *"401 = 미인증 / 토큰 만료"* 로 둘을 한 상태에
묶었다. 구분은 상태가 아니라 `code` 로 한다(컨벤션 §4: *"상태에서 역산하지 않고 던지는 쪽이
명시한다"*).

| 경우 | 제안 코드 | 근거 |
|---|---|---|
| `exp` 가 지났다 | **`TOKEN_EXPIRED`** | `exp` 는 토큰에 평문으로 들어 있어 새로 새는 정보가 없다 |
| 로그아웃으로 `tokenVersion` 이 어긋났다 | **`TOKEN_EXPIRED`** | 유저에게는 "세션이 끝났다" 로 같은 사건이다. FE 문구 *"로그인이 만료되었습니다"* 가 정확히 맞다 |
| 토큰이 없다 · 위조 · 모양이 다르다 | **`UNAUTHORIZED`** | 여기서 사유를 나누면 공격자에게 어디까지 맞았는지 알려주게 된다 |

> 어느 쪽이든 **프론트 동작은 같다** — `getSession` 이 401 을 `null` 로 바꾸고
> `AuthProvider` 가 토큰을 지운다. 코드를 나누는 실익은 **로그와 안내 문구**뿐이고,
> 그것이 `fe/src/app/types.ts` 가 `TOKEN_EXPIRED` 를 남겨 둔 이유이기도 하다.

두 번째 줄이 갈릴 수 있다. "폐기된 토큰" 과 "만료된 토큰" 을 구분하고 싶다면
`UNAUTHORIZED` 로 두는 선택도 있다 — 다만 그러면 다른 기기에서 로그아웃당한 유저가
*"로그인이 필요합니다"* 만 보게 된다.

**② 공개 엔드포인트는 토큰을 보지 않는다**

프론트 `client.ts` 는 토큰이 있으면 **모든 요청에** 자동으로 붙인다. 그래서 로그인한
사용자가 이벤트 목록을 볼 때도 토큰이 함께 온다.

**제안: 공개 엔드포인트는 토큰을 보지 않는다.** 만료된 토큰을 들고 있어도 목록이 열려야 하고,
`@Public()` 의 뜻이 "인증과 무관하다" 이기 때문이다.

> 나중에 "로그인했으면 내 베팅을 함께 표시" 같은 요구가 생기면 **선택적 인증**이 필요해진다.
> 지금 만들면 쓰는 곳이 없으므로 넣지 않는다. 필요해지는 티켓이 `@OptionalAuth()` 를 더한다.

**③ `logOut` 의 조건부 UPDATE 를 유지한다**

170 이 죽은 토큰의 반복 로그아웃을 막으려고 `where` 에 `tokenVersion` 을 넣었다.
가드가 앞에서 이미 대조하므로 **기능적으로는 중복**이 된다.

**제안: 유지한다.** 인증 컨텍스트에 `tokenVersion` 을 함께 실어 넘긴다.
무효화의 정확성이 "가드가 붙어 있는지" 에 달려 있지 않게 하려는 것이고,
비용은 같은 UPDATE 한 문장이라 0 이다. (170 결과 문서 §3-6 에 같은 취지를 적어 두었다.)

**④ "이벤트 목록과 상세" 는 결과 문서로 인계한다 — Jira 코멘트는 달지 않는다**

§2-4 의 세 티켓(179 · 181 · 201)이 **전부 같은 담당자(조은진)** 라 티켓 코멘트는
자기가 자기에게 남기는 메모가 된다. 대신 세 곳에 남긴다.

1. **결과 문서 §7 "다음 티켓에 넘기는 것"** — 170 → 171 인계에 실제로 통했던 방식이다
2. **`docs/ARCHITECTURE.md`** — 인증 기본값과 "공개로 열려면 `@Public()`" 을 한 줄로
3. **`public.decorator.ts` 파일 주석** — 쓰는 사람이 파일을 열면 바로 보인다

> 잊었을 때의 증상이 **"내 코드엔 인증 관련이 한 줄도 없는데 401 이 난다"** 라 원인을 찾기
> 번거롭다. 그래서 한 곳이 아니라 세 곳에 남긴다.
