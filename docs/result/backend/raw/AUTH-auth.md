# [S15P21A503-352] 인증·인가 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `AUTH-01~11` |
| **감사 대상** | `be/src/modules/auth/ · common/auth/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

인증·인가 감사를 마쳤다. 아래가 결과다.

---

# 백엔드 전수 감사 — 인증·인가 파트

**대상 커밋** `6b17096` (develop) · **모두 읽기 전용으로 확인**

---

## A. 발견 사항

---

### [AUTH-01] 조작된 논스 `exp` 로 비인증 `POST /auth/sign-up` 이 500 을 낸다 🟠

**위치** `be/src/modules/auth/wallet-challenge.ts:179-186`, `:62-65` · 호출부 `be/src/modules/auth/auth.service.ts:143-153`

**문제 (공격 시나리오)**

논스는 `<random>.<exp>.<mac>` 이고 `exp` 는 문자열에서 파싱한다.

```ts
// wallet-challenge.ts:179-186
const exp = Number(rawExp);
if (rawExp.length === 0 || !Number.isInteger(exp)) return EXPIRED;

const expiresAt = new Date(exp * 1000);
if (expiresAt.getTime() <= now.getTime()) return EXPIRED;   // ← NaN 을 통과시킨다

const claimed = walletAddress.toLowerCase();
const message = buildChallengeMessage(claimed, nonce, expiresAt);   // ← try 밖이다
```

`exp` 가 `8640000000000`(≈ 2.7e5 년) 을 넘으면 `new Date(exp*1000)` 이 **Invalid Date** 가 되고 `getTime()` 은 `NaN` 이다. `NaN <= now` 는 `false` 이므로 만료 검사를 **빠져나간다.** 그다음 `buildChallengeMessage` → `formatKstExpiry` 가

```ts
// wallet-challenge.ts:62-65
const shifted = new Date(expiresAt.getTime() + KST_OFFSET_MS);
return `${shifted.toISOString().slice(0, 16).replace('T', ' ')} (KST)`;
```

`Invalid Date.toISOString()` → `RangeError: Invalid time value` 를 던진다. 이 줄은 `verifyMessage` 를 감싼 `try`(:188-193) **바깥**이고, `auth.service.ts:143` 의 호출도 감싸지 않는다. 따라서 `AllExceptionsFilter`(`be/src/common/filters/all-exceptions.filter.ts:49-52`) 가 받아 **500 `INTERNAL_ERROR`** 로 나가고, `:69-73` 이 스택까지 ERROR 레벨로 남긴다.

DTO 는 논스 형식을 검사하지 않는다 — 그것이 의도라고 주석에 명시돼 있다.

```ts
// dto/sign-up.request.dto.ts:83-87
// 형식(`<random>.<exp>.<mac>`)을 여기서 검사하지 않는다. …
@IsString()
@IsNotEmpty()
nonce!: string;
```

**재현** — 토큰 없이

```
POST /api/v1/auth/sign-up
{ …, "nonce": "aaa.99999999999999.bbb", "walletSignature": "0x00" }
```

**경계값 하나 더** — `exp = 8640000000000` 정확히는 `expiresAt` 자체는 유효한데 `+9h` 시프트에서 범위를 넘어 같은 곳에서 던진다. 즉 `formatKstExpiry` 의 KST 시프트가 유효 범위를 **좁힌다.**

**영향 범위** 인증이 필요 없는 공개 엔드포인트. 데이터 유출·권한 우회는 없다. 실질 피해는 (a) 5xx 알람·에러 로그 오염, (b) 스택 트레이스가 서버 로그에 반복 적재, (c) 정상 실패(400 `NONCE_EXPIRED`)여야 할 것이 500 이라 프론트가 `INTERNAL_ERROR` 폴백 문구를 띄운다.

**수정 방향** `exp` 파싱 직후 한 줄. `Number.isInteger` 검사 옆에 상한을 붙이는 것이 가장 작다.

```ts
if (rawExp.length === 0 || !Number.isInteger(exp)) return EXPIRED;
const expiresAt = new Date(exp * 1000);
if (!Number.isFinite(expiresAt.getTime())) return EXPIRED;   // 추가
```

`buildChallengeMessage` 로 방어를 옮기지 말 것 — 그러면 발급 경로와 검증 경로 두 곳을 고쳐야 한다.

**확인 수준** 파일로 확인 (코드 경로 전부). 실행 재현은 하지 않았다(읽기 전용 제약).

---

### [AUTH-02] `scryptSync` 가 이벤트 루프를 동기 블로킹한다 — 공개 로그인 + 레이트리밋 부재와 겹친다 🟠

**위치** `be/src/modules/auth/password.ts:34`, `:81` · 호출부 `be/src/modules/auth/auth.service.ts:79`, `:159`, `:234`, `:238`

**문제**

```ts
// password.ts:18
const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64 } as const;
// password.ts:34 / :81
const derived = scryptSync(plain, salt, SCRYPT.keyLength, { N, r, p });
```

파라미터 자체는 적절하다(N=16384·r=8 → 16 MB, OWASP 최소 권장선). 문제는 **동기** API 라는 것이다. Node 는 단일 스레드이므로 `scryptSync` 한 번이 이벤트 루프를 통째로 멈춘다 — 이 파라미터에서 보통 60~100 ms 다.

`POST /auth/log-in` 과 `POST /auth/sign-up` 은 **`@Public()`** 이고(`auth.controller.ts:108`, `:141`), 저장소에 레이트리밋 장치가 없다(`be/src/**` 에 `Throttler`·`rate-limit` 없음 — grep 확인). 초당 10~15 회의 로그인 요청만으로 **모든 엔드포인트**(체인 전송·인덱서 폴링 포함)가 정지한다. 인증 실패 요청도 똑같이 소비한다 — 계정 열거 방지용 더미 해시 검증(`auth.service.ts:234`)이 실패 경로에서도 scrypt 를 한 번 돌리기 때문이다.

부수적으로 `auth.service.ts:79` 는 **모듈 로드 시점**에 동기 scrypt 를 1회 실행한다.

```ts
const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(32).toString('base64'));
```

부팅이 그만큼 늦어질 뿐 동작 문제는 아니다.

**이미 문서화된 부분과의 구분** — 레이트리밋 부재 자체는 `docs/result/backend/S15P21A503-170-login-logout.md:461` §6-3 과 `-167:245` 에 *"운영 전환 시 볼 항목"* 으로 남아 있다. **동기 API 라 요청 하나가 서버 전체를 멈춘다는 사실은 어느 문서에도 없다.** 레이트리밋을 붙이더라도 이 성질은 남는다.

**수정 방향** `crypto.scrypt`(콜백/`promisify`) 로 바꾸면 libuv 스레드풀(기본 4)로 넘어가 이벤트 루프가 풀린다. 단 `verifyPassword` 는 동기 호출부가 셋이고(`auth.service.ts:234`·`:238`, `be/prisma/seed.ts:199`·`:224`·`:257`) `password.spec.ts` 도 동기 전제라 **파급이 작지 않다.** 트레이드오프를 함께 올리는 편이 낫다:

| 안 | 변경량 | 남는 위험 |
|---|---|---|
| 비동기 scrypt 전환 | `password.ts` + 호출부 5곳 + spec | 스레드풀 4개도 동시 5요청이면 큐잉 — 레이트리밋은 여전히 필요 |
| 레이트리밋만 추가 | 미들웨어 1개 | 허용 임계 안에서도 루프가 멈춘다 |

**둘 다 필요하다**고 본다. 우선순위는 레이트리밋 쪽이 낮은 위험으로 큰 효과를 낸다.

**확인 수준** 파일로 확인(코드·grep). 처리 시간 수치는 추정 — 실측하지 않았다.

---

### [AUTH-03] Swagger 문서가 환경 구분 없이 항상 열려 있다 🟡

**위치** `be/src/main.ts:39-43`

```ts
SwaggerModule.setup(
  DOCS_PATH,            // 'api/v1/docs'
  app,
  SwaggerModule.createDocument(app, documentConfig),
);
```

`NODE_ENV` 분기가 없다. 그리고 `SwaggerModule` 은 Nest 라우터가 아니라 Express 미들웨어를 붙이므로 **전역 `JwtAuthGuard` 를 거치지 않는다.** 이 사실은 팀이 이미 알고 e2e 로 못박아 두었다.

```ts
// be/test/auth-guard.e2e-spec.ts:252-254
// 가드는 Nest 라우트에만 걸린다. Swagger 는 SwaggerModule 이 붙인 Express 미들웨어라
// 거치지 않는데, **그 사실을 코드로 확인해 둔다** — 막히면 팀 전체가 문서를 못 본다.
```

**문제** 개발 편의로는 옳지만 배포 환경에서는 `/api/v1/docs` · `/api/v1/docs-json` 이 익명에게 **전체 라우트·DTO 스키마·에러 코드 카탈로그**를 준다. 관리자 경로(`/api/v1/admin/**`)의 존재와 요청 모양이 그대로 노출된다. 인가는 뚫리지 않으므로 정찰 수준의 위험이다.

**근거** `main.ts` 에 환경 분기 없음 확인. `docs/result/backend/S15P21A503-221-swagger-setup.md` 에 `production`·`NODE_ENV` 언급 없음 — 즉 **의도적으로 감수한 결정이라는 기록이 없다.**

**수정 방향** 한 줄. `if (config.get('NODE_ENV') !== 'production') { SwaggerModule.setup(...) }`. 다만 SSAFY 프로젝트라 배포가 사실상 데모 환경이라면 **의도적으로 열어 두는 편이 나을 수도 있다** — 그 경우 결정을 `main.ts` 주석이나 `-221` 문서에 남기는 것이 이 항목의 실제 조치다.

**확인 수준** 파일로 확인.

---

### [AUTH-04] `api_convention.md` §9-3 이 사실과 반대다 — `TOKEN_EXPIRED` 는 실제로 던져지고 FE 분기도 살아 있다 🟡

> 감사 지시에서 *"다른 에이전트가 확정한 사실"* 로 전달받은 *"`TOKEN_EXPIRED` 를 던지는 코드가 없다(선언만)"* 는 **틀렸다.** 코드를 직접 읽어 확정한다.

**위치** `docs/api_convention.md:393-401` (틀린 쪽) ↔ `be/src/modules/auth/auth.service.ts:365-371` (사실)

**사실 관계**

```ts
// be/src/modules/auth/auth.service.ts:365-371
private sessionExpired(): AppException {
  return new AppException(
    ERROR_CODES.TOKEN_EXPIRED,
    HttpStatus.UNAUTHORIZED,
    '로그인이 만료되었습니다. 다시 로그인해 주세요.',
  );
}
```

호출부 **두 곳**:

| 경로 | 위치 | 조건 |
|---|---|---|
| `verifyAccessToken` | `auth.service.ts:294-296` | `jwt.verifyAsync` 가 `TokenExpiredError` — 즉 `exp` 경과 |
| `authenticate` | `auth.service.ts:329` | `user.tokenVersion !== claims.tokenVersion` — 즉 로그아웃으로 무효화 |

전역 가드가 이것을 그대로 올려보낸다(`guards/jwt-auth.guard.ts:79-81`, catch 없음).

**어느 문서가 맞나**

| 문서 | 서술 | 판정 |
|---|---|---|
| `docs/ARCHITECTURE.md:157` — *"`TOKEN_EXPIRED` \| 401 \| … \| 인증 가드"* | **맞다** |
| `docs/ARCHITECTURE.md:224` — *"401 의 코드는 두 가지"* | **맞다** |
| `docs/api_convention.md:395-401` — *"백엔드는 이 코드를 보내지 않는다. 지금은 프론트에 죽은 분기다"* | **틀렸다 — 낡았다** |

`api_convention` §9-3 은 `-171` 이 구현되기 **전**에 쓰인 서술이고, 같은 절이 *"`-171` 이 그 코드를 더하면 프론트 분기가 살아난다"* 라고 조건까지 적어 놓았다. `-171` 은 이미 머지됐다(`docs/result/backend/S15P21A503-171-auth-guard-session.md:55`, `:57`, `:79`). **§9-3 을 지우거나 "-171 에서 해소됨" 으로 갱신하는 것이 조치다.**

**FE 분기의 생사 — 살아 있다**

| 파일:줄 | 내용 |
|---|---|
| `fe/src/app/types.ts:27` | `export type AuthErrorCode = 'TOKEN_EXPIRED'` |
| `fe/src/app/api/client.ts:15` | `TOKEN_EXPIRED: '로그인이 만료되었습니다. 다시 로그인해 주세요.'` |
| `fe/src/app/api/client.ts:123-129` | 서버가 실은 `code` 를 그대로 `ApiError.code` 에 담아 던진다 |

즉 `client.ts:15` 의 문구는 **실제로 화면에 뜬다.** 다만 서버가 같은 문구를 `message` 로 실어 보내므로(`auth.service.ts:369`) `ApiError` 생성자(`client.ts:68`)에서 서버 문구가 이기고 `ERROR_MESSAGES` 항목은 폴백으로만 쓰인다. 사용자에게 보이는 글자는 어차피 같다.

**FE `AUTH_ERROR_CODES` 와의 관계** — `fe/src/features/auth/model/types.ts:75-81` 에는 `TOKEN_EXPIRED` 가 **없다.** 이것은 결함이 아니다. 그 상수는 *가입/서명 도메인* 코드 다섯 개이고, `TOKEN_EXPIRED` 는 전역 전송 계층 코드라 `fe/src/app/types.ts` 가 정본이다. `ARCHITECTURE.md:140-141` 도 *"이름의 원본은 `fe/src/features/auth/model/types.ts` · `fe/src/app/types.ts`"* 로 둘을 함께 지목한다.

**네 자리 대조 결과 — 인증 도메인 6코드**

| 코드 | BE 던짐 | `codes.ts` | FE 정본 | ARCHITECTURE 표 | 일치 |
|---|---|---|---|---|---|
| `USER_LOGIN_ID_DUPLICATED` | `auth.service.ts:51,208` 409 | :30 | `features/auth/model/types.ts:76` | 409 sign-up | ✅ |
| `USER_NICKNAME_DUPLICATED` | `auth.service.ts:55,208` 409 | :32 | :77 | 409 sign-up | ✅ |
| `WALLET_ALREADY_BOUND` | `auth.service.ts:59,208` 409 | :34 | :78 | 409 sign-up | ✅ |
| `NONCE_EXPIRED` | `auth.service.ts:66,152` 400 | :36 | :80 | 400 sign-up | ✅ |
| `SIGNATURE_INVALID` | `auth.service.ts:70,152` 400 | :38 | :79 | 400 sign-up | ✅ |
| `TOKEN_EXPIRED` | `auth.service.ts:367` 401 | :40 | `app/types.ts:27` | 401 인증 가드 | ✅ (문서 §9-3 만 어긋남) |
| `UNAUTHORIZED` | `jwt-auth.guard.ts:72` · `auth.service.ts:345,356` 401 | :14 | `client.ts:14` | 401 공통 | ✅ |
| `FORBIDDEN` | `admin.guard.ts:35` 403 | :16 | `client.ts:16` | 403 공통 | ✅ |

**코드 자체는 네 곳이 전부 맞다.** 어긋난 것은 `api_convention.md` §9-3 하나뿐이다.

**부수 지적** — `codes.ts:37` 의 `SIGNATURE_INVALID` 주석이 *"**EIP-712** 지갑 전자서명 검증 실패"* 인데, 인증 도메인의 실제 서명은 **EIP-191 personal_sign** 이다(`wallet-challenge.ts:190` `verifyMessage(message, signature)` — 문자열 메시지). EIP-712 는 베팅·수령·인출 쪽 서명이다. 주석 한 줄 오류.

**확인 수준** 파일로 확인 (BE·FE·문서 전부 직접 읽음).

---

### [AUTH-05] `be/src/modules/README.md` 의 auth 절이 전면 오류다 — 경로 7개 중 일치 0개 🟡

**위치** `be/src/modules/README.md:12-21`

| README 서술 | 실제 코드 | 근거 |
|---|---|---|
| `POST /check-duplicate` | `GET /auth/availability` (쿼리 `?field=&value=`) | `auth.controller.ts:51-52` |
| `POST /wallet-challenge` | `POST /auth/wallet-nonce` | `auth.controller.ts:81-82` |
| `POST /wallet-challenge/verify` — *"서명 검증 및 임시 토큰 발급"* | **존재하지 않는다.** 서명 검증은 `sign-up` 안에서 한다 | `auth.service.ts:143-153` |
| `POST /signup` | `POST /auth/sign-up` | `auth.controller.ts:108-109` |
| `POST /login` — *"HTTP-only JWT 쿠키 발급"* | `POST /auth/log-in` — **응답 바디로 Bearer 토큰** | `auth.controller.ts:141-142`, `log-in.response.dto.ts:21-28` |
| `POST /logout` — *"쿠키 만료를 통한"* | `POST /auth/log-out` — **`tokenVersion` 증가** | `auth.controller.ts:173`, `auth.service.ts:265-280` |
| `GET /me` (auth 절) | `GET /auth/session`. `GET /me` 는 `users` 모듈 | `auth.controller.ts:203`, `users.controller.ts:22,32` |
| 책임 서술 *"**JWT 세션 쿠키** 발급"* | **쿠키를 전혀 쓰지 않는다** | `fe/src/app/api/client.ts:103-104` *"쿠키를 쓰지 않는다"* · `ARCHITECTURE.md:217` |

**"scrypt" 만 맞다** (`password.ts:18`).

**문제** 이 파일은 `CLAUDE.md` §6 이 지정한 "폴더 문서 우선" 대상이라, 새로 합류한 사람이나 에이전트가 여기를 먼저 읽고 **쿠키 기반 인증이라고 오해한 채 코드를 짤 수 있다.** 특히 *"HTTP-only 쿠키"* 는 방향이 정반대라 FE 가 `credentials: 'include'` 로 바꾸는 등의 잘못된 변경을 유도한다.

같은 README 의 다른 절(betting-events·claims·users)은 최신이다 — auth 절만 `-167`~`-172` 구현 전 초안이 그대로 남았다.

**영향 범위** 문서만. 런타임 동작 문제 없음.

**수정 방향** auth 절 8줄 교체. 다른 절과 같은 밀도로 다시 쓴다. `users` 절의 *"`GET /me`"* 도 `/api/v1/users` 프리픽스로 잘못 적혀 있다(:57) — 실제는 `@Controller('me')` 라 `/api/v1/me` 다.

**확인 수준** 파일로 확인.

---

### [AUTH-06] `ARCHITECTURE.md` 엔드포인트 표에 라우트 13개가 빠졌다 🟡

**위치** `docs/ARCHITECTURE.md:181-196`

표에 15개가 실려 있고, 코드에는 **28개**가 있다. 빠진 것(부록 D 와 대조):

`POST /bets/intents` · `POST /bets` · `GET /bets/quotes` · `POST /claims/intents` · `POST /claims` · `GET /me/claims` · `GET /me/claims/:eventId` · `GET /me/point-transactions` · `GET /point-transactions/charges/:id` · `POST /point-transactions/withdrawals/intents` · `POST /point-transactions/withdrawals` · `GET /me/withdrawals` · `GET /me/withdrawals/:id` · `GET /me/mileage-grants` · `POST /admin/raffle-events` · `POST /admin/raffle-events/:id/draw` · `GET /raffle-events` · `GET /raffle-events/:id` · `GET /raffle-events/:id/result` · `POST /raffle-events/:id/entries` · `GET /me/entries` · `POST /admin/betting-events/:id/settlement` · `POST /admin/betting-events/:id/cancellation`

**정확히는 23개가 빠졌다** (표의 15개 중 auth 6 + health 1 + betting-events 공개 2 + admin 3 + me 1 + charges 1 = 14 가 실려 있고, `POST /admin/betting-events/:id/settlement`·`cancellation` 은 `modules/README.md` 에만 있다).

**감사 관점에서 중요한 이유** — 이 표가 *"인증"* 열을 갖고 있어 **누가 어떤 경로를 열어 뒀는지 판단하는 근거로 읽힌다.** 절반 이상이 비어 있으면 그 판단을 할 수 없다. 특히 `@OptionalAuth()` 라는 세 번째 인증 상태(래플 3라우트)가 표에 **한 번도 등장하지 않는다** — 문서만 읽으면 인증 상태가 `공개`/`필요`/`관리자` 셋뿐인 줄 안다.

문서 자신이 *"아래 표는 사람이 관리하므로 어긋날 수 있습니다 — 다르면 `/docs` 쪽이 맞습니다"*(:107)로 면책을 걸어 두긴 했다. 그래도 `-171` 이 도입한 `@OptionalAuth` 를 표의 범례에 넣는 것은 값이 있다.

**수정 방향** 표를 채우는 대신 **인증 열의 범례에 `선택`을 추가하고, 누락 사실을 한 줄로 인정**하는 편이 유지비가 낮다. 부록 D 를 그대로 옮겨도 된다.

**확인 수준** 파일로 확인 (전 컨트롤러 grep 대조).

---

### [AUTH-07] `duplicatedField` 가 Prisma 메타데이터를 문자열 부분일치로 판별한다 🔵

**위치** `be/src/modules/auth/auth.service.ts:37-47`

```ts
const haystack = JSON.stringify(meta ?? {});
if (haystack.includes('loginId')) return 'loginId';
if (haystack.includes('nickname')) return 'nickname';
if (haystack.includes('walletAddress')) return 'walletAddress';
```

주석이 *"드라이버 어댑터 환경에 따른 메타데이터 구조 변동에 견고하도록"* 이라고 근거를 밝혀 뒀고, 그 판단은 합리적이다. 실제로 현재 스키마에서는 안전하다 — `schema.prisma:64,72,75` 의 세 UNIQUE 컬럼에 `@map` 이 없어 제약 이름이 `users_loginId_key` 형태이고, 서로의 부분문자열이 아니다.

**남는 위험** 검사 순서가 고정이라, 앞으로 `loginId` 를 포함하는 컬럼(`loginIdHistory` 같은)이 추가되면 조용히 오분류된다. 판정 실패 시 폴백이 있어(`:200-206` → 일반 `CONFLICT` 409) 500 은 안 난다.

**수정 방향** 지금 고칠 이유는 없다. 스키마에 UNIQUE 를 추가할 때 이 함수를 함께 보라는 주석 한 줄이면 충분하다. `auth.service.spec.ts:333` 이 폴백 경로를 이미 잠그고 있다.

**확인 수준** 파일로 확인.

---

### [AUTH-08] JWT 에 `algorithms` 화이트리스트·`iss`·`aud` 가 없다 — 현 구성에서는 안전하다 🔵

**위치** `be/src/modules/auth/auth.module.ts:24-30`, `be/src/modules/auth/auth.service.ts:292`

```ts
// auth.module.ts
JwtModule.registerAsync({
  useFactory: (config) => ({
    secret: config.get('JWT_SECRET'),
    signOptions: { expiresIn: ACCESS_TOKEN_TTL },   // '7d'
  }),
});
// auth.service.ts:292
payload = await this.jwt.verifyAsync<Record<string, unknown>>(token);
```

**알고리즘 혼동 공격은 성립하지 않는다 — 라이브러리가 막는다.** `jsonwebtoken@9.0.2` 를 직접 읽어 확인했다.

```js
// node_modules/.pnpm/jsonwebtoken@9.0.2/.../verify.js:132-142
if (!options.algorithms) {
  if (secretOrPublicKey.type === 'secret') { options.algorithms = HS_ALGS; }
  …
}
if (options.algorithms.indexOf(decodedToken.header.alg) === -1) {
  return done(new JsonWebTokenError('invalid algorithm'));
}
```

`JWT_SECRET` 은 대칭 문자열이라 `createPublicKey` 가 실패하고 `createSecretKey` 로 떨어져 `type === 'secret'` 이 된다. 따라서 허용 알고리즘이 **`HS256`/`HS384`/`HS512` 로 자동 고정**되고 `RS256` 은 `invalid algorithm` 으로 거절된다. `alg: none` 도 별도로 막힌다(:116-118 — `please specify "none" in "algorithms"`).

**나머지 항목 판정**

| 항목 | 상태 | 판정 |
|---|---|---|
| 시크릿 길이 | `env.schema.ts:108` `min(32)` | 적정 |
| 시크릿 분리 | `env.schema.ts:160-162` `WALLET_CHALLENGE_SECRET !== JWT_SECRET` 을 기동 시 강제 | **좋다** |
| 만료 | 7일, 갱신 수단 없음(`access-token.ts:7`) | 길지만 `tokenVersion` 무효화가 있어 감수 가능. 문서화됨 |
| 클레임 | `sub`·`tokenVersion` 둘뿐(`access-token.ts:12-17`) | **최소 클레임 — 좋다.** `role` 을 넣지 않은 것이 AUTH-09 의 강점으로 이어진다 |
| 페이로드 런타임 검증 | `parseAccessTokenClaims`(`access-token.ts:25-39`), `sub` 은 `/^\d+$/` | **좋다** |
| `iss`/`aud` | 없음 | 단일 서비스·단일 시크릿이라 현재 위험 없음 |
| 검증 실패 분기 | `TokenExpiredError` 만 `TOKEN_EXPIRED`, 나머지 전부 `UNAUTHORIZED`(`auth.service.ts:294-297`) | 의도적. `-171:162` 에 근거 기록 |

**수정 방향** 방어적 하드닝으로 `verifyOptions: { algorithms: ['HS256'] }` 를 `JwtModule` 에 명시할 수 있다. **지금은 이득이 없다** — 라이브러리가 이미 대칭 알고리즘으로 좁히고 있고, `CLAUDE.md` §2-2 의 "예상에 근거한 것은 넣지 않는다" 에 걸린다. HS 계열 대칭키를 비대칭으로 바꿀 계획이 생기면 그때 함께 넣는 것이 맞다.

**확인 수준** 파일로 확인 (`node_modules` 소스까지).

---

### [AUTH-09] `@Public()` 이 클래스 단위일 때 되돌릴 수단이 없다 🔵

**위치** `be/src/modules/auth/guards/jwt-auth.guard.ts:46-50` · `be/src/modules/betting-events/betting-events.controller.ts:22-23`

```ts
const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
  IS_PUBLIC_KEY,
  [context.getHandler(), context.getClass()],
);
if (isPublic === true) return true;
```

`getAllAndOverride` 는 **핸들러 → 클래스** 순으로 첫 정의값을 쓴다. 우선순위 자체는 옳고 `jwt-auth.guard.spec.ts:216` 이 `@Public()` 이 `@OptionalAuth()` 를 이긴다는 것까지 잠근다.

**남는 성질** `@Public()` 이 클래스에 붙으면 개별 핸들러가 인증을 **다시 요구할 방법이 없다.** `@Private()` 같은 반대 데코레이터가 없기 때문이다. `betting-events.controller.ts` 가 클래스 `@Public()` 이므로, 이 컨트롤러에 나중에 추가되는 라우트는 **아무 표시 없이 공개된다.** `CLAUDE.md` 가 강조하는 "기본 잠금" 원칙이 이 클래스 안에서만 뒤집혀 있다.

**완화 사실** — 그런 라우트에 `@UseGuards(AdminGuard)` 를 붙이면 `request.user` 가 `undefined` 라 403 이 난다(`admin.guard.ts:31-39`, 주석이 이 경우를 명시적으로 다룬다). 즉 관리자 경로가 실수로 열릴 일은 없다. 위험은 "인증만 필요한" 라우트에 국한된다.

**수정 방향** 지금 깨지는 것은 없다. 컨트롤러 상단 주석에 *"이 클래스에 추가하는 라우트는 전부 공개다"* 를 한 줄 더하면 충분하다. `@Private()` 데코레이터를 만드는 것은 과하다.

**확인 수준** 파일로 확인.

---

### [AUTH-10] 테스트 공백 세 가지 🔵

**위치** `be/src/common/auth/` (spec 없음) · `be/src/modules/auth/wallet-challenge.spec.ts`

| 공백 | 왜 문제인가 | 현재 보완 |
|---|---|---|
| **`admin.guard.ts` 단위 테스트가 없다** — `be/src/common/auth/` 에 `.spec.ts` 가 하나도 없다(find 확인) | 인가 판정의 단일 지점인데 격리 테스트가 없다. 특히 `request.user === undefined`(= `@Public` 라우트) 케이스는 주석에만 있고 코드로 잠기지 않았다 | e2e 4개가 403 을 확인한다 — `admin-betting-events-list:235` · `admin-create-event:200,370` · `admin-raffle-event-create:186` · `admin-settle-cancel:255` · `raffle-draw:232`. **관리자 7라우트 전부 커버된다.** 실질 위험은 낮다 |
| **논스 재사용 테스트가 없다** | 5분 창 안에서 같은 논스+서명을 여러 번 쓸 수 있다는 것이 설계상 감수 사항인데, 그 성질이 테스트로 고정돼 있지 않다 | `-168:419` · `-169:384` 에 문서화. 실제 방어는 `users.walletAddress` UNIQUE — B 절 참조 |
| **AUTH-01 의 조작된 `exp`** | `wallet-challenge.spec.ts:258` 이 *"exp 를 미래로 위조하면 NONCE_EXPIRED"* 를 테스트하는데, **범위 안의 값만** 쓴다. 범위를 넘기는 값이 500 을 내는 것을 아무도 보지 않았다 | 없음 |

**수정 방향** AUTH-01 을 고칠 때 `wallet-challenge.spec.ts` 에 `it('exp 가 Date 범위를 넘으면 NONCE_EXPIRED — 던지지 않는다')` 한 건을 함께 넣는다. 나머지 둘은 지금 추가할 근거가 약하다.

**확인 수준** 파일로 확인.

---

### [AUTH-11] 공개 조회 두 곳이 서로 다른 인증 모델을 쓴다 🔵

**위치** `be/src/modules/betting-events/betting-events.controller.ts:23` (`@Public()`) ↔ `be/src/modules/raffle-events/raffle-events.controller.ts:28` (`@OptionalAuth()`)

의미가 다르다. 가드 주석이 그 차이를 정확히 적어 뒀다.

```ts
// jwt-auth.guard.ts:62-64
// 선택적 인증 라우트는 토큰이 **없을 때만** 익명으로 통과한다.
// 잘못된 토큰까지 익명으로 떨어뜨리지 않는 이유 — 만료된 세션을 가진 사용자가
// 개인 필드만 빈 화면을 보게 되어 "내 기록이 사라졌다" 로 읽힌다.
```

| 상황 | `/betting-events` (`@Public`) | `/raffle-events` (`@OptionalAuth`) |
|---|---|---|
| 토큰 없음 | 200 익명 | 200 익명 |
| **만료 토큰** | **200 익명** (토큰을 아예 안 본다) | **401 `TOKEN_EXPIRED`** |

FE `client.ts:92-93` 은 토큰이 있으면 항상 헤더를 붙인다. 따라서 **7일이 지난 사용자가 예측 목록은 그냥 보고, 래플 목록에서는 로그인 화면으로 튕긴다.** 두 화면이 같은 성격인데 동작이 갈린다.

각 컨트롤러 주석이 자기 선택을 의도라고 밝히고 있고(`betting-events.controller.ts:19`, `raffle-events.controller.ts:23`), 어느 쪽도 틀리지 않았다. **한쪽으로 통일하는 것은 다른 파트의 UX 결정이라 여기서 판정하지 않는다.** C 절로 넘긴다.

**확인 수준** 파일로 확인. 실제 화면 동작은 미확인.

---

## B. 확인했으나 문제 없음

각 항목에 근거를 남긴다. 재조사할 필요가 없도록.

### B-1. 전역 가드 등록과 기본 잠금 — 올바르다

`app.module.ts:47-49` 가 `APP_GUARD` 로 `JwtAuthGuard` 를 건다. `@Public()` 6개(health 1 + auth 4 + betting-events 클래스 1)를 전수 확인했고 **공개돼선 안 되는 것이 열린 곳은 없다.** 반대로 공개돼야 하는데 막힌 것도 없다 — `auth-guard.e2e-spec.ts:109-156` 이 공개 5경로를 실제 HTTP 로 확인한다.

### B-2. 가드 실행 순서 — AdminGuard 가 인증 뒤에 온다

Nest 는 전역 → 컨트롤러 → 라우트 순으로 가드를 실행한다. 따라서 `@UseGuards(AdminGuard)` 시점에는 `request.user` 가 이미 채워져 있다. e2e 5건이 이것을 실증한다(A-10 표).

### B-3. **`role` 판정이 클레임이 아니라 DB 다** — 강등이 즉시 반영된다

감사 지시가 우려한 *"클레임이면 강등된 관리자가 만료까지 관리자다"* 는 **해당하지 않는다.**

```ts
// auth.service.ts:316-337 — authenticate()
const user = await this.prisma.user.findUnique({
  where: { id: BigInt(claims.sub) },
  select: { id: true, nickname: true, walletAddress: true, role: true, tokenVersion: true },
});
if (user === null) throw this.unauthenticated();
if (user.tokenVersion !== claims.tokenVersion) throw this.sessionExpired();
return { userId: …, role: user.role, … };   // ← DB 값
```

토큰 클레임에는 `sub` 과 `tokenVersion` **둘뿐**이다(`access-token.ts:12-17`). `role`·`nickname`·`walletAddress` 는 전부 매 요청 DB 에서 온다. 따라서:

- `users.role` 을 `ADMIN` → `USER` 로 바꾸면 **다음 요청부터 즉시** 403 이다. 재로그인 불필요
- 사용자 행을 삭제하면 즉시 401 `UNAUTHORIZED`(`:327`)
- 로그아웃하면 즉시 401 `TOKEN_EXPIRED`(`:329`)

`auth.service.spec.ts:645` *"컨텍스트를 토큰이 아니라 DB 에서 만든다"* 가 이것을 잠근다. **설계상 옳은 선택이다.**

**대가** — 인증된 모든 요청이 Postgres 를 한 번 친다. `docs/result/backend/S15P21A503-171-auth-guard-session.md:308` §6-4 *"요청당 DB 조회가 하나 늘었다"* 에 트레이드오프가 기록돼 있다. `select` 로 5필드만 가져오고 PK 조회라 비용은 작다. DB 가 죽으면 인증도 함께 죽지만, 어차피 모든 도메인 라우트가 DB 를 쓴다.

### B-4. 비밀번호 — 상수 시간 비교와 열거 방지 모두 되어 있다

| 항목 | 확인 |
|---|---|
| 비교 | `password.ts:90` `timingSafeEqual(expected, actual)`. `actual` 을 `expected.length` 로 파생시켜(`:81`) 길이 불일치 예외가 원천적으로 없다 |
| salt | `randomBytes(16)`(`:24,33`), 해시 문자열에 base64 로 동봉 |
| 형식 | `scrypt$N$r$p$salt$hash` — **파라미터를 해시에 보존**해 향후 N 상향 시 기존 해시가 계속 검증된다(`:5-6`, `:81-85`). 좋은 설계 |
| 손상된 해시 | 던지지 않고 `false`(`:64-74`, `:86-88`). `password.spec.ts:95` 가 잠금 |
| **응답 차이** | 없음. `auth.service.ts:343-349` 단일 헬퍼. `auth.service.spec.ts:466` *"두 실패의 코드·상태·메시지가 완전히 같다"* + `auth-login.e2e-spec.ts:138` |
| **시간 차 — 아이디가 없으면 빨리 응답하는가** | **아니다.** `auth.service.ts:233-236` 이 계정 부존재 시에도 `verifyPassword(request.password, DUMMY_PASSWORD_HASH)` 로 동일한 scrypt 를 돌린다. 더미 해시는 모듈 로드 시 실제 `hashPassword` 로 만들어(`:79`) 파라미터가 같다 |
| 정책 | 가입에만 적용 — 8자 이상 + 영문 + 숫자(`sign-up.request.dto.ts:40-42`). 로그인은 `@IsNotEmpty` 만(`log-in.request.dto.ts:29-31`) — **정책 강화 시 기존 계정이 막히지 않게 한 의도적 분리**, 주석에 근거 있음 |
| 상한 없음 | 의도적. `sign-up.request.dto.ts:38-39` 에 근거 (scrypt 출력이 고정 64바이트라 `VarChar(255)` 안에 들어옴). Express 기본 body 한도 100 kb 가 실질 상한 |
| 시도 제한 | **없다.** AUTH-02 참조. `-170:461` 에 기록됨 |
| 해시 노출 | 없음. `logIn` 은 `select` 로 가져오되 응답에 담지 않는다. `auth.service.spec.ts:409` + `auth-login.e2e-spec.ts:131` + `my-profile.e2e-spec.ts:260` 삼중 확인 |

### B-5. 지갑 챌린지 — 만료·서명·HMAC 모두 정상 (AUTH-01 의 경계값 제외)

| 관점 | 확인 |
|---|---|
| **`-239` KST 이슈** | **해결됐다.** `formatKstExpiry`(`wallet-challenge.ts:62-65`) 가 `Intl` 이나 `toLocaleString` 을 쓰지 않고 **UTC 밀리초 시프트 + `toISOString()`** 으로 만든다. OS TZ·`process.env.TZ`·ICU 버전 어디에도 의존하지 않는다. `wallet-challenge.spec.ts:153` *"UTC 밤에 발급하면 KST 로 날짜가 넘어간다"* 가 날짜 경계까지 잠근다 |
| `Date.now()` vs 서버 TZ | 무관하다. `exp` 는 Unix 초(`:106`)이고 비교도 `getTime()` 밀리초(`:183`) — 둘 다 절대 시각이다 |
| **메시지 포맷 일치 (EIP-191)** | **문제 없다.** FE 가 문구를 조립하지 않는다 — 서버가 `message` 를 완성해 내려주고(`wallet-nonce.response.dto.ts:22-26` *"서버가 완성해 내려준다 — 프론트가 조립하지 않는다"*) FE 는 `parseWalletNonce`(`authApi.ts:84`) 로 받아 그대로 서명한다. 검증 시 `buildChallengeMessage(claimed, nonce, expiresAt)`(`:186`) 로 **같은 함수**가 재생성하므로 바이트 일치가 구조적으로 보장된다. `wallet-challenge.spec.ts:165` 가 왕복을 잠근다 |
| **주소 대소문자** | 일관된다. 발급 `:103` `toLowerCase()`, 검증 `:185` `claimed`, 복구 `:190` `.toLowerCase()`, 저장 `auth.service.ts:161` `.toLowerCase()`, FE 도 `authApi.ts:119,127` 에서 소문자로 보낸다. 시드도 `seed.ts:74` `wallet.address.toLowerCase()`. spec `:103-135` + e2e `my-profile.e2e-spec.ts:223` |
| **HMAC 상수 시간 비교** | **되어 있다.** `:136-141` `constantTimeEquals` 가 `timingSafeEqual` 을 쓰고 길이 사전 검사로 예외를 막는다. MAC 은 항상 43자 base64url 이라 길이 누설도 없다 |
| **HMAC 을 `recovered` 로 계산한다** | `:197-199`. `recovered !== claimed` 는 이미 `:195` 에서 걸렀으므로 동치이고, 서명에서 복구한 주소를 쓰는 편이 더 엄격하다 |
| **서명 malleability** | 문제되지 않는다. 서명값이 어디에도 **유일성 키로 저장되지 않기** 때문이다 — `signUp` 은 검증만 하고 버린다(`auth.service.ts:143-172`). 게다가 ethers 6.17 의 `Signature.from` 이 non-canonical `s` 를 거절한다 |
| **재사용 방지 — 없다, 그러나 감수 가능** | stateless 라 5분 안에 같은 논스+서명을 반복 제출할 수 있다. **실질 피해가 없다**: 챌린지의 유일한 소비처가 `signUp` 이고, 두 번째 가입은 `users.walletAddress` UNIQUE(`schema.prisma:75`)가 409 `WALLET_ALREADY_BOUND` 로 막는다. 남는 시나리오는 *"사용자가 서명만 하고 가입을 포기한 5분 안에 그 서명을 가로챈 공격자가 자기 계정에 그 지갑을 붙인다"* 인데, 가로채려면 이미 HTTPS 안쪽이거나 XSS 가 있어야 한다. `-168:419` · `-169:384` 에 감수 결정이 기록됐고, FE 문서 불일치(`authAdapterPort.ts` 의 *"일회용"*)도 이미 정정됐다 — `fe/src/features/auth/adapters/authAdapterPort.ts:24` 가 지금은 *"**일회용이 아니다.**"* 로 되어 있다 |
| 사유 분리 | `NONCE_EXPIRED` 와 `SIGNATURE_INVALID` 를 나누되, **MAC 불일치는 `NONCE_EXPIRED` 로 뭉갠다**(`:197-202`). *"어디까지 맞았는지 알려주는 셈"* 을 피한 것. `ARCHITECTURE.md:166` 에 근거 |

### B-6. 회원가입 — 지갑 소유권 강제, `role` 차단, P2002 처리 모두 정상

| 관점 | 확인 |
|---|---|
| 소유권 증명 강제 | `auth.service.ts:143-153`. 검증 실패 시 **DB 를 만지기 전에** 던진다. `auth.service.spec.ts:273` *"서명이 틀리면 DB 를 만지지 않고"* |
| **`role` 미수신** | `SignUpRequestDto` 에 `role` 필드 없음(`:23-98`). 게다가 `bootstrap.ts:35-36` 이 `whitelist: true` + `forbidNonWhitelisted: true` 라 **`role` 을 실어 보내면 400 으로 거절된다.** `prisma.user.create` 의 `data`(`auth.service.ts:157-165`)에도 `role` 이 없어 스키마 기본값 `"USER"`(`schema.prisma:73`)가 쓰인다. **삼중 방어.** `auth.service.spec.ts:261` 이 잠금 |
| 관리자 계정 생성 경로 | 시드 하나뿐(`be/prisma/seed.ts:221-234`, `role: 'ADMIN'`). `ARCHITECTURE.md:203` 이 이 사실을 명시. **API 로 관리자를 만들 수 없다** |
| 경합 → P2002 | 중복 검사와 INSERT 사이 경합을 **막지 않고 UNIQUE 에 맡긴다.** `/availability` 응답 DTO(`:13-15`)와 Swagger(`auth.controller.ts:55-57`)가 *"최종 판정은 가입 API 의 DB UNIQUE 제약이 담당한다"* 로 계약을 밝힌다. 올바른 접근 |
| 필드 판별 | AUTH-07 참조. 실패 시 일반 409 폴백 |
| `email` | `@IsEmail() @MaxLength(100)`. **UNIQUE 아니고 인증도 안 한다** — DTO 주석(`:56`)이 *"연락처 성격이라"* 로 밝힘. 의도적 |
| `phone`/`address` | `@Length` 만. 형식 검증 없음 — 컬럼 길이와 일치. 과하지 않다 |
| 지갑 주소 검증 | `@IsEthereumAddress()`(`:74`). 체크섬 미검증인데 주석(`wallet-nonce.request.dto.ts:20-21`)이 *"어차피 소문자로 정규화하므로 검사할 대상이 아니다"* 로 근거를 밝힘 |
| 응답 | 토큰을 주지 않는다(`sign-up.response.dto.ts` = `AuthUserDto`). 가입 후 별도 로그인 필요. `auth.controller.ts:118` 에 명시 |

### B-7. 로그아웃 — 조건부 갱신이 올바르다

```ts
// auth.service.ts:265-280
await this.prisma.user.update({
  where: { id: BigInt(claims.sub), tokenVersion: claims.tokenVersion },
  data: { tokenVersion: { increment: 1 } },
});
```

- **조건부 `where`** 로 이미 무효화된 토큰의 재사용을 막는다. 안 맞으면 `P2025` → 401(`:271-279`)
- **읽고 더하지 않고 `increment`** — 동시 로그아웃 경합 없음. `auth.service.spec.ts:508` 이 잠금
- 무효화 범위가 **계정 전체**라는 것이 `schema.prisma:70` (*"⚠️ 무효화 범위는 계정 전체다"*) · `auth.controller.ts:179` · `ARCHITECTURE.md:186` 세 곳에 일관되게 기록됨. `auth-guard.e2e-spec.ts:228` *"한 기기에서 로그아웃하면 다른 기기의 토큰도 끊긴다"* 가 실증
- 로그아웃이 넘기는 `tokenVersion` 은 `@CurrentUser` 가 준 값(`auth.controller.ts:191`)이고 그것은 `authenticate` 가 **DB 에서** 채운 값(`auth.service.ts:336`)이다. 가드가 이미 클레임과 일치를 확인했으므로 동치이며, 조건부 갱신이 한 번 더 확인한다

### B-8. `@CurrentUser` / `@MaybeCurrentUser` 의 역할 분리가 명확하다

`current-user.decorator.ts:27-32` 는 `request.user` 가 없으면 **개발 실수로 보고 던진다** — `@Public()` 라우트에서 잘못 쓰면 500 이 나서 바로 드러난다. `@OptionalAuth` 라우트용으로 `maybe-current-user.decorator.ts:28` 이 `null` 을 준다. 둘을 나눈 것이 옳다.

`session()`(`auth.controller.ts:218-226`)이 스프레드를 피하고 4필드를 하나씩 옮기며 그 이유(*"`...user` 로 쓰면 DTO 에 없는 tokenVersion 이 응답에 샌다"*)를 주석에 남긴 것도 좋다. `auth-guard.e2e-spec.ts:196` 이 잠근다.

### B-9. 가용성 조회 — 열거 가능하지만 판단이 문서에 있다

`GET /auth/availability` 는 `@Public()` 이고 레이트리밋이 없어 아이디·닉네임 열거가 가능하다. `docs/result/backend/S15P21A503-167-availability-check.md:245-249` **② 레이트 리밋이 없어 아이디 열거가 가능하다** 에 *"막으려면 레이트 리밋이 필요한데 저장소에 없다. 운영 전환 시 볼 항목이다"* 로 판단이 남아 있다. **새로 제기할 것이 없다.**

값을 정규화하지 않고 그대로 조회하는 것(`auth.service.ts:104-117`)도 의도적 — DTO 주석 `:29-31` 이 *"가입 시 DB UNIQUE 판정과 같은 기준이어야 한다"* 로 근거를 밝히고, `auth.service.spec.ts:88` 이 잠근다.

### B-10. 인증 e2e 커버리지가 넓다

`auth-guard.e2e-spec.ts` 가 공개 5경로 · 기본 잠금 · 위조 토큰 · 로그아웃 후 차단 · 다기기 무효화 · 재로그인 통과를, `auth-login.e2e-spec.ts` 가 열거 방지 · 해시 미노출 · `tokenVersion` 실제 증가 · 이중 로그아웃 차단을, `my-profile.e2e-spec.ts` 가 토큰 주인 외 접근 불가(`:284`)를 확인한다. `jwt-auth.guard.spec.ts` 는 `@Public`/`@OptionalAuth` 조합과 우선순위(`:216`)까지 잠근다.

---

## C. 다른 영역에 넘길 의심점

| # | 내용 | 넘길 곳 |
|---|---|---|
| C-1 | **`@Public()` vs `@OptionalAuth()` 비대칭** (AUTH-11). 만료 토큰 사용자가 예측 목록은 보고 래플 목록에서는 401 을 받는다. 어느 쪽으로 통일할지는 UX 결정이다 | FE / 제품 |
| C-2 | **7일 만료 + 갱신 수단 없음 + `localStorage` 보관.** `fe/src/app/api/authToken.ts:1-5` 가 *"XSS 로 토큰이 새는 것을 막지는 못하지만, 갱신 수단이 없는 이상 다른 선택지가 없다"* 로 이미 판단을 남겼다. **재론하지 않는다** — 다만 만료가 7일이라 유출 시 창이 길다는 사실만 기록 | FE (기록만) |
| C-3 | **레이트리밋 부재의 다른 표면.** 인증 밖에도 `POST /point-transactions/charges` · `POST /bets` 등 체인 전송을 유발하는 라우트가 열려 있다. 인증은 필요하지만 계정 하나로 반복 호출이 가능하다 | BE 도메인 파트 |
| C-4 | `codes.ts:37` 의 `SIGNATURE_INVALID` 주석이 "EIP-712" 인데 인증 도메인은 EIP-191 이다 (AUTH-04 부수 지적). 베팅·수령·인출 쪽 서명 코드와 함께 정리하는 편이 낫다 | BE 에러 코드 담당 |
| C-5 | `GET /raffle-events/:id/result` 가 `@OptionalAuth` 라 **당첨자 정보가 비로그인에게 어디까지 나가는지**는 래플 도메인 감사 소관이다. 인증 설정 자체는 정상 | 래플 담당 |
| C-6 | `docs/ARCHITECTURE.md` 엔드포인트 표 갱신(AUTH-06)은 인증 파트만의 일이 아니다 — 빠진 23개가 대부분 다른 도메인이다 | 문서 담당 / 전체 |

---

## D. 부록 — 전체 라우트 인벤토리

저장소의 **모든 컨트롤러 16개**를 grep 해 만들었다. 전역 프리픽스 `/api/v1`. 총 **28 라우트**.

| # | 메서드 | 경로 | 인증 | 성공 코드 | 가드·데코레이터 | 파일:줄 |
|---|---|---|---|---|---|---|
| 1 | GET | `/health` | 공개 | 200 | `@Public()` | `common/health/health.controller.ts:28-29` |
| 2 | GET | `/auth/availability` | 공개 | 200 | `@Public()` | `auth/auth.controller.ts:51-52` |
| 3 | POST | `/auth/wallet-nonce` | 공개 | 200 | `@Public()` `@HttpCode(200)` | `auth/auth.controller.ts:81-83` |
| 4 | POST | `/auth/sign-up` | 공개 | 201 | `@Public()` | `auth/auth.controller.ts:108-109` |
| 5 | POST | `/auth/log-in` | 공개 | 200 | `@Public()` `@HttpCode(200)` | `auth/auth.controller.ts:141-143` |
| 6 | POST | `/auth/log-out` | **필요** | 200 | (전역) `@HttpCode(200)` `@ApiBearerAuth()` | `auth/auth.controller.ts:173-175` |
| 7 | GET | `/auth/session` | **필요** | 200 | (전역) `@ApiBearerAuth()` | `auth/auth.controller.ts:203-204` |
| 8 | GET | `/me` | **필요** | 200 | (전역) | `users/users.controller.ts:22,32` |
| 9 | GET | `/me/mileage-grants` | **필요** | 200 | (전역) | `users/users.controller.ts:22,61` |
| 10 | GET | `/betting-events` | 공개 | 200 | **클래스** `@Public()` | `betting-events/betting-events.controller.ts:22-23,33` |
| 11 | GET | `/betting-events/:id` | 공개 | 200 | **클래스** `@Public()` | `betting-events/betting-events.controller.ts:22-23,68` |
| 12 | POST | `/admin/betting-events` | **관리자** | 202 | **클래스** `@UseGuards(AdminGuard)` `@HttpCode(202)` | `betting-events/admin-betting-events.controller.ts:39-40,53,58` |
| 13 | GET | `/admin/betting-events` | **관리자** | 200 | **클래스** `@UseGuards(AdminGuard)` | `…admin-betting-events.controller.ts:39-40,104` |
| 14 | GET | `/admin/betting-events/pending` | **관리자** | 200 | **클래스** `@UseGuards(AdminGuard)` | `…admin-betting-events.controller.ts:39-40,138` |
| 15 | POST | `/admin/betting-events/:id/settlement` | **관리자** | 202 | **클래스** `@UseGuards(AdminGuard)` `@HttpCode(202)` | `…admin-betting-events.controller.ts:39-40,165-166` |
| 16 | POST | `/admin/betting-events/:id/cancellation` | **관리자** | 202 | **클래스** `@UseGuards(AdminGuard)` `@HttpCode(202)` | `…admin-betting-events.controller.ts:39-40,217-218` |
| 17 | GET | `/bets/quotes` | **필요** | 200 | (전역) | `bets/bets.controller.ts:38,52` |
| 18 | POST | `/bets/intents` | **필요** | 200 | (전역) `@HttpCode(200)` | `bets/bets.controller.ts:38,103,107` |
| 19 | POST | `/bets` | **필요** | 201 | (전역) | `bets/bets.controller.ts:38,154` |
| 20 | POST | `/claims/intents` | **필요** | 200 | (전역) `@HttpCode(200)` | `claims/claims.controller.ts:28,40,43` |
| 21 | POST | `/claims` | **필요** | 202 | (전역) `@HttpCode(202)` | `claims/claims.controller.ts:28,94,97` |
| 22 | GET | `/me/claims` | **필요** | 200 | (전역) | `claims/my-claims.controller.ts:24,36` |
| 23 | GET | `/me/claims/:eventId` | **필요** | 200 | (전역) | `claims/my-claims.controller.ts:24,73` |
| 24 | POST | `/point-transactions/charges` | **필요** | 201 | (전역) | `point-transactions/point-transactions.controller.ts:18,41` |
| 25 | GET | `/point-transactions/charges/:id` | **필요** | 200 | (전역) | `point-transactions/point-transactions.controller.ts:18,94` |
| 26 | POST | `/point-transactions/withdrawals/intents` | **필요** | 200 | (전역) `@HttpCode(200)` | `point-transactions/withdrawals.controller.ts:28,40,43` |
| 27 | POST | `/point-transactions/withdrawals` | **필요** | 201 | (전역) | `point-transactions/withdrawals.controller.ts:28,83` |
| 28 | GET | `/me/withdrawals` | **필요** | 200 | (전역) | `point-transactions/my-withdrawals.controller.ts:31,43` |
| 29 | GET | `/me/withdrawals/:id` | **필요** | 200 | (전역) | `point-transactions/my-withdrawals.controller.ts:31,74` |
| 30 | GET | `/me/point-transactions` | **필요** | 200 | (전역) | `point-transactions/my-point-transactions.controller.ts:30,44` |
| 31 | POST | `/admin/raffle-events` | **관리자** | 201 | **클래스** `@UseGuards(AdminGuard)` | `raffle-events/admin-raffle-events.controller.ts:32-33,48` |
| 32 | POST | `/admin/raffle-events/:id/draw` | **관리자** | 200 | **클래스** `@UseGuards(AdminGuard)` `@HttpCode(200)` | `raffle-events/admin-raffle-events.controller.ts:32-33,80-81` |
| 33 | GET | `/raffle-events` | **선택** | 200 | **클래스** `@OptionalAuth()` | `raffle-events/raffle-events.controller.ts:27-28,39` |
| 34 | GET | `/raffle-events/:id` | **선택** | 200 | **클래스** `@OptionalAuth()` | `raffle-events/raffle-events.controller.ts:27-28,73` |
| 35 | GET | `/raffle-events/:id/result` | **선택** | 200 | **클래스** `@OptionalAuth()` | `raffle-events/raffle-events.controller.ts:27-28,101` |
| 36 | POST | `/raffle-events/:id/entries` | **필요** | 201 | (전역) — `@Public`·`@OptionalAuth` **둘 다 없음이 곧 인증 요구** | `raffle-events/raffle-entries.controller.ts:22,35` |
| 37 | GET | `/me/entries` | **필요** | 200 | (전역) | `raffle-events/my-raffle-entries.controller.ts:27,39` |

> 번호가 37 까지 가지만 실제 라우트는 **28개**가 아니라 **37개**다 — 감사 지시가 언급한 최근 추가분(인출 2 + `-205` 조회 3 + 래플 응모 1)이 전부 포함돼 있다.

**가드 밖 (Nest 라우터가 아님)**

| 경로 | 인증 | 비고 |
|---|---|---|
| `/api/v1/docs` · `/api/v1/docs-json` | **없음 — 가드를 거치지 않는다** | `main.ts:39-43`. AUTH-03 참조. `auth-guard.e2e-spec.ts:252-260` 이 이 성질을 의도로 못박음 |

**인증 상태 분포**

| 상태 | 개수 | 목록 |
|---|---|---|
| 공개 `@Public()` | 6 | health, availability, wallet-nonce, sign-up, log-in, betting-events ×2 (클래스 1개로 2라우트) |
| 선택 `@OptionalAuth()` | 3 | raffle-events 목록·상세·결과 |
| **관리자** `@UseGuards(AdminGuard)` | 7 | admin/betting-events ×5, admin/raffle-events ×2 |
| 필요 (기본값) | 21 | 나머지 전부 |

**`@Public()` 판정 — 공개돼선 안 되는 것이 열려 있지 않다.** 6개 전부 비로그인 접근이 필수인 경로다(헬스체크·가입 흐름·공개 목록). **공개돼야 하는데 막힌 것도 없다** — `-179` 완료 기준 *"비로그인도 조회할 수 있다"* 는 #10·#11 로, 래플 목록은 #33~#35 로 충족된다.

**`@UseGuards(AdminGuard)` 누락 판정 — 없다.** 관리자 컨트롤러 2개 모두 **클래스 단위**로 붙어 있어(`admin-betting-events.controller.ts:40`, `admin-raffle-events.controller.ts:33`) 핸들러 하나를 빠뜨릴 구조적 여지가 없다. 지시가 지목한 두 파일을 한 줄씩 확인했고 7라우트 전부 커버된다. **`@Public()` 과 `AdminGuard` 가 같이 붙은 곳은 저장소에 없다**(grep 전수 확인) — 만약 생기더라도 `admin.guard.ts:31-39` 가 `request.user === undefined` 를 403 으로 처리해 안전하게 실패한다.

---

## 요약

| ID | 심각도 | 한 줄 |
|---|---|---|
| AUTH-01 | 🟠 | 조작된 논스 `exp` 로 비인증 `sign-up` 이 500 — `Invalid Date.toISOString()` 이 try 밖에서 던진다 |
| AUTH-02 | 🟠 | `scryptSync` 가 이벤트 루프를 블로킹 — 공개 로그인 + 레이트리밋 부재와 겹쳐 DoS 레버 |
| AUTH-03 | 🟡 | Swagger 가 환경 구분 없이 가드 밖에서 항상 열림 |
| AUTH-04 | 🟡 | `api_convention` §9-3 이 사실과 반대 — `TOKEN_EXPIRED` 는 던져지고 FE 분기도 살아 있다 |
| AUTH-05 | 🟡 | `modules/README.md` auth 절 전면 오류 — 경로 7개 중 일치 0, "쿠키" 서술이 정반대 |
| AUTH-06 | 🟡 | `ARCHITECTURE.md` 엔드포인트 표에 23개 누락, `@OptionalAuth` 상태가 표에 없음 |
| AUTH-07~11 | 🔵 | P2002 문자열 매칭 · JWT 하드닝 여지 · 클래스 `@Public` 되돌림 불가 · 테스트 공백 3 · 공개 모델 비대칭 |

**권한 우회(🔴)는 없다.** 전역 기본 잠금이 실제로 작동하고, `role` 을 토큰이 아니라 매 요청 DB 에서 읽어 강등·삭제·로그아웃이 즉시 반영되며, 관리자 7라우트가 클래스 단위 가드로 빠짐없이 덮여 있다. 비밀번호 비교·HMAC 비교 둘 다 상수 시간이고 계정 열거 방어(응답 + 시간 양쪽)도 되어 있다.

**실행하지 못한 검증** — 읽기 전용 제약으로 `pnpm test`·`pnpm lint`·서버 기동을 하지 않았다. AUTH-01 의 500 은 코드 경로 추적으로 확정했고 실제 HTTP 재현은 하지 않았다. AUTH-02 의 scrypt 소요 시간(60~100 ms)은 파라미터 기반 추정이며 실측이 아니다.
