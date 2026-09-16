# S15P21A503-651 결과 · 가입 시 주소를 선택 입력으로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-651](https://ssafy.atlassian.net/browse/S15P21A503-651) |
| **브랜치** | `feature/S15P21A503-651-signup-optional-personal-info` |
| **계획서** | [`docs/plan/backend/S15P21A503-651-signup-optional-personal-info.md`](../../plan/backend/S15P21A503-651-signup-optional-personal-info.md) |
| **한 줄 결과** | **주소**를 보내지 않아도 가입된다. 이메일·전화번호는 필수 그대로이고, 주소도 보내면 지금과 똑같이 저장·검증한다 |

---

## §0 개념 정리

| 낱말 | 뜻 |
|---|---|
| **선택 입력** | 요청 바디에서 **키를 뺄 수 있다**는 뜻. 키를 넣고 값을 비우는 것(`""`)과는 다르다 — 빈 문자열은 거부된다 (§2-2) |
| **nullable** | DB 컬럼이 `NULL` 을 담을 수 있다는 뜻. 주소 미입력 회원은 이 칸이 `NULL` 이고 조회 응답에서 `null` 로 나간다 |

**무엇을 했나**: 가입 단계에서 **주소만** 받지 않는다. `email` · `phone` 은 필수 그대로다.
가입 폼에 `이름` 칸은 원래 없다 — 표시 이름은 `nickname` 이다.

### 🔴 범위가 도중에 좁아졌다

처음에는 **주소·이메일·전화번호 세 칸 모두**를 선택 입력으로 내리기로 하고 그렇게
구현·커밋·MR 까지 했다. 그 뒤 정책이 **"주소만 안 받는다"** 로 바뀌어 이메일·전화번호를
되돌렸다. 되돌리는 방법은 **이미 푸시한 마이그레이션을 고쳐 쓰고 브랜치를 force-push** 하는
쪽으로 정했다 — 머지 전이고 리뷰 코멘트가 없어 히스토리를 정리하는 편이 낫다고 봤다.

> ⚠️ 이 티켓의 애초 근거는 *"이메일을 받으면 약관이 필요하다"* 였다. 이메일·전화번호를
> 다시 받는 이상 그 근거는 그 둘에 대해 살아 있다. 약관 정리는 이 티켓 범위 밖이고 정책
> 결정으로 받아들였다.

---

## §1 구조 — 무엇이 어디에 바뀌었나

```text
be/
├── prisma/
│   ├── schema.prisma                                users.address → String? (email·phone 은 그대로)
│   └── migrations/
│       └── 20260916040518_signup_address_optional/
│           └── migration.sql                        ★ 신규 · DROP NOT NULL 한 줄
├── src/modules/
│   ├── auth/dto/sign-up.request.dto.ts              address 만 @IsOptional() + ApiPropertyOptional
│   └── users/
│       ├── dto/my-profile.response.dto.ts           address → string | null (nullable: true)
│       ├── users.service.ts                         ProfileRow.address → string | null  ← 621 이 만든 타입
│       └── users.controller.ts                      Swagger 설명
└── test/
    └── my-profile.e2e-spec.ts                       ★ 계정 C 추가 · 검사 3개
```

**동작 코드는 한 줄도 바꾸지 않았다.** `auth.service.ts` 도 `users.service.ts` 의 로직도
그대로고, 바뀐 것은 `ProfileRow` 의 **타입 한 줄**뿐이다 (§2-3).

### 요청 한 건이 지나가는 길

```text
POST /auth/sign-up
  { loginId, password, nickname, email, phone, walletAddress, nonce, walletSignature }   ← address 없음
        │
        ├─ ValidationPipe → SignUpRequestDto
        │     @IsOptional() 이 address 의 undefined 를 통과시킨다   ← 전에는 400
        │     email·phone 은 그대로 필수 검사
        │
        ├─ AuthService.signUp
        │     data: { …, address: undefined }
        │
        └─ Prisma
              undefined 인 칸을 INSERT 에서 생략        ← 컬럼이 nullable 이라 NULL
                    │
                    ▼
              users: address=NULL  email='…'  phone='…'

GET /users/{id} → { …, "address": null, "email": "…", "phone": "…" }
```

주소를 나중에 채우는 경로는 **이미 있다** — `PATCH /users/{userId}` (S15P21A503-621,
이 티켓 작업 중 develop 에 머지됐다).

---

## §2 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `prisma/schema.prisma` · 마이그레이션

```diff
-  address        String @db.VarChar(255)
+  address        String? @db.VarChar(255)
   email          String @db.VarChar(100)
   phone          String @db.VarChar(20)
```

```sql
ALTER TABLE "users" ALTER COLUMN "address" DROP NOT NULL;
```

**기존 행을 건드리지 않는다.** 이전 가입자와 시드 회원의 주소는 그대로 남는다.

주석에 **되돌릴 수 없다**는 사실을 적어 두었다. NULL 행이 한 줄이라도 생기면
`SET NOT NULL` 로 못 돌아간다. 약관 없는 흐름으로 가기로 했으므로 의도한 방향이다.

### 2-2. `sign-up.request.dto.ts` — `@IsOptional()` 과 `@ApiPropertyOptional` 은 짝이다

🔴 **둘 중 하나만 붙이면 안 된다.** `@ApiPropertyOptional` 은 Swagger 문서용이고 실제
검증은 class-validator 가 한다. `@IsOptional()` 없이 문서만 고치면 **화면에는 선택으로
보이는데 보내면 400** 이 된다.

**`@Length(1, 255)` 은 그대로 남겼다.** 그래서 *"안 보냄"* 과 *"빈 문자열"* 이 갈린다.

| `address` 로 보낸 것 | 결과 |
|---|---|
| 키 없음 | ✅ 201 · DB 에 `NULL` |
| `"서울특별시…"` | ✅ 201 · 그대로 저장 (기존과 동일) |
| `""` | ❌ 400 `VALIDATION_FAILED` |

`email` · `phone` 은 **빼면 400** 이다. 세 검사 모두 e2e 로 잠갔다 (§3).

### 2-3. `auth.service.ts` · `users.service.ts` — 로직은 그대로, 타입만 한 줄

- **저장 쪽**: `request.address` 가 `undefined` 면 Prisma 는 그 칸을 INSERT 문에 **넣지
  않는다.** 컬럼이 nullable 이므로 `NULL` 이 된다. `?? null` 을 더할 이유가 없다.
- **조회 쪽**: 621 이 만든 `ProfileRow` 가 `address: string` 으로 못 박고 있어 타입체크가
  걸렸다. `string | null` 로 넓혔다 — **이 티켓에서 621 코드를 건드린 유일한 줄이다.**

> ⚠️ **누가 나중에 `address: request.address ?? ''` 를 끼워 넣으면 조용히 깨진다** —
> 미입력 회원의 값이 `null` 이 아니라 `""` 가 된다. e2e 가 `address` 가 `null` 인지 직접
> 보고 있어 그 변경은 빨간불이 된다.

### 2-4. 응답 DTO · Swagger

`MyProfileResponseDto.address` 만 `string | null` + `nullable: true` 로 바꾸고,
`email` · `phone` 은 `string` 으로 되돌렸다. 컨트롤러 `@ApiOperation` 설명도 주소만
가리키게 고쳤다. Swagger 가 팀의 API 계약서라 여기 안 적으면 프론트가 알 방법이 없다.

---

## §3 테스트 — 무엇을 잠갔나

`be/test/my-profile.e2e-spec.ts` 에 **계정 C** 를 더했다. 기존 둘은 "가입 API 로 만든
계정(A)" 과 "시드로 만든 계정(B)" 을 맡고, C 는 **주소를 보내지 않고 가입한 계정**을 맡는다.

| 검사 | 무엇을 막는가 |
|---|---|
| 주소를 안 보내도 가입되고, 조회하면 **주소만** null (이메일·전화번호는 값 그대로) | 가입 거부 회귀 · `''` 로 저장되는 것 · **되돌림이 덜 된 상태** |
| 주소를 `""` 로 보내면 **400** | "선택 입력" 을 "빈 값 허용" 으로 잘못 넓히는 것 |
| **이메일을 빼면 400** | 이메일이 선택 입력으로 남아 있는 것 |

🔴 **세 번째 검사가 이번 범위 축소의 안전장치다.** 세 칸을 전부 nullable 로 만들었다가
주소만 남기는 쪽으로 바뀌었으므로, 이메일·전화번호가 선택 입력으로 남아 있어도 첫 번째
검사는 통과한다. 그 구멍을 이 검사가 막는다.

🔴 **기존 A 의 "아홉 필드가 모두 문자열로 온다" 검사를 지우지 않았다.** 주소를 보낸 경로는
지금과 똑같이 동작해야 하고, 그 검사가 그것을 잠근다.

### 계획서에서 벗어난 점

`auth.service.spec.ts` 에 유닛 검사를 넣기로 했다가 **넣지 않았다.** Prisma 를 목으로 세운
자리에서 볼 수 있는 것은 `data.address` 가 `undefined` 인지가 전부인데, 같은 회귀를 위
e2e 가 더 강하게 잡는다(§2-3 의 ⚠️). 대신 계획에 없던 **빈 문자열 검사**와 **이메일 누락
검사**를 더했다.

---

## §4 검증 결과 — 실제로 돌린 것

`develop` 에서 딴 **격리 worktree**(`S15P21A503-651`)에서 작업했고, 도중에
`git merge origin/develop` 으로 최신 develop(617 `supportedTeam` · 621 PATCH 포함)을
가져왔다. **충돌은 없었다.**

| 명령 | 결과 |
|---|---|
| `git merge origin/develop` | ✅ 충돌 없음 |
| 마이그레이션 SQL | ✅ `DROP NOT NULL` **한 줄**뿐임을 파일로 직접 확인 |
| `prisma migrate reset` (`app_test`) | ✅ 25개 마이그레이션 재적용 |
| `prisma migrate diff --from-config-datasource --to-schema` | ✅ **No difference detected** — 마이그레이션과 스키마가 일치 |
| `pnpm --filter be test:e2e -- my-profile` | ✅ **12 passed** |
| `pnpm --filter be test` | ✅ 68 suites · **1389 passed** |
| `pnpm --filter be test:e2e` | ✅ 46 suites · **890 passed** · 44 skipped · 1 todo |
| `pnpm lint` | ✅ Done (prettier 지적 1건 고친 뒤) |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 Done (`ProfileRow` 수정 뒤) |

**첫 구현 때는 RED 를 먼저 봤다** — 테스트를 쓰고 돌려 가입이 400 으로 떨어지는 것을
확인한 뒤 스키마·DTO 를 고쳤다. 이번 범위 축소는 그 위에서 되돌린 것이라 새로 RED 를
만들지는 않았고, 대신 "이메일을 빼면 400" 검사를 더해 되돌림을 잠갔다.

---

## §5 아직 안 끝난 것 / 남은 위험

### 🔴 R1. 프론트 없이 이것만 배포하면 마이페이지가 오류 화면이 된다

프론트 파서 `parseMyProfile` 은 `typeof value.address !== 'string'` 이면 **던진다**
(`fe/src/features/auth/api/authApi.ts`). 이 브랜치가 배포된 뒤 주소 없이 가입한 회원이
생기면, 그 사람의 내 정보 화면이 빈 값이 아니라 *"내 정보를 불러오지 못했습니다"* 오류
카드가 된다.

→ **[S15P21A503-652](https://ssafy.atlassian.net/browse/S15P21A503-652)(담당 이현우) 와
같은 배포에 묶어야 한다.** 그때까지는 가입 화면이 여전히 주소를 보내므로 실사용에서 `null`
회원이 생기지 않는다 — 지금 당장 터지는 상태는 아니지만, 652 없이 유저 테스트를 시작하면
터진다.

> ⚠️ **652 의 범위도 함께 좁혀야 한다.** 652 티켓 코멘트에 남긴 조사 메모는 *"세 필드를
> 전부 없앤다"* 를 전제로 쓰였다. 정책 변경을 반영해 **주소만** 내리는 것으로 고쳐야 한다.

### R2. 로컬 개발 DB(`app`, 5442)는 리셋되지 않았다

이미 적용된 마이그레이션을 고쳤으므로, 개발 DB 에는 옛 체크섬이 남아 있다. 그 DB 에
`migrate deploy` · `migrate dev` 를 돌리면 **"migration was modified after it was applied"**
로 막힌다. 각자 로컬에서 `prisma migrate reset` 이 필요하다 — 이번에는 다른 사람이 작업
중인 DB 라 건드리지 않았다. 테스트 DB(`app_test`, 5443)만 리셋했다.

### R3. 실행하지 못한 검증

| 항목 | 이유 |
|---|---|
| `CHAIN_E2E_*` 실어댑터 스펙 5개 | 환경변수 미설정으로 skip. 이 티켓과 무관한 체인 경계다 |
| `pnpm depcruise` | 모듈 경계·import 방향을 바꾸지 않아 대상이 아니다 |
| Swagger 화면 육안 확인 | 서버를 띄우지 않았다. 데코레이터 변경이라 타입·테스트로 드러나지 않는 부분이 남는다 |
| 운영 DB 마이그레이션 | 로컬에만 적용했다 |

### R4. 프론트 단독 규칙은 그대로 남아 있다

`loginId` 의 영문·숫자 제약과 전화번호 11자리 형식은 **프론트에만 있고 백엔드에는 없다**
(`signupInformationValidation.ts` 주석). 이 티켓 범위 밖이라 손대지 않았다.
