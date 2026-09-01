# [S15P21A503-169] 회원가입 API와 지갑 서명 검증 구현 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-169](https://ssafy.atlassian.net/browse/S15P21A503-169) [BE] 회원가입 API와 지갑 서명 검증 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-169-signup-wallet-signature` |
| 계획서 | [`docs/plan/backend/S15P21A503-169-signup-wallet-signature.md`](../../plan/backend/S15P21A503-169-signup-wallet-signature.md) |
| 결과 | `POST /api/v1/auth/sign-up` 이 동작한다. **서명에서 주소를 복구해 대조한 뒤에만** 계정을 만든다. 168 이 낸 챌린지의 채점자가 생겼고, `ERROR_CODES` 에 **도메인 코드가 처음으로** 5개 들어갔다. |

---

## §0. 개념 정리

| 말 | 뜻 |
|---|---|
| **서명 복구(recover)** | 서명과 원문을 알면 **서명한 사람의 주소를 계산해 낼 수 있다.** 개인키 없이는 그 주소가 나오는 서명을 만들 수 없다 |
| **논스(nonce)** | 168 이 발급한 `<random>.<exp>.<mac>` 문자열. 서버가 저장하지 않고 논스 자체가 발급 근거를 들고 다닌다 |
| **HMAC / mac** | 비밀키로 만든 위조 방지 태그. 키를 모르면 같은 값을 만들 수 없다 |
| **scrypt** | 비밀번호 해시 알고리즘. 메모리를 많이 요구해서 GPU 병렬 무차별 대입이 어렵다 |
| **salt** | 해시할 때 섞는 계정마다 다른 무작위 값. 같은 비밀번호라도 해시가 달라진다 |
| **P2002** | Prisma 가 UNIQUE 제약 위반에 붙이는 오류 코드 |
| **EIP-55** | 이더리움 주소의 대소문자 체크섬 표기. `0xAbC…` 와 `0xabc…` 는 **같은 주소**다 |

### 왜 서명을 검증해야 하는가

가입할 때 유저가 `walletAddress` 를 자기 것이라고 주장한다. **그 말을 그대로 믿고 저장하면
아무나 남의 지갑으로 가입할 수 있다.** 그 계정으로 온체인 정산 결과를 가로챌 수 있고,
`users.walletAddress` 가 UNIQUE 라 **먼저 선점한 사람이 진짜 소유자의 가입을 영구히 막는다.**

게다가 가입은 되돌릴 수 없다 — ERD 가 *"가입 = 지갑 바인딩. UPDATE 금지"* 를 명시했다.
지갑 교체 API 가 없으므로 **가입 시점의 검증이 유일한 관문**이다.

```
① FE → BE   "0xf39f… 로 가입하려 한다. 서명할 문구를 달라"
② BE → FE   nonce · message · expiresAt                        ← 168
③ FE → 지갑  message 에 서명 요청 (MetaMask 창)
④ FE → BE   가입 요청 + walletAddress + nonce + walletSignature   ← 이 티켓
⑤ BE        서명에서 주소를 복구해 대조 · 논스 유효성 확인          ← 이 티켓
⑥ BE        계정 생성 (비밀번호 해시 · 지갑 바인딩)                 ← 이 티켓
```

---

## §1. 무엇이 어디에 생겼나

```
be/src/modules/auth/
├── wallet-challenge.ts           수정  verifyWalletChallenge() 추가 — 168 파일에 검증을 나란히
├── wallet-challenge.spec.ts      수정  서명 왕복 테스트 15건 추가
├── password.ts                   신규  scrypt 해시 (시드와 공유)
├── password.spec.ts              신규  포맷 잠금 8건
├── auth.service.ts               수정  signUp() · P2002 → 도메인 코드 변환
├── auth.service.spec.ts          수정  가입 분기 테스트 17건 추가
├── auth.controller.ts            수정  POST sign-up
└── dto/
    ├── sign-up.request.dto.ts    신규  요청 9필드
    └── sign-up.response.dto.ts   신규  응답 4필드

be/src/common/errors/codes.ts     수정  인증 도메인 코드 5개 (도메인 구획의 첫 입주자)
be/prisma/seed.ts                 수정  자체 hashPassword 삭제 → password.ts import
docs/ARCHITECTURE.md              수정  엔드포인트 한 줄 + 인증 도메인 코드 표
```

**`auth.module.ts` 를 고치지 않았다.** `PrismaModule` 이 이미 import 돼 있고 `ConfigService` 는 전역이다.

### 계약

**하나도 내가 정하지 않았다.** FE 가 210 번에서 코드로 확정해 머지해 뒀고 거기 맞췄다.
착수 직전 `fe/src` 를 다시 훑어 어긋나는 곳이 없는지 확인했다(§4).

```
POST /api/v1/auth/sign-up
  { loginId, password, nickname, address, email, phone,
    walletAddress, nonce, walletSignature }

201 { "success": true, "data": {
        "userId": "7", "nickname": "유저06",
        "walletAddress": "0x14dc…9955", "role": "USER" } }
```

| 근거 | 내용 |
|---|---|
| `authApi.ts:120` | `POST ${AUTH}/sign-up` · `walletAddress` 를 **소문자로** 보낸다 |
| `authApi.ts:31` | `parseAuthUser` 가 `userId`·`nickname`·`walletAddress`·`role` 넷을 요구한다 |
| `types.ts:75` | `AUTH_ERROR_CODES` 5개 |
| `mockAuthAdapter.ts:137~172` | 가입 경로가 5개를 전부 던진다. 409/409/409/400/400 |

---

## §2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 검증 순서에 이유가 있다

`wallet-challenge.ts` 에 `verifyWalletChallenge()` 를 더했다. **168 이 만든 파일을 열었다** —
새 파일로 빼면 논스 구분자 `.` 을 아는 곳이 두 개가 된다(`NONCE_SEPARATOR` 가 모듈 내부 상수다).
168 이 *"구현이 두 벌이면 반드시 어긋난다"* 고 경고한 형태가 정확히 그것이다.

```
1. 논스를 random·exp·mac 으로 쪼갠다     형식이 깨졌으면  → NONCE_EXPIRED
2. exp 가 지났는지 본다                                  → NONCE_EXPIRED
3. buildChallengeMessage 로 문구를 다시 만든다
4. verifyMessage 로 서명자 주소를 복구한다  복구 실패     → SIGNATURE_INVALID
5. 복구 주소 ≠ 주장 주소                                 → SIGNATURE_INVALID
6. 복구한 주소로 mac 재계산해 대조          불일치       → NONCE_EXPIRED
```

**3번이 4번보다 앞인 것은 피할 수 없다.** `verifyMessage` 는 *문구 + 서명* 에서 주소를 복구하므로
문구를 모르면 복구 자체가 안 된다. 그래서 문구 조립에 쓰는 주소는 **주장한 주소**일 수밖에 없다.

168 은 *"복구한 주소로 mac 을 대조하라"* 고 적어 뒀는데, 위 순서가 그것을 지킨다 — **5번을 통과한
뒤의 복구 주소는 주장 주소와 같은 값**이므로 6번의 대조는 실질적으로 복구된 주소에 대한 것이다.

> **5번이 이 API 의 존재 이유다.** 빼면 "이 서명을 누가 만들었는가" 를 아무도 묻지 않게 되고,
> 6번도 클라이언트가 부른 값끼리 맞춰 보는 셈이 되어 무의미해진다.

`mac` 비교는 `timingSafeEqual` 로 한다. 길이가 다르면 던지므로 길이를 먼저 보고 같을 때만 부른다.

### 2-2. 실패 사유를 두 코드로만 나눈 것은 의도다

| 상황 | 코드 |
|---|---|
| 만료 · 형식 오류 · 위조 · **다른 주소에게 발급된 논스** | `NONCE_EXPIRED` |
| 서명 복구 실패 · 복구 주소 불일치 | `SIGNATURE_INVALID` |

사유를 더 잘게 나눠 알려 주면 **공격자에게 어디까지 맞았는지 알려주는 셈**이다. FE 도 이 코드에
*"논스가 만료되었거나 올바르지 않습니다"* 를 붙여 두어 "올바르지 않은 논스" 를 포함하도록 설계돼 있다.

### 2-3. 비밀번호 해시를 시드와 **한 함수로 합쳤다**

`be/src/modules/auth/password.ts` 를 만들고 `be/prisma/seed.ts` 가 그것을 import 한다.
시드에 있던 `SCRYPT` 상수와 `hashPassword` 복사본은 지웠다.

```
scrypt$16384$8$1$<base64 salt(16B)>$<base64 hash(64B)>
       N     r p
```

**파라미터를 해시와 함께 저장한다.** 나중에 강도를 올려도 그 전에 가입한 사람의 해시를 검증할 수
있어야 하기 때문이다. 코드 상수로만 두면 값을 바꾸는 순간 기존 유저가 전부 로그인 불가가 된다.

> **왜 복사본을 두지 않았나.** 이건 "두 곳이 우연히 같아야 하는" 종류의 계약이다. 어긋나도
> **에러가 나지 않는다** — 가입은 성공하고 170(로그인)에서 "시드 계정이 하나도 안 붙는다" 로만
> 드러난다. 한 함수를 공유하면 어긋날 수가 없다. CLAUDE.md 2-3(최소 변경)에서 살짝 벗어나
> 남의 티켓 파일(156)을 열었지만, 담당자가 같고 값어치가 크다고 판단했다. 커밋도 분리했다.

**`verifyPassword` 는 만들지 않았다.** 그것을 부르는 티켓은 170 이다. 지금 넣으면 `be/src` 안에
호출자가 없는 코드가 된다. 시드는 자체 점검용으로 자기 파일에 하나 갖고 있고, 그대로 뒀다.

### 2-4. `meta.target` 은 존재하지 않았다 — 실물을 보고 고쳤다

중복 판정은 **DB UNIQUE 가 한다.** 167 의 `availability` 로 미리 물어봤더라도 그 사이에 다른
사람이 가입할 수 있어 사전 조회로는 경합을 막지 못한다. 그래서 조회 없이 넣어 보고 `P2002` 를
잡아 사유를 가른다 — **정상 가입 경로에 추가 쿼리가 없다.**

계획서는 *"`meta.target` 으로 필드를 가른다"* 였다. **실서버에서 처음 돌렸을 때 세 케이스가 전부
뭉뚱그린 `CONFLICT` 로 나왔다.** 찍어 보니 그 필드가 아예 없었다.

```jsonc
{ "modelName": "User",
  "driverAdapterError": { "cause": {
      "originalCode": "23505",
      "originalMessage": "duplicate key value violates unique constraint \"users_loginId_key\"",
      "constraint": { "fields": ["\"loginId\""] } } } }   // 따옴표가 값 안에 들어 있다
```

드라이버 어댑터(`@prisma/adapter-pg`)를 쓰면 Prisma 가 Postgres 오류를 그대로 감싸서 넘긴다.

**구조를 경로로 파고들지 않고 `meta` 전체를 문자열로 눌러 컬럼 이름이 들어 있는지만 본다.**
경로로 파면 어댑터를 바꾸거나 Prisma 를 올릴 때 조용히 `null` 이 되고, 그러면 중복 안내가 전부
`CONFLICT` 로 퇴화한다 — **에러 경로라 아무도 눈치채지 못한다.** 문자열 검사는 `target` 이 있는
형태(`['loginId']` · `'users_loginId_key'`)도 같은 방법으로 걸린다.

세 컬럼 이름이 서로의 부분 문자열이 아니고 `modelName` 같은 다른 값과도 겹치지 않아 오탐이 없다.
못 가려내면 `CONFLICT`(409)로 낸다 — 500 보다 사실에 가깝다.

### 2-5. 저장하지 않는 것들

```ts
data: { loginId, passwordHash: hashPassword(password), nickname,
        walletAddress: walletAddress.toLowerCase(), address, email, phone }
```

| 안 넣은 것 | 왜 |
|---|---|
| `role` | **DTO 에도 없다.** 받았다면 아무나 `ADMIN` 으로 가입한다. 스키마 기본값 `USER` 에 맡긴다 |
| `pointBalance` · `mileageBalance` | 가입 시 재화를 지급하지 않는다. 기본값 0 (FE 목업도 `'0'`) |

DTO 에 없는 필드는 전역 `ValidationPipe` 의 `forbidNonWhitelisted` 가 400 으로 막는다 —
`{"role":"ADMIN"}` 을 끼워 넣으면 거부되는 것을 실물로 확인했다(§3).

**주소는 소문자로 저장한다.** 섞인 채로 저장하면 같은 지갑이 UNIQUE 를 두 번 통과해
**두 계정이 같은 지갑을 갖게 된다.**

**트랜잭션을 쓰지 않았다.** 쓰기가 `user.create` 한 번뿐이고 단일 statement 는 그 자체로 원자적이다.

### 2-6. 응답을 펼치지 않고 하나씩 옮긴다

```ts
// ✗ return { ...user, userId: user.id.toString() };
// ✓ return { userId: user.id.toString(), nickname, walletAddress, role };
```

처음에 `...user` 로 썼다가 **유닛 테스트가 잡았다.** `id`(BigInt)가 응답에 섞이는데,
`ResponseInterceptor` 가 bigint 를 문자열로 바꿔 주므로 **에러 없이 조용히 나간다** —
문서에 없는 필드가 응답에 생긴다. FE 는 모르는 필드를 무시하므로 화면도 안 깨진다.

### 2-7. 201 이다 — 168 과 반대인 이유

168 은 `@HttpCode(200)` 으로 낮췄다. **아무것도 만들지 않기 때문**이었다.
가입은 실제로 유저를 만든다. Nest 의 POST 기본값 201 이 맞다.

FE `apiRequest` 는 `response.ok` 로 판정하므로 201 을 정상 처리한다(`client.ts:97`).

### 2-8. `ERROR_CODES` 의 도메인 구획에 처음 값이 들어갔다

168 이 *"그 코드를 실제로 던지는 티켓이 자기 코드를 더한다"* 를 남기고 비워 뒀던 자리다.
다섯 전부 169 가 실제로 던진다. Swagger `enum` 이 9 → 14개가 됐다(§3).

이름은 **FE 의 `AUTH_ERROR_CODES` 그대로**다. 168 이 합의 없는 접두사 규약을 치워 둔 덕에
`WALLET_NONCE_EXPIRED` 같은 이름으로 바꿔 부르며 FE 파일을 고치러 갈 이유가 없었다.

> **계획 단계에서 지시와 어긋나는 점을 발견해 확인받았다.** 지시는 3개였는데, 아이디·닉네임 중복을
> **에러로 던지는 API 는 가입뿐**이다(167 은 200 에 `available:false` 로 답한다). 167 결과 문서
> §5 ③ 과 `app.e2e-spec.ts:41` 이 이미 `USER_LOGIN_ID_DUPLICATED` 를 169 몫으로 적어 두고 있었다.
> 다섯 다 FE 가 확정한 이름이라 지시의 취지("FE 것을 그대로 · FE 파일 무수정")는 그대로 지켜진다.

---

## §3. 검증 결과

### 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ be · shared 통과 |
| `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |
| `pnpm test` | ✅ shared 50 · be 단위 **142** · e2e 19 통과 (`8 todo` 는 인덱서 기존 항목) |
| `pnpm depcruise` | ✅ 위반 없음 (94 modules · 260 dependencies) |
| `pnpm seed` | ✅ 공유 `hashPassword` 로 시드 6계정 생성. 시드 자체 점검(`verifyPassword(hash(...))`)도 통과 |

be 단위 테스트가 102 → **142** 로 늘었다 (서명 왕복 15 · 해시 8 · 가입 17).

> **환경 특이사항.** 셸 기본 `node` 가 v24 다. 프로젝트는 Node 22 고정(`.nvmrc`·`engines`)이라
> `fnm` 의 v22.23.2 로 실행했다. 168 이 남긴 것과 같은 항목이다.
>
> `nest start --watch` 가 Windows 에서 재시작 때 포트 3000 을 놓지 않아 `EADDRINUSE` 로 죽는다.
> 실서버 검증은 `pnpm --filter be build` 후 `node dist/main` 으로 한 번만 띄워서 했다.
> **이 티켓과 무관한 기존 환경 문제**지만 다음 사람이 같은 것을 겪는다.

### 유닛 테스트가 잠근 것

**서명 검증은 바이트가 하나만 달라도 실패한다.** 목으로는 확인하려는 것이 사라지므로
**실제 개인키로 진짜 서명을 만들어 왕복**시켰다. 덕분에 실서버 없이 전 경로를 돌린다.

| 확인 | 왜 |
|---|---|
| 정상 서명이 통과한다 | 기본 왕복 |
| 주장 주소가 체크섬 표기여도 통과한다 | FE 가 소문자로 보내지만 서버가 의존하면 안 된다 |
| **다른 지갑이 서명하면 거부** | **이게 이 API 의 존재 이유다.** 깨지면 아무나 남의 주소로 가입한다 |
| 다른 문구에 서명하면 거부 | 주워 온 서명 재사용을 막는다 |
| 서명이 hex 가 아니면 거부 | `verifyMessage` 가 던지는 경로 |
| 만료된 논스 거부 (6분 뒤 주입) | |
| **`exp` 를 미래로 위조하면 거부** | 만료를 무기한 미룰 수 없다 |
| 다른 시크릿으로 만든 논스 거부 | HMAC 이 실제로 키에 의존한다 |
| **다른 주소에게 발급된 논스 거부** | A 의 논스를 B 가 자기 서명과 함께 못 쓴다 |
| 형식이 깨진 논스 5종 거부 | 조각 2·4개 · 빈 문자열 · `exp` 가 문자 · `exp` 가 빈 값 |
| 해시가 `scrypt$16384$8$1$…` 6조각 · salt 16B · hash 64B | 170 이 이 포맷을 파싱한다 |
| 같은 비밀번호도 매번 다른 해시 | salt 가 고정이면 레인보우 테이블이 통한다 |
| **시드의 `verifyPassword` 로직으로 재현된다** | 170 이 169·시드 해시를 같은 코드로 검증할 수 있다 |
| 검증 실패 시 `create` 미호출 | **완료 기준** |
| 저장 데이터에 평문 없음 · 주소 소문자 · `role` 없음 | §2-5 |
| P2002 → 도메인 코드 (meta 3가지 모양 × 3필드) | §2-4 |
| UNIQUE 위반이 아닌 오류는 그대로 올라간다 | 진짜 장애가 409 로 위장되면 안 된다 |

### 서버를 띄워 실제로 호출했다

`pnpm infra:up` + `pnpm seed` 상태에서 20건을 확인했다. **전부 통과.**
프론트가 할 일(논스 요청 → ethers 로 서명 → 가입)을 그대로 하는 스크립트로 돌렸다.

```
[1] 정상 가입          201 · 봉투 · 응답 필드 정확히 넷 · userId 문자열 · role USER · 주소 소문자
[2] 체크섬 표기 주소    201 · 저장은 소문자
[3] 중복               user01 아이디 → USER_LOGIN_ID_DUPLICATED (409)
                       유저01 닉네임 → USER_NICKNAME_DUPLICATED (409)
                       시드 지갑     → WALLET_ALREADY_BOUND     (409)
[4] 서명·논스          다른 문구 서명        → SIGNATURE_INVALID (400)
                       남의 논스에 다른 서명 → SIGNATURE_INVALID (400)
                       논스 형식 깨짐        → NONCE_EXPIRED     (400)
                       exp 를 하루 뒤로 위조 → NONCE_EXPIRED     (400)
[5] DTO 검증           role 끼워넣기 · 짧은 비밀번호 · 숫자 없는 비밀번호 · 잘못된 이메일
                       → 전부 VALIDATION_FAILED (400) · details[0].field === 'password'
```

### DB 에 무엇이 남았는지 직접 봤다

```
newuser01|새유저01|0x14dc79964da2c08b23698b3d3cc7ca32193d9955|USER|0|0|scrypt$16384$8$1$PZF9F
newuser02|새유저02|0x23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f|USER|0|0|scrypt$16384$8$1$clyxg
```

| 확인 | 결과 |
|---|---|
| 전체 유저 수 | **8** = 시드 6 + 새로 만든 2. 정확히 맞는다 |
| **실패한 10번의 시도로 만들어진 계정** | **0건** ← 완료 기준 *"검증 실패 시 계정이 생성되지 않는다"* 실물 확인 |
| 주소 | 소문자 · `role` 은 `USER` · 잔액 0 |
| 평문 비밀번호 | DB **0건** · 서버 로그 **0건** |

### Swagger 문서

`/api/v1/docs-json` 에서 뽑았다. **요청·응답 스키마를 손으로 쓴 적이 없다** — DTO 데코레이터에서
나왔다 (ADR-0004).

```
summary   : 회원가입
응답 상태 : 201, 400, 409                 ← 200 이 아니다 (§2-7)
요청 필드 : loginId password nickname address email phone walletAddress nonce walletSignature
required  : 위 9개 전부
응답 필드 : userId nickname walletAddress role
201 봉투  : allOf[ {success: true}, {data: $ref SignUpResponseDto} ]

ApiErrorBody.code enum: 14개
  (공통 9) + USER_LOGIN_ID_DUPLICATED USER_NICKNAME_DUPLICATED
             WALLET_ALREADY_BOUND NONCE_EXPIRED SIGNATURE_INVALID
```

---

## §4. FE 계약 대조

착수 직전 `fe/src` 를 다시 훑었다. **어긋나는 곳이 없어 FE 파일을 한 개도 고치지 않았다.**

| 확인 | 결과 |
|---|---|
| 경로 · 요청 9필드 · 응답 4필드 | ✅ `authApi.ts` 와 일치 |
| 201 을 정상 처리하나 | ✅ `apiRequest` 가 `response.ok` 로 본다 |
| `error.code` 가 5개를 받나 | ✅ `ApiFailure` 가 `code: string` 으로 열려 있다 |
| HTTP 상태 | ✅ 목업이 쓰는 409/409/409/400/400 그대로 |
| 목업 비밀번호가 서버 규칙을 통과하나 | ✅ `'password1'` — 8자↑·영문·숫자 |
| `userId` 형식 | ✅ 목업은 `'user_001'`, 실서버는 `'7'`. `parseAuthUser` 는 문자열인지만 본다 |
| 서명 구현 · FE 테스트 | ✅ `fe/src` 에 `signMessage` **0건**, 테스트 파일 **0건**. 깨질 것이 없다 |

### 보고만 하는 것 — FE 영역의 낡은 주석 2건

CLAUDE.md 3번(*다른 파트 영역을 요청 없이 건드리지 않는다*)에 따라 **손대지 않았다.**
둘 다 주석이고 **동작에 영향이 없다.** FE 담당자에게 공유할 항목이다.

| # | 위치 | 무엇이 낡았나 |
|---|---|---|
| 1 | `fe/.../model/types.ts:73` | *"백엔드가 확정한 접두사를 따른다 … `USER_` 접두사가 새로 배정됐고, 나머지 셋은 A트랙 기존 접두사다"* — **168 이 그 접두사 규약을 합의 근거 없음으로 지웠다.** 코드 이름 다섯 개는 그대로 쓰므로 주석만 사실과 다르다 |
| 2 | `fe/.../adapters/authAdapterPort.ts:22` | *"지갑 소유권 검증용 **일회용** 논스"* — 168 은 stateless 라 일회용을 강제하지 않는다. 같은 저장소의 `types.ts:62` 는 정확히 적혀 있어 **FE 파일 둘의 서술이 서로 다르다** |

---

## §5. 아직 안 끝난 것 / 남은 위험

### 완료 기준

| 완료 기준 | 확인 |
|---|---|
| 지갑 서명을 검증한다 | ✅ 서명에서 주소를 복구해 대조. 유닛 15건 + 실서버 4건 |
| 계정과 지갑을 한 번에 생성 | ✅ `user.create` 한 번 |
| **지갑 주소를 소문자로 정규화해 저장** | ✅ 체크섬 표기로 가입해도 소문자. DB 로 확인 |
| **교체가 불가능하다** | ✅ UPDATE 를 노출하는 엔드포인트가 없다 |
| **비밀번호는 해시만 저장** | ✅ DB·로그에 평문 0건 |
| **검증 실패 시 계정이 생성되지 않는다** | ✅ 실패 10회 후 유저 수 그대로 (8 = 시드 6 + 성공 2) |

못 채운 것은 없다.

### 실행하지 못한 검증

**FE 와 실제로 붙여 보지 못했다.** `fe/src` 전체에 `signMessage`·`personal_sign` 이 0건이라
서명 단계가 아직 없다(`SignupFlow.tsx` 의 `'signature'` 스텝이 *"후속 작업에서 연결됩니다"*
자리표시자다). 계약은 `authApi.ts` 를 읽어 맞췄고 서명 왕복은 스크립트로 확인했지만,
**진짜 왕복은 FE 122(서명 구현)가 붙어야 처음 검증된다.**

**e2e 테스트를 새로 만들지 않았다.** 가입 e2e 는 실 DB 가 필요한데 `.env.test` 환경에서 CI 의
DB 유무를 확인하지 못했다. 대신 실서버 20건 + DB 직접 조회로 대신했다.

**`/api/v1/docs` 를 브라우저로 열어 보지 않았다.** OpenAPI JSON 을 받아 확인했다.

### 남은 위험

**① 논스 재사용을 막지 못한다 — 168 의 설계상 감수한 것**

저장소가 없어 "이미 쓴 논스인가" 를 알 수 없다. 만료 전(5분)에 같은 논스로 두 번 시도하면
둘 다 검증을 통과한다. 다만 **두 번째는 `users.walletAddress` UNIQUE 에 걸려
`WALLET_ALREADY_BOUND` 가 되므로 실질 피해가 없다.** 169 가 새로 만든 위험이 아니다.

**② 레이트 리밋이 없다**

인증 없이 호출되는 POST 이고 scrypt 연산(N=16384)까지 시킨다. **168 의 HMAC 보다 훨씬 비싸다.**
167·168 이 남긴 같은 성격의 항목이고 저장소에 레이트 리밋 장치가 아직 없다.
**운영 전환 시 함께 볼 항목이다.**

**③ 아이디 열거가 가능하다**

중복을 필드별로 정확히 알려 주므로 "이 아이디가 존재하는가" 를 캐낼 수 있다. 다만 167 의
`availability` 가 이미 그 정보를 공개적으로 제공하고 있고, **FE 화면이 그 안내를 필요로 한다.**
167 이 남긴 항목과 같은 것이고 169 가 새로 만든 노출이 아니다.

**④ `duplicatedField` 가 문자열 검사에 기대고 있다**

컬럼 이름이 `meta` 어딘가에 들어 있다는 전제다. Prisma 가 `meta` 를 통째로 바꾸면 중복 안내가
`CONFLICT` 로 퇴화한다 — **에러 경로라 조용히 일어난다.** 경로로 파고드는 것보다는 낫다고 봤고
(§2-4), 유닛 테스트가 세 가지 모양을 잠그고 있다. 다만 **Prisma 를 올릴 때 §3 의 실서버 3건을
다시 돌려 볼 항목이다.**

**⑤ 비밀번호 정책이 FE 와 서버 두 곳에 있다**

8자·영문·숫자 규칙이 `signupInformationValidation.ts` 와 `sign-up.request.dto.ts` 양쪽에 있다.
서버가 클라이언트를 믿을 수 없으니 중복이 불가피하지만, **한쪽만 바뀌면 어긋난다.**
지금은 공유할 자리(`@app/shared`)에 넣을 만큼 규칙이 크지 않다고 판단해 두지 않았다.

**⑥ `nest start --watch` 가 Windows 에서 포트를 놓지 않는다**

이 티켓과 무관한 기존 환경 문제지만 §3 에 적어 뒀다. 코드를 고칠 때마다 `EADDRINUSE` 로 죽는다.
`pnpm dev` 를 쓰는 사람 전부가 겪을 항목이다.
