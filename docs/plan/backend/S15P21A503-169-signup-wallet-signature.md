# [S15P21A503-169] 회원가입 API와 지갑 서명 검증 구현 — 작업 계획

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-169](https://ssafy.atlassian.net/browse/S15P21A503-169) [BE] 회원가입 API와 지갑 서명 검증 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-169-signup-wallet-signature` (`develop` 기준) |
| 담당 | 조은진 (BE) |
| 완료 기준 | Slice 0.1.4. 가입 요청에 동봉된 지갑 서명을 검증하고 계정과 지갑을 한 번에 생성한다. **지갑 주소는 소문자로 정규화해 저장하고 교체가 불가능하며, 비밀번호는 해시만 저장한다. 검증 실패 시 계정이 생성되지 않는다.** |
| 선행 | 168(논스 발급) 머지 완료 · 230(에러 계약) 완료 |

---

## 1. 왜 이 작업이 필요한가

### 168 이 낸 문제에 답을 받는 자리다

168 은 "이 문구에 서명해 보라" 는 **문제를 내는 것까지만** 했다. 답을 받아서 채점하는 곳이 없으면
지금까지 만든 것이 전부 무용지물이다.

```
① FE  → BE   "0xf39f… 로 가입하려 한다. 서명할 문구를 달라"
② BE  → FE   nonce · message · expiresAt                        ← 168 이 여기까지
③ FE  → 지갑  message 에 서명 요청 (MetaMask 창)
④ FE  → BE   가입 요청 + walletAddress + nonce + walletSignature   ← 이 티켓
⑤ BE         서명에서 주소를 복구해 대조 · 논스 유효성 확인          ← 이 티켓
⑥ BE         계정 생성 (비밀번호 해시 · 지갑 바인딩)                 ← 이 티켓
```

**채점하지 않으면 서명은 장식이다.** 서명을 검증하지 않은 채 `walletAddress` 를 그대로 저장하면
아무나 남의 지갑 주소로 가입할 수 있고, 그 계정으로 온체인 정산 결과를 가로챌 수 있다.
`users.walletAddress` 가 UNIQUE 이므로 **먼저 선점한 사람이 진짜 소유자의 가입을 영구히 막는다.**

### 가입은 되돌릴 수 없는 바인딩이다

ERD 주석이 못 박아 두었다 — *"가입 = 지갑 바인딩. UPDATE 금지는 애플리케이션에서 강제한다"*
(`be/prisma/schema.prisma:65`). 지갑 교체 API 가 없다는 뜻이고, **가입 시점의 검증이 유일한 관문**이다.
여기서 틀리면 고칠 방법이 DB 를 직접 만지는 것밖에 없다.

### 지금 막혀 있는 것

| 막힌 것 | 왜 |
|---|---|
| **170 (로그인)** | 검증할 `passwordHash` 를 만드는 곳이 169 다. 해시 포맷이 어긋나면 시드 유저까지 전부 로그인 불가 |
| **171 (세션·내 정보)** | 인증할 계정이 없다 |
| **FE 121·122 (가입 플로우)** | `SignupFlow.tsx` 에 `'signature'` 스텝이 이미 있고 목업 어댑터로 돌고 있다. 실서버가 없다 |
| **e2e 의 임시 컨트롤러** | `be/test/app.e2e-spec.ts:41` 이 *"운영 코드에는 아직 이런 예외가 없어서(169 회원가입이 첫 사례가 된다) 테스트에서만 붙인다"* 고 적어 두었다. 169 가 그 첫 사례다 |

---

## 2. 현재 상태

### 있는 것 — 대부분의 계약이 이미 코드로 확정돼 있다

| | 무엇 | 어디 |
|---|---|---|
| **논스 발급·문구 조립** | `computeChallengeMac` · `buildChallengeMessage` · `issueWalletChallenge` 가 export 돼 있다. 168 이 **169 가 import 하라고** 만든 것이다 | `be/src/modules/auth/wallet-challenge.ts` |
| **FE 요청 계약** | `POST /api/v1/auth/sign-up`, 바디 9필드, `walletAddress` 는 소문자로 보낸다 | `fe/src/features/auth/api/authApi.ts:120` |
| **FE 응답 계약** | `parseAuthUser` 가 `userId`·`nickname`·`walletAddress`(문자열) · `role`(`USER`\|`ADMIN`) 넷을 요구한다. 그 외 필드는 무시한다 | `authApi.ts:31` |
| **FE 에러 코드** | `AUTH_ERROR_CODES` 5개. 목업이 가입 경로에서 **5개를 전부 던진다** | `fe/.../model/types.ts:75` · `mockAuthAdapter.ts:137~172` |
| **비밀번호 해시 포맷** | `scrypt$N$r$p$salt$hash`, `N=16384 r=8 p=1 keyLength=64`, salt 16바이트, 인코딩 base64. *"169(회원가입)·170(로그인)이 같은 포맷을 쓴다"* 고 주석에 적혀 있다 | `be/prisma/seed.ts:63` |
| **에러 던지는 방법** | `AppException(code, status, message)`. 전역 필터가 봉투에 실어 내보낸다 | 230 |
| **ethers** | `6.17.0` 이 이미 `be` 의 **dependency** 다 (인덱서·관리자 전송이 쓴다). `verifyMessage` 에 새 의존성이 필요 없다 | `be/package.json` |
| **BigInt 직렬화** | `ResponseInterceptor` 가 bigint 를 문자열로 바꾼다. `users.id` 가 BigInt 라 이게 필요하다 | `response.interceptor.ts:10` |

> **`ERROR_CODES` 의 도메인 구획이 비어 있다.** 168 이 *"그 코드를 실제로 던지는 티켓이 자기 코드를
> 더한다"* 를 남기고 하나도 넣지 않았다. **169 가 첫 번째로 도메인 코드를 더하는 티켓이다.**

### 없는 것

- 서명을 검증하는 코드가 한 줄도 없다. `verifyMessage` 사용처가 `be/src` 전체에 0건이다.
- `be/src` 안에 비밀번호를 해시하는 코드가 없다. `scryptSync` 는 `be/prisma/seed.ts` 한 곳뿐이다.
- `prisma.user.create` 를 부르는 운영 코드가 없다 (시드 스크립트뿐).
- `auth` 모듈에 쓰기(write) 경로가 없다. 지금까지 전부 읽기·순수 계산이었다.

### ⚠️ 확인한 사실 — FE 는 아직 서명을 만들지 않는다

`fe/src` 전체에 `signMessage`·`personal_sign` 이 **0건**이다. `SignupWalletStep.tsx` 는 지갑 연결과
네트워크 전환까지만 구현돼 있고, `SignupFlow.tsx` 의 `'signature'` 스텝은 자리만 있다.

**즉 이 티켓은 실제 FE 와 왕복 검증할 수 없다.** 서명은 스크립트로 만들어 검증한다(§4).

---

## 3. 무엇을 할 것인가

### 3-1. 파일

```
be/src/modules/auth/
├── wallet-challenge.ts              수정  verifyWalletChallenge() 추가 (§3-3)
├── wallet-challenge.spec.ts         수정  검증 함수 테스트 추가
├── password.ts                      신규  scrypt 해시 (§3-4)
├── password.spec.ts                 신규  포맷 잠금 테스트
├── auth.service.ts                  수정  signUp() 추가
├── auth.service.spec.ts             수정  가입 분기 테스트 추가
├── auth.controller.ts               수정  POST sign-up 추가
└── dto/
    ├── sign-up.request.dto.ts       신규  요청 바디 9필드
    └── sign-up.response.dto.ts      신규  응답 4필드

be/src/common/errors/codes.ts        수정  도메인 코드 5개 추가 (§3-6)
be/prisma/seed.ts                    수정  자체 hashPassword 를 지우고 password.ts import (§3-4)
docs/ARCHITECTURE.md                 수정  엔드포인트 표 한 줄 + 에러 코드 표
```

**`auth.module.ts` 는 고치지 않는다.** `PrismaModule` 이 이미 import 돼 있고 `ConfigService` 는 전역이다.

### 3-2. 엔드포인트

```
POST /api/v1/auth/sign-up
  body {
    "loginId": "user06",  "password": "password1234!",  "nickname": "유저06",
    "address": "서울특별시 …",  "email": "u@example.com",  "phone": "010-…",
    "walletAddress": "0xf39f…2266",
    "nonce": "<random>.<exp>.<mac>",
    "walletSignature": "0x…130자"
  }

  201 { "success": true, "data": {
          "userId": "7", "nickname": "유저06",
          "walletAddress": "0xf39f…2266", "role": "USER" } }
```

**201 을 그대로 쓴다.** 168 은 `@HttpCode(200)` 으로 낮췄지만 여기는 **실제로 리소스를 만든다** —
Nest 의 POST 기본값이 맞다. FE `apiRequest` 는 `response.ok` 로 보므로 201 을 정상 처리한다.

응답에 **액세스 토큰을 넣지 않는다.** `authApi.signUp` 의 반환 타입이 `AuthUser` 이고 `LogInResult`
가 아니다 — FE 는 가입 후 로그인 화면으로 보낸다. 토큰 발급은 170 이다.

**`userId` 는 숫자 문자열이 된다.** `users.id` 가 BigInt 이고 `ResponseInterceptor` 가 문자열로 바꾸므로
`"7"` 같은 값이 나간다. FE 목업은 `'user_001'` 형식을 쓰지만(`mockAuthAdapter.ts:41`)
**`parseAuthUser` 는 `typeof === 'string'` 만 보므로 통과한다**(`authApi.ts:35`). 형식이 다른 것은
문제가 아니고, FE 도 이 값을 화면에 그대로 보여주지 않는다.

### 3-3. 검증 순서 — 이 순서여야 하는 이유가 있다

**168 이 만든 `wallet-challenge.ts` 에 `verifyWalletChallenge()` 를 더한다.** 새 파일로 빼지 않는다 —
논스 구분자 `.` 이 그 파일의 모듈 내부 상수(`NONCE_SEPARATOR`)라, 밖에서 쪼개려면 export 하거나
재선언해야 한다. **168 이 "구현이 두 벌이면 반드시 어긋난다" 고 경고한 형태가 정확히 그것이다.**
한 파일에 두면 발급과 검증이 마주 보게 되고, 168 의 두 함수는 **같은 파일 안에서 그대로 호출**되므로
재구현 위험이 애초에 없다. 파일은 160줄 → 250줄쯤이 된다.

```ts
export type ChallengeVerdict =
  | { ok: true }
  | { ok: false; reason: 'NONCE_EXPIRED' | 'SIGNATURE_INVALID' };

export function verifyWalletChallenge(
  secret: string, walletAddress: string, nonce: string,
  signature: string, now?: Date,
): ChallengeVerdict
```

| # | 하는 일 | 실패하면 |
|---|---|---|
| 1 | `nonce` 를 `.` 으로 쪼개 `random`·`exp`·`mac` 을 얻는다. 3조각이 아니거나 `exp` 가 정수가 아니면 실패 | `NONCE_EXPIRED` |
| 2 | `exp` 가 지났는지 본다 | `NONCE_EXPIRED` |
| 3 | 주장한 주소를 소문자로 맞추고 `buildChallengeMessage(address, nonce, new Date(exp*1000))` 로 **문구를 똑같이 다시 만든다** | — |
| 4 | `ethers.verifyMessage(message, signature)` 로 **서명자 주소를 복구**한다. 던지면 실패 | `SIGNATURE_INVALID` |
| 5 | 복구 주소(소문자) ≠ 주장 주소 → 실패 | `SIGNATURE_INVALID` |
| 6 | **복구한 주소**로 `computeChallengeMac` 을 다시 계산해 `timingSafeEqual` 로 `mac` 과 대조 | `NONCE_EXPIRED` |

**왜 4번 전에 3번이 필요한가.** `verifyMessage` 는 *문구 + 서명* 에서 주소를 복구한다. 문구를 모르면
복구가 불가능하므로, 문구를 먼저 조립해야 한다. 그래서 조립에 쓰는 주소는 **주장한 주소**일 수밖에
없고, 168 이 말한 *"복구한 주소로 대조하라"* 는 5·6번에서 지켜진다 — 5번이 통과한 뒤의 복구 주소는
주장 주소와 같은 값이므로, 6번의 `mac` 대조는 실질적으로 **복구된 주소**에 대한 것이다.

> **5번을 빼면 6번이 무의미해진다.** 주장 주소로만 대조하면 "이 서명을 누가 만들었는가" 를 아무도
> 묻지 않게 된다. 5번이 이 API 의 존재 이유다.

**1·2·6 이 `NONCE_EXPIRED` 로 뭉치는 이유.** FE 목업이 이 코드에 붙인 문구가
*"논스가 만료되었거나 올바르지 않습니다"* 다(`mockAuthAdapter.ts:168`) — 만료뿐 아니라 "올바르지
않은 논스" 를 포함하도록 이미 설계돼 있다. 위조·형식 오류·다른 주소에게 발급된 논스를 각각 다른
코드로 알려 주면 **공격자에게 어디까지 맞았는지 알려주는 셈**이기도 하다.

**`timingSafeEqual` 을 쓴다.** 길이가 다르면 던지므로 길이를 먼저 비교하고 같을 때만 부른다.

### 3-4. 비밀번호 해시 — 시드와 **같은 함수**를 쓴다 (문자 그대로)

`be/src/modules/auth/password.ts` 를 만들고 **`seed.ts` 가 그것을 import 한다.** 시드의 `SCRYPT`
상수와 `hashPassword` 는 지운다.

```
scrypt$16384$8$1$<base64 salt(16B)>$<base64 hash(64B)>
      N     r  p
```

**두 벌을 두지 않는 이유.** 이건 "두 곳이 우연히 같아야 하는" 종류의 계약이다. 어긋나도 에러가 나지
않고 **170 에서 시드 계정 6개가 전부 로그인 불가**로만 드러난다. 원인을 찾기 어려운 종류다.
한 함수로 만들면 어긋날 수가 없다.

| 옮기는 것 | 남기는 것 |
|---|---|
| `SCRYPT` 상수 · `hashPassword` → `password.ts` | `verifyPassword` 는 `seed.ts` 에 그대로 둔다 |

**`verifyPassword` 를 옮기지 않는다.** 시드에서는 자체 점검 한 곳(`seed.ts:221`)에만 쓰이고,
**서버 쪽에서 그것을 부르는 티켓은 170(로그인)이다.** 지금 `password.ts` 에 넣으면 `be/src` 안에
호출자가 없는 코드가 된다 — 170 이 자기 것으로 옮겨 오는 것이 맞다.

`password.spec.ts` 로 포맷을 잠근다(§4 #9·#10).

### 3-5. 계정 생성

```ts
await this.prisma.user.create({
  data: {
    loginId, passwordHash: hashPassword(password), nickname,
    walletAddress: walletAddress.toLowerCase(),   // 소문자 정규화 — 완료 기준
    address, email, phone,
    // role · pointBalance · mileageBalance 는 스키마 기본값(USER · 0 · 0)에 맡긴다
  },
});
```

- **검증(§3-3)을 전부 통과한 뒤에만 부른다.** "검증 실패 시 계정이 생성되지 않는다" 가 완료 기준이다.
- **트랜잭션을 쓰지 않는다.** `create` 한 번이고 단일 statement 는 그 자체로 원자적이다.
- **가입 시 재화를 지급하지 않는다.** 기본값 0 이다 (FE 목업도 `'0'` 이다).
- **`role` 을 요청에서 받지 않는다.** DTO 에 없으므로 `forbidNonWhitelisted` 가 400 으로 막는다 —
  받으면 아무나 `ADMIN` 으로 가입한다.
- **지갑 교체 경로를 만들지 않는다.** UPDATE 를 노출하는 엔드포인트가 없는 것으로 "교체 불가" 를
  강제한다 (ERD 주석의 요구).

**중복은 DB UNIQUE 로 판정한다.** `create` 를 감싸 Prisma `P2002` 를 잡고 `meta.target` 으로 어느
필드인지 가른다. 167 의 `availability` 는 참고값일 뿐이고 최종 판정은 여기다.

> `meta.target` 의 실제 값(필드명 배열인지 제약 이름인지)은 Prisma 7 + Postgres 조합에서 **실물로
> 확인한 뒤** 매핑한다(§4 #11). 만약 가려낼 수 없는 형태면, **에러 경로에서만** `findUnique` 세 번으로
> 사후 판별한다 — 정상 가입 경로에는 추가 쿼리가 붙지 않는다.

### 3-6. 에러 코드 — FE 의 `AUTH_ERROR_CODES` 를 그대로 쓴다

`codes.ts` 의 도메인 구획에 더한다. **이름을 새로 짓지 않는다.** 168 이 정리해 둔 대로 인증 도메인의
원본은 `fe/src/features/auth/model/types.ts` 다.

| 상황 | 코드 | HTTP |
|---|---|---|
| `loginId` 중복 | `USER_LOGIN_ID_DUPLICATED` | 409 |
| `nickname` 중복 | `USER_NICKNAME_DUPLICATED` | 409 |
| `walletAddress` 중복 | `WALLET_ALREADY_BOUND` | 409 |
| 논스 만료·형식 오류·`mac` 불일치 | `NONCE_EXPIRED` | 400 |
| 서명 복구 실패·복구 주소 불일치 | `SIGNATURE_INVALID` | 400 |
| DTO 검증 실패 | `VALIDATION_FAILED` | 400 (전역 파이프) |

HTTP 상태는 **FE 목업이 이미 쓰고 있는 값 그대로**다 (`mockAuthAdapter.ts:137~172`).

`codes.ts` 의 도메인 구획이 비어 있는 상태에서 **169 가 다섯 개를 한꺼번에 채운다.** 다섯 전부
169 가 실제로 던지는 코드이므로 168 이 남긴 *"던지는 티켓이 자기 코드를 더한다"* 에 어긋나지 않는다.
`ApiErrorBody` 의 Swagger `enum` 이 9 → 14개가 된다(§4 #17).

### 3-7. 요청 DTO 검증

FE `signupInformationValidation.ts` 와 스키마 컬럼 길이에 맞춘다. **서버가 클라이언트 검증을 믿지 않는다.**

| 필드 | 규칙 | 근거 |
|---|---|---|
| `loginId` | `@IsString` `@Length(1, 50)` | `VarChar(50)` · FE 50자 |
| `password` | `@IsString` `@MinLength(8)` `@Matches(/[A-Za-z]/)` `@Matches(/[0-9]/)` | FE "8자 이상 영문+숫자" |
| `nickname` | `@IsString` `@Length(1, 50)` | `VarChar(50)` |
| `address` | `@IsString` `@Length(1, 255)` | `VarChar(255)` |
| `email` | `@IsEmail` `@MaxLength(100)` | `VarChar(100)` |
| `phone` | `@IsString` `@Length(1, 20)` | `VarChar(20)` |
| `walletAddress` | `@IsEthereumAddress` | 168 의 요청 DTO 와 동일 |
| `nonce` | `@IsString` `@IsNotEmpty` | **형식 검사를 DTO 에 두지 않는다** — 논스 형식을 아는 곳을 `wallet-challenge.ts` 한 곳으로 유지한다 |
| `walletSignature` | `@IsString` `@IsNotEmpty` | 형식 판정은 `verifyMessage` 가 한다 |

**비밀번호에 최대 길이를 두지 않는다.** scrypt 는 입력 길이 제한이 없고, 저장되는 것은 항상 64바이트
해시다. `passwordHash` 컬럼은 `VarChar(255)` 이고 이 포맷의 출력은 약 145자로 고정이다.

**`passwordConfirmation` 을 받지 않는다.** FE 화면 검증용 필드이고 `SignUpRequest` 에도 없다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **정상 서명이 통과한다** | 유닛 — `issueWalletChallenge` 로 발급 → ethers `Wallet` 으로 `message` 서명 → `verifyWalletChallenge` 가 `ok: true` |
| 2 | **다른 지갑의 서명은 거부된다** | 유닛 — A 에게 발급한 논스에 B 가 서명 → `SIGNATURE_INVALID` |
| 3 | **문구를 바꾼 서명은 거부된다** | 유닛 — 한 글자 다른 문구에 서명 → `SIGNATURE_INVALID` |
| 4 | **만료된 논스는 거부된다** | 유닛 — `now` 를 6분 뒤로 주입 → `NONCE_EXPIRED` |
| 5 | **`exp` 를 미래로 위조하면 거부된다** | 유닛 — `exp` 만 키우고 `mac` 은 그대로 → `NONCE_EXPIRED` |
| 6 | **다른 시크릿으로 만든 논스는 거부된다** | 유닛 — `mac` 을 다른 키로 계산 → `NONCE_EXPIRED` |
| 7 | 형식이 깨진 논스는 거부된다 | 유닛 — 조각 2개·`exp` 가 문자 → `NONCE_EXPIRED` |
| 8 | 체크섬 표기 주소로 가입해도 통과한다 | 유닛 — `0xF39F…` 로 요청 → `ok: true`, 저장은 소문자 |
| 9 | **해시 포맷이 시드와 같다** | 유닛 — `hashPassword` 출력이 `scrypt$16384$8$1$…$…` 6조각, salt 16B · hash 64B, 매번 salt 가 다름 |
| 10 | **시드가 만든 해시를 같은 파라미터로 재현할 수 있다** | 유닛 — `seed.ts` 의 `verifyPassword` 와 동일한 로직으로 재계산해 일치 (170 이 할 일을 미리 재현) |
| 11 | **P2002 를 필드별로 가를 수 있다** | 실서버 — 시드 DB 에 `user01` 아이디 / `유저01` 닉네임 / 시드 지갑주소로 각각 가입 시도 → 세 코드가 정확히 갈리는지. `meta.target` 실물 확인 |
| 12 | **검증 실패 시 계정이 생성되지 않는다** | 실서버 — 잘못된 서명으로 가입 시도 후 `SELECT count(*) FROM users` 가 그대로인지 |
| 13 | 정상 가입이 201 이다 | 실서버 — 논스 발급 → ethers 로 서명 → 가입 → 응답 4필드 · DB 에 소문자 주소 저장 확인 |
| 14 | 비밀번호 평문이 어디에도 남지 않는다 | 실서버 — `users.passwordHash` 조회 · 서버 로그에 평문 없음 |
| 15 | `role` 을 요청에 넣으면 400 이다 | 실서버 — `{"role":"ADMIN", …}` → `VALIDATION_FAILED` |
| 16 | 짧은 비밀번호가 400 이다 | 실서버 — `"pw1"` → `details[0].field === 'password'` |
| 17 | Swagger 에 5개 코드가 뜬다 | `/api/v1/docs-json` 의 `ApiErrorBody.code` enum 이 9 → 14개인지 |
| 18 | 회귀 없음 | `pnpm test` · `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **MR 직전 각각 한 번** |

> **1~8 을 순수 함수 유닛으로 잡는 이유.** 서명 검증은 **바이트가 하나만 달라도 실패**한다.
> 실패했을 때 "서명이 틀린 건지 내 코드가 틀린 건지" 를 구분할 수 있어야 한다. `wallet-challenge.ts`
> 가 Nest 의존이 없는 순수 함수이므로 서명까지 포함해 유닛에서 전부 돌릴 수 있다.
>
> **e2e 를 새로 만들지 않는다.** 가입 e2e 는 실 DB 가 필요한데 `be/test/jest-e2e.json` 환경은
> `.env.test` 기반이고 CI 의 DB 유무가 확인되지 않았다. 대신 11~16 을 **실서버 + 시드 DB** 로 돌리고
> 결과를 결과 문서에 싣는다. 168 과 같은 방식이다.

---

## 5. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **`computeChallengeMac`·`buildChallengeMessage` 재구현** | 서명 검증은 한 바이트만 달라도 실패한다. 168 이 이 두 함수를 export 한 목적이 그것이다. **그대로 import 한다** |
| **JWT·액세스 토큰 발급** | 170 의 몫이다. `authApi.signUp` 의 반환 타입이 `AuthUser` 라 FE 도 토큰을 기대하지 않는다. `JWT_SECRET` 을 건드리지 않는다 |
| **`verifyPassword` 구현** | 검증하는 티켓(170)이 더한다. 169 는 던지는 쪽이 아니다 |
| **세션·내 정보 엔드포인트** | 171 의 몫 |
| **지갑 교체·해제 API** | ERD 가 UPDATE 금지를 명시했다. 만들지 않는 것으로 강제한다 |
| **논스 일회용 저장소 (DB·Redis)** | 168 이 stateless 를 선택했고 그 대가를 문서에 적었다. 되돌리려면 168 을 다시 여는 별도 티켓이다. 실질 피해는 `walletAddress` UNIQUE 가 막는다 |
| **레이트 리밋** | 저장소에 장치가 없다. 167·168 이 남긴 같은 성격의 항목과 함께 결과 문서에 위험으로 적는다 |
| **이메일·전화번호 인증** | ERD 주석이 *"연락처 성격이라 인증·UNIQUE 없음"* 이라고 못 박았다 |
| **FE 파일 수정** | 코드 이름·HTTP 상태·요청/응답 형태를 전부 FE 에 맞춘다. 고칠 이유가 없다 (168 이 잘못된 접두사 규약을 치워 둔 덕이다) |
| **`users` 모듈 신설** | 가입은 인증 도메인의 일이고 `auth` 모듈에 이미 자리가 있다. 조회 화면(171)이 생길 때 판단할 일이다 |
| **`auth.module.ts` 수정** | `PrismaModule` 이 이미 있고 `ConfigService` 는 전역이다 |
| **167 의 `availability` 변경** | 참고값이라는 성격이 그대로다. 169 가 최종 판정을 맡는 것이 원래 설계다 |

---

## 6. 커밋 계획 (실행 전 다시 허락을 받는다)

| # | 메시지 | 담을 것 |
|---|---|---|
| 1 | `docs: [S15P21A503-169] 회원가입·지갑 서명 검증 작업 계획 추가` | 이 문서 |
| 2 | `feat: [S15P21A503-169] 회원가입 API와 지갑 서명 검증 구현` | `be/src/modules/auth/**` · `be/src/common/errors/codes.ts` |
| 3 | `refactor: [S15P21A503-169] 시드 비밀번호 해시를 auth 모듈과 공유` | `be/prisma/seed.ts` |
| 4 | `docs: [S15P21A503-169] 엔드포인트·에러 코드 표 갱신` | `docs/ARCHITECTURE.md` |
| 5 | `docs: [S15P21A503-169] 회원가입·지갑 서명 검증 결과 문서 추가` | `docs/result/backend/S15P21A503-169-signup-wallet-signature.md` |

3 번을 분리하는 이유 — 시드 스크립트는 이 티켓의 기능이 아니라 **중복 제거**다. 되돌릴 때 단위가 다르다.

---

## 7. 확인 과정에서 정해진 것

착수 전 세 가지를 물었고 답을 받았다. 결정과 근거를 남긴다.

### ① 에러 코드는 5개다 — 확정

지시는 *"FE 의 `AUTH_ERROR_CODES` 3개를 그대로 (`WALLET_ALREADY_BOUND`·`SIGNATURE_INVALID`·`NONCE_EXPIRED`)"*
였다. **따져 보니 169 가 던져야 할 코드가 5개다.** `AUTH_ERROR_CODES` 는 원래 5개이고, 나머지 둘도
가입 경로에서만 발생한다.

| 근거 | 내용 |
|---|---|
| FE 목업 | `mockAuthAdapter.signUp` 이 **5개를 전부 던진다.** `USER_LOGIN_ID_DUPLICATED`(409)·`USER_NICKNAME_DUPLICATED`(409) 가 가입의 첫 두 분기다 |
| 167 결과 문서 §5 ③ | *"169 가 던져야 할 `USER_LOGIN_ID_DUPLICATED`(409)"* — 이미 169 몫으로 배정돼 있었다 |
| e2e 임시 컨트롤러 | `app.e2e-spec.ts:41` 이 `USER_LOGIN_ID_DUPLICATED` 를 예시로 쓰며 *"169 회원가입이 첫 사례가 된다"* 고 적어 두었다 |
| 다른 데서 던질 곳이 없다 | 167 의 `availability` 는 200 에 `available: false` 로 답한다. `loginId`·`nickname` 중복을 **에러로 던지는 API 는 가입뿐**이다 |

**지시의 취지는 5개여도 그대로 지켜진다.** 다섯 이름 전부 FE 가 이미 확정해 머지한 것이라 새로 짓는
이름이 없고, FE 파일을 고칠 일도 없다.

3개만 넣었다면 아이디·닉네임 중복이 공통 `CONFLICT` 같은 코드로 나가고, **FE 가 이미 확정해 둔 계약과
어긋난다.** 담당자 판단: *"이미 만들어둔 분기가 죽는 건 좀 그렇지. 5개로 가자."*

> ⚠️ **정확히 적는다 — 화면 컴포넌트의 분기는 아직 없다.** `fe/src` 를 다시 훑어 확인했다.
> `AUTH_ERROR_CODES` 를 참조하는 곳은 `types.ts`(정의)와 `mockAuthAdapter.ts`(던지는 쪽) 둘뿐이고,
> 가입 제출 UI(122)는 미구현이다(`SignupFlow.tsx` 의 `'signature'` 스텝이 *"이 단계의 기능은 후속
> 작업에서 연결됩니다"* 자리표시자다). **죽는 것은 "이미 있는 분기" 가 아니라, 122 가 목업 계약대로
> 만들 분기가 `http` 어댑터로 바꾸는 순간 안 맞게 되는 것이다.** 논거의 방향은 같지만 사실관계를
> 부풀리지 않는다.

**→ §3-6 의 5개로 진행한다.**

### ② 시드의 해시 함수를 공유한다 — 확정

`hashPassword` 를 `be/src/modules/auth/password.ts` 한 곳에 두고 **`seed.ts` 가 import 한다.**

담당자 판단: *"hashPassword 는 나도 같이 써야 나중에 로그인할 때 문제 안 생기니까 그게 더 낫다.
seed 는 로그인 만들기 전에 내가 만든 거니까 고쳐도 상관없다."*

CLAUDE.md 2-3(최소 변경)에서 살짝 벗어나 `be/prisma/seed.ts` 를 연다. 그 값어치가 있다고 본 이유는
**포맷 불일치가 조용히 실패하기 때문**이다 — 어긋나도 에러가 나지 않고 170 에서 "시드 계정 로그인이
안 되는데 왜인지 모르겠다" 로만 드러난다. 한 함수면 어긋날 수가 없다.

`verifyPassword` 는 옮기지 않는다(§3-4). 커밋은 `refactor:` 로 분리한다(§6 커밋 3).

**→ §3-4 대로 진행한다.**

### ③ 검증 함수를 `wallet-challenge.ts` 에 넣는다 — 확정

지시는 *"`computeChallengeMac`·`buildChallengeMessage` 를 그대로 import 하라"* 였고 그대로 따른다.
갈렸던 것은 **import 하는 쪽을 어디에 두느냐**였다.

새 파일(`wallet-signature.ts`)에 두면 논스 구분자 `.` 을 아는 곳이 두 파일이 된다 —
`NONCE_SEPARATOR` 가 `wallet-challenge.ts` 의 모듈 내부 상수라 export 하거나 재선언해야 한다.
**168 이 경고한 "구현이 두 벌" 이 정확히 이 형태다.**

담당자 판단: *"168 도 내가 만든 거라 이 부분 수정을 해도 될 듯."*

**→ §3-3 대로 `wallet-challenge.ts` 에 `verifyWalletChallenge()` 를 더한다.** 파일이 160줄 →
250줄쯤으로 커지지만 응집도가 맞는 쪽이다.

---

## 8. FE 계약 대조 — 착수 직전 최종 확인

구현 전 `fe/src` 를 다시 훑어 **어긋나는 곳이 있는지** 확인했다. **막는 것은 없다.**

### 맞은 것

| 확인 | 결과 |
|---|---|
| 경로 | `POST ${AUTH}/sign-up` → `/api/v1/auth/sign-up` ✅ (`authApi.ts:120`) |
| 요청 필드 | `SignUpRequest` 9필드가 §3-2 와 일치. `walletAddress` 를 FE 가 소문자로 보낸다 ✅ |
| 응답 필드 | `parseAuthUser` 가 요구하는 넷(`userId`·`nickname`·`walletAddress`·`role`)뿐. 그 외는 무시된다 ✅ |
| 상태 코드 | `apiRequest` 가 `response.ok` 로 판정한다. **201 을 정상 처리한다** ✅ (`client.ts:97`) |
| 에러 봉투 | `ApiFailure.error.code` 가 `string` 으로 열려 있다. 도메인 코드 5개를 그대로 받는다 ✅ (`app/types.ts:44`) |
| 에러 상태 | 목업이 쓰는 409/409/409/400/400 을 그대로 맞춘다 ✅ |
| 비밀번호 규칙 | 목업 비밀번호 `'password1'` 이 §3-7 규칙(8자↑·영문·숫자)을 통과한다 ✅ |
| `userId` 형식 | 숫자 문자열이어도 파서를 통과한다 ✅ (§3-2) |
| 서명 구현 | `fe/src` 에 `signMessage`·`personal_sign` **0건**. 문구 형식을 검사하는 코드가 없다 ✅ |
| FE 테스트 | `fe/src` 에 테스트 파일이 **0건**. 깨질 픽스처가 없다 ✅ |

**→ FE 파일을 한 개도 고치지 않는다.**

### 보고만 하고 고치지 않는 것 — FE 영역의 낡은 주석 2건

CLAUDE.md 3번(*다른 파트의 영역을 요청 없이 건드리지 않는다*)에 따라 **지적만 하고 손대지 않는다.**
둘 다 **주석이고 동작에 영향이 없다.**

| # | 위치 | 무엇이 낡았나 |
|---|---|---|
| 1 | `fe/.../model/types.ts:73` | *"백엔드가 확정한 접두사를 따른다. 아이디·닉네임 중복은 `USER_` 접두사가 새로 배정됐고, 나머지 셋은 A트랙 기존 접두사다"* — **168 이 그 접두사 규약을 합의 근거 없음으로 지웠다.** 다만 **코드 이름 다섯 개는 그대로 쓰므로** 이 주석이 틀렸다는 것 외에 영향은 없다 |
| 2 | `fe/.../adapters/authAdapterPort.ts:22` | *"지갑 소유권 검증용 **일회용** 논스"* — 168 은 stateless 라 일회용을 강제하지 않는다. 같은 저장소의 `types.ts:62` 는 *"저장소가 없어 일회용을 강제하지는 않는다"* 로 정확히 적혀 있다. **FE 파일 두 개의 서술이 서로 다르다** |

결과 문서에 옮겨 적고 FE 담당자에게 공유한다.

---

> ✅ **세 건 확정 + FE 대조 완료. 구현에 들어간다.**
