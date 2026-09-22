# [FE] 아이디·닉네임 거절 사유별 안내 문구 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-884](https://ssafy.atlassian.net/browse/S15P21A503-884) |
| 브랜치 | `feature/S15P21A503-884-name-rejection-message` |
| 계획서 | [`docs/plan/frontend/S15P21A503-884-name-rejection-message.md`](../../plan/frontend/S15P21A503-884-name-rejection-message.md) |
| 연관 | [S15P21A503-883](https://ssafy.atlassian.net/browse/S15P21A503-883) (BE, 완료) |

**한 줄 결과** — 중복 확인이 `reason` 을 받아 **왜 막혔는지**를 말하게 했다. 사용 금지어가
"이미 사용 중이에요" 로 뭉개지던 것이 BE 와 글자까지 같은 문장으로 갈린다. 버튼 이름도
`중복 확인 및 검증` 으로 바꿔 버튼이 중복만 보는 것이 아님을 드러냈다.

---

## §0 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **중복 확인** | `GET /api/v1/auth/availability?field=&value=`. 가입 폼에서 버튼을 누를 때 도는 조회 |
| **`reason`** | 왜 거절했는지. `DUPLICATED`(남이 먼저 씀) · `IMPERSONATION`(운영 주체 사칭어) · `PROFANITY`(욕설) |
| **사칭어** | `admin`·`관리자` 처럼 운영진으로 오해할 수 있는 이름. **접두사 일치**라 `admin1`·`admin09` 도 함께 막힌다 |
| **어댑터** | 화면이 부르는 유일한 데이터 경계. `.env` 로 목업/HTTP 중 하나가 꽂힌다 |
| **`USER_NAME_NOT_ALLOWED`** | 사용 금지어에 대한 가입·수정 API 의 400 에러 코드 |

### 왜 문제였나

중복 확인은 이름 그대로 중복만 보지 않는다. **세 가지 이유**로 `available: false` 가 온다.
그런데 FE 는 `available` 불린 하나만 읽고 셋을 전부 이렇게 그렸다:

> 아이디, 이미 사용 중이에요.

🔴 **이 문장이 사용자를 잘못된 방향으로 보낸다.** "이미 사용 중" 은 *"남이 먼저 가져갔다"*
로 읽혀서 `admin` → `admin1` → `admin2` 를 시도하게 만든다. 그런데 사칭어는 접두사 일치라
**`admin` 으로 시작하는 값은 전부 막힌다.** 몇 번을 눌러도 같은 문구만 보인다.

아이디 칸은 특히 이 경로밖에 없었다 — FE 에 아이디용 금칙어 검사가 아예 없어서
(`validateSignupInformation` 은 길이·영숫자만 본다) `admin` 은 반드시 서버까지 갔다가
"이미 사용 중" 으로 돌아왔다.

---

## §1 구조 — 무엇이 어디에 생겼나

### 1-1. 값이 흐르는 길

`reason` 이 서버에서 화면까지 닿으려면 **네 층을 전부 지나야 한다.** 예전에는 포트 타입이
`Promise<boolean>` 이라 두 번째 층에서 값이 잘렸다.

```
  서버  { available: false, reason: 'IMPERSONATION' }
   │
   ▼  api/authApi.ts            parseAvailability()   ← 모르는 reason 은 null 로 떨어뜨린다
   │                            AvailabilityResult
   ▼  adapters/authAdapterPort  Promise<AvailabilityResult>   ← 전에는 Promise<boolean> (여기서 잘렸다)
   │    ├ httpAuthAdapter       그대로 위임
   │    └ mockAuthAdapter       씨앗으로 흉내 (같은 파서를 거친다)
   │
   ▼  components/SignupInformationStep.tsx
        AvailabilityState { status, checkedValue, reason }
        getAvailabilityMessage(field, status, reason)   → 화면 문장
```

### 1-2. 이름 거절 문구가 나오는 자리는 넷, 출처는 둘

| # | 자리 | 문장 출처 | 이번에 바뀌었나 |
|---|---|---|---|
| 1 | 가입 폼 즉시검사 (닉네임) | `NAME_REJECTION_MESSAGES` | 표를 쓰도록 바꿈. **문장은 그대로** |
| 2 | 중복 확인 버튼 | `NAME_REJECTION_MESSAGES` | ✅ **여기가 이번 작업의 몸통** |
| 3 | 가입 제출 실패 (400) | **서버 `message`** | `retryAt` 만 추가 |
| 4 | 내 정보 수정 (400) | **서버 `message`** | 손대지 않음 |

중복 확인 응답에는 `message` 가 없다 (`{ available, reason }` 뿐). 그래서 1·2 번은 FE 가
문장을 직접 들고 있어야 하고, 그 문장이 BE `MESSAGES` 와 **글자까지 같아야** 한다.

### 1-3. 바뀐 파일

```
fe/src/features/auth/
├─ model/types.ts                        + AVAILABILITY_REASONS · AvailabilityReason
│                                         + AvailabilityResult
│                                         + AUTH_ERROR_CODES.USER_NAME_NOT_ALLOWED
├─ api/authApi.ts                        parseAvailability 가 reason 을 같이 읽는다
├─ adapters/
│  ├─ authAdapterPort.ts                 반환 타입 boolean → AvailabilityResult
│  ├─ httpAuthAdapter.ts                 반환 타입만
│  └─ mockAuthAdapter.ts                 + MOCK_NAME_VIOLATIONS (사칭·욕설을 중복보다 먼저)
└─ components/
   ├─ signupInformationValidation.ts     + NAME_REJECTION_MESSAGES (BE MESSAGES 사본)
   │                                     + NAME_UNAVAILABLE_FALLBACK
   ├─ SignupInformationStep.tsx          문구 분기 · 버튼 이름 · 중복 줄 제거
   └─ SignupSubmitStep.tsx               FAILURE_BY_CODE 에 USER_NAME_NOT_ALLOWED
```

feature 배럴(`index.ts`)은 건드리지 않았다 — 새 타입을 feature 밖에서 쓰는 곳이 없다.

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `model/types.ts` — 사유를 타입으로 세운다

```ts
export const AVAILABILITY_REASONS = ['DUPLICATED', 'IMPERSONATION', 'PROFANITY'] as const
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[number]

export type AvailabilityResult = {
  available: boolean
  reason: AvailabilityReason | null
}
```

**배열을 먼저 두고 타입을 파생시켰다.** 타입만 두면 런타임 검증(`parseAvailability`)이 목록을
손으로 한 벌 더 적게 되고, 사유가 늘 때 한쪽만 고쳐도 컴파일이 통과한다. BE 가 같은 이유로
`NAME_VIOLATIONS` 배열을 정본으로 삼았다.

`AUTH_ERROR_CODES` 에는 `USER_NAME_NOT_ALLOWED` 를 더했다.

### 2-2. `api/authApi.ts` — 모르는 사유는 버리지 않고 `null` 로 떨어뜨린다

```ts
export function parseAvailability(value: unknown): AvailabilityResult {
  if (!isRecord(value) || typeof value.available !== 'boolean') {
    throw new TypeError('중복 확인 응답 형식이 올바르지 않습니다.')
  }
  return {
    available: value.available,
    reason: isAvailabilityReason(value.reason) ? value.reason : null,
  }
}
```

🔴 **이 파일의 다른 파서와 방침이 다르다.** `parsePredictionEvent` 의 `isStatus` 는 모르는
값에 `TypeError` 를 던지는데, 여기서 같은 방식을 쓰면 BE 가 사유를 하나 더 늘리는 날
**중복 확인이 통째로 오류 상태**가 된다 — 화면에는 "중복 확인에 실패했어요" 만 뜨고
사용자는 왜 막혔는지 영영 못 본다.

`available: false` 라는 사실 자체는 확실하다. 사유를 못 읽었다고 **그것까지 버릴 이유가
없다.** `reason` 키가 아예 없는 배포(`-883` 이전)도 같은 경로로 들어온다.

### 2-3. `signupInformationValidation.ts` — 문장 한 벌

BE `restricted-name.ts` 의 `MESSAGES` 를 그대로 옮긴 표를 **한 곳에만** 둔다.

```ts
export const NAME_REJECTION_MESSAGES = {
  IMPERSONATION: {
    loginId: '운영자로 오해할 수 있는 아이디예요. 다른 아이디를 입력해 주세요.',
    nickname: '운영자로 오해할 수 있는 닉네임이에요. 다른 닉네임을 입력해 주세요.',
  },
  PROFANITY: {
    loginId: '아이디에 쓸 수 없는 표현이 있어요. 다른 아이디를 입력해 주세요.',
    nickname: '닉네임에 쓸 수 없는 표현이 있어요. 다른 닉네임을 입력해 주세요.',
  },
}
```

**이 파일에 둔 이유**: 사칭어 닉네임 문장이 이미 여기 있었다(`validateNickname` 안에 리터럴로
박혀 있었다). 표를 다른 파일에 만들면 같은 한국어 문장이 FE 안에 두 벌이 되고, **이 티켓이
고치려는 것과 같은 종류의 어긋남**이 생긴다. `validateNickname` 이 표를 쓰도록 바꿨다.

**틀(`${label}`)을 쓰지 않고 네 문장을 그대로 적었다.** 한국어 조사가 받침에 따라 갈려서
틀 하나로는 한쪽이 반드시 깨진다 — BE 에서 실제로 `다른 ${label}를` 이 **`닉네임를`** 을
만들었던 자리다.

| | 받침 | 조사 |
|---|---|---|
| 아이디 | 없음 | …아이디**예요** · 다른 아이디**를** |
| 닉네임 | 있음 | …닉네임**이에요** · 다른 닉네임**을** |

폴백 두 문장도 여기 있다.

```ts
export const NAME_UNAVAILABLE_FALLBACK = {
  loginId: '사용할 수 없는 아이디예요. 다른 아이디를 입력해 주세요.',
  nickname: '사용할 수 없는 닉네임이에요. 다른 닉네임을 입력해 주세요.',
}
```

⚠️ **BE 에 없는 문장이라 위 표와 달리 대조 대상이 아니다.** 서버가 오늘 보내는 세 사유에는
절대 쓰이지 않는다. 2-2 에서 사유를 못 읽었을 때만 쓴다.

### 2-4. `mockAuthAdapter.ts` — 판정이 아니라 씨앗

```ts
const MOCK_NAME_VIOLATIONS: Record<string, AvailabilityReason> = {
  admin: 'IMPERSONATION',
  관리자: 'IMPERSONATION',
  운영자: 'IMPERSONATION',
  tlqkf: 'PROFANITY',
}
```

**BE 규칙을 재현하지 않는다.** 실제 판정은 접두사 9개 + 완전일치 3개 + 욕설 사전인데, 그
목록을 FE 로 옮기면 **정본이 둘이 되고** 어긋나는 날 "목업에서는 되는데 실서버에서 안 되는"
값이 생긴다. 판정은 서버 일이다.

그렇다고 목업이 아무것도 안 하면 `.env` 가 `mock` 인 채로는 새 분기를 **화면에서 한 번도 볼
수 없다.** 그래서 최소한만 둔다.

- `tlqkf` 는 한글 자판을 안 바꾸고 친 영타다. **BE 보완 패턴에 실제로 있는 값**이라 실서버
  에서도 같은 판정이 나오고, FE 소스에 한국어 욕설을 적지 않아도 된다.
- 순서를 **사용 금지어 → 중복**으로 뒀다. 서버 `AuthService.checkAvailability` 와 같은 순서다.
  씨앗에 `loginId: 'admin'` · `nickname: '운영자'` 유저가 있어서, 순서를 뒤집으면 목업만
  `DUPLICATED` 를 내고 실서버는 `IMPERSONATION` 을 내는 차이가 생긴다.

### 2-5. `SignupInformationStep.tsx`

**문구 분기** — `unavailable` 하나를 사유로 가른다. 상태는 쪼개지 않았다. 화면이 할 일(그 칸
으로 돌아가 고쳐라)이 셋 다 같기 때문이다.

```ts
function nameRejectionMessage(field, reason) {
  if (reason === 'DUPLICATED') return `${AVAILABILITY_LABELS[field]}, 이미 사용 중이에요.`
  if (reason === null) return NAME_UNAVAILABLE_FALLBACK[field]
  return NAME_REJECTION_MESSAGES[reason][field]
}
```

중복 문구는 **기존 문장을 그대로 뒀다** — 그 경우에는 맞는 말이고, 실제로 다른 값을 고르면
풀린다. `getAvailabilityMessage`(확인 결과 줄)와 `getAvailabilitySubmitError`([서명] 을 눌러
막혔을 때)가 **둘 다 이 함수를 부른다.** 두 자리가 어긋날 수 없다.

**버튼 이름** `중복 확인` → `중복 확인 및 검증`. 버튼이 중복만 보는 것이 아니라는 사실을
이름이 말하게 한다.

**같은 문장이 두 줄로 겹치던 것을 없앴다.** 거절 상태에서 [서명] 을 누르면 확인 결과 줄과
오류 줄이 **같은 문장**을 내서 두 줄이 겹쳤다. 전에는 `아이디, 이미 사용 중이에요.` 한
줄짜리라 눈에 덜 띄었는데, 사유별 문구는 두 배 길어서 375px 에서 **같은 빨간 문장이 네 줄**
깔렸다. 내 변경으로 나빠진 자리라 함께 고쳤다.

```tsx
const showError = error !== undefined && error !== availabilityMessage
```

- 오류 줄만 안 그리고 **`nextErrors` 는 그대로 둔다** — 그 값이 제출 차단과 포커스 이동을
  담당하므로, 비우면 거절된 아이디로 다음 단계에 넘어간다.
- `aria-describedby` 도 같은 조건을 쓴다. `aria-invalid` 는 `error` 기준 그대로다 — 줄을 안
  그려도 칸이 잘못된 것은 사실이다.

### 2-6. `SignupSubmitStep.tsx` — 문구를 적지 않는다

```ts
type FailureRule = Partial<SubmitFailure>

const FAILURE_BY_CODE: Record<string, FailureRule> = {
  …
  [AUTH_ERROR_CODES.USER_NAME_NOT_ALLOWED]: { retryAt: 'information' },
}

function toSubmitFailure(cause: unknown): SubmitFailure {
  const known = cause instanceof ApiError ? FAILURE_BY_CODE[cause.code] : undefined
  const view = toErrorView(cause, '가입을 완료하지 못했어요.')
  const message = known?.message ?? view.message
  return known?.retryAt === undefined ? { message } : { message, retryAt: known.retryAt }
}
```

🔴 **이 코드 하나에 네 문장이 매달려 있다** — 아이디/닉네임 × 사칭어/욕설. 고정 문구를
적으면 **넷 중 셋이 틀린다.** 그래서 `message` 를 비우고 서버 문장이 그대로 오게 뒀다.
`retryAt: 'information'` 은 살아서 **"정보 입력으로 돌아가기"** 버튼이 붙는다.

중복 확인에서 걸렀으면 여기까지 오지 않는다. **API 를 직접 불러 제출한 경우**의 경로다.

---

## §3 검증 결과

### 3-1. 명령

```bash
pnpm --filter fe typecheck   # tsc -b        → 통과
pnpm --filter fe lint        # oxlint        → 통과
```

`pnpm fe:build` 는 돌리지 않았다 — 라우팅·Vite 설정·tsconfig·환경 변수를 건드리지 않았다.

### 3-2. 문장 대조 — BE 와 글자까지 같은지

```bash
diff <(grep -ohE "'(운영자로|아이디에|닉네임에)[^']*'" be/src/common/moderation/restricted-name.ts | sort) \
     <(grep -ohE "'(운영자로|아이디에|닉네임에)[^']*'" fe/src/features/auth/components/signupInformationValidation.ts | sort)
```

→ **차이 없음.** 네 문장 모두 일치.

### 3-3. 화면 (목업 어댑터, dev 서버)

지갑 단계는 `window.ethereum` 을 stub 으로 세워 통과했다 (chainId `0x7a69`).

| 입력 | 뜬 문장 | 결과 |
|---|---|---|
| 아이디 `admin` → [중복 확인 및 검증] | 운영자로 오해할 수 있는 아이디예요. 다른 아이디를 입력해 주세요. | ✅ |
| 아이디 `tlqkf` → [중복 확인 및 검증] | 아이디에 쓸 수 없는 표현이 있어요. 다른 아이디를 입력해 주세요. | ✅ |
| 아이디 `yebin`(씨앗) → [중복 확인 및 검증] | 아이디, 이미 사용 중이에요. | ✅ 기존 문구 유지 |
| 닉네임 `admin` → 즉시검사 | 운영자로 오해할 수 있는 닉네임이에요. 다른 닉네임을 입력해 주세요. | ✅ |
| `admin` 거절 상태에서 [서명] | 확인 결과 줄과 **같은 문장**, 중복 줄 없음 | ✅ |

[서명] 을 눌렀을 때의 DOM 확인:

```
stillOnInformationStep : true                 ← 제출이 막혔다
focused                : "signup-loginId"     ← 그 칸으로 포커스가 갔다
loginIdError           : null                 ← 중복 줄 안 그림
loginIdAvailability    : "운영자로 오해할 수 있는 아이디예요. …"
loginIdAriaInvalid     : "true"               ← 칸은 여전히 invalid
describedBy            : "…-description …-availability"   ← 없는 id 를 안 가리킨다
```

### 3-4. 반응형 (375px)

```
viewport 375 · inputWidth 150 · buttonWidth 135 · horizontalScroll false
```

가로 스크롤은 생기지 않는다. 다만 **버튼이 길어진 만큼 입력칸이 좁아졌다** — 아래 §4 참고.

---

## §4 아직 안 끝난 것 / 남은 위험

### 4-1. 실행하지 못한 검증

- 🔴 **제출 실패(§2-6) 경로는 화면에서 못 돌렸다.** 400 `USER_NAME_NOT_ALLOWED` 는 실서버만
  내고 목업 `signUp` 에는 사용 금지어 판정이 없다. **코드로만 확인했다.** BE 를 붙이는 날
  `admin` 으로 4단계까지 가서 확인해야 한다.
- **내 정보 수정(자리 4)도 같은 이유로 못 돌렸다.** 코드를 손대지 않았고 서버 `message` 를
  그대로 그리므로 논리상 일치한다.
- 목업의 `IMPERSONATION` 판정은 **완전 일치 3개**뿐이라, `admin1`·`admin09` 는 목업에서
  `사용할 수 있어요` 로 나온다. 실서버에서는 막힌다. **의도한 차이**다 (§2-4).

### 4-2. 알고 남긴 것

- **버튼 이름과 안내 문구가 한 글자 어긋난다.** 버튼은 `중복 확인 및 검증` 인데 안내 문구
  네 줄은 여전히 `중복 확인이 필요해요` · `중복 확인이 진행 중이에요` ·
  `중복 확인에 실패했어요` · `중복 확인을 완료해 주세요` 라고 말한다.
  `중복 확인 및 검증이 필요해요` 는 읽기 나빠서 그대로 뒀다. 문구 재설계는 요청 범위 밖이다.
- **375px 에서 입력칸이 150px 로 좁아졌다.** 전(`중복 확인`, 버튼 ~85px)보다 약 50px 줄었다.
  아이디는 최대 20자인데 한 번에 ~10자만 보인다. 가로 스크롤은 없고 입력·검증에 문제는
  없지만, 좁다고 느껴지면 버튼을 입력칸 아래로 내리는 것을 고려한다.

### 4-3. 다음에 손대는 사람이 알아야 할 것

- 🔴 **`NAME_REJECTION_MESSAGES` 를 고치면 BE `restricted-name.ts` 의 `MESSAGES` 도 같이
  고쳐야 한다.** 한쪽만 바꾸면 §1-2 의 두 출처가 갈려서, 같은 거절인데 **어디서 걸리냐에
  따라 다른 문장**이 뜬다. §3-2 의 `diff` 명령이 그것을 잡는 장치다.
- **FE `FORBIDDEN_NICKNAMES`(완전일치 6개)와 BE 목록(접두사 9 + 완전일치 3)은 여전히 다르다.**
  이번에 맞추지 않았다 — 통과해도 서버가 잡고, **이제 문구가 제대로 뜬다.** 목록 정합은 별건.
- **아이디 칸에는 FE 금칙어 검사가 여전히 없다.** 넣으려면 BE 접두사 목록을 FE 로 복사해야
  해서 정본이 둘이 된다. 아이디는 중복 확인·제출로 잡는 구조를 유지한다.
