# [S15P21A503-167] 아이디·닉네임 중복 확인 API 구현 — 작업 결과

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-167](https://ssafy.atlassian.net/browse/S15P21A503-167) [BE] 아이디·닉네임 중복 확인 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-167-availability-check` |
| 계획서 | [`docs/plan/backend/S15P21A503-167-availability-check.md`](../../plan/backend/S15P21A503-167-availability-check.md) |
| 결과 | `GET /api/v1/auth/availability?field=&value=` 가 동작한다. **`be/src/modules/` 의 첫 API** 이고, FE 118 이 막혀 있던 것이 풀린다. |

---

## §0. 개념 정리

| 말 | 뜻 |
|---|---|
| **DTO** | 요청·응답의 모양을 정의하는 클래스. 검증과 문서 스키마를 **동시에** 만든다 (ADR-0004) |
| **`ValidationPipe`** | 들어온 요청이 DTO 모양과 맞는지 검사하는 NestJS 장치. 221 이 전역으로 걸어 뒀다 |
| **`@ApiEnvelope`** | 응답이 `{ success, data }` 봉투에 담긴다는 것을 Swagger 에 알리는 데코레이터. 221 의 산출물 |
| **모듈(`*.module.ts`)** | NestJS 가 부품을 찾을 수 있게 등록하는 목록. 여기 없는 클래스는 주입되지 않는다 |

### 이 티켓의 성격

엔드포인트 하나짜리 작은 티켓이지만 **`be/src/modules/` 의 첫 입주자**다.
직전까지 그 폴더에는 README 한 개뿐이었고 `@Controller` 는 `/health` 하나였다.
그래서 이후 모든 API 가 따라갈 모양 — 모듈 배치, 검증, 문서화 — 을 여기서 실물로 만든다.

그리고 **FE 118(아이디·닉네임 중복 확인 연동, 이현우)이 이것만 기다리고 있었다.**

---

## §1. 무엇이 어디에 생겼나

```
be/src/modules/auth/
├── auth.module.ts                    ← 부품 목록. PrismaModule 을 import 한다
├── auth.controller.ts                ← GET /auth/availability
├── auth.service.ts                   ← users 조회
├── auth.service.spec.ts              ← 유닛 4건
└── dto/
    ├── availability.query.dto.ts     ← 요청 (검증 + 문서를 동시에)
    └── availability.response.dto.ts  ← 응답
be/src/app.module.ts                  ← AuthModule 등록 (한 줄)
docs/ARCHITECTURE.md                  ← 엔드포인트 표에 한 줄 + 표의 역할 명확화
docs/result/.../221-swagger-setup.md  ← 표를 지우자던 판단 정정 (§4)
```

### 계약

**내가 정하지 않았다.** FE 가 210 번에서 인증 계약을 코드로 써서 머지했고
(`fe/src/features/auth/api/authApi.ts`), 거기에 맞췄다.

```
GET /api/v1/auth/availability?field=<loginId|nickname>&value=<검사할 값>
→ { "success": true, "data": { "available": true } }
```

| 근거 | 내용 |
|---|---|
| `authApi.ts:107` | `` `${AUTH}/availability?${search}` `` · `AUTH = '/api/v1/auth'` |
| `authApi.ts:107` | `new URLSearchParams({ field, value })` |
| `types.ts:32` | `AVAILABILITY_FIELDS = ['loginId', 'nickname']` |
| `authApi.ts:98` | 응답의 `available` 이 `boolean` 인지 검사 |

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. DTO 하나가 검증과 문서를 동시에 만든다

```ts
export class AvailabilityQueryDto {
  @ApiProperty({ enum: AVAILABILITY_FIELDS, example: 'loginId' })
  @IsIn([...AVAILABILITY_FIELDS])
  field!: AvailabilityField;

  @ApiProperty({ example: 'user01' })
  @IsString()
  @IsNotEmpty()
  value!: string;
}
```

컨트롤러는 검증 코드를 한 줄도 쓰지 않는다.

```ts
async checkAvailability(@Query() query: AvailabilityQueryDto) { ... }
```

`@Query()` 에 타입만 달면 221 이 걸어 둔 전역 `ValidationPipe` 가 알아서 검사한다.

**실제로 한 벌로 동작하는 것을 확인했다.** OpenAPI 스펙에서 뽑은 값이다.

```json
field: { "type": "string", "enum": ["loginId", "nickname"], "example": "loginId" }
value: { "type": "string", "example": "user01" }
```

`enum: ["loginId","nickname"]` 을 문서에 따로 쓴 적이 없다. `@IsIn` 하나에서 나왔다.

### 2-2. 모듈을 `auth` 로 둔 이유

읽는 대상은 `users` 테이블이지만 **모듈은 테이블 단위가 아니라 기능 단위**다.
FE 계약이 `/auth/availability` 이고 168~172 가 전부 같은 `auth` 아래로 들어온다.

`users` 모듈을 따로 만들면 `auth` 가 그것을 부르게 되는데, 그건 **규칙 3(모듈 간 직접 import 금지)**
위반이고 `pnpm depcruise` 가 CI 에서 잡는다.

### 2-3. `PrismaModule` 을 명시적으로 import 한다

처음에 "`PrismaModule` 은 전역이니 import 불필요" 라고 썼다가 **틀린 것을 확인하고 고쳤다.**
`prisma.module.ts` 주석이 이유를 남겨 뒀다.

> `@Global()` 을 쓰지 않는 이유: 쓰는 쪽의 import 가 줄어드는 대신
> "이 모듈이 DB 를 만진다" 는 사실이 코드에서 사라진다.

그래서 `auth.module.ts` 의 `imports: [PrismaModule]` 한 줄이 **의미 있는 신호**다.

### 2-4. 값을 정규화하지 않는다

```ts
where: { loginId: value }   // 소문자 변환도, trim 도 하지 않는다
```

이 API 의 판정과 **가입 시 DB UNIQUE 판정이 같아야** 하기 때문이다.
Postgres 의 UNIQUE 는 대소문자를 구분한다. 여기서 소문자로 바꿔 비교하면
"이미 사용 중입니다" 라고 답했는데 가입은 성공하는 불일치가 생긴다.
티켓의 "최종 중복 판정은 가입 시 DB 유니크 제약이 담당한다" 와도 어긋난다.

유닛 테스트에 `'  Admin  '` 을 그대로 넘기는지 확인하는 케이스를 두어 잠갔다.

### 2-5. 길이 검사를 하지 않는다

FE 117 이 이미 화면에서 50자 제한을 검사한다(`signupInformationValidation.ts:18,36` —
스키마의 `VarChar(50)` 과 일치). 여기서 또 보면 같은 규칙이 두 곳에 생긴다.
**서버 측 최종 검증은 가입(169)의 몫**이고, 이 엔드포인트는 "그 값이 이미 있는가" 만 답한다.

### 2-6. 중복이어도 에러가 아니다

200 에 `available: false` 로 답한다. FE 의 `parseAvailability` 가 boolean 만 읽으므로
그 이상이 필요 없고, "중복"은 오류 상황이 아니라 정상적인 조회 결과다.

### 2-7. `AVAILABILITY_FIELDS` 를 공유 패키지로 빼지 않았다

같은 목록이 FE 의 `types.ts` 에도 있다. 팀 API 컨벤션 §9 는 "도메인 enum 은 공유 패키지로" 라고 하지만,
**유저 식별 필드가 늘어날 계획이 없고** 값이 둘뿐이다. 어긋나면 400 이 나서 바로 드러난다.
`@app/shared` 로 빼려면 FE 파일도 고쳐야 하는데(다른 파트 영역) 상수 하나 때문에 그럴 이유가 없다.
168~172 에서 같은 성격의 상수가 더 나오면 그때 묶어서 옮긴다.

---

## §3. 검증 결과

서버를 실제로 띄워 호출했다.

| # | 확인 | 요청 | 결과 |
|---|---|---|---|
| 1 | 유닛 테스트 | — | ✅ 4건 통과 |
| 2 | 있는 아이디 | `field=loginId&value=admin` | ✅ `{"success":true,"data":{"available":false}}` |
| 3 | 없는 아이디 | `field=loginId&value=nobody` | ✅ `{"success":true,"data":{"available":true}}` |
| 4 | 있는 닉네임 | `field=nickname&value=관리자` | ✅ `available: false` |
| 5 | 잘못된 field | `field=email&value=x` | ✅ 400 `INVALID_REQUEST` ⚠️ |
| 6 | 빈 value | `field=loginId&value=` | ✅ 400 |
| 7 | **여분 파라미터** | `...&debug=true` | ✅ 400 |

> ⚠️ **정정(S15P21A503-230): 5·6·7 행의 응답이 바뀌었다.** 이 표는 확인 당시의 기록이다.
> 지금 같은 요청을 보내면 코드가 `INVALID_REQUEST` 가 아니라 **`VALIDATION_FAILED`** 이고,
> `details` 에 **필드별 사유**가 실린다.
>
> ```json
> { "success": false,
>   "error": { "code": "VALIDATION_FAILED",
>              "message": "입력값이 올바르지 않습니다.",
>              "details": [{ "field": "field", "reasons": ["field must be one of the following values: loginId, nickname"] }] } }
> ```
>
> HTTP 상태 400 은 그대로다. 아래 §5 ① 참조.
| 8 | Swagger 문서 | `/api/v1/docs` | ✅ 아래 |
| 9 | `pnpm lint` · `typecheck` · `depcruise` | — | ✅ 전부 통과 (83 modules) |
| 10 | `pnpm --filter be test` · `build` | — | ✅ 88건 통과 · 빌드 성공 |

### 5·6·7 — 221 이 남긴 숙제를 여기서 풀었다

221 은 전역 `ValidationPipe` 를 걸었지만 **검증할 파라미터를 받는 엔드포인트가 없어**
실제로 400 이 나오는지 확인하지 못했다. 이 티켓이 첫 시험대였고, 세 경우 모두 400 이 났다.
특히 7번은 `forbidNonWhitelisted` 가 실제로 동작하는 것을 처음 확인한 것이다.

### 8 — Swagger 문서

```
summary: 아이디·닉네임 사용 가능 여부 확인
parameters:
  field  required=true  { type: string, enum: [loginId, nickname], example: loginId }
  value  required=true  { type: string, example: user01 }
200: allOf[ {success: true}, {data: $ref AvailabilityResponseDto} ]
```

**요청 파라미터 스키마를 손으로 쓴 적이 없다.** DTO 의 데코레이터에서 나왔다.

---

## §4. 문서 판단 하나를 정정했다

221 결과 문서에 **"167 이후 `ARCHITECTURE.md` 표를 지우고 Swagger 링크로 대체하는 것이 맞다"**
고 적었는데 **틀렸다.** 이 티켓에서 정정했다.

Swagger 는 서버를 띄워야 보인다(Docker + DB + `pnpm dev`). 그런데 저장소만 읽는 상황이 더 많다 —
MR 리뷰, 신규 합류자의 구조 파악, 에이전트의 저장소 탐색. 표를 지우면 그 경우 전부에서
"어떤 API 가 있는지" 를 알 수 없다. **링크를 못 여는 사람에게 링크는 정보가 아니다.**

D14 가 금지한 것은 **응답 스키마**이지 **목록**이 아니다.

| | 어디에 | 왜 |
|---|---|---|
| 목록 (메서드·경로·한 줄) | `ARCHITECTURE.md` 표 | 엔드포인트당 한 줄. 유지비 거의 0. **서버 없이 읽힌다** |
| 상세 스키마 (필드·타입·예시) | `/api/v1/docs` | 손으로 쓰면 반드시 어긋난다 |

표에 그 역할을 명시하는 문구를 넣고 한 줄을 추가했다. 221 결과 문서에도 정정 주석을 달았다.

---

## §5. 아직 안 끝난 것 / 남은 위험

### 완료 기준 중 못 채운 것

없다. 두 필드를 모두 지원하고 사용 가능 여부만 반환하며, 최종 판정은 가입 시 DB UNIQUE 가 담당한다.

### 남은 위험

**① 400 이 왜 났는지 알 수 없다** → [S15P21A503-230](https://ssafy.atlassian.net/browse/S15P21A503-230)

`forbidNonWhitelisted` 가 동작해 400 은 나지만 응답 메시지가 `"Bad Request Exception"` 뿐이다.
`class-validator` 는 `property debug should not exist` 같은 상세를 만들지만,
`AllExceptionsFilter` 가 `exception.message`(겉면)만 꺼내 쓰고 안쪽 상세를 버린다.
게다가 필터는 `status >= 500` 일 때만 로깅하므로 **서버 로그에도 남지 않는다.**

동작은 정상이고 FE 는 `message` 가 아니라 `code` 로 분기하므로 화면에는 영향이 없다.
**개발 중 디버깅만 불편하다.** 230(HTTP 에러 응답 계약 정비)이 `details` 를 채우면 해소된다.

> ✅ **해소됨 (S15P21A503-230, 머지 완료).** `bootstrap.ts` 의 `ValidationPipe` 에
> `exceptionFactory` 를 달아 `class-validator` 의 상세를 `details` 에 싣고, 필터가 4xx 도
> `logger.warn` 으로 남긴다. 이제 **클라이언트와 서버 로그 양쪽에** 어느 필드가 왜 틀렸는지
> 남는다. 코드도 `INVALID_REQUEST` → `VALIDATION_FAILED` 로 바뀌었다 (위 §3 표의 정정 참조).

**② 레이트 리밋이 없어 아이디 열거가 가능하다**

이 API 는 본질적으로 "이 아이디가 있나" 를 알려주므로, 계속 넣어보면 가입된 아이디 목록을
긁어낼 수 있다. 회원가입 중복 확인은 어느 서비스나 이런 성질이라 설계상 피할 수 없다.
막으려면 레이트 리밋이 필요한데 저장소에 없다. **운영 전환 시 볼 항목이다.**

**③ 확인과 가입 사이의 경합**

`available: true` 를 받고 가입하는 사이에 다른 사람이 같은 값으로 가입할 수 있다.
그래서 이 응답은 참고값이고 최종 판정은 169 의 DB UNIQUE 제약이 한다 — 티켓이 정한 그대로다.
다만 **169 가 그때 던져야 할 `USER_LOGIN_ID_DUPLICATED`(409)를 지금 체계로는 낼 수 없다.**
현재 `STATUS_TO_CODE` 에 409 가 없어 `INTERNAL_ERROR` 로 떨어진다 → 230 이 `blocks 169` 로 걸려 있다.

> ✅ **풀림 (S15P21A503-230, 머지 완료).** 코드 결정 방향이 뒤집혔다 — 상태에서 역산하는 대신
> **던지는 쪽이 `AppException` 에 코드를 실어 던진다.**
>
> ```ts
> throw new AppException('USER_LOGIN_ID_DUPLICATED', HttpStatus.CONFLICT, '이미 사용 중인 아이디입니다.');
> ```
>
> 역산 표는 프레임워크가 던지는 예외(라우터 404 · Guard 401)용 **폴백**으로 남았고, 비어
> 있던 409·422·429 도 채워졌다. **169 를 막던 것은 이것 하나였고 해소됐다.**
>
> 경합 자체는 그대로다 — 확인과 가입 사이의 틈은 없앨 수 없고, 최종 판정은 여전히 169 의
> DB UNIQUE 제약이 한다. 바뀐 것은 **그 결과를 프론트에 정확히 전달할 수 있게 됐다**는 것뿐이다.

### 실행하지 못한 검증

**FE 와 실제로 붙여 보지 못했다.** FE 118 이 아직 `해야 할 일` 이다.
계약은 `authApi.ts` 를 읽어 맞췄고 응답 형태를 실물로 확인했으므로 어긋날 여지는 작지만,
붙여 보기 전까지는 확정이 아니다.
