# [S15P21A503-120] 지원 네트워크 확인과 전환 요청 — 결과 문서

> 이 문서는 **블록체인도, 이 프로젝트도 처음 보는 사람**이 읽을 수 있게 썼습니다.
> §0에서 용어를 잡고 → §1에서 무엇이 어디에 생겼는지 보고 → §2부터 코드를 봅니다.

- **티켓**: [S15P21A503-120](https://ssafy.atlassian.net/browse/S15P21A503-120) — `[FE] 지원 네트워크 확인과 전환 요청 구현`
- **브랜치**: `feature/S15P21A503-120-network-guard`
- **계획 문서**: [plan/frontend/S15P21A503-120-network-guard.md](../../plan/frontend/S15P21A503-120-network-guard.md)
- **결과**: 파일 2건 신규 · 4건 수정. 지갑이 붙은 체인을 확인하고 전환·등록을 요청하는 모듈

> ⚠️ **먼저 알아야 할 것 — 이 티켓은 완전히 끝나지 않았습니다.**
> 완료 기준 중 "지원 네트워크가 아니면 **다음 단계로 진행할 수 없다**"는 화면 조건이라
> 모듈만으로는 채울 수 없습니다. [S15P21A503-121](https://ssafy.atlassian.net/browse/S15P21A503-121)에서 채웁니다.
> 자세한 건 [§4](#4-아직-안-끝난-것과-남은-위험).
>
> 실제 MetaMask 로 등록·전환·거부 경로를 모두 확인했습니다 ([§3-3](#3-3-실제-metamask-검증)).

---

## §0. 먼저 알아야 할 개념 5개

### 0-1. chainId — 네트워크마다 붙은 번호

이더리움 계열 네트워크는 저마다 고유 번호를 가진다.

| 체인 | chainId | 무엇 |
|---|---|---|
| Ethereum Mainnet | 1 | 진짜 돈이 도는 곳 |
| Sepolia | 11155111 | 이더리움 공식 테스트넷. 가짜 ETH |
| Hardhat Local | 31337 | 내 컴퓨터에서 도는 개발용 체인 |

**지갑 주소는 모든 체인에서 똑같다.** `0xabc...` 는 세 곳 모두에 존재한다. 주소만 봐서는
지금 어디에 붙어 있는지 알 수 없다. 그런데 우리 컨트랙트는 **한 체인에만** 배포된다.
엉뚱한 체인에서 트랜잭션을 보내면 그 주소에는 아무것도 없고, 최악의 경우 진짜 돈을 잃는다.

### 0-2. provider — 지갑과 대화하는 창구

MetaMask 를 설치하면 브라우저에 `window.ethereum` 이 생긴다. 이것이 provider 다.
EIP-1193 이라는 표준이 모양을 정해 두어서, 지갑이 무엇이든 같은 방식으로 말을 건다.

`provider.request({ method: 'eth_chainId' })` 를 부르면 `'0x7a69'` 가 온다.

**지갑 API 는 chainId 를 16진수 문자열로 주고받는다.** `0x7a69` 를 10진수로 바꾸면 31337 이다.

### 0-3. 전환과 등록 — 서로 다른 두 요청

| 메서드 | 하는 일 | 표준 |
|---|---|---|
| `wallet_switchEthereumChain` | 이미 등록된 네트워크로 **바꿔줘** | EIP-3326 |
| `wallet_addEthereumChain` | 모르는 네트워크를 **등록해줘** | EIP-3085 |

MetaMask 는 Mainnet·Sepolia 같은 공개 네트워크를 기본 내장한다. 하지만 **로컬 hardhat(31337)은
각자 노트북에서 도는 개인 체인이라 MetaMask 가 알 방법이 없다.** 그래서 전환만으로는 부족하다.

### 0-4. 오류 코드 4001 과 4902

provider 는 실패할 때 숫자 코드를 준다.

- **4001** — 사용자가 창에서 거부했다
- **4902** — 그런 네트워크를 모른다 (등록되어 있지 않다)

**4001 이 이 티켓의 함정이었다.** 지갑 *연결* 거부도, 네트워크 *전환* 거부도 똑같이 4001 이다.
기존 코드는 4001 을 `USER_REJECTED`("지갑 연결을 취소했습니다")로 옮기고 있었다. 그대로 두면
네트워크 전환을 거부한 사람에게 연결 얘기가 나온다.

### 0-5. `VITE_` 접두사 — 브라우저에 공개된다는 뜻

Vite 는 `VITE_` 로 시작하는 환경변수만 브라우저 코드에 넘긴다. 그리고 **빌드 시점에 값을 그대로
박아 넣는다.** 번들을 열면 누구나 볼 수 있다. 비밀값을 여기 두면 안 된다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일 지도

```
fe/src/features/wallet/
├─ model/
│  ├─ networks.ts     [신규]  어느 체인이 우리 체인인가
│  └─ types.ts        [수정]  오류 코드 3개 추가
├─ lib/
│  ├─ ethereum.ts     [수정]  getProviderErrorCode 공개
│  ├─ walletConnection.ts     (변경 없음 — S15P21A503-119)
│  └─ networkGuard.ts [신규]  확인 · 전환 · 등록 · 구독
└─ index.ts           [수정]  배럴 확장

fe/.env.example       [수정]  VITE_CHAIN_ID · VITE_CHAIN_RPC_URL
fe/.env               [수정]  같은 값 (git 에 올라가지 않음)
```

### 1-2. S15P21A503-119 와 이 티켓의 관계

같은 `wallet` feature 안에서 **서로 다른 질문**을 담당한다.

| 티켓 | 파일 | 답하는 질문 |
|---|---|---|
| `-119` | `walletConnection.ts` | **누가** 연결했나 (주소) |
| `-120` | `networkGuard.ts` | **어디에** 연결했나 (체인) |

둘 다 `ethereum.ts`(provider 접근)와 `model/types.ts`(오류 타입) 위에 앉는다.

```
networkGuard.ts ─────┐
                     ├──> ethereum.ts ──> window.ethereum
walletConnection.ts ─┘         │
                               └──> model/types.ts (WalletError)

networkGuard.ts ──> model/networks.ts (targetChain)
```

### 1-3. 화면은 아직 이 모듈을 쓰지 않는다

`-119` 와 같은 **모듈 티켓**이다. `/signup` 2단계는 여전히 "후속 작업에서 연결됩니다" 상태다.
화면 연결은 `-121` 이 한다. 이 티켓의 산출물은 그때 쓸 함수들이다.

---

## §2. 코드 — 파일별로

### 2-1. `model/networks.ts` — 어느 체인이 우리 체인인가

**한 번에 한 체인만 지원한다.** 컨트랙트 주소가 체인마다 달라서, 두 체인을 동시에 허용하려면
주소도 체인별로 들고 있어야 한다. 로컬은 hardhat, 배포는 Sepolia — 환경이 체인을 결정한다.

아는 체인의 메타데이터는 코드에 둔다.

```ts
const KNOWN_CHAINS: Record<number, ChainMeta> = {
  31337: { name: 'Hardhat Local', nativeCurrency: {...}, explorerUrl: null },
  11155111: { name: 'Sepolia', nativeCurrency: {...}, explorerUrl: 'https://sepolia.etherscan.io' },
}
```

값은 [`contracts/hardhat.config.ts`](../../../contracts/hardhat.config.ts) 의 `LOCAL_CHAIN_ID` 와
ADR-0003 에서 가져왔다. **env 를 늘리는 대신 코드에 둔 이유**는 아는 체인이 둘뿐인데
이름·통화·익스플로러까지 env 로 빼면 오타 낼 자리만 늘어나기 때문이다.

env 는 둘만 읽는다. `VITE_CHAIN_ID` 로 대상을 고르고, `VITE_CHAIN_RPC_URL` 은 등록에만 쓴다.

```ts
if (meta === undefined) {
  throw new Error(`VITE_CHAIN_ID 가 올바르지 않습니다: ...`)
}
```

**모르는 값이면 앱이 뜨지 않는다.** 조용히 기본값으로 떨어지면 엉뚱한 체인에 서명하게 되는데,
그 사고는 화면상 아무 증상이 없어 원인을 찾기 어렵다. `-115` 의 `authAdapter` 와 같은 처리다.

`chainIdHex` 를 함께 들고 있는 이유는 지갑 API 가 16진수 문자열을 요구해서다. 호출할 때마다
변환하면 실수가 난다.

### 2-2. `lib/networkGuard.ts` — 확인하고 전환한다

공개하는 것은 셋이다.

| 함수 | 하는 일 |
|---|---|
| `getCurrentChainId()` | `eth_chainId` 조회. 16진수를 `number` 로 바꿔 돌려준다 |
| `requestNetworkSwitch()` | 전환 요청. 미등록이면 등록까지 이어서 |
| `subscribeToChainChange(listener)` | 네트워크 변경 구독. 반환값은 해제 함수 |

**16진수는 이 모듈 밖으로 나가지 않는다.** 호출부가 진법을 신경 쓰지 않게 하려는 것이다.

`requestNetworkSwitch` 의 흐름이 이 티켓의 핵심이다.

```
wallet_switchEthereumChain
├─ 성공                    → 끝
├─ 4001 (거부)             → SWITCH_REJECTED
├─ 그 밖의 오류             → toWalletError 로 넘김
└─ 4902 (미등록)
   ├─ rpcUrl 있음 → wallet_addEthereumChain
   │                ├─ 성공  → 끝
   │                └─ 4001 → SWITCH_REJECTED
   └─ rpcUrl 없음 → NETWORK_NOT_ADDED (안내만)
```

**등록에 성공하면 switch 를 다시 부르지 않는다.** MetaMask 가 등록과 전환을 함께 처리한다.

`rpcUrl` 이 없을 때 안내로 떨어지게 둔 이유는 Sepolia RPC 가 아직 미확정이라 빈 값이 될 수
있어서다. Sepolia 는 MetaMask 내장이라 애초에 4902 가 나지 않지만, 값이 없는데 등록을 시도하면
깨진다.

`subscribeToChainChange` 는 **페이지를 리로드하지 않는다.**

> MetaMask 문서는 이 시점에 페이지 리로드를 권장하지만 하지 않는다 —
> 가입 폼에 입력한 값이 통째로 날아간다. 상태만 갱신하고 화면이 판단하게 둔다.

구독 콜백 안에서는 던지지 않는다. 잡을 곳이 없기 때문에, 읽을 수 없는 값이 오면 조용히 넘긴다.

### 2-3. `model/types.ts` — 오류 코드 3개 추가

기존 5개(`NOT_INSTALLED` `USER_REJECTED` `REQUEST_PENDING` `LOCKED` `UNKNOWN`)에 더했다.

| 코드 | 언제 | 문구 |
|---|---|---|
| `WRONG_NETWORK` | 대조 실패 | 지원하지 않는 네트워크에 연결되어 있습니다. 네트워크를 전환해 주세요. |
| `SWITCH_REJECTED` | 전환·등록 거부 | 네트워크 전환을 취소했습니다. |
| `NETWORK_NOT_ADDED` | 미등록 + RPC 없음 | MetaMask 에 네트워크를 직접 추가한 뒤 다시 시도해 주세요. |

`UNKNOWN` 은 catch-all 이라 목록 맨 끝에 그대로 두었다.

**`SWITCH_REJECTED` 를 따로 둔 것이 §0-4 함정에 대한 답이다.** 공용 매핑(4001 → `USER_REJECTED`)은
건드리지 않고, 전환 함수 안에서만 다시 던진다. 지갑 연결 쪽 문구가 바뀌지 않는다.

### 2-4. `lib/ethereum.ts` — `getProviderErrorCode` 공개

```ts
export function getProviderErrorCode(cause: unknown): number | undefined {
  return isProviderError(cause) ? cause.code : undefined
}
```

**4902 를 공용 매핑에 넣지 않은 이유** — 4902 는 네트워크 전환 요청에서만 나온다. 공용 매핑에
넣으면 관계없는 요청이 실패했을 때도 "네트워크가 등록되지 않았다"는 엉뚱한 문구가 나간다.
그래서 숫자 코드를 꺼내는 함수만 공개하고, 해석은 호출부가 한다.

파일 머리 주석 한 줄도 고쳤다. `ethers 는 ... 네트워크(-120, -122)에서 쓴다` 라고 되어 있었는데
네트워크 전환도 표준 API 로만 하게 되어 사실과 달라졌다.

### 2-5. `.env.example` — 값과 경고

```dotenv
VITE_CHAIN_ID=31337
VITE_CHAIN_RPC_URL=http://127.0.0.1:8545
```

RPC 항목에는 경고를 붙였다.

> ⚠️ VITE_ 가 붙은 값은 빌드 시점에 브라우저 번들로 인라인된다. 누구나 볼 수 있다.
> API 키가 들어간 RPC URL(Alchemy·Infura)을 넣지 않는다. 키 없는 공개 RPC 를 쓴다.

**컨트랙트 주소는 변수명을 짓지 않고 주석으로 남겼다.** 티켓은 "환경변수 자리만 비워둔다"고
했지만, `contracts/` 에는 아직 `DemoEmitter` 와 `Ping` 뿐이고 예측 마켓·토큰 컨트랙트가 없다.
이름을 지어내면 나중에 전부 바꿔야 한다. 백엔드가 쓰는 이름(`CHAIN_CONTRACT_ADDRESS`,
`CHAIN_MARKET_ADDRESS`)과 값이 오는 곳(`contracts/deployments/<chainId>.json`)만 적어 두었다.

---

## §3. 검증 결과

### 3-1. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 (`tsc -b`) |
| `pnpm --filter fe lint` | 통과 (oxlint, 지적 없음) |
| `pnpm fe:build` | 통과 (99 모듈, 247.26 kB) |
| `npx prettier --check` | 신규 2파일 통과 |

### 3-2. 런타임 검증 — dev 서버 콘솔

가짜 provider(EIP-1193 흉내)를 `window.ethereum` 에 넣어 분기를 하나씩 태웠다.
**MetaMask 로는 재현하기 어려운 오류 경로를 결정적으로 확인하기 위해서다.**

| 검증 | 결과 |
|---|---|
| `targetChain` 이 env 를 읽음 | `chainId 31337` · `chainIdHex '0x7a69'` · `rpcUrl http://127.0.0.1:8545` · `explorerUrl null` |
| `eth_chainId` 진법 변환 | `'0x7a69'` → `31337`, `isSupportedChain` = `true` |
| 다른 체인 | `'0x1'` → `1`, `isSupportedChain` = `false` |
| 읽을 수 없는 응답 | `UNKNOWN` · "연결된 네트워크를 읽지 못했습니다." |
| 전환 성공 | `wallet_switchEthereumChain` 만 호출, 파라미터 `chainId: '0x7a69'` |
| 전환 거부 4001 | `SWITCH_REJECTED` (연결 거부 문구가 아님) |
| 미등록 4902 | switch → **add 순으로 호출**. `chainName` · `rpcUrls` · `nativeCurrency` 정확 |
| 4902 + 등록 거부 | `SWITCH_REJECTED` |
| RPC 미설정 + 4902 | `NETWORK_NOT_ADDED`, **add 를 호출하지 않음** |
| `chainChanged` 구독 | `'0xaa36a7'` → `11155111` 발화. 이상한 값은 무시. 해제 후 리스너 0 |
| provider 없음 | `NOT_INSTALLED` |
| `VITE_CHAIN_ID=99999` | 모듈 로드 시 `Error: VITE_CHAIN_ID 가 올바르지 않습니다: 99999. 31337 또는 11155111 여야 합니다.` |

익스플로러가 없는 로컬 체인이라 등록 파라미터에서 `blockExplorerUrls` 가 **빠져 있는 것**까지
확인했다. 의도한 동작이다.

### 3-3. 실제 MetaMask 검증

크롬 + MetaMask 확장에서 직접 확인했다. 로컬 hardhat 노드(`pnpm chain:node`)를 띄운 상태다.
**노드가 떠 있어야 한다** — MetaMask 는 등록 요청을 받으면 준 RPC 주소에 실제로 접속해
chainId 가 맞는지 확인한다.

시작 상태는 31337 **미등록** + Ethereum Mainnet 연결이었다.

| 단계 | 결과 |
|---|---|
| 미등록 상태에서 전환 요청 | **"Add Hardhat Local" 창이 뜸.** `Network: Hardhat Local`, `RPC: 127.0.0.1:8545` |
| 그 창에서 `Cancel` | `SWITCH_REJECTED` · "네트워크 전환을 취소했습니다." |
| 다시 요청 후 `Confirm` | `✅ 등록+전환 성공. 지금 체인: 31337` |
| Ethereum 으로 되돌린 뒤 재요청 | `전환 전: 1` → `✅ 전환 성공. 지금 체인: 31337` |

**확인된 것 셋.**

1. **`4902` 는 최상위 코드로 온다.** 콘솔에 찍힌 provider 오류가
   `{code: 4902, message: 'Unrecognized chain ID "0x7a69"...'}` 였다.
   `data.originalError.code` 중첩은 이 환경에서 일어나지 않았고, 그래서 대응을 넣지 않았다
2. **등록에 성공하면 MetaMask 가 전환까지 한다.** `wallet_addEthereumChain` 뒤에
   `wallet_switchEthereumChain` 을 다시 부르지 않는다는 가정이 맞았다
3. **거부는 `SWITCH_REJECTED` 로 나온다.** provider 는 `{code: 4001, message: 'User rejected
   the request.'}` 를 주는데, 화면에는 "지갑 연결을 취소했습니다"가 아니라 전환 문구가 나갔다

> 📌 **한 번 등록한 뒤에는 전환 창이 다시 뜨지 않는다.**
> 최근 MetaMask 는 사이트별로 네트워크 권한을 관리해서, 등록을 승인한 시점에
> `localhost:5173` 이 그 체인 권한을 얻는다. 이후 같은 체인으로의 전환은 프롬프트 없이 즉시 된다.
> **`-121` 화면을 만들 때 이 점을 감안한다** — 전환 버튼을 눌러도 아무 창이 안 뜨고
> 바로 성공하는 경우가 정상이므로, "확인 창이 뜹니다" 같은 안내를 넣으면 안 된다.
>
> 이 때문에 전환 요청의 4001 거부는 실제 지갑으로 재현할 수 없었다. 등록 창 거부가 같은 매핑
> 코드를 타므로 실질적으로 덮이며, 나머지 한 분기는 3-2 의 가짜 provider 로 확인했다.

### 3-4. 화면 회귀

`/signup` 과 `/admin/events` 가 정상 렌더링된다. 이 티켓은 화면을 건드리지 않았다.

> 콘솔에 `/src/app/components/signup/SignupFlow.tsx` 404 오류가 남아 있는데 **이 작업과 무관하다.**
> `-117`(`ae30122`)이 파일을 `features/auth/components/` 로 옮기면서 사라진 경로이고,
> 그 머지 전부터 떠 있던 dev 서버의 낡은 HMR 항목이다. 서버를 재시작하면 사라진다.

---

## §4. 아직 안 끝난 것과 남은 위험

### 4-1. 못 채운 완료 기준

> 지원 네트워크가 아니면 **다음 단계로 진행할 수 없다**

화면 조건이라 모듈만으로는 채울 수 없다. [`-121`](https://ssafy.atlassian.net/browse/S15P21A503-121) 이
이 모듈을 써서 채운다. `WRONG_NETWORK` 코드와 `isSupportedChain` 이 그때 쓸 재료다.

### 4-2. 4902 중첩 — 확인 결과 해당 없음 (대응 넣지 않음)

MetaMask 가 4902 를 `cause.data.originalError.code` 안에 넣어 보내는 사례가 알려져 있어
계획서에 위험으로 적어 두었다. 그렇게 오면 자동 등록이 조용히 발화하지 않기 때문이다.

**실제로는 최상위 `code` 로 왔다** (3-3). 계획서대로 "관측되면 추가한다"였으므로 넣지 않았다.

다만 MetaMask 버전에 따라 달라질 수 있다. 자동 등록이 안 되고 "지갑에 연결하지 못했습니다"가
뜬다는 제보가 오면 `getProviderErrorCode` 가 중첩까지 훑도록 고치면 된다. 고칠 자리는
`lib/ethereum.ts` 한 곳이다.

### 4-3. MetaMask 버전에 따라 전환 창이 안 뜬다

3-3 의 📌 항목이다. 사이트가 이미 그 체인 권한을 가지고 있으면 전환이 프롬프트 없이 즉시 된다.
동작 자체는 문제가 없지만 **화면 문구가 이 사실과 어긋나면 안 된다.** `-121` 에서 감안한다.

### 4-4. 31337 이 이미 다른 RPC 로 등록된 경우

`31337` 은 hardhat 을 쓰는 프로젝트가 공통으로 쓰는 번호다. 팀원이 다른 실습에서 이미
등록해 두었다면 4902 가 나지 않고 전환이 그냥 성공하는데, **그 네트워크의 RPC 가 다른 포트를
가리킬 수 있다.** chainId 만으로는 "맞는 노드인가"를 알 수 없다.

이 티켓 범위 밖이다. 잡으려면 노드에 실제로 질의해 대조해야 하는데, 그건 읽기 전용
provider 가 생기는 시점(Slice 2-1)의 일이다.

### 4-5. Sepolia RPC 는 아직 비어 있다

값이 확정되면 `.env` 에 채운다. **API 키가 들어간 URL 을 넣으면 번들에 그대로 공개된다.**
키 없는 공개 RPC(`https://ethereum-sepolia-rpc.publicnode.com`)를 쓴다.

---

## §5. 한 줄 요약

지갑이 **어느 체인에 붙어 있는지** 확인하고, 다르면 전환을, 등록조차 안 되어 있으면 등록을
요청하는 모듈을 만들었다. 거부·미등록을 서로 다른 오류 코드로 구분해 화면이 다른 안내를
낼 수 있다. 실제 MetaMask 로 등록·전환·거부를 모두 확인했다. **화면 연결은 `-121` 에 남아 있다.**
