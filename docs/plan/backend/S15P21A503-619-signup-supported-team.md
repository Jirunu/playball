# S15P21A503-619 계획 · 회원가입 요청에 응원 구단 선택 필드 추가

| | |
|---|---|
| **티켓** | [S15P21A503-619](https://ssafy.atlassian.net/browse/S15P21A503-619) |
| **제목** | [BE] 회원가입 요청에 응원 구단 선택 필드 추가 |
| **브랜치** | `feature/S15P21A503-619-signup-supported-team` (base `develop` = `f3362ee6`) |
| **담당 · SP · 우선순위** | 이예준 · 2 · Medium |
| **상위 에픽** | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다. |
| **완료 기준** | 구단을 넣은 가입과 넣지 않은 가입이 모두 성공하고, 저장된 값이 내 정보 조회에 나타난다 |

---

## §1 왜 이 작업이 필요한가

617 이 컬럼과 상수를 만들었고 620 이 **읽는 길**을 열었다. 아직 없는 것은 **쓰는 길**이다 —
지금 `users.supportedTeam` 은 전원 `NULL` 이고 사용자가 값을 넣을 방법이 없다.

🔴 **그리고 이 티켓이 오타를 막는 유일한 방어선을 세운다.** `schema.prisma` 의
`supportedTeam` 주석이 그 사실을 이미 적어 뒀다.

> teams 테이블을 만들지 않기로 해서 FK 가 없고, VarChar 라 CHECK 도 없다 — 즉
> **DB 는 아무 문자열이나 받는다.** 막는 곳은 입구(DTO)뿐이다 (S15P21A503-619 의 가입 요청 검증).

주석이 이 티켓 번호를 직접 지목한다. 여기서 검증을 세우지 않으면 `'엘지'`·`'LG트윈스'`
같은 값이 조용히 저장되고, **화면이 그 코드를 못 찾아 아무것도 못 그리는데 오류는 나지
않는다.**

---

## §2 현재 상태

| | 위치 | 상태 |
|---|---|---|
| DB 컬럼 | `schema.prisma` `supportedTeam String? @db.VarChar(20)` | ✅ 617 |
| 공용 상수 | `packages/shared/src/teams.ts` `KBO_TEAMS` (10개) | ✅ 617 |
| **읽기** | `GET`·`PATCH /users/{userId}` 응답 | ✅ **620** |
| **쓰기** | `POST /auth/sign-up` | ❌ **이 티켓** |
| 수정 | `PATCH /users/{userId}` 요청 | ❌ 665 |

### 저장 경로가 이미 선택 입력을 다룰 줄 안다

651 이 `address` 를 선택으로 내리면서 그 모양을 만들어 뒀다.

```ts
// auth.service.ts:171
const user = await this.prisma.user.create({
  data: { …, address: request.address, … },   // undefined 면 Prisma 가 칸을 생략 → NULL
});
```

`supportedTeam` 도 **같은 방식**이면 된다. 서비스에 분기를 넣지 않는다.

---

## §3 무엇을 할 것인가 — 파일 단위

### ① `be/src/modules/auth/dto/sign-up.request.dto.ts`

`@app/shared` 에서 `KBO_TEAMS` 를 import 하고, 파일 상단에 구단 코드 배열 상수를 정의해 DTO 데코레이터에서 재사용한다.

```ts
import { KBO_TEAMS } from '@app/shared';

const KBO_TEAM_CODES = KBO_TEAMS.map((team) => team.code);
```

필드 정의:

```ts
@ApiPropertyOptional({
  description: '응원 구단 코드. 보내지 않아도 된다 — 보내지 않으면 미선택(NULL)이다',
  enum: KBO_TEAM_CODES,
  example: 'LG',
})
@IsOptional()
@IsIn(KBO_TEAM_CODES, { message: 'supportedTeam must be one of KBO team codes' })
supportedTeam?: string;
```

🔴 **`@IsIn` 이 이 프로젝트에서 구단 오타를 막는 유일한 지점이다** (§1).

- **빈 문자열(`""`)은 400 으로 막힌다**: `KBO_TEAM_CODES` 목록에 빈 문자열이 없으므로 `@IsIn` 에 걸려 400 이 된다. 이는 `address` 가 빈 문자열을 거부하는 규칙과 일관된다.
- **`KboTeamCode` 로 좁히지 않는 이유**: TS 타입만 좁히면 데코레이터가 없어도 타입이 막아줄 것이라는 착각이 생긴다. 런타임에 실제로 막는 것은 `@IsIn` 뿐이므로 타입을 `string` 으로 둔다.

### ② `be/src/modules/auth/auth.service.ts`

`user.create` 의 `data` 에 한 줄.

```ts
supportedTeam: request.supportedTeam,
```

- `request.supportedTeam` 이 `undefined` 면 Prisma 가 INSERT 에서 해당 컬럼을 생략하여 DB 기본값(NULL)이 들어간다.
- `null` 이 명시적으로 넘어와도 컬럼이 nullable 이므로 그대로 NULL 이 저장된다 (§6).

### ③ `be/src/modules/auth/auth.service.spec.ts` (단위)

서비스가 DTO 의 값을 그대로 Prisma 로 넘기는지 검증한다.

1. `it('응원 구단을 넘기면 그 구단 코드가 저장 데이터에 실린다')`:
   `buildRequest({ supportedTeam: 'LG' })` → `expect(savedData(create).supportedTeam).toBe('LG')`
2. `it('응원 구단이 없으면 supportedTeam 이 undefined 로 전달된다')`:
   `buildRequest()` → `expect(savedData(create).supportedTeam).toBeUndefined()`

### ④ `be/test/my-profile.e2e-spec.ts`

**완료 기준의 "저장된 값이 내 정보 조회에 나타난다" 를 여기서 끝까지 잇는다.** 620 이
읽기를 열어 둔 덕에 이제 가능하다.

- 계정 **D** 추가 — 구단을 **고르고** 가입하는 계정 (`walletD` · `signUpD` with `supportedTeam: 'LG'`)
- `cleanUp()` 의 `loginId` 목록에 D 추가 (**빠뜨리면 다음 실행이 UNIQUE 로 깨진다**)
- 검사 4건 (§4)

기존 계정 A·C 가 **구단 없이** 가입하는 경로를 그대로 지키므로 회귀는 저절로 잡힌다.

---

## §4 검증 — 단계 → 확인 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| ① 🔴 | **구단을 넣은 가입 → 조회에 나타난다** | D 가입(201) → `GET /users/{idD}` → `data.supportedTeam === 'LG'` |
| ② | **안 넣은 가입이 그대로 통과한다** | A·C 기존 검사 (회귀) + 조회가 `null` |
| ③ 🔴 | **상수에 없는 코드는 400** | `supportedTeam: '엘지'` → 400 VALIDATION_FAILED · 계정이 생기지 않는다 |
| ④ | **빈 문자열("")은 400** | `supportedTeam: ''` → 400 VALIDATION_FAILED · 계정 미생성 |
| ⑤ | **명시적 null 가입은 201** | `supportedTeam: null` → 201 Created · 조회가 `null` |
| ⑥ | 저장 경로 (단위) | `savedData(create).supportedTeam` 값/undefined 검증 |
| ⑦ | 변이 | `@IsIn` 제거 → ③·④가 깨진다 / `data` 의 한 줄 제거 → ①이 깨진다 |
| ⑧ | 회귀 및 정적 검사 | 단위 전체 · e2e 전체 · `depcruise` · `lint` · `typecheck` |

### ③·④는 "400" 만 보지 않는다

잘못된 코드를 보냈을 때 **계정이 만들어지지 않았는지(`readId` 가 null 인지)**까지 본다.
`ValidationPipe` 가 컨트롤러 앞에서 막으므로 당연해 보이지만, 그 당연함이 깨지면 **오타 구단을 단
계정이 DB 에 남는다** — DB 가 막아 주지 않으므로 되돌릴 방법이 수동뿐이다.

### ⚠️ 스로틀 예산 — 620 이 만들어 둔 여유를 쓴다

`POST /auth/sign-up` 과 `POST /auth/log-in` 은 **각각** 60초 10회다(`@Throttle` 은
핸들러별로 센다). 이 스펙의 현재 사용량은 가입 2회(A·C) · 로그인 4회다.

계정 D 가 **가입 +1, 로그인 +1** 을 쓴다 → 가입 3 · 로그인 5. 한도 안이다.

---

## §5 하지 않을 것

- **`SignUpResponseDto` 를 건드리지 않는다.** 그것은 `AuthUserDto`(userId·nickname·
  walletAddress·role)를 그대로 쓰는데, 이 DTO 는 **로그인 응답과 FE `parseAuthUser` 가
  함께 쓰는 공용 모양**이다. 티켓은 응답 확장을 요구하지 않고, 완료 기준은 *"내 정보
  조회에 나타난다"* 라 620 이 연 경로로 확인하면 된다.
- **FE 를 건드리지 않는다.** 가입 화면에 구단 선택을 넣는 것은 별도 FE 티켓이다.
  BE 가 **선택 입력**으로 받으므로 FE 가 아직 안 보내도 깨지지 않는다 — 안전한 방향이다.
- **마이그레이션 없음.** 컬럼은 617 이 만들었다.
- **`PATCH` 를 건드리지 않는다.** 665 다.
- **DB 에 CHECK 제약을 추가하지 않는다.** 팀이 2026-09-15 회의에서 teams 테이블을 두지
  않기로 했고(`schema.prisma` 주석), 제약을 넣는 것은 그 결정을 뒤집는 별도 논의다.

---

## §6 결정 사항 — `supportedTeam: null` 처리

🔴 **`supportedTeam: null` 을 명시적으로 보내면 어떻게 할 것인가.**

- **결정**: **통과(201 Created)시키고 DB 에 NULL 로 저장한다.**
- **근거**: `@IsOptional()` 은 `undefined` 와 `null` 을 모두 통과시킨다. 가입 시점에는
  기존 값이 없으므로 *"안 보냄(생략)"* 과 *"미선택(null)"* 이 완전히 같은 의미다.
  이를 굳이 금지하여 클라이언트에게 불필요한 직렬화 부담을 줄 이유가 없다.
  (수정 API 인 665 에서는 `null` 이 *"기존 구단 삭제"* 라는 명확한 의미를 갖게 됨)

---

## §7 커밋 계획

`codex-work-rule` 에 따라 결과 문서 작성 후 아래 계획으로 커밋한다.

```text
feat: [S15P21A503-619] 회원가입 요청에 응원 구단(supportedTeam) 선택 필드 추가

- SignUpRequestDto 에 supportedTeam 추가 (@IsOptional, @IsIn(KBO_TEAMS))
- AuthService.signUp 에서 user.create data 에 supportedTeam 매핑
- auth.service.spec.ts 에 구단 저장 및 생략 단위 테스트 추가
- my-profile.e2e-spec.ts 에 구단 선택 가입(D) 및 유효성 검사 400 케이스 추가
```

**커밋 대상 파일 목록:**
- `be/src/modules/auth/dto/sign-up.request.dto.ts`
- `be/src/modules/auth/auth.service.ts`
- `be/src/modules/auth/auth.service.spec.ts`
- `be/test/my-profile.e2e-spec.ts`
- `docs/plan/backend/S15P21A503-619-signup-supported-team.md`

