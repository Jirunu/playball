# [S15P21A503-122] 논스 서명 요청 연동 작업 계획

- **티켓**: [S15P21A503-122](https://ssafy.atlassian.net/browse/S15P21A503-122) — `[FE] 논스 서명 요청 연동 구현`
- **브랜치**: `feature/S15P21A503-122-nonce-signature`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다.`
- **구현하는 슬라이스**: [S15P21A503-107](https://ssafy.atlassian.net/browse/S15P21A503-107) `Slice 0.1.3 논스 서명으로 지갑 소유권을 검증한다`
- **선행 티켓**: [S15P21A503-120](https://ssafy.atlassian.net/browse/S15P21A503-120) 네트워크 확인 (완료)
- **이 티켓이 막고 있는 것**: [S15P21A503-123](https://ssafy.atlassian.net/browse/S15P21A503-123) 서명 실패 처리 · [S15P21A503-124](https://ssafy.atlassian.net/browse/S15P21A503-124) 가입 완료 제출

**완료 기준**

서버가 내려준 문구를 그대로 서명에 넘기고, **검증 성공 여부를 프론트엔드가 자체 판단하지 않고
서버 응답으로만 판단한다.**

---

## 1. 왜 이 작업이 필요한가

**지갑을 연결하는 것과 그 지갑의 주인임을 증명하는 것은 다른 일이다.**

[`-121`](https://ssafy.atlassian.net/browse/S15P21A503-121) 이 만든 2단계는 주소를 *읽을* 수만
있다. 브라우저가 알려준 주소일 뿐, 그 지갑의 개인키를 가진 사람인지는 모른다. 주인만 만들 수
있는 서명을 받아야 증명이 된다.

지금 `/signup` 3단계는 여전히 이 문구다.

> 이 단계의 기능은 후속 작업에서 연결됩니다.

이 티켓이 그 자리를 채우면 **회원가입에 필요한 재료가 전부 모인다** — 계정 정보(1단계) ·
지갑 주소(2단계) · 서명(3단계). 실제 제출은 [`-124`](https://ssafy.atlassian.net/browse/S15P21A503-124) 다.

## 2. 서명 방식 — EIP-712 가 아니다

**개인 서명(`personal_sign`)이다.** 티켓 본문이 못박고 있다.

> 서명 대상 문구는 서버가 `message` 필드에 **완성해서 내려주므로 프론트가 조립하지 않는다.**
> 한 글자만 어긋나도 검증이 실패한다.

`@app/shared` 의 `buildEip712Domain` 은 쓰지 않는다. 그 주석이 대상 흐름을 셋으로 못박고 있고,
회원가입 논스는 거기 없다.

> 대상 흐름은 셋이다 — 베팅(배치) · 수령 · 인출

**그래서 컨트랙트 주소가 필요 없다.** EIP-712 서명은 Slice 2.x(베팅)에서 처음 쓴다.

### 논스의 성질

| | 값 |
|---|---|
| 만드는 곳 | 서버 (HMAC, stateless) |
| 만료 | **5분** |
| 일회용인가 | **아니다** — 저장소가 없어 재사용을 강제할 수 없다 |
| 검증 시점 | 별도 API 가 아니라 **`POST /api/v1/auth/sign-up` 에 동봉** |

가입 요청에 동봉되는 이유는 `users.walletAddress` 가 `NOT NULL` 이라 **계정 행이 마지막에
한 번에 생성되어야** 하기 때문이다.

## 3. 현재 상태

### 있는 것

| 위치 | 내용 |
|---|---|
| `features/auth/adapters/authAdapterPort.ts` | `requestWalletNonce(walletAddress)` |
| `features/auth/model/types.ts` | `WalletNonce { nonce, message, expiresAt }` · `SignUpRequest` |
| `features/auth/adapters/mockAuthAdapter.ts` | 논스 발급 목업 |
| `features/wallet/lib/ethereum.ts` | `requestFromWallet` · `toWalletError` |
| `features/auth/components/SignupFlow.tsx` | `walletAddress` 상태 (`-121`) |

`SignUpRequest` 에 자리가 이미 있다 — `walletSignature` 와 `nonce`.

### 없는 것

- **서명을 요청하는 코드가 프론트에 전혀 없다** (`personal_sign` 을 쓰는 곳이 하나도 없다)
- 3단계 화면
- 서명값을 들고 있을 자리

### 고쳐야 할 사실 오류

`authAdapterPort.ts` 가 논스를 **"일회용"** 이라고 적고 있다. 백엔드가 명시적으로 아니라고
확인해 줬다. 이 티켓이 논스를 다루므로 여기서 바로잡는다.

`mockAuthAdapter` 도 서명 검증 후 논스를 삭제해 일회용처럼 굴고 있다. 목업이 실제보다 엄격한
것이라 깨지지는 않지만, **실제와 다른 규칙을 목업이 가르치면 안 된다.**

## 4. 무엇을 할 것인가

### 4-1. `features/wallet/lib/messageSigning.ts` [신규]

```ts
export async function signMessage(address: string, message: string): Promise<string>
```

`personal_sign` 을 부른다. 파라미터 순서는 `[message, address]` 다.

**서버가 준 문구를 그대로 넘긴다.** 다듬거나 앞뒤를 붙이지 않는다 — 한 글자만 달라도 서버가
복구한 주소가 달라져 검증이 실패한다.

### 4-2. `features/wallet/model/types.ts` [수정]

`SIGNATURE_REJECTED` 코드를 추가한다.

지갑 연결 거부 · 네트워크 전환 거부 · **서명 거부**가 provider 에서 전부 `4001` 로 온다.
`-120` 이 전환 거부에 `SWITCH_REJECTED` 를 따로 둔 것과 같은 이유다 — 서명을 거부한 사람에게
"지갑 연결을 취소했습니다" 가 나가면 틀린 안내다.

### 4-3. `features/auth/components/SignupSignatureStep.tsx` [신규]

```
[서명하기] 클릭
   → 논스 요청 (서버)
   → 받은 message 로 서명 요청 (MetaMask 창)
   → 서명값과 논스를 흐름에 넘김
```

**진입하자마자 논스를 받지 않는다.** 논스는 5분이면 만료된다. 사용자가 화면을 열어두고
딴짓하면 만료된 논스로 서명하게 된다. **버튼을 누른 직후에 받아 만료 여지를 최소로 줄인다.**

서명이 끝나면 서명값을 화면에 보여주고(앞뒤 축약), 다음 단계로 넘어갈 수 있게 한다.
**"검증됨" 이라고 쓰지 않는다** — 완료 기준이 명시하듯 검증 여부는 서버만 안다.
프론트는 "서명을 받았다"까지만 말할 수 있다.

### 4-4. `features/auth/components/SignupFlow.tsx` [수정]

서명 결과를 보관한다. `-124` 가 가입 요청에 싣는다.

```ts
const [signature, setSignature] = useState<{ nonce: string; walletSignature: string } | null>(null)
```

지갑 주소가 없는 상태로 3단계에 오면(뒤로 갔다가 연결이 끊긴 경우) 2단계로 돌아가게 한다.

### 4-5. `authAdapterPort.ts` · `mockAuthAdapter.ts` [수정]

- 포트 주석에서 "일회용" 을 걷어내고 만료 5분 · 재사용 가능으로 고친다
- 목업이 논스를 지우지 않게 한다 (실제 서버가 그렇지 않다)

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 2단계에서 3단계로 이동 | 서명 화면이 뜨고 연결된 주소가 보인다 |
| 2. `서명하기` 클릭 | MetaMask **서명 창**이 뜬다 (연결 창이 아니다) |
| 3. 서명 창의 문구 | 서버가 준 `message` 와 **글자 그대로** 같다 |
| 4. 승인 | 서명값이 화면에 보이고 다음 단계 버튼이 생긴다 |
| 5. **거부** | `SIGNATURE_REJECTED` — "서명을 취소했습니다." (연결 문구가 아님) |
| 6. 같은 논스로 두 번 서명 | 막지 않는다 (일회용이 아니다) |
| 7. 지갑 미연결로 3단계 진입 | 2단계로 돌아가라는 안내 |
| 8. 375px | 서명값이 넘치지 않는다 |
| 9. 정적 검사 | `typecheck` · `lint` · `fe:build` |

**3번이 이 티켓의 핵심이다.** 문구가 한 글자라도 다르면 서버 검증이 실패하는데,
**실패가 이 단계에서 드러나지 않고 가입 제출(-124)에서야 드러난다.**

## 6. 하지 않을 것

- **가입 요청 제출** — [`-124`](https://ssafy.atlassian.net/browse/S15P21A503-124).
  이 티켓은 서명값을 확보해 흐름에 넘기는 데까지다
- **서명 실패 상세 처리** — [`-123`](https://ssafy.atlassian.net/browse/S15P21A503-123).
  논스 만료 시 재발급, 서명 도중 계정이 바뀐 경우, 재시도 흐름이 거기 속한다.
  이 티켓은 거부와 일반 오류를 문구로 보여주는 선까지만 한다
- **EIP-712 타입 서명** — 베팅·수령·인출용이고 Slice 2.x 다. 컨트랙트 주소가 필요한 것도 그쪽이다
- **서명값 검증** — 프론트가 판단하지 않는다. 완료 기준이 그것을 금지한다
- **서명값을 `localStorage` 에 저장** — 가입 도중 상태는 서버에 없고, 새로고침하면 1단계로
  돌아가는 것이 지금 구조다

## 7. 열린 질문

없다.

한 가지만 기록해 둔다 — **서명 창에서 사용자가 무엇에 서명하는지 확인할 수 있어야 하므로,
서명 요청 전에 화면에 문구를 보여주는 것이 좋다.** 다만 문구는 논스를 받아야 생기므로
"버튼 → 논스 → 서명" 사이에 확인 단계를 하나 더 넣는 셈이 된다. **이번에는 넣지 않는다** —
MetaMask 창이 문구를 그대로 보여주고, 확인 단계를 더하면 5분 만료 여지가 늘어난다.
