# [S15P21A503-603] 가입 순서를 지갑 연결 먼저로 바꿔 새로고침 손실을 없앤다 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-603](https://ssafy.atlassian.net/browse/S15P21A503-603) |
| **브랜치** | `fix/S15P21A503-603-wallet-first-signup` (`develop` `e366d31` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| **레이블 · SP** | `FE` · 3 |

**완료 기준** (티켓 원문)

1. 단계 순서가 **지갑 연결 → 정보 입력 → 서명 → 완료** 다
2. 미설치 사용자가 설치·새로고침해도 **잃는 입력값이 없다**
3. 연결 후 계정을 바꾸면 **어느 단계에 있든** 감지되어 서명이 무효화된다
4. 정보 입력 단계에서 지갑 단계로 **돌아갈 수 있고, 돌아가도 입력값이 유지된다**

---

## 1. 왜 이 작업이 필요한가

### 1-1. 새로고침은 우회할 수 없다

MetaMask 를 설치해도 **이미 열려 있는 탭에는 `window.ethereum` 이 주입되지 않는다.** 확장
프로그램은 content script 를 **페이지 로드 시점에** 주입하고, 나중에 설치된 확장이 열려 있는
탭에 소급 주입하지 않는다. 화면도 이미 그렇게 안내한다.

```tsx
// SignupWalletStep.tsx:165
MetaMask 가 설치되어 있지 않습니다. 설치한 뒤 이 화면을 새로 고쳐 주세요.
```

> `EIP-6963` 도 답이 아니다. 그건 *"주입된 provider 가 자신을 알리는"* 규약이지 **주입 자체를
> 일으키는 것이 아니다.** 저장소에 `6963` 은 0건이다.

### 1-2. 그 새로고침이 지금은 가장 비싼 자리에서 일어난다

```
지금:  정보 7칸 입력  →  지갑 단계에서 미설치 발견  →  설치  →  새로고침  →  7칸 증발
```

상태가 전부 `SignupFlow` 의 `useState` 라 새로고침이 JS 힙을 버리면 함께 사라진다.

### 1-3. 그래서 새로고침을 **공짜인 자리로 옮긴다**

```
바꾸면:  지갑 연결(미설치면 여기서 설치·새로고침 — 잃을 게 없다)
            →  정보 입력  →  서명  →  완료
```

**새로고침을 없애는 것이 아니라 대가를 0 으로 만드는 것**이다.

---

## 2. 왜 이 방법이 가능한가 — 근거 둘

### 2-1. 연결은 새로고침을 넘어 유지된다

```ts
// fe/src/features/wallet/lib/walletConnection.ts:70-76
export async function getWalletStatus(): Promise<WalletStatus> {
  const provider = getEthereumProvider()
  if (provider === null) return { kind: 'NOT_INSTALLED' }
  accounts = await provider.request({ method: 'eth_accounts' })
```

`eth_accounts` 는 **창을 띄우지 않고** 이미 승인된 계정을 돌려준다. 연결까지 마친 뒤
새로고침해도 다시 연결할 필요가 없다.

### 2-2. 🔴 논스는 **서명 버튼을 누르는 순간** 발급된다

```ts
// SignupSignatureStep.tsx:77
const challenge = await authAdapter.requestWalletNonce(walletAddress)
```

연결할 때도, 단계에 진입할 때도 아니다. **그래서 연결과 서명 사이가 벌어져도 5분 논스에
영향이 없다.** 정보 입력이 아무리 길어져도 시계는 시작되지 않는다.

오히려 **지금보다 안전해진다** — 서명과 제출이 붙어 있어 만료 창이 가장 좁다.

---

## 3. 무엇을 할 것인가

### 3-1. 단계 순서를 바꾼다

```ts
// signupSteps.ts — 키 순서만 바꾼다. SIGNUP_STEPS 가 Object.keys 로 파생된다
export const STEP_LABELS: Record<SignupStep, string> = {
  wallet: '지갑 연결',        // ← 1
  information: '정보 입력',   // ← 2
  signature: '서명',
  submit: '가입 완료',
}
```

**`SignupStep` 타입의 값은 그대로 둔다.** 이름을 바꾸면 `retryAt` 매핑과 저장된 로직이 전부
따라 움직여야 하는데 그럴 이유가 없다.

### 3-2. `SignupFlow` 의 배선을 바꾼다

| 지금 | 바꾼 뒤 |
|---|---|
| `useState<SignupStep>('information')` | `useState<SignupStep>('wallet')` |
| `information.onContinue → 'wallet'` | `wallet.onContinue → 'information'` |
| `wallet.onBack → 'information'` | `information.onBack → 'wallet'` **(신규)** |
| `wallet.onContinue → 'signature'` | `information.onContinue → 'signature'` |
| `signature.onBack → 'wallet'` | `signature.onBack → 'information'` |
| `submit.onBack → 'signature'` | 그대로 |

### 3-3. `SignupInformationStep` 에 뒤로 가기를 추가한다 (완료 기준 4)

지금은 첫 단계라 `onBack` 이 없다. 기존 두 단계와 **같은 모양**으로 붙인다.

```tsx
{/* 되돌아가기는 왼쪽 끝, 진행은 오른쪽 끝. 읽는 방향과 진행 방향이 같아진다. */}
<button className={SECONDARY_BUTTON} onClick={onBack} type="button">
  <span aria-hidden="true">←</span> 지갑 연결
</button>
```

🔴 **입력값은 사라지지 않는다.** 상태는 `SignupFlow` 가 들고 있고 단계 컴포넌트는 받아서
그릴 뿐이다. 돌아갔다 와도 7칸이 그대로다 — 완료 기준 4 가 이것이다.

**이 버튼이 "지갑을 고칠 수 있는 유일한 출구"** 다. 없으면 잘못된 계정을 연결했을 때
가입을 처음부터 다시 해야 하고, §3-4 가 사용자를 되돌려 보낼 곳도 없어진다.

### 3-4. 🔴 계정 변경 구독을 `SignupFlow` 로 올린다 (완료 기준 3)

**이번 변경의 가장 큰 위험이다.**

```ts
// SignupWalletStep.tsx:67-75  ← 지금은 이 컴포넌트 안에 있다
useEffect(() => {
  return subscribeToAccountChange((address) => { … onConnected(address) … })
}, [onConnected])
```

지금은 `지갑 → 서명` 이 붙어 있어 간격이 짧다. **새 순서에서는 `지갑 → 정보 입력(수 분) →
서명` 이라 그 구간 내내 감시가 없다.**

그 사이 계정을 바꾸면 `walletAddress` 는 옛 주소로 남고, 서명 때 `recoverSigner` 불일치로
`SIGNATURE_ADDRESS_MISMATCH` 가 난다(`SignupSignatureStep:83-85`). **안전하게 실패하지만
사용자는 이유를 모른다.**

**구독을 컨테이너로 올리면** 어느 단계에 있든 감지되고, 주소가 바뀌면 서명을 버리고 지갑
단계로 되돌리며 안내할 수 있다.

> ⚠️ 올린 뒤 `SignupWalletStep` 의 구독은 **제거한다.** 둘 다 두면 같은 이벤트에 두 번
> 반응한다.

### 3-5. 제목 렌더 조건을 바꾼다

```tsx
// SignupFlow.tsx:108 · 118
{currentStep === 'information' ? (<header><h1>서비스 이용 정보를 입력해주세요</h1>…) : null}
```

*"첫 단계에서만 제목을 보여준다"* 는 규칙인데 첫 단계가 바뀐다. **지갑 단계용 제목·부제를
새로 쓴다.**

제안: *"먼저 지갑을 연결해 주세요"* + *"이 서비스는 지갑 연결이 필요합니다. 연결 후 정보를
입력합니다."*

🔴 **이 부제가 §5 의 이탈 위험을 완화하는 유일한 장치다.**

### 3-6. 파일

| 파일 | 변경 |
|---|---|
| `features/auth/components/signupSteps.ts` | `STEP_LABELS` 키 순서 |
| `features/auth/components/SignupFlow.tsx` | 초기 단계 · 배선 · 제목 조건 · **계정 변경 구독** |
| `features/auth/components/SignupInformationStep.tsx` | `onBack` prop + 버튼 |
| `features/auth/components/SignupWalletStep.tsx` | 구독 제거 · `onBack` 제거 · 버튼 문구 |

**BE 를 건드리지 않는다. 새 저장소도 쓰지 않는다.**

---

## 4. 검증

| # | 단계 | 확인 | 완료 기준 |
|---|---|---|---|
| 1 | `/signup` 진입 | **지갑 연결**이 첫 화면. 단계 기둥도 그 순서 | 1 |
| 2 | 미설치 상태로 진입 → 설치 안내 → 새로고침 | **잃을 값이 없다.** 지갑 단계 그대로 | 2 |
| 3 | 연결 후 새로고침 | 연결이 유지된다 (`eth_accounts`) | 2 · §2-1 |
| 4 | 정보 7칸 입력 → `← 지갑 연결` | 지갑 단계로 가고, 다시 오면 **7칸 그대로** | 4 |
| 5 | 연결 → 정보 입력 중 MetaMask 에서 계정 변경 | **그 자리에서 감지.** 서명 무효화 + 지갑 단계로 | 3 |
| 6 | 서명 후 계정 변경 | 〃 | 3 |
| 7 | 정상 흐름 끝까지 | 연결 → 입력 → 서명 → 제출 성공 | 회귀 |
| 8 | 제출 실패 → `retryAt` 되돌리기 | 해당 단계로 가고 **입력값 유지** | 회귀 |
| 9 | 375px 폭 | 단계 기둥이 가로로 눕는다 (`-394` 회귀) | 회귀 |
| 10 | 린트·타입체크 | 통과 | — |

**5 가 가장 틀리기 쉽다** — §3-4 를 빠뜨리면 조용히 통과하는 것처럼 보이다가 서명에서
엉뚱한 오류가 난다.

목업으로 1·4·7·8·9 를, 실제 MetaMask 로 2·3·5·6 을 확인한다. 단위 테스트는 쓰지 않는다 —
`fe/` 에 러너가 없다.

---

## 5. 하지 않을 것

- **`sessionStorage` 복원을 넣지 않는다.** 순서 변경만으로 앱이 시키는 손실이 사라진다.
  남는 것은 *"사용자가 임의로 새로고침한 경우"* 뿐이고, 그때는 값이 없어 **빈 비밀번호로
  진행하는 숨은 실패도 생기지 않는다**
- **한 화면으로 합치지 않는다.** 단계 전환이 이미 순서를 강제하므로 비활성·자동 스크롤을
  새로 만들 필요가 없고, `-394` 의 반응형 단계 기둥이 그대로 살아난다
- **`SignupStep` 타입 값을 바꾸지 않는다** (§3-1)
- **`retryAt` 매핑을 바꾸지 않는다.** 순서가 바뀌어도 그대로 유효하다
- **가입·지갑 분리(BE 스키마 변경)를 하지 않는다.** 별도 티켓거리다
- **지갑 중복 사전 확인을 넣지 않는다.** `AVAILABILITY_FIELDS` 는 `loginId`·`nickname` 뿐이라
  BE 에 필드 추가가 필요하다 — 별개 작업이다
- **BE·AI 를 건드리지 않는다**

---

## 6. 열린 질문

1. **첫 화면이 지갑 연결이라 이탈이 늘 수 있다.** §3-5 의 부제로 완화하려는데 문구가
   적절한지 봐 주시면 좋겠다. 반대 근거는 `가입 = 지갑 바인딩` 이 스키마에 못박힌 결정이라
   **7칸을 채운 뒤에 알려주는 지금이 더 불친절**하다는 것이다.

2. **계정이 바뀌었을 때 어디까지 되돌릴까?** §3-4 에서 *"서명을 버리고 지갑 단계로"* 를
   제안한다. 더 약하게는 *"서명만 버리고 그 자리에 머무르며 안내"* 도 가능하다.
   **지갑 단계로 되돌리는 쪽을 제안한다** — 바뀐 계정을 사용자가 확인하고 진행할지 정해야
   하는데, 그 화면이 지갑 단계다.

---

> ⛔ 여기서 멈춥니다. §6 을 확인해 주시면 구현을 시작하겠습니다.
