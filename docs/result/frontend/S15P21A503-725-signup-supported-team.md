# [S15P21A503-725] 회원가입에 응원 구단 선택 추가 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-725](https://ssafy.atlassian.net/browse/S15P21A503-725) |
| **브랜치** | `feature/S15P21A503-725-signup-supported-team` (`develop` `ac39a810` 기준) |
| **계획서** | [`docs/plan/frontend/S15P21A503-725-signup-supported-team.md`](../../plan/frontend/S15P21A503-725-signup-supported-team.md) |
| **담당** | 이현우 |
| **레이블 · SP** | `FE` · 3 |

**한 줄 결과**: 가입 정보 입력 단계에 **선택 입력**인 응원 구단 칸을 더했다. 목록은
`@app/shared` 의 `KBO_TEAMS` 를 그대로 읽고, **고르지 않으면 요청에서 키가 빠진다.**
**BE 를 건드리지 않았다.**

---

## §0. 이 티켓의 함정은 `-652` 와 **같고 방향만 반대**다

BE 는 응원 구단을 선택으로 받지만 느슨하지 않다.

```ts
// be/src/modules/auth/dto/sign-up.request.dto.ts
@IsOptional()
@IsIn(KBO_TEAM_CODES, { message: 'supportedTeam must be one of KBO team codes' })
supportedTeam?: string;
```

| 보낸 것 | 결과 |
|---|---|
| 키 없음 | 201 · `NULL`(미선택) |
| `'LG'` | 201 |
| **`''`** | 🔴 **400** — `@IsIn` 목록에 빈 문자열이 없다 |

`-652`(주소)는 `@Length(1, 255)` 때문에 같은 함정을 가졌고, 거기서는 **타입에서 키를 지워**
해결했다. 이번은 **폼이 미선택을 표현해야 해서 값을 들고 있어야 한다** — 그래서 지우는 대신
**보내는 순간에 뺀다.**

---

## §1. 구조

```
packages/shared/src/teams.ts            KBO_TEAMS (정본 — 건드리지 않음)
          │
          ▼
fe/src/features/auth/
├── model/types.ts                      SignUpRequest.supportedTeam?: KboTeamCode
│                                       MyProfile.supportedTeam: string | null
├── api/authApi.ts                      parseMyProfile 이 읽는다 (없으면 null)
├── adapters/mockAuthAdapter.ts         씨앗 4명(섞음) · signUp · toWireProfile
└── components/
    ├── signupInformationFields.ts      select 필드 정의 · toSupportedTeam()
    ├── SignupInformationStep.tsx       select 분기
    └── SignupSubmitStep.tsx            🔴 고르지 않았으면 키를 뺀다
```

**6개 파일, FE 전용.** 새 파일도 새 의존성도 없다.

---

## §2. 코드

### 2-1. 🔴 폼 값과 요청 값의 **타입이 다르다**

```ts
// 폼 (화면 전용) — 미선택을 '' 로 표현한다
export type SignupInformationDraft = Readonly<
  SignupRequestInformation & { passwordConfirmation: string; supportedTeam: string }
>

// 요청 — 미선택은 '키가 없음' 이다
supportedTeam?: KboTeamCode
```

**폼이 `undefined` 를 들 수 없다.** DOM 의 값은 늘 문자열이고, `undefined` 를 상태에 두면
제어 컴포넌트가 비제어로 바뀐다. 그래서 `supportedTeam` 만 `Pick<SignUpRequest, …>` 에서
빼고 따로 선언했다.

### 2-2. 좁히는 자리를 **하나**로 둔다

```ts
// signupInformationFields.ts
export function toSupportedTeam(value: string): KboTeamCode | undefined {
  return KBO_TEAMS.find((team) => team.code === value)?.code
}
```

```tsx
// SignupSubmitStep.tsx
const { passwordConfirmation: _pw, supportedTeam, ...account } = information
const team = toSupportedTeam(supportedTeam)
const supported = team === undefined ? {} : { supportedTeam: team }

await authAdapter.signUp({ ...account, ...supported, walletAddress, … })
```

**미선택(`''`)도 목록에 없는 값도 `undefined` 가 되고, 그때 키가 빠진다.** 두 경우를 따로
다루지 않는 것이 요점이다 — 어느 쪽이든 서버가 400 을 낼 값이라 결론이 같다.

`as` 단언을 쓰지 않았다. `KBO_TEAMS` 가 `as const` 라 `team.code` 의 타입이 이미
`KboTeamCode` 다.

> 🔴 **타입체커가 실제로 잡았다.** 좁히는 함수를 넣기 전에는 `string` 을 `KboTeamCode` 에
> 넣으려다 `tsc` 가 거절했다. 이 자리를 놓쳤다면 목업에서는 통과하고 **실서버에서만 400**
> 이 났을 것이다.

### 2-3. 필드 목록에 **종류**를 하나 더했다

```ts
control?: 'select'
options?: readonly { value: string; label: string }[]
```

구단 칸만 따로 그리지 않은 이유는 **라벨·설명·오류·폭 규칙이 한 자리에 있어야** 하기
때문이다. 따로 그리면 같은 마크업이 두 벌이 되고 한쪽만 고쳐진다.

```ts
options: [
  { value: '', label: '선택 안 함' },
  ...KBO_TEAMS.map((team) => ({ value: team.code, label: team.name })),
],
```

⚠️ **표시는 정식명(`name`), 보내는 값은 축약명(`code`)이다.** 화면에 `LG` 만 띄우면 무엇을
고르는지 덜 분명하고, 서버는 축약명만 받는다.

### 2-4. `<select>` 로 그린다 — 칩이 아니라

칩 10개로 늘어놓으면 구단색을 쓰게 되는데, 그 색표는 아직 **FE 사본(`teamColor.ts`)에
`label` 을 열쇠로** 묶여 있다. `@app/shared` 로 옮기는 것은 **`-689`(임지영)의 몫**이고,
그 전에 색을 쓰면 두 출처를 양쪽에서 읽게 되어 그 티켓을 더 어렵게 만든다.

### 2-5. 검증을 넣지 않았다

선택 입력이라 *"골라 주세요"* 가 없다. `signupInformationValidation.ts` 를 **건드리지
않았다** — 빈 검사를 넣으면 완료 기준 1 을 깨뜨린다.

### 2-6. 목업 씨앗은 **섞었다**

| 계정 | `supportedTeam` | 확인하는 것 |
|---|---|---|
| `yebin` | `'LG'` | 고른 회원 |
| `wallet` | `'한화'` | 고른 회원 (지갑 일치까지 볼 수 있는 계정) |
| **`dohyun`** | **`null`** | 🔴 미선택 회원 |
| `admin` | `null` | 미선택 |

한쪽으로 몰면 반대 경우의 화면을 확인할 자리가 사라진다.

---

## §3. 검증 결과

### 3-1. 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` (`tsc -b`) | ✅ 통과 (§2-2 의 오류를 잡은 뒤) |
| `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| `pnpm --filter fe build` | ✅ 성공 |

### 3-2. 번들

| 문자열 | 결과 |
|---|---|
| `/api/v1` | ✅ 있음 (죽은 번들이 아니다 — `-633`) |
| `응원 구단` · `선택 안 함` · `두산 베어스` | ✅ 있음 |

### 3-3. 🔴 화면으로 확인해야 하는 것

| # | 상황 | 기대 |
|---|---|---|
| 1 | 정보 입력 단계 | 구단 칸에 **선택 안 함 + 10개 정식명** |
| 2 | 고르지 않고 진행 | 검증에 안 걸리고 가입된다 |
| 3 | `LG` 고르고 가입 | 가입된다 |
| 4 | 골랐다가 "선택 안 함" 으로 되돌리기 | 2번과 같아진다 |
| 5 | 목록 순서 | `KBO_TEAMS` 와 같다 (한화 → 키움) |
| 6 | 뒤로 갔다 오기 | 고른 값이 남아 있다 |
| 7 | 375px 폭 | 칸이 안 깨진다 |

### 3-4. 요청 바디는 **코드로 확정**했다

목업 어댑터는 HTTP 요청을 만들지 않아 바디를 볼 수 없다. `-652` 와 같은 방식으로 확정한다 —
**키를 붙이는 자리가 `SignupSubmitStep` 한 곳뿐**이고, 그 값은 `toSupportedTeam` 의 반환이
`undefined` 가 아닐 때만 만들어진다. `tsc` 통과가 그 사슬을 보증한다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 내 정보 화면에 구단이 안 보인다

`MyProfile.supportedTeam` 과 파서는 준비했지만 **화면에 행을 추가하지 않았다** — `-730`
(인라인 편집)의 몫이다. 타입·파서를 미리 넣은 것은 목업 응답과 실서버 응답(`-620`)의 모양을
맞추기 위해서다.

### 4-2. 코드와 정식명이 **두 벌**이다

`KBO_TEAMS`(`@app/shared`, `code` 열쇠)와 `teamColor.ts`(FE 사본, `label` 열쇠)가 공존한다.
이번 티켓은 앞의 것만 쓰고 뒤의 것을 건드리지 않았다. **합치는 것은 `-689`** 다.

### 4-3. 구단 표기가 바뀌면 조용히 어긋난다

`KBO_TEAMS` 주석이 적은 그대로다 — `kbo_games` 의 팀명은 스크래퍼가 준 값이고 BE 가 검증하지
않아, KBO 가 표기를 바꾸면 **"내 구단 경기" 조인이 0건이 된다.** 그 침묵을 깨는 것이 `-687`
이고 이 티켓 범위가 아니다.

### 4-4. FE 에 테스트 러너가 없다

사람이 눈으로 하는 확인이라 회귀를 막지 못한다.
