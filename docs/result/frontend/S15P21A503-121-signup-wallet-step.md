# [S15P21A503-121] 가입 화면 지갑 연결 단계 — 결과 문서

> 이 문서는 **이 프로젝트를 처음 보는 사람**이 읽을 수 있게 썼습니다.
> §0에서 용어를 잡고 → §1에서 무엇이 어디에 생겼는지 보고 → §2부터 코드를 봅니다.

- **티켓**: [S15P21A503-121](https://ssafy.atlassian.net/browse/S15P21A503-121) — `[FE] 가입 화면 지갑 연결 단계 구현`
- **브랜치**: `feature/S15P21A503-121-signup-wallet-step`
- **계획 문서**: [plan/frontend/S15P21A503-121-signup-wallet-step.md](../../plan/frontend/S15P21A503-121-signup-wallet-step.md)
- **결과**: 파일 1건 신규 · 1건 수정. **처음으로 사용자가 눈으로 볼 수 있는 지갑 기능**이 생겼다

> ✅ 이 티켓은 자기 완료 기준 3개를 모두 채웠고, [`-120`](https://ssafy.atlassian.net/browse/S15P21A503-120)이
> 화면 조건이라 못 채웠던 완료 기준 하나도 **여기서 함께 채웠다** ([§3-2](#3-2-네트워크-분기)).

---

## §0. 먼저 알아야 할 개념 3개

### 0-1. 이 화면이 하는 일과 하지 않는 일

회원가입은 세 단계다. **이 티켓은 2단계만** 만든다.

```
1. 정보 입력   아이디·비밀번호·닉네임 등          (S15P21A503-116/-117, 완료)
2. 지갑 연결   MetaMask 를 연결하고 주소를 확보   ← 이 티켓
3. 서명        그 지갑이 본인 것인지 증명          (S15P21A503-122, 예정)
```

**연결과 소유권 증명은 다른 일이다.** 지갑을 연결하면 주소를 *읽을* 수 있을 뿐,
그 지갑의 주인인지는 알 수 없다. 주인만 만들 수 있는 서명을 받아야 증명이 된다.
그래서 이 화면은 "연결됐다"를 "끝났다"로 보이게 하면 안 된다.

### 0-2. 판별 유니온 (discriminated union)

`-119` 가 지갑 상태를 이렇게 정의해 두었다.

```ts
type WalletStatus =
  | { kind: 'NOT_INSTALLED' }
  | { kind: 'DISCONNECTED' }
  | { kind: 'CONNECTED'; address: string }
```

`kind` 하나로 어느 갈래인지 구분되고, `CONNECTED` 일 때만 `address` 가 있다.
TypeScript 가 `kind` 를 확인한 뒤에만 `address` 접근을 허용하므로 **"연결 안 됐는데 주소를
읽는" 실수가 컴파일에서 막힌다.** 화면 분기가 이 타입을 그대로 따라간다.

### 0-3. chainId — 지금 어느 네트워크인가

지갑 주소는 모든 네트워크에서 같지만 **우리 컨트랙트는 한 네트워크에만 있다.**
Ethereum Mainnet 에 연결된 채로 진행하면 엉뚱한 곳에 서명하게 된다.
`-120` 이 만든 `isSupportedChain` 으로 확인한다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일 지도

```
fe/src/features/auth/components/
├─ SignupFlow.tsx           [수정]  3단계 진행 + 지갑 주소 보관 + 단계 강조
├─ SignupInformationStep.tsx        (변경 없음 — S15P21A503-116/-117)
└─ SignupWalletStep.tsx     [신규]  2단계 화면
```

**두 파일뿐이다.** 지갑을 다루는 로직은 이미 `features/wallet` 에 있어서, 이 티켓은
그것을 화면에 잇기만 한다.

### 1-2. 세 티켓이 어떻게 맞물리나

```
SignupWalletStep.tsx  ← 이 티켓
       │
       ├── features/wallet (S15P21A503-119)  connectWallet · getWalletStatus · subscribeToAccountChange
       └── features/wallet (S15P21A503-120)  getCurrentChainId · isSupportedChain · requestNetworkSwitch
```

`-119`·`-120` 은 화면 없는 모듈 티켓이었다. **이 티켓이 그 둘을 처음으로 소비한다.**

### 1-3. 상태를 누가 들고 있나

```
SignupFlow                       SignupWalletStep
  information  ─┐                  status    (WalletStatus | null)
  walletAddress ┼─ 흐름이 소유       chainId   (number | null)
  currentStep  ─┘                  error, isBusy  ─ 화면이 소유
```

**가입 전체에 걸쳐 남아야 하는 값은 `SignupFlow` 가 들고 있다.** `walletAddress` 는
`-122` 가 가입 요청에 실을 값이라 여기 둔다. 반면 로딩 여부나 오류 문구는 그 화면에서만
쓰이므로 `SignupWalletStep` 안에 둔다. `information` 이 이미 같은 방식이다.

---

## §2. 코드 — 파일별로

### 2-1. `SignupWalletStep.tsx` [신규]

#### 화면 다섯 갈래

| 상태 | 보여주는 것 |
|---|---|
| 조회 중 (`status === null`) | "지갑 상태를 확인하는 중입니다…" |
| `NOT_INSTALLED` | 설치 안내 + 다운로드 링크. **연결 버튼을 보여주지 않는다** |
| `DISCONNECTED` | "지갑 연결" 버튼 |
| `CONNECTED` + 지원하지 않는 체인 | 주소 + 경고 + **"전환" 버튼**. 다음 단계 버튼 없음 |
| `CONNECTED` + 지원 체인 | 주소 + **소유권 미확인 안내** + "서명 단계로" |

**미설치와 미연결을 나눈 것이 완료 기준 2다.** 설치가 안 된 사람에게 "연결" 버튼을 보여주면
눌러도 아무 일이 안 일어난다. `-119` 가 두 상태를 타입으로 나눠 둔 값을 여기서 쓴다.

#### 진입 시 조회 — 창을 띄우지 않는다

```ts
const next = await getWalletStatus()
```

`getWalletStatus` 는 내부적으로 `eth_accounts` 를 쓴다. `eth_requestAccounts` 와 달리
**MetaMask 창을 띄우지 않는다.** 화면에 들어오자마자 팝업이 뜨면 사용자가 놀란다.
이미 연결한 사람은 버튼을 누르지 않아도 바로 `CONNECTED` 로 보인다.

비동기라서 **"조회 중" 상태가 필요하다.** 이것이 없으면 아주 잠깐 "미설치" 화면이
깜빡였다가 사라진다.

#### 지갑을 부르는 동작은 한 곳을 거친다

```ts
const runWalletAction = async (action: () => Promise<void>) => {
  if (busyLockRef.current) return
  ...
}
```

연결과 네트워크 전환이 **연속 클릭 방어와 오류 처리를 공유한다.** `useRef` 로 잠그는 것은
React state 갱신 전에 두 번 눌리는 경우를 막기 위해서다 — `SignupInformationStep` 이
제출 버튼에 쓰는 방식과 같다.

오류는 `code` 로 다시 분기하지 않고 `message` 를 그대로 띄운다.
`WALLET_ERROR_MESSAGES` 가 이미 코드별 문구를 들고 있어 화면이 중복 판단할 이유가 없다.
`-120` 에서 전환 거부를 `SWITCH_REJECTED` 로 따로 던지게 한 것이 여기서 값을 한다 —
네트워크 전환을 취소하면 "지갑 연결을 취소했습니다"가 아니라 전환 문구가 나온다.

#### 지갑에서 바꿔도 따라간다

계정과 네트워크 변경을 구독하고 정리 함수에서 해제한다.

```ts
useEffect(() => subscribeToAccountChange((address) => { ... }), [onConnected])
useEffect(() => subscribeToChainChange((next) => setChainId(next)), [])
```

**계정 변경 감지가 특히 중요하다.** 1계정 1지갑이라, 사용자가 MetaMask 에서 계정을 바꾼 채로
다음 단계에 가면 **연결한 지갑과 서명하는 지갑이 달라진다.** 여기서 잡아야 한다.

#### 주소는 축약하지 않는다

```tsx
<p className="... font-mono text-sm break-all">{toChecksumAddress(status.address)}</p>
```

`0x8c55…9d0c` 로 줄이면 사용자가 자기 지갑이 맞는지 대조할 수 없다. **이 화면의 목적이
바로 그 대조**다. 좁은 화면은 `break-all` 로 두 줄에 흘린다.

표시는 체크섬 표기(대소문자 혼용), 저장·전달은 소문자다. `-119` 에서 정한 규칙이다.

### 2-2. `SignupFlow.tsx` [수정]

세 군데를 고쳤다.

**(a) 지갑 주소 상태 추가**

```ts
const [walletAddress, setWalletAddress] = useState<string | null>(null)
```

`onConnected={setWalletAddress}` 로 그대로 내려보낸다. `useState` 의 setter 는 참조가
안 바뀌므로 자식의 `useEffect` 의존성에 넣어도 재실행되지 않는다.

**(b) 단계별 렌더링을 삼항 중첩에서 조건 세 개로 분리**

기존은 `information ? A : B` 라서 **2단계와 3단계가 같은 자리**를 썼다. 지갑 화면이
들어오면서 셋을 나눴다. 3단계는 `-122` 범위라 안내 문구를 그대로 두되, 돌아가기 버튼만
"정보 입력" → "지갑 연결" 로 바꿨다 — 바로 앞 단계로 가는 게 맞다.

**(c) 단계 표시 강조** — 완료 기준 3

```tsx
className={`rounded-md border px-3 py-2 break-words ${
  currentStep === step
    ? 'border-slate-900 bg-slate-900 font-medium text-white'
    : 'border-slate-200 bg-white'
}`}
```

기존에는 세 항목의 `className` 이 **완전히 같았다.** `aria-current` 와 `sr-only` 텍스트가
있어 스크린리더는 알 수 있었지만 눈으로는 구분되지 않았다.

**색만 바꾸지 않고 `font-medium` 을 함께 준 것**이 완료 기준의 "색 외의 수단"이다.
색각 이상이 있어도 굵기 차이는 전달된다.

---

## §3. 검증 결과

### 3-1. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm --filter fe lint` | 통과 (oxlint) |
| `pnpm fe:build` | 통과 (263.95 kB) |
| `npx prettier --write` | 적용 |

### 3-2. 화면 동작 — dev 서버에서 직접

`NOT_INSTALLED` 는 작업 환경 브라우저에 MetaMask 가 없어 **그대로 재현**됐고,
나머지는 가짜 EIP-1193 provider 를 넣어 태웠다.

| 검증 | 결과 |
|---|---|
| 1단계 폼 제출 | 2단계로 이동, 지갑 화면이 뜬다 |
| **미설치** | 설치 안내 + 다운로드 링크. **연결 버튼 없음** |
| **미연결** | "지갑 연결" 버튼 |
| 연결 거부 | "지갑 연결을 취소했습니다." |
| 연결 성공 | 체크섬 주소 표시 + 소유권 미확인 안내 + "서명 단계로" |
| **지원 안 하는 체인으로 진입** | 경고 + "Hardhat Local 으로 전환". **서명 버튼 자체가 없음** |
| 전환 거부 | "네트워크 전환을 취소했습니다." (연결 거부 문구가 아님) |
| 전환 승인 | 서명 단계 버튼으로 복귀 |
| 지갑에서 계정 변경 | 표시 주소가 따라 바뀐다 |
| 지갑에서 네트워크 변경 | 즉시 경고 화면으로 바뀐다 |
| 지갑에서 연결 해제 | 연결 버튼 화면으로 돌아간다 |

**굵게 표시한 세 줄이 완료 기준을 직접 채우는 항목이다.**

`-120` 의 완료 기준 *"지원 네트워크가 아니면 다음 단계로 진행할 수 없다"* 도 여기서 채웠다.
버튼을 비활성화한 게 아니라 **아예 렌더링하지 않는다** — 비활성 버튼은 "왜 안 눌리지"를
만들고, 대신 전환 버튼이 그 자리에 있는 편이 다음 행동을 알려준다.

### 3-3. 단계 표시 (완료 기준 3)

계산된 스타일을 직접 읽었다.

| | 배경 | 굵기 | 글자색 |
|---|---|---|---|
| 현재 단계 | 진한 남색 | **500** | 흰색 |
| 나머지 | 흰색 | 400 | 진한 남색 |

색뿐 아니라 **굵기 400 → 500** 이 함께 바뀐다.

### 3-4. 375px 반응형

가로 스크롤이 없다 (`scrollWidth 375 === clientWidth 375`). 주소가 `break-all` 로 두 줄에
접히고 버튼이 전체 폭으로 늘어난다.

> 콘솔에 `/src/app/components/signup/SignupFlow.tsx` 404 오류가 남아 있는데 **이 작업과 무관하다.**
> `-117`(`ae30122`)이 파일을 옮기면서 사라진 경로이고, 그 머지 전부터 떠 있던 dev 서버의
> 낡은 HMR 항목이다. 서버를 재시작하면 사라진다.

---

## §4. 아직 안 끝난 것과 남은 위험

### 4-1. 3단계는 여전히 비어 있다

서명은 [`-122`](https://ssafy.atlassian.net/browse/S15P21A503-122) 범위다.
"서명 단계로" 를 누르면 안내 문구가 있는 빈 화면이 나온다. **의도한 상태다.**

`-122` 는 `SignupFlow` 의 `walletAddress` 와 `@app/shared` 의 `buildEip712Domain` 을 쓰게 된다.

### 4-2. 모바일에서는 가입이 불가능하다 — 팀 결정 대기

모바일 Chrome·Safari 에는 `window.ethereum` 이 없어 무조건 `NOT_INSTALLED` 로 떨어진다.
`users.walletAddress` 가 `NOT NULL` 이라 **계정 생성 자체가 막힌다.**

지금 문구는 "설치한 뒤 이 화면을 새로 고쳐 주세요" 인데, **모바일 사용자에게는 설치할 방법이
없는 안내다.** 보통 WalletConnect 로 푸는 문제지만 우리는 `window.ethereum` 직접 사용을
전제로 하고 있다.

- 데스크톱 전제로 확정하면 → 문구를 "데스크톱 브라우저에서 진행해 주세요" 로 바꾼다
- MetaMask 앱 내장 브라우저를 안내하려면 → 별도 문구와 링크가 필요하다

**계획서 6-3 대로 이번 티켓에서는 다루지 않았다.**

### 4-3. 새로고침하면 1단계로 돌아간다

`/signup` 한 URL 에서 `useState` 로 단계가 도는 구조다. 지갑을 연결해 둔 상태에서
새로고침하면 1단계로 가지만, **`getWalletStatus` 가 이미 연결된 지갑을 알아보므로**
2단계에 다시 오면 연결 버튼을 누를 필요는 없다.

라우트로 쪼개지 않기로 한 근거는 `.claude/CLAUDE.md` 에 적혀 있다 — 가입 도중 상태가
서버에 없어서, URL 로 직접 들어와도 앞 단계 데이터가 없으면 되돌려야 한다.

### 4-4. 이 티켓과 무관하지만 곧 터질 것

`-155` 로 `@app/shared` 가 들어오면서 **FE 상태값이 공유 패키지와 어긋난 것**이 드러났다.

| | 값 |
|---|---|
| FE `PREDICTION_EVENT_STATUSES` | `SCHEDULED` `OPEN` `CLOSED` `SETTLED` **`CANCELED`** |
| `@app/shared` `BETTING_EVENT_STATUSES` | `OPEN` `CLOSED` `SETTLED` **`CANCELLED`** |

`L` 하나 차이로 `parsePredictionEvent` 가 `TypeError` 를 던져 **관리자 이벤트 목록이
통째로 안 뜬다.** 지금은 목업이라 안 터지고, BE 가 붙는 날 터진다.

`prediction-events` 쪽이라 이 티켓과 파일이 겹치지 않아 손대지 않았다.
**다음 chore 티켓에서 처리한다.**

---

## §5. 한 줄 요약

`-119`·`-120` 이 만든 지갑 모듈을 가입 2단계 화면에 붙였다. 미설치·미연결·연결됨·잘못된
네트워크를 각각 다른 화면으로 보여주고, **연결이 곧 소유권 증명이 아니라는 것을 문구로 명시**한다.
단계 표시에 색과 굵기를 함께 주어 현재 단계가 눈으로 구분된다.
