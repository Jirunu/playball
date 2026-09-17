# [S15P21A503-726] 회원가입 첫 단계로 약관·개인정보 동의 화면 추가 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-726](https://ssafy.atlassian.net/browse/S15P21A503-726) |
| **브랜치** | `feature/S15P21A503-726-signup-consent` (기준은 §0 참고) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) [DEV] 0.1 유저가 회원가입한다 |
| **레이블 · SP · 우선순위** | `FE` · 3 · **High** |
| **수정 버전** | 0.1.0 |

**완료 기준** (티켓 원문)

1. 가입 **첫 화면이 동의 단계**이고, 2종을 모두 동의해야 다음 단계로 넘어간다
2. **약관 본문을 그 화면에서 읽을 수 있다**
3. 동의 버전을 `@app/shared` 상수에서 읽어 가입 요청에 싣는다
4. `-722` 와 **같은 시점에 배포**한다

---

## 0. 🔴 브랜치 순서 — 이 티켓은 두 개 위에 서 있다

### 0-1. `CONSENT_VERSIONS` 는 아직 develop 에 없다

```
packages/shared/src/consents.ts   →  origin/develop        ❌ 없음
                                  →  -722 브랜치(MR !555)  ✅ 있음
```

**이 상수 없이는 타입체크가 통과할 수 없다.**

### 0-2. `-725`(MR !560)와 **같은 파일 네 개**를 고친다

```
fe/src/features/auth/model/types.ts
fe/src/features/auth/components/signupInformationFields.ts
fe/src/features/auth/components/SignupSubmitStep.tsx
fe/src/features/auth/components/SignupInformationStep.tsx
```

### 0-3. 그래서 이 순서를 제안한다

| 순서 | 무엇 | 왜 |
|---|---|---|
| ① | **MR !560(`-725`) 머지** | 파일 충돌을 없앤다 |
| ② | 이 브랜치를 develop 위로 다시 딴 뒤 **`-722` 브랜치를 병합** | `CONSENT_VERSIONS` 를 얻는다 |
| ③ | 구현·검증 | |
| ④ | **MR !555(`-722`) 머지** | |
| ⑤ | 이 브랜치를 develop 으로 리베이스 → **MR 머지** | MR 에 FE 커밋만 남는다 |

🔴 **④와 ⑤ 사이에는 dev 환경의 가입이 400 이다.** BE 가 동의 칸을 요구하는데 FE 가 아직
안 보내는 구간이다. **연달아 처리해야 한다.** `-722` 결과 문서가 적은 *"두 배포의 시점을
맞춘다"* 가 이 구간을 뜻한다.

> ⛔ **①이 끝나기 전에는 코드를 쓰지 않는다.** 계획서까지만 쓰고 멈춘다.

---

## 1. 왜 이 작업이 필요한가

가입 요청이 **이미 이메일·전화번호를 받고 있는데 동의를 받은 기록이 어디에도 없다.**
`-722` 가 `user_consents` 테이블과 가입 시 기록을 만들었고, **동의를 받는 화면이 없다.**

### 1-1. 🔴 동의를 불리언이 아니라 **"동의한 버전"** 으로 보낸다

```ts
// SignUpRequestDto — 둘 다 필수다. @IsOptional 이 없다
@IsIn([CONSENT_VERSIONS.TERMS_OF_SERVICE])
agreedTermsVersion!: string

@IsIn([CONSENT_VERSIONS.PRIVACY_COLLECTION])
agreedPrivacyVersion!: string
```

```ts
// packages/shared/src/consents.ts
export const CONSENT_VERSIONS = {
  TERMS_OF_SERVICE: '2026-09-17',
  PRIVACY_COLLECTION: '2026-09-17',
} as const satisfies Record<ConsentType, string>
```

BE 주석이 그 이유를 적어 두었다 — 불리언이면 **서버가 현재 버전을 찍게 되고**, *"FE 가
구버전 약관을 띄운 채 동의를 받았다"* 가 **신버전 동의로 기록된다.** 버전을 받으면 그 경우가
400 이다.

⇒ **FE 는 날짜를 손으로 적으면 안 된다.** `@app/shared` 에서 읽는다 (완료 기준 3).

### 1-2. 양방향으로 400 이다

| 순서 | 결과 |
|---|---|
| BE 먼저 배포 | 기존 FE 가 동의 칸을 안 보냄 → **필수 누락 400** |
| FE 먼저 배포 | 기존 BE DTO 에 없는 필드 → **`forbidNonWhitelisted` 400** |

어느 쪽이든 **가입이 통째로 멈춘다.** §0-3 의 순서가 이것 때문이다.

---

## 2. 현재 상태

### 2-1. 단계 기계는 이미 있다

```ts
// signupSteps.ts — 🔴 키 순서가 곧 화면 순서다
export const STEP_LABELS: Record<SignupStep, string> = {
  wallet: '지갑 연결',
  information: '정보 입력',
  signature: '서명',
  submit: '가입 완료',
}
export const SIGNUP_STEPS = Object.keys(STEP_LABELS) as SignupStep[]
```

`-603` 이 이 구조를 만들어 두어서 **한 칸을 앞에 붙이면 된다.** 왼쪽 기둥의 번호·지나온 단계
판정(`SIGNUP_STEPS.indexOf`)이 전부 이 배열에서 파생되므로 따라온다.

### 2-2. 약관 본문을 그릴 수단이 없다

`fe/package.json` 에 마크다운 렌더러가 **없다**. 본문은 마크다운이 아니라 **TSX 로 쓴다**
(§3-3).

### 2-3. 제출 경로는 `-725` 가 이미 손댔다

```tsx
// SignupSubmitStep.tsx (-725 이후)
const { passwordConfirmation: _pw, supportedTeam, ...account } = information
const team = toSupportedTeam(supportedTeam)
const supported = team === undefined ? {} : { supportedTeam: team }
await authAdapter.signUp({ ...account, ...supported, walletAddress, … })
```

동의 버전은 **여기에 두 줄을 더하는 것**이다.

---

## 3. 무엇을 할 것인가

### 3-1. 단계를 하나 앞에 붙인다 (완료 기준 1)

```ts
export type SignupStep = 'consent' | 'information' | 'wallet' | 'signature' | 'submit'

export const STEP_LABELS: Record<SignupStep, string> = {
  consent: '약관 동의',
  wallet: '지갑 연결',
  information: '정보 입력',
  signature: '서명',
  submit: '가입 완료',
}
```

`SignupFlow` 의 초기 단계를 `'consent'` 로 바꾸고 분기를 하나 더한다.

🔴 **지갑보다 앞이다.** 읽기도 전에 브라우저 확장을 열게 하지 않는다. `-603` 이 지갑을 맨
앞으로 옮긴 이유(새로고침이 입력값을 지운다)는 **동의 단계에 해당하지 않는다** — 체크박스
두 개라 잃을 것이 거의 없고, 지갑 단계에서 되돌아와도 같다.

### 3-2. 동의 상태는 `SignupFlow` 가 들고 있는다

```ts
const [hasAgreed, setHasAgreed] = useState(false)
```

**두 개를 따로 들지 않는다.** 둘 다 필수라 "하나만 동의" 는 다음으로 못 넘어가는 상태이고,
그 구분은 **동의 단계 안에서만** 의미가 있다. 밖으로 내보낼 값은 *"통과했는가"* 하나다.

### 3-3. 약관 본문은 **TSX 두 파일**로 둔다 (완료 기준 2)

```
fe/src/features/auth/legal/TermsOfServiceText.tsx
fe/src/features/auth/legal/PrivacyConsentText.tsx
```

**마크다운 의존성을 추가하지 않는다** (CLAUDE.md §3: *"기존 도구로 해결되면 새 의존성을
추가하지 않는다"*). 글을 TSX 로 쓰면 제목·목록·표가 **의미 있는 태그**로 나가고, 디자인
시스템 토큰을 그대로 쓸 수 있으며, 번들러가 별도 처리 없이 담는다.

화면에서는 **접을 수 있는 영역**에 둔다 — 두 글을 펼친 채로 두면 체크박스가 스크롤 한참
아래로 밀린다. `<details>`/`<summary>` 를 쓴다(브라우저 기본 동작, 접근성 포함).

🔴 **본문에 팀에서 채울 자리가 두 개 있다** — 개인정보 문의 담당자와 연락처. **비운 채로
머지하지 않는다.**

### 3-4. 🔴 버전을 상수에서 읽어 싣는다 (완료 기준 3)

```tsx
// SignupSubmitStep.tsx
import { CONSENT_VERSIONS } from '@app/shared'

await authAdapter.signUp({
  …,
  agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
  agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
})
```

**동의 여부를 이 자리로 들고 오지 않는다.** 동의 단계를 통과하지 못하면 제출 화면에 도달할
수 없으므로, 여기서 다시 확인하는 것은 **일어날 수 없는 상황에 대한 방어**다 (CLAUDE.md §2-2).

**본문과 상수가 같은 번들에 실리므로**, 보내는 버전은 늘 *사용자가 방금 읽은 글의 판*이다.
이것이 §1-1 이 막으려는 것을 실제로 막아 주는 구조다.

### 3-5. 타입

```ts
// SignUpRequest — 둘 다 필수다. optional 로 두지 않는다
agreedTermsVersion: string
agreedPrivacyVersion: string
```

`KboTeamCode` 처럼 좁히지 않는다. 값이 **상수에서 그대로** 오므로 좁혀서 얻을 것이 없고,
`CONSENT_VERSIONS` 의 타입이 이미 리터럴이다.

### 3-6. 목업

`signUp` 이 두 값을 받는지 확인만 한다 — 목업은 동의를 저장하지 않는다. **실서버와 달리
검증하지 않는 것을 주석에 적는다**(`-722` 의 `@IsIn` 이 진짜 관문이다).

### 3-7. 파일

| 파일 | 변경 |
|---|---|
| `features/auth/components/signupSteps.ts` | `consent` 단계 추가 (**맨 앞**) |
| `features/auth/components/SignupFlow.tsx` | 초기 단계 · 분기 · 동의 상태 |
| `features/auth/components/SignupConsentStep.tsx` | **신규** — 체크박스 2개 · 본문 |
| `features/auth/legal/TermsOfServiceText.tsx` | **신규** — 이용약관 본문 |
| `features/auth/legal/PrivacyConsentText.tsx` | **신규** — 개인정보 수집·이용 동의서 본문 |
| `features/auth/components/SignupSubmitStep.tsx` | 버전 두 칸을 싣는다 |
| `features/auth/model/types.ts` | `SignUpRequest` 에 두 칸 |

**BE 를 건드리지 않는다. `packages/shared` 도 건드리지 않는다** — `-722` 의 몫이다.

---

## 4. 검증

| # | 상황 | 기대 | 완료 기준 |
|---|---|---|---|
| 1 | `/signup` 진입 | **첫 화면이 약관 동의** · 왼쪽 기둥이 5단계 | 1 |
| 2 | 아무것도 동의 안 함 | 다음 버튼이 잠긴다 | 1 |
| 3 | 하나만 동의 | 여전히 잠긴다 | 1 |
| 4 | 둘 다 동의 | 지갑 연결로 넘어간다 | 1 |
| 5 | 각 약관 펼치기 | **본문이 보인다** · 팀 연락처가 채워져 있다 | 2 |
| 6 | 지갑 단계에서 되돌아오기 | 체크 상태가 남아 있다 | 회귀 |
| 7 | 가입 완료 | 성공한다 (목업) | — |
| 8 | 🔴 **요청 바디** | `agreedTermsVersion`·`agreedPrivacyVersion` 이 **`'2026-09-17'`** | 3 |
| 9 | 375px 폭 | 본문·체크박스가 안 깨진다 | 회귀 |
| 10 | 린트·타입체크·빌드 | 통과 · 번들에 약관 문구 존재 | — |
| 11 | **실서버 연동** | `-722` 머지 후 실제 가입 → `user_consents` 2행 | 4 |

**8번은 코드로 확정한다** — 목업이 요청을 만들지 않는다(`-652`·`-725` 와 같다). 상수를
그대로 싣는 두 줄이라 사슬이 짧다. **11번은 `-722` 머지 뒤 실서버에서만 확인된다.**

---

## 5. 하지 않을 것

- **`packages/shared` 를 건드리지 않는다.** `CONSENT_VERSIONS` 는 `-722` 의 것이다
- **마크다운 렌더러를 추가하지 않는다** (§3-3)
- **선택 동의(마케팅 수신 등)를 만들지 않는다.** `CONSENT_TYPES` 에 둘뿐이다
- **약관 전용 라우트(`/terms`·`/privacy`)를 만들지 않는다.** 가입 화면 안에서 읽는다 —
  담당자 결정. 나중에 푸터 링크가 필요해지면 그때 별도 티켓이다
- **동의 이력 조회 화면을 만들지 않는다**
- **기존 회원에게 재동의를 받지 않는다.** `-722` 가 *"기존 사용자는 백필하지 않는다"* 로
  정했다
- **제출 단계에서 동의를 다시 확인하지 않는다** (§3-4)

---

## 6. 열린 질문

1. 🔴 **개인정보 문의 담당자와 연락처** — 초안에 비워 둔 두 칸이다. **머지 전에 채워야
   한다.** 팀 공용 주소를 권한다
2. **약관 본문 최종 확인** — 앞서 드린 초안을 그대로 쓸지, 고칠 곳이 있는지. 본문이 바뀌면
   `CONSENT_VERSIONS` 도 함께 올려야 하고 그것은 **`-722` 의 MR 수정**이 된다. 오늘
   확정하면 `'2026-09-17'` 그대로 간다
3. **§0-3 의 머지 순서 동의 여부.** ④와 ⑤ 사이에 dev 가입이 잠깐 막힌다
