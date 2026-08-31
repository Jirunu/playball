# [S15P21A503-120] 지원 네트워크 확인과 전환 요청 작업 계획

- **티켓**: [S15P21A503-120](https://ssafy.atlassian.net/browse/S15P21A503-120) — `[FE] 지원 네트워크 확인과 전환 요청 구현`
- **브랜치**: `feature/S15P21A503-120-network-guard`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다.`
- **구현하는 슬라이스**: [S15P21A503-106](https://ssafy.atlassian.net/browse/S15P21A503-106) `Slice 0.1.2 MetaMask 지갑을 연결한다`
- **선행 티켓**: [S15P21A503-119](https://ssafy.atlassian.net/browse/S15P21A503-119) 지갑 연결 모듈 (완료)
- **완료 기준**: 전환 거부와 미등록 네트워크를 구분해 안내하고, 지원 네트워크가 아니면 다음 단계로 진행할 수 없다.

---

## 1. 왜 이 작업이 필요한가

**지갑 주소는 모든 체인에서 같은데, 우리 컨트랙트는 한 체인에만 있다.**

`0xabc...` 라는 주소는 Ethereum Mainnet 에도, Sepolia 에도, 로컬 hardhat 에도 존재한다.
주소만 봐서는 지금 어느 체인에 붙어 있는지 알 수 없다. 그런데 우리가 배포한 컨트랙트는
`contracts/deployments/<chainId>.json` 이 말해주듯 **체인마다 따로** 올라간다.

사용자가 Mainnet 에 연결된 채로 베팅을 시도하면, Mainnet 의 그 주소에는 아무것도 없다.
최악의 경우 **진짜 ETH 를 허공에 보내고 되돌릴 수 없다.**

그래서 서명이나 트랜잭션을 보내기 전에 "지금 맞는 체인인가"를 확인하는 층이 필요하다.
[`-119`](https://ssafy.atlassian.net/browse/S15P21A503-119) 가 "누가 연결했나"를 담당했다면,
이 티켓은 **"어디에 연결했나"** 를 담당한다.

이 모듈이 없으면 다음 티켓인 [`-122`](https://ssafy.atlassian.net/browse/S15P21A503-122)
(논스 서명 요청)가 잘못된 체인에서 서명을 받게 된다.

## 2. 현재 상태

### 있는 것

`-119` 가 만든 `fe/src/features/wallet/` 이 있다.

| 파일 | 하는 일 |
|---|---|
| `model/types.ts` | `WALLET_ERROR_CODES` 5종, `WalletError`, `WalletStatus` |
| `lib/ethereum.ts` | `window.ethereum` 접근, provider 오류 → `WalletError` 변환 |
| `lib/walletConnection.ts` | `connectWallet`, `getWalletStatus`, `subscribeToAccountChange` |
| `index.ts` | 배럴 |

체인 값은 컨트랙트 쪽에 이미 확정되어 있다 — [`contracts/hardhat.config.ts`](../../../contracts/hardhat.config.ts).

```ts
const LOCAL_CHAIN_ID = 31337;
const LOCAL_RPC_URL = 'http://127.0.0.1:8545';
```

퍼블릭 테스트넷은 ADR-0003 이 **Sepolia (11155111)** 로 확정했다.

### 없는 것

- 체인 ID 를 읽는 코드가 프론트에 전혀 없다
- 어느 체인이 "우리 체인"인지 프론트가 모른다 (`fe/.env` 에 체인 항목이 없다)
- 네트워크 전환·등록 요청 경로가 없다

## 3. 무엇을 할 것인가

### 3-1. `fe/src/features/wallet/model/networks.ts` [신규]

지원 체인을 정하고 env 로 대상을 고른다.

- `KNOWN_CHAINS` — 31337(`Hardhat Local`), 11155111(`Sepolia`).
  이름 · 기본 통화 · 익스플로러 URL 을 들고 있다
- `targetChain` — `VITE_CHAIN_ID` 를 읽어 하나를 고른다. **모르는 값이면 던진다**
  (`.claude/CLAUDE.md` 코드 규칙 10, `-115` 의 `authAdapter` 와 같은 처리)
- `isSupportedChain(chainId)` — 순수 함수

`chainIdHex` 도 함께 들고 있는다. 지갑 API 는 chainId 를 **16진수 문자열**로 요구한다
(`31337` → `'0x7a69'`). 매번 변환하면 실수가 난다.

**한 번에 한 체인만 지원한다.** 컨트랙트 주소가 체인마다 달라서, 두 체인을 동시에 허용하려면
주소도 체인별로 들고 있어야 한다. 로컬은 hardhat, 배포는 Sepolia — **환경이 체인을 결정**한다.

### 3-2. `fe/src/features/wallet/lib/networkGuard.ts` [신규]

| 함수 | 하는 일 |
|---|---|
| `getCurrentChainId()` | `eth_chainId` 로 조회. 16진수 문자열을 `number` 로 바꿔 돌려준다 |
| `requestNetworkSwitch()` | 전환 요청. 미등록이면 등록까지 이어서 시도한다 |
| `subscribeToChainChange(listener)` | `chainChanged` 구독. 반환값은 해제 함수 |

`isSupportedChain` 은 `networks.ts` 의 순수 함수를 그대로 쓴다. 화면은 이렇게 쓴다.

`const chainId = await getCurrentChainId()` → `if (!isSupportedChain(chainId)) { 전환 요청 }`

**`requestNetworkSwitch` 의 흐름**

1. `wallet_switchEthereumChain` 요청 (`chainId` 만 보낸다)
2. `4001` → `SWITCH_REJECTED` 로 던진다
3. `4902`(미등록) → `rpcUrl` 이 있으면 `wallet_addEthereumChain` 을 이어서 호출한다.
   **MetaMask 는 등록에 성공하면 그 체인으로 함께 전환한다.** 다시 switch 를 부르지 않는다
4. 등록도 거부(`4001`)되면 `SWITCH_REJECTED`
5. `rpcUrl` 이 없으면 `NETWORK_NOT_ADDED` 로 던져 안내만 한다

### 3-3. `fe/src/features/wallet/model/types.ts` [수정]

오류 코드 3개를 추가한다.

| 코드 | 언제 | 문구 |
|---|---|---|
| `WRONG_NETWORK` | 대조 실패 | 다른 네트워크에 연결되어 있습니다 |
| `SWITCH_REJECTED` | 전환·등록 창에서 거부 (`4001`) | 네트워크 전환을 취소했습니다 |
| `NETWORK_NOT_ADDED` | 미등록인데 등록도 못 함 (`4902`) | MetaMask 에 네트워크가 등록되어 있지 않습니다 |

**`SWITCH_REJECTED` 를 따로 두는 이유** — 연결 거부도 전환 거부도 provider 는 `4001` 을 준다.
지금 `toWalletError` 는 `4001` 을 `USER_REJECTED`("지갑 연결을 취소했습니다")로 옮긴다.
네트워크 전환을 거부했는데 이 문구가 뜨면 틀린 안내다. 공용 매핑은 그대로 두고
**전환 함수 안에서만** 다시 던진다.

### 3-4. `fe/src/features/wallet/lib/ethereum.ts` [수정]

`getProviderErrorCode(cause): number | undefined` 를 export 한다.
`4902` 는 전환 요청에서만 나오는 코드라 공용 매핑(`PROVIDER_ERROR_CODES`)에 넣지 않는다.
넣으면 다른 요청이 실패했을 때도 "네트워크가 등록되지 않았다"는 엉뚱한 문구가 나온다.

### 3-5. `fe/.env` · `fe/.env.example` [수정]

```dotenv
# 31337: 로컬 hardhat, 11155111: Sepolia
VITE_CHAIN_ID=31337
# MetaMask 에 네트워크를 등록할 때 쓴다. Sepolia 는 MetaMask 내장이라 비워도 된다.
VITE_CHAIN_RPC_URL=http://127.0.0.1:8545
```

이름 · 통화 · 익스플로러는 chainId 로 코드에서 찾는다. 아는 체인이 둘뿐인데
env 를 더 늘리면 오타 낼 자리만 늘어난다.

> ⚠️ `VITE_` 가 붙은 값은 **빌드 시점에 브라우저 번들로 인라인된다.**
> 지금은 `127.0.0.1` 이라 문제가 없지만, Sepolia RPC 를 Alchemy·Infura 로 잡으면
> URL 에 API 키가 들어가고 그대로 공개된다. **키 없는 공개 RPC 를 쓴다.**
> `fe/AGENTS.md` 의 비밀값 규칙에 걸리는 지점이라 채울 때 반드시 확인한다.

컨트랙트 주소 2종은 `.env.example` 에 **주석으로만** 남긴다. 2주차 말 배포 후에 값이 오고,
`-120` 코드는 읽지 않는다.

### 3-6. `fe/src/features/wallet/index.ts` [수정]

`getCurrentChainId`, `requestNetworkSwitch`, `subscribeToChainChange`,
`isSupportedChain`, `targetChain` 을 공개한다.

## 4. 검증

`-119` 와 같이 dev 서버 콘솔에서 실제 MetaMask 로 확인한다.

| 단계 | 확인 방법 |
|---|---|
| 1. 지원 체인에 연결 | `getCurrentChainId()` 가 `31337` |
| 2. 다른 네트워크로 변경 | `isSupportedChain()` 이 `false` |
| 3. 전환 요청 (등록된 체인) | MetaMask 전환 창이 뜨고, 승인하면 체인이 바뀜 |
| 4. 전환 창에서 거부 | `WalletError.code === 'SWITCH_REJECTED'` |
| 5. 미등록 체인으로 전환 요청 | **등록 창**이 뜨고, 승인하면 등록과 전환이 함께 됨 |
| 6. 등록 창에서 거부 | `WalletError.code === 'SWITCH_REJECTED'` |
| 7. `VITE_CHAIN_RPC_URL` 을 비우고 5번 | `WalletError.code === 'NETWORK_NOT_ADDED'` |
| 8. MetaMask 에서 수동 변경 | 구독 콜백이 새 chainId 로 발화 |
| 9. `VITE_CHAIN_ID=99999` | 모듈 로드 시 `Error` (조용히 넘어가지 않음) |
| 10. 정적 검사 | `pnpm --filter fe typecheck` · `lint` · `pnpm fe:build` |

> 5번은 MetaMask 가 `4902` 를 `cause.data.originalError.code` 에 중첩해 넣는 경우가 알려져 있다.
> 실제로 그렇게 오면 그때 대응을 추가하고, 아니면 넣지 않는다.
>
> 5번을 재현하려면 MetaMask 에서 31337 네트워크를 먼저 **삭제**해야 한다.

## 5. 하지 않을 것

- **화면 연동.** `-119` 와 같은 모듈 티켓이다. 완료 기준의 "다음 단계로 진행할 수 없다"는
  화면 조건이라 [`-121`](https://ssafy.atlassian.net/browse/S15P21A503-121)(가입 화면 지갑 연결
  단계)에서 이 모듈을 써서 채운다. **결과 문서에 못 채운 완료 기준으로 명시한다.**
- **`chainChanged` 에서 페이지 리로드.** MetaMask 문서는 권장하지만 **가입 폼 입력값이 통째로
  날아간다.** 상태만 갱신하고 화면이 판단하게 둔다.
- **읽기 전용 `JsonRpcProvider`.** 지갑 없이 컨트랙트를 읽는 화면(Slice 2-1)이 올 때 만든다.
- **컨트랙트 주소를 코드가 읽는 것.** 배포 후에 값이 온다. `.env.example` 주석까지만.
- 재시도 · 타임아웃 · 지수 백오프.

## 6. 논의해서 정한 것

### 6-1. 미등록 네트워크를 자동 등록한다

`wallet_switchEthereumChain` 이 `4902`(미등록)를 주면 `wallet_addEthereumChain` 으로
등록 창을 이어서 띄운다.

**로컬 hardhat(31337)은 MetaMask 에 기본으로 없다.** 개인 노트북에서 도는 체인이라
MetaMask 가 알 방법이 없고, 온체인 슬라이스(1-5, 2-5)를 만지는 팀원 전원이 이 화면에서 막힌다.
수동 등록은 RPC URL · chainId · 통화 기호를 손으로 넣는 일이라 한 글자만 틀려도 다시 헤맨다.
우리가 그 값을 이미 알고 있으므로 버튼 한 번으로 끝낸다.

**감수하는 것** — 아래는 알고도 받아들인 비용이다.

- 등록은 사용자 MetaMask 에 **영구적인 변경**을 남긴다. 값이 틀리면 사용자가 직접 지워야 한다
  → `KNOWN_CHAINS` 값을 `contracts/hardhat.config.ts` 와 맞춰 실수 여지를 줄인다
- MetaMask 가 등록 창에 악성 RPC 경고를 붙인다. 연결 승인보다 무거운 승인이다
  → 최종 사용자는 Sepolia(MetaMask 내장)만 보므로 이 창을 볼 일이 사실상 없다
- 오류 경로가 늘어난다 (등록도 거부·실패한다) → 검증 5·6·7번으로 덮는다

**`31337` 은 hardhat 을 쓰는 프로젝트가 공통으로 쓰는 번호다.** 팀원이 다른 실습에서 이미
등록해 뒀다면 `4902` 가 나지 않고 전환이 그냥 성공하는데, 그 네트워크의 RPC 가 다른 포트를
가리킬 수 있다. chainId 만으로는 "맞는 노드인가"를 알 수 없고 이 티켓 범위 밖이다.
**남은 위험으로 결과 문서에 적는다.**

### 6-2. RPC URL 을 env 로 둔다

각 단계가 실제로 요구하는 값은 이렇다.

| 하는 일 | 메서드 | 필요한 값 |
|---|---|---|
| 체인 확인 | `eth_chainId` | 없음 (지갑이 답한다) |
| 전환 요청 | `wallet_switchEthereumChain` | chainId 뿐 |
| 등록 | `wallet_addEthereumChain` | chainId + **RPC URL** + 이름 + 통화 |

6-1 에서 등록을 하기로 했으므로 RPC URL 이 필요하다. 값이 비어 있으면 등록 경로를 타지 않고
`NETWORK_NOT_ADDED` 로 안내만 한다 — Sepolia 처럼 RPC 가 아직 미확정인 경우를 위해서다.

번들 노출 주의사항은 3-5 에 적었다.

## 7. 열린 질문

없다. 6번의 두 항목이 논의 대상이었고 결정했다.
