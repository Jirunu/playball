# [S15P21A503-652] 회원가입에서 주소 입력란 내리기 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-652](https://ssafy.atlassian.net/browse/S15P21A503-652) |
| **브랜치** | `feature/S15P21A503-652-signup-drop-address` (`develop` `22d55bd5` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| **레이블 · SP · 우선순위** | `FE` · 2 · **High** |
| **수정 버전** | 0.1.0 |

**완료 기준** (티켓 원문)

1. 가입 정보 입력 단계에 주소 입력란이 없고, **그 필드의 검증 코드도 함께** 사라진다
2. 가입 요청 바디에 `address` 키가 실리지 않는다 (**빈 문자열도 안 된다** — BE 가 400 을 낸다)
3. 이메일·전화번호 입력란과 검증은 **그대로 남아 있다**
4. 마이페이지에서 주소가 없으면 **행 자체를 그리지 않는다** (값이 있는 기존 회원은 그대로 보인다)
5. BE 티켓(`-651`)이 머지된 뒤에 배포한다

---

## 1. 왜 이 작업이 필요한가

주소를 받으면 개인정보 처리방침·약관 부담이 커진다. 지금 저장소에서 주소를 **읽어 쓰는 코드가
없다** — 응답으로 돌려주는 것이 전부다. 그래서 가입 단계에서 받지 않기로 했다.

### 1-1. BE 는 이미 끝나 있다 (`-651`)

```ts
// be/src/modules/auth/dto/sign-up.request.dto.ts
@IsOptional() @IsString() @Length(1, 255)
address?: string;
```

| 보낸 것 | 결과 |
|---|---|
| `address` 키 없음 | 201 · DB `NULL` · 조회 시 `null` |
| `address: "서울…"` | 201 · 그대로 저장 |
| **`address: ""`** | 🔴 **400** `VALIDATION_FAILED` |
| `email` 또는 `phone` 없음 | 400 — **이 둘은 필수 그대로다** |

🔴 **빈 문자열을 보내면 안 된다. 키를 아예 빼야 한다.** `@Length(1, 255)` 가 살아 있다.

### 1-2. 🔴 범위가 한 번 바뀐 티켓이다

원래는 **주소·이메일·전화번호 세 칸을 전부** 내리는 것이었는데 정책이 **"주소만 안 받는다"**
로 바뀌었다. 이메일·전화번호를 같이 지우면 **가입이 전부 400 이 된다** — BE 가 그 둘을 필수로
되돌렸기 때문이다. 완료 기준 3 이 그 방어다.

---

## 2. 현재 상태

`address` 가 박혀 있는 자리는 **7곳**이다. 티켓 코멘트의 조사 메모(이예준 작성)와 현재 코드가
일치하는 것을 확인했다.

| 파일 | 지금 |
|---|---|
| `model/types.ts:97` | `SignUpRequest.address: string` (필수) |
| `model/types.ts:30` | `MyProfile.address: string` |
| `components/signupInformationFields.ts` | 키 유니온 2곳 · 필드 정의 · 빈값 초기화 |
| `components/signupInformationValidation.ts:61` | 주소 필수·255자 검사 |
| `api/authApi.ts:59` | `typeof value.address !== 'string'` 이면 **throw** |
| `components/MyProfilePage.tsx:211` | 주소를 **무조건** 그린다 |
| `adapters/mockAuthAdapter.ts` | `MockUser.address: string` · 시드 4명 · `signUp` |

**전송 경로는 손댈 곳이 없다.**

```tsx
// SignupSubmitStep.tsx:121-126
const { passwordConfirmation: _passwordConfirmation, ...account } = information
const user = await authAdapter.signUp({ ...account, walletAddress, … })
```

초안 타입에서 `address` 키가 사라지면 **바디에서도 자동으로 사라진다.** 빈 문자열이 실릴 길이
없다 (완료 기준 2).

---

## 3. 무엇을 할 것인가

### 3-1. 타입부터 고친다 — 컴파일러에게 나머지를 찾게 한다

```ts
// SignUpRequest — 키를 통째로 없앤다. optional 로 두지 않는다.
- address: string

// MyProfile — null 을 받는다.
- address: string
+ address: string | null
```

**`SignUpRequest.address` 를 `address?: string` 로 두지 않는 이유**: 화면이 주소를 받지 않으므로
넣을 값이 없다. 남겨 두면 *"언젠가 쓰겠지"* 가 되고, 빈 문자열을 넣는 경로가 다시 열린다.

`MyProfile` 쪽은 반대로 **`| null` 이어야 한다.** 주소 없는 회원이 실제로 생긴다.

### 3-2. 🔴 파서를 안 고치면 마이페이지가 오류 화면이 된다

```ts
// authApi.ts:59 — 지금
typeof value.address !== 'string' || … → throw
```

주소 미입력 회원에게 빈 값이 아니라 **"내 정보를 불러오지 못했습니다" 오류 카드**가 뜬다.
선택이 아니라 필수 수정이다. `-666` 에서 쓴 `optionalString` 과 같은 처리다.

### 3-3. 값이 있을 때만 행을 그린다 (완료 기준 4)

```tsx
{profile.address === null ? null : <Field label="주소">{profile.address}</Field>}
```

라벨만 덩그러니 남기지 않는다.

### 3-4. 목업 — 🔴 **한 명만** null 로 둔다

전부 null 로 바꾸면 *"주소가 있으면 보인다"*(완료 기준 4 후반)를 확인할 자리가 사라진다.
`dohyun` 한 명만 `null` 로 두고 나머지 셋은 값을 유지한다. `signUp` 이 만드는 새 회원은
`null` 이다 — 화면이 더는 주소를 받지 않으므로 그것이 사실이다.

### 3-5. 파일

| 파일 | 변경 |
|---|---|
| `features/auth/model/types.ts` | `SignUpRequest.address` 제거 · `MyProfile.address` 를 `\| null` |
| `features/auth/components/signupInformationFields.ts` | 키 유니온 2곳 · 필드 정의 · 초기화에서 `address` 제거 |
| `features/auth/components/signupInformationValidation.ts` | 주소 검사 블록 제거 |
| `features/auth/api/authApi.ts` | `parseMyProfile` 이 `address` 를 `null` 허용 |
| `features/auth/components/MyProfilePage.tsx` | 값 있을 때만 행 렌더 |
| `features/auth/adapters/mockAuthAdapter.ts` | `MockUser.address` 를 nullable · 한 명 `null` · `signUp` 은 `null` |

**BE 를 건드리지 않는다.**

---

## 4. 검증

`fe/` 에 테스트 러너가 없다. **타입체크가 1차 그물이고 수동 확인이 1급이다.**

| # | 상황 | 기대 | 완료 기준 |
|---|---|---|---|
| 1 | 타입 먼저 고치고 `pnpm --filter fe typecheck` | 고칠 자리가 **오류 목록으로** 나온다 | — |
| 2 | 목업 `/signup` 정보 입력 | 주소 칸만 사라지고 **이메일·전화번호는 그대로** | 1·3 |
| 3 | 주소 없이 가입 | 완료된다 | 1 |
| 4 | 가입 요청 바디 | `address` 키가 **없다** (빈 문자열도 아니다) | 2 |
| 5 | 3번 계정으로 마이페이지 | 주소 행이 **없고 오류 카드가 아니다** | 4 |
| 6 | 주소 있는 목업 회원(`yebin`) | 주소가 **그대로 보인다** | 4 |
| 7 | 검증 메시지 | "주소를 입력해 주세요" 가 **어디에도 없다** | 1 |
| 8 | 375px 폭 | 칸 하나가 빠져도 배치가 깨지지 않는다 | 회귀 |
| 9 | 린트·타입체크·빌드 | 통과 · 번들에 앱 코드 존재 | — |

**4번은 DevTools Network 로 본다.** 목업 어댑터는 요청을 만들지 않으므로, 이 항목만
`VITE_AUTH_ADAPTER=http` 로 바꿔 실서버에 붙여 확인하거나 코드로 확정한다 (§2 의 스프레드).

---

## 5. 하지 않을 것

- **이메일·전화번호를 건드리지 않는다** (완료 기준 3, §1-2). `formatPhoneNumber` ·
  `EMAIL_PATTERN` · `PHONE_PATTERN` · 제출 요약의 이메일 행 전부 그대로
- **BE 를 건드리지 않는다** — `-651` 의 몫이고 이미 끝났다
- **가입 단계 구성을 바꾸지 않는다.** 4단계(지갑 연결 → 정보 입력 → 서명 → 완료) 그대로다.
  단계 추가는 `-726`(약관 동의)의 몫이다
- **응원 구단 선택을 넣지 않는다** — `-725` 다
- **주소를 나중에 채우는 화면을 만들지 않는다.** BE 경로(`PATCH /users/{userId}`, `-621`)는
  이미 있지만 이 티켓 범위가 아니다
- **FE 테스트 도구를 도입하지 않는다**

---

## 6. 열린 질문

**없다.** 완료 기준이 다섯 줄로 구체적이고, BE 계약이 확정돼 있으며(`-651` 머지), 조사 메모가
파일 단위까지 짚어 두었다.

다만 배포할 때 **완료 기준 5**(BE 머지 후 배포)를 지켜야 한다. `-651` 은 이미 머지됐으므로
**지금은 제약이 아니다** — 확인만 하고 넘어간다.
