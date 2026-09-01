# [S15P21A503-121] 가입 화면 지갑 연결 단계 작업 계획

- **티켓**: [S15P21A503-121](https://ssafy.atlassian.net/browse/S15P21A503-121) — `[FE] 가입 화면 지갑 연결 단계 구현`
- **브랜치**: `feature/S15P21A503-121-signup-wallet-step`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다.`
- **구현하는 슬라이스**: [S15P21A503-106](https://ssafy.atlassian.net/browse/S15P21A503-106) `Slice 0.1.2 MetaMask 지갑을 연결한다`
- **선행 티켓**: [S15P21A503-116](https://ssafy.atlassian.net/browse/S15P21A503-116) 정보 입력 화면 (완료)
- **쓰는 모듈**: [S15P21A503-119](https://ssafy.atlassian.net/browse/S15P21A503-119) 지갑 연결 · [S15P21A503-120](https://ssafy.atlassian.net/browse/S15P21A503-120) 네트워크 가드

**완료 기준**

1. 연결만으로는 소유권 검증이 끝나지 않았음이 화면에 드러나고, 검증 전에는 다음 단계로 갈 수 없다
2. MetaMask 미설치와 미연결이 서로 다른 화면으로 구분된다
3. 현재 단계가 색 외의 수단으로도 구분된다

---

## 1. 왜 이 작업이 필요한가

**모듈 두 개를 만들어 놨는데 화면이 안 쓰고 있다.**

`-119`(지갑 연결)와 `-120`(네트워크 확인)이 머지됐지만 `/signup` 2단계는 여전히 이 문구다.

> 이 단계의 기능은 후속 작업에서 연결됩니다. 입력한 정보는 이전 단계로 돌아가도 유지됩니다.

이 티켓이 그 자리를 채운다. **처음으로 사용자가 눈으로 볼 수 있는 지갑 기능**이 생긴다.

그리고 다음 티켓인 [`-122`](https://ssafy.atlassian.net/browse/S15P21A503-122)(논스 서명)가
**연결된 주소를 받아야** 시작할 수 있다. 이 단계가 주소를 확보해 넘겨주는 자리다.

## 2. 현재 상태

### 있는 것

| 위치 | 내용 |
|---|---|
| `features/auth/components/SignupFlow.tsx` | 3단계 진행. `useState` 로 단계 전환. 2·3단계는 빈 자리 |
| `features/auth/components/SignupInformationStep.tsx` | 1단계 폼. 검증·중복 제출 방어 완비 |
| `features/wallet/` | `connectWallet` · `getWalletStatus` · `subscribeToAccountChange` · `toChecksumAddress` |
| `features/wallet/` | `getCurrentChainId` · `isSupportedChain` · `requestNetworkSwitch` · `subscribeToChainChange` |

`WalletStatus` 가 이미 판별 유니온이라 화면 분기가 그대로 나온다.

```ts
{ kind: 'NOT_INSTALLED' } | { kind: 'DISCONNECTED' } | { kind: 'CONNECTED'; address: string }
```

### 없는 것

- 2단계 화면 컴포넌트
- `SignupFlow` 가 지갑 주소를 들고 있을 자리 (`-122` 가 받아 갈 값)
- 단계 표시의 현재 단계 강조 — 세 `<li>` 의 `className` 이 동일하다.
  `aria-current` 와 `sr-only` 텍스트는 있어 스크린리더는 아는데 **눈으로는 구분이 안 된다**

### 참고 — `packages/shared` 는 아직 쓰지 않는다

`-155` 로 들어왔지만 내용이 `eip712` · `nonce` · `statuses` 라 이 티켓과 겹치지 않는다.
`fe/package.json` 의존성에도 없다. **서명 티켓 `-122` 에서 `eip712` 를 볼 차례가 온다.**

## 3. 무엇을 할 것인가

### 3-1. `features/auth/components/SignupWalletStep.tsx` [신규]

2단계 화면. `WalletStatus` 세 갈래를 그대로 화면 세 갈래로 옮긴다.

| 상태 | 보여줄 것 |
|---|---|
| 조회 중 | 로딩 문구 (`getWalletStatus` 가 비동기다) |
| `NOT_INSTALLED` | 설치 안내 + metamask.io 링크. **연결 버튼을 보여주지 않는다** |
| `DISCONNECTED` | "지갑 연결" 버튼 |
| `CONNECTED` + 다른 체인 | 주소 + 네트워크 경고 + **"네트워크 전환" 버튼**. 다음 단계 버튼 없음 |
| `CONNECTED` + 지원 체인 | 주소 + **소유권 미확인 안내** + "서명 단계로" 버튼 |

**완료 기준 1을 만족하는 자리가 `CONNECTED` 안내 문구다.** 연결됐다고 가입이 끝난 게 아니라는
것을 명시한다. 문구 초안:

> 지갑이 연결되었습니다. 아직 이 지갑이 본인 것인지 확인되지 않았습니다.
> 다음 단계에서 서명으로 소유권을 확인합니다.

주소는 `toChecksumAddress` 로 **표시**하고 저장·전달은 소문자를 쓴다 (`-119` 규칙).
**축약하지 않고 전체를 보여준다** — 사용자가 자기 지갑이 맞는지 대조하는 화면이라
`0x8c55…9d0c` 로 줄이면 확인이 안 된다. 좁은 화면은 `break-all` 로 흘린다.

오류는 `WalletError.code` 로 분기하지 않고 `message` 를 그대로 띄운다.
`WALLET_ERROR_MESSAGES` 가 이미 코드별 문구를 들고 있어서 화면이 다시 분기할 이유가 없다.

### 3-2. `features/auth/components/SignupFlow.tsx` [수정]

**(a) 지갑 주소 상태를 추가한다**

```ts
const [walletAddress, setWalletAddress] = useState<string | null>(null)
```

`information` 과 같은 패턴이다. 흐름 전체가 소유하고 단계 컴포넌트는 표시만 한다.
`-122` 가 이 값을 받아 서명한다.

**(b) 2단계 자리에 `SignupWalletStep` 을 붙인다**

3단계(`signature`)는 기존 빈 자리 문구를 그대로 둔다. `-122` 범위다.

**(c) 단계 표시에 현재 단계 강조를 넣는다**

```tsx
className={`rounded-md border px-3 py-2 break-words ${
  currentStep === step
    ? 'border-slate-900 bg-slate-900 font-medium text-white'
    : 'border-slate-200 bg-white'
}`}
```

**색만으로 구분하지 않는다.** 배경·테두리와 함께 `font-medium` 을 준다. 완료 기준 3이
"색 외의 수단으로도" 라고 못박은 이유이고, 색각 이상 사용자에게도 굵기는 전달된다.
`aria-current` 와 `sr-only` 는 그대로 둔다.

### 3-3. 계정·네트워크 변경 구독

`useEffect` 로 구독하고 정리 함수에서 해제한다.

- **계정 변경** — 사용자가 MetaMask 에서 계정을 바꾸면 주소를 갱신한다.
  연결이 끊기면(`null`) `DISCONNECTED` 로 되돌린다.
  **1계정 1지갑이라 서명 직전에 지갑이 바뀌는 상황을 여기서 잡아야 한다**
- **네트워크 변경** — 4번 결정에 따른다

## 4. 검증

`-119` · `-120` 과 달리 **화면 티켓**이라 브라우저에서 눈으로 본다.

| 단계 | 확인 방법 |
|---|---|
| 1. 1단계 → 계속 | 2단계로 넘어가고 지갑 화면이 뜬다 |
| 2. MetaMask 연결 해제 상태 | "지갑 연결" 버튼이 보인다 |
| 3. 연결 버튼 클릭 | MetaMask 창이 뜨고, 승인하면 주소가 표시된다 |
| 4. 연결 거부 | "지갑 연결을 취소했습니다." 가 화면에 뜬다 |
| 5. 연결된 상태로 화면 재진입 | 조회만으로 `CONNECTED` 가 되고 창이 뜨지 않는다 |
| 6. MetaMask 에서 계정 변경 | 화면 주소가 따라 바뀐다 |
| 7. MetaMask 에서 연결 해제 | 연결 버튼 화면으로 돌아간다 |
| 8. 미설치 상태 | 설치 안내가 뜬다 (`window.ethereum` 을 임시로 지워 재현) |
| 9. 단계 표시 | 현재 단계가 배경·굵기로 구분된다. 1↔2 이동 시 따라 바뀐다 |
| 10. 375px 폭 | 주소가 넘치지 않고 버튼이 깨지지 않는다 |
| 11. 정적 검사 | `typecheck` · `lint` · `fe:build` |

## 5. 하지 않을 것

- **서명 요청** — `-122` 다. 3단계 자리는 지금 문구 그대로 둔다
- **가입 API 호출** — 지갑 주소를 서버에 보내는 것은 서명 이후다
- **지갑 중복 확인** (`WALLET_ALREADY_BOUND`) — 가입 요청 시점에 서버가 판단한다
- **모바일 대응** — 모바일 브라우저에는 `window.ethereum` 이 없다. 별도 논의 사항이라
  이 티켓에서 문구로 다루지 않는다 (아래 6-3)
- 지갑 연결 상태를 `localStorage` 에 저장하는 것 — 지갑이 이미 상태를 들고 있다

## 6. 논의해서 정한 것 (2026-08-31)

### 6-1. 네트워크 확인을 이 티켓에 넣는다

`-120` 의 완료 기준 중 **"지원 네트워크가 아니면 다음 단계로 진행할 수 없다"** 가
화면 조건이라 채우지 못했고, 결과 문서에 `-121` 이 채운다고 적었다. 그런데 `-121`
완료 기준에는 네트워크 얘기가 없어 미아가 될 뻔했다.

**같은 화면이므로 여기서 채운다.** `CONNECTED` 상태에서 `isSupportedChain` 을 확인해,
지원 체인이 아니면 "서명 단계로" 대신 "네트워크 전환" 버튼을 보여준다.
스토리 포인트가 2 → 3 으로 커진다.

> ⚠️ `-120` 결과 문서 §4-3 대로 **"확인 창이 뜹니다" 류의 안내를 넣지 않는다.**
> 한 번 등록한 뒤에는 MetaMask 가 프롬프트 없이 즉시 전환한다.

### 6-2. "다음 단계로 갈 수 없다" = "연결 전에는"

완료 기준 1이 *"검증 전에는 다음 단계로 갈 수 없다"* 인데, 소유권 **검증은 3단계(서명)** 다.
그대로 읽으면 2→3 이동 자체가 막혀 서명을 할 수 없다.

**"연결 전에는 다음 단계로 갈 수 없다"로 읽는다.** 미연결이면 "서명 단계로" 버튼이 없고,
연결되면 나타나되 **아직 검증 전임을 문구로 명시**한다. 네트워크가 다를 때도 같은 이유로 막는다.

### 6-3. 모바일 안내 문구는 넣지 않는다

모바일 Chrome·Safari 에는 `window.ethereum` 이 없어 `NOT_INSTALLED` 로 떨어진다.
`users.walletAddress` 가 `NOT NULL` 이라 **모바일에서는 가입 자체가 불가능**하다.

"설치해 주세요"는 모바일 사용자에게 설치할 방법이 없는 안내라 정확하지 않다. 다만
데스크톱 전제로 갈지 MetaMask 앱 내장 브라우저를 안내할지는 **팀 결정 사안**이라
이번 티켓에서 문구로 다루지 않는다. 확정되면 그때 맞춘다.

## 7. 이 티켓과 무관하지만 기록해 둔 것

`-155` 로 `@app/shared` 가 들어오면서 **FE 상태값이 공유 패키지와 어긋난 것**이 드러났다
(`CANCELED` vs `CANCELLED`). 연동 시 목록이 통째로 죽는 버그이지만 `prediction-events`
쪽이라 이 티켓과 파일이 겹치지 않는다. **`-121` 다음 chore 티켓에서 처리한다.**
상세는 `.claude/CLAUDE.md` 의 chore 절 0번.
