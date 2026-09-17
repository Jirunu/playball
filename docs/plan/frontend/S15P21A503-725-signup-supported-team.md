# [S15P21A503-725] 회원가입에 응원 구단 선택 추가 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-725](https://ssafy.atlassian.net/browse/S15P21A503-725) |
| **브랜치** | `feature/S15P21A503-725-signup-supported-team` (`develop` `22d55bd5` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| **레이블 · SP · 우선순위** | `FE` · 3 · Medium |
| **수정 버전** | 0.1.0 |

**완료 기준** (티켓 원문)

1. 가입 정보 입력 단계에서 응원 구단을 고를 수 있고, **고르지 않아도 가입된다**
2. 고르지 않으면 요청 바디에 `supportedTeam` 키가 **실리지 않는다** (빈 문자열은 400 이다)
3. 목록을 `@app/shared` 의 `KBO_TEAMS` 에서 읽는다

---

## 0. 🔴 선행 — `-652` 가 먼저 머지돼야 한다

이 티켓은 `-652` 와 **같은 파일 세 개**를 고친다.

```
fe/src/features/auth/model/types.ts
fe/src/features/auth/components/signupInformationFields.ts
fe/src/features/auth/components/SignupSubmitStep.tsx   ← -652 는 안 건드렸지만 인접
```

`-652`([MR !556](https://lab.ssafy.com/s15-blockchain-pred-sub1/S15P21A503/-/merge_requests/556))가
아직 열려 있다. **먼저 머지하고 이 브랜치를 그 위로 다시 따는 것**이 깔끔하다. 지금 손대면
`SignUpRequest` 와 필드 목록에서 충돌이 난다.

> 계획서만 먼저 쓰고 구현은 `-652` 머지 뒤에 시작한다.

---

## 1. 왜 이 작업이 필요한가

**BE 는 이미 다 끝나 있다.** 받는 쪽도, 읽는 쪽도, 고치는 쪽도 있다.

| 티켓 | 내용 | 상태 |
|---|---|---|
| `-617` | 응원 구단 도메인 값 (`KBO_TEAMS` · `KboTeamCode`) | ✅ 완료 |
| `-619` | **가입 요청에 `supportedTeam` 추가** | ✅ 완료 |
| `-620` | 내 정보 조회 응답에 포함 | ✅ 완료 |
| `-665` | 내 정보 수정 API 에 추가 | ✅ 완료 |

**화면만 없다.** 지금은 어떤 사용자도 응원 구단을 고를 방법이 없어서 전원 `NULL` 이다.

### 1-1. 이 값이 나중에 무엇을 여는가

`KBO_TEAMS` 주석이 적어 둔 대로, `code` 가 **한글 축약명**인 것은 `kbo_games.homeTeam`·
`awayTeam`(스크래퍼 원본)과 **변환 없이 그대로 비교**하기 위해서다. 즉 이 값이 채워지면
*"내 구단 경기"* 를 거를 수 있다. 이번 티켓은 **값을 받는 것까지**다.

---

## 2. 현재 상태

### 2-1. BE 계약 — `-652` 와 정확히 같은 함정이 있다

```ts
// be/src/modules/auth/dto/sign-up.request.dto.ts
@IsOptional()
@IsIn(KBO_TEAM_CODES, { message: 'supportedTeam must be one of KBO team codes' })
supportedTeam?: string;
```

| 보낸 것 | 결과 |
|---|---|
| 키 없음 | 201 · `NULL`(미선택) |
| `'LG'` | 201 · 저장 |
| **`''`** | 🔴 **400** — 목록에 없어서 `@IsIn` 에 걸린다 |
| `null` | 201 · 미선택 (가입에서는 "안 보냄" 과 뜻이 같다) |

🔴 **주소(`-652`)와 같다 — 빈 문자열을 보내면 안 된다.**

### 2-2. 그런데 이번에는 **전송 경로를 고쳐야 한다**

`-652` 는 타입에서 키를 지우자 스프레드가 알아서 해결했다. 이번은 반대다 — **폼은 값을 들고
있어야 하고(미선택 표현이 필요하다), 전송할 때만 빼야 한다.**

```tsx
// SignupSubmitStep.tsx:121 — 지금
const { passwordConfirmation: _passwordConfirmation, ...account } = information
await authAdapter.signUp({ ...account, walletAddress, … })
```

`information.supportedTeam` 이 `''` 이면 **그대로 실려 400 이 난다.** 이 파일이 이번 티켓의
🔴 핵심 수정 지점이다.

### 2-3. 입력 필드는 전부 `<input>` 한 종류다

```tsx
// SignupInformationStep.tsx:230-250
{fields.map((field) => ( … <input type={field.type} … /> … ))}
```

`SIGNUP_INFORMATION_FIELDS` 가 label·description·error·중복확인 버튼까지 한 자리에서
그린다. **선택 입력은 이 틀에 없다.**

---

## 3. 무엇을 할 것인가

### 3-1. 폼 값은 `''` 로 두고 **보낼 때만 뺀다**

```ts
// 폼 안 (화면 전용)
supportedTeam: ''            // 미선택

// 전송 직전
const { passwordConfirmation, supportedTeam, ...rest } = information
const request = {
  ...rest,
  ...(supportedTeam === '' ? {} : { supportedTeam }),
  walletAddress, walletSignature, nonce,
}
```

**왜 `''` 인가** — `<select>` 의 미선택을 표현하려면 빈 값 옵션이 필요하고, DOM 값은 항상
문자열이다. `undefined` 를 폼 상태에 두면 제어 컴포넌트가 비제어로 바뀌는 경고가 난다.

**왜 전송 직전에 빼는가** — 한 곳에서만 빼야 한다. 여러 곳에서 다루면 `-652` 가 없앤 함정을
다시 만든다.

### 3-2. 🔴 `<select>` 로 만든다 — 칩·버튼이 아니라

| 안 | 장점 | 문제 |
|---|---|---|
| **`<select>`** ✅ | 10개가 한 줄 · 모바일 네이티브 피커 · 접근성 기본 제공 | 밋밋하다 |
| 칩 10개 | 구단색을 쓸 수 있다 | 세로로 길어지고, **색표가 `teamColor.ts` 에 label 로 묶여 있다** |

색표 교체는 **`-689`(임지영)의 몫**이다. 그 티켓 전에 색을 쓰면 FE 사본과 `@app/shared` 를
양쪽에서 읽게 되어 `-689` 를 더 어렵게 만든다. **`<select>` 로 간다.**

### 3-3. 필드 목록에 **종류**를 하나 더한다

```ts
type SignupInformationField = {
  …
  /** 없으면 입력창. 'select' 면 고르는 칸이다. */
  control?: 'select'
  options?: readonly { value: string; label: string }[]
}
```

렌더러에서 한 번 분기한다. **label·description·error·폭 규칙을 한 자리에 유지**하는 것이
목적이다 — 따로 그리면 같은 마크업이 두 벌이 되고 한쪽만 고쳐진다.

### 3-4. 검증은 **하지 않는다**

선택 입력이라 *"골라 주세요"* 가 없다. `signupInformationValidation.ts` 에 블록을 만들지
않는다 — 빈 검사를 넣으면 완료 기준 1 을 깨뜨린다.

### 3-5. 목업

`MockUser` 에 `supportedTeam: string | null` 을 더하고 씨앗을 **섞는다** — 한 명은 `null`.
`signUp` 은 요청에 키가 있으면 그 값, 없으면 `null`.

⚠️ **목업 응답(`toWireProfile`)에도 넣는다.** `-620` 이 실서버 응답에 이미 넣었으므로 목업이
안 주면 두 어댑터가 다른 모양이 된다.

### 3-6. 파일

| 파일 | 변경 |
|---|---|
| `features/auth/model/types.ts` | `SignUpRequest.supportedTeam?: KboTeamCode` · `MyProfile.supportedTeam: string \| null` |
| `features/auth/components/signupInformationFields.ts` | `control`·`options` · 구단 필드 · 초기값 `''` |
| `features/auth/components/SignupInformationStep.tsx` | `select` 분기 |
| `features/auth/components/SignupSubmitStep.tsx` | 🔴 **빈 값이면 키를 뺀다** |
| `features/auth/api/authApi.ts` | `parseMyProfile` 이 `supportedTeam` 을 읽는다 (없으면 `null`) |
| `features/auth/adapters/mockAuthAdapter.ts` | 씨앗 · `signUp` · `toWireProfile` |

**BE 를 건드리지 않는다. `teamColor.ts` 도 건드리지 않는다**(`-689`).

**내 정보 화면에 구단을 표시할지는 이 티켓 범위 밖이다** — `-730`(인라인 편집)이 그 자리를
만든다. 다만 파서·타입은 여기서 준비해 둔다(§3-5 의 이유와 같다).

---

## 4. 검증

| # | 상황 | 기대 | 완료 기준 |
|---|---|---|---|
| 1 | 정보 입력 단계 | 응원 구단 칸이 있고 **10개 + 미선택**이 보인다 | 1·3 |
| 2 | 고르지 않고 진행 | 검증에 안 걸리고 가입된다 | 1 |
| 3 | 🔴 **고르지 않고 가입한 요청 바디** | `supportedTeam` 키가 **없다** | 2 |
| 4 | `LG` 를 고르고 가입 | 바디에 `supportedTeam: 'LG'` | 1 |
| 5 | 골랐다가 다시 "선택 안 함" | 3번과 같아진다 | 2 |
| 6 | 목록 순서·이름 | `KBO_TEAMS` 와 같다 (한화→키움) | 3 |
| 7 | 뒤로 갔다 오기 | 고른 값이 남아 있다 | 회귀 |
| 8 | 375px 폭 | 칸이 안 깨진다 | 회귀 |
| 9 | 린트·타입체크·빌드 | 통과 · 번들에 구단명 존재 | — |

**3·5 가 이 티켓의 핵심이다** — `-652` 와 같은 "빈 문자열 400" 함정이다. 목업은 요청을 만들지
않으므로 **`-652` 와 같은 방식으로 코드로 확정**하거나, 이번에는 전송 직전 값을 만드는 함수를
따로 빼서 그 함수의 입출력으로 확인한다.

---

## 5. 하지 않을 것

- **BE 를 건드리지 않는다** — `-617`·`-619`·`-620`·`-665` 로 이미 끝났다
- **`teamColor.ts` 를 건드리지 않는다** (`-689`, 임지영). 구단색을 쓰지 않는다
- **내 정보 화면에 구단 행을 추가하지 않는다** — `-730` 의 몫
- **"내 구단 경기" 필터를 만들지 않는다** — 이 값이 여는 다음 기능이지 이 티켓이 아니다
- **필수로 만들지 않는다** (완료 기준 1). 검증 블록을 넣지 않는다
- **가입 단계 구성을 바꾸지 않는다** — 단계 추가는 `-726` 이다

---

## 6. 열린 질문

1. **미선택 옵션의 문구** — `선택 안 함` · `나중에 고를게요` · 빈 문자열 중 무엇으로 할까.
   **`선택 안 함`을 제안한다** — 빈 옵션은 고장으로 보이고, "나중에" 는 지금 없는 화면
   (`-730`)을 약속한다.
2. **`-652` 머지 전에 시작할지** (§0). **머지 뒤를 권한다.**
