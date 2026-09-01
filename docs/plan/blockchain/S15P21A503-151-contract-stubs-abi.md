# [S15P21A503-151] 컨트랙트 스텁·ABI 커밋 작업 계획

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-151](https://ssafy.atlassian.net/browse/S15P21A503-151) |
| 제목 | [BE] 컨트랙트 스텁·ABI 커밋 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — [DEV] 개발 관련 기본 세팅 준비 |
| 유형 · 우선순위 · 포인트 | 작업 · High · 2 |
| Jira 담당 | 이정태 (라벨 `BE`) |
| 브랜치 | `feature/S15P21A503-151-contract-stubs-abi` (`develop` 기준) |
| 파트 폴더 | `blockchain` (작업 대상이 `contracts/` 이므로 사용자 지정대로 blockchain) |

**티켓 본문 (원문)**

> 확정 시그니처대로 PointToken·PredictionMarket 스텁과 ABI를 커밋한다. 본문 구현은 비어 있어도 된다.
> 체크리스트: `createEvent(metadataHash·optionCount)`, `placeBetBatch`, `claimFor`, `withdrawFor`, `isNonceUsed`, 이벤트 8종.
> **완료 기준: B가 ABI만으로 목 어댑터를 만들 수 있다.**

---

## 1. 왜 이 작업이 필요한가

백엔드·프론트가 **컨트랙트를 기다리느라 줄줄이 막혀 있다.**

지금 `contracts/contracts/` 에는 `DemoEmitter.sol` 과 `Ping.sol` 뿐이다. 둘 다 인덱서 배선을
증명하기 위한 더미이고, 도메인 함수가 하나도 없다. 그래서 백엔드가 체인에 무엇을 보내야 하는지,
인덱서가 무슨 로그를 읽어야 하는지가 **코드로 확정된 적이 없다.**

그 결과 이미 한 번 사고가 났다. `S15P21A503-153`(관리자 전송 클라이언트)은 이 티켓을 기다리면
`-177`·`-191`(관리자 API)까지 밀리는 상황이라 **함수 시그니처를 스스로 추정해서 선언하고 진행**했다.
**그 추정치는 MR !67 로 이미 `develop` 에 머지되어 있다** (`17c3579`, 2026-08-31 15:2x, `-153` 완료).
티켓 코멘트에 근거가 남아 있다.

| 함수 | 셀렉터 | 추정 시그니처 |
|---|---|---|
| `createEvent` | `0xb1dadca5` | `createEvent(bytes32,uint64,uint8,uint256,uint256)` |
| `settle` | `0xf0d82e27` | `settle(uint256,uint8)` |
| `cancel` | `0x40e58ee5` | `cancel(uint256)` |

즉 **지금 `develop` 의 백엔드에는 "컨트랙트가 이렇게 생겼을 것이다" 라는 추측이 코드로 박혀 살아 있다.**
이 티켓이 확정 ABI를 커밋하고 그 추측과 대조해야, 추측이 맞았는지 틀렸는지가 처음으로 판정된다.
`admin-tx.port.ts` 의 `AdminTxFailure` 주석과 `rpc-admin-tx.adapter.ts` 의 주석 세 곳이
**이 티켓 번호를 명시적으로 가리키며 대기**하고 있다.

이 티켓의 산출물은 **구현이 아니라 계약(contract)** 이다. 본문이 비어 있어도 되는 이유가 그것이다.
실제 로직은 슬라이스별 후속 티켓이 채운다 — `-173`(포인트 토큰), `-176`(이벤트 생성),
`-183`(비트맵 논스), `-184`(배치 베팅), `-190`(확정·취소), `-195`(수령·환불), `-198`(인출 소각).

---

## 2. 사전 조사 결과

### 2-1. 저장소에서 확인한 것

| 확인한 것 | 결과 | 계획에 미치는 영향 |
|---|---|---|
| [`contracts/contracts/`](../../../contracts/contracts/) | `DemoEmitter.sol` · `Ping.sol` 뿐 | `PointToken.sol` · `PredictionMarket.sol` 신규 생성 |
| [`contracts/hardhat.config.ts`](../../../contracts/hardhat.config.ts) | solidity `0.8.28`, optimizer runs 200, sources `./contracts` | 새 파일도 `pragma solidity 0.8.28` 고정 |
| [`contracts/scripts/deploy-demo.ts`](../../../contracts/scripts/deploy-demo.ts) | 배포 후 주소·**ABI**·배포블록을 `deployments/<chainId>.json` 에 기록. 주석: "`artifacts/` 는 gitignore 대상이므로, 백엔드가 쓸 ABI 는 이렇게 복사해 커밋해야 한다" | ABI를 커밋하는 **기존 선례가 이 파일**이다 → §4-4 |
| [`contracts/deployments/31337.json`](../../../contracts/deployments/31337.json) | `DemoEmitter` 한 개의 address·abi 커밋됨 | 이 파일이 "배포 산출물" 이다 |
| [`be/src/clients/chain/adapters/rpc-chain.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.ts) | `WATCHED_EVENTS` 를 사람이 읽는 형식으로 **직접 선언**. 주석: "전체 ABI 를 들고 오면 contracts/ 산출물에 빌드가 묶인다 — 백엔드 이미지에는 contracts/ 가 없다" | **백엔드는 런타임에 ABI 파일을 읽지 않는다.** 대조는 테스트 시점에만 한다 |
| [`be/src/clients/chain/chain.port.ts`](../../../be/src/clients/chain/chain.port.ts) | 정규화 규약: `uint*` → 10진수 string, `bytes32` → 0x+64hex, `address` → 0x+40hex | 이벤트 인자 타입 선택이 인덱서 정규화에 그대로 영향 |
| `be/src/clients/chain/admin-tx.port.ts` (**`-153` MR !67 머지됨**, develop `17c3579`) | `ADMIN_FUNCTIONS` 3종 + 셀렉터 리터럴 테스트 + `mapEthersError` + `AdminTxFailure` 4종 | **develop 에 있다.** 이 브랜치를 `origin/develop` 로 rebase 함 → §7-1 |
| `admin-tx.port.ts` 의 `AdminTxFailure` 주석 | "권한 실패(`NOT_ADMIN`)를 따로 두지 않았다 … 커스텀 에러 셀렉터를 알아야 한다(**S15P21A503-151**)" | 이 티켓이 커스텀 에러를 정하면 `NOT_ADMIN` 분기가 열린다 → §4-3 |
| [`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma) (ERD v4.3, `-152` 머지됨) | 아래 별도 표 | 인자 타입 폭의 **1차 근거** |
| [`packages/test-vectors/README.md`](../../../packages/test-vectors/README.md) | README 만 있고 픽스처 없음. "정산 산식이 확정되면 `payout/*.json` 부터" | 이 티켓은 픽스처를 만들지 않는다 (`-154` 소관) |
| [`docs/adr/0002-indexer-single-writer.md`](../../adr/0002-indexer-single-writer.md) | 인덱서가 DB 단일 기록자 | 이벤트가 **프로젝션에 필요한 값을 전부 담아야** 한다 |
| `contracts/package.json` | 의존성에 OpenZeppelin **없음**. `@app/test-vectors` 도 없음 | ERC20 구현 방식이 열린 질문 → §7-3 |
| 루트 `.gitignore` | `contracts/artifacts/` · `contracts/typechain-types/` 무시 | 커밋 대상은 `.sol` 과 손으로 내보낸 ABI JSON 뿐 |

### 2-2. ERD v4.3 에서 읽어낸 타입 근거

컨트랙트 인자 타입을 추측이 아니라 **이미 확정된 DB 스키마**에서 끌어온다.

| DB 컬럼 | 스키마 타입 | 컨트랙트 대응 | 근거 |
|---|---|---|---|
| `betting_events.chainEventId` | `VarChar(100)` | `uint256 eventId` | 문자열 = 불투명 ID. `uint256` 10진수(최대 78자)가 들어간다 |
| `betting_events.metadataHash` | `VarChar(66)` | `bytes32 metadataHash` | 0x + 64hex = 66자 |
| `betting_events.closesAt` | `Timestamptz(3)` | `uint64 closesAt` | 유닉스초. `-153` 추정과 일치 |
| `betting_options.optionIndex` / `optionCount` | `Int` | `uint8` | 선택지 개수는 작다. `-153` 추정과 일치 |
| `bets.amount` · `minBet` · `maxBet` | `BigInt` (int64) | `uint256 amount` | 스키마 주석: "uint256 정밀도가 아니다". **컨트랙트는 uint256, DB가 좁은 쪽** |
| `bets.nonce` · `point_transactions.nonce` | `VarChar(78)` | `uint256 nonce` | **78자 = uint256 10진수 최대 자릿수.** 스키마 주석 "순서 없는 비트맵 논스 — 임의 고유값" |
| `bets.deadline` | `Timestamptz(3)` | `uint64 deadline` | `closesAt` 과 같은 폭으로 맞춘다 |
| `bets.walletAddress` | `VarChar(42)` | `address` | 0x + 40hex |
| `bets` `@@unique([eventId, walletAddress])` | — | 중복 참가 차단 | 스키마 주석: "컨트랙트 체크와 이중 방어" |
| `PointToken` decimals | — | `0` | 스키마 헤더: "decimals 0 이고 화면·DB·컨트랙트 값이 동일" (`-173` 완료 기준) |

### 2-3. 이벤트 8종을 어디서 도출했는가

티켓은 개수만 말하고 목록을 주지 않는다. 슬라이스 티켓 본문에서 도출했다.

| # | 이벤트 | 출처 티켓 | 근거가 된 완료 기준 |
|---|---|---|---|
| 1 | `EventCreated` | `-176` | "생성 로그에 **선택지 개수가 포함**된다" |
| 2 | `BetPlaced` | `-184` | "통과분만 예치한다" |
| 3 | `BetRejected` | `-184` | "한 건이 실패해도 되돌리지 않고 **거절 로그를 남긴 뒤** 다음 항목으로" |
| 4 | `EventSettled` | `-190` | "확정은 마감 이후 이벤트당 한 번만" |
| 5 | `EventCancelled` | `-190` | "취소는 확정 이전에만" |
| 6 | `PayoutClaimed` | `-195` | "정산 이벤트는 **배당 지급 로그**를" |
| 7 | `Refunded` | `-195` | "취소 이벤트는 **원금 환불 로그**를" |
| 8 | `Withdrawn` | `-198` | "포인트를 소각하고 **인출 로그**를 발행" |

`PointToken` 의 `Transfer`·`Approval` 은 이 8종에 넣지 않는다. `-173` 완료 기준이
"**표준 전송 이벤트만** 사용한다" 이므로 표준 ERC20 이벤트이고, 8종은 `PredictionMarket` 의 도메인 로그다.

`ai_contents`·`mileage_grants`·`raffle_*` 는 오프체인이라 이벤트가 없다
(`-197` 마일리지 적립은 인덱서 핸들러 = `BetPlaced` 파생, 온체인 로그 아님).

---

## 3. 현재 상태 — 무엇이 있고 무엇이 없나

```
contracts/
├── contracts/
│   ├── DemoEmitter.sol      있음 — 더미. 인덱서 검증용
│   └── Ping.sol             있음 — 더미
├── scripts/
│   └── deploy-demo.ts       있음 — 배포 + deployments/31337.json 기록
├── test/
│   ├── DemoEmitter.ts       있음
│   └── Ping.ts              있음
└── deployments/
    └── 31337.json           있음 — DemoEmitter ABI만

없는 것
  PointToken.sol             ← 이 티켓
  PredictionMarket.sol       ← 이 티켓
  커밋된 도메인 ABI           ← 이 티켓
  셀렉터·topicHash 고정 테스트  ← 이 티켓
```

백엔드 쪽 현재 상태:

- `develop`: `WATCHED_EVENTS` 에 `DemoCommitted` 하나뿐. 도메인 이벤트 없음.
- 미머지 `-153` 브랜치: `ADMIN_FUNCTIONS` 3종이 **추정치로** 박혀 있음.

---

## 4. 무엇을 할 것인가

### 4-0. 설계 원칙 — 스텁의 경계

**선언은 완전하게, 본문은 비게.** ABI에 나타나는 것(external/public 함수, 이벤트, 커스텀 에러)은
전부 확정해서 쓴다. ABI에 나타나지 않는 것(상태 변수 레이아웃, 내부 계산, 검증 순서)은 쓰지 않는다.

본문은 `revert NotImplemented()` 한 줄이다. 후속 티켓이 그 줄을 지우고 채운다.

> **왜 `interface` 파일을 따로 두지 않는가**
> `interface IPredictionMarket` + 구현체로 쪼개면 ABI 원천이 둘이 되고, 후속 티켓마다 양쪽을
> 맞춰야 한다. ABI는 **컴파일 산출물 하나**에서만 나오게 한다. (CLAUDE.md §2-2 — 한 번 쓰는 추상화 금지)

### 4-1. `contracts/contracts/PointToken.sol` (신규)

`-173` 완료 기준대로 **클로즈드 포인트 토큰** 표면만 선언한다.

```solidity
// 관례를 비트는 지점 (소스 상단 주석으로 남긴다 — -173 완료 기준)
//   1. decimals = 0        : 화면·DB·컨트랙트 값이 동일해야 한다
//   2. 고정 operator       : market 주소가 approve 없이 전송·소각할 수 있다
//   3. 민팅 권한은 backend : 충전은 오프체인 결제가 먼저다
event Transfer(address indexed from, address indexed to, uint256 value);
event Approval(address indexed owner, address indexed spender, uint256 value);

function name() external view returns (string memory);
function symbol() external view returns (string memory);
function decimals() external view returns (uint8);   // 0 고정
function totalSupply() external view returns (uint256);
function balanceOf(address account) external view returns (uint256);
function transfer(address to, uint256 value) external returns (bool);
function allowance(address owner, address spender) external view returns (uint256);
function approve(address spender, uint256 value) external returns (bool);
function transferFrom(address from, address to, uint256 value) external returns (bool);

function market() external view returns (address);   // 고정 operator
function mint(address to, uint256 amount) external;      // onlyMinter(backend)
function burnFrom(address from, uint256 amount) external; // onlyMarket
```

`decimals()` 는 스텁에서도 **`0` 을 실제로 반환**한다. 상수 하나이고, 이 값이 틀리면 FE·BE·DB가
전부 어긋나기 때문에 "비어 있어도 되는 본문" 에서 예외로 둔다.

### 4-2. `contracts/contracts/PredictionMarket.sol` (신규)

**관리자 경로** — `-153` 이 이미 박아 둔 셀렉터 3개를 **그대로 유지**한다.
백엔드 코드를 고치지 않기 위한 선택이고, 추정치가 §2-2 의 ERD 근거와 전부 일치했기 때문에 바꿀 이유가 없다.

```solidity
function createEvent(
    bytes32 metadataHash, uint64 closesAt, uint8 optionCount,
    uint256 minAmount, uint256 maxAmount
) external returns (uint256 eventId);           // 0xb1dadca5
function settle(uint256 eventId, uint8 winningOption) external;  // 0xf0d82e27
function cancel(uint256 eventId) external;                       // 0x40e58ee5
```

**릴레이어 경로** — 서명 기반. 사용자가 가스를 내지 않는다.

```solidity
struct BetRequest {
    uint256 eventId;
    address bettor;
    uint8   optionIndex;
    uint256 amount;
    uint256 nonce;      // 비트맵 논스. 순차 아님
    uint64  deadline;
    bytes   signature;  // EIP-712
}

function placeBetBatch(BetRequest[] calldata requests) external;
function claimFor(uint256 eventId, address bettor, uint256 nonce, uint64 deadline, bytes calldata signature) external;
function withdrawFor(address account, uint256 amount, uint256 nonce, uint64 deadline, bytes calldata signature) external;
```

`BetRequest` 필드는 `bets` 테이블의 "운송 흡수 5종"(`signature`·`nonce`·`deadline` + 접수값)에서 왔다.
`bettor` 를 인자로 받는 이유: 릴레이어가 `msg.sender` 이므로 서명자를 따로 알려야 한다.

**조회**

```solidity
function isNonceUsed(address account, uint256 nonce) external view returns (bool);
```

`-183` 완료 기준 "순서 조건 없이 사용 여부만 판정하고, 사용 여부를 조회할 수 있으며" 그대로다.

**이벤트 8종** (§2-3 도출)

```solidity
event EventCreated(uint256 indexed eventId, bytes32 metadataHash, uint64 closesAt,
                   uint8 optionCount, uint256 minAmount, uint256 maxAmount);
event BetPlaced(uint256 indexed eventId, address indexed bettor,
                uint8 optionIndex, uint256 amount, uint256 nonce);
event BetRejected(uint256 indexed eventId, address indexed bettor,
                  uint8 reason, uint256 nonce);
event EventSettled(uint256 indexed eventId, uint8 winningOption);
event EventCancelled(uint256 indexed eventId);
event PayoutClaimed(uint256 indexed eventId, address indexed bettor, uint256 amount);
event Refunded(uint256 indexed eventId, address indexed bettor, uint256 amount);
event Withdrawn(address indexed account, uint256 amount, uint256 nonce);
```

`indexed` 선택 기준: 인덱서가 **topic 으로 골라 받을 값**만 붙인다 (`DemoEmitter.sol` 주석의 판단 그대로).
`eventId`·`bettor`·`account` 가 대상이고, 금액·논스는 `data` 로 둔다. `indexed` 는 이벤트당 최대 3개다.

**거절 사유 코드** — `-184` 완료 기준의 4종 + 서명 계열 4종.

```solidity
enum RejectReason {
    NONE, CLOSED, AMOUNT_OUT_OF_RANGE, DUPLICATE_BET, INSUFFICIENT_BALANCE,
    INVALID_SIGNATURE, NONCE_USED, EXPIRED, EVENT_NOT_OPEN
}
```

`-184` 가 명시한 것은 `CLOSED`·`AMOUNT_OUT_OF_RANGE`·`DUPLICATE_BET`·`INSUFFICIENT_BALANCE` 4종이다.
나머지 4종은 서명 검증이 배치 안에서 실패할 수 있으므로 필요하지만 **티켓에 근거가 없다** → §7-4 에서 확인받는다.

### 4-3. 커스텀 에러 — 티켓 코멘트가 요구한 항목

`-153` 코멘트 2번: "revert 사유를 정해 주세요. 관리자 권한 실패를 지금은 `REVERTED` 하나로
뭉쳐서 detail 에 사유 문자열만 담고 있습니다."

`require(cond, "문자열")` 대신 **커스텀 에러**로 정한다. 가스가 싸고 selector 로 정확히 구분된다.

```solidity
error NotImplemented();       // 스텁 전용. 후속 티켓이 제거한다
error NotAdmin();             // ← -153 이 요청한 NOT_ADMIN 분기 대상
error NotRelayer();
error NotMarket();            // PointToken.burnFrom
error NotMinter();            // PointToken.mint
error EventNotFound();
error EventNotOpen();
error EventNotClosed();
error AlreadySettled();
error AlreadyCancelled();
error InvalidOption();
error NothingToClaim();
error AlreadyClaimed();
error InvalidSignature();
error NonceAlreadyUsed();
error SignatureExpired();
error InsufficientBalance();
```

> ⚠️ **이 선택은 백엔드에 영향이 있다.** `-153` 의 `mapEthersError` 는 `error.reason` 을 읽는데,
> ethers 는 **ABI를 모르는 커스텀 에러에 `reason` 을 채우지 않는다** (`Error(string)` revert 에만 채운다).
> 즉 `NotAdmin()` 을 selector 로 구분하려면 백엔드가 **에러 조각도 선언**해야 한다
> (`ADMIN_FUNCTIONS` 처럼 `'error NotAdmin()'` 한 줄 추가). 이 사실을 §7-1 처리 후
> 결과 문서와 티켓 코멘트에 남긴다.

### 4-4. ABI 내보내기 — `contracts/scripts/export-abi.ts` (신규)

백엔드가 대조할 ABI 파일이 필요하다. 두 경로가 있다.

| 방식 | 산출물 | 노드 필요 | CI 재현성 |
|---|---|---|---|
| A. `deploy-demo.ts` 확장 | `deployments/31337.json` | **필요** (`chain:node` 를 띄워야 함) | 낮음 |
| B. `export-abi.ts` 신규 | `abi/PointToken.json` · `abi/PredictionMarket.json` | 불필요 (compile 만) | 높음 |

**B를 제안한다.** 이 티켓은 배포가 아니라 계약 확정이고, 스텁은 배포해도 전부 revert 한다.
`deployments/*.json` 은 **주소를 담는 파일**로 남기고(주소는 실제 배포 티켓 `-159`·`-160` 의 몫),
ABI 대조는 노드 없이 `pnpm --filter contracts compile` 만으로 재현되게 한다.

`deploy-demo.ts` 는 건드리지 않는다 (CLAUDE.md §2-3 최소 변경).

### 4-5. `contracts/test/PredictionMarket.ts` · `PointToken.ts` (신규)

**스텁의 테스트는 로직이 아니라 계약을 검증한다.**

1. **셀렉터 고정** — `-153` 이 박은 3개 셀렉터와 문자 그대로 일치하는지. 값을 리터럴로 적어
   컨트랙트가 조용히 바뀌는 것을 잡는다.
2. **함수 목록 고정** — external 함수가 계획한 것뿐인지 (누락·초과 모두 실패).
3. **이벤트 topicHash 고정** — 8종의 `topicHash` 를 리터럴로. 인덱서가 topic 으로 필터하므로
   이벤트 시그니처 변경은 인덱서를 조용히 멀게 한다.
4. **내보낸 ABI == 컴파일 산출물** — `abi/*.json` 이 최신인지. 이걸 안 걸면 `.sol` 만 고치고
   ABI를 안 내보낸 커밋이 통과한다.
5. `decimals() == 0`.

### 4-6. 문서

- `contracts/README.md` — 컨트랙트 목록과 `abi/` 폴더의 의미, "스텁이다" 를 명시.
- `docs/result/blockchain/S15P21A503-151-contract-stubs-abi.md` — 결과 문서.
- Jira 코멘트 — `-153` 코멘트 2개에 대한 답(추정 검증 결과 · revert 사유 확정 + 커스텀 에러 주의사항).

### 4-7. 파일 요약

| 파일 | 상태 | 내용 |
|---|---|---|
| `contracts/contracts/PointToken.sol` | 신규 | ERC20 표면 + mint/burnFrom/market, decimals 0 |
| `contracts/contracts/PredictionMarket.sol` | 신규 | 함수 7종 + 이벤트 8종 + enum + 커스텀 에러 |
| `contracts/scripts/export-abi.ts` | 신규 | 컴파일 산출물 → `contracts/abi/*.json` |
| `contracts/abi/PointToken.json` | 신규(생성물이지만 커밋) | 백엔드 대조용 |
| `contracts/abi/PredictionMarket.json` | 신규(생성물이지만 커밋) | 백엔드 대조용 |
| `contracts/test/PointToken.ts` | 신규 | decimals·표면 고정 |
| `contracts/test/PredictionMarket.ts` | 신규 | 셀렉터·topicHash·ABI 동기 |
| `contracts/package.json` | 수정 | `export-abi` 스크립트 1줄 |
| `contracts/README.md` | 수정 | 컨트랙트·`abi/` 설명, `deployments/` 와의 역할 구분 |
| `be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts` | 수정 | **§7-1 (B)** — 커밋된 ABI 와 `ADMIN_FUNCTIONS` 대조 |
| 루트 `.gitignore` | **확인만** | `contracts/abi/` 가 무시되지 않는지 |

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 컴파일된다 | `pnpm --filter contracts compile` → 0.8.28 경고 없이 성공 |
| 2 | 셀렉터가 `-153` 추정과 같다 | `contracts/test/PredictionMarket.ts` — 리터럴 3개 비교. **틀리면 §7-1 로 되돌아간다** |
| 3 | 이벤트 8종의 topicHash 고정 | 같은 테스트 — 8개 리터럴 비교 |
| 4 | external 표면이 계획과 정확히 일치 | 같은 테스트 — 함수 이름 집합 비교 (초과도 실패) |
| 5 | 내보낸 ABI가 최신 | 같은 테스트 — `abi/*.json` vs `artifacts` 딥 비교 |
| 6 | `decimals() == 0` | `contracts/test/PointToken.ts` |
| 7 | 컨트랙트 테스트 통과 | `pnpm --filter contracts test` |
| 8 | 린트·타입체크 | MR 직전 `pnpm lint`, `pnpm typecheck` **각 1회** |
| 9 | **커밋된 ABI == 백엔드 선언** (§7-1 B) | `be` `rpc-admin-tx.adapter.spec.ts` — `abi/PredictionMarket.json` 을 읽어 `ADMIN_FUNCTIONS` 3종의 셀렉터·sighash 대조 |
| 10 | ABI만으로 목 어댑터가 되는가 (완료 기준) | 같은 테스트에서 `new Interface(abi)` 로 이벤트 8종을 조회 — 인터페이스 구성이 성립하는지 |
| 11 | 백엔드 테스트 | `pnpm test` (§7-1 이 (B)이므로 대상) |

DB·인덱서·FE는 건드리지 않으므로 `pnpm depcruise`·`pnpm fe:build` 는 대상이 아니다.
`pnpm typecheck` 는 `pnpm -r typecheck` 이고 `contracts` 의 `typecheck` 가 `hardhat compile && tsc --noEmit`
이므로, 루트 typecheck 한 번에 컨트랙트 컴파일까지 들어간다.

---

## 6. 하지 않을 것

- **로직 구현.** 본문은 `revert NotImplemented()` 다. 정산 산식·비트맵 비트 연산·EIP-712 해시 계산은
  전부 후속 티켓(`-173`·`-176`·`-183`·`-184`·`-190`·`-195`·`-198`).
- **배포.** `deployments/*.json` 에 주소를 추가하지 않는다. 배포는 `-159`·`-160`.
- **`DemoEmitter.sol` · `Ping.sol` · `deploy-demo.ts` 삭제.** `DemoEmitter.sol` 주석은 "실제 슬라이스
  컨트랙트 작업이 시작되면 삭제 대상" 이라고 하지만, `docs/ARCHITECTURE.md` 는 "첫 실제 프로젝션
  핸들러(`EventCreated`)를 만드는 사람이 되살린다" 고 한다. 인덱서가 아직 이 컨트랙트로 옮겨가지
  않았으므로 **지금 지우면 유일한 실체인 검증 수단이 없어진다.** 보고만 한다 (CLAUDE.md §2-3).
- **OpenZeppelin 등 새 의존성 추가.** §7-3 에서 확인받고, 기본은 추가하지 않는다.
- **`packages/test-vectors` 픽스처 작성.** `-154` 소관.
- **EIP-712 도메인 상수 확정.** `-154` 체크리스트에 있다. 이 티켓은 `bytes signature` 까지만 정한다.
- **`fe/` · `ai/` · `be/prisma/` 변경.** 다른 파트 영역.
- **`WATCHED_EVENTS` 에 도메인 이벤트 8종 추가.** §7-1 (C) 기각. `HANDLERS` 가 비어 있어 아직
  아무도 읽지 않는다 → `-178` 이 넣는다.
- **`AdminTxFailure` 에 `NOT_ADMIN` 추가 · `ADMIN_FUNCTIONS` 에 `error` 조각 추가.**
  소비자(`-191` 관리자 API)가 아직 없어 검증할 수 없다. 커스텀 에러를 **정하는 것**까지가 이 티켓이고,
  백엔드 분기 추가는 Jira 코멘트로 인계한다 (§7-3).
- **`be/` 의 그 외 파일.** 만지는 것은 `rpc-admin-tx.adapter.spec.ts` **하나**다.

---

## 7. 결정 사항과 남은 질문

### 7-0-A. ⚠️ 작업 도중 전제가 바뀌었다 — Phase 0 합의 가이드 D1

계획서를 쓴 시점의 `develop`(`7e66dfd`) 이후 **28개 커밋**이 들어왔고, 그중 셋이 이 티켓과 정면으로 겹친다.

| 커밋 | 무엇 | 이 티켓에 미치는 영향 |
|---|---|---|
| `-224` | `be/src/clients/chain/watched-events.ts` 신설 | **이벤트 8종 조각이 "합의 가이드 D1 그대로" 확정됨** |
| `-154` | `packages/shared/` 완성 (`test-vectors` 아님) | `reject-reasons.ts` 4종 · `eip712.ts` 도메인 확정 |
| `-227` | 가이드 확정분 반영 | 여유 상수 `CLOSE_MARGIN_SECONDS` 등 |

**Phase 0 합의 가이드가 컨트랙트 인터페이스의 원천이다.** 계획서 §2-3에서 티켓 본문으로 도출한
이벤트 8종은 그 가이드와 3종이 어긋났다. 파일이 겹치지 않아 `git rebase` 는 조용히 성공하지만,
머지되면 인덱서가 그 3종 로그를 영영 못 받는다.

| 이벤트 | 계획서(도출) | **가이드 D1(확정)** | |
|---|---|---|---|
| `BetRejected` | `(uint256,address,uint8,uint256)` | `(address,uint256,uint8)` | topic0 다름 |
| `EventSettled` | `(uint256,uint8)` | `(uint256,uint8,uint256,uint256,uint256)` | topic0 다름 |
| `PayoutClaimed` | 이 이름 | **`Claimed`** | 이름 자체가 다름 |
| `Refunded`·`Withdrawn` | `bettor`·`account` | `user` | 인자 이름 |
| `EventCreated` | `minAmount`·`maxAmount` | `minBet`·`maxBet` | 인자 이름 |

**§4-2 의 이벤트 정의를 D1 으로 전면 교체한다.** 도출 근거(§2-3)는 기록으로 남기되,
확정 원천은 `watched-events.ts` 의 `MARKET_EVENT_FRAGMENTS` 다.

추가로 알게 된 것 둘:

- **`EventSettled` 에 `totalPool`·`winnerPool`·`rake`(수수료 5%)가 실린다.** 정산 산식이 확정됐다.
- **EIP712Domain 을 공유 패키지가 이미 정했다** — `name = "PredictionMarket"`, `version = "1"`.
  `eip712.ts` 주석이 "이쪽이 값을 정하고 **-151 이 맞춘다**" 고 명시했다. 값을 컨트랙트 주석에
  기록한다(조회 함수는 노출하지 않는다 — 체크리스트에 없고 부를 쪽이 없다).

### 7-0. 확정된 결정 (사용자 확인 완료)

| # | 질문 | 결정 |
|---|---|---|
| 7-1 | 백엔드 대조 테스트 범위 | **(B) BE 대조까지.** `rpc-admin-tx.adapter.spec.ts` 에 커밋된 ABI 와 `ADMIN_FUNCTIONS` 를 대조하는 테스트를 추가한다 |
| 7-2 | ABI 커밋 위치 | **`contracts/abi/*.json`** — `export-abi.ts` 신규. 노드 없이 compile 만으로 재현. `deployments/*.json` 은 주소 파일로 남긴다 |
| 7-3 | `PointToken` 구현 방식 | **손으로 선언.** OpenZeppelin 추가 안 함. 상속 결정은 `-173`·`-166`(ADR) |
| 7-4 | `RejectReason` 범위 | **8종** — `-184` 명시 4종 + 서명 계열 4종. `-154` 가 나중에 미러링 |

### 7-1. `-153` 이 요구한 "백엔드 대조 테스트" 를 이 티켓에서 하는가? ⚠️ 남은 질문

**전제가 바뀌었다.** 계획서 초안에서는 MR !67 이 머지 대기라고 적었으나, 확인 결과
**이미 머지되어 있다.** `origin/develop` = `7e66dfd` 이고 그 아래 `17c3579` 가 `-153` 머지 커밋이다.
`-153` 티켓도 `완료`(resolutiondate 2026-08-31 15:23), GitLab MR 상태 `MERGED`, CI 2건 성공.
초안 작성 시점의 `git pull` 이 머지 직전 상태를 잡았고, 티켓 코멘트 본문("머지 대기 중입니다")도
머지 전에 쓰인 것이다. **이 브랜치는 `origin/develop` 로 rebase 했다.**

따라서 "파일이 없어서 못 한다" 는 장애는 사라졌다. 남은 것은 순수한 범위 판단이다.

- 대조 대상 `be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts` 가 **지금 develop 에 있다.**
- 티켓 코멘트 1번이 이 티켓에 그 테스트를 **명시적으로 요구**했고, Jira 라벨도 `BE` 다.
- 반면 사용자가 지정한 stack 은 `blockchain` 이고, `be/` 는 다른 파트 영역이다 (CLAUDE.md §3).

**추가로 발견한 선례 — 이것이 판단을 뒤집었다.**

`rpc-chain.adapter.spec.ts` 는 **이미 백엔드 테스트에서 컨트랙트 산출물을 상대경로로 읽는다.**

```ts
const deploymentPath = join(__dirname, '../../../../../contracts/deployments/31337.json');
```

그리고 `.gitlab-ci.yml` 의 `changes:` 에 `contracts/**` 가 있어 **컨트랙트만 바뀌어도 백엔드 테스트 잡이 돈다.**
즉 "백엔드 테스트가 컨트랙트 산출물을 읽는다" 는 이미 채택되어 머지된 패턴이고, 새 판단이 필요 없다.

**(A) 컨트랙트만 하는 경우 남는 구멍**

리터럴 두 벌은 서로를 검증하지 않는다.

```
PredictionMarket.sol 의 createEvent 인자 타입이 바뀐다
  → contracts/test 가 깨진다
  → 고친 사람이 contracts/test 의 리터럴을 새 값으로 갱신한다      ← 정상적인 행동
  → be 의 ADMIN_FUNCTIONS 는 그대로다
  → be 테스트는 "내가 선언한 것의 셀렉터" 만 보므로 그대로 통과한다
  → 백엔드가 조용히 틀린 ABI 로 트랜잭션을 보낸다
```

`-153` 코멘트가 "커밋된 ABI 와 실제로 같은지는 **대조해야 압니다**" 라고 쓴 것이 정확히 이 구멍이다.

**결정: (B).** `rpc-admin-tx.adapter.spec.ts` 에 `contracts/abi/PredictionMarket.json` 을 읽어
`ADMIN_FUNCTIONS` 와 대조하는 테스트를 추가한다. `.sol` → `abi/*.json` → 백엔드 선언이 한 줄로
이어지고, 어디가 끊겨도 CI 가 잡는다. `be/` 파일 하나를 만지는 비용보다 위 구멍이 비싸고,
Jira 라벨이 `BE` 이며 티켓 코멘트가 명시적으로 요구했으므로 권한 문제도 아니다.

**(C) `WATCHED_EVENTS` 8종 확장은 하지 않는다.** `WATCHED_EVENTS` 주석이 "우리가 **읽는** 이벤트
조각뿐" 이라고 못 박았고, 아직 아무도 읽지 않는다 (`HANDLERS` 가 비어 있다). 그 8종은 인덱서
핸들러를 붙이는 `-178` 에서 **실제로 쓰는 사람이** `indexed` 선택까지 같이 보며 넣는 편이 맞다.

### 7-2. `withdrawFor` 의 `amount` 를 서명에 포함하는 게 맞는가? (사실 기록)

`-198`: "서명과 만료, 논스, 잔액을 검증한 뒤 포인트를 소각" — 금액이 서명 대상인지 명시되지 않았다.
`amount` 를 인자로 뺐으므로(§4-2) 서명에 포함되어야 릴레이어가 금액을 바꿔 제출하는 것을 막는다.
**서명 payload 에 `amount` 포함을 전제로 선언한다.** 함수 시그니처 자체는 이 결정과 무관하지만
`-154`(EIP-712 도메인)·`-198` 에 넘길 사실이므로 적어 둔다.

### 7-3. 커스텀 에러가 `-153` 의 `mapEthersError` 에 미치는 영향 (사실 기록)

§4-3 의 경고를 여기서 한 번 더 못 박는다. `admin-tx.port.ts` 주석은 `NOT_ADMIN` 분기를
"컨트랙트가 정할 revert 사유나 커스텀 에러 셀렉터를 알아야 한다" 며 이 티켓에 넘겼다.
이 티켓이 **커스텀 에러**로 정하므로, 백엔드가 `NOT_ADMIN` 을 구분하려면
`ADMIN_FUNCTIONS` 에 `'error NotAdmin()'` 같은 에러 조각을 추가해야 한다
(ethers 는 ABI를 모르는 커스텀 에러에 `reason` 을 채우지 않는다).
**그 변경은 §7-1 이 (A)로 결정되면 이 티켓 범위 밖**이고, Jira 코멘트로 인계한다.

---

## 8. 진행 순서

1. `PointToken.sol` · `PredictionMarket.sol` 작성 → `compile` 통과 확인
2. `export-abi.ts` 작성 → `abi/*.json` 생성
3. 테스트 작성 → 셀렉터가 `-153` 추정과 같은지 **여기서 판정** (틀리면 멈추고 보고)
4. `contracts/README.md` 갱신
5. `pnpm --filter contracts test` → `pnpm lint` · `pnpm typecheck` 각 1회
6. 결과 문서 작성
7. **커밋 계획 제시 → 허락 → 커밋**
8. Jira 코멘트로 `-153` 요구 2건에 답변

---

> ⛔ **§7 의 질문에 답을 받기 전에는 코드를 작성하지 않는다.**
> 특히 §7-1 은 이 티켓이 `contracts/` 만 건드리는지 `be/` 까지 건드리는지를 가른다.
