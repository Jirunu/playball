# [S15P21A503-652] 회원가입에서 주소 입력란 내리기 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-652](https://ssafy.atlassian.net/browse/S15P21A503-652) |
| **브랜치** | `feature/S15P21A503-652-signup-drop-address` (`develop` `22d55bd5` 기준) |
| **계획서** | [`docs/plan/frontend/S15P21A503-652-signup-drop-address.md`](../../plan/frontend/S15P21A503-652-signup-drop-address.md) |
| **담당** | 이현우 |
| **레이블 · SP** | `FE` · 2 |

**한 줄 결과**: 가입 폼에서 주소 칸과 그 검증을 걷어내고, **주소 없는 회원을 화면 전체가
감당하게** 했다. 타입에서 키를 지우자 전송 바디에서도 자동으로 빠진다. **BE 는 건드리지
않았다.**

---

## §0. 이 변경의 핵심은 "빈 문자열이 아니라 키가 없어야 한다" 는 것

BE 는 주소를 **선택**으로 바꿨지만(`-651`) 느슨하게 받지는 않는다.

```ts
// be/src/modules/auth/dto/sign-up.request.dto.ts
@IsOptional() @IsString() @Length(1, 255)
address?: string;
```

| 보낸 것 | 결과 |
|---|---|
| `address` 키 없음 | 201 · DB `NULL` |
| `address: "서울…"` | 201 · 그대로 저장 |
| **`address: ""`** | 🔴 **400** `VALIDATION_FAILED` |

그래서 *"입력란만 숨기고 빈 문자열을 보낸다"* 는 해법이 **성립하지 않는다.** 이 문서의 모든
선택이 여기서 나온다.

---

## §1. 구조 — 무엇을 어디서 지웠나

```
fe/src/features/auth/
├── model/types.ts                          SignUpRequest.address 제거 · MyProfile.address 를 | null
├── api/authApi.ts                          parseMyProfile 이 address 를 null 허용
├── adapters/mockAuthAdapter.ts             씨앗 하나만 null · signUp 은 null
└── components/
    ├── signupInformationFields.ts          키 유니온 2곳 · 필드 정의 · 초기화
    ├── signupInformationValidation.ts      주소 검사 블록 제거
    └── MyProfilePage.tsx                   값 있을 때만 행 렌더
```

**6개 파일, FE 전용.** 새 파일도 새 의존성도 없다.

### 1-1. 🔴 전송 경로는 한 줄도 고치지 않았다

```tsx
// SignupSubmitStep.tsx:121-126 — 원래 있던 코드
const { passwordConfirmation: _passwordConfirmation, ...account } = information
await authAdapter.signUp({ ...account, walletAddress, … })
```

```ts
// authApi.ts:170 — 원래 있던 코드
body: { ...request, walletAddress: request.walletAddress.toLowerCase() },
```

두 자리 모두 **객체를 그대로 펼친다.** `SignupInformationDraft` 에서 `address` 키가 사라지면
`account` 에도 없고, `SignUpRequest` 에도 없고, `body` 에도 없다. **빈 문자열이 실릴 경로가
문법적으로 존재하지 않는다** (완료 기준 2).

---

## §2. 코드 — 파일별로 무엇을 왜

### 2-1. `SignUpRequest.address` 는 **통째로 지웠다** — `address?` 로 두지 않았다

```ts
export type SignUpRequest = {
  nickname: string
- address: string
  email: string
```

optional 로 남기면 *"언젠가 쓰겠지"* 가 되고, **빈 문자열을 넣는 경로가 다시 열린다.** 화면이
주소를 받지 않는 이상 넣을 값이 없다.

### 2-2. `MyProfile.address` 는 반대로 **`| null`** 이다

받는 쪽은 사정이 다르다. **주소 없는 회원이 실제로 생긴다.**

```ts
address: string | null
```

### 2-3. 🔴 파서를 안 고쳤으면 마이페이지가 오류 화면이 됐다

```ts
// 전 — 주소가 문자열이 아니면 던진다
typeof value.address !== 'string' || … → throw TypeError
```

주소 미입력 회원에게 **빈 칸이 아니라 "내 정보를 불러오지 못했습니다" 오류 카드**가 떴을
것이다. 필수 검사에서 빼고 `optionalString` 으로 읽는다 — `-666` 이 잔액 응답에 쓴 것과 같은
헬퍼를 재사용했다.

```ts
address: optionalString(value.address),
```

### 2-4. 없으면 **행 자체를** 그리지 않는다

```tsx
{profile.address === null ? null : <Field label="주소">{profile.address}</Field>}
```

라벨만 덩그러니 남기면 *"뭔가 빠졌다"* 로 읽힌다. 값이 있는 기존 회원에게는 그대로 보인다
(완료 기준 4).

### 2-5. 목업은 **한 명만** `null` 이다

| 계정 | `address` | 확인하는 것 |
|---|---|---|
| `yebin` · `wallet` · `admin` | 값 있음 | 🔴 **있으면 보인다** |
| **`dohyun`** | **`null`** | 🔴 **없으면 행이 통째로 빠진다** |
| 새로 가입한 회원 | `null` | 화면이 더는 주소를 받지 않는다 |

전부 `null` 로 바꾸면 완료 기준 4 의 후반("값이 있는 기존 회원은 그대로 보인다")을 확인할
자리가 사라진다.

---

## §3. 검증 결과

### 3-1. 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` (`tsc -b`) | ✅ 통과 — **오류 0** |
| `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| `pnpm --filter fe build` | ✅ 성공 |

### 3-2. 번들에서 사라진 것 · 남은 것

| 문자열 | 기대 | 결과 |
|---|---|---|
| `/api/v1` | 있어야 한다 (죽은 번들이 아님 — `-633`) | ✅ 있음 |
| `주소를 입력해 주세요` | **없어야 한다** | ✅ 없음 |
| `street-address` (autoComplete) | **없어야 한다** | ✅ 없음 |

### 3-3. 🔴 완료 기준 2 는 **코드로 확정**했다 (담당자 결정)

요청 바디는 목업으로 확인할 수 없다 — 목업 어댑터는 HTTP 요청을 만들지 않는다. 실서버에
붙이는 대신 **경로가 하나뿐이고 전부 스프레드라는 사실**로 확정했다(§1-1).

```
SignupInformationDraft  (address 키 없음 — 타입)
  → ...account          (구조 분해 나머지)
  → SignUpRequest       (address 키 없음 — 타입)
  → body: { ...request } (스프레드)
```

**중간에 `address` 를 다시 넣는 코드가 없다.** `tsc -b` 가 통과한 것이 그 타입 사슬이
끊기지 않았다는 증거다.

### 3-4. 화면으로 확인해야 하는 것

| # | 상황 | 계정 | 기대 |
|---|---|---|---|
| 1 | `/signup` 정보 입력 | — | 주소 칸만 사라지고 **이메일·전화번호는 그대로** |
| 2 | 주소 없이 가입 | — | 완료된다 |
| 3 | 가입한 계정으로 내 정보 | 신규 | 주소 행이 **없고 오류 카드가 아니다** |
| 4 | 주소 없는 기존 회원 | `dohyun` | 같음 |
| 5 | 주소 있는 회원 | `yebin` | 주소가 **그대로 보인다** |
| 6 | 375px 폭 | — | 칸이 하나 빠져도 배치가 안 깨진다 |

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 주소를 나중에 채우는 화면이 없다

BE 경로(`PATCH /users/{userId}`, `-621`)는 있지만 화면이 없다. **가입 때 안 받으면 영영 비어
있다.** 지금은 주소를 읽어 쓰는 코드가 없어 문제가 아니지만, 배송 같은 기능이 생기면 그때
화면이 필요하다. 이 티켓 범위 밖으로 뒀다.

### 4-2. 배포 순서 — 지금은 제약이 아니다

완료 기준 5 는 *"`-651` 머지 뒤에 배포한다"* 였다. `-651` 은 이미 머지돼 있어 **지금은 지킬
것이 없다.** 반대 방향(FE 만 먼저)이 위험한데, 그건 BE 가 주소를 필수로 받던 시절 이야기다.

### 4-3. `authAdapterPort.ts:48` 의 주석이 반쯤 낡았다

*"때마다 이메일·전화번호·주소가 함께 나온다"* — 주소는 이제 `null` 일 수 있다. 응답에 칸이
있다는 사실 자체는 그대로라 **고치지 않았다**(최소 변경). 보고만 한다.

### 4-4. FE 에 테스트 러너가 없다

사람이 눈으로 하는 확인이라 회귀를 막지 못한다. `-647`·`-666` 과 같은 한계다.
