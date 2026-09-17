# S15P21A503-619 결과 · 회원가입 요청에 응원 구단 선택 필드 추가

| | |
|---|---|
| **티켓** | [S15P21A503-619](https://ssafy.atlassian.net/browse/S15P21A503-619) |
| **브랜치** | `feature/S15P21A503-619-signup-supported-team` |
| **계획서** | [`docs/plan/backend/S15P21A503-619-signup-supported-team.md`](../../plan/backend/S15P21A503-619-signup-supported-team.md) |
| **한 줄 결과** | 쓰는 길을 열었다. **DB 가 검사하지 않는 값이라 `@IsIn` 하나가 유일한 방어선**이고, 그래서 거절 경로를 성공 경로만큼 촘촘히 잠갔다 |

---

## §0 이 문서에 계속 나오는 것

- **구단 코드** — `'LG'`·`'한화'` 같은 **한글 축약명**. 정식명(`'LG 트윈스'`)이 아니다.
- **미선택** — `users.supportedTeam` 이 `NULL`.
- **입구 검증** — DTO 의 `class-validator` 데코레이터. 전역 `ValidationPipe` 가 실행한다.

---

## §1 구조 — 617·620·619 가 한 줄로 이어졌다

```
617  컬럼 + KBO_TEAMS 상수        (저장할 자리)
620  GET/PATCH 응답에 싣기        (읽는 길)
619  POST /auth/sign-up 에서 받기  (쓰는 길)   ← 이 티켓
665  PATCH 로 바꾸기              (고치는 길)  ← 남음
```

| 파일 | 변경 |
|---|---|
| `dto/sign-up.request.dto.ts` | `supportedTeam?: string` + `@IsOptional()` `@IsIn(KBO_TEAM_CODES)` |
| `auth.service.ts` | `user.create` 의 `data` 에 한 줄 |
| `auth.service.spec.ts` | 저장 경로 검사 2건 |
| `my-profile.e2e-spec.ts` | 계정 **D**(구단 선택) · **E**(명시적 null) + 검사 4건 |

**마이그레이션 0건.** 컬럼은 617 이 만들었다.

---

## §2 🔴 `@IsIn` 이 유일한 방어선이다

`schema.prisma` 의 `supportedTeam` 주석이 이 티켓 번호를 **직접 지목**하고 있었다.

> teams 테이블을 만들지 않기로 해서 FK 가 없고, VarChar 라 CHECK 도 없다 — 즉
> **DB 는 아무 문자열이나 받는다.** 막는 곳은 입구(DTO)뿐이다
> (S15P21A503-619 의 가입 요청 검증).

그래서 `'엘지'` 가 저장되면 **화면이 코드를 못 찾아 아무것도 못 그리는데 오류는 나지
않는다.** 조용히 비어 보이고, 원인은 DB 를 뒤져야 나온다. 되돌리는 것도 수동이다.

이 성질 때문에 거절 검사를 **400 만 보지 않았다.**

```ts
expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
await expect(
  prisma.user.findUnique({ where: { loginId: 'e2e-me-badteam' } }),
).resolves.toBeNull();          // ← 계정이 생기지 않았는지까지
```

### 타입을 `KboTeamCode` 로 좁히지 않았다 — 620 과 이유가 다르다

620(응답)은 *"DB 가 아무 문자열이나 낼 수 있어서"* 넓혔다. 요청은 `@IsIn` 이 실제로 값을
좁히므로 `KboTeamCode` 가 거짓말은 아니다. **그런데도 `string` 으로 뒀다** —
`class-validator` 의 런타임 검증과 TS 타입은 서로를 보증하지 않아서, 타입만 좁히면
*"데코레이터를 지워도 타입이 막아 주겠지"* 라는 착각이 생긴다. 막는 것은 `@IsIn` 하나다.

### 목록을 상수로 묶었다

```ts
const KBO_TEAM_CODES = KBO_TEAMS.map((team) => team.code);
```

`@IsIn` 과 Swagger `enum` 이 **같은 목록**을 보게 하려는 것이다. 둘이 갈라지면 문서가
허용한다고 말하는 값이 400 이 되거나 그 반대가 된다.

---

## §3 저장은 651 이 만들어 둔 모양을 그대로 썼다

```ts
// auth.service.ts
supportedTeam: request.supportedTeam,   // undefined 면 Prisma 가 칸을 생략 → NULL
```

서비스에 분기가 없다. 651 이 `address` 를 선택으로 내리며 이 모양을 세워 뒀다.

단위 검사는 **`null` 이 아니라 `undefined` 인지**까지 본다.

```ts
expect(savedData(create).supportedTeam).toBeUndefined();
```

Prisma 는 `undefined` 인 칸을 INSERT 에서 **생략**하고 `null` 은 명시적으로 쓴다. 지금은
결과가 같지만 컬럼에 기본값이 생기면 갈라진다 — 요점은 **서비스가 값을 지어내지 않는
것**이다.

---

## §4 `null` 을 통과시킨 결정 (계획서 §6)

`@IsOptional()` 은 `undefined` 와 `null` 을 **둘 다** 통과시킨다. 그대로 두기로 했다.

| | 가입(619) | 수정(665) |
|---|---|---|
| 키 생략 | 미선택 | **건드리지 않음** |
| `null` | 미선택 | 🔴 **지운다** |
| 결과가 갈리나 | ❌ 같다 | ✅ 다르다 |

가입 시점에는 지울 값이 없어서 둘이 같은 뜻이다. 금지해 봐야 클라이언트에 직렬화 부담만
준다. **665 는 반대로 이 둘을 반드시 갈라야 하고**, 그 티켓 본문이 함정을 이미 적어 뒀다.

⚠️ **빈 문자열은 400 이다.** 목록에 없어서 `@IsIn` 에 걸린다 — `address` 와 같은 규칙이고,
`null` 과 같지 않다는 것을 검사로 고정했다.

---

## §5 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 **완료 기준** | D 가입(201) → `GET` → `supportedTeam === 'LG'` | ✅ |
| ② **안 넣은 가입이 그대로** | A·C 기존 검사 + 조회가 `null` | ✅ 회귀 |
| ③ 🔴 **없는 코드는 400** | `'엘지'` → 400 · **계정 미생성** | ✅ |
| ④ **빈 문자열은 400** | `''` → 400 · **계정 미생성** | ✅ |
| ⑤ **명시적 `null` 은 201** | E 가입 → DB 가 `NULL` | ✅ |
| ⑥ 저장 경로 (단위) | 값은 그대로 · 없으면 `undefined` | ✅ |
| ⑦ 🔴 **변이 2종** | 아래 | ✅ **둘 다 물었다** |
| ⑧ 회귀 (단위) | `pnpm --filter be test` | ✅ **69 suites / 1,427 passed** |
| ⑨ 회귀 (e2e) | `pnpm --filter be test:e2e` | ✅ **46 suites / 910 passed** — 실패 0 |
| ⑩ 경계 | `pnpm depcruise` | ✅ 위반 0 (356 modules) |
| ⑪ 린트·타입체크 | MR 직전 1회 · BE·FE | ✅ 0건 |

### ⑦ 변이

| 변이 | 무엇이 깨졌나 |
|---|---|
| `@IsIn` 제거 | ③④ — **잘못된 코드와 빈 문자열이 통과한다** |
| 서비스의 `supportedTeam` 한 줄 제거 | ① (e2e) + ⑥ (단위) |

### 스로틀 예산을 미리 셌다

`POST /auth/sign-up` 과 `POST /auth/log-in` 은 **각각** 60초 10회다(`@Throttle` 은 핸들러별,
`wallet-nonce` 는 대상이 아니다). 이 티켓이 가입 4회(D·E·거절 2)와 로그인 1회(D)를 더해
**가입 6 · 로그인 5** 가 됐다. 한도 안이다.

🔴 **620 에서 `issueToken` 을 계정별 1회로 메모이즈해 두지 않았다면 로그인이 이미 9회라
여기서 다시 429 로 무너졌을 것이다.** 그때 고친 것이 지금 값을 냈다.

---

## §6 아직 안 한 것 / 남은 위험

- **FE 가입 화면에 구단 선택이 없다.** 별도 FE 티켓이고, BE 가 **선택 입력**으로 받으므로
  FE 가 아직 안 보내도 깨지지 않는다 — 안전한 방향이다.
- **`SignUpResponseDto` 는 그대로다.** `AuthUserDto`(userId·nickname·walletAddress·role)는
  **로그인 응답과 FE `parseAuthUser` 가 함께 쓰는 공용 모양**이라 건드리지 않았다. 완료
  기준이 *"내 정보 조회에 나타난다"* 라 620 이 연 경로로 확인했다.
- ⚠️ **기존 회원은 전부 `NULL` 이다.** 백필하지 않는다(`schema.prisma` 주석의 결정).
  가입 이후에 고르는 경로는 **665** 가 연다.
- ⚠️ **`@IsIn` 이 지워지면 조용히 뚫린다.** DB 가 막아 주지 않아 단위 테스트로는 잡히지
  않고, ③④ e2e 두 건이 유일한 감시다. 이 두 검사를 지우면 안 된다.
- **DB 에 CHECK 제약을 넣지 않았다.** 팀이 2026-09-15 회의에서 teams 테이블을 두지 않기로
  했고, 제약 추가는 그 결정을 뒤집는 별도 논의다 — 보고만 한다.
