# [S15P21A503-230] HTTP 에러 응답 계약 정비 — 작업 계획

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-230](https://ssafy.atlassian.net/browse/S15P21A503-230) |
| 제목 | [BE] HTTP 에러 응답 계약 정비 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 브랜치 | `chore/S15P21A503-230-error-contract` (from `develop` `c3de4b9`) |
| 담당 | 조은진 |
| 우선순위 | High |
| 선행 | 221 Swagger 배선 · 167 중복 확인 API (둘 다 머지됨) |
| 후행 | **169 회원가입** — 이것이 끝나야 `USER_LOGIN_ID_DUPLICATED`(409)를 낼 수 있다 |
| 범위 분할 | **`requestId` 생성·전파는 [S15P21A503-232](https://ssafy.atlassian.net/browse/S15P21A503-232)(이예준)가 한다** — §6 참조 |

**티켓 완료 기준 (2026-09-01 갱신본)**

> 서비스가 던진 에러 코드가 그대로 응답에 나가고, 400 을 받은 사람이 어느 필드가 왜
> 틀렸는지 알 수 있으며, **그 원인이 서버 로그에도 남는다.** 5xx 는 지금처럼 내부
> 메시지를 마스킹한다. e2e 로 확인한다.

**티켓 체크리스트 (2026-09-01 갱신본)**

> 도메인 접두사 코드 카탈로그 규약 · `VALIDATION_FAILED` 추가 · 상태코드 역산 제거
> (프레임워크 예외용 폴백 표는 남긴다) · 409·422·**429** 폴백 매핑 ·
> class-validator 상세를 `details` 로 · **4xx 를 서버 로그에 남긴다.**

> 원래 체크리스트에 있던 "requestId 생성과 로그 연동" 은 232로 옮겼다.
> 티켓 본문도 그에 맞춰 갱신했다.

> 브랜치 타입을 `chore/` 로 잡은 이유 — 동작 결함(409 → `INTERNAL_ERROR`)을 포함하지만
> 사용자에게 보이는 기능이 아니라 `common/` 배선이고, 같은 에픽의 221이 `chore/` 를 썼다.
> `bugfix/` 로 봐야 한다는 의견이 있으면 브랜치를 다시 판다 (아직 커밋 전이라 비용 0).

---

## 1. 왜 이 작업이 필요한가

**169(회원가입)가 이것에 막혀 있다.** 가입 시 아이디가 중복이면 FE 계약상
`USER_LOGIN_ID_DUPLICATED`(409)를 내려줘야 하는데, 지금 코드로는 **불가능**하다.

```ts
// be/src/common/filters/all-exceptions.filter.ts
const STATUS_TO_CODE: Record<number, string> = { 400: …, 401: …, 403: …, 404: … };
const code = STATUS_TO_CODE[status] ?? ERROR_CODES.INTERNAL_ERROR;
```

409를 던지면 표에 없으므로 `INTERNAL_ERROR` 로 떨어진다. 프론트는 "아이디가 중복입니다"
대신 "잠시 후 다시 시도해 주세요" 를 띄운다. **서버 장애로 오해하는 응답이 나간다.**

문제의 뿌리는 409 한 줄이 아니라 **방향**이다. 지금은 예외 필터가 HTTP 상태 코드에서
에러 코드를 *역산*한다. 상태 코드 400 하나가 수십 가지 사유를 뭉뚱그리므로, 역산으로는
사유를 구분할 수 없다. 코드를 하나씩 더해도 같은 벽에 다시 부딪힌다.
그래서 **던지는 쪽이 코드를 명시**하도록 방향을 뒤집는 것이 이 티켓의 본체다.

두 번째 이유는 **디버깅**이다. 167 결과 문서가 실물로 확인한 것:

```
GET /api/v1/auth/availability?field=loginId&value=a&오타=1
→ { "success": false, "error": { "code": "INVALID_REQUEST", "message": "Bad Request Exception" } }
```

`class-validator` 는 `property 오타 should not exist` 라는 상세를 실제로 만들었는데,
필터가 `exception.message`(겉면)만 꺼내 쓰고 안쪽을 버렸다. 게다가 필터는 `status >= 500`
일 때만 로깅하므로 **서버 로그에도 아무것도 남지 않는다.** 클라이언트도 서버도 원인을 모른다.

세 번째로, 221 결과 문서 §4가 이 정비를 **의도적으로 미뤄 둔 한 덩어리**로 지정했고
229가 그 판단을 따라 손대지 않았다. 두 티켓이 남긴 부채를 지금 갚는 자리다.

---

## 2. 계약 — 목표 형태

팀 API 컨벤션(노션)과 FE 코드가 이미 기다리는 모양이 있다. 내가 새로 정하는 게 아니다.

```
현재:     { success:false, error:{ code, message } }
230 이후: { success:false, error:{ code, message, details? } }
최종:     { success:false, error:{ code, message, details?, requestId } }   ← requestId 는 232
```

근거는 `fe/src/app/types.ts` 다 — `details?`·`requestId?` 를 이미 optional 로 선언하고
주석에 "백엔드 확정 전까지 optional" 이라 적어 뒀다. `fe/src/app/api/client.ts` 의
`ApiError` 도 두 필드를 생성자에서 받아 보관한다. **FE 는 채워 주기만 기다린다.**

`fe/src/app/types.ts` 의 `CommonErrorCode` 6종이 공통 코드의 기준이다:

| FE `CommonErrorCode` | BE 현재 |
|---|---|
| `INVALID_REQUEST` | 있음 |
| `VALIDATION_FAILED` | **없음** |
| `UNAUTHORIZED` | 있음 |
| `FORBIDDEN` | 있음 |
| `NOT_FOUND` | 있음 |
| `INTERNAL_ERROR` | 있음 |

---

## 3. 현재 상태

```
be/src/
├── common/errors/codes.ts              공통 코드 5종. VALIDATION_FAILED 없음
├── common/filters/all-exceptions.filter.ts
│                                       STATUS_TO_CODE 역산. 409·422 없음.
│                                       5xx 만 logger.error. details·requestId 없음
├── common/swagger/envelope.ts          ApiErrorBody = { code, message? }
├── bootstrap.ts                        ValidationPipe (exceptionFactory 미지정)
└── modules/auth/                       유일한 도메인 모듈. 아직 예외를 던지지 않는다
be/test/app.e2e-spec.ts                 에러 봉투 e2e 5개 (여기가 회귀 안전망)
docs/ARCHITECTURE.md:117-127            에러 코드 표 (사람이 관리)
```

**지금 `throw` 하는 곳**은 `src/clients/chain/*.module.ts` 3곳뿐이고 전부 부팅 시
설정 오류용 `new Error(...)` 다 — HTTP 응답과 무관하다. 즉 **도메인 예외를 던지는
운영 코드가 아직 하나도 없다.** 지금이 계약을 바꾸기 가장 싼 시점이다.

---

## 4. 무엇을 할 것인가

### 4-1. 파일

| 파일 | 변경 | 내용 |
|---|---|---|
| `be/src/common/errors/codes.ts` | 수정 | `VALIDATION_FAILED` 추가 · 도메인 접두사 카탈로그 규칙 주석 |
| `be/src/common/errors/app.exception.ts` | **신규** | `AppException` — 코드를 실어 던지는 예외 |
| `be/src/common/filters/all-exceptions.filter.ts` | 수정 | 코드 명시 우선 · 폴백 표 확장 · `details` · **4xx 로깅** |
| `be/src/bootstrap.ts` | 수정 | `ValidationPipe` 의 `exceptionFactory` 지정 |
| `be/src/common/swagger/envelope.ts` | 수정 | `ApiErrorBody` 에 `details?` 추가 |
| `be/test/app.e2e-spec.ts` | 수정 | 기존 5개 갱신 + 신규 케이스 |
| `docs/ARCHITECTURE.md` | 수정 | 에러 코드 표·에러 봉투 예시 갱신 |

### 4-2. 방향을 뒤집는다 — `AppException`

```ts
// be/src/common/errors/app.exception.ts
export class AppException extends HttpException {
  constructor(
    readonly code: string,
    status: HttpStatus,
    message?: string,
    readonly details?: unknown,
  ) {
    super(message ?? code, status);
  }
}
```

던지는 쪽이 이렇게 쓴다 (169가 쓸 모양):

```ts
throw new AppException(
  'USER_LOGIN_ID_DUPLICATED',
  HttpStatus.CONFLICT,
  '이미 사용 중인 아이디입니다.',
);
```

필터는 `exception instanceof AppException` 이면 **역산 없이 그 코드를 그대로** 내보낸다.

### 4-3. 역산은 "제거"가 아니라 "폴백으로 강등"이다 — 정직하게 적어 둔다

티켓 문구는 "역산 제거" 지만 **완전 제거는 불가능하다.** 우리가 던지지 않는 예외가 있다.

| 누가 던지나 | 예 |
|---|---|
| Nest 라우터 | 없는 경로 → `NotFoundException`(404) |
| `ValidationPipe` | DTO 불일치 → 400 |
| Passport·Guard (169 이후) | 토큰 없음 → `UnauthorizedException`(401) |

이것들은 `code` 를 실을 수 없다. 그래서 표는 **남기되 역할을 바꾼다** — 1순위가 아니라
`AppException` 이 아닐 때만 보는 최후 수단이다. 그리고 표에 409·422를 채운다.

```
1) AppException  → exception.code                (도메인이 정한 코드)
2) HttpException → STATUS_FALLBACK_CODE[status]  (프레임워크가 던진 것)
3) 그 외         → INTERNAL_ERROR
```

표에 채울 것: `400 INVALID_REQUEST` · `401 UNAUTHORIZED` · `403 FORBIDDEN` ·
`404 NOT_FOUND` · `409` · `422` · **`429`**.

> `429`(Too Many Requests)는 230 티켓 본문에 없지만 232가 "매핑에 없는 4xx" 로 함께 짚었다.
> 폴백 표에 한 줄이라 같이 채운다. 레이트 리밋 자체를 만드는 것은 아니다(§6).

> 폴백 코드 **이름**은 §7 ②에서 확정했다 — `CONFLICT` · `UNPROCESSABLE_ENTITY` · `TOO_MANY_REQUESTS`.

### 4-4. 코드 카탈로그 — 공통만 지금 넣는다

`codes.ts` 에 `VALIDATION_FAILED` 를 더해 FE의 `CommonErrorCode` 6종과 맞춘다.
**도메인 코드(`USER_*`·`BET_*`·`WALLET_*`)는 지금 넣지 않는다** — 아무도 던지지 않는
상수를 미리 만드는 것은 CLAUDE.md 2-2 "예상에 근거한 것은 넣지 않는다" 위반이다.

대신 **규칙과 자리를 정한다.** 접두사는 도메인 대문자 스네이크(`USER_`·`BET_`·`WALLET_`)이고,
코드를 던지는 티켓이 `codes.ts` 의 해당 구획에 자기 코드를 더한다. 이렇게 하면
Swagger 의 `enum` 이 한 파일에서 나오므로 문서가 자동으로 따라온다.

> §7 ①에서 확정했다 — 169가 던질 때 169가 더한다.

### 4-5. `details` — class-validator 상세를 꺼낸다

`bootstrap.ts` 의 `ValidationPipe` 에 `exceptionFactory` 를 준다.

```ts
new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  exceptionFactory: (errors) =>
    new AppException(
      'VALIDATION_FAILED',
      HttpStatus.BAD_REQUEST,
      '입력값이 올바르지 않습니다.',
      errors.map((e) => ({
        field: e.property,
        reasons: Object.values(e.constraints ?? {}),
      })),
    ),
});
```

응답이 이렇게 바뀐다.

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "입력값이 올바르지 않습니다.",
    "details": [{ "field": "오타", "reasons": ["property 오타 should not exist"] }]
  }
}
```

⚠️ **이건 계약 변경이다.** 지금 검증 실패는 `INVALID_REQUEST` 로 나가고 e2e 가 그것을
단언한다. `VALIDATION_FAILED` 로 바뀌면 그 테스트를 고쳐야 한다.
FE 는 `ERROR_MESSAGES` 에서 두 코드를 **같은 문구**로 이미 매핑해 뒀으므로 화면은 안 깨진다.

> **ADR-0004가 약속했으나 아직 지켜지지 않은 항목이다.** ADR-0004 "결과 · 쉬워지는 것" 에
> *"400 응답이 어떤 필드에서 왜 났는지 `class-validator` 가 메시지로 알려준다"* 고 적혀 있는데,
> 167이 실물로 확인한 응답은 `"message": "Bad Request Exception"` 한 줄이었다.
> **ADR을 고치는 게 아니라 이 티켓이 그 문장을 참으로 만든다.** 결과 문서에 그 사실을 적는다.

### 4-6. 4xx 를 서버 로그에 남긴다 (`requestId` 는 232)

지금 필터는 `status >= 500` 일 때만 `logger.error` 를 부른다. **4xx 는 아무 데도 안 남는다.**
167이 지적한 "클라이언트도 서버도 원인을 모른다" 의 나머지 절반이 이것이다.

```
지금:      클라이언트 ❌  서버 로그 ❌
details 만: 클라이언트 ✅  서버 로그 ❌   ← 만들어 놓고 안 찍으면 반만 풀린다
230 완료:  클라이언트 ✅  서버 로그 ✅   ← 단 요청끼리 구분은 아직 안 됨
232 완료:  위 + requestId 로 특정 요청을 지목
```

로깅 규칙을 이렇게 바꾼다.

- `5xx` → `logger.error` (지금과 같음)
- `4xx` → `logger.warn` + `code`·`details` ← **지금 없는 것**

**`requestId` 는 이 티켓에서 만들지 않는다.** 232가 한다 — 이유와 경계는 §6에 적었다.
`logger.warn` 은 `requestId` 없이도 `code`·`details` 를 찍을 수 있고, 232가 나중에
**인자 하나를 더하면** 완성된다.

> 구조화 로깅(Pino 등)으로 갈아타지 않는다. ADR-0000 "지금 넣지 않기로 한 것" 이
> `로깅 라이브러리 (Pino 등) | Nest 기본 Logger로 부족해질 때` 로 이미 정해 뒀다.

### 4-7. Swagger 반영

`ApiErrorBody` 에 `details?` 를 `@ApiProperty` 로 더한다. 221이 "필드 두 개를 한 줄씩
더하면 문서가 따라오도록 만들어 뒀다" 고 남긴 그 자리다(`requestId` 는 232가 나머지 한 줄).
`code` 의 `enum` 은 `ERROR_CODES` 에서 뽑으므로 `VALIDATION_FAILED` 가 자동으로 문서에 나타난다.

이것이 ADR-0004의 *"봉투 모양을 바꿔야 하면 `envelope.ts` 한 파일만 고치면 전 엔드포인트가
따라온다"* 를 실제로 시험하는 첫 사례다. 결과 문서에 성립 여부를 적는다.

---

## 5. 검증

`be/test/app.e2e-spec.ts` 의 `BoomController` 에 경로를 더해 **HTTP 경계에서** 확인한다.
(예외 필터는 유닛 테스트로 확인하기 어렵다 — 프레임워크가 던지는 경로가 절반이다.)

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `AppException` 코드가 그대로 나간다 | `/boom/domain` 이 `AppException('USER_LOGIN_ID_DUPLICATED', 409)` 를 던짐 → 응답 `error.code` 가 그 문자열, 상태 409 |
| 2 | 409가 `INTERNAL_ERROR` 로 떨어지지 않는다 | 위 응답이 `INTERNAL_ERROR` **가 아님**을 단언 (169를 막던 결함의 회귀 테스트) |
| 3 | 검증 실패에 `details` 가 붙는다 | `/boom/validated?field=값&오타필드=1` → `code === 'VALIDATION_FAILED'`, `details[0].field === '오타필드'` |
| 4 | 5xx 마스킹이 유지된다 | `/boom/server` → `message` 가 `undefined`, 본문에 `postgresql` 문자열 없음 (기존 테스트 유지) |
| 5 | 프레임워크 예외 폴백이 산다 | 없는 경로 → `NOT_FOUND` (기존 테스트 유지) |
| 6 | 4xx 가 서버 로그에 남는다 | `Logger.prototype.warn` 스파이 → 검증 실패 시 1회 호출, 인자에 `code`·`details` 포함 |
| 7 | 5xx 로깅이 유지된다 | `Logger.prototype.error` 스파이 → `/boom/server` 에서 1회 호출 |
| 8 | 성공 응답은 그대로 | `/health` → `{ success:true, data:{ db:'ok' } }` |
| 9 | 문서와 실제가 같다 | `pnpm dev` 후 `/api/v1/docs` 에서 `ApiErrorBody` 에 `details` 가 있고 `code` enum 에 `VALIDATION_FAILED` 가 있음 |

> `requestId` 관련 검증(모든 에러 응답에 실림 · `X-Request-Id` 이어받기 · 로그와 같은 값)은
> **232의 완료 기준**이라 여기서 확인하지 않는다.

실행 명령 (MR 직전 각각 **한 번만**):

```bash
pnpm test
```

```bash
pnpm lint
```

```bash
pnpm typecheck
```

> `pnpm test` 의 e2e 는 DB가 필요하다 (`/health` 가 DB를 친다). `pnpm infra:up` 이 떠 있어야 한다.

---

## 6. 하지 않을 것

- **도메인 코드를 미리 만들지 않는다** — `USER_LOGIN_ID_DUPLICATED` 는 169가 던질 때 169가 더한다.
  이 티켓은 그 코드가 **살아서 나갈 수 있는 길**만 만든다.
- **169의 코드를 대신 쓰지 않는다** — 회원가입 로직은 이 티켓 범위 밖이다.
- **레이트 리밋을 넣지 않는다** — 167 결과 문서가 남긴 항목이지만 별개 관심사다.
  `429` 는 폴백 표에만 채운다(§4-3). 실제로 429를 던지는 장치는 만들지 않는다.
- **구조화 로깅(Pino 등)으로 갈아타지 않는다** — ADR-0000 "지금 넣지 않기로 한 것" 이
  `Nest 기본 Logger로 부족해질 때` 로 이미 시점을 정해 뒀다. 아직 그 시점이 아니다.

### `requestId` 를 이 티켓에서 만들지 않는다 — 232로 넘긴다

232가 본문에 직접 분할선을 그어 뒀다 — *"분할 신호: requestId 생성·로그 연동만 떼어
별도 티켓으로 만들 수 있다."* 그 선을 그대로 쓴다.

**막히는 것이 없음을 확인했다.**

| requestId 가 없으면 | 막히나 |
|---|---|
| 169 회원가입 | ❌ 169를 막는 것은 `409 → INTERNAL_ERROR` 하나다 |
| FE | ❌ `client.ts:95` 가 `undefined` 를 그대로 넘기고 `types.ts:47` 이 optional 이다 |
| 230 완료 기준 | ❌ 원문에 `requestId` 가 없다 (체크리스트에만 있었고, 그 줄은 232로 옮긴다) |
| Swagger | ❌ 나중에 `@ApiProperty` 한 줄. 파괴적이지 않다 |
| 232 완료 기준 | ✅ 오히려 232에 맞는다 — 232 완료 기준이 이미 requestId 중심으로 쓰여 있다 |

**232가 판단할 재료** (결과 문서에 남긴다):

- `AsyncLocalStorage` 는 **Node 내장**(`node:async_hooks`)이라 그 자체로는 새 의존성이 아니다.
  의존성 얘기가 나오는 것은 Nest 배선용 래퍼(`nestjs-cls` 등)를 얹을 때다.
- 에러 응답에 넣는 주체는 필터이고 필터는 `req` 를 손에 들고 있다. **미들웨어에서
  `randomUUID()` 를 `req` 에 붙이는 것으로 충분**하고 ALS 는 필요 없다는 것이 내 조사 결과다.
- ALS 가 필요해지는 시점은 **서비스·리포지토리 깊은 곳의 로그**에도 같은 ID를 찍고 싶을 때다.
  지금 서비스 코드에서 로그를 찍는 곳이 하나도 없다. 인덱서는 HTTP 요청이 아니라 해당 없음.
- ALS 를 쓰지 않기로 정하면 **ADR-0000 "지금 넣지 않기로 한 것" 표에 한 줄 추가**하는 것이
  이 저장소의 관례다 (그 표 머리말: "같은 논의를 반복하지 않기 위해서다").
- 이름 충돌 주의 — 응모 투입 API는 **요청 바디**에 멱등키 용도의 `requestId` 를 받는다
  (`fe/src/app/api/client.ts:52`). 에러 응답의 `requestId` 와 다른 값이다.
- 성공 응답에는 넣지 않는 편이 낫다. 봉투가 바뀌어 FE `ApiSuccess` 타입과 어긋난다.
- **`ERROR_CODES` 를 `packages/shared` 로 옮기지 않는다** — FE·BE 가 코드를 공유하면 좋겠지만
  범위가 커진다. FE 는 지금 `types.ts` 에 자기 목록을 들고 있고 그대로 둔다.
- **`docs/api_convention.md` 를 만들지 않는다** — 221이 남긴 별도 후속 티켓이다.
- **`clients/chain/*` 의 `new Error(...)` 3곳을 건드리지 않는다** — 부팅 시 설정 오류이고
  HTTP 응답 경로가 아니다.

---
## 7. 확정된 결정 (사용자 승인 · 2026-09-01)

### ① 도메인 코드는 이 티켓에서 넣지 않는다 — 169가 넣는다

`USER_LOGIN_ID_DUPLICATED` 등은 169(같은 담당자)가 실제로 던질 때 `codes.ts` 에 더한다.
이 티켓은 접두사 규약(`USER_` · `BET_` · `WALLET_`)만 주석으로 남긴다.

**근거** — `envelope.ts` 의 `ApiErrorBody.code` 가 `enum: Object.values(ERROR_CODES)` 라서
`codes.ts` 에 상수를 더하면 **문서의 "가능한 값" 목록이 자동으로 늘어난다.** 게다가
`ApiErrorBody` 는 전 엔드포인트가 공유하므로, 아무도 안 던지는 코드를 미리 넣으면
`/health` 의 에러 문서에까지 그 코드가 뜬다. FE 가 **오지 않을 코드에 분기를 만들 수 있다.**

### ② 폴백 코드 이름 — 새 이름을 추가한다. FE 수정은 필요 없다

| 상태 | 폴백 코드 |
|---|---|
| 400 | `INVALID_REQUEST` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `TOO_MANY_REQUESTS` |

**FE 파일은 고치지 않는다.** `fe/src/app/types.ts:47` 이 `code: string` 으로 열려 있고
`client.ts` 의 `ERROR_MESSAGES` 가 `Record<string, string>` 이라 모르는 코드는
`FALLBACK_MESSAGE` 로 떨어진다. 타입도 화면도 깨지지 않는다.

409를 `INVALID_REQUEST` 로 몰지 않은 이유 — 그러면 FE 가 "입력값을 확인해 주세요." 를 띄운다.
중복 충돌인데 입력 형식 문제라고 안내하는 **조용히 틀린 문구**가 된다. 중립적인 폴백 문구가 낫다.

FE 가 원하면 나중에 `ERROR_MESSAGES` 에 문구를 더할 수 있다 — **선택 사항이고 넘기는 일이 아니다.**
결과 문서에 그렇게 적는다.

> 이 폴백은 거의 타지 않는다. 도메인 코드는 `AppException` 으로 나가고, 폴백은 프레임워크가
> 던졌거나 우리가 실수로 맨 `HttpException` 을 던졌을 때의 안전망이다.

### ③ 검증 실패 코드를 `VALIDATION_FAILED` 로 바꾼다

FE 는 이미 준비돼 있다 — `types.ts` 의 `CommonErrorCode` 에 있고 `client.ts` 의
`ERROR_MESSAGES` 에 문구까지 있다. **FE 변경 0건**이고, 안 바꾸면 FE 가 준비해 둔 코드가
계속 죽은 채로 남는다.

BE 에서 고칠 것은 `app.e2e-spec.ts` 의 단언 한 줄뿐이다. FE 118이 아직 `해야 할 일` 이라
지금이 가장 싸다.

### ④ 4xx 는 전부 `logger.warn` 으로 남긴다

401·404를 제외하지 않는다. 지금 문제는 "로그가 시끄럽다" 가 아니라 **"아무것도 안 남는다"** 다.
FE 가 붙은 뒤 실제로 시끄러우면 그때 줄인다.

---

> ✅ 계획 확정. 구현에 들어간다.
