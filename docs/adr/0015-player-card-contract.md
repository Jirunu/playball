# ADR-0015. PlayerCard 는 전송할 수 없는 ERC-721 이고, 발행은 사용자 서명을 릴레이어가 대납한다

- **상태** 승인
- **날짜** 2026-09-17
- **관련** [S15P21A503-699](https://ssafy.atlassian.net/browse/S15P21A503-699) ·
  [ADR-0014](./0014-nft-image-pin-on-mint.md) · [ADR-0005](./0005-closed-point-token.md) ·
  [ADR-0006](./0006-chain-write-paths.md) · [ADR-0008](./0008-raffle-mileage-deduction.md) ·
  [ADR-0013](./0013-team-name-notation.md) · [`pinata_integration.md`](../pinata_integration.md) ·
  계획서 [`S15P21A503-699`](../plan/blockchain/S15P21A503-699-player-card-contract-adr.md)

> **번호 주의.** 티켓 본문은 저장 방식 결정을 *"ADR-0012"* 라고 부르지만, `develop` 에서
> `0012` 는 정산 수수료 회수이고 저장 방식 결정은 **[ADR-0014](./0014-nft-image-pin-on-mint.md)**
> 다. 브랜치에서 매긴 번호가 병합 시 재번호된 것이다. 이 문서는 **0014** 로 적는다.

## 맥락

NFT 카드(`PlayerCard`)를 만든다. 무엇을 어디에 저장할지는
[ADR-0014](./0014-nft-image-pin-on-mint.md) 가 이미 정했다 — **민팅한 이미지만 Pinata(IPFS)에
핀하고, 컨트랙트는 이미지 CID 만 저장하며, `tokenURI()` 가 `data:application/json;base64,…`
를 조립하고, 사용자당 1회 제한은 DB 부분 유니크 인덱스가 강제한다.** 주소 변경 함수와 온체인
대체 이미지는 두지 않는다.

**남은 것은 컨트랙트 자체의 설계다.** 이것을 구현 전에 정해야 하는 이유가 셋이다.

**① 배포하면 되돌릴 수 없다.** `contracts/` 에는 프록시도 `delegatecall` 도 없다.
`PointToken` 이 *"배포된 컨트랙트의 코드는 수정할 수 없고 … 업그레이드 장치를 두지 않았다"*
([`PointToken.sol:68-70`](../../contracts/contracts/PointToken.sol))라고 적어 둔 성질이 그대로
적용된다. 그리고 **ERC-721 재배포는 이미 발행된 `tokenId` 와 소유권 기록을 통째로 버리는
것**이다. `PointToken` 재배포가 전 사용자 잔액을 0 으로 만드는 것과 같은 종류의 사고다.

**② 구현이 세 티켓으로 갈라져 있다.** [-700](https://ssafy.atlassian.net/browse/S15P21A503-700)
(발행·서명 검증) · [-701](https://ssafy.atlassian.net/browse/S15P21A503-701)(전송 차단) ·
[-702](https://ssafy.atlassian.net/browse/S15P21A503-702)(`tokenURI`) 가 **같은 `.sol` 파일
하나**를 고친다. 각자 판단하면 저장 변수와 생성자 인자가 어긋나고, 그 사실은 셋이 합쳐진
뒤에야 드러난다.

**③ 결정들이 서로를 결정한다.** 독립 항목 7개가 아니다.

```
전송 불가  ──▶ 막아야 할 경로가 다섯이다        ──▶ 열거 누락을 막을 초크포인트가 필요하다
CID 가드   ──▶ 서명 재사용이 CID 로도 막힌다     ──▶ 논스를 비트맵까지 갈 필요가 없다
릴레이어    ──▶ 관리 기능이 하나도 없다           ──▶ 생성자 인자가 relayer 하나뿐이다
```

**제약으로 주어진 것**

| 제약 | 출처 |
|---|---|
| 컨트랙트는 **이미지 CID 만** 저장한다. 메타데이터는 `tokenURI()` 가 조립한다 | ADR-0014 §결정 |
| **사용자당 1회 제한의 정본은 DB** 다 (부분 유니크 인덱스) | [ADR-0014:55-61](./0014-nft-image-pin-on-mint.md) |
| 주소 변경 함수 · 온체인 대체 이미지를 **두지 않는다** | ADR-0014 §결정 |
| 온체인 값은 `ipfs://<cid>` 뿐. **게이트웨이 주소를 넣지 않는다** | [`pinata_integration.md:153-166`](../pinata_integration.md) |
| `PointToken` 잔액은 **`market()` 만** 옮길 수 있고 `setMarket` 은 **1회성** | [`PointToken.sol:204-254`](../../contracts/contracts/PointToken.sol) |
| 사용자는 **가스를 내지 않는다.** 서명만 하고 릴레이어가 제출한다 | ADR-0005 · [ADR-0006](./0006-chain-write-paths.md) |
| 체인에 쓰는 주체는 **관리자 · 릴레이어 둘**이고 키가 분리돼 있다 | ADR-0006 · `env.schema.ts:558-566` |

## 결정

우리는 **거래되지 않는 발행 전용 토큰**으로 좁히고, 그 좁힘이 만들어 주는 단순함을 구현
방식·서명 구조·권한 설계에 일관되게 적용한다.

| # | 항목 | 결정 |
|---|---|---|
| 1 | 전송 가능 여부 | **전송 불가.** ERC-5192 를 구현하고 `locked()` 는 항상 `true` |
| 2 | ERC-721 표면 · Base64 | **OpenZeppelin 을 도입한다.** 범위를 좁혀서 |
| 3 | `tokenURI` JSON | `name` · `description` · `image` **셋만.** `attributes` 를 넣지 않는다 |
| 4 | EIP-712 | `MintCard(address owner,string cid,uint256 nonce,uint64 deadline)` · **새 도메인 `PlayerCard`** · 논스는 단순 매핑 |
| 5 | 중복 민팅 가드 | **CID 기준.** `keccak256(bytes(cid))` 로 1회만 |
| 6 | 발송 계정 | **릴레이어.** 기존 직렬화 큐에 얹는다. `PlayerCard` 에 관리자를 두지 않는다 |
| 7 | 발행 비용 | **DB 마일리지 차감.** 온체인 차감은 불가능하고, **컨트랙트는 비용에 관여하지 않는다** |

### 1. 전송할 수 없다 (ERC-5192)

전송·승인 다섯 함수(`transferFrom` · `safeTransferFrom` 2종 · `approve` ·
`setApprovalForAll`)가 전부 `Soulbound()` 로 되돌린다. `getApproved` 는 항상 `address(0)`,
`isApprovedForAll` 은 항상 `false`, `locked(tokenId)` 는 항상 `true` 다. 발행 시
`Locked(tokenId)` 를 발행한다.

### 2. ERC-721 표면과 Base64 를 직접 쓴다

`@openzeppelin/contracts` 를 **정확한 버전으로 고정해 추가한다.** 저장소의 첫 OZ 도입이다.

| 쓰는 것 | 이유 |
|---|---|
| `ERC721` | 소유권 변경이 전부 `_update` 하나를 지난다. 전송 차단이 **한 지점**에서 끝난다. ERC-165 배선도 따라온다 |
| `Base64` · `Strings` | 설계 내용이 0인 순수 유틸이다. 손으로 쓸 이유가 없다 |

| **쓰지 않는 것** | 이유 |
|---|---|
| `ERC721Enumerable` | `tokenId` 가 순차라 필요 없다. 발행마다 배열을 갱신해 가스만 는다 |
| `ERC721URIStorage` | 토큰마다 URI 문자열 전체를 저장한다. **ADR-0014 의 "CID 만 저장" 과 어긋난다** |
| `Ownable` · `AccessControl` | 관리자가 없다 (결정 6). 릴레이어 `immutable` 하나면 된다 |

ERC-5192 는 OZ 에 없으므로 인터페이스와 `locked()` 는 직접 쓴다.
EIP-712 · ECDSA 도 OZ 의 것을 쓴다 — 새 컨트랙트에 손으로 쓴 암호 코드를 두지 않는다.

**⚠️ `_update` 가 닫는 것은 다섯 경로 중 셋이다.** `transferFrom` 과 `safeTransferFrom` 2종은
`_update` 를 지나지만, **`approve` 와 `setApprovalForAll` 은 지나지 않는다.** 그 둘은 따로
되돌려야 한다. "한 지점에서 끝난다" 는 소유권 이동에 한한 이야기다.

**그럼에도 조건을 건다. `-701` · `-702` 의 완료 기준에 넣는다.**

- `supportsInterface` 가 돌려줄 4개를 **테스트에 리터럴로 고정**한다. 아래 값은 이 티켓에서
  **셀렉터 XOR 로 계산해 대조했다** (ethers 6.17.0, 2026-09-17 — 4개 전부 일치).

  | 인터페이스 | ID | 구성 |
  |---|---|---|
  | ERC-165 | `0x01ffc9a7` | `supportsInterface(bytes4)` |
  | ERC-721 | `0x80ac58cd` | 아래 9개의 XOR |
  | ERC-721Metadata | `0x5b5e139f` | `name()` `0x06fdde03` ⊕ `symbol()` `0x95d89b41` ⊕ `tokenURI(uint256)` `0xc87b56dd` |
  | ERC-5192 | `0xb45a3c0e` | `locked(uint256)` — 함수가 하나라 셀렉터가 곧 ID다 |

  ```
  ERC-721 의 9개 셀렉터
    0x70a08231  balanceOf(address)
    0x6352211e  ownerOf(uint256)
    0xb88d4fde  safeTransferFrom(address,address,uint256,bytes)
    0x42842e0e  safeTransferFrom(address,address,uint256)
    0x23b872dd  transferFrom(address,address,uint256)
    0x095ea7b3  approve(address,uint256)
    0xa22cb465  setApprovalForAll(address,bool)
    0x081812fc  getApproved(uint256)
    0xe985e9c5  isApprovedForAll(address,address)
  ```

  ⚠️ **그럼에도 테스트는 ID 를 계산해서 대조한다.** 위 계산이 확인한 것은 *"표준의 함수
  목록이 이 ID 를 만든다"* 까지이고, *"우리 컨트랙트가 정확히 그 함수들을 갖는다"* 는
  아직 확인되지 않았다. 함수 하나를 빠뜨리거나 시그니처를 틀리게 쓰면 **실제 ABI 가
  다른데 상수만 맞는 상태**가 된다. 테스트가 **컨트랙트의 실제 함수 셀렉터를 XOR** 해
  위 ID 와 비교해야 그 어긋남이 잡힌다.
- **전송·승인 거부 다섯 경로를 전부 테스트로 고정한다.** `_update` 가 셋을 닫아도
  `approve` · `setApprovalForAll` 은 따로 막아야 하므로, 다섯 개를 각각 확인한다.
- [`contracts/README.md`](../../contracts/README.md) 의 2층 테스트 관례(계약층이 셀렉터 ·
  `topic0` · `stateMutability` · 커스텀 에러 셀렉터를 리터럴로 고정)를 그대로 따른다.
- **Base64 픽스처는 만들지 않는다.** OZ 의 구현을 쓰므로 우리가 고정할 값이 아니다.
  이것이 직접 구현을 포기하면서 줄어든 유일한 조건이다.

### 3. `tokenURI` 가 돌려줄 JSON

```json
{
  "name": "PlayerCard #<tokenId>",
  "description": "KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.",
  "image": "ipfs://<cid>"
}
```

**`attributes` 를 넣지 않는다. 빈 배열도 넣지 않는다.**

> 📝 `description` 은 이 문서 최초 승인 시 `<컨트랙트 상수 문구>` 자리표시자였다.
> 구현 티켓 [-702](https://ssafy.atlassian.net/browse/S15P21A503-702) 에서 위 문구로
> 확정했다 (2026-09-17).
>
> **`data:` URI 에 `;charset=utf-8` 을 붙이지 않는다.** 문구가 한국어지만 붙일 이유가
> 없다 — `application/json` 에는 `charset` 파라미터가 **정의되어 있지 않고**
> (RFC 8259 §11 — *"Adding one really has no effect on compliant recipients"*),
> 같은 문서 §8.1 이 JSON 을 **UTF-8 로 인코딩할 것을 의무화**한다. RFC 2397 의
> *"기본이 `text/plain;charset=US-ASCII`"* 조항은 **mediatype 을 통째로 생략했을 때**의
> 기본값이라 해당되지 않는다.

**JSON 이 깨질 수 있는 지점은 `cid` 하나뿐이고, 그럼에도 온체인 형식 검사를 두지 않는다.**
`name` · `description` 은 컨트랙트 상수이고 `tokenId` 는 숫자라 **사용자 입력이 JSON 에
들어가지 않는다.** `cid` 는 사용자 EIP-712 서명에 포함되므로 릴레이어가 바꿔 넣을 수 없고,
길이·문자 검사는 Pinata 가 돌려주는 CID 형식을 **영구히 고정**한다 — CIDv1 base32 가 59자인
것은 `dag-pb`+`sha2-256` 조합일 때뿐이라 코덱이 바뀌면 정상 CID 가 거부된다.

### 4. EIP-712 서명 구조와 핀 · 서명 순서

```
MintCard(address owner,string cid,uint256 nonce,uint64 deadline)
```

| 항목 | 값 | 이유 |
|---|---|---|
| 구조체 이름 | `MintCard` | 기존 셋이 `Bet`·`Claim`·`Withdraw` 로 **접미사 없는 명사**다. `Mint` 단독은 포인트 충전 민팅과 헷갈린다 |
| `owner` | `mintFor(address owner, …)` 와 같은 이름 | `Withdraw` 가 `account` 인 이유와 같다 ([`eip712.ts:159-160`](../../packages/shared/src/eip712.ts)) |
| `string cid` | 구조체 해시에 `keccak256(bytes(cid))` | EIP-712 의 동적 문자열 인코딩 규격 |
| `uint256 nonce` · `uint64 deadline` | 기존 3종과 **폭을 맞춘다** | 폭이 다르면 공용 패키지에 예외가 하나 생긴다 |

**도메인은 새로 만든다.** `name = 'PlayerCard'`, `version = '1'`,
`verifyingContract = PlayerCard 주소`.

**논스는 비트맵이 아니라 `mapping(uint256 => bool)` 이다.** 발급되는 논스가 난수 uint64 라
([`nonce.ts:19`](../../packages/shared/src/nonce.ts)) 서로 다른 워드에 흩어져 비트맵의 묶음
효과가 나오지 않고, 카드 발행은 사용자당 1회라 논스 개수 자체가 극히 적다.

**핀 → 서명 → 전송 순서.** [`pinata_integration.md:123-147`](../pinata_integration.md) 의
절차에 사용자 서명 단계를 끼워 넣으면 이렇게 된다.

```
① 사용자 "민팅" 클릭                         ← ADR-0014 가 말한 "영속성에 대한 동의 시점"
② BE → Pinata 업로드                         ← 여기서 cid 가 처음 생긴다
③ BE → nft_mints.imageCid 기록                ← ADR-0014 의 관문 (부분 유니크 인덱스)
④ BE → FE 에 { cid, nonce, deadline } 응답
⑤ FE → signTypedData (사용자 지갑 팝업)
⑥ FE → BE 에 서명 제출
⑦ BE → 릴레이어가 mintFor 전송               ← 서명 바이트를 저장한 뒤 브로드캐스트
```

**서명이 ② 뒤일 수밖에 없다** — 서명 대상에 `cid` 가 들어가는데 `cid` 는 핀을 해야 생긴다.

**⑤ 에서 사용자가 서명하지 않아도 1회 기회를 잃지 않는다.** `imageCid` 기록이 잠그는 것은
*"몇 번 민팅할 수 있는가"* 가 아니라 *"어떤 이미지로 민팅할 것인가"* 다. 서명이 중단되면
**같은 `cid` 로 논스·만료만 새로 발급해 다시 요청**한다. 관문은 통과한 상태 그대로다.

### 5. 중복 민팅 가드는 CID 기준

`mapping(bytes32 => bool)` 에 `keccak256(bytes(cid))` 를 기록하고, 이미 있으면 되돌린다.
**주소 기준(`mapping(address => bool)`)으로 하지 않는다.**

### 6. 릴레이어가 보낸다. 관리자를 두지 않는다

```solidity
constructor(address relayer_)          // 인자 하나
address private immutable _relayer;    // mintFor 는 onlyRelayer
```

논스 충돌 회피는 **새 키가 아니라 기존 직렬화 큐 재사용**으로 푼다.

| 층 | 수단 |
|---|---|
| 키 분리 | 관리자 ≠ 릴레이어 — `env.schema.ts:558-566` 이 부팅 시 강제 |
| 인프로세스 직렬화 | `rpc-relayer-tx.adapter.ts:99-129` 의 프로미스 큐. 민팅 전송도 이 큐를 탄다 |
| 라이브러리 | `ethers.NonceManager` — 실패 시 `reset()`, 큐 덕분에 안전 |
| 재전송 | 서명 바이트를 저장해 **같은 바이트를 재전송** (`charge-mint.worker.ts` 패턴) |

### 7. 발행 비용은 DB 마일리지 차감이고, 컨트랙트는 관여하지 않는다

차감은 릴레이어가 `mintFor` 를 보내기 **전에** 백엔드가 DB 에서 끝낸다. 컨트랙트에는 결제·비용
개념이 없고 `mintFor` 는 `onlyRelayer` 와 서명만 본다. 가스는 릴레이어가 낸다.

**온체인 포인트 차감은 구조적으로 불가능하다.** `PointToken` 잔액을 움직일 수 있는 주소는
`market()` 하나이고([`PointToken.sol:222-254`](../../contracts/contracts/PointToken.sol)),
`setMarket` 은 `_market` 이 비어 있을 때만 통과하는 1회성이다
([`:204-210`](../../contracts/contracts/PointToken.sol)). `PlayerCard` 를 `market()` 으로 지정할
수 없고, `PredictionMarket` 에는 제3자 컨트랙트를 위해 포인트를 태우는 함수가 없다.
**두 컨트랙트를 동시에 재배포하지 않는 한 불가능하며, 그것은 전 사용자 잔액 리셋이다.**

### 부수 확정 — 세 구현 티켓이 합의 없이는 쓸 수 없는 것

| 항목 | 결정 |
|---|---|
| `tokenId` 채번 | `1` 부터 순차 증가. **0 을 쓰지 않는다** — `ownerOf` 미존재와 구분이 쉬워진다 |
| 이벤트 | `Transfer(0x0→owner, tokenId)` (ERC-721 필수) · `Locked(tokenId)` (ERC-5192) · **`CardMinted(uint256 indexed tokenId, address indexed owner, string cid)`** |
| `burn` | **두지 않는다.** 태워도 IPFS 이미지는 남아 실효가 없고, DB 는 민팅됨으로 남아 두 장부가 어긋난다 |
| `tokenURI(존재하지 않는 id)` | `_requireOwned` 로 **OZ 의 `ERC721NonexistentToken(uint256)`** — `locked()` 와 같은 에러 |
| 에러 | 문자열 `require` 를 쓰지 않는다 — `PointToken`·`PredictionMarket` 관례 |
| 컴파일러 | `pragma solidity 0.8.28` · optimizer runs 200 (기존 `hardhat.config.ts` 그대로) |

> 📝 **승인 후 변경 (2026-09-17, [-702](https://ssafy.atlassian.net/browse/S15P21A503-702)).**
> `tokenURI(존재하지 않는 id)` 행이 원래 **`revert NonexistentToken()`** (커스텀 에러)였다.
> 구현 중 **OZ 의 `ERC721NonexistentToken`** 으로 바꿨다 — `locked()` 가 이미 `_requireOwned`
> 로 그 에러를 쓰고 있어, 커스텀 에러를 더하면 **같은 컨트랙트 안에서 *"없는 토큰"* 의
> 사유가 두 종류**가 되고 백엔드가 선언할 에러 조각도 늘어난다. 이 변경으로 **ABI 가 한
> 글자도 바뀌지 않았다**(커스텀 에러 7종 유지). 결과 문서
> [`S15P21A503-702`](../result/blockchain/S15P21A503-702-player-card-token-uri.md) §2-1 참조.

## 근거

1. **전송을 막는 것이 나머지를 전부 단순하게 만든다.** 이 토큰의 이미지는 사용자 얼굴에서
   나왔다 — ADR-0014 §맥락 ③ 이 *"파기 요구가 성립하는 데이터"* 라고 적은 그 입력이다.
   민팅 자체가 이미 회수 불가인데 유통까지 열 이유가 없다. 게다가 전송이 가능하면
   **"사용자당 1장" 이 체인에서 깨진다** — A 가 민팅해 B 에게 보내면 A 는 DB 때문에 다시 못
   만들고 B 는 두 장을 갖는다. DB 가 지키려던 성질이 체인 위에서 성립하지 않는다.
   그리고 전송이 사라지면 **ERC-721 에서 가장 틀리기 쉬운 부분**(승인 장부 2종,
   `onERC721Received` 수신 콜백, `_safeMint` 의 수신자 검사)이 통째로 없어진다.
   `PointToken` 이 사용자 간 전송을 막은 근거(*"클로즈드 … 주고받을 요구가 기획에 없다"*,
   [`:31-35`](../../contracts/contracts/PointToken.sol))와 같은 논리다.

2. **소울바운드의 진짜 위험은 전송을 구현하는 것이 아니라 경로 하나를 빠뜨리는 것이다.**
   손으로 쓰면 되돌려야 할 함수를 **우리가 열거해야 하고**, 열거가 완전한지는 아무도
   검증해 주지 않는다. OZ 는 소유권 변경을 `_update` 하나로 모으므로 그 오류 종류가
   **구조적으로 사라진다** — 발행(`from == address(0)`)만 통과시키면 끝이다.
   근거 1 이 *"전송이 없어서 쉬워진다"* 고 말하지만, **쉬워진 만큼 실수가 조용해진다.**
   그리고 `Base64` 와 `uint256 → string` 은 **설계 내용이 0인 순수 유틸**이라, 손으로 쓰면
   얻는 것 없이 틀릴 가능성만 남는다.

   ⚠️ **CLAUDE.md §3 이 요구하는 의존성 검토를 했다.** OZ 는 Solidity 소스만 들어와
   바이트코드에 섞이므로 **런타임 의존성이 없고**, hardhat 이 import 를 풀고 `export-abi` 는
   artifacts 를 읽으므로 **빌드·ABI 산출 경로가 그대로**이며, BE 는 어차피 ABI 조각을 손으로
   선언하므로 **연동 영향이 없다.** 라이선스는 MIT 다. 실질 비용은 **버전 고정 하나**다
   (v4 → v5 가 breaking 이었다).

   **이 판단은 저장소의 기존 선례를 뒤집는다.** `PredictionMarket` 이 ECDSA·EIP712 를 직접
   썼고([`:1252`](../../contracts/contracts/PredictionMarket.sol)) 그 코드는 `s` 가변성까지
   제대로 막고 있다([`:1354`](../../contracts/contracts/PredictionMarket.sol)) — **허술해서
   바꾸는 것이 아니다.** 바꾸는 이유는 **누적 면적**이다. 표준 표면이 늘 때마다 같은 수준의
   검토 비용을 다시 치러야 하고, ERC-721 + ERC-165 + Base64 + Strings 는 EIP-712 복원
   하나보다 훨씬 넓다. 기존 두 컨트랙트의 이관은 별도 티켓
   ([S15P21A503-713](https://ssafy.atlassian.net/browse/S15P21A503-713))으로 뗐다.

3. **정본을 둘로 만들지 않는다.** *"사용자당 1회"* 의 정본은 ADR-0014 가 DB 로 정했다. 같은
   규칙을 컨트랙트에 박으면 *"시즌마다 1장"* 같은 정책 변경이 **재배포 사안**이 된다 —
   DB 인덱스는 마이그레이션으로 끝난다. CID 기준 가드는 성격이 다르다. 막는 것은
   *"같은 이미지가 두 번 박히는 것"* 이고 이는 **정책이 아니라 재시도 사고에 대한 멱등성**이라
   정책과 충돌하지 않는다. 비용은 슬롯 1개(발행당 20,000 가스)다.

4. **`mintFor` 는 ADR-0006 이 정의한 릴레이어 그 자체다.** ADR-0006 은 두 경로를
   *"관리자 = 서비스 자신의 권한 행위"* / *"릴레이어 = 사용자 서명을 대신 제출"* 로 나눴다.
   `mintFor(owner, cid, nonce, deadline, signature)` 는 `placeBetBatch`·`claimFor`·`withdrawFor`
   와 같은 모양이다. 논스 충돌 회피도 새 키가 아니라 **이미 있는 직렬화 큐**로 풀린다 —
   전용 키를 들이면 env 변수 · `prod.env` · 배포 문서 · `envSchema` 3자 비교 · **가스 잔액을
   감시할 지갑 하나**가 늘어나는데, 얻는 것은 *"NFT 발행이 베팅 배치를 밀지 않는다"* 하나이고
   발행은 **사용자당 1회 · Pinata 무료 한도로 총 500장 상한**이다. 관리자 계정은 ADR-0014 가
   이미 경고한 자리이고([:130-132](./0014-nft-image-pin-on-mint.md)), 그 큐에는 HTTP 요청
   경로가 섞여 있어 사용자 응답 지연에 직접 얹힌다.

5. **`CardMinted` 는 `tokenId` 기록 경로를 위험한 파싱에서 떼어 놓는다.** ADR-0014 §근거 4 는
   `tokenId` 를 `Transfer(0x0 → 사용자, tokenId)` 로그에서 얻는다고 했는데
   ([:83-85](./0014-nft-image-pin-on-mint.md)), 그 로그가 바로 아래 §결과에서 설명하는
   **ERC-20 과 `topic0` 가 겹치는 로그**다. 잘못 파싱되면 `tokenId` 를 얻지 못해 ADR-0014 가
   설계한 기록 경로 자체가 성립하지 않는다. 겹치지 않는 이름의 이벤트를 하나 두면 그 의존이
   끊기고, 인덱서 핸들러가 **`handleTransfer` 를 고치지 않고** 새 핸들러를 붙일 수 있다
   (레지스트리가 이름으로 분기한다 — `handlers/index.ts:21-31`). `cid` 를 함께 실으면
   체인 값과 DB `imageCid` 를 대조할 수 있다 — 핸들러는 외부 네트워크 호출이 금지돼
   `tokenURI()` 를 `eth_call` 할 수 없다(`transfer.ts:133-135`). 대가는 발행당 약 2,500 가스다.

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| **A. 전송 가능한 일반 ERC-721** | 얼굴 파생 이미지가 제3자 지갑으로 이동하고 되돌릴 수 없다. **"사용자당 1장" 이 체인에서 깨진다**(근거 1). 거래 요구가 기획에 없다. ⚠️ *"나중에 막으면 된다"* 는 근거가 되지 않는다 — 두 방향 모두 재배포가 필요해 **되돌리기 난이도가 대칭**이다 |
| **B. ERC-721 과 Base64 를 직접 구현** | **처음에 이쪽으로 결정했다가 뒤집었다** (§결정 2 의 경위). 기각 이유는 둘이다 — ① 소울바운드의 위험은 전송 경로 **열거 누락**인데 `_update` 초크포인트가 그 오류 종류를 없앤다, ② `Base64`·`Strings` 는 설계 내용이 0이라 손으로 쓰면 얻는 것이 없다. *"`view` 라 가스가 안 드니 직접 써도 된다"* 는 **직접 구현이 싸다는 뜻이지 옳다는 뜻이 아니었다** — 제약의 부재를 선택의 근거로 잘못 옮긴 논증이었다 |
| **C. `data:application/json,<원문 JSON>` (Base64 없이)** | 중괄호·따옴표·쉼표가 URI 예약문자라 도구마다 해석이 갈린다. **가스 이점이 없으니**(`view`) 변수를 없애는 쪽을 고른다 |
| **B-1. `ERC721Enumerable` 을 함께 쓴다** | `tokenId` 가 순차라 열거가 필요 없고, 발행마다 배열을 갱신해 가스만 는다 |
| **B-2. `ERC721URIStorage` 를 쓴다** | 토큰마다 URI 문자열 전체를 저장한다. **ADR-0014 의 "컨트랙트는 CID 만 저장" 과 정면으로 어긋난다** |
| **D. `tokenURI` 에 `attributes` 포함** | 넣을 값이 사실상 응원 구단 하나인데, 그러려면 토큰마다 구단을 저장해야 하고 그 값은 DB 에서 온다 — 즉 **릴레이어가 넣는 값**이 되어 EIP-712 서명 구조에 들어가야 한다. 저장 슬롯 · 서명 구조 · [ADR-0013](./0013-team-name-notation.md) 의 표기 선택이 **영구히 고정**된다. 소비자는 마켓플레이스뿐인데 대안 A 를 기각해 거래가 없다 |
| **E. 주소 기준 중복 가드** | 1회 제한의 정본이 둘이 된다(근거 3). 정책 변경이 재배포 사안이 된다 |
| **F. 중복 가드를 아예 두지 않는다** | DB 관문을 통과한 뒤 **새로 서명해서 다시 보내는 경로**는 DB 가 막지 못한다. 논스가 1차 방어이고 CID 가드가 2차다. 슬롯 1개 값이면 싸다 |
| **G. 관리자 계정으로 발송** | 이벤트 생성·정산·충전 민팅과 같은 논스 열이다. ADR-0014 가 이미 경고했고, 그 큐에는 HTTP 요청 경로가 섞여 있다 |
| **H. 전용 3번째 키** | 얻는 것 하나에 비해 늘어나는 운영 항목이 많다(근거 4). ⚠️ **가역적인 결정이다** — 규모가 커지면 키만 바꾸면 되고 **컨트랙트는 바뀌지 않는다**. `onlyRelayer` 가 가리키는 주소만 달라진다 |
| **I. 핀 전에 서명받기** | CID 는 내용 주소라 이미지 바이트에서 미리 계산할 수 있어 *계산 → 서명 → 핀* 이 이론상 가능하고, 서명을 거부하면 핀조차 안 되므로 프라이버시상 더 낫다. **그럼에도 기각한다** — 우리 계산과 Pinata 의 계산이 같은 CID 를 내려면 UnixFS 청크 크기·코덱·해시·multibase 가 전부 일치해야 하고, 하나라도 어긋나면 **사용자가 서명한 CID 와 실제 핀된 CID 가 달라 존재하지 않는 이미지 주소가 영구히 박힌다.** 실패가 조용하고 되돌릴 수 없다 |
| **J. 온체인 포인트 차감** | §결정 7 — `market()` 단일 권한 + `setMarket` 1회성 때문에 두 컨트랙트 동시 재배포 없이는 불가능하다 |
| **K. 기존 `withdrawFor`(인출 소각)로 비용을 걷는다** | 기술적으로는 되지만 **원장에 "인출" 로 기록된다.** 일어나지 않은 출금이 남아 대사가 깨진다 |
| **L. `burn` 을 둔다** | 태워도 IPFS 이미지는 남아 파기 효과가 없고, DB 는 민팅됨으로 남아 두 장부가 어긋난다 |

## 결과

- **이점**
  - 세 구현 티켓(`-700`·`-701`·`-702`)이 **같은 저장 변수·생성자·이벤트 목록**을 보고 쓴다.
  - **소유권 이동 차단이 `_update` 한 지점에서 끝난다.** 전송 경로를 빠뜨릴 수 있는
    오류 종류가 구조적으로 사라진다 (`approve` 계열 둘은 별도 — §결정 2 의 ⚠️).
  - **손으로 쓸 암호·인코딩 코드가 0이다.** ERC-165 배선 · Base64 · `uint256 → string` ·
    EIP-712 · ECDSA 를 전부 OZ 가 맡는다.
  - 새 시크릿·새 지갑·새 env 변수가 **0개**다 (릴레이어 재사용 — 결정 6).
  - 관리자가 없어 **관리 권한이 유출될 표면 자체가 없다.** `PlayerCard` 가 할 수 있는 일은
    "서명이 유효한 발행" 하나뿐이다.
  - 비용을 DB 에서 처리해 **컨트랙트가 비용 정책 변경에 묶이지 않는다.** 마일리지를 바꾸든
    무료로 돌리든 `.sol` 은 그대로다.

- **감수할 제약**
  - 🔴 **인덱서의 `Transfer` 가 겹친다 — BE 파트에 인계한다.** ERC-721 의 `Transfer` 는
    ERC-20 과 **`topic0` 가 같다**(시그니처가 둘 다 `Transfer(address,address,uint256)`,
    다른 것은 `indexed` 배치뿐). 현재 구조가 이것을 걸러 내지 못한다 —
    `getLogs` 는 **주소로만** 거르고(`rpc-chain.adapter.ts:315-327`), 파싱은 **ERC-20
    프래그먼트 하나뿐인 공용 `Interface`** 로 하며(`:94`, `watched-events.ts:56-58`),
    `parseLog` 에 `try/catch` 가 없고(`:332-335`), 핸들러는 **이름만** 보고 분기하며
    (`handlers/index.ts:21-31`), `from === 0x0` 분기가 **포인트 충전 줄에 연결을 시도**한다
    (`transfer.ts:41-42`, `:251-261` 금액 FIFO 폴백). `CardMinted` 는 *"그다음 무엇을
    읽을지"* 를 해결할 뿐 **이 충돌 자체를 없애지 못한다.** BE 가 `PlayerCard` 주소의
    `Transfer` 를 무시하게 만드는 변경이 **반드시 필요하다.**
    ⚠️ 핸들러는 `(tx, event)` 만 받고 서비스 주입이 금지돼 있어(`transfer.ts:88-92`)
    감시 주소 목록을 조회할 수 없다 — 해결 방식은 BE 가 정한다.
  - 🔴 **다중 인스턴스에서는 논스가 충돌한다.** 직렬화가 **인프로세스**다. BE 를 2개 이상
    띄우면 어느 키를 고르든 같은 문제가 생긴다. 이 결정으로 해결되지 않는 **기존 제약**이고,
    전용 키(대안 H)를 골라도 달라지지 않는다.
  - **ERC-721 규격을 엄밀히는 위반한다** — `transferFrom` 이 조건부로 성공해야 한다는 조항이
    있다. EIP-5192 자체가 이 이탈을 전제로 만들어진 표준이다.
  - ~~**저장소에 두 스타일이 공존한다.**~~ **해소됐다**
    ([S15P21A503-713](https://ssafy.atlassian.net/browse/S15P21A503-713), 2026-09-18).
    `PointToken` 이 OZ `ERC20` 을, `PredictionMarket` 이 OZ `EIP712`·`ECDSA` 를 쓰도록 이관해
    **셋 다 OZ** 가 됐다. 소스만 바뀌었고 재배포는 여전히
    [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 에 남아 있다 —
    그 실행 시점이 [-606](https://ssafy.atlassian.net/browse/S15P21A503-606) 에 묶인 것은
    그대로다.
    - 대가로 `PredictionMarket` 표면이 둘 늘었다. OZ `EIP712` 가 상속하는 `IERC5267` 의
      `eip712Domain()` 과 `EIP712DomainChanged` 다. **OZ 는 그 이벤트를 emit 하지 않는다**
      (도메인 값이 전부 immutable). 인덱서가 받을 로그는 늘지 않는다.
  - **OZ 버전이 바뀌면 상속 훅이 바뀐다.** v4 의 `_beforeTokenTransfer` 가 v5 에서 `_update`
    로 대체됐다. **정확한 버전을 고정**하는 것이 방어선이고, 올릴 때는 소울바운드 오버라이드가
    여전히 유효한지 다시 봐야 한다.
  - **죽은 코드가 배포된다.** 승인 장부와 수신자 콜백이 상속돼 들어오지만 전송이 막혀 있어
    쓰이지 않는다. 바이트코드가 커지지만 EIP-170 24KB 한도 대비 여유가 있다.
  - **`packages/shared` 에 두 번째 EIP-712 도메인이 생긴다.** 현재 `EIP712_DOMAIN_NAME` 은
    단수형 상수이고 `buildEip712Domain` 도 하나뿐이다
    ([`eip712.ts:22-52`](../../packages/shared/src/eip712.ts)). 상수·빌더를 도메인별로 나누는
    변경이 필요하고, 공용 패키지라 **BE·FE 에 영향이 간다.**
  - **`attributes` 는 나중에 넣을 수 없다.** `tokenURI` 는 컨트랙트 코드라 재배포 없이 못 바꾼다.
  - **CID 가드는 "같은 사람이 두 장" 을 막지 못한다.** 같은 사진으로 다시 생성하면 AI 출력이
    달라져 CID 가 달라진다. 그건 DB 몫이고, 두 가드는 **서로 다른 축**이다.
  - **릴레이어 큐가 길어지면 수령·인출 응답이 밀린다.** 그 큐에도 HTTP 경로가 있다
    (`claims.service.ts`·`withdrawals.service.ts`). **총 500장 · 사용자당 1회**라는 규모가
    유일한 방어이고, 규모가 커지면 대안 H 로 간다.
  - 발행이 잘못된 주소로 나가면 **옮길 수 없다.** 다만 `owner` 는 사용자 서명에서 복원한
    주소라 릴레이어가 고를 여지가 없다.

- **뒤따르는 결정 (이 ADR 이 정하지 않은 것)**
  - **마일리지 차감의 설계 — BE · 기획 파트.** [ADR-0008](./0008-raffle-mileage-deduction.md)
    은 마일리지 원장을 두지 않고 `quantity × entryPrice` **역산**으로 지출을 복원한다. 발행이
    두 번째 차감 경로가 되면 역산할 `entryPrice` 에 해당하는 값이 없어, **발행 비용을 고정
    상수로 박거나 어딘가 기록**해야 한다. 차감 시점(관문 앞/뒤)과 체인 전송이 영구 실패했을
    때의 환불도 열려 있다.
  - **위 🔴 `Transfer` 충돌의 해결 방식 — BE 파트.**
  - **세 번째 감시 주소 추가 — BE 파트.** `chain.port.ts:195-200` 의 `label` 이
    `'market' | 'token'` 닫힌 유니온이고, 새 주소의 인덱서 커서는
    `INDEXER_START_BLOCK` 부터 시작한다(배포 블록이 아니다). `eth_getLogs` 가 틱당 2→3 회로
    늘어 RPC 소모가 약 40% 증가한다는 점은 ADR-0014 가 이미 적었다.
  - **`packages/shared` 의 도메인 분리 형태 — `-700`.**
  - **생성 시도 횟수 상한** — ADR-0014 가 열어 둔 채로 남는다. 이 ADR 이 닫지 않는다.
  - **재배포 방식과 DB 처리 범위 — [`-606`](https://ssafy.atlassian.net/browse/S15P21A503-606).**
    담당자 판단으로 `-704` 를 **PlayerCard 단독 배포에서 세 컨트랙트 전체 재배포로 바꿨고**,
    `-713`(OZ 이관)을 그 앞에 붙여 **재배포를 한 번으로 묶었다.** `-606` 은 닫지 않고
    **배포 직전에 결정**하기로 했다 — `-606` **blocks** `-704`.
    방향은 *"고정 operator 유지 · 2단계 교체 장치를 두지 않는다"* 쪽이고, 근거는
    **실사용자가 없고 개발자 알파 단계라 잔액 리셋의 실질 피해가 없으며, 2단계 장치의
    구현 복잡도가 오히려 장애 위험을 만든다**는 것이다. 실사용자가 생기면 다시 열어야 한다.
  - **Amoy 배포 실행 — `-703` · `-704`.** ⚠️ **dev 는 `CHAIN_ADAPTER=mock` 이라 체인을
    보지 않는다**(`infra/CI-CD.md:647-650`). 컨트랙트 배포는 Amoy 한 번이고 주소가 의미를
    갖는 것은 prod 다. dev·prod 가 같은 Amoy 배포를 공유하므로
    **한 번에 한 환경만 `rpc` 로 둔다**(`infra/CI-CD.md:614`).
