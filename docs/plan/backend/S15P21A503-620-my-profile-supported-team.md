# S15P21A503-620 계획 · 내 정보 조회 응답에 응원 구단 포함

| | |
|---|---|
| **티켓** | [S15P21A503-620](https://ssafy.atlassian.net/browse/S15P21A503-620) |
| **제목** | [BE] 내 정보 조회 응답에 응원 구단 포함 |
| **브랜치** | `feature/S15P21A503-620-my-profile-supported-team` (base `develop` = `fbb979ec`) |
| **담당 · SP · 우선순위** | 이예준 · 1 · Medium |
| **상위 에픽** | [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) [DEV] 3.1 사용자는 자신의 정보를 확인할 수 있다. |
| **완료 기준** | 선택 · 미선택 두 경우의 응답 형태가 스펙으로 고정되고 Swagger 예시가 갱신된다 |

---

## §1 왜 이 작업이 필요한가

617 이 `users.supportedTeam` 컬럼과 `@app/shared` 의 `KBO_TEAMS` 상수를 만들었지만,
**그 값을 밖으로 내보내는 경로가 하나도 없다.** 지금 컬럼은 저장만 되고 아무도 읽지 못한다.

그리고 이 티켓은 **나머지 둘을 검증 가능하게 만드는 선행 작업**이다.

- **619**(가입 요청에 구단 필드)의 완료 기준이 *"저장된 값이 **내 정보 조회에 나타난다**"* 로
  이 티켓을 직접 지목한다.
- **665**(내 정보 수정에 구단)도 바꾼 값을 되읽어 확인해야 한다.

620 이 없으면 두 티켓은 DB 를 직접 들여다보는 검증밖에 못 하고, 620 이 나중에 오면 그
검증을 다시 쓴다. **그래서 셋 중 이것을 먼저 한다.**

---

## §2 현재 상태

### 있는 것

| | 위치 | 상태 |
|---|---|---|
| DB 컬럼 | `schema.prisma:82` `supportedTeam String? @db.VarChar(20)` | ✅ 617 |
| 공용 상수 | `packages/shared/src/teams.ts` `KBO_TEAMS` · `KboTeamCode` | ✅ 617 |
| 응답 DTO | `be/src/modules/users/dto/my-profile.response.dto.ts` | 칸 없음 |
| 조회 경로 | `users.service.ts` `PROFILE_SELECT`(40) → `ProfileRow`(53) → `toProfileResponse`(195) | 칸 없음 |
| e2e | `be/test/my-profile.e2e-spec.ts` (계정 A·B·C) | 검사 없음 |

### 없는 것 — 그리고 그게 이 티켓의 검증 방식을 정한다

🔴 **값을 넣을 입구가 아직 없다.** 가입(619)도 수정(665)도 안 됐으므로 API 로는
`supportedTeam` 을 설정할 수 없고, 실제로 개발 DB 의 6명 전원이 `NULL` 이다.

```
users 6명 / supportedTeam 있는 사람 0명
```

그래서 **"선택" 케이스는 e2e 픽스처에서 `prisma.user.create` 로 직접 심는다.** 이 스펙은
이미 계정 B 를 그렇게 만들고 있어(`my-profile.e2e-spec.ts:129`) 새 장치가 필요 없다.

---

## §3 무엇을 할 것인가 — 파일 단위

### ① `be/src/modules/users/dto/my-profile.response.dto.ts`

`supportedTeam` 한 칸을 더한다. `@app/shared` 에서 `KBO_TEAMS` 를 import 한다.

```ts
@ApiProperty({
  description: '응원 구단 코드. **고르지 않았으면 `null` 이다** — 빈 문자열로 내리지 않는다.',
  enum: KBO_TEAMS.map((team) => team.code),
  nullable: true,
  example: 'LG',
})
supportedTeam!: string | null;
```

**타입을 `KboTeamCode | null` 이 아니라 `string | null` 로 둔다.** DB 에 FK 도 CHECK 도 없어서
(`schema.prisma:79-81` 이 *"DB 는 아무 문자열이나 받는다"* 라고 적어 뒀다) 좁은 타입은
**DB 가 실제로 낼 수 있는 값을 거짓으로 말한다.** 같은 파일의 `role` 이 정확히 이 선택을
이미 하고 있다 — `role!: string` + `enum: USER_ROLES`. 그 선례를 따른다.

**이름(`name`)은 싣지 않는다.** 티켓 지시이고, 이유는 `@app/shared` 가 정본인데 서버가
되풀이하면 같은 값의 사본이 런타임에 둘이 되기 때문이다.

### ② `be/src/modules/users/users.service.ts`

세 곳에 한 줄씩. 이 셋은 **함께 움직여야 하는 한 벌**이다.

| 위치 | 변경 |
|---|---|
| `PROFILE_SELECT`(40) | `supportedTeam: true` |
| `ProfileRow`(53) | `supportedTeam: string \| null` |
| `toProfileResponse`(195) | `supportedTeam: user.supportedTeam` |

### ③ `be/src/modules/users/users.service.spec.ts` (단위 테스트)

단위 테스트의 목 데이터와 단언을 갱신한다. 갱신하지 않으면 단위 테스트가 즉시 깨진다.

1. `ROW` 목 데이터에 `supportedTeam: null` 추가
2. `it('토큰의 유저 하나만 조회하고 ...')` 의 `resolves.toEqual` 단언에 `supportedTeam: null` 추가
3. `it('아홉 컬럼만 select 한다 ...')` 의 단언에 `supportedTeam: true` 추가 (열 컬럼으로 갱신)

### ④ `be/test/my-profile.e2e-spec.ts`

- 계정 **B**(`prisma.user.create`)에 `supportedTeam: 'LG'` 를 심는다 → **선택 케이스**
- 계정 **A**(가입 API) 는 그대로 `null` → **미선택 케이스**
- 검사 2건 추가 (§4)

### ⑤ `be/test/profile-update.e2e-spec.ts`

🔴 **`profile-update.e2e-spec.ts:299` 의 엄격한 키 개수 단언이 깨진다.**
`it('응답이 GET 과 같은 아홉 필드다')` 테스트가 `Object.keys(...).sort().toEqual([... 9개 필드 ...].sort())` 로
엄격하게 9개 키 일치를 검사하고 있다. DTO 에 `supportedTeam` 이 추가되면 10개가 되어 무조건 깨진다.
- 테스트 이름을 `'응답이 GET 과 같은 열 필드다'` 로 갱신
- 기대 키 배열에 `'supportedTeam'` 추가

---

## §4 검증 — 단계 → 확인 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| ① | **미선택이 `null` 로 온다** | 계정 A 조회 → `data.supportedTeam` 이 `null` (`undefined` 도 `''` 도 아님) |
| ② | **선택이 코드로 온다** | 계정 B 조회 → `data.supportedTeam === 'LG'` |
| ③ | **이름이 안 실린다** | 응답에 `'LG 트윈스'` 문자열이 없다 |
| ④ | 단위 테스트 통과 | `npx jest src/modules/users/users.service.spec.ts` |
| ⑤ | e2e 검증 통과 | `my-profile.e2e-spec.ts` 및 `profile-update.e2e-spec.ts` |
| ⑥ | 변이 | `PROFILE_SELECT` 에서 `supportedTeam` 제거 → ②가 깨진다 |
| ⑦ | Swagger | `enum` 10개 · `nullable: true` 가 스키마에 반영됐는지 |
| ⑧ | 경계·린트 | `pnpm depcruise` · MR 직전 `lint`·`typecheck` 각 1회 |

### 🔴 함정 — "아홉 필드" 검사를 건드리지 않는다

`my-profile.e2e-spec.ts:304` 에 *"프론트가 요구하는 **아홉** 필드가 모두 문자열로 온다"*
검사가 있다. **`supportedTeam` 을 그 목록에 넣으면 안 된다** — 그 검사는 *"전부
`typeof === 'string'`"* 을 도는데 이 칸은 `null` 일 수 있는 **열 번째** 칸이라
계정 A 에서 바로 깨진다.

그 검사의 뜻은 *"BigInt·숫자가 섞여 나오지 않는다"* 이지 *"필드가 아홉 개다"* 가 아니다.
구단은 성격이 달라 **별도 검사로 세운다.** (651 이 같은 자리에 남긴 주석 —
*"A 의 '아홉 필드가 모두 문자열' 검사를 지우지 않는다"* — 과 같은 판단이다.)

### ⚠️ PATCH 응답도 같이 바뀐다 — 범위 밖이 아니라 같은 DTO 다

`updateMyProfile` 도 `toProfileResponse` 를 거쳐 **같은 `MyProfileResponseDto`** 를 낸다.
따라서 `PATCH /users/{userId}` 응답에도 `supportedTeam` 이 실린다.

이것은 새어 나간 범위가 아니라 **한 DTO 를 고친 필연적 결과**다. 665 가 *바꾸는* 기능을
얹을 때 그 응답이 이미 값을 되돌려 주는 상태가 된다. §3-⑤ 대로 `profile-update.e2e-spec.ts` 의
키 목록 검사를 10개로 갱신하여 회귀를 방지한다.

---

## §5 하지 않을 것

- **FE 를 건드리지 않는다.** `parseMyProfile`(`fe/.../authApi.ts:54`)은 아는 키만 골라
  새 객체를 만들므로 **모르는 키가 늘어도 깨지지 않는다.** 마이페이지에 구단을 그리는 일은
  별도 FE 티켓이고, 지금은 그릴 값이 아무에게도 없다(전원 `NULL`).
- **구단 이름·색을 응답에 넣지 않는다.** §3①.
- **`KboTeamCode` 로 좁히지 않는다.** §3①.
- **값을 넣는 입구를 만들지 않는다.** 그건 619(가입)와 665(수정)다.
- **마이그레이션 없음.** 컬럼은 617 이 이미 만들었다.
- `my-profile.e2e-spec.ts` 의 기존 검사를 고치지 않는다 — **추가만 한다.**

---

## §6 열린 질문

없다. 티켓이 코드/이름 여부와 `null` 표현을 명시했고, 나머지는 같은 파일의 `role`·
`address` 선례로 정해진다.

착수 전 확인만 하나 — **§4 의 "아홉 필드 검사에 넣지 않는다" 판단에 동의하시는지.**
반대 의견은 *"필드 목록을 최신으로 유지해야 한다"* 일 수 있는데, 그러면 그 검사의 단언을
`typeof === 'string'` 에서 칸별로 갈라야 해서 검사 하나가 두 가지 일을 하게 된다.

---

## §7 커밋 계획

`codex-work-rule` 에 따라 결과 문서 작성 후 아래 계획으로 커밋한다.

```text
feat: [S15P21A503-620] 내 정보 조회 응답에 응원 구단(supportedTeam) 필드 추가

- MyProfileResponseDto 에 supportedTeam 추가 (KBO_TEAMS enum, nullable: true)
- PROFILE_SELECT 및 toProfileResponse 에 supportedTeam 매핑
- users.service.spec.ts 단위 테스트 목 및 단언 갱신
- profile-update.e2e-spec.ts 응답 키 목록 10개로 갱신
- my-profile.e2e-spec.ts 에 선택/미선택 케이스 검사 추가
```

**커밋 대상 파일 목록:**
- `be/src/modules/users/dto/my-profile.response.dto.ts`
- `be/src/modules/users/users.service.ts`
- `be/src/modules/users/users.service.spec.ts`
- `be/test/profile-update.e2e-spec.ts`
- `be/test/my-profile.e2e-spec.ts`
- `docs/plan/backend/S15P21A503-620-my-profile-supported-team.md`

