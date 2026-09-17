# S15P21A503-722 · 회원가입 약관·개인정보 동의 기록

| | |
|---|---|
| **티켓** | [S15P21A503-722](https://ssafy.atlassian.net/browse/S15P21A503-722) · High · SP 3 · 에픽 [91](https://ssafy.atlassian.net/browse/S15P21A503-91) |
| **브랜치** | `feature/S15P21A503-722-signup-consent` (base `develop` `0baced2a`) |
| **계획서** | [`docs/plan/backend/S15P21A503-722-signup-consent.md`](../../plan/backend/S15P21A503-722-signup-consent.md) |
| **결과** | 가입 시 이용약관·개인정보 수집이용 동의를 **사용자와 같은 트랜잭션으로** `user_consents` 에 남긴다. 동의 없이는 400 이다 |

> 🔴 **이 변경은 가입 API 의 계약을 조인다.** 동의 칸 없이 오던 기존 요청이 전부 400 이
> 된다 — **FE 동의 화면과 배포 시점을 맞춰야 한다.** 자세한 것은 §5 에 있다.

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말들이다.

| 말 | 뜻 |
|---|---|
| **동의 항목** | 무엇에 동의하는가. 이 티켓에서는 `TERMS_OF_SERVICE`(이용약관) · `PRIVACY_COLLECTION`(개인정보 수집·이용) 둘 |
| **약관 버전** | 동의한 시점의 약관이 어느 판인가. 날짜 문자열이다 (`'2026-09-17'`) |
| **`@app/shared`** | FE·BE·컨트랙트가 함께 쓰는 상수 패키지 (`packages/shared`). 이 저장소는 코드값의 정본을 여기 둔다 |
| **DTO** | HTTP 요청의 모양을 클래스로 적은 것. 이 저장소는 **검증과 Swagger 문서를 여기서 함께 뽑는다** ([ADR-0004](../../adr/0004-request-validation.md)) |
| **중첩 create** | Prisma 에서 부모를 만들며 자식을 함께 만드는 것. **같은 트랜잭션**으로 들어간다 |

**왜 "동의했다" 불리언 한 칸으로 안 되는가.** 동의 기록에서 쓸모 있는 것은 *"동의했는가"*
가 아니라 **"누가 · 언제 · 어느 판의 글에 동의했는가"** 다. 셋 중 하나라도 없으면 나중에
되짚을 수 없고, 되짚을 수 없는 동의는 받지 않은 것과 크게 다르지 않다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
packages/shared/src/
  consents.ts          ← 새 파일. 동의 항목 코드 · 현재 약관 버전 (정본)
  index.ts             ← export 3줄 추가
  statuses.spec.ts     ← 컬럼 폭·중복·버전 형식 검사 추가 (새 스펙 파일을 만들지 않았다)

be/prisma/
  schema.prisma        ← model UserConsent 추가 + User 에 관계 1줄
  migrations/20260917030555_user_consents/migration.sql   ← 새 마이그레이션
  seed.ts              ← TRUNCATE 안내 문구 1줄

be/src/modules/auth/
  dto/sign-up.request.dto.ts   ← 필수 필드 2개
  auth.service.ts              ← 중첩 create
  auth.service.spec.ts         ← 단위 검사 3개 + 요청 빌더

be/test/
  signup-consent.e2e-spec.ts   ← 새 파일. 12개 검사
  auth-guard.e2e-spec.ts       ← 가입 바디 1곳
  my-profile.e2e-spec.ts       ← 가입 바디 8곳
  profile-update.e2e-spec.ts   ← 가입 바디 1곳

be/src/modules/README.md       ← sign-up 설명 1줄
```

### 1-1. 데이터가 어떻게 흐르는가

```text
FE                          BE (DTO)                      BE (service)            DB
──────────────────────────────────────────────────────────────────────────────────────
가입 폼                      SignUpRequestDto
 ├ 약관 동의 체크   ──▶  agreedTermsVersion   ──▶  @IsIn([현재 버전])  ─┐
 └ 개인정보 동의 체크 ──▶  agreedPrivacyVersion ──▶  @IsIn([현재 버전])  ─┤
                                                                      │
                            틀리거나 없으면 400 VALIDATION_FAILED ◀────┘
                                                                      │
                                                            user.create({
                                                              …사용자…              ─▶ users 1행
                                                              consents: { create: [2] } ─▶ user_consents 2행
                                                            })          └── 같은 트랜잭션 ──┘
```

**요점은 화살표가 갈라지지 않는다는 것이다.** 사용자와 동의가 한 번의 `user.create` 로
들어가므로 *"사용자는 생겼는데 동의 줄이 없다"* 는 중간 상태가 만들어지지 않는다.

### 1-2. 테이블

```text
users                          user_consents
─────────                      ─────────────────────────────────────
id  ◀───────────────────────── userId      (FK, ON DELETE CASCADE)
                               type        VARCHAR(30)  'TERMS_OF_SERVICE'
                               version     VARCHAR(20)  '2026-09-17'
                               agreedAt    TIMESTAMPTZ(3) DEFAULT now()

                               UNIQUE (userId, type, version)
```

**한 사람이 한 항목에 여러 줄을 가질 수 있다 — 단, 버전이 다를 때만.** 재동의는 덮어쓰기가
아니라 새 줄이고, 그래서 이력이 남는다.

---

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `packages/shared/src/consents.ts` — 정본

```ts
export const CONSENT_TYPES = [
  'TERMS_OF_SERVICE',
  'PRIVACY_COLLECTION',
] as const;

export type ConsentType = (typeof CONSENT_TYPES)[number];

export const CONSENT_VERSIONS = {
  TERMS_OF_SERVICE: '2026-09-17',
  PRIVACY_COLLECTION: '2026-09-17',
} as const satisfies Record<ConsentType, string>;
```

**`satisfies Record<ConsentType, string>` 가 이 파일에서 제일 중요한 부분이다.**
동의 항목을 하나 추가하고 버전을 빠뜨리면 **컴파일이 깨진다.** 런타임 검사로 잡을 일이
아니라 타입으로 막을 일이었다 — 계획서는 이걸 테스트로 잡으려 했는데 그 판단이 틀렸다(§4).

**본문은 여기 없다.** 약관 글은 FE 정적 파일이고 이 파일은 "지금 유효한 판이 무엇인가"만
안다. `GET /terms` 같은 런타임 API 를 만들지 않은 것은 618(구단 목록 API) 때 *"FE 가
빌드 타임에 가져다 쓴다"* 로 정한 것과 같은 결론이다.

### 2-2. `be/prisma/schema.prisma` — `model UserConsent`

관례에서 의도적으로 벗어난 곳이 둘이라 주석으로 근거를 남겼다.

**① `createdAt`/`updatedAt` 을 두지 않았다.** 다른 모델은 전부 갖고 있지만 이 행은
만들어진 뒤 갱신되지 않고, `agreedAt` 이 곧 생성 시각이면서 법적 의미를 가진 이름이다.
세 개를 두면 같은 시각이 두 번 적힌다.

**② `onDelete: Cascade` 를 걸었다.** 이 저장소 전체에서 `onDelete` 는 지금까지 한 곳
(`AiContent.game` 의 `Restrict`)뿐이었다. 관례를 깬 이유:

> Prisma 의 필수 관계 기본값은 `Restrict` 다. 그런데 e2e **41개 파일**이
> `prisma.user.deleteMany` 로 사용자를 직접 지운다. 기본값이면 **가입 API 를 태운
> 스펙이 FK 위반으로 깨진다.** 지금 해당하는 것은 3개뿐이지만, 앞으로 가입 API 를 쓰는
> 스펙이 생길 때마다 같은 함정을 다시 만난다 — 그래서 테스트가 아니라 스키마에서 막았다.

생성된 SQL:

```sql
CREATE TABLE "user_consents" (
    "id" BIGSERIAL NOT NULL,
    "userId" BIGINT NOT NULL,
    "type" VARCHAR(30) NOT NULL,
    "version" VARCHAR(20) NOT NULL,
    "agreedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_consents_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_consents_userId_type_version_key"
    ON "user_consents"("userId", "type", "version");
ALTER TABLE "user_consents" ADD CONSTRAINT "user_consents_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

`@@index([userId])` 를 따로 두지 않았다 — UNIQUE 의 선두가 `userId` 라 "내 동의 목록"
조회가 그 인덱스로 덮인다.

### 2-3. `sign-up.request.dto.ts` — 왜 불리언이 아닌가

```ts
  @IsIn([CONSENT_VERSIONS.TERMS_OF_SERVICE], { … })
  agreedTermsVersion!: string;

  @IsIn([CONSENT_VERSIONS.PRIVACY_COLLECTION], { … })
  agreedPrivacyVersion!: string;
```

**불리언으로 받으면 서버가 현재 버전을 찍게 된다.** 그러면 *"FE 가 구버전 약관을 띄운 채
동의를 받았다"* 가 **신버전 동의로 기록된다** — 배포가 어긋난 순간부터 조용히 틀린 기록이
쌓이고, 나중에 봐도 틀렸다는 것을 알 수 없다. 버전을 받으면 그 경우가 그 자리에서 400 이다.

**배열(`consents: [{type, version}]`)로 받지 않았다.** 필수 항목이 2개로 고정인데
`@ValidateNested` + 누락 항목 검사를 서비스에 따로 두는 것은 과하다. 항목이 늘면 필드가
는다 — 그게 정직하다.

**새 에러 코드를 만들지 않았다.** 동의 누락·구버전은 다른 필수 필드와 똑같이
`VALIDATION_FAILED`(400)로 나간다.

### 2-4. `auth.service.ts` — 중첩 create

```ts
const user = await this.prisma.user.create({
  data: {
    …사용자 칸들…
    consents: {
      create: [
        { type: 'TERMS_OF_SERVICE',   version: request.agreedTermsVersion },
        { type: 'PRIVACY_COLLECTION', version: request.agreedPrivacyVersion },
      ],
    },
  },
  select: { … },
});
```

**`$transaction` 을 따로 열지 않았다.** 중첩 create 는 이미 같은 트랜잭션이고, 따로 열면
P2002(중복) 처리 경로가 둘로 갈린다.

**`agreedAt` 을 채우지 않는다.** `@default(now())` 로 DB 시계가 찍는다 — 애플리케이션이
채우면 서버 시각 오차가 법적 의미를 가진 기록에 섞인다.

**`duplicatedField()` 는 건드리지 않았다.** 가입 중에는 `userId` 가 새로 생기므로
`user_consents` 의 UNIQUE 충돌이 구조적으로 불가능하다.

### 2-5. 테스트 — 400 검사가 공허해지지 않게

기존 e2e 의 가입 바디 10곳에 동의 칸을 더했다. 그중 **400 을 기대하던 검사들이 더 중요했다.**

> `auth-guard.e2e-spec.ts` 의 적대적 논스 검사(S15P21A503-481 회귀)는 *"조작된 논스에
> 500 이 아니라 400"* 을 지킨다. 동의 칸을 안 넣으면 **ValidationPipe 가 먼저 400 을 내고
> 논스는 파싱조차 되지 않는다.** 기대값 400 은 그대로 통과하는데 **회귀 검사는 아무것도
> 검증하지 못한다.** 실패가 아니라 침묵으로 새는 종류다 — `my-profile` 의 400 검사 4곳도
> 같은 이유로 동의 칸을 넣었다.

새 스펙 `signup-consent.e2e-spec.ts` 는 이 교훈을 그대로 적용해 **동의 칸만 틀리게** 하고
나머지는 전부 올바르게 보내며, `error.details` 의 **필드 이름까지** 확인한다.

| | 검사 |
|---|---|
| **A** | 동의 누락(둘 다 · 약관만 · 개인정보만) → 400, 그리고 **계정이 안 생겼다** |
| **B** | 구버전 · `'v1'` · 빈 문자열 → 400 |
| **C** | 가입 성공 시 동의 2행, `agreedAt` 이 가입 시점에 찍힘 |
| **D** | 같은 항목·같은 버전 중복 INSERT → P2002. 버전이 다르면 새 줄로 쌓임 |
| **E** | `user.delete` 가 동의 행을 데려감 (Cascade) |

---

## 3. 검증 결과

전부 **Node 22.23.2** 로 실행했다 (§5-3 참고).

| 검사 | 명령 | 결과 |
|---|---|---|
| shared | `pnpm --filter @app/shared test` | ✅ 7 스위트 · **90** |
| 스키마 | `pnpm migrate` → `pnpm generate` | ✅ `20260917030555_user_consents` 생성·적용 |
| **CI 드리프트** | `prisma migrate diff --from-migrations … --exit-code` | ✅ `No difference detected.` **exit 0** |
| 시드 | `pnpm seed` | ✅ 안내 문구에 `user_consents` 포함 |
| contracts | (`pnpm test` 체인) | ✅ **218** passing |
| be 단위 | (`pnpm test` 체인) | ✅ 69 스위트 · **1440** |
| be e2e | `pnpm --filter be test:e2e` | ✅ 47 스위트 · **938** (5 스위트 스킵 — 아래) |
| 새 e2e | `jest … signup-consent` | ✅ **12** |
| 린트 | `pnpm lint` | ✅ exit 0 |
| 타입체크 | `pnpm typecheck` | ✅ exit 0 |
| 모듈 경계 | `pnpm depcruise` | ✅ 위반 0 (358 모듈 · 1522 의존) |

**CI 드리프트 검사를 로컬에서 먼저 재현했다.** `Jenkinsfile.be.ci:126` 이 같은 명령을
돌리므로, 마이그레이션 디렉터리를 커밋하지 않으면 CI 가 빨간불이 된다.

### 3-1. 도중에 잡은 것

| 무엇 | 어떻게 드러났나 |
|---|---|
| 새 e2e 가 한 지갑으로 성공 가입 3건을 시도 | 작성 중 발견 — `walletAddress` 가 UNIQUE 라 2번째부터 409 였을 것 |
| `expect.any(Date)` 가 `any` 로 샘 | `pnpm lint` — `no-unsafe-assignment` |
| `Wallet.createRandom()` 은 `HDNodeWallet` 이라 `Wallet` 에 대입 안 됨 | `pnpm typecheck` — TS2345 |
| `CONSENT_TYPES` 한 줄 배열 포맷 | `pnpm lint` — prettier |

---

## 4. 계획서에서 바뀐 것

계획서 §8 Q3 은 `packages/shared/src/consents.spec.ts` 를 새로 만들자고 했는데
**만들지 않았다.** 두 가지를 구현 중에 알게 됐다.

1. **`teams.spec.ts` 가 "컬럼 폭 검사는 `statuses.spec.ts` 의 표가 한다. 표를 두 벌로
   나누지 않는다" 고 못 박아 두었다.** 이미 `users.supportedTeam`(정의는 `teams.ts`)을
   그 중앙 표에서 검사한다 — 상수가 어디 있든 표는 한 곳이라는 관례다.
2. **계획서가 걱정한 "버전 키 누락" 은 타입이 막는다** (§2-1 의 `satisfies`).
   *"타입만으로는 못 막는다"* 는 계획서의 판단이 틀렸다.

그래서 `statuses.spec.ts` 에 타입이 못 보는 것만 더했다 — 컬럼 폭 2줄 · 중복 1줄 ·
버전 문자열 형식 1개. 계획서 Q3 에도 이 결론을 적어 두었다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 🔴 FE 동의 화면이 없다 — 지금 머지하면 가입이 멈춘다

**이것이 가장 중요한 미완이다.** 가입 계약을 조이는 첫 변경이라(169 이후 651·619 는 둘 다
완화였다) 양방향으로 막힌다:

| 순서 | 결과 |
|---|---|
| BE 먼저 배포 | 기존 FE 가 동의 칸을 안 보냄 → 필수 누락 **400** |
| FE 먼저 배포 | 기존 BE DTO 에 없는 필드 → `forbidNonWhitelisted` **400** |

**계획서 §8 Q2 에서 "A. BE·FE 동시 배포" 를 택했다.** 그러므로:

- FE 동의 화면 티켓을 만들어 이 티켓과 `blocks` 로 이어야 한다 — **아직 만들지 않았다**
- 두 MR 의 머지 시점을 맞춰야 한다
- FE 가 약관 본문(마크다운)을 들고, 그 글을 고치면 `CONSENT_VERSIONS` 를 **같은 MR 에서**
  올려야 한다

### 5-2. 기존 회원·시드 회원은 동의 기록이 없다

백필하지 않았고 재동의를 요구하는 경로도 만들지 않았다(계획서 Q4 의 결정). **"동의 기록이
없는 회원" 이 영구히 섞여 산다.** 프로토타입 단계라 받아들인 것이고, 실서비스로 간다면
**재동의 플로우가 선행되어야 한다.**

### 5-3. ⚠️ 이 개발 머신의 Node 버전이 규약과 다르다

```text
.nvmrc / engines : >=22 <23
셸의 node        : v26.4.0     ← fnm 이 PATH 에 반영되지 않았다
fnm 에 설치됨     : v22.23.2 (default)
```

Node 26 에서는 **중첩 `pnpm` 호출이 `ERR_PNPM_UNSUPPORTED_ENGINE` 로 죽어**
`pnpm test` · `pnpm lint` 같은 루트 스크립트가 아예 못 돈다. 그래서 §3 의 검증은 전부
`fnm exec --using=22` 로 돌렸다.

**이 티켓의 변경과 무관한 환경 문제**지만, 셸 프로필에 `fnm env` 를 걸지 않으면 다음 사람이
같은 곳에서 막힌다. 별도로 정리할 사항이다.

### 5-4. 약관 본문과 버전 상수가 갈라질 수 있다

버전 상수는 `packages/shared` 에, 본문은 FE 정적 파일에 있다. **본문만 고치고 상수를 안
올리면 DB 기록이 조용히 거짓이 된다.** 막아 주는 장치가 없고, 상수 주석과 이 문서에
적어 두는 것이 전부다.

### 5-5. 실행하지 못한 검증

- **체인 e2e 5 스위트가 스킵됐다** (`CHAIN_E2E_*` 미설정). 기존부터 그랬고 이 티켓은
  체인을 건드리지 않는다.
- **FE·컨트랙트 CI 를 로컬에서 돌리지 않았다.** `packages/shared` 를 건드리면
  `has-changes.sh` 의 세 패턴에 모두 걸려 **CI 3개(be·fe·contracts)가 켜진다.**
  contracts 는 `pnpm test` 안에서 218개가 통과했고, FE 는 `pnpm lint`(fe 포함)·
  `pnpm typecheck`(`-r`)가 통과했다. 다만 `pnpm fe:build` 와 번들 표지 검사는 돌리지
  않았다 — 상수 추가가 순수 가산이라 깨질 경로는 없다고 판단했다.

### 5-6. 보고만 하고 고치지 않은 것

`be/prisma/schema.prisma:1` 머리말이 `ERD v4.3 — 15테이블` 인데 **이미 실제와 다르다.**
번호 붙은 머리말은 `15. kbo_games` 까지인데 `model ClaimRequest` 가 번호 없이 들어가
있어서, 이 티켓 이전에도 도메인 모델은 16개였다. `user_consents` 를 더해 17개다.

CLAUDE.md §3 *"문서와 실제가 다르면 실제를 먼저 믿고 차이를 보고한다"* 에 따라 **고치지
않았다.** `user_consents` 에는 다음 번호인 `// 16.` 만 달아 두었다. 머리말 정리와
`claim_requests` 번호 누락은 **별도 티켓**으로 다루는 것을 권한다 (계획서 §8 Q1).
