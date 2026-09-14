# S15P21A503-331 · [FE] EIP-712 타입 데이터 서명 함수 구현

| | |
|---|---|
| 티켓 | [S15P21A503-331](https://ssafy.atlassian.net/browse/S15P21A503-331) |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) · [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다 |
| 스토리 | `implements` [S15P21A503-13](https://ssafy.atlassian.net/browse/S15P21A503-13) Slice 1.4.1 |
| 브랜치 | `feature/S15P21A503-331-typed-data-signing` (base: `develop` @ `f8d0f32`) |
| 담당 | 임지영 (FE) |
| 완료 기준 | 서버가 준 서명 문서를 손대지 않고 그대로 넘겨 서명을 받고, 사용자가 거부하면 `SIGNATURE_REJECTED` 로 던진다 |
| 막는 티켓 | `blocks` [S15P21A503-333](https://ssafy.atlassian.net/browse/S15P21A503-333) 제출 흐름 |

---

## 1. 왜 이 작업이 필요한가

지금 FE 의 서명 수단은 `messageSigning.ts` 의 **`personal_sign` 하나**다. 그것은 회원가입에서
"이 지갑의 주인이다" 를 증명하는 용도이고, 서명 대상이 서버가 준 **문구 한 줄**이다.

베팅은 다르다. 서명 대상이 **구조화된 값**(이벤트·선택지·금액·논스·만료)이고, 사용자가
지갑 창에서 **자기가 승인하는 내용을 항목별로 읽을 수 있어야 한다**(Slice 1.4.3 의 완료 조건).
그것이 `eth_signTypedData_v4` 이고, 지금 FE 에는 그 호출이 없다.

`-330` 이 서명 문서를 받아오는 데까지 해 뒀다. **그 문서를 지갑에 넘길 함수가 없어서
`-333` 이 시작되지 않는다.**

## 2. 현재 상태

| | 있는 것 | 없는 것 |
|---|---|---|
| `wallet/lib/ethereum.ts` | `getEthereumProvider` · `getProviderErrorCode` · `toWalletError` · `requestFromWallet` | — |
| `wallet/lib/messageSigning.ts` | `signMessage`(personal_sign) · `recoverSigner` | 타입 데이터용 대응물 |
| `wallet/model/types.ts` | `SIGNATURE_REJECTED` · `SIGNATURE_ADDRESS_MISMATCH` · `SIGNATURE_MALFORMED` 코드가 **이미 있다** | 문서 타입 |
| 의존성 | `ethers` 설치됨 (`verifyMessage` 사용 중) | — |

`requestFromWallet` 을 쓰지 않는다. 그 함수는 4001 을 **`USER_REJECTED`**("지갑 연결을
취소했습니다")로 옮기는데, 이미 연결한 사람에게 나갈 문구가 아니다. `messageSigning.ts` 가
같은 이유로 provider 를 직접 부르고 4001 을 `SIGNATURE_REJECTED` 로 옮긴다 — **그 선례를
그대로 따른다.**

## 3. 무엇을 할 것인가

| 파일 | 내용 |
|---|---|
| `wallet/model/types.ts` | `TypedDataDocument` 타입 추가 (지갑에 넘길 문서의 최소 모양) |
| `wallet/lib/typedDataSigning.ts` | **신규.** `signTypedData()` · `recoverTypedDataSigner()` |
| `wallet/index.ts` | 두 함수와 타입 export |

### 3-1. `signTypedData(address, document)`

```ts
provider.request({
  method: 'eth_signTypedData_v4',
  params: [address, JSON.stringify(document)],   // ⚠️ personal_sign 과 순서가 반대
})
```

- **문서를 손대지 않는다.** 값을 다시 만들거나 표기를 바꾸면 서명이 깨지고, 그 실패는
  접수 성공 뒤 **수십 초 뒤 온체인 거절**로만 드러난다.
- `types.EIP712Domain` 을 **그대로 둔다.** 지갑이 요구한다.
- 4001 → `SIGNATURE_REJECTED`. 나머지는 `toWalletError`.
- 결과가 문자열이 아니면 `UNKNOWN` 으로 던진다(`signMessage` 와 같은 처리).

### 3-2. `recoverTypedDataSigner(document, signature)`

ethers `verifyTypedData` 로 서명자를 되뽑아 **소문자**로 돌려준다.
`messageSigning.ts` 의 `recoverSigner` 와 짝을 이루는 함수다.

🔴 **여기서는 `EIP712Domain` 을 빼야 한다.** ethers 는 주 타입을 "참조되지 않는 유일한
타입" 으로 추론하는데, 도메인이 함께 있으면 후보가 둘이 되어 **던진다.** 지갑에 넘길 때는
반대로 있어야 한다 — **요구 조건이 서로 반대인 두 자리**라 함수 안에서 처리하고 호출부가
기억하지 않게 한다. (BE `bet-signature.ts` 가 같은 이유로 상수를 두 벌 들고 있다.)

**왜 넣나.** 서명 창은 **그 시점의 활성 계정**으로 서명한다. MetaMask 계정 전환은 클릭 두
번이라, 연결 확인을 통과한 뒤에도 다른 계정으로 서명될 수 있다. 그 서명은 서버가 어떻게
판단하든 통과하지 못하므로(BE 가 `SIGNATURE_INVALID` 400) **접수 전에 잡아
`SIGNATURE_ADDRESS_MISMATCH` 로 알린다.** 이 코드는 이미 정의돼 있고 쓰는 곳이 그 자리다.

### 3-3. `TypedDataDocument` 타입

`features/bets` 의 `BetSigningDocument` 를 import 하지 않는다 — wallet 은 베팅을 모르는
아래층이다. 수령·인출 서명(`@app/shared` 에 타입이 이미 있다)도 같은 함수를 쓸 것이므로
**도메인을 모르는 최소 모양**으로 둔다.

```ts
export type TypedDataDocument<TMessage extends object = object> = {
  primaryType: string
  domain: { name: string; version: string; chainId: number; verifyingContract: string }
  types: Record<string, { name: string; type: string }[]>
  message: TMessage
}
```

`message` 를 `Record<string, unknown>` 이 아니라 `object` 로 두는 이유: `@app/shared` 의
`BetSignaturePayload` 가 **interface** 라 인덱스 시그니처가 없어 `Record` 에 대입되지 않는다.
ethers 에 넘길 때 한 번만 좁히고, 그 자리에 이유를 주석으로 남긴다.

## 4. 검증

**MetaMask 확장은 이 세션의 브라우저에 없다.** 그래서 provider 호출과 서명 계산을 나눠
확인한다 — 둘 다 실제로 돌려본다.

| 단계 | 확인 방법 |
|---|---|
| 1. 서명 계산 왕복 | dev 서버 콘솔에서 ethers 임의 지갑으로 `signTypedData`(ethers) → `recoverTypedDataSigner` 가 그 주소를 돌려주는지. **`EIP712Domain` 을 안 빼면 여기서 던진다** |
| 2. 잘못된 서명 | 깨진 서명 문자열 → `SIGNATURE_MALFORMED` |
| 3. provider 호출 | `window.ethereum` 을 가짜로 주입해 `params` 가 `[주소, JSON 문자열]` 순서인지, 문서가 **글자 그대로** 실리는지 |
| 4. 거부 경로 | 가짜 provider 가 `{ code: 4001 }` 을 던지면 `SIGNATURE_REJECTED` |
| 5. 미설치 | provider 없음 → `NOT_INSTALLED` |
| 6. 정적 검사 | `pnpm --filter fe typecheck` · `lint` · `pnpm fe:build` 각 1회 |

⚠️ **실제 MetaMask 창은 이 티켓에서 확인하지 못한다.** 지갑 창의 항목 표시(이벤트·선택지·
금액이 구조화되어 보이는지)는 `-333` 에서 사용자가 직접 눌러 확인해야 한다. 결과 문서에 적는다.

## 5. 하지 않을 것

- **`messageSigning.ts` 를 건드리지 않는다.** 회원가입이 쓰는 코드다. 두 파일에 공통 부분이
  있어 보여도 지금 합치지 않는다 — 4001 처리 말고는 겹치는 것이 없다.
- 수령·인출 서명 연동(`CLAIM_*`·`WITHDRAW_*`). 타입만 shared 에 있고 티켓이 없다.
- 화면·버튼·상태 표시 — `-332`·`-333`·`-334`.
- 서명 결과 캐시·재시도.

## 6. 결정 사항

**`recoverTypedDataSigner` 를 같이 넣는다.** 티켓 제목은 "서명 함수" 하나지만, 이웃 파일
(`messageSigning.ts`)이 이미 서명·복구를 한 쌍으로 들고 있고 BE 도 같은 쌍을 갖는다.
계정 전환으로 인한 실패를 **접수 전에** 잡는 유일한 수단이라 `-333` 이 곧바로 쓴다.
반대로 이것 없이 `-333` 에 넘기면 그 티켓에서 wallet 파일을 또 열게 된다.
