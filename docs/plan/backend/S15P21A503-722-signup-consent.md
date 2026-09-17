# S15P21A503-722 · 회원가입 약관·개인정보 동의 기록

> **기준 커밋**: `0baced2a` (2026-09-17 대조 완료). 아래 인용한 줄번호는 전부 이 커밋 기준이다.

| | |
|---|---|
| **티켓** | [S15P21A503-722](https://ssafy.atlassian.net/browse/S15P21A503-722) · High · SP 3 · 4주차 스프린트 |
| **브랜치** | `feature/S15P21A503-722-signup-consent` (base `develop` `0baced2a`) |
| **담당** | 이예준 · `BE` |
| **상위 에픽** | [91 · \[DEV\] 0.1 유저가 회원가입한다.](https://ssafy.atlassian.net/browse/S15P21A503-91) ✅ 확인 완료 |
| **완료 기준** | `POST /auth/sign-up` 이 이용약관·개인정보 수집이용 동의 없이는 **400** 을 내고, 가입에 성공하면 `user_consents` 에 동의 2행이 사용자와 **같은 트랜잭션으로** 남는다. `pnpm migrate` → `pnpm generate` 통과. 기존 사용자는 백필하지 않는다 |
| **막는 것** | FE 가입 동의 화면 (후속 티켓) |

---

## 1. 왜 이 작업이 필요한가

가입 요청이 **이미 개인정보를 받고 있다.** `SignUpRequestDto` 기준:

| 필드 | 필수 | 성격 |
|---|---|---|
| `email` | 필수 | 연락처 |
| `phone` | 필수 | 연락처 |
| `address` | 선택 (S15P21A503-651) | 배송지 |
| `walletAddress` | 필수 | 지갑 바인딩 |

받아 놓고 **동의를 받은 기록이 어디에도 없다.** 저장소 전체를 훑어도 약관·동의에
해당하는 컬럼·테이블·화면·상수가 하나도 없다.

동의 기록의 요점은 "동의 여부"가 아니라 **"누가 · 언제 · 어느 버전에 동의했는지"** 다.
그 셋이 없으면 나중에 되짚을 방법이 없고, 되짚을 수 없는 동의는 받지 않은 것과 같다.
그래서 이 티켓은 화면 문구가 아니라 **기록 구조**를 만드는 일이다.

---

## 2. 현재 상태 — 지금 무엇이 있고 무엇이 없나

### 2-1. 동의와 관련된 것이 저장소에 전무하다

```
users 테이블           동의 관련 칸 없음        (be/prisma/schema.prisma:63 model User)
FE SignupFlow          정보→지갑→서명→제출 4단계, 동의 단계 없음
                       (fe/src/features/auth/components/signupSteps.ts)
packages/shared        CONSENT 관련 상수 없음
약관 본문              저장소 어디에도 없음
```

### 2-2. 회원탈퇴 경로가 없다

```
be/src/modules/auth/auth.controller.ts    availability · wallet-nonce · sign-up
                                          log-in · log-out · session         (6개)
be/src/modules/users/users.controller.ts  GET / · PATCH / · GET balance
                                          GET mileage-grants                 (4개)
```

`DELETE` 가 하나도 없다. **동의 철회·파기 경로가 아직 설계에 없다**는 뜻이고,
이것이 §7 에서 `revokedAt` 을 지금 만들지 않기로 한 근거다.

### 2-3. 이 저장소는 코드값을 "VarChar + 입구 검증" 으로 다룬다

`role` · `supportedTeam` 둘 다 Prisma enum 도 CHECK 도 없고, 실행 경로에서 막는 것은
DTO 의 `@IsIn` 하나다. `packages/shared` 가 목록의 정본이다
(`statuses.ts` 의 `USER_ROLES`, `teams.ts` 의 `KBO_TEAMS`).

**동의 항목 코드도 같은 모양을 따른다.** 새 패턴을 만들 이유가 없다.

### 2-4. 전역 ValidationPipe 가 양방향으로 엄격하다

```ts
// be/src/bootstrap.ts:49
new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, ... })
```

`forbidNonWhitelisted: true` 라 **DTO 에 없는 필드를 보내면 400** 이다.
필수 필드를 빠뜨려도 400 이다. → §5-1 의 배포 순서 문제가 여기서 나온다.

### 2-5. 가입 API 를 실제로 태우는 테스트는 3개 파일뿐이다

```
be/test/auth-guard.e2e-spec.ts       POST /auth/sign-up × 2
be/test/my-profile.e2e-spec.ts       POST /auth/sign-up × 8
be/test/profile-update.e2e-spec.ts   POST /auth/sign-up × 1
                                     ─────────────────────
                                     합계 11곳
```

나머지 20여 개 스펙은 `prisma.user.create` 로 사용자를 직접 만든다 — **가입 API 를
거치지 않으므로 DTO 변경의 영향을 받지 않는다.** 폭발 반경이 생각보다 작다.

---

## 3. 결정 사항

사용자 확인을 받은 네 가지다 (2026-09-17).

| # | 결정 | 근거 |
|---|---|---|
| ① | **별도 `user_consents` 테이블** | 항목이 늘어도 스키마가 안 바뀌고, 재동의가 덮어쓰기가 아니라 새 행이 된다 |
| ② | **필수 2종만** — 이용약관 · 개인정보 수집·이용 | 만14세·마케팅은 이번 범위 밖 |
| ③ | **버전 문자열만 코드 상수** — 본문은 FE 정적 파일 | 618(구단 목록 API) 때 *"런타임 API 신설 안 함"* 으로 정한 것과 같은 결론. 관리자 화면 없이 굴러간다 |
| ④ | **BE 범위** — 스키마 · 가입 API · `packages/shared` 상수 | FE 동의 화면은 별도 티켓. CLAUDE.md §3 및 617→663 선례 |

> ③ 과 ④ 의 관계: 질문 3에서 `packages/shared` 에 상수를 두는 안을 골랐으므로
> `packages/shared/src/consents.ts` 는 이번 범위에 **포함**한다. 617 때도 BE 티켓이
> `packages/shared` 에만 올리고 `fe/` 는 한 줄도 건드리지 않았다. `fe/` 는 손대지 않는다.

---

## 4. 무엇을 할 것인가 — 파일 단위

### 4-1. `packages/shared/src/consents.ts` — 새 파일 (정본)

```ts
/**
 * 동의 항목. `user_consents.type` 이 이 목록의 값을 저장한다.
 *
 * `statuses.ts` 가 아니라 별도 파일인 이유는 `teams.ts` 와 같다 — 그 파일은 자기 자격을
 * "상태머신의 상태값" 으로 못 박아 두었다. 동의 항목은 저장 방식만 같고 성격이 다르다.
 */
export const CONSENT_TYPES = ['TERMS_OF_SERVICE', 'PRIVACY_COLLECTION'] as const;

export type ConsentType = (typeof CONSENT_TYPES)[number];

/**
 * 현재 유효한 약관 버전. **날짜 문자열이다** — 'v1' 보다 "언제 것인지" 가 바로 보이고
 * 사전순 정렬이 시간순과 같다.
 *
 * 🔴 **FE 의 약관 본문을 고치면 여기를 같은 MR 에서 함께 올려야 한다.** 본문만 바뀌고
 * 이 값이 그대로면 DB 에는 "2026-09-17 판에 동의" 라고 남는데 그 판의 글이 이미 다른
 * 글이다 — **기록이 조용히 거짓말을 한다.** 오류도 경고도 나지 않는다.
 */
export const CONSENT_VERSIONS = {
  TERMS_OF_SERVICE: '2026-09-17',
  PRIVACY_COLLECTION: '2026-09-17',
} as const;
```

`packages/shared/src/index.ts` 에 export 한 줄을 추가한다 (`./consents.js`, 확장자 규칙).

`teams.spec.ts` 가 있는 것처럼 `consents.spec.ts` 를 둘지는 §8 Q3.

### 4-2. `be/prisma/schema.prisma` — 모델 추가

`model User` 안에 관계 한 줄:

```prisma
  consents             UserConsent[]
```

그리고 새 모델 (`// 16. user_consents — DB 원본` 머리말과 함께):

```prisma
model UserConsent {
  id      BigInt @id @default(autoincrement())
  userId  BigInt
  // @app/shared 의 CONSENT_TYPES 값. role·supportedTeam 과 같이 FK 도 CHECK 도 없고,
  // 막는 곳은 입구(DTO)뿐이다.
  type    String @db.VarChar(30)
  // 동의 시점의 약관 버전. 날짜 문자열('2026-09-17').
  version String @db.VarChar(20)

  // 🔴 이 줄의 존재 이유 자체가 이 칸이다. createdAt/updatedAt 을 따로 두지 않는다 —
  // 이 행은 만들어진 뒤 갱신되지 않고, agreedAt 이 곧 생성 시각이면서 법적 의미를
  // 가진 이름이다. 다른 모델의 createdAt/updatedAt 관례에서 의도적으로 벗어난다.
  agreedAt DateTime @default(now()) @db.Timestamptz(3)

  // 🔴 onDelete: Cascade 는 이 저장소에서 두 번째 사용이다(다른 하나는 Restrict).
  // 사용자 없이 동의 기록만 남는 상태에 의미가 없고, 무엇보다 e2e 20여 곳의
  // `prisma.user.deleteMany` 가 기본값(Restrict)이면 FK 위반으로 깨진다 (§5-2).
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  // 같은 항목의 같은 버전에 두 번 동의할 수 없다. 재동의(버전 상승)는 새 행이다.
  // 선두가 userId 라 "내 동의 목록" 조회도 이 인덱스로 덮인다 — 별도 @@index 를 두지 않는다.
  @@unique([userId, type, version])
  @@map("user_consents")
}
```

마이그레이션은 `pnpm migrate` 가 생성한다. 파일명은 `<타임스탬프>_user_consents`.
**SQL 을 손으로 쓰지 않는다** — 이 티켓에는 Prisma 가 표현 못 하는 제약이 없다.

### 4-3. `be/src/modules/auth/dto/sign-up.request.dto.ts` — 필드 2개 추가

```ts
  @ApiProperty({
    description: '동의한 이용약관 버전. 현재 버전만 허용한다',
    enum: [CONSENT_VERSIONS.TERMS_OF_SERVICE],
    example: CONSENT_VERSIONS.TERMS_OF_SERVICE,
  })
  @IsIn([CONSENT_VERSIONS.TERMS_OF_SERVICE], {
    message: 'agreedTermsVersion must be the current terms version',
  })
  agreedTermsVersion!: string;

  @ApiProperty({ /* 개인정보 수집·이용, 같은 모양 */ })
  @IsIn([CONSENT_VERSIONS.PRIVACY_COLLECTION], { /* ... */ })
  agreedPrivacyVersion!: string;
```

**불리언이 아니라 버전 문자열을 받는다.** 불리언이면 서버가 현재 버전을 찍게 되는데,
그러면 *"FE 가 구버전 약관을 띄운 채 동의를 받았다"* 가 **신버전 동의로 기록된다** —
배포가 어긋난 순간 조용히 틀린 기록이 쌓인다. 버전을 받으면 그 경우가 400 으로 터진다.

**배열이 아니라 평평한 두 필드다.** `consents: [{type, version}]` 은 `@ValidateNested` +
`@Type` + 필수 항목 누락 검사를 서비스에 따로 넣어야 한다. 필수 항목이 2개로 고정인
지금 그 기계장치는 과하다 (CLAUDE.md §2-2). 항목이 늘면 필드가 는다 — 그게 정직하다.

동의 누락·구버전은 전역 `ValidationPipe` 의 `VALIDATION_FAILED`(400)로 나간다.
**새 에러 코드를 만들지 않는다** — 다른 필수 필드 누락과 같은 취급이다.

### 4-4. `be/src/modules/auth/auth.service.ts` — 중첩 create

```ts
      const user = await this.prisma.user.create({
        data: {
          // …기존 그대로…
          phone: request.phone,
          // 🔴 중첩 create 는 user INSERT 와 **같은 트랜잭션**이다. $transaction 을 따로
          // 열 필요가 없고, 열면 오히려 P2002 처리 경로가 둘로 갈린다.
          consents: {
            create: [
              { type: 'TERMS_OF_SERVICE',   version: request.agreedTermsVersion },
              { type: 'PRIVACY_COLLECTION', version: request.agreedPrivacyVersion },
            ],
          },
        },
        select: { id: true, nickname: true, walletAddress: true, role: true },
      });
```

`agreedAt` 은 채우지 않는다 — `@default(now())` 로 **DB 시계**가 찍는다.
응답(`SignUpResponseDto`)은 바꾸지 않는다. 동의 기록은 되짚기용이지 화면용이 아니다.

### 4-5. 테스트

| 파일 | 할 일 |
|---|---|
| `be/src/modules/auth/auth.service.spec.ts` | 중첩 `consents.create` 가 두 항목·요청 버전으로 만들어지는지. 기존 단언은 `savedData(create).필드` 형태의 속성 단위라 **중첩 키가 늘어도 안 깨진다** (전체 `toEqual` 이 아니다) |
| `be/test/auth-guard.e2e-spec.ts`<br>`be/test/my-profile.e2e-spec.ts`<br>`be/test/profile-update.e2e-spec.ts` | 가입 바디 11곳에 필드 2개 추가 (§5-3) |
| `be/test/signup-consent.e2e-spec.ts` (새 파일) | ① 동의 누락 400 ② 구버전 400 ③ 가입 성공 시 `user_consents` 2행 ④ 같은 사용자·같은 항목·같은 버전 UNIQUE ⑤ `user.delete` 가 동의 행을 함께 지우는지 (Cascade) |

### 4-6. 문서

| 파일 | 할 일 |
|---|---|
| `be/src/modules/README.md:17` | `POST /sign-up` 한 줄 설명에 동의 기록을 더한다. 라우트 자체는 안 바뀌므로 `readme-routes.spec.ts` 는 영향 없다 — 그 스펙은 **"문서에 적힌 경로가 실재하는가" 한 방향만** 본다 |
| `be/prisma/seed.ts:209-213` | TRUNCATE 안내 `console.log` 에 `user_consents` 를 더한다 (§5-8). SQL 자체는 `CASCADE` 라 안 고쳐도 된다 |
| `docs/ARCHITECTURE.md` | **안 바뀐다.** 엔드포인트 표(180행)에 새 라우트가 없고, 에러 코드 표에는 `VALIDATION_FAILED` 가 이미 138행에 있다 |
| `docs/api_convention.md` | **안 바뀐다.** 가입 요청 필드를 열거하는 표가 없다 (135행의 공개 엔드포인트 언급뿐) |
| `be/prisma/schema.prisma:1` 머리말 | §8 Q1 참고 — 이미 실제와 다르다 |

> `be/src/generated/prisma` 는 `.gitignore:14` 로 무시된다 — **커밋 대상이 아니다.**
> CI 가 `pnpm generate` 를 먼저 돌린다.

---

## 5. 함정과 대응

### 5-1. 🔴 BE·FE 어느 쪽을 먼저 배포해도 가입이 400 이 된다

`forbidNonWhitelisted: true` + 새 필수 필드의 조합이라 **양방향으로 막힌다.**

| 순서 | 결과 |
|---|---|
| BE 먼저 | 기존 FE 가 `agreedTermsVersion` 을 안 보냄 → 필수 누락 **400** |
| FE 먼저 | 기존 BE DTO 에 없는 필드 → `forbidNonWhitelisted` **400** |

가입이 통째로 멈추는 문제고, **이번 티켓의 유일한 실배포 위험이다.** → §8 Q2.

대응 후보:

1. BE MR 과 FE MR 을 **같은 시점에 머지·배포**한다 (팀 규모상 가능)
2. 1단계에서 `@IsOptional` 로 받아 온 것만 기록 → FE 배포 후 2단계에서 필수로 전환
   (티켓 2개가 되고, 그 사이 가입자는 동의 기록이 없다)

### 5-2. 🔴 `onDelete` 를 안 걸면 e2e 가 FK 위반으로 깨진다

Prisma 의 필수 관계 기본값은 `Restrict` 다. 그런데 테스트 정리 코드가 사용자를 직접 지운다:

```
be/test/auth-guard.e2e-spec.ts:69,84       prisma.user.deleteMany({ where: { loginId } })
be/test/my-profile.e2e-spec.ts:206         prisma.user.deleteMany(...)
be/test/profile-update.e2e-spec.ts:153     prisma.user.deleteMany(...)
```

저장소 전체로는 **41개 파일 · 46곳**이 `prisma.user.deleteMany` 를 부른다. 그중 동의 행이
실제로 딸리는 것은 **가입 API 를 태우는 위 3개 파일뿐**이다 (나머지는 `prisma.user.create`
로 사용자를 직접 만든다). 즉 지금 당장 깨지는 것은 3개지만, **앞으로 가입 API 를 쓰는
스펙이 생길 때마다 같은 함정을 다시 만난다** — 그래서 테스트를 고치는 것이 아니라
스키마에서 막는다.

동의 행이 딸린 사용자를 지우면 **P2003 으로 터진다.** 위 3개 파일은 가입 API 로
사용자를 만들므로 동의 행이 반드시 있다. → `onDelete: Cascade` 로 막는다 (§4-2).

⚠️ 이 저장소는 `onDelete` 를 거의 안 쓴다 (전체 1곳, `AiContent.game` 의 `Restrict`).
**관례에서 벗어나는 선택이므로 스키마 주석에 이유를 남긴다.**

### 5-3. 가입 바디 11곳을 고쳐야 한다 — 그런데 공용 헬퍼가 없다

`my-profile.e2e-spec.ts` 는 `signUpA()` · `signUpC()` 처럼 **일부러 경로별로 따로** 두고
있다("하나로 합치면 한쪽을 고칠 때 다른 쪽이 딸려 바뀐다" — 파일 주석).
그 의도를 존중해 **헬퍼로 합치지 않고 11곳에 각각 두 줄을 더한다.**
버전 리터럴을 박지 말고 `CONSENT_VERSIONS` 를 import 한다 — 버전이 오르면 전부 따라 오른다.

### 5-4. `duplicatedField()` 의 문자열 매칭이 새 UNIQUE 를 만난다

```ts
// auth.service.ts
const haystack = JSON.stringify(meta ?? {});
if (haystack.includes('loginId')) return 'loginId';   // …
```

가입 중에는 `userId` 가 새로 생기므로 `user_consents` UNIQUE 충돌이 **구조적으로 불가능**하다.
만에 하나 나더라도 `userId`·`type`·`version` 중 어느 것도 `loginId`·`nickname`·
`walletAddress` 를 포함하지 않아 `null` 로 떨어지고 일반 409 로 나간다 — **틀린 필드를
지목하지는 않는다.** 이 함수는 건드리지 않는다.

### 5-5. 기존 사용자·시드 사용자는 동의 기록이 없다

별도 테이블이라 NOT NULL 문제는 없지만, **"동의 기록이 없는 회원"** 이라는 상태가
영구히 남는다. `be/prisma/seed.ts:226,259` 가 만드는 사용자도 마찬가지다.
백필하지 않고, 재동의 요구 경로도 만들지 않는다 (§7). 그래도 되는지는 §8 Q4.

### 5-6. 약관 본문과 버전 상수가 갈라질 수 있다

버전 상수는 BE 가 가진 `packages/shared` 에 있고 본문은 FE 정적 파일에 있다.
**본문만 고치고 상수를 안 올리면 DB 기록이 조용히 거짓이 된다.** 막아 주는 장치가 없으므로
상수 주석(§4-1)과 FE 후속 티켓 설명에 못 박는 것이 전부다. 이 한계를 결과 문서에도 적는다.

### 5-7. 🔴 `packages/shared` 를 건드리면 CI 파이프라인 **세 개**가 돈다

```bash
# infra/jenkins/has-changes.sh — packages/shared/ 가 세 패턴에 모두 들어 있다
fe)        '^(fe/|packages/shared/|package.json$|…'
be)        '^(be/|contracts/|packages/|…'
contracts) '^(contracts/|packages/test-vectors/|packages/shared/|…'
```

`BE` 라벨 티켓인데 **FE·컨트랙트 파이프라인이 함께 켜진다.** 그리고 `run-ci.sh be` 는
BE 것만 도는 게 아니다:

```bash
pnpm generate
pnpm --filter @app/shared build / lint / typecheck / test   # ← shared 를 전부 검사한다
pnpm --filter be lint / typecheck / depcruise / build / test
```

→ **`consents.ts` 에 lint·typecheck 오류가 하나 나면 다른 파트 파이프라인이 함께 빨개진다.**
남의 MR 이 내 실수로 막히는 모양이라, shared 파일은 커밋 전에 `pnpm --filter @app/shared
lint typecheck test` 를 직접 돌려 본다.

다행히 **FE CI 는 fe 테스트를 돌리지 않는다**(`lint` · `typecheck` · `build` + 번들 표지
검사뿐). 상수 추가는 순수 가산이라 FE·컨트랙트가 깨질 경로는 사실상 없다 — 그래도 파이프라인
시간은 쓴다.

### 5-8. `seed.ts` 의 TRUNCATE 안내 문구가 불완전해진다

```sql
-- be/prisma/seed.ts:220
TRUNCATE TABLE
  users, betting_events, betting_options,
  raffle_events, raffle_prizes, raffle_entries, raffle_winners
RESTART IDENTITY CASCADE
```

**`CASCADE` 라 `user_consents` 도 자동으로 함께 비워진다** — 목록에 추가하지 않아도 시드는
안 깨진다. 다만 바로 위의 안내 `console.log`(209~213행)가 *"CASCADE 로 bets ·
point_transactions · mileage_grants 도 함께 지워집니다"* 라고 열거하고 있어서 **한 항목이
빠진 안내가 된다.** 그 줄에 `user_consents` 를 더한다 (문구 한 줄, §4-6).

⚠️ 시드가 만드는 사용자 6명(admin + user01~05)은 **동의 행이 없다.** §5-5 와 같은 상태다.

---

## 6. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | shared 상수 추가 | `pnpm --filter @app/shared build lint typecheck test` — **남의 파이프라인을 빨갛게 만들기 전에 여기서 잡는다** (§5-7). `index.ts` 에서 export 되는지 확인 |
| 2 | 스키마·마이그레이션 | `pnpm migrate` → `pnpm generate` 통과. 생성된 SQL 에 `user_consents` 테이블 · UNIQUE · `ON DELETE CASCADE` 가 보이는지 눈으로 확인 |
| 3 | 🔴 **CI 드리프트 검사 선행 재현** | `pnpm --filter be exec prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --exit-code` 가 **0** 이어야 한다. CI(`Jenkinsfile.be.ci:126`)가 같은 명령을 돌린다 — **마이그레이션 디렉터리를 커밋하지 않으면 여기서 빨간불** |
| 4 | DTO 검증 | 새 e2e ①② — 동의 누락 400, 구버전 400 (`VALIDATION_FAILED`) |
| 5 | 기록 원자성 | 새 e2e ③ — 가입 201 직후 `user_consents` 2행, `agreedAt` 이 NULL 이 아님 |
| 6 | Cascade | 새 e2e ⑤ — `prisma.user.delete` 후 동의 행 0 |
| 7 | 시드 | `pnpm seed` 가 통과하고 안내 문구에 `user_consents` 가 보인다 (§5-8) |
| 8 | 기존 테스트 무손상 | `pnpm test` 전체 통과 (특히 3개 가입 e2e). ⚠️ 루트 `pnpm test` 는 **contracts 테스트까지** 돈다 — 시간이 걸린다 |
| 9 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` 각 1회. ⚠️ 루트 `pnpm lint` 는 **fe 까지** 린트한다 |
| 10 | 모듈 경계 | `pnpm depcruise` — `packages/shared` 의존 방향이 기존 `teams.ts`(같은 파일에서 이미 import 중)와 같아 문제 없을 것으로 보지만 한 번 돌린다 |

> e2e 는 로컬 테스트 DB(5443)를 요구한다 — `pnpm infra:up` 이 선행이고, `db-sync.mts` 가
> 기동 훅에서 `migrate deploy` 로 새 마이그레이션을 자동 적용한다.

---

## 7. 하지 않을 것

- **`revokedAt` 칸을 만들지 않는다.** 철회 API 도 회원탈퇴 API 도 없어서 **쓰는 코드가
  하나도 없다** (§2-2). 나중에 필요해지면 nullable 컬럼 한 줄 ALTER 이고 백필도 없다.
  "행 단위 이력" 이라는 이 구조의 이점은 `revokedAt` 없이도 이미 확보된다.
- **만 14세 확인 · 마케팅 수신 동의를 넣지 않는다** (결정 ②).
- **약관 본문을 DB 에 넣지 않는다. `GET /terms` 를 만들지 않는다** (결정 ③).
- **동의 조회·수정·철회 엔드포인트를 만들지 않는다.** 이번 범위는 "가입 시 기록" 하나다.
- **`fe/` 를 건드리지 않는다.** 동의 화면·약관 본문은 FE 후속 티켓이다 (결정 ④).
- **기존 사용자를 백필하지 않고 재동의를 요구하지 않는다** (§5-5).
- **`duplicatedField()` 를 손보지 않는다** (§5-4).
- **e2e 가입 헬퍼를 공용화하지 않는다** (§5-3).
- **새 에러 코드를 만들지 않는다** (§4-3).

---

## 8. 열린 질문 — 사용자 결정이 필요하다

### Q1. `schema.prisma` 머리말의 테이블 수가 이미 실제와 다르다

```
be/prisma/schema.prisma:1   // ERD v4.3 — 15테이블 + 기구축 원장 2테이블
```

번호가 붙은 머리말은 `15. kbo_games` 까지인데 **`model ClaimRequest` 는 번호 없이**
들어가 있다(576행). 즉 지금 도메인 모델은 16개이고 머리말은 15라고 말한다.
`user_consents` 를 더하면 17이 된다.

CLAUDE.md §3 은 *"문서와 실제가 다르면 코드를 믿고 차이를 보고한다"* 이므로 **고치지 않고
보고**한다. 셋 중 무엇을 할지:

1. 이 티켓에서 머리말만 `17테이블` 로 고치고 `user_consents` 에 번호를 단다
   (`claim_requests` 번호 누락은 그대로 둔다)
2. 이 티켓은 손대지 않고 **별도 정리 티켓**을 판다 (최소 변경 원칙에 가장 충실)
3. `claim_requests` 번호까지 이 티켓에서 함께 정리한다 (범위 확장)

→ **권장: 2.** 단, `user_consents` 자체에는 `// 16.` 을 달아 둔다(번호 붙은 마지막이 15이므로).

### Q2. 배포 순서를 어떻게 할까 (§5-1) — **가장 중요한 결정**

**이번이 가입 계약을 조이는 첫 변경이다.** DTO 이력을 전부 훑은 결과:

| 커밋 | 티켓 | 방향 |
|---|---|---|
| `64cfd11a` | 169 | 최초 구현 — 필수 필드가 전부 여기서 생겼다 |
| `70f65d28` | 651 | `address` 필수 → **선택** (완화) |
| `25c60e10` | 619 | `supportedTeam` **선택** 추가 (완화) |

즉 **169 이후 지금까지 "기존 FE 가 보내던 요청이 400 이 되는" 변경은 한 번도 없었다.**
앞선 두 번이 무사했던 것은 둘 다 완화였기 때문이지 조율이 잘 돼서가 아니다 — 이번에는
그 경험이 도움이 되지 않는다.

| | 장점 | 비용 |
|---|---|---|
| **A. BE·FE 동시 배포** | 티켓 1개, 동의 없는 가입자가 안 생긴다 | FE 담당자와 머지 시점을 맞춰야 한다 |
| **B. 선택 → 필수 2단계** | 배포 순서에 안 묶인다 | 티켓 2개, 그 사이 가입자는 동의 기록이 없다 |

→ **권장: A.** B 는 "동의 없이 가입한 사람" 을 스스로 만들어 내는데, 그게 바로 이 티켓이
없애려는 상태다. 6인 팀이고 아직 운영 트래픽이 없으니 A 의 비용이 낮다.

### Q3. `packages/shared/src/consents.spec.ts` 를 둘까

> ✅ **구현하면서 결론이 바뀌었다 — 새 파일을 만들지 않았다.** 아래 원안 대신
> 기존 `statuses.spec.ts` 의 표를 넓혔다. 근거는 두 가지다.
>
> 1. **`teams.spec.ts` 가 "컬럼 폭 검사는 `statuses.spec.ts` 의 표가 한다. 표를 두 벌로
>    나누지 않는다" 고 못 박아 두었다.** 이미 `users.supportedTeam`(정의는 `teams.ts`)을
>    그 표에서 검사한다 — 상수가 어디 있든 표는 한 곳이라는 관례다.
> 2. **원안이 걱정한 "버전 키 누락" 은 타입이 막는다.** `consents.ts` 가
>    `as const satisfies Record<ConsentType, string>` 라 항목만 추가하고 버전을 빠뜨리면
>    **컴파일이 깨진다.** 원안의 *"타입만으로는 못 막는다"* 는 틀린 판단이었다.
>
> 그래서 `statuses.spec.ts` 에 실제로 더한 것은 타입이 못 보는 것들뿐이다 —
> 컬럼 폭 2줄(`user_consents.type` 30 · `version` 20), 중복 검사 1줄(`CONSENT_TYPES`),
> 그리고 버전 문자열이 `YYYY-MM-DD` 형식인지(타입은 `string` 까지만 보장한다).

<details>
<summary>원안 (채택하지 않음)</summary>

`teams.ts` 는 `teams.spec.ts` 가 있고 `settlement.ts` 는 없다. 상수만 든 파일의
테스트는 "상수를 두 번 적는 일" 이 되기 쉽다. 의미 있는 검사는 *"`CONSENT_VERSIONS`
의 키가 `CONSENT_TYPES` 를 모두 덮는가"* 정도다.

→ **권장: 그 한 가지만 검사하는 짧은 스펙을 둔다.** 항목을 추가할 때 버전만 빠뜨리는
실수를 타입만으로는 못 막는다. 비용도 0 에 가깝다 — `packages/shared` 의 jest 설정이
`rootDir: src` · `testRegex: .*\.spec\.ts$` 라 파일만 두면 잡히고, `run-ci.sh be` 가
이미 `pnpm --filter @app/shared test` 를 돌리고 있다.

</details>

### Q4. 기존 회원·시드 회원의 동의 공백을 그대로 둘까 (§5-5)

→ **권장: 그대로 둔다.** 프로토타입 단계이고 재동의 UI 도 없다. 다만 **결과 문서에
"남은 위험" 으로 명시**하고, 실서비스로 갈 경우 재동의 플로우가 선행되어야 함을 적는다.

### Q5. 에픽이 91 이 맞는지

`0.1 유저가 회원가입한다` 로 추정했다. 티켓 등록 전에 확인이 필요하다.

---

## 9. 티켓 등록 결과

[S15P21A503-722](https://ssafy.atlassian.net/browse/S15P21A503-722) 로 등록하고 `진행 중` 으로 옮겼다.

| 항목 | 값 | 확인 |
|---|---|---|
| **유형** | 작업 (하위 작업 아님) | ✅ |
| **제목** | `[BE] 회원가입 시 이용약관·개인정보 수집이용 동의 기록` | ✅ |
| **담당** | 이예준 | ✅ |
| **라벨** | `BE` | ✅ |
| **우선순위** | High | ✅ |
| **스토리 포인트** | 3 (`customfield_10031`) | ✅ |
| **상위 에픽** | 91 `[DEV] 0.1 유저가 회원가입한다.` | ✅ |
| **스프린트** | 4주차 스프린트 (`57316`, ~2026-09-18) | ✅ |
| **수정 버전** | 비움 | ⚠️ 아래 참고 |

> ⚠️ **`fixVersions` 를 비웠다.** `jira_convention` 은 개발 태스크에 지정하라고 하지만,
> 비교 대상인 619·651 등 최근 BE 태스크가 **전부 비어 있다.** CLAUDE.md §3 *"문서와 실제가
> 다르면 실제를 먼저 믿고 차이를 보고한다"* 에 따라 팀의 실제 운용을 따랐다.
> **릴리스 운용을 되살릴지는 지라 담당자가 판단할 사항이다.**

> ⚠️ **스프린트 종료 직전(2026-09-18 마감)에 SP 3 을 추가**했다. 번다운이 그만큼 위로
> 튄다 — 컨벤션이 경계하는 모양이지만, 작업을 오늘 끝내므로 스프린트 밖에 두는 것보다
> 실제를 반영한다고 판단했다.

**FE 동의 화면 티켓은 아직 만들지 않았다.** 그 티켓이 생기면 `blocks` 로 잇는다 (§8 Q2 의
동시 배포가 이 링크에 달려 있다).

---

## 10. develop 대조 기록 (2026-09-17, `0baced2a`)

계획서의 주장을 최신 develop 에 대고 하나씩 확인한 결과다. **틀린 주장은 고쳤고, 확인만
된 것은 아래에 남긴다** — 다음에 이 문서를 읽는 사람이 같은 확인을 반복하지 않도록.

### 그대로 유효했던 것

| 주장 | 확인 |
|---|---|
| 가입 API 를 태우는 e2e 11곳 (3개 파일) | 그대로. 665 머지로 `profile-update.e2e-spec.ts` 가 91줄 늘었지만 가입 호출은 1곳 그대로 |
| 인용한 줄번호 전부 | `schema.prisma:63,576` · `bootstrap.ts:49` · `README.md:17` · `ARCHITECTURE.md:180` · `auth-guard:69,84` · `my-profile:206` · `profile-update:153` · `seed.ts:226,259` 전부 일치 |
| `onDelete` 는 저장소에 1곳뿐 | 그대로 (`schema.prisma:216`) |
| `ValidationPipe` 의 `whitelist`·`forbidNonWhitelisted` | 그대로 (50·51행) |
| 모델 18개 · 번호 머리말은 15까지 · `ClaimRequest` 만 번호 없음 | 그대로 → **Q1 유효** |
| 마이그레이션 최신 = `20260916080000_add_claim_requests` | 새 마이그레이션 없음 |
| 새 에러 코드 불필요 | `VALIDATION_FAILED` 가 `ARCHITECTURE.md:138` 에 이미 있다 |
| `api_convention.md` 수정 불필요 | 가입 요청 필드를 열거하는 표가 없다 |
| `readme-routes.spec.ts` 영향 없음 | 그 스펙은 "문서→실재" 한 방향만 검사한다 (소스 주석으로 확인) |

### 대조에서 **새로 찾아 계획서에 반영한 것**

| # | 찾은 것 | 반영 위치 |
|---|---|---|
| 1 | CI 가 `prisma migrate diff --exit-code` 로 스키마 드리프트를 검사한다 | §6 검증 3 |
| 2 | `packages/shared` 변경이 **CI 3개**(be·fe·contracts)를 켠다 | §5-7 |
| 3 | `seed.ts` 의 TRUNCATE 는 `CASCADE` 라 안 깨지지만 안내 문구가 불완전해진다 | §5-8 · §4-6 |
| 4 | 169 이후 가입 계약을 **조인 적이 한 번도 없다** (651·619 둘 다 완화) | §8 Q2 |
| 5 | `user.deleteMany` 는 41개 파일·46곳 (계획서의 "20여 개" 가 과소) | §5-2 |
| 6 | 세션 시작 시점과 브랜치가 달라졌다 (665 머지 완료, 지금 `develop`) | 머리말 |

### 대조하고 **범위 밖으로 판단한 것**

- `be/test/fixtures/invariants.ts` · `db-constraints.integration-spec.ts` — 테이블을
  열거하지 않는다. 새 테이블을 등록할 곳이 없다.
- `jest-e2e.setup.ts` / `teardown.ts` — 락과 배너만 다룬다. 테이블 정리 목록이 없다.
- FE CI 는 fe 테스트를 돌리지 않는다(`lint`·`typecheck`·`build`뿐) — 상수 추가로 FE 가
  깨질 경로가 사실상 없다.
- `be/src/generated/prisma` 는 gitignore 대상 — 커밋할 것이 없다.
