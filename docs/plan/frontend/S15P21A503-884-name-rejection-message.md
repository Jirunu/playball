# [FE] 아이디·닉네임 거절 사유별 안내 문구

| | |
|---|---|
| 티켓 | [S15P21A503-884](https://ssafy.atlassian.net/browse/S15P21A503-884) |
| 제목 | [FE] 아이디·닉네임 거절 사유별 안내 문구 |
| 브랜치 | `feature/S15P21A503-884-name-rejection-message` |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 연관 | [S15P21A503-883](https://ssafy.atlassian.net/browse/S15P21A503-883) [BE] 중복확인 응답에 거절 사유 추가 (완료) |
| SP | 2 |

**완료 기준** (티켓 원문)

- 어댑터·목업·타입에 `reason` 을 태우고 `getAvailabilityMessage` 를 사유별로 가른다
- `SignupSubmitStep` 의 `FAILURE_BY_CODE` 에 `USER_NAME_NOT_ALLOWED` + `retryAt: 'information'` 을 넣는다
- 중복확인 사유별 문구는 `be/src/common/moderation/restricted-name.ts` 의 `MESSAGES` 와 **글자까지 같은 문장**을 쓴다
- 가입 폼 즉시검사 · 중복확인 · 제출 실패 · 내 정보 수정 **네 자리에서 같은 문장**이 나오는지 확인한다

---

## 1. 왜 이 작업이 필요한가

중복확인(`GET /auth/availability`)은 **중복만 보는 것이 아니다.** `-883` 이 붙은 뒤로
서버는 세 가지 이유로 `available: false` 를 낸다.

| `reason` | 뜻 | 사용자가 해야 할 일 |
|---|---|---|
| `DUPLICATED` | 이미 쓰는 사람이 있다 | **다른 값** — 숫자를 붙이면 된다 |
| `IMPERSONATION` | 운영 주체로 오해할 수 있다 (`admin09`·`관리자`) | **다른 계열의 값** |
| `PROFANITY` | 쓸 수 없는 표현이 있다 | **다른 계열의 값** |

지금 FE 는 `available` 불린 하나만 읽고 셋을 전부 **"아이디, 이미 사용 중이에요."** 로 그린다.

🔴 **이 문구가 사용자를 잘못된 방향으로 보낸다.** "이미 사용 중" 은 *"남이 먼저 가져갔다"* 는
뜻이라 `admin` → `admin1` → `admin2` 를 시도하게 만든다. 그런데 사칭어 판정은 **접두사
일치**라 `admin` 으로 시작하는 값은 전부 막힌다. 사용자는 몇 번을 눌러도 같은 문구를 보면서
왜 안 되는지 알 수 없다.

아이디 칸은 특히 이 경로밖에 없다 — FE 에 아이디용 금칙어 검사가 아예 없어서
(`validateSignupInformation` 은 길이·영숫자만 본다) `admin` 은 반드시 서버까지 갔다가
"이미 사용 중" 으로 돌아온다.

## 2. 현재 상태

### 2-1. 이름 거절 문구가 나올 수 있는 네 자리

| # | 자리 | 지금 문구의 출처 | 사유별로 갈리는가 |
|---|---|---|---|
| 1 | 가입 폼 즉시검사 (닉네임) | `signupInformationValidation.ts` `validateNickname` | 사칭어 문구 1개만 있음. **BE 문장과 이미 글자까지 같다** |
| 2 | **중복확인 버튼** | `SignupInformationStep.tsx` `getAvailabilityMessage` | ❌ 전부 "이미 사용 중이에요" |
| 3 | 제출 실패 (4단계) | `SignupSubmitStep.tsx` `FAILURE_BY_CODE` | ❌ `USER_NAME_NOT_ALLOWED` 항목 자체가 없음 → 폴백 "가입을 완료하지 못했어요." |
| 4 | 내 정보 수정 | 서버 `message` 를 `toErrorMessage` 로 그대로 | ✅ 이미 맞다 |

> ⚠️ **1번은 "입력과 동시에" 뜨지 않는다.** `handleChange` 는 오류를 *지우기만* 하고,
> 문구가 실제로 뜨는 시점은 **중복확인 버튼**을 누를 때와 **다음 버튼**을 누를 때다.
> 즉 지금 화면에서 사용자가 이름 거절을 만나는 통로는 사실상 2번 하나다.

### 2-2. 중복확인 버튼이 지금 하는 일

```
[중복 확인] 클릭
  └ ① validateSignupInformation(values)[field]   ← 로컬. 길이·영숫자·닉네임 금칙어(완전일치 6개)
       걸리면 → 그 칸에 오류 + 포커스, 서버에 가지 않음
  └ ② authAdapter.checkAvailability(field, value)  ← 서버
       BE 는 findNameViolation() 을 먼저 보고, 통과하면 DB UNIQUE 를 본다
  └ ③ available ? 'available' : 'unavailable'      ← reason 을 버린다  ⬅ 여기가 문제
```

- 아이디 `admin` → ①통과 → ②`{available:false, reason:'IMPERSONATION'}` → ③ **"아이디, 이미 사용 중이에요."**
- 닉네임 `admin` → ①에서 걸림 → **"운영자로 오해할 수 있는 닉네임이에요…"** (서버에 가지 않음)
- 닉네임 `admin1` → ①통과(완전일치라 안 걸림) → ② `IMPERSONATION` → ③ **"이미 사용 중이에요."**

### 2-3. 값이 지나가는 경로

```
SignupInformationStep.tsx        getAvailabilityMessage(field, status)
        ↓                        AvailabilityState { status, checkedValue }
adapters/authAdapter (싱글턴)
        ↓
authAdapterPort.ts               checkAvailability(...): Promise<boolean>   ⬅ reason 이 들어올 자리가 없다
   ├ httpAuthAdapter  → api/authApi.ts  parseAvailability(): boolean        ⬅ reason 을 버린다
   └ mockAuthAdapter  → findByField() 로 씨앗 중복만 흉내
```

**`boolean` 이 포트 타입이라 사유가 화면까지 올 방법이 없다.** 이 한 줄이 이번 작업의 몸통이다.

### 2-4. 정본은 BE 에 있다

`be/src/common/moderation/restricted-name.ts` 의 `MESSAGES` 가 네 문장을 들고 있다.

| | `IMPERSONATION` | `PROFANITY` |
|---|---|---|
| 아이디 | 운영자로 오해할 수 있는 아이디예요. 다른 아이디를 입력해 주세요. | 아이디에 쓸 수 없는 표현이 있어요. 다른 아이디를 입력해 주세요. |
| 닉네임 | 운영자로 오해할 수 있는 닉네임이에요. 다른 닉네임을 입력해 주세요. | 닉네임에 쓸 수 없는 표현이 있어요. 다른 닉네임을 입력해 주세요. |

⚠️ **중복확인 응답에는 `message` 가 없다** — `{ available, reason }` 뿐이다. 그래서 2번 자리는
FE 가 문장을 직접 들고 있어야 하고, 그 문장이 위 표와 **글자까지 같아야** 한다.
(3·4번은 400 응답의 `message` 를 그대로 그리므로 저절로 같다.)

---

## 3. 무엇을 할 것인가

### 3-1. `fe/src/features/auth/model/types.ts`

```ts
export const AVAILABILITY_REASONS = ['DUPLICATED', 'IMPERSONATION', 'PROFANITY'] as const
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[number]

export type AvailabilityResult = {
  available: boolean
  reason: AvailabilityReason | null
}
```

`AUTH_ERROR_CODES` 에 `USER_NAME_NOT_ALLOWED: 'USER_NAME_NOT_ALLOWED'` 를 더한다.

### 3-2. `fe/src/features/auth/api/authApi.ts`

`parseAvailability` 가 `boolean` 대신 `AvailabilityResult` 를 돌려준다.

**🔴 모르는 `reason` 문자열은 던지지 않고 `null` 로 떨어뜨린다.**

두 갈래가 있다.

| 방식 | BE 가 사유를 하나 더 늘리면 |
|---|---|
| 엄격 — 모르는 값에 `TypeError` | 중복확인이 **오류 상태**가 된다. "중복 확인에 실패했어요" 만 뜨고 사용자는 이유를 못 본다 |
| 느슨 — 모르는 값은 `null` | 아래 폴백 문장이 뜬다. **"쓸 수 없다" 는 사실은 전달된다** |

느슨한 쪽을 쓴다. `available: false` 는 이미 확실한 정보이고, 사유를 못 읽었다고 그것까지
버릴 이유가 없다. `reason` 키가 아예 없는 배포(=`-883` 이전)도 같은 경로로 받는다.

### 3-3. 문구 표 — `signupInformationValidation.ts`

BE `MESSAGES` 를 그대로 옮긴 표를 **한 벌만** 둔다.

```ts
export const NAME_REJECTION_MESSAGES: Record<'IMPERSONATION' | 'PROFANITY', Record<AvailabilityField, string>>
export const NAME_UNAVAILABLE_FALLBACK: Record<AvailabilityField, string>
```

- 두는 곳: `signupInformationValidation.ts`. **사칭어 닉네임 문장이 이미 거기 있다**
  (`validateNickname`). 표를 다른 파일에 만들면 같은 한국어 문장이 FE 안에 두 벌이 되고,
  이 티켓이 고치려는 것과 같은 종류의 어긋남이 생긴다. `validateNickname` 이 표를 쓰게 바꾼다.
- 폴백 문장(위 3-2): `사용할 수 없는 아이디예요. 다른 아이디를 입력해 주세요.` /
  `사용할 수 없는 닉네임이에요. 다른 닉네임을 입력해 주세요.`
  **BE 에 없는 문장이라 대조 대상이 아니다** — 서버가 모르는 사유를 보냈을 때만 쓴다.

> ⚠️ 조사 때문에 `${label}` 틀을 쓰지 않고 네 문장을 그대로 적는다. BE 가 같은 이유로
> 그렇게 했다 (`다른 닉네임를` 이 실제로 나왔던 자리다).

### 3-4. 어댑터 3종

| 파일 | 변경 |
|---|---|
| `adapters/authAdapterPort.ts` | 반환 타입 `Promise<boolean>` → `Promise<AvailabilityResult>` |
| `adapters/httpAuthAdapter.ts` | 반환 타입만 (본문은 `authApi` 위임 그대로) |
| `adapters/mockAuthAdapter.ts` | **BE 와 같은 순서** — 사칭어·욕설을 먼저 보고, 통과하면 씨앗 중복 조회 |

목업이 사유를 내야 하는 이유: `.env` 가 `mock` 인 채로 개발하므로, 목업이 `DUPLICATED` 만
내면 **새로 만든 분기를 화면에서 한 번도 볼 수 없다.**

**목업은 BE 규칙을 재현하지 않는다. 씨앗 값만 매핑한다.**

```ts
const MOCK_NAME_VIOLATIONS: Record<string, AvailabilityReason> = {
  admin: 'IMPERSONATION',
  관리자: 'IMPERSONATION',
  운영자: 'IMPERSONATION',
  tlqkf: 'PROFANITY',   // 한글 자판 영타. BE 보완 패턴에 실제로 있는 값이다
}
```

- BE 의 접두사 목록(9개)·욕설 사전을 FE 로 옮기면 **두 번째 정본이 생긴다.** 규칙 판정은
  서버 일이고, 목업은 화면 분기를 눈으로 보기 위한 장치다.
- `tlqkf` 를 쓴 것은 FE 소스에 한국어 욕설을 적지 않으려는 것이다.
- 목업 씨앗에 이미 `loginId: 'admin'` · `nickname: '운영자'` 유저가 있다. 지금은 그 둘이
  `DUPLICATED` 로 나오는데, BE 는 사칭어를 먼저 보므로 **순서를 맞추면 `IMPERSONATION` 이 된다.**

### 3-5. `components/SignupInformationStep.tsx`

- `AvailabilityState` 에 `reason: AvailabilityReason | null` 추가
- `getAvailabilityMessage(field, status, reason)` — `unavailable` 을 사유로 가른다
- `getAvailabilitySubmitError(field, status, reason)` — 같은 분기. **다음 버튼으로 막혔을 때도
  같은 문장이 나와야 한다**
- `handleAvailabilityCheck` 가 `result.reason` 을 상태에 담는다
- **버튼 이름 `중복 확인` → `중복 확인 및 검증`** (사용자 결정, 2026-09-22). 버튼이 실제로
  중복만 보는 것이 아니라는 사실을 이름이 말하게 한다

> ⚠️ **안내 문구 네 줄의 "중복 확인" 은 그대로 둔다** (`중복 확인이 필요해요` ·
> `중복 확인이 진행 중이에요` · `중복 확인에 실패했어요` · `중복 확인을 완료해 주세요`).
> `중복 확인 및 검증이 필요해요` 는 읽기 나쁘고, 문구 재설계는 요청 범위 밖이다.
> 버튼 이름과 안내 문구가 한 글자 어긋나는 것은 **알고 남기는 것**이며 결과 문서에 적는다.

### 3-6. `components/SignupSubmitStep.tsx`

`USER_NAME_NOT_ALLOWED` 를 `FAILURE_BY_CODE` 에 넣되 **문구는 서버 것을 쓴다.**

```ts
const FAILURE_BY_CODE: Record<string, { message?: string; retryAt?: ... }> = {
  …
  [AUTH_ERROR_CODES.USER_NAME_NOT_ALLOWED]: { retryAt: 'information' },
}
```

- 이 코드 하나에 **네 문장**이 매달려 있다 (아이디/닉네임 × 사칭/욕설). 고정 문구를 적으면
  넷 중 셋이 틀린다. 그래서 `message` 를 비우고 `toErrorView(cause, …).message` 가
  서버 문장을 그대로 쓰게 둔다.
- `retryAt: 'information'` 은 그대로 살아 **"정보 입력으로 돌아가기"** 버튼이 붙는다.
- `toSubmitFailure` 를 `known?.message ?? 서버/폴백` 모양으로 한 줄 바꾼다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 타입·린트 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` **각각 한 번** |
| 2. 중복확인 — 사칭 | 목업 dev 서버. 아이디 `admin` 입력 → 중복확인 → **"운영자로 오해할 수 있는 아이디예요. 다른 아이디를 입력해 주세요."** |
| 3. 중복확인 — 욕설 | 아이디 `tlqkf` → 중복확인 → **"아이디에 쓸 수 없는 표현이 있어요…"** |
| 4. 중복확인 — 중복 | 아이디 `yebin`(씨앗) → 중복확인 → **"아이디, 이미 사용 중이에요."** (기존 문구 유지) |
| 5. 다음 버튼 | 중복확인 없이 `admin` 으로 다음 → 2번과 **같은 문장** |
| 6. 닉네임 즉시검사 | 닉네임 `admin` → 중복확인/다음 → BE `MESSAGES` 와 글자 대조 |
| 7. 제출 실패 | 목업으로는 재현 불가(3-6 은 400 경로다) — **코드로만 확인하고 결과 문서에 "못 돌린 검증" 으로 적는다** |
| 8. 문장 대조 | `be/.../restricted-name.ts` 의 `MESSAGES` 4문장을 FE 표와 한 글자씩 대조 |
| 9. 빌드 | 라우팅·env 를 건드리지 않으므로 `fe:build` 는 돌리지 않는다 |

## 5. 하지 않을 것

- **아이디 칸에 FE 금칙어 검사를 새로 넣지 않는다.** 티켓 완료 기준에 없고, 넣으면 BE 접두사
  목록을 FE 로 복사해야 한다 — 두 번째 정본이 생긴다. 아이디는 중복확인·제출로 잡는다.
- **`FORBIDDEN_NICKNAMES` 목록을 BE 와 맞추지 않는다.** 지금 FE 는 완전일치 6개, BE 는
  접두사 9 + 완전일치 3 이라 `admin1` 같은 값이 FE 를 그냥 통과한다. 통과해도 서버가 잡고,
  이제 **문구가 제대로 뜬다** — 이 티켓이 고치는 것이 바로 그 자리다. 목록 정합은 별건이다.
- 내 정보 수정(4번 자리) 코드는 손대지 않는다. 이미 서버 `message` 를 그대로 그린다.
- `AvailabilityStatus` 를 사유별 상태로 쪼개지 않는다. 상태는 그대로 `unavailable` 하나이고
  사유는 곁다리 값이다.

## 6. 결정된 것 (2026-09-22, 사용자)

1. **문구는 BE 4문장을 글자까지 그대로 쓴다.**
   "중복이면 *이미 사용 중*, 나머지는 전부 *사용할 수 없는 아이디예요* 로 뭉치자" 는 안이
   나왔으나 접었다. 제출 실패·내 정보 수정 두 자리는 **서버 `message` 를 그대로 그리므로
   FE 가 바꿀 수 없고**(BE 는 다른 팀원 영역), 중복확인만 짧게 쓰면 같은 거절이 어디서
   걸리냐에 따라 문장이 갈린다 — 완료 기준 4번이 바로 깨진다. 더해서
   *"운영자로 오해할 수 있는"* 은 **`admin1` 도 막힌다는 사실을 문장이 알려 준다.**
   이 티켓이 잡으려던 반복이 정확히 그것이다.
2. **버튼 이름은 `중복 확인 및 검증`.** (3-5 참고)

### 폴백 문장을 새로 만드는 것에 대해

`NAME_UNAVAILABLE_FALLBACK` 두 문장은 **BE 에 없는 문장**이라 "글자까지 같은 문장" 규칙의
예외다. 그래도 둔다 — 없으면 BE 가 사유를 하나 더 늘리는 날 중복확인이 오류 상태로 죽는다.
서버가 오늘 보내는 세 사유에는 **절대 쓰이지 않는다.**

### 목업 욕설 씨앗에 `tlqkf` 를 쓰는 것에 대해

다른 표식(`mock-profanity` 등)을 쓰면 FE 소스가 더 깨끗하지만, 실제 BE 판정과 달라
"목업에서 되는 값이 실서버에서 안 된다" 가 된다. `tlqkf` 는 BE 보완 패턴에 실제로 있는
값이고, FE 소스에 한국어 욕설을 적지 않아도 된다.
