# [S15P21A503-168] 지갑 논스 발급 API 구현 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-168](https://ssafy.atlassian.net/browse/S15P21A503-168) [BE] 지갑 논스 발급 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-168-wallet-nonce` |
| 계획서 | [`docs/plan/backend/S15P21A503-168-wallet-nonce.md`](../../plan/backend/S15P21A503-168-wallet-nonce.md) |
| 결과 | `POST /api/v1/auth/wallet-nonce` 가 동작한다. **저장소를 하나도 쓰지 않고** 논스를 발급하며, 169(회원가입)가 검증할 형식이 확정됐다. `WALLET_CHALLENGE_SECRET` 의 첫 사용자다. |

---

## §0. 개념 정리

| 말 | 뜻 |
|---|---|
| **논스(nonce)** | "한 번만 쓰는 값". 여기서는 서버가 발급해 유저가 서명할 챌린지 값 |
| **챌린지** | 서버가 "이걸 서명해 보라" 고 내는 문제. 답할 수 있으면 개인키를 가진 것이 증명된다 |
| **HMAC** | 비밀키로 만드는 위조 방지 태그. 키를 모르면 같은 값을 만들 수 없다 |
| **stateless** | 서버가 아무것도 저장하지 않는 것. 발급 기록이 DB 에도 메모리에도 없다 |
| **EIP-55** | 이더리움 주소를 대소문자로 섞어 쓰는 체크섬 표기. `0xAbC…` 와 `0xabc…` 는 **같은 주소**다 |

### 이 API 가 왜 필요한가

가입할 때 유저가 `walletAddress` 를 자기 것이라고 주장한다. **그 말을 그대로 믿으면 아무나
남의 주소로 가입할 수 있다.** 증명 방법은 하나다 — 그 주소의 개인키로만 만들 수 있는 서명을
받는 것.

그런데 "아무 문구나 서명해서 보내세요" 로는 안 된다. 공격자가 다른 데서 이미 만들어진 서명을
주워다 재사용할 수 있다. **서버가 문구를 정해서 내려주고**, 그 문구에 서버만 만들 수 있는
값이 들어가야 한다. 그 값이 논스다.

```
① FE  → BE   "0xf39f… 로 가입하려 한다. 서명할 문구를 달라"      ← 이 티켓
② BE  → FE   nonce · message · expiresAt                        ← 이 티켓
③ FE  → 지갑  message 에 서명 요청 (MetaMask 창)
④ FE  → BE   가입 요청 + walletAddress + nonce + walletSignature   ← 169
⑤ BE         서명에서 주소를 복구해 대조 · 논스 유효성 확인          ← 169
```

**168 은 ①② 만 한다.** 그런데도 169 보다 먼저인 이유는 **169 가 검증할 대상의 형식을 168 이
정하기 때문**이다.

---

## §1. 무엇이 어디에 생겼나

```
be/src/modules/auth/
├── wallet-challenge.ts               ← 신규. 논스 발급·문구 조립 (순수 함수)
├── wallet-challenge.spec.ts          ← 신규. 유닛 12건 — 169 가 의존할 형식을 잠근다
├── auth.service.ts                   ← issueWalletNonce() 추가 · ConfigService 주입
├── auth.service.spec.ts              ← 배선 테스트 2건 추가
├── auth.controller.ts                ← POST wallet-nonce 추가
└── dto/
    ├── wallet-nonce.request.dto.ts   ← 신규. 요청 바디
    └── wallet-nonce.response.dto.ts  ← 신규. 응답

docs/ARCHITECTURE.md                  ← 엔드포인트 표에 한 줄
```

**`auth.module.ts` 를 고치지 않았다.** `ConfigModule.forRoot({ isGlobal: true })` 라
`ConfigService` 는 어디서나 주입된다. `PrismaModule` import 도 그대로 둔다 —
`isAvailable` 이 여전히 DB 를 쓴다.

함께 한 문서 정리는 §4 에 따로 적는다.

### 계약

**내가 정하지 않았다.** FE 가 210 번에서 코드로 확정해 머지해 뒀고(`authApi.ts`) 거기 맞췄다.

```
POST /api/v1/auth/wallet-nonce
  { "walletAddress": "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" }

200 { "success": true,
      "data": { "nonce": "...", "message": "...", "expiresAt": "..." } }
```

| 근거 | 내용 |
|---|---|
| `authApi.ts:117` | `POST ${AUTH}/wallet-nonce` · 바디 `{ walletAddress }` 를 **소문자로** 보낸다 |
| `authApi.ts:85` | `parseWalletNonce` 가 `nonce`·`message`·`expiresAt` 이 문자열인지 검사 |
| `types.ts:61` | "HMAC 으로 만드는 stateless 챌린지이며 만료는 5분" |
| `types.ts:66` | "서명 대상 문구는 서버가 완성해 내려준다. 프론트가 조립하지 않는다" |

---

## §2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 저장소가 없으니 논스가 근거를 들고 다닌다

보통은 발급한 논스를 DB·Redis 에 넣고 검증 때 조회한다. 티켓이 **stateless** 를 지정했으므로
"이건 내가 발급한 게 맞다" 를 증명할 근거를 논스 자신이 지녀야 한다.

```
nonce = <random>.<exp>.<mac>

  random  randomBytes(16) → base64url. 발급마다 다르다
  exp     만료 시각 (Unix epoch 초)
  mac     HMAC-SHA256(WALLET_CHALLENGE_SECRET, `주소|exp|random`) → base64url
```

실제로 나간 값:

```
9-OJ1SgvslCQcYDbSavFSA.1788239965.TYY4y9ZQaFlPS1UUAYMZyjrDh6aEgzq4x2lcI_hLz-8
```

**HMAC 재료에 주소를 넣는 것이 핵심이다.** 넣지 않으면 A 에게 발급한 논스를 B 가 그대로 쓴다.
**만료도 재료에 들어간다** — 저장소가 없어 서버가 기억할 수 없으니 논스가 들고 다녀야 하고,
`exp` 만 바꿔치기하면 `mac` 이 맞지 않게 해야 한다. §3 에서 둘 다 실물로 확인했다.

구분자를 `.` 으로 둔 이유는 **base64url 알파벳(`A-Za-z0-9-_`)에 없는 문자**라 쪼갤 때
모호해지지 않기 때문이다.

### 2-2. 169 가 검증할 때 부를 함수를 여기서 export 한다

```ts
export function computeChallengeMac(secret, walletAddress, exp, random): string
export function buildChallengeMessage(walletAddress, nonce, expiresAt): string
export function issueWalletChallenge(secret, walletAddress, now?): WalletChallenge
```

앞의 둘은 **169 가 그대로 import 한다.** 미리 만들어 둔 것이 아니라 안 하면 반드시 깨지기
때문이다.

- `computeChallengeMac` — 발급과 검증이 **같은 함수**를 써야 태그가 맞는다
- `buildChallengeMessage` — 서명 검증은 **바이트가 하나만 달라도 실패**한다. 169 가 문구를
  다시 조립해야 하는데 구현이 두 벌이면 어긋난다

169 가 할 일은 이렇다.

```
1. nonce 를 `.` 으로 쪼개 random · exp · mac 을 얻는다
2. 서명에서 복구한 주소로 computeChallengeMac 을 다시 계산해 mac 과 대조
3. exp 가 지났는지 확인
4. buildChallengeMessage 로 문구를 다시 만들어 서명을 검증
```

> **2번에서 "서명에서 복구한 주소" 인 것이 중요하다.** 클라이언트가 주장한 주소로 대조하면
> 아무 의미가 없다 — 그래야 "서명한 사람 = 논스를 받은 사람" 이 증명된다. `wallet-challenge.ts`
> 주석에 적어 뒀다.

### 2-3. 밀리초 때문에 서명 검증이 깨질 뻔했다

`exp` 는 초 단위인데 `expiresAt` 은 밀리초를 가진 `Date` 다. 순서를 잘못 쓰면 어긋난다.

```ts
// ✗ 틀림 — now 에 밀리초가 있으면 expiresAt 에 그대로 남는다
const expiresAt = new Date(now.getTime() + 300_000);
const exp = Math.floor(expiresAt.getTime() / 1000);

// ✓ 초로 먼저 내림한 뒤 Date 를 만든다
const exp = Math.floor(now.getTime() / 1000) + TTL_SECONDS;
const expiresAt = new Date(exp * 1000);
```

틀린 쪽이면 문구에 `만료: 2026-09-01T05:19:25.777Z` 가 들어가는데, 169 는 `exp` 에서 시각을
복원하므로 `…:25.000Z` 로 만든다. **한 글자 차이로 정상 서명이 거부된다.** 발급은 성공하고
가입만 실패하므로 원인 찾기가 오래 걸릴 종류의 버그다.

유닛 테스트로 잠갔다 — 밀리초가 있는 시각을 주입해 `expiresAt` 이 `exp` 와 정확히 같은지 본다.

### 2-4. 서명 문구는 4줄이고 서버가 완성한다

```
예측 서비스 지갑 소유권 확인
주소: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
논스: 9-OJ1SgvslCQcYDbSavFSA.1788239965.TYY4y9ZQaFlPS1UUAYMZyjrDh6aEgzq4x2lcI_hLz-8
만료: 2026-09-01T05:19:25.000Z
```

**이 문자열이 MetaMask 창에 그대로 뜬다.** 유저가 읽고 "서명" 을 누르는 화면이다.

앞 3줄은 FE 목업(`mockAuthAdapter.ts:132`)의 형식 그대로다. **만료 줄을 한 줄 더했다** —
유효 기간이 안 보이면 유저는 무엇에 동의하는지 알 수 없다.

> **FE 변경이 필요한지 확인했고, 필요 없다.** ① `parseWalletNonce` 는 `message` 가 문자열인지만
> 본다 ② `fe/src` 전체에 `signMessage`·`personal_sign` 이 **0건**이다 (서명 단계가 아직
> 구현 전) ③ 3줄 형식은 목업 한 곳에만 있고 `httpAuthAdapter` 는 서버 응답을 그대로 흘린다.

### 2-5. 주소를 소문자로 정규화한다 — 167 과 반대인 이유

DTO 는 `@IsEthereumAddress()` 로 대소문자 섞인 주소도 받고, 서비스가 `toLowerCase()` 한 값으로
HMAC 과 문구를 만든다.

167 은 **"값을 정규화하지 않는다"** 였는데 여기선 한다. 같은 모듈에서 반대로 하는 이유:

| | 167 (`loginId`·`nickname`) | 168 (`walletAddress`) |
|---|---|---|
| 대소문자가 정체성인가 | **그렇다.** Postgres UNIQUE 가 구분한다 | **아니다.** EIP-55 는 체크섬일 뿐 |
| 정규화하면 | 가입 시 DB 판정과 어긋난다 | 169 의 주소 복구 결과와 맞는다 |

169 가 서명에서 복구하는 주소는 **체크섬 표기**다. 양쪽을 소문자로 맞추지 않으면 같은 주소인데
`mac` 이 달라져 **정상 가입이 실패한다.** FE 도 같은 이유로 소문자로 보낸다.

### 2-6. POST 인데 201 이 아니라 200 이다

```ts
@Post('wallet-nonce')
@HttpCode(HttpStatus.OK)
```

Nest 의 POST 기본값은 201 인데 **아무것도 생성하지 않는다.** 저장소를 안 쓰는 것이 이 설계의
요점이라 "리소스가 만들어졌다" 는 거짓말이 된다.

### 2-7. 이 주소로 이미 가입했는지 여기서 보지 않는다

발급 단계에서 "이미 가입된 지갑입니다" 를 알려주면 **지갑 주소를 넣어 보며 가입 여부를 캐낼
수 있다.** 소유권 증명과 중복 판정은 다른 문제다. 그 판정은 169 가 `users.walletAddress`
UNIQUE 로 한다 (FE 는 `WALLET_ALREADY_BOUND` 를 기다리고 있다).

### 2-8. 에러 코드를 하나도 더하지 않았다

168 의 실패 경로는 **DTO 검증 하나뿐**이고 그건 전역 `ValidationPipe` 가
`VALIDATION_FAILED` 로 처리한다(230). 230 이 정한 *"그 코드를 실제로 던지는 티켓이 더한다"*
대로 `ERROR_CODES` 를 그대로 뒀다. Swagger 의 `enum` 이 전 엔드포인트에 공유되므로,
안 던지는 코드를 미리 넣으면 `/health` 에러 문서에까지 뜬다.

§3 에서 `enum` 이 9개 그대로인 것을 확인했다.

### 2-9. `@app/shared` 의 `issueNonce()` 와 다른 물건이다

이름이 겹쳐 헷갈리기 쉬워 `wallet-challenge.ts` 상단 주석에 못 박아 뒀다.

| | 이 티켓의 논스 | `@app/shared` 의 `issueNonce()` |
|---|---|---|
| 쓰임 | 가입 시 **지갑 소유권 챌린지** | 응모·수령의 **EIP-712 온체인 비트맵 논스** |
| 검증 주체 | 서버 (HMAC 재계산) | 컨트랙트 (`isNonceUsed`) |

**재사용하지 않는다.** 새 의존성도 없다 — `createHmac`·`randomBytes` 는 Node 내장
`node:crypto` 다. 블록체인 쪽(`contracts/`·`packages/shared/`)은 건드리지 않았다.

---

## §3. 검증 결과

### 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ be · shared 통과 |
| `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |
| `pnpm test` | ✅ shared 50 · be 단위 **102** · e2e 19 통과 (`8 todo` 는 인덱서 기존 항목) |
| `pnpm depcruise` | ✅ 위반 없음 (90 modules · 239 dependencies) |

be 단위 테스트가 88 → 102 로 늘었다 (`wallet-challenge.spec.ts` 12 + `auth.service.spec.ts` 2).

> **환경 특이사항 둘 — 둘 다 이 티켓과 무관한 선행 상태였다.**
>
> ① `pnpm generate` 가 안 돼 있어 Prisma Client 가 없었다.
> ② `@app/shared` 의 `dist/` 가 231(dual cjs/esm 전환) **이전 레이아웃**이었다. 그래서
>    `be/prisma/seed.ts` 에서 `@app/shared` 타입이 안 잡혀 lint 가 19건 실패했다.
>
> `pnpm generate` 와 `pnpm --filter @app/shared build` 로 해소했다. **둘 다 산출물 생성이고
> 소스 변경이 아니다** — `seed.ts` 는 건드리지 않았다. develop 를 새로 받는 사람은 같은 것을
> 겪는다.
>
> 셸 기본 `node` 가 v24 다. 프로젝트는 Node 22 고정(`.nvmrc`·`engines`)이라 `fnm` 의
> v22.23.2 로 실행했다.

### 유닛 테스트가 잠근 것

**형식이 조용히 바뀌면 깨지는 것은 169 의 테스트가 아니라 유저의 가입이다.** 그래서
169 가 할 계산을 테스트가 미리 재현한다.

| 확인 | 왜 |
|---|---|
| 논스가 세 조각이다 | 169 가 `.` 으로 쪼갠다 |
| 발급할 때마다 다르다 (100회 전부 고유) | 같은 값이 반복되면 논스가 아니다 |
| 같은 재료로 재계산하면 `mac` 일치 | 169 의 검증이 성립한다 |
| **다른 주소로 재계산하면 불일치** | A 의 논스를 B 가 못 쓴다 |
| **`exp` 를 바꾸면 `mac` 이 깨진다** | 만료를 미래로 위조할 수 없다 |
| 시크릿이 다르면 불일치 | HMAC 이 실제로 키에 의존한다 |
| 만료가 정확히 5분 | |
| **`expiresAt` 이 `exp` 와 같은 시각 (밀리초 없음)** | §2-3 의 버그를 막는다 |
| 체크섬 표기로 발급해도 소문자로 처리 | §2-5 |
| 대소문자가 달라도 같은 `mac` | 169 의 주소 복구와 맞는다 |
| 문구가 정확히 4줄이고 주소·논스·만료를 담는다 | |
| 같은 입력이면 발급 때와 **똑같은** 문구 | 서명 검증이 성립한다 |

`auth.service.spec.ts` 에는 **배선**만 본다 — `JWT_SECRET` 이 아니라
`WALLET_CHALLENGE_SECRET` 을 읽는지, DB 를 안 만지는지.

### 서버를 띄워 실제로 호출했다

`pnpm infra:up` 상태에서 `pnpm dev` 후 확인했다.

| # | 요청 | 결과 |
|---|---|---|
| 1 | 정상 주소 | ✅ **200** · `nonce`·`message`·`expiresAt` 세 필드가 봉투 안에 |
| 2 | `{"walletAddress":"hello"}` | ✅ 400 `VALIDATION_FAILED` · `details[0].field === "walletAddress"` |
| 3 | `{"walletAddress":"0x…","debug":true}` | ✅ 400 · `"property debug should not exist"` |
| 4 | 체크섬 표기 주소 | ✅ 응답 문구의 주소가 **소문자** |

```json
{"success":true,"data":{
  "nonce":"9-OJ1SgvslCQcYDbSavFSA.1788239965.TYY4y9ZQaFlPS1UUAYMZyjrDh6aEgzq4x2lcI_hLz-8",
  "message":"예측 서비스 지갑 소유권 확인\n주소: 0xf39f…2266\n논스: 9-OJ1…z-8\n만료: 2026-09-01T05:19:25.000Z",
  "expiresAt":"2026-09-01T05:19:25.000Z"}}
```

### 실서버 응답으로 169 의 검증을 재현했다

유닛 테스트는 자기가 만든 값을 자기가 검증한다. **실제로 나간 응답**을 서버 밖에서
`be/.env` 의 진짜 시크릿으로 다시 계산했다.

```
논스 조각 수 : 3
메시지 줄 수 : 4

  OK  WALLET_CHALLENGE_SECRET 로 재계산 일치 -> true
  OK  JWT_SECRET 로 재계산 일치             -> false
  OK  다른 주소로 재계산 일치               -> false
  OK  exp+3600 으로 재계산 일치             -> false
  OK  체크섬 표기 그대로 재계산 일치         -> false
  OK  체크섬을 소문자로 낮춰 재계산 일치     -> true
  OK  문구 마지막 줄 == expiresAt           -> true
  OK  exp 로 복원한 시각 == expiresAt       -> true
```

**`JWT_SECRET` 으로는 안 맞는다**는 것이 `env.schema.ts` 가 두 시크릿을 분리하도록 강제한
의도가 실제로 지켜졌다는 뜻이다.

### Swagger 문서

`/api/v1/docs-json` 에서 뽑았다.

```
summary   : 지갑 소유권 챌린지 발급
응답 상태 : 200, 400          ← 201 이 아니다
요청 스키마: { walletAddress: string, required }
응답 필드 : nonce, message, expiresAt
200 봉투  : allOf[ {success: true}, {data: $ref WalletNonceResponseDto} ]

ApiErrorBody.code enum:
  INVALID_REQUEST VALIDATION_FAILED UNAUTHORIZED FORBIDDEN NOT_FOUND
  CONFLICT UNPROCESSABLE_ENTITY TOO_MANY_REQUESTS INTERNAL_ERROR
```

**요청·응답 스키마를 손으로 쓴 적이 없다.** DTO 의 데코레이터에서 나왔다 (ADR-0004).
`enum` 은 **9개 그대로** — 168 이 도메인 코드를 늘리지 않았다는 확인이다(§2-8).

---

## §4. 함께 한 문서 정리

기능과 무관한 기록 정리 두 건을 이 티켓에 얹었다. 커밋은 구현과 분리했다.

### 4-1. 167 결과 문서 정정 세 곳 (230 이 바꾼 것)

230 이 검증 실패 응답을 바꾸면서 167 결과 문서의 일부가 사실이 아니게 됐다.
**원본 문장을 고치지 않고 `⚠️ 정정` / `✅ 해소됨` 주석을 덧붙였다** — 그 시점의 판단 근거를
지우면 나중에 같은 논의를 반복한다. 167 자신도 §4 에서 221 결과 문서에 같은 방식을 썼다.

| 위치 | 정정 |
|---|---|
| §3 검증 결과 표 5행 | `INVALID_REQUEST` → **`VALIDATION_FAILED`** + `details`. **틀린 정보였다** |
| §5 ① "400 이 왜 났는지 알 수 없다" | ✅ 해소됨 — 클라이언트·서버 로그 양쪽에 남는다 |
| §5 ③ "409 를 지금 체계로는 낼 수 없다 / 230 이 blocks 169" | ✅ 풀림 — `AppException` 으로 던진다. 경합 자체는 그대로 |

### 4-2. 합의되지 않은 에러 코드 접두사 규약 제거

`codes.ts` 와 `ARCHITECTURE.md` 에 *"접두사는 `USER_`·`BET_`·`WALLET_`"* 이 규약처럼 적혀
있었다. 이력을 보면 **팀 합의를 거친 적이 없다.**

```
2026-08-26  b105b6e  이예준    [S15P21A503-44]   codes.ts 최초 작성 — 접두사 규약 없음
2026-08-31  37f915b  im020418  [S15P21A503-210]  FE 가 NONCE_EXPIRED · SIGNATURE_INVALID 확정 (머지됨)
2026-09-01  748d56d  조은진    [S15P21A503-230]  접두사 규약을 새로 씀
```

**FE 이름이 먼저 머지됐고 규약이 나중에 얹혔다.** 한 사람이 하루 전에 쓴 문장이 이미 머지된
다른 파트의 계약(`NONCE_EXPIRED`·`SIGNATURE_INVALID`)과 어긋난 채 남아 있었고, 그대로 뒀으면
169 담당자가 그것을 팀 규약으로 알고 **FE 파일을 고치러 갔을 것이다.**

지울 범위를 **이름 규칙 한 문장으로만** 한정했다. 같은 주석 블록에 성격이 다른 것이 섞여 있었다.

| | 판정 |
|---|---|
| *"접두사는 `USER_`·`BET_`·`WALLET_`"* | ❌ **지웠다.** 합의 근거 없음 · FE 계약과 충돌 |
| *"그 코드를 던지는 티켓이 자기 코드를 더한다"* | ✅ **남겼다.** `ApiErrorBody` 의 `enum` 이 전 엔드포인트에 공유된다는 **기술적 근거**가 있다 |

`codes.ts` 에는 지운 사실과 이유를 남겼다. 근거 없이 지우기만 하면 다음 사람이 같은 규약을
다시 얹는다. 인증 도메인의 이름은 FE 의 `AUTH_ERROR_CODES` 가 원본이라는 것도 함께 적었다.

**동작 변경은 없다.** `ERROR_CODES` 객체 본문은 그대로이고
(`git diff -- be/src/common/errors/codes.ts` 가 주석 줄만 보인다), Swagger `enum` 도 9개
그대로다(§3). 이 규약을 따르는 코드가 아직 0줄일 때 지운 것이라 가장 쌌다.

`230` 결과 문서 §2-3 에도 `⚠️ 정정` 주석을 달았다.

---

## §5. 아직 안 끝난 것 / 남은 위험

### 완료 기준 중 못 채운 것

없다.

| 완료 기준 | 확인 |
|---|---|
| 저장소 없는 stateless 챌린지 | ✅ DB·메모리 어디에도 저장하지 않는다 (`DB 를 만지지 않는다` 유닛 테스트) |
| **지갑 주소와 만료 시각으로 서명한 값**을 메시지에 포함 | ✅ `mac = HMAC(주소\|exp\|random)` 이 논스에, 논스가 문구에 |
| **검증 시 대조** | ✅ 실서버 응답으로 재현 확인 (§3). 검증 코드 자체는 169 |
| **서명 대상 문구는 서버가 완성** | ✅ 4줄 문구를 서버가 만든다. FE 는 받아서 그대로 서명 요청 |

### 실행하지 못한 검증

**FE 와 실제로 붙여 보지 못했다.** 서명 단계(`signMessage`)가 FE 에 아직 없다 —
`fe/src` 전체에 `signMessage`·`personal_sign` 이 0건이다. 계약은 `authApi.ts` 를 읽어 맞췄고
응답 형태를 실물로 확인했지만, **서명 왕복은 169 + FE 서명 구현이 붙어야 처음 검증된다.**

**`/api/v1/docs` 를 브라우저로 열어 보지는 않았다.** OpenAPI JSON 을 받아 스키마를 확인했다.

### 남은 위험

**① 일회용을 강제하지 못한다 — 설계상 감수한 것**

"이미 쓴 논스인가" 는 저장소가 있어야 안다. 만료 전(5분)에 같은 논스로 두 번 시도하는 것을
막지 못한다. 다만 가입은 `users.walletAddress` 가 UNIQUE 라 두 번째가 DB 제약에 걸려
**실질 피해가 없다.** 티켓이 stateless 를 지정했고 FE 도 이 성질을 알고 있다.

**② 레이트 리밋이 없다**

인증 없이 호출되는 POST 이고 매번 HMAC 연산을 시킨다. 167 이 남긴 "아이디 열거 가능" 과
같은 성격의 항목이고, 저장소에 레이트 리밋 장치가 아직 없다. **운영 전환 시 함께 볼 항목이다.**

**③ 169 가 쓸 에러 코드 이름이 아직 안 정해졌다**

§4-2 로 잘못된 규칙은 치웠지만 **무엇으로 할지는 169 가 정한다.** 남은 기준은 FE 의
`AUTH_ERROR_CODES`(`WALLET_ALREADY_BOUND` · `SIGNATURE_INVALID` · `NONCE_EXPIRED`) 하나이므로,
거기 맞추면 남의 파트 파일을 고칠 일이 없다.

**④ `TTL_SECONDS` 가 코드 상수다**

환경변수로 빼지 않았다 — 환경마다 다를 값이 아니고(`CLOSE_MARGIN_SECONDS` 는 로컬 15 /
Sepolia 60 이라 환경변수가 맞았다), FE 가 이미 5분으로 문서화해 뒀다. 바꾸려면 재배포가
필요하다. 지금은 그럴 이유가 없다.

**⑤ `@app/shared` 의 `dist/` 가 저장소 상태와 어긋나 있었다**

231 이 dual cjs/esm 으로 바꿨는데 로컬 `dist/` 가 이전 레이아웃이라 lint 가 19건 실패했다
(§3). **이 티켓과 무관하지만 develop 를 새로 받는 사람이 같은 것을 겪는다.**
`pnpm --filter @app/shared build` 로 풀린다. CI 가 매번 빌드한다면 문제가 안 되지만,
로컬에서 lint 만 돌리는 사람은 원인을 찾기 어렵다 — 231 담당자에게 공유할 항목이다.
