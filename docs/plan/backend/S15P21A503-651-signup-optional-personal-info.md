# S15P21A503-651 · 가입 시 주소를 선택 입력으로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-651](https://ssafy.atlassian.net/browse/S15P21A503-651) |
| **브랜치** | `feature/S15P21A503-651-signup-optional-personal-info` (base `develop`) |
| **담당** | 이예준 · SP 3 · High · `BE` · 에픽 [91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다` |
| **완료 기준** | ① `POST /auth/sign-up` 이 `address` 없이 201 ② `users.address` 가 nullable 이고 기존 행은 값 유지 ③ `GET /users/{userId}` 의 `address` 가 null 을 낼 수 있고 Swagger 에 반영 ④ 지갑 서명 검증·중복 판정은 그대로 |
| **짝 티켓** | [S15P21A503-652](https://ssafy.atlassian.net/browse/S15P21A503-652) (FE, 담당 이현우) — 이 티켓이 `blocks` 한다 |

---

## 0. 🔴 범위 변경 (2026-09-16, 착수 후)

**처음에는 주소 · 이메일 · 전화번호 **세 칸 모두**를 선택 입력으로 내리기로 하고 그렇게
구현·커밋·MR 까지 했다. 그 뒤 정책이 바뀌어 **주소만** 받지 않는 것으로 좁혀졌다.**

| | 처음 | 지금 |
|---|---|---|
| `address` | 선택 입력 · nullable | **선택 입력 · nullable** (그대로) |
| `email` | 선택 입력 · nullable | **필수 · NOT NULL** (되돌림) |
| `phone` | 선택 입력 · nullable | **필수 · NOT NULL** (되돌림) |

되돌리는 방법은 **이미 푸시한 마이그레이션을 고쳐 쓰고 브랜치를 force-push** 하는 쪽으로
정했다. 머지 전이고 리뷰 코멘트가 없어 히스토리를 정리하는 편이 낫다고 판단했다. 그 대가로
이미 적용된 마이그레이션을 수정하게 되어 **테스트 DB(`app_test`) 를 리셋**했다.

> ⚠️ **애초 이 티켓의 근거는 "이메일을 받으면 약관이 필요하다" 였다.** 이메일·전화번호를
> 다시 받기로 한 이상 그 근거는 그 둘에 대해 여전히 살아 있다. 약관 문제를 어떻게 정리했는지는
> 이 문서의 범위 밖이고, 정책 결정으로 받아들였다.

문서 파일명과 브랜치 이름은 `signup-optional-personal-info` 그대로 둔다 — 바꾸면 MR 의
소스 브랜치가 달라져 MR 을 다시 만들어야 한다.

---

## 1. 왜 이 작업이 필요한가

유저 테스트에서 **주소**를 받으면 개인정보 처리방침·약관 부담이 생긴다. 주소는 지금 쓰는
곳이 없으므로 (§2) 가입 단계에서 **묻지 않는다.**

**API 를 새로 만들지 않는다.** 착수 전 검토에서 "가입 후 입력받는 API" 와 "개인정보 없는
별도 가입 API" 를 함께 놓고 비교했고, 기존 `POST /auth/sign-up` 의 필드를 선택 입력으로
내리는 쪽을 골랐다. 주소를 나중에 채우는 경로는 **이미 따로 있다** —
[S15P21A503-621](https://ssafy.atlassian.net/browse/S15P21A503-621) `PATCH /users/{userId}`
가 이 티켓 작업 중에 develop 으로 머지됐다.

> ⚠️ 가입 폼에 **`이름` 필드는 원래 없다.** 표시 이름은 `nickname` 이다.

---

## 2. 현재 상태

### 주소가 지나가는 경로

| 지점 | 코드 | 지금 모습 |
|---|---|---|
| 요청 DTO | `src/modules/auth/dto/sign-up.request.dto.ts` | `@IsString()` `@Length(1, 255)` — **필수** |
| 저장 | `src/modules/auth/auth.service.ts` | `prisma.user.create` 의 `data` 에 그대로 실림 |
| 컬럼 | `prisma/schema.prisma` | `String` — **NOT NULL** |
| 조회 | `src/modules/users/users.service.ts` · `dto/my-profile.response.dto.ts` | `string` 으로 그대로 내보냄 |
| 수정 | `dto/update-my-profile.request.dto.ts` (621) | 부분 수정이라 이미 optional — **이 티켓과 충돌하지 않는다** |

### 🔴 주소를 **읽어서 쓰는 코드가 없다**

`be/src` 전수 검색 결과, 소비처는 **`GET /users/{userId}` 응답**과 **621 의 PATCH 응답**뿐이다.
래플 당첨 경품 배송처럼 주소가 필요할 법한 흐름을 `배송`·`수령` 으로 훑어봤지만, 나오는
것은 전부 **온체인 상금 수령(claim)** 이고 `user.address` 를 참조하지 않는다.

즉 지금 주소는 **받아서 저장했다가 본인에게 다시 보여주기만 한다.**

---

## 3. 무엇을 할 것인가

### 3-1. `be/prisma/schema.prisma`

```prisma
address        String? @db.VarChar(255)
email          String  @db.VarChar(100)   // 그대로
phone          String  @db.VarChar(20)    // 그대로
```

주석에 왜 nullable 인지와 **되돌릴 수 없다**는 사실을 적는다.

### 3-2. 마이그레이션

```sql
ALTER TABLE "users" ALTER COLUMN "address" DROP NOT NULL;
```

폴더 이름은 `20260916040518_signup_address_optional`. 범위가 좁아졌으므로 처음의
`_signup_personal_info_optional` 에서 바꿨다. **기존 데이터를 건드리지 않는다.**

### 3-3. `sign-up.request.dto.ts`

`address` 에만 `@IsOptional()` + `@ApiPropertyOptional`. `@Length(1, 255)` 는 **남긴다** —
보낸 경우의 검사를 느슨하게 할 이유가 없고, 그래서 `""` 는 여전히 400 이다.

### 3-4. `auth.service.ts` · `users.service.ts`

- **저장 쪽은 고칠 줄이 없다.** `request.address` 가 `undefined` 면 Prisma 가 INSERT 에서
  그 칸을 생략하고, 컬럼이 nullable 이라 NULL 이 된다.
- **조회 쪽은 타입 한 줄.** 621 이 만든 `ProfileRow.address` 를 `string | null` 로 넓힌다.

### 3-5. 응답 DTO · Swagger

`MyProfileResponseDto.address` 를 `string | null` + `nullable: true` 로. `email` · `phone` 은
그대로 `string`. 컨트롤러 `@ApiOperation` 설명도 주소만 가리키게 고친다.

### 3-6. 테스트 — `test/my-profile.e2e-spec.ts`

| 검사 | 무엇을 잠그나 |
|---|---|
| 주소 없이 가입 → 조회 시 **주소만** null, 이메일·전화번호는 값 그대로 | 가입 거부 회귀 · **되돌림이 덜 된 상태** |
| 주소를 `""` 로 보내면 400 | "선택 입력" 을 "빈 값 허용" 으로 잘못 넓히는 것 |
| 이메일을 빼면 400 | 이메일이 선택 입력으로 남아 있는 것 |

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | develop 동기화 | `git merge origin/develop` — 617 `supportedTeam`·621 PATCH 가 들어와 있다 |
| 2 | 마이그레이션 | 생성된 SQL 이 `DROP NOT NULL` **한 줄**뿐인지 파일로 확인 |
| 3 | 테스트 DB 리셋 | 수정된 마이그레이션은 `migrate deploy` 가 체크섬 불일치로 거부한다 → `app_test` 리셋 |
| 4 | 드리프트 | `prisma migrate diff --from-config-datasource --to-schema` → `No difference detected` |
| 5 | e2e | `pnpm --filter be test:e2e -- my-profile` |
| 6 | 전체 | `pnpm --filter be test` · `pnpm --filter be test:e2e` |
| 7 | MR 직전 | `pnpm lint` · `pnpm typecheck` 각각 **한 번** |

---

## 5. 함정과 대응

**T1. `@IsOptional()` 없이 `@ApiPropertyOptional` 만 붙이면 여전히 400 이다.**
Swagger 데코레이터는 문서용이고 검증은 class-validator 가 한다.

**T2. 되돌릴 수 없다.** `DROP NOT NULL` 자체는 무손실이지만, NULL 행이 한 줄이라도 생기면
`SET NOT NULL` 로 못 돌아간다. 다시 필수화하려면 백필이 먼저다.

**T3. 빈 문자열은 400 이다.** FE 는 **키를 아예 싣지 않아야 한다.**

**T4. 마이그레이션을 고치면 `migrate deploy` 가 막힌다.** 체크섬이 기록돼 있어 리셋 없이는
진행할 수 없다. 개발 DB(`app`, 5442)도 같은 상태이므로 **각자 로컬에서 리셋이 필요하다.**

**T5. 🔴 되돌림이 덜 된 채로 머지되는 것.** 세 칸을 전부 nullable 로 만들었다가 주소만
남기는 방향으로 바뀌었으므로, 이메일·전화번호가 선택 입력으로 남아 있어도 "주소 없이
가입" 검사는 통과한다. 그래서 **이메일을 빼면 400** 이라는 검사를 따로 뒀다.

**T6. 🔴 이것만 배포하면 마이페이지가 오류 화면이 된다.** FE 파서 `parseMyProfile` 이
`typeof value.address !== 'string'` 이면 던진다(`fe/src/features/auth/api/authApi.ts`).
652 와 같은 배포에 묶는다.

---

## 6. 하지 않을 것

- **새 엔드포인트를 만들지 않는다.** 주소를 채우는 경로는 621 의 `PATCH /users/{userId}` 다.
- **컬럼을 지우지 않는다.** 기존 회원의 값은 그대로 남는다.
- **이메일·전화번호를 건드리지 않는다.** 정책상 빠진 것은 주소뿐이다.
- **기존 e2e·시드의 주소 값을 걷어내지 않는다** — 값이 있는 경로도 계속 검증돼야 한다.
- **621 의 PATCH DTO 를 손대지 않는다.** 부분 수정이라 이미 optional 이고 충돌하지 않는다.
- **FE 를 건드리지 않는다.** 652 의 몫이다.

---

## 7. 열린 질문 — 닫혔다

1. **약관이 준비된 뒤 주소를 다시 필수화할 것인가?** → 약관이 필요 없는 흐름으로 간다
   (2026-09-16 결정). T2 는 감수하는 위험이 아니라 의도된 방향이다.
2. **주소를 나중에 채우는 경로가 필요한가?** → **이미 있다.** 621 `PATCH /users/{userId}`
   가 이 티켓 작업 중 develop 에 머지됐다.
