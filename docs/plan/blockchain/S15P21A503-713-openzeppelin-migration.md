# S15P21A503-713 — 기존 컨트랙트를 OpenZeppelin 기반으로 이관 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-713](https://ssafy.atlassian.net/browse/S15P21A503-713) |
| 제목 | [블록체인] 기존 컨트랙트를 OpenZeppelin 기반으로 이관 |
| 상위 에픽 | [S15P21A503-556](https://ssafy.atlassian.net/browse/S15P21A503-556) — [DEV-블록체인] 컨트랙트 전수 감사 결함 수정 |
| 브랜치 | `chore/S15P21A503-713-openzeppelin-migration` (`develop` 기준) |
| 담당 | 이정태 (블록체인) |
| 유형 | 작업 · Medium · 5 point (상한 추정) |

**완료 기준** (티켓 원문)

1. `PointToken` 이 OZ ERC20 을 상속하고, ADR-0005 가 정한 표준 예외 3가지(decimals 0 · market 전용 잔액 이동 · approve 거부)가 그대로 유지된다
2. `PredictionMarket` 의 EIP-712·ECDSA 가 OZ 로 대체되고 서명 검증 동작이 기존과 같다 (`s` 가변성 거부 포함)
3. 생성자 시그니처는 그대로다 — `PointToken(minter)` · `PredictionMarket(token, admin, relayer)`
4. 기존 테스트가 전부 통과한다. 표면이 달라진 항목(커스텀 에러 셀렉터 등)은 계약층 테스트를 갱신한다
5. `packages/test-vectors` 의 EIP-712 거울 픽스처가 여전히 컨트랙트와 일치한다
6. OZ 버전을 정확히 고정한다

**범위 밖**: 배포. 소스만 고치고 Amoy 에 올리지 않는다 — S15P21A503-704 가 세 컨트랙트를 한 번에 올린다.

---

## 1. 왜 이 작업이 필요한가

`PlayerCard`(S15P21A503-700~703)가 OpenZeppelin 5.6.1 을 들여오면서 **저장소 안에 두 가지 구현 스타일이 남았다.**

| 컨트랙트 | ERC 표준 | EIP-712 / ECDSA |
|---|---|---|
| `PlayerCard` | OZ `ERC721` | OZ `EIP712` · `ECDSA` |
| `PointToken` | 손으로 쓴 ERC20 | — |
| `PredictionMarket` | — | 손으로 쓴 `_domainSeparator` · `ecrecover` |

이 상태 자체가 버그는 아니다. ADR-0015 §근거 2 가 명시했듯 **기존 코드가 허술해서 바꾸는 것이 아니다** — 손으로 쓴 `_recoverSigner` 는 65바이트 길이, `s` 가변성, `\x19\x01` 접두사를 전부 지키고 있고 `address(0)` 반환 규약도 일관된다.

문제는 **유지보수 비용이 둘로 갈라진다**는 것이다.

- 서명 검증 코드가 두 벌이라 한쪽만 고치면 다른 쪽이 조용히 뒤처진다. `PredictionMarket` 안에서 `Bet`/`Claim` 복원 로직을 하나로 합친 것(`-195`)과 같은 이유가 컨트랙트 사이에도 적용된다.
- 신규 팀원이 "이 저장소는 표준을 직접 쓰는가, 라이브러리를 쓰는가"를 파일마다 확인해야 한다.
- OZ 를 올릴 때(`5.6.1` → 상위) 검토 대상이 `PlayerCard` 하나인지 셋인지가 불명확해진다.

ADR-0015 §결과가 이 부채를 명시적으로 이 티켓에 넘겼고, `contracts/README.md:130` 도 "그때까지 두 스타일이 공존합니다"라고 적어 두었다. **지금이 그 "그때"다.**

### 왜 지금인가 — 순서가 정해져 있다

```
-700 · -701 · -702 · -703   PlayerCard 로 OZ 를 먼저 검증        ← 완료 (develop 머지됨)
-713 (이 티켓)               잔액을 들고 있는 두 컨트랙트 이관     ← 여기
-704                        세 컨트랙트 Amoy dev·prod 재배포      ← 다음
```

`PlayerCard` 는 **잔액을 들고 있지 않다.** 먼저 그쪽으로 OZ 를 검증한 뒤에 포인트 잔액과 베팅 예치금을 들고 있는 두 컨트랙트를 건드리는 순서다. 그리고 이 이관이 끝난 직후에 `-704` 가 붙어야 **재배포가 한 번으로 끝난다** — 지금 배포하고 나중에 이관하면 Amoy 에 두 번 올리게 되고, `PointToken` 은 `setMarket` 이 1회성이라 재배포마다 주소 배선을 다시 해야 한다.

---

## 2. 현재 상태

### 2-1. 지금 있는 것

```
contracts/
├── package.json                    "@openzeppelin/contracts": "5.6.1"  ← 캐럿 없음, 이미 고정
├── contracts/
│   ├── IERC5192.sol
│   ├── PlayerCard.sol       473줄   OZ ERC721 + EIP712 + ECDSA  ← 이미 OZ
│   ├── PointToken.sol       ~290줄  손으로 쓴 ERC20             ← 대상
│   └── PredictionMarket.sol 1407줄  손으로 쓴 EIP-712 · ecrecover ← 대상 (§5 영역만)
├── abi/
│   ├── PlayerCard.json
│   ├── PointToken.json             ← 재생성 필요
│   └── PredictionMarket.json       ← 재생성 필요
└── test/
    ├── PointToken.ts        401줄   계약층(ABI) + 동작층
    ├── PredictionMarket.ts 4271줄   계약층(ABI) + 동작층
    └── PlayerCard.ts       1180줄
```

완료 기준 6(OZ 버전 고정)은 **이미 충족돼 있다.** `563ce94d chore: [S15P21A503-700] contracts 에 OpenZeppelin 5.6.1 추가` 가 캐럿 없이 `"5.6.1"` 로 박았다. 이 티켓은 그 버전을 그대로 따른다.

### 2-2. `PointToken` 이 지금 하는 일

상태 변수 6개(`_balances` · `_totalSupply` · `_allowances` · `_name` · `_symbol` · `_market` · `_minter`)와 함수 14개를 전부 직접 들고 있다. OZ `ERC20` 과 겹치는 부분:

| 손으로 쓴 것 | OZ `ERC20` 대응 |
|---|---|
| `_balances` · `_totalSupply` · `_allowances` · `_name` · `_symbol` | 전부 있음 |
| `name()` `symbol()` `totalSupply()` `balanceOf()` `allowance()` | 전부 있음 (`public view virtual`) |
| `decimals()` → 0 | `decimals()` → 18, `virtual` 이라 오버라이드 가능 |
| `_transfer(from,to,value)` | `_transfer` 있음 (단 `internal`, non-virtual — `_update` 가 virtual) |
| `mint` 본문 | `_mint(to, value)` |
| `burnFrom` 본문 | `_burn(from, value)` |
| `error InsufficientBalance()` | `ERC20InsufficientBalance(address,uint256,uint256)` |
| `error ZeroAddress()` (전송/발행 경로) | `ERC20InvalidReceiver(address)` · `ERC20InvalidSender(address)` |

**겹치지 않는 것**(= 우리가 계속 들고 있어야 할 것):

- `_market` · `_minter` 상태와 `market()` · `minter()` · `setMarket()`
- `NotMinter` · `NotMarket` · `MarketAlreadySet` · `TransfersDisabled` 에러
- `mint` · `burnFrom` 의 **권한 검사**
- `transfer` · `transferFrom` 의 market 전용 제한, `transferFrom` 의 **allowance 무시**, `approve` 거부

### 2-3. `PredictionMarket` 이 지금 하는 일 (§5 영역만)

1407줄 중 이관 대상은 **§5 "내부 — EIP-712 서명 검증"(1295~1440줄) 과 그 호출부 3곳**이다.

| 지금 | OZ 대응 |
|---|---|
| `_DOMAIN_TYPEHASH` · `_NAME_HASH` · `_VERSION_HASH` 상수 | `EIP712(name, version)` 생성자가 흡수 |
| `_domainSeparator()` — 매번 재계산 | `_domainSeparatorV4()` — immutable 캐시 + `chainid`·`address(this)` 대조 후 재계산 |
| `_HALF_CURVE_ORDER` 상수 | `ECDSA` 내부 |
| `_recoverSigner(sep, structHash, sig)` — 길이·`s`·`\x19\x01`·`ecrecover` | `_hashTypedDataV4(structHash)` + `ECDSA.tryRecoverCalldata(hash, sig)` |
| 호출부 3곳 — `placeBetBatch` · `claimFor` · `withdrawFor` | 동일, 인자만 축소 |

**중요한 확인 두 가지** (설치된 5.6.1 코드를 직접 읽어 확인했다):

- OZ `EIP712._domainSeparatorV4()` 는 `address(this) == _cachedThis && block.chainid == _cachedChainId` 일 때만 캐시를 쓰고, 아니면 다시 만든다. **지금 코드가 캐시를 거부한 이유(포크 시 옛 `chainId` 서명이 통함)가 OZ 쪽에서는 이미 막혀 있다.** 오히려 정상 경로에서 keccak 한 번이 사라져 더 싸다.
- OZ `ECDSA.tryRecoverCalldata(bytes32, bytes calldata)` 는 **되돌리지 않고** 실패 시 `address(0)` 을 돌려준다. `placeBetBatch` 가 한 건 때문에 배치 전체를 되돌리면 안 되는 제약이 그대로 지켜진다. 길이 ≠ 65 와 `s > halfOrder` 도 같은 규칙으로 거부한다.
- `ECDSA` 에는 `recover`(되돌림) 계열도 있지만 **쓰지 않는다.** `claimFor`/`withdrawFor` 는 되돌려도 되지만, 그러면 revert 사유가 `ECDSAInvalidSignature` 로 바뀌어 지금의 `InvalidSignature()` 와 달라진다. `tryRecoverCalldata` 로 통일하면 세 호출부의 판정 규약("복원 실패 = `address(0)`")이 하나로 유지된다.

---

## 3. 무엇을 할 것인가

### 3-1. `contracts/contracts/PointToken.sol` — OZ `ERC20` 상속

```solidity
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract PointToken is ERC20 {
    constructor(address minter_) ERC20('Point', 'PNT') {
        if (minter_ == address(0)) revert ZeroAddress();
        _minter = minter_;
    }
    ...
}
```

| 함수 | 처리 |
|---|---|
| `name` `symbol` `totalSupply` `balanceOf` `allowance` | **삭제** — OZ 것을 그대로 쓴다 |
| `decimals()` | `override` 로 남기고 `0` 반환. `virtual` 은 OZ 가 이미 붙여 놓았다 |
| `transfer(to,value)` | `override` — `if (_msgSender() != _market) revert NotMarket();` 뒤 `super.transfer(to, value)` |
| `approve(spender,value)` | `override` — `revert TransfersDisabled()` |
| `transferFrom(from,to,value)` | `override` — market 검사 뒤 **`_transfer(from,to,value)` 직접 호출**. `super` 를 쓰면 `_spendAllowance` 가 돌아 allowance 0 에 걸린다 |
| `mint(to,amount)` | 권한 검사 + `_mint(to, amount)` |
| `burnFrom(from,amount)` | 권한 검사 + `_burn(from, amount)` |
| `market()` `minter()` `setMarket()` | 그대로 |
| `_transfer` (private) · `_balances` · `_allowances` · `_name` · `_symbol` · `_totalSupply` | **삭제** |
| `event Transfer` · `event Approval` 선언 | **삭제** — OZ `IERC20` 이 같은 시그니처로 선언한다 |

**에러 3개를 삭제한다.**

- `InsufficientBalance()` → OZ `ERC20InsufficientBalance(sender, balance, needed)`
- `ZeroAddress()` 의 **전송·발행 경로** → OZ `ERC20InvalidReceiver(address)`
  (⚠️ `ZeroAddress()` 자체는 **남는다** — `constructor(minter_)` 와 `setMarket(market_)` 이 계속 쓴다)

남는 에러: `NotMinter` · `NotMarket` · `MarketAlreadySet` · `TransfersDisabled` · `ZeroAddress`

> 이 교체는 완료 기준 4 의 "표면이 달라진 항목(커스텀 에러 셀렉터 등)은 계약층 테스트를 갱신한다" 가 미리 허용한 변경이다. 저장소 전체를 훑어 **이 에러 이름을 런타임에 디코딩하는 코드가 없다**는 것을 확인했다 (BE 는 `watched-events.ts` 로 **이벤트만** 선언하고, 에러 조각은 어디에도 선언돼 있지 않다. 주석에만 두 군데 언급된다).

**ADR-0005 의 표준 예외 3가지는 전부 유지된다** — `decimals()` 오버라이드, `transfer`/`transferFrom`/`burnFrom` 의 `NotMarket` 검사, `approve` 의 `TransfersDisabled`.

### 3-2. `contracts/contracts/PredictionMarket.sol` — OZ `EIP712` · `ECDSA`

```solidity
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

contract PredictionMarket is EIP712 {
    constructor(address token_, address admin_, address relayer_) EIP712('PredictionMarket', '1') { ... }
```

| 항목 | 처리 |
|---|---|
| `_DOMAIN_TYPEHASH` · `_NAME_HASH` · `_VERSION_HASH` · `_HALF_CURVE_ORDER` | **삭제** |
| `_domainSeparator()` | **삭제** |
| `_recoverSigner(sep, structHash, sig)` | `_recoverSigner(structHash, sig)` 로 축소 — 본문은 `ECDSA.tryRecoverCalldata(_hashTypedDataV4(structHash), sig)` 의 첫 반환값 |
| `_recoverBetSigner(sep, request)` | `_recoverBetSigner(request)` 로 축소 |
| `_BET_TYPEHASH` · `_CLAIM_TYPEHASH` · `_WITHDRAW_TYPEHASH` | **그대로 둔다** — 우리 도메인 구조체이고 `packages/shared` 와 글자 단위로 맞물려 있다 |
| `placeBetBatch` 의 `bytes32 domainSeparator = _domainSeparator();` | 삭제 (OZ 가 immutable 캐시) |
| `claimFor` · `withdrawFor` 의 `_domainSeparator()` 인자 | 삭제 |

호출부의 **판정 규약(`bettor == address(0) ||` 를 함께 보는 것)은 손대지 않는다.**

### 3-3. ABI 재생성 — `contracts/abi/PointToken.json` · `PredictionMarket.json`

`pnpm --filter contracts export-abi`. 두 테스트가 이것을 강제한다.

- `PointToken.ts` — `abi/PointToken.json 이 컴파일 산출물과 같다`
- `PredictionMarket.ts` — 같은 검사 (295줄)

### 3-4. 테스트 갱신 — 계약층만

**`contracts/test/PointToken.ts`**

| 검사 | 지금 | 이관 후 |
|---|---|---|
| `external 함수는 계획한 14개뿐이다` | 14개 | **변화 없음** — OZ `ERC20` 의 external 함수가 정확히 표준 9개다 |
| `이벤트는 ERC20 표준 두 종뿐이다` | `Transfer` · `Approval` | **변화 없음** |
| stateMutability 표 | `view`/`nonpayable` | **변화 없음** |
| `revertedWithCustomError(token, 'InsufficientBalance')` 2곳 (334·398줄) | | → `'ERC20InsufficientBalance'` |
| `revertedWithCustomError(token, 'ZeroAddress')` 중 `mint`(228줄) · `transfer→0`(346줄) | | → `'ERC20InvalidReceiver'` |
| `ZeroAddress` 중 constructor(164줄) · `setMarket`(180줄) | | **변화 없음** |
| 나머지 `NotMinter` · `NotMarket` · `MarketAlreadySet` · `TransfersDisabled` 10곳 | | **변화 없음** |

**`contracts/test/PredictionMarket.ts`**

| 검사 | 지금 | 이관 후 |
|---|---|---|
| `external 함수는 계획한 13개뿐이다` | 13개 | **14개** — OZ `EIP712` 가 `eip712Domain()` (ERC-5267)을 더한다 |
| `도메인 이벤트는 9종뿐이다` | 9종 | **9종 유지 + 예외 처리** — OZ `IERC5267` 이 `EIP712DomainChanged` 를 선언한다 |
| 서명 관련 동작층 테스트 (`s` 가변성 · 65바이트 · `v` · 만료 · 논스) | | **변화 없음이어야 한다** — 이게 완료 기준 2 의 실질 검증이다 |

> `EIP712DomainChanged` 는 OZ 가 **선언만 하고 한 번도 emit 하지 않는다**(도메인이 immutable 이라 바뀔 일이 없다). 인덱서가 받을 로그가 늘어나지 않으므로 BE 는 영향이 없다. 다만 ABI 에는 나타나므로 `도메인 이벤트는 9종뿐이다` 의 비교 대상에서 제외해야 한다 — 테스트 이름이 이미 "**도메인** 이벤트"라 의도와도 맞는다.

### 3-5. 문서 갱신 — 낡아진 문장만

| 파일 | 지금 | 고칠 것 |
|---|---|---|
| `contracts/README.md:130` | "이관은 `-713` 입니다. 그때까지 두 스타일이 공존합니다." | 이관 완료로 갱신 |
| `docs/adr/0015-player-card-contract.md:369-371` | "저장소에 두 스타일이 공존한다 … `-713` 이 그것을 해소하지만" | 해소됨으로 갱신 |
| `PlayerCard.sol` 상단 주석 | "기존 두 컨트랙트의 OZ 이관은 별도 티켓(S15P21A503-713)입니다. 그때까지 **저장소에 두 스타일이 공존합니다.**" | 삭제 또는 완료 표기 |
| `PredictionMarket.sol:1295-1300` | "라이브러리를 쓰지 않고 직접 씁니다. OpenZeppelin 을 들이면 …" | 이관 근거로 교체 |
| `PredictionMarket.sol:836` | "`PointToken._transfer` 는 잔액이 모자라면 `InsufficientBalance()` 로 되돌립니다" | `ERC20InsufficientBalance` 로 |

**ADR-0005 는 고치지 않는다.** 그 문서가 정한 결정 3가지가 전부 그대로 유지되므로 거짓이 되는 문장이 없다. (ADR-0015 §근거 2 가 이미 "허술해서 바꾸는 것이 아니다"라고 이 이관의 근거를 기록해 두었다.)

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `PointToken` 이관 | `pnpm --filter contracts test -- --grep PointToken` — 계약층 표면 검사(함수 14개 · 이벤트 2종 · stateMutability)가 **수정 없이** 통과해야 한다. 통과하지 못하면 OZ 가 표면을 바꾼 것이므로 멈추고 보고한다 |
| 2 | 에러 셀렉터 | 위 테스트의 `revertedWithCustomError` 4곳만 갱신하고 나머지가 그대로 초록인지 |
| 3 | `PredictionMarket` 이관 | `pnpm --filter contracts test -- --grep PredictionMarket` — **서명 동작층 테스트를 한 줄도 고치지 않고** 통과해야 한다. 이게 완료 기준 2("서명 검증 동작이 기존과 같다")의 실질 검증이다 |
| 4 | `s` 가변성 | 기존 `s` 뒤집기 테스트가 그대로 통과 (OZ `tryRecover` 가 `InvalidSignatureS` 로 `address(0)` 반환) |
| 5 | 거울 픽스처 (완료 기준 5) | `packages/test-vectors/eip712/signing.json` 을 읽는 `PredictionMarket.ts:227` 대조 테스트가 통과 — 타입해시 3개를 건드리지 않았으므로 통과해야 정상 |
| 6 | 생성자 시그니처 (완료 기준 3) | `contracts/test/deployments.ts` 와 `scripts/lib/deploy-common.ts` 를 **고치지 않고** `pnpm chain:node` + `pnpm chain:deploy:local` 이 성공 |
| 7 | ABI 재생성 | `pnpm --filter contracts export-abi` 후 `abi/*.json 이 컴파일 산출물과 같다` 통과 |
| 8 | BE 대조 | `pnpm --filter be test -- rpc-chain.adapter.spec` — 감시 이벤트 topic0 이 새 ABI 와 여전히 일치 |
| 9 | 전체 | `pnpm --filter contracts test` 전부 초록 |
| 10 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

**가스 회귀는 측정하지 않는다.** 이관의 목적이 성능이 아니고, 기준선이 커밋돼 있지 않다.

---

## 5. 하지 않을 것

- **배포하지 않는다.** Amoy 는 `-704` 가 세 컨트랙트를 한 번에 올린다. `deployments/80002.json` 도 건드리지 않는다
- **`PlayerCard.sol` 의 코드를 고치지 않는다.** 상단 주석의 낡은 문장 한 곳만 고친다
- **`_BET_TYPEHASH` · `_CLAIM_TYPEHASH` · `_WITHDRAW_TYPEHASH` 를 건드리지 않는다.** 한 글자만 달라도 `packages/shared` 의 서명이 전부 거부된다
- **`packages/shared` · `packages/test-vectors` 를 건드리지 않는다.** 이 티켓은 그것들이 **여전히 맞는지 확인만** 한다 (완료 기준 5)
- ~~**`be/` · `fe/` 를 건드리지 않는다.**~~ → **구현 중 수정** (2026-09-18)

  `be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` 에 **한 줄 추가했다.** 그 파일의
  `컨트랙트의 이벤트를 빠짐없이 감시한다` 테스트가 커밋된 ABI 의 모든 이벤트가 감시 목록이나
  `UNWATCHED_BY_DESIGN` 둘 중 하나에 있어야 통과하는데, `EIP712DomainChanged` 가 어디에도
  없어 실패했다. 계획 §3-4 가 이 테스트의 존재를 놓쳤다.

  `UNWATCHED_BY_DESIGN` 은 **"빠뜨린 것과 안 보기로 한 것을 구분하려고"** 만들어진 장치이고,
  이것이 정확히 그 용도다. 끄거나 우회하지 않고 이유를 적어 등록했다. 짝이 되는 테스트
  (`감시 제외 목록에 사라진 이벤트가 남아 있지 않다`)가 이 항목이 낡으면 잡는다.

  **두 번째 수정 (2026-09-18, 담당자가 BE 수정을 허용한 뒤).**
  `be/test/fixtures/chain-e2e-ready.ts` 의 `REQUIRED_ENV` 가 토큰 주소 변수명을
  `CHAIN_E2E_TOKEN_ADDRESS` 로 적고 있는데, 실제 스펙 5개와 `docs/SETUP.md` 는
  `CHAIN_E2E_POINT_TOKEN_ADDRESS` 를 읽는다. 이 불일치 때문에 실어댑터 검증 29건이
  전부 깨졌다. 다수 쪽으로 맞추고 `docs/SETUP.md` 에 빠져 있던
  `CHAIN_E2E_RELAYER_PRIVATE_KEY` 를 채웠다. 결과 문서 §6-5-1.

  **BE 런타임 코드는 건드리지 않았다** — `watched-events.ts` 와 어댑터는 그대로다.
  바뀐 것은 테스트 픽스처와 테스트 목록뿐이다. `fe/` 도 그대로다.
- **`contracts/abi/*.json` 재생성 외에 BE 가 읽는 것은 바꾸지 않는다**
- **`ERC20Permit` · `Ownable` · `AccessControl` 같은 OZ 확장을 들이지 않는다.** 필요한 것은 `ERC20` · `EIP712` · `ECDSA` 셋뿐이다
- **`PredictionMarket` 의 §5 밖(이벤트·베팅·정산·배당 1400줄)을 건드리지 않는다**
- **가스 최적화·주석 정리·포맷 개선을 끼워 넣지 않는다**
- **OZ 버전을 올리지 않는다.** `5.6.1` 고정을 그대로 따른다 (완료 기준 6)

---

## 6. 열린 질문 — 착수 전 결정이 필요하다

> **2026-09-18 결정 — Q1·Q2 모두 A안으로 확정됐다.** 아래 권장안대로 진행한다.
> Q3(커밋 3개 분할)과 Q4(쪼개지 않음)도 그대로 따른다.

### Q1. `PredictionMarket` ABI 가 `eip712Domain()` · `EIP712DomainChanged` 만큼 넓어지는 것을 받아들이는가?

OZ `EIP712` 는 `IERC5267` 을 상속하므로 상속하는 순간 둘이 따라 들어온다. 피할 방법이 없다.

**A안 — 받아들인다 (권장).** `EIP712` + `ECDSA` 둘 다 쓴다. 티켓 문구("EIP-712·ECDSA 가 OZ 로 대체되고")를 그대로 따르는 안이다.
- 얻는 것: 도메인 분리자 구현이 저장소에서 완전히 사라진다. `PlayerCard` 와 같은 코드 경로를 쓴다
- 잃는 것: external 함수 13 → 14, ABI 이벤트 9 → 10. 계약층 테스트 2개 갱신
- 실동작 영향: **없다.** `eip712Domain()` 은 `view` 이고, `EIP712DomainChanged` 는 OZ 가 emit 하지 않는다

**B안 — `ECDSA` 만 쓰고 `_domainSeparator()` 는 손으로 남긴다.**
- 얻는 것: ABI 표면이 한 글자도 안 바뀐다
- 잃는 것: 도메인 분리자 구현이 저장소에 남는다 — **이 티켓이 없애려는 바로 그 부채가 절반 남는다.** 그리고 OZ 의 fork 대응(캐시 + `chainid` 대조)을 못 쓴다

→ **A안을 권장한다.** 완료 기준 4 가 "표면이 달라진 항목은 계약층 테스트를 갱신한다"라고 이미 표면 변화를 예상하고 있고, 두 추가분 모두 실동작이 없다. 다만 **ABI 를 읽는 쪽이 있으면 알려 달라** — 저장소 안에서는 `be/src/clients/chain/adapters/*.spec.ts` 의 대조 테스트뿐이고 그쪽은 이벤트 이름으로만 찾으므로 영향이 없다.

### Q2. `PointToken` 의 에러를 OZ 것으로 넘길 것인가?

**A안 — 넘긴다 (권장).** `_transfer` · `_mint` · `_burn` 을 그대로 호출하고 `ERC20InsufficientBalance` · `ERC20InvalidReceiver` 를 받는다.
- 얻는 것: 코드가 짧다. 잔액을 두 번 읽지 않는다. 에러에 `(sender, balance, needed)` 가 실려 디버깅이 쉬워진다
- 잃는 것: 셀렉터 2개가 바뀐다. 테스트 4줄 수정

**B안 — 지킨다.** OZ 호출 **전에** `to == address(0)` 과 잔액을 미리 검사해 `ZeroAddress()` · `InsufficientBalance()` 로 되돌린다.
- 얻는 것: ABI 에러 셀렉터가 그대로
- 잃는 것: 같은 조건을 두 번 검사한다(SLOAD 중복). "일어날 수 없는 상황에 코드를 넣지 않는다"(CLAUDE.md §2-2)에 정면으로 어긋난다

→ **A안을 권장한다.** 티켓이 "커스텀 에러 셀렉터 등"을 명시적으로 예로 들었고, 저장소 전체에서 이 에러 이름을 런타임에 디코딩하는 코드를 찾지 못했다.

### Q3. 커밋을 몇 개로 나눌 것인가?

작업이 두 컨트랙트에 걸쳐 있고 각각 독립적으로 검증된다. 아래를 제안한다 — **커밋은 결과 문서까지 쓴 뒤 허락을 받고 한다.**

```
refactor: [S15P21A503-713] PointToken 을 OZ ERC20 상속으로 이관
refactor: [S15P21A503-713] PredictionMarket EIP-712·ECDSA 를 OZ 로 이관
docs:     [S15P21A503-713] 계획서·결과 문서 · 두 스타일 공존 문장 정리
```

### Q4. 5 포인트를 넘으면 쪼갤 것인가?

티켓이 "착수 시 5 를 넘는다고 판단되면 토큰과 마켓 두 티켓으로 분리한다"고 적어 두었다.

**현재 판단: 쪼갤 필요 없다.** 조사 결과 실제 손대는 면적이 좁다.
- `PointToken` — 상태·함수 절반이 삭제되고 순증가는 `override` 키워드 수준. 계약층 표면(함수 14개·이벤트 2종)이 **안 바뀐다**
- `PredictionMarket` — 1407줄 중 §5 의 ~60줄과 호출부 3곳. 도메인 로직(이벤트·베팅·정산·배당)은 한 줄도 안 건드린다

다만 **검증 3번(서명 동작층 테스트를 한 줄도 안 고치고 통과)이 실패하면** 그 시점에 멈추고 보고한다. 그건 "OZ 와 손으로 쓴 구현의 동작이 실제로 다르다"는 뜻이고, 판단을 다시 해야 하는 지점이다.
