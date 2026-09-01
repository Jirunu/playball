# [S15P21A503-151] 컨트랙트 스텁·ABI 커밋 — 결과 문서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-151](https://ssafy.atlassian.net/browse/S15P21A503-151) — [BE] 컨트랙트 스텁·ABI 커밋 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — [DEV] 개발 관련 기본 세팅 준비 |
| 브랜치 | `feature/S15P21A503-151-contract-stubs-abi` (`develop` `4b3b784` 기준) |
| 계획서 | [`docs/plan/blockchain/S15P21A503-151-contract-stubs-abi.md`](../../plan/blockchain/S15P21A503-151-contract-stubs-abi.md) |

**한 줄 결과** — `PointToken` · `PredictionMarket` 의 **표면(ABI)만** 확정해 커밋했다.
함수 20개 · 도메인 이벤트 8종 · 커스텀 에러 21종을 선언하고, 쓰기 함수 본문은 전부
`NotImplemented` 로 되돌린다. 이벤트 8종은 **Phase 0 합의 가이드 D1 확정분과 topic0 까지
일치**하고, 관리자 함수 셀렉터 3개는 `-153` 의 추정과 일치했다. 양쪽 대조를 CI 가 감시한다.

> ⚠️ **작업 도중 전제가 한 번 바뀌었다.** 계획서를 쓴 뒤 `develop` 에 28개 커밋이 들어오면서
> 합의 가이드 D1 이 반영됐고, 티켓 본문에서 도출했던 이벤트 3종이 그와 어긋난 것을
> 커밋 직전에 발견했다. 경위와 대응은 §5 에 적었다.

---

## §0. 먼저 알아야 할 개념 7개

이 문서에 계속 나오는 말들이다. 블록체인을 처음 보는 사람 기준으로 적는다.

### 0-1. ABI (Application Binary Interface)

컨트랙트의 **함수 목록과 인자 모양을 적은 JSON** 이다. 컨트랙트는 배포되면 기계어(bytecode)만
남아서, 밖에서 보면 "어떤 함수가 있는지" 알 수 없다. ABI 가 그 설명서다.

백엔드가 `createEvent` 를 부르려면 ABI 를 알아야 한다. 그래서 **컨트랙트가 ABI 를 주지 않으면
백엔드가 아무것도 못 한다.** 이 티켓이 존재하는 이유다.

### 0-2. 셀렉터 (selector) — 4바이트

트랜잭션에 "어떤 함수를 부를지" 실어 보내는 값이다.
`keccak256("createEvent(bytes32,uint64,uint8,uint256,uint256)")` 의 **앞 4바이트**다.

핵심 성질: **인자 타입이 하나만 달라져도 값이 완전히 바뀐다.**
`uint64` 를 `uint256` 으로 고치면 셀렉터가 달라지고, 컨트랙트는 "그런 함수 없다" 며 되돌린다.
그래서 셀렉터를 테스트에 리터럴로 박아 두면 시그니처 변경을 확실히 잡을 수 있다.

### 0-3. `topic0` (topicHash)

이벤트(로그)의 셀렉터에 해당하는 값이다. `keccak256("EventCreated(uint256,bytes32,...)")` 전체 32바이트다.

인덱서는 `topic0` 으로 로그를 골라 받는다. 그래서 이벤트 시그니처가 바뀌면 **인덱서는 에러 없이
아무 로그도 받지 못한다.** 조용한 실패라서 가장 위험하다 — 리터럴로 고정하는 값어치가 가장 큰 곳이다.

### 0-4. `indexed`

이벤트 인자에 붙이는 표시다. 붙으면 그 값이 `topics` 로 올라가 **필터링이 가능**해지고,
안 붙으면 `data` 에 묶여 들어간다. 이벤트당 최대 3개까지다.

`topic0` 계산에는 `indexed` 가 들어가지 않는다. 그래서 `indexed` 만 바뀌면 `topic0` 검사로는
안 잡히는데, 값이 topics 로 갈지 data 로 갈지가 달라져 **디코딩이 조용히 어긋난다.**
따로 검사해야 하는 이유다.

### 0-5. `stateMutability`

함수가 상태를 바꾸는지 표시하는 값이다. `nonpayable`(바꿈) · `view`(읽기만) · `pure`(아무것도 안 읽음).

**이것이 ABI 의 일부다.** ethers 는 `view`·`pure` 로 선언된 함수를 **트랜잭션이 아니라
`eth_call`(단순 조회)로 보낸다.** 즉 셀렉터가 맞아도 `stateMutability` 가 틀리면 전송 자체가
일어나지 않는다. 이 사실이 이 티켓의 구현 방식을 하나 바꿨다 (§2-1).

### 0-6. 커스텀 에러 (custom error)

되돌릴 때 사유를 알리는 방법이다. 예전 방식은 `require(cond, "문자열")` 이었고,
지금은 `error NotAdmin();` 을 선언해 `revert NotAdmin();` 한다.

장점은 가스가 싸고 셀렉터로 정확히 구분된다는 것. **함정이 하나 있다** — ethers 는
ABI 를 모르는 커스텀 에러에 `error.reason` 을 채우지 않는다. 백엔드가 사유를 읽으려면
에러 조각까지 선언해야 한다 (§4-2).

### 0-7. 스텁 (stub)

**표면만 있고 속은 빈 것.** 이 티켓의 산출물이 그것이다.

왜 그런 것을 커밋하나 — 백엔드·프론트는 "무엇을 부를 수 있는지" 만 알면 목(mock)을 만들어
자기 일을 진행할 수 있다. 실제 계산이 없어도 된다. 컨트랙트 로직을 다 만들 때까지 다섯 명이
기다리는 것보다, 계약을 먼저 확정하고 병렬로 가는 것이 싸다.

---

## §1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일 지도

```
contracts/
├── contracts/
│   ├── PointToken.sol            ★신규  포인트 토큰 표면 (ERC20 + 표준 밖 4개)
│   ├── PredictionMarket.sol      ★신규  예측 마켓 표면 (함수 7 + 이벤트 8 + 에러 15)
│   ├── DemoEmitter.sol                  (그대로 — §4-4)
│   └── Ping.sol                         (그대로)
├── abi/                          ★신규  ← 백엔드가 대조하는 계약 정의
│   ├── PointToken.json           ★신규
│   └── PredictionMarket.json     ★신규
├── scripts/
│   ├── export-abi.ts             ★신규  컴파일 산출물 → abi/*.json
│   └── deploy-demo.ts                   (그대로)
├── test/
│   ├── PointToken.ts             ★신규  ABI 계약 고정 (21 케이스)
│   ├── PredictionMarket.ts       ★신규  ABI 계약 고정 (42 케이스)
│   ├── DemoEmitter.ts                   (그대로)
│   └── Ping.ts                          (그대로)
├── deployments/31337.json               (그대로 — 주소 파일. §1-3)
├── package.json                  ○수정  export-abi 스크립트 1줄
└── README.md                     ○수정  도메인 컨트랙트 절 + abi/ 설명

be/src/clients/chain/adapters/
├── rpc-admin-tx.adapter.spec.ts   ○수정  관리자 함수 3종을 커밋된 ABI 와 대조 (8케이스)
└── rpc-chain.adapter.spec.ts      ○수정  이벤트 9종을 커밋된 ABI 와 대조 (19케이스)
```

`rpc-chain.adapter.spec.ts` 는 계획서에 없던 변경이다. 그 파일 머리말이
"배포 산출물이 아직 없어서(컨트랙트 미배포) **대조 대상이 없다**" 고 적어 두었는데,
이 티켓이 바로 그 대조 대상을 만들었다. 같은 종류의 구멍이 이벤트 쪽에도 열려 있었고
(§5 가 그 구멍에 실제로 빠진 기록이다), 그래서 함께 막았다.

### 1-2. 세 파일이 서로 어떤 관계인가

이 티켓의 핵심은 파일 하나가 아니라 **끊기지 않는 사슬** 이다.

```
  PredictionMarket.sol            ← 사람이 고치는 유일한 원본
          │
          │  pnpm --filter contracts compile
          ↓
  artifacts/ (gitignore)          ← 컴파일 산출물. 커밋 안 됨
          │
          │  pnpm --filter contracts export-abi
          ↓
  abi/PredictionMarket.json       ← ★커밋★  백엔드가 읽는 계약 정의
          │
          ├──→ contracts/test/PredictionMarket.ts
          │      "abi/*.json 이 컴파일 산출물과 같다"     ← 사슬 위쪽이 끊기면 여기서 걸린다
          │
          └──→ be/.../rpc-admin-tx.adapter.spec.ts
                 "ADMIN_FUNCTIONS 가 커밋된 ABI 와 일치한다"  ← 사슬 아래쪽이 끊기면 여기서 걸린다
                          │
                          ↓
                 ADMIN_FUNCTIONS (rpc-admin-tx.adapter.ts)
                   백엔드가 런타임에 들고 도는 조각
```

**왜 백엔드가 ABI 전체를 런타임에 안 읽나.** 기존 주석이 이유를 적어 뒀다 —
"전체 ABI 를 들고 오면 `contracts/` 산출물에 빌드가 묶인다 — 백엔드 이미지에는 `contracts/` 가 없다".
그래서 백엔드는 필요한 조각만 문자열로 선언하고, **테스트에서만** 컨트랙트 파일을 읽어 대조한다.
`.gitlab-ci.yml` 의 `changes:` 에 `contracts/**` 가 있어 컨트랙트만 바뀌어도 이 검사가 돈다.

### 1-3. `abi/` 와 `deployments/` 를 왜 나눴나

| 경로 | 담는 것 | 노드 필요 | 만드는 명령 |
|---|---|---|---|
| `abi/<Contract>.json` | **계약 정의.** 주소 없음 | 불필요 | `export-abi` |
| `deployments/<chainId>.json` | **배포 결과.** 주소·배포블록·배포txHash | 필요 | `deploy:demo` |

`deployments/*.json` 을 확장하는 방법도 있었다. 기존 선례가 그것이고 `-153` 코멘트도
"배포 산출물과 대조" 라고 썼다. 그런데 그 파일은 **로컬 노드를 띄워야 생긴다.**
이 티켓의 스텁은 모든 함수가 되돌리므로 배포해 봐야 얻는 것이 없고, CI 에서 재현도 안 된다.

그래서 나눴다. `export-abi` 는 `hardhat compile` 산출물만 읽으므로 노드 없이 돌고 CI 에서 그대로 재현된다.
`deploy-demo.ts` 는 건드리지 않았다 — 그쪽은 지금도 자기 ABI 를 함께 기록한다.

부작용을 밝혀 둔다: 백엔드 테스트가 컨트랙트 산출물을 읽는 경로가 **둘**이 됐다.

| 읽는 곳 | 파일 | 무엇을 대조 |
|---|---|---|
| `rpc-chain.adapter.spec.ts` | `abi/PredictionMarket.json` · `abi/PointToken.json` | 도메인 이벤트 9종 |
| `rpc-admin-tx.adapter.spec.ts` | `abi/PredictionMarket.json` | 관리자 함수 3종 |
| (기존) `rpc-chain.adapter.spec.ts` | `deployments/31337.json` | `DemoCommitted` — 워킹 스켈레톤 잔여 |

새로 추가한 둘은 `abi/` 를 읽는다. `deployments/` 를 읽는 것은 `DemoEmitter` 검사 하나뿐이고,
그건 `-178` 이 데모를 정리할 때 함께 사라진다. **지금 옮기는 것은 이 티켓 범위 밖이라 하지 않았다.**

### 1-4. 확정된 표면 한눈에

**`PredictionMarket` — 두 개의 호출 경로**

| 경로 | 함수 | 누가 가스를 내나 | 셀렉터 |
|---|---|---|---|
| 관리자 직접 전송 | `createEvent(bytes32,uint64,uint8,uint256,uint256)` | 관리자 지갑 | `0xb1dadca5` |
| | `settle(uint256,uint8)` | 관리자 지갑 | `0xf0d82e27` |
| | `cancel(uint256)` | 관리자 지갑 | `0x40e58ee5` |
| 릴레이어 대납 | `placeBetBatch((uint256,address,uint8,uint256,uint256,uint64,bytes)[])` | 릴레이어 | `0xc4f5b4f9` |
| | `claimFor(uint256,address,uint256,uint64,bytes)` | 릴레이어 | `0x11f05819` |
| | `withdrawFor(address,uint256,uint256,uint64,bytes)` | 릴레이어 | `0xbf916f91` |
| 조회 | `isNonceUsed(address,uint256)` | — (`view`) | `0xcab7e8eb` |

경로를 나눈 이유: 사용자는 가스를 내지 않는 것이 전제다. 그래서 릴레이어 경로는 서명자를
**인자로 받는다**(`bettor`·`account`) — `msg.sender` 는 릴레이어이기 때문이다.

**도메인 이벤트 8종**

**출처는 Phase 0 합의 가이드 D1** 이고, `be/src/clients/chain/watched-events.ts` 의
`MARKET_EVENT_FRAGMENTS` 와 한 글자도 다르지 않다.

| 이벤트 | `indexed` | 본문 담당 티켓 |
|---|---|---|
| `EventCreated(uint256,bytes32,uint64,uint8,uint256,uint256)` | `eventId` | `-176` |
| `BetPlaced(uint256,address,uint8,uint256,uint256)` | `eventId`·`bettor` | `-184` |
| `BetRejected(address,uint256,uint8)` | `bettor` | `-184` |
| `EventSettled(uint256,uint8,uint256,uint256,uint256)` | `eventId` | `-190` |
| `EventCancelled(uint256)` | `eventId` | `-190` |
| `Claimed(uint256,address,uint256)` | `eventId`·`user` | `-195` |
| `Refunded(uint256,address,uint256)` | `eventId`·`user` | `-195` |
| `Withdrawn(address,uint256,uint256)` | `user` | `-198` |

**`BetRejected` 에 `eventId` 가 없는 것이 눈에 띈다.** 서명 검증 전에 거절되는 항목은
어느 이벤트를 향한 것인지조차 신뢰할 수 없기 때문이다. 백엔드는 `(bettor, nonce)` 로
접수 건을 되짚는다 — `bets` 가 접수 시점에 이미 그 둘을 갖고 있다.

**`EventSettled` 가 `totalPool`·`winnerPool`·`rake` 를 싣는 이유**는 인덱서가 조회를 못 하고
로그만 보기 때문이다(ADR-0002). 여기 없는 값은 재구축 때 복원할 수 없다. `rake` 는 수수료이고,
나눗셈은 `totalPool × 95 / 100` 처럼 마지막에 한 번만 해야 항목별 반올림 오차가 쌓이지 않는다.

`PointToken` 의 `Transfer`·`Approval` 은 8종에 넣지 않았다. `-173` 완료 기준이
"**표준 전송 이벤트만** 사용한다" 이므로 그 둘은 ERC20 표준이고, 8종은 도메인 로그다.
인덱서가 감시하는 것은 `Transfer` 뿐이다 — 고정 operator 설계라 승인 흐름을 쓰지 않으므로
`Approval` 은 볼 이유가 없다.

---

## §2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `stateMutability` 때문에 구현 방식이 바뀌었다 ⚠️ 가장 중요한 판단

처음에는 계획대로 **모든 함수의 본문을 `revert NotImplemented();` 한 줄**로 두려 했다.
그런데 컴파일하면 경고가 쏟아졌다.

```
Warning 2018: Function state mutability can be restricted to pure
```

컴파일러 말이 맞다 — 되돌리기만 하는 함수는 상태를 안 읽으니 `pure` 로 좁힐 수 있다.
**하지만 그 말을 따르면 안 된다.** §0-5 에서 본 대로 `stateMutability` 는 ABI 의 일부이고,
ethers 는 `pure`·`view` 함수를 트랜잭션이 아니라 `eth_call` 로 보낸다.

즉 `transfer` 를 `pure` 로 선언하면:

- 셀렉터는 맞다 (`0xa9059cbb`)
- 그런데 **커밋된 ABI 로 만든 목 어댑터가 전송 대신 조회를 한다**
- 완료 기준("B가 ABI만으로 목 어댑터를 만들 수 있다")이 깨진다

그래서 두 가지를 넣었다.

**① 쓰기 함수 — `_stub()` 이 상태를 한 번 쓰고 되돌린다**

```solidity
function _stub() private {
    // 값이 바뀌지 않는 자기 대입. 새 슬롯을 만들지 않고 "쓰기" 로만 셉니다.
    _nonceBitmap[address(0)][0] = _nonceBitmap[address(0)][0];
    revert NotImplemented();
}
```

자기 대입은 값을 바꾸지 않지만 **문법적으로 상태 쓰기**라서 함수가 `nonpayable` 로 남는다.
새 스토리지 슬롯도 만들지 않는다. 후속 티켓이 본문을 채우면 이 함수는 사라진다.

**② 조회 함수 — 상태를 실제로 읽는다**

`view` 인데 상태를 안 읽으면 같은 경고가 난다. 그래서 최소 상태를 두고 자명한 getter 까지는
실제로 구현했다.

```solidity
mapping(address => uint256) private _balances;
uint256 private _totalSupply;

function balanceOf(address account) external view returns (uint256) {
    return _balances[account];
}
```

상수를 반환하는 `name()`·`symbol()`·`decimals()` 는 읽을 상태가 없어서 `_touch()` 로 한 번 읽는다.

**이것은 계획서에서 벗어난 변경이다.** 계획서 §4-0 은 "본문은 `revert NotImplemented()` 한 줄"
이라고 적었다. ABI 정확성이 완료 기준과 직결되므로 최소 상태 + 자명한 getter 까지 넓혔고,
그 판단 근거를 컨트랙트 주석과 이 문서에 남겼다. 정산 산식·서명 검증 같은 로직은 한 줄도 없다.

**③ 테스트가 이 사실을 지킨다**

```ts
const FUNCTIONS: Record<string, string> = {
  'createEvent(bytes32,uint64,uint8,uint256,uint256)': 'nonpayable',
  ...
  'isNonceUsed(address,uint256)': 'view',
};
```

누가 나중에 컴파일러 권유를 따라 `pure` 로 고치면 여기서 깨진다.

### 2-2. `isNonceUsed` 만 본문을 실제로 구현했다

```solidity
function isNonceUsed(address account, uint256 nonce) external view returns (bool) {
    uint256 word = _nonceBitmap[account][nonce >> 8];
    uint256 bit = 1 << (nonce & 0xff);
    return word & bit != 0;
}
```

`view` 를 유지하려면 상태를 읽어야 하는데, 두 선택지가 있었다.

- `_touch()` 로 아무거나 읽고 `false` 를 반환 → **거짓말하는 스텁.** "논스가 쓰인 적 없다" 고
  항상 답하므로, 이걸 믿고 만든 목이 틀린 가정을 갖게 된다.
- 비트 조회를 실제로 구현 → 세 줄이고 애매함이 없다. `-183` 이 그대로 쓴다.

거짓말하지 않는 쪽을 골랐다. 논스 하나가 워드 하나의 비트 하나를 차지하고, 상위 248비트가
워드 위치·하위 8비트가 비트 위치다. **순서 조건이 없어서** 만료로 버려진 값이 다음 요청을
막지 않는다 (`-183` 완료 기준).

### 2-3. 타입 폭은 추측이 아니라 ERD v4.3 에서 가져왔다

컨트랙트 인자 타입을 정할 근거가 필요했다. 이미 머지된 DB 스키마가 그 근거다.

| DB 컬럼 (`be/prisma/schema.prisma`) | 스키마 타입 | 컨트랙트 | 왜 |
|---|---|---|---|
| `betting_events.chainEventId` | `VarChar(100)` | `uint256 eventId` | 불투명 문자열. uint256 10진수(최대 78자)가 들어간다 |
| `betting_events.metadataHash` | `VarChar(66)` | `bytes32` | 0x + 64hex = 66자 |
| `betting_events.closesAt` | `Timestamptz(3)` | `uint64` | 유닉스 초 |
| `betting_options.optionIndex` | `Int` | `uint8` | 선택지 개수는 작다 |
| `bets.amount` | `BigInt` (int64) | `uint256` | 스키마 주석이 "uint256 정밀도가 아니다" 라고 밝힌다 — **DB 가 좁은 쪽** |
| `bets.nonce` | `VarChar(78)` | `uint256` | **78자 = uint256 10진수 최대 자릿수** |
| `bets.deadline` | `Timestamptz(3)` | `uint64` | `closesAt` 과 같은 폭 |

`nonce` 가 `VarChar(78)` 인 것이 특히 결정적이다. 78 은 우연한 숫자가 아니라
`2^256 - 1` 의 자릿수다 — 스키마가 이미 uint256 논스를 전제하고 있었다.

### 2-4. `BetRequest` 구조체

```solidity
struct BetRequest {
    uint256 eventId;
    address bettor;      // 서명자. msg.sender 는 릴레이어다
    uint8   optionIndex;
    uint256 amount;
    uint256 nonce;       // 순서 없는 비트맵 논스
    uint64  deadline;
    bytes   signature;   // EIP-712. 도메인 상수는 -154
}
```

필드는 `bets` 테이블의 "운송 흡수 5종"(`signature`·`nonce`·`deadline`·`batchId`·`failReason`)
중 **체인에 실려야 하는 것** + 접수값이다. `batchId`·`failReason` 은 DB 전용이라 넣지 않았다.

### 2-5. `RejectReason` — 되돌리지 않고 로그로 알리는 이유

```solidity
enum RejectReason {
    NONE, CLOSED, AMOUNT_OUT_OF_RANGE, DUPLICATE_BET, INSUFFICIENT_BALANCE,
    INVALID_SIGNATURE, NONCE_USED, EXPIRED, EVENT_NOT_OPEN
}
```

배치는 한 건이 실패해도 전체를 되돌리지 않는다 (`-184`). 되돌리면 정상 건까지 죽는다.
그래서 실패 사유를 `revert` 가 아니라 **`BetRejected` 이벤트로** 알려야 한다.

두 가지를 주의해서 정했다.

- **`NONE` 을 0 에 뒀다.** `uint8` 기본값이 0 이므로 "사유 없음" 이 기본이어야 한다.
- **순서를 바꾸면 이미 쌓인 로그의 의미가 변한다.** 뒤에만 추가해야 한다고 주석에 못 박았다.

앞 4종은 `-184` 완료 기준이 명시한 것이고, 뒤 4종은 서명 검증이 배치 안에서 실패할 수 있어
넣었다 (사용자 확인받음). 화면 문구와 최종 원천은 공유 패키지 `-154` 가 갖고 이 enum 을 미러링한다.

이벤트 인자는 `RejectReason` 이 아니라 `uint8` 로 뒀다 — enum 을 그대로 쓰면 나중에 항목을
추가할 때 ABI 문자열이 바뀔 수 있다.

### 2-6. 커스텀 에러 — `-153` 코멘트 2번에 대한 답

티켓 코멘트가 요청했다: "revert 사유를 정해 주세요. 관리자 권한 실패를 지금은 `REVERTED`
하나로 뭉쳐서 detail 에 사유 문자열만 담고 있습니다."

`require(cond, "문자열")` 이 아니라 **커스텀 에러**로 정했다. `PredictionMarket` 15종,
`PointToken` 6종이다. 백엔드가 실제로 분기할 값의 셀렉터는 이렇다.

| 에러 | 셀렉터 | 용도 |
|---|---|---|
| `NotAdmin()` | `0x7bfa4b9f` | ← `-153` 이 요청한 `NOT_ADMIN` 분기 대상 |
| `NotRelayer()` | `0xc64891a5` | 릴레이어 경로 권한 |
| `NonceAlreadyUsed()` | `0x1fb09b80` | 서명 재사용 |
| `SignatureExpired()` | `0x0819bdcd` | `deadline` 초과 |
| `AlreadyClaimed()` | `0x646cf558` | 중복 수령 |

전체 목록은 테스트에서 고정하지 않았다. 후속 티켓이 구현하며 에러를 **추가**하는 것은 정상이고,
그때마다 테스트를 고치게 만들면 테스트가 방해물이 된다. 백엔드가 분기할 값만 못 박았다.

### 2-7. `PointToken` — 관례를 비트는 지점 3개

`-173`·`-166`(ADR)이 근거를 쓸 것이므로, 여기서는 **무엇을 비틀었는지**만 소스 상단에 남겼다.

| # | 비트는 지점 | 왜 |
|---|---|---|
| 1 | `decimals = 0` | 화면·DB·컨트랙트 값이 같은 숫자여야 한다. 1000 포인트는 어디서 봐도 1000 |
| 2 | 고정 operator 가 `approve` 를 대체 | 사용자가 가스를 안 낸다 → 승인 트랜잭션은 대납할 수 없다(본인이 보내야 함) |
| 3 | 민팅 권한을 백엔드가 가짐 | 충전은 오프체인 결제가 먼저 끝나야 성립한다. 컨트랙트는 결제 성공을 알 수 없다 |

`decimals()` 는 스텁에서도 **실제로 0 을 반환**하고 테스트가 그 값을 확인한다.
상수 하나지만 틀리면 FE·BE·DB 가 동시에 어긋나기 때문이다.

`approve`·`allowance` 표면은 남겼다 — 지갑·탐색기가 ERC20 으로 인식하려면 필요하고,
실제 동작 방식은 `-173` 이 정한다.

### 2-8. 백엔드 테스트 — 사슬의 아래쪽을 잇는다

계획서 §7-1 에서 (A) 컨트랙트만 vs (B) 백엔드 대조까지를 놓고 **(B)를 골랐다.**
(A)가 남기는 구멍이 구체적이었기 때문이다.

```
PredictionMarket.sol 의 인자 타입이 바뀐다
  → contracts/test 가 깨진다
  → 고친 사람이 contracts/test 의 리터럴을 갱신한다        ← 정상적인 행동
  → be 의 ADMIN_FUNCTIONS 는 그대로다
  → be 테스트는 "내가 선언한 것의 셀렉터" 만 보므로 통과한다
  → 백엔드가 조용히 틀린 ABI 로 트랜잭션을 보낸다
```

추가한 것은 `describe` 하나(7 케이스)다.

```ts
const committed = new Interface(JSON.parse(readFileSync(abiPath, 'utf8')));
const declared = new Interface(ADMIN_FUNCTIONS);

expect(declaredFragment?.selector).toBe(committedFragment?.selector);
expect(declared.getFunction(name)?.stateMutability).toBe(
  committed.getFunction(name)?.stateMutability,
);
```

리터럴 비교가 아니라 **두 객체 비교**다. 컨트랙트가 바뀌면 `abi/*.json` 이 바뀌고 즉시 깨진다.

경로 구분을 지키는 테스트도 같이 넣었다.

```ts
it('관리자 함수가 릴레이어 경로와 섞이지 않았다', () => {
  for (const name of ['placeBetBatch', 'claimFor', 'withdrawFor']) {
    expect(committed.getFunction(name)).not.toBeNull();   // 컨트랙트에는 있고
    expect(declared.getFunction(name)).toBeNull();        // 관리자 선언에는 없다
  }
});
```

릴레이어 함수가 `ADMIN_FUNCTIONS` 에 섞이면 관리자 지갑이 사용자 대납 트랜잭션을
자기 가스로 보내게 된다.

---

## §3. 검증 결과

### 3-1. 실행 환경 — CI 와 같은 Node 22 에서 검증했다

`pnpm-lock.yaml` · `.nvmrc` · `engines` 가 Node 22 를 요구하고 CI 는 `node:22` 이미지를 쓴다.
**최종 검증은 그 조건에 맞춰 다시 돌렸다.**

```
node = v22.23.2   (fnm)
pnpm = 10.34.5    (corepack, packageManager 필드 고정값)
```

`contracts` 는 `hardhat clean` 후 전체 재컴파일했다 — Node 22 에서 새로 만든 산출물과
커밋 대기 중인 `abi/*.json` 이 같은지 확인하기 위해서다 (§3-2 의 1번 항목이 그 검사다).

### 3-2. 실행한 명령과 결과 (Node 22)

CI 의 `before_script` 순서(`pnpm i` → `pnpm generate` → `pnpm build`)를 로컬에서도 그대로 밟았다.
`packages/shared` 는 `dist/` 를 진입점으로 삼는 생성물 패키지라 **빌드하지 않으면
`@app/shared` 를 import 하는 `be` 의 typecheck 가 깨진다.**

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm install --frozen-lockfile` | 통과. **lockfile 무변경** (새 의존성 없음) |
| 2 | `pnpm generate` (Prisma Client) | 통과 |
| 3 | `pnpm build` (`@app/shared`) | 통과 |
| 4 | `pnpm --filter contracts clean` → `export-abi` | **통과.** 4개 파일 재컴파일, 경고 0 |
| 5 | `pnpm --filter contracts test` | **66 passing** |
| 6 | `pnpm lint` | **통과** (오류·경고 0) |
| 7 | `pnpm typecheck` | **통과** — `be`·`contracts`·`fe`·`packages/shared` 전부 Done |
| 8 | `pnpm --filter be test` (단위) | **84 passing / 6 suites** |
| 9 | `pnpm --filter @app/shared test` | **35 passing / 3 suites** |
| 10 | `pnpm depcruise` | **위반 0** (73 modules, 190 dependencies) |
| 11 | `pnpm --filter be test:e2e` | **12 passed / 8 todo, 실패 0** — §3-4 |

5번의 첫 케이스가 "`abi/*.json` 이 컴파일 산출물과 같다" 이다. `clean` 후 재컴파일한
산출물과 커밋 대기분을 deep-equal 로 비교하며 통과했으므로, **커밋할 ABI 는 CI 가 빌드할
산출물과 같다.** (ABI 모양을 정하는 것은 Node 가 아니라 `hardhat.config.ts` 에 고정된
solc `0.8.28` + optimizer runs 200 이다.)

`be/` 를 만졌으므로 `depcruise` 도 돌렸다 — 테스트 파일만 고쳤고 모듈 경계는 건드리지 않았다.

### 3-3. 가장 중요한 확인 결과 — `-153` 의 추정이 맞았다

`-153` 이 티켓 코멘트에 남긴 추정 셀렉터와 실제 컴파일 결과를 대조했다.

| 함수 | `-153` 추정 | 실제 (컴파일 결과) | |
|---|---|---|---|
| `createEvent(bytes32,uint64,uint8,uint256,uint256)` | `0xb1dadca5` | `0xb1dadca5` | ✅ |
| `settle(uint256,uint8)` | `0xf0d82e27` | `0xf0d82e27` | ✅ |
| `cancel(uint256)` | `0x40e58ee5` | `0x40e58ee5` | ✅ |

**셋 다 일치한다.** 코멘트가 예고했던 "확정 ABI 가 다르면 이쪽을 고치면 됩니다" 가 필요 없어졌다 —
`ADMIN_FUNCTIONS` · `AdminTxPort` · `rpc-admin-tx.adapter.spec.ts` 를 고치지 않았다.
`eventId` 도 `bytes32` 가 아니라 `uint256` 이라서 `AdminTxPort` 의 `bigint` 인자가 그대로 맞다.

추정이 맞은 이유는 우연이 아니다. `-153` 은 `-176`·`-190` 티켓 설명문에서 인자 구성을 읽었고,
이 티켓은 같은 티켓 + ERD v4.3 에서 타입 폭을 읽었다. 같은 출처를 봤다.

### 3-4. e2e — 통과

e2e 스위트 셋(`app.e2e-spec.ts` · `indexer.integration-spec.ts` · `replay.integration-spec.ts`)이
PostgreSQL 을 요구한다. CI 와 같은 순서로 준비하고 돌렸다.

```
pnpm infra:up                                        (db 5442 · db-test 5443)
DATABASE_URL=…@localhost:5443/app_test prisma migrate deploy
pnpm --filter be test:e2e
  → Test Suites: 3 passed, 3 total
  → Tests: 8 todo, 12 passed, 20 total   (실패 0)
```

**`CHAIN_TESTS=off` 는 더 이상 필요 없다.** 로컬 체인을 요구하던
`be/test/rpc-chain.integration-spec.ts` 가 develop 에서 사라졌다(`-226` 인덱서 통합 테스트 복구).
플래그 없이 돌려도 결과가 같다.

`infra/docker-compose.yml` 의 `chain` 서비스는 `profiles: [chain]` 이라 기본 `pnpm infra:up`
으로는 뜨지 않는다. 지금 8545 를 물고 있는 컨테이너는 포트가 호스트로 열려 있지 않지만,
**요구하는 테스트가 없으므로 이번 검증에 영향이 없다.**

> 작업 도중 한 번은 Docker 가 내려가 있어 이 절을 "실행하지 못함" 으로 적었다가,
> 컨테이너를 다시 띄운 뒤 실제로 돌려 통과를 확인하고 고쳤다.

### 3-5. 그 외 확인

- **`abi/` 가 gitignore 되지 않는다** — `git check-ignore` 로 확인. 커밋된다.
- **lockfile 을 바꾸지 않았다** — 새 의존성이 없다. `pnpm install --frozen-lockfile` 후에도
  `pnpm-lock.yaml` 무변경. OpenZeppelin 을 넣지 않은 결정 덕이다.
- **하위 폴더에 lockfile 을 만들지 않았다.**
- **임시 파일·비밀값 없음** — 작업용 스크립트는 저장소 밖(scratchpad)에서 돌렸다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준은 채웠다

> **완료 기준: B가 ABI만으로 목 어댑터를 만들 수 있다.**

`contracts/test/PredictionMarket.ts` 가 그것을 직접 시험한다 — 커밋된 ABI 만으로
관리자 calldata 인코딩, **구조체 배열**(`placeBetBatch`) 인코딩, 이벤트 로그
인코딩·디코딩이 성립하는지 확인하고 통과한다. 구조체 배열이 특히 중요한데,
그게 안 되면 `-186`(배치 릴레이어)이 시작할 수 없다.

체크리스트 항목도 전부 있다 — `createEvent`(metadataHash·optionCount) · `placeBetBatch` ·
`claimFor` · `withdrawFor` · `isNonceUsed` · 이벤트 8종.

### 4-2. 인계 사항 — 커스텀 에러가 백엔드에 미치는 영향 ⚠️

`admin-tx.port.ts` 의 주석은 `NOT_ADMIN` 분기를 이 티켓에 넘겼다.
사유를 **커스텀 에러로 확정**했으므로 근거는 마련됐다. 그런데 함정이 있다.

**ethers 는 ABI 를 모르는 커스텀 에러에 `error.reason` 을 채우지 않는다.**
`mapEthersError` 는 지금 `reason` → `shortMessage` → `message` 순으로 읽는데,
`NotAdmin()` 으로 되돌면 `reason` 이 비어서 `REVERTED` + 밋밋한 detail 로 떨어진다.

`NOT_ADMIN` 으로 좁히려면 백엔드가 **에러 조각도 선언**해야 한다.

```ts
export const ADMIN_FUNCTIONS = [
  'function createEvent(...) returns (uint256)',
  ...
  'error NotAdmin()',    // ← 이것을 추가해야 selector 로 구분된다
] as const;
```

이 변경은 이 티켓에서 하지 않았다. 소비자(`-191` 관리자 API)가 아직 없어서
분기만 늘고 검증할 수가 없다. **`-191` 이 함께 해야 한다.**
그때까지 셀렉터가 살아 있는지는 `rpc-admin-tx.adapter.spec.ts` 의
"NOT_ADMIN 을 쪼갤 근거가 컨트랙트에 있다" 가 지킨다.

### 4-3. 하지 않은 것 (계획대로)

| 항목 | 누가 |
|---|---|
| 모든 쓰기 함수의 본문 로직 | `-173`·`-176`·`-183`·`-184`·`-190`·`-195`·`-198` |
| 배포 (`deployments/*.json` 에 주소 추가) | `-159`·`-160` |
| `WATCHED_EVENTS` 에 도메인 이벤트 8종 추가 | `-178` — 지금 `HANDLERS` 가 비어 있어 아무도 읽지 않는다 |
| `AdminTxFailure` 에 `NOT_ADMIN` 추가 | `-191` (§4-2) |
| EIP-712 도메인 상수·`metadataHash` 직렬화 함수 | `-154` |
| `RejectReason` 화면 문구 | `-154` |
| `packages/test-vectors` 픽스처 | `-154` |
| ADR (decimals 0 · 고정 operator · 민팅 권한 근거) | `-166` |
| `DemoEmitter.sol` · `Ping.sol` 삭제 | §4-4 |

### 4-4. `DemoEmitter` 를 지우지 않았다 — 문서가 서로 다른 말을 한다

`DemoEmitter.sol` 주석은 "실제 슬라이스 컨트랙트 작업이 시작되면 이 파일과
`test/DemoEmitter.ts`, `scripts/deploy-demo.ts` 는 삭제 대상" 이라고 한다.
이 티켓이 그 "실제 슬라이스 컨트랙트" 를 시작했다.

그런데 `docs/ARCHITECTURE.md` 는 "첫 실제 프로젝션 핸들러(`EventCreated`)를 만드는 사람이
되살린다" 고 하고, 인덱서의 `WATCHED_EVENTS` 는 여전히 `DemoCommitted` 만 본다.
**지금 지우면 실체인 위에서 인덱서를 검증할 유일한 수단이 사라진다.**

그래서 보고만 하고 지우지 않았다(CLAUDE.md §2-3). 정리 시점은 `-178` 이고,
그 사실을 `contracts/README.md` 에 적어 뒀다.

### 4-5. 남은 위험

- **`_stub()` 을 지우는 것을 잊을 수 있다.** 후속 티켓이 본문을 채우면서 `_stub()` 호출만
  지우고 함수 자체를 남기면, 죽은 코드가 스토리지 자기 대입과 함께 남는다.
  각 컨트랙트의 `_stub()` 주석에 "본문을 채우면 이 함수는 사라진다" 고 적어 뒀다.
- **실체인 검증을 하지 않았다.** 배포해서 실제로 트랜잭션을 보내 본 적이 없다.
  모든 함수가 되돌리므로 지금 할 수 있는 것도 없다. `-159`·`-160` 의 몫이다.
- **`RejectReason` 의 숫자 코드는 아직 확정이 아니다.** 이름 4종은 `packages/shared` 의
  `REJECT_REASONS` 와 맞췄지만, 공유 패키지 주석이 "그 번호는 `-184` 가 정한다" 고 못 박았다.
  지금 선언 순서는 그 결정의 **입력이지 확정이 아니다.** 이벤트 인자가 `uint8` 이라
  순서가 바뀌어도 ABI 는 그대로다 — 다만 이미 쌓인 로그가 있으면 의미가 변하므로,
  실제 방출이 시작된 뒤에는 **뒤에만 추가**해야 한다
- **서명 검증 실패의 사유 코드가 없다.** 배치 안에서 서명·논스·만료 검증이 실패하는 경우를
  `RejectReason` 에 넣지 않았다(가이드가 4종만 정했다). `-184` 가 그 항목들을 어떻게 알릴지
  — 코드를 늘릴지, 아예 배치에서 제외할지 — 정해야 한다
  (**뒤에서만** 줄여야 한다 — 순서가 바뀌면 쌓인 로그의 의미가 변한다).
- **`abi/` 갱신을 잊는 사고는 막았다.** `.sol` 만 고치고 `export-abi` 를 잊으면
  컨트랙트 테스트의 "ABI 가 컴파일 산출물과 같다" 가 잡는다.

### 4-6. 별건 — 도구 환경에서 Node 24 가 잡히는 문제 (저장소 설정은 정상)

작업 중 `pnpm` 이 계속 `Unsupported engine: wanted {"node":">=22 <23"} (current: v24.18.0)`
경고를 냈다. 원인을 확인했고 **저장소 설정에는 문제가 없다.**

| 확인 | 결과 |
|---|---|
| `.nvmrc` (루트·`contracts/`) | `22` — 정상 |
| `engines.node` | `>=22 <23` — 정상 |
| fnm default | `v22.23.2` — 정상 |
| CI 이미지 | `node:22` — 정상 |

원인은 **셸 초기화**다. fnm 은 셸 프로필에서 PATH 에 심(shim)을 꽂는 방식으로 동작하는데,
자동화 도구가 띄우는 PowerShell 은 `-NoProfile -NonInteractive` 라서 프로필이 실행되지 않는다
(`FNM_MULTISHELL_PATH`·`FNM_DIR` 이 빈 값으로 확인됨). fnm 심이 PATH 에서 빠지면
`node` 가 별도로 설치된 시스템 Node(`C:\Program Files\nodejs\node.exe` = v24.18.0)로 떨어진다.

즉 **사람이 쓰는 터미널과 CI 는 22 이고, 자동화 셸만 24 였다.**
최종 검증은 fnm 의 v22 설치 경로를 PATH 앞에 붙여 22 에서 다시 돌렸다 (§3-1).

저장소를 고칠 것은 없어서 **손대지 않았다.** 개인 환경에서 자동화 셸까지 22 로 고정하려면
사용자 전역 설정(`~/.claude/settings.json`)에서 PATH 를 지정하면 된다 — 저장소 공유 설정
(`.claude/settings.json`)에 넣으면 머신별 경로가 팀원 전원에게 퍼지므로 그쪽은 안 된다.

부수적으로 발견한 두 가지도 적어 둔다. 둘 다 이번 티켓 범위 밖이라 건드리지 않았다.

- `Microsoft.PowerShell_profile.ps1` 에 `fnm env ...` 줄이 **두 번** 들어 있다 (무해하나 중복).
- 루트 `.gitignore` 에 `.claude/settings.local.json` 항목이 없다. `.claude/` 는 이미 추적 중이라
  (skills 4개), 나중에 프로젝트 단위 로컬 설정을 쓰면 실수로 커밋될 여지가 있다.

## §5. 작업 도중 전제가 바뀐 일 — 읽을 값어치가 있는 기록

이 티켓이 막으려던 종류의 사고에 **이 티켓 자신이 빠질 뻔했다.** 경위를 남긴다.

### 5-1. 무슨 일이 있었나

계획서를 쓴 시점의 `develop` 은 `7e66dfd` 였다. 구현·검증을 마치고 커밋하려고 `git fetch` 하니
**28개 커밋이 들어와 있었다.** 그중 셋이 이 티켓과 정면으로 겹쳤다.

| 커밋 | 무엇이 생겼나 |
|---|---|
| `-224` | `be/src/clients/chain/watched-events.ts` — 이벤트 8종 조각을 **"합의 가이드 D1 그대로"** 고정 |
| `-154` | `packages/shared/` (계획서가 예상한 `test-vectors` 가 아니다) — `reject-reasons.ts` · `eip712.ts` |
| `-227` | 가이드 확정분을 공유 패키지·환경변수에 반영 |

**Phase 0 합의 가이드가 컨트랙트 인터페이스의 원천이었다.** 계획서 §2-3 은 그 문서의 존재를
모른 채 슬라이스 티켓 본문에서 이벤트 8종을 **도출**했고, 그 결과 3종이 확정분과 어긋났다.

| 이벤트 | 도출한 것 | 가이드 D1 (확정) | |
|---|---|---|---|
| `BetRejected` | `(uint256,address,uint8,uint256)` | `(address,uint256,uint8)` | topic0 다름 |
| `EventSettled` | `(uint256,uint8)` | `(uint256,uint8,uint256,uint256,uint256)` | topic0 다름 |
| `PayoutClaimed` | 이 이름 | **`Claimed`** | 이름 자체가 다름 |
| `Refunded`·`Withdrawn` | `bettor`·`account` | `user` | 인자 이름만 |
| `EventCreated` | `minAmount`·`maxAmount` | `minBet`·`maxBet` | 인자 이름만 |

`RejectReason` 도 어긋났다 — 공유 패키지는 4종(`EVENT_CLOSED`·`AMOUNT_OUT_OF_RANGE`·
`DUPLICATE_BET`·`INSUFFICIENT_BALANCE`)인데 도출본은 9종에 `CLOSED`(이름 다름) + 서명 계열 4종이었다.

### 5-2. 도구가 안 잡아 준다 — 의미 충돌이라서

파일이 하나도 겹치지 않는다. `git rebase` 는 **조용히 성공했다.**

CI 도 못 잡는다. 대조 관계를 그려 보면 이유가 보인다.

```
합의 가이드 D1
      ├──▶ watched-events.ts ──▶ rpc-chain.adapter.spec.ts (topic0 리터럴)
      │                              ↑ 자기 선언과 자기 리터럴만 비교
      │
      └──▶ (내가 못 봄)  ──▶ PredictionMarket.sol ──▶ contracts/test (topic0 리터럴)
                                                          ↑ 역시 자기끼리만 비교

                        두 갈래가 서로를 확인하지 않는다
```

양쪽 다 초록이고, 머지되면 인덱서가 `BetRejected`·`EventSettled`·`Claimed` 로그를 **에러 없이
영영 못 받는** 상태가 된다. 계획서 §7-1 이 관리자 함수에 대해 지적한 구멍과 **똑같은 구멍**이
이벤트 쪽에도 있었고, 이번엔 그 구멍에 실제로 빠졌다.

### 5-3. 무엇을 고쳤나

1. **이벤트 8종을 D1 으로 전면 교체.** `watched-events.ts` 의 `MARKET_EVENT_FRAGMENTS` 를 원천으로 삼았다
2. **`RejectReason` 을 공유 패키지 4종에 맞춤** — 이름까지 일치(`EVENT_CLOSED`)
3. **숫자 코드는 정하지 않았다.** 공유 패키지 주석이 "그 번호는 `-184` 가 정한다" 고 못 박았다.
   이벤트 인자가 `uint8` 이라 순서가 바뀌어도 ABI 는 그대로다
4. **EIP712Domain 값을 컨트랙트 주석에 기록** — `eip712.ts` 가 "이쪽이 값을 정하고 `-151` 이 맞춘다" 고 했다
5. **`rpc-chain.adapter.spec.ts` 에 대조 테스트 추가** — 이 구멍을 앞으로는 자동으로 잡는다

### 5-4. 배운 것

계획서 §2-3 이 "티켓은 개수만 주고 목록을 주지 않았다. 슬라이스 티켓 본문에서 도출했다" 고
적었다. **도출했다는 사실 자체가 경고였어야 했다.** 여섯 명이 쓰는 인터페이스를 혼자 도출하고
있다면, 이미 누가 정해 놓았는지 먼저 찾아봤어야 했다.

`-227` 결과 문서도 같은 것을 남겨 두었다 — "**가이드 확정분을 전부 훑지 않았다** … D1~D15 전체와
코드베이스를 대조한 것이 아니다. `-162`(설계 문서 우선순위 정리)가 할 일로 남아 있다."
가이드 원문이 저장소 밖에 있어 링크가 서버에서 차단돼 있는 것도 이 사고에 한몫했다.

---
