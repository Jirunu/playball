# [S15P21A503-701] PlayerCard 전송 차단(ERC-5192) 구현 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-701](https://ssafy.atlassian.net/browse/S15P21A503-701) |
| 제목 | [블록체인] PlayerCard 전송 차단(ERC-5192) 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-701-player-card-soulbound` (`develop` 기준) |
| 담당 | 이정태 (티켓 담당자) |
| 우선순위 | Medium |
| 전제 문서 | [`ADR-0015`](../../adr/0015-player-card-contract.md) (결정 1·2) |
| 앞 티켓 | [-700](https://ssafy.atlassian.net/browse/S15P21A503-700) 발행·서명 검증 — **`develop` 에 머지됨** |
| 형제 티켓 | [-702](https://ssafy.atlassian.net/browse/S15P21A503-702)(`tokenURI`) · [-703](https://ssafy.atlassian.net/browse/S15P21A503-703)(배포 스크립트) · [-704](https://ssafy.atlassian.net/browse/S15P21A503-704)(Amoy 재배포) |

**완료 기준 (티켓 원문)**

1. `_update` 오버라이드로 발행(`from == address(0)`)만 허용하고 나머지 소유권 이동을 `Soulbound()` 로 거부한다
2. `approve` 와 `setApprovalForAll` 이 따로 거부된다. `getApproved` 는 항상 `address(0)`, `isApprovedForAll` 은 항상 `false` 다
3. 발행 시 `Locked(tokenId)` 가 방출되고 `locked(tokenId)` 가 `true` 를 돌려준다
4. `supportsInterface` 가 ERC-5192 인터페이스 ID(`0xb45a3c0e`)에 `true` 를 돌려준다. 값은 문서에서 베껴 적지 말고 셀렉터로 계산해 대조한다
5. 거부 경로 5개와 인터페이스 판정이 테스트로 고정되어 있다

---

## 1. 왜 이 작업이 필요한가

**지금 `PlayerCard` 는 전송할 수 있다. 그리고 그 사실이 파일 안에 경고로 적혀 있다.**

[`PlayerCard.sol:20-24`](../../../contracts/contracts/PlayerCard.sol#L20-L24) 의 🔴 블록이
자기 상태를 이렇게 적어 두었다.

> 지금 이 컨트랙트는 전송할 수 있습니다. ADR-0015 결정 1 은 전송 불가(ERC-5192)를 정했지만
> 그 구현은 `-701` 의 몫입니다. (…) **`-701` 이전에 배포하면 안 됩니다.**

`-700` 은 `ERC721` 을 상속만 하고 전송 표면을 그대로 열어 두었다. 즉 **현재 코드는 ADR-0015
결정 1 을 위반한 상태로 머지되어 있고**, 그 위반이 의도적이며 이 티켓이 그것을 닫는다.

**이 티켓이 배포를 가로막는 마지막 기능 관문 중 하나다.** 티켓 링크가 그것을 말한다 —
`-701` 이 `-704`(전체 컨트랙트 Amoy 재배포)를 **blocks** 한다. 소울바운드가 아닌 카드가
공개 테스트넷에 올라가면 되돌릴 방법이 없다. 컨트랙트에 관리자도 업그레이드 경로도 없기
때문이다(ADR-0015 결정 6).

### 이 작업의 진짜 위험은 "구현" 이 아니라 "열거 누락" 이다

ADR-0015 §근거 2 가 OpenZeppelin 을 들인 이유로 든 것이 정확히 이것이다.

> 소울바운드의 진짜 위험은 전송을 구현하는 것이 아니라 **막아야 할 경로 하나를 빠뜨리는 것**

OZ 의 `_update` 가 소유권 이동 세 경로를 한 지점으로 모아 그 오류 종류를 줄여 준다.
**그런데 완전히 없애지는 못한다.** 티켓 본문과 ADR-0015 §결정 2 의 ⚠️ 가 같은 경고를 한다.

```
_update 를 지난다        transferFrom · safeTransferFrom(3) · safeTransferFrom(4)
_update 를 지나지 않는다  approve · setApprovalForAll          ← 따로 막아야 한다
```

`approve` 는 소유권을 옮기지 않으므로 `_update` 를 부르지 않는다. 막지 않으면 승인은 성공하고
전송만 실패하는 **어중간한 상태**가 된다 — 지갑·마켓플레이스 UI 는 승인 성공을 보고 "전송
가능" 으로 표시한다.

---

## 2. 현재 상태

### 있는 것

| | |
|---|---|
| `contracts/contracts/PlayerCard.sol` | `ERC721, EIP712` 상속. `mintFor` · `relayer()` · 커스텀 에러 6종 · `CardMinted` |
| `contracts/test/PlayerCard.ts` | 계약(ABI)층 + 동작층. **external 함수 16개**·이벤트 5종·에러 셀렉터 6종을 리터럴로 고정 |
| `@openzeppelin/contracts` `5.6.1` | `contracts/package.json` 에 캐럿 없이 고정 (`-700` 이 추가) |
| `hardhat.config.ts` `evmVersion: 'cancun'` | OZ 의 `mcopy` 때문에 `-700` 이 올려 둔 것 |

### 없는 것

| | |
|---|---|
| `IERC5192` 인터페이스 | OZ 에 없다. ADR-0015 §결정 2 가 "직접 쓴다" 고 적었다 |
| `_update` 오버라이드 | **상속받은 ERC-721 전송이 그대로 열려 있다** |
| `approve` · `setApprovalForAll` 거부 | 〃 |
| `locked()` · `Locked` 이벤트 | 〃 |
| `supportsInterface` 오버라이드 | ERC-165/721/721Metadata 는 OZ 가 이미 켜 준다. **ERC-5192 만 빠져 있다** |

### 범위 밖이라 안심해도 되는 것

`PlayerCard` 를 참조하는 파일은 아래가 전부다. **배포 스크립트도 `abi/` 도 아직 이 컨트랙트를
모른다** — `export-abi.ts` 의 `CONTRACTS` 목록은 `['PointToken', 'PredictionMarket']` 뿐이고
(`-703` 이 추가한다), `deploy-local.ts` · `deploy-amoy.ts` 도 마찬가지다.

```
packages/shared/src/eip712.ts        도메인 상수      ← 서명 관련. 이 티켓과 무관
packages/test-vectors/eip712/…json   거울            ← 〃
contracts/hardhat.config.ts          evmVersion 주석  ← 변경 없음
contracts/test/PlayerCard.ts         테스트          ← 이 티켓이 고친다
contracts/contracts/PlayerCard.sol   본체            ← 이 티켓이 고친다
```

즉 **이 티켓의 변경은 `.sol` 2개와 테스트 1개 안에서 닫힌다.** 다른 파트에 영향이 없다.

---

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `contracts/contracts/IERC5192.sol` — 신규

EIP-5192 원문을 **그대로** 옮긴 인터페이스. 함수 하나(`locked`)와 이벤트 둘(`Locked`·`Unlocked`).

```solidity
interface IERC5192 {
    event Locked(uint256 tokenId);
    event Unlocked(uint256 tokenId);

    function locked(uint256 tokenId) external view returns (bool);
}
```

**별도 파일로 두는 이유**는 `type(IERC5192).interfaceId` 를 쓰기 위해서다. 인터페이스를
선언해야 컴파일러가 ID 를 계산해 주고, 그래야 `supportsInterface` 에 `0xb45a3c0e` 를
**리터럴로 적지 않는다.** 티켓 완료 기준 4 가 요구하는 것이 그 방향이다.

`contracts/contracts/` 는 평평한 구조라(`README.md` §디렉터리) `interfaces/` 를 새로 파지 않는다.

> **`Unlocked` 를 선언하되 방출하지 않는다.** `locked()` 가 항상 `true` 라 잠금이 풀리는 일이
> 없다. 그래도 EIP 원문에서 빼지 않는 이유는, **표준 인터페이스를 부분 복사하면 나중에 읽는
> 사람이 "왜 하나가 없지" 를 되짚어야 하기 때문**이다. ABI 에 쓰이지 않는 이벤트가 하나
> 들어가는데, 이 컨트랙트에는 이미 같은 사례가 있다 — OZ 의 `EIP712DomainChanged` 도
> 도메인이 `immutable` 이라 영원히 방출되지 않는다.

### 3-2. `contracts/contracts/PlayerCard.sol` — 수정

| 위치 | 변경 |
|---|---|
| import | `IERC5192` 추가 |
| 상속 | `is ERC721, EIP712` → `is ERC721, EIP712, IERC5192` |
| 헤더 주석 | 🔴 "전송할 수 있습니다 / 배포하면 안 됩니다" 블록을 **사실에 맞게 고친다** |
| 에러 | `error Soulbound();` 추가 (7번째) |
| `mintFor` | `_mint` 뒤에 `emit Locked(tokenId);` 한 줄 |
| 신규 | `_update` 오버라이드 |
| 신규 | `approve` · `setApprovalForAll` 오버라이드 (revert) |
| 신규 | `getApproved` · `isApprovedForAll` 오버라이드 (상수 반환) |
| 신규 | `locked(uint256)` |
| 신규 | `supportsInterface` 오버라이드 |

#### `_update` — 검사를 `super` **앞**에 둔다

```solidity
function _update(
    address to,
    uint256 tokenId,
    address auth
) internal override returns (address) {
    if (_ownerOf(tokenId) != address(0)) revert Soulbound();

    return super._update(to, tokenId, auth);
}
```

**흔한 대안(`super` 를 먼저 부르고 반환값으로 판정)을 쓰지 않는다.** 그쪽은 이렇게 생겼다.

```solidity
address previousOwner = super._update(to, tokenId, auth);
if (previousOwner != address(0)) revert Soulbound();   // ← 이렇게 하지 않는다
```

가스는 이쪽이 싸다(`_owners[tokenId]` SLOAD 한 번을 아낀다). 그런데 **에러가 달라진다.**
`super._update` 는 검사 순서상 `_checkAuthorized` 를 먼저 돌려
([`ERC721.sol:220-222`](../../../contracts/node_modules/@openzeppelin/contracts/token/ERC721/ERC721.sol))
승인이 없으면 `ERC721InsufficientApproval` 로 되돌린다.

그런데 이 컨트랙트는 **승인 자체를 막으므로 소유자 본인 외에는 전부 "승인 없음"** 이다.
결과적으로 제3자의 `transferFrom` 은 `Soulbound()` 가 아니라 OZ 의 에러로 실패한다.
완료 기준 1 이 *"나머지 소유권 이동을 `Soulbound()` 로 거부한다"* 이므로 그 차이가 그대로
기준 미달이다. 검사를 앞에 두면 **호출자가 누구든 `Soulbound()` 하나**로 나온다.

> `_ownerOf(tokenId) != address(0)` 는 *"토큰이 이미 존재한다"* 를 뜻한다. 발행은 존재하지
> 않는 토큰을 만드는 것이므로 이 조건이 곧 "발행이 아니다" 다. 소각(`to == 0`)도 함께
> 막히는데 — 소각 함수가 없어 도달 경로가 없고, 의미도 맞다.

#### `approve` 계열 넷

```solidity
function approve(address, uint256) public pure override { revert Soulbound(); }
function setApprovalForAll(address, bool) public pure override { revert Soulbound(); }
function getApproved(uint256) public pure override returns (address) { return address(0); }
function isApprovedForAll(address, address) public pure override returns (bool) { return false; }
```

- 인자 이름을 지운다. 쓰지 않는 인자에 이름을 두면 컴파일 경고가 난다.
- `view` 가 아니라 `pure` 다 — 상태를 읽지 않는다. **그래서 ABI 의 `stateMutability` 가
  `view` → `pure` 로 바뀐다.** 테스트의 계약층 고정값을 함께 고쳐야 한다(§3-3).
- **`getApproved` 에서 `_requireOwned` 를 부르지 않는다.** OZ 기본 구현은 없는 토큰에
  `ERC721NonexistentToken` 을 던지지만, 완료 기준 2 가 *"항상 `address(0)`"* 이라고 적었다.
  승인이 구조적으로 불가능하므로 "승인 없음" 은 없는 토큰에도 참이다. **ERC-721 원문의
  "유효하지 않은 NFT 면 throw" 에서 이탈하는 지점이고, 결과 문서에 남긴다.**

#### `locked` — 없는 토큰에는 되돌린다

```solidity
function locked(uint256 tokenId) external view override returns (bool) {
    _requireOwned(tokenId);

    return true;
}
```

EIP-5192 원문이 `locked()` 에 대해서는 명시적으로 이렇게 적었다 — *"SBTs assigned to zero
address are considered invalid, and queries about them do throw."* `getApproved` 와 반대
방향인데, **완료 기준이 `getApproved` 에만 "항상" 을 붙였고 `locked` 에는 붙이지 않았다.**
`-700` 이 `tokenId` 를 1 부터 시작시킨 이유("존재하지 않는 토큰과 구분이 쉽다")와도 맞다.

#### `supportsInterface`

```solidity
function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
    return interfaceId == type(IERC5192).interfaceId ||
        super.supportsInterface(interfaceId);
}
```

ERC-165 · ERC-721 · ERC-721Metadata 셋은 OZ 가 이미 `super` 에서 켜 준다. 우리가 더하는 것은
ERC-5192 하나다.

### 3-3. `contracts/test/PlayerCard.ts` — 수정

`contracts/README.md` §테스트가 두 층으로 나뉘는 이유의 관례를 그대로 잇는다.

**계약(ABI)층 — 기존 고정값을 갱신한다**

| 대상 | 변경 |
|---|---|
| `FUNCTIONS` | `'locked(uint256)': 'view'` 추가 → **16개 → 17개**. 테스트 제목도 함께 고친다 |
| `FUNCTIONS` | `approve` · `setApprovalForAll` : `nonpayable` → **`pure`** |
| `FUNCTIONS` | `getApproved` · `isApprovedForAll` : `view` → **`pure`** |
| `EVENT_TOPICS` | `Locked(uint256)` · `Unlocked(uint256)` 추가 → **5종 → 7종** |
| `ERROR_SELECTORS` | `'Soulbound()': '0xa4420a95'` 추가 → 6종 → 7종 |

> 위 셋(`0xa4420a95` · `Locked` topic0 · `Unlocked` topic0)은 계획 단계에서 ethers 로 계산해
> 적어 둔 값이다. 테스트가 컴파일 산출물과 대조하므로 틀리면 바로 붉게 뜬다.

**계약(ABI)층 — 인터페이스 ID 를 계산해서 대조한다 (신규)**

ADR-0015 §결정 2 의 ⚠️ 가 요구한 방식이다. 문서의 리터럴만 맞고 실제 ABI 가 다른 상태를
잡으려면, **컨트랙트의 실제 셀렉터를 XOR** 해서 ID 를 만들어야 한다.

```
ERC-165          supportsInterface(bytes4) 셀렉터 그 자체        기대 0x01ffc9a7
ERC-721          9개 셀렉터의 XOR                                기대 0x80ac58cd
ERC-721Metadata  name·symbol·tokenURI 셀렉터의 XOR                기대 0x5b5e139f
ERC-5192         locked(uint256) 셀렉터 그 자체                   기대 0xb45a3c0e
```

각 ID 에 대해 **① 계산값 == 문서의 리터럴** 과 **② `supportsInterface(ID) == true`** 를 둘 다
본다. ①만 보면 컨트랙트가 그 인터페이스를 신고하는지 모르고, ②만 보면 ID 가 옳은지 모른다.

거짓 ID(`0xffffffff` 등)에 `false` 를 돌려주는 것도 함께 확인한다 — ERC-165 필수 조항이다.

**동작층 — 거부 경로 다섯 (신규)**

```
① transferFrom(owner → 제3자)                        Soulbound
② safeTransferFrom(address,address,uint256)          Soulbound
③ safeTransferFrom(address,address,uint256,bytes)    Soulbound
④ approve                                            Soulbound
⑤ setApprovalForAll                                  Soulbound
```

①②③ 은 **소유자 본인이 부르는 경우와 제3자가 부르는 경우를 각각** 본다. §3-2 에서
검사 순서를 `super` 앞으로 옮긴 이유가 바로 후자이고, 그 선택을 테스트가 붙잡아야 한다.

**동작층 — 잠금 상태 (신규)**

- 발행 시 `Locked(tokenId)` 가 방출된다
- `locked(tokenId)` 가 `true` 다
- 없는 토큰의 `locked()` 는 `ERC721NonexistentToken` 으로 되돌린다
- `getApproved` 는 발행된 토큰에도 없는 토큰에도 `address(0)` 다
- `isApprovedForAll` 은 어떤 조합에도 `false` 다
- **발행은 여전히 된다** — `-700` 의 성공 경로가 깨지지 않았음을 소울바운드 도입 후에 다시 본다

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `IERC5192` · `PlayerCard` 컴파일 | `pnpm --filter contracts compile` 이 경고 없이 끝난다 |
| 2 | 계약층 고정값 갱신이 맞다 | `PlayerCard` 테스트의 함수 17개 · 이벤트 7종 · 에러 셀렉터 7종 대조가 통과 |
| 3 | 인터페이스 ID 4종 | 계산한 XOR 이 리터럴과 같고 `supportsInterface` 가 넷 다 `true` |
| 4 | 거부 경로 5개 | 다섯 테스트가 전부 `Soulbound` 로 되돌린다. ①②③ 은 제3자 호출도 같은 에러 |
| 5 | 잠금 상태 | `Locked` 방출 · `locked()==true` · 없는 토큰 revert |
| 6 | `-700` 회귀 | `pnpm --filter contracts test` 전체 초록 (발행·서명·논스·CID 가드가 그대로) |
| 7 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

---

## 5. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| `tokenURI` 구현 | **`-702`** 다. 이 티켓은 표면을 건드리지 않는다 |
| `export-abi.ts` 에 `PlayerCard` 추가 · `abi/PlayerCard.json` 커밋 | **`-703`** 의 완료 기준. `-702` 가 표면을 한 번 더 바꾸므로 지금 커밋하면 같은 파일이 두 MR 에 걸쳐 흔들린다 (`-700` 테스트 주석이 적어 둔 이유 그대로) |
| 배포 스크립트 · `deployments/` | **`-703`·`-704`** |
| 소각(burn) 기능 | ADR-0015 결정 6 §부수확정이 "태우는 함수도 없다" 고 정했다 |
| `PointToken`·`PredictionMarket` 의 OZ 이관 | 별도 티켓 **`-713`** |
| `packages/shared`·`test-vectors` 변경 | 서명 규약이 바뀌지 않는다 |
| 인덱서 `Transfer` topic0 충돌 해결 | BE 파트 몫 (ADR-0015 §결과의 🔴) |
| 주변 코드 정리·리팩터링 | 루트 `CLAUDE.md` §2-3 최소 변경 |

---

## 6. 열린 질문

**없다.** ADR-0015 결정 1·2 와 티켓 완료 기준이 동작을 전부 지정했다.

다만 아래 두 가지는 **내가 판단해서 고른 것**이라 다르게 보면 말해 주기 바란다.
구현 전에 뒤집는 편이 싸다.

| # | 고른 것 | 다른 선택지 |
|---|---|---|
| 1 | `getApproved` 가 **없는 토큰에도** `address(0)` 을 돌려준다 | `_requireOwned` 를 남겨 ERC-721 원문대로 revert. 완료 기준의 *"항상 `address(0)`"* 과 어긋나고, 승인 계열 넷 중 하나만 다른 에러를 내게 된다 |
| 2 | `IERC5192` 에 **`Unlocked` 이벤트를 선언**한다 (방출은 안 함) | 빼면 ABI 가 한 줄 깨끗해지지만 표준 인터페이스의 부분 복사가 된다 |

---

> ⛔ **여기서 멈춘다.** 사용자 확인 전에는 `.sol` 과 테스트를 건드리지 않는다.
