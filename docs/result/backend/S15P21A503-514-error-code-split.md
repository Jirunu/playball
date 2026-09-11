# [BE] 원인이 뭉친 401·409 응답에 원인별 error.code 부여 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-514](https://ssafy.atlassian.net/browse/S15P21A503-514) |
| 브랜치 | `feature/S15P21A503-514-error-code-split` (base `develop` = `c6cdf9f`) |
| 계획서 | [`docs/plan/backend/S15P21A503-514-error-code-split.md`](../../plan/backend/S15P21A503-514-error-code-split.md) |
| 관련 | [S15P21A503-432](https://ssafy.atlassian.net/browse/S15P21A503-432) · [S15P21A503-505](https://ssafy.atlassian.net/browse/S15P21A503-505) (FE 요청 원본) |

**한 줄 결과** — 로그인 실패가 미인증과 같은 코드로 나가던 것과, 응모 관련 409 아홉 자리가 전부 `CONFLICT` 하나로 나가던 것을 **원인별 코드 7개로 갈랐다.** HTTP 상태와 사용자 문구는 하나도 바뀌지 않았다.

---

## §0 개념 정리 — 먼저 잡고 갈 용어

이 프로젝트의 실패 응답은 **봉투(envelope)** 라는 고정된 모양으로 나간다.

```json
{ "success": false,
  "error": { "code": "RAFFLE_CLOSED", "message": "응모가 마감된 이벤트입니다.", "requestId": "..." } }
```

| 용어 | 뜻 |
|---|---|
| **HTTP 상태 코드** | `401` · `409` 같은 숫자. 표준이라 뜻이 넓다 — 409 는 그냥 "리소스 상태와 충돌" 이다 |
| **`error.code`** | 우리가 정한 문자열. **화면이 분기하는 근거는 이것 하나다** |
| **`error.message`** | 사람이 읽는 한국어 문장. **프론트가 이것으로 분기하는 것은 금지**([`api_convention`](../../api_convention.md) §3) — 문구를 다듬는 순간 조용히 깨지기 때문이다 |

그래서 **한 경로가 같은 HTTP 상태를 여러 이유로 낸다면, 이유마다 `error.code` 가 달라야 한다.** 코드가 하나면 화면은 원인을 알 방법이 없다. 이 티켓이 고친 것이 정확히 그 상황이다.

용어 하나 더 — **멱등키(`requestId`)**: 응모 투입은 같은 요청이 두 번 도착해도 한 번만 차감되어야 한다. 그래서 프론트가 요청마다 UUID 를 실어 보내고, 서버는 그 값에 UNIQUE 제약을 걸어 중복을 막는다.

---

## 1. 구조 — 무엇이 어디에 생겼나

에러 코드는 **한 파일에 전부 모여 있다.**

```
be/src/common/errors/codes.ts      ← ERROR_CODES 카탈로그 (이번에 7개 추가)
         │
         ├── 각 서비스가 AppException 을 만들 때 가져다 쓴다
         └── be/src/common/swagger/envelope.ts 가 Swagger enum 을 만든다
```

### 1-1. 이번에 추가한 코드 7개

| 코드 | HTTP | 어디서 나가나 |
|---|---|---|
| `INVALID_CREDENTIALS` | 401 | `POST /auth/log-in` — 아이디·비밀번호 불일치 |
| `RAFFLE_NOT_OPENED` | 409 | 투입 — 아직 시작 전 |
| `RAFFLE_CLOSED` | 409 | 투입 — 마감됨 |
| `RAFFLE_ALREADY_DRAWN` | 409 | 투입 · 관리자 추첨 — 이미 추첨 끝남 |
| `RAFFLE_REQUEST_ID_REUSED` | 409 | 투입 — 그 멱등키가 **다른 내용**에 이미 쓰임 |
| `RAFFLE_ENTRY_IN_PROGRESS` | 409 | 투입 — **같은** 요청이 동시에 두 번 들어옴 |
| `RAFFLE_NOT_CLOSED` | 409 | 관리자 추첨 — 아직 마감 전 |
| `RAFFLE_NOT_DRAWN` | 409 | 결과 조회 — 아직 추첨 전 |

> 표는 8줄이지만 코드는 7개다 — `RAFFLE_ALREADY_DRAWN` 을 투입과 추첨이 함께 쓴다.

### 1-2. 바뀐 것과 안 바뀐 것

| | 전 | 후 |
|---|---|---|
| HTTP 상태 | 401 / 409 | **그대로** |
| `error.message` | "응모가 마감된 이벤트입니다." 등 | **그대로** |
| `error.code` | `UNAUTHORIZED` / `CONFLICT` | **원인별로 갈림** |

프론트는 지금 `message` 로 분기하지 않으므로 **문구를 그대로 둔 것이 중요하다** — 이번 변경으로 화면 문구가 달라지지 않는다.

### 1-3. 건드린 파일

```
be/src/common/errors/codes.ts                              +74   코드 7개 + 근거 주석
be/src/modules/auth/auth.service.ts                          6   invalidCredentials() 1줄 + 주석
be/src/modules/auth/auth.controller.ts                       9   Swagger 설명
be/src/modules/raffle-events/raffle-entries.service.ts      18   throw 5자리 + JSDoc
be/src/modules/raffle-events/raffle-draw.service.ts         10   throw 3자리 + JSDoc
be/src/modules/raffle-events/raffle-events.service.ts        4   throw 1자리 + JSDoc
be/src/modules/raffle-events/*.controller.ts                16   Swagger 설명 3개
docs/api_convention.md                                       7   §4 에 근거 · 일반 규칙
── 테스트 ──────────────────────────────────────────────────────
be/src/modules/auth/auth.service.spec.ts                    22   단언 3 + 신규 1
be/src/modules/raffle-events/raffle-entries.service.spec.ts 55   단언 4 + 신규 2
be/src/modules/raffle-events/raffle-draw.service.spec.ts    14   단언 3
be/src/modules/raffle-events/raffle-events.service.spec.ts   4   단언 1
be/test/{auth-login,raffle-entry,raffle-draw,raffle-result}.e2e-spec.ts  단언 6
```

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `codes.ts` — 카탈로그에 근거를 남긴다

이 파일은 상수 목록이지만 **주석이 본문이다.** 기존 도메인(`BET_*` · `CLAIM_*` · `WITHDRAW_*`)이 전부 "왜 이 코드를 따로 뒀는지"를 적어 두었고, 같은 방식을 따랐다.

`INVALID_CREDENTIALS` 에는 **나누면 안 되는 선**을 적었다.

```ts
/**
 * 🔴 아이디 부존재와 비밀번호 불일치를 이 코드 아래에서 더 나누지 않는다. 나누면
 * 응답만 보고 계정 존재 여부를 알 수 있다. …
 */
INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
```

`RAFFLE_ENTRY_IN_PROGRESS` 에는 **왜 옆의 코드와 갈라야 하는지**를 적었다 — 이것이 이번 작업에서 가장 값이 큰 구분이라서다(2-3 참조).

### 2-2. `auth.service.ts` — 팩토리 한 줄

로그인 실패는 두 경로에서 나는데(아이디 없음 · 비밀번호 틀림), **둘 다 `invalidCredentials()` 라는 팩토리 하나를 부른다.** 그래서 고친 것은 그 팩토리의 첫 인자 한 줄이다.

```ts
private invalidCredentials(): AppException {
  return new AppException(
    ERROR_CODES.INVALID_CREDENTIALS,   // ← UNAUTHORIZED 였다
    HttpStatus.UNAUTHORIZED,           // ← 상태는 그대로
    INVALID_CREDENTIALS,               // ← 문구도 그대로
  );
}
```

이 구조가 **보안 장치**다. 두 경로가 팩토리를 공유하는 한 응답이 갈릴 수 없다. 팩토리 위 JSDoc 에 그 이유를 못 박아 뒀다 — 다음 사람이 "로그인 실패도 원인별로 나누자"고 할 때 여기서 걸리게 하려는 것이다.

> 같은 목적의 장치가 하나 더 있다: 아이디가 없어도 더미 해시로 비밀번호 검증을 한 번 돌린다(`DUMMY_PASSWORD_HASH`). 응답 **시간**까지 맞춰서 계정 존재 여부를 숨긴다.

**`unauthenticated()` · `sessionExpired()` 는 건드리지 않았다.** 토큰이 없거나 위조·만료된 401 은 "세션이 끝났다"는 뜻이고, 프론트가 로그인 상태를 내리는 것이 맞다.

### 2-3. `raffle-entries.service.ts` — 다섯 자리, 그중 하나가 핵심

투입 경로는 409 를 **다섯 가지 이유로** 던진다. FE 요청 문서는 네 가지만 알고 있었는데, 조사 중 다섯째를 찾았다.

```ts
// 선조회를 지나온 뒤에 같은 키가 들어왔다는 뜻이다 — 동시에 두 번 보낸 경우다.
// 트랜잭션이 되감기므로 차감은 남지 않는다.
if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === 'P2002') {
  throw new AppException(
    ERROR_CODES.RAFFLE_ENTRY_IN_PROGRESS,   // ← CONFLICT 였다
    HttpStatus.CONFLICT,
    '이미 처리 중인 요청입니다.',
  );
}
```

**왜 이 한 자리가 중요한가.** 프론트는 코드로 원인을 알 수 없어서, 409 를 받으면 이벤트를 다시 읽어 단계를 되짚는 **소거법**을 썼다.

```
409 도착 → GET /raffle-events/{id} 재조회
  BEFORE_OPEN → 시작 전 안내
  CLOSED      → 마감 안내
  DRAWN       → 추첨 완료 안내
  OPEN        → "남은 원인은 멱등키 충돌뿐" → 그 안내
```

마지막 줄의 가정이 **틀렸다.** `OPEN` 인데 409 인 경우가 둘이었다 — 멱등키가 다른 내용에 쓰인 경우와, 같은 요청이 동시에 두 번 온 경우. 프론트는 둘 다 이렇게 안내하고 있었다:

> "이 요청은 이미 **다른 내용으로** 처리되었습니다 / **화면을 새로 열고** 다시 시도해 주세요"

동시 전송의 경우 이 안내는 **두 번 틀렸다.** 사실이 아니고(같은 내용이다), 화면을 새로 열게 하면 새 멱등키가 발급되어 **중복 투입 쪽으로 민다.** 실제로는 잠시 뒤 같은 키로 다시 보내면 앞선 엔트리가 그대로 성공으로 돌아온다.

코드를 갈랐으므로 이제 프론트가 "잠시 뒤 다시 시도해 주세요"로 정확히 안내할 수 있다.

### 2-4. `raffle-draw.service.ts` — 경합을 `RAFFLE_ALREADY_DRAWN` 에 합쳤다

관리자 추첨은 409 를 세 가지 이유로 던진다. 셋째는 **동시 실행 경합** — 두 관리자가 같이 눌러 `updateMany` 가 0 행을 갱신한 경우다.

문구("이미 추첨이 완료되었거나 **진행 중**입니다")가 저장값 `DRAWN` 판정보다 조금 넓지만, **같은 코드를 쓰기로 했다.** 관리자 화면이 할 일이 목록 새로고침 하나로 같고, 지금 그 화면은 서버 문구를 그대로 보여주고 있어 코드를 나눠도 쓸 데가 없다. `api_convention` §4 의 *"아무도 던지지 않는 코드를 미리 넣지 않는다"* 와 같은 취지다.

### 2-5. Swagger 설명 — 문서 쪽에서 좁힌다

`ERROR_CODES` 전체가 **모든 엔드포인트의 Swagger `enum`** 이 된다([`envelope.ts`](../../../be/src/common/swagger/envelope.ts) 가 `enum: Object.values(ERROR_CODES)` 로 만든다). 즉 코드를 7개 넣으면 로그인 API 문서에도 `RAFFLE_NOT_DRAWN` 이 뜬다.

이 구조 자체는 이번 범위 밖이라, **각 경로의 `@ApiErrorEnvelope` 설명에 그 경로가 실제로 내는 코드를 적어** 문서 쪽에서 좁혔다.

```ts
@ApiErrorEnvelope(
  409,
  '투입할 수 없는 상태다. **원인마다 코드가 다르다**(S15P21A503-514) — ' +
    '`RAFFLE_NOT_OPENED` 시작 전 · `RAFFLE_CLOSED` 마감 후 · … ' +
    '**마지막 하나만 재시도가 의미 있다**',
)
```

### 2-6. `api_convention.md` — 일반 규칙으로 올렸다

§4 가 *"다른 도메인은 그 도메인의 첫 티켓이 프론트와 맞춰서 정한다"* 라고만 하고 어느 티켓인지는 적지 않아서, 네 도메인의 근거 티켓을 한 줄로 남겼다(베팅 `-185` · 수령 `-196` · 인출 `-199` · 응모 `-514`).

그리고 이번에 두 번 반복된 패턴을 규칙으로 올렸다 — **"한 경로가 같은 상태 코드를 여러 이유로 낸다면 이유마다 코드를 나눈다."** 인증과 응모가 서로 모르는 채 같은 방식으로 막혔고, 프론트가 각각 다른 우회를 만들었다. 다음에 같은 일이 나지 않게 근거와 함께 적었다.

### 2-7. 테스트 — 없던 경로에 먼저 테스트를 썼다

P2002 분기는 **어떤 테스트도 타지 않고 있었다.** 코드를 바꿔도 아무것도 깨지지 않는 자리라, 먼저 실패하는 테스트를 쓰고 실패를 확인한 뒤 코드를 고쳤다.

```
● 선조회 뒤에 같은 키가 들어오면(P2002) 재시도 가능한 코드로 막는다
  - Expected  - "code": undefined        ← RAFFLE_ENTRY_IN_PROGRESS 가 아직 없던 시점
  + Received  + "code": "CONFLICT"
```

같이 추가한 테스트 둘:

| 테스트 | 지키는 것 |
|---|---|
| `적립이 다른 이유로 실패하면 그대로 올려보낸다` | P2002 가 아닌 오류를 삼켜 409 로 둔갑시키지 않는다 |
| `미인증 코드와 갈라져 있다` (auth) | 로그인 실패가 `UNAUTHORIZED` 로 되돌아가지 않는다 |

기존 테스트 중 **"두 실패의 코드·상태·메시지가 완전히 같다"(계정 열거 방지)는 구조를 그대로 두고 코드 이름만 바꿨다.** 이 테스트가 살아 있어야 나중에 누가 로그인 실패를 더 나누려 할 때 걸린다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `npx jest` (be 단위 전체) | ✅ **48 suites / 973 tests 통과** |
| `pnpm lint` | ✅ 통과 (`packages/shared`, `be`) |
| `pnpm typecheck` | ✅ 통과 (`packages/shared`, `contracts`, `be`, `fe`) |
| 잔여 참조 확인 | ✅ `raffle*` 파일에 `ERROR_CODES.CONFLICT` · `(CONFLICT)` 문자열 0건 |

**TDD 순서를 실제로 지킨 자리** — P2002 테스트를 먼저 쓰고 `CONFLICT` 를 받으며 실패하는 것을 확인한 뒤 서비스 코드를 고쳤다.

`pnpm depcruise` 는 돌리지 않았다. 모듈 경계를 바꾸지 않았고(`codes.ts` 는 `common` 이라 이미 전 모듈이 의존한다), 새 import 를 만들지 않았다.

---

## 4. 실행하지 못한 검증

### 🔴 e2e 테스트를 돌리지 못했다

**Docker 데몬이 꺼져 있어** 테스트 DB를 띄울 수 없었다.

```
failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine
```

수정한 e2e 단언 6곳이 **컴파일은 되지만(typecheck 통과) 실제로 돌아간 적은 없다.**

| 파일 | 바꾼 단언 |
|---|---|
| `auth-login.e2e-spec.ts` | 로그인 실패 → `INVALID_CREDENTIALS` |
| `raffle-entry.e2e-spec.ts` | 남의 `requestId` → `RAFFLE_REQUEST_ID_REUSED` · 마감 → `RAFFLE_CLOSED` |
| `raffle-draw.e2e-spec.ts` | 마감 전 → `RAFFLE_NOT_CLOSED` · 추첨 완료 → `RAFFLE_ALREADY_DRAWN` |
| `raffle-result.e2e-spec.ts` | 추첨 전 → `RAFFLE_NOT_DRAWN` |

단위 테스트가 같은 경로를 전부 덮고 있어 논리 오류 위험은 낮지만, **CI 에서 확인되기 전까지는 검증되지 않은 것으로 봐야 한다.** MR 의 CI 가 이것을 본다.

### 검증 환경이 컨벤션과 다르다

`CLAUDE.md` 는 Node 22.x 고정이라고 하는데 이 환경은 **v26.4.0** 이다. 모든 pnpm 명령이 `Unsupported engine` 경고를 냈다. 이번 변경은 문자열 상수 교체라 런타임 차이에 민감하지 않지만, **내 검증 결과가 CI(Node 22)와 정확히 같은 조건은 아니다.** 이 불일치 자체는 이번 작업 이전부터 있던 것이고 별도 사안이다.

---

## 5. 남은 위험

### ① Swagger `enum` 이 7개만큼 넓어졌다

`ApiErrorBody` 가 `ERROR_CODES` 전체를 enum 으로 쓰므로, **이제 모든 엔드포인트 문서가 `RAFFLE_*` 를 낼 수 있다고 표시한다.** `api_convention` §9-1 ②가 경고한 바로 그 사고 유형이다.

각 경로의 설명 문구로 좁혀 두었지만 근본 해결은 아니다. 고치려면 `ApiErrorBody` 를 엔드포인트별로 쪼개야 하고 전 컨트롤러를 건드리게 된다 — **별도 티켓감이다.**

### ② 프론트 배포 순서 — BE 가 먼저여야 한다

프론트의 로그아웃 신호는 `error.code` 가 아니라 **`response.status === 401`** 로 판정한다([`client.ts:139`](../../../fe/src/app/api/client.ts#L139)). 따라서:

| 순서 | 안전한가 |
|---|---|
| BE 먼저 머지 | ✅ 프론트가 `skipUnauthorizedSignal` 을 켜 둔 동안 아무 변화 없음 |
| FE 가 플래그를 먼저 제거 | ❌ **로그인 실패가 다시 세션을 로그아웃시킨다** |

응모 쪽은 프론트가 *"모르는 코드는 재조회로 떨어진다"* 고 명시해서 순서 제약이 없다.

### ③ 프론트에 전달해야 할 것 (FE 티켓 필요)

1. **`AUTH_ERROR_CODES` 에 `INVALID_CREDENTIALS` 를 추가해야 한다.** `api_convention` §4 는 인증 도메인 코드의 **정본이 프론트**(`fe/src/features/auth/model/types.ts`)라고 못 박는다. 이번에 백엔드가 먼저 넣었으므로 정본이 아직 비어 있다.
2. **⓹번째 원인을 몰랐다는 것** — `RAFFLE_ENTRY_IN_PROGRESS` 는 FE 요청 문서에 없던 원인이고, 지금 화면이 이것을 잘못 안내하고 있다(2-3). 코드 분리와 **별개로 지금도 틀린 문구**다.
3. `client.ts` 의 `ERROR_MESSAGES` 에 7개 폴백 문구 추가 · `entryBlock.ts` 매핑 교체 · `skipUnauthorizedSignal` 제거.

### ④ `RAFFLE_CLOSED` 와 `RAFFLE_NOT_CLOSED` 는 헷갈릴 수 있는 이름이다

방향이 반대인 다른 상황이다(투입이 마감돼 막힘 / 마감이 안 돼 추첨 불가). 각자 자기 경로에서만 나가고 `codes.ts` 주석에 경고를 달았지만, **읽는 사람이 한 번은 멈칫할 이름**이라는 점을 남겨 둔다.

---

## 6. 완료 기준 대조

| # | 완료 기준 | 결과 |
|---|---|---|
| 1 | 로그인 실패에 전용 코드 + 계정 열거 방지 유지 | ✅ `INVALID_CREDENTIALS` · 동일성 테스트 2개 통과 |
| 2 | 투입 5 · 추첨 3 · 결과 1 원인이 구분되는 코드로 | ✅ (추첨 3개 중 2개는 의도적으로 코드 공유 — 2-4) |
| 3 | HTTP 상태·문구 불변 | ✅ 전부 그대로 |
| 4 | 기존 테스트 갱신 + 동시 요청 테스트 추가 | ✅ 단위는 통과 · **e2e 는 미실행**(§4) |
