# [S15P21A503-126] 로그인 후 바인딩 지갑 상태 표시 작업 결과

- **티켓**: [S15P21A503-126](https://ssafy.atlassian.net/browse/S15P21A503-126) — `[FE] 로그인 후 바인딩 지갑 상태 표시 구현`
- **브랜치**: `feature/S15P21A503-126-wallet-binding-status`
- **계획서**: [`docs/plan/frontend/S15P21A503-126-wallet-binding-status.md`](../../plan/frontend/S15P21A503-126-wallet-binding-status.md)
- **담당**: 임지영 (원래 이현우 담당, 인수)

**한 줄 결과**: `/me` 에서 **등록된 지갑(서버)** 과 **연결된 지갑(브라우저)** 을 대조해
네 상태를 구분해 보여준다. 다른 지갑이 연결돼 있으면 경고한다.

**완료 기준 달성**

| 티켓 완료 기준 | 결과 |
|---|---|
| 지갑이 바인딩되어 있어도 브라우저에서 미연결이면 그 상태가 구분되어 표시된다 | ✅ 검증 3·4·5·6 |

**이 티켓으로 에픽 0.1 의 FE 작업이 전부 끝난다.**

---

## 0. 개념 정리 — 이 티켓의 전부

| | 무엇 | 어디서 아는가 | 언제 바뀌나 |
|---|---|---|---|
| **등록된 지갑** | 이 계정에 등록된 주소 | **서버** (`users.walletAddress`) | 가입 때 한 번. 이후 안 바뀜 |
| **연결된 지갑** | 지금 브라우저가 쓰는 주소 | **MetaMask** (`eth_accounts`) | 사용자가 언제든 |

**둘은 자주 어긋난다.**

```
로그인만 하고 MetaMask 를 안 열었다        →  등록 O, 연결 X
MetaMask 에서 다른 계정으로 전환했다       →  등록 O, 연결 O, 주소 다름  ⚠️
다른 브라우저라 MetaMask 가 없다           →  등록 O, 미설치
```

**왜 중요한가**: 베팅(Slice 1.4)에서 트랜잭션을 보내는 것은 **MetaMask 에 선택된 계정**이다.
등록된 지갑과 다르면 서버가 거절하거나, 더 나쁘게는 엉뚱한 지갑에서 돈이 나간다.
**그 사실을 미리 보여줘야 한다.**

## 1. 구조

```
fe/src/
├─ features/auth/
│  ├─ lib/walletBinding.ts              [신규] 네 갈래 판정 (순수함수)
│  ├─ components/
│  │  ├─ WalletBindingStatus.tsx        [신규] 표시 + 연결 버튼
│  │  └─ MyProfilePage.tsx              [수정] 지갑 섹션에 붙임 + 라벨 정정
└─ app/components/AppHeader.tsx         [수정] "내 정보" 링크 (-130 에서 이관)
```

**판정 네 갈래**

```
getWalletStatus()          resolveWalletBinding(등록주소, 상태)
   NOT_INSTALLED     →       NOT_INSTALLED    "설치되어 있지 않습니다"
   DISCONNECTED      →       DISCONNECTED     "연결되어 있지 않습니다" + [지갑 연결하기]
   CONNECTED(같음)    →       MATCHED          "연결되어 있습니다"
   CONNECTED(다름)    →       MISMATCHED       ⚠️ 경고 + 연결된 주소
```

## 2. 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `lib/walletBinding.ts` — 판정을 순수함수로

```ts
export function resolveWalletBinding(boundAddress, status): WalletBindingState {
  if (status.kind === 'NOT_INSTALLED') return { kind: 'NOT_INSTALLED' }
  if (status.kind === 'DISCONNECTED') return { kind: 'DISCONNECTED' }
  return status.address.toLowerCase() === boundAddress.toLowerCase()
    ? { kind: 'MATCHED' }
    : { kind: 'MISMATCHED', connectedAddress: status.address }
}
```

**🔴 주소 비교를 소문자로 한다.** 서버는 소문자로 저장하고 MetaMask 는 체크섬 표기
(대소문자 섞임)로 준다. 그대로 비교하면 **같은 지갑인데 다르다고 판정한다** — 사용자에게
있지도 않은 문제를 경고하게 된다. 검증 2에서 확인했다.

**순수함수로 뺀 이유**: 판정이 네 갈래인데 화면 안에 두면 검증할 방법이 렌더뿐이다.
함수면 네 경우를 직접 호출해 확인할 수 있다 (검증 1). `-250` 의 `toErrorView` 와 같은 판단.

### 2-2. `WalletBindingStatus.tsx`

**조회 중에는 아무것도 그리지 않는다.**

```ts
if (status === null) return null
```

"연결 안 됨" 을 먼저 보여줬다가 바뀌면 **사용자가 없는 문제를 걱정하게 된다.**
`-127`·`-128`·`-129` 가 `loading` 을 따로 다룬 것과 같은 이유다.

**`MISMATCHED` 에는 연결 버튼을 두지 않는다.**

```
eth_requestAccounts 는 이미 연결된 상태에서 계정을 바꿔 주지 않는다.
→ 눌러도 아무 일이 없다 → 사용자를 속이는 버튼이 된다
```

대신 *"MetaMask 에서 등록된 지갑으로 계정을 전환해 주세요"* 라고 **할 수 있는 일**을 알린다.

**계정 전환을 실시간으로 반영한다.**

```ts
const unsubscribe = subscribeToAccountChange((address) => { ... })
return () => { alive = false; unsubscribe() }
```

MetaMask 에서 계정을 바꾸면 **화면을 다시 열지 않아도** 상태가 바뀐다 (검증 7).
`-121` 이 가입 2단계에서 쓴 방식이다.

**연결 거부는 오류가 아니다.** `USER_REJECTED` 는 조용히 돌아간다 — 방금 스스로 누른
취소를 되돌려주지 않는다 (`-122`·`-123` 과 같은 판단).

### 2-3. `/me` 라벨을 "등록된 지갑 주소" 로 고쳤다

`-130` 은 **"연결된 지갑 주소"** 라고 적었다. 이 티켓이 진짜 "연결 상태" 를 그 아래 붙이면
**같은 화면에서 "연결" 이 두 뜻**이 된다. 사용자 결정으로 "등록된" 으로 바꿨다.

### 2-4. 헤더에 "내 정보" 링크 (`-130` 에서 이관)

`-130` 은 `AppHeader.tsx` 가 `-129` 브랜치에만 있어 미뤘다. `-129` 가 머지되어 넣었다.
이제 관리자 화면에서도 홈을 거치지 않고 `/me` 로 갈 수 있다.

## 3. 검증 결과

| # | 확인 | 결과 |
|---|---|---|
| 1 | `resolveWalletBinding` 네 경우 직접 호출 | 네 갈래 정확히 갈림 |
| 2 | **대소문자만 다른 주소** | **`MATCHED`** — 소문자 비교 확인 |
| 3 | 지갑 미설치 | "MetaMask 가 설치되어 있지 않습니다" |
| 4 | 설치됐는데 미연결 | "연결되어 있지 않습니다" + **[지갑 연결하기]** |
| 5 | 등록된 주소로 연결 | "연결되어 있습니다", **버튼 사라짐** |
| 6 | **다른 주소 연결** | ⚠️ 경고 블록 + 연결된 주소 표시, **연결 버튼 없음** ✅ 완료 기준 |
| 7 | 화면 켠 채 계정 전환 | **새로고침 없이** MATCHED → MISMATCHED 로 바뀜 |
| 8 | `DISCONNECTED` 에서 연결 버튼 | 연결 후 `MATCHED` 로 전환 |
| 9 | 헤더 "내 정보" 링크 | 로그인 시에만 표시, `/me` 이동 |
| 10 | `-130` 회귀 | 아홉 필드·잔액(12,000 · 1,200)·입력창 0개 그대로 |
| 11 | 375px | 경고 문구·주소 넘치지 않음, 가로 스크롤 없음 |
| 12 | 정적 검사 | CI 순서로 통과 |

**6번이 완료 기준이다.** 미연결(4번)과 다른 지갑(6번)이 **서로 다르게** 표시되는 것까지
확인했다 — 티켓이 요구한 "구분되어 표시" 다.

**7번이 `subscribeToAccountChange` 의 값어치를 실증한다.** 스텁의 `accountsChanged` 를
발화시켜 화면이 즉시 바뀌는 것을 확인했다.

정적 검사는 Jenkins `run-ci.sh fe` 와 같은 순서로 돌렸다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 실제 MetaMask 로 확인하지 않았다

EIP-1193 스텁으로 네 경우를 만들었다. 스텁은 `eth_accounts` · `eth_requestAccounts` ·
`accountsChanged` 에 실제와 같은 모양으로 답하지만, **실기기의 팝업 동작·권한 화면·
계정 전환 UX 는 담당자 확인이 필요하다.**

특히 **연결 버튼(검증 8)** 은 MetaMask 창을 띄우는 동작이라 실제로 봐야 한다.

### 4-2. 실제 백엔드와 붙여 보지 않았다

`VITE_AUTH_ADAPTER=mock` 으로 검증했다. 다만 이 티켓이 서버에서 받는 값은
`MyProfile.walletAddress` 하나뿐이고, `-130` 에서 BE DTO 와 대조를 마쳤다.

### 4-3. 하지 않은 것 (계획대로)

- **로그인 시 지갑 자동 재연결** — 티켓이 명시적으로 배제했다.
  자동 연결은 원하지 않은 지갑 창을 띄우고 로그인만 하려던 사람을 붙잡는다
- **헤더에 지갑 상태 표시** — 헤더는 항상 보이는 자리고 지갑 상태는 **지갑이 필요한
  순간에 중요**하다. 모든 화면에 경고를 띄우면 무뎌진다. 베팅 화면(Slice 1.4)이
  생길 때 그 화면에서 다시 판단한다
- **지갑 변경 기능** — `users.walletAddress` 가 NOT NULL UNIQUE 라 바꾸는 개념이 없다
- **네트워크(체인) 불일치 표시** — `-120` 이 가입 흐름에서 다룬다.
  이 티켓은 **계정** 불일치만 본다
- **디자인 토큰 적용** — 0.1 완료 후 일괄 처리
