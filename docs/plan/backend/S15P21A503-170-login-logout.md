# [S15P21A503-170] 로그인·로그아웃 API 구현 — 작업 계획

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-170](https://ssafy.atlassian.net/browse/S15P21A503-170) [BE] 로그인·로그아웃 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-170-login-logout` (`develop` 기준) |
| 담당 | 조은진 (BE) |
| 완료 기준 (티켓 본문) | Slice 0.1.5 · 0.1.7. 아이디와 비밀번호로 인증하고 액세스 토큰을 응답 바디로 내려준다. **리프레시 토큰은 두지 않으며 만료는 길게 잡고, 로그아웃은 클라이언트 토큰 폐기로 처리한다.** |
| 완료 기준 (댓글 개정) | 위 마지막 문장이 **철회됐다.** `users.tokenVersion` 을 두고 로그아웃이 그 값을 1 증가시킨다 — 아래 §1-2 |
| 선행 | 169(회원가입) 머지 완료 · 230(에러 계약) 완료 · 221(Swagger) 완료 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 169 가 만든 계정으로 아직 아무것도 할 수 없다

169 는 계정과 지갑 바인딩을 만들었지만 **응답에 토큰이 없다.** 의도적이었다 —
`sign-up.response.dto.ts` 주석이 *"토큰 발급은 로그인(170)이 한다"* 고 적어 두었다.
그래서 지금 저장소에는 **액세스 토큰을 발급하는 코드가 한 줄도 없고**, `JWT_SECRET` 은
`env.schema.ts` 에 선언만 돼 있고 읽는 사람이 없다.

```text
가입(169) ─── 계정 생성 ✅ ─── 토큰 ❌
                                 │
                                 └── 로그인(170)이 이 자리를 채운다
                                       │
                                       ├── 171 전역 가드 · 세션 조회   ← 검증할 토큰이 없어 못 시작
                                       ├── 127 FE 세션 복원            ← 저장할 토큰이 없다
                                       └── 0.1.8 내 정보               ← 인증이 없다
```

프론트는 **계약을 이미 확정하고 목업으로 돌고 있다.** `fe/src/features/auth/api/authApi.ts`
가 `POST /api/v1/auth/log-in` 과 `POST /api/v1/auth/log-out` 을 부르고,
`parseLogInResult` 가 `{ user, accessToken }` 을 요구한다. **이 티켓은 그 목업 자리에
실서버를 끼우는 일이다.**

### 1-2. ⚠️ 티켓 범위가 댓글로 늘어났다 — tokenVersion

[티켓 댓글(이예준, 2026-09-01)](https://ssafy.atlassian.net/browse/S15P21A503-170)이 알린 내용이다.
**요약이 아니라 결정 사항이므로 근거까지 그대로 옮긴다.**

> 이 티켓의 *"로그아웃은 클라이언트 토큰 폐기로 처리한다"* 와 Slice 0.1.7(S15P21A503-111)의
> *"로그아웃 후 보호된 API 를 호출할 수 없다"* 가 **동시에 성립하지 않는다.**
> 리프레시 토큰도 폐기 목록도 없는 스테이트리스 JWT 라, 클라이언트가 토큰을 지워도
> **따로 복사해 둔 사람은 만료(7일)까지 계속 호출할 수 있다.**
>
> 세 안(현행 유지 / `users.tokenVersion` / jti 폐기 목록) 중 **`users.tokenVersion` 채택.**
> 뒤 둘은 요청당 DB 조회 1회로 비용이 같은데, 폐기 목록이 더 사는 것은 "기기 단위 정밀도"
> 뿐이고 이 프로젝트에 다중 기기 시나리오가 없다. Redis 는 인프라에 없어 검토 대상이 아니다.

**이 티켓에 더해지는 일** — 컬럼 추가(마이그레이션 1건) · 발급 시 클레임에 `tokenVersion` 싣기 ·
로그아웃 시 1 증가. **가드의 대조는 171 소관이다**(아래 §5).

**부수 영향으로 받아들이는 것 두 가지**

| | 내용 |
|---|---|
| 무효화 범위가 계정 전체다 | 로그아웃하면 모든 기기의 토큰이 죽는다. 그래서 111 의 제목이 *"로그아웃하면 모든 기기에서 세션이 끊긴다"* 로 바뀌었고, FE 안내 문구도 그 티켓에 적혀 있다 |
| 가드가 요청마다 DB 를 한 번 읽는다 | 스테이트리스 JWT 의 "DB 를 안 봐도 됨" 이점을 포기하는 대가다. **무효화 수단을 두는 이상 어떤 방식이든 피할 수 없다** |

### 1-3. 시드 계정의 비밀번호가 아직 한 번도 검증되지 않았다

`prisma/seed.ts` 가 `hashPassword` 로 6명을 만들어 두었지만, **저장된 해시로 평문을 맞춰 보는
코드가 운영 경로에 없다.** 169 가 `password.ts` 에 `verifyPassword` 를 일부러 넣지 않았고
(*"그것을 부르는 티켓(170)이 더한다"*), 시드는 자체 점검용 로컬 구현을 따로 갖고 있다.
**이 티켓이 그 첫 호출자다.**

---

## 2. 현재 상태

### 2-1. 있는 것 — 계약과 재료가 이미 확정돼 있다

| | 무엇 | 어디 |
|---|---|---|
| **비밀번호 해시** | `hashPassword` — `scrypt$N$r$p$salt$hash` 포맷. 파라미터를 해시와 함께 저장해 강도를 올려도 기존 계정이 검증된다 | `be/src/modules/auth/password.ts` |
| **검증 로직의 원형** | `verifyPassword` 가 **시드 안에** 있다. `timingSafeEqual` 비교까지 이미 맞다 | `be/prisma/seed.ts:70` |
| **시크릿** | `JWT_SECRET` (32자 이상 · `WALLET_CHALLENGE_SECRET` 과 달라야 함이 부팅 시 강제됨). `.env.test`·`.env.example` 에도 이미 있다 | `be/src/common/config/env.schema.ts` |
| **FE 요청 계약** | `POST {AUTH}/log-in` 바디 `{ loginId, password }` · `POST {AUTH}/log-out` 바디 없음 | `fe/src/features/auth/api/authApi.ts:135` |
| **FE 응답 계약** | `parseLogInResult` → `{ user: AuthUser, accessToken: string }`. `AuthUser` 는 `userId`·`nickname`·`walletAddress`·`role` | 같은 파일 `:74` |
| **FE 실패 계약** | 목업이 로그인 실패에 `ApiError('UNAUTHORIZED', 401, '아이디 또는 비밀번호를 확인해 주세요.')` 를 던진다. **아이디 존재 여부를 드러내지 않으려고 문구를 하나로 둔 것** | `fe/.../mockAuthAdapter.ts:204` |
| **토큰 전송 방식** | FE `client.ts` 가 토큰이 있으면 **모든 요청에** `Authorization: Bearer` 를 자동으로 붙인다. 쿠키를 쓰지 않는다 | `fe/src/app/api/client.ts:60` |
| **응답 봉투** | `ResponseInterceptor` 가 전역으로 `{ success, data }` 로 감싼다. `undefined` 는 `null` 로 바꾼다 | `be/src/common/interceptors/response.interceptor.ts` |

### 2-2. 없는 것

| 없는 것 | 결과 |
|---|---|
| `verifyPassword` (운영 경로) | 로그인 판정 자체가 불가능 |
| JWT 발급·검증 수단 | be 에 JWT 라이브러리가 **하나도 없다** (`be/package.json` 확인) |
| `users.tokenVersion` | 로그아웃이 아무것도 무효화하지 못한다 |
| `POST /auth/log-in` · `/auth/log-out` | FE 가 목업 어댑터로 돌고 있다 |
| 401 을 던지는 운영 코드 | `ERROR_CODES.UNAUTHORIZED` 는 있지만 아무도 던지지 않는다 |

---

## 3. 무엇을 할 것인가

### 3-1. 엔드포인트 두 개

| | 경로 | 상태 | 인증 | 응답 |
|---|---|---|---|---|
| 로그인 | `POST /api/v1/auth/log-in` | **200** | 불필요 | `{ user, accessToken }` |
| 로그아웃 | `POST /api/v1/auth/log-out` | **200** | **필요** (Bearer) | `null` |

**둘 다 200 이고 201 이 아니다.** 168 의 `wallet-nonce` 가 같은 이유로 200 을 골랐다 —
리소스를 만들지 않는데 201 은 거짓말이다. 로그인은 토큰을 "발급"하지만 저장하는 리소스가 없다.

**204 를 쓰지 않는다.** FE `apiRequest` 가 항상 `response.json()` 을 시도하고, 본문이 없으면
`UNEXPECTED_RESPONSE` 로 던진다(`client.ts:88`). 로그아웃은 `{ success: true, data: null }` 을 내야 한다.

### 3-2. 파일 단위 작업

| 파일 | 상태 | 무엇을 |
|---|---|---|
| `be/prisma/schema.prisma` | 수정 | `User` 에 `tokenVersion Int @default(0)` |
| `be/prisma/migrations/<타임스탬프>_user_token_version/` | 신규 | `pnpm migrate` → `pnpm generate` **순서 준수** |
| `be/prisma/seed.ts` | 수정 | 로컬 `verifyPassword` 제거 → `password.ts` 의 것을 import. **자체 점검(`main` 첫 줄)은 그대로 둔다** |
| `be/src/modules/auth/password.ts` | 수정 | `verifyPassword` 추가. 파일 주석의 *"검증은 170 이 더한다"* 문장도 함께 정리 |
| `be/src/modules/auth/password.spec.ts` | 수정 | 왕복 · 틀린 비밀번호 · 깨진 포맷 · 파라미터가 다른 해시 |
| `be/src/modules/auth/access-token.ts` | **신규** | 클레임 타입 `AccessTokenClaims` 와 TTL 상수. **한 곳에서만 정의해 171 가드가 그대로 import 한다** |
| `be/src/modules/auth/dto/log-in.request.dto.ts` | 신규 | `loginId` · `password` |
| `be/src/modules/auth/dto/log-in.response.dto.ts` | 신규 | `{ user, accessToken }` |
| `be/src/modules/auth/auth.service.ts` | 수정 | `logIn` · `logOut` |
| `be/src/modules/auth/auth.controller.ts` | 수정 | 엔드포인트 2개 + Swagger |
| `be/src/modules/auth/auth.module.ts` | 수정 | `JwtModule.registerAsync` 등록 + **`exports`** (171 가드가 쓴다) |
| `be/src/modules/auth/auth.service.spec.ts` | 수정 | 성공 · 실패 · tokenVersion 증가 |
| `be/package.json` | 수정 | `@nestjs/jwt` 추가 (§3-3) |
| `docs/ARCHITECTURE.md` | 수정 | 엔드포인트 표에 2행 추가 |

### 3-3. `@nestjs/jwt` 를 쓴다 — 직접 구현하지 않는 이유

CLAUDE.md 는 *"기존 도구로 해결되면 새 의존성을 추가하지 않는다"* 이고,
`wallet-challenge.ts` 가 `node:crypto` 로 HMAC 을 직접 짠 전례도 있다. 그래도 여기서는 **라이브러리를 쓴다.**

**둘의 차이는 "포맷을 우리가 정하는가" 다.** 챌린지 논스는 우리가 발급하고 우리만 검증하는
**사설 포맷**이라 직접 짜는 것이 오히려 정확했다 — 맞출 규격이 없으니 틀릴 규격도 없다.
JWT 는 **남이 정한 규격**이고, 규격을 잘못 읽었을 때 나는 사고가 정해져 있다.

| 직접 짤 때 반드시 맞춰야 하는 것 | 틀리면 |
|---|---|
| `alg` 헤더 검증 (`none` · 대칭/비대칭 혼동 거부) | **아무 계정으로나 로그인된 토큰을 위조할 수 있다** |
| 서명 비교를 상수 시간으로 | 타이밍으로 서명을 한 바이트씩 맞춰 갈 수 있다 |
| `exp` 를 초 단위 정수로 강제, 없으면 거부 | 만료가 조용히 무시된다 |
| base64url 패딩·비표준 문자 처리 | 파싱이 갈려 171 가드와 어긋난다 |

이 넷 중 **첫 줄 하나만 빠져도 인증이 통째로 무너진다.** 논스는 최악의 경우 "가입 한 건이
잘못 통과" 지만, 액세스 토큰은 **전 API 의 신원 그 자체**다. 실수의 대가가 다르다.

부수적으로 얻는 것 — `JwtModule.registerAsync` 로 `JWT_SECRET` 주입이 Nest DI 관용구대로 붙고,
**171 가드가 같은 `JwtService` 를 주입받으면 발급·검증 구현이 한 벌로 유지된다.**

> 추가되는 것은 `@nestjs/jwt` 1개(전이 의존성 `jsonwebtoken`)다. 루트 pnpm workspace 에서
> `be` 필터로만 설치하고 **하위 lockfile 을 만들지 않는다.**

### 3-4. 로그인 판정 — 아이디 열거를 막는 한 가지

```text
1. loginId 로 유저를 찾는다 (id · passwordHash · tokenVersion · 응답 4필드)
2. 없으면 → 더미 해시로 verifyPassword 를 한 번 돌린다 (결과는 버린다)   ← 타이밍
3. 해시가 맞지 않으면 → 2번과 같은 에러
4. 통과 → tokenVersion 을 클레임에 실어 토큰 발급
```

**2번이 없으면 응답 시간이 아이디 존재 여부를 알려 준다.** 없는 아이디는 scrypt(N=16384) 를
건너뛰어 눈에 띄게 빠르다. 있는 아이디만 골라 무차별 대입할 수 있게 된다.

**3번과 실패 응답을 한 코드·한 문구로 묶는다** — `UNAUTHORIZED` 401,
*"아이디 또는 비밀번호를 확인해 주세요."* FE 목업이 이미 그 문구다.

> ⚠️ **167 의 `availability` 가 이미 아이디 존재 여부를 공개로 알려 준다.** 그래서 이 방어는
> 완전하지 않다. 그래도 로그인 엔드포인트가 그 정보를 **한 번 더** 새게 둘 이유는 없다.
> 169 결과 문서가 남긴 "아이디 열거" 항목과 같은 줄기다.

### 3-5. 새 에러 코드를 만들지 않는다

로그인 실패는 공통 `UNAUTHORIZED` 다. `codes.ts` 주석이 *"아무도 던지지 않는 코드를 미리
넣지 않는다"* 고 못 박아 두었고, `AUTH_ERROR_CODES` 5개는 전부 가입 경로용이라
로그인이 던질 것이 없다. **`ERROR_CODES` 는 이 티켓에서 한 줄도 바뀌지 않는다.**

`TOKEN_EXPIRED` 는 FE `client.ts` 의 문구 표에만 있고 BE 에는 없다. **그것을 던질 주체는
171 가드**이므로 같은 규칙에 따라 여기서 미리 넣지 않는다 (§7 열린 질문 ②).

### 3-6. 로그아웃의 인증 — 171 과 맞물리는 지점

로그아웃은 *"누가"* 를 알아야 `tokenVersion` 을 올릴 수 있으므로 **인증이 필요하다.**
그런데 전역 가드는 171 소관이다. 그래서 이 티켓은 이렇게 한다.

```text
[170]  컨트롤러가 Authorization 헤더를 직접 읽어 JwtService.verifyAsync 로 검증 → userId
[171]  전역 가드가 붙으면 헤더를 직접 읽는 코드를 지우고 가드가 채운 인증 컨텍스트를 쓴다
```

**중복이 생기지만 한 방향으로만 생긴다.** 반대로 170 이 가드까지 만들면 171 의 완료 기준
(전역 가드 · 공개 엔드포인트 예외 · 인증 컨텍스트 4필드)을 통째로 가져와 티켓 경계가 사라진다.
검증 자체는 `JwtService` 한 곳이므로 **로직이 두 벌이 되지는 않는다** — 나중에 옮겨지는 것은
"헤더에서 토큰 문자열을 꺼내는" 서너 줄이다.

> `access-token.ts` 를 별도 파일로 두는 이유가 이것이다. 클레임 이름(`sub`·`tokenVersion`)을
> 170 과 171 이 각자 문자열로 적으면 **한쪽만 바뀌어도 컴파일은 통과하고 인증만 조용히 깨진다.**

### 3-7. 토큰에 담는 것

| 클레임 | 값 | 왜 |
|---|---|---|
| `sub` | `userId` (문자열) | BigInt 라 number 로 담으면 정밀도를 잃는다 |
| `tokenVersion` | 발급 시점의 값 | 가드가 DB 값과 대조한다 (§1-2) |
| `exp` | 발급 + 7일 | 127 이 *"만료는 7일"* 로 문서화하고 localStorage 보관을 그 근거로 정했다 |

**닉네임·지갑 주소·역할은 담지 않는다.** 171 의 인증 컨텍스트가 그 넷을 요구하지만,
토큰에 박으면 **닉네임을 바꿔도 7일 동안 옛 값이 따라다닌다.** 어차피 `tokenVersion` 대조 때문에
가드가 요청마다 유저 행을 읽으므로, 같은 조회에서 최신값을 가져오는 편이 정확하고 비용도 같다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| `verifyPassword` 가 `hashPassword` 와 왕복한다 | `password.spec.ts` — 왕복 · 틀린 비밀번호 · 깨진 포맷(구분자 개수 부족) · 다른 파라미터로 만든 해시 |
| **시드 계정으로 실제 로그인된다** | `pnpm seed` 후 시드 공통 비밀번호로 `POST /auth/log-in` → 200 |
| 없는 아이디와 틀린 비밀번호가 **같은 응답**이다 | 두 요청의 `code`·`message`·상태를 비교. 응답 시간도 같은 자릿수인지 본다 |
| 토큰에 `sub`·`tokenVersion`·`exp` 가 실린다 | 응답 토큰의 페이로드를 base64url 디코드해 **관찰**(검증이 아니라 눈으로 확인) |
| 로그아웃이 `tokenVersion` 을 올린다 | 로그아웃 전후로 `users` 행을 직접 조회해 0 → 1 |
| 로그아웃이 토큰 없이는 401 이다 | `Authorization` 헤더 없이 호출 |
| 로그아웃 후 재로그인한 토큰이 증가분을 반영한다 | 새 토큰의 `tokenVersion` 이 1 |
| 응답이 FE 파서를 통과한다 | `parseLogInResult` 가 요구하는 `{ user: {4필드}, accessToken }` 모양인지 실응답으로 대조 |
| Swagger 문서가 실제와 같다 | `/api/v1/docs-json` 을 받아 두 엔드포인트 스키마 확인 |
| 모듈 경계 | `pnpm depcruise` |
| 스키마 변경 절차 | `pnpm migrate` → `pnpm generate` 순서를 지켰는지 |
| MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm test` |

> e2e 는 실 DB 가 필요하다. 169 가 같은 이유로 e2e 를 만들지 않고 실서버 검증으로 대신했다.
> 이 티켓은 `.env.test` 의 db-test 컨테이너로 **먼저 돌려 보고**, 되면 e2e 를 남긴다.
> 안 되면 169 와 같이 실서버 검증으로 대신하고 그 사실을 결과 문서에 적는다.

---

## 5. 하지 않을 것

| 안 하는 것 | 누구 몫인가 |
|---|---|
| **전역 인증 가드 · 공개 엔드포인트 예외 · 인증 컨텍스트** | **171** |
| **가드에서 `tokenVersion` 대조** | **171** — 170 은 발급과 증가까지 |
| `GET /api/v1/auth/session` | 171 |
| `GET /api/v1/me` (내 정보) | Slice 0.1.8 |
| 리프레시 토큰 · jti 폐기 목록 테이블 | 채택되지 않은 안 (§1-2) |
| 토큰 만료 감지 후 로그인 화면 이동 | FE 128 |
| `authToken.ts` 를 localStorage 로 바꾸기 | FE 127 |
| 레이트 리밋 | 저장소에 장치가 없다. 167·168·169 가 남긴 것과 같은 항목 |
| **FE 파일 수정** | 계약이 이미 맞아서 고칠 것이 없다. 한 줄도 건드리지 않는다 |
| 비밀번호 변경·재설정 | 티켓 없음 |

---

## 6. 커밋 계획 (예정)

작업 순서대로 4개로 나눈다. **커밋 전에 메시지와 `git add` 목록을 다시 제시하고 허락을 받는다.**

1. `feat: [S15P21A503-170] users.tokenVersion 컬럼 추가` — 스키마 + 마이그레이션
2. `refactor: [S15P21A503-170] 비밀번호 검증을 password.ts로 이동` — `password.ts` · `password.spec.ts` · `seed.ts`
3. `feat: [S15P21A503-170] 로그인·로그아웃 API 구현` — DTO · 서비스 · 컨트롤러 · 모듈 · 테스트 · `package.json`
4. `docs: [S15P21A503-170] 로그인·로그아웃 결과 문서 추가` — 엔드포인트 표 + 결과 문서

---

## 7. 결정된 것 (착수 전 확인 완료)

**① 만료 7일은 `access-token.ts` 의 코드 상수**

127 이 *"만료는 7일"* 로 이미 문서화했다. 환경마다 다를 값이 아니고, `.env` 를 늘리면
팀원 전원이 자기 파일을 고쳐야 한다. 운영에서 짧게 잡을 필요가 생기면 그때 env 로 뺀다.

**② `TOKEN_EXPIRED` 코드는 넣지 않는다 — 171 로 넘긴다**

FE `client.ts` 는 이미 그 코드에 *"로그인이 만료되었습니다"* 를 붙여 두었다. 하지만 그것을
던질 주체는 171 가드이고, `codes.ts` 는 *"실제로 던지는 티켓이 더한다"* 는 규칙이다.
170 의 로그아웃이 만료 토큰을 받으면 `UNAUTHORIZED` 401 로 답한다.

**③ 로그아웃에 만료·위조 토큰이 오면 401**

"이미 로그아웃된 것과 같으니 200" 이라는 관점도 있지만 택하지 않는다.
`tokenVersion` 을 올릴 대상을 특정할 수 없는데 성공이라고 답하면, *"모든 기기에서
세션이 끊겼다"* 는 111 의 약속이 지켜지지 않은 채로 화면만 로그아웃된다.

**④ 액세스 토큰은 JWT(HS256) · `@nestjs/jwt` 사용** — 근거는 §3-3.

**⑤ 스토리 포인트는 재산정하지 않는다**

댓글이 *"SP 재산정이 필요하면 조정해 주세요"* 라고 남겼으나, 현재 팀 운영에서 SP 가
의사결정에 쓰이지 않아 조정 실익이 없다고 판단했다.

---

## 8. 남은 알림 사항

**① 팀원에게 알릴 것 — `pnpm generate` 재실행**

`tokenVersion` 은 `@default(0)` 이라 기존 행은 마이그레이션이 채운다. 다만 로컬 DB 를 이미
띄워 둔 팀원은 `pnpm migrate` → `pnpm generate` 를 다시 돌려야 Prisma Client 타입이 맞는다.
**MR 설명에 적을 항목이다.**

**② 팀 공용 ERD 문서는 이 티켓이 고칠 수 없다**

저장소 안에는 ERD 파일이 없다. `schema.prisma` 상단 주석이 *"ERD v4.3"* 을 참조하고
마이그레이션 폴더명이 `20260831060349_erd_v43` 이지만, **원본 문서는 저장소 밖(팀 공용 도구)에
있다.** 이 티켓이 고치는 것은 `schema.prisma` 까지이고, 공용 ERD 에 `tokenVersion` 을 반영하는
것은 **담당자가 팀에 알려야 하는 항목**이다. MR 설명에 적는다.

**③ `seed.ts` 는 `tokenVersion` 때문에 바뀌는 것이 아니다**

`@default(0)` 이라 `user.create` 에 적지 않아도 DB 가 채운다. 시드가 바뀌는 이유는 §3-2 의
`verifyPassword` 이관 하나뿐이며, 그때 쓰이지 않게 되는 `scryptSync`·`timingSafeEqual`
import 도 함께 정리한다.
