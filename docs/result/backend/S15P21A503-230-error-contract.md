# [S15P21A503-230] HTTP 에러 응답 계약 정비 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-230](https://ssafy.atlassian.net/browse/S15P21A503-230) [BE] HTTP 에러 응답 계약 정비 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 브랜치 | `chore/S15P21A503-230-error-contract` |
| 계획서 | [`docs/plan/backend/S15P21A503-230-error-contract.md`](../../plan/backend/S15P21A503-230-error-contract.md) |
| 관련 티켓 | [S15P21A503-232](https://ssafy.atlassian.net/browse/S15P21A503-232) — `requestId` 를 넘겼다 (§4) |
| 결과 | **서비스가 던진 에러 코드가 그대로 응답에 나간다.** 400 을 받으면 어느 필드가 왜 틀렸는지 알 수 있고, 그 원인이 서버 로그에도 남는다. 5xx 마스킹은 그대로다. |

---

## §0. 개념 정리

| 말 | 뜻 |
|---|---|
| **HTTP 상태 코드** | `400` · `409` 같은 숫자. 표준이라 종류가 적고 **한 숫자에 여러 사유가 섞인다** |
| **에러 코드** | `USER_LOGIN_ID_DUPLICATED` 같은 우리 문자열. 사유를 하나로 특정한다 |
| **봉투(envelope)** | 모든 응답을 감싸는 껍데기. 실패는 `{ success: false, error: {...} }` |
| **예외 필터** | 던져진 예외를 HTTP 응답으로 바꾸는 NestJS 장치. 우리 것은 `AllExceptionsFilter` |
| **`ValidationPipe`** | 요청이 DTO 모양과 맞는지 검사하고 아니면 400 을 내는 장치 (ADR-0004) |
| **`details`** | 검증 실패 시 "어느 필드가 왜 틀렸는지" 를 담는 배열 |

### 왜 필요했나

**프론트가 실패 사유를 구분할 수 없었다.**

예전 필터는 HTTP 상태에서 에러 코드를 **역산**했다.

```ts
const STATUS_TO_CODE = { 400: 'INVALID_REQUEST', 401: …, 403: …, 404: … };
const code = STATUS_TO_CODE[status] ?? 'INTERNAL_ERROR';
```

두 가지가 동시에 깨져 있었다.

**① 표에 없는 4xx 가 서버 장애로 둔갑했다.** 409 를 던지면 표에 없으니 `INTERNAL_ERROR` 가
나갔다. 프론트는 "아이디가 중복입니다" 대신 "잠시 후 다시 시도해 주세요" 를 띄운다.
이것 때문에 [S15P21A503-169](https://ssafy.atlassian.net/browse/S15P21A503-169)(회원가입)가
착수할 수 없었다 — 아이디 중복은 전형적인 409 다.

**② 400 의 원인이 어디에도 남지 않았다.** `class-validator` 는 `property 오타 should not
exist` 라는 상세를 실제로 만드는데, 필터가 `exception.message`(겉면)만 꺼내 쓰고 안쪽을
버렸다. 게다가 로깅을 `status >= 500` 에서만 해서 **서버 로그에도 안 남았다.**
[S15P21A503-167](https://ssafy.atlassian.net/browse/S15P21A503-167) 이 실물로 확인한 응답:

```json
{ "success": false, "error": { "code": "INVALID_REQUEST", "message": "Bad Request Exception" } }
```

문제의 뿌리는 표에 줄을 안 채운 게 아니라 **방향**이었다. 상태 400 하나가 수십 가지 사유를
뭉뚱그리므로 역산으로는 사유를 구분할 수 없다. 그래서 **던지는 쪽이 코드를 명시**하도록 뒤집었다.

---

## §1. 무엇이 어디에 생겼나

```
be/src/
├── common/errors/
│   ├── codes.ts                        ← 코드 4종 추가 + 도메인 접두사 규약 주석
│   └── app.exception.ts                ← 신규. 코드를 실어 던지는 예외
├── common/filters/
│   └── all-exceptions.filter.ts        ← 역산을 폴백으로 강등 · details · 4xx 로깅
├── common/swagger/envelope.ts          ← ApiErrorBody 에 details 추가
└── bootstrap.ts                        ← ValidationPipe 에 exceptionFactory
be/test/app.e2e-spec.ts                 ← 신규 4건 + 기존 1건 갱신
docs/ARCHITECTURE.md                    ← 에러 코드 표·봉투 예시 갱신
```

### 응답이 어떻게 바뀌었나

| 상황 | 이전 | 이후 |
|---|---|---|
| 서비스가 409 를 던짐 | `INTERNAL_ERROR` (500 처럼 보임) | **던진 코드 그대로** |
| DTO 검증 실패 | `INVALID_REQUEST` / `"Bad Request Exception"` | `VALIDATION_FAILED` + `details` |
| 4xx 서버 로그 | 없음 | `logger.warn` 에 `code`·`details` |
| 5xx | 마스킹 + `logger.error` | **그대로** |

### 코드 결정 순서

```
1) AppException 인가?  → exception.code 를 그대로 쓴다      (도메인이 정한 코드)
2) HttpException 인가? → STATUS_FALLBACK_CODE[status]       (프레임워크가 던진 것)
3) 그 외               → INTERNAL_ERROR
```

---

## §2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `app.exception.ts` — 방향을 뒤집는 한 개의 클래스

```ts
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

169 가 쓸 모양은 이렇다.

```ts
throw new AppException(
  'USER_LOGIN_ID_DUPLICATED',
  HttpStatus.CONFLICT,
  '이미 사용 중인 아이디입니다.',
);
```

`code` 를 `string` 으로 열어 둔 것은 도메인 코드가 트랙마다 늘어나기 때문이다.
프론트도 같은 이유로 `code` 를 `string` 으로 받는다(`fe/src/app/types.ts`).

### 2-2. 역산은 **지우지 않았다** — 폴백으로 강등했다

티켓 문구는 "역산 제거" 지만 **완전 제거는 불가능하다.** 우리가 던지지 않는 예외가 있다.

| 누가 던지나 | 예 |
|---|---|
| Nest 라우터 | 없는 경로 → `NotFoundException`(404) |
| `ValidationPipe` | DTO 불일치 → 400 |
| Guard (169 이후) | 토큰 없음 → `UnauthorizedException`(401) |

이것들은 코드를 실을 수 없으므로 상태로 이름을 붙여 줄 수밖에 없다. **표를 없애면
그것들이 전부 `INTERNAL_ERROR` 가 되어 지금보다 나빠진다.** 그래서 표는 남기되
1순위에서 최후 수단으로 내리고, 비어 있던 409·422·429 를 채웠다.

```ts
const STATUS_FALLBACK_CODE: Record<number, string> = {
  400: INVALID_REQUEST, 401: UNAUTHORIZED, 403: FORBIDDEN, 404: NOT_FOUND,
  409: CONFLICT,        422: UNPROCESSABLE_ENTITY,         429: TOO_MANY_REQUESTS,
};
```

**409 를 `INVALID_REQUEST` 로 몰지 않은 이유.** 그러면 프론트가 "입력값을 확인해 주세요."
를 띄운다 — 중복 충돌인데 입력 형식 문제라고 안내하는 **조용히 틀린 문구**가 된다.
`CONFLICT` 라는 모르는 코드가 오면 프론트는 중립적인 폴백 문구를 띄운다. 그쪽이 정직하다.

### 2-3. `codes.ts` — 공통 코드만 늘리고, 도메인 코드는 규약만 남겼다

추가한 것은 `VALIDATION_FAILED` · `CONFLICT` · `UNPROCESSABLE_ENTITY` · `TOO_MANY_REQUESTS` 넷이다.
**`USER_*` 같은 도메인 코드는 넣지 않았다.**

이유는 문서 때문이다. `envelope.ts` 의 `ApiErrorBody.code` 가 이렇게 돼 있다.

```ts
@ApiProperty({ enum: Object.values(ERROR_CODES), … })
code!: string;
```

즉 `codes.ts` 에 상수를 더하면 **Swagger 문서의 "가능한 값" 목록이 자동으로 늘어난다.**
게다가 `ApiErrorBody` 는 전 엔드포인트가 공유하므로, 아무도 안 던지는 코드를 미리 넣으면
`/health` 의 에러 문서에까지 그 코드가 뜬다. 프론트가 **오지 않을 코드에 분기를 만들 수 있다.**

그래서 접두사 규약(`USER_` · `BET_` · `WALLET_`)과 자리만 주석으로 정하고, 실제 코드는
**그것을 던지는 티켓이** 더하도록 했다. 169 가 첫 사례가 된다.

> ⚠️ **정정(S15P21A503-168): 접두사 규약은 지웠다. "던지는 티켓이 더한다" 는 남는다.**
>
> 한 문단에 성격이 다른 두 가지가 섞여 있었다.
>
> | | 판정 |
> |---|---|
> | *"그것을 던지는 티켓이 더한다"* | ✅ **남긴다.** 바로 위에 적힌 대로 `ApiErrorBody` 의 `enum` 이 전 엔드포인트에 공유된다는 **기술적 근거**가 있다 |
> | *"접두사는 `USER_`·`BET_`·`WALLET_`"* | ❌ **지웠다.** 합의 근거가 없고 이미 머지된 FE 계약과 충돌했다 |
>
> 이력을 보면 순서가 반대였다.
>
> ```
> 2026-08-26  b105b6e  이예준    [S15P21A503-44]   codes.ts 최초 작성 — 접두사 규약 없음
> 2026-08-31  37f915b  im020418  [S15P21A503-210]  FE 가 NONCE_EXPIRED · SIGNATURE_INVALID 확정 (머지됨)
> 2026-09-01  748d56d  조은진    [S15P21A503-230]  접두사 규약을 새로 씀  ← 이 티켓
> ```
>
> **FE 이름이 먼저 머지됐고 규약이 나중에 얹혔다.** 한 사람이 쓴 문장이 다른 파트의 계약과
> 어긋난 채 `codes.ts` 와 `ARCHITECTURE.md` 에 규약처럼 남아 있었고, 그대로 뒀으면 169
> 담당자가 그것을 팀 규약으로 알고 FE 파일을 고치러 갔을 것이다.
>
> 168 이 지운 이유는 **그 규약을 따르는 코드가 아직 0줄**이라 그때가 가장 쌌기 때문이다
> (도메인 구획이 비어 있고 168 도 코드를 더하지 않는다). 주석과 산문만 바뀌어 **동작 변경은
> 없다.** 코드 이름을 무엇으로 할지는 여전히 그것을 던지는 티켓(169)이 정한다.

### 2-4. `bootstrap.ts` — `details` 는 `exceptionFactory` 에서 나온다

`ValidationPipe` 의 기본 동작이 상세를 버리는 지점이다. 거기를 갈아 끼웠다.

```ts
exceptionFactory: (errors) =>
  new AppException(
    ERROR_CODES.VALIDATION_FAILED,
    HttpStatus.BAD_REQUEST,
    '입력값이 올바르지 않습니다.',
    errors.map((e) => ({
      field: e.property,
      reasons: Object.values(e.constraints ?? {}),
    })),
  ),
```

응답이 이렇게 된다.

```json
{ "success": false,
  "error": { "code": "VALIDATION_FAILED",
             "message": "입력값이 올바르지 않습니다.",
             "details": [{ "field": "오타필드",
                           "reasons": ["property 오타필드 should not exist"] }] } }
```

**`INVALID_REQUEST` → `VALIDATION_FAILED` 로 바꾼 것은 계약 변경이다.** 그런데 프론트는
`fe/src/app/types.ts` 의 `CommonErrorCode` 에 이 코드를 이미 갖고 있고 `client.ts` 의
`ERROR_MESSAGES` 에 문구까지 준비해 뒀다. **프론트 변경 0건**이고, 오히려 안 바꾸면
프론트가 준비해 둔 코드가 계속 죽은 채로 남는다. FE 118 이 아직 착수 전이라 지금이 가장 싸다.

이 코드는 단순한 이름이 아니라 **"`details` 에 필드별 사유가 들어 있다"는 신호**다.
프론트가 인라인 필드 오류를 그릴지 이 값으로 정할 수 있다.

### 2-5. 4xx 를 로그에 남긴다

```ts
if (status >= 500) this.logger.error(exception);
else this.logger.warn({ status, code, details });
```

`details` 를 만들어 놓고 로깅을 안 하면 **"클라이언트는 원인을 아는데 서버 로그엔 여전히
아무것도 없다"** 가 된다. 167 이 지적한 문제가 반만 풀린다.

401·404 도 제외하지 않고 전부 남긴다. 지금 문제는 "로그가 시끄럽다" 가 아니라
**"아무것도 안 남는다"** 이기 때문이다. 프론트가 붙은 뒤 실제로 시끄러우면 그때 줄인다.

구조화 로깅(Pino 등)으로 갈아타지 않았다 — ADR-0000 "지금 넣지 않기로 한 것" 이
`Nest 기본 Logger로 부족해질 때` 로 이미 시점을 정해 뒀고, 아직 그 시점이 아니다.

### 2-6. ADR-0004 가 약속했던 문장이 이제 참이 됐다

[`docs/adr/0004-request-validation.md`](../../adr/0004-request-validation.md) "결과 · 쉬워지는 것" 에
이런 줄이 있다.

> "400 응답이 어떤 필드에서 왜 났는지 `class-validator` 가 메시지로 알려준다"

**작성 시점에는 사실이 아니었다.** 필터가 상세를 버리고 있었기 때문이다(167 이 확인).
ADR 을 고치지 않았다 — 이 티켓이 그 문장을 실제로 참으로 만들었기 때문이다.

같은 ADR 의 *"봉투 모양을 바꿔야 하면 `envelope.ts` 한 파일만 고치면 전 엔드포인트가
따라온다"* 도 이번에 처음 시험됐다. **성립했다** — `details` 필드를 `ApiErrorBody` 에 한 번
더하니 문서 전체가 따라왔고, 컨트롤러는 한 곳도 고치지 않았다.

---

## §3. 검증 결과

### 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm test` | ✅ shared 50 · be 단위 88 · e2e 19 통과 |
| `pnpm lint` | ✅ 통과 |
| `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |

> e2e 의 `8 todo` 는 인덱서·리플레이 통합 테스트의 기존 항목이고 이 티켓과 무관하다.
>
> 환경 특이사항 — 셸 기본 `node` 가 v24 였다. 프로젝트는 Node 22 고정(`.nvmrc` · `engines`)이라
> `fnm` 의 v22.23.2 로 실행했다. 검증 결과에는 영향이 없지만, PATH 에 v24 가 먼저 잡혀 있으면
> `pnpm` 이 engine 경고를 낸다.

### e2e 로 확인한 계약

`app.e2e-spec.ts` 의 `BoomController` 에 테스트 전용 경로를 붙여 **HTTP 경계에서** 확인했다.
예외 필터는 절반이 프레임워크가 던지는 경로라 유닛 테스트로는 확인이 안 된다.

| 확인 | 방법 | 결과 |
|---|---|---|
| 던진 코드가 그대로 나간다 | `/boom/domain` 이 `AppException('USER_LOGIN_ID_DUPLICATED', 409)` 를 던짐 | ✅ 코드·메시지 일치 |
| **409 가 `INTERNAL_ERROR` 로 안 떨어진다** | 위 응답 코드 단언 (회귀 테스트) | ✅ |
| 검증 실패에 `details` 가 붙는다 | `?field=값&오타필드=1` | ✅ `VALIDATION_FAILED` + `details[0].field === '오타필드'` |
| 4xx 가 로그에 남는다 | `Logger.prototype.warn` 스파이 | ✅ 1회 호출, `code`·`details` 포함 |
| 5xx 로깅이 유지된다 | `Logger.prototype.error` 스파이 | ✅ 1회 호출 |
| 5xx 마스킹이 유지된다 | `/boom/server` | ✅ `message` 없음, 본문에 `postgresql` 없음 |
| 프레임워크 폴백이 산다 | 없는 경로 | ✅ `NOT_FOUND` |
| 4xx 메시지 전달 | `/boom/client` | ✅ 그대로 |
| 성공 응답 불변 | `/health` | ✅ `{ success:true, data:{ db:'ok' } }` |

### 문서 확인

`ApiErrorBody` 에 `details` 가 생기고 `code` 의 `enum` 에 새 코드 4종이 나타나는 것을
`envelope.ts` 의 생성 방식(`Object.values(ERROR_CODES)`)으로 확인했다.

⚠️ **`/api/v1/docs` 를 브라우저로 직접 열어 보지는 않았다.** 아래 "실행하지 못한 검증" 참조.

---

## §4. 하지 않은 것 · 넘긴 것

### `requestId` 는 [S15P21A503-232](https://ssafy.atlassian.net/browse/S15P21A503-232) 가 한다

232 는 원래 이 티켓과 90% 겹치는 중복 티켓이었다. 담당자끼리 정리해서 **232 본문이 스스로
제안한 분할선**을 그대로 썼다 — *"분할 신호: requestId 생성·로그 연동만 떼어 별도 티켓으로
만들 수 있다."* 230 티켓 본문도 그에 맞춰 갱신했다.

**막히는 것이 없음을 확인하고 넘겼다.**

| `requestId` 가 없으면 | 막히나 |
|---|---|
| 169 회원가입 | ❌ 169 를 막던 것은 409 하나뿐이고, 그것이 이 티켓에서 풀렸다 |
| 프론트 | ❌ `client.ts:95` 가 `undefined` 를 그대로 넘기고 `types.ts:47` 이 optional 이다 |
| Swagger | ❌ `ApiErrorBody` 에 `@ApiProperty` 한 줄이면 된다 |

**232 가 판단할 재료** (조사해 둔 것):

- `AsyncLocalStorage` 는 **Node 내장**(`node:async_hooks`)이라 그 자체로는 새 의존성이 아니다.
  의존성 얘기는 Nest 배선용 래퍼(`nestjs-cls` 등)를 얹을 때만 나온다.
- 에러 응답에 넣는 주체는 필터이고 필터는 `req` 를 손에 들고 있다. **미들웨어에서
  `randomUUID()` 를 `req` 에 붙이는 것으로 충분**하고 ALS 는 필요 없어 보인다.
- ALS 가 필요해지는 시점은 **서비스·리포지토리 깊은 곳의 로그**에도 같은 ID 를 찍고 싶을 때다.
  지금 서비스 코드에서 로그를 찍는 곳이 하나도 없다. 인덱서는 HTTP 요청이 아니라 해당 없음.
- ALS 를 안 쓰기로 정하면 **ADR-0000 "지금 넣지 않기로 한 것" 표에 한 줄 추가**하는 것이
  이 저장소의 관례다 (표 머리말: "같은 논의를 반복하지 않기 위해서다").
- ⚠️ **이름 충돌 주의** — 응모 투입 API 는 **요청 바디**에 멱등키 용도의 `requestId` 를 받는다
  (`fe/src/app/api/client.ts:52`). **에러 응답의 `requestId` 와 다른 값이다.**
- 성공 응답에는 넣지 않는 편이 낫다. 봉투가 바뀌어 프론트 `ApiSuccess` 타입과 어긋난다.

### 범위 밖으로 두고 온 것

- **레이트 리밋을 만들지 않았다.** `429` 는 폴백 표에만 채웠다 — 지금 429 를 던지는 장치는
  없다. 167 결과 문서가 남긴 "아이디 열거 가능" 항목은 여전히 열려 있다.
- **도메인 코드를 미리 만들지 않았다** (§2-3).
- **`clients/chain/*` 의 `new Error(...)` 3곳을 건드리지 않았다** — 부팅 시 설정 오류이고
  HTTP 응답 경로가 아니다.
- **`docs/api_convention.md` 를 만들지 않았다** — 221 이 남긴 후속 티켓 둘 중 나머지 하나이고
  **아직 등록되지 않았다.** 순서상 이 티켓 뒤가 맞다 (에러 봉투가 방금 바뀌었으므로).

---

## §5. 아직 안 끝난 것 / 남은 위험

### 완료 기준 중 못 채운 것

없다. 갱신된 완료 기준 3가지를 e2e 로 확인했다 — 던진 코드가 그대로 나가고,
400 원인을 필드 단위로 알 수 있고, 그 원인이 서버 로그에도 남는다. 5xx 마스킹도 유지된다.

### 실행하지 못한 검증

**`/api/v1/docs` 를 브라우저로 열어 눈으로 대조하지 못했다.** 문서 생성 방식이
`Object.values(ERROR_CODES)` 라 코드가 따라오는 것은 구조적으로 보장되지만, 221 이
"문서와 실제가 같은지 눈으로 대조" 를 기준으로 삼았으므로 같은 급의 확인은 아니다.
`pnpm dev` 후 확인이 필요하다.

**프론트와 실제로 붙여 보지 못했다.** FE 118 이 아직 `해야 할 일` 이다.

### 남은 위험

1. **중첩 DTO 의 `details` 가 비어 있게 된다.** `exceptionFactory` 가 최상위 `errors` 만
   훑고 `children` 은 펼치지 않는다. 지금 중첩 DTO 가 없어서 일부러 단순하게 뒀다.
   중첩 DTO 를 처음 만드는 사람이 `reasons: []` 를 보게 된다 — 그때 펴야 한다.
2. **`AppException` 을 안 쓰고 맨 `HttpException` 을 던지면 폴백으로 떨어진다.**
   동작은 하지만 사유가 뭉뚱그려진다. 도메인 예외는 `AppException` 으로 던지는 것이 규약이다.
   지금은 강제 장치가 없다 — 리뷰에서 보는 수밖에 없다.
3. **프론트가 새 코드 3종의 문구를 아직 모른다.** `CONFLICT` · `UNPROCESSABLE_ENTITY` ·
   `TOO_MANY_REQUESTS` 가 오면 중립적인 폴백 문구가 뜬다. 깨지지 않고 틀리지도 않는다.
   **선택 사항**으로 프론트 `ERROR_MESSAGES` 에 문구를 더하면 안내가 좋아진다 —
   필수가 아니므로 별도 티켓으로 만들지 않았다.
4. **`details` 의 타입이 `unknown` 이다.** 지금은 검증 실패에서만 채워지고 모양이 하나뿐이라
   구조를 고정하지 않았다. 다른 종류의 `details` 가 생기면 그때 타입을 정해야 한다.
