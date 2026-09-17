# S15P21A503-620 결과 · 내 정보 조회 응답에 응원 구단 포함

| | |
|---|---|
| **티켓** | [S15P21A503-620](https://ssafy.atlassian.net/browse/S15P21A503-620) |
| **브랜치** | `feature/S15P21A503-620-my-profile-supported-team` |
| **계획서** | [`docs/plan/backend/S15P21A503-620-my-profile-supported-team.md`](../../plan/backend/S15P21A503-620-my-profile-supported-team.md) |
| **한 줄 결과** | 응답에 칸 하나를 더했다. **계획에 없던 수리가 하나 붙었다** — 이 스펙은 검사를 더할 수 없는 상태였다(§5) |

---

## §0 이 문서에 계속 나오는 것

- **`supportedTeam`** — 응원 구단 **코드**(`'LG'`·`'한화'`). 이름(`'LG 트윈스'`)이 아니다.
- **미선택** — 컬럼이 `NULL`. 기본값을 두지 않아 이 칸이 생기기 전 가입자는 전부 NULL 이다.
- **파생이 아니다** — 수령 상태(693)와 달리 이 값은 **DB 에 그대로 있는 것을 꺼내 오는 것**뿐이다.

---

## §1 구조

```
users.supportedTeam  ──select──▶  ProfileRow  ──map──▶  MyProfileResponseDto
     (617 이 만듦)                                         │
                                                          ├─ GET   /users/{userId}
                                                          └─ PATCH /users/{userId}   ← 같은 DTO
```

| 파일 | 변경 |
|---|---|
| `dto/my-profile.response.dto.ts` | `supportedTeam!: string \| null` 한 칸 (+Swagger `enum`·`nullable`) |
| `users.service.ts` | `PROFILE_SELECT` · `ProfileRow` · `toProfileResponse` 에 한 줄씩 |
| `users.service.spec.ts` | 목·단언·검사 이름 갱신 |
| `my-profile.e2e-spec.ts` | 픽스처 + 검사 2건 · **`issueToken` 메모이즈**(§5) |
| `profile-update.e2e-spec.ts` | 응답 키 목록 9 → 10 |

**마이그레이션 0건.** 컬럼은 617 이 이미 만들었다.

---

## §2 왜 타입을 좁히지 않았나

`@app/shared` 에 `KboTeamCode` 가 있는데도 DTO 는 `string | null` 이다.

```ts
enum: KBO_TEAMS.map((team) => team.code),   // 유효값은 Swagger 로 알린다
nullable: true,
supportedTeam!: string | null;              // 타입은 넓게
```

`schema.prisma` 의 `supportedTeam` 주석이 이유를 이미 적어 뒀다 — **DB 에 FK 도 CHECK 도
없어서 "아무 문자열이나" 들어갈 수 있다.** `KboTeamCode` 로 좁히면 타입이 **DB 가 실제로
낼 수 있는 값을 거짓으로 말한다.** 같은 파일의 `role` 이 정확히 같은 선택을 이미 하고
있다(`role!: string` + `enum: USER_ROLES`).

**이름을 싣지 않은 이유**는 티켓이 적은 그대로다 — `@app/shared` 가 정본인데 서버가
되풀이하면 같은 값의 사본이 런타임에 둘이 된다.

---

## §3 PATCH 응답도 함께 바뀌었다

`updateMyProfile` 도 `toProfileResponse` 를 거쳐 **같은 DTO** 를 낸다. 그래서
`PATCH /users/{userId}` 응답에도 `supportedTeam` 이 실린다.

범위가 샌 것이 아니라 **한 DTO 를 고친 필연적 결과**다. 그 사실을 `profile-update.e2e-spec.ts`
의 키 목록 검사(9 → 10)가 잠근다. 665 가 *바꾸는* 기능을 얹을 때 응답이 이미 값을 되돌려
주는 상태가 된다.

---

## §4 🔴 계획서의 판단 하나를 실제로 확인했다 — "아홉 필드" 검사

`my-profile.e2e-spec.ts` 의 *"프론트가 요구하는 아홉 필드가 모두 문자열로 온다"* 검사에
`supportedTeam` 을 **넣지 않았다.** 그 검사는 목록을 돌며 전부 `typeof === 'string'` 을
단언하는데, 이 칸은 `null` 일 수 있는 열 번째 칸이라 계정 A 에서 바로 깨진다.

그 검사가 잠그는 것은 *"BigInt·숫자가 섞여 나오지 않는다"* 이지 *"필드가 아홉 개다"* 가
아니다. 그래서 성격이 다른 이 칸은 **별도 검사 둘**로 세웠다.

⚠️ 대신 `profile-update.e2e-spec.ts` 쪽은 **키 개수를 엄격히 단언**하고 있어
(`Object.keys(...).sort().toEqual([...])`) 반드시 갱신해야 했다. 같은 응답을 보는 검사
둘이 **서로 다른 방식**으로 서 있다는 뜻이고, 하나는 필드를 더해도 안 깨지고 하나는 깨진다.

---

## §5 🔴 계획에 없던 수리 — 이 스펙은 검사를 더할 수 없는 상태였다

검사 2건을 더하자 **내가 더하지 않은 맨 마지막 검사**가 깨졌다.

```
● 내 정보 조회 (e2e) › 토큰 주인의 정보만 나온다 — 다른 계정을 지정할 방법이 없다
  expected 200 "OK", got 429 "Too Many Requests"
```

`POST /auth/log-in` 에 `@Throttle(AUTH_THROTTLE)` 이 걸려 있고 테스트 환경 한도가
**60초에 10회**다(`be/.env.test` 의 `THROTTLE_AUTH_LIMIT=10`). 이 스펙은 **검사마다 새로
로그인**해서 이미 9회를 쓰고 있었다 — 한도까지 **한 칸** 남은 상태였다.

🔴 **증상이 원인을 가리키지 않는다.** 깨진 것은 내가 더한 검사가 아니라 순서상 마지막
검사였고, 그 검사는 구단과 아무 관계가 없다. 이런 실패는 엉뚱한 곳을 파게 만든다.

**고친 방식** — `issueToken` 을 계정별로 한 번만 로그인하게 했다.

```ts
const cached = tokens.get(loginId);
if (cached !== undefined) return cached;
```

⚠️ **로그아웃은 `tokenVersion` 을 올려 그 계정의 토큰을 전부 죽인다.** 그래서 캐시를
무조건 믿으면 안 된다. 로그아웃하는 검사가 직접 비운다.

```ts
forgetToken(B.loginId);
```

이 스펙에서 로그아웃하는 계정은 **B 뿐**이고 A·C 는 로그아웃하지 않는다. 결과적으로
로그인이 **9회 → 4회**로 줄어 619·665 가 검사를 더할 여유가 생겼다.

### 왜 한도를 올리지 않았나

`.env.test` 의 `THROTTLE_AUTH_LIMIT` 을 키우면 당장 통과하지만, **레이트리밋이 실제로
동작하는지 확인하지 않는 테스트 환경**이 된다. 문제는 한도가 낮은 것이 아니라 스펙이
검사 수와 로그인 수를 1:1 로 묶어 둔 것이었다.

---

## §6 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 **미선택이 `null`** | 계정 A(가입 API) 조회 | ✅ `null` · 키는 존재 (`toHaveProperty`) |
| ② 🔴 **선택이 코드로** | 계정 B(픽스처 `'LG'`) 조회 | ✅ `'LG'` |
| ③ **이름이 안 실린다** | 응답 전문에 `'트윈스'` 없음 | ✅ |
| ④ 🔴 **변이** | `PROFILE_SELECT` 에서 제거 | ✅ **①②가 둘 다 깨졌다** |
| ⑤ Swagger | 문서를 실제로 만들어 확인 | ✅ `enum` 10개 · `nullable: true` · `required` 포함 |
| ⑥ PATCH 응답 | `profile-update.e2e-spec.ts` 키 10개 | ✅ |
| ⑦ 회귀 (단위) | `pnpm --filter be test` | ✅ **69 suites / 1,423 passed** |
| ⑧ 회귀 (e2e) | `pnpm --filter be test:e2e` | ✅ **46 suites / 905 passed** — 실패 0 |
| ⑨ 경계 | `pnpm depcruise` | ✅ 위반 0 (356 modules) |
| ⑩ 린트·타입체크 | MR 직전 1회 · BE·FE 전체 | ✅ 0건 |

### ⑤는 추측하지 않고 문서를 만들어 봤다

이 저장소에 Swagger 스냅샷 테스트가 없어서 `@ApiProperty` 가 실제로 어떻게 나가는지
확인할 방법이 없었다. `SwaggerModule.createDocument` 로 문서를 만들어 해당 스키마만
찍어 보고 **일회성 스크립트는 지웠다.**

```json
{ "type": "string", "enum": ["한화", "롯데", …, "키움"], "nullable": true, "example": "LG" }
```

`required` 에 포함된다 — **미선택이어도 키는 항상 있다**는 뜻이고 의도한 대로다. 키가
빠지면 프론트가 *"미선택"* 과 *"구버전 응답"* 을 구별할 수 없다.

---

## §7 아직 안 한 것 / 남은 위험

- **값을 넣는 입구가 아직 없다.** 가입(619)·수정(665)이 오기 전까지 이 칸은 모든 사용자에게
  `null` 이다. 그래서 "선택" 케이스는 **e2e 픽스처에서 `prisma.user.create` 로 심어** 봤다 —
  API 왕복으로 확인한 것이 아니다. 619·665 가 각자 자기 입구를 검사한다.
- **FE 는 건드리지 않았다.** `parseMyProfile`(`fe/.../authApi.ts:54`)은 아는 키만 골라 새
  객체를 만들어서 **모르는 키가 늘어도 깨지지 않는다.** 마이페이지에 구단을 그리는 일은
  별도 FE 티켓이고, 지금은 그릴 값이 아무에게도 없다.
- ⚠️ **같은 응답을 보는 검사 둘이 방식이 다르다.** `my-profile` 쪽은 필드 목록을 돌며 타입만
  보고, `profile-update` 쪽은 키 집합을 엄격히 맞춘다. **필드를 더할 때 후자만 깨지므로**
  전자가 최신인지는 아무도 강제하지 않는다. 지금 고칠 일은 아니고 보고만 한다.
- ⚠️ **`THROTTLE_AUTH_LIMIT=10` 은 여전히 낮다.** §5 로 이 스펙은 여유가 생겼지만, 다른
  e2e 스펙도 검사마다 로그인하면 같은 함정을 밟는다. 공용 장치로 올릴지는 실제로 두
  번째 스펙이 걸릴 때 판단하는 것이 맞다고 본다.
