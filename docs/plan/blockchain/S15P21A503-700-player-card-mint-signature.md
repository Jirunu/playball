# [S15P21A503-700] PlayerCard 사용자 서명 기반 발행 구현 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-700](https://ssafy.atlassian.net/browse/S15P21A503-700) |
| 제목 | [블록체인] PlayerCard 사용자 서명 기반 발행 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-700-player-card-mint-signature` (`develop` 기준) |
| 담당 | 이정태 (티켓 담당자) |
| 우선순위 | High |
| 전제 문서 | [`ADR-0015`](../../adr/0015-player-card-contract.md) (결정 4·5·6) · [`ADR-0014`](../../adr/0014-nft-image-pin-on-mint.md) · [`ADR-0006`](../../adr/0006-chain-write-paths.md) |
| 형제 티켓 | [-701](https://ssafy.atlassian.net/browse/S15P21A503-701)(전송 차단) · [-702](https://ssafy.atlassian.net/browse/S15P21A503-702)(`tokenURI`) · [-703](https://ssafy.atlassian.net/browse/S15P21A503-703)(배포 스크립트) |

**완료 기준 (티켓 원문)**

1. `contracts` 에 OpenZeppelin 의존성이 **정확한 버전으로 고정**되어 추가된다
2. `mintFor(owner, cid, nonce, deadline, signature)` 가 **허용되지 않은 호출자 · 잘못된 서명 · 만료된 서명 · 재사용 논스**를 거부한다
3. 서명 구조가 `MintCard(address owner,string cid,uint256 nonce,uint64 deadline)` 이고 도메인이 `name='PlayerCard'`, `version='1'` 이다
4. `packages/shared` 가 **두 번째 EIP-712 도메인**을 표현할 수 있게 되고, 거울 픽스처가 `packages/test-vectors` 에 들어간다
5. **같은 CID 의 재발행을 거부한다.** 사용자당 1회 제한은 DB 가 맡는다
6. 발행 시 `Transfer(0x0 → 소유자)` 와 `CardMinted(tokenId, owner, cid)` 가 방출된다
7. **관리자 권한을 두지 않는다.** 생성자 인자는 릴레이어 주소 하나다
8. 계약(ABI) 층과 동작 층 테스트가 기존 `PointToken`·`PredictionMarket` 구조로 통과한다

> 티켓 원문의 *"ADR-0012"* 는 `develop` 에서 **ADR-0014** 다. ADR-0015 §머리말이 같은 주의를 적어 두었다.

---

## 1. 왜 이 작업이 필요한가

**설계는 끝났고 아직 한 줄도 없다.**

[ADR-0015](../../adr/0015-player-card-contract.md)(-699)가 `PlayerCard` 의 전송 가능 여부 ·
구현 방식 · 서명 구조 · 권한 · 비용까지 전부 확정하고 머지됐다. 그런데 `contracts/contracts/`
에는 `PointToken.sol` 과 `PredictionMarket.sol` 둘뿐이다. **ADR 이 정한 것을 아무것도
실행하지 않은 상태**다.

그리고 이 티켓은 **세 티켓이 같은 파일 하나를 이어서 고치는 흐름의 첫 번째**다.

```
-700 (여기)   컨트랙트 골격 + 발행 + 서명 검증 + CID 가드     ← 저장 변수·생성자·이벤트가 여기서 정해진다
-701          전송 차단 (_update · approve 계열 · locked)
-702          tokenURI (Base64 JSON 조립)
-703          배포 스크립트 · abi/ · README
```

**뒤의 셋이 전제로 삼는 것을 이 티켓이 만든다.** `-702` 는 "저장된 CID" 를 읽고, `-701` 은
"발행만 통과시키는 `_update`" 를 덮어쓰고, `-703` 은 "생성자 인자 하나" 에 맞춰 배포한다.
여기서 저장 변수나 생성자를 다르게 정하면 **셋이 합쳐진 뒤에야 어긋남이 드러난다** —
ADR-0015 §맥락 ② 가 ADR 을 먼저 쓴 이유로 든 그 상황이다.

**그리고 이 티켓이 저장소에 두 가지 '처음' 을 들인다.**

| 처음 | 파급 |
|---|---|
| **OpenZeppelin 의존성** | 저장소의 첫 OZ 도입. 버전 고정이 곧 방어선이다 (v4→v5 가 breaking) |
| **두 번째 EIP-712 도메인** | `packages/shared` 는 지금 도메인이 **하나뿐**이라는 전제로 쓰여 있다. BE·FE 가 그 상수를 쓴다 |

두 번째가 특히 이 티켓의 무게중심이다. 지금 `EIP712_DOMAIN_NAME` 은 **단수형 이름의
전역 상수**이고 `buildEip712Domain(chainId, addr)` 도 하나뿐인데, 그 값이 곧
`'PredictionMarket'` 이다. `PlayerCard` 도메인을 여기에 들이는 방식을 잘못 고르면
**BE 14곳 · FE 3곳의 호출부가 한 번에 흔들린다**(§7-④ 에 목록과 선택지).

---

## 2. 현재 상태

### 2-1. 있는 것

| 자산 | 위치 | 이 티켓과의 관계 |
|---|---|---|
| 설계 확정본 | [`docs/adr/0015-player-card-contract.md`](../../adr/0015-player-card-contract.md) | 결정 4(EIP-712) · 5(CID 가드) · 6(릴레이어)이 이 티켓의 사양이다 |
| 컨트랙트 두 개 | `contracts/contracts/*.sol` | **문체·에러 관례·주석 밀도의 기준.** 손으로 쓴 EIP-712 구현이 `PredictionMarket.sol:1252-1390` 에 있다 |
| 2층 테스트 관례 | `contracts/test/PointToken.ts` · `PredictionMarket.ts` | 계약층(셀렉터·`topic0`·`stateMutability`·에러 셀렉터 리터럴 고정) + 동작층 |
| EIP-712 거울 구조 | `packages/shared/src/eip712.ts` → `packages/test-vectors/eip712/signing.json` → `contracts/test/PredictionMarket.ts` | **이 티켓이 이 구조를 한 벌 더 만든다** |
| 거울 대조 spec | `packages/shared/src/eip712.spec.ts` | 원천과 거울이 갈라지면 `be` 레인이 깨진다 |
| 논스 발급기 | `packages/shared/src/nonce.ts` | 난수 uint64 를 10진 문자열로. 그대로 쓴다 |

### 2-2. 없는 것

- `contracts/contracts/PlayerCard.sol` — **파일 자체가 없다**
- `contracts/test/PlayerCard.ts`
- `@openzeppelin/contracts` — `pnpm-lock.yaml` 에 흔적이 없다. 저장소 어디에도 없다
- `packages/shared` 의 `PlayerCard` 도메인 상수 · `MintCard` 타입
- `packages/test-vectors/eip712/` 의 `PlayerCard` 거울

### 2-3. 지금 코드가 "도메인은 하나" 를 전제하는 자리

```
packages/shared/src/eip712.ts:23   export const EIP712_DOMAIN_NAME = 'PredictionMarket';   ← 단수형 이름
packages/shared/src/eip712.ts:42   buildEip712Domain(chainId, verifyingContract)            ← 도메인 인자가 없다
packages/shared/src/eip712.ts:33   Eip712Domain.verifyingContract 의 JSDoc                  ← "PredictionMarket 주소"
packages/shared/src/eip712.spec.ts:97  거울 타입이 정확히 세 종류다                          ← Bet·Claim·Withdraw 로 못 박음
packages/test-vectors/eip712/signing.json  최상위에 domain 객체 하나                          ← 도메인 배열이 아니다
packages/test-vectors/README.md    "EIP-712 도메인(name·version)과 타입 3종"                  ← 문서도 3종으로 적혀 있다
```

호출부는 이렇게 흩어져 있다 (`dist/` 제외).

| 쪽 | 개수 | 대표 |
|---|---|---|
| BE | 11 | `bets/bet-signature.ts:81` · `claims/claim-signature.ts:78` · `point-transactions/withdraw-signature.ts:74` + 테스트 |
| FE | 3 | `features/bets/adapters/mockBetsAdapter.ts:600` 외 2개 mock 어댑터 |

**전부 다른 파트의 파일이다.** CLAUDE.md §3 — *"다른 파트의 영역을 요청 없이 건드리지 않는다"*.

---

## 3. 무엇을 할 것인가 — 파일 단위

### ① `contracts/package.json` — OpenZeppelin 추가

```jsonc
"dependencies": {
  "@openzeppelin/contracts": "5.6.1"   // 캐럿 없이 정확히 고정
}
```

- **버전 `5.6.1`** — npm `latest` 태그가 가리키는 버전이다 (`5.7.0` 은 발행돼 있으나 `latest` 가 아니다).
  캐럿·틸데를 붙이지 않는다. ADR-0015 §결과가 *"OZ 버전이 바뀌면 상속 훅이 바뀐다"* 를
  감수할 제약으로 적었고, **정확한 고정이 그 방어선**이다.
- `devDependencies` 가 아니라 `dependencies` 에 둔다 — 이 패키지의 나머지는 전부 도구(hardhat·ethers·
  typechain)지만 OZ 는 **바이트코드에 들어가는 소스**다. (§7-⑦ 에 반대 의견을 적어 뒀다)
- 설치는 **저장소 루트에서 `pnpm install`** — `contracts/` 는 워크스페이스 구성원이고
  별도 lockfile을 만들지 않는다 (CLAUDE.md §3). `pnpm-lock.yaml` 갱신분이 diff 에 포함된다.
- 설치 직후 **OZ 5.6.1 의 `pragma` 가 `0.8.28` 과 맞는지 확인**한다
  (`node_modules/@openzeppelin/contracts/token/ERC721/ERC721.sol` 의 첫 줄). 안 맞으면
  맞는 최신 5.x 로 내리고 이 계획서를 고친다.

> ### ⚠️ 계획 수정 — `hardhat.config.ts` 의 `evmVersion` 도 고쳐야 했다
>
> **`pragma` 는 맞았다** (OZ 5.6.1 이 `^0.8.24`). 막은 것은 다른 것이다 — OZ 의
> `utils/Bytes.sol` 이 **`mcopy`(EIP-5656, Cancun 명령)** 를 쓰는데 Hardhat 이 solc 에
> 넘기는 기본 `evmVersion` 이 `paris` 라 컴파일 자체가 실패했다.
>
> ```text
> TypeError: The "mcopy" instruction is only available for Cancun-compatible VMs
>            (you are currently compiling for "paris")
> ```
>
> **실행 환경은 막고 있지 않다.** 테스트용 인메모리 체인의 기본 하드포크는 `osaka` 이고
> Polygon Amoy 는 Napoli 업그레이드(2024)로 `mcopy` 를 이미 지원한다. 문제는 컴파일
> 타깃 설정 하나였다.
>
> **`PlayerCard` 만 따로 올리는 것은 안 됐다.** `solidity.overrides` 로
> `contracts/PlayerCard.sol` 만 `cancun` 으로 지정해 봤으나, Hardhat 2 는 의존 파일마다
> 그 파일의 설정으로 컴파일 작업을 따로 만들어 `@openzeppelin/**` 이 여전히 기본값
> 작업에 들어갔다 — 같은 에러가 났다. OZ 파일 전부를 열거하는 것은 현실적이지 않다.
>
> **그래서 전역으로 `evmVersion: 'cancun'` 을 켰다.** 감수하는 것을 §6-④ 에 적었다.

### ② `contracts/contracts/PlayerCard.sol` — 새 파일

**이 티켓이 쓰는 범위만** 담는다. `-701`·`-702` 의 자리는 비워 둔다.

```solidity
// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {ERC721} from '@openzeppelin/contracts/token/ERC721/ERC721.sol';
import {ECDSA}  from '@openzeppelin/contracts/utils/cryptography/ECDSA.sol';
import {EIP712} from '@openzeppelin/contracts/utils/cryptography/EIP712.sol';

contract PlayerCard is ERC721, EIP712 {
    event CardMinted(uint256 indexed tokenId, address indexed owner, string cid);

    error NotRelayer();
    error InvalidSignature();
    error SignatureExpired();
    error NonceAlreadyUsed();
    error CardAlreadyMinted();     // 같은 CID 재발행
    error ZeroAddress();

    bytes32 private constant _MINT_CARD_TYPEHASH =
        keccak256('MintCard(address owner,string cid,uint256 nonce,uint64 deadline)');

    address private immutable _relayer;
    uint256 private _nextTokenId;                                  // 1 부터 채번
    mapping(address => mapping(uint256 => bool)) private _usedNonces;
    mapping(bytes32 => bool) private _mintedCids;                  // keccak256(bytes(cid))
    mapping(uint256 => string) private _cids;                      // -702 의 tokenURI 가 읽는다

    constructor(address relayer_) ERC721(…) EIP712('PlayerCard', '1') { … }

    function relayer() external view returns (address);
    function mintFor(address owner, string calldata cid, uint256 nonce,
                     uint64 deadline, bytes calldata signature) external returns (uint256);
}
```

**검사 순서를 `claimFor` 와 같게 둔다** — `PredictionMarket.sol:942-975` 가
① 서명 → ② 만료 → ③ 논스 순이다. 여기에 CID 가드를 넷째로 붙인다.

```
① msg.sender != _relayer                → NotRelayer
② ECDSA 복원 결과 != owner (0 주소 포함)  → InvalidSignature
③ block.timestamp > deadline             → SignatureExpired   (그 초까지 유효)
④ _usedNonces[owner][nonce]              → NonceAlreadyUsed
⑤ _mintedCids[keccak256(bytes(cid))]     → CardAlreadyMinted
그 뒤 _mint → Transfer(0x0 → owner) · CardMinted
```

- **`_safeMint` 가 아니라 `_mint`.** 수신자는 EIP-712 서명에서 복원한 주소라 EOA 이고,
  ADR-0015 §근거 1 이 `_safeMint` 의 수신자 검사를 *"전송이 사라져 없어지는 것"* 으로 셌다.
- **`ECDSA.tryRecover` 를 쓰고 우리 에러로 되돌린다.** `ECDSA.recover` 는 OZ 자신의 에러
  (`ECDSAInvalidSignature` 등)로 revert 하는데, 그러면 사유가 셋으로 갈려 BE 가 구분해야 할
  에러가 늘어난다. `PredictionMarket` 이 *"복원 실패는 `address(0)`, 호출자가 대조"* 로
  통일해 둔 규약을 그대로 따른다. **`s` 가변성·`v` 범위 거부는 OZ 가 맡는다.**
- **`Strings`·`Base64` 를 import 하지 않는다** — `-702` 의 것이다.
- `_update` 오버라이드를 **넣지 않는다** — `-701` 의 것이다. 그때까지 이 컨트랙트는
  **전송 가능한 상태로 남는다** (§5 의 위험 항목).

### ③ `contracts/test/PlayerCard.ts` — 새 파일

`PointToken.ts` 의 2층 구조를 그대로 가져온다.

**계약(ABI) 층**
- `external` 함수 목록과 `stateMutability` 를 리터럴로 고정
- `CardMinted(uint256,address,string)` 의 `topic0` 과 `indexed` 배치
- `Transfer(address,address,uint256)` 의 `topic0` — **ERC-20 과 같은 값**임을 테스트가 못 박는다
  (ADR-0015 §결과의 🔴 인덱서 충돌을 코드에 남겨 두는 자리)
- 커스텀 에러 6종의 셀렉터
- `MintCard` typehash 문자열이 **거울에서 조립한 것과 같은지** — 리터럴로 적지 않는다

**동작 층**
- 정상 발행 → `tokenId == 1`, `ownerOf`, `Transfer(0x0→owner)`, `CardMinted`
- 두 번째 발행 → `tokenId == 2` (순차 채번, 0 을 쓰지 않음)
- 릴레이어 아닌 호출자 → `NotRelayer`
- 다른 사람이 서명 → `InvalidSignature`
- 필드를 바꿔 제출(`cid` 교체) → `InvalidSignature`
- 만료 지난 서명 → `SignatureExpired`, **`deadline` 그 초는 통과**
- 같은 논스 재사용(다른 CID) → `NonceAlreadyUsed`
- 같은 CID 재발행(다른 논스·다른 소유자) → `CardAlreadyMinted`
- 생성자에 0 주소 → `ZeroAddress`
- `relayer()` 가 생성자 인자를 돌려준다

**서명은 거울 파일로 만든다.** `PredictionMarket.ts:79-87` 의 `loadVector()` 와 같은
헬퍼로 `eip712/player-card-signing.json` 을 읽는다. **테스트 안에 도메인·타입을 리터럴로
다시 적지 않는다** — `contracts/README.md` §테스트 픽스처 공유가 금지한 것이다.

> ⚠️ **`abi/PlayerCard.json` 을 만들지 않는다.** `-703` 의 완료 기준이 *"`export-abi` 가
> `abi/PlayerCard.json` 을 만든다"* 이고, `-701`·`-702` 가 표면을 두 번 더 바꾼다.
> 그래서 이 테스트의 계약층은 커밋된 ABI 파일이 아니라 **`artifacts.readArtifact('PlayerCard')`**
> 를 읽는다. 셀렉터·`topic0`·mutability 를 못 박는 목적은 그대로 달성된다.
> *"커밋된 ABI 가 컴파일 산출물과 같다"* 대조만 `-703` 으로 미뤄진다. (§7-⑥)

### ④ `packages/shared/src/eip712.ts` — 두 번째 도메인 **추가**

**기존 상수·함수를 건드리지 않고 나란히 놓는다.**

```ts
export const PLAYER_CARD_EIP712_DOMAIN_NAME = 'PlayerCard';
export const PLAYER_CARD_EIP712_DOMAIN_VERSION = '1';

export function buildPlayerCardEip712Domain(chainId, verifyingContract): Eip712Domain;

export const MINT_CARD_EIP712_TYPES = {
  MintCard: [
    { name: 'owner',    type: 'address' },
    { name: 'cid',      type: 'string'  },
    { name: 'nonce',    type: 'uint256' },
    { name: 'deadline', type: 'uint64'  },
  ],
} as const;

export interface MintCardSignaturePayload {
  owner: string;
  cid: string;
  nonce: string;    // uint256 → 문자열. 기존 셋과 같은 규칙
  deadline: number; // 유닉스 초
}
```

기존 `EIP712_DOMAIN_NAME` · `buildEip712Domain` 은 **이름·시그니처·값 전부 그대로 둔다.**
파일 상단 주석에 *"도메인이 둘이 됐다. 이름 없는 쪽은 `PredictionMarket` 이다"* 를 적고,
`Eip712Domain.verifyingContract` 의 JSDoc(*"PredictionMarket 주소"*)만 두 도메인을
가리키도록 한 줄 고친다. **이유와 기각한 대안은 §7-④.**

### ⑤ `packages/shared/src/index.ts` — 공개 표면에 5개 추가

알파벳 순서를 지켜 `eip712.js` 블록에 끼워 넣는다.

### ⑥ `packages/test-vectors/eip712/player-card-signing.json` — 새 거울

**`signing.json` 을 고치지 않고 파일을 하나 더 둔다.**

```jsonc
{
  "description": "…(원천: packages/shared/src/eip712.ts, 소비자: contracts/test/PlayerCard.ts)",
  "notes": { "domain": "…", "types": "…" },
  "domain": { "name": "PlayerCard", "version": "1" },
  "types": {
    "MintCard": [
      { "name": "owner",    "type": "address" },
      { "name": "cid",      "type": "string"  },
      { "name": "nonce",    "type": "uint256" },
      { "name": "deadline", "type": "uint64"  }
    ]
  }
}
```

`signing.json` 과 같은 모양(최상위 `domain` + `types`)이라 `loadVector()` 가 그대로 붙는다.
**이유와 기각한 대안은 §7-⑤.**

### ⑦ `packages/shared/src/eip712.spec.ts` — 거울 대조 블록 추가

기존 `describe` 는 그대로 두고 `describe('PlayerCard EIP-712 …')` 를 이어 붙인다.
같은 4가지를 본다 — 도메인 `name`·`version`, 빌더가 싣는 값, `MintCard` 필드·타입·**순서**,
거울이 담은 타입이 정확히 하나, `signature` 필드 부재.

**기존 블록의 `'거울이 담은 타입이 정확히 세 종류다'` 는 손대지 않는다** — 새 도메인이
별도 파일이라 그 단언이 여전히 참이다.

### ⑧ `packages/test-vectors/README.md` — 파일 표에 한 줄

`| eip712/player-card-signing.json | PlayerCard 도메인과 MintCard 타입 (-700) |` 을 넣고,
*"거울" 절의 "타입 3종" 서술 옆에 **도메인이 둘이고 파일이 둘**이라는 문장을 붙인다.

### ⑨ `contracts/README.md` — 도메인 컨트랙트 절에 짧은 안내

새 `.sol` 이 설명 없이 나타나지 않게 **표에 `PlayerCard` 행 하나 + 3줄 각주**를 넣는다.
배포 순서·권한 서술은 건드리지 않는다 — `-703` 의 완료 기준이다. (§7-⑧ 에 "아예 넣지 말자"
쪽 의견을 적어 뒀다)

### ⑩ 결과 문서

`docs/result/blockchain/S15P21A503-700-player-card-mint-signature.md`

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | OZ 설치가 워크스페이스를 오염시키지 않았다 | `git status` 에 `contracts/pnpm-lock.yaml` · `contracts/node_modules` 가 없다. 루트 `pnpm-lock.yaml` 만 바뀐다 |
| 2 | OZ 버전이 정확히 고정됐다 | `contracts/package.json` 에 캐럿이 없다 · `pnpm why @openzeppelin/contracts` 가 `5.6.1` 단일 |
| 3 | `pragma` 가 맞는다 | `pnpm --filter contracts compile` 이 버전 경고 없이 통과 |
| 4 | 서명 구조가 세 곳에서 같다 | `pnpm --filter contracts test` — 거울로 만든 서명을 `.sol` 이 받아들인다 |
| 5 | 원천과 거울이 같다 | `pnpm --filter @app/shared test` — `eip712.spec.ts` 새 블록 |
| 6 | 거부 경로 4종 + CID 가드 | `pnpm --filter contracts test` — §3-③ 동작층 목록이 전부 초록 |
| 7 | 이벤트 두 종이 실제로 나온다 | 같은 테스트 — `Transfer(0x0→owner)` · `CardMinted` |
| 8 | 관리자 표면이 없다 | 계약층의 *"external 함수는 계획한 N개뿐이다"* 가 소유자·권한 변경 함수의 부재를 못 박는다 |
| 9 | 기존 레인이 안 깨진다 | `pnpm test` (루트) — `@app/shared` · `contracts` · `be` · `be e2e` |
| 10 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` **각각 한 번만** |

> `pnpm lint` 는 `be`·`@app/shared`·`fe` 만 돈다 — `contracts` 는 대상이 아니다.
> `pnpm typecheck` 는 `-r` 이라 `contracts`(= `hardhat compile && tsc --noEmit`)가 포함된다.

---

## 5. 하지 않을 것

| 안 하는 것 | 누구 것인가 |
|---|---|
| `_update` 오버라이드 · `approve`/`setApprovalForAll` 거부 · `locked()` · `Locked` 이벤트 · `supportsInterface` 고정 | **-701** |
| `tokenURI` · `Base64`/`Strings` import · `NonexistentToken` 에러 | **-702** |
| `export-abi.ts` 의 `CONTRACTS` 배열 수정 · `abi/PlayerCard.json` 커밋 · `deploy-common.ts` · `contracts/README.md` 배포 절 | **-703** |
| `deployments/*.json` 갱신 · Amoy 배포 | **-704** (전제: **-606** 의 방침 결정) |
| `PointToken`·`PredictionMarket` 의 OZ 이관 | **-713** |
| 인덱서의 `Transfer` `topic0` 충돌 해결 · 세 번째 감시 주소 추가 · `chain.port.ts` 의 `label` 유니온 확장 | **BE 파트** (ADR-0015 §결과 🔴) |
| 마일리지 차감 · 발행 비용 설계 | **BE · 기획 파트** |
| `EIP712_DOMAIN_NAME` → `PREDICTION_MARKET_…` 이름 변경, BE·FE 호출부 수정 | §7-④ 에서 기각 |
| `PlayerCard` 용 BE 어댑터·ABI 조각·서비스 | 이 에픽의 BE 쪽 티켓 |

> 🔴 **이 MR 이 머지된 시점의 `PlayerCard` 는 전송 가능한 ERC-721 이다.** `-701` 이 붙기 전까지
> 소울바운드가 아니다. **배포하지 않으므로 실제 위험은 없지만**, 이 구간에 누가 배포하면
> ADR-0015 §결정 1 이 깨진 컨트랙트가 올라간다. 결과 문서에도 적는다.

---

## 6. 트레이드오프 — 미리 밝혀 두는 것

**① OZ 도입은 기존 선례를 뒤집는다.** `PredictionMarket` 은 EIP-712·ECDSA 를 직접 썼고
그 코드는 `s` 가변성까지 막고 있다. **허술해서 바꾸는 것이 아니다** — ADR-0015 §근거 2 가
든 이유는 *누적 면적*이다. 그래서 이 MR 이후 저장소에 **두 스타일이 공존**한다. 해소는 `-713`.

**② 계약층 테스트가 한동안 커밋된 ABI 와 대조되지 않는다** (§3-③ 의 ⚠️). `-703` 까지는
"컴파일 산출물과 커밋 ABI 가 같다" 라는 한 겹이 비어 있다. 다만 BE 가 `PlayerCard` 를
아직 안 보므로 그 겹이 지키는 사고(*컨트랙트가 바뀐 줄 모르는 백엔드*)가 아직 성립하지 않는다.

**③ 도메인 상수 이름의 비대칭이 남는다** (§7-④). `EIP712_DOMAIN_NAME` 은 이름에
`PredictionMarket` 이 없는데 값은 `'PredictionMarket'` 이고, 새 것은
`PLAYER_CARD_EIP712_DOMAIN_NAME` 이다. **읽는 사람이 한 번은 멈칫한다.** 그 대가로
BE 11곳 · FE 3곳을 건드리지 않는다.

**④ `evmVersion` 이 `paris` → `cancun` 으로 바뀌어 기존 두 컨트랙트의 산출 바이트코드가
달라진다** (§3-① 의 계획 수정). `paris` 는 `push0` 조차 쓰지 않으므로 같은 소스라도
결과가 바뀐다. `PointToken`·`PredictionMarket` 은 **이미 Amoy 에 배포돼 있어**, 지금
소스에서 다시 컴파일해도 배포분이 재현되지 않는다.

- **ABI 는 바뀌지 않는다** — `abi/*.json` · `deployments/*.json` 대조 테스트도, 함수
  표면·동작도 그대로다. (검증 결과: 기존 273개 테스트 전부 통과)
- 영향이 가는 곳은 **탐색기 소스 검증**([-565](https://ssafy.atlassian.net/browse/S15P21A503-565))
  하나다. 아직 배포된 그 둘을 검증하려면 `evmVersion: 'paris'` 를 명시해야 한다.
- [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 세 컨트랙트를 한 번에
  재배포하면 그 차이도 사라진다.

**이것이 이 MR 에서 유일하게 다른 파트 영역에 닿는 변경이다.** `hardhat.config.ts` 는
블록체인 파트 파일이지만, 바뀐 컴파일 타깃이 기존 두 컨트랙트에도 적용된다.
**대안이 없어서 택했다** — 파일 단위 `overrides` 로는 OZ 의존 파일이 걸러지지 않는다.

---

## 7. 열린 질문 — 결정이 필요하다

아래 8개는 **조용히 하나 고르지 않는다.** 각 항목에 권고안을 적었다.
전부 동의하면 *"권고안대로"* 한 마디면 되고, 하나만 다르면 그것만 말해 주면 된다.

### ① ERC-721 의 `name` · `symbol` 값 — **어디에도 정해져 있지 않다**

ADR-0015 가 정한 `'PlayerCard'` 는 **EIP-712 도메인 이름**이고, ERC-721 컬렉션 이름·심볼은
ADR 에도 티켓에도 없다. 배포하면 **되돌릴 수 없다**(`ERC721` 의 `_name`·`_symbol` 은
생성자에서만 쓰인다).

> **권고** — `name = 'PlayerCard'`, `symbol = 'CARD'`.
> `-702` 의 `tokenURI` JSON 이 `"PlayerCard #<tokenId>"` 라 컬렉션 이름과 맞는다.
> `PointToken` 이 `'Point'`/`'PNT'` 로 짧게 간 것과 같은 결이다.

### ② 논스 매핑의 모양 — 계정별인가 전역인가

ADR-0015 §결정 4 는 *"비트맵이 아니라 `mapping(uint256 => bool)`"* 이라고 적었다. 대비하는
대상은 **비트맵**이고, 계정별인지 전역인지는 그 문장이 답하지 않는다.

| | 계정별 `mapping(address => mapping(uint256 => bool))` | 전역 `mapping(uint256 => bool)` |
|---|---|---|
| 가스 | 같다 (슬롯 1개) | 같다 |
| 충돌 | 없다 | A 가 쓴 난수를 B 가 뽑으면 B 가 막힌다 (uint64 난수라 확률은 무시할 수준) |
| 기존 표면 | `PredictionMarket.isNonceUsed(address,uint256)` 와 같은 모양 | 저장소에 선례가 없다 |
| ADR 문자 | 한 겹 더 깊다 | 그대로다 |

> **권고** — **계정별.** 서명이 이미 `owner` 에 묶여 있어 의미가 맞고, BE 가 아는
> `isNonceUsed(address, uint256)` 모양과 같아진다. ADR 문장은 *비트맵이 아님*을 말한 것으로 읽는다.

### ③ 조회 함수를 둘 것인가 — `isNonceUsed` · `isCidMinted` · `cidOf`

완료 기준은 셋 중 무엇도 요구하지 않는다. 동작 테스트는 `mintFor` 를 두 번 불러서
전부 검증할 수 있다. 반면 BE 는 `PredictionMarket` 에서 `isNonceUsed` 를 **실제로 쓴다**
(`rpc-chain.adapter.ts:159-178`, `blockTag` 까지 실어 보낸다).

> **권고** — **`relayer()` 하나만 둔다.** 나머지 셋은 넣지 않는다.
> CLAUDE.md §2-2 — *"요청받지 않은 기능을 넣지 않는다"*. 발행은 사용자당 1회라 BE 의
> 사전 조회 필요가 베팅만큼 크지 않고, **필요해지면 그때 `-703` 이후에 붙이면 된다.**
> ⚠️ 다만 **붙이려면 재배포**다. 지금 넣어 두는 쪽이 싸다는 반론이 성립한다.
> `isNonceUsed` 하나만 미리 넣는 절충도 가능하다.

### ④ `packages/shared` 의 도메인 분리 형태 — **ADR 이 `-700` 에 넘긴 결정**

ADR-0015 §결과가 *"상수·빌더를 도메인별로 나누는 변경이 필요하고, 공용 패키지라 BE·FE 에
영향이 간다"* 라고만 적고 형태를 정하지 않았다.

| 안 | 모양 | 건드리는 파일 | 남는 문제 |
|---|---|---|---|
| **A. 추가만** (권고) | 기존 것 그대로 + `PLAYER_CARD_*` · `buildPlayerCardEip712Domain` | `eip712.ts` · `index.ts` · `eip712.spec.ts` | 이름 비대칭 (§6-③) |
| B. 이름 변경 | `PREDICTION_MARKET_EIP712_DOMAIN_NAME` 등으로 통일 | 위 + **BE 11곳 · FE 3곳** | 대칭은 얻지만 **남의 파트 파일을 무단으로 건드린다** |
| C. 레지스트리 | `EIP712_DOMAINS = { predictionMarket, playerCard }` + `buildEip712Domain(key, chainId, addr)` | 위 + BE·FE 전부 (시그니처가 바뀐다) | B 의 문제 + 호출부가 문자열 키를 적게 된다 |

> **권고 — A.** CLAUDE.md §2-3(최소 변경)과 §3(*"다른 파트의 영역을 요청 없이 건드리지 않는다"*)
> 이 같은 방향을 가리킨다. B 는 **별도 chore 티켓**으로 떼는 것이 맞다고 본다.
> (대칭이 지금 필요하다고 판단하면 B 로 간다 — 그 경우 BE·FE 담당자 동의가 먼저다.)

### ⑤ 거울 픽스처의 모양 — 새 파일인가 기존 파일 확장인가

| 안 | 결과 |
|---|---|
| **A. 새 파일 `player-card-signing.json`** (권고) | `signing.json` 무수정. `PredictionMarket.ts` 무수정. `eip712.spec.ts` 의 *"타입이 정확히 세 종류"* 단언이 그대로 유효 |
| B. `signing.json` 을 `domains: { … }` 구조로 확장 | 한 파일에 모이지만 **`PredictionMarket.ts` 의 로더와 `eip712.spec.ts` 를 같이 고쳐야 하고**, `-700` 의 diff 에 기존 서명 흐름 파일이 끌려 들어온다 |

> **권고 — A.** 도메인이 다르면 서명이 서로 호환되지 않는다 — **파일이 둘인 것이 사실에 가깝다.**

### ⑥ `abi/PlayerCard.json` 을 지금 만들 것인가

> **권고 — 만들지 않는다.** `-703` 의 명시적 완료 기준이고, `-701`·`-702` 가 표면을
> 두 번 더 바꾼다. 지금 만들면 **같은 파일이 세 MR 에 걸쳐 흔들린다.**
> 계약층 테스트는 `artifacts.readArtifact` 로 붙인다 (§3-③).
> (반대 의견: BE 가 일찍 보고 싶어 하면 지금 만드는 쪽이 낫다.)

### ⑦ OZ 를 `dependencies` 에 둘 것인가 `devDependencies` 인가

`contracts` 는 `private: true` 라 **실제 동작 차이는 없다.** 신호의 문제다.

> **권고 — `dependencies`.** 나머지는 전부 도구지만 OZ 는 **배포되는 바이트코드의 일부**다.
> (반대 의견: 이 패키지의 기존 항목이 전부 `devDependencies` 라 일관성이 깨진다.)

### ⑧ `contracts/README.md` 에 `PlayerCard` 를 언급할 것인가

> **권고 — 표 한 줄 + 각주 3줄만 넣는다.** *"`-700` 발행만 구현됨 · `-701`/`-702` 진행 중 ·
> 아직 배포·`abi/` 없음"*. 배포 절은 `-703` 것이라 건드리지 않는다.
> (반대 의견: README 전체를 `-703` 이 손대므로 그때 한 번에 쓰는 것이 깔끔하다.)

---

## 8. 커밋 단위 (예정)

| # | 메시지 | 내용 |
|---|---|---|
| 1 | `chore: [S15P21A503-700] contracts 에 OpenZeppelin 5.6.1 추가` | `contracts/package.json` · `pnpm-lock.yaml` |
| 2 | `feat: [S15P21A503-700] packages/shared 에 PlayerCard EIP-712 도메인 추가` | `eip712.ts` · `index.ts` · `eip712.spec.ts` · 거울 JSON · `test-vectors/README.md` |
| 3 | `feat: [S15P21A503-700] PlayerCard 사용자 서명 기반 발행 구현` | `PlayerCard.sol` · `contracts/README.md` |
| 4 | `test: [S15P21A503-700] PlayerCard 계약층·동작층 테스트` | `contracts/test/PlayerCard.ts` |
| 5 | `docs: [S15P21A503-700] 계획서·결과 문서` | `docs/plan/…` · `docs/result/…` |

> 커밋은 **결과 문서까지 쓴 뒤 메시지와 `git add` 목록을 제시하고 허락을 받아서** 한다.
> push·MR 은 **다시 따로** 허락을 받는다.
