# [S15P21A503-170] 로그인·로그아웃 API 구현 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-170](https://ssafy.atlassian.net/browse/S15P21A503-170) [BE] 로그인·로그아웃 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-170-login-logout` (`develop` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-170-login-logout.md`](../../plan/backend/S15P21A503-170-login-logout.md) |
| 결과 | **아이디·비밀번호로 로그인해 7일짜리 JWT 를 받고, 로그아웃하면 그 토큰이 무효가 된다.** 유닛 167 · e2e 73 · 실서버 왕복 통과 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **액세스 토큰** | 로그인 성공 시 서버가 발급하는 문자열. 이후 요청에 `Authorization: Bearer <토큰>` 으로 실어 보낸다. 이것이 신원 증명이다 |
| **JWT** | 그 토큰의 형식. `헤더.페이로드.서명` 세 조각이며 **페이로드는 누구나 읽을 수 있다**(암호화가 아니다). 위조를 막는 것은 서명이다 |
| **클레임** | 페이로드에 담긴 값들. 여기서는 `sub`(유저 ID) · `tokenVersion` · `exp`(만료) |
| **스테이트리스** | 서버가 발급 기록을 남기지 않는다는 뜻. 그래서 **이미 발급한 토큰을 회수할 수단이 없다** — 이 티켓의 절반이 그 문제를 다룬다 |
| **`tokenVersion`** | 이번에 `users` 에 추가한 정수 컬럼. 로그아웃이 1 올리고, 토큰 안의 값과 달라지면 그 토큰은 죽은 것으로 본다 |
| **가드(Guard)** | 컨트롤러보다 먼저 실행돼 요청을 통과시킬지 정하는 Nest 장치. **이 티켓에는 없다** — S15P21A503-171 이 만든다 |

---

## 1. 왜 필요했나 — 한 문단

169 가 계정을 만들 수 있게 했지만 **그 계정으로 로그인할 방법이 없었다.** 저장소에 토큰을
발급하는 코드가 한 줄도 없었고, `JWT_SECRET` 은 선언만 돼 있고 읽는 사람이 없었다.
프론트는 `POST /auth/log-in` 을 목업으로 부르며 기다리고 있었다.

여기에 티켓 댓글이 문제를 하나 더 얹었다. 원래 완료 기준의 *"로그아웃은 클라이언트 토큰
폐기로 처리한다"* 와 Slice 0.1.7 의 *"로그아웃 후 보호된 API 를 호출할 수 없다"* 가
**동시에 성립하지 않는다.** 그 해결책이 `tokenVersion` 이다.

---

## 2. 구조 — 무엇이 어디에 생겼는가

### 2-1. 요청이 흐르는 경로

```
[로그인]
  FE  POST /api/v1/auth/log-in { loginId, password }
       │
       ├─ ValidationPipe        비어 있으면 400 VALIDATION_FAILED
       ├─ AuthController.logIn
       └─ AuthService.logIn
            ├─ users 조회 (loginId)
            ├─ verifyPassword(평문, 저장 해시)      ← password.ts
            │    유저가 없으면 더미 해시로 한 번 돌린다 (시간을 맞추려고)
            └─ JwtService.sign({ sub, tokenVersion })
       ↓
  { success: true, data: { user: {4필드}, accessToken } }

[로그아웃]
  FE  POST /api/v1/auth/log-out   Authorization: Bearer <토큰>
       │
       ├─ AuthController.logOut   헤더에서 토큰을 꺼낸다  ← 171 이 가드로 옮긴다
       ├─ AuthService.verifyAccessToken   서명·만료·모양
       └─ AuthService.logOut(claims)
            └─ UPDATE users SET tokenVersion = tokenVersion + 1
               WHERE id = :sub AND tokenVersion = :클레임값      ← 죽은 토큰이면 0행 → 401
       ↓
  { success: true, data: null }
```

### 2-2. 파일

```
be/
├── prisma/
│   ├── schema.prisma                         M  users.tokenVersion 추가
│   ├── migrations/20260901072209_user_token_version/
│   │   └── migration.sql                     +  ALTER TABLE 한 줄
│   └── seed.ts                               M  로컬 verifyPassword 제거 → password.ts 공유
├── src/
│   ├── main.ts                               M  Swagger 에 Bearer 스키마 등록
│   ├── common/swagger/envelope.ts            M  ApiEmptyEnvelope 추가
│   └── modules/auth/
│       ├── access-token.ts                   +  클레임 타입 · TTL · 파서
│       ├── password.ts                       M  verifyPassword 추가
│       ├── password.spec.ts                  M  재현 구현 제거 → 진짜 함수 검사
│       ├── auth.module.ts                    M  JwtModule 등록 · AuthService export
│       ├── auth.service.ts                   M  logIn · logOut · verifyAccessToken
│       ├── auth.service.spec.ts              M  로그인·로그아웃 테스트 22건
│       ├── auth.controller.ts                M  엔드포인트 2개
│       └── dto/
│           ├── auth-user.dto.ts              +  유저 4필드 (가입·로그인 공용)
│           ├── sign-up.response.dto.ts       M  위 클래스를 상속하도록
│           ├── log-in.request.dto.ts         +
│           └── log-in.response.dto.ts        +
└── test/auth-login.e2e-spec.ts               +  실 DB 로 왕복 7건

docs/ARCHITECTURE.md                          M  엔드포인트 표 2행 + 인증 방식 한 문단
```

### 2-3. 엔드포인트

| | 경로 | 상태 | 인증 | 응답 |
|---|---|---|---|---|
| 로그인 | `POST /api/v1/auth/log-in` | 200 | 불필요 | `{ user, accessToken }` |
| 로그아웃 | `POST /api/v1/auth/log-out` | 200 | **Bearer** | `null` |

**둘 다 201 이 아니다.** 저장되는 리소스가 생기지 않는다 — 168 의 `wallet-nonce` 와 같은 판단이다.

**로그아웃에 204 를 쓰지 않았다.** 프론트 `apiRequest` 가 모든 응답에 `response.json()` 을
시도하고 본문이 없으면 `UNEXPECTED_RESPONSE` 로 던진다(`fe/src/app/api/client.ts:88`).
그래서 빈 응답도 200 에 봉투를 실어 보낸다.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `users.tokenVersion` — 무효화 수단

```sql
ALTER TABLE "users" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
```

스테이트리스 JWT 는 **서버가 이미 발급한 토큰을 회수할 방법이 없다.** 프론트가
`localStorage` 에서 지워도, 토큰을 복사해 둔 사람은 만료(7일)까지 계속 호출할 수 있다.

그래서 "이 계정의 토큰은 몇 세대까지 유효한가" 를 DB 에 둔다.

```
로그인   토큰에 tokenVersion=0 을 새겨 발급
로그아웃 DB 를 0 → 1 로 올린다
이후     옛 토큰(0) ≠ DB(1) → 죽은 토큰      ← 이 대조는 171 의 가드가 한다
```

`@default(0)` 이라 기존 행은 마이그레이션이 채웠다 — 백필 스크립트가 필요 없었다.

> **채택하지 않은 안** — jti 폐기 목록 테이블. 요청당 DB 조회 1회로 비용이 같은데
> 더 사는 것이 "기기 단위 정밀도" 뿐이라 더 싼 쪽을 골랐다(티켓 댓글의 결정).

**대가**: 인증된 요청마다 유저 행을 한 번 읽게 된다. 스테이트리스 JWT 의 "DB 를 안 봐도 됨"
이점을 포기하는 것이고, **무효화 수단을 두는 이상 어떤 방식이든 피할 수 없다.**

### 3-2. `password.ts` — `verifyPassword` 가 여기로 왔다

169 가 해시만 만들어 두고 검증은 *"그것을 부르는 티켓(170)이 더한다"* 고 남겼다. 그 자리를 채웠다.

**파라미터를 코드 상수가 아니라 저장 문자열에서 읽는다.**

```ts
const [scheme, n, r, p, salt, hash, extra] = stored.split('$');
// ...
actual = scryptSync(plain, Buffer.from(salt, 'base64'), expected.length,
                    { N: Number(n), r: Number(r), p: Number(p) });
```

그것이 169 가 파라미터를 해시와 함께 저장한 이유다 — **나중에 `N` 을 올려도 그 전에 가입한
사람이 로그인할 수 있어야 한다.** 상수를 쓰면 값을 바꾸는 순간 기존 유저가 전부 막힌다.
테스트가 이 성질을 잠근다 (*"저장 문자열의 파라미터로 계산한다 — 상수를 쓰지 않는다"*).

비교는 `timingSafeEqual` 이다. `===` 는 다른 바이트를 만나면 즉시 멈춰서, 그 시간 차이로
해시를 앞에서부터 한 바이트씩 맞춰 갈 수 있다.

**깨진 저장 문자열은 던지지 않고 `false` 다.** 인증 경로에서 예외는 500 이 되어
"이 계정은 뭔가 다르다" 를 알려 주는 신호가 된다. 대가는 아래 §6 에 적었다.

### 3-3. `seed.ts` — 복사본을 지웠다

시드가 자체 점검용으로 갖고 있던 `verifyPassword` 를 지우고 `password.ts` 것을 쓴다.
쓰이지 않게 된 `scryptSync`·`timingSafeEqual` import 도 함께 정리했다.

흉내로 점검하면 **"시드는 통과했는데 로그인은 안 된다"** 가 나올 수 있다. 서버가 실제로
쓰는 함수로 점검해야 그 상황이 생기지 않는다. `password.spec.ts` 에 있던 `verifyLikeSeed`
재현 구현도 같은 이유로 지우고 진짜 함수를 직접 부르게 했다.

### 3-4. `access-token.ts` — 이름을 한 곳에 못 박는다

JWT 페이로드는 결국 그냥 JSON 이다. 발급하는 쪽(170)과 읽는 쪽(171)이 키 이름을 각자
문자열로 적으면 **한쪽 오타가 컴파일을 통과한다.**

```ts
jwt.sign({ sub, tokenVersion })              // 발급
if (claims.tokenVer !== user.tokenVersion)   // 검증 — 오타. 타입 에러가 안 난다
```

`undefined !== 0` 이라 **모든 요청이 401 로 거부되고**, 반대로 틀리면 **죽은 토큰이 전부
통과한다.** 양쪽 테스트는 각자 통과하고 실제 요청에서만 깨진다. 그래서 타입·TTL·파서를
한 파일에 두고 171 이 그대로 import 하게 했다.

`parseAccessTokenClaims` 가 모양까지 본다. 서명이 맞다는 것은 "우리가 발급했다" 까지만
알려 주고, **클레임 구성이 바뀐 뒤에도 옛 토큰은 7일간 살아 있기** 때문이다.

담는 것은 `sub`(문자열 — BIGINT 라 number 로는 정밀도를 잃는다) · `tokenVersion` · `exp` 셋이다.
**닉네임·지갑 주소·역할은 담지 않는다** — 토큰에 박으면 닉네임을 바꿔도 7일간 옛 값이
따라다닌다. 어차피 가드가 `tokenVersion` 때문에 유저 행을 읽으므로 거기서 최신값을 쓴다.

### 3-5. `auth.service.ts` — 로그인 실패를 한 가지로 만든다

```ts
if (user === null) {
  verifyPassword(request.password, DUMMY_PASSWORD_HASH);   // 결과를 버린다. 시간만 쓴다
  throw this.invalidCredentials();
}
if (!verifyPassword(request.password, user.passwordHash)) {
  throw this.invalidCredentials();                          // 완전히 같은 예외
}
```

비밀번호 검증은 일부러 느리다(scrypt N=16384). 유저를 못 찾았다고 그냥 던지면 응답이
눈에 띄게 빨라지고, **에러 문구가 같아도 응답 시간이 "이 아이디는 존재한다" 를 알려 준다.**
실측값은 §4-3 에 있다.

더미 해시의 평문은 `randomBytes(32)` 다. 상수 문자열이면 그 값으로 로그인을 시도했을 때만
결과가 달라지는 이상한 경로가 생긴다. 모듈 로드 시 한 번만 계산한다 — 요청마다 만들면
그 비용이 다시 시간 차이가 된다.

**새 에러 코드를 만들지 않았다.** 로그인 실패는 공통 `UNAUTHORIZED` 401 이고, 프론트 목업이
이미 그 코드·그 문구(*"아이디 또는 비밀번호를 확인해 주세요."*)다. `codes.ts` 는 한 줄도 안 바뀌었다.

### 3-6. 로그아웃의 인증 — 171 과 맞물리는 자리

로그아웃은 *"누구의"* `tokenVersion` 을 올릴지 알아야 한다. **요청 바디로 받으면 아무나
남의 계정을 로그아웃시킬 수 있으므로** 토큰에서 꺼낸다.

원래 이 일은 전역 가드가 하지만 그것은 171 소관이다. 그래서 **로그아웃 컨트롤러만** 헤더를
직접 본다.

```ts
// ↓ 171 이 전역 가드를 붙이면 이 블록이 사라진다
if (authorization === undefined || !authorization.startsWith(BEARER_PREFIX)) { ... 401 }
const claims = await this.authService.verifyAccessToken(authorization.slice(7));
// ↑ 여기까지
await this.authService.logOut(claims.sub);
```

**토큰 검증 자체는 `AuthService.verifyAccessToken` 한 곳이라 두 벌이 아니다.** 171 은 같은
함수를 가드에서 부르면 되고(그래서 `auth.module.ts` 가 `AuthService` 를 export 한다),
옮겨지는 것은 위 블록뿐이다.

`verifyAccessToken` 은 **`tokenVersion` 을 DB 와 대조하지 않는다.** 그것이 171 의 몫이고,
로그아웃은 대조 없이도 안전하다 — 죽은 토큰으로 하는 로그아웃은 자기를 한 번 더
무효화할 뿐이다.

`UPDATE` 는 `{ increment: 1 }` 이다. 읽어서 더하면 두 요청이 겹칠 때 나중 것이 앞의 증가를
덮어쓴다. 테스트가 "조회를 하지 않는지" 로 이 성질을 잠근다.

#### 죽은 토큰으로는 로그아웃되지 않는다 — 리뷰에서 잡힌 것

```ts
where: { id: BigInt(claims.sub), tokenVersion: claims.tokenVersion }
```

`where` 에 `tokenVersion` 을 함께 실어 **토큰의 값이 DB 의 현재 값과 같을 때만** 올린다.
맞는 행이 없으면 `P2025` 가 나고 401 이 된다.

처음에는 조건 없이 올렸다. *"무효한 토큰이 더 무효해질 뿐"* 이라고 봤는데, **그 사이에 유저가
재로그인하는 경우를 놓쳤다.**

```
1. 유저 로그인 → 토큰 v0. 유출됨
2. 유저 로그아웃 → DB v1. 유출된 v0 은 죽음
3. 유저 재로그인 → 토큰 v1.  DB 는 여전히 1
4. 공격자가 죽은 v0 으로 로그아웃 → 200, DB v2 → 유저의 v1 이 죽는다   ← 강제 로그아웃
5. 만료(7일)까지 4를 반복할 수 있다
```

**무효화 수단을 죽은 토큰이 발동시킬 수 있으면 안 된다.** 실제로 재현했고(§4-4),
조건을 넣은 뒤 두 번째 호출부터 401 이 된다.

조건을 `where` 에 실어 한 문장으로 처리하므로 **추가 조회가 없고**, 읽고-쓰기 사이에
끼어들 틈도 없다. 171 의 가드가 붙으면 죽은 토큰은 여기 도달하기 전에 걸리지만,
그래도 이 조건을 두는 것은 **무효화의 정확성이 가드가 있는지에 달려 있지 않게** 하기 위해서다.

### 3-7. `AuthUserDto` — 가입과 로그인이 같은 넷을 돌려준다

프론트는 가입 응답과 로그인 응답을 **같은 파서(`parseAuthUser`)로** 읽는다. DTO 를 두 벌로
두면 한쪽만 고쳐졌을 때 그 화면을 열어 봐야 알 수 있다. 그래서 넷을 `AuthUserDto` 로 뽑고
`SignUpResponseDto` 가 그것을 상속하게 했다.

> **169 의 파일을 건드린 유일한 곳이다.** 상속으로 Swagger 속성이 빠질 위험이 있어
> 실제 문서를 받아 확인했다 — 네 필드가 그대로 나온다(§4-5).

### 3-8. `ApiEmptyEnvelope` · Bearer 스키마 등록

로그아웃이 **본문 없는 첫 성공 응답**이라 `{ success: true, data: null }` 을 문서화할 방법이
없었다. `envelope.ts` 에 데코레이터를 하나 더했다.

`main.ts` 의 `DocumentBuilder` 에 `.addBearerAuth(...)` 를 등록했다. 로그아웃이 **인증을
요구하는 첫 엔드포인트**라, 이게 없으면 `@ApiBearerAuth()` 가 존재하지 않는 스키마를
가리키고 문서 화면에서 토큰을 넣어 볼 수 없다.

### 3-9. ⚠️ `@nestjs/jwt` 는 **11.x** 다 — 12 를 쓰면 안 된다

처음에 최신(`12.0.1`)이 깔렸는데 Jest 가 통째로 터졌다.

```
SyntaxError: Cannot use import statement outside a module
  node_modules/@nestjs/jwt/dist/index.js:1  import jsonwebtoken from 'jsonwebtoken';
```

`@nestjs/jwt@12` 는 `"type": "module"` 인 **ESM 전용 패키지**이고 CJS 진입점이 없다.
이 저장소는 CJS 빌드(ts-jest · `nest build`)이고 NestJS 도 11 이다 —
12 의 peerDependency 는 `@nestjs/common ^12` 를 겨냥한다.

**`^11.0.0` 으로 고정했다.** NestJS 를 12 로 올릴 때 함께 볼 항목이다.

---

## 4. 검증 결과

### 4-1. 자동 검사 — 전부 통과

| 명령 | 결과 |
|---|---|
| `pnpm --filter @app/shared test` | 4 suites · **50 passed** |
| `pnpm --filter be test` | 9 suites · **167 passed** (170 이 더한 것 37건) |
| `pnpm --filter be test:e2e` | 5 suites · **74 passed**, 8 todo (170 이 더한 것 8건) |
| `pnpm lint` | be · shared 통과 |
| `pnpm typecheck` | be · fe · shared · contracts 통과 |
| `pnpm depcruise` | `no dependency violations (99 modules, 281 dependencies)` |

> `pnpm` 이 이 셸의 PATH 에 없어 `corepack pnpm ...` 으로 실행했다(같은 pnpm 10.34.5).
> 루트 스크립트 `pnpm lint` 는 내부에서 다시 `pnpm` 을 부르므로 실패한다 — 대신
> `corepack pnpm --filter be --filter @app/shared lint` 로 같은 것을 돌렸다.

### 4-2. 실서버 — 로그인

```
POST /api/v1/auth/log-in  { "loginId": "admin", "password": "..." }
→ 200
{"success":true,"data":{"user":{"userId":"1","nickname":"관리자",
  "walletAddress":"0xf39f…2266","role":"ADMIN"},"accessToken":"eyJ…"}}
```

토큰 페이로드를 디코드한 결과다.

```json
{"sub":"1","tokenVersion":0,"iat":1788247950,"exp":1788852750}
```

`exp − iat = 604800` — **정확히 7일**이다.

### 4-3. 실서버 — 아이디 열거 방어

각 7회 호출 중 첫 회(워밍업)를 버린 6회다.

| 경우 | 응답 | 소요(ms) | 중앙값 |
|---|---|---|---|
| 없는 아이디 | 401 | 77, 81, 83, 103, 103, 105 | **83** |
| 틀린 비밀번호 | 401 | 71, 77, 79, 79, 84, 88 | **79** |
| 정상 로그인 | 200 | 82, 91, 99, 116, 118, 154 | 99 |

**83ms 대 79ms — 구분할 수 없다.** 더미 해시가 의도대로 동작한다. 두 실패 응답의 본문도
바이트 단위로 같다.

```json
{"success":false,"error":{"code":"UNAUTHORIZED","message":"아이디 또는 비밀번호를 확인해 주세요."}}
```

### 4-4. 실서버 — 로그아웃

| 시도 | 결과 |
|---|---|
| 토큰 없음 | 401 `UNAUTHORIZED` / *로그인이 필요합니다.* |
| 위조 토큰(끝에 한 글자 추가) | 401 |
| `Bearer` 형식이 아님 | 401 |
| 정상 | 200 `{"success":true,"data":null}` |
| **같은 토큰으로 2회째** | **401** — 고치기 전에는 200 이었다(§3-6) |
| **같은 토큰으로 3회째** | **401** |

같은 토큰으로 세 번 호출한 뒤 DB 를 봤다. **`user04` 는 1 만 올랐다.**

```
 id |   loginId   | tokenVersion
  4 | user03      |            1
  5 | user04      |            1     ← 3회 호출, 1회만 반영
```

> 고치기 전에는 `user02` 가 같은 시나리오에서 **4 까지 올라갔다.** 그 값이 지금 로컬 DB 에
> 남아 있는 것은 재현 흔적이며, `pnpm seed` 로 초기화된다.

DB 를 직접 봤다. **`user01` 만 0 → 1 이고 나머지는 그대로다.**

```
 id |   loginId   | tokenVersion
  1 | admin       |            0
  2 | user01      |            1     ← 로그아웃한 계정
  3 | user02      |            0
```

재로그인한 토큰의 클레임이 증가분을 반영한다.

```json
{"sub":"2","tokenVersion":1,"iat":1788248018,"exp":1788852818}
```

### 4-5. Swagger 문서 (`/api/v1/docs-json`)

| 확인 | 결과 |
|---|---|
| auth 경로 | availability · wallet-nonce · sign-up · **log-in** · **log-out** |
| `LogInResponseDto` | `user`, `accessToken` |
| `AuthUserDto` | `userId`, `nickname`, `walletAddress`, `role` |
| **`SignUpResponseDto`** | `userId`, `nickname`, `walletAddress`, `role` ← **상속해도 안 빠졌다** |
| log-in 응답 코드 | 200 · 400 · 401 |
| log-out 응답 코드 | 200 · 401 |
| log-out `data` 타입 | `null` |
| log-out security | `{"bearer":[]}` · `securitySchemes: bearer` |

### 4-6. 테스트 DB 에 마이그레이션을 넣었다

`db-test`(5443)에 새 마이그레이션이 빠져 있어 `users.tokenVersion` 이 없었다.
기존 e2e 는 `users` 를 만지지 않아 통과했지만, 새 e2e 는 실패한다.
[`docs/SETUP.md:158`](../../SETUP.md) 의 절차로 넣었다.

```powershell
$env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
pnpm --filter be exec prisma migrate deploy
```

**다른 팀원의 로컬 `db-test` 에도 같은 작업이 필요하다.** MR 설명에 적는다.

---

## 5. 완료 기준 점검

| 완료 기준 | 확인 |
|---|---|
| 아이디와 비밀번호로 인증한다 | ✅ 유닛 · e2e · 실서버 |
| **액세스 토큰을 응답 바디로 내려준다** | ✅ 쿠키를 쓰지 않는다 |
| 리프레시 토큰을 두지 않는다 | ✅ 만들지 않았다 |
| **만료를 길게 잡는다** | ✅ 7일 (`exp − iat = 604800` 실측) |
| ~~로그아웃은 클라이언트 토큰 폐기로 처리한다~~ | **철회됨** — 아래로 대체 (티켓 댓글) |
| 로그아웃이 `tokenVersion` 을 1 올린다 | ✅ DB 실측 0 → 1 |
| 발급 시 클레임에 `tokenVersion` 을 싣는다 | ✅ 실측 |
| 죽은 토큰으로는 로그아웃되지 않는다 | ✅ 2회째부터 401, DB 불변 (§3-6 · §4-4) |

**170 의 범위에서 못 채운 것은 없다.** 다만 **Slice 0.1.7 의 "로그아웃 후 보호된 API 를
호출할 수 없다" 는 아직 성립하지 않는다** — 아래 §6-1.

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. ⚠️ 무효화가 **아직 아무 데서도 판정되지 않는다** — 171 이 필요하다

이 티켓은 `tokenVersion` 을 **싣고 올리는 것**까지 한다. **클레임과 DB 를 대조해 거부하는
일은 인증 가드(S15P21A503-171)가 한다.** 지금은 그 가드가 없다.

그래서 현재 상태는 이렇다.

```
로그아웃한다 → DB 는 1 이 된다 → 옛 토큰(0)은 …아무도 안 본다
```

지금 보호되는 엔드포인트가 로그아웃 하나뿐이라 실피해는 없지만,
**Slice 0.1.7 의 완료 조건은 171 이 붙어야 실제로 만족된다.** 두 티켓을 이어서 진행해야 한다.

### 6-2. FE 와 실제로 붙여 보지 못했다

계약은 `fe/src/features/auth/api/authApi.ts` 를 읽어 맞췄고 응답 모양이 `parseLogInResult` ·
`parseAuthUser` 의 요구와 일치하는 것을 실응답으로 확인했다. 하지만 **브라우저에서 로그인
화면으로 왕복해 본 것은 아니다.** FE 로그인 화면 티켓이 붙어야 처음 검증된다.

### 6-3. 레이트 리밋이 없다

인증 없이 호출되는 POST 이고 요청마다 scrypt 를 돌린다 — **아이디가 없어도 돌린다**(§3-5).
무차별 대입에도, 단순 부하에도 열려 있다. 167·168·169 가 남긴 것과 같은 항목이고
저장소에 레이트 리밋 장치가 아직 없다. **운영 전환 시 함께 볼 항목이다.**

### 6-4. 손상된 해시는 원인 없이 로그인만 안 된다

`verifyPassword` 가 깨진 저장 문자열에 예외 대신 `false` 를 준다(§3-2). DB 의 해시가 실제로
손상된 계정은 **로그가 남지 않고 "비밀번호가 틀렸다" 로만 보인다.** 지금은 해시를 만드는
곳이 `hashPassword` 하나뿐이라 일어나기 어렵고, 조용한 500 보다는 조용한 401 이 낫다고 봤다.

### 6-5. ~~로그아웃은 죽은 토큰으로도 200 이다~~ — 고쳤다

**처음에는 "의도한 동작" 으로 적었으나 틀린 판단이었다.** 죽은 토큰으로 로그아웃을 반복하면
그 사이 재로그인한 세션이 매번 끊긴다 — 유출된 토큰 하나로 만료(7일)까지 정상 사용자를
계속 튕겨낼 수 있었다. `where` 에 `tokenVersion` 조건을 실어 고쳤다 (§3-6).
유닛 1건 · e2e 1건이 이 성질을 잠근다.

### 6-6. `@nestjs/jwt` 를 11.x 에 고정했다

12 는 ESM 전용이라 이 저장소에서 못 쓴다(§3-9). **NestJS 를 12 로 올릴 때 함께 볼 항목이다.**

### 6-7. 팀 공용 ERD 문서는 갱신하지 못했다

저장소 안에 ERD 파일이 없다 — `schema.prisma` 가 *"ERD v4.3"* 을 참조하고 마이그레이션
폴더명이 `20260831060349_erd_v43` 이지만 **원본은 저장소 밖(팀 공용 도구)에 있다.**
`tokenVersion` 반영은 **담당자가 팀에 알려야 한다.**

### 6-8. 환경에서 관찰된 것 (이 티켓과 무관)

- **Node 버전이 24.18.0 이다.** `engines` 는 `>=22 <23` 이고 `.nvmrc` 도 22 다.
  pnpm 이 매 명령마다 `Unsupported engine` 을 경고한다. 이 티켓의 검사는 전부 통과했지만
  **CI 와 다른 런타임에서 돌린 결과**라는 점은 남는다.
- `pnpm` 이 PATH 에 없어 `corepack pnpm` 으로 실행했다(§4-1).

---

## 7. 다음 티켓에 넘기는 것

| 넘기는 것 | 받는 곳 |
|---|---|
| `AuthService.verifyAccessToken` — 가드가 그대로 부르면 된다 (`auth.module.ts` 가 export 한다) | **171** |
| `AccessTokenClaims` · `parseAccessTokenClaims` — 클레임 이름을 다시 적지 말 것 | **171** |
| `tokenVersion` 대조 — 클레임 값 ≠ DB 값이면 거부 | **171** |
| 로그아웃 컨트롤러의 헤더 파싱 블록 제거 | **171** |
| `TOKEN_EXPIRED` 코드 — 필요하면 그때 `codes.ts` 에 더한다 | **171** |
| 액세스 토큰을 localStorage 에 보관하고 세션 복원 | **FE 127** |
| "모든 기기에서 로그아웃됩니다" 안내 문구 | **111** |
