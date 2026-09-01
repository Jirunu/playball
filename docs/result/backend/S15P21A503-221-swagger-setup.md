# [S15P21A503-221] Swagger API 문서 자동 생성 배선 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-221](https://ssafy.atlassian.net/browse/S15P21A503-221) [BE] Swagger API 문서 자동 생성 배선 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 브랜치 | `chore/S15P21A503-221-swagger-setup` |
| 계획서 | [`docs/plan/backend/S15P21A503-221-swagger-setup.md`](../../plan/backend/S15P21A503-221-swagger-setup.md) |
| ADR | [`docs/adr/0004-request-validation.md`](../../adr/0004-request-validation.md) |
| 결과 | `pnpm dev` 후 `/api/v1/docs` 에서 API 문서가 열린다. **문서의 응답 모양이 실제 응답과 일치한다.** |

---

## §0. 개념 정리

| 말 | 뜻 |
|---|---|
| **Swagger / OpenAPI** | API 문서를 사람이 쓰지 않고 **코드에서 자동으로 뽑는** 도구 |
| **봉투(envelope)** | 모든 응답을 감싸는 공통 껍데기. 우리는 `{ success, data }` 를 쓴다 |
| **DTO** | 요청·응답의 모양을 정의하는 클래스. 검증과 문서를 동시에 만든다 |
| **`ValidationPipe`** | 들어온 요청이 DTO 모양과 맞는지 검사하고, 아니면 400 을 내는 NestJS 장치 |

### 왜 필요했나

백엔드에 **API 문서가 없었다.** FE가 "무엇을 보내고 무엇을 받나요"를 물으면 슬랙으로 답해야 했다.

손으로 md 를 쓰는 선택지는 합의 가이드 D14 가 이미 배제했다 — "응답 스키마는 손으로 쓰지 않는다".
손으로 쓴 문서는 코드를 고쳐도 안 따라와서 결국 거짓말이 된다.

**지금 한 이유는 순서 때문이다.** 167이 `modules/` 의 첫 API를 만드는데, 그 컨트롤러의 검증 방식이
Swagger 의 스키마 생성 방식과 맞물린다. 167을 먼저 하면 컨트롤러를 만들고 나중에 데코레이터를
붙이러 되돌아와야 한다. 221을 먼저 하면 167이 처음부터 최종 형태로 나온다.

---

## §1. 무엇이 어디에 생겼나

```
be/src/
├── main.ts                              ← Swagger 배선 + 전역 ValidationPipe
├── common/swagger/envelope.ts           ← 신규. 봉투를 문서에 반영하는 데코레이터
└── common/health/
    ├── health.controller.ts             ← 데코레이터 적용 (첫 예시)
    └── health.response.dto.ts           ← 신규
be/package.json                          ← 의존성 3개
docs/adr/0004-request-validation.md      ← 신규
docs/ARCHITECTURE.md                     ← 문서 주소 안내
be/README.md                             ← 문서 주소 안내
```

### 쓰는 법

```bash
pnpm dev
# → http://localhost:3000/api/v1/docs
```

새 엔드포인트를 만들 때는 컨트롤러에 이렇게 붙인다.

```ts
@ApiTags('health')
@Controller('health')
export class HealthController {
  @Get()
  @ApiOperation({ summary: '서버와 DB 연결 확인' })
  @ApiEnvelope(HealthResponseDto, { description: 'DB 질의까지 성공했다' })
  @ApiErrorEnvelope(500, 'DB 에 연결하지 못했다')
  async check(): Promise<HealthResponseDto> { ... }
}
```

### 추가한 의존성

| 패키지 | 왜 |
|---|---|
| `@nestjs/swagger` **11.4.7** | 문서 생성. NestJS 11 에 맞춘 버전 |
| `class-validator` | 요청 검증 ([ADR-0004](../../adr/0004-request-validation.md)) |
| `class-transformer` | 쿼리스트링 문자열 → DTO 타입 변환 |

⚠️ `pnpm add @nestjs/swagger` 는 **12.0.1** 을 설치한다. NestJS 12 를 peer 로 요구해서 우리(11)와
맞지 않는다. `@nestjs/swagger@^11` 로 다시 잡았다. 나중에 NestJS 를 12로 올릴 때 함께 올려야 한다.

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. 봉투 문제 — 이 티켓의 핵심

컨트롤러는 `{ db: 'ok' }` 를 반환한다. 그런데 실제로 나가는 응답은 이것이다.

```json
{ "success": true, "data": { "db": "ok" } }
```

`ResponseInterceptor` 가 전역으로 감싸기 때문이다. **그런데 Swagger 는 컨트롤러의 반환 타입만 본다.**
아무것도 하지 않으면 문서에 `{ db: 'ok' }` 라고 적힌다.

**틀린 문서는 없는 문서보다 나쁘다.** 없으면 물어보기라도 하는데, 틀린 문서는 믿고 짜다가 터진다.
FE가 `response.db` 를 읽으면 `undefined` 가 나온다.

세 가지 방법을 놓고 골랐다.

| | 방법 | 판단 |
|---|---|---|
| a | 컨트롤러마다 스키마를 손으로 씀 | ❌ 엔드포인트 30개면 30번 반복. 봉투가 바뀌면 30군데 수정 |
| **b** | **공용 데코레이터** `@ApiEnvelope(Dto)` | ✅ **채택.** 봉투가 한 곳에만 있다 |
| c | 반환 타입을 `Envelope<T>` 로 바꿔 인터셉터 제거 | ❌ 기존 구조를 갈아엎음. 범위 밖 |

`ApiExtraModels` + `getSchemaPath` 로 `allOf` 스키마를 만드는 NestJS 표준 패턴이다.
`ApiExtraModels` 가 필요한 이유는, 컨트롤러가 DTO 를 **직접 반환하지 않아서**(인터셉터가 감싼다)
Swagger 가 그 타입을 자동으로 수집하지 못하기 때문이다. 명시적으로 등록해야 `$ref` 로 가리킬 수 있다.

⚠️ **`envelope.ts` 는 우리가 만든 도구다.** NestJS 가 주는 것이 아니라 이 저장소에만 있고,
앞으로 엔드포인트 30여 개가 전부 이것을 쓴다. 여기가 틀리면 문서 30개가 함께 틀린다.
아키텍처 규칙 4(새 추상화는 ADR)에 해당하므로 [ADR-0004](../../adr/0004-request-validation.md) 에
기각한 대안과 함께 기록했다.

### 2-2. 검증은 DTO 클래스로 (ADR-0004)

```ts
app.useGlobalPipes(
  new ValidationPipe({
    whitelist: true,            // DTO 에 없는 필드는 버린다
    forbidNonWhitelisted: true, // 버리는 대신 400 으로 알린다
    transform: true,            // 쿼리스트링은 전부 문자열이라 변환이 필요하다
  }),
);
```

`forbidNonWhitelisted` 를 켠 이유는 **오타를 조용히 삼키지 않기 위해서**다.
`filed=loginId` 라고 보내면 무시하고 넘어가는 대신 400 을 낸다.

이 결정의 근거는 [ADR-0004](../../adr/0004-request-validation.md) 에 있다. 요약하면,
`zod` 인라인으로 가면 Swagger 가 스키마를 자동으로 못 뽑아 엔드포인트 30개에 손으로 스키마를
써야 하고 **그게 D14 가 배제한 바로 그것**이라서다.

### 2-3. 에러 응답도 같은 방식으로

```ts
@ApiErrorEnvelope(500, 'DB 에 연결하지 못했다')
```

`ApiErrorBody` 의 `code` 는 `ERROR_CODES` 에서 `enum` 을 뽑아 온다. 코드가 늘면 문서가 따라온다.

### 2-4. 문서 주소와 노출

`/api/v1/docs` — 전역 프리픽스 안에 두어 다른 엔드포인트와 앞부분을 맞췄다.
운영 환경 가드는 넣지 않았다. 데모 범위이고, 시연·심사에서 문서를 보여주는 편이 낫다.

---

## §3. 검증 결과

서버를 실제로 띄워 확인했다.

| # | 확인 | 결과 |
|---|---|---|
| 1 | 서버 기동 | ✅ `Nest application successfully started` |
| 2 | 문서 페이지 | ✅ `/api/v1/docs` → 200 |
| 3 | **문서의 봉투가 맞는가** | ✅ 아래 |
| 4 | **실제 응답과 대조** | ✅ 아래 |
| 5 | 에러 봉투 | ✅ 아래 |
| 6 | `pnpm lint` · `typecheck` · `depcruise` | ✅ 전부 통과 |
| 7 | `pnpm --filter be build` | ✅ 통과 |
| 8 | 테스트 | ✅ `@app/shared` 50건 · `be` 84건 전부 통과 |

### 3·4 — 문서와 실제가 같은가 (핵심)

```
실제 응답:  {"success":true,"data":{"db":"ok"}}

문서 스키마: allOf[
              { properties: { success: { type: boolean, enum: [true] } }, required: [success] },
              { properties: { data: { $ref: '#/components/schemas/HealthResponseDto' } }, required: [data] }
            ]
HealthResponseDto: { type: object, properties: { db: { type: string, example: 'ok' } }, required: [db] }
```

**일치한다.** 데코레이터를 붙이지 않았다면 문서에 `{ db: 'ok' }` 라고 적혔을 것이다.

### 5 — 에러 봉투

작업 중 Docker 데몬이 내려가 DB 연결이 끊긴 적이 있는데, 그때 실제 응답이 이랬다.

```
{"success":false,"error":{"code":"INTERNAL_ERROR"}}
```

문서의 `ApiErrorResponse` 정의(`{ success, error: ApiErrorBody{ code, message? } }`)와 일치한다.
`message` 가 없는 것도 의도대로다 — 5xx 는 내부 메시지를 클라이언트로 흘리지 않는다.

---

## §4. 팀 API 컨벤션과의 차이 — 이 티켓에서 메우지 않은 것

작업 중 팀 API 컨벤션 문서(노션)를 대조했다. **저장소에는 이 문서가 없다.**
성공 봉투는 이미 일치하지만 **에러 봉투가 다르다.**

```
BE 현재:  { success:false, error:{ code, message } }
컨벤션:   { success:false, error:{ code, message, details?, requestId } }
```

| 컨벤션 | BE 현재 | 이 티켓 |
|---|---|---|
| `error.requestId` (요청 추적 번호) | 없음 | 안 만듦 |
| `error.details` (필드 단위 검증 오류) | 없음 | 안 만듦 |
| 공통 코드에 `VALIDATION_FAILED` | 없음(5개뿐) | 안 늘림 |
| "HTTP 상태에서 역산하지 말 것" | `AllExceptionsFilter` 가 역산 중 | 안 고침 |
| 409 · 422 | 매핑 없어 `INTERNAL_ERROR` 로 떨어짐 | 안 고침 |

미룬 이유:

1. **FE가 이미 알고 기다린다** — `fe/src/app/types.ts` 가 `requestId?`·`details?` 를 optional 로 두고
   "백엔드 확정 전까지 optional" 이라고 주석에 남겼다. 지금 없어도 FE 가 깨지지 않는다
2. **추가가 파괴적이지 않다** — 필드를 *더하는* 변경이라 기존 응답을 깨지 않는다
3. **에러 체계 정비는 한 덩어리다** — 코드 카탈로그 · 역산 제거 · 409/422 · `requestId` 생성과
   로그 연동이 함께 가야 한다. 배선 티켓에 끼우면 두 티켓이 뒤섞인다

**대비**: `ApiErrorBody` 에 필드 두 개를 한 줄씩 더하면 문서가 따라오도록 만들어 뒀고,
그 사실을 파일 주석에 남겼다.

### 이미 폐기된 컨벤션 조항 (기록만)

컨벤션 문서를 저장소에 넣을 때 함께 정정해야 한다.

| 조항 | 대체한 결정 | 근거 |
|---|---|---|
| §8 `Idempotency-Key` 재화 변동 POST 필수 | 폐기 — DB UNIQUE + EIP-712 논스로 대체 | 210 · `fe/src/app/api/client.ts:49` |
| §6 `availableBalance` | 폐기 — 선반영 차감이라 인출 가능액 = `pointBalance` | 합의 가이드 D3 |
| §6 `status` + `onChainStatus` 2필드 | 다른 설계 — `@app/shared` 는 단일 `BET_STATUSES` 4상 | ERD v4.3 · 154 |

---

## §5. 아직 안 끝난 것 / 남은 위험

### 완료 기준 중 못 채운 것

없다. 문서 UI 에서 엔드포인트를 확인하고 직접 호출할 수 있다.

### 실행하지 못한 검증

**`ValidationPipe` 가 실제로 400 을 내는 것을 확인하지 못했다.**
검증할 DTO 를 받는 엔드포인트가 아직 없기 때문이다(`/health` 는 파라미터가 없다).
**167 이 첫 시험대**가 된다. 거기서 잘못된 `field` 값에 400 이 나오는지 확인한다.

### 남은 위험

1. **`@nestjs/swagger` 버전 고정** — `^11` 로 잡았다. NestJS 를 12로 올릴 때 함께 올려야 한다.
   그냥 `pnpm add` 하면 12가 깔려 peer 경고가 난다
2. **`forbidNonWhitelisted` 가 켜져 있다** — FE 가 DTO 에 없는 필드를 보내면 400 이다.
   의도한 동작이지만 FE 와 합이 안 맞으면 초기에 부딪힐 수 있다
3. **에러 봉투가 컨벤션과 다르다** — §4. 별도 티켓 필요
4. **`ARCHITECTURE.md` 의 엔드포인트 표가 이중 관리다** — 표와 `/docs` 가 어긋날 수 있다.
   "다르면 `/docs` 가 맞다" 는 문구를 넣어 뒀다.
   ⚠️ **정정(S15P21A503-167)**: 여기에 "167 이후 표를 지우고 링크로 대체하는 것이 맞다" 고 적었으나 틀렸다.
   Swagger 는 서버를 띄워야 보이는데 저장소만 읽는 상황(MR 리뷰·구조 파악)이 더 많다.
   D14 가 금지한 것은 **응답 스키마**이지 **목록**이 아니다. 표는 목록으로 유지한다.

### 후속 티켓 두 개가 필요하다

| 티켓 | 내용 |
|---|---|
| 에러 체계 정비 | 코드 카탈로그 확장 · 상태코드 역산 제거 · 409/422 · `requestId` 생성·로그 연동 |
| API 컨벤션 문서화 | 노션의 컨벤션을 `docs/api_convention.md` 로 옮기고 폐기 조항 3개 정정 |

### 작업 중 발견한 것 (이 티켓 범위 밖)

**팀 공지의 환경변수 이름이 코드와 다르다.**
공지는 `BETTING_CLOSE_BUFFER_MS=15000`(밀리초)라고 안내하지만,
227 이 개명해서 코드가 요구하는 것은 **`CLOSE_MARGIN_SECONDS=15`(초)** 다.
`env.schema.ts` · `.env.example` · `ARCHITECTURE.md` · `admin-tx.module.spec.ts` 가 모두 새 이름을 쓴다.
155 결과 문서에는 정정 주석이 붙어 있으나 공지 문구는 갱신되지 않았다.
