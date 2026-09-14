# [S15P21A503-124] 가입 완료 제출 작업 결과

- **티켓**: [S15P21A503-124](https://ssafy.atlassian.net/browse/S15P21A503-124) — `[FE] 가입 완료 제출 구현`
- **브랜치**: `feature/S15P21A503-124-signup-submit`
- **계획서**: [`docs/plan/frontend/S15P21A503-124-signup-submit.md`](../../plan/frontend/S15P21A503-124-signup-submit.md)
- **담당**: 임지영 (원래 이현우 담당, 인수)

**한 줄 결과**: 회원가입에 4단계(가입 완료)를 붙여, 1~3단계에서 모은 값을 한 번의 요청으로
제출하고 계정이 실제로 만들어진다. **에픽 0.1 의 마지막 구멍이 메워졌다.**

**완료 기준 달성**

| 티켓 완료 기준 | 결과 |
|---|---|
| 1. 지갑 검증 전에는 제출이 막힌다 | ✅ 검증 2 |
| 2. 세 실패가 서로 다른 문구로 표시된다 | ✅ 검증 4·5·6 |
| 3. 완료 화면에서 포인트와 마일리지가 0 으로 보인다 | ❌ **미충족.** `-130` 으로 이관 — §5-1 |

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **논스(nonce)** | 지갑 소유권 확인용 일회성 문구. 서버가 발급하고 **5분 뒤 만료**된다 |
| **체크섬 표기** | 지갑 주소의 대소문자를 섞어 오타를 검출할 수 있게 한 형식. 서버에는 소문자로 보낸다 |
| **EIP-1193** | 브라우저 지갑(MetaMask)이 웹페이지에 제공하는 표준 인터페이스. `window.ethereum` |

## 1. 왜 이 작업이 필요했나

**회원가입이 3단계에서 끝나고 계정이 만들어지지 않았다.**

```
SignupStep = 'information' | 'wallet' | 'signature'    ← 여기가 끝이었다
```

`SignupFlow` 는 값을 `useState` 에 담아 두기만 했고 **`POST /auth/sign-up` 을 보내는 코드가
없었다.** 화면에서 `signUp` 을 부르는 곳이 0곳이었다.

게다가 **3단계에 다음으로 가는 버튼조차 없었다.** 서명을 받고 나면 "지갑 연결로 돌아가기"
하나만 남아서, 사용자가 가입을 끝낼 방법이 아예 없었다.

어댑터·API·파서·목업은 `-114`·`-115` 에서 이미 다 만들어 두었다. 부르는 사람이 없었을 뿐이다.

## 2. 구조 — 무엇이 어디에 생겼나

```
fe/src/features/auth/
├─ lib/
│  └─ nonceExpiry.ts                    [신규] msUntilExpiry · formatExpiry
├─ components/
│  ├─ signupSteps.ts                    [신규] SignupStep · STEP_LABELS · SIGNUP_STEPS
│  ├─ SignupSubmitStep.tsx              [신규] 4단계 — 요약 · 제출 · 실패 분기 · 완료 화면
│  ├─ SignupFlow.tsx                    [수정] 4단계 배선
│  └─ SignupSignatureStep.tsx           [수정] "가입 완료로" 버튼 + 만료 헬퍼 이관
```

**흐름**

```
1. 정보 입력 ── 2. 지갑 연결 ── 3. 서명 ──[가입 완료로]── 4. 가입 완료
                                                              │
                                        1·2·3 의 값을 한 번에 POST /auth/sign-up
                                                              │
                          ┌───────────────────────────────────┴─────────────┐
                       성공                                              실패
                          │                                                 │
                   완료 화면                                  코드별 문구 + 되돌아갈 단계
                 [로그인하러 가기]                          (자동 로그인 없음)
```

## 3. 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `lib/nonceExpiry.ts` [신규] — 만료 판정을 한 곳에

`msUntilExpiry` · `formatExpiry` 는 원래 `SignupSignatureStep` 안에 있었다. 4단계도 같은
판정이 필요해져 공용 모듈로 뺐다.

**복사하지 않은 이유**: *"읽을 수 없는 값을 만료로 볼지"* 같은 결정이 두 곳에서 갈릴 수 있다.
한쪽은 제출을 막고 다른 쪽은 허용하면 **서버에서야 거절되고 원인이 화면에 안 남는다.**

컴포넌트 파일에서 export 하지 않은 이유는 `.oxlintrc.json` 의 `react/only-export-components`
가 컴포넌트 아닌 export 를 경고하기 때문이다.

### 3-2. `components/signupSteps.ts` [신규] — 순환 참조를 피하려고

```ts
export type SignupStep = 'information' | 'wallet' | 'signature' | 'submit'
```

`SignupFlow` 에 두면 **제출 단계가 이 타입을 쓰려고 `SignupFlow` 를 import 해서 순환 참조**가
된다. 형제 모듈로 뺐다 — `signupInformationFields.ts` 와 같은 자리다.

### 3-3. `SignupSubmitStep.tsx` [신규]

**실패 코드 → 되돌아갈 단계** 를 표로 둔다.

```ts
const FAILURE_BY_CODE: Record<string, Omit<SubmitFailure, 'requestId'>> = {
  USER_LOGIN_ID_DUPLICATED: { message: '... 정보 입력 단계로 돌아가 ...', retryAt: 'information' },
  USER_NICKNAME_DUPLICATED: { message: '... 정보 입력 단계로 돌아가 ...', retryAt: 'information' },
  WALLET_ALREADY_BOUND:     { message: '... 지갑 연결 단계로 돌아가 ...', retryAt: 'wallet' },
  NONCE_EXPIRED:            { message: '... 서명 단계로 돌아가 ...',     retryAt: 'signature' },
  SIGNATURE_INVALID:        { message: '... 서명 단계로 돌아가 ...',     retryAt: 'signature' },
}
```

**문구마다 "몇 단계로 돌아가라"를 넣고, 그 단계로 가는 버튼도 함께 준다.** 4단계까지 온
사용자에게 "이미 사용 중인 아이디입니다" 만 주면 어디서 고쳐야 할지 모른다.

**알 수 없는 오류에는 되돌아갈 단계를 주지 않는다.** 사용자가 고칠 수 있는 실패가 아니다.
대신 `-250` 의 `toErrorView` 로 **오류 번호**를 붙여 문의할 수 있게 한다.

```ts
const { passwordConfirmation: _passwordConfirmation, ...account } = information
```

**`passwordConfirmation` 은 화면 전용이라 보내지 않는다.** 정의되지 않은 필드를 보내면
서버가 400 으로 거절한다.

```ts
if (submitLockRef.current) return
if (walletAddress === null || signature === null || isExpired) return
```

**진입 시 잠금을 한 번 더 확인한다.** React state 갱신 전에 연속으로 눌릴 수 있다
(`-38` 과 같은 방식). 검증 10 에서 3번 연속 클릭에도 요청이 **1회**임을 확인했다.

**`AbortSignal` 을 받지 않는다.** 조회는 받고 생성은 받지 않는다는 규칙 그대로다 —
POST 를 끊어도 서버 생성이 취소되지 않아, 실제로 만들어진 계정을 못 알려주는 상태가 된다.

**지갑 주소는 화면에서만 체크섬 표기다.** 요청에는 소문자로 나간다
(`authApi.signUp` 이 `.toLowerCase()` 를 이미 건다).

### 3-4. 만료를 4단계에서도 감시한다

`-123` 이 3단계에서 만료를 잡지만, **4단계에 머무는 동안에도 만료된다.** 논스는 5분이고
요약을 읽는 데 시간이 걸린다.

```ts
const isExpired = signature !== null && msUntilExpiry(signature.expiresAt) <= 0
useEffect(() => { /* 남은 시간만큼 setTimeout → 만료 순간 한 번 다시 그린다 */ }, [signature])
```

만료는 **상태가 아니라 파생값**이다. 매 렌더에서 지금 시각과 비교하므로 어긋날 여지가 없다
(`-123` 과 같은 패턴).

### 3-5. `SignupSignatureStep.tsx` — "가입 완료로" 버튼 추가

**이게 없어서 서명 후 가입이 끝나지 않았다.** 서명 성공 상태에만 나타난다.

### 3-6. 구현 중 발견해 고친 것 — 버튼 중복

논스 만료·서명 무효일 때 **"서명으로 돌아가기" 가 두 개** 나왔다. 오류 블록의 되돌리기
버튼과 화면 하단의 상시 버튼이 겹쳤다.

```ts
// 'signature' 는 버튼을 만들지 않는다. 하단에 같은 버튼이 상시로 있다.
const retryAt = failure?.retryAt === 'signature' ? undefined : failure?.retryAt
```

문구가 이미 *"서명 단계로 돌아가"* 라고 안내하므로 충분하다.

## 4. 검증 결과

지갑이 필요한 2·3단계는 **EIP-1193 스텁**으로 통과시켰다. `ethers.Wallet` 로 **진짜 서명**을
만들어 `recoverSigner` 대조까지 실제 경로로 지나가게 했다 — 서명을 가짜로 주면 3단계에서
막혀 4단계를 볼 수 없다.

실패 코드는 `authAdapter.signUp` 을 콘솔에서 갈아끼워 주입했다. 같은 모듈 인스턴스인지
**실측으로 확인**하고 진행했다.

| # | 확인 | 결과 |
|---|---|---|
| 1 | 4단계 도달 · 요약 표시 | 아이디·닉네임·이메일·지갑 주소, **체크섬 표기** ✅ |
| 2 | 2단계로 돌아가 지갑 교체 | **서명이 버려지고 "가입 완료로" 버튼이 사라짐** → 4단계 진입 불가 ✅ 완료 기준 1 |
| 3 | 정상 제출 | 완료 화면 + "로그인하러 가기" |
| 4 | `USER_LOGIN_ID_DUPLICATED` | "이미 사용 중인 아이디입니다. 정보 입력 단계로…" + **정보 입력으로 돌아가기** ✅ |
| 4b | 그 버튼 클릭 | 실제로 1단계로 이동 ✅ |
| 5 | `USER_NICKNAME_DUPLICATED` | "이미 사용 중인 닉네임입니다…" + 정보 입력으로 ✅ |
| 6 | `WALLET_ALREADY_BOUND` | "이미 다른 계정에 연결된 지갑입니다…" + **지갑 연결로** ✅ |
| 7 | `NONCE_EXPIRED` · `SIGNATURE_INVALID` | 각각 다른 문구, 서명 단계 안내, 버튼 중복 없음 |
| 8 | **4단계 체류 중 만료** | 유효 → 20초 후 **만료 경고 + 제출 버튼 비활성** (목업 TTL 을 임시로 20초로 줄여 확인) |
| 9 | 알 수 없는 서버 오류 | 폴백 문구 + **오류 번호** 표시, 되돌리기 버튼 없음 |
| 9b | 일반 `Error` | `cause.message` 표시, 오류 번호 없음 |
| 10 | 제출 버튼 3연속 클릭 | **어댑터 호출 1회** |
| 11 | 완료 → "로그인하러 가기" | `/login` 이동, **localStorage 토큰 없음** (자동 로그인 안 됨) |
| 12 | 375px | 가로 스크롤 없음 (문서 너비 = 375), 주소가 두 줄로 접힘 |
| 13 | 정적 검사 | `typecheck` · `oxlint` · `fe:build` · `prettier` 통과 |

**8번은 목업의 `NONCE_TTL_MS` 를 임시로 줄여 확인했고, 확인 후 5분으로 되돌렸다.**
`git diff` 가 비어 있고 `TEMP-VERIFY` 잔존 0건임을 확인했다.

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. ❌ 완료 기준 3번 미충족 — `-130` 으로 이관 (사용자 결정)

티켓 완료 기준: *"완료 화면에서 포인트와 마일리지가 0 으로 보인다"*

**가입 응답에 그 값이 없다.**

```
SignUpResponseDto extends AuthUserDto   →  userId · nickname · walletAddress · role  넷뿐
pointBalance · mileageBalance           →  GET /me (MyProfile) 에만 있다
```

그런데 **가입 직후엔 토큰이 없어 `GET /me` 를 부를 수 없다.** 자동 로그인을 하지 않기로
티켓과 BE DTO 양쪽이 명시했기 때문이다.

*"0 으로 시작합니다"* 라는 안내 문구로 대신하는 안도 검토했으나 **넣지 않기로 했다**
(2026-09-02 사용자 결정).

- 사용자가 묻지도 않은 잔액을 완료 화면이 알려 줄 이유가 없다
- 서버가 준 값이 아니라 **프론트가 아는 사실을 서버 값처럼 적는 형태**라, BE 가 가입
  보너스를 주기로 바뀌면 조용히 거짓이 된다

**실제 잔액 확인은 [`-130`](https://ssafy.atlassian.net/browse/S15P21A503-130)(내 정보 조회
화면)이 맡는다.** 그 화면이 `GET /me` 로 잔액을 보여주는 자리다. `-130` 티켓에 이관 사실을
댓글로 남긴다.

### 5-2. 실제 백엔드와 붙여 보지 않았다

`VITE_AUTH_ADAPTER=mock` 으로만 검증했다. **A안 합의대로** 네 티켓(`-124`·`-129`·`-130`·
`-126`)이 끝난 뒤 별도 chore 에서 `http` 로 전환하고 통합 검증한다.

BE `POST /auth/sign-up` 은 이미 있고 응답 모양도 확인했으므로(`SignUpResponseDto extends
AuthUserDto`) 어긋날 위험은 낮다. 다만 **에러 코드 문자열이 실제로 같은지는 붙여 봐야 안다.**

### 5-3. 실제 MetaMask 로 4단계를 지나가 보지 않았다

EIP-1193 스텁으로 검증했다. 스텁은 실제 지갑과 같은 메서드(`eth_requestAccounts` ·
`eth_chainId` · `personal_sign`)에 답하고 **서명도 진짜**지만, 팝업 동작·거부·계정 전환 같은
실기기 거동은 담당자 확인이 필요하다.

### 5-4. 하지 않은 것 (계획대로)

- 자동 로그인 — 티켓·BE DTO 가 명시적으로 배제
- `VITE_AUTH_ADAPTER=http` 전환 — 별도 chore (A안)
- 가입 도중 상태를 URL·서버에 저장 — 계정이 요청 하나로 만들어져 중간 상태가 서버에 없다
- 1단계 중복 확인과 제출 시 중복 오류를 합치는 것 — **다른 시점의 다른 검사다.**
  중복 확인을 통과해도 그 사이 남이 선점하면 제출에서 다시 실패할 수 있다
- 로그아웃 버튼·내 정보 화면 — `-129`·`-130`
