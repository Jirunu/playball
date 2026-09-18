# S15P21A503-713 — 기존 컨트랙트를 OpenZeppelin 기반으로 이관 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-713](https://ssafy.atlassian.net/browse/S15P21A503-713) |
| 제목 | [블록체인] 기존 컨트랙트를 OpenZeppelin 기반으로 이관 |
| 상위 에픽 | [S15P21A503-556](https://ssafy.atlassian.net/browse/S15P21A503-556) — 컨트랙트 전수 감사 결함 수정 |
| 브랜치 | `chore/S15P21A503-713-openzeppelin-migration` |
| 계획서 | [`docs/plan/blockchain/S15P21A503-713-openzeppelin-migration.md`](../../plan/blockchain/S15P21A503-713-openzeppelin-migration.md) |

**한 줄 결과** — `PointToken` 이 OpenZeppelin `ERC20` 을, `PredictionMarket` 이 OZ `EIP712`·`ECDSA` 를 쓰도록 바꿨다. 저장소에서 손으로 쓴 ERC20·서명 검증 코드가 사라졌고, **서명 동작 테스트는 한 줄도 고치지 않고 전부 통과한다.**

---

## §0 개념 정리 — 이 문서에 계속 나오는 것들

처음 보는 사람을 위해 먼저 잡고 간다.

**OpenZeppelin (OZ)** — 이더리움 표준 컨트랙트 라이브러리. ERC20·ERC721 같은 토큰 표준과 서명 검증 도구가 들어 있다. 직접 구현하는 대신 상속해서 쓴다.

**EIP-712** — 구조체를 사람이 읽을 수 있는 형태로 지갑에 보여 주고 서명받는 규격. 이 서비스에서 **사용자는 가스를 내지 않는다.** 서명만 하고 릴레이어가 대신 트랜잭션을 제출한다. 그래서 서명 검증이 시스템의 중심이다.

**도메인 분리자 (domain separator)** — EIP-712 서명이 "어느 컨트랙트, 어느 체인" 을 위한 것인지 못 박는 해시. `(name, version, chainId, verifyingContract)` 로 만든다. 이게 없으면 A 체인의 서명이 B 체인에서도 통한다.

**ECDSA · `ecrecover`** — 서명에서 서명자 주소를 되찾는 것. 이더리움의 기본 연산이다.

**`s` 가변성 (malleability)** — 한 서명의 `s` 값을 뒤집으면 **같은 주소로 복원되는 다른 65바이트**가 만들어진다. 규격은 위쪽 절반을 거부하라고 한다.

**셀렉터 (selector)** — 함수나 커스텀 에러 이름·인자를 해시한 앞 4바이트. 되돌릴 때 이 값이 실려 나가고, 호출한 쪽은 이것으로 사유를 구분한다. **이름이나 인자가 바뀌면 값이 바뀐다.**

**ABI** — 컨트랙트의 함수·이벤트·에러 목록. `contracts/abi/*.json` 에 커밋해 두고 백엔드가 그것을 기준으로 로그를 해석한다.

---

## 1. 왜 했는가

`PlayerCard`(S15P21A503-700~703)가 OZ 를 들여오면서 **저장소 안에 구현 스타일이 둘로 갈라졌다.**

```
이관 전                              이관 후
─────────────────────────────        ─────────────────────────────
PlayerCard        OZ ERC721          PlayerCard        OZ ERC721
                  OZ EIP712/ECDSA                      OZ EIP712/ECDSA
PointToken        손으로 쓴 ERC20    PointToken        OZ ERC20
PredictionMarket  손으로 쓴 서명검증  PredictionMarket  OZ EIP712/ECDSA
```

**기존 코드가 허술해서 바꾼 것이 아니다.** 손으로 쓴 `_recoverSigner` 는 65바이트 길이, `s` 가변성, `\x19\x01` 접두사를 전부 지키고 있었다. 바꾼 이유는 **같은 일을 하는 코드가 두 벌이면 한쪽만 고쳤을 때 다른 쪽이 조용히 뒤처진다**는 것이다. 근거는 ADR-0015 §근거 2.

착수 순서도 정해져 있었다. 잔액을 들고 있지 않은 `PlayerCard` 로 OZ 를 먼저 검증한 뒤에, 포인트 잔액과 베팅 예치금을 들고 있는 두 컨트랙트를 건드린다. 그리고 이 이관 **직후에** S15P21A503-704(전체 재배포)가 붙어야 Amoy 에 두 번 올리지 않는다.

---

## 2. 구조 — 무엇이 어디서 어떻게 바뀌었나

### 2-1. 바뀐 파일

```
contracts/
├── contracts/
│   ├── PointToken.sol            ← OZ ERC20 상속.       -74줄
│   ├── PredictionMarket.sol      ← OZ EIP712·ECDSA.     -68줄 (§5 서명 검증 영역만)
│   └── PlayerCard.sol            ← 낡은 주석 3줄만
├── abi/
│   ├── PointToken.json           ← 재생성 (에러 목록 변화)
│   └── PredictionMarket.json     ← 재생성 (eip712Domain · EIP712DomainChanged 추가)
├── deployments/
│   └── 31337.json                ← 로컬 재배포로 갱신. 주소는 그대로
├── test/
│   ├── PointToken.ts             ← 에러 이름 4곳
│   ├── PredictionMarket.ts       ← 함수 13→14, 이벤트 필터 + 잠금 테스트 1개 추가
│   └── deployments.ts            ← Amoy 드리프트 사유에 -713 추가
└── README.md                     ← "두 스타일 공존" 문장 정리

be/src/clients/chain/adapters/
└── rpc-chain.adapter.spec.ts     ← UNWATCHED_BY_DESIGN 에 1개 등록 (§5 참고)

docs/adr/0015-player-card-contract.md  ← §결과의 "두 스타일 공존" 항목 해소 표기
```

### 2-2. `PointToken` — 무엇이 OZ 로 넘어갔나

| | 이관 전 | 이관 후 |
|---|---|---|
| 잔액 표 · 총발행량 · allowance | 직접 보유 | **OZ** |
| `name` `symbol` `totalSupply` `balanceOf` `allowance` | 직접 구현 | **OZ** |
| `decimals()` → 0 | 직접 구현 | OZ 를 `override` (기본값이 18이라 반드시 덮어야 한다) |
| `transfer` · `transferFrom` · `approve` | 직접 구현 | OZ 를 `override` — **권한만 씌우고 본문은 OZ** |
| `mint` · `burnFrom` | 직접 구현 | 권한 검사 + OZ `_mint` / `_burn` |
| `market()` `minter()` `setMarket()` | 직접 구현 | **그대로** (표준 밖) |

**ADR-0005 가 정한 표준 예외 3가지는 전부 살아 있다** — 완료 기준 1.

1. `decimals()` 가 0 — `override` 로 유지
2. 잔액을 움직일 수 있는 것은 `market()` 뿐 — `transfer`·`transferFrom`·`burnFrom` 세 곳의 `NotMarket` 검사 유지
3. `approve` 거부 — `TransfersDisabled()` 유지

### 2-3. `PredictionMarket` — §5 서명 검증만

1407줄 중 **서명 검증 ~60줄과 호출부 3곳**만 바뀌었다. 이벤트·베팅·정산·배당 로직은 한 줄도 건드리지 않았다.

| | 이관 전 | 이관 후 |
|---|---|---|
| `_DOMAIN_TYPEHASH` `_NAME_HASH` `_VERSION_HASH` | 상수 3개 | **삭제** → `EIP712('PredictionMarket', '1')` 생성자 인자 |
| `_HALF_CURVE_ORDER` | 상수 | **삭제** → OZ `ECDSA` 내부 |
| `_domainSeparator()` | 매번 재계산 | **삭제** → OZ `_hashTypedDataV4()` |
| `_recoverSigner(sep, hash, sig)` | 길이·`s`·`\x19\x01`·`ecrecover` 직접 | `ECDSA.tryRecoverCalldata` 한 줄 |
| `_BET/_CLAIM/_WITHDRAW_TYPEHASH` | 우리 도메인 구조체 | **그대로** — `packages/shared` 와 글자 단위로 맞물려 있다 |

### 2-4. 표면(ABI) 변화 — 한눈에

| 컨트랙트 | 함수 | 이벤트 | 에러 |
|---|---|---|---|
| `PointToken` | **14개 그대로** | **2종 그대로** | 6 → 5 + OZ 에러 (아래) |
| `PredictionMarket` | 13 → **14** (`eip712Domain()`) | 도메인 9종 그대로 + `EIP712DomainChanged` 선언 | 그대로 |

`PointToken` 의 함수·이벤트가 안 바뀐 것은 우연이 아니다. **OZ `ERC20` 의 external 함수가 정확히 ERC20 표준 9개**이고, 우리가 가진 표준 밖 함수 5개(`market`·`minter`·`setMarket`·`mint`·`burnFrom`)와 합쳐 14개로 맞아떨어진다. 이벤트도 OZ `IERC20` 이 `Transfer`·`Approval` 둘만 선언한다.

---

## 3. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 3-1. `PointToken.sol`

```solidity
contract PointToken is ERC20 {
    constructor(address minter_) ERC20('Point', 'PNT') {
        if (minter_ == address(0)) revert ZeroAddress();
        _minter = minter_;
    }
```

생성자 시그니처가 `PointToken(minter)` 로 **그대로다**(완료 기준 3). 이름·심볼은 OZ 생성자로 넘겼다. 이관 전에는 `_name`·`_symbol` 필드에 직접 대입했다.

**`transferFrom` 이 `super` 를 부르지 않는다.** 이 결정이 이 파일에서 가장 중요하다.

```solidity
function transferFrom(address from, address to, uint256 value) public virtual override returns (bool) {
    if (_msgSender() != _market) revert NotMarket();

    _transfer(from, to, value);   // super.transferFrom 이 아니다
    return true;
}
```

OZ 의 `transferFrom` 본문은 `_spendAllowance` 를 먼저 돌린다. 그런데 이 토큰은 `approve` 가 항상 되돌아가므로 **`allowance` 가 영원히 0** 이다. `super` 를 부르면 마켓의 모든 베팅 예치가 `ERC20InsufficientAllowance` 로 실패한다. **승인 단계를 건너뛰는 것이 이 함수의 존재 이유**라서 `_transfer` 를 직접 부른다.

`transfer` 는 반대로 `super` 를 부른다. OZ 본문이 하는 일이 정확히 우리가 원하는 것이기 때문이다.

```solidity
function transfer(address to, uint256 value) public virtual override returns (bool) {
    if (_msgSender() != _market) revert NotMarket();
    return super.transfer(to, value);
}
```

**에러 셀렉터 2개가 바뀌었다.** 티켓 완료 기준 4 가 "표면이 달라진 항목(커스텀 에러 셀렉터 등)은 계약층 테스트를 갱신한다"로 미리 허용한 변경이다.

| 조건 | 이관 전 | 이관 후 |
|---|---|---|
| 잔액 부족 (`transferFrom` · `burnFrom`) | `InsufficientBalance()` | `ERC20InsufficientBalance(sender, balance, needed)` |
| 0 주소 수신 (`mint` · `transferFrom`) | `ZeroAddress()` | `ERC20InvalidReceiver(address)` |

**되돌아가는 조건은 하나도 안 바뀌었다.** 사유 셀렉터만 달라졌다. `ZeroAddress()` 자체는 살아 있다 — `constructor(minter_)` 와 `setMarket(market_)` 이 계속 쓴다.

> 안전하다고 판단한 근거: 저장소 전체를 훑어 **이 에러 이름을 런타임에 디코딩하는 코드가 없다**는 것을 확인했다. 백엔드는 `watched-events.ts` 로 **이벤트만** 선언하고, 에러 조각은 어디에도 선언돼 있지 않다 (주석 두 곳에만 언급된다).

### 3-2. `PredictionMarket.sol`

`_recoverSigner` 가 40줄에서 한 줄이 됐다.

```solidity
function _recoverSigner(
    bytes32 structHash,
    bytes calldata signature
) private view returns (address) {
    (address signer, , ) = ECDSA.tryRecoverCalldata(_hashTypedDataV4(structHash), signature);

    return signer;
}
```

**세 가지 검사가 전부 유지된다.** 사라진 것이 아니라 OZ 안으로 들어갔다.

| 검사 | 이관 전 | 이관 후 |
|---|---|---|
| 길이 ≠ 65 → `address(0)` | 직접 | `tryRecoverCalldata` |
| `s > halfOrder` → `address(0)` | 직접 | `tryRecoverCalldata` (`RecoverError.InvalidSignatureS`) |
| `\x19\x01` 접두사 | 직접 | `_hashTypedDataV4` |
| `v` 는 따로 안 본다 | `ecrecover` 반환값에 기댐 | OZ 도 동일 |

**`ECDSA.recover` 가 아니라 `tryRecoverCalldata` 를 쓴 이유.** `recover` 는 되돌린다. 그런데 `placeBetBatch` 는 **한 건이 실패해도 배치 전체를 되돌리면 안 된다** — 거절 사유를 로그로 남기고 다음 항목으로 가야 한다. `tryRecover*` 는 실패 시 `address(0)` 을 돌려주므로 `-184` 가 세운 반환 규약이 그대로다.

`claimFor`·`withdrawFor` 는 되돌려도 되지만 같은 것을 쓴다. 그래야 세 호출부의 판정이 한 규약으로 남고, revert 사유도 지금의 `InvalidSignature()` 그대로다.

**도메인 분리자 캐시 문제가 오히려 해결됐다.** `-184` 는 "포크되면 옛 `chainId` 로 만든 분리자가 남아 다른 체인의 서명이 통한다"를 이유로 캐시하지 않고 매번 재계산했다. OZ `_domainSeparatorV4()` 는 immutable 캐시를 쓰되 `address(this) == _cachedThis && block.chainid == _cachedChainId` 일 때만 쓰고, 아니면 다시 만든다. **같은 안전성이면서 정상 경로에서 keccak 한 번이 사라진다.**

그 결과 `placeBetBatch` 에서 배치당 한 번 계산해 루프로 넘기던 인자가 필요 없어졌다.

```solidity
// 이관 전
bytes32 domainSeparator = _domainSeparator();
... _recoverBetSigner(domainSeparator, request) ...

// 이관 후
... _recoverBetSigner(request) ...
```

**타입해시 3개는 손대지 않았다.** `_BET_TYPEHASH`·`_CLAIM_TYPEHASH`·`_WITHDRAW_TYPEHASH` 는 `packages/shared/src/eip712.ts` 와 **글자 단위로** 맞물려 있다. 한 글자만 달라져도 서명은 만들어지는데 컨트랙트만 거부하는, 찾기 어려운 실패가 난다.

### 3-3. 테스트

**`PointToken.ts`** — 에러 이름 4곳만 고쳤다. 계약층 표면 검사(함수 14개·이벤트 2종·stateMutability 14개)는 **한 글자도 안 고쳤고 그대로 통과한다.**

**`PredictionMarket.ts`** — 둘을 고치고 하나를 더했다.

`external 함수는 계획한 13개뿐이다` → `14개뿐이다`. `eip712Domain()` 을 목록에 넣었다. 우리가 더한 함수가 아니라 OZ `EIP712` 가 구현하는 `IERC5267` 이 요구하는 것이다.

`도메인 이벤트는 9종뿐이다` → 비교 전에 `EIP712DomainChanged()` 를 걸러 낸다.

```ts
const INHERITED_EVENTS: readonly string[] = ['EIP712DomainChanged()'];

it('도메인 이벤트는 9종뿐이다', () => { /* 필터 후 비교 */ });

it('상속받은 표준 이벤트는 선언한 것뿐이다', () => {
  // 위 필터가 면제 목록으로 자라지 않게 잠근다
});
```

**두 번째 테스트를 왜 추가했나.** 필터를 넣는 순간 "OZ 가 준 것은 다 봐준다"가 될 위험이 생긴다. 나중에 OZ 를 올려 새 표준 이벤트가 따라 들어오면 원래 테스트는 조용히 통과한다. 이 테스트는 **면제 목록에 정확히 무엇이 있는지를 반대 방향에서 고정해서** 그 틈을 막는다.

---

## 4. 검증 결과 — 실제로 돌린 것

> **전부 Node 22.23.2 에서 돌렸다.** 저장소가 `.nvmrc` + `engines` 로 22.x 를 고정한다.
> 이 PC 의 기본 Node 는 v24 라 `fnm use 22` 로 맞춘 뒤 실행했다.

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter contracts compile` | ✅ 경고 없음 (크기 경고 포함) |
| 2 | `pnpm --filter contracts export-abi` | ✅ `PointToken.json` · `PredictionMarket.json` 갱신 |
| 3 | `npx hardhat test` (contracts 전체) | ✅ **331 passing, 0 failing** |
| 4 | `npx hardhat node` + `deploy-local.ts` | ✅ §4-2 |
| 5 | `pnpm test` (백엔드 전체) | ✅ **973 passing** / 48 suites (44 skipped · 1 todo) |
| 6 | 실어댑터 통합 3종 (`CHAIN_E2E_*`) | ✅ **29 passing** — §4-3 |
| 7 | `pnpm lint` | ✅ be · fe · shared 전부 통과 |
| 8 | `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 통과 |

### 4-1. 완료 기준 대조

| # | 완료 기준 | 상태 | 근거 |
|---|---|---|---|
| 1 | `PointToken` 이 OZ ERC20 상속, 표준 예외 3가지 유지 | ✅ | `contract PointToken is ERC20`. `decimals()==0` · `NotMarket` 3곳 · `TransfersDisabled` 테스트 전부 통과 |
| 2 | EIP-712·ECDSA 가 OZ 로 대체, **서명 검증 동작이 기존과 같다** (`s` 가변성 포함) | ✅ | **서명 동작층 테스트를 한 줄도 고치지 않고 전부 통과했다.** `s` 뒤집기·65바이트·`v`·만료·논스 전부 초록. 추가로 **실제 체인에서도** 확인했다 (§4-3) |
| 3 | 생성자 시그니처 그대로 | ✅ | 배포 스크립트를 **고치지 않고** 로컬 배포 성공. 주소도 그대로 재현 |
| 4 | 기존 테스트 전부 통과, 표면 변화분은 계약층 테스트 갱신 | ✅ | contracts 331 + be 973 + 실어댑터 29 passing. 갱신한 것은 계약층 6곳뿐 |
| 5 | `packages/test-vectors` EIP-712 거울 픽스처가 컨트랙트와 일치 | ✅ | 해당 대조 테스트 통과. **픽스처 파일을 한 글자도 안 고쳤다** |
| 6 | OZ 버전 고정 | ✅ | `-700` 이 박은 `"5.6.1"`(캐럿 없음)을 그대로 따랐다. `package.json` 미변경 |

### 4-2. 로컬 재배포 (검증 4)

`contracts/deployments/31337.json` 에는 ABI 사본이 들어 있고, `test/deployments.ts` 가 그것을 커밋된 `abi/*.json` 과 대조한다. 소스를 고쳤으므로 로컬에 다시 올려 산출물을 갱신했다.

**이것은 티켓의 범위 밖("배포")이 아니다.** 범위 밖인 것은 **Amoy 배포**이고, 여기서 한 것은 인메모리 로컬 체인이다. `deployments/80002.json` 은 건드리지 않았다.

배포 스크립트가 여섯 값을 **실제로 읽어** 검증하고 전부 통과했다.

```
PointToken.market()        = 0xe7f1...0512   (= PredictionMarket 주소)
PointToken.minter()        = 0xf39F...2266   (= 관리자)
PredictionMarket.token()   = 0x5FbD...0aa3   (= PointToken 주소)
PredictionMarket.admin()   = 0xf39F...2266
PredictionMarket.relayer() = 0x7099...79C8
PlayerCard.relayer()       = 0x7099...79C8
```

배포 스크립트는 `decimals() !== 0` 이면 배포를 실패시키는데, 통과했다 — **온체인에서도 완료 기준 1이 확인된 것**이다.

컨트랙트 주소 3개가 이관 전과 **같다.** 생성자 인자 개수·순서가 안 바뀌어 배포 nonce 순서가 그대로이기 때문이다. `31337.json` 에서 바뀐 것은 `deployedAt` 타임스탬프와 ABI 사본뿐이다.

### 4-3. 실어댑터 통합 검증 (검증 6) — 29건 전부 통과

`be/test/rpc-{chain,claim,withdrawal}.integration-spec.ts` 세 파일이다. **평소 CI 에서는 전량 건너뛴다** — 체인이 없어서다. 그 스킵이 조용하지 않도록 `chain-e2e-ready.ts` 가 배너까지 붙여 두었고, 그 주석은 이렇게 적는다.

> 🔴 이 파일이 존재하는 이유는 초록불이 거짓이기 때문이다.
> 이 세 스펙 29건은 `mapEthersError` 실분류 · `isNonceUsed` · **실제 revert 동작**을 보는 **유일한** 자리다 (감사 TST-06).

**이번 이관은 정확히 그 셋을 건드린다** — revert 사유 셀렉터 2개가 바뀌었고 서명 검증 구현이 통째로 갈렸다. 그래서 로컬 Hardhat 노드에 이관된 컨트랙트를 올리고 `CHAIN_E2E_*` 를 채워 **실제로 돌렸다.**

```
Test Suites: 3 passed, 3 total
Tests:       29 passed, 29 total
```

통과한 것 중 이 티켓과 직접 맞물리는 것들:

| 스펙 | 무엇을 확인했나 |
|---|---|
| 만료된 서명과 **잔액을 넘는 금액**은 REVERTED 로 분류된다 | 바뀐 `ERC20InsufficientBalance` 가 `mapEthersError` 를 통과해 같은 분류로 떨어진다 |
| `ChainPort.isNonceUsed` 가 컨트랙트 상태를 그대로 답한다 | 논스 비트맵이 그대로 |
| 만료된 서명은 되돌아간다 — 서버 선검사가 뚫려도 체인이 막는다 | OZ 서명 경로의 `deadline` 판정 |
| 두 번째 수령은 `AlreadyClaimed` 로 되돌아가고 REVERTED 로 분류된다 | 서명 통과 후 도메인 revert 가 그대로 |
| 🔴 서명한 금액과 다른 금액을 보내면 컨트랙트가 되돌린다 | OZ `ECDSA` 복원이 위조를 그대로 거부한다 |
| 되돌림 뒤에도 다음 전송이 정상 동작한다 (논스 드리프트 회귀) | revert 사유가 바뀌어도 릴레이어 논스 관리가 안 어긋난다 |
| 한 트랜잭션이 `Withdrawn` 과 **소각 `Transfer`** 를 둘 다 남긴다 | OZ `_burn` 이 내는 `Transfer(from → 0x0)` 를 인덱서가 그대로 읽는다 |

> ⚠️ **이 검증은 CI 에서 자동으로 돌지 않는다.** 실행 방법은 §6-5 에 적었다.

---

## 5. 계획에서 벗어난 것 — BE 테스트 쪽 두 곳

계획서는 "`be/` · `fe/` 를 건드리지 않는다"고 적었다. **두 곳을 건드렸다.** 둘 다 담당자가 BE 수정을 허용한 뒤에 한 것이고, **BE 런타임 코드는 여전히 그대로다** — 바뀐 것은 테스트 픽스처와 테스트 목록뿐이다.

| # | 파일 | 무엇을 |
|---|---|---|
| ① | `be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` | `UNWATCHED_BY_DESIGN` 에 `EIP712DomainChanged` 등록 (아래) |
| ② | `be/test/fixtures/chain-e2e-ready.ts` | 환경변수 이름 불일치 수정 — §6-5-1 |

### 5-1. `UNWATCHED_BY_DESIGN` 등록

`be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` 의 `컨트랙트의 이벤트를 빠짐없이 감시한다` 테스트는 **커밋된 ABI 의 모든 이벤트**가 감시 목록이나 `UNWATCHED_BY_DESIGN` 둘 중 하나에 있어야 통과한다. `EIP712DomainChanged` 가 어디에도 없어 실패했다. 계획 단계에서 이 테스트의 존재를 놓쳤다.

`UNWATCHED_BY_DESIGN` 은 그 파일의 주석이 말하듯 **"빠뜨린 것과 안 보기로 한 것을 구분하려고"** 만들어진 장치다. 이것이 정확히 그 용도라서, 테스트를 끄거나 우회하지 않고 이유를 적어 등록했다.

```ts
EIP712DomainChanged:
  'PredictionMarket 이 OpenZeppelin EIP712 를 상속하면서 IERC5267 의 선언이 ' +
  '따라 들어온 것이다. 우리 도메인 이벤트가 아니고 OZ 가 한 번도 emit 하지 않는다 — ' +
  '도메인을 이루는 값이 전부 immutable 이라 바뀔 일이 없다 (S15P21A503-713)',
```

짝이 되는 테스트(`감시 제외 목록에 사라진 이벤트가 남아 있지 않다`)가 이 항목이 낡으면 잡는다.

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. Amoy 재배포 (범위 밖 — S15P21A503-704)

**소스만 바뀌었고 Amoy 에는 올리지 않았다.** 티켓이 명시한 범위 밖이다.

그래서 `deployments/80002.json` 은 소스보다 뒤처진 채다. `test/deployments.ts` 의 `ACCEPTED_DRIFT` 선언에 `-713` 을 사유로 추가했다. 그 선언은 **스스로 만료된다** — 재배포가 끝나면 "이 줄을 지우라"고 실패한다.

`contracts/README.md` 의 "`-606` 결정과 `-713` OZ 이관에 막혀 있습니다" 문장도 "이제 `-606` 결정만 남았습니다"로 고쳤다.

### 6-2. `PredictionMarket` ABI 표면이 둘 늘었다

`eip712Domain()` 함수와 `EIP712DomainChanged` 이벤트 선언. **OZ `EIP712` 를 상속하면 피할 수 없다** (`IERC5267` 이 요구한다).

- `eip712Domain()` 은 `view` 이고 우리 도메인 값을 하나도 노출하지 않는다 — 지갑·서명 도구가 도메인을 스스로 읽게 하는 표준 조회다
- `EIP712DomainChanged` 는 **OZ 가 한 번도 emit 하지 않는다.** 도메인 값이 전부 immutable 이라 바뀔 일이 없다. 인덱서가 받을 로그는 늘지 않는다

계획서 Q1 에서 이 표면 확대를 받아들일지 물었고 A안(받아들인다)으로 확정됐다.

### 6-3. 바이트코드가 커졌다

OZ 를 상속하면 쓰이지 않는 코드가 따라 들어온다 — `PointToken` 의 승인 장부 관련 내부 함수가 대표적이다(`approve` 가 막혀 있어 쓰이지 않는다). `PlayerCard` 가 이미 같은 대가를 치렀고(ADR-0015 §결과) EIP-170 24KB 한도 대비 여유가 있다. **컴파일이 크기 경고 없이 통과했다.**

가스 회귀는 **측정하지 않았다.** 기준선이 커밋돼 있지 않고, 이관의 목적이 성능이 아니다.

### 6-4. 실행하지 못한 검증 — 남은 것은 Amoy 하나

백엔드 전체(973건)·컨트랙트 전체(331건)·실어댑터 통합(29건)·lint·typecheck 를 전부 돌렸다. **돌리지 못한 것은 Amoy 실체인 검증뿐이고, 그것이 곧 S15P21A503-704 다.**

`be/test/amoy-*.integration-spec.ts` 두 파일은 실제 Amoy 네트워크와 배포된 주소를 요구한다. 이 티켓은 Amoy 에 올리지 않으므로 지금 돌릴 대상이 아니다.

> 참고: `pnpm test` 요약의 *"44 skipped"* 중 세 스펙 29건은 §4-3 에서 **따로 돌려 통과시켰다.** Jest 요약만 보면 그 둘이 섞여 구분되지 않는다.

### 6-5. 실어댑터 통합 검증을 다시 돌리는 방법

§4-3 을 재현하려면 셋이 필요하다 — 로컬 노드, 배포된 주소, 그리고 테스트 DB
(`infra/docker-compose.yml` 의 `db-test`, `pnpm infra:up`).

```powershell
# Node 를 22 로 맞춘다 (.nvmrc)
fnm use 22

# 1) 노드를 띄우고 2) 배포한다
pnpm chain:node                  # 별도 터미널
pnpm chain:deploy:local

# 3) 주소와 키를 환경변수로 넘긴다 — 파일에 적지 않는다
$env:CHAIN_E2E_RPC_URL="http://127.0.0.1:8545"
$env:CHAIN_E2E_CHAIN_ID="31337"
$env:CHAIN_E2E_MARKET_ADDRESS="<deploy-local 이 찍은 CHAIN_MARKET_ADDRESS>"
$env:CHAIN_E2E_POINT_TOKEN_ADDRESS="<deploy-local 이 찍은 CHAIN_POINT_TOKEN_ADDRESS>"
$env:CHAIN_E2E_ADMIN_PRIVATE_KEY="<chain:node 출력의 Account #0>"
$env:CHAIN_E2E_RELAYER_PRIVATE_KEY="<Account #1>"
$env:CHAIN_E2E_REQUIRED="1"        # 스킵을 실패로 승격 — 조용히 건너뛰지 않게

cd be; npx jest --config ./test/jest-e2e.json "rpc-chain.integration-spec|rpc-claim.integration-spec|rpc-withdrawal.integration-spec"
```

### 6-5-1. 그 과정에서 찾아 고친 것 — 환경변수 이름 불일치

**이 검증을 처음 돌렸을 때 29건이 전부 깨졌다.** 원인은 내 변경이 아니라 기존 설정 버그였다.

| 파일 | 토큰 주소 변수명 |
|---|---|
| `be/test/fixtures/chain-e2e-ready.ts` 의 `REQUIRED_ENV` | `CHAIN_E2E_TOKEN_ADDRESS` ← **혼자 다름** |
| 스펙 5개 (`rpc-chain`·`rpc-claim`·`rpc-withdrawal`·`amoy-reconcile`·`amoy-finality`) | `CHAIN_E2E_POINT_TOKEN_ADDRESS` |
| `docs/SETUP.md` · 기존 결과 문서 3개 | `CHAIN_E2E_POINT_TOKEN_ADDRESS` |

**왜 조용한 실패가 되나.** `REQUIRED_ENV` 는 *준비 판정에만* 쓰이고 값을 스펙에 넘겨주지 않는다. 그래서 이름이 어긋나면

- `REQUIRED_ENV` 쪽 이름만 채우면 → **준비됐다고 판정해 놓고 스펙은 빈 문자열로 돈다.** `describe.skip` 도 아니고 배너도 안 뜬 채 `UNCONFIGURED_NAME` 으로 전부 깨진다. 원인이 설정인데 코드 문제처럼 보인다
- 스펙 쪽 이름만 채우면 → 준비 판정이 거짓이 되어 **조용히 건너뛴다.** `-463` 이 배너까지 만들어 막으려 했던 바로 그 상태다

**다수 쪽(`CHAIN_E2E_POINT_TOKEN_ADDRESS`)으로 맞췄다.** `chain-e2e-ready.ts` 한 줄이고, 어긋나면 어떻게 되는지를 주석으로 남겼다.

`docs/SETUP.md` 는 이름은 맞았지만 **`CHAIN_E2E_RELAYER_PRIVATE_KEY` 가 빠져 있었다** — 그 문서대로 따라 하면 게이트에 걸린다. 한 줄 채우고, 다섯 개를 다 채워야 한다는 것과 `CHAIN_E2E_REQUIRED=1` 을 안내로 덧붙였다.

**고친 뒤 확인한 것 두 가지.**

| 조건 | 결과 |
|---|---|
| 새 이름만 채우고 `CHAIN_E2E_REQUIRED=1` | ✅ **29 passing** — 게이트와 스펙이 같은 이름을 본다 |
| 아무것도 안 채움 | ✅ 3 suites **skipped**, 배너가 `CHAIN_E2E_POINT_TOKEN_ADDRESS` 를 빠진 변수로 정확히 지목 |

> 📌 **`docs/result/backend/S15P21A503-463-loud-chain-e2e-skip.md:159`** 에 옛 이름이 남아 있다.
> 그 티켓의 **과거 기록**이라 고치지 않았다. BE 파트가 정정할지 판단할 몫이다.

### 6-6. OZ 를 올릴 때 다시 봐야 할 것

`5.6.1` 에 고정돼 있다. v4 → v5 에서 `_beforeTokenTransfer` 가 `_update` 로 대체된 전례가 있다. 올릴 때 확인할 오버라이드가 이제 **셋에 걸쳐 있다.**

| 파일 | 확인 대상 |
|---|---|
| `PlayerCard.sol` | 전송 차단 오버라이드 5개 (ERC-5192) |
| `PointToken.sol` | `decimals` · `transfer` · `approve` · `transferFrom` 4개 |
| `PredictionMarket.sol` | `ECDSA.tryRecoverCalldata` 의 반환 규약(실패 시 `address(0)`), `EIP712` 의 `IERC5267` 표면 |

**상속 훅이 바뀌면 오버라이드가 조용히 무력화된다.** 각 파일 상단 주석에 이 경고를 적어 두었다.
