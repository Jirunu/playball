# [S15P21A503-167] 아이디·닉네임 중복 확인 API 구현 — 작업 계획

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-167](https://ssafy.atlassian.net/browse/S15P21A503-167) |
| 제목 | [BE] 아이디·닉네임 중복 확인 API 구현 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| 브랜치 | `feature/S15P21A503-167-availability-check` (from `develop` `eff8c4d`) |
| 담당 | 조은진 |
| 선행 | 152 스키마 · 156 시드 · **221 Swagger 배선** (전부 머지됨) |

**티켓 완료 기준 (원문)**

> Slice 0.1.1. 가입 전 아이디와 닉네임 사용 가능 여부를 확인한다.
> 완료 기준: 두 필드 모두 지원하고 사용 가능 여부만 반환하며,
> 최종 중복 판정은 가입 시 DB 유니크 제약이 담당한다.

---

## 1. 왜 이 작업이 필요한가

FE 118(아이디·닉네임 중복 확인 연동, 이현우)이 이것만 기다리고 있다.
지금 이현우는 **진행 중 티켓이 0건**이고, FE 10개가 내 인증 API 6종에 막혀 있다.
그중 이게 가장 단순하고 의존이 없다.

그리고 이 티켓이 **`be/src/modules/` 의 첫 입주자**다. 지금 그 폴더에는 README 한 개뿐이고
`@Controller` 가 붙은 파일은 `/health` 하나다. 즉 이 티켓은 엔드포인트 하나를 만드는 동시에
**이후 모든 API가 따라갈 모양을 정한다** — 모듈 배치, 입력 검증 방식, 테스트 형태.
그래서 코드는 작지만 결정은 작지 않다.

## 2. 계약 — 내가 정하는 게 아니라 이미 정해져 있다

FE가 210번에서 인증 계약을 **코드로** 써서 머지했다
(`fe/src/features/auth/api/authApi.ts`). 거기에 맞춘다.

```
GET /api/v1/auth/availability?field=<loginId|nickname>&value=<검사할 값>
→ { "available": true }
```

| 근거 위치 | 내용 |
|---|---|
| `authApi.ts:107` | `` `${AUTH}/availability?${search}` `` — `AUTH = '/api/v1/auth'` |
| `authApi.ts:107` | `new URLSearchParams({ field, value })` — 쿼리 파라미터 두 개 |
| `types.ts:32` | `AVAILABILITY_FIELDS = ['loginId', 'nickname']` |
| `authApi.ts:98` | 응답에서 `value.available` 가 `boolean` 인지 검사 |

`{ success, data }` 봉투는 `ResponseInterceptor` 가 자동으로 씌운다.
컨트롤러는 `{ available }` 만 반환하면 된다.

## 3. 현재 상태

| 있는 것 | 없는 것 |
|---|---|
| 전역 프리픽스 `api/v1` (`main.ts`) | **`be/src/modules/` 안의 모듈 (README뿐)** — 이 티켓이 첫 입주자 |
| 응답 봉투 · 예외 필터 · 에러 코드 5종 | — |
| **전역 `ValidationPipe`** (221·ADR-0004) | — |
| **`@ApiEnvelope` 봉투 데코레이터** (`common/swagger/envelope.ts`) | — |
| **Swagger** — `/api/v1/docs` | — |
| `PrismaService` (전역 모듈) | — |
| 시드 유저 6명 (`admin`, `user01`~`user05`) | — |
| depcruise 규칙 3종 | — |

**221이 이 티켓을 위해 깔아둔 것**: DTO 클래스로 검증하면 문서가 함께 나온다.
`health` 가 첫 예시이므로 그 모양을 그대로 따라 쓴다.

## 4. 무엇을 할 것인가

### 4-1. 파일

```
be/src/modules/auth/
├── auth.module.ts
├── auth.controller.ts
├── auth.service.ts
├── auth.service.spec.ts
└── dto/
    ├── availability.query.dto.ts      ← 요청 (검증 + 문서를 동시에 만든다)
    └── availability.response.dto.ts   ← 응답
be/src/app.module.ts        ← AuthModule 등록 (한 줄)
docs/ARCHITECTURE.md        ← "현재 열려 있는 엔드포인트" 표에 한 줄
```

`modules/README.md` 가 "내부는 controller → service → prisma 로만 흐른다" 고 정했으므로
그대로 따른다. 새 계층을 만들지 않는다(규칙 4).

### 4-2. 모듈 이름을 `auth` 로 하는 이유

읽는 대상은 `users` 테이블이지만 **모듈은 테이블 단위가 아니라 기능 단위**다.
FE 계약이 `/auth/availability` 이고, 168~172가 전부 같은 `auth` 아래로 들어온다.

`users` 모듈을 따로 만들면 `auth` 가 그것을 부르게 되는데, 그건 **규칙 3(모듈 간 직접 import 금지)**
위반이다. `auth` 모듈 안에서 Prisma 로 `users` 테이블을 직접 읽는다.

### 4-3. 동작

1. `field` 가 `loginId` · `nickname` 중 하나인지 검사 → 아니면 `400 INVALID_REQUEST`
2. `value` 가 비어 있지 않은지 검사 → 비었으면 `400`
3. 해당 컬럼으로 `users` 를 한 건 조회
4. 있으면 `{ available: false }`, 없으면 `{ available: true }`

**에러를 던지지 않는다.** 중복이어도 200이고 `available: false` 다.
FE가 `parseAvailability` 로 boolean 만 읽으므로 그 이상은 필요 없다.

### 4-4. 입력 검증과 문서 — DTO 클래스 (ADR-0004)

221에서 확정됐다. **DTO 클래스 하나가 검증과 문서 스키마를 동시에 만든다.**

```ts
export class AvailabilityQueryDto {
  @IsIn([...AVAILABILITY_FIELDS])   // 검증 + 문서
  field!: AvailabilityField;

  @IsNotEmpty()
  value!: string;
}
```

전역 `ValidationPipe` 가 이미 걸려 있어(`main.ts`) 컨트롤러에서 따로 부를 필요가 없다.
`whitelist` · `forbidNonWhitelisted` · `transform` 이 켜져 있으므로 **DTO 에 없는 파라미터를
보내면 400** 이다.

응답은 `@ApiEnvelope(AvailabilityResponseDto)` 로 봉투까지 문서에 반영한다 —
컨트롤러는 `{ available }` 만 반환하고 `ResponseInterceptor` 가 감싸므로,
데코레이터를 안 붙이면 문서가 틀린다.

`field` 의 허용값은 문자열을 직접 쓰지 않고 **FE 와 같은 목록을 쓴다.**
`AVAILABILITY_FIELDS` 는 지금 `fe/src/features/auth/model/types.ts` 에만 있으므로,
BE 는 같은 값을 자기 DTO 에 선언한다(→ 7번 열린 질문 ①).

### 4-5. 값을 정규화하지 않는다

`value` 를 소문자로 바꾸거나 공백을 다듬지 **않는다.**

이유: 이 API의 판정과 **가입 시 DB UNIQUE 판정이 같아야** 하기 때문이다.
Postgres 의 `@unique` 는 대소문자를 구분한다. 여기서 소문자로 바꿔 비교하면
"이미 사용 중입니다" 라고 답했는데 가입은 성공하는 불일치가 생긴다.
티켓의 "최종 중복 판정은 가입 시 DB 유니크 제약이 담당한다" 와도 어긋난다.

### 4-6. 길이 검사는 하지 않는다

FE 117이 이미 `loginId` · `nickname` 50자 제한을 화면에서 검사한다
(`signupInformationValidation.ts:18,36` — 스키마의 `VarChar(50)` 과 일치).

여기서 길이를 또 보면 같은 규칙이 두 곳에 생긴다. **가입 API(169)가 서버 측 최종 검증**을 하고,
이 엔드포인트는 "그 값이 이미 있는가" 만 답한다. 51자를 물어보면 `available: true` 가 나오지만
가입에서 걸린다 — 티켓이 정한 역할 분담 그대로다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 유닛 테스트 | `auth.service.spec.ts` — 존재하는 값 → `false`, 없는 값 → `true`, 두 필드 각각 |
| 2. 실제 호출 (있는 값) | 시드 계정으로 `GET .../availability?field=loginId&value=admin` → `{"success":true,"data":{"available":false}}` |
| 3. 실제 호출 (없는 값) | `value=nobody` → `available: true` |
| 4. 닉네임 | `field=nickname&value=관리자` → `false` |
| 5. 잘못된 field | `field=email` → 400 `INVALID_REQUEST` |
| 6. 빈 value | `value=` → 400 |
| 7. **여분 파라미터** | `&debug=true` → 400 (`forbidNonWhitelisted` 가 실제로 동작하는지) |
| 8. **Swagger 문서** | `/api/v1/docs` 에 이 엔드포인트가 뜨고, 응답이 `{success, data:{available}}` 로 적혀 있다 |
| 9. 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

2~8은 서버를 띄워 실제로 호출하고 결과를 결과 문서에 붙인다.

**5·6·7 은 221 이 남긴 숙제다.** 221 은 `ValidationPipe` 를 걸었지만 검증할 파라미터를 받는
엔드포인트가 없어 실제로 400 이 나오는지 확인하지 못했다. **이 티켓이 첫 시험대다.**

## 6. 하지 않을 것

- **인증 가드를 만들지 않는다** — 171의 몫. 이 엔드포인트는 가입 전 호출이라 공개다
- **에러 코드를 추가하지 않는다** — `USER_LOGIN_ID_DUPLICATED` 등은 **가입(169)이 던지는 코드**다. 이 API는 에러를 안 던진다
- **`users` 모듈을 만들지 않는다** — 4-2
- **`ValidationPipe` 설정을 바꾸지 않는다** — 221 이 전역으로 걸었다. 이 티켓은 그것을 쓰기만 한다
- **`envelope.ts` 를 고치지 않는다** — 221 의 산출물이다. 쓰기만 한다
- **새 의존성을 추가하지 않는다** — 221 이 넣은 것으로 충분하다
- **`indexer/` 를 건드리지 않는다** — depcruise 가 막는다

## 7. 확정된 결정 (사용자 승인)

### ① `AVAILABILITY_FIELDS` 는 BE DTO 에 그대로 쓴다

`field` 의 허용값 `['loginId', 'nickname']` 이 FE(`fe/src/features/auth/model/types.ts`)와
BE DTO 두 곳에 생긴다. 팀 API 컨벤션 §9 는 "도메인 enum 은 공유 패키지로" 라고 하지만,
**유저 식별 필드가 늘어날 계획이 없고** 값이 둘뿐이다. 어긋나면 400 이 나서 바로 드러난다.

`@app/shared` 로 빼려면 FE 파일도 함께 고쳐야 하는데(다른 파트 영역), 상수 하나 때문에
그럴 이유가 없다. 168~172 에서 같은 성격의 상수가 더 나오면 그때 묶어서 옮긴다.

### ② `GET` 쿼리로 아이디·닉네임을 보내는 것 — 그대로 간다

FE 가 이미 그렇게 구현했고, 팀 API 컨벤션 §1 도 "필터·조회는 쿼리스트링에만" 이다.
`POST` 로 바꾸면 조회에 POST 를 쓰는 REST 관례 위반이고 FE 코드도 고쳐야 한다.

비밀번호가 아니고, 닉네임은 애초에 공개 정보다 — 204(추첨 결과)가 당첨자를 닉네임으로 공개한다.
서버 접근 로그와 브라우저 히스토리에 남는 정도가 최대 위험이고 데모 범위에서 감수한다.

⚠️ **진짜 위험은 URL 이 아니라 아이디 열거다.** 이 API 는 본질적으로 "이 아이디가 있나"를
알려주므로, 계속 넣어보면 가입된 아이디 목록을 긁어낼 수 있다. 회원가입 중복 확인은 어느 서비스나
이렇고 피할 수 없다. 막으려면 **레이트 리밋**이 필요한데 저장소에 없고 이 티켓 범위 밖이다.
**결과 문서에 남은 위험으로 적는다.**

### ③ `docs/ARCHITECTURE.md` 표는 한 줄 추가하고 **유지한다**

221 결과 문서에 "167 이후 표를 지우고 Swagger 링크로 대체하는 것이 맞다" 고 적었는데 **틀렸다.**

Swagger 는 서버를 띄워야 보인다(Docker + DB + `pnpm dev`). 그런데 저장소를 그냥 읽는 상황이
훨씬 많다 — MR 리뷰, 신규 합류자의 구조 파악, 에이전트의 저장소 탐색. 표를 지우면 그 경우
전부에서 "어떤 API 가 있는지" 를 알 수 없게 된다. 링크를 못 여는 사람에게 링크는 정보가 아니다.

D14 가 금지한 것은 **응답 스키마**이지 **목록**이 아니다. 둘은 다르다.

| | 어디에 | 왜 |
|---|---|---|
| 목록 (메서드·경로·한 줄 설명) | `ARCHITECTURE.md` 표 | 엔드포인트당 한 줄. 유지비 거의 0. **서버 없이 읽힌다** |
| 상세 스키마 (필드·타입·예시) | Swagger `/api/v1/docs` | 손으로 쓰면 반드시 어긋난다 |

221 이 이미 표 위에 "다르면 `/docs` 가 맞습니다" 를 넣어 뒀으므로 그대로 두고 한 줄만 더한다.
**221 결과 문서의 그 문장은 이 티켓에서 정정한다.**
