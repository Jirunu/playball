# S15P21A503-331 · [FE] EIP-712 타입 데이터 서명 함수 구현 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-331](https://ssafy.atlassian.net/browse/S15P21A503-331) |
| 브랜치 | `feature/S15P21A503-331-typed-data-signing` (base `develop` @ `f8d0f32`) |
| 계획서 | [`docs/plan/frontend/S15P21A503-331-typed-data-signing.md`](../../plan/frontend/S15P21A503-331-typed-data-signing.md) |
| 결과 | **`signTypedData` · `recoverTypedDataSigner` 두 함수를 추가했다.** `-333` 의 선행 조건이 풀렸다 |

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| `personal_sign` | 문구 한 줄에 서명. **회원가입**이 지갑 소유를 증명하는 데 쓴다 |
| `eth_signTypedData_v4` | **구조화된 값**에 서명. 지갑 창에 항목별로 표시된다 |
| `EIP712Domain` | 어느 컨트랙트·체인용 서명인지 못박는 타입 정의. **넣어야 하는 자리와 빼야 하는 자리가 따로 있다** |
| 서명자 복구 | 서명만으로 서명한 주소를 되뽑는 계산. 서버·컨트랙트가 소유권을 확인하는 방법 |

베팅은 사용자가 **자기가 승인하는 내용**(이벤트·선택지·금액·논스·만료)을 읽고 서명해야 한다
(Slice 1.4.3 완료 조건). 문구 한 줄인 `personal_sign` 으로는 그것이 안 된다.

## 1. 구조

```
fe/src/features/wallet/
├─ model/types.ts            + TypedDataField · TypedDataDocument
├─ lib/
│  ├─ messageSigning.ts      personal_sign (회원가입) — 건드리지 않았다
│  └─ typedDataSigning.ts    ← 신규. signTypedData · recoverTypedDataSigner
└─ index.ts                  + 두 함수와 두 타입 export
```

호출 관계.

```
-333 제출 흐름
   ├─ betsAdapter.createIntent()      → 서명 문서 (S15P21A503-330)
   ├─ signTypedData(주소, 문서)        → 서명            ← 이 티켓
   ├─ recoverTypedDataSigner(문서, 서명) → 서명자 대조   ← 이 티켓
   └─ betsAdapter.placeBet()          → 접수 (S15P21A503-330)
```

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `requestFromWallet` 을 쓰지 않는다

`ethereum.ts` 에 provider 호출을 감싸는 함수가 이미 있는데도 provider 를 직접 부른다.
그 함수는 4001 을 **`USER_REJECTED`**("지갑 연결을 취소했습니다")로 옮기는데, **이미 연결한
사람에게 나갈 문구가 아니다.** `messageSigning.ts` 가 같은 이유로 직접 부르고 4001 을
`SIGNATURE_REJECTED` 로 옮긴다 — 그 선례를 따랐다.

### 2-2. `params` 순서가 `personal_sign` 과 반대다

```
personal_sign          params: [문구, 주소]
eth_signTypedData_v4   params: [주소, JSON 문자열]
```

뒤바꾸면 지갑이 거절한다. 문서는 `JSON.stringify` 한 값을 **그대로** 싣는다.

### 2-3. `EIP712Domain` — 넣는 자리와 빼는 자리가 반대다

| 자리 | `EIP712Domain` |
|---|---|
| 지갑에 넘기는 문서 (`signTypedData`) | **있어야 한다.** 없으면 지갑이 도메인을 해석하지 못한다 |
| ethers `verifyTypedData` (`recoverTypedDataSigner`) | **빼야 한다.** 주 타입 후보가 둘이 되어 **던진다** |

ethers 는 주 타입을 "참조되지 않는 유일한 타입" 으로 추론한다. 요구 조건이 정반대인 두
자리라, **함수 안에서 처리하고 호출부가 기억하지 않게** 했다. 백엔드 `bet-signature.ts` 가
같은 이유로 타입 상수를 두 벌 들고 있다.

### 2-4. `recoverTypedDataSigner` 를 같이 넣은 이유

서명 창은 **그 시점의 활성 계정**으로 서명한다. MetaMask 계정 전환은 클릭 두 번이라,
연결 확인을 통과한 뒤에도 다른 계정으로 서명될 수 있다. 그 서명은 서버가 어떻게 판단하든
통과하지 못한다(백엔드가 `recoverBetSigner` 로 같은 계산을 해 400 `SIGNATURE_INVALID`).
**접수 전에 잡아야** 사용자가 원인을 아는 문구를 볼 수 있고, 그 코드
(`SIGNATURE_ADDRESS_MISMATCH`)는 이미 정의돼 있었다.

### 2-5. `TypedDataDocument` — wallet 은 베팅을 모른다

`features/bets` 의 `BetSigningDocument` 를 import 하지 않는다. wallet 은 아래층이고,
수령·인출 서명(`@app/shared` 에 타입이 이미 있다)도 같은 함수를 쓸 것이다.

`message` 를 `Record<string, unknown>` 이 아니라 `object` 로 뒀다 — `@app/shared` 의
`BetSignaturePayload` 가 **interface** 라 인덱스 시그니처가 없어 `Record` 에 대입되지 않는다.
ethers 에 넘기는 한 곳에서만 좁히고, 그 자리에 이유를 주석으로 남겼다.

## 3. 검증 결과

| | 명령 / 방법 | 결과 |
|---|---|---|
| 타입 | `pnpm --filter fe typecheck` | 통과 |
| 린트 | `pnpm --filter fe lint` (oxlint) | 통과 |
| 빌드 | `pnpm fe:build` | 통과 (388.59 kB) |

**MetaMask 확장이 이 세션의 브라우저에 없다.** 그래서 dev 서버에서 ① 서명 계산은 ethers 임의
지갑으로, ② provider 호출은 **가짜 `window.ethereum` 을 주입해** 확인했다. 둘 다 실제로 돌렸다.

**① 서명 계산 왕복** — `-330` 목업이 낸 실제 문서를 썼다

```
임의 지갑 서명 → recoverTypedDataSigner → 0xb34a…b27d = 지갑 주소            ✅ 일치
다른 계정으로 서명    → 0x4493…4efc (다른 주소)                              ✅ 계정 전환 사고를 잡는다
문서의 amount 1000 → 1001 로 한 글자 수정 → 0xb0e4…e015 (또 다른 주소)       ✅ 문서를 손대면 서명이 깨진다
```

첫 줄이 통과한 것 자체가 **`EIP712Domain` 제거가 동작한다는 증거**다 — 안 뺐으면 ethers 가
주 타입 추론에서 던진다.

**② provider 호출** — 가짜 provider 로 확인

```
method                      eth_signTypedData_v4
params[0]                   0xAbC0…0001  (주소가 먼저 — personal_sign 과 반대)
params[1]                   JSON.stringify(문서) 와 글자 단위로 동일          ✅ 손대지 않았다
params[1].types             EIP712Domain 포함                                ✅ 지갑용은 남긴다
provider 가 4001            → SIGNATURE_REJECTED "서명을 취소했습니다."
provider 가 -32002          → REQUEST_PENDING
window.ethereum 없음        → NOT_INSTALLED
깨진 서명 문자열            → SIGNATURE_MALFORMED
```

## 4. 아직 안 끝난 것 / 남은 위험

1. 🔴 **실제 MetaMask 창을 확인하지 못했다.** 이 세션 브라우저에 확장이 없다. **지갑 창에
   이벤트·선택지·금액이 항목별로 표시되는지**(Slice 1.4.3 의 완료 조건)는 `-333` 에서
   사람이 직접 눌러 확인해야 한다. 가짜 provider 로는 그 표시를 볼 수 없다.
2. **`SIGNATURE_ADDRESS_MISMATCH` 를 던지는 곳이 아직 없다.** 이 티켓은 서명자를 되뽑는
   함수까지고, 대조해서 그 오류를 내는 것은 `-333` 이다.
3. **`messageSigning.ts` 와 4001 처리가 중복이다.** 지금 합치지 않았다 — 겹치는 것이 그
   한 줄뿐이고, 회원가입이 쓰는 코드를 이 티켓에서 건드릴 이유가 없다. 세 번째 서명
   함수(수령·인출)가 생기면 그때 묶는 것이 자연스럽다.
4. **수령·인출 서명은 붙이지 않았다.** `TypedDataDocument` 가 도메인을 모르는 모양이라
   같은 함수로 될 것으로 보이지만, 티켓이 없어 확인하지 않았다.
